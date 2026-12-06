// 用假的 Gemini、Tavily、資料庫測試 generate-tw-guide
import { createRequire } from 'module';
const h = createRequire(import.meta.url)('./helpers.js');
const env = { gemini_api_key: 'k', SUPABASE_URL: 'https://db', SUPABASE_SERVICE_ROLE_KEY: 'srv' };
let handler;
globalThis.Deno = { serve: (f) => { handler = f; }, env: { get: (k) => env[k] } };
let log, tavilyMode, oldRow;
const guide = { county: '花蓮縣', area: '太魯閣', itinerary: [], attractions: [], hotels: [] };
const days = (n) => new Date(Date.now() - n * 86400000).toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' });

globalThis.fetch = async (u, o = {}) => {
  if (u.includes('api.tavily.com')) {
    log.tavily.push(JSON.parse(o.body).query + ' | ' + o.headers.Authorization);
    if (tavilyMode === 'fail') return new Response('boom', { status: 500 });
    const q = JSON.parse(o.body).query;
    return new Response(JSON.stringify({ results: [1, 2].map((n) => ({ title: q.slice(0, 8) + n, url: `https://ex.com/${encodeURIComponent(q)}/${n}`, content: '內容' + n, score: n / 10 })).concat([{ title: 'bad', url: 'javascript:x', content: 'x' }]) }));
  }
  if (u.includes('generativelanguage')) {
    log.prompt = JSON.parse(o.body).contents[0].parts[0].text;
    const body = log.prompt.includes('5 個不同地區') ? { county: '花蓮縣', areas: [{ area: '太魯閣', outline: [] }, { area: '太魯閣' }, { area: '七星潭', city_local: 'x' }] } : guide;
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(body) }] } }] }));
  }
  if (u.includes('wikipedia')) return new Response('{}');
  if (u.startsWith('https://db/rest/v1/tw_guides?id=eq.') && (!o.method || o.method === 'GET')) {
    log.db.push('GET ' + u.replace('https://db/rest/v1/', ''));
    return new Response(JSON.stringify(oldRow ? [oldRow] : []));
  }
  if (u.startsWith('https://db/rest/v1/tw_guides')) {
    log.db.push(o.method + ' ' + u.replace('https://db/rest/v1/', ''));
    log.row = JSON.parse(o.body);
    return new Response('[{"id":"11111111-1111-1111-1111-111111111111"}]', { status: o.method === 'POST' ? 201 : 200 });
  }
  throw new Error('unexpected ' + u);
};
await h.loadFunction();

async function call(body) {
  log = { tavily: [], db: [] };
  const r = await handler(new Request('http://f', { method: 'POST', body: JSON.stringify(body) }));
  return [r.status, await r.json()];
}
const ok = h.ok;
const NEW = { county: '花蓮縣', area: '太魯閣', days: 2, budget: 2000 };
const ID = '11111111-1111-1111-1111-111111111111';

// 1. 有搜尋金鑰：新攻略
env.TAVILY_API_KEY = 'tvly-test'; tavilyMode = 'ok';
let [st, b] = await call(NEW);
ok(st === 200 && b.web_verified === true, '有金鑰：產生成功、web_verified=true');
ok(log.tavily.length === 4 && log.tavily.every((x) => x.endsWith('Bearer tvly-test')), '搜尋 4 次，金鑰放在 Authorization');
ok(log.tavily.every((q) => q.startsWith('花蓮縣 太魯閣 ')), '搜尋關鍵字以「縣市 地區」開頭');
ok(log.tavily.some((q) => q.includes('高鐵') && q.includes('台鐵')) && !log.tavily.some((q) => q.includes('簽證')), '搜尋交通方式，不再搜尋簽證');
ok(log.prompt.includes('網路搜尋結果') && log.prompt.includes('內容1'), 'AI 指示裡有搜尋結果');
ok(log.prompt.includes('目的地：花蓮縣的太魯閣') && log.prompt.includes('台灣國內旅遊'), 'AI 指示是台灣國內旅遊攻略');
ok(log.prompt.includes('getting_there') && log.prompt.includes('從台北、台中、高雄') && log.prompt.includes('booking'), 'AI 指示要求「怎麼到這裡」與「交通與預約須知」');
ok(!log.prompt.includes('簽證') && !log.prompt.includes('visa') && !log.prompt.includes('place_local'), 'AI 指示沒有簽證、當地語言名稱');
ok(log.row.web_verified === true && log.row.sources.length === 12 && log.row.sources.every((s) => /^https:/.test(s.url)), '資料來源：8 個搜尋網址＋4 個官方網站，沒有 javascript: 網址');
ok(log.row.sources.some((s) => s.url === 'https://www.thsrc.com.tw/') && !log.row.sources.some((s) => s.url.includes('boca')), '官方網站換成台灣國內的（高鐵等），沒有領事事務局');
ok(log.db.join() === 'POST tw_guides?select=id', '新攻略用 POST 新增到 tw_guides');
ok(log.row.req_county === '花蓮縣' && log.row.req_area === '太魯閣' && log.row.county === '花蓮縣' && 'getting_there' in log.row && 'booking' in log.row && !('visa' in log.row) && !('country' in log.row), '寫入的欄位：縣市、地區、怎麼到這裡、交通與預約須知');

