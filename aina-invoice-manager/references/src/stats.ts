/** 分析頁的計算。金額都是台幣，美元的發票另外列。 */
import type { Invoice } from './data'
import { day, isoOf } from './format'
import { CATS, type Cat } from './stores'

export type Scope = { year: number | null; month: number | null }
export type Span = { from: string; to: string }

const DAY = 86400000
const pad = (n: number) => String(n).padStart(2, '0')
const shiftYear = (iso: string, by: number) => {
  const d = day(iso)
  const last = new Date(d.getFullYear() + by, d.getMonth() + 1, 0).getDate()
  return isoOf(new Date(d.getFullYear() + by, d.getMonth(), Math.min(d.getDate(), last)))
}
export const inside = (i: Invoice, span: Span) => i.date >= span.from && i.date <= span.to
export const sum = (list: Invoice[]) => list.reduce((t, i) => t + (i.usd ? 0 : i.amount), 0)
export const days = (span: Span) => Math.round((day(span.to).getTime() - day(span.from).getTime()) / DAY) + 1

/** 選到的期間，還沒過完的只到今天。 */
export function spanOf(scope: Scope, first: string, now: string): Span {
  if (!scope.year) return { from: first, to: now }
  const m = scope.month
  const from = `${scope.year}-${pad(m ?? 1)}-01`
  const to = m ? isoOf(new Date(scope.year, m, 0)) : `${scope.year}-12-31`
  return { from: from < first ? first : from, to: to > now ? now : to }
}

/**
 * 和去年比時，只比兩邊都有紀錄、也都過完的那一段，不然還沒過完的今年永遠比較少。
 * 沒有可以比的就回 null。
 */
export function rival(scope: Scope, span: Span, first: string): { now: Span; then: Span } | null {
  if (!scope.year) return null
  const then = { from: shiftYear(span.from, -1), to: shiftYear(span.to, -1) }
  if (then.to < first) return null
  if (then.from < first) then.from = first
  return { now: { from: shiftYear(then.from, 1), to: span.to }, then }
}

export type CatSum = { cat: Cat; name: string; total: number; count: number; before: number | null }
export function byCat(list: Invoice[], now: Invoice[] | null, then: Invoice[] | null): CatSum[] {
  const total = (from: Invoice[], cat: Cat) => sum(from.filter((i) => i.cat === cat))
  return CATS.map(({ id, name }) => {
    const mine = list.filter((i) => i.cat === id)
    const before = now && then ? total(now, id) - total(then, id) : null
    return { cat: id, name, total: sum(mine), count: mine.length, before }
  }).filter((c) => c.count > 0)
}

export type StoreSum = { brand: string; cat: Cat; total: number; count: number }
export function byStore(list: Invoice[]): StoreSum[] {
  const found = new Map<string, StoreSum>()
  for (const i of list) {
    if (i.usd) continue
    const at = found.get(i.brand) ?? { brand: i.brand, cat: i.cat, total: 0, count: 0 }
    at.total += i.amount
    at.count++
    found.set(i.brand, at)
  }
  return [...found.values()]
}

export type MonthSum = { key: string; month: number; year: number; total: number; count: number; cats: [Cat, number][]; before: number | null }
export function byMonth(all: Invoice[], scope: Scope, first: string, now: string): MonthSum[] {
  const totals = new Map<string, { count: number; cats: Map<Cat, number> }>()
  for (const i of all) {
    const key = i.date.slice(0, 7)
    const at = totals.get(key) ?? { count: 0, cats: new Map() }
    at.count++
    if (!i.usd) at.cats.set(i.cat, (at.cats.get(i.cat) ?? 0) + i.amount)
    totals.set(key, at)
  }
  const of = (key: string) => [...(totals.get(key)?.cats.values() ?? [])].reduce((a, b) => a + b, 0)
  const keys: string[] = []
  const [fy = 0, fm = 1] = first.split('-').map(Number)
  const [ny = 0, nm = 1] = now.split('-').map(Number)
  if (scope.year) for (let m = 1; m <= 12; m++) keys.push(`${scope.year}-${pad(m)}`)
  else for (let y = fy, m = fm; y < ny || (y === ny && m <= nm); m === 12 ? ((m = 1), y++) : m++) keys.push(`${y}-${pad(m)}`)
  return keys.map((key) => {
    const [year = 0, month = 1] = key.split('-').map(Number)
    const last = `${year - 1}-${pad(month)}`
    const at = totals.get(key)
    return {
      ...{ key, year, month, total: of(key), count: at?.count ?? 0 },
      cats: CATS.flatMap((c) => (at?.cats.get(c.id) ? [[c.id, at.cats.get(c.id)!] as [Cat, number]] : [])),
      before: scope.year && last >= first.slice(0, 7) ? of(last) : null,
    }
  })
}

