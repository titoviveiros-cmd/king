// ABANDONO, AUSÊNCIA E RETOMADA NA SALA REAL — servidor Colyseus real, contas verificadas (ES256),
// armazém em disco temporário. Os prazos da decisão (todos de 5 min desde 27/11/2026) são ENCURTADOS aqui
// para centenas de milissegundos por `configurarLimites` — a regra é a mesma, sem esperar minutos de verdade.
// (A regra pura, com o relógio controlado instante a instante, está em `torneio/abandono.test.ts`.)
//
// O que se prova:
//   • volta ANTES do prazo funciona; DEPOIS, o servidor recusa (4014) — inclusive na mesa, pelo token;
//   • com outro humano jogando, o torneio segue até o campeão; o assento abandonado vira bot de vez;
//   • todos os humanos fora → torneio encerrado por abandono, sala e arquivo liberados, nenhum crédito;
//   • lobby recuperado sem ninguém → encerrado; reinício NÃO zera o contador de ausência;
//   • INATIVIDADE: humano CONECTADO à mesa que deixa o servidor jogar por ele é retirado (mesa e
//     torneio, 4014 na volta), o bot assume e o outro humano segue; um gesto dele zera a contagem;
//     a contagem fica gravada no arquivo e não zera no reinício (16 e 32).
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boot, type ColyseusTestServer } from "@colyseus/testing";
import { matchMaker } from "colyseus";
import { configurarVerificador, restaurarVerificador } from "../auth/identidade.js";
import { configurarTempos, restaurarTempos } from "../match/tempos.js";
import { configurarProgresso, restaurarProgresso } from "../progresso/servico.js";
import { servidor } from "../app.js";
import { CODIGO, PROTOCOL_VERSION } from "../protocol/index.js";
import {
  configurarCapacidade, configurarSementeDoProximoTorneio, marcarEncerramentoDoProcesso, recuperarTorneios, restaurarCapacidade,
  type TorneioRoom,
} from "./TorneioRoom.js";
import { iniciar as iniciarReproduzivel, sementeComHumanosSeparados } from "../testes/torneioReproduzivel.js";
import type { KingRoom } from "./KingRoom.js";
import { SALA_KING } from "./nomesDasSalas.js";
import { armazemEmDisco, configurarArmazem, type ArmazemDeTorneios } from "../torneio/armazem.js";
import {
  configurarLimites, confirmar, criarTorneio, inscrever, mesasDaFase, restaurarLimites, type TorneioOnline,
} from "../torneio/coordenador.js";
import { depositarMesa } from "../torneio/mesasDoTorneio.js";
import { cardId } from "@king/engine";
import type { AcaoAutomatica, AcaoRecusada, AtualizacaoDeEstado } from "../protocol/index.js";
import { Participante, ate, criarEmissor, type ClienteSdk, type Emissor, type JogadorDeMesa } from "../torneio/apoioDeTeste.js";

const PRAZO = 600; // ms — o "3 min" e o "5 min" desta suíte
let emissor: Emissor;
let colyseus: ColyseusTestServer;
let dir: string;
const creditos: unknown[] = [];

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
  configurarCapacidade({ criacoesPorConta: 100, rondaMs: 50 });
  // O lobby tem prazo próprio por teste: montar o lobby (entrar, confirmar, iniciar) não pode competir com ele.
  // A INATIVIDADE também: os participantes destes testes de AUSÊNCIA não entram na mesa (o servidor joga
  // por eles), o que pela regra de 27/11 é inatividade — os testes de inatividade a ligam explicitamente.
  configurarLimites({ ausenciaMaxMs: PRAZO, torneioSemHumanosMs: PRAZO, lobbySemHumanosMs: 60_000, inatividadeMaxMs: 3_600_000 });
  creditos.length = 0;
  configurarProgresso({ estado: "closed", partidaEncerrada: (p) => { creditos.push(p); } });
  dir = mkdtempSync(join(tmpdir(), "king-abandono-"));
  configurarArmazem(armazemEmDisco(dir));
});
afterEach(async () => {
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
  const sub = `00000000-0000-4000-c000-${String(++contas).padStart(12, "0")}`;
  const h = new Participante(sdk(), sub, await emissor.token(sub), nick);
  h.entraNaMesa = false; // o servidor joga por quem não está na mesa (assistência)
  return h;
}
const sala = (codigo: string) => matchMaker.getLocalRoomById(codigo) as unknown as TorneioRoom | undefined;
const torneio = (codigo: string): TorneioOnline => sala(codigo)!.torneioParaTeste();
const arquivos = () => readdirSync(dir).filter((f) => f.endsWith(".json"));
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));
const outra = (h: Participante) => { const p = new Participante(sdk(), h.sub, h.token, h.nick); p.entraNaMesa = false; return p; };
/**
 * O participante entra em toda mesa que receber e JOGA (o humano ATIVO). Desde 27/11 quem fica conectado
 * sem jogar é inativo — e um torneio só com inativos acaba; "quem ficou" nestes testes precisa jogar.
 */
