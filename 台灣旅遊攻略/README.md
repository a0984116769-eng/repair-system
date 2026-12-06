# 下一站・台灣（台灣旅遊攻略）

App 名稱：「下一站・台灣」，標語：「台灣那麼美，下一站由你決定。」私人使用。

以「下一站（國外旅遊攻略）」為範本做的台灣國內版。選縣市（與地區）、天數、預算，請 AI 整理一份台灣旅遊攻略。不需要登入，所有攻略公開。需求見 [需求筆記.txt](需求筆記.txt)，專案規則見 [AGENTS.md](AGENTS.md)。

## 和國外版的差別

| 國外版 | 台灣版 |
| --- | --- |
| 國家／城市 | 縣市（全台 22 個，分北、中、南、東、離島）／地區（鄉鎮、景區） |
| 只填國家時推薦 5 個城市 | 只填縣市時推薦 5 個地區 |
| 簽證與入境須知 | 交通與預約須知（高鐵台鐵訂票、景點預約、入山入園申請、連假人潮） |
| 交通方式（機場到市區） | 怎麼到這裡（從台北、台中、高雄出發）＋ 當地交通 |
| 預算快選 1,500／3,000／5,000／8,000 | 1,000／2,000／3,500／6,000（每人每天，不含往返交通） |
| 旅行翻譯、常用句子、語音輸入 | 拿掉 |
| 伴手禮附「能不能帶回台灣」 | 拿掉檢疫提醒，類型改成糕餅點心、農特產、茶與飲品、工藝品、文創 |
| 官方查證網站：領事事務局、疾管署 | 觀光署、中央氣象署、台灣高鐵、臺鐵 |

資料與國外版分開：使用同一個 Supabase 專案與 Gemini 金鑰，但資料表是 `tw_guides`、`tw_comments`、`tw_reports`，函式是 `generate-tw-guide`。收藏與安裝提示存在瀏覽器的 `tw-` 開頭欄位，離線快取也用 `tw-` 開頭，和國外版互不影響。

## 檔案

| 檔案 | 用途 |
| --- | --- |
| `index.html`、`style.css`、`app.js` | 網頁（純 HTML／CSS／JavaScript） |
| `config.js` | Supabase 網址與 publishable key（與國外版相同） |
| `manifest.webmanifest`、`sw.js`、`icons/` | PWA：安裝到主畫面、離線開啟。修改網頁檔案後，請把 `sw.js` 的 `VERSION` 加 1 |
| `supabase/schema.sql` | 資料表 `tw_guides`、`tw_comments`、`tw_reports` 與存取規則 |
| `supabase/functions/generate-tw-guide/index.ts` | 伺服器端函式：產生攻略、推薦地區 |
| `places.js` | 縣市、地區下拉選單資料 |
| `images/hero/` | 首頁輪播的台灣風景照片（維基共享資源，來源見頁尾） |
| `vendor/qrcode-generator-1.4.4.js` | 產生「分享／轉移收藏」QR Code 的程式庫（MIT 授權） |
| `tests/` | 自動測試 |

## 第一次設定（在 Supabase 後台操作）

國外版已經設定好的 `GEMINI_API_KEY`、`TAVILY_API_KEY` 兩個 Secrets 會共用，不用重設。

1. **建立資料表：** 到 SQL Editor，貼上 `supabase/schema.sql` 的內容並執行（只會新增 `tw_` 開頭的資料表）。
2. **建立函式：** 到 Edge Functions 新增函式，名稱填 `generate-tw-guide`，貼上 `supabase/functions/generate-tw-guide/index.ts` 的內容並部署。
3. **關閉 JWT 驗證：** 在 `generate-tw-guide` 的設定中關閉「Verify JWT / Enforce JWT verification」。

## 網址

https://a0984116769-eng.github.io/repair-system/%E5%8F%B0%E7%81%A3%E6%97%85%E9%81%8A%E6%94%BB%E7%95%A5/

## 安裝到手機（PWA）

- **Android（Chrome）：** 打開網址後，點頁面上的「安裝」，或瀏覽器選單的「安裝應用程式」。
- **iPhone（Safari）：** 點下方的「分享」按鈕，再選「加入主畫面」。

## 排程

儲存庫根目錄的 Supabase 自動喚醒排程讀的是國外版資料表，但台灣版在同一個專案裡，所以一樣保持活躍。
「AI 健康檢查」與「攻略自動更新」目前只處理國外版；台灣版的函式一樣支援 `{ "regenerate_id": "<攻略編號>" }`（30 天內只能更新一次），需要時再加進排程。

## 本機預覽

```bash
python3 -m http.server 8000
```

在儲存庫根目錄執行後，打開 http://localhost:8000/台灣旅遊攻略/ 。

## 測試

測試不會連到真正的 Supabase，也不會呼叫 AI 或寫入資料。第一次執行：

```bash
cd 台灣旅遊攻略/tests
```

```bash
npm install
```

```bash
npx playwright install chromium
```

之後每次修改完，在 `台灣旅遊攻略/tests` 執行：

```bash
npm test
```

| 測試檔 | 內容 |
| --- | --- |
| `e2e.test.js` | 完整流程：推薦地區、產生攻略、地圖、收藏、留言、回報、安裝設定、離線開啟 |
| `dropdowns.test.js` | 縣市、地區下拉選單與預算快選 |
| `features.test.js` | 等待進度、分享／轉移收藏 |
| `souvenirs.test.js` | 攻略頁的必買伴手禮卡片 |
| `download-app.test.js` | 下載 App 按鈕與各平台的安裝說明 |
| `function-guide.test.mjs` | 伺服器函式：攻略、推薦地區、座標範圍、店名檢查、自動更新 |

截圖會存到 `tests/output/`（不放進 Git）。
