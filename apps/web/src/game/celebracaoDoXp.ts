// A CELEBRAÇÃO DO XP (28/11/2026) — o que a tela celebra, SÓ a partir do crédito oficial.
//
// A animação nunca é a autoridade do XP. Ela recebe:
//   • o LANÇAMENTO do livro de XP (`xp_eventos`), identificado por uma referência estável e
//     inequívoca — `partida:<matchId>` hoje (v2), `torneio:<torneioId>` quando a política
//     proporcional for ligada (PR #20);
//   • o PROGRESSO relido do banco DEPOIS do crédito (`meu_progresso`).
// O valor ganho é o `xp_delta` do lançamento — nunca a diferença do saldo global.
//
// NÍVEL ANTERIOR, sem fórmula de nível no cliente:
//   • a partida tradicional (v2) credita no máximo 150 XP e subir qualquer nível custa 100 ou mais
//     (banco: 50·n + 50) → uma partida sobe NO MÁXIMO um nível. Se o ganho cabe no XP já acumulado
//     dentro do nível atual, não houve subida e o ponto de partida da barra é exato; se não cabe,
//     houve exatamente uma subida (a barra do nível anterior aparece cheia — o quanto faltava nele
//     não é inventado);
//   • o torneio (política proporcional, até 500 XP) pode subir VÁRIOS níveis: o nível anterior tem de
//     vir do dado oficial do crédito (`nivelAntes`), nunca deduzido aqui.
// CRÉDITOS QUASE SIMULTÂNEOS (corrigido em 28/11/2026): a subida só é atribuída a ESTA partida quando o
// banco confirma, DEPOIS da releitura do progresso, que não há lançamento posterior desta conta (ordem
// oficial = `xp_eventos.id`). Senão, o ganho é exato e o nível/barra são os da conta agora (`atribuicao: "conta"`).
//
// UMA VEZ POR LANÇAMENTO, POR CONTA, NESTE APARELHO: marcado no instante em que aparece. Recarregar,
// reconectar, fechar o app, reenviar o mesmo evento, trocar de tela ou abrir outra aba não repete.
// Outro aparelho da mesma conta pode mostrar uma vez também (sem coluna "visto" no banco — ver docs).
import type { ProgressoDoJogador } from "../auth/progresso.js";
import { DESBLOQUEAVEIS, type ItemDoCatalogo } from "../auth/cosmeticos.js";
import type { XpDaPartida } from "./xpDaPartida.js";

/** O estado do crédito de UM lançamento, como a tela o conhece. */
export type EstadoDoCredito = "confirmado" | "pendente" | "inexistente" | "nao-elegivel";

export interface ResultadoDoXp {
  /** `partida:<uuid>` ou `torneio:<uuid>`: a chave da celebração. */
  referencia: string;
  /** De quem é (o `player_id` do progresso). Sem conta conhecida, não há celebração. */
  conta: string;
  /** O `xp_delta` do lançamento. */
  xpGanho: number;
  nivelAntes: number;
  nivelDepois: number;
  /** Ponto de partida da barra no nível anterior; `null` = não conhecido (a barra aparece cheia). */
  xpNoNivelAntes: number | null;
  xpNoNivel: number;
  xpDoNivel: number;
  xpTotal: number;
  /**
   * "partida" = a evolução é DESTA partida (o progresso relido termina neste lançamento); "conta" = há
   * (ou pode haver) outro crédito depois: mostra-se o ganho e o estado ATUAL da conta, sem atribuir
   * subida nem ponto de partida a esta partida.
   */
  atribuicao: "partida" | "conta";
}

export const subiuDeNivel = (r: ResultadoDoXp): boolean => r.nivelDepois > r.nivelAntes;

/** Os itens que a subida REALMENTE liberou: nível exigido acima do anterior e até o novo. */
export function desbloqueiosDaSubida(r: ResultadoDoXp): ItemDoCatalogo[] {
  if (!subiuDeNivel(r)) return [];
  return DESBLOQUEAVEIS.filter((i) => i.nivel > r.nivelAntes && i.nivel <= r.nivelDepois);
}

