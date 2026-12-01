// A PARTIDA COM AMIGOS E QUEM SAI DELA (01/12/2026), no servidor real, com contas verificadas (ES256):
//   • as NOTÍCIAS (ausência, queda, volta e abandono), pelo nome, uma vez e só para os outros;
//   • o ABANDONO, que entrega o lugar a um bot na hora, sem mudar cartas, pontos, mão ou vez;
//   • o LUGAR GUARDADO de quem não abandonou, e a partida que vai até o fim com uma pessoa só.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { boot, type ColyseusTestServer } from "@colyseus/testing";
import { CloseCode, matchMaker } from "colyseus";
import { cardId, legalCardsFor, type PlayerView, type Seat } from "@king/engine";
import { configurarVerificador, restaurarVerificador } from "../auth/identidade.js";
import { configurarTempos, restaurarTempos } from "../match/tempos.js";
import { configurarProgresso, restaurarProgresso } from "../progresso/servico.js";
import { resultadoParaCredito, participou, type PartidaEncerrada } from "../progresso/resultado.js";
import {
  CODIGO, FECHAMENTO_POR_AUSENCIA, PROTOCOL_VERSION, type AcaoAutomatica, type AtualizacaoDeEstado, type BoasVindas,
  type PresencaNaMesa,
} from "../protocol/index.js";
import { servidor } from "../app.js";
import { AVATARES } from "./identidade.js";
import type { KingRoom } from "./KingRoom.js";
import { depositarMesa } from "../torneio/mesasDoTorneio.js";
import { ate, criarEmissor, type ClienteSdk, type Emissor, type SalaSdk } from "../torneio/apoioDeTeste.js";

const HORA = 3_600_000;
/** O aviso de queda, encurtado: dá para ver a espera e a folga sem esperar 3 s. */
const AVISO = 300;
let emissor: Emissor;
let colyseus: ColyseusTestServer;
let enviadas: PartidaEncerrada[];

beforeAll(async () => {
  emissor = await criarEmissor();
  colyseus = await boot(servidor);
});
afterAll(async () => {
  await colyseus.shutdown();
  await emissor.fechar();
});
beforeEach(() => {
  configurarVerificador(emissor.verificador);
  configurarTempos({
    pisoDoPlacar: 1, pisoDoPlacarDoRei: 1, aberturaDaUltimaMao: 0, primeiraJogadaExtra: 0, passoDaApresentacao: 0,
    leituraDaVaza: 0, leituraDaVazaCastigo: 0, leituraDaVazaKing: 0, fimDeMao: 0,
    turno: HORA, trunfo: HORA, autoReadyConectado: HORA, autoReadyDesconectado: HORA, cortesiaDoBot: HORA,
    avisoDeQueda: AVISO,
  });
  enviadas = [];
  configurarProgresso({ estado: "closed", partidaEncerrada: (p) => { enviadas.push(p); } });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(matchMaker.disconnectAll());
  restaurarTempos();
  restaurarProgresso();
  restaurarVerificador();
  await colyseus.cleanup();
});

interface Pessoa {
  sub: string; token: string; nick: string; sala: SalaSdk; view: PlayerView | null; voce: BoasVindas["you"] | null;
  noticias: PresencaNaMesa[]; automaticas: AcaoAutomatica[]; saiu: number | null;
}
const sdk = () => colyseus.sdk as unknown as ClienteSdk;
let contas = 0;
async function conta(): Promise<{ sub: string; token: string }> {
  const sub = `00000000-0000-4000-b000-${String(++contas).padStart(12, "0")}`;
  return { sub, token: await emissor.token(sub) };
}
/** `recebidas` continua a mesma lista depois de uma volta: assim uma notícia repetida aparece. */
function ligar(p: Pessoa, sala: SalaSdk): Pessoa {
  const r = (sala as unknown as { reconnection?: { enabled: boolean } }).reconnection;
  if (r) r.enabled = false; // cada teste controla a própria queda
  Object.assign(p, { sala, view: null, voce: null, saiu: null });
  sala.onMessage("SERVER_WELCOME", (m: BoasVindas) => { p.voce = m.you; });
  sala.onMessage("STATE_UPDATE", (m: AtualizacaoDeEstado) => { p.view = m.view; });
  sala.onMessage("PLAYER_PRESENCE", (m: PresencaNaMesa) => { p.noticias.push(m); });
  sala.onMessage("AUTO_ACTION", (m: AcaoAutomatica) => { p.automaticas.push(m); });
  sala.onLeave((c) => { p.saiu = c; });
  return p;
}
const NOMES = ["Ana", "Beto", "Caio", "Duda"];
const opcoes = (p: { token: string }, i: number) =>
  ({ protocolVersion: PROTOCOL_VERSION, accessToken: p.token, nick: NOMES[i] ?? `P${i}`, avatar: AVATARES[i] });
const nova = (c: { sub: string; token: string }, i: number): Pessoa =>
  ({ ...c, nick: NOMES[i] ?? `P${i}`, sala: null as never, view: null, voce: null, noticias: [], automaticas: [], saiu: null });

/** Uma partida em curso com `humanos` pessoas (nos primeiros assentos) e bots no resto. */
async function partida(humanos: number): Promise<{ room: KingRoom; gente: Pessoa[]; codigo: string }> {
  const gente: Pessoa[] = [];
  const dona = nova(await conta(), 0);
  gente.push(ligar(dona, await sdk().create("king", opcoes(dona, 0)) as SalaSdk));
  const codigo = dona.sala.roomId;
  for (let i = 1; i < humanos; i++) {
    const p = nova(await conta(), i);
    gente.push(ligar(p, await sdk().joinById(codigo, opcoes(p, i)) as SalaSdk));
  }
  await ate(() => gente.every((p) => p.voce !== null), 5_000, "boas-vindas");
  for (let s = humanos; s < 4; s++) dona.sala.send("CLIENT_ADD_BOT", { seat: s });
  const room = matchMaker.getLocalRoomById(codigo) as unknown as KingRoom;
  await ate(() => room.state.seats.every((a) => a.playerId !== ""), 5_000, "mesa completa");
  for (const p of gente) p.sala.send("CLIENT_SET_READY", { ready: true });
  await ate(() => gente.every((p) => p.view !== null), 5_000, "início");
  return { room, gente, codigo };
}
const motor = (room: KingRoom) => room.autoridadeDaPartida().estadoAutoritativo()!;
const versao = (room: KingRoom) => room.autoridadeDaPartida().stateVersion;
const pausa = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** O abandono confirmado pela pessoa: o pedido explícito e a saída, como o cliente faz. */
const abandonar = async (p: Pessoa): Promise<void> => { p.sala.send("CLIENT_ABANDON", {}); await p.sala.leave(true); };
const resumo = (p: Pessoa) => p.noticias.map((n) => `${n.tipo}:${n.nome}`);
async function voltar(p: Pessoa): Promise<void> {
  ligar(p, await sdk().reconnect(p.voce!.recoveryToken) as SalaSdk);
  await ate(() => p.view !== null, 5_000, `${p.nick} de volta`);
}
/**
 * Abre a conexão de uma reserva e a derruba SEM confirmar a entrada (o que acontece numa rede ruim). `aberta`
 * segura a conexão aceita por um tempo, ainda sem confirmar.
 */
