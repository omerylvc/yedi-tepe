import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomInt, randomUUID, randomBytes, createHash, createCipheriv, createDecipheriv } from 'node:crypto';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { WebSocketServer } from 'ws';
import { Game } from './game.js';
import { START_MONEY, TURN_MINUTES, QUICK, TOKENS, CLIPS, MIN_PLAYERS, MAX_PLAYERS } from './public/board.js';

const PORT = process.env.PORT || 3000;
const FILES = {
  '/': ['index.html', 'text/html'], '/style.css': ['style.css', 'text/css'],
  ...Object.fromEntries(Object.keys(TOKENS).map(t => [`/piyon/${t}.webp`, [`piyon/${t}.webp`, 'image/webp']])),
  ...Object.fromEntries(CLIPS.map(k => [`/ses/${k}.mp3`, [`ses/${k}.mp3`, 'audio/mpeg']])),
  '/app.js': ['app.js', 'text/javascript'], '/board.js': ['board.js', 'text/javascript'],
};

const VERSION = createHash('sha256'); // sayfa dosyaları değişince değişir
for (const f of ['index.html', 'style.css', 'app.js', 'board.js']) VERSION.update(await readFile(new URL('./public/' + f, import.meta.url)));
const V = VERSION.digest('hex').slice(0, 8);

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

// Ücretsiz sunucunun diski kalıcı değil. Süren oyun, oyuncuların tarayıcısında şifreli durur;
// sunucu uyuyup uyanınca ya da güncellenince ilk dönen oyuncunun kaydından oda yeniden kurulur.
const KEY = createHash('sha256').update('yedi-tepe:' + (process.env.SAVE_KEY || process.env.RENDER_SERVICE_ID || randomUUID())).digest();
const seal = o => { const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', KEY, iv); const b = Buffer.concat([c.update(deflateRawSync(JSON.stringify(o))), c.final()]); return Buffer.concat([iv, c.getAuthTag(), b]).toString('base64'); };
const unseal = s => { try { const b = Buffer.from(String(s), 'base64'), d = createDecipheriv('aes-256-gcm', KEY, b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return JSON.parse(inflateRawSync(Buffer.concat([d.update(b.subarray(28)), d.final()]), { maxOutputLength: 2e6 })); } catch { return null; } };

const NO_COLOR = '#547083'; // piyonunu henüz seçmemiş oyuncu
class Room {
  constructor(code = newCode()) {
    this.rev = 0; this.fresh = false; // fresh: kayıttan yeni kuruldu, henüz hamle yok
    this.code = code; this.players = []; this.host = null; this.game = null; this.chat = [];
    this.settings = { money: 15e6, minutes: 3, quick: false, step: false }; this.emptySince = null;
    rooms.set(this.code, this);
  }
  send(p, m) { if (p.ws?.readyState === 1) p.ws.send(JSON.stringify(m)); }
  error(p, text) { this.send(p, { t: 'error', text }); }
  keep() {
    const d = this.game && this.game.phase !== 'over' ? seal({ v: 1, at: Date.now(), rev: ++this.rev, code: this.code, host: this.host, settings: this.settings, chat: this.chat.slice(-30), players: this.players.map(({ ws, ...p }) => p), game: this.game.save() }) : null;
    for (const p of this.players) this.send(p, { t: 'save', d });
  }
  load(d) {
    const old = this.players;
    this.players = d.players.map(p => ({ ...p, ws: old.find(o => o.id === p.id)?.ws ?? null }));
    for (const p of this.players) if (p.ws) p.ws.seat = { room: this, p };
    Object.assign(this, { host: d.host, settings: { step: false, ...d.settings }, chat: d.chat, rev: d.rev, game: Game.load(d.game), fresh: true });
    this.game.shift(Date.now() - d.at);
    if (this.game.deadline) this.game.deadline = Math.max(this.game.deadline, Date.now() + 30e3);
  }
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
    // Herkes çıkmışken saat durur, ilk dönenle kaldığı yerden işler.
    if (this.emptySince && this.game) this.game.shift(Date.now() - this.emptySince);
    p.ws = ws; ws.seat = { room: this, p }; this.emptySince = null;
    this.send(p, { t: 'joined', v: V, code: this.code, key: p.key, chat: this.chat });
    this.broadcast(); this.keep();
  }
  add(name) {
    // Piyonu bekleme odasında kendisi seçer; rengi de piyonla gelir.
    const p = { id: randomUUID().slice(0, 8), key: randomUUID(), name, token: null, color: NO_COLOR, ws: null };
    this.players.push(p); this.host ??= p.id;
    return p;
  }
  freeTokens() { return Object.keys(TOKENS).filter(t => !this.players.some(p => p.token === t)); }
  setToken(p, t) { p.token = t; p.color = t ? TOKENS[t].color : NO_COLOR; }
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
      if (err) this.error(p, err); else { this.fresh = false; this.keep(); }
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
      if (isHost && g?.phase === 'over') { this.game = null; this.broadcast(); this.keep(); }
      return;
    }
    if (g) return;
    if (m.t === 'leave') return this.remove(p);
    if (m.t === 'token') {
      // Seçili piyona yeniden basan onu bırakır; oda doluyken böyle değiş tokuş yapılır.
      if (m.v === p.token) this.setToken(p, null);
      else if (this.freeTokens().includes(m.v)) this.setToken(p, m.v);
      else this.error(p, 'Bu piyonu başkası seçti.');
      return this.broadcast();
    }
    if (!isHost) return;
    if (m.t === 'settings') {
      if (START_MONEY.includes(m.money)) this.settings.money = m.money;
      if (TURN_MINUTES.includes(m.minutes)) this.settings.minutes = m.minutes;
      if (typeof m.quick === 'boolean') this.settings.quick = m.quick;
      if (typeof m.step === 'boolean') this.settings.step = m.step;
      return this.broadcast();
    }
    if (m.t === 'drop') { const x = this.players.find(q => q.id === m.id); if (x && !x.ws) this.remove(x); return; }
    if (m.t === 'start') {
      if (this.players.length < MIN_PLAYERS) return this.error(p, 'Başlamak için en az 2 kişi gerekli.');
      for (const q of this.players) if (!q.token) { const f = this.freeTokens(); this.setToken(q, f[randomInt(f.length)]); }
      this.game = new Game(this.players.map(({ id, name, token, color }) => ({ id, name, token, color })),
        { money: this.settings.money, turnMs: this.settings.minutes * 60e3, quick: this.settings.quick ? QUICK : null, step: this.settings.step });
      this.broadcast(); this.keep();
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
  const code = String(m.code ?? '').toUpperCase(); let r = rooms.get(code);
  if (m.save && (!r || r.fresh)) {
    const d = unseal(m.save);
    if (d?.v === 1 && d.code === code && (!r || d.rev > r.rev) && rooms.size < 500) {
      try { const had = !!r; r ??= new Room(code); r.load(d); if (had) r.broadcast(); } catch (e) { console.error(e); rooms.delete(code); r = null; }
    }
  }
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

const wss = new WebSocketServer({ server, maxPayload: 64 * 1024 });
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
    try { if (!r.emptySince && r.game?.tick(now)) { r.fresh = false; r.broadcast(); r.keep(); } } catch (e) { console.error(e); }
  }
}, 500);
setInterval(() => {
  for (const ws of wss.clients) { if (!ws.live) { ws.terminate(); continue; } ws.live = false; ws.ping(); }
}, 25000);

server.listen(PORT, () => console.log(`Yedi Tepe hazır: http://localhost:${PORT}`));
