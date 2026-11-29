// MODO LOCAL / BOTS — a partida roda inteira dentro do navegador.
//   packages/engine  →  LeituraDaPartida  →  KingGame (muta o MatchState)  →  Presentation
//
// Toda a LEITURA vive em `LeituraDaPartida`, compartilhada com o multiplayer. Aqui ficam só as
// MUTAÇÕES locais: criar a partida, jogar pelo humano, dar o passo dos bots e virar a mão.
// No multiplayer nada disto existe — quem muta é o servidor (ver `partidaRemota.ts`).
import {
  createMatch, startNextHand, selectTrump, playCard, buildBotView, chooseNormalCard, chooseNormalTrump,
  type Card, type Trump, type Seat, type MatchState,
} from "@king/engine";
import { LeituraDaPartida } from "./leituraDaPartida.js";
import { avatarDeBotLocal } from "./adversarios.js";

export type { Phase } from "./leituraDaPartida.js";

/**
 * A partida já começa com a primeira mão distribuída — é o estado inicial da Mesa.
 *
 * `maoInicial` existe para QA e é a mesma técnica que o tutorial usa: adiantar o contador e
 * deixar `startNextHand` montar. Quem decide contrato, distribuição, dealer e rotação do trunfo
 * continua sendo o motor; a única coisa escolhida aqui é POR QUAL MÃO COMEÇAR. Vale só no modo
 * local contra bots.
 */
function idLocal(): string {
  const c = globalThis.crypto as { randomUUID?: () => string } | undefined;
  return c?.randomUUID ? c.randomUUID() : "l" + Math.random().toString(36).slice(2) + Date.now().toString(36);
}

function partidaNova(players: string[], seed: number, maoInicial = 1): MatchState {
  const m = createMatch(players, seed);
  m.handNumber = Math.max(1, maoInicial) - 1;
  startNextHand(m);
  return m;
}

export class KingGame extends LeituraDaPartida {
  /**
   * `humanSeat` é parâmetro (e não mais a constante 0) porque a Mesa passou a girar em torno do
   * assento do jogador para suportar o multiplayer. No modo local ele continua sendo 0 — o
   * comportamento é idêntico ao de antes, byte a byte.
   */
  /** O bicho que o jogador escolheu para ESTA partida. Ausente = a mesa local decide. */
  readonly #avatarDoHumano?: string;

  /**
   * RECORDES (Entrega D): o id desta partida local (o Top 3 Solo nunca registra a mesma duas vezes) e
   * se ela CONTA para recorde. Só conta a partida inteira, das 10 mãos, que a Home começou — nunca a
   * de depuração (`?seed=`, `?mao=`) nem a montada por teste. O padrão é NÃO contar: quem quer contar
   * diz isso explicitamente.
   */
  readonly idDaPartida: string;
  readonly contaParaRecordes: boolean;

  constructor(
    players: string[], seed: number, humanSeat: Seat = 0, maoInicial = 1, avatarDoHumano?: string,
    opcoes: { recordes?: boolean; id?: string } = {},
  ) {
    super(partidaNova(players, seed, maoInicial), humanSeat);
    this.#avatarDoHumano = avatarDoHumano;
    // O id de uma partida RETOMADA é o dela: o Top 3 Solo nunca registra a mesma duas vezes.
    this.idDaPartida = opcoes.id ?? idLocal();
    this.contaParaRecordes = opcoes.recordes === true && maoInicial === 1;
  }

  /**
   * A mesa local tem identidade fixa para os bots — e a do humano é DELE.
   *
   * Antes, jogar contra bots dava sempre o Leão a quem jogava, viesse de onde viesse: o avatar
   * escolhido só existia no multiplayer. A mesma pessoa era uma no solo e outra na sala, e a
   * escolha que ela acabou de fazer não aparecia em lugar nenhum da partida.
   */
  avatarDoAssento(seat: Seat): string | undefined {
    if (seat === this.humanSeat && this.#avatarDoHumano) return this.#avatarDoHumano;
    // E os bots desviam do bicho que o jogador escolheu: escolher o Sapo punha duas rãs na mesa,
    // porque o "Fura-Vaza" já era o Sapo.
    return avatarDeBotLocal(seat, this.#avatarDoHumano);
  }

  // ---- ações do humano ----
  playHuman(card: Card): void { playCard(this.m, this.humanSeat, card); }
  chooseTrumpHuman(trump: Trump): void { selectTrump(this.m, this.humanSeat, trump); }

  // ---- passos dos bots (síncronos; a UI adiciona o timing) ----
  needsBotTrump(): boolean { return this.phase() === "trump" && this.awaitingTrumpFrom() !== this.humanSeat; }
  stepBotTrump(): void { const seat = this.awaitingTrumpFrom()!; selectTrump(this.m, seat, chooseNormalTrump(buildBotView(this.m, seat).hand)); }
  needsBotPlay(): boolean { return this.phase() === "play" && this.turn() !== this.humanSeat; }
  stepBotPlay(): { seat: Seat; card: Card } {
    const seat = this.turn()!;
    const card = chooseNormalCard(buildBotView(this.m, seat));
    playCard(this.m, seat, card);
    return { seat, card };
  }

  // ---- transição de mão ----
  advanceHand(): void { if (this.phase() === "handEnd" && !this.m.finished) startNextHand(this.m); }
}
