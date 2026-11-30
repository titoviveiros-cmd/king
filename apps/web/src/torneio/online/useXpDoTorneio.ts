// O XP DO TORNEIO ONLINE (29/11/2026) — só leitura, só o crédito oficial, só com a política LIGADA.
//
// A CHAVE É DO SERVIDOR: ele só manda o `torneioId` (em `TORNEIO_VOCE`) com a política de XP ligada.
// Sem o id — como hoje — nada aqui consulta o banco, guarda pendência ou mostra alguma coisa.
//
//   • DURANTE o torneio, o id fica PENDENTE neste aparelho. O crédito só existe no fim oficial, e quem
//     foi eliminado costuma ir embora antes: na volta à Home, ela relê o crédito e celebra uma vez;
//   • NO PÓDIO, o crédito é buscado e celebrado junto com ele (`useXpNoPodio`, montado só com o pódio
//     na tela: quem ainda está no Placar da final não gasta a celebração sem vê-la);
//   • interrompido, ou saída definitiva: a pendência sai. Crédito ZERO ou ausente: nada aparece.
import { useEffect, useMemo, useState } from "react";
import type { LeitorDeProgresso } from "../../auth/progresso.js";
import { resultadoDoTorneio, torneiosPendentes } from "../../game/celebracaoDoXp.js";
import { useCelebracaoDoResultado, type CelebracaoDoXp } from "../../game/useCelebracaoDoXp.js";
import { leitorComoDePartida, useXpDaPartida } from "../../game/xpDaPartida.js";

/** Guarda (ou tira) a pendência do torneio em que a pessoa está. Não lê banco nenhum. */
export function usePendenciaDoTorneio(torneioId: string | undefined, status: string | undefined, saiuDeVez: boolean): void {
  useEffect(() => {
    if (!torneioId) return;
    if (saiuDeVez || status === "interrompido") torneiosPendentes.esquecer(torneioId);
    else if (status === "andamento") torneiosPendentes.lembrar(torneioId);
  }, [torneioId, status, saiuDeVez]);
}

/** Quanto o pódio fica sozinho na tela antes de o painel da subida de nível abrir (a festa dura ~5 s). */
export const PAUSA_DO_PODIO_MS = 4_000;

export function useXpNoPodio(torneioId: string | undefined, leitor: LeitorDeProgresso | null): CelebracaoDoXp {
  const deTorneio = useMemo(() => (leitor ? leitorComoDePartida(leitor) : null), [leitor]);
  const busca = useXpDaPartida(torneioId, deTorneio);
  const resultado = useMemo(() => resultadoDoTorneio(busca.xp, torneioId), [busca.xp, torneioId]);
  const celebracao = useCelebracaoDoResultado(resultado, torneioId, busca.fase, torneiosPendentes);
  const [podioVisto, setPodioVisto] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setPodioVisto(true), PAUSA_DO_PODIO_MS);
    return () => clearTimeout(id);
  }, []);
  return { ...celebracao, subidaAberta: celebracao.subidaAberta && podioVisto };
}
