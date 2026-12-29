# 功能清單與實作狀態

本文以原始碼行為為準。狀態「已實作」表示目前程式有對應頁面/API；不代表已具備正式營運需要的外部服務、資料遷移或額外安全機制。

## 狀態摘要

| 功能區塊 | 狀態 | 實作範圍 |
| --- | --- | --- |
| 註冊、登入、個人資料 | 已實作 | bcrypt、7 天 JWT、會員資料端點。 |
| 商品瀏覽 | 已實作 | 公開商品分頁與詳情。 |
| 訪客/會員購物車 | 已實作 | 兩種 owner、合併同商品數量、庫存檢查。沒有登入合併。 |
| 建立/查看訂單 | 已實作 | 僅會員建單，交易式扣庫存、清空會員 cart、訂單快照。 |
| 付款 | 已串接 ECPay AIO | 會員前往綠界付款；付款狀態由本機伺服器呼叫 QueryTradeInfo 驗證後更新，無須依賴瀏覽器返回。 |
| ECPay | 本機查詢流程已實作 | staging/production 設定、AIO CheckMacValue 與 QueryTradeInfo 回應驗章；付款建立或返回後等待 10 分鐘即可查詢。 |
| 管理商品 | 已實作 | 管理員 CRUD；刪除有 pending 訂單檢查。 |
| 管理訂單 | 已實作 | 分頁、狀態篩選、詳情檢視；沒有管理端狀態更新。 |
| EJS 頁面 | 已實作 | 前台及管理區；頁面訪問本身不受伺服器端登入保護。 |
| 運費 | 僅 UI 顯示 | 購物車/結帳顯示滿 500 免運、否則 150；建單 API 不把運費加入總額。 |

## 共通 API 契約

成功回應通常是 `{ "data": ..., "error": null, "message": "..." }`；業務錯誤通常為 `{ "data": null, "error": "ERROR_CODE", "message": "..." }`。列表的 `data` 內有資源陣列和 pagination。未處理例外由全域 handler 包裝為 `INTERNAL_ERROR`；API 未知路徑為 404。

授權錯誤通常是 401 `UNAUTHORIZED`（缺 token、token 無效/過期或使用者不存在）或 403 `FORBIDDEN`（有效使用者不是 admin）。瀏覽器 `apiFetch` 收到 401 會清除 localStorage 中的 token/user 並導向 `/login`。

## 身分驗證與會員

| 方法與路徑 | 認證 | Body / 回應 |
| --- | --- | --- |
| `POST /api/auth/register` | 無 | 必填 `email`, `password`, `name`；成功 201，回 `data.user` 與 `data.token`。 |
| `POST /api/auth/login` | 無 | 必填 `email`, `password`；成功 200，回 `data.user` 與 `data.token`。 |
| `GET /api/auth/profile` | Bearer JWT | 回登入者 `id/email/name/role/created_at`。 |

註冊檢查 email 基本 regex、密碼至少 6 字元、Email 是否已存在。密碼 bcrypt 10 rounds；重複 Email 回 409 `CONFLICT`，欄位缺漏或格式不符回 400 `VALIDATION_ERROR`。Email 以原樣字串查找，沒有大小寫轉換或正規化。登入缺欄位回 400；不存在的帳號與錯誤密碼都回 401 `UNAUTHORIZED` 和相同訊息，避免洩露哪個欄位正確。註冊和登入簽發 HS256 JWT，有效期 7 天，payload 包含 `userId/email/role`。

Profile 由 middleware 驗證 JWT 後，再讀使用者公開欄位；找不到時回 404。一般新會員固定取得 `user` role，不能透過註冊 body 設成管理員。

## 商品瀏覽

| 方法與路徑 | 認證 | 查詢參數 |
| --- | --- | --- |
| `GET /api/products` | 無 | `page` 預設 1；`limit` 預設 10，最大 100、最小 1。回商品陣列和分頁欄位。 |
| `GET /api/products/:id` | 無 | path `id` 必填；回完整商品列，找不到為 404 `NOT_FOUND`。 |

