// TESTES DO PERFIL PÚBLICO DO RANKING (20261207140000_perfil_do_ranking.sql) — Postgres REAL, descartável, local.
//
// O mesmo arranjo de scripts/testar-rankings-sql.mjs: Postgres 17 embutido num diretório temporário FORA do
// repositório, só em 127.0.0.1; bootstrap que emula o mínimo do Supabase (papéis, auth.uid(), privilégios
// padrão permissivos); as migrações de produção de que esta depende, a dos rankings e, por cima, a do perfil —
// aplicadas pelo papel NÃO superusuário `supa_postgres` (dono de `players`, como o `postgres` do Supabase).
// A escrita é feita COMO a conta (`set role authenticated` + `request.jwt.claims`), pelo mesmo caminho que a
// tela usa (UPDATE em `players` sob a política "cada um atualiza o próprio perfil"). Contas e nomes SINTÉTICOS.
//
// Com `--provas`, cada proteção é removida por MUTAÇÃO EM MEMÓRIA do texto da migração (ou do rollback) — o
// arquivo em disco nunca é tocado — e os testes que dependem dela precisam REPROVAR.
//
//   node scripts/testar-perfil-ranking-sql.mjs [--provas]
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
  "supabase/migrations/20261001120000_sequencia.sql",
  "supabase/migrations/20261025130000_credito_com_conta_excluida.sql",
  "supabase/migrations/20261026120000_retencao_das_lapides.sql",
  "supabase/migrations/20261120120000_recordes.sql",
  "supabase/migrations/20261121120000_xp_penalidade_rei.sql",
  "supabase/migrations/20261202120000_avatares.sql",
].map(ler);
const RANKINGS = ler("supabase/migrations/20261207130000_rankings.sql");
const MIGRACAO = ler("supabase/migrations/20261207140000_perfil_do_ranking.sql");
const ROLLBACK = ler("supabase/rollback/20261207140000_perfil_do_ranking_rollback.sql");

const xpDoNivel = (n) => 25 * (n - 1) * (n + 2);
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
  c.on("error", () => {});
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
    await c.query("alter table public.players owner to supa_postgres");
    await c.query("alter default privileges for role king_progress_owner in schema king_private grant execute on functions to anon, authenticated, service_role");
    await c.query("alter default privileges for role king_progress_owner in schema public grant execute on functions to anon, authenticated, service_role");
  } finally { await c.end(); }
  const s = await conectar(nome, "supa_postgres", SENHA_SUPABASE);
  try { await s.query(RANKINGS); await s.query(migracao); } finally { await s.end(); }
}

