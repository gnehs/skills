---
name: aina-invoice-manager
description: 在 Aina 從零做出可每日同步的「電子發票管家」：建資料庫、做「紀錄」和「分析」兩頁的 APP、用專案密碼管理器登入財政部電子發票平台、以 onnxruntime-web WASM 辨識驗證碼、把載具發票與明細寫進 Aina、被平台限流（HTTP 429）時先存發票再慢慢補明細、設定 cron 排程與同步紀錄。附可直接改用的 server、src、aina.json 與 schema。做 Aina 電子發票／登入＋OCR／排程同步／處理 429 時使用。
---

# Aina 發票管家

把「財政部電子發票整合服務平台」的載具發票，每天自動同步到 Aina 的資料庫，並用一個 APP 檢視。

- 資料庫：`電子發票`、`發票明細`（關聯到電子發票）、`同步紀錄`
- APP：打開先看到「紀錄」（依月份列出、搜尋、點開看一張發票），另一頁是「分析」
- 後端 `scheduled()`：登入 → OCR 驗證碼 → 讀清單，先存店家、日期、金額 → 一張一張慢慢補明細 → 寫同步紀錄
- 排程：Aina 自動化（cron）執行 APP 上線版後端

> 平台細節以 Aina 的 `read_skill` 為準：動手前先讀 `build-app`、`app-data`、`app-ui`、`debug-app`、`work-in-aina`。電子發票平台的 API 不是公開文件，隨時可能變更。參考碼來自實際上線的版本，哪些跑過、哪些還沒，見「8. 還沒驗證的部分」。

## 參考檔案

相對於這個 skill 資料夾：

| 檔案 | 放到 Aina 的哪裡 |
|---|---|
| `references/server/index.ts` | `~/app/apps/<app>/server/index.ts`：登入、OCR、排程的進入點 |
| `references/server/sync.ts` | `~/app/apps/<app>/server/sync.ts`：讀清單、補明細、處理 429 |
| `references/src/` | `~/app/apps/<app>/src/`：整個資料夾，含 `fonts/`（各檔用途見第 4 節） |
| `references/aina.json` | `~/app/apps/<app>/aina.json` |
| `references/schema-ops.json` | 給 MCP `change_tables` 用的 ops |
| `references/package-additions.json` | 依賴版本說明 |

需要準備的模型檔（不進 repo，放 Aina 檔案庫）：

- `common.onnx`：約 52 MB，驗證碼辨識模型（即 ddddocr 的 `common.onnx`）
- `char.json`：約 74 KB，模型輸出的字元表

## 0. 先換掉佔位符

參考碼中有三個佔位符，建立好節點與檔案後全部換成實際值：

- `nd_REPLACE_WITH_DATABASE_ID`：資料庫節點編號（`電子發票`、`發票明細`、`同步紀錄` 所在）。出現在 `aina.json`、`server/index.ts`、`src/data.ts` 三處
- `fl_REPLACE_WITH_MODEL_FILE_ID`：檔案庫裡的 `common.onnx` fileId，在 `server/index.ts`
- `fl_REPLACE_WITH_CHARS_FILE_ID`：檔案庫裡的 `char.json` fileId，在 `server/index.ts`

換完用 `grep -rn REPLACE_WITH apps/<app>` 確認沒有漏掉。

之後指令以 `APP=apps/app-xxxxxx`、`DB_NODE=nd_…` 表示。

## 1. 建專案與資料表

1. `create_project` 建立專案（草稿要交給使用者按「啟用」）。
2. `create_node` 建資料庫節點，命名「發票資料」。
3. 用 `list_tables` 拿目前的 `basis`，把 `references/schema-ops.json` 的 `ops` 放進 `change_tables`：

```json
{
  "projectId": "prj_…",
  "nodeId": "nd_…",
  "basis": 1,
  "ops": ["…貼上 references/schema-ops.json 的 ops…"],
  "reason": "建立發票管家資料表"
}
```

| 資料表 | 欄位 |
|---|---|
| 電子發票 | 發票號碼、發票日期（date）、發票時間、開立時間、總金額（number）、狀態、捐贈註記、賣方名稱、賣方統編、幣別、賣方地址、買方名稱、主要備註、載具註記、隨機碼、字軌狀態 |
| 發票明細 | 品項、數量（number）、單價（number）、金額（number）、電子發票（relation） |
| 同步紀錄 | 時間、狀態、說明、新增（number）、掃描（number） |

