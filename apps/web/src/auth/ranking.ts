// RANKINGS DE XP (07/12/2026) — o que o cliente LÊ do banco. Nenhuma decisão, nenhuma escrita.
//
// A fonte é a RPC `public.ranking_xp(periodo, limite)` (supabase/migrations/20261207130000_rankings.sql):
// o banco soma o LEDGER de XP (lançado só pelo servidor do jogo) no período de São Paulo, ordena,
// desempata e devolve o topo e o bloco de quem pergunta — sem nenhum identificador de conta. Aqui só se
// confere a FORMA da resposta: qualquer coisa estranha vira "indisponível", nunca um número inventado.
//
// FALHA NUNCA ATRAPALHA: sem sessão → "sem-conta"; banco fora, sem a migração ou resposta estranha →
// "indisponivel". O resto do jogo é o de sempre.
//
// v2 (08/12/2026, supabase/migrations/20261208130000_rankings_v2.sql): a tela pede `ranking_xp_v2`, que devolve a
// MESMA resposta da v1 + `eu.evolucao` (posição antes do seu último crédito do período × agora, refeita do ledger)
// e `eu.recordes` (recordes por modalidade da própria conta). Sem a v2 no banco (função ausente), cai na v1 e a tela
// mostra "—" na evolução e nada de recordes. `evolucao_do_lancamento` dá a posição antes/depois de UM crédito da
// própria conta — é o que a tela de recompensa mostra. Tudo só leitura.
import { clienteCompartilhado } from "./clienteSupabase.js";
import { identidadeConfigurada } from "./identidade.js";
import { chaveDaSessao } from "./progresso.js";
import { marcadorDeSessao } from "./sessaoNativa.js";
import { AVATARES, type Avatar } from "../ui/avatares.js";
import { ehModalidade, type Modalidade } from "@king/engine";

export type PeriodoDoRanking = "semanal" | "mensal" | "historico";
export const PERIODOS: readonly PeriodoDoRanking[] = ["semanal", "mensal", "historico"];
/** Quantas linhas a tela pede. O banco aceita até 100. */
export const LIMITE_DO_RANKING = 50;

export interface LinhaDoRanking {
  posicao: number;
  /** O nome público da conta; `null` = a conta não definiu um (a tela mostra "Jogador"). */
  nome: string | null;
  /** Só avatar do catálogo e já liberado pelo nível (o banco confere); `null` = sem avatar. */
  avatar: Avatar | null;
  nivel: number;
  /** XP do período (no histórico, o total). */
  xp: number;
}

/**
 * A EVOLUÇÃO REAL da própria posição (v2): `antes` = a posição no ranking refeito do ledger IMEDIATAMENTE antes do seu
 * último crédito deste período; `agora` = a posição atual. `subiu` = antes − agora (negativo = caiu, porque outros
 * pontuaram depois). `antes`/`subiu` nulos = você entrou no ranking com esse crédito (sem base para comparar).
 */
export interface EvolucaoNoRanking { antes: number | null; agora: number; subiu: number | null }

/** Recorde da própria conta numa modalidade (v2), só de créditos do servidor com composição (regra 3). */
export interface RecordeDaModalidade {
  modalidade: Modalidade;
  /** Partidas/mesas creditadas no período. */
  lancamentos: number;
  /** O maior XP creditado num lançamento. */
  melhorXp: number;
  /** A soma do XP creditado no período, nesta modalidade. */
  xp: number;
  /** A melhor colocação numa mesa (1 a 4). */
  melhorPosicao: number;
}

export interface MeuBloco extends Omit<LinhaDoRanking, "posicao"> {
  /** `null` = sem XP neste período (fora do ranking). */
  posicao: number | null;
  /** XP para passar quem está logo acima; `null` no 1º lugar ou fora do ranking. */
  faltam: number | null;
  noTopo: boolean;
  /** v2: `null` = sem base (sem posição ou sem crédito no ledger); AUSENTE = o banco só tem a v1. */
  evolucao?: EvolucaoNoRanking | null;
  /** v2: recordes por modalidade da conta no período; AUSENTE = o banco só tem a v1. */
  recordes?: RecordeDaModalidade[];
}

