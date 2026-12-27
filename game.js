import { randomInt } from 'node:crypto';
import {
  BOARD, GROUPS, STATION_RENT, UTIL_MULT, SALARY, JAIL_FEE, AUCTION_SECONDS, BID_STEP, HEAVY, HEAVY_CLIPS,
  short, ownable, groupSquares, mortgageValue, unmortgageCost,
} from './public/board.js';
import { CARDS } from './cards.js';

const tl = n => n.toLocaleString('tr-TR') + ' ₺';

export class Game {
  // players: [{id, name, token, color}]
  constructor(players, { money, turnMs, quick = null, step = false }, now = Date.now(), rnd = randomInt) {
    this.rnd = rnd;
    this.turnMs = turnMs;
    this.players = players.map(p => ({ ...p, cash: money, pos: 0, jail: 0, cards: 0, skip: false, out: false, on: true, owed: [] }));
    this.props = {}; // kare -> {owner, h, m}
    this.step = step; this.built = {}; // sırayla ev: renk -> {id, h}; sahibinin sırası yeniden gelene dek h üstüne çıkılmaz
    this.mul = quick?.mul ?? 1;
    if (quick) { const all = this.shuffle(BOARD.map((_, i) => i).filter(ownable)); for (const p of this.players) for (let k = 0; k < quick.deal; k++) this.props[all.pop()] = { owner: p.id, h: 0, m: false }; }
    this.hist = []; this.t = 0; this.stride = 1; // hist: [tur no, el no, oyuncuların servetleri...]
    this.moments = []; this.round = 1; this.full = this.fullNow(); // oyun sonu haritası için dönüm noktaları
    this.decks = { sans: this.shuffle(CARDS.sans), fon: this.shuffle(CARDS.fon) };
    this.events = []; this.seq = 0; this.log = [];
    this.trades = []; this.tradeId = 0;
    this.debts = []; this.cont = null; this.auction = null; this.how = [];
    this.dice = [1, 1]; this.winner = null; this.card = null;
    this.now = now;
    this.turn = this.rnd(this.players.length);
    this.beginTurn();
    this.say(`Oyun başladı. İlk sıra: ${this.cur.name}.`);
  }

  shuffle(a) {
    a = a.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = this.rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }
  get cur() { return this.players[this.turn]; }
  get alive() { return this.players.filter(p => !p.out); }
  find(id) { return this.players.find(p => p.id === id); }
  // text: kısa satır; info: dokununca açılan [başlık, değer] satırları
  say(text, id = null, info = null) { this.log.push({ text, id, info }); if (this.log.length > 60) this.log.shift(); }
  came() { return this.how.join(', sonra '); }
  emit(e) { this.events.push({ ...e, n: ++this.seq }); } // n: sıra numarası, olayların kendi alanı olamaz

  // ---- kırılma noktaları ----
  // Kayıt her hamlede telefonlara gittiği için liste kısa tutulur: iflaslar kalır, gerisinin en ağır 10'u.
  moment(m, score) {
    const same = this.moments.find(x => x.k === m.k && x.k !== 'iflas' && x.id === m.id && x.sq === m.sq && x.to === m.to);
    if (same) { if (same.score >= score) return; this.moments.splice(this.moments.indexOf(same), 1); }
    this.moments.push({ ...m, r: this.round, t: this.t, score });
    const rest = this.moments.filter(x => x.k !== 'iflas');
    if (rest.length > 10) this.moments.splice(this.moments.indexOf(rest.reduce((a, b) => b.score < a.score ? b : a)), 1);
  }
  // Servet: para + mülklerin fiyatı (ipotekliyse bankaya borcu düşülür) + evlere ödenen.
  worth(p) {
    let w = p.cash;
    for (const [i, o] of Object.entries(this.props)) if (o.owner === p.id) w += BOARD[i].price - (o.m ? mortgageValue(i) : 0) + (o.h ? o.h * GROUPS[BOARD[i].group].house : 0);
    return w;
  }
  // Uzun oyunda kayıt şişmesin: 160 noktayı geçince seyreltilir.
  record(last = false) {
    if (last) this.t++;
    else if (this.t % this.stride) return;
    this.hist.push([this.t, this.round, ...this.players.map(p => Math.round(this.worth(p) / 1e4))]);
    if (this.hist.length > 160) { this.stride *= 2; this.hist = this.hist.filter((h, i) => !i || h[0] % this.stride === 0 || (last && h[0] === this.t)); }
  }
  fullNow() {
    const f = {};
    for (const k in GROUPS) { const sq = BOARD.findIndex(s => s.group === k), o = this.props[sq]?.owner; if (o && groupSquares(sq).every(i => this.props[i]?.owner === o)) f[k] = o; }
    return f;
  }
  // got: az önce el değiştiren kareler
  checkSets(got) {
    const f = this.fullNow();
    for (const k in f) if (this.full[k] !== f[k]) { const g = BOARD.flatMap((s, i) => s.group === k ? [i] : []); this.moment({ k: 'renk', id: f[k], sq: got.find(i => g.includes(i)) ?? g[0] }, 6e6 + GROUPS[k].house * 3); }
    this.full = f;
  }

