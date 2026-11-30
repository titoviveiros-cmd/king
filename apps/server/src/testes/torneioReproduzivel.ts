// SÓ PARA TESTE: inicia o torneio com a chave e os nomes que a semente dá (o mesmo elenco, a mesma chave).
// Produção usa `iniciar` do coordenador, com o sorteio do sistema, e nunca importa este arquivo.
import {
  confirmar, criarTorneio, iniciar as iniciarDoServidor, inscrever, mesasDaFase, sorteioDaSemente, type TorneioOnline,
} from "../torneio/coordenador.js";

export const iniciar = (t: TorneioOnline, playerId: string, agora: number): ReturnType<typeof iniciarDoServidor> =>
  iniciarDoServidor(t, playerId, agora, sorteioDaSemente(t.semente));

/** Uma semente que põe os humanos, na ordem de entrada, cada um numa mesa inicial diferente. */
export function sementeComHumanosSeparados(formato: "mini16" | "copa32", humanos: number): number {
  for (let s = 1; s < 10_000; s++) {
    const t = criarTorneio({ id: "x", codigo: "000000", formato, agora: 0, semente: s });
    for (let i = 0; i < humanos; i++) { inscrever(t, { playerId: `p${i}` }); confirmar(t, `p${i}`, true); }
    iniciar(t, "p0", 0);
    if (mesasDaFase(t, 0).every((m) => m.assentos.filter((id) => id < humanos).length <= 1)) return s;
  }
  throw new Error("semente não encontrada");
}
