// Gera os SVG e PNG da identidade das lojas (KING 0.3.0 Royal Edition).
// Uso: node gerar.mjs   (requer playwright em king-xp-definitivo/node_modules)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const NM = 'C:/Users/titov/Documents/king-xp-definitivo/node_modules';
const require = createRequire(NM + '/');
const { chromium } = require('playwright');
const fonte = (p, n, w) => pathToFileURL(`${NM}/@fontsource/${p}/files/${p}-latin-${w}-normal.woff2`).href;

const css = `
@font-face{font-family:Gabarito;font-weight:900;src:url(${fonte('gabarito', 0, 900)})}
@font-face{font-family:Gabarito;font-weight:800;src:url(${fonte('gabarito', 0, 800)})}
@font-face{font-family:Nunito;font-weight:800;src:url(${fonte('nunito', 0, 800)})}
@font-face{font-family:Nunito;font-weight:700;src:url(${fonte('nunito', 0, 700)})}
html,body{margin:0;padding:0;background:transparent}`;

const defs = (id) => `
<defs>
 <radialGradient id="${id}bg" cx="50%" cy="38%" r="75%"><stop offset="0" stop-color="#5b2a9e"/><stop offset=".55" stop-color="#2d1257"/><stop offset="1" stop-color="#120626"/></radialGradient>
 <linearGradient id="${id}ouro" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff1b0"/><stop offset=".35" stop-color="#f6c545"/><stop offset=".7" stop-color="#d4921a"/><stop offset="1" stop-color="#8f5a0c"/></linearGradient>
 <linearGradient id="${id}ouroH" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#b97a14"/><stop offset=".5" stop-color="#ffe9a0"/><stop offset="1" stop-color="#b97a14"/></linearGradient>
 <linearGradient id="${id}verm" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff5a5a"/><stop offset="1" stop-color="#c3121f"/></linearGradient>
 <linearGradient id="${id}pret" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3a3350"/><stop offset="1" stop-color="#0c0814"/></linearGradient>
 <radialGradient id="${id}gema" cx="40%" cy="35%" r="70%"><stop offset="0" stop-color="#e6c8ff"/><stop offset=".5" stop-color="#9b4de0"/><stop offset="1" stop-color="#4a168a"/></radialGradient>
 <filter id="${id}sombra" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="3" stdDeviation="3" flood-color="#000" flood-opacity=".55"/></filter>
</defs>`;

// Naipes em caixa 100x100
const NAIPE = {
  copas: 'M50 92C12 62 4 36 20 20 34 8 47 16 50 28 53 16 66 8 80 20 96 36 88 62 50 92Z',
  espadas: 'M50 5C72 30 94 44 89 65 86 81 66 83 56 70 58 83 60 90 69 95H31C40 90 42 83 44 70 34 83 14 81 11 65 6 44 28 30 50 5Z',
  ouros: 'M50 4C60 24 76 38 94 50 76 62 60 76 50 96 40 76 24 62 6 50 24 38 40 24 50 4Z',
};
const PAUS = (fill, stroke, sw) => `<g fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round">
 <path d="M50 46C50 72 46 86 34 95H66C54 86 50 72 50 46Z"/>
 <circle cx="50" cy="28" r="20"/><circle cx="27" cy="58" r="20"/><circle cx="73" cy="58" r="20"/></g>
 <g fill="${fill}"><circle cx="50" cy="28" r="19"/><circle cx="27" cy="58" r="19"/><circle cx="73" cy="58" r="19"/><rect x="34" y="40" width="32" height="30"/></g>`;
// cor: vermelho|preto
function naipe(tipo, x, y, s, id, contorno = true) {
  const verm = tipo === 'copas' || tipo === 'ouros';
  const fill = `url(#${id}${verm ? 'verm' : 'pret'})`;
  const stroke = contorno ? (verm ? '#ffe9a0' : '#f6c545') : 'none';
  const sw = contorno ? 4.5 : 0;
  const corpo = tipo === 'paus' ? PAUS(fill, stroke, sw)
    : `<path d="${NAIPE[tipo]}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>`;
  const brilho = tipo === 'paus' ? '' : `<path d="${NAIPE[tipo]}" fill="none" stroke="#fff" stroke-opacity=".18" stroke-width="2" transform="translate(50 50) scale(.86) translate(-50 -50)"/>`;
  return `<g transform="translate(${x} ${y}) scale(${s / 100})" filter="url(#${id}sombra)">${corpo}${brilho}</g>`;
}
const ORDEM = ['copas', 'espadas', 'ouros', 'paus'];
function fileira(x, y, tam, gap, id, contorno = true) {
  return ORDEM.map((t, i) => naipe(t, x + i * (tam + gap), y, tam, id, contorno)).join('');
}

