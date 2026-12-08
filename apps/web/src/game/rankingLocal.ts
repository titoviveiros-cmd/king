// O RANKING NESTE APARELHO (F3, 08/12/2026) — os melhores resultados das partidas individuais e dos mini-torneios
// offline, SÓ com o que este aparelho registrou. Nenhum jogador e nenhuma posição inventados: é a lista dos SEUS
// resultados (por modalidade e por período: semanal, mensal, histórico), nunca uma disputa com outras pessoas.
//
// De onde vem: o XP LOCAL (`xpLocal.ts`), que guarda o total, a contagem e só os 50 lançamentos mais recentes. Para
// os recordes não se perderem depois do 50º, este módulo ABSORVE cada lançamento novo (idempotente pelo id) num
// registro próprio (`king:rankinglocal`, por conta/aparelho, como o XP local): até 500 resultados detalhados e o
// acumulado por modalidade de tudo o que já foi absorvido. Absorve ao abrir o Ranking e ao mostrar a recompensa local.
//
// O que NUNCA faz: rede, conta, ranking online, itens. O XP local não vai para lugar nenhum além deste aparelho.
// Dado corrompido é ignorado com segurança; registro de versão MAIS NOVA nunca é sobrescrito.
import { POSICOES, fasesDaModalidade, type Fase, type Modalidade, type Posicao } from "@king/engine";
import { armazenamentoDoDono, type Armazenamento } from "./donoDosSaves.js";
import { ehModalidadeLocal, lerLancamentosLocais, type LancamentoLocal } from "./xpLocal.js";

export const CHAVE_DO_RANKING_LOCAL = "king:rankinglocal";
export const VERSAO_DO_RANKING_LOCAL = 1;
/** Quantos resultados detalhados guardar (os mais recentes) e quantos ids lembrar para a idempotência. */
export const RESULTADOS_GUARDADOS = 500;
export const IDS_ABSORVIDOS = 2_000;
/** Quantos "melhores resultados" a tela mostra por período. */
export const MELHORES_NA_TELA = 5;

/** As modalidades sem servidor, na ordem da tela. */
export const MODALIDADES_DO_APARELHO: readonly Modalidade[] = ["tradicional_individual", "torneio_individual_16", "torneio_individual_32"];

export type PeriodoLocal = "semanal" | "mensal" | "historico";

export interface ResultadoLocal {
  id: string;
  modalidade: Modalidade;
  fase: Fase;
  posicao: Posicao;
  pontos: number;
  xp: number;
  /** Quando foi registrado (ms). */
  em: number;
}

export interface RecordeLocal {
  modalidade: Modalidade;
  partidas: number;
  xp: number;
  melhorXp: number;
  melhorPosicao: Posicao;
  melhorPontos: number;
}

interface Gravado {
  v: typeof VERSAO_DO_RANKING_LOCAL;
  ids: string[];
  resultados: ResultadoLocal[];
  acumulado: RecordeLocal[];
  /** Algum resultado detalhado já saiu da lista (passou de 500)? */
  cortou: boolean;
}

const VAZIO: Gravado = { v: VERSAO_DO_RANKING_LOCAL, ids: [], resultados: [], acumulado: [], cortou: false };
const XP_MAXIMO = 1_000_000_000;
const inteiro = (v: unknown, min = 0, max = XP_MAXIMO): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max;
const idValido = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 160;
const posicaoValida = (v: unknown): v is Posicao => (POSICOES as readonly unknown[]).includes(v);

function resultadoValido(x: unknown): x is ResultadoLocal {
  if (!x || typeof x !== "object") return false;
  const r = x as Record<string, unknown>;
  return idValido(r.id) && ehModalidadeLocal(r.modalidade) && (fasesDaModalidade(r.modalidade) as readonly unknown[]).includes(r.fase)
    && posicaoValida(r.posicao) && inteiro(r.pontos, -100_000, 100_000) && inteiro(r.xp, 1) && inteiro(r.em, 0, 8.64e15);
}
function recordeValido(x: unknown): x is RecordeLocal {
  if (!x || typeof x !== "object") return false;
  const r = x as Record<string, unknown>;
  return ehModalidadeLocal(r.modalidade) && inteiro(r.partidas, 1) && inteiro(r.xp, 1) && inteiro(r.melhorXp, 1)
    && (r.melhorXp as number) <= (r.xp as number) && posicaoValida(r.melhorPosicao) && inteiro(r.melhorPontos, -100_000, 100_000);
}

