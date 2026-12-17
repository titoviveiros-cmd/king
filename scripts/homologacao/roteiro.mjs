#!/usr/bin/env node
// ROTEIRO AUTOMATIZADO DA HOMOLOGAÇÃO LOCAL — servidor ↔ banco, com contas SINTÉTICAS e Postgres descartável.
//
// Prova, pelo servidor de jogo REAL (apps/server/dist) falando com o banco REAL das migrações:
//   R1 conta sintética entra por token ES256 e joga uma partida solo INTEIRA (10 mãos) pelo protocolo
//   R2 o servidor credita XP na conta (ledger xp_eventos + progresso), a view meu_progresso reflete e o nível sobe
//   R3 avatar LIVRE passa; avatar de nível ainda não atingido é RECUSADO (AVATAR_LOCKED)
//   R4 com XP sintético no nível exigido, o avatar de nível passa (sala nova); um de nível MAIOR segue recusado
//   R5 o ranking (ranking_xp_v2, como `authenticated`) reflete a ordem do XP
//   R6 reinício do servidor de jogo: XP, nível e desbloqueios preservados, e o servidor continua creditando
//   C0–C9 (rodada C) e C10–C11 (rodada E: Imperador no nível 30; ranking pelo PATCH do app)
//
//   node scripts/homologacao/roteiro.mjs [--manter]     (sem --manter, sobe e derruba o ambiente sozinho)
import { Client } from "@colyseus/sdk";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { BASE, RAIZ, caminhoDoEstado, dormir, portasDaExecucao } from "./lib.mjs";

const portas = portasDaExecucao();
const SUPA = `http://127.0.0.1:${portas.supabase}`;
const importar = (rel) => import(pathToFileURL(join(RAIZ, rel)).href);
const { PROTOCOL_VERSION } = await importar("apps/server/dist/protocol/index.js");
const { JogadorDeMesa } = await importar("apps/server/dist/torneio/apoioDeTeste.js");
const { NIVEL_DO_AVATAR } = await importar("apps/server/dist/rooms/identidade.js");

const resultados = [];
function R(id, ok, detalhe) {
  resultados.push({ id, ok, detalhe });
  console.log(`  ${ok ? "OK  " : "FALHA"} ${id} — ${detalhe}`);
}
const post = async (caminho, corpo, token) => {
  const r = await fetch(`${SUPA}${caminho}`, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(corpo ?? {}) });
  return { status: r.status, corpo: await r.json().catch(() => null) };
};
const get = async (caminho, token) => {
  const r = await fetch(`${SUPA}${caminho}`, { headers: { authorization: `Bearer ${token}`, apikey: "homologacao", accept: "application/vnd.pgrst.object+json" } });
  return { status: r.status, corpo: await r.json().catch(() => null) };
};
const sql = async (texto, params) => (await post("/homolog/sql", { sql: texto, params })).corpo;
const progresso = async (s) => (await get("/rest/v1/meu_progresso", s.access_token)).corpo;
const novaConta = async (anonimo = false) => (await post("/homolog/conta", { anonimo })).corpo;
const reiniciarServidor = () => post("/homolog/reiniciar-servidor");

// ── ambiente ───────────────────────────────────────────────────────────────────────────────
let subi = false;
const jaNoAr = await fetch(`${SUPA}/homolog/estado`, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok).catch(() => false);
if (!jaNoAr) {
  const r = spawnSync(process.execPath, [join(RAIZ, "scripts/homologacao/iniciar.mjs")], { stdio: "inherit" });
  if (r.status !== 0) { console.error("ambiente não subiu"); process.exit(2); }
  subi = true;
}
const sdk = new Client(`ws://127.0.0.1:${portas.jogo}`);