let contador = 0;
let ROLLBACK_DESTA_EXECUCAO = ROLLBACK;
let MIGRACAO_DESTA_EXECUCAO = MIGRACAO;
async function bancoDeTeste(modelo) {
  const nome = `t_${++contador}_${randomBytes(3).toString("hex")}`;
  const adm = await conectar("postgres");
  await adm.query(`create database ${nome} template ${modelo} owner supa_postgres`);
  await adm.end();
  const admin = await conectar(nome);
  const abertos = [admin];
  const b = {
    admin,
    async supabase() { const c = await conectar(nome, "supa_postgres", SENHA_SUPABASE); abertos.push(c); return c; },
    async anonimo() { const c = await conectar(nome); abertos.push(c); await c.query("set role anon"); return c; },
    /** Uma conexão COMO a conta (o que a API do Supabase faz com o JWT dela). */
    async como(sub) {
      const c = await conectar(nome);
      abertos.push(c);
      await c.query("set role authenticated");
      await c.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub, role: "authenticated" })]);
      return c;
    },
    async conta(xp = 0) {
      const id = randomUUID();
      await admin.query("insert into auth.users (id) values ($1)", [id]); // o gatilho cria o `players`
      if (xp > 0) await b.lancarTotal(id, xp, "2026-12-08T12:00:00Z");
      return id;
    },
    async lancar(id, xp, criadoEm) {
      const partida = randomUUID();
      const fim = new Date(Date.parse(criadoEm) - 60_000).toISOString();
      const inicio = new Date(Date.parse(criadoEm) - 40 * 60_000).toISOString();
      await admin.query("insert into king_private.partidas (id, iniciada_em, terminada_em, humanos, bots, versao_regra) values ($1, $2, $3, 2, 2, 1)", [partida, inicio, fim]);
      await admin.query("insert into public.progresso (player_id) values ($1) on conflict do nothing", [id]);
      await admin.query("insert into public.xp_eventos (player_id, partida_id, motivo, posicao, xp_delta, criado_em) values ($1, $2, 'partida_concluida', 1, $3, $4)", [id, partida, xp, criadoEm]);
      await admin.query("update public.progresso set xp_total = xp_total + $2, atualizado_em = $3 where player_id = $1", [id, xp, criadoEm]);
    },
    async lancarTotal(id, total, criadoEm) {
      let resto = total, t = Date.parse(criadoEm);
      while (resto > 0) { const x = Math.min(150, resto); await b.lancar(id, x, new Date(t).toISOString()); resto -= x; t -= 1000; }
    },
    /** A escrita da TELA: UPDATE do próprio perfil, devolvendo o que ficou gravado (RLS: lê o próprio). */
    async gravar(c, id, campos) {
      const sets = Object.keys(campos).map((k, i) => `${k} = $${i + 2}`).join(", ");
      const r = await c.query(`update public.players set ${sets} where id = $1 returning display_name, avatar_id`, [id, ...Object.values(campos)]);
      return r.rows[0] ?? null;
    },
    async perfil(id) { return (await admin.query("select display_name, avatar_id from public.players where id = $1", [id])).rows[0]; },
    async ranking(periodo, eu) {
      return (await admin.query("select king_private.ranking_xp_em($1, 50, $2, $3) as r", [periodo, eu, "2026-12-08T13:00:00Z"])).rows[0].r;
    },
    async fechar() {
      for (const c of abertos) await c.end().catch(() => {});
      const a = await conectar("postgres");
      await a.query(`drop database if exists ${nome} with (force)`);
      await a.end();
    },
  };
  return b;
}

async function reprova(promessa, codigo, msg) {
  try { await promessa; } catch (e) {
    afirmar(!codigo || e.code === codigo, `${msg}: esperava ${codigo}, veio ${e.code} (${e.message})`);
    return;
  }
  throw new Error(`${msg}: passou e devia ter sido recusado`);
}

