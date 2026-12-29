# 系統架構

## 系統邊界與技術決策

這是單體 Node.js 網站：`server.js` 啟動 Express；Express 同一個 listener 提供靜態檔、EJS 頁面和 API。沒有獨立前端開發伺服器、ORM、背景工作程序或資料庫服務。

- 後端各模組採 CommonJS。Vue 3 以 layout 中的 CDN `<script>` 載入，頁面程式直接使用全域 `Vue`，不經 bundler。
- SQLite 由 `better-sqlite3` 同步存取；應用程式載入即開啟 DB、啟用 WAL/foreign keys，執行 `CREATE TABLE IF NOT EXISTS` 及 seed。
- 使用者密碼以 bcrypt 雜湊；API 用 JWT Bearer 驗證。購物車另外接受任意 `X-Session-Id` 作為訪客 owner key。
- 訂單建立使用 SQLite transaction，將訂單、訂單明細、扣庫存和清空該會員購物車一起提交。
- EJS 頁面不在伺服器端驗證會員或管理員；瀏覽器端依 localStorage token 調整介面，真正權限由 API middleware 執行。
- OpenAPI 文件以路由 JSDoc 註解生成；Express 沒有掛載 Swagger UI 或規格下載端點。

## 目錄與檔案用途

```text
.
├── AGENTS.md
├── app.js
├── server.js
├── package.json
├── package-lock.json
├── .env.example
├── .gitignore
├── vitest.config.js
├── swagger-config.js
├── generate-openapi.js
├── database.sqlite*                 # 執行時建立、Git 忽略
├── public/
│   ├── css/input.css                # Tailwind 輸入與主題 token
│   ├── css/output.css               # Tailwind 編譯產物、Git 忽略
│   ├── stylesheets/style.css        # 額外樣式檔（目前 layout 載入 output.css）
│   └── js/
│       ├── api.js                   # fetch 包裝、JSON、401 導回登入
│       ├── auth.js                  # localStorage token/user/session ID
│       ├── header-init.js           # 前台導覽列與購物車 badge
│       ├── notification.js          # 共用 toast
│       └── pages/*.js               # 各頁 Vue 互動程式
├── src/
│   ├── database.js                  # SQLite schema、seed、DB 匯出
│   ├── services/
│   │   └── ecpayAio.js              # AIO CheckMacValue、付款表單及 QueryTradeInfo
│   ├── middleware/
│   │   ├── authMiddleware.js        # JWT 驗證、附加 req.user
│   │   ├── adminMiddleware.js       # admin role 檢查
│   │   ├── sessionMiddleware.js     # 讀取 X-Session-Id
│   │   └── errorHandler.js          # Express 最後的錯誤轉 JSON
│   └── routes/
│       ├── authRoutes.js            # 註冊、登入、個人資料
│       ├── productRoutes.js         # 公開商品 API
│       ├── cartRoutes.js            # 訪客/會員購物車 API
│       ├── orderRoutes.js           # 會員訂單、ECPay 建單與付款查詢 API
│       ├── adminProductRoutes.js    # 管理商品 CRUD
│       ├── adminOrderRoutes.js      # 管理訂單列表與詳情
│       └── pageRoutes.js            # EJS 前台和管理頁
├── views/
│   ├── layouts/                     # 前台、後台頁面外框
│   ├── partials/                    # head/header/footer/sidebar/toast
│   └── pages/                       # 前台頁和 pages/admin 後台頁
├── tests/
│   ├── setup.js                     # app、Supertest、會員/管理員 helper
│   ├── auth.test.js
│   ├── products.test.js
│   ├── cart.test.js
│   ├── orders.test.js
│   ├── adminProducts.test.js
│   └── adminOrders.test.js
└── docs/
    ├── README.md
    ├── ARCHITECTURE.md
    ├── DEVELOPMENT.md
    ├── FEATURES.md
    ├── TESTING.md
    ├── CHANGELOG.md
    └── plans/
```

### 根目錄檔案

