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

export const price = (s) => {
  const m = /^(?:\$|Rs\.?\s?)([\d,]+(?:\.\d+)?)$/.exec((s ?? '').trim());
  return m ? Number(m[1].replace(/,/g, '')) : null;
};

const NOT_GAME_LABEL = /^(ADD-ON|ADD-ON PACK|SEASON PASS|MAP|COSTUME|ITEM|VEHICLE|WEAPONS|LEVEL|CHARACTER|THEME|AVATAR|AVATARS|DEMO|SOUNDTRACK|VIRTUAL CURRENCY|SUBSCRIPTION|PRE-ORDER|EPISODE|TRIAL)$/;
const NOT_GAME_NAME = /season pass|expansion|\bdlc\b|\bpack\b|soundtrack|upgrade|\bdemo\b|\bcoins?\b|\bpoints\b|\bcredits\b|avatar|friend.s pass|\btrial\b|\bunlock\b|\btheme\b|playstation plus/i;

/** tile: {name, base, discount, labels[], plus} */
export const isGame = (t) =>
  !t.plus && price(t.discount || t.base) !== null && !NOT_GAME_NAME.test(t.name) && !t.labels.some((l) => NOT_GAME_LABEL.test(l));

const REGIONS = ['us', 'in'];

/**
 * Add what earlier runs knew: lowest price ever, sale end dates, and prices this run did not get to.
 * A sale price not read again is kept for 3 days and never past its end. Full prices rarely move, so those last 21 days.
 */
export const merge = (prev, next, today) => {
  const daysAgo = (n) => new Date(Date.parse(today) - n * 864e5).toISOString().slice(0, 10);
  const games = new Map(next.games.map((g) => [g.k, g]));
  for (const old of prev?.games ?? []) for (const r of REGIONS) {
    const p = old[r];
    if (!p) continue;
    const g = games.get(old.k);
    if (g?.[r]) {
      g[r].low = Math.min(g[r].now, p.low ?? Infinity);
      if (g[r].now === p.now && p.ends >= today) g[r].ends ??= p.ends;
    } else if (p.seen >= (p.now < p.was ? daysAgo(3) : daysAgo(21)) && !(p.ends < today)) {
      if (g) g[r] = p; else games.set(old.k, { k: old.k, name: old.name, img: old.img, [r]: p });
    }
  }
  for (const g of games.values()) for (const r of REGIONS) if (g[r]) g[r].low ??= g[r].now;
  return { ...next, games: [...games.values()] };
};

/** False when a region came back nearly empty: Sony stopped answering or changed the page. */
export const sane = (games) => REGIONS.every((r) => games.filter((g) => g[r]).length >= 60);

/** Add loved, paid games to the list worth looking out for. [popular] is SteamSpy's list. */
export const growCatalog = (old, seeds, popular) => {
  const games = { ...old.games };
  for (const name of seeds) games[norm(name)] ??= { name };
  for (const p of popular) {
    const n = p.positive + p.negative;
    if (n < 20000 || p.positive / n < 0.86 || !Number(p.initialprice)) continue;
    const k = norm(p.name);
    games[k] ??= { name: p.name };
    games[k].id ??= p.appid;
  }
  return { ...old, games };
};

/** 'Offer ends' text is month first in the US store and day first in the India store. Gives YYYY-MM-DD. */
export const isoDate = (region, s) => {
  const [a, b, y] = (s ?? '').split('/');
  if (!y) return undefined;
  const [m, d] = region === 'us' ? [a, b] : [b, a];
  return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
};
