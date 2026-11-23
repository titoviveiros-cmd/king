// OS FATOS DE XP DE UM TORNEIO ONLINE — só leitura do estado que o SERVIDOR decidiu.
//
// Desligado: nada chama isto em produção (ver `progresso/politicaDeXp.ts`). Existe para a política
// proposta ter fatos reais e testados quando for aprovada.
//
// O que vem do torneio: status oficial, formato, humanos do elenco fechado e as mesas que a conta jogou
// (fase e posição oficial de cada uma). O que AINDA NÃO vem: a participação por mesa (≥ 60% das
// próprias jogadas, conectado no fim) — a mesa de torneio só reporta pontos/negativas/ilesas ao
// coordenador. Ela chega por parâmetro e, sem ela, o padrão é o SEGURO: não participou ⇒ zero XP.
import { modalidadeDoTorneio, type Colocacao, type FatosDoTorneioParaXp } from "../progresso/politicaDeXp.js";
import { totalDeFases, type TorneioOnline } from "./coordenador.js";

/** A mesa `mesaId`, para o participante `participanteId`: participou de verdade? */
export type ParticipacaoPorMesa = (mesaId: string, participanteId: number) => boolean;

/** Os fatos de XP de UMA conta num torneio. `null` se a conta não é participante humano dele. */
export function fatosDeXpDoTorneio(
  t: TorneioOnline, playerId: string, participou: ParticipacaoPorMesa = () => false, torneiosNoDia = 0,
): FatosDoTorneioParaXp | null {
  const eu = t.participantes.find((p) => p.humano && p.playerId === playerId);
  if (!eu) return null;
  const humanos = t.participantes.filter((p) => p.humano).length;
  const mesas = t.mesas
    .filter((m) => m.assentos.includes(eu.id) && m.resultado !== null)
    .sort((a, b) => a.fase - b.fase)
    .map((m) => ({
      fase: m.fase,
      posicao: (m.resultado!.classificacao.ordem.indexOf(eu.id) + 1) as Colocacao,
      participou: participou(m.id, eu.id),
    }));
  // Coerência do fim oficial: o 1º da final tem de ser o campeão do torneio. Se não for, não há crédito.
  const final = t.mesas.find((m) => m.fase === totalDeFases(t) - 1);
  const coerente = t.status !== "encerrado" || (!!final?.resultado && final.resultado.classificacao.ordem[0] === t.campeao);
  return {
    status: coerente ? t.status : "interrompido",
    modalidade: modalidadeDoTorneio(t.formato, humanos),
    totalDeFases: totalDeFases(t),
    mesas,
    torneiosNoDia,
  };
}
