import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { norm, searchTerm, read, readPage, merge, sane, growCatalog, REGIONS } from './lib.mjs';

const num = (name, d) => Number(process.env[name] ?? d);
const MAX_PAGES = num('MAX_PAGES', 30), MAX_CHECKS = num('MAX_CHECKS', 15), MAX_LOOKUPS = num('MAX_LOOKUPS', 200), MAX_DEEP = num('MAX_DEEP', 200), MAX_DATES = num('MAX_DATES', 25);
const DAY = 864e5, NOW = Date.now(), today = new Date().toISOString().slice(0, 10);
const load = (f, d) => readFile(f, 'utf8').then(JSON.parse, (e) => { if (e.code === 'ENOENT') return d; throw e; });
const save = (f, x) => writeFile(f, JSON.stringify(x));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const old = (at, days) => !at || NOW - at > days * DAY;
const get = async (url, pause, { headers, as = 'json' } = {}) => {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { headers, signal: AbortSignal.timeout(25000) });
      if (r.ok) { const out = await r[as](); await sleep(pause); return out; }
    } catch { /* retried below */ }
    await sleep(4000 * (i + 1));
  }
  return null;
};

// The two small requests Sony's own store page makes. The long codes name the request; if Sony retires one, every region
// comes back empty, sane() stops the run, and the old prices stay up.
const SEARCH = '4df6284f982e57bec70f23c77e2c219dc792eb19af7fb3d3a81767aa3f1958aa', LIST = '88c0b9a1273c6d320c51cd73e390924e21ae28bf09f01cde8b84b1034b16cd03';
// Sony's own lists, 100 games a page: every PS5 game, every PS4 game, everything on sale. Free games are only found by most downloaded.
const PS5 = '4cbf39e2-5749-4970-ba81-93a489e4570c', PS4 = '44d8bb20-653e-431e-8ad0-c0a365f68d2f', DEALS = '3f772501-f6f8-49b7-abac-874a88ca4897';
const LISTS = [[PS5, 'sales30', MAX_PAGES], [PS4, 'sales30', MAX_PAGES], [DEALS, 'sales30', MAX_PAGES]], FREE = [[PS5, 'downloads30', 5], [PS4, 'downloads30', 5]];
const sony = (r, name, variables, hash) => get(
  `https://web.np.playstation.com/api/graphql/v1/op?operationName=${name}&variables=${encodeURIComponent(JSON.stringify(variables))}&extensions=${encodeURIComponent(JSON.stringify({ persistedQuery: { version: 1, sha256Hash: hash } }))}`,
  1000, { headers: { 'content-type': 'application/json', 'x-psn-store-locale-override': `en-${r.toUpperCase()}` } });

await mkdir('regions', { recursive: true });
const facts = await load('facts.json', {}), names = await load('names.json', {}), prices = {};
let catalog = await load('catalog.json', { at: 0, games: {} });
// Two steps, so fresh prices do not wait for the slow part: 'prices' first, then 'facts' about the games.
const step = process.argv[2];
if (!['prices', 'facts'].includes(step)) throw new Error('Say which step: prices or facts');
const saveGames = async () => {
  const byId = new Map(Object.entries(facts).filter(([, f]) => f.id).map(([k, f]) => [f.id, k]));
  const games = [...new Set([...Object.values(prices).flatMap((r) => Object.keys(r.prices)), ...Object.keys(facts), ...Object.keys(names).filter((k) => names[k].free)])].filter((k) => names[k]).map((k) => {
    const { at, deep: _, about, like, ...f } = facts[k] ?? {}, { name, img, free } = names[k];
    return { k, name, img, free, about: about || undefined, f: f.n || f.psn ? { ...f, like: like?.map((id) => byId.get(id)).filter((x) => x && x !== k).slice(0, 15) } : undefined };
  });
  await save('games.json', { updated: new Date().toISOString(), games });
  for (const r of Object.keys(REGIONS)) await save(`regions/${r}.json`, prices[r]);
  await save('facts.json', facts); await save('names.json', names); await save('catalog.json', catalog);
  return games;
};

