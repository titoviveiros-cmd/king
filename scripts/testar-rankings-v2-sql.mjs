// TESTES DOS RANKINGS v2 (08/12/2026) — evolução REAL de posição e recordes por modalidade. Postgres REAL,
// descartável, com conexões independentes (o mesmo `embedded-postgres` das outras suítes SQL).
//
// Modelo: bootstrap do Supabase local + as migrações de produção anteriores (inclusive torneio e regra 3), a v1
// dos rankings e o perfil público (aplicadas por `supa_postgres`, não superusuário), um CALÇO da F1 (os motivos
// novos `individual_v3` e a mesa de mini-torneio INDIVIDUAL passam nos CHECKs do ledger) e, por cima, a v2.
// Com `KING_F1_MIGRACAO=<caminho>` o calço dá lugar à migração REAL da F1 (20261208120000_xp_fechamento.sql).
// Cada teste roda num banco próprio, clonado do modelo; tudo é destruído no fim. Contas e XP são SINTÉTICOS.
//
// O que se prova: a evolução da tela (subiu, caiu, estreou, sem base) bate com o ranking refeito à mão; o retrato
// sem corte é IDÊNTICO à v1 em todas as contas e períodos; a evolução de UM crédito é fixa no tempo e só da própria
// conta; recordes por modalidade só da própria conta e no período; motivos novos da F1 somam e o aparelho não
// escreve no ledger; virar o período não zera o histórico; sem UUID na saída; grants; v1 intacta; só leitura;
// rollback. Com `--provas`, cada proteção é removida por MUTAÇÃO EM MEMÓRIA e os testes alvo precisam REPROVAR.
//
//   node scripts/testar-rankings-v2-sql.mjs [--provas]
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
  "supabase/migrations/20261124120000_xp_torneio.sql",
  "supabase/migrations/20261202120000_avatares.sql",
  "supabase/migrations/20261207120000_xp_regra3.sql",
].map(ler);
/** Aplicadas pelo papel não superusuário (como no SQL Editor do Supabase): a v1 e o perfil público. */
const RANKINGS_V1 = [
  "supabase/migrations/20261207130000_rankings.sql",
  "supabase/migrations/20261207140000_perfil_do_ranking.sql",
].map(ler);
const MIGRACAO = ler("supabase/migrations/20261208130000_rankings_v2.sql");
const ROLLBACK = ler("supabase/rollback/20261208130000_rankings_v2_rollback.sql");
const F1_REAL = process.env.KING_F1_MIGRACAO ? readFileSync(process.env.KING_F1_MIGRACAO, "utf8").replace(/\r\n/g, "\n") : null;

// O CALÇO DA F1 — só o que o ranking precisa ver: os CHECKs do ledger, da composição e do registro de lançamentos
// aceitam `individual_v3` e a mesa de mini-torneio individual. Não reproduz o crédito da F1 (o teste insere direto).
const CALCO_F1 = `
alter table public.xp_eventos drop constraint xp_eventos_motivo, drop constraint xp_eventos_delta,
  drop constraint xp_eventos_origem, drop constraint xp_eventos_origem_v3;
alter table public.xp_eventos
  add constraint xp_eventos_motivo check (motivo in ('partida_concluida', 'torneio_concluido', 'partida_v3', 'mesa_torneio_v3', 'individual_v3')),
  add constraint xp_eventos_delta check (
    (motivo = 'partida_concluida' and xp_delta between 0 and 150) or
    (motivo = 'torneio_concluido' and xp_delta between 0 and 500) or
    (motivo in ('partida_v3', 'mesa_torneio_v3', 'individual_v3') and xp_delta between 0 and 1000)),
  add constraint xp_eventos_origem check (
    (motivo = 'partida_concluida' and partida_id is not null and torneio_id is null) or
    (motivo = 'torneio_concluido' and torneio_id is not null and partida_id is null) or
    (motivo in ('partida_v3', 'mesa_torneio_v3', 'individual_v3') and torneio_id is null)),
  add constraint xp_eventos_origem_v3 check (
    ((motivo in ('partida_v3', 'mesa_torneio_v3', 'individual_v3')) = (lancamento_v3 is not null))
    and (motivo <> 'partida_v3' or (partida_id is not null and lancamento_v3 = partida_id::text))
    and (motivo not in ('mesa_torneio_v3', 'individual_v3') or partida_id is null));
alter table king_private.lancamentos_v3 drop constraint lancamentos_v3_forma;
alter table king_private.lancamentos_v3 add constraint lancamentos_v3_forma check (motivo in ('partida_v3', 'mesa_torneio_v3', 'individual_v3'));
alter table public.xp_composicao_v3 drop constraint xp_composicao_v3_motivo, drop constraint xp_composicao_v3_reducao;
alter table public.xp_composicao_v3
  add constraint xp_composicao_v3_motivo check (motivo in ('partida_v3', 'mesa_torneio_v3', 'individual_v3')),
  add constraint xp_composicao_v3_reducao check (reducao_diaria >= 0);
`;

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const afirmar = (cond, msg) => { if (!cond) throw new Error(msg); };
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
    await c.query("alter table public.players owner to supa_postgres");
    await c.query("alter default privileges for role king_progress_owner in schema king_private grant execute on functions to anon, authenticated, service_role");
    await c.query("alter default privileges for role king_progress_owner in schema public grant execute on functions to anon, authenticated, service_role");
  } finally {
    await c.end();
  }
  const s = await conectar(nome, "supa_postgres", SENHA_SUPABASE);
  try { for (const m of RANKINGS_V1) await s.query(m); } finally { await s.end(); }
  const f1 = await conectar(nome);
  try { await f1.query(F1_REAL ?? CALCO_F1); } finally { await f1.end(); }
  const v2 = await conectar(nome, "supa_postgres", SENHA_SUPABASE);
  try { await v2.query(migracao); } finally { await v2.end(); }
}

