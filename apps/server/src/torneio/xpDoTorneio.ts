// OS FATOS DE XP DE UM TORNEIO ONLINE — só leitura do estado que o SERVIDOR decidiu.
//
// Usado SÓ com a política ligada (ver `progresso/politicaDeXp.ts`, `politicaAtiva()`).
//
// O que vem do torneio: status oficial, formato, humanos do elenco fechado e, por mesa que a conta jogou,
// a fase, a posição oficial e a PARTICIPAÇÃO que a sala da mesa decidiu (`resultado.participacao`, por
// assento: conectado no fim e ≥ 60% das próprias jogadas). Mesa sem participação informada (só de bots,
// ou arquivo antigo) = NÃO participou: o padrão seguro.
import { modalidadeDoTorneio, type Colocacao, type FatosDoTorneioParaXp } from "../progresso/politicaDeXp.js";
import type { CreditoDoTorneio, MesaDoCredito } from "../progresso/creditoDoTorneio.js";
import { totalDeFases, type MesaOnline, type TorneioOnline } from "./coordenador.js";

/** A participação que a sala da mesa decidiu para o participante (pelo assento dele). */
export function participouNaMesa(m: MesaOnline, participanteId: number): boolean {
  const assento = m.assentos.indexOf(participanteId);
  return assento >= 0 && m.resultado?.participacao?.[assento] === true;
}

/** O fim oficial é coerente? Encerrado, com a final registrada e o 1º dela = o campeão. */
export function fimCoerente(t: TorneioOnline): boolean {
  const final = t.mesas.find((m) => m.fase === totalDeFases(t) - 1);
  return t.status === "encerrado" && !!final?.resultado && final.resultado.classificacao.ordem[0] === t.campeao;
}

function mesasDe(t: TorneioOnline, participanteId: number): MesaDoCredito[] {
  return t.mesas
    .filter((m) => m.assentos.includes(participanteId) && m.resultado !== null)
    .sort((a, b) => a.fase - b.fase)
    .map((m) => ({
      fase: m.fase,
      posicao: (m.resultado!.classificacao.ordem.indexOf(participanteId) + 1) as Colocacao,
      participou: participouNaMesa(m, participanteId),
    }));
}

/** Os fatos de XP de UMA conta num torneio. `null` se a conta não é participante humano dele. */
export function fatosDeXpDoTorneio(t: TorneioOnline, playerId: string, torneiosNoDia = 0): FatosDoTorneioParaXp | null {
  const eu = t.participantes.find((p) => p.humano && p.playerId === playerId);
  if (!eu) return null;
  const humanos = t.participantes.filter((p) => p.humano).length;
  return {
    // Encerrado incoerente não paga: é tratado como interrompido.
    status: t.status === "encerrado" && !fimCoerente(t) ? "interrompido" : t.status,
    modalidade: modalidadeDoTorneio(t.formato, humanos),
    totalDeFases: totalDeFases(t),
    mesas: mesasDe(t, eu.id),
    torneiosNoDia,
  };
}

/**
 * O CRÉDITO a mandar ao banco no fim oficial: fatos de cada conta humana com mesa jogada. `null` se o
 * torneio não terminou de forma coerente (interrompido, expirado, em andamento) — esses nunca pagam.
 */
export function creditoDoTorneio(t: TorneioOnline): CreditoDoTorneio | null {
  if (!fimCoerente(t) || t.encerradoEm === null) return null;
  const humanos = t.participantes.filter((p) => p.humano);
  const contas = humanos
    .map((p) => ({ playerId: p.playerId!, mesas: mesasDe(t, p.id) }))
    .filter((c) => c.mesas.length > 0);
  if (contas.length === 0) return null;
  return {
    versao: 1,
    torneioId: t.id,
    formato: t.formato,
    humanos: humanos.length,
    encerradoEm: new Date(t.encerradoEm).toISOString(),
    contas,
  };
}