列表依 `created_at DESC` 排序。`page`、`limit` 透過 `parseInt` 讀取，頁碼至少為 1；無效/零值會套用預設值。回傳商品含 `id/name/description/price/stock/image_url/created_at/updated_at`。目前沒有搜尋、分類、排序參數或只回傳上架商品的機制。

首頁載入每頁 9 筆、顯示分頁；商品詳情以 server-rendered `data-product-id` 呼叫詳情 API。前端數量選擇上限為畫面取得的現有庫存，但伺服器仍會再次驗證。

## 購物車

購物車 API 共用雙模式認證：Bearer JWT 有效則以 `user_id` 作 owner；沒有 Bearer 時以 `X-Session-Id` 作 `session_id` owner。若 Bearer 存在但無效，API 直接 401，不會降級到 header 中的 session ID。兩種憑證皆缺時 401。`X-Session-Id` 是客戶端自行產生的 UUID，伺服器沒有 session 建立/過期機制。

| 方法與路徑 | Body | 行為與主要錯誤 |
| --- | --- | --- |
| `GET /api/cart` | 無 | 回 `{ items, total }`；每個 item 含 `product_id/quantity/product{name,price,stock,image_url}`。total 是目前商品單價乘數量之和。 |
| `POST /api/cart` | 必填 `productId`；`quantity` 選填，預設 1 | 數量以 `parseInt` 解析且需至少 1。商品不存在 404 `NOT_FOUND`；超過庫存 400 `STOCK_INSUFFICIENT`；成功 200。 |
| `PATCH /api/cart/:itemId` | 必填 `quantity`，正整數 | 僅能修改目前 owner 的項目；不存在/非本人項目 404 `NOT_FOUND`；超過庫存 400 `STOCK_INSUFFICIENT`。 |
| `DELETE /api/cart/:itemId` | 無 | 僅能刪目前 owner 項目；不存在/非本人項目 404；成功回 `data: null`。 |

新增時若 owner 的 cart 已有相同 `product_id`，新數量會累加而非另插一列；累加後大於商品庫存便拒絕。此檢查只參考現有商品庫存，購物車不保留庫存。下單前會再次檢查。資料庫沒有 owner/product 唯一索引，因此一致性由這段應用程式查詢控制。

登入不會將訪客 cart 移轉或合併至會員 cart。前台 badge 初次載入顯示購物車列數，加入商品後則直接加 1；它不是可靠的總件數指示。

## 訂單與結帳

訂單端點全部要求 Bearer JWT。只讀/更新本人訂單，管理員也需以一般會員身分擁有該訂單才能透過會員路由存取。

| 方法與路徑 | Body/參數 | 行為 |
| --- | --- | --- |
| `POST /api/orders` | 必填 `recipientName`, `recipientEmail`, `recipientAddress` | 由登入會員 cart 建單。成功 201，回訂單 ID、訂單號、小計、pending 狀態、明細快照和時間。 |
| `GET /api/orders` | 無 | 只列登入會員訂單，依建立時間新到舊。無分頁參數。 |
| `GET /api/orders/:id` | path `id` | 只允許該會員本人訂單；回訂單和全部 item。不存在與非本人皆 404 `NOT_FOUND`。 |
| `POST /api/orders/:id/payment` | 無 | 僅本人 pending 訂單可建立 AIO 付款表單；每筆訂單僅建立一次。 |
| `POST /api/orders/:id/payment-returned` | 無 | 記錄會員首次從綠界返回商店的時間；返回後 10 分鐘才能查詢，但返回不是查詢必要條件。 |
| `POST /api/orders/:id/verify-payment` | 無 | 僅本人訂單可查詢；付款建立或返回 10 分鐘後，伺服器呼叫 QueryTradeInfo 並驗證 CheckMacValue、商店、交易編號與金額。 |

