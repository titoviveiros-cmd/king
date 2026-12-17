// A VITRINE DE ITENS E O PAINEL DO NÍVEL NA HOME (30/11/2026) — quem aparece, e quando um item vira "visto".
//
// Na Home podem chegar juntos (a) os itens novos que o nível atual liberou (a vitrine "NOVO ITEM DESBLOQUEADO!") e
// (b) o painel "SUBIU DE NÍVEL" de um crédito que chegou depois, que lista os MESMOS itens. Regras:
//   • NUNCA os dois repetem o mesmo item: os itens que o painel mostra saem da vitrine; a vitrine espera a busca do
//     crédito (com teto) e vai ANTES do painel (um por vez);
//   • um item só é marcado como visto quando a tela que o mostra ABRE DE VERDADE: a vitrine marca os dela quando
//     aparece; o painel marca os dele quando aparece. Atrás de outra tela (a vitrine de itens, a conta, os recordes),
//     ou durante a busca, nada é marcado: quem sai do app nesse intervalo ainda os vê na próxima visita.
import { useCallback, useEffect, useState } from "react";
import { marcarCelebrados, type CosmeticosDoJogador, type ItemDoCatalogo, type ItemId } from "../auth/cosmeticos.js";
import type { LeitorDeProgresso, ProgressoDoJogador } from "../auth/progresso.js";
import { desbloqueiosDaSubida, type ResultadoDoXp } from "./celebracaoDoXp.js";
import { useXpQueChegouDepois } from "./useCelebracaoDoXp.js";
import { useCosmeticos, type CosmeticosDaHome } from "./useCosmeticos.js";
import { useMeuProgresso } from "./useMeuProgresso.js";

export interface VitrineEPainelDaHome {
  /** Os itens que a vitrine anuncia AGORA (vazio: não há vitrine na tela). */
  itensDaVitrine: ItemDoCatalogo[];
  /** O painel do nível que abre AGORA (`null`: não há painel na tela). */
  painel: ResultadoDoXp | null;
  /** Fecha a vitrine (ou leva aos itens): os itens dela ficam vistos. */
  dispensarVitrine(): void;
  /** Fecha o painel: os itens dele ficam vistos e ele não volta. */
  fecharPainel(): void;
}

export function useVitrineEPainelDaHome(
  celebrar: readonly ItemDoCatalogo[], conta: string,
  xp: { resultado: ResultadoDoXp | null; buscando: boolean; fechar: () => void },
  bloqueado: boolean,
  dispensar: (ids: readonly ItemId[]) => void,
): VitrineEPainelDaHome {
  const [vistosNoPainel, setVistosNoPainel] = useState<readonly string[]>([]);
  const itensDoPainel: ItemId[] = xp.resultado ? desbloqueiosDaSubida(xp.resultado).map((i) => i.id) : [];
  const novos = xp.buscando ? [] : celebrar.filter((i) => !itensDoPainel.includes(i.id) && !vistosNoPainel.includes(i.id));
  const itensDaVitrine = bloqueado ? [] : novos;
  const painel = !bloqueado && novos.length === 0 ? xp.resultado : null;

  // marca no instante em que a tela abre de verdade (e só então)
  const chaveDaVitrine = itensDaVitrine.map((i) => i.id).join(",");
  useEffect(() => {
    if (chaveDaVitrine) marcarCelebrados(conta, itensDaVitrine.map((i) => i.id));
  }, [chaveDaVitrine, conta]); // eslint-disable-line react-hooks/exhaustive-deps -- a chave já resume a lista
  const chaveDoPainel = painel ? `${painel.conta}|${painel.referencia}|${itensDoPainel.join(",")}` : "";
  useEffect(() => {
    if (painel && itensDoPainel.length) marcarCelebrados(painel.conta, itensDoPainel);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a chave já resume o painel e os itens
  }, [chaveDoPainel]);

  const dispensarVitrine = useCallback(() => dispensar(itensDaVitrine.map((i) => i.id)), [dispensar, chaveDaVitrine]); // eslint-disable-line react-hooks/exhaustive-deps
  const fecharPainel = useCallback(() => {
    setVistosNoPainel((v) => [...v, ...itensDoPainel]);
    xp.fechar();
  }, [xp, chaveDoPainel]); // eslint-disable-line react-hooks/exhaustive-deps
  return { itensDaVitrine, painel, dispensarVitrine, fecharPainel };
}

/**
 * O QUE A HOME LÊ E CELEBRA, de ponta a ponta (a mesma ligação que o `App` usa): o progresso da conta, os itens da
 * coroa, o crédito que chegou depois e quem aparece primeiro. `bloqueado`: há outra tela por cima.
 */
export function useCelebracoesDaHome(
  leitor: LeitorDeProgresso | null, itens: CosmeticosDoJogador | null, naHome: boolean, bloqueado: boolean,
): { progresso: ProgressoDoJogador | null; cosmeticos: CosmeticosDaHome; vitrinePainel: VitrineEPainelDaHome } {
  const progresso = useMeuProgresso(leitor, naHome);
  const cosmeticos = useCosmeticos(itens, progresso);
  const xpDepois = useXpQueChegouDepois(leitor, progresso, naHome);
  const vitrinePainel = useVitrineEPainelDaHome(cosmeticos.celebrar, progresso?.playerId ?? "conta", xpDepois, bloqueado, cosmeticos.dispensarCelebracao);
  return { progresso, cosmeticos, vitrinePainel };
}
