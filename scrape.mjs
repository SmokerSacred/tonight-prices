import { chromium } from 'playwright';
import { readFile, writeFile } from 'node:fs/promises';
import { norm, searchTerm, price, isGame, mergeLows, sane, isoDate } from './lib.mjs';

const STORE = 'https://store.playstation.com';
const MAX_PAGES = Number(process.env.MAX_PAGES ?? 40);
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
const pages = await Promise.all(Array.from({ length: 4 }, () => context.newPage()));
const page = pages[0];
/** Run jobs four at a time, one browser tab each. */
const pool = async (jobs, fn) => {
  const queue = [...jobs];
  await Promise.all(pages.map(async (p) => { while (queue.length) await fn(p, queue.shift()); }));
};

const TILE = 'a[data-telemetry-meta]';
async function tiles(page, url) {
  for (let i = 0; i < 2; i++) {
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await page.waitForSelector(TILE, { timeout: 15000 });
      await page.waitForTimeout(700);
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
    } catch (e) { if (i) return []; }
  }
}

const games = new Map();
const add = (r, t) => {
  if (!isGame(t)) return;
  const k = norm(t.name), now = price(t.discount || t.base), was = price(t.base) ?? now;
  const g = games.get(k) ?? { k, name: t.name.replace(/[™®©]/g, '').replace(/\s+/g, ' ').trim() };
  g.img ??= t.img;
  if (!g[r] || now < g[r].now) g[r] = { now, was, url: t.url, ed: t.name, ps4: t.labels.includes('PS5') ? undefined : true };
  games.set(k, g);
};

const watch = await load('watch.json', []);
for (const r of ['us', 'in']) {
  await page.goto(`${STORE}/en-${r}/pages/deals`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('a[href*="/category/"]', { timeout: 30000 });
  await page.waitForTimeout(4000);
  const cats = await page.evaluate(() => [...new Set([...document.querySelectorAll('a[href*="/category/"]')].map((a) => a.href.replace(/\/\d+$/, '')))]);
  const seen = new Set();
  await pool(cats, async (p, c) => { for (let n = 1; n <= MAX_PAGES; n++) {
    const list = await tiles(p, `${c}/${n}`);
    const fresh = list.filter((t) => !seen.has(t.url));
    list.forEach((t) => { seen.add(t.url); add(r, t); });
    if (list.length < 20 || !fresh.length) break;
  } });
  console.log(r, 'categories', cats.length, 'tiles', seen.size);
  await pool(watch, async (p, name) => {
    const k = norm(name);
    (await tiles(p, `${STORE}/en-${r}/search/${encodeURIComponent(name.replace(/[:.]/g, ''))}`)).filter((t) => norm(t.name) === k).forEach((t) => add(r, t));
    if (!games.get(k)?.[r]) console.log(r, 'watch game not found:', name);
  });
}

const watchKeys = new Set(watch.map(norm));
await pool([...games.values()].filter((g) => watchKeys.has(g.k)), async (page, g) => {
  g.watch = true;
  for (const r of ['us', 'in']) if (g[r] && g[r].now < g[r].was) {
    try {
      await page.goto(g[r].url, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await page.waitForFunction(() => /Offer ends/.test(document.body.innerText), null, { timeout: 10000 });
      g[r].ends = isoDate(r, await page.evaluate(() => document.body.innerText.match(/Offer ends (\d+\/\d+\/\d{4})/)?.[1]));
    } catch { /* end date is optional */ }
  }
});
await browser.close();

// Ratings, tags and typical playtime: Steam search, then SteamSpy. Cached because both are rate limited.
const facts = await load('facts.json', {});
const usd = (k) => games.get(k).us ?? { now: games.get(k).in.now / 90, was: games.get(k).in.was / 90 };
const names = new Map([...games.values()].map((g) => [g.k, g.name]));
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
const prev = await load('data.json', null);
const next = mergeLows(prev, {
  updated: new Date().toISOString(),
  inr: rates?.INR ?? prev?.inr ?? 93,
  games: [...games.values()].map((g) => ({ ...g, f: facts[g.k]?.n ? { ...facts[g.k], at: undefined } : undefined })),
});
if (!sane(prev, next)) { console.error('Far fewer games than last time. Keeping the old file.'); process.exit(1); }
await writeFile('data.json', JSON.stringify(next));
console.log('games', next.games.length, 'us', next.games.filter((g) => g.us).length, 'in', next.games.filter((g) => g.in).length, 'watch', next.games.filter((g) => g.watch).length);
