// TESTES DA MIGRATION PROPOSTA DO XP DE TORNEIO (PR #20) — Postgres REAL, descartável, conexões independentes.
//
// Sobe um Postgres 17 embutido (`embedded-postgres`, devDependency do projeto) num diretório temporário FORA
// do repositório, ouvindo só em 127.0.0.1 numa porta livre, aplica o bootstrap que emula o mínimo do Supabase,
// TODAS as migrações reais do progresso até a v2 (Entrega C), e por cima a proposta
// supabase/migrations/20261124120000_xp_torneio.sql (e o PACOTE de supabase/rollout/xp-torneio-*.sql) — aplicada por um papel NÃO superusuário (`supa_postgres`,
// membro do dono), como o `postgres` do SQL Editor. Cada teste roda num banco próprio, clonado do modelo.
// Contas e XP são SINTÉTICOS. Ao terminar, o banco é destruído. Nada aqui toca Supabase, VPS ou Production.
//
//   node scripts/testar-xp-torneio-sql.mjs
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
/** Só alguns testes (ex.: KING_SO_TESTES=T10,T38), para as contraprovas; sem a variável, todos. */
const SO_TESTES = process.env.KING_SO_TESTES ? process.env.KING_SO_TESTES.split(",") : null;
/** Prova RED: KING_MUTACAO_SQL={"de":"…","para":"…"} troca um trecho da proposta EM MEMÓRIA (o arquivo não muda). */
const MUTACOES = process.env.KING_MUTACAO_SQL ? [JSON.parse(process.env.KING_MUTACAO_SQL)].flat() : [];
const PROPOSTA_ORIGINAL = ler("supabase/migrations/20261124120000_xp_torneio.sql");
const PROPOSTA = MUTACOES.reduce((texto, m) => {
  if (texto.split(m.de).length !== 2) throw new Error("mutação: trecho não encontrado exatamente 1 vez: " + m.de.slice(0, 50));
  return texto.split(m.de).join(m.para);
}, PROPOSTA_ORIGINAL);
const ROLLBACK = ler("supabase/rollback/20261124120000_xp_torneio_rollback.sql");
/** O PACOTE de implantação (supabase/rollout/xp-torneio-*.sql), testado como o dono vai usar. */
const ROLLOUT = {
  antes: ler("supabase/rollout/xp-torneio-checkpoint-1-antes.sql"),
  aplicar: ler("supabase/rollout/xp-torneio-aplicar.sql"),
  depois: ler("supabase/rollout/xp-torneio-checkpoint-3-depois.sql"),
  ativar: ler("supabase/rollout/xp-torneio-ativar.sql"),
  desativar: ler("supabase/rollout/xp-torneio-desativar.sql"),
  auditoria: ler("supabase/rollout/xp-torneio-auditoria.sql"),
  reabrir: ler("supabase/rollout/xp-torneio-reativar-apos-rollback.sql"),
};
/** Roda um checkpoint/auditoria numa transação SÓ DE LEITURA (prova que não grava nada). */
async function soLeitura(c, sql) {
  await c.query("begin transaction read only");
  try { return (await c.query(sql)).rows; } finally { await c.query("rollback"); }
}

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

async function criarModelo(nome, { proposta = true } = {}) {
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
    if (proposta) await s.query(PROPOSTA);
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
      return ids;
    },
    async ligar() { await admin.query("update king_private.politica_xp set torneio_ativo = true"); },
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
    return;
  }
  throw new Error(`${msg}: passou e devia ter sido recusado`);
}

// ── chamadas ──
const CHAMADA_TORNEIO = "select player_id, xp_delta, novo from king_private.creditar_torneio_v1($1::uuid, $2::text, $3::smallint, $4::timestamptz, $5::jsonb)";
const CHAMADA_V2 = "select player_id, posicao, xp_delta, novo from king_private.creditar_partida_v2($1::uuid, $2::timestamptz, $3::timestamptz, $4::smallint, $5::smallint, $6::jsonb)";
const XP = "select king_private.xp_do_torneio_v1($1::text, $2::smallint, $3::jsonb, $4::integer) as xp";

let minuto = 0;
/** Um instante por torneio, todos no mesmo dia de São Paulo (10/03/2026), sem colidir. */
const noDia = (dia = "2026-03-10", hora = 9) => new Date(Date.parse(`${dia}T${String(hora).padStart(2, "0")}:00:00-03:00`) + (minuto++) * 60_000).toISOString();
const mesa = (fase, posicao, participou = true) => ({ fase, posicao, participou });
const campeao = (fases) => Array.from({ length: fases }, (_, f) => mesa(f, 1));
/** Manda o crédito. Conta sem `abandonou` vira `false` (o normal); passar explícito, até inválido, vale como está. */
async function creditarTorneio(c, contas, { formato = "mini16", humanos = contas.length, quando = noDia(), torneio = randomUUID() } = {}) {
  const fatos = contas.map((k) => (k && typeof k === "object" && !("abandonou" in k) ? { ...k, abandonou: false } : k));
  const { rows } = await c.query(CHAMADA_TORNEIO, [torneio, formato, humanos, quando, JSON.stringify(fatos)]);
  return { torneio, linhas: rows };
}
/** Completa o elenco com contas novas que jogaram de verdade e caíram na 1ª fase (humanos efetivos). */
const comElenco = async (b, contas, humanos) =>
  [...contas, ...(await b.jogadores(humanos - contas.length)).map((id) => ({ player_id: id, mesas: [mesa(0, 4)] }))];
const xpDe = (linhas, id) => linhas.find((l) => l.player_id === id)?.xp_delta;
const total = async (admin, id) => (await admin.query("select xp_total from public.progresso where player_id = $1", [id])).rows[0]?.xp_total ?? 0;
async function divergentes(admin) {
  return Number((await admin.query(`select count(*)::int as n from public.progresso g
    where g.xp_total <> (select coalesce(sum(e.xp_delta),0) from public.xp_eventos e where e.player_id = g.player_id)`)).rows[0].n);
}
const xpDireto = async (admin, formato, humanos, mesas, noDiaAntes = 0) =>
  (await admin.query(XP, [formato, humanos, mesas === undefined ? null : JSON.stringify(mesas), noDiaAntes])).rows[0].xp;

