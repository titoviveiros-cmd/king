// O XP LOCAL DAS MODALIDADES INDIVIDUAIS (regra 3, 07/12/2026) — "Progresso neste aparelho".
//
// As partidas contra bots (tradicional individual e mini-torneios 16/32) não têm servidor: não podem render
// XP da CONTA. Elas rendem XP LOCAL, pela MESMA fórmula (`calcularXp(…, CONFIG_XP_ATIVA)` — nada é duplicado),
// somado só neste aparelho e para esta conta/aparelho (mesmo padrão de `donoDosSaves`).
//
//   • o XP local NUNCA vai para a conta, nem para ranking online, e NÃO desbloqueia itens da conta (os itens
//     continuam pelo nível da conta, lido do banco). Aqui não existe caminho de rede nenhum;
//   • só rende com 10 mãos concluídas; 1–9 mãos = 0 e nada é gravado; "Encerrar" antes do fim = 0;
//   • IDEMPOTENTE: cada partida/mesa tem um id estável (o do save) e credita no máximo uma vez, mesmo com
//     recarga, reabertura do app, reenvio ou duas telas pedindo ao mesmo tempo;
//   • versionado e validado na leitura: dado corrompido é ignorado com segurança (nada quebra, nada vaza),
//     e um registro de versão MAIS NOVA nunca é sobrescrito (só deixa de ser usado);
//   • o nível local sai da mesma curva da conta (`progressoPelaCurva`), mas é outra conta: o nome na tela é
//     sempre "neste aparelho".
import {
  CONFIG_XP_ATIVA, calcularXp, ehModalidade, fasesDaModalidade, POSICOES,
  type Fase, type Modalidade, type Posicao,
} from "@king/engine";
import { progressoPelaCurva, type ProgressoPelaCurva } from "./curvaDeNivel.js";
import { armazenamentoDoDono, type Armazenamento } from "./donoDosSaves.js";

export const CHAVE_DO_XP_LOCAL = "king:xplocal";
export const VERSAO_DO_XP_LOCAL = 1;
/** Quantos lançamentos detalhados guardar (os mais recentes) e quantos ids lembrar para a idempotência. */
export const LANCAMENTOS_GUARDADOS = 50;
export const IDS_LEMBRADOS = 2_000;
const XP_MAXIMO_LOCAL = 1_000_000_000;

/** Só as modalidades SEM servidor rendem XP local. */
const MODALIDADES_LOCAIS: readonly Modalidade[] = ["tradicional_individual", "torneio_individual_16", "torneio_individual_32"];
export const ehModalidadeLocal = (m: unknown): m is Modalidade => ehModalidade(m) && MODALIDADES_LOCAIS.includes(m);

export interface LancamentoLocal {
  id: string;
  modalidade: Modalidade;
  fase: Fase;
  posicao: Posicao;
  pontos: number;
  base: number;
  bonusClassificacao: number;
  bonusDesempenho: number;
  bonusFase: number;
  total: number;
  /** XP local total ANTES deste lançamento (para refazer "de onde partiu" sem recalcular a história). */
  xpAntes: number;
  /** A sequência de recompensa já foi mostrada? (nunca repete depois de recarga). */
  visto: boolean;
  em: number;
}

interface Gravado { v: typeof VERSAO_DO_XP_LOCAL; xpTotal: number; partidas: number; ids: string[]; lancamentos: LancamentoLocal[] }

const inteiro = (v: unknown, min = 0, max = XP_MAXIMO_LOCAL): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max;

function lancamentoValido(x: unknown): x is LancamentoLocal {
  if (!x || typeof x !== "object") return false;
  const l = x as Record<string, unknown>;
  if (typeof l.id !== "string" || l.id.length === 0 || l.id.length > 160) return false;
  if (!ehModalidadeLocal(l.modalidade)) return false;
  if (!(fasesDaModalidade(l.modalidade) as readonly unknown[]).includes(l.fase)) return false;
  if (!(POSICOES as readonly unknown[]).includes(l.posicao)) return false;
  if (!inteiro(l.pontos, -100_000, 100_000)) return false;
  if (![l.base, l.total, l.xpAntes].every((n) => inteiro(n))) return false;
  if (![l.bonusClassificacao, l.bonusDesempenho, l.bonusFase].every((n) => inteiro(n, -XP_MAXIMO_LOCAL))) return false;
  if ((l.base as number) + (l.bonusClassificacao as number) + (l.bonusDesempenho as number) + (l.bonusFase as number) !== l.total) return false;
  return typeof l.visto === "boolean" && inteiro(l.em, 0, 8.64e15);
}

