// A NOTÍCIA SOBRE OUTRA PESSOA DA MESA, na tela: a mesma nas salas com amigos e no torneio online.
// A fila e as frases, sem React: `game/avisosDaMesa.ts`.
import { useCallback, useEffect, useMemo, useState } from "react";
import type { PresencaNaMesa } from "@king/protocol";
import {
  DURACAO_DO_AVISO_MS, ICONE_DO_AVISO, receberPresenca, textoDoAviso, type AvisoDaMesa,
} from "../game/avisosDaMesa.js";
import "./avisoNaMesa.css";

/** Um aviso por vez, cada um some sozinho. Juntar mais alguém ao que está na tela recomeça o tempo dele. */
export function useAvisosDaMesa(): { aviso: AvisoDaMesa | null; receber: (p: PresencaNaMesa) => void; limpar: () => void } {
  const [fila, setFila] = useState<readonly AvisoDaMesa[]>([]);
  const aviso = fila[0] ?? null;
  useEffect(() => {
    if (!aviso) return;
    const id = setTimeout(() => setFila((f) => (f[0] === aviso ? f.slice(1) : f)), DURACAO_DO_AVISO_MS);
    return () => clearTimeout(id);
  }, [aviso]);
  const receber = useCallback((p: PresencaNaMesa) => setFila((f) => receberPresenca(f, p, performance.now())), []);
  const limpar = useCallback(() => setFila([]), []);
  return { aviso, receber, limpar };
}

/** O relógio monotônico, que só anda enquanto há uma contagem na tela. */
export function useRelogio(ativo: boolean): number {
  const [agora, setAgora] = useState(() => performance.now());
  useEffect(() => {
    if (!ativo) return;
    setAgora(performance.now());
    const id = setInterval(() => setAgora(performance.now()), 500);
    return () => clearInterval(id);
  }, [ativo]);
  return agora;
}

/**
 * Pequena, some sozinha e nunca recebe toque, para não atrapalhar a jogada. A área fica sempre montada: é assim
 * que o leitor de tela anuncia cada texto novo. O prazo, quando há, só corre na tela, a partir do que o servidor
 * informou, e não é reanunciado a cada segundo.
 */
export function AvisoDaMesaFlutuante({ aviso, naMesa = false }: { aviso: AvisoDaMesa | null; naMesa?: boolean }) {
  const agora = useRelogio(aviso?.ate != null);
  const falado = useMemo(() => (aviso ? textoDoAviso(aviso, performance.now()) : ""), [aviso]);
  return (
    <div className={`tno-avisos${naMesa ? " na-mesa" : ""}`}>
      <span className="tno-aviso-falado" role="status">{falado}</span>
      {aviso && (
        <p key={`${aviso.tipo}:${aviso.chaves.join()}`} className={`tno-aviso ${aviso.tipo}`} aria-hidden>
          <i>{ICONE_DO_AVISO[aviso.tipo]}</i><span>{textoDoAviso(aviso, agora)}</span>
        </p>
      )}
    </div>
  );
}
