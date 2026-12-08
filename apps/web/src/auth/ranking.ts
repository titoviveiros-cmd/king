// RANKINGS DE XP (07/12/2026) — o que o cliente LÊ do banco. Nenhuma decisão, nenhuma escrita.
//
// A fonte é a RPC `public.ranking_xp(periodo, limite)` (supabase/migrations/20261207130000_rankings.sql):
// o banco soma o LEDGER de XP (lançado só pelo servidor do jogo) no período de São Paulo, ordena,
// desempata e devolve o topo e o bloco de quem pergunta — sem nenhum identificador de conta. Aqui só se
// confere a FORMA da resposta: qualquer coisa estranha vira "indisponível", nunca um número inventado.
//
// FALHA NUNCA ATRAPALHA: sem sessão → "sem-conta"; banco fora, sem a migração ou resposta estranha →
// "indisponivel". O resto do jogo é o de sempre.
import { clienteCompartilhado } from "./clienteSupabase.js";
import { identidadeConfigurada } from "./identidade.js";
import { chaveDaSessao } from "./progresso.js";
import { marcadorDeSessao } from "./sessaoNativa.js";
import { AVATARES, type Avatar } from "../ui/avatares.js";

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

export interface MeuBloco extends Omit<LinhaDoRanking, "posicao"> {
  /** `null` = sem XP neste período (fora do ranking). */
  posicao: number | null;
  /** XP para passar quem está logo acima; `null` no 1º lugar ou fora do ranking. */
  faltam: number | null;
  noTopo: boolean;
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

function bloco(b: unknown): MeuBloco | null | undefined {
  if (b === null) return null;
  if (!b || typeof b !== "object") return undefined;
  const o = b as Record<string, unknown>;
  const nome = nomeValido(o.nome);
  const posicao = o.posicao === null ? null : inteiro(o.posicao) && o.posicao >= 1 ? o.posicao : undefined;
  const faltam = o.faltam === null ? null : inteiro(o.faltam) && o.faltam >= 1 ? o.faltam : undefined;
  if (posicao === undefined || faltam === undefined || nome === undefined || !inteiro(o.nivel) || o.nivel < 1
    || !inteiro(o.xp) || o.xp < 0 || typeof o.no_topo !== "boolean") return undefined;
  return { posicao, nome, avatar: avatarValido(o.avatar), nivel: o.nivel, xp: o.xp, faltam, noTopo: o.no_topo };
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
  ranking(periodo: PeriodoDoRanking, limite: number): Resposta<unknown>;
}

export function criarLeitorDeRanking(porta: () => Promise<PortaDoRanking | null>, temSessao: () => boolean = () => true) {
  return {
    async ler(periodo: PeriodoDoRanking): Promise<LeituraDoRanking> {
      if (!PERIODOS.includes(periodo)) return { estado: "indisponivel" };
      if (!temSessao()) return { estado: "sem-conta" };
      try {
        const p = await porta();
        if (!p) return { estado: "sem-conta" };
        const { data, error } = await p.ranking(periodo, LIMITE_DO_RANKING);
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
    return { ranking: async (periodo, limite) => await c.rpc("ranking_xp", { periodo, limite }) };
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
