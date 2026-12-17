// MEDIÇÃO DO TEMPO ARTIFICIAL DE UMA PARTIDA (27/11/2026) — sem rede, sem navegador, sem dados externos.
//
// Joga N partidas completas de 10 mãos com o MOTOR REAL (Bot Normal nos 4 lugares, sementes fixas) e
// CONTA, por partida: mãos, vazas e jogadas. Multiplica as contagens pelas constantes REAIS de
// `apps/web/src/game/timings.ts` (mesa individual) e `apps/server/src/match/tempos.ts` (online) para
// obter o tempo que a MESA gasta esperando por si mesma (bot "pensando", leitura da vaza, fim de mão,
// distribuição). O tempo de decisão humano NÃO entra: ele não é medido aqui (não há telemetria real).
//
// Limitações declaradas: a leitura prolongada de castigo (2,7 s) e da vaza do King (5,7 s) não é
// classificada por vaza — usa-se a leitura comum (1,15 s) em todas, então o total é um LIMITE INFERIOR.
// O "depois" das propostas é a mesma conta com as constantes propostas, nas MESMAS partidas.
//
// Uso: node scripts/medir-tempo-artificial.mjs [partidas=200]
import { createMatch, startNextHand, selectTrump, playCard, chooseNormalTrump, chooseNormalCard, buildBotView } from "../packages/engine/dist/index.js";

const N = Number(process.argv[2] ?? 200);
const ATUAL = {
  individual: { botPasso: 520, leituraDaVaza: 1150, fimDeMao: 1800, distribuicao: 1020 },
  online: { cortesiaDoBot: 900, leituraDaVaza: 1150, pisoDoPlacar: 8000 },
};
// 28/11/2026: aplicadas SÓ nos torneios (botPassoNoTorneio = 350; cortesiaDoBotNoTorneio = 600).
const PROPOSTA = {
  individual: { botPasso: 350, leituraDaVaza: 1150, fimDeMao: 1800, distribuicao: 1020 },
  online: { cortesiaDoBot: 600, leituraDaVaza: 1150, pisoDoPlacar: 8000 },
};

function contarPartida(semente) {
  const m = createMatch(["A", "B", "C", "D"], semente);
  let maos = 0, vazas = 0, jogadas = 0;
  while (!m.finished) {
    startNextHand(m);
    maos++;
    const h = m.hand;
    if (h.awaitingTrumpFrom !== null) selectTrump(m, h.awaitingTrumpFrom, chooseNormalTrump(buildBotView(m, h.awaitingTrumpFrom).hand));
    let n = 0;
    while (m.hand && m.hand.handScores === null) {
      const seat = m.hand.turn;
      playCard(m, seat, chooseNormalCard(buildBotView(m, seat)));
      if (++n > 52) throw new Error("mão sem fim");
    }
    jogadas += n;
    vazas += Math.ceil(n / 4);
  }
  return { maos, vazas, jogadas };
}

const partidas = Array.from({ length: N }, (_, i) => contarPartida(1000 + i));
const media = (f) => partidas.reduce((a, p) => a + f(p), 0) / N;
const maos = media((p) => p.maos), vazas = media((p) => p.vazas), jogadas = media((p) => p.jogadas);

/** Individual (1 humano + 3 bots): 3/4 das jogadas são de bot. */
const individual = (c) => (jogadas * 0.75 * c.botPasso + vazas * c.leituraDaVaza + maos * (c.fimDeMao + c.distribuicao)) / 1000;
/** Online com 2 humanos e 2 bots na mesa: metade das jogadas é de bot (cortesia); piso do placar entre mãos. */
const online2 = (c) => (jogadas * 0.5 * c.cortesiaDoBot + vazas * c.leituraDaVaza + maos * c.pisoDoPlacar) / 1000;

const r = (x) => Math.round(x * 10) / 10;
const saida = {
  partidas: N,
  sementes: `1000..${1000 + N - 1}`,
  porPartida: { maos: r(maos), vazas: r(vazas), jogadas: r(jogadas) },
  tempoArtificialPorPartidaSegundos: {
    individual: { tradicional: r(individual(ATUAL.individual)), torneio: r(individual(PROPOSTA.individual)) },
    online2humanos: { tradicional: r(online2(ATUAL.online)), torneio: r(online2(PROPOSTA.online)) },
  },
  observacao: "limite inferior (castigo e vaza do King com leitura comum); tempo humano fora da conta",
};
console.log(JSON.stringify(saida, null, 2));