/**
 * Roda `tarefas` (cada uma numa conexão própria) AO MESMO TEMPO sobre a mesma conta: a linha da conta é segurada com a
 * MESMA trava da função até todas estarem esperando por ela; depois solta e todas disputam de verdade. Devolve os
 * resultados e quantas estavam esperando (a prova de que a corrida existiu).
 */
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
  { id: "T01", nome: "a migration aplica inteira sobre o esquema real (até a v2) e cria o que promete", fn: async (b) => {
    const r = (await b.admin.query(`select
      to_regclass('king_private.politica_xp') is not null as politica, to_regclass('king_private.torneios') is not null as torneios,
      (select count(*) from information_schema.columns where table_name='xp_eventos' and column_name='torneio_id')::int as coluna,
      to_regprocedure('king_private.creditar_torneio_v1(uuid,text,smallint,timestamptz,jsonb)') is not null as credito,
      (select torneio_ativo from king_private.politica_xp) as ativo`)).rows[0];
    igual(r, { politica: true, torneios: true, coluna: 1, credito: true, ativo: false }, "objetos da migration");
  } },
  { id: "T02", nome: "v2 intacta: partida tradicional credita 150/130, conta fecha, repetir não duplica, teto 150 vale", fn: async (b) => {
    const [a, c] = await b.jogadores(2);
    const s = await b.servidor();
    const partida = randomUUID();
    const fim = new Date(Date.UTC(2026, 0, 5, 15)).toISOString(), ini = new Date(Date.UTC(2026, 0, 5, 14, 35)).toISOString();
    const itens = JSON.stringify([{ player_id: a, posicao: 1, participou: true, capturou_rei: false }, { player_id: c, posicao: 2, participou: true, capturou_rei: false }]);
    const r1 = (await s.query(CHAMADA_V2, [partida, ini, fim, 2, 2, itens])).rows;
    igual([xpDe(r1, a), xpDe(r1, c)], [150, 130], "v2");
    const r2 = (await s.query(CHAMADA_V2, [partida, ini, fim, 2, 2, itens])).rows;
    igual(r2.map((x) => x.novo), [false, false], "v2 repetida");
    igual([await total(b.admin, a), await total(b.admin, c)], [150, 130], "saldo v2");
    await reprova(b.admin.query("insert into public.xp_eventos (player_id, partida_id, motivo, posicao, xp_delta) values ($1, $2, 'partida_concluida', 1, 151)", [a, partida]), "23514", "teto 150 da partida");
  } },
  { id: "T03", nome: "política DESLIGADA (o padrão): a função recusa e nada é gravado", fn: async (b) => {
    const [a] = await b.jogadores(1);
    const s = await b.servidor();
    await reprova(creditarTorneio(s, [{ player_id: a, mesas: campeao(3) }], { humanos: 1 }), "55000", "desligada");
    const r = (await b.admin.query("select (select count(*) from king_private.torneios)::int as t, (select count(*) from public.xp_eventos)::int as e")).rows[0];
    igual(r, { t: 0, e: 0 }, "nada gravado");
  } },
  { id: "T04", nome: "16 e 32 × 1, 2 e 3 humanos: campeão rende 480/420/375/330 (3 humanos = 2+)", fn: async (b) => {
    await b.ligar();
    const s = await b.servidor();
    const casos = [["copa32", 2, 4, 480], ["mini16", 2, 3, 420], ["copa32", 1, 4, 375], ["mini16", 1, 3, 330], ["mini16", 3, 3, 420], ["copa32", 3, 4, 480]];
    for (const [formato, humanos, fases, esperado] of casos) {
      const [a] = await b.jogadores(1);
      const contas = await comElenco(b, [{ player_id: a, mesas: campeao(fases) }], humanos);
      const { linhas } = await creditarTorneio(s, contas, { formato, quando: noDia("2026-03-1" + (minuto % 9)) });
      igual(xpDe(linhas, a), esperado, `${formato} ${humanos}h`);
    }
  } },
  { id: "T05", nome: "ordem obrigatória no BANCO: em cada colocação, 32·2+ > 16·2+ > 32·1 > 16·1 > tradicional", fn: async (b) => {
    // colocações comuns às 4 modalidades de torneio + o equivalente da tradicional (v2 bruto; faixas só de torneio ↔ 4º)
    const faixas = [
      ["1º", (f) => campeao(f), 150], ["2º", (f) => [...campeao(f - 1), mesa(f - 1, 2)], 130],
      ["3º", (f) => [...campeao(f - 1), mesa(f - 1, 3)], 115], ["4º", (f) => [...campeao(f - 1), mesa(f - 1, 4)], 100],
      ["semifinal", (f) => [...campeao(f - 2), mesa(f - 2, 3)], 100], ["1ª fase", () => [mesa(0, 4)], 100],
    ];
    for (const [nome, mesas, tradicional] of faixas) {
      for (const reduzido of [0, 9]) {
        const v = [
          await xpDireto(b.admin, "copa32", 2, mesas(4), reduzido), await xpDireto(b.admin, "mini16", 2, mesas(3), reduzido),
          await xpDireto(b.admin, "copa32", 1, mesas(4), reduzido), await xpDireto(b.admin, "mini16", 1, mesas(3), reduzido),
          reduzido ? Math.trunc(tradicional / 4) : tradicional,
        ];
        for (let i = 0; i + 1 < v.length; i++) afirmar(v[i] > v[i + 1], `${nome}${reduzido ? " (reduzido)" : ""}: ${JSON.stringify(v)} fora de ordem`);
      }
    }
    igual(await xpDireto(b.admin, "copa32", 1, [mesa(0, 1), mesa(1, 4)]), 162, "quartas 32·1");
    igual(await xpDireto(b.admin, "copa32", 2, [mesa(0, 1), mesa(1, 2), mesa(2, 3)]), 256, "semifinal 32·2+");
    igual(await xpDireto(b.admin, "mini16", 1, [mesa(0, 3)]), 110, "1ª fase 16·1");
  } },
  { id: "T06", nome: "FAIL-SAFE no banco: dado ausente, nulo, mal tipado ou incoerente rende ZERO", fn: async (b) => {
    const casos = {
      "participou nulo": [mesa(0, 1), mesa(1, 1), mesa(2, 1, null)],
      "participou ausente": [mesa(0, 1), mesa(1, 1), { fase: 2, posicao: 1 }],
      "participou texto": [mesa(0, 1), mesa(1, 1), mesa(2, 1, "true")],
      "lista vazia": [],
      "mesas nulas": undefined,
      "não é lista": { fase: 0 },
      "fase ausente": [{ posicao: 3, participou: true }],
      "fase texto": [{ fase: "0", posicao: 3, participou: true }],
      "fases fora de ordem": [mesa(1, 1), mesa(0, 3)],
      "fase pulada": [mesa(0, 1), mesa(2, 3)],
      "posição 0": [mesa(0, 0)], "posição 5": [mesa(0, 5)], "posição fracionária": [mesa(0, 3.5)],
      "mais mesas que fases": [mesa(0, 1), mesa(1, 1), mesa(2, 1), mesa(3, 1)],
      "3º e seguiu jogando": [mesa(0, 3), mesa(1, 1), mesa(2, 1)],
      "1º antes da final e parou": [mesa(0, 1)],
      "elemento nulo": [null],
      "última assistida": [mesa(0, 1), mesa(1, 1), mesa(2, 1, false)],
    };
    for (const [nome, mesas] of Object.entries(casos)) igual(await xpDireto(b.admin, "mini16", 2, mesas), 0, nome);
    igual(await xpDireto(b.admin, "mini64", 2, campeao(3)), 0, "formato inválido");
    igual(await xpDireto(b.admin, "mini16", 0, campeao(3)), 0, "0 humanos");
    igual((await b.admin.query(XP, ["mini16", 2, JSON.stringify(campeao(3)), null])).rows[0].xp, 0, "torneios do dia nulo");
    igual(await xpDireto(b.admin, "mini16", 2, campeao(3), -1), 0, "torneios do dia negativo");
    // e no crédito: estrutura inválida é RECUSADA (nada gravado); estrutura válida inelegível = lançamento 0
    await b.ligar();
    const s = await b.servidor();
    const [a] = await b.jogadores(1);
    for (const contas of [
      [{ player_id: null, mesas: campeao(3) }], [{ mesas: campeao(3) }], [{ player_id: a, mesas: null }], [{ player_id: a }],
      [{ player_id: a, mesas: [] }], [{ player_id: a, mesas: campeao(4) }], [{ player_id: a, mesas: [{ fase: 0, participou: true }] }],
    ]) await reprova(creditarTorneio(s, contas, { humanos: 1 }), "22023", `crédito malformado ${JSON.stringify(contas).slice(0, 60)}`);
    const { linhas } = await creditarTorneio(s, [{ player_id: a, mesas: [mesa(0, 1), mesa(1, 1), mesa(2, 1, null)] }], { humanos: 1 });
    igual(xpDe(linhas, a), 0, "participou nulo no crédito");
    igual(await total(b.admin, a), 0, "saldo intocado");
  } },
  { id: "T07", nome: "torneio que parou no meio (1º/2º sem a fase seguinte): zero", fn: async (b) => {
    await b.ligar();
    const s = await b.servidor();
    const [a, c] = await b.jogadores(2);
    const { linhas } = await creditarTorneio(s, [{ player_id: a, mesas: [mesa(0, 1)] }, { player_id: c, mesas: [mesa(0, 2), mesa(1, 1)] }], { formato: "copa32", humanos: 2 });
    igual([xpDe(linhas, a), xpDe(linhas, c)], [0, 0], "interrompido");
  } },
  { id: "T08", nome: "repetir o MESMO crédito: devolve o gravado (novo=false), sem duplicar nem somar de novo", fn: async (b) => {
    await b.ligar();
    const s = await b.servidor();
    const [a, c] = await b.jogadores(2);
    const contas = [{ player_id: a, mesas: campeao(3) }, { player_id: c, mesas: [mesa(0, 3)] }];
    const quando = noDia();
    const r1 = await creditarTorneio(s, contas, { quando });
    // a ordem das contas, a caixa do id e o fuso do instante não mudam os FATOS: não é divergência
    const r2 = await creditarTorneio(s, [contas[1], { ...contas[0], player_id: a.toUpperCase() }],
      { torneio: r1.torneio, quando: new Date(quando).toISOString().replace("Z", "+00:00") });
    igual((await b.admin.query("select reenvios_divergentes as n from king_private.torneios where id = $1", [r1.torneio])).rows[0].n, 0, "sem divergência");
    igual(r2.linhas.map((x) => x.novo).sort(), [false, false], "novo=false");
    igual([xpDe(r2.linhas, a), xpDe(r2.linhas, c)], [420, 140], "o mesmo valor");
    igual([await total(b.admin, a), await total(b.admin, c)], [420, 140], "saldo somado uma vez");
    igual(Number((await b.admin.query("select count(*)::int n from public.xp_eventos where torneio_id = $1", [r1.torneio])).rows[0].n), 2, "um lançamento por conta");
  } },
  { id: "T09", nome: "duas chamadas CONCORRENTES do mesmo torneio (conexões distintas): um crédito só", fn: async (b) => {
    await b.ligar();
    const [s1, s2] = [await b.servidor(), await b.servidor()];
    const [a] = await b.jogadores(1);
    const torneio = randomUUID(), quando = noDia();
    const contas = [{ player_id: a, mesas: campeao(3) }];
    const [r1, r2] = await Promise.all([creditarTorneio(s1, contas, { torneio, quando }), creditarTorneio(s2, contas, { torneio, quando })]);
    igual([r1.linhas[0].novo, r2.linhas[0].novo].sort(), [false, true], "um novo, um repetido");
    igual(await total(b.admin, a), 330, "saldo uma vez (1 conta = 1 humano: campeão 16·1 = 330)");
    igual(Number((await b.admin.query("select count(*)::int n from public.xp_eventos where torneio_id = $1", [torneio])).rows[0].n), 1, "um lançamento");
    igual(Number((await b.admin.query("select count(*)::int n from king_private.torneios where id = $1", [torneio])).rows[0].n), 1, "um torneio");
  } },
  { id: "T10", nome: "corrida entre torneios DISTINTOS da mesma conta: o anti-farm conta o outro (sem furar o limite)", fn: async (b) => {
    await b.ligar();
    const s0 = await b.servidor();
    const [a] = await b.jogadores(1);
    await creditarTorneio(s0, [{ player_id: a, mesas: campeao(3) }], { humanos: 1, quando: noDia("2026-03-10", 9) }); // 1º do dia (1 humano: limite 2)
    // segura a linha da conta com a MESMA trava da função; as duas chamadas param; solta e as duas seguem em série
    const trava = await b.supabase();
    await trava.query("begin");
    await trava.query("select 1 from public.progresso where player_id = $1 for update", [a]);
    const [s1, s2] = [await b.servidor(), await b.servidor()];
    const p = Promise.all([
      creditarTorneio(s1, [{ player_id: a, mesas: campeao(3) }], { humanos: 1, quando: noDia("2026-03-10", 10) }),
      creditarTorneio(s2, [{ player_id: a, mesas: campeao(3) }], { humanos: 1, quando: noDia("2026-03-10", 11) }),
    ]);
    for (let i = 0; i < 100; i++) {
      const n = Number((await b.admin.query("select count(*)::int n from pg_stat_activity where wait_event_type = 'Lock' and datname = current_database()")).rows[0].n);
      if (n >= 2) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    await trava.query("commit");
    const [r1, r2] = await p;
    igual([r1.linhas[0].xp_delta, r2.linhas[0].xp_delta].sort((x, y) => y - x), [330, 82], "um cheio (2º do dia), um reduzido (3º)");
    igual(await total(b.admin, a), 330 + 330 + 82, "saldo");
  } },
  { id: "T11", nome: "retentativa após falha transitória (transação abortada): nada fica pela metade; o reenvio credita uma vez", fn: async (b) => {
    await b.ligar();
    const s = await b.servidor();
    const [a] = await b.jogadores(1);
    const torneio = randomUUID(), quando = noDia();
    await s.query("begin");
    await creditarTorneio(s, [{ player_id: a, mesas: campeao(3) }], { torneio, quando, humanos: 1 });
    await s.query("rollback"); // a conexão "caiu" antes do COMMIT
    igual(Number((await b.admin.query("select count(*)::int n from king_private.torneios where id = $1", [torneio])).rows[0].n), 0, "nada gravado");
    const { linhas } = await creditarTorneio(s, [{ player_id: a, mesas: campeao(3) }], { torneio, quando, humanos: 1 });
    igual(linhas[0], { player_id: a, xp_delta: 330, novo: true }, "reenvio");
  } },
  { id: "T12", nome: "anti-farm pelo DIA de São Paulo: 3 cheios (2+ humanos) e o 4º ÷4; a virada é a meia-noite de Brasília, não a UTC", fn: async (b) => {
    await b.ligar();
    const s = await b.servidor();
    const [a] = await b.jogadores(1);
    const val = [];
    for (let h = 9; h <= 12; h++) val.push(xpDe((await creditarTorneio(s, await comElenco(b, [{ player_id: a, mesas: campeao(3) }], 2), { quando: noDia("2026-04-01", h) })).linhas, a));
    igual(val, [420, 420, 420, 105], "4º do dia reduzido");
    // 23:30 de 01/05 e 00:30 de 02/05 em Brasília caem no MESMO dia UTC (02/05) — e contam em dias diferentes
    const [c] = await b.jogadores(1);
    const ida = [];
    for (const t of ["2026-05-01T23:00:00-03:00", "2026-05-01T23:20:00-03:00", "2026-05-01T23:40:00-03:00", "2026-05-02T00:30:00-03:00"]) {
      ida.push(xpDe((await creditarTorneio(s, await comElenco(b, [{ player_id: c, mesas: campeao(3) }], 2), { quando: t })).linhas, c));
    }
    igual(ida, [420, 420, 420, 420], "a 4ª é de outro dia em Brasília");
    // 1 humano e 2+ contam em faixas separadas
    const [d] = await b.jogadores(1);
    const mix = [];
    for (const [h, humanos] of [[9, 1], [10, 1], [11, 2], [12, 1]]) mix.push(xpDe((await creditarTorneio(s, await comElenco(b, [{ player_id: d, mesas: campeao(3) }], humanos), { quando: noDia("2026-06-01", h) })).linhas, d));
    igual(mix, [330, 330, 420, 82], "faixas separadas: o 3º de 1 humano é reduzido");
  } },
  { id: "T13", nome: "teto: nenhum lançamento de torneio acima de 500 (constraint) e o cálculo nunca passa de 480", fn: async (b) => {
    await b.ligar();
    const s = await b.servidor();
    const [a] = await b.jogadores(1);
    const { torneio } = await creditarTorneio(s, await comElenco(b, [{ player_id: a, mesas: campeao(4) }], 2), { formato: "copa32" });
    igual((await b.admin.query("select xp_delta from public.xp_eventos where torneio_id = $1 and player_id = $2", [torneio, a])).rows[0].xp_delta, 480, "campeão 32·2+");
    await reprova(b.admin.query("update public.xp_eventos set xp_delta = 501 where torneio_id = $1", [torneio]), "23514", "teto 500");
    const [c] = await b.jogadores(1);
    await reprova(b.admin.query("insert into public.xp_eventos (player_id, torneio_id, motivo, posicao, xp_delta) values ($1, $2, 'torneio_concluido', 1, 10)", [c, randomUUID()]), "23503", "torneio inexistente");
    await reprova(b.admin.query("insert into public.xp_eventos (player_id, partida_id, torneio_id, motivo, posicao, xp_delta) values ($1, null, null, 'torneio_concluido', 1, 10)", [c]), "23514", "origem obrigatória");
    let maximo = 0;
    for (const f of ["mini16", "copa32"]) for (const h of [1, 2]) maximo = Math.max(maximo, await xpDireto(b.admin, f, h, campeao(f === "copa32" ? 4 : 3)));
    igual(maximo, 480, "máximo");
  } },
  { id: "T14", nome: "saldo íntegro: xp_total = soma do livro, misturando partida (v2) e torneios", fn: async (b) => {
    await b.ligar();
    const s = await b.servidor();
    const [a, c] = await b.jogadores(2);
    const partida = randomUUID();
    await s.query(CHAMADA_V2, [partida, "2026-07-01T12:00:00Z", "2026-07-01T12:20:00Z", 2, 2,
      JSON.stringify([{ player_id: a, posicao: 1, participou: true, capturou_rei: true }, { player_id: c, posicao: 3, participou: true, capturou_rei: false }])]);
    await creditarTorneio(s, [{ player_id: a, mesas: campeao(4) }, { player_id: c, mesas: [mesa(0, 2), mesa(1, 3)] }], { formato: "copa32", humanos: 2, quando: noDia("2026-07-02") });
    igual(await divergentes(b.admin), 0, "divergências");
    igual([await total(b.admin, a), await total(b.admin, c)], [90 + 480, 115 + 208], "saldos");
  } },
  { id: "T15", nome: "permissões mínimas, RLS e SECURITY DEFINER", fn: async (b) => {
    const f = (await b.admin.query(`select p.prosecdef, pg_get_userbyid(p.proowner) as dono, p.proconfig
      from pg_proc p where p.oid = 'king_private.creditar_torneio_v1(uuid,text,smallint,timestamptz,jsonb)'::regprocedure`)).rows[0];
    igual([f.prosecdef, f.dono, f.proconfig], [true, "king_progress_owner", ["search_path=\"\""]], "definer, dono e search_path");
    const priv = (await b.admin.query(`select
      has_function_privilege('king_server', 'king_private.creditar_torneio_v1(uuid,text,smallint,timestamptz,jsonb)', 'execute') as srv,
      has_function_privilege('authenticated', 'king_private.creditar_torneio_v1(uuid,text,smallint,timestamptz,jsonb)', 'execute') as cli,
      has_function_privilege('anon', 'king_private.creditar_torneio_v1(uuid,text,smallint,timestamptz,jsonb)', 'execute') as anon,
      has_function_privilege('king_server', 'king_private.xp_do_torneio_v1(text,smallint,jsonb,integer)', 'execute')
        or has_function_privilege('king_server', 'king_private.conta_efetiva_v1(text,jsonb)', 'execute')
        or has_function_privilege('king_server', 'king_private.mesas_coerentes_v1(text,jsonb)', 'execute')
        or has_function_privilege('authenticated', 'king_private.conta_efetiva_v1(text,jsonb)', 'execute') as srv_calc,
      has_table_privilege('king_server', 'king_private.torneios', 'select') as srv_tab,
      has_table_privilege('authenticated', 'king_private.politica_xp', 'update') as cli_chave`)).rows[0];
    igual(priv, { srv: true, cli: false, anon: false, srv_calc: false, srv_tab: false, cli_chave: false }, "privilégios");
    const s = await b.servidor();
    await reprova(s.query("update king_private.politica_xp set torneio_ativo = true"), "42501", "servidor não liga a chave");
    await reprova(s.query("select * from king_private.torneios"), "42501", "servidor não lê torneios");
    // RLS: cada conta vê só os próprios lançamentos, inclusive os de torneio
    await b.ligar();
    const [a, c] = await b.jogadores(2);
    await creditarTorneio(s, [{ player_id: a, mesas: campeao(3) }, { player_id: c, mesas: [mesa(0, 3)] }]);
    const eu = await b.como(a);
    const vistos = (await eu.query("select player_id, motivo, xp_delta from public.xp_eventos")).rows;
    igual(vistos, [{ player_id: a, motivo: "torneio_concluido", xp_delta: 420 }], "RLS");
    await reprova(eu.query(CHAMADA_TORNEIO, [randomUUID(), "mini16", 1, noDia(), JSON.stringify([{ player_id: a, mesas: campeao(3) }])]), "42501", "cliente não credita");
    const anon = await b.anonimo();
    await reprova(anon.query("select * from public.xp_eventos"), "42501", "anônimo não lê");
  } },
  { id: "T16", nome: "conta EXCLUÍDA é pulada (como na v2); conta INEXISTENTE reprova a chamada inteira, sem gravar nada", fn: async (b) => {
    await b.ligar();
    const s = await b.servidor();
    const [a, excluida] = await b.jogadores(2);
    await b.admin.query("delete from auth.users where id = $1", [excluida]); // cascata → lápide em contas_excluidas
    const { linhas } = await creditarTorneio(s, [{ player_id: a, mesas: campeao(3) }, { player_id: excluida, mesas: [mesa(0, 3)] }], { humanos: 2 });
    igual(linhas.map((l) => l.player_id), [a], "só a conta existente");
    igual(await divergentes(b.admin), 0, "divergências");
    const [c] = await b.jogadores(1);
    await reprova(creditarTorneio(s, [{ player_id: c, mesas: campeao(3) }, { player_id: randomUUID(), mesas: [mesa(0, 4)] }], { humanos: 2 }), "23503", "inexistente");
    igual(await total(b.admin, c), 0, "nada gravado para a outra conta da chamada recusada");
  } },
  { id: "T17", nome: "validação do crédito: contas ≠ humanos, campos exatos, fim no futuro, humanos > capacidade, conta repetida, formato inválido → recusado", fn: async (b) => {
    await b.ligar();
    const s = await b.servidor();
    const [a, c] = await b.jogadores(2);
    await reprova(creditarTorneio(s, [{ player_id: a, mesas: campeao(3) }, { player_id: c, mesas: [mesa(0, 3)] }], { humanos: 1 }), "22023", "contas > humanos");
    await reprova(creditarTorneio(s, [{ player_id: a, mesas: campeao(3) }], { humanos: 2 }), "22023", "contas < humanos (o servidor não infla a categoria)");
    for (const [nome, extra] of Object.entries({
      "abandonou ausente": { abandonou: undefined }, "abandonou nulo": { abandonou: null }, "abandonou texto": { abandonou: "false" },
      "abandonou número": { abandonou: 0 }, "campo a mais (xp)": { xp: 500 }, "campo a mais (efetivo)": { efetivo: true },
    })) await reprova(creditarTorneio(s, [{ player_id: a, mesas: campeao(3), ...extra }]), "22023", nome);
    for (const ruim of [null, "texto", 7, []]) await reprova(creditarTorneio(s, [ruim]), "22023", `conta ${JSON.stringify(ruim)}`);
    await reprova(creditarTorneio(s, [{ player_id: a, mesas: campeao(3) }], { quando: new Date(Date.now() + 3_600_000).toISOString() }), "22023", "fim no futuro");
    await reprova(creditarTorneio(s, [{ player_id: a, mesas: campeao(3) }], { humanos: 17 }), "22023", "humanos > 16");
    await reprova(creditarTorneio(s, [{ player_id: a, mesas: campeao(3) }, { player_id: a, mesas: [mesa(0, 3)] }]), "22023", "conta repetida");
    await reprova(creditarTorneio(s, [{ player_id: a, mesas: campeao(3) }], { formato: "mini64" }), "22023", "formato");
    igual(Number((await b.admin.query("select count(*)::int n from king_private.torneios")).rows[0].n), 0, "nada gravado");
  } },
  { id: "T18", nome: "ROLLBACK sem perda: com créditos, preserva XP, desliga e revoga o servidor; sem créditos, volta à v2", fn: async (b) => {
    // com crédito de torneio gravado: nada é apagado — desliga, revoga a porta do servidor, XP fica
    await b.ligar();
    const s = await b.servidor();
    const [a] = await b.jogadores(1);
    await creditarTorneio(s, [{ player_id: a, mesas: campeao(3) }], { humanos: 1 });
    const sup = await b.supabase();
    await sup.query(ROLLBACK);
    igual(await total(b.admin, a), 330, "saldo intacto");
    igual(await divergentes(b.admin), 0, "livro íntegro");
    const depois = (await b.admin.query(`select (select torneio_ativo from king_private.politica_xp) as ativo,
      has_function_privilege('king_server', 'king_private.creditar_torneio_v1(uuid,text,smallint,timestamptz,jsonb)', 'execute') as srv,
      (select count(*) from public.xp_eventos where motivo = 'torneio_concluido')::int as creditos`)).rows[0];
    igual(depois, { ativo: false, srv: false, creditos: 1 }, "desligada, porta revogada, crédito preservado");
    await reprova(creditarTorneio(s, [{ player_id: a, mesas: campeao(3) }], { humanos: 1 }), "42501", "servidor não credita mais");
    await sup.query(ROLLBACK); // rodar de novo é inofensivo
    // sem créditos (banco novo): aplica
    const b2 = await banco();
    try {
      const sup2 = await b2.supabase();
      await sup2.query(ROLLBACK);
      const r = (await b2.admin.query(`select to_regclass('king_private.torneios') is null as sem_torneios,
        (select count(*) from information_schema.columns where table_name='xp_eventos' and column_name='torneio_id')::int as coluna,
        (select is_nullable from information_schema.columns where table_name='xp_eventos' and column_name='partida_id') as nulo`)).rows[0];
      igual(r, { sem_torneios: true, coluna: 0, nulo: "NO" }, "esquema da v2");
      const [x, y] = await b2.jogadores(2);
      const s2 = await b2.servidor();
      const linhas = (await s2.query(CHAMADA_V2, [randomUUID(), "2026-08-01T12:00:00Z", "2026-08-01T12:20:00Z", 2, 2,
        JSON.stringify([{ player_id: x, posicao: 2, participou: true, capturou_rei: false }, { player_id: y, posicao: 4, participou: true, capturou_rei: false }])])).rows;
      igual([xpDe(linhas, x), xpDe(linhas, y)], [130, 100], "v2 depois do rollback");
    } finally { await b2.fechar(); }
  } },
  { id: "T20", nome: "PACOTE — checkpoint 1 (só leitura): GO no banco de hoje (v2), NO-GO se o torneio já estiver aplicado", modelo: "modelo_v2", fn: async (b) => {
    const r = await soLeitura(b.admin, ROLLOUT.antes);
    afirmar(r.every((x) => x.ok === true), `checkpoint 1 no banco de hoje: ${JSON.stringify(r.filter((x) => !x.ok))}`);
    const b2 = await banco("modelo");
    try {
      const r2 = await soLeitura(b2.admin, ROLLOUT.antes);
      igual(r2.find((x) => x.verificacao === "VEREDITO").ok, false, "VEREDITO com o torneio já aplicado");
    } finally { await b2.fechar(); }
  } },
  { id: "T21", nome: "PACOTE — aplicar.sql (gerado) por papel sem superusuário: aplica, conferências passam, checkpoint 3 = GO; colar de novo é recusado sem estrago", modelo: "modelo_v2", fn: async (b) => {
    const sup = await b.supabase();
    await sup.query(ROLLOUT.aplicar);
    const r = await soLeitura(b.admin, ROLLOUT.depois);
    afirmar(r.every((x) => x.ok === true), `checkpoint 3: ${JSON.stringify(r.filter((x) => !x.ok))}`);
    await reprova(sup.query(ROLLOUT.aplicar), null, "segunda aplicação");
    const r2 = await soLeitura(b.admin, ROLLOUT.depois);
    afirmar(r2.every((x) => x.ok === true), "estado intacto depois da segunda tentativa");
  } },
  { id: "T22", nome: "PACOTE — ativar libera o crédito; desativar (emergência) recusa o próximo na hora e não apaga nada", fn: async (b) => {
    const sup = await b.supabase();
    const s = await b.servidor();
    const [a] = await b.jogadores(1);
    igual((await sup.query(ROLLOUT.ativar)).rows[0].torneio_ativo, true, "ativado");
    await creditarTorneio(s, [{ player_id: a, mesas: campeao(3) }], { humanos: 1 });
    igual((await sup.query(ROLLOUT.desativar)).rows[0].torneio_ativo, false, "desativado");
    await reprova(creditarTorneio(s, [{ player_id: a, mesas: campeao(3) }], { humanos: 1 }), "55000", "crédito depois de desativar");
    igual(await total(b.admin, a), 330, "o XP já ganho fica");
  } },
  { id: "T23", nome: "PACOTE — auditoria (só leitura): sem alerta no normal; acusa saldo divergente plantado", fn: async (b) => {
    await b.ligar();
    const s = await b.servidor();
    const [a, c] = await b.jogadores(2);
    await creditarTorneio(s, [{ player_id: a, mesas: campeao(3) }, { player_id: c, mesas: [mesa(0, 3)] }]);
    const r = await soLeitura(b.admin, ROLLOUT.auditoria);
    afirmar(r.every((x) => x.alerta === false), `alerta no normal: ${JSON.stringify(r.filter((x) => x.alerta))}`);
    igual(r.find((x) => x.item === "XP total de torneio").valor, "560", "XP total");
    await b.admin.query("update public.progresso set xp_total = xp_total + 1 where player_id = $1", [a]);
    const r2 = await soLeitura(b.admin, ROLLOUT.auditoria);
    igual(r2.find((x) => x.item === "saldos divergentes do livro"), { item: "saldos divergentes do livro", valor: "1", alerta: true }, "divergência detectada");
  } },
  { id: "T24", nome: "PACOTE — rollback no banco que NUNCA teve o torneio: inofensivo (nada a fazer)", modelo: "modelo_v2", fn: async (b) => {
    const sup = await b.supabase();
    await sup.query(ROLLBACK);
    const r = await soLeitura(b.admin, ROLLOUT.antes);
    afirmar(r.every((x) => x.ok === true), "banco de hoje intacto");
  } },
  { id: "T19", nome: "a PORTA DO SERVIDOR compilado (CHAMADA_DE_CREDITO_DO_TORNEIO + parâmetros) funciona contra a função real", fn: async (b) => {
    const { CHAMADA_DE_CREDITO_DO_TORNEIO, parametrosDoCreditoDoTorneio } = await import(new URL("apps/server/dist/progresso/repositorio.js", RAIZ).href);
    await b.ligar();
    const s = await b.servidor();
    const [a, c] = await b.jogadores(2);
    const credito = { versao: 1, torneioId: randomUUID(), formato: "copa32", humanos: 2, encerradoEm: noDia("2026-09-01"),
      contas: [{ playerId: a, abandonou: false, mesas: campeao(4) }, { playerId: c, abandonou: false, mesas: [mesa(0, 1), mesa(1, 3)] }] };
    // o servidor manda `playerId`; o banco lê `player_id` — a porta precisa converter
    const r = await s.query(CHAMADA_DE_CREDITO_DO_TORNEIO, parametrosDoCreditoDoTorneio(credito));
    igual([xpDe(r.rows, a), xpDe(r.rows, c)], [480, 208], "via porta do servidor");
  } },
];