建單時收件三欄不得為空，Email 需通過基本 regex。購物車為空回 400 `CART_EMPTY`；任何一項現有數量超過庫存回 400 `STOCK_INSUFFICIENT`，訊息包含商品名稱。金額由 DB 當下的 `product_price * quantity` 加總，避免信任瀏覽器傳價。

訂單資料、每項商品名稱/單價快照、庫存扣減、清空該會員購物車在同一個 `better-sqlite3` transaction 內。由於建單檢查庫存與 transaction 的更新之間沒有 conditional stock update/recheck 的併發保護，在高併發環境擴充時應考慮將檢查也納入 transaction，或用條件式更新並檢查 affected row。

訂單編號格式為 `ORD-` + UTC 日期 `YYYYMMDD` + UUID 前五碼大寫。送往 ECPay 的 `MerchantTradeNo` 取自訂單 UUID 前 20 個英數字元，符合綠界長度限制且不依賴展示編號。訂單狀態初值 `pending`。經查詢驗證的 `TradeStatus=1` 只會在付款方式受本機查詢確認時轉成 `paid`；`TradeStatus=10200095` 轉成 `failed`。失敗付款無法重試，付款失敗也不會退還已扣庫存。

### 運費與總額的實作落差

`views/pages/cart.ejs` 和 `checkout.ejs` 顯示滿 NT$500 免運、未達門檻加 NT$150；但 UI 傳給 `POST /api/orders` 的 body 只有收件資料，`orderRoutes.js` 只算商品 subtotal，資料庫沒有 shipping 欄位。訂單 API 的 `total_amount` 因此不等於結帳畫面未達門檻時顯示的含運總額。任何修正須同步定義 API、資料庫、訂單明細、前後台呈現與既有測試。

## 付款與第三方金流

| 項目 | 狀態 |
| --- | --- |
| 訂單狀態 `pending/paid/failed` | 已實作；付款狀態依 QueryTradeInfo 驗證結果更新。 |
| ECPay AIO 建立付款表單 | 已實作；使用 SHA256 CheckMacValue，僅開放信用卡，避免提供需依賴 Server Notify 的付款方式。 |
| QueryTradeInfo | 已實作；回應簽章、MerchantID、MerchantTradeNo 與金額均需驗證。 |
| ECPay Server Notify | 不處理；AIO 必填 `ReturnURL` 指向本機設定網址，但本機無法接收綠界伺服器通知。 |
| 本機可確認的付款方式 | AIO 僅開放信用卡；QueryTradeInfo 回報信用卡／分期且交易狀態成功時，經驗證後更新為已付款。 |
| 本機不可確認的付款方式 | ATM、超商、條碼、BNPL 等需依賴 Server Notify 的付款方式不開放。官方規格亦支援未收到通知時查詢 TWQR，但目前結帳不提供 TWQR。 |
| 查詢頻率 | 付款建立後即可開始 10 分鐘等待；若先返回商店，則從返回時間起等待 10 分鐘。每次查詢後至少間隔 10 分鐘；綠界回 HTTP 403 時等待 30 分鐘。 |
| 付款失敗退庫存/取消訂單流程 | 未實作。 |

綠界返回商店頁不包含付款結果；會員須在訂單頁手動查詢。返回商店只延後首次查詢時間，不代表付款完成；若瀏覽器未返回，會員仍可在付款建立 10 分鐘後查詢。AIO 必填 `ReturnURL`，官方測試注意事項要求該網址可由綠界連線。本機網址無法接收通知；若綠界拒絕無法連線的 `ReturnURL`，即使付款狀態改由 QueryTradeInfo 驗證，建立付款仍需可公開連線的網址。

## 管理員功能

管理 API router 先跑 JWT 驗證，再檢查 token 的 `role === 'admin'`。訪客或無效 token 401，非 admin 403。後台頁本身只在瀏覽器執行 `Auth.requireAdmin()`；必須維持 API 層驗權。

### 商品管理

