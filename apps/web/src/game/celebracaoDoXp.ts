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
//   • o torneio (política proporcional, até 500 XP) pode subir VÁRIOS níveis. O nível anterior sai da
//     curva do banco aplicada ao saldo de antes do crédito, e SÓ quando ela explica exatamente os números
//     que o banco acabou de mandar (`curvaDeNivel.ts`). Senão: o ganho e "Nível N agora".
// CRÉDITOS QUASE SIMULTÂNEOS (corrigido em 28/11/2026): a subida só é atribuída a ESTA partida quando o
// banco confirma, DEPOIS da releitura do progresso, que não há lançamento posterior desta conta (ordem
// oficial = `xp_eventos.id`). Senão, o ganho é exato e o nível/barra são os da conta agora (`atribuicao: "conta"`).
//
// UMA VEZ POR LANÇAMENTO, POR CONTA, NESTE APARELHO: marcado no instante em que aparece. Recarregar,
// reconectar, fechar o app, reenviar o mesmo evento, trocar de tela ou abrir outra aba não repete.
// Outro aparelho da mesma conta pode mostrar uma vez também (sem coluna "visto" no banco — ver docs).
import type { ProgressoDoJogador } from "../auth/progresso.js";
import { DESBLOQUEAVEIS, type ItemDoCatalogo } from "../auth/cosmeticos.js";
import { nivelAntesDoGanho } from "./curvaDeNivel.js";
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

/** Teto do crédito de um torneio (constraint `xp_eventos_delta` da migração do XP de torneio). */
export const XP_MAXIMO_DO_TORNEIO = 500;

/** A referência é de um torneio? (a Home escreve de onde veio o XP) */
export const ehDeTorneio = (r: ResultadoDoXp): boolean => r.referencia.startsWith("torneio:");

/**
 * O resultado de um TORNEIO online, pelo crédito oficial. `null` quando não há o que celebrar com
 * segurança (sem crédito, crédito zero — abandono, sem participação —, sem conta, incoerente). Pode
 * subir vários níveis; sem certeza do nível anterior, mostra só o ganho e o nível de agora. Com a
 * política desligada o servidor não manda o `torneioId`, e isto nunca é chamado.
 */
export function resultadoDoTorneio(xp: XpDaPartida | null, torneioId: string | undefined): ResultadoDoXp | null {
  const p = xp?.progresso;
  const ganho = xp?.credito.xpDelta ?? 0;
  if (!xp || !p || !torneioId || !p.playerId || ganho <= 0 || ganho > XP_MAXIMO_DO_TORNEIO || !coerente(p)) return null;
  const base = { referencia: `torneio:${torneioId.toLowerCase()}`, conta: p.playerId, xpGanho: ganho, xpNoNivel: p.xpNoNivel, xpDoNivel: p.xpDoNivel, xpTotal: p.xpTotal };
  // Mesma regra da partida: só com a ordem oficial confirmada o salto de nível é atribuído a ESTE crédito.
  const antes = xp.ultimoLancamento === true ? nivelAntesDoGanho(p, ganho) : null;
  if (antes === null) return { ...base, nivelAntes: p.nivel, nivelDepois: p.nivel, xpNoNivelAntes: null, atribuicao: "conta" };
  return { ...base, nivelAntes: antes, nivelDepois: p.nivel, xpNoNivelAntes: antes === p.nivel ? p.xpNoNivel - ganho : null, atribuicao: "partida" };
}

/**
 * Teto de sanidade do crédito de UMA partida/mesa da regra 3. O motor pode pagar mais que os 150 da regra 2
 * (ex.: 1º com +650 pontos numa mesa de final), e pode subir vários níveis: nada de teto da regra antiga.
 */
export const XP_MAXIMO_DA_REGRA_3 = 2_000;

/**
 * O resultado de um crédito da REGRA 3 (partida tradicional online ou mesa de torneio online), pelo lançamento
 * oficial. `referencia` é a chave da celebração (`partida:<id>` ou `mesa:<torneio>:<fase>:<mesa>`). A subida de nível
 * só é atribuída a ESTE crédito com a ordem oficial confirmada (mesma regra do torneio v1); senão, ganho exato + nível
 * da conta agora (`atribuicao: "conta"`). `null` = nada a celebrar com segurança.
 */
