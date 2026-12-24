# 儲存庫說明

這個儲存庫有兩個 App：「下一站」旅遊攻略（`國外旅遊攻略/`）與「貼紙字模查詢」（`sticker/`，說明見 `sticker/README.md`；客戶資料必須加密，未加密的資料和 App 密碼不可以提交）。修改「下一站」前請先閱讀 `國外旅遊攻略/AGENTS.md`，依照裡面的規則工作（繁體中文、只用 publishable key、測試、Pull Request 流程）。

- 原本的報修登記系統與設備借用需求已於 2026-12 刪除，Supabase 的 `repair_requests` 資料表也已刪除。Supabase 專案裡只剩「下一站」的 `travel_guides`、`travel_comments`、`travel_reports` 與 `keepalive`。
- 不要修改儲存庫名稱：GitHub Pages 網址會跟著改變。
- `.github/workflows/` 的排程服務「下一站」，修改時請保持只使用 publishable key，不要放任何 secret。
