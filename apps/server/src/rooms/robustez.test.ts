// ROBUSTEZ DAS SALAS — Colyseus real. O que um cliente manda, ou uma falha do sistema, nunca derruba as
// outras salas, não congela a mesa, não rende vantagem e não mostra as cartas de dois assentos.
import cryptoDoNode from "node:crypto";
import { syncBuiltinESMExports } from "node:module";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { boot, type ColyseusTestServer } from "@colyseus/testing";
import { CloseCode, ServerError, matchMaker } from "colyseus";
import { cardId, legalCardsFor, type PlayerView, type Seat } from "@king/engine";
import { configurarVerificador, restaurarVerificador } from "../auth/identidade.js";
import { configurarTempos, restaurarTempos } from "../match/tempos.js";
import { configurarProgresso, restaurarProgresso } from "../progresso/servico.js";
import { TAMANHO_DO_ACTION_ID } from "../match/autoridade.js";
import { CODIGO, PROTOCOL_VERSION, type AcaoAutomatica, type AcaoRecusada, type AtualizacaoDeEstado, type BoasVindas } from "../protocol/index.js";
import { servidor } from "../app.js";
import { AVATARES } from "./identidade.js";
import { LOGS_POR_MINUTO, MENSAGENS_POR_SEGUNDO, registrarErroContido, reiniciarRegistroDeErros } from "./contencao.js";
import { NOVAS_TENTATIVAS, type KingRoom } from "./KingRoom.js";
import { configurarCapacidade, restaurarCapacidade, type TorneioRoom } from "./TorneioRoom.js";
import { depositarMesa } from "../torneio/mesasDoTorneio.js";
import { LIMITES_DO_TORNEIO, restaurarLimites, temHumano } from "../torneio/coordenador.js";
import { Participante, ate, criarEmissor, type ClienteSdk, type Emissor, type SalaSdk } from "../torneio/apoioDeTeste.js";

let emissor: Emissor;
let colyseus: ColyseusTestServer;
const randomIntReal = cryptoDoNode.randomInt;
const randomUUIDReal = cryptoDoNode.randomUUID;
/**
 * Falha (ou conserta) o gerador do sistema para TODO o servidor, pelo mesmo import que a produção usa.
 * Uma função diz, a cada sorteio, se ele falha: assim o instante da falha não depende de relógio.
 */