export function resultadoDoCreditoV3(xp: XpDaPartida | null, referencia: string): ResultadoDoXp | null {
  const p = xp?.progresso;
  const ganho = xp?.credito.xpDelta ?? 0;
  if (!xp || !p || !referencia || !p.playerId || ganho <= 0 || ganho > XP_MAXIMO_DA_REGRA_3 || !coerente(p)) return null;
  const base = { referencia, conta: p.playerId, xpGanho: ganho, xpNoNivel: p.xpNoNivel, xpDoNivel: p.xpDoNivel, xpTotal: p.xpTotal };
  const antes = xp.ultimoLancamento === true ? nivelAntesDoGanho(p, ganho) : null;
  if (antes === null) return { ...base, nivelAntes: p.nivel, nivelDepois: p.nivel, xpNoNivelAntes: null, atribuicao: "conta" };
  return { ...base, nivelAntes: antes, nivelDepois: p.nivel, xpNoNivelAntes: antes === p.nivel ? p.xpNoNivel - ganho : null, atribuicao: "partida" };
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

/**
 * DEVOLVE a reserva de uma celebração que ninguém chegou a ver (a tela foi embora, ou a conta mudou,
 * enquanto a trava ainda estava sendo obtida; ou a pessoa saiu do pódio antes do painel). Só desfaz a
 * reserva desta referência, desta conta: o resto do registro fica como está.
 */
export function liberarCelebracao(conta: string, referencia: string): void {
  try {
    const todos = lerCelebrados();
    const l = Array.isArray(todos[conta]) ? todos[conta] : [];
    if (!l.includes(referencia)) return;
    todos[conta] = l.filter((r) => r !== referencia);
    globalThis.localStorage?.setItem(CHAVE_DOS_CELEBRADOS, JSON.stringify(todos));
  } catch { /* sem armazenamento: nada foi reservado de forma durável */ }
}

// ───────────────────────── créditos que chegaram depois ─────────────────────────
//
// O crédito pode demorar mais que a busca do Placar Final (≈15 s). A partida fica PENDENTE neste
// aparelho; a Home, na volta, relê o crédito (pelo leitor oficial, sob a sessão de AGORA — uma conta
// não lê o lançamento da outra) e celebra UMA vez. Sem crédito em 7 dias, a pendência some.

// TORNEIO: a mesma fila, noutra chave. O id entra DURANTE o torneio (quem foi eliminado vai embora antes
// do fim oficial, e o crédito só existe depois dele).

const VALIDADE_DA_PENDENCIA_MS = 7 * 24 * 60 * 60_000;
const MAXIMO_DE_PENDENTES = 10;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Pendente { matchId: string; em: number }

/** Uma fila de créditos esperados neste aparelho (os mais recentes; vencem em 7 dias). */
export interface FilaDePendentes {
  lembrar(id: string, agora?: number): void;
  listar(agora?: number): string[];
  esquecer(id: string, agora?: number): void;
}

function filaDePendentes(chave: string): FilaDePendentes {
  const ler = (agora: number): Pendente[] => {
    try {
      const v = JSON.parse(globalThis.localStorage?.getItem(chave) ?? "[]") as unknown;
      if (!Array.isArray(v)) return [];
      return v.filter((x): x is Pendente => !!x && typeof x.matchId === "string" && UUID.test(x.matchId)
        && Number.isSafeInteger(x.em) && agora - x.em < VALIDADE_DA_PENDENCIA_MS && x.em <= agora + 60_000);
    } catch { return []; }
  };
  const gravar = (l: Pendente[]): void => {
    try { globalThis.localStorage?.setItem(chave, JSON.stringify(l.slice(-MAXIMO_DE_PENDENTES))); } catch { /* idem */ }
  };
  return {
    lembrar(id, agora = Date.now()) {
      if (!UUID.test(id)) return;
      const matchId = id.toLowerCase();
      gravar([...ler(agora).filter((p) => p.matchId !== matchId), { matchId, em: agora }]);
    },
    listar: (agora = Date.now()) => ler(agora).map((p) => p.matchId),
    esquecer(id, agora = Date.now()) {
      const antes = ler(agora);
      const depois = antes.filter((p) => p.matchId !== id.toLowerCase());
      if (depois.length !== antes.length) gravar(depois); // sem o que tirar, não escreve nada
    },
  };
}

/** As partidas online cujo Placar Final terminou a busca sem crédito. */
export const partidasPendentes = filaDePendentes("king:xp:pendentes");
/** Os torneios online jogados neste aparelho cujo crédito ainda não foi visto. */
export const torneiosPendentes = filaDePendentes("king:xp:torneios-pendentes");

/** O Placar Final terminou a busca sem crédito: a partida fica pendente para a Home. */
export const lembrarPendente = partidasPendentes.lembrar;
export const pendentes = partidasPendentes.listar;
export const esquecerPendente = partidasPendentes.esquecer;
