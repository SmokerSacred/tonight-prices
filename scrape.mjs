import { chromium } from 'playwright';
import { readFile, writeFile } from 'node:fs/promises';
import { norm, searchTerm, price, isGame, merge, sane, isoDate } from './lib.mjs';

const STORE = 'https://store.playstation.com';
const MAX_PAGES = Number(process.env.MAX_PAGES ?? 12);
const MAX_LOOKUPS = Number(process.env.MAX_LOOKUPS ?? 600);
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
      if (++misses >= 4) throw new Error('Sony stopped answering. Keeping the old file.', { cause: e });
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

const watch = await load('watch.json', []);
const watchKeys = new Set(watch.map(norm));
for (const r of ['us', 'in']) {
  for (const name of watch) {
    const k = norm(name);
    (await tiles(`${STORE}/en-${r}/search/${encodeURIComponent(name.replace(/[:.]/g, ''))}`)).filter((t) => norm(t.name) === k).forEach((t) => add(r, t));
    if (!games.get(k)?.[r]) console.log(r, 'watch game not found:', name);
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
if (!sane([...games.values()], watchKeys)) { console.error('Too few games found. Keeping the old file.'); process.exit(1); }

for (const g of games.values()) {
  if (!watchKeys.has(g.k)) continue;
  for (const r of ['us', 'in']) {
    const before = prev?.games.find((x) => x.k === g.k)?.[r];
    if (!g[r] || g[r].now >= g[r].was || (before?.now === g[r].now && before.ends >= today)) continue; // no sale, or end date already known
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
  .filter((k) => watchKeys.has(k) || usd(k).now <= 30)
  // Bigger games first: full price is a fair stand-in until every deal has been looked up.
  .sort((a, b) => watchKeys.has(b) - watchKeys.has(a) || usd(b).was - usd(a).was).slice(0, MAX_LOOKUPS);
for (const k of todo) {
  let hit = [], failed = false;
  for (const term of new Set([searchTerm(names.get(k)), k])) {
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
await writeFile('facts.json', JSON.stringify(facts));

const rates = (await getJson('https://open.er-api.com/v6/latest/USD'))?.rates;
const next = merged;
next.updated = new Date().toISOString();
next.inr = rates?.INR ?? prev?.inr ?? 93;
for (const g of next.games) {
  if (watchKeys.has(g.k)) g.watch = true;
  if (facts[g.k]?.n) g.f = { ...facts[g.k], at: undefined };
}
await writeFile('data.json', JSON.stringify(next));
console.log('games', next.games.length, 'watch', next.games.filter((g) => g.watch).length);
