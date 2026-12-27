// Rastgele oynayan botlarla yüzlerce oyun; her hamleden sonra kurallar denetlenir.
import assert from 'node:assert/strict';
import { Game } from './game.js';
import { Worker, isMainThread, workerData, parentPort } from 'node:worker_threads';
import { HEAVY_CLIPS, BOARD, GROUPS, START_MONEY, groupSquares, ownable, mortgageValue } from './public/board.js';

// Botlar borçlarını böyle kapatır: önce evler, sonra ipotek.
function liquidate(g, p, need) {
  const mine = () => Object.keys(g.props).map(Number).filter(i => g.props[i].owner === p.id);
  while (p.cash < need) {
    const h = mine().filter(i => g.props[i].h).sort((a, b) => g.props[b].h - g.props[a].h)[0];
    if (h !== undefined) { g.props[h].h--; p.cash += GROUPS[BOARD[h].group].house / 2; continue; }
    const m = mine().filter(i => !g.props[i].m).sort((a, b) => BOARD[a].price - BOARD[b].price)[0];
    if (m === undefined) return;
    g.props[m].m = true; p.cash += mortgageValue(m);
  }
}

function rng(seed) { // mulberry32
  return n => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % n; };
}
const mk = (n, seed = 1, money = 15e6, r = rng(seed)) =>
  new Game(Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'P' + i })), { money, turnMs: 180000, step: (seed >> 2) % 2 === 0 }, 0, r);

function check(g) {
  for (const p of g.players) {
    assert(Number.isSafeInteger(p.cash) && p.cash >= 0, 'para ' + p.cash);
    assert(p.pos >= 0 && p.pos < 40);
    if (p.out) assert(!Object.values(g.props).some(o => o.owner === p.id));
  }
  for (const [i, o] of Object.entries(g.props)) {
    assert(ownable(i) && o.h >= 0 && o.h <= 5);
    if (o.h) {
      const hs = groupSquares(+i).map(k => g.props[k]);
      assert(hs.every(x => x?.owner === o.owner && !x.m), 'evli grup bölünmüş');
      assert(Math.max(...hs.map(x => x.h)) - Math.min(...hs.map(x => x.h)) <= 1, 'eşit dağılım');
    }
  }
  const held = g.players.reduce((s, p) => s + p.cards, 0);
  assert.equal(g.decks.sans.length + g.decks.fon.length + held, 32);
  const l = g.log.at(-1); for (const r of l.info ?? []) assert(r.length === 2 && r.every(x => typeof x === 'string' && x && !/undefined|null|NaN/.test(x)), JSON.stringify(l));
  if (g.phase === 'debt') assert(g.cur.cash < g.debts[0].amount);
  assert.equal(g.phase === 'auction', !!g.auction);
  if (g.phase !== 'over') assert(!g.cur.out);
}