export interface Ranking {
  periodo: PeriodoDoRanking;
  /** Bordas do período (ISO 8601); `null` no histórico. */
  inicio: string | null;
  fim: string | null;
  /** Quantas contas estão classificadas no período. */
  total: number;
  topo: LinhaDoRanking[];
  /** `null` = o banco não reconheceu a conta (sem perfil, ou excluída). */
  eu: MeuBloco | null;
}

export type LeituraDoRanking =
  | { estado: "ok"; ranking: Ranking }
  | { estado: "sem-conta" }
  | { estado: "indisponivel" };

const inteiro = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n);
const ehData = (s: unknown): s is string => typeof s === "string" && Number.isFinite(Date.parse(s));
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

function nomeValido(n: unknown): string | null | undefined {
  if (n === null) return null;
  // Contado como o banco conta (`char_length`, por caractere): "👑" vale 1. Por unidade UTF-16, um nome legítimo
  // de 14 caracteres com emoji passava de 14 e derrubava o ranking INTEIRO para "indisponível" (08/12/2026).
  if (typeof n !== "string") return undefined;
  const tamanho = [...n].length;
  if (tamanho < 1 || tamanho > 14) return undefined;
  return n;
}
function avatarValido(a: unknown): Avatar | null {
  return typeof a === "string" && (AVATARES as readonly string[]).includes(a) ? (a as Avatar) : null;
}

function linha(l: unknown): LinhaDoRanking | null {
  if (!l || typeof l !== "object") return null;
  const o = l as Record<string, unknown>;
  const nome = nomeValido(o.nome);
  if (!inteiro(o.posicao) || o.posicao < 1 || nome === undefined || !inteiro(o.nivel) || o.nivel < 1 || !inteiro(o.xp) || o.xp < 1) return null;
  return { posicao: o.posicao, nome, avatar: avatarValido(o.avatar), nivel: o.nivel, xp: o.xp };
}

function evolucao(e: unknown, posicao: number | null): EvolucaoNoRanking | null | undefined {
  if (e === null) return null;
  if (!e || typeof e !== "object" || posicao === null) return undefined;
  const o = e as Record<string, unknown>;
  if (!inteiro(o.agora) || o.agora !== posicao) return undefined;
  if (o.antes === null) return o.subiu === null ? { antes: null, agora: o.agora, subiu: null } : undefined;
  if (!inteiro(o.antes) || o.antes < 1 || !inteiro(o.subiu) || o.subiu !== o.antes - o.agora) return undefined;
  return { antes: o.antes, agora: o.agora, subiu: o.subiu };
}

function recordes(r: unknown): RecordeDaModalidade[] | undefined {
  if (!Array.isArray(r) || r.length > 12) return undefined;
  const saida: RecordeDaModalidade[] = [];
  for (const x of r) {
    if (!x || typeof x !== "object") return undefined;
    const o = x as Record<string, unknown>;
    if (!ehModalidade(o.modalidade) || saida.some((s) => s.modalidade === o.modalidade)) return undefined;
    if (!inteiro(o.lancamentos) || o.lancamentos < 1 || !inteiro(o.melhor_xp) || o.melhor_xp < 0 || !inteiro(o.xp)
      || o.xp < o.melhor_xp || !inteiro(o.melhor_posicao) || o.melhor_posicao < 1 || o.melhor_posicao > 4) return undefined;
    saida.push({ modalidade: o.modalidade, lancamentos: o.lancamentos, melhorXp: o.melhor_xp, xp: o.xp, melhorPosicao: o.melhor_posicao });
  }
  return saida;
}

function bloco(b: unknown): MeuBloco | null | undefined {
  if (b === null) return null;
  if (!b || typeof b !== "object") return undefined;
  const o = b as Record<string, unknown>;
  const nome = nomeValido(o.nome);
  const posicao = o.posicao === null ? null : inteiro(o.posicao) && o.posicao >= 1 ? o.posicao : undefined;
  const faltam = o.faltam === null ? null : inteiro(o.faltam) && o.faltam >= 1 ? o.faltam : undefined;
  if (posicao === undefined || faltam === undefined || nome === undefined || !inteiro(o.nivel) || o.nivel < 1
    || !inteiro(o.xp) || o.xp < 0 || typeof o.no_topo !== "boolean") return undefined;
  const eu: MeuBloco = { posicao, nome, avatar: avatarValido(o.avatar), nivel: o.nivel, xp: o.xp, faltam, noTopo: o.no_topo };
  if ("evolucao" in o) {
    const e = evolucao(o.evolucao, posicao);
    if (e === undefined) return undefined;
    eu.evolucao = e;
  }
  if ("recordes" in o) {
    const r = recordes(o.recordes);
    if (r === undefined) return undefined;
    eu.recordes = r;
  }
  return eu;
}

