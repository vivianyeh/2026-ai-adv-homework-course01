# ECPay 本機查詢付款

## User Story

身為會員，我希望透過 ECPay AIO 付款，並由本機伺服器主動查詢驗證付款結果，以便專案不依賴 Server Notify。

## Spec

### 行為與邊界

- ECPay AIO 僅開放 `ChoosePayment=Credit`；伺服器只以經 CheckMacValue 驗證的 QueryTradeInfo 回應更新訂單狀態。
- 本機無法接收 Server Notify。官方 QueryTradeInfo 規格允許在未收到通知時查詢信用卡與 TWQR；ATM、CVS、BARCODE 及 BNPL 依賴通知，因此不提供。TWQR 雖可查詢，目前也未開放於結帳。
- AIO 必填 `ReturnURL` 使用本機設定網址，但不接收或處理其通知。`ClientBackURL` 返回訂單明細頁。
- 從綠界返回商店後等待 10 分鐘再首次查詢；每次查詢間隔 10 分鐘。ECPay 回 HTTP 403 時冷卻 30 分鐘。

### API / UI

- `POST /api/orders/:id/payment` 產生 AIO POST 表單，只能由本人對 pending 訂單呼叫，且每筆訂單只建立一次。
- `POST /api/orders/:id/payment-returned` 記錄首次由綠界返回商店的時間，不接收付款結果。
- `POST /api/orders/:id/verify-payment` 僅能查本人訂單；頁面提供手動查詢，不信任瀏覽器返回頁的付款結果。
- 移除可由會員直接設定付款成功／失敗的模擬端點。

### 資料與授權

- 使用訂單 UUID 前 20 個英數字元作 `MerchantTradeNo`，避免展示訂單號短隨機碼降低唯一性。
- `orders` 增加 `payment_started_at`、`payment_returned_at`、`payment_next_check_at` 和 `payment_type`；啟動時遷移既有資料表。
- 訂單 API 維持 Bearer JWT 與本人訂單限制；CheckMacValue、MerchantID、MerchantTradeNo 和金額須驗證。
- 金額沿用既有商品小計，不含 UI 運費；不新增退款或退庫存流程。

### 錯誤情境與驗收

- 查詢回應驗章失敗、交易／金額不符、連線錯誤時不更新狀態。
- `TradeStatus=1` 且付款方式可由 QueryTradeInfo 確認時更新 `paid`；`10200095` 更新 `failed`；`0` 維持 `pending`。
- 查詢間隔未到、ECPay 403、未付款、付款方式不支援、非本人及非 pending 訂單均提供明確回應。
- AIO 必填 `ReturnURL`，官方測試注意事項要求綠界可連線至該 URL；付款結果仍完全由本機 QueryTradeInfo 確認，不處理 Server Notify。

## Tasks

- [x] 新增 ECPay AIO 表單簽章與 QueryTradeInfo 驗章服務。
- [x] 新增本人訂單建付款、查詢付款 API，移除模擬付款 API。
- [x] 新增付款查詢欄位及既有 SQLite 欄位遷移。
- [x] 改造訂單明細頁付款與手動查詢流程。
- [x] 更新環境變數、功能、架構、開發及更新日誌文件。
- [x] 依 QueryTradeInfo 官方付款方式限制，將 AIO 從 `ALL` 限為信用卡。

## 規格來源

- QueryTradeInfo：<https://developers.ecpay.com.tw/2890.md>
- AIO 介接注意事項：<https://developers.ecpay.com.tw/2858.md>
