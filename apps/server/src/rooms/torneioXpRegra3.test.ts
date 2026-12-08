// REGRA 3 NO TORNEIO ONLINE DE PONTA A PONTA — servidor Colyseus REAL, WebSocket real, tokens reais, mesas jogadas
// carta a carta pelo protocolo. Prova o que a SALA faz com `KING_XP_REGRA=3`: um lançamento por mesa concluída
// com humano, na hora em que ela termina, com os fatos que a mesa reportou — e NENHUM crédito do torneio inteiro
// (sem dupla contagem com a política antiga, mesmo com ela ligada). Sem a flag: nada de regra 3.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { boot, type ColyseusTestServer } from "@colyseus/testing";
import { matchMaker } from "colyseus";
import { configurarVerificador, restaurarVerificador } from "../auth/identidade.js";
import { configurarTempos, restaurarTempos } from "../match/tempos.js";
import { configurarProgresso, restaurarProgresso } from "../progresso/servico.js";
import { configurarPoliticaDeXp, POLITICA_PROVISORIA, restaurarPoliticaDeXp } from "../progresso/politicaDeXp.js";
import type { CreditoDoTorneio } from "../progresso/creditoDoTorneio.js";
import type { LancamentoV3 } from "../progresso/regra3.js";
import { servidor } from "../app.js";
import { configurarSementeDoProximoTorneio, restaurarCapacidade, type TorneioRoom } from "./TorneioRoom.js";
import { confirmar, criarTorneio, inscrever, mesasDaFase, type TorneioOnline } from "../torneio/coordenador.js";
import { iniciar } from "../testes/torneioReproduzivel.js";
import { lancamentoDaMesaV3 } from "../torneio/xpDaMesa.js";
import { Participante, ate, criarEmissor, type ClienteSdk, type Emissor } from "../torneio/apoioDeTeste.js";

let emissor: Emissor;
let colyseus: ColyseusTestServer;
const partidas: unknown[] = [];
const torneios: CreditoDoTorneio[] = [];
const mesas: LancamentoV3[] = [];

beforeAll(async () => {
  emissor = await criarEmissor();
  configurarVerificador(emissor.verificador);
  colyseus = await boot(servidor);
});
afterAll(async () => {
  restaurarVerificador();
  await colyseus.shutdown();
  await emissor.fechar();
});
beforeEach(() => {
  configurarTempos({
    pisoDoPlacar: 1, pisoDoPlacarDoRei: 1, aberturaDaUltimaMao: 0, primeiraJogadaExtra: 0,
    turno: 3_600_000, trunfo: 3_600_000, autoReadyConectado: 3_600_000, autoReadyDesconectado: 20,
    cortesiaDoBot: 1, chegadaNaMesaDoTorneio: 3_000, descarteDaMesaDoTorneio: 100,
  });
  partidas.length = 0;
  torneios.length = 0;
  mesas.length = 0;
  configurarProgresso({
    estado: "closed",
    partidaEncerrada: (p) => { partidas.push(p); },
    torneioEncerrado: (c) => { torneios.push(c); },
    mesaDeTorneioConcluida: (l) => { mesas.push(l); return true; },
  });
});
afterEach(async () => {
  restaurarPoliticaDeXp();
  delete process.env.KING_XP_REGRA;
  delete process.env.KING_XP_PROPORCIONAL;
  restaurarTempos();
  restaurarProgresso();
  restaurarCapacidade();
  await colyseus.cleanup();
});

const sdk = () => colyseus.sdk as unknown as ClienteSdk;
let contas = 0;
async function humano(nick: string): Promise<Participante> {
  const sub = `00000000-0000-4000-8000-${String(900 + ++contas).padStart(12, "0")}`;
  return new Participante(sdk(), sub, await emissor.token(sub), nick);
}