/** 星期 × 小時。網購和電信是系統開的時間，不是人出門的時間，不算。 */
export function byHour(list: Invoice[]) {
  const cells = Array.from({ length: 7 }, () => new Array<number>(24).fill(0))
  let count = 0
  for (const i of list) {
    if (i.cat === 'net' || i.cat === 'subs' || !i.time) continue
    const h = Number(i.time.slice(0, 2))
    // 星期一排第一
    const w = (day(i.date).getDay() + 6) % 7
    cells[w]![h]!++
    count++
  }
  let top = { w: 0, h: 0, n: 0 }
  cells.forEach((row, w) => row.forEach((n, h) => n > top.n && (top = { w, h, n })))
  const weekend = cells[5]!.concat(cells[6]!).reduce((a, b) => a + b, 0)
  return { cells, count, top, weekend }
}

export type Fixed = { brand: string; cat: Cat; usd: boolean; monthly: number; months: (number | null)[]; last: string; alive: boolean }
const median = (list: number[]) => {
  const s = [...list].sort((a, b) => a - b)
  const mid = s.length >> 1
  return s.length ? (s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2) : 0
}
/** 軟體電信裡，最近十二個月至少出現在三個月的店。每月金額取有出帳那幾個月的中位數。 */
export function fixed(all: Invoice[], to: string): { months: string[]; rows: Fixed[] } {
  const end = day(to)
  const months = Array.from({ length: 12 }, (_, i) => isoOf(new Date(end.getFullYear(), end.getMonth() - 11 + i, 1)).slice(0, 7))
  const found = new Map<string, Invoice[]>()
  for (const i of all) {
    if (i.cat !== 'subs' || i.amount <= 0 || i.date > to || i.date.slice(0, 7) < months[0]!) continue
    found.set(i.brand, [...(found.get(i.brand) ?? []), i])
  }
  const rows = [...found].flatMap(([brand, list]): Fixed[] => {
    const totals = months.map((m) => {
      const mine = list.filter((i) => i.date.startsWith(m))
      return mine.length ? mine.reduce((t, i) => t + i.amount, 0) : null
    })
    const paid = totals.filter((t): t is number => t !== null)
    if (paid.length < 3) return []
    const last = list.reduce((a, i) => (i.date > a ? i.date : a), '')
    // 上個月和這個月都沒有，多半是停了
    const alive = totals[11] !== null || totals[10] !== null
    return [{ brand, cat: list[0]!.cat, usd: list[0]!.usd, monthly: median(paid.slice(-6)), months: totals, last, alive }]
  })
  rows.sort((a, b) => Number(b.alive) - Number(a.alive) || Number(a.usd) - Number(b.usd) || b.monthly - a.monthly)
  return { months, rows }
}

export type Habit = { name: string; brand: string; count: number; total: number; first: number; latest: number }
const NOT_A_THING =
  /折|費$|費用|抵|讓$|優惠|促$|促銷|餐飲|^餐費|食品飲食|訂購商品|訂閱|subscription|稅|google|github|cloud|總額|業務|塑膠袋|購物袋|^\(|備註|點數|紅利|支付|自由配|^[\d\W]+$/i
/** 同一家店買過最多次的品項，和它的單價從多少變成多少。 */
export function habits(list: Invoice[]): Habit[] {
  const found = new Map<string, Habit>()
  // 舊的在前，first 才是最早的價錢
  for (let k = list.length - 1; k >= 0; k--) {
    const i = list[k]!
    if (i.usd || i.cat === 'subs') continue
    const seen = new Set<string>()
    for (const item of i.items) {
      if (item.amount <= 0 || item.qty <= 0 || NOT_A_THING.test(item.name)) continue
      const key = `${i.brand}\n${item.name}`
      const at = found.get(key) ?? { name: item.name, brand: i.brand, count: 0, total: 0, first: item.price, latest: 0 }
      if (!seen.has(key)) at.count++
      seen.add(key)
      at.total += item.amount
      at.latest = item.price
      found.set(key, at)
    }
  }
  return [...found.values()].filter((h) => h.count > 2).sort((a, b) => b.count - a.count)
}