| 檔案 | 職責與注意事項 |
| --- | --- |
| `app.js` | 載入 dotenv、資料庫、EJS、靜態檔與全域 middleware；掛載所有 API 和頁面路由；提供 API/HTML 404；最後掛載 JSON error handler。匯出 app 供測試使用，不自行 listen。 |
| `server.js` | 讀取 `PORT`（預設 `3001`）；在直接執行時檢查 `JWT_SECRET`，再呼叫 `app.listen`。匯出 app。 |
| `package.json` | 執行指令、Node 相依套件和測試工具版本範圍。 |
| `package-lock.json` | npm 相依解析鎖定檔；與 `package.json` 一起維護。 |
| `.env.example` | 環境變數範本；ECPay、`BASE_URL` 變數供 AIO 付款與本機導回使用。 |
| `.gitignore` | 忽略相依套件、建置 CSS、SQLite/WAL/SHM、本機環境檔、coverage 和暫存檔。 |
| `vitest.config.js` | 設定全域測試 API、停用檔案平行執行、指定六個測試檔順序及 hook timeout。 |
| `swagger-config.js` | OpenAPI 3.0.3 標題、伺服器、Bearer 與 session header security scheme，及路由註解檔案 glob。 |
| `generate-openapi.js` | 使用 `swagger-jsdoc` 產生規格並寫入工作目錄的 `openapi.json`。 |
| `database.sqlite`、`-wal`、`-shm` | SQLite 執行資料及 WAL sidecar；啟動後產生，已忽略，不屬於遷移或 seed 腳本。 |

### 前端檔案

`public/js/api.js` 統一建立 JSON headers、加上 `Auth.getAuthHeaders()`、執行 `fetch`，將非 2xx 轉成含 `status`/`data` 的拒絕結果。遇到任何 401 會清除 token/user 並導向 `/login`。訪客購物車的 header 由 `Auth` 一併提供 `X-Session-Id`。

`public/js/auth.js` 使用 localStorage key `flower_token`、`flower_user`、`flower_session_id`。session ID 以 `crypto.randomUUID()` 建立且跨頁保存。登入只寫 token 和 user，不會呼叫後端合併訪客購物車。

頁面程式與 EJS 對應：

| 程式 | 頁面職責 |
| --- | --- |
| `index.js` | 取得商品分頁列表、導向商品詳情、加入一件至購物車。 |
| `product-detail.js` | 讀取 EJS `data-product-id`、載入商品、選擇數量、加入購物車。 |
| `login.js` | 登入/註冊表單、前端欄位檢查、保存 JWT、處理 `redirect` query。 |
| `cart.js` | 讀取購物車、調整數量、移除項目、登入後前往結帳。 |
| `checkout.js` | 要求登入、讀取購物車和收件欄位、呼叫建立訂單 API。 |
| `orders.js` | 要求登入並列出目前會員訂單。 |
| `order-detail.js` | 由 `data-order-id` 載入訂單、導向 ECPay 並手動查詢付款狀態。 |
| `admin-products.js` | 分頁商品清單、新增/編輯 modal、刪除確認。 |
| `admin-orders.js` | 訂單分頁、狀態篩選和訂單詳情 modal。 |

`public/css/input.css` 匯入 Tailwind 並定義色彩 tokens/body 樣式；CLI 掃描專案模板及 JS class，產物為 `public/css/output.css`。兩個 layout 載入 `/css/output.css`。`public/stylesheets/style.css` 在目前 layout 中未被引用。

### EJS 模板

| 檔案 | 用途 |
| --- | --- |
| `views/layouts/front.ejs` | 前台 HTML 文件、head/header/footer/toast、Vue CDN、共用瀏覽器腳本和頁面腳本。 |
| `views/layouts/admin.ejs` | 管理區外框、側欄、共用腳本和前端 `Auth.requireAdmin()` 導覽檢查。 |
| `views/partials/head.ejs` | viewport/title、Google 字體和 Tailwind CSS 連結。 |
| `views/partials/header.ejs` | 前台導覽、購物車 badge、登入/訂單容器。 |
| `views/partials/footer.ejs` | 網站頁尾。 |
| `views/partials/notification.ejs` | toast 容器，交由 `notification.js` 顯示。 |
| `views/partials/admin-header.ejs` | 管理區頂部列與使用者名稱容器。 |
| `views/partials/admin-sidebar.ejs` | 商品管理和訂單管理導覽。 |
| `views/pages/index.ejs` | 首頁商品列表、分頁及靜態行銷內容。 |
| `views/pages/product-detail.ejs` | 商品詳情、庫存、數量與加購控制。 |
| `views/pages/login.ejs` | 登入/註冊切換表單。 |
| `views/pages/cart.ejs` | 購物車、運費顯示、數量與刪除確認。 |
| `views/pages/checkout.ejs` | 收件資料、商品摘要、運費展示和送出訂單。 |
| `views/pages/orders.ejs` | 會員訂單列表。 |
| `views/pages/order-detail.ejs` | 訂單/收件資訊、商品明細、付款及查詢狀態控制。 |
| `views/pages/404.ejs` | 前台找不到頁面內容。 |
| `views/pages/admin/products.ejs` | 後台商品表格、新增/編輯表單與刪除確認。 |
| `views/pages/admin/orders.ejs` | 後台訂單表格、狀態篩選和詳情 modal。 |

