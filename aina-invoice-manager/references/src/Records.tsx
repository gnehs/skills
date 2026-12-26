import { X } from 'lucide-react'
import { memo, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Barcode } from './Barcode'
import { type Book, type Invoice, plain } from './data'
import { cost, longDate, md, money, num, percent, today, weekday } from './format'
import { Receipt, ReceiptSheet } from './Receipt'
import { type Filter, go, useRoute } from './route'
import { sum } from './stats'
import { CATS } from './stores'

const ROW = 60
const DAY_PAD = 17
const HEAD = 206

type Month = { key: string; invoices: Invoice[]; days: { date: string; invoices: Invoice[] }[]; total: number; height: number }

/** 視窗夠寬時發票留在右邊，不用打開又關掉。 */
function useWide() {
  const [wide, setWide] = useState(() => matchMedia('(min-width: 1120px)').matches)
  useEffect(() => {
    const m = matchMedia('(min-width: 1120px)')
    const on = () => setWide(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  return wide
}

export function match(all: Invoice[], { q, cat, brand }: Filter) {
  const words = plain(q).split(/\s+/).filter(Boolean)
  return all.filter((i) => (!cat || i.cat === cat) && (!brand || i.brand === brand) && words.every((w) => i.text.includes(w) || i.text.includes(w.replace('-', ''))))
}

function monthsOf(list: Invoice[]): Month[] {
  const months: Month[] = []
  for (const i of list) {
    const key = i.date.slice(0, 7)
    let m = months.at(-1)
    if (m?.key !== key) months.push((m = { key, invoices: [], days: [], total: 0, height: HEAD }))
    let d = m.days.at(-1)
    if (d?.date !== i.date) {
      m.days.push((d = { date: i.date, invoices: [] }))
      m.height += DAY_PAD
    }
    d.invoices.push(i)
    m.invoices.push(i)
    m.height += ROW
  }
  for (const m of months) m.total = sum(m.invoices)
  return months
}

export function Records({ book, onReset }: { book: Book; onReset: () => void }) {
  const { filter } = useRoute()
  const wide = useWide()
  const all = book.invoices
  const found = useMemo(() => (all ? match(all, filter) : []), [all, filter])
  const months = useMemo(() => monthsOf(found), [found])
  const ranked = useMemo(() => (filter.big ? [...found].sort((a, b) => sum([b]) - sum([a])) : []), [found, filter.big])
  const counts = useMemo(() => {
    const rest = all ? match(all, { ...filter, cat: null }) : []
    return new Map(CATS.map((c) => [c.id, rest.filter((i) => i.cat === c.id).length]))
  }, [all, filter])

  const [pick, setPick] = useState<string | null>(null)
  const [month, setMonth] = useState('')
  const shown = pick ? all?.find((i) => i.id === pick) : undefined
  const filtered = filter.q !== '' || filter.cat !== null || filter.brand !== ''

  /* 捲到哪個月：左邊的月份跟著亮，條碼上的指針走到畫面最上面那一張 */
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!months.length) return
    let frame = 0
    const look = () => {
      frame = 0
      const top = 150
      const sections = [...(list.current?.querySelectorAll<HTMLElement>('.mo') ?? [])]
      const now = sections.findLast((s) => s.getBoundingClientRect().top <= top) ?? sections[0]
      if (!now) return
      setMonth(now.dataset.month ?? '')
      const rows = now.querySelectorAll<HTMLElement>('.row')
      const bars = now.querySelectorAll<HTMLElement>('.bc-strip > i')
      const head = now.querySelector<HTMLElement>('.mo-bar')
      if (!rows.length || !head) return
      let low = 0
      let high = rows.length - 1
      while (low < high) {
        const mid = (low + high) >> 1
        if (rows[mid]!.getBoundingClientRect().bottom < top) low = mid + 1
        else high = mid
      }
      const stuck = head.getBoundingClientRect().top < 70 && now.getBoundingClientRect().top < -40
      head.toggleAttribute('data-stuck', stuck)
      const bar = bars[bars.length - 1 - low]
      const strip = bar?.parentElement
      // 用百分比：黏住時兩邊會長出字，條碼跟著變窄
      if (bar && strip) head.style.setProperty('--at', `${((bar.offsetLeft + (bar.offsetWidth * Number(bar.style.getPropertyValue('--s'))) / 2) / strip.offsetWidth) * 100}%`)
    }
    const on = () => {
      frame ||= requestAnimationFrame(look)
    }
    look()
    window.addEventListener('scroll', on, { passive: true })
    window.addEventListener('resize', on)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('scroll', on)
      window.removeEventListener('resize', on)
    }
  }, [months])

  /* 換了條件就回到最上面，不然會停在一段空白 */
  const seen = useRef(filter)
  useEffect(() => {
    if (seen.current !== filter) window.scrollTo(0, 0)
    seen.current = filter
  }, [filter])

  const jump = useCallback((i: Invoice) => {
    setPick(i.id)
    const section = document.getElementById(`m${i.date.slice(0, 7)}`)
    const row = document.getElementById(i.id)
    if (row) row.scrollIntoView({ block: 'center', behavior: 'smooth' })
    else section?.scrollIntoView()
  }, [])

  /* 上下鍵一張一張看 */
  const order = filter.big ? ranked : found
  useEffect(() => {
    if (!wide) return
    const press = (e: KeyboardEvent) => {
      const by = e.key === 'ArrowDown' || e.key === 'j' ? 1 : e.key === 'ArrowUp' || e.key === 'k' ? -1 : 0
      if (!by || e.metaKey || e.ctrlKey || e.altKey || (e.target instanceof HTMLElement && e.target.matches('input, textarea'))) return
      const next = order[Math.min(order.length - 1, Math.max(0, order.findIndex((i) => i.id === pick) + by))]
      if (!next) return
      e.preventDefault()
      setPick(next.id)
      const row = document.getElementById(next.id)
      row?.scrollIntoView({ block: 'nearest' })
      row?.focus({ preventScroll: true })
    }
    window.addEventListener('keydown', press)
    return () => window.removeEventListener('keydown', press)
  }, [wide, order, pick])

  if (!all) return <Waiting />
  const beside = shown ?? order[0]

  return (
    <main className="rec">
      <Rail months={months} now={filter.big ? '' : month} big={filter.big} />

      <div className="led">
        <div className="tools">
          <div className="chips" role="group" aria-label="分類">
            <button type="button" aria-pressed={!filter.cat} onClick={() => go({ filter: { ...filter, cat: null } })}>
              全部
            </button>
            {CATS.filter((c) => counts.get(c.id) || filter.cat === c.id).map((c) => (
              <button
                key={c.id}
                type="button"
                aria-pressed={filter.cat === c.id}
                aria-label={c.name}
                title={c.name}
                onClick={() => go({ filter: { ...filter, cat: filter.cat === c.id ? null : c.id } })}
              >
                <i data-cat={c.id} aria-hidden="true" />
                {c.short}
              </button>
            ))}
          </div>
          <div className="sort" role="group" aria-label="排列">
            <button type="button" aria-pressed={!filter.big} onClick={() => go({ filter: { ...filter, big: false } })}>
              時間
            </button>
            <button type="button" aria-pressed={filter.big} onClick={() => go({ filter: { ...filter, big: true } })}>
              金額
            </button>
          </div>
        </div>

        {filtered && found.length ? <Found list={found} filter={filter} onReset={onReset} /> : null}

        {!found.length ? (
          <div className="fp-none">
            <p className="fp-stop-title">
              {filter.q ? `沒有「${filter.q.trim()}」的發票` : '沒有符合的發票'}
            </p>
            {!book.itemsReady && filter.q ? <p>品項還在讀取，讀完會再找一次。</p> : null}
            <button type="button" className="fp-button" onClick={onReset}>
              看全部發票
            </button>
          </div>
        ) : filter.big ? (
          <Ranked list={ranked} pick={wide ? beside?.id : undefined} words={filter.q} onPick={setPick} />
        ) : (
          <div ref={list}>
            {months.map((m, k) => (
              <MonthSection key={m.key} month={m} early={k < 2} pick={wide ? beside?.id : undefined} words={filter.q} filtered={filtered} onPick={setPick} onJump={jump} />
            ))}
          </div>
        )}
      </div>

      {wide ? (
        <aside className="pane" aria-label="發票內容">
          {beside ? <Receipt key={beside.id} invoice={beside} all={all} ready={book.itemsReady} /> : null}
        </aside>
      ) : shown ? (
        <ReceiptSheet invoice={shown} all={all} ready={book.itemsReady} onClose={() => setPick(null)} />
      ) : null}
    </main>
  )
}

