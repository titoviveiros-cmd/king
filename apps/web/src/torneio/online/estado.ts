// O ESTADO DO TORNEIO ONLINE, como o cliente o LÊ — só leitura do que o servidor decidiu.
//
// O cliente não classifica, não desempata e não avança ninguém: a ordem de cada mesa, os pontos, o
// campeão e a fase vêm prontos do estado sincronizado pela sala `torneio`. Aqui só se transforma o
// formato do Colyseus (ArraySchema) em objetos comuns e se responde perguntas de tela ("qual é a
// minha mesa?", "fui eliminado?").
import { FORMATOS, ehFormato, mesasNaFase, type FormatoId } from "../formatos.js";

export type StatusDoTorneioOnline = "lobby" | "andamento" | "encerrado" | "interrompido";

export interface ParticipanteLido {
  id: number;
  nome: string;
  avatar: string;
  humano: boolean;
  conectado: boolean;
  confirmado: boolean;
  anfitriao: boolean;
  eliminado: boolean;
}

export interface MesaLida {
  id: string;
  fase: number;
  indice: number;
  assentos: number[];
  estado: "pendente" | "jogando" | "encerrada";
  /** Classificação do servidor (ids, 1º→4º). Vazia até o resultado. */
  ordem: number[];
  /** Pontos por ASSENTO, na ordem de `assentos`. */
  pontos: number[];
  desempates: { acima: number; abaixo: number; criterio: string }[];
}

export interface EstadoDoTorneio {
  codigo: string;
  formato: FormatoId;
  status: StatusDoTorneioOnline;
  fase: number;
  totalFases: number;
  capacidade: number;
  campeao: number | null;
  motivo: string;
  participantes: ParticipanteLido[];
  mesas: MesaLida[];
  /** Intervalo entre fases: a fase que espera para abrir, ou `null`. (Servidor anterior: sempre `null`.) */
  intervalo: number | null;
  /** Ids de participante esperados no "Estou pronto". */
  aguardados: number[];
  /** Ids de participante que já tocaram "Estou pronto". */
  prontos: number[];
  /** A toalha das mesas, ou `""` num servidor anterior (que não oferece a escolha). */
  toalha: string;
  /** O MINI-TORNEIO INDIVIDUAL NA CONTA (08/12/2026): 1 conta + bots, privado. Ausente = torneio com amigos. */
  solo?: true;
}

function lista(v: unknown): unknown[] {
  if (Array.isArray(v)) return v;
  if (v && typeof (v as { toArray?: () => unknown[] }).toArray === "function") return (v as { toArray: () => unknown[] }).toArray();
  if (v && typeof (v as Iterable<unknown>)[Symbol.iterator] === "function") return [...(v as Iterable<unknown>)];
  return [];
}
const texto = (v: unknown, p = "") => (typeof v === "string" ? v : p);
const numero = (v: unknown, p = 0) => (typeof v === "number" && Number.isFinite(v) ? v : p);
const numeros = (v: unknown) => lista(v).filter((x): x is number => typeof x === "number");

export function lerEstadoDoTorneio(bruto: unknown): EstadoDoTorneio | null {
  if (!bruto || typeof bruto !== "object") return null;
  const e = bruto as Record<string, unknown>;
  const formato = ehFormato(e.formato) ? e.formato : null;
  if (!formato) return null;
  const status = texto(e.status);
  const campeao = numero(e.campeao, -1);
  return {
    codigo: texto(e.codigo),
    formato,
    status: (["lobby", "andamento", "encerrado", "interrompido"].includes(status) ? status : "lobby") as StatusDoTorneioOnline,
    fase: numero(e.fase),
    totalFases: numero(e.totalFases, FORMATOS[formato].fases.length),
    capacidade: numero(e.capacidade, FORMATOS[formato].participantes),
    campeao: campeao >= 0 ? campeao : null,
    motivo: texto(e.motivo),
    intervalo: status === "andamento" && numero(e.intervalo, -1) >= 0 ? numero(e.intervalo) : null,
    aguardados: numeros(e.aguardados),
    prontos: numeros(e.prontos),
    toalha: texto(e.toalha),
    ...(e.solo === true ? { solo: true as const } : {}),
    participantes: lista(e.participantes).map((x) => {
      const p = (x ?? {}) as Record<string, unknown>;
      return {
        id: numero(p.id), nome: texto(p.nome), avatar: texto(p.avatar), humano: p.humano === true,
        conectado: p.conectado === true, confirmado: p.confirmado === true, anfitriao: p.anfitriao === true,
        eliminado: p.eliminado === true,
      };
    }),
    mesas: lista(e.mesas).map((x) => {
      const m = (x ?? {}) as Record<string, unknown>;
      const estado = texto(m.estado);
      return {
        id: texto(m.id), fase: numero(m.fase), indice: numero(m.indice),
        assentos: numeros(m.assentos),
        estado: (estado === "jogando" || estado === "encerrada" ? estado : "pendente") as MesaLida["estado"],
        ordem: numeros(m.ordem),
        pontos: numeros(m.pontos),
        desempates: lista(m.desempates).filter((d): d is string => typeof d === "string").map((d) => {
          const [acima, abaixo, criterio] = d.split(",");
          return { acima: Number(acima), abaixo: Number(abaixo), criterio: criterio ?? "" };
        }),
      };
    }),
  };
}