/**
 * Confere a resposta da RPC. Devolve `null` para qualquer forma inesperada — e TAMBÉM se aparecer um UUID
 * em qualquer lugar dela: o banco nunca devolve identificador de conta, e um que aparecesse seria defeito.
 */
export function lerResposta(dado: unknown, periodo: PeriodoDoRanking): Ranking | null {
  if (!dado || typeof dado !== "object" || Array.isArray(dado)) return null;
  try { if (UUID.test(JSON.stringify(dado))) return null; } catch { return null; }
  const o = dado as Record<string, unknown>;
  if (o.periodo !== periodo || !Array.isArray(o.topo) || !inteiro(o.total) || o.total < 0) return null;
  const historico = periodo === "historico";
  if (historico ? o.inicio !== null || o.fim !== null : !ehData(o.inicio) || !ehData(o.fim)) return null;
  const topo = o.topo.map(linha);
  if (topo.some((l) => l === null)) return null;
  const linhas = topo as LinhaDoRanking[];
  if (linhas.some((l, i) => l.posicao !== i + 1) || linhas.length > o.total) return null;
  const eu = bloco(o.eu);
  if (eu === undefined) return null;
  return { periodo, inicio: historico ? null : (o.inicio as string), fim: historico ? null : (o.fim as string), total: o.total, topo: linhas, eu };
}

type Resposta<T> = Promise<{ data: T | null; error: unknown }>;
export interface PortaDoRanking {
  /** A v1 (`ranking_xp`). */
  ranking(periodo: PeriodoDoRanking, limite: number): Resposta<unknown>;
  /** A v2 (`ranking_xp_v2`); sem ela (porta antiga), só a v1. */
  rankingV2?(periodo: PeriodoDoRanking, limite: number): Resposta<unknown>;
}

/** A função não existe no banco (a migração v2 ainda não foi aplicada): o PostgREST diz PGRST202; o Postgres, 42883. */
const funcaoAusente = (erro: unknown): boolean => {
  const c = erro && typeof erro === "object" ? (erro as { code?: unknown }).code : undefined;
  return c === "PGRST202" || c === "42883";
};

export function criarLeitorDeRanking(porta: () => Promise<PortaDoRanking | null>, temSessao: () => boolean = () => true) {
  return {
    async ler(periodo: PeriodoDoRanking): Promise<LeituraDoRanking> {
      if (!PERIODOS.includes(periodo)) return { estado: "indisponivel" };
      if (!temSessao()) return { estado: "sem-conta" };
      try {
        const p = await porta();
        if (!p) return { estado: "sem-conta" };
        let resposta = p.rankingV2 ? await p.rankingV2(periodo, LIMITE_DO_RANKING) : null;
        // Só a AUSÊNCIA da v2 cai na v1; qualquer outro erro é "indisponível" (sem pedido dobrado).
        if (!resposta || (resposta.error && funcaoAusente(resposta.error))) resposta = await p.ranking(periodo, LIMITE_DO_RANKING);
        const { data, error } = resposta;
        if (error) return { estado: "indisponivel" };
        const ranking = lerResposta(data, periodo);
        return ranking ? { estado: "ok", ranking } : { estado: "indisponivel" };
      } catch {
        return { estado: "indisponivel" };
      }
    },
  };
}

export type LeitorDeRanking = ReturnType<typeof criarLeitorDeRanking>;

function sessaoGuardada(url: string): boolean {
  const chave = chaveDaSessao(url);
  if (!chave) return false;
  let local: Storage | null = null;
  try { local = globalThis.localStorage ?? null; } catch { return false; }
  try { return !!local?.getItem(chave) || marcadorDeSessao(local); } catch { return false; }
}

let unico: { url: string; leitor: LeitorDeRanking } | null = null;

