// O MINI-TORNEIO ONLINE DE PONTA A PONTA — servidor Colyseus REAL, WebSocket real, tokens reais.
//
// Cada humano é um cliente independente: entra no torneio com a própria conta, recebe a mesa dele
// e joga a partida dentro de uma KingRoom, decidindo só pela própria visão. Os bots completam as
// vagas. Nenhum resultado é dado pelo teste: as mesas com humano são jogadas carta a carta pelo
// protocolo, as de bots pelo motor no servidor, e quem classifica e avança é o servidor.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boot, type ColyseusTestServer } from "@colyseus/testing";
import { matchMaker } from "colyseus";
import { classificar } from "@king/engine";
import { configurarVerificador, restaurarVerificador } from "../auth/identidade.js";
import { configurarTempos, restaurarTempos } from "../match/tempos.js";
import { configurarProgresso, restaurarProgresso } from "../progresso/servico.js";
import { configurarPoliticaDeXp, POLITICA_PROVISORIA, restaurarPoliticaDeXp, xpDoTorneio } from "../progresso/politicaDeXp.js";
import { creditoValido, type CreditoDoTorneio } from "../progresso/creditoDoTorneio.js";
import { servidor } from "../app.js";
import { PROTOCOL_VERSION } from "../protocol/index.js";
import {
  configurarCapacidade, configurarSementeDoProximoTorneio, marcarEncerramentoDoProcesso, recuperarTorneios, restaurarCapacidade,
  type TorneioRoom,
} from "./TorneioRoom.js";
import type { KingRoom } from "./KingRoom.js";
import { armazemEmDisco, configurarArmazem } from "../torneio/armazem.js";
import { confirmar, criarTorneio, inscrever, mesasDaFase, type TorneioOnline } from "../torneio/coordenador.js";
import { iniciar } from "../testes/torneioReproduzivel.js";
import { Participante, ate, criarEmissor, lerEstado, type ClienteSdk, type Emissor, type SalaSdk } from "../torneio/apoioDeTeste.js";

let emissor: Emissor;
let colyseus: ColyseusTestServer;
const creditos: unknown[] = [];
/** Créditos de TORNEIO (política por modalidade): só caem aqui com a política LIGADA. */
const torneios: CreditoDoTorneio[] = [];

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
  creditos.length = 0;
  torneios.length = 0;
  // XP: qualquer crédito pedido por uma mesa de torneio cai aqui — e o teste exige que nada caia.
  configurarProgresso({ estado: "closed", partidaEncerrada: (p) => { creditos.push(p); }, torneioEncerrado: (c) => { torneios.push(c); } });
});
afterEach(async () => {
  restaurarPoliticaDeXp();
  delete process.env.KING_XP_PROPORCIONAL;
  delete process.env.KING_TORNEIO_UM_HUMANO;
  restaurarTempos();
  restaurarProgresso();
  restaurarCapacidade();
  configurarArmazem(undefined);
  await colyseus.cleanup();
});

const sdk = () => colyseus.sdk as unknown as ClienteSdk;
let contas = 0;
async function humano(nick: string): Promise<Participante> {
  const sub = `00000000-0000-4000-8000-${String(++contas).padStart(12, "0")}`;
  return new Participante(sdk(), sub, await emissor.token(sub), nick);
}

/** Uma semente em que os humanos 0..h-1 caem na MESMA mesa inicial (ou em mesas DIFERENTES). */
function sementeCom(formato: "mini16" | "copa32", h: number, juntos: boolean): number {
  for (let s = 1; s < 10_000; s++) {
    const t: TorneioOnline = criarTorneio({ id: "x", codigo: "000000", formato, agora: 0, semente: s });
    for (let i = 0; i < h; i++) { inscrever(t, { playerId: `p${i}` }); confirmar(t, `p${i}`, true); }
    iniciar(t, "p0", 0);
    const mesas = new Set(mesasDaFase(t, 0).filter((m) => m.assentos.some((id) => id < h)).map((m) => m.id));
    if (juntos ? mesas.size === 1 : mesas.size === h) return s;
  }
  throw new Error("semente não encontrada");
}

function salaDoTorneio(codigo: string): TorneioRoom {
  return matchMaker.getLocalRoomById(codigo) as unknown as TorneioRoom;
}