function jogaSempre(h: Participante): void {
  h.entraNaMesa = true;
  const ultima = h.mesas.at(-1);
  if (ultima && !h.mesa) void h.entrarNaMesa(ultima.codigo);
}

async function iniciado(n = 2, formato: "mini16" | "copa32" = "mini16", semente?: number): Promise<{ hs: Participante[]; codigo: string }> {
  const hs: Participante[] = [];
  for (let i = 0; i < n; i++) hs.push(await humano(`A${contas}`));
  if (semente !== undefined) configurarSementeDoProximoTorneio(semente);
  const codigo = await hs[0].criar(formato);
  for (const h of hs.slice(1)) await h.entrar(codigo);
  await ate(() => hs[0].estado.participantes.length === n, 5_000, "inscritos");
  for (const h of hs) h.sala!.send("TORNEIO_CONFIRMAR", { confirmado: true });
  await ate(() => hs[0].estado.participantes.filter((p) => p.confirmado).length === n, 5_000, "confirmações");
  hs[0].sala!.send("TORNEIO_INICIAR", {});
  await ate(() => torneio(codigo).status === "andamento", 5_000, "início");
  return { hs, codigo };
}

describe("um participante sai, o outro fica", () => {
  it("volta antes do prazo: aceita; depois do prazo: 4014, abandono definitivo, o torneio segue até o campeão sem ele", async () => {
    const { hs, codigo } = await iniciado(2);
    const [a, b] = hs;
    jogaSempre(a); // quem fica, JOGA (conectado sem jogar seria inatividade — ver o bloco INATIVIDADE)
    const idDeB = torneio(codigo).participantes.find((p) => p.humano && p.playerId === b.sub)!.id;

    // queda curta: volta dentro do prazo
    await b.sala!.leave(true);
    await ate(() => torneio(codigo).ausencias?.[b.sub] !== undefined, 2_000, "ausência registrada");
    const b2 = outra(b);
    await b2.entrar(codigo);
    expect(torneio(codigo).ausencias?.[b.sub]).toBeUndefined();

    // sai de novo e passa do prazo
    await b2.sala!.leave(true);
    // O prazo de ausência é CUMULATIVO (02/12/2026): a queda curta de cima já gastou um pedaço, e esta
    // segunda ausência continua de onde aquela parou. Por isso a conta é feita com os instantes do
    // PRÓPRIO servidor — o início desta ausência e o que já tinha sido consumido —, e não com o relógio
    // do teste depois do `leave`: aquele pressupunha uma primeira queda de menos de 50 ms, o que uma
    // máquina mais lenta não garante (CI local em Node 22: 475 < 550).
    await ate(() => torneio(codigo).ausencias?.[b.sub] !== undefined, 2_000, "segunda ausência registrada");
    const inicioDaAusencia = torneio(codigo).ausencias![b.sub];
    const jaConsumido = torneio(codigo).ausenciaConsumida?.[b.sub] ?? 0;
    await ate(() => torneio(codigo).abandonos?.[b.sub] !== undefined, 5_000, "abandono declarado");
    // o abandono só sai depois de o prazo INTEIRO ser gasto, somando as duas ausências
    expect(torneio(codigo).abandonos![b.sub] - inicioDaAusencia + jaConsumido).toBeGreaterThanOrEqual(PRAZO);
    const faseDoAbandono = torneio(codigo).mesas.reduce((f, m) => Math.max(f, m.fase), 0);

    // a porta está fechada: pelo código + conta, com recarga (cliente novo)
    await expect(outra(b).entrar(codigo)).rejects.toMatchObject({ code: CODIGO.TORNEIO_ABANDONADO });

    // as mesas abertas DEPOIS do abandono que têm o B: o assento dele é bot (ninguém espera por ele)
    const vistas = new Map<string, boolean>();
    const olhar = setInterval(() => {
      const s = sala(codigo);
      if (!s) return;
      const t = s.torneioParaTeste();
      for (const m of t.mesas) {
        if (m.fase <= faseDoAbandono || !m.assentos.includes(idDeB) || m.estado !== "jogando") continue;
        const roomId = s.salaDaMesaParaTeste(m.id);
        const k = roomId ? (matchMaker.getLocalRoomById(roomId) as unknown as KingRoom | undefined) : undefined;
        const nome = t.participantes[idDeB].nome;
        const assento = k?.state.seats.find((x) => x.nick === nome);
        if (assento) vistas.set(m.id, assento.bot);
      }
    }, 10);
    try {
      await ate(() => torneio(codigo).status === "encerrado", 120_000, "campeão");
    } finally {
      clearInterval(olhar);
    }
    const t = torneio(codigo);
    expect(t.campeao).not.toBeNull();
    expect(t.motivo).toBeNull(); // fim NORMAL, não abandono
    const mesasDeBDepois = t.mesas.filter((m) => m.fase > faseDoAbandono && m.assentos.includes(idDeB));
    for (const m of mesasDeBDepois) if (vistas.has(m.id)) expect(vistas.get(m.id), m.id).toBe(true);
    expect(a.saiu).toBeNull(); // quem ficou não foi prejudicado: segue conectado até o fim
    expect(creditos).toEqual([]); // torneio online não gera XP nesta entrega
  }, 180_000);

  it("quem abandonou fica livre para outro torneio (não conta mais como 'em outro torneio')", async () => {
    const { hs, codigo } = await iniciado(2);
    const b = hs[1];
    await b.sala!.leave(true);
    await ate(() => torneio(codigo).abandonos?.[b.sub] !== undefined, 5_000, "abandono declarado");
    const nova = outra(b);
    const outro = await nova.criar("mini16");
    expect(outro).not.toBe(codigo);
  }, 30_000);
});

