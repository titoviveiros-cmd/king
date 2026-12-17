// A ARTE DA COLEÇÃO ROYAL (KING 0.3.0, 14/12/2026): onze PERSONAGENS HUMANOS estilizados, ilustração própria do KING.
//
// Mesmo padrão técnico dos três especiais (`arteDosAvatares.ts`): SVG puro, sem texto, sem fonte, sem imagem externa,
// entregue como `data:` (ver `src`). Vetor: nítido do selo da mesa à prévia, e o MESMO desenho em qualquer aparelho.
//
// O ACABAMENTO "3D" é feito só com luz e sombra, como um boneco de animação:
//   • a pele tem um degradê radial (luz do alto à esquerda, sombra no queixo e no lado direito);
//   • uma camada de VOLUME por cima do rosto escurece as bordas e clareia a testa;
//   • uma LUZ DE ARO violeta contorna o lado direito do rosto (a mesma luz ambiente do tema Royal);
//   • cabelo, roupa e metal têm o próprio degradê e um brilho especular;
//   • os olhos são grandes, com dois pontos de luz, e a boca, expressiva — carisma de personagem, não retrato.
//
// NENHUM é retrato ou caricatura de pessoa real: são tipos de baralho e de corte (rainha, rei, valete, bobo, o imperador...)
// e de mesa de família (o mestre do baralho, o aprendiz), com diversidade de tom de pele, idade, gênero e cabelo.
//
// Cada SVG vira uma imagem ISOLADA (`<img src="data:...">`), então os ids internos (`p`, `c`, `o`...) não colidem entre
// avatares nem com a página.

/** Claro, base e sombra. */
type Tom = readonly [string, string, string];

/** Tons de pele: do mais claro ao mais escuro. */
const PELE = {
  porcelana: ["#ffe9dc", "#f6cdb4", "#d99a7e"],
  clara: ["#ffe0c4", "#f2c09a", "#c98a62"],
  oliva: ["#f5d1a6", "#dca777", "#a8714a"],
  dourada: ["#f0c08e", "#cf9160", "#98603a"],
  morena: ["#dca27a", "#b0724a", "#7a4528"],
  escura: ["#b9805c", "#8a5534", "#5a321b"],
  retinta: ["#94613f", "#683f24", "#3f2312"],
} as const satisfies Record<string, Tom>;

/** Cabelo: claro (brilho) e escuro. */
type Fios = readonly [string, string];
const CABELO = {
  preto: ["#4a3c58", "#16101f"],
  castanho: ["#8a5a3a", "#3b2314"],
  ruivo: ["#f08a3a", "#a3401c"],
  loiro: ["#ffe7a0", "#c99a3a"],
  grisalho: ["#f4f1f8", "#a9a3b8"],
  branco: ["#ffffff", "#c9c4d6"],
  acaju: ["#b4553a", "#5a1f16"],
} as const satisfies Record<string, Fios>;

type Naipe = "copas" | "ouros" | "espadas" | "paus";
type Boca = "aberta" | "riso" | "sorriso" | "lado" | "bigode";
type Olhar = "aberto" | "feliz" | "piscando" | "sereno";

interface Personagem {
  pele: Tom;
  cabelo: Fios;
  /** Cor da íris. */
  iris: string;
  /** A roupa: claro, base e sombra. */
  roupa: Tom;
  naipe: Naipe;
  boca: Boca;
  olhar: Olhar;
  /** Cílios marcados. */
  cilios?: boolean;
  /** Sobrancelha arqueada de um lado (a expressão de quem aprontou). */
  arqueada?: boolean;
  /** Sem orelhas à vista (lenço, cabelo longo por cima). */
  semOrelhas?: boolean;
  /** Sem pescoço à vista (lenço). */
  semPescoco?: boolean;
  /** Atrás da cabeça (cabelo comprido, coque, lenço). */
  atras?: string;
  /** No rosto, antes do cabelo da frente (barba, sardas, rugas). */
  noRosto?: string;
  /** O cabelo da frente. */
  frente?: string;
  /** Por cima de tudo: coroa, chapéu, óculos, brincos. */
  enfeite?: string;
  /** Sobre a roupa: gola, colar, manto. */
  gola?: string;
}

// ───────────────────────── peças comuns ─────────────────────────

const NAIPE: Record<Naipe, { d: string; cor: string }> = {
  copas: { d: "M32 61.6 C27.4 58.2 25.6 56 25.6 53.8 C25.6 52 27 50.8 28.6 50.8 C30 50.8 31.2 51.6 32 52.8 C32.8 51.6 34 50.8 35.4 50.8 C37 50.8 38.4 52 38.4 53.8 C38.4 56 36.6 58.2 32 61.6 Z", cor: "#d31b35" },
  ouros: { d: "M32 50 L37 56 L32 62 L27 56 Z", cor: "#d31b35" },
  espadas: { d: "M32 50.2 C36.8 53.8 38.6 55.8 38.6 57.8 C38.6 59.4 37.4 60.4 36 60.4 C34.9 60.4 33.9 59.8 33.3 58.9 L34.2 62 L29.8 62 L30.7 58.9 C30.1 59.8 29.1 60.4 28 60.4 C26.6 60.4 25.4 59.4 25.4 57.8 C25.4 55.8 27.2 53.8 32 50.2 Z", cor: "#17122a" },
  paus: { d: "M32 50 C33.9 50 35.2 51.3 35.2 53 C35.2 53.6 35 54.1 34.8 54.6 C35.2 54.4 35.7 54.3 36.2 54.3 C37.9 54.3 39.2 55.6 39.2 57.3 C39.2 59 37.9 60.3 36.2 60.3 C35 60.3 34 59.7 33.4 58.7 L34.3 62 L29.7 62 L30.6 58.7 C30 59.7 29 60.3 27.8 60.3 C26.1 60.3 24.8 59 24.8 57.3 C24.8 55.6 26.1 54.3 27.8 54.3 C28.3 54.3 28.8 54.4 29.2 54.6 C29 54.1 28.8 53.6 28.8 53 C28.8 51.3 30.1 50 32 50 Z", cor: "#17122a" },
};

