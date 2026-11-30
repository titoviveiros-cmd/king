// REINÍCIO DO PROCESSO (pm2 restart, deploy, reboot) COM PERSISTÊNCIA EM DISCO — servidor Colyseus
// real, diretório temporário real, humanos com conta (tokens ES256), e o mesmo caminho do boot:
// `onBeforeShutdown` marca o encerramento, todas as salas caem, `recuperarTorneios` relê o disco.
//
// O que precisa continuar verdade depois de cada reinício:
//   • o MESMO código leva ao MESMO torneio; inscrições e resultados confirmados idênticos;
//   • mesa que estava em jogo recomeça do início, com chave NOVA, sem consumir tentativa;
//   • nenhum resultado em dobro, nenhuma partida a mais, campeão único;
//   • o que venceu enquanto o servidor estava fora é contado e apagado — nunca em silêncio.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boot, type ColyseusTestServer } from "@colyseus/testing";
import { matchMaker } from "colyseus";
import { classificar } from "@king/engine";
import { configurarVerificador, restaurarVerificador } from "../auth/identidade.js";
import { configurarTempos, restaurarTempos } from "../match/tempos.js";
import { configurarProgresso, restaurarProgresso } from "../progresso/servico.js";
import { servidor } from "../app.js";
import {
  configurarCapacidade, marcarEncerramentoDoProcesso, recuperarTorneios, restaurarCapacidade, type TorneioRoom,
} from "./TorneioRoom.js";
import { armazemEmDisco, configurarArmazem, type ArmazemDeTorneios } from "../torneio/armazem.js";
import type { CreditoDoTorneio } from "../progresso/creditoDoTorneio.js";
import { configurarPoliticaDeXp, POLITICA_PROVISORIA, restaurarPoliticaDeXp } from "../progresso/politicaDeXp.js";
import { configurarLimites, restaurarLimites, type TorneioOnline } from "../torneio/coordenador.js";
import { Participante, ate, criarEmissor, type ClienteSdk, type Emissor } from "../torneio/apoioDeTeste.js";

let emissor: Emissor;
let colyseus: ColyseusTestServer;
let dir: string;
const creditos: unknown[] = [];
/** Créditos de TORNEIO (só com a política ligada) e se a fila "consegue" guardá-los. */
const torneiosComXp: CreditoDoTorneio[] = [];
let filaGuarda = true;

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
    cortesiaDoBot: 1, chegadaNaMesaDoTorneio: 150, descarteDaMesaDoTorneio: 100,
  });
  configurarCapacidade({ criacoesPorConta: 100 });
  creditos.length = 0;
  torneiosComXp.length = 0;
  filaGuarda = true;
  configurarProgresso({
    estado: "closed", partidaEncerrada: (p) => { creditos.push(p); },
    torneioEncerrado: (c) => { torneiosComXp.push(c); return filaGuarda; },
  });
  dir = mkdtempSync(join(tmpdir(), "king-recupera-"));
  configurarArmazem(armazemEmDisco(dir));
});
afterEach(async () => {
  restaurarPoliticaDeXp();
  delete process.env.KING_XP_PROPORCIONAL;
  restaurarTempos();
  restaurarProgresso();
  restaurarCapacidade();
  restaurarLimites();
  marcarEncerramentoDoProcesso(false);
  await Promise.all(matchMaker.disconnectAll());
  configurarArmazem(undefined);
  rmSync(dir, { recursive: true, force: true });
  await colyseus.cleanup();
});

const sdk = () => colyseus.sdk as unknown as ClienteSdk;
let contas = 0;
async function humano(nick: string): Promise<Participante> {
  const sub = `00000000-0000-4000-b000-${String(++contas).padStart(12, "0")}`;
  return new Participante(sdk(), sub, await emissor.token(sub), nick);
}
const sala = (codigo: string) => matchMaker.getLocalRoomById(codigo) as unknown as TorneioRoom | undefined;
const torneio = (codigo: string): TorneioOnline => sala(codigo)!.torneioParaTeste();
const arquivos = () => readdirSync(dir).filter((f) => f.endsWith(".json"));

