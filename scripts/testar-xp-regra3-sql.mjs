// TESTES DA MIGRATION DA REGRA 3 DE XP (20261207120000_xp_regra3.sql) — Postgres REAL, descartável, local.
//
// O mesmo arranjo de scripts/testar-xp-torneio-sql.mjs: um PostgreSQL 17 embutido (`embedded-postgres`,
// devDependency do projeto) num diretório temporário FORA do repositório, só em 127.0.0.1, porta livre. O
// bootstrap emula o mínimo do Supabase (papéis, auth.uid(), privilégios padrão permissivos); as migrations
// reais do progresso, a v2, a de torneio e, por cima, a regra 3 — aplicadas por um papel NÃO superusuário
// (`supa_postgres`, membro do dono), como o `postgres` do SQL Editor. Cada teste roda num banco clonado do
// modelo. Contas e XP são SINTÉTICOS. Ao terminar, tudo é destruído. Nada aqui toca Supabase, VPS ou produção.
//
//   npm run test:xp-regra3-sql          (compila engine + servidor antes: o T19 usa o repositório real)
//   KING_SO_TESTES=T03,T14 node scripts/testar-xp-regra3-sql.mjs
//   KING_MUTACAO_SQL='{"de":"…","para":"…"}' node scripts/testar-xp-regra3-sql.mjs   (contraprova: muda a migration EM MEMÓRIA)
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
const ANTES = [
  "supabase/migrations/20260830120000_identidade.sql",
  "supabase/migrations/20260925120000_progresso.sql",
  "supabase/migrations/20261001120000_sequencia.sql",
  "supabase/migrations/20261025130000_credito_com_conta_excluida.sql",
  "supabase/migrations/20261026120000_retencao_das_lapides.sql",
  "supabase/migrations/20261120120000_recordes.sql",
].map(ler);
const V2 = ler("supabase/migrations/20261121120000_xp_penalidade_rei.sql");
const TORNEIO = ler("supabase/migrations/20261124120000_xp_torneio.sql");
const SO_TESTES = process.env.KING_SO_TESTES ? process.env.KING_SO_TESTES.split(",") : null;
const MUTACOES = process.env.KING_MUTACAO_SQL ? [JSON.parse(process.env.KING_MUTACAO_SQL)].flat() : [];
const V3 = MUTACOES.reduce((texto, m) => {
  if (texto.split(m.de).length !== 2) throw new Error("mutação: trecho não encontrado exatamente 1 vez: " + m.de.slice(0, 60));
  return texto.split(m.de).join(m.para);
}, ler("supabase/migrations/20261207120000_xp_regra3.sql"));
const ROLLBACK = ler("supabase/rollback/20261207120000_xp_regra3_rollback.sql");

const { calcularXp, CONFIG_XP_ATIVA } = await import(new URL("packages/engine/dist/index.js", RAIZ).href);

const afirmar = (cond, msg) => { if (!cond) throw new Error(msg); };
const igual = (a, b, msg) => afirmar(JSON.stringify(a) === JSON.stringify(b), `${msg}: esperava ${JSON.stringify(b)}, veio ${JSON.stringify(a)}`);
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

/** Modelos: com/sem a migration de torneio, com/sem a regra 3. */
async function criarModelo(nome, { torneio = true, v3 = true } = {}) {
  const adm = await conectar("postgres");
  await adm.query(`create database ${nome} owner supa_postgres`);
  await adm.end();
  const c = await conectar(nome);
  try {
    await c.query(BOOTSTRAP);
    for (const m of ANTES) await c.query(m);
    await c.query(`alter role king_server login password '${SENHA_SERVIDOR}'`);
    await c.query("grant king_progress_owner to supa_postgres");
    await c.query("grant usage on schema auth to supa_postgres");
  } finally { await c.end(); }
  const s = await conectar(nome, "supa_postgres", SENHA_SUPABASE);
  try {
    await s.query(V2);
    if (torneio) await s.query(TORNEIO);
    if (v3) await s.query(V3);
  } finally { await s.end(); }
}

let contador = 0;
async function banco(modelo = "modelo") {
  const nome = `t_${++contador}_${randomBytes(3).toString("hex")}`;
  const adm = await conectar("postgres");
  await adm.query(`create database ${nome} template ${modelo} owner supa_postgres`);
  await adm.end();
  const admin = await conectar(nome);
  const abertos = [admin];
  return {
    nome, admin,
    async servidor() { const c = await conectar(nome, "king_server", SENHA_SERVIDOR); abertos.push(c); return c; },
    async supabase() { const c = await conectar(nome, "supa_postgres", SENHA_SUPABASE); abertos.push(c); return c; },
    async como(sub) {
      const c = await conectar(nome);
      abertos.push(c);
      await c.query("set role authenticated");
      if (sub) await c.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub, role: "authenticated" })]);
      return c;
    },
    async anonimo() { const c = await conectar(nome); abertos.push(c); await c.query("set role anon"); return c; },
    async jogadores(n) {
      const ids = [];
      for (let i = 0; i < n; i++) { const id = randomUUID(); await admin.query("insert into auth.users (id) values ($1)", [id]); ids.push(id); }
      return ids.sort();
    },
    async fechar() {
      for (const c of abertos) await c.end().catch(() => {});
      const adm = await conectar("postgres");
      await adm.query(`drop database if exists ${nome} with (force)`);
      await adm.end();
    },
  };
}

async function reprova(promessa, codigo, msg) {
  try { await promessa; } catch (e) {
    afirmar(!codigo || e.code === codigo, `${msg}: esperava ${codigo}, veio ${e.code} (${e.message})`);
    return e;
  }
  throw new Error(`${msg}: passou e devia ter sido recusado`);
}

// ── chamadas ──
const CHAMADA_V3 = "select player_id, posicao, xp_delta, novo from king_private.creditar_v3($1::text, $2::text, $3::text, $4::text, $5::timestamptz, $6::timestamptz, $7::smallint, $8::smallint, $9::jsonb)";
const CHAMADA_V2 = "select player_id, posicao, xp_delta, novo from king_private.creditar_partida_v2($1::uuid, $2::timestamptz, $3::timestamptz, $4::smallint, $5::smallint, $6::jsonb)";

