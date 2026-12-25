---
name: aina-invoice-manager
description: 在 Aina 從零做出可每日同步的「電子發票管家」：建資料庫、寫資料密集的查詢 APP、用專案密碼管理器登入財政部電子發票平台、以 onnxruntime-web WASM 辨識驗證碼、把載具發票與明細寫進 Aina、設定 cron 排程與同步紀錄。附可直接改用的 server/index.ts、App.tsx、app.css、aina.json 與 schema。做 Aina 電子發票／登入＋OCR／排程同步時使用。
---

# Aina 發票管家

把「財政部電子發票整合服務平台」的載具發票，每天自動同步到 Aina 的資料庫，並用一個資料密集的 APP 檢視。

- 資料庫：`電子發票`、`發票明細`（關聯到電子發票）、`同步紀錄`
- APP：`@aina/ui` 做年份/月份篩選的儀表板與明細對話框
- 後端 `scheduled()`：登入 → OCR 驗證碼 → 抓發票與明細 → 寫入資料庫 → 寫同步紀錄
- 排程：Aina 自動化（cron）執行 APP 上線版後端

> 平台細節以 Aina 的 `read_skill` 為準：動手前先讀 `build-app`、`app-data`、`app-ui`、`debug-app`、`work-in-aina`。此 skill 的參考碼已實際跑通，但電子發票平台的 API 非官方公開文件，隨時可能變更。

## 參考檔案

相對於這個 skill 資料夾：

| 檔案 | 放到 Aina 的哪裡 |
|---|---|
| `references/server/index.ts` | `~/app/apps/<app>/server/index.ts` |
| `references/src/App.tsx` | `~/app/apps/<app>/src/App.tsx` |
| `references/src/app.css` | `~/app/apps/<app>/src/app.css` |
| `references/src/main.tsx` | `~/app/apps/<app>/src/main.tsx`（範本通常已存在） |
| `references/aina.json` | `~/app/apps/<app>/aina.json` |
| `references/schema-ops.json` | 給 MCP `change_tables` 用的 ops |
| `references/package-additions.json` | 依賴版本說明 |

需要準備的模型檔（不進 repo，放 Aina 檔案庫）：

- `common.onnx`：約 52 MB，驗證碼辨識模型（舊 `nocodb-einvoice` 的 `ocr_model/common.onnx`）
- `char.json`：約 74 KB，模型輸出的字元表

## 0. 先換掉佔位符

參考碼中有三個佔位符，建立好節點與檔案後全部換成實際值：

- `nd_REPLACE_WITH_DATABASE_ID`：資料庫節點編號（`電子發票`、`發票明細`、`同步紀錄` 所在）
- `fl_REPLACE_WITH_MODEL_FILE_ID`：檔案庫裡的 `common.onnx` fileId
- `fl_REPLACE_WITH_CHARS_FILE_ID`：檔案庫裡的 `char.json` fileId

之後指令以 `APP=apps/app-xxxxxx`、`DB_NODE=nd_…` 表示。

## 1. 建專案與資料表

1. `create_project` 建立專案（草稿要交給使用者按「啟用」）。
2. `create_node` 建資料庫節點，命名「發票資料」。
3. 用 `list_tables` 拿目前的 `basis`，把 `references/schema-ops.json` 的 `ops` 放進 `change_tables` 呼叫：

```json
{
  "projectId": "prj_…",
  "nodeId": "nd_…",
  "basis": 1,
  "ops": [
    { "op": "add", "name": "電子發票", "columns": [
      { "name": "發票號碼", "type": "text" },
      { "name": "發票日期", "type": "date" },
      { "name": "發票時間", "type": "text" },
      { "name": "開立時間", "type": "text" },
      { "name": "總金額", "type": "number" },
      { "name": "狀態", "type": "text" },
      { "name": "捐贈註記", "type": "text" },
      { "name": "賣方名稱", "type": "text" },
      { "name": "賣方統編", "type": "text" },
      { "name": "幣別", "type": "text" },
      { "name": "賣方地址", "type": "text" },
      { "name": "買方名稱", "type": "text" },
      { "name": "主要備註", "type": "text" },
      { "name": "載具註記", "type": "text" },
      { "name": "隨機碼", "type": "text" },
      { "name": "字軌狀態", "type": "text" }
    ] },
    { "op": "add", "name": "發票明細", "columns": [
      { "name": "品項", "type": "text" },
      { "name": "數量", "type": "number" },
      { "name": "單價", "type": "number" },
      { "name": "金額", "type": "number" },
      { "name": "電子發票", "type": "relation", "table": "電子發票" }
    ] },
    { "op": "add", "name": "同步紀錄", "columns": [
      { "name": "時間", "type": "text" },
      { "name": "狀態", "type": "text" },
      { "name": "說明", "type": "text" },
      { "name": "新增", "type": "number" },
      { "name": "掃描", "type": "number" }
    ] }
  ],
  "reason": "建立發票管家資料表"
}
```