let contador = 0;
async function bancoDeTeste(modelo) {
  const nome = `t_${++contador}_${randomBytes(3).toString("hex")}`;
  const adm = await conectar("postgres");
  await adm.query(`create database ${nome} template ${modelo} owner supa_postgres`);
  await adm.end();
  const admin = await conectar(nome);
  const abertos = [admin];
  const sobe = async (id, xp, criadoEm) => {
    await admin.query("insert into public.progresso (player_id) values ($1) on conflict do nothing", [id]);
    await admin.query("update public.progresso set xp_total = xp_total + $2, atualizado_em = greatest(atualizado_em, $3) where player_id = $1", [id, xp, criadoEm]);
  };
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
    async jogador({ nome: apelido = null, avatar = null } = {}) {
      const id = randomUUID();
      await admin.query("insert into auth.users (id) values ($1)", [id]);
      await admin.query("update public.players set display_name = $2, avatar_id = $3 where id = $1", [id, apelido, avatar]);
      return id;
    },
    /** Um lançamento das regras 1/2 (partida online). Devolve o `id` do ledger. */
    async lancar(id, xp, criadoEm) {
      const partida = randomUUID();
      const fim = new Date(Date.parse(criadoEm) - 60_000).toISOString();
      const inicio = new Date(Date.parse(criadoEm) - 40 * 60_000).toISOString();
      await admin.query("insert into king_private.partidas (id, iniciada_em, terminada_em, humanos, bots, versao_regra) values ($1, $2, $3, 2, 2, 1)", [partida, inicio, fim]);
      const r = await admin.query("insert into public.xp_eventos (player_id, partida_id, motivo, posicao, xp_delta, criado_em) values ($1, $2, 'partida_concluida', 1, $3, $4) returning id", [id, partida, xp, criadoEm]);
      await sobe(id, xp, criadoEm);
      return Number(r.rows[0].id);
    },
    /** Um crédito da regra 3 com composição (o que `creditar_v3` grava): ledger + composição + progresso. */
    async creditoV3(id, { motivo, modalidade, fase = "inicial", posicao = 1, pontos = 0, total, criadoEm }) {
      const fim = new Date(Date.parse(criadoEm) - 60_000).toISOString();
      const inicio = new Date(Date.parse(criadoEm) - 40 * 60_000).toISOString();
      let lanc, partida = null, torneio = null, ifase = null, imesa = null, humanos = 1;
      if (motivo === "partida_v3") {
        partida = randomUUID(); lanc = partida; humanos = 2;
        await admin.query("insert into king_private.partidas (id, iniciada_em, terminada_em, humanos, bots, versao_regra) values ($1, $2, $3, 2, 2, 3)", [partida, inicio, fim]);
      } else if (motivo === "mesa_torneio_v3") {
        torneio = randomUUID(); ifase = ["inicial", "quartas", "semifinal", "final"].indexOf(fase); imesa = 0;
        if (modalidade.endsWith("_16")) ifase = ["inicial", "semifinal", "final"].indexOf(fase);
        lanc = `${torneio}:${ifase}:${imesa}`;
      } else {
        lanc = randomUUID();
      }
      await admin.query(`insert into king_private.lancamentos_v3 (id, motivo, modalidade, fase, partida_id, torneio_id, indice_fase, indice_mesa,
        iniciada_em, terminada_em, humanos, bots) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [lanc, motivo, modalidade, fase, partida, torneio, ifase, imesa, inicio, fim, humanos, 4 - humanos]);
      const ev = await admin.query(`insert into public.xp_eventos (player_id, partida_id, lancamento_v3, motivo, posicao, xp_delta, criado_em)
        values ($1, $2, $3, $4, $5, $6, $7) returning id`, [id, partida, lanc, motivo, posicao, total, criadoEm]);
      const evento = Number(ev.rows[0].id);
      await admin.query(`insert into public.xp_composicao_v3 (evento_id, partida_id, player_id, motivo, modalidade, fase, posicao, pontos,
        base, bonus_classificacao, bonus_desempenho, bonus_fase, reducao_diaria, total, criado_em)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,0,0,0,0,$9,$10)`, [evento, lanc, id, motivo, modalidade, fase, posicao, pontos, total, criadoEm]);
      await sobe(id, total, criadoEm);
      return evento;
    },
    async v2(periodo, limite, eu, agora) {
      return (await admin.query("select king_private.ranking_xp_v2_em($1, $2, $3, $4) as r", [periodo, limite, eu, agora])).rows[0].r;
    },
    async v1(periodo, limite, eu, agora) {
      return (await admin.query("select king_private.ranking_xp_em($1, $2, $3, $4) as r", [periodo, limite, eu, agora])).rows[0].r;
    },
    async evolucao(eu, lancamento) {
      return (await admin.query("select king_private.evolucao_do_lancamento_em($1, $2) as r", [eu, lancamento])).rows[0].r;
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
    (select count(*) from public.xp_composicao_v3)::bigint as composicoes,
    (select count(*) from public.players)::bigint as perfis`);
  return JSON.stringify(r.rows[0]);
}
const AGORA = "2026-12-11T15:00:00Z"; // sexta 11/12 em SP: semana de 07/12, mês de dezembro