describe("a MESA recusa quem abandonou", () => {
  it("entrada direta na KingRoom da mesa com a conta de quem abandonou: 4014; a do outro humano entra", async () => {
    const b = await humano("Bia");
    const a = await humano("Ana");
    let podeB = true;
    const bilhete = depositarMesa({
      torneioId: "t", mesaId: "f0m0", chave: "k",
      assentos: [
        { playerId: a.sub, nick: "Ana", avatar: "leao" }, { playerId: b.sub, nick: "Bia", avatar: "coruja" },
        { playerId: null, nick: "Bot 1", avatar: "gato" }, { playerId: null, nick: "Bot 2", avatar: "lobo" },
      ],
      aoTerminar: () => {}, aoPerder: () => {},
      podeSentar: (playerId) => playerId !== b.sub || podeB,
    });
    const mesa = await matchMaker.createRoom(SALA_KING, { mesaDoTorneio: bilhete });
    podeB = false;
    await expect(sdk().joinById(mesa.roomId, { protocolVersion: PROTOCOL_VERSION, accessToken: b.token }))
      .rejects.toMatchObject({ code: CODIGO.TORNEIO_ABANDONADO });
    await expect(sdk().joinById(mesa.roomId, { protocolVersion: PROTOCOL_VERSION, accessToken: a.token })).resolves.toBeTruthy();
  }, 30_000);
});

