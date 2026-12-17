// O CÓDIGO QUE SE COPIA COM UM TOQUE — sala comum e torneio online. O próprio código é o botão, com um ícone
// pequeno. Copia SÓ o código (o convite com link é o "Convidar") e responde no mesmo lugar, sem modal.
import { useEffect, useRef, useState } from "react";
import { sfxTap } from "../audio/sounds.js";
import { copiarTexto } from "../net/copiar.js";

export const CODIGO_COPIADO = "Código copiado!";
export const CODIGO_NAO_COPIADO = "Não foi possível copiar";

export function CopiarCodigo({ codigo, className, aoCopiar }: {
  codigo: string;
  className: string;
  /** Só depois de copiar de verdade. Nunca recebe o código. */
  aoCopiar?: () => void;
}) {
  const [retorno, setRetorno] = useState<string | null>(null);
  const relogio = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(relogio.current), []);
  const copiar = async () => {
    sfxTap();
    const r = await copiarTexto(codigo, navigator, document as never);
    if (r !== "falhou") aoCopiar?.();
    setRetorno(r === "falhou" ? CODIGO_NAO_COPIADO : CODIGO_COPIADO);
    window.clearTimeout(relogio.current);
    relogio.current = window.setTimeout(() => setRetorno(null), 2_000);
  };
  return (
    <span className="cc-caixa">
    <button type="button" className={`${className} cc`} onClick={() => { void copiar(); }}
      aria-label={`Copiar o código ${codigo.split("").join(" ")}`} title="Copiar o código">
      <span className="cc-num">{codigo}</span>
      <svg className="cc-icone" viewBox="0 0 24 24" aria-hidden>
        <rect x="9" y="9" width="11" height="11" rx="2.5" /><path d="M5.5 15H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v.5" />
      </svg>
    </button>
    {/* FORA do botão: dentro dele, o leitor de tela não anunciaria a confirmação. */}
    <span className={`cc-retorno${retorno ? " on" : ""}${retorno === CODIGO_NAO_COPIADO ? " falha" : ""}`} role="status">{retorno}</span>
    </span>
  );
}
