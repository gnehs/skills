import type { Cells, Env } from '@aina/sdk'

/** 登入之後的連線。call 會帶著 cookie。 */
export type Session = { sid: string; call: (path: string, init: RequestInit) => Promise<Response> }
export type Deps = {
  env: Pick<Env, 'database' | 'sql'>
  database: string
  login: () => Promise<Session>
  sleep: (ms: number) => Promise<unknown>
  /** 毫秒 */
  now: () => number
  stage: (text: string) => void
}
export type Result = {
  scanned: number
  added: number
  /** 這次拿到明細的張數 */
  filled: number
  /** 還沒拿到明細的張數，下次接著補 */
  waiting: number
  /** 平台說請求太多，這次先停了 */
  throttled: boolean
  /** 平台要求等幾秒，沒說就是 null */
  retryAfter: number | null
  /** 有一張讀不到的原因 */
  problem: string
}

type ApiRecord = Record<string, unknown>
type Listed = { no: string; token: unknown; raw: ApiRecord }
type Known = { id: string; fetched: boolean; empty: boolean; status: string | null }
type Month = { year: number; month: number }

const REFERER = 'https://www.einvoice.nat.gov.tw/portal/btc/mobile/btc502w/detail'
const API = '/btc/cloud/api/btc502w'
const MONTHS_BACK = 2
/** 一次只送一個請求，中間停這麼久 */
const PACE_LIST = 800
const PACE_DETAIL = 2500
/** 被擋過一次之後放得更慢 */
const PACE_SLOW = 6000
/** 平台說請求太多時依序等這麼久再試，都不行就留給下一次 */
const WAITS = [20_000, 60_000]
const LONGEST_WAIT = 90_000
const BUDGET = 150_000
/** 拿過明細但是空的，賣方可能晚一點才上傳，每次最多再問這麼多張 */
const RECHECK = 10

export class Throttled extends Error {
  constructor(readonly retryAfter: number | null) {
    super('平台說請求太多（HTTP 429）')
  }
}
class Expired extends Error {}

export function retryAfter(value: string | null, now: number): number | null {
  if (!value) return null
  if (/^\d+$/.test(value.trim())) return Number(value) * 1000
  const at = Date.parse(value)
  return Number.isNaN(at) ? null : Math.max(0, at - now)
}

export function toNumber(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0
  const n = Number(String(value ?? '').replace(/[$,]/g, '').trim())
  return Number.isFinite(n) ? n : 0
}

const text = (value: unknown): string | null => (value === null || value === undefined || value === '' ? null : String(value))

function taipei(raw: string): { date: string; time: string } | null {
  const d = new Date(raw.trim().replace(/^(\d{4}-\d{2}-\d{2}) /, '$1T'))
  if (Number.isNaN(d.getTime())) return null
  return {
    date: d.toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }),
    time: d.toLocaleTimeString('sv-SE', { timeZone: 'Asia/Taipei', hour12: false }),
  }
}

/** 清單上的日期有好幾種寫法：20261225、1151225、2026/12/25、2026-12-24T16:00:00Z。看不懂就是 null。 */
export function listedAt(raw: ApiRecord): { date: string; time: string | null } | null {
  const instant = text(raw.invoiceInstantDate)
  const exact = instant ? taipei(instant) : null
  if (exact) return exact
  const clock = /^(\d{2}):?(\d{2}):?(\d{2})$/.exec(text(raw.invoiceTime) ?? '')
  const time = clock ? `${clock[1]}:${clock[2]}:${clock[3]}` : null
  const day = text(raw.invoiceDate)
  if (!day) return null
  if (/T\d{2}:/.test(day)) {
    const at = taipei(day)
    return at && { date: at.date, time: time ?? (at.time === '00:00:00' ? null : at.time) }
  }
  const parts = /^(\d{3,4})[-/]?(\d{2})[-/]?(\d{2})$/.exec(day.trim())
  if (!parts) return null
  const year = Number(parts[1]) < 1911 ? Number(parts[1]) + 1911 : Number(parts[1])
  const date = `${year}-${parts[2]}-${parts[3]}`
  return Number.isNaN(Date.parse(date)) ? null : { date, time }
}