/** Lobby com `n` humanos confirmados; devolve [anfitrião, ...demais] e o código. */
async function lobbyCom(n: number, formato: "mini16" | "copa32" = "mini16"): Promise<{ hs: Participante[]; codigo: string }> {
  const hs: Participante[] = [];
  for (let i = 0; i < n; i++) hs.push(await humano(`H${i}`));
  const codigo = await hs[0].criar(formato);
  for (const h of hs.slice(1)) await h.entrar(codigo);
  await ate(() => hs.every((h) => h.estado.participantes.length === n), 5_000, "inscritos");
  for (const h of hs) h.sala!.send("TORNEIO_CONFIRMAR", { confirmado: true });
  await ate(() => hs[0].estado.participantes.every((p) => p.confirmado), 5_000, "confirmações");
  return { hs, codigo };
}

async function ateCampeao(hs: Participante[], ms = 120_000): Promise<void> {
  await ate(() => hs[0].estado.status === "encerrado", ms, "campeão");
}

/** Confere a chave inteira contra o servidor: 2 por mesa, cruzamento, classificação pela cadeia oficial. */
function conferirChave(codigo: string): TorneioOnline {
  const t = salaDoTorneio(codigo).torneioParaTeste();
  expect(t.status).toBe("encerrado");
  const fases = Math.max(...t.mesas.map((m) => m.fase)) + 1;
  for (let f = 0; f < fases; f++) {
    const mesas = t.mesas.filter((m) => m.fase === f);
    expect(mesas).toHaveLength(t.participantes.length / 4 / 2 ** f);
    for (const m of mesas) {
      expect(m.resultado).not.toBeNull();
      expect(m.resultado!.classificacao.ordem).toEqual(classificar(m.assentos, m.resultado!.fatos, m.semente).ordem);
    }
    if (f > 0) {
      const anteriores = t.mesas.filter((m) => m.fase === f - 1).sort((a, b) => a.indice - b.indice);
      mesas.sort((a, b) => a.indice - b.indice).forEach((m, k) => {
        const a = anteriores[2 * k].resultado!.classificacao.ordem;
        const b = anteriores[2 * k + 1].resultado!.classificacao.ordem;
        expect(m.assentos).toEqual([a[0], b[1], b[0], a[1]]);
      });
    }
  }
  const final = t.mesas.find((m) => m.fase === fases - 1)!;
  expect(t.campeao).toBe(final.resultado!.classificacao.ordem[0]);
  return t;
}

// ═══════════════════════════════ PORTA DE ENTRADA ═══════════════════════════════

