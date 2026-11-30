/**
 * A STACK DA PROVA DO XP DE TORNEIO — tudo local e descartável:
 *   Postgres 17 embutido com TODAS as migrações reais (até a do XP de torneio, aplicada pelo ROLLOUT e
 *   ligada pelo ativar.sql) → Supabase falso com RLS de verdade (tests-sequencia/supabaseFalso.ts) →
 *   servidor do jogo COMPILADO com a política ligada só aqui (./servidor.mjs) → build `e2e-xp-torneio`.
 * Nada toca rede externa, Supabase hospedado, Vercel ou VPS. Contas e XP são sintéticos.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, openSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { subirSupabaseFalso } from "../tests-sequencia/supabaseFalso.js";

const RAIZ = new URL("../../../", import.meta.url);
const ler = (rel: string) => readFileSync(new URL(rel, RAIZ), "utf8").replace(/\r\n/g, "\n");
const MIGRACOES = [
  "20260830120000_identidade", "20260925120000_progresso", "20261001120000_sequencia", "20261025130000_credito_com_conta_excluida",
  "20261026120000_retencao_das_lapides", "20261120120000_recordes", "20261121120000_xp_penalidade_rei",
];
export const PORTA_DO_JOGO = 2569;

export interface StackDoXp { banco: string; supabase: string; controle: string; log: string }

async function portaLivre(): Promise<number> {
  return await new Promise((ok, erro) => {
    const s = createServer();
    s.on("error", erro);
    s.listen(0, "127.0.0.1", () => { const porta = (s.address() as { port: number }).port; s.close(() => ok(porta)); });
  });
}

export default async function subirStack(): Promise<() => Promise<void>> {
  const dir = mkdtempSync(join(tmpdir(), "king-e2e-xp-torneio-"));
  const [senha, senhaServidor] = [randomBytes(18).toString("base64url"), randomBytes(18).toString("base64url")];
  const [pgPorta, portaDoControle] = [await portaLivre(), await portaLivre()];
  const banco = new EmbeddedPostgres({
    databaseDir: join(dir, "data"), port: pgPorta, user: "postgres", password: senha, persistent: false,
    authMethod: "scram-sha-256", initdbFlags: ["--encoding=UTF8", "--locale=C"], onLog: () => {}, onError: () => {},
  });
  await banco.initialise();
  await banco.start();
  const url = (usuario: string, s: string) => `postgresql://${usuario}:${s}@127.0.0.1:${pgPorta}/king`;
  const adm = new pg.Client({ connectionString: url("postgres", senha).replace(/\/king$/, "/postgres") });
  await adm.connect();
  await adm.query("create database king");
  await adm.end();
  const c = new pg.Client({ connectionString: url("postgres", senha) });
  await c.connect();
  await c.query(ler("supabase/tests/bootstrap-supabase-local.sql"));
  for (const m of MIGRACOES) await c.query(ler(`supabase/migrations/${m}.sql`));
  await c.query(ler("supabase/rollout/xp-torneio-aplicar.sql"));
  await c.query(ler("supabase/rollout/xp-torneio-ativar.sql"));
  await c.query(`alter role king_server login password '${senhaServidor}'`);
  await c.end();

  pg.types.setTypeParser(1082, (v: string) => v);
  pg.types.setTypeParser(20, Number); // o PostgREST manda bigint (`xp_eventos.id`) como número, não texto
  const pool = new pg.Pool({ connectionString: url("postgres", senha), max: 4 });
  const supabase = await subirSupabaseFalso(pool);

  const log = join(dir, "servidor-do-jogo.log");
  const fd = openSync(log, "a");
  const ambiente = { ...process.env };
  for (const k of Object.keys(ambiente)) if (/^(SUPABASE_|KING_XP|KING_IDENTITY|KING_PROGRESS|KING_ENV)/.test(k)) delete ambiente[k];
  const servidor: ChildProcess = spawn(process.execPath, [fileURLToPath(new URL("./servidor.mjs", import.meta.url))], {
    env: {
      ...ambiente, NODE_ENV: "test", PORT: String(PORTA_DO_JOGO), PORTA_DO_CONTROLE: String(portaDoControle),
      KING_IDENTITY_MODE: "permanent", SUPABASE_URL: supabase.origem, BANCO_DO_TESTE: url("king_server", senhaServidor),
    },
    stdio: ["ignore", fd, fd],
  });
  const fim = Date.now() + 60_000;
  while (!/\[servidor-e2e-xp-torneio\] pronto/.test(readFileSync(log, "utf8"))) {
    if (servidor.exitCode !== null || Date.now() > fim) throw new Error(`o servidor do jogo não subiu:\n${readFileSync(log, "utf8")}`);
    await new Promise((r) => setTimeout(r, 200));
  }

  const info: StackDoXp = { banco: url("postgres", senha), supabase: supabase.origem, controle: `http://127.0.0.1:${portaDoControle}`, log };
  process.env.KING_E2E_XP_TORNEIO = JSON.stringify(info);
  return async () => {
    servidor.kill();
    await supabase.fechar().catch(() => {});
    await pool.end().catch(() => {});
    await banco.stop().catch(() => {});
    if (!process.env.KING_E2E_MANTER) rmSync(dir, { recursive: true, force: true });
  };
}
