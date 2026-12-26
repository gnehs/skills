import { Check, Copy, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Invoice } from './data'
import { cost, day, invoiceNo, longDate, md, money, num, price } from './format'
import { go, NO_FILTER } from './route'
import { catName } from './stores'

/** 一張發票：店家、買了什麼、總計，再來才是號碼這些。 */
export function Receipt({ invoice: i, all, ready, onLeave }: { invoice: Invoice; all: Invoice[]; ready: boolean; onLeave?: () => void }) {
  const [more, setMore] = useState(false)
  const paid = i.items.filter((t) => t.amount !== 0)
  const free = i.items.filter((t) => t.amount === 0)
  const listed = i.items.reduce((t, x) => t + x.amount, 0)
  const gap = i.items.length ? i.amount - listed : 0

  const here = useMemo(() => {
    const visits = all.filter((x) => x.brand === i.brand)
    const at = visits.findIndex((x) => x.id === i.id)
    const before = visits[at + 1]
    const gapDays = before ? Math.round((day(i.date).getTime() - day(before.date).getTime()) / 86400000) : 0
    return {
      nth: visits.length - at,
      count: visits.length,
      average: visits.reduce((t, x) => t + x.amount, 0) / visits.length,
      since: !before ? '' : gapDays === 0 ? '同一天' : gapDays < 60 ? `${gapDays} 天前` : `${Math.round(gapDays / 30)} 個月前`,
    }
  }, [all, i])

  return (
    <article className="rc" aria-label={`${i.brand}的發票`}>
      <div className="rc-paper">
          <header>
            <p className="rc-brand">{i.brand}</p>
            {i.legal === i.brand ? null : <p className="rc-legal">{i.legal}</p>}
            {i.addr ? <p className="rc-legal">{i.addr}</p> : null}
          </header>

          <div className="rc-when">
            <span>{longDate(i.date)}</span>
            <span className="fp-n">{i.time}</span>
          </div>

          {!i.items.length ? (
            <p className="rc-none">{!ready ? '明細讀取中…' : i.code ? '這張發票沒有附明細。' : '平台還沒給明細，下次同步會再補。'}</p>
          ) : (
            <ul className="rc-items">
              {paid.map((t, k) => (
                <li key={k} data-off={t.amount < 0 || undefined}>
                  <span className="rc-name">
                    {t.name}
                    {t.qty !== 1 && t.qty > 0 && t.amount > 0 ? (
                      <small className="fp-n">
                        {price(t.price, i.usd)} × {num(t.qty)}
                      </small>
                    ) : null}
                  </span>
                  <span className="fp-n">{price(t.amount, i.usd)}</span>
                </li>
              ))}
              {more
                ? free.map((t, k) => (
                    <li key={`f${k}`} data-off>
                      <span className="rc-name">{t.name}</span>
                      <span className="fp-n">{price(0, i.usd)}</span>
                    </li>
                  ))
                : null}
            </ul>
          )}
          {free.length && !more ? (
            <button type="button" className="rc-more" onClick={() => setMore(true)}>
              還有 {free.length} 項 {price(0, i.usd)} 的
            </button>
          ) : null}

          <div className="rc-total">
            <span>總計</span>
            <strong className="fp-n">{cost(i)}</strong>
          </div>
          {Math.abs(gap) > 1 ? (
            <p className="rc-gap">
              明細加起來{gap > 0 ? '少' : '多'} {price(Math.abs(gap), i.usd)}，平台給的明細不完整。
            </p>
          ) : null}

          <dl className="rc-facts">
            <dt>發票號碼</dt>
            <dd>
              <CopyNo no={i.no} />
            </dd>
            {i.code ? (
              <>
                <dt>隨機碼</dt>
                <dd className="fp-n">{i.code}</dd>
              </>
            ) : null}
            {i.tax ? (
              <>
                <dt>賣方統編</dt>
                <dd className="fp-n">{i.tax}</dd>
              </>
            ) : null}
            {i.note ? (
              <>
                <dt>備註</dt>
                <dd>{i.note}</dd>
              </>
            ) : null}
          </dl>

      </div>

      <footer className="rc-more-of">
        <p>
          <i className="dot" data-cat={i.cat} aria-hidden="true" />
          {catName(i.cat)}
          {here.count > 1 ? (
            <>
              ，第 <b className="fp-n">{here.nth}</b> 張，平均 <b className="fp-n">{i.usd ? price(here.average, true) : money(here.average)}</b>
              {here.since ? <>，上一張在{here.since}</> : null}
            </>
          ) : (
            <>，只有這一張</>
          )}
        </p>
        {here.count > 1 ? (
          <button
            type="button"
            className="fp-button"
            onClick={() => {
              onLeave?.()
              go({ page: 'records', filter: { ...NO_FILTER, brand: i.brand } })
              window.scrollTo(0, 0)
            }}
          >
            看{i.brand}的 {here.count} 張發票
          </button>
        ) : null}
      </footer>
    </article>
  )
}

