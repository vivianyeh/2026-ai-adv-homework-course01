# 測試指南

## 測試工具與執行方式

專案以 Vitest 2 執行測試、Supertest 發送 Express 請求。`npm test` 執行 `vitest run`，不會啟動 TCP server；測試直接 import `app.js`。全域 `describe/it/expect/beforeAll` 由 `vitest.config.js` 的 `globals: true` 提供。

```sh
npm test
```

Vitest 設定：

- `fileParallelism: false`：測試檔不平行，避免多個測試同時修改 SQLite 狀態。
- 指定檔案順序：`auth → products → cart → orders → adminProducts → adminOrders`。
- `hookTimeout: 10000`：測試 hooks 最多等 10 秒。
- 沒有設定獨立測試資料庫路徑，也沒有每個測試後清資料的 hook。

## 測試檔案與涵蓋範圍

| 檔案 | 主要涵蓋 | 目前共享/建立資料 |
| --- | --- | --- |
| `tests/setup.js` | 建立 app/Supertest request，匯出 `getAdminToken()` 和 `registerUser()`。 | 載入 `app.js`，因此初始化根目錄 DB/seed。 |
| `tests/auth.test.js` | 註冊成功、重複 Email、登入、錯誤密碼、有效/無效 profile token。 | 建立唯一 Email 會員；管理員帳密使用預設值。 |
| `tests/products.test.js` | 商品列表、分頁、詳情和不存在商品。 | 依賴 products seed 或 DB 中已有商品。 |
| `tests/cart.test.js` | 訪客 cart 讀取/新增/改量/刪除、會員 cart 新增、商品不存在。 | 使用唯一 session ID 和註冊會員；取商品列表第一筆。 |
| `tests/orders.test.js` | 建單、空購物車、無 token、本人列表/詳情、不存在訂單，以及未返回商店時仍可透過 ECPay 查詢驗證付款。 | 建立會員、cart 和 order；付款驗證案例 mock ECPay，但會將該測試訂單標記為 paid，資料留在 SQLite。 |
| `tests/ecpayAio.test.js` | AIO 付款表單簽章、訂單資料驗證、QueryTradeInfo 請求/回應驗證及錯誤處理。 | 使用測試設定並 mock HTTP，不建立 ECPay 交易或修改 SQLite。 |
| `tests/adminProducts.test.js` | 管理商品列表、新增、更新、刪除、非 admin/未登入拒絕。 | 使用預設管理員；新增測試商品後刪除。 |
| `tests/adminOrders.test.js` | 管理員建立測試訂單、訂單清單、狀態篩選、詳情、一般會員拒絕。 | 建立會員、cart 和 pending order；資料留在 SQLite。 |

Vitest 設定列出的執行順序，是刻意可預期的檔案順序；測試彼此仍可能依賴持久資料庫中的 seed 或前序資料。新增測試不應依賴不穩定的「第一筆資料是哪一個」以外結果，除非 seed 契約就是被測對象。

## 共用輔助函式

`tests/setup.js`：

### `getAdminToken()`

向 `POST /api/auth/login` 送出 `admin@hexschool.com` / `12345678`，回傳 `res.body.data.token`。helper 沒有檢查 status；若 `ADMIN_EMAIL`/`ADMIN_PASSWORD` 覆寫 seed 預設值，或既有資料庫中同帳號密碼不同，後續測試可能只收到 undefined token，應先確認測試環境的 seed 帳密。

### `registerUser(overrides = {})`

以 `POST /api/auth/register` 建立會員，預設 Email 帶 `Date.now()` 和隨機字串、密碼 `password123`、名稱「測試使用者」。可用 `overrides.email/password/name` 覆寫，回傳 `{ token, user }`。helper 同樣不主動 assert response status。

### 匯出項目

- `app`：`require('../app')` 建立的 Express instance。
- `request`：Supertest 模組。
- `getAdminToken`、`registerUser`：測試 helper。

## 執行依賴和資料生命週期

`app.js` 在 require 時同步載入 `src/database.js`，DB path 固定是專案根目錄 `database.sqlite`。測試新增帳號、訂單及明細會持久保留；個別測試檔內只有部分建立的商品會刪除，沒有統一 teardown/rollback。`fileParallelism: false` 正是因為多檔案共用這個資料庫。

