// OS AVATARES QUE UMA CONTA JÁ LIBEROU (01/12/2026), pela fonte oficial: o XP do banco, lido pela porta
// `king_private.avatares_da_conta` (com recuo para `avatares_do_jogador` no banco antigo, 42883). Os OITO bichos
// regulares são livres (15/12/2026) e não precisam de banco nenhum; especiais e personagens Royal, sim.
//
// Quem pergunta é a SALA (comum ou de torneio), e só quando o avatar pedido é bloqueado: a entrada com um
// avatar livre continua sem esperar o banco. Sem resposta (banco fora, prazo, disjuntor aberto, sem conta),
// a resposta é `null`, e só os livres podem ser escolhidos AGORA. Ninguém perde nada: os avatares de quem já
// está numa partida ou num torneio continuam os mesmos, e a escolha pode ser tentada de novo.
//
// O BANCO É COMPARTILHADO (o pool do crédito de XP tem duas conexões): pedidos repetidos de um cliente
// adulterado não podem virar uma consulta cada. Por conta, uma consulta em curso é reaproveitada por quem
// chegar enquanto ela corre, e uma resposta (ou falha) vale por `INTERVALO_DA_CONSULTA_MS`.
import { cosmeticosEmUso } from "../progresso/cosmeticos.js";
import { avatarLivre } from "./identidade.js";

/** Uma conta só faz o banco trabalhar de novo depois disto (o nível não muda no meio de um lobby). */
export const INTERVALO_DA_CONSULTA_MS = 10_000;

/** O cache de uma sala: as respostas do banco por conta, e quando cada conta foi perguntada pela última vez. */
export class AvataresDaSala {
  readonly #liberados = new Map<string, ReadonlySet<string>>();
  readonly #perguntadaEm = new Map<string, number>();
  readonly #emCurso = new Map<string, Promise<ReadonlySet<string> | null>>();

  /** Pergunta ao banco (no máximo uma vez por intervalo, por conta) e guarda. Nunca lança. */
  ler(playerId: string): Promise<ReadonlySet<string> | null> {
    const emCurso = this.#emCurso.get(playerId);
    if (emCurso) return emCurso;
    const ultima = this.#perguntadaEm.get(playerId);
    if (ultima !== undefined && Date.now() - ultima < INTERVALO_DA_CONSULTA_MS) {
      return Promise.resolve(this.#liberados.get(playerId) ?? null);
    }
    const consulta = (async () => {
      const r = await (cosmeticosEmUso().avataresDoJogador?.(playerId).catch(() => null) ?? null);
      this.#perguntadaEm.set(playerId, Date.now());
      if (!r) return this.#liberados.get(playerId) ?? null; // a falha não apaga o que o banco já disse (o XP só cresce)
      const conjunto = new Set(r);
      this.#liberados.set(playerId, conjunto);
      return conjunto;
    })().finally(() => this.#emCurso.delete(playerId));
    this.#emCurso.set(playerId, consulta);
    return consulta;
  }

  /** Pode usar agora? Livre sempre; bloqueado só com a resposta do banco já guardada para ESTA conta. */
  podeUsar(playerId: string | null | undefined, avatar: string): boolean {
    return avatarLivre(avatar) || (!!playerId && !!this.#liberados.get(playerId)?.has(avatar));
  }

  /** O banco já respondeu por esta conta? Sem resposta, "libera no nível N" seria um palpite. */
  conhecida(playerId: string | null | undefined): boolean {
    return !!playerId && this.#liberados.has(playerId);
  }
}
