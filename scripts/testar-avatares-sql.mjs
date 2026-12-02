// TESTES DOS AVATARES DESBLOQUEÁVEIS (01/12/2026) — Postgres REAL, descartável, com conexões independentes.
//
// Sobe um Postgres 17 embutido (o mesmo `embedded-postgres` das outras suítes SQL) num diretório temporário
// FORA do repositório, aplica o bootstrap que emula o mínimo do Supabase, as migrações de que esta depende
// e, por cima, a dos avatares — aplicada por um papel NÃO superusuário (`supa_postgres`, membro do dono),
// como o `postgres` do SQL Editor do Supabase. Cada teste roda num banco próprio, clonado do modelo, e o
// banco é destruído no fim.
//
// O que se prova: os 11 avatares e os níveis nas BORDAS exatas da curva; o XP que vale é o do banco; conta
// sem progresso = os quatro livres; só o servidor do jogo executa a porta (nem o aparelho, nem o anônimo);
// nada disto mexe em XP; o rollback tira as funções sem tocar no progresso.
//
// Com `--provas`, cada proteção é removida por uma MUTAÇÃO EM MEMÓRIA do texto da migração (ou do rollback)
// — o arquivo em disco nunca é tocado — e os testes que dependem dela precisam REPROVAR.
//
//   node scripts/testar-avatares-sql.mjs [--provas]
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:net";

const RAIZ = new URL("../", import.meta.url);
const ler = (rel) => readFileSync(new URL(rel, RAIZ), "utf8").replace(/\r\n/g, "\n");
const BOOTSTRAP = ler("supabase/tests/bootstrap-supabase-local.sql");
const ANTERIORES = [
  "supabase/migrations/20260830120000_identidade.sql",
  "supabase/migrations/20260925120000_progresso.sql",
].map(ler);
const MIGRACAO = ler("supabase/migrations/20261202120000_avatares.sql");
const ROLLBACK = ler("supabase/rollback/20261202120000_avatares_rollback.sql");

/** O catálogo, na ordem da migração e do cliente: [avatar, nível]. */
export const AVATARES_E_NIVEIS = [
  ["leao", 1], ["coruja", 1], ["panda", 1], ["sapo", 1], ["raposa", 3], ["macaco", 6], ["tucano", 9], ["unicornio", 12],
  ["leao-imperial", 20], ["fenix", 23], ["dragao", 26],
];
/** XP total em que o nível `n` começa (a curva de `public.xp_para_nivel`). */
const xpDoNivel = (n) => 25 * (n - 1) * (n + 2);
const LIVRES = AVATARES_E_NIVEIS.filter(([, n]) => n === 1).map(([a]) => a);
const ate = (nivel) => AVATARES_E_NIVEIS.filter(([, n]) => n <= nivel).map(([a]) => a);