- `GET /api/admin/products`：`page=1`、`limit=10` 預設，limit 限制在 1–100，`created_at DESC`；回 products 和 pagination。
- `POST /api/admin/products`：必填 `name`、`price`（整數且 > 0）、`stock`（整數且 >= 0）；選填 `description`、`image_url`，空值以 null 存。成功 201。
- `PUT /api/admin/products/:id`：對既有商品局部更新；欄位省略就沿用舊值。name 若提供不能只有空白，price/stock 若提供需符合整數範圍。不存在 404。`description` / `image_url` 提供空字串會存為空字串，不會轉回 null。
- `DELETE /api/admin/products/:id`：不存在 404；如出現在任一 pending 訂單明細，回 409 `CONFLICT`。其他狀態可刪除，明細的商品名稱與單價快照仍存在。若 cart item 外鍵仍參照該商品，SQLite foreign key 可能拒絕刪除並由全域 handler 回 500。

### 訂單管理

- `GET /api/admin/orders`：`page=1`、`limit=10` 預設，limit 限制 1–100；可選 `status=pending|paid|failed`。未知 status 不會回錯誤，而是忽略篩選。排序 `created_at DESC`。
- `GET /api/admin/orders/:id`：回訂單、所有 item 快照和下單會員的 `name/email`；找不到為 404。
- 沒有訂單狀態更新、退款、匯出或管理員刪除端點。

## 錯誤情境索引

| Error 值 | 常見 HTTP | 條件 |
| --- | --- | --- |
| `VALIDATION_ERROR` | 400 | 必填欄位缺少、Email/數量/價格/庫存/action 格式不合。 |
| `UNAUTHORIZED` | 401 | 未登入、JWT 無效/過期、使用者不存在。 |
| `FORBIDDEN` | 403 | JWT 使用者不是 admin。 |
| `NOT_FOUND` | 404 | 商品、cart item、訂單、路由不存在。 |
| `CONFLICT` | 409 | 重複註冊 Email；或商品仍在 pending 訂單。 |
| `STOCK_INSUFFICIENT` | 400 | 加購/改購物車數量或建立訂單時庫存不足。 |
| `CART_EMPTY` | 400 | 以空會員購物車建單。 |
| `INVALID_STATUS` | 400 | 只允許 pending 訂單付款。 |
| `PAYMENT_ALREADY_STARTED` | 409 | 此訂單已建立付款表單，不可重複建立交易。 |
| `PAYMENT_NOT_STARTED` | 400 | 尚未建立 ECPay 付款表單就要求查詢。 |
| `PAYMENT_CHECK_TOO_SOON` | 429 | 尚未到達下一次允許查詢時間；回應含 `retryAfterSeconds`。 |
| `ECPAY_RATE_LIMITED` | 429 | ECPay 回 HTTP 403，需等待 30 分鐘再查詢。 |
| `ECPAY_NOT_CONFIGURED` | 503 | 缺少 ECPay MerchantID、HashKey 或 HashIV。 |
| `ECPAY_*` | 502/503 | ECPay 無法連線、回應驗證失敗或環境設定無效；不會更新訂單為已付款。 |
| `INTERNAL_ERROR` | 依例外狀態，通常 500 | 全域未處理例外；錯誤碼通用，詳細內部錯誤只記錄在 server console。 |

## 已知範圍與後續整合考量

- DB schema 沒有 migration/version 機制；修改欄位需安排既有 `database.sqlite` 的更新策略。
- 訪客 session ID 未簽名、未過期、未綁定裝置，且沒有購物車合併。
- JWT role claim 有效期間不會重新查 DB role。
- 下單已扣庫存，付款失敗未補貨。
- 前端運費與 API 金額不同。
- CORS 允許單一設定 origin，沒有 credentials；預設 origin 是同一站點的 localhost 3001。
- 頁面用 CDN Vue/字體和外部 Unsplash 圖片。
- 訂單狀態仍須會員在訂單頁手動查詢；系統不會在付款完成後自動輪詢或接收 Server Notify。