/** 找到什麼：一共幾張、多少錢，搜尋品項時另外算那個品項花了多少。 */
function Found({ list, filter, onReset }: { list: Invoice[]; filter: Filter; onReset: () => void }) {
  const words = plain(filter.q).split(/\s+/).filter(Boolean)
  const thing = useMemo(() => {
    if (words.length !== 1) return null
    let times = 0
    let total = 0
    for (const i of list) {
      if (i.usd) continue
      for (const t of i.items)
        if (t.amount > 0 && plain(t.name).includes(words[0]!)) {
          times += Math.max(1, t.qty)
          total += t.amount
        }
    }
    return times ? { times, total } : null
  }, [list, filter.q])
  const total = sum(list)
  const oldest = list.at(-1)!
  return (
    <section className="hit" aria-live="polite">
      <div>
        <p>
          {[filter.brand, filter.cat && CATS.find((c) => c.id === filter.cat)?.name, filter.q.trim() && `「${filter.q.trim()}」`].filter(Boolean).join('、')}
          <button type="button" onClick={onReset} aria-label="清除條件">
            <X aria-hidden="true" />
          </button>
        </p>
        <strong className="fp-big">{money(total)}</strong>
      </div>
      <p>
        <b className="fp-n">{num(list.length)}</b> 張發票，從 {longDate(oldest.date).replace(/（.*/, '')}到現在，平均一張 <b className="fp-n">{money(total / list.length)}</b>
        {thing ? (
          <>
            。只算品名符合的，買了 <b className="fp-n">{num(thing.times)}</b> 個，<b className="fp-n">{money(thing.total)}</b>
          </>
        ) : null}
      </p>
    </section>
  )
}