async function semConfirmar(pedir: (c: ClienteSdk) => Promise<unknown>, token?: string, aberta = 0): Promise<void> {
  const cliente = sdk() as ClienteSdk & {
    consumeSeatReservation(r: unknown): Promise<unknown>; buildEndpoint(r: unknown, o: unknown): string;
  };
  const original = cliente.consumeSeatReservation;
  let reserva: { sessionId: string; reconnectionToken?: string };
  cliente.consumeSeatReservation = async (r) => r;
  try { reserva = await pedir(cliente) as typeof reserva; } finally { cliente.consumeSeatReservation = original; }
  const params: Record<string, string> = { sessionId: reserva.sessionId };
  if (token) params.reconnectionToken = token;
  const ws = new WebSocket(cliente.buildEndpoint(reserva, params));
  await new Promise<void>((ok, erro) => { ws.onmessage = () => ok(); ws.onerror = () => erro(new Error("conexão")); });
  const fechou = new Promise<void>((ok) => { ws.onclose = () => ok(); });
  if (aberta) await pausa(aberta);
  ws.close(3_999);
  await fechou;
}
/** As pessoas presentes jogam o que o motor permite e confirmam o Placar. Bots e ausentes: o servidor. */
async function jogar(room: KingRoom, presentes: () => Pessoa[], parar: () => boolean): Promise<void> {
  const fim = Date.now() + 120_000;
  let ultimo = "";
  while (!parar()) {
    if (Date.now() > fim) throw new Error(`a partida parou: mão ${motor(room).handNumber}, ${room.state.status}`);
    const h = motor(room).hand;
    const chave = `${versao(room)}:${room.autoridadeDaPartida().prontos.join()}`;
    if (h && room.state.status === "playing" && chave !== ultimo) {
      ultimo = chave;
      for (const p of presentes()) {
        const s = p.voce!.seat;
        if (h.handScores !== null) { if (!room.state.seats[s].ready) p.sala.send("CLIENT_READY_NEXT_HAND", { actionId: `r${s}:${h.handNumber}` }); }
        else if (h.awaitingTrumpFrom === s) p.sala.send("CLIENT_SELECT_TRUMP", { actionId: `t${versao(room)}`, trump: "hearts" });
        else if (h.awaitingTrumpFrom === null && h.turn === s) {
          p.sala.send("CLIENT_PLAY_CARD", { actionId: `c${versao(room)}`, cardId: cardId(legalCardsFor(motor(room), s)[0]) });
        }
      }
    }
    await pausa(2);
  }
}
/** O que o abandono não pode mudar: cartas, vaza, vazas fechadas, pontos, mão e vez. */
const doJogo = (room: KingRoom) => JSON.stringify(motor(room));