describe("entrada e autorização", () => {
  it("sem conta verificada não há torneio: sem token (4005), token adulterado (4003), servidor sem provedor (4006)", async () => {
    const o = { protocolVersion: PROTOCOL_VERSION, formato: "mini16" };
    await expect(sdk().create("torneio", o)).rejects.toMatchObject({ code: 4005 });
    const forjado = await emissor.token("intruso", { chave: emissor.chaveIntrusa });
    await expect(sdk().create("torneio", { ...o, accessToken: forjado })).rejects.toMatchObject({ code: 4003 });
    configurarVerificador(null);
    try {
      await expect(sdk().create("torneio", { ...o, accessToken: "x" })).rejects.toMatchObject({ code: 4006 });
    } finally {
      configurarVerificador(emissor.verificador);
    }
  });

  it("formato desconhecido é recusado (4013)", async () => {
    const h = await humano("A");
    await expect(sdk().create("torneio", h.opcoes({ formato: "mini64" }))).rejects.toMatchObject({ code: 4013 });
  });

  it("o estado público não carrega conta de ninguém", async () => {
    const { hs } = await lobbyCom(3);
    const publico = JSON.stringify(hs[1].sala!.state);
    for (const h of hs) {
      expect(publico).not.toContain(h.sub);
      expect(publico).not.toContain(h.token);
    }
    expect(hs[0].voce?.anfitriao).toBe(true);
    expect(hs[1].voce?.anfitriao).toBe(false);
  });

  it("a MESMA conta não ocupa duas vagas: a segunda conexão substitui a primeira", async () => {
    const { hs, codigo } = await lobbyCom(2);
    const gemeo = new Participante(sdk(), hs[1].sub, hs[1].token, "Gêmeo");
    await gemeo.entrar(codigo);
    await ate(() => hs[1].saiu !== null, 5_000, "conexão antiga fechada");
    expect(hs[0].estado.participantes).toHaveLength(2);
  });

  it("uma conta, um torneio ativo: entrar em outro é recusado (4012)", async () => {
    const { hs } = await lobbyCom(2);
    const outro = await humano("Outro");
    const codigo2 = await outro.criar("mini16");
    await expect(sdk().joinById(codigo2, hs[1].opcoes())).rejects.toMatchObject({ code: 4012 });
  });

  it("ritmo de criação por conta (4011) e teto de torneios no servidor (4011)", async () => {
    configurarCapacidade({ criacoesPorConta: 2 });
    const h = await humano("Serial");
    for (let i = 0; i < 2; i++) {
      const c = await h.criar("mini16");
      await h.sala!.leave(true);
      await ate(() => !matchMaker.getLocalRoomById(c), 5_000, "lobby vazio descartado");
    }
    await expect(sdk().create("torneio", h.opcoes({ formato: "mini16" }))).rejects.toMatchObject({ code: 4011 });

    restaurarCapacidade();
    configurarCapacidade({ torneiosAtivos: 1 });
    const a = await humano("A");
    await a.criar("mini16");
    const b = await humano("B");
    await expect(sdk().create("torneio", b.opcoes({ formato: "mini16" }))).rejects.toMatchObject({ code: 4011 });
  });

  it("só o anfitrião inicia; com um confirmado não inicia; quem não confirmou fica de fora", async () => {
    const hs = [await humano("Ana"), await humano("Bia"), await humano("Caio")];
    const codigo = await hs[0].criar("mini16");
    await hs[1].entrar(codigo);
    await hs[2].entrar(codigo);
    await ate(() => hs[0].estado.participantes.length === 3, 5_000, "inscritos");
    hs[0].sala!.send("TORNEIO_CONFIRMAR", { confirmado: true });
    hs[1].sala!.send("TORNEIO_INICIAR", {});
    await ate(() => hs[1].recusas.some((r) => r.code === "NAO_ANFITRIAO"), 5_000, "recusa não-anfitrião");
    hs[0].sala!.send("TORNEIO_INICIAR", {});
    await ate(() => hs[0].recusas.some((r) => r.code === "HUMANOS_INSUFICIENTES"), 5_000, "recusa 1 humano");
    hs[1].sala!.send("TORNEIO_CONFIRMAR", { confirmado: true });
    await ate(() => hs[0].estado.participantes.filter((p) => p.confirmado).length === 2, 5_000, "2 confirmados");
    hs[0].sala!.send("TORNEIO_INICIAR", {});
    await ate(() => hs[0].estado.status === "andamento", 5_000, "início");
    await ate(() => hs[2].saiu !== null, 5_000, "não confirmado removido");
    expect(hs[2].recusas.some((r) => r.code === "FORA_DO_ELENCO")).toBe(true);
    // o elenco fechou: o código não abre a porta para quem não é participante
    const tarde = await humano("Tarde");
    await expect(sdk().joinById(codigo, tarde.opcoes())).rejects.toMatchObject({ code: 4009 });
    const e = hs[0].estado;
    expect(e.participantes).toHaveLength(16);
    expect(e.participantes.filter((p) => p.humano).map((p) => p.nome).sort()).toEqual(["Ana", "Bia"]);
  });

  it("o anfitrião que sai do lobby passa o posto", async () => {
    const { hs } = await lobbyCom(3);
    await hs[0].sala!.leave(true);
    await ate(() => hs[1].voce?.anfitriao === true, 5_000, "novo anfitrião");
    await ate(() => hs[1].estado.participantes.find((p) => p.anfitriao)?.nome === "H1", 5_000, "anfitrião no estado");
    expect(hs[1].estado.participantes.map((p) => p.nome)).toEqual(["H1", "H2"]);
  });
});

// ═══════════════════════════════ O TORNEIO INTEIRO ═══════════════════════════════

