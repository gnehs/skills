/** 發票下面那條一維條碼：Code 39，內容是 年期別 + 發票號碼 + 隨機碼，和財政部的格式相同。 */
const BARS: Record<string, string> = {
  ...{ '0': 'nnnwwnwnn', '1': 'wnnwnnnnw', '2': 'nnwwnnnnw', '3': 'wnwwnnnnn', '4': 'nnnwwnnnw', '5': 'wnnwwnnnn' },
  ...{ '6': 'nnwwwnnnn', '7': 'nnnwnnwnw', '8': 'wnnwnnwnn', '9': 'nnwwnnwnn', A: 'wnnnnwnnw', B: 'nnwnnwnnw' },
  ...{ C: 'wnwnnwnnn', D: 'nnnnwwnnw', E: 'wnnnwwnnn', F: 'nnwnwwnnn', G: 'nnnnnwwnw', H: 'wnnnnwwnn', I: 'nnwnnwwnn' },
  ...{ J: 'nnnnwwwnn', K: 'wnnnnnnww', L: 'nnwnnnnww', M: 'wnwnnnnwn', N: 'nnnnwnnww', O: 'wnnnwnnwn', P: 'nnwnwnnwn' },
  ...{ Q: 'nnnnnnwww', R: 'wnnnnnwwn', S: 'nnwnnnwwn', T: 'nnnnwnwwn', U: 'wwnnnnnnw', V: 'nwwnnnnnw', W: 'wwwnnnnnn' },
  ...{ X: 'nwnnwnnnw', Y: 'wwnnwnnnn', Z: 'nwwnwnnnn', '*': 'nwnnwnwnn' },
}

export function code39(text: string): { bars: [x: number, w: number][]; width: number } | null {
  const bars: [number, number][] = []
  let x = 0
  for (const letter of `*${text}*`) {
    const shape = BARS[letter]
    if (!shape) return null
    ;[...shape].forEach((kind, i) => {
      const w = kind === 'w' ? 2.5 : 1
      if (i % 2 === 0) bars.push([x, w])
      x += w
    })
    x += 1
  }
  return { bars, width: x - 1 }
}

export function invoiceBarcode(no: string, date: string, random: string) {
  if (!/^[A-Z]{2}\d{8}$/.test(no)) return null
  const [y = 0, m = 0] = date.split('-').map(Number)
  const period = `${String(y - 1911).padStart(3, '0')}${String(m + (m % 2)).padStart(2, '0')}`
  return code39(`${period}${no}${/^\d{4}$/.test(random) ? random : ''}`)
}
