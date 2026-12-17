/**
 * AS VOLTAS ONLINE, UMA POR CONTA E POR MODALIDADE (01/12/2026), com a sessão como o SDK a guarda:
 *   • a entrada, o abandono e o prazo de uma conta nunca tocam na volta de outra, nem se a conta mudar no meio;
 *   • a volta de versão anterior, que não diz de quem é, não aparece, não é usada e não é apagada: a pessoa é
 *     orientada a entrar pelo código, e é o servidor que confere a conta.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "@colyseus/sdk";
import { anotarContaDoAparelho, MARCA_DA_CONTA } from "../auth/contaDoAparelho.js";
import { esquecerPortaDeAutenticacao } from "../auth/clienteSupabase.js";
import { CHAVES_DAS_VOLTAS, exclusaoConfigurada } from "../auth/servicosDaConta.js";
import { MARCADOR_DE_SESSAO } from "../auth/sessaoNativa.js";
import type { SessaoKing } from "../net/clienteKing.js";
import { esquecerSeFor, guardarRecuperacao, lerRecuperacao, recuperacaoConferivel, trocarRecuperacao } from "../net/recuperacao.js";
import { anotarEntradaOnline, orientacaoDaVoltaAntiga, ORIENTACAO_DA_SALA, ORIENTACAO_DO_TORNEIO } from "../net/voltaAntiga.js";
import {
  esquecerUltimoTorneio, gravarPrazoDoServidor, guardarQuemNoTorneio, guardarUltimoTorneio, lerUltimoTorneio,
  PRAZO_DE_VOLTA_MS, quemNoTorneio, renovarUltimoTorneio, ultimoTorneioExpirado,
} from "../torneio/online/registro.js";
import { useTorneioOnline } from "../torneio/online/useTorneioOnline.js";
import { torneioParaVoltar } from "../torneio/online/useTorneioParaVoltar.js";
import { abridorDeTorneio } from "../torneio/online/sessao.js";
import { apagarSavesDaConta, cofreDaConta, cofreDaVolta, CONTA_DESCONHECIDA, donoDosSaves, idDoToken } from "./donoDosSaves.js";
import { montarHook, prepararAmbienteDeHook } from "./rodarHook.js";
import { useKingOnline } from "./useKingOnline.js";
import { conferirEAplicar } from "./useSalaParaVoltar.js";

const CHAVE = "sb-abcdefgh-auth-token";
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

let local: Map<string, string>;
let desfazer = () => {};
beforeEach(() => {
  local = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => local.get(k) ?? null,
    setItem: (k: string, v: string) => { local.set(k, v); },
    removeItem: (k: string) => { local.delete(k); },
  });
  vi.stubEnv("VITE_SUPABASE_URL", "https://abcdefgh.supabase.co");
  vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "chave-publica");
  desfazer = prepararAmbienteDeHook();
  const g = globalThis as unknown as { window: object; document: object };
  Object.assign(g.window, {
    setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout,
    setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval,
    addEventListener() {}, removeEventListener() {}, location: { hostname: "localhost", protocol: "http:" },
  });
  Object.assign(g.document, { addEventListener() {}, removeEventListener() {}, visibilityState: "visible" });
});
afterEach(() => { desfazer(); anotarContaDoAparelho(null); vi.restoreAllMocks(); esquecerPortaDeAutenticacao(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const tokenDe = (id: string) => [b64({ alg: "HS256", typ: "JWT" }), b64({ sub: id, exp: Math.floor(Date.now() / 1000) + 3600 }), "x"].join(".");
/** `null` = sem conta; `"?"` = há sessão, mas não se sabe de quem. */
const entrar = (id: string | null) => {
  if (id === null) local.delete(CHAVE);
  else local.set(CHAVE, id === "?" ? "sessão ilegível" : JSON.stringify({ access_token: "x.y.z", user: { id } }));
};
const NICKS: Record<string, string> = { [A]: "Ana", [B]: "Beto" };
const jogarCom = (id: string, sala: string, torneio: string) => {
  entrar(id);
  guardarRecuperacao(`${sala}:credencial`);
  guardarUltimoTorneio(torneio);
  guardarQuemNoTorneio(torneio, { nick: NICKS[id], avatar: "coruja" });
};
const visiveis = () => [lerRecuperacao(), torneioParaVoltar()?.codigo ?? null];
/** Tudo o que está guardado com o sufixo desta conta, byte a byte. */
const de = (id: string) => JSON.stringify([...local].filter(([k]) => k.endsWith(`:${id}`)).sort());

