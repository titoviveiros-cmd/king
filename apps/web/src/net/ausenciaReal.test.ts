/**
 * AUSENTAR-SE COM A VOLTA AUTOMÁTICA EM ANDAMENTO — SDK e servidor REAIS (30/11/2026).
 *
 * O risco não aparece com uma sala falsa: se o socket fecha depois de o servidor aceitar a volta e antes da
 * confirmação (ACK) do cliente, o Colyseus recusa a nova reserva, e a credencial deixa de valer. Aqui a queda é
 * provocada de verdade, e a ausência acontece em cada momento da volta. Em todos, o lugar continua da pessoa e
 * a credencial devolvida a traz de volta para ele.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, type Room } from "@colyseus/sdk";
import { servidor } from "../../../server/src/app.js";
import { configurarTempos } from "../../../server/src/match/tempos.js";
import { PROTOCOL_VERSION } from "./protocolo.js";
import { SALA_KING } from "./constantes.js";
import { envolverSala } from "./clienteKing.js";

const PORTA = 2593;
const dormir = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
async function ate(cond: () => boolean, oQue: string, prazo = 8_000) {
  const fim = Date.now() + prazo;
  while (!cond()) {
    if (Date.now() > fim) throw new Error(`não aconteceu: ${oQue}`);
    await dormir(10);
  }
}

beforeAll(async () => {
  configurarTempos({ turno: 60_000, primeiraJogadaExtra: 0, cortesiaDoBot: 5 });
  await servidor.listen(PORTA, "127.0.0.1");
}, 30_000);
afterAll(async () => { await servidor.gracefullyShutdown(false); }, 30_000);

type Interno = {
  connection: { reconnect: (o: unknown) => void; transport: { ws: WebSocket } };
  reconnection: { minUptime: number; delay: number; minDelay: number; isReconnecting: boolean };
};
type Estado = { status: string; seats: { playerId: string; connected: boolean; bot: boolean; nick: string }[] };
const estado = (s: Room) => s.state as unknown as Estado;
const calar = (s: Room) => { s.onMessage("*", () => {}); };

/** Duas pessoas e dois bots, em partida. Devolve as duas salas e o assento da segunda. */
async function emPartida() {
  const client = new Client(`ws://127.0.0.1:${PORTA}`);
  const opcoes = (nick: string, avatar: string) => ({ protocolVersion: PROTOCOL_VERSION, nick, avatar });
  const ana = await client.create(SALA_KING, opcoes("Ana", "leao"));
  calar(ana);
  const beto = await client.joinById(ana.roomId, opcoes("Beto", "panda"));
  calar(beto);
  for (const seat of [2, 3]) ana.send("CLIENT_ADD_BOT", { seat });
  await ate(() => estado(ana).seats?.every((a) => a.playerId !== ""), "mesa cheia");
  for (const s of [ana, beto]) s.send("CLIENT_SET_READY", { ready: true });
  await ate(() => estado(ana).status === "playing" && estado(beto).status === "playing", "partida começar");
  return { client, ana, beto, donoDoLugar: estado(ana).seats[1].playerId };
}

/** Derruba o socket como uma queda de rede, e deixa o SDK tentar voltar sozinho. */
function derrubar(sala: Room, espera: number) {
  const s = sala as unknown as Interno;
  Object.assign(s.reconnection, { minUptime: 0, delay: espera, minDelay: espera });
  s.connection.transport.ws.close();
  return s;
}

describe("ausentar-se no meio da volta automática não custa o lugar", () => {
  const momentos: Record<string, (sala: Room, ausentar: () => void) => Promise<void>> = {
    "com a conexão saudável": async (_sala, ausentar) => { ausentar(); },
    "com a próxima tentativa só AGENDADA": async (sala, ausentar) => {
      const s = derrubar(sala, 400);
      await ate(() => s.reconnection.isReconnecting, "volta agendada");
      ausentar();
    },
    "com o socket CONECTANDO": async (sala, ausentar) => {
      const s = derrubar(sala, 20);
      const original = s.connection.reconnect.bind(s.connection);
      await new Promise<void>((ok) => {
        s.connection.reconnect = (o) => {
          original(o);
          expect(s.connection.transport.ws.readyState).toBe(0);
          ausentar();
          ok();
        };
      });
    },
    "com o socket ABERTO, antes de o servidor confirmar a volta": async (sala, ausentar) => {
      const s = derrubar(sala, 20);
      const original = s.connection.reconnect.bind(s.connection);
      await new Promise<void>((ok) => {
        s.connection.reconnect = (o) => {
          original(o);
          const ws = s.connection.transport.ws;
          const aoAbrir = ws.onopen;
          ws.onopen = (ev) => {
            aoAbrir?.call(ws, ev);
            expect(s.reconnection.isReconnecting).toBe(true);
            ausentar();
            ok();
          };
        };
      });
    },
  };

  for (const [quando, provocar] of Object.entries(momentos)) {
    it(quando, async () => {
      const { client, ana, beto, donoDoLugar } = await emPartida();
      const sessao = envolverSala(beto);
      let fim: Promise<string | null> | null = null;
      await provocar(beto, () => { fim = sessao.ausentar(); });
      const credencial = await fim!;
      expect(credencial).toMatch(/^[^:]+:.+/);

      // nada volta sozinho, e o lugar continua DELE: reservado e desconectado
      await ate(() => !estado(ana).seats[1].connected, "o servidor ver a ausência");
      await dormir(900);
      expect(estado(ana).seats[1]).toMatchObject({ playerId: donoDoLugar, connected: false });

      // e a credencial devolvida traz a pessoa para o mesmo lugar
      const volta = await client.reconnect(credencial!);
      calar(volta);
      await ate(() => estado(ana).seats[1].connected, "voltar");
      expect(estado(ana).seats[1].playerId).toBe(donoDoLugar);
      await Promise.all([volta.leave(true), ana.leave(true)]);
    }, 30_000);
  }

  it("a ausência chega ao servidor como AUSÊNCIA, e não como queda; a volta também é contada, uma vez", async () => {
    const { client, ana, beto } = await emPartida();
    const contado: string[] = [];
    ana.onMessage("PLAYER_PRESENCE", (n: { tipo: string; nome: string }) => { contado.push(`${n.tipo}:${n.nome}`); });
    const credencial = await envolverSala(beto).ausentar();
    await ate(() => contado.length === 1, "aviso da ausência", 1_500); // bem antes dos 3 s de uma queda
    const volta = await client.reconnect(credencial!);
    calar(volta);
    await ate(() => contado.length === 2, "aviso da volta");
    await dormir(3_300);
    expect(contado).toEqual(["ausente:Beto", "voltou:Beto"]);
    await Promise.all([volta.leave(true), ana.leave(true)]);
  }, 30_000);

  it("ABANDONAR no meio da volta não finge que saiu; com a conexão de pé, o servidor confirma, e um bot fica com o lugar", async () => {
    const { ana, beto } = await emPartida();
    const s = derrubar(beto, 400);
    await ate(() => s.reconnection.isReconnecting, "volta agendada");
    expect(await envolverSala(beto).abandonar()).toBe(false);
    await ate(() => !s.reconnection.isReconnecting && estado(ana).seats[1].connected, "voltar sozinho");
    expect(await envolverSala(beto).abandonar()).toBe(true);
    await ate(() => estado(ana).seats[1].bot, "bot no lugar");
    expect(estado(ana).seats[1]).toMatchObject({ nick: "Beto", connected: true });
    await ana.leave(true);
  }, 30_000);
});