/** Uma semente em que os humanos 0..h-1 caem na MESMA mesa inicial. */
function sementeJuntos(h: number): number {
  for (let s = 1; s < 10_000; s++) {
    const t: TorneioOnline = criarTorneio({ id: "x", codigo: "000000", formato: "mini16", agora: 0, semente: s });
    for (let i = 0; i < h; i++) { inscrever(t, { playerId: `p${i}` }); confirmar(t, `p${i}`, true); }
    iniciar(t, "p0", 0);
    if (new Set(mesasDaFase(t, 0).filter((m) => m.assentos.some((id) => id < h)).map((m) => m.id)).size === 1) return s;
  }
  throw new Error("semente não encontrada");
}

async function torneioJogado(): Promise<{ t: TorneioOnline; hs: Participante[] }> {
  configurarSementeDoProximoTorneio(sementeJuntos(2));
  const hs = [await humano("H0"), await humano("H1")];
  const codigo = await hs[0].criar("mini16");
  await hs[1].entrar(codigo);
  await ate(() => hs.every((h) => h.estado.participantes.length === 2), 5_000, "inscritos");
  for (const h of hs) h.sala!.send("TORNEIO_CONFIRMAR", { confirmado: true });
  await ate(() => hs[0].estado.participantes.every((p) => p.confirmado), 5_000, "confirmações");
  hs[0].sala!.send("TORNEIO_INICIAR", {});
  await ate(() => hs[0].estado.status === "encerrado", 150_000, "campeão");
  const t = (matchMaker.getLocalRoomById(codigo) as unknown as TorneioRoom).torneioParaTeste();
  return { t, hs };
}

describe("REGRA 3 no torneio online (sala real)", () => {
  it("KING_XP_REGRA=3: um lançamento por mesa concluída com humano, na hora, com os fatos da mesa; nenhum crédito do torneio inteiro, mesmo com a política antiga ligada", async () => {
    process.env.KING_XP_REGRA = "3";
    configurarPoliticaDeXp({ ...POLITICA_PROVISORIA, aprovada: true });
    process.env.KING_XP_PROPORCIONAL = "1"; // a política antiga ligada NÃO pode somar por cima
    const { t, hs } = await torneioJogado();
    const comHumano = t.mesas.filter((m) => m.assentos.some((id) => t.participantes[id].humano));
    await ate(() => mesas.length >= comHumano.length, 10_000, "lançamentos das mesas");
    await new Promise((r) => setTimeout(r, 200));
    expect(mesas).toHaveLength(comHumano.length);
    for (const m of comHumano) {
      const l = mesas.find((x) => x.partidaId === `${t.id}:${m.fase}:${m.indice}`)!;
      expect(l).toBeDefined();
      // o lançamento é o que a mesa reportou (fatos, participação) com as 10 mãos do motor
      expect(l).toEqual(lancamentoDaMesaV3(t, m, 10));
      expect(l.terminadaEm).toBe(new Date(m.resultado!.registradoEm).toISOString());
    }
    // os dois jogaram de verdade a mesa inicial (juntos): XP para os dois nela
    const inicial = mesas.find((l) => l.fase === "inicial" && l.humanos.length === 2)!;
    expect(inicial.humanos.every((h) => h.participou && h.total > 0)).toBe(true);
    expect(torneios).toEqual([]); // creditar_torneio_v1 não é usado: sem dupla contagem
    expect(t.xpLigado).toBeUndefined();
    expect(partidas).toEqual([]); // mesa de torneio nunca vira crédito de partida tradicional
    expect(hs.map((h) => h.voce?.torneioId)).toEqual([t.id, t.id]); // a tela sabe qual torneio consultar
  }, 200_000);

  it("SEM a flag: nenhuma mesa vai à regra 3 e a tela não recebe o id do torneio (comportamento de hoje)", async () => {
    const { hs } = await torneioJogado();
    await new Promise((r) => setTimeout(r, 300));
    expect(mesas).toEqual([]);
    expect(torneios).toEqual([]);
    expect(partidas).toEqual([]);
    expect(hs.every((h) => h.voce && !("torneioId" in h.voce))).toBe(true);
  }, 200_000);
});