describe("cada conta tem a própria volta, por modalidade", () => {
  it("alternar A → B → A: B joga nas duas modalidades, e as voltas de A continuam idênticas, byte a byte", () => {
    jogarCom(A, "0315", "123456");
    const daA = de(A);
    jogarCom(B, "0777", "654321");
    expect(visiveis()).toEqual(["0777:credencial", "654321"]);
    expect(quemNoTorneio("654321")).toEqual({ nick: "Beto", avatar: "coruja" });
    expect(de(A)).toBe(daA);
    const daB = de(B);
    for (const [id, v] of [[A, ["0315:credencial", "123456"]], [B, ["0777:credencial", "654321"]], [null, [null, null]], ["?", [null, null]], [A, ["0315:credencial", "123456"]]] as const) {
      entrar(id);
      expect(visiveis()).toEqual(v);
    }
    expect([de(A), de(B)]).toEqual([daA, daB]);
    expect([...local.keys()].filter((k) => k === "king:recovery" || k === "king:torneio-online"), "nada na chave sem dono").toEqual([]);
  });

  it("as DUAS contas na mesma sala e no mesmo torneio: abandono, renovação e prazo de uma não mexem na outra", () => {
    jogarCom(A, "0315", "123456");
    jogarCom(B, "0315", "123456");
    const daA = de(A);
    trocarRecuperacao("0315:credencial", "0315:renovada");
    renovarUltimoTorneio("123456", Date.now() + 1_000);
    gravarPrazoDoServidor("123456", 60_000);
    expect(de(A)).toBe(daA);
    esquecerSeFor("0315:renovada");
    esquecerUltimoTorneio();
    expect(visiveis()).toEqual([null, null]);
    expect(de(A)).toBe(daA);
    entrar(A);
    expect(visiveis()).toEqual(["0315:credencial", "123456"]);
    expect(quemNoTorneio("123456")).toEqual({ nick: "Ana", avatar: "coruja" });
    // e uma modalidade não toca na outra
    esquecerUltimoTorneio();
    expect(visiveis()).toEqual(["0315:credencial", null]);
  });

  it("a EXPIRAÇÃO do torneio é de cada conta: a de B vencida não apaga nem esconde a de A", () => {
    const agora = Date.now();
    jogarCom(A, "0315", "123456");
    entrar(B);
    guardarUltimoTorneio("654321", agora - PRAZO_DE_VOLTA_MS - 1);
    expect([lerUltimoTorneio(), ultimoTorneioExpirado()]).toEqual([null, "654321"]);
    esquecerUltimoTorneio(); // é o que a tela faz com o registro vencido
    entrar(A);
    expect([lerUltimoTorneio(), ultimoTorneioExpirado()]).toEqual(["123456", null]);
  });

  it("a Home só pergunta ao servidor pela sala DESTA conta; se a conta mudar durante a resposta, só a perguntada some", async () => {
    jogarCom(A, "0315", "123456");
    jogarCom(B, "0777", "654321");
    const perguntas: string[] = [];
    entrar(A);
    expect(await conferirEAplicar(async (c) => { perguntas.push(c); entrar(B); return "encerrada"; })).toBe(true);
    expect(perguntas).toEqual(["0315:credencial"]);
    expect(lerRecuperacao()).toBe("0777:credencial");
    entrar(A);
    expect(lerRecuperacao()).toBeNull();
    for (const id of [A, null, "?"]) {
      entrar(id);
      expect(await conferirEAplicar(async (c) => { perguntas.push(c); return "encerrada"; })).toBe(false);
    }
    expect(perguntas).toHaveLength(1);
  });

  it("sem conta tem a própria volta; sem saber de quem é a sessão, nada é lido nem gravado", () => {
    entrar(null);
    guardarRecuperacao("0001:sem-conta");
    entrar("?");
    expect([donoDosSaves(), cofreDaVolta()]).toEqual([CONTA_DESCONHECIDA, null]);
    const antes = JSON.stringify([...local]);
    jogarSemSaber();
    expect(JSON.stringify([...local])).toBe(antes);
    entrar(A);
    expect(visiveis()).toEqual([null, null]);
    entrar(null);
    expect([lerRecuperacao(), recuperacaoConferivel()]).toEqual(["0001:sem-conta", true]);
  });
  const jogarSemSaber = () => { guardarRecuperacao("0002:x"); guardarUltimoTorneio("111111"); anotarEntradaOnline(cofreDaVolta()); };

  it("no APP (sessão no cofre do sistema), vale o id anotado", () => {
    local.set(MARCADOR_DE_SESSAO, "1");
    local.set(MARCA_DA_CONTA, A);
    guardarRecuperacao("0315:da-a");
    local.set(MARCA_DA_CONTA, B);
    expect(lerRecuperacao()).toBeNull();
    local.set(MARCA_DA_CONTA, A);
    expect(lerRecuperacao()).toBe("0315:da-a");
  });

  it("no APP, com o cofre do sistema fechado (sessão só na memória): a volta gravada é a que a Home lê, e some ao sair", async () => {
    // sem sessão no localStorage e com o marcador apagado: nada no aparelho diz quem é
    anotarContaDoAparelho(A);
    local.delete(MARCA_DA_CONTA);
    expect(donoDosSaves()).toBeNull();
    guardarRecuperacao("0315:da-a", cofreDaConta(A)); // como a entrada confirmada pelo servidor grava
    guardarUltimoTorneio("123456", undefined, undefined, cofreDaConta(A));
    expect(visiveis()).toEqual(["0315:da-a", "123456"]);
    anotarContaDoAparelho(B);
    local.delete(MARCA_DA_CONTA);
    expect(visiveis(), "outra conta nesta execução").toEqual([null, null]);
    anotarContaDoAparelho(null);
    expect(visiveis(), "saiu, ou o app reabriu sem sessão").toEqual([null, null]);
    expect(de("sem-conta")).toBe("[]");
    // a sessão guardada, quando existe, manda mais do que a memória
    anotarContaDoAparelho(A);
    entrar(B);
    expect(visiveis()).toEqual([null, null]);
  });

  it("excluir a conta A apaga só as voltas de A: as de B e as sem dono ficam", () => {
    for (const [k, v] of ANTIGAS) local.set(k, v);
    jogarCom(B, "0777", "654321");
    jogarCom(A, "0315", "123456");
    anotarEntradaOnline(cofreDaVolta());
    const daB = de(B);
    apagarSavesDaConta(donoDosSaves(), CHAVES_DAS_VOLTAS);
    expect([de(A), de(B)]).toEqual(["[]", daB]);
    for (const [k, v] of ANTIGAS) expect(local.get(k)).toBe(v);
  });
});

