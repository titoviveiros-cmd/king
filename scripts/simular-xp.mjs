// SIMULAÇÃO DA ECONOMIA DE XP — REGRA 3 (docs/xp-definitivo/CONTRATO.md). Sem rede, sem servidor, sem banco.
//
// Joga partidas e torneios INTEIROS com o MOTOR REAL (Bot Normal nos quatro assentos, sementes derivadas
// de uma semente-mestra) e passa cada resultado pelo motor de XP (`calcularXp`). Tudo é determinístico:
// mesma semente e mesmos parâmetros → mesma saída, byte a byte.
//
// O que é MEDIDO: pontos, posições, campanhas de torneio e XP — saem das partidas jogadas.
// O que é ESTIMADO: tempo (minutos por partida/mesa), vindo de docs/PARECER-TORNEIOS-0.2.1.md e
// docs/TEMPO-DOS-TORNEIOS-0.2.2.md; não há telemetria real do tempo humano. Toda conta por hora herda isso.
//
// Limitações declaradas:
//   • todos os assentos são Bot Normal: o "jogador acompanhado" tem a habilidade média do bot;
//   • no torneio, todos os participantes são acompanhados (cada um é uma amostra de campanha); a rotação
//     "humano no assento 0" do aparelho não é reproduzida (só muda quem dá as cartas; os bots são iguais);
//   • a posição usada no XP é a OFICIAL do motor (`rankings`: empate = mesma posição); o avanço na chave
//     usa a ordem total do torneio (`classificar`), como no jogo.
//
// Uso (depois de `npm run build --workspace packages/engine`):
//   node scripts/simular-xp.mjs [--partidas 4000] [--torneios 1000] [--semente 20261207] [--reamostras 2000]
import {
  CONFIG_XP_V3,
  MODALIDADES,
  calcularXp,
  faixaDeXp,
  fasesDaModalidade,
  createMatch,
  startNextHand,
  selectTrump,
  playCard,
  chooseNormalTrump,
  chooseNormalCard,
  buildBotView,
  rankings,
  fatosDoEstado,
  jogarMesaDeBots,
  classificar,
  cruzarClassificados,
  derivar,
  USO,
  shuffle,
  createRng,
  fasesDoTorneio,
} from "../packages/engine/dist/index.js";
import * as engine from "../packages/engine/dist/index.js";

// ───────────────────────────── parâmetros ─────────────────────────────
function arg(nome, padrao) {
  const i = process.argv.indexOf(`--${nome}`);
  return i >= 0 ? Number(process.argv[i + 1]) : padrao;
}
const N_PARTIDAS = arg("partidas", 4000);
const N_TORNEIOS = arg("torneios", 1000);
const SEMENTE = arg("semente", 20261207) >>> 0;
const REAMOSTRAS = arg("reamostras", 2000);

const CONFIGS = [["V3 (contrato)", CONFIG_XP_V3]];
if (engine.CONFIG_XP_V3_RECOMENDADA) CONFIGS.push(["V3 recomendada", engine.CONFIG_XP_V3_RECOMENDADA]);

/** Curva oficial (mantida): XP acumulado para chegar ao nível L. */
const xpDoNivel = (L) => 25 * (L - 1) * (L + 2);
const NIVEIS = [3, 6, 9, 12, 20, 23, 26];

// ESTIMATIVA (documentos citados no cabeçalho): minutos por partida avulsa e por mesa de torneio.
const MIN_TRAD_INDIVIDUAL = 15;
const MIN_TRAD_ONLINE = 25; // 2 humanos
const MIN_TORNEIO = {
  torneio_individual_16: 45, // 3 mesas
  torneio_individual_32: 60, // 4 mesas
  torneio_online_16: 78, // ≈1,3 h, 3 mesas, 2 humanos
  torneio_online_32: 102, // ≈1,7 h, 4 mesas, 2 humanos
};
const minPorMesa = (mod) => MIN_TORNEIO[mod] / (mod.endsWith("_32") ? 4 : 3);

