# 單頁課程收費 + Amego 電子發票

`course.html` 是一頁式的課程報名／收費頁，`server/` 是它的後端：建立訂單、確認收款、
再透過 [Amego 光貿電子發票](https://invoice.amego.tw/api_doc/) 開立 B2C／B2B 電子發票。

```
course.html ──POST /api/orders──▶ server ──▶ data/orders/*.json
                                    │
   （確認收到款項後）POST /api/orders/:id/pay
                                    │
                                    └──POST /json/f0401──▶ invoice-api.amego.tw
```

## 為什麼需要後端

Amego 的每一個請求都要用 **APP KEY** 簽章。金鑰一旦放進網頁就等同公開，任何人都能
用你的統編開發票，所以簽章必須留在伺服器端；GitHub Pages 只負責靜態頁面，
`server/` 部署在任何能跑 Node.js 18+ 的地方即可。

## 快速開始

```bash
cp .env.example .env          # 填入 AMEGO_INVOICE / AMEGO_APP_KEY / ADMIN_TOKEN
npm run dev                   # AMEGO_ENABLED=0，不會真的呼叫 Amego
open http://localhost:8787/course.html
npm test                      # 22 個測試，含簽章、稅額拆分、整段結帳流程
```

`npm run dev` 會一併把 `index.html` / `course.html` 以靜態檔案送出，方便本機開發。
正式環境若把頁面放在 GitHub Pages，請設定：

* 伺服器：`SERVE_STATIC=0`、`ALLOWED_ORIGINS=https://<你的 Pages 網域>`
* 頁面：`js/course-config.js` 的 `apiBase` 改成 API 的完整網址

## 環境變數

見 `.env.example`。最關鍵的三個：

| 變數 | 說明 |
| --- | --- |
| `AMEGO_INVOICE` | 賣方統一編號（光貿後台 › 基本資料 › 公司資料 › API 資訊） |
| `AMEGO_APP_KEY` | 同一頁的 APP KEY，用來計算簽章 |
| `ADMIN_TOKEN` | 你自己的管理密鑰，確認收款與作廢發票時使用 |

`AMEGO_ENABLED=0` 時整個流程照跑，只是不呼叫 Amego，發票號碼回傳 `DRYRUN-<訂單編號>`。
帳號還沒開通、或要在測試機示範時很好用。

## API

| 方法 | 路徑 | 用途 |
| --- | --- | --- |
| `GET` | `/api/courses` | 課程與售價（頁面用它渲染金額） |
| `POST` | `/api/orders` | 建立訂單，回傳訂單編號、查詢碼與付款資訊 |
| `GET` | `/api/orders/:id?token=` | 買家查詢自己的訂單與發票號碼 |
| `POST` | `/api/orders/:id/pay` | **admin** 確認收款並開立發票（同一張訂單重複呼叫不會重開） |
| `POST` | `/api/orders/:id/void` | **admin** 作廢發票 |
| `GET` | `/api/orders` | **admin** 訂單清單 |
| `GET` | `/api/health` | 健康檢查，順便回報金鑰是否設定完成 |

Admin 路由要帶 `Authorization: Bearer $ADMIN_TOKEN`。

收到匯款後開票：

```bash
curl -X POST https://<api>/api/orders/CL20260826-7KQ2M/pay \
     -H "Authorization: Bearer $ADMIN_TOKEN"
```

售價一律由 `server/courses.json` 決定，前端送來的任何金額欄位都會被忽略，
所以不可能有人改網頁少付。

## 與 Amego 的對應

簽章（`server/amego.js`）：

```
POST https://invoice-api.amego.tw/json/f0401
Content-Type: application/x-www-form-urlencoded

invoice = 賣方統一編號
data    = JSON 字串
time    = 10 位 unix timestamp
sign    = md5(data + time + APP_KEY)
```

頁面上的發票選項對應到 F0401 的欄位：

| 頁面選項 | 送出的欄位 |
| --- | --- |
| 會員載具 | `CarrierType=EJ0113`，`CarrierId1/2` 放買家 Email |
| 手機條碼 | `CarrierType=3J0002`，`CarrierId1/2` 放 `/ABC+123` |
| 自然人憑證 | `CarrierType=CQ0001`，`CarrierId1/2` 放 16 碼條碼 |
| 捐贈發票 | `NPOBAN=<愛心碼>`，不帶載具 |
| 公司統編 | `BuyerIdentifier=<統編>`、`BuyerName=<抬頭>`、`PrintMark=Y` |

金額一律以含稅價計算：`TaxAmount = round(總額 − 總額 / 1.05)`，
`SalesAmount = 總額 − TaxAmount`，確保 `SalesAmount + TaxAmount === TotalAmount`
（財政部平台會檢查這個等式）。稅別固定 `TaxType=1`（應稅）。

作廢走 `/json/f0501`，手機條碼驗證走 `/json/barcode`。

> **上線前請對一次官方文件。** 這裡的路徑與欄位名稱依 Amego 現行 API 文件實作，
> 但欄位偶有增修（例如 2025-01-06 開立發票由 `/json/c0401` 改為 `/json/f0401`）。
> 所有對應集中在 `server/amego.js` 的 `PATHS` 與 `buildInvoicePayload()`，
> 要調整只改這兩處。先用測試帳號開一張，確認發票在光貿後台查得到再上線。

## 資料保存

訂單以一張訂單一個 JSON 檔的方式存在 `DATA_DIR/orders/`（預設 `./data`，已被 git 忽略）。
課程規模是數十人，這樣最省事；要換成資料庫時，只需替換 `server/orders.js`，
其餘程式只用到 `create / get / update / list`。

記得備份 `data/`：發票號碼與訂單對應關係只存在那裡。

## 調整課程內容

* 課名、售價、發票品名、人數上限：`server/courses.json`
* 頁面文案（日期、大綱、講師）：`course.html`
* 前端設定（API 位址、課程代號）：`js/course-config.js`