沒註明的都是 text。最後一個 op 會刪掉新資料庫附的空白「資料表 1」。用的是既有的資料庫、沒有那張表時，先拿掉那個 op。

- 程式用中文名稱找表和欄位，讀的時候打錯不會報錯，只會是空的。推送前用 `list_tables` 再對一次。
- `隨機碼` 和 `開立時間` 只有明細才有。程式用它們分辨「還沒拿到明細」和「拿過，但賣方沒附品項」，不要自己填。
- `發票日期` 用 `YYYY-MM-DD`（台北時區）。
- `開立時間` 保留平台原始字串（可能是 `2026-12-03T04:28:36Z` 或 `2026-12-02 15:59:59+00:00`）。
- 明細關聯寫入時給父列的 `rowId` 陣列，例如 `電子發票: [rowId]`。

### 匯入舊資料（選用）

若從舊系統匯出 JSON：

1. 先看匯出檔的鍵與實際有值的欄位（匯出可能省略空欄位）。
2. 金額字串去 `$`、`,` 轉數字；日期時間用原開立時間換算台北時間寫 `發票日期` / `發票時間`。
3. `write_rows` 一次最多 1000 列，先寫發票、查回 rowId → 再寫明細（關聯放父 rowId）。
4. 核對：張數、唯一發票號碼、總金額加總、明細總金額加總、無法關聯的明細數要為 0。

## 2. APP 節點與密碼管理器

1. `create_node` 建 `app`、`terminal`、`browser` 節點。
2. `get_app` 取得 APP 的 repo（`~/app`）與 `howTo`，在 `~/app` 操作；`read_file app/AGENTS.md` 先讀平台文件。repo 裡的 `AGENTS.md` 和 `types/` 停在建立那天，Aina 更新後以 `read_skill` 的附檔為準。
3. `create_node` 建好 APP 後，`~/app/apps/<app>/` 就是它的原始碼。

### 帳號密碼

**不要把帳密貼進對話、程式、資料庫或檔案。** 由擁有者存進密碼管理器：

- 個人用：Aina「設定 → 密碼管理器」
- 專案用：專案選單「專案設定…」裡的「密碼管理器」

`aina.json` 宣告 `login` 連接（`references/aina.json`）：

```json
{
  "read": [],
  "write": ["nd_REPLACE_WITH_DATABASE_ID"],
  "files": true,
  "sites": [],
  "connect": {
    "einvoice": {
      "url": "https://service-mc.einvoice.nat.gov.tw",
      "login": "project",
      "write": true
    }
  }
}
```

- `login: "project"`：擁有者選一組給大家用。排程只能用 `project`，寫 `each` 一律是 `not_connected`。不可與 `key` 併用，且一定要 `write: true`。
- 沒寫 `fields` 就是 `["username", "password"]`，這裡剛好夠用。
- 推上去後，用 `list_secrets` 找出電子發票的項目，再用 `suggest_login`（`name` 填 `einvoice`）推薦給這個連接，請擁有者到專案首頁按一下那張卡片。推薦不等於選好，按了才算。沒有合適的項目，就請他在那張卡片按「連接」新增。
- 改了 `url`、`login` 或 `fields` 要重選一次。
- 後端拿不到真實帳密，只能把 `env.einvoice.username`、`env.einvoice.password` 當替身放進 JSON / form / multipart 內文，讓 Aina 送出前替換。放進路徑、標頭，或在 JSON 裡再包一層 JSON 字串都不行。
- 預覽、`call_app` 和 AI 自己的瀏覽器往外只能 GET 和 HEAD，登入要上線後由排程或 `run_trigger` 才試得到。
- 查 `get_app` 的 `reach.open` 是否包含 `https://service-mc.einvoice.nat.gov.tw`；`not_connected` 就是還沒選帳密。

### 模型與字元表放檔案庫

- `files: true` 讓後端可以 `env.readFile({ id })` 讀整個檔案庫（只讀）。
- 用 `create_upload_url` + `curl -T` 從本機上傳 `common.onnx`、`char.json` 到檔案庫（例如 `apps/<app>/ocr/`），或從 Aina 終端機用 `copy_file`。
- `create_upload_url` 回傳的網址是一次性密鑰，不要印在紀錄或回覆裡。
- 記得把後端的 `MODEL_FILE_ID`、`CHARS_FILE_ID` 換成實際 fileId。

