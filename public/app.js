import * as B from './board.js';
const { BOARD, GROUPS } = B;
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const tl = n => n.toLocaleString('tr-TR') + ' ₺';
const { short } = B;
const wait = ms => new Promise(r => setTimeout(r, ms));
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const store = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} } };

const SIL = 'M0 130V104h40V92h34v12h26V70l3-34 3 34v26h14c0-20 16-32 34-34V52l2-8 2 8v10c18 2 34 14 34 34h14V70l3-34 3 34v34h42V88h30v14h24V58h-4l14-26V22l2-6 2 6v10l14 26h-4v44h30V90h38v16l24-2V40h8v52q74 26 148 0V40h8v52l34 12h36V88h24v16h20V66l3-30 3 30v32h10c0-14 10-22 22-24v-8l2-7 2 7v8c12 2 22 10 22 24h10V66l3-30 3 30v38h48v26z';
const BRIDGE = 'M360 104Q400 60 410 42q78 84 164 0 14 30 46 62M410 104h210';
// Gün batımında Boğaz: uzak ve yakın siluet, köprü, su, vapur
// k: aynı sayfadaki iki manzaranın renk tanımları karışmasın diye
const scene = k => `<svg class="scene" viewBox="0 0 760 760" preserveAspectRatio="xMidYMax slice" aria-hidden="true"><defs>
<linearGradient id="sky${k}" x2="0" y2="1"><stop offset="0" stop-color="#0d2f45"/><stop offset=".45" stop-color="#2a6079"/><stop offset=".72" stop-color="#c98a6b"/><stop offset=".84" stop-color="#ffc778"/></linearGradient>
<linearGradient id="sea${k}" x2="0" y2="1"><stop offset="0" stop-color="#e29a63"/><stop offset=".35" stop-color="#3f6f82"/><stop offset="1" stop-color="#0c2b3e"/></linearGradient>
<radialGradient id="sun${k}"><stop offset="0" stop-color="#fff3cf"/><stop offset=".3" stop-color="#ffdf96"/><stop offset="1" stop-color="#ffc778" stop-opacity="0"/></radialGradient></defs>
<path fill="url(#sky${k})" d="M0 0h760v660H0z"/><circle cx="330" cy="600" r="150" fill="url(#sun${k})"/>
<path fill="#8d6f73" opacity=".6" transform="translate(-70 478) scale(1.2)" d="${SIL}"/><path fill="#8d6f73" opacity=".6" transform="translate(842 478) scale(1.2)" d="M0 130V100h60v30z"/>
<g transform="translate(0 518)"><path fill="#17384b" d="${SIL}"/><path fill="none" stroke="#17384b" stroke-width="4" d="${BRIDGE}"/></g>
<path fill="url(#sea${k})" d="M0 646h760v114H0z"/><path stroke="#ffe0a6" stroke-width="3" stroke-linecap="round" opacity=".75" d="M286 656h88M300 667h64M278 680h50m16 0h34M308 694h44M296 710h30"/>
<g fill="#0f2c3e"><path d="M452 688h92l-10 14h-70z"/><path d="M464 678h62v10h-62zm8-9h40v9h-40zm14-14h9v14h-9z"/></g>
<path fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" opacity=".85" d="M420 470q9-9 17 0 8-9 17 0M476 446q7-7 13 0 7-7 13 0M270 500q7-7 13 0 7-7 13 0"/></svg>`;
const LINEUP = `<div class="lineup" aria-hidden="true">${['vapur', 'galata', 'kedi', 'kadin', 'tramvay', 'marti'].map(t => `<img src="piyon/${t}.webp" alt="">`).join('')}</div>`;

let ws, S = null, me = null, chat = [], unread = 0, skew = 0, retry = 0, sheet = null, tr = null;
let wanted = null; // {code, key} yeniden bağlanmak için
const shown = {}; // oyuncu -> ekranda görünen kare
let queue = [], busy = false, doneSeq = 0, homeErr = '';
const urlCode = () => (new URLSearchParams(location.search).get('oda') || '').toUpperCase().slice(0, 4);
const send = m => { if (ws?.readyState === 1) ws.send(JSON.stringify(m)); else toast('Bağlantı bekleniyor…'); };
const act = (a, x = {}) => send({ t: 'act', a, ...x });
const P = id => G().players.find(p => p.id === id);
const G = () => S.game;
const img = p => `<img src="piyon/${p.token}.webp" alt="${B.TOKENS[p.token].name}" draggable="false">`;
const tok = p => `<span class="tok" style="--c:${p.color}">${p.token ? img(p) : '?'}</span>`;

let toastT;
function toast(text) { const t = $('#toast'); t.textContent = text; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2800); }

// ---------- ses ---------- (dosya yok, tarayıcı üretir)
let muted = store.get('sessiz') === '1', ac;
document.addEventListener('pointerdown', () => { try { ac ??= new AudioContext(); if (ac.state === 'suspended') ac.resume(); loadClips(); } catch {} });
const clips = {}; let playing;
function loadClips() {
  for (const k of B.CLIPS) clips[k] ??= fetch(`ses/${k}.mp3`).then(r => r.arrayBuffer()).then(b => ac.decodeAudioData(b)).then(buf => {
    // Kayıtların yüksekliği farklı; hepsini benzer seviyeye getir.
    const d = buf.getChannelData(0); let s = 0, top = 0; for (const x of d) { s += x * x; top = Math.max(top, Math.abs(x)); }
    const from = Math.max(0, d.findIndex(x => Math.abs(x) > top * .15) / buf.sampleRate - .05); // baştaki sessizliği atla
    return (clips[k] = { buf, from, vol: Math.min(.18 / Math.sqrt(s / d.length || 1), .95 / (top || 1)) });
  }).catch(() => { delete clips[k]; });
}
function clip(k, spare) {
  const c = clips[k]; if (!c?.buf) return spare();
  try { playing?.stop(); } catch {}
  const v = ac.createGain(); v.gain.value = c.vol; playing = ac.createBufferSource(); playing.buffer = c.buf; playing.connect(v).connect(ac.destination); const cut = B.CUT[k]; if (cut) playing.start(0, ...cut); else playing.start(0, c.from);
}
function note(f, at = 0, len = .12, type = 'triangle', vol = .16) {
  const t = ac.currentTime + at, o = ac.createOscillator(), v = ac.createGain();
  o.type = type; o.frequency.value = f; v.gain.setValueAtTime(vol, t); v.gain.exponentialRampToValueAtTime(.001, t + len);
  o.connect(v).connect(ac.destination); o.start(t); o.stop(t + len);
}
const SOUND = {
  zar: () => { for (let i = 0; i < 9; i++) note(170 + Math.random() * 260, i * i * .013, .05, 'square', .07); },
  adim: () => note(520, 0, .05, 'triangle', .07),
  para: () => { note(988, 0, .09); note(1319, .08, .28); },
  agir: k => clip(k, SOUND.odeme),
  odeme: () => { note(440, 0, .12); note(311, .1, .25); },
  kart: () => { note(660, 0, .1); note(880, .1, .1); note(1100, .2, .2); },
  ev: () => { note(200, 0, .07, 'square', .1); note(200, .15, .07, 'square', .1); note(600, .32, .2); },
  sira: () => { note(784, 0, .14); note(1047, .14, .3); },
  bakiye: () => clip('bakiye', SOUND.odeme),
  korna: () => clip('korna', () => { note(370, 0, .18, 'square', .08); note(466, .2, .3, 'square', .08); }),
  iflas: () => clip('iflas', () => [392, 330, 262, 196].forEach((f, i) => note(f, i * .2, .3))),
  kazan: () => [523, 659, 784, 1047, 784, 1047].forEach((f, i) => note(f, i * .14, .3)),
};
const sound = (k, x) => { if (!muted && ac?.state === 'running' && !document.hidden) SOUND[k](x); };
function drawMute() { const b = $('#muteBtn'); b.textContent = muted ? '🔇' : '🔊'; b.classList.toggle('off', muted); b.setAttribute('aria-label', muted ? 'Sesi aç' : 'Sesi kapat'); }
drawMute();

