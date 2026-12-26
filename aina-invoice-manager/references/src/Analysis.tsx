import { ArrowDownRight, ArrowRight, ArrowUpRight } from 'lucide-react'
import { type ReactNode, useMemo, useState } from 'react'
import type { Book, Invoice } from './data'
import { cost, longDate, md, money, num, percent, price, short, today } from './format'
import { ReceiptSheet } from './Receipt'
import { go, NO_FILTER, useRoute } from './route'
import { byCat, byHour, byMonth, byStore, type CatSum, days, fixed, habits, inside, type MonthSum, rival, type Scope, spanOf, sum } from './stats'
import { type Cat, catName } from './stores'

const toRecords = (filter: Partial<typeof NO_FILTER>) => go({ page: 'records', filter: { ...NO_FILTER, ...filter } })

export function Analysis({ book }: { book: Book }) {
  const all = book.invoices
  if (!all) return <main className="an wait" aria-busy="true" aria-label="讀取中"><div className="wait-head" /><div className="wait-chart" /></main>
  return <Report all={all} ready={book.itemsReady} />
}

function Report({ all, ready }: { all: Invoice[]; ready: boolean }) {
  const { scope: asked } = useRoute()
  const now = today()
  const first = all.at(-1)!.date
  const years = [...new Set(all.map((i) => Number(i.date.slice(0, 4))))]
  const scope: Scope = asked ?? { year: years[0]!, month: null }
  const setScope = (next: Scope) => go({ scope: next })
  const [pick, setPick] = useState<Invoice | null>(null)

  const span = useMemo(() => spanOf(scope, first, now), [scope.year, scope.month, first, now])
  const list = useMemo(() => all.filter((i) => inside(i, span)), [all, span])
  const versus = useMemo(() => {
    const r = rival(scope, span, first)
    return r ? { ...r, now: all.filter((i) => inside(i, r.now)), then: all.filter((i) => inside(i, r.then)), span: r.then } : null
  }, [all, span, first])
  const cats = useMemo(() => byCat(list, versus?.now ?? null, versus?.then ?? null), [list, versus])
  const months = useMemo(() => byMonth(all, scope, first, now), [all, scope.year, first, now])

  const total = sum(list)
  const dollars = list.filter((i) => i.usd && i.amount > 0)
  const name = !scope.year ? '全部' : scope.month ? `${scope.year} 年 ${scope.month} 月` : `${scope.year} 年`
  const running = span.to === now && scope.year !== null

  return (
    <main className="an">
      <div className="an-scope" role="group" aria-label="期間">
        {years.map((y) => (
          <button key={y} type="button" className="fp-n" aria-pressed={scope.year === y} onClick={() => setScope({ year: y, month: null })}>
            {y}
          </button>
        ))}
        <button type="button" aria-pressed={!scope.year} onClick={() => setScope({ year: null, month: null })}>
          全部
        </button>
        {scope.month ? (
          <button type="button" className="an-month" onClick={() => setScope({ ...scope, month: null })} aria-label={`正在看 ${scope.month} 月，按一下回到整年`}>
            {scope.month} 月<span aria-hidden="true">×</span>
          </button>
        ) : null}
      </div>

      {!list.length ? (
        <div className="fp-none">
          <p className="fp-stop-title">{name}沒有發票</p>
        </div>
      ) : (
        <>
          <section className="an-lead">
            <h2>
              {scope.year ? name : `從 ${longDate(first).replace(/（.*/, '')}`}
              {running || !scope.year ? '到今天' : ''}，花了
            </h2>
            <p className="an-sum fp-n">{money(total)}</p>
            <p className="an-say">
              {versus ? <Versus now={sum(versus.now)} then={sum(versus.then)} partial={versus.span.from.slice(5) !== span.from.slice(5)} from={versus.span} year={scope.year! - 1} month={scope.month} running={running} /> : null}
              <b className="fp-n">{num(list.length)}</b> 張發票，平均一天 <b className="fp-n">{money(total / days(span))}</b>。
              {dollars.length ? (
                <>
                  另外有 <b className="fp-n">{price(dollars.reduce((t, i) => t + i.amount, 0), true)}</b> 是美元，沒有算進來。
                </>
              ) : null}
            </p>
          </section>

          <Months rows={months} scope={scope} onPick={(m) => setScope(scope.year === m.year && scope.month === m.month ? { ...scope, month: null } : { year: m.year, month: m.month })} />

          <Dearest list={list} total={total} onPick={setPick} />

          <Where cats={cats} list={list} total={total} versus={versus !== null} />

          <div className="an-two">
            <When list={list} />
            <Habits list={list} ready={ready} />
          </div>

          <FixedCosts all={all} to={span.to} />
        </>
      )}
      {pick ? <ReceiptSheet invoice={pick} all={all} ready={ready} onClose={() => setPick(null)} /> : null}
    </main>
  )
}