- `發票日期` 用 `YYYY-MM-DD`（台北時區）。
- `開立時間` 保留平台原始字串（可能是 `2026-12-03T04:28:36Z` 或 `2026-12-02 15:59:59+00:00`）。
- 明細關聯寫入時給父列的 `rowId` 陣列，例如 `電子發票: [rowId]`。

### 匯入舊資料（選用）

若從 NocoDB 匯出 JSON：

1. 先看匯出檔的鍵與實際有值的欄位（匯出可能省略空欄位）。
2. 金額字串去 `$`、`,` 轉數字；日期時間用原開立時間換算台北時間寫 `發票日期` / `發票時間`。
3. `write_rows` 一次最多 1000 列，先寫發票、查回 rowId → 再寫明細（關聯放父 rowId）。
4. 核對：張數、唯一發票號碼、總金額加總、明細總金額加總、無法關聯的明細數要為 0。

## 2. APP 節點與密碼管理器

1. `create_node` 建 `app`、`terminal`、`browser` 節點。
2. `get_app` 取得 APP 的 repo（`~/app`）與 `howTo`，在 `~/app` 操作；`read_file app/AGENTS.md` 先讀平台文件。
3. `create_node` 建好 APP 後，`~/app/apps/<app>/` 就是它的原始碼。

### 帳號密碼

**不要把帳密貼進對話、程式、資料庫或檔案。** 由擁有者存進密碼管理器：

- 個人用：Aina「設定 → 密碼管理器」
- 專案用：專案選單的「密碼管理器」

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

- `login: "project"`：擁有者選一組給大家用；`each` 是每個人選自己的。不可與 `key` 併用，且一定要 `write: true`。
- 推上去後，擁有者在 APP 節點「詳細資訊」選取該組帳密；清單沒有就在那裡新增。
- 後端拿不到真實帳密，只能把 `env.einvoice.username`、`env.einvoice.password` 當替身放進 JSON / form / multipart 內文，讓 Aina 送出前替換。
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

- **onnxruntime-web 必須 1.31.1（至少 1.23.2 以上）**：舊版沒有匯出 `wasm` 與 `.wasm` 子路徑，後端建置會說「沒有這個部分」。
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

- 256MB 上限下，52MB 模型與推論實測可跑；後端建議至少 512MB（平台建議 2GB）。記憶體上限可用一支配置 `new Uint8Array(mb*1024*1024)` 的 GET 路由實測。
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

### 抓取與寫入

- 每次先讀出已有 `發票號碼` 集合（分頁 500），避免重複。
- 月份：參考碼抓「當月＋上個月」共 2 期；要補更多可改 `MONTHS_BACK`。
- 取得查詢 JWT：`POST /btc/cloud/api/btc502w/getSearchCarrierInvoiceListJWT`，`Authorization: Bearer <sid>`，內容 JSON（`cardCode`,`carrierId2`,`searchStartDate`,`searchEndDate`,`invoiceStatus:"all"`,`isSearchAll:"true"`）。回應**文字**就是 JWT。
- 搜尋：`POST /btc/cloud/api/btc502w/searchCarrierInvoice?page=0&size=100`，body 必須是 **`JSON.stringify({ token: jwt })`**（不是直接 JSON.stringify 字串）。回應 `{ totalPages, content: [{ invoiceNumber, token, ... }] }`。
- 詳情：`POST /btc/cloud/api/btc502w/getCarrierInvoiceDetailData?page=0&size=100`，body **`JSON.stringify({ invoiceToken: item.token })`**；回應 `{ invoiceData, invoiceDetails, allowances }`。
- 舊路徑 `/btc/cloud/api/common/getCarrierInvoiceData` 與 `getCarrierInvoiceDetail` 已 404，不要再用。
- 寫入：`env.database(DB_ID).table('電子發票').insert(cells)` → 得 `rowId`；明細用 `.table('發票明細').write({ rows: details.map(d => ({ create: true, cells: { ..., 電子發票: [rowId] } })) })`；明細寫入失敗就刪掉發票列（`invoiceTable.remove(rowId)`）以免下次重複。
- 欄位對應見 `references/server/index.ts` 的 `saveInvoice()`；金額字串去 `[$,]` 轉數字；`發票日期`、`發票時間` 由 `invoiceData.invoiceInstantDate` 轉 Asia/Taipei，`開立時間` 留原字串。
- 單月失敗重試最多 3 次，重新登入；「帳密錯誤」直接中止。
- 同步結果與錯誤階段寫入 `同步紀錄`：`{ 時間, 狀態: '成功' | '失敗', 說明, 新增, 掃描 }`。Aina 自動化不會主動通知失敗，使用者在資料表或執行紀錄查看；要通知可另接 webhook 或從 `scheduled()` 錯誤處理呼叫通知服務。

