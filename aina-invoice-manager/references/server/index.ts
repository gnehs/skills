import type { Backend, Cells, Env } from '@aina/sdk'
import Jimp from 'jimp'
import { InferenceSession, Tensor, env as ortEnv } from 'onnxruntime-web/wasm'
// @ts-expect-error wasm 由建置器處理成位元組
import ortWasmBytes from 'onnxruntime-web/ort-wasm-simd-threaded.wasm' with { type: 'bytes' }

ortEnv.wasm.wasmBinary = ortWasmBytes as Uint8Array
ortEnv.wasm.numThreads = 1
ortEnv.wasm.proxy = false

const DB_ID = 'nd_REPLACE_WITH_DATABASE_ID'
const MODEL_FILE_ID = 'fl_REPLACE_WITH_MODEL_FILE_ID'
const CHARS_FILE_ID = 'fl_REPLACE_WITH_CHARS_FILE_ID'
const BASE = 'https://service-mc.einvoice.nat.gov.tw'
const REQUEST_DELAY = 250
const MAX_CAPTCHA_ATTEMPTS = 10
const MONTHS_BACK = 2
const REFERER_DETAIL = 'https://www.einvoice.nat.gov.tw/portal/btc/mobile/btc502w/detail'

type CookieJar = Record<string, string>
type Session = { jar: CookieJar; sid: string }
type ApiRecord = Record<string, unknown>
type InvoiceItem = { invoiceNumber?: string; token?: string }
type LoginResponse = { title?: string; redirectTo?: string }
type SearchResponse = { title?: string; totalPages?: number; content?: InvoiceItem[] }
type DetailResponse = { content?: ApiRecord[] }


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

function toNumber(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0
  const n = Number(String(value ?? '').replace(/[$,]/g, '').trim())
  return Number.isFinite(n) ? n : 0
}

function taipeiParts(raw: string): { date: string; time: string } | null {
  const text = raw.trim().replace(/^(\d{4}-\d{2}-\d{2}) /, '$1T')
  const d = new Date(text)
  if (Number.isNaN(d.getTime())) return null
  return {
    date: d.toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }),
    time: d.toLocaleTimeString('sv-SE', { timeZone: 'Asia/Taipei', hour12: false }),
  }
}

async function loadExisting(env: Env): Promise<Set<string>> {
  const table = env.database(DB_ID).table('電子發票')
  const existing = new Set<string>()
  let offset = 0
  while (true) {
    const result = await table.query({ columns: ['發票號碼'], limit: 500, offset })
    for (const row of result.rows) {
      const value = row.cells['發票號碼']
      if (typeof value === 'string' && value) existing.add(value)
    }
    offset += result.rows.length
    if (result.rows.length === 0 || offset >= result.total) break
  }
  return existing
}

async function saveInvoice(
  env: Env,
  invoiceNumber: string,
  invoiceData: ApiRecord,
  details: ApiRecord[],
): Promise<void> {
  const db = env.database(DB_ID)
  const invoiceTable = db.table('電子發票')
  const detailTable = db.table('發票明細')
  const instantRaw = String(invoiceData.invoiceInstantDate ?? '')
  const parts = instantRaw ? taipeiParts(instantRaw) : null
  const cells: Cells = {
    發票號碼: invoiceNumber,
    開立時間: instantRaw || null,
    總金額: toNumber(invoiceData.totalAmount),
    狀態: toNullableText(invoiceData.extStatus),
    捐贈註記: toNullableText(invoiceData.donateMark),
    賣方名稱: toNullableText(invoiceData.sellerName),
    賣方統編: toNullableText(invoiceData.sellerId),
    幣別: toNullableText(invoiceData.currency),
    賣方地址: toNullableText(invoiceData.sellerAddress),
    買方名稱: toNullableText(invoiceData.buyerName),
    主要備註: toNullableText(invoiceData.mainRemark),
    載具註記: toNullableText(invoiceData.alwFlag),
    隨機碼: toNullableText(invoiceData.randomNumber),
    字軌狀態: toNullableText(invoiceData.invoiceStrStatus),
  }
  if (parts) {
    cells['發票日期'] = parts.date
    cells['發票時間'] = parts.time
  }
  for (const key of Object.keys(cells)) {
    if (cells[key] === null) delete cells[key]
  }
  const rowId = await invoiceTable.insert(cells)
  try {
    if (details.length > 0) {
      await detailTable.write({
        rows: details.map((detail) => ({
          create: true,
          cells: {
            品項: String(detail.item ?? ''),
            數量: toNumber(detail.quantity),
            單價: toNumber(detail.unitPrice),
            金額: toNumber(detail.amount),
            電子發票: [rowId],
          },
        })),
      })
    }
  } catch (error) {
    try {
      await invoiceTable.remove(rowId)
    } catch {
      // 已經刪不掉就打開始終會報錯，下次同步再處理
    }
    throw error
  }
}

function toNullableText(value: unknown): string | null {
  if (value === null || value === undefined) return null
  const text = String(value)
  return text === '' ? null : text
}

