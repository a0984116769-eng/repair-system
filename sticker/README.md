# 貼紙字模查詢

查客戶貼紙樣式、貼紙位置與字模資料的網頁 App（PWA），可以裝到手機主畫面，離線也能查。只能查詢，不能修改。

App 網址：https://a0984116769-eng.github.io/repair-system/sticker/

## 資料保護

- 這個儲存庫是公開的，所以客戶資料、圖片、照片全部加密後放在 `data.enc`（AES-256-GCM，金鑰由 App 密碼以 PBKDF2 算出）。
- 不可以把未加密的 `data.json`、`img/` 或 App 密碼放進儲存庫、提交訊息或 Pull Request。
- 有人離職或密碼外流時，用新密碼重新產生 `data.enc`。注意：舊的加密檔仍留在 Git 歷史裡，用舊密碼還是打得開。

## 檔案

| 檔案 | 內容 |
| --- | --- |
| `index.html` | 主程式，由 `tools/build.mjs` 產生，不要直接改 |
| `pwa.js`、`pwa.css` | 密碼鎖、解密、安裝說明 |
| `sw.js`、`manifest.webmanifest`、`icons/` | 安裝到主畫面與離線使用 |
| `data.enc` | 加密的客戶資料與圖片 |

## 更新資料

```bash
STICKER_PASSCODE='App 密碼' node sticker/tools/build.mjs <來源資料夾>
node sticker/tests/check.mjs
```

來源資料夾（`index.html`、`data.json`、`img/`）不在這個儲存庫。用同一個密碼更新，已解鎖的手機不用重新輸入。
