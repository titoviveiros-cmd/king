// SÓ PARA TESTE: inicia o torneio com a chave e os nomes que a semente dá (o mesmo elenco, a mesma chave).
// Produção usa `iniciar` do coordenador, com o sorteio do sistema, e nunca importa este arquivo.
import { iniciar as iniciarDoServidor, sorteioDaSemente, type TorneioOnline } from "../torneio/coordenador.js";

export const iniciar = (t: TorneioOnline, playerId: string, agora: number): ReturnType<typeof iniciarDoServidor> =>
  iniciarDoServidor(t, playerId, agora, sorteioDaSemente(t.semente));
