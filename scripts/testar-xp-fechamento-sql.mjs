// TESTES DO FECHAMENTO DO XP (20261208120000_xp_fechamento.sql) — Postgres REAL, descartável, local.
//
// O mesmo arranjo de scripts/testar-xp-regra3-sql.mjs: um PostgreSQL 17 embutido (`embedded-postgres`) num
// diretório temporário FORA do repositório, só em 127.0.0.1, porta livre. O bootstrap emula o mínimo do Supabase
// (papéis, auth.uid(), privilégios padrão permissivos — inclusive os do dono nos dois esquemas); a CADEIA INTEIRA
// de migrations do repositório é aplicada (as de base pelo superusuário, as do XP/ranking pelo papel NÃO
// superusuário `supa_postgres`, como o `postgres` do SQL Editor) e, por cima, o fechamento. Cada teste roda num
// banco clonado do modelo. Contas e XP são SINTÉTICOS. Ao terminar, tudo é destruído. Nada toca Supabase/VPS.
//
//   npm run test:xp-fechamento-sql                 (compila engine + servidor: F01 e F16 usam o motor e o servidor reais)
//   npm run test:xp-fechamento-sql:contraprovas    (cada proteção é DESLIGADA em memória e o teste tem de reprovar)
//   KING_SO_TESTES=F03,F08 node scripts/testar-xp-fechamento-sql.mjs
//   KING_MUTACAO_FECHAMENTO='[{"de":"…","para":"…"}]' node scripts/testar-xp-fechamento-sql.mjs   (muda a migration EM MEMÓRIA)
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:net";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const RAIZ = new URL("../", import.meta.url);
const ler = (rel) => readFileSync(new URL(rel, RAIZ), "utf8").replace(/\r\n/g, "\n");
const BOOTSTRAP = ler("supabase/tests/bootstrap-supabase-local.sql");
// Aplicadas pelo superusuário (como nos outros testes SQL): a base de identidade e progresso.
const BASE = [
  "supabase/migrations/20260830120000_identidade.sql",
  "supabase/migrations/20260925120000_progresso.sql",
  "supabase/migrations/20261001120000_sequencia.sql",
  "supabase/migrations/20261025130000_credito_com_conta_excluida.sql",
  "supabase/migrations/20261026120000_retencao_das_lapides.sql",
].map(ler);
// Aplicadas por `supa_postgres` (membro do dono), em ordem. `null` = a de torneio (opcional).
const CADEIA = [
  "supabase/migrations/20261117120000_cosmeticos.sql",
  "supabase/migrations/20261118120000_cosmeticos_mesa.sql",
  "supabase/migrations/20261119120000_cosmeticos_catalogo.sql",
  "supabase/migrations/20261120120000_recordes.sql",
  "supabase/migrations/20261121120000_xp_penalidade_rei.sql",
  "TORNEIO",
  "supabase/migrations/20261202120000_avatares.sql",
  "supabase/migrations/20261207120000_xp_regra3.sql",
  "supabase/migrations/20261207130000_rankings.sql",
  "supabase/migrations/20261207140000_perfil_do_ranking.sql",
];
const TORNEIO = ler("supabase/migrations/20261124120000_xp_torneio.sql");
const ARQUIVO = "supabase/migrations/20261208120000_xp_fechamento.sql";
const ORIGINAL = ler(ARQUIVO);
const SO_TESTES = process.env.KING_SO_TESTES ? process.env.KING_SO_TESTES.split(",") : null;
const MUTACOES = process.env.KING_MUTACAO_FECHAMENTO ? [JSON.parse(process.env.KING_MUTACAO_FECHAMENTO)].flat() : [];
const FECHAMENTO = MUTACOES.reduce((texto, m) => {
  if (texto.split(m.de).length !== 2) throw new Error("mutação: trecho não encontrado exatamente 1 vez: " + m.de.slice(0, 80));
  return texto.split(m.de).join(m.para);
}, ORIGINAL);
const ROLLBACK = ler("supabase/rollback/20261208120000_xp_fechamento_rollback.sql");

const { calcularXp, CONFIG_XP_ATIVA, MODALIDADES, fasesDaModalidade } = await import(new URL("packages/engine/dist/index.js", RAIZ).href);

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

/** Modelos: com/sem a migration de torneio × com/sem o fechamento (a regra 3 sempre). */
async function criarModelo(nome, { torneio = true, fechamento = true } = {}) {
  const adm = await conectar("postgres");
  await adm.query(`create database ${nome} owner supa_postgres`);
  await adm.end();
  const c = await conectar(nome);
  try {
    await c.query(BOOTSTRAP);
    for (const m of BASE) await c.query(m);
    await c.query(`alter role king_server login password '${SENHA_SERVIDOR}'`);
    await c.query("grant king_progress_owner to supa_postgres");
    await c.query("grant usage on schema auth to supa_postgres");
    await c.query("alter table public.players owner to supa_postgres");
    // Ambiente HOSTIL: toda função nova do dono nasceria executável pelos papéis da API.
    await c.query("alter default privileges for role king_progress_owner in schema king_private grant execute on functions to anon, authenticated, service_role");
    await c.query("alter default privileges for role king_progress_owner in schema public grant execute on functions to anon, authenticated, service_role");
  } finally { await c.end(); }
  const s = await conectar(nome, "supa_postgres", SENHA_SUPABASE);
  try {
    for (const m of CADEIA) {
      if (m === "TORNEIO") { if (torneio) await s.query(TORNEIO); continue; }
      await s.query(ler(m));
    }
    if (fechamento) await s.query(FECHAMENTO);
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
    async dono() { const c = await conectar(nome, "supa_postgres", SENHA_SUPABASE); abertos.push(c); await c.query("set role king_progress_owner"); return c; },
    async como(sub) {
      const c = await conectar(nome);
      abertos.push(c);
      await c.query("set role authenticated");
      if (sub) await c.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub, role: "authenticated" })]);
      return c;
    },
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
const PORTA_V3 = "king_private.creditar_v3(text,text,text,text,timestamptz,timestamptz,smallint,smallint,jsonb)";
const CHAMADA_V3 = "select player_id, posicao, xp_delta, novo from king_private.creditar_v3($1::text, $2::text, $3::text, $4::text, $5::timestamptz, $6::timestamptz, $7::smallint, $8::smallint, $9::jsonb)";
const CHAMADA_V2 = "select player_id, posicao, xp_delta, novo from king_private.creditar_partida_v2($1::uuid, $2::timestamptz, $3::timestamptz, $4::smallint, $5::smallint, $6::jsonb)";