## 啟動與請求流程

1. `node server.js` 載入 `app.js`；dotenv 在建立 app 前載入 `.env`。
2. `app.js` 載入 `src/database.js`。模組立即開啟根目錄 `database.sqlite`，啟用 `journal_mode = WAL` 及 `foreign_keys = ON`，建立 schema，再 seed 管理員和商品。
3. Express 設定 EJS view path，註冊靜態資源、CORS、JSON/urlencoded parser 和 `sessionMiddleware`。
4. 依序掛載 `/api/auth`、`/api/admin/products`、`/api/admin/orders`、`/api/products`、`/api/cart`、`/api/orders`，最後掛載 `/` 頁面路由。
5. 未匹配的 `/api...` 回 JSON 404；其他路徑渲染 `pages/404.ejs` 到前台 layout。最後的 error handler 將未處理例外轉成 JSON。
6. 瀏覽器收到 EJS，layout 載入 Vue CDN 和共用 JS，再載入指定頁面程式。頁面透過 `apiFetch` 呼叫同一個 origin 的 API。

在測試中 `tests/setup.js` 直接 `require('../app')`，不經 `server.js`；因此 server 的 `JWT_SECRET` 啟動檢查不會執行，但簽發/驗證 JWT 仍需要有同一個 secret。

## HTTP 路由總覽

| 前綴 | 路由檔 | 認證/授權 | 用途 |
| --- | --- | --- | --- |
| `/api/auth` | `src/routes/authRoutes.js` | 註冊、登入公開；`GET /profile` 要求 Bearer JWT。 | 建立會員、登入並取得 token、取得登入者基本資料。 |
| `/api/admin/products` | `src/routes/adminProductRoutes.js` | router 全域套用 `authMiddleware` + `adminMiddleware`。 | 管理商品分頁、新增、部分欄位更新、刪除。 |
| `/api/admin/orders` | `src/routes/adminOrderRoutes.js` | router 全域套用 `authMiddleware` + `adminMiddleware`。 | 管理訂單分頁/狀態篩選及詳情。 |
| `/api/products` | `src/routes/productRoutes.js` | 公開。 | 商品分頁列表與單筆詳情。 |
| `/api/cart` | `src/routes/cartRoutes.js` | JWT 或 `X-Session-Id`；JWT 有效時以會員為 owner。 | 購物車清單、加購、更新數量、移除。 |
| `/api/orders` | `src/routes/orderRoutes.js` | router 全域套用 Bearer JWT。 | 建立會員訂單、列出會員訂單、查看本人訂單、建立 ECPay AIO 付款表單、呼叫 QueryTradeInfo 驗證付款。 |
| `/` | `src/routes/pageRoutes.js` | 頁面路由本身不認證；admin layout 在瀏覽器端檢查。 | EJS 前台與後台頁面。 |

### 頁面路由

| URL | 模板 | 頁面程式 |
| --- | --- | --- |
| `/` | `pages/index.ejs` | `index.js` |
| `/products/:id` | `pages/product-detail.ejs` | `product-detail.js` |
| `/cart` | `pages/cart.ejs` | `cart.js` |
| `/checkout` | `pages/checkout.ejs` | `checkout.js` |
| `/login` | `pages/login.ejs` | `login.js` |
| `/orders` | `pages/orders.ejs` | `orders.js` |
| `/orders/:id` | `pages/order-detail.ejs` | `order-detail.js` |
| `/admin/products` | `pages/admin/products.ejs` | `admin-products.js` |
| `/admin/orders` | `pages/admin/orders.ejs` | `admin-orders.js` |

## API 回應格式與錯誤處理

路由的成功和明確業務錯誤通常採以下 envelope：

```json
{
  "data": { "id": "resource-id" },
  "error": null,
  "message": "成功"
}
```

```json
{
  "data": null,
  "error": "VALIDATION_ERROR",
  "message": "quantity 必須為正整數"
}
```