/** Teto do crédito da partida tradicional (constraint `xp_eventos_delta` da v2). */
export const XP_MAXIMO_DA_PARTIDA = 150;

/**
 * O resultado de uma partida TRADICIONAL (v2). `null` quando não há o que celebrar com segurança:
 * sem crédito, crédito zero, sem progresso relido, sem conta, ou dados incoerentes.
 */
export function resultadoDaPartida(xp: XpDaPartida | null, matchId: string | undefined): ResultadoDoXp | null {
  const p = xp?.progresso;
  const ganho = xp?.credito.xpDelta ?? 0;
  if (!xp || !p || !matchId || !p.playerId || ganho <= 0 || ganho > XP_MAXIMO_DA_PARTIDA) return null;
  if (!coerente(p)) return null;
  const base = { referencia: `partida:${matchId.toLowerCase()}`, conta: p.playerId, xpGanho: ganho, xpNoNivel: p.xpNoNivel, xpDoNivel: p.xpDoNivel, xpTotal: p.xpTotal };
  // SEM ATRIBUIÇÃO INEQUÍVOCA (outro crédito depois deste, ou não se sabe): o ganho é exato; o nível e
  // a barra são os da conta AGORA, sem "A → B" e sem ponto de partida atribuídos a esta partida.
  if (xp.ultimoLancamento !== true) {
    return { ...base, nivelAntes: p.nivel, nivelDepois: p.nivel, xpNoNivelAntes: null, atribuicao: "conta" };
  }
  if (ganho <= p.xpNoNivel) {
    return { ...base, nivelAntes: p.nivel, nivelDepois: p.nivel, xpNoNivelAntes: p.xpNoNivel - ganho, atribuicao: "partida" };
  }
  // O ganho passou do que existe no nível atual: houve UMA subida (v2: no máximo uma).
  if (p.nivel < 2) return null; // incoerente (nível 1 não tem nível anterior)
  return { ...base, nivelAntes: p.nivel - 1, nivelDepois: p.nivel, xpNoNivelAntes: null, atribuicao: "partida" };
}

/**
 * O resultado de um TORNEIO, para quando a política proporcional for ligada: o nível anterior vem do
 * dado oficial do crédito. Nada aqui é chamado em produção enquanto a política está desligada.
 */
export function resultadoDoTorneio(
  c: { torneioId: string; xpDelta: number; nivelAntes: number } | null, p: ProgressoDoJogador | null,
): ResultadoDoXp | null {
  if (!c || !p || !p.playerId || c.xpDelta <= 0 || !coerente(p)) return null;
  if (!Number.isInteger(c.nivelAntes) || c.nivelAntes < 1 || c.nivelAntes > p.nivel) return null;
  return {
    referencia: `torneio:${c.torneioId.toLowerCase()}`, conta: p.playerId, xpGanho: c.xpDelta,
    nivelAntes: c.nivelAntes, nivelDepois: p.nivel,
    xpNoNivelAntes: c.nivelAntes === p.nivel && c.xpDelta <= p.xpNoNivel ? p.xpNoNivel - c.xpDelta : null,
    xpNoNivel: p.xpNoNivel, xpDoNivel: p.xpDoNivel, xpTotal: p.xpTotal, atribuicao: "partida",
  };
}

const coerente = (p: ProgressoDoJogador): boolean =>
  p.nivel >= 1 && p.xpDoNivel > 0 && p.xpNoNivel >= 0 && p.xpNoNivel < p.xpDoNivel && p.xpTotal >= p.xpNoNivel;

// ───────────────────────── uma vez por lançamento ─────────────────────────

const CHAVE_DOS_CELEBRADOS = "king:xp:celebrados";
/** Quantas referências guardar por conta (as mais recentes). Velhas não voltam: o fluxo é o de agora. */
const LEMBRAR_POR_CONTA = 200;

function lerCelebrados(): Record<string, string[]> {
  try {
    const v = JSON.parse(globalThis.localStorage?.getItem(CHAVE_DOS_CELEBRADOS) ?? "{}") as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, string[]>) : {};
  } catch { return {}; }
}

