// 縣市、地區下拉選單測試
const { chromium, devices } = require('playwright');
const h = require('./helpers');
const S = h.OUT;
const ok = h.ok;

(async () => {
  const b = await chromium.launch();
  const base = h.base();
  for (const [name, dev, scheme] of [['phone', devices['iPhone 13'], 'light'], ['phone-dark', devices['iPhone 13'], 'dark'], ['desk', { viewport: { width: 1280, height: 900 } }, 'light']]) {
    const ctx = await b.newContext({ ...dev, serviceWorkers: 'block', colorScheme: scheme });
    await h.routeExternal(ctx);
    const calls = [];
    await ctx.route('**/functions/v1/generate-tw-guide', (r) => {
      const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
      if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 200, headers: h, body: 'ok' });
      calls.push(JSON.parse(r.request().postData()));
      return r.fulfill({ status: 500, headers: h, contentType: 'application/json', body: JSON.stringify({ error: '測試用，不真的產生' }) });
    });
    const pg = await ctx.newPage();
    const errs = [];
    pg.on('pageerror', (e) => errs.push(e.message));
    await pg.goto(base);
    await pg.waitForSelector('#g-country-select option', { state: 'attached' });

    const groups = await pg.$$eval('#g-country-select optgroup', (g) => g.map((x) => x.label));
    const counties = await pg.$$eval('#g-country-select optgroup option', (o) => o.map((x) => x.value));
    ok(groups.join('、') === '北部、中部、南部、東部、離島', name + '：縣市選單分 5 區（' + groups.join('、') + '）');
    ok(counties.length === 22 && new Set(counties).size === 22, name + '：列出全台 22 個縣市（' + counties.length + ' 個）');
    ok((await pg.$eval('#g-country-select', (s) => s.options[s.selectedIndex].text)) === '請選擇縣市', name + '：一開始顯示「請選擇縣市」');
    ok((await pg.$eval('#g-city-select', (s) => s.options[s.selectedIndex].text)).includes('不指定'), name + '：地區預設「不指定，推薦 5 個地區」');
    ok(!(await pg.isVisible('#g-country')) && !(await pg.isVisible('#g-city')), name + '：預設不顯示自己輸入的欄位');
    ok((await pg.inputValue('#g-days')) === '2' && (await pg.inputValue('#g-budget')) === '2000', name + '：預設 2 天、每天 2,000 元');
    if (name !== 'desk') await pg.locator('#gen-form .row').first().screenshot({ path: S + '/sel-empty-' + name + '.png' });

    // 沒選縣市就送出
    await pg.click('#gen-btn');
    ok((await pg.textContent('#gen-message')).includes('縣市') && calls.length === 0, name + '：沒選縣市時提醒，不送出');
    ok((await pg.getAttribute('#g-country-select', 'aria-invalid')) === 'true', name + '：縣市選單標示紅框');

    // 選臺南市 → 地區清單
    await pg.selectOption('#g-country-select', '臺南市');
    const areas = await pg.$$eval('#g-city-select optgroup option', (o) => o.map((x) => x.value));
    ok(areas.includes('安平') && areas.length >= 5, name + '：選臺南市後列出熱門地區（' + areas.slice(0, 4).join('、') + '…）');
    ok((await pg.inputValue('#g-country')) === '臺南市', name + '：縣市值帶入「臺南市」');
    ok((await pg.getAttribute('#country-picks button:has-text("臺南市")', 'aria-pressed')) === 'true', name + '：下方「臺南市」快選同步亮起');
    ok((await pg.getAttribute('#g-country-select', 'aria-invalid')) === 'false', name + '：選了之後紅框消失');
    await pg.selectOption('#g-city-select', '安平');
    ok((await pg.inputValue('#g-city')) === '安平', name + '：地區值帶入「安平」');
    if (name !== 'desk') await pg.locator('#gen-form .row').first().screenshot({ path: S + '/sel-tainan-' + name + '.png' });
    else await pg.locator('#gen-form').screenshot({ path: S + '/sel-desk.png' });

    // 換縣市 → 地區清掉
    await pg.selectOption('#g-country-select', '花蓮縣');
    ok((await pg.inputValue('#g-city')) === '' && (await pg.$eval('#g-city-select', (s) => s.value)) === '', name + '：換縣市時地區回到「不指定」');
    ok((await pg.$$eval('#g-city-select optgroup option', (o) => o.map((x) => x.value))).includes('太魯閣'), name + '：地區清單換成花蓮縣的地區');

    // 其他地區
    await pg.selectOption('#g-city-select', '__other__');
    ok(await pg.isVisible('#g-city'), name + '：選「其他地區」出現輸入框');
    ok(await pg.evaluate(() => document.activeElement.id) === 'g-city', name + '：游標自動移到輸入框');
    await pg.fill('#g-city', '壽豐');
    // 其他縣市
    await pg.selectOption('#g-country-select', '__other__');
    ok(await pg.isVisible('#g-country') && !(await pg.isVisible('#g-city')), name + '：選「其他」出現縣市輸入框，地區輸入框收起');
    await pg.fill('#g-country', '小琉球');
    const areaOpts = await pg.$$eval('#g-city-select option', (o) => o.map((x) => x.value));
    ok(areaOpts.length === 2, name + '：自訂縣市時地區只有「不指定」與「其他」');
    await pg.selectOption('#g-city-select', '__other__');
    await pg.fill('#g-city', '花瓶岩');
    await pg.fill('#g-days', '3');
    await pg.click('#gen-btn');
    await pg.waitForFunction(() => document.querySelector('#gen-message').textContent.includes('失敗'));
    const last = calls[calls.length - 1];
    ok(last && last.county === '小琉球' && last.area === '花瓶岩' && last.days === 3, name + '：自己輸入的縣市、地區正確送出 ' + JSON.stringify(last));

    // 快選按鈕 → 下拉選單同步
    await pg.click('#country-picks button:has-text("宜蘭縣")');
    ok((await pg.$eval('#g-country-select', (s) => s.value)) === '宜蘭縣' && !(await pg.isVisible('#g-country')), name + '：點「宜蘭縣」快選，下拉選單同步、輸入框收起');
    ok((await pg.inputValue('#g-city')) === '', name + '：換縣市時清掉原本的地區');
    await pg.selectOption('#g-city-select', '礁溪溫泉');
    await pg.click('#budget-picks button[data-budget="3500"]');
    await pg.click('#gen-btn');
    await pg.waitForTimeout(400);
    const last2 = calls[calls.length - 1];
    ok(last2.county === '宜蘭縣' && last2.area === '礁溪溫泉' && last2.budget === 3500, name + '：下拉選的縣市、地區與預算快選正確送出');

    // 只選縣市 → 推薦地區模式（area 為空）
    await pg.selectOption('#g-city-select', '');
    await pg.click('#gen-btn');
    await pg.waitForTimeout(400);
    ok(calls[calls.length - 1].area === '', name + '：地區「不指定」時送出空白（推薦 5 個地區）');

    const overflow = await pg.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    ok(!overflow, name + '：沒有左右捲動');
    ok(errs.length === 0, name + '：沒有程式錯誤 ' + errs.join(' | '));
    await ctx.close();
  }
  await b.close();
  h.finish();
})().catch(h.crash);
