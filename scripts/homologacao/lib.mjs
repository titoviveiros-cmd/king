// Utilidades comuns da homologação local. Tudo em 127.0.0.1, nada de produção.
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

export const RAIZ = resolve(import.meta.dirname, "../..");
/** Portas reservadas pela produção/homologação do titular: NUNCA usadas aqui. */
export const PORTAS_PROIBIDAS = new Set([2567, 4180]);
export const PORTAS_PADRAO = { jogo: 2667, supabase: 2691, pg: 2692, web: 4280 };
export const BASE = process.env.KING_HML_DIR ? resolve(process.env.KING_HML_DIR) : join(tmpdir(), "king-homologacao-local");
export const caminhoDoEstado = () => join(BASE, "estado.json");
export const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
export function portasDaExecucao() {
  const p = { ...PORTAS_PADRAO };
  for (const k of Object.keys(p)) {
    const v = process.env[`KING_HML_PORTA_${k.toUpperCase()}`];
    if (v) p[k] = Number(v);
    if (PORTAS_PROIBIDAS.has(p[k])) throw new Error(`a porta ${p[k]} é da homologação do titular: não use`);
  }
  return p;
}