const SHARDS = 4;
if (!isMainThread) { parentPort.postMessage(play(workerData)); process.exit(0); }
function play(shard) {
const seen = {}, kinds = {}; const steps = []; let finished = 0;
for (let seed = 1 + shard; seed <= 600; seed += SHARDS) {
  const r = rng(seed * 7919), n = 2 + seed % 7, g = mk(n, seed, START_MONEY[seed % 7]);
  let now = 0, k = 0;
  for (; k < 6000 && g.phase !== 'over'; k++) {
    now += 500; const p = g.cur, any = g.alive[r(g.alive.length)];
    seen[g.phase] = (seen[g.phase] ?? 0) + 1;
    const mine = Object.keys(g.props).map(Number).filter(i => g.props[i].owner === any.id);
    if (r(4) === 0 && mine.length) g.act(any.id, { a: ['build', 'build', 'build', 'sell', 'mortgage', 'unmortgage'][r(6)], sq: mine[r(mine.length)] }, now);
    if (r(8) === 0) {
      const to = g.alive[r(g.alive.length)], th = Object.keys(g.props).map(Number).filter(i => g.props[i].owner === to.id);
      g.act(any.id, { a: 'offer', to: to.id, give: { props: mine.slice(0, r(2)), cash: r(9) * 1e5 }, get: { props: th.slice(0, r(3)) } }, now);
      const t = g.trades[0]; if (t && r(2)) g.act(t.to, { a: r(3) ? 'accept' : 'reject', id: t.id }, now);
    }
    if (r(700) === 0) g.act(any.id, { a: 'quit' }, now);
    else if (r(60) === 0) { now += 700000; g.tick(now); }
    else if (g.phase === 'auction') g.act(any.id, r(2) ? { a: 'bid', amount: g.auction.bid + 1e5 * (1 + r(5)) } : { a: 'pass' }, now);
    else if (g.phase === 'debt') { liquidate(g, p, g.debts[0].amount); if (g.act(p.id, { a: 'mortgage', sq: -1 }, now) !== null && g.phase === 'debt') { g.cur.cash >= g.debts[0].amount ? g.settle() : g.act(p.id, { a: 'quit' }, now); } }
    else {
      const a = { roll: [{ a: 'roll' }, { a: 'roll' }, { a: 'payjail' }, { a: 'usecard' }], buy: [{ a: 'buy' }, { a: 'buy' }, { a: 'decline' }], dolmus: [{ a: 'ride', to: r(40) }], end: [{ a: 'end' }] }[g.phase];
      if (a) g.act(p.id, a[r(a.length)], now);
    }
    check(g);
  }
  if (g.phase === 'over') {
    const H = g.view().hist; assert(H.length > 1 && H.length <= 160 && H.every((h, i) => h.length === n + 2 && h.every(Number.isSafeInteger) && (!i || H[i - 1][0] < h[0])));
    g.players.forEach((p, i) => assert.equal(H.at(-1)[i + 2] > 0, p.id === g.winner)); assert(g.moments.every(x => x.t > 0 && x.t <= H.at(-1)[0]));
    const m = g.view().moments; assert.equal(m.filter(x => x.k === 'iflas').length, n - 1); assert(m.length <= n + 9);
    assert(m.every((x, i) => BOARD[x.sq] && g.find(x.id) && (!i || m[i - 1].r <= x.r))); for (const x of m) kinds[x.k] = (kinds[x.k] ?? 0) + 1;
  }
  if (g.phase === 'over') { finished++; steps.push(k); assert.equal(g.alive.length, 1); }
}
assert.deepEqual(Object.keys(kinds).sort(), ['iflas', 'odeme', 'otel', 'renk']);
return { seen, steps, finished };
}
const parts = await Promise.all([0, 1, 2, 3].map(s => new Promise((ok, no) => { const w = new Worker(new URL(import.meta.url), { workerData: s }); w.on('message', ok); w.on('error', no); })));
const seen = {}, steps = parts.flatMap(p => p.steps), finished = parts.reduce((s, p) => s + p.finished, 0);
for (const p of parts) for (const [k, v] of Object.entries(p.seen)) seen[k] = (seen[k] ?? 0) + v;
for (const ph of ['roll', 'buy', 'dolmus', 'auction', 'debt', 'end']) assert(seen[ph] > 20, 'hiç görülmedi: ' + ph);