列表通常把分頁資料放在 `data` 內，例如 `{ "products": [], "pagination": { "total": 0, "page": 1, "limit": 10, "totalPages": 0 } }`。部分商業錯誤會使用 `STOCK_INSUFFICIENT`、`CART_EMPTY`、`INVALID_STATUS` 等具體 error 字串。

`app.js` 的 API 404 回 `{ data: null, error: "NOT_FOUND", message: "找不到該路徑" }`。一般未匹配路由是 HTML。`errorHandler` 對丟出的例外一律使用 `error: "INTERNAL_ERROR"`；HTTP 狀態碼取自 `err.status`/`err.statusCode` 或 500，500 message 固定為「伺服器內部錯誤」，非 500 僅在 `err.isOperational` 為真時透出錯誤訊息。SQLite 等意外錯誤不會轉為具體業務錯誤碼。

## 認證與授權

### JWT

- 註冊/登入成功後以 `jsonwebtoken` 簽發 HS256 token，payload 是 `{ userId, email, role }`，`expiresIn` 為 `7d`。
- 簽章金鑰取自 `JWT_SECRET`。middleware 明確只允許 `HS256` 並驗證標準到期時間。
- `authMiddleware` 要求 `Authorization` 前綴為 `Bearer `；驗證 token 後只查資料庫確認 `userId` 仍存在，再把 token 中的 `userId/email/role` 放到 `req.user`。
- 權限角色來自已簽 token，不會再向 DB 查當前 role。因此角色變更後，既有 token 的 role claim 在有效期內仍可被使用；使用者刪除或不存在則立即 401。
- Token 缺失、格式無效、過期或 user 不存在皆回 401。`adminMiddleware` 在沒有 `req.user` 或 `role !== 'admin'` 時回 403。
- 此網站將 token 和 user 存於 localStorage，並在每次 API 呼叫送出 Bearer header；不是 HttpOnly cookie session。

### 購物車雙模式

`sessionMiddleware` 只讀取 `X-Session-Id` 並設成 `req.sessionId`，不驗證格式、簽章、期限或伺服器端 session 記錄。`cartRoutes.js` 的 `dualAuth` 先嘗試 Bearer JWT：有效 token 使用 `user_id`；無 Bearer 時才使用 `session_id`。若提供了無效 Bearer，即使同時送了有效 session header 仍立即 401，不會退回訪客模式。兩者都沒有時回 401。

API 以 `getOwnerCondition` 決定所有購物車讀寫的 owner 欄位和參數。登入或註冊前的訪客 cart 不會自動搬移/合併至會員 cart；登入後以 JWT 呼叫會看到會員購物車。

### 頁面端保護

管理 layout 在 DOMContentLoaded 執行 `Auth.requireAdmin()`，結帳、訂單列表和訂單詳情頁在 Vue setup 呼叫 `Auth.requireAuth()`。這些檢查可導向登入頁，但不是安全邊界；未登入者仍可能載入頁面 HTML，資料保護由相應 API 的 middleware 負責。

## 資料庫 schema

DB 檔案固定為 `path.join(__dirname, '..', 'database.sqlite')`。資料表由 `src/database.js` 的 `CREATE TABLE IF NOT EXISTS` 建立，沒有獨立 migration runner、版本表或 rollback migration。型別是 SQLite 宣告型別；時間預設值為 SQLite `datetime('now')` 字串。主鍵和 UUID 由應用程式建立，非資料庫自動生成。

### `users`

| 欄位 | SQLite 型別 | 約束/預設 | 用途 |
| --- | --- | --- | --- |
| `id` | `TEXT` | `PRIMARY KEY` | UUID 使用者 ID。 |
| `email` | `TEXT` | `UNIQUE NOT NULL` | 登入 Email，採原始輸入字串比對；沒有自動正規化大小寫。 |
| `password_hash` | `TEXT` | `NOT NULL` | bcrypt 雜湊，不回傳前端。 |
| `name` | `TEXT` | `NOT NULL` | 顯示名稱。 |
| `role` | `TEXT` | `NOT NULL DEFAULT 'user' CHECK(role IN ('user','admin'))` | 授權角色。 |
| `created_at` | `TEXT` | `NOT NULL DEFAULT (datetime('now'))` | 建立時間。 |

### `products`