// ───────────────────────────── utilidades ─────────────────────────────
const linhas = [];
const out = (s = "") => { linhas.push(s); console.log(s); };
const quantil = (ord, q) => ord[Math.min(ord.length - 1, Math.max(0, Math.floor(q * (ord.length - 1) + 0.5)))];
const media = (a) => a.reduce((s, x) => s + x, 0) / a.length;
function resumo(a) {
  const o = a.slice().sort((x, y) => x - y);
  return { n: o.length, min: o[0], p10: quantil(o, 0.1), p50: quantil(o, 0.5), p90: quantil(o, 0.9), max: o[o.length - 1], media: media(o) };
}
const f0 = (x) => (Number.isInteger(x) ? String(x) : x.toFixed(0));
const f1 = (x) => x.toFixed(1);
const linhaResumo = (r) => `${r.n} | ${f0(r.min)} | ${f0(r.p10)} | ${f0(r.p50)} | ${f0(r.p90)} | ${f0(r.max)} | ${f1(r.media)}`;
const xpDe = (mod, posicao, pontos, fase, cfg) =>
  calcularXp({ modalidade: mod, maosConcluidas: 10, posicao, pontos, fase }, cfg).total;

// ───────────────────────────── a partida (motor real) ─────────────────────────────
/** Mesmas chamadas que `jogarMesaDeBots`, mas devolve o estado (o histórico diz quem levou o K♥). */
function jogarPartida(nomes, semente) {
  const m = createMatch(nomes.slice(), semente);
  while (!m.finished) {
    startNextHand(m);
    const h = m.hand;
    if (h.awaitingTrumpFrom !== null) selectTrump(m, h.awaitingTrumpFrom, chooseNormalTrump(buildBotView(m, h.awaitingTrumpFrom).hand));
    let guarda = 0;
    while (m.hand && m.hand.handScores === null) {
      playCard(m, m.hand.turn, chooseNormalCard(buildBotView(m, m.hand.turn)));
      if (++guarda > 52) throw new Error("mão sem fim");
    }
  }
  const soma = m.cumulative.reduce((s, x) => s + x, 0);
  if (soma !== 0) throw new Error(`checksum da partida ≠ 0 (${soma})`);
  return m;
}
const NOMES = ["A", "B", "C", "D"];

// Prova de que o laço acima é o MESMO jogo do torneio: as 20 primeiras sementes dão os mesmos pontos.
for (let i = 0; i < 20; i++) {
  const s = derivar(SEMENTE, 100, i);
  const a = jogarPartida(NOMES, s).cumulative.join(",");
  const b = jogarMesaDeBots(NOMES, s).pontos.join(",");
  if (a !== b) throw new Error(`laço local diverge de jogarMesaDeBots na semente ${s}`);
}

const t0 = Date.now();
out(`# Simulação da economia de XP — regra 3`);
out(`semente-mestra ${SEMENTE} · partidas ${N_PARTIDAS} · torneios por formato ${N_TORNEIOS} · reamostras ${REAMOSTRAS}`);
out(`configurações: ${CONFIGS.map(([n]) => n).join(" | ")}`);
out(`prova: laço local = jogarMesaDeBots nas 20 primeiras sementes (OK)`);

// ═══════════════════════ (a) partidas avulsas de 10 mãos, 4 bots ═══════════════════════
/** Cada amostra: um assento de uma partida. */
const amostras = [];
let empates = 0;
for (let i = 0; i < N_PARTIDAS; i++) {
  const m = jogarPartida(NOMES, derivar(SEMENTE, 100, i));
  const rk = rankings(m);
  if (rk.some((r) => r.tied)) empates++;
  const rei = m.history.find((h) => h.handNumber === 5).handScores; // −160 em quem levou o K♥
  for (const r of rk) amostras.push({ partida: i, posicao: r.position, pontos: r.score, rei: rei[r.seat] < 0 });
}
out();
out(`## (a) ${N_PARTIDAS} partidas de 10 mãos, 4 × Bot Normal — MEDIDO`);
out(`partidas com empate em alguma posição: ${empates} (${f1((100 * empates) / N_PARTIDAS)}%)`);
out();
out(`### pontos por posição oficial (n | mín | p10 | mediana | p90 | máx | média)`);
const pontosMedianos = {};
for (const p of [1, 2, 3, 4]) {
  const r = resumo(amostras.filter((a) => a.posicao === p).map((a) => a.pontos));
  pontosMedianos[p] = r.p50;
  out(`${p}º | ${linhaResumo(r)}`);
}
for (const [nome, cfg] of CONFIGS) {
  out();
  out(`### XP por modalidade e posição, fase inicial — ${nome} (n | mín | p10 | mediana | p90 | máx | média)`);
  for (const mod of MODALIDADES) {
    for (const p of [1, 2, 3, 4]) {
      const r = resumo(amostras.filter((a) => a.posicao === p).map((a) => xpDe(mod, p, a.pontos, "inicial", cfg)));
      out(`${mod} ${p}º | ${linhaResumo(r)}`);
    }
    out(`${mod} média por partida (qualquer posição) | ${f1(media(amostras.map((a) => xpDe(mod, a.posicao, a.pontos, "inicial", cfg))))} | faixa teórica ${JSON.stringify(faixaDeXp(mod, cfg))}`);
  }
  out();
  out(`### XP com os PONTOS MEDIANOS da posição — ${nome}`);
  out(`modalidade | fase | 1º | 2º | 3º | 4º`);
  for (const mod of MODALIDADES) {
    for (const fase of fasesDaModalidade(mod)) {
      out(`${mod} | ${fase} | ${[1, 2, 3, 4].map((p) => xpDe(mod, p, pontosMedianos[p], fase, cfg)).join(" | ")}`);
    }
  }
}

