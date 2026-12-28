# 花漾生活 — 專案文件與快速開始

## 項目介紹

花漾生活（Flower Life）是一個花卉電商示範網站。使用者可以瀏覽商品、以訪客身分將商品放進購物車、註冊或登入後建立訂單並查看訂單；管理員可以維護商品和檢視訂單。會員可前往 ECPay AIO 付款，並由本機伺服器呼叫 QueryTradeInfo 驗證付款結果。

前端不是獨立 SPA：Express 同時提供 EJS 頁面與 `/api` JSON API。每個頁面由 EJS layout 載入共用的瀏覽器端工具，再依頁面載入一支 Vue 3 CDN 程式。SQLite 資料庫在應用程式載入時初始化並補入預設管理員及示範商品。

## 技術棧

| 範圍 | 技術 | 專案中的用途 |
| --- | --- | --- |
| 執行環境 | Node.js | 執行 Express 伺服器和資料初始化程式。 |
| HTTP 與頁面 | Express 4、EJS 5 | JSON API、頁面路由、模板渲染與靜態檔案。 |
| 瀏覽器互動 | Vue 3 Global CDN、原生 JavaScript | 各頁的狀態、表單、API 呼叫與通知。Vue 不由 npm bundle；layout 從 unpkg 載入。 |
| 樣式 | Tailwind CSS 4、`@tailwindcss/cli` | 由 `public/css/input.css` 編譯至 `public/css/output.css`。 |
| 資料庫 | SQLite、`better-sqlite3` | 同步 SQL 查詢、foreign key、WAL；DB 檔案為根目錄 `database.sqlite`。 |
| 身分與密碼 | `jsonwebtoken`、`bcrypt` | HS256 JWT、bcrypt 密碼雜湊。 |
| 其他後端套件 | `uuid`、`cors`、`dotenv` | UUID 主鍵、CORS 設定、載入 `.env`。 |
| API 文件 | `swagger-jsdoc` | 讀取路由內的 OpenAPI 註解並產生規格 JSON。 |
| 測試 | Vitest 2、Supertest | 以 Express app 直接測 API，不需另啟 HTTP 伺服器。 |

Node 程式大多採 CommonJS；`vitest.config.js` 使用 ESM 匯入語法，屬測試工具設定。

## 快速開始

需要已安裝的 Node.js 與 npm。從專案根目錄執行：

PowerShell：

```powershell
Copy-Item .env.example .env
```

Bash：

```bash
cp .env.example .env
```

開啟 `.env`，將 `JWT_SECRET` 改成自己的隨機長字串。接著安裝相依套件並啟動：

```sh
npm install
npm start
```

`npm start` 會先將 Tailwind 輸出至 `public/css/output.css`，再執行 `server.js`。預設服務網址為 `http://localhost:3001`；若要更換埠，設定 `PORT`。成功啟動後可開啟首頁、登入頁或管理頁。

沒有覆寫管理員環境變數時，資料庫首次建立的預設管理員為 `admin@hexschool.com` / `12345678`。這是示範用預設值；正式或共用環境應在啟動前覆寫 `ADMIN_EMAIL` 和 `ADMIN_PASSWORD`。Seed 只在該 Email 尚不存在時新增使用者；若已存在，改環境變數不會更新既有帳號密碼或角色。

應用程式啟動時會在專案根目錄建立或開啟 `database.sqlite`。資料庫、WAL 與 SHM 檔案均被 Git 忽略；不要把含測試或本機資料的資料庫當成程式碼提交。

## 常用指令

| 指令 | 行為 | 注意事項 |
| --- | --- | --- |
| `npm start` | 執行 `npm run css:build`，再啟動 `node server.js`。 | `JWT_SECRET` 必須存在，否則程序以錯誤訊息結束。 |
| `npm run dev:server` | 直接啟動 `node server.js`。 | 不會編譯 CSS，適合 CSS 已準備好的伺服器端開發。 |
| `npm run dev:css` | Tailwind CLI 監看輸入檔並持續輸出 CSS。 | 通常與 `npm run dev:server` 分開開兩個終端機。 |
| `npm run css:build` | Tailwind 單次壓縮輸出。 | `output.css` 是產物，改樣式應編輯 `input.css` 或 EJS class。 |
| `npm test` | 執行 `vitest run`。 | 測試會新增並修改根目錄 SQLite 資料；詳見 [TESTING.md](./TESTING.md)。 |
| `npm run openapi` | 產生 `openapi.json`。 | 輸入來源是 `src/routes/*.js` 中的 JSDoc OpenAPI 註解；Express 未提供 Swagger UI 路由。 |

## 文件索引

| 文件 | 內容 |
| --- | --- |
| [ARCHITECTURE.md](./ARCHITECTURE.md) | 系統邊界、檔案用途、路由總覽、回應格式、JWT 與 schema、訂單和付款資料流。 |
| [DEVELOPMENT.md](./DEVELOPMENT.md) | 命名與模組規範、新增 API/middleware/DB 的程序、環境變數、JSDoc、計畫歸檔。 |
| [FEATURES.md](./FEATURES.md) | 各功能實際行為、參數、body、驗證、錯誤情境及完成狀態。 |
| [TESTING.md](./TESTING.md) | Vitest 設定、測試檔案、共享資料庫風險、輔助函式和測試範例。 |
| [CHANGELOG.md](./CHANGELOG.md) | 可追溯的專案變更紀錄。 |
| [plans/README.md](./plans/README.md) | 計畫文件格式和歸檔規則。 |
| [../AGENTS.md](../AGENTS.md) | AI 編碼代理與開發者快速索引、常用命令及不可破壞的整合規則。 |

## 目前範圍

付款使用 ECPay staging 設定範本；結帳只開放信用卡／分期，付款後由本機伺服器呼叫 QueryTradeInfo 驗證。AIO 仍要求 ReturnURL，且官方測試注意事項要求該網址可由綠界連線；本機網址無法接收通知，若綠界拒絕該網址，需提供可公開連線的 ReturnURL。結帳頁的運費仍只在瀏覽器顯示，後端訂單金額不含運費。詳細限制見 [FEATURES.md](./FEATURES.md) 和 [ARCHITECTURE.md](./ARCHITECTURE.md)。
