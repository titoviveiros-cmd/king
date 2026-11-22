// O PROVEDOR DE IDENTIDADE DE TESTE — existe SÓ no build de ponta a ponta do torneio online.
//
// O torneio online exige conta verificada, e o build de teste não tem Supabase. O Playwright sobe
// um EMISSOR LOCAL (`tests-torneio/emissor.mjs`: JWKS de verdade + tokens ES256) e o servidor de
// jogo confere cada token contra ele, exatamente como confere os do Supabase.
//
// Ligado por `VITE_KING_E2E_EMISSOR`, que o Vite substitui no BUILD: em qualquer build sem a
// variável (Production, Preview, app), a condição é `undefined` e este ramo inteiro é removido do
// bundle. E mesmo que existisse, não abriria porta nenhuma: o servidor de produção só aceita tokens
// assinados pelo Supabase — um token deste emissor seria recusado (4003).
import type { ProvedorDeIdentidade } from "../../auth/identidade.js";

export function provedorDeTeste(): ProvedorDeIdentidade | null {
  const emissor = (import.meta.env as { VITE_KING_E2E_EMISSOR?: string }).VITE_KING_E2E_EMISSOR;
  if (!emissor) return null;
  return {
    async token() {
      // Cada aba do teste é uma pessoa: o `sub` vem do armazenamento da aba (posto pelo teste).
      let sub: string | null = null;
      try { sub = localStorage.getItem("king:e2e-sub"); } catch { /* sem storage */ }
      if (!sub) return undefined;
      try {
        const r = await fetch(`${emissor}/token?sub=${encodeURIComponent(sub)}`);
        return r.ok ? await r.text() : undefined;
      } catch { return undefined; }
    },
  };
}