const TESTES = [
  { id: "E1", nome: "EVOLUÇÃO NA TELA — subiu: posição antes do último crédito do período × agora", async fn(b) {
    const [a, c, eu] = [await b.jogador({ nome: "Ana" }), await b.jogador({ nome: "Bia" }), await b.jogador({ nome: "Eu" })];
    await b.lancar(a, 140, "2026-12-07T12:00:00Z");
    await b.lancar(a, 140, "2026-12-07T12:10:00Z");     // A 280
    await b.lancar(c, 150, "2026-12-08T12:00:00Z");     // B 150
    await b.lancar(eu, 100, "2026-12-08T13:00:00Z");    // Eu 100 → 3º
    await b.lancar(eu, 150, "2026-12-09T12:00:00Z");
    await b.lancar(eu, 150, "2026-12-09T12:00:01Z");    // ÚLTIMO crédito: antes dele, Eu 250 → 2º; agora 400 → 1º
    const r = await b.v2("semanal", 50, eu, AGORA);
    igual([r.eu.posicao, r.eu.evolucao], [1, { antes: 2, agora: 1, subiu: 1 }], "subiu 1 (2º → 1º)");
    // B: o último crédito dele foi quando ele passou de 0 → 150 (estreia na semana); agora é 3º
    const rb = await b.v2("semanal", 50, c, AGORA);
    igual(rb.eu.evolucao, { antes: null, agora: 3, subiu: null }, "estreou com o último crédito: sem base");
  } },
  { id: "E2", nome: "EVOLUÇÃO NA TELA — caiu: outros pontuaram depois do seu último crédito", async fn(b) {
    const [a, c, eu] = [await b.jogador({ nome: "Ana" }), await b.jogador({ nome: "Bia" }), await b.jogador({ nome: "Eu" })];
    await b.lancar(eu, 50, "2026-12-07T10:00:00Z");
    await b.lancar(a, 100, "2026-12-07T11:00:00Z");
    await b.lancar(eu, 100, "2026-12-07T12:00:00Z");    // último: antes Eu 50 (2º) → 150 (1º)
    await b.lancar(c, 150, "2026-12-08T10:00:00Z");
    await b.lancar(c, 50, "2026-12-08T10:05:00Z");      // B 200
    await b.lancar(a, 100, "2026-12-08T11:00:00Z");     // A 200 (chegou depois de B)
    const r = await b.v2("semanal", 50, eu, AGORA);
    igual(nomes(r), ["Bia", "Ana", "Eu"], "ordem atual");
    igual(r.eu.evolucao, { antes: 2, agora: 3, subiu: -1 }, "caiu 1 (2º → 3º)");
    igual(r.eu.faltam, 200 - 150 + 1, "distância para o de cima");
  } },
  { id: "E3", nome: "EVOLUÇÃO NA TELA — o último crédito é o DO PERÍODO consultado; sem XP no período = nula", async fn(b) {
    const [a, eu] = [await b.jogador({ nome: "Ana" }), await b.jogador({ nome: "Eu" })];
    await b.lancar(a, 120, "2026-12-08T10:00:00Z");
    await b.lancar(eu, 100, "2026-12-08T09:00:00Z");    // semana de 07/12: Eu estreia (2º)
    await b.lancar(eu, 50, "2026-12-09T09:00:00Z");     // último da semana: 100 → 150 passa A (2º → 1º)
    await b.lancar(eu, 140, "2026-12-15T09:00:00Z");    // semana de 14/12 (fora da semana consultada)
    const r = await b.v2("semanal", 50, eu, AGORA);
    igual(r.eu.evolucao, { antes: 2, agora: 1, subiu: 1 }, "semana de 07/12");
    const s = await b.v2("semanal", 50, a, "2026-12-16T12:00:00Z");
    igual([s.eu.posicao, s.eu.evolucao], [null, null], "A sem XP na semana de 14/12: sem evolução");
    const h = await b.v2("historico", 50, eu, "2026-12-16T12:00:00Z");
    igual(h.eu.evolucao, { antes: 1, agora: 1, subiu: 0 }, "histórico: já era 1º antes do último crédito");
  } },
  { id: "E4", nome: "RETRATO SEM CORTE = v1 (todas as contas, todos os períodos), com empates, lápide e XP legado", async fn(b) {
    const ids = [];
    for (let i = 0; i < 12; i++) ids.push(await b.jogador({ nome: `J${i}` }));
    const datas = ["2026-11-20T10:00:00Z", "2026-12-02T10:00:00Z", "2026-12-08T10:00:00Z", "2026-12-08T10:00:00Z", "2026-12-10T22:00:00Z"];
    for (let i = 0; i < ids.length; i++) {
      for (let k = 0; k <= i % 4; k++) await b.lancar(ids[i], 30 + ((i * 7) % 3) * 10, datas[(i + k) % datas.length]);
    }
    // XP legado sem eventos (histórico) e uma conta com lápide
    const legado = await b.jogador({ nome: "Legado" });
    await b.admin.query("insert into public.progresso (player_id, xp_total, atualizado_em) values ($1, 90, '2026-10-01T00:00:00Z')", [legado]);
    await b.admin.query("insert into king_private.contas_excluidas (player_id) values ($1)", [ids[11]]);
    ids.push(legado);
    let conferidos = 0;
    for (const periodo of ["semanal", "mensal", "historico"]) {
      const [ini, fim] = periodo === "historico" ? [null, null] : (periodo === "semanal"
        ? ["2026-12-07T03:00:00Z", "2026-12-14T03:00:00Z"] : ["2026-12-01T03:00:00Z", "2027-01-01T03:00:00Z"]);
      const maxId = Number((await b.admin.query("select max(id) as m from public.xp_eventos")).rows[0].m);
      for (const id of ids) {
        const v1 = (await b.v1(periodo, 100, id, AGORA)).eu;
        const sem = (await b.admin.query("select king_private.posicao_no_corte($1, $2, $3, $4, null, false) as p", [periodo === "historico", ini, fim, id])).rows[0].p;
        const ate = (await b.admin.query("select king_private.posicao_no_corte($1, $2, $3, $4, $5, true) as p", [periodo === "historico", ini, fim, id, maxId])).rows[0].p;
        const esperado = v1 ? v1.posicao : null;
        igual([sem, ate], [esperado, esperado], `${periodo}: conta ${ids.indexOf(id)}`);
        conferidos++;
      }
    }
    afirmar(conferidos === 39, "conferiu todas");
  } },
  { id: "E5", nome: "EVOLUÇÃO DE UM CRÉDITO (recompensa): antes/depois exatos no período DO lançamento, fixa no tempo", async fn(b) {
    const [a, c, eu, outro] = [await b.jogador({ nome: "Ana" }), await b.jogador({ nome: "Bia" }), await b.jogador({ nome: "Eu" }), await b.jogador({ nome: "Ozi" })];
    await b.lancar(a, 150, "2026-12-10T10:00:00Z");      // semana de 07/12
    await b.lancar(c, 80, "2026-12-13T10:00:00Z");
    await b.lancar(eu, 60, "2026-12-12T10:00:00Z");      // Eu 60: 3º
    // domingo 13/12 23:30 em SP = 14/12 02:30 UTC: ainda é a semana de 07/12
    const n = await b.lancar(eu, 100, "2026-12-14T02:30:00Z"); // 60 → 160: passa A e B
    const e = await b.evolucao(eu, n);
    igual(e.semanal, { antes: 3, depois: 1 }, "semanal: 3º → 1º");
    igual(e.mensal, { antes: 3, depois: 1 }, "mensal");
    igual(e.historico, { antes: 3, depois: 1 }, "histórico");
    // outros jogam DEPOIS: a evolução daquele crédito não muda
    await b.lancar(c, 150, "2026-12-14T03:30:00Z");
    await b.lancar(a, 140, "2026-12-15T03:30:00Z");
    igual(await b.evolucao(eu, n), e, "fixa no tempo");
    // o próprio lançamento de outra conta, um zero e um id inexistente: nada
    const zero = await b.lancar(eu, 0, "2026-12-15T05:00:00Z");
    const alheio = await b.lancar(outro, 30, "2026-12-15T06:00:00Z");
    igual(await b.evolucao(eu, alheio), null, "lançamento alheio");
    igual(await b.evolucao(eu, zero), null, "crédito zero");
    igual(await b.evolucao(eu, 999999), null, "inexistente");
    igual(await b.evolucao(null, n), null, "sem conta");
    // estreia: antes nulo
    const primeira = await b.lancar(outro, 10, "2026-12-16T06:00:00Z");
    const ep = await b.evolucao(outro, primeira);
    igual(ep.semanal, { antes: 3, depois: 3 }, "semana de 14/12: B 150, A 140, O 30 → 40: continua 3º");
    const novo = await b.jogador({ nome: "Novo" });
    const estreia = await b.lancar(novo, 20, "2026-12-16T07:00:00Z");
    igual((await b.evolucao(novo, estreia)).semanal, { antes: null, depois: 4 }, "estreia na semana");
    // pela API, com o JWT: só a própria conta
    const api = (await (await b.como(eu)).query("select public.evolucao_do_lancamento($1) as r", [n])).rows[0].r;
    igual(api, e, "API = interna");
    const apiAlheia = (await (await b.como(outro)).query("select public.evolucao_do_lancamento($1) as r", [n])).rows[0].r;
    igual(apiAlheia, null, "API: lançamento de outra conta");
  } },
  { id: "E6", nome: "RECORDES POR MODALIDADE: só as linhas da própria conta, no período, valores exatos", async fn(b) {
    const [eu, outro] = [await b.jogador({ nome: "Eu" }), await b.jogador({ nome: "Outro" })];
    await b.creditoV3(eu, { motivo: "partida_v3", modalidade: "tradicional_online", posicao: 2, total: 95, criadoEm: "2026-12-08T10:00:00Z" });
    await b.creditoV3(eu, { motivo: "partida_v3", modalidade: "tradicional_online", posicao: 1, total: 150, criadoEm: "2026-12-09T10:00:00Z" });
    await b.creditoV3(eu, { motivo: "mesa_torneio_v3", modalidade: "torneio_online_32", fase: "final", posicao: 1, total: 248, criadoEm: "2026-12-10T10:00:00Z" });
    await b.creditoV3(eu, { motivo: "individual_v3", modalidade: "tradicional_individual", posicao: 3, total: 50, criadoEm: "2026-12-10T11:00:00Z" });
    await b.creditoV3(eu, { motivo: "mesa_torneio_v3", modalidade: "torneio_individual_16", fase: "semifinal", posicao: 2, total: 72, criadoEm: "2026-12-10T12:00:00Z" });
    await b.creditoV3(eu, { motivo: "partida_v3", modalidade: "tradicional_online", posicao: 1, total: 160, criadoEm: "2026-11-25T10:00:00Z" }); // outro mês
    await b.creditoV3(outro, { motivo: "partida_v3", modalidade: "tradicional_online", posicao: 1, total: 170, criadoEm: "2026-12-09T10:00:00Z" });
    await b.creditoV3(outro, { motivo: "mesa_torneio_v3", modalidade: "torneio_online_16", fase: "final", posicao: 1, total: 200, criadoEm: "2026-12-09T11:00:00Z" });
    const s = await b.v2("semanal", 50, eu, AGORA);
    igual(s.eu.recordes, [
      { modalidade: "torneio_individual_16", lancamentos: 1, melhor_xp: 72, xp: 72, melhor_posicao: 2 },
      { modalidade: "torneio_online_32", lancamentos: 1, melhor_xp: 248, xp: 248, melhor_posicao: 1 },
      { modalidade: "tradicional_individual", lancamentos: 1, melhor_xp: 50, xp: 50, melhor_posicao: 3 },
      { modalidade: "tradicional_online", lancamentos: 2, melhor_xp: 150, xp: 245, melhor_posicao: 1 },
    ], "semana: só as minhas, sem a de novembro");
    const h = await b.v2("historico", 50, eu, AGORA);
    igual(h.eu.recordes.find((r) => r.modalidade === "tradicional_online"), { modalidade: "tradicional_online", lancamentos: 3, melhor_xp: 160, xp: 405, melhor_posicao: 1 }, "histórico inclui novembro");
    igual(h.eu.recordes.length, 4, "nenhuma modalidade da outra conta (torneio_online_16)");
    const semComposicao = await b.jogador({ nome: "V1" });
    await b.lancar(semComposicao, 100, "2026-12-09T10:00:00Z");
    igual((await b.v2("semanal", 50, semComposicao, AGORA)).eu.recordes, [], "regras 1/2 sem composição: sem recordes por modalidade");
  } },
  { id: "E7", nome: "SÓ RESULTADOS LEGÍTIMOS: motivos da F1 somam no ranking; o aparelho não escreve no ledger", async fn(b) {
    const [eu, outro] = [await b.jogador({ nome: "Eu" }), await b.jogador({ nome: "Outro" })];
    await b.creditoV3(eu, { motivo: "individual_v3", modalidade: "tradicional_individual", total: 50, criadoEm: "2026-12-08T10:00:00Z" });
    await b.creditoV3(eu, { motivo: "mesa_torneio_v3", modalidade: "torneio_individual_32", fase: "quartas", total: 69, criadoEm: "2026-12-08T11:00:00Z" });
    await b.creditoV3(outro, { motivo: "partida_v3", modalidade: "tradicional_online", total: 100, criadoEm: "2026-12-08T12:00:00Z" });
    for (const periodo of ["semanal", "mensal", "historico"]) {
      const r = await b.v2(periodo, 50, eu, AGORA);
      igual(r.topo.map((l) => [l.nome, l.xp]), [["Eu", 119], ["Outro", 100]], `${periodo}: individual_v3 + mesa individual somam`);
    }
    const c = await b.como(eu);
    await reprova(c.query("insert into public.xp_eventos (player_id, partida_id, motivo, posicao, xp_delta) values ($1, gen_random_uuid(), 'partida_concluida', 1, 150)", [eu]), "42501", "o aparelho escreve no ledger");
    await reprova(c.query("update public.progresso set xp_total = 999999 where player_id = $1", [eu]), "42501", "o aparelho escreve o total");
    await reprova(c.query("insert into public.xp_composicao_v3 (evento_id, partida_id, player_id, motivo, modalidade, fase, posicao, pontos, base, bonus_classificacao, bonus_desempenho, bonus_fase, reducao_diaria, total) values (1, 'x', $1, 'partida_v3', 'tradicional_online', 'inicial', 1, 0, 1, 0, 0, 0, 0, 1)", [eu]), "42501", "o aparelho escreve composição");
    // um motivo fora da lista do ledger é recusado pelo banco (não existe "XP local" no ledger)
    await reprova(b.admin.query("insert into public.xp_eventos (player_id, motivo, posicao, xp_delta) values ($1, 'xp_local', 1, 10)", [eu]), "23514", "motivo inventado");
  } },
  { id: "E8", nome: "VIRAR O PERÍODO NÃO ZERA: histórico = xp_total, recordes históricos ficam; semana nova vazia", async fn(b) {
    const eu = await b.jogador({ nome: "Eu" });
    await b.creditoV3(eu, { motivo: "partida_v3", modalidade: "tradicional_online", total: 120, criadoEm: "2026-12-08T10:00:00Z" });
    const antes = await retrato(b.admin);
    const nova = await b.v2("semanal", 50, eu, "2026-12-14T03:00:00Z");
    igual([nova.topo, nova.eu.posicao, nova.eu.evolucao, nova.eu.recordes], [[], null, null, []], "semana nova");
    const h = await b.v2("historico", 50, eu, "2027-01-05T12:00:00Z");
    igual([h.eu.posicao, h.eu.xp, h.eu.recordes.length], [1, 120, 1], "histórico intacto depois da virada do ano");
    igual(await retrato(b.admin), antes, "nada foi zerado");
  } },
  { id: "E9", nome: "PRIVACIDADE: nenhum UUID/player_id/e-mail na v2 e na evolução; chaves exatas", async fn(b) {
    const ids = [];
    for (let i = 0; i < 3; i++) {
      const id = await b.jogador({ nome: `J${i}`, avatar: "leao" });
      ids.push(id);
      await b.creditoV3(id, { motivo: "partida_v3", modalidade: "tradicional_online", total: 40 + i, criadoEm: "2026-12-08T12:00:00Z" });
    }
    const n = await b.lancar(ids[0], 30, "2026-12-09T12:00:00Z");
    const semEvento = await b.jogador({ nome: "Zero" });
    for (const periodo of ["semanal", "mensal", "historico"]) {
      for (const eu of [ids[0], semEvento]) {
        const r = await b.v2(periodo, 50, eu, AGORA);
        const texto = JSON.stringify(r);
        afirmar(!UUID_RE.test(texto), `${periodo}: UUID na saída: ${texto}`);
        for (const id of ids) afirmar(!texto.includes(id) && !texto.includes(id.replace(/-/g, "")), `${periodo}: id na saída`);
        afirmar(!/player_id|evento_id|partida_id|lancamento_v3|email|e-mail|@/i.test(texto), `${periodo}: campo privado na saída`);
        igual(Object.keys(r).sort(), ["eu", "fim", "inicio", "limite", "periodo", "topo", "total"], `${periodo}: envelope`);
        for (const l of r.topo) igual(Object.keys(l).sort(), ["avatar", "nivel", "nome", "posicao", "xp"], `${periodo}: linha`);
        igual(Object.keys(r.eu).sort(), ["avatar", "evolucao", "faltam", "nivel", "no_topo", "nome", "posicao", "recordes", "xp"], `${periodo}: bloco`);
        if (r.eu.evolucao) igual(Object.keys(r.eu.evolucao).sort(), ["agora", "antes", "subiu"], `${periodo}: evolução`);
        for (const x of r.eu.recordes) igual(Object.keys(x).sort(), ["lancamentos", "melhor_posicao", "melhor_xp", "modalidade", "xp"], `${periodo}: recorde`);
      }
    }
    const e = await b.evolucao(ids[0], n);
    afirmar(!UUID_RE.test(JSON.stringify(e)), "evolução com UUID");
    igual(Object.keys(e).sort(), ["historico", "mensal", "semanal"], "evolução: chaves");
    const api = (await (await b.como(ids[1])).query("select public.ranking_xp_v2('semanal', 50) as r")).rows[0].r;
    afirmar(!UUID_RE.test(JSON.stringify(api)), "API: UUID na saída");
  } },
  { id: "E10", nome: "AS PORTAS: só authenticated executa as públicas; internas só do dono; definer + search_path vazio + stable", async fn(b) {
    const eu = await b.jogador({ nome: "Eu" });
    await b.lancar(eu, 30, new Date(Date.now() - 60_000).toISOString());
    const c = await b.como(eu);
    const r = (await c.query("select public.ranking_xp_v2('semanal', 10) as r")).rows[0].r;
    igual([r.eu.posicao, r.eu.evolucao], [1, { antes: null, agora: 1, subiu: null }], "pela API, o bloco é de quem pergunta");
    await reprova((await b.anonimo()).query("select public.ranking_xp_v2('semanal', 10)"), "42501", "anônimo v2");
    await reprova((await b.anonimo()).query("select public.evolucao_do_lancamento(1)"), "42501", "anônimo evolução");
    await reprova((await b.servidor()).query("select public.ranking_xp_v2('semanal', 10)"), "42501", "servidor do jogo");
    await reprova(c.query("select king_private.ranking_xp_v2_em('semanal', 10, $1, now())", [eu]), "42501", "o aparelho chama a interna");
    const publicas = ["public.ranking_xp_v2(text, integer)", "public.evolucao_do_lancamento(bigint)"];
    const internas = ["king_private.ranking_xp_v2_em(text, integer, uuid, timestamptz)", "king_private.evolucao_do_lancamento_em(uuid, bigint)",
      "king_private.recordes_xp_em(uuid, timestamptz, timestamptz)", "king_private.janela_do_ranking(text, timestamptz)",
      "king_private.posicao_no_corte(boolean, timestamptz, timestamptz, uuid, bigint, boolean)"];
    for (const papel of ["authenticated", "anon", "service_role", "public", "king_server"]) {
      for (const fn of publicas) igual((await b.admin.query("select has_function_privilege($1, $2, 'execute') as p", [papel, fn])).rows[0].p, papel === "authenticated", `${papel} executa ${fn}`);
      for (const fn of internas) igual((await b.admin.query("select has_function_privilege($1, $2, 'execute') as p", [papel, fn])).rows[0].p, false, `${papel} executa ${fn}`);
    }
    const f = await b.admin.query(`select proname, prosecdef, proconfig, provolatile, pg_get_userbyid(proowner) as dono from pg_proc
      where proname in ('ranking_xp_v2', 'ranking_xp_v2_em', 'evolucao_do_lancamento', 'evolucao_do_lancamento_em', 'recordes_xp_em', 'janela_do_ranking', 'posicao_no_corte')`);
    igual(f.rows.length, 7, "sete funções");
    for (const l of f.rows) {
      afirmar(l.prosecdef === true, `${l.proname} não é security definer`);
      afirmar((l.proconfig ?? []).includes('search_path=""'), `${l.proname} search_path: ${JSON.stringify(l.proconfig)}`);
      igual(l.provolatile, "s", `${l.proname} é stable`);
      igual(l.dono, "king_progress_owner", `${l.proname}: dono`);
    }
  } },
  { id: "E11", nome: "A v1 FICA INTACTA: a v2 devolve exatamente a v1 + evolucao + recordes", async fn(b) {
    const ids = [];
    for (const [n, xp] of [["Ana", 150], ["Bia", 120], ["Caio", 100], ["Eu", 70], ["Ema", 70], ["Fabi", 10]]) {
      const id = await b.jogador({ nome: n }); ids.push(id);
      await b.lancar(id, xp, `2026-12-08T1${ids.length}:00:00Z`);
    }
    for (const periodo of ["semanal", "mensal", "historico"]) {
      for (const [limite, eu] of [[2, ids[3]], [50, ids[0]], [50, null]]) {
        const v1 = await b.v1(periodo, limite, eu, AGORA);
        const v2 = await b.v2(periodo, limite, eu, AGORA);
        if (v2.eu) { delete v2.eu.evolucao; delete v2.eu.recordes; }
        igual(v2, v1, `${periodo}/${limite}`);
      }
    }
    igual((await b.admin.query("select count(*)::int as n from pg_proc where proname in ('ranking_xp', 'ranking_xp_em')")).rows[0].n, 2, "a v1 continua");
  } },
  { id: "E12", nome: "SÓ LEITURA: consultar a v2 e a evolução não muda XP, ledger, composição nem perfis", async fn(b) {
    const [x, y] = [await b.jogador({ nome: "Xavi" }), await b.jogador({ nome: "Yara" })];
    const n = await b.creditoV3(x, { motivo: "partida_v3", modalidade: "tradicional_online", total: 120, criadoEm: "2026-12-08T12:00:00Z" });
    await b.lancar(y, 40, "2026-12-13T12:00:00Z");
    const antes = await retrato(b.admin);
    for (const agora of [AGORA, "2026-12-14T03:00:00Z", "2027-01-01T03:00:00Z"]) {
      for (const p of ["semanal", "mensal", "historico"]) await b.v2(p, 100, x, agora);
    }
    await b.evolucao(x, n);
    await (await b.como(y)).query("select public.ranking_xp_v2('semanal', 100), public.evolucao_do_lancamento(1)");
    igual(await retrato(b.admin), antes, "nada mudou");
  } },
  { id: "E13", nome: "ROLLBACK: as sete funções somem; a v1 continua; XP intacto; a migração aplica de novo", async fn(b) {
    const id = await b.jogador({ nome: "Rui" });
    await b.lancar(id, 77, "2026-12-08T12:00:00Z");
    const antes = await retrato(b.admin);
    const sup = await b.supabase();
    await sup.query(ROLLBACK_DESTA_EXECUCAO);
    const q = await b.admin.query(`select count(*)::int as n from pg_proc where proname in ('ranking_xp_v2', 'ranking_xp_v2_em', 'evolucao_do_lancamento',
      'evolucao_do_lancamento_em', 'recordes_xp_em', 'janela_do_ranking', 'posicao_no_corte')`);
    igual(q.rows[0].n, 0, "funções da v2");
    igual(nomes(await b.v1("semanal", 50, null, AGORA)), ["Rui"], "a v1 continua respondendo");
    igual(await retrato(b.admin), antes, "XP depois do rollback");
    await sup.query(MIGRACAO);
    igual((await b.v2("semanal", 50, id, AGORA)).eu.posicao, 1, "depois de aplicar de novo");
  } },
];

