// A ARTE DOS TRÊS AVATARES ESPECIAIS (01/12/2026) — ilustração PRÓPRIA do KING, em SVG, sem emoji.
//
// Mesmo princípio dos rostos da coleção (um bicho de frente, que preenche o círculo do avatar), com o
// acabamento das raridades: ouro metálico e brilho, que um emoji não tem. Vetor: fica nítido do selo da
// mesa (24 px) à prévia da vitrine, e é o MESMO desenho em qualquer aparelho — o defeito dos emoji
// registrado em `avatares.ts` não se repete aqui.
//
// Sem texto, sem fonte e sem imagem externa: só formas. Entra como `data:` (ver `src` abaixo).

/** Ouro metálico: o acabamento comum aos três. `p` = prefixo dos ids (cada SVG tem os próprios). */
const ouro = (p: string) => `
  <linearGradient id="${p}o" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#fff7c2"/><stop offset=".35" stop-color="#f6c84c"/>
    <stop offset=".7" stop-color="#b9821a"/><stop offset="1" stop-color="#f3d27a"/>
  </linearGradient>`;

/** A juba: uma estrela de pontas suaves em volta do rosto. */
function juba(cx: number, cy: number, pontas: number, fora: number, dentro: number): string {
  const pts: string[] = [];
  for (let i = 0; i < pontas * 2; i++) {
    const r = i % 2 ? dentro : fora;
    const a = (Math.PI * i) / pontas - Math.PI / 2;
    pts.push(`${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`);
  }
  return pts.join(" ");
}

export const SVG_LEAO_IMPERIAL = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
<defs>${ouro("li")}
  <radialGradient id="lij" cx=".5" cy=".55" r=".55"><stop offset=".55" stop-color="#e8962a"/><stop offset="1" stop-color="#8a4a0c"/></radialGradient>
  <radialGradient id="lir" cx=".45" cy=".4" r=".7"><stop offset="0" stop-color="#ffe2a0"/><stop offset="1" stop-color="#f2a93b"/></radialGradient>