// ---------- bağlantı ----------
const saved = () => { try { return JSON.parse(store.get('kayit')); } catch { return null; } };
const join = x => { const s = saved(); return { t: 'join', name: store.get('ad') || '', ...x, save: s?.code === x.code ? s.d : undefined }; };
function connect(first) {
  if (ws && ws.readyState < 2) return;
  ws = new WebSocket(location.origin.replace(/^http/, 'ws'));
  const my = ws;
  ws.onopen = () => { retry = 0; $('#offline').hidden = true; if (first) send(first); else if (wanted) send(join(wanted)); };
  ws.onmessage = e => { if (my === ws) receive(JSON.parse(e.data)); };
  ws.onclose = e => {
    if (my !== ws) return;
    if (e.code === 4001) { wanted = null; $('#offline').textContent = 'Oyun başka bir sekmede açıldı.'; $('#offline').hidden = false; return; }
    if (wanted) { $('#offline').hidden = false; setTimeout(() => connect(), Math.min(5000, 400 * 2 ** retry++)); }
  };
}
setInterval(() => { if (ws?.readyState === 1) ws.send('{"t":"ping"}'); }, 25000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && wanted && ws?.readyState > 1) connect(); });

let version;
function receive(m) {
  if (m.t === 'error') {
    if (m.gone) { if (saved()?.code === (wanted?.code ?? urlCode())) store.set('kayit', null); store.set('anahtar-' + (wanted?.code ?? urlCode()), null); wanted = null; S = null; history.replaceState(null, '', location.pathname + (m.text.includes('bulunamadı') ? '' : location.search)); homeErr = m.text; home(); }
    else if (!S) { homeErr = m.text; wanted = null; home(); }
    else toast(m.text);
  } else if (m.t === 'joined') {
    wanted = { code: m.code, key: m.key }; store.set('anahtar-' + m.code, m.key); chat = m.chat; homeErr = '';
    history.replaceState(null, '', '?oda=' + m.code);
    if (version && version !== m.v) location.reload(); version = m.v; // oyun güncellendiyse sayfa kendini yeniler
  } else if (m.t === 'save') { if (m.d) store.set('kayit', JSON.stringify({ code: wanted.code, d: m.d })); else if (saved()?.code === wanted?.code) store.set('kayit', null); }
  else if (m.t === 'left') { store.set('anahtar-' + wanted?.code, null); wanted = null; S = null; ws.close(); history.replaceState(null, '', location.pathname); home(); }
  else if (m.t === 'chat') { chat.push(m.m); if (chat.length > 100) chat.shift(); if (sheet?.v === 'chat') drawChat(); else if (m.m.id !== me) { unread++; badge(); } }
  else if (m.t === 'state') { skew = m.now - Date.now(); queue.push(m); pump(); }
}

// Durumlar sırayla oynatılır: önce zar ve yürüyüş, sonra yeni ekran.
async function pump() {
  if (busy) return; busy = true;
  while (queue.length) {
    const m = queue.shift(), prev = S; me = m.you;
    const fresh = !prev?.game || !m.game;
    if (m.game && !fresh && !document.hidden && !calm && queue.length < 4) { try { await play(m); } catch (e) { console.error(e); } }
    S = m;
    if (m.game) { doneSeq = Math.max(fresh ? 0 : doneSeq, ...m.game.events.map(e => e.n)); for (const p of m.game.players) shown[p.id] = p.pos; }
    render(prev);
  }
  busy = false;
}
async function play(m) {
  for (const e of m.game.events) {
    if (e.t === 'dice') {
      $('#action').innerHTML = '';
      const c = $('#center'); c.innerHTML = centerHtml({ ...m.game, dice: G().dice, card: null, log: [{ text: `${P(e.id).name} zar atıyor` }] });
      const cubes = [...c.querySelectorAll('.cube')]; cubes[0].getBoundingClientRect();
      c.querySelector('.sum').style.visibility = 'hidden'; // sonuç zar durunca görünür
      cubes.forEach((q, i) => { q.classList.add('roll'); q.style.transform = turnTo(e.dice[i], 2 + i); });
      sound('zar'); await wait(1200); c.querySelector('.sum').innerHTML = sum(e.dice); c.querySelector('.sum').style.visibility = ''; await wait(450);
    } else if (e.t === 'walk') {
      const n = Math.abs(e.steps), d = Math.sign(e.steps); shown[e.id] = e.from;
      for (let i = 0; i < n; i++) { shown[e.id] = (shown[e.id] + d + 40) % 40; placeTokens(m.game); sound('adim'); await wait(n > 14 ? 55 : 130); }
      await wait(150);
    } else if (e.t === 'jump') { shown[e.id] = e.to; placeTokens(m.game); await wait(400); }
    else if (e.t === 'card') { $('#center').innerHTML = centerHtml({ ...m.game, card: e.card }); sound('kart'); await wait(1500); }
  }
}

// ---------- giriş ----------
function show(id) { for (const x of ['home', 'lobby', 'game']) $('#' + x).hidden = x !== id; document.body.classList.toggle('playing', id === 'game'); }
function home() {
  show('home'); closeSheet(); const code = urlCode();
  $('#home').innerHTML = `<div><h1>Yedi Tepe</h1><p class="sub">İstanbul'un ilçelerini al, kira topla, arkadaşlarını iflas ettir.</p>${LINEUP}</div>
  <form class="box" id="enter"><label>Adın<input id="name" maxlength="14" autocomplete="nickname" value="${esc(store.get('ad') || '')}"></label>
  ${homeErr ? `<p role="alert" style="color:var(--red-d);font-weight:600">${esc(homeErr)}</p>` : ''}
  ${code ? `<button class="main">${esc(code)} odasına katıl</button><button type="button" data-do="fresh">Başka bir oda aç</button>`
    : `<button type="button" class="main" data-do="create">Oda oluştur</button><div class="row"><input id="code" class="grow" maxlength="4" placeholder="KOD" aria-label="Oda kodu" autocomplete="off"><button>Odaya katıl</button></div>${saved() ? `<button type="button" data-do="resume">Yarım kalan oyuna dön (${esc(saved().code)})</button>` : ''}`}
  </form>${scene('a')}<p class="mark">omeryalvacofficial</p>`;
}
function name() {
  const n = $('#name').value.trim();
  if (!n) { toast('Önce adını yaz.'); $('#name').focus(); return null; }
  store.set('ad', n); return n;
}
function enter(m) { homeErr = ''; if (ws?.readyState === 1) send(m); else connect(m); }
document.addEventListener('submit', e => {
  e.preventDefault();
  if (e.target.id === 'enter') { const n = name(), code = urlCode() || $('#code').value.trim().toUpperCase(); if (!n) return; if (code.length !== 4) return toast('4 harfli oda kodunu yaz.'); enter(join({ name: n, code })); }
  if (e.target.id === 'chatform') { const i = $('#chatText'); if (i.value.trim()) send({ t: 'chat', text: i.value }); i.value = ''; i.focus(); }
});

