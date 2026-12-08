// SALA SOLO (08/12/2026) — a partida INDIVIDUAL conduzida pelo servidor, valendo XP na conta. Servidor Colyseus
// REAL, WebSocket real, tokens reais (emissor local), partida inteira de 10 mãos jogada pelo protocolo. O
// registrador de progresso é um coletor: aqui se prova o que a SALA entrega (uma vez, com os fatos do motor e a
// marca `solo`); a conta do lançamento `individual_v3` é a de `lancamentoIndividualV3` (regra3.test.ts) e a fila,
// a de servicoV3.test.ts.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { boot, type ColyseusTestServer } from "@colyseus/testing";
import { matchMaker } from "colyseus";
import { configurarVerificador, restaurarVerificador } from "../auth/identidade.js";
import { configurarTempos, restaurarTempos } from "../match/tempos.js";
import { configurarProgresso, restaurarProgresso } from "../progresso/servico.js";
import type { PartidaEncerrada } from "../progresso/resultado.js";
import { lancamentoIndividualV3, validarLancamentoV3 } from "../progresso/regra3.js";
import { CODIGO, FECHAMENTO_POR_AUSENCIA, PROTOCOL_VERSION } from "../protocol/index.js";
import { servidor } from "../app.js";
import type { KingRoom } from "./KingRoom.js";
import { esquecerSolosParaTeste, soloAberta } from "./solo.js";
import { JogadorDeMesa, ate, criarEmissor, type ClienteSdk, type Emissor, type SalaSdk } from "../torneio/apoioDeTeste.js";

let emissor: Emissor;
let colyseus: ColyseusTestServer;
let fins: PartidaEncerrada[] = [];

const HORA = 3_600_000;
const RAPIDO = {
  pisoDoPlacar: 1, pisoDoPlacarDoRei: 1, aberturaDaUltimaMao: 0, primeiraJogadaExtra: 0, passoDaApresentacao: 1,
  leituraDaVaza: 1, leituraDaVazaCastigo: 1, leituraDaVazaKing: 1, fimDeMao: 1, cortesiaDoBot: 1,
  turno: HORA, trunfo: HORA, autoReadyConectado: HORA, autoReadyDesconectado: 20,
};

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
  configurarTempos(RAPIDO);
  fins = [];
  configurarProgresso({ estado: "closed", partidaEncerrada: (p) => { fins.push(p); } });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(matchMaker.disconnectAll());
  delete process.env.KING_XP_REGRA;
  restaurarTempos();
  restaurarProgresso();
  restaurarVerificador();
  esquecerSolosParaTeste();
  await colyseus.cleanup();
});

const sdk = () => colyseus.sdk as unknown as ClienteSdk;
let contas = 0;
async function conta(): Promise<{ sub: string; token: string }> {
  const sub = `00000000-0000-4000-a000-${String(++contas).padStart(12, "0")}`;
  return { sub, token: await emissor.token(sub) };
}
const opcoes = (c: { token?: string }, extra: Record<string, unknown> = {}) =>
  ({ protocolVersion: PROTOCOL_VERSION, nick: "Dona", avatar: "leao", ...(c.token ? { accessToken: c.token } : {}), ...extra });

/** Uma conexão com a reconexão automática do SDK desligada (cada teste controla a própria queda). */
function jogador(sala: unknown): JogadorDeMesa {
  const r = (sala as { reconnection?: { enabled: boolean } }).reconnection;
  if (r) r.enabled = false;
  return new JogadorDeMesa(sala as SalaSdk);
}
async function criarSolo(c: { token: string }, extra: Record<string, unknown> = {}): Promise<{ j: JogadorDeMesa; room: KingRoom; codigo: string }> {
  const j = jogador(await sdk().create("king", opcoes(c, { solo: true, ...extra })));
  const codigo = j.sala.roomId;
  const room = matchMaker.getLocalRoomById(codigo) as unknown as KingRoom;
  return { j, room, codigo };
}
const motor = (room: KingRoom) => room.autoridadeDaPartida().estadoAutoritativo();

