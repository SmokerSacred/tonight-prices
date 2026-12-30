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

/** Carry the lowest price ever seen forward. */
export const mergeLows = (prev, next) => {
  const old = new Map((prev?.games ?? []).map((g) => [g.k, g]));
  for (const g of next.games) for (const r of ['us', 'in']) {
    if (g[r]) g[r].low = Math.min(g[r].now, old.get(g.k)?.[r]?.low ?? Infinity);
  }
  return next;
};

/** False when a region suddenly has under a third of its games: Sony probably changed the page. */
export const sane = (prev, next) => ['us', 'in'].every((r) => {
  const n = (d) => (d?.games ?? []).filter((g) => g[r]).length;
  return n(next) >= 30 && n(next) >= n(prev) / 3;
});

/** 'Offer ends' text is month first in the US store and day first in the India store. Gives YYYY-MM-DD. */
export const isoDate = (region, s) => {
  const [a, b, y] = (s ?? '').split('/');
  if (!y) return undefined;
  const [m, d] = region === 'us' ? [a, b] : [b, a];
  return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
};
