// ROBUSTEZ DAS SALAS — Colyseus real. O que um cliente manda, ou uma falha do sistema, nunca derruba as
// outras salas, não congela a mesa, não rende vantagem e não mostra as cartas de dois assentos.
import cryptoDoNode from "node:crypto";
import { syncBuiltinESMExports } from "node:module";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { boot, type ColyseusTestServer } from "@colyseus/testing";
import { ServerError, matchMaker } from "colyseus";
import type { PlayerView, Seat } from "@king/engine";
import { configurarVerificador, restaurarVerificador } from "../auth/identidade.js";
import { configurarTempos, restaurarTempos } from "../match/tempos.js";
import { AutoridadeDaPartida, TAMANHO_DO_ACTION_ID } from "../match/autoridade.js";
import { CODIGO, PROTOCOL_VERSION, type AcaoRecusada, type AtualizacaoDeEstado, type BoasVindas } from "../protocol/index.js";
import { servidor } from "../app.js";
import { AVATARES } from "./identidade.js";
import { LOGS_POR_MINUTO, registrarErroContido, reiniciarRegistroDeErros } from "./contencao.js";
import { NOVAS_TENTATIVAS, type KingRoom } from "./KingRoom.js";
import { configurarCapacidade, restaurarCapacidade, type TorneioRoom } from "./TorneioRoom.js";
import { depositarMesa } from "../torneio/mesasDoTorneio.js";
import { LIMITES_DO_TORNEIO, restaurarLimites, temHumano } from "../torneio/coordenador.js";
import { Participante, ate, criarEmissor, type ClienteSdk, type Emissor, type SalaSdk } from "../torneio/apoioDeTeste.js";

let emissor: Emissor;
let colyseus: ColyseusTestServer;
const randomIntReal = cryptoDoNode.randomInt;
/** Falha (ou conserta) o gerador do sistema para TODO o servidor, pelo mesmo import que a produção usa. */
function gerador(falha: boolean): void {
  (cryptoDoNode as { randomInt: unknown }).randomInt = falha ? () => { throw new Error("gerador indisponível"); } : randomIntReal;
  syncBuiltinESMExports();
}

beforeAll(async () => {
  emissor = await criarEmissor();
  colyseus = await boot(servidor);
});
afterAll(async () => {
  await colyseus.shutdown();
  await emissor.fechar();
});
let logs: string[];
beforeEach(() => {
  configurarVerificador(emissor.verificador);
  configurarTempos({
    pisoDoPlacar: 1, pisoDoPlacarDoRei: 1, aberturaDaUltimaMao: 0, primeiraJogadaExtra: 0, passoDaApresentacao: 0,
    leituraDaVaza: 0, leituraDaVazaCastigo: 0, leituraDaVazaKing: 0, fimDeMao: 0,
    turno: 3_600_000, trunfo: 3_600_000, autoReadyConectado: 3_600_000, autoReadyDesconectado: 3_600_000,
    cortesiaDoBot: 1, chegadaNaMesaDoTorneio: 50, descarteDaMesaDoTorneio: 50,
  });
  configurarCapacidade({ criacoesPorConta: 100 });
  reiniciarRegistroDeErros();
  logs = [];
  vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => { logs.push(a.join(" ")); });
});
afterEach(async () => {
  gerador(false);
  vi.restoreAllMocks();
  restaurarTempos();
  restaurarCapacidade();
  restaurarLimites();
  await Promise.all(matchMaker.disconnectAll());
  restaurarVerificador();
  await colyseus.cleanup();
});

