// 貼紙字模查詢：產生加密資料檔與網頁
//
// 用法：STICKER_PASSCODE='密碼' node sticker/tools/build.mjs <來源資料夾>
//   來源資料夾要有 index.html（主程式）、data.json（客戶資料）、img/（圖片）。
//   來源資料夾含有客戶資料，「不可以」放進這個公開的儲存庫；密碼也不可以寫進任何檔案。
//
// 產出：sticker/index.html（不含客戶資料）、sticker/data.enc（AES-256-GCM 加密）。
// 用同一個密碼更新時會沿用原本的 salt，已解鎖的手機不用重新輸入密碼。
import { readFileSync, writeFileSync, readdirSync, existsSync } from "node:fs";
import { webcrypto as crypto, createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ITER = 600000;
const out = join(dirname(fileURLToPath(import.meta.url)), "..");
const from = process.argv[2];
const pass = (process.env.STICKER_PASSCODE || "").toUpperCase().replace(/[^0-9A-Z]/g, "");
if (!from || pass.length < 12) {
  console.error("需要來源資料夾，以及至少 12 個英數字的 STICKER_PASSCODE");
  process.exit(1);
}

// ---- 打包：4 位元組標頭長度 + 標頭 JSON + 圖片 ----
const files = [];
const bodies = [];
let at = 0;
for (const name of readdirSync(join(from, "img")).sort()) {
  const body = readFileSync(join(from, "img", name));
  files.push(["img/" + name, at, body.length]);
  bodies.push(body);
  at += body.length;
}
const head = Buffer.from(JSON.stringify({
  data: JSON.parse(readFileSync(join(from, "data.json"), "utf8")),
  files,
  updated: new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Taipei" }),
}));
const len = Buffer.alloc(4);
len.writeUInt32BE(head.length);
const plain = Buffer.concat([len, head, ...bodies]);

// ---- 加密：salt(16) + iv(12) + 密文 ----
const enc = join(out, "data.enc");
const material = await crypto.subtle.importKey("raw", Buffer.from(pass), "PBKDF2", false, ["deriveKey"]);
const derive = (salt) => crypto.subtle.deriveKey(
  { name: "PBKDF2", hash: "SHA-256", salt, iterations: ITER },
  material, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
let salt = crypto.getRandomValues(new Uint8Array(16));
if (existsSync(enc)) {
  const old = readFileSync(enc);
  try {
    await crypto.subtle.decrypt({ name: "AES-GCM", iv: old.subarray(16, 28) }, await derive(old.subarray(0, 16)), old.subarray(28));
    salt = old.subarray(0, 16);
  } catch { console.log("密碼跟上次不同：所有手機都要重新輸入新密碼"); }
}
const iv = crypto.getRandomValues(new Uint8Array(12));
const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await derive(salt), plain);
const sealed = Buffer.concat([salt, iv, Buffer.from(cipher)]);
writeFileSync(enc, sealed);

// ---- 網頁：主程式 + 安裝到手機、密碼鎖 ----
let html = readFileSync(join(from, "index.html"), "utf8");
const swap = (a, b) => {
  if (html.split(a).length !== 2) throw new Error("主程式結構改變，找不到：" + a);
  html = html.replace(a, () => b);
};
html = html.replace(/<meta name="claude:search"[^>]*>\n?/, "");
swap("<title>貼紙字模查詢</title>", `<title>貼紙字模查詢</title>
<meta name="robots" content="noindex,nofollow">
<meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#151515" media="(prefers-color-scheme: dark)">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="貼紙字模">
<link rel="manifest" href="manifest.webmanifest">
<link rel="icon" href="icons/icon-192.png">
<link rel="apple-touch-icon" href="icons/apple-touch-icon.png">`);
swap('<dialog id="dlg"', '<link rel="stylesheet" href="pwa.css">\n<script src="pwa.js"></script>\n<dialog id="dlg"');
writeFileSync(join(out, "index.html"), html);

// ---- Service Worker 版本：檔案有變才換 ----
const ver = createHash("sha256");
for (const f of ["index.html", "pwa.js", "pwa.css"]) ver.update(readFileSync(join(out, f)));
const swPath = join(out, "sw.js");
writeFileSync(swPath, readFileSync(swPath, "utf8").replace(/var VERSION = "[^"]*"/, `var VERSION = "${ver.digest("hex").slice(0, 10)}"`));
console.log(`完成：${files.length} 張圖，data.enc ${(sealed.length / 1e6).toFixed(1)} MB`);
