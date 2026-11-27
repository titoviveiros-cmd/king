// A PARTIDA DO HUMANO NO TORNEIO — a mesa solo de sempre, com a mesa que a chave sorteou.
//
// É um `KingGame` comum: mesmo motor, mesmos bots, mesma Mesa. Muda só quem senta (nomes e bichos
// da chave) e a semente (a da mesa do torneio, e não uma aleatória). Recomeçar a partida usa a
// MESMA semente: o baralho é o mesmo, e nenhum resultado depende de quantas vezes se tentou.
//
// Nunca conta para recorde: `recordes: false`. O Top 3 Solo é das partidas avulsas da Home; o
// torneio tem a própria chave como placar. E não há XP — XP só existe no multiplayer, creditado
// pelo servidor, e esta partida nunca sai do aparelho.
//
// O REGISTRO DE JOGADAS (decisão do dono, 27/11/2026: o torneio solo não expira; quem SAI durante a
// partida — ou tem o app fechado de repente — deixa a partida para os bots CONCLUÍREM, sem recomeçar).
// Cada mutação do estado (trunfo, carta e virada de mão, de QUALQUER assento) entra em `acoes`, na
// ordem. O motor é determinístico por semente: refazer a partida é criar a mesma mesa e reaplicar as
// ações pelas MESMAS funções do motor (`selectTrump`/`playCard`/`startNextHand`), que recusam jogada
// ilegal. Nada é adivinhado: uma ação recusada, ou uma conferência que não fecha, invalida o registro.
// As jogadas dos bots são REAPLICADAS do registro, não decididas de novo — refazer nunca joga nada
// duas vezes e não depende de o bot de amanhã decidir igual ao de hoje.
import {
  buildBotView, chooseNormalCard, chooseNormalTrump, playCard, selectTrump,
  type Card, type Seat, type Trump,
} from "@king/engine";
import { KingGame } from "../game/kingGame.js";
import { fatosDoEstadoDaLeitura } from "./fatos.js";
import type { FatosDaMesa } from "./desempate.js";
import { nomesDaMesa, participante, type MesaDoTorneio, type Torneio } from "./orquestrador.js";

/** Teto do registro: 10 mãos × (52 cartas + trunfo + virada). Passar disso é registro adulterado. */
export const MAXIMO_DE_ACOES = 10 * 54;

const TRUNFOS: readonly string[] = ["hearts", "diamonds", "clubs", "spades", "no-trump"];
const NAIPES: readonly string[] = ["hearts", "diamonds", "clubs", "spades"];
const VALORES: readonly string[] = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"];
const ACAO = /^([ct])([0-3]):([0-9A-Za-z-]+)$/;
const VIRADA = "m";

export class PartidaDoTorneio extends KingGame {
  readonly mesaId: string;
  readonly #avatares: string[];
  readonly #acoes: string[] = [];
  /** Chamado depois de CADA ação registrada: é onde o modo grava o save. */
  aoMudar: (() => void) | null = null;

  constructor(t: Torneio, mesa: MesaDoTorneio) {
    super(nomesDaMesa(t, mesa), mesa.semente, 0, t.maoInicial, t.avatar, { recordes: false });
    this.mesaId = mesa.id;
    this.#avatares = mesa.assentos.map((id) => participante(t, id).avatar);
  }

  /** Os bichos da chave, e não os da mesa local fixa: na Copa cada mesa tem a sua gente. */
  override avatarDoAssento(seat: Seat): string | undefined {
    return this.#avatares[seat];
  }

  /** Os fatos da partida terminada — os mesmos números que o Placar Final mostra. */
  fatos(): FatosDaMesa | null {
    return this.finished() ? fatosDoEstadoDaLeitura(this) : null;
  }

  // ───────────────────────────── o registro ─────────────────────────────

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
   * Refaz a partida a partir do registro. `null` = o registro não vale (o motor recusou uma ação,
   * passou do teto ou a conferência não fecha) — quem chama decide o que fazer, nunca "conserta".
   */
  static refazer(t: Torneio, mesa: MesaDoTorneio, acoes: unknown, conferencia?: string): PartidaDoTorneio | null {
    if (!Array.isArray(acoes) || acoes.length > MAXIMO_DE_ACOES) return null;
    try {
      const p = new PartidaDoTorneio(t, mesa);
      for (const a of acoes) {
        if (typeof a !== "string") return null;
        p.#reaplicar(a);
      }
      if (conferencia !== undefined && p.conferencia() !== conferencia) return null;
      return p;
    } catch {
      return null;
    }
  }

  /**
   * OS BOTS CONCLUEM A PARTIDA a partir do estado em que ela está — inclusive no assento de quem saiu,
   * que passa a jogar com o Bot Normal (o mesmo `chooseNormalCard`/`chooseNormalTrump` das mesas de
   * bots e dos adversários). Regras oficiais, motor oficial; cada jogada entra no registro, e o
   * `aoMudar` NÃO é chamado a cada passo (quem conclui grava uma vez, no fim). Devolve os fatos.
   */
  concluirComBots(): FatosDaMesa {
    const aviso = this.aoMudar;
    this.aoMudar = null;
    try {
      let guarda = 0;
      while (!this.finished()) {
        if (++guarda > MAXIMO_DE_ACOES + 10) throw new Error("Partida do torneio: os bots não concluíram");
        const ph = this.phase();
        if (ph === "handEnd") { this.advanceHand(); continue; }
        if (ph === "trump") {
          const seat = this.awaitingTrumpFrom()!;
          if (seat === this.humanSeat) this.chooseTrumpHuman(chooseNormalTrump(buildBotView(this.m, seat).hand));
          else this.stepBotTrump();
          continue;
        }
        if (ph === "play") {
          if (this.isHumanTurn()) this.playHuman(chooseNormalCard(buildBotView(this.m, this.humanSeat)));
          else this.stepBotPlay();
          continue;
        }
        throw new Error(`Partida do torneio: fase inesperada (${ph})`);
      }
      return this.fatos()!;
    } finally {
      this.aoMudar = aviso;
    }
  }
}