function sala(sessao, extra = {}) {
  return { protocolVersion: PROTOCOL_VERSION, nick: "Sintetica", avatar: "leao", accessToken: sessao.access_token, ...extra };
}
async function entrar(criar, opcoes, nome = "king") {
  const s = await sdk.create(nome, opcoes);
  if (s.reconnection) s.reconnection.enabled = false;
  const msgs = [];
  for (const t of ["ACTION_REJECTED", "SERVER_ERROR"]) s.onMessage(t, (m) => msgs.push({ t, m }));
  for (const t of ["AUTO_ACTION", "TURN_CLOCK", "PLAYER_JOINED", "PLAYER_LEFT", "PLAYER_CONNECTION", "READY_STATE", "SERVER_NOTICE"]) s.onMessage(t, () => {});
  const j = new JogadorDeMesa(s);
  return { s, j, msgs };
}
async function ate(cond, ms, rotulo) {
  const fim = Date.now() + ms;
  while (!(await cond())) { if (Date.now() > fim) throw new Error(`tempo esgotado: ${rotulo}`); await dormir(100); }
}
const xpDoNivel = async (n) => (await sql("select public.xp_para_nivel($1::int) as xp", [n]))[0].xp;

try {
  console.log("\nHOMOLOGAÇÃO LOCAL — roteiro servidor ↔ banco (dados sintéticos, 127.0.0.1)\n");
  const A = await novaConta(false);
  const B = await novaConta(false);
  const idA = A.user.id, idB = B.user.id;
  const p0 = await progresso(A);
  R("R0 conta sintética nasce sem XP", !p0 || Number(p0.xp_total ?? 0) === 0, `meu_progresso inicial = ${JSON.stringify(p0)}`);

  // R1/R2 — partida solo inteira
  const solo = await entrar(true, sala(A, { solo: true }));
  const t0 = Date.now();
  await ate(() => solo.j.terminou, 240_000, "fim da partida solo");
  R("R1 partida solo de 10 mãos jogada pelo protocolo até o fim", true, `${((Date.now() - t0) / 1000).toFixed(1)} s, assento ${solo.j.seat}`);
  let p1 = null;
  await ate(async () => { p1 = await progresso(A); return p1 && Number(p1.xp_total) > 0; }, 20_000, "crédito de XP");
  const eventos = await sql("select partida_id, posicao, xp_delta from public.xp_eventos where player_id = $1", [idA]);
  const xpA = Number(p1.xp_total);
  R("R2 servidor creditou XP na conta (ledger + meu_progresso)", eventos.length === 1 && xpA === Number(eventos[0].xp_delta),
    `xp_total=${xpA}, nivel=${p1.nivel ?? "?"}, eventos=${eventos.length}, posição=${eventos[0]?.posicao}, delta=${eventos[0]?.xp_delta}`);
  solo.s.leave().catch(() => {});

  // R3 — avatar livre x bloqueado (conta B, XP 0)
  const bloqueados = Object.entries(NIVEL_DO_AVATAR).filter(([, n]) => n > 1).sort((a, b) => a[1] - b[1]);
  const livres = Object.entries(NIVEL_DO_AVATAR).filter(([, n]) => n === 1).map(([a]) => a);
  const [menor, nMenor] = bloqueados[0];
  const [maior, nMaior] = bloqueados.at(-1);
  const escolher = async (sessao, avatar, ms = 4000) => {
    const sl = await entrar(false, sala(sessao, { avatar: livres[0] }));
    await ate(() => sl.j.boasVindas, 8000, "boas-vindas");
    const assento = () => sl.s.state.seats[sl.j.seat].avatar;
    sl.s.send("CLIENT_SET_AVATAR", { avatar });
    const fim = Date.now() + ms;
    while (Date.now() < fim && assento() !== avatar && !sl.msgs.some((x) => x.m?.code === "AVATAR_LOCKED")) await dormir(100);
    const r = { avatar: assento(), codigos: sl.msgs.map((x) => x.m?.code) };
    await sl.s.leave().catch(() => {});
    return r;
  };
  const humano = livres.find((a) => !["leao"].includes(a)) ?? livres[0];
  const rLivre = await escolher(B, humano);
  R("R3a avatar livre aceito na conta de XP 0", rLivre.avatar === humano, `pedido ${humano} → assento ${rLivre.avatar}`);
  const rBloq = await escolher(B, menor);
  R("R3b avatar de nível ${n} recusado com XP 0".replace("${n}", nMenor), rBloq.avatar !== menor && rBloq.codigos.includes("AVATAR_LOCKED"), `pedido ${menor} (nível ${nMenor}) → assento ${rBloq.avatar}, códigos ${JSON.stringify(rBloq.codigos)}`);

  // R4 — XP sintético no nível exigido
  const xpMenor = await xpDoNivel(nMenor);
  await post("/homolog/xp", { id: idB, xp: Number(xpMenor) });
  const pB = await progresso(B);
  R("R4a nível da conta B subiu com o XP sintético", Number(pB.nivel) === nMenor, `xp=${pB.xp_total} → nível ${pB.nivel} (alvo ${nMenor})`);
  // a porta do servidor NOVO (avatares_da_conta): a antiga (avatares_do_jogador) só conhece bichos e nunca libera um Royal
  const lib = await sql("select king_private.avatares_da_conta($1::uuid) as a", [idB]);
  R("R4b banco libera o avatar do nível", (lib[0].a ?? []).includes(menor), `avatares_da_conta(B) = ${JSON.stringify(lib[0].a)}`);
  const rOk = await escolher(B, menor);
  R("R4c servidor aceita o avatar de nível liberado (sala nova)", rOk.avatar === menor, `pedido ${menor} → assento ${rOk.avatar}`);
  if (nMaior > nMenor) {
    const rMaior = await escolher(B, maior);
    R("R4d avatar de nível MAIOR segue recusado", rMaior.avatar !== maior && rMaior.codigos.includes("AVATAR_LOCKED"), `pedido ${maior} (nível ${nMaior}) → assento ${rMaior.avatar}, códigos ${JSON.stringify(rMaior.codigos)}`);
  }

  // R5 — ranking
  const rk = await post("/rest/v1/rpc/ranking_xp_v2", { periodo: "historico", limite: 10 }, A.access_token);
  const topo = rk.corpo?.topo ?? [];
  const eu = rk.corpo?.eu;
  const ordemEsperada = [[idB, Number(xpMenor)], [idA, xpA]].sort((x, y) => y[1] - x[1]);
  R("R5 ranking histórico reflete a ordem e o XP das duas contas", rk.status === 200 && topo.length === 2
    && topo[0].xp === ordemEsperada[0][1] && topo[1].xp === ordemEsperada[1][1] && eu?.xp === xpA && eu?.posicao === (ordemEsperada[0][0] === idA ? 1 : 2),
    `status ${rk.status}; topo=${JSON.stringify(topo.map((t) => [t.posicao, t.xp, t.nivel]))}; eu(A)=posição ${eu?.posicao}, xp ${eu?.xp}`);
  const vistos = topo.map((t) => t.xp);
  writeFileSync(join(BASE, "ranking-amostra.json"), JSON.stringify({ status: rk.status, corpo: rk.corpo, ordemEsperada, vistos }, null, 2));

  // R6 — reinício do servidor
  const antes = { A: await progresso(A), B: await progresso(B) };
  await reiniciarServidor();
  const depois = { A: await progresso(A), B: await progresso(B) };
  R("R6a reinício do servidor preserva XP e nível", antes.A.xp_total === depois.A.xp_total && antes.B.xp_total === depois.B.xp_total && antes.B.nivel === depois.B.nivel,
    `A ${antes.A.xp_total}→${depois.A.xp_total}; B ${antes.B.xp_total}→${depois.B.xp_total} (nível ${depois.B.nivel})`);
  const rApos = await escolher(B, menor);
  R("R6b desbloqueio preservado e aceito após o reinício", rApos.avatar === menor, `pedido ${menor} → assento ${rApos.avatar}`);
  const solo2 = await entrar(true, sala(A, { solo: true }));
  await ate(() => solo2.j.terminou, 240_000, "2ª partida solo");
  await ate(async () => Number((await progresso(A)).xp_total) !== xpA, 20_000, "2º crédito");
  const pA2 = await progresso(A);
  const ev2 = await sql("select count(*)::int as n from public.xp_eventos where player_id = $1", [idA]);
  R("R6c servidor reiniciado continua creditando XP (2ª partida)", ev2[0].n === 2, `eventos=${ev2[0].n}, xp ${xpA}→${pA2.xp_total}, nível ${pA2.nivel}`);
  solo2.s.leave().catch(() => {});

  // ══ RODADA C (15/12/2026): os OITO bichos regulares livres; 14 bloqueados (3 especiais + 11 Royal) ══════════════
  const OITO = ["leao", "coruja", "panda", "sapo", "raposa", "macaco", "tucano", "unicornio"];
  const BLOQ = Object.entries(NIVEL_DO_AVATAR).filter(([, n]) => n > 1).sort((a, b) => a[1] - b[1]);
  R("C0 catálogo do servidor: 22 avatares, 8 livres = os 8 bichos regulares, 14 bloqueados",
    Object.keys(NIVEL_DO_AVATAR).length === 22 && JSON.stringify(livres) === JSON.stringify(OITO) && BLOQ.length === 14,
    `livres=${JSON.stringify(livres)}; bloqueados=${BLOQ.map(([a, n]) => `${a}:${n}`).join(",")}`);
  const varrer = async (sessao, lista) => { const r = {}; for (const a of lista) r[a] = (await escolher(sessao, a)).avatar === a; return r; };
  const aceitos = (r) => Object.entries(r).filter(([, ok]) => ok).map(([a]) => a);

  // C1 — conta NOVA (XP 0): os 8, pelo servidor e pelo banco
  const N = await novaConta(false);
  const doBancoN = (await sql("select king_private.avatares_da_conta($1::uuid) as a", [N.user.id]))[0].a;
  const vN = await varrer(N, OITO);
  R("C1 conta nova (XP 0): os 8 bichos aceitos pelo servidor; o banco devolve exatamente os 8", aceitos(vN).length === 8 && JSON.stringify(doBancoN) === JSON.stringify(OITO),
    `aceitos=${JSON.stringify(aceitos(vN))}; avatares_da_conta=${JSON.stringify(doBancoN)}`);
  // C2 — CONVIDADO (sessão anônima): os 8
  const G = await novaConta(true);
  const vG = await varrer(G, OITO);
  R("C2 convidado (sessão anônima, XP 0): os 8 bichos aceitos", aceitos(vG).length === 8, `aceitos=${JSON.stringify(aceitos(vG))}`);
  // C3 — os 14 bloqueados recusados (conta nova e convidado), com AVATAR_LOCKED
  const recusas = async (sessao) => { const out = []; for (const [a] of BLOQ) { const r = await escolher(sessao, a); if (r.avatar !== a && r.codigos.includes("AVATAR_LOCKED")) out.push(a); } return out; };
  const rN = await recusas(N), rG = await recusas(G);
  R("C3 os 14 bloqueados recusados com AVATAR_LOCKED (conta nova e convidado)", rN.length === 14 && rG.length === 14, `conta: ${rN.length}/14; convidado: ${rG.length}/14`);
  // C4 — RECUSA PELO SERVIDOR também na ENTRADA (cliente adulterado manda o Imperador nas opções da sala) e no torneio
  const adult = await entrar(false, sala(N, { avatar: "imperador" }));
  await ate(() => adult.j.boasVindas, 8000, "boas-vindas (adulterado)");
  await ate(() => adult.msgs.some((x) => x.m?.code === "AVATAR_LOCKED"), 5000, "recusa na entrada");
  const assentoAdult = adult.s.state.seats[adult.j.seat].avatar;
  await adult.s.leave().catch(() => {});
  let torneioRecusado = null;
  try { const t = await sdk.create("torneio", { ...sala(N, { avatar: "rainha" }), formato: "mini16" }); await t.leave().catch(() => {}); torneioRecusado = false; }
  catch (e) { torneioRecusado = e?.code ?? true; }
  R("C4 recusa pelo servidor na ENTRADA (Imperador nas opções → assento vazio + AVATAR_LOCKED) e na inscrição do torneio (Rainha)",
    assentoAdult === "" && torneioRecusado !== false, `assento=«${assentoAdult}»; torneio recusado=${JSON.stringify(torneioRecusado)}`);

  // C5 — LIMITES: cada bloqueado com 1 XP a menos (recusado) e exatamente no limite (aceito), numa conta que sobe
  const L = await novaConta(false);
  const falhasL = [];
  for (const [a, n] of BLOQ) {
    const xpN = Number(await xpDoNivel(n));
    await post("/homolog/xp", { id: L.user.id, xp: xpN - 1 });
    const antes = await escolher(L, a);
    await post("/homolog/xp", { id: L.user.id, xp: xpN });
    const no = await escolher(L, a);
    if (antes.avatar === a || !antes.codigos.includes("AVATAR_LOCKED") || no.avatar !== a) falhasL.push(`${a}:${n} antes=${antes.avatar} no=${no.avatar}`);
  }
  R("C5 limites de nível: os 14, com 1 XP a menos recusados e no XP exato aceitos", falhasL.length === 0, falhasL.length ? falhasL.join("; ") : `14/14 (de ${BLOQ[0][0]}:${BLOQ[0][1]} a ${BLOQ.at(-1)[0]}:${BLOQ.at(-1)[1]})`);

  // C6 — RANKING com e sem autorização de exibição (nome público = opt-in)
  const P = await novaConta(false), S = await novaConta(false);
  await post("/homolog/xp", { id: P.user.id, xp: Number(await xpDoNivel(12)) });
  await post("/homolog/xp", { id: S.user.id, xp: Number(await xpDoNivel(12)) - 1 });
  await post("/homolog/perfil", { id: P.user.id, nome: "Valente", avatar: "valete" });
  // S não optou: nunca gravou perfil público (o app grava nome e avatar juntos, só no opt-in) — nome e avatar nulos
  const rkC = await post("/rest/v1/rpc/ranking_xp_v2", { periodo: "historico", limite: 50 }, S.access_token);
  const lP = (rkC.corpo?.topo ?? []).find((t) => t.nome === "Valente");
  const euC = rkC.corpo?.eu;
  R("C6 ranking: com opt-in aparece nome e avatar (Valete no nível 12); sem opt-in, nome e avatar nulos",
    rkC.status === 200 && lP?.avatar === "valete" && euC?.nome == null && euC?.avatar == null,
    `optou=${JSON.stringify(lP && { nome: lP.nome, avatar: lP.avatar, nivel: lP.nivel })}; não optou(eu)=${JSON.stringify(euC && { nome: euC.nome, avatar: euC.avatar })}`);

  // C7 — PERFIL ANTIGO preservado: gravado com o banco ANTIGO (rollback), sobrevive à reaplicação; e a sala do servidor
  //      novo com o banco antigo: recuo 42883 → os 8 seguem livres, especiais pelo nível publicado, NENHUM Royal
  await post("/homolog/rollback-avatares");
  const fnNova = (await sql("select to_regprocedure('king_private.avatares_da_conta(uuid)')::text as f"))[0].f;
  const V = await novaConta(false);
  await post("/homolog/xp", { id: V.user.id, xp: Number(await xpDoNivel(20)) });
  await post("/homolog/perfil", { id: V.user.id, nome: "Veterano", avatar: "tucano" }); // válido nas duas regras (nível 20 ≥ 9)
  const Z = await novaConta(false);
  await post("/homolog/perfil", { id: Z.user.id, nome: "Novata", avatar: "raposa" }); // regra antiga: raposa é 3 → NULL
  const perfisAntigos = await sql("select id::text, display_name, avatar_id from public.players where id = any($1::uuid[]) order by display_name", [[V.user.id, Z.user.id]]);
  const salaAntiga = { oito: aceitos(await varrer(Z, OITO)).length, li: (await escolher(V, "leao-imperial")).avatar, rainha: (await escolher(V, "rainha")).avatar, escudeira: (await escolher(V, "escudeira")).avatar };
  R("C7a banco ANTIGO (rollback aplicado): porta nova some; servidor novo recua (42883) — 8 bichos livres, Leão Imperial no 20, NENHUM Royal",
    fnNova === null && salaAntiga.oito === 8 && salaAntiga.li === "leao-imperial" && salaAntiga.rainha !== "rainha" && salaAntiga.escudeira !== "escudeira",
    `avatares_da_conta=${fnNova}; ${JSON.stringify(salaAntiga)}`);
  await post("/homolog/reaplicar-avatares");
  const perfisDepois = await sql("select id::text, display_name, avatar_id from public.players where id = any($1::uuid[]) order by display_name", [[V.user.id, Z.user.id]]);
  R("C7b perfil gravado no banco ANTIGO preservado depois de reaplicar a migração (nada reescrito)",
    JSON.stringify(perfisAntigos) === JSON.stringify(perfisDepois) && perfisDepois.find((p) => p.display_name === "Veterano")?.avatar_id === "tucano",
    `antes=${JSON.stringify(perfisAntigos.map((p) => [p.display_name, p.avatar_id]))}; depois=${JSON.stringify(perfisDepois.map((p) => [p.display_name, p.avatar_id]))}`);
  const reap = { rei: (await escolher(V, "rainha")).avatar, raposaZ: (await post("/homolog/perfil", { id: Z.user.id, nome: "Novata", avatar: "raposa" }), (await sql("select avatar_id from public.players where id = $1", [Z.user.id]))[0].avatar_id) };
  R("C7c migração REAPLICADA: Royal volta a valer pelo nível (Rainha no 20) e a raposa grava com XP 0", reap.rei === "rainha" && reap.raposaZ === "raposa", JSON.stringify(reap));

  // C8 — PERSISTÊNCIA: nova sessão (recarregar = token renovado) e reinício do servidor
  const ren = await fetch(`${SUPA}/auth/v1/token?grant_type=refresh_token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ refresh_token: V.refresh_token }) }).then((r) => r.json());
  const recarregado = { access_token: ren.access_token };
  const p1c = { rainha: (await escolher(recarregado, "rainha")).avatar, macaco: (await escolher(recarregado, "macaco")).avatar };
  await reiniciarServidor();
  const p2c = { rainha: (await escolher(recarregado, "rainha")).avatar, imperador: (await escolher(recarregado, "imperador")).avatar, unicornioG: (await escolher(G, "unicornio")).avatar };
  R("C8 persistência: depois de recarregar (token renovado) e de reiniciar o servidor, Rainha (20) e os livres seguem; Imperador (30) segue recusado",
    p1c.rainha === "rainha" && p1c.macaco === "macaco" && p2c.rainha === "rainha" && p2c.imperador !== "imperador" && p2c.unicornioG === "unicornio",
    `recarregado=${JSON.stringify(p1c)}; reiniciado=${JSON.stringify(p2c)}`);

  // C9 — BANCO INDISPONÍVEL: nada indevido é liberado (Dragão e Imperador de quem tem nível 30 ficam recusados), os 8 continuam livres
  const D = await novaConta(false);
  await post("/homolog/xp", { id: D.user.id, xp: Number(await xpDoNivel(30)) });
  const comBanco = (await escolher(D, "dragao")).avatar;
  const comBancoRoyal = (await escolher(D, "imperador")).avatar;
  await post("/homolog/banco-do-jogo", { disponivel: false });
  const D2 = await novaConta(false); // conta que o servidor ainda não consultou
  await post("/homolog/xp", { id: D2.user.id, xp: Number(await xpDoNivel(30)) });
  const semBanco = await escolher(D2, "dragao", 12000);
  const semBancoRoyal = await escolher(D2, "imperador", 12000);
  const oitoSemBanco = aceitos(await varrer(D2, OITO)).length;
  await post("/homolog/banco-do-jogo", { disponivel: true });
  R("C9 banco indisponível: Dragão/Imperador de quem tem nível 30 RECUSADOS (AVATAR_LOCKED), os 8 livres seguem; com o banco, os dois passam",
    comBanco === "dragao" && comBancoRoyal === "imperador" && semBanco.avatar !== "dragao" && semBanco.codigos.includes("AVATAR_LOCKED") && semBancoRoyal.avatar !== "imperador" && oitoSemBanco === 8,
    `com banco=${comBanco}/${comBancoRoyal}; sem banco: dragao→${semBanco.avatar} ${JSON.stringify(semBanco.codigos)}, imperador→${semBancoRoyal.avatar}; oito=${oitoSemBanco}`);

  // ══ RODADA E (16/12/2026, decisão do titular): o Imperador Royal passa do nível 25 para o 30 (23.200 XP) ══════════
  const patch = async (sessao, campos) => {
    const r = await fetch(`${SUPA}/rest/v1/players?id=eq.${sessao.user.id}&select=display_name,avatar_id`, { method: "PATCH",
      headers: { "content-type": "application/json", authorization: `Bearer ${sessao.access_token}`, apikey: "homologacao", prefer: "return=representation" }, body: JSON.stringify(campos) });
    return { status: r.status, corpo: await r.json().catch(() => null) };
  };
  const ranking = async (sessao) => (await post("/rest/v1/rpc/ranking_xp_v2", { periodo: "historico", limite: 50 }, sessao.access_token)).corpo;
  // C10a — BORDAS pelo servidor e pelo banco, numa conta que sobe: 16.200, 17.500, 20.000, 23.199, 23.200 e acima
  const I = await novaConta(false);
  const bordas = [];
  for (const [xp, imp, dra, total] of [[16200, false, false, 20], [17500, false, true, 21], [20000, false, true, 21], [23199, false, true, 21], [23200, true, true, 22], [30000, true, true, 22]]) {
    await post("/homolog/xp", { id: I.user.id, xp });
    const lib = (await sql("select king_private.avatares_da_conta($1::uuid) as a", [I.user.id]))[0].a ?? [];
    const e = await escolher(I, "imperador");
    const d = await escolher(I, "dragao");
    const certo = lib.length === total && lib.includes("imperador") === imp && (e.avatar === "imperador") === imp && (imp || e.codigos.includes("AVATAR_LOCKED")) && (d.avatar === "dragao") === dra;
    bordas.push({ xp, certo, liberados: lib.length, imperador: e.avatar, codigos: e.codigos, dragao: d.avatar });
  }
  R("C10a Imperador no 30: 16.200 bloqueado; 17.500 Dragão sim/Imperador não; 20.000 = 21; 23.199 não; 23.200 = 22; 30.000 continua (servidor + banco)",
    NIVEL_DO_AVATAR.imperador === 30 && Number(await xpDoNivel(30)) === 23200 && bordas.every((x) => x.certo),
    bordas.map((x) => `${x.xp}:${x.certo ? "ok" : "ERRO"}(lib=${x.liberados},imp=${x.imperador || "∅"},dra=${x.dragao || "∅"})`).join("; "));
  // C10b — MANIPULAÇÃO PELO CLIENTE com 23.199: id direto na mensagem, nas opções de entrada, na inscrição do torneio e via REST
  const M = await novaConta(false);
  await post("/homolog/xp", { id: M.user.id, xp: 23199 });
  const msg = await escolher(M, "imperador");
  const ent = await entrar(false, sala(M, { avatar: "imperador" }));
  await ate(() => ent.j.boasVindas, 8000, "boas-vindas (entrada com Imperador)");
  await ate(() => ent.msgs.some((x) => x.m?.code === "AVATAR_LOCKED"), 5000, "recusa do Imperador na entrada");
  const assentoEnt = ent.s.state.seats[ent.j.seat].avatar;
  await ent.s.leave().catch(() => {});
  let torneioImp = null;
  try { const t = await sdk.create("torneio", { ...sala(M, { avatar: "imperador" }), formato: "mini16" }); await t.leave().catch(() => {}); torneioImp = false; }
  catch (e) { torneioImp = e?.code ?? true; }
  const rest = await patch(M, { display_name: "Quase Rei", avatar_id: "imperador" });
  const gravado = (await sql("select avatar_id from public.players where id = $1", [M.user.id]))[0].avatar_id;
  R("C10b 23.199 XP: Imperador RECUSADO pela mensagem (AVATAR_LOCKED), na entrada (assento vazio), no torneio e pelo banco via REST (grava NULL)",
    msg.avatar !== "imperador" && msg.codigos.includes("AVATAR_LOCKED") && assentoEnt === "" && torneioImp !== false && rest.status === 200 && rest.corpo?.[0]?.avatar_id === null && gravado === null,
    `mensagem→${msg.avatar} ${JSON.stringify(msg.codigos)}; entrada=«${assentoEnt}»; torneio=${JSON.stringify(torneioImp)}; REST ${rest.status} ${JSON.stringify(rest.corpo)}; no banco=${gravado}`);
  // C10c — PERSISTÊNCIA: recarregar (token renovado) e reiniciar o servidor; 23.200 segue liberado, 23.199 segue recusado
  const renI = await fetch(`${SUPA}/auth/v1/token?grant_type=refresh_token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ refresh_token: I.refresh_token }) }).then((r) => r.json());
  await post("/homolog/xp", { id: I.user.id, xp: 23200 });
  const antesR = (await escolher({ access_token: renI.access_token }, "imperador")).avatar;
  await reiniciarServidor();
  const depoisR = (await escolher({ access_token: renI.access_token }, "imperador")).avatar;
  const quaseR = await escolher(M, "imperador");
  R("C10c persistência: 23.200 com token renovado e após reiniciar o servidor segue com o Imperador; 23.199 segue recusado",
    antesR === "imperador" && depoisR === "imperador" && quaseR.avatar !== "imperador" && quaseR.codigos.includes("AVATAR_LOCKED"),
    `renovado=${antesR}; reiniciado=${depoisR}; 23.199→${quaseR.avatar} ${JSON.stringify(quaseR.codigos)}`);
  // C11 — RANKING pelo MESMO caminho do app (PATCH em players, RLS + gatilho reais): ligar mostra nome e Imperador; desligar some
  const lig = await patch(I, { display_name: "Imperial", avatar_id: "imperador" });
  const rk1 = await ranking(G);
  const linha1 = (rk1?.topo ?? []).find((t) => t.xp === 23200 && t.nome === "Imperial");
  const quase = (rk1?.topo ?? []).find((t) => t.nome === "Quase Rei");
  const desl = await patch(I, { display_name: null, avatar_id: null });
  const rk2 = await ranking(G);
  const sumiu = !(rk2?.topo ?? []).some((t) => t.nome === "Imperial" || t.avatar === "imperador");
  const eu2 = (await ranking(I))?.eu;
  const outra = await patch(M, { avatar_id: "imperador" }); // o próprio perfil, ainda sem o nível: o gatilho grava NULL
  const alheio = await fetch(`${SUPA}/rest/v1/players?id=eq.${I.user.id}&select=display_name,avatar_id`, { method: "PATCH",
    headers: { "content-type": "application/json", authorization: `Bearer ${M.access_token}`, apikey: "homologacao", prefer: "return=representation" }, body: JSON.stringify({ display_name: "Invasor", avatar_id: "leao" }) }).then(async (r) => ({ status: r.status, corpo: await r.json().catch(() => null) }));
  const perfilI = (await sql("select display_name, avatar_id from public.players where id = $1", [I.user.id]))[0];
  R("C11 ranking via PATCH do app: ligado aparece nome e Imperador (23.200); 23.199 com Imperador aparece SEM avatar; desligado some (nome e avatar nulos); perfil alheio intocável",
    lig.status === 200 && lig.corpo?.[0]?.avatar_id === "imperador" && linha1?.avatar === "imperador" && quase?.avatar == null && quase?.nome === "Quase Rei"
      && desl.status === 200 && sumiu && eu2 && eu2.nome == null && eu2.avatar == null && outra.corpo?.[0]?.avatar_id === null
      && alheio.status === 200 && Array.isArray(alheio.corpo) && alheio.corpo.length === 0 && perfilI.display_name === null && perfilI.avatar_id === null,
    `ligado=${JSON.stringify(linha1 && { nome: linha1.nome, avatar: linha1.avatar, nivel: linha1.nivel })}; quase=${JSON.stringify(quase && { nome: quase.nome, avatar: quase.avatar, nivel: quase.nivel })}; desligado: sumiu=${sumiu}, eu=${JSON.stringify(eu2 && { nome: eu2.nome, avatar: eu2.avatar, xp: eu2.xp })}; alheio=${alheio.status} ${JSON.stringify(alheio.corpo)}`);
} catch (e) {
  R("EXCEÇÃO", false, e?.stack ?? String(e));
} finally {
  const falhas = resultados.filter((r) => !r.ok).length;
  console.log(`\nRESULTADO: ${resultados.length - falhas}/${resultados.length} passaram, ${falhas} falharam.`);
  writeFileSync(join(BASE, "roteiro-resultado.json"), JSON.stringify(resultados, null, 2));
  if (subi && !process.argv.includes("--manter")) spawnSync(process.execPath, [join(RAIZ, "scripts/homologacao/parar.mjs")], { stdio: "inherit" });
  process.exit(falhas ? 1 : 0);
}