/** O reinício do processo, do jeito que o servidor vive sob o PM2. */
async function reiniciar(conectados: Participante[]): Promise<Awaited<ReturnType<typeof recuperarTorneios>>> {
  // Ninguém sai de propósito: como sob o PM2, as conexões (torneio e mesas) caem junto com o processo.
  marcarEncerramentoDoProcesso(true);
  await Promise.all(matchMaker.disconnectAll());
  await ate(() => conectados.every((h) => h.saiu !== null), 5_000, "conexões derrubadas");
  marcarEncerramentoDoProcesso(false);
  // processo novo: armazém novo sobre o MESMO diretório
  configurarArmazem(armazemEmDisco(dir));
  return await recuperarTorneios();
}

/** Volta todo mundo pelo código, com a mesma conta, sem entrar nas mesas (o servidor joga por eles). */
async function voltar(hs: Participante[], codigo: string, entram = false): Promise<Participante[]> {
  const novos = hs.map((h) => { const p = new Participante(sdk(), h.sub, h.token, h.nick); p.entraNaMesa = entram; return p; });
  for (const p of novos) await p.entrar(codigo);
  return novos;
}

async function lobby(n: number, formato: "mini16" | "copa32", confirmam = n): Promise<{ hs: Participante[]; codigo: string }> {
  const hs: Participante[] = [];
  for (let i = 0; i < n; i++) { const h = await humano(`R${contas}`); h.entraNaMesa = false; hs.push(h); }
  const codigo = await hs[0].criar(formato);
  for (const h of hs.slice(1)) await h.entrar(codigo);
  await ate(() => hs[0].estado.participantes.length === n, 5_000, "inscritos");
  for (const h of hs.slice(0, confirmam)) h.sala!.send("TORNEIO_CONFIRMAR", { confirmado: true });
  await ate(() => hs[0].estado.participantes.filter((p) => p.confirmado).length === confirmam, 5_000, "confirmações");
  return { hs, codigo };
}

/** Cada resultado confirmado de `antes` está idêntico em `depois`. */
function resultadosPreservados(antes: TorneioOnline, depois: TorneioOnline): void {
  for (const m of antes.mesas.filter((x) => x.resultado)) {
    expect(depois.mesas.find((x) => x.id === m.id)!.resultado, `resultado da ${m.id}`).toEqual(m.resultado);
  }
}

function conferirFim(t: TorneioOnline): void {
  expect(t.status).toBe("encerrado");
  for (const m of t.mesas) {
    expect(m.resultado).not.toBeNull();
    expect(m.resultado!.classificacao.ordem).toEqual(classificar(m.assentos, m.resultado!.fatos, m.semente).ordem);
  }
  const final = t.mesas.reduce((a, b) => (b.fase > a.fase ? b : a));
  expect(t.campeao).toBe(final.resultado!.classificacao.ordem[0]);
  // uma mesa, um resultado: nenhuma mesa a mais, nenhum id repetido
  expect(new Set(t.mesas.map((m) => m.id)).size).toBe(t.mesas.length);
  expect(t.mesas).toHaveLength(t.participantes.length / 4 * 2 - 1);
}

describe("reinício com o torneio no LOBBY", () => {
  it("código, inscrições, confirmações e anfitrião voltam; todos voltam pelo código e o torneio acontece", async () => {
    const { hs, codigo } = await lobby(3, "mini16", 2);
    const antes = torneio(codigo);
    expect(arquivos()).toEqual([`${antes.id}.json`]);

    const r = await reiniciar(hs);
    expect(r).toMatchObject({ reabertos: 1, expirados: 0, ilegiveis: 0, falhas: 0 });
    const depois = torneio(codigo);
    expect(depois.inscritos).toEqual(antes.inscritos);
    expect(depois.anfitriao).toBe(antes.anfitriao);
    expect(depois.status).toBe("lobby");

    const voltas = await voltar(hs, codigo);
    await ate(() => voltas[0].voce?.anfitriao === true, 5_000, "anfitrião reconhecido");
    voltas[0].sala!.send("TORNEIO_INICIAR", {});
    await ate(() => voltas[0].estado.status === "encerrado", 120_000, "campeão");
    conferirFim(torneio(codigo));
    expect(torneio(codigo).participantes.filter((p) => p.humano)).toHaveLength(2); // o não-confirmado ficou de fora
    expect(creditos).toEqual([]);
  }, 180_000);
});

