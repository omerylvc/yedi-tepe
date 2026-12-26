// Piyon görsellerini yeniden üretir: node tools/piyon.js, sonra http://localhost:3100 adresini aç.
import http from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
const root = new URL('..', import.meta.url);
http.createServer(async (q, s) => {
  const m = q.url.match(/^\/save\/([a-z]+)$/);
  if (m && q.method === 'POST') { let b = ''; for await (const c of q) b += c; await writeFile(new URL(`public/piyon/${m[1]}.webp`, root), Buffer.from(b.split(',')[1], 'base64')); return s.end(); }
  if (q.url === '/public/board.js') { s.setHeader('content-type', 'text/javascript'); return s.end(await readFile(new URL('public/board.js', root))); }
  s.setHeader('content-type', 'text/html'); s.end(await readFile(new URL('tools/piyon.html', root)));
}).listen(3100, '127.0.0.1');