if (step === 'prices') {
if (old(catalog.at, 7)) {
  const popular = [];
  for (let n = 0; n < 5; n++) popular.push(...Object.values((await get(`https://steamspy.com/api.php?request=all&page=${n}`, 61000)) ?? {})); // one a minute allowed
  if (popular.length) catalog.at = NOW;
  catalog = growCatalog(catalog, popular, facts, names);
}

const sold = {}; // place on the best seller lists, so popular games are looked up first
let fresh = 0;
// Every store at once, each one request at a time with a pause in between.
await Promise.all(Object.keys(REGIONS).map(async (r) => {
  const found = {};
  let failed = 0;
  const add = (x) => {
    if (!x) return;
    names[x.k] ??= { name: x.name };
    names[x.k].img ??= x.img;
    if (!x.p) { names[x.k].free = true; return; }
    if (!found[x.k] || x.p.now < found[x.k].now) found[x.k] = x.p;
  };
  for (const [id, by, pages] of r === 'us' ? [...LISTS, ...FREE] : LISTS) for (let n = 0; n < pages && failed < 6; n++) {
    const s = await sony(r, 'categoryGridRetrieve', { id, pageArgs: { size: 100, offset: n * 100 }, sortBy: { name: by, isAscending: false }, filterBy: [], facetOptions: [] }, LIST);
    const list = s?.data?.categoryGridRetrieve?.products;
    if (!list) { failed++; continue; }
    failed = 0;
    for (const [i, p] of list.entries()) {
      const x = read(p, r, today);
      add(x);
      if (x && r === 'us') sold[x.k] = Math.min(sold[x.k] ?? Infinity, n * 100 + i);
    }
    if (list.length < 100) break;
  }
  // Loved games too old to be on those lists: a few searches a day, the longest unchecked first.
  const checks = Object.entries(catalog.games)
    .filter(([k, c]) => !found[k] && !(c.missing && !old(Date.parse(c.checked), 60))) // not on PlayStation: ask again in two months
    .sort(([, a], [, b]) => (a.checked ?? '').localeCompare(b.checked ?? '')).slice(0, MAX_CHECKS);
  for (const [k, c] of checks) {
    if (failed >= 6) break;
    const s = await sony(r, 'getSearchResults', { countryCode: r.toUpperCase(), languageCode: 'en', nextCursor: '', pageOffset: 0, pageSize: 24, searchTerm: searchTerm(c.name) }, SEARCH);
    const results = s?.data?.universalSearch?.results;
    if (!results) { failed++; continue; }
    failed = 0;
    results.map((p) => read(p, r, today)).filter((x) => x?.k === k).forEach(add);
    if (r === 'us') { c.checked = today; c.missing = found[k] || names[k] ? undefined : true; }
  }
  const before = await load(`regions/${r}.json`, null);
  const ok = sane(found);
  if (ok) fresh++;
  prices[r] = { ...before, currency: REGIONS[r], updated: ok ? new Date().toISOString() : before?.updated, prices: merge(before?.prices, ok ? found : {}, today) };
  console.log(r, ok ? 'ok' : 'TOO FEW, KEEPING OLD', Object.keys(found).length, 'now', Object.keys(prices[r].prices).length, 'on sale', Object.values(prices[r].prices).filter((p) => p.now < p.was).length);
}));
if (!fresh) { console.error('No store answered. Keeping the old files.'); process.exit(1); }
for (const k in names) names[k].sold = sold[k];
const rates = (await get('https://open.er-api.com/v6/latest/USD', 0))?.rates;
for (const r of Object.keys(REGIONS)) prices[r].perDollar = rates?.[REGIONS[r]] ?? prices[r].perDollar;
await saveGames();
process.exit(0);
}

for (const r of Object.keys(REGIONS)) prices[r] = await load(`regions/${r}.json`, { currency: REGIONS[r], prices: {} });

const steam = 'https://store.steampowered.com';
const usd = (k) => prices.us.prices[k];
const everywhere = new Set([...Object.values(prices).flatMap((r) => Object.keys(r.prices)), ...Object.keys(names).filter((k) => names[k].free)]);

// Players' ratings, tags and typical playtime: Steam search, then SteamSpy.
const todo = [...everywhere].filter((k) => old(facts[k]?.at, facts[k]?.n ? 90 : 30))
  // Known loved games first, then the best selling.
  .sort((a, b) => !!catalog.games[b] - !!catalog.games[a] || (names[a].sold ?? 1e9) - (names[b].sold ?? 1e9)).slice(0, MAX_LOOKUPS);
