// TESTES DOS RANKINGS DE XP (07/12/2026) — Postgres REAL, descartável, com conexões independentes.
//
// Sobe um Postgres 17 embutido (o mesmo `embedded-postgres` das outras suítes SQL) num diretório temporário
// FORA do repositório, aplica o bootstrap que emula o mínimo do Supabase, as migrações de produção de que esta
// depende e, por cima, a dos rankings — aplicada por um papel NÃO superusuário (`supa_postgres`, membro do
// dono e dono de `public.players`, como o `postgres` do SQL Editor do Supabase). Cada teste roda num banco
// próprio, clonado do modelo, e tudo é destruído no fim. Contas, nomes e XP são SINTÉTICOS.
//
// O que se prova: as bordas da semana e do mês no fuso de São Paulo; o histórico pelo xp_total; o desempate
// determinístico; o bloco do próprio jogador (dentro e fora do topo, e sem eventos); nenhum UUID na saída;
// lápide e conta excluída fora; o limite máximo; só `authenticated` executa; ler não muda nada; o rollback.
//
// Com `--provas`, cada proteção é removida por uma MUTAÇÃO EM MEMÓRIA do texto da migração (ou do rollback)
// — o arquivo em disco nunca é tocado — e os testes que dependem dela precisam REPROVAR.
//
//   node scripts/testar-rankings-sql.mjs [--provas]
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
const MIGRACAO = ler("supabase/migrations/20261207130000_rankings.sql");
const ROLLBACK = ler("supabase/rollback/20261207130000_rankings_rollback.sql");

