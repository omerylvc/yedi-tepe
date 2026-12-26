# Yedi Tepe

İstanbul ilçeleriyle, tarayıcıdan oynanan 2-6 kişilik emlak oyunu.

- Başlat: `npm install` sonra `npm start`, adres `http://localhost:3000`
- Hesapsız internet linki: `cloudflared tunnel --url http://localhost:3000`
- Testler: `npm test`
- Odalar bellekte durur; süren oyunun şifreli kaydı oyuncuların tarayıcısındadır ve sunucu yeniden başlayınca oradan devam eder (anahtar: `SAVE_KEY`, Render'da kendiliğinden).