/** O contorno do rosto: oval com o queixo levemente afinado. */
const ROSTO = "M32 13.4 C40.7 13.4 45.7 19.6 45.7 28.2 C45.7 36.8 40 43.6 32 43.6 C24 43.6 18.3 36.8 18.3 28.2 C18.3 19.6 23.3 13.4 32 13.4 Z";

/** O medalhão do naipe no peito: uma placa de ouro com o naipe por cima (a carta da coleção). */
function medalhao(n: Naipe): string {
  const s = NAIPE[n];
  return `<g transform="translate(32 56.2) scale(.62) translate(-32 -56)">
<circle cx="32" cy="56" r="8.6" fill="url(#o)" stroke="#7a5208" stroke-width="1.2"/>
<circle cx="32" cy="56" r="6.9" fill="#fff8ea"/>
<path d="${s.d}" fill="${s.cor}" transform="translate(32 56) scale(.78) translate(-32 -56)"/></g>`;
}

function olho(x: number, y: number, p: Personagem, lado: -1 | 1): string {
  const fechado = p.olhar === "feliz" || (p.olhar === "piscando" && lado === 1);
  if (fechado) {
    return `<path d="M${x - 3.2} ${y + .6} Q${x} ${y - 3.2} ${x + 3.2} ${y + .6}" fill="none" stroke="#2a1622" stroke-width="1.5" stroke-linecap="round"/>`;
  }
  const ry = p.olhar === "sereno" ? 2.9 : 3.5;
  const topo = p.olhar === "sereno" ? y - 1.4 : y - 3.6;
  const cil = p.cilios
    ? `<path d="M${x + lado * 2.6} ${y - 2.4} l${lado * 1.6} -1.3 M${x + lado * 3.2} ${y - 1.2} l${lado * 1.7} -.6" stroke="#1d0f18" stroke-width=".9" stroke-linecap="round"/>`
    : "";
  return `<ellipse cx="${x}" cy="${y}" rx="3.2" ry="${ry}" fill="#fff"/>
<ellipse cx="${x}" cy="${y + .3}" rx="3.2" ry="${ry}" fill="url(#bo)"/>
<circle cx="${x + .15}" cy="${y + .35}" r="2.35" fill="url(#i)"/>
<circle cx="${x + .15}" cy="${y + .35}" r="1.15" fill="#120a16"/>
<circle cx="${x + 1}" cy="${y - .75}" r=".95" fill="#fff"/>
<circle cx="${x - .7}" cy="${y + 1.25}" r=".42" fill="#fff" opacity=".85"/>
<path d="M${x - 3.5} ${y - .2} Q${x} ${topo - .4} ${x + 3.5} ${y - .2}" fill="none" stroke="#1d0f18" stroke-width="1.15" stroke-linecap="round"/>${cil}`;
}

function sobrancelhas(p: Personagem): string {
  const escuro = p.cabelo[1];
  const esq = "M22.9 24.2 Q26.4 21.6 29.6 23.4";
  const dir = p.arqueada ? "M34.4 22.6 Q37.8 19.6 41.2 22.4" : "M34.4 23.4 Q37.6 21.6 41.1 24.2";
  return `<path d="${esq} M${dir.slice(1)}" fill="none" stroke="${escuro}" stroke-width="1.55" stroke-linecap="round"/>`;
}

function boca(b: Boca): string {
  switch (b) {
    case "aberta":
      return `<path d="M26.9 37.6 Q32 44.4 37.1 37.6 Q32 39.3 26.9 37.6 Z" fill="#6e1a2a"/>
<path d="M27.9 38.1 Q32 39.5 36.1 38.1 L35.6 39.2 Q32 40.2 28.4 39.2 Z" fill="#fff"/>
<ellipse cx="32" cy="41.4" rx="2.3" ry="1.05" fill="#e2566c"/>
<path d="M27.6 38.9 Q32 44.6 36.4 38.9" fill="none" stroke="#4a0f1c" stroke-width=".5" opacity=".5"/>`;
    case "riso":
      return `<path d="M25.8 37 Q32 46.4 38.2 37 Q32 39 25.8 37 Z" fill="#6e1a2a"/>
<path d="M27 37.5 Q32 39.2 37 37.5 L36.4 38.9 Q32 40 27.6 38.9 Z" fill="#fff"/>
<ellipse cx="32" cy="42.3" rx="2.9" ry="1.4" fill="#e2566c"/>`;
    case "sorriso":
      return `<path d="M27.2 38.2 Q32 42.8 36.8 38.2" fill="none" stroke="#5a1a26" stroke-width="1.45" stroke-linecap="round"/>
<path d="M26.6 37.4 Q26.9 38.4 27.6 38.7 M37.4 37.4 Q37.1 38.4 36.4 38.7" fill="none" stroke="#5a1a26" stroke-width=".8" stroke-linecap="round" opacity=".7"/>`;
    case "lado":
      return `<path d="M27.6 39.4 Q32.6 41.6 37 37.2" fill="none" stroke="#5a1a26" stroke-width="1.45" stroke-linecap="round"/>
<path d="M36.6 36.4 Q37.6 37 37.6 38" fill="none" stroke="#5a1a26" stroke-width=".8" stroke-linecap="round" opacity=".7"/>`;
    case "bigode":
      return `<path d="M28.6 40.4 Q32 43.4 35.4 40.4 Q32 41.4 28.6 40.4 Z" fill="#6e1a2a"/>`;
  }
}