const sdk = () => colyseus.sdk as unknown as ClienteSdk & { create(n: string, o: unknown): Promise<unknown> };
let contas = 0;
interface Pessoa {
  sub: string; token: string; sala: SalaSdk; saiu: number | null;
  view: PlayerView | null; visoes: number; voce: BoasVindas["you"] | null; recusas: AcaoRecusada[];
}
async function conta(): Promise<{ sub: string; token: string }> {
  const sub = `00000000-0000-4000-a000-${String(++contas).padStart(12, "0")}`;
  return { sub, token: await emissor.token(sub) };
}
function escutar(sala: SalaSdk, c: { sub: string; token: string }): Pessoa {
  // sem reconexão automática do SDK: cada teste controla a própria queda
  const r = (sala as unknown as { reconnection?: { enabled: boolean } }).reconnection;
  if (r) r.enabled = false;
  const p: Pessoa = { ...c, sala, saiu: null, view: null, visoes: 0, voce: null, recusas: [] };
  sala.onMessage("SERVER_WELCOME", (m: BoasVindas) => { p.voce = m.you; });
  sala.onMessage("STATE_UPDATE", (m: AtualizacaoDeEstado) => { p.view = m.view; p.visoes++; });
  sala.onMessage("ACTION_REJECTED", (m: AcaoRecusada) => { p.recusas.push(m); });
  for (const t of ["PLAYER_JOINED", "PLAYER_LEFT", "PLAYER_CONNECTION", "READY_STATE", "TURN_CLOCK", "AUTO_ACTION", "SERVER_ERROR"]) sala.onMessage(t, () => {});
  sala.onLeave((code) => { p.saiu = code; });
  return p;
}
const opcoes = (c: { token: string }, i: number) => ({ protocolVersion: PROTOCOL_VERSION, accessToken: c.token, nick: `P${i}`, avatar: AVATARES[i] });
async function entrar(codigo: string, i: number, c?: { sub: string; token: string }): Promise<Pessoa> {
  const quem = c ?? await conta();
  return escutar(await sdk().joinById(codigo, opcoes(quem, i)) as SalaSdk, quem);
}
async function sala4(): Promise<{ room: KingRoom; gente: Pessoa[]; codigo: string }> {
  const c0 = await conta();
  const primeira = escutar(await sdk().create("king", opcoes(c0, 0)) as SalaSdk, c0);
  const codigo = primeira.sala.roomId;
  const gente = [primeira];
  for (let i = 1; i < 4; i++) gente.push(await entrar(codigo, i));
  const room = matchMaker.getLocalRoomById(codigo) as unknown as KingRoom;
  await ate(() => gente.every((p) => p.voce !== null), 5_000, "boas-vindas");
  return { room, gente, codigo };
}
async function iniciada(): Promise<{ room: KingRoom; gente: Pessoa[]; codigo: string }> {
  const s = await sala4();
  for (const p of s.gente) p.sala.send("CLIENT_SET_READY", { ready: true });
  await ate(() => s.gente.every((p) => p.view !== null), 5_000, "início");
  return s;
}
const estado = (room: KingRoom) => room.autoridadeDaPartida().estadoAutoritativo()!;
/** Entrega um gesto à sala como ele chega depois de decodificado (nem todo valor dá para o SDK enviar). */
const gesto = (room: KingRoom, p: Pessoa, tipo: string, msg: unknown) => {
  const client = room.clients.find((c) => c.sessionId === (p.sala as unknown as { sessionId: string }).sessionId)!;
  (room as unknown as { onMessageEvents: { emit(t: string, ...a: unknown[]): void } }).onMessageEvents.emit(tipo, client, msg);
};
async function salaNovaFunciona(): Promise<void> {
  const c = await conta();
  const s = escutar(await sdk().create("king", opcoes(c, 0)) as SalaSdk, c);
  await ate(() => s.voce !== null, 5_000, "outra sala atende");
  await s.sala.leave(true);
}

