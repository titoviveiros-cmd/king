// CARGA PROPORCIONAL DO TORNEIO ONLINE — sem Production, num servidor local de teste.
//
// O que se mede (e se imprime, para o relatório): vários torneios simultâneos de 16 e de 32, com
// muitos humanos sintéticos jogando por WebSocket ao mesmo tempo, com os prazos ACELERADOS (o bot
// responde em 1 ms em vez de 900 ms). É um teste de DENSIDADE — muito mais jogadas por segundo do
// que torneios reais produzem — e não uma estimativa de quantos jogadores a VPS aguenta: a VPS tem
// outro processador, outra rede e outra memória. O número útil daqui é o CUSTO por mesa e por
// torneio neste processo, e a prova de que nada se mistura entre torneios concorrentes.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { boot, type ColyseusTestServer } from "@colyseus/testing";
import { matchMaker } from "colyseus";
import { jogarMesaDeBots } from "@king/engine";
import { configurarVerificador, restaurarVerificador } from "../auth/identidade.js";
import { configurarTempos, restaurarTempos } from "../match/tempos.js";
import { configurarProgresso, restaurarProgresso } from "../progresso/servico.js";
import { servidor } from "../app.js";
import { configurarCapacidade, restaurarCapacidade, type TorneioRoom } from "./TorneioRoom.js";
import { Participante, ate, criarEmissor, type ClienteSdk, type Emissor } from "../torneio/apoioDeTeste.js";

let emissor: Emissor;
let colyseus: ColyseusTestServer;
const creditos: unknown[] = [];

beforeAll(async () => {
  emissor = await criarEmissor();
  configurarVerificador(emissor.verificador);
  configurarTempos({
    pisoDoPlacar: 1, pisoDoPlacarDoRei: 1, aberturaDaUltimaMao: 0, primeiraJogadaExtra: 0,
    turno: 3_600_000, trunfo: 3_600_000, autoReadyConectado: 3_600_000, autoReadyDesconectado: 20,
    cortesiaDoBot: 1, chegadaNaMesaDoTorneio: 5_000, descarteDaMesaDoTorneio: 100,
  });
  configurarProgresso({ estado: "closed", partidaEncerrada: (p) => { creditos.push(p); } });
  configurarCapacidade({ criacoesPorConta: 100 });
  colyseus = await boot(servidor);
});
afterAll(async () => {
  restaurarVerificador();
  restaurarTempos();
  restaurarProgresso();
  restaurarCapacidade();
  await colyseus.shutdown();
  await emissor.fechar();
});

let contas = 0;
async function humano(nick: string): Promise<Participante> {
  const sub = `00000000-0000-4000-9000-${String(++contas).padStart(12, "0")}`;
  return new Participante(colyseus.sdk as unknown as ClienteSdk, sub, await emissor.token(sub), nick);
}

async function torneioCom(formato: "mini16" | "copa32", n: number, tag: string): Promise<{ hs: Participante[]; codigo: string }> {
  const hs: Participante[] = [];
  for (let i = 0; i < n; i++) hs.push(await humano(`${tag}${i}`));
  const codigo = await hs[0].criar(formato);
  await Promise.all(hs.slice(1).map((h) => h.entrar(codigo)));
  await ate(() => hs[0].estado.participantes.length === n, 10_000, `inscritos ${tag}`);
  for (const h of hs) h.sala!.send("TORNEIO_CONFIRMAR", { confirmado: true });
  await ate(() => hs[0].estado.participantes.every((p) => p.confirmado), 10_000, `confirmações ${tag}`);
  return { hs, codigo };
}

describe("carga proporcional", () => {
  it("custo de uma mesa só de bots no motor (base da capacidade)", () => {
    const amostras: number[] = [];
    for (let s = 1; s <= 20; s++) {
      const t0 = performance.now();
      jogarMesaDeBots(["a", "b", "c", "d"], s);
      amostras.push(performance.now() - t0);
    }
    amostras.sort((a, b) => a - b);
    const mediana = amostras[10];
    console.log(`[carga] mesa só de bots (10 mãos, motor): mediana ${mediana.toFixed(1)} ms, máx ${amostras[19].toFixed(1)} ms (20 amostras)`);
    // A mesa de bots roda em fatias (uma mão por volta do laço): a fatia é ~1/10 disso.
    expect(mediana).toBeLessThan(500);
  });

  it("2 Copas (32) com 8 humanos cada + 2 mini-torneios (16) com 4 humanos cada, simultâneos", async () => {
    const memAntes = process.memoryUsage().rss;
    let atrasoMax = 0;
    let ultimo = performance.now();
    const sonda = setInterval(() => {
      const agora = performance.now();
      atrasoMax = Math.max(atrasoMax, agora - ultimo - 50);
      ultimo = agora;
    }, 50);
    let picoDeMesas = 0;
    let picoRss = memAntes;
    const contador = setInterval(() => {
      picoRss = Math.max(picoRss, process.memoryUsage().rss);
    }, 200);

    const t0 = performance.now();
    const torneios = await Promise.all([
      torneioCom("copa32", 8, "A"), torneioCom("copa32", 8, "B"),
      torneioCom("mini16", 4, "C"), torneioCom("mini16", 4, "D"),
    ]);
    for (const { hs } of torneios) hs[0].sala!.send("TORNEIO_INICIAR", {});
    const contaMesas = setInterval(() => {
      const abertas = torneios.reduce((n, { codigo }) => {
        const sala = matchMaker.getLocalRoomById(codigo) as unknown as TorneioRoom | undefined;
        return n + (sala ? sala.torneioParaTeste().mesas.filter((m) => m.estado === "jogando").length : 0);
      }, 0);
      picoDeMesas = Math.max(picoDeMesas, abertas);
    }, 100);
    try {
      await ate(() => torneios.every(({ hs }) => hs[0].estado.status === "encerrado"), 600_000, "todos os campeões");
    } finally {
      clearInterval(sonda);
      clearInterval(contador);
      clearInterval(contaMesas);
    }
    const duracao = (performance.now() - t0) / 1000;

    // isolamento: cada torneio tem o seu campeão, só os seus participantes, e nenhum XP
    for (const { hs, codigo } of torneios) {
      const t = (matchMaker.getLocalRoomById(codigo) as unknown as TorneioRoom).torneioParaTeste();
      expect(t.status).toBe("encerrado");
      expect(t.campeao).not.toBeNull();
      const meus = new Set(hs.map((h) => h.sub));
      expect(t.participantes.filter((p) => p.humano).every((p) => meus.has(p.playerId!))).toBe(true);
    }
    expect(creditos).toEqual([]);
    console.log(
      `[carga] 4 torneios (2×32 + 2×16), 24 humanos sintéticos, prazos acelerados: ${duracao.toFixed(1)} s; ` +
      `pico de mesas abertas (jogando, com ou sem humano) ao mesmo tempo: ${picoDeMesas}; ` +
      `RSS do processo de teste (servidor + clientes) ${Math.round(memAntes / 2 ** 20)} → pico ${Math.round(picoRss / 2 ** 20)} MiB; ` +
      `maior atraso do laço de eventos: ${Math.round(atrasoMax)} ms`,
    );
  }, 660_000);
});
