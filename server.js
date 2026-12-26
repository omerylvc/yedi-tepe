import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomInt, randomUUID } from 'node:crypto';
import { WebSocketServer } from 'ws';
import { Game } from './game.js';
import { START_MONEY, TURN_MINUTES, TOKENS, MIN_PLAYERS, MAX_PLAYERS } from './public/board.js';

const PORT = process.env.PORT || 3000;
const FILES = {
  '/': ['index.html', 'text/html'], '/style.css': ['style.css', 'text/css'],
  ...Object.fromEntries(Object.keys(TOKENS).map(t => [`/piyon/${t}.webp`, [`piyon/${t}.webp`, 'image/webp']])),
  '/app.js': ['app.js', 'text/javascript'], '/board.js': ['board.js', 'text/javascript'],
};

const server = http.createServer(async (req, res) => {
  const f = FILES[req.url.split('?')[0]];
  if (!f) { res.writeHead(404); return res.end('Bulunamadı'); }
  try {
    const body = await readFile(new URL('./public/' + f[0], import.meta.url));
    res.writeHead(200, { 'content-type': f[1].startsWith('text') ? f[1] + '; charset=utf-8' : f[1], 'cache-control': f[1].startsWith('text') ? 'no-cache' : 'max-age=3600', 'x-content-type-options': 'nosniff' });
    res.end(body);
  } catch { res.writeHead(500); res.end(); }
});

const rooms = new Map();
const EMPTY_MS = 30 * 60e3; // herkes koptuktan sonra odayı bu kadar tut
const LETTERS = 'ABCDEFGHJKMNPRSTUVYZ';
const newCode = () => { let c; do c = Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join(''); while (rooms.has(c)); return c; };
const cleanName = s => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 14);
const same = (a, b) => a.toLocaleLowerCase('tr') === b.toLocaleLowerCase('tr');

class Room {
  constructor() {
    this.code = newCode(); this.players = []; this.host = null; this.game = null; this.chat = [];
    this.settings = { money: 15e6, minutes: 3 }; this.emptySince = null;
    rooms.set(this.code, this);
  }
  send(p, m) { if (p.ws?.readyState === 1) p.ws.send(JSON.stringify(m)); }
  error(p, text) { this.send(p, { t: 'error', text }); }
  broadcast() {
    if (this.game) for (const g of this.game.players) g.on = !!this.players.find(p => p.id === g.id)?.ws;
    const m = {
      t: 'state', now: Date.now(), code: this.code, host: this.host, settings: this.settings,
      players: this.players.map(({ id, name, token, color, ws }) => ({ id, name, token, color, on: !!ws })),
      game: this.game?.view() ?? null,
    };
    for (const p of this.players) this.send(p, { ...m, you: p.id });
    if (this.game) this.game.events = [];
  }
  attach(p, ws) {
    if (p.ws && p.ws !== ws) { p.ws.seat = null; p.ws.close(4001, 'replaced'); }
    p.ws = ws; ws.seat = { room: this, p }; this.emptySince = null;
    this.send(p, { t: 'joined', code: this.code, key: p.key, chat: this.chat });
    this.broadcast();
  }
  add(name) {
    // Piyon rastgele düşer; rengi de piyonla gelir.
    const free = Object.keys(TOKENS).filter(t => !this.players.some(p => p.token === t));
    const token = free[randomInt(free.length)], { color } = TOKENS[token];
    const p = { id: randomUUID().slice(0, 8), key: randomUUID(), name, token, color, ws: null };
    this.players.push(p); this.host ??= p.id;
    return p;
  }
  remove(p) {
    this.players = this.players.filter(x => x !== p);
    if (p.ws) { p.ws.seat = null; this.send(p, { t: 'left' }); p.ws = null; }
    if (this.host === p.id) this.host = (this.players.find(x => x.ws) ?? this.players[0])?.id ?? null;
    if (!this.players.length) rooms.delete(this.code); else this.broadcast();
  }
  handle(p, m) {
    const g = this.game, isHost = p.id === this.host;
    if (m.t === 'act') {
      if (!g) return;
      const err = g.act(p.id, m);
      if (err) this.error(p, err);
      // Süresi geçmiş bir teklif listeden silinmiş olabilir, hata olsa da güncel durumu yolla.
      return this.broadcast();
    }
    if (m.t === 'chat') {
      const text = String(m.text ?? '').trim().slice(0, 300);
      if (!text) return;
      const c = { id: p.id, name: p.name, color: p.color, text };
      this.chat.push(c); if (this.chat.length > 100) this.chat.shift();
      for (const q of this.players) this.send(q, { t: 'chat', m: c });
      return;
    }
    if (m.t === 'again') {
      if (isHost && g?.phase === 'over') { this.game = null; this.broadcast(); }
      return;
    }
    if (g) return;
    if (m.t === 'leave') return this.remove(p);
    if (!isHost) return;
    if (m.t === 'settings') {
      if (START_MONEY.includes(m.money)) this.settings.money = m.money;
      if (TURN_MINUTES.includes(m.minutes)) this.settings.minutes = m.minutes;
      return this.broadcast();
    }
    if (m.t === 'drop') { const x = this.players.find(q => q.id === m.id); if (x && !x.ws) this.remove(x); return; }
    if (m.t === 'start') {
      if (this.players.length < MIN_PLAYERS) return this.error(p, 'Başlamak için en az 2 kişi gerekli.');
      this.game = new Game(this.players.map(({ id, name, token, color }) => ({ id, name, token, color })),
        { money: this.settings.money, turnMs: this.settings.minutes * 60e3 });
      this.broadcast();
    }
  }
}