type Leitura =
  | { estado: "ok"; dados: Gravado }
  | { estado: "vazio" }
  | { estado: "corrompido" }
  /** Gravado por uma versão mais nova: não se usa e NUNCA se sobrescreve. */
  | { estado: "futuro" };

function ler(arm: Pick<Armazenamento, "getItem">): Leitura {
  let bruto: string | null;
  try { bruto = arm.getItem(CHAVE_DO_XP_LOCAL); } catch { return { estado: "corrompido" }; }
  if (bruto === null || bruto === "") return { estado: "vazio" };
  try {
    const o = JSON.parse(bruto) as Record<string, unknown> | null;
    if (!o || typeof o !== "object" || Array.isArray(o)) return { estado: "corrompido" };
    if (typeof o.v === "number" && o.v > VERSAO_DO_XP_LOCAL) return { estado: "futuro" };
    if (o.v !== VERSAO_DO_XP_LOCAL) return { estado: "corrompido" };
    if (!inteiro(o.xpTotal) || !inteiro(o.partidas)) return { estado: "corrompido" };
    if (!Array.isArray(o.ids) || o.ids.length > IDS_LEMBRADOS || !o.ids.every((i) => typeof i === "string" && i.length > 0 && i.length <= 160)) return { estado: "corrompido" };
    if (!Array.isArray(o.lancamentos) || o.lancamentos.length > LANCAMENTOS_GUARDADOS || !o.lancamentos.every(lancamentoValido)) return { estado: "corrompido" };
    return { estado: "ok", dados: { v: VERSAO_DO_XP_LOCAL, xpTotal: o.xpTotal, partidas: o.partidas, ids: o.ids as string[], lancamentos: o.lancamentos as LancamentoLocal[] } };
  } catch {
    return { estado: "corrompido" };
  }
}

const VAZIO: Gravado = { v: VERSAO_DO_XP_LOCAL, xpTotal: 0, partidas: 0, ids: [], lancamentos: [] };

export interface EntradaLocal {
  /** Id ESTÁVEL do save (partida ou mesa): é a chave da idempotência. */
  id: string;
  modalidade: Modalidade;
  fase: Fase;
  posicao: number;
  pontos: number;
  maosConcluidas: number;
}

export type ResultadoDoRegistro =
  | { tipo: "creditado" | "ja-creditado"; lancamento: LancamentoLocal | null; antes: ProgressoPelaCurva; depois: ProgressoPelaCurva }
  /** Menos de 10 mãos (ou entrada inválida): 0 XP e NADA é gravado. */
  | { tipo: "nao-elegivel" }
  /** Sem armazenamento, registro de versão futura ou gravação que falhou: nada foi creditado, nada é celebrado. */
  | { tipo: "indisponivel" };

/**
 * Credita UMA vez. Idempotente pelo `id`. `arm` = o armazenamento DO DONO (conta ou aparelho), capturado por quem
 * jogou; `null` (conta ainda desconhecida) = indisponível.
 */
