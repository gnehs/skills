import { memo, useRef, useState } from 'react'
import type { Invoice } from './data'
import { cost, md } from './format'

/** 一天的空白有多寬。條越粗越貴，縫越寬隔越久。 */
const DAY = 5
const wide = (i: Invoice) => 0.7 + Math.min(40, Math.max(0, i.amount * (i.usd ? 32 : 1)) ** 0.6 / 11)
const hour = (i: Invoice) => Number(i.date.slice(8)) - 1 + Number(i.time.slice(0, 2) || 0) / 24

/**
 * 一個月的條碼：一條是一張發票，左邊月初、右邊月底，條的粗細是金額，縫的寬窄是隔了多久，下緣的顏色是分類。
 * 滑過看是哪一張，按下去跳到那一張。同樣的內容下面的清單都有，所以讀屏略過。
 */
export const Barcode = memo(function Barcode({ invoices, onPick }: { invoices: Invoice[]; onPick: (i: Invoice) => void }) {
  const strip = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState<{ i: Invoice; x: number; flip: boolean } | null>(null)
  // 清單新的在前，條碼照時間由左到右
  const line = [...invoices].reverse()
  const [y = 0, m = 1] = line[0]!.date.split('-').map(Number)
  const end = new Date(y, m, 0).getDate()

  const near = (x: number) => {
    const bars = strip.current!.querySelectorAll('i')
    let low = 0
    let high = line.length - 1
    while (low < high) {
      const mid = (low + high) >> 1
      if (bars[mid]!.getBoundingClientRect().right < x) low = mid + 1
      else high = mid
    }
    return low
  }
  const point = (e: React.PointerEvent) => {
    const k = near(e.clientX)
    const i = line[k]
    const bar = strip.current!.querySelectorAll('i')[k]
    if (!i || !bar) return
    const box = strip.current!.getBoundingClientRect()
    const mark = bar.getBoundingClientRect()
    const x = mark.left + (mark.width * Number(bar.style.getPropertyValue('--s'))) / 2 - box.left
    setAt({ i, x, flip: x > box.width / 2 })
  }

  return (
    <div
      className="bc"
      aria-hidden="true"
      onPointerMove={point}
      onPointerDown={point}
      onPointerLeave={() => setAt(null)}
      onPointerCancel={() => setAt(null)}
      onClick={(e) => {
        const i = line[near(e.clientX)]
        if (i) onPick(i)
      }}
    >
      <div className="bc-strip" ref={strip}>
        <s style={{ flexGrow: hour(line[0]!) * DAY }} />
        {line.map((i, k) => {
          const w = wide(i)
          const next = line[k + 1]
          const gap = Math.max(next ? 0.9 : 0, ((next ? hour(next) : end) - hour(i)) * DAY)
          return <i key={i.id} data-cat={i.cat} data-on={at?.i === i || undefined} style={{ flexGrow: w + gap, '--s': w / (w + gap) } as React.CSSProperties} />
        })}
      </div>
      {at ? (
        <div className="tip" data-flip={at.flip || undefined} style={{ left: at.x }}>
          <b>{at.i.brand}</b>
          <span className="fp-n">
            {md(at.i.date)} {at.i.time}
          </span>
          <strong className="fp-n">{cost(at.i)}</strong>
        </div>
      ) : null}
    </div>
  )
})