describe("reinício com o torneio em ANDAMENTO", () => {
  it("reinício durante a FINAL: tudo antes dela intacto, a final recomeça e termina com campeão único", async () => {
    const { hs, codigo } = await lobby(2, "mini16");
    hs[0].sala!.send("TORNEIO_INICIAR", {});
    await ate(() => {
      const t = sala(codigo)?.torneioParaTeste();
      return !!t && t.mesas.some((m) => m.fase === 2 && m.estado === "jogando");
    }, 120_000, "final em jogo");
    const antes = torneio(codigo);
    const chaveDaFinal = antes.mesas.find((m) => m.fase === 2)!.chave;

    const r = await reiniciar(hs);
    expect(r).toMatchObject({ reabertos: 1, falhas: 0 });
    const depois = torneio(codigo);
    resultadosPreservados(antes, depois);
    const final = depois.mesas.find((m) => m.fase === 2)!;
    expect(final.resultado).toBeNull();
    expect(final.chave).not.toBe(chaveDaFinal); // a sala da final antiga, se reaparecesse, não registraria nada
    expect(final.tentativas).toBe(1);           // reinício não é falha da mesa

    await voltar(hs, codigo);
    await ate(() => sala(codigo)?.torneioParaTeste().status === "encerrado", 120_000, "campeão após o reinício");
    conferirFim(torneio(codigo));
    expect(creditos).toEqual([]);
  }, 300_000);

  it("Copa (32) com 4 humanos e DOIS reinícios (depois da 1ª fase e nas semifinais): termina igual, sem resultado em dobro", async () => {
    const { hs, codigo } = await lobby(4, "copa32");
    hs[0].sala!.send("TORNEIO_INICIAR", {});
    await ate(() => (sala(codigo)?.torneioParaTeste().mesas.filter((m) => m.fase === 1).length ?? 0) === 4, 120_000, "fase 1 montada");
    const a1 = torneio(codigo);
    await reiniciar(hs);
    resultadosPreservados(a1, torneio(codigo));
    let conectados = await voltar(hs, codigo);

    await ate(() => (sala(codigo)?.torneioParaTeste().mesas.filter((m) => m.fase === 2).length ?? 0) === 2, 120_000, "semifinais montadas");
    const a2 = torneio(codigo);
    await reiniciar(conectados);
    resultadosPreservados(a2, torneio(codigo));
    conectados = await voltar(hs, codigo);

    await ate(() => sala(codigo)?.torneioParaTeste().status === "encerrado", 180_000, "campeão da Copa");
    const t = torneio(codigo);
    conferirFim(t);
    expect(t.mesas).toHaveLength(15);
    expect(t.mesas.every((m) => m.tentativas === 1)).toBe(true);
    await ate(() => conectados[0].estado.campeao === t.campeao, 5_000, "campeão no aparelho");
    expect(creditos).toEqual([]);
  }, 420_000);

  it("recuperação chamada duas vezes não abre duas salas do mesmo torneio", async () => {
    const { hs, codigo } = await lobby(2, "mini16");
    hs[0].sala!.send("TORNEIO_INICIAR", {});
    await ate(() => torneio(codigo).status === "andamento", 5_000, "início");
    await reiniciar(hs);
    const segunda = await recuperarTorneios();
    expect(segunda.reabertos).toBe(0);
    expect(sala(codigo)).toBeDefined();
  }, 60_000);
});