describe("abandono: um bot fica com o lugar", () => {
  it.each([2, 3, 4])("com %i pessoas, na vez de quem sai: nada do jogo muda, o bot joga e os outros são avisados uma vez", async (n) => {
    const { room, gente } = await partida(n);
    // anda até a vez de uma pessoa, com a mão já em curso
    configurarTempos({ cortesiaDoBot: 1 });
    const daVez = () => gente.find((p) => motor(room).hand?.turn === p.voce!.seat && motor(room).hand!.completedTricks.length >= 1);
    await jogar(room, () => gente, () => daVez() !== undefined);
    await pausa(50);
    configurarTempos({ cortesiaDoBot: 400 });
    const quem = daVez()!;
    const seat = quem.voce!.seat;
    const outros = gente.filter((p) => p !== quem);
    const antes = doJogo(room);
    const [v, partidaId, avatar] = [versao(room), room.autoridadeDaPartida().matchId, room.state.seats[seat].avatar];

    await abandonar(quem);
    await ate(() => room.state.seats[seat].bot, 5_000, "bot no lugar");
    expect(doJogo(room)).toBe(antes);
    expect(versao(room)).toBe(v);
    expect(room.autoridadeDaPartida().matchId).toBe(partidaId);
    expect(room.state.seats[seat]).toMatchObject({ nick: quem.nick, avatar, connected: true, assisted: false, host: false });
    expect(room.state.seats[seat].playerId).not.toBe(quem.sub);
    expect(room.state.status).toBe("playing");
    // a vez era dele, com 1 h de prazo: agora é a do bot, e a partida segue
    await ate(() => versao(room) > v, 5_000, "o bot joga");
    await pausa(AVISO + 200); // nem uma segunda notícia, nem "perdeu a conexão"
    for (const p of outros) expect(p.noticias).toEqual([{ tipo: "substituido", nome: quem.nick, seat, restaMs: null }]);
    expect(quem.noticias).toEqual([]);
  }, 60_000);

  it("não há volta: nem pela credencial, nem pelo código, nem em outro lugar; e mais ninguém entra no lugar", async () => {
    const { room, gente, codigo } = await partida(4);
    const [ana, beto] = gente;
    const credencial = beto.voce!.recoveryToken;
    await abandonar(beto);
    await ate(() => room.state.seats[1].bot, 5_000, "bot no lugar");
    await expect(sdk().reconnect(credencial)).rejects.toBeDefined();
    await expect(sdk().joinById(codigo, opcoes(beto, 1))).rejects.toMatchObject({ code: CODIGO.PARTIDA_ABANDONADA });
    const estranho = await conta();
    await expect(sdk().joinById(codigo, opcoes(estranho, 5))).rejects.toMatchObject({ code: CODIGO.SALA_CHEIA });
    expect(room.state.seats[1].bot).toBe(true);
    expect(room.clients).toHaveLength(3);
    expect(resumo(ana)).toEqual(["substituido:Beto"]);
  }, 30_000);

  it("o ANFITRIÃO abandona: o posto passa a uma PESSOA, e não ao bot", async () => {
    const { room, gente } = await partida(2);
    expect(room.state.seats[0].host).toBe(true);
    await abandonar(gente[0]);
    await ate(() => room.state.seats[0].bot, 5_000, "bot no lugar");
    expect(room.state.seats.map((a) => a.host)).toEqual([false, true, false, false]);
    expect(resumo(gente[1])).toEqual(["substituido:Ana"]);
  }, 30_000);

  it("no Placar: o bot já entra pronto, e o piso de leitura continua valendo", async () => {
    const { room, gente } = await partida(3);
    configurarTempos({ cortesiaDoBot: 1, pisoDoPlacar: 1_200 });
    await jogar(room, () => (motor(room).hand!.handScores === null ? gente : []), () => motor(room).hand!.handScores !== null);
    const fim = Date.now();
    for (const p of gente.slice(0, 2)) p.sala.send("CLIENT_READY_NEXT_HAND", { actionId: "pronto" });
    await ate(() => room.autoridadeDaPartida().prontos.length === 3, 1_000, "dois e o bot prontos");
    const pontos = JSON.stringify(motor(room).cumulative);
    await abandonar(gente[2]);
    await ate(() => room.autoridadeDaPartida().prontos.length === 4 || motor(room).handNumber === 2, 1_000, "o bot novo fica pronto");
    expect(motor(room).handNumber).toBe(1);
    expect(JSON.stringify(motor(room).cumulative)).toBe(pontos);
    await ate(() => motor(room).handNumber === 2, 5_000, "mão 2");
    expect(Date.now() - fim).toBeGreaterThanOrEqual(1_000);
  }, 60_000);

  it.each([2, 3, 4])("com %i pessoas, todas menos uma abandonam: a que fica joga as 10 mãos até o fim, e o XP segue as regras de sempre", async (n) => {
    const { room, gente } = await partida(n);
    configurarTempos({ cortesiaDoBot: 1 });
    const dentro = new Set(gente);
    const proprias = new Map<string, number>();
    const subs = gente.map((p) => p.sub);
    for (const [i, quem] of gente.slice(1).entries()) {
      // cada uma sai numa mão diferente
      await jogar(room, () => [...dentro], () => motor(room).handNumber === i + 2 && motor(room).hand!.handScores === null);
      dentro.delete(quem);
      proprias.set(quem.sub, 13 * (i + 1));
      await abandonar(quem);
      await ate(() => room.state.seats[quem.voce!.seat].bot, 5_000, `${quem.nick} substituída`);
    }
    const ana = gente[0];
    expect(dentro).toEqual(new Set([ana]));
    expect(resumo(ana)).toEqual(gente.slice(1).map((p) => `substituido:${p.nick}`));
    await jogar(room, () => [ana], () => room.state.status === "finished");

    const m = motor(room);
    expect(m.finished).toBe(true);
    expect(m.history).toHaveLength(10);
    expect(m.cumulative.reduce((a, b) => a + b, 0)).toBe(0);
    expect(m.players.map((p) => (typeof p === "string" ? p : (p as { name: string }).name)).slice(0, n)).toEqual(NOMES.slice(0, n));
    await ate(() => ana.view?.finished === true, 5_000, "a tela do fim");

    // O PROGRESSO recebe uma vez o elenco do INÍCIO; só muda quem estava conectado e quanto cada um jogou.
    expect(enviadas).toHaveLength(1);
    const { assentos } = enviadas[0];
    expect(assentos.map((a) => a.bot)).toEqual([0, 1, 2, 3].map((s) => s >= n));
    expect(assentos.slice(0, n).map((a) => a.playerId)).toEqual(subs);
    expect(assentos[0]).toMatchObject({ conectado: true });
    expect(participou(assentos[0])).toBe(true);
    for (const a of assentos.slice(1, n)) {
      expect(a.conectado).toBe(false);
      expect(a.jogadasTotais).toBe(assentos[0].jogadasTotais); // o bot jogou até o fim (nem toda mão chega a 13 vazas)
      // as jogadas do bot não são próprias de ninguém: no máximo as das mãos que a pessoa jogou (e a carta em curso)
      expect(a.jogadasProprias).toBeLessThanOrEqual(proprias.get(a.playerId)! + 13);
      expect(a.jogadasProprias).toBeLessThan(a.jogadasTotais);
      expect(participou(a)).toBe(false);
    }
    const resultado = resultadoParaCredito(enviadas[0]);
    expect(resultado === null || resultado.humanos.length === n).toBe(true);
  }, 150_000);
});