function lobby() {
  show('lobby'); closeSheet();
  const host = S.host === me, mine = S.players.find(p => p.id === me), link = location.href;
  const opt = (k, list, f) => list.map(x => `<button data-do="${k}" data-v="${x}" aria-pressed="${x === S.settings[k]}" class="${x === S.settings[k] ? 'on' : ''}">${f(x)}</button>`).join('');
  $('#lobby').innerHTML = `<div class="box"><p class="muted" style="text-align:center">Oda kodu</p><div class="roomcode">${S.code}</div>
  <div class="row"><button class="grow" data-do="wa">WhatsApp'a at</button><button class="grow" data-do="copy">Linki kopyala</button></div></div>
  <div class="box"><ul class="seats">${S.players.map(p => `<li class="${p.on ? '' : 'off'}">${tok(p)}${esc(p.name)}${p.id === S.host ? '<small>Oda sahibi</small>' : host && !p.on ? `<button data-do="drop" data-v="${p.id}">Çıkar</button>` : p.on ? '' : '<small>bağlı değil</small>'}</li>`).join('')}</ul></div>
  <div class="box"><div><b>Piyonunu seç</b><p class="muted">${mine.token ? 'Değiştirmek için boştaki bir piyona, bırakmak için seninkine dokun.' : 'Seçmezsen oyun başlarken boştakilerden biri sana düşer.'}</p></div>
  <div class="pieces">${Object.entries(B.TOKENS).map(([t, { name, color }]) => { const o = S.players.find(p => p.token === t), my = o === mine; return `<button data-do="token" data-v="${t}" aria-pressed="${my}" class="${my ? 'on' : ''}" style="--c:${color}" ${o && !my ? 'disabled' : ''}>${img({ token: t })}<b>${name}</b><small>${my ? 'Senin' : o ? esc(o.name) : 'Boş'}</small></button>`; }).join('')}</div></div>
  <div class="box">${host ? `<div><b>Başlangıç parası</b><p class="muted">15 milyon klasik dengedir. Az parayla mülk almak zorlaşır, çok parayla herkes hızla ev yapar.</p></div>
  <div class="opts">${opt('money', B.START_MONEY, x => `${x / 1e6} mn ₺`)}</div>
  <b>Tur süresi (dakika)</b><div class="opts small">${opt('minutes', B.TURN_MINUTES, x => x)}</div>
  <b>Oyun türü</b><div class="opts two">${opt('quick', [false, true], x => x ? 'Hızlı oyun' : 'Klasik')}</div>
  <p class="muted">${S.settings.quick ? `Herkes ${B.QUICK.deal} hazır mülkle başlar, kiralar ${B.QUICK.mul} katıdır.` : 'Herkes mülksüz başlar, kiralar normaldir.'}</p>
  <b>Ev yapma</b><div class="opts two">${opt('step', [false, true], x => x ? 'Sırayla' : 'Serbest')}</div>
  <p class="muted">${S.settings.step ? 'Ev yalnızca sıra sendeyken yapılır. Her sıranda bir renge en fazla bir kat çıkarsın: 1. evler, sonraki sıranda 2. evler.' : 'Paran yettikçe aynı turda istediğin kadar ev yaparsın.'}</p>
  <button class="main" data-do="start" ${S.players.length < 2 ? 'disabled' : ''}>${S.players.length < 2 ? 'Arkadaşlarını bekliyorsun' : `Oyunu başlat (${S.players.length} kişi)`}</button>`
    : `<p>Başlangıç parası <b>${S.settings.money / 1e6} milyon ₺</b>, tur süresi <b>${S.settings.minutes} dakika</b>, oyun türü <b>${S.settings.quick ? 'hızlı' : 'klasik'}</b>, ev yapma <b>${S.settings.step ? 'sırayla' : 'serbest'}</b>.</p><p class="muted">Oda sahibi başlatınca oyun açılacak.</p>`}
  <button data-do="leave">Odadan ayrıl</button></div>${scene('b')}<p class="mark">omeryalvacofficial</p>`;
}

// ---------- tahta ----------
const at = i => i <= 10 ? [11, 11 - i] : i <= 20 ? [21 - i, 1] : i <= 30 ? [1, i - 19] : [i - 29, 11];
const sideOf = i => i % 10 === 0 ? 'corner' : i < 10 ? 'bottom' : i < 20 ? 'left' : i < 30 ? 'top' : 'right';
function buildBoard() {
  if ($('.cell')) return;
  $('#center').insertAdjacentHTML('beforebegin', BOARD.map((q, i) => {
    const [r, c] = at(i);
    return `<button class="cell ${sideOf(i)}" id="c${i}" data-do="cell" data-v="${i}" style="grid-area:${r}/${c};--g:${q.group ? GROUPS[q.group].color : 'transparent'}" aria-label="${q.name}">${q.group ? '<span class="bar"></span>' : ''}<span class="txt">${q.icon ? `<em>${q.icon}</em>` : ''}<span>${q.name.replace(' Durağı', '').replace('Gelir Vergisi', 'Gelir V.').replace('Lüks Vergisi', 'Lüks V.')}</span>${q.group ? `<small>${short(q.price)}</small>` : ''}</span></button>`;
  }).join(''));
}
const tint = c => `rgb(${[1, 3, 5].map(i => Math.round(255 - (255 - parseInt(c.slice(i, i + 2), 16)) * .58))})`;
function drawCells(g) {
  $('#board').classList.toggle('choosing', g.phase === 'dolmus' && g.turn === me);
  BOARD.forEach((q, i) => {
    const el = $('#c' + i), o = g.props[i], c = o && P(o.owner).color;
    el.classList.toggle('owned', !!o); el.classList.toggle('mort', !!o?.m); el.classList.add('pickable');
    el.style.setProperty('--oc', c || 'transparent');
    if (o) el.style.setProperty('--own', tint(c)); else el.style.removeProperty('--own');
    if (q.group) el.querySelector('.bar').innerHTML = !o ? '' : o.h === 5 ? '<i class="hs hotel"></i>' : '<i class="hs"></i>'.repeat(o.h);
  });
}
const U = 100 / 12.4, mid = k => k === 1 ? .85 * U : k === 11 ? 100 - .85 * U : (1.7 + k - 1.5) * U;
function placeTokens(g) {
  const box = $('#tokens'), live = g.players.filter(p => !p.out);
  for (const el of [...box.children]) if (!live.some(p => 't-' + p.id === el.id)) el.remove();
  for (const p of live) {
    let el = document.getElementById('t-' + p.id);
    if (!el) { box.insertAdjacentHTML('beforeend', `<span class="piece ${p.id === me ? 'me' : ''}" id="t-${p.id}" style="--c:${p.color}">${img(p)}</span>`); el = box.lastElementChild; }
    const i = shown[p.id] ?? p.pos, [r, c] = at(i), mates = live.filter(q => (shown[q.id] ?? q.pos) === i), k = mates.indexOf(p), n = mates.length;
    const ang = 2 * Math.PI * k / n - Math.PI / 2, rad = n > 1 ? (n > 3 ? 3.4 : 2.5) : 0;
    el.style.left = mid(c) + Math.cos(ang) * rad + '%'; el.style.top = mid(r) + Math.sin(ang) * rad + '%';
    el.style.zIndex = Math.round(parseFloat(el.style.top) * 2) + 1;
    el.classList.toggle('now', p.id === g.turn); el.classList.toggle('low', r === 1);
    if (p.id === me) { const h = $('#c' + i); if (!h.classList.contains('here')) { $('.cell.here')?.classList.remove('here'); h.classList.add('here'); } h.style.setProperty('--mc', p.color); }
  }
}
const PIPS = { 1: [5], 2: [1, 9], 3: [1, 5, 9], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9] };
const face = n => `<span class="f f${n}">${PIPS[n].map(k => `<i style="grid-area:${Math.ceil(k / 3)}/${(k - 1) % 3 + 1}"></i>`).join('')}</span>`;
// Küpün hangi yüzünün öne geleceği; hafif eğim yan yüzleri de gösterir.
const FACE = { 1: [0, 0], 2: [0, -90], 3: [-90, 0], 4: [90, 0], 5: [0, 90], 6: [0, 180] };
const turnTo = (n, spin = 0) => `rotateX(-13deg) rotateY(15deg) rotateX(${FACE[n][0] + 360 * spin}deg) rotateY(${FACE[n][1] + 360 * spin}deg)`;
const sum = ([a, b]) => `${a} + ${b} = <b>${a + b}</b> kare`;
const die = n => `<div class="die" role="img" aria-label="${n}"><div class="cube" style="transform:${turnTo(n)}">${[1, 2, 3, 4, 5, 6].map(face).join('')}</div></div>`;
function centerHtml(g) {
  const c = g.card;
  return `${scene('c')}<div class="logo">Yedi Tepe</div><div class="dice">${g.dice.map(die).join('')}</div><p class="sum">${sum(g.dice)}</p>` + (c
    ? `<div class="card ${c.deck}"><b>${c.deck === 'sans' ? 'Şans' : 'Kamu Fonu'}</b>${esc(c.text)}${c.money ? `<b class="${c.money > 0 ? 'plus' : 'minus'}">${c.money > 0 ? '+' : '−'}${tl(Math.abs(c.money))}</b>` : ''}</div>`
    : `<p class="last">${g.log.length ? logLine(g.log.at(-1), g.log.length - 1) : ''}</p>`);
}