// 2. 搜尋失敗：退回不查證
tavilyMode = 'fail';
[st, b] = await call(NEW);
ok(st === 200 && b.web_verified === false && log.row.sources.length === 4 && !log.prompt.includes('網路搜尋結果'), '搜尋失敗：照常產生，web_verified=false，只有官方網站');

// 3. 只填縣市：推薦地區，不搜尋
tavilyMode = 'ok';
[st, b] = await call({ county: '花蓮縣', area: '', days: 2, budget: 2000 });
ok(st === 200 && b.mode === 'suggest' && log.tavily.length === 0 && log.db.length === 0, '推薦地區模式不搜尋（節省額度）、不存資料表');
ok(b.county === '花蓮縣' && Array.isArray(b.areas) && b.areas.map((a) => a.area).join() === '太魯閣,七星潭', '推薦結果用 areas，重複的地區只留一個：' + JSON.stringify(b.areas.map((a) => a.area)));
ok(!('city_local' in b.areas[1]), '推薦地區不帶當地語言名稱');

// 4. 輸入檢查
[st, b] = await call({ country: '日本', city: '大阪', days: 2, budget: 2000 });
ok(st === 400 && b.error.includes('縣市'), '用國外版的欄位（country）呼叫：400，請填縣市');
[st, b] = await call({ county: '花蓮縣', area: 'x'.repeat(51), days: 2, budget: 2000 });
ok(st === 400 && b.error.includes('地區'), '地區超過 50 字：400');
[st, b] = await call({ county: '花蓮縣', area: '', days: 15, budget: 2000 });
ok(st === 400, '天數超過 14：400');
[st, b] = await call({ translate: { country: '日本', text: '你好' } });
ok(st === 400 && log.tavily.length === 0, '台灣版沒有翻譯功能：翻譯請求被當成資料錯誤（400）');

// 5. 重新產生
oldRow = { req_county: '臺南市', req_area: '安平', req_days: 3, req_budget_twd: 2500, compiled_on: days(40) };
[st, b] = await call({ regenerate_id: ID });
ok(st === 200 && b.regenerated === true && log.db.join() === 'GET tw_guides?id=eq.' + ID + '&select=req_county,req_area,req_days,req_budget_twd,compiled_on,PATCH tw_guides?id=eq.' + ID + '&select=id', '超過 30 天：讀 tw_guides，用 PATCH 更新同一篇');
ok(log.prompt.includes('目的地：臺南市的安平') && log.prompt.includes('天數：3 天') && log.prompt.includes('2500'), '用當初的條件（臺南市安平 3 天 2500）重新產生');

oldRow.compiled_on = days(10);
[st, b] = await call({ regenerate_id: ID });
ok(st === 409 && log.tavily.length === 0 && !log.db.some((x) => x.startsWith('PATCH')), '30 天內：拒絕（409），不搜尋也不改資料：' + b.error);

oldRow.compiled_on = days(40); oldRow.req_area = null;
[st, b] = await call({ regenerate_id: ID });
ok(st === 200 && !b.mode && log.db.some((x) => x.startsWith('PATCH')), '舊攻略沒有地區：一樣產生完整攻略，不會變成推薦模式');

oldRow = null;
[st, b] = await call({ regenerate_id: ID });
ok(st === 404, '找不到攻略：404');
[st, b] = await call({ regenerate_id: 'bad' });
ok(st === 400, '編號格式錯誤：400');

delete env.TAVILY_API_KEY;
[st, b] = await call({ regenerate_id: ID });
ok(st === 503, '沒有搜尋金鑰：不重新產生（503）：' + b.error);
[st, b] = await call(NEW);
ok(st === 200 && b.web_verified === false && log.tavily.length === 0, '沒有搜尋金鑰：新攻略照常產生，不上網');

// 6. 路線座標：只接受台灣範圍內的座標
{
  env.TAVILY_API_KEY = 'tvly-test'; tavilyMode = 'ok';
  guide.itinerary = [{ day: 1, plan: '太魯閣', route: [
    { place: '新城車站', place_local: '新城車站', lat: 24.1275, lng: 121.6406, transport: '' },
    { place: '太魯閣遊客中心', lat: 24.1586, lng: 121.6214, transport: '公車' },
    { place: '座標在日本', lat: 35.0, lng: 135.7, transport: '' },
    { place: '馬祖南竿', lat: 26.16, lng: 119.95, transport: '' },
    { place: '沒有座標', lat: null, lng: null, transport: '' },
  ], eats: [
    { kind: '小吃', meal: '午餐', name: '範例扁食店' },
    { kind: '餐廳', meal: '晚餐', name: '林家牛肉麵店' },
    { kind: '小吃', meal: '點心', name: '附近的小吃攤' },
    { kind: '小吃', meal: '點心', name: '麵店' },
    { kind: '餐廳', meal: '晚餐', name: '在地餐廳' },
  ] }];
  await call(NEW);
  const r = log.row.itinerary[0].route;
  ok(r[0].lat === 24.1275 && r[1].lat === 24.1586, '台灣本島的座標保留');
  ok(r[2].lat === undefined && r[2].place === '座標在日本', '台灣以外的座標拿掉（地點保留）');
  ok(r[3].lat === 26.16, '離島（馬祖）的座標保留');
  ok(!('place_local' in r[0]), '路線不存當地語言名稱');
  const eats = log.row.itinerary[0].eats.map((e) => e.name);
  ok(eats.includes('範例扁食店') && eats.includes('林家牛肉麵店'), '以「麵店」結尾的正式店名保留：' + eats.join('、'));
  ok(!eats.includes('附近的小吃攤') && !eats.includes('麵店') && !eats.includes('在地餐廳'), '泛稱（附近的小吃攤、麵店、在地餐廳）拿掉');
  guide.itinerary = [];
}