export function jaCelebrado(conta: string, referencia: string): boolean {
  const l = lerCelebrados()[conta];
  return Array.isArray(l) && l.includes(referencia);
}

/**
 * Reserva a celebração: devolve `true` só para QUEM marcou primeiro. Lê e grava na mesma volta do
 * laço — duas abas abertas no mesmo instante são o único caso em que as duas podem mostrar (uma vez cada).
 */
/**
 * A reserva sob a TRAVA DO NAVEGADOR (Web Locks): duas abas do mesmo aparelho nunca reservam o mesmo
 * lançamento juntas. Sem a API (navegador antigo), cai na reserva simples.
 */
export async function reservarCelebracaoComTrava(conta: string, referencia: string): Promise<boolean> {
  const locks = (globalThis.navigator as { locks?: { request<T>(nome: string, fn: () => T | Promise<T>): Promise<T> } } | undefined)?.locks;
  if (!locks) return reservarCelebracao(conta, referencia);
  try { return await locks.request("king:xp:celebracao", () => reservarCelebracao(conta, referencia)); } catch { return reservarCelebracao(conta, referencia); }
}

export function reservarCelebracao(conta: string, referencia: string): boolean {
  try {
    const todos = lerCelebrados();
    const l = Array.isArray(todos[conta]) ? todos[conta] : [];
    if (l.includes(referencia)) return false;
    todos[conta] = [...l, referencia].slice(-LEMBRAR_POR_CONTA);
    globalThis.localStorage?.setItem(CHAVE_DOS_CELEBRADOS, JSON.stringify(todos));
    return true;
  } catch {
    return true; // sem armazenamento: pode voltar UMA vez numa reabertura, nunca em laço
  }
}

// ───────────────────────── créditos que chegaram depois ─────────────────────────
//
// O crédito pode demorar mais que a busca do Placar Final (≈15 s). A partida fica PENDENTE neste
// aparelho; a Home, na volta, relê o crédito (pelo leitor oficial, sob a sessão de AGORA — uma conta
// não lê o lançamento da outra) e celebra UMA vez. Sem crédito em 7 dias, a pendência some.

const CHAVE_DAS_PENDENTES = "king:xp:pendentes";
const VALIDADE_DA_PENDENCIA_MS = 7 * 24 * 60 * 60_000;
const MAXIMO_DE_PENDENTES = 10;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Pendente { matchId: string; em: number }

function lerPendentes(agora: number): Pendente[] {
  try {
    const v = JSON.parse(globalThis.localStorage?.getItem(CHAVE_DAS_PENDENTES) ?? "[]") as unknown;
    if (!Array.isArray(v)) return [];
    return v.filter((x): x is Pendente => !!x && typeof x.matchId === "string" && UUID.test(x.matchId)
      && Number.isSafeInteger(x.em) && agora - x.em < VALIDADE_DA_PENDENCIA_MS && x.em <= agora + 60_000);
  } catch { return []; }
}
function gravarPendentes(l: Pendente[]): void {
  try { globalThis.localStorage?.setItem(CHAVE_DAS_PENDENTES, JSON.stringify(l.slice(-MAXIMO_DE_PENDENTES))); } catch { /* idem */ }
}

/** O Placar Final terminou a busca sem crédito: a partida fica pendente para a Home. */
export function lembrarPendente(matchId: string, agora = Date.now()): void {
  if (!UUID.test(matchId)) return;
  const id = matchId.toLowerCase();
  const l = lerPendentes(agora).filter((p) => p.matchId !== id);
  gravarPendentes([...l, { matchId: id, em: agora }]);
}
export function pendentes(agora = Date.now()): string[] {
  return lerPendentes(agora).map((p) => p.matchId);
}
export function esquecerPendente(matchId: string, agora = Date.now()): void {
  const id = matchId.toLowerCase();
  gravarPendentes(lerPendentes(agora).filter((p) => p.matchId !== id));
}