describe("gesto inválido", () => {
  it("é recusado sem devolver o conteúdo recebido, no lobby e na partida, e a sala continua jogando", async () => {
    const ciclo: Record<string, unknown> = {};
    ciclo.eu = ciclo;
    const estranhos: unknown[] = [ciclo, 10n ** 30n, 7, { a: 1 }, ["x"], "", "x".repeat(TAMANHO_DO_ACTION_ID + 1), null, undefined];
    const provar = async (room: KingRoom, p: Pessoa) => {
      for (const actionId of estranhos) {
        for (const [tipo, resto] of [["CLIENT_PLAY_CARD", { cardId: "A-spades" }], ["CLIENT_SELECT_TRUMP", { trump: "hearts" }], ["CLIENT_READY_NEXT_HAND", {}]] as const) {
          const antes = p.recusas.length;
          gesto(room, p, tipo, { actionId, ...resto });
          await ate(() => p.recusas.length === antes + 1, 3_000, `recusa de ${tipo}`);
          expect(p.recusas.at(-1)!.actionId).toBe("");
        }
      }
    };
    const lobby = await sala4();
    await provar(lobby.room, lobby.gente[0]);
    const { room, gente } = await iniciada();
    await provar(room, gente[estado(room).hand!.turn!]);
    expect(logs).toEqual([]); // recusa normal: nenhuma exceção precisou ser contida
    const vez = estado(room).hand!.turn!;
    const carta = estado(room).hand!.hands[vez][0];
    gente[vez].sala.send("CLIENT_PLAY_CARD", { actionId: "valido", cardId: `${carta.rank}-${carta.suit}` });
    await ate(() => estado(room).hand!.currentTrick.length === 1, 3_000, "jogada válida");
    const repetida = gente[(vez + 1) % 4];
    repetida.sala.send("CLIENT_PLAY_CARD", { actionId: "id-normal", cardId: "não-existe" });
    await ate(() => repetida.recusas.at(-1)?.actionId === "id-normal", 3_000, "id válido volta igual");
  }, 60_000);

  it("um erro inesperado fica naquele pedido: sala, partida e servidor seguem, sem desfazer a mesa", async () => {
    const { room, gente } = await iniciada();
    const outra = await sala4();
    const espiao = vi.spyOn(room.autoridadeDaPartida(), "jogarCarta").mockImplementation(() => { throw new RangeError("segredo do erro"); });
    const vez = estado(room).hand!.turn!;
    for (let i = 0; i < NOVAS_TENTATIVAS.vezes + 5; i++) gesto(room, gente[vez], "CLIENT_PLAY_CARD", { actionId: `x${i}`, cardId: "A-spades" });
    espiao.mockRestore();
    expect(logs.every((l) => l === "[mesa] erro contido em onMessage: RangeError")).toBe(true);
    expect(logs).toHaveLength(NOVAS_TENTATIVAS.vezes + 5);
    const carta = estado(room).hand!.hands[vez][0];
    gente[vez].sala.send("CLIENT_PLAY_CARD", { actionId: "depois", cardId: `${carta.rank}-${carta.suit}` });
    await ate(() => estado(room).hand!.currentTrick.length === 1, 3_000, "a partida segue");
    expect(matchMaker.getLocalRoomById(outra.codigo)).toBeDefined();
    expect([...gente, ...outra.gente].every((p) => p.saiu === null)).toBe(true);
    await salaNovaFunciona();
  }, 60_000);
});

describe("ações automáticas do servidor", () => {
  it("nenhum id escolhido por um jogador impede o servidor de jogar e pedir a próxima mão por ele", async () => {
    configurarTempos({ turno: 5, trunfo: 5 });
    const { room, gente } = await iniciada();
    await ate(() => estado(room).hand!.handScores !== null, 30_000, "fim da mão 1, toda automática");
    // Entre as mãos, um jogador usa todos os ids com a forma dos automáticos.
    const p = gente[0];
    const base = room.autoridadeDaPartida().stateVersion;
    for (let v = base; v < base + 60; v++) p.sala.send("CLIENT_READY_NEXT_HAND", { actionId: `auto:0:${v}`, ready: false });
    for (const q of gente) q.sala.send("CLIENT_READY_NEXT_HAND", { actionId: `pronto-${q.sub}` });
    await ate(() => estado(room).handNumber === 2, 10_000, "mão 2");
    await ate(() => estado(room).hand!.handScores !== null, 30_000, "fim da mão 2, sem congelar");
  }, 90_000);
});

