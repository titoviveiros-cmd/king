// Para a homologação local. Idempotente: sem nada rodando, diz isso e sai 0.
import { existsSync, readFileSync } from "node:fs";
import { caminhoDoEstado } from "./lib.mjs";

const arq = caminhoDoEstado();
if (!existsSync(arq)) { console.log("[homologação] nada rodando (sem arquivo de estado)."); process.exit(0); }
const e = JSON.parse(readFileSync(arq, "utf8"));
try {
  await fetch(`http://127.0.0.1:${e.portas.supabase}/homolog/parar`, { method: "POST", signal: AbortSignal.timeout(5000) });
} catch { console.log("[homologação] supervisor não respondeu; conferindo o processo."); }
for (let i = 0; i < 80 && existsSync(arq); i++) await new Promise((r) => setTimeout(r, 250));
if (existsSync(arq)) {
  try { process.kill(e.pid); } catch { /* já saiu */ }
  console.log("[homologação] encerramento forçado do supervisor", e.pid);
} else console.log("[homologação] encerrado.");
