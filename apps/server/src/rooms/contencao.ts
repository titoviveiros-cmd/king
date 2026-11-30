// ERROS CONTIDOS NA SALA.
//
// Um erro inesperado num gesto, num temporizador ou numa entrada fica na sala em que aconteceu: as
// outras salas, e o processo, seguem. As salas ligam isto com `onUncaughtException` (do Colyseus), que
// recebe o erro e o nome do método. As recusas de entrada (`ServerError`) são normais e continuam
// chegando a quem pediu para entrar: não viram log.
//
// O log leva só o nome do erro e do método — nada de mensagem, carta, conta ou conteúdo recebido — e
// tem teto por minuto: quem provoca erros em série não enche o disco.
import { ServerError } from "colyseus";

export const LOGS_POR_MINUTO = 20;
let inicioDaJanela = 0;
let naJanela = 0;

/** Registra o erro contido. Devolve `false` se era só uma recusa normal de entrada. */
export function registrarErroContido(sala: string, erro: unknown, metodo: string, agora = Date.now()): boolean {
  const causa = erro instanceof Error && erro.cause !== undefined ? erro.cause : erro;
  if (causa instanceof ServerError) return false;
  if (agora - inicioDaJanela >= 60_000 || agora < inicioDaJanela) { inicioDaJanela = agora; naJanela = 0; }
  if (++naJanela <= LOGS_POR_MINUTO) {
    const nome = causa instanceof Error ? causa.name : "erro";
    console.error(`[${sala}] erro contido em ${metodo}: ${nome}${naJanela === LOGS_POR_MINUTO ? " (os próximos deste minuto não serão listados)" : ""}`);
  }
  return true;
}
/** Só para testes. */
export function reiniciarRegistroDeErros(): void { inicioDaJanela = 0; naJanela = 0; }
