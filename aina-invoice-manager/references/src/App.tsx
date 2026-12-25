import { sql, watch } from '@aina/sdk'
import {
  BarChart,
  DetailList,
  DetailRow,
  Dialog,
  DialogClose,
  EmptyState,
  Inline,
  Input,
  List,
  ListItem,
  LoadMore,
  Loading,
  Notice,
  Page,
  SegmentedControl,
  Select,
  Stack,
  Table,
  formatNumber,
} from '@aina/ui'
import { ChevronRight } from 'lucide-react'
import { useEffect, useState } from 'react'
import './app.css'

const DB = 'nd_REPLACE_WITH_DATABASE_ID'

type Answer = Awaited<ReturnType<typeof sql>>
type Cell = string | number | null
type Dict = Record<string, Cell>
type RankRow = { name: string; count: number; total: number }

const dicts = (answer: Answer): Dict[] =>
  answer.rows.map((row) => Object.fromEntries(answer.columns.map((c, i) => [c, row[i] ?? null])) as Dict)

const esc = (value: string) => value.replace(/'/g, "''")

const monthLabel = (ym: string) => {
  const [y, m] = ym.split('-')
  return `${y} 年 ${Number(m)} 月`
}

const formatDate = (value: unknown) => String(value ?? '').replaceAll('-', '.')

const dayParts = (value: unknown) => {
  const [y, m, d] = String(value ?? '').split('-')
  if (!y || !m || !d) return { day: '—', month: '' }
  return { day: d, month: `${Number(m)} 月` }
}

const whereOf = (conds: string[]) => (conds.length ? `WHERE ${conds.join(' AND ')}` : '')

const signedMoney = (value: number) =>
  `${value > 0 ? '+' : value < 0 ? '−' : ''}${formatNumber(Math.abs(Math.round(value)), 'money')}`
const signedPercent = (value: number) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value)}%`

export function App() {
  const nowMonth = new Date().toLocaleDateString('sv').slice(0, 7)
  const currentYear = nowMonth.slice(0, 4)

  const [year, setYear] = useState<string>(currentYear)
  const [month, setMonth] = useState<string | null>(null)

  const [summary, setSummary] = useState<Answer | null>(null)
  const [monthly, setMonthly] = useState<Answer | null>(null)
  const [rank, setRank] = useState<Answer | null>(null)
  const [favorite, setFavorite] = useState<Answer | null>(null)
  const [biggest, setBiggest] = useState<Answer | null>(null)
  const [detailTotal, setDetailTotal] = useState<Answer | null>(null)
  const [peakDay, setPeakDay] = useState<Answer | null>(null)
  const [statsError, setStatsError] = useState<Error | null>(null)

  const [q, setQ] = useState('')
  const [search, setSearch] = useState('')
  const [shown, setShown] = useState(50)
  const [list, setList] = useState<Answer | null>(null)
  const [listError, setListError] = useState<Error | null>(null)

  const [selected, setSelected] = useState<Dict | null>(null)
  const [details, setDetails] = useState<Answer | null>(null)
  const [detailsError, setDetailsError] = useState<Error | null>(null)

  const scopeConds = (alias = '') => {
    const p = alias ? `${alias}.` : ''
    const conds: string[] = []
    if (month) conds.push(`substr(${p}"發票日期",1,7) = '${esc(month)}'`)
    else if (year !== 'all') conds.push(`substr(${p}"發票日期",1,4) = '${esc(year)}'`)
    return conds
  }

  useEffect(() => {
    const load = () => {
      setStatsError(null)
      const base = scopeConds()
      const where = whereOf(base)

      sql(
        `SELECT COUNT(*) AS 張數, COALESCE(SUM("總金額"),0) AS 總額, COALESCE(AVG("總金額"),0) AS 平均, COUNT(DISTINCT "賣方名稱") AS 店家數 FROM "電子發票" ${where}`,
      ).then(setSummary, setStatsError)
      sql(
        'SELECT substr("發票日期",1,7) AS 月份, SUM("總金額") AS 金額, COUNT(*) AS 張數 FROM "電子發票" GROUP BY 月份 ORDER BY 月份',
      ).then(setMonthly, setStatsError)
      sql(
        `SELECT "賣方名稱" AS 店家, COUNT(*) AS 張數, SUM("總金額") AS 金額 FROM "電子發票" ${whereOf([...base, '"賣方名稱" IS NOT NULL'])} GROUP BY "賣方名稱" ORDER BY 金額 DESC LIMIT 8`,
      ).then(setRank, setStatsError)
      sql(
        `SELECT "賣方名稱" AS 店家, COUNT(*) AS 張數, SUM("總金額") AS 金額 FROM "電子發票" ${whereOf([...base, '"賣方名稱" IS NOT NULL'])} GROUP BY "賣方名稱" ORDER BY 張數 DESC, 金額 DESC LIMIT 1`,
      ).then(setFavorite, setStatsError)
      sql(
        `SELECT "賣方名稱" AS 店家, "總金額" AS 金額, "發票日期" AS 日期 FROM "電子發票" ${where} ORDER BY "總金額" DESC LIMIT 1`,
      ).then(setBiggest, setStatsError)

      const detailConds: string[] = []
      if (month) {
        detailConds.push(
          `EXISTS (SELECT 1 FROM json_each(d."電子發票") j JOIN "電子發票" e ON e."_row_id" = j.value WHERE substr(e."發票日期",1,7) = '${esc(month)}')`,
        )
      } else if (year !== 'all') {
        detailConds.push(
          `EXISTS (SELECT 1 FROM json_each(d."電子發票") j JOIN "電子發票" e ON e."_row_id" = j.value WHERE substr(e."發票日期",1,4) = '${esc(year)}')`,
        )
      }
      sql(`SELECT COUNT(*) AS 筆數 FROM "發票明細" d ${whereOf(detailConds)}`).then(setDetailTotal, setStatsError)

      if (month) {
        sql(
          `SELECT "發票日期" AS 日期, SUM("總金額") AS 金額, COUNT(*) AS 張數 FROM "電子發票" ${where} GROUP BY "發票日期" ORDER BY 金額 DESC LIMIT 1`,
        ).then(setPeakDay, setStatsError)
      } else {
        setPeakDay(null)
      }
    }
    load()
    return watch([DB], load)
  }, [year, month])

  useEffect(() => {
    const timer = setTimeout(() => setSearch(q), 200)
    return () => clearTimeout(timer)
  }, [q])

  useEffect(() => {
    const conds = scopeConds('e')
    const term = search.trim()
    if (term) {
      const t = esc(term)
      conds.push(`(e."賣方名稱" LIKE '%${t}%' OR e."發票號碼" LIKE '%${t}%')`)
    }
    const query = `SELECT e."_row_id" AS _rowId, e."發票號碼" AS 發票號碼, e."發票日期" AS 發票日期, e."發票時間" AS 發票時間, e."總金額" AS 總金額, e."賣方名稱" AS 賣方名稱, e."賣方地址" AS 賣方地址, (SELECT COUNT(*) FROM "發票明細" d WHERE e."_row_id" IN (SELECT value FROM json_each(d."電子發票"))) AS 明細數, COUNT(*) OVER() AS _total FROM "電子發票" AS e ${whereOf(conds)} ORDER BY e."開立時間" DESC LIMIT ${shown}`
    const load = () => {
      setListError(null)
      sql(query).then(setList, setListError)
    }
    load()
    return watch([DB], load)
  }, [year, month, search, shown])

  useEffect(() => {
    if (!selected) {
      setDetails(null)
      setDetailsError(null)
      return
    }
    let alive = true
    setDetails(null)
    setDetailsError(null)
    sql(
      `SELECT "品項" AS 品項, "數量" AS 數量, "單價" AS 單價, "金額" AS 金額 FROM "發票明細" WHERE '${esc(String(selected._rowId ?? ''))}' IN (SELECT value FROM json_each("電子發票")) ORDER BY "品項"`,
    ).then(
      (answer) => {
        if (alive) setDetails(answer)
      },
      (error) => {
        if (alive) setDetailsError(error)
      },
    )
    return () => {
      alive = false
    }
  }, [selected])

  const monthlyRows = monthly ? dicts(monthly) : null
  const allMonths = monthlyRows ? monthlyRows.map((r) => String(r.月份 ?? '')).filter(Boolean) : []
  const yearOptions = Array.from(new Set(allMonths.map((m) => m.slice(0, 4)))).sort().reverse()
  const monthGroups: { year: string; items: { value: string; label: string }[] }[] = []
  for (const ym of [...allMonths].reverse()) {
    const [y, m] = ym.split('-')
    let group = monthGroups.find((g) => g.year === y)
    if (!group) {
      group = { year: y, items: [] }
      monthGroups.push(group)
    }
    group.items.push({ value: ym, label: `${Number(m)} 月` })
  }

  useEffect(() => {
    if (!monthlyRows) return
    if (year !== 'all' && !yearOptions.includes(year)) {
      setYear(yearOptions[0] ?? 'all')
      setMonth(null)
    }
  }, [monthly, year])

  useEffect(() => {
    if (!monthlyRows || !month) return
    if (!allMonths.includes(month)) setMonth(null)
  }, [monthly, month])

  const activeRows = monthlyRows
    ? year === 'all'
      ? monthlyRows
      : monthlyRows.filter((r) => String(r.月份 ?? '').startsWith(`${year}-`))
    : null

  const chartRows = activeRows
    ? activeRows.map((r) => ({ 月份: String(r.月份 ?? ''), 金額: Number(r.金額 ?? 0) }))
    : null

  const stats = summary ? dicts(summary)[0] : null
  const fav = favorite ? dicts(favorite)[0] : null
  const big = biggest ? dicts(biggest)[0] : null
  const peakDayRow = peakDay ? dicts(peakDay)[0] : null
  const detailCount = detailTotal ? Number(dicts(detailTotal)[0]?.筆數 ?? 0) : null

  const scopeTotal = Number(stats?.總額 ?? 0)
  const scopeCount = Number(stats?.張數 ?? 0)
  const average = Math.round(Number(stats?.平均 ?? 0))
  const sellerCount = Number(stats?.店家數 ?? 0)

  let prevAmount: number | null = null
  if (monthlyRows) {
    if (month) {
      const idx = monthlyRows.findIndex((r) => r.月份 === month)
      if (idx > 0) prevAmount = Number(monthlyRows[idx - 1].金額 ?? 0)
    } else if (year !== 'all') {
      const prevYear = String(Number(year) - 1)
      const rows = monthlyRows.filter((r) => String(r.月份 ?? '').startsWith(`${prevYear}-`))
      if (rows.length > 0) prevAmount = rows.reduce((sum, r) => sum + Number(r.金額 ?? 0), 0)
    }
  }
  const change = prevAmount !== null ? scopeTotal - prevAmount : null
  const changePct = prevAmount && prevAmount > 0 && change !== null ? Math.round((change / prevAmount) * 100) : null
  const compareWord = month ? '較上月' : year !== 'all' ? '較上年' : null
  const monthDeltaTone = change === null || change === 0 ? '' : change > 0 ? 'is-up' : 'is-down'

  const activeMonthCount = month ? 1 : activeRows?.length ?? 0
  const avgPerMonth = activeMonthCount > 0 ? Math.round(scopeCount / activeMonthCount) : 0
  const daysInMonth = month ? new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate() : 0

  const peakMonth = activeRows && activeRows.length > 0
    ? activeRows.reduce((best, row) => (Number(row.金額 ?? 0) > Number(best.金額 ?? 0) ? row : best))
    : null

  const scopeName = month ? monthLabel(month) : year === 'all' ? '全部期間' : `${year} 年`
  const primaryLabel = `${month ? '當月消費' : year === 'all' ? '累計消費' : '年度消費'}・${scopeName}`

  const thirdNote = month
    ? {
        label: '單日最高',
        value: peakDayRow ? formatDate(peakDayRow.日期) : '—',
        meta: peakDayRow
          ? `${formatNumber(Number(peakDayRow.金額 ?? 0), 'money')}・${formatNumber(Number(peakDayRow.張數 ?? 0), 'number')} 張`
          : '—',
      }
    : {
        label: '單月最高',
        value: peakMonth?.月份 ? monthLabel(String(peakMonth.月份)) : '—',
        meta: peakMonth
          ? `${formatNumber(Number(peakMonth.金額 ?? 0), 'money')}・${formatNumber(Number(peakMonth.張數 ?? 0), 'number')} 張`
          : '—',
      }

  const rankRows: RankRow[] = rank
    ? dicts(rank).map((r) => ({
        name: String(r.店家 ?? '未知名稱'),
        count: Number(r.張數 ?? 0),
        total: Number(r.金額 ?? 0),
      }))
    : []

  const listRows = list ? dicts(list) : null
  const listTotal = listRows && listRows.length > 0 ? Number(listRows[0]._total ?? listRows.length) : 0
  const detailRows = details ? dicts(details) : null
  const selectedSeller = selected ? String(selected.賣方名稱 ?? '未知名稱') : ''
  const selectedDate = selected ? `${formatDate(selected.發票日期)} ${String(selected.發票時間 ?? '').slice(0, 5)}` : ''

  const pickYear = (value: string) => {
    setYear(value)
    setMonth(null)
    setShown(50)
  }

  const pickMonth = (value: string) => {
    const next = value || null
    if (next && year === 'all') setYear(next.slice(0, 4))
    setMonth(next)
    setShown(50)
  }

  return (
    <div className="inv-app">
      <Page title="發票管家" description="載具發票帳本" width="wide">
        <div className="inv-flow">
          {statsError ? <Notice tone="danger">{statsError.message}</Notice> : null}

          {!summary && !statsError ? <Loading of="stats" /> : null}

          {summary ? (
            <div className="inv-scope">
              <div className="inv-scope-item">
                <span className="inv-scope-label">年份</span>
                <SegmentedControl
                  label="年份"
                  options={[{ value: 'all', label: '全部' }, ...yearOptions.map((y) => ({ value: y, label: y }))]}
                  value={year}
                  onChange={pickYear}
                />
              </div>
              <div className="inv-scope-item">
                <span className="inv-scope-label">月份</span>
                <Select
                  className="inv-scope-month"
                  aria-label="月份"
                  value={month ?? ''}
                  onChange={(e) => pickMonth(e.currentTarget.value)}
                >
                  <option value="">{year === 'all' ? '全部期間' : '全年'}</option>
                  {year === 'all'
                    ? monthGroups.map((group) => (
                        <optgroup key={group.year} label={`${group.year} 年`}>
                          {group.items.map((item) => (
                            <option key={item.value} value={item.value}>
                              {item.label}
                            </option>
                          ))}
                        </optgroup>
                      ))
                    : (monthGroups.find((g) => g.year === year)?.items ?? []).map((item) => (
                        <option key={item.value} value={item.value}>
                          {item.label}
                        </option>
                      ))}
                </Select>
              </div>
            </div>
          ) : null}

          {summary ? (
            <section className="inv-kpis" aria-label="發票總覽">
              <div className="inv-kpi">
                <p className="inv-kpi-label">{primaryLabel}</p>
                <p className="inv-kpi-value">{formatNumber(scopeTotal, 'money')}</p>
                <p className="inv-kpi-sub">
                  {formatNumber(scopeCount, 'number')} 張
                  {compareWord && change !== null && changePct !== null ? (
                    <>
                      {' '}
                      <span className={`inv-delta ${monthDeltaTone}`}>
                        {compareWord} {signedMoney(change)}（{signedPercent(changePct)}）
                      </span>
                    </>
                  ) : null}
                  {!compareWord && activeMonthCount > 0 ? (
                    <>
                      {' '}
                      ／ {formatNumber(activeMonthCount, 'number')} 個月・平均每月{' '}
                      {formatNumber(Math.round(scopeTotal / activeMonthCount), 'money')}
                    </>
                  ) : null}
                </p>
              </div>
              <div className="inv-kpi">
                <p className="inv-kpi-label">發票張數</p>
                <p className="inv-kpi-value">{formatNumber(scopeCount, 'number')}</p>
                <p className="inv-kpi-sub">
                  {month
                    ? `每日平均 ${(scopeCount / Math.max(daysInMonth, 1)).toFixed(1)} 張`
                    : `平均每月 ${formatNumber(avgPerMonth, 'number')} 張`}
                </p>
              </div>
              <div className="inv-kpi">
                <p className="inv-kpi-label">平均每張</p>
                <p className="inv-kpi-value">{formatNumber(average, 'money')}</p>
                <p className="inv-kpi-sub">總額 ÷ 張數</p>
              </div>
              <div className="inv-kpi">
                <p className="inv-kpi-label">明細筆數</p>
                <p className="inv-kpi-value">{detailCount === null ? '—' : formatNumber(detailCount, 'number')}</p>
                <p className="inv-kpi-sub">{formatNumber(sellerCount, 'number')} 家店家</p>
              </div>
            </section>
          ) : null}

          {summary ? (
            <section className="inv-notes" aria-label="消費觀察">
              <div className="inv-note">
                <p className="inv-note-label">最常去的店家</p>
                <p className="inv-note-value" title={String(fav?.店家 ?? '')}>
                  {String(fav?.店家 ?? '—')}
                </p>
                <p className="inv-note-meta">
                  {fav
                    ? `${formatNumber(Number(fav.張數 ?? 0), 'number')} 張・${formatNumber(Number(fav.金額 ?? 0), 'money')}`
                    : '—'}
                </p>
              </div>
              <div className="inv-note">
                <p className="inv-note-label">最大單筆</p>
                <p className="inv-note-value" title={String(big?.店家 ?? '')}>
                  {String(big?.店家 ?? '—')}
                </p>
                <p className="inv-note-meta">
                  {big ? `${formatDate(big.日期)}・${formatNumber(Number(big.金額 ?? 0), 'money')}` : '—'}
                </p>
              </div>
              <div className="inv-note">
                <p className="inv-note-label">{thirdNote.label}</p>
                <p className="inv-note-value">{thirdNote.value}</p>
                <p className="inv-note-meta">{thirdNote.meta}</p>
              </div>
            </section>
          ) : null}

          <div className="inv-grid">
            <div className="inv-chart">
              <BarChart title="每月花費" data={chartRows} x="月份" y="金額" format="money" />
            </div>
            <section className="inv-panel" aria-label="花最多的店家">
              <header className="inv-panel-head">
                <h2>店家排行</h2>
                <span>依消費金額・{scopeName}</span>
              </header>
              {rank ? (
                <Table
                  label="店家排行"
                  columns={[
                    { label: '店家', cell: (row) => <span className="inv-merchant-cell">{row.name}</span> },
                    { label: '張數', number: true, cell: (row) => formatNumber(row.count, 'number') },
                    { label: '金額', number: true, cell: (row) => formatNumber(row.total, 'money') },
                  ]}
                  rows={rankRows}
                  rowKey={(row) => row.name}
                />
              ) : (
                <Loading of="list" count={6} />
              )}
            </section>
          </div>

          <section className="inv-ledger" aria-label="發票清單">
            <header className="inv-ledger-head">
              <h2>發票清單</h2>
              <p>
                共 {formatNumber(listTotal, 'number')} 張・{scopeName}
                {search.trim() ? `・搜尋「${search.trim()}」` : ''}
              </p>
            </header>

            <div className="inv-toolbar">
              <Input
                className="inv-search"
                type="search"
                placeholder="搜尋店家或發票號碼"
                aria-label="搜尋店家或發票號碼"
                value={q}
                onChange={(e) => {
                  setQ(e.currentTarget.value)
                  setShown(50)
                }}
              />
            </div>

            {listError ? <Notice tone="danger">{listError.message}</Notice> : null}
            {!list && !listError ? <Loading of="list" /> : null}
            {listRows && listRows.length === 0 ? <EmptyState title="沒有符合的發票" /> : null}

            {listRows && listRows.length > 0 ? (
              <>
                <div className="inv-list-head" aria-hidden="true">
                  <span>店家與發票資訊</span>
                  <span>金額</span>
                </div>
                <List label="發票">
                  {listRows.map((row) => {
                    const seller = String(row.賣方名稱 ?? '未知名稱')
                    const parts = dayParts(row.發票日期)
                    const items = Number(row.明細數 ?? 0)
                    return (
                      <ListItem
                        key={String(row._rowId)}
                        icon={
                          <span className="inv-day">
                            <span className="inv-day-num">{parts.day}</span>
                            <span className="inv-day-mon">{parts.month}</span>
                          </span>
                        }
                        title={seller}
                        meta={
                          <span className="inv-meta">
                            <span>{String(row.發票時間 ?? '').slice(0, 5)}</span>
                            <span className="inv-sep">·</span>
                            <span className="inv-mono">{row.發票號碼}</span>
                            <span className="inv-sep">·</span>
                            <span>{items ? `${items} 項` : '無明細'}</span>
                          </span>
                        }
                        actions={
                          <span className="inv-row-side">
                            <span className="inv-amount">{formatNumber(Number(row.總金額 ?? 0), 'money')}</span>
                            <ChevronRight className="inv-chevron" aria-hidden="true" />
                          </span>
                        }
                        onClick={() => setSelected(row)}
                      />
                    )
                  })}
                </List>
                {listTotal > listRows.length ? (
                  <LoadMore shown={listRows.length} total={listTotal} onLoadMore={() => setShown((n) => n + 50)} />
                ) : null}
              </>
            ) : null}
          </section>

          <footer className="inv-foot">載具發票帳本・資料存放於你的 Aina 工作區</footer>

          <Dialog
            open={selected !== null}
            onOpenChange={(open) => {
              if (!open) setSelected(null)
            }}
            title={selected ? selectedSeller : '發票明細'}
            description={selected ? selectedDate : undefined}
            wide
          >
            <Stack>
              {selected ? (
                <div className="inv-detail">
                  <div className="inv-detail-grid">
                    <div>
                      <p className="inv-detail-label">發票號碼</p>
                      <p className="inv-detail-mono">{selected.發票號碼}</p>
                    </div>
                    <div>
                      <p className="inv-detail-label">開立時間</p>
                      <p className="inv-detail-text">{selectedDate}</p>
                    </div>
                    <div>
                      <p className="inv-detail-label">明細筆數</p>
                      <p className="inv-detail-text">{detailRows ? `${detailRows.length} 項` : '—'}</p>
                    </div>
                    <div>
                      <p className="inv-detail-label">總金額</p>
                      <p className="inv-detail-text">{formatNumber(Number(selected.總金額 ?? 0), 'money')}</p>
                    </div>
                    {selected.賣方地址 ? (
                      <div className="inv-detail-span">
                        <p className="inv-detail-label">賣方地址</p>
                        <p className="inv-detail-text">{selected.賣方地址}</p>
                      </div>
                    ) : null}
                  </div>
                  <div className="inv-perf" aria-hidden="true" />

                  {detailsError ? <Notice tone="danger">{detailsError.message}</Notice> : null}
                  {!details && !detailsError ? <Loading of="text" count={4} /> : null}
                  {detailRows && detailRows.length === 0 ? <Notice>這張發票沒有明細。</Notice> : null}
                  {detailRows && detailRows.length > 0 ? (
                    <DetailList>
                      {detailRows.map((d, i) => (
                        <DetailRow
                          key={`${i}-${d.品項}`}
                          label={
                            <span className="inv-item-label">
                              <span className="inv-item-name">{d.品項}</span>
                              <span className="inv-item-qty">
                                {formatNumber(Number(d.數量 ?? 0), 'number')} ×{' '}
                                {formatNumber(Number(d.單價 ?? 0), 'money')}
                              </span>
                            </span>
                          }
                        >
                          {formatNumber(Number(d.金額 ?? 0), 'money')}
                        </DetailRow>
                      ))}
                      <DetailRow label="合計" strong>
                        {formatNumber(Number(selected.總金額 ?? 0), 'money')}
                      </DetailRow>
                    </DetailList>
                  ) : null}
                </div>
              ) : null}
              <Inline end>
                <DialogClose>關閉</DialogClose>
              </Inline>
            </Stack>
          </Dialog>
        </div>
      </Page>
    </div>
  )
}