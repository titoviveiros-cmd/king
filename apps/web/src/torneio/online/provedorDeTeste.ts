// O PROVEDOR DE IDENTIDADE DE TESTE — existe SÓ em builds de teste do torneio online (E2E e o build de
// teste no celular).
//
// O torneio online exige conta verificada, e o build de teste não tem Supabase. Ele aponta para um
// EMISSOR LOCAL (`tests-torneio/emissor.mjs`: JWKS de verdade + tokens ES256) e o servidor de jogo
// confere cada token contra esse emissor, exatamente como confere os do Supabase.
//
// Ligado por `VITE_KING_E2E_EMISSOR`, que o Vite substitui no BUILD: em qualquer build sem a
// variável (Production, Preview, app), a condição é `undefined` e este ramo inteiro é removido do
// bundle. E mesmo que existisse, não abriria porta nenhuma: o servidor de produção só aceita tokens
// assinados pelo Supabase — um token deste emissor seria recusado (4003).
import type { ProvedorDeIdentidade } from "../../auth/identidade.js";

const CHAVE_DA_CONTA = "king:e2e-sub";

/**
 * UUID v4 com `getRandomValues` — e não `randomUUID`, que só existe em contexto seguro (HTTPS ou
 * localhost). O build de teste no celular é servido por `http://<ip-do-pc>` na rede local.
 */
function uuidDeTeste(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * A conta de teste DESTE aparelho: a que o teste automatizado gravou, ou — no celular de quem testa —
 * uma criada na primeira abertura e guardada no navegador. Cada aparelho (ou aba anônima) é uma pessoa.
 */
export function contaDeTeste(): string | null {
  try {
    let sub = localStorage.getItem(CHAVE_DA_CONTA);
    if (!sub) {
      sub = uuidDeTeste();
      localStorage.setItem(CHAVE_DA_CONTA, sub);
    }
    return sub;
  } catch {
    return null; // sem armazenamento: sem conta de teste
  }
}

export function provedorDeTeste(): ProvedorDeIdentidade | null {
  const emissor = (import.meta.env as { VITE_KING_E2E_EMISSOR?: string }).VITE_KING_E2E_EMISSOR;
  if (!emissor) return null;
  return {
    async token() {
      const sub = contaDeTeste();
      if (!sub) return undefined;
      try {
        const r = await fetch(`${emissor}/token?sub=${encodeURIComponent(sub)}`);
        return r.ok ? await r.text() : undefined;
      } catch { return undefined; }
    },
  };
}