// ---------- oyun ekranı ----------
function render(prev) {
  if (!S.game) return lobby();
  const g = G();
  if ($('#game').hidden) { show('game'); buildBoard(); closeSheet(); }
  $('#players').dataset.n = g.players.length;
  $('#players').innerHTML = g.players.map(p => `<button class="pl ${p.id === g.turn && g.phase !== 'over' ? 'now' : ''} ${p.out ? 'out' : ''} ${p.on || p.out ? '' : 'off'}" style="--c:${p.color}" data-do="player" data-v="${p.id}">${tok(p)}<span><b>${p.jail ? '🔒 ' : ''}${esc(p.name)}</b><i>${p.out ? 'İflas' : short(p.cash)}</i></span></button>`).join('');
  drawCells(g); placeTokens(g); $('#center').innerHTML = centerHtml(g); drawAction(g);
  $('#sideLog').className = 'log'; $('#sideLog').innerHTML = logHtml(g);
  const inc = g.trades.filter(t => t.to === me), out = g.trades.filter(t => t.from === me);
  $('#offers').innerHTML = inc.map(t => `<button data-do="offer" data-v="${t.id}">${esc(P(t.from).name)} sana teklif verdi. Gör</button>`).join('') + out.map(t => `<button data-do="offer" data-v="${t.id}">${esc(P(t.to).name)} teklifini düşünüyor. Gör</button>`).join('');
  for (const e of g.events) {
    if (e.t === 'offer' && e.to === me) { toast(`${P(e.from).name} sana teklif verdi.`); navigator.vibrate?.(80); }
    if (e.t === 'extend' && e.from !== me) toast(`${P(e.from).name} ${e.to === me ? 'sana' : P(e.to).name + ' için'} 1 dakika ekledi.`);
    if (e.t === 'rejected' && e.to === me) toast(`${P(e.from).name} teklifini reddetti.`);
    if (e.t === 'deal' && (e.to === me || e.from === me)) toast('Anlaşma tamam, takas yapıldı.');
    if (e.t === 'pay' && e.to === me) toast(`${P(e.from).name} sana ${tl(e.amount)} ödedi.`);
  }
  const mine = g.turn === me && g.phase !== 'over', built = (a, b) => Object.keys(b.props).some(i => b.props[i].h > (a.props[i]?.h ?? 0));
  if (prev?.game) {
    if (g.events.some(e => e.t === 'out')) {
      sound('iflas'); const c = clips.iflas; // son iflasta önce iflas sesi, bitince kazanma ezgisi
      if (g.phase === 'over') setTimeout(() => sound('kazan'), c?.buf ? (c.buf.duration - c.from) * 1000 : 1200);
    }
    else if (g.events.some(e => e.t === 'bakiye')) sound('bakiye'); // parası yetmedi; ağır ödeme sesiyle üst üste binmez
    else if (g.events.some(e => e.t === 'agir')) sound('agir', g.events.find(e => e.t === 'agir').k);
    else if (g.events.some(e => e.t === 'korna')) sound('korna');
    else if (g.events.some(e => e.t === 'pay')) sound(g.events.some(e => e.t === 'pay' && e.to === me) ? 'para' : 'odeme');
    else if (built(prev.game, g)) sound('ev');
    else if (mine && prev.game.turn !== me) sound('sira');
  }
  if (mine && prev?.game?.turn !== me) navigator.vibrate?.([90, 60, 90]);
  document.title = mine ? 'Sıra sende! | Yedi Tepe' : 'Yedi Tepe';
  if (sheet) refreshSheet(); badge();
}
const logLine = (l, i) => l.info ? `<button data-do="entry" data-v="${i}">${esc(l.text)}</button>` : `<span>${esc(l.text)}</span>`;
let logShown = []; // tıklanan satırı, liste kaysa da doğru bulmak için
const logHtml = g => { logShown = g.log; return g.log.map((l, i) => `<li>${logLine(l, i)}</li>`).reverse().join(''); };
const btn = (t, d, v = '', c = '', off = false) => `<button class="${c}" data-do="${d}" data-v="${v}" ${off ? 'disabled' : ''}>${t}</button>`;
function drawAction(g) {
  const my = P(me), cur = P(g.turn), sq = BOARD[cur.pos]; let h = '', p = '', b = '';
  if (g.phase === 'over') { h = `${esc(P(g.winner).name)} İstanbul'un sahibi oldu!`; p = S.host === me ? '' : 'Oda sahibi yeni oyun açabilir.'; if (g.moments?.length) b = btn('Kırılma noktaları', 'sheet', 'kirilma', 'main'); if (S.host === me) b += btn('Yeni oyun', 'again', '', b ? '' : 'main'); }
  else if (g.phase === 'auction') {
    const a = g.auction, q = BOARD[a.sq], can = !my.out && !a.passed.includes(me) && a.by !== me;
    h = `Açık artırma: ${q.name} (değeri ${short(q.price)})`;
    p = `${a.by ? `En yüksek: <b>${short(a.bid)}</b>, ${a.by === me ? 'senin' : esc(P(a.by).name)}` : 'Henüz teklif yok'}. Kalan: <b id="aclock"></b>`;
    if (can) b = [1e5, 5e5, 1e6].map((x, i) => btn(short(a.bid + x), 'bid', a.bid + x, i ? '' : 'main', a.bid + x > my.cash)).join('') + btn('Çekil', 'pass');
    else if (a.passed.includes(me)) p += '. Çekildin.';
  } else if (my.out) { h = 'İflas ettin'; p = `İzlemeye ve sohbete devam edebilirsin. Sıra: ${esc(cur.name)}`; }
  else if (g.turn !== me) { h = `Sıra: ${esc(cur.name)}`; p = { roll: 'Zar atacak.', buy: `${sq.name} için karar veriyor.`, dolmus: 'Dolmuşla nereye gideceğini seçiyor.', debt: 'Borcunu ödemek için para arıyor.', end: 'Turunu bitirmek üzere.' }[g.phase]; }
  else if (g.phase === 'roll') {
    h = my.jail ? 'Hapistesin' : 'Sıra sende'; if (my.jail) p = `${my.jail}. deneme. ${my.jail < 3 ? 'Çift atarsan çıkarsın, 3. denemede her durumda ücretsiz çıkarsın.' : 'Zar at, ne gelirse gelsin ücretsiz çıkarsın.'}`;
    b = btn('Zar at', 'act', 'roll', 'main') + (my.jail ? btn(`${short(B.JAIL_FEE)} öde, çık`, 'act', 'payjail', '', my.cash < B.JAIL_FEE) + (my.cards ? btn('Kartı kullan', 'act', 'usecard') : '') : '');
  } else if (g.phase === 'buy') {
    h = `${sq.name} satılık: ${tl(sq.price)}`; if (my.cash < sq.price) p = `Paran yetmiyor (${short(my.cash)}). Mülk ipotek edebilir ya da artırmaya çıkarabilirsin.`;
    b = btn('Satın al', 'act', 'buy', 'main', my.cash < sq.price) + btn('Alma, artırmaya çıkar', 'act', 'decline');
  } else if (g.phase === 'dolmus') { h = 'Dolmuş kalkıyor!'; p = 'Tahtada gitmek istediğin kareye dokun.'; b = btn('Burada kal', 'ride', cur.pos); }
  else if (g.phase === 'debt') {
    const d = g.debts[0]; h = `${tl(d.amount)} borcun var`; p = `${d.to ? esc(P(d.to).name) + ' oyuncusuna' : 'Bankaya'}. Eksik: <b>${tl(d.amount - my.cash)}</b>. Ev sat, ipotek et ya da teklif ver; para yetince borç kendiliğinden ödenir. <b>${g.last ? 'Son şansın: süre bitince iflas edersin.' : 'Süre biterse bir tur daha hakkın var.'}</b>`;
    b = btn('Mülklerimden para bul', 'sheet', 'mine', 'main') + btn('İflas et', 'sheet', 'quit', 'danger');
  } else { h = 'Hamlen tamam'; b = btn('Turu bitir', 'act', 'end', 'main'); }
  $('#action').innerHTML = `<div><h2>${h}</h2>${p ? `<p>${p}</p>` : ''}</div>${b ? `<div class="btns">${b}</div>` : ''}`;
  clock();
}
function clock() {
  const x = $('#extend'); x.hidden = true;
  if (!S?.game) return; const g = G(), left = t => Math.max(0, Math.ceil((t - Date.now() - skew) / 1000));
  const c = $('#clock'); if (g.phase === 'over') { c.textContent = ''; return; }
  if (g.phase === 'auction') { c.textContent = 'Artırma'; const a = $('#aclock'); if (a) a.textContent = left(g.auction.until) + ' sn'; c.className = ''; return; }
  const s = left(g.deadline); c.textContent = `${s / 60 | 0}:${String(s % 60).padStart(2, '0')}`; c.className = s <= 30 ? 'low' : '';
  // Son 30 saniyede, sıradaki dışında herkes saatin yanındaki +1'e basabilir.
  x.hidden = s > 30 || s < 1 || g.turn === me || P(me).out || g.given.length > 0;
  if (!x.hidden) x.setAttribute('aria-label', `${P(g.turn).name} için 1 dakika ekle`);
}
setInterval(clock, 250);
function badge() { $('#unread').hidden = !unread; $('#unread').textContent = unread > 9 ? '9+' : unread; }

