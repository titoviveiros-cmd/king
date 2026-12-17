// REGRA 3 DE XP NO SERVIDOR — o lançamento de uma partida tradicional online ou de UMA mesa de torneio.
//
// ══ LIGA/DESLIGA ══
// Só vale com `KING_XP_REGRA=3` no ambiente do processo. Sem ela (o padrão), nada daqui roda e o servidor
// faz exatamente o que fazia: regra 2 na tradicional online e o torneio pela política proporcional (que
// segue desligada). Ver docs/xp-definitivo/SERVIDOR.md.
//
// ══ QUEM CALCULA ══
// A CONTA é do motor (`calcularXp(entrada, CONFIG_XP_ATIVA)`, packages/engine/src/xp/economia.ts) — este
// arquivo nunca repete a fórmula. O servidor decide os FATOS (quem participou, posição, pontos e mãos, do
// estado autoritativo) e entrega ao banco a composição do motor. O banco confere a soma, aplica a redução
// ÷4 da 7ª partida tradicional do dia (a única regra que depende do passado, e por isso mora lá, com a
// trava por jogador) e grava ledger + progresso + composição numa transação só
// (`king_private.creditar_v3`, supabase/migrations/20261207120000_xp_regra3.sql).
//
// ══ AS DUAS TRAVAS QUE SÃO DO SERVIDOR ══
//   • 10 mãos: partida ou mesa com menos de `MAOS_DA_PARTIDA` mãos concluídas não gera lançamento nenhum.
//   • Identidade estável do lançamento (a chave de idempotência): a tradicional usa o id da partida
//     (UUID do servidor, gerado no início); a mesa usa `<torneioId>:<fase>:<mesa>`. Repetição do outbox,
//     reconexão ou recarga reenviam a MESMA chave, e o banco devolve o que já gravou.
import { calcularXp, CONFIG_XP_ATIVA, fasesDaModalidade, type ComposicaoXp, type Fase, type Modalidade } from "@king/engine";
import { participou, type PartidaEncerrada } from "./resultado.js";
import { PONTOS_MAX, PONTOS_MIN, UUID, type Posicao } from "./tipos.js";

export const REGRA_XP_V3 = 3;
/** Mãos de uma partida (e de uma mesa de torneio) do KING. Menos que isto não credita. */
export const MAOS_DA_PARTIDA = 10;

/** A regra 3 está ligada neste processo? Lida a cada uso: só a variável de ambiente decide. */
export function regraXp3Ativa(env: Record<string, string | undefined> = process.env): boolean {
  return env.KING_XP_REGRA === "3";
}

/**
 * `individual_v3` (08/12/2026): a partida tradicional INDIVIDUAL conduzida pelo servidor — sala solo, 1 conta
 * verificada + 3 bots, cartas do baralho criptográfico. Não entra em `king_private.partidas` (que exige 2+
 * humanos): só no ledger v3, com `iniciada_em` obrigatório. Ver docs/xp-definitivo/INDIVIDUAL-NA-CONTA.md.
 */
export type MotivoV3 = "partida_v3" | "mesa_torneio_v3" | "individual_v3";

export interface HumanoV3 {
  playerId: string;
  posicao: Posicao;
  /** Pontuação final do jogador na partida/mesa, do motor. */
  pontos: number;
  /** Decidido pelo servidor (≥ 60% das próprias jogadas e conectado no fim). `false` = composição zerada. */
  participou: boolean;
  base: number;
  bonusClassificacao: number;
  bonusDesempenho: number;
  bonusFase: number;
  total: number;
}

export interface LancamentoV3 {
  versao: 3;
  /** Tradicional: o UUID da partida. Mesa: `<torneioId>:<indiceDaFase>:<indiceDaMesa>`. */
  partidaId: string;
  motivo: MotivoV3;
  modalidade: Modalidade;
  fase: Fase;
  /** ISO. Na mesa de torneio pode faltar (arquivo de torneio antigo sem `abertaEm`). */
  iniciadaEm: string | null;
  terminadaEm: string;
  bots: number;
  humanos: HumanoV3[];
}

/** `<uuid>:<fase>:<mesa>` — a chave da mesa. */
export const ID_DA_MESA = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):(\d{1,2}):(\d{1,2})$/i;
export const idDaMesaV3 = (torneioId: string, fase: number, mesa: number): string => `${torneioId}:${fase}:${mesa}`;

const ZERADA = { base: 0, bonusClassificacao: 0, bonusDesempenho: 0, bonusFase: 0, total: 0 } as const;

/** A composição do motor, só com o que o banco recebe. */
function composicao(c: ComposicaoXp): Pick<HumanoV3, "base" | "bonusClassificacao" | "bonusDesempenho" | "bonusFase" | "total"> {
  if (!c.elegivel) return { ...ZERADA };
  return { base: c.base, bonusClassificacao: c.bonusClassificacao, bonusDesempenho: c.bonusDesempenho, bonusFase: c.bonusFase, total: c.total };
}