const iso = (ms) => new Date(ms).toISOString();
/** Relógio de UM teste: janelas consecutivas que não se sobrepõem, no dia de São Paulo pedido. */
function relogio(dia, inicioMin = 30) {
  let k = 0;
  const r = (minutos = 20) => { const ini = Date.parse(`${dia}T00:00:00-03:00`) + (inicioMin + k) * 60_000; k += minutos + 1; return { ini: iso(ini), fim: iso(ini + minutos * 60_000) }; };
  r.pular = (min) => { k += min; };
  return r;
}
/** O humano como o SERVIDOR o manda: a composição é a do MOTOR (calcularXp, economia ativa). */
function humano(player_id, { modalidade = "tradicional_online", fase = "inicial", posicao = 1, pontos = 0, participou = true } = {}) {
  const c = calcularXp({ modalidade, maosConcluidas: 10, posicao, pontos, fase }, CONFIG_XP_ATIVA);
  const z = !participou;
  return {
    player_id, posicao, pontos, participou,
    base: z ? 0 : c.base, bonus_classificacao: z ? 0 : c.bonusClassificacao, bonus_desempenho: z ? 0 : c.bonusDesempenho,
    bonus_fase: z ? 0 : c.bonusFase, total: z ? 0 : c.total,
  };
}
async function lancar(c, { id, motivo, modalidade, fase = "inicial", quando, humanos, bots }) {
  const { rows } = await c.query(CHAMADA_V3, [id, motivo, modalidade, fase, quando.ini, quando.fim, humanos.length, bots ?? 4 - humanos.length, JSON.stringify(humanos)]);
  return rows;
}
async function tradicional(c, humanos, quando, id = randomUUID()) {
  return { id, linhas: await lancar(c, { id, motivo: "partida_v3", modalidade: "tradicional_online", quando, humanos }) };
}
async function individual(c, h, quando, id = randomUUID()) {
  return { id, linhas: await lancar(c, { id, motivo: "individual_v3", modalidade: "tradicional_individual", quando, humanos: [h], bots: 3 }) };
}
/** Uma mesa: `hs` são ids de conta (composição do motor com posição/pontos dados) ou humanos prontos. */
async function mesa(c, hs, { torneio = randomUUID(), f = 0, m = 0, modalidade = "torneio_online_16", quando, posicao = 2, pontos = 80, id } = {}) {
  const fase = fasesDaModalidade(modalidade)[f];
  const humanos = hs.map((h) => (typeof h === "string" ? humano(h, { modalidade, fase, posicao, pontos }) : h));
  const lanc = id ?? `${torneio}:${f}:${m}`;
  return { id: lanc, torneio, humanos, linhas: await lancar(c, { id: lanc, motivo: "mesa_torneio_v3", modalidade, fase, quando, humanos }) };
}
const xpDe = (linhas, id) => linhas.find((l) => l.player_id === id)?.xp_delta;
const cheio = (h) => h.total;
const reduzido = (h) => Math.trunc(h.total / 4);
const total = async (admin, id) => (await admin.query("select xp_total from public.progresso where player_id = $1", [id])).rows[0]?.xp_total ?? 0;
async function livroIntegro(admin) {
  const r = (await admin.query(`select
      (select count(*)::int from public.progresso g
        where g.xp_total <> (select coalesce(sum(e.xp_delta), 0) from public.xp_eventos e where e.player_id = g.player_id)) as saldo,
      (select count(*)::int from public.xp_eventos e where e.motivo in ('partida_v3', 'mesa_torneio_v3', 'individual_v3')
        and not exists (select 1 from public.xp_composicao_v3 k where k.evento_id = e.id and k.total = e.xp_delta and k.player_id = e.player_id)) as sem_composicao`)).rows[0];
  igual(r, { saldo: 0, sem_composicao: 0 }, "livro íntegro (saldo = soma do ledger; todo lançamento v3 com a sua composição)");
}
const nadaGravado = async (admin) => igual((await admin.query("select (select count(*)::int from public.xp_eventos) e, (select count(*)::int from king_private.lancamentos_v3) l, (select count(*)::int from king_private.partidas) p")).rows[0], { e: 0, l: 0, p: 0 }, "nada gravado");
/** Retrato do que o fechamento toca — para provar que o rollback volta ao EXATO de antes. */
async function retrato(admin) {
  return (await admin.query(`select
      (select json_agg(json_build_object('t', conrelid::regclass::text, 'n', conname, 'd', pg_get_constraintdef(oid)) order by conrelid::regclass::text, conname)
         from pg_constraint where conrelid in ('public.xp_eventos'::regclass, 'public.xp_composicao_v3'::regclass, 'king_private.lancamentos_v3'::regclass)) as checks,
      (select json_agg(json_build_object('t', table_name, 'c', column_name, 'nulo', is_nullable, 'tipo', data_type) order by table_name, column_name)
         from information_schema.columns where (table_schema, table_name) in (('public', 'xp_eventos'), ('public', 'xp_composicao_v3'), ('king_private', 'lancamentos_v3'))) as colunas,
      (select json_agg(indexname order by indexname) from pg_indexes
        where (schemaname, tablename) in (('public', 'xp_eventos'), ('public', 'xp_composicao_v3'), ('king_private', 'lancamentos_v3'))) as indices,
      (select md5(replace(prosrc, chr(13), '')) from pg_proc where oid = '${PORTA_V3}'::regprocedure) as porta,
      (select json_build_array(prosecdef, proconfig, pg_get_userbyid(proowner)) from pg_proc where oid = '${PORTA_V3}'::regprocedure) as porta_meta,
      (select json_agg(c.relname order by c.relname) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'king_private') as objetos_privados,
      (select json_agg(p.oid::regprocedure::text order by p.oid::regprocedure::text) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'king_private') as funcoes_privadas`)).rows[0];
}
/** Tudo o que o `king_server` alcança (esquemas com USAGE): funções executáveis, relações com privilégio, papéis. */
async function inventarioDoServidor(admin) {
  const funcoes = (await admin.query(`select p.oid::regprocedure::text as f, p.prosecdef as definer,
           p.prorettype in ('trigger'::regtype, 'event_trigger'::regtype) as gatilho
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg_toast%'
       and has_schema_privilege('king_server', n.oid, 'usage') and has_function_privilege('king_server', p.oid, 'execute')
     order by 1`)).rows;
  const relacoes = (await admin.query(`select c.oid::regclass::text as r from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname not in ('pg_catalog', 'information_schema') and c.relkind in ('r', 'v', 'm', 'p', 'f', 'S')
       and (case when c.relkind = 'S' then has_sequence_privilege('king_server', c.oid, 'usage, select, update')
                 else has_table_privilege('king_server', c.oid, 'select, insert, update, delete, truncate, references, trigger') end)
     order by 1`)).rows.map((x) => x.r);
  const esquemas = (await admin.query(`select nspname from pg_namespace where nspname not like 'pg_%' and nspname <> 'information_schema'
       and has_schema_privilege('king_server', oid, 'usage') order by 1`)).rows.map((x) => x.nspname);
  const papel = (await admin.query(`select rolsuper, rolinherit, rolcreaterole, rolcreatedb, rolcanlogin, rolbypassrls,
       (select coalesce(json_agg(b.rolname order by b.rolname), '[]') from pg_auth_members m join pg_roles b on b.oid = m.roleid where m.member = r.oid) as membro_de
       from pg_roles r where rolname = 'king_server'`)).rows[0];
  return { funcoes, relacoes, esquemas, papel };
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

/** Composição gravada de um lançamento (reducao_diaria, total). */
const composicao = async (admin, id, player) => (await admin.query(
  "select reducao_diaria, total, base + bonus_classificacao + bonus_desempenho + bonus_fase as motor, economia from public.xp_composicao_v3 where partida_id = $1 and player_id = $2", [id, player])).rows[0];

const TESTES = [
  { id: "F01", nome: "RECÁLCULO = MOTOR: xp_da_economia(versão 1) é idêntica a calcularXp(CONFIG_XP_ATIVA) em TODAS as combinações (pontos −5000..5000 × posições × fases × modalidades) e a tabela = CONFIG_XP_ATIVA", fn: async (b) => {
    // 1. a tabela da economia é a configuração do motor
    const bases = Object.fromEntries((await b.admin.query("select modalidade, base from king_private.economia_xp_bases where versao = 1")).rows.map((r) => [r.modalidade, r.base]));
    igual(Object.fromEntries(MODALIDADES.map((m) => [m, bases[m]])), Object.fromEntries(MODALIDADES.map((m) => [m, CONFIG_XP_ATIVA.bases[m]])), "bases");
    const fatores = Object.fromEntries((await b.admin.query("select tipo || ':' || chave as k, fator::float8 as f from king_private.economia_xp_fatores where versao = 1")).rows.map((r) => [r.k, r.f]));
    for (const p of [1, 2, 3, 4]) igual(fatores[`classificacao:${p}`], CONFIG_XP_ATIVA.fatorClassificacao[p], `fClass ${p}`);
    for (const f of ["inicial", "quartas", "semifinal", "final"]) igual(fatores[`fase:${f}`], CONFIG_XP_ATIVA.fatorFase[f], `fFase ${f}`);
    const e = (await b.admin.query("select escala_desempenho as escala, amplitude_desempenho::float8 as amplitude, vigente from king_private.economia_xp where versao = 1")).rows[0];
    igual(e, { escala: CONFIG_XP_ATIVA.desempenho.escala, amplitude: CONFIG_XP_ATIVA.desempenho.amplitude, vigente: true }, "desempenho");
    // 2. a tabela GERADA PELO JS, comparada linha a linha em SQL
    const col = { mod: [], fase: [], pos: [], pts: [], base: [], bc: [], bd: [], bf: [], total: [] };
    for (const mod of MODALIDADES) for (const fase of fasesDaModalidade(mod)) for (const pos of [1, 2, 3, 4]) for (let pts = -5000; pts <= 5000; pts++) {
      const c = calcularXp({ modalidade: mod, maosConcluidas: 10, posicao: pos, pontos: pts, fase }, CONFIG_XP_ATIVA);
      col.mod.push(mod); col.fase.push(fase); col.pos.push(pos); col.pts.push(pts);
      col.base.push(c.base); col.bc.push(c.bonusClassificacao); col.bd.push(c.bonusDesempenho); col.bf.push(c.bonusFase); col.total.push(c.total);
    }
    const r = (await b.admin.query(`with js as (
        select * from unnest($1::text[], $2::text[], $3::smallint[], $4::int[], $5::int[], $6::int[], $7::int[], $8::int[], $9::int[])
          as t (modalidade, fase, posicao, pontos, base, bc, bd, bf, total))
      select count(*)::int as linhas,
             count(*) filter (where (x.base, x.bonus_classificacao, x.bonus_desempenho, x.bonus_fase, x.total)
                                    is distinct from (js.base, js.bc, js.bd, js.bf, js.total))::int as diferentes,
             (select count(distinct (modalidade, fase)) from js)::int as combinacoes,
             max(x.total)::int as maximo, min(x.total)::int as minimo
        from js cross join lateral king_private.xp_da_economia(1::smallint, js.modalidade, js.fase, js.posicao, js.pontos) as x`,
      [col.mod, col.fase, col.pos, col.pts, col.base, col.bc, col.bd, col.bf, col.total])).rows[0];
    igual(r, { linhas: 16 * 4 * 10001, diferentes: 0, combinacoes: 16, maximo: 297, minimo: 40 }, "motor JS × SQL");
    console.log(`      ${r.linhas} combinações comparadas, ${r.diferentes} diferença(s); faixa ${r.minimo}..${r.maximo}`);
  } },
  { id: "F02", nome: "PRIVILÉGIOS: objetos novos fechados; king_server só com o mínimo (sem tabela; EXECUTE só nas portas que o servidor chama); o que o 80ef5e6 usa continua executável", fn: async (b) => {
    const inv = await inventarioDoServidor(b.admin);
    const ref = await banco("modelo_antes");
    try {
      const antes = (await inventarioDoServidor(ref.admin)).funcoes.map((f) => f.f);
      const depois = inv.funcoes.map((f) => f.f);
      console.log(`      ANTES do fechamento: ${antes.length} função(ões) executáveis; saíram: ${JSON.stringify(antes.filter((f) => !depois.includes(f)))}; entraram: ${JSON.stringify(depois.filter((f) => !antes.includes(f)))}`);
      igual(antes.filter((f) => !depois.includes(f)).sort(), ["king_private.cosmeticos_da_sala(uuid[])", "king_private.creditar_torneio_v1(uuid,text,smallint,timestamp with time zone,jsonb)"], "o que saiu");
      igual(depois.filter((f) => !antes.includes(f)), [], "nada entrou");
    } finally { await ref.fechar(); }
    console.log(`      king_server: esquemas ${JSON.stringify(inv.esquemas)} · relações ${JSON.stringify(inv.relacoes)} · papel ${JSON.stringify(inv.papel)}`);
    for (const f of inv.funcoes) console.log(`      EXECUTE ${f.definer ? "[definer] " : ""}${f.gatilho ? "[gatilho] " : ""}${f.f}`);
    igual(inv.relacoes, [], "nenhum privilégio de tabela/sequência");
    const definer = inv.funcoes.filter((f) => f.definer && !f.gatilho).map((f) => f.f).sort();
    igual(definer, [
      "king_private.avatares_do_jogador(uuid)",
      "king_private.cosmeticos_dos_assentos(uuid[])",
      "king_private.creditar_partida(uuid,timestamp with time zone,timestamp with time zone,smallint,smallint,jsonb)",
      "king_private.creditar_partida_v2(uuid,timestamp with time zone,timestamp with time zone,smallint,smallint,jsonb)",
      "king_private.creditar_v3(text,text,text,text,timestamp with time zone,timestamp with time zone,smallint,smallint,jsonb)",
      "king_private.expurgar_lapides(uuid,uuid[])",
      "king_private.registrar_placares(uuid,jsonb)",
      "king_private.toalhas_do_anfitriao(uuid)",
    ], "funções SECURITY DEFINER que o king_server executa");
    igual(inv.papel, { rolsuper: false, rolinherit: false, rolcreaterole: false, rolcreatedb: false, rolcanlogin: true, rolbypassrls: false, membro_de: [] }, "atributos do papel");
    const r = (await b.admin.query(`select
        has_function_privilege('king_server', 'king_private.cosmeticos_da_sala(uuid[])', 'execute') as sala_antiga,
        has_function_privilege('king_server', 'king_private.creditar_torneio_v1(uuid,text,smallint,timestamptz,jsonb)', 'execute') as torneio_v1,
        has_function_privilege('king_server', 'king_private.xp_da_economia(smallint,text,text,smallint,integer)', 'execute') as economia_servidor,
        has_function_privilege('authenticated', 'king_private.xp_da_economia(smallint,text,text,smallint,integer)', 'execute') as economia_autenticado,
        has_function_privilege('anon', 'king_private.entradas_do_dia_v3(uuid,date)', 'execute') as contador_anonimo,
        has_function_privilege('service_role', '${PORTA_V3}', 'execute') as porta_servico,
        has_table_privilege('authenticated', 'king_private.economia_xp', 'select') as tabela_autenticado,
        has_table_privilege('king_server', 'king_private.economia_xp_bases', 'select') as tabela_servidor`)).rows[0];
    igual(r, { sala_antiga: false, torneio_v1: false, economia_servidor: false, economia_autenticado: false, contador_anonimo: false,
      porta_servico: false, tabela_autenticado: false, tabela_servidor: false }, "revogações e objetos novos");
    // As chamadas do servidor no ar (80ef5e6) continuam passando, COMO king_server.
    const s = await b.servidor();
    const [a, c] = await b.jogadores(2);
    const r1 = relogio("2026-02-02");
    const j = r1();
    igual((await s.query(CHAMADA_V2, [randomUUID(), j.ini, j.fim, 2, 2, JSON.stringify([
      { player_id: a, posicao: 1, participou: true, capturou_rei: false }, { player_id: c, posicao: 2, participou: true, capturou_rei: false }])])).rows.length, 2, "v2");
    const j1 = r1();
    igual((await s.query("select * from king_private.creditar_partida($1::uuid, $2::timestamptz, $3::timestamptz, 2::smallint, 2::smallint, $4::jsonb)", [randomUUID(), j1.ini, j1.fim, JSON.stringify([
      { player_id: a, posicao: 1, participou: true }, { player_id: c, posicao: 2, participou: true }])])).rows.length, 2, "v1");
    // Só importa que o PRIVILÉGIO exista (42501 = sem EXECUTE); erro de regra de negócio da própria função não conta.
    const executa = async (sql, params, nome) => { try { await s.query(sql, params); } catch (e) { afirmar(e.code !== "42501", `${nome}: ${e.code}`); } };
    await executa("select king_private.registrar_placares($1::uuid, '[]'::jsonb)", [randomUUID()], "placares");
    await executa("select * from king_private.expurgar_lapides($1::uuid, '{}'::uuid[])", [randomUUID()], "expurgo");
    await executa("select * from king_private.cosmeticos_dos_assentos($1::uuid[])", [[a, c]], "cosméticos dos assentos");
    await executa("select * from king_private.toalhas_do_anfitriao($1::uuid)", [a], "toalhas");
    await executa("select king_private.avatares_do_jogador($1::uuid)", [a], "avatares");
    await reprova(s.query("select * from king_private.cosmeticos_da_sala($1::uuid[])", [[a]]), "42501", "a leitura antiga saiu");
    await reprova(s.query("select * from king_private.xp_da_economia(1::smallint, 'tradicional_online', 'inicial', 1::smallint, 0)"), "42501", "economia não é do servidor");
    await reprova(s.query("select * from king_private.economia_xp"), "42501", "tabela da economia");
    await reprova(s.query("update public.progresso set xp_total = 999999"), "42501", "progresso");
  } },
  { id: "F03", nome: "INDIVIDUAL_V3: crédito único; reenvio idempotente (id em maiúsculas); fora de king_private.partidas; forma recusada (2 humanos, sem início, id não-UUID, id de partida online)", fn: async (b) => {
    const [a, c] = await b.jogadores(2);
    const s = await b.servidor();
    const r = relogio("2026-03-03");
    const h = humano(a, { modalidade: "tradicional_individual", posicao: 1, pontos: 420 });
    const quando = r();
    const um = await individual(s, h, quando);
    igual(um.linhas.map((l) => [l.player_id, l.posicao, l.xp_delta, l.novo]), [[a, 1, h.total, true]], "crédito");
    const dois = await individual(s, h, quando, um.id.toUpperCase());
    igual(dois.linhas.map((l) => [l.xp_delta, l.novo]), [[h.total, false]], "reenvio");
    const tres = await individual(s, { ...humano(a, { modalidade: "tradicional_individual", posicao: 4, pontos: -600 }) }, quando, um.id);
    igual(tres.linhas.map((l) => [l.xp_delta, l.novo]), [[h.total, false]], "reenvio com outro conteúdo devolve o gravado");
    igual(await total(b.admin, a), h.total, "saldo sem dupla soma");
    const k = await composicao(b.admin, um.id, a);
    igual(k, { reducao_diaria: 0, total: h.total, motor: h.total, economia: 1 }, "composição");
    const l = (await b.admin.query("select motivo, modalidade, fase, humanos, bots, partida_id, torneio_id, iniciada_em is not null as inicio from king_private.lancamentos_v3 where id = $1", [um.id])).rows[0];
    igual(l, { motivo: "individual_v3", modalidade: "tradicional_individual", fase: "inicial", humanos: 1, bots: 3, partida_id: null, torneio_id: null, inicio: true }, "registro");
    igual((await b.admin.query("select count(*)::int n from king_private.partidas")).rows[0].n, 0, "não entra em partidas");
    igual((await b.admin.query("select motivo, partida_id, lancamento_v3 from public.xp_eventos where player_id = $1", [a])).rows, [{ motivo: "individual_v3", partida_id: null, lancamento_v3: um.id }], "ledger");
    // quem não participou: 0, registrado
    const z = await individual(s, humano(a, { modalidade: "tradicional_individual", participou: false }), r());
    igual(z.linhas[0].xp_delta, 0, "não participou = 0");
    // formas recusadas
    const online = await tradicional(s, [humano(a), humano(c, { posicao: 2 })], r());
    const casos = [
      ["2 humanos", () => lancar(s, { id: randomUUID(), motivo: "individual_v3", modalidade: "tradicional_individual", quando: r(), humanos: [humano(a, { modalidade: "tradicional_individual" }), humano(c, { modalidade: "tradicional_individual", posicao: 2 })] })],
      ["1 humano + 2 bots", () => lancar(s, { id: randomUUID(), motivo: "individual_v3", modalidade: "tradicional_individual", quando: r(), humanos: [h], bots: 2 })],
      ["sem início", () => lancar(s, { id: randomUUID(), motivo: "individual_v3", modalidade: "tradicional_individual", quando: { ini: null, fim: r().fim }, humanos: [h] })],
      ["id não é UUID", () => individual(s, h, r(), "partida-1")],
      ["id de uma partida online", () => individual(s, h, r(), online.id)],
      ["modalidade online", () => lancar(s, { id: randomUUID(), motivo: "individual_v3", modalidade: "tradicional_online", quando: r(), humanos: [humano(a)], bots: 3 })],
      ["fase não inicial", () => lancar(s, { id: randomUUID(), motivo: "individual_v3", modalidade: "tradicional_individual", fase: "final", quando: r(), humanos: [h], bots: 3 })],
    ];
    for (const [nome, f] of casos) await reprova(f(), "22023", nome);
    // o id de uma individual não vira partida online (e a partida não fica registrada pela metade)
    await reprova(tradicional(s, [humano(a), humano(c, { posicao: 2 })], r(), um.id), "22023", "id de individual reusado na tradicional");
    igual((await b.admin.query("select count(*)::int n from king_private.partidas where id = $1", [um.id])).rows[0].n, 0, "partida não ficou pela metade");
    await livroIntegro(b.admin);
  } },
  { id: "F04", nome: "MESA INDIVIDUAL: torneio individual 32 e 16, cada fase com o fator; reenvio idempotente; 1 humano + 3 bots; um torneio nunca mistura modalidades", fn: async (b) => {
    const [a, c] = await b.jogadores(2);
    const s = await b.servidor();
    const r = relogio("2026-03-04");
    let soma = 0;
    for (const [mod, n] of [["torneio_individual_32", 4], ["torneio_individual_16", 3]]) {
      const torneio = randomUUID();
      for (let f = 0; f < n; f++) {
        const x = await mesa(s, [a], { torneio, f, modalidade: mod, quando: r(), posicao: f + 1 <= 2 ? 2 : 1, pontos: 150 });
        igual(xpDe(x.linhas, a), x.humanos[0].total, `${mod} fase ${f}`);
        soma += x.humanos[0].total;
        const de_novo = await mesa(s, [a], { torneio, f, modalidade: mod, quando: r(), posicao: 4, pontos: -650 });
        igual(de_novo.linhas.map((l) => [l.xp_delta, l.novo]), [[x.humanos[0].total, false]], "reenvio da mesa");
      }
    }
    igual(await total(b.admin, a), soma, "soma das mesas");
    const torneio = randomUUID();
    await mesa(s, [a], { torneio, modalidade: "torneio_individual_16", quando: r() });
    await reprova(mesa(s, [a, c], { modalidade: "torneio_individual_32", quando: r() }), "22023", "2 humanos na mesa individual");
    await reprova(mesa(s, [a], { torneio, m: 1, modalidade: "torneio_online_16", quando: r() }), "22023", "o mesmo torneio como online");
    await reprova(mesa(s, [a], { torneio, f: 0, m: 1, modalidade: "torneio_individual_32", quando: r() }), "22023", "o mesmo torneio como 32");
    await reprova(lancar(s, { id: `${randomUUID()}:3:0`, motivo: "mesa_torneio_v3", modalidade: "torneio_individual_16", fase: "final", quando: r(), humanos: [humano(a, { modalidade: "torneio_individual_16", fase: "final" })] }), "22023", "16 não tem 4ª fase");
    await livroIntegro(b.admin);
  } },
  { id: "F05", nome: "RECUSA DE COMPOSIÇÃO ADULTERADA (22023, nada gravado): +1 XP, posição trocada, pontos trocados, modalidade trocada, fase trocada, 1000 forjado, zero para quem participou", fn: async (b) => {
    const [a, c] = await b.jogadores(2);
    const s = await b.servidor();
    const r = relogio("2026-03-05");
    const ok = humano(a, { posicao: 1, pontos: 300 }), outro = humano(c, { posicao: 2, pontos: -300 });
    const casos = [
      ["+1 XP (soma fecha)", () => tradicional(s, [{ ...ok, bonus_desempenho: ok.bonus_desempenho + 1, total: ok.total + 1 }, outro], r())],
      ["+1 na base (soma fecha)", () => tradicional(s, [{ ...ok, base: ok.base + 1, total: ok.total + 1 }, outro], r())],
      ["posição trocada (composição do 1º declarada como 2º)", () => tradicional(s, [{ ...ok, posicao: 2 }, outro], r())],
      ["pontos trocados", () => tradicional(s, [{ ...ok, pontos: -300 }, outro], r())],
      ["modalidade trocada (composição do torneio online 32 numa tradicional)", () => tradicional(s, [{ ...humano(a, { modalidade: "torneio_online_32", posicao: 1, pontos: 300 }) }, outro], r())],
      ["modalidade trocada (composição online numa individual)", () => individual(s, { ...ok }, r())],
      ["modalidade trocada (composição do online 16 numa mesa individual 16)", () => mesa(s, [humano(a, { modalidade: "torneio_online_16" })], { modalidade: "torneio_individual_16", quando: r() })],
      ["fase trocada (composição da final numa mesa inicial)", () => mesa(s, [humano(a, { modalidade: "torneio_online_32", fase: "final" })], { modalidade: "torneio_online_32", quando: r() })],
      ["1000 forjado", () => tradicional(s, [{ ...ok, base: 1000, bonus_classificacao: 0, bonus_desempenho: 0, bonus_fase: 0, total: 1000 }, outro], r())],
      ["zero para quem participou", () => tradicional(s, [{ ...ok, base: 0, bonus_classificacao: 0, bonus_desempenho: 0, bonus_fase: 0, total: 0 }, outro], r())],
    ];
    for (const [nome, f] of casos) await reprova(f(), "22023", nome);
    await nadaGravado(b.admin);
    // e o certo passa
    const certo = await tradicional(s, [ok, outro], r());
    igual(xpDe(certo.linhas, a), ok.total, "a composição exata é aceita");
  } },
  { id: "F06", nome: "TETO: por modalidade/fase o máximo aceito é o da economia (1º, ≥ +650 pontos); +1 recusado; o teto geral do king_server cai de 1000 para 297", fn: async (b) => {
    const [a, c] = await b.jogadores(2);
    const s = await b.servidor();
    const r = relogio("2026-03-06");
    const tetos = {};
    for (const mod of MODALIDADES) for (const [f, fase] of fasesDaModalidade(mod).entries()) {
      const max = humano(a, { modalidade: mod, fase, posicao: 1, pontos: 5000 });
      const sql = (await b.admin.query("select total from king_private.xp_da_economia(1::smallint, $1, $2, 1::smallint, 650)", [mod, fase])).rows[0].total;
      igual(max.total, sql, `teto ${mod}/${fase}`);
      tetos[`${mod}/${fase}`] = max.total;
      const mais = { ...max, bonus_fase: max.bonus_fase + 1, total: max.total + 1 };
      if (mod === "tradicional_online") {
        await reprova(tradicional(s, [mais, humano(c, { posicao: 2 })], r()), "22023", `${mod} +1`);
        igual(xpDe((await tradicional(s, [max, humano(c, { posicao: 2 })], r())).linhas, a), max.total, `${mod} teto aceito`);
      } else if (mod === "tradicional_individual") {
        await reprova(individual(s, mais, r()), "22023", `${mod} +1`);
        igual(xpDe((await individual(s, max, r())).linhas, a), max.total, `${mod} teto aceito`);
      } else {
        const torneio = randomUUID();
        await reprova(mesa(s, [mais], { torneio, f, modalidade: mod, quando: r() }), "22023", `${mod}/${fase} +1`);
        igual(xpDe((await mesa(s, [max], { torneio, f, modalidade: mod, quando: r() })).linhas, a), max.total, `${mod}/${fase} teto aceito`);
      }
      r.pular(1440 / 2); // dias diferentes: a redução diária não entra nesta conta
    }
    igual(Math.max(...Object.values(tetos)), 297, "teto geral");
    console.log(`      tetos por lançamento: ${JSON.stringify(tetos)}`);
    await livroIntegro(b.admin);
  } },
  { id: "F07", nome: "ECONOMIA NOVA: versão registrada é imutável; trocada a vigente, a composição ANTIGA falha FECHADA (KXE01, nada gravado), a nova passa (economia = 2), lixo = 22023; sem vigente = KXE02", fn: async (b) => {
    const [a, c] = await b.jogadores(2);
    const s = await b.servidor();
    const d = await b.dono();
    const r = relogio("2026-03-07");
    await reprova(d.query("update king_private.economia_xp_bases set base = 999 where versao = 1 and modalidade = 'tradicional_online'"), "55000", "base imutável");
    await reprova(d.query("delete from king_private.economia_xp_fatores where versao = 1"), "55000", "fatores imutáveis");
    await reprova(d.query("update king_private.economia_xp set amplitude_desempenho = 0.5 where versao = 1"), "55000", "versão imutável");
    await d.query("begin");
    await d.query("insert into king_private.economia_xp (versao, escala_desempenho, amplitude_desempenho, descricao) values (2, 650, 0.20, 'teste: tradicional online 90')");
    await d.query(`insert into king_private.economia_xp_bases (versao, modalidade, base)
      select 2, modalidade, case when modalidade = 'tradicional_online' then 90 else base end from king_private.economia_xp_bases where versao = 1`);
    await d.query("insert into king_private.economia_xp_fatores (versao, tipo, chave, fator) select 2, tipo, chave, fator from king_private.economia_xp_fatores where versao = 1");
    await d.query("update king_private.economia_xp set vigente = false where versao = 1");
    await d.query("update king_private.economia_xp set vigente = true where versao = 2");
    await d.query("commit");
    const antiga = humano(a, { posicao: 1, pontos: 200 });
    await reprova(tradicional(s, [antiga, humano(c, { posicao: 2 })], r()), "KXE01", "composição da economia anterior");
    await nadaGravado(b.admin);
    const cfg2 = { ...CONFIG_XP_ATIVA, bases: { ...CONFIG_XP_ATIVA.bases, tradicional_online: 90 } };
    const nova = (id, posicao, pontos) => {
      const x = calcularXp({ modalidade: "tradicional_online", maosConcluidas: 10, posicao, pontos, fase: "inicial" }, cfg2);
      return { player_id: id, posicao, pontos, participou: true, base: x.base, bonus_classificacao: x.bonusClassificacao, bonus_desempenho: x.bonusDesempenho, bonus_fase: x.bonusFase, total: x.total };
    };
    await reprova(tradicional(s, [{ ...nova(a, 1, 200), bonus_fase: 1, total: nova(a, 1, 200).total + 1 }, nova(c, 2, 0)], r()), "22023", "lixo continua 22023");
    const ok = await tradicional(s, [nova(a, 1, 200), nova(c, 2, 0)], r());
    igual(xpDe(ok.linhas, a), nova(a, 1, 200).total, "a nova passa");
    igual((await composicao(b.admin, ok.id, a)).economia, 2, "versão gravada");
    // individual não mudou de base: a composição da v1 também é a da v2 → aceita
    igual(xpDe((await individual(s, humano(a, { modalidade: "tradicional_individual" }), r())).linhas, a), humano(a, { modalidade: "tradicional_individual" }).total, "modalidade sem mudança");
    await d.query("update king_private.economia_xp set vigente = false where versao = 2");
    await reprova(tradicional(s, [nova(a, 1, 0), nova(c, 2, 0)], r()), "KXE02", "sem economia vigente");
    await livroIntegro(b.admin);
  } },
  { id: "F08", nome: "REDUÇÃO HARMONIZADA: alternar modalidades não contorna — 6 entradas (tradicional, individual, torneio online, torneio individual) e a 7ª de QUALQUER modalidade sai ÷ 4", fn: async (b) => {
    const [a, p] = await b.jogadores(2);
    const s = await b.servidor();
    const r = relogio("2026-04-01");
    const T1 = randomUUID(), T2 = randomUUID();
    const esperado = [];
    const reg = async (pr, h, quanto) => { esperado.push([pr, h, quanto]); };
    // 1..6
    let x = await tradicional(s, [humano(a, { pontos: 100 }), humano(p, { posicao: 2 })], r()); await reg(x.id, humano(a, { pontos: 100 }), "cheio");
    const hi = humano(a, { modalidade: "tradicional_individual", posicao: 2, pontos: 50 });
    x = await individual(s, hi, r()); await reg(x.id, hi, "cheio");
    x = await mesa(s, [a], { torneio: T1, modalidade: "torneio_online_16", quando: r() }); await reg(x.id, x.humanos[0], "cheio");
    x = await mesa(s, [a], { torneio: T2, modalidade: "torneio_individual_32", quando: r() }); await reg(x.id, x.humanos[0], "cheio");
    x = await individual(s, hi, r()); await reg(x.id, hi, "cheio");
    x = await tradicional(s, [humano(a, { pontos: 100 }), humano(p, { posicao: 2 })], r()); await reg(x.id, humano(a, { pontos: 100 }), "cheio");
    // 7ª+ : individual, torneio novo, tradicional
    x = await individual(s, hi, r()); await reg(x.id, hi, "reduzido");
    x = await mesa(s, [a], { modalidade: "torneio_online_32", quando: r(), posicao: 1, pontos: 650 }); await reg(x.id, x.humanos[0], "reduzido");
    // a 2ª mesa de T1 (começou cheio): herda cheio
    x = await mesa(s, [a], { torneio: T1, f: 1, modalidade: "torneio_online_16", quando: r() }); await reg(x.id, x.humanos[0], "cheio");
    x = await tradicional(s, [humano(a, { pontos: 100 }), humano(p, { posicao: 2 })], r()); await reg(x.id, humano(a, { pontos: 100 }), "reduzido");
    for (const [i, [id, h, quanto]] of esperado.entries()) {
      const k = await composicao(b.admin, id, a);
      const t = quanto === "cheio" ? cheio(h) : reduzido(h);
      igual({ total: k.total, reducao: k.reducao_diaria }, { total: t, reducao: h.total - t }, `lançamento ${i + 1} (${quanto})`);
    }
    igual((await b.admin.query("select king_private.entradas_do_dia_v3($1, '2026-04-01') as n", [a])).rows[0].n, 9, "entradas do dia: 3 tradicionais + 3 individuais + 3 torneios");
    await livroIntegro(b.admin);
  } },
  { id: "F09", nome: "HERANÇA: torneio iniciado ANTES do limite continua cheio até o fim (mesmo com a final no dia seguinte, sem gastar entrada lá); iniciado DEPOIS fica ÷ 4 até o fim", fn: async (b) => {
    const [a] = await b.jogadores(1);
    const s = await b.servidor();
    const r = relogio("2026-04-10", 18 * 60);
    const hi = humano(a, { modalidade: "tradicional_individual", posicao: 1, pontos: 300 });
    for (let i = 0; i < 5; i++) await individual(s, hi, r());
    const T = randomUUID(), U = randomUUID();
    const t0 = await mesa(s, [a], { torneio: T, modalidade: "torneio_online_32", quando: r(), posicao: 2, pontos: 50 }); // 6ª entrada: cheia
    igual(xpDe(t0.linhas, a), cheio(t0.humanos[0]), "1ª mesa de T (6ª entrada) cheia");
    for (let i = 0; i < 3; i++) igual(xpDe((await individual(s, hi, r())).linhas, a), reduzido(hi), `individual ${7 + i}ª ÷4`);
    const u0 = await mesa(s, [a], { torneio: U, modalidade: "torneio_online_16", quando: r(), posicao: 1, pontos: 400 });
    igual(xpDe(u0.linhas, a), reduzido(u0.humanos[0]), "1ª mesa de U (depois do limite) ÷4");
    for (const f of [1, 2]) {
      const t = await mesa(s, [a], { torneio: T, f, modalidade: "torneio_online_32", quando: r(), posicao: 1, pontos: 200 });
      igual(xpDe(t.linhas, a), cheio(t.humanos[0]), `T fase ${f}: herda cheio`);
    }
    r.pular(6 * 60); // a final passa da meia-noite de São Paulo
    const tf = await mesa(s, [a], { torneio: T, f: 3, modalidade: "torneio_online_32", quando: r(), posicao: 1, pontos: 650 });
    igual(xpDe(tf.linhas, a), cheio(tf.humanos[0]), "final de T no dia seguinte: cheia");
    const uf = await mesa(s, [a], { torneio: U, f: 1, modalidade: "torneio_online_16", quando: r(), posicao: 1, pontos: 650 });
    igual(xpDe(uf.linhas, a), reduzido(uf.humanos[0]), "U herda ÷4 mesmo no dia seguinte");
    // no dia seguinte, T e U NÃO gastaram entrada: 6 cheias de novo
    for (let i = 0; i < 6; i++) igual(xpDe((await individual(s, hi, r())).linhas, a), cheio(hi), `dia seguinte, ${i + 1}ª cheia`);
    igual(xpDe((await individual(s, hi, r())).linhas, a), reduzido(hi), "dia seguinte, 7ª ÷4");
    await livroIntegro(b.admin);
  } },
  { id: "F10", nome: "1ª MESA E SAIR repetido consome entradas: 6 torneios só com a mesa inicial e o 7º já sai ÷ 4 (e a tradicional depois também)", fn: async (b) => {
    const [a, p] = await b.jogadores(2);
    const s = await b.servidor();
    const r = relogio("2026-04-20");
    for (let i = 0; i < 6; i++) {
      const x = await mesa(s, [a], { modalidade: i % 2 ? "torneio_online_16" : "torneio_online_32", quando: r(), posicao: 1, pontos: 650 });
      igual(xpDe(x.linhas, a), cheio(x.humanos[0]), `torneio ${i + 1}: 1ª mesa cheia`);
    }
    const s7 = await mesa(s, [a], { modalidade: "torneio_online_32", quando: r(), posicao: 1, pontos: 650 });
    igual(xpDe(s7.linhas, a), reduzido(s7.humanos[0]), "7º torneio ÷4");
    const s8 = await mesa(s, [a], { modalidade: "torneio_individual_16", quando: r(), posicao: 1, pontos: 650 });
    igual(xpDe(s8.linhas, a), reduzido(s8.humanos[0]), "8º (individual) ÷4");
    const ht = humano(a, { posicao: 1, pontos: 650 });
    igual(xpDe((await tradicional(s, [ht, humano(p, { posicao: 2 })], r())).linhas, a), reduzido(ht), "tradicional depois ÷4");
    await livroIntegro(b.admin);
  } },
  { id: "F11", nome: "LEGADOS: eventos 'partida_concluida' (regra 2) contam no contador único; a mesa de torneio também passa a contar para a tradicional", fn: async (b) => {
    const [a, p] = await b.jogadores(2);
    const s = await b.servidor();
    const r = relogio("2026-05-02");
    for (let i = 0; i < 3; i++) {
      const j = r(25);
      await s.query(CHAMADA_V2, [randomUUID(), j.ini, j.fim, 2, 2, JSON.stringify([
        { player_id: a, posicao: 1, participou: true, capturou_rei: false }, { player_id: p, posicao: 2, participou: true, capturou_rei: false }])]);
    }
    await mesa(s, [a], { modalidade: "torneio_online_16", quando: r() });
    await individual(s, humano(a, { modalidade: "tradicional_individual" }), r());
    const h6 = humano(a, { pontos: 10 });
    igual(xpDe((await tradicional(s, [h6, humano(p, { posicao: 2 })], r())).linhas, a), cheio(h6), "6ª cheia");
    const h7 = humano(a, { pontos: 10 });
    igual(xpDe((await tradicional(s, [h7, humano(p, { posicao: 2 })], r())).linhas, a), reduzido(h7), "7ª (3 legados + mesa + individual + 1) ÷4");
    // a v2 (no ar) NÃO mudou: continua contando só as partidas — 3 v2 + 2 v3 = 5 antes desta → cheia (150)
    const j = r(25);
    const v2 = await s.query(CHAMADA_V2, [randomUUID(), j.ini, j.fim, 2, 2, JSON.stringify([
      { player_id: a, posicao: 1, participou: true, capturou_rei: false }, { player_id: p, posicao: 2, participou: true, capturou_rei: false }])]);
    igual(xpDe(v2.rows, a), 150, "v2 intocada (conta só partidas: 3 v2 + 2 v3 antes dela → 6ª, cheia)");
    await livroIntegro(b.admin);
  } },
  { id: "F12", nome: "NUNCA RETROATIVO: nenhuma linha já gravada muda depois dos lançamentos seguintes (ledger, composição e saldo); lançamento atrasado não mexe nos outros", fn: async (b) => {
    const [a, p] = await b.jogadores(2);
    const s = await b.servidor();
    const r = relogio("2026-05-10", 10 * 60);
    const foto = async () => (await b.admin.query(`select e.id, e.xp_delta, k.reducao_diaria, k.total from public.xp_eventos e
        left join public.xp_composicao_v3 k on k.evento_id = e.id where e.player_id = $1 order by e.id`, [a])).rows;
    let antes = [];
    const T = randomUUID();
    const passos = [
      () => tradicional(s, [humano(a), humano(p, { posicao: 2 })], r()),
      () => mesa(s, [a], { torneio: T, modalidade: "torneio_online_32", quando: r() }),
      () => individual(s, humano(a, { modalidade: "tradicional_individual" }), r()),
      () => individual(s, humano(a, { modalidade: "tradicional_individual" }), r()),
      () => individual(s, humano(a, { modalidade: "tradicional_individual" }), r()),
      () => individual(s, humano(a, { modalidade: "tradicional_individual" }), r()),
      () => individual(s, humano(a, { modalidade: "tradicional_individual" }), r()), // 7ª: ÷4
      () => mesa(s, [a], { torneio: T, f: 1, modalidade: "torneio_online_32", quando: r() }), // herda cheio
      // atrasado: terminou às 08:00 do MESMO dia, chega agora → é a 8ª registrada: ÷4; ninguém antes muda
      () => individual(s, humano(a, { modalidade: "tradicional_individual", posicao: 1 }), { ini: "2026-05-10T10:40:00Z", fim: "2026-05-10T11:00:00Z" }),
    ];
    for (const [i, passo] of passos.entries()) {
      await passo();
      const agora = await foto();
      igual(agora.slice(0, antes.length), antes, `passo ${i + 1}: o que já estava gravado não mudou`);
      antes = agora;
    }
    igual(antes.map((x) => x.reducao_diaria > 0), [false, false, false, false, false, false, true, false, true], "só a 7ª e a atrasada foram reduzidas");
    await livroIntegro(b.admin);
  } },
  { id: "F13", nome: "SOBREPOSIÇÃO nos dois sentidos: individual sobre online = 0; online sobre individual = 0; individual sobre individual = 0; mesa de torneio não entra; zerada não gasta entrada", fn: async (b) => {
    const [a, p, q] = await b.jogadores(3);
    const s = await b.servidor();
    const W1 = { ini: "2026-06-01T12:00:00Z", fim: "2026-06-01T12:30:00Z" };
    const W1b = { ini: "2026-06-01T12:20:00Z", fim: "2026-06-01T12:40:00Z" };
    const W2 = { ini: "2026-06-01T14:00:00Z", fim: "2026-06-01T14:20:00Z" };
    const W2b = { ini: "2026-06-01T14:10:00Z", fim: "2026-06-01T14:35:00Z" };
    const hi = humano(a, { modalidade: "tradicional_individual", posicao: 1, pontos: 300 });
    await tradicional(s, [humano(a), humano(p, { posicao: 2 })], W1);
    const x1 = await individual(s, hi, W1b);
    igual(xpDe(x1.linhas, a), 0, "individual sobre online = 0");
    igual(await composicao(b.admin, x1.id, a), { reducao_diaria: 0, total: 0, motor: 0, economia: 1 }, "composição zerada");
    const x2 = await individual(s, hi, W2);
    igual(xpDe(x2.linhas, a), hi.total, "individual livre = cheia");
    const hq = humano(q, { posicao: 2 });
    const x3 = await tradicional(s, [humano(a), hq], W2b);
    igual([xpDe(x3.linhas, a), xpDe(x3.linhas, q)], [0, hq.total], "online sobre individual: só quem se sobrepôs zera");
    igual(xpDe((await individual(s, hi, W2b)).linhas, a), 0, "individual sobre individual = 0");
    const m = await mesa(s, [a], { modalidade: "torneio_online_16", quando: W2b });
    igual(xpDe(m.linhas, a), m.humanos[0].total, "mesa de torneio não entra na sobreposição");
    igual((await b.admin.query("select king_private.entradas_do_dia_v3($1, '2026-06-01') as n", [a])).rows[0].n, 3, "zeradas não contam: online W1 + individual W2 + torneio");
    await livroIntegro(b.admin);
  } },
  { id: "F14", nome: "LÁPIDE: conta excluída não recebe individual nem mesa individual; reenvio continua igual", fn: async (b) => {
    const [a, excluida] = await b.jogadores(2);
    await b.admin.query("delete from auth.users where id = $1", [excluida]);
    const s = await b.servidor();
    const r = relogio("2026-06-05");
    const x = await individual(s, humano(excluida, { modalidade: "tradicional_individual" }), r());
    igual(x.linhas, [], "individual da excluída");
    igual((await individual(s, humano(excluida, { modalidade: "tradicional_individual" }), r(), x.id)).linhas, [], "reenvio");
    igual((await mesa(s, [excluida], { modalidade: "torneio_individual_32", quando: r() })).linhas, [], "mesa individual da excluída");
    igual((await b.admin.query("select count(*)::int n from public.xp_eventos")).rows[0].n, 0, "nada no ledger");
    igual(xpDe((await individual(s, humano(a, { modalidade: "tradicional_individual" }), r())).linhas, a) > 0, true, "a viva recebe");
  } },
  { id: "F15", nome: "CONCORRÊNCIA: individual + 1ª mesa de torneio novo + tradicional da MESMA conta ao mesmo tempo na fronteira da 7ª → exatamente uma cheia; a mesma individual em paralelo credita uma vez", fn: async (b) => {
    const [a] = await b.jogadores(1);
    const outros = await b.jogadores(2);
    const s0 = await b.servidor();
    const r = relogio("2026-07-07");
    for (let i = 0; i < 5; i++) await individual(s0, humano(a, { modalidade: "tradicional_individual" }), r());
    const hi = humano(a, { modalidade: "tradicional_individual", posicao: 1, pontos: 650 });
    const hm = humano(a, { modalidade: "torneio_online_32", posicao: 1, pontos: 650 });
    const ht = humano(a, { posicao: 1, pontos: 650 });
    const [c1, c2, c3] = [await b.servidor(), await b.servidor(), await b.servidor()];
    const [q1, q2, q3] = [r(), r(), r()];
    const { resultados, esperando } = await simultaneos(b, a, [
      async () => ["i", xpDe((await individual(c1, hi, q1)).linhas, a)],
      async () => ["m", xpDe((await mesa(c2, [hm], { modalidade: "torneio_online_32", quando: q2 })).linhas, a)],
      async () => ["t", xpDe((await tradicional(c3, [ht, humano(outros[0], { posicao: 2 })], q3)).linhas, a)],
    ]);
    igual(esperando, 3, "as três esperavam pela conta (corrida real)");
    const motor = { i: hi.total, m: hm.total, t: ht.total };
    const cheias = resultados.filter(([k, xp]) => xp === motor[k]).length;
    const reduzidas = resultados.filter(([k, xp]) => xp === Math.trunc(motor[k] / 4)).length;
    igual([cheias, reduzidas], [1, 2], "uma cheia (6ª) e duas ÷4");
    const id = randomUUID();
    const q = r();
    const [d1, d2] = [await b.servidor(), await b.servidor()];
    const { resultados: rs } = await simultaneos(b, a, [d1, d2].map((c) => async () => (await individual(c, hi, q, id)).linhas[0]));
    igual(rs.map((l) => l.novo).sort(), [false, true], "uma nova, uma repetida");
    await livroIntegro(b.admin);
  } },
  { id: "F16", nome: "COMPATIBILIDADE: aplicado sobre um banco com lançamentos da 20261207 (torneio em andamento herda cheio; os antigos contam); o lançamento do SERVIDOR REAL (dist) é aceito; sequência e recordes intactos", modelo: "modelo_antes", fn: async (b) => {
    const [a, p] = await b.jogadores(2);
    const s = await b.servidor();
    const r = relogio("2026-08-08");
    const T = randomUUID();
    // pela porta ANTIGA: 5 tradicionais + a 1ª mesa de T (online 32)
    for (let i = 0; i < 5; i++) await tradicional(s, [humano(a), humano(p, { posicao: 2 })], r());
    const t0 = await mesa(s, [a], { torneio: T, modalidade: "torneio_online_32", quando: r() });
    const fotoAntes = (await b.admin.query("select id, xp_delta from public.xp_eventos order by id")).rows;
    // aplica o fechamento por cima (como o SQL Editor)
    await (await b.supabase()).query(FECHAMENTO);
    igual((await b.admin.query("select id, xp_delta from public.xp_eventos order by id")).rows, fotoAntes, "nada do que existia mudou");
    const t1 = await mesa(s, [a], { torneio: T, f: 1, modalidade: "torneio_online_32", quando: r() });
    igual(xpDe(t1.linhas, a), cheio(t1.humanos[0]), "T (começou antes) herda cheio");
    const n = await mesa(s, [a], { modalidade: "torneio_online_16", quando: r() });
    igual(xpDe(n.linhas, a), reduzido(n.humanos[0]), "torneio novo = 7ª entrada (5 tradicionais + T + ele) ÷4");
    // o lançamento como o SERVIDOR desta base (dist) monta: tradicional e mesa
    const { lancamentoDaPartidaV3, humanoV3 } = await import(new URL("apps/server/dist/progresso/regra3.js", RAIZ).href);
    const { parametrosDoCreditoV3 } = await import(new URL("apps/server/dist/progresso/repositorio.js", RAIZ).href);
    const partida = {
      partidaId: randomUUID(), iniciadaEm: new Date("2026-08-09T12:00:00Z"), terminadaEm: new Date("2026-08-09T12:25:00Z"), maosConcluidas: 10,
      assentos: [
        { seat: 0, playerId: a, bot: false, permanente: true, conectado: true, jogadasTotais: 130, jogadasProprias: 130 },
        { seat: 1, playerId: p, bot: false, permanente: true, conectado: true, jogadasTotais: 130, jogadasProprias: 130 },
        { seat: 2, playerId: "bot-1", bot: true, permanente: false, conectado: true, jogadasTotais: 130, jogadasProprias: 0 },
        { seat: 3, playerId: "bot-2", bot: true, permanente: false, conectado: true, jogadasTotais: 130, jogadasProprias: 0 },
      ],
      posicoes: { 0: 1, 1: 2, 2: 3, 3: 4 }, pontos: { 0: 537, 1: 77, 2: -213, 3: -401 }, capturouRei: 3,
    };
    const l = lancamentoDaPartidaV3(partida);
    const lin = (await s.query(CHAMADA_V3, parametrosDoCreditoV3(l))).rows;
    igual(lin.map((x) => x.xp_delta), l.humanos.map((h) => h.total), "tradicional do servidor real aceita (dia novo, cheia)");
    for (const [mod, f, fase] of [["torneio_online_32", 1, "quartas"], ["torneio_online_16", 2, "final"]]) {
      const lm = { versao: 3, partidaId: `${randomUUID()}:${f}:0`, motivo: "mesa_torneio_v3", modalidade: mod, fase, iniciadaEm: null,
        terminadaEm: "2026-08-09T15:00:00.000Z", bots: 3, humanos: [humanoV3({ playerId: a, posicao: 3, pontos: -123, participou: true }, mod, fase, 10)] };
      igual((await s.query(CHAMADA_V3, parametrosDoCreditoV3(lm))).rows.map((x) => x.xp_delta), [lm.humanos[0].total], `mesa ${mod}/${fase} do servidor real aceita`);
    }
    // F2 vai montar a individual com o mesmo humanoV3: a forma que o banco espera
    const li = { versao: 3, partidaId: randomUUID(), motivo: "individual_v3", modalidade: "tradicional_individual", fase: "inicial",
      iniciadaEm: "2026-08-09T16:00:00.000Z", terminadaEm: "2026-08-09T16:15:00.000Z", bots: 3,
      humanos: [humanoV3({ playerId: a, posicao: 2, pontos: 44, participou: true }, "tradicional_individual", "inicial", 10)] };
    igual((await s.query(CHAMADA_V3, parametrosDoCreditoV3(li))).rows.map((x) => x.xp_delta), [li.humanos[0].total], "individual montada com humanoV3 aceita");
    // sequência: a individual não qualifica dia (como a mesa); recordes intactos
    await b.admin.query("set session_replication_role = replica");
    await b.admin.query("update king_private.sequencia_inicio set aplicado_em = '2026-01-01T00:00:00Z', partidas_a_partir_de = '2026-01-01T00:05:00Z', ultimo_evento_anterior = 0");
    await b.admin.query("set session_replication_role = default");
    const [z] = await b.jogadores(1);
    await individual(s, humano(z, { modalidade: "tradicional_individual" }), { ini: "2026-08-10T12:00:00Z", fim: "2026-08-10T12:15:00Z" });
    igual((await b.admin.query("select sequencia_atual from public.progresso where player_id = $1", [z])).rows[0], { sequencia_atual: 0 }, "individual não qualifica dia");
    await s.query("begin");
    const tp = await tradicional(s, [humano(z, { pontos: 333 }), humano(p, { posicao: 2, pontos: -333 })], { ini: "2026-08-11T12:00:00Z", fim: "2026-08-11T12:25:00Z" });
    const g = await s.query("select king_private.registrar_placares($1::uuid, $2::jsonb) as gravados", [tp.id, JSON.stringify([{ player_id: z, pontos: 333 }, { player_id: p, pontos: -333 }])]);
    await s.query("commit");
    igual(g.rows[0].gravados, 2, "placares na mesma transação");
    await livroIntegro(b.admin);
  } },
  { id: "F17", nome: "ROLLBACK sem lançamentos novos: esquema, porta (md5) e privilégios do king_server voltam ao EXATO de antes (com e sem a migration de torneio); rodar de novo não faz nada", fn: async () => {
    for (const [com, sem] of [["modelo", "modelo_antes"], ["modelo_sem_torneio", "modelo_sem_torneio_antes"]]) {
      const antes = await banco(sem), depois = await banco(com);
      try {
        const esperado = { ...(await retrato(antes.admin)), servidor: await inventarioDoServidor(antes.admin) };
        const s = await depois.servidor();
        const [a, c] = await depois.jogadores(2);
        await tradicional(s, [humano(a), humano(c, { posicao: 2 })], relogio("2026-09-01")()); // v3 tradicional cheia: não impede a volta
        const su = await depois.supabase();
        await su.query(ROLLBACK);
        igual({ ...(await retrato(depois.admin)), servidor: await inventarioDoServidor(depois.admin) }, esperado, `retrato depois do rollback (${com})`);
        await su.query(ROLLBACK); // de novo: não faz nada
        igual(await total(depois.admin, a), humano(a).total, "XP preservado");
      } finally { await antes.fechar(); await depois.fechar(); }
    }
  } },
  { id: "F18", nome: "ROLLBACK com lançamentos novos: nada apagado, saldo intacto; a porta volta à 20261207 (individual recusada) e os privilégios voltam", fn: async (b) => {
    const [a, c] = await b.jogadores(2);
    const s = await b.servidor();
    const r = relogio("2026-09-02");
    const hi = humano(a, { modalidade: "tradicional_individual" });
    await individual(s, hi, r());
    const m = await mesa(s, [a], { modalidade: "torneio_individual_16", quando: r() });
    const saldo = await total(b.admin, a);
    await (await b.supabase()).query(ROLLBACK);
    igual(await total(b.admin, a), saldo, "saldo intacto");
    igual(saldo, hi.total + m.humanos[0].total, "saldo = os dois lançamentos");
    igual((await b.admin.query("select count(*)::int n from public.xp_composicao_v3")).rows[0].n, 2, "composição intacta");
    const ref = await banco("modelo_antes");
    try {
      igual((await retrato(b.admin)).porta, (await retrato(ref.admin)).porta, "a porta é a da 20261207");
      igual(await inventarioDoServidor(b.admin), await inventarioDoServidor(ref.admin), "privilégios do king_server de antes");
    } finally { await ref.fechar(); }
    await reprova(individual(s, hi, r()), "22023", "individual recusada pela porta antiga");
    const ht = humano(a);
    igual(xpDe((await tradicional(s, [ht, humano(c, { posicao: 2 })], r())).linhas, a), ht.total, "a tradicional segue pela porta antiga");
    await livroIntegro(b.admin);
  } },
  { id: "F19", nome: "SEM a migration de torneio: aplica e credita individual, mesa individual e tradicional; o motivo antigo continua exigindo partida", modelo: "modelo_sem_torneio", fn: async (b) => {
    const [a, c] = await b.jogadores(2);
    const s = await b.servidor();
    const r = relogio("2026-09-03");
    const hi = humano(a, { modalidade: "tradicional_individual", pontos: 99 });
    igual(xpDe((await individual(s, hi, r())).linhas, a), hi.total, "individual");
    const m = await mesa(s, [a], { modalidade: "torneio_individual_32", f: 3, quando: r(), posicao: 1, pontos: 650 });
    igual(xpDe(m.linhas, a), m.humanos[0].total, "mesa individual (final)");
    const ht = humano(a);
    igual(xpDe((await tradicional(s, [ht, humano(c, { posicao: 2 })], r())).linhas, a), ht.total, "tradicional");
    const d = await b.dono();
    await reprova(d.query("insert into public.xp_eventos (player_id, partida_id, motivo, posicao, xp_delta) values ($1, null, 'partida_concluida', 1, 10)", [a]), "23514", "partida_concluida sem partida");
    await reprova(d.query("insert into public.xp_eventos (player_id, partida_id, motivo, posicao, xp_delta) values ($1, null, 'individual_v3', 1, 10)", [a]), "23514", "individual sem o registro do lançamento");
    await livroIntegro(b.admin);
  } },
];

TESTES.push({ id: "F20", nome: "UMA MESA POR FASE: a mesma conta numa 2ª mesa da mesma fase do torneio é recusada (22023, nada gravado); outra conta naquela mesa e a fase seguinte passam", fn: async (b) => {
  const [a, c] = await b.jogadores(2);
  const s = await b.servidor();
  const r = relogio("2026-09-20");
  const torneio = randomUUID();
  await mesa(s, [a], { torneio, f: 0, m: 0, modalidade: "torneio_online_32", quando: r() });
  const antes = await total(b.admin, a);
  await reprova(mesa(s, [c, a], { torneio, f: 0, m: 1, modalidade: "torneio_online_32", quando: r() }), "22023", "a mesma conta em outra mesa da fase inicial");
  igual([await total(b.admin, a), await total(b.admin, c)], [antes, 0], "nada gravado (nem para a outra conta)");
  igual((await b.admin.query("select count(*)::int n from king_private.lancamentos_v3 where torneio_id = $1", [torneio])).rows[0].n, 1, "a mesa recusada não ficou registrada");
  igual(xpDe((await mesa(s, [c], { torneio, f: 0, m: 1, modalidade: "torneio_online_32", quando: r() })).linhas, c) > 0, true, "outra conta na mesa 1");
  igual(xpDe((await mesa(s, [a, c], { torneio, f: 1, m: 0, modalidade: "torneio_online_32", quando: r() })).linhas, a) > 0, true, "a fase seguinte");
  await livroIntegro(b.admin);
} });

// ══ CONTRAPROVAS: cada proteção DESLIGADA em memória; os testes indicados têm de reprovar ══
const CONTRAPROVAS = [
  { nome: "ARREDONDAMENTO por quociente numeric (p/e arredondado) em vez da divisão inteira exata", testes: ["F01"], mutacoes: [
    { de: "  v_c2  := div(2 * v_c1 * (v_escala + v_amp * greatest(-v_escala, least(v_escala, p_pontos))) + v_escala, 2 * v_escala);",
      para: "  v_c2  := floor(v_c1 * (1 + v_amp * greatest(-1, least(1, p_pontos::numeric / v_escala))) + 0.5);" }] },
  { nome: "sem o RECÁLCULO (aceita qualquer composição que feche a soma)", testes: ["F05", "F06", "F07"], mutacoes: [
    { de: "      if (v_base, v_bc, v_bd, v_bf, v_total)\n         is distinct from (v_calc.base", para: "      if false and (v_base, v_bc, v_bd, v_bf, v_total)\n         is distinct from (v_calc.base" }] },
  { nome: "sem o CONTADOR HARMONIZADO (individual e torneios fora da contagem)", testes: ["F08", "F10", "F11"], mutacoes: [
    { de: "where e.player_id = p_player and e.xp_delta > 0 and e.motivo = 'individual_v3'", para: "where e.player_id = p_player and e.xp_delta > 0 and e.motivo = 'individual_v3' and false" },
    { de: "      where (primeira.terminada_em at time zone", para: "      where false and (primeira.terminada_em at time zone" }] },
  { nome: "sem a HERANÇA da 1ª mesa (cada mesa decide sozinha)", testes: ["F09"], mutacoes: [
    { de: "        if v_herdada is not null then", para: "        if false then" }] },
  { nome: "sem a IDEMPOTÊNCIA do lançamento (o reenvio tenta gravar de novo)", testes: ["F03", "F04"], mutacoes: [
    { de: "  on conflict (id) do nothing;\n  if not found then\n    select l.motivo", para: "  on conflict (id) do update set registrado_em = excluded.registrado_em;\n  if not found then\n    select l.motivo" }] },
  { nome: "sem a trava de UMA MESA POR FASE", testes: ["F20"], mutacoes: [
    { de: "    if v_torneio is not null and exists (\n         select 1 from public.xp_composicao_v3 as k", para: "    if false and exists (\n         select 1 from public.xp_composicao_v3 as k" }] },
  { nome: "sem a SOBREPOSIÇÃO com a individual", testes: ["F13"], mutacoes: [
    { de: "where e.player_id = v_id and e.motivo = 'individual_v3' and l.id <> v_canonico", para: "where false and e.player_id = v_id and e.motivo = 'individual_v3' and l.id <> v_canonico" }] },
];

let pgEmbutido = null, dir = "", falhou = false;
async function main() {
  dir = mkdtempSync(join(tmpdir(), "king-xp-fechamento-pg-"));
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
  await adm.query("create role supa_postgres login nosuperuser inherit password '" + SENHA_SUPABASE + "'");
  await adm.end();
  console.log(`PostgreSQL ${versao} descartável · porta ${PORTA} · dir temporário fora do repo${MUTACOES.length ? ` · MUTAÇÃO EM MEMÓRIA (${MUTACOES.length})` : ""}`);
  await criarModelo("modelo");
  await criarModelo("modelo_antes", { fechamento: false });
  await criarModelo("modelo_sem_torneio", { torneio: false });
  await criarModelo("modelo_sem_torneio_antes", { torneio: false, fechamento: false });
  console.log("modelos: cadeia inteira de migrations, com/sem a de torneio × com/sem o fechamento");
  for (const t of TESTES) {
    if (SO_TESTES && !SO_TESTES.includes(t.id)) continue;
    const b = t.id === "F17" ? null : await banco(t.modelo ?? "modelo");
    try { await t.fn(b); console.log(`  ok  ${t.id} ${t.nome}`); } catch (e) { falhou = true; console.error(`  XX  ${t.id} ${t.nome}\n      ${e.message}`); }
    finally { if (b) await b.fechar(); }
  }
}

if (process.argv.includes("--contraprovas") && !process.env.KING_MUTACAO_FECHAMENTO) {
  const sha = () => createHash("sha256").update(readFileSync(new URL(ARQUIVO, RAIZ))).digest("hex");
  const antes = sha();
  let ruim = false;
  for (const cp of CONTRAPROVAS) {
    const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], {
      env: { ...process.env, KING_MUTACAO_FECHAMENTO: JSON.stringify(cp.mutacoes), KING_SO_TESTES: cp.testes.join(",") },
      encoding: "utf8", maxBuffer: 64 * 1024 * 1024,
    });
    const reprovados = cp.testes.filter((t) => new RegExp(`XX  ${t} `).test(r.stderr + r.stdout));
    const ok = r.status === 1 && reprovados.length === cp.testes.length;
    if (!ok) ruim = true;
    console.log(`CONTRAPROVA ${ok ? "ok" : "XX"} — ${cp.nome}: reprovaram ${reprovados.join(", ") || "nenhum"} de ${cp.testes.join(", ")} (saída ${r.status})`);
    if (!ok) console.log(r.stdout + r.stderr);
  }
  igual(sha(), antes, "a migration no disco não mudou (as mutações são só em memória)");
  console.log(`arquivo restaurado/intocado: sha256 ${antes.slice(0, 16)}…`);
  if (ruim) { console.log("\nCONTRAPROVAS: FAIL"); process.exit(1); }
  console.log("CONTRAPROVAS: PASS — agora a suíte íntegra:\n");
}

try { await main(); } catch (e) { falhou = true; console.error("FALHA DE AMBIENTE:", e); }
finally {
  if (pgEmbutido) await pgEmbutido.stop().catch(() => {});
  if (dir) {
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch (e) {
      console.warn(`aviso: o diretório temporário do Postgres não pôde ser apagado agora (${e.code}); fica em ${dir}`);
    }
  }
}
const rodados = SO_TESTES ? TESTES.filter((t) => SO_TESTES.includes(t.id)).length : TESTES.length;
console.log(falhou ? "\nRESULTADO: FAIL" : `\nRESULTADO: PASS (${rodados}/${rodados})`);
process.exit(falhou ? 1 : 0);