const TESTES = [
  { id: "P1", nome: "a própria conta grava o nome: pontas aparadas, 2 e 14 caracteres aceitos (acentos e emoji contam 1)", async fn(b) {
    const id = await b.conta();
    const c = await b.como(id);
    igual(await b.gravar(c, id, { display_name: "  Tito Rei  " }), { display_name: "Tito Rei", avatar_id: null }, "aparado");
    igual((await b.gravar(c, id, { display_name: "Jo" })).display_name, "Jo", "2 caracteres");
    igual((await b.gravar(c, id, { display_name: "Ação Çãoé 1234" })).display_name, "Ação Çãoé 1234", "14 com acentos");
    igual((await b.gravar(c, id, { display_name: "Rei 👑" })).display_name, "Rei 👑", "emoji");
  } },
  { id: "P2", nome: "nome curto, longo, com controle ou invisível: 22023 e NADA muda", async fn(b) {
    const id = await b.conta();
    const c = await b.como(id);
    await b.gravar(c, id, { display_name: "Antes" });
    for (const [nome, rotulo] of [["J", "1 caractere"], ["  J  ", "1 depois de aparar"], ["Quinze Letras X", "15"],
      ["Ti\tto", "tab no meio"], ["Tito\n", "quebra na ponta"], ["Ti\u200bto", "zero-width"], ["\u202eotiT", "bidi"],
      ["Ti\u0007to", "BEL"], ["Ti\u0085to", "C1"], ["\ufeffTito", "BOM"]]) {
      await reprova(b.gravar(c, id, { display_name: nome }), "22023", `nome ${rotulo}`);
    }
    igual((await b.perfil(id)).display_name, "Antes", "nada mudou");
  } },
  { id: "P3", nome: "OPT-OUT: vazio ou só espaços vira NULL (o ranking volta a mostrar 'Jogador')", async fn(b) {
    const id = await b.conta(300);
    const c = await b.como(id);
    await b.gravar(c, id, { display_name: "Visivel" });
    igual((await b.gravar(c, id, { display_name: "   " })).display_name, null, "só espaços");
    await b.gravar(c, id, { display_name: "Visivel" });
    igual((await b.gravar(c, id, { display_name: null })).display_name, null, "null");
    igual((await b.ranking("historico", id)).topo[0].nome, null, "o ranking não mostra nome");
  } },
  { id: "P4", nome: "AVATAR: só do catálogo e liberado pelo nível; acima do nível ou desconhecido vira o padrão (NULL)", async fn(b) {
    const id = await b.conta(); // nível 1
    const c = await b.como(id);
    igual((await b.gravar(c, id, { avatar_id: "panda" })).avatar_id, "panda", "livre no nível 1");
    igual((await b.gravar(c, id, { avatar_id: "raposa" })).avatar_id, null, "raposa (nível 3) no nível 1");
    igual((await b.gravar(c, id, { avatar_id: "dragao" })).avatar_id, null, "dragão (26) no nível 1");
    igual((await b.gravar(c, id, { avatar_id: "capivara" })).avatar_id, null, "fora do catálogo");
    await b.lancarTotal(id, xpDoNivel(3), "2026-12-08T12:30:00Z"); // sobe para o nível 3
    igual((await b.gravar(c, id, { avatar_id: "raposa" })).avatar_id, "raposa", "raposa no nível 3");
    igual((await b.gravar(c, id, { avatar_id: "macaco" })).avatar_id, null, "macaco (6) no nível 3");
    // a mesma regra em INSERT (o perfil que nasce já com preferência)
    const novo = randomUUID();
    await b.admin.query("alter table auth.users disable trigger on_auth_user_created");
    await b.admin.query("insert into auth.users (id) values ($1)", [novo]);
    await b.admin.query("alter table auth.users enable trigger on_auth_user_created");
    await b.admin.query("insert into public.players (id, display_name, avatar_id) values ($1, ' Novo ', 'fenix')", [novo]);
    igual(await b.perfil(novo), { display_name: "Novo", avatar_id: null }, "insert");
  } },
  { id: "P5", nome: "ninguém grava o perfil de OUTRA conta (RLS: 0 linhas), nem anônimo", async fn(b) {
    const [eu, outro] = [await b.conta(), await b.conta()];
    const c = await b.como(eu);
    igual(await b.gravar(c, outro, { display_name: "Invasor" }), null, "update de outro");
    igual((await b.perfil(outro)).display_name, null, "o outro intacto");
    const a = await b.anonimo();
    const r = await a.query("update public.players set display_name = 'Anon' where id = $1", [outro]);
    igual(r.rowCount, 0, "anônimo");
  } },
  { id: "P6", nome: "RANKING: quem optou aparece com nome e avatar; quem não optou, 'Jogador' (NULL) e sem avatar", async fn(b) {
    const [a, c2] = [await b.conta(xpDoNivel(3) + 50), await b.conta(100)];
    await b.gravar(await b.como(a), a, { display_name: "Ana", avatar_id: "raposa" });
    const r = await b.ranking("historico", c2);
    igual(r.topo.map((l) => [l.nome, l.avatar]), [["Ana", "raposa"], [null, null]], "topo");
    igual([r.eu.nome, r.eu.avatar], [null, null], "o próprio bloco de quem não optou");
    afirmar(!/[0-9a-f]{8}-[0-9a-f]{4}-/i.test(JSON.stringify(r)), "nenhum UUID na saída");
  } },
  { id: "P7", nome: "a função do gatilho não é executável por anon, authenticated, service_role nem king_server", async fn(b) {
    const r = await b.admin.query(`select r, has_function_privilege(r, 'king_private.perfil_publico_valido()', 'execute') as pode
      from unnest(array['anon', 'authenticated', 'service_role', 'king_server']) as r`);
    igual(r.rows.filter((x) => x.pode).map((x) => x.r), [], "quem executa");
  } },
  { id: "P8", nome: "ROLLBACK: tira gatilho e função, mantém os nomes gravados; reaplicar volta a valer", async fn(b) {
    const id = await b.conta();
    await b.gravar(await b.como(id), id, { display_name: "Fica" });
    const sup = await b.supabase();
    await sup.query(ROLLBACK_DESTA_EXECUCAO);
    const r = await b.admin.query(`select (select count(*) from pg_trigger where tgname = 'players_perfil_publico')::int as gatilhos,
      (select count(*) from pg_proc where proname = 'perfil_publico_valido')::int as funcoes`);
    igual(r.rows[0], { gatilhos: 0, funcoes: 0 }, "esquema depois do rollback");
    igual((await b.perfil(id)).display_name, "Fica", "o nome ficou");
    await sup.query(MIGRACAO_DESTA_EXECUCAO);
    await reprova(b.gravar(await b.como(id), id, { display_name: "X" }), "22023", "reaplicada");
  } },
];