const filled = (cells: Cells): Cells => Object.fromEntries(Object.entries(cells).filter(([, v]) => v !== null))

/** 只看清單就知道的部分。明細拿不到時，至少店名、金額和日期先進來。 */
function headerCells({ no, raw }: Listed): Cells | null {
  const at = listedAt(raw)
  if (!at || !text(raw.sellerName) || text(raw.totalAmount) === null) return null
  return filled({
    發票號碼: no,
    發票日期: at.date,
    發票時間: at.time,
    總金額: toNumber(raw.totalAmount),
    狀態: text(raw.extStatus),
    賣方名稱: text(raw.sellerName),
    賣方統編: text(raw.sellerId),
    幣別: text(raw.currency),
  })
}

function fullCells(no: string, data: ApiRecord): Cells {
  const instant = text(data.invoiceInstantDate)
  const at = instant ? taipei(instant) : null
  return filled({
    發票號碼: no,
    發票日期: at?.date ?? null,
    發票時間: at?.time ?? null,
    開立時間: instant,
    總金額: toNumber(data.totalAmount),
    狀態: text(data.extStatus),
    捐贈註記: text(data.donateMark),
    賣方名稱: text(data.sellerName),
    賣方統編: text(data.sellerId),
    幣別: text(data.currency),
    賣方地址: text(data.sellerAddress),
    買方名稱: text(data.buyerName),
    主要備註: text(data.mainRemark),
    載具註記: text(data.alwFlag),
    隨機碼: text(data.randomNumber),
    字軌狀態: text(data.invoiceStrStatus),
  })
}

export function recentMonths(now: number): Month[] {
  const [year, month] = new Date(now).toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }).split('-').map(Number) as [number, number]
  return Array.from({ length: MONTHS_BACK }, (_, i) => (month - i > 0 ? { year, month: month - i } : { year: year - 1, month: month - i + 12 }))
}

