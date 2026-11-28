// "SAIR DA PARTIDA?" — só no mini-torneio contra bots.
//
// Desde 27/11/2026 sair no meio da partida do torneio tem consequência (decisão do dono): os
// adversários CONCLUEM a partida pelas regras do KING, o resultado vale para a chave e a próxima mesa
// espera a pessoa voltar. Um toque sem querer no "Sair" ou no VOLTAR do Android não pode entregar a
// partida sem a pessoa saber — por isso a pergunta, com "Continuar jogando" já focado.
//
// A mesma mecânica do painel da chave (`ConsultaDaChave`): por cima da Mesa, que segue montada; o
// teclado é do diálogo (na CAPTURA, para Enter/setas não jogarem carta por baixo); Escape = continuar
// jogando; foco preso e devolvido a quem abriu.
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { sfxTap } from "../audio/sounds.js";

export const PERGUNTA_DE_SAIDA = "Sair da partida?";
export const EXPLICACAO_DE_SAIDA =
  "Pausar: a partida fica salva exatamente como está e você continua depois, sem prazo. Sair: os adversários terminam esta partida por você, pelas regras do KING, e o resultado vale para a chave.";

export function ConfirmarSaida({ onFicar, onPausar, onSair }: { onFicar: () => void; onPausar?: () => void; onSair: () => void }) {
  const caixa = useRef<HTMLDivElement>(null);
  const ficar = useRef<HTMLButtonElement>(null);
  const fechar = useRef(onFicar);
  fechar.current = onFicar;

  useEffect(() => {
    const quemAbriu = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    ficar.current?.focus();
    const teclas = (ev: KeyboardEvent) => {
      ev.stopPropagation();
      if (ev.key === "Escape") { ev.preventDefault(); fechar.current(); return; }
      if (ev.key !== "Tab" || !caixa.current) return;
      const focaveis = [...caixa.current.querySelectorAll<HTMLElement>("button")];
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

  const painel = (
    <div className="tn-consulta-scrim" onClick={() => { sfxTap(); fechar.current(); }}>
      <div
        ref={caixa}
        className="tn-consulta tn-saida"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="tn-saida-titulo"
        aria-describedby="tn-saida-texto"
        onClick={(ev) => ev.stopPropagation()}
      >
        <h2 id="tn-saida-titulo">{PERGUNTA_DE_SAIDA}</h2>
        <p id="tn-saida-texto" className="tn-consulta-aviso">{EXPLICACAO_DE_SAIDA}</p>
        <div className="tn-saida-botoes">
          <button ref={ficar} className="btn gold" onClick={() => { sfxTap(); fechar.current(); }}>Continuar jogando</button>
          {/* PAUSAR (27/11/2026): volta à Home SEM concluir nada — o "Continuar mini-torneio" traz a mesma mesa. */}
          {onPausar && <button className="btn violet" onClick={() => { sfxTap(); onPausar(); }}>Pausar e continuar depois</button>}
          <button className="btn ghost" onClick={() => { sfxTap(); onSair(); }}>Sair (os bots terminam)</button>
        </div>
      </div>
    </div>
  );
  return typeof document === "undefined" ? painel : createPortal(painel, document.body);
}
