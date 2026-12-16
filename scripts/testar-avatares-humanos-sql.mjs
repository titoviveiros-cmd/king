// TESTES DA COLEÇÃO ROYAL DE AVATARES (20261214200000_avatares_humanos.sql) — Postgres REAL, descartável, local.
//
// O mesmo arranjo de scripts/testar-perfil-ranking-sql.mjs: Postgres 17 embutido num diretório temporário FORA do
// repositório, só em 127.0.0.1; bootstrap que emula o mínimo do Supabase; as migrações de produção de que esta
// depende (avatares, rankings, perfil do ranking) e, por cima, a dos personagens — aplicadas pelo papel NÃO
// superusuário `supa_postgres`, como o `postgres` do SQL Editor do Supabase. Contas e nomes SINTÉTICOS.
//
// O que se prova (rodada C, decisão definitiva do titular, 15/12/2026): os OITO bichos regulares são livres (nível 1),
// os três especiais mantêm 20/23/26 e os onze personagens valem o nível da tabela (nenhum é livre; 'vovo' e
// 'conselheira' fora do catálogo); conta de XP zero = exatamente os 8 bichos; cada bloqueado é conferido 1 XP antes, no
// limite e 1 XP depois; a porta ANTIGA do servidor (`avatares_do_jogador`, lida pelo 681bec6) não é redefinida e nunca
// devolve personagem; a porta NOVA (`avatares_da_conta`) devolve bichos e personagens pelo nível, só para o king_server;
// INSERT/UPDATE indevido é anulado (NULL) ou recusado; o perfil do ranking recusa (NULL) o personagem acima do nível e
// aceita o liberado; um avatar já salvo é PRESERVADO quando só o nome muda — inclusive depois do rollback (ressalva
// R2); o ranking mostra o personagem só de quem optou; nada mexe em XP; a migração é idempotente; o rollback devolve
// o corpo antigo, tira a porta nova e não apaga escolhas.
//
// Com `--provas`, cada proteção é removida por MUTAÇÃO EM MEMÓRIA do texto da migração (ou do rollback) — o
// arquivo em disco nunca é tocado — e os testes que dependem dela precisam REPROVAR.
//
//   node scripts/testar-avatares-humanos-sql.mjs [--provas]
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
const PERFIL = ler("supabase/migrations/20261207140000_perfil_do_ranking.sql");
const MIGRACAO = ler("supabase/migrations/20261214200000_avatares_humanos.sql");
const ROLLBACK = ler("supabase/rollback/20261214200000_avatares_humanos_rollback.sql");

/** Os onze bichos e os níveis de 20261202120000 (PUBLICADA): é o que o rollback precisa devolver. */
const BICHOS_PUBLICADOS = [
  ["leao", 1], ["coruja", 1], ["panda", 1], ["sapo", 1], ["raposa", 3], ["macaco", 6], ["tucano", 9], ["unicornio", 12],
  ["leao-imperial", 20], ["fenix", 23], ["dragao", 26],
];
/** Os onze bichos com a regra NOVA (rodada C): os oito regulares livres; os especiais com os MESMOS níveis de antes. */
const BICHOS = [
  ["leao", 1], ["coruja", 1], ["panda", 1], ["sapo", 1], ["raposa", 1], ["macaco", 1], ["tucano", 1], ["unicornio", 1],
  ["leao-imperial", 20], ["fenix", 23], ["dragao", 26],
];
/** Os onze personagens da coleção Royal e os níveis (espelho de `HUMANOS`/`NIVEL_DO_AVATAR` no servidor e no cliente). */
const ROYAL = [
  ["escudeira", 2], ["aprendiz", 3], ["princesa", 5], ["bobo", 6], ["principe", 8], ["duquesa", 9], ["valete", 12], ["mestre", 15],
  ["rainha", 18], ["rei", 21], ["imperador", 30], // 30 desde 16/12/2026 (decisão do titular; era 25)
];
const OITO = ["leao", "coruja", "panda", "sapo", "raposa", "macaco", "tucano", "unicornio"];
const HUMANOS = ROYAL.map(([a]) => a);
/** O catálogo inteiro, na ordem da porta nova. */
const CATALOGO = [...BICHOS, ...ROYAL];
const liberadosNo = (nivel) => CATALOGO.filter(([, n]) => n <= nivel).map(([a]) => a);
const LIVRES = BICHOS.filter(([, n]) => n === 1).map(([a]) => a);
const BLOQUEADOS = CATALOGO.filter(([, n]) => n > 1);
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
    // os privilégios padrão PERMISSIVOS do Supabase: é contra eles que as migrações revogam explicitamente
    await c.query("alter default privileges for role king_progress_owner in schema king_private grant execute on functions to anon, authenticated, service_role");
    await c.query("alter default privileges for role king_progress_owner in schema public grant execute on functions to anon, authenticated, service_role");
  } finally { await c.end(); }
  const s = await conectar(nome, "supa_postgres", SENHA_SUPABASE);
  try { await s.query(RANKINGS); await s.query(PERFIL); await s.query(migracao); } finally { await s.end(); }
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
    async servidor() { const c = await conectar(nome, "king_server", SENHA_SERVIDOR); abertos.push(c); return c; },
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
    /** XP SINTÉTICO direto no agregado (o que as portas e o gatilho leem) — para as bordas de nível. */
    async contaXp(xp) {
      const id = await b.conta();
      if (xp > 0) await admin.query("insert into public.progresso (player_id, xp_total) values ($1, $2)", [id, xp]);
      return id;
    },
    async nivel(avatar) { return (await admin.query("select king_private.nivel_do_avatar($1) as n", [avatar])).rows[0].n; },
    async fechar() {
      for (const c of abertos) await c.end().catch(() => {});
      const a = await conectar("postgres");
      await a.query(`drop database if exists ${nome} with (force)`);
      await a.end();
    },
  };
  return b;
}

