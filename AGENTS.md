# AGENTS.md

## 專案概述

花漾生活（Flower Life）是以 Node.js、Express、SQLite、EJS 與 Vue 3 CDN 製作的花卉電商示範網站。單一 Express 程序同時提供 JSON API、EJS 頁面與靜態資源；功能涵蓋會員註冊登入、商品瀏覽、訪客或會員購物車、會員訂單、ECPay AIO 付款與本機付款查詢，以及管理員商品和訂單檢視。

## 常用指令

| 指令 | 用途 |
| --- | --- |
| `npm start` | 先編譯 Tailwind CSS，再以 `node server.js` 啟動服務（預設埠 3001）。 |
| `npm run dev:server` | 直接啟動 Node 服務；不會重建 CSS。 |
| `npm run dev:css` | 監看 `public/css/input.css` 並重建 `public/css/output.css`。 |
| `npm run css:build` | 單次壓縮編譯 Tailwind CSS。 |
| `npm test` | 以 Vitest 執行 API 測試。測試會連到專案根目錄的 SQLite 檔案並寫入測試資料。 |
| `npm run openapi` | 依路由中的 OpenAPI 註解輸出 `openapi.json`。 |

初次啟動前，複製 `.env.example` 為 `.env`，設定 `JWT_SECRET`。詳細操作見 [docs/README.md](./docs/README.md) 與 [docs/DEVELOPMENT.md](./docs/DEVELOPMENT.md)。

## 關鍵規則

- 專案後端使用 CommonJS；Node 程式以 `require` / `module.exports` 載入。`vitest.config.js` 是 Vitest 使用的 ESM 設定檔，新增一般後端檔案時仍應沿用 CommonJS。
- API 成功與錯誤回應均應維持 `{ data, error, message }` 外層格式；新增端點時同步補上路由註解、錯誤案例與測試。
- 購物車支援 `Authorization: Bearer <JWT>` 與 `X-Session-Id` 雙模式。只有購物車路由使用這個機制；結帳建單、訂單及管理 API 仍要求 JWT，且訂單必須歸屬於登入使用者。
- 訂單建立的訂單、明細、庫存扣除與清空會員購物車須放在同一個 SQLite transaction。訂單總額目前是商品小計，不含 UI 顯示的運費；更動此契約時須同步調整 UI、API 與資料庫。
- 管理 API 必須同時套用 `authMiddleware` 與 `adminMiddleware`。頁面端的登入檢查只是導覽體驗，不能取代 API 授權。
- 功能開發使用 `docs/plans/` 記錄計畫；完成後移至 `docs/plans/archive/`，並更新 `docs/FEATURES.md` 和 `docs/CHANGELOG.md`。

## 詳細文件

- [./docs/README.md](./docs/README.md) — 項目介紹、快速開始、技術棧、常用指令與文件索引
- [./docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) — 架構、目錄、啟動流程、API、認證、資料庫與第三方整合
- [./docs/DEVELOPMENT.md](./docs/DEVELOPMENT.md) — 開發規範、命名、環境變數、JSDoc 與計畫歸檔
- [./docs/FEATURES.md](./docs/FEATURES.md) — 功能行為、端點契約、完成狀態與已知限制
- [./docs/TESTING.md](./docs/TESTING.md) — 測試檔案、執行順序、輔助函式與新增測試方法
- [./docs/CHANGELOG.md](./docs/CHANGELOG.md) — 更新日誌
- [./docs/plans/README.md](./docs/plans/README.md) — 開發計畫命名、結構與目錄規則
