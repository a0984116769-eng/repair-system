// 攻略頁「必買伴手禮」卡片
const { chromium, devices } = require('playwright');
const h = require('./helpers');
const ok = h.ok;

// 測試用的虛構伴手禮資料（店名為範例）
const GIFTS = [
  { kind: '糕餅點心', name: '範例鳳梨酥', brand: '範例餅舖', why: '老字號手工餅舖。', where: '範例餅舖（民族路本店）', price: '一盒約 300 元', tips: '可以先試吃' },
  { kind: '茶與飲品', name: '範例紅茶', brand: '範例茶行', why: '在地茶園。', where: '範例茶行（車站店）', price: '約 250 元', tips: '' },
  { kind: '工藝品', name: '手工藍染', brand: '', why: '', where: '', price: '約 500 元', tips: '' },
  { kind: '', name: '<img src=x onerror=alert(1)>', brand: '', why: '', where: '', price: '', tips: '' },
];

(async () => {
  const b = await chromium.launch();
  for (const [name, dev, scheme] of [['phone', devices['iPhone 13'], 'light'], ['phone-dark', devices['iPhone 13'], 'dark'], ['desk', { viewport: { width: 1200, height: 900 } }, 'light']]) {
    const ctx = await b.newContext({ ...dev, serviceWorkers: 'block', colorScheme: scheme });
    await h.routeExternal(ctx);
    await ctx.route(/\/rest\/v1\/tw_guides/, (r) => {
      const url = r.request().url();
      const rows = h.GUIDES.filter((g) => url.includes(g.id)).map((g) => (g.id === h.IDS.TAINAN ? { ...g, souvenirs: GIFTS, web_verified: true } : g));
      r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: JSON.stringify(rows) });
    });
    const pg = await ctx.newPage();
    const errs = [];
    pg.on('pageerror', (e) => errs.push(e.message));
    pg.on('dialog', (d) => { errs.push('跳出對話框：' + d.message()); d.dismiss(); });
    await pg.goto(h.base() + '#/guide/' + h.IDS.TAINAN);
    await pg.waitForSelector('.gift-list', { timeout: 20000 });

    const heads = await pg.$$eval('#guide-body h3', (l) => l.map((x) => x.textContent.trim()));
    const i = heads.findIndex((t) => t.includes('必買伴手禮'));
    ok(i > heads.findIndex((t) => t.includes('必去景點')) && i < heads.findIndex((t) => t.includes('交通與預約須知')), name + '：「必買伴手禮」在必去景點之後、交通與預約須知之前');
    ok((await pg.$$('.gift')).length === 4, name + '：4 張伴手禮卡片');
    const first = await pg.$eval('.gift', (li) => li.textContent);
    ok(first.includes('範例鳳梨酥') && first.includes('範例餅舖') && first.includes('哪裡買') && first.includes('價格') && first.includes('小提醒') && !first.includes('帶回台灣'), name + '：卡片有品名、品牌、哪裡買、價格、小提醒（沒有「帶回台灣」）');
    ok((await pg.$eval('.gift .eat-tag', (e) => e.className)).includes('gift-food'), name + '：糕餅點心用食品的顏色標籤');
    const links = await pg.$$eval('.gift .eat-map', (l) => l.map((a) => a.href));
    ok(links.length === 2 && decodeURIComponent(links[0]).includes('範例餅舖（民族路本店） 中西區'), name + '：有店家的才有 Google 地圖連結，並帶上地區');
    const third = await pg.$eval('.gift:nth-child(3)', (li) => li.textContent);
    ok(!third.includes('哪裡買') && !third.includes('小提醒'), name + '：沒有資料的欄位不顯示');
    ok((await pg.$$('.gift img')).length === 0 && (await pg.textContent('.gift:nth-child(4) .eat-name')).includes('<img'), name + '：AI 回傳的文字當成純文字顯示，不會變成網頁元素');
    ok(!(await pg.$('.gift-note')), name + '：台灣版不顯示帶回台灣的檢疫提醒');
    ok((await pg.textContent('#guide-body')).includes('伴手禮由 AI 依上網搜尋的資料推薦'), name + '：說明資料來源與整理日期');
    const overflow = await pg.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    ok(!overflow, name + '：沒有左右捲動');

    // 舊攻略沒有伴手禮：不顯示這一段
    await pg.goto(h.base() + '#/guide/' + h.IDS.YILAN);
    await pg.waitForFunction(() => document.querySelector('#guide-title').textContent.includes('礁溪'), null, { timeout: 20000 });
    ok(!(await pg.textContent('#guide-body')).includes('必買伴手禮'), name + '：沒有伴手禮資料的舊攻略不顯示這一段');
    ok(errs.length === 0, name + '：沒有程式錯誤 ' + errs.join(' | '));
    await ctx.close();
  }
  await b.close();
  h.finish();
})().catch(h.crash);