  beginTurn() {
    this.record(); this.t++;
    this.phase = 'roll'; this.doubles = 0; this.again = false; this.forceEnd = false;
    this.debts = []; this.cont = null; this.how = []; this.given = []; // given: bu tura süre ekleyen (turda tek hak)
    this.deadline = this.now + this.turnMs;
    // Önceki turundan kalan borç, zar atmadan önce kapanır.
    const p = this.cur;
    for (const k in this.built) if (this.built[k].id === p.id) delete this.built[k];
    if (p.owed.length) { this.how = ['önceki turdan kaldı']; const d = p.owed; p.owed = []; this.phase = 'owed'; this.owe(d, 'roll'); }
  }
  nextTurn() {
    if (this.phase === 'over') return;
    for (;;) {
      this.turn = (this.turn + 1) % this.players.length;
      if (!this.turn) this.round++;
      const p = this.cur;
      if (p.out) continue;
      if (p.skip) { p.skip = false; this.say(`${p.name} trafikte, bu turu bekliyor.`, p.id); continue; }
      break;
    }
    this.card = null;
    this.beginTurn();
  }

  // ---- hareket ----
  walk(p, n) {
    const from = p.pos, raw = from + n;
    p.pos = (raw + 40) % 40;
    this.emit({ t: 'walk', id: p.id, from, steps: n });
    if (n > 0 && raw >= 40) this.salary(p);
  }
  salary(p) { p.cash += SALARY; this.say(`${p.name}: +${short(SALARY)} başlangıç`, p.id, [['Kim', p.name], ['Tutar', '+' + tl(SALARY)], ['Kimden', 'Banka'], ['Neden', 'Başlangıç karesinden geçti'], ['Nasıl', this.came()], ['Kalan parası', tl(p.cash)]]); }
  toJail(p) {
    p.pos = 10; p.jail = 1; this.again = false;
    this.emit({ t: 'jump', id: p.id, to: 10 });
    this.say(`${p.name} hapse girdi`, p.id, [['Kim', p.name], ['Nasıl', this.came()]]);
    this.finishMove();
  }
  land() {
    const p = this.cur, i = p.pos, sq = BOARD[i];
    if (sq.effect === 'dolmus') this.emit({ t: 'korna' });
    if (sq.price) {
      const o = this.props[i];
      if (!o) { this.phase = 'buy'; return; }
      if (o.owner !== p.id && !o.m) {
        const to = this.find(o.owner), rent = this.rent(i);
        return this.owe([{ to: to.id, amount: rent, tag: 'kira', why: `${sq.name} kirası. ${this.rentWhy(i)}` }]);
      }
      return this.afterSquare();
    }
    if (sq.type === 'vergi') {
      return this.owe([{ to: null, amount: sq.amount, tag: 'vergi', why: `${sq.name} karesine geldi` }]);
    }
    if (sq.type === 'kart') return this.draw(sq.deck);
    if (sq.type === 'hapse') return this.toJail(p);
    this.finishMove();
  }
  afterSquare() {
    if (this.forceEnd) return this.nextTurn();
    const p = this.cur, fx = BOARD[p.pos].effect;
    if (p.jail) return this.finishMove();
    if (fx === 'dolmus') { this.phase = 'dolmus'; return; }
    if (fx === 'scooter') {
      const n = (this.rnd(6) + 1) * (this.rnd(2) ? 1 : -1);
      const s = `scooter ${Math.abs(n)} kare ${n > 0 ? 'ileri' : 'geri'} savurdu`;
      this.how.push(s); this.say(`${p.name}: ${s}`, p.id);
      this.walk(p, n);
      return this.land();
    }
    this.finishMove();
  }
  finishMove() {
    if (this.forceEnd) return this.nextTurn();
    if (this.again) { this.again = false; this.phase = 'roll'; this.deadline = this.now + this.turnMs; }
    else this.phase = 'end';
  }
  // Oyun duraklayıp dönünce bütün süreleri kaydırır.
  shift(ms) { this.now += ms; if (this.deadline) this.deadline += ms; if (this.auction) this.auction.until += ms; }
  save() { const { rnd, events, ...rest } = this; return rest; }
  static load(d) {
    const g = Object.assign(Object.create(Game.prototype), { moments: [], round: 1, built: {}, hist: [], t: 0, stride: 1 }, d, { rnd: randomInt, events: [] });
    g.full ??= g.fullNow(); return g;
  }

