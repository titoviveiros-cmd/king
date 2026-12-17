// A PARTIDA COM REGISTRO DE JOGADAS — a base comum das duas partidas que voltam exatamente de onde
// pararam: a do mini-torneio contra bots (27/11/2026) e a individual, "Jogar agora" (29/11/2026).
//
// Cada mutação do estado (trunfo, carta e virada de mão, de QUALQUER assento) entra em `acoes`, na
// ordem. O motor é determinístico por semente: refazer a partida é criar a mesma mesa e reaplicar as
// ações pelas MESMAS funções do motor (`selectTrump`/`playCard`/`startNextHand`), que recusam jogada
// ilegal. Nada é adivinhado: uma ação recusada, ou uma conferência que não fecha, invalida o registro.
// As jogadas dos bots são REAPLICADAS do registro, não decididas de novo — refazer nunca joga nada
// duas vezes e não depende de o bot de amanhã decidir igual ao de hoje.
import { playCard, selectTrump, type Card, type Seat, type Trump } from "@king/engine";
import { KingGame } from "./kingGame.js";

/** Teto do registro: 10 mãos × (52 cartas + trunfo + virada). Passar disso é registro adulterado. */
export const MAXIMO_DE_ACOES = 10 * 54;

const TRUNFOS: readonly string[] = ["hearts", "diamonds", "clubs", "spades", "no-trump"];
const NAIPES: readonly string[] = ["hearts", "diamonds", "clubs", "spades"];
const VALORES: readonly string[] = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"];
const ACAO = /^([ct])([0-3]):([0-9A-Za-z-]+)$/;
const VIRADA = "m";

export class PartidaComRegistro extends KingGame {
  readonly #acoes: string[] = [];
  /** Chamado depois de CADA ação registrada: é onde o modo grava o save. */
  aoMudar: (() => void) | null = null;

  /** Cópia do registro de jogadas, na ordem em que aconteceram. */
  acoes(): string[] { return this.#acoes.slice(); }

  /**
   * A conferência do estado: mão, vaza, cartas na mesa, vazas fechadas, placar acumulado e se acabou.
   * Gravada junto com o registro; ao refazer, o estado refeito tem de dar exatamente o mesmo texto.
   */
  conferencia(): string {
    const h = this.m.hand;
    return [
      this.m.handNumber, h?.trickNumber ?? 0, h?.currentTrick.length ?? 0, h?.completedTricks.length ?? 0,
      this.m.cumulative.join(","), this.m.finished ? 1 : 0,
    ].join("|");
  }

  #anotar(acao: string): void {
    this.#acoes.push(acao);
    this.aoMudar?.();
  }

  override playHuman(card: Card): void {
    super.playHuman(card);
    this.#anotar(`c${this.humanSeat}:${card.rank}-${card.suit}`);
  }
  override chooseTrumpHuman(trump: Trump): void {
    super.chooseTrumpHuman(trump);
    this.#anotar(`t${this.humanSeat}:${trump}`);
  }
  override stepBotTrump(): void {
    const seat = this.awaitingTrumpFrom()!;
    super.stepBotTrump();
    this.#anotar(`t${seat}:${this.m.hand!.trump}`);
  }
  override stepBotPlay(): { seat: Seat; card: Card } {
    const r = super.stepBotPlay();
    this.#anotar(`c${r.seat}:${r.card.rank}-${r.card.suit}`);
    return r;
  }
  override advanceHand(): void {
    const antes = this.m.handNumber;
    super.advanceHand();
    if (this.m.handNumber !== antes) this.#anotar(VIRADA);
  }

  /** Reaplica UMA ação pelas funções do motor, sem avisar ninguém. Lança se não valer. */
  #reaplicar(acao: string): void {
    if (acao === VIRADA) {
      if (this.phase() !== "handEnd" || this.m.finished) throw new Error("virada de mão fora de hora");
      const antes = this.m.handNumber;
      super.advanceHand();
      if (this.m.handNumber === antes) throw new Error("a mão não virou");
      this.#acoes.push(acao);
      return;
    }
    const r = ACAO.exec(acao);
    if (!r) throw new Error("ação desconhecida");
    const seat = Number(r[2]) as Seat;
    if (r[1] === "t") {
      if (!TRUNFOS.includes(r[3])) throw new Error("trunfo desconhecido");
      selectTrump(this.m, seat, r[3] as Trump); // o motor confere quem escolhe
    } else {
      const [rank, suit, sobra] = r[3].split("-");
      if (sobra !== undefined || !VALORES.includes(rank) || !NAIPES.includes(suit)) throw new Error("carta desconhecida");
      // A carta é a da PRÓPRIA mão do assento (o mesmo objeto que o jogo ao vivo jogaria); sem ela na
      // mão, vai um objeto avulso e o motor recusa. O motor confere vez, posse e legalidade.
      const mao = this.m.hand?.hands[seat] ?? [];
      const carta = mao.find((c) => c.rank === rank && c.suit === suit) ?? ({ suit, rank } as Card);
      playCard(this.m, seat, carta);
    }
    this.#acoes.push(acao);
  }

  /**
   * Refaz ESTA partida (recém-criada) a partir do registro. `false` = o registro não vale (o motor
   * recusou uma ação, passou do teto ou a conferência não fecha) e a partida deve ser descartada por
   * quem chamou — nunca "consertada".
   */
  protected reaplicarRegistro(acoes: unknown, conferencia?: string): boolean {
    if (!Array.isArray(acoes) || acoes.length > MAXIMO_DE_ACOES) return false;
    try {
      for (const a of acoes) {
        if (typeof a !== "string") return false;
        this.#reaplicar(a);
      }
      return conferencia === undefined || this.conferencia() === conferencia;
    } catch {
      return false;
    }
  }
}
