// BENCHMARK 16 × 32 DO MINI-TORNEIO ONLINE — OPT-IN (`KING_BENCH=1`), FORA da suíte e da CI.
//
// Por quê: decidir, com MEDIÇÃO e não com palpite, se a Copa (32) pesa demais. Mesmas condições
// para os quatro cenários, sementes fixas, um cenário por vez (nada em paralelo), servidor local de
// teste, prazos acelerados (bot responde em 1 ms). Nenhuma carga em produção.
//
//   nível 1 — MOTOR: a chave inteira resolvida pelo coordenador + `jogarMesaDeBots` (sem rede);
//   nível 2 — SALA REAL: Colyseus + KingRoom por mesa, humanos sintéticos por WebSocket que jogam a
//             primeira carta legal (A/B: 2 humanos; C/D: TODOS os assentos humanos).
//
// O que se mede, por cenário: tempo total, CPU do PROCESSO de teste (servidor e clientes estão no
// mesmo processo — não há processo filho), pico de RSS, atraso do laço de eventos (máx e p99),
// mesas, partidas (tentativas de mesa) e o custo relativo 32/16. A saída vai para o console e, com
// `KING_BENCH_SAIDA=<arquivo>`, para um JSON.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { writeFileSync } from "node:fs";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { boot, type ColyseusTestServer } from "@colyseus/testing";
import { matchMaker } from "colyseus";
import { jogarMesaDeBots } from "@king/engine";
import { configurarVerificador, restaurarVerificador } from "../auth/identidade.js";
import { configurarTempos, restaurarTempos } from "../match/tempos.js";
import { configurarProgresso, restaurarProgresso } from "../progresso/servico.js";
import { servidor } from "../app.js";
import { configurarCapacidade, configurarSementeDoProximoTorneio, restaurarCapacidade, type TorneioRoom } from "./TorneioRoom.js";
import {
  abrirMesa, confirmar, criarTorneio, inscrever, mesaPorId, mesasParaAbrir, registrarResultado,
} from "../torneio/coordenador.js";
import { iniciar } from "../testes/torneioReproduzivel.js";
import { Participante, ate, criarEmissor, type ClienteSdk, type Emissor } from "../torneio/apoioDeTeste.js";

const LIGADO = process.env.KING_BENCH === "1";
const SEMENTES = [101, 202, 303];
const resultados: Record<string, unknown>[] = [];

interface Medida {
  cenario: string; formato: string; humanos: number; segundos: number; cpuSegundos: number;
  rssPicoMiB: number; rssAntesMiB: number; atrasoMaxMs: number; atrasoP99Ms: number; mesas: number; partidas: number;
}

async function medir(nome: string, formato: "mini16" | "copa32", humanos: number, corpo: () => Promise<{ mesas: number; partidas: number }>): Promise<Medida> {
  global.gc?.();
  const rssAntes = process.memoryUsage().rss;
  let pico = rssAntes;
  const amostra = setInterval(() => { pico = Math.max(pico, process.memoryUsage().rss); }, 100);
  const laco = monitorEventLoopDelay({ resolution: 10 });
  laco.enable();
  const cpu0 = process.cpuUsage();
  const t0 = performance.now();
  let r: { mesas: number; partidas: number };
  try {
    r = await corpo();
  } finally {
    clearInterval(amostra);
    laco.disable();
  }
  const cpu = process.cpuUsage(cpu0);
  const m: Medida = {
    cenario: nome, formato, humanos,
    segundos: +((performance.now() - t0) / 1000).toFixed(2),
    cpuSegundos: +((cpu.user + cpu.system) / 1e6).toFixed(2),
    rssAntesMiB: Math.round(rssAntes / 2 ** 20), rssPicoMiB: Math.round(pico / 2 ** 20),
    atrasoMaxMs: Math.round(laco.max / 1e6), atrasoP99Ms: Math.round(laco.percentile(99) / 1e6),
    mesas: r.mesas, partidas: r.partidas,
  };
  resultados.push(m as unknown as Record<string, unknown>);
  console.log(`[bench] ${JSON.stringify(m)}`);
  if (process.env.KING_BENCH_SAIDA) writeFileSync(process.env.KING_BENCH_SAIDA, JSON.stringify(resultados, null, 2)); // a cada cenário: um corte no meio não perde o que já foi medido
  return m;
}