describe("notícias: ausência, queda e volta", () => {
  it("ausentar-se avisa na hora; voltar devolve o MESMO lugar e as mesmas cartas, e avisa uma vez", async () => {
    const { room, gente } = await partida(4);
    const beto = gente[1];
    const cartas = JSON.stringify(beto.view!.hand!.hands[1]);
    const v = versao(room);
    beto.sala.connection.close(FECHAMENTO_POR_AUSENCIA);
    await ate(() => gente[0].noticias.length === 1, AVISO - 50, "aviso na hora");
    await pausa(AVISO + 200); // não vira também "perdeu a conexão"
    for (const p of [gente[0], gente[2], gente[3]]) expect(resumo(p)).toEqual(["ausente:Beto"]);
    expect(room.state.seats[1]).toMatchObject({ playerId: beto.sub, bot: false, connected: false });

    await voltar(beto);
    await ate(() => gente[0].noticias.length === 2, 3_000, "volta avisada");
    expect(beto.voce!.seat).toBe(1);
    expect(JSON.stringify(beto.view!.hand!.hands[1])).toBe(cartas);
    expect(versao(room)).toBe(v);
    await pausa(200);
    for (const p of [gente[0], gente[2], gente[3]]) expect(resumo(p)).toEqual(["ausente:Beto", "voltou:Beto"]);
    expect(beto.noticias).toEqual([]);
  }, 30_000);

  it("uma queda só vira notícia se durar; recarregar a página não avisa ninguém", async () => {
    const { gente } = await partida(3);
    const [ana, beto, caio] = gente;
    await beto.sala.leave(false);
    await pausa(AVISO / 2);
    await voltar(beto); // dentro da espera
    await pausa(AVISO + 300);
    expect([ana.noticias, caio.noticias]).toEqual([[], []]);

    await beto.sala.leave(false);
    await ate(() => ana.noticias.length === 1, AVISO + 2_000, "queda avisada");
    await voltar(beto);
    await ate(() => ana.noticias.length === 2, 3_000, "volta avisada");
    for (const p of [ana, caio]) expect(resumo(p)).toEqual(["caiu:Beto", "voltou:Beto"]);
    expect(ana.noticias.every((n) => n.restaMs === null)).toBe(true); // sem prazo individual na sala comum
  }, 30_000);

  it("várias pessoas ao mesmo tempo: cada fato uma vez; quem estava fora não recebe as antigas ao voltar", async () => {
    const { gente } = await partida(4);
    const [ana, beto, caio, duda] = gente;
    beto.sala.connection.close(FECHAMENTO_POR_AUSENCIA);
    caio.sala.connection.close(FECHAMENTO_POR_AUSENCIA);
    await ate(() => ana.noticias.length === 2, 3_000, "duas ausências");
    expect(resumo(ana).sort()).toEqual(["ausente:Beto", "ausente:Caio"]);
    await abandonar(duda);
    await ate(() => ana.noticias.length === 3, 3_000, "abandono");
    const antes = [beto.noticias.length, caio.noticias.length];
    await voltar(beto);
    await ate(() => ana.noticias.length === 4, 3_000, "volta");
    await pausa(200);
    expect(resumo(ana).slice(2)).toEqual(["substituido:Duda", "voltou:Beto"]);
    expect(beto.noticias.length).toBe(antes[0]);
    expect(caio.noticias.length).toBe(antes[1]);
  }, 30_000);

  it("alternar ausência e volta não renova o prazo da própria jogada", async () => {
    const { room, gente } = await partida(4);
    configurarTempos({ turno: 1_500, trunfo: 1_500 });
    const primeira = gente[motor(room).hand!.turn!];
    primeira.sala.send("CLIENT_PLAY_CARD", { actionId: "abre", cardId: cardId(legalCardsFor(motor(room), primeira.voce!.seat)[0]) });
    await ate(() => motor(room).hand!.currentTrick.length === 1, 3_000, "a vez seguinte, já com 1,5 s");
    const inicio = Date.now();
    const quem = gente[motor(room).hand!.turn!];
    const v = versao(room);
    let ciclos = 0;
    while (versao(room) === v && Date.now() - inicio < 5_000) {
      quem.sala.connection.close(FECHAMENTO_POR_AUSENCIA);
      await ate(() => !room.state.seats[quem.voce!.seat].connected, 2_000, "ausente");
      await voltar(quem);
      ciclos++;
    }
    expect(ciclos).toBeGreaterThanOrEqual(2);
    expect(versao(room)).toBeGreaterThan(v);
    expect(Date.now() - inicio).toBeGreaterThanOrEqual(1_200);
    expect(Date.now() - inicio).toBeLessThan(3_000);
  }, 30_000);

  it("no LOBBY e depois do FIM não há notícia nem bot: sair libera o lugar, como sempre", async () => {
    const dona = nova(await conta(), 0);
    ligar(dona, await sdk().create("king", opcoes(dona, 0)) as SalaSdk);
    const beto = nova(await conta(), 1);
    ligar(beto, await sdk().joinById(dona.sala.roomId, opcoes(beto, 1)) as SalaSdk);
    const lobby = matchMaker.getLocalRoomById(dona.sala.roomId) as unknown as KingRoom;
    await beto.sala.leave(true);
    await ate(() => lobby.state.seats[1].playerId === "", 3_000, "lugar livre no lobby");
    expect(lobby.state.seats[1].bot).toBe(false);

    const { room, gente } = await partida(2);
    configurarTempos({ cortesiaDoBot: 1 });
    await jogar(room, () => gente, () => room.state.status === "finished");
    await gente[1].sala.leave(true);
    await ate(() => room.state.seats[1].playerId === "", 3_000, "lugar livre no fim");
    expect(room.state.seats[1].bot).toBe(false);
    await pausa(AVISO + 100);
    expect([dona.noticias, gente[0].noticias]).toEqual([[], []]);
  }, 90_000);

  it("desfazer a sala não vira abandono de ninguém", async () => {
    const { room, gente } = await partida(4);
    const viu: boolean[] = [];
    for (const p of gente) p.sala.onMessage("PLAYER_LEFT", () => { viu.push(room.state.seats.some((a) => a.bot)); });
    await room.disconnect();
    await ate(() => gente.every((p) => p.saiu !== null), 5_000, "todos fora");
    expect(gente.flatMap((p) => p.noticias)).toEqual([]);
    expect(viu).not.toContain(true);
  }, 30_000);

  it("mesa de TORNEIO não usa nada disto: sair da mesa não vira bot, e não há `PLAYER_PRESENCE`", async () => {
    const [a, b] = [nova(await conta(), 0), nova(await conta(), 1)];
    const bilhete = depositarMesa({
      torneioId: "t", mesaId: "f0m0", chave: "presenca",
      assentos: [a.sub, b.sub, null, null].map((playerId, i) => ({ playerId, nick: `N${i}`, avatar: AVATARES[i] })),
      aoTerminar: () => {}, aoPerder: () => {},
    });
    const { roomId } = await matchMaker.createRoom("king", { mesaDoTorneio: bilhete });
    const mesa = matchMaker.getLocalRoomById(roomId) as unknown as KingRoom;
    ligar(a, await sdk().joinById(roomId, opcoes(a, 0)) as SalaSdk);
    ligar(b, await sdk().joinById(roomId, opcoes(b, 1)) as SalaSdk);
    await ate(() => a.view !== null && b.view !== null, 5_000, "mesa em jogo");
    await b.sala.leave(true);
    await ate(() => !mesa.state.seats[1].connected, 3_000, "fora da mesa");
    await pausa(AVISO + 200);
    expect(mesa.state.seats[1]).toMatchObject({ playerId: b.sub, bot: false });
    expect(a.noticias).toEqual([]);
    ligar(b, await sdk().joinById(roomId, opcoes(b, 1)) as SalaSdk); // volta pela conta, como sempre
    await ate(() => b.view !== null && mesa.state.seats[1].connected, 5_000, "de volta à mesa");
  }, 30_000);
});

