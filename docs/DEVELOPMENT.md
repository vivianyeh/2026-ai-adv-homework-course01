# 開發指南

## 開發前提與模組系統

- 後端以 Node.js、Express 4、CommonJS 編寫：`const x = require(...)`，以 `module.exports` 匯出。
- `vitest.config.js` 使用 ESM `import`，因為它是測試 runner 載入的設定；不要因此把後端模組改成 ESM。
- `better-sqlite3` API 是同步的。路由可以呼叫 `.get()`、`.all()`、`.run()`；跨多筆寫入需使用 `db.transaction(fn)()`。
- 前端是原生 `<script>` 和 Vue 3 Global CDN，不使用 npm bundler。新增互動頁面時應建立 `public/js/pages/<page>.js`，由 EJS layout 的 `pageScript` 載入。
- API、頁面、DB 都在同一 Express app。`app.js` 匯出 app；只有 `server.js` 在主程序情境下啟動 listener，Supertest 可直接測 app。

## 命名規則對照表

| 領域 | 慣例 | 範例 |
| --- | --- | --- |
| 路由模組 | camelCase 名稱 + `Routes.js`，依資源/區域分檔 | `productRoutes.js`、`adminOrderRoutes.js` |
| Middleware | camelCase 名稱 + `Middleware.js` | `authMiddleware.js`、`errorHandler.js` |
| DB 與一般後端函式 | camelCase | `initializeDatabase()`、`generateOrderNo()` |
| 變數、區域 helper | camelCase | `orderItems`、`getOwnerCondition()` |
| 類別/外部建構子 | PascalCase（遵循套件名稱） | `Database` |
| SQL table/column | snake_case | `order_items`、`created_at`、`product_id` |
| API JSON 欄位 | 依目前資源契約；DB 欄位多為 snake_case，部分輸入用 camelCase | `recipient_name` 回傳、`recipientName` 請求 |
| URL | 小寫複數資源、巢狀管理前綴、ID path | `/api/products/:id`、`/api/admin/orders/:id` |
| 瀏覽器 JS | `.js`；共用模組置 `public/js/`，頁面程式置 `public/js/pages/` | `api.js`、`pages/cart.js` |
| EJS 模板 | 小寫 kebab-case；頁面管理模板置 `views/pages/admin/` | `product-detail.ejs`、`admin/orders.ejs` |
| 測試 | `<feature>.test.js` | `cart.test.js`、`adminProducts.test.js` |
| 計畫文件 | `YYYY-MM-DD-<feature-name>.md`，feature-name 使用 kebab-case | `2026-12-24-cart-merge.md` |

加入新 API 請沿用 `{ data, error, message }` 外層格式。不要在同一資料模型中隨意混用 `productId` / `product_id`；請明確記錄請求端和回應端命名並保持相容。

## 新增或修改 API 的步驟

1. **定義路由和授權**：選擇既有 `src/routes/*Routes.js` 或新增路由檔。先判斷公開、會員或 admin API。會員路由加 `authMiddleware`；管理路由加 `authMiddleware, adminMiddleware`。購物車若需同時支援訪客，沿用 `dualAuth` / owner 條件，不要把一般 JWT middleware 套在整個 cart router。
2. **掛載路由**：新 router 在 `app.js` 掛載，注意路由前綴順序及 404 middleware 位於所有 router 之後。
3. **實作輸入驗證**：明確定義必填/選填、型別、數值範圍和錯誤 HTTP/error code。Express JSON parser 已設於路由之前。
4. **處理 owner/授權**：查詢需把使用者或 session owner 條件放在 SQL 查詢內。不能只靠前端隱藏操作。
5. **維持回應 envelope**：成功使用 `error: null`；明確業務錯誤回 `data: null` 並使用可辨識的 error code。未預期例外交給 `errorHandler`。
6. **補 OpenAPI 註解**：以 `@openapi` JSDoc 描述完整路徑、method、security、query/path、requestBody、response。
7. **補測試與文件**：在對應 `tests/*.test.js` 測成功、輸入錯誤、缺少/不足權限與資源不存在；依功能更新 `FEATURES.md`、`ARCHITECTURE.md`。測試會共用真實根目錄 SQLite 檔，遵守 [TESTING.md](./TESTING.md)。

### 新增 middleware