  rent(i) { return this.baseRent(i) * this.mul; }
  baseRent(i) {
    const sq = BOARD[i], o = this.props[i], grp = groupSquares(i);
    const n = grp.filter(k => this.props[k]?.owner === o.owner).length;
    if (sq.type === 'ulasim') return STATION_RENT[n];
    if (sq.type === 'sirket') return (this.dice[0] + this.dice[1]) * UTIL_MULT[n];
    if (o.h) return sq.rents[o.h];
    return sq.rents[0] * (n === grp.length ? 2 : 1);
  }

  rentWhy(i) {
    const sq = BOARD[i], o = this.props[i], grp = groupSquares(i), n = grp.filter(k => this.props[k]?.owner === o.owner).length;
    if (sq.type === 'ulasim') return `Sahibinin ${n} ulaşım noktası var`;
    if (sq.type === 'sirket') return `Zar toplamı ${this.dice[0] + this.dice[1]} × ${tl(UTIL_MULT[n])}`;
    if (o.h) return o.h === 5 ? 'Üzerinde otel var' : `Üzerinde ${o.h} ev var`;
    return n === grp.length ? 'Sahibi bu rengin tamamını aldığı için kira iki kat' : 'Üzerinde ev yok';
  }

  draw(name) {
    const p = this.cur, deck = this.decks[name], c = deck.shift();
    if (c.free) { c.deck = name; p.cards++; (this.held ??= []).push(c); } else deck.push(c);
    this.card = { deck: name, text: c.text, money: c.money ?? null };
    this.emit({ t: 'card', id: p.id, card: this.card });
    if (c.money > 0) p.cash += c.money;
    const title = name === 'sans' ? 'Şans' : 'Kamu Fonu', sign = c.money ? (c.money > 0 ? '+' : '−') : '';
    this.say(`${p.name}: ${title} kartı${c.money ? ` ${sign}${short(Math.abs(c.money))}` : ''}`, p.id, [['Kim', p.name], ['Kart', c.text],
      ...(c.money ? [['Tutar', sign + tl(Math.abs(c.money))], [c.money > 0 ? 'Kimden' : 'Kime', 'Banka']] : []), ['Nasıl geldi', this.came()]]);
    if (c.jail || c.to !== undefined || c.back) this.how.push(`${title} kartı gönderdi`);
    if (c.money < 0) return this.owe([{ to: null, amount: -c.money }]);
    if (c.skip) p.skip = true;
    if (c.jail) return this.toJail(p);
    if (c.to !== undefined) { this.walk(p, (c.to - p.pos + 40) % 40); return this.land(); }
    if (c.back) { this.walk(p, -c.back); return this.land(); }
    if (c.birthday) for (const q of this.alive) if (q !== p) { const x = Math.min(q.cash, c.birthday); q.cash -= x; p.cash += x; if (x) this.say(`${q.name} → ${p.name}: ${short(x)} doğum günü`, q.id, [['Kim', q.name], ['Kime', p.name], ['Tutar', tl(x)], ['Neden', c.text], ['Kalan parası', tl(q.cash)]]); }
    if (c.payEach) return this.owe(this.alive.filter(q => q !== p).map(q => ({ to: q.id, amount: c.payEach, tag: 'kart', why: c.text })));
    if (c.repair) {
      let sum = 0;
      for (const o of Object.values(this.props)) if (o.owner === p.id && o.h) sum += o.h === 5 ? c.repair[1] : o.h * c.repair[0];
      if (sum) return this.owe([{ to: null, amount: sum, tag: 'bina masrafı', why: c.text }]);
    }
    this.finishMove();
  }

