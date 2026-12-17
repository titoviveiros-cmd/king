// A PONTE entre as partidas individuais e o registrador do XP local (`xpLocal.ts`) — só traduz fatos já
// decididos pelo motor (posição oficial, pontos, mãos jogadas) em `EntradaLocal`. Nenhuma fórmula aqui.
import { TOTAL_HANDS, fasesDaModalidade, type Fase, type Modalidade } from "@king/engine";
import type { Armazenamento } from "./donoDosSaves.js";
import type { PartidaIndividual } from "./partidaIndividual.js";
import { registrarXpLocal, type EntradaLocal, type ResultadoDoRegistro } from "./xpLocal.js";
import type { FormatoId } from "../torneio/formatos.js";
import { ID_DO_HUMANO, mesaPorId, type Torneio } from "../torneio/orquestrador.js";

/** O id estável do XP local de uma partida individual: o id do save (viaja com o registro de jogadas). */
export const idLocalDaPartida = (idDaPartida: string): string => `individual:${idDaPartida}`;

/** O id estável do XP local de uma mesa do mini-torneio: formato + semente (do save) + mesa. */
export const idLocalDaMesa = (t: Pick<Torneio, "formato" | "semente">, mesaId: string): string => `torneio:${t.formato}:${t.semente}:${mesaId}`;

export const modalidadeDoMiniTorneio = (f: FormatoId): Modalidade => (f === "copa32" ? "torneio_individual_32" : "torneio_individual_16");

/** Mãos efetivamente jogadas por quem começou na mão `maoInicial` e chegou ao fim (QA começa adiantado). */
export const maosConcluidasAoFim = (maoInicial: number): number => Math.max(0, TOTAL_HANDS - Math.max(1, maoInicial) + 1);

/** A entrada do registrador para uma partida tradicional individual TERMINADA; `null` se ainda não acabou. */
export function entradaDaPartidaIndividual(p: Pick<PartidaIndividual, "finished" | "rankings" | "cumulative" | "humanSeat" | "idDaPartida" | "config">): EntradaLocal | null {
  if (!p.finished()) return null;
  const linha = p.rankings().find((r) => r.seat === p.humanSeat);
  if (!linha) return null;
  return {
    id: idLocalDaPartida(p.idDaPartida), modalidade: "tradicional_individual", fase: "inicial",
    posicao: linha.position, pontos: p.cumulative()[p.humanSeat] ?? 0, maosConcluidas: maosConcluidasAoFim(p.config.maoInicial),
  };
}

export function registrarFimIndividual(p: Parameters<typeof entradaDaPartidaIndividual>[0], arm: Armazenamento | null): ResultadoDoRegistro {
  const e = entradaDaPartidaIndividual(p);
  return e ? registrarXpLocal(e, arm) : { tipo: "nao-elegivel" };
}

/** A entrada da MESA DO HUMANO no mini-torneio, só com resultado oficial já registrado; `null` caso contrário. */
export function entradaDaMesaDoTorneio(t: Torneio, mesaId: string): (EntradaLocal & { avanca: boolean; final: boolean }) | null {
  const mesa = mesaPorId(t, mesaId);
  if (!mesa?.resultado || !mesa.assentos.includes(ID_DO_HUMANO)) return null;
  const pos = mesa.resultado.classificacao.ordem.indexOf(ID_DO_HUMANO);
  if (pos < 0 || pos > 3) return null;
  const modalidade = modalidadeDoMiniTorneio(t.formato);
  const fases = fasesDaModalidade(modalidade);
  const fase: Fase | undefined = fases[mesa.fase];
  if (!fase) return null;
  const assento = mesa.assentos.indexOf(ID_DO_HUMANO);
  return {
    id: idLocalDaMesa(t, mesa.id), modalidade, fase, posicao: pos + 1, pontos: mesa.resultado.fatos.pontos[assento] ?? 0,
    maosConcluidas: maosConcluidasAoFim(t.maoInicial),
    avanca: pos < 2 && mesa.fase < fases.length - 1, final: mesa.fase === fases.length - 1,
  };
}

export function registrarMesaDoTorneio(t: Torneio, mesaId: string, arm: Armazenamento | null): { registro: ResultadoDoRegistro; avanca: boolean; final: boolean; entrada: EntradaLocal } | null {
  const e = entradaDaMesaDoTorneio(t, mesaId);
  if (!e) return null;
  const { avanca, final, ...entrada } = e;
  return { registro: registrarXpLocal(entrada, arm), avanca, final, entrada };
}
