import type { Invoice } from './data'

const WEEK = ['日', '一', '二', '三', '四', '五', '六']
export const day = (iso: string) => {
  const [y = 0, m = 1, d = 1] = iso.split('-').map(Number)
  return new Date(y, m - 1, d)
}
export const isoOf = (d: Date) => d.toLocaleDateString('sv')
export const weekday = (iso: string) => WEEK[day(iso).getDay()]!
export const today = () => isoOf(new Date())

export const num = (n: number) => Math.round(n).toLocaleString('en-US')
export const money = (n: number) => `${n < 0 ? '−' : ''}$${num(Math.abs(n))}`
export const price = (n: number, usd: boolean) =>
  usd ? `${n < 0 ? '−' : ''}US$${Math.abs(n).toLocaleString('en-US', { maximumFractionDigits: 2 })}` : money(n)
export const cost = (i: Invoice) => price(i.amount, i.usd)
/** 圖上的刻度：12.5 萬 */
export const short = (n: number) =>
  n >= 10000 ? `$${(n / 10000).toLocaleString('en-US', { maximumFractionDigits: 1 })} 萬` : money(n)
export const percent = (part: number, whole: number) => {
  const p = whole ? (part / whole) * 100 : 0
  return p > 0 && p < 1 ? '<1%' : `${Math.round(p)}%`
}

export const monthOf = (iso: string) => iso.slice(0, 7)
export const md = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`
/** 12 月 25 日（五），不是今年才寫年 */
export const longDate = (iso: string) =>
  `${iso.slice(0, 4) === today().slice(0, 4) ? '' : `${iso.slice(0, 4)} 年 `}${Number(iso.slice(5, 7))} 月 ${Number(iso.slice(8, 10))} 日（${weekday(iso)}）`
export const invoiceNo = (no: string) => (/^[A-Z]{2}\d{8}$/.test(no) ? `${no.slice(0, 2)}-${no.slice(2)}` : no)
