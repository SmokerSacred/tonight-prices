import { chromium } from 'playwright';
import { readFile, writeFile } from 'node:fs/promises';
import { norm, searchTerm, price, isGame, merge, sane, isoDate, growCatalog } from './lib.mjs';

const STORE = 'https://store.playstation.com';
const MAX_PAGES = Number(process.env.MAX_PAGES ?? 12);
const MAX_LOOKUPS = Number(process.env.MAX_LOOKUPS ?? 300);
const MAX_CHECKS = Number(process.env.MAX_CHECKS ?? 90);
const DAY = 864e5;
const load = (f, d) => readFile(f, 'utf8').then(JSON.parse, (e) => { if (e.code === 'ENOENT') return d; throw e; });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getJson = async (url) => {
  for (let i = 0; i < 3; i++) {
    try { const r = await fetch(url, { signal: AbortSignal.timeout(20000) }); if (r.ok) return await r.json(); } catch { /* retried below */ }
    await sleep(3000 * (i + 1));
  }
  return null;
};

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
// A blank stands in for every picture: faster, and the page still keeps the picture's address.
const BLANK = Buffer.from('R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==', 'base64');
await context.route('**/*', (r) => {
  const t = r.request().resourceType();
  if (t === 'image') return r.fulfill({ contentType: 'image/gif', body: BLANK });
  return t === 'font' || t === 'media' ? r.abort() : r.continue();
});
const page = await context.newPage();
// One page at a time with a pause: Sony stops answering visitors that hurry.
const visit = async (url) => { await sleep(4000); await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 }); };

const TILE = 'a[data-telemetry-meta]';
let misses = 0;
async function tiles(url) {
    try {
      await visit(url);
      await page.waitForSelector(TILE, { timeout: 15000 });
      await page.waitForTimeout(700);
      misses = 0;
      return await page.evaluate((sel) => [...document.querySelectorAll(sel)].map((a) => {
        let m; try { m = JSON.parse(a.dataset.telemetryMeta); } catch { return null; }
        if (!m?.name || !m.price) return null;
        const box = a.closest('li') ?? a;
        const img = [...box.querySelectorAll('img')].map((x) => x.src).find((s) => s.startsWith('https://image.api.playstation.com'));
        return {
          name: m.name, base: m.price.base ?? m.price.basePrice, discount: m.price.discount ?? m.price.discountedPrice,
          plus: !!m.price.isTiedToSubscription, labels: box.innerText.split('\n').map((s) => s.trim()),
          url: a.href, img: img?.split('?')[0],
        };
      }).filter(Boolean), TILE);
    } catch (e) {
      if (++misses >= 6) throw new Error('Sony stopped answering. Keeping the old file.', { cause: e });
      return [];
    }
}

const today = new Date().toISOString().slice(0, 10);
const prev = await load('data.json', null);
const games = new Map();
const add = (r, t) => {
  if (!isGame(t)) return;
  const k = norm(t.name), now = price(t.discount || t.base), was = price(t.base) ?? now;
  const g = games.get(k) ?? { k, name: t.name.replace(/[™®©]/g, '').replace(/\s+/g, ' ').trim() };
  g.img ??= t.img;
  if (!g[r] || now < g[r].now) g[r] = { now, was, url: t.url, ed: t.name, seen: today, ps4: t.labels.includes('PS5') ? undefined : true };
  games.set(k, g);
};

// Loved games worth looking out for: grows weekly from the most owned games on Steam. A different part is checked each day.
let catalog = await load('catalog.json', { at: 0, games: {} });
if (Date.now() - catalog.at > 7 * DAY) {
  const popular = [];
  for (let n = 0; n < 3; n++) {
    if (n) await sleep(61000); // their limit is one of these a minute
    popular.push(...Object.values((await getJson(`https://steamspy.com/api.php?request=all&page=${n}`)) ?? {}));
  }
  catalog = growCatalog(catalog, await load('seeds.json', []), popular);
  if (popular.length) catalog.at = Date.now();
}
const known = new Map((prev?.games ?? []).map((g) => [g.k, g]));
const checks = Object.entries(catalog.games)
  .filter(([, c]) => !(c.missing && Date.parse(today) - Date.parse(c.checked) < 60 * DAY)) // not on PlayStation: ask again in two months
  .sort(([, a], [, b]) => (a.checked ?? '').localeCompare(b.checked ?? '')).slice(0, MAX_CHECKS);