  // ---- borç ----
  owe(debts, cont = 'square') {
    // Kaydın adı sunucudan gelir ki sayfası eski kalan telefon da aynı sesi çalsın. Sonraki tura kalan borçta tekrar çalmaz.
    const hotel = debts[0]?.tag === 'kira' && this.props[this.cur.pos]?.h === 5;
    if (cont !== 'roll' && (hotel || debts.reduce((s, d) => s + d.amount, 0) >= HEAVY)) this.emit({ t: 'agir', k: HEAVY_CLIPS[randomInt(HEAVY_CLIPS.length)] });
    this.debts = debts; this.cont = cont; this.settle();
  }
  settle() {
    const p = this.cur;
    while (this.debts.length) {
      const d = this.debts[0];
      if (p.cash < d.amount) {
        if (this.phase !== 'debt') this.emit({ t: 'bakiye' });
        if (this.phase !== 'debt') this.say(`${p.name}: ${short(d.amount)} borcu var`, p.id, [['Kim', p.name], ['Kime', d.to ? this.find(d.to).name : 'Banka'], ['Borç', tl(d.amount)], ['Eksik para', tl(d.amount - p.cash)], ['Neden', d.why ?? 'Çektiği kart'], ['Nasıl geldi', this.came()]]);
        this.phase = 'debt'; return;
      }
      if (d.amount >= 1e6) this.moment({ k: 'odeme', id: p.id, to: d.to, sq: p.pos, amount: d.amount, tag: d.tag ?? 'kart' }, d.amount * (1 + d.amount / p.cash));
      p.cash -= d.amount;
      if (d.to) this.find(d.to).cash += d.amount;
      this.emit({ t: 'pay', from: p.id, to: d.to, amount: d.amount });
      if (d.tag) {
        const to = d.to ? this.find(d.to).name : null;
        this.say(to ? `${p.name} → ${to}: ${short(d.amount)} ${d.tag}` : `${p.name}: −${short(d.amount)} ${d.tag}`, p.id,
          [['Kim', p.name], ['Kime', to ?? 'Banka'], ['Tutar', tl(d.amount)], ['Neden', d.why], ['Nasıl geldi', this.came()], ['Kalan parası', tl(p.cash)]]);
      }
      this.debts.shift();
    }
    const c = this.cont; this.cont = null;
    if (c === 'jail') {
      p.jail = 0;
      if (this.forceEnd) return this.nextTurn();
      this.walk(p, this.dice[0] + this.dice[1]);
      return this.land();
    }
    if (c === 'roll') { this.phase = 'roll'; return; }
    if (c === 'square') this.afterSquare();
  }
  bankrupt(p, creditorId, why = 'Kendisi karar verdi') {
    const c = creditorId && this.find(creditorId), had = Object.keys(this.props).map(Number).filter(i => this.props[i].owner === p.id);
    this.moment({ k: 'iflas', id: p.id, to: c ? c.id : null, sq: p.pos }, 1e12);
    for (const [i, o] of Object.entries(this.props)) if (o.owner === p.id) {
      if (o.h) { p.cash += o.h * GROUPS[BOARD[i].group].house / 2; o.h = 0; }
      if (c) o.owner = c.id; else delete this.props[i];
    }
    if (c) { c.cash += p.cash; c.cards += p.cards; }
    else for (let k = 0; k < p.cards; k++) this.returnCard();
    p.cash = 0; p.cards = 0; p.owed = []; p.out = true;
    this.checkSets(had);
    for (const q of this.players) q.owed = q.owed.filter(d => d.to !== p.id);
    p.jail = 0; p.skip = false;
    this.trades = this.trades.filter(t => t.from !== p.id && t.to !== p.id);
    this.emit({ t: 'out', id: p.id });
    this.say(`${p.name} iflas etti`, p.id, [['Kim', p.name], ['Neden', why], ['Mülkleri ve parası', c ? c.name + ' aldı' : 'Bankaya kaldı']]);
    if (this.alive.length === 1) {
      this.phase = 'over'; this.winner = this.alive[0].id; this.debts = []; this.cont = null;
      this.trades = []; this.deadline = null; this.record(true);
      this.say(`${this.alive[0].name} oyunu kazandı!`, this.winner);
      return;
    }
    if (p === this.cur) return this.nextTurn();
    if (this.phase === 'debt') { this.debts = this.debts.filter(d => d.to !== p.id); this.settle(); }
  }
  returnCard() { const c = this.held.shift(); this.decks[c.deck].push(c); }

