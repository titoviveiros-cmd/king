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
  const lib = await sql("select king_private.avatares_do_jogador($1::uuid) as a", [idB]);
  R("R4b banco libera o avatar do nível", (lib[0].a ?? []).includes(menor), `avatares_do_jogador(B) = ${JSON.stringify(lib[0].a)}`);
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
} catch (e) {
  R("EXCEÇÃO", false, e?.stack ?? String(e));
} finally {
  const falhas = resultados.filter((r) => !r.ok).length;
  console.log(`\nRESULTADO: ${resultados.length - falhas}/${resultados.length} passaram, ${falhas} falharam.`);
  writeFileSync(join(BASE, "roteiro-resultado.json"), JSON.stringify(resultados, null, 2));
  if (subi && !process.argv.includes("--manter")) spawnSync(process.execPath, [join(RAIZ, "scripts/homologacao/parar.mjs")], { stdio: "inherit" });
  process.exit(falhas ? 1 : 0);
}