function Versus({ now, then, partial, from, year, month, running }: { now: number; then: number; partial: boolean; from: { from: string; to: string }; year: number; month: number | null; running: boolean }) {
  const by = now - then
  const same = month ? `${year} 年 ${month} 月${running ? '同一段時間' : ''}` : partial ? `${year} 年 ${Number(from.from.slice(5, 7))} 到 ${Number(from.to.slice(5, 7))} 月` : `${year} 年${running ? '同一段時間' : ''}`
  if (!then) return null
  return (
    <>
      比 {same}
      {by < 0 ? '少' : '多'} <b className="fp-n">{money(Math.abs(by))}</b>（{by < 0 ? '−' : '+'}
      {percent(Math.abs(by), then)}）。
    </>
  )
}

/** 最貴的五張，還有錢集中在幾張上。 */
function Dearest({ list, total, onPick }: { list: Invoice[]; total: number; onPick: (i: Invoice) => void }) {
  const { five, share, half } = useMemo(() => {
    const sorted = list.filter((i) => !i.usd && i.amount > 0).sort((a, b) => b.amount - a.amount)
    const five = sorted.slice(0, 5)
    let run = 0
    return { five, share: five.reduce((t, i) => t + i.amount, 0), half: sorted.findIndex((i) => (run += i.amount) >= total / 2) + 1 }
  }, [list, total])
  if (five.length < 5) return null
  return (
    <section className="an-part" aria-label="最貴的五張">
      <Title note={list.length > 20 ? <>一半的錢花在 {half} 張上</> : undefined}>最貴的 5 張占了 {percent(share, total)}</Title>
      <ol className="five">
        {five.map((i) => (
          <li key={i.id}>
            <button type="button" onClick={() => onPick(i)}>
              <span>{i.brand}</span>
              <small className="fp-n">
                {i.date.slice(0, 4) === today().slice(0, 4) ? '' : `${i.date.slice(0, 4)}/`}
                {md(i.date)}
              </small>
              <strong className="fp-n">{cost(i)}</strong>
            </button>
          </li>
        ))}
      </ol>
    </section>
  )
}

const Title = ({ children, note }: { children: ReactNode; note?: ReactNode }) => (
  <header className="an-title">
    <h3>{children}</h3>
    {note ? <p>{note}</p> : null}
  </header>
)

