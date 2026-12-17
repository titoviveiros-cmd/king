import { defineConfig } from "@playwright/test";

/**
 * Playwright — a TELA RANKING (07/12/2026), com a identidade CONFIGURADA (Supabase fictício, rede interceptada)
 * e o modo de demonstração disponível (`.env.e2e-ranking`).
 *
 * Tamanhos pedidos: 320×568 e 852×393 / 667×375, em retrato e paisagem. Em retrato num aparelho de TOQUE o
 * KING mostra "Gire o aparelho" (RotateGate) — isso também é provado. As capturas vão para
 * docs/xp-definitivo/evidencias-ranking/ quando `KING_SHOTS` aponta para lá.
 */
const CI = !!process.env.CI;

const PROJETOS = [
  { nome: "568x320", w: 568, h: 320 },
  { nome: "667x375", w: 667, h: 375 },
  { nome: "852x393", w: 852, h: 393 },
  { nome: "320x568", w: 320, h: 568 },
  { nome: "393x852", w: 393, h: 852 },
  { nome: "852x393-toque", w: 852, h: 393, toque: true },
];

export default defineConfig({
  testDir: "./tests-ranking",
  fullyParallel: true,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  reporter: CI ? "line" : "list",
  use: {
    baseURL: "http://localhost:4188",
    trace: "on-first-retry",
    video: "off",
  },
  projects: PROJETOS.map(({ nome, w, h, toque }) => ({
    name: nome,
    use: {
      browserName: "chromium" as const,
      viewport: { width: w, height: h },
      deviceScaleFactor: 1,
      ...(toque ? { hasTouch: true, isMobile: true } : {}),
    },
  })),
  webServer: {
    command: "npx vite preview --outDir dist-e2e-ranking --port 4188 --strictPort",
    url: "http://localhost:4188",
    reuseExistingServer: !CI,
    timeout: 120_000,
  },
});
