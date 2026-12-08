// REGRA 3 NO TORNEIO ONLINE — o lançamento de UMA mesa concluída (10 mãos), na hora em que ela termina.
//
// Só com `KING_XP_REGRA=3` (quem chama é a TorneioRoom). Cada humano EFETIVO da mesa — a participação que a
// sala da mesa decidiu para o assento dele (`resultado.participacao`: conectado no fim e ≥ 60% das próprias
// jogadas; jogada de bot no lugar de ausente não conta) — recebe o XP do motor pela posição e pelos pontos
// NAQUELA mesa e pela fase real dela. Quem não foi efetivo entra com composição zerada (o banco grava 0).
//
// O que NÃO existe aqui, de propósito: XP por entrar, por consultar a chave ou por mudar de fase; revogação
// por eliminação, abandono posterior ou interrupção (a mesa creditada fica creditada); mesa incompleta
// (abandono/encerramento antes da 10ª mão) — essa nunca chega a `registrarResultado`, e mesmo que chegasse
// a trava das 10 mãos abaixo não deixaria passar.
import { fasesDaModalidade, type Modalidade } from "@king/engine";
import { humanoV3, idDaMesaV3, MAOS_DA_PARTIDA, posicoesPelosPontos, type LancamentoV3 } from "../progresso/regra3.js";
import type { MesaOnline, TorneioOnline } from "./coordenador.js";

export const modalidadeDoFormato = (formato: TorneioOnline["formato"]): Modalidade =>
  formato === "copa32" ? "torneio_online_32" : "torneio_online_16";

/**
 * O lançamento v3 da mesa, ou `null` quando não há o que creditar: mesa sem resultado, com menos de 10
 * mãos concluídas (trava do servidor), sem humano com conta, ou com fatos fora do esperado.
 */
export function lancamentoDaMesaV3(t: TorneioOnline, m: MesaOnline, maosConcluidas: number | undefined): LancamentoV3 | null {
  const r = m.resultado;
  // TRAVA DAS 10 MÃOS (servidor).
  if (!r || typeof maosConcluidas !== "number" || !Number.isInteger(maosConcluidas) || maosConcluidas < MAOS_DA_PARTIDA) return null;
  if (m.assentos.length !== 4 || r.fatos.pontos.length !== 4) return null;
  const modalidade = modalidadeDoFormato(t.formato);
  const fase = fasesDaModalidade(modalidade)[m.fase];
  if (!fase) return null;
  const posicoes = posicoesPelosPontos(r.fatos.pontos);
  const humanos = m.assentos.flatMap((id, assento) => {
    const p = t.participantes[id];
    if (!p?.humano || !p.playerId) return [];
    return [humanoV3({
      playerId: p.playerId,
      posicao: posicoes[assento],
      pontos: r.fatos.pontos[assento],
      // Sem participação informada (arquivo antigo) = NÃO participou: o padrão seguro.
      participou: r.participacao?.[assento] === true,
    }, modalidade, fase, maosConcluidas)];
  });
  if (humanos.length === 0) return null;
  const terminadaEm = new Date(r.registradoEm).toISOString();
  const abertaEm = typeof m.abertaEm === "number" && m.abertaEm < r.registradoEm ? new Date(m.abertaEm).toISOString() : null;
  return {
    versao: 3,
    partidaId: idDaMesaV3(t.id, m.fase, m.indice),
    motivo: "mesa_torneio_v3",
    modalidade,
    fase,
    iniciadaEm: abertaEm,
    terminadaEm,
    bots: 4 - humanos.length,
    humanos,
  };
}