const Rail = memo(function Rail({ months, now, big }: { months: Month[]; now: string; big: boolean }) {
  const { filter } = useRoute()
  const most = Math.max(1, ...months.map((m) => m.total))
  const box = useRef<HTMLElement>(null)
  useEffect(() => {
    const el = box.current?.querySelector<HTMLElement>('[aria-current]')
    const nav = box.current
    if (!el || !nav || nav.scrollHeight <= nav.clientHeight) return
    const y = el.offsetTop
    if (y < nav.scrollTop + 40 || y > nav.scrollTop + nav.clientHeight - 60) nav.scrollTo({ top: y - nav.clientHeight / 2 })
  }, [now])
  let year = ''
  return (
    <nav className="rail" aria-label="月份" ref={box}>
      {months.map((m) => {
        const y = m.key.slice(0, 4)
        const first = y !== year
        year = y
        return (
          <div key={m.key}>
            {first ? <p className="fp-n">{y}</p> : null}
            <button
              type="button"
              aria-current={now === m.key ? 'true' : undefined}
              aria-label={`${y} 年 ${Number(m.key.slice(5))} 月，${money(m.total)}`}
              onClick={() => {
                const jump = () => document.getElementById(`m${m.key}`)?.scrollIntoView()
                if (!big) return jump()
                go({ filter: { ...filter, big: false } })
                requestAnimationFrame(() => requestAnimationFrame(jump))
              }}
            >
              <span className="fp-n">{Number(m.key.slice(5))}</span>
              <i style={{ width: `${Math.max(1, (m.total / most) * 100)}%` }} />
              <em className="fp-n">{num(m.total)}</em>
            </button>
          </div>
        )
      })}
    </nav>
  )
})

const MonthSection = memo(function MonthSection(p: {
  month: Month
  early: boolean
  pick: string | undefined
  words: string
  filtered: boolean
  onPick: (id: string) => void
  onJump: (i: Invoice) => void
}) {
  const { month: m } = p
  const box = useRef<HTMLElement>(null)
  const [near, setNear] = useState(p.early)
  // 幾千張發票不用同時在畫面上，快捲到的月份才畫
  useEffect(() => {
    const eye = new IntersectionObserver(([e]) => setNear(e!.isIntersecting), { rootMargin: '1400px 0px' })
    eye.observe(box.current!)
    return () => eye.disconnect()
  }, [])
  const y = m.key.slice(0, 4)
  const mm = Number(m.key.slice(5))
  const running = today().startsWith(m.key)
  const span = running ? Number(today().slice(8)) : new Date(Number(y), mm, 0).getDate()
  const top = useMemo(() => m.invoices.reduce((a, i) => (!i.usd && i.amount > a.amount ? i : a), m.invoices[0]!), [m])

  return (
    <section className="mo" id={`m${m.key}`} data-month={m.key} ref={box} style={{ minHeight: m.height }} aria-label={`${y} 年 ${mm} 月`}>
      {near ? (
        <>
          <header className="mo-head">
            <h2>
              <b className="fp-big">{mm}</b>
              <span>
                月<small className="fp-n">{y}</small>
              </span>
            </h2>
            <p>
              <strong className="fp-big">{money(m.total)}</strong>
              <span>
                <b className="fp-n">{m.invoices.length}</b> 張
                {p.filtered ? null : (
                  <>
                    ，一天 <b className="fp-n">{money(m.total / span)}</b>
                    {top.amount > m.total * 0.3 && m.invoices.length > 5 ? <em>，{top.brand}占了 {percent(top.amount, m.total)}</em> : null}
                  </>
                )}
              </span>
            </p>
          </header>
          <div className="mo-bar">
            <span className="mo-tag" aria-hidden="true">
              {mm} 月
            </span>
            <Barcode invoices={m.invoices} onPick={p.onJump} />
            <span className="mo-tag fp-n" aria-hidden="true">
              {money(m.total)}
            </span>
          </div>
          {m.days.map((d) => (
            <div className="day" key={d.date}>
              <h3 aria-label={longDate(d.date)}>
                <b className="fp-big">{Number(d.date.slice(8))}</b>
                <span data-off={'六日'.includes(weekday(d.date)) || undefined}>{weekday(d.date)}</span>
              </h3>
              <div>
                {d.invoices.map((i) => (
                  <Row key={i.id} i={i} on={p.pick === i.id} words={p.words} when={i.time} onPick={p.onPick} />
                ))}
              </div>
            </div>
          ))}
        </>
      ) : null}
    </section>
  )
})

