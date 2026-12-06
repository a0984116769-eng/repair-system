const { chromium, devices } = require('playwright');
const h = require('./helpers');
const fs = require('fs');
const S = h.OUT;
const GUIDE = h.IDS.HUALIEN;
const ok = h.ok;
const suggestBody = h.suggestBody();


(async () => {
  const b = await chromium.launch();
  const base = h.base();

  // ---------- 主要流程 ----------
  const ctx = await b.newContext({ ...devices['iPhone 13'], serviceWorkers: 'block' });
  await h.routeExternal(ctx);
  // AI 呼叫：回傳假的推薦結果；選了地區就回傳花蓮攻略
  const fnCalls = [];
  await ctx.route('**/functions/v1/generate-tw-guide', (r) => {
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, body: 'ok' });
    const body = JSON.parse(r.request().postData());
    fnCalls.push(body);
    return r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' },
      body: body.area ? JSON.stringify({ id: GUIDE }) : suggestBody });
  });
  // 留言、回報：攔截送出，不寫入資料庫
  const writes = [];
  await ctx.route(/\/rest\/v1\/tw_(comments|reports)/, (r) => {
    if (r.request().method() === 'POST') {
      writes.push(r.request().url().includes('comments') ? 'comment' : 'report');
      return r.fulfill({ status: 201, headers: { 'access-control-allow-origin': '*' }, body: '' });
    }
    return r.fallback();
  });
  const pg = await ctx.newPage();
  const errs = [];
  pg.on('pageerror', (e) => errs.push(e.message));
  await pg.goto(base);
  await pg.evaluate(() => { try { localStorage.setItem('tw-guide-install-dismissed', '1'); } catch (e) { /* */ } });
  await pg.reload();
  await pg.waitForSelector('#guide-list li');

  ok((await pg.title()) === '下一站・台灣｜台灣旅遊攻略', '分頁標題：' + (await pg.title()));
  ok((await pg.textContent('.brand span')) === '下一站・台灣', 'App 名稱：下一站・台灣');
  ok((await pg.textContent('.slogan')).includes('台灣那麼美，下一站由你決定'), '標語');
  const brandOk = await pg.evaluate(() => { const i = document.querySelector('.brand img'); return i.complete && i.naturalWidth === 192; });
  ok(brandOk, '頁首的新圖示載入');
  ok((await pg.$$('.hero-slides .slide')).length === 6, '首頁 6 張輪播照片');
  ok(await pg.$$eval('.hero-slides .slide', (l) => l.every((i) => i.dataset.artist && i.dataset.license && i.dataset.source.startsWith('https://commons.wikimedia.org/'))), '每張照片都有作者、授權、來源');
  ok(!(await pg.$('#tr-fab')) && !(await pg.$('#tr-open-hero')) && !(await pg.$('#tr-sheet')), '台灣版沒有翻譯功能');
  ok((await pg.$$eval('#budget-picks button', (l) => l.map((x) => x.dataset.budget).join(','))) === '1000,2000,3500,6000', '預算快選：1,000／2,000／3,500／6,000');
  await pg.screenshot({ path: S + '/t-home.png' });

  // 只填縣市 → 推薦地區
  await pg.selectOption('#g-country-select', '花蓮縣');
  await pg.selectOption('#g-city-select', '');
  await pg.fill('#g-days', '2');
  await pg.fill('#g-budget', '2000');
  await pg.click('#gen-btn');
  await pg.waitForSelector('#suggest-card:not([hidden])');
  const cities = await pg.$$eval('.suggest-city', (l) => l.map((x) => x.textContent));
  ok(cities.length === 5, '推薦 5 個地區：' + cities.join('、'));
  ok(JSON.stringify(fnCalls[0]) === JSON.stringify({ county: '花蓮縣', area: '', days: 2, budget: 2000 }), '只填縣市時送出的資料正確');

  // 選太魯閣 → 完整攻略
  const idx = cities.indexOf('太魯閣');
  await pg.click(`.suggest:nth-child(${idx + 1}) .suggest-btn`);
  await pg.waitForFunction(() => location.hash.startsWith('#/guide/'), null, { timeout: 15000 });
  ok(fnCalls[1] && fnCalls[1].county === '花蓮縣' && fnCalls[1].area === '太魯閣', '按推薦卡片送出：' + JSON.stringify(fnCalls[1]));
  await pg.waitForSelector('#guide:not([hidden])');
  await pg.waitForTimeout(1500);
  ok((await pg.textContent('#guide-title')).includes('花蓮縣・太魯閣'), '攻略標題：' + (await pg.textContent('#guide-title')));
  const heads = await pg.$$eval('#guide-body h3', (h) => h.map((x) => x.textContent.trim()));
  ok(heads.length >= 9, '攻略 ' + heads.length + ' 個段落');
  ok(['怎麼到這裡', '當地交通', '交通與預約須知'].every((t) => heads.some((x) => x.includes(t))), '有「怎麼到這裡」「當地交通」「交通與預約須知」');
  ok(!heads.some((x) => x.includes('簽證')), '台灣版沒有簽證段落');
  ok(heads.findIndex((x) => x.includes('怎麼到這裡')) < heads.findIndex((x) => x.includes('每日行程')), '「怎麼到這裡」在每日行程之前');
  const days = await pg.$$eval('.days > .day', (d) => d.length);
  const maps = await pg.$$eval('.route-map', (m) => m.map((x) => x.querySelectorAll('.map-pin').length));
  ok(days === 2 && maps.length >= 1, `每日行程 ${days} 天、路線圖 ${maps.length} 張（標記 ${maps.join('/')}）`);
  ok((await pg.$$('.route-nav')).length > 0, 'Google 地圖導航連結 ' + (await pg.$$('.route-nav')).length + ' 個');
  const nav = decodeURIComponent(await pg.getAttribute('.route-nav', 'href'));
  ok(nav.includes('origin=新城車站 花蓮縣') && nav.includes('destination=太魯閣遊客中心 花蓮縣'), '導航連結帶上縣市：' + nav.split('?')[1]);
  const spots = await pg.$$eval('.spots .spot', (l) => l.map((x) => (x.querySelector('.spot-name') ? x.querySelector('.spot-name').firstChild.textContent : '') + (x.querySelector('.spot-photo img') ? '📷' : '')));
  ok(spots.length >= 4, '必去景點：' + spots.join('、'));

  // 收藏
  await pg.click('#fav-btn');
  await pg.click('.back');
  await pg.waitForSelector('#guide-list a');
  ok((await pg.textContent('#guide-list')).includes('太魯閣'), '收藏後出現在「我的收藏攻略」');
  ok(await pg.isVisible('#suggest-card'), '回首頁推薦地區還在');

  // 留言、回報（攔截，不寫入）
  await pg.click('#guide-list a');
  await pg.waitForSelector('#guide:not([hidden])');
  await pg.fill('#c-body', '測試留言');
  await pg.click('#comment-btn');
  await pg.waitForTimeout(800);
  ok((await pg.textContent('#comment-message')).includes('已送出'), '留言送出（已攔截，沒有寫入資料庫）');
  await pg.fill('#r-detail', '測試回報');
  await pg.click('#report-btn');
  await pg.waitForTimeout(800);
  ok((await pg.textContent('#report-message')).includes('已收到回報'), '回報送出（已攔截，沒有寫入資料庫）');
  ok(writes.join(',') === 'comment,report', '兩筆寫入都被攔截');
  ok(!(await pg.evaluate(() => document.documentElement.scrollWidth > innerWidth)), '手機畫面沒有水平捲動');
  ok(errs.length === 0, '沒有程式錯誤 ' + errs.join(';'));
  await ctx.close();

  // ---------- PWA：安裝設定、新圖示、離線 ----------
  const c2 = await b.newContext({ ...devices['Pixel 7'] });
  await h.routeExternal(c2);
  const p2 = await c2.newPage();
  await p2.goto(base);
  await p2.evaluate(() => navigator.serviceWorker.ready);
  await p2.waitForTimeout(2000);
  const icons = await p2.evaluate(async () => {
    const href = document.querySelector('link[rel=manifest]').href;
    const m = await (await fetch(href)).json();
    const out = [];
    for (const i of m.icons) {
      const bm = await createImageBitmap(await (await fetch(new URL(i.src, href))).blob());
      out.push(i.sizes + '(' + i.purpose + ')=' + bm.width + 'x' + bm.height);
    }
    return m.name + '｜' + out.join('，');
  });
  ok(icons.startsWith('下一站・台灣｜'), '安裝設定：' + icons);
  const swVer = await p2.evaluate(async () => (await caches.keys()).join(','));
  ok(swVer.includes(h.cacheVersion()), '離線快取版本：' + swVer);
  await p2.reload();
  await c2.setOffline(true);
  await p2.reload();
  await p2.waitForTimeout(1000);
  ok(await p2.isVisible('#offline-message'), '離線時可以開啟並顯示離線提示');
  const swSrc = fs.readFileSync(require('path').join(h.APP_DIR, 'sw.js'), 'utf8');
  ok(swSrc.includes('tw_(guides|comments)') && !swSrc.includes('travel_'), '離線快取的是台灣版資料表（tw_guides、tw_comments）');
  ok(await p2.evaluate(() => { const i = document.querySelector('.brand img'); return i.complete && i.naturalWidth > 0; }), '離線時圖示仍顯示');
  await b.close();
  h.finish();
})().catch(h.crash);
