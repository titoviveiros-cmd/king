// SÓ PARA TESTE: o ritmo de um cliente sintético.
//
// O servidor fecha com 4002, sem motivo e sem log, a conexão que passa de `MENSAGENS_POR_SEGUNDO` numa
// janela de 1 s (`rooms/contencao.ts`, proteção de entrada). Uma pessoa nunca chega perto disso. Um teste
// que joga a partida inteira com as pausas encurtadas para 1 ms chega: na CI (Linux, 21/12/2026) o cliente
// que jogava era desligado por volta da mão 9–10 (versão 446–448). A mesa parava na vez dele, e o teste
// vencia a espera por "jogada" ou "avanço de mão", sem nenhuma recusa. Numa máquina mais lenta, a janela
// de 1 s se renova antes, e o mesmo teste passa.
//
// Este ritmo mantém cada cliente de teste ABAIXO do limite, numa janela deslizante (que é mais estrita que
// a janela fixa do servidor). Abaixo do teto, a mensagem sai NA HORA, como sempre; acima, espera a janela
// e sai na mesma ordem em que foi pedida. O limite do servidor não muda, e o teste que prova o limite
// (`robustez.test.ts`) não usa isto.
import { MENSAGENS_POR_SEGUNDO } from "../rooms/contencao.js";

/** 80% do limite do servidor, em qualquer janela de 1 s. */
export const TETO_DO_TESTE = Math.floor(MENSAGENS_POR_SEGUNDO * 0.8);

type ComEnvio = { send: (tipo: string, msg?: unknown) => void };

/** Troca o `send` do cliente por um que respeita o teto. Devolve o mesmo objeto. */
export function comRitmo<T extends ComEnvio>(sdk: T): T {
  const original = sdk.send.bind(sdk);
  const enviados: number[] = [];
  const fila: [string, unknown, boolean][] = [];
  let agendado = false;

  const cabe = (agora: number): boolean => {
    while (enviados.length > 0 && agora - enviados[0] >= 1_000) enviados.shift();
    return enviados.length < TETO_DO_TESTE;
  };
  const escoar = (): void => {
    agendado = false;
    while (fila.length > 0) {
      const agora = performance.now();
      if (!cabe(agora)) {
        agendado = true;
        setTimeout(escoar, Math.max(1, Math.ceil(1_000 - (agora - enviados[0])) + 1));
        return;
      }
      const [tipo, msg, temMsg] = fila.shift()!;
      enviados.push(agora);
      if (temMsg) original(tipo, msg);
      else original(tipo);
    }
  };

  sdk.send = (tipo: string, ...resto: unknown[]) => {
    fila.push([tipo, resto[0], resto.length > 0]);
    if (!agendado) escoar();
  };
  return sdk;
}