let ROLLBACK_DESTA_EXECUCAO = ROLLBACK;
const MUTACOES = [
  { id: "M1 o 'antes' inclui o próprio último crédito", de: "v_ultimo, false);", para: "v_ultimo, true);", alvos: ["E1", "E2"] },
  { id: "M2 último crédito de TODO o ledger, não do período", de: "       and (v_hist or (e.criado_em >= v_inicio and e.criado_em < v_fim));\n", para: ";\n", alvos: ["E3"] },
  { id: "M3 histórico do corte ignora o que veio depois", de: "and (e.id > p_corte or (e.id = p_corte and not p_inclui))), 0))::bigint as xp,", para: "and false), 0))::bigint as xp,", alvos: ["E5"] },
  { id: "M4 retrato sem lápide", de: "  elegiveis as (\n    select p.id from public.players as p\n     where not exists (select 1 from king_private.contas_excluidas as l where l.player_id = p.id)\n", para: "  elegiveis as (\n    select p.id from public.players as p\n", alvos: ["E4"] },
  { id: "M5 desempate do corte pelo mais recente", de: "row_number() over (order by s.xp desc, s.chegou_em asc nulls last, s.player_id asc)::integer as posicao\n      from pontos", para: "row_number() over (order by s.xp desc, s.chegou_em desc nulls last, s.player_id asc)::integer as posicao\n      from pontos", alvos: ["E4"] },
  { id: "M6 a evolução aceita lançamento alheio", de: " where e.id = p_lancamento and e.player_id = p_eu and e.xp_delta > 0", para: " where e.id = p_lancamento and e.xp_delta > 0", alvos: ["E5"] },
  { id: "M7 'depois' sem o próprio lançamento", de: "p_eu, p_lancamento, true)", para: "p_eu, p_lancamento, false)", alvos: ["E5"] },
  { id: "M8 janela da evolução em UTC", de: "v_local timestamp := p_instante at time zone 'America/Sao_Paulo';", para: "v_local timestamp := p_instante at time zone 'UTC';", alvos: ["E5"] },
  { id: "M9 recordes de todas as contas", de: "       where c.player_id = p_eu\n", para: "       where true\n", alvos: ["E6"] },
  { id: "M10 recordes sem período", de: "         and (p_inicio is null or (e.criado_em >= p_inicio and e.criado_em < p_fim))\n", para: "", alvos: ["E6", "E8"] },
  { id: "M11 o player_id volta para a saída", de: "'modalidade', r.modalidade, 'lancamentos'", para: "'modalidade', r.modalidade, 'quem', p_eu, 'lancamentos'", alvos: ["E9"] },
  { id: "M12 o anônimo executa a v2", de: "grant execute on function public.ranking_xp_v2(text, integer) to authenticated;", para: "grant execute on function public.ranking_xp_v2(text, integer) to authenticated, anon;", alvos: ["E10"] },
  { id: "M13 a interna fica executável (sem o revoke)", de: "revoke all on function king_private.evolucao_do_lancamento_em(uuid, bigint)\n  from public, anon, authenticated, service_role, king_server;\n", para: "", alvos: ["E10"] },
  { id: "M14 crédito zero vira 'evolução'", de: " where e.id = p_lancamento and e.player_id = p_eu and e.xp_delta > 0", para: " where e.id = p_lancamento and e.player_id = p_eu", alvos: ["E5"] },
  { id: "M15 rollback esquece uma função", rollback: true, de: "drop function king_private.posicao_no_corte(boolean, timestamptz, timestamptz, uuid, bigint, boolean);\n", para: "", alvos: ["E13"] },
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
const SO = process.env.KING_SO_TESTES ? process.env.KING_SO_TESTES.split(",") : null;
const dir = mkdtempSync(join(tmpdir(), "king-rankings-v2-sql-"));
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
  console.log(`PostgreSQL descartável · porta ${PORTA} · F1: ${F1_REAL ? `migração real (${process.env.KING_F1_MIGRACAO})` : "calço (motivos individual_v3 e mesa individual)"}`);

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

  console.log("\nRANKINGS v2 — migração e rollback originais");
  const testes = SO ? TESTES.filter((t) => SO.includes(t.id)) : TESTES;
  const reprovados = await rodar(MIGRACAO, ROLLBACK, testes);
  for (const t of testes) {
    const r = reprovados.find((x) => x.id === t.id);
    if (r) { falhou = true; console.error(`  XX  ${t.id} ${t.nome}\n        ${r.motivo}`); }
    else console.log(`  ok  ${t.id} ${t.nome}`);
  }
  console.log(`\n${testes.length - reprovados.length}/${testes.length} testes verdes${PROVAS ? `, ${MUTACOES.length} mutações` : ""}`);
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