type Leitura = { estado: "ok"; dados: Gravado } | { estado: "vazio" } | { estado: "corrompido" } | { estado: "futuro" };

function ler(arm: Pick<Armazenamento, "getItem">): Leitura {
  let bruto: string | null;
  try { bruto = arm.getItem(CHAVE_DO_RANKING_LOCAL); } catch { return { estado: "corrompido" }; }
  if (bruto === null || bruto === "") return { estado: "vazio" };
  try {
    const o = JSON.parse(bruto) as Record<string, unknown> | null;
    if (!o || typeof o !== "object" || Array.isArray(o)) return { estado: "corrompido" };
    if (typeof o.v === "number" && o.v > VERSAO_DO_RANKING_LOCAL) return { estado: "futuro" };
    if (o.v !== VERSAO_DO_RANKING_LOCAL || typeof o.cortou !== "boolean") return { estado: "corrompido" };
    if (!Array.isArray(o.ids) || o.ids.length > IDS_ABSORVIDOS || !o.ids.every(idValido)) return { estado: "corrompido" };
    if (!Array.isArray(o.resultados) || o.resultados.length > RESULTADOS_GUARDADOS || !o.resultados.every(resultadoValido)) return { estado: "corrompido" };
    if (!Array.isArray(o.acumulado) || !o.acumulado.every(recordeValido)
      || new Set(o.acumulado.map((r: RecordeLocal) => r.modalidade)).size !== o.acumulado.length) return { estado: "corrompido" };
    return { estado: "ok", dados: { v: VERSAO_DO_RANKING_LOCAL, ids: o.ids as string[], resultados: o.resultados as ResultadoLocal[], acumulado: o.acumulado as RecordeLocal[], cortou: o.cortou } };
  } catch {
    return { estado: "corrompido" };
  }
}

const melhorPosicao = (a: Posicao, b: Posicao): Posicao => (a <= b ? a : b);

function somar(acumulado: RecordeLocal[], l: LancamentoLocal): RecordeLocal[] {
  const atual = acumulado.find((r) => r.modalidade === l.modalidade);
  const novo: RecordeLocal = atual
    ? { modalidade: l.modalidade, partidas: atual.partidas + 1, xp: Math.min(XP_MAXIMO, atual.xp + l.total), melhorXp: Math.max(atual.melhorXp, l.total),
        melhorPosicao: melhorPosicao(atual.melhorPosicao, l.posicao), melhorPontos: Math.max(atual.melhorPontos, l.pontos) }
    : { modalidade: l.modalidade, partidas: 1, xp: l.total, melhorXp: l.total, melhorPosicao: l.posicao, melhorPontos: l.pontos };
  return [...acumulado.filter((r) => r !== atual), novo];
}

/**
 * ABSORVE os lançamentos do XP local que ainda não estão no registro do ranking. Idempotente (pelo id). Devolve o
 * registro resultante — mesmo que a gravação falhe, para a tela mostrar o que existe — ou `null` se indisponível.
 */
export function absorverNoRankingLocal(arm: Armazenamento | null = armazenamentoDoDono()): Gravado | null {
  try {
    if (!arm) return null;
    const lido = ler(arm);
    if (lido.estado === "futuro") return null;
    const local = lerLancamentosLocais(arm);
    if (!local) return null;
    let dados: Gravado = lido.estado === "ok" ? lido.dados : VAZIO;
    const conhecidos = new Set(dados.ids);
    const novos = local.lancamentos.filter((l) => l.total > 0 && !conhecidos.has(l.id)).sort((a, b) => a.em - b.em);
    if (novos.length === 0) return dados;
    for (const l of novos) {
      const r: ResultadoLocal = { id: l.id, modalidade: l.modalidade, fase: l.fase, posicao: l.posicao, pontos: l.pontos, xp: l.total, em: l.em };
      const resultados = [...dados.resultados, r];
      dados = {
        v: VERSAO_DO_RANKING_LOCAL,
        ids: [...dados.ids, l.id].slice(-IDS_ABSORVIDOS),
        resultados: resultados.slice(-RESULTADOS_GUARDADOS),
        acumulado: somar(dados.acumulado, l),
        cortou: dados.cortou || resultados.length > RESULTADOS_GUARDADOS,
      };
    }
    try { arm.setItem(CHAVE_DO_RANKING_LOCAL, JSON.stringify(dados)); } catch { /* sem gravar: a tela mostra o que há */ }
    return dados;
  } catch {
    return null;
  }
}

