/// <reference types="vite/client" />

// Tipagem das variáveis de ambiente do app. VITE_KING_SERVER_URL é lida em `net/servidor.ts`.
interface ImportMetaEnv {
  /** URL pública do servidor multiplayer (Colyseus Cloud). Ausente = só modo local/bots. */
  readonly VITE_KING_SERVER_URL?: string;
  /** SÓ builds de teste (homologação LAN/E2E): liga a SIMULAÇÃO da experiência de XP em `?demo-xp`. */
  readonly VITE_KING_DEMO_XP?: string;
  /** Token PÚBLICO de projeto do PostHog (`phc_…`). Ausente = analytics em silêncio. */
  readonly VITE_POSTHOG_KEY?: string;
  /** Host de ingestão do PostHog (https). Ausente = analytics em silêncio. */
  readonly VITE_POSTHOG_HOST?: string;
  /** production | preview | development — obrigatório no build de loja, que não passa pela Vercel. */
  readonly VITE_KING_AMBIENTE?: string;
  /** `test` marca todo evento deste build como tráfego de teste (builds de e2e). */
  readonly VITE_KING_TRAFEGO?: string;
  /** `1` = o lobby do torneio online aceita iniciar com UM humano (D2). O servidor confere de novo. */
  readonly VITE_KING_TORNEIO_UM_HUMANO?: string;
}

/** O `VERCEL_ENV` do momento do build (ver `vite.config.ts`). Vazio fora da Vercel. */
declare const __KING_VERCEL_ENV__: string;

/** A versão do KING, do package.json da RAIZ no build (ver `vite.config.ts` e `src/versao.ts`). */
declare const __KING_VERSAO__: string;

/** Diagnóstico do áudio só no APK DEBUG de QA (`KING_DIAG_AUDIO=1` no build; ver `vite.config.ts`). */
declare const __KING_DIAG_AUDIO__: boolean;
/** Identificador do build DEBUG de QA, só para o relatório do diagnóstico (vazio fora dele). */
declare const __KING_DIAG_BUILD__: string;

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