function enter(ws, m) {
  const fail = (text, gone) => ws.send(JSON.stringify({ t: 'error', text, gone }));
  const name = cleanName(m.name);
  if (m.t === 'create') {
    if (!name) return fail('Önce adını yaz.');
    if (rooms.size >= 500) return fail('Sunucu dolu, biraz sonra dene.');
    const r = new Room();
    return r.attach(r.add(name), ws);
  }
  if (m.t !== 'join') return;
  const r = rooms.get(String(m.code ?? '').toUpperCase());
  if (!r) return fail('Bu oda bulunamadı. Kodu kontrol et.', true);
  const byKey = m.key && r.players.find(p => p.key === m.key);
  if (byKey) return r.attach(byKey, ws);
  if (!name) return fail('Önce adını yaz.', !!m.key);
  const twin = r.players.find(p => same(p.name, name));
  // Başka tarayıcıdan ya da telefondan dönen oyuncu aynı isimle koltuğuna oturur.
  if (twin && !twin.ws) return r.attach(twin, ws);
  if (twin) return fail('Bu isim odada var, başka bir isim yaz.');
  if (r.game) return fail('Oyun başlamış. Daha önce odadaysan aynı isimle gir.');
  if (r.players.length >= MAX_PLAYERS) return fail('Oda dolu (en fazla 6 kişi).');
  r.attach(r.add(name), ws);
}

const wss = new WebSocketServer({ server, maxPayload: 16 * 1024 });
wss.on('connection', ws => {
  ws.live = true; ws.budget = 40;
  ws.on('pong', () => { ws.live = true; });
  ws.on('error', () => {});
  ws.on('message', raw => {
    ws.live = true;
    if (ws.budget-- <= 0) return;
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== 'object' || m.t === 'ping') return;
    try { if (ws.seat) ws.seat.room.handle(ws.seat.p, m); else enter(ws, m); }
    catch (e) { console.error(e); }
  });
  ws.on('close', () => {
    if (!ws.seat) return;
    const { room, p } = ws.seat;
    if (p.ws === ws) { p.ws = null; if (!room.players.some(x => x.ws)) room.emptySince = Date.now(); room.broadcast(); }
  });
});

setInterval(() => {
  const now = Date.now();
  for (const ws of wss.clients) ws.budget = Math.min(40, ws.budget + 10);
  for (const [code, r] of rooms) {
    if (r.emptySince && now - r.emptySince > EMPTY_MS) { rooms.delete(code); continue; }
    try { if (r.game?.tick(now)) r.broadcast(); } catch (e) { console.error(e); }
  }
}, 500);
setInterval(() => {
  for (const ws of wss.clients) { if (!ws.live) { ws.terminate(); continue; } ws.live = false; ws.ping(); }
}, 25000);

server.listen(PORT, () => console.log(`Yedi Tepe hazır: http://localhost:${PORT}`));
