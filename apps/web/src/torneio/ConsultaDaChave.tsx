// A CHAVE POR CIMA DA PARTIDA (mini-torneio contra bots) — consulta, não pausa.
//
// É a mesma experiência do mini-torneio online (`ConsultaDaChave` de `online/ModoTorneioOnline.tsx`,
// commit d950fa6): o mesmo botão "🏆 Chave" da Mesa, o mesmo painel por cima, "Voltar ao jogo",
// Escape, foco preso e devolvido ao 🏆, teclado que não chega ao leque por baixo. Muda só a fonte:
// aqui a chave é a `Chave` do torneio solo, lida do MESMO `Torneio` em memória que a tela da chave
// usa — nada é recalculado, gravado ou pedido.
//
// O QUE ELA NÃO FAZ, de propósito:
//   • não pausa nada — a Mesa segue montada por baixo e os bots continuam jogando até chegar a vez
//     de quem consulta, exatamente como sem o painel;
//   • não toca no prazo de ausência — a página continua VISÍVEL, então o pulso de presença segue o
//     relógio de sempre (o painel não esconde a página, não a "mostra de novo" e não renova nada
//     sozinho);
//   • não grava o save nem mexe no "em partida";
//   • não mostra carta nenhuma: só nomes, bichos, estado das mesas e, nas ENCERRADAS, os pontos e
//     quem avançou — o que a tela da chave já mostra.
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { sfxTap } from "../audio/sounds.js";
import { Chave } from "./Chave.js";
import { FORMATOS } from "./formatos.js";
import type { Torneio } from "./orquestrador.js";

/** O aviso fixo: a partida não espera por quem está olhando a chave (os bots seguem jogando). */
export const AVISO_DA_CONSULTA_SOLO = "A partida continua por baixo: os adversários jogam até chegar a sua vez.";

export function ConsultaDaChave({ torneio, atual, onFechar }: {
  torneio: Torneio;
  /** A mesa que a pessoa está jogando AGORA, em destaque. */
  atual: string;
  onFechar: () => void;
}) {
  const caixa = useRef<HTMLDivElement>(null);
  const voltar = useRef<HTMLButtonElement>(null);
  const fechar = useRef(onFechar);
  fechar.current = onFechar;

  useEffect(() => {
    const quemAbriu = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    voltar.current?.focus();
    caixa.current?.querySelector(".tn-mesa-agora")?.scrollIntoView?.({ block: "nearest", inline: "nearest" });

    // Na CAPTURA: a Mesa por baixo escuta o `window` e jogaria carta com Enter/setas. Tab, Enter e
    // Espaço seguem valendo nos próprios botões do painel (ação padrão do navegador).
    const teclas = (ev: KeyboardEvent) => {
      ev.stopPropagation();
      if (ev.key === "Escape") { ev.preventDefault(); fechar.current(); return; }
      if (ev.key !== "Tab" || !caixa.current) return;
      const focaveis = [...caixa.current.querySelectorAll<HTMLElement>("button, [tabindex]:not([tabindex='-1'])")];
      if (!focaveis.length) return;
      const [primeiro, ultimo] = [focaveis[0], focaveis[focaveis.length - 1]];
      const dentro = caixa.current.contains(document.activeElement);
      if (ev.shiftKey && (document.activeElement === primeiro || !dentro)) { ev.preventDefault(); ultimo.focus(); }
      else if (!ev.shiftKey && (document.activeElement === ultimo || !dentro)) { ev.preventDefault(); primeiro.focus(); }
    };
    window.addEventListener("keydown", teclas, true);
    return () => {
      window.removeEventListener("keydown", teclas, true);
      if (quemAbriu?.isConnected) quemAbriu.focus();
    };
  }, []);

  const sair = () => { sfxTap(); fechar.current(); };
  const painel = (
    <div className="tn-consulta-scrim" onClick={sair}>
      <div
        ref={caixa}
        className="tn-consulta"
        role="dialog"
        aria-modal="true"
        aria-labelledby="tn-consulta-titulo"
        onClick={(ev) => ev.stopPropagation()}
      >
        <div className="tn-consulta-topo">
          <h2 id="tn-consulta-titulo">🏆 Chave {FORMATOS[torneio.formato].doNome}</h2>
          <button ref={voltar} className="btn gold tn-consulta-voltar" onClick={sair}>Voltar ao jogo</button>
        </div>
        <p className="tn-consulta-aviso">{AVISO_DA_CONSULTA_SOLO}</p>
        <Chave torneio={torneio} atual={atual} />
      </div>
    </div>
  );
  return typeof document === "undefined" ? painel : createPortal(painel, document.body);
}