// ═══════════════════════ (b) torneios 16 e 32 com a estrutura real ═══════════════════════
const NOME_DA_FASE = { 16: ["inicial", "semifinal", "final"], 32: ["inicial", "quartas", "semifinal", "final"] };

/** Um torneio inteiro só de bots. Devolve a campanha de CADA participante. */
function simularTorneio(n, semente) {
  const fases = fasesDoTorneio(n);
  const ordem = shuffle(Array.from({ length: n }, (_, i) => i), createRng(derivar(semente, USO.sorteio)));
  let mesas = [];
  for (let i = 0; i < n; i += 4) mesas.push(ordem.slice(i, i + 4));
  const camp = Array.from({ length: n }, () => ({ mesas: [], resultado: null }));
  for (let f = 0; f < fases; f++) {
    const ordens = [];
    mesas.forEach((ids, k) => {
      const sm = derivar(semente, USO.mesa, f, k);
      const m = jogarPartida(ids.map((id) => `P${id}`), sm);
      const fatos = fatosDoEstado(m);
      const pos = [];
      for (const r of rankings(m)) pos[r.seat] = r.position;
      const cl = classificar(ids, fatos, sm);
      ids.forEach((id, assento) => camp[id].mesas.push({ fase: NOME_DA_FASE[n][f], posicao: pos[assento], pontos: fatos.pontos[assento] }));
      ordens.push(cl.ordem);
    });
    if (f === fases - 1) {
      ordens[0].forEach((id, i) => { camp[id].resultado = i === 0 ? "campeão" : `final ${i + 1}º`; });
    } else {
      for (const o of ordens) for (const id of o.slice(2)) camp[id].resultado = `eliminado ${NOME_DA_FASE[n][f]}`;
      const prox = [];
      for (let k = 0; k < ordens.length / 2; k++) prox.push(cruzarClassificados(ordens[2 * k].slice(0, 2), ordens[2 * k + 1].slice(0, 2)));
      mesas = prox;
    }
  }
  return camp;
}

const campanhas = { 16: [], 32: [] };
for (const n of [16, 32]) {
  for (let t = 0; t < N_TORNEIOS; t++) campanhas[n].push(...simularTorneio(n, derivar(SEMENTE, 200 + n, t)));
}
const xpDaCampanha = (c, mod, cfg) => c.mesas.reduce((s, x) => s + xpDe(mod, x.posicao, x.pontos, x.fase, cfg), 0);
const minDaCampanha = (c, mod) => c.mesas.length * minPorMesa(mod);
const RESULTADOS = {
  16: ["campeão", "final 2º", "final 3º", "final 4º", "eliminado semifinal", "eliminado inicial"],
  32: ["campeão", "final 2º", "final 3º", "final 4º", "eliminado semifinal", "eliminado quartas", "eliminado inicial"],
};

out();
out(`## (b) torneios — ${N_TORNEIOS} de 16 e ${N_TORNEIOS} de 32, estrutura real (avançam 2 por mesa, chave cruzada) — MEDIDO`);
for (const [nome, cfg] of CONFIGS) {
  for (const n of [32, 16]) {
    for (const tipo of ["online", "individual"]) {
      const mod = `torneio_${tipo}_${n}`;
      out();
      out(`### ${mod} — ${nome}: XP da campanha inteira (n | mín | p10 | mediana | p90 | máx | média)`);
      for (const res of RESULTADOS[n]) {
        const r = resumo(campanhas[n].filter((c) => c.resultado === res).map((c) => xpDaCampanha(c, mod, cfg)));
        out(`${res} | ${linhaResumo(r)}`);
      }
      const todos = campanhas[n].map((c) => xpDaCampanha(c, mod, cfg));
      out(`participante qualquer | ${linhaResumo(resumo(todos))}`);
    }
  }
}

