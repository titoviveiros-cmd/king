import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

/**
 * MATRIZ PRINCIPAL NA HOMOLOGAÇÃO LOCAL, com portas PRÓPRIAS: o servidor de jogo em 2677 (e não 2567, que a
 * homologação do titular ocupa) e o bundle `dist-e2e-hml` (build e2e com VITE_KING_SERVER_URL=ws://localhost:2677).
 * A prévia continua em 4173, porque `minitorneio.spec.ts` a fixa no código. `reuseExistingServer: false`: nunca
 * se agarra a um servidor que já estava de pé. Uso: ver docs de homologação (scripts/homologacao).
 */
export default defineConfig({
  ...base,
  retries: 0,
  reporter: [["line"]],
  outputDir: "test-results-hml",
  webServer: [
    { command: "npx vite preview --outDir dist-e2e-hml --port 4173 --strictPort", url: "http://localhost:4173", reuseExistingServer: false, timeout: 120_000 },
    { command: "node ../../apps/server/dist/index.js", url: "http://127.0.0.1:2677", reuseExistingServer: false, timeout: 120_000, env: { PORT: "2677", NODE_ENV: "test" } },
  ],
});
