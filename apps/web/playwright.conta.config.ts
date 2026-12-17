import { defineConfig } from "@playwright/test";

/**
 * O MINI-TORNEIO SOLO E A CONTA (D1 e D2 do Android, 30/11/2026) — `tests/contaDoTorneio.spec.ts`.
 *
 * Precisa de um build com IDENTIDADE configurada, apontada para um endereço que nunca recebe tráfego:
 *
 *   VITE_SUPABASE_URL=https://king-e2e.invalid VITE_SUPABASE_PUBLISHABLE_KEY=chave-e2e \
 *     npx vite build --mode e2e --outDir <pasta-fora-do-repositório>/dist-conta --emptyOutDir
 *   KING_E2E_CONTA=1 KING_E2E_CONTA_DIST=<a mesma pasta> KING_TELAS_DIR=<onde guardar as capturas> \
 *     npx playwright test -c playwright.conta.config.ts
 *
 * Porta própria (4391), para não disputar com as outras suítes. Os dois viewports são os de celular
 * deitado pedidos para o Android: 852×393 e 667×375.
 */
const DIST = process.env.KING_E2E_CONTA_DIST;
if (!DIST) throw new Error("KING_E2E_CONTA_DIST: a pasta do build com identidade configurada (ver o cabeçalho)");

export default defineConfig({
  testDir: "./tests",
  testMatch: /contaDoTorneio\.spec\.ts$/,
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  timeout: 180_000,
  use: { baseURL: "http://localhost:4391", screenshot: "only-on-failure", trace: "off", video: "off" },
  projects: [
    { name: "852x393", use: { browserName: "chromium", viewport: { width: 852, height: 393 }, deviceScaleFactor: 1 } },
    { name: "667x375", use: { browserName: "chromium", viewport: { width: 667, height: 375 }, deviceScaleFactor: 1 } },
  ],
  webServer: {
    command: `npx vite preview --outDir "${DIST}" --port 4391 --strictPort`,
    url: "http://localhost:4391",
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
