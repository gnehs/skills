import { sql, watch } from '@aina/sdk'
import { useSyncExternalStore } from 'react'
import { type Cat, store } from './stores'

const DB = 'nd_REPLACE_WITH_DATABASE_ID'

export type Item = { name: string; qty: number; price: number; amount: number }
export type Invoice = {
  id: string
  no: string
  date: string
  time: string
  /** 公司全名，發票上的寫法 */
  legal: string
  brand: string
  branch: string
  cat: Cat
  amount: number
  /** 美元計價。不和台幣加在一起 */
  usd: boolean
  tax: string
  addr: string
  code: string
  note: string
  items: Item[]
  /** 搜尋用，全部小寫 */
  text: string
}
/** partly：發票進來了，還有幾張的明細平台沒給，下次再補 */
export type Sync = { at: string; ok: boolean; partly: boolean; note: string; added: number }
export type Book = {
  /** 新的在前 */
  invoices: Invoice[] | null
  /** 明細比發票晚一點到 */
  itemsReady: boolean
  syncs: Sync[]
  error: string
}

/** 一次讀完：每一段回一格 JSON，比 500 列一頁少很多趟。 */
const SLICE = 700
const invoiceSql = (skip: number) => `SELECT json_group_array(json_array(i,a,b,c,d,e,f,g,h,k,l)) FROM (
  SELECT _row_id i,"發票號碼" a,"發票日期" b,"發票時間" c,"賣方名稱" d,"總金額" e,"幣別" f,"賣方統編" g,"賣方地址" h,"隨機碼" k,"主要備註" l
  FROM "電子發票" ORDER BY _row_id LIMIT ${SLICE} OFFSET ${skip})`
const itemSql = (skip: number) => `SELECT json_group_array(json_array(i,a,b,c,d)) FROM (
  SELECT json_extract("電子發票",'$[0]') i,"品項" a,"數量" b,"單價" c,"金額" d
  FROM "發票明細" ORDER BY _row_id LIMIT ${SLICE} OFFSET ${skip})`

type Cell = string | number | null

async function readAll(table: string, query: (skip: number) => string) {
  const { rows } = await sql(`SELECT COUNT(*) FROM "${table}"`)
  const total = Number(rows[0]?.[0] ?? 0)
  const slices = await Promise.all(
    Array.from({ length: Math.ceil(total / SLICE) }, (_, i) =>
      sql(query(i * SLICE)).then((r: { rows: Cell[][] }) => JSON.parse(String(r.rows[0]?.[0] ?? '[]')) as Cell[][]),
    ),
  )
  return slices.flat()
}

export const plain = (text: string) => text.normalize('NFKC').toLowerCase()
const s = (v: Cell | undefined) => (v == null ? '' : String(v))

/** 品名前面常有收銀機的記號：*(E)鮮奶、ＭＩＬＫ */
const itemName = (raw: string) =>
  raw
    .normalize('NFKC')
    .replace(/^[*\s]*(\([A-Z]\s*\))?[*\s]*(i_|d(?=摩斯))?/, '')
    .replace(/^﹝(.+)﹞$/, '$1')
    .replace(/^(0\s+(?=\D)|★\s*)/, '')
    .trim() || raw

/** GitHub 和 Cloudflare 以美元開立，早期的發票沒有寫幣別。 */
const inDollars = (currency: string, legal: string) =>
  currency ? currency !== 'TWD' : /^(github|cloudflare)/i.test(legal)

let book: Book = { invoices: null, itemsReady: false, syncs: [], error: '' }
const listeners = new Set<() => void>()
const put = (next: Partial<Book>) => {
  book = { ...book, ...next }
  for (const tell of listeners) tell()
}

let run = 0
async function load() {
  const mine = ++run
  try {
    const items = readAll('發票明細', itemSql)
    items.catch(() => {})
    const syncs = sql('SELECT "時間","狀態","說明","新增" FROM "同步紀錄" ORDER BY "時間" DESC LIMIT 30')
    syncs.catch(() => {})
    const invoices: Invoice[] = (await readAll('電子發票', invoiceSql)).map((r) => {
      const legal = s(r[4]) || '沒有店名'
      const { brand, branch, cat } = store(legal)
      const no = s(r[1])
      return {
        ...{ id: s(r[0]), no, date: s(r[2]), time: s(r[3]).slice(0, 5), legal, brand, branch, cat },
        ...{ amount: Number(r[5] ?? 0), usd: inDollars(s(r[6]), legal), tax: s(r[7]), addr: s(r[8]).normalize('NFKC') },
        ...{ code: s(r[9]), note: s(r[10]).trim(), items: [], text: plain(`${brand} ${legal} ${no} ${s(r[2])}`) },
      }
    })
    if (mine !== run) return
    invoices.sort((a, b) => (a.date + a.time < b.date + b.time ? 1 : a.date + a.time > b.date + b.time ? -1 : a.id < b.id ? 1 : -1))
    // 重新讀取時先留著舊的明細，畫面才不會閃
    if (!book.itemsReady) put({ invoices, error: '' })

    const byId = new Map(invoices.map((i) => [i.id, i]))
    for (const [id, name, qty, price, amount] of await items) {
      const inv = byId.get(s(id))
      if (!inv) continue
      const item = { name: itemName(s(name)), qty: Number(qty ?? 0), price: Number(price ?? 0), amount: Number(amount ?? 0) }
      inv.items.push(item)
      inv.text += ` ${plain(item.name)}`
    }
    if (mine !== run) return
    // 換成新的物件，畫面才知道這幾列多了品項
    put({ invoices: invoices.map((i) => ({ ...i })), itemsReady: true, error: '' })
    const { rows } = await syncs
    if (mine !== run) return
    put({ syncs: rows.map((r) => ({ at: s(r[0]), ok: r[1] === '成功', partly: r[1] === '部分完成', note: s(r[2]), added: Number(r[3] ?? 0) })) })
  } catch (e) {
    if (mine === run) put({ error: e instanceof Error ? e.message : String(e) })
  }
}

let started = false
function subscribe(tell: () => void) {
  listeners.add(tell)
  if (!started) {
    started = true
    void load()
    let wait = 0
    watch([DB], () => {
      window.clearTimeout(wait)
      wait = window.setTimeout(() => void load(), 1200)
    })
  }
  return () => {
    listeners.delete(tell)
  }
}

export const useBook = () => useSyncExternalStore(subscribe, () => book)
export const reload = () => {
  put({ error: '' })
  void load()
}
