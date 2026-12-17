// A PARTIDA INDIVIDUAL, SALVA O TEMPO TODO (29/11/2026) — liga `useKingGame` ao jogo salvo.
//
//   • cada mudança (carta, trunfo, virada de mão, de qualquer assento) é gravada na hora: recarga, app
//     encerrado, celular bloqueado ou ligação não perdem nada;
//   • PAUSAR volta à Home sem concluir nada; na Home, nenhum bot anda;
//   • TERMINADA, ela fica salva até o Placar Final aparecer inteiro (`resultadoVisto`): se o app fechar
//     antes, a Home oferece "Ver resultado";
//   • ENCERRAR remove só a retomada desta partida, sem criar resultado nem recorde;
//   • "Jogar novamente" é uma partida nova, com id e retomada próprios.
import { useCallback, useRef } from "react";
import { armazenamentoDoDono, type Armazenamento } from "./donoDosSaves.js";
import { registrarSolo } from "../auth/recordes.js";
import { apagarPartida, gravarPartida, lerPartida, type PartidaIndividual } from "./partidaIndividual.js";
import { registrarFimIndividual } from "./xpLocalDasPartidas.js";
import { useKingGame } from "./useKingGame.js";

/**
 * Uma partida NOVA vai ocupar o lugar de um resultado que a pessoa escolheu não ver: o placar dele não
 * aparece mais, mas o recorde dela vale (uma vez só — o registro é idempotente pelo id).
 */
export function guardarRecordeDoResultadoNaoVisto(arm: Armazenamento | null): void {
  const antiga = lerPartida(arm);
  if (antiga?.finished() && antiga.contaParaRecordes) {
    registrarSolo(antiga.idDaPartida, antiga.cumulative()[antiga.humanSeat], new Date().toISOString());
  }
}

export function usePartidaIndividual() {
  // O armazenamento é o da conta que COMEÇOU (ou retomou) a partida, até ela acabar.
  const ligada = useRef<{ p: PartidaIndividual; arm: Armazenamento | null } | null>(null);

  const ligar = useCallback((p: PartidaIndividual, arm: Armazenamento | null, nova: boolean) => {
    if (ligada.current) ligada.current.p.aoMudar = null;
    ligada.current = { p, arm };
    // Conta ainda desconhecida no começo (app recém-atualizado): tenta de novo quando ela aparecer. Sem
    // `substituir`, um jogo que a conta já tenha salvo nunca é trocado por este.
    const l = ligada.current;
    p.aoMudar = () => {
      l.arm ??= armazenamentoDoDono();
      gravarPartida(p, {}, l.arm);
      // XP LOCAL (regra 3): no instante em que as 10 mãos terminam, idempotente pelo id da partida. Menos de 10
      // mãos (ou "Encerrar" antes do fim) nunca chega aqui com a partida terminada: 0 XP, nada gravado.
      if (p.finished()) registrarFimIndividual(p, l.arm);
    };
    if (nova) guardarRecordeDoResultadoNaoVisto(arm);
    gravarPartida(p, { substituir: nova }, arm);
  }, []);

  const g = useKingGame({
    aoComecar: useCallback((p: PartidaIndividual) => ligar(p, armazenamentoDoDono(), true), [ligar]),
    pararOculto: true,
  });
  const { start, goHome } = g;

  /** "Continuar partida" (a mesma mesa, no ponto exato) ou "Ver resultado" (o Placar Final). `false` = o save deixou de valer (nada muda). */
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
    if (l) l.arm ??= armazenamentoDoDono();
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

  /** O Placar Final apareceu inteiro: não há mais o que recuperar desta partida. */
  const resultadoVisto = useCallback(() => {
    const l = ligada.current;
    if (!l?.p.finished()) return;
    l.p.aoMudar = null;
    apagarPartida(l.p, l.arm);
    ligada.current = null;
  }, []);

  return { ...g, continuar, pausarPartida, encerrar, resultadoVisto };
}