for (const k of todo) {
  let hit = catalog.games[k]?.id ? [{ id: catalog.games[k].id }] : [], failed = false;
  if (!hit.length) for (const term of new Set([searchTerm(names[k].name), k])) {
    const s = await get(`${steam}/api/storesearch/?cc=us&l=en&term=${encodeURIComponent(term)}`, 1500);
    failed ||= !s;
    hit = (s?.items ?? []).filter((i) => norm(i.name) === k).slice(0, 3);
    if (hit.length) break;
  }
  if (!hit.length && failed) continue; // try again tomorrow
  let best = null;
  for (const h of hit) {
    const d = await get(`https://steamspy.com/api.php?request=appdetails&appid=${h.id}`, 1100);
    const n = (d?.positive ?? 0) + (d?.negative ?? 0);
    if (n && (!best || n > best.n)) best = { id: h.id, n, pos: Math.round((100 * d.positive) / n), h: Math.round((d.median_forever ?? 0) / 60), tags: Object.keys(d.tags ?? {}).slice(0, 20) };
  }
  facts[k] = { ...facts[k], ...best, at: NOW };
}

// For games that could be recommended (liked on Steam, or not on Steam but priced like a full game): critics' score, PlayStation players' stars, a description, and what its players also play.
const deep = [...everywhere].filter((k) => old(facts[k]?.deep, 45) && facts[k] && (facts[k].n >= 2000 && facts[k].pos >= 75 || !facts[k].n && (catalog.games[k] || usd(k)?.was >= 15)))
  .sort((a, b) => !!catalog.games[b] - !!catalog.games[a] || (facts[b].n ?? 0) - (facts[a].n ?? 0)).slice(0, MAX_DEEP);
// Some publishers open with an advert in capitals: 'BIG DLC OUT NOW!! - The real text'.
const unescape = (s) => s.replace(/^[^a-z]{8,}?!+\s*[-–—]?\s*(?=[A-Z][a-z]|[A-Z] )/, '').replace(/<[^>]*>/g, '').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const fromSteam = async (f) => {
  if (!f.id) return true;
  const d = (await get(`${steam}/api/appdetails?appids=${f.id}&l=en&filters=basic,metacritic`, 1600))?.[f.id]?.data;
  const like = await get(`${steam}/recommended/morelike/app/${f.id}/`, 1500, { as: 'text' });
  if (d?.short_description) f.about = unescape(d.short_description);
  f.crit = d?.metacritic?.score ?? f.crit;
  if (like) f.like = [...new Set([...like.matchAll(/data-ds-appid="(\d+)"/g)].map((m) => Number(m[1])))].filter((id) => id !== f.id).slice(0, 40);
  return !!(d || like);
};
const fromSony = async (k, f) => {
  const page = usd(k) && await get(usd(k).url, 3000, { as: 'text' });
  if (!page) return;
  const { ps, psn, ends, genres } = readPage(page);
  if (psn) Object.assign(f, { ps, psn });
  if (usd(k).now < usd(k).was) usd(k).ends = ends;
  if (!f.tags?.length && genres.length) f.tags = genres;
};
for (const k of deep) {
  const [answered] = await Promise.all([fromSteam(facts[k]), fromSony(k, facts[k])]);
  if (answered) facts[k].deep = NOW; // otherwise Steam is not answering: try again tomorrow
}

// When each sale ends, for the most loved deals.
await Promise.all(Object.values(prices).map(async ({ prices: list }) => {
  const wanted = Object.keys(list).filter((k) => list[k].now < list[k].was && !list[k].ends && facts[k]?.pos >= 85 && facts[k].n >= 10000)
    .sort((a, b) => facts[b].n * facts[b].pos - facts[a].n * facts[a].pos).slice(0, MAX_DATES);
  for (const k of wanted) list[k].ends = readPage((await get(list[k].url, 3000, { as: 'text' })) ?? '').ends;
}));

const games = await saveGames();
console.log('catalog', Object.keys(catalog.games).length, 'looked up', todo.length, 'deep', deep.length, 'games', games.length, 'with critics', games.filter((g) => g.f?.crit).length, 'with stars', games.filter((g) => g.f?.psn).length, 'with links', games.filter((g) => g.f?.like?.length).length);