// ═══════════════════════ (c) XP por hora (ESTIMADO pelo tempo documentado) ═══════════════════════
/** XP/h de cada modalidade, para um jogador qualquer (média de XP ÷ média de tempo). */
function xpPorHora(cfg) {
  const r = {};
  r.tradicional_individual = (media(amostras.map((a) => xpDe("tradicional_individual", a.posicao, a.pontos, "inicial", cfg))) * 60) / MIN_TRAD_INDIVIDUAL;
  const onl = media(amostras.map((a) => xpDe("tradicional_online", a.posicao, a.pontos, "inicial", cfg)));
  r.tradicional_online = (onl * 60) / MIN_TRAD_ONLINE;
  r["tradicional_online (7ª+ do dia, ÷4)"] = (Math.trunc(onl / 4) * 60) / MIN_TRAD_ONLINE;
  for (const n of [16, 32]) {
    for (const tipo of ["online", "individual"]) {
      const mod = `torneio_${tipo}_${n}`;
      const xs = campanhas[n].map((c) => xpDaCampanha(c, mod, cfg));
      const ms = campanhas[n].map((c) => minDaCampanha(c, mod));
      r[mod] = (media(xs) * 60) / media(ms);
      const camp = campanhas[n].filter((c) => c.resultado === "campeão").map((c) => xpDaCampanha(c, mod, cfg));
      r[`${mod} (campeão)`] = (media(camp) * 60) / MIN_TORNEIO[mod];
      const ini = campanhas[n].map((c) => xpDe(mod, c.mesas[0].posicao, c.mesas[0].pontos, "inicial", cfg));
      r[`${mod} (só a mesa inicial)`] = (media(ini) * 60) / minPorMesa(mod);
    }
  }
  return r;
}
out();
out(`## (c) XP por hora — ESTIMADO (XP medido ÷ tempo documentado: individual 15 min; online 25 min; torneio individual 16/32 = 45/60 min; torneio online 16/32 = 1,3/1,7 h; tempo por mesa = total ÷ mesas)`);
const porHora = CONFIGS.map(([, cfg]) => xpPorHora(cfg));
out(`modalidade | ${CONFIGS.map(([n]) => n).join(" | ")}`);
for (const k of Object.keys(porHora[0])) out(`${k} | ${porHora.map((r) => f0(r[k])).join(" | ")}`);

// ═══════════════════════ (d)+(e) níveis por perfil (reamostragem do medido) ═══════════════════════
/**
 * Um perfil é um gerador de "unidades" (partida, torneio ou dia de jogo) com XP e minutos. A reamostragem
 * sorteia unidades MEDIDAS (com reposição) até passar do XP do nível 26 e anota quando cada nível caiu.
 */