## 3. 依賴與後端

在 `~/app`：

```bash
pnpm add jimp@0.22.10 onnxruntime-web@1.31.1
```

- **onnxruntime-web 用 1.31.1**（Aina 文件的下限是 1.24.3）：舊版沒有匯出 `wasm` 與 `.wasm` 子路徑，後端建置會說「沒有這個部分」。
- `react`、`react-dom`、`lucide-react`、`typescript` 和它們的型別是 Aina 現成的，不用加進 `package.json`。
- `node_modules` 被清掉之後，`bun run typecheck` 會說找不到 `jimp` 和 `onnxruntime-web/wasm`。這不是程式壞了，在 `~/app` 跑一次 `pnpm install` 就好。
- 不要把 `ort-wasm-simd-threaded.wasm`（約 15MB）或 `common.onnx`（52MB）放進 repo：repo 單檔上限 5MB、總量 20MB。WASM 從套件匯入即可。
- 只需要 `jimp`（純 JS 影像前處理）與 `onnxruntime-web`；後端不能使用原生模組。

`references/server/index.ts` 的重點：

```ts
import Jimp from 'jimp'
import { InferenceSession, Tensor, env as ortEnv } from 'onnxruntime-web/wasm'
// @ts-expect-error wasm 由建置器處理成位元組
import ortWasmBytes from 'onnxruntime-web/ort-wasm-simd-threaded.wasm' with { type: 'bytes' }

ortEnv.wasm.wasmBinary = ortWasmBytes as Uint8Array
ortEnv.wasm.numThreads = 1
ortEnv.wasm.proxy = false
```

### 壓低 WASM 共享記憶體上限

`ort-wasm-simd-threaded` 預設會要求 `maximum: 65536` pages（4GB）的 shared WebAssembly.Memory，在後端記憶體上限下會 `RangeError: Out of memory`。在 `InferenceSession.create()` 前把 `WebAssembly.Memory` 的 maximum 壓到 4096 pages（256MB）：

```ts
function capSharedMemoryMax(): void {
  const W = (globalThis as { WebAssembly?: { Memory?: unknown; __invCapped?: boolean } }).WebAssembly
  if (!W || W.__invCapped || typeof W.Memory !== 'function') return
  const Original = W.Memory as new (d: { initial?: number; maximum?: number; shared?: boolean }) => unknown
  const MaxPages = 4096
  function Capped(this: unknown, desc: { initial?: number; maximum?: number; shared?: boolean }) {
    const next = { ...desc }
    if (next.maximum === undefined || next.maximum > MaxPages) next.maximum = MaxPages
    return new Original(next)
  }
  Capped.prototype = (Original as unknown as { prototype: unknown }).prototype
  W.Memory = Capped
  W.__invCapped = true
}
```

- 256MB 上限下，52MB 模型與推論實測可跑。
- 後端一個程序的記憶體，Aina 的文件請管理員在「設定」的「APP 後端一個程序的記憶體」調到 2048，並說預設的 512MB 載不進模型。
- 執行環境讓打包後的後端約 19MB，上限 25MB，所以 `.wasm` 只匯入一次，而且只匯入位元組。
- `numThreads = 1`、`proxy = false`，不要開 worker。

### OCR 前處理（與原專案一致）

1. base64 → Buffer/Uint8Array → `Jimp.read`
2. `invert().resize(width, 64).grayscale()`
3. 逐 pixel：alpha 非 0 → 0（黑），alpha 為 0 → 255（白）；同值放進 R/G/B 三通道
4. 串成 `Float32Array` 除以 255，shape `[1, 1, 64, W]`
5. `new Tensor('float32', data, dims)`；`session.run({ input1: tensor })`
6. 輸出索引查 `char.json` 陣列串成字串；驗證碼應符合 `/^\d{5}$/`

### 登入流程（2026-12 實際有效）

1. `GET /act/login/api/proxy/login`：不自動跟轉址，自己收集 cookie 並沿同源 `location` 最多跟 4 跳。`login_challenge` 可能在轉到 `www.einvoice.nat.gov.tw` 的 `location` 參數裡，直接從該 URL 取即可。
2. 重複最多 10 次：
   - `GET /act/login/api/act002i/captcha`（帶 cookie）→ `{ token, image }`，`image` 是 PNG base64。
   - OCR 出 5 位數字後 `POST /act/login/api/client/doLogin`：

