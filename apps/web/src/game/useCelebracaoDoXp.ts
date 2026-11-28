// QUANDO CELEBRAR O XP (28/11/2026). A decisão é tomada UMA vez por lançamento:
//   • crédito confirmado e positivo + progresso relido + conta conhecida → reserva a celebração;
//   • reservou agora → anima, e a subida de nível (se houve) abre sozinha uma vez;
//   • já estava reservada (recarga, outra aba, reenvio) → nada anima: o bloco estático de antes;
//   • sem crédito no fim das tentativas → a partida fica PENDENTE para a Home; confirmado → sai.
// Os itens que a subida liberou são marcados como celebrados no MESMO armazenamento da vitrine, para a
// Home não celebrá-los de novo.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { marcarCelebrados } from "../auth/cosmeticos.js";
import type { ProgressoDoJogador, LeitorDeProgresso } from "../auth/progresso.js";
import {
  desbloqueiosDaSubida, esquecerPendente, lembrarPendente, pendentes, reservarCelebracao, resultadoDaPartida, subiuDeNivel,
  type ResultadoDoXp,
} from "./celebracaoDoXp.js";
import { buscarXpDaPartida, type FaseDoXp, type XpDaPartida } from "./xpDaPartida.js";

export interface CelebracaoDoXp {
  resultado: ResultadoDoXp | null;
  /** Esta tela é a que celebra (primeira vez deste lançamento aqui). */
  animar: boolean;
  subiu: boolean;
  subidaAberta: boolean;
  abrirSubida: () => void;
  fecharSubida: () => void;
}

function marcarItensDaSubida(r: ResultadoDoXp): void {
  const itens = desbloqueiosDaSubida(r);
  if (itens.length) marcarCelebrados(r.conta, itens.map((i) => i.id));
}

export function useCelebracaoDoXp(xp: XpDaPartida | null, matchId: string | undefined, fase: FaseDoXp): CelebracaoDoXp {
  const resultado = useMemo(() => resultadoDaPartida(xp, matchId), [xp, matchId]);
  const decidido = useRef<string | null>(null);
  const [animar, setAnimar] = useState(false);
  const [subidaAberta, setSubidaAberta] = useState(false);

  useEffect(() => {
    if (!matchId) return;
    if (fase === "nao-confirmado") lembrarPendente(matchId);
    else if (fase === "confirmado") esquecerPendente(matchId);
  }, [fase, matchId]);

  useEffect(() => {
    if (!resultado || decidido.current === resultado.referencia) return;
    decidido.current = resultado.referencia;
    if (!reservarCelebracao(resultado.conta, resultado.referencia)) return;
    setAnimar(true);
    if (subiuDeNivel(resultado)) {
      marcarItensDaSubida(resultado);
      setSubidaAberta(true);
    }
  }, [resultado]);

  return {
    resultado,
    animar,
    subiu: !!resultado && subiuDeNivel(resultado),
    subidaAberta,
    abrirSubida: useCallback(() => setSubidaAberta(true), []),
    fecharSubida: useCallback(() => setSubidaAberta(false), []),
  };
}

/**
 * NA HOME: o crédito que chegou DEPOIS do Placar Final (ou com o app fechado). Para cada partida
 * pendente deste aparelho, relê o crédito pelo leitor oficial — sob a sessão de agora — e celebra
 * UMA (a mais recente com crédito não celebrado). Uma leitura por pendência, por visita à Home.
 */
export function useXpQueChegouDepois(
  leitor: Pick<LeitorDeProgresso, "creditoDaPartida" | "meuProgresso"> | null, progresso: ProgressoDoJogador | null, ativo: boolean,
): { resultado: ResultadoDoXp | null; fechar: () => void } {
  const [resultado, setResultado] = useState<ResultadoDoXp | null>(null);
  useEffect(() => {
    if (!ativo || !leitor || !progresso?.playerId) return;
    const lista = pendentes();
    if (!lista.length) return;
    let cancelado = false;
    void (async () => {
      for (const matchId of [...lista].reverse()) {
        // Uma tentativa só (sem esperas): a Home não fica perguntando.
        const r = await buscarXpDaPartida(leitor, matchId, { cancelado: () => cancelado, esperas: [0] });
        if (cancelado) return;
        if (!r) continue; // segue pendente (crédito ainda não chegou, ou é de outra conta)
        esquecerPendente(matchId);
        const res = resultadoDaPartida(r, matchId);
        if (res && reservarCelebracao(res.conta, res.referencia)) {
          // DEPOIS, o progresso de agora pode já somar outras partidas: a quantidade ganha é exata, mas
          // atribuir uma subida de nível a ESTA partida não seria seguro — mostra o nível atual, sem
          // "A → B" (os itens liberados, se houver, a vitrine da Home já celebra pelo nível).
          setResultado({ ...res, nivelAntes: res.nivelDepois, xpNoNivelAntes: null });
          return;
        }
      }
    })();
    return () => { cancelado = true; };
  }, [leitor, progresso?.playerId, ativo]);
  return { resultado, fechar: useCallback(() => setResultado(null), []) };
}
