// O ATAQUE DA SEMENTE DE 32 BITS — e a contraprova de que ele não alcança as partidas do servidor.
//
// O achado (protótipo 223b480): uma partida que tira as 10 mãos de UMA semente de 32 bits pode ser
// reconstruída por quem só conhece as próprias 13 cartas da 1ª mão: basta testar sementes até achar a
// que dá exatamente aquelas cartas naquele assento. Daí saem as mãos dos outros três, nas 10 mãos.
//
// O MESMO ataque roda contra as duas origens de cartas:
//   • a ANTIGA (semente de 32 bits, `baralhoDaSemente` — a do servidor antes de 77b5768 e a da partida
//     local de hoje): o ataque ACHA a semente e prevê tudo;
//   • a do SERVIDOR (`AutoridadeDaPartida`, um baralho de `crypto.randomInt` por mão): não há semente a
//     achar. Nenhuma semente da mesma busca reproduz a mão, e a mão seguinte não tem relação com a atual.
//
// A busca do teste é uma JANELA de 2^18 sementes que contém a verdadeira (o teste não pode levar horas);
// a vazão medida dá a ordem de grandeza da busca completa (2^32), que vai para o log.
import { randomInt } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  baralhoDaSemente, cardId, createMatch, deal, startNextHand, type Card, type MatchState, type Seat,
} from "@king/engine";
import { AutoridadeDaPartida } from "./autoridade.js";

const P = ["P0", "P1", "P2", "P3"];
const JANELA = 2 ** 18;
const ids = (cs: readonly Card[]) => cs.map(cardId).sort().join();
const maosDoBaralho = (deck: readonly Card[]): Card[][] => deal(deck, 4, 13).hands;

/**
 * O atacante: só conhece as 13 cartas dele (assento `s`) na mão `mao`. Testa as sementes da janela e
 * devolve a primeira que reproduz exatamente aquela mão naquele assento — ou null.
 */
function atacar(minha: readonly Card[], s: Seat, mao: number, inicio: number, janela: number): number | null {
  const alvo = ids(minha);
  const minhas = new Set(minha.map(cardId));
  for (let k = 0; k < janela; k++) {
    const semente = (inicio + k) >>> 0;
    const deck = baralhoDaSemente(semente, mao);
    // A distribuição é uma carta por vez: a 1ª do assento `s` é `deck[s]`. Filtro barato antes da mão inteira.
    if (!minhas.has(cardId(deck[s]))) continue;
    if (ids(maosDoBaralho(deck)[s]) === alvo) return semente;
  }
  return null;
}

/** Fecha a mão em curso sem jogar e distribui a próxima (o que importa aqui são as cartas). */
function proximaMaoLocal(m: MatchState): void {
  m.hand!.handScores = [0, 0, 0, 0];
  startNextHand(m);
}
function proximaMaoDoServidor(a: AutoridadeDaPartida, rotulo: string): void {
  a.estadoAutoritativo()!.hand!.handScores = [0, 0, 0, 0];
  P.forEach((p, s) => a.marcarPronto(s as Seat, p, { actionId: `${rotulo}-${s}` }));
  expect(a.avancarMao().ok).toBe(true);
}

describe("ataque à semente de 32 bits pelas 13 cartas da própria mão", () => {
  it("ORIGEM ANTIGA (semente de 32 bits): o ataque acha a semente e prevê as mãos dos outros nas 10 mãos", () => {
    const tentativas = 3;
    let testadas = 0;
    let ms = 0;
    for (let n = 0; n < tentativas; n++) {
      // Como a KingRoom antiga: 32 bits por partida.
      const segredo = randomInt(2 ** 32);
      const m = createMatch(P, segredo);
      startNextHand(m);
      const eu = (n % 4) as Seat;
      const minha = m.hand!.hands[eu];
      // A janela contém a semente, em posição desconhecida para o atacante.
      const inicio = (segredo - randomInt(JANELA)) >>> 0;
      const t0 = performance.now();
      const achada = atacar(minha, eu, 1, inicio, JANELA);
      ms += performance.now() - t0;
      testadas += achada === null ? JANELA : ((achada - inicio) >>> 0) + 1;
      expect(achada).not.toBeNull();
      // Com a semente: as mãos dos OUTROS três, nesta e nas 9 mãos seguintes, antes de serem jogadas.
      for (let mao = 1; mao <= 10; mao++) {
        if (mao > 1) proximaMaoLocal(m);
        const previstas = maosDoBaralho(baralhoDaSemente(achada!, mao));
        for (const s of [0, 1, 2, 3] as Seat[]) expect(ids(previstas[s])).toBe(ids(m.hand!.hands[s]));
      }
    }
    const porSegundo = testadas / (ms / 1000);
    const horas = 2 ** 32 / porSegundo / 3600;
    console.info(`[ataque-da-semente] ${Math.round(porSegundo)} sementes/s num núcleo; busca completa (2^32) ≈ ${horas.toFixed(1)} h num núcleo, ${(horas / 8).toFixed(1)} h em 8`);
    expect(porSegundo).toBeGreaterThan(0);
  }, 120_000);

  it("ORIGEM DO SERVIDOR (crypto por mão): o MESMO ataque não acha semente nenhuma, e a mão seguinte é nova", () => {
    for (let n = 0; n < 3; n++) {
      const a = new AutoridadeDaPartida();
      expect(a.iniciar(P, `partida-${n}`).ok).toBe(true);
      const m = a.estadoAutoritativo()!;
      expect(m).toMatchObject({ seed: 0, baralhoExterno: true }); // não existe semente a descobrir
      const eu = (n % 4) as Seat;
      const minha = m.hand!.hands[eu];
      // A mesma janela, em qualquer lugar do espaço: nenhuma semente reproduz a mão.
      expect(atacar(minha, eu, 1, randomInt(2 ** 32), JANELA)).toBeNull();
      // E, se o atacante "adivinhasse" uma semente qualquer, ela não preveria a próxima mão.
      const chute = maosDoBaralho(baralhoDaSemente(randomInt(2 ** 32), 2));
      proximaMaoDoServidor(a, `p${n}`);
      for (const s of [0, 1, 2, 3] as Seat[]) expect(ids(chute[s])).not.toBe(ids(m.hand!.hands[s]));
    }
  }, 120_000);
});
