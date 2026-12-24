// 上傳前檢查：node sticker/tests/check.mjs
// 確認公開的檔案沒有客戶資料、加密檔是加密的、離線清單的檔案都存在。
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => readFileSync(join(root, f));

// 1. 不可以出現未加密的資料檔或圖片資料夾
assert.ok(!existsSync(join(root, "data.json")), "不可以放未加密的 data.json");
assert.ok(!existsSync(join(root, "img")), "不可以放未加密的 img/");

// 2. 加密檔看起來要像亂數
const enc = read("data.enc");
const count = new Array(256).fill(0);
for (const b of enc) count[b]++;
const bits = -count.reduce((s, n) => s + (n ? (n / enc.length) * Math.log2(n / enc.length) : 0), 0);
assert.ok(bits > 7.99, "data.enc 沒有加密");
assert.ok(!enc.includes("customers") && !enc.includes("WEBP"), "data.enc 含有明文");

// 3. 其他檔案不可以有電話號碼
for (const f of readdirSync(root).filter((f) => /\.(html|js|css|webmanifest|md)$/.test(f))) {
  assert.ok(!/\b0\d{1,3}-\d{6,8}\b/.test(read(f).toString()), f + " 含有電話號碼");
}

// 4. 離線清單的檔案都存在，版本已由 build.mjs 更新
const sw = read("sw.js").toString();
for (const f of JSON.parse(sw.match(/var FILES = (\[[\s\S]*?\]);/)[1])) {
  assert.ok(existsSync(join(root, f)), "缺少檔案 " + f);
}
assert.ok(!sw.includes('VERSION = "dev"'), "請先執行 tools/build.mjs");
console.log("檢查通過");