export function registrarXpLocal(e: EntradaLocal, arm: Armazenamento | null = armazenamentoDoDono(), agora: number = Date.now()): ResultadoDoRegistro {
  try {
    if (!e || typeof e.id !== "string" || e.id.length === 0 || e.id.length > 160) return { tipo: "nao-elegivel" };
    if (!ehModalidadeLocal(e.modalidade)) return { tipo: "nao-elegivel" };
    if (!(POSICOES as readonly unknown[]).includes(e.posicao) || !(fasesDaModalidade(e.modalidade) as readonly unknown[]).includes(e.fase)) return { tipo: "nao-elegivel" };
    const c = calcularXp({ modalidade: e.modalidade, maosConcluidas: e.maosConcluidas, posicao: e.posicao as Posicao, pontos: e.pontos, fase: e.fase }, CONFIG_XP_ATIVA);
    if (!c.elegivel || c.total <= 0) return { tipo: "nao-elegivel" };
    if (!arm) return { tipo: "indisponivel" };

    const lido = ler(arm);
    if (lido.estado === "futuro") return { tipo: "indisponivel" };
    const dados = lido.estado === "ok" ? lido.dados : VAZIO; // corrompido: ignorado (e reescrito limpo)

    if (dados.ids.includes(e.id)) {
      const l = dados.lancamentos.find((x) => x.id === e.id) ?? null;
      const antes = progressoPelaCurva(l ? l.xpAntes : dados.xpTotal);
      return { tipo: "ja-creditado", lancamento: l, antes, depois: progressoPelaCurva(l ? l.xpAntes + l.total : dados.xpTotal) };
    }

    const lancamento: LancamentoLocal = {
      id: e.id, modalidade: e.modalidade, fase: e.fase, posicao: e.posicao as Posicao, pontos: Math.round(e.pontos),
      base: c.base, bonusClassificacao: c.bonusClassificacao, bonusDesempenho: c.bonusDesempenho, bonusFase: c.bonusFase,
      total: c.total, xpAntes: dados.xpTotal, visto: false, em: agora,
    };
    const novo: Gravado = {
      v: VERSAO_DO_XP_LOCAL,
      xpTotal: Math.min(XP_MAXIMO_LOCAL, dados.xpTotal + c.total),
      partidas: dados.partidas + 1,
      ids: [...dados.ids, e.id].slice(-IDS_LEMBRADOS),
      lancamentos: [...dados.lancamentos, lancamento].slice(-LANCAMENTOS_GUARDADOS),
    };
    arm.setItem(CHAVE_DO_XP_LOCAL, JSON.stringify(novo));
    // Confere o que ficou: se a gravação não pegou, nada foi creditado (e nada é celebrado).
    const conferido = ler(arm);
    if (conferido.estado !== "ok" || !conferido.dados.ids.includes(e.id)) return { tipo: "indisponivel" };
    return { tipo: "creditado", lancamento, antes: progressoPelaCurva(dados.xpTotal), depois: progressoPelaCurva(novo.xpTotal) };
  } catch {
    return { tipo: "indisponivel" };
  }
}

/** A sequência de recompensa deste lançamento já foi mostrada? Marca no instante em que aparece. */
export function marcarXpLocalVisto(id: string, arm: Armazenamento | null = armazenamentoDoDono()): void {
  try {
    if (!arm) return;
    const lido = ler(arm);
    if (lido.estado !== "ok") return;
    const alvo = lido.dados.lancamentos.find((l) => l.id === id);
    if (!alvo || alvo.visto) return;
    arm.setItem(CHAVE_DO_XP_LOCAL, JSON.stringify({ ...lido.dados, lancamentos: lido.dados.lancamentos.map((l) => (l.id === id ? { ...l, visto: true } : l)) }));
  } catch { /* sem armazenamento: a sequência pode voltar uma vez, e só */ }
}

export interface ResumoLocal {
  progresso: ProgressoPelaCurva;
  partidas: number;
}

/** O que a vitrine mostra em "Neste aparelho". `null` = indisponível (sem armazenamento / versão futura). */
export function lerResumoLocal(arm: Pick<Armazenamento, "getItem"> | null = armazenamentoDoDono()): ResumoLocal | null {
  if (!arm) return null;
  const lido = ler(arm);
  if (lido.estado === "futuro") return null;
  const d = lido.estado === "ok" ? lido.dados : VAZIO;
  return { progresso: progressoPelaCurva(d.xpTotal), partidas: d.partidas };
}

/**
 * SÓ LEITURA, para o ranking LOCAL (`rankingLocal.ts`, F3 08/12/2026): o resumo e os lançamentos detalhados guardados
 * (os mais recentes, até `LANCAMENTOS_GUARDADOS`), já validados. `null` = indisponível (sem armazenamento / versão futura).
 */
export function lerLancamentosLocais(
  arm: Pick<Armazenamento, "getItem"> | null = armazenamentoDoDono(),
): { xpTotal: number; partidas: number; lancamentos: readonly LancamentoLocal[] } | null {
  if (!arm) return null;
  const lido = ler(arm);
  if (lido.estado === "futuro") return null;
  const d = lido.estado === "ok" ? lido.dados : VAZIO;
  return { xpTotal: d.xpTotal, partidas: d.partidas, lancamentos: d.lancamentos };
}