/** O XP de um humano: o motor faz a conta; quem não participou leva composição zerada. */
export function humanoV3(
  e: { playerId: string; posicao: Posicao; pontos: number; participou: boolean },
  modalidade: Modalidade, fase: Fase, maosConcluidas: number,
): HumanoV3 {
  const xp = e.participou
    ? composicao(calcularXp({ modalidade, maosConcluidas, posicao: e.posicao, pontos: e.pontos, fase }, CONFIG_XP_ATIVA))
    : { ...ZERADA };
  return { playerId: e.playerId, posicao: e.posicao, pontos: e.pontos, participou: e.participou, ...xp };
}

const pontosValidos = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= PONTOS_MIN && (x as number) <= PONTOS_MAX;

/**
 * O lançamento da partida TRADICIONAL online pela regra 3, ou `null` quando não há o que gravar. Mesmas
 * condições da regra 2 (`resultadoParaCredito`): ≥ 2 humanos, todos com identidade verificada. Além delas,
 * a trava das 10 mãos: partida com menos mãos concluídas não gera lançamento.
 */
export function lancamentoDaPartidaV3(p: PartidaEncerrada): LancamentoV3 | null {
  const maos = p.maosConcluidas;
  // TRAVA DAS 10 MÃOS (servidor): sem a contagem do motor, ou abaixo de 10, nada é creditado.
  if (typeof maos !== "number" || !Number.isInteger(maos) || maos < MAOS_DA_PARTIDA) return null;
  const humanos = p.assentos.filter((a) => !a.bot);
  if (humanos.length < 2) return null;
  if (humanos.some((a) => !a.permanente)) return null;
  // A pontuação é do motor e existe para todo assento; faltando, o fato não está estabelecido.
  if (humanos.some((a) => !pontosValidos(p.pontos?.[a.seat]))) return null;
  return {
    versao: 3,
    partidaId: p.partidaId,
    motivo: "partida_v3",
    modalidade: "tradicional_online",
    fase: "inicial",
    iniciadaEm: p.iniciadaEm.toISOString(),
    terminadaEm: p.terminadaEm.toISOString(),
    bots: p.assentos.length - humanos.length,
    humanos: humanos.map((a) => humanoV3(
      { playerId: a.playerId, posicao: p.posicoes[a.seat], pontos: p.pontos![a.seat], participou: participou(a) },
      "tradicional_online", "inicial", maos,
    )),
  };
}

/**
 * O lançamento da partida INDIVIDUAL autenticada (sala solo) pela regra 3, ou `null` quando não há o que gravar.
 * Exatamente 1 humano com identidade verificada e 3 bots; a trava das 10 mãos; posição, pontos e mãos do motor.
 * Quem não participou (menos de 60% das próprias jogadas, ou desconectado no fim) entra com composição zerada —
 * o mesmo critério da tradicional online.
 */
export function lancamentoIndividualV3(p: PartidaEncerrada): LancamentoV3 | null {
  const maos = p.maosConcluidas;
  if (typeof maos !== "number" || !Number.isInteger(maos) || maos < MAOS_DA_PARTIDA) return null;
  if (p.assentos.length !== 4) return null;
  const humanos = p.assentos.filter((a) => !a.bot);
  // SOLO = UM humano. Dois ou mais é tradicional online (outra regra, outra base); nenhum não credita.
  if (humanos.length !== 1) return null;
  const [h] = humanos;
  if (!h.permanente) return null;
  if (!pontosValidos(p.pontos?.[h.seat])) return null;
  return {
    versao: 3,
    partidaId: p.partidaId,
    motivo: "individual_v3",
    modalidade: "tradicional_individual",
    fase: "inicial",
    iniciadaEm: p.iniciadaEm.toISOString(),
    terminadaEm: p.terminadaEm.toISOString(),
    bots: 3,
    humanos: [humanoV3(
      { playerId: h.playerId, posicao: p.posicoes[h.seat], pontos: p.pontos![h.seat], participou: participou(h) },
      "tradicional_individual", "inicial", maos,
    )],
  };
}

/** Posição oficial pelos pontos, como o motor (`rankFrom`): empate = mesma posição (1, 2, 2, 4). */
export function posicoesPelosPontos(pontos: number[]): Posicao[] {
  return pontos.map((p) => (1 + pontos.filter((q) => q > p).length) as Posicao);
}

export class LancamentoInvalido extends Error {
  constructor(motivo: string) {
    super(motivo);
    this.name = "LancamentoInvalido";
  }
}

const CHAVES_DO_LANCAMENTO = "bots,fase,humanos,iniciadaEm,modalidade,motivo,partidaId,terminadaEm,versao";
const CHAVES_DO_HUMANO = "base,bonusClassificacao,bonusDesempenho,bonusFase,participou,playerId,pontos,posicao,total";
const inteiro = (x: unknown, min: number, max: number): boolean => Number.isInteger(x) && (x as number) >= min && (x as number) <= max;

/**
 * A forma EXATA de um lançamento v3 — antes de gravar no outbox e ao relê-lo. O banco confere tudo de
 * novo; aqui é para lixo nunca entrar na fila e lixo no disco ser reportado em vez de reenviado.
 */