describe("torneio completo, com partidas reais", () => {
  it("mini-torneio, 2 humanos na MESMA mesa: jogam juntos, servidor classifica, avança e declara campeão único", async () => {
    configurarSementeDoProximoTorneio(sementeCom("mini16", 2, true));
    const { hs, codigo } = await lobbyCom(2);
    hs[0].sala!.send("TORNEIO_INICIAR", {});
    await ate(() => hs.every((h) => h.mesa?.view), 15_000, "os dois sentados");
    expect(hs[0].mesas[0].codigo).toBe(hs[1].mesas[0].codigo);
    expect(hs[0].mesa!.seat).not.toBe(hs[1].mesa!.seat);
    await ateCampeao(hs);
    const t = conferirChave(codigo);
    expect(new Set(t.mesas.map((m) => m.resultado!.chave)).size).toBe(t.mesas.length);
    expect(hs[0].estado.campeao).toBe(t.campeao);
    expect(hs[0].estado.participantes.filter((p) => !p.eliminado).map((p) => p.id)).toEqual([t.campeao]);
    expect(creditos).toEqual([]); // nenhum XP
    expect(torneios).toEqual([]); // política desligada (o padrão): nenhum crédito de torneio
    expect(hs.every((h) => h.voce && !("torneioId" in h.voce))).toBe(true); // e a tela nem tem o que consultar
  }, 180_000);

  it("XP POR MODALIDADE LIGADO: um crédito só, no fim oficial, com a participação que as MESAS reportaram", async () => {
    configurarPoliticaDeXp({ ...POLITICA_PROVISORIA, aprovada: true });
    process.env.KING_XP_PROPORCIONAL = "1";
    configurarSementeDoProximoTorneio(sementeCom("mini16", 2, true));
    const { hs, codigo } = await lobbyCom(2);
    hs[0].sala!.send("TORNEIO_INICIAR", {});
    await ateCampeao(hs);
    const t = conferirChave(codigo);
    await ate(() => torneios.length > 0, 10_000, "crédito do torneio");
    expect(torneios).toHaveLength(1);
    const c = torneios[0];
    expect(creditoValido(c)).toBe(true);
    expect(c).toMatchObject({ torneioId: t.id, formato: "mini16", humanos: 2 });
    expect(c.contas).toHaveLength(2);
    expect(c.contas.map((k) => k.abandonou)).toEqual([false, false]);
    // política LIGADA: cada participante recebeu o id do torneio, para ler o PRÓPRIO crédito
    expect(hs.map((h) => h.voce?.torneioId)).toEqual([t.id, t.id]);
    // os dois humanos jogaram de verdade as próprias mesas: a sala reportou participação
    for (const k of c.contas) expect(k.mesas.every((m) => m.participou)).toBe(true);
    // e o crédito dá XP pela política (o banco faz a mesma conta)
    for (const k of c.contas) {
      const x = xpDoTorneio({ status: "encerrado", modalidade: "torneio16_2h", totalDeFases: 3, abandonou: k.abandonou, mesas: k.mesas, torneiosNoDia: 0 });
      expect(x.liquido).toBeGreaterThan(0);
    }
    expect(creditos).toEqual([]); // a mesa de torneio continua SEM crédito de partida
  }, 180_000);

  // A PARTICIPAÇÃO FALSA, decidida pela sala de verdade no fim da mesa: sem isto, trocar a regra por
  // "não é bot" passaria em todos os outros testes.
  /** Espera a 1ª mesa da pessoa terminar e devolve o que a SALA decidiu para o assento dela. */
  const participouNa1aMesa = async (codigo: string, h: Participante): Promise<boolean | undefined> => {
    const id = salaDoTorneio(codigo).torneioParaTeste().participantes.find((p) => p.playerId === h.sub)!.id;
    // `torneioParaTeste` devolve uma CÓPIA: precisa ser relida a cada consulta
    const mesa = () => salaDoTorneio(codigo).torneioParaTeste().mesas.find((x) => x.fase === 0 && x.assentos.includes(id))!;
    await ate(() => mesa().resultado !== null, 100_000, "fim da 1ª mesa");
    const m = mesa();
    return m.resultado!.participacao?.[m.assentos.indexOf(id)];
  };

  it("SALA REAL: quem só chega na 6ª mão joga 50% e está CONECTADO no fim, mas NÃO participa (60%); quem jogou tudo participa; bot nunca", async () => {
    configurarTempos({ turno: 1_500, trunfo: 1_500, autoReadyConectado: 1_500, chegadaNaMesaDoTorneio: 500 });
    configurarSementeDoProximoTorneio(sementeCom("mini16", 2, true)); // os dois na MESMA mesa: um vê em que mão ela está
    const { hs, codigo } = await lobbyCom(2);
    const [joga, atrasado] = hs;
    atrasado.entraNaMesa = false;
    hs[0].sala!.send("TORNEIO_INICIAR", {});
    await ate(() => (joga.mesa?.view?.hand?.handNumber ?? 0) >= 6, 90_000, "6ª mão");
    const chegou = await atrasado.entrarNaMesa(atrasado.mesas[0].codigo);
    expect(await participouNa1aMesa(codigo, joga)).toBe(true);
    expect(await participouNa1aMesa(codigo, atrasado)).toBe(false);
    await ate(() => chegou.terminou, 5_000, "o fim chega à tela de quem está na mesa"); // estava na mesa no fim: o que faltou foi jogar
    const t = salaDoTorneio(codigo).torneioParaTeste();
    const mesasComHumano = t.mesas.filter((x) => x.fase === 0 && x.resultado?.participacao);
    expect(mesasComHumano).toHaveLength(1);
    mesasComHumano[0].assentos.forEach((id, i) => {
      if (!t.participantes[id].humano) expect(mesasComHumano[0].resultado!.participacao![i]).toBe(false);
    });
  }, 150_000);

  it("SALA REAL: quem joga 9 das 10 mãos mas não está conectado no fim NÃO participa; quem cai e volta participa; quem nunca entrou na mesa, não", async () => {
    // com prazo curto, uma vez perdida na volta não para a mesa (o servidor joga UMA carta por ela)
    configurarTempos({ turno: 1_500, trunfo: 1_500, autoReadyConectado: 1_500 });
    configurarSementeDoProximoTorneio(sementeCom("mini16", 3, false));
    const { hs, codigo } = await lobbyCom(3);
    const [volta, some, fora] = hs;
    fora.entraNaMesa = false;
    hs[0].sala!.send("TORNEIO_INICIAR", {});
    await ate(() => [volta, some].every((h) => h.mesa?.view), 15_000, "os dois sentados");
    const [mesaDeQuemVolta, mesaDeQuemSome] = [volta.mesa!, some.mesa!];
    expect(mesaDeQuemVolta.sala.roomId).not.toBe(mesaDeQuemSome.sala.roomId);
    for (const h of hs) h.entraNaMesa = false;
    const mao = (m: typeof mesaDeQuemVolta) => m.view?.hand?.handNumber ?? 0;
    await Promise.all([
      (async () => {
        await ate(() => mao(mesaDeQuemVolta) >= 3, 60_000, "3ª mão");
        await mesaDeQuemVolta.sala.leave(true);
        const nova = await volta.entrarNaMesa(volta.mesas[0].codigo); // reconexão legítima, mesma conta
        await ate(() => mao(nova) >= 4, 60_000, "seguiu jogando depois da volta");
      })(),
      (async () => {
        await ate(() => mao(mesaDeQuemSome) >= 10, 90_000, "última mão");
        await mesaDeQuemSome.sala.leave(true);
      })(),
    ]);
    expect(await participouNa1aMesa(codigo, some)).toBe(false);
    expect(await participouNa1aMesa(codigo, volta)).toBe(true);
    expect(await participouNa1aMesa(codigo, fora)).toBe(false);
  }, 150_000);

  it("D2 — 1 humano (KING_TORNEIO_UM_HUMANO=1) + 15 bots: inicia, termina e credita como 1 humano", async () => {
    process.env.KING_TORNEIO_UM_HUMANO = "1";
    configurarPoliticaDeXp({ ...POLITICA_PROVISORIA, aprovada: true });
    process.env.KING_XP_PROPORCIONAL = "1";
    const { hs } = await lobbyCom(1);
    hs[0].sala!.send("TORNEIO_INICIAR", {});
    await ateCampeao(hs);
    await ate(() => torneios.length > 0, 10_000, "crédito do torneio");
    expect(torneios[0]).toMatchObject({ humanos: 1 });
    expect(torneios[0].contas).toHaveLength(1);
  }, 180_000);

  it("D2 desligada (o padrão): 1 humano NÃO inicia", async () => {
    const { hs } = await lobbyCom(1);
    hs[0].sala!.send("TORNEIO_INICIAR", {});
    await ate(() => hs[0].recusas.some((r) => r.code === "HUMANOS_INSUFICIENTES"), 10_000, "recusa");
    expect(hs[0].estado.status).toBe("lobby");
  }, 60_000);

  it("mini-torneio, 3 humanos em mesas DIFERENTES: cada um joga a sua, as mesas progridem independentes", async () => {
    configurarSementeDoProximoTorneio(sementeCom("mini16", 3, false));
    const { hs, codigo } = await lobbyCom(3);
    hs[0].sala!.send("TORNEIO_INICIAR", {});
    await ate(() => hs.every((h) => h.mesas.length > 0), 15_000, "mesas designadas");
    expect(new Set(hs.map((h) => h.mesas[0].codigo)).size).toBe(3);
    await ateCampeao(hs);
    conferirChave(codigo);
    expect(creditos).toEqual([]);
  }, 180_000);

  it("Copa Completa, 4 humanos: 8 mesas → 4 → 2 → final, campeão único", async () => {
    const { hs, codigo } = await lobbyCom(4, "copa32");
    hs[0].sala!.send("TORNEIO_INICIAR", {});
    await ateCampeao(hs, 240_000);
    const t = conferirChave(codigo);
    expect(t.participantes).toHaveLength(32);
    expect(t.mesas).toHaveLength(8 + 4 + 2 + 1);
    expect(creditos).toEqual([]);
  }, 300_000);

  it("o anfitrião sai depois do início e o torneio continua", async () => {
    configurarSementeDoProximoTorneio(sementeCom("mini16", 2, false));
    const { hs, codigo } = await lobbyCom(2);
    hs[0].entraNaMesa = false; // o anfitrião vai embora: nem a mesa ele abre
    hs[0].sala!.send("TORNEIO_INICIAR", {});
    await ate(() => hs[0].mesas.length > 0, 10_000, "mesa do anfitrião");
    await hs[0].sala!.leave(true);
    await ateCampeao([hs[1]]);
    const t = conferirChave(codigo);
    // a mesa do anfitrião foi jogada pelo servidor (assistida) e tem resultado como as outras
    expect(t.mesas.find((m) => m.assentos.includes(0) && m.fase === 0)!.resultado).not.toBeNull();
  }, 180_000);
});

