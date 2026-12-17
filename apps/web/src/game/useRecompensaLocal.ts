// A RECOMPENSA DO XP LOCAL no Placar Final da partida individual (regra 3, 07/12/2026).
//
// O crédito local já foi (ou é, agora) gravado de forma idempotente por `registrarFimIndividual`; este hook só
// decide se a SEQUÊNCIA aparece: uma vez por partida, marcada como vista no instante em que abre. Recarregar,
// reabrir o app ou "Ver resultado" de novo não a repete — e também não credita de novo.
import { useEffect, useState } from "react";
import { armazenamentoDoDono } from "./donoDosSaves.js";
import { PartidaIndividual } from "./partidaIndividual.js";
import type { LeituraDaPartida } from "./leituraDaPartida.js";
import { recompensaLocal, type RecompensaDaPartida } from "./recompensaDoXp.js";
import { marcarXpLocalVisto } from "./xpLocal.js";
import { registrarFimIndividual } from "./xpLocalDasPartidas.js";

export function useRecompensaLocalDaPartida(game: LeituraDaPartida, ativo: boolean): RecompensaDaPartida | null {
  const [r, setR] = useState<RecompensaDaPartida | null>(null);
  useEffect(() => {
    if (!ativo || !(game instanceof PartidaIndividual)) return;
    const arm = armazenamentoDoDono();
    const reg = registrarFimIndividual(game, arm);
    if (reg.tipo !== "creditado" && reg.tipo !== "ja-creditado") return;
    if (!reg.lancamento || (reg.tipo === "ja-creditado" && reg.lancamento.visto)) return;
    const rec = recompensaLocal(reg);
    if (!rec) return;
    marcarXpLocalVisto(reg.lancamento.id, arm);
    setR(rec);
  }, [game, ativo]);
  return r;
}