function perfis(cfg) {
  const sorteiaAmostra = (rng) => amostras[Math.floor(rng() * amostras.length)];
  const sorteiaCamp = (n, rng) => campanhas[n][Math.floor(rng() * campanhas[n].length)];
  const trad = (mod, min) => (rng) => { const a = sorteiaAmostra(rng); return { xp: xpDe(mod, a.posicao, a.pontos, "inicial", cfg), min, unid: 1 }; };
  const torneio = (mod, n) => (rng) => { const c = sorteiaCamp(n, rng); return { xp: xpDaCampanha(c, mod, cfg), min: minDaCampanha(c, mod), unid: 1 }; };
  return [
    { nome: "só tradicional individual", unidade: "partidas", gerar: () => trad("tradicional_individual", MIN_TRAD_INDIVIDUAL) },
    { nome: "só tradicional online, até 6/dia (sem ÷4)", unidade: "partidas", gerar: () => trad("tradicional_online", MIN_TRAD_ONLINE) },
    {
      nome: "só tradicional online, 12/dia (6 cheias + 6 ÷4)", unidade: "partidas",
      gerar: () => { let k = 0; const g = trad("tradicional_online", MIN_TRAD_ONLINE);
        return (rng) => { const u = g(rng); const r = k % 12 >= 6 ? { ...u, xp: Math.trunc(u.xp / 4) } : u; k++; return r; }; },
    },
    { nome: "só torneio online 32 (participante médio)", unidade: "torneios", gerar: () => torneio("torneio_online_32", 32) },
    { nome: "só torneio online 16 (participante médio)", unidade: "torneios", gerar: () => torneio("torneio_online_16", 16) },
    {
      nome: "misto: por dia 2 trad. individual + 4 trad. online + 1 torneio individual 16 + 1 torneio online 16", unidade: "dias",
      gerar: () => {
        const ti = trad("tradicional_individual", MIN_TRAD_INDIVIDUAL), to = trad("tradicional_online", MIN_TRAD_ONLINE);
        const i16 = torneio("torneio_individual_16", 16), o16 = torneio("torneio_online_16", 16);
        return (rng) => { const us = [ti(rng), ti(rng), to(rng), to(rng), to(rng), to(rng), i16(rng), o16(rng)];
          return { xp: us.reduce((s, u) => s + u.xp, 0), min: us.reduce((s, u) => s + u.min, 0), unid: 1 }; };
      },
    },
  ];
}
function niveisDoPerfil(perfil, semente) {
  // A MESMA semente por perfil em todas as configurações: as diferenças vêm das bases, não do sorteio.
  const rng = createRng(semente);
  const alvo = NIVEIS.map(xpDoNivel);
  const unid = NIVEIS.map(() => []), horas = NIVEIS.map(() => []);
  for (let r = 0; r < REAMOSTRAS; r++) {
    const g = perfil.gerar();
    let xp = 0, min = 0, u = 0, j = 0;
    while (j < alvo.length) {
      const x = g(rng); xp += x.xp; min += x.min; u += x.unid;
      while (j < alvo.length && xp >= alvo[j]) { unid[j].push(u); horas[j].push(min / 60); j++; }
      if (u > 100000) throw new Error("perfil não progride");
    }
  }
  return NIVEIS.map((L, j) => ({ L, u: resumo(unid[j]), h: resumo(horas[j]) }));
}
out();
out(`## (d)+(e) unidades e horas até cada nível (curva oficial 25·(L−1)·(L+2): ${NIVEIS.map((L) => `${L}=${xpDoNivel(L)}`).join(", ")})`);
out(`unidades = MEDIDO (reamostragem das partidas/campanhas jogadas); horas = ESTIMADO (tempo documentado). mediana [p10–p90]`);
CONFIGS.forEach(([nome, cfg]) => {
  perfis(cfg).forEach((p, pi) => {
    out();
    out(`### ${nome} — ${p.nome} (${p.unidade})`);
    out(`nível | ${p.unidade} | horas`);
    for (const r of niveisDoPerfil(p, derivar(SEMENTE, 300, pi))) {
      out(`${r.L} | ${f0(r.u.p50)} [${f0(r.u.p10)}–${f0(r.u.p90)}] | ${f1(r.h.p50)} [${f1(r.h.p10)}–${f1(r.h.p90)}]`);
    }
  });
});

// ═══════════════════════ (f) regra 2 × regra 3 na tradicional online ═══════════════════════
/** Regra 2 (produção): trunc(100 × fator) − 60 se levou o K♥ (com bruto > 0); a 7ª+ do dia ÷4 vale nas duas. */
const xpV2 = (a) => { const bruto = [0, 150, 130, 115, 100][a.posicao]; return bruto - (a.rei && bruto > 0 ? 60 : 0); };
out();
out(`## (f) tradicional online: regra 2 (produção) × regra 3, nas MESMAS partidas — MEDIDO`);
out(`O XP já creditado não muda (o ledger é histórico); a comparação é só do que uma partida NOVA rende.`);
out(`posição | pontos medianos | v2 média | v2 sem K♥ | v2 com K♥ | ${CONFIGS.map(([n]) => `${n} média | ${n} c/ pontos medianos`).join(" | ")}`);
for (const p of [1, 2, 3, 4]) {
  const as = amostras.filter((a) => a.posicao === p);
  const v2 = as.map(xpV2);
  const cols = CONFIGS.map(([, cfg]) => `${f1(media(as.map((a) => xpDe("tradicional_online", p, a.pontos, "inicial", cfg))))} | ${xpDe("tradicional_online", p, pontosMedianos[p], "inicial", cfg)}`);
  out(`${p}º | ${pontosMedianos[p]} | ${f1(media(v2))} | ${[0, 150, 130, 115, 100][p]} | ${[0, 150, 130, 115, 100][p] - 60} | ${cols.join(" | ")}`);
}
out(`qualquer posição | — | ${f1(media(amostras.map(xpV2)))} | — | — | ${CONFIGS.map(([, cfg]) => `${f1(media(amostras.map((a) => xpDe("tradicional_online", a.posicao, a.pontos, "inicial", cfg))))} | —`).join(" | ")}`);
out(`quem levou o K♥: ${f1((100 * amostras.filter((a) => a.rei).length) / N_PARTIDAS)}% das partidas têm 1 assento com −160 (esperado 100%)`);
{
  const rei = amostras.filter((a) => a.rei), sem = amostras.filter((a) => !a.rei);
  for (const [nome, cfg] of CONFIGS) {
    const m = (xs) => f1(media(xs.map((a) => xpDe("tradicional_online", a.posicao, a.pontos, "inicial", cfg))));
    out(`${nome}: XP médio de quem levou o K♥ ${m(rei)} × quem não levou ${m(sem)} · v2: ${f1(media(rei.map(xpV2)))} × ${f1(media(sem.map(xpV2)))}`);
  }
}

