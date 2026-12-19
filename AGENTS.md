# 儲存庫說明

這個儲存庫目前只有「下一站」旅遊攻略 App，程式與文件都在 `國外旅遊攻略/`。開工前請先閱讀 `國外旅遊攻略/AGENTS.md`，依照裡面的規則工作（繁體中文、只用 publishable key、測試、Pull Request 流程）。

- 原本的報修登記系統與設備借用需求已於 2026-12 刪除。Supabase 專案裡仍保留舊的 `repair_requests` 資料表（App 沒有使用），要刪除請先問擁有者。
- 不要修改儲存庫名稱：GitHub Pages 網址會跟著改變。
- `.github/workflows/` 的排程服務「下一站」，修改時請保持只使用 publishable key，不要放任何 secret。