const ANTIGAS: [string, string][] = [
  ["king:recovery", "0999:bearer-de-alguem"],
  ["king:recovery:conferivel", "0999:bearer-de-alguem"],
  ["king:torneio-online", JSON.stringify({ codigo: "999999", vistoEm: Date.now(), prazoAte: null, quem: { nick: "Alguém", avatar: "leao" } })],
];

describe("volta de versão anterior, sem dono: nunca é usada, passada a alguém nem apagada", () => {
  it("ninguém a vê, e nada é perguntado ao servidor; jogar, abandonar e expirar não mudam nenhum byte dela", async () => {
    for (const [k, v] of ANTIGAS) local.set(k, v);
    for (const id of [A, B, null, "?"]) {
      entrar(id);
      const conferir = vi.fn(async () => "encerrada" as const);
      expect(visiveis()).toEqual([null, null]);
      expect(await conferirEAplicar(conferir)).toBe(false);
      expect(conferir).not.toHaveBeenCalled();
      esquecerSeFor("0999:bearer-de-alguem");
      expect(trocarRecuperacao("0999:bearer-de-alguem", "0999:roubada")).toBe(false);
      renovarUltimoTorneio("999999");
      esquecerUltimoTorneio();
    }
    jogarCom(A, "0999", "999999"); // a mesma sala e o mesmo torneio, agora confirmados pelo servidor
    expect(visiveis()).toEqual(["0999:credencial", "999999"]);
    for (const [k, v] of ANTIGAS) expect(local.get(k), k).toBe(v);
  });

  it("o toque de uma volta atrasada também não a usa: sem volta da conta, nenhuma conexão é aberta", async () => {
    for (const [k, v] of ANTIGAS) local.set(k, v);
    entrar(B);
    const abrir = vi.fn();
    const h = await montarHook(() => useKingOnline(abrir as never), null);
    h.atual.voltarParaSala();
    for (let i = 0; i < 8; i++) await h.deixarPassar();
    expect(abrir).not.toHaveBeenCalled();
    expect(h.atual.conexao).toBe("erro");
    expect(local.get("king:recovery")).toBe("0999:bearer-de-alguem");
    await h.desmontar();
  });

  it("a orientação aparece para cada conta até ELA entrar online, e nunca diz um código", () => {
    entrar(A);
    expect(orientacaoDaVoltaAntiga(), "sem volta antiga").toBeNull();
    for (const [k, v] of ANTIGAS) local.set(k, v);
    const tudo = `${ORIENTACAO_DA_SALA} ${ORIENTACAO_DO_TORNEIO}`;
    expect(orientacaoDaVoltaAntiga()).toBe(tudo);
    anotarEntradaOnline(cofreDaVolta());
    expect(orientacaoDaVoltaAntiga()).toBeNull();
    entrar(B);
    expect(orientacaoDaVoltaAntiga(), "B ainda não entrou").toBe(tudo);
    entrar(null);
    expect(orientacaoDaVoltaAntiga()).toBe(tudo);
    entrar("?");
    expect(orientacaoDaVoltaAntiga()).toBeNull();
    expect(tudo).not.toMatch(/\d/);
    // o campo ao lado do aviso é o da SALA: o código do torneio vai na tela dele, e nunca aqui
    expect(ORIENTACAO_DA_SALA).toMatch(/partida.*Digite aqui.*código da sala.*mesma conta.*servidor confere/);
    expect(ORIENTACAO_DO_TORNEIO).toMatch(/torneio.*Mini-torneio online e digite lá/);
    expect(ORIENTACAO_DO_TORNEIO).not.toMatch(/aqui/);
    local.delete("king:recovery");
    entrar(B);
    expect(orientacaoDaVoltaAntiga()).toBe(ORIENTACAO_DO_TORNEIO);
  });

  it("só o torneio antigo: a orientação some com o prazo dele", () => {
    entrar(A);
    local.set("king:torneio-online", JSON.stringify({ codigo: "999999", vistoEm: 1_000_000 }));
    expect(orientacaoDaVoltaAntiga(1_000_000 + PRAZO_DE_VOLTA_MS - 1)).toBe(ORIENTACAO_DO_TORNEIO);
    expect(orientacaoDaVoltaAntiga(1_000_000 + PRAZO_DE_VOLTA_MS)).toBeNull();
  });

  it("publicação SEM contas: não há de quem separar, e a chave de sempre continua valendo", () => {
    vi.stubEnv("VITE_SUPABASE_URL", "");
    for (const [k, v] of ANTIGAS) local.set(k, v);
    expect(visiveis()).toEqual(["0999:bearer-de-alguem", "999999"]);
    expect(orientacaoDaVoltaAntiga()).toBeNull();
    anotarEntradaOnline(cofreDaVolta());
    expect([...local.keys()]).toEqual(ANTIGAS.map(([k]) => k));
  });
});