describe("o lugar de quem NÃO abandonou continua dele", () => {
  /** Beto cai, e a volta dele também cai antes de ser confirmada: a credencial não serve mais. */
  async function voltaPerdida(n = 4, antes?: (s: Awaited<ReturnType<typeof partida>>) => Promise<void>) {
    const s = await partida(n);
    await antes?.(s);
    const beto = s.gente[1];
    const credencial = beto.voce!.recoveryToken;
    await beto.sala.leave(false);
    await ate(() => !s.room.state.seats[1].connected, 3_000, "queda");
    await semConfirmar((c) => c.reconnect(credencial), credencial.slice(credencial.indexOf(":") + 1));
    await ate(() => !s.room.state.seats[1].connected, 3_000, "a volta caiu sem confirmar");
    await pausa(50);
    return { ...s, beto };
  }

  it("SAIR SEM PEDIR O ABANDONO (cliente anterior, ou uma tela que fechou cedo) não é abandono: o lugar fica, e a conta volta pelo código", async () => {
    const { room, gente, codigo } = await partida(3);
    const [ana, beto] = gente;
    expect((ana.sala.state as { abandonoExplicito?: boolean }).abandonoExplicito).toBe(true); // é o que o cliente novo lê antes de pedir
    const cartas = JSON.stringify(motor(room).hand!.hands[1]);
    const v = versao(room);
    for (let vez = 1; vez <= 2; vez++) {
      await beto.sala.leave(true);
      await ate(() => !room.state.seats[1].connected, 3_000, "saiu");
      expect(room.state.seats[1]).toMatchObject({ playerId: beto.sub, bot: false, nick: "Beto" });
      await ate(() => ana.noticias.length === vez * 2 - 1, AVISO - 50, "ausência na hora");
      const estranho = await conta();
      await expect(sdk().joinById(codigo, opcoes(estranho, 5))).rejects.toMatchObject({ code: CODIGO.SALA_CHEIA });
      // uma entrada que chega tarde e sai sozinha também só guarda o lugar (na 2ª volta do laço)
      ligar(beto, await sdk().joinById(codigo, opcoes(beto, 1)) as SalaSdk);
      await ate(() => beto.view !== null && room.state.seats[1].connected, 5_000, "de volta");
      expect(beto.voce!.seat).toBe(1);
      expect(JSON.stringify(beto.view!.hand!.hands[1])).toBe(cartas);
      await ate(() => ana.noticias.length === vez * 2, 3_000, "volta avisada");
    }
    expect(versao(room)).toBe(v);
    expect(resumo(ana)).toEqual(["ausente:Beto", "voltou:Beto", "ausente:Beto", "voltou:Beto"]);
  }, 30_000);

  it("o pedido de abandono é da CONEXÃO: se ela cai antes de sair, nada é abandonado, nem na saída seguinte; no lobby, é ignorado", async () => {
    const lobby = nova(await conta(), 0);
    ligar(lobby, await sdk().create("king", opcoes(lobby, 0)) as SalaSdk);
    const sala = matchMaker.getLocalRoomById(lobby.sala.roomId) as unknown as KingRoom;
    const outro = nova(await conta(), 1);
    ligar(outro, await sdk().joinById(lobby.sala.roomId, opcoes(outro, 1)) as SalaSdk);
    await abandonar(outro);
    await ate(() => sala.state.seats[1].playerId === "", 3_000, "no lobby, o lugar só fica livre");
    expect(sala.state.seats[1].bot).toBe(false);

    const { room, gente } = await partida(2);
    const beto = gente[1];
    beto.sala.send("CLIENT_ABANDON", {});
    await pausa(100);
    await beto.sala.leave(false); // a conexão cai depois do pedido e antes da saída
    await ate(() => !room.state.seats[1].connected, 3_000, "queda");
    expect(room.state.seats[1]).toMatchObject({ playerId: beto.sub, bot: false });
    await voltar(beto);
    await beto.sala.leave(true); // outra conexão, sem pedido
    await ate(() => !room.state.seats[1].connected, 3_000, "saiu");
    expect(room.state.seats[1]).toMatchObject({ playerId: beto.sub, bot: false });
  }, 30_000);

  it("uma volta que cai sem confirmar, várias vezes, não vira 'retornou' nem repete a queda; a volta de verdade é contada uma vez", async () => {
    const { gente, room, codigo, beto } = await voltaPerdida();
    const ana = gente[0];
    await ate(() => ana.noticias.length === 1, AVISO + 2_000, "queda avisada");
    for (let i = 0; i < 3; i++) {
      await semConfirmar((c) => c.joinById(codigo, opcoes(beto, 1)), undefined, 250); // várias conferências da volta
      await ate(() => !room.state.seats[1].connected, 2_000, "fora de novo");
      await pausa(AVISO + 100);
    }
    expect(resumo(ana)).toEqual(["caiu:Beto"]);
    ligar(beto, await sdk().joinById(codigo, opcoes(beto, 1)) as SalaSdk);
    await ate(() => ana.noticias.length === 2, 3_000, "volta avisada");
    await pausa(AVISO + 200);
    expect(resumo(ana)).toEqual(["caiu:Beto", "voltou:Beto"]);
  }, 30_000);

  it("cair no meio de uma volta não é abandono: ninguém toma o lugar, e a CONTA volta a ele pelo código", async () => {
    const { room, gente, codigo, beto } = await voltaPerdida();
    const cartas = JSON.stringify(motor(room).hand!.hands[1]);
    expect(room.state.seats[1]).toMatchObject({ playerId: beto.sub, bot: false, nick: "Beto", connected: false });
    const estranho = await conta();
    await expect(sdk().joinById(codigo, opcoes(estranho, 5))).rejects.toMatchObject({ code: CODIGO.SALA_CHEIA });
    await ate(() => gente[0].noticias.length === 1, AVISO + 2_000, "queda avisada");

    ligar(beto, await sdk().joinById(codigo, opcoes(beto, 1)) as SalaSdk);
    await ate(() => beto.view !== null && room.state.seats[1].connected, 5_000, "de volta pela conta, já com a mesa");
    expect(beto.voce!.seat).toBe(1);
    expect(JSON.stringify(beto.view!.hand!.hands[1])).toBe(cartas);
    expect(beto.view!.hand!.hands[0]).toEqual([]); // e só as cartas dele
    await ate(() => gente[0].noticias.length === 2, 3_000, "volta avisada");
    expect(resumo(gente[0])).toEqual(["caiu:Beto", "voltou:Beto"]);
    // a credencial nova vale normalmente
    beto.sala.connection.close(FECHAMENTO_POR_AUSENCIA);
    await ate(() => !room.state.seats[1].connected, 3_000, "ausente");
    await voltar(beto);
    expect(beto.voce!.seat).toBe(1);
  }, 30_000);

  it.each([
    ["na PRÓPRIA vez", true],
    ["na vez de outra pessoa", false],
  ])("entrar no lugar guardado e cair sem confirmar, sem parar (%s), não adia a jogada", async (_, propria) => {
    configurarTempos({ turno: 4_000, trunfo: 4_000 });
    let inicio = 0;
    let v = 0;
    const { room, codigo, beto } = await voltaPerdida(4, async ({ room: sala, gente }) => {
      expect(motor(sala).hand!.turn).toBe(1); // a mão 1 é sempre aberta pelo assento 1, que é o dele
      if (!propria) {
        gente[1].sala.send("CLIENT_PLAY_CARD", { actionId: "abre", cardId: cardId(legalCardsFor(motor(sala), 1)[0]) });
        await ate(() => motor(sala).hand!.turn === 2, 3_000, "a vez da pessoa seguinte");
      }
      inicio = Date.now();
      v = versao(sala);
    });
    let ciclos = 0;
    while (versao(room) === v && Date.now() - inicio < 9_000) {
      await semConfirmar((c) => c.joinById(codigo, opcoes(beto, 1)));
      ciclos++;
      await ate(() => !room.state.seats[1].connected, 2_000, "fora de novo");
    }
    expect(ciclos).toBeGreaterThanOrEqual(2);
    expect(versao(room)).toBeGreaterThan(v);
    expect(Date.now() - inicio).toBeGreaterThanOrEqual(3_000); // o prazo também não encurtou
    expect(Date.now() - inicio).toBeLessThan(6_000);
    expect(room.state.seats[1]).toMatchObject({ playerId: beto.sub, bot: false });
  }, 30_000);

  it("quando o framework diz que a volta FALHOU (sem passar pela queda), também não é abandono", async () => {
    const { room, gente, codigo } = await partida(3);
    const beto = gente[1];
    const cliente = room.clients.find((c) => c.userData?.playerId === beto.sub)!;
    // É assim que o Colyseus encerra uma conexão que morreu durante `onReconnect`: fora da lista, e direto no onLeave.
    (room.clients as unknown as { delete(c: unknown): boolean }).delete(cliente);
    room.onLeave(cliente, CloseCode.FAILED_TO_RECONNECT);
    expect(room.state.seats[1]).toMatchObject({ playerId: beto.sub, bot: false, connected: false });
    await ate(() => gente[0].noticias.length === 1, AVISO + 2_000, "queda avisada");
    ligar(beto, await sdk().joinById(codigo, opcoes(beto, 1)) as SalaSdk);
    await ate(() => beto.view !== null && room.state.seats[1].connected, 5_000, "de volta");
    expect(beto.voce!.seat).toBe(1);
    await ate(() => gente[0].noticias.length === 2, 3_000, "volta avisada");
    expect(resumo(gente[0])).toEqual(["caiu:Beto", "voltou:Beto"]);
  }, 30_000);

  it("DEFESA: se um lugar ficar vago com a mão em andamento, quem já viu as cartas de um assento não senta em outro", async () => {
    const { room, gente, codigo, beto } = await voltaPerdida();
    // Com conta, nenhum lugar fica vago em partida. Aqui ele é esvaziado à força, para a defesa antiga ser provada.
    const vagar = (s: number) => { Object.assign(room.state.seats[s], { playerId: "", nick: "", bot: false, connected: false }); };
    await abandonar(gente[0]);
    await ate(() => room.state.seats[0].bot, 3_000, "lugar 0");
    vagar(0);
    vagar(1);
    ligar(beto, await sdk().joinById(codigo, opcoes(beto, 1)) as SalaSdk);
    await ate(() => beto.voce !== null, 3_000, "entrou");
    expect(beto.voce!.seat).toBe(1); // o dele, mesmo com o 0 livre antes

    const caio = gente[2];
    const credencial = caio.voce!.recoveryToken;
    await caio.sala.leave(false);
    await ate(() => !room.state.seats[2].connected, 3_000, "queda");
    await semConfirmar((c) => c.reconnect(credencial), credencial.slice(credencial.indexOf(":") + 1));
    await ate(() => !room.state.seats[2].connected, 3_000, "volta perdida");
    await pausa(50);
    Object.assign(room.state.seats[2], { playerId: "bot:x", bot: true }); // o dele foi ocupado; só o 0 está livre
    await expect(sdk().joinById(codigo, opcoes(caio, 2))).rejects.toMatchObject({ code: CODIGO.SALA_CHEIA });
    expect(room.state.seats[0].playerId).toBe("");
  }, 30_000);

  it("com só o lugar guardado e ninguém conectado, a sala espera o prazo de sempre (dá para voltar) e só então fecha", async () => {
    const { room, gente, codigo, beto } = await voltaPerdida(2);
    configurarTempos({ salaOrfa: 1_500 });
    await abandonar(gente[0]);
    await ate(() => room.state.seats[0].bot, 3_000, "Ana abandonou");
    await pausa(500);
    expect(matchMaker.getLocalRoomById(codigo)).toBe(room); // sem isto, a sala se desfaria na hora
    ligar(beto, await sdk().joinById(codigo, opcoes(beto, 1)) as SalaSdk);
    await ate(() => beto.view !== null && room.state.seats[1].connected, 3_000, "Beto voltou, sozinho");
    await pausa(1_700);
    expect(matchMaker.getLocalRoomById(codigo)).toBe(room); // o prazo da sala vazia foi cancelado
    const saida = Date.now();
    await beto.sala.leave(false);
    await ate(() => matchMaker.getLocalRoomById(codigo) === undefined, 5_000, "sala fechada");
    expect(Date.now() - saida).toBeGreaterThanOrEqual(1_200);
    expect(room.clients).toHaveLength(0);
    expect(enviadas).toEqual([]);
  }, 30_000);

  it("caiu no lobby já pronto e a partida começou: o lugar não é mais liberado pelo prazo do lobby", async () => {
    configurarTempos({ lobbyReservaAposQueda: 500 });
    const gente: Pessoa[] = [];
    for (let i = 0; i < 2; i++) {
      const p = nova(await conta(), i);
      gente.push(ligar(p, await (i === 0 ? sdk().create("king", opcoes(p, 0)) : sdk().joinById(gente[0].sala.roomId, opcoes(p, 1))) as SalaSdk));
    }
    const [ana, beto] = gente;
    await ate(() => gente.every((p) => p.voce !== null), 5_000, "boas-vindas");
    for (const s of [2, 3]) ana.sala.send("CLIENT_ADD_BOT", { seat: s as Seat });
    const room = matchMaker.getLocalRoomById(ana.sala.roomId) as unknown as KingRoom;
    beto.sala.send("CLIENT_SET_READY", { ready: true });
    await ate(() => room.state.seats[1].ready && room.state.seats[3].bot, 3_000, "Beto pronto");
    await beto.sala.leave(false);
    await ate(() => !room.state.seats[1].connected, 3_000, "Beto caiu no lobby");
    ana.sala.send("CLIENT_SET_READY", { ready: true });
    await ate(() => room.state.status === "playing", 3_000, "a partida começou");
    await pausa(900);
    expect(room.state.seats[1]).toMatchObject({ playerId: beto.sub, bot: false });
    expect(resumo(ana)).toEqual(["caiu:Beto"]); // a partida começou com ele fora: a mesa sabe
    await voltar(beto);
    expect(beto.voce!.seat).toBe(1);
    await ate(() => ana.noticias.length === 2, 3_000, "volta avisada");
    expect(resumo(ana)).toEqual(["caiu:Beto", "voltou:Beto"]);
  }, 30_000);
});