```ts
body: JSON.stringify({
  loginType: 'U',
  userType: 'MW',
  loginChallenge,
  captchaToken: cap.token,
  captcha: code,
  customId: env.einvoice.username,
  password: env.einvoice.password,
})
```

3. 回應：`title` 以 `The username or password is incorrect` 開頭是帳密錯誤（直接中止）；`title !== 'Image verification code verification failed.'` 且有 `redirectTo` 代表成功，跟著同源轉址收 cookie，取 `sid` cookie 供後續 API 用。
4. 驗證碼失敗就換一張重試；每次請求之間 `sleep` 約 250ms。

### 讀清單：先存一定拿得到的

`server/sync.ts` 的 `sync()` 每次照這個順序做：

1. 讀出已有的發票：最近兩個月的看有沒有品項，更早的只看號碼。
2. 登入，讀「當月＋上個月」的清單。要多抓幾個月改 `MONTHS_BACK`。
3. 清單上的新發票，**先用清單的店家、日期、金額寫進 `電子發票`**。已有的發票狀態變了（例如作廢）就更新 `狀態`。
4. 還沒有明細的，一張一張讀明細，補上其他欄位和品項。

API 都在 `https://service-mc.einvoice.nat.gov.tw/btc/cloud/api/btc502w/`，標頭帶 `Authorization: Bearer <sid>`：

| 端點 | body | 回應 |
|---|---|---|
| `getSearchCarrierInvoiceListJWT` | `{ cardCode, carrierId2, searchStartDate, searchEndDate, invoiceStatus: "all", isSearchAll: "true" }` | **文字**，就是 JWT |
| `searchCarrierInvoice?page=0&size=100` | `{ token: jwt }`，一定要是物件 | `{ totalPages, content: [{ invoiceNumber, token, sellerName, totalAmount, … }] }` |
| `getCarrierInvoiceDetailData?page=0&size=100` | `{ invoiceToken: item.token }` | `{ invoiceData, invoiceDetails, allowances }` |

- 舊路徑 `/btc/cloud/api/common/getCarrierInvoiceData` 與 `getCarrierInvoiceDetail` 已 404，不要再用。
- 清單上的 `token` 跟著這次登入走。登入過期要連清單一起重讀，不能拿舊的 `token` 接著問。
- 清單的日期有好幾種寫法（`20261225`、`1151225`、`2026/12/25`、ISO），`listedAt()` 都收。看不懂或缺店家、金額，就等拿到明細再寫。
- 金額字串去 `[$,]` 轉數字；日期時間換成 Asia/Taipei，`開立時間` 留原字串。
- 先寫發票再寫品項。中途斷掉時，沒有品項的那張下次會再補，所以重跑不會重複。

### 被限流（HTTP 429）時

平台會單獨限制「讀明細」：登入和清單都正常，只有 `getCarrierInvoiceDetailData` 回 429。實際遇過 `Retry-After` 要等將近 16 小時。舊版每張只隔 250ms，一口氣補了幾十張之後開始被擋。這是推測的原因，平台沒有公布上限。

舊版還有兩個錯，讓 429 變得更糟：

- 發票和明細綁在一起寫，明細拿不到，連新發票都進不來。
- 一失敗就重新登入、整個月重來，最多三次，送出更多請求。

現在的做法，改程式時不要拿掉：

- **一次一個請求，放慢：** 清單隔 0.8 秒，明細隔 2.5 秒；等過一次限流後，明細改隔 6 秒。
- **聽平台的：** 至少等 `Retry-After` 說的時間，沒說就先等 20 秒、再等 60 秒。要等超過 90 秒，或會超過整次 150 秒的時間預算，就停下來。
- **被擋不重新登入、不重來：** 只有登入過期或連線出錯才重試。
- **留給下一次：** 已經拿到的都存好了，寫一筆「部分完成」，下次排程只補缺的。
- **一張壞掉不影響別張：** 讀不到就跳過，連續三張失敗才停。
- **空的明細會再問：** 賣方可能晚一點才上傳，每次最多再問 10 張。

這樣做是為了待在平台的限制裡，不是繞過它。不要換帳號、換位址或開好幾個連線分散請求。被擋的時候也不要一直手動同步，等時間到。

要注意的兩件事：

