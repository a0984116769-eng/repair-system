// 貼紙字模查詢：Service Worker（可安裝到主畫面、離線也能查）
//
// - 網頁：先連網路取得最新版，連不上才用快取。
// - 其他檔案與 data.enc（加密資料）：先用快取，同時在背景更新，下次打開就是新的。
// VERSION 由 tools/build.mjs 自動更新，不用手動改。

var VERSION = "dc0c8339e8";
var CACHE = "sticker-" + VERSION;
var FILES = ["./", "pwa.js", "pwa.css", "data.enc", "manifest.webmanifest",
  "icons/icon-192.png", "icons/icon-512.png", "icons/icon-maskable-512.png", "icons/apple-touch-icon.png"];

self.addEventListener("install", function (event) {
  event.waitUntil(caches.open(CACHE).then(function (c) {
    return c.addAll(FILES.map(function (f) { return new Request(f, { cache: "no-cache" }); }));
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener("activate", function (event) {
  event.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.map(function (k) {
      if (k.indexOf("sticker-") === 0 && k !== CACHE) return caches.delete(k);
    }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener("fetch", function (event) {
  var req = event.request;
  if (req.method !== "GET" || req.url.indexOf(self.registration.scope) !== 0) return;
  event.respondWith(caches.open(CACHE).then(function (c) {
    var key = req.mode === "navigate" ? "./" : req;
    var net = fetch(req.mode === "navigate" ? req : new Request(req, { cache: "no-cache" })).then(function (res) {
      if (res.ok) c.put(key, res.clone());
      return res;
    });
    if (req.mode === "navigate") return net.catch(function () { return c.match("./"); });
    return c.match(key).then(function (hit) {
      if (hit) { event.waitUntil(net.catch(function () {})); return hit; }
      return net;
    });
  }));
});