/** Uma figura inteira: ombros, pescoço, orelhas, rosto com volume e aro de luz, olhos, boca e o que for do personagem. */
function figura(p: Personagem): string {
  const [pc, pb, ps] = p.pele;
  const [rc, rb, rs] = p.roupa;
  const [cc, ce] = p.cabelo;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
<defs>
<radialGradient id="p" cx=".36" cy=".3" r=".85"><stop offset="0" stop-color="${pc}"/><stop offset=".55" stop-color="${pb}"/><stop offset="1" stop-color="${ps}"/></radialGradient>
<radialGradient id="v" cx=".38" cy=".32" r=".72"><stop offset="0" stop-color="#fff" stop-opacity=".28"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="${ps}" stop-opacity=".55"/></radialGradient>
<linearGradient id="n" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${ps}"/><stop offset=".7" stop-color="${pb}"/></linearGradient>
<linearGradient id="r" x1=".2" y1="0" x2=".8" y2="1"><stop offset="0" stop-color="${rc}"/><stop offset=".5" stop-color="${rb}"/><stop offset="1" stop-color="${rs}"/></linearGradient>
<linearGradient id="c" x1=".25" y1="0" x2=".75" y2="1"><stop offset="0" stop-color="${cc}"/><stop offset="1" stop-color="${ce}"/></linearGradient>
<radialGradient id="i" cx=".5" cy=".75" r=".8"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset=".35" stop-color="${p.iris}"/><stop offset="1" stop-color="#140a1c"/></radialGradient>
<linearGradient id="bo" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8a7aa8" stop-opacity=".45"/><stop offset=".45" stop-color="#fff" stop-opacity="0"/></linearGradient>
<linearGradient id="a" x1="0" y1=".2" x2="1" y2=".5"><stop offset=".55" stop-color="#e6d2ff" stop-opacity="0"/><stop offset=".85" stop-color="#e6d2ff" stop-opacity=".8"/><stop offset="1" stop-color="#fff" stop-opacity=".95"/></linearGradient>
<linearGradient id="o" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff7c2"/><stop offset=".35" stop-color="#f6c84c"/><stop offset=".7" stop-color="#b9821a"/><stop offset="1" stop-color="#f3d27a"/></linearGradient>
</defs>
${p.atras ?? ""}
<path d="M3.5 64 C4.5 54.5 12.5 49.6 22 48.2 L42 48.2 C51.5 49.6 59.5 54.5 60.5 64 Z" fill="url(#r)"/>
<path d="M8 58 C10.5 53.5 15 51 21 49.6" fill="none" stroke="#fff" stroke-width="1.2" stroke-linecap="round" opacity=".28"/>
<path d="M56.5 60 C55 55 51.5 52 46 50.2" fill="none" stroke="#c9a6ff" stroke-width="1.3" stroke-linecap="round" opacity=".55"/>
${p.semPescoco ? "" : `<path d="M26.4 37.5 L26.4 48.6 Q32 53.4 37.6 48.6 L37.6 37.5 Z" fill="url(#n)"/>
<path d="M22 48.2 Q32 56.6 42 48.2" fill="none" stroke="url(#o)" stroke-width="2.2" stroke-linecap="round"/>`}
${p.gola ?? ""}
${medalhao(p.naipe)}
${p.semOrelhas ? "" : `<ellipse cx="18.7" cy="30" rx="2.7" ry="3.7" fill="${pb}"/><ellipse cx="45.3" cy="30" rx="2.7" ry="3.7" fill="${ps}"/>
<path d="M18.2 28.4 Q17.4 30 18.4 31.6" fill="none" stroke="${ps}" stroke-width=".8" stroke-linecap="round"/>`}
<path d="${ROSTO}" fill="url(#p)"/>
<path d="${ROSTO}" fill="url(#v)"/>
<ellipse cx="24.3" cy="35" rx="2.7" ry="1.6" fill="#ff5f7e" opacity=".3"/>
<ellipse cx="39.7" cy="35" rx="2.7" ry="1.6" fill="#ff5f7e" opacity=".3"/>
<ellipse cx="27.6" cy="19.6" rx="4.2" ry="2.2" fill="#fff" opacity=".2"/>
${olho(26.6, 29.2, p, -1)}
${olho(37.4, 29.2, p, 1)}
${sobrancelhas(p)}
<ellipse cx="32.5" cy="34.6" rx="2.4" ry="1.5" fill="${ps}" opacity=".35"/>
<ellipse cx="32" cy="34" rx="2.1" ry="1.5" fill="${pb}"/>
<path d="M30.4 35.3 Q32 36.3 33.6 35.3" fill="none" stroke="${ps}" stroke-width=".9" stroke-linecap="round" opacity=".85"/>
<ellipse cx="31.5" cy="33.4" rx=".9" ry=".6" fill="#fff" opacity=".45"/>
${p.noRosto ?? ""}
${boca(p.boca)}
<path d="${ROSTO}" fill="none" stroke="url(#a)" stroke-width="1.5"/>
${p.frente ?? ""}
${p.enfeite ?? ""}
</svg>`;
}

// ───────────────────────── enfeites ─────────────────────────

/** A coroa grande do Rei, de ouro, com gemas. */
const COROA_DO_REI = `<path d="M20.2 15.4 L18.8 4.6 L25.2 9.8 L32 2.4 L38.8 9.8 L45.2 4.6 L43.8 15.4 Z" fill="url(#o)" stroke="#7a5208" stroke-width="1" stroke-linejoin="round"/>
<rect x="19.6" y="13.2" width="24.8" height="4.4" rx="1.4" fill="url(#o)" stroke="#7a5208" stroke-width=".9"/>
<path d="M32 13.6 L34 15.4 L32 17.2 L30 15.4 Z" fill="#d31b35" stroke="#7a0a1d" stroke-width=".5"/>
<circle cx="24.6" cy="15.4" r="1.15" fill="#8a3ff0"/><circle cx="39.4" cy="15.4" r="1.15" fill="#8a3ff0"/>
<circle cx="18.8" cy="4.6" r="1.25" fill="#fff4c4"/><circle cx="32" cy="2.4" r="1.4" fill="#fff4c4"/><circle cx="45.2" cy="4.6" r="1.25" fill="#fff4c4"/>
<path d="M22.6 12 L22 7.6" stroke="#fff9de" stroke-width=".9" stroke-linecap="round" opacity=".8"/>`;

/** A tiara: arco fino com pontas e uma gema no centro. */
const tiara = (gema: string, gemaEscura: string) => `<path d="M21.2 17.4 Q32 11.4 42.8 17.4 L41.6 13.8 L37.8 14.6 L35.4 10.6 L32 6.4 L28.6 10.6 L26.2 14.6 L22.4 13.8 Z" fill="url(#o)" stroke="#7a5208" stroke-width=".9" stroke-linejoin="round"/>
<path d="M32 8.8 C33.6 10.4 34.2 11.6 34.2 12.6 C34.2 13.8 33.2 14.6 32 14.6 C30.8 14.6 29.8 13.8 29.8 12.6 C29.8 11.6 30.4 10.4 32 8.8 Z" fill="${gema}" stroke="${gemaEscura}" stroke-width=".6"/>
<circle cx="31.3" cy="11.6" r=".55" fill="#fff" opacity=".85"/>
<circle cx="22.4" cy="13.8" r=".9" fill="#fff4c4"/><circle cx="41.6" cy="13.8" r=".9" fill="#fff4c4"/>`;

/** Brincos de argola de ouro. */
const ARGOLAS = `<circle cx="18.4" cy="35.8" r="2.3" fill="none" stroke="url(#o)" stroke-width="1.1"/><circle cx="45.6" cy="35.8" r="2.3" fill="none" stroke="url(#o)" stroke-width="1.1"/>`;

/** O resplendor do Imperador: dezesseis raios finos de ouro em volta da cabeça (atrás de tudo). */
const RAIOS = Array.from({ length: 16 }, (_, i) => {
  const a = (i / 16) * Math.PI * 2, b = a + 0.07, c = a - 0.07, r0 = 18, r1 = i % 2 ? 30 : 34;
  const p = (ang: number, r: number) => `${(32 + Math.cos(ang) * r).toFixed(1)} ${(26 + Math.sin(ang) * r).toFixed(1)}`;
  return `<path d="M${p(c, r0)} L${p(a, r1)} L${p(b, r0)} Z"/>`;
}).join("");

// ───────────────────────── a coleção ─────────────────────────

export const PERSONAGENS: Record<string, Personagem> = {
  // RAINHA DE COPAS — cachos escuros presos no alto, tiara com gema vermelha em forma de coração, sorriso aberto.
  rainha: {
    pele: PELE.morena, cabelo: CABELO.preto, iris: "#6b3a1e", roupa: ["#ff6b86", "#c2183a", "#6a0a22"], naipe: "copas",
    boca: "aberta", olhar: "aberto", cilios: true,
    atras: `<g fill="url(#c)"><circle cx="17" cy="24" r="6"/><circle cx="47" cy="24" r="6"/><circle cx="15.6" cy="33" r="5.4"/><circle cx="48.4" cy="33" r="5.4"/><circle cx="17.6" cy="41" r="4.6"/><circle cx="46.4" cy="41" r="4.6"/><circle cx="21" cy="14.6" r="6.4"/><circle cx="43" cy="14.6" r="6.4"/><circle cx="32" cy="10" r="7.6"/></g>
<g fill="none" stroke="#fff" stroke-width=".9" stroke-linecap="round" opacity=".3"><path d="M27 6.2 Q30 4.6 33 5.4"/><path d="M17.4 10.6 Q19 9 21.4 9"/><path d="M12.4 22 Q13 19.6 15 18.8"/></g>`,
    frente: `<path d="M18.6 27.4 C18 19.4 22.4 14.6 27 13.6 C25 16.4 25.6 18.2 27.8 18.6 C30 15.4 34.8 14.4 38.2 15.8 C36.8 17.4 37.6 18.6 39.6 18.4 C42.8 19.6 45 22.8 45.4 27.4 C43.2 22.8 39.4 20.8 35.4 21 C31.6 21.2 28 19.8 26 18.8 C22.6 20.2 19.8 23.2 18.6 27.4 Z" fill="url(#c)"/>
<path d="M29.4 16.4 Q33 15.2 36.4 16.6" fill="none" stroke="#fff" stroke-width=".8" stroke-linecap="round" opacity=".35"/>`,
    enfeite: tiara("#e0203f", "#7a0a1d") + ARGOLAS,
  },
  // REI DE OUROS — o veterano: barba branca cheia, bigode, coroa grande; os olhos sorriem.
  rei: {
    pele: PELE.clara, cabelo: CABELO.branco, iris: "#3a6ea8", roupa: ["#ffd76a", "#c98a14", "#6e4708"], naipe: "ouros",
    boca: "bigode", olhar: "feliz",
    atras: `<path d="M16.4 33 C14.6 24 17.6 16 24 13.6 L40 13.6 C46.4 16 49.4 24 47.6 33 Z" fill="url(#c)"/>`,
    gola: `<path d="M14 52.6 C18 50 22 48.8 26 48.6 L32 58 L38 48.6 C42 48.8 46 50 50 52.6 L47 64 L17 64 Z" fill="#7a1530"/>
<path d="M17 52.4 C21 50.6 24 49.6 26.4 49.4 M47 52.4 C43 50.6 40 49.6 37.6 49.4" fill="none" stroke="#fff6e8" stroke-width="3" stroke-linecap="round"/>`,
    noRosto: `<path d="M19 31 C19.4 40.6 24.6 49.4 32 50.2 C39.4 49.4 44.6 40.6 45 31 C42.6 36.2 39.6 39 37.2 39.4 C35.6 37.8 28.4 37.8 26.8 39.4 C24.4 39 21.4 36.2 19 31 Z" fill="url(#c)"/>
<path d="M25.8 38.8 C27.8 36.2 30.6 36.4 32 37.8 C33.4 36.4 36.2 36.2 38.2 38.8 C36 40.2 33.6 39.8 32 39 C30.4 39.8 28 40.2 25.8 38.8 Z" fill="#f4f1f8" stroke="#b9b2c9" stroke-width=".5"/>
<path d="M25 44 Q28 46.6 31 46.4 M39 44 Q36 46.6 33 46.4" fill="none" stroke="#c9c4d6" stroke-width=".8" stroke-linecap="round"/>`,
    frente: `<path d="M18.4 26 C18.6 21 20 18 22.6 16.4 L22 22 Z M45.6 26 C45.4 21 44 18 41.4 16.4 L42 22 Z" fill="url(#c)"/>`,
    enfeite: COROA_DO_REI,
  },
  // VALETE DE ESPADAS — o ousado: cabelo raspado nas laterais, boina preta inclinada com pena dourada, piscadela.
  valete: {
    pele: PELE.escura, cabelo: CABELO.preto, iris: "#4a2a14", roupa: ["#5b4a8a", "#2a1f4a", "#0e0920"], naipe: "espadas",
    boca: "lado", olhar: "piscando", arqueada: true,
    frente: `<path d="M18.8 26 C18.8 18 24 13.8 32 13.8 C40 13.8 45.2 18 45.2 26 C43.4 21.6 39.6 19.6 32 19.6 C24.4 19.6 20.6 21.6 18.8 26 Z" fill="url(#c)"/>`,
    enfeite: `<path d="M15.6 18.6 C15 11.6 22 6.4 32.6 6.8 C42.6 7.2 49.4 11.4 48.6 16.6 C48.2 19.2 44 20 39 19.4 C32 18.6 24 18.4 19 19.8 C16.8 20.4 15.7 19.8 15.6 18.6 Z" fill="#1f1830"/>
<path d="M18 12.6 C22.6 9 28.6 8 33.6 8.4" fill="none" stroke="#6e5c9a" stroke-width="1.1" stroke-linecap="round" opacity=".8"/>
<path d="M16.4 17.4 C24 15.6 38 15.6 48.4 16.8" fill="none" stroke="url(#o)" stroke-width="1.6"/>
<path d="M44 13.6 C49.6 9.4 54.6 4 55.4 1.8 C54.8 6 52.6 10.8 46.6 15.2 Z" fill="url(#o)" stroke="#7a5208" stroke-width=".6"/>
<path d="M45.4 14 L53.2 4.6" stroke="#7a5208" stroke-width=".5"/>
<circle cx="44.6" cy="15" r="1.7" fill="#17122a" stroke="url(#o)" stroke-width=".7"/>
<circle cx="45.6" cy="35.6" r="1.1" fill="url(#o)"/>`,
  },
  // PRINCESA — a prodígio: chanel preto com franja reta, tiara com gema violeta, olhos atentos.
  princesa: {
    pele: PELE.porcelana, cabelo: CABELO.preto, iris: "#3b2416", roupa: ["#d8b8ff", "#8a3ff0", "#3e1474"], naipe: "ouros",
    boca: "aberta", olhar: "aberto", cilios: true, semOrelhas: true,
    atras: `<path d="M15.2 31 C14 17.6 21 9.8 32 9.8 C43 9.8 50 17.6 48.8 31 L48.6 41.4 C46.4 43 43.8 42.2 43 40 L21 40 C20.2 42.2 17.6 43 15.4 41.4 Z" fill="url(#c)"/>`,
    frente: `<path d="M18.2 27.6 C17.6 17.4 23.4 11.4 32 11.4 C40.6 11.4 46.4 17.4 45.8 27.6 C45 25 43.4 23.4 41 23.2 L23 23.2 C20.6 23.4 19 25 18.2 27.6 Z" fill="url(#c)"/>
<path d="M18.2 27.6 L17.6 39.4 C18.8 40.2 20 39.8 20.6 38.6 L20.4 27 Z M45.8 27.6 L46.4 39.4 C45.2 40.2 44 39.8 43.4 38.6 L43.6 27 Z" fill="url(#c)"/>
<path d="M23 15.8 Q32 12.2 41 15.8" fill="none" stroke="#fff" stroke-width="1" stroke-linecap="round" opacity=".3"/>`,
    enfeite: tiara("#9b4dff", "#3e1474"),
  },
  // PRÍNCIPE — o charmoso: cabelo ondulado com topete, diadema fino, sorriso de canto.
  principe: {
    pele: PELE.dourada, cabelo: CABELO.preto, iris: "#3a2210", roupa: ["#7fe0c8", "#1f8f78", "#0b4038"], naipe: "copas",
    boca: "sorriso", olhar: "aberto", arqueada: true,
    frente: `<path d="M18.4 27 C16.8 17.6 22 10.6 30.4 10 C36.8 9.6 42.4 11.6 44.8 16 C46.4 19 46.2 23.4 45.6 27 C44.4 23.2 42.4 21 39.4 20 C40.4 22 40 23.4 38.6 24 C37.4 21 34 19.4 30 19.8 C31 21.2 30.6 22.2 29.4 22.4 C27.6 20.8 24.8 20.4 22.4 21.6 C20.2 22.8 19 24.8 18.4 27 Z" fill="url(#c)"/>
<path d="M26 13.2 Q32 10.8 38.6 12.8" fill="none" stroke="#fff" stroke-width="1" stroke-linecap="round" opacity=".3"/>`,
    enfeite: `<path d="M18.9 22 Q32 16.4 45.1 22" fill="none" stroke="url(#o)" stroke-width="1.6" stroke-linecap="round"/>
<path d="M32 16.6 L33.6 18.6 L32 20.6 L30.4 18.6 Z" fill="#2fd0b0" stroke="#0b4038" stroke-width=".5"/>`,
  },
  // DUQUESA — a elegante: coque afro volumoso com faixa dourada, argolas de ouro, sorriso confiante.
  duquesa: {
    pele: PELE.retinta, cabelo: CABELO.preto, iris: "#3a1c0c", roupa: ["#ffe08a", "#e0a21a", "#7a4c06"], naipe: "paus",
    boca: "sorriso", olhar: "sereno", cilios: true,
    atras: `<circle cx="32" cy="12.4" r="12.4" fill="url(#c)"/>
<path d="M24 4.6 Q28 2 33 2.4" fill="none" stroke="#fff" stroke-width="1" stroke-linecap="round" opacity=".28"/>`,
    frente: `<path d="M18.6 26.4 C18.4 19.2 23.4 14.4 32 14.4 C40.6 14.4 45.6 19.2 45.4 26.4 C43.6 22.4 39.6 20.4 32 20.4 C24.4 20.4 20.4 22.4 18.6 26.4 Z" fill="url(#c)"/>`,
    enfeite: `<path d="M19.6 20.4 Q32 14 44.4 20.4" fill="none" stroke="url(#o)" stroke-width="2.4" stroke-linecap="round"/>
<path d="M30.4 16.6 L32 14.8 L33.6 16.6 L32 18.4 Z" fill="#9b4dff"/>` + ARGOLAS,
  },
  // BOBO DA CORTE — o brincalhão: gorro de três pontas, violeta e ouro, com guizos; ri de olhos fechados.
  bobo: {
    pele: PELE.oliva, cabelo: CABELO.castanho, iris: "#4a2a14", roupa: ["#c9a6ff", "#6a2fb0", "#2a0d52"], naipe: "paus",
    boca: "riso", olhar: "feliz",
    gola: `<path d="M18 50 L22.6 55.8 L27.2 50.6 L32 56.4 L36.8 50.6 L41.4 55.8 L46 50 L42 48.2 L22 48.2 Z" fill="url(#o)" stroke="#7a5208" stroke-width=".7" stroke-linejoin="round"/>`,
    enfeite: `<path d="M17.6 21.6 C14.6 16.4 9.6 14.6 4.6 16.6 C9 17.4 12.4 20.6 14.4 24.4 Z" fill="#6a2fb0" stroke="#2a0d52" stroke-width=".8" stroke-linejoin="round"/>
<path d="M46.4 21.6 C49.4 16.4 54.4 14.6 59.4 16.6 C55 17.4 51.6 20.6 49.6 24.4 Z" fill="url(#o)" stroke="#7a5208" stroke-width=".8" stroke-linejoin="round"/>
<path d="M18.2 23 C17.6 14 23.4 8.6 32 8.6 C40.6 8.6 46.4 14 45.8 23 C41 20.2 23 20.2 18.2 23 Z" fill="#6a2fb0" stroke="#2a0d52" stroke-width=".8"/>
<path d="M32 8.6 C40.6 8.6 46.4 14 45.8 23 C42.6 21.2 37.4 20.6 32 20.5 Z" fill="url(#o)"/>
<path d="M25.4 9.8 C25.8 5.6 28.4 2.2 32 1.2 C31 4.2 31.2 6.6 32 8.6 Z" fill="url(#o)" stroke="#7a5208" stroke-width=".7"/>
<path d="M17.8 23.2 C24 20.6 40 20.6 46.2 23.2" fill="none" stroke="#fff6e0" stroke-width="2" stroke-linecap="round"/>
<circle cx="4.6" cy="16.8" r="2.1" fill="url(#o)" stroke="#7a5208" stroke-width=".6"/><circle cx="59.4" cy="16.8" r="2.1" fill="url(#o)" stroke="#7a5208" stroke-width=".6"/><circle cx="32" cy="1.6" r="1.6" fill="url(#o)" stroke="#7a5208" stroke-width=".6"/>
<circle cx="4" cy="16.2" r=".6" fill="#fff"/><circle cx="58.8" cy="16.2" r=".6" fill="#fff"/>
<path d="M21 14.6 Q24 11.4 28 10.6" fill="none" stroke="#fff" stroke-width=".9" stroke-linecap="round" opacity=".35"/>`,
  },
  // ESCUDEIRA — a destemida: trança ruiva por cima do ombro, sardas, gola de armadura, sorriso de quem aceita o desafio.
  escudeira: {
    pele: PELE.porcelana, cabelo: CABELO.ruivo, iris: "#2f7a4a", roupa: ["#e8ecf4", "#9aa3b8", "#4a5268"], naipe: "espadas",
    boca: "aberta", olhar: "aberto", arqueada: true,
    atras: `<path d="M17.6 30 C15.6 18.6 22 10.8 32 10.8 C42 10.8 48.4 18.6 46.4 30 Z" fill="url(#c)"/>`,
    gola: `<path d="M13 53.6 C17 50 21.6 48.4 26 48.4 L32 52.4 L38 48.4 C42.4 48.4 47 50 51 53.6 L49 58 C44 55.2 40 54.6 32 56.4 C24 54.6 20 55.2 15 58 Z" fill="url(#r)" stroke="#2e3448" stroke-width=".8"/>
<path d="M16 54.4 C21 51.6 25 51 29 51.8" fill="none" stroke="#fff" stroke-width=".9" stroke-linecap="round" opacity=".7"/>
<g fill="url(#c)" stroke="#7a2a10" stroke-width=".5"><ellipse cx="45.4" cy="44" rx="3.4" ry="3"/><ellipse cx="46.6" cy="49" rx="3.2" ry="2.9"/><ellipse cx="47.4" cy="53.8" rx="3" ry="2.7"/><ellipse cx="47.8" cy="58.2" rx="2.6" ry="2.4"/></g>
<path d="M45.8 60.4 L50 60.4 L49.4 62.4 L46.4 62.4 Z" fill="url(#o)"/>`,
    noRosto: `<g fill="#c86a3e" opacity=".55"><circle cx="23.4" cy="33.4" r=".55"/><circle cx="25.2" cy="34.6" r=".5"/><circle cx="22.6" cy="35.4" r=".45"/><circle cx="40.6" cy="33.4" r=".55"/><circle cx="38.8" cy="34.6" r=".5"/><circle cx="41.4" cy="35.4" r=".45"/><circle cx="30.6" cy="32.6" r=".4"/><circle cx="33.6" cy="32.6" r=".4"/></g>`,
    frente: `<path d="M18 28 C17 17.6 23.6 11.4 33 11.6 C40.6 11.8 46.6 16.8 46 27.6 C44.8 22.8 42.4 19.6 38.6 18.4 C33 21.4 26 22.4 21 21.2 C19.6 23 18.6 25.2 18 28 Z" fill="url(#c)"/>
<path d="M42 19 C44.6 24 45.2 30 44.4 36.4 C46.4 33 47.4 27 46 21.6 Z" fill="url(#c)"/>
<path d="M24 15.6 Q30 12.6 37 13.6" fill="none" stroke="#fff" stroke-width="1" stroke-linecap="round" opacity=".35"/>`,
  },
  // MESTRE DO BARALHO — o contador de histórias: boina, bigode grisalho farto, sobrancelhas grossas, riso largo.
  mestre: {
    pele: PELE.escura, cabelo: CABELO.grisalho, iris: "#3a2210", roupa: ["#9ad0a8", "#3c7a52", "#16361f"], naipe: "paus",
    boca: "bigode", olhar: "feliz",
    atras: `<path d="M17.4 33 C16.4 27 17 22.6 19 20.4 L22 30 Z M46.6 33 C47.6 27 47 22.6 45 20.4 L42 30 Z" fill="url(#c)"/>`,
    noRosto: `<path d="M25 38.6 C27 35.4 30.4 35.6 32 37.4 C33.6 35.6 37 35.4 39 38.6 C36.6 40.6 33.8 40 32 39 C30.2 40 27.4 40.6 25 38.6 Z" fill="url(#c)" stroke="#8a8399" stroke-width=".5"/>
<path d="M22.6 37 Q23.8 39.8 26 41 M41.4 37 Q40.2 39.8 38 41 M27 25.8 Q28.6 26.6 30 26.2" fill="none" stroke="#5a321b" stroke-width=".7" stroke-linecap="round" opacity=".7"/>`,
    frente: "",
    enfeite: `<path d="M16.4 22.4 C15.2 15.4 22 10.2 32.4 10.4 C42.4 10.6 49.6 14.8 48.6 20.4 C48.2 22.6 45.6 23 42 22.4 C36 21.4 26 21.4 20.6 23 C18.2 23.6 16.6 23.4 16.4 22.4 Z" fill="#5a4a3a"/>
<path d="M17.4 21.4 C24 19.4 40 19.4 48.2 20.6" fill="none" stroke="#3a2e22" stroke-width="1.4"/>
<path d="M20 15.4 C24 12.4 29.6 11.4 34.6 11.8" fill="none" stroke="#8a7a66" stroke-width="1.2" stroke-linecap="round" opacity=".8"/>
<circle cx="32.4" cy="10.6" r="1.4" fill="#3a2e22"/>
<path d="M22.6 23.8 Q26.2 21.8 29.8 23.4 M34.2 23.4 Q37.8 21.8 41.4 23.8" fill="none" stroke="#f4f1f8" stroke-width="2.1" stroke-linecap="round"/>`,
  },
  // APRENDIZ — o curioso: o mais novo da mesa, cabelo arrepiado, sardas, olhos enormes de quem acabou de entender a regra.
  aprendiz: {
    pele: PELE.dourada, cabelo: CABELO.loiro, iris: "#2f6fd6", roupa: ["#8fd0ff", "#2f6fd6", "#163a7a"], naipe: "espadas",
    boca: "riso", olhar: "aberto",
    frente: `<path d="M18.2 27.4 C16.6 21 18 16.2 21.4 13.4 L20.6 9.6 L25 11.6 L26.6 6.6 L30 10.4 L33.4 5.2 L35.4 10.2 L40 7 L39.8 11.6 L44.6 10.6 L43.4 14.4 C46 17.4 46.6 22.2 45.8 27.4 C44.4 23 41.8 20.4 38.4 19.4 C37.8 21.2 36.6 22 35.2 21.8 C34.6 20.2 33.4 19.4 31.8 19.4 C31.2 21.2 29.6 22.2 27.8 21.8 C27.8 20.6 27.2 19.8 26.2 19.6 C22.4 21 19.6 23.6 18.2 27.4 Z" fill="url(#c)"/>
<path d="M24 13.6 Q28.6 10.8 33.6 11.8" fill="none" stroke="#fff" stroke-width="1" stroke-linecap="round" opacity=".55"/>`,
    noRosto: `<g fill="#b8683c" opacity=".5"><circle cx="23.4" cy="33.6" r=".5"/><circle cx="25" cy="34.8" r=".45"/><circle cx="40.6" cy="33.6" r=".5"/><circle cx="39" cy="34.8" r=".45"/></g>`,
  },  // IMPERADOR ROYAL — o especial máximo: coroa imperial alta (arcos, veludo violeta, orbe) com os QUATRO naipes
  // cravejados, barba curta aparada, manto de arminho com corrente de ouro e um resplendor dourado atrás da cabeça.
  imperador: {
    pele: PELE.morena, cabelo: CABELO.preto, iris: "#4a2410", roupa: ["#c9a2ff", "#5a1ab0", "#1c0640"], naipe: "copas",
    boca: "bigode", olhar: "sereno", cilios: false,
    atras: `<defs><radialGradient id="h" cx=".5" cy=".42" r=".55"><stop offset="0" stop-color="#fff3c4" stop-opacity=".95"/><stop offset=".45" stop-color="#f4c542" stop-opacity=".55"/><stop offset="1" stop-color="#8a46ff" stop-opacity="0"/></radialGradient></defs>
<circle cx="32" cy="26" r="31" fill="url(#h)"/>
<g fill="url(#o)" opacity=".7">${RAIOS}</g>
<path d="M17 33 C15.6 25 18 17.6 23.4 14.6 L40.6 14.6 C46 17.6 48.4 25 47 33 Z" fill="url(#c)"/>`,
    gola: `<path d="M6 64 C7 56 12.6 51.2 20.6 49 C24 52.6 28 54.6 32 54.8 C36 54.6 40 52.6 43.4 49 C51.4 51.2 57 56 58 64 Z" fill="url(#r)"/>
<path d="M9.6 56.4 C13 52.4 17.4 50.2 21.4 49.2 C24.6 52.8 28.4 55.2 32 55.4 C35.6 55.2 39.4 52.8 42.6 49.2 C46.6 50.2 51 52.4 54.4 56.4 C49 54.8 44.6 55.8 40.6 58 C37.6 59.4 34.8 60 32 60 C29.2 60 26.4 59.4 23.4 58 C19.4 55.8 15 54.8 9.6 56.4 Z" fill="#fbf8ff" stroke="#cfc6e0" stroke-width=".6"/>
<g fill="#17122a"><path d="M15.4 54.4 l.7 1.8 l-.7 -.4 l-.7 .4 Z"/><path d="M22 54.6 l.7 1.8 l-.7 -.4 l-.7 .4 Z"/><path d="M28.6 57 l.7 1.8 l-.7 -.4 l-.7 .4 Z"/><path d="M35.4 57 l.7 1.8 l-.7 -.4 l-.7 .4 Z"/><path d="M42 54.6 l.7 1.8 l-.7 -.4 l-.7 .4 Z"/><path d="M48.6 54.4 l.7 1.8 l-.7 -.4 l-.7 .4 Z"/></g>
<path d="M20 55.4 Q32 64.6 44 55.4" fill="none" stroke="url(#o)" stroke-width="1.5" stroke-dasharray="2.2 1"/>`,
    noRosto: `<path d="M19.6 31.4 C20 39 24.8 45.6 32 46.2 C39.2 45.6 44 39 44.4 31.4 C42.2 35.6 39.6 38 37.2 38.6 C35.6 37.4 28.4 37.4 26.8 38.6 C24.4 38 21.8 35.6 19.6 31.4 Z" fill="url(#c)"/>
<path d="M25.6 38.6 C27.6 36 30.6 36.2 32 37.6 C33.4 36.2 36.4 36 38.4 38.6 C36 39.8 33.6 39.6 32 38.9 C30.4 39.6 28 39.8 25.6 38.6 Z" fill="url(#c)"/>
<path d="M27 43.4 Q32 45.4 37 43.4" fill="none" stroke="#fff" stroke-width=".6" stroke-linecap="round" opacity=".25"/>
<path d="M22.4 23.8 Q26 22 29.6 23.4 M34.4 23.4 Q38 22 41.6 23.8" fill="none" stroke="#16101f" stroke-width="1.9" stroke-linecap="round"/>`,
    frente: `<path d="M18.4 27 C18.4 22 19.8 18.8 22.4 17 L22 23 Z M45.6 27 C45.6 22 44.2 18.8 41.6 17 L42 23 Z" fill="url(#c)"/>
<path d="M18.9 24.6 L19.6 21.4 M45.1 24.6 L44.4 21.4" stroke="#c9c4d6" stroke-width=".8" stroke-linecap="round" opacity=".8"/>`,
    enfeite: `<path d="M20.2 14.2 C19.8 7.4 25.2 3.4 32 3.4 C38.8 3.4 44.2 7.4 43.8 14.2 Z" fill="#5a1aa8"/>
<path d="M22.6 11 C23.6 7.6 27 5.4 31 5" fill="none" stroke="#c9a2ff" stroke-width="1" stroke-linecap="round" opacity=".55"/>
<path d="M20.2 14.4 C19.6 7 25.4 3 32 3 C38.6 3 44.4 7 43.8 14.4 M32 3 L32 13.6" fill="none" stroke="url(#o)" stroke-width="2" stroke-linecap="round"/>
<g fill="#fffaf0"><circle cx="21.2" cy="9.2" r=".7"/><circle cx="24.4" cy="5.6" r=".7"/><circle cx="39.6" cy="5.6" r=".7"/><circle cx="42.8" cy="9.2" r=".7"/><circle cx="32" cy="7.4" r=".7"/><circle cx="32" cy="10.6" r=".7"/></g>
<circle cx="32" cy="2.4" r="2.3" fill="url(#o)" stroke="#7a5208" stroke-width=".7"/>
<path d="M32 .6 L32 4.2 M30.4 2.4 L33.6 2.4" stroke="#8a46ff" stroke-width=".9" stroke-linecap="round"/>
<path d="M17.8 13 L46.2 13 L45.4 19.4 L18.6 19.4 Z" fill="url(#o)" stroke="#7a5208" stroke-width="1" stroke-linejoin="round"/>
<path d="M18.6 14.8 L45.4 14.8" stroke="#fff9de" stroke-width=".8" opacity=".75"/>
${["copas", "ouros"].map((n, i) => `<g transform="translate(${22.6 + i * 4.8} 16.3) scale(.3) translate(-32 -56)"><path d="${NAIPE[n as Naipe].d}" fill="${NAIPE[n as Naipe].cor}"/></g>`).join("")}
${["espadas", "paus"].map((n, i) => `<g transform="translate(${36.6 + i * 4.8} 16.3) scale(.3) translate(-32 -56)"><path d="${NAIPE[n as Naipe].d}" fill="${NAIPE[n as Naipe].cor}"/></g>`).join("")}
<path d="M32 13.4 L34.6 16.2 L32 19 L29.4 16.2 Z" fill="#8a46ff" stroke="#3e1474" stroke-width=".6"/>
<circle cx="31.2" cy="15.4" r=".6" fill="#fff" opacity=".9"/>
<path d="M18.6 19.6 C17.2 20.4 16.6 22 17 23.4 M45.4 19.6 C46.8 20.4 47.4 22 47 23.4" fill="none" stroke="url(#o)" stroke-width="1.1" stroke-linecap="round"/>`,
  },

};

/** Os ids, na ordem da vitrine (a dos níveis). Espelha `HUMANOS` em `avatares.ts` (teste de contrato). */
export const IDS_DOS_PERSONAGENS = ["escudeira", "aprendiz", "princesa", "bobo", "principe", "duquesa", "valete", "mestre", "rainha", "rei", "imperador"]
  .filter((id) => Object.prototype.hasOwnProperty.call(PERSONAGENS, id));

/** O SVG de um personagem (texto). */
export const svgDoPersonagem = (id: string): string => {
  const p = Object.prototype.hasOwnProperty.call(PERSONAGENS, id) ? PERSONAGENS[id] : undefined;
  if (!p) throw new Error(`personagem desconhecido: ${id}`);
  return figura(p);
};
