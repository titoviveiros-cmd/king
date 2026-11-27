// A RETOMADA DO TORNEIO SOLO — o que a pessoa vê ao tocar "Continuar mini-torneio".
//
// Regras do dono (27/11/2026, versão definitiva — "opção B"), para o torneio com UM humano e bots:
//   • não há prazo: o torneio volta dias ou semanas depois, enquanto for válido e não concluído;
//   • INTERRUPÇÃO INVOLUNTÁRIA (recarga da página, app encerrado pelo Android, celular bloqueado,
//     ligação, notificação, navegador fechado de repente): a partida é PRESERVADA e volta exatamente
//     ao ponto em que parou — o registro de jogadas, gravado a cada jogada, é refeito pelo motor;
//   • SAÍDA VOLUNTÁRIA ("Sair" confirmado): os bots concluem a partida na hora (`concluirNaSaida`,
//     chamado pelo `ModoTorneio`); o resultado entra na chave uma vez; a pessoa o vê ao voltar; a
//     próxima mesa NUNCA começa sozinha — ela espera o "▶ Jogar".
//
// Função pura (fora o motor): recebe a leitura do save e devolve o estado inicial da tela. Quem grava
// e quem liga a partida à Mesa é o `ModoTorneio`. Rodar duas vezes dá o mesmo resultado.
import { caminhoDoHumano, faseDaEliminacao, ID_DO_HUMANO, mesaPorId, registrarResultado, type Torneio } from "./orquestrador.js";
import { FORMATOS } from "./formatos.js";
import { PartidaDoTorneio } from "./partidaDoTorneio.js";
import { apagarTorneio, lerTorneio, type Armazenamento, type EstadoDoHumano, type Leitura } from "./persistencia.js";

export const AVISO_DE_SAVE_DESCARTADO = "O mini-torneio salvo estava danificado e foi descartado. Comece um novo.";
/** Saída voluntária: os bots concluíram na hora, a pessoa vê o resultado ao voltar. */
export const AVISO_DE_SAIDA_CONCLUIDA =
  "Você saiu durante a partida, e os adversários a concluíram pelas regras do KING. Este é o resultado oficial da mesa.";
/**
 * A partida pendente não tem registro de jogadas válido (save de uma versão anterior, que não guardava
 * as jogadas, ou registro danificado): o último estado válido que existe é o INÍCIO dela.
 */
export const AVISO_DE_PARTIDA_SEM_REGISTRO =
  "Esta partida foi salva sem as jogadas (versão anterior do app): ela volta do início, com o mesmo baralho.";

/**
 * O resultado da participação de quem foi ELIMINADO (fase e posição na mesa), lido do próprio torneio
 * — nunca inventado. `null` se o humano não foi eliminado.
 */
export function avisoDeEliminacao(t: Torneio): string | null {
  const fase = faseDaEliminacao(t);
  if (fase === null) return null;
  const mesa = caminhoDoHumano(t).find((m) => m.fase === fase && m.resultado)!;
  const posicao = mesa.resultado!.classificacao.ordem.indexOf(ID_DO_HUMANO) + 1;
  return `O seu último mini-torneio terminou: você foi eliminado em ${FORMATOS[t.formato].fases[fase]} (${posicao}º na sua mesa). Comece um novo quando quiser.`;
}

/**
 * ELIMINADO NÃO CONTINUA: se o torneio salvo tem o humano eliminado, ele acabou PARA ELE — a referência
 * de retomada sai do aparelho (o save do individual é só a retomada; não há histórico a perder) e a
 * Home mostra UMA vez o resultado. Devolve o aviso, ou `null` se não havia eliminado. Idempotente.
 */
export function encerrarTorneioEliminado(arm?: Armazenamento | null): string | null {
  const l = arm === undefined ? lerTorneio() : lerTorneio(arm);
  if (l.tipo !== "ok") return null;
  const aviso = avisoDeEliminacao(l.restaurado.torneio);
  if (aviso === null) return null;
  if (arm === undefined) apagarTorneio(); else apagarTorneio(arm);
  return aviso;
}

