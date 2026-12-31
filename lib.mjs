const NOISE = /\b(ps4|ps5|playstation( ?[45])?|version|for|edition|editions|standard|definitive|deluxe|digital|complete|royal|ultimate|gold|premium|goty|game of the year|directors cut|director s cut|remastered|remaster|enhanced|legendary|collection|bundle|redux|classic|20 year celebration|special|the|marvel s|marvels|marvel|tom clancy s|tom clancys)\b/g;
const ROMAN = { ii: '2', iii: '3', iv: '4' };

/** Same game, any edition or region, gives the same key. Kept in step with norm() in app/lib/logic.dart. */
export const norm = (s) => {
  const base = s.replace(/[™®©℠]/g, ' ').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[’']/g, ' ').replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(ii|iii|iv)\b/g, (r) => ROMAN[r]);
  return base.replace(NOISE, ' ').replace(/\s+/g, ' ').trim() || base.trim();
};

/** Store title without the parts Steam's search chokes on. */
export const searchTerm = (s) => s.replace(/[™®©℠]/g, '').replace(/\(.*?\)/g, ' ').replace(/\b(for )?PS[45]\b/g, ' ').replace(/[:\-–—&]/g, ' ').replace(/\s+/g, ' ').trim();

/** '$48.99', 'Rs 4,199', 'R 1,299.95', '3.999,00 TL', '261.76 AED'. Two digits after the last mark are cents. */
export const price = (s) => {
  const t = (s ?? '').replace(/[^\d.,]/g, '').replace(/^[.,]+|[.,]+$/g, '');
  if (!t) return null;
  const cents = /[.,](\d{2})$/.exec(t);
  return Number(t.slice(0, cents?.index).replace(/[.,]/g, '') + (cents ? `.${cents[1]}` : ''));
};

/** Stores the app can follow. Kept in step with stores in app/lib/logic.dart. */
export const REGIONS = { us: 'USD', in: 'INR', gb: 'GBP', ie: 'EUR', ca: 'CAD', au: 'AUD', za: 'ZAR', tr: 'TRY', ae: 'AED' };

const NOT_GAME_NAME = /season pass|expansion|\bdlc\b|\bpack\b|soundtrack|upgrade|\bdemo\b|\bcoins?\b|\bpoints\b|\bcredits\b|avatar|friend.s pass|\btrial\b|\bunlock\b|\btheme\b|playstation plus/i;

/** One item from Sony's search or lists, as a price. Null for add-ons and PS Plus prices. A free game has no price, only a name and cover. */
export const read = (p, region, today) => {
  if (!/^(Full Game|Game Bundle|Premium Edition)$/.test(p.localizedStoreDisplayClassification) || NOT_GAME_NAME.test(p.name)) return null;
  const was = price(p.price?.basePrice), sale = p.price?.isTiedToSubscription ? null : price(p.price?.discountedPrice);
  const free = p.price?.isFree || (p.price?.basePrice === 'Free');
  if (!was && !free) return null;
  const now = sale ?? was;
  const art = ['MASTER', 'GAMEHUB_COVER_ART', 'EDITION_KEY_ART'].map((r) => p.media?.find((m) => m.role === r)?.url).find(Boolean);
  return { k: norm(p.name), name: p.name.replace(/[™®©]/g, '').replace(/\s+/g, ' ').trim(), img: art?.split('?')[0],
    p: free ? undefined : { now, was, url: `https://store.playstation.com/en-${region}/product/${p.id}`, seen: today, ps4: p.platforms?.includes('PS5') ? undefined : true } };
};

/**
 * Add what earlier runs knew to one region's prices: lowest price ever, sale end dates, and prices this run did not get to.
 * A sale price not read again is kept for 3 days and never past its end. Full prices rarely move, so those last 21 days.
 */
export const merge = (prev, next, today) => {
  const daysAgo = (n) => new Date(Date.parse(today) - n * 864e5).toISOString().slice(0, 10);
  const out = structuredClone(next);
  for (const [k, p] of Object.entries(prev ?? {})) {
    if (out[k]) {
      out[k].low = Math.min(out[k].now, p.low ?? Infinity);
      out[k].h = history(p.h ?? [[p.seen, p.now]], out[k].now, today);
      if (out[k].now === p.now && p.ends >= today) out[k].ends ??= p.ends;
    } else if (p.seen >= (p.now < p.was ? daysAgo(3) : daysAgo(21)) && !(p.ends < today)) out[k] = p;
  }
  for (const p of Object.values(out)) { p.low ??= p.now; p.h ??= [[p.seen, p.now]]; }
  return out;
};

/** The days a price changed, oldest first, as [day, price]. A second look on the same day replaces the first. At most 60 are kept. */
export const history = (h, now, today) => {
  const past = h.filter(([d]) => d < today);
  return (past.at(-1)?.[1] === now ? past : [...past, [today, now]]).slice(-60);
};

/** False when a region came back nearly empty: Sony stopped answering or changed the store. */
export const sane = (prices) => Object.keys(prices).length >= 300;

/** Star rating, sale end and kind of game from the text of a store page. */
export const readPage = (html) => {
  const stars = /"averageRating":([\d.]+),"totalRatingsCount":(\d+)/.exec(html);
  const ends = [...html.matchAll(/"endTime":"(\d{12,})"/g)].map((m) => Number(m[1]));
  return {
    ps: stars ? Number(stars[1]) : undefined, psn: stars ? Number(stars[2]) : undefined,
    ends: ends.length ? new Date(Math.min(...ends)).toISOString().slice(0, 10) : undefined,
    genres: [...(/"localizedGenres":\[(.*?)\]/.exec(html)?.[1] ?? '').matchAll(/"value":"([^"]+)"/g)].map((m) => m[1]),
  };
};

/**
 * Well rated paid games to keep checking prices for. [popular] is SteamSpy's list of most owned games;
 * [facts] adds the ones PlayStation players rate highly, which is how games that are not on Steam get in. No game is named here.
 */
export const growCatalog = (old, popular, facts, names) => {
  const games = Object.fromEntries(Object.entries(old.games).filter(([, g]) => g.id));
  const add = (k, name, id) => { games[k] ??= { ...old.games[k], name }; games[k].id ??= id; };
  for (const p of popular) {
    const n = p.positive + p.negative;
    if (n >= 10000 && p.positive / n >= 0.84 && Number(p.initialprice)) add(norm(p.name), p.name, p.appid);
  }
  for (const [k, f] of Object.entries(facts)) if (f.psn >= 3000 && f.ps >= 4.3 && names[k]) add(k, names[k].name, f.id);
  return { ...old, games };
};