</defs>
<polygon points="${juba(32, 37, 15, 27, 21)}" fill="url(#lij)" stroke="#6e3a08" stroke-width="1"/>
<circle cx="20.5" cy="25.5" r="5" fill="#f2a93b" stroke="#6e3a08" stroke-width="1"/><circle cx="20.5" cy="25.5" r="2.4" fill="#c2702a"/>
<circle cx="43.5" cy="25.5" r="5" fill="#f2a93b" stroke="#6e3a08" stroke-width="1"/><circle cx="43.5" cy="25.5" r="2.4" fill="#c2702a"/>
<ellipse cx="32" cy="38" rx="15.5" ry="15" fill="url(#lir)" stroke="#6e3a08" stroke-width="1"/>
<path d="M23.5 32.5 Q26 30.6 29 32.2 M35 32.2 Q38 30.6 40.5 32.5" fill="none" stroke="#6e3a08" stroke-width="1.3" stroke-linecap="round"/>
<ellipse cx="26.4" cy="36.3" rx="2.3" ry="2.9" fill="#3a2212"/><ellipse cx="37.6" cy="36.3" rx="2.3" ry="2.9" fill="#3a2212"/>
<circle cx="27.2" cy="35.3" r=".9" fill="#fff"/><circle cx="38.4" cy="35.3" r=".9" fill="#fff"/>
<ellipse cx="32" cy="44.5" rx="8.5" ry="6.2" fill="#fff0cf"/>
<path d="M28.6 40.6 L35.4 40.6 L32 44.4 Z" fill="#5a2f17" stroke="#3a1d0d" stroke-width=".8" stroke-linejoin="round"/>
<path d="M32 44.4 V46.4 M32 46.4 Q29.6 48.6 27.6 46.9 M32 46.4 Q34.4 48.6 36.4 46.9" fill="none" stroke="#3a1d0d" stroke-width="1.1" stroke-linecap="round"/>
<path d="M19.5 20.5 L21.5 9 L27.5 15.5 L32 5.5 L36.5 15.5 L42.5 9 L44.5 20.5 Z" fill="url(#lio)" stroke="#7a5208" stroke-width="1.1" stroke-linejoin="round"/>
<rect x="19.5" y="18.4" width="25" height="4.4" rx="1.4" fill="url(#lio)" stroke="#7a5208" stroke-width="1"/>
<circle cx="32" cy="20.6" r="1.9" fill="#d6203a" stroke="#7a0a1d" stroke-width=".6"/>
<circle cx="25.2" cy="20.6" r="1.2" fill="#2f6fd6"/><circle cx="38.8" cy="20.6" r="1.2" fill="#2f6fd6"/>
<circle cx="21.5" cy="9" r="1.3" fill="#fff4c4"/><circle cx="32" cy="5.5" r="1.5" fill="#fff4c4"/><circle cx="42.5" cy="9" r="1.3" fill="#fff4c4"/>
<path d="M22.5 13.5 L24 11" stroke="#fff9de" stroke-width=".9" stroke-linecap="round" opacity=".8"/>
</svg>`;

export const SVG_FENIX = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
<defs>${ouro("fx")}
  <linearGradient id="fxa" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#c81d25"/><stop offset=".45" stop-color="#ff7b1c"/><stop offset="1" stop-color="#ffd54a"/></linearGradient>
  <radialGradient id="fxc" cx=".5" cy=".4" r=".6"><stop offset="0" stop-color="#fff1a6"/><stop offset="1" stop-color="#f7b52c"/></radialGradient>
</defs>
<path d="M32 40 C24 38 14 36 6 24 C9 25 12 25 14 24 C10 21 8 17 8 12 C13 18 18 20 22 21 C20 17 20 13 22 9 C24 17 28 24 32 30 Z" fill="url(#fxa)" stroke="#8a1515" stroke-width="1" stroke-linejoin="round"/>
<path d="M32 40 C40 38 50 36 58 24 C55 25 52 25 50 24 C54 21 56 17 56 12 C51 18 46 20 42 21 C44 17 44 13 42 9 C40 17 36 24 32 30 Z" fill="url(#fxa)" stroke="#8a1515" stroke-width="1" stroke-linejoin="round"/>
<path d="M14 23.5 C18 26 22 28 27 29.5 M50 23.5 C46 26 42 28 37 29.5 M17 17.5 C20 21 23 23.5 27 25.5 M47 17.5 C44 21 41 23.5 37 25.5" fill="none" stroke="url(#fxo)" stroke-width="1.2" stroke-linecap="round"/>
<path d="M32 62 C27 57 26 52 29 47 C26 49 24 52 24 55 C21 50 23 44 28 41 L36 41 C41 44 43 50 40 55 C40 52 38 49 35 47 C38 52 37 57 32 62 Z" fill="url(#fxa)" stroke="#8a1515" stroke-width="1" stroke-linejoin="round"/>
<ellipse cx="32" cy="38" rx="7.5" ry="9.5" fill="url(#fxc)" stroke="#9c5a06" stroke-width="1"/>
<path d="M28 33 C30 36 34 36 36 33" fill="none" stroke="#e08a12" stroke-width="1" opacity=".7"/>
<circle cx="32" cy="24" r="7.2" fill="url(#fxc)" stroke="#9c5a06" stroke-width="1"/>
<path d="M27.5 18.5 C26 13 28 8.5 31 5.5 C30.5 10 31.5 13.5 33 16 C33.5 12 35.5 9 38.5 7.5 C36.5 11.5 36.5 15 36.5 18.5 Z" fill="url(#fxo)" stroke="#8a5a06" stroke-width=".9" stroke-linejoin="round"/>
<circle cx="31" cy="5.8" r="1.2" fill="#ff5a1f"/><circle cx="38.4" cy="7.7" r="1.1" fill="#ff5a1f"/>
<path d="M29.6 26.6 L34.4 26.6 L32 31 Z" fill="url(#fxo)" stroke="#8a5a06" stroke-width=".8" stroke-linejoin="round"/>
<ellipse cx="29.3" cy="23.2" rx="1.6" ry="2" fill="#3b1306"/><ellipse cx="34.7" cy="23.2" rx="1.6" ry="2" fill="#3b1306"/>
<circle cx="29.9" cy="22.5" r=".6" fill="#fff"/><circle cx="35.3" cy="22.5" r=".6" fill="#fff"/>
<path d="M26.6 20.4 L30 21.4 M37.4 20.4 L34 21.4" stroke="#9c5a06" stroke-width="1" stroke-linecap="round"/>
<circle cx="12" cy="30" r=".9" fill="#ffe28a"/><circle cx="52" cy="30" r=".9" fill="#ffe28a"/><circle cx="20" cy="45" r=".8" fill="#ffd54a"/><circle cx="44" cy="45" r=".8" fill="#ffd54a"/>
</svg>`;

export const SVG_DRAGAO = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
<defs>${ouro("dr")}
  <radialGradient id="drp" cx=".5" cy=".35" r=".75"><stop offset="0" stop-color="#b768e0"/><stop offset=".6" stop-color="#7a2fb0"/><stop offset="1" stop-color="#3e1366"/></radialGradient>
  <radialGradient id="dro" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#fff3a0"/><stop offset="1" stop-color="#f0a81a"/></radialGradient>