for (const r of ['us', 'in']) {
  for (const [k, c] of checks) {
    (await tiles(`${STORE}/en-${r}/search/${encodeURIComponent(searchTerm(c.name))}`)).filter((t) => norm(t.name) === k).forEach((t) => add(r, t));
  }
  // shortcut: only the first pages of the main sale list, raise MAX_PAGES if good deals go missing.
  await visit(`${STORE}/en-${r}/pages/deals`);
  await page.waitForSelector('a[href*="/category/"]', { timeout: 30000 });
  const sale = await page.evaluate(() => document.querySelector('a[href*="/category/"]').href.replace(/\/\d+$/, ''));
  let n = 1;
  for (; n <= MAX_PAGES; n++) {
    const list = await tiles(`${sale}/${n}`);
    list.forEach((t) => add(r, t));
    if (list.length < 20) break;
  }
  console.log(r, 'sale pages read', n - 1, 'games so far', games.size);
}
if (!sane([...games.values()])) { console.error('Too few games found. Keeping the old file.'); process.exit(1); }
for (const [k, c] of checks) { c.checked = today; c.missing = games.has(k) || known.has(k) ? undefined : true; }
await writeFile('catalog.json', JSON.stringify(catalog));
console.log('catalog', Object.keys(catalog.games).length, 'checked today', checks.length, 'not on PlayStation', checks.filter(([, c]) => c.missing).length);

let dates = 40;

for (const g of games.values()) {
  if (!catalog.games[g.k]) continue;
  for (const r of ['us', 'in']) {
    const before = known.get(g.k)?.[r];
    if (!g[r] || g[r].now >= g[r].was || (before?.now === g[r].now && before.ends >= today)) continue; // no sale, or end date already known
    if (dates-- <= 0) break;
    try {
      await visit(g[r].url);
      await page.waitForFunction(() => /Offer ends/.test(document.body.innerText), null, { timeout: 10000 });
      g[r].ends = isoDate(r, await page.evaluate(() => document.body.innerText.match(/Offer ends (\d+\/\d+\/\d{4})/)?.[1]));
    } catch { /* end date is optional */ }
  }
}
await browser.close();

// Ratings, tags and typical playtime: Steam search, then SteamSpy. Cached because both are rate limited.
const facts = await load('facts.json', {});
const merged = merge(prev, { games: [...games.values()] }, today);
const all = new Map(merged.games.map((g) => [g.k, g]));
const usd = (k) => all.get(k).us ?? { now: all.get(k).in.now / 90, was: all.get(k).in.was / 90 };
const names = new Map(merged.games.map((g) => [g.k, g.name]));
const todo = [...names.keys()].filter((k) => !facts[k] || Date.now() - facts[k].at > (facts[k].n ? 90 : 30) * DAY)
  .filter((k) => catalog.games[k] || usd(k).now <= 30)
  // Bigger games first: full price is a fair stand-in until every deal has been looked up.
  .sort((a, b) => !!catalog.games[b] - !!catalog.games[a] || usd(b).was - usd(a).was).slice(0, MAX_LOOKUPS);
for (const k of todo) {
  let hit = catalog.games[k]?.id ? [{ id: catalog.games[k].id }] : [], failed = false;
  if (!hit.length) for (const term of new Set([searchTerm(names.get(k)), k])) {
    const s = await getJson(`https://store.steampowered.com/api/storesearch/?cc=us&l=en&term=${encodeURIComponent(term)}`);
    await sleep(1500);
    failed ||= !s;
    hit = (s?.items ?? []).filter((i) => norm(i.name) === k).slice(0, 3);
    if (hit.length) break;
  }
  if (!hit.length && failed) continue; // lookup failed, try again tomorrow
  let best = null;
  for (const h of hit) {
    const d = await getJson(`https://steamspy.com/api.php?request=appdetails&appid=${h.id}`);
    await sleep(1100);
    const n = (d?.positive ?? 0) + (d?.negative ?? 0);
    if (n && (!best || n > best.n)) best = { id: h.id, n, pos: Math.round((100 * d.positive) / n), h: Math.round((d.median_forever ?? 0) / 60), tags: Object.keys(d.tags ?? {}).slice(0, 20) };
  }
  facts[k] = { ...(best ?? {}), at: Date.now() };
}
console.log('looked up', todo.length, 'known', Object.values(facts).filter((f) => f.n).length);

// What each loved game is about, in the publisher's words unless there is a better line in blurbs.json.
const blurbs = Object.fromEntries(Object.entries(await load('blurbs.json', {})).map(([n, b]) => [norm(n), b]));
const undescribed = [...all.keys()].filter((k) => !blurbs[k] && facts[k]?.n >= 8000 && facts[k].pos >= 80 && facts[k].about === undefined).slice(0, 200);
for (const k of undescribed) {
  const d = await getJson(`https://store.steampowered.com/api/appdetails?appids=${facts[k].id}&l=en&filters=basic`);
  await sleep(1600);
  if (d) facts[k].about = d[facts[k].id]?.data?.short_description?.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'") ?? '';
}
await writeFile('facts.json', JSON.stringify(facts));

const rates = (await getJson('https://open.er-api.com/v6/latest/USD'))?.rates;
const next = merged;
next.updated = new Date().toISOString();
next.inr = rates?.INR ?? prev?.inr ?? 93;
for (const g of next.games) {
  delete g.f;
  if (facts[g.k]?.n) g.f = { ...facts[g.k], at: undefined, about: undefined };
  g.about = blurbs[g.k] ?? (facts[g.k]?.about || undefined);
}
await writeFile('data.json', JSON.stringify(next));
console.log('games', next.games.length, 'described', next.games.filter((g) => g.about).length);
