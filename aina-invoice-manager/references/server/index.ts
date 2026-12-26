import type { Backend, Env } from '@aina/sdk'
import Jimp from 'jimp'
import { InferenceSession, Tensor, env as ortEnv } from 'onnxruntime-web/wasm'
// @ts-expect-error wasm 由建置器處理成位元組
import ortWasmBytes from 'onnxruntime-web/ort-wasm-simd-threaded.wasm' with { type: 'bytes' }
import { report, sync } from './sync'

ortEnv.wasm.wasmBinary = ortWasmBytes as Uint8Array
ortEnv.wasm.numThreads = 1
ortEnv.wasm.proxy = false

const DB_ID = 'nd_REPLACE_WITH_DATABASE_ID'
const MODEL_FILE_ID = 'fl_REPLACE_WITH_MODEL_FILE_ID'
const CHARS_FILE_ID = 'fl_REPLACE_WITH_CHARS_FILE_ID'
const BASE = 'https://service-mc.einvoice.nat.gov.tw'
const REQUEST_DELAY = 250
const MAX_CAPTCHA_ATTEMPTS = 10

type CookieJar = Record<string, string>
type Session = { jar: CookieJar; sid: string }
type LoginResponse = { title?: string; redirectTo?: string }


function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function collectCookies(res: Response, jar: CookieJar): void {
  const headers = res.headers as Headers & { getSetCookie?: () => string[] }
  const list = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : []
  for (const item of list) {
    const pair = item.split(';')[0] ?? ''
    const eq = pair.indexOf('=')
    if (eq > 0) jar[pair.slice(0, eq).trim()] = pair.slice(eq + 1).trim()
  }
}

function cookieHeader(jar: CookieJar): string {
  return Object.entries(jar)
    .map(([k, v]) => `${k}=${v}`)
    .join('; ')
}

function capSharedMemoryMax(): void {
  const W = (globalThis as { WebAssembly?: { Memory?: unknown; __invCapped?: boolean } }).WebAssembly
  if (!W || W.__invCapped || typeof W.Memory !== 'function') return
  const Original = W.Memory as new (desc: { initial?: number; maximum?: number; shared?: boolean }) => unknown
  const MaxPages = 4096
  function Capped(this: unknown, desc: { initial?: number; maximum?: number; shared?: boolean }) {
    const next = { ...desc }
    if (next.maximum === undefined || next.maximum > MaxPages) next.maximum = MaxPages
    return new Original(next)
  }
  Capped.prototype = (Original as unknown as { prototype: unknown }).prototype
  W.Memory = Capped
  W.__invCapped = true
}

async function envFetch(env: Env, jar: CookieJar, path: string, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers as HeadersInit | undefined)
  const cookie = cookieHeader(jar)
  if (cookie) headers.set('cookie', cookie)
  const res = await env.einvoice.fetch(path, { ...init, headers })
  collectCookies(res, jar)
  return res
}

async function loadResources(env: Env) {
  const [modelRes, charsRes] = await Promise.all([
    env.readFile({ id: MODEL_FILE_ID }),
    env.readFile({ id: CHARS_FILE_ID }),
  ])
  const modelBytes = new Uint8Array(await modelRes.arrayBuffer())
  const chars = JSON.parse(await charsRes.text()) as string[]
  capSharedMemoryMax()
  const session = await InferenceSession.create(modelBytes)
  return { session, chars }
}

async function classify(session: InferenceSession, chars: string[], base64: string) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
  const NodeBuffer = (globalThis as { Buffer?: { from: (u: Uint8Array) => unknown } }).Buffer
  const input = NodeBuffer ? NodeBuffer.from(bytes) : bytes
  const image = await Jimp.read(input as never)
  const width = image.bitmap.width
  const height = image.bitmap.height
  const dims = [1, 1, 64, Math.floor(width * (64 / height))]
  image.invert().resize(dims[3], dims[2]).grayscale()
  const channels: number[][] = [[], [], []]
  for (let i = 0; i < image.bitmap.data.length; i += 4) {
    const value = image.bitmap.data[i + 3] ? 0 : 255
    channels[0].push(value)
    channels[1].push(value)
    channels[2].push(value)
  }
  const transposed = channels[0].concat(channels[1]).concat(channels[2])
  const float32Data = new Float32Array(dims.reduce((a, b) => a * b))
  for (let i = 0; i < transposed.length; i++) float32Data[i] = transposed[i] / 255.0
  const tensor = new Tensor('float32', float32Data, dims)
  const output = await session.run({ input1: tensor })
  const data = output.output.data as ArrayLike<number>
  return Array.from(data)
    .filter(Boolean)
    .map((i) => chars[Number(i)] ?? '')
    .join('')
}

