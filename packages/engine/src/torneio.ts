// AS REGRAS PURAS DO MINI-TORNEIO — compartilhadas pelo torneio SOLO (no aparelho) e pelo torneio
// ONLINE (no servidor).
//
// Nada aqui é regra nova: é o mesmo código que vivia em `apps/web/src/torneio/` (sementes,
// desempate, validação dos fatos, cruzamento da chave e a mesa só de bots), MOVIDO para cá sem
// mudar uma linha de lógica. O motivo é um só: o servidor do torneio online precisa classificar
// exatamente como o torneio solo classifica, e duas cópias da cadeia de desempate seriam duas
// regras esperando para divergir. O web reexporta tudo pelos nomes antigos.
//
// Nada daqui toca o motor da partida: só LÊ o `MatchState` (`cumulative`, `negatives`,
// `matchStats`) e joga mesas de bots pelas mesmas funções públicas que a mesa usa.
import { HAND_CONTRACTS, TOTAL_HANDS } from "./contracts.js";
import { createMatch, startNextHand, selectTrump, playCard, type FonteDeBaralhos, type MatchState } from "./match.js";
import { matchStats } from "./stats.js";
import { buildBotView } from "./botView.js";
import { chooseNormalCard, chooseNormalTrump } from "./botNormal.js";
import type { Seat } from "./contracts.js";

// ═══════════════════════════════ SEMENTES ═══════════════════════════════
//
// Tudo que o torneio sorteia sai de UMA semente. A mistura é o finalizador do MurmurHash3: barato,
// sem estado e espalha bem bits vizinhos — a semente da mesa 0 e a da mesa 1 não podem gerar
// baralhos parecidos.