// ---------- alt pencereler ----------
const dlg = $('#sheet');
function closeSheet() { sheet = null; if (dlg.open) dlg.close(); }
dlg.addEventListener('close', () => { if (!dlg.open) sheet = null; });
dlg.addEventListener('click', e => { if (e.target === dlg) closeSheet(); });
function openSheet(v, arg, back) {
  sheet = { v, arg, back };
  if (v === 'chat') { unread = 0; badge(); }
  if (v === 'trade') { const o = G().players.find(p => p.id !== me && !p.out); tr = arg ?? { to: o?.id, give: { props: [], cash: 0, cards: 0 }, get: { props: [], cash: 0, cards: 0 } }; }
  drawSheet(); if (!dlg.open) dlg.showModal(); dlg.scrollTop = 0;
}
// Takas ve sohbet yazılırken gelen durumlar ekranı bozmasın.
function refreshSheet() {
  if (sheet.v === 'offer' && !G().trades.some(t => t.id === sheet.arg)) return closeSheet();
  if (!['trade', 'chat', 'menu', 'quit', 'entry'].includes(sheet.v)) { const y = dlg.scrollTop; drawSheet(); dlg.scrollTop = y; }
}
const owned = id => Object.keys(G().props).map(Number).filter(i => G().props[i].owner === id);
const gc = i => BOARD[i].group ? GROUPS[BOARD[i].group].color : '#8ba4af';
const full = i => B.groupSquares(i).every(k => G().props[k]?.owner === G().props[i]?.owner);
function manage(i) {
  const g = G(), o = g.props[i], q = BOARD[i], my = P(me); if (o?.owner !== me || g.phase === 'auction' || g.phase === 'over') return '';
  const grp = B.groupSquares(i), any = grp.some(k => g.props[k]?.h); let b = '';
  if (q.group && full(i) && !grp.some(k => g.props[k].m)) {
    const c = GROUPS[q.group].house, w = g.built?.[q.group], wait = o.h < 5 && g.step && (g.turn !== me || (w?.id === me && o.h >= w.h));
    if (wait) b += btn('Sonraki ev: sıran gelince', 'manage', '', '', true);
    else if (o.h < 5) b += btn(`${o.h === 4 ? 'Otel' : 'Ev'} yap: ${short(c)}`, 'manage', 'build:' + i, '', my.cash < c || grp.some(k => g.props[k].h < o.h));
    if (o.h) b += btn(`Ev sat: +${short(c / 2)}`, 'manage', 'sell:' + i, '', grp.some(k => g.props[k].h > o.h));
  }
  if (o.m) b += btn(`İpoteği kaldır: ${short(B.unmortgageCost(i))}`, 'manage', 'unmortgage:' + i, '', my.cash < B.unmortgageCost(i));
  else if (!any) b += btn(`İpotek et: +${short(B.mortgageValue(i))}`, 'manage', 'mortgage:' + i);
  return `<div class="btns">${b}</div>`;
}
const state = o => o.m ? 'ipotekli' : o.h === 5 ? 'otel' : o.h ? o.h + ' ev' : '';
// Oyun sonu haritası: numaralı noktalar oyunun gidişini değiştiren anlar.
function momentText(m) {
  const who = `<b>${esc(P(m.id).name)}</b>`, to = m.to && esc(P(m.to).name), q = BOARD[m.sq].name;
  if (m.k === 'iflas') return [`💥 ${who} iflas etti`, `${q} karesindeyken. ${to ? 'Her şeyi ' + to + ' aldı' : 'Her şeyi bankaya kaldı'}`];
  if (m.k === 'renk') return [`🎨 ${who} rengi tamamladı`, B.groupSquares(m.sq).map(i => BOARD[i].name).join(', ')];
  if (m.k === 'otel') return [`🏨 ${who} otel yaptı`, q];
  return [`💸 ${who} ${short(m.amount)} ödedi`, `${q}, ${to ? to + ' oyuncusuna ' : ''}${esc(m.tag)}`];
}
// Servet grafiği: her oyuncu piyonunun renginde bir çizgi, üstünde numaralı kırılma noktaları.
// Kedi ile Galata'nın rengi yakın olduğu için Galata grafikte koyulaşır; kesik çizgiler renk ayırt edemeyene de yeter.
const LINE = { galata: ['#7d6500', '7 4'], kadin: ['#a63bb0', '2 4'], marti: ['#0f9c86', '10 3 2 3'], tramvay: ['#cf2029', '14 4'] }, lineOf = p => LINE[p.token] ?? [p.color, ''];
const CH = { w: 340, h: 220, l: 34, r: 12, t: 14, b: 22 };
function chartScale(g) {
  const H = g.hist, t0 = H[0][0], t1 = H.at(-1)[0], top = Math.max(100, ...H.flatMap(h => h.slice(2)));
  const pow = 10 ** Math.floor(Math.log10(top / 3)), step = [1, 2, 5, 10].map(k => k * pow).find(s => s * 4 >= top), max = Math.ceil(top / step) * step;
  return { step, max, x: t => CH.l + (t - t0) / (t1 - t0 || 1) * (CH.w - CH.l - CH.r), y: v => CH.h - CH.b - v / max * (CH.h - CH.t - CH.b) };
}
function worthAt(H, k, t) {
  const j = H.findIndex(h => h[0] >= t); if (j <= 0) return (j ? H.at(-1) : H[0])[k];
  const a = H[j - 1], b = H[j]; return a[k] + (b[k] - a[k]) * (t - a[0]) / (b[0] - a[0]);
}
const worthText = v => v >= 100 ? (Math.round(v / 10) / 10).toLocaleString('tr-TR') + ' mn' : short(v * 1e4);
function chartHtml(g) {
  const H = g.hist; if (!H || H.length < 2) return '';
  const { step, max, x, y } = chartScale(g), base = y(0); let s = '';
  for (let v = 0; v <= max; v += step) s += `<line class="${v ? 'gl' : 'ax'}" x1="${CH.l}" x2="${CH.w - CH.r}" y1="${y(v)}" y2="${y(v)}"/><text x="${CH.l - 5}" y="${y(v) + 4}" text-anchor="end">${(v / 100).toLocaleString('tr-TR')}</text>`;
  const seen = []; [H[0], H[H.length >> 1], H.at(-1)].forEach((h, i) => { if (seen.includes(h[1])) return; seen.push(h[1]); s += `<text x="${x(h[0])}" y="${CH.h - 6}" text-anchor="${['start', 'middle', 'end'][i]}">${h[1]}. tur</text>`; });
  g.players.forEach((p, k) => {
    const z = H.findIndex((h, i) => i && !h[k + 2]), pts = z > 0 ? H.slice(0, z + 1) : H; // iflas edenin çizgisi sıfırda biter
    s += `<polyline class="ln" data-p="${p.id}" style="--c:${lineOf(p)[0]}" stroke-dasharray="${lineOf(p)[1]}" points="${pts.map(h => x(h[0]).toFixed(1) + ',' + y(h[k + 2]).toFixed(1)).join(' ')}"/>`;
  });
  const put = []; let marks = '';
  g.moments.forEach((m, n) => {
    if (m.t === undefined) return;
    const k = g.players.findIndex(p => p.id === m.id) + 2, X = Math.max(CH.l + 8, Math.min(CH.w - 9, x(m.t))), Y = y(worthAt(H, k, m.t));
    let yy = Y; // üst üste binen numaralar yukarı ya da aşağı kayar, ince çizgi yerini gösterir
    for (const d of [0, -17, 17, -34, 34, -51, 51, -68, 68, -85, 85, -102, 102, -119, 119]) { const c = Y + d; if (c > 8 && c < base + 1 && !put.some(q => Math.hypot(q[0] - X, q[1] - c) < 16)) { yy = c; break; } }
    put.push([X, yy]);
    marks += `<g class="cm" data-do="moment" data-v="${n}" data-n="${n}" data-p="${m.id}" style="--c:${lineOf(P(m.id))[0]}">${yy === Y ? '' : `<line x1="${X}" x2="${X}" y1="${Y}" y2="${yy}"/>`}<circle class="hit" cx="${X}" cy="${yy}" r="14"/><circle cx="${X}" cy="${yy}" r="7.5"/><text x="${X}" y="${yy + 3.5}" text-anchor="middle">${n + 1}</text></g>`;
  });
  return `<div><b>Kim ne zaman yükseldi, ne zaman düştü?</b><p class="muted">Çizgiler servettir: para, mülk ve evler (milyon ₺). Grafikte parmağını gezdir, o andaki değerler altta çıksın.</p></div>
  <svg class="chart" viewBox="0 0 ${CH.w} ${CH.h}" role="img" aria-label="Oyuncuların servet grafiği">${s}<line id="cross" y1="${CH.t}" y2="${base}" hidden/>${marks}</svg>
  <p class="note" id="chartNote">${H.at(-1)[1]}. tur, oyun sonu</p>
  <div class="keys">${g.players.map((p, k) => `<button data-do="line" data-v="${p.id}" aria-pressed="false" style="--c:${lineOf(p)[0]}"><svg viewBox="0 0 28 6" aria-hidden="true"><line class="ln" x1="1" x2="27" y1="3" y2="3" stroke-dasharray="${lineOf(p)[1]}"/></svg><span>${esc(p.name)}</span><b data-k="${k + 2}">${worthText(H.at(-1)[k + 2])}</b></button>`).join('')}</div>`;
}
function scrub(e) {
  const svg = e.target.closest?.('.chart'); if (!svg || !G()?.hist?.length) return;
  const H = G().hist, { x } = chartScale(G()), r = svg.getBoundingClientRect(), px = (e.clientX - r.left) / r.width * CH.w;
  const h = H.reduce((a, b) => Math.abs(x(b[0]) - px) < Math.abs(x(a[0]) - px) ? b : a), c = $('#cross');
  c.removeAttribute('hidden'); c.setAttribute('x1', x(h[0])); c.setAttribute('x2', x(h[0]));
  $('#chartNote').textContent = h === H.at(-1) ? `${h[1]}. tur, oyun sonu` : `${h[1]}. tur`;
  for (const b of dlg.querySelectorAll('.keys b')) b.textContent = worthText(h[b.dataset.k]);
}
for (const t of ['pointermove', 'pointerdown']) document.addEventListener(t, scrub);
function momentsHtml(g) {
  const at2 = {}; g.moments.forEach((m, n) => (at2[m.sq] ??= []).push(n));
  const map = BOARD.map((q, i) => { const [r, c] = at(i), l = at2[i]; return `<span class="mc" style="grid-area:${r}/${c};--g:${q.group ? GROUPS[q.group].color : 'var(--line)'}">${l ? `<button data-do="moment" data-v="${l[0]}" data-n="${l.join(' ')}" class="pin" style="--c:${P(g.moments[l[0]].id).color}" aria-label="${q.name}">${l[0] + 1}${l.length > 1 ? '+' : ''}</button>` : ''}</span>`; }).join('');
  return `${chartHtml(g)}<p class="muted">Numaralar oyunun gidişini değiştiren anlar. Birine dokun, yeri parlasın.</p><div class="map">${map}<div class="mid"><small>Kazanan</small><b>${esc(P(g.winner).name)}</b><small>${g.moments.at(-1).r}. turda bitti</small></div></div><ol class="moments">${g.moments.map((m, n) => { const [a, b] = momentText(m); return `<li><button data-do="moment" data-v="${n}" data-n="${n}" style="--c:${P(m.id).color}"><i>${n + 1}</i><span>${a}<small>${b}</small></span><em>${m.r}. tur</em></button></li>`; }).join('')}</ol>`;
}
// Mülk listesi: her mülk bir küçük kutu, dokununca ayrıntısı ve düğmeleri açılır.
function rentNow(i) {
  const q = BOARD[i], o = G().props[i], n = B.groupSquares(i).filter(k => G().props[k]?.owner === o.owner).length;
  if (o.m) return 'ipotekli, kira yok';
  if (q.type === 'sirket') return `kira zar × ${n > 1 ? 100 : 40} bin`;
  return 'kira ' + short((q.type === 'ulasim' ? B.STATION_RENT[n] : o.h ? q.rents[o.h] : q.rents[0] * (full(i) ? 2 : 1)) * G().mul);
}
const tile = i => { const o = G().props[i], s = o.h ? state(o) : BOARD[i].group && full(i) && !o.m ? 'renk tamam' : ''; return `<button class="tile ${o.m ? 'mort' : ''}" style="--g:${gc(i)}" data-do="tile" data-v="${i}"><b>${BOARD[i].name}</b><small>${rentNow(i)}</small>${s ? `<i>${s}</i>` : ''}</button>`; };
const tiles = id => `<div class="tiles">${owned(id).map(tile).join('')}</div>`;
const sideList = s => [...s.props.map(i => `${BOARD[i].name}${G().props[i]?.m ? ' (ipotekli)' : ''}`), s.cash && tl(s.cash), s.cards && `${s.cards} hapisten çıkış kartı`].filter(Boolean).map(x => `<li>${x}</li>`).join('') || '<li>Hiçbir şey</li>';
function side(key, p) {
  const s = tr[key], max = Math.floor(p.cash / 5e4) * 5e4;
  return `<div class="side"><h3>${key === 'give' ? 'Sen veriyorsun' : `${esc(p.name)} veriyor`}</h3><span class="cash" id="${key}Cash">${tl(s.cash)}</span><input type="range" data-side="${key}" min="0" max="${max}" step="50000" value="${s.cash}" aria-label="Para">
  ${owned(p.id).map(i => `<button class="chip ${s.props.includes(i) ? 'on' : ''}" style="--g:${gc(i)}" data-do="pick" data-v="${key}:${i}" ${B.groupSquares(i).some(k => G().props[k]?.h) ? 'disabled title="Önce evler satılmalı"' : ''}>${BOARD[i].name}${G().props[i].m ? ' (ipotekli)' : ''}</button>`).join('') || '<p class="muted">Mülkü yok</p>'}
  ${p.cards ? `<button class="chip ${s.cards ? 'on' : ''}" data-do="pick" data-v="${key}:card">Hapisten çıkış kartı</button>` : ''}</div>`;
}
document.addEventListener('input', e => { const k = e.target.dataset?.side; if (k) { tr[k].cash = +e.target.value; $(`#${k}Cash`).textContent = tl(tr[k].cash); } });
function drawSheet() {
  const g = G(), { v, arg } = sheet; let t = '', h = '';
  if (v === 'cell') {
    const i = arg, q = BOARD[i], o = g.props[i], own = o && P(o.owner); t = q.name; let rows = '';
    const row = (a, b, on) => `<tr class="${on ? 'on' : ''}"><td>${a}</td><td>${b}</td></tr>`;
    if (g.phase === 'dolmus' && g.turn === me && i !== P(me).pos) h += btn('Dolmuşla buraya git', 'ride', i, 'main');
    if (q.price) h += `<div class="deed" style="--g:${gc(i)}"><p>${own ? `Sahibi: <b>${esc(own.name)}</b>${state(o) ? ', ' + state(o) : ''}` : `Sahipsiz. Fiyatı <b>${tl(q.price)}</b>`}</p></div>`;
    if (q.type === 'il') {
      const f = o && full(i); ['Kira', 'Renk tamamken kira', '1 ev', '2 ev', '3 ev', '4 ev', 'Otel'].forEach((n, k) => { rows += row(n, tl((k === 1 ? q.rents[0] * 2 : q.rents[k ? k - 1 : 0]) * G().mul), o && !o.m && (o.h ? k === o.h + 1 : k === (f ? 1 : 0))); });
      rows += row('Bir evin fiyatı', tl(GROUPS[q.group].house));
    } else if (q.type === 'ulasim') { [1, 2, 3, 4].forEach(n => { rows += row(`${n} ulaşım noktası varsa kira`, tl(B.STATION_RENT[n] * G().mul)); }); if (q.effect) h += `<p>${q.effect === 'dolmus' ? 'Buraya gelen, işi bitince istediği kareye gider. Bu yolculukta başlangıç parası alınmaz.' : 'Buraya gelen, işi bitince 1 ile 6 kare arası ileri ya da geri savrulur.'}</p>`; }
    else if (q.type === 'sirket') rows = row('Bir şirket varsa kira', 'zar × 40 bin ₺') + row('İki şirket varsa kira', 'zar × 100 bin ₺');
    else h += `<p>${{ basla: `Her geçişte ${tl(B.SALARY)} alırsın.`, vergi: `Bankaya ${tl(q.amount ?? 0)} ödersin.`, kart: 'Buraya gelen bir kart çeker.', hapis: 'Yolun düştüyse sadece ziyarettesin. Hapse girdiysen çift at, ücret öde ya da kart kullan. Üçüncü denemede ücretsiz çıkarsın.', otopark: 'Burada bir şey olmaz, dinlen.', hapse: 'Doğruca hapse gidersin.' }[q.type]}</p>`;
    if (o?.owner === me) h += manage(i);
    if (rows) h += `<table>${rows}</table>`;
  } else if (v === 'kirilma') { t = 'Kırılma noktaları'; h = momentsHtml(g);
  } else if (v === 'mine') { t = 'Mülklerim'; const l = owned(me); h = `<p>Paran: <b>${tl(P(me).cash)}</b>${P(me).cards ? `, ${P(me).cards} hapisten çıkış kartı` : ''}</p>` + (l.length ? tiles(me) : '<p class="muted">Henüz mülkün yok. Sahipsiz bir kareye gelince satın alabilirsin.</p>'); if (l.length) h += '<p class="muted">Ev yapmak, satmak ya da ipotek için mülke dokun.</p>'; }
  else if (v === 'player') { const p = P(arg); t = esc(p.name); h = `<p>Parası: <b>${tl(p.cash)}</b></p>` + (owned(arg).length ? tiles(arg) : '<p class="muted">Mülkü yok.</p>') + (arg !== me && !p.out && !P(me).out && g.phase !== 'over' ? btn('Teklif ver', 'tradeTo', arg, 'main') : ''); }
  else if (v === 'trade') {
    t = 'Teklif ver'; const o = g.players.filter(p => p.id !== me && !p.out);
    if (P(me).out || !o.length || g.phase === 'over') h = '<p>Şu anda teklif veremezsin.</p>';
    else { if (!o.some(p => p.id === tr.to)) tr.to = o[0].id; h = `<div class="who">${o.map(p => `<button data-do="tradeWho" data-v="${p.id}" class="${p.id === tr.to ? 'on' : ''}" style="--c:${p.color}">${tok(p)}${esc(p.name)}</button>`).join('')}</div><div class="sides">${side('give', P(me))}${side('get', P(tr.to))}</div>${btn('Teklifi gönder', 'sendTrade', '', 'main')}`; }
  } else if (v === 'offer') {
    const o = g.trades.find(x => x.id === arg), inc = o.to === me, other = P(inc ? o.from : o.to); t = inc ? `${esc(other.name)} teklif verdi` : `${esc(other.name)} oyuncusuna teklifin`;
    h = `<div class="sides"><div class="side"><h3>Sen alıyorsun</h3><ul class="rules">${sideList(inc ? o.give : o.get)}</ul></div><div class="side"><h3>Sen veriyorsun</h3><ul class="rules">${sideList(inc ? o.get : o.give)}</ul></div></div>` + (inc ? btn('Kabul et', 'answer', 'accept:' + o.id, 'main', g.phase === 'auction') + btn('Değiştir, karşı teklif yolla', 'counter', o.id) + btn('Reddet', 'answer', 'reject:' + o.id) : btn('Teklifi geri çek', 'answer', 'cancel:' + o.id));
  } else if (v === 'log') { t = 'Geçmiş'; h = `<ol class="log">${logHtml(g)}</ol>`; }
  else if (v === 'entry') { t = esc(arg.text); h = `<table class="info">${arg.info.map(([a, b]) => `<tr><td>${esc(a)}</td><td>${esc(b)}</td></tr>`).join('')}</table>${btn('Bütün geçmiş', 'sheet', 'log')}`; }
  else if (v === 'chat') { t = 'Sohbet'; h = '<div class="msgs" id="msgs"></div><form class="chatform" id="chatform"><input id="chatText" maxlength="300" placeholder="Mesaj yaz" aria-label="Mesaj" autocomplete="off"><button class="main">Gönder</button></form>'; }
  else if (v === 'menu') {
    t = `Oda ${S.code}`; h = `<ul class="rules"><li>Zar at, sahipsiz mülke gelirsen satın al. Almazsan 30 saniyelik açık artırmaya çıkar.</li><li>Başkasının mülküne gelirsen kira ödersin. Başlangıçtan her geçişte 2 milyon ₺ alırsın.</li><li>Bir rengin tamamını alınca ev, dört evden sonra otel yaparsın. Evler eşit dağıtılır.</li><li>Çift atan bir daha oynar, üst üste üç çift atan hapse girer.</li><li>Hapisten ${tl(B.JAIL_FEE)} ödeyerek ya da çift atarak çıkarsın. Üçüncü denemede ücretsiz çıkarsın.</li><li>Dolmuş istediğin kareye götürür, scooter 1 ile 6 kare arası savurur.</li><li>Teklifi istediğin zaman, sıra sende olmasa da verebilirsin.</li><li>Sıradaki gecikirse, son 30 saniyesinde diğerlerinden biri saatin yanındaki +1 ile 1 dakika ekleyebilir. Her turda toplam bir kez.</li><li>Süren dolarsa oyundan atılmazsın, sıra geçer. </li><li>Borcunu ödeyemezsen ev sat, ipotek et, takas yap ya da iflas et. Süren biterse bir tur daha hakkın var; o turda da ödemezsen iflas edersin, neyin varsa alacaklına geçer.</li><li>Bağlantın koparsa aynı linkten geri dön, yerin durur.</li>${g?.mul > 1 ? `<li>Hızlı oyun: kiralar ${g.mul} katı.</li>` : ''}<li>Son kalan kazanır.</li></ul>${btn('Linki kopyala', 'copy')}${P(me).out || g.phase === 'over' ? '' : btn('Oyundan çekil', 'sheet', 'quit', 'danger')}`;
  } else if (v === 'quit') { t = 'İflas ediyor musun?'; const d = (g.phase === 'debt' && g.turn === me ? g.debts : P(me).owed)[0]?.to; h = `<p>Bütün paran ve mülklerin ${d ? esc(P(d).name) + ' oyuncusuna' : 'bankaya'} gider. Geri alınamaz; oyunu izlemeye devam edebilirsin.</p>${btn('Evet, iflas et', 'quit', '', 'main')}${btn('Vazgeç', 'close')}`; }
  $('#sheetBody').innerHTML = `<div class="head">${sheet.back ? '<button data-do="back">Geri</button>' : ''}<h2>${t}</h2><button data-do="close">Kapat</button></div>${h}`;
  if (v === 'chat') drawChat();
}
function drawChat() { const m = $('#msgs'); m.innerHTML = chat.map(c => `<p><b style="--c:${c.color}">${esc(c.name)}</b> ${esc(c.text)}</p>`).join('') || '<p class="muted">Henüz mesaj yok.</p>'; m.scrollTop = m.scrollHeight; }