// Sem a credencial (outro aparelho, dados apagados, ou uma volta antiga que não diz de que conta é), a porta é o
// CÓDIGO, e quem prova de quem é o lugar é a conta verificada (01/12/2026).
describe("VOLTA PELO CÓDIGO com o lugar ainda reservado: só a conta dona, e só com o lugar sem ninguém conectado", () => {
  it.each([
    [2, "ausência", (p: Pessoa) => { p.sala.connection.close(FECHAMENTO_POR_AUSENCIA); }],
    [3, "queda", (p: Pessoa) => { p.sala.connection.close(4_100); }],
    [4, "ausência", (p: Pessoa) => { p.sala.connection.close(FECHAMENTO_POR_AUSENCIA); }],
    [4, "queda", (p: Pessoa) => { p.sala.connection.close(4_100); }],
  ] as const)("com %i pessoas, depois de %s: mesmo lugar, cartas e pontos; estranho e conta conectada são recusados", async (n, tipo, sair) => {
    const { room, gente, codigo } = await partida(n);
    const [ana, beto] = gente;
    const antiga = beto.voce!.recoveryToken;
    const [antes, v] = [doJogo(room), versao(room)];
    const cartas = JSON.stringify(motor(room).hand!.hands[1]);
    // CONECTADO: nem a própria conta toma o lugar
    await expect(sdk().joinById(codigo, opcoes(beto, 1))).rejects.toMatchObject({ code: CODIGO.JA_ESTA_NA_MESA });
    expect(room.state.seats[1].connected).toBe(true);

    sair(beto);
    await ate(() => !room.state.seats[1].connected, 3_000, "fora");
    await ate(() => ana.noticias.length === 1, AVISO + 2_000, "saída avisada");
    await expect(sdk().joinById(codigo, opcoes(await conta(), 5))).rejects.toMatchObject({ code: CODIGO.SALA_CHEIA });
    expect(room.state.seats[1]).toMatchObject({ playerId: beto.sub, bot: false, connected: false, nick: "Beto" });

    const avatar = room.state.seats[1].avatar;
    ligar(beto, await sdk().joinById(codigo, { ...opcoes(beto, 1), nick: "Outro", avatar: AVATARES[6] }) as SalaSdk);
    await ate(() => beto.view !== null && room.state.seats[1].connected, 5_000, "de volta pela conta");
    expect(beto.voce!.seat).toBe(1);
    expect(room.state.seats[1]).toMatchObject({ playerId: beto.sub, nick: "Beto", avatar, bot: false });
    expect(JSON.stringify(beto.view!.hand!.hands[1])).toBe(cartas);
    expect(beto.view!.hand!.hands[0]).toEqual([]);
    expect([doJogo(room), versao(room)]).toEqual([antes, v]);
    await ate(() => ana.noticias.length === 2, 3_000, "volta avisada");
    await pausa(AVISO + 100);
    expect(resumo(ana)).toEqual([tipo === "queda" ? "caiu:Beto" : "ausente:Beto", "voltou:Beto"]);

    // a credencial ANTIGA não abre mais nada, e a nova conexão não cai por causa dela
    await expect(sdk().reconnect(antiga)).rejects.toBeTruthy();
    expect([room.state.seats[1].connected, beto.saiu, room.clients.length]).toEqual([true, null, n]);
    // a credencial NOVA vale, e a volta pela conta também vale de novo
    for (let i = 0; i < 2; i++) {
      beto.sala.connection.close(FECHAMENTO_POR_AUSENCIA);
      await ate(() => !room.state.seats[1].connected, 3_000, "ausente de novo");
      if (i === 0) await voltar(beto);
      else ligar(beto, await sdk().joinById(codigo, opcoes(beto, 1)) as SalaSdk);
      await ate(() => beto.view !== null && room.state.seats[1].connected, 5_000, "de volta de novo");
      expect(beto.voce!.seat).toBe(1);
    }
    // e quem abandona depois disso continua sem volta
    await abandonar(beto);
    await ate(() => room.state.seats[1].bot, 3_000, "bot no lugar");
    await expect(sdk().joinById(codigo, opcoes(beto, 1))).rejects.toMatchObject({ code: CODIGO.PARTIDA_ABANDONADA });
  }, 40_000);

  it("sair e voltar pelo código, sem parar e sem confirmar, não adia a própria jogada nem perde o lugar", async () => {
    configurarTempos({ turno: 4_000, trunfo: 4_000 });
    const { room, gente, codigo } = await partida(4);
    const beto = gente[1];
    expect(motor(room).hand!.turn).toBe(1);
    const [inicio, v] = [Date.now(), versao(room)];
    let ciclos = 0;
    beto.sala.connection.close(4_100);
    while (versao(room) === v && Date.now() - inicio < 9_000) {
      await ate(() => !room.state.seats[1].connected, 2_000, "fora");
      if (ciclos % 2) await semConfirmar((c) => c.joinById(codigo, opcoes(beto, 1)));
      else {
        ligar(beto, await sdk().joinById(codigo, opcoes(beto, 1)) as SalaSdk);
        await ate(() => beto.voce !== null, 2_000, "dentro");
        beto.sala.connection.close(4_100);
      }
      ciclos++;
    }
    expect(ciclos).toBeGreaterThanOrEqual(2);
    expect(versao(room)).toBeGreaterThan(v);
    expect(Date.now() - inicio).toBeGreaterThanOrEqual(3_000);
    expect(Date.now() - inicio).toBeLessThan(6_000);
    expect(room.state.seats[1]).toMatchObject({ playerId: beto.sub, bot: false });
  }, 30_000);

  it("todos fora: dá para voltar pelo código no prazo da sala vazia, e ela ainda fecha no prazo de sempre", async () => {
    const { room, gente, codigo } = await partida(2);
    configurarTempos({ salaOrfa: 1_500 });
    for (const p of gente) p.sala.connection.close(FECHAMENTO_POR_AUSENCIA);
    await ate(() => room.clients.length === 0, 3_000, "ninguém conectado");
    await pausa(700);
    const beto = gente[1];
    ligar(beto, await sdk().joinById(codigo, opcoes(beto, 1)) as SalaSdk);
    await ate(() => beto.view !== null && room.state.seats[1].connected, 3_000, "Beto voltou");
    await pausa(1_800);
    expect(matchMaker.getLocalRoomById(codigo)).toBe(room);
    const saida = Date.now();
    beto.sala.connection.close(FECHAMENTO_POR_AUSENCIA);
    await ate(() => matchMaker.getLocalRoomById(codigo) === undefined, 5_000, "sala fechada");
    expect(Date.now() - saida).toBeGreaterThanOrEqual(1_200);
  }, 30_000);

  it("a ÚNICA reserva da sala vazia é assumida e cai sem confirmar, várias vezes: a sala fica, o lugar também, e ela fecha no prazo", async () => {
    const { room, gente, codigo } = await partida(2);
    const [ana, beto] = gente;
    await abandonar(ana);
    await ate(() => room.state.seats[0].bot, 3_000, "Ana abandonou");
    configurarTempos({ salaOrfa: 2_500 });
    const antes = doJogo(room);
    beto.sala.connection.close(4_100);
    await ate(() => room.clients.length === 0 && !room.state.seats[1].connected, 3_000, "ninguém conectado");
    for (let i = 0; i < 2; i++) {
      await semConfirmar((c) => c.joinById(codigo, opcoes(beto, 1)));
      await ate(() => room.clients.length === 0 && !room.state.seats[1].connected, 3_000, "fora de novo");
      await pausa(1_300); // mais do que o framework espera para desfazer uma sala vazia sem reserva
      expect(matchMaker.getLocalRoomById(codigo)).toBe(room);
      expect(room.state.seats[1]).toMatchObject({ playerId: beto.sub, bot: false });
    }
    expect(doJogo(room)).toBe(antes);
    ligar(beto, await sdk().joinById(codigo, opcoes(beto, 1)) as SalaSdk);
    await ate(() => beto.view !== null && room.state.seats[1].connected, 3_000, "Beto voltou");
    expect(beto.voce!.seat).toBe(1);
    const saida = Date.now();
    beto.sala.connection.close(4_100);
    await ate(() => matchMaker.getLocalRoomById(codigo) === undefined, 6_000, "sala fechada");
    expect(Date.now() - saida).toBeGreaterThanOrEqual(2_200);
  }, 30_000);

  it("no LOBBY nada muda: só quatro entram, e o lugar reservado não é assumido pelo código", async () => {
    const gente: Pessoa[] = [];
    for (let i = 0; i < 4; i++) {
      const p = nova(await conta(), i);
      gente.push(ligar(p, await (i === 0 ? sdk().create("king", opcoes(p, 0)) : sdk().joinById(gente[0].sala.roomId, opcoes(p, i))) as SalaSdk));
    }
    await ate(() => gente.every((p) => p.voce !== null), 5_000, "boas-vindas");
    const codigo = gente[0].sala.roomId;
    const room = matchMaker.getLocalRoomById(codigo) as unknown as KingRoom;
    expect(room.maxClients).toBe(4);
    await expect(sdk().joinById(codigo, opcoes(await conta(), 5))).rejects.toThrow(/locked/);
    gente[3].sala.connection.close(4_100);
    await ate(() => !room.state.seats[3].connected, 3_000, "caiu no lobby");
    await expect(sdk().joinById(codigo, opcoes(gente[3], 3))).rejects.toThrow(/locked/);
    await voltar0(gente[3]);
    expect(gente[3].voce!.seat).toBe(3);

    // com vaga na sala, quem recusa é a própria regra, e a reserva do lobby continua valendo para a credencial
    const [ana, beto] = [nova(await conta(), 0), nova(await conta(), 1)];
    ligar(ana, await sdk().create("king", opcoes(ana, 0)) as SalaSdk);
    const outra = ana.sala.roomId;
    ligar(beto, await sdk().joinById(outra, opcoes(beto, 1)) as SalaSdk);
    await ate(() => beto.voce !== null, 5_000, "Beto no lobby");
    beto.sala.connection.close(4_100);
    const lobby = matchMaker.getLocalRoomById(outra) as unknown as KingRoom;
    await ate(() => !lobby.state.seats[1].connected, 3_000, "Beto caiu no lobby");
    await expect(sdk().joinById(outra, opcoes(beto, 1))).rejects.toMatchObject({ code: CODIGO.JA_ESTA_NA_MESA });
    await voltar0(beto);
    expect(beto.voce!.seat).toBe(1);
  }, 30_000);
});

/** A volta pela credencial no lobby, em que ainda não há mesa. */
async function voltar0(p: Pessoa): Promise<void> {
  ligar(p, await sdk().reconnect(p.voce!.recoveryToken) as SalaSdk);
  await ate(() => p.voce !== null, 5_000, `${p.nick} de volta ao lobby`);
}