// Elle kurulan durumlar
const fixed = seq => { const q = seq.slice(); return n => (q.length ? q.shift() % n : 0); };
const at = (pos, dice) => { const g = mk(3); g.turn = 0; g.beginTurn(); g.cur.pos = pos; g.rnd = fixed(dice.map(d => d - 1)); return g; };
{ // satın alma ve kira
  const g = at(35, [1, 3]); g.act('p0', { a: 'roll' }, 0);
  assert.equal(g.phase, 'buy'); g.act('p0', { a: 'buy' }, 0); assert.equal(g.cur.cash, 11e6);
  g.act('p0', { a: 'end' }, 0); g.cur.pos = 35; g.rnd = fixed([0, 2]); g.act('p1', { a: 'roll' }, 0);
  assert.equal(g.find('p1').cash, 14.5e6); assert.equal(g.find('p0').cash, 11.5e6);
}
{ // başlangıç maaşı, çift atınca tekrar
  const g = at(38, [2, 2]); g.act('p0', { a: 'roll' }, 0);
  assert.equal(g.cur.pos, 2); assert(g.cur.cash !== 15e6);
}
{ // üç çift hapis
  const g = at(0, [1, 1]); g.doubles = 2; g.act('p0', { a: 'roll' }, 0);
  assert.equal(g.cur.pos, 10); assert.equal(g.cur.jail, 1); assert.equal(g.phase, 'end');
}
{ // süre dolunca kimse atılmaz, sıra geçer
  const g = at(0, []); assert.equal(g.tick(179999), false); g.tick(180000);
  assert.equal(g.turn, 1); assert.equal(g.alive.length, 3); assert.equal(g.deadline, 360000);
}
{ // almayınca artırma 30 sn, en yüksek veren alır
  const g = at(35, [1, 3]); g.act('p0', { a: 'roll' }, 0); g.act('p0', { a: 'decline' }, 0);
  g.act('p1', { a: 'bid', amount: 5e5 }, 100); g.act('p2', { a: 'bid', amount: 9e5 }, 200);
  assert.equal(g.tick(29999), false); assert.equal(g.tick(30000), true);
  assert.equal(g.props[39].owner, 'p2'); assert.equal(g.find('p2').cash, 14.1e6); assert.equal(g.turn, 0);
}
{ // hapiste üçüncü başarısız atışta ücretsiz çıkılır, zar kadar ilerlenir
  const g = at(10, [1, 2]); g.cur.jail = 3; g.act('p0', { a: 'roll' }, 0);
  assert.equal(g.cur.jail, 0); assert.equal(g.cur.pos, 13); assert.equal(g.cur.cash, 15e6);
  const k = at(10, [1, 2]); k.cur.jail = 2; k.act('p0', { a: 'roll' }, 0); assert.equal(k.cur.jail, 3); assert.equal(k.cur.pos, 10); assert.equal(k.phase, 'end');
}
{ // borç mülk satılınca kendiliğinden ödenir
  const g = at(35, [1, 3]); g.props = { 39: { owner: 'p1', h: 0, m: false }, 37: { owner: 'p0', h: 0, m: false } }; g.cur.cash = 1e5;
  g.act('p0', { a: 'roll' }, 0); assert.equal(g.phase, 'debt');
  g.act('p0', { a: 'mortgage', sq: 37 }, 0); assert.equal(g.phase, 'end'); assert.equal(g.cur.cash, 1e5 + 1.75e6 - 5e5);
}
{ // ödeme satırı kısa, ayrıntısında neden ve nasıl var (dolmuşla gelip kira ödeme)
  const g = at(20, [2, 3]); g.props = { 25: { owner: 'p0', h: 0, m: false }, 19: { owner: 'p1', h: 3, m: false } };
  g.act('p0', { a: 'roll' }, 0); assert.equal(g.phase, 'dolmus'); g.act('p0', { a: 'ride', to: 19 }, 0);
  const l = g.log.at(-1), d = Object.fromEntries(l.info);
  assert.equal(l.text, 'P0 → P1: 6 mn kira'); assert.equal(d['Neden'], 'Beyoğlu kirası. Üzerinde 3 ev var');
  assert.equal(d['Nasıl geldi'], '2 + 3 zar attı, sonra dolmuşla geldi'); assert.equal(d['Kalan parası'], '9.000.000 ₺');
}
{ // borçlunun süresi dolunca mülkü satılmaz, borç sonraki turuna kalır; o turda da ödemezse iflas eder
  const g = at(35, [1, 3]); g.props = { 39: { owner: 'p1', h: 5, m: false }, 37: { owner: 'p0', h: 0, m: false } }; g.cur.cash = 1e5;
  g.act('p0', { a: 'roll' }, 0); assert.equal(g.phase, 'debt'); g.tick(1e6);
  assert.equal(g.turn, 1); assert.equal(g.find('p0').out, false); assert.equal(g.props[37].m, false); assert.equal(g.find('p0').owed[0].amount, 20e6);
  g.phase = 'end'; g.act('p1', { a: 'end' }, 1e6); g.phase = 'end'; g.act('p2', { a: 'end' }, 1e6);
  assert.equal(g.cur.id, 'p0'); assert.equal(g.phase, 'debt'); assert.equal(g.view().last, true);
  const b = structuredClone({ props: g.props, players: g.players, debts: g.debts });
  g.cur.cash = 21e6; g.settle(); assert.equal(g.phase, 'roll'); assert.equal(g.cur.cash, 1e6); assert.equal(g.view().last, false);
  Object.assign(g, b, { phase: 'debt', cont: 'roll' }); const had = g.find('p1').cash; g.tick(1e9);
  assert.equal(g.find('p0').out, true); assert.equal(g.props[37].owner, 'p1'); assert.equal(g.find('p1').cash, had + 1e5); assert.equal(g.turn, 1); assert.equal(g.phase, 'roll');
}
{ // hızlı oyun ve kayıt: kaydedilip yüklenen oyun aynı görünür, süreler kayar
  const g = new Game([0, 1, 2, 3, 4, 5].map(i => ({ id: 'p' + i, name: 'P' + i })), { money: 15e6, turnMs: 6e4, quick: { deal: 4, mul: 3 } }, 0);
  assert.equal(Object.keys(g.props).length, 24); assert(Object.keys(g.props).every(i => ownable(+i)));
  g.props = { 39: { owner: 'p1', h: 1, m: false } }; assert.equal(g.rent(39), 6e6);
  const h = Game.load(JSON.parse(JSON.stringify(g.save()))); assert.deepEqual(JSON.parse(JSON.stringify(h.view())), JSON.parse(JSON.stringify(g.view())));
  h.shift(5000); assert.equal(h.deadline, 65000); assert.equal(h.act(h.cur.id, { a: 'roll' }, 5000), null);
}
{ // ağır ödeme sesi: otelde ve 5 milyonda çalar, küçük kirada çalmaz
  for (const [sq, h, want] of [[1, 5, 1], [39, 3, 1], [39, 0, 0], [1, 4, 0]]) { const g = at((sq + 37) % 40, [1, 2]); g.props = { [sq]: { owner: 'p1', h, m: false } }; g.cur.cash = 1e8; g.act('p0', { a: 'roll' }, 0); assert.equal(g.events.filter(e => e.t === 'agir').length, want, sq + ':' + h); }
  const seen = new Set(); for (let i = 0; i < 200; i++) { const g = at(36, [1, 2]); g.props = { 39: { owner: 'p1', h: 3, m: false } }; g.cur.cash = 1e8; g.act('p0', { a: 'roll' }, 0); const s = g.events.filter(e => e.t === 'agir'); assert.equal(s.length, 1); assert.ok(HEAVY_CLIPS.includes(s[0].k)); seen.add(s[0].k); } assert.equal(seen.size, HEAVY_CLIPS.length);
}
{ // piyon ekranda tam zar toplamı kadar yürür
  for (let a = 1; a <= 6; a++) for (let b = 1; b <= 6; b++) for (const from of [0, 17, 36]) {
    const g = at(from, [a, b]); g.act('p0', { a: 'roll' }, 0);
    const w = g.events.find(e => e.t === 'walk'); assert.equal(w.steps, a + b); assert.equal(w.from, from); assert.deepEqual(g.events.find(e => e.t === 'dice').dice, [a, b]);
  }
}
{ // yetersiz bakiye yalnız para yetmeyince bir kez; korna Dolmuş Durağı'nda
  const n = (g, t) => g.events.filter(e => e.t === t).length;
  for (const [cash, want] of [[1e5, 1], [1e8, 0]]) { const g = at(36, [1, 2]); g.props = { 39: { owner: 'p1', h: 3, m: false }, 1: { owner: 'p0', h: 0, m: false } }; g.cur.cash = cash; g.act('p0', { a: 'roll' }, 0); if (want) g.act('p0', { a: 'mortgage', sq: 1 }, 0); assert.equal(n(g, 'bakiye'), want); assert.equal(n(g, 'korna'), 0); }
  const g = at(22, [1, 2]); g.act('p0', { a: 'roll' }, 0); assert.equal(g.cur.pos, 25); assert.equal(n(g, 'korna'), 1);
}
{ // süre ekleme: son 30 saniyede, başkası, turda toplam bir kez
  const g = at(0, [1, 2]); g.deadline = 200e3; const ext = (p, t) => g.act(p, { a: 'extend' }, t);
  assert(ext('p1', 0)); assert(ext('p1', 169e3)); assert(ext('p0', 170e3)); assert.equal(ext('p1', 170e3), null); assert.equal(g.deadline, 260e3);
  assert(ext('p1', 235e3)); assert(ext('p2', 235e3)); assert.equal(g.deadline, 260e3);
  g.nextTurn(); assert.deepEqual(g.given, []);
}
{ // sırayla ev: aynı renkte bir üst kat, sahibinin sırası yeniden gelince
  for (const step of [true, false]) {
    const g = new Game(['p0', 'p1'].map(id => ({ id, name: id })), { money: 1e8, turnMs: 180e3, step }, 0, () => 0);
    const sq = groupSquares(1), up = i => g.act('p0', { a: 'build', sq: i }, 0);
    for (const i of sq) g.props[i] = { owner: 'p0', h: 0, m: false };
    g.turn = 1; if (step) for (const i of sq) assert(up(i)); g.turn = 0; // sırası değilken ilk ev de yapılamaz
    for (const i of sq) assert.equal(up(i), null);
    if (!step) { assert.equal(up(sq[0]), null); continue; }
    assert(up(sq[0])); assert.equal(g.act('p0', { a: 'sell', sq: sq[0] }, 0), null); assert.equal(up(sq[0]), null); assert(up(sq[0]));
    g.nextTurn(); assert.equal(g.cur.id, 'p1'); assert(up(sq[0]));
    g.nextTurn(); assert.equal(g.cur.id, 'p0'); for (const i of sq) assert.equal(up(i), null); assert(up(sq[0]));
    assert.equal(Game.load(JSON.parse(JSON.stringify(g.save()))).built[BOARD[1].group].h, 2);
    for (let h = 3; h <= 5; h++) { g.nextTurn(); assert(up(sq[0])); g.nextTurn(); for (const i of sq) assert.equal(up(i), null); for (const i of sq) { assert(up(i)); assert.equal(g.props[i].h, h); } }
    assert(g.moments.some(m => m.k === 'otel'));
  }
}
{ // kırılma noktaları: renk tamamlama bir kez yazılır, oyun sürerken gizlidir
  const g = new Game(['p0', 'p1'].map(id => ({ id, name: id })), { money: 1e8, turnMs: 180e3 }, 0, () => 0), sq = groupSquares(1);
  for (const i of sq.slice(1)) g.props[i] = { owner: 'p0', h: 0, m: false };
  g.cur.pos = sq[0]; g.phase = 'buy'; assert.equal(g.act('p0', { a: 'buy' }, 0), null);
  assert.deepEqual(g.moments.map(m => [m.k, m.id, m.sq]), [['renk', 'p0', sq[0]]]); assert.deepEqual(g.view().moments, []);
  g.act('p1', { a: 'quit' }, 0); assert.equal(g.view().moments.at(-1).k, 'iflas');
}
assert.equal(BOARD.length, 40); assert.equal(BOARD.filter(s => s.type === 'il').length, 22);
console.log(`Tamam: ${finished}/600 bot oyunu bitti, ortanca ${steps.sort((a, b) => a - b)[steps.length >> 1]} hamle. Görülen aşamalar:`, seen);