`src/database.js` 的 `NODE_ENV === 'test'` 只會讓 seed admin bcrypt rounds 從 10 降為 1；它不會建立獨立 test DB 或清空現有資料。測試直接 import app，因此 `server.js` 的啟動檢查不會跑；但登入簽 JWT 仍需要 `JWT_SECRET` 可用。

執行測試可能在工作目錄建立/修改被忽略的 `database.sqlite`、`database.sqlite-wal`、`database.sqlite-shm`。測試完成後要檢查/保留本機資料時，不要將刪除 DB 當作通用清理步驟。若要真正隔離測試，需先新增可注入 DB path 或獨立測試 DB 設計。

## 新增測試步驟

1. 在既有功能測試檔補案例，或建立 `tests/<feature>.test.js`。
2. 若新增檔案，將它加入 `vitest.config.js` 的 `sequence.files`，並決定它對共享資料的依賴。
3. 使用 `request(app)` 測真實路由，驗證 HTTP status、envelope、資料欄位和副作用。需要會員/admin 時沿用 helper。
4. 為成功路徑至少測一例，並依功能測缺欄位、錯誤格式、權限不足、資源不存在/狀態不符等拒絕路徑。
5. 涉及資料一致性時，除回應外也透過 API 讀回 cart/product/order 狀態，確認庫存、所有權和交易副作用。
6. 使用唯一 Email、session ID 和可辨識資料，避免受先前本機測試資料影響。
7. 執行 `npm test` 後記錄實際結果；本文件只描述測試方式，不代替執行結果。

### Supertest API 測試範例

```js
const { app, request, registerUser } = require('./setup');

describe('feature API', () => {
  it('requires authentication', async () => {
    const res = await request(app).get('/api/orders');

    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({
      data: null,
      error: 'UNAUTHORIZED'
    });
  });

  it('returns the authenticated user resource', async () => {
    const { token } = await registerUser();
    const res = await request(app)
      .get('/api/orders')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ error: null });
    expect(Array.isArray(res.body.data.orders)).toBe(true);
  });
});
```

若案例會建立資料，優先用新會員和該會員自己的 cart/order 測試，不要依賴另一個測試產生的 ID。若 API 有非同步外部資源或加入清理機制，應在 `afterEach`/`afterAll` 顯式清理自己建立的資料；目前 SQLite 測試沒有這樣的通用 DB helper。

## 常見陷阱

- **管理員帳密假設**：測試 helper 和 `auth.test.js` 寫死預設 seed 帳密，覆寫 `.env` 中管理員值可能使測試失敗。
- **本機資料會污染測試**：DB 持久存在、唯一 Email 資料持續累積；重複 Email 測試使用同一個測試內註冊地址，但每輪使用時間值。
- **Seed 非重設工具**：有任何商品時都不補 seed；既有資料庫可能沒有預期商品或庫存。admin seed 只檢查 Email，不更新角色/密碼。
- **訂單會扣庫存**：訂單測試使商品 stock 減少，且付款 fail 也不會補回。長期重複執行會改變資料狀態。
- **測試檔案必須序列化**：平行跑測試可能同時修改同一個 SQLite DB；不要開啟 file parallelism 除非測試資料庫隔離已實作。
- **Email/ID 欄位格式**：註冊和訂單 Email 驗證是簡單 regex，沒有更完整的 RFC 驗證；測試避免依賴不支援格式。
- **`parseInt` 行為**：購物車數量和 page/limit 使用 parseInt；想測嚴格 JSON integer 驗證時要注意程式未必拒絕 `"2abc"` 這類字串。
- **401 的瀏覽器副作用**：`apiFetch` 在瀏覽器收到 401 會清 localStorage 並導頁；Supertest 測試只會觀察 API response，不涵蓋 DOM/localStorage。
- **transaction 測試**：建單以 `db.transaction()` 保護多筆寫入；若測回滾需製造交易內錯誤並確認所有副作用都回復，單看 4xx 前置驗證不足以證明 rollback。
- **頁面 auth 不是 server guard**：頁面 GET 本身公開；測 admin 權限應呼叫 `/api/admin/...`。

## 目前測試涵蓋限制

現有測試主要覆蓋 API happy path、主要驗證失敗、缺少認證與一般會員禁止管理權限。ECPay 服務與訂單付款狀態測試會 mock HTTP，因此不涵蓋真實 ECPay 沙箱或瀏覽器 E2E。其他未涵蓋項目包括專屬 UI/E2E、真實瀏覽器、併發庫存競爭、schema migration、CORS 行為、所有 error handler 分支或完整頁面渲染測試。