/** As bordas do período no relógio de São Paulo (UTC−3 o ano todo desde 2019), em ms. Histórico: `null`. */
export function janelaLocal(periodo: PeriodoLocal, agora: number): { inicio: number | null; fim: number | null } {
  if (periodo === "historico") return { inicio: null, fim: null };
  const sp = new Date(agora - 3 * 3_600_000);
  const [y, m, d] = [sp.getUTCFullYear(), sp.getUTCMonth(), sp.getUTCDate()];
  if (periodo === "mensal") return { inicio: Date.UTC(y, m, 1, 3), fim: Date.UTC(y, m + 1, 1, 3) };
  const segunda = Date.UTC(y, m, d - ((sp.getUTCDay() + 6) % 7), 3);
  return { inicio: segunda, fim: segunda + 7 * 86_400_000 };
}

export interface RankingLocal {
  periodo: PeriodoLocal;
  inicio: number | null;
  fim: number | null;
  /** XP neste aparelho no período (no histórico, o total do aparelho). */
  xp: number;
  /** Partidas/mesas com XP no período (no histórico, todas as do aparelho). */
  partidas: number;
  /** Por modalidade, na ordem fixa; só as que têm resultado no período. */
  modalidades: RecordeLocal[];
  /** Os melhores resultados do período (maior XP; empate: o mais antigo primeiro). */
  melhores: ResultadoLocal[];
  /** `false` = há partidas deste aparelho sem detalhe guardado que podem cair neste período (a tela avisa). */
  completo: boolean;
}

export type LeituraDoRankingLocal = { estado: "ok"; ranking: RankingLocal } | { estado: "indisponivel" };

function agrupar(resultados: readonly ResultadoLocal[]): RecordeLocal[] {
  let acc: RecordeLocal[] = [];
  for (const r of resultados) {
    acc = somar(acc, { id: r.id, modalidade: r.modalidade, fase: r.fase, posicao: r.posicao, pontos: r.pontos, total: r.xp } as LancamentoLocal);
  }
  return acc;
}
const naOrdem = (rs: RecordeLocal[]) => MODALIDADES_DO_APARELHO.flatMap((m) => rs.filter((r) => r.modalidade === m));

/** O ranking deste aparelho para o período. Só leitura do que foi registrado aqui (e a absorção idempotente). */
export function lerRankingLocal(periodo: PeriodoLocal, arm: Armazenamento | null = armazenamentoDoDono(), agora: number = Date.now()): LeituraDoRankingLocal {
  const local = arm ? lerLancamentosLocais(arm) : null;
  const dados = absorverNoRankingLocal(arm);
  if (!local || !dados) return { estado: "indisponivel" };
  const { inicio, fim } = janelaLocal(periodo, agora);
  const semDetalhe = Math.max(0, local.partidas - dados.acumulado.reduce((s, r) => s + r.partidas, 0));
  const maisAntigo = dados.resultados.length ? Math.min(...dados.resultados.map((r) => r.em)) : Infinity;
  const noPeriodo = inicio === null ? dados.resultados : dados.resultados.filter((r) => r.em >= inicio && r.em < (fim as number));
  const melhores = [...noPeriodo].sort((a, b) => b.xp - a.xp || a.em - b.em).slice(0, MELHORES_NA_TELA);
  if (periodo === "historico") {
    return { estado: "ok", ranking: {
      periodo, inicio, fim, xp: local.xpTotal, partidas: local.partidas, modalidades: naOrdem(dados.acumulado), melhores,
      completo: semDetalhe === 0 && !dados.cortou,
    } };
  }
  return { estado: "ok", ranking: {
    periodo, inicio, fim, xp: noPeriodo.reduce((s, r) => s + r.xp, 0), partidas: noPeriodo.length, modalidades: naOrdem(agrupar(noPeriodo)), melhores,
    completo: (semDetalhe === 0 && !dados.cortou) || maisAntigo < (inicio as number),
  } };
}
