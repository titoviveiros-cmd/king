// A DISTRIBUIÇÃO NAS SALAS REAIS — Colyseus real, disco real, contas com token.
//
//   • mesa reaberta (sala perdida ou servidor reiniciado) joga com cartas NOVAS;
//   • o que todos veem (chave, nomes, avatares) e o resultado das mesas de bots não saem da semente;
//   • nenhuma carta vai para o arquivo do torneio, que mantém o formato do servidor anterior.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boot, type ColyseusTestServer } from "@colyseus/testing";
import { matchMaker } from "colyseus";
import { USO, cardId, derivar, jogarMesaDeBots, type MatchState, type Seat } from "@king/engine";
import { configurarVerificador, restaurarVerificador } from "../auth/identidade.js";
import { configurarTempos, restaurarTempos } from "../match/tempos.js";
import { servidor } from "../app.js";
import { PROTOCOL_VERSION } from "../protocol/index.js";
import { AVATARES } from "./identidade.js";
import type { KingRoom } from "./KingRoom.js";
import {
  configurarCapacidade, marcarEncerramentoDoProcesso, recuperarTorneios, restaurarCapacidade, type TorneioRoom,
} from "./TorneioRoom.js";
import { armazemEmDisco, configurarArmazem } from "../torneio/armazem.js";
import {
  confirmar, criarTorneio, iniciar, inscrever, restaurarLimites, sementeDaMesa, sorteioDaSemente, temHumano,
  type MesaOnline, type TorneioOnline,
} from "../torneio/coordenador.js";
import { Participante, ate, criarEmissor, type ClienteSdk, type Emissor } from "../torneio/apoioDeTeste.js";

let emissor: Emissor;
let colyseus: ColyseusTestServer;
let dir: string;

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
    // Na mesa, ninguém joga: a 1ª mão fica inteira, e as cartas dela podem ser comparadas.
    cortesiaDoBot: 3_600_000, cortesiaDoBotNoTorneio: 3_600_000, chegadaNaMesaDoTorneio: 100, descarteDaMesaDoTorneio: 100,
  });
  configurarCapacidade({ criacoesPorConta: 100 });
  dir = mkdtempSync(join(tmpdir(), "king-distribuicao-"));
  configurarArmazem(armazemEmDisco(dir));
});
afterEach(async () => {
  vi.restoreAllMocks();
  restaurarTempos();
  restaurarCapacidade();
  restaurarLimites();
  marcarEncerramentoDoProcesso(false);
  await Promise.all(matchMaker.disconnectAll());
  configurarArmazem(undefined);
  rmSync(dir, { recursive: true, force: true });
  await colyseus.cleanup();
});

let contas = 0;
const sala = (codigo: string) => matchMaker.getLocalRoomById(codigo) as unknown as TorneioRoom | undefined;
/** Sempre uma CÓPIA do momento: reler a cada consulta. */
const torneio = (codigo: string): TorneioOnline => sala(codigo)!.torneioParaTeste();
const daMesa = (codigo: string, id: string): MesaOnline => torneio(codigo).mesas.find((m) => m.id === id)!;

async function iniciado(): Promise<{ hs: Participante[]; codigo: string }> {
  const hs: Participante[] = [];
  for (let i = 0; i < 2; i++) {
    const sub = `00000000-0000-4000-9000-${String(++contas).padStart(12, "0")}`;
    const h = new Participante(colyseus.sdk as unknown as ClienteSdk, sub, await emissor.token(sub), `D${contas}`);
    h.entraNaMesa = false;
    hs.push(h);
  }
  const codigo = await hs[0].criar("mini16");
  await hs[1].entrar(codigo);
  await ate(() => hs[0].estado.participantes.length === 2, 5_000, "inscritos");
  for (const h of hs) h.sala!.send("TORNEIO_CONFIRMAR", { confirmado: true });
  await ate(() => hs[0].estado.participantes.filter((p) => p.confirmado).length === 2, 5_000, "confirmações");
  hs[0].sala!.send("TORNEIO_INICIAR", {});
  await ate(() => torneio(codigo).status === "andamento", 5_000, "início");
  return { hs, codigo };
}

/** A partida em jogo na sala atual desta mesa, quando já começou. */
function partida(codigo: string, mesaId: string): MatchState | null {
  const id = sala(codigo)?.salaDaMesaParaTeste(mesaId);
  const mesa = id ? (matchMaker.getLocalRoomById(id) as unknown as KingRoom | undefined) : undefined;
  return mesa?.autoridadeDaPartida().estadoAutoritativo() ?? null;
}
const cartas = (m: MatchState): string[] => ([0, 1, 2, 3] as Seat[]).map((s) => m.hand!.hands[s].map(cardId).join());