// Coroa em caixa 200x130
function coroa(x, y, s, id) {
  return `<g transform="translate(${x} ${y}) scale(${s / 200})" filter="url(#${id}sombra)">
  <path d="M14 108L4 34 52 70 100 8 148 70 196 34 186 108Z" fill="url(#${id}ouro)" stroke="#7a4a08" stroke-width="3" stroke-linejoin="round"/>
  <path d="M52 70L64 108M100 8V108M148 70L136 108" stroke="#fff3b8" stroke-opacity=".55" stroke-width="2" fill="none"/>
  <rect x="10" y="104" width="180" height="22" rx="6" fill="url(#${id}ouroH)" stroke="#7a4a08" stroke-width="3"/>
  <circle cx="4" cy="30" r="9" fill="url(#${id}ouro)" stroke="#7a4a08" stroke-width="2.5"/>
  <circle cx="100" cy="8" r="10" fill="url(#${id}ouro)" stroke="#7a4a08" stroke-width="2.5"/>
  <circle cx="196" cy="30" r="9" fill="url(#${id}ouro)" stroke="#7a4a08" stroke-width="2.5"/>
  <path d="M100 56L116 80 100 104 84 80Z" fill="url(#${id}gema)" stroke="#fff3b8" stroke-width="2.5" stroke-linejoin="round"/>
  <path d="M100 62L106 80 100 90" stroke="#fff" stroke-opacity=".6" stroke-width="2" fill="none"/>
  <circle cx="44" cy="115" r="5" fill="url(#${id}gema)" stroke="#fff3b8" stroke-width="1.5"/>
  <circle cx="156" cy="115" r="5" fill="url(#${id}gema)" stroke="#fff3b8" stroke-width="1.5"/>
  <circle cx="100" cy="115" r="5" fill="url(#${id}gema)" stroke="#fff3b8" stroke-width="1.5"/>
  </g>`;
}

function king(x, y, tam, id, anchor = 'middle', ls = 4) {
  return `<g filter="url(#${id}sombra)"><text x="${x}" y="${y}" text-anchor="${anchor}" font-family="Gabarito" font-weight="900" font-size="${tam}" letter-spacing="${ls}" fill="url(#${id}ouro)" stroke="#5a3204" stroke-width="${tam / 14}" paint-order="stroke" stroke-linejoin="round">KING</text></g>`;
}

const moldura = (id, r) => `<rect x="0" y="0" width="512" height="512" rx="${r}" fill="url(#${id}bg)"/>
<rect x="7" y="7" width="498" height="498" rx="${r - 7}" fill="none" stroke="url(#${id}ouro)" stroke-width="9"/>
<rect x="17" y="17" width="478" height="478" rx="${r - 17}" fill="none" stroke="#c9a2ff" stroke-opacity=".35" stroke-width="2"/>`;
const svgIcone = (id, corpo) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">${defs(id)}${moldura(id, 112)}${corpo}</svg>`;

// A: coroa + naipes + KING (principal)
const iconeA = svgIcone('a', `${coroa(116, 34, 280, 'a')}${fileira(62, 202, 84, 14, 'a')}
 ${king(256, 410, 160, 'a')}<path d="M110 450H402" stroke="url(#aouroH)" stroke-width="4"/><path d="M256 440l9 10-9 10-9-10z" fill="url(#agema)" stroke="#ffe9a0" stroke-width="2"/>`);
// B: sem palavra, coroa grande e naipes grandes
const iconeB = svgIcone('b', `${coroa(76, 52, 360, 'b')}${fileira(48, 290, 96, 16, 'b')}
 <path d="M130 420H382" stroke="url(#bouroH)" stroke-width="4"/><path d="M256 408l10 12-10 12-10-12z" fill="url(#bgema)" stroke="#ffe9a0" stroke-width="2"/>`);
// C: KING grande, coroa menor, naipes em faixa inferior compacta
const iconeC = svgIcone('c', `${coroa(146, 44, 220, 'c')}${king(256, 322, 176, 'c', 'middle', 2)}${fileira(98, 354, 62, 12, 'c')}
 <path d="M98 446H414" stroke="url(#couroH)" stroke-width="3" stroke-opacity=".8"/>`);

