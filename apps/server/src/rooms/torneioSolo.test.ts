// MINI-TORNEIO INDIVIDUAL NA CONTA (08/12/2026) — a TorneioRoom em modo solo: 1 conta + bots no resto da chave,
// privado, começa na hora; cada mesa concluída da dona vira `mesa_torneio_v3` com modalidade INDIVIDUAL. Servidor
// Colyseus REAL, tokens reais, mesas da dona jogadas carta a carta pelo protocolo (as de bots, pelo motor).
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { boot, type ColyseusTestServer } from "@colyseus/testing";
import { matchMaker } from "colyseus";
import { configurarVerificador, restaurarVerificador } from "../auth/identidade.js";
import { configurarTempos, restaurarTempos } from "../match/tempos.js";
import { configurarProgresso, restaurarProgresso } from "../progresso/servico.js";
import { validarLancamentoV3, type LancamentoV3 } from "../progresso/regra3.js";
import { CODIGO, PROTOCOL_VERSION } from "../protocol/index.js";
import { servidor } from "../app.js";
import { restaurarCapacidade, type TorneioRoom } from "./TorneioRoom.js";
import { esquecerSolosParaTeste, soloAberta } from "./solo.js";
import { lancamentoDaMesaV3 } from "../torneio/xpDaMesa.js";
import { Participante, ate, criarEmissor, type ClienteSdk, type Emissor } from "../torneio/apoioDeTeste.js";

let emissor: Emissor;
let colyseus: ColyseusTestServer;
let mesas: LancamentoV3[] = [];
let partidas: unknown[] = [];