let minuto = 0;
/** Um intervalo de partida por chamada, todos em 10/03/2026 (São Paulo), sem se sobrepor. */
function janela(dia = "2026-03-10", hora = 9) {
  const ini = Date.parse(`${dia}T${String(hora).padStart(2, "0")}:00:00-03:00`) + (minuto++) * 40 * 60_000;
  return { ini: new Date(ini).toISOString(), fim: new Date(ini + 35 * 60_000).toISOString() };
}
/** O humano como o SERVIDOR o manda: a composição é a do MOTOR (calcularXp), nunca uma conta deste teste. */
function humano(player_id, { modalidade = "tradicional_online", fase = "inicial", posicao = 1, pontos = 0, participou = true, maos = 10 } = {}) {
  const c = calcularXp({ modalidade, maosConcluidas: maos, posicao, pontos, fase }, CONFIG_XP_ATIVA);
  const z = !participou || !c.elegivel;
  return {
    player_id, posicao, pontos, participou,
    base: z ? 0 : c.base, bonus_classificacao: z ? 0 : c.bonusClassificacao, bonus_desempenho: z ? 0 : c.bonusDesempenho,
    bonus_fase: z ? 0 : c.bonusFase, total: z ? 0 : c.total,
  };
}
async function creditarPartida(c, humanos, { partida = randomUUID(), quando = janela(), bots = 4 - humanos.length } = {}) {
  const { rows } = await c.query(CHAMADA_V3, [partida, "partida_v3", "tradicional_online", "inicial", quando.ini, quando.fim, humanos.length, bots, JSON.stringify(humanos)]);
  return { partida, linhas: rows };
}
async function creditarMesa(c, humanos, { torneio = randomUUID(), fase = 0, mesa = 0, modalidade = "torneio_online_16", nomeDaFase = "inicial", quando = janela(), id } = {}) {
  const lanc = id ?? `${torneio}:${fase}:${mesa}`;
  const { rows } = await c.query(CHAMADA_V3, [lanc, "mesa_torneio_v3", modalidade, nomeDaFase, quando.ini, quando.fim, humanos.length, 4 - humanos.length, JSON.stringify(humanos)]);
  return { id: lanc, torneio, linhas: rows };
}
const xpDe = (linhas, id) => linhas.find((l) => l.player_id === id)?.xp_delta;
const total = async (admin, id) => (await admin.query("select xp_total from public.progresso where player_id = $1", [id])).rows[0]?.xp_total ?? 0;
async function livroIntegro(admin) {
  const r = (await admin.query(`select
      (select count(*)::int from public.progresso g
        where g.xp_total <> (select coalesce(sum(e.xp_delta), 0) from public.xp_eventos e where e.player_id = g.player_id)) as saldo,
      (select count(*)::int from public.xp_eventos e where e.motivo in ('partida_v3', 'mesa_torneio_v3')
        and not exists (select 1 from public.xp_composicao_v3 k where k.evento_id = e.id and k.total = e.xp_delta and k.player_id = e.player_id)) as sem_composicao`)).rows[0];
  igual(r, { saldo: 0, sem_composicao: 0 }, "livro íntegro (saldo = soma do ledger; todo lançamento v3 com a sua composição)");
}
/** O retrato do esquema que a regra 3 toca — para provar que o rollback volta ao EXATO de antes. */
async function retrato(admin) {
  return (await admin.query(`select
      (select json_agg(json_build_object('n', conname, 'd', pg_get_constraintdef(oid)) order by conname) from pg_constraint where conrelid = 'public.xp_eventos'::regclass) as checks,
      (select json_agg(json_build_object('c', column_name, 'nulo', is_nullable) order by column_name) from information_schema.columns where table_schema = 'public' and table_name = 'xp_eventos') as colunas,
      (select json_agg(indexname order by indexname) from pg_indexes where schemaname = 'public' and tablename = 'xp_eventos') as indices,
      (select md5(prosrc) from pg_proc where oid = 'king_private.sequencia_de(uuid)'::regprocedure) as sequencia,
      to_regclass('public.xp_composicao_v3') is null as sem_composicao,
      to_regclass('king_private.lancamentos_v3') is null as sem_registro`)).rows[0];
}

/** Segura a linha da conta até todas as tarefas estarem esperando por ela; depois solta (corrida de verdade). */
async function simultaneos(b, contaId, tarefas) {
  const trava = await b.supabase();
  await trava.query("begin");
  await trava.query("select 1 from public.progresso where player_id = $1 for update", [contaId]);
  const todas = Promise.all(tarefas.map((t) => t()));
  let esperando = 0;
  for (let i = 0; i < 200 && esperando < tarefas.length; i++) {
    esperando = Number((await b.admin.query("select count(*)::int n from pg_stat_activity where wait_event_type = 'Lock' and datname = current_database()")).rows[0].n);
    if (esperando < tarefas.length) await new Promise((r) => setTimeout(r, 50));
  }
  await trava.query("commit");
  return { resultados: await todas, esperando };
}

