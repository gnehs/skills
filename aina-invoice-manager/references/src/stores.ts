/**
 * 店名和分類的規則。發票上是公司全名，這裡換成人平常叫的名字；沒寫到的店照公司名去掉「股份有限公司」。
 * 這份只有大型連鎖的例子。照自己的發票補上常去的店，補好的版本留在自己的 APP 裡，不要公開：看得出人住哪、去哪。
 */

export const CATS = [
  { id: 'eat', name: '吃飯', short: '吃飯' },
  { id: 'mart', name: '超商超市', short: '超商' },
  { id: 'cafe', name: '飲料點心', short: '飲料' },
  { id: 'fun', name: '玩樂百貨', short: '玩樂' },
  { id: 'net', name: '網購', short: '網購' },
  { id: 'home', name: '居家藥妝', short: '居家' },
  { id: 'tech', name: '3C 家電', short: '3C' },
  { id: 'subs', name: '軟體電信', short: '電信' },
  { id: 'misc', name: '其他', short: '其他' },
] as const

export type Cat = (typeof CATS)[number]['id']
export const catName = (id: Cat) => CATS.find((c) => c.id === id)!.name

/** [公司全名, 分類, 顯示的店名]。由上往下比對，先對到的算數，所以特例寫在通則前面。 */
type Rule = [RegExp, Cat, string?]

const RULES: Rule[] = [
  // 超商超市
  [/^統一超商/, 'mart', '7-ELEVEN'],
  [/^全家便利商店/, 'mart', '全家'],
  [/^萊爾富/, 'mart', '萊爾富'],
  [/^來來超商/, 'mart', 'OK 超商'],
  [/^全聯實業/, 'mart', '全聯'],
  [/^三商家購/, 'mart', '美廉社'],
  [/^家福/, 'mart', '家樂福'],
  [/^好市多/, 'mart', '好市多'],
  // 連鎖餐廳
  [/^和德昌/, 'eat', '麥當勞'],
  [/^安心食品服務/, 'eat', '摩斯漢堡'],
  // 同一家公司有好幾個品牌時，用後面的分公司名稱分
  [/^王品餐飲.*西堤/, 'eat', '西堤牛排'],
  [/^王品餐飲.*陶板屋/, 'eat', '陶板屋'],
  [/^王品餐飲/, 'eat', '王品'],
  // 飲料點心
  [/^悠旅生活/, 'cafe', '星巴克'],
  [/^路易莎/, 'cafe', '路易莎'],
  [/^美味達人/, 'cafe', '85度C'],
  // 百貨、玩樂
  [/^新光三越/, 'fun', '新光三越'],
  [/^遠東百貨/, 'fun', '遠東百貨'],
  [/^太平洋崇光/, 'fun', 'SOGO'],
  [/^誠品/, 'fun', '誠品'],
  [/^威秀影城/, 'fun', '威秀影城'],
  [/百貨|購物|商場事業|美術館|博物館|影城|飯店(?!.*營業所)|旅館|旅店/, 'fun'],
  // 網購
  [/^網路家庭/, 'net', 'PChome'],
  [/^富邦媒體/, 'net', 'momo'],
  [/蝦皮/, 'net', '蝦皮購物'],
  // 居家藥妝
  [/^宜家家居/, 'home', 'IKEA'],
  [/^統一生活事業/, 'home', '康是美'],
  [/屈臣氏/, 'home', '屈臣氏'],
  [/^寶雅/, 'home', '寶雅'],
  [/藥局|藥妝|五金|傢俱|家具/, 'home'],
  // 3C
  [/^美商蘋果/, 'tech', 'Apple'],
  [/^燦坤/, 'tech', '燦坤'],
  [/電腦|電子有限|電器|3C/, 'tech'],
  // 軟體電信。分析頁的「每月固定支出」只看這一類
  [/^中華電信/, 'subs', '中華電信'],
  [/^台灣大哥大/, 'subs', '台灣大哥大'],
  [/^遠傳/, 'subs', '遠傳電信'],
  [/^Netflix/i, 'subs', 'Netflix'],
  [/^Google/i, 'subs', 'Google'],
  [/^GitHub/i, 'subs', 'GitHub'],
  [/^Cloudflare/i, 'subs', 'Cloudflare'],
  // 店名看不出賣什麼的，照明細認，補在這裡
  // 其他店照店名裡的字猜
  [/茶|飲料|冷飲|咖啡|甜品|冰|豆沙|布丁|烘焙|甜點|蛋糕|鮮奶/, 'cafe'],
  [/餐|食|饌|飯|麵|鍋|牛排|壽司|漢堡|豆漿|廚|咖哩|雞|小吃|早餐|蛋餅|牛肉|居酒|燒肉|料理/, 'eat'],
]

const cache = new Map<string, { brand: string; branch: string; cat: Cat }>()

/** 「統一超商股份有限公司○○分公司」→ 7-ELEVEN、○○、超商超市 */
export function store(legal: string) {
  const known = cache.get(legal)
  if (known) return known
  const [, first = legal, rest = ''] = legal.match(/^(.+?)(?:股份有限公司|有限公司|\(股\)公司|\(股\))(.*)$/) ?? []
  const rule = RULES.find(([test]) => test.test(legal))
  const branch = rest
    .normalize('NFKC')
    .replace(/^台灣分公司/, '')
    .replace(/(分公司|門市部|營業所|營業處|門市|分店|店)$/, '')
    .replace(/^[-‐\s]+/, '')
  const plain = first.replace(/^(新加坡商|美商|日商)/, '').normalize('NFKC')
  const found = { brand: rule?.[2] ?? plain, branch, cat: rule?.[1] ?? ('misc' as Cat) }
  cache.set(legal, found)
  return found
}