## 4. 前端 APP

`references/src/App.tsx` + `references/src/app.css` 是資料密集帳本風格：

- 上方期間控制：年份 `SegmentedControl`、月份 `Select`
- KPI 條（本期消費、較上期、發票張數、平均每張、明細筆數、店家數）
- 消費觀察三格：最常去店家、最大單筆、單月/單日最高
- `BarChart` 每月花費（依年份切換）＋ `Table` 店家排行
- 發票清單：`List`/`ListItem`（日期方塊、時間、等寬發票號碼、明細數、金額）、搜尋、`LoadMore`、`Dialog` 明細
- 用 `sql()` 與 `watch([DB], load)`；查詢條件寫在元件裡，依賴要穩定避免無限重讀

注意：

- 只用 `@aina/ui` 的按鈕、表單、對話框、表格、圖表，不要自己重寫。
- `app.css` 用 `--aina-*` 與 `light-dark()`；class 不要用 `aina-` 開頭；不要用 opacity 淡化圖示。
- 改完 `bun run typecheck && git commit && git push`；用 `browser_open` preview、`browser_read`、`browser_screenshot`、`resize phone` 檢查，`browser_devtools` 看 console/network。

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

- `run_trigger` 可立刻測試一次；等 15–30 秒後看 `list_runs` 與資料庫 `同步紀錄`。
- 成功第一次可能新增數十張；第二次再 `run_trigger` 應「新增 0 張，掃描 … 張」。
- 檢查 `list_triggers` 的 `standing` 是否為 `null`、`next` 是否為預期時間。
- 若 `save_trigger` 之後跑了但沒生效，看回應的 `standing` 與 `list_runs` 的 `problem`。

## 6. 驗證清單

- [ ] `git push` 建置成功且版本上線
- [ ] `/api/status` 回 `{ ok: true, ... }`（沒選帳密會是 `not_connected`）
- [ ] `run_trigger` → `list_runs` state `done`、`problem: null`
- [ ] `同步紀錄` 顯示成功與新增張數；第二次執行新增 0
- [ ] `電子發票` 張數 = 不重複 `發票號碼` 數；`發票明細` 關聯都接得到發票
- [ ] APP 預覽桌面與手機都看過、console 無錯誤

## 7. 已知雷點

- **API 會變**：財政部電子發票平台的 `btc502w` API 非公開文件。搜尋 400 看錯誤內容；詳情 404 就是端點搬家。可到 `https://www.einvoice.nat.gov.tw/portal/btc/assets/btc502w-detail.*.js` 與 vendor JS 找 `btc502wGet...` / `btc502wSearch...` 定義的 `/api/btc502w/...` 路徑與 body 形狀（入口從 portal 頁的 HTML 找 JS 檔名）。
- **登入流程**：SSO 轉址不是單跳；`login_challenge` 可能在指向 `www` 的 Location 裡；不要只跟同源而漏掉它。
- **搜尋 body**：`{ token: jwt }` 物件；直接 `JSON.stringify(jwt字串)` 會被判 `Failed to read request` 400。
- **WASM**：子路徑要先升級到 1.31.1；不要把 11–15MB wasm 放進 repo（5MB 單檔、20MB repo 上限）；一定要壓低 shared memory maximum，否則 `RangeError: Out of memory`。
- **模型檔**：52MB 模型與 74KB 字元表放檔案庫，`files: true` + `env.readFile`。用完可刪掉不需要的測試檔（例如 runtime wasm）。
- **密碼**：只放密碼管理器；不要放進 `sites`、repo、資料庫或對話。
- **通知**：Aina 自動化失敗不會主動通知；目前靠 `同步紀錄` 與執行紀錄，需自行加外部通知。
- **配額與禮貌**：請求之間留 200–300ms；OCR 每次重試最多 10 次；不要短時間大量重跑。
- **除錯**：scheduled 的 console 對開發者可能隱藏（`outputHidden`），所以把階段寫進 `同步紀錄`（例如「登入：辨識驗證碼（第 3 次）」）最快定位問題；不要把 token、cookie、帳密或完整個人發票內容寫進日誌。
