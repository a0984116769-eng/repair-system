// 用假的 Gemini、Tavily、資料庫測試 generate-guide
import { createRequire } from 'module';
const h = createRequire(import.meta.url)('./helpers.js');
const env = { gemini_api_key: 'k', SUPABASE_URL: 'https://db', SUPABASE_SERVICE_ROLE_KEY: 'srv' };
let handler;
globalThis.Deno = { serve: (f) => { handler = f; }, env: { get: (k) => env[k] } };
let log, tavilyMode, oldRow;
const guide = { country: '日本', city: '大阪', itinerary: [], attractions: [], hotels: [] };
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
    const body = log.prompt.includes('推薦這個國家裡 5 個') ? { country: '日本', cities: [{ city: '東京', outline: [] }] } : guide;
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(body) }] } }] }));
  }
  if (u.includes('wikipedia')) return new Response('{}');
  if (u.startsWith('https://db/rest/v1/travel_guides?id=eq.') && (!o.method || o.method === 'GET')) {
    log.db.push('GET');
    return new Response(JSON.stringify(oldRow ? [oldRow] : []));
  }
  if (u.startsWith('https://db/rest/v1/travel_guides')) {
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
const NEW = { country: '日本', city: '大阪', days: 2, budget: 3000 };
const ID = '11111111-1111-1111-1111-111111111111';

// 1. 有搜尋金鑰：新攻略
env.TAVILY_API_KEY = 'tvly-test'; tavilyMode = 'ok';
let [st, b] = await call(NEW);
ok(st === 200 && b.web_verified === true, '有金鑰：產生成功、web_verified=true');
ok(log.tavily.length === 4 && log.tavily.every((x) => x.endsWith('Bearer tvly-test')), '搜尋 4 次，金鑰放在 Authorization');
ok(log.prompt.includes('網路搜尋結果') && log.prompt.includes('內容1'), 'AI 指示裡有搜尋結果');
ok(log.row.web_verified === true && log.row.sources.length === 10 && log.row.sources.every((s) => /^https:/.test(s.url)), '資料來源：8 個搜尋網址＋2 個官方網站，沒有 javascript: 網址');
ok(log.db.join() === 'POST travel_guides?select=id', '新攻略用 POST 新增');

// 2. 搜尋失敗：退回不查證
tavilyMode = 'fail';
[st, b] = await call(NEW);
ok(st === 200 && b.web_verified === false && log.row.sources.length === 2 && !log.prompt.includes('網路搜尋結果'), '搜尋失敗：照常產生，web_verified=false，只有官方網站');

// 3. 只填國家：不搜尋
tavilyMode = 'ok';
[st, b] = await call({ country: '日本', city: '', days: 2, budget: 3000 });
ok(st === 200 && b.mode === 'suggest' && log.tavily.length === 0, '推薦城市模式不搜尋（節省額度）');

// 4. 重新產生
oldRow = { req_country: '日本', req_city: '京都', req_days: 3, req_budget_twd: 2500, compiled_on: days(40) };
[st, b] = await call({ regenerate_id: ID });
ok(st === 200 && b.regenerated === true && log.db.join() === 'GET,PATCH travel_guides?id=eq.' + ID + '&select=id', '超過 30 天：用 PATCH 更新同一篇');
ok(log.prompt.includes('目的地：日本的京都') && log.prompt.includes('天數：3 天') && log.prompt.includes('2500'), '用當初的條件（京都 3 天 2500）重新產生');

oldRow.compiled_on = days(10);
[st, b] = await call({ regenerate_id: ID });
ok(st === 409 && log.tavily.length === 0 && !log.db.includes('PATCH'), '30 天內：拒絕（409），不搜尋也不改資料：' + b.error);

oldRow.compiled_on = days(40); oldRow.req_city = null;
[st, b] = await call({ regenerate_id: ID });
ok(st === 200 && !b.mode && log.db.some((x) => x.startsWith('PATCH')), '舊攻略沒有城市：一樣產生完整攻略，不會變成推薦模式');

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

// 速度：先試回應快的 Flash-Lite
{
  const realFetch = globalThis.fetch;
  const models = [];
  globalThis.fetch = (u, o) => {
    if (String(u).includes('generativelanguage')) models.push(decodeURIComponent(String(u).split('/models/')[1].split(':')[0]));
    return realFetch(u, o);
  };
  env.TAVILY_API_KEY = 'tvly-test'; tavilyMode = 'ok';
  await call(NEW);
  ok(models[0] === 'gemini-3.5-flash-lite', '產生攻略：第一個試的是 Flash-Lite（' + models[0] + '）');
  models.length = 0;
  await call({ country: '日本', days: 3, budget: 3000 });
  ok(models[0] === 'gemini-3.5-flash-lite', '推薦城市：第一個試的是 Flash-Lite（' + models[0] + '）');
  globalThis.fetch = realFetch;
}

// 必買伴手禮：存進資料表，並過濾不合規的內容
{
  guide.souvenirs = [
    { kind: '食品', name: '抹茶甜點', name_local: '抹茶スイーツ', why: '宇治抹茶', where: '中村藤吉本店（宇治本店）', price: '約 1,500 日圓', carry: '可帶回', tips: '' },
    { kind: '工藝品', name: '扇子', name_local: '京扇子', why: '傳統工藝', where: '超市', price: '約 3,000 日圓', carry: '可帶回', tips: '' },
    { kind: '亂寫', name: '牛肉乾', name_local: 'ビーフジャーキー', why: '好吃', where: '某店', price: '', carry: '', tips: '' },
    { kind: '酒類', name: '清酒', name_local: '日本酒', why: '伏見名酒', where: '月桂冠大倉記念館', price: '約 2,000 日圓', carry: '液體放託運', tips: '' },
    { kind: '文創', name: '', name_local: '', why: '', where: '', price: '', carry: '', tips: '' },
  ];
  env.TAVILY_API_KEY = 'tvly-test'; tavilyMode = 'ok';
  const [st] = await call(NEW);
  const gifts = log.row && log.row.souvenirs;
  ok(st === 200 && Array.isArray(gifts), '伴手禮：存進資料表的 souvenirs 欄位');
  ok(gifts.length === 3, '伴手禮：肉類製品和沒有名稱的被拿掉（剩 ' + gifts.length + ' 樣）');
  ok(!gifts.some((x) => x.name.includes('牛肉乾')), '伴手禮：不推薦不能帶回台灣的牛肉乾');
  ok(gifts.find((x) => x.name === '扇子').where === '', '伴手禮：「超市」這種泛稱的買處被清掉');
  ok(gifts.find((x) => x.name === '抹茶甜點').where === '中村藤吉本店（宇治本店）', '伴手禮：特定店家保留');
  ok(log.prompt.includes('必買伴手禮（souvenirs）') && log.prompt.includes('不能帶回台灣'), '伴手禮：指示裡要求推薦伴手禮並避開不能帶回台灣的東西');
  ok(log.tavily.some((q) => q.includes('伴手禮')), '伴手禮：上網搜尋時也查伴手禮（仍然只搜尋 4 次：' + log.tavily.length + '）');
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
      if (broken > 0) { broken--; return new Response(JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"country": "日本", "city": "大阪", "itinerary": [ {"day": 1, ' }] } }] })); }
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

// 等待時間：第一個模型最多 100 秒，後面的模型最多 60 秒
{
  const realFetch = globalThis.fetch;
  const realSetTimeout = globalThis.setTimeout;
  const waits = [];
  let busy = 1;
  globalThis.setTimeout = (fn, ms, ...rest) => { if (ms >= 30_000) waits.push(ms); return realSetTimeout(fn, ms, ...rest); };
  globalThis.fetch = async (u, o) => {
    if (String(u).includes('generativelanguage') && busy > 0) { busy--; return new Response('{"error":{"status":"UNAVAILABLE"}}', { status: 503 }); }
    return realFetch(u, o);
  };
  const [st] = await call(NEW);
  globalThis.setTimeout = realSetTimeout;
  globalThis.fetch = realFetch;
  ok(st === 200 && waits[0] > 90_000 && waits[0] <= 100_000, '第一個模型最多等 100 秒（' + Math.round(waits[0] / 1000) + ' 秒）');
  ok(waits[1] <= 60_000 && waits[1] > 50_000, '第一個模型忙碌時，第二個模型最多等 60 秒（' + Math.round(waits[1] / 1000) + ' 秒）');
}

// 伴手禮規則：至少 2 種類型、買處只寫一家、不寫名人推薦
{
  guide.souvenirs = [
    { kind: '食品', name: '生八橋', name_local: '生八ッ橋', why: '肉桂香', where: '聖護院八橋總本店 或 本家西尾八橋', price: '', carry: '', tips: '' },
    { kind: '食品', name: '核桃菓子', name_local: '복호두', why: '外皮鬆軟', where: 'Bok Hodu 各分店', price: '', carry: '', tips: '' },
    { kind: '食品', name: '年糕', name_local: '모부당', why: '手工', where: '母父堂專賣店', price: '', carry: '', tips: '' },
    { kind: '工藝品', name: '扇子', name_local: '京扇子', why: '傳統工藝', where: '專賣店', price: '', carry: '', tips: '' },
    { kind: '工藝品', name: '彩色京飴', name_local: '京飴', why: '如寶石般的手工糖果', where: 'Crochet 京都本店', price: '', carry: '', tips: '' },
    { kind: '文創', name: '茶香氛小物', name_local: 'お茶の香りの雑貨', why: '散發宇治茶香的生活雜貨', where: '祇園辻利 祇園本店', price: '', carry: '', tips: '' },
  ];
  await call(NEW);
  const g = log.row.souvenirs;
  ok(g[0].where === '聖護院八橋總本店', '伴手禮規則：「A 或 B」只保留第一家店（' + g[0].where + '）');
  ok(g[1].where === '', '伴手禮規則：「各分店」算泛稱，清掉買處');
  ok(g[2].where === '母父堂專賣店', '伴手禮規則：有店名的專賣店保留');
  ok(g[3].where === '', '伴手禮規則：只寫「專賣店」算泛稱，清掉買處');
  ok(g[4].kind === '食品', '伴手禮規則：被標成工藝品的手工糖果改回食品');
  ok(g[5].kind === '文創' && g[3].kind === '工藝品', '伴手禮規則：真正的文創、工藝品維持原本類型');
  ok(log.prompt.includes('至少要有 2 種不同的 kind') && log.prompt.includes('食品不超過一半') && log.prompt.includes('8～10 樣'), '伴手禮規則：指示要求 8～10 樣、至少 2 種類型、食品不超過一半');
  ok(log.prompt.includes('只寫一家') && log.prompt.includes('不要寫名人、藝人推薦'), '伴手禮規則：指示要求買處只寫一家、不寫名人推薦');
  ok(log.prompt.includes('可以吃的東西') && log.prompt.includes('一律算食品'), '伴手禮規則：指示說明可以吃的東西一律算食品');
  delete guide.souvenirs;
}

// 伴手禮最多 10 樣
{
  guide.souvenirs = Array.from({ length: 12 }, (_, i) => ({ kind: i % 2 ? '文創' : '食品', name: '伴手禮' + (i + 1), name_local: '', why: '', where: '範例店 ' + (i + 1), price: '', carry: '', tips: '' }));
  await call(NEW);
  ok(log.row.souvenirs.length === 10, '伴手禮最多保留 10 樣（AI 給 12 樣時取前 10 樣）');
  delete guide.souvenirs;
}

// 肉包等肉類製品不推薦；布丁等吃的東西算食品；「肉桂」不誤判
{
  guide.souvenirs = [
    { kind: '食品', name: '551 HORAI 豚まん', name_local: '551蓬莱 豚まん', why: '大阪名物肉包', where: '551HORAI難波店', price: '', carry: '', tips: '' },
    { kind: '文創', name: '食倒太郎布丁', name_local: 'くいだおれ太郎プリン', why: '造型可愛', where: '大阪車站伴手禮店', price: '', carry: '', tips: '' },
    { kind: '食品', name: '生八橋', name_local: '生八ッ橋', why: '肉桂香氣', where: '聖護院八橋總本店', price: '', carry: '', tips: '' },
    { kind: '文創', name: '淺草寺御守', name_local: '', why: '祈福', where: '淺草寺本堂授與所', price: '', carry: '', tips: '' },
  ];
  await call(NEW);
  const g = log.row.souvenirs;
  ok(!g.some((x) => x.name.includes('豚まん')), '豚まん（肉包）不能帶回台灣，不推薦');
  ok(g.find((x) => x.name === '食倒太郎布丁').kind === '食品', '布丁被標成文創時改回食品');
  ok(g.some((x) => x.name === '生八橋'), '介紹裡有「肉桂」的生八橋不會被誤判成肉類');
  ok(g.find((x) => x.name === '淺草寺御守').kind === '文創', '御守維持文創');
  delete guide.souvenirs;
}

h.finish();