describe("falha do gerador de cartas", () => {
  it("no início: nada começa pela metade, a sala tenta de novo e a partida começa quando ele volta", async () => {
    const { room, gente } = await sala4();
    gerador(true);
    for (const p of gente) p.sala.send("CLIENT_SET_READY", { ready: true });
    await ate(() => logs.length >= 1, 5_000, "erro contido");
    expect(room.partidaIniciada()).toBe(false);
    expect(room.state.status).toBe("lobby");
    gerador(false);
    await ate(() => gente.every((p) => p.view !== null), 5_000, "partida iniciada na nova tentativa");
    expect(estado(room).hand!.hands.flat()).toHaveLength(52);
    expect(logs[0]).toBe("[mesa] erro contido em início da partida: Error");
  }, 30_000);

  it("entre mãos: a mesa não congela nem volta atrás, e abre a mão seguinte quando ele volta", async () => {
    configurarTempos({ turno: 5, trunfo: 5 });
    const { room, gente } = await iniciada();
    await ate(() => estado(room).hand!.handScores !== null, 30_000, "fim da mão 1");
    const placar = estado(room).cumulative.slice();
    gerador(true);
    for (const q of gente) q.sala.send("CLIENT_READY_NEXT_HAND", { actionId: `p-${q.sub}` });
    await ate(() => logs.length >= 2, 6_000, "duas tentativas");
    expect(estado(room).handNumber).toBe(1);
    gerador(false);
    await ate(() => estado(room).handNumber === 2, 5_000, "mão 2");
    expect(estado(room).history.map((h) => h.handScores).reduce((s, h) => s.map((x, i) => x + h[i]), [0, 0, 0, 0])).toEqual(placar);
  }, 60_000);

  it("sem fim: no limite, só aquela sala se desfaz, e o servidor segue atendendo", async () => {
    const boa = await iniciada();
    const { room, gente, codigo } = await sala4();
    gerador(true);
    for (const p of gente) p.sala.send("CLIENT_SET_READY", { ready: true });
    await ate(() => gente.every((p) => p.saiu !== null), 20_000, "sala desfeita");
    expect(logs).toHaveLength(NOVAS_TENTATIVAS.vezes + 1);
    expect(room.partidaIniciada()).toBe(false);
    await ate(() => matchMaker.getLocalRoomById(codigo) === undefined, 5_000, "sala encerrada");
    gerador(false);
    expect(boa.gente.every((p) => p.saiu === null)).toBe(true);
    await salaNovaFunciona();
  }, 60_000);

  it("no início de uma mesa de torneio: a mesa tenta de novo sozinha e começa quando ele volta", async () => {
    const a = await conta();
    let perdida = 0;
    const bilhete = depositarMesa({
      torneioId: "t", mesaId: "f0m1", chave: "k",
      assentos: [
        { playerId: a.sub, nick: "Ana", avatar: "leao" }, { playerId: null, nick: "Bot 1", avatar: "gato" },
        { playerId: null, nick: "Bot 2", avatar: "lobo" }, { playerId: null, nick: "Bot 3", avatar: "coruja" },
      ],
      aoTerminar: () => {}, aoPerder: () => { perdida++; },
    });
    configurarTempos({ chegadaNaMesaDoTorneio: 3_600_000 });
    const { roomId } = await matchMaker.createRoom("king", { mesaDoTorneio: bilhete });
    const room = matchMaker.getLocalRoomById(roomId) as unknown as KingRoom;
    gerador(true);
    const ana = await entrar(roomId, 0, a); // a entrada da última pessoa dispara o início, que falha
    await ate(() => logs.length >= 1, 5_000, "erro contido");
    expect(logs[0]).toBe("[mesa] erro contido em início da mesa: Error");
    expect(ana.saiu).toBeNull();
    expect(room.partidaIniciada()).toBe(false);
    gerador(false);
    await ate(() => ana.view !== null, 5_000, "a mesa começou sozinha");
    expect(perdida).toBe(0);
  }, 30_000);

  it("no torneio: mesas de bots e de humanos gastam tentativas, e ele é interrompido sem inventar resultado", async () => {
    const hs: Participante[] = [];
    for (let i = 0; i < 2; i++) {
      const c = await conta();
      const h = new Participante(sdk(), c.sub, c.token, `G${contas}`);
      h.entraNaMesa = false;
      hs.push(h);
    }
    const codigo = await hs[0].criar("mini16");
    await hs[1].entrar(codigo);
    await ate(() => hs[0].estado.participantes.length === 2, 5_000, "inscritos");
    for (const h of hs) h.sala!.send("TORNEIO_CONFIRMAR", { confirmado: true });
    await ate(() => hs[0].estado.participantes.filter((p) => p.confirmado).length === 2, 5_000, "confirmações");
    const torneio = () => (matchMaker.getLocalRoomById(codigo) as unknown as TorneioRoom).torneioParaTeste();

    // O sorteio da chave também falha: o torneio continua no lobby, inteiro, e o anfitrião tenta de novo.
    gerador(true);
    hs[0].sala!.send("TORNEIO_INICIAR", {});
    await ate(() => logs.includes("[torneio] erro contido em onMessage: Error"), 5_000, "início contido");
    expect(torneio()).toMatchObject({ status: "lobby", participantes: [], mesas: [], iniciadoEm: null });

    // Com a chave sorteada, o gerador volta a falhar antes de as mesas distribuírem.
    const iniciarReal = AutoridadeDaPartida.prototype.iniciar;
    vi.spyOn(AutoridadeDaPartida.prototype, "iniciar").mockImplementation(function (this: AutoridadeDaPartida, ...a) {
      gerador(true);
      return iniciarReal.apply(this, a);
    });
    gerador(false);
    hs[0].sala!.send("TORNEIO_INICIAR", {});
    await ate(() => torneio().status === "andamento", 5_000, "início");
    gerador(true);
    await ate(() => torneio().status === "interrompido", 60_000, "interrompido no limite de tentativas");
    const t = torneio();
    expect(t.campeao).toBeNull();
    expect(t.motivo).toMatch(/não terminou em 3 tentativas/);
    // Quem esgota primeiro são as mesas SÓ DE BOTS (as de humanos ainda estão na 1ª série de novas tentativas).
    const esgotada = t.mesas.find((m) => t.motivo!.startsWith(`mesa ${m.id} `))!;
    expect(temHumano(t, esgotada)).toBe(false);
    expect(esgotada.tentativas).toBe(LIMITES_DO_TORNEIO.tentativasPorMesa);
    expect(t.mesas.filter((m) => temHumano(t, m)).every((m) => m.resultado === null)).toBe(true);
    expect(logs.some((l) => l.startsWith("[torneio] erro contido em mesa de bots"))).toBe(true);
    gerador(false);
    vi.restoreAllMocks();
    await salaNovaFunciona();
  }, 120_000);
});

