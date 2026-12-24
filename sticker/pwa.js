// 貼紙字模查詢：密碼鎖、解密、安裝到手機
//
// 客戶資料與圖片都在 data.enc（AES-256-GCM）。密碼只用來在這支手機上算出金鑰，
// 不會送到任何地方；解鎖後只把「無法匯出的金鑰」存在這支手機，下次不用再輸入。
(function () {
  "use strict";
  var ITER = 600000;
  var DB = "sticker-key";

  // ---- 金鑰存在 IndexedDB ----
  function store(mode, act) {
    return new Promise(function (ok, no) {
      var open = indexedDB.open(DB, 1);
      open.onupgradeneeded = function () { open.result.createObjectStore("k"); };
      open.onerror = function () { no(open.error); };
      open.onsuccess = function () {
        var tx = open.result.transaction("k", mode);
        var req = act(tx.objectStore("k"));
        tx.oncomplete = function () { open.result.close(); ok(req.result); };
        tx.onerror = function () { no(tx.error); };
      };
    });
  }
  var loadKey = function () { return store("readonly", function (s) { return s.get("key"); }).catch(function () { return null; }); };
  var saveKey = function (k) { return store("readwrite", function (s) { return s.put(k, "key"); }).catch(function () {}); };
  var dropKey = function () { return store("readwrite", function (s) { return s.delete("key"); }).catch(function () {}); };

  function makeKey(pass, salt) {
    var raw = new TextEncoder().encode(pass.toUpperCase().replace(/[^0-9A-Z]/g, ""));
    return crypto.subtle.importKey("raw", raw, "PBKDF2", false, ["deriveKey"]).then(function (m) {
      return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: salt, iterations: ITER },
        m, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
    });
  }

  function open(buf, key) {
    return crypto.subtle.decrypt({ name: "AES-GCM", iv: buf.slice(16, 28) }, key, buf.slice(28)).then(function (plain) {
      var n = new DataView(plain).getUint32(0);
      var head = JSON.parse(new TextDecoder().decode(new Uint8Array(plain, 4, n)));
      window.IMG = {};
      head.files.forEach(function (f) {
        window.IMG[f[0]] = URL.createObjectURL(new Blob([new Uint8Array(plain, 4 + n + f[1], f[2])], { type: "image/webp" }));
      });
      return head;
    });
  }

  // ---- 密碼畫面 ----
  var lock = document.createElement("div");
  lock.className = "lock";
  lock.innerHTML = '<form><img src="icons/icon-192.png" alt=""><h2>貼紙字模查詢</h2>' +
    '<p id="lock-tip">讀取資料中…</p><input id="pass" hidden autocomplete="off" autocapitalize="characters" spellcheck="false" aria-label="App 密碼" placeholder="App 密碼">' +
    '<button class="main" hidden>解鎖</button><p class="err" role="alert"></p></form>';
  document.body.appendChild(lock);
  var form = lock.querySelector("form"), pass = lock.querySelector("input"), btn = lock.querySelector("button"),
    tip = lock.querySelector("#lock-tip"), err = lock.querySelector(".err");

  function ask(buf) {
    tip.textContent = "請輸入 App 密碼，這支手機只要輸入一次。";
    pass.hidden = btn.hidden = false;
    return new Promise(function (ok) {
      form.onsubmit = function (e) {
        e.preventDefault();
        if (!pass.value.trim()) { err.textContent = "請輸入密碼。"; return; }
        btn.disabled = true; btn.textContent = "解鎖中…"; err.textContent = "";
        makeKey(pass.value, buf.slice(0, 16)).then(function (key) {
          return open(buf, key).then(function (head) { pass.value = ""; return saveKey(key).then(function () { ok(head); }); });
        }).catch(function () { err.textContent = "密碼不對，請再試一次。"; pass.select(); })
          .then(function () { btn.disabled = false; btn.textContent = "解鎖"; });
      };
    });
  }

  // 主程式會呼叫 loadData() 取得資料
  window.loadData = function () {
    return fetch("data.enc").then(function (r) {
      if (!r.ok) throw new Error(r.status);
      return r.arrayBuffer();
    }).then(function (buf) {
      return loadKey().then(function (key) {
        return key ? open(buf, key).catch(function () { return ask(buf); }) : ask(buf);
      });
    }).then(function (head) {
      lock.remove();
      foot(head.updated);
      return head.data;
    }).catch(function (e) {
      tip.textContent = "資料讀取失敗，請確認網路後重新整理。";
      throw e;
    });
  };
  form.onsubmit = function (e) { e.preventDefault(); };

  function foot(day) {
    var f = document.createElement("footer");
    f.className = "pwa-foot";
    var t = document.createElement("span");
    t.textContent = "資料更新日期：" + day;
    var b = document.createElement("button");
    b.type = "button"; b.textContent = "鎖定這支手機";
    b.onclick = function () { dropKey().then(function () { location.reload(); }); };
    f.append(t, b);
    document.querySelector("main").after(f);
  }

  // ---- 安裝到手機 ----
  document.addEventListener("DOMContentLoaded", function () {
    var inst = document.getElementById("inst"), prompt = null;
    var standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
    var ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    if (standalone || !inst) return;
    inst.textContent = "下載 App"; inst.hidden = false;
    window.addEventListener("beforeinstallprompt", function (e) { e.preventDefault(); prompt = e; });
    window.addEventListener("appinstalled", function () { inst.hidden = true; });
    var how = document.createElement("dialog");
    how.id = "howto";
    how.innerHTML = "<h2>安裝到手機</h2><ol>" + (ios
      ? "<li>用 Safari 打開這個網頁</li><li>按「分享」按鈕</li><li>選「加入主畫面」，再按「新增」</li>"
      : "<li>用 Chrome 打開這個網頁</li><li>按右上角的「⋮」選單</li><li>選「安裝應用程式」或「加到主畫面」</li>") +
      '</ol><button class="main" type="button">知道了</button>';
    document.body.appendChild(how);
    how.querySelector("button").onclick = function () { how.close(); };
    inst.onclick = function () {
      if (prompt) { prompt.prompt(); prompt = null; } else how.showModal();
    };
  });

  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(function () {});
})();