// 速度：先試回應快的 Flash-Lite
{
  const realFetch = globalThis.fetch;
  const models = [];
  globalThis.fetch = (u, o) => {
    if (String(u).includes('generativelanguage')) models.push(decodeURIComponent(String(u).split('/models/')[1].split(':')[0]));
    return realFetch(u, o);
  };
  await call(NEW);
  ok(models[0] === 'gemini-3.5-flash-lite', '產生攻略：第一個試的是 Flash-Lite（' + models[0] + '）');
  models.length = 0;
  await call({ county: '花蓮縣', days: 3, budget: 2000 });
  ok(models[0] === 'gemini-3.5-flash-lite', '推薦地區：第一個試的是 Flash-Lite（' + models[0] + '）');
  globalThis.fetch = realFetch;
}

// 必買伴手禮：存進資料表，並過濾不合規的內容
{
  guide.souvenirs = [
    { kind: '糕餅點心', name: '範例麻糬', brand: '範例麻糬老店', why: '在地老店', where: '範例麻糬老店（中山店）', price: '約 200 元', carry: '可帶回', tips: '' },
    { kind: '工藝品', name: '範例木雕', brand: '', why: '傳統工藝', where: '老街都有', price: '約 500 元', tips: '' },
    { kind: '亂寫', name: '範例剝皮辣椒', brand: '', why: '下飯', where: '超市', price: '', tips: '' },
    { kind: '茶與飲品', name: '蜜香紅茶', brand: '範例茶園', why: '小綠葉蟬著涎', where: '範例茶園（瑞穗）', price: '約 300 元', tips: '' },
    { kind: '文創', name: '', brand: '', why: '', where: '', price: '', tips: '' },
  ];
  const [st] = await call(NEW);
  const gifts = log.row && log.row.souvenirs;
  ok(st === 200 && Array.isArray(gifts) && gifts.length === 4, '伴手禮：存進 souvenirs，沒有名稱的被拿掉（剩 ' + (gifts && gifts.length) + ' 樣）');
  ok(gifts.find((x) => x.name === '範例木雕').where === '' && gifts.find((x) => x.name === '範例剝皮辣椒').where === '', '伴手禮：「老街都有」「超市」這種泛稱的買處被清掉');
  ok(gifts.find((x) => x.name === '範例剝皮辣椒').kind === '', '伴手禮：不認得的類型清成空白');
  ok(gifts.find((x) => x.name === '範例麻糬').brand === '範例麻糬老店' && !('carry' in gifts[0]) && !('name_local' in gifts[0]), '伴手禮：存品牌，不存「帶回台灣」與當地語言名稱');
  ok(log.prompt.includes('必買伴手禮（souvenirs）') && log.prompt.includes('糕餅點心') && !log.prompt.includes('不能帶回台灣'), '伴手禮：指示裡用台灣的伴手禮類型，沒有檢疫提醒');
  delete guide.souvenirs;
}

// AI 回傳壞掉的 JSON：自動換下一個模型
{
  const realFetch = globalThis.fetch;
  const models = [];
  let broken = 1;
  globalThis.fetch = async (u, o) => {
    if (String(u).includes('generativelanguage')) {
      models.push(decodeURIComponent(String(u).split('/models/')[1].split(':')[0]));
      if (broken > 0) { broken--; return new Response(JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"county": "花蓮縣", "area": "太魯閣", "itinerary": [ {"day": 1, ' }] } }] })); }
    }
    return realFetch(u, o);
  };
  const [st, b] = await call(NEW);
  ok(st === 200 && b.id && models.length === 2 && models[1] === 'gemini-flash-lite-latest', '第一個模型回傳壞掉的內容時，自動換下一個模型並成功（' + models.join(' → ') + '）');
  broken = 9;
  models.length = 0;
  const [st2, b2] = await call(NEW);
  ok(st2 === 502 && /格式不正確/.test(b2.error) && models.length === 4, '每個模型都回傳壞掉的內容時，試完 4 個模型後回報格式錯誤');
  globalThis.fetch = realFetch;
}

h.finish();