- 一次的時間預算大約只夠補 60 張明細。第一次同步或補好幾個月時會分好幾天補完，不要為了快一點把間隔調短。
- 明細只補清單讀得到的那幾個月。超過 `MONTHS_BACK` 還沒補到的，不會自己補，要暫時把它調大。

### 同步紀錄

每次執行寫一筆 `{ 時間, 狀態, 說明, 新增, 掃描 }`：

| 狀態 | 意思 | 說明的例子 |
|---|---|---|
| 成功 | 發票和明細都齊了 | 新增 2 張，掃描 80 張；拿到 2 張的明細 |
| 部分完成 | 發票進來了，有幾張缺明細 | 新增 1 張，掃描 80 張；還有 1 張的明細下次再補；平台說請求太多（HTTP 429），要等 3600 秒 |
| 失敗 | 多半是沒登入成功或沒讀到清單，說明開頭是停在哪一步 | 登入：辨識驗證碼（第 3 次）：… |

APP 右上角會讀這張表，「還有 N 張」和「429」這幾個字是畫面在比對的，改 `report()` 的文字要連 `App.tsx` 的 `Status` 一起改。

Aina 自動化不會主動通知失敗；要通知可從 `scheduled()` 的錯誤處理呼叫通知服務。

### 不碰平台就能測

`sync()` 的登入、等待、時間和資料庫都是傳進去的（`Deps`），可以用假的回應和假的時鐘跑 `bun test`。改了限流或補明細的邏輯，先這樣測過再上線，因為每次真的執行都會用掉同一個額度。測試檔放在 `~/app` 外面。至少測這幾種：

- 明細一直回 429、`Retry-After` 很長：發票有寫進去、只登入一次、只問一次明細。
- 接著再跑一次、這次不擋：補上原本那幾張，沒有多出重複的發票。
- 再跑第三次：一張明細都不問。

## 4. 前端 APP

畫面走安靜的路線：中性的灰、一般大小的字、細線分隔，彩色只留給消費分類的小圓點和長條。為什麼這樣做，見下面的「畫面要收斂」。

| 檔案 | 做什麼 |
|---|---|
| `App.tsx` | 上方的頁面切換、搜尋（`/` 或 ⌘K）和同步狀態 |
| `Records.tsx` | 「紀錄」：依月份列出發票，分類篩選、依時間或金額排列。1120px 以上右邊直接看發票 |
| `Analysis.tsx` | 「分析」：整段期間的總額和去年同期比、每月、最貴的 5 張、分類、店家、時段、常買品項、每月固定支出 |
| `Receipt.tsx` | 一張發票，和沒有右欄時裝它的彈窗（`ReceiptSheet`） |
| `app.css` | 全部的樣式。顏色都是最上面的變數，深淺色各一組 |
| `data.ts` | 一次讀完發票和品項，`watch()` 有變就重讀 |
| `stats.ts`、`format.ts` | 分析的計算；金額和日期的寫法 |
| `route.ts` | 頁面、搜尋和期間都在 `#/` 網址裡 |
| `stores.ts` | 公司全名換成店名，再分類 |
| `fonts/archivo.woff2` | 數字用的 Archivo（SIL OFL，授權檔在旁邊），取自 `@fontsource-variable/archivo` |

### 畫面要收斂

這個 APP 的第一次改版以「感熱紙收據」當主題：每個月、整年和單張發票都印成條碼，配上很大的窄體數字、撕邊加陰影的紙、黑色膠囊按鈕，發票打開時還有出紙動畫。使用者看了說用力過猛，也不喜歡條碼，後來全部拿掉，才是現在這一版。改畫面時記得：

- **使用者說要「高級感」，不等於要一個主題。** 先靠間距、字級和對齊，不要先想裝飾。真的想試特別的樣子，先給使用者看一小塊，喜歡再鋪開。
- **裝飾不要假裝成資料。** 條碼看起來像圖表，卻讀不出數字。要說「錢集中在幾張上」，列出最貴的 5 張就好。
- **一頁只有一個大數字。** 分析頁的總額是 40px（手機 34px），其他字都不超過 22px。
- **選到的狀態用淺灰底，不用黑底。** 卡片用一條細線分出來，只有浮在上面的提示才有淡淡的陰影。
- **動畫只用來交代東西從哪來。** 一次一個、0.25 秒以內，不彈跳。

### 發票的彈窗