  // ---- açık artırma ----
  startAuction() {
    this.auction = { sq: this.cur.pos, bid: 0, by: null, passed: [], until: this.now + AUCTION_SECONDS * 1000, left: this.deadline - this.now };
    this.phase = 'auction';
    this.say(`${BOARD[this.cur.pos].name} açık artırmada.`);
  }
  checkAuction() {
    const a = this.auction;
    if (!a) return;
    const waiting = this.alive.filter(p => p.id !== a.by && p.on && !a.passed.includes(p.id) && p.cash >= a.bid + BID_STEP);
    if (waiting.length && this.now < a.until) return;
    this.auction = null;
    if (a.by) {
      const w = this.find(a.by);
      w.cash -= a.bid; this.props[a.sq] = { owner: w.id, h: 0, m: false };
      this.emit({ t: 'buy', id: w.id, sq: a.sq }); this.checkSets([a.sq]);
      this.say(`${w.name}: ${BOARD[a.sq].name}, artırmada ${short(a.bid)}`, w.id, [['Kim', w.name], ['Ne aldı', BOARD[a.sq].name], ['Ödediği', tl(a.bid)], ['Normal fiyatı', tl(BOARD[a.sq].price)], ['Neden', 'Açık artırmada en yüksek teklifi verdi'], ['Kalan parası', tl(w.cash)]]);
    } else this.say(`${BOARD[a.sq].name} için teklif gelmedi, boş kaldı.`);
    this.deadline = this.now + Math.max(a.left, 45000);
    this.afterSquare();
  }

  // ---- takas ----
  checkTrade(t) {
    const A = this.find(t.from), Z = this.find(t.to);
    if (!A || !Z || A === Z || A.out || Z.out) return 'Bu oyuncuya teklif verilemez.';
    for (const [p, s] of [[A, t.give], [Z, t.get]]) {
      if (s.cash > p.cash) return `${p.name} oyuncusunun o kadar parası yok.`;
      if (s.cards > p.cards) return `${p.name} oyuncusunda o kart yok.`;
      for (const i of s.props) {
        if (this.props[i]?.owner !== p.id) return `${BOARD[i].name} artık ${p.name} oyuncusunda değil.`;
        if (groupSquares(i).some(k => this.props[k]?.h)) return `${BOARD[i].name} grubunda ev var, önce evler satılmalı.`;
      }
    }
    return null;
  }