function Months({ rows, scope, onPick }: { rows: MonthSum[]; scope: Scope; onPick: (m: MonthSum) => void }) {
  const [at, setAt] = useState<string | null>(null)
  const most = Math.max(1, ...rows.map((r) => Math.max(r.total, r.before ?? 0)))
  const step = [2000, 5000, 10000, 20000, 25000, 50000, 100000, 200000].find((s) => most / s <= 4) ?? 500000
  const lines = Array.from({ length: Math.floor(most / step) }, (_, k) => (k + 1) * step)
  const full = rows.filter((r) => r.total > 0)
  const usual = [...full].sort((a, b) => a.total - b.total)[full.length >> 1]?.total ?? 0
  const last = rows.some((r) => r.before !== null)
  const shown = rows.find((r) => r.key === at)
  return (
    <section className="an-part" aria-label="每個月">
      <Title note={<>按一個月份，整頁只看那個月</>}>一般的月份大約花 {money(Math.round(usual / 100) * 100)}</Title>
      <div className="mc" data-many={rows.length > 14 || undefined} style={{ '--n': rows.length } as React.CSSProperties} onPointerLeave={() => setAt(null)}>
        <div className="mc-grid" aria-hidden="true">
          {lines.map((l) => (
            <span key={l} style={{ bottom: `${(l / most) * 100}%` }}>
              <em className="fp-n">{short(l)}</em>
            </span>
          ))}
        </div>
        {rows.map((r) => (
          <button
            key={r.key}
            type="button"
            className="mc-col"
            disabled={!r.count}
            data-dim={(scope.month !== null && scope.month !== r.month) || undefined}
            aria-pressed={scope.year === r.year && scope.month === r.month}
            aria-label={`${r.year} 年 ${r.month} 月，${money(r.total)}，${r.count} 張${r.before === null ? '' : `，去年 ${money(r.before)}`}`}
            onPointerEnter={(e) => e.pointerType === 'mouse' && setAt(r.key)}
            onFocus={(e) => e.currentTarget.matches(':focus-visible') && setAt(r.key)}
            onBlur={() => setAt(null)}
            onClick={() => onPick(r)}
          >
            <span className="mc-bar">
              {r.before !== null ? <s style={{ bottom: `${(r.before / most) * 100}%` }} /> : null}
              <i style={{ height: `${(r.total / most) * 100}%` }} />
            </span>
            <span className="mc-x fp-n" data-minor={r.month % 3 !== 1 || undefined}>
              <span>{r.month}</span>
              {!scope.year && (r.month === 1 || r === rows[0]) ? <small>{r.year}</small> : null}
            </span>
          </button>
        ))}
        {shown ? (
          <div className="tip" data-flip={rows.indexOf(shown) > rows.length / 2 || undefined} style={{ left: `calc((100% - var(--axis)) * ${(rows.indexOf(shown) + 0.5) / rows.length})` }}>
            <p>
              <b>
                {shown.year} 年 {shown.month} 月
              </b>
              <strong className="fp-n">{money(shown.total)}</strong>
            </p>
            {[...shown.cats]
              .sort((a, b) => b[1] - a[1])
              .slice(0, 5)
              .map(([cat, n]) => (
                <p key={cat}>
                  <span>
                    <i className="dot" data-cat={cat} />
                    {catName(cat)}
                  </span>
                  <span className="fp-n">{money(n)}</span>
                </p>
              ))}
            {shown.before !== null ? (
              <p className="tip-was">
                <span>去年</span>
                <span className="fp-n">{money(shown.before)}</span>
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
      {last ? (
        <p className="key">
          <s aria-hidden="true" />
          去年同月
        </p>
      ) : null}
    </section>
  )
}

function Change({ by }: { by: number | null }) {
  if (by === null) return null
  if (Math.abs(by) < 1) return <span className="chg fp-n">一樣</span>
  const Icon = by > 0 ? ArrowUpRight : ArrowDownRight
  return (
    <span className="chg fp-n" aria-label={`比去年${by > 0 ? '多' : '少'} ${money(Math.abs(by))}`}>
      <Icon aria-hidden="true" />
      {money(Math.abs(by))}
    </span>
  )
}

/** 錢花去哪：左邊挑一類，右邊是那一類的店。 */
function Where({ cats, list, total, versus }: { cats: CatSum[]; list: Invoice[]; total: number; versus: boolean }) {
  const [cat, setCat] = useState<Cat | null>(null)
  const [by, setBy] = useState<'total' | 'count'>('total')
  const [open, setOpen] = useState(false)
  const rows = [...cats].sort((a, b) => b.total - a.total)
  const chosen = cat && cats.some((c) => c.cat === cat) ? cat : null
  const stores = useMemo(() => byStore(chosen ? list.filter((i) => i.cat === chosen) : list), [list, chosen])
  const ordered = [...stores].sort((a, b) => b[by] - a[by] || b.total - a.total)
  const limit = open ? 30 : 9
  const top = rows[0]
  return (
    <section className="an-part wh" aria-label="錢花去哪">
      <div>
        <Title note={versus ? '箭頭是和去年同一段時間比' : undefined}>{top ? `${top.name}花最多，占 ${percent(top.total, total)}` : '錢花去哪'}</Title>
        <ul className="wh-cats">
          {rows.map((c) => (
            <li key={c.cat}>
              <button type="button" aria-pressed={chosen === c.cat} data-dim={(chosen && chosen !== c.cat) || undefined} onClick={() => setCat(chosen === c.cat ? null : c.cat)}>
                <span className="wh-name">
                  <i className="dot" data-cat={c.cat} aria-hidden="true" />
                  {c.name}
                </span>
                <Change by={c.before} />
                <strong className="fp-n">{money(c.total)}</strong>
                <span className="wh-bar">
                  <i data-cat={c.cat} style={{ width: `${Math.max(0.4, (c.total / (rows[0]?.total || 1)) * 100)}%` }} />
                </span>
                <small className="fp-n">{percent(c.total, total)}</small>
              </button>
            </li>
          ))}
        </ul>
      </div>
      <div>
        <header className="an-title wh-head">
          <h3>{chosen ? catName(chosen) : '店家'}</h3>
          <div className="sort" role="group" aria-label="店家排列">
            <button type="button" aria-pressed={by === 'total'} onClick={() => setBy('total')}>
              金額
            </button>
            <button type="button" aria-pressed={by === 'count'} onClick={() => setBy('count')}>
              次數
            </button>
          </div>
        </header>
        <ol className="wh-stores">
          {ordered.slice(0, limit).map((s, k) => (
            <li key={s.brand}>
              <button type="button" onClick={() => toRecords({ brand: s.brand })} aria-label={`${s.brand}，${money(s.total)}，${s.count} 張，看紀錄`}>
                <span className="wh-rank fp-n">{k + 1}</span>
                <span className="wh-name">{s.brand}</span>
                <small className="fp-n">{by === 'total' ? `${num(s.count)} 張` : money(s.total)}</small>
                <strong className="fp-n">{by === 'total' ? money(s.total) : `${num(s.count)} 張`}</strong>
              </button>
            </li>
          ))}
        </ol>
        {ordered.length > 9 ? (
          <button type="button" className="fp-link" onClick={() => setOpen(!open)}>
            {open ? '收起來' : `再看 ${Math.min(21, ordered.length - 9)} 家`}
          </button>
        ) : null}
      </div>
    </section>
  )
}

const WEEK = ['一', '二', '三', '四', '五', '六', '日']
function When({ list }: { list: Invoice[] }) {
  const { cells, count, top, weekend } = useMemo(() => byHour(list), [list])
  const [at, setAt] = useState<{ w: number; h: number } | null>(null)
  if (!count) return null
  const n = at ? cells[at.w]![at.h]! : 0
  return (
    <section className="an-part" aria-label="什麼時候花錢">
      <Title note={at ? <>週{WEEK[at.w]} {at.h} 點到 {at.h + 1} 點，{n ? `${n} 張` : '沒有'}</> : <>週末占了 {percent(weekend, count)}，網購和電信不算</>}>
        最常在週{WEEK[top.w]} {top.h} 點多結帳
      </Title>
      <div className="hm" role="img" aria-label={`週${WEEK[top.w]} ${top.h} 點最多，有 ${top.n} 張`} onPointerLeave={() => setAt(null)}>
        {cells.map((row, w) => (
          <div key={WEEK[w]} data-off={w > 4 || undefined}>
            <em>{WEEK[w]}</em>
            {row.map((v, h) => (
              <i
                key={h}
                style={v ? { '--v': `${Math.round(10 + (v / top.n) * 62)}%` } as React.CSSProperties : undefined}
                data-v={v ? '' : undefined}
                onPointerEnter={() => setAt({ w, h })}
              />
            ))}
          </div>
        ))}
        <div className="hm-x fp-n" aria-hidden="true">
          <em />
          {[0, 6, 12, 18].map((h) => (
            <span key={h}>{h} 點</span>
          ))}
        </div>
      </div>
    </section>
  )
}

function Habits({ list, ready }: { list: Invoice[]; ready: boolean }) {
  const rows = useMemo(() => (ready ? habits(list) : null), [list, ready])
  if (!rows) return <section className="an-part" aria-busy="true"><Title>最常買的東西</Title></section>
  if (rows.length < 3) return null
  const top = rows[0]!
  return (
    <section className="an-part" aria-label="最常買的東西">
      <Title note={rows.slice(0, 8).some((h) => h.first !== h.latest) ? '右邊是單價從最早到最近的變化' : '右邊是單價'}>
        {top.name}買了 {top.count} 次
      </Title>
      <ol className="hb">
        {rows.slice(0, 8).map((h) => (
          <li key={h.brand + h.name}>
            <button type="button" onClick={() => toRecords({ q: h.name, brand: h.brand })} aria-label={`${h.name}，${h.brand}，${h.count} 次，看紀錄`}>
              <span className="hb-times fp-n">{h.count} 次</span>
              <span className="hb-name">
                {h.name}
                <small>{h.brand}</small>
              </span>
              <span className="hb-price fp-n" data-up={h.latest > h.first || undefined}>
                {h.first === h.latest ? (
                  money(h.latest)
                ) : (
                  <>
                    <small>{money(h.first)}</small>
                    <ArrowRight aria-label="變成" />
                    {money(h.latest)}
                  </>
                )}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  )
}

function FixedCosts({ all, to }: { all: Invoice[]; to: string }) {
  const { months, rows } = useMemo(() => fixed(all, to), [all, to])
  const alive = rows.filter((r) => r.alive)
  if (!alive.length) return null
  const monthly = alive.reduce((t, r) => t + (r.usd ? 0 : r.monthly), 0)
  return (
    <section className="an-part" aria-label="每個月固定的錢">
      <Title note="軟體和電信，最近十二個月裡至少三個月有發票的。金額取中間值">每個月固定要付大約 {money(monthly)}</Title>
      <div className="fx" role="table" aria-label="固定支出">
        <div role="row" className="fx-head">
          <span role="columnheader">店家</span>
          <span role="columnheader" className="fx-dots fp-n">
            {months.map((m, k) => (
              <em key={m}>{k % 2 ? '' : Number(m.slice(5))}</em>
            ))}
          </span>
          <span role="columnheader">每月</span>
        </div>
        {rows.map((r) => {
          return (
            <div role="row" key={r.brand} data-off={!r.alive || undefined}>
              <span role="cell">
                <button type="button" className="fx-name" onClick={() => toRecords({ brand: r.brand })}>
                  {r.brand}
                </button>
                {r.alive ? null : <small>{Number(r.last.slice(5, 7))} 月之後沒有了</small>}
              </span>
              <span role="cell" className="fx-dots" aria-label={`十二個月裡有 ${r.months.filter((m) => m !== null).length} 個月`}>
                {r.months.map((m, k) => (
                  <i key={months[k]} title={m === null ? undefined : `${Number(months[k]!.slice(5))} 月 ${price(m, r.usd)}`} data-none={m === null || undefined} />
                ))}
              </span>
              <strong role="cell" className="fp-n">
                {price(r.monthly, r.usd)}
              </strong>
            </div>
          )
        })}
      </div>
    </section>
  )
}
