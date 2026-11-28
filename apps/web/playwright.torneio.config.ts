import { defineConfig } from "@playwright/test";

/**
 * MINI-TORNEIO ONLINE — ponta a ponta com navegadores INDEPENDENTES (um contexto por pessoa, cada
 * um com a própria conta), servidor de jogo real e emissor local de identidade.
 *
 * Três servidores próprios, em portas próprias, para não disputar com a suíte principal:
 *   • 4177 — o bundle do build `e2e-torneio` (vite preview);
 *   • 2569 — o servidor de jogo COMPILADO deste commit, com prazos de bot/ausente acelerados;
 *   • 2570 — o emissor local de tokens (o papel do Supabase Auth).
 *
 * Os três viewports pedidos para esta entrega: 667×375, 800×360 e 852×393.
 */
const CI = !!process.env.CI;
const VIEWPORTS = [
  { w: 667, h: 375 },
  { w: 800, h: 360 },
  { w: 852, h: 393 },
  // 28/11/2026: o celular deitado mais BAIXO pedido na homologação.
  { w: 740, h: 320 },
];

export default defineConfig({
  testDir: "./tests-torneio",
  // Cada teste monta um torneio inteiro com dois navegadores: em série, para o servidor de teste
  // não ser o gargalo medido.
  fullyParallel: false,
  workers: 1,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  reporter: CI ? "line" : "list",
  timeout: 300_000,
  use: {
    baseURL: "http://localhost:4177",
    trace: "on-first-retry",
    video: "off",
    screenshot: "only-on-failure",
  },
  projects: VIEWPORTS.map(({ w, h }) => ({
    name: `${w}x${h}`,
    use: { browserName: "chromium" as const, viewport: { width: w, height: h }, deviceScaleFactor: 1 },
  })),
  webServer: [
    {
      command: "node tests-torneio/emissor.mjs",
      url: "http://127.0.0.1:2570/",
      reuseExistingServer: !CI,
      timeout: 60_000,
      env: { PORTA_DO_EMISSOR: "2570" },
    },
    {
      command: "node tests-torneio/servidor.mjs",
      url: "http://127.0.0.1:2569",
      reuseExistingServer: !CI,
      timeout: 120_000,
      env: { PORT: "2569", NODE_ENV: "test", KING_IDENTITY_MODE: "permanent", SUPABASE_URL: "http://127.0.0.1:2570" },
    },
    {
      command: "npx vite preview --outDir dist-e2e-torneio --port 4177 --strictPort",
      url: "http://localhost:4177",
      reuseExistingServer: !CI,
      timeout: 120_000,
    },
  ],
});