describe("criação e privacidade", () => {
  it("SEM KING_XP_REGRA=3 a criação solo é recusada com SOLO_INDISPONIVEL (4017) e nada mais muda: a sala comum segue igual", async () => {
    delete process.env.KING_XP_REGRA;
    const c = await conta();
    await expect(sdk().create("king", opcoes(c, { solo: true }))).rejects.toMatchObject({ code: CODIGO.SOLO_INDISPONIVEL });
    expect(soloAberta(c.sub)).toBe(false);
    // a sala comum (sem `solo`) não mudou: lobby, sem bots, sem o campo `solo`
    const comum = jogador(await sdk().create("king", opcoes(c)));
    const room = matchMaker.getLocalRoomById(comum.sala.roomId) as unknown as KingRoom;
    await ate(() => comum.boasVindas !== null, 5_000, "boas-vindas");
    expect(room.state.status).toBe("lobby");
    expect(room.salaSolo()).toBe(false);
    expect(Object.keys(room.state.toJSON())).not.toContain("solo");
    expect(room.state.seats.filter((a) => a.bot)).toHaveLength(0);
  });

  it("SEM provedor de identidade (modo sem conta) também é SOLO_INDISPONIVEL; sem token, CREDENCIAL_AUSENTE", async () => {
    configurarVerificador(null);
    await expect(sdk().create("king", opcoes({}, { solo: true }))).rejects.toMatchObject({ code: CODIGO.SOLO_INDISPONIVEL });
    configurarVerificador(emissor.verificador);
    await expect(sdk().create("king", opcoes({}, { solo: true }))).rejects.toMatchObject({ code: CODIGO.CREDENCIAL_AUSENTE });
  });

  it("com conta e a flag: 1 humano + 3 bots do servidor, começa NA HORA (sem 'pronto'), estado com solo=true, privada", async () => {
    const c = await conta();
    const { j, room } = await criarSolo(c);
    await ate(() => j.view !== null, 5_000, "a partida começar");
    expect(room.salaSolo()).toBe(true);
    expect(room.state.solo).toBe(true);
    expect(room.state.status).toBe("playing");
    expect(room.state.seats.map((a) => a.bot)).toEqual([false, true, true, true]);
    expect(room.state.seats[0].playerId).toBe(c.sub);
    expect(new Set(room.state.seats.map((a) => a.avatar)).size).toBe(4);
    expect((room as unknown as { _listing: { private: boolean } })._listing.private).toBe(true);
    expect(soloAberta(c.sub)).toBe(true);
  });

  it("OUTRA conta não entra nem com o código (SOLO_PRIVADO, 4019); a gestão de bots é recusada", async () => {
    const dona = await conta();
    const { j, codigo, room } = await criarSolo(dona);
    await ate(() => j.view !== null, 5_000, "início");
    const intrusa = await conta();
    await expect(sdk().joinById(codigo, opcoes(intrusa))).rejects.toMatchObject({ code: CODIGO.SOLO_PRIVADO });
    const recusas: string[] = [];
    j.sala.onMessage("ACTION_REJECTED", (m: { code: string }) => { recusas.push(m.code); });
    j.sala.send("CLIENT_REMOVE_BOT", { seat: 1 });
    await ate(() => recusas.length > 0, 5_000, "recusa");
    expect(recusas).toEqual(["SOLO_TABLE"]);
    expect(room.state.seats[1].bot).toBe(true);
  });

  it("2ª ABA / 2º aparelho: a mesma conta não abre outra solo (SOLO_JA_ABERTO, 4018) — nem por duas criações simultâneas", async () => {
    const c = await conta();
    const { j } = await criarSolo(c);
    await ate(() => j.view !== null, 5_000, "início");
    await expect(sdk().create("king", opcoes(c, { solo: true }))).rejects.toMatchObject({ code: CODIGO.SOLO_JA_ABERTO });
    // o torneio solo divide a mesma vaga
    await expect(sdk().create("torneio", opcoes(c, { solo: true, formato: "mini16" }))).rejects.toMatchObject({ code: CODIGO.SOLO_JA_ABERTO });
    const outra = await conta();
    const r = await Promise.allSettled([
      sdk().create("king", opcoes(outra, { solo: true })), sdk().create("king", opcoes(outra, { solo: true })),
    ]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(r.find((x) => x.status === "rejected")).toMatchObject({ reason: { code: CODIGO.SOLO_JA_ABERTO } });
    for (const x of r) if (x.status === "fulfilled") jogador(x.value);
  });
});

describe("o fim da partida solo", { timeout: 180_000 }, () => {
  it("10 mãos jogadas pela dona: UM fim ao progresso, com solo=true, fatos do motor e participação; individual_v3 com a base 50", async () => {
    const c = await conta();
    // o que o CLIENTE manda nas opções não é fato: pontos/posição/mãos declarados são ignorados
    const { j, room } = await criarSolo(c, { pontos: 1300, posicao: 1, maosConcluidas: 10, xp: 999 });
    await ate(() => j.terminou, 120_000, "fim da partida");
    await ate(() => fins.length > 0, 5_000, "fim ao progresso");
    await new Promise((r) => setTimeout(r, 100));
    expect(fins).toHaveLength(1);
    const p = fins[0];
    const m = motor(room)!;
    expect(p.solo).toBe(true);
    expect(p.partidaId).toBe(room.autoridadeDaPartida().matchId);
    expect(p.maosConcluidas).toBe(m.history.length);
    expect(p.maosConcluidas).toBe(10);
    expect(p.pontos).toEqual(Object.fromEntries(m.cumulative.map((x, s) => [s, x])));
    expect(p.assentos.map((a) => a.bot)).toEqual([false, true, true, true]);
    expect(p.assentos[0]).toMatchObject({ playerId: c.sub, permanente: true, conectado: true });
    expect(p.assentos[0].jogadasProprias).toBe(p.assentos[0].jogadasTotais);
    const l = lancamentoIndividualV3(p)!;
    expect(validarLancamentoV3(JSON.parse(JSON.stringify(l)))).toEqual(l);
    expect(l).toMatchObject({ motivo: "individual_v3", modalidade: "tradicional_individual", bots: 3 });
    expect(l.humanos[0]).toMatchObject({ playerId: c.sub, participou: true, base: 50, pontos: m.cumulative[0] });
    // a vaga solo foi liberada no fim: outra partida individual já pode começar
    expect(soloAberta(c.sub)).toBe(false);
    const outra = await criarSolo(c);
    await ate(() => outra.j.view !== null, 5_000, "a 2ª solo começar");
  });

  it("RECONEXÃO (queda + volta pela credencial) e RECARGA (volta pela conta + código) no meio: um fim só, e a dona participou", async () => {
    const c = await conta();
    let { j } = await criarSolo(c);
    const { codigo, room } = await criarSoloInfo(j);
    await ate(() => (motor(room)?.handNumber ?? 0) >= 3, 60_000, "mão 3");
    // queda: a conexão cai sem consentimento; volta pela credencial da sala
    const credencial = j.boasVindas!.you.recoveryToken;
    j.ativo = false;
    j.sala.connection.close(FECHAMENTO_POR_AUSENCIA);
    await ate(() => !room.state.seats[0].connected, 5_000, "queda");
    j = jogador(await sdk().reconnect(credencial));
    await ate(() => (motor(room)?.handNumber ?? 0) >= 6, 60_000, "mão 6");
    // recarga: a página fecha (sem pedir abandono) e a conta volta pelo código
    j.ativo = false;
    await j.sala.leave(true);
    await ate(() => !room.state.seats[0].connected, 5_000, "saída");
    j = jogador(await sdk().joinById(codigo, opcoes(c)));
    await ate(() => j.terminou, 120_000, "fim");
    await ate(() => fins.length > 0, 5_000, "fim ao progresso");
    await new Promise((r) => setTimeout(r, 100));
    expect(fins).toHaveLength(1);
    expect(lancamentoIndividualV3(fins[0])!.humanos[0].playerId).toBe(c.sub);
    // e depois do fim o cliente não tem como "declarar" resultado: mensagem desconhecida fecha a conexão, nada muda
    j.sala.send("CLIENT_RESULTADO", { pontos: 1300, posicao: 1 });
    await ate(() => j.saiu !== null, 5_000, "conexão fechada");
    await new Promise((r) => setTimeout(r, 100));
    expect(fins).toHaveLength(1);
  });

  it("ABANDONO confirmado: a sala solo se desfaz, NENHUM fim vai ao progresso (0 XP) e a vaga solo é liberada", async () => {
    const c = await conta();
    const { j, room } = await criarSolo(c);
    await ate(() => (motor(room)?.handNumber ?? 0) >= 2, 60_000, "mão 2");
    j.ativo = false;
    j.sala.send("CLIENT_ABANDON", {});
    await j.sala.leave(true);
    await ate(() => matchMaker.getLocalRoomById(room.roomId) === undefined, 5_000, "sala desfeita");
    expect(fins).toEqual([]);
    expect(soloAberta(c.sub)).toBe(false);
  });

  it("PARTICIPAÇÃO MÍNIMA: dona conectada que não joga (o servidor joga por ela) = fim com participou=false → lançamento 0", async () => {
    configurarTempos({ ...RAPIDO, turno: 1, trunfo: 1, autoReadyConectado: 1 });
    const c = await conta();
    const j = jogador(await sdk().create("king", opcoes(c, { solo: true })));
    j.ativo = false;
    await ate(() => fins.length > 0, 120_000, "fim ao progresso");
    const l = lancamentoIndividualV3(fins[0])!;
    expect(fins[0].assentos[0].jogadasProprias).toBe(0);
    expect(l.humanos[0]).toMatchObject({ participou: false, total: 0 });
  });
});

async function criarSoloInfo(j: JogadorDeMesa): Promise<{ codigo: string; room: KingRoom }> {
  await ate(() => j.view !== null, 5_000, "início");
  const codigo = j.sala.roomId;
  return { codigo, room: matchMaker.getLocalRoomById(codigo) as unknown as KingRoom };
}