describe("todos os humanos fora", () => {
  it("o torneio é encerrado por abandono: sala fechada, arquivo apagado, nenhum crédito", async () => {
    const { hs, codigo } = await iniciado(2);
    const id = torneio(codigo).id;
    expect(arquivos()).toEqual([`${id}.json`]);
    // O fim por abandono é síncrono (interrompe, grava, fecha): o ÚLTIMO estado gravado é a prova.
    const real = armazemEmDisco(dir);
    let ultimo: TorneioOnline | null = null;
    const espiao: ArmazemDeTorneios = {
      duravel: true,
      salvar: (t) => { ultimo = JSON.parse(JSON.stringify(t)) as TorneioOnline; real.salvar(t); },
      apagar: (x) => real.apagar(x),
      carregarTodos: () => real.carregarTodos(),
    };
    configurarArmazem(espiao);
    for (const h of hs) await h.sala!.leave(true);
    await ate(() => !sala(codigo), 10_000, "sala liberada");
    expect(ultimo!.status).toBe("interrompido");
    expect(ultimo!.motivo).toBe("abandono: nenhum humano ativo");
    expect(ultimo!.campeao).toBeNull();
    await ate(() => arquivos().length === 0, 5_000, "arquivo apagado");
    expect(creditos).toEqual([]);
  }, 30_000);

  it("menos que o prazo fora (falha transitória): o torneio continua", async () => {
    const { hs, codigo } = await iniciado(2);
    for (const h of hs) await h.sala!.leave(true);
    await esperar(PRAZO / 3);
    // volta — e joga (voltar conectado e deixar o servidor jogar seria inatividade, outra regra)
    const volta = outra(hs[0]);
    volta.entraNaMesa = true;
    await volta.entrar(codigo);
    await esperar(PRAZO * 2);
    expect(sala(codigo)).toBeDefined();
    expect(torneio(codigo).status).not.toBe("interrompido");
  }, 30_000);
});

describe("lobby: conexão aberta não é atividade", () => {
  it("anfitrião CONECTADO e parado: o lobby fecha no prazo, com aviso, e o arquivo sai; um gesto renova", async () => {
    configurarLimites({ lobbySemHumanosMs: PRAZO });
    const h = await humano("Rui");
    const codigo = await h.criar("mini16");
    // gestos renovam: confirma a cada ~metade do prazo, por 3 prazos — o lobby segue vivo
    for (let k = 0; k < 6; k++) {
      await esperar(PRAZO / 2);
      h.sala!.send("TORNEIO_CONFIRMAR", { confirmado: k % 2 === 0 });
    }
    expect(sala(codigo)).toBeDefined();
    // agora só a conexão (com o ping do Colyseus) — nenhum gesto
    await ate(() => !sala(codigo), 10_000, "lobby inativo encerrado");
    expect(h.recusas.map((r) => r.code)).toContain("LOBBY_INATIVO");
    await ate(() => arquivos().length === 0, 5_000, "arquivo apagado");
  }, 30_000);
});

/** O reinício do processo, como sob o PM2 (mesmo roteiro de torneioRecuperacao.test.ts). */
async function reiniciar(conectados: Participante[]): Promise<void> {
  marcarEncerramentoDoProcesso(true);
  await Promise.all(matchMaker.disconnectAll());
  await ate(() => conectados.every((h) => h.saiu !== null), 5_000, "conexões derrubadas");
  marcarEncerramentoDoProcesso(false);
  configurarArmazem(armazemEmDisco(dir));
  await recuperarTorneios();
}