function CopyNo({ no }: { no: string }) {
  const [done, setDone] = useState(false)
  useEffect(() => {
    if (!done) return
    const t = setTimeout(() => setDone(false), 1600)
    return () => clearTimeout(t)
  }, [done])
  return (
    <button
      type="button"
      className="rc-copy fp-n"
      aria-label={`複製發票號碼 ${no}`}
      onClick={() => {
        navigator.clipboard.writeText(no).then(
          () => setDone(true),
          () => {},
        )
      }}
    >
      {invoiceNo(no)}
      {done ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      <span className="fp-sr" aria-live="polite">
        {done ? '已複製' : ''}
      </span>
    </button>
  )
}

/** 收起來要多久，和 app.css 的 .sheet[data-leaving] 一樣。 */
const LEAVE = 160

/** 沒有右欄時的發票。手機從下面推上來，往下拉就收；寬的畫面在中間淡入。按旁邊、Esc 或上一頁都會收起來。 */
export function ReceiptSheet({ invoice, all, ready, onClose }: { invoice: Invoice; all: Invoice[]; ready: boolean; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const drag = useRef<number | null>(null)
  const close = useRef(onClose)
  close.current = onClose

  const leave = () => {
    const dialog = box.current
    if (!dialog || dialog.dataset.leaving === '') return
    dialog.dataset.leaving = ''
    const done = () => {
      // 先關再拿掉，焦點才會回到原本那一列
      dialog.close()
      close.current()
    }
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) done()
    else setTimeout(done, LEAVE)
  }

  useEffect(() => {
    box.current!.showModal()
    // 焦點放在整張發票，不要一打開就圈住關閉鈕
    box.current!.focus({ preventScroll: true })
    // 手機的「上一頁」是收起發票，不是離開
    history.pushState({ receipt: true }, '', location.hash)
    let left = false
    const back = () => {
      left = true
      leave()
    }
    window.addEventListener('popstate', back)
    return () => {
      window.removeEventListener('popstate', back)
      if (!left && history.state?.receipt) history.back()
    }
  }, [])

  return (
    <dialog
      ref={box}
      className="sheet"
      tabIndex={-1}
      aria-label={`${invoice.brand}，${md(invoice.date)}`}
      onCancel={(e) => {
        e.preventDefault()
        leave()
      }}
      onClick={(e) => e.target === e.currentTarget && leave()}
    >
      <div className="sheet-body" ref={body}>
        <div
          className="sheet-grab"
          onPointerDown={(e) => {
            drag.current = e.clientY
            // 拉的時候跟著手指，放開才用動畫
            body.current!.style.transition = 'none'
            e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onPointerMove={(e) => {
            if (drag.current !== null) body.current!.style.translate = `0 ${Math.max(0, e.clientY - drag.current)}px`
          }}
          onPointerUp={(e) => {
            const by = drag.current === null ? 0 : e.clientY - drag.current
            drag.current = null
            body.current!.style.transition = ''
            if (by > 80) leave()
            else body.current!.style.translate = ''
          }}
          onPointerCancel={() => {
            drag.current = null
            body.current!.style.transition = ''
            body.current!.style.translate = ''
          }}
        />
        <button type="button" className="sheet-close" aria-label="收起發票" onClick={leave}>
          <X aria-hidden="true" />
        </button>
        <Receipt key={invoice.id} invoice={invoice} all={all} ready={ready} onLeave={() => close.current()} />
      </div>
    </dialog>
  )
}