  // ---- oyuncu hamleleri: hata metni ya da null döner ----
  act(id, a, now = Date.now()) {
    this.now = now;
    const p = this.find(id);
    if (!p || p.out) return 'Oyunda değilsin.';
    if (this.phase === 'over') return 'Oyun bitti.';
    if (this.phase === 'auction') {
      const err = this.auctionAct(p, a);
      if (!err) this.checkAuction();
      return err;
    }
    if (a.a === 'extend') {
      if (p === this.cur) return 'Süreyi sana ancak diğer oyuncular ekleyebilir.';
      if ((this.given ??= []).length) return 'Bu tura zaten 1 dakika eklendi.';
      if (this.deadline - now > 30e3) return 'Son 30 saniyeye girince ekleyebilirsin.';
      this.given.push(p.id); this.deadline = Math.max(this.deadline, now) + 60e3;
      this.emit({ t: 'extend', from: p.id, to: this.cur.id });
      this.say(`${p.name} → ${this.cur.name}: +1 dakika`, p.id);
      return null;
    }
    const own = this.ownAct(p, a);
    if (own !== undefined) { if (!own && this.phase === 'debt') this.settle(); return own; }
    if (p !== this.cur) return 'Sıra sende değil.';
    return this.turnAct(p, a);
  }
  auctionAct(p, a) {
    const u = this.auction;
    if (a.a === 'bid') {
      if (u.passed.includes(p.id)) return 'Artırmadan çekildin.';
      if (u.by === p.id) return 'En yüksek teklif zaten senin.';
      if (!Number.isSafeInteger(a.amount) || a.amount < u.bid + BID_STEP) return 'Senden önce daha yüksek teklif geldi.';
      if (a.amount > p.cash) return 'Paran yetmiyor.';
      u.bid = a.amount; u.by = p.id; return null;
    }
    if (a.a === 'pass') {
      if (u.by === p.id) return 'En yüksek teklif senin, çekilemezsin.';
      if (!u.passed.includes(p.id)) u.passed.push(p.id);
      return null;
    }
    return 'Önce açık artırma bitsin.';
  }
  // Sıra beklemeden yapılabilenler
  ownAct(p, a) {
    const i = a.sq, o = Number.isInteger(i) && i >= 0 && i < 40 ? this.props[i] : null;
    const mine = o?.owner === p.id, sq = o && BOARD[i];
    switch (a.a) {
      case 'build': {
        if (!mine || sq.type !== 'il') return 'Buraya ev yapamazsın.';
        const g = groupSquares(i);
        if (!g.every(k => this.props[k]?.owner === p.id)) return 'Önce bu rengin tamamını al.';
        if (g.some(k => this.props[k].m)) return 'Bu renkte ipotekli ilçe var.';
        if (o.h >= 5) return 'Zaten otel var.';
        if (g.some(k => this.props[k].h < o.h)) return 'Evleri eşit dağıt: önce diğer ilçeye yap.';
        if (this.step && p !== this.cur) return 'Evi ancak sıra sendeyken yapabilirsin.';
        const b = this.step && this.built[sq.group];
        if (b && b.id === p.id && o.h >= b.h) return 'Bu renge sıradaki evi, sıran tekrar gelince yapabilirsin.';
        const c = GROUPS[sq.group].house;
        if (p.cash < c) return 'Paran yetmiyor.';
        p.cash -= c; o.h++;
        if (this.step) this.built[sq.group] = { id: p.id, h: o.h };
        if (o.h === 5) this.moment({ k: 'otel', id: p.id, sq: i }, 3e6 + c * 3);
        this.say(`${p.name}: ${sq.name}, ${o.h === 5 ? 'otel' : 'yeni ev'}`, p.id, [['Kim', p.name], ['Nerede', sq.name], ['Ne yaptı', o.h === 5 ? 'Otel' : `${o.h}. ev`], ['Ödediği', tl(c)], ['Yeni kira', tl(sq.rents[o.h] * this.mul)], ['Kalan parası', tl(p.cash)]]);
        return null;
      }
      case 'sell': {
        if (!mine || !o.h) return 'Burada satılacak ev yok.';
        if (groupSquares(i).some(k => this.props[k].h > o.h)) return 'Evleri eşit azalt: önce diğer ilçeden sat.';
        o.h--; p.cash += GROUPS[sq.group].house / 2;
        this.say(`${p.name}: ${sq.name}, ev satıldı`, p.id, [['Kim', p.name], ['Nerede', sq.name], ['Aldığı', tl(GROUPS[sq.group].house / 2)], ['Parası', tl(p.cash)]]);
        return null;
      }
      case 'mortgage':
        if (!mine || o.m) return 'İpotek edilemez.';
        if (groupSquares(i).some(k => this.props[k]?.h)) return 'Önce bu renkteki evleri sat.';
        o.m = true; p.cash += mortgageValue(i);
        this.say(`${p.name}: ${sq.name} ipotek`, p.id, [['Kim', p.name], ['Ne', `${sq.name} mülkünü ipotek etti, artık kira getirmez`], ['Bankadan aldığı', tl(mortgageValue(i))], ['Parası', tl(p.cash)]]);
        return null;
      case 'unmortgage':
        if (!mine || !o.m) return 'İpotekli değil.';
        if (p.cash < unmortgageCost(i)) return 'Paran yetmiyor.';
        p.cash -= unmortgageCost(i); o.m = false;
        this.say(`${p.name}: ${sq.name} ipoteği kalktı`, p.id, [['Kim', p.name], ['Bankaya ödediği', tl(unmortgageCost(i))], ['Kalan parası', tl(p.cash)]]);
        return null;
      case 'offer': {
        const side = s => ({
          props: [...new Set(Array.isArray(s?.props) ? s.props : [])].filter(k => Number.isInteger(k) && k >= 0 && k < 40 && ownable(k)),
          cash: Number.isSafeInteger(s?.cash) && s.cash > 0 ? s.cash : 0,
          cards: Number.isInteger(s?.cards) && s.cards > 0 ? s.cards : 0,
        });
        const t = { id: ++this.tradeId, from: p.id, to: a.to, give: side(a.give), get: side(a.get) };
        const empty = s => !s.props.length && !s.cash && !s.cards;
        if (empty(t.give) && empty(t.get)) return 'Teklif boş.';
        const e = this.checkTrade(t);
        if (e) return e;
        // Aynı iki oyuncu arasında tek açık teklif: karşı teklif eskisinin yerine geçer.
        this.trades = this.trades.filter(x => !(x.from === t.from && x.to === t.to) && !(x.from === t.to && x.to === t.from));
        this.trades.push(t);
        this.emit({ t: 'offer', from: t.from, to: t.to });
        this.say(`${p.name} → ${this.find(t.to).name}: teklif`, p.id);
        return null;
      }
      case 'accept': case 'reject': case 'cancel': {
        const t = this.trades.find(x => x.id === a.id && (a.a === 'cancel' ? x.from : x.to) === p.id);
        if (!t) return 'Bu teklif artık geçerli değil.';
        this.trades = this.trades.filter(x => x !== t);
        const A = this.find(t.from);
        if (a.a === 'cancel') return null;
        if (a.a === 'reject') { this.emit({ t: 'rejected', from: p.id, to: A.id }); this.say(`${A.name} → ${p.name}: teklif reddedildi`, p.id); return null; }
        const e = this.checkTrade(t);
        if (e) return e;
        for (const [x, y, s] of [[A, p, t.give], [p, A, t.get]]) {
          x.cash -= s.cash; y.cash += s.cash; x.cards -= s.cards; y.cards += s.cards;
          for (const k of s.props) this.props[k].owner = y.id;
        }
        this.emit({ t: 'deal', from: A.id, to: p.id }); this.checkSets([...t.give.props, ...t.get.props]);
        const list = s => [...s.props.map(k => BOARD[k].name), ...(s.cash ? [tl(s.cash)] : []), ...(s.cards ? ['Hapisten çıkış kartı'] : [])].join(', ') || 'Hiçbir şey';
        this.say(`${A.name} ⇄ ${p.name}: takas`, p.id, [[`${A.name} verdi`, list(t.give)], [`${p.name} verdi`, list(t.get)], ['Neden', 'Teklif kabul edildi']]);
        return null;
      }
      case 'quit':
        this.bankrupt(p, (p === this.cur && this.phase === 'debt' ? this.debts : p.owed)[0]?.to ?? null);
        return null;
    }
    return undefined;
  }
  turnAct(p, a) {
    const ph = this.phase, no = 'Bunu şu anda yapamazsın.';
    switch (a.a) {
      case 'roll': {
        if (ph !== 'roll') return no;
        const [x, y] = this.dice = [this.rnd(6) + 1, this.rnd(6) + 1];
        this.card = null;
        this.emit({ t: 'dice', id: p.id, dice: [x, y] });
        this.how = [`${x} + ${y} zar attı`];
        this.say(`${p.name}: ${x} + ${y} attı`, p.id, [['Kim', p.name], ['Zar', `${x} + ${y} = ${x + y}`], ['Nereden attı', BOARD[p.pos].name], ...(x === y ? [['Not', 'Çift attı']] : [])]);
        if (p.jail) {
          if (x === y) { p.jail = 0; this.say(`${p.name} çift attı, hapisten çıktı.`, p.id); }
          else if (++p.jail > 3) { p.jail = 0; this.say(`${p.name} hapisten ücretsiz çıktı`, p.id, [['Kim', p.name], ['Neden', 'Üçüncü denemesiydi']]); }
          else { this.phase = 'end'; return null; }
        } else if (x === y) {
          if (++this.doubles === 3) { this.how.push('üst üste üç çift attı'); this.toJail(p); return null; }
          this.again = true;
        }
        this.walk(p, x + y);
        this.land();
        return null;
      }
      case 'payjail':
        if (ph !== 'roll' || !p.jail) return no;
        if (p.cash < JAIL_FEE) return 'Paran yetmiyor.';
        p.cash -= JAIL_FEE; p.jail = 0; this.say(`${p.name}: −${short(JAIL_FEE)} hapis ücreti`, p.id, [['Kim', p.name], ['Kime', 'Banka'], ['Tutar', tl(JAIL_FEE)], ['Neden', 'Hapisten çıkmak için ödedi'], ['Kalan parası', tl(p.cash)]]);
        return null;
      case 'usecard':
        if (ph !== 'roll' || !p.jail || !p.cards) return no;
        p.cards--; p.jail = 0; this.returnCard(); this.say(`${p.name} kart kullanıp hapisten çıktı.`, p.id);
        return null;
      case 'buy': {
        if (ph !== 'buy') return no;
        const sq = BOARD[p.pos];
        if (p.cash < sq.price) return 'Paran yetmiyor.';
        p.cash -= sq.price; this.props[p.pos] = { owner: p.id, h: 0, m: false };
        this.emit({ t: 'buy', id: p.id, sq: p.pos }); this.checkSets([p.pos]);
        this.say(`${p.name}: ${sq.name} aldı, ${short(sq.price)}`, p.id, [['Kim', p.name], ['Ne aldı', sq.name], ['Ödediği', tl(sq.price)], ['Kime', 'Banka'], ['Nasıl geldi', this.came()], ['Kalan parası', tl(p.cash)]]);
        this.afterSquare();
        return null;
      }
      case 'decline':
        if (ph !== 'buy') return no;
        this.startAuction(); this.checkAuction();
        return null;
      case 'ride': {
        if (ph !== 'dolmus') return no;
        if (a.to === p.pos) { this.finishMove(); return null; }
        if (!Number.isInteger(a.to) || a.to < 0 || a.to > 39) return 'Geçersiz kare.';
        p.pos = a.to;
        this.emit({ t: 'jump', id: p.id, to: a.to });
        this.how.push('dolmuşla geldi');
        this.say(`${p.name}: dolmuşla ${BOARD[a.to].name}`, p.id);
        this.land();
        return null;
      }
      case 'end':
        if (ph !== 'end') return no;
        this.nextTurn();
        return null;
    }
    return 'Bilinmeyen hamle.';
  }