describe("uma pessoa, as cartas de UM assento por mão", () => {
  it("quem saiu e volta na mesma mão recebe o PRÓPRIO assento, mesmo com outro livre antes dele", async () => {
    const { room, gente, codigo } = await iniciada();
    const x = gente[2];
    const cartas = JSON.stringify(x.view!.hand!.hands[2]);
    await gente[0].sala.leave(true);
    await x.sala.leave(true);
    await ate(() => room.state.seats[0].playerId === "" && room.state.seats[2].playerId === "", 5_000, "assentos livres");
    const volta = await entrar(codigo, 2, x);
    await ate(() => volta.voce !== null, 5_000, "voltou");
    expect(volta.voce!.seat).toBe(2);
    expect(JSON.stringify(estado(room).hand!.hands[2])).toBe(cartas);
    // Quem chega de fora continua podendo entrar no lugar livre.
    const nova = await entrar(codigo, 0);
    await ate(() => nova.voce !== null, 5_000, "substituto");
    expect(nova.voce!.seat).toBe(0);
  }, 60_000);

  it("se o assento dela já foi ocupado, ela espera a mão seguinte; nunca senta em outro nesta mão", async () => {
    configurarTempos({ turno: 3_600_000 });
    const { room, gente, codigo } = await iniciada();
    const x = gente[0];
    await x.sala.leave(true);
    await ate(() => room.state.seats[0].playerId === "", 5_000, "assento 0 livre");
    const substituta = await entrar(codigo, 0);
    await ate(() => substituta.voce?.seat === 0, 5_000, "substituta no 0");
    await gente[1].sala.leave(true);
    await ate(() => room.state.seats[1].playerId === "", 5_000, "assento 1 livre");
    await expect(entrar(codigo, 1, x)).rejects.toMatchObject({ code: CODIGO.SALA_CHEIA });
    expect(room.state.seats[1].playerId).toBe("");
    expect(logs).toEqual([]); // recusa normal de entrada não é erro
    estado(room).hand!.handScores = [0, 0, 0, 0]; // a mão acabou: as cartas dela já não valem
    const volta = await entrar(codigo, 1, x);
    await ate(() => volta.voce?.seat === 1, 5_000, "voltou em outro assento, entre as mãos");
  }, 60_000);
});