/** Mistura de 32 bits (finalizador do MurmurHash3). Determinística e sem estado. */
export function misturar(x: number): number {
  let h = x >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** Combina a semente com rótulos numéricos, em ordem (a ordem importa: (1,2) ≠ (2,1)). */
export function derivar(semente: number, ...rotulos: number[]): number {
  let h = misturar(semente ^ 0x4b494e47); // "KING"
  for (const r of rotulos) h = misturar((h ^ Math.imul(r + 1, 0x9e3779b1)) >>> 0);
  return h >>> 0;
}

/** Rótulos fixos de cada uso — duas finalidades nunca compartilham a mesma sequência. */
export const USO = { sorteio: 1, mesa: 2, desempate: 3, nomes: 4 } as const;

// ═══════════════════════════════ FORMATOS ═══════════════════════════════
//
// A mesa é SEMPRE a mesa oficial do KING: 4 assentos, 10 mãos. O formato só decide o tamanho da
// chave. Os textos de cada formato (nome, título do campeão) ficam no cliente.

export type FormatoId = "mini16" | "copa32";

/** Quantos de cada mesa seguem para a fase seguinte. Constante do torneio, não do formato. */
export const CLASSIFICADOS_POR_MESA = 2;
/** O contrato oficial: toda mesa tem quatro assentos. */
export const ASSENTOS_POR_MESA = 4;

/** Participantes de cada formato: 16 → 4 mesas → 2 → final; 32 → 8 → 4 → 2 → final. */
export const PARTICIPANTES_DO_FORMATO: Readonly<Record<FormatoId, number>> = Object.freeze({ mini16: 16, copa32: 32 });

export const ehFormato = (v: unknown): v is FormatoId => v === "mini16" || v === "copa32";

/** Quantas mesas a fase `f` tem, para um torneio de `participantes` pessoas. */
export const mesasDaFaseDoTorneio = (participantes: number, f: number): number =>
  (participantes / ASSENTOS_POR_MESA) / 2 ** f;

/** Quantas fases (partidas no caminho até o título): 3 no mini-torneio, 4 na Copa. */
export const fasesDoTorneio = (participantes: number): number =>
  Math.round(Math.log2(participantes / ASSENTOS_POR_MESA)) + 1;

/**
 * A mesa k da fase seguinte junta os dois classificados das mesas 2k e 2k+1, CRUZADOS:
 * [1º de A, 2º de B, 1º de B, 2º de A] — os dois primeiros de cada lado não sentam lado a lado.
 */
export const cruzarClassificados = (a: readonly number[], b: readonly number[]): number[] => [a[0], b[1], b[0], a[1]];

// ═══════════════════════════════ NOMES DOS BOTS DO TORNEIO ═══════════════════════════════

/**
 * Os nomes PRÓPRIOS do torneio, somados aos oito da mesa (`NOMES_DE_BOT`) para a Copa ter 31
 * adversários sem repetir ninguém. Todos cabem em 14 caracteres, o limite do apelido.
 */
export const NOMES_EXTRAS_DO_TORNEIO: readonly string[] = [
  "Duquesa",
  "Barão de Paus",
  "Capitã Copas",
  "Lorde Espadas",
  "Vaza Certa",
  "Mestre Corte",
  "Tia Rainha",
  "Conde Trinca",
  "Sete Belo",
  "Marquesa",
  "Ás Calado",
  "Bispo do Blefe",
  "Lady Trunfo",
  "Cartola",
  "Seu Valete",
  "Joia Real",
  "Príncipe Ouros",
  "Corte Fino",
  "Dona Sorte",
  "Mão de Seda",
  "Rei Posto",
  "Naipe Novo",
  "Barulhento",
];

// ═══════════════════════════════ DESEMPATE ═══════════════════════════════
//
// O motor tem o ranking OFICIAL da partida, e nele empate é empate. O torneio precisa de exatamente
// dois classificados por mesa, então precisa de uma ordem total — decidida por uma cadeia fixa:
//   1. PONTUAÇÃO TOTAL oficial da partida (maior primeiro).
//   2. MENOS PONTOS PERDIDOS NAS MÃOS NEGATIVAS (mais perto de zero primeiro).
//   3. MAIS MÃOS NEGATIVAS ILESAS.
//   4. SORTEIO DETERMINÍSTICO pela semente da mesa (o MENOR número passa).

/** Os fatos de uma partida que o torneio usa, por ASSENTO (0..3). Todos vêm do motor. */
export interface FatosDaMesa {
  /** Pontuação total oficial (`cumulative`). */
  pontos: number[];
  /** Soma das mãos negativas (`negatives`, ≤ 0). */
  negativas: number[];
  /** Mãos negativas sem perder ponto (`matchStats().perSeat[i].cleanNegatives`). */
  ilesas: number[];
}

export type Criterio = "pontos" | "negativas" | "ilesas" | "sorteio";

/** Um desempate que aconteceu: quem ficou à frente de quem, e por qual critério. */
export interface Desempate {
  /** Ids dos participantes: `acima` ficou imediatamente à frente de `abaixo`. */
  acima: number;
  abaixo: number;
  criterio: Exclude<Criterio, "pontos">;
}

export interface Classificacao {
  /** Ids dos participantes, do 1º ao 4º. */
  ordem: number[];
  /** Cada par vizinho que empatou na pontuação total, e o critério que o separou. */
  desempates: Desempate[];
}

/** O número do sorteio de um participante numa mesa. Menor passa. */
export const numeroDoSorteio = (sementeDaMesa: number, id: number): number =>
  derivar(sementeDaMesa, USO.desempate, id);

function comparar(
  f: FatosDaMesa, ids: readonly number[], semente: number, a: number, b: number,
): { d: number; criterio: Criterio } {
  if (f.pontos[a] !== f.pontos[b]) return { d: f.pontos[b] - f.pontos[a], criterio: "pontos" };
  if (f.negativas[a] !== f.negativas[b]) return { d: f.negativas[b] - f.negativas[a], criterio: "negativas" };
  if (f.ilesas[a] !== f.ilesas[b]) return { d: f.ilesas[b] - f.ilesas[a], criterio: "ilesas" };
  const sa = numeroDoSorteio(semente, ids[a]);
  const sb = numeroDoSorteio(semente, ids[b]);
  // Dois ids diferentes com o mesmo número de 32 bits é possível em tese; o id desfaz, para a
  // ordem ser TOTAL e nunca depender da ordem de entrada.
  return { d: sa !== sb ? (sa < sb ? -1 : 1) : ids[a] - ids[b], criterio: "sorteio" };
}

/**
 * Classifica a mesa. `ids[i]` é o participante do assento i; os fatos são por assento.
 * Pura e determinística: mesma entrada, mesma ordem — em qualquer aparelho ou no servidor.
 */
export function classificar(ids: readonly number[], fatos: FatosDaMesa, sementeDaMesa: number): Classificacao {
  const assentos = ids.map((_, i) => i);
  assentos.sort((a, b) => comparar(fatos, ids, sementeDaMesa, a, b).d);
  const desempates: Desempate[] = [];
  for (let i = 0; i + 1 < assentos.length; i++) {
    const { criterio } = comparar(fatos, ids, sementeDaMesa, assentos[i], assentos[i + 1]);
    if (criterio !== "pontos") desempates.push({ acima: ids[assentos[i]], abaixo: ids[assentos[i + 1]], criterio });
  }
  return { ordem: assentos.map((s) => ids[s]), desempates };
}

// ═══════════════════════════════ VALIDAÇÃO DOS FATOS ═══════════════════════════════

/** As mãos jogadas por uma partida que começou em `maoInicial`. */
const maosJogadas = (maoInicial: number): number[] =>
  Array.from({ length: TOTAL_HANDS - maoInicial + 1 }, (_, i) => maoInicial + i);

/**
 * Os fatos fecham com as regras oficiais? Barra resultado adulterado (ou defeito futuro) de virar
 * classificação. A conta usa os totais de mão do PRÓPRIO motor:
 *   • a soma das pontuações é a soma dos totais das mãos jogadas (os checksums oficiais);
 *   • a soma das negativas é a soma das mãos negativas jogadas;
 *   • o que cada um fez nas positivas (total − negativas) é ≥ 0 e múltiplo de 25 (uma vaza);
 *   • ilesas fica entre 0 e o número de negativas jogadas.
 */
export function fatosValidos(f: unknown, maoInicial = 1): f is FatosDaMesa {
  if (!f || typeof f !== "object") return false;
  const o = f as Record<string, unknown>;
  const lista = (v: unknown): v is number[] =>
    Array.isArray(v) && v.length === ASSENTOS_POR_MESA && v.every((x) => Number.isSafeInteger(x));
  if (!lista(o.pontos) || !lista(o.negativas) || !lista(o.ilesas)) return false;
  const maos = maosJogadas(maoInicial);
  const negJogadas = maos.filter((h) => !HAND_CONTRACTS[h].isPositive);
  const somaTotal = maos.reduce((s, h) => s + HAND_CONTRACTS[h].handTotal, 0);
  const somaNeg = negJogadas.reduce((s, h) => s + HAND_CONTRACTS[h].handTotal, 0);
  const soma = (v: number[]) => v.reduce((s, x) => s + x, 0);
  if (soma(o.pontos) !== somaTotal || soma(o.negativas) !== somaNeg) return false;
  for (let i = 0; i < ASSENTOS_POR_MESA; i++) {
    const pos = o.pontos[i] - o.negativas[i];
    if (o.negativas[i] > 0 || pos < 0 || pos % 25 !== 0) return false;
    if (o.ilesas[i] < 0 || o.ilesas[i] > negJogadas.length) return false;
  }
  return true;
}

/** Igualdade de fatos (para saber se um segundo resultado da mesma mesa CONTRADIZ o primeiro). */
export const mesmosFatos = (a: FatosDaMesa, b: FatosDaMesa): boolean =>
  (["pontos", "negativas", "ilesas"] as const).every((k) => a[k].length === b[k].length && a[k].every((x, i) => x === b[k][i]));

// ═══════════════════════════════ MESAS SÓ DE BOTS ═══════════════════════════════
//
// Nenhum resultado de bot é inventado: cada mesa sem humano é uma partida inteira do KING, jogada
// pelo motor oficial com o Bot Normal nos quatro assentos. Mesma semente e mesmos nomes → mesma
// partida, jogada por jogada.

/** Os fatos que o torneio usa, lidos do estado do motor — nunca recalculados. */
export function fatosDoEstado(m: MatchState): FatosDaMesa {
  return {
    pontos: m.cumulative.slice(),
    negativas: m.negatives.slice(),
    ilesas: matchStats(m).perSeat.map((s) => s.cleanNegatives),
  };
}

/** Joga UMA mão inteira com o Bot Normal nos quatro assentos. */
function jogarMaoDeBots(m: MatchState, novoBaralho?: FonteDeBaralhos): void {
  startNextHand(m, novoBaralho?.());
  const h = m.hand!;
  if (h.awaitingTrumpFrom !== null) {
    const quem = h.awaitingTrumpFrom;
    selectTrump(m, quem, chooseNormalTrump(buildBotView(m, quem).hand));
  }
  let guarda = 0;
  while (m.hand && m.hand.handScores === null) {
    const seat = m.hand.turn as Seat;
    playCard(m, seat, chooseNormalCard(buildBotView(m, seat)));
    // 52 jogadas fecham qualquer mão; passar disso é defeito, não partida longa.
    if (++guarda > 52) throw new Error("Mesa do torneio: a mão não terminou em 52 jogadas");
  }
}

/**
 * A partida de uma mesa de bots, em fatias. Cada `yield` devolve o número da mão que acabou de
 * terminar (1..10); o valor de retorno são os fatos da partida completa.
 *
 * `cartas`: a semente (torneio no aparelho) ou a fonte de baralhos do servidor (torneio online).
 */
export function* partidaDeBots(nomes: readonly string[], cartas: number | FonteDeBaralhos): Generator<number, FatosDaMesa, void> {
  const fonte = typeof cartas === "function" ? cartas : undefined;
  const m = createMatch(nomes.slice(), typeof cartas === "function" ? null : cartas);
  while (!m.finished) {
    jogarMaoDeBots(m, fonte);
    yield m.handNumber;
  }
  return fatosDoEstado(m);
}

/** A mesma partida, de uma vez. */
export function jogarMesaDeBots(nomes: readonly string[], cartas: number | FonteDeBaralhos): FatosDaMesa {
  const g = partidaDeBots(nomes, cartas);
  for (;;) {
    const r = g.next();
    if (r.done) return r.value;
  }
}