describe("reinício com o torneio ENCERRADO, e o que venceu com o servidor fora", () => {
  it("encerrado dentro da retenção volta com a chave final; passada a retenção, é apagado e contado", async () => {
    const { hs, codigo } = await lobby(2, "mini16");
    hs[0].sala!.send("TORNEIO_INICIAR", {});
    await ate(() => sala(codigo)?.torneioParaTeste().status === "encerrado", 120_000, "campeão");
    const antes = torneio(codigo);

    let r = await reiniciar(hs);
    expect(r.reabertos).toBe(1);
    expect(torneio(codigo).campeao).toBe(antes.campeao);
    const volta = await voltar([hs[0]], codigo);
    await ate(() => volta[0].estado.campeao === antes.campeao, 5_000, "campeão visível depois do reinício");

    configurarCapacidade({ retencaoAposFimMs: 1 });
    r = await reiniciar(volta);
    expect(r).toMatchObject({ reabertos: 0, descartados: 1 });
    expect(arquivos()).toEqual([]);
  }, 180_000);

  it("lobby e andamento que venceram com o servidor fora: encerrados, apagados e CONTADOS (nunca em silêncio)", async () => {
    const a = await lobby(2, "mini16");
    const b = await lobby(2, "mini16");
    b.hs[0].sala!.send("TORNEIO_INICIAR", {});
    await ate(() => torneio(b.codigo).status === "andamento", 5_000, "início");
    configurarLimites({ lobbyExpiraMs: 1, andamentoExpiraMs: 1 });
    await new Promise((res) => setTimeout(res, 20));
    const r = await reiniciar([...a.hs, ...b.hs]);
    expect(r).toMatchObject({ reabertos: 0, expirados: 2 });
    expect(arquivos()).toEqual([]);
  }, 60_000);

  it("rollback para um servidor SEM torneio não apaga nada; o servidor novo depois reabre o que ainda vale", async () => {
    const { hs, codigo } = await lobby(2, "mini16");
    hs[0].sala!.send("TORNEIO_INICIAR", {});
    await ate(() => torneio(codigo).status === "andamento", 5_000, "início");
    const id = torneio(codigo).id;
    // "rollback": o processo cai e sobe uma versão que não conhece torneio — ela não lê nem toca o diretório.
    marcarEncerramentoDoProcesso(true);
    for (const h of hs) await h.sala!.leave(true).catch(() => 0);
    await Promise.all(matchMaker.disconnectAll());
    marcarEncerramentoDoProcesso(false);
    expect(existsSync(join(dir, `${id}.json`))).toBe(true);
    // "volta" para a versão com torneio
    configurarArmazem(armazemEmDisco(dir));
    expect((await recuperarTorneios()).reabertos).toBe(1);
    expect(torneio(codigo).id).toBe(id);
  }, 60_000);
});