const afirmar = (cond, msg) => { if (!cond) throw new Error(msg); };
const igual = (a, b, msg) => afirmar(JSON.stringify(a) === JSON.stringify(b), `${msg}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);

async function portaLivre() {
  return await new Promise((ok, erro) => {
    const s = createServer();
    s.on("error", erro);
    s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); });
  });
}

const SENHA_ADMIN = randomBytes(18).toString("base64url");
const SENHA_SERVIDOR = randomBytes(18).toString("base64url");
const SENHA_SUPABASE = randomBytes(18).toString("base64url");
let PORTA = 0;
const conectar = async (database, user = "postgres", password = SENHA_ADMIN) => {
  const c = new pg.Client({ host: "127.0.0.1", port: PORTA, database, user, password });
  await c.connect();
  return c;
};

async function criarModelo(nome, migracao) {
  const adm = await conectar("postgres");
  await adm.query(`create database ${nome} owner supa_postgres`);
  await adm.end();
  const c = await conectar(nome);
  try {
    await c.query(BOOTSTRAP);
    for (const m of ANTERIORES) await c.query(m);
    await c.query(`alter role king_server login password '${SENHA_SERVIDOR}'`);
    await c.query("grant king_progress_owner to supa_postgres");
    // OS PRIVILÉGIOS PADRÃO PERMISSIVOS, como os do Supabase: toda função nova do dono nasceria executável pelos
    // três papéis da API. É contra isto que a migração revoga explicitamente.
    await c.query("alter default privileges for role king_progress_owner in schema king_private grant execute on functions to anon, authenticated, service_role");
  } finally {
    await c.end();
  }
  const s = await conectar(nome, "supa_postgres", SENHA_SUPABASE);
  try { await s.query(migracao); } finally { await s.end(); }
}

let contador = 0;
async function bancoDeTeste(modelo) {
  const nome = `t_${++contador}_${randomBytes(3).toString("hex")}`;
  const adm = await conectar("postgres");
  await adm.query(`create database ${nome} template ${modelo} owner supa_postgres`);
  await adm.end();
  const admin = await conectar(nome);
  const abertos = [admin];
  return {
    admin,
    async servidor() { const c = await conectar(nome, "king_server", SENHA_SERVIDOR); abertos.push(c); return c; },
    async supabase() { const c = await conectar(nome, "supa_postgres", SENHA_SUPABASE); abertos.push(c); return c; },
    async como(sub) {
      const c = await conectar(nome);
      abertos.push(c);
      await c.query("set role authenticated");
      await c.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub, role: "authenticated" })]);
      return c;
    },
    async anonimo() { const c = await conectar(nome); abertos.push(c); await c.query("set role anon"); return c; },
    /** Jogadores com XP total dado; `null` = conta sem linha de progresso. */
    async jogadores(...xps) {
      const ids = [];
      for (const xp of xps) {
        const id = randomUUID();
        await admin.query("insert into auth.users (id) values ($1)", [id]);
        if (xp !== null) await admin.query("insert into public.progresso (player_id, xp_total) values ($1, $2)", [id, xp]);
        ids.push(id);
      }
      return ids;
    },
    async fechar() {
      for (const c of abertos) await c.end().catch(() => {});
      const a = await conectar("postgres");
      await a.query(`drop database if exists ${nome} with (force)`);
      await a.end();
    },
  };
}

async function reprova(promessa, codigo, msg) {
  try { await promessa; } catch (e) {
    afirmar(!codigo || e.code === codigo, `${msg}: esperava ${codigo}, veio ${e.code} (${e.message})`);
    return;
  }
  throw new Error(`${msg}: passou e devia ter sido recusado`);
}
const liberados = async (c, id) => (await c.query("select king_private.avatares_do_jogador($1::uuid) as a", [id])).rows[0].a;
async function retratoDoXp(admin) {
  const r = await admin.query(`select (select coalesce(sum(xp_total),0) from public.progresso)::bigint as total,
    (select count(*) from public.xp_eventos)::bigint as lancamentos`);
  return JSON.stringify(r.rows[0]);
}

const TESTES = [
  { id: "A1", nome: "os 11 avatares nas BORDAS exatas da curva (um XP abaixo e o XP exato de cada nível)", async fn(b) {
    const s = await b.servidor();
    for (const [avatar, nivel] of AVATARES_E_NIVEIS.filter(([, n]) => n > 1)) {
      const [abaixo, exato] = await b.jogadores(xpDoNivel(nivel) - 1, xpDoNivel(nivel));
      afirmar(!(await liberados(s, abaixo)).includes(avatar), `${avatar} liberado com ${xpDoNivel(nivel) - 1} XP`);
      igual(await liberados(s, exato), ate(nivel), `${avatar} no nível ${nivel} (${xpDoNivel(nivel)} XP)`);
    }
    const [topo] = await b.jogadores(1_000_000);
    igual(await liberados(s, topo), AVATARES_E_NIVEIS.map(([a]) => a), "no topo, os 11 na ordem do catálogo");
  } },
  { id: "A2", nome: "conta sem progresso, ou com 0 XP: os QUATRO livres, e mais nenhum", async fn(b) {
    const s = await b.servidor();
    const [sem, zero] = await b.jogadores(null, 0);
    igual(await liberados(s, sem), LIVRES, "sem linha de progresso");
    igual(await liberados(s, zero), LIVRES, "com 0 XP");
    igual(await liberados(s, randomUUID()), LIVRES, "conta que nem existe");
    await reprova(s.query("select king_private.avatares_do_jogador(null)"), "22023", "sem jogador");
  } },
  { id: "A3", nome: "o nível de cada avatar é o do catálogo, e fora dele é nulo", async fn(b) {
    for (const [avatar, nivel] of AVATARES_E_NIVEIS) {
      igual((await b.admin.query("select king_private.nivel_do_avatar($1) as n", [avatar])).rows[0].n, nivel, avatar);
    }
    for (const x of ["", "LEAO", "capivara", "moldura-real", "leao "]) {
      igual((await b.admin.query("select king_private.nivel_do_avatar($1) as n", [x])).rows[0].n, null, `«${x}»`);
    }
  } },
  { id: "A4", nome: "SÓ o servidor do jogo executa a porta: nem o aparelho, nem o anônimo, nem o service_role", async fn(b) {
    const [id] = await b.jogadores(20_000);
    await reprova(liberados(await b.como(id), id), "42501", "o aparelho pediu os próprios avatares");
    await reprova(liberados(await b.anonimo(), id), "42501", "o anônimo pediu");
    for (const papel of ["service_role", "authenticated", "anon", "public"]) {
      const r = await b.admin.query("select has_function_privilege($1, 'king_private.avatares_do_jogador(uuid)', 'execute') as p", [papel]);
      afirmar(r.rows[0].p === false, `${papel} executa a porta`);
    }
    for (const papel of ["king_server", "authenticated", "anon"]) {
      const r = await b.admin.query("select has_function_privilege($1, 'king_private.nivel_do_avatar(text)', 'execute') as p", [papel]);
      afirmar(r.rows[0].p === false, `${papel} executa o catálogo interno`);
    }
    igual((await liberados(await b.servidor(), id)).length, 11, "o servidor do jogo lê");
  } },
  { id: "A5", nome: "o XP que vale é o do BANCO, e ler não muda nada em XP", async fn(b) {
    const s = await b.servidor();
    const [outro, id] = await b.jogadores(xpDoNivel(26), xpDoNivel(6)); // o de outra conta nunca vale
    const antes = await retratoDoXp(b.admin);
    igual(await liberados(s, id), ate(6), "nível 6");
    igual(await liberados(s, outro), ate(26), "a outra conta");
    await b.admin.query("update public.progresso set xp_total = $2 where player_id = $1", [id, xpDoNivel(20)]);
    igual(await liberados(s, id), ate(20), "subiu para o 20: o Leão Imperial libera na hora");
    await b.admin.query("update public.progresso set xp_total = $2 where player_id = $1", [id, xpDoNivel(6)]);
    igual(await b.admin.query("select count(*)::int as n from public.progresso").then((r) => r.rows[0].n), 2, "nenhuma linha nova");
    igual(await retratoDoXp(b.admin), antes, "XP intacto");
  } },
  { id: "A6", nome: "a porta roda como DONO e com caminho de busca vazio: o servidor não lê a tabela por conta própria", async fn(b) {
    const s = await b.servidor();
    const [id] = await b.jogadores(xpDoNivel(9));
    igual(await liberados(s, id), ate(9), "pela porta");
    const r = await b.admin.query(`select prosecdef, proconfig from pg_proc where proname = 'avatares_do_jogador'`);
    afirmar(r.rows[0].prosecdef === true, "não é security definer");
    afirmar((r.rows[0].proconfig ?? []).includes("search_path=\"\""), `search_path: ${JSON.stringify(r.rows[0].proconfig)}`);
  } },
  { id: "A7", nome: "ROLLBACK: as duas funções somem, o progresso fica intacto, e a migração aplica de novo", async fn(b) {
    const [id] = await b.jogadores(xpDoNivel(12));
    const antes = await retratoDoXp(b.admin);
    const sup = await b.supabase();
    await sup.query(ROLLBACK_DESTA_EXECUCAO);
    const r = await b.admin.query("select count(*)::int as n from pg_proc where proname in ('avatares_do_jogador', 'nivel_do_avatar')");
    igual(r.rows[0].n, 0, "funções que ficaram");
    igual(await retratoDoXp(b.admin), antes, "XP depois do rollback");
    await sup.query(MIGRACAO);
    igual(await liberados(await b.servidor(), id), ate(12), "depois de aplicar de novo");
  } },
];

let ROLLBACK_DESTA_EXECUCAO = ROLLBACK;
const MUTACOES = [
  { id: "M1 raposa no nível 2", de: "when p_avatar = 'raposa'                             then  3", para: "when p_avatar = 'raposa'                             then  2", alvos: ["A1", "A3"] },
  { id: "M2 dragão um nível antes", de: "then 26", para: "then 25", alvos: ["A1", "A3"] },
  { id: "M3 um quinto avatar livre", de: "('leao', 'coruja', 'panda', 'sapo') then  1", para: "('leao', 'coruja', 'panda', 'sapo', 'raposa') then  1", alvos: ["A1", "A2", "A3"] },
  { id: "M4 o aparelho executa a porta", de: "grant execute on function king_private.avatares_do_jogador(uuid) to king_server;", para: "grant execute on function king_private.avatares_do_jogador(uuid) to king_server, authenticated;", alvos: ["A4"] },
  { id: "M10 o servidor e o aparelho leem o catálogo interno", de: "revoke all on function king_private.nivel_do_avatar(text) from public, anon, authenticated, service_role, king_server;\n", para: "", alvos: ["A4"] },
  { id: "M5 o service_role executa a porta", de: "from public, anon, authenticated, service_role;\ngrant", para: "from public, anon, authenticated;\ngrant", alvos: ["A4"] },
  { id: "M6 sem security definer", de: "stable\nsecurity definer\nset search_path = ''\nas $$\ndeclare", para: "stable\nset search_path = ''\nas $$\ndeclare", alvos: ["A1", "A2", "A5", "A6"] },
  { id: "M7 o XP vem do argumento errado", de: "where g.player_id = p_id), 0));", para: "limit 1), 0));", alvos: ["A1", "A5"] },
  { id: "M8 conta sem progresso ganha tudo", de: "where g.player_id = p_id), 0));", para: "where g.player_id = p_id), 1000000));", alvos: ["A2"] },
  { id: "M9 rollback esquece uma função", rollback: true, de: "drop function king_private.nivel_do_avatar(text);\n", para: "", alvos: ["A7"] },
];

async function rodar(migracao, rollback, testes) {
  const modelo = `m_${randomBytes(4).toString("hex")}`;
  ROLLBACK_DESTA_EXECUCAO = rollback;
  await criarModelo(modelo, migracao);
  const reprovados = [];
  try {
    for (const t of testes) {
      const b = await bancoDeTeste(modelo);
      try { await t.fn(b); } catch (e) { reprovados.push({ id: t.id, motivo: e.message }); } finally { await b.fechar(); }
    }
  } finally {
    const adm = await conectar("postgres");
    await adm.query(`drop database if exists ${modelo} with (force)`);
    await adm.end();
  }
  return reprovados;
}

const PROVAS = process.argv.includes("--provas");
const dir = mkdtempSync(join(tmpdir(), "king-avatares-sql-"));
let banco = null;
let falhou = false;
try {
  PORTA = await portaLivre();
  banco = new EmbeddedPostgres({
    databaseDir: join(dir, "data"), port: PORTA, user: "postgres", password: SENHA_ADMIN,
    persistent: false, onLog: () => {}, onError: () => {}, authMethod: "scram-sha-256",
    initdbFlags: ["--encoding=UTF8", "--locale=C"],
  });
  await banco.initialise();
  await banco.start();
  const adm = await conectar("postgres");
  await adm.query("create role supa_postgres login nosuperuser inherit password '" + SENHA_SUPABASE + "'");
  await adm.end();

  if (PROVAS) {
    console.log("\nMUTAÇÕES (cada uma precisa REPROVAR os seus alvos)");
    for (const m of MUTACOES) {
      const alvo = m.rollback ? ROLLBACK : MIGRACAO;
      afirmar(alvo.split(m.de).length === 2, `mutação ${m.id}: trecho não encontrado exatamente 1 vez`);
      const testes = TESTES.filter((t) => m.alvos.includes(t.id));
      const reprovados = (m.rollback
        ? await rodar(MIGRACAO, ROLLBACK.replace(m.de, () => m.para), testes)
        : await rodar(MIGRACAO.replace(m.de, () => m.para), ROLLBACK, testes)).map((r) => r.id);
      const faltou = m.alvos.filter((a) => !reprovados.includes(a));
      if (faltou.length > 0) { falhou = true; console.error(`  XX  ${m.id}: sobreviveu em ${faltou.join(", ")}`); }
      else console.log(`  ok  ${m.id}: reprovou ${m.alvos.join(", ")}`);
    }
  }

  console.log("\nAVATARES — migração e rollback originais");
  const reprovados = await rodar(MIGRACAO, ROLLBACK, TESTES);
  for (const t of TESTES) {
    const r = reprovados.find((x) => x.id === t.id);
    if (r) { falhou = true; console.error(`  XX  ${t.id} ${t.nome}\n        ${r.motivo}`); }
    else console.log(`  ok  ${t.id} ${t.nome}`);
  }
  console.log(`\n${TESTES.length - reprovados.length}/${TESTES.length} testes verdes${PROVAS ? `, ${MUTACOES.length} mutações` : ""}`);
} catch (e) {
  falhou = true;
  console.error("\nERRO DE INFRAESTRUTURA:", e?.message ?? e);
} finally {
  if (banco) await banco.stop().catch(() => {});
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); }
  catch (e) { console.warn(`\naviso: a pasta temporária ${dir} ficou para trás (${e?.code ?? e}); pode apagar à mão.`); }
}
console.log(falhou ? "\nREPROVADO\n" : "\nAPROVADO\n");
process.exit(falhou ? 1 : 0);