1. 在 `src/middleware/<name>Middleware.js`（錯誤處理器沿用 `errorHandler.js`）建立函式 `(req, res, next)`。
2. 確定 middleware 的 response 格式和 status，避免直接 `throw` 未標準化的資料庫/輸入錯誤。
3. 在 `app.js` 全域掛載時確認執行順序，或在特定 router 以 `router.use()` 套用。
4. 認證 middleware 應明確指出寫入 `req` 的欄位及資料可信來源；不能假定 client 傳入 role 就可信。
5. 補整合測試，至少涵蓋 middleware 放行和拒絕兩個分支。

目前順序為 static → CORS → JSON/urlencoded parser → session header middleware → API routers → page router → 404 → error handler。對 body 的 middleware 必須在 router 之前。

## 新增/修改資料庫 schema 的步驟

1. 在 `src/database.js` 的 schema 區段調整 `CREATE TABLE IF NOT EXISTS` 或新增表，標明 PK/FK/unique/check/default。
2. 不要假設更改 `CREATE TABLE IF NOT EXISTS` 能更新使用者已存在的表；既有 DB 不會自動重建或套用欄位修改。
3. 為欄位/索引變更設計可重複執行的 migration：目前專案沒有 migration runner、schema version 或備份流程，須先定義如何升級舊 `database.sqlite`，並避免破壞本機/部署資料。
4. 明確決定外鍵刪除策略（目前沒有 cascade）和歷史訂單需保存的 snapshot。新增限制需符合既有資料。
5. 所有需維持一致的多筆更新以 `db.transaction()` 包起來；在訂單流程中檢查交易的回滾、庫存和購物車行為。
6. 更新架構 schema 文件，並新增/更新 API 測試。不要為了測試方便直接刪除共用 DB；請先閱讀 [TESTING.md](./TESTING.md)。

資料庫在 `app.js` 啟動時載入，連線固定至 repository root 的 `database.sqlite`。目前 seed 僅在管理員 Email 不存在時新增 admin、在 products 表筆數為 0 時新增整組商品。改 seed 行為不會自動更新已有資料。

## 環境變數

程式讀取的必要性以目前程式碼為準；`.env.example` 中出現不代表已整合。

| 變數 | 用途 | 必要性 | 預設值/目前行為 |
| --- | --- | --- | --- |
| `JWT_SECRET` | 簽發與驗證 HS256 JWT。 | 啟動正式 `server.js` 必要；app 的測試匯入不執行 server guard，但 API token 仍需要可用值。 | 無。未設定時 `server.js` 印 Fatal 並退出。範本值是待替換提示，不應作為實際密鑰。 |
| `PORT` | Express listen port。 | 否 | `3001`。未列在 `.env.example`。 |
| `FRONTEND_URL` | CORS 的單一允許 origin。 | 否 | `http://localhost:3001`。範本值為 `http://localhost:5173`，如果前端仍由同一 Express 提供，應確認此值符合實際 origin。 |
| `ADMIN_EMAIL` | 首次 seed admin 的帳號 Email。 | 否 | `admin@hexschool.com`。若相同 Email 已存在，不會更新既有帳號。 |
| `ADMIN_PASSWORD` | 首次 seed admin 的明文輸入，寫入前 bcrypt hash。 | 否 | `12345678`。只在該 Email 尚不存在時生效。 |
| `NODE_ENV` | 調整 seed admin bcrypt rounds。 | 否 | 非 `test` 使用 10 rounds；值為 `test` 使用 1 round。Vitest 啟動行為由 runner 環境提供。 |
| `BASE_URL` | 建立本機 ClientBackURL 的站台根網址。 | 否 | 預設 `http://localhost:${PORT || 3001}`。 |
| `ECPAY_MERCHANT_ID` | ECPay 商店代號。 | 呼叫付款 API 時必要 | 範本為公開 staging 商店代號 `3002607`。 |
| `ECPAY_HASH_KEY` | ECPay SHA256 簽章 key。 | 呼叫付款 API 時必要 | 僅供伺服器端使用；範本為公開 staging 測試值。 |
| `ECPAY_HASH_IV` | ECPay SHA256 簽章 IV。 | 呼叫付款 API 時必要 | 僅供伺服器端使用；範本為公開 staging 測試值。 |
| `ECPAY_ENV` | 選擇 ECPay AIO endpoint。 | 否 | 預設 `staging`；`stage`/`staging` 使用測試環境，`production`/`prod` 使用正式環境。 |
| `ECPAY_RETURN_URL` | AIO 必填的付款結果通知 URL。 | 否 | 預設 `${BASE_URL}/ecpay/notify`。本機網址無法收到綠界通知，程式不處理該通知；官方測試注意事項要求 ReturnURL 可由綠界連線，若付款建立遭拒，需設為可公開連線的 URL。 |