async function syncMonth(
  env: Env,
  session: Session,
  existing: Set<string>,
  year: number,
  month: number,
  now: { year: number; month: number },
  stage: (text: string) => void,
): Promise<{ scanned: number; added: number }> {
  stage(`同步 ${year}-${String(month).padStart(2, '0')}：取得 JWT`)
  const authHeaders = { 'content-type': 'application/json', authorization: `Bearer ${session.sid}`, referer: REFERER_DETAIL }
  const mm = String(month).padStart(2, '0')
  const lastDay = new Date(year, month, 0).getDate()
  const searchStartDate = `${year}-${mm}-01T00:00:00.000Z`
  const searchEndDate =
    now.year === year && now.month === month
      ? new Date().toISOString()
      : `${year}-${mm}-${String(lastDay).padStart(2, '0')}T00:00:00.000Z`

  await sleep(REQUEST_DELAY)
  const jwtRes = await envFetch(env, session.jar, '/btc/cloud/api/btc502w/getSearchCarrierInvoiceListJWT', {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      cardCode: '',
      carrierId2: '',
      searchStartDate,
      searchEndDate,
      invoiceStatus: 'all',
      isSearchAll: 'true',
    }),
  })
  if (!jwtRes.ok) throw new Error(`JWT HTTP ${jwtRes.status}`)
  const tokenText = await jwtRes.text()
  const jwtInfo = `JWT ${jwtRes.status} len=${tokenText.length} quote=${tokenText.startsWith('"')}`

  let totalPages = 0
  let currentPage = 0
  let scanned = 0
  let added = 0
  stage(`同步 ${year}-${String(month).padStart(2, '0')}：搜尋發票`)
  do {
    await sleep(REQUEST_DELAY)
    const searchRes = await envFetch(
      env,
      session.jar,
      `/btc/cloud/api/btc502w/searchCarrierInvoice?page=${currentPage}&size=100`,
      { method: 'POST', headers: authHeaders, body: JSON.stringify({ token: tokenText }) },
    )
    if (!searchRes.ok) {
      const errBody = (await searchRes.text()).slice(0, 160)
      throw new Error(`search HTTP ${searchRes.status} (${jwtInfo}) ${errBody}`)
    }
    const search = (await searchRes.json()) as SearchResponse
    if (search.title === 'Session has expired, please try again.') throw new Error('session expired')
    totalPages = Number(search.totalPages ?? 0)
    const content = Array.isArray(search.content) ? search.content : []
    for (const item of content) {
      scanned++
      const invoiceNumber = String(item.invoiceNumber ?? '')
      if (!invoiceNumber || existing.has(invoiceNumber)) continue
      stage(`同步 ${year}-${String(month).padStart(2, '0')}：取得發票資料與明細`)
      await sleep(REQUEST_DELAY)
      const detailDataRes = await envFetch(
        env,
        session.jar,
        '/btc/cloud/api/btc502w/getCarrierInvoiceDetailData?page=0&size=100',
        { method: 'POST', headers: authHeaders, body: JSON.stringify({ invoiceToken: item.token }) },
      )
      if (!detailDataRes.ok) {
        const errBody = (await detailDataRes.text()).slice(0, 160)
        throw new Error(`detail data HTTP ${detailDataRes.status} ${errBody}`)
      }
      const detailPayload = (await detailDataRes.json()) as {
        invoiceData?: ApiRecord
        invoiceDetails?: unknown
        allowances?: unknown
      }
      const invoiceData = detailPayload.invoiceData
      if (!invoiceData) throw new Error('detail data missing invoiceData')
      const rawDetails = detailPayload.invoiceDetails
      const invoiceDetail = {
        content: Array.isArray(rawDetails)
          ? rawDetails
          : Array.isArray((rawDetails as { content?: unknown } | undefined)?.content)
            ? ((rawDetails as { content: ApiRecord[] }).content)
            : [],
      } as DetailResponse
      const details = Array.isArray(invoiceDetail.content) ? invoiceDetail.content : []
      stage(`同步 ${year}-${String(month).padStart(2, '0')}：寫入資料庫`)
      await saveInvoice(env, invoiceNumber, invoiceData, details)
      existing.add(invoiceNumber)
      added++
    }
    currentPage++
  } while (currentPage < totalPages)
  return { scanned, added }
}

async function syncEinvoice(env: Env, stage: (text: string) => void) {
  stage('載入 OCR 模型')
  const { session: ortSession, chars } = await loadResources(env)
  stage('讀取現有發票')
  const existing = await loadExisting(env)
  const nowDate = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' })
  const [nowYearStr, nowMonthStr] = nowDate.split('-')
  const now = { year: Number(nowYearStr), month: Number(nowMonthStr) }

  const months: { year: number; month: number }[] = []
  for (let i = 0; i < MONTHS_BACK; i++) {
    const month = now.month - i
    if (month <= 0) months.push({ year: now.year - 1, month: month + 12 })
    else months.push({ year: now.year, month })
  }

  let session: Session | null = null
  let added = 0
  let scanned = 0
  for (const target of months) {
    let attempt = 0
    let done = false
    while (attempt < 3 && !done) {
      try {
        if (!session) session = await login(env, ortSession, chars, stage)
        const result = await syncMonth(env, session, existing, target.year, target.month, now, stage)
        added += result.added
        scanned += result.scanned
        done = true
      } catch (error) {
        attempt++
        const message = error instanceof Error ? error.message : String(error)
        if (message.includes('帳號或密碼錯誤')) throw error
        session = null
        if (attempt >= 3) throw error
        console.log('[發票管家] 重試同步', target.year, target.month, '次數', attempt)
      }
    }
  }
  return { scanned, added }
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
    let status = '成功'
    let message = ''
    let result = { scanned: 0, added: 0 }
    try {
      result = await syncEinvoice(env, stage)
      message = `新增 ${result.added} 張，掃描 ${result.scanned} 張`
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