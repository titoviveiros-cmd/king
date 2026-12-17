// A EXPERIÊNCIA DO TORNEIO COM AMIGOS (30/11/2026), no servidor real: a TOALHA escolhida pelo anfitrião e as
// NOTÍCIAS sobre quem joga na mesma mesa. Contas verificadas (ES256), armazém em disco e mesas (KingRoom) reais.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boot, type ColyseusTestServer } from "@colyseus/testing";
import { matchMaker } from "colyseus";
import { configurarVerificador, restaurarVerificador } from "../auth/identidade.js";
import { configurarTempos, restaurarTempos } from "../match/tempos.js";
import { configurarCosmeticos, restaurarCosmeticos, type MesaDoJogador } from "../progresso/cosmeticos.js";
import { servidor } from "../app.js";
import {
  configurarCapacidade, configurarSementeDoProximoTorneio, marcarEncerramentoDoProcesso, recuperarTorneios,
  restaurarCapacidade, type TorneioRoom,
} from "./TorneioRoom.js";
import type { KingRoom } from "./KingRoom.js";
import { iniciar } from "../testes/torneioReproduzivel.js";
import { armazemEmDisco, configurarArmazem } from "../torneio/armazem.js";
import {
  configurarLimites, confirmar, criarTorneio, definirToalha, desinscrever, desserializar, inscrever, mesasDaFase,
  restaurarLimites, serializar, toalhaDoTorneio, usarToalhaEquipada, type TorneioOnline,
} from "../torneio/coordenador.js";
import { Participante, ate, criarEmissor, type ClienteSdk, type Emissor } from "../torneio/apoioDeTeste.js";

type Formato = "mini16" | "copa32";
let emissor: Emissor;
let colyseus: ColyseusTestServer;
let dir: string;
let mesas: Record<string, MesaDoJogador> = {};
let perguntas: string[] = [];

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
  // A vez de um humano NÃO vence nestes testes: nenhuma mesa anda sozinha enquanto se olham as notícias.
  configurarTempos({
    pisoDoPlacar: 1, pisoDoPlacarDoRei: 1, aberturaDaUltimaMao: 0, primeiraJogadaExtra: 0,
    turno: 3_600_000, trunfo: 3_600_000, autoReadyConectado: 3_600_000, autoReadyDesconectado: 3_600_000,
    cortesiaDoBot: 3_600_000, cortesiaDoBotNoTorneio: 3_600_000, chegadaNaMesaDoTorneio: 60_000, descarteDaMesaDoTorneio: 100,
  });
  configurarCapacidade({ criacoesPorConta: 100, rondaMs: 50, avisoDeQuedaMs: 300 });
  configurarLimites({ ausenciaMaxMs: 60_000, torneioSemHumanosMs: 60_000, lobbySemHumanosMs: 60_000, inatividadeMaxMs: 3_600_000 });
  mesas = {};
  perguntas = [];
  configurarCosmeticos({
    doJogador: async () => ({ moldura: "", reacoes: [] }),
    mesaDoJogador: async (id) => { perguntas.push(id); return mesas[id] ?? null; },
  });
  dir = mkdtempSync(join(tmpdir(), "king-experiencia-"));
  configurarArmazem(armazemEmDisco(dir));
});
afterEach(async () => {
  restaurarTempos();
  restaurarCapacidade();
  restaurarLimites();
  restaurarCosmeticos();
  marcarEncerramentoDoProcesso(false);
  await Promise.all(matchMaker.disconnectAll());
  configurarArmazem(undefined);
  rmSync(dir, { recursive: true, force: true });
  await colyseus.cleanup();
});