`ECPAY_HASH_KEY` 與 `ECPAY_HASH_IV` 不可送到瀏覽器或寫入日誌。付款結果不依賴 ReturnURL 通知，而由本機伺服器呼叫 QueryTradeInfo 驗證；AIO 仍要求提供 ReturnURL，官方測試注意事項要求綠界可連線至該網址，僅支援 HTTP/HTTPS 預設埠。付款後須從綠界返回本機商店，查詢冷卻時間由返回時記錄。付款查詢依據：[QueryTradeInfo](https://developers.ecpay.com.tw/2890.md)、[AIO 介接注意事項](https://developers.ecpay.com.tw/2858.md)。

## JSDoc 與 OpenAPI 註解

共用 helper 和非直觀業務邏輯應使用 JSDoc，至少說明用途、參數/回傳及會影響其他模組的副作用。API 路由使用 swagger-jsdoc 可解析的 `@openapi` 區塊：

```js
/**
 * 依登入者身分建立訂單。
 *
 * @openapi
 * /api/orders:
 *   post:
 *     summary: 從會員購物車建立訂單
 *     tags: [Orders]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [recipientName, recipientEmail, recipientAddress]
 *             properties:
 *               recipientName:
 *                 type: string
 *               recipientEmail:
 *                 type: string
 *                 format: email
 *               recipientAddress:
 *                 type: string
 *     responses:
 *       201:
 *         description: 訂單建立成功
 *       400:
 *         description: 收件資料無效、購物車為空或庫存不足
 */
router.post('/', authMiddleware, (req, res) => {
  // Implementation
});
```

維護註解時同步確認真實行為：security scheme 名稱需與 `swagger-config.js` 定義相同（`bearerAuth`、`sessionId`），狀態碼、預設值和欄位名稱要與 handler 一致。執行 `npm run openapi` 會在目前工作目錄寫出 `openapi.json`；這是產物，不是互動式文件網站。

一般 helper JSDoc 範例：

```js
/**
 * 依目前請求的登入狀態回傳購物車 owner 欄位。
 *
 * @param {import('express').Request} req 已經過 cart dualAuth 的請求
 * @returns {{field: 'user_id'|'session_id', value: string}} SQL 欄位與綁定值
 */
function getOwnerCondition(req) {
  // ...
}
```

## API 錯誤與資料一致性規範

- 在已知輸入問題處直接回明確的 HTTP status、穩定 error code 和可供前端顯示的 message。
- 不要將 SQL 字串插入 client 可控欄位值；目前 owner 欄位只能由伺服器端分支選出，值使用 prepared statement 綁定。
- 資源讀寫需將 owner/user 條件放在 SQL 查詢，避免僅先讀取 ID 後不檢查歸屬。
- 修改 API 欄位或狀態需檢查 EJS/JS、管理頁、測試和 OpenAPI 是否依賴舊契約。
- 金額由後端資料計算，不可信任瀏覽器傳來的單價或總額。運費若納入，須有明確 API/DB 契約，目前 UI 與後端行為不同。
- 訂單資料含快照，變更商品時不應回頭重算既有訂單明細。

## 開發 CSS/頁面

- Tailwind 輸入和 theme tokens 在 `public/css/input.css`；編譯產物 `public/css/output.css` 被忽略。
- EJS class 由 Tailwind CLI 掃描；使用動態 class 拼字時要確認輸出檔確實含該 class。
- 新增頁面時在 `src/routes/pageRoutes.js` 定義路徑，指定正確的模板、title、`pageScript`，並在 `views/pages/` 放模板、`public/js/pages/` 放互動程式。
- 前台/後台 layout 會載入不同 header 和 layout；共享 toast、API 和 auth scripts。修改 script 載入次序時需注意頁面程式依賴全域 `Vue`、`Auth`、`apiFetch`、`Notification`。
- 後台 EJS 頁面載入不代表 API 已授權；所有管理資料操作必須由受保護的 admin API 提供。

## 計畫歸檔流程

1. 計畫檔案命名格式：`YYYY-MM-DD-<feature-name>.md`。
2. 計畫文件結構：`User Story → Spec → Tasks`。
3. 功能完成後：移至 `docs/plans/archive/`。
4. 更新 `docs/FEATURES.md` 和 `docs/CHANGELOG.md`。

建立計畫時在 `docs/plans/` 撰寫可檢查的需求、API/資料模型決策、驗收條件與分項工作；進行中的計畫留在根目錄，完成後歸檔。歸檔文件保留原日期和完成範圍，不以重寫方式抹除決策歷史。範本與目錄規則見 [plans/README.md](./plans/README.md)。
