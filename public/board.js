// Tahta verisi: hem sunucu hem tarayıcı kullanır. Tutarlar gerçek ₺ cinsindendir.
const K = 10000;
const il = (name, group, price, rents) => ({ type: 'il', name, group, price: price * K, rents: rents.map(r => r * K) });
const ulasim = (name, icon, effect) => ({ type: 'ulasim', name, icon, effect, price: 200 * K });
const sirket = (name, icon) => ({ type: 'sirket', name, icon, price: 150 * K });
const sans = { type: 'kart', deck: 'sans', name: 'Şans', icon: '❓' };
const fon = { type: 'kart', deck: 'fon', name: 'Kamu Fonu', icon: '🎁' };

export const GROUPS = {
  kahve: { name: 'Kahverengi', color: '#8a5a3b', house: 50 * K },
  acik: { name: 'Açık mavi', color: '#86cdea', house: 50 * K },
  pembe: { name: 'Pembe', color: '#d8579d', house: 100 * K },
  turuncu: { name: 'Turuncu', color: '#ef8a26', house: 100 * K },
  kirmizi: { name: 'Kırmızı', color: '#d8382c', house: 150 * K },
  sari: { name: 'Sarı', color: '#f3cb1f', house: 150 * K },
  yesil: { name: 'Yeşil', color: '#2f9a58', house: 200 * K },
  lacivert: { name: 'Lacivert', color: '#24408f', house: 200 * K },
};

export const BOARD = [
  { type: 'basla', name: 'Başlangıç', icon: '🏁' },
  il('Esenyurt', 'kahve', 60, [2, 10, 30, 90, 160, 250]),
  fon,
  il('Sultanbeyli', 'kahve', 60, [4, 20, 60, 180, 320, 450]),
  { type: 'vergi', name: 'Gelir Vergisi', icon: '🧾', amount: 200 * K },
  ulasim('Havalimanı', '✈️'),
  il('Bağcılar', 'acik', 100, [6, 30, 90, 270, 400, 550]),
  sans,
  il('Esenler', 'acik', 100, [6, 30, 90, 270, 400, 550]),
  il('Güngören', 'acik', 120, [8, 40, 100, 300, 450, 600]),
  { type: 'hapis', name: 'Hapis', icon: '🔒' },
  il('Tuzla', 'pembe', 140, [10, 50, 150, 450, 625, 750]),
  sirket('İGDAŞ', '🔥'),
  il('Pendik', 'pembe', 140, [10, 50, 150, 450, 625, 750]),
  il('Maltepe', 'pembe', 160, [12, 60, 180, 500, 700, 900]),
  ulasim('Otogar', '🚌'),
  il('Fatih', 'turuncu', 180, [14, 70, 200, 550, 750, 950]),
  fon,
  il('Eyüpsultan', 'turuncu', 180, [14, 70, 200, 550, 750, 950]),
  il('Beyoğlu', 'turuncu', 200, [16, 80, 220, 600, 800, 1000]),
  { type: 'otopark', name: 'Otopark', icon: '🅿️' },
  il('Kartal', 'kirmizi', 220, [18, 90, 250, 700, 875, 1050]),
  sans,
  il('Ümraniye', 'kirmizi', 220, [18, 90, 250, 700, 875, 1050]),
  il('Ataşehir', 'kirmizi', 240, [20, 100, 300, 750, 925, 1100]),
  ulasim('Dolmuş Durağı', '🚐', 'dolmus'),
  il('Üsküdar', 'sari', 260, [22, 110, 330, 800, 975, 1150]),
  il('Şişli', 'sari', 260, [22, 110, 330, 800, 975, 1150]),
  sirket('İSKİ', '🚰'),
  il('Beykoz', 'sari', 280, [24, 120, 360, 850, 1025, 1200]),
  { type: 'hapse', name: 'Hapse Gir', icon: '🚓' },
  il('Adalar', 'yesil', 300, [26, 130, 390, 900, 1100, 1275]),
  il('Bakırköy', 'yesil', 300, [26, 130, 390, 900, 1100, 1275]),
  fon,
  il('Kadıköy', 'yesil', 320, [28, 150, 450, 1000, 1200, 1400]),
  ulasim('Scooter Durağı', '🛴', 'scooter'),
  sans,
  il('Sarıyer', 'lacivert', 350, [35, 175, 500, 1100, 1300, 1500]),
  { type: 'vergi', name: 'Lüks Vergisi', icon: '💎', amount: 100 * K },
  il('Beşiktaş', 'lacivert', 400, [50, 200, 600, 1400, 1700, 2000]),
];

export const STATION_RENT = [0, 25 * K, 50 * K, 100 * K, 200 * K];
export const UTIL_MULT = [0, 4 * K, 10 * K];
export const SALARY = 200 * K;
export const JAIL_FEE = 50 * K;
export const START_MONEY = [5, 10, 15, 20, 25, 30, 40].map(m => m * 1e6);
export const TURN_MINUTES = [1, 2, 3, 4, 5, 7, 10];
// Hızlı oyun: herkes hazır mülklerle başlar, kiralar katlanır.
export const QUICK = { deal: 4, mul: 3 };
// Otel kirası ya da bu tutarı bulan ödemede ses kayıtlarından biri rastgele çalar.
export const HEAVY = 500 * K;
export const HEAVY_CLIPS = ['agir-1', 'agir-2', 'agir-3', 'agir-4'];
export const CLIPS = [...HEAVY_CLIPS, 'iflas', 'bakiye', 'korna'];
export const CUT = { korna: [1.6, 3.2] }; // kaydın çalınacak kısmı: [başlangıç, uzunluk] saniye
export const AUCTION_SECONDS = 30;
export const BID_STEP = 10 * K;
export const MIN_PLAYERS = 2, MAX_PLAYERS = 6;
export const TOKENS = {
  vapur: { name: 'Vapur', color: '#1c7fd0' },
  galata: { name: 'Galata Kulesi', color: '#c99a12' },
  kedi: { name: 'Tombili', color: '#ee7420' },
  tramvay: { name: 'Tramvay', color: '#cf2029' },
  kadin: { name: 'Kadın', color: '#a63bb0' },
  marti: { name: 'Martı', color: '#0f9c86' },
};

export const short = n => n >= 1e6 ? (Math.floor(n / 1e4) / 100).toLocaleString('tr-TR') + ' mn' : n >= 1e3 ? (n / 1e3).toLocaleString('tr-TR') + ' bin' : String(n);
export const ownable = i => !!BOARD[i].price;
export const groupOf = i => BOARD[i].type === 'il' ? BOARD[i].group : BOARD[i].type;
export const groupSquares = i => BOARD.map((_, k) => k).filter(k => ownable(k) && groupOf(k) === groupOf(i));
export const mortgageValue = i => BOARD[i].price / 2;
export const unmortgageCost = i => Math.round(BOARD[i].price * 0.55);