/** 依金額：最貴的在上面，一次多列五十張。 */
function Ranked({ list, pick, words, onPick }: { list: Invoice[]; pick: string | undefined; words: string; onPick: (id: string) => void }) {
  const [count, setCount] = useState(60)
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const eye = new IntersectionObserver(([e]) => e!.isIntersecting && setCount((n) => n + 60), { rootMargin: '800px' })
    eye.observe(end.current!)
    return () => eye.disconnect()
  }, [])
  return (
    <div className="top-list">
      {list.slice(0, count).map((i, k) => (
        <div className="day" key={i.id}>
          <h3 aria-hidden="true">
            <b className="fp-big">{k + 1}</b>
          </h3>
          <div>
            <Row i={i} on={pick === i.id} words={words} when={`${i.date.slice(0, 4)}/${md(i.date)}`} onPick={onPick} />
          </div>
        </div>
      ))}
      <div ref={end} />
    </div>
  )
}

const DULL = /費$|手續費|折|抵|塑膠袋|購物袋|稅|備註|^\(|信用卡|付款/
/** 買了什麼：先說品名，看不出來的才說別的。 */
function bought(i: Invoice, words: string) {
  const list = i.items.filter((t) => t.amount > 0 || i.amount === 0)
  const hits = words ? i.items.filter((t) => words.split(/\s+/).some((w) => plain(t.name).includes(w))) : []
  const good = list.filter((t) => !DULL.test(t.name) && !hits.includes(t))
  const names = [...new Set([...hits, ...(good.length || hits.length ? good : list)].map((t) => t.name))]
  return names.join('、')
}

function mark(text: string, words: string): ReactNode {
  const word = words.split(/\s+/)[0]
  if (!word) return text
  const at = text.toLowerCase().indexOf(word)
  if (at < 0) return text
  return (
    <>
      {text.slice(0, at)}
      <mark>{text.slice(at, at + word.length)}</mark>
      {text.slice(at + word.length)}
    </>
  )
}

const Row = memo(function Row({ i, on, words, when, onPick }: { i: Invoice; on: boolean; words: string; when: string; onPick: (id: string) => void }) {
  const w = plain(words).trim()
  return (
    <button type="button" className="row" id={i.id} aria-current={on ? 'true' : undefined} onClick={() => onPick(i.id)}>
      <i data-cat={i.cat} aria-hidden="true" />
      <span className="row-main">
        <span className="row-name">{mark(i.brand, w)}</span>
        <span className="row-what">
          <span className="fp-n">{when}</span>
          {mark(bought(i, w), w)}
        </span>
      </span>
      <span className="row-cost fp-n" data-size={i.amount >= 2000 && !i.usd ? 'big' : i.amount === 0 ? 'zero' : undefined}>
        {cost(i)}
      </span>
    </button>
  )
})

/** 第一次讀取：先把版面的樣子畫出來。 */
function Waiting() {
  return (
    <main className="rec wait" aria-busy="true" aria-label="讀取中">
      <div className="rail" />
      <div className="led">
        <div className="wait-head" />
        <div className="wait-code">
          {Array.from({ length: 48 }, (_, k) => (
            <i key={k} style={{ flexGrow: 1 + ((k * 7919) % 11) / 3 }} />
          ))}
        </div>
        {Array.from({ length: 7 }, (_, k) => (
          <div className="wait-row" key={k} style={{ '--w': `${38 + ((k * 37) % 40)}%` } as React.CSSProperties} />
        ))}
      </div>
      <div className="pane" />
    </main>
  )
}
