import { ChartNoAxesColumn, ReceiptText, Search, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Analysis } from './Analysis'
import { type Book, reload, useBook } from './data'
import { longDate } from './format'
import { Records } from './Records'
import { go, NO_FILTER, useRoute } from './route'
import './app.css'

const PAGES = [
  { id: 'records', name: '紀錄', icon: ReceiptText },
  { id: 'analysis', name: '分析', icon: ChartNoAxesColumn },
] as const

export function App() {
  const book = useBook()
  const { page, filter } = useRoute()
  const box = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(filter.q !== '')

  const find = () => {
    setOpen(true)
    if (page !== 'records') go({ page: 'records' })
    // 手機上要在同一次點擊裡 focus，鍵盤才會出來
    box.current?.focus()
  }

  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && e.target.matches('input, textarea')
      if ((e.key === '/' && !typing) || (e.key === 'k' && (e.metaKey || e.ctrlKey))) {
        e.preventDefault()
        find()
      }
    }
    window.addEventListener('keydown', press)
    return () => window.removeEventListener('keydown', press)
  })

  return (
    <div className="fp" data-page={page} data-finding={open || undefined}>
      <header className="fp-top">
        <h1 className="fp-mark">
          <i aria-hidden="true" />
          發票管家
        </h1>
        <nav className="fp-nav" aria-label="頁面">
          {PAGES.map(({ id, name, icon: Icon }) => (
            <button key={id} type="button" aria-current={page === id ? 'page' : undefined} onClick={() => go({ page: id })}>
              <Icon aria-hidden="true" />
              {name}
            </button>
          ))}
        </nav>
        <div className="fp-find">
          <Search aria-hidden="true" />
          <input
            ref={box}
            type="search"
            enterKeyHint="search"
            aria-label="搜尋店家、品項、發票號碼"
            placeholder="搜尋店家、品項、發票號碼"
            value={filter.q}
            onFocus={() => setOpen(true)}
            onBlur={() => !filter.q && setOpen(false)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
              if (e.key === 'Escape') {
                go({ filter: { ...filter, q: '' } })
                e.currentTarget.blur()
              }
            }}
            onChange={(e) => {
              const { value } = e.currentTarget
              go({ page: 'records', filter: { ...filter, q: value } })
            }}
          />
          {filter.q ? (
            <button
              type="button"
              className="fp-clear"
              aria-label="清除搜尋"
              onClick={() => {
                go({ filter: { ...filter, q: '' } })
                setOpen(false)
              }}
            >
              <X aria-hidden="true" />
            </button>
          ) : (
            <kbd aria-hidden="true">/</kbd>
          )}
        </div>
        <button type="button" className="fp-find-open" aria-label="搜尋" onClick={find}>
          <Search aria-hidden="true" />
        </button>
        <Status book={book} />
      </header>

      {book.error && !book.invoices ? (
        <main className="fp-stop">
          <p className="fp-stop-title">讀不到發票</p>
          <p>{book.error}</p>
          <button type="button" className="fp-button" onClick={reload}>
            再讀一次
          </button>
        </main>
      ) : book.invoices?.length === 0 ? (
        <main className="fp-stop">
          <p className="fp-stop-title">還沒有發票</p>
          <p>每天凌晨同步一次，有新的發票就會出現在這裡。</p>
        </main>
      ) : page === 'analysis' ? (
        <Analysis book={book} />
      ) : (
        <Records book={book} onReset={() => go({ filter: NO_FILTER })} />
      )}
    </div>
  )
}

const clock = (at: string) => `${longDate(at.slice(0, 10))}${at.slice(11, 16)}`

/** 每天自動同步的時間，和 Aina 自動化裡的「每日檢查發票」一樣。那邊改了這裡也要改。 */
const DAILY = '03:30'
/** 下一次自動同步，寫成今天或明天。時間都用台北的。 */
function nextRun() {
  const now = new Date().toLocaleTimeString('sv-SE', { timeZone: 'Asia/Taipei' }).slice(0, 5)
  return `${now < DAILY ? '今天' : '明天'}凌晨 ${DAILY.replace(/^0/, '')}`
}

/** 同步得怎樣。平常只是一個點，出錯才有字。 */
function Status({ book: { syncs, error, invoices } }: { book: Book }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', away)
    window.addEventListener('keydown', away)
    return () => {
      window.removeEventListener('pointerdown', away)
      window.removeEventListener('keydown', away)
    }
  }, [open])

  const last = syncs[0]
  if (!last && !error) return <span className="fp-sync" />
  const good = syncs.find((s) => s.ok || s.partly)
  const partly = !error && last?.partly
  const bad = error !== '' || !(last?.ok || last?.partly)
  const left = /還有 (\d+) 張/.exec(last?.note ?? '')?.[1]
  const why = !last || last.ok || last.partly ? '' : /429|Too Many/i.test(last.note) ? '財政部平台說請求太多，這次沒有讓我們讀。' : /密碼/.test(last.note) ? '帳號或密碼不對，要重新登入。' : last.note.split(/[{\n]/)[0]
  return (
    <div className="fp-sync" ref={box}>
      <button type="button" aria-expanded={open} aria-label={bad ? '上次同步沒有成功' : partly ? '有幾張發票的明細還沒拿到' : '同步正常'} data-bad={bad || undefined} data-partly={partly || undefined} onClick={() => setOpen(!open)}>
        <i aria-hidden="true" />
        <span>{bad ? '同步沒成功' : partly ? '明細待補' : '已同步'}</span>
      </button>
      {open ? (
        <div className="fp-sync-card" role="status">
          {error ? <p>{error}</p> : null}
          {last && partly ? (
            <>
              <strong>{left ? `${left} 張發票的明細還沒拿到` : '還沒全部讀完'}</strong>
              <p>{/429/.test(last.note) ? '財政部平台說請求太多，這次先停下來。' : ''}已經讀到的都存好了。</p>
            </>
          ) : null}
          {last && bad && !error ? (
            <>
              <strong>上次同步沒有成功</strong>
              <p>{why}</p>
              <p className="fp-dim">{clock(last.at)}</p>
            </>
          ) : null}
          {good ? (
            <>
              <strong>最近一次讀到發票</strong>
              <p>
                {clock(good.at)}，新增 {good.added} 張
              </p>
            </>
          ) : null}
          <strong>下次自動同步</strong>
          <p>{nextRun()}</p>
          {invoices?.[0] ? <p className="fp-dim">最新的發票是 {longDate(invoices[0].date)}</p> : null}
        </div>
      ) : null}
    </div>
  )
}