describe("a conta muda NO MEIO da partida: tudo continua na volta de quem entrou", () => {
  type Ouvinte = (m?: unknown) => void;
  function salaFalsa() {
    const ouvintes: Record<string, Ouvinte> = {};
    const s = {
      roomCode: "0315", ao: (t: string, fn: Ouvinte) => { ouvintes[t] = fn; return () => {}; },
      aoMudarEstado() {}, aoErro() {}, aoCair() {}, aoVoltar() {}, aoSair() {}, enviar() {}, sair() {},
      ausentar: async () => "0315:final", abandonar: async () => true, credencial: () => "0315:da-volta",
      estado: () => ({ status: "playing", seats: [] }),
    } as unknown as SessaoKing;
    /** O servidor diz de quem é o lugar: a conta verificada, ou ninguém. */
    const boasVindas = (recoveryToken: string, conta: string | null = A) =>
      ouvintes.SERVER_WELCOME({ you: { seat: 0, recoveryToken, playerId: conta ?? "sorteado", identidadePermanente: conta !== null } });
    return { s, boasVindas };
  }
  const passar = async (h: { deixarPassar(): Promise<void> }) => { for (let i = 0; i < 10; i++) await h.deixarPassar(); };

  it.each(["ausentar", "abandonar"] as const)("SALA: entrar como A, virar B, renovar e %s", async (fim) => {
    jogarCom(B, "0777", "654321");
    const daB = de(B);
    entrar(A);
    const f = salaFalsa();
    const h = await montarHook(() => useKingOnline(async () => f.s), null);
    h.atual.criarSala("Ana", "leao");
    await passar(h);
    entrar(B); // antes até das boas-vindas
    f.boasVindas("0315:t1");
    f.boasVindas("0315:t2");
    expect(de(B)).toBe(daB);
    entrar(A);
    expect(lerRecuperacao()).toBe("0315:t2");
    entrar(B);
    if (fim === "ausentar") h.atual.ausentarDaSala(); else await h.atual.abandonarSala();
    await passar(h);
    expect(de(B)).toBe(daB);
    entrar(A);
    expect(lerRecuperacao()).toBe(fim === "ausentar" ? "0315:final" : null);
    await h.desmontar();
  });

  it("SALA: a conta NASCE com a entrada, e a volta já é dela", async () => {
    entrar(null);
    const f = salaFalsa();
    const h = await montarHook(() => useKingOnline(async () => { entrar(A); return f.s; }), null);
    h.atual.criarSala("Ana", "leao");
    await passar(h);
    f.boasVindas("0315:t1");
    expect(lerRecuperacao()).toBe("0315:t1");
    entrar(null);
    expect(lerRecuperacao()).toBeNull();
    entrar(A);
    await h.desmontar();
  });

  it("SALA: a VOLTA usa e renova a credencial de A, mesmo que a conta mude durante a conexão", async () => {
    jogarCom(B, "0777", "654321");
    jogarCom(A, "0315", "123456");
    const daB = de(B);
    const f = salaFalsa();
    const pedidos: unknown[] = [];
    const h = await montarHook(() => useKingOnline(async (p) => { pedidos.push(p); entrar(B); return f.s; }), null);
    h.atual.voltarParaSala();
    await passar(h);
    f.boasVindas("0315:t9");
    expect(pedidos).toEqual([{ tipo: "voltar", recoveryToken: "0315:credencial" }]);
    expect(de(B)).toBe(daB);
    entrar(A);
    expect(lerRecuperacao()).toBe("0315:t9");
    await h.desmontar();
  });

  it.each(["prazo", "abandono"] as const)("TORNEIO: entrar como A, virar B e receber do servidor o %s", async (fato) => {
    jogarCom(B, "0777", "654321");
    const daB = de(B);
    entrar(A);
    const ouvintes: Record<string, Ouvinte> = {};
    let caiu: Ouvinte = () => {};
    const s = {
      codigo: "123456", ao: (t: string, fn: Ouvinte) => { ouvintes[t] = fn; return () => {}; },
      aoMudarEstado() {}, aoCair: (fn: Ouvinte) => { caiu = fn; }, aoVoltar() {}, aoSair() {}, enviar() {}, sair() {}, estado: () => null,
    };
    const h = await montarHook(() => useTorneioOnline((async () => s) as never), null);
    h.atual.entrar("123456", "Ana", "coruja");
    await passar(h);
    expect(h.atual.conexao).toBe("conectado");
    entrar(B);
    if (fato === "prazo") { ouvintes.TORNEIO_PRAZO({ restaMs: 120_000, motivo: "ausencia" }); caiu(); } else ouvintes.TORNEIO_SAIU({ message: "Saiu" });
    await passar(h);
    expect(de(B)).toBe(daB);
    expect(visiveis()).toEqual(["0777:credencial", "654321"]);
    entrar(A);
    expect(torneioParaVoltar()).toEqual(fato === "prazo" ? { codigo: "123456", prazo: "2:00", quem: { nick: "Ana", avatar: "coruja" } } : null);
    expect(orientacaoDaVoltaAntiga()).toBeNull();
    await h.desmontar();
  });

  // A conta muda DURANTE a conexão (outra aba, "Já tenho uma conta", sessão perdida): vale quem de fato entrou.
  it.each([["B, que já tinha volta", B], ["ninguém (sessão perdida)", null], ["uma sessão desconhecida", "?"]])("SALA: pedir a entrada como A e a conta virar %s antes de conectar", async (_, depois) => {
    jogarCom(B, "0777", "654321");
    const daB = de(B);
    entrar(A);
    const f = salaFalsa();
    const h = await montarHook(() => useKingOnline(async () => { entrar(depois); return f.s; }), null);
    h.atual.criarSala("Ana", "leao");
    await passar(h);
    f.boasVindas("0315:t1", A);
    f.boasVindas("0315:t2", A);
    expect(de(B)).toBe(daB);
    expect(de("sem-conta")).toBe("[]");
    entrar(A);
    expect(lerRecuperacao()).toBe("0315:t2");
    entrar(B);
    expect(lerRecuperacao()).toBe("0777:credencial");
    await h.desmontar();
  });

  it("SALA: sem conta confirmada pelo servidor, a volta é de quem pediu a entrada", async () => {
    jogarCom(B, "0777", "654321");
    const daB = de(B);
    entrar(A);
    const f = salaFalsa();
    const h = await montarHook(() => useKingOnline(async () => { entrar(B); return f.s; }), null);
    h.atual.criarSala("Ana", "leao");
    await passar(h);
    f.boasVindas("0315:t1", null);
    expect(de(B)).toBe(daB);
    entrar(A);
    expect(lerRecuperacao()).toBe("0315:t1");
    await h.desmontar();
  });

  it.each([["B, que já tinha volta", B, A], ["ninguém (sessão perdida)", null, A], ["A, que nasceu com a entrada", A, null]])("TORNEIO: a conta vira %s antes de conectar", async (_, depois, antes) => {
    jogarCom(B, "0777", "654321");
    const daB = de(B);
    entrar(antes);
    const s = {
      codigo: "123456", conta: A, ao: () => {}, aoMudarEstado() {}, aoCair() {}, aoVoltar() {}, aoSair() {}, enviar() {}, sair() {}, estado: () => null,
    };
    const h = await montarHook(() => useTorneioOnline((async () => { entrar(depois); return s; }) as never), null);
    h.atual.entrar("123456", "Ana", "coruja");
    await passar(h);
    expect(h.atual.conexao).toBe("conectado");
    expect(de(B)).toBe(daB);
    expect(de("sem-conta")).toBe("[]");
    entrar(A);
    expect(torneioParaVoltar()).toMatchObject({ codigo: "123456", quem: { nick: "Ana" } });
    await h.desmontar();
  });

  it("TORNEIO: a conta da sessão é a do TOKEN enviado ao servidor, ao criar e ao entrar", async () => {
    const sala = { roomId: "123456", state: undefined, onStateChange() {}, onMessage() {}, onDrop() {}, onReconnect() {}, onLeave() {}, send() {}, leave() {} };
    expect(idDoToken(tokenDe(A))).toBe(A);
    expect([idDoToken("lixo"), idDoToken("a.b.c")]).toEqual([null, null]);
    const enviados: unknown[] = [];
    vi.spyOn(Client.prototype, "create").mockImplementation((async (_: unknown, o: { accessToken?: string }) => { enviados.push(o.accessToken); return sala; }) as never);
    vi.spyOn(Client.prototype, "joinById").mockImplementation((async (_: unknown, o: { accessToken?: string }) => { enviados.push(o.accessToken); return sala; }) as never);
    // a conta do aparelho vira B assim que o token de A é lido
    const abrir = abridorDeTorneio("ws://127.0.0.1:1", { token: async () => { entrar(B); return tokenDe(A); } });
    for (const pedido of [{ tipo: "criar", formato: "mini16" }, { tipo: "entrar", codigo: "123456" }]) {
      entrar(A);
      expect((await abrir({ ...pedido, nick: "Ana", avatar: "coruja" } as never)).conta).toBe(A);
    }
    expect(enviados).toEqual([tokenDe(A), tokenDe(A)]);
  });
});

