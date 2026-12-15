// Entrada do servidor de jogo LOCAL da homologação: o MESMO apps/server/dist/index.js de produção, só que
// iniciado depois de acelerar os prazos de apresentação/bot (mesma costura `configurarTempos` dos testes do
// servidor). Sem HML_TEMPOS_RAPIDOS=1 os prazos são os reais. Nada de regra, pontuação ou XP muda aqui.
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const raiz = resolve(import.meta.dirname, "../..");
if (process.env.HML_TEMPOS_RAPIDOS === "1") {
  const { configurarTempos } = await import(pathToFileURL(resolve(raiz, "apps/server/dist/match/tempos.js")).href);
  configurarTempos({
    pisoDoPlacar: 1, pisoDoPlacarDoRei: 1, aberturaDaUltimaMao: 0, primeiraJogadaExtra: 0, passoDaApresentacao: 1,
    leituraDaVaza: 1, leituraDaVazaCastigo: 1, leituraDaVazaKing: 1, fimDeMao: 1, cortesiaDoBot: 1,
    cortesiaDoBotNoTorneio: 1, turno: 3_600_000, trunfo: 3_600_000, autoReadyConectado: 3_600_000, autoReadyDesconectado: 20,
  });
  console.log("[homologação] prazos de apresentação acelerados (HML_TEMPOS_RAPIDOS=1)");
}
await import(pathToFileURL(resolve(raiz, "apps/server/dist/index.js")).href);
