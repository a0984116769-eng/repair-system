// 台灣旅遊攻略（下一站・台灣）：請 Gemini 產生一篇國內旅遊攻略，存進 tw_guides。
//
// Gemini 免費版不能使用 Google 搜尋，所以改由 Tavily 搜尋服務先上網查資料，
// 再把搜尋結果交給 Gemini 整理（web_verified = true，資料來源為搜尋到的網頁）。
// 沒有設定 TAVILY_API_KEY 或搜尋失敗時，AI 依既有知識整理（web_verified = false），
// 資料來源改放固定的官方查證網站。
//
// 也可以重新產生既有的攻略（{ "regenerate_id": "<攻略編號>" }），網址不變；
// 同一篇 30 天內只能重新產生一次，給自動更新的排程使用。
//
// 輸入：{ "county": "花蓮縣", "area": "太魯閣", "days": 2, "budget": 2000 }
// 只填縣市、沒有填地區時，先推薦 5 個地區（不存進資料表）。
//
// 這個函式在 Supabase Edge Function（伺服器端）執行。
// 需要的環境變數：
// - GEMINI_API_KEY：Gemini 的 API 金鑰（secret），請在 Supabase 後台的
//   Edge Functions → Secrets 設定，絕對不要寫進任何檔案。
//   名稱也接受小寫的 gemini_api_key。和國外版共用同一把金鑰即可。
// - GEMINI_MODEL（可不設）：優先使用的模型。沒設定時依序嘗試 MODELS 裡的模型（Flash-Lite 優先），
//   遇到模型忙碌（503）或已停用（404）就換下一個。
// - TAVILY_API_KEY（建議設定）：Tavily 搜尋服務的金鑰（secret），名稱也接受小寫的 tavily_api_key。
// - SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY：Supabase 自動提供，不需要設定。
//
// 網頁用 publishable key 呼叫，這個函式要關閉「Verify JWT」。

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" },
  });
}

// ---- 輸入檢查 ----
type Input = { county: string; area: string | null; days: number; budget: number };

function readInput(raw: unknown): Input | string {
  if (!raw || typeof raw !== "object") return "資料格式錯誤";
  const r = raw as Record<string, unknown>;
  const county = typeof r.county === "string" ? r.county.trim() : "";
  const area = typeof r.area === "string" ? r.area.trim() : "";
  const days = Number(r.days);
  const budget = Number(r.budget);
  if (county.length < 1 || county.length > 50) return "請填寫縣市（最多 50 字）";
  if (area.length > 50) return "地區最多 50 字";
  if (!Number.isInteger(days) || days < 1 || days > 14) return "天數必須是 1～14 的整數";
  if (!Number.isInteger(budget) || budget < 0 || budget > 1000000) return "預算必須是 0～1,000,000 的整數";
  return { county, area: area || null, days, budget };
}

// ---- 只輸入縣市時：推薦 5 個不同地區的行程 ----
function buildSuggestPrompt(i: Input): string {
  return [
    "你是台灣國內旅遊攻略編輯。請依你所知，為國內旅客推薦這個縣市裡 5 個不同地區（鄉鎮、市區或景區）的旅遊行程。",
    `縣市：${i.county}`,
    `天數：每個地區 ${i.days} 天`,
    `預算：每人每天約新台幣 ${i.budget} 元（不含往返交通）`,
    "",
    "要求：",
    "- 全部使用繁體中文（台灣用語）。",
    "- 剛好 5 個地區，彼此不同，都在這個縣市裡，盡量涵蓋不同風格（例如老街小鎮、山林步道、海岸、溫泉、市區美食）。",
    `- 每個地區的行程大綱剛好 ${i.days} 天，每天一句話。`,
    "- 你沒有上網查證，容易變動的資訊請寫「約」或註明「出發前請確認」。不確定的不要寫，不要編造。",
    "- 不要寫任何網址。",
    "",
    "只輸出一個 JSON 物件，不要加任何說明文字或 Markdown，欄位如下：",
    "{",
    '  "county": "縣市",',
    '  "areas": [{',
    '    "area": "地區名稱（例如 九份、太魯閣、安平）",',
    '    "tagline": "一句話特色（15 字內）",',
    '    "why": "2 句話：為什麼值得去、適合什麼樣的旅客",',
    '    "best_season": "最適合的季節",',
    '    "highlights": ["代表景點或體驗，3～5 個"],',
    '    "outline": [{ "day": 1, "plan": "第一天行程一句話" }]',
    '  }]',
    "}",
  ].join("\n");
}

