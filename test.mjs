import test from 'node:test';
import assert from 'node:assert/strict';
import { norm, searchTerm, price, isGame, merge, sane, isoDate, growCatalog } from './lib.mjs';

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
  const p = (now, o) => ({ now, was: 50, seen: '2026-12-29', ...o });
  const prev = { games: [
    { k: 'a', us: p(5, { low: 4, ends: '2027-01-09' }) }, { k: 'b', us: p(7) }, { k: 'old', us: p(7, { seen: '2026-12-20' }) },
    { k: 'ended', us: p(7, { ends: '2026-12-30' }) }, { k: 'c', in: p(100, { was: 200 }) }, { k: 'full', us: p(50, { seen: '2026-12-15' }) },
  ] };
  const d = merge(prev, { games: [{ k: 'a', us: p(5) }, { k: 'c', us: p(3) }] }, '2026-12-31');
  assert.deepEqual(d.games.map((g) => g.k).sort(), ['a', 'b', 'c', 'full']);
  const a = d.games.find((g) => g.k === 'a').us;
  assert.equal(a.low, 4); assert.equal(a.ends, '2027-01-09');
  const c = d.games.find((g) => g.k === 'c');
  assert.equal(c.us.low, 3); assert.equal(c.in.now, 100);
  assert.equal(merge(null, { games: [{ k: 'x', in: p(9) }] }, '2026-12-31').games[0].in.low, 9);
});
test('a nearly empty run is rejected', () => {
  const mk = (n, o) => Array.from({ length: n }, (_, i) => ({ k: String(i), us: {}, in: {}, ...o }));
  assert.ok(sane(mk(60))); assert.ok(!sane(mk(10))); assert.ok(!sane(mk(60, { in: undefined })));
});
test('the catalog takes loved paid games and keeps what it knew', () => {
  const p = (name, o) => ({ appid: 1, name, positive: 95000, negative: 5000, initialprice: '1999', ...o });
  const c = growCatalog({ at: 5, games: { old: { name: 'Old', checked: '2026-12-01' } } }, ['Bloodborne'],
    [p('Hades'), p('Free', { initialprice: '0' }), p('Hated', { negative: 90000 }), p('Tiny', { positive: 900, negative: 1 }), p('Old', { appid: 7 })]);
  assert.deepEqual(Object.keys(c.games).sort(), ['bloodborne', 'hades', 'old']);
  assert.deepEqual(c.games.old, { name: 'Old', checked: '2026-12-01', id: 7 });
});
test('end dates differ by region', () => {
  assert.equal(isoDate('us', '1/9/2027'), '2027-01-09'); assert.equal(isoDate('in', '9/1/2027'), '2027-01-09'); assert.equal(isoDate('us', undefined), undefined);
});
test('search terms', () => {
  assert.equal(searchTerm('Mafia: Definitive Edition for PS5®'), 'Mafia Definitive Edition');
  assert.equal(searchTerm('It Takes Two PS4™ & PS5™'), 'It Takes Two');
});