// ═══════════════════════════════ RECONEXÃO, ABANDONO E FRAUDE ═══════════════════════════════

describe("reconexão, abandono e tentativa de fraude", () => {
  it("queda no meio da mesa: o humano volta à MESMA cadeira pela conta, e a partida segue", async () => {
    configurarSementeDoProximoTorneio(sementeCom("mini16", 2, true));
    const { hs } = await lobbyCom(2);
    hs[0].sala!.send("TORNEIO_INICIAR", {});
    await ate(() => hs.every((h) => h.mesa?.view?.hand), 15_000, "mesa em jogo");
    const cadeira = hs[1].mesa!.seat;
    const codigoDaMesa = hs[1].mesas[0].codigo;
    // queda bruta (sem despedida), e a pessoa entra de novo pela conta — outro socket, outra sessão
    hs[1].mesa!.sala.connection.close(4999, "queda");
    await new Promise((r) => setTimeout(r, 100));
    const volta = await hs[1].entrarNaMesa(codigoDaMesa);
    await ate(() => volta.view !== null, 10_000, "estado na volta");
    expect(volta.seat).toBe(cadeira);
    await ateCampeao(hs);
  }, 180_000);

  it("troca de conexão no TORNEIO: reentrar pelo código devolve a identidade e a mesa atual", async () => {
    configurarSementeDoProximoTorneio(sementeCom("mini16", 2, false));
    const { hs, codigo } = await lobbyCom(2);
    hs[1].entraNaMesa = false;
    hs[0].sala!.send("TORNEIO_INICIAR", {});
    await ate(() => hs[1].mesas.length > 0, 10_000, "mesa designada");
    const idAntes = hs[1].voce!.participanteId;
    const mesaAntes = hs[1].mesas[0];
    const novo = new Participante(sdk(), hs[1].sub, hs[1].token, "H1");
    novo.entraNaMesa = false;
    await novo.entrar(codigo);
    await ate(() => novo.voce !== null && novo.mesas.length > 0, 5_000, "identidade e mesa de volta");
    expect(novo.voce!.participanteId).toBe(idAntes);
    expect(novo.mesas[0]).toEqual(mesaAntes);
  }, 60_000);

  it("abandono: quem nunca chega à mesa é ASSISTIDO pelo servidor, e a mesa termina", async () => {
    configurarTempos({ chegadaNaMesaDoTorneio: 200 });
    configurarSementeDoProximoTorneio(sementeCom("mini16", 2, true));
    const { hs, codigo } = await lobbyCom(2);
    hs[1].entraNaMesa = false;
    hs[0].sala!.send("TORNEIO_INICIAR", {});
    await ate(() => hs[0].mesa?.view?.hand != null, 10_000, "mesa começou sem o ausente");
    const sala = matchMaker.getLocalRoomById(hs[0].mesas[0].codigo) as unknown as KingRoom;
    const ausente = sala.state.seats.find((a) => !a.bot && !a.connected)!;
    expect(ausente.assisted).toBe(true);
    await ateCampeao([hs[0]]);
    conferirChave(codigo);
  }, 180_000);

  it("fraude: estranho na mesa (4007), mesa forjada (4008), participante na mesa ALHEIA (4007) e 'resultado' enviado pelo cliente", async () => {
    configurarSementeDoProximoTorneio(sementeCom("mini16", 2, false));
    const { hs } = await lobbyCom(2);
    for (const h of hs) h.entraNaMesa = false;
    hs[0].sala!.send("TORNEIO_INICIAR", {});
    await ate(() => hs.every((h) => h.mesas.length > 0), 10_000, "mesas designadas");
    const estranho = await humano("Estranho");
    await expect(sdk().joinById(hs[0].mesas[0].codigo, { protocolVersion: PROTOCOL_VERSION, accessToken: estranho.token }))
      .rejects.toMatchObject({ code: 4007 });
    await expect(sdk().joinById(hs[0].mesas[0].codigo, { protocolVersion: PROTOCOL_VERSION, accessToken: hs[1].token }))
      .rejects.toMatchObject({ code: 4007 });
    await expect(sdk().create("king", { protocolVersion: PROTOCOL_VERSION, mesaDoTorneio: "00000000-0000-4000-8000-000000000000" }))
      .rejects.toMatchObject({ code: 4008 });
    const antes = JSON.stringify(salaDoTorneio(hs[0].sala!.roomId).torneioParaTeste().mesas);
    hs[0].sala!.send("TORNEIO_RESULTADO", { mesaId: hs[0].mesas[0].mesaId, ordem: [0, 1, 2, 3] });
    hs[0].sala!.send("CLIENT_PLAY_CARD", { actionId: "x", cardId: "AS" });
    await ate(() => hs[0].recusas.filter((r) => r.code === "INVALID_MESSAGE").length === 2, 5_000, "recusas");
    expect(JSON.stringify(salaDoTorneio(hs[0].sala!.roomId).torneioParaTeste().mesas)).toBe(antes);
    // dentro da mesa do torneio, a composição não se mexe
    const mesa = await hs[0].entrarNaMesa(hs[0].mesas[0].codigo);
    const recusas: string[] = [];
    mesa.sala.onMessage("ACTION_REJECTED", (m: { code: string }) => { recusas.push(m.code); });
    mesa.sala.send("CLIENT_ADD_BOT", { seat: 1 });
    mesa.sala.send("CLIENT_SET_AVATAR", { avatar: "sapo" });
    await ate(() => recusas.length === 2, 5_000, "recusas na mesa");
    expect(recusas).toEqual(["TOURNAMENT_TABLE", "TOURNAMENT_TABLE"]);
  }, 60_000);

  it("convidado (sessão anônima verificada) também é conta: participa normalmente", async () => {
    const sub = "00000000-0000-4000-8000-0000000c0de0";
    const convidado = new Participante(sdk(), sub, await emissor.token(sub, { anonimo: true }), "Convidado");
    const anfitriao = await humano("Anfitrião");
    const codigo = await anfitriao.criar("mini16");
    await convidado.entrar(codigo);
    await ate(() => anfitriao.estado.participantes.length === 2, 5_000, "convidado inscrito");
  });
});

