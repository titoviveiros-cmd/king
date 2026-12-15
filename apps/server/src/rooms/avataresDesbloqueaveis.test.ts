// OS AVATARES DESBLOQUEÁVEIS NO SERVIDOR (01/12/2026), com contas verificadas (ES256) e o servidor real.
//   • quem pede um avatar que a conta ainda não liberou NÃO senta com ele: fica pendente, com o motivo e o nível;
//   • quem já liberou usa; sem a resposta do banco, só os livres; o livre nunca espera o banco;
//   • a troca no lobby segue a mesma regra; o avatar de quem já está na partida não é revogado;
//   • os especiais nunca vão para um bot; e o torneio online recusa a inscrição nova com avatar bloqueado.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { boot, type ColyseusTestServer } from "@colyseus/testing";
import { matchMaker } from "colyseus";
import { configurarVerificador, restaurarVerificador } from "../auth/identidade.js";
import { configurarTempos, restaurarTempos } from "../match/tempos.js";
import { configurarCosmeticos, restaurarCosmeticos, SEM_COSMETICOS } from "../progresso/cosmeticos.js";
import { CODIGO, PROTOCOL_VERSION, type BoasVindas } from "../protocol/index.js";
import { servidor } from "../app.js";
import { AVATARES, AVATARES_ESPECIAIS, AVATARES_LIVRES, HUMANOS, NIVEL_DO_AVATAR, avatarDeBot } from "./identidade.js";
import type { KingRoom } from "./KingRoom.js";
import { ate, criarEmissor, type ClienteSdk, type Emissor, type SalaSdk } from "../torneio/apoioDeTeste.js";

let emissor: Emissor;
let colyseus: ColyseusTestServer;
/** O que o "banco" responde por conta: os avatares liberados, ou `null` (não deu para saber). */
let banco: Map<string, readonly string[] | null>;
let perguntas: string[];
const ate26 = (nivel: number) => AVATARES.filter((a) => NIVEL_DO_AVATAR[a] <= nivel);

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
  configurarTempos({ turno: 3_600_000, trunfo: 3_600_000, autoReadyConectado: 3_600_000, autoReadyDesconectado: 3_600_000 });
  banco = new Map();
  perguntas = [];
  configurarCosmeticos({
    doJogador: async () => SEM_COSMETICOS,
    avataresDoJogador: async (id) => { perguntas.push(id); return banco.get(id) ?? null; },
  });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(matchMaker.disconnectAll());
  restaurarTempos();
  restaurarCosmeticos();
  restaurarVerificador();
  await colyseus.cleanup();
});

const sdk = () => colyseus.sdk as unknown as ClienteSdk;
let contas = 0;
async function conta(nivel: number | null): Promise<{ sub: string; token: string }> {
  const sub = `00000000-0000-4000-c000-${String(++contas).padStart(12, "0")}`;
  banco.set(sub, nivel === null ? null : ate26(nivel));
  return { sub, token: await emissor.token(sub) };
}
interface Pessoa { sala: SalaSdk; voce: BoasVindas["you"] | null; recusas: { code: string; message: string }[] }
function ligar(sala: SalaSdk): Pessoa {
  const p: Pessoa = { sala, voce: null, recusas: [] };
  sala.onMessage("SERVER_WELCOME", (m: BoasVindas) => { p.voce = m.you; });
  sala.onMessage("ACTION_REJECTED", (m: { code: string; message: string }) => { p.recusas.push(m); });
  return p;
}
const opcoes = (c: { token: string }, avatar: string, nick = "Ana") => ({ protocolVersion: PROTOCOL_VERSION, accessToken: c.token, nick, avatar });
const sala = (codigo: string) => matchMaker.getLocalRoomById(codigo) as unknown as KingRoom;

