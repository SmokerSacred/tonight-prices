import test from 'node:test';
import assert from 'node:assert/strict';
import { norm, price, read, readPage, merge, sane, growCatalog, searchTerm } from './lib.mjs';

test('editions and regions share a key, sequels do not', () => {
  assert.equal(norm('Mafia: Definitive Edition for PS5®'), norm('Mafia: Definitive Edition'));
  assert.equal(norm('God of War Ragnarök'), norm('God of War Ragnarok'));
  assert.equal(norm('Kingdom Come: Deliverance II Royal Edition'), norm('Kingdom Come: Deliverance 2'));
  assert.equal(norm('Ghost of Tsushima DIRECTOR’S CUT'), norm('Ghost of Tsushima'));
  assert.equal(norm('Marvel’s Spider-Man: Game of the Year Edition'), norm("Marvel's Spider-Man Remastered"));
  assert.equal(norm('Batman™: Arkham Knight'), norm('Batman: Arkham Knight'));
  assert.equal(norm('It Takes Two PS4™ & PS5™'), norm('It Takes Two'));
  assert.notEqual(norm('Mafia II: Definitive Edition'), norm('Mafia: Definitive Edition'));
  assert.notEqual(norm('Kingdom Come: Deliverance'), norm('Kingdom Come: Deliverance II'));
  assert.ok(norm('The Collection').length > 0);
});
test('prices in every store', () => {
  for (const [t, n] of [['$48.99', 48.99], ['Rs\u00a04,199', 4199], ['£69.99', 69.99], ['R\u00a01,299.95', 1299.95], ['3.999,00\u00a0TL', 3999], ['261.76\u00a0AED', 261.76], ['Rs 799', 799]]) assert.equal(price(t), n);
  for (const x of ['Included', 'Free', 'Unavailable', '', undefined]) assert.equal(price(x), null);
});
test('add-ons and PS Plus prices are not deals, free games have no price', () => {
  const t = (o, p) => read({ id: 'A', name: 'X', localizedStoreDisplayClassification: 'Full Game', platforms: ['PS5'], price: { basePrice: '$10.00', discountedPrice: '$5.00', ...p }, ...o }, 'us', '2026-12-31');
  assert.equal(t().p.now, 5); assert.equal(t().p.was, 10); assert.equal(t().p.ps4, undefined); assert.equal(t({ platforms: ['PS4'] }).p.ps4, true);
  assert.equal(t({}, { isTiedToSubscription: true, discountedPrice: 'Included' }).p.now, 10);
  assert.equal(t({ localizedStoreDisplayClassification: 'Season Pass' }), null); assert.equal(t({ name: 'X Expansion Pass' }), null); assert.equal(t({}, { basePrice: 'Free', isFree: true }).p, undefined);
});
test('earlier runs fill the gaps, but old and ended prices go', () => {
  const p = (now, o) => ({ now, was: 50, seen: '2026-12-29', ...o });
  const prev = { a: p(5, { low: 4, ends: '2027-01-09' }), b: p(7), old: p(7, { seen: '2026-12-20' }), ended: p(7, { ends: '2026-12-30' }), full: p(50, { seen: '2026-12-15' }) };
  const d = merge(prev, { a: p(5), c: p(3) }, '2026-12-31');
  assert.deepEqual(Object.keys(d).sort(), ['a', 'b', 'c', 'full']);
  assert.equal(d.a.low, 4); assert.equal(d.a.ends, '2027-01-09'); assert.equal(d.c.low, 3);
  assert.deepEqual(merge(null, { x: p(9) }, '2026-12-31').x.low, 9);
});
test('price history keeps the days a price changed', () => {
  const p = (now, seen) => ({ now, was: 50, seen });
  const day = (prev, now, d) => merge(prev, { a: p(now, d) }, d);
  let d = day(null, 50, '2026-12-28');
  d = day(d, 50, '2026-12-29'); assert.deepEqual(d.a.h, [['2026-12-28', 50]]);
  d = day(d, 20, '2026-12-30'); d = day(d, 25, '2026-12-30'); assert.deepEqual(d.a.h, [['2026-12-28', 50], ['2026-12-30', 25]]);
  d = day(d, 50, '2026-12-30'); assert.deepEqual(d.a.h, [['2026-12-28', 50]]);
  assert.deepEqual(merge({ a: p(9, '2026-12-01') }, { a: p(5, '2026-12-31') }, '2026-12-31').a.h, [['2026-12-01', 9], ['2026-12-31', 5]]);
});
test('a nearly empty run is rejected', () => {
  const mk = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [i, {}]));
  assert.ok(sane(mk(300))); assert.ok(!sane(mk(50)));
});
test('a store page gives stars, sale end and genre', () => {
  assert.deepEqual(readPage('"averageRating":4.43,"totalRatingsCount":38898 "endTime":null "endTime":"1799481540000" "localizedGenres":[{"value":"Action"}]'), { ps: 4.43, psn: 38898, ends: '2027-01-09', genres: ['Action'] });
  assert.deepEqual(readPage(''), { ps: undefined, psn: undefined, ends: undefined, genres: [] });
});
test('the catalog fills itself from ratings, never from a list of names', () => {
  const p = (name, o) => ({ appid: 1, name, positive: 95000, negative: 5000, initialprice: '1999', ...o });
  const old = { at: 5, games: { old: { name: 'Old', id: 7, checked: '2026-12-01' }, typed: { name: 'Typed In' } } };
  const facts = { bloodborne: { ps: 4.7, psn: 90000 }, meh: { ps: 3.1, psn: 90000 }, few: { ps: 5, psn: 12 } };
  const c = growCatalog(old, [p('Hades'), p('Free', { initialprice: '0' }), p('Hated', { negative: 90000 }), p('Tiny', { positive: 900, negative: 1 })], facts, { bloodborne: { name: 'Bloodborne' }, meh: { name: 'Meh' }, few: { name: 'Few' } });
  assert.deepEqual(Object.keys(c.games).sort(), ['bloodborne', 'hades', 'old']);
  assert.equal(c.games.old.checked, '2026-12-01');
});
test('search terms', () => {
  assert.equal(searchTerm('Mafia: Definitive Edition for PS5®'), 'Mafia Definitive Edition');
  assert.equal(searchTerm('It Takes Two PS4™ & PS5™'), 'It Takes Two');
});
