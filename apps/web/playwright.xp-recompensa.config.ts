import { defineConfig } from "@playwright/test";

/**
 * A SEQUÊNCIA DE RECOMPENSA DO XP (regra 3), no navegador de verdade e SEM servidor: usa a simulação `?demo-xp`
 * (build `e2e-xp-recompensa`, o único com `VITE_KING_DEMO_XP=1`). Porta 4181, para não colidir com as outras suítes.
 * `npm run test:e2e:xp-recompensa` (dentro de apps/web).
 *
 * Retrato SEM toque: em aparelho de toque o app já cobre o retrato com o aviso "Gire o aparelho" (theme.css `.rotate`, só com pointer:coarse); o retrato aqui prova a tela numa janela estreita.
 * Os quatro tamanhos pedidos: 320×568 (retrato do celular menor), 568×320 (a mesma tela na paisagem), 667×375 e 852×393.
 */
const TAMANHOS = [{ w: 320, h: 568 }, { w: 568, h: 320 }, { w: 667, h: 375 }, { w: 852, h: 393 }];

export default defineConfig({
  testDir: "./tests-xp-recompensa",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  reporter: [["list"]],
  use: { baseURL: "http://localhost:4181", trace: "off", video: "off", screenshot: "only-on-failure" },
  projects: TAMANHOS.map(({ w, h }) => ({
    name: `${w}x${h}`,
    use: { browserName: "chromium" as const, viewport: { width: w, height: h }, deviceScaleFactor: 1, hasTouch: w > h },
  })),
  webServer: {
    command: "npx vite preview --outDir dist-e2e-xp-recompensa --port 4181 --strictPort",
    url: "http://localhost:4181",
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
