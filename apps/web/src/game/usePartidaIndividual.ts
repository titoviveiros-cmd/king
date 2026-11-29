// A PARTIDA INDIVIDUAL, SALVA O TEMPO TODO (29/11/2026) — liga `useKingGame` ao jogo salvo.
//
//   • cada mudança (carta, trunfo, virada de mão, de qualquer assento) é gravada na hora: recarga, app
//     encerrado, celular bloqueado ou ligação não perdem nada;
//   • PAUSAR volta à Home sem concluir nada; na Home, nenhum bot anda;
//   • terminar ou ENCERRAR remove só a retomada desta partida. Encerrar não cria resultado nem recorde;
//   • "Jogar novamente" é uma partida nova, com id e retomada próprios.
import { useCallback, useRef } from "react";
import { armazenamentoDoDono, type Armazenamento } from "./donoDosSaves.js";
import { apagarPartida, gravarPartida, lerPartida, PartidaIndividual } from "./partidaIndividual.js";
import { useKingGame } from "./useKingGame.js";

export function usePartidaIndividual() {
  // O armazenamento é o da conta que COMEÇOU (ou retomou) a partida, até ela acabar.
  const ligada = useRef<{ p: PartidaIndividual; arm: Armazenamento | null } | null>(null);

  const ligar = useCallback((p: PartidaIndividual, arm: Armazenamento | null, nova: boolean) => {
    if (ligada.current) ligada.current.p.aoMudar = null;
    ligada.current = { p, arm };
    p.aoMudar = () => { if (p.finished()) apagarPartida(p, arm); else gravarPartida(p, {}, arm); };
    gravarPartida(p, { substituir: nova }, arm);
  }, []);

  const g = useKingGame({
    aoComecar: useCallback((p: PartidaIndividual) => ligar(p, armazenamentoDoDono(), true), [ligar]),
    pararOculto: true,
  });
  const { start, goHome } = g;

  /** "Continuar partida": a mesma mesa, no ponto exato. `false` = o save deixou de valer (nada muda). */
  const continuar = useCallback((): boolean => {
    const arm = armazenamentoDoDono();
    const p = lerPartida(arm);
    if (!p) return false;
    ligar(p, arm, false);
    start(p.config.avatar, () => p);
    return true;
  }, [ligar, start]);

  /** Pausa. `false` = não ficou salva neste aparelho: a pessoa continua na Mesa e é avisada. */
  const pausarPartida = useCallback((): boolean => {
    const l = ligada.current;
    if (!l || !gravarPartida(l.p, {}, l.arm)) return false;
    l.p.aoMudar = null;
    ligada.current = null;
    goHome();
    return true;
  }, [goHome]);

  /** Encerra de vez: a retomada desta partida sai, sem resultado, recorde ou XP. */
  const encerrar = useCallback(() => {
    const l = ligada.current;
    if (l) {
      l.p.aoMudar = null;
      apagarPartida(l.p, l.arm);
      ligada.current = null;
    }
    goHome();
  }, [goHome]);

  return { ...g, continuar, pausarPartida, encerrar };
}
