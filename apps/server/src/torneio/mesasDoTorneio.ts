// O BALCÃO DAS MESAS DE TORNEIO — a única porta pela qual uma KingRoom vira mesa de torneio.
//
// O PROBLEMA. Um cliente Colyseus pode chamar `client.create("king", opções)` com as opções que
// quiser, e as opções chegam ao `onCreate` da sala. Se "ser mesa de torneio" fosse uma opção, qualquer
// um poderia abrir uma sala dizendo ser a mesa f0m2 do torneio X, com os jogadores que
// escolhesse — e reportar o resultado que bem entendesse.
//
// A SOLUÇÃO. O coordenador (no MESMO processo — o servidor roda em instância única, ver
// `ecosystem.config.js`) deposita aqui a configuração completa da mesa sob um BILHETE aleatório de
// 122 bits e só então pede ao matchmaker para criar a sala com `{ mesaDoTorneio: bilhete }`. A sala
// RETIRA o bilhete (uso único). Bilhete desconhecido, já usado ou vencido → a sala não nasce.
// Nada da configuração viaja pela rede: jogadores e o canal de resultado ficam em memória.
import { randomUUID } from "node:crypto";
import type { FatosDaMesa } from "@king/engine";

export interface AssentoDaMesaDoTorneio {
  /** Conta verificada do humano, ou `null` para bot. */
  playerId: string | null;
  nick: string;
  avatar: string;
}

export interface ConfigDaMesaDoTorneio {
  torneioId: string;
  mesaId: string;
  /** A chave da tentativa — só ela pode registrar o resultado no coordenador. */
  chave: string;
  assentos: AssentoDaMesaDoTorneio[];
  /** A toalha do torneio (escolha do anfitrião, já conferida). Ausente ou desconhecida = a padrão. */
  toalha?: string;
  /** A partida terminou: os fatos, do motor. Chamado UMA vez, pela própria sala. */
  aoTerminar(r: { partidaId: string; fatos: FatosDaMesa; participacao?: boolean[]; maosConcluidas?: number }): void;
  /** A sala morreu sem reportar (descartada, derrubada). O coordenador decide reabrir. */
  aoPerder(): void;
  /**
   * Esta conta ainda pode sentar (ou voltar a sentar) nesta mesa? `false` = abandonou o torneio: o
   * assento segue com o bot até o fim. Perguntado ao coordenador a cada entrada — nunca guardado aqui.
   */
  podeSentar?(playerId: string): boolean;
  /**
   * INATIVIDADE (27/11/2026). O servidor decidiu POR este humano (carta ou trunfo, prazo da vez
   * esgotado). O coordenador começa/retoma a contagem de inatividade dele.
   */
  aoDecidirPeloHumano?(playerId: string): void;
  /**
   * Um gesto humano DELE foi aceito na mesa (carta, trunfo, próxima mão): a inatividade zera.
   * `jogada` = carta ou trunfo (participação efetiva): só ela devolve o prazo inteiro de ausência.
   */
  aoGestoHumano?(playerId: string, jogada: boolean): void;
  /** Esta conta sentou (ou voltou a sentar) na mesa. Só notícia: nenhum prazo depende disto. */
  aoSentar?(playerId: string): void;
}

/**
 * O que o torneio pode pedir a uma mesa VIVA: tirar de vez quem abandonou (ausência ou inatividade).
 * A KingRoom implementa; o torneio a encontra pelo roomId da mesa, sem importar a classe.
 */
export interface MesaQueAceitaRetirada {
  retirarDoTorneio(playerId: string): void;
  /**
   * AUSÊNCIA TEMPORÁRIA declarada pela pessoa ("Ausentar-me", 27/11/2026): o bot joga por ela JÁ,
   * com a cortesia curta, até ela voltar à mesa (a entrada dela desfaz a assistência). Não fecha
   * porta nenhuma — o prazo de 5 min é do coordenador.
   */
  assistirNoTorneio?(playerId: string): void;
  /** Esta conta está na mesa AGORA, conectada e jogando por si? Só leitura. */
  jogandoNoTorneio?(playerId: string): boolean;
}
export const aceitaRetirada = (sala: unknown): sala is MesaQueAceitaRetirada =>
  !!sala && typeof (sala as Partial<MesaQueAceitaRetirada>).retirarDoTorneio === "function";

/** Um bilhete não retirado em 30 s é lixo: a criação falhou no caminho. */
const VALIDADE_MS = 30_000;

const balcao = new Map<string, { cfg: ConfigDaMesaDoTorneio; vence: number }>();

export function depositarMesa(cfg: ConfigDaMesaDoTorneio, agora = Date.now()): string {
  for (const [k, v] of balcao) if (v.vence < agora) balcao.delete(k);
  const bilhete = randomUUID();
  balcao.set(bilhete, { cfg, vence: agora + VALIDADE_MS });
  return bilhete;
}

/** Retira (uso único). `undefined` para bilhete desconhecido, já usado ou vencido. */
export function retirarMesa(bilhete: unknown, agora = Date.now()): ConfigDaMesaDoTorneio | undefined {
  if (typeof bilhete !== "string") return undefined;
  const v = balcao.get(bilhete);
  balcao.delete(bilhete);
  if (!v || v.vence < agora) return undefined;
  return v.cfg;
}

/** Só para teste: quantos bilhetes esperam retirada. */
export const bilhetesPendentes = (): number => balcao.size;