| 欄位 | SQLite 型別 | 約束/預設 | 用途 |
| --- | --- | --- | --- |
| `id` | `TEXT` | `PRIMARY KEY` | UUID 商品 ID。 |
| `name` | `TEXT` | `NOT NULL` | 商品名稱。 |
| `description` | `TEXT` | 可為 `NULL` | 商品敘述。 |
| `price` | `INTEGER` | `NOT NULL CHECK(price > 0)` | 單價整數，前端以新台幣顯示。 |
| `stock` | `INTEGER` | `NOT NULL DEFAULT 0 CHECK(stock >= 0)` | 可售庫存。 |
| `image_url` | `TEXT` | 可為 `NULL` | 圖片 URL。 |
| `created_at` | `TEXT` | `NOT NULL DEFAULT (datetime('now'))` | 建立時間。 |
| `updated_at` | `TEXT` | `NOT NULL DEFAULT (datetime('now'))` | 建立/更新時間；管理更新時明確重設。 |

### `cart_items`

| 欄位 | SQLite 型別 | 約束/預設 | 用途 |
| --- | --- | --- | --- |
| `id` | `TEXT` | `PRIMARY KEY` | UUID 購物車列 ID。 |
| `session_id` | `TEXT` | 可為 `NULL`，無 FK | 訪客 owner key。 |
| `user_id` | `TEXT` | 可為 `NULL`，FK → `users.id` | 會員 owner。 |
| `product_id` | `TEXT` | `NOT NULL`，FK → `products.id` | 加入的商品。 |
| `quantity` | `INTEGER` | `NOT NULL DEFAULT 1 CHECK(quantity > 0)` | 件數。 |

schema 沒有規定 `session_id` 與 `user_id` 只能有一個非空，也沒有 owner/product 唯一索引；應用程式路由負責以 owner 欄位查找並累加同商品列。

### `orders`

| 欄位 | SQLite 型別 | 約束/預設 | 用途 |
| --- | --- | --- | --- |
| `id` | `TEXT` | `PRIMARY KEY` | UUID 訂單 ID。 |
| `order_no` | `TEXT` | `UNIQUE NOT NULL` | `ORD-YYYYMMDD-xxxxx` 格式的展示編號。 |
| `user_id` | `TEXT` | `NOT NULL`，FK → `users.id` | 訂購會員。 |
| `recipient_name` | `TEXT` | `NOT NULL` | 收件人。 |
| `recipient_email` | `TEXT` | `NOT NULL` | 收件 Email。 |
| `recipient_address` | `TEXT` | `NOT NULL` | 收件地址。 |
| `total_amount` | `INTEGER` | `NOT NULL` | 建單時商品小計；不含頁面計算的運費。 |
| `status` | `TEXT` | `NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','paid','failed'))` | 付款狀態；只依已驗證的 ECPay 查詢結果更新。 |
| `payment_started_at` | `TEXT` | 可為 NULL | 本機首次送出 ECPay 付款表單時間。 |
| `payment_returned_at` | `TEXT` | 可為 NULL | 會員首次由 ECPay 返回商店頁時間；只用於設定查詢等待時間。 |
| `payment_next_check_at` | `TEXT` | 可為 NULL | 下次允許向 ECPay 查詢的時間；用於初次等待與查詢冷卻。 |
| `payment_type` | `TEXT` | 可為 NULL | 最近一次驗章成功的 QueryTradeInfo 回傳付款方式。 |
| `created_at` | `TEXT` | `NOT NULL DEFAULT (datetime('now'))` | 建立時間。 |

啟動時會為既有 `orders` 表補上付款欄位，不重建訂單資料。

### `order_items`

| 欄位 | SQLite 型別 | 約束/預設 | 用途 |
| --- | --- | --- | --- |
| `id` | `TEXT` | `PRIMARY KEY` | UUID 訂單列 ID。 |
| `order_id` | `TEXT` | `NOT NULL`，FK → `orders.id` | 所屬訂單。 |
| `product_id` | `TEXT` | `NOT NULL`，無 FK | 原商品 ID，商品刪除後仍保留此參照值。 |
| `product_name` | `TEXT` | `NOT NULL` | 建單時商品名稱快照。 |
| `product_price` | `INTEGER` | `NOT NULL` | 建單時單價快照。 |
| `quantity` | `INTEGER` | `NOT NULL` | 建單時件數。 |