const sdk = () => colyseus.sdk as unknown as ClienteSdk;
const pausa = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Queda que DURA: sem a reconexão automática do SDK, que voltaria antes de qualquer aviso. */
const cair = (...salas: unknown[]) => {
  for (const s of salas as { reconnection: { enabled: boolean }; connection: { close(c: number): void } }[]) {
    s.reconnection.enabled = false;
    s.connection.close(4001);
  }
};
let contas = 0;
async function humano(nick: string): Promise<Participante> {
  const sub = `00000000-0000-4000-d000-${String(++contas).padStart(12, "0")}`;
  return new Participante(sdk(), sub, await emissor.token(sub), nick);
}
const outra = (h: Participante) => new Participante(sdk(), h.sub, h.token, h.nick);
const sala = (codigo: string) => matchMaker.getLocalRoomById(codigo) as unknown as TorneioRoom;
const torneio = (codigo: string): TorneioOnline => sala(codigo).torneioParaTeste();
const mesaReal = (roomId: string) => matchMaker.getLocalRoomById(roomId) as unknown as KingRoom;
const estadoPublico = (h: Participante) => h.sala!.state as { toalha: string };

/** A 1ª semente em que as mesas iniciais dos `n` humanos servem ao teste (mesas por humano, na ordem). */
function semente(formato: Formato, n: number, serve: (mesaDe: number[]) => boolean): number {
  for (let s = 1; s < 20_000; s++) {
    const t = criarTorneio({ id: "x", codigo: "000000", formato, agora: 0, semente: s });
    for (let i = 0; i < n; i++) { inscrever(t, { playerId: `p${i}` }); confirmar(t, `p${i}`, true); }
    iniciar(t, "p0", 0);
    if (serve(Array.from({ length: n }, (_, i) => mesasDaFase(t, 0).findIndex((m) => m.assentos.includes(i))))) return s;
  }
  throw new Error("semente não encontrada");
}
const juntos = (m: number[]) => m.every((x) => x === m[0]);

/** Todos entram, confirmam, o anfitrião inicia, e cada um está sentado na própria mesa. */
async function jogando(nomes: string[], formato: Formato, s: number, noLobby?: (hs: Participante[]) => Promise<void>) {
  const hs: Participante[] = [];
  for (const n of nomes) hs.push(await humano(n));
  configurarSementeDoProximoTorneio(s);
  const codigo = await hs[0].criar(formato);
  for (const h of hs.slice(1)) await h.entrar(codigo);
  await ate(() => hs[0].estado.participantes.length === hs.length, 5_000, "inscritos");
  await noLobby?.(hs);
  for (const h of hs) h.sala!.send("TORNEIO_CONFIRMAR", { confirmado: true });
  await ate(() => hs[0].estado.participantes.filter((p) => p.confirmado).length === hs.length, 5_000, "confirmações");
  hs[0].sala!.send("TORNEIO_INICIAR", {});
  await ate(() => hs.every((h) => !!h.mesa?.view), 10_000, "todos sentados");
  // ninguém joga sozinho: a mesa fica parada na vez de alguém
  for (const h of hs) h.mesa!.ativo = false;
  return { hs, codigo };
}
const tipos = (h: Participante) => h.presencas.map((p) => `${p.tipo}:${p.nome}`);

// ═══════════════════════════════ TOALHA ═══════════════════════════════

describe("a TOALHA: a regra pura", () => {
  const lobby = () => {
    const t = criarTorneio({ id: "x", codigo: "000000", formato: "mini16", agora: 0, semente: 1 });
    for (const p of ["a", "b"]) inscrever(t, { playerId: p });
    return t;
  };
  const NADA = new Set<string>();

  it("sem escolha vale a padrão; as livres passam; as de nível, só liberadas; estranha e de outra pessoa são recusadas", () => {
    const t = lobby();
    expect(toalhaDoTorneio(t)).toBe("imperial");
    expect(definirToalha(t, "a", "verde", NADA).ok).toBe(true);
    expect(definirToalha(t, "a", "azul", NADA)).toMatchObject({ ok: false, code: "TOALHA_BLOQUEADA" });
    expect(definirToalha(t, "a", "roxa", new Set(["roxa"]))).toMatchObject({ ok: false, code: "TOALHA_INVALIDA" });
    expect(definirToalha(t, "a", { x: 1 }, NADA)).toMatchObject({ ok: false, code: "TOALHA_INVALIDA" });
    expect(definirToalha(t, "b", "verde", NADA)).toMatchObject({ ok: false, code: "NAO_ANFITRIAO" });
    expect(toalhaDoTorneio(t)).toBe("verde");
    expect(definirToalha(t, "a", "azul", new Set(["azul"])).ok).toBe(true);
    expect(toalhaDoTorneio(t)).toBe("azul");
  });

  it("a equipada só vale sem escolha e só a do anfitrião; trocar de anfitrião volta à padrão; depois de iniciar, nada muda", () => {
    const t = lobby();
    expect(usarToalhaEquipada(t, "b", "azul")).toBe(false);
    expect(usarToalhaEquipada(t, "a", "azul")).toBe(true);
    definirToalha(t, "a", "imperial", NADA);
    expect(usarToalhaEquipada(t, "a", "azul")).toBe(false); // escolher a padrão também é escolher
    definirToalha(t, "a", "verde", NADA);
    desinscrever(t, "a");
    expect([t.anfitriao, t.toalha, toalhaDoTorneio(t)]).toEqual(["b", undefined, "imperial"]);
    inscrever(t, { playerId: "c" });
    for (const p of ["b", "c"]) confirmar(t, p, true);
    definirToalha(t, "b", "verde", NADA);
    desinscrever(t, "c"); // quem sai não é o anfitrião: a escolha fica
    expect(toalhaDoTorneio(t)).toBe("verde");
    inscrever(t, { playerId: "c" });
    confirmar(t, "c", true);
    expect(iniciar(t, "b", 1).ok).toBe(true);
    expect(definirToalha(t, "b", "imperial", NADA)).toMatchObject({ ok: false, code: "FORA_DA_FASE" });
    expect(usarToalhaEquipada(t, "b", "azul")).toBe(false);
  });

  it("no arquivo: a escolha volta; arquivo anterior e toalha estranha valem a padrão, sem condenar o torneio", () => {
    const t = { ...lobby(), id: "00000000-0000-4000-8000-000000000001" };
    expect(toalhaDoTorneio(desserializar(serializar(t))!)).toBe("imperial");
    definirToalha(t, "a", "verde", NADA);
    expect(toalhaDoTorneio(desserializar(serializar(t))!)).toBe("verde");
    const estranho = desserializar(JSON.stringify({ ...t, toalha: "<script>" }))!;
    expect([estranho.toalha, toalhaDoTorneio(estranho)]).toEqual([undefined, "imperial"]);
  });
});