describe("credencial antiga numa mesa de torneio", () => {
  it("depois que a conta entra por outro aparelho, a credencial do primeiro não joga nem recebe visão", async () => {
    const a = await conta();
    const b = await conta();
    const bilhete = depositarMesa({
      torneioId: "t", mesaId: "f0m0", chave: "k",
      assentos: [
        { playerId: a.sub, nick: "Ana", avatar: "leao" }, { playerId: b.sub, nick: "Bia", avatar: "coruja" },
        { playerId: null, nick: "Bot 1", avatar: "gato" }, { playerId: null, nick: "Bot 2", avatar: "lobo" },
      ],
      aoTerminar: () => {}, aoPerder: () => {},
    });
    configurarTempos({ cortesiaDoBotNoTorneio: 3_600_000, cortesiaDoBot: 3_600_000 });
    const { roomId } = await matchMaker.createRoom("king", { mesaDoTorneio: bilhete });
    const room = matchMaker.getLocalRoomById(roomId) as unknown as KingRoom;
    const ana1 = await entrar(roomId, 0, a);
    const bia = await entrar(roomId, 1, b);
    await ate(() => ana1.view !== null && bia.view !== null, 5_000, "mesa em jogo");
    const credencial = ana1.voce!.recoveryToken;
    await ana1.sala.leave(false);
    await ate(() => !room.state.seats[0].connected, 5_000, "queda do 1º aparelho");
    const ana2 = await entrar(roomId, 0, a);
    await ate(() => ana2.view !== null, 5_000, "2º aparelho na mesa");

    const antiga = await sdk().reconnect(credencial).then((s) => escutar(s as SalaSdk, a), () => null);
    if (antiga) await ate(() => antiga.saiu !== null, 5_000, "conexão antiga fechada");
    expect(antiga?.view ?? null).toBeNull();
    expect(room.clients).toHaveLength(2);
    expect(room.state.seats[0].connected).toBe(true);
    // O 2º aparelho continua jogando normalmente.
    const vez = estado(room).hand!.turn as Seat;
    if (vez === 0) {
      const carta = estado(room).hand!.hands[0][0];
      ana2.sala.send("CLIENT_PLAY_CARD", { actionId: "ok", cardId: `${carta.rank}-${carta.suit}` });
      await ate(() => estado(room).hand!.currentTrick.length === 1, 3_000, "jogada do 2º aparelho");
    }
    expect(ana2.saiu).toBeNull();
  }, 60_000);
});

describe("registro dos erros contidos", () => {
  it("só o nome do erro e do método, com teto por minuto, e nada para recusas normais", () => {
    expect(registrarErroContido("mesa", new Error("x", { cause: new ServerError(4002, "cheia") }), "onJoin")).toBe(false);
    expect(logs).toEqual([]);
    for (let i = 0; i < LOGS_POR_MINUTO * 3; i++) registrarErroContido("mesa", new Error("conteúdo", { cause: new TypeError("conteúdo") }), "onMessage", 1_000);
    expect(logs).toHaveLength(LOGS_POR_MINUTO);
    expect(logs[0]).toBe("[mesa] erro contido em onMessage: TypeError");
    expect(logs.join()).not.toContain("conteúdo");
    // A conferência do deploy e o monitor procuram estes termos no log: um erro contido não é um deles.
    expect(logs.join()).not.toMatch(/unhandled|uncaught|EADDRINUSE|FATAL/i);
    registrarErroContido("mesa", "texto solto", "onMessage", 62_000);
    expect(logs.at(-1)).toBe("[mesa] erro contido em onMessage: erro");
  });
});