// ---------- tıklamalar ----------
const DO = {
  create() { const n = name(); if (n) enter({ t: 'create', name: n }); },
  mute() { muted = !muted; if (muted) try { playing?.stop(); } catch {} store.set('sessiz', muted ? '1' : null); drawMute(); sound('para'); },
  resume() { const { code } = saved(); history.replaceState(null, '', '?oda=' + code); enter(join({ code, key: store.get('anahtar-' + code) })); },
  fresh() { homeErr = ''; history.replaceState(null, '', location.pathname); home(); },
  wa() { window.open('https://wa.me/?text=' + encodeURIComponent(`Yedi Tepe oynuyoruz, gel: ${location.href}`), '_blank', 'noopener'); },
  async copy() { try { await navigator.clipboard.writeText(location.href); toast('Link kopyalandı.'); } catch { prompt('Linki kopyala:', location.href); } },
  token: v => send({ t: 'token', v }), drop: v => send({ t: 'drop', id: v }), money: v => send({ t: 'settings', money: +v }), minutes: v => send({ t: 'settings', minutes: +v }), quick: v => send({ t: 'settings', quick: v === 'true' }), step: v => send({ t: 'settings', step: v === 'true' }), start: () => send({ t: 'start' }), leave: () => send({ t: 'leave' }), again: () => send({ t: 'again' }),
  sheet: v => openSheet(v), close: closeSheet, tile: v => openSheet('cell', +v, { v: sheet.v, arg: sheet.arg }), back: () => openSheet(sheet.back.v, sheet.back.arg), cell: v => { const g = G(); if (g.phase === 'dolmus' && g.turn === me) DO.ride(v); else openSheet('cell', +v); }, player: v => openSheet('player', v), offer: v => openSheet('offer', +v), entry: v => { const l = logShown[+v]; if (l) openSheet('entry', l); },
  act: v => act(v), bid: v => act('bid', { amount: +v }), pass: () => act('pass'),
  ride(v) { act('ride', { to: +v }); closeSheet(); },
  manage(v) { const [a, i] = v.split(':'); act(a, { sq: +i }); },
  tradeTo(v) { openSheet('trade', { to: v, give: { props: [], cash: 0, cards: 0 }, get: { props: [], cash: 0, cards: 0 } }); },
  tradeWho(v) { tr.to = v; tr.get = { props: [], cash: 0, cards: 0 }; drawSheet(); },
  pick(v) { const [k, x] = v.split(':'), s = tr[k]; if (x === 'card') s.cards = s.cards ? 0 : 1; else { const i = +x; s.props = s.props.includes(i) ? s.props.filter(y => y !== i) : [...s.props, i]; } const y = dlg.scrollTop; drawSheet(); dlg.scrollTop = y; },
  sendTrade() { if (![tr.give, tr.get].some(s => s.props.length || s.cash || s.cards)) return toast('Önce bir mülk ya da para ekle.'); act('offer', tr); closeSheet(); },
  answer(v) { const [a, id] = v.split(':'); act(a, { id: +id }); closeSheet(); },
  counter(v) { const o = G().trades.find(t => t.id === +v); if (o) openSheet('trade', { to: o.from, give: structuredClone(o.get), get: structuredClone(o.give) }); },
  quit() { act('quit'); closeSheet(); },
  line(v, el) { // bir oyuncuyu öne çıkar, ötekiler solsun
    const on = el.getAttribute('aria-pressed') !== 'true';
    for (const b of dlg.querySelectorAll('.keys button')) b.setAttribute('aria-pressed', on && b === el);
    for (const x of dlg.querySelectorAll('.ln, .cm')) x.classList.toggle('dim', on && x.dataset.p !== v);
  },
  moment(v, el) { // haritadaki noktaya basınca o karedeki bütün anlar, listeye basınca yalnız o an
    const pin = el.classList.contains('pin'), on = pin ? el.dataset.n.split(' ') : [v];
    for (const b of dlg.querySelectorAll('[data-do=moment]')) b.classList.toggle('sel', b.dataset.n.split(' ').some(n => on.includes(n)));
    if (el.classList.contains('cm')) { const [a, b] = momentText(G().moments[v]); $('#chartNote').innerHTML = `${G().moments[v].r}. tur: ${a}<br>${b}`; return; }
    dlg.querySelector(pin ? '.moments .sel' : '.map').scrollIntoView({ block: pin ? 'nearest' : 'center', behavior: 'smooth' });
  },
};
document.addEventListener('click', e => { const b = e.target.closest('[data-do]'); if (b && !b.disabled) DO[b.dataset.do](b.dataset.v, b); });

// ---------- açılış ----------
{
  const code = urlCode(), key = code && store.get('anahtar-' + code);
  home();
  if (key) { wanted = { code, key }; connect(); }
}