describe("reinício do servidor", () => {
  it("o contador de quem JÁ estava ausente não zera; quem estava jogando ganha o prazo a partir do boot", async () => {
    // Prazo maior aqui: o reinício em si leva tempo, e o A precisa voltar dentro do prazo dele.
    configurarLimites({ ausenciaMaxMs: 3_000, torneioSemHumanosMs: 3_000 });
    const { hs, codigo } = await iniciado(2);
    const [a, b] = hs;
    jogaSempre(a); // o A joga (conectado sem jogar seria inatividade)
    await b.sala!.leave(true);
    await ate(() => torneio(codigo).ausencias?.[b.sub] !== undefined, 2_000, "ausência do B");
    const desdeB = torneio(codigo).ausencias![b.sub];

    await reiniciar([a]);
    const depois = torneio(codigo);
    expect(depois.ausencias![b.sub]).toBe(desdeB); // NÃO zerou
    expect(depois.ausencias![a.sub]).toBeGreaterThanOrEqual(desdeB); // A começa a contar no boot
    const a2 = outra(a);
    a2.entraNaMesa = true; // e volta a jogar na mesa reaberta
    await a2.entrar(codigo); // A volta dentro do prazo dele
    expect(torneio(codigo).ausencias?.[a.sub]).toBeUndefined();

    await ate(() => torneio(codigo).abandonos?.[b.sub] !== undefined, 10_000, "abandono do B");
    expect(torneio(codigo).abandonos![b.sub] - desdeB).toBeGreaterThanOrEqual(3_000 - 100);
    await expect(outra(b).entrar(codigo)).rejects.toMatchObject({ code: CODIGO.TORNEIO_ABANDONADO });
    expect(torneio(codigo).status).toBe("andamento"); // o A segue jogando
  }, 60_000);

  it("lobby recuperado e ninguém volta: encerrado pelo prazo do lobby, arquivo apagado", async () => {
    configurarLimites({ lobbySemHumanosMs: PRAZO });
    const h = await humano("Lia");
    const codigo = await h.criar("mini16");
    expect(arquivos()).toHaveLength(1);
    await reiniciar([h]);
    expect(sala(codigo)).toBeDefined();
    await ate(() => !sala(codigo), 10_000, "lobby encerrado");
    await ate(() => arquivos().length === 0, 5_000, "arquivo apagado");
  }, 30_000);
});

