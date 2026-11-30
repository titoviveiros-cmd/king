import { defineConfig } from "@playwright/test";

/**
 * O XP DO TORNEIO ONLINE, ponta a ponta e 100% local (ver tests-xp-torneio/stack.ts). Usa a porta 2569
 * do jogo, como as suítes do torneio e da sequência: não rodar ao mesmo tempo que elas.
 * `npm run test:e2e:xp-torneio` (dentro de apps/web; exige o servidor compilado: `npm run build:server`).
 */
export default defineConfig({
  testDir: "./tests-xp-torneio",
  globalSetup: "./tests-xp-torneio/stack.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 400_000,
  reporter: [["list"]],
  use: { baseURL: "http://localhost:4179", trace: "off", video: "off", screenshot: "only-on-failure" },
  projects: [{ w: 852, h: 393 }, { w: 667, h: 375 }, { w: 740, h: 320 }].map(({ w, h }) => ({
    name: `${w}x${h}`,
    use: { browserName: "chromium" as const, viewport: { width: w, height: h }, deviceScaleFactor: 1 },
  })),
  webServer: {
    command: "npx vite preview --outDir dist-e2e-xp-torneio --port 4179 --strictPort",
    url: "http://localhost:4179",
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