`ReceiptSheet` 用原生的 `<dialog>` 和 `showModal()`。手機（759px 以下）0.24 秒從下面滑上來，往下拉超過 80px 就收；再寬一點就在中間 0.14 秒淡入。收起來都是 0.16 秒。關閉鈕、按旁邊、Esc 和「上一頁」都能收。

下面幾點是修過的，改的時候不要弄回去：

- **`.sheet` 要用 `overflow: clip`，不能用 `hidden`。** `showModal()` 會把焦點放到關閉鈕，那時發票還在畫面下方，瀏覽器就把 `hidden` 的容器捲過去，發票一打開就跳到半路，再和滑上來的動畫打架。
- **打開後把焦點放在 `dialog` 本身，** 用 `focus({ preventScroll: true })`，`dialog` 要有 `tabIndex={-1}`。
- **只有一個動畫。** 外框滑上來時，裡面的內容不要再自己動。
- **先 `dialog.close()` 再從畫面拿掉，** 焦點才會回到原本那一列。
- **拉的時候關掉 `transition`，** 放開才打開，不然發票會慢手指一拍。
- **`LEAVE` 和 `app.css` 的 `[data-leaving]` 要一樣久。** 打開時鎖住後面的頁面，並用 `scrollbar-gutter: stable`，版面才不會左右晃。
- **`prefers-reduced-motion` 時全部不動。**

### 要照自己的情況改的地方

- **`stores.ts`：** 只附大型連鎖的例子。先查自己最常出現的公司名，再補規則：

  ```sql
  SELECT "賣方名稱", COUNT(*) AS 張數 FROM "電子發票" GROUP BY "賣方名稱" ORDER BY 張數 DESC LIMIT 100
  ```

  對不到的店照店名裡的字猜，小店可能分錯。補好的規則看得出人住哪、去哪，不要放進公開的 repo。
- **`App.tsx` 的 `DAILY`：** 要和第 5 節排程的時間一樣，畫面用它寫下次同步的時間。
- **`data.ts` 的 `inDollars()`：** 美元發票不和台幣加總。平台沒寫幣別時，只認得 GitHub 和 Cloudflare。

### 注意

- 這個 APP 的畫面是自己畫的，沒有用 `@aina/ui`。Aina 建議一般的 APP 用 `@aina/ui`，深色、鍵盤和讀屏才會一起處理好；改這份時這些要自己顧。
- 深淺色跟著 `:root[data-aina-scheme]` 和 `light-dark()`，不要自己做切換。
- 字型要放在 repo 裡用 CSS 引用，不能從外部載入。行內樣式只能用 React 的 `style={{ }}`。
- 一格 `json_group_array` 回 700 列，比一頁 500 列少很多趟。發票很多時，畫面只畫快捲到的月份。
- 推上去、建置成功就上線，寫到一半的不要推：`bun run typecheck && git add -A && git commit -m "…" && git push`。
- Aina 終端機的 commit 作者預設是 AI 夥伴。使用者要用自己的名字時，commit 之前設好 `GIT_AUTHOR_NAME`、`GIT_AUTHOR_EMAIL`、`GIT_COMMITTER_NAME`、`GIT_COMMITTER_EMAIL`，再用 `git log --format='%an %cn'` 看過才推。推上去之後改不掉，因為不收強制推送。
- 用 `browser_open` 看 `preview`，電腦和手機尺寸各看一次兩頁、搜尋和一張發票，`browser_devtools` 看 console。截圖看不出動畫怪不怪，彈窗要在瀏覽器裡實際開關幾次，或把動畫暫停在幾個時間點看位置。

## 5. 每日排程

```json
// save_trigger
{
  "projectId": "prj_…",
  "name": "每日檢查發票",
  "source": { "kind": "cron", "cron": "30 3 * * *", "timezone": "Asia/Taipei" },
  "action": { "kind": "app", "nodeId": "nd_<APP_NODE_ID>" },
  "reason": "使用者要每天檢查一次電子發票並同步進發票管家"
}
```

- 排程執行的是上線版，先推送成功再設。
- `run_trigger` 可立刻測試一次，最多約三分鐘；看 `list_runs` 與資料庫 `同步紀錄`。`list_runs` 的 `done` 只代表程式跑完，有沒有同步成功要看 `同步紀錄`。
- 上線後手動跑一次就好。看到「部分完成」和 429 就停手，留給下一次排程。
- 檢查 `list_triggers` 的 `standing` 是否為 `null`、`next` 是否為預期時間。
- 若 `save_trigger` 之後跑了但沒生效，看回應的 `standing` 與 `list_runs` 的 `problem`。