const TESTES = [
  { id: "T01", nome: "aplica sobre o esquema real (com torneio) e cria o que promete; só o king_server executa a porta", fn: async (b) => {
    const r = (await b.admin.query(`select
      to_regclass('king_private.lancamentos_v3') is not null as registro, to_regclass('public.xp_composicao_v3') is not null as composicao,
      (select count(*)::int from information_schema.columns where table_name = 'xp_eventos' and column_name = 'lancamento_v3') as coluna,
      has_function_privilege('king_server', 'king_private.creditar_v3(text,text,text,text,timestamptz,timestamptz,smallint,smallint,jsonb)', 'execute') as servidor,
      has_function_privilege('authenticated', 'king_private.creditar_v3(text,text,text,text,timestamptz,timestamptz,smallint,smallint,jsonb)', 'execute') as autenticado,
      has_function_privilege('anon', 'king_private.creditar_v3(text,text,text,text,timestamptz,timestamptz,smallint,smallint,jsonb)', 'execute') as anonimo,
      has_function_privilege('service_role', 'king_private.creditar_v3(text,text,text,text,timestamptz,timestamptz,smallint,smallint,jsonb)', 'execute') as servico,
      has_table_privilege('king_server', 'public.xp_composicao_v3', 'select') as servidor_le,
      has_table_privilege('authenticated', 'public.xp_composicao_v3', 'insert') as autenticado_grava,
      (select relrowsecurity from pg_class where oid = 'public.xp_composicao_v3'::regclass) as rls,
      (select pg_get_userbyid(proowner) from pg_proc where proname = 'creditar_v3') as dono`)).rows[0];
    igual(r, { registro: true, composicao: true, coluna: 1, servidor: true, autenticado: false, anonimo: false, servico: false,
      servidor_le: false, autenticado_grava: false, rls: true, dono: "king_progress_owner" }, "objetos e privilégios");
    const s = await b.servidor();
    await reprova(s.query("select * from public.xp_composicao_v3"), "42501", "o servidor não lê tabela");
    await reprova(s.query("select * from king_private.lancamentos_v3"), "42501", "o servidor não lê o registro");
  } },
  { id: "T02", nome: "tradicional 10 mãos: credita a composição do MOTOR, grava ledger + progresso + composição e devolve novo", fn: async (b) => {
    const [a, c] = await b.jogadores(2);
    const s = await b.servidor();
    const ha = humano(a, { posicao: 1, pontos: 420 }), hc = humano(c, { posicao: 2, pontos: -120 });
    const { partida, linhas } = await creditarPartida(s, [ha, hc]);
    afirmar(ha.total > 0 && hc.total > 0, "o motor deu XP aos dois");
    igual(linhas.map((l) => [l.player_id, l.posicao, l.xp_delta, l.novo]), [[a, 1, ha.total, true], [c, 2, hc.total, true]], "lançamentos");
    igual([await total(b.admin, a), await total(b.admin, c)], [ha.total, hc.total], "saldo");
    const k = (await b.admin.query("select player_id, motivo, modalidade, fase, posicao, pontos, base, bonus_classificacao, bonus_desempenho, bonus_fase, reducao_diaria, total, regra from public.xp_composicao_v3 where partida_id = $1 order by player_id", [partida])).rows;
    igual(k[0], { player_id: a, motivo: "partida_v3", modalidade: "tradicional_online", fase: "inicial", posicao: 1, pontos: 420,
      base: ha.base, bonus_classificacao: ha.bonus_classificacao, bonus_desempenho: ha.bonus_desempenho, bonus_fase: ha.bonus_fase, reducao_diaria: 0, total: ha.total, regra: 3 }, "composição");
    const p = (await b.admin.query("select versao_regra, humanos, bots from king_private.partidas where id = $1", [partida])).rows[0];
    igual(p, { versao_regra: 3, humanos: 2, bots: 2 }, "partida registrada pela regra 3");
    const e = (await b.admin.query("select distinct motivo, lancamento_v3 from public.xp_eventos where partida_id = $1", [partida])).rows;
    igual(e, [{ motivo: "partida_v3", lancamento_v3: partida }], "ledger com a origem da regra 3");
    await livroIntegro(b.admin);
  } },
  { id: "T03", nome: "IDEMPOTÊNCIA: o mesmo lançamento (tradicional e mesa) reenviado devolve o gravado, sem somar; id da mesa normalizado", fn: async (b) => {
    const [a, c] = await b.jogadores(2);
    const s = await b.servidor();
    const quando = janela();
    const hs = [humano(a, { posicao: 1, pontos: 300 }), humano(c, { posicao: 3, pontos: -300 })];
    const um = await creditarPartida(s, hs, { quando });
    const dois = await creditarPartida(s, hs, { quando, partida: um.partida });
    igual(dois.linhas.map((l) => [l.xp_delta, l.novo]), um.linhas.map((l) => [l.xp_delta, false]), "tradicional repetida");
    const torneio = randomUUID();
    const hm = [humano(a, { modalidade: "torneio_online_16", posicao: 2, pontos: 100 })];
    const m1 = await creditarMesa(s, hm, { torneio, fase: 0, mesa: 3 });
    const m2 = await creditarMesa(s, hm, { torneio, fase: 0, mesa: 3, id: `${torneio.toUpperCase()}:00:03` });
    igual([m1.linhas[0].novo, m2.linhas[0].novo, m2.linhas[0].xp_delta], [true, false, m1.linhas[0].xp_delta], "mesa repetida (id em maiúsculas e com zeros à esquerda)");
    igual(await total(b.admin, a), hs[0].total + hm[0].total, "saldo sem dupla soma");
    igual(Number((await b.admin.query("select count(*) from public.xp_eventos where player_id = $1", [a])).rows[0].count), 2, "dois lançamentos, não quatro");
    await livroIntegro(b.admin);
  } },
  { id: "T04", nome: "ATOMICIDADE: conta inexistente no meio derruba a chamada inteira — nem registro, nem partida, nem ledger, nem progresso", fn: async (b) => {
    const [a] = await b.jogadores(1);
    const fantasma = "ffffffff-ffff-4fff-bfff-ffffffffffff"; // ordena DEPOIS: a linha de progresso de `a` já teria nascido
    const s = await b.servidor();
    const partida = randomUUID();
    await reprova(creditarPartida(s, [humano(a), humano(fantasma, { posicao: 2 })], { partida }), "23503", "conta que nunca existiu");
    const r = (await b.admin.query(`select
      (select count(*)::int from king_private.lancamentos_v3) as registros, (select count(*)::int from king_private.partidas where id = $1) as partidas,
      (select count(*)::int from public.xp_eventos) as eventos, (select count(*)::int from public.progresso) as progresso,
      (select count(*)::int from public.xp_composicao_v3) as composicoes`, [partida])).rows[0];
    igual(r, { registros: 0, partidas: 0, eventos: 0, progresso: 0, composicoes: 0 }, "nada gravado");
    // e numa transação do servidor desfeita depois da chamada: nada fica (ledger, progresso e composição juntos)
    await s.query("begin");
    await creditarMesa(s, [humano(a, { modalidade: "torneio_online_32", posicao: 1, pontos: 650, fase: "final" })], { modalidade: "torneio_online_32", nomeDaFase: "final", fase: 3, mesa: 0 });
    await s.query("rollback");
    igual((await b.admin.query("select (select count(*)::int from public.xp_eventos) e, (select count(*)::int from public.xp_composicao_v3) k, (select count(*)::int from king_private.lancamentos_v3) l")).rows[0], { e: 0, k: 0, l: 0 }, "transação desfeita leva tudo");
  } },
  { id: "T05", nome: "RLS: a conta A lê só a PRÓPRIA composição; B não vê a de A; anônimo e escrita direta recusados", fn: async (b) => {
    const [a, c] = await b.jogadores(2);
    const s = await b.servidor();
    await creditarPartida(s, [humano(a, { posicao: 1, pontos: 200 }), humano(c, { posicao: 2, pontos: -200 })]);
    await creditarMesa(s, [humano(a, { modalidade: "torneio_online_16" }), humano(c, { modalidade: "torneio_online_16", posicao: 4, pontos: -650 })]);
    const comoA = await b.como(a), comoC = await b.como(c), semConta = await b.como(null);
    const deA = (await comoA.query("select player_id from public.xp_composicao_v3")).rows;
    const deC = (await comoC.query("select player_id from public.xp_composicao_v3")).rows;
    igual([deA.length, deA.every((x) => x.player_id === a), deC.length, deC.every((x) => x.player_id === c)], [2, true, 2, true], "cada um só as suas");
    igual((await comoC.query("select count(*)::int n from public.xp_composicao_v3 where player_id = $1", [a])).rows[0].n, 0, "B não enxerga A");
    igual((await semConta.query("select count(*)::int n from public.xp_composicao_v3")).rows[0].n, 0, "sem sub, nada");
    await reprova((await b.anonimo()).query("select * from public.xp_composicao_v3"), "42501", "anônimo");
    await reprova(comoA.query("update public.xp_composicao_v3 set total = 999"), "42501", "jogador não altera");
    await reprova(comoA.query("select * from king_private.creditar_v3('x','partida_v3','tradicional_online','inicial',now(),now(),2::smallint,2::smallint,'[]')"), "42501", "jogador não chama a porta");
  } },
  { id: "T06", nome: "LÁPIDE: conta excluída antes do crédito fica de fora; os outros recebem; repetir continua igual", fn: async (b) => {
    const [a, excluida] = await b.jogadores(2);
    await b.admin.query("delete from auth.users where id = $1", [excluida]); // cascata → lápide em contas_excluidas
    const s = await b.servidor();
    const hs = [humano(a, { posicao: 1, pontos: 500 }), humano(excluida, { posicao: 2, pontos: 100 })];
    const { partida, linhas } = await creditarPartida(s, hs);
    igual(linhas.map((l) => l.player_id), [a], "só a conta viva");
    igual((await b.admin.query("select count(*)::int n from public.xp_eventos where player_id = $1", [excluida])).rows[0].n, 0, "nada para a excluída");
    const mesa = await creditarMesa(s, [humano(excluida, { modalidade: "torneio_online_16" })]);
    igual(mesa.linhas, [], "mesa só com a excluída: nenhum lançamento");
    const de_novo = await creditarPartida(s, hs, { partida });
    igual(de_novo.linhas.map((l) => [l.player_id, l.novo]), [[a, false]], "reenvio devolve o gravado");
    await livroIntegro(b.admin);
  } },
  { id: "T07", nome: "CHECK: v3 até 1000 e nada além; os motivos antigos NÃO afrouxaram (150 e 500); composição que não fecha é recusada", fn: async (b) => {
    const [a] = await b.jogadores(1);
    const s = await b.servidor();
    const { partida } = await creditarPartida(s, [humano(a), humano((await b.jogadores(1))[0], { posicao: 2 })]);
    const su = await b.supabase(); // dono (como o SQL Editor): só o CHECK o segura
    await su.query("set role king_progress_owner");
    const outra = randomUUID();
    await su.query("insert into king_private.partidas (id, iniciada_em, terminada_em, humanos, bots, versao_regra) values ($1, now() - interval '1 hour', now(), 2, 2, 1)", [outra]);
    await reprova(su.query("insert into public.xp_eventos (player_id, partida_id, motivo, posicao, xp_delta) values ($1, $2, 'partida_concluida', 1, 151)", [a, outra]), "23514", "regra 1/2 continua com teto 150");
    const t = randomUUID();
    await su.query("insert into king_private.torneios (id, formato, humanos, humanos_efetivos, efetivos_ate_o_fim, fatos_sha256, encerrado_em) values ($1, 'mini16', 1, 1, 1, repeat('a', 64), now())", [t]);
    await reprova(su.query("insert into public.xp_eventos (player_id, torneio_id, motivo, posicao, xp_delta) values ($1, $2, 'torneio_concluido', 1, 501)", [a, t]), "23514", "torneio continua com teto 500");
    const m = `${randomUUID()}:0:0`;
    await su.query("insert into king_private.lancamentos_v3 (id, motivo, modalidade, fase, torneio_id, indice_fase, indice_mesa, terminada_em, humanos, bots) values ($1, 'mesa_torneio_v3', 'torneio_online_16', 'inicial', split_part($1, ':', 1)::uuid, 0, 0, now(), 1, 3)", [m]);
    await reprova(su.query("insert into public.xp_eventos (player_id, lancamento_v3, motivo, posicao, xp_delta) values ($1, $2, 'mesa_torneio_v3', 1, 1001)", [a, m]), "23514", "v3 acima de 1000");
    await su.query("insert into public.xp_eventos (player_id, lancamento_v3, motivo, posicao, xp_delta) values ($1, $2, 'mesa_torneio_v3', 1, 1000)", [a, m]);
    await reprova(su.query("insert into public.xp_eventos (player_id, partida_id, motivo, posicao, xp_delta) values ($1, $2, 'partida_v3', 1, 10)", [a, outra]), "23514", "partida_v3 sem o registro do lançamento");
    await reprova(su.query("insert into public.xp_eventos (player_id, partida_id, motivo, posicao, xp_delta) values ($1, null, 'partida_concluida', 1, 10)", [a]), "23514", "partida_concluida sem partida");
    await reprova(su.query("insert into public.xp_eventos (player_id, partida_id, motivo, posicao, xp_delta) values ($1, $2, 'motivo_novo', 1, 10)", [a, outra]), "23514", "motivo desconhecido");
    const ev = (await su.query("select id from public.xp_eventos where partida_id = $1 and player_id = $2", [partida, a])).rows[0].id;
    await reprova(su.query("update public.xp_composicao_v3 set total = total + 1 where evento_id = $1", [ev]), "23514", "composição que não fecha");
    await reprova(su.query("update public.xp_composicao_v3 set regra = 2 where evento_id = $1", [ev]), "23514", "regra diferente de 3");
  } },
  { id: "T08", nome: "VALIDAÇÃO na porta: campos a mais, soma errada, XP de quem não participou, fase/mesa incoerentes, composição e motivo inválidos", fn: async (b) => {
    const [a, c] = await b.jogadores(2);
    const s = await b.servidor();
    const ok = [humano(a), humano(c, { posicao: 2 })];
    const casos = [
      ["campo a mais (xp)", () => creditarPartida(s, [{ ...ok[0], xp: 999 }, ok[1]])],
      ["redução vinda de fora", () => creditarPartida(s, [{ ...ok[0], reducao_diaria: 0 }, ok[1]])],
      ["soma não fecha", () => creditarPartida(s, [{ ...ok[0], total: ok[0].total + 1 }, ok[1]])],
      ["XP para quem não participou", () => creditarPartida(s, [{ ...ok[0], participou: false }, ok[1]])],
      ["total acima de 1000", () => creditarPartida(s, [{ ...ok[0], base: 1001, total: 1001 + ok[0].bonus_classificacao + ok[0].bonus_desempenho + ok[0].bonus_fase }, ok[1]])],
      ["pontos fora da faixa", () => creditarPartida(s, [{ ...ok[0], pontos: 5001 }, ok[1]])],
      ["posição 5", () => creditarPartida(s, [{ ...ok[0], posicao: 5 }, ok[1]])],
      ["jogador repetido", () => creditarPartida(s, [ok[0], { ...ok[0], posicao: 2 }])],
      ["tradicional com 1 humano", () => creditarPartida(s, [ok[0]])],
      ["humanos declarados ≠ lista", () => s.query(CHAMADA_V3, [randomUUID(), "partida_v3", "tradicional_online", "inicial", janela().ini, janela().fim, 3, 1, JSON.stringify(ok)])],
      ["fase que não bate com o índice", () => creditarMesa(s, [humano(a, { modalidade: "torneio_online_16" })], { fase: 1, nomeDaFase: "inicial" })],
      ["16 não tem quartas", () => creditarMesa(s, [humano(a, { modalidade: "torneio_online_16" })], { fase: 1, nomeDaFase: "quartas" })],
      ["mesa fora da fase (copa, semifinal tem 2)", () => creditarMesa(s, [humano(a, { modalidade: "torneio_online_32", fase: "semifinal" })], { modalidade: "torneio_online_32", fase: 2, mesa: 2, nomeDaFase: "semifinal" })],
      ["id da mesa malformado", () => creditarMesa(s, [humano(a, { modalidade: "torneio_online_16" })], { id: "abc:0:0" })],
      ["mesa com modalidade tradicional", () => creditarMesa(s, [humano(a)], { modalidade: "tradicional_online" })],
      ["motivo desconhecido", () => s.query(CHAMADA_V3, [randomUUID(), "partida_v4", "tradicional_online", "inicial", janela().ini, janela().fim, 2, 2, JSON.stringify(ok)])],
      ["fim no futuro", () => creditarPartida(s, ok, { quando: { ini: new Date(Date.now() + 3_600_000).toISOString(), fim: new Date(Date.now() + 7_200_000).toISOString() } })],
    ];
    for (const [nome, f] of casos) await reprova(f(), "22023", nome);
    igual((await b.admin.query("select (select count(*)::int from public.xp_eventos) e, (select count(*)::int from king_private.lancamentos_v3) l")).rows[0], { e: 0, l: 0 }, "nada gravado");
  } },
  { id: "T09", nome: "REDUÇÃO DIÁRIA mantida: da 7ª tradicional com XP do dia (v2 e v3 somadas) em diante, total ÷ 4, registrada na composição", fn: async (b) => {
    const [a, c] = await b.jogadores(2);
    const s = await b.servidor();
    const dia = "2026-04-02";
    // 3 pela regra 2 e 3 pela regra 3, no mesmo dia: 6 partidas com XP
    for (let i = 0; i < 3; i++) {
      const j = janela(dia, 8);
      await s.query(CHAMADA_V2, [randomUUID(), j.ini, j.fim, 2, 2, JSON.stringify([
        { player_id: a, posicao: 1, participou: true, capturou_rei: false }, { player_id: c, posicao: 2, participou: true, capturou_rei: false }])]);
    }
    for (let i = 0; i < 3; i++) await creditarPartida(s, [humano(a), humano(c, { posicao: 2 })], { quando: janela(dia, 8) });
    const ha = humano(a, { posicao: 1, pontos: 650 });
    const setima = await creditarPartida(s, [ha, humano(c, { posicao: 2 })], { quando: janela(dia, 8) });
    igual(xpDe(setima.linhas, a), Math.trunc(ha.total / 4), "7ª: ÷4");
    const k = (await b.admin.query("select reducao_diaria, total, base + bonus_classificacao + bonus_desempenho + bonus_fase as motor from public.xp_composicao_v3 where partida_id = $1 and player_id = $2", [setima.partida, a])).rows[0];
    igual(k, { reducao_diaria: ha.total - Math.trunc(ha.total / 4), total: Math.trunc(ha.total / 4), motor: ha.total }, "composição registra a redução");
    // a mesa de torneio NÃO entra na conta nem é reduzida
    const hm = humano(a, { modalidade: "torneio_online_16", posicao: 1, pontos: 300 });
    const m = await creditarMesa(s, [hm], { quando: janela(dia, 8) });
    igual(xpDe(m.linhas, a), hm.total, "mesa cheia, mesmo depois da 7ª tradicional");
    // outro dia: volta cheio
    const ha2 = humano(a, { posicao: 1, pontos: 0 });
    igual(xpDe((await creditarPartida(s, [ha2, humano(c, { posicao: 2 })], { quando: janela("2026-04-03", 8) })).linhas, a), ha2.total, "dia seguinte cheio");
    await livroIntegro(b.admin);
  } },
  { id: "T10", nome: "SOBREPOSIÇÃO (tradicional): partida que se sobrepõe a outra creditada da mesma conta rende 0, com composição zerada", fn: async (b) => {
    const [a, c, d] = await b.jogadores(3);
    const s = await b.servidor();
    const j = janela("2026-05-01", 10);
    await s.query(CHAMADA_V2, [randomUUID(), j.ini, j.fim, 2, 2, JSON.stringify([
      { player_id: a, posicao: 1, participou: true, capturou_rei: false }, { player_id: c, posicao: 2, participou: true, capturou_rei: false }])]);
    const meio = { ini: new Date(Date.parse(j.ini) + 10 * 60_000).toISOString(), fim: new Date(Date.parse(j.fim) + 10 * 60_000).toISOString() };
    const hd = humano(d, { posicao: 2, pontos: 50 });
    const r = await creditarPartida(s, [humano(a, { posicao: 1, pontos: 650 }), hd], { quando: meio });
    igual([xpDe(r.linhas, a), xpDe(r.linhas, d)], [0, hd.total], "só quem se sobrepôs zera");
    const k = (await b.admin.query("select base, total, posicao, pontos from public.xp_composicao_v3 where partida_id = $1 and player_id = $2", [r.partida, a])).rows[0];
    igual(k, { base: 0, total: 0, posicao: 1, pontos: 650 }, "composição zerada, fatos preservados");
    await livroIntegro(b.admin);
  } },
  { id: "T11", nome: "SEM DUAS REGRAS: partida já creditada pela v2 chega pela v3 → devolve o da v2, nada novo", fn: async (b) => {
    const [a, c] = await b.jogadores(2);
    const s = await b.servidor();
    const partida = randomUUID(), j = janela();
    await s.query(CHAMADA_V2, [partida, j.ini, j.fim, 2, 2, JSON.stringify([
      { player_id: a, posicao: 1, participou: true, capturou_rei: false }, { player_id: c, posicao: 2, participou: true, capturou_rei: false }])]);
    const r = await creditarPartida(s, [humano(a, { pontos: 650 }), humano(c, { posicao: 2 })], { partida, quando: j });
    const por = Object.fromEntries(r.linhas.map((l) => [l.player_id, [l.xp_delta, l.novo]]));
    igual([por[a], por[c]], [[150, false], [130, false]], "o da v2");
    igual(await total(b.admin, a), 150, "sem soma");
    igual((await b.admin.query("select count(*)::int n from king_private.lancamentos_v3")).rows[0].n, 0, "nenhum registro v3");
  } },
  { id: "T12", nome: "MESAS: 1 humano + 3 bots, cada fase com a sua chave e fator; eliminado mantém; mesa só zera quem não participou", fn: async (b) => {
    const [a, c] = await b.jogadores(2);
    const s = await b.servidor();
    const torneio = randomUUID();
    const fases = ["inicial", "quartas", "semifinal", "final"];
    let soma = 0;
    for (let f = 0; f < 4; f++) {
      const h = humano(a, { modalidade: "torneio_online_32", fase: fases[f], posicao: f < 3 ? 2 : 1, pontos: 120 });
      const r = await creditarMesa(s, [h], { torneio, modalidade: "torneio_online_32", fase: f, mesa: 0, nomeDaFase: fases[f] });
      igual(xpDe(r.linhas, a), h.total, `fase ${fases[f]}`);
      soma += h.total;
    }
    // c caiu na 1ª fase de outro torneio e não participou (bot no lugar): 0, registrado
    const r = await creditarMesa(s, [humano(c, { modalidade: "torneio_online_16", posicao: 4, pontos: -400, participou: false })]);
    igual(xpDe(r.linhas, c), 0, "não participou = 0");
    igual(await total(b.admin, a), soma, "o eliminado/campeão fica com a soma das mesas");
    const fs = (await b.admin.query("select fase from public.xp_composicao_v3 where player_id = $1 order by evento_id", [a])).rows.map((x) => x.fase);
    igual(fs, fases, "fase real de cada mesa");
    await livroIntegro(b.admin);
  } },
  { id: "T13", nome: "SEQUÊNCIA: a tradicional da regra 3 qualifica o dia; a mesa de torneio não", fn: async (b) => {
    // o marco do rollout da sequência é "agora + 5 min": para o teste, recua (superusuário, sem os gatilhos)
    await b.admin.query("set session_replication_role = replica");
    await b.admin.query("update king_private.sequencia_inicio set aplicado_em = '2026-01-01T00:00:00Z', partidas_a_partir_de = '2026-01-01T00:05:00Z', ultimo_evento_anterior = 0");
    await b.admin.query("set session_replication_role = default");
    const [a, c, d] = await b.jogadores(3);
    const s = await b.servidor();
    await creditarPartida(s, [humano(a), humano(c, { posicao: 2 })], { quando: janela("2026-06-01", 9) });
    await creditarPartida(s, [humano(a), humano(c, { posicao: 2 })], { quando: janela("2026-06-02", 9) });
    await creditarMesa(s, [humano(d, { modalidade: "torneio_online_16" })], { quando: janela("2026-06-01", 9) });
    const seq = async (id) => (await b.admin.query("select sequencia_atual, sequencia_recorde from public.progresso where player_id = $1", [id])).rows[0];
    igual(await seq(a), { sequencia_atual: 2, sequencia_recorde: 2 }, "dois dias seguidos pela regra 3");
    igual(await seq(d), { sequencia_atual: 0, sequencia_recorde: 0 }, "mesa não qualifica dia");
  } },
  { id: "T14", nome: "CONCORRÊNCIA: partidas v3 DIFERENTES da mesma conta ao MESMO tempo na fronteira da 7ª → exatamente uma cheia; a mesma chave em paralelo credita uma vez", fn: async (b) => {
    const [a] = await b.jogadores(1);
    const outros = await b.jogadores(4);
    const s0 = await b.servidor();
    const dia = "2026-07-07";
    for (let i = 0; i < 5; i++) await creditarPartida(s0, [humano(a), humano(outros[0], { posicao: 2 })], { quando: janela(dia, 8) });
    const ha = humano(a, { posicao: 1, pontos: 650 });
    const prontos = [];
    for (let i = 0; i < 3; i++) prontos.push({ s: await b.servidor(), quando: janela(dia, 8), outro: outros[i + 1] });
    const { resultados, esperando } = await simultaneos(b, a, prontos.map(({ s, quando, outro }) => async () =>
      xpDe((await creditarPartida(s, [ha, humano(outro, { posicao: 2 })], { quando })).linhas, a)));
    igual(esperando, 3, "as três esperavam pela conta (corrida real)");
    igual(resultados.sort((x, y) => y - x), [ha.total, Math.trunc(ha.total / 4), Math.trunc(ha.total / 4)], "6ª cheia, 7ª e 8ª ÷4");
    // a MESMA mesa enviada por duas conexões ao mesmo tempo: um lançamento só
    const torneio = randomUUID();
    const hm = [humano(a, { modalidade: "torneio_online_16", posicao: 1, pontos: 10 })];
    const [c1, c2] = [await b.servidor(), await b.servidor()];
    const { resultados: rs } = await simultaneos(b, a, [c1, c2].map((c) => async () => (await creditarMesa(c, hm, { torneio })).linhas[0]));
    igual(rs.map((l) => l.novo).sort(), [false, true], "uma nova, uma repetida");
    await livroIntegro(b.admin);
  } },
  { id: "T15", nome: "ROLLBACK sem lançamentos v3: esquema volta ao EXATO de antes (com e sem a migration de torneio)", fn: async () => {
    for (const [com, sem] of [["modelo", "modelo_antes"], ["modelo_sem_torneio", "modelo_sem_torneio_antes"]]) {
      const antes = await banco(sem), depois = await banco(com);
      try {
        const esperado = await retrato(antes.admin);
        const su = await depois.supabase();
        await su.query(ROLLBACK);
        igual(await retrato(depois.admin), esperado, `retrato depois do rollback (${com})`);
        const s = await depois.servidor();
        const [a, c] = await depois.jogadores(2);
        const j = janela();
        const r = await s.query(CHAMADA_V2, [randomUUID(), j.ini, j.fim, 2, 2, JSON.stringify([
          { player_id: a, posicao: 1, participou: true, capturou_rei: false }, { player_id: c, posicao: 2, participou: true, capturou_rei: false }])]);
        igual(r.rows.map((x) => x.xp_delta).sort(), [130, 150], "a v2 segue creditando");
        await su.query(ROLLBACK); // de novo: não faz nada
      } finally { await antes.fechar(); await depois.fechar(); }
    }
  } },
  { id: "T16", nome: "ROLLBACK com lançamentos v3: nada apagado, saldo intacto, o servidor perde a porta", fn: async (b) => {
    const [a, c] = await b.jogadores(2);
    const s = await b.servidor();
    const ha = humano(a);
    await creditarPartida(s, [ha, humano(c, { posicao: 2 })]);
    await (await b.supabase()).query(ROLLBACK);
    igual(await total(b.admin, a), ha.total, "saldo intacto");
    igual((await b.admin.query("select count(*)::int n from public.xp_composicao_v3")).rows[0].n, 2, "composição intacta");
    await reprova(creditarPartida(s, [humano(a), humano(c, { posicao: 2 })]), "42501", "porta revogada");
  } },
  { id: "T17", nome: "SEM a migration de torneio: aplica, credita tradicional e mesa, e o motivo antigo continua exigindo partida", modelo: "modelo_sem_torneio", fn: async (b) => {
    const [a, c] = await b.jogadores(2);
    const s = await b.servidor();
    const ha = humano(a);
    const r = await creditarPartida(s, [ha, humano(c, { posicao: 2 })]);
    igual(xpDe(r.linhas, a), ha.total, "tradicional");
    const hm = humano(a, { modalidade: "torneio_online_16", fase: "final", pontos: 650 });
    igual(xpDe((await creditarMesa(s, [hm], { fase: 2, nomeDaFase: "final" })).linhas, a), hm.total, "mesa");
    const su = await b.supabase();
    await su.query("set role king_progress_owner");
    await reprova(su.query("insert into public.xp_eventos (player_id, partida_id, motivo, posicao, xp_delta) values ($1, null, 'partida_concluida', 1, 10)", [a]), "23514", "partida_concluida sem partida");
    await reprova(su.query("insert into public.xp_eventos (player_id, partida_id, motivo, posicao, xp_delta) values ($1, $2, 'torneio_concluido', 1, 10)", [a, r.partida]), "23514", "sem torneio, o motivo do torneio não existe");
    await livroIntegro(b.admin);
  } },
  { id: "T18", nome: "RECORDES: registrar_placares na MESMA transação grava o placar da tradicional v3 (só de quem teve XP)", fn: async (b) => {
    const [a, c] = await b.jogadores(2);
    const s = await b.servidor();
    await s.query("begin");
    const { partida } = await creditarPartida(s, [humano(a, { pontos: 333 }), humano(c, { posicao: 2, pontos: -333, participou: false })]);
    const g = await s.query("select king_private.registrar_placares($1::uuid, $2::jsonb) as gravados", [partida, JSON.stringify([{ player_id: a, pontos: 333 }, { player_id: c, pontos: -333 }])]);
    await s.query("commit");
    igual(g.rows[0].gravados, 1, "só quem teve XP");
    igual((await b.admin.query("select pontos, posicao from public.placares_online where partida_id = $1", [partida])).rows, [{ pontos: 333, posicao: 1 }], "placar");
  } },
  { id: "T19", nome: "PONTA A PONTA com o SERVIDOR REAL (dist): serviço + repositório pg + outbox, KING_XP_REGRA=3; reenvio do outbox não duplica; flag desligada = v2", fn: async (b) => {
    const { repositorioPg } = await import(new URL("apps/server/dist/progresso/repositorio.js", RAIZ).href);
    const { OutboxDeProgresso } = await import(new URL("apps/server/dist/progresso/outbox.js", RAIZ).href);
    const { ServicoDeProgresso } = await import(new URL("apps/server/dist/progresso/servico.js", RAIZ).href);
    const { lancamentoDaPartidaV3 } = await import(new URL("apps/server/dist/progresso/regra3.js", RAIZ).href);
    const [a, c] = await b.jogadores(2);
    const pool = new pg.Pool({ host: "127.0.0.1", port: PORTA, database: b.nome, user: "king_server", password: SENHA_SERVIDOR, max: 2 });
    const dir = mkdtempSync(join(tmpdir(), "king-v3-outbox-"));
    const antes = process.env.KING_XP_REGRA;
    try {
      const repo = repositorioPg({ pool });
      const svc = new ServicoDeProgresso(new OutboxDeProgresso(dir), repo, { esperas: [], log: () => {}, salasVivas: () => [] });
      await svc.iniciar();
      const fim = new Date(Date.now() - 60_000), ini = new Date(fim.getTime() - 30 * 60_000);
      const partida = (id) => ({
        partidaId: id, iniciadaEm: ini, terminadaEm: fim, maosConcluidas: 10,
        assentos: [
          { seat: 0, playerId: a, bot: false, permanente: true, conectado: true, jogadasTotais: 130, jogadasProprias: 130 },
          { seat: 1, playerId: c, bot: false, permanente: true, conectado: true, jogadasTotais: 130, jogadasProprias: 70 }, // < 60%
          { seat: 2, playerId: "bot-1", bot: true, permanente: false, conectado: true, jogadasTotais: 130, jogadasProprias: 0 },
          { seat: 3, playerId: "bot-2", bot: true, permanente: false, conectado: true, jogadasTotais: 130, jogadasProprias: 0 },
        ],
        posicoes: { 0: 1, 1: 2, 2: 3, 3: 4 }, pontos: { 0: 500, 1: 100, 2: -200, 3: -400 }, capturouRei: 3,
      });
      process.env.KING_XP_REGRA = "3";
      const id = randomUUID();
      svc.partidaEncerrada(partida(id));
      await svc.ocioso();
      const esperado = lancamentoDaPartidaV3(partida(id)).humanos;
      igual([await total(b.admin, a), await total(b.admin, c)], [esperado[0].total, 0], "XP da regra 3 (c abaixo de 60% = 0)");
      igual((await b.admin.query("select pontos from public.placares_online where partida_id = $1", [id])).rows, [{ pontos: 500 }], "placar na mesma transação");
      // o outbox repete o MESMO lançamento (remoção falhou / reboot): o banco devolve o gravado
      const { OutboxV3 } = await import(new URL("apps/server/dist/progresso/outboxV3.js", RAIZ).href);
      new OutboxV3(join(dir, "v3")).gravar(lancamentoDaPartidaV3(partida(id)));
      const bal = await svc.reprocessar();
      igual([bal.entregues, bal.pendentes], [1, 0], "reenviado e removido");
      igual(await total(b.admin, a), esperado[0].total, "sem dupla soma");
      // flag desligada: a partida seguinte vai pela regra 2, como sempre
      delete process.env.KING_XP_REGRA;
      const id2 = randomUUID();
      const fim2 = new Date(Date.now() - 1_000), ini2 = new Date(fim.getTime() + 1_000);
      svc.partidaEncerrada({ ...partida(id2), iniciadaEm: ini2, terminadaEm: fim2 });
      await svc.ocioso();
      const v = (await b.admin.query("select versao_regra from king_private.partidas where id = $1", [id2])).rows[0];
      igual(v, { versao_regra: 2 }, "flag desligada = regra 2");
      await livroIntegro(b.admin);
    } finally {
      if (antes === undefined) delete process.env.KING_XP_REGRA; else process.env.KING_XP_REGRA = antes;
      await pool.end();
      rmSync(dir, { recursive: true, force: true });
    }
  } },
];