export function validarLancamentoV3(x: unknown): LancamentoV3 {
  const l = x as Partial<LancamentoV3> | null;
  if (!l || typeof l !== "object") throw new LancamentoInvalido("lançamento não é objeto");
  if (Object.keys(l).sort().join(",") !== CHAVES_DO_LANCAMENTO) throw new LancamentoInvalido("campos inesperados no lançamento");
  if (l.versao !== 3) throw new LancamentoInvalido("versão desconhecida");
  if (l.motivo !== "partida_v3" && l.motivo !== "mesa_torneio_v3" && l.motivo !== "individual_v3") throw new LancamentoInvalido("motivo desconhecido");
  if (typeof l.partidaId !== "string") throw new LancamentoInvalido("id do lançamento ausente");
  let fases: readonly Fase[];
  try { fases = fasesDaModalidade(l.modalidade as Modalidade); } catch { throw new LancamentoInvalido("modalidade desconhecida"); }
  if (!fases.includes(l.fase as Fase)) throw new LancamentoInvalido("fase fora da modalidade");
  const fim = Date.parse(String(l.terminadaEm));
  if (!Number.isFinite(fim)) throw new LancamentoInvalido("fim inválido");
  if (l.iniciadaEm !== null) {
    const inicio = Date.parse(String(l.iniciadaEm));
    if (!Number.isFinite(inicio) || inicio >= fim) throw new LancamentoInvalido("início inválido");
  }
  if (!Number.isInteger(l.bots) || !Array.isArray(l.humanos) || l.humanos.length + (l.bots as number) !== 4) {
    throw new LancamentoInvalido("composição inválida");
  }
  if (l.motivo === "partida_v3") {
    if (!UUID.test(l.partidaId)) throw new LancamentoInvalido("partidaId não é UUID");
    if (l.modalidade !== "tradicional_online" || l.iniciadaEm === null) throw new LancamentoInvalido("partida tradicional incoerente");
    if (l.humanos.length < 2 || (l.bots as number) > 2) throw new LancamentoInvalido("composição inválida");
  } else if (l.motivo === "individual_v3") {
    if (!UUID.test(l.partidaId)) throw new LancamentoInvalido("partidaId não é UUID");
    if (l.modalidade !== "tradicional_individual" || l.fase !== "inicial" || l.iniciadaEm === null) {
      throw new LancamentoInvalido("partida individual incoerente");
    }
    if (l.humanos.length !== 1 || l.bots !== 3) throw new LancamentoInvalido("composição inválida");
  } else {
    const m = ID_DA_MESA.exec(l.partidaId);
    if (!m) throw new LancamentoInvalido("id da mesa inválido");
    const online = l.modalidade === "torneio_online_32" || l.modalidade === "torneio_online_16";
    const individual = l.modalidade === "torneio_individual_32" || l.modalidade === "torneio_individual_16";
    if (!online && !individual) throw new LancamentoInvalido("mesa fora de torneio");
    if (fases[Number(m[2])] !== l.fase) throw new LancamentoInvalido("fase não bate com o índice da mesa");
    if (l.humanos.length < 1) throw new LancamentoInvalido("composição inválida");
    // Torneio INDIVIDUAL = um humano no torneio inteiro: a mesa dele tem exatamente 1 humano e 3 bots.
    if (individual && l.humanos.length !== 1) throw new LancamentoInvalido("composição inválida");
  }
  const vistos = new Set<string>();
  for (const h of l.humanos) {
    if (!h || typeof h !== "object" || Object.keys(h).sort().join(",") !== CHAVES_DO_HUMANO) throw new LancamentoInvalido("humano com campos inesperados");
    if (typeof h.playerId !== "string" || !UUID.test(h.playerId)) throw new LancamentoInvalido("playerId não é UUID");
    if (vistos.has(h.playerId.toLowerCase())) throw new LancamentoInvalido("jogador repetido");
    vistos.add(h.playerId.toLowerCase());
    if (![1, 2, 3, 4].includes(h.posicao)) throw new LancamentoInvalido("posição fora de 1..4");
    if (!pontosValidos(h.pontos)) throw new LancamentoInvalido("pontuação fora da faixa");
    if (typeof h.participou !== "boolean") throw new LancamentoInvalido("participação não é booleana");
    if (!inteiro(h.base, 0, 1000) || !inteiro(h.total, 0, 1000)
      || !inteiro(h.bonusClassificacao, -1000, 1000) || !inteiro(h.bonusDesempenho, -1000, 1000) || !inteiro(h.bonusFase, -1000, 1000)) {
      throw new LancamentoInvalido("composição fora da faixa");
    }
    if (h.base + h.bonusClassificacao + h.bonusDesempenho + h.bonusFase !== h.total) throw new LancamentoInvalido("composição não fecha");
    if (!h.participou && (h.base || h.bonusClassificacao || h.bonusDesempenho || h.bonusFase || h.total)) {
      throw new LancamentoInvalido("XP de quem não participou");
    }
  }
  return l as LancamentoV3;
}