describe.skipIf(!LIGADO)("benchmark 16 × 32 (opt-in: KING_BENCH=1)", () => {
  let emissor: Emissor;
  let colyseus: ColyseusTestServer;
  let contas = 0;

  beforeAll(async () => {
    emissor = await criarEmissor();
    configurarVerificador(emissor.verificador);
    configurarTempos({
      pisoDoPlacar: 1, pisoDoPlacarDoRei: 1, aberturaDaUltimaMao: 0, primeiraJogadaExtra: 0,
      // Prazos ACELERADOS e iguais nos 4 cenários: humano sintético que não jogar em 300 ms é assistido
      // pelo servidor (como em produção, só que rápido). Com prazo de 1 h, uma jogada não enviada congela a mesa.
      turno: 300, trunfo: 300, autoReadyConectado: 300, autoReadyDesconectado: 20,
      cortesiaDoBot: 1, chegadaNaMesaDoTorneio: 2_000, descarteDaMesaDoTorneio: 100,
    });
    configurarProgresso({ estado: "closed", partidaEncerrada: () => {} });
    configurarCapacidade({ criacoesPorConta: 1_000 });
    colyseus = await boot(servidor);
  });
  afterAll(async () => {
    restaurarVerificador();
    restaurarTempos();
    restaurarProgresso();
    restaurarCapacidade();
    await colyseus.shutdown();
    await emissor.fechar();
    if (process.env.KING_BENCH_SAIDA) writeFileSync(process.env.KING_BENCH_SAIDA, JSON.stringify(resultados, null, 2));
  });

  it("nível 1 — MOTOR: chave inteira de 16 e de 32 (3 sementes cada)", async () => {
    for (const formato of ["mini16", "copa32"] as const) {
      await medir(`motor-${formato}`, formato, 2, async () => {
        let mesas = 0;
        for (const semente of SEMENTES) {
          const t = criarTorneio({ id: "00000000-0000-4000-8000-000000000001", codigo: "123456", formato, agora: 0, semente });
          for (const u of ["u0", "u1"]) { inscrever(t, { playerId: u, nick: u }); confirmar(t, u, true); }
          iniciar(t, "u0", 0);
          while (t.status === "andamento") {
            for (const m of mesasParaAbrir(t)) {
              abrirMesa(t, m.id, `k${m.id}`);
              const mesa = mesaPorId(t, m.id)!;
              const fatos = jogarMesaDeBots(mesa.assentos.map((id) => t.participantes[id].nome), mesa.semente);
              registrarResultado(t, { mesaId: m.id, chave: `k${m.id}`, partidaId: `p${m.id}`, fatos, agora: 1 });
              mesas++;
            }
          }
          expect(t.status).toBe("encerrado");
        }
        return { mesas, partidas: mesas };
      });
    }
  }, 120_000);

  /** Quem limpar DEPOIS da medição (a limpeza não entra no tempo medido). */
  let limpezaPendente: Participante[] = [];
  async function limpar(): Promise<void> {
    // Com PRAZO: `leave()` de uma sala de mesa já descartada nunca resolve — era o que travava o
    // harness até o timeout de 600 s, com o torneio já encerrado em ~22 s.
    const ate5s = (p: Promise<unknown>) => Promise.race([p.catch(() => 0), new Promise((r) => setTimeout(r, 5_000))]);
    await ate5s(Promise.all(limpezaPendente.map((h) => h.sala?.leave(true) ?? Promise.resolve(0))));
    await ate5s(Promise.all(matchMaker.disconnectAll()));
    limpezaPendente = [];
  }

  async function torneioReal(formato: "mini16" | "copa32", humanos: number, semente: number): Promise<{ mesas: number; partidas: number }> {
    const hs: Participante[] = [];
    for (let i = 0; i < humanos; i++) {
      const sub = `00000000-0000-4000-e000-${String(++contas).padStart(12, "0")}`;
      hs.push(new Participante(colyseus.sdk as unknown as ClienteSdk, sub, await emissor.token(sub), `B${contas}`));
    }
    const passo = (x: string) => console.log(`[bench:passo] ${formato}/${humanos}h ${x} ${new Date().toISOString()}`);
    passo("contas prontas");
    configurarSementeDoProximoTorneio(semente);
    const codigo = await hs[0].criar(formato);
    passo(`criado ${codigo}`);
    for (const h of hs.slice(1)) await h.entrar(codigo);
    passo("todos entraram");
    await ate(() => hs[0].estado.participantes.length === humanos, 20_000, "inscritos");
    for (const h of hs) h.sala!.send("TORNEIO_CONFIRMAR", { confirmado: true });
    await ate(() => hs[0].estado.participantes.filter((p) => p.confirmado).length === humanos, 20_000, "confirmações");
    hs[0].sala!.send("TORNEIO_INICIAR", {});
    passo("iniciado");
    await ate(() => hs[0].estado.status === "encerrado", 540_000, "campeão");
    passo("campeão");
    const t = (matchMaker.getLocalRoomById(codigo) as unknown as TorneioRoom).torneioParaTeste();
    const r = { mesas: t.mesas.length, partidas: t.mesas.reduce((n, m) => n + m.tentativas, 0) };
    limpezaPendente = hs;
    return r;
  }

  for (const [nome, formato, humanos] of [
    ["A-16-2h", "mini16", 2], ["B-32-2h", "copa32", 2], ["C-16-16h", "mini16", 16], ["D-32-32h", "copa32", 32],
  ] as const) {
    it(`nível 2 — SALA REAL: ${nome}`, async () => {
      try {
        await medir(nome, formato, humanos, () => torneioReal(formato, humanos, SEMENTES[0]));
      } finally {
        await limpar();
      }
    }, 600_000);
  }
});