describe("excluir a conta, pelo caminho real", () => {
  it.each([false, true])("apaga as voltas da conta do TOKEN (a sessão sumiu antes da limpeza: %s); as outras e as sem dono ficam", async (sumiu) => {
    for (const [k, v] of ANTIGAS) local.set(k, v);
    jogarCom(B, "0777", "654321");
    jogarCom(A, "0315", "123456");
    const daB = de(B);
    const exp = Math.floor(Date.now() / 1000) + 3600;
    local.set(CHAVE, JSON.stringify({ access_token: tokenDe(A), refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: exp, user: { id: A, aud: "authenticated" } }));
    vi.stubGlobal("fetch", async (url: unknown) => {
      if (!String(url instanceof Request ? url.url : url).includes("/functions/v1/excluir-conta")) return new Response(JSON.stringify({ id: A, identities: [] }), { status: 200, headers: { "content-type": "application/json" } });
      if (sumiu) local.delete(CHAVE);
      return new Response(JSON.stringify({ estado: "excluida", apple: "nao-se-aplica" }), { status: 200 });
    });
    expect(await exclusaoConfigurada()!.excluir()).toEqual({ tipo: "excluida", apple: "nao-se-aplica" });
    expect([de(A), de(B)]).toEqual(["[]", daB]);
    for (const [k, v] of ANTIGAS) expect(local.get(k), k).toBe(v);
  });
});