</defs>
<path d="M12 30 L3 26 L9 34 L2 38 L11 40 Z M52 30 L61 26 L55 34 L62 38 L53 40 Z" fill="url(#dro)" stroke="#7a5208" stroke-width="1" stroke-linejoin="round"/>
<path d="M20 22 C14 18 12 11 15 4 C17 10 21 14 26 16 Z M44 22 C50 18 52 11 49 4 C47 10 43 14 38 16 Z" fill="url(#dro)" stroke="#7a5208" stroke-width="1" stroke-linejoin="round"/>
<path d="M32 15 C44 15 52 23 52 33 C52 40 48 44 44 47 C42 54 37 58 32 58 C27 58 22 54 20 47 C16 44 12 40 12 33 C12 23 20 15 32 15 Z" fill="url(#drp)" stroke="#2a0a47" stroke-width="1.2"/>
<path d="M21 48 C24 53 28 55 32 55 C36 55 40 53 43 48 C40 50 36 51 32 51 C28 51 24 50 21 48 Z" fill="#c69be6" opacity=".55"/>
<path d="M18 30 C21 27 25 27 28 30 C25 33 21 33 18 30 Z M46 30 C43 27 39 27 36 30 C39 33 43 33 46 30 Z" fill="url(#dro)" stroke="#5a3a00" stroke-width=".9"/>
<ellipse cx="23" cy="30" rx="1" ry="2.6" fill="#1b0630"/><ellipse cx="41" cy="30" rx="1" ry="2.6" fill="#1b0630"/>
<circle cx="24.2" cy="29" r=".6" fill="#fff"/><circle cx="42.2" cy="29" r=".6" fill="#fff"/>
<path d="M16.5 25.5 L28 27.5 M47.5 25.5 L36 27.5" stroke="#2a0a47" stroke-width="1.6" stroke-linecap="round"/>
<ellipse cx="28.2" cy="45" rx="1.5" ry="1.1" fill="#2a0a47"/><ellipse cx="35.8" cy="45" rx="1.5" ry="1.1" fill="#2a0a47"/>
<path d="M25 50 Q32 53.5 39 50" fill="none" stroke="#2a0a47" stroke-width="1.2" stroke-linecap="round"/>
<path d="M27 50.6 L28 53 L29.2 51.2 M34.8 51.2 L36 53 L37 50.6" fill="#fff" stroke="#2a0a47" stroke-width=".6" stroke-linejoin="round"/>
<path d="M22 19 L24 9 L28.5 14 L32 6 L35.5 14 L40 9 L42 19 Z" fill="url(#dro)" stroke="#7a5208" stroke-width="1" stroke-linejoin="round"/>
<rect x="22" y="17.2" width="20" height="3.6" rx="1.2" fill="url(#dro)" stroke="#7a5208" stroke-width=".9"/>
<path d="M32 15.4 C31 16.4 29.8 17 29.8 18 C29.8 18.9 30.9 19.2 31.6 18.6 L31.2 20 L32.8 20 L32.4 18.6 C33.1 19.2 34.2 18.9 34.2 18 C34.2 17 33 16.4 32 15.4 Z" fill="#1b0630"/>
<path d="M26.2 18 C26.2 17.2 27.4 17 27.6 17.8 C27.8 17 29 17.2 29 18 C29 18.8 27.6 19.6 27.6 19.6 C27.6 19.6 26.2 18.8 26.2 18 Z M35 18 C35 17.2 36.2 17 36.4 17.8 C36.6 17 37.8 17.2 37.8 18 C37.8 18.8 36.4 19.6 36.4 19.6 C36.4 19.6 35 18.8 35 18 Z" fill="#d6203a"/>
<circle cx="24" cy="9" r="1.1" fill="#fff4c4"/><circle cx="32" cy="6" r="1.3" fill="#fff4c4"/><circle cx="40" cy="9" r="1.1" fill="#fff4c4"/>
<path d="M30 36 L32 39 L34 36 M27 33 L29 35 M37 33 L35 35" fill="none" stroke="#9f6ad0" stroke-width=".9" stroke-linecap="round" opacity=".8"/>
</svg>`;

/** O desenho como `src` de imagem: `data:` sem rede, sem arquivo e sem CSP nova. */
export const src = (svg: string): string => `data:image/svg+xml,${encodeURIComponent(svg.replace(/\s*\n\s*/g, " ").trim())}`;