// ═════════════ 29/11/2026: humanos efetivos, abandono, reenvio divergente ═════════════
const registro = async (b, torneio) => (await b.admin.query(
  "select humanos, humanos_efetivos as efetivos, efetivos_ate_o_fim as ate_o_fim, reenvios_divergentes as divergentes from king_private.torneios where id = $1", [torneio])).rows[0];
const conta = (player_id, mesas, abandonou = false) => ({ player_id, mesas, abandonou });
TESTES.push(
  { id: "T25", nome: "2 contas e só 1 participou: o BANCO paga 220/250 (1 humano), com o limite de 2 por dia — o elenco de 2 não infla nada", fn: async (b) => {
    await b.ligar();
    const s = await b.servidor();
    const [a, falsa] = await b.jogadores(2);
    const vals = [];
    for (let h = 9; h <= 11; h++) {
      const r = await creditarTorneio(s, [conta(a, campeao(3)), conta(falsa, [mesa(0, 4, false)])], { quando: noDia("2026-10-01", h) });
      vals.push(xpDe(r.linhas, a));
      igual(xpDe(r.linhas, falsa), 0, "a conta que só entrou");
      igual(await registro(b, r.torneio), { humanos: 2, efetivos: 1, ate_o_fim: 1, divergentes: 0 }, "registro");
    }
    igual(vals, [330, 330, 82], "base e limite de 1 humano");
    const [c, falsa2] = await b.jogadores(2);
    const r = await creditarTorneio(s, [conta(c, campeao(4)), conta(falsa2, [mesa(0, 1, false), mesa(1, 4, false)], true)], { formato: "copa32", quando: noDia("2026-10-02") });
    igual([xpDe(r.linhas, c), xpDe(r.linhas, falsa2)], [375, 0], "32 com 1 efetivo");
    // o limite é pelos EFETIVOS: elenco de 2 com 1 efetivo e elenco de 1 caem na MESMA faixa de 2 por dia;
    // e um torneio com 2 efetivos no mesmo dia não gasta essa faixa
    const [d] = await b.jogadores(1);
    const mistos = [];
    for (const [h, outros] of [[9, [false]], [10, []], [11, [true]], [12, [false]], [13, []]]) {
      const extras = (await b.jogadores(outros.length)).map((id, i) => conta(id, [mesa(0, 4, outros[i])]));
      mistos.push(xpDe((await creditarTorneio(s, [conta(d, campeao(3)), ...extras], { quando: noDia("2026-10-03", h) })).linhas, d));
    }
    igual(mistos, [330, 330, 420, 82, 82], "faixa pelos efetivos, não pelo elenco");
  } },
  { id: "T26", nome: "abandono definitivo = ZERO em qualquer fase (até campeão com 100% de participação); os outros não perdem nada", fn: async (b) => {
    await b.ligar();
    const s = await b.servidor();
    for (const [nome, mesas] of [
      ["no intervalo", [mesa(0, 1), mesa(1, 4, false)]], ["no meio da mesa, depois de 60%", [mesa(0, 2), mesa(1, 3, true)]],
      ["na final", [mesa(0, 1), mesa(1, 1), mesa(2, 2, true)]], ["bot venceu no lugar dele", campeao(3)],
    ]) {
      const [a, saiu] = await b.jogadores(2);
      const r = await creditarTorneio(s, [conta(a, [mesa(0, 2), mesa(1, 3)]), conta(saiu, mesas, true)]);
      igual([xpDe(r.linhas, a), xpDe(r.linhas, saiu)], [224, 0], nome);
      igual(await registro(b, r.torneio), { humanos: 2, efetivos: 2, ate_o_fim: 1, divergentes: 0 }, `registro ${nome}`);
      igual([await total(b.admin, a), await total(b.admin, saiu)], [224, 0], `saldo ${nome}`);
    }
    igual(await divergentes(b.admin), 0, "livro íntegro");
  } },
  { id: "T27", nome: "3 contas, 2 efetivas = 2+; 3 contas, 1 efetiva = 1 humano; nenhuma efetiva = zero para todos", fn: async (b) => {
    await b.ligar();
    const s = await b.servidor();
    const rodar = async (participou) => {
      const ids = await b.jogadores(3);
      const r = await creditarTorneio(s, [conta(ids[0], campeao(3).map((m) => ({ ...m, participou: participou[0] }))),
        conta(ids[1], [mesa(0, 3, participou[1])]), conta(ids[2], [mesa(0, 4, participou[2])])]);
      return [...ids.map((id) => xpDe(r.linhas, id)), (await registro(b, r.torneio)).efetivos];
    };
    igual(await rodar([true, true, false]), [420, 140, 0, 2], "2 de 3");
    igual(await rodar([true, false, false]), [330, 0, 0, 1], "1 de 3");
    igual(await rodar([false, false, false]), [0, 0, 0, 0], "0 de 3");
  } },
  { id: "T28", nome: "participação nula, mal tipada ou mesas incoerentes NÃO fazem um humano efetivo (nem NULL passa)", fn: async (b) => {
    const efetiva = async (mesas, formato = "mini16") =>
      (await b.admin.query("select king_private.conta_efetiva_v1($1, $2::jsonb) as v", [formato, mesas === undefined ? null : JSON.stringify(mesas)])).rows[0].v;
    igual(await efetiva([mesa(0, 3)]), true, "controle");
    igual(await efetiva([mesa(0, 1), mesa(1, 4, false)]), true, "jogou a primeira");
    for (const [nome, mesas] of Object.entries({
      nulo: [mesa(0, 3, null)], texto: [mesa(0, 3, "true")], "número": [mesa(0, 3, 1)], ausente: [{ fase: 0, posicao: 3 }], falso: [mesa(0, 3, false)],
      vazia: [], "sem mesas": undefined, objeto: {}, "parou em 1º": [mesa(0, 1)], "3º e seguiu": [mesa(0, 3), mesa(1, 3)], "fase pulada": [mesa(1, 3)],
      "elemento nulo": [null],
    })) igual(await efetiva(mesas), false, nome);
    igual(await efetiva([mesa(0, 3)], "mini64"), false, "formato");
    igual(await efetiva([mesa(0, 3)], null), false, "formato nulo");
    await b.ligar();
    const s = await b.servidor();
    const [a, ruim] = await b.jogadores(2);
    const r = await creditarTorneio(s, [conta(a, campeao(3)), conta(ruim, [mesa(0, 3, null)])]);
    igual([xpDe(r.linhas, a), xpDe(r.linhas, ruim), (await registro(b, r.torneio)).efetivos], [330, 0, 1], "no crédito");
  } },
  { id: "T29", nome: "reenvio com fatos DIFERENTES: recusado sem mudar crédito, categoria ou saldo; fica registrado e a auditoria alerta", fn: async (b) => {
    await b.ligar();
    const s = await b.servidor();
    const [a, c] = await b.jogadores(2);
    const quando = noDia();
    const certos = [conta(a, campeao(3)), conta(c, [mesa(0, 3, false)])];
    const r1 = await creditarTorneio(s, certos, { quando });
    const antes = { saldo: [await total(b.admin, a), await total(b.admin, c)], reg: await registro(b, r1.torneio) };
    igual(antes.saldo, [330, 0], "ponto de partida");
    const alterados = [
      [[conta(a, campeao(3)), conta(c, [mesa(0, 3, true)])], {}], // inflar a categoria
      [[conta(a, campeao(3)), conta(c, [mesa(0, 3, false)], true)], {}], // trocar abandono
      [certos, { quando: new Date(Date.parse(quando) + 86_400_000).toISOString() }], // mudar o dia (limite)
    ];
    for (const [contas, o] of alterados) {
      const r = await creditarTorneio(s, contas, { quando, torneio: r1.torneio, ...o });
      igual([xpDe(r.linhas, a), xpDe(r.linhas, c), r.linhas.some((l) => l.novo)], [330, 0, false], "devolve o que já valia");
    }
    igual([await total(b.admin, a), await total(b.admin, c)], antes.saldo, "saldos intocados");
    igual(await registro(b, r1.torneio), { ...antes.reg, divergentes: 3 }, "só o contador mudou");
    await creditarTorneio(s, certos, { quando, torneio: r1.torneio });
    igual((await registro(b, r1.torneio)).divergentes, 3, "o reenvio idêntico não conta");
    const item = (await soLeitura(b.admin, ROLLOUT.auditoria)).find((x) => x.item === "reenvios com fatos DIFERENTES dos gravados");
    igual(item, { item: "reenvios com fatos DIFERENTES dos gravados", valor: "3", alerta: true }, "alerta");
  } },
  { id: "T30", nome: "créditos CONCORRENTES e divergentes do mesmo torneio: um só vale, o outro é registrado, nada duplica", fn: async (b) => {
    await b.ligar();
    const [s1, s2] = [await b.servidor(), await b.servidor()];
    const [a, c] = await b.jogadores(2);
    const torneio = randomUUID(), quando = noDia();
    const [r1, r2] = await Promise.all([
      creditarTorneio(s1, [conta(a, campeao(3)), conta(c, [mesa(0, 3, true)])], { torneio, quando }),
      creditarTorneio(s2, [conta(a, campeao(3)), conta(c, [mesa(0, 3, false)])], { torneio, quando }),
    ]);
    igual([r1, r2].filter((r) => r.linhas[0].novo).length, 1, "um vencedor");
    igual(xpDe(r1.linhas, a), xpDe(r2.linhas, a), "os dois veem o mesmo valor");
    igual((await registro(b, torneio)).divergentes, 1, "divergência registrada");
    igual(await divergentes(b.admin), 0, "livro íntegro");
    igual(Number((await b.admin.query("select count(*)::int n from public.xp_eventos where torneio_id = $1", [torneio])).rows[0].n), 2, "um lançamento por conta");
  } },
  { id: "T31", nome: "torneios DISTINTOS e simultâneos com as mesmas contas NOVAS em ordem trocada: sem deadlock, tudo creditado", fn: async (b) => {
    await b.ligar();
    const conexoes = [];
    for (let i = 0; i < 6; i++) conexoes.push(await b.servidor());
    for (let rodada = 0; rodada < 5; rodada++) {
      const ids = await b.jogadores(8);
      const contas = ids.map((id) => conta(id, [mesa(0, 3)]));
      const rs = await Promise.all(conexoes.map((s, i) => creditarTorneio(s, i % 2 ? [...contas].reverse() : contas, { quando: noDia("2026-10-1" + rodada) })));
      afirmar(rs.every((r) => r.linhas.length === 8 && r.linhas.every((l) => l.novo)), "todos creditados");
    }
    igual(await divergentes(b.admin), 0, "livro íntegro");
  } },
  { id: "T32", nome: "conta EXCLUÍDA depois de jogar de verdade continua contando como humano efetivo (quem ficou não perde)", fn: async (b) => {
    await b.ligar();
    const s = await b.servidor();
    const [a, excluida] = await b.jogadores(2);
    await b.admin.query("delete from auth.users where id = $1", [excluida]);
    const r = await creditarTorneio(s, [conta(a, campeao(3)), conta(excluida, [mesa(0, 3)])]);
    igual([r.linhas.length, xpDe(r.linhas, a), (await registro(b, r.torneio)).efetivos], [1, 420, 2], "2 efetivos, 1 crédito");
    const guardado = JSON.stringify((await b.admin.query("select * from king_private.torneios where id = $1", [r.torneio])).rows[0]);
    afirmar(!guardado.includes(excluida), "nenhum id de conta fica em king_private.torneios");
  } },
  { id: "T33", nome: "PARIDADE: o TypeScript compilado e o banco dão o MESMO XP e o MESMO efetivo em todas as combinações", fn: async (b) => {
    const P = await import(new URL("apps/server/dist/progresso/politicaDeXp.js", RAIZ).href);
    const bools = [true, false];
    let n = 0, efetivas = 0, positivos = 0;
    for (const [formato, fases] of [["mini16", 3], ["copa32", 4]]) {
      // toda trajetória possível (até 4 mesas), com toda combinação de participação — inclusive incoerentes
      const trajetos = [[]];
      for (let f = 0; f < fases; f++) {
        for (const t of trajetos.filter((x) => x.length === f)) {
          for (const pos of [1, 2, 3, 4]) for (const part of bools) if (f < 2 || pos !== 2 || part) trajetos.push([...t, mesa(f, pos, part)]);
        }
        if (f >= 1) break; // profundidade exaustiva nas 2 primeiras; as demais, pelos caminhos coerentes abaixo
      }
      for (let total = 3; total <= fases; total++) {
        for (let mascara = 0; mascara < 2 ** total; mascara++) for (const pos of [1, 2, 3, 4]) {
          trajetos.push(Array.from({ length: total }, (_, f) => mesa(f, f === total - 1 ? pos : 1, Boolean(mascara & (1 << f)))));
        }
      }
      for (const mesas of trajetos) {
        const sqlEfetiva = (await b.admin.query("select king_private.conta_efetiva_v1($1, $2::jsonb) as v", [formato, JSON.stringify(mesas)])).rows[0].v;
        igual(sqlEfetiva, P.contaEfetiva(fases, mesas), `efetiva ${formato} ${JSON.stringify(mesas)}`);
        efetivas += sqlEfetiva ? 1 : 0;
        for (const efetivos of [0, 1, 2, 3]) for (const noDiaAntes of [0, 2, 3]) {
          const ts = P.xpDoTorneio({ status: "encerrado", modalidade: P.modalidadeDoTorneio(formato, efetivos), totalDeFases: fases, abandonou: false, mesas, torneiosNoDia: noDiaAntes }).liquido;
          igual(await xpDireto(b.admin, formato, efetivos, mesas, noDiaAntes), ts, `XP ${formato} ${efetivos} ${noDiaAntes} ${JSON.stringify(mesas)}`);
          n++; positivos += ts > 0 ? 1 : 0;
        }
      }
    }
    afirmar(positivos > 100 && efetivas > 50, `a comparação não pode ser vazia (${positivos} positivos, ${efetivas} efetivas)`);
    console.log(`      ${n} combinações de XP comparadas (${positivos} positivas)`);
  } },
  { id: "T34", nome: "SEQUÊNCIA (D6) e redução diária da tradicional não veem o torneio: regra operacional intocada", fn: async (b) => {
    await b.ligar();
    const s = await b.servidor();
    const [a, c] = await b.jogadores(2);
    const colunas = (await b.admin.query("select column_name from information_schema.columns where table_schema='public' and table_name='meu_progresso'")).rows.map((x) => x.column_name);
    afirmar(colunas.includes("sequencia_atual"), "a sequência existe no banco de teste");
    // O marco da sequência nasceu agora, com este banco, e só conta partida iniciada depois dele. SÓ neste
    // banco descartável: recua um dia (o marco é imutável; o superusuário do teste suspende o gatilho).
    await b.admin.query(`begin; set local session_replication_role = replica;
      update king_private.sequencia_inicio set aplicado_em = aplicado_em - interval '1 day', partidas_a_partir_de = partidas_a_partir_de - interval '1 day';
      commit;`);
    const hoje = new Date();
    for (let i = 0; i < 8; i++) await creditarTorneio(s, [conta(a, campeao(3)), conta(c, [mesa(0, 3)])], { quando: new Date(hoje.getTime() - i * 1000).toISOString() });
    const eu = await b.como(a);
    const p1 = (await eu.query("select sequencia_atual, sequencia_hoje, sequencia_partida from public.meu_progresso")).rows[0];
    igual(p1, { sequencia_atual: 0, sequencia_hoje: false, sequencia_partida: null }, "torneio não conta para a sequência");
    // 8 torneios com XP hoje NÃO reduzem a 1ª partida tradicional do dia (a v2 só conta partidas)
    const partida = randomUUID();
    const r = (await s.query(CHAMADA_V2, [partida, new Date(hoje.getTime() - 900_000).toISOString(), hoje.toISOString(), 2, 2,
      JSON.stringify([{ player_id: a, posicao: 1, participou: true, capturou_rei: false }, { player_id: c, posicao: 2, participou: true, capturou_rei: false }])])).rows;
    igual([xpDe(r, a), xpDe(r, c)], [150, 130], "tradicional cheia");
    const p2 = (await eu.query("select sequencia_atual, sequencia_hoje, sequencia_partida from public.meu_progresso")).rows[0];
    igual(p2, { sequencia_atual: 1, sequencia_hoje: true, sequencia_partida: partida }, "a partida tradicional conta como sempre");
  } },
  { id: "T37", nome: "PACOTE — depois do rollback COM créditos, só ativar NÃO basta (42501); reabrir + ativar volta a creditar, sem duplicar", fn: async (b) => {
    await b.ligar();
    const s = await b.servidor();
    const sup = await b.supabase();
    const [a] = await b.jogadores(1);
    await reprova(sup.query(ROLLOUT.reabrir), null, "com a política ligada, reabrir é recusado");
    await sup.query("rollback");
    const quando = noDia("2026-10-05", 9);
    const r1 = await creditarTorneio(s, [conta(a, campeao(3))], { quando });
    await sup.query(ROLLBACK);
    await sup.query(ROLLOUT.ativar);
    await reprova(creditarTorneio(s, [conta(a, campeao(3))]), "42501", "só ativar não devolve a porta");
    await sup.query(ROLLOUT.desativar);
    await sup.query(ROLLOUT.reabrir);
    await reprova(creditarTorneio(s, [conta(a, campeao(3))]), "55000", "reaberta, mas ainda desligada");
    await sup.query(ROLLOUT.ativar);
    const r2 = await creditarTorneio(s, [conta(a, campeao(3))], { quando, torneio: r1.torneio });
    igual(r2.linhas, [{ player_id: a, xp_delta: 330, novo: false }], "o crédito antigo não duplica");
    igual(xpDe((await creditarTorneio(s, [conta(a, campeao(3))], { quando: noDia("2026-10-05", 10) })).linhas, a), 330, "volta a creditar");
    igual([await total(b.admin, a), await divergentes(b.admin)], [660, 0], "saldo = livro");
    const b2 = await banco("modelo_v2");
    try { await reprova((await b2.supabase()).query(ROLLOUT.reabrir), null, "sem a migração, recusa"); } finally { await b2.fechar(); }
  } },
  { id: "T36", nome: "a CURVA que a web usa para o nível anterior é a do banco (nível e começo de cada nível, 0 a 60.000 XP)", fn: async (b) => {
    const ts = (await import("typescript")).default;
    const fonte = ts.transpileModule(ler("apps/web/src/game/curvaDeNivel.ts"), { compilerOptions: { module: "ESNext", target: "ES2022" } }).outputText;
    const { xpParaNivel, nivelAntesDoGanho } = await import("data:text/javascript;base64," + Buffer.from(fonte).toString("base64"));
    const inicios = (await b.admin.query("select n, public.xp_para_nivel(n)::int as xp from generate_series(1, 60) as n")).rows;
    for (const { n, xp } of inicios) igual(xpParaNivel(n), xp, `começo do nível ${n}`);
    const saldos = (await b.admin.query(`select x, public.nivel_de(x) as nivel, (x - public.xp_para_nivel(public.nivel_de(x)))::int as no,
      (public.xp_para_nivel(public.nivel_de(x) + 1) - public.xp_para_nivel(public.nivel_de(x)))::int as de,
      public.nivel_de(greatest(x - 480, 0)) as antes from generate_series(480, 60000, 13) as x`)).rows;
    for (const s of saldos) igual(nivelAntesDoGanho({ xpTotal: s.x, nivel: s.nivel, xpNoNivel: s.no, xpDoNivel: s.de }, 480), s.antes, `saldo ${s.x}`);
    afirmar(saldos.length > 4000, "a comparação não pode ser vazia");
  } },
  { id: "T35", nome: "auditoria mede o risco sem expor conta: categoria que dependeu de quem saiu e dupla repetida (sem alerta)", fn: async (b) => {
    await b.ligar();
    const s = await b.servidor();
    const [a, c] = await b.jogadores(2);
    const recente = (h) => new Date(Date.now() - h * 3_600_000).toISOString();
    for (const h of [3, 2, 1]) await creditarTorneio(s, [conta(a, campeao(3)), conta(c, [mesa(0, 1), mesa(1, 4, false)], true)], { quando: recente(h) });
    // uma 3ª conta que só entra não esconde a dupla: continuam 2 efetivos
    const [parada] = await b.jogadores(1);
    await creditarTorneio(s, [conta(a, campeao(3)), conta(c, [mesa(0, 3)]), conta(parada, [mesa(0, 4, false)])], { quando: recente(0.5) });
    const r = await soLeitura(b.admin, ROLLOUT.auditoria);
    const v = (trecho) => r.find((x) => x.item.includes(trecho));
    igual([v("só por causa de quem abandonou").valor, v("MESMA dupla").valor], ["3", "4"], "medidas");
    afirmar(r.every((x) => x.alerta === false), "é medida, não alarme");
    afirmar(!JSON.stringify(r).includes(a) && !JSON.stringify(r).includes(c), "nenhuma conta na auditoria");
  } },
  { id: "T38", nome: "FRONTEIRA do limite diário: torneios DISTINTOS da mesma conta creditados ao MESMO tempo em conexões diferentes — exatamente o limite e nenhum além; as duas faixas não se misturam", fn: async (b) => {
    await b.ligar();
    const s0 = await b.servidor();
    const dia = "2026-03-11";
    const cheio = async (id, h) => xpDe((await creditarTorneio(s0, await comElenco(b, [{ player_id: id, mesas: campeao(3) }], 2), { quando: noDia(dia, h) })).linhas, id);
    const disputa = async (id, momentos) => {
      // elencos e conexões prontos ANTES; cada disputa é um torneio diferente (id e instante próprios) com a mesma conta
      const prontos = [];
      for (const [h, humanos] of momentos) {
        const contas = await comElenco(b, [{ player_id: id, mesas: campeao(3) }], humanos);
        prontos.push({ s: await b.servidor(), contas, humanos, h });
      }
      // a linha da conta precisa EXISTIR para ser segurada (a função a cria no 1º crédito; aqui ela nasce antes)
      await b.admin.query("insert into public.progresso (player_id) values ($1) on conflict (player_id) do nothing", [id]);
      const { resultados, esperando } = await simultaneos(b, id, prontos.map(({ s, contas, humanos, h }) => async () =>
        xpDe((await creditarTorneio(s, contas, { humanos, quando: noDia(dia, h) })).linhas, id)));
      igual(esperando, momentos.length, "todas as conexões estavam esperando pela conta (a corrida existiu)");
      return resultados.sort((x, y) => y - x);
    };

    // (1) NA FRONTEIRA: 2 torneios cheios já gravados (2+ humanos: limite 3), depois 3 ao mesmo tempo → exatamente UM cheio
    const [a] = await b.jogadores(1);
    igual([await cheio(a, 8), await cheio(a, 9)], [420, 420], "dois cheios gravados");
    igual(await disputa(a, [[10, 2], [11, 2], [12, 2]]), [420, 105, 105], "o 3º cheio e os outros dois reduzidos (÷4)");
    igual(await total(b.admin, a), 420 * 3 + 105 * 2, "saldo = soma do livro");

    // (2) DO ZERO: 4 torneios ao mesmo tempo → 3 cheios e 1 reduzido (nenhum a mais, nenhum a menos)
    const [d] = await b.jogadores(1);
    igual(await disputa(d, [[8, 2], [9, 2], [10, 2], [11, 2]]), [420, 420, 420, 105], "limite de 3 respeitado sob corrida");
    igual(await total(b.admin, d), 420 * 3 + 105, "saldo");

    // (3) FAIXA DE 1 HUMANO (limite 2): 3 ao mesmo tempo → 2 cheios e 1 reduzido
    const [u] = await b.jogadores(1);
    igual(await disputa(u, [[8, 1], [9, 1], [10, 1]]), [330, 330, 82], "limite de 2 da faixa de 1 humano sob corrida");

    // (4) as faixas NÃO se misturam, nem sob corrida: 2 de 1 humano + 2 de 2+ ao mesmo tempo → os 4 cheios
    const [e] = await b.jogadores(1);
    igual(await disputa(e, [[8, 1], [9, 1], [10, 2], [11, 2]]), [420, 420, 330, 330], "faixas independentes");

    igual(await divergentes(b.admin), 0, "livro íntegro");
  } },
);