async function retratoDoXp(admin) {
  const r = await admin.query(`select (select coalesce(sum(xp_total),0) from public.progresso)::bigint as total,
    (select count(*) from public.xp_eventos)::bigint as lancamentos`);
  return JSON.stringify(r.rows[0]);
}

const TESTES = [
  { id: "H1", nome: "nível de cada avatar: 8 bichos regulares LIVRES, especiais 20/23/26, os 11 personagens pela tabela (nenhum livre); fora do catálogo, nulo", async fn(b) {
    for (const [h, n] of ROYAL) igual(await b.nivel(h), n, h);
    for (const [a, n] of BICHOS) igual(await b.nivel(a), n, a);
    igual(CATALOGO.length, 22, "22 avatares");
    igual(LIVRES, OITO, "os livres são os oito bichos regulares");
    igual(BLOQUEADOS.length, 14, "14 bloqueados");
    for (const x of ["", "RAINHA", "rainha ", "Raposa", "capivara", "humano", "rei-de-ouros", "vovo", "conselheira", "__proto__", null]) igual(await b.nivel(x), null, `«${x}»`);
  } },
  { id: "H2", nome: "porta ANTIGA (681bec6) não redefinida: só bichos, NUNCA personagem; porta NOVA = bichos e personagens pelo nível, na ordem do catálogo", async fn(b) {
    const s = await b.servidor();
    const [zero, cinco, onze, topo] = [await b.conta(), await b.conta(xpDoNivel(5)), await b.conta(xpDoNivel(12) - 1), await b.conta(1_000_000)];
    const antiga = async (id) => (await s.query("select king_private.avatares_do_jogador($1::uuid) as a", [id])).rows[0].a;
    const nova = async (id) => (await s.query("select king_private.avatares_da_conta($1::uuid) as a", [id])).rows[0].a;
    igual(await antiga(zero), OITO, "antiga, XP 0: os oito regulares (ela lê nivel_do_avatar)");
    igual(await antiga(topo), BICHOS.map(([a]) => a), "antiga, no topo: os 11 bichos e nenhum personagem");
    igual(await nova(zero), OITO, "nova, XP 0: só os 8 livres (nenhum especial, nenhum personagem)");
    igual(await nova(cinco), liberadosNo(5), "nova, nível 5");
    igual(await nova(onze), liberadosNo(11), "nova, 1 XP antes do nível 12: valete ainda não");
    igual(await nova(topo), CATALOGO.map(([a]) => a), "nova, no topo: os 22");
    await reprova(s.query("select king_private.avatares_da_conta(null)"), "22023", "sem jogador");
  } },
  { id: "H3", nome: "PERFIL: personagem/especial acima do nível vira NULL; os 8 regulares são aceitos com XP 0; id desconhecido continua NULL", async fn(b) {
    const um = await b.conta(); // nível 1
    const c1 = await b.como(um);
    for (const h of HUMANOS) igual((await b.gravar(c1, um, { avatar_id: h })).avatar_id, null, `${h} no nível 1 é bloqueado`);
    for (const e of ["leao-imperial", "fenix", "dragao"]) igual((await b.gravar(c1, um, { avatar_id: e })).avatar_id, null, `${e} no nível 1 é bloqueado`);
    for (const a of OITO) igual((await b.gravar(c1, um, { avatar_id: a })).avatar_id, a, `${a} livre no nível 1`);
    const dez = await b.conta(xpDoNivel(10));
    const c10 = await b.como(dez);
    for (const [h, n] of ROYAL) igual((await b.gravar(c10, dez, { avatar_id: h })).avatar_id, n <= 10 ? h : null, `${h} (${n}) no nível 10`);
    igual((await b.gravar(c10, dez, { avatar_id: "unicornio" })).avatar_id, "unicornio", "unicórnio (livre) no nível 10");
    for (const x of ["vovo", "conselheira", "capivara", "Rainha", "Raposa", "__proto__"]) igual((await b.gravar(c10, dez, { avatar_id: x })).avatar_id, null, `«${x}» fora do catálogo`);
  } },
  { id: "H4", nome: "RANKING: quem optou aparece com o avatar liberado; quem não optou, sem avatar (privacidade intacta)", async fn(b) {
    const [a, c2, z] = [await b.conta(xpDoNivel(5)), await b.conta(30), await b.conta(10)];
    await b.gravar(await b.como(a), a, { display_name: "Ana", avatar_id: "princesa" });
    await b.gravar(await b.como(z), z, { display_name: "Zé", avatar_id: "tucano" }); // nível 1, bicho livre
    const r = await b.ranking("historico", c2);
    igual(r.topo.map((l) => [l.nome, l.avatar]), [["Ana", "princesa"], [null, null], ["Zé", "tucano"]], "topo");
    igual([r.eu.nome, r.eu.avatar], [null, null], "o próprio bloco de quem não optou");
    const r2 = await b.ranking("historico", a);
    igual([r2.eu.nome, r2.eu.avatar], ["Ana", "princesa"], "o próprio bloco de quem optou");
    afirmar(!/[0-9a-f]{8}-[0-9a-f]{4}-/i.test(JSON.stringify(r)), "nenhum UUID na saída");
  } },
  { id: "H5", nome: "portas fechadas: catálogo interno só por dentro; porta nova só do king_server; dono e search_path mantidos", async fn(b) {
    const r = await b.admin.query(`select r, has_function_privilege(r, 'king_private.nivel_do_avatar(text)', 'execute') as pode
      from unnest(array['anon', 'authenticated', 'service_role', 'king_server', 'public']) as r`);
    igual(r.rows.filter((x) => x.pode).map((x) => x.r), [], "quem executa o catálogo");
    const n = await b.admin.query(`select r, has_function_privilege(r, 'king_private.avatares_da_conta(uuid)', 'execute') as pode
      from unnest(array['anon', 'authenticated', 'service_role', 'king_server', 'public']) as r`);
    igual(n.rows.filter((x) => x.pode).map((x) => x.r), ["king_server"], "quem executa a porta nova");
    const p = await b.admin.query(`select proname, pg_get_userbyid(proowner) as dono, provolatile, prosecdef, proconfig from pg_proc
      where proname in ('nivel_do_avatar', 'avatares_da_conta', 'perfil_publico_valido') order by proname`);
    igual(p.rows.map((x) => [x.proname, x.dono, x.provolatile, x.prosecdef]),
      [["avatares_da_conta", "king_progress_owner", "s", true], ["nivel_do_avatar", "king_progress_owner", "i", false], ["perfil_publico_valido", "king_progress_owner", "v", true]], "funções");
    for (const x of p.rows) afirmar((x.proconfig ?? []).includes("search_path=\"\""), `${x.proname} search_path: ${JSON.stringify(x.proconfig)}`);
    await reprova((await b.como(randomUUID())).query("select king_private.nivel_do_avatar('rainha')"), "42501", "o aparelho leu o catálogo");
    await reprova((await b.como(randomUUID())).query("select king_private.avatares_da_conta(gen_random_uuid())"), "42501", "o aparelho chamou a porta do servidor");
  } },
  { id: "H6", nome: "PRESERVAÇÃO: avatar salvo fica quando só o nome muda; trocar por um acima do nível zera; o nome segue validado", async fn(b) {
    const id = await b.conta(xpDoNivel(7));
    const c = await b.como(id);
    igual((await b.gravar(c, id, { display_name: "Bia", avatar_id: "bobo" })).avatar_id, "bobo", "bobo (6) no nível 7");
    igual(await b.gravar(c, id, { display_name: "Beatriz" }), { display_name: "Beatriz", avatar_id: "bobo" }, "só o nome: o avatar fica");
    igual(await b.gravar(c, id, { display_name: " Bea ", avatar_id: "bobo" }), { display_name: "Bea", avatar_id: "bobo" }, "o mesmo avatar reenviado (a tela manda os dois)");
    igual((await b.gravar(c, id, { avatar_id: "rei" })).avatar_id, null, "trocar pelo Rei (21) no nível 7 vira NULL");
    await reprova(b.gravar(c, id, { display_name: "x" }), "22023", "o nome continua validado");
  } },
  { id: "H7", nome: "ROLLBACK: personagens voltam a nulo, bichos aos níveis PUBLICADOS (3/6/9/12) e a porta nova sai; escolha gravada FICA (R2); XP intacto; reaplicar volta", async fn(b) {
    const id = await b.conta(xpDoNivel(7));
    const c = await b.como(id);
    await b.gravar(c, id, { display_name: "Caio", avatar_id: "bobo" });
    const zero = await b.conta(); // perfil ANTIGO-NOVO: raposa gravada com XP 0 (só a regra nova permite)
    const cz = await b.como(zero);
    igual((await b.gravar(cz, zero, { display_name: "Rafa", avatar_id: "raposa" })).avatar_id, "raposa", "raposa com XP 0 (regra nova)");
    const antes = await retratoDoXp(b.admin);
    const sup = await b.supabase();
    await sup.query(ROLLBACK_DESTA_EXECUCAO);
    for (const h of HUMANOS) igual(await b.nivel(h), null, `${h} depois do rollback`);
    for (const [a, n] of BICHOS_PUBLICADOS) igual(await b.nivel(a), n, `${a} depois do rollback`);
    igual((await b.admin.query("select to_regprocedure('king_private.avatares_da_conta(uuid)') as f")).rows[0].f, null, "a porta nova saiu");
    const s = await b.servidor();
    igual((await s.query("select king_private.avatares_do_jogador($1::uuid) as a", [zero])).rows[0].a, ["leao", "coruja", "panda", "sapo"], "porta antiga volta a 4 no XP 0");
    igual((await b.perfil(id)).avatar_id, "bobo", "a escolha gravada ficou");
    igual((await b.perfil(zero)).avatar_id, "raposa", "a raposa gravada com XP 0 FICA no perfil (nada é apagado)");
    igual(await b.gravar(cz, zero, { display_name: "Rafael" }), { display_name: "Rafael", avatar_id: "raposa" }, "trocar só o nome não apaga a raposa");
    igual((await b.ranking("historico", zero)).eu.avatar, null, "mas o ranking a filtra na leitura (raposa é nível 3 de novo)");
    igual(await b.gravar(c, id, { display_name: "Caio Lima", avatar_id: "bobo" }), { display_name: "Caio Lima", avatar_id: "bobo" }, "trocar só o nome depois do rollback NÃO apaga o personagem (R2)");
    igual((await b.gravar(c, id, { avatar_id: "princesa" })).avatar_id, null, "escolher um personagem depois do rollback: fora do catálogo");
    await b.gravar(c, id, { avatar_id: "bobo" }); // volta a pedir o bobo: fora do catálogo agora
    igual((await b.perfil(id)).avatar_id, null, "pedido NOVO depois do rollback não passa");
    igual((await b.ranking("historico", id)).eu.avatar, null, "o ranking filtra na leitura");
    igual(await retratoDoXp(b.admin), antes, "XP depois do rollback");
    await sup.query(ROLLBACK_DESTA_EXECUCAO); // o rollback também é idempotente
    await sup.query(MIGRACAO_DESTA_EXECUCAO);
    await b.gravar(c, id, { avatar_id: "bobo" });
    igual((await b.ranking("historico", id)).eu.avatar, "bobo", "reaplicada, o personagem volta a valer");
    igual((await b.ranking("historico", zero)).eu.avatar, "raposa", "reaplicada, a raposa gravada volta a aparecer");
  } },
  { id: "H8", nome: "IDEMPOTENTE: aplicar a migração de novo não falha nem muda nada (níveis, portas, grants, escolhas)", async fn(b) {
    const id = await b.conta(xpDoNivel(15));
    await b.gravar(await b.como(id), id, { avatar_id: "mestre" });
    const sup = await b.supabase();
    await sup.query(MIGRACAO_DESTA_EXECUCAO);
    await sup.query(MIGRACAO_DESTA_EXECUCAO);
    for (const [a, n] of CATALOGO) igual(await b.nivel(a), n, a);
    igual((await b.perfil(id)).avatar_id, "mestre", "escolha intacta");
    const s = await b.servidor();
    igual((await s.query("select king_private.avatares_da_conta($1::uuid) as a", [id])).rows[0].a, liberadosNo(15), "porta nova");
  } },
  { id: "H9", nome: "XP ZERO (conta sem progresso E conta com progresso 0): EXATAMENTE os 8 bichos regulares, na porta nova, na antiga e no perfil", async fn(b) {
    const s = await b.servidor();
    const sem = await b.conta();
    const comZero = await b.conta();
    await b.admin.query("insert into public.progresso (player_id, xp_total) values ($1, 0)", [comZero]);
    for (const id of [sem, comZero]) {
      igual((await s.query("select king_private.avatares_da_conta($1::uuid) as a", [id])).rows[0].a, OITO, "porta nova, XP 0");
      igual((await s.query("select king_private.avatares_do_jogador($1::uuid) as a", [id])).rows[0].a, OITO, "porta antiga, XP 0");
      const c = await b.como(id);
      const aceitos = [];
      for (const [a] of CATALOGO) if ((await b.gravar(c, id, { avatar_id: a })).avatar_id === a) aceitos.push(a);
      igual(aceitos, OITO, "perfil, XP 0: só os oito aceitos");
    }
  } },
  { id: "H10", nome: "BORDAS: cada um dos 14 bloqueados com 1 XP ANTES do limite (recusado), EXATAMENTE no limite e 1 XP DEPOIS (aceitos) — porta nova e perfil", async fn(b) {
    const s = await b.servidor();
    const nova = async (id) => (await s.query("select king_private.avatares_da_conta($1::uuid) as a", [id])).rows[0].a;
    for (const [a, n] of BLOQUEADOS) {
      for (const [xp, pode] of [[xpDoNivel(n) - 1, false], [xpDoNivel(n), true], [xpDoNivel(n) + 1, true]]) {
        const id = await b.contaXp(xp);
        igual((await nova(id)).includes(a), pode, `${a} (nível ${n}) com ${xp} XP, porta nova`);
        igual((await b.gravar(await b.como(id), id, { avatar_id: a })).avatar_id, pode ? a : null, `${a} (nível ${n}) com ${xp} XP, perfil`);
      }
    }
  } },
  { id: "H11", nome: "INDEVIDO: INSERT com especial/Royal acima do nível grava NULL (ou é recusado); UPDATE em perfil alheio e pelo anônimo não muda nada", async fn(b) {
    // INSERT direto (o caminho do cadastro): apaga o perfil criado pelo gatilho do auth e insere de novo
    const id = await b.conta();
    await b.admin.query("delete from public.players where id = $1", [id]);
    for (const [av, esperado] of [["imperador", null], ["dragao", null], ["escudeira", null], ["raposa", "raposa"]]) {
      const r = await b.admin.query("insert into public.players (id, avatar_id) values ($1, $2) returning avatar_id", [id, av]);
      igual(r.rows[0].avatar_id, esperado, `INSERT direto com ${av} no nível 1`);
      await b.admin.query("delete from public.players where id = $1", [id]);
    }
    // INSERT pela API (authenticated, o próprio id): ou o banco recusa, ou anula
    const c = await b.como(id);
    let gravado;
    try { gravado = (await c.query("insert into public.players (id, avatar_id) values ($1, 'imperador') returning avatar_id", [id])).rows[0]?.avatar_id ?? null; }
    catch (e) { afirmar(e.code === "42501", `INSERT pela API: esperava 42501 ou NULL, veio ${e.code}`); gravado = null; }
    igual(gravado, null, "INSERT pela API com o Imperador no nível 1");
    // UPDATE de perfil alheio: a RLS não deixa ver nem mudar
    const outro = await b.conta(xpDoNivel(26));
    const alvo = await b.conta();
    const co = await b.como(outro);
    const r = await co.query("update public.players set avatar_id = 'dragao' where id = $1 returning avatar_id", [alvo]);
    igual(r.rowCount, 0, "UPDATE em perfil alheio");
    igual((await b.perfil(alvo)).avatar_id, null, "o perfil alheio não mudou");
    // anônimo: a RLS filtra (nenhuma linha) ou o banco recusa (42501) — e o perfil continua igual
    const an = await b.anonimo();
    let linhasAnon = 0;
    try { linhasAnon = (await an.query("update public.players set avatar_id = 'dragao' where id = $1", [alvo])).rowCount; }
    catch (e) { afirmar(e.code === "42501", `anônimo: esperava 42501 ou 0 linha, veio ${e.code}`); }
    igual(linhasAnon, 0, "UPDATE pelo anônimo");
    igual((await b.perfil(alvo)).avatar_id, null, "o anônimo não mudou o perfil");
    // UPDATE de quem está 1 nível abaixo do especial: anulado
    const dezenove = await b.contaXp(xpDoNivel(20) - 1);
    igual((await b.gravar(await b.como(dezenove), dezenove, { avatar_id: "leao-imperial" })).avatar_id, null, "Leão Imperial com 1 XP a menos");
  } },
  { id: "H12", nome: "IMPERADOR NO 30 (16/12/2026): 16.200 bloqueado; 17.500 Dragão sim e Imperador não; 20.000 = 21; 23.199 não; 23.200 = os 22; acima continua — porta nova, perfil e ranking", async fn(b) {
    igual(xpDoNivel(25), 16200, "curva: nível 25");
    igual(xpDoNivel(26), 17500, "curva: nível 26");
    igual(xpDoNivel(30), 23200, "curva: nível 30");
    igual(await b.nivel("imperador"), 30, "catálogo do banco");
    const s = await b.servidor();
    const nova = async (id) => (await s.query("select king_private.avatares_da_conta($1::uuid) as a", [id])).rows[0].a;
    const CASOS = [
      // [xp, imperador?, dragão?, quantos liberados]
      [16200, false, false, 20], [17500, false, true, 21], [20000, false, true, 21], [23199, false, true, 21],
      [23200, true, true, 22], [23201, true, true, 22], [30000, true, true, 22], [1_000_000, true, true, 22],
    ];
    for (const [xp, imp, dra, total] of CASOS) {
      const id = await b.contaXp(xp);
      const lib = await nova(id);
      igual(lib.length, total, `${xp} XP: quantos liberados`);
      igual(lib.includes("imperador"), imp, `${xp} XP: imperador na porta nova`);
      igual(lib.includes("dragao"), dra, `${xp} XP: dragão na porta nova`);
      const c = await b.como(id);
      igual((await b.gravar(c, id, { display_name: "Imp", avatar_id: "imperador" })).avatar_id, imp ? "imperador" : null, `${xp} XP: perfil com o Imperador`);
      const r = await b.ranking("historico", id);
      igual(r.eu.avatar, imp ? "imperador" : null, `${xp} XP: ranking do próprio`);
    }
    // a porta ANTIGA (681bec6) nunca vê o Imperador, nem no topo
    const topo = await b.contaXp(1_000_000);
    afirmar(!(await s.query("select king_private.avatares_do_jogador($1::uuid) as a", [topo])).rows[0].a.includes("imperador"), "porta antiga sem Imperador");
  } },
];