describe("sala com amigos: o avatar bloqueado não senta", () => {
  it("nível 2 pede o Dragão: fica PENDENTE, com o motivo e o nível; escolhe um livre e segue", async () => {
    const c = await conta(2);
    const p = ligar(await sdk().create("king", opcoes(c, "dragao")) as SalaSdk);
    await ate(() => p.voce !== null, 5_000, "boas-vindas");
    const room = sala(p.sala.roomId);
    expect(room.state.seats[0].avatar).toBe("");
    await ate(() => p.recusas.length > 0, 3_000, "motivo");
    expect(p.recusas[0]).toMatchObject({ code: "AVATAR_LOCKED", message: "Esse avatar libera no nível 26. Escolha outro." });
    p.sala.send("CLIENT_SET_AVATAR", { avatar: "fenix" }); // ainda bloqueado: recusado, e o assento continua pendente
    await ate(() => p.recusas.length > 1, 3_000, "recusa da troca");
    expect(p.recusas[1].code).toBe("AVATAR_LOCKED");
    expect(room.state.seats[0].avatar).toBe("");
    p.sala.send("CLIENT_SET_AVATAR", { avatar: "panda" });
    await ate(() => room.state.seats[0].avatar === "panda", 3_000, "livre");
  });

  it("quem LIBEROU usa: nível 26 entra de Dragão; nível 20 troca no lobby para o Leão Imperial, mas não para a Fênix", async () => {
    const alto = await conta(26);
    const p = ligar(await sdk().create("king", opcoes(alto, "dragao")) as SalaSdk);
    await ate(() => p.voce !== null, 5_000, "boas-vindas");
    const room = sala(p.sala.roomId);
    expect(room.state.seats[0].avatar).toBe("dragao");
    expect(p.recusas).toEqual([]);
    const medio = await conta(20);
    const q = ligar(await sdk().joinById(p.sala.roomId, opcoes(medio, "coruja", "Beto")) as SalaSdk);
    await ate(() => q.voce !== null, 5_000, "segunda");
    q.sala.send("CLIENT_SET_AVATAR", { avatar: "leao-imperial" });
    await ate(() => room.state.seats[1].avatar === "leao-imperial", 3_000, "liberado no 20");
    q.sala.send("CLIENT_SET_AVATAR", { avatar: "fenix" });
    await ate(() => q.recusas.length > 0, 3_000, "a Fênix é do 23");
    expect(q.recusas[0].code).toBe("AVATAR_LOCKED");
    expect(room.state.seats[1].avatar).toBe("leao-imperial");
  });

  it("sem a resposta do banco, só os livres; e o LIVRE nunca pergunta nada ao banco", async () => {
    const c = await conta(null);
    const p = ligar(await sdk().create("king", opcoes(c, "raposa")) as SalaSdk);
    await ate(() => p.voce !== null, 5_000, "boas-vindas");
    expect(sala(p.sala.roomId).state.seats[0].avatar).toBe("");
    const livre = await conta(26);
    perguntas = [];
    const q = ligar(await sdk().joinById(p.sala.roomId, opcoes(livre, "sapo", "Beto")) as SalaSdk);
    await ate(() => q.voce !== null, 5_000, "segunda");
    expect(sala(p.sala.roomId).state.seats[1].avatar).toBe("sapo");
    expect(perguntas).toEqual([]);
  });

  it("o banco que FALHA (lança) vale como \"não deu para saber\": ninguém é derrubado, e o bloqueado fica pendente", async () => {
    configurarCosmeticos({ doJogador: async () => SEM_COSMETICOS, avataresDoJogador: async () => { throw new Error("fora"); } });
    const c = await conta(26);
    const p = ligar(await sdk().create("king", opcoes(c, "fenix")) as SalaSdk);
    await ate(() => p.voce !== null, 5_000, "boas-vindas");
    expect(sala(p.sala.roomId).state.seats[0].avatar).toBe("");
    expect(p.recusas.map((r) => r.code)).toEqual(["AVATAR_LOCKED"]);
  });

  it("o avatar de quem já está na PARTIDA não é revogado: o nível muda, a pessoa cai e volta com ele", async () => {
    const a = await conta(26);
    const b = await conta(1);
    const p = ligar(await sdk().create("king", opcoes(a, "dragao")) as SalaSdk);
    await ate(() => p.voce !== null, 5_000, "boas-vindas");
    const q = ligar(await sdk().joinById(p.sala.roomId, opcoes(b, "coruja", "Beto")) as SalaSdk);
    await ate(() => q.voce !== null, 5_000, "segunda");
    const room = sala(p.sala.roomId);
    for (const s of [2, 3]) p.sala.send("CLIENT_ADD_BOT", { seat: s });
    await ate(() => room.state.seats.every((x) => x.playerId !== ""), 3_000, "mesa completa");
    for (const x of [p, q]) x.sala.send("CLIENT_SET_READY", { ready: true });
    await ate(() => room.state.status === "playing", 5_000, "começou");
    banco.set(a.sub, ate26(1)); // o banco agora diria outra coisa (não acontece com XP, mas a regra não pode depender disso)
    const r = (p.sala as unknown as { reconnection?: { enabled: boolean } }).reconnection;
    if (r) r.enabled = false;
    p.sala.connection.close(4_100);
    await ate(() => !room.state.seats[0].connected, 3_000, "caiu");
    const de = ligar(await sdk().reconnect(p.voce!.recoveryToken) as SalaSdk);
    await ate(() => de.voce !== null && room.state.seats[0].connected, 5_000, "voltou");
    expect(room.state.seats[0].avatar).toBe("dragao");
    // os bots nunca são especiais
    expect(room.state.seats.filter((x) => x.bot).every((x) => !AVATARES_ESPECIAIS.includes(x.avatar as never))).toBe(true);
  });
});