## 6. 驗證清單

- [ ] `git push` 建置成功且版本上線
- [ ] `/api/status` 回 `{ ok: true, ... }`（沒選帳密會是 `not_connected`）。它只確認連得到，不代表登入成功
- [ ] `run_trigger` → `list_runs` state `done`、`problem: null`
- [ ] `同步紀錄` 是「成功」，或「部分完成」而且說得出還缺幾張
- [ ] 清單上的新發票都進了 `電子發票`，缺明細的也有店家、日期和金額
- [ ] 下一次排程後，缺的明細補上了，沒有重複的發票；都補完之後再跑是新增 0
- [ ] `電子發票` 張數 = 不重複 `發票號碼` 數；`發票明細` 關聯都接得到發票
- [ ] APP 打開先到「紀錄」；兩頁、搜尋和發票在電腦與手機都看過，深色和淺色都看過，console 無錯誤
- [ ] 彈窗打開時沒有先跳一下；關閉鈕、按旁邊、Esc、上一頁和往下拉都收得起來，收完回到原本那一列
- [ ] 右上角的同步狀態和 `同步紀錄` 最新一筆一致

## 7. 已知雷點

- **API 會變**：財政部電子發票平台的 `btc502w` API 非公開文件。搜尋 400 看錯誤內容；詳情 404 就是端點搬家。可到 `https://www.einvoice.nat.gov.tw/portal/btc/assets/btc502w-detail.*.js` 與 vendor JS 找 `btc502wGet...` / `btc502wSearch...` 定義的 `/api/btc502w/...` 路徑與 body 形狀（入口從 portal 頁的 HTML 找 JS 檔名）。
- **登入流程**：SSO 轉址不是單跳；`login_challenge` 可能在指向 `www` 的 Location 裡；不要只跟同源而漏掉它。
- **搜尋 body**：`{ token: jwt }` 物件；直接 `JSON.stringify(jwt字串)` 會被判 `Failed to read request` 400。
- **WASM**：子路徑要先升級到 1.31.1；不要把 11–15MB wasm 放進 repo（5MB 單檔、20MB repo 上限）；一定要壓低 shared memory maximum，否則 `RangeError: Out of memory`。
- **模型檔**：52MB 模型與 74KB 字元表放檔案庫，`files: true` + `env.readFile`。用完可刪掉不需要的測試檔（例如 runtime wasm）。
- **密碼**：只放密碼管理器；不要放進 `sites`、repo、資料庫或對話。
- **通知**：Aina 自動化失敗不會主動通知；目前靠 `同步紀錄` 與執行紀錄，需自行加外部通知。
- **讀明細會被限流**：見「被限流（HTTP 429）時」。登入流程的請求之間留 250ms、OCR 最多試 10 次；清單和明細要更慢。不要短時間重跑。
- **429 不是登入問題**：不要用重新登入來解，只會送出更多請求。
- **除錯**：scheduled 的 console 對開發者可能隱藏（`outputHidden`），所以把階段寫進 `同步紀錄`（例如「登入：辨識驗證碼（第 3 次）」）最快定位問題；不要把 token、cookie、帳密或完整個人發票內容寫進日誌。

## 8. 還沒驗證的部分

2026-12-26 為止，這個版本：

- **實際跑過：** 登入、OCR、讀清單；明細被 429 擋住時，新發票照樣存進去，並記成「部分完成」。
- **只用假的回應測過：** 限流解除之後，下一次排程把缺的明細補上；短暫限流時等一下再繼續。
- **還不知道：** 每張隔 2.5 秒是不是就不會再被擋。平台沒有公布上限，再遇到就把 `PACE_DETAIL` 調慢，不要調快。
- **畫面：** 兩頁、搜尋和發票在 Aina 上用電腦和手機寬度看過。深色模式、往下拉和彈窗的動畫只在本機用假資料試過，還沒在真的手機上試。
- **沒在 Aina 上跑過：** 這份公開版的 `stores.ts` 刪減過，只過了型別檢查和打包，並在本機用假資料開過。

第一次使用時，隔天看一次 `同步紀錄` 和缺明細的發票，確認真的有補上。
