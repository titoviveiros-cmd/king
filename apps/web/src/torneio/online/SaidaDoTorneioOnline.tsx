// "SAIR DO TORNEIO?" — o painel de saída do mini-torneio ONLINE (decisão do dono, 27/11/2026).
//
// Três escolhas, e nenhuma pausa coletiva:
//   A. CONTINUAR JOGANDO (já focado; Escape e toque fora = esta);
//   B. AUSENTAR-ME TEMPORARIAMENTE: um bot joga por você e você pode voltar em até 5 minutos — quem
//      conta o tempo é o SERVIDOR; a jogada do bot não conta como sua;
//   C. ABANDONAR DEFINITIVAMENTE: pede uma SEGUNDA confirmação; o bot assume de vez, sem volta; os
//      outros seguem jogando, e a chave continua consultável.
//
// Mesma mecânica do painel do torneio individual (`ConfirmarSaida`): por cima da tela, que segue
// montada; teclado preso no diálogo (na captura, para Enter/setas não jogarem carta por baixo); foco
// devolvido a quem abriu.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { sfxTap } from "../../audio/sounds.js";

export const PERGUNTA_DE_SAIDA_ONLINE = "Sair do torneio?";
export const EXPLICACAO_DE_SAIDA_ONLINE =
  "Ausentar-me: um bot joga por você e você pode voltar em até 5 minutos — o servidor conta o tempo. Abandonar: um bot assume o seu lugar de vez, sem volta; os outros continuam jogando.";
export const PERGUNTA_DE_ABANDONO = "Abandonar o torneio de vez?";
export const EXPLICACAO_DE_ABANDONO =
  "Um bot assume o seu lugar até o fim e você não poderá voltar a este torneio. Os outros participantes seguem jogando normalmente. As jogadas do bot não contam como suas.";

export function SaidaDoTorneioOnline({ onFicar, onAusentar, onAbandonar }: {
  onFicar: () => void;
  onAusentar: () => void;
  onAbandonar: () => void;
}) {
  const [confirmando, setConfirmando] = useState(false);
  const caixa = useRef<HTMLDivElement>(null);
  const principal = useRef<HTMLButtonElement>(null);
  const fechar = useRef(onFicar);
  fechar.current = onFicar;

  // Cada passo abre com a opção SEGURA focada ("Continuar jogando" / "Não, voltar").
  useEffect(() => { principal.current?.focus(); }, [confirmando]);

  useEffect(() => {
    const quemAbriu = document.activeElement instanceof HTMLElement ? document.activeElement : null;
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
        className="tn-consulta tn-saida tno-saida"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="tno-saida-titulo"
        aria-describedby="tno-saida-texto"
        onClick={(ev) => ev.stopPropagation()}
      >
        {!confirmando ? (
          <>
            <h2 id="tno-saida-titulo">{PERGUNTA_DE_SAIDA_ONLINE}</h2>
            <p id="tno-saida-texto" className="tn-consulta-aviso">{EXPLICACAO_DE_SAIDA_ONLINE}</p>
            <div className="tn-saida-botoes">
              <button ref={principal} className="btn gold" onClick={() => { sfxTap(); fechar.current(); }}>Continuar jogando</button>
              <button className="btn violet" onClick={() => { sfxTap(); onAusentar(); }}>Ausentar-me (volto em até 5 min)</button>
              <button className="btn ghost" onClick={() => { sfxTap(); setConfirmando(true); }}>Abandonar o torneio</button>
            </div>
          </>
        ) : (
          <>
            <h2 id="tno-saida-titulo">{PERGUNTA_DE_ABANDONO}</h2>
            <p id="tno-saida-texto" className="tn-consulta-aviso">{EXPLICACAO_DE_ABANDONO}</p>
            <div className="tn-saida-botoes">
              <button ref={principal} className="btn gold" onClick={() => { sfxTap(); setConfirmando(false); }}>Não, voltar</button>
              <button className="btn ghost tno-abandonar" onClick={() => { sfxTap(); onAbandonar(); }}>Sim, abandonar de vez</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
  return typeof document === "undefined" ? painel : createPortal(painel, document.body);
}
