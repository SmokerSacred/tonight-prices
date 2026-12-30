import test from 'node:test';
import assert from 'node:assert/strict';
import { norm, searchTerm, price, isGame, mergeLows, sane, isoDate } from './lib.mjs';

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
test('lowest price is carried forward', () => {
  const d = mergeLows({ games: [{ k: 'a', us: { now: 5, low: 4 } }] }, { games: [{ k: 'a', us: { now: 9 } }, { k: 'b', in: { now: 3 } }] });
  assert.equal(d.games[0].us.low, 4); assert.equal(d.games[1].in.low, 3);
});
test('a collapsed run is rejected', () => {
  const mk = (n) => ({ games: Array.from({ length: n }, (_, i) => ({ k: String(i), us: { now: 1 }, in: { now: 1 } })) });
  assert.ok(sane(null, mk(40))); assert.ok(!sane(null, mk(5))); assert.ok(!sane(mk(300), mk(50))); assert.ok(sane(mk(300), mk(200)));
});
test('end dates differ by region', () => {
  assert.equal(isoDate('us', '1/9/2027'), '2027-01-09'); assert.equal(isoDate('in', '9/1/2027'), '2027-01-09'); assert.equal(isoDate('us', undefined), undefined);
});
test('search terms', () => {
  assert.equal(searchTerm('Mafia: Definitive Edition for PS5®'), 'Mafia Definitive Edition');
  assert.equal(searchTerm('It Takes Two PS4™ & PS5™'), 'It Takes Two');
});