describe("o banco é compartilhado: pedidos repetidos não viram consultas, e a escolha mais nova vale (revisão 01/12)", () => {
  it("vinte pedidos do Dragão em seguida: UMA consulta ao banco, só recusas, e o assento continua pendente", async () => {
    const c = await conta(2);
    const p = ligar(await sdk().create("king", opcoes(c, "dragao")) as SalaSdk);
    await ate(() => p.voce !== null, 5_000, "boas-vindas");
    await ate(() => p.recusas.length > 0, 3_000, "motivo da entrada");
    for (let i = 0; i < 20; i++) p.sala.send("CLIENT_SET_AVATAR", { avatar: i % 2 ? "dragao" : "fenix" });
    await ate(() => p.recusas.length >= 2, 3_000, "recusas da troca");
    await new Promise((r) => setTimeout(r, 500)); // deixa todos os vinte chegarem
    expect(perguntas.filter((x) => x === c.sub)).toHaveLength(1);
    expect(p.recusas.every((r) => r.code === "AVATAR_LOCKED")).toBe(true);
    expect(sala(p.sala.roomId).state.seats[0].avatar).toBe("");
  });

  it("pedidos ao mesmo tempo, com o banco lento, fazem UMA consulta; e a troca para um livre feita DEPOIS não é desfeita pela resposta", async () => {
    const c = await conta(26);
    let soltar: () => void = () => {};
    const espera = new Promise<void>((r) => { soltar = r; });
    configurarCosmeticos({
      doJogador: async () => SEM_COSMETICOS,
      avataresDoJogador: async (id) => { perguntas.push(id); await espera; return banco.get(id) ?? null; },
    });
    const p = ligar(await sdk().create("king", opcoes(c, "coruja")) as SalaSdk);
    await ate(() => p.voce !== null, 5_000, "boas-vindas");
    const room = sala(p.sala.roomId);
    p.sala.send("CLIENT_SET_AVATAR", { avatar: "fenix" });
    p.sala.send("CLIENT_SET_AVATAR", { avatar: "dragao" });
    await ate(() => perguntas.length > 0, 3_000, "a consulta saiu");
    p.sala.send("CLIENT_SET_AVATAR", { avatar: "panda" });
    await ate(() => room.state.seats[0].avatar === "panda", 3_000, "o livre vale na hora");
    soltar();
    await new Promise((r) => setTimeout(r, 300));
    expect(perguntas.filter((x) => x === c.sub)).toHaveLength(1);
    expect(room.state.seats[0].avatar, "a resposta antiga passou por cima da escolha nova").toBe("panda");
    expect(p.recusas).toEqual([]);
  });

  it("sem a resposta do banco, o motivo NÃO inventa um nível", async () => {
    const c = await conta(null);
    const p = ligar(await sdk().create("king", opcoes(c, "dragao")) as SalaSdk);
    await ate(() => p.recusas.length > 0, 5_000, "motivo");
    expect(p.recusas[0]).toMatchObject({ code: "AVATAR_LOCKED", message: "Não deu para conferir seu nível agora. Escolha um avatar livre ou tente de novo." });
  });
});

describe("os bots nunca recebem um especial", () => {
  it("em qualquer assento e com qualquer ocupação", () => {
    for (let seat = 0; seat < 40; seat++) {
      for (let k = 0; k <= 8; k++) {
        const ocupados = AVATARES.filter((a) => !AVATARES_ESPECIAIS.includes(a)).slice(0, k);
        expect(AVATARES_ESPECIAIS, `assento ${seat}, ${k} ocupados`).not.toContain(avatarDeBot(seat, ocupados));
      }
    }
    // desde a coleção Royal (14/12/2026), os livres são os quatro bichos de sempre E os doze personagens
    expect(AVATARES_LIVRES).toEqual(["leao", "coruja", "panda", "sapo", ...HUMANOS]);
  });
});