describe("INATIVIDADE: conectado, mas deixando o servidor jogar por ele", () => {
  /** O participante entra na mesa e LARGA o celular conectado: nenhum gesto mais. */
  async function largado(h: Participante): Promise<JogadorDeMesa> {
    await ate(() => h.mesas.length > 0, 10_000, "mesa recebida");
    const j = await h.entrarNaMesa(h.mesas[0].codigo);
    j.ativo = false;
    return j;
  }
  function assentoNaMesa(codigo: string, playerId: string) {
    const s = sala(codigo);
    if (!s) return undefined;
    const t = s.torneioParaTeste();
    const p = t.participantes.find((x) => x.humano && x.playerId === playerId)!;
    const m = t.mesas.find((x) => x.assentos.includes(p.id) && x.estado === "jogando");
    const roomId = m ? s.salaDaMesaParaTeste(m.id) : undefined;
    const k = roomId ? (matchMaker.getLocalRoomById(roomId) as unknown as KingRoom | undefined) : undefined;
    return k?.state.seats.find((x) => x.playerId === playerId);
  }

  for (const formato of ["mini16", "copa32"] as const) {
    it(`${formato}: o inativo é retirado (mesa e torneio, 4014 na volta), o bot assume, e o ativo segue`, async () => {
      configurarTempos({ turno: 40, trunfo: 40, chegadaNaMesaDoTorneio: 2_000 });
      configurarLimites({ inatividadeMaxMs: PRAZO });
      // Em mesas DIFERENTES. Na mesma, a pausa de leitura de uma vaza (1,15 s) passa do prazo de inatividade
      // deste teste (0,6 s): às vezes, quem joga também era dado como inativo, e o torneio era interrompido.
      const { hs, codigo } = await iniciado(2, formato, sementeComHumanosSeparados(formato, 2));
      const [a, b] = hs;
      jogaSempre(a);
      const j = await largado(b);

      await ate(() => torneio(codigo).inativos?.[b.sub] !== undefined, 10_000, "inatividade do B começou");
      const desde = torneio(codigo).inativos![b.sub];
      // o servidor é a autoridade, e o contador está NO ARQUIVO
      const arquivo = JSON.parse(readFileSync(join(dir, `${torneio(codigo).id}.json`), "utf8")) as TorneioOnline;
      expect(arquivo.inativos?.[b.sub]).toBe(desde);
      expect(b.saiu).toBeNull(); // conectado o tempo todo: não é ausência

      await ate(() => torneio(codigo).abandonos?.[b.sub] !== undefined, 10_000, "abandono por inatividade");
      const t1 = torneio(codigo);
      expect(t1.abandonos![b.sub] - desde).toBeGreaterThanOrEqual(PRAZO);
      const assento = assentoNaMesa(codigo, b.sub);
      if (assento) { // (a mesa pode já ter terminado com o bot rápido)
        expect(assento.assisted).toBe(true);
        expect(assento.connected).toBe(false);
      }
      // retirado: aviso, e as duas conexões (torneio e mesa) encerradas pelo servidor
      await ate(() => b.saiu !== null && j.saiu !== null, 5_000, "B retirado");
      expect(b.recusas.map((r) => r.code)).toContain("TORNEIO_ABANDONADO");
      await expect(outra(b).entrar(codigo)).rejects.toMatchObject({ code: CODIGO.TORNEIO_ABANDONADO });
      // quem ficou não foi prejudicado
      expect(t1.status).toBe("andamento");
      expect(t1.abandonos?.[a.sub]).toBeUndefined();
      expect(a.saiu).toBeNull();
      if (formato === "mini16") {
        // Até 3 fases com mesa humana, ~32 s cada com a máquina livre. Espera QUALQUER fim: se for
        // interrompido, o motivo aparece na hora, e não como "tempo esgotado".
        // Passou do tempo: o erro leva o estado de cada mesa aberta, para separar demora de travamento.
        const andamento: string[] = [];
        const foto = () => torneio(codigo).mesas.filter((m) => !m.resultado).map((m) => {
          const id = sala(codigo)!.salaDaMesaParaTeste(m.id);
          const k = id ? (matchMaker.getLocalRoomById(id) as unknown as KingRoom | undefined) : undefined;
          const e = k?.autoridadeDaPartida().estadoAutoritativo();
          return `${m.id}:${m.estado}:t${m.tentativas}:${k?.state.status ?? "sem-sala"}:v${k?.autoridadeDaPartida().stateVersion}`
            + `:mao${e?.handNumber}:vez${e?.hand?.turn}:fim${!!e?.hand?.handScores}:prontos${k?.autoridadeDaPartida().prontos.join("")}`;
        }).join(" ");
        const registro = setInterval(() => { if (sala(codigo)) andamento.push(foto()); }, 20_000);
        await ate(() => torneio(codigo).status !== "andamento", 240_000, "fim do torneio")
          .catch((e: Error) => { throw new Error(`${e.message} | a cada 20 s: ${andamento.join(" || ")}`); })
          .finally(() => clearInterval(registro));
        const fim = torneio(codigo);
        expect({ status: fim.status, motivo: fim.motivo }).toEqual({ status: "encerrado", motivo: null }); // fim NORMAL
        expect(fim.abandonos?.[a.sub]).toBeUndefined();
        expect(a.saiu).toBeNull();
      }
    }, 300_000);
  }

  /** Uma semente que põe os dois humanos na MESMA mesa inicial. */
  function sementeComHumanosJuntos(): number {
    for (let s = 1; s < 10_000; s++) {
      const t = criarTorneio({ id: "x", codigo: "000000", formato: "mini16", agora: 0, semente: s });
      for (let i = 0; i < 2; i++) { inscrever(t, { playerId: `p${i}` }); confirmar(t, `p${i}`, true); }
      iniciarReproduzivel(t, "p0", 0);
      if (mesasDaFase(t, 0).some((m) => m.assentos.includes(0) && m.assentos.includes(1))) return s;
    }
    throw new Error("semente não encontrada");
  }

  interface CartaAceita {
    actionId: string;
    /** Era a vez dele na visão com que ele agiu. */
    eraAVezDele: boolean;
    /** `inativos` da conta quando mandou a carta e quando a aceitação chegou; e o saldo pausado, nessa hora. */
    inativoAoMandar: number | undefined;
    inativoDepois: number | undefined;
    saldoDepois: number | undefined;
  }
  /**
   * As cartas que o PRÓPRIO jogador mandou e o servidor ACEITOU: a atualização seguinte à versão com que ele
   * agiu traz aquela carta, naquele assento, e não veio de uma jogada automática. (`ativo = true` só diz que
   * ele quer jogar.) O servidor trata o gesto no torneio antes de publicar a jogada.
   */
  function vigiarCartas(j: JogadorDeMesa, codigo: string, conta: string): { aceitas: CartaAceita[]; recusas: string[] } {
    const aceitas: CartaAceita[] = [];
    const recusas: string[] = [];
    const mandadas = new Map<number, { actionId: string; carta: string; eraAVezDele: boolean; inativoAoMandar: number | undefined }>();
    let automatica = false;
    const mandar = j.sala.send.bind(j.sala);
    j.sala.send = (tipo: string, m?: unknown) => {
      if (tipo === "CLIENT_PLAY_CARD") {
        const { actionId, cardId: carta } = m as { actionId: string; cardId: string };
        mandadas.set(j.versao, {
          actionId, carta, eraAVezDele: j.view?.hand?.turn === j.seat, inativoAoMandar: sala(codigo)?.torneioParaTeste().inativos?.[conta],
        });
      }
      mandar(tipo, m);
    };
    j.sala.onMessage("ACTION_REJECTED", (m: AcaoRecusada) => { recusas.push(`${m.actionId}:${m.code}`); });
    j.sala.onMessage("AUTO_ACTION", (m: AcaoAutomatica) => { if (m.seat === j.seat) automatica = true; });
    j.sala.onMessage("STATE_UPDATE", (m: AtualizacaoDeEstado) => {
      const foiAutomatica = automatica;
      automatica = false;
      const mandada = mandadas.get(m.stateVersion - 1);
      if (!mandada || foiAutomatica || m.cause !== "CARD_PLAYED") return;
      const h = m.view.hand!;
      const naMesa = [...h.completedTricks.flatMap((v) => v.cards), ...h.currentTrick];
      if (!naMesa.some((p) => p.seat === j.seat && cardId(p.card) === mandada.carta)) return;
      const t = sala(codigo)?.torneioParaTeste();
      aceitas.push({
        actionId: mandada.actionId, eraAVezDele: mandada.eraAVezDele, inativoAoMandar: mandada.inativoAoMandar,
        inativoDepois: t?.inativos?.[conta], saldoDepois: t?.inatividadeAcumulada?.[conta],
      });
    });
    return { aceitas, recusas };
  }

  for (const onde of ["na mesma mesa", "em mesas diferentes"] as const) {
    it(`um gesto humano zera a contagem: quem volta a jogar não é retirado (humanos ${onde})`, async () => {
      // O jogador destes testes só age quando CHEGA uma atualização. Se a vez do B volta um instante antes de ele
      // ser religado, a próxima só vem quando o servidor joga por ele de novo: o turno MAIS a pausa de leitura da
      // vaza (1,15 s), além do prazo de 0,6 s dos outros testes — ele era retirado sem ter tido como agir (CI de
      // 21/12/2026). Aqui as pausas são curtas, e o prazo é várias vezes o maior intervalo entre duas vezes dele.
      // Os bots a 60 ms seguram a partida (130 cartas de cada um) por mais tempo que os dois prazos do fim.
      const PRAZO_DO_GESTO = 3_000;
      configurarTempos({
        turno: 100, trunfo: 100, chegadaNaMesaDoTorneio: 2_000, cortesiaDoBot: 60,
        leituraDaVaza: 1, leituraDaVazaCastigo: 1, leituraDaVazaKing: 1, fimDeMao: 1, passoDaApresentacao: 1,
      });
      configurarLimites({ inatividadeMaxMs: PRAZO_DO_GESTO });
      const juntos = onde === "na mesma mesa";
      const { hs, codigo } = await iniciado(2, "mini16", juntos ? sementeComHumanosJuntos() : sementeComHumanosSeparados("mini16", 2));
      const [a, b] = hs;
      const participante = (h: Participante) => torneio(codigo).participantes.find((p) => p.humano && p.playerId === h.sub)!;
      const mesaDoB = torneio(codigo).mesas.find((m) => m.assentos.includes(participante(b).id))!;
      expect(mesaDoB.assentos.includes(participante(a).id)).toBe(juntos);
      jogaSempre(a);
      const j = await largado(b);
      const cartas = vigiarCartas(j, codigo, b.sub);

      // 1. o B ENTROU em inatividade, e sem ter jogado nada
      await ate(() => torneio(codigo).inativos?.[b.sub] !== undefined, 10_000, "inatividade do B começou");
      const inativoDesde = torneio(codigo).inativos![b.sub];
      expect(cartas.aceitas).toEqual([]);

      b.entraNaMesa = true; // e, daqui em diante, joga as mesas seguintes também
      j.ativo = true; // voltou a olhar a tela: joga assim que for a vez dele
      const reativadoEm = Date.now();
      await ate(() => cartas.aceitas.length > 0, 5_000, "carta do B aceita pelo servidor").catch((e: Error) => {
        // a mensagem diz se o B já tinha sido RETIRADO (a contagem passou do prazo antes da vez dele), se a
        // carta dele foi recusada ou se a mesa ficou sem decisão para ele (Placar, mesa encerrada)
        const t = torneio(codigo);
        const v = j.view;
        throw new Error(`${e.message} · diagnóstico: inativo há ${Date.now() - (t.inativos?.[b.sub] ?? Date.now())} ms`
          + ` · abandono ${t.abandonos?.[b.sub] !== undefined ? `declarado ${t.abandonos[b.sub] - reativadoEm} ms depois de reativado` : "não"}`
          + ` · mesa do B: assento ${j.seat} mão ${v?.hand?.handNumber} vez ${v?.hand?.turn} trunfo-de ${v?.hand?.awaitingTrumpFrom}`
          + ` fim-da-mão ${v?.hand?.handScores != null} acabou ${!!v?.finished} saiu ${j.saiu} · recusas ${JSON.stringify(cartas.recusas)}`
          + ` · mesas ${t.mesas.map((m) => `${m.fase}:${m.estado}`).join(" ")} · ${Date.now() - reativadoEm} ms`);
      });

      // 2 e 3. era a vez dele, e a carta que ELE mandou foi a jogada, com a mesma inatividade ainda correndo
      const gesto = cartas.aceitas[0];
      expect(gesto.eraAVezDele).toBe(true);
      expect(gesto.inativoAoMandar).toBe(inativoDesde);
      // 4 e 5. a contagem ZEROU: nem corre, nem ficou PAUSADA com o que já somava (as duas tiram a conta de `inativos`)
      expect(gesto.inativoDepois, "a inatividade seguiu correndo depois do gesto").toBeUndefined();
      expect(gesto.saldoDepois, "o gesto só pausou a inatividade: ficou saldo").toBeUndefined();

      // 6. dois prazos inteiros depois, com a MESMA partida em curso: conectado, jogando e sem abandono
      const fim = Date.now() + PRAZO_DO_GESTO * 2;
      while (Date.now() < fim) {
        expect(torneio(codigo).abandonos?.[b.sub], "o B foi retirado").toBeUndefined();
        expect([b.saiu, j.saiu], "o B foi desconectado").toEqual([null, null]);
        await esperar(50);
      }
      expect(torneio(codigo).abandonos?.[b.sub]).toBeUndefined();
      expect(torneio(codigo).inatividadeAcumulada?.[b.sub]).toBeUndefined();
      expect([b.saiu, j.saiu]).toEqual([null, null]);
      expect(b.estado.participantes.find((p) => p.id === participante(b).id)?.conectado).toBe(true);
      expect(torneio(codigo).mesas.find((m) => m.id === mesaDoB.id)?.estado).toBe("jogando");
      expect(cartas.aceitas.length).toBeGreaterThan(1); // seguiu jogando de verdade
    }, 60_000);
  }

  it("a contagem de inatividade NÃO zera no reinício do servidor (fica pausada com o que já somava)", async () => {
    configurarTempos({ turno: 40, trunfo: 40, chegadaNaMesaDoTorneio: 2_000 });
    configurarLimites({ inatividadeMaxMs: 3_000, ausenciaMaxMs: 3_000, torneioSemHumanosMs: 3_000 });
    const { hs, codigo } = await iniciado(2);
    const [a, b] = hs;
    jogaSempre(a);
    await largado(b);
    await ate(() => torneio(codigo).inativos?.[b.sub] !== undefined, 10_000, "inatividade do B começou");
    await esperar(300);
    await reiniciar([a, b]);
    const depois = torneio(codigo);
    expect(depois.inativos?.[b.sub]).toBeUndefined();
    expect(depois.inatividadeAcumulada?.[b.sub]).toBeGreaterThanOrEqual(300);
    expect(depois.abandonos?.[b.sub]).toBeUndefined();
  }, 60_000);
});