async function cartasDaTentativa(codigo: string, mesaId: string, chaveAnterior: string | null): Promise<string[]> {
  await ate(() => daMesa(codigo, mesaId).chave !== chaveAnterior && partida(codigo, mesaId) !== null, 15_000, "mesa em jogo");
  const m = partida(codigo, mesaId)!;
  expect(m).toMatchObject({ seed: 0, baralhoExterno: true, handNumber: 1 });
  expect(m.hand!.hands.flat()).toHaveLength(52);
  return cartas(m);
}

describe("mesa de torneio reaberta", () => {
  it("a sala caiu: a mesa volta do início com CARTAS NOVAS, e nenhuma mão se repete", async () => {
    const { codigo } = await iniciado();
    const mesa = torneio(codigo).mesas.find((m) => temHumano(torneio(codigo), m))!;
    const antes = await cartasDaTentativa(codigo, mesa.id, null);
    const { chave, semente } = daMesa(codigo, mesa.id);
    await matchMaker.getLocalRoomById(sala(codigo)!.salaDaMesaParaTeste(mesa.id)!)!.disconnect();
    const depois = await cartasDaTentativa(codigo, mesa.id, chave);
    for (const mao of depois) expect(antes).not.toContain(mao);
    expect(daMesa(codigo, mesa.id).semente).toBe(semente); // só o desempate continua o mesmo
  }, 60_000);

  it("o SERVIDOR reiniciou: cartas novas, o arquivo não tem carta e mantém o formato de antes", async () => {
    const { hs, codigo } = await iniciado();
    const mesa = torneio(codigo).mesas.find((m) => temHumano(torneio(codigo), m))!;
    const antes = await cartasDaTentativa(codigo, mesa.id, null);
    const chave = daMesa(codigo, mesa.id).chave;

    const nomes = readdirSync(dir).filter((f) => f.endsWith(".json"));
    expect(nomes).toHaveLength(1);
    const texto = readFileSync(join(dir, nomes[0]), "utf8");
    expect(texto).not.toMatch(/hearts|spades|clubs|diamonds|"rank"|"suit"|"hands?"|baralho|segredo/i);
    const gravado = JSON.parse(texto) as { mesas: object[] };
    expect(Object.keys(gravado.mesas[0]).sort())
      .toEqual(["abertaEm", "assentos", "chave", "estado", "fase", "id", "indice", "resultado", "semente", "tentativas"]);

    marcarEncerramentoDoProcesso(true);
    await Promise.all(matchMaker.disconnectAll());
    await ate(() => hs.every((h) => h.saiu !== null), 5_000, "conexões derrubadas");
    marcarEncerramentoDoProcesso(false);
    configurarArmazem(armazemEmDisco(dir));
    expect(await recuperarTorneios()).toMatchObject({ reabertos: 1, falhas: 0, ilegiveis: 0 });

    const depois = await cartasDaTentativa(codigo, mesa.id, chave);
    for (const mao of depois) expect(antes).not.toContain(mao);
    expect(daMesa(codigo, mesa.id).tentativas).toBe(1); // o reinício continua sem gastar tentativa
  }, 60_000);
});

