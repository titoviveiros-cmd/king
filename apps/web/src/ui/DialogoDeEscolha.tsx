// O DIÁLOGO DE ESCOLHA — o padrão visual do "Sair da partida?" do mini-torneio (aprovado em
// 27/11/2026), agora de todos: saída do mini-torneio, saída da partida individual e a pergunta da Home
// antes de substituir um jogo salvo.
//
// Por cima da tela, que segue montada. O teclado é do diálogo (na CAPTURA, para Enter e setas não
// jogarem carta por baixo); Escape e o toque fora = `onCancelar`, sempre a opção que não perde nada; o
// foco nasce na PRIMEIRA opção, fica preso no diálogo e volta para quem abriu.
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { sfxTap } from "../audio/sounds.js";
import "./dialogoDeEscolha.css";

export interface OpcaoDoDialogo {
  rotulo: string;
  /** gold = a principal e segura; violet = a alternativa; ghost = a que encerra ou substitui. */
  tom: "gold" | "violet" | "ghost";
  onClick: () => void;
}

export function DialogoDeEscolha({ id, titulo, texto, opcoes, onCancelar }: {
  /** Prefixo dos ids do título e do texto. Trocar a `key` junto com o conteúdo refaz o foco. */
  id: string;
  titulo: string;
  texto: string;
  opcoes: readonly OpcaoDoDialogo[];
  onCancelar: () => void;
}) {
  const caixa = useRef<HTMLDivElement>(null);
  const primeira = useRef<HTMLButtonElement>(null);
  const cancelar = useRef(onCancelar);
  cancelar.current = onCancelar;

  useEffect(() => {
    const quemAbriu = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    primeira.current?.focus();
    const teclas = (ev: KeyboardEvent) => {
      ev.stopPropagation();
      if (ev.key === "Escape") { ev.preventDefault(); cancelar.current(); return; }
      if (ev.key !== "Tab" || !caixa.current) return;
      const focaveis = [...caixa.current.querySelectorAll<HTMLElement>("button")];
      if (!focaveis.length) return;
      const [inicio, fim] = [focaveis[0], focaveis[focaveis.length - 1]];
      const dentro = caixa.current.contains(document.activeElement);
      if (ev.shiftKey && (document.activeElement === inicio || !dentro)) { ev.preventDefault(); fim.focus(); }
      else if (!ev.shiftKey && (document.activeElement === fim || !dentro)) { ev.preventDefault(); inicio.focus(); }
    };
    window.addEventListener("keydown", teclas, true);
    return () => {
      window.removeEventListener("keydown", teclas, true);
      if (quemAbriu?.isConnected) quemAbriu.focus();
    };
  }, []);

  const painel = (
    <div className="tn-consulta-scrim" onClick={() => { sfxTap(); cancelar.current(); }}>
      <div
        ref={caixa}
        className="tn-consulta tn-saida"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={`${id}-titulo`}
        aria-describedby={`${id}-texto`}
        onClick={(ev) => ev.stopPropagation()}
      >
        <h2 id={`${id}-titulo`}>{titulo}</h2>
        <p id={`${id}-texto`} className="tn-consulta-aviso">{texto}</p>
        <div className="tn-saida-botoes">
          {opcoes.map((o, i) => (
            <button key={o.rotulo} ref={i === 0 ? primeira : undefined} className={`btn ${o.tom}`} onClick={() => { sfxTap(); o.onClick(); }}>
              {o.rotulo}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
  return typeof document === "undefined" ? painel : createPortal(painel, document.body);
}