// ═══════════════════════ (g) abuso: tetos por mesa e por hora ═══════════════════════
out();
out(`## (g) abuso — tetos teóricos (motor) × medido; horas = ESTIMADO`);
out(`partida de 9 mãos: ${calcularXp({ modalidade: "torneio_online_32", maosConcluidas: 9, posicao: 1, pontos: 1300, fase: "final" }).total} XP em qualquer modalidade (trava do motor)`);
for (const [nome, cfg] of CONFIGS) {
  out();
  out(`### ${nome}`);
  out(`modalidade | teto por mesa (1º, ≥650 pts, fase inicial) | média medida por mesa inicial | razão | teto/h (conluio contínuo)`);
  for (const mod of MODALIDADES) {
    const teto = xpDe(mod, 1, 650, "inicial", cfg);
    const med = media(amostras.map((a) => xpDe(mod, a.posicao, a.pontos, "inicial", cfg)));
    const min = mod.startsWith("tradicional") ? (mod.endsWith("online") ? MIN_TRAD_ONLINE : MIN_TRAD_INDIVIDUAL) : minPorMesa(mod);
    out(`${mod} | ${teto} | ${f1(med)} | ${f1(teto / med)}× | ${f0((teto * 60) / min)}`);
  }
  out(`conluio na tradicional online, 12 partidas/dia: teto ${6 * xpDe("tradicional_online", 1, 650, "inicial", cfg) + 6 * Math.trunc(xpDe("tradicional_online", 1, 650, "inicial", cfg) / 4)} XP/dia (6 cheias + 6 ÷4)`);
  for (const n of [32, 16]) {
    for (const tipo of ["online", "individual"]) {
      const mod = `torneio_${tipo}_${n}`;
      const teto = NOME_DA_FASE[n].reduce((s, f) => s + xpDe(mod, 1, 650, f, cfg), 0);
      const camp = media(campanhas[n].filter((c) => c.resultado === "campeão").map((c) => xpDaCampanha(c, mod, cfg)));
      const qq = media(campanhas[n].map((c) => xpDaCampanha(c, mod, cfg)));
      out(`${mod}: campanha-teto (1º com ≥650 em todas as mesas) ${teto} XP · campeão medido ${f0(camp)} · participante médio ${f0(qq)} · teto/h ${f0((teto * 60) / MIN_TORNEIO[mod])} · nível 26 só com campanhas-teto: ${Math.ceil(xpDoNivel(26) / teto)} torneios ≈ ${f1((Math.ceil(xpDoNivel(26) / teto) * MIN_TORNEIO[mod]) / 60)} h`);
    }
  }
  const ini = media(campanhas[32].map((c) => xpDe("torneio_online_32", c.mesas[0].posicao, c.mesas[0].pontos, "inicial", cfg)));
  const trad = media(amostras.map((a) => xpDe("tradicional_online", a.posicao, a.pontos, "inicial", cfg)));
  out(`"entrar no torneio online 32, jogar a mesa inicial e sair": ${f1(ini)} XP por mesa × tradicional online ${f1(trad)} por partida (mesma duração estimada) = ${f1(ini / trad)}×; sem redução diária no torneio`);
}

out();
out(`tempo de CPU da simulação: ${f1((Date.now() - t0) / 1000)} s (não determinístico; o resto da saída é)`);
