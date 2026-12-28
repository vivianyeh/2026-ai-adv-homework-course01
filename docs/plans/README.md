# 開發計畫

本目錄存放尚在規劃或進行中的功能計畫；已完成計畫移至 `archive/`，保留完成時的原始規格和工作紀錄。

## 命名與結構

- 檔名格式：`YYYY-MM-DD-<feature-name>.md`。
- `<feature-name>` 使用簡短 kebab-case 名稱，例如 `guest-cart-merge`。
- 計畫內容依序包含 `User Story`、`Spec`、`Tasks`。
- User Story 描述角色、目標和價值；Spec 記錄 API、資料模型、權限、錯誤處理、相容性及驗收條件；Tasks 拆成可逐項完成的工作。

建議格式：

```markdown
# <功能名稱>

## User Story
身為……，我希望……，以便……。

## Spec
### 行為與邊界
### API / UI
### 資料與授權
### 錯誤情境
### 驗收條件

## Tasks
- [ ] ...
- [ ] ...
```

## 完成與歸檔

1. 實作和驗收條件完成後，將計畫檔移至 `docs/plans/archive/`。
2. 更新 `docs/FEATURES.md` 中的功能行為與狀態。
3. 在 `docs/CHANGELOG.md` 加入對應變更紀錄。
4. 若新增跨模組架構決策，更新 `docs/ARCHITECTURE.md` 或 `docs/DEVELOPMENT.md`。

根目錄目前只保留進行中的計畫；`archive/` 保留已完成計畫供後續追溯。