describe("a TOALHA na sala real", () => {
  it("só o anfitrião, só a liberada pelo BANCO; todos veem; e quem não é o anfitrião não é perguntado", async () => {
    const [a, b] = [await humano("Ana"), await humano("Bia")];
    mesas[a.sub] = { toalha: "azul", liberadas: ["imperial", "verde", "vinho", "azul"] };
    const codigo = await a.criar("mini16");
    await b.entrar(codigo);
    await ate(() => estadoPublico(b).toalha === "azul", 5_000, "a toalha equipada pelo anfitrião");
    expect(perguntas).toEqual([a.sub]);
    a.sala!.send("TORNEIO_TOALHA", { theme: "preta" });
    await ate(() => a.recusas.some((r) => r.code === "TOALHA_BLOQUEADA"), 5_000, "bloqueada");
    b.sala!.send("TORNEIO_TOALHA", { theme: "verde" });
    await ate(() => b.recusas.some((r) => r.code === "NAO_ANFITRIAO"), 5_000, "não anfitrião");
    expect(estadoPublico(a).toalha).toBe("azul");
    a.sala!.send("TORNEIO_TOALHA", { theme: "vinho" });
    await ate(() => estadoPublico(a).toalha === "vinho" && estadoPublico(b).toalha === "vinho", 5_000, "todos veem");
    // o anfitrião sai: a toalha dele não fica com quem não a liberou
    await a.sala!.leave(true);
    await ate(() => estadoPublico(b).toalha === "imperial", 5_000, "volta à padrão");
    expect(perguntas).toEqual([a.sub, b.sub]);
    b.sala!.send("TORNEIO_TOALHA", { theme: "vinho" });
    await ate(() => b.recusas.some((r) => r.code === "TOALHA_BLOQUEADA"), 5_000, "o novo anfitrião não tem");
  }, 30_000);

  it("resposta ATRASADA do banco não vale para o anfitrião que já saiu, nem apaga uma escolha já feita", async () => {
    const soltar: Record<string, (m: MesaDoJogador) => void> = {};
    configurarCosmeticos({
      doJogador: async () => ({ moldura: "", reacoes: [] }),
      mesaDoJogador: (id) => new Promise((r) => { soltar[id] = r; }),
    });
    const [a, b] = [await humano("Ana"), await humano("Bia")];
    const codigo = await a.criar("mini16");
    await b.entrar(codigo);
    await a.sala!.leave(true);
    await ate(() => !!soltar[b.sub], 5_000, "pergunta do novo anfitrião");
    soltar[a.sub]({ toalha: "preta", liberadas: ["preta"] });
    await pausa(50);
    // ENTRE as duas respostas: a do novo anfitrião ainda não chegou, e a do anterior não pode valer para ele
    b.sala!.send("TORNEIO_TOALHA", { theme: "preta" });
    await ate(() => b.recusas.length === 1 || estadoPublico(b).toalha === "preta", 5_000, "resposta à preta");
    expect([estadoPublico(b).toalha, b.recusas[0]?.code]).toEqual(["imperial", "TOALHA_BLOQUEADA"]);
    b.sala!.send("TORNEIO_TOALHA", { theme: "verde" });
    await ate(() => estadoPublico(b).toalha === "verde", 5_000, "a escolha");
    soltar[b.sub]({ toalha: "azul", liberadas: ["azul"] });
    await pausa(150);
    expect(estadoPublico(b).toalha).toBe("verde");
    b.sala!.send("TORNEIO_TOALHA", { theme: "preta" });
    await ate(() => b.recusas.length === 2, 5_000, "a do anterior continua sem valer");
  }, 30_000);

  for (const formato of ["mini16", "copa32"] as const) {
    it(`${formato}: todas as mesas com humano de TODAS as fases abrem com a toalha, inclusive depois de um reinício`, async () => {
      configurarTempos({
        cortesiaDoBot: 1, cortesiaDoBotNoTorneio: 1, autoReadyDesconectado: 1, autoReadyConectado: 500, chegadaNaMesaDoTorneio: 60_000,
        // Quatro robôs sem bot no meio jogam a partida inteira em menos de 1 s e passariam do limite de mensagens por
        // segundo da mesa (120), que fecha a conexão. Uma pausa entre as mãos mantém o ritmo abaixo dele.
        pisoDoPlacar: 200, pisoDoPlacarDoRei: 200,
      });
      // QUATRO humanos na MESMA mesa: os dois primeiros passam sempre, sejam quais forem as cartas.
      const nomes = ["Ana", "Bia", "Caio", "Duda"];
      const s = semente(formato, 4, juntos);
      const { hs, codigo } = await jogando(nomes, formato, s, async ([a]) => {
        a.sala!.send("TORNEIO_TOALHA", { theme: "verde" });
        await ate(() => estadoPublico(a).toalha === "verde", 5_000, "toalha");
      });
      const vistas = new Map<string, string>();
      const olhar = () => {
        const t = torneio(codigo);
        for (const m of t.mesas) {
          const id = sala(codigo).salaDaMesaParaTeste(m.id);
          const k = id ? mesaReal(id) : undefined;
          if (k?.state) vistas.set(`${m.id}#${m.tentativas}`, k.state.tableTheme);
        }
      };
      olhar();
      expect(vistas.size).toBe(1);
      // REINÍCIO do servidor com as mesas em jogo: o mesmo código, a mesma toalha, mesas novas.
      marcarEncerramentoDoProcesso(true);
      await Promise.all(matchMaker.disconnectAll());
      await ate(() => !matchMaker.getLocalRoomById(codigo), 5_000, "salas derrubadas");
      marcarEncerramentoDoProcesso(false);
      expect((await recuperarTorneios()).reabertos).toBe(1);
      expect(torneio(codigo).toalha).toBe("verde");
      const voltaram = hs.map(outra);
      for (const h of voltaram) await h.entrar(codigo);
      const fim = Date.now() + 60_000;
      while (torneio(codigo).status === "andamento" && Date.now() < fim) { olhar(); await pausa(5); }
      const t = torneio(codigo);
      expect(t.status).toBe("encerrado");
      const fases = new Set([...vistas.keys()].map((k) => k[1]));
      const fasesComHumano = new Set(t.mesas.filter((m) => m.assentos.some((id) => t.participantes[id].humano)).map((m) => String(m.fase)));
      expect(fases.size, "nenhuma fase seguinte com humano").toBeGreaterThanOrEqual(2);
      expect([...fases].sort()).toEqual([...fasesComHumano].sort());
      expect([...new Set(vistas.values())]).toEqual(["verde"]);
    }, 90_000);
  }
});

