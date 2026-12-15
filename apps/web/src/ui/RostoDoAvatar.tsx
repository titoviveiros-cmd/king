// O ROSTO DE UM AVATAR, onde quer que ele apareça: a ilustração própria quando existe (os três especiais),
// e o marcador provisório dos outros oito (ver `avatares.ts`). Um lugar só, para nenhuma tela esquecer a arte.
import { useState } from "react";
import { desenhoDoAvatar, NIVEL_DO_AVATAR, type Avatar, type Desenho } from "./avatares.js";

export function RostoDoAvatar({ d }: { d: Desenho }) {
  // os personagens humanos (coleção Royal) são RETRATOS: preenchem o círculo do avatar, em vez do tamanho do texto
  return d.arte ? <img className={d.retrato ? "av-arte av-retrato" : "av-arte"} src={d.arte} alt="" draggable={false} /> : <>{d.glifo}</>;
}

/** O selo do avatar bloqueado, dentro do botão: cadeado e nível. */
export function SeloDeBloqueio({ id }: { id: Avatar }) {
  return <b className="av-bloqueio" aria-hidden>🔒 {NIVEL_DO_AVATAR[id]}</b>;
}

export const NOME_DA_RARIDADE = { epico: "Épico", lendario: "Lendário", supremo: "Supremo" } as const;

/**
 * A PRÉVIA de um avatar ainda bloqueado: o desenho grande, o nome, a raridade e o nível. Só mostra — nunca
 * escolhe. Some ao tocar em outro avatar ou em "Fechar".
 */
export function PreviaDoAvatar({ id, onFechar }: { id: Avatar; onFechar: () => void }) {
  const d = desenhoDoAvatar(id);
  return (
    <div className={`av-previa${d.raridade ? ` raro raridade-${d.raridade}` : ""}`} role="status" aria-live="polite">
      <span className="av-previa-rosto" aria-hidden><RostoDoAvatar d={d} /></span>
      <span className="av-previa-texto">
        <b>{d.rotulo}</b>
        {d.raridade && <em>{NOME_DA_RARIDADE[d.raridade]}</em>}
        <span>{d.persona} · 🔒 Libera no nível {NIVEL_DO_AVATAR[id]}</span>
      </span>
      <button type="button" className="av-previa-fechar" onClick={onFechar}>Fechar</button>
    </div>
  );
}

/** A prévia aberta numa grade de avatares: um por vez. */
export function usePreviaDoAvatar() {
  const [previa, setPrevia] = useState<Avatar | null>(null);
  return { previa, abrir: setPrevia, fechar: () => setPrevia(null) };
}
