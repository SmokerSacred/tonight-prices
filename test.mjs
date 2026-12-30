import test from 'node:test';
import assert from 'node:assert/strict';
import { norm, searchTerm, price, isGame, merge, sane, isoDate } from './lib.mjs';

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
test('prices', () => {
  assert.equal(price('$48.99'), 48.99); assert.equal(price('Rs 4,199'), 4199);
  for (const x of ['Included', 'Free', 'Unavailable', '', undefined]) assert.equal(price(x), null);
});
test('add-ons and PS Plus prices are not games', () => {
  const t = (o) => ({ name: 'X', base: '$10.00', discount: '', labels: ['PS5'], plus: false, ...o });
  assert.ok(isGame(t({ labels: ['PS5', 'PREMIUM EDITION'] })));
  assert.ok(!isGame(t({ labels: ['SEASON PASS'] }))); assert.ok(!isGame(t({ name: 'X Expansion Pass' })));
  assert.ok(!isGame(t({ plus: true }))); assert.ok(!isGame(t({ base: 'Included' })));
});
test('earlier runs fill the gaps, but old and ended prices go', () => {
  const p = (now, o) => ({ now, seen: '2026-12-29', ...o });
  const prev = { games: [
    { k: 'a', us: p(5, { low: 4, ends: '2027-01-09' }) }, { k: 'b', us: p(7) }, { k: 'old', us: p(7, { seen: '2026-12-20' }) },
    { k: 'ended', us: p(7, { ends: '2026-12-30' }) }, { k: 'c', in: p(100) },
  ] };
  const d = merge(prev, { games: [{ k: 'a', us: p(5) }, { k: 'c', us: p(3) }] }, '2026-12-31');
  assert.deepEqual(d.games.map((g) => g.k).sort(), ['a', 'b', 'c']);
  const a = d.games.find((g) => g.k === 'a').us;
  assert.equal(a.low, 4); assert.equal(a.ends, '2027-01-09');
  const c = d.games.find((g) => g.k === 'c');
  assert.equal(c.us.low, 3); assert.equal(c.in.now, 100);
  assert.equal(merge(null, { games: [{ k: 'x', in: p(9) }] }, '2026-12-31').games[0].in.low, 9);
});
test('a run that lost most of the watch list is rejected', () => {
  const keys = new Set(['a', 'b', 'c', 'd']);
  const g = (k) => ({ k, us: { now: 1 }, in: { now: 1 } });
  assert.ok(sane([g('a'), g('b')], keys)); assert.ok(!sane([g('a')], keys)); assert.ok(!sane([g('a'), { k: 'b', us: { now: 1 } }], keys));
});
test('end dates differ by region', () => {
  assert.equal(isoDate('us', '1/9/2027'), '2027-01-09'); assert.equal(isoDate('in', '9/1/2027'), '2027-01-09'); assert.equal(isoDate('us', undefined), undefined);
});
test('search terms', () => {
  assert.equal(searchTerm('Mafia: Definitive Edition for PS5®'), 'Mafia Definitive Edition');
  assert.equal(searchTerm('It Takes Two PS4™ & PS5™'), 'It Takes Two');
});