const MUTACOES = [
  { id: "M1 sem aparar as pontas", de: "    v_nome := regexp_replace(new.display_name, '^[[:space:]]+|[[:space:]]+$', '', 'g');", para: "    v_nome := new.display_name;", alvos: ["P1", "P3"] },
  { id: "M2 sem o mínimo de 2", de: "char_length(v_nome) < 2 or ", para: "", alvos: ["P2", "P8"] },
  { id: "M3 sem barrar controle/invisível", de: "    if new.display_name ~ '[\\x01-\\x1f\\x7f-\\x9f\\u00ad\\u200b-\\u200f\\u2028-\\u202e\\u2060-\\u2064\\ufeff]' then", para: "    if false then", alvos: ["P2"] },
  { id: "M4 avatar sem conferir o nível", de: "    if v_exige is null or v_exige > v_nivel then", para: "    if v_exige is null then", alvos: ["P4"] },
  { id: "M5 a API executa a função", de: "revoke all on function king_private.perfil_publico_valido() from public, anon, authenticated, service_role, king_server;", para: "grant execute on function king_private.perfil_publico_valido() to authenticated;", alvos: ["P7"] },
  { id: "M6 rollback esquece o gatilho", rollback: true, de: "drop trigger players_perfil_publico on public.players;\n", para: "", alvos: ["P8"] },
];

async function rodar(migracao, rollback, testes) {
  const modelo = `m_${randomBytes(4).toString("hex")}`;
  ROLLBACK_DESTA_EXECUCAO = rollback;
  MIGRACAO_DESTA_EXECUCAO = migracao;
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
const dir = mkdtempSync(join(tmpdir(), "king-perfil-ranking-sql-"));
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
    console.log("\nMUTAÇÕES / CONTRAPROVAS (cada uma precisa REPROVAR os seus alvos)");
    for (const m of MUTACOES) {
      const alvo = m.rollback ? ROLLBACK : MIGRACAO;
      afirmar(alvo.split(m.de).length === 2, `mutação ${m.id}: trecho não encontrado exatamente 1 vez`);
      const testes = TESTES.filter((t) => m.alvos.includes(t.id));
      const reprovados = m.rollback
        ? await rodar(MIGRACAO, ROLLBACK.replace(m.de, () => m.para), testes)
        : await rodar(MIGRACAO.replace(m.de, () => m.para), ROLLBACK, testes);
      const ids = reprovados.map((r) => r.id);
      const faltou = m.alvos.filter((a) => !ids.includes(a));
      if (faltou.length > 0) { falhou = true; console.error(`  XX  ${m.id}: sobreviveu em ${faltou.join(", ")}`); }
      else console.log(`  ok  ${m.id}: reprovou ${m.alvos.join(", ")}\n        ex.: ${reprovados[0].motivo.slice(0, 160)}`);
    }
  }

  console.log("\nPERFIL DO RANKING — migração e rollback originais");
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