function readSuggestions(g: Record<string, unknown>, i: Input) {
  const areas = Array.isArray(g.areas) ? g.areas : [];
  const seen = new Set<string>();
  const out = [];
  for (const c of areas as any[]) {
    const area = text(c?.area, 50);
    if (!area || seen.has(area)) continue;
    seen.add(area);
    out.push({
      area,
      tagline: text(c?.tagline, 60),
      why: text(c?.why, 400),
      best_season: text(c?.best_season, 200),
      highlights: textList(c?.highlights, 6, 60),
      outline: Array.isArray(c?.outline)
        ? c.outline.map((d: any, k: number) => ({
            day: Number.isInteger(d?.day) ? d.day : k + 1,
            plan: text(d?.plan, 300),
          })).filter((d: { plan: string }) => d.plan).slice(0, i.days)
        : [],
    });
    if (out.length >= 5) break;
  }
  return out;
}

// ---- 上網搜尋（Tavily） ----
type Found = { title: string; url: string; content: string; score: number };
const REFRESH_DAYS = 30;

async function tavilySearch(key: string, query: string, signal: AbortSignal): Promise<Found[]> {
  const r = await fetch("https://api.tavily.com/search", {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({ query, search_depth: "basic", max_results: 5, include_answer: false }),
  });
  if (!r.ok) {
    console.error("Tavily 搜尋失敗", r.status, (await r.text()).slice(0, 300));
    return [];
  }
  const results = (await r.json())?.results;
  if (!Array.isArray(results)) return [];
  return results
    .filter((x: any) => typeof x?.url === "string" && /^https?:\/\//.test(x.url) && typeof x?.content === "string")
    .map((x: any) => ({
      title: text(x.title, 200) || x.url.slice(0, 200),
      url: x.url.slice(0, 1000),
      content: text(x.content, 600),
      score: Number(x.score) || 0,
    }));
}

// 依目的地查 4 個主題，每個 1 點額度（免費版每月 1,000 點）
async function searchWeb(key: string, i: Input): Promise<Found[]> {
  const where = i.area ? `${i.county} ${i.area}` : i.county;
  const year = new Date().getFullYear();
  const queries = [
    `${where} 旅遊 行程 景點 一日遊 ${year}`,
    `${where} 必吃 美食 小吃 伴手禮 推薦 ${year}`,
    `${where} 住宿 推薦 民宿 飯店 ${year}`,
    `${where} 交通 怎麼去 高鐵 台鐵 客運 預約 ${year}`,
  ];
  const ac = new AbortController();
  // 4 個搜尋同時進行，通常 1～3 秒；最多等 10 秒
  const timer = setTimeout(() => ac.abort(), 10_000);
  try {
    const lists = await Promise.all(queries.map((q) => tavilySearch(key, q, ac.signal).catch((e) => {
      console.error("Tavily 搜尋錯誤", q, e);
      return [] as Found[];
    })));
    const seen = new Set<string>();
    const out: Found[] = [];
    for (const list of lists) {
      for (const f of list) {
        if (seen.has(f.url)) continue;
        seen.add(f.url);
        out.push(f);
      }
    }
    return out;
  } finally {
    clearTimeout(timer);
  }
}

function searchContext(found: Found[]): string {
  return found.map((f, n) => `[${n + 1}] ${f.title}\n${f.content}`).join("\n\n");
}

// ---- 給 Gemini 的指示 ----
function buildPrompt(i: Input, found: Found[] = []): string {
  const where = i.area ? `${i.county}的${i.area}` : i.county;
  const searched = found.length > 0;
  return [
    searched
      ? `你是台灣國內旅遊攻略編輯。以下是 ${taipeiToday()} 的網路搜尋結果，請優先依據這些資料，為國內旅客整理一份台灣旅遊攻略；搜尋結果沒有提到的，再依你所知補充。`
      : "你是台灣國內旅遊攻略編輯。請依你所知，為國內旅客整理一份台灣旅遊攻略。",
    ...(searched ? ["", "＝＝ 網路搜尋結果 ＝＝", searchContext(found), "＝＝ 搜尋結果結束 ＝＝", ""] : []),
    `目的地：${where}`,
    `天數：${i.days} 天`,
    `預算：每人每天約新台幣 ${i.budget} 元（不含往返交通）`,
    "",
    "要求：",
    "- 全部使用繁體中文（台灣用語），價格一律用新台幣。",
    "- 怎麼到這裡（getting_there）：分別說明從台北、台中、高雄出發，搭高鐵、台鐵、客運或自行開車到這裡的方式、大約時間與費用；離島要寫船班或航班。",
    "- 交通與預約須知（booking）：高鐵、台鐵、客運的訂票方式與熱門時段提醒；需要事先預約或申請的景點、步道、入山入園申請、",
    "  熱門餐廳與露營區；連假與寒暑假的人潮、塞車與管制提醒。並提醒以官方公告為準。",
    "- 預算請說明每人每天的大約範圍（住宿、餐飲、當地交通、門票）。",
    `- 每日行程剛好 ${i.days} 天。`,
    "- 每天都要有推薦行程路線（route）：依參觀順序列出 3～6 個地點，第一個是當天的出發點（例如車站或住宿區域）。",
    "- 路線中每個地點的 transport 寫「從上一個地點怎麼到這裡」：交通工具（公車路線、台鐵、步行、開車或騎機車）、大約時間，可以的話加上大約費用；第一個地點的 transport 留空字串。",
    "- 安排順路的路線，不要來回折返。",
    "- 路線中每個地點加上 lat、lng（大約的緯度、經度，數字）；不確定座標時填 null。",
    "- 每天推薦 2～3 個用餐選擇（eats），至少 1 個是小吃（攤販、市場、夜市攤位、老店），其餘是餐廳；選在當天路線附近。",
    "  每一個都必須是特定的一家店：寫出正式店名（連鎖店寫出分店名），不可以寫「某某夜市的小吃攤」「附近的牛肉麵店」這類泛稱。",
    "  小吃也要是有名字的特定店家或攤位。只選知名、經營多年、旅客常去的店，不確定是否存在的店不要寫。",
    "  kind 只能是「餐廳」或「小吃」；meal 寫早餐、午餐、晚餐、點心或宵夜；價位寫每人大約多少新台幣。",
    searched
      ? "- 搜尋結果可能不完整，價格、票價、營業時間、預約規定等容易變動的資訊，請寫「約」或註明「出發前請確認」。"
      : "- 你沒有上網查證，價格、票價、營業時間、預約規定等容易變動的資訊，請寫「約」或註明「出發前請確認」。",
    "- 推薦住宿（hotels）列 3～4 家，價位由低到高涵蓋不同等級，並至少 1 家符合上面的每日預算；",
    "  每一家都必須是特定的一家住宿：寫出正式名稱（連鎖飯店寫分館名），不可以寫「車站附近的商務旅館」這類泛稱。",
    "  只選合法登記、知名、營業多年、旅客常住的住宿，不確定是否存在的不要寫。tier 只能是經濟、中價、高級；",
    "  type 寫飯店、旅館、民宿、青年旅館或露營區；price 寫每晚每房大約多少新台幣（平日與假日不同時都寫）。",
    "- 必買伴手禮（souvenirs）列 4～6 樣這裡的特色伴手禮，類型盡量不同；kind 只能是糕餅點心、農特產、茶與飲品、工藝品、文創。",
    "  where 寫出買得到的特定店家、老店或市場名稱（連鎖店寫分店），不可以寫「超市」「便利商店」「老街都有」這類泛稱。",
    "- 必去景點（attractions）列 4～8 個，每個都要有：中文名稱、英文名稱、2～3 句介紹，",
    "  以及大約的開放時間、門票、建議停留時間、小提醒（不知道的欄位填空字串，不要猜）。",
    "- 不確定的店家或景點不要寫，不要編造。",
    "- 不要寫任何網址。",
    "",
    "只輸出一個 JSON 物件，不要加任何說明文字或 Markdown，欄位如下：",
    "{",
    '  "county": "縣市",',
    '  "area": "地區（多個地區用、分隔）",',
    '  "days": 天數（整數）,',
    '  "season": "適合季節與原因",',
    '  "budget": "預算範圍說明",',
    '  "getting_there": "從台北、台中、高雄怎麼到這裡",',
    '  "itinerary": [{',
    '    "day": 1,',
    '    "plan": "當天行程重點摘要",',
    '    "route": [',
    '      { "place": "出發點", "lat": 23.99, "lng": 121.6, "transport": "" },',
    '      { "place": "第一個景點", "lat": 24.0, "lng": 121.6, "transport": "從上一個地點怎麼到這裡，例如：搭台灣好行某線到某站，約 20 分鐘，約 50 元" }',
    '    ],',
    '    "eats": [{',
    '      "kind": "餐廳或小吃", "meal": "午餐", "name": "店名（正式名稱，連鎖店寫分店）",',
    '      "cuisine": "料理類型", "signature": "招牌菜", "price": "每人約多少", "area": "所在區域或靠近哪個景點",',
    '      "hours": "大約營業時間", "intro": "一句話介紹"',
    '    }]',
    '  }],',
    '  "transport": "當地交通：公車、台灣好行、租機車或汽車、自行車等",',
    '  "lodging": "住宿區域建議",',
    '  "hotels": [{',
    '    "name": "住宿正式名稱", "tier": "經濟、中價或高級", "type": "飯店",',
    '    "area": "所在區域", "station": "最近的車站或交通方式", "price": "每晚每房約多少",',
    '    "why": "一句話：為什麼推薦、適合什麼樣的旅客", "highlights": ["特色，2～4 個"], "tips": "小提醒（例如假日加價、停車、訂房建議）"',
    '  }],',
    '  "food": ["必吃美食"],',
    '  "souvenirs": [{',
    '    "kind": "糕餅點心、農特產、茶與飲品、工藝品或文創", "name": "品名", "brand": "品牌或店名",',
    '    "why": "一句話：特色、為什麼值得買", "where": "特定店家或市場名稱（分店）", "price": "大約多少元",',
    '    "tips": "小提醒（例如保存期限、要不要預訂、公休日）"',
    '  }],',
    '  "attractions": [{',
    '    "name": "中文名稱", "name_en": "英文名稱",',
    '    "intro": "2～3 句介紹：特色、為什麼值得去",',
    '    "hours": "大約開放時間", "ticket": "大約門票", "duration": "建議停留時間", "tips": "小提醒"',
    '  }],',
    '  "booking": "交通與預約須知",',
    '  "notes": "注意事項：天氣、安全、禮儀、環境保護"',
    "}",
  ].join("\n");
}

// ---- 整理 Gemini 回傳的內容 ----
function text(v: unknown, max: number): string {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

function textList(v: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(v)) return [];
  return v.map((x) => text(x, maxLen)).filter(Boolean).slice(0, maxItems);
}

function parseModelJson(raw: string): Record<string, unknown> | null {
  const cleaned = raw.replace(/```(?:json)?/gi, "");
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    const value = JSON.parse(cleaned.slice(start, end + 1));
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

// ---- 路線圖座標 ----
// AI 估計的座標，只接受台灣範圍內的數字（含金門、馬祖、澎湖、綠島、蘭嶼）
function coord(lat: unknown, lng: unknown): { lat?: number; lng?: number } {
  const a = Number(lat), b = Number(lng);
  if (lat == null || lng == null || !Number.isFinite(a) || !Number.isFinite(b)) return {};
  if (a < 21.8 || a > 26.5 || b < 118 || b > 122.2) return {};
  return { lat: Math.round(a * 1e5) / 1e5, lng: Math.round(b * 1e5) / 1e5 };
}

function km(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const r = Math.PI / 180;
  const x = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 +
    Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(x));
}

// 移除明顯錯誤的座標：離所有地點的中位數位置超過 300 公里的，視為 AI 估錯
function dropOutliers(days: { route: { lat?: number; lng?: number }[] }[]): void {
  const pts = days.flatMap((d) => d.route).filter((r) => r.lat != null && r.lng != null) as { lat: number; lng: number }[];
  if (pts.length < 3) return;
  const mid = (xs: number[]) => xs.sort((p, q) => p - q)[Math.floor(xs.length / 2)];
  const center = { lat: mid(pts.map((p) => p.lat)), lng: mid(pts.map((p) => p.lng)) };
  for (const d of days) {
    for (const r of d.route) {
      if (r.lat != null && r.lng != null && km(center, r as { lat: number; lng: number }) > 300) {
        delete r.lat;
        delete r.lng;
      }
    }
  }
}

// ---- 每天的推薦餐廳與小吃 ----
const MEALS = ["早餐", "午餐", "晚餐", "點心", "宵夜"];

// 店名必須是特定店家：含「某」、「附近」這類字眼，或整個名稱只是「小吃攤」「麵店」這類泛稱的都不要
// 台灣很多正式店名本身就以「麵店」「餐廳」結尾（例如某某家牛肉麵店），所以只擋整個名稱都是泛稱的
const VAGUE_NAME = /某|附近|周邊|一帶|各式|各種|等店|們$|^(當地|在地|路邊|知名|傳統|老牌|特色|人氣)?(的)?(小吃攤|攤販|攤位|小吃店|小吃街|美食街|餐廳|食堂|牛肉麵店|麵店|早餐店|咖啡廳|酒吧|夜市|市場|海產店|熱炒店)$/;

// ---- 推薦住宿 ----
const TIERS = ["經濟", "中價", "高級"];
const STAY_TYPES = ["飯店", "旅館", "民宿", "青年旅館", "露營區"];
// 住宿名稱也必須是特定的一家：含「某、附近」這類字眼，或只是「商務飯店」「青年旅館」這種泛稱的都不要
const VAGUE_STAY = /某|附近|周邊|一帶|各式|各種|等住宿|^(平價|經濟|商務|高級|豪華|連鎖|日式|景觀|溫泉)?(飯店|酒店|旅館|民宿|青年旅館|露營區|旅店)$/;

function readHotels(v: unknown) {
  if (!Array.isArray(v)) return [];
  const order = (t: string) => (TIERS.indexOf(t) + 4) % 4;
  return v.map((h: any) => {
    const tier = text(h?.tier, 10);
    const type = text(h?.type, 10);
    return {
      name: text(h?.name, 100),
      tier: TIERS.includes(tier) ? tier : "",
      type: STAY_TYPES.includes(type) ? type : "",
      area: text(h?.area, 120),
      station: text(h?.station, 120),
      price: text(h?.price, 120),
      why: text(h?.why, 300),
      highlights: textList(h?.highlights, 4, 40),
      tips: text(h?.tips, 200),
    };
  })
    .filter((h) => h.name.length >= 2 && !VAGUE_STAY.test(h.name))
    .slice(0, 4)
    // 依經濟 → 中價 → 高級排列
    .sort((a, b) => order(a.tier) - order(b.tier));
}

// ---- 必買伴手禮 ----
const GIFT_KINDS = ["糕餅點心", "農特產", "茶與飲品", "工藝品", "文創"];
// 「哪裡買」寫成泛稱時清掉（不顯示地圖連結），伴手禮本身保留
const VAGUE_WHERE = /^(各大|一般|當地)?(超市|超級市場|便利商店|超商|商店|市場|老街|夜市|百貨公司|車站|紀念品店|伴手禮店)$|都有|隨處|到處|各大|附近/;

function readSouvenirs(v: unknown) {
  if (!Array.isArray(v)) return [];
  return v.map((x: any) => {
    const kind = text(x?.kind, 10);
    const where = text(x?.where, 120);
    return {
      kind: GIFT_KINDS.includes(kind) ? kind : "",
      name: text(x?.name, 80),
      brand: text(x?.brand, 120),
      why: text(x?.why, 300),
      where: VAGUE_WHERE.test(where) ? "" : where,
      price: text(x?.price, 120),
      tips: text(x?.tips, 200),
    };
  })
    .filter((x) => x.name.length >= 2)
    .slice(0, 6);
}

function isSpecificShop(name: string): boolean {
  return name.length >= 2 && !VAGUE_NAME.test(name);
}

function readEats(v: unknown) {
  if (!Array.isArray(v)) return [];
  return v.map((e: any) => {
    const kindRaw = text(e?.kind, 10);
    const meal = text(e?.meal, 10);
    return {
      kind: kindRaw.includes("小吃") ? "小吃" : "餐廳",
      meal: MEALS.includes(meal) ? meal : "",
      name: text(e?.name, 100),
      cuisine: text(e?.cuisine, 60),
      signature: text(e?.signature, 120),
      price: text(e?.price, 80),
      area: text(e?.area, 120),
      hours: text(e?.hours, 100),
      intro: text(e?.intro, 300),
    };
  }).filter((e) => e.name && isSpecificShop(e.name)).slice(0, 4);
}

// ---- 必去景點：介紹、相關資訊與照片 ----
type Photo = { url: string; page_url: string; page_title: string; lang: string };
type Spot = {
  name: string; name_en: string; intro: string;
  hours: string; ticket: string; duration: string; tips: string; photo?: Photo;
};

function readSpots(v: unknown): Spot[] {
  if (!Array.isArray(v)) return [];
  return v.map((a: any): Spot => {
    // 舊格式（只有名稱的字串）也接受
    if (typeof a === "string") a = { name: a };
    return {
      name: text(a?.name, 100),
      name_en: text(a?.name_en, 100),
      intro: text(a?.intro, 600),
      hours: text(a?.hours, 200),
      ticket: text(a?.ticket, 200),
      duration: text(a?.duration, 100),
      tips: text(a?.tips, 300),
    };
  }).filter((a) => a.name).slice(0, 8);
}

// 從維基百科找景點照片：照片有明確出處（維基共享資源），不需要金鑰。
// 先用英文名稱查英文維基（條目名稱最準確，也最常有照片），連結改用對應的中文條目；
// 沒有英文名稱或找不到時，再用「中文名稱＋地區」查中文維基。
const WIKI_HEADERS = {
  "User-Agent": "TaiwanTravelGuideDemo/1.0 (Supabase Edge Function)",
  "Api-User-Agent": "TaiwanTravelGuideDemo/1.0 (Supabase Edge Function)",
};

async function wikiLookup(lang: string, query: string, signal: AbortSignal): Promise<Photo | null> {
  if (!query) return null;
  const url = `https://${lang}.wikipedia.org/w/api.php?action=query&format=json&formatversion=2` +
    `&generator=search&gsrnamespace=0&gsrlimit=1&gsrsearch=${encodeURIComponent(query)}` +
    `&prop=pageimages|info|langlinks&piprop=thumbnail&pithumbsize=800&inprop=url&lllang=zh&redirects=1`;
  const r = await fetch(url, { headers: WIKI_HEADERS, signal });
  if (!r.ok) return null;
  const page = (await r.json())?.query?.pages?.[0];
  const src = page?.thumbnail?.source;
  const pageUrl = page?.fullurl;
  // 維基共享資源的照片網址（upload 或 thumb 主機）
  if (typeof src !== "string" || !/^https:\/\/(upload|thumb)\.wikimedia\.org\//.test(src)) return null;
  if (typeof pageUrl !== "string" || !pageUrl.startsWith(`https://${lang}.wikipedia.org/`)) return null;
  // 英文條目有對應的中文條目時，連到中文維基（台灣正體）
  const zhTitle = lang === "en" ? page?.langlinks?.[0]?.title : null;
  if (typeof zhTitle === "string" && zhTitle) {
    return {
      url: src.slice(0, 1000),
      page_url: ("https://zh.wikipedia.org/zh-tw/" + encodeURIComponent(zhTitle.replace(/ /g, "_"))).slice(0, 1000),
      page_title: text(zhTitle, 200),
      lang: "zh",
    };
  }
  return {
    url: src.slice(0, 1000),
    page_url: (lang === "zh" ? pageUrl.replace("/wiki/", "/zh-tw/") : pageUrl).slice(0, 1000),
    page_title: text(page?.title, 200),
    lang,
  };
}

async function addPhotos(spots: Spot[], city: string, budgetMs: number): Promise<void> {
  if (budgetMs < 3_000) return;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), Math.min(8_000, budgetMs));
  try {
    await Promise.all(spots.map(async (s) => {
      try {
        s.photo = (await wikiLookup("en", s.name_en, ac.signal)) ??
          (await wikiLookup("zh", `${s.name} ${city}`, ac.signal)) ??
          undefined;
      } catch (e) {
        console.error("找景點照片失敗", s.name, e);
      }
    }));
  } finally {
    clearTimeout(timer);
  }
  for (const s of spots) if (!s.photo) delete s.photo;
}

// 沒有上網查證時，提供固定、可靠的官方網站讓旅遊者自行確認
const OFFICIAL_SOURCES = [
  { title: "交通部觀光署 台灣觀光資訊網（景點、活動）", url: "https://www.taiwan.net.tw/" },
  { title: "交通部中央氣象署（天氣、颱風、豪雨特報）", url: "https://www.cwa.gov.tw/" },
  { title: "台灣高鐵（時刻表、訂票）", url: "https://www.thsrc.com.tw/" },
  { title: "國營臺灣鐵路公司（時刻表、訂票）", url: "https://www.railway.gov.tw/" },
];

// 依序嘗試的模型；免費版不同模型的額度與忙碌程度不同
// 每個模型最多等多久（毫秒）
const FIRST_MODEL_WAIT = 100_000;
const OTHER_MODEL_WAIT = 60_000;

// 回應快的 Flash-Lite 放前面：實測大部分攻略最後都是 Flash-Lite 寫的，
// Flash 常常忙碌或逾時，先試它會白等最多 40 秒
const MODELS = ["gemini-3.5-flash-lite", "gemini-flash-lite-latest", "gemini-3.5-flash", "gemini-flash-latest"];

function taipeiToday(): string {
  // sv-SE 的日期格式剛好是 YYYY-MM-DD
  return new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Taipei" });
}

// Gemini 的回覆裡是否有讀得懂的 JSON
function replyIsReadable(detail: string): boolean {
  try {
    const parts = JSON.parse(detail)?.candidates?.[0]?.content?.parts ?? [];
    return parseModelJson(parts.map((p: { text?: string }) => p?.text ?? "").join("")) !== null;
  } catch {
    return false;
  }
}

// ---- 主程式 ----
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "只接受 POST" }, 405);

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return json({ error: "資料格式錯誤" }, 400);
  }
  // 名稱大小寫有分別；後台存成小寫時也能讀到
  const apiKey = Deno.env.get("GEMINI_API_KEY") || Deno.env.get("gemini_api_key");
  const searchKey = Deno.env.get("TAVILY_API_KEY") || Deno.env.get("tavily_api_key") || "";
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!apiKey) return json({ error: "伺服器尚未設定 GEMINI_API_KEY" }, 500);
  if (!supabaseUrl || !serviceKey) return json({ error: "伺服器缺少 Supabase 設定" }, 500);
  const dbHeaders = { "Content-Type": "application/json", apikey: serviceKey, Authorization: `Bearer ${serviceKey}` };

  // 重新產生既有的攻略：用當初的條件重新搜尋、重寫，網址不變
  const regenId = typeof (raw as any)?.regenerate_id === "string" ? (raw as any).regenerate_id : "";
  let input: Input | string;
  if (regenId) {
    if (!/^[0-9a-f-]{36}$/i.test(regenId)) return json({ error: "攻略編號不正確" }, 400);
    if (!searchKey) return json({ error: "伺服器尚未設定搜尋金鑰（TAVILY_API_KEY），不重新產生" }, 503);
    const old = await fetch(
      `${supabaseUrl}/rest/v1/tw_guides?id=eq.${regenId}&select=req_county,req_area,req_days,req_budget_twd,compiled_on`,
      { headers: dbHeaders },
    );
    const rows = old.ok ? await old.json() : null;
    const o = Array.isArray(rows) ? rows[0] : null;
    if (!o) return json({ error: "找不到這篇攻略" }, 404);
    const ageDays = (Date.parse(taipeiToday()) - Date.parse(o.compiled_on)) / 86_400_000;
    if (!(ageDays >= REFRESH_DAYS)) {
      return json({ error: `這篇攻略在 ${REFRESH_DAYS} 天內已經更新過（${o.compiled_on}），不重新產生` }, 409);
    }
    input = readInput({ county: o.req_county, area: o.req_area ?? "", days: o.req_days, budget: o.req_budget_twd });
  } else {
    input = readInput(raw);
  }
  if (typeof input === "string") return json({ error: input }, 400);

  // 沒有輸入地區：先推薦 5 個地區的行程，讓旅遊者挑一個再產生完整攻略（不存進資料表）
  // 重新產生一律產生完整攻略
  const suggest = !input.area && !regenId;

  // 先上網搜尋（推薦地區模式不搜尋，節省額度）
  const startedAt = Date.now();
  const found = !suggest && searchKey ? await searchWeb(searchKey, input) : [];
  const searched = found.length >= 3;
  const preferred = Deno.env.get("GEMINI_MODEL");
  const models = preferred ? [preferred, ...MODELS.filter((m) => m !== preferred)] : MODELS;

  // 1. 呼叫 Gemini（不使用 Google 搜尋），要求直接回傳 JSON
  let gemini: Response | null = null;
  let model = "";
  let detail = "";
  // Supabase 的請求上限是 150 秒：總共最多 120 秒。
  // 第一個模型最多等 100 秒：實測它能正常回應，只是寫長篇攻略（例如 3 天）需要比較久；
  // 它忙碌時通常馬上回 503，後面的模型（每個最多 60 秒）就能用剩下的時間。
  const deadline = startedAt + 120_000;
  for (const [index, m] of models.entries()) {
    const remaining = deadline - Date.now();
    if (remaining < 5_000) break;
    model = m;
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), Math.min(index === 0 ? FIRST_MODEL_WAIT : OTHER_MODEL_WAIT, remaining));
    try {
      gemini = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`,
        {
          method: "POST",
          signal: ac.signal,
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: suggest ? buildSuggestPrompt(input) : buildPrompt(input, searched ? found : []) }] }],
            // 攻略內容很長（加上搜尋結果時更長），放寬輸出長度，避免 JSON 被截斷
            generationConfig: { responseMimeType: "application/json", maxOutputTokens: 32768 },
          }),
        },
      );
    } catch (e) {
      clearTimeout(timer);
      console.error("Gemini 連線失敗或逾時", m, e);
      gemini = null;
      continue;
    }
    if (gemini.ok) {
      // 回應內容也要在時限內讀完，所以先讀成文字再清除計時器
      try {
        detail = await gemini.text();
      } catch (e) {
        clearTimeout(timer);
        console.error("讀取 Gemini 回應逾時", m, e);
        gemini = null;
        continue;
      }
      clearTimeout(timer);
      // AI 偶爾回傳壞掉的 JSON：時間還夠就換下一個模型再試一次
      if (replyIsReadable(detail) || deadline - Date.now() < 20_000) break;
      console.error("AI 回傳的內容無法解析，改用下一個模型", m, detail.length);
      continue;
    }
    clearTimeout(timer);
    detail = await gemini.text();
    console.error("Gemini 回傳錯誤", m, gemini.status, detail);
    // 模型忙碌、已停用或額度用完時換下一個模型；其他錯誤（例如金鑰無效）直接停止
    if (![404, 429, 500, 503].includes(gemini.status)) break;
  }
  if (!gemini) return json({ error: "AI 回應太慢或無法連線，請稍後再試" }, 504);
  if (!gemini.ok) {
    if (gemini.status === 429) {
      return json({ error: "AI 免費額度暫時用完，請稍後再試" }, 429);
    }
    // 只回傳錯誤代碼（例如 400 INVALID_ARGUMENT、404 NOT_FOUND），方便判斷原因；不回傳金鑰或詳細內容
    let code = "";
    try {
      const s = JSON.parse(detail)?.error?.status;
      if (typeof s === "string" && /^[A-Z_]{1,40}$/.test(s)) code = " " + s;
    } catch { /* 不是 JSON 時只回傳 HTTP 狀態 */ }
    const hint = gemini.status === 404
      ? "找不到 AI 模型，請檢查 GEMINI_MODEL"
      : gemini.status === 503
        ? "AI 目前太忙碌，請稍後再試"
        : gemini.status === 400 || gemini.status === 401 || gemini.status === 403
          ? "AI 金鑰無效或沒有權限，請檢查 Gemini API 金鑰"
          : "AI 服務發生錯誤，請稍後再試";
    return json({ error: `${hint}（Gemini ${gemini.status}${code}）` }, 502);
  }

  let data: any;
  try {
    data = JSON.parse(detail);
  } catch {
    return json({ error: "AI 回傳的內容格式不正確，請再試一次" }, 502);
  }
  const candidate = data?.candidates?.[0];
  const output = (candidate?.content?.parts ?? [])
    .map((p: { text?: string }) => p?.text ?? "")
    .join("");
  const g = parseModelJson(output);
  if (!g) {
    const reason = typeof candidate?.finishReason === "string" ? candidate.finishReason : "";
    console.error("無法解析 AI 回傳內容", reason, output.length, output.slice(0, 2000));
    return json({ error: `AI 回傳的內容格式不正確，請再試一次（${reason || "未知"}，${output.length} 字）` }, 502);
  }

  if (suggest) {
    const areas = readSuggestions(g, input);
    if (!areas.length) return json({ error: "AI 沒有推薦地區，請再試一次" }, 502);
    return json({
      mode: "suggest",
      county: text(g.county, 50) || input.county,
      days: input.days,
      budget: input.budget,
      model,
      areas,
    });
  }

  // 2. 整理成資料表的欄位，並限制長度，避免超過資料表的 CHECK
  const itinerary = Array.isArray(g.itinerary)
    ? g.itinerary
        .map((d: any, idx: number) => ({
          day: Number.isInteger(d?.day) ? d.day : idx + 1,
          plan: text(d?.plan, 1000),
          // 推薦行程路線：每個地點與「從上一個地點怎麼到這裡」的交通方式
          route: Array.isArray(d?.route)
            ? d.route
                .map((r: any) => ({
                  place: text(r?.place, 100),
                  ...coord(r?.lat, r?.lng),
                  transport: text(r?.transport, 300),
                }))
                .filter((r: { place: string }) => r.place)
                .slice(0, 10)
            : [],
          // 推薦餐廳與小吃
          eats: readEats(d?.eats),
        }))
        .filter((d: { plan: string; route: unknown[]; eats: unknown[] }) => d.plan || d.route.length || d.eats.length)
        .slice(0, 14)
    : [];

  dropOutliers(itinerary);

  // 必去景點：加上維基百科照片（最多再花 10 秒，不超過 Supabase 的時間上限）
  const spots = readSpots(g.attractions);
  await addPhotos(spots, text(g.area, 100) || input.area || input.county, 140_000 - (Date.now() - startedAt) - 5_000);

  const row = {
    req_county: input.county,
    req_area: input.area,
    req_days: input.days,
    req_budget_twd: input.budget,
    county: text(g.county, 50) || input.county,
    area: text(g.area, 100) || input.area || "",
    days: input.days,
    season: text(g.season, 500),
    budget: text(g.budget, 1000),
    getting_there: text(g.getting_there, 3000),
    itinerary,
    transport: text(g.transport, 3000),
    lodging: text(g.lodging, 2000),
    food: textList(g.food, 20, 200),
    attractions: spots,
    hotels: readHotels(g.hotels),
    souvenirs: readSouvenirs(g.souvenirs),
    booking: text(g.booking, 3000),
    notes: text(g.notes, 3000),
    // 有上網搜尋：資料來源是搜尋到的網頁（依相關度取前 10 個），再附上官方查證網站
    sources: searched
      ? [...found.slice().sort((a, b) => b.score - a.score).slice(0, 10).map((f) => ({ title: f.title, url: f.url })), ...OFFICIAL_SOURCES]
      : OFFICIAL_SOURCES,
    web_verified: searched,
    compiled_on: taipeiToday(),
    model: model.slice(0, 100),
  };

  // 3. 用 service_role 寫入資料表（重新產生時更新同一筆，網址不變）
  const insert = regenId
    ? await fetch(`${supabaseUrl}/rest/v1/tw_guides?id=eq.${regenId}&select=id`, {
        method: "PATCH",
        headers: { ...dbHeaders, Prefer: "return=representation" },
        body: JSON.stringify(row),
      })
    : await fetch(`${supabaseUrl}/rest/v1/tw_guides?select=id`, {
        method: "POST",
        headers: { ...dbHeaders, Prefer: "return=representation" },
        body: JSON.stringify(row),
      });
  if (!insert.ok) {
    console.error("寫入攻略失敗", insert.status, await insert.text());
    return json({ error: "攻略產生了，但儲存失敗，請稍後再試" }, 500);
  }
  const saved = await insert.json();
  return json({ id: saved?.[0]?.id ?? null, web_verified: searched, regenerated: !!regenId });
});
