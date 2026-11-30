// PARTIDAS COM BARALHO DE FORA (as do servidor): o motor distribui o que recebe, exige um baralho
// completo em toda mão e nunca cai na distribuição por semente. As partidas locais não mudam.
import { describe, expect, it } from "vitest";
import { baralhoCompleto, baralhoDaSemente, cardId, createRng, deal, embaralharCom, makeDeck, shuffle, type Card } from "./index.js";
import { createMatch, startNextHand, type MatchState } from "./match.js";
import { fatosValidos, jogarMesaDeBots } from "./torneio.js";
import { redactFor } from "./playerView.js";

const P = ["A", "B", "C", "D"];
const ids = (cs: readonly Card[]) => cs.map(cardId);
const intacta = (m: MatchState) => {
  expect(m.handNumber).toBe(0);
  expect(m.hand).toBeNull();
};

describe("partida com baralho de fora", () => {
  it("distribui exatamente o baralho recebido, na ordem oficial, sem guardar nem mexer nele", () => {
    const m = createMatch(P, null);
    expect(m).toMatchObject({ seed: 0, baralhoExterno: true });
    const baralho = shuffle(makeDeck(), createRng(99));
    const antes = ids(baralho);
    startNextHand(m, baralho);
    expect(m.hand!.hands.map(ids)).toEqual(deal(baralho, 4, 13).hands.map(ids));
    m.hand!.hands[0][0].rank = "2"; // a mão é cópia: mexer nela não toca o baralho de quem entregou
    expect(ids(baralho)).toEqual(antes);
    expect(Object.keys(m)).not.toContain("baralho");
  });

  it("SEM baralho, recusa: nunca volta à semente (nem na 1ª mão, nem nas seguintes)", () => {
    const m = createMatch(P, null);
    expect(() => startNextHand(m)).toThrow(/exige um baralho/);
    expect(() => startNextHand(m, undefined)).toThrow(/exige um baralho/);
    intacta(m);
    startNextHand(m, baralhoDaSemente(1, 1));
    m.hand!.handScores = [0, 0, 0, 0];
    expect(() => startNextHand(m)).toThrow(/exige um baralho/);
    expect(m.handNumber).toBe(1);
  });

  it("baralho curto, repetido, com carta estranha ou longo é recusado, e o estado não muda", () => {
    const completo = makeDeck();
    const repetido = [...completo.slice(0, 51), completo[0]];
    const estranho = [...completo.slice(0, 51), { suit: "stars", rank: "Z" } as unknown as Card];
    for (const ruim of [[], completo.slice(1), repetido, estranho, [...completo, completo[0]]]) {
      expect(baralhoCompleto(ruim)).toBe(false);
      const m = createMatch(P, null);
      expect(() => startNextHand(m, ruim)).toThrow(/exige um baralho/);
      intacta(m);
    }
    expect(baralhoCompleto(completo)).toBe(true);
  });

  it("partida LOCAL não aceita baralho de fora e continua igual: mesma semente, mesmas cartas", () => {
    const local = createMatch(P, 12345);
    expect("baralhoExterno" in local).toBe(false); // o save do aparelho não ganha campo novo
    expect(() => startNextHand(local, makeDeck())).toThrow(/não recebe baralho/);
    intacta(local);
    startNextHand(local);
    const esperado = deal(shuffle(makeDeck(), createRng((12345 ^ Math.imul(1, 0x9e3779b1)) >>> 0)), 4, 13).hands;
    expect(local.hand!.hands.map(ids)).toEqual(esperado.map(ids));
  });

  it("a visão de um jogador não leva a origem das cartas", () => {
    const m = createMatch(P, null);
    startNextHand(m, baralhoDaSemente(3, 1));
    const v = redactFor(m, 0);
    expect(v.seed).toBe(0);
    expect(Object.keys(v)).not.toContain("baralhoExterno");
  });

  it("mesa de bots: pede UM baralho por mão (10), e o resultado fecha com as regras oficiais", () => {
    let pedidos = 0;
    const f = jogarMesaDeBots(P, () => baralhoDaSemente(777, ++pedidos));
    expect(pedidos).toBe(10);
    expect(fatosValidos(f)).toBe(true);
    expect(f).toEqual(jogarMesaDeBots(P, 777)); // mesmas cartas, mesma partida: só muda de onde elas vêm
    // O resultado que o motor da web 0.2.6 (8368415) dá a esta partida LOCAL: continua igual.
    expect(f).toEqual({ pontos: [0, 5, -60, 55], negativas: [-350, -270, -360, -320], ilesas: [2, 2, 2, 2] });
  });
});

describe("embaralharCom", () => {
  it("pede um inteiro por posição, de 52 a 2, e devolve uma permutação sem tocar na entrada", () => {
    const pedidos: number[] = [];
    const base = makeDeck();
    const r = embaralharCom(base, (n) => { pedidos.push(n); return n - 1; });
    expect(pedidos).toEqual(Array.from({ length: 51 }, (_, i) => 52 - i));
    expect(ids(r)).toEqual(ids(base)); // trocar cada um por ele mesmo não muda a ordem
    const z = embaralharCom(base, () => 0);
    expect(baralhoCompleto(z)).toBe(true);
    expect(ids(base)).toEqual(ids(makeDeck()));
  });

  it("todas as ordens têm a mesma chance: cada sequência de sorteios dá uma ordem diferente (4 itens, 4! = 24)", () => {
    const ordens = new Set<string>();
    for (let a = 0; a < 4; a++) for (let b = 0; b < 3; b++) for (let c = 0; c < 2; c++) {
      const fila = [a, b, c];
      ordens.add(embaralharCom([0, 1, 2, 3], () => fila.shift()!).join(""));
    }
    expect(ordens.size).toBe(24);
  });

  it("sorteio fora do intervalo é defeito e lança", () => {
    for (const ruim of [-1, 52, 0.5, Number.NaN]) expect(() => embaralharCom(makeDeck(), () => ruim)).toThrow(/fora do intervalo/);
  });
});