// ───────────────────────────── perguntas de tela ─────────────────────────────

export const participante = (e: EstadoDoTorneio, id: number): ParticipanteLido | undefined =>
  e.participantes.find((p) => p.id === id);

export const mesasDaFaseLidas = (e: EstadoDoTorneio, fase: number): MesaLida[] =>
  e.mesas.filter((m) => m.fase === fase).sort((a, b) => a.indice - b.indice);

/** A mesa atual de alguém na fase corrente (sem resultado), se houver. */
export const mesaAtual = (e: EstadoDoTorneio, id: number): MesaLida | undefined =>
  e.status === "andamento" ? mesasDaFaseLidas(e, e.fase).find((m) => m.assentos.includes(id) && m.ordem.length === 0) : undefined;

export const ehFinal = (e: EstadoDoTorneio, m: Pick<MesaLida, "fase">): boolean => mesasNaFase(FORMATOS[e.formato], m.fase) === 1;

/** Passou adiante nesta mesa? (2 primeiros; na final, só o 1º). */
export function passou(e: EstadoDoTorneio, m: MesaLida, id: number): boolean {
  const pos = m.ordem.indexOf(id);
  if (pos < 0) return false;
  return ehFinal(e, m) ? pos === 0 : pos < 2;
}

export type MinhaSituacao =
  | { tipo: "lobby" }
  | { tipo: "jogando"; mesa: MesaLida }
  | { tipo: "aguardando"; faseConcluida: number }
  | { tipo: "eliminado"; fase: number }
  | { tipo: "campeao" }
  | { tipo: "encerrado" }
  | { tipo: "interrompido"; motivo: string };

export function minhaSituacao(e: EstadoDoTorneio, eu: number | null): MinhaSituacao {
  if (e.status === "lobby") return { tipo: "lobby" };
  if (eu !== null && e.campeao === eu) return { tipo: "campeao" };
  if (eu !== null) {
    const queda = e.mesas.filter((m) => m.ordem.length && m.assentos.includes(eu) && !passou(e, m, eu))
      .sort((a, b) => a.fase - b.fase)[0];
    if (queda) return { tipo: "eliminado", fase: queda.fase };
  }
  if (e.status === "interrompido") return { tipo: "interrompido", motivo: e.motivo };
  if (e.status === "encerrado") return { tipo: "encerrado" };
  if (eu === null) return { tipo: "encerrado" };
  const mesa = mesaAtual(e, eu);
  if (mesa) return { tipo: "jogando", mesa };
  return { tipo: "aguardando", faseConcluida: e.fase };
}

/** "Mesa 3", "Semifinal 1", "Final". */
export function nomeDaMesaOnline(e: EstadoDoTorneio, m: Pick<MesaLida, "fase" | "indice">): string {
  const f = FORMATOS[e.formato];
  if (mesasNaFase(f, m.fase) === 1) return f.fases[m.fase];
  if (m.fase === 0) return `Mesa ${m.indice + 1}`;
  return `${f.fases[m.fase]} ${m.indice + 1}`;
}

/** Quantos humanos e quantos bots o torneio terá (no lobby: quantos confirmaram até agora). */
export function contagem(e: EstadoDoTorneio): { humanos: number; bots: number } {
  const humanos = e.status === "lobby"
    ? e.participantes.filter((p) => p.confirmado).length
    : e.participantes.filter((p) => p.humano).length;
  return { humanos, bots: e.capacidade - humanos };
}

/** Um lugar do pódio, como o servidor decidiu: a posição na mesa final e os pontos dela. */
export interface LugarNoPodio {
  posicao: 1 | 2 | 3 | 4;
  participante: ParticipanteLido | undefined;
  id: number;
  /** Pontos da mesa FINAL (os mesmos que a chave mostra nela). */
  pontos: number | null;
}

/**
 * O PÓDIO DOS QUATRO — lido, nunca calculado.
 *
 * Os quatro da mesa final, na ordem que o SERVIDOR deu (`classificacao.ordem`, a mesma cadeia de
 * desempate do torneio solo, no motor). 1º = campeão. Nada é desempatado aqui.
 *
 * Só existe com o torneio ENCERRADO e com tudo coerente: mesa final encerrada, 4 posições distintas
 * e o 1º igual ao `campeao` do estado. Qualquer incoerência → sem pódio (a chave segue mostrando o
 * que houver). Interrompido ou em andamento → sem pódio.
 */
export function podioOficial(e: EstadoDoTorneio): LugarNoPodio[] | null {
  if (e.status !== "encerrado" || e.campeao === null) return null;
  const finais = e.mesas.filter((m) => ehFinal(e, m));
  if (finais.length !== 1) return null;
  const f = finais[0];
  if (f.estado !== "encerrada" || f.ordem.length !== 4 || new Set(f.ordem).size !== 4) return null;
  if (f.ordem[0] !== e.campeao || f.ordem.some((id) => !f.assentos.includes(id))) return null;
  return f.ordem.map((id, i) => {
    const pts = f.pontos[f.assentos.indexOf(id)];
    return { posicao: (i + 1) as LugarNoPodio["posicao"], id, participante: participante(e, id), pontos: typeof pts === "number" ? pts : null };
  });
}
