// OS FATOS DE XP DE UM TORNEIO ONLINE — só leitura do estado que o SERVIDOR decidiu.
//
// Usado SÓ com a política ligada (ver `progresso/politicaDeXp.ts`, `politicaAtiva()`).
//
// O que vem do torneio: status oficial, formato, humanos do elenco fechado e, por conta, se ela abandonou
// de vez enquanto disputava e, por mesa que jogou, a fase, a posição oficial e a PARTICIPAÇÃO que a sala da mesa decidiu (`resultado.participacao`, por
// assento: conectado no fim e ≥ 60% das próprias jogadas). Mesa sem participação informada (só de bots,
// ou arquivo antigo) = NÃO participou: o padrão seguro.
import { contaEfetiva, modalidadeDoTorneio, type Colocacao, type FatosDoTorneioParaXp } from "../progresso/politicaDeXp.js";
import type { CreditoDoTorneio, MesaDoCredito } from "../progresso/creditoDoTorneio.js";
import { classificouNa, LIMITES_DO_TORNEIO, participacaoValida, temHumano, totalDeFases, type MesaOnline, type ParticipanteOnline, type TorneioOnline } from "./coordenador.js";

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

/**
 * ABANDONOU DE VEZ ENQUANTO AINDA DISPUTAVA? `t.abandonos` NÃO responde isso sozinho: a ronda da presença
 * também registra ali quem já tinha sido ELIMINADO e simplesmente foi embora — e essa pessoa terminou a
 * própria participação de forma legítima. Por isso vale a ORDEM dos fatos, pelo relógio do servidor:
 *   • saída por escolha ("abandonar de vez") só existe para quem ainda disputa → abandonou;
 *   • chegou ao prazo de inatividade, mesmo que a mesa tenha acabado antes de a ronda (de 15 em 15 s)
 *     declarar: a inatividade fica guardada ao fim da mesa, e um gesto a zera → abandonou;
 *   • abandono declarado a partir da eliminação oficial → não é abandono;
 *   • qualquer outro caso, inclusive horário ilegível → abandonou (na dúvida, zero).
 * Quem caiu ANTES do fim da última mesa e só foi declarado depois já rende zero pela participação.
 */
export function abandonouDisputando(t: TorneioOnline, p: ParticipanteOnline): boolean {
  const conta = p.playerId!;
  if ((t.inatividadeAcumulada?.[conta] ?? 0) >= LIMITES_DO_TORNEIO.inatividadeMaxMs) return true;
  const quando = t.abandonos?.[conta];
  if (quando === undefined) return false;
  if (t.saidasVoluntarias?.[conta] !== undefined) return true;
  const queda = t.mesas.find((m) => m.resultado && m.assentos.includes(p.id) && m.fase < totalDeFases(t) - 1 && !classificouNa(m, p.id));
  return !queda || !(quando >= queda.resultado!.registradoEm);
}

/** Quantas contas humanas jogaram de verdade ao menos uma mesa. O banco refaz esta conta no crédito. */
export function humanosEfetivos(t: TorneioOnline): number {
  return t.participantes.filter((p) => p.humano && contaEfetiva(totalDeFases(t), mesasDe(t, p.id))).length;
}

/** Os fatos de XP de UMA conta num torneio. `null` se a conta não é participante humano dele. */
export function fatosDeXpDoTorneio(t: TorneioOnline, playerId: string, torneiosNoDia = 0): FatosDoTorneioParaXp | null {
  const eu = t.participantes.find((p) => p.humano && p.playerId === playerId);
  if (!eu) return null;
  return {
    // Encerrado incoerente não paga: é tratado como interrompido.
    status: t.status === "encerrado" && !fimCoerente(t) ? "interrompido" : t.status,
    modalidade: modalidadeDoTorneio(t.formato, humanosEfetivos(t)),
    totalDeFases: totalDeFases(t),
    abandonou: abandonouDisputando(t, eu),
    mesas: mesasDe(t, eu.id),
    torneiosNoDia,
  };
}

/**
 * Toda mesa com humano tem a participação que a sala decidiu? Se faltar alguma (torneio que passou por um
 * servidor anterior a esta regra), os fatos estão INCOMPLETOS: melhor nenhum crédito do que um zero ou uma
 * categoria errada — a idempotência do banco tornaria o erro definitivo.
 */
export const participacaoCompleta = (t: TorneioOnline): boolean =>
  t.mesas.filter((m) => temHumano(t, m)).every((m) => participacaoValida(m.resultado?.participacao));

/**
 * O CRÉDITO a mandar ao banco no fim oficial: os fatos de TODAS as contas humanas do elenco, inclusive
 * as que vão receber zero (abandono, sem participação) — é com elas que o banco conta os humanos
 * efetivos. `null`, e portanto sem XP, se o torneio:
 *   • não começou com a política ligada (`xpLigado`);
 *   • não terminou de forma coerente (interrompido, expirado, em andamento, humano sem mesa registrada);
 *   • tem participação incompleta (`participacaoCompleta`).
 */
export function creditoDoTorneio(t: TorneioOnline): CreditoDoTorneio | null {
  if (t.xpLigado !== true || !fimCoerente(t) || t.encerradoEm === null || !participacaoCompleta(t)) return null;
  const humanos = t.participantes.filter((p) => p.humano);
  const contas = humanos
    .map((p) => ({ playerId: p.playerId!, abandonou: abandonouDisputando(t, p), mesas: mesasDe(t, p.id) }));
  if (contas.length === 0 || contas.some((c) => c.mesas.length === 0)) return null;
  return {
    versao: 1,
    torneioId: t.id,
    formato: t.formato,
    humanos: humanos.length,
    encerradoEm: new Date(t.encerradoEm).toISOString(),
    contas,
  };
}
