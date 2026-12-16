#!/usr/bin/env node
// HOMOLOGAÇÃO LOCAL COM BANCO ISOLADO — sem Docker, sem serviço pago, sem produção. Tudo em 127.0.0.1.
//
//   Postgres 17 embutido DESCARTÁVEL (TLS próprio) ── TODAS as migrações de supabase/migrations
//      ├── "mini Supabase" (HTTP): /auth/v1 (cadastro de conta sintética, JWKS ES256, refresh) e /rest/v1
//      │     (PostgREST mínimo: GET de tabelas/views, PATCH e POST/upsert em tabelas e RPCs, executados com o papel `authenticated` + `sub`
//      │     no JWT, portanto com a RLS e os GRANTs REAIS das migrações)
//      ├── servidor de jogo de apps/server/dist: identidade `permanent` (JWKS acima) + progresso `database`
//      │     pelo papel `king_server`, TLS verificado contra a CA própria, KING_XP_REGRA=3 (salas solo)
//      └── (opcional, --web DIR) o build da web servido em HTTP
//
//   node scripts/homologacao/iniciar.mjs [--primeiro-plano] [--web DIR] [--tempos-reais]
//   node scripts/homologacao/parar.mjs
//
// Idempotente: se já está no ar, só informa. Pré-requisito: `npm run build:server` e `openssl` no PATH.
// Portas: jogo 2667, mini Supabase 2691, Postgres 2692, web 4280 (KING_HML_PORTA_*; 2567 e 4180 são recusadas).
// Contas e XP são SINTÉTICOS. O estado fica em KING_HML_DIR (padrão: %TEMP%\king-homologacao-local).
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { exportJWK, generateKeyPair, importJWK, jwtVerify, SignJWT } from "jose";
import { spawn, spawnSync } from "node:child_process";
import { createServer as criarHttp } from "node:http";
import { appendFileSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { extname, join, resolve as resolvePath } from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { BASE, RAIZ, caminhoDoEstado, dormir, portasDaExecucao } from "./lib.mjs";

const arg = (n) => process.argv.includes(n);
const argv = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
const portas = portasDaExecucao();
const ARQ = caminhoDoEstado();

async function ping() {
  if (!existsSync(ARQ)) return null;
  try {
    const e = JSON.parse(readFileSync(ARQ, "utf8"));
    const r = await fetch(`http://127.0.0.1:${e.portas.supabase}/homolog/estado`, { signal: AbortSignal.timeout(1500) });
    return r.ok ? e : null;
  } catch { return null; }
}

// ── modo lançador: dispara o supervisor desacoplado e espera ficar pronto ────────────────────
if (!arg("--supervisor") && !arg("--primeiro-plano")) {
  const atual = await ping();
  if (atual) { console.log("[homologação] já está no ar:", JSON.stringify(atual.portas)); process.exit(0); }
  mkdirSync(BASE, { recursive: true });
  if (existsSync(ARQ)) rmSync(ARQ, { force: true }); // estado velho de um supervisor que caiu
  const log = openSync(join(BASE, "supervisor.log"), "w");
  const filho = spawn(process.execPath, [import.meta.filename, "--supervisor", ...process.argv.slice(2)], {
    detached: true, stdio: ["ignore", log, log], windowsHide: true,
  });
  filho.unref();
  for (let i = 0; i < 240; i++) {
    await dormir(500);
    const e = await ping();
    if (e?.pronto) { console.log("[homologação] NO AR:", JSON.stringify(e.portas), `(supervisor ${e.pid})`); process.exit(0); }
    if (filho.exitCode !== null) break;
  }
  console.error("[homologação] não subiu; veja", join(BASE, "supervisor.log"));
  process.exit(1);
}

// ═════════════════════════ SUPERVISOR ═════════════════════════
if (await ping()) { console.log("[homologação] já está no ar."); process.exit(0); }
const RUN = join(BASE, "runtime");
rmSync(RUN, { recursive: true, force: true });
mkdirSync(RUN, { recursive: true });
const fwd = (p) => p.replace(/\\/g, "/");
const log = (...a) => console.log(new Date().toISOString(), "[homologação]", ...a);
const filhos = [];
let banco = null;
let servidorJogo = null;
let httpSupa = null;
let httpWeb = null;
let encerrando = false;
const saidaDoJogo = [];

async function encerrar(codigo = 0) {
  if (encerrando) return;
  encerrando = true;
  log("encerrando…");
  for (const f of filhos) { try { f.kill(); } catch { /* já saiu */ } }
  await dormir(300);
  httpWeb?.close(); httpSupa?.close();
  if (banco) await banco.stop().catch(() => {});
  try { rmSync(ARQ, { force: true }); } catch { /* ok */ }
  try { rmSync(RUN, { recursive: true, force: true }); } catch { /* arquivo preso no Windows: o tmp limpa depois */ }
  process.exit(codigo);
}
process.on("SIGINT", () => void encerrar(0));
process.on("SIGTERM", () => void encerrar(0));
process.on("uncaughtException", (e) => { log("ERRO:", e?.stack ?? e); void encerrar(1); });

// 1. CA própria + certificado do Postgres (o servidor de jogo EXIGE TLS verificado)
function openssl(...a) {
  const r = spawnSync("openssl", a, { cwd: RUN, env: { ...process.env, MSYS_NO_PATHCONV: "1" }, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`openssl ${a[0]} falhou: ${r.stderr}`);
}
openssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "ca.key", "-out", "ca.crt", "-days", "2", "-subj", "/CN=KING homologacao local CA");
writeFileSync(join(RUN, "pg.ext"), "subjectAltName=DNS:localhost,IP:127.0.0.1\n");
openssl("req", "-newkey", "rsa:2048", "-nodes", "-keyout", "pg.key", "-out", "pg.csr", "-subj", "/CN=localhost");
openssl("x509", "-req", "-in", "pg.csr", "-CA", "ca.crt", "-CAkey", "ca.key", "-CAcreateserial", "-out", "pg.crt", "-days", "2", "-extfile", "pg.ext");

// 2. Postgres embutido + TODAS as migrações
const SENHA = { admin: randomBytes(18).toString("base64url"), servidor: randomBytes(18).toString("base64url"), editor: randomBytes(18).toString("base64url") };
banco = new EmbeddedPostgres({
  databaseDir: join(RUN, "data"), port: portas.pg, user: "postgres", password: SENHA.admin, persistent: false,
  authMethod: "scram-sha-256", initdbFlags: ["--encoding=UTF8", "--locale=C"], onLog: () => {}, onError: () => {},
  postgresFlags: ["-c", "ssl=on", "-c", `ssl_cert_file=${fwd(join(RUN, "pg.crt"))}`, "-c", `ssl_key_file=${fwd(join(RUN, "pg.key"))}`, "-c", "listen_addresses=127.0.0.1"],
});
await banco.initialise();
await banco.start();
const ler = (rel) => readFileSync(join(RAIZ, rel), "utf8").replace(/\r\n/g, "\n");
const conectar = async (database, user = "postgres", password = SENHA.admin) => {
  const c = new pg.Client({ host: "127.0.0.1", port: portas.pg, database, user, password });
  c.on("error", () => {});
  await c.connect();
  return c;
};
const migracoes = readdirSync(join(RAIZ, "supabase/migrations")).filter((f) => f.endsWith(".sql")).sort();
{
  const adm = await conectar("postgres");
  await adm.query(`create role supa_postgres login nosuperuser inherit password '${SENHA.editor}'`);
  await adm.query("create database king owner supa_postgres");
  await adm.end();
  const c = await conectar("king");
  await c.query(ler("supabase/tests/bootstrap-supabase-local.sql"));
  // papel que o Supabase real já tem (gancho de cadastro das migrações)
  await c.query("create role supabase_auth_admin nologin noinherit");
  const ANTES = 5; // as 5 primeiras entram como no teste das migrações (superusuário); o resto como o `postgres` do SQL Editor
  for (const m of migracoes.slice(0, ANTES)) await c.query(ler(`supabase/migrations/${m}`));
  await c.query(`alter role king_server login password '${SENHA.servidor}'`);
  await c.query("grant king_progress_owner to supa_postgres; grant usage on schema auth to supa_postgres");
  await c.query("alter table public.players owner to supa_postgres");
  await c.query("alter default privileges for role king_progress_owner in schema king_private grant execute on functions to anon, authenticated, service_role");
  await c.query("alter default privileges for role king_progress_owner in schema public grant execute on functions to anon, authenticated, service_role");
  await c.end();
  const ed = await conectar("king", "supa_postgres", SENHA.editor);
  for (const m of migracoes.slice(ANTES)) {
    try { await ed.query(ler(`supabase/migrations/${m}`)); } catch (e) { throw new Error(`migração ${m} falhou: ${e.message}`); }
  }
  await ed.end();
  log(`banco: ${migracoes.length} migrações aplicadas (${migracoes[0]} … ${migracoes.at(-1)})`);
}
const admin = new pg.Pool({ host: "127.0.0.1", port: portas.pg, database: "king", user: "postgres", password: SENHA.admin, max: 6 });
admin.on("error", () => {});

// 3. mini Supabase (auth + PostgREST mínimo) com chave ES256 desta execução
const { privateKey, publicKey } = await generateKeyPair("ES256");
const JWK = { ...(await exportJWK(publicKey)), kid: "homologacao", alg: "ES256", use: "sig" };
const chavePublica = await importJWK(JWK, "ES256");
const ORIGEM_SUPA = `http://127.0.0.1:${portas.supabase}`;
const ISS = `${ORIGEM_SUPA}/auth/v1`;
const renovacoes = new Map();
const usuario = (id, anonimo) => ({ id, aud: "authenticated", role: "authenticated", is_anonymous: anonimo, email: "", phone: "",
  app_metadata: anonimo ? { provider: "anonymous", providers: ["anonymous"] } : { provider: "google", providers: ["google"] },
  user_metadata: {}, identities: [], created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
async function sessao(uid, anonimo = true) {
  const agora = Math.floor(Date.now() / 1000);
  const claims = { sub: uid, role: "authenticated", aud: "authenticated", is_anonymous: anonimo, ...(anonimo ? {} : { app_metadata: { provider: "google" } }) };
  const access_token = await new SignJWT(claims).setProtectedHeader({ alg: "ES256", kid: "homologacao" })
    .setIssuer(ISS).setIssuedAt(agora).setExpirationTime(agora + 3600).sign(privateKey);
  const refresh_token = randomBytes(24).toString("base64url");
  renovacoes.set(refresh_token, { uid, anonimo });
  return { access_token, token_type: "bearer", expires_in: 3600, expires_at: agora + 3600, refresh_token, user: usuario(uid, anonimo) };
}
async function quem(q) {
  const t = /^Bearer (.+)$/i.exec(q.headers.authorization ?? "")?.[1];
  if (!t) return null;
  try { return (await jwtVerify(t, chavePublica, { issuer: ISS, audience: "authenticated" })).payload; } catch { return null; }
}
async function comoCliente(claims, sql, params) {
  const c = await admin.connect();
  try {
    await c.query("begin");
    await c.query("set local role authenticated");
    await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
    const r = await c.query(sql, params);
    await c.query("commit");
    return r;
  } catch (e) { await c.query("rollback").catch(() => {}); throw e; } finally { c.release(); }
}

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, apikey, content-type, x-client-info, accept-profile, content-profile, prefer, x-supabase-api-version",
  "access-control-allow-methods": "GET, POST, PATCH, DELETE, OPTIONS",
  "access-control-expose-headers": "content-range, x-supabase-api-version",
};
const json = (res, status, corpo) => { res.writeHead(status, { ...CORS, "content-type": "application/json" }); res.end(corpo === undefined ? "" : JSON.stringify(corpo)); };
const lerCorpo = (q) => new Promise((ok) => { let s = ""; q.on("data", (d) => { s += d; }); q.on("end", () => { try { ok(s ? JSON.parse(s) : {}); } catch { ok({}); } }); });
const erroPg = (res, e) => json(res, e.code === "42501" ? 403 : 400, { code: e.code ?? "PGRST000", message: e.message, details: null, hint: null });
const IDENT = /^[a-z_][a-z0-9_]*$/;

// filtros PostgREST suportados: eq, neq, gt, gte, lt, lte, is.null, in.(a,b)
const OPS = { eq: "=", neq: "<>", gt: ">", gte: ">=", lt: "<", lte: "<=" };
/** Os filtros da URL (`coluna=op.valor`) como `where`, com os parâmetros a partir de `params` (já preenchido ou vazio). */
function montarFiltros(url, params) {
  const onde = [];
  for (const [k, v] of url.searchParams) {
    if (["select", "order", "limit", "offset", "columns", "on_conflict"].includes(k)) continue;
    if (!IDENT.test(k)) throw Object.assign(new Error("filtro inválido"), { code: "PGRST100" });
    const m = /^([a-z]+)\.(.*)$/.exec(v);
    if (!m) throw Object.assign(new Error("filtro não suportado"), { code: "PGRST100" });
    if (m[1] === "is" && m[2] === "null") onde.push(`"${k}" is null`);
    else if (m[1] === "in") { params.push(m[2].replace(/^\(|\)$/g, "").split(",")); onde.push(`"${k}"::text = any($${params.length}::text[])`); }
    else if (OPS[m[1]]) { params.push(m[2]); onde.push(`"${k}"::text ${OPS[m[1]]} $${params.length}`); }
    else throw Object.assign(new Error("operador não suportado"), { code: "PGRST100" });
  }
  return onde;
}
/** `select=a,b` → colunas citadas (ou `*`). */
function colunasDoSelect(url) {
  const sel = url.searchParams.get("select") ?? "*";
  if (sel !== "*" && !sel.split(",").every((c) => IDENT.test(c.trim()))) throw Object.assign(new Error("select não suportado nesta homologação"), { code: "PGRST100" });
  return sel === "*" ? "*" : sel.split(",").map((c) => `"${c.trim()}"`).join(", ");
}
/**
 * ESCRITA EM TABELA (rodada E, 16/12/2026): PATCH (UPDATE) e POST (INSERT; com `Prefer: resolution=merge-duplicates`, upsert),
 * como o PostgREST faz: executados com o papel `authenticated` e o `sub` do JWT (`comoCliente`), portanto com a RLS, os
 * GRANTs e os GATILHOS REAIS das migrações — é o banco que decide, não esta homologação. Antes só havia GET e RPC: o
 * formulário de opt-in do ranking (`players.update(...).eq("id", ...)`, perfilDoRanking.ts) não gravava aqui.
 */
async function escreverEmTabela(q, url, claims) {
  const rel = url.pathname.replace("/rest/v1/", "");
  if (!IDENT.test(rel)) throw Object.assign(new Error("relação inválida"), { code: "PGRST125" });
  const corpo = await lerCorpo(q);
  const linhas = Array.isArray(corpo) ? corpo : [corpo];
  if (!linhas.length || linhas.some((l) => !l || typeof l !== "object" || Array.isArray(l))) throw Object.assign(new Error("corpo inválido"), { code: "PGRST102" });
  const cols = Object.keys(linhas[0]);
  if (!cols.length || !cols.every((c) => IDENT.test(c)) || linhas.some((l) => Object.keys(l).join() !== cols.join()))
    throw Object.assign(new Error("colunas inválidas"), { code: "PGRST102" });
  const valor = (v) => (v !== null && typeof v === "object" ? JSON.stringify(v) : v);
  const prefer = String(q.headers.prefer ?? "");
  const devolve = /return=representation/.test(prefer);
  const retorno = devolve ? ` returning ${colunasDoSelect(url)}` : "";
  if (q.method === "PATCH") {
    if (linhas.length !== 1) throw Object.assign(new Error("PATCH com uma linha só"), { code: "PGRST102" });
    const params = cols.map((c) => valor(linhas[0][c]));
    const sets = cols.map((c, i) => `"${c}" = $${i + 1}`).join(", ");
    const onde = montarFiltros(url, params);
    return { devolve, r: await comoCliente(claims, `update public."${rel}" set ${sets}${onde.length ? ` where ${onde.join(" and ")}` : ""}${retorno}`, params) };
  }
  // POST: INSERT (ou upsert pela chave primária / on_conflict)
  const params = [];
  const valores = linhas.map((l) => `(${cols.map((c) => { params.push(valor(l[c])); return `$${params.length}`; }).join(", ")})`).join(", ");
  let conflito = "";
  if (/resolution=(merge|ignore)-duplicates/.test(prefer)) {
    const alvo = (url.searchParams.get("on_conflict") ?? "").split(",").filter(Boolean);
    const chave = alvo.length ? alvo : (await admin.query(`select a.attname from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
      where i.indrelid = ('public.' || quote_ident($1))::regclass and i.indisprimary order by a.attnum`, [rel])).rows.map((x) => x.attname);
    if (!chave.length || !chave.every((c) => IDENT.test(c))) throw Object.assign(new Error("on_conflict inválido"), { code: "PGRST100" });
    const atualiza = cols.filter((c) => !chave.includes(c));
    conflito = /ignore-duplicates/.test(prefer) || !atualiza.length
      ? ` on conflict (${chave.map((c) => `"${c}"`).join(", ")}) do nothing`
      : ` on conflict (${chave.map((c) => `"${c}"`).join(", ")}) do update set ${atualiza.map((c) => `"${c}" = excluded."${c}"`).join(", ")}`;
  }
  return { devolve, criado: true, r: await comoCliente(claims, `insert into public."${rel}" (${cols.map((c) => `"${c}"`).join(", ")}) values ${valores}${conflito}${retorno}`, params) };
}
function montarSelect(url) {
  const rel = url.pathname.replace("/rest/v1/", "");
  if (!IDENT.test(rel)) throw Object.assign(new Error("relação inválida"), { code: "PGRST125" });
  const sel = url.searchParams.get("select") ?? "*";
  if (sel !== "*" && !sel.split(",").every((c) => IDENT.test(c.trim()))) throw Object.assign(new Error("select não suportado nesta homologação"), { code: "PGRST100" });
  const params = [];
  const onde = montarFiltros(url, params);
  const ordem = (url.searchParams.get("order") ?? "").split(",").filter(Boolean).map((o) => {
    const [c, d = "asc"] = o.split(".");
    if (!IDENT.test(c)) throw Object.assign(new Error("order inválido"), { code: "PGRST100" });
    return `"${c}" ${d === "desc" ? "desc" : "asc"}`;
  });
  const limite = Number(url.searchParams.get("limit") ?? 0);
  const colunas = sel === "*" ? "*" : sel.split(",").map((c) => `"${c.trim()}"`).join(", ");
  return { sql: `select ${colunas} from public."${rel}"${onde.length ? ` where ${onde.join(" and ")}` : ""}${ordem.length ? ` order by ${ordem.join(", ")}` : ""}${limite > 0 ? ` limit ${limite}` : ""}`, params };
}

async function rest(q, res, url) {
  const c = await quem(q);
  if (!c) return json(res, 401, { code: "PGRST301", message: "JWT inválido ou ausente" });
  const objeto = (q.headers.accept ?? "").includes("vnd.pgrst.object");
  const devolver = (linhas) => objeto
    ? (linhas.length === 1 ? json(res, 200, linhas[0]) : json(res, 406, { code: "PGRST116", message: `${linhas.length} linhas` }))
    : json(res, 200, linhas);
  try {
    if (url.pathname.startsWith("/rest/v1/rpc/")) {
      const fn = url.pathname.replace("/rest/v1/rpc/", "");
      if (!IDENT.test(fn) || q.method !== "POST") return json(res, 404, { code: "PGRST202", message: "função inválida" });
      const b = await lerCorpo(q);
      const chaves = Object.keys(b);
      if (!chaves.every((k) => IDENT.test(k))) return json(res, 400, { code: "PGRST100", message: "argumento inválido" });
      const meta = (await admin.query(
        "select p.proretset, t.typtype from pg_proc p join pg_type t on t.oid = p.prorettype where p.pronamespace = 'public'::regnamespace and p.proname = $1 limit 1", [fn])).rows[0];
      if (!meta) return json(res, 404, { code: "PGRST202", message: `não existe: public.${fn}` });
      const args = chaves.map((k, i) => `${k} => $${i + 1}`).join(", ");
      const vals = chaves.map((k) => (b[k] !== null && typeof b[k] === "object" ? JSON.stringify(b[k]) : b[k]));
      if (meta.proretset || meta.typtype === "c") {
        const r = await comoCliente(c, `select * from public.${fn}(${args})`, vals);
        return meta.proretset ? json(res, 200, r.rows) : devolver(r.rows);
      }
      const r = await comoCliente(c, `select public.${fn}(${args}) as r`, vals);
      return json(res, 200, r.rows[0]?.r ?? null);
    }
    if (q.method === "GET") {
      const { sql, params } = montarSelect(url);
      return devolver((await comoCliente(c, sql, params)).rows);
    }
    if (q.method === "PATCH" || q.method === "POST") {
      const { devolve, criado, r } = await escreverEmTabela(q, url, c);
      if (!devolve) { res.writeHead(criado ? 201 : 204, CORS); return res.end(); }
      if (objeto) return devolver(r.rows);
      return json(res, criado ? 201 : 200, r.rows);
    }
    return json(res, 404, { code: "PGRST205", message: `não suportado nesta homologação: ${q.method} ${url.pathname}` });
  } catch (e) { return erroPg(res, e); }
}

async function novaConta(anonimo = true) {
  const uid = randomUUID();
  await admin.query("insert into auth.users (id) values ($1)", [uid]); // o gatilho cria `players`
  return sessao(uid, anonimo);
}
async function auth(q, res, url) {
  if (url.pathname === "/auth/v1/.well-known/jwks.json") return json(res, 200, { keys: [JWK] });
  if (q.method === "POST" && url.pathname === "/auth/v1/signup") return json(res, 200, await novaConta(true));
  if (q.method === "POST" && url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "refresh_token") {
    const b = await lerCorpo(q);
    const r = renovacoes.get(b.refresh_token);
    if (!r) return json(res, 400, { code: 400, error_code: "refresh_token_not_found", msg: "Invalid Refresh Token" });
    renovacoes.delete(b.refresh_token);
    return json(res, 200, await sessao(r.uid, r.anonimo));
  }
  if (q.method === "GET" && url.pathname === "/auth/v1/user") {
    const c = await quem(q);
    return c ? json(res, 200, usuario(c.sub, c.is_anonymous === true)) : json(res, 401, { code: 401, msg: "invalid JWT" });
  }
  if (q.method === "POST" && url.pathname === "/auth/v1/logout") return json(res, 204);
  return json(res, 404, { code: 404, msg: `não existe nesta homologação: ${url.pathname}` });
}

// 4. servidor de jogo
function arquivosDoJogo() {
  writeFileSync(join(RUN, "server.env"), `KING_IDENTITY_MODE=permanent\nSUPABASE_URL=${ORIGEM_SUPA}\n`);
  mkdirSync(join(RUN, "outbox"), { recursive: true });
  writeFileSync(join(RUN, "progress.env"), [
    "KING_PROGRESS_MODE=database",
    `KING_PROGRESS_DATABASE_URL=postgres://king_server:${encodeURIComponent(SENHA.servidor)}@localhost:${portas.pg}/king`,
    `KING_PROGRESS_SSL_ROOT_CERT=${join(RUN, "ca.crt")}`,
    `KING_PROGRESS_OUTBOX_DIR=${join(RUN, "outbox")}`, ""].join("\n"));
}
async function subirJogo() {
  if (!existsSync(join(RAIZ, "apps/server/dist/index.js"))) throw new Error("rode `npm run build:server` antes (servidor compilado ausente)");
  arquivosDoJogo();
  const env = { ...process.env, PORT: String(portas.jogo), KING_ENV_FILE: join(RUN, "server.env"),
    KING_PROGRESS_ENV_FILE: join(RUN, "progress.env"), KING_XP_REGRA: "3", NODE_ENV: "test",
    HML_TEMPOS_RAPIDOS: arg("--tempos-reais") ? "0" : "1" };
  delete env.pm_id; delete env.KING_TORNEIO_DIR;
  const f = spawn(process.execPath, [join(RAIZ, "scripts/homologacao/wrapper-servidor.mjs")], { env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  servidorJogo = f; filhos.push(f); sondaDoJogo = false;
  const onde = (d) => { for (const l of String(d).split("\n")) if (l.trim()) { if (/\(sonda ok\)/.test(l)) sondaDoJogo = true; saidaDoJogo.push(l.trim()); if (saidaDoJogo.length > 400) saidaDoJogo.shift(); appendFileSync(join(BASE, "jogo.log"), l + "\n"); } };
  f.stdout.on("data", onde); f.stderr.on("data", onde);
  for (let i = 0; i < 120; i++) {
    if (f.exitCode !== null) throw new Error(`servidor de jogo caiu (${f.exitCode}): ${saidaDoJogo.slice(-5).join(" | ")}`);
    try { if ((await fetch(`http://127.0.0.1:${portas.jogo}`, { signal: AbortSignal.timeout(400) })).status > 0) { await progressoPronto(f); return; } } catch { /* subindo */ }
    await dormir(250);
  }
  throw new Error("servidor de jogo não respondeu");
}
// A porta responde ANTES de o servidor ter sondado o banco ("[progresso] estado: closed (sonda ok)"). Nessa janela de poucas centenas de
// milissegundos o servidor recusa avatar de nível (fail-closed, correto): quem conecta logo após um reinício leva AVATAR_LOCKED.
// A homologação só dá o servidor por no ar depois da sonda (até 20 s), para os roteiros não medirem a corrida do arranque.
let sondaDoJogo = false;
async function progressoPronto(f) {
  for (let i = 0; i < 80 && !sondaDoJogo && f.exitCode === null; i++) await dormir(250);
}
async function pararJogo() {
  const f = servidorJogo;
  if (!f || f.exitCode !== null) return;
  const saiu = new Promise((r) => f.once("exit", r));
  f.kill();
  await Promise.race([saiu, dormir(5000)]);
}
writeFileSync(join(BASE, "jogo.log"), "");
await subirJogo();

// 5. HTTP: mini Supabase + controle (+ web estática opcional)
httpSupa = criarHttp(async (q, res) => {
  const url = new URL(q.url, ORIGEM_SUPA);
  try {
    if (q.method === "OPTIONS") { res.writeHead(204, CORS); return res.end(); }
    if (url.pathname.startsWith("/auth/v1/")) return await auth(q, res, url);
    if (url.pathname.startsWith("/rest/v1/")) return await rest(q, res, url);
    if (url.pathname === "/homolog/estado") return json(res, 200, { ok: true, pid: process.pid, saidaDoJogo: saidaDoJogo.slice(-40) });
    if (url.pathname === "/homolog/conta" && q.method === "POST") {
      const b = await lerCorpo(q);
      return json(res, 200, await novaConta(b.anonimo !== false));
    }
    if (url.pathname === "/homolog/xp" && q.method === "POST") { // XP SINTÉTICO: só neste banco descartável
      const b = await lerCorpo(q);
      if (!/^[0-9a-f-]{36}$/i.test(b.id ?? "") || !Number.isInteger(b.xp) || b.xp < 0) return json(res, 400, { erro: "id/xp" });
      await admin.query(`insert into public.progresso (player_id, xp_total) values ($1, $2)
        on conflict (player_id) do update set xp_total = excluded.xp_total`, [b.id, b.xp]);
      return json(res, 200, { ok: true });
    }
    if (url.pathname === "/homolog/perfil" && q.method === "POST") { // PERFIL SINTÉTICO (opt-in do ranking): só neste banco descartável
      const b = await lerCorpo(q);
      if (!/^[0-9a-f-]{36}$/i.test(b.id ?? "")) return json(res, 400, { erro: "id" });
      await admin.query("update public.players set display_name = $2, avatar_id = $3 where id = $1", [b.id, b.nome ?? null, b.avatar ?? null]); // os gatilhos do banco validam nome e nível do avatar
      return json(res, 200, { ok: true });
    }
    if (url.pathname === "/homolog/sql" && q.method === "POST") { // só leitura, como superusuário do banco descartável
      const b = await lerCorpo(q);
      if (!/^\s*select\b/i.test(b.sql ?? "")) return json(res, 400, { erro: "só select" });
      const r = await admin.query(b.sql, b.params ?? []);
      return json(res, 200, r.rows);
    }
    if ((url.pathname === "/homolog/rollback-avatares" || url.pathname === "/homolog/reaplicar-avatares") && q.method === "POST") {
      // ROLLBACK / REAPLICAÇÃO da migração dos avatares Royal (rodada C), como o `postgres` do SQL Editor: só neste banco descartável
      const arquivo = url.pathname.endsWith("rollback-avatares")
        ? "supabase/rollback/20261214200000_avatares_humanos_rollback.sql" : "supabase/migrations/20261214200000_avatares_humanos.sql";
      const ed = await conectar("king", "supa_postgres", SENHA.editor);
      try { await ed.query(ler(arquivo)); } finally { await ed.end(); }
      log(`aplicado: ${arquivo}`);
      return json(res, 200, { ok: true, arquivo });
    }
    if (url.pathname === "/homolog/banco-do-jogo" && q.method === "POST") {
      // BANCO INDISPONÍVEL para o servidor de jogo (rodada C): o papel king_server perde as conexões e não abre outras
      const b = await lerCorpo(q);
      const disponivel = b.disponivel !== false;
      await admin.query(`alter role king_server connection limit ${disponivel ? -1 : 0}`);
      if (!disponivel) await admin.query("select pg_terminate_backend(pid) from pg_stat_activity where usename = 'king_server'");
      log(`banco do jogo: ${disponivel ? "disponível" : "INDISPONÍVEL"}`);
      return json(res, 200, { ok: true, disponivel });
    }
    if (url.pathname === "/homolog/reiniciar-servidor" && q.method === "POST") {
      await pararJogo(); await subirJogo();
      return json(res, 200, { ok: true });
    }
    if (url.pathname === "/homolog/parar" && q.method === "POST") { json(res, 200, { ok: true }); setTimeout(() => void encerrar(0), 50); return; }
    return json(res, 404, { erro: "rota inexistente" });
  } catch (e) { return json(res, 500, { erro: String(e?.message ?? e) }); }
});
await new Promise((ok) => httpSupa.listen(portas.supabase, "127.0.0.1", ok));

const webDir = argv("--web") ? resolvePath(argv("--web")) : undefined; // normaliza barras (C:/... e C:\\... valem igual)
if (webDir) {
  const TIPOS = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".woff2": "font/woff2", ".mp3": "audio/mpeg", ".webmanifest": "application/manifest+json", ".ico": "image/x-icon" };
  httpWeb = criarHttp((q, res) => {
    const u = new URL(q.url, "http://127.0.0.1");
    let a = join(webDir, decodeURIComponent(u.pathname));
    if (!a.startsWith(webDir) || !existsSync(a) || statSync(a).isDirectory()) a = join(webDir, "index.html");
    res.writeHead(200, { "content-type": TIPOS[extname(a)] ?? "application/octet-stream", "cache-control": "no-store" });
    res.end(readFileSync(a));
  });
  await new Promise((ok) => httpWeb.listen(portas.web, "127.0.0.1", ok));
}

writeFileSync(ARQ, JSON.stringify({ pid: process.pid, pronto: true, portas, web: !!webDir, dir: RUN, iniciadoEm: new Date().toISOString() }));
log("PRONTO", JSON.stringify(portas));
setInterval(() => {}, 1 << 30);