// ═══════════════════════════════ PERSISTÊNCIA E RECUPERAÇÃO ═══════════════════════════════

describe("persistência e recuperação após reinício", () => {
  it("o torneio gravado em disco é reaberto pelo MESMO código; as mesas em curso recomeçam e o torneio termina", async () => {
    const dir = mkdtempSync(join(tmpdir(), "king-torneio-"));
    try {
      configurarArmazem(armazemEmDisco(dir));
      configurarSementeDoProximoTorneio(sementeCom("mini16", 2, false));
      const { hs, codigo } = await lobbyCom(2);
      for (const h of hs) h.entraNaMesa = false; // as mesas com humano ficam abertas, sem jogo
      hs[0].sala!.send("TORNEIO_INICIAR", {});
      // espera as duas mesas só de bots terminarem: o resultado delas tem de sobreviver
      await ate(() => salaDoTorneio(codigo).torneioParaTeste().mesas.filter((m) => m.resultado).length === 2, 20_000, "mesas de bots");
      const antes = salaDoTorneio(codigo).torneioParaTeste();
      expect(readdirSync(dir).filter((f) => f.endsWith(".json"))).toEqual([`${antes.id}.json`]);

      // "REINÍCIO": o processo perde todas as salas — as do torneio e as das mesas.
      marcarEncerramentoDoProcesso(true); // como o onBeforeShutdown do servidor sob pm2 restart
      for (const h of hs) await h.sala!.leave(true).catch(() => 0);
      await Promise.all(matchMaker.disconnectAll());
      marcarEncerramentoDoProcesso(false);
      await ate(() => !matchMaker.getLocalRoomById(codigo), 10_000, "salas derrubadas");
      expect(readdirSync(dir).filter((f) => f.endsWith(".json"))).toHaveLength(1);

      // boot novo lê o disco
      configurarArmazem(armazemEmDisco(dir));
      const r = await recuperarTorneios();
      expect(r).toMatchObject({ reabertos: 1, ilegiveis: 0 });
      const depois = salaDoTorneio(codigo).torneioParaTeste();
      expect(depois.id).toBe(antes.id);
      // os resultados confirmados voltaram idênticos
      for (const m of antes.mesas.filter((x) => x.resultado)) {
        expect(depois.mesas.find((x) => x.id === m.id)!.resultado).toEqual(m.resultado);
      }
      // as mesas que estavam em jogo voltaram a ser abertas com chave NOVA — e o reinício não
      // consumiu tentativa (não foi falha da mesa)
      const reabertas = depois.mesas.filter((m) => !m.resultado);
      expect(reabertas.every((m) => m.tentativas === 1)).toBe(true);
      const chavesAntes = new Set(antes.mesas.map((m) => m.chave).filter(Boolean));
      expect(reabertas.every((m) => m.chave !== null && !chavesAntes.has(m.chave))).toBe(true);

      // os humanos voltam pelo MESMO código, com a mesma conta, e terminam o torneio
      const voltas = hs.map((h) => new Participante(sdk(), h.sub, h.token, h.nick));
      for (const v of voltas) await v.entrar(codigo);
      await ateCampeao(voltas);
      conferirChave(codigo);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 180_000);

  it("expiração: lobby esquecido é encerrado e descartado pela ronda", async () => {
    const { configurarLimites, restaurarLimites } = await import("../torneio/coordenador.js");
    configurarLimites({ lobbyExpiraMs: 50 });
    configurarCapacidade({ rondaMs: 100 });
    try {
      const h = await humano("Esquecido");
      const codigo = await h.criar("mini16");
      await ate(() => h.saiu !== null, 5_000, "lobby encerrado");
      expect(h.recusas.map((r) => r.code)).toContain("TORNEIO_EXPIRADO");
      await ate(() => !matchMaker.getLocalRoomById(codigo), 5_000, "sala descartada");
    } finally {
      restaurarLimites();
    }
  }, 20_000);
});

// ═══════════════════════════════ COMPATIBILIDADE ═══════════════════════════════

describe("o multiplayer tradicional segue igual", () => {
  it("sala privada comum: cria, entra pelo código de 4 dígitos, e o código do torneio (6 dígitos) não a alcança", async () => {
    const a = await humano("A");
    const sala = (await sdk().create("king", { protocolVersion: PROTOCOL_VERSION, accessToken: a.token, nick: "A", avatar: "leao" })) as SalaSdk;
    expect(sala.roomId).toMatch(/^\d{4}$/);
    const t = await humano("T");
    const codigo = await t.criar("mini16");
    expect(codigo).toMatch(/^\d{6}$/);
    await ate(() => lerEstado(t.sala!.state).status === "lobby", 5_000, "estado do torneio");
  });
});