// ═══════════════════════════════ NOTÍCIAS ═══════════════════════════════

describe("as NOTÍCIAS da mesa", () => {
  it("ausência: só os colegas sabem, com o prazo do servidor e UMA vez; 'retornou' só quando a pessoa senta de novo", async () => {
    const { hs: [a, b, c], codigo } = await jogando(["Rafael", "Pedro", "Ana"], "mini16", semente("mini16", 3, (m) => m[0] === m[1] && m[2] !== m[0]));
    const t0 = Date.now();
    a.sala!.send("TORNEIO_AUSENTAR", {});
    await ate(() => b.presencas.length > 0, 5_000, "notícia");
    expect(b.presencas[0]).toMatchObject({ tipo: "ausente", nome: "Rafael" });
    expect(b.presencas[0].restaMs!).toBeGreaterThan(60_000 - (Date.now() - t0) - 50);
    expect(b.presencas[0].restaMs!).toBeLessThanOrEqual(60_000);
    const desde = torneio(codigo).ausencias![a.sub];
    a.sala!.send("TORNEIO_AUSENTAR", {}); // repetir não repete a notícia nem renova o prazo
    await pausa(60);
    await a.sala!.leave(true);
    await a.mesa!.sala.leave(true);
    await pausa(500);
    expect(tipos(b)).toEqual(["ausente:Rafael"]);
    expect(torneio(codigo).ausencias![a.sub]).toBe(desde);

    // volta só para a CHAVE: o bot ainda joga por ele, então ainda não "retornou"
    const a2 = outra(a);
    a2.entraNaMesa = false;
    await a2.entrar(codigo);
    await ate(() => a2.mesas.length > 0, 5_000, "a mesa dele");
    await pausa(100);
    expect(tipos(b)).toEqual(["ausente:Rafael"]);
    await a2.entrarNaMesa(a2.mesas.at(-1)!.codigo);
    await ate(() => b.presencas.length === 2, 5_000, "retorno");
    expect(b.presencas[1]).toEqual({ tipo: "voltou", nome: "Rafael", restaMs: null });
    await pausa(100);
    expect(tipos(b)).toHaveLength(2);
    // nem outra mesa, nem a própria pessoa recebem
    expect([c.presencas, a.presencas, a2.presencas]).toEqual([[], [], []]);
  }, 40_000);

  it("queda: 'perdeu a conexão' depois do respiro, com o prazo contado DA QUEDA; a volta em duas conexões avisa uma vez só", async () => {
    const { hs: [a, b], codigo } = await jogando(["Rafael", "Pedro"], "copa32", semente("copa32", 2, juntos));
    const antes = (mesaReal(b.mesas.at(-1)!.codigo) as KingRoom).autoridadeDaPartida().estadoAutoritativo()?.hand?.currentTrick?.length;
    cair(a.sala, a.mesa!.sala);
    await ate(() => torneio(codigo).ausencias?.[a.sub] !== undefined, 5_000, "ausência");
    const desde = torneio(codigo).ausencias![a.sub];
    expect(b.presencas).toEqual([]);
    await ate(() => b.presencas.length > 0, 5_000, "notícia da queda");
    expect(b.presencas[0]).toMatchObject({ tipo: "caiu", nome: "Rafael" });
    // o prazo informado desconta o respiro: é o do instante da queda
    expect(b.presencas[0].restaMs!).toBeLessThanOrEqual(60_000 - 250);
    expect(b.presencas[0].restaMs!).toBeGreaterThan(55_000);
    expect(torneio(codigo).ausencias![a.sub]).toBe(desde);
    await outra(a).entrar(codigo);
    await ate(() => tipos(b).includes("voltou:Rafael"), 5_000, "retorno");
    await pausa(500);
    expect(tipos(b)).toEqual(["caiu:Rafael", "voltou:Rafael"]);
    expect((mesaReal(b.mesas.at(-1)!.codigo) as KingRoom).autoridadeDaPartida().estadoAutoritativo()?.hand?.currentTrick?.length).toBe(antes);
  }, 40_000);

  it("recarregar dentro do respiro não avisa ninguém", async () => {
    configurarCapacidade({ avisoDeQuedaMs: 1_500 });
    const { hs: [a, b], codigo } = await jogando(["Rafael", "Pedro"], "mini16", semente("mini16", 2, juntos));
    cair(a.sala);
    await ate(() => torneio(codigo).ausencias?.[a.sub] !== undefined, 5_000, "queda vista");
    await outra(a).entrar(codigo);
    await pausa(1_900);
    expect(b.presencas).toEqual([]);
  }, 40_000);

  it("abandono voluntário e prazo esgotado são notícias diferentes; dois de uma vez chegam a quem ficou; ninguém que saiu recebe", async () => {
    const { hs: [a, b, c, d], codigo } = await jogando(["Rafael", "Pedro", "Ana", "Bia"], "mini16", semente("mini16", 4, juntos));
    a.sala!.send("TORNEIO_ABANDONAR", {});
    b.sala!.send("TORNEIO_ABANDONAR", {});
    await ate(() => c.presencas.length === 2 && d.presencas.length === 2, 5_000, "os dois abandonos");
    for (const x of [c, d]) expect(tipos(x).sort()).toEqual(["abandonou:Pedro", "abandonou:Rafael"]);
    expect(c.presencas.every((p) => p.restaMs === null)).toBe(true);
    expect(a.presencas).toEqual([]);
    // o prazo de Ana se esgota (a regra de sempre decide; a notícia só conta)
    configurarLimites({ ausenciaMaxMs: 700 });
    c.sala!.send("TORNEIO_AUSENTAR", {});
    await ate(() => tipos(d).includes("ausente:Ana"), 5_000, "ausência");
    const desde = torneio(codigo).ausencias![c.sub];
    await c.sala!.leave(true);
    await ate(() => tipos(d).includes("prazo:Ana"), 5_000, "prazo esgotado");
    expect(torneio(codigo).abandonos![c.sub] - desde).toBeGreaterThanOrEqual(700);
    await pausa(300);
    expect(tipos(d).slice(2)).toEqual(["ausente:Ana", "prazo:Ana"]);
    expect(tipos(d).filter((x) => x.startsWith("abandonou"))).toHaveLength(2);
  }, 40_000);

  it("quem reconecta não recebe notícia antiga nem repetida", async () => {
    const { hs: [a, b], codigo } = await jogando(["Rafael", "Pedro"], "mini16", semente("mini16", 2, juntos));
    cair(b.sala, b.mesa!.sala);
    await ate(() => torneio(codigo).ausencias?.[b.sub] !== undefined, 5_000, "queda do Pedro");
    a.sala!.send("TORNEIO_AUSENTAR", {}); // acontece com o Pedro fora
    await ate(() => torneio(codigo).ausencias?.[a.sub] !== undefined, 5_000, "ausência do Rafael");
    const b2 = outra(b);
    await b2.entrar(codigo);
    await pausa(500);
    expect([b.presencas, b2.presencas]).toEqual([[], []]);
  }, 40_000);
});
