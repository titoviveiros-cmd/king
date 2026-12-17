// ERROS CONTIDOS NA SALA.
//
// Um erro inesperado num gesto, num temporizador ou numa entrada fica na sala em que aconteceu: as
// outras salas, e o processo, seguem. As salas ligam isto com `onUncaughtException` (do Colyseus), que
// recebe o erro e o nome do método. As recusas de entrada (`ServerError`) são normais e continuam
// chegando a quem pediu para entrar: não viram log.
//
// O log daqui leva só o nome do erro e do método — nada de mensagem, carta, conta ou conteúdo recebido — e
// tem teto por minuto. (O próprio Colyseus ainda registra, à parte e sem esse teto, erros de entrada e
// mensagem ilegível; o limite de mensagens por segundo reduz quantos um cliente consegue provocar.)
import { CloseCode, ServerError, type Client, type Room } from "colyseus";

/**
 * Mensagens por segundo, por conexão, antes de a conexão ser fechada. Uma pessoa manda poucas; a folga
 * cobre rajadas legítimas (reenvio). O limite do próprio Colyseus não serve aqui: ele só fecha a conexão
 * depois de esgotar a espera pela reconexão, e a tela da pessoa ficaria parada. O daqui fecha na hora, e
 * a volta é a de qualquer queda.
 */
export const MENSAGENS_POR_SEGUNDO = 120;

/**
 * PROTEGE A ENTRADA DE MENSAGENS da sala, antes de qualquer gesto: a leitura e a escolha de quem trata
 * cada mensagem acontecem dentro do Colyseus, fora do alcance de `onUncaughtException`. Um erro ali
 * fecha só aquela conexão, sem motivo: nada do que ela mandou é devolvido. Chamar no `onCreate`.
 */
export function protegerEntrada(sala: Room, nome: string): void {
  const ritmo = new WeakMap<Client, { desde: number; n: number }>();
  const excedeu = (client: Client, agora = performance.now()): boolean => {
    let r = ritmo.get(client);
    if (!r || agora - r.desde >= 1_000) ritmo.set(client, (r = { desde: agora, n: 0 }));
    return ++r.n > MENSAGENS_POR_SEGUNDO;
  };
  const interno = sala as unknown as { _onMessage(client: Client, dados: unknown): void };
  const original = interno._onMessage;
  if (typeof original !== "function") throw new Error("o Colyseus mudou a entrada de mensagens: rever a proteção");
  interno._onMessage = (client, dados) => {
    try {
      if (excedeu(client)) client.leave(CloseCode.WITH_ERROR);
      else original.call(sala, client, dados);
    } catch (e) {
      registrarErroContido(nome, e, "mensagem");
      try { client.leave(CloseCode.WITH_ERROR); } catch { /* a conexão já se foi */ }
    }
  };
}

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
