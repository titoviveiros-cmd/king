// A RETOMADA DO TORNEIO SOLO — o que a pessoa vê ao tocar "Continuar mini-torneio".
//
// Regras do dono (27/11/2026), para o torneio com UM humano e bots:
//   • não há prazo: o torneio volta dias ou semanas depois, enquanto for válido e não concluído;
//   • quem sai durante a partida deixa a partida para os bots CONCLUÍREM (sem recomeçar) — na saída
//     explícita isso acontece na hora (`ModoTorneio`); se o app fechou de repente (sistema, navegador,
//     bateria), o registro de jogadas ficou no save e a conclusão acontece AQUI, na próxima abertura;
//   • o resultado entra na chave UMA vez, e a pessoa o vê antes de qualquer coisa;
//   • a próxima mesa NUNCA começa sozinha: ela espera o "▶ Jogar".
//
// Função pura (fora o motor): recebe a leitura do save e devolve o estado inicial da tela. Quem grava
// é o `ModoTorneio`, num efeito. Rodar duas vezes dá o mesmo resultado (a partida é determinística e
// `registrarResultado` é idempotente).
import { mesaPorId, registrarResultado, type Torneio } from "./orquestrador.js";
import { PartidaDoTorneio } from "./partidaDoTorneio.js";
import type { EstadoDoHumano, Leitura } from "./persistencia.js";

export const AVISO_DE_SAVE_DESCARTADO = "O mini-torneio salvo estava danificado e foi descartado. Comece um novo.";
/** Saída explícita: os bots concluíram na hora, a pessoa vê o resultado ao voltar. */
export const AVISO_DE_SAIDA_CONCLUIDA =
  "Você saiu durante a partida, e os adversários a concluíram pelas regras do KING. Este é o resultado oficial da mesa.";
/** O app fechou de repente: a conclusão foi feita agora, na abertura. */
export const AVISO_DE_INTERRUPCAO_CONCLUIDA =
  "A sua partida foi interrompida (o app fechou). Os adversários a concluíram pelas regras do KING, e este é o resultado oficial da mesa.";

export type TelaInicial = { t: "escolha" } | { t: "classificacao"; mesaId: string } | { t: "momento" };

export interface Inicio {
  torneio: Torneio | null;
  tela: TelaInicial;
  aviso: string | null;
  /** O estado do humano a manter no save daqui em diante. */
  estado: EstadoDoHumano;
  /** O que o efeito de montagem faz no armazenamento. */
  efeito: "apagar" | "gravar" | null;
}

/**
 * Conclui com os bots a partida que ficou pendente: refaz pelo registro (se ele valer) e deixa os
 * bots jogarem até o fim. Sem registro válido (save antigo, registro adulterado), o último estado
 * válido que existe é o INÍCIO daquela partida — a mesma semente, o mesmo baralho — e os bots a
 * concluem dali. Nunca inventa resultado: os fatos saem do motor.
 */
export function concluirPendente(t: Torneio, mesaId: string, acoes: readonly string[], conferencia?: string): Torneio {
  const mesa = mesaPorId(t, mesaId)!;
  const partida = PartidaDoTorneio.refazer(t, mesa, acoes, conferencia) ?? new PartidaDoTorneio(t, mesa);
  return registrarResultado(t, mesaId, partida.concluirComBots());
}

export function prepararRetomada(l: Leitura | null): Inicio {
  if (l === null || l.tipo === "vazio") return { torneio: null, tela: { t: "escolha" }, aviso: null, estado: {}, efeito: null };
  if (l.tipo === "corrompido") {
    return { torneio: null, tela: { t: "escolha" }, aviso: AVISO_DE_SAVE_DESCARTADO, estado: {}, efeito: "apagar" };
  }
  const r = l.restaurado;
  if (r.pendente) {
    const t = concluirPendente(r.torneio, r.pendente.mesaId, r.pendente.acoes, r.pendente.conferencia);
    const estado: EstadoDoHumano = { aVer: r.pendente.mesaId, porBots: true };
    return { torneio: t, tela: { t: "classificacao", mesaId: r.pendente.mesaId }, aviso: AVISO_DE_INTERRUPCAO_CONCLUIDA, estado, efeito: "gravar" };
  }
  if (r.aVer) {
    return {
      torneio: r.torneio,
      tela: { t: "classificacao", mesaId: r.aVer },
      aviso: r.porBots ? AVISO_DE_SAIDA_CONCLUIDA : null,
      estado: { aVer: r.aVer, porBots: r.porBots },
      efeito: null,
    };
  }
  return { torneio: r.torneio, tela: { t: "momento" }, aviso: null, estado: {}, efeito: null };
}
