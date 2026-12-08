// SALAS SOLO — a partida individual e o mini-torneio individual conduzidos pelo SERVIDOR, valendo XP na CONTA.
//
// Uma sala solo é uma KingRoom (ou TorneioRoom) comum em "modo solo": 1 conta verificada + bots, privada, que
// começa na hora. As cartas, os prazos, a assistência e o abandono são os de sempre; o que muda é:
//   • só existe com a regra 3 de XP ligada (`KING_XP_REGRA=3`) e com o provedor de identidade configurado —
//     fora disso a criação é recusada com `SOLO_INDISPONIVEL`, e nada mais muda no servidor;
//   • só a conta que a criou entra (`SOLO_PRIVADO` para qualquer outra, mesmo com o código);
//   • UMA solo aberta por conta por vez, somando partida e torneio (`SOLO_JA_ABERTO`): a 2ª aba, ou um 2º
//     aparelho, não abre outra em paralelo.
//
// Este arquivo guarda só o "uma por conta": conta → a sala solo que ela tem aberta. A reserva nasce no onAuth
// da criação (síncrona, depois de a identidade ser verificada) e sai quando a partida/torneio termina ou a sala
// é desfeita. Só em memória: um reinício do processo derruba as salas solo de partida junto (o torneio solo é
// recuperado do arquivo e reserva de novo).
import { regraXp3Ativa } from "../progresso/regra3.js";
import { verificadorEmUso } from "../auth/identidade.js";

/** O dono de uma reserva: a sala. Só a identidade do objeto importa. */
type Dono = object;

const abertas = new Map<string, Dono>();

/** Sala solo pode existir neste processo? Regra 3 ligada E identidade verificável. */
export function soloDisponivel(): boolean {
  return regraXp3Ativa() && verificadorEmUso() !== null;
}

/**
 * Reserva a vaga solo da conta para esta sala. `false` = a conta já tem OUTRA solo aberta. Reservar de novo
 * para a mesma sala é idempotente (reconexão, recarga, recuperação do torneio).
 */
export function reservarSolo(playerId: string, sala: Dono): boolean {
  const atual = abertas.get(playerId);
  if (atual !== undefined && atual !== sala) return false;
  abertas.set(playerId, sala);
  return true;
}

/** Libera a vaga — só se ela for desta sala (a reserva de outra sala nunca é tocada). */
export function liberarSolo(playerId: string | null | undefined, sala: Dono): void {
  if (!playerId) return;
  if (abertas.get(playerId) === sala) abertas.delete(playerId);
}

/** A conta tem uma solo aberta (em qualquer sala)? */
export const soloAberta = (playerId: string): boolean => abertas.has(playerId);

/** SÓ PARA TESTE. */
export function esquecerSolosParaTeste(): void {
  abertas.clear();
}