  // Süre kontrolü. Bir şey değiştiyse true.
  tick(now = Date.now()) {
    this.now = now;
    if (this.phase === 'over') return false;
    if (this.phase === 'auction') { this.checkAuction(); return this.phase !== 'auction'; }
    if (now < this.deadline) return false;
    const p = this.cur;
    this.say(`${p.name} için süre doldu, sıra geçti.`, p.id);
    this.forceEnd = true; this.again = false;
    if (this.phase === 'buy') { this.startAuction(); this.checkAuction(); }
    else if (this.phase === 'debt' && this.cont === 'roll') this.bankrupt(p, this.debts[0].to, 'Borcunu ikinci turda da ödemedi');
    else if (this.phase === 'debt') {
      // Mülkü kendiliğinden satılmaz: borcu için bir tur daha hakkı var, o turda da ödemezse iflas eder.
      p.owed = this.debts; this.debts = [];
      if (this.cont === 'jail') p.jail = 0;
      this.say(`${p.name}: borcu sonraki tura kaldı`, p.id, [['Kim', p.name], ['Toplam borç', tl(p.owed.reduce((s, d) => s + d.amount, 0))], ['Neden', 'Süresi doldu'], ['Ne olacak', 'Sırası gelince ödemezse iflas eder']]);
      this.nextTurn();
    } else this.nextTurn();
    return true;
  }

  view() {
    const { players, props, phase, dice, deadline, trades, debts, winner, card, log, events } = this;
    const a = this.auction && { sq: this.auction.sq, bid: this.auction.bid, by: this.auction.by, passed: this.auction.passed, until: this.auction.until };
    return { players, props, phase, dice, deadline, trades, debts, winner, card, log, events, auction: a, turn: this.cur.id, mul: this.mul, step: !!this.step, built: this.built ?? {}, moments: phase === 'over' ? this.moments : [], hist: phase === 'over' ? this.hist : [], given: this.given ?? [], last: this.phase === 'debt' && this.cont === 'roll' };
  }
}