async function login(
  env: Env,
  session: InferenceSession,
  chars: string[],
  stage: (text: string) => void,
): Promise<Session> {
  stage('登入：取得 login_challenge')
  const jar: CookieJar = {}
  let challenge: string | null = null
  let currentPath = '/act/login/api/proxy/login'
  for (let i = 0; i < 4; i++) {
    const res = await envFetch(env, jar, currentPath, { method: 'GET' })
    const location = res.headers.get('location')
    let nextPath: string | null = null
    if (location) {
      const url = new URL(location, BASE)
      const found = url.searchParams.get('login_challenge')
      if (found) challenge = found
      if (url.origin === BASE) nextPath = url.pathname + url.search
    }
    if (!nextPath) break
    currentPath = nextPath
  }
  if (!challenge) throw new Error('login challenge not found')

  let lastTitle = ''
  for (let attempt = 0; attempt < MAX_CAPTCHA_ATTEMPTS; attempt++) {
    stage(`登入：辨識驗證碼（第 ${attempt + 1} 次）`)
    await sleep(REQUEST_DELAY)
    const capRes = await envFetch(env, jar, '/act/login/api/act002i/captcha', { method: 'GET' })
    if (!capRes.ok) throw new Error(`captcha HTTP ${capRes.status}`)
    const cap = (await capRes.json()) as { token?: string; image?: string }
    if (!cap.token || !cap.image) throw new Error('captcha response bad')
    const code = await classify(session, chars, cap.image)
    if (!/^\d{5}$/.test(code)) continue

    stage(`登入：送出帳密（第 ${attempt + 1} 次）`)
    await sleep(REQUEST_DELAY)
    const loginRes = await envFetch(env, jar, '/act/login/api/client/doLogin', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        loginType: 'U',
        userType: 'MW',
        loginChallenge: challenge,
        captchaToken: cap.token,
        captcha: code,
        customId: env.einvoice.username,
        password: env.einvoice.password,
      }),
    })
    let data: LoginResponse = {}
    try {
      data = (await loginRes.json()) as LoginResponse
    } catch {
      data = {}
    }
    const title = String(data.title ?? '')
    lastTitle = `HTTP ${loginRes.status} ${title}`.trim()
    if (title.startsWith('The username or password is incorrect')) {
      throw new Error('電子發票平台帳號或密碼錯誤')
    }
    if (title !== 'Image verification code verification failed.' && data.redirectTo) {
      await sleep(REQUEST_DELAY)
      let redirect = String(data.redirectTo)
      for (let i = 0; i < 4; i++) {
        const url = new URL(redirect, BASE)
        if (url.origin !== BASE) break
        const res = await envFetch(env, jar, url.pathname + url.search, { method: 'GET' })
        const location = res.headers.get('location')
        if (!location) break
        redirect = new URL(location, BASE).toString()
      }
      const sid = jar.sid
      if (!sid) throw new Error(`login sid not found (redirect=${redirect.slice(0, 60)})`)
      return { jar, sid }
    }
  }
  throw new Error(`已達到最大驗證碼嘗試次數（最後回應：${lastTitle}）`)
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url)
    if (pathname === '/api/status') {
      try {
        const res = await env.einvoice.fetch('/', { method: 'GET' })
        return Response.json({ ok: true, status: res.status })
      } catch (error) {
        const e = error as { code?: string; message?: string }
        return Response.json({ ok: false, code: e.code ?? null, message: e.message ?? String(error) }, { status: 500 })
      }
    }
    return new Response('not found', { status: 404 })
  },
  async scheduled(_controller, env) {
    const started = Date.now()
    let currentStage = '開始'
    const stage = (text: string) => {
      currentStage = text
    }
    let status: string = '成功'
    let message = ''
    let result = { scanned: 0, added: 0 }
    try {
      stage('載入 OCR 模型')
      const { session: ortSession, chars } = await loadResources(env)
      const outcome = await sync({
        env,
        database: DB_ID,
        login: async () => {
          const { jar, sid } = await login(env, ortSession, chars, stage)
          return { sid, call: (path, init) => envFetch(env, jar, path, init) }
        },
        sleep,
        now: Date.now,
        stage,
      })
      result = outcome
      ;({ status, note: message } = report(outcome))
      console.log('[發票管家] 同步完成', JSON.stringify({ ...result, ms: Date.now() - started }))
    } catch (error) {
      status = '失敗'
      const e = error as { code?: string; message?: string }
      message = `${currentStage}：${e.message ?? String(error)}${e.code ? ` (${e.code})` : ''}`
      console.error('[發票管家] 同步失敗', JSON.stringify({ stage: currentStage, code: e.code ?? null, message: e.message ?? String(error), ms: Date.now() - started }))
    }
    try {
      const nowText = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Taipei' }).slice(0, 19)
      await env.database(DB_ID).table('同步紀錄').insert({
        時間: nowText,
        狀態: status,
        說明: message.slice(0, 500),
        新增: result.added,
        掃描: result.scanned,
      })
    } catch {
      // 紀錄寫不進去不影響同步結果
    }
  },
} satisfies Backend