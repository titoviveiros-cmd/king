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
// O REGISTRO DE JOGADAS (a retomada exata, depois de pausar ou de uma interrupção)
// mora em `game/partidaComRegistro.ts`, comum à partida individual desde 29/11/2026.
// Refazer a partida é criar a mesma mesa e reaplicar as ações pelo motor, que recusa jogada ilegal.
import { buildBotView, chooseNormalCard, chooseNormalTrump, type Seat } from "@king/engine";
import { MAXIMO_DE_ACOES, PartidaComRegistro } from "../game/partidaComRegistro.js";
import { fatosDoEstadoDaLeitura } from "./fatos.js";
import type { FatosDaMesa } from "./desempate.js";
import { nomesDaMesa, participante, type MesaDoTorneio, type Torneio } from "./orquestrador.js";

export { MAXIMO_DE_ACOES };

export class PartidaDoTorneio extends PartidaComRegistro {
  readonly mesaId: string;
  readonly #avatares: string[];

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

  /**
   * Refaz a partida a partir do registro. `null` = o registro não vale (o motor recusou uma ação,
   * passou do teto ou a conferência não fecha) — quem chama decide o que fazer, nunca "conserta".
   */
  static refazer(t: Torneio, mesa: MesaDoTorneio, acoes: unknown, conferencia?: string): PartidaDoTorneio | null {
    try {
      const p = new PartidaDoTorneio(t, mesa);
      return p.reaplicarRegistro(acoes, conferencia) ? p : null;
    } catch {
      return null;
    }
  }

  /**
   * Desde 01/12/2026 nenhuma tela chama isto: quem sai pausa ou encerra. Fica para os testes, que montam
   * com ele os saves da regra anterior, ainda lidos.
   *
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