describe("a coleção Royal (14/12/2026): personagens humanos LIVRES, mas validados pelo servidor", () => {
  it("entra com um personagem SEM perguntar ao banco, mesmo sem a resposta dele; os bots nunca recebem personagem", async () => {
    const c = await conta(null); // o banco não diria nada
    const p = ligar(await sdk().create("king", opcoes(c, "rainha")) as SalaSdk);
    await ate(() => p.voce !== null, 5_000, "boas-vindas");
    const room = sala(p.sala.roomId);
    expect(room.state.seats[0].avatar).toBe("rainha");
    expect(perguntas).toEqual([]);
    expect(p.recusas).toEqual([]);
    for (const s of [1, 2, 3]) p.sala.send("CLIENT_ADD_BOT", { seat: s });
    await ate(() => room.state.seats.every((x) => x.playerId !== ""), 3_000, "mesa completa");
    for (const b of room.state.seats.filter((x) => x.bot)) expect(HUMANOS as readonly string[]).not.toContain(b.avatar);
  });

  it("no lobby: troca para personagem sem banco; o bicho bloqueado CONTINUA bloqueado; id inexistente é recusado", async () => {
    const c = await conta(1);
    const p = ligar(await sdk().create("king", opcoes(c, "panda")) as SalaSdk);
    await ate(() => p.voce !== null, 5_000, "boas-vindas");
    const room = sala(p.sala.roomId);
    perguntas = [];
    p.sala.send("CLIENT_SET_AVATAR", { avatar: "valete" });
    await ate(() => room.state.seats[0].avatar === "valete", 3_000, "personagem");
    expect(perguntas, "personagem não pergunta ao banco").toEqual([]);
    p.sala.send("CLIENT_SET_AVATAR", { avatar: "dragao" }); // nível 26, a conta é nível 1
    await ate(() => p.recusas.length > 0, 3_000, "recusa do bloqueado");
    expect(p.recusas[0]).toMatchObject({ code: "AVATAR_LOCKED", message: "Esse avatar libera no nível 26. Escolha outro." });
    for (const lixo of ["rei-de-ouros", "Rainha", "rainha ", "humano", "<img src=x onerror=alert(1)>", 7]) {
      p.sala.send("CLIENT_SET_AVATAR", { avatar: lixo as string });
    }
    await ate(() => p.recusas.length >= 7, 3_000, "recusas dos inexistentes");
    expect(p.recusas.slice(1).map((r) => r.code)).toEqual(Array(6).fill("INVALID_PAYLOAD"));
    expect(room.state.seats[0].avatar, "nada mudou").toBe("valete");
  });

  it("dois na mesma mesa não usam o MESMO personagem (a regra do ocupado vale igual)", async () => {
    const a = await conta(1);
    const b = await conta(1);
    const p = ligar(await sdk().create("king", opcoes(a, "princesa")) as SalaSdk);
    await ate(() => p.voce !== null, 5_000, "boas-vindas");
    const q = ligar(await sdk().joinById(p.sala.roomId, opcoes(b, "coruja", "Beto")) as SalaSdk);
    await ate(() => q.voce !== null, 5_000, "segunda");
    q.sala.send("CLIENT_SET_AVATAR", { avatar: "princesa" });
    await ate(() => q.recusas.length > 0, 3_000, "recusa");
    expect(q.recusas[0].code).toBe("AVATAR_TAKEN");
    expect(sala(p.sala.roomId).state.seats[1].avatar).toBe("coruja");
  });

  it("torneio online: inscrição com personagem entra sem banco; com o bicho bloqueado, continua recusada (4016)", async () => {
    const torneio = (c: { token: string }, avatar: string, nick = "Ana") =>
      ({ protocolVersion: PROTOCOL_VERSION, accessToken: c.token, nick, avatar, formato: "mini16" });
    const baixo = await conta(null);
    perguntas = [];
    const s = await sdk().create("torneio", torneio(baixo, "duquesa")) as SalaSdk;
    expect(perguntas).toEqual([]);
    const outro = await conta(1);
    await expect(sdk().joinById(s.roomId, torneio(outro, "fenix", "Beto"))).rejects.toMatchObject({ code: CODIGO.AVATAR_BLOQUEADO });
    const t = await sdk().joinById(s.roomId, torneio(outro, "mestre", "Beto")) as SalaSdk;
    expect(t.roomId).toBe(s.roomId);
  });
});

describe("torneio online: a inscrição NOVA com avatar bloqueado é recusada (4016)", () => {
  const torneio = (c: { token: string }, avatar: string) =>
    ({ protocolVersion: PROTOCOL_VERSION, accessToken: c.token, nick: "Ana", avatar, formato: "mini16" });
  it("nível 5 pede o Macaco (6): recusada com o motivo; com o Sapo, entra; e quem liberou entra de Macaco", async () => {
    const baixo = await conta(5);
    await expect(sdk().create("torneio", torneio(baixo, "macaco"))).rejects.toMatchObject({ code: CODIGO.AVATAR_BLOQUEADO });
    const s = await sdk().create("torneio", torneio(baixo, "sapo")) as SalaSdk;
    const alto = await conta(6);
    const t = await sdk().joinById(s.roomId, { ...torneio(alto, "macaco"), nick: "Beto" }) as SalaSdk;
    expect(t.roomId).toBe(s.roomId);
  });
});