const xpDoNivel = (n) => 25 * (n - 1) * (n + 2);
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const afirmar = (cond, msg) => { if (!cond) throw new Error(msg); };
/** JSON com as chaves em ordem: o jsonb do Postgres não preserva a ordem de inserção. */
const canonico = (v) => JSON.stringify(v, (_, x) => (x && typeof x === "object" && !Array.isArray(x)
  ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
const igual = (a, b, msg) => afirmar(canonico(a) === canonico(b), `${msg}: ${canonico(a)} ≠ ${canonico(b)}`);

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
    // No Supabase, quem aplica as migrações (`postgres`) é o DONO de `players`: só o dono concede SELECT e cria
    // política nela. Aqui o mesmo papel não superusuário passa a ser o dono.
    await c.query("alter table public.players owner to supa_postgres");
    // OS PRIVILÉGIOS PADRÃO PERMISSIVOS, como os do Supabase: toda função nova do dono nasceria executável
    // pelos três papéis da API. É contra isto que a migração revoga explicitamente.
    await c.query("alter default privileges for role king_progress_owner in schema king_private grant execute on functions to anon, authenticated, service_role");
    await c.query("alter default privileges for role king_progress_owner in schema public grant execute on functions to anon, authenticated, service_role");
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
  const b = {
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
    /** Uma conta com perfil público (nome, avatar) e, opcionalmente, XP total já creditado sem eventos. */
    async jogador({ nome: apelido = null, avatar = null } = {}) {
      const id = randomUUID();
      await admin.query("insert into auth.users (id) values ($1)", [id]); // o gatilho cria o `players`
      await admin.query("update public.players set display_name = $2, avatar_id = $3 where id = $1", [id, apelido, avatar]);
      return id;
    },
    /** Um lançamento do servidor no ledger (como `creditar_partida` faria), com a data do lançamento. */
    async lancar(id, xp, criadoEm) {
      const partida = randomUUID();
      const fim = new Date(Date.parse(criadoEm) - 60_000).toISOString();
      const inicio = new Date(Date.parse(criadoEm) - 40 * 60_000).toISOString();
      await admin.query("insert into king_private.partidas (id, iniciada_em, terminada_em, humanos, bots, versao_regra) values ($1, $2, $3, 2, 2, 1)", [partida, inicio, fim]);
      await admin.query("insert into public.progresso (player_id) values ($1) on conflict do nothing", [id]);
      await admin.query("insert into public.xp_eventos (player_id, partida_id, motivo, posicao, xp_delta, criado_em) values ($1, $2, 'partida_concluida', 1, $3, $4)", [id, partida, xp, criadoEm]);
      await admin.query("update public.progresso set xp_total = xp_total + $2, atualizado_em = $3 where player_id = $1", [id, xp, criadoEm]);
    },
    /** Vários lançamentos até somar `total` (o ledger aceita no máximo 150 por partida). */
    async lancarTotal(id, total, criadoEm) {
      let resto = total;
      let t = Date.parse(criadoEm);
      while (resto > 0) {
        const x = Math.min(150, resto);
        await b.lancar(id, x, new Date(t).toISOString());
        resto -= x; t -= 1000;
      }
    },
    async ranking(periodo, limite, eu, agora) {
      return (await admin.query("select king_private.ranking_xp_em($1, $2, $3, $4) as r", [periodo, limite, eu, agora])).rows[0].r;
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
const nomes = (r) => r.topo.map((l) => l.nome);
async function retrato(admin) {
  const r = await admin.query(`select (select coalesce(sum(xp_total),0) from public.progresso)::bigint as total,
    (select count(*) from public.xp_eventos)::bigint as lancamentos,
    (select coalesce(sum(xp_delta),0) from public.xp_eventos)::bigint as soma,
    (select count(*) from public.players)::bigint as perfis`);
  return JSON.stringify(r.rows[0]);
}

const TESTES = [
  { id: "R1", nome: "SEMANAL: segunda 00:00 a domingo 23:59:59 de São Paulo (não UTC)", async fn(b) {
    const [ant, ini, dom, prox] = [await b.jogador({ nome: "Antes" }), await b.jogador({ nome: "Inicio" }),
      await b.jogador({ nome: "Domingo" }), await b.jogador({ nome: "Proxima" })];
    await b.lancar(ant, 100, "2026-12-07T02:59:59Z");  // dom 06/12 23:59:59 em SP: semana ANTERIOR
    await b.lancar(ini, 50, "2026-12-07T03:00:00Z");   // seg 07/12 00:00:00 em SP: começa a semana
    await b.lancar(dom, 40, "2026-12-14T02:59:59Z");   // dom 13/12 23:59:59 em SP: ainda é a semana
    await b.lancar(prox, 30, "2026-12-14T03:00:00Z");  // seg 14/12 00:00 em SP: semana seguinte
    const r = await b.ranking("semanal", 50, null, "2026-12-10T15:00:00Z");
    igual(nomes(r), ["Inicio", "Domingo"], "quem entra na semana de 07/12");
    igual([Date.parse(r.inicio), Date.parse(r.fim)], [Date.parse("2026-12-07T03:00:00Z"), Date.parse("2026-12-14T03:00:00Z")], "bordas");
    // domingo 23:30 em SP = segunda 02:30 UTC: o agora ainda é a semana de 07/12
    igual(nomes(await b.ranking("semanal", 50, null, "2026-12-14T02:30:00Z")), ["Inicio", "Domingo"], "domingo à noite em SP");
    igual(nomes(await b.ranking("semanal", 50, null, "2026-12-14T03:00:00Z")), ["Proxima"], "virou a semana em SP");
    igual(nomes(await b.ranking("semanal", 50, null, "2026-12-07T02:00:00Z")), ["Antes"], "a semana anterior");
  } },
  { id: "R2", nome: "MENSAL: mês civil de São Paulo, com as viradas de 30/11→01/12 e 31/12→01/01", async fn(b) {
    const [nov, dez1, dez31, jan] = [await b.jogador({ nome: "Novembro" }), await b.jogador({ nome: "Dez1" }),
      await b.jogador({ nome: "Dez31" }), await b.jogador({ nome: "Janeiro" })];
    await b.lancar(nov, 100, "2026-12-01T02:59:59Z");  // 30/11 23:59:59 em SP
    await b.lancar(dez1, 60, "2026-12-01T03:00:00Z");  // 01/12 00:00 em SP
    await b.lancar(dez31, 50, "2027-01-01T02:59:59Z"); // 31/12 23:59:59 em SP
    await b.lancar(jan, 40, "2027-01-01T03:00:00Z");   // 01/01 00:00 em SP
    const r = await b.ranking("mensal", 50, null, "2026-12-15T12:00:00Z");
    igual(nomes(r), ["Dez1", "Dez31"], "dezembro de SP");
    igual([Date.parse(r.inicio), Date.parse(r.fim)], [Date.parse("2026-12-01T03:00:00Z"), Date.parse("2027-01-01T03:00:00Z")], "bordas");
    igual(nomes(await b.ranking("mensal", 50, null, "2026-12-01T02:30:00Z")), ["Novembro"], "30/11 23:30 em SP ainda é novembro");
    igual(nomes(await b.ranking("mensal", 50, null, "2027-01-01T03:00:00Z")), ["Janeiro"], "virou o ano em SP");
  } },
  { id: "R3", nome: "HISTÓRICO: o xp_total de todo o tempo, com o nível pela curva oficial", async fn(b) {
    const [a, c] = [await b.jogador({ nome: "Velho" }), await b.jogador({ nome: "Novo" })];
    await b.lancarTotal(a, xpDoNivel(9), "2026-01-10T12:00:00Z");
    await b.lancarTotal(c, xpDoNivel(6) + 10, "2026-12-08T12:00:00Z");
    const r = await b.ranking("historico", 50, null, "2026-12-08T13:00:00Z");
    igual(r.topo.map((l) => [l.posicao, l.nome, l.nivel, l.xp]), [[1, "Velho", 9, xpDoNivel(9)], [2, "Novo", 6, xpDoNivel(6) + 10]], "histórico");
    igual([r.inicio, r.fim], [null, null], "sem bordas no histórico");
    // no semanal, o nível continua o do XP TOTAL, e o XP é só o do período
    const s = await b.ranking("semanal", 50, null, "2026-12-08T13:00:00Z");
    igual(s.topo.map((l) => [l.nome, l.nivel, l.xp]), [["Novo", 6, xpDoNivel(6) + 10]], "semanal: nível do total, XP do período");
  } },
  { id: "R4", nome: "DESEMPATE: XP desc; quem chegou ao valor primeiro; por fim a chave estável (nunca exposta)", async fn(b) {
    const ids = [];
    for (const n of ["Tarde", "Cedo", "Gemeo1", "Gemeo2", "Maior"]) ids.push(await b.jogador({ nome: n }));
    const [tarde, cedo, g1, g2, maior] = ids;
    await b.lancar(cedo, 50, "2026-12-08T10:00:00Z"); await b.lancar(cedo, 50, "2026-12-08T11:00:00Z");
    await b.lancar(tarde, 100, "2026-12-08T12:00:00Z");
    await b.lancar(g1, 100, "2026-12-09T09:00:00Z"); await b.lancar(g2, 100, "2026-12-09T09:00:00Z");
    await b.lancar(maior, 101, "2026-12-10T09:00:00Z");
    const r = await b.ranking("semanal", 50, null, "2026-12-11T12:00:00Z");
    const gemeos = [[g1, "Gemeo1"], [g2, "Gemeo2"]].sort((x, y) => (x[0] < y[0] ? -1 : 1)).map((x) => x[1]);
    igual(nomes(r), ["Maior", "Cedo", "Tarde", ...gemeos], "ordem");
    igual(r.topo.map((l) => l.posicao), [1, 2, 3, 4, 5], "posições contínuas");
    for (let i = 0; i < 3; i++) igual(nomes(await b.ranking("semanal", 50, null, "2026-12-11T12:00:00Z")), nomes(r), "mesma ordem ao repetir");
  } },
  { id: "R5", nome: "BLOCO DO PRÓPRIO JOGADOR: dentro e fora do topo, 1º lugar, empate com quem está acima", async fn(b) {
    const ids = [];
    for (const [n, xp] of [["A", 150], ["B", 120], ["C", 100], ["Eu", 70], ["E", 70], ["F", 10]]) {
      const id = await b.jogador({ nome: n });
      ids.push(id);
      await b.lancar(id, xp, `2026-12-08T1${ids.length}:00:00Z`);
    }
    const [a, , , eu, e] = ids;
    const r = await b.ranking("semanal", 2, eu, "2026-12-09T12:00:00Z");
    igual(nomes(r), ["A", "B"], "topo com limite 2");
    igual(r.total, 6, "total classificado");
    igual(r.eu, { posicao: 4, nome: "Eu", avatar: null, nivel: 1, xp: 70, faltam: 31, no_topo: false }, "fora do topo: faltam 100 − 70 + 1");
    const r1 = await b.ranking("semanal", 2, a, "2026-12-09T12:00:00Z");
    igual([r1.eu.posicao, r1.eu.faltam, r1.eu.no_topo], [1, null, true], "o 1º não tem a quem passar");
    const r5 = await b.ranking("semanal", 50, e, "2026-12-09T12:00:00Z");
    igual([r5.eu.posicao, r5.eu.faltam], [5, 1], "empatado com quem chegou antes: falta 1 XP");
    igual((await b.ranking("semanal", 50, null, "2026-12-09T12:00:00Z")).eu, null, "sem jogador, sem bloco");
  } },
  { id: "R6", nome: "PRIVACIDADE: nenhum UUID, player_id ou e-mail na saída; só os campos públicos", async fn(b) {
    const ids = [];
    for (let i = 0; i < 4; i++) { const id = await b.jogador({ nome: `J${i}`, avatar: "leao" }); ids.push(id); await b.lancar(id, 20 + i, "2026-12-08T12:00:00Z"); }
    const semEvento = await b.jogador({ nome: "Zero" });
    for (const periodo of ["semanal", "mensal", "historico"]) {
      for (const eu of [ids[0], semEvento]) {
        const r = await b.ranking(periodo, 50, eu, "2026-12-09T12:00:00Z");
        const texto = JSON.stringify(r);
        afirmar(!UUID_RE.test(texto), `${periodo}: UUID na saída: ${texto}`);
        for (const id of ids) afirmar(!texto.includes(id) && !texto.includes(id.replace(/-/g, "")), `${periodo}: id na saída`);
        afirmar(!/player_id|email|e-mail|@/i.test(texto), `${periodo}: campo privado na saída`);
        igual(Object.keys(r).sort(), ["eu", "fim", "inicio", "limite", "periodo", "topo", "total"], `${periodo}: chaves do envelope`);
        for (const l of r.topo) igual(Object.keys(l).sort(), ["avatar", "nivel", "nome", "posicao", "xp"], `${periodo}: chaves da linha`);
        igual(Object.keys(r.eu).sort(), ["avatar", "faltam", "nivel", "no_topo", "nome", "posicao", "xp"], `${periodo}: chaves do bloco`);
      }
    }
    // pela porta da API, com o JWT de verdade
    const api = (await (await b.como(ids[1])).query("select public.ranking_xp('semanal', 50) as r")).rows[0].r;
    afirmar(!UUID_RE.test(JSON.stringify(api)), "API: UUID na saída");
  } },
  { id: "R7", nome: "LÁPIDE e CONTA EXCLUÍDA ficam fora (topo, total e o próprio bloco)", async fn(b) {
    const [viva, lapide, excluida] = [await b.jogador({ nome: "Viva" }), await b.jogador({ nome: "Lapide" }), await b.jogador({ nome: "Excluida" })];
    for (const id of [viva, lapide, excluida]) await b.lancar(id, 90, "2026-12-08T12:00:00Z");
    await b.admin.query("insert into king_private.contas_excluidas (player_id) values ($1)", [lapide]); // conta viva com lápide
    await b.admin.query("delete from auth.users where id = $1", [excluida]); // exclusão de verdade (cascata + lápide)
    for (const periodo of ["semanal", "mensal", "historico"]) {
      const r = await b.ranking(periodo, 50, lapide, "2026-12-09T12:00:00Z");
      igual(nomes(r), ["Viva"], `${periodo}: só a conta viva`);
      igual(r.total, 1, `${periodo}: total`);
      igual(r.eu, null, `${periodo}: a lápide não recebe bloco`);
    }
  } },
  { id: "R8", nome: "LIMITE: máximo 100 linhas; limite inválido e período inválido são recusados", async fn(b) {
    // 130 contas num lote (as contas antes: o gatilho que cria o perfil só roda no fim do comando)
    const lote = (await b.admin.query("insert into auth.users (id) select gen_random_uuid() from generate_series(1, 130) returning id")).rows.map((l) => l.id);
    await b.admin.query(`
      with novos as (select u.id, u.n::int as n from unnest($1::uuid[]) with ordinality as u (id, n)),
           p as (insert into king_private.partidas (id, iniciada_em, terminada_em, humanos, bots, versao_regra)
                 select n.id, '2026-12-08T10:00:00Z', '2026-12-08T10:30:00Z', 2, 2, 1 from novos as n returning id),
           g as (insert into public.progresso (player_id, xp_total) select n.id, n.n from novos as n returning player_id)
      insert into public.xp_eventos (player_id, partida_id, motivo, posicao, xp_delta, criado_em)
      select n.id, n.id, 'partida_concluida', 1, n.n, '2026-12-08T11:00:00Z' from novos as n`, [lote]);
    const r = await b.ranking("semanal", 1000, null, "2026-12-09T12:00:00Z");
    igual([r.topo.length, r.limite, r.total], [100, 100, 130], "pedido de 1000");
    igual(r.topo[99].posicao, 100, "última linha");
    igual((await b.ranking("semanal", 7, null, "2026-12-09T12:00:00Z")).topo.length, 7, "limite 7");
    await reprova(b.ranking("semanal", 0, null, "2026-12-09T12:00:00Z"), "22023", "limite 0");
    await reprova(b.ranking("semanal", null, null, "2026-12-09T12:00:00Z"), "22023", "limite nulo");
    await reprova(b.ranking("anual", 10, null, "2026-12-09T12:00:00Z"), "22023", "período anual");
    await reprova(b.ranking(null, 10, null, "2026-12-09T12:00:00Z"), "22023", "período nulo");
    // pela API: o limite padrão é 50
    const [eu] = [await b.jogador({ nome: "Api" })];
    const api = (await (await b.como(eu)).query("select public.ranking_xp('historico') as r")).rows[0].r;
    igual([api.topo.length, api.limite], [50, 50], "padrão da API");
  } },
  { id: "R9", nome: "CONTA SEM EVENTOS: fora do topo, bloco próprio com XP 0 e nível 1; ranking vazio é []", async fn(b) {
    const eu = await b.jogador({ nome: "Nova", avatar: "coruja" });
    const abandono = await b.jogador({ nome: "Abandono" }); // partida creditada com 0 XP: não classifica
    await b.lancar(abandono, 0, "2026-12-08T12:00:00Z");
    for (const periodo of ["semanal", "mensal", "historico"]) {
      const r = await b.ranking(periodo, 50, eu, "2026-12-09T12:00:00Z");
      igual([r.topo, r.total], [[], 0], `${periodo}: vazio`);
      igual(r.eu, { posicao: null, nome: "Nova", avatar: "coruja", nivel: 1, xp: 0, faltam: null, no_topo: false }, `${periodo}: bloco`);
    }
    // com eventos antigos (outra semana), a semana atual continua sem ele
    await b.lancar(eu, 80, "2026-11-20T12:00:00Z");
    const s = await b.ranking("semanal", 50, eu, "2026-12-09T12:00:00Z");
    igual([s.eu.posicao, s.eu.xp, s.topo.length], [null, 0, 0], "semana sem eventos");
    igual((await b.ranking("historico", 50, eu, "2026-12-09T12:00:00Z")).eu.posicao, 1, "no histórico ele aparece");
  } },
  { id: "R10", nome: "A PORTA: só authenticated executa; anon, service_role e servidor não; a interna é do dono; definer + search_path vazio", async fn(b) {
    const eu = await b.jogador({ nome: "Eu" });
    const outro = await b.jogador({ nome: "Outro" });
    await b.lancar(eu, 30, new Date(Date.now() - 60_000).toISOString());
    await b.lancar(outro, 60, new Date(Date.now() - 60_000).toISOString());
    const c = await b.como(eu);
    const r = (await c.query("select public.ranking_xp('semanal', 10) as r")).rows[0].r;
    igual([nomes(r), r.eu.posicao, r.eu.faltam], [["Outro", "Eu"], 2, 31], "pela API, o bloco é de quem pergunta");
    await reprova((await b.anonimo()).query("select public.ranking_xp('semanal', 10)"), "42501", "anônimo");
    await reprova(c.query("select king_private.ranking_xp_em('semanal', 10, $1, now())", [outro]), "42501", "o aparelho chama a interna");
    await reprova((await b.servidor()).query("select public.ranking_xp('semanal', 10)"), "42501", "servidor do jogo");
    for (const [papel, fn, esperado] of [
      ["authenticated", "public.ranking_xp(text, integer)", true], ["anon", "public.ranking_xp(text, integer)", false],
      ["service_role", "public.ranking_xp(text, integer)", false], ["public", "public.ranking_xp(text, integer)", false],
      ["king_server", "public.ranking_xp(text, integer)", false],
      ["authenticated", "king_private.ranking_xp_em(text, integer, uuid, timestamptz)", false],
      ["anon", "king_private.ranking_xp_em(text, integer, uuid, timestamptz)", false],
      ["service_role", "king_private.ranking_xp_em(text, integer, uuid, timestamptz)", false],
      ["king_server", "king_private.ranking_xp_em(text, integer, uuid, timestamptz)", false],
    ]) {
      const q = await b.admin.query("select has_function_privilege($1, $2, 'execute') as p", [papel, fn]);
      igual(q.rows[0].p, esperado, `${papel} executa ${fn}`);
    }
    const f = await b.admin.query(`select proname, prosecdef, proconfig, provolatile from pg_proc where proname in ('ranking_xp', 'ranking_xp_em') order by proname`);
    for (const l of f.rows) {
      afirmar(l.prosecdef === true, `${l.proname} não é security definer`);
      afirmar((l.proconfig ?? []).includes('search_path=""'), `${l.proname} search_path: ${JSON.stringify(l.proconfig)}`);
      igual(l.provolatile, "s", `${l.proname} é stable`);
    }
    // o RLS de players para o aparelho NÃO mudou: cada um continua vendo só o próprio perfil
    igual((await c.query("select count(*)::int as n from public.players")).rows[0].n, 1, "o aparelho lê só o próprio perfil");
    igual((await (await b.anonimo()).query("select count(*)::int as n from public.players")).rows[0].n, 0, "o anônimo não lê perfis");
  } },
  { id: "R11", nome: "AVATAR e NOME: o avatar só aparece se for do catálogo E liberado pelo nível; nome nulo fica nulo", async fn(b) {
    const ok = await b.jogador({ nome: "Fenix", avatar: "fenix" });
    const travado = await b.jogador({ nome: "Travado", avatar: "dragao" });
    const fora = await b.jogador({ nome: "Fora", avatar: "<img src=x>" });
    const semNome = await b.jogador({});
    await b.lancarTotal(ok, xpDoNivel(23), "2026-12-08T12:00:00Z");
    await b.lancarTotal(travado, xpDoNivel(25), "2026-12-08T12:00:00Z");
    await b.lancar(fora, 90, "2026-12-08T12:00:00Z");
    await b.lancar(semNome, 50, "2026-12-08T12:00:00Z");
    const r = await b.ranking("historico", 50, null, "2026-12-09T12:00:00Z");
    igual(r.topo.map((l) => [l.nome, l.avatar, l.nivel]), [["Travado", null, 25], ["Fenix", "fenix", 23], ["Fora", null, 1], [null, null, 1]], "avatares");
  } },
  { id: "R12", nome: "SÓ LEITURA: consultar (inclusive na virada) não muda XP, ledger nem perfis", async fn(b) {
    const ids = [await b.jogador({ nome: "X" }), await b.jogador({ nome: "Y" })];
    await b.lancar(ids[0], 120, "2026-12-08T12:00:00Z");
    await b.lancar(ids[1], 40, "2026-12-13T12:00:00Z");
    const antes = await retrato(b.admin);
    for (const agora of ["2026-12-09T12:00:00Z", "2026-12-14T03:00:00Z", "2027-01-01T03:00:00Z"]) {
      for (const p of ["semanal", "mensal", "historico"]) await b.ranking(p, 100, ids[0], agora);
    }
    await (await b.como(ids[1])).query("select public.ranking_xp('semanal', 100)");
    igual(await retrato(b.admin), antes, "nada mudou");
    igual(nomes(await b.ranking("semanal", 50, null, "2026-12-14T03:00:00Z")), [], "semana nova começa vazia");
    igual(nomes(await b.ranking("historico", 50, null, "2026-12-14T03:00:00Z")), ["X", "Y"], "o histórico continua inteiro");
  } },
  { id: "R13", nome: "ROLLBACK: funções, índice, política e SELECT somem; XP intacto; a migração aplica de novo", async fn(b) {
    const id = await b.jogador({ nome: "R" });
    await b.lancar(id, 77, "2026-12-08T12:00:00Z");
    const antes = await retrato(b.admin);
    const sup = await b.supabase();
    await sup.query(ROLLBACK_DESTA_EXECUCAO);
    const q = await b.admin.query(`select
      (select count(*) from pg_proc where proname in ('ranking_xp', 'ranking_xp_em'))::int as funcoes,
      (select count(*) from pg_indexes where indexname = 'xp_eventos_por_data')::int as indices,
      (select count(*) from pg_policies where policyname = 'players_ranking_le_o_perfil_publico')::int as politicas,
      has_column_privilege('king_progress_owner', 'public.players', 'display_name', 'select') as le_nome`);
    igual(q.rows[0], { funcoes: 0, indices: 0, politicas: 0, le_nome: false }, "o que ficou");
    igual(await retrato(b.admin), antes, "XP depois do rollback");
    await sup.query(MIGRACAO);
    igual(nomes(await b.ranking("semanal", 50, null, "2026-12-09T12:00:00Z")), ["R"], "depois de aplicar de novo");
  } },
];

let ROLLBACK_DESTA_EXECUCAO = ROLLBACK;
const MUTACOES = [
  { id: "M1 sem o filtro de período", de: "       and e.criado_em >= v_inicio and e.criado_em < v_fim\n", para: "", alvos: ["R1", "R2"] },
  { id: "M2 o UUID volta para a saída", de: "jsonb_build_object('posicao', t.posicao, 'nome', t.nome,", para: "jsonb_build_object('player_id', t.player_id, 'posicao', t.posicao, 'nome', t.nome,", alvos: ["R6"] },
  { id: "M3 semana e mês em UTC", de: "v_local := p_agora at time zone 'America/Sao_Paulo';", para: "v_local := p_agora at time zone 'UTC';", alvos: ["R1", "R2"] },
  { id: "M4 lápide não filtrada", de: "     where not exists (select 1 from king_private.contas_excluidas as l where l.player_id = p.id)\n", para: "", alvos: ["R7"] },
  { id: "M5 sem limite máximo", de: "v_limite := least(p_limite, 100);", para: "v_limite := p_limite;", alvos: ["R8"] },
  { id: "M6 desempate pelo mais recente", de: "s.chegou_em asc nulls last", para: "s.chegou_em desc nulls last", alvos: ["R4"] },
  { id: "M7 o anônimo executa", de: "grant execute on function public.ranking_xp(text, integer) to authenticated;", para: "grant execute on function public.ranking_xp(text, integer) to authenticated, anon;", alvos: ["R10"] },
  { id: "M8 faltam sem o +1 do desempate", de: "m.xp_acima - m.xp + 1", para: "m.xp_acima - m.xp", alvos: ["R5", "R10"] },
  { id: "M9 avatar sem conferir o nível", de: "case when king_private.nivel_do_avatar(o.avatar_id) <= o.nivel then o.avatar_id end as avatar", para: "o.avatar_id as avatar", alvos: ["R11"] },
  { id: "M10 conta sem XP no período entra no topo", de: "     where s.xp > 0\n", para: "", alvos: ["R9"] },
  { id: "M11 rollback esquece a política", rollback: true, de: "drop policy players_ranking_le_o_perfil_publico on public.players;\n", para: "", alvos: ["R13"] },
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
const dir = mkdtempSync(join(tmpdir(), "king-rankings-sql-"));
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

  console.log("\nRANKINGS — migração e rollback originais");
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