// Cartas para o destaque
function carta(x, y, rot, tipo, id) {
  const verm = tipo === 'copas' || tipo === 'ouros';
  const cor = verm ? '#c3121f' : '#120a1f';
  const mini = (cx, cy, s) => naipe(tipo, cx, cy, s, id, false);
  return `<g transform="translate(${x} ${y}) rotate(${rot})" filter="url(#${id}sombra)">
   <rect x="-70" y="-100" width="140" height="200" rx="14" fill="#fbf9ff" stroke="#d9cdf0" stroke-width="2"/>
   <text x="-56" y="-62" font-family="Gabarito" font-weight="900" font-size="46" fill="${cor}">A</text>
   ${mini(-56, -54, 26)}
   ${mini(-34, -22, 68)}
   </g>`;
}
const LEMA = 'Fuja do King. Domine a mesa.';
const destaque = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 500" width="1024" height="500">${defs('d')}
 <rect width="1024" height="500" fill="url(#dbg)"/>
 <ellipse cx="300" cy="260" rx="330" ry="230" fill="#7a3fd1" fill-opacity=".22"/>
 <path d="M0 482C250 462 600 490 1024 468V500H0Z" fill="#0d041c" fill-opacity=".65"/>
 <path d="M0 482C250 462 600 490 1024 468" stroke="url(#douroH)" stroke-width="3" fill="none"/>
 <rect x="6" y="6" width="1012" height="488" fill="none" stroke="url(#douro)" stroke-width="5" stroke-opacity=".7"/>
 ${coroa(170, 30, 280, 'd')}
 ${king(310, 332, 190, 'd', 'middle', 6)}
 ${fileira(92, 356, 74, 14, 'd')}
 <path d="M110 450H510" stroke="url(#douroH)" stroke-width="3"/><path d="M310 441l9 9-9 9-9-9z" fill="url(#dgema)" stroke="#ffe9a0" stroke-width="2"/>
 ${carta(655, 205, -14, 'espadas', 'd')}${carta(735, 195, 0, 'copas', 'd')}${carta(815, 215, 14, 'ouros', 'd')}
 <g filter="url(#dsombra)" font-family="Gabarito" font-weight="900" text-anchor="middle">
  <text x="780" y="378" font-size="44" fill="#fff" stroke="#2a0d52" stroke-width="3" paint-order="stroke">Fuja do <tspan fill="url(#douro)">King.</tspan></text>
  <text x="780" y="428" font-size="44" fill="#fff" stroke="#2a0d52" stroke-width="3" paint-order="stroke">Domine a mesa.</text></g>
</svg>`;

// PNG: RGBA -> RGB (sem alfa)
function paraRgb(buf) {
  const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
  if (buf[25] === 2) return buf;
  let off = 8, idat = [];
  while (off < buf.length) { const l = buf.readUInt32BE(off), t = buf.toString('ascii', off + 4, off + 8);
    if (t === 'IDAT') idat.push(buf.subarray(off + 8, off + 8 + l)); off += 12 + l; }
  const raw = zlib.inflateSync(Buffer.concat(idat)), bpp = 4, st = w * bpp;
  const px = Buffer.alloc(h * st); let prev = Buffer.alloc(st);
  for (let y = 0; y < h; y++) { const f = raw[y * (st + 1)], line = raw.subarray(y * (st + 1) + 1, (y + 1) * (st + 1)), cur = px.subarray(y * st, (y + 1) * st);
    for (let i = 0; i < st; i++) { const a = i >= bpp ? cur[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0; let v = line[i];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      cur[i] = v & 255; } prev = cur; }
  const out = Buffer.alloc(h * (w * 3 + 1));
  for (let y = 0; y < h; y++) { out[y * (w * 3 + 1)] = 0; for (let x = 0; x < w; x++) { const s = y * st + x * 4, d = y * (w * 3 + 1) + 1 + x * 3; const a = px[s + 3] / 255;
    out[d] = Math.round(px[s] * a); out[d + 1] = Math.round(px[s + 1] * a); out[d + 2] = Math.round(px[s + 2] * a); } }
  const crc = (b) => { let c, t = crc.t || (crc.t = Array.from({ length: 256 }, (_, n) => { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; })); c = 0xffffffff; for (const x of b) c = t[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length, 0); b.write(t, 4, 'ascii'); d.copy(b, 8); b.writeUInt32BE(crc(b.subarray(4, 8 + d.length)), 8 + d.length); return b; };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([buf.subarray(0, 8), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(out, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const itens = [
  ['king-icone-royal-A-coroa-naipes-king', iconeA, 512, 512, true],
  ['king-icone-royal-B-sem-palavra', iconeB, 512, 512, true],
  ['king-icone-royal-C-king-grande', iconeC, 512, 512, true],
  ['king-destaque-royal-1024x500', destaque, 1024, 500, false],
];
const nav = await chromium.launch();
for (const [nome, svg, w, h, alfa] of itens) {
  fs.writeFileSync(path.join(aqui, nome + '.svg'), svg);
  const pg = await nav.newPage({ viewport: { width: w, height: h } });
  const tmp=path.join(aqui,'_tmp.html');fs.writeFileSync(tmp,`<style>${css}</style>${svg}`);await pg.goto(pathToFileURL(tmp).href);
  await pg.evaluate(() => document.fonts.ready);
  await pg.waitForTimeout(300);
  const png = await pg.screenshot({ type: 'png', omitBackground: alfa, clip: { x: 0, y: 0, width: w, height: h } });
  fs.writeFileSync(path.join(aqui, nome + '.png'), alfa ? png : paraRgb(png));
  await pg.close();
}
await nav.close();fs.rmSync(path.join(aqui,'_tmp.html'),{force:true});
console.log('ok');