export async function sync({ env, database, login, sleep, now, stage }: Deps): Promise<Result> {
  const started = now()
  const db = env.database(database)
  const invoices = db.table('電子發票')
  const details = db.table('發票明細')
  const months = recentMonths(now())

  /** 送一個請求。被擋就照平台說的時間等，沒說就等久一點；還是不行就丟出 Throttled，不再重新登入重來。 */
  async function ask(session: Session, path: string, body: unknown): Promise<Response> {
    for (let k = 0; ; k++) {
      const res = await session.call(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${session.sid}`, referer: REFERER },
        body: JSON.stringify(body),
      })
      if (res.status === 401 || res.status === 403) throw new Expired(`登入過期（HTTP ${res.status}）`)
      if (res.status !== 429) return res
      await res.text()
      const told = retryAfter(res.headers.get('retry-after'), now())
      const wait = Math.max(told ?? 0, WAITS[k] ?? 0)
      if (k >= WAITS.length || wait > LONGEST_WAIT || now() - started + wait > BUDGET) throw new Throttled(told)
      await sleep(wait)
    }
  }

  async function list(session: Session, { year, month }: Month): Promise<Listed[]> {
    const mm = String(month).padStart(2, '0')
    stage(`讀取 ${year}-${mm} 的發票清單`)
    const last = String(new Date(year, month, 0).getDate()).padStart(2, '0')
    const current = months[0]!.year === year && months[0]!.month === month
    await sleep(PACE_LIST)
    const jwt = await ask(session, `${API}/getSearchCarrierInvoiceListJWT`, {
      cardCode: '',
      carrierId2: '',
      searchStartDate: `${year}-${mm}-01T00:00:00.000Z`,
      searchEndDate: current ? new Date(now()).toISOString() : `${year}-${mm}-${last}T00:00:00.000Z`,
      invoiceStatus: 'all',
      isSearchAll: 'true',
    })
    if (!jwt.ok) throw new Error(`JWT HTTP ${jwt.status}`)
    const token = await jwt.text()
    const found: Listed[] = []
    let pages = 1
    for (let page = 0; page < pages; page++) {
      await sleep(PACE_LIST)
      const res = await ask(session, `${API}/searchCarrierInvoice?page=${page}&size=100`, { token })
      if (!res.ok) throw new Error(`search HTTP ${res.status} ${(await res.text()).slice(0, 160)}`)
      const body = (await res.json()) as { title?: string; totalPages?: number; content?: ApiRecord[] }
      if (body.title === 'Session has expired, please try again.') throw new Expired('登入過期')
      pages = Number(body.totalPages ?? 0)
      for (const raw of Array.isArray(body.content) ? body.content : []) {
        const no = text(raw.invoiceNumber)
        if (no) found.push({ no, token: raw.token, raw })
      }
    }
    return found
  }

  async function detail(session: Session, item: Listed): Promise<{ data: ApiRecord; lines: ApiRecord[] }> {
    const res = await ask(session, `${API}/getCarrierInvoiceDetailData?page=0&size=100`, { invoiceToken: item.token })
    if (!res.ok) throw new Error(`明細 HTTP ${res.status}`)
    const body = (await res.json()) as { title?: string; invoiceData?: ApiRecord; invoiceDetails?: unknown }
    if (body.title === 'Session has expired, please try again.') throw new Expired('登入過期')
    if (!body.invoiceData) throw new Error('平台沒有回傳發票內容')
    const rows = Array.isArray(body.invoiceDetails) ? body.invoiceDetails : (body.invoiceDetails as { content?: unknown } | undefined)?.content
    return { data: body.invoiceData, lines: Array.isArray(rows) ? (rows as ApiRecord[]) : [] }
  }

  stage('讀取現有發票')
  const known = await loadKnown(env, months.at(-1)!)
  const numbers = await loadNumbers(invoices)

  // 登入和清單。登入過期或連線出錯才重新登入，被擋不重來，重來只會送出更多請求
  let session: Session | null = null
  let listed = new Map<string, Listed>()
  let blocked: Throttled | null = null
  for (let attempt = 1; ; attempt++) {
    try {
      session = await login()
      listed = new Map()
      for (const month of months) for (const item of await list(session, month)) listed.set(item.no, item)
      break
    } catch (error) {
      if (error instanceof Throttled) {
        if (!listed.size) throw error
        blocked = error
        break
      }
      if (attempt >= 3 || /帳號或密碼錯誤/.test(error instanceof Error ? error.message : '')) throw error
      await sleep(5000 * attempt)
    }
  }

  stage('寫入新的發票')
  let added = 0
  const todo: Listed[] = []
  const recheck: Listed[] = []
  for (const item of listed.values()) {
    const old = known.get(item.no)
    if (old) {
      const status = text(item.raw.extStatus)
      if (old.status !== null && status !== null && status !== old.status) await invoices.change(old.id, () => ({ 狀態: status }))
      if (old.empty) (old.fetched ? recheck : todo).push(item)
      continue
    }
    // 兩個月以前就有的，不用再問
    if (numbers.has(item.no)) continue
    const cells = headerCells(item)
    if (cells) {
      known.set(item.no, { id: await invoices.insert(cells), fetched: false, empty: true, status: text(item.raw.extStatus) })
      added++
    }
    todo.push(item)
  }

  stage('讀取明細')
  const queue = [...todo, ...recheck.slice(0, RECHECK)]
  const must = new Set(todo.map((t) => t.no))
  let got = 0
  let failures = 0
  let problem = ''
  let relogged = false
  let pace = PACE_DETAIL
  for (let k = 0; k < queue.length && !blocked && failures < 3; k++) {
    if (now() - started > BUDGET) break
    const item = queue[k]!
    await sleep(pace)
    try {
      const before = now()
      const { data, lines } = await detail(session!, item)
      if (now() - before >= WAITS[0]!) pace = PACE_SLOW
      const cells = fullCells(item.no, data)
      const old = known.get(item.no)
      let id = old?.id
      // 先寫發票再寫品項：中途斷掉時，沒有品項的那張下次會再補
      if (id) await invoices.change(id, () => cells)
      else {
        id = await invoices.insert(cells)
        added++
      }
      const row = id
      if (lines.length) {
        await details.write({
          rows: lines.map((d) => ({
            create: true as const,
            cells: { 品項: String(d.item ?? ''), 數量: toNumber(d.quantity), 單價: toNumber(d.unitPrice), 金額: toNumber(d.amount), 電子發票: [row] },
          })),
        })
      }
      if (must.delete(item.no)) got++
      else if (lines.length) got++
      failures = 0
    } catch (error) {
      if (error instanceof Throttled) blocked = error
      else if (error instanceof Expired && !relogged) {
        // 清單上的憑證跟著登入走，所以清單也要重讀
        relogged = true
        try {
          session = await login()
          for (const month of months) for (const fresh of await list(session, month)) listed.set(fresh.no, fresh)
          for (let n = k; n < queue.length; n++) queue[n] = listed.get(queue[n]!.no) ?? queue[n]!
          k--
        } catch (again) {
          if (again instanceof Throttled) blocked = again
          else {
            problem = again instanceof Error ? again.message : String(again)
            break
          }
        }
      } else {
        // 一張讀不到就跳過，其他的照樣讀
        failures++
        problem = error instanceof Error ? error.message : String(error)
      }
    }
  }
  return { scanned: listed.size, added, filled: got, waiting: must.size, throttled: blocked !== null, retryAfter: blocked?.retryAfter == null ? null : Math.ceil(blocked.retryAfter / 1000), problem }
}

/** 這兩個月已經有的發票，還有哪幾張沒有品項 */
async function loadKnown(env: Pick<Env, 'sql'>, { year, month }: Month): Promise<Map<string, Known>> {
  const from = `${year}-${String(month).padStart(2, '0')}-01`
  const known = new Map<string, Known>()
  for (let skip = 0; ; skip += 400) {
    const { rows } = await env.sql(`SELECT i._row_id, i."發票號碼", i."隨機碼", i."開立時間", i."狀態",
      EXISTS (SELECT 1 FROM "發票明細" d WHERE json_extract(d."電子發票", '$[0]') = i._row_id)
      FROM "電子發票" i WHERE i."發票日期" >= '${from}' ORDER BY i._row_id LIMIT 400 OFFSET ${skip}`)
    for (const [id, no, code, issued, status, has] of rows)
      if (no) known.set(String(no), { id: String(id), fetched: code !== null || issued !== null, empty: !has, status: status === null ? null : String(status) })
    if (rows.length < 400) return known
  }
}

async function loadNumbers(table: { query: ReturnType<Env['database']>['query'] }): Promise<Set<string>> {
  const numbers = new Set<string>()
  for (let offset = 0; ; ) {
    const result = await table.query({ columns: ['發票號碼'], limit: 500, offset })
    for (const row of result.rows) {
      const value = row.cells['發票號碼']
      if (typeof value === 'string' && value) numbers.add(value)
    }
    offset += result.rows.length
    if (!result.rows.length || offset >= result.total) return numbers
  }
}

/** 寫進「同步紀錄」的狀態和說明。畫面也會讀，所以寫成人看得懂的話。 */
export function report(r: Result): { status: '成功' | '部分完成'; note: string } {
  const parts = [`新增 ${r.added} 張，掃描 ${r.scanned} 張`]
  if (r.filled) parts.push(`拿到 ${r.filled} 張的明細`)
  if (r.waiting) parts.push(`還有 ${r.waiting} 張的明細下次再補`)
  if (r.throttled) parts.push(`平台說請求太多（HTTP 429）${r.retryAfter === null ? '' : `，要等 ${r.retryAfter} 秒`}`)
  if (r.problem) parts.push(r.problem)
  return { status: r.waiting || r.throttled ? '部分完成' : '成功', note: parts.join('；') }
}
