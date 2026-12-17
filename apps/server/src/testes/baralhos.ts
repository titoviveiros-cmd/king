// SÓ PARA TESTE: baralhos reproduzíveis. Produção usa `match/baralho.ts` e nunca importa este arquivo.
import { baralhoDaSemente, type FonteDeBaralhos } from "@king/engine";

/** Uma fonte que repete, mão a mão, as cartas que a semente dá ao motor. Uma fonte por partida. */
export function baralhosDaSemente(semente: number): FonteDeBaralhos {
  let mao = 0;
  return () => baralhoDaSemente(semente >>> 0, ++mao);
}