let pgEmbutido = null, dir = "", falhou = false;
async function main() {
  dir = mkdtempSync(join(tmpdir(), "king-xp-torneio-pg-"));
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
  await criarModelo("modelo_v2", { proposta: false });
  console.log("modelos: 'modelo' (bootstrap + 6 migrações + v2 + XP de torneio, por supa_postgres) e 'modelo_v2' (o banco de hoje)");
  for (const t of TESTES) {
    if (SO_TESTES && !SO_TESTES.includes(t.id)) continue;
    const b = await banco(t.modelo ?? "modelo");
    try { await t.fn(b); console.log(`  ok  ${t.id} ${t.nome}`); } catch (e) { falhou = true; console.error(`  XX  ${t.id} ${t.nome}\n      ${e.message}`); }
    finally { await b.fechar(); }
  }
}

try { await main(); } catch (e) { falhou = true; console.error("FALHA DE AMBIENTE:", e); }
finally {
  if (pgEmbutido) await pgEmbutido.stop().catch(() => {});
  if (dir) rmSync(dir, { recursive: true, force: true });
}
const rodados = SO_TESTES ? TESTES.filter((t) => SO_TESTES.includes(t.id)).length : TESTES.length;
console.log(falhou ? "\nRESULTADO: FAIL" : `\nRESULTADO: PASS (${rodados}/${rodados})`);
process.exit(falhou ? 1 : 0);