資料表未宣告 cascade delete。商品刪除路由會阻擋 pending 訂單中的商品，但歷史 order item 仍依快照保留。若購物車仍 FK 參照商品，SQLite foreign key 可能阻止商品刪除；此例外目前沒有專屬衝突處理。

## 主要資料流

### 瀏覽、購物車、下單

1. 首頁或商品詳情以公開 `/api/products` API 讀取商品與庫存。
2. `Auth.getAuthHeaders()` 每次都提供 localStorage 產生的 session ID，若已登入亦加上 Bearer token；購物車 middleware 以 JWT user 優先，否則使用 session ID。
3. 加入同一 owner 的同一商品時，API 將數量累加；新增或累加都先檢查商品目前庫存。改數量也檢查庫存。購物車本身不扣庫存。
4. 結帳頁只提供會員流程；`POST /api/orders` 重新讀取會員 cart 和商品資料，檢查收件資料、Email、購物車是否為空、每列庫存是否足夠。
5. 伺服器以目前商品單價計算 subtotal，SQLite transaction 內建立 pending order、建立價格/名稱快照、扣庫存、清空該會員 cart。交易失敗時這些寫入會回滾。
6. 回應包含訂單和 item 摘要，前端導向 `/orders/:id`。訪客 cart 沒有進入這段流程的 API 支援，也沒有登入合併步驟。

### 付款

訂單建立時狀態為 `pending`，庫存已在下單 transaction 扣除。會員對自己的訂單呼叫 `POST /api/orders/:id/payment`，後端使用訂單快照與伺服器憑證產生 SHA256 CheckMacValue，再由瀏覽器 POST 到 ECPay AIO。AIO 返回商店頁只作導覽，不代表付款結果。

會員返回本機訂單頁時，前端呼叫 `POST /api/orders/:id/payment-returned` 記錄返回時間；這不代表付款成功。會員可在付款建立 10 分鐘後查詢；若已記錄返回時間，則須從返回起等待 10 分鐘。瀏覽器未返回時也可在付款建立 10 分鐘後呼叫 `POST /api/orders/:id/verify-payment`。後端以 `MerchantTradeNo` 和 Unix 秒數 `TimeStamp` 呼叫 QueryTradeInfo，驗證回應 CheckMacValue、MerchantID、交易編號及金額後才更新狀態。後續查詢間隔 10 分鐘；ECPay 回 HTTP 403 時冷卻 30 分鐘。已付款與失敗狀態不會被後續查詢降級。

付款方式使用 `ChoosePayment=Credit`，只開放信用卡及其分期。QueryTradeInfo 官方規格指出，未收到付款通知時可查詢信用卡與 TWQR；ATM、CVS、BARCODE 及 BNPL 則依賴綠界通知。本專案不處理 Server Notify，因此不開放這些付款方式；TWQR 雖可查詢，目前也未開放於結帳。付款失敗不會補回庫存。

### 管理操作

管理頁面的瀏覽器程式使用 Bearer token 呼叫管理 API。商品可新增、局部更新、刪除；刪除前只檢查是否出現在 pending 訂單。訂單頁可依狀態篩選並讀取收件資料、下單人與快照明細。管理 API 不提供訂單狀態修改。

## 第三方服務與外部設定

- `FRONTEND_URL` 只用來設定 `cors({ origin })`，預設 `http://localhost:3001`。沒有開啟 credentials；目前前端與 API 同源。
- Vue 3 和 Google Fonts 從 CDN 載入；商品圖片指向 Unsplash URL。外部網路失效時，互動或圖片可能無法載入。
- `src/services/ecpayAio.js` 使用 `ECPAY_MERCHANT_ID`、`ECPAY_HASH_KEY`、`ECPAY_HASH_IV`、`ECPAY_ENV` 建立 staging/production API URL；`BASE_URL` 及 `ECPAY_RETURN_URL` 設定導回與 AIO 必填 ReturnURL。AIO 限定 `ChoosePayment=Credit`，使付款方式符合本機 QueryTradeInfo 查詢確認流程。HashKey/HashIV 不回傳瀏覽器。
- 專案不接收或處理 Server Notify；本機 `ReturnURL` 無法供 ECPay 連線，交易狀態只由本機主動 QueryTradeInfo 驗證。ECPay 官方介接注意事項要求 ReturnURL 可由綠界連線，僅支援 HTTP/HTTPS 預設埠；本機網址可能使 AIO 付款建立失敗。
- `npm run openapi` 產生本機規格檔；並未部署 API 文件 UI。