function gerador(falha: boolean | (() => boolean)): void {
  const falhar = typeof falha === "function" ? falha : () => falha;
  (cryptoDoNode as { randomInt: unknown }).randomInt = (n: number) => {
    if (falhar()) throw new Error("gerador indisponível");
    return randomIntReal(n);
  };
  syncBuiltinESMExports();
}
function geradorDeIds(falha: boolean): void {
  (cryptoDoNode as { randomUUID: unknown }).randomUUID = falha ? () => { throw new Error("gerador indisponível"); } : randomUUIDReal;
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
  geradorDeIds(false);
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
  automaticas: AcaoAutomatica[]; versao: number;
}
async function conta(): Promise<{ sub: string; token: string }> {
  const sub = `00000000-0000-4000-a000-${String(++contas).padStart(12, "0")}`;
  return { sub, token: await emissor.token(sub) };
}
function escutar(sala: SalaSdk, c: { sub: string; token: string }): Pessoa {
  // sem reconexão automática do SDK: cada teste controla a própria queda
  const r = (sala as unknown as { reconnection?: { enabled: boolean } }).reconnection;
  if (r) r.enabled = false;
  const p: Pessoa = { ...c, sala, saiu: null, view: null, visoes: 0, voce: null, recusas: [], automaticas: [], versao: 0 };
  sala.onMessage("SERVER_WELCOME", (m: BoasVindas) => { p.voce = m.you; });
  sala.onMessage("STATE_UPDATE", (m: AtualizacaoDeEstado) => { p.view = m.view; p.versao = m.stateVersion; p.visoes++; });
  sala.onMessage("ACTION_REJECTED", (m: AcaoRecusada) => { p.recusas.push(m); });
  for (const t of ["PLAYER_JOINED", "PLAYER_LEFT", "PLAYER_CONNECTION", "READY_STATE", "TURN_CLOCK", "SERVER_ERROR"]) sala.onMessage(t, () => {});
  sala.onMessage("AUTO_ACTION", (m: AcaoAutomatica) => { p.automaticas.push(m); });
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

describe("mensagem que a sala não conhece", () => {
  it("curta, longa ou binária, em sala comum e no torneio: só aquela conexão é afetada; o resto segue", async () => {
    const outra = await iniciada();
    for (const tipo of ["desconhecida", "constructor", "x".repeat(400), "ã".repeat(300)]) {
      for (const binaria of [false, true]) {
        const c = await conta();
        const s = escutar(await sdk().create("king", opcoes(c, 0)) as SalaSdk, c);
        await ate(() => s.voce !== null, 5_000, "sentada");
        if (binaria) (s.sala as unknown as { sendBytes(t: string, b: Uint8Array): void }).sendBytes(tipo, new Uint8Array([1, 2, 3]));
        else s.sala.send(tipo, { a: 1 });
        await ate(() => s.saiu !== null, 5_000, `conexão fechada (${tipo.slice(0, 12)}, binária: ${binaria})`);
      }
    }
    const c = await conta();
    const h = new Participante(sdk(), c.sub, c.token, "T");
    const codigo = await h.criar("mini16");
    h.sala!.send("x".repeat(400), {});
    await ate(() => h.recusas.some((r) => r.code === "INVALID_MESSAGE"), 5_000, "o torneio recusa, com texto fixo");
    expect(JSON.stringify(h.recusas)).not.toContain("xxxx");
    expect(matchMaker.getLocalRoomById(codigo)).toBeDefined();
    expect(outra.gente.every((p) => p.saiu === null)).toBe(true);
    await salaNovaFunciona();
  }, 60_000);

  it("um erro na leitura das mensagens fecha só aquela conexão, e o limite por segundo vale nas duas salas", async () => {
    const { room, gente } = await iniciada();
    const eventos = (room as unknown as { onMessageEvents: { emit(...a: unknown[]): void } }).onMessageEvents;
    vi.spyOn(eventos, "emit").mockImplementationOnce(() => { throw new TypeError("conteúdo"); });
    gente[3].sala.send("CLIENT_PLAY_CARD", { actionId: "a", cardId: "A-spades" });
    await ate(() => gente[3].saiu !== null, 5_000, "conexão fechada");
    expect(logs).toEqual(["[mesa] erro contido em mensagem: TypeError"]);
    expect(gente.slice(0, 3).every((p) => p.saiu === null)).toBe(true);
    const credencial = gente[2].voce!.recoveryToken;
    for (let i = 0; i < MENSAGENS_POR_SEGUNDO + 30; i++) gente[2].sala.send("CLIENT_PLAY_CARD", { actionId: `r${i}`, cardId: "x" });
    await ate(() => gente[2].saiu !== null, 5_000, "excesso de mensagens");
    expect(gente[2].recusas.length).toBeLessThanOrEqual(MENSAGENS_POR_SEGUNDO);
    expect(gente.slice(0, 2).every((p) => p.saiu === null)).toBe(true);
    // A conexão foi fechada de verdade: a volta é a de qualquer queda, no mesmo assento.
    const volta = escutar(await sdk().reconnect(credencial) as SalaSdk, gente[2]);
    await ate(() => volta.voce?.seat === 2 && room.state.seats[2].connected, 5_000, "voltou ao próprio assento");
    const c = await conta();
    const h = new Participante(sdk(), c.sub, c.token, "L");
    await h.criar("mini16");
    for (let i = 0; i < MENSAGENS_POR_SEGUNDO + 30; i++) h.sala!.send("TORNEIO_CONFIRMAR", { confirmado: true });
    await ate(() => h.saiu !== null, 5_000, "excesso no torneio");
  }, 60_000);

  it("apelido que não é texto não vira erro: a pessoa entra com o nome padrão", async () => {
    const c = await conta();
    const s = escutar(await sdk().create("king", { ...opcoes(c, 0), nick: { a: 1 } }) as SalaSdk, c);
    await ate(() => s.voce !== null, 5_000, "sentada");
    const room = matchMaker.getLocalRoomById(s.sala.roomId) as unknown as KingRoom;
    expect(room.state.seats[0].nick).toBe("Jogador 1");
    expect(logs).toEqual([]);
  }, 30_000);
});

describe("uma publicação que falha no meio", () => {
  it("a sala se retoma sozinha: todos recebem a jogada, e o relógio volta a andar", async () => {
    configurarTempos({ turno: 400, primeiraJogadaExtra: 0 });
    const { room, gente } = await iniciada();
    await ate(() => estado(room).hand!.currentTrick.length >= 1, 5_000, "o relógio anda");
    configurarTempos({ turno: 3_600_000 });
    const versao = () => room.autoridadeDaPartida().stateVersion;
    const alvo = room.clients[1] as unknown as { send(t: string, m: unknown): void };
    const envioReal = alvo.send.bind(alvo);
    let falhas = 0;
    alvo.send = (t, m) => {
      if (t === "STATE_UPDATE" && falhas === 0) { falhas++; throw new RangeError("envio"); }
      envioReal(t, m);
    };
    await ate(() => falhas === 1, 5_000, "a publicação falhou");
    const depois = versao();
    // Sem nenhuma jogada nova (o prazo é de 1 h), todos recebem a que tinha ficado pela metade.
    await ate(() => gente.every((p) => p.versao === depois), 4_000, "estado reenviado a todos");
    expect(versao()).toBe(depois);
    configurarTempos({ turno: 200 });
    const vez = estado(room).hand!.turn!;
    const carta = legalCardsFor(estado(room), vez)[0];
    gente[vez].sala.send("CLIENT_PLAY_CARD", { actionId: "segue", cardId: cardId(carta) });
    await ate(() => versao() > depois, 8_000, "a partida segue depois da retomada");
    await ate(() => gente.every((p) => p.view!.hand!.completedTricks.length === estado(room).hand!.completedTricks.length), 5_000, "todos em dia");
    expect(logs.length).toBe(1);
    expect(gente.every((p) => p.saiu === null)).toBe(true);
  }, 60_000);
});

describe("assento vago com a partida em curso", () => {
  it("quem sai de vez não para a partida: o servidor joga e pede a próxima mão pelo lugar, até alguém sentar", async () => {
    configurarTempos({ turno: 60, trunfo: 60, autoReadyDesconectado: 50 });
    const { room, gente, codigo } = await iniciada();
    await gente[1].sala.leave(true);
    await ate(() => room.state.seats[1].playerId === "", 5_000, "lugar vago");
    await ate(() => estado(room).hand!.completedTricks.some((t) => t.cards.some((c) => c.seat === 1)), 10_000, "o lugar vago joga");
    await ate(() => gente[0].automaticas.some((x) => x.seat === 1 && x.tipo !== "READY" && x.assistido), 5_000, "a ação do servidor pelo lugar vago é avisada como assistida");
    await ate(() => estado(room).hand!.handScores !== null || estado(room).handNumber > 1, 30_000, "fim da mão 1");
    for (const i of [0, 2, 3]) gente[i].sala.send("CLIENT_READY_NEXT_HAND", { actionId: `p${i}` });
    await ate(() => estado(room).handNumber === 2, 10_000, "mão 2 sem o quarto jogador");
    // Alguém senta: volta a decidir com o prazo cheio, e o servidor para de jogar por esse lugar.
    configurarTempos({ turno: 3_600_000, trunfo: 3_600_000 });
    const nova = await entrar(codigo, 1);
    await ate(() => nova.voce?.seat === 1, 5_000, "substituta sentada");
    await ate(() => estado(room).hand!.turn !== null, 5_000, "vez definida");
    const antes = nova.automaticas.filter((x) => x.seat === 1).length;
    await new Promise((r) => setTimeout(r, 400));
    expect(nova.automaticas.filter((x) => x.seat === 1)).toHaveLength(antes);
    expect(room.state.seats[1].playerId).toBe(nova.sub);
  }, 90_000);
});

describe("sala comum sem ninguém conectado", () => {
  it("um caiu e os outros saíram de vez: a sala acaba no prazo, o código é liberado e nada vai ao progresso", async () => {
    const enviados: unknown[] = [];
    configurarProgresso({ estado: "closed", partidaEncerrada: (p) => { enviados.push(p); } });
    configurarTempos({ turno: 100, salaOrfa: 400 });
    const { room, gente, codigo } = await iniciada();
    await gente[0].sala.leave(false);
    await ate(() => !room.state.seats[0].connected, 5_000, "queda");
    for (const p of gente.slice(1)) await p.sala.leave(true);
    await ate(() => matchMaker.getLocalRoomById(codigo) === undefined, 5_000, "sala encerrada no prazo");
    await new Promise((r) => setTimeout(r, 300));
    expect(enviados).toEqual([]);
    restaurarProgresso();
  }, 60_000);

  it("se alguém voltar antes do prazo, a partida continua", async () => {
    configurarTempos({ salaOrfa: 1_000 });
    const { room, gente, codigo } = await iniciada();
    const credencial = gente[0].voce!.recoveryToken;
    await gente[0].sala.leave(false);
    await ate(() => !room.state.seats[0].connected, 5_000, "queda");
    for (const p of gente.slice(1)) await p.sala.leave(true);
    await ate(() => room.clients.length === 0, 5_000, "sala vazia");
    const volta = escutar(await sdk().reconnect(credencial) as SalaSdk, gente[0]);
    await ate(() => volta.view !== null, 5_000, "voltou");
    await new Promise((r) => setTimeout(r, 1_300));
    expect(matchMaker.getLocalRoomById(codigo)).toBeDefined();
    expect(volta.saiu).toBeNull();
  }, 60_000);
});

describe("ações automáticas do servidor", () => {
  it("desfazer o pronto automático não congela a mesa: no prazo seguinte, o servidor pede de novo", async () => {
    configurarTempos({ turno: 5, trunfo: 5, autoReadyConectado: 700, autoReadyDesconectado: 100 });
    const { room, gente } = await iniciada();
    await ate(() => estado(room).hand!.handScores !== null, 30_000, "fim da mão 1");
    configurarTempos({ turno: 3_600_000, trunfo: 3_600_000 });
    const x = gente[0];
    const credencial = x.voce!.recoveryToken;
    await x.sala.leave(false);
    await ate(() => room.autoridadeDaPartida().prontos.includes(0), 3_000, "pronto automático de quem caiu");
    const volta = escutar(await sdk().reconnect(credencial) as SalaSdk, x);
    await ate(() => room.state.seats[0].connected, 3_000, "voltou");
    volta.sala.send("CLIENT_READY_NEXT_HAND", { actionId: "desfaz", ready: false });
    await ate(() => !room.autoridadeDaPartida().prontos.includes(0), 3_000, "desfez");
    for (const i of [1, 2]) gente[i].sala.send("CLIENT_READY_NEXT_HAND", { actionId: `p${i}` });
    await ate(() => estado(room).handNumber === 2, 5_000, "mão 2 pelo prazo de quem está conectado");
    expect(gente[1].automaticas.filter((a) => a.tipo === "READY" && a.seat === 0).length).toBeLessThanOrEqual(2); // sem laço
  }, 60_000);

  it("desfazer o pronto ANTES do piso do Placar, com os quatro prontos: a mão avança no prazo automático, sem outro gesto", async () => {
    configurarTempos({ turno: 5, trunfo: 5, pisoDoPlacar: 1_200, autoReadyConectado: 2_000 });
    const { room, gente } = await iniciada();
    await ate(() => estado(room).hand!.handScores !== null, 30_000, "fim da mão 1");
    const fim = Date.now();
    configurarTempos({ turno: 3_600_000, trunfo: 3_600_000 });
    for (const [i, p] of gente.entries()) p.sala.send("CLIENT_READY_NEXT_HAND", { actionId: `p${i}` });
    await ate(() => room.autoridadeDaPartida().prontos.length === 4, 1_000, "os quatro prontos antes do piso");
    gente[2].sala.send("CLIENT_READY_NEXT_HAND", { actionId: "desfaz", ready: false });
    await ate(() => room.autoridadeDaPartida().prontos.length === 3, 1_000, "desfez antes do piso");
    expect(Date.now() - fim).toBeLessThan(1_200);
    await ate(() => estado(room).handNumber === 2, 4_000, "mão 2 no prazo automático");
    expect(Date.now() - fim).toBeGreaterThanOrEqual(1_900); // desfazer não antecipou nem esticou o prazo dele
    expect(Date.now() - fim).toBeLessThan(3_500);
  }, 60_000);

  it("o mesmo numa mesa de torneio com um humano e três bots", async () => {
    const a = await conta();
    const bilhete = depositarMesa({
      torneioId: "t", mesaId: "f0m3", chave: "k",
      assentos: [a.sub, null, null, null].map((playerId, i) => ({ playerId, nick: `N${i}`, avatar: AVATARES[i] })),
      aoTerminar: () => {}, aoPerder: () => {},
    });
    configurarTempos({ turno: 5, trunfo: 5, cortesiaDoBotNoTorneio: 1, pisoDoPlacar: 1_200, autoReadyConectado: 2_000 });
    const { roomId } = await matchMaker.createRoom("king", { mesaDoTorneio: bilhete });
    const room = matchMaker.getLocalRoomById(roomId) as unknown as KingRoom;
    const ana = await entrar(roomId, 0, a);
    await ate(() => ana.view !== null && estado(room).hand!.handScores !== null, 30_000, "fim da mão 1");
    configurarTempos({ turno: 3_600_000, trunfo: 3_600_000 });
    ana.sala.send("CLIENT_READY_NEXT_HAND", { actionId: "p" });
    await ate(() => room.autoridadeDaPartida().prontos.length === 4, 1_000, "os quatro prontos antes do piso");
    ana.sala.send("CLIENT_READY_NEXT_HAND", { actionId: "desfaz", ready: false });
    await ate(() => !room.autoridadeDaPartida().prontos.includes(0), 1_000, "desfez antes do piso");
    await ate(() => estado(room).handNumber === 2, 4_000, "mão 2 sem outro gesto");
  }, 60_000);

  it("desfazer o pronto durante uma falha do gerador também não congela", async () => {
    // O pronto automático dos quatro JÁ disparou quando o gerador falha: não sobra outro temporizador.
    configurarTempos({ turno: 5, trunfo: 5, autoReadyConectado: 600 });
    const { room, gente } = await iniciada();
    await ate(() => estado(room).hand!.handScores !== null, 30_000, "fim da mão 1");
    configurarTempos({ turno: 3_600_000, trunfo: 3_600_000 });
    gerador(true);
    await ate(() => logs.length === 1, 5_000, "falha contida");
    gente[1].sala.send("CLIENT_READY_NEXT_HAND", { actionId: "desfaz", ready: false });
    await ate(() => room.autoridadeDaPartida().prontos.length === 3, 1_000, "desfez");
    gerador(false);
    await ate(() => estado(room).handNumber === 2, 6_000, "mão 2 sem outro gesto");
  }, 60_000);

  it("nenhum id escolhido por um jogador impede o servidor de jogar por ele", async () => {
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

  it("insistir durante a falha não antecipa nem multiplica as tentativas", async () => {
    configurarTempos({ turno: 5, trunfo: 5 });
    const { room, gente } = await iniciada();
    await ate(() => estado(room).hand!.handScores !== null, 30_000, "fim da mão 1");
    gerador(true);
    const t0 = Date.now();
    for (const q of gente) q.sala.send("CLIENT_READY_NEXT_HAND", { actionId: `p-${q.sub}` });
    await ate(() => logs.length === 1, 3_000, "1ª falha");
    for (let i = 0; i < 40; i++) gente[i % 4].sala.send("CLIENT_READY_NEXT_HAND", { actionId: `de-novo-${i}` });
    await new Promise((r) => setTimeout(r, 500));
    expect(logs).toHaveLength(1);
    await ate(() => logs.length === 3, 5_000, "3ª falha");
    expect(Date.now() - t0).toBeGreaterThanOrEqual(2 * NOVAS_TENTATIVAS.esperaMs - 100);
    expect(gente.every((p) => p.saiu === null)).toBe(true);
    gerador(false);
    await ate(() => estado(room).handNumber === 2, 5_000, "mão 2");
  }, 60_000);

  it("numa mesa de torneio, no limite: avisa a perda UMA vez e só essa sala se desfaz", async () => {
    let perdida = 0;
    gerador(true);
    const bilhete = depositarMesa({
      torneioId: "t", mesaId: "f0m2", chave: "k",
      assentos: [1, 2, 3, 4].map((i) => ({ playerId: i === 1 ? "00000000-0000-4000-a000-00000000ffff" : null, nick: `N${i}`, avatar: AVATARES[i] })),
      aoTerminar: () => {}, aoPerder: () => { perdida++; },
    });
    const { roomId } = await matchMaker.createRoom("king", { mesaDoTorneio: bilhete });
    await ate(() => perdida > 0, 15_000, "mesa perdida no limite");
    await ate(() => matchMaker.getLocalRoomById(roomId) === undefined, 5_000, "sala encerrada");
    await new Promise((r) => setTimeout(r, 300));
    expect(perdida).toBe(1);
    expect(logs).toHaveLength(NOVAS_TENTATIVAS.vezes + 1);
    gerador(false);
    await salaNovaFunciona();
  }, 60_000);

  it("se as mesas do torneio não puderem ser abertas, ele fica de pé e a ronda as abre depois", async () => {
    configurarCapacidade({ rondaMs: 200 });
    const { hs, codigo, torneio } = await lobbyDeDois();
    geradorDeIds(true);
    hs[0].sala!.send("TORNEIO_INICIAR", {});
    await ate(() => logs.some((l) => l === "[torneio] erro contido em abertura das mesas: Error"), 5_000, "abertura contida");
    expect(torneio().status).toBe("andamento");
    expect(torneio().mesas.every((m) => m.estado === "pendente" && m.tentativas === 0)).toBe(true);
    geradorDeIds(false);
    await ate(() => torneio().mesas.filter((m) => m.fase === 0).every((m) => m.tentativas === 1), 5_000, "a ronda abriu as mesas");
    expect(matchMaker.getLocalRoomById(codigo)).toBeDefined();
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

  async function lobbyDeDois() {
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
    return { hs, codigo, torneio: () => (matchMaker.getLocalRoomById(codigo) as unknown as TorneioRoom).torneioParaTeste() };
  }

  it("no torneio: mesa só de bots gasta as 3 tentativas, e ele é interrompido sem inventar resultado", async () => {
    const { hs, torneio } = await lobbyDeDois();

    // O sorteio da chave também falha: o torneio continua no lobby, inteiro, e o anfitrião tenta de novo.
    gerador(true);
    hs[0].sala!.send("TORNEIO_INICIAR", {});
    await ate(() => logs.includes("[torneio] erro contido em onMessage: Error"), 5_000, "início contido");
    expect(torneio()).toMatchObject({ status: "lobby", participantes: [], mesas: [], iniciadoEm: null });

    // O sorteio da chave passa (ainda é lobby); do início em diante, toda distribuição falha.
    gerador(() => torneio().status !== "lobby");
    hs[0].sala!.send("TORNEIO_INICIAR", {});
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

    // O Colyseus chama `onReconnect` por uma cópia feita na criação da sala: o que se observa é o efeito dele.
    const recusada = vi.fn();
    const clientes = room.clients as unknown as { push(c: { leave(code?: number): void; userData?: unknown }): number };
    const incluir = clientes.push.bind(clientes);
    clientes.push = (c) => {
      const sair = c.leave.bind(c);
      c.leave = (code) => { if (c.userData === undefined && code === CloseCode.CONSENTED) recusada(); sair(code); };
      return incluir(c);
    };
    const antiga = await sdk().reconnect(credencial).then((s) => escutar(s as SalaSdk, a), () => null);
    await ate(() => room.clients.length === 2, 5_000, "conexão antiga fechada");
    expect(recusada).toHaveBeenCalledTimes(1);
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

describe("o relógio da jogada não recomeça por causa de entradas e saídas", () => {
  const versao = (room: KingRoom) => room.autoridadeDaPartida().stateVersion;
  /** Ocupa um lugar vago, sem confirmar a entrada, e derruba a conexão. */
  async function entrarSemConfirmar(codigo: string, quem: { token: string }): Promise<void> {
    const cliente = sdk() as unknown as {
      consumeSeatReservation(r: unknown): Promise<unknown>; buildEndpoint(r: unknown, o: unknown): string;
    };
    const original = cliente.consumeSeatReservation;
    let reserva: { sessionId: string };
    cliente.consumeSeatReservation = async (r) => r;
    try { reserva = await sdk().joinById(codigo, opcoes(quem, 1)) as typeof reserva; } finally { cliente.consumeSeatReservation = original; }
    const ws = new WebSocket(cliente.buildEndpoint(reserva, { sessionId: reserva.sessionId }));
    await new Promise<void>((ok, erro) => { ws.onmessage = () => ok(); ws.onerror = () => erro(new Error("conexão")); });
    const fechou = new Promise<void>((ok) => { ws.onclose = () => ok(); });
    ws.close(4100);
    await fechou;
  }

  it("ocupar um lugar vago e cair sem confirmar, sem parar, não adia a jogada de ninguém", async () => {
    const { room, gente, codigo } = await iniciada();
    // Todos jogam pelo relógio. O lugar vago é de quem NÃO está na vez: a conta de fora tentaria adiar a vez de outro.
    configurarTempos({ turno: 1_500, trunfo: 1_500 });
    const vez = estado(room).hand!.turn ?? estado(room).hand!.awaitingTrumpFrom!;
    const vago = ((vez + 1) % 4) as Seat;
    if (estado(room).hand!.turn === vez) {
      gente[vez].sala.send("CLIENT_PLAY_CARD", { actionId: "abre", cardId: cardId(legalCardsFor(estado(room), vez)[0]) });
      await ate(() => estado(room).hand!.turn === vago, 5_000, "próxima vez, já com o prazo curto");
    }
    const daVez = estado(room).hand!.turn as Seat;
    const livre = ((daVez + 2) % 4) as Seat;
    const inicio = Date.now();
    const antes = versao(room);
    await gente[livre].sala.leave(true);
    await ate(() => room.state.seats[livre].playerId === "", 2_000, "lugar vago");
    const fora = await conta();
    let ciclos = 0;
    while (versao(room) === antes && Date.now() - inicio < 5_000) {
      await entrarSemConfirmar(codigo, fora);
      ciclos++;
      await ate(() => room.state.seats[livre].playerId === "", 2_000, "lugar liberado de novo");
    }
    expect(ciclos).toBeGreaterThanOrEqual(2); // a conta de fora agiu durante o prazo
    expect(versao(room)).toBeGreaterThan(antes);
    expect(Date.now() - inicio).toBeLessThan(3_500);
  }, 60_000);

  it.each([
    ["ainda conectada à mesa", true],
    ["fora da mesa", false],
  ])("no torneio, alternar ausência (%s) e volta não adia a própria jogada", async (_, conectada) => {
    const a = await conta();
    const bilhete = depositarMesa({
      torneioId: "t", mesaId: conectada ? "f0m5" : "f0m8", chave: "k",
      assentos: [a.sub, null, null, null].map((playerId, i) => ({ playerId, nick: `N${i}`, avatar: AVATARES[i] })),
      aoTerminar: () => {}, aoPerder: () => {},
    });
    // Conectada, vale o prazo da vez (1,5 s). Fora da mesa, a vez dela tem 1 h, e só a ausência a encurta (1 s).
    configurarTempos({ chegadaNaMesaDoTorneio: 5_000, ...(conectada ? { turno: 1_500, trunfo: 1_500 } : {}) });
    const { roomId } = await matchMaker.createRoom("king", { mesaDoTorneio: bilhete });
    const room = matchMaker.getLocalRoomById(roomId) as unknown as KingRoom;
    let ana = await entrar(roomId, 0, a);
    const minhaVez = () => room.partidaIniciada() && (estado(room).hand!.turn === 0 || estado(room).hand!.awaitingTrumpFrom === 0);
    await ate(minhaVez, 10_000, "a vez dela");
    configurarTempos({ cortesiaDoBot: 1_000, cortesiaDoBotNoTorneio: 1_000 });
    const antes = versao(room);
    const inicio = Date.now();
    let ciclos = 0;
    while (versao(room) === antes && Date.now() - inicio < 5_000) {
      if (!conectada) {
        await ana.sala.leave(true);
        await ate(() => !room.state.seats[0].connected, 2_000, "fora da mesa");
      }
      room.assistirNoTorneio(a.sub);
      ana = await entrar(roomId, 0, a); // voltar pela conta desfaz a ausência
      ciclos++;
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(ciclos).toBeGreaterThanOrEqual(2);
    expect(versao(room)).toBeGreaterThan(antes);
    expect(Date.now() - inicio).toBeGreaterThanOrEqual(800); // o prazo não ficou menor que o previsto
    expect(Date.now() - inicio).toBeLessThan(3_000);
  }, 60_000);

  it("no torneio, avisar a ausência ainda conectada e SÓ DEPOIS sair da mesa passa a jogada ao prazo curto", async () => {
    for (const consentida of [true, false]) {
      const a = await conta();
      const bilhete = depositarMesa({
        torneioId: "t", mesaId: consentida ? "f0m9" : "f0m10", chave: "k",
        assentos: [a.sub, null, null, null].map((playerId, i) => ({ playerId, nick: `N${i}`, avatar: AVATARES[i] })),
        aoTerminar: () => {}, aoPerder: () => {},
      });
      configurarTempos({ chegadaNaMesaDoTorneio: 5_000, cortesiaDoBot: 1, cortesiaDoBotNoTorneio: 1 });
      const { roomId } = await matchMaker.createRoom("king", { mesaDoTorneio: bilhete });
      const room = matchMaker.getLocalRoomById(roomId) as unknown as KingRoom;
      const ana = await entrar(roomId, 0, a);
      await ate(() => room.partidaIniciada() && (estado(room).hand!.turn === 0 || estado(room).hand!.awaitingTrumpFrom === 0), 10_000, "a vez dela, com 1 h");
      configurarTempos({ cortesiaDoBot: 300, cortesiaDoBotNoTorneio: 300 });
      const antes = versao(room);
      room.assistirNoTorneio(a.sub);
      await new Promise((r) => setTimeout(r, 500));
      expect(versao(room)).toBe(antes); // ainda conectada: a vez continua dela
      if (consentida) await ana.sala.leave(true); else ana.sala.connection.close(4100);
      await ate(() => versao(room) > antes, 3_000, `o servidor joga logo (saída consentida: ${consentida})`);
    }
  }, 60_000);

  it("quem sai de vez no Placar com os quatro prontos não atrasa a próxima mão", async () => {
    configurarTempos({ turno: 5, trunfo: 5, pisoDoPlacar: 1_500, autoReadyDesconectado: 8_000 });
    const { room, gente } = await iniciada();
    await ate(() => estado(room).hand!.handScores !== null, 30_000, "fim da mão 1");
    const fim = Date.now();
    configurarTempos({ turno: 3_600_000, trunfo: 3_600_000 });
    for (const [i, p] of gente.entries()) p.sala.send("CLIENT_READY_NEXT_HAND", { actionId: `p${i}` });
    await ate(() => room.autoridadeDaPartida().prontos.length === 4, 1_200, "os quatro prontos antes do piso");
    await gente[3].sala.leave(true);
    await ate(() => room.state.seats[3].playerId === "", 1_000, "saiu de vez");
    expect(estado(room).handNumber).toBe(1); // a saída foi ANTES do piso
    await ate(() => estado(room).handNumber === 2, 5_000, "mão 2 no piso do Placar");
    expect(Date.now() - fim).toBeGreaterThanOrEqual(1_000); // o piso continua valendo
  }, 60_000);

  it("um pronto repetido não conta como gesto no torneio nem rearma a jogada", async () => {
    const a = await conta();
    let gestos = 0;
    const bilhete = depositarMesa({
      torneioId: "t", mesaId: "f0m6", chave: "k",
      assentos: [a.sub, null, null, null].map((playerId, i) => ({ playerId, nick: `N${i}`, avatar: AVATARES[i] })),
      aoTerminar: () => {}, aoPerder: () => {}, aoGestoHumano: () => { gestos++; },
    });
    configurarTempos({ turno: 5, trunfo: 5 });
    const { roomId } = await matchMaker.createRoom("king", { mesaDoTorneio: bilhete });
    const room = matchMaker.getLocalRoomById(roomId) as unknown as KingRoom;
    const ana = await entrar(roomId, 0, a);
    await ate(() => room.partidaIniciada() && estado(room).hand!.handScores !== null, 30_000, "fim da mão 1");
    configurarTempos({ turno: 1_500, trunfo: 1_500 });
    ana.sala.send("CLIENT_READY_NEXT_HAND", { actionId: "desfaz", ready: false });
    ana.sala.send("CLIENT_READY_NEXT_HAND", { actionId: "pronto" });
    await ate(() => estado(room).handNumber === 2, 5_000, "mão 2");
    expect(gestos).toBe(2);
    await ate(() => estado(room).hand!.turn === 0 || estado(room).hand!.awaitingTrumpFrom === 0, 10_000, "a vez dela");
    const antes = versao(room);
    const inicio = Date.now();
    while (versao(room) === antes && Date.now() - inicio < 4_000) {
      ana.sala.send("CLIENT_READY_NEXT_HAND", { actionId: "desfaz", ready: false });
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(gestos).toBe(2);
    expect(versao(room)).toBeGreaterThan(antes);
    expect(Date.now() - inicio).toBeLessThan(3_000);
  }, 60_000);

  it("quem sai de vez no Placar passa a contar com o prazo curto, na sala comum e no torneio", async () => {
    configurarTempos({ turno: 5, trunfo: 5, autoReadyDesconectado: 600 });
    const { room, gente } = await iniciada();
    await ate(() => estado(room).hand!.handScores !== null, 30_000, "fim da mão 1");
    configurarTempos({ turno: 3_600_000, trunfo: 3_600_000 });
    for (const i of [0, 1, 2]) gente[i].sala.send("CLIENT_READY_NEXT_HAND", { actionId: `p${i}` });
    await ate(() => room.autoridadeDaPartida().prontos.length === 3, 3_000, "três prontos");
    await gente[3].sala.leave(true);
    await ate(() => estado(room).handNumber === 2, 4_000, "mão 2 sem esperar o prazo de quem está conectado");

    const [a, b] = [await conta(), await conta()];
    const bilhete = depositarMesa({
      torneioId: "t", mesaId: "f0m7", chave: "k",
      assentos: [a.sub, b.sub, null, null].map((playerId, i) => ({ playerId, nick: `N${i}`, avatar: AVATARES[i] })),
      aoTerminar: () => {}, aoPerder: () => {},
    });
    configurarTempos({ turno: 5, trunfo: 5, chegadaNaMesaDoTorneio: 5_000 });
    const { roomId } = await matchMaker.createRoom("king", { mesaDoTorneio: bilhete });
    const mesa = matchMaker.getLocalRoomById(roomId) as unknown as KingRoom;
    const ana = await entrar(roomId, 0, a);
    const bia = await entrar(roomId, 1, b);
    await ate(() => mesa.partidaIniciada() && estado(mesa).hand!.handScores !== null, 30_000, "fim da mão 1 no torneio");
    configurarTempos({ turno: 3_600_000, trunfo: 3_600_000 });
    ana.sala.send("CLIENT_READY_NEXT_HAND", { actionId: "p" });
    await ate(() => mesa.autoridadeDaPartida().prontos.includes(0), 3_000, "Ana pronta");
    await bia.sala.leave(true);
    await ate(() => estado(mesa).handNumber === 2, 4_000, "mão 2 no torneio");
  }, 90_000);

  it("uma falha contida no lobby não impede o início: quem ficar pronto enquanto a sala se retoma não espera para sempre", async () => {
    const { room, gente } = await sala4();
    for (const i of [0, 1, 2]) gente[i].sala.send("CLIENT_SET_READY", { ready: true });
    await ate(() => room.state.seats.filter((x) => x.ready).length === 3, 3_000, "três prontos");
    room.onUncaughtException(new Error("temporizador"), "setTimeout"); // a sala agenda a própria retomada
    gente[3].sala.send("CLIENT_SET_READY", { ready: true });
    await ate(() => room.state.seats.every((x) => x.ready), 3_000, "os quatro prontos durante a espera");
    expect(room.partidaIniciada()).toBe(false);
    await ate(() => gente.every((p) => p.view !== null), 5_000, "a partida começou sozinha");
  }, 30_000);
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