let pgEmbutido = null, dir = "", falhou = false;
async function main() {
  dir = mkdtempSync(join(tmpdir(), "king-xp-regra3-pg-"));
  PORTA = await portaLivre();
  pgEmbutido = new EmbeddedPostgres({
    databaseDir: join(dir, "data"), port: PORTA, user: "postgres", password: SENHA_ADMIN,
    persistent: false, onLog: () => {}, onError: () => {}, authMethod: "scram-sha-256",
    initdbFlags: ["--encoding=UTF8", "--locale=C"],
  });
  await pgEmbutido.initialise();
  await pgEmbutido.start();
  const adm = await conectar("postgres");
  const versao = (await adm.query("show server_version")).rows[0].server_version;
  const escuta = (await adm.query("show listen_addresses")).rows[0].listen_addresses;
  await adm.query("create role supa_postgres login nosuperuser inherit password '" + SENHA_SUPABASE + "'");
  await adm.end();
  console.log(`PostgreSQL ${versao} descartável · escuta: ${escuta} · porta ${PORTA} · dir temporário fora do repo`);
  await criarModelo("modelo");
  await criarModelo("modelo_antes", { v3: false });
  await criarModelo("modelo_sem_torneio", { torneio: false });
  await criarModelo("modelo_sem_torneio_antes", { torneio: false, v3: false });
  console.log("modelos: com/sem a migration de torneio × com/sem a regra 3 (aplicadas por supa_postgres)");
  for (const t of TESTES) {
    if (SO_TESTES && !SO_TESTES.includes(t.id)) continue;
    const b = t.id === "T15" ? null : await banco(t.modelo ?? "modelo");
    try { await t.fn(b); console.log(`  ok  ${t.id} ${t.nome}`); } catch (e) { falhou = true; console.error(`  XX  ${t.id} ${t.nome}\n      ${e.message}`); }
    finally { if (b) await b.fechar(); }
  }
}

try { await main(); } catch (e) { falhou = true; console.error("FALHA DE AMBIENTE:", e); }
finally {
  if (pgEmbutido) await pgEmbutido.stop().catch(() => {});
  // No Windows o Postgres pode segurar arquivos por um instante depois do stop: tenta de novo, e no pior caso avisa.
  if (dir) {
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch (e) {
      console.warn(`aviso: o diretório temporário do Postgres não pôde ser apagado agora (${e.code}); fica em ${dir}`);
    }
  }
}
const rodados = SO_TESTES ? TESTES.filter((t) => SO_TESTES.includes(t.id)).length : TESTES.length;
console.log(falhou ? "\nRESULTADO: FAIL" : `\nRESULTADO: PASS (${rodados}/${rodados})`);
process.exit(falhou ? 1 : 0);