describe("o que é público não tem relação com a semente do torneio", () => {
  it("chave, nomes e avatares dos bots não são os que a semente daria", async () => {
    const { hs, codigo } = await iniciado();
    const t = torneio(codigo);
    const refeito = criarTorneio({ id: t.id, codigo: t.codigo, formato: t.formato, agora: t.criadoEm, semente: t.semente });
    for (const h of hs) {
      const i = t.inscritos.find((x) => x.playerId === h.sub)!;
      inscrever(refeito, { playerId: h.sub, nick: i.nick, avatar: i.avatar });
      confirmar(refeito, h.sub, true);
    }
    expect(iniciar(refeito, hs[0].sub, 0, sorteioDaSemente(t.semente)).ok).toBe(true);
    const bots = (x: TorneioOnline) => x.participantes.filter((p) => !p.humano).map((p) => p.nome).join();
    const chave = (x: TorneioOnline) => x.mesas.filter((m) => m.fase === 0).map((m) => m.assentos.join()).join("|");
    expect(bots(t)).not.toBe(bots(refeito));
    expect(chave(t)).not.toBe(chave(refeito));
    expect(t.participantes.filter((p) => !p.humano).map((p) => p.avatar).join())
      .not.toBe(refeito.participantes.filter((p) => !p.humano).map((p) => p.avatar).join());
  }, 30_000);

  it("SEMENTE DAS MESAS (08/12/2026): 256 bits só no servidor e no arquivo — nem no estado, nem nas mensagens, nem no log", async () => {
    const registro: string[] = [];
    for (const nivel of ["log", "info", "warn", "error", "debug"] as const) {
      const original = console[nivel].bind(console);
      vi.spyOn(console, nivel).mockImplementation((...a: unknown[]) => { registro.push(a.map(String).join(" ")); original(...a); });
    }
    const { hs, codigo } = await iniciado();
    // As mesas só de bots da fase 0 terminam: passa pelo resultado, pela classificação e pelos logs do caminho.
    const soDeBots = () => torneio(codigo).mesas.filter((m) => m.fase === 0 && !temHumano(torneio(codigo), m));
    await ate(() => soDeBots().length >= 2 && soDeBots().every((m) => m.resultado), 60_000, "mesas de bots");
    const t = torneio(codigo);
    const segredo = t.sementeDasMesas!;
    expect(segredo).toMatch(/^[0-9a-f]{64}$/);
    for (const m of t.mesas) expect(m.semente).toBe(sementeDaMesa(t, m.fase, m.indice));
    for (const m of t.mesas) expect(m.semente).not.toBe(derivar(t.semente, USO.mesa, m.fase, m.indice));
    // No arquivo (0600, a retomada precisa dela), sim.
    const [nome] = readdirSync(dir).filter((f) => f.endsWith(".json"));
    expect(readFileSync(join(dir, nome), "utf8")).toContain(`"sementeDasMesas":"${segredo}"`);
    // No que os clientes recebem e no log, não: nem a chave, nem semente nenhuma.
    for (const h of hs) {
      const estado = JSON.stringify(h.sala!.state);
      const mensagens = JSON.stringify([h.voce, h.mesas, h.recusas, h.prazos, h.intervalos, h.saidas, h.presencas]);
      for (const visto of [estado, mensagens]) {
        expect(visto).not.toContain(segredo);
        expect(visto).not.toMatch(/semente/i);
        for (const m of t.mesas) expect(visto).not.toContain(String(m.semente));
      }
    }
    const log = registro.join("\n");
    expect(log).not.toContain(segredo);
    expect(log).not.toMatch(/sementeDasMesas/);
  }, 90_000);

  it("esquecer de escolher o sorteio usa o do sistema: mesma semente e mesmo elenco, chaves diferentes", () => {
    const chaves = Array.from({ length: 3 }, () => {
      const t = criarTorneio({ id: "x", codigo: "000000", formato: "copa32", agora: 0, semente: 7 });
      for (const p of ["a", "b"]) { inscrever(t, { playerId: p }); confirmar(t, p, true); }
      expect(iniciar(t, "a", 0).ok).toBe(true);
      return t.mesas.map((m) => m.assentos.join()).join("|");
    });
    expect(new Set(chaves).size).toBe(3);
  });

  it("o resultado das mesas só de bots também não é o que a semente daria", async () => {
    const { codigo } = await iniciado();
    const soDeBots = () => torneio(codigo).mesas.filter((m) => m.fase === 0 && !temHumano(torneio(codigo), m));
    await ate(() => soDeBots().length >= 2 && soDeBots().every((m) => m.resultado), 60_000, "mesas de bots");
    const t = torneio(codigo);
    for (const m of soDeBots()) {
      const daSemente = jogarMesaDeBots(m.assentos.map((id) => t.participantes[id].nome), m.semente);
      expect(m.resultado!.fatos, m.id).not.toEqual(daSemente);
    }
  }, 90_000);
});

describe("sala comum", () => {
  it("duas salas iniciadas pelo caminho real, com o Math.random travado, recebem cartas diferentes", async () => {
    vi.spyOn(Math, "random").mockImplementation(() => 0.25);
    const maos: string[] = [];
    for (let i = 0; i < 2; i++) {
      const room = await colyseus.createRoom<KingRoom>("king", { roomCode: i });
      const gente = [];
      for (let k = 0; k < 4; k++) {
        const sub = `00000000-0000-4000-9000-${String(++contas).padStart(12, "0")}`;
        gente.push(await colyseus.connectTo(room, {
          protocolVersion: PROTOCOL_VERSION, accessToken: await emissor.token(sub), nick: `S${k}`, avatar: AVATARES[k],
        }));
      }
      for (const c of gente) c.send("CLIENT_SET_READY", { ready: true });
      await ate(() => room.partidaIniciada(), 5_000, "partida iniciada");
      maos.push(cartas(room.autoridadeDaPartida().estadoAutoritativo()!).join("|"));
      await room.disconnect();
    }
    expect(maos[0]).not.toBe(maos[1]);
  }, 30_000);
});