const MUTACOES = [
  { id: "M1 a escudeira vira livre", de: "when p_avatar = 'escudeira'                          then  2", para: "when p_avatar = 'escudeira'                          then  1", alvos: ["H1", "H2", "H3", "H9", "H10"] },
  { id: "M2 a raposa volta ao nível 3 (os oito deixam de ser livres)", de: "when p_avatar in ('leao', 'coruja', 'panda', 'sapo', 'raposa', 'macaco', 'tucano', 'unicornio') then 1", para: "when p_avatar in ('leao', 'coruja', 'panda', 'sapo', 'macaco', 'tucano', 'unicornio') then 1 when p_avatar = 'raposa' then 3", alvos: ["H1", "H2", "H3", "H9"] },
  { id: "M3 o imperador some do catálogo", de: "    when p_avatar = 'imperador'                          then 30\n", para: "", alvos: ["H1", "H2", "H10", "H12"] },
  { id: "M12 o imperador volta ao nível 25 (decisão antiga)", de: "    when p_avatar = 'imperador'                          then 30\n", para: "    when p_avatar = 'imperador'                          then 25\n", alvos: ["H1", "H10", "H12"] },
  { id: "M13 o imperador um nível antes (29)", de: "    when p_avatar = 'imperador'                          then 30\n", para: "    when p_avatar = 'imperador'                          then 29\n", alvos: ["H1", "H10", "H12"] },
  { id: "M14 o imperador um nível depois (31)", de: "    when p_avatar = 'imperador'                          then 30\n", para: "    when p_avatar = 'imperador'                          then 31\n", alvos: ["H1", "H10", "H12"] },
  { id: "M4 a API passa a executar o catálogo", de: "revoke all on function king_private.nivel_do_avatar(text) from public, anon, authenticated, service_role, king_server;", para: "grant execute on function king_private.nivel_do_avatar(text) to authenticated;", alvos: ["H5"] },
  { id: "M5 a porta nova aberta para a API", de: "grant execute on function king_private.avatares_da_conta(uuid) to king_server;", para: "grant execute on function king_private.avatares_da_conta(uuid) to king_server, authenticated;", alvos: ["H5"] },
  { id: "M6 o gatilho volta a revalidar todo UPDATE (R2)", de: "if new.avatar_id is not null and (tg_op = 'INSERT' or new.avatar_id is distinct from old.avatar_id) then", para: "if new.avatar_id is not null then", alvos: ["H7"] },
  { id: "M7 rollback esquece de tirar os personagens", rollback: true, de: "    when p_avatar in ('leao', 'coruja', 'panda', 'sapo') then  1\n", para: "    when p_avatar in ('leao', 'coruja', 'panda', 'sapo') then  1\n    when p_avatar in ('rainha', 'bobo') then 1\n", alvos: ["H7"] },
  { id: "M8 rollback esquece a porta nova", rollback: true, de: "drop function if exists king_private.avatares_da_conta(uuid);", para: "", alvos: ["H7"] },
  { id: "M9 a porta nova troca >= por > (o limite exato deixa de liberar)", de: "     where v_nivel >= king_private.nivel_do_avatar(a)", para: "     where v_nivel > king_private.nivel_do_avatar(a)", alvos: ["H2", "H9", "H10"] },
  { id: "M10 o gatilho deixa de anular acima do nível (só fora do catálogo)", de: "    if v_exige is null or v_exige > v_nivel then", para: "    if v_exige is null then", alvos: ["H3", "H10", "H11"] },
  { id: "M11 rollback mantém os oito livres (não devolve 3/6/9/12)", rollback: true, de: "    when p_avatar = 'raposa'                             then  3\n", para: "    when p_avatar = 'raposa'                             then  1\n", alvos: ["H7"] },
];

async function reprova(promessa, codigo, msg) {
  try { await promessa; } catch (e) {
    afirmar(!codigo || e.code === codigo, `${msg}: esperava ${codigo}, veio ${e.code} (${e.message})`);
    return;
  }
  throw new Error(`${msg}: passou e devia ter sido recusado`);
}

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
const dir = mkdtempSync(join(tmpdir(), "king-avatares-humanos-sql-"));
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

  console.log("\nAVATARES ROYAL (progressão) — migração e rollback originais");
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