describe("XP do torneio e o reinício do servidor", () => {
  const ligar = () => { configurarPoliticaDeXp({ ...POLITICA_PROVISORIA, aprovada: true }); process.env.KING_XP_PROPORCIONAL = "1"; };
  async function ateOFim(): Promise<{ hs: Participante[]; codigo: string }> {
    const l = await lobby(2, "mini16");
    l.hs[0].sala!.send("TORNEIO_INICIAR", {});
    await ate(() => sala(l.codigo)?.torneioParaTeste().status === "encerrado", 120_000, "campeão");
    return l;
  }

  it("LIGADA: reabrir o torneio encerrado reenvia o MESMO crédito; vencida a retenção, guarda antes de apagar", async () => {
    ligar();
    const { hs } = await ateOFim();
    await ate(() => torneiosComXp.length === 1, 5_000, "crédito no fim");
    expect((await reiniciar(hs)).reabertos).toBe(1);
    expect(torneiosComXp).toHaveLength(2);
    expect(torneiosComXp[1]).toEqual(torneiosComXp[0]); // os mesmos fatos: o banco não acusa divergência

    // a fila não guarda: o arquivo FICA, e o próximo boot tenta de novo
    configurarCapacidade({ retencaoAposFimMs: 1 });
    filaGuarda = false;
    expect(await reiniciar([])).toMatchObject({ reabertos: 0, descartados: 0, falhas: 1 });
    expect(arquivos()).toHaveLength(1);
    filaGuarda = true;
    expect(await reiniciar([])).toMatchObject({ reabertos: 0, descartados: 1, falhas: 0 });
    expect(arquivos()).toEqual([]);
    expect(torneiosComXp).toHaveLength(4);
    for (const c of torneiosComXp) expect(c).toEqual(torneiosComXp[0]);
  }, 180_000);

  it("LIGADA, mas a fila não guarda no fim: a sala some e o arquivo do torneio NÃO é apagado", async () => {
    ligar();
    filaGuarda = false;
    configurarCapacidade({ retencaoAposFimMs: 300 });
    const { codigo } = await lobby(2, "mini16").then(async (l) => { l.hs[0].sala!.send("TORNEIO_INICIAR", {}); return l; });
    await ate(() => torneiosComXp.length > 0, 120_000, "tentativa de crédito");
    await ate(() => !sala(codigo), 10_000, "sala desfeita depois da retenção");
    expect(arquivos()).toHaveLength(1);
  }, 180_000);

  it("começou DESLIGADA: ligar a política e reiniciar NÃO paga o torneio (nem no descarte)", async () => {
    const { hs } = await ateOFim();
    expect(torneiosComXp).toEqual([]);
    ligar();
    expect((await reiniciar(hs)).reabertos).toBe(1);
    configurarCapacidade({ retencaoAposFimMs: 1 });
    expect(await reiniciar([])).toMatchObject({ descartados: 1, falhas: 0 });
    expect(torneiosComXp).toEqual([]);
  }, 180_000);

  it("EM ANDAMENTO quando a política é ligada: termina sem XP e sem id para a tela", async () => {
    const { hs, codigo } = await lobby(2, "mini16");
    hs[0].sala!.send("TORNEIO_INICIAR", {});
    await ate(() => torneio(codigo).status === "andamento", 5_000, "início");
    ligar();
    await reiniciar(hs);
    const [volta] = await voltar([hs[0]], codigo);
    await ate(() => !!volta.voce, 5_000, "quem sou eu");
    expect("torneioId" in volta.voce!).toBe(false);
    await ate(() => sala(codigo)?.torneioParaTeste().status === "encerrado", 120_000, "campeão");
    expect(torneiosComXp).toEqual([]);
  }, 180_000);
});

describe("disco que falha", () => {
  it("com a gravação falhando, nenhum torneio NOVO abre; o que já existe segue", async () => {
    const { hs, codigo } = await lobby(2, "mini16");
    const real = armazemEmDisco(dir);
    let quebrado = true;
    const instavel: ArmazemDeTorneios = {
      duravel: true,
      salvar: (t) => { if (quebrado) throw Object.assign(new Error("sem espaço"), { code: "ENOSPC" }); real.salvar(t); },
      apagar: (id) => real.apagar(id),
      carregarTodos: () => real.carregarTodos(),
    };
    configurarArmazem(instavel);
    hs[0].sala!.send("TORNEIO_AVATAR", { avatar: "sapo" }); // força uma gravação, que falha
    await ate(() => hs[0].estado.participantes[0].avatar === "sapo", 5_000, "mudança aplicada em memória");
    const novo = await humano("Novo");
    await expect(sdk().create("torneio", novo.opcoes({ formato: "mini16" }))).rejects.toMatchObject({ code: 4011 });
    quebrado = false;
    hs[0].sala!.send("TORNEIO_AVATAR", { avatar: "leao" }); // gravação volta a funcionar
    await ate(() => hs[0].estado.participantes[0].avatar === "leao", 5_000, "gravou de novo");
    const outro = await humano("Outro");
    await expect(outro.criar("mini16")).resolves.toMatch(/^\d{6}$/);
    expect(sala(codigo)).toBeDefined();
  }, 60_000);
});
