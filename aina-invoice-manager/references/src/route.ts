import { useSyncExternalStore } from 'react'
import type { Scope } from './stats'
import { type Cat, CATS } from './stores'

/** 畫面的狀態都在網址裡，重新整理或分享都回到同一個樣子。 */
export type Filter = { q: string; cat: Cat | null; brand: string; big: boolean }
export type Route = { page: 'records' | 'analysis'; filter: Filter; scope: Scope | null }

export const NO_FILTER: Filter = { q: '', cat: null, brand: '', big: false }

function read(): Route {
  const [path = '', query = ''] = location.hash.replace(/^#\/?/, '').split('?')
  const p = new URLSearchParams(query)
  const cat = CATS.find((c) => c.id === p.get('cat'))?.id ?? null
  const year = p.get('y')
  return {
    page: path === 'analysis' ? 'analysis' : 'records',
    filter: { q: p.get('q') ?? '', cat, brand: p.get('store') ?? '', big: p.has('big') },
    scope: year ? { year: Number(year) || null, month: Number(p.get('m')) || null } : null,
  }
}

function write({ page, filter, scope }: Route) {
  const p = new URLSearchParams()
  if (page === 'records') {
    if (filter.q) p.set('q', filter.q)
    if (filter.cat) p.set('cat', filter.cat)
    if (filter.brand) p.set('store', filter.brand)
    if (filter.big) p.set('big', '1')
  } else if (scope) {
    p.set('y', scope.year ? String(scope.year) : 'all')
    if (scope.month) p.set('m', String(scope.month))
  }
  const query = p.toString()
  return `#/${page === 'analysis' ? 'analysis' : ''}${query ? `?${query}` : ''}`
}

let route = read()
const listeners = new Set<() => void>()
const tell = () => {
  for (const l of listeners) l()
}
const follow = () => {
  const next = read()
  if (write(next) === write(route)) return
  route = next
  tell()
}
window.addEventListener('hashchange', follow)
window.addEventListener('popstate', follow)

/** 換頁可以按上一頁回來；同一頁裡改篩選只改網址。 */
export function go(change: Partial<Route>) {
  const next = { ...route, ...change }
  const paged = next.page !== route.page
  route = next
  history[paged ? 'pushState' : 'replaceState'](null, '', write(next))
  const move = () => {
    tell()
    if (paged) window.scrollTo(0, 0)
  }
  move()
}

export const useRoute = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => {
        listeners.delete(l)
      }
    },
    () => route,
  )
