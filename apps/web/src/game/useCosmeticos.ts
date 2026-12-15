// OS COSMÉTICOS NA HOME (Entrega B) — lidos quando o progresso chega, e só então.
//
// Nada aqui segura a Home: a leitura corre ao lado, e falha = sem vitrine (`disponivel: false`), com
// o jogo exatamente como antes. O nível é o de `meu_progresso`, o MESMO que o banco usa para recusar.
import { useCallback, useEffect, useRef, useState } from "react";
import type { ProgressoDoJogador } from "../auth/progresso.js";
import {
  aplicarBaralho, baralhoQueVale, guardarMesa, itemDaToalha, lembrarNivel, marcarCelebrados, paraCelebrar, toalhaEquipada,
  type CosmeticosDoJogador, type Equipados, type ItemDoCatalogo, type ItemId,
} from "../auth/cosmeticos.js";

export interface CosmeticosDaHome {
  /** A vitrine existe (sessão + tabela + leitura ok)? Sem ela, nenhum botão aparece. */
  disponivel: boolean;
  nivel: number;
  equipados: Equipados | null;
  /** Um pedido ao banco em andamento: os botões esperam. */
  ocupado: boolean;
  aviso: string | null;
  /** Itens recém-liberados, a celebrar AGORA. Vazio = nada a mostrar. Ainda NÃO marcados como vistos: quem os mostra os marca. */
  celebrar: ItemDoCatalogo[];
  equipar(item: ItemId, equipado: boolean): Promise<void>;
  /** Marca como vistos e tira da lista só estes itens (sem argumento: todos). */
  dispensarCelebracao(ids?: readonly ItemId[]): void;
}

/** O que vale NESTE aparelho: o baralho e a mesa (contra os bots) equipados, se o nível alcança. */
function aplicarNoAparelho(e: Equipados, nivel: number): void {
  aplicarBaralho(baralhoQueVale(e, nivel));
  const t = toalhaEquipada(e);
  guardarMesa(nivel >= itemDaToalha(t).nivel ? t : "imperial");
}

export function useCosmeticos(api: CosmeticosDoJogador | null, progresso: ProgressoDoJogador | null): CosmeticosDaHome {
  const [equipados, setEquipados] = useState<Equipados | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [celebrar, setCelebrar] = useState<ItemDoCatalogo[]>([]);
  const nivel = progresso?.nivel ?? 1;
  const conta = progresso?.playerId ?? "conta";
  const vivo = useRef(true);
  useEffect(() => () => { vivo.current = false; }, []);

  useEffect(() => {
    if (!api || !progresso) { setEquipados(null); return; }
    lembrarNivel(progresso.nivel, progresso.xpTotal);
    let cancelado = false;
    void api.meus().then((e) => {
      if (cancelado) return;
      setEquipados(e);
      if (!e) return; // vitrine indisponível: o baralho guardado neste aparelho fica como estava
      aplicarNoAparelho(e, progresso.nivel);
      // UMA VEZ POR ITEM, e só quando a tela que o mostra ABRE DE VERDADE (`useVitrineEPainelDaHome` marca): reabrir
      // a Home, reconectar ou fechar o app no meio da celebração não a repete — mas um painel que ficou atrás de
      // outro, ou da busca do crédito, não gasta o item sem ninguém ter visto (30/11/2026).
      const novos = paraCelebrar(progresso.nivel, progresso.playerId ?? "conta");
      if (novos.length > 0) setCelebrar(novos);
    }, () => { if (!cancelado) setEquipados(null); });
    return () => { cancelado = true; };
  }, [api, progresso]);

  const equipar = useCallback(async (item: ItemId, sim: boolean) => {
    if (!api || ocupado) return;
    setOcupado(true);
    setAviso(null);
    const r = await api.equipar(item, sim);
    if (!vivo.current) return;
    setOcupado(false);
    if (r.ok) {
      setEquipados(r.equipados);
      aplicarNoAparelho(r.equipados, nivel);
      return;
    }
    setAviso(r.motivo === "nivel"
      ? "Este item ainda não foi liberado para a sua conta."
      : "Não foi possível salvar agora. Tente de novo em instantes.");
  }, [api, ocupado, nivel]);

  const dispensarCelebracao = useCallback((ids?: readonly ItemId[]) => {
    const alvo = ids ?? celebrar.map((i) => i.id);
    marcarCelebrados(conta, alvo);
    setCelebrar((atuais) => atuais.filter((i) => !alvo.includes(i.id)));
  }, [conta, celebrar]);

  return {
    disponivel: equipados !== null, nivel, equipados, ocupado, aviso,
    celebrar: equipados !== null ? celebrar : [], equipar, dispensarCelebracao,
  };
}