/** O leitor real, sobre o MESMO cliente Supabase da identidade. `null` sem identidade configurada. */
export function leitorDeRankingConfigurado(): LeitorDeRanking | null {
  const r = identidadeConfigurada();
  if (!r.configurado) return null;
  if (unico?.url === r.url) return unico.leitor;
  const leitor = criarLeitorDeRanking(async () => {
    const c = await clienteCompartilhado(r);
    if (!c) return null;
    return {
      ranking: async (periodo, limite) => await c.rpc("ranking_xp", { periodo, limite }),
      rankingV2: async (periodo, limite) => await c.rpc("ranking_xp_v2", { periodo, limite }),
    };
  }, () => sessaoGuardada(r.url));
  unico = { url: r.url, leitor };
  return leitor;
}

/** "07/12 a 13/12" — as bordas do período no calendário de São Paulo (o fim é exclusivo). */
export function rotuloDoPeriodo(r: Pick<Ranking, "periodo" | "inicio" | "fim">): string {
  if (!r.inicio || !r.fim) return "Desde o começo";
  try {
    const dia = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit" });
    if (r.periodo === "mensal") {
      const mes = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", month: "long", year: "numeric" }).format(new Date(r.inicio));
      return mes.charAt(0).toUpperCase() + mes.slice(1);
    }
    return `${dia.format(new Date(r.inicio))} a ${dia.format(new Date(Date.parse(r.fim) - 1))}`;
  } catch { return ""; }
}

// ══ A EVOLUÇÃO DE UM CRÉDITO (tela de recompensa) ══════════════════════════════════════════════

/** Posição antes e logo depois de UM crédito da própria conta, no período em que ele foi lançado. */
export interface PassoNoRanking { antes: number | null; depois: number }
export type EvolucaoDoLancamento = Record<PeriodoDoRanking, PassoNoRanking>;

function passo(x: unknown): PassoNoRanking | null {
  if (!x || typeof x !== "object" || Array.isArray(x)) return null;
  const o = x as Record<string, unknown>;
  if (!inteiro(o.depois) || o.depois < 1) return null;
  if (o.antes === null) return { antes: null, depois: o.depois };
  // Um crédito positivo nunca derruba a própria posição: "depois" pior que "antes" é dado estranho.
  if (!inteiro(o.antes) || o.antes < 1 || o.depois > o.antes) return null;
  return { antes: o.antes, depois: o.depois };
}

/** Confere a resposta de `evolucao_do_lancamento`. `null` = nada a mostrar (nunca um número inventado). */
export function lerEvolucaoDoLancamento(dado: unknown): EvolucaoDoLancamento | null {
  if (!dado || typeof dado !== "object" || Array.isArray(dado)) return null;
  try { if (UUID.test(JSON.stringify(dado))) return null; } catch { return null; }
  const o = dado as Record<string, unknown>;
  const [s, m, h] = [passo(o.semanal), passo(o.mensal), passo(o.historico)];
  return s && m && h ? { semanal: s, mensal: m, historico: h } : null;
}

export interface PortaDaEvolucao { evolucao(lancamento: number): Resposta<unknown> }

export function criarLeitorDeEvolucao(porta: () => Promise<PortaDaEvolucao | null>, temSessao: () => boolean = () => true) {
  return {
    /** `lancamento` = o `id` do crédito em `xp_eventos` (da própria conta; o banco confere). */
    async ler(lancamento: number): Promise<EvolucaoDoLancamento | null> {
      if (!Number.isSafeInteger(lancamento) || lancamento < 1 || !temSessao()) return null;
      try {
        const p = await porta();
        if (!p) return null;
        const { data, error } = await p.evolucao(lancamento);
        return error ? null : lerEvolucaoDoLancamento(data);
      } catch {
        return null;
      }
    },
  };
}
export type LeitorDeEvolucao = ReturnType<typeof criarLeitorDeEvolucao>;

let unicaEvolucao: { url: string; leitor: LeitorDeEvolucao } | null = null;
/** O leitor real da evolução de um crédito. `null` sem identidade configurada. */
export function leitorDeEvolucaoConfigurado(): LeitorDeEvolucao | null {
  const r = identidadeConfigurada();
  if (!r.configurado) return null;
  if (unicaEvolucao?.url === r.url) return unicaEvolucao.leitor;
  const leitor = criarLeitorDeEvolucao(async () => {
    const c = await clienteCompartilhado(r);
    if (!c) return null;
    return { evolucao: async (lancamento) => await c.rpc("evolucao_do_lancamento", { lancamento }) };
  }, () => sessaoGuardada(r.url));
  unicaEvolucao = { url: r.url, leitor };
  return leitor;
}