beforeAll(async () => {
  emissor = await criarEmissor();
  colyseus = await boot(servidor);
});
afterAll(async () => {
  restaurarVerificador();
  await colyseus.shutdown();
  await emissor.fechar();
});
beforeEach(() => {
  process.env.KING_XP_REGRA = "3";
  configurarVerificador(emissor.verificador);
  configurarTempos({
    pisoDoPlacar: 1, pisoDoPlacarDoRei: 1, aberturaDaUltimaMao: 0, primeiraJogadaExtra: 0,
    turno: 3_600_000, trunfo: 3_600_000, autoReadyConectado: 3_600_000, autoReadyDesconectado: 20,
    cortesiaDoBot: 1, chegadaNaMesaDoTorneio: 3_000, descarteDaMesaDoTorneio: 100,
  });
  mesas = [];
  partidas = [];
  configurarProgresso({
    estado: "closed",
    partidaEncerrada: (p) => { partidas.push(p); },
    mesaDeTorneioConcluida: (l) => { mesas.push(l); return true; },
  });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(async () => {
  vi.restoreAllMocks();
  delete process.env.KING_XP_REGRA;
  restaurarTempos();
  restaurarProgresso();
  restaurarCapacidade();
  esquecerSolosParaTeste();
  await colyseus.cleanup();
});

const sdk = () => colyseus.sdk as unknown as ClienteSdk;
let contas = 0;
async function humano(nick = "Dona"): Promise<Participante> {
  const sub = `00000000-0000-4000-9000-${String(++contas).padStart(12, "0")}`;
  return new Participante(sdk(), sub, await emissor.token(sub), nick);
}
const sala = (codigo: string) => matchMaker.getLocalRoomById(codigo) as unknown as TorneioRoom;

describe("mini-torneio solo: criação", () => {
  it("SEM a flag: SOLO_INDISPONIVEL (4017); o torneio comum continua igual (lobby, sem o campo solo)", async () => {
    delete process.env.KING_XP_REGRA;
    const h = await humano();
    await expect(h.criar("mini16", { solo: true })).rejects.toMatchObject({ code: CODIGO.SOLO_INDISPONIVEL });
    const codigo = await h.criar("mini16");
    await ate(() => h.estado.participantes.length === 1, 5_000, "inscrição");
    expect(h.estado.status).toBe("lobby");
    expect(Object.keys((sala(codigo).state as unknown as { toJSON(): object }).toJSON())).not.toContain("solo");
    expect(sala(codigo).torneioParaTeste().solo).toBeUndefined();
  });

  it("com a flag: começa NA HORA com a dona + 15 bots; privado (outra conta: 4019); a mesma conta não abre outra solo (4018)", async () => {
    const h = await humano();
    h.entraNaMesa = false; // só a criação importa aqui
    const codigo = await h.criar("mini16", { solo: true });
    await ate(() => h.estado.status === "andamento", 5_000, "início imediato");
    const t = sala(codigo).torneioParaTeste();
    expect(t.solo).toBe(true);
    expect(t.participantes.filter((p) => p.humano).map((p) => p.playerId)).toEqual([h.sub]);
    expect(t.participantes).toHaveLength(16);
    expect((sala(codigo).state as unknown as { solo: boolean }).solo).toBe(true);
    expect(soloAberta(h.sub)).toBe(true);
    const intrusa = await humano("Intrusa");
    await expect(intrusa.entrar(codigo)).rejects.toMatchObject({ code: CODIGO.SOLO_PRIVADO });
    await expect(sdk().create("king", { protocolVersion: PROTOCOL_VERSION, accessToken: h.token, solo: true }))
      .rejects.toMatchObject({ code: CODIGO.SOLO_JA_ABERTO });
    await expect(h.criar("mini16", { solo: true })).rejects.toMatchObject({ code: CODIGO.SOLO_JA_ABERTO });
  });
});

describe("mini-torneio solo: XP por mesa", { timeout: 300_000 }, () => {
  it("cada mesa da dona = um mesa_torneio_v3 INDIVIDUAL (base 55), na fase real; avança ou é eliminada pela regra do torneio; nada de partida tradicional", async () => {
    const h = await humano();
    const codigo = await h.criar("mini16", { solo: true });
    await ate(() => h.estado.status === "encerrado", 280_000, "fim do torneio");
    const t = sala(codigo).torneioParaTeste();
    const minhas = t.mesas.filter((m) => m.assentos.some((id) => t.participantes[id].humano));
    await ate(() => mesas.length >= minhas.length, 10_000, "lançamentos");
    await new Promise((r) => setTimeout(r, 200));
    expect(mesas).toHaveLength(minhas.length);
    // as fases da dona são consecutivas a partir da inicial: avançou até onde a chave a levou
    expect(minhas.map((m) => m.fase)).toEqual(minhas.map((_m, i) => i));
    for (const m of minhas) {
      const l = mesas.find((x) => x.partidaId === `${t.id}:${m.fase}:${m.indice}`)!;
      expect(l).toEqual(lancamentoDaMesaV3(t, m, 10));
      expect(l.modalidade).toBe("torneio_individual_16");
      expect(l.humanos.map((x) => x.playerId)).toEqual([h.sub]);
      expect(validarLancamentoV3(JSON.parse(JSON.stringify(l)))).toEqual(l);
      expect(l.humanos[0].participou).toBe(true);
    }
    expect(mesas[0].humanos[0].base).toBe(55);
    // ELIMINADA = não há mesa dela na fase seguinte; CAMPEÃ = jogou a final
    const ultima = minhas[minhas.length - 1];
    const dona = t.participantes.find((p) => p.humano)!;
    if (t.campeao === dona.id) expect(ultima.fase).toBe(2);
    else expect(t.mesas.some((m) => m.fase > ultima.fase && m.assentos.includes(dona.id))).toBe(false);
    expect(partidas).toEqual([]);
    expect(h.voce?.torneioId).toBe(t.id);
    expect(soloAberta(h.sub)).toBe(false); // acabou: a vaga solo voltou
  });

  it("ABANDONO da dona: o torneio solo é interrompido JÁ (sem esperar o prazo dos sem-humanos), nada é revogado e a vaga solo volta", async () => {
    const h = await humano();
    const codigo = await h.criar("mini16", { solo: true });
    await ate(() => h.mesa?.view !== null && h.mesa?.view !== undefined, 20_000, "a mesa da dona começar");
    const antes = mesas.length;
    h.sala!.send("TORNEIO_ABANDONAR", {});
    await ate(() => sala(codigo)?.torneioParaTeste().status === "interrompido", 5_000, "interrupção imediata");
    expect(soloAberta(h.sub)).toBe(false);
    await new Promise((r) => setTimeout(r, 200));
    expect(mesas.length).toBe(antes); // a mesa em curso não terminou: 0; nada creditado antes é desfeito
  });
});
