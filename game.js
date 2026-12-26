import { randomInt } from 'node:crypto';
import {
  BOARD, GROUPS, STATION_RENT, UTIL_MULT, SALARY, JAIL_FEE, AUCTION_SECONDS, BID_STEP,
  ownable, groupSquares, mortgageValue, unmortgageCost,
} from './public/board.js';
import { CARDS } from './cards.js';

const tl = n => n.toLocaleString('tr-TR') + ' ₺';

export class Game {
  // players: [{id, name, token, color}]
  constructor(players, { money, turnMs }, now = Date.now(), rnd = randomInt) {
    this.rnd = rnd;
    this.turnMs = turnMs;
    this.players = players.map(p => ({ ...p, cash: money, pos: 0, jail: 0, cards: 0, skip: false, out: false, on: true }));
    this.props = {}; // kare -> {owner, h, m}
    this.decks = { sans: this.shuffle(CARDS.sans), fon: this.shuffle(CARDS.fon) };
    this.events = []; this.seq = 0; this.log = [];
    this.trades = []; this.tradeId = 0;
    this.debts = []; this.cont = null; this.auction = null;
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
  say(text, id = null) { this.log.push({ text, id }); if (this.log.length > 60) this.log.shift(); }
  emit(e) { this.events.push({ ...e, n: ++this.seq }); }

  beginTurn() {
    this.phase = 'roll'; this.doubles = 0; this.again = false; this.forceEnd = false;
    this.debts = []; this.cont = null;
    this.deadline = this.now + this.turnMs;
  }
  nextTurn() {
    if (this.phase === 'over') return;
    for (;;) {
      this.turn = (this.turn + 1) % this.players.length;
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
    this.emit({ t: 'walk', id: p.id, from, n });
    if (n > 0 && raw >= 40) this.salary(p);
  }
  salary(p) { p.cash += SALARY; this.say(`${p.name} başlangıçtan geçti, ${tl(SALARY)} aldı.`, p.id); }
  toJail(p) {
    p.pos = 10; p.jail = 1; this.again = false;
    this.emit({ t: 'jump', id: p.id, to: 10 });
    this.say(`${p.name} hapse girdi.`, p.id);
    this.finishMove();
  }
  land() {
    const p = this.cur, i = p.pos, sq = BOARD[i];
    if (sq.price) {
      const o = this.props[i];
      if (!o) { this.phase = 'buy'; return; }
      if (o.owner !== p.id && !o.m) {
        const to = this.find(o.owner), rent = this.rent(i);
        this.say(`${p.name}, ${sq.name} için ${to.name} oyuncusuna ${tl(rent)} kira borçlandı.`, p.id);
        return this.owe([{ to: to.id, amount: rent }]);
      }
      return this.afterSquare();
    }
    if (sq.type === 'vergi') {
      this.say(`${p.name}: ${sq.name}, ${tl(sq.amount)}.`, p.id);
      return this.owe([{ to: null, amount: sq.amount }]);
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
      this.say(`Scooter ${p.name} oyuncusunu ${Math.abs(n)} kare ${n > 0 ? 'ileri' : 'geri'} savurdu.`, p.id);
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
  rent(i) {
    const sq = BOARD[i], o = this.props[i], grp = groupSquares(i);
    const n = grp.filter(k => this.props[k]?.owner === o.owner).length;
    if (sq.type === 'ulasim') return STATION_RENT[n];
    if (sq.type === 'sirket') return (this.dice[0] + this.dice[1]) * UTIL_MULT[n];
    if (o.h) return sq.rents[o.h];
    return sq.rents[0] * (n === grp.length ? 2 : 1);
  }

  draw(name) {
    const p = this.cur, deck = this.decks[name], c = deck.shift();
    if (c.free) { c.deck = name; p.cards++; (this.held ??= []).push(c); } else deck.push(c);
    this.card = { deck: name, text: c.text, money: c.money ?? null };
    this.emit({ t: 'card', id: p.id, card: this.card });
    this.say(`${p.name} kart çekti: ${c.text}${c.money ? ` (${c.money > 0 ? '+' : '−'}${tl(Math.abs(c.money))})` : ''}`, p.id);
    if (c.money > 0) p.cash += c.money;
    if (c.money < 0) return this.owe([{ to: null, amount: -c.money }]);
    if (c.skip) p.skip = true;
    if (c.jail) return this.toJail(p);
    if (c.to !== undefined) { this.walk(p, (c.to - p.pos + 40) % 40); return this.land(); }
    if (c.back) { this.walk(p, -c.back); return this.land(); }
    if (c.birthday) for (const q of this.alive) if (q !== p) { const x = Math.min(q.cash, c.birthday); q.cash -= x; p.cash += x; }
    if (c.payEach) return this.owe(this.alive.filter(q => q !== p).map(q => ({ to: q.id, amount: c.payEach })));
    if (c.repair) {
      let sum = 0;
      for (const o of Object.values(this.props)) if (o.owner === p.id && o.h) sum += o.h === 5 ? c.repair[1] : o.h * c.repair[0];
      if (sum) return this.owe([{ to: null, amount: sum }]);
    }
    this.finishMove();
  }

  // ---- borç ----
  owe(debts, cont = 'square') { this.debts = debts; this.cont = cont; this.settle(); }
  settle() {
    const p = this.cur;
    while (this.debts.length) {
      const d = this.debts[0];
      if (p.cash < d.amount) { this.phase = 'debt'; return; }
      p.cash -= d.amount;
      if (d.to) this.find(d.to).cash += d.amount;
      this.emit({ t: 'pay', from: p.id, to: d.to, amount: d.amount });
      this.debts.shift();
    }
    const c = this.cont; this.cont = null;
    if (c === 'jail') {
      p.jail = 0;
      if (this.forceEnd) return this.nextTurn();
      this.walk(p, this.dice[0] + this.dice[1]);
      return this.land();
    }
    if (c === 'square') this.afterSquare();
  }
  liquidate(p, need) {
    const mine = () => Object.keys(this.props).map(Number).filter(i => this.props[i].owner === p.id);
    while (p.cash < need) {
      const h = mine().filter(i => this.props[i].h).sort((a, b) => this.props[b].h - this.props[a].h)[0];
      if (h !== undefined) { this.props[h].h--; p.cash += GROUPS[BOARD[h].group].house / 2; continue; }
      const m = mine().filter(i => !this.props[i].m).sort((a, b) => BOARD[a].price - BOARD[b].price)[0];
      if (m === undefined) return;
      this.props[m].m = true; p.cash += mortgageValue(m);
    }
  }
  bankrupt(p, creditorId) {
    const c = creditorId && this.find(creditorId);
    for (const [i, o] of Object.entries(this.props)) if (o.owner === p.id) {
      if (o.h) { p.cash += o.h * GROUPS[BOARD[i].group].house / 2; o.h = 0; }
      if (c) o.owner = c.id; else delete this.props[i];
    }
    if (c) { c.cash += p.cash; c.cards += p.cards; }
    else for (let k = 0; k < p.cards; k++) this.returnCard();
    p.cash = 0; p.cards = 0; p.out = true; p.jail = 0; p.skip = false;
    this.trades = this.trades.filter(t => t.from !== p.id && t.to !== p.id);
    this.emit({ t: 'out', id: p.id });
    this.say(`${p.name} iflas etti${c ? `, her şeyi ${c.name} oyuncusuna kaldı` : ''}.`, p.id);
    if (this.alive.length === 1) {
      this.phase = 'over'; this.winner = this.alive[0].id; this.debts = []; this.cont = null;
      this.trades = []; this.deadline = null;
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
      this.emit({ t: 'buy', id: w.id, sq: a.sq });
      this.say(`${w.name}, ${BOARD[a.sq].name} artırmasını ${tl(a.bid)} ile kazandı.`, w.id);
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
        const c = GROUPS[sq.group].house;
        if (p.cash < c) return 'Paran yetmiyor.';
        p.cash -= c; o.h++;
        this.say(`${p.name}, ${sq.name} ilçesine ${o.h === 5 ? 'otel' : 'ev'} yaptı.`, p.id);
        return null;
      }
      case 'sell': {
        if (!mine || !o.h) return 'Burada satılacak ev yok.';
        if (groupSquares(i).some(k => this.props[k].h > o.h)) return 'Evleri eşit azalt: önce diğer ilçeden sat.';
        o.h--; p.cash += GROUPS[sq.group].house / 2;
        this.say(`${p.name}, ${sq.name} ilçesinden ev sattı.`, p.id);
        return null;
      }
      case 'mortgage':
        if (!mine || o.m) return 'İpotek edilemez.';
        if (groupSquares(i).some(k => this.props[k]?.h)) return 'Önce bu renkteki evleri sat.';
        o.m = true; p.cash += mortgageValue(i);
        this.say(`${p.name}, ${sq.name} mülkünü ipotek etti.`, p.id);
        return null;
      case 'unmortgage':
        if (!mine || !o.m) return 'İpotekli değil.';
        if (p.cash < unmortgageCost(i)) return 'Paran yetmiyor.';
        p.cash -= unmortgageCost(i); o.m = false;
        this.say(`${p.name}, ${sq.name} ipoteğini kaldırdı.`, p.id);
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
        this.say(`${p.name}, ${this.find(t.to).name} oyuncusuna teklif gönderdi.`, p.id);
        return null;
      }
      case 'accept': case 'reject': case 'cancel': {
        const t = this.trades.find(x => x.id === a.id && (a.a === 'cancel' ? x.from : x.to) === p.id);
        if (!t) return 'Bu teklif artık geçerli değil.';
        this.trades = this.trades.filter(x => x !== t);
        const A = this.find(t.from);
        if (a.a === 'cancel') return null;
        if (a.a === 'reject') { this.emit({ t: 'rejected', from: p.id, to: A.id }); this.say(`${p.name}, ${A.name} oyuncusunun teklifini reddetti.`, p.id); return null; }
        const e = this.checkTrade(t);
        if (e) return e;
        for (const [x, y, s] of [[A, p, t.give], [p, A, t.get]]) {
          x.cash -= s.cash; y.cash += s.cash; x.cards -= s.cards; y.cards += s.cards;
          for (const k of s.props) this.props[k].owner = y.id;
        }
        this.emit({ t: 'deal', from: A.id, to: p.id });
        this.say(`${A.name} ile ${p.name} anlaştı.`, p.id);
        return null;
      }
      case 'quit':
        this.bankrupt(p, p === this.cur && this.phase === 'debt' ? this.debts[0].to : null);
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
        this.say(`${p.name} ${x} ve ${y} attı.`, p.id);
        if (p.jail) {
          if (x === y) { p.jail = 0; this.say(`${p.name} çift attı, hapisten çıktı.`, p.id); }
          else if (++p.jail > 3) { this.owe([{ to: null, amount: JAIL_FEE }], 'jail'); return null; }
          else { this.phase = 'end'; return null; }
        } else if (x === y) {
          if (++this.doubles === 3) { this.say('Üst üste üç çift!', p.id); this.toJail(p); return null; }
          this.again = true;
        }
        this.walk(p, x + y);
        this.land();
        return null;
      }
      case 'payjail':
        if (ph !== 'roll' || !p.jail) return no;
        if (p.cash < JAIL_FEE) return 'Paran yetmiyor.';
        p.cash -= JAIL_FEE; p.jail = 0; this.say(`${p.name} ${tl(JAIL_FEE)} ödeyip hapisten çıktı.`, p.id);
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
        this.emit({ t: 'buy', id: p.id, sq: p.pos });
        this.say(`${p.name}, ${sq.name} mülkünü ${tl(sq.price)} karşılığında aldı.`, p.id);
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
        this.say(`${p.name} dolmuşla ${BOARD[a.to].name} karesine gitti.`, p.id);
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
    else if (this.phase === 'debt') {
      this.liquidate(p, this.debts.reduce((s, d) => s + d.amount, 0));
      this.settle();
      if (this.phase === 'debt') this.bankrupt(p, this.debts[0].to);
    } else this.nextTurn();
    return true;
  }

  view() {
    const { players, props, phase, dice, deadline, trades, debts, winner, card, log, events } = this;
    const a = this.auction && { sq: this.auction.sq, bid: this.auction.bid, by: this.auction.by, passed: this.auction.passed, until: this.auction.until };
    return { players, props, phase, dice, deadline, trades, debts, winner, card, log, events, auction: a, turn: this.cur.id };
  }
}