export type TelaInicial =
  | { t: "escolha" }
  | { t: "classificacao"; mesaId: string }
  | { t: "partida"; mesaId: string }
  | { t: "momento" };

export interface Inicio {
  torneio: Torneio | null;
  tela: TelaInicial;
  aviso: string | null;
  /** A partida refeita, pronta para a Mesa (só quando `tela.t === "partida"`). */
  partida: PartidaDoTorneio | null;
  /** O estado do humano a manter no save daqui em diante. */
  estado: EstadoDoHumano;
  /** O que o efeito de montagem faz no armazenamento. */
  efeito: "apagar" | "gravar" | null;
}

/**
 * SAÍDA VOLUNTÁRIA: os bots concluem a partida a partir de onde ela está (motor oficial, Bot Normal
 * também no assento de quem saiu) e o resultado entra na chave — uma vez (`registrarResultado` é
 * idempotente). Nunca inventa resultado: os fatos saem do motor.
 */
export function concluirNaSaida(t: Torneio, partida: PartidaDoTorneio): Torneio {
  return registrarResultado(t, partida.mesaId, partida.concluirComBots());
}

export function prepararRetomada(l: Leitura | null): Inicio {
  const nada = { partida: null, estado: {}, efeito: null } as const;
  if (l === null || l.tipo === "vazio") return { ...nada, torneio: null, tela: { t: "escolha" }, aviso: null };
  if (l.tipo === "corrompido") {
    return { ...nada, torneio: null, tela: { t: "escolha" }, aviso: AVISO_DE_SAVE_DESCARTADO, efeito: "apagar" };
  }
  const r = l.restaurado;
  // Eliminado não volta a jogar nem por uma referência antiga: o resultado, e a escolha de um novo.
  const eliminado = avisoDeEliminacao(r.torneio);
  if (eliminado !== null) return { ...nada, torneio: null, tela: { t: "escolha" }, aviso: eliminado, efeito: "apagar" };
  if (r.pendente) {
    // INTERRUPÇÃO INVOLUNTÁRIA: a partida volta EXATAMENTE onde estava (refeita pelo motor, jogada a
    // jogada). Sem registro válido, volta do início dela — o único estado válido que sobrou.
    const mesa = mesaPorId(r.torneio, r.pendente.mesaId)!;
    const refeita = r.pendente.acoes.length > 0
      ? PartidaDoTorneio.refazer(r.torneio, mesa, r.pendente.acoes, r.pendente.conferencia)
      : null;
    const semRegistro = refeita === null && (r.pendente.acoes.length > 0 || r.pendente.conferencia === undefined);
    if (semRegistro) {
      // Sem como voltar ao ponto exato: o confronto da MESMA mesa, com o aviso, e o "▶ Jogar" a recomeça.
      return { ...nada, torneio: r.torneio, tela: { t: "momento" }, aviso: AVISO_DE_PARTIDA_SEM_REGISTRO, efeito: "gravar" };
    }
    const partida = refeita ?? new PartidaDoTorneio(r.torneio, mesa);
    return {
      torneio: r.torneio,
      tela: { t: "partida", mesaId: mesa.id },
      aviso: null,
      partida,
      estado: { emPartida: mesa.id, partida: { mesa: mesa.id, acoes: partida.acoes(), conferencia: partida.conferencia() } },
      efeito: "gravar",
    };
  }
  if (r.aVer) {
    return {
      ...nada,
      torneio: r.torneio,
      tela: { t: "classificacao", mesaId: r.aVer },
      aviso: r.porBots ? AVISO_DE_SAIDA_CONCLUIDA : null,
      estado: { aVer: r.aVer, porBots: r.porBots },
    };
  }
  return { ...nada, torneio: r.torneio, tela: { t: "momento" }, aviso: null };
}
