/**
 * SAIR DE UMA SALA COM AMIGOS (30/11/2026): ausentar-se guarda o lugar, abandonar só vale com a confirmação do
 * servidor, e nenhuma falha de rede custa a volta. O hook roda de verdade, com uma sessão falsa.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { parse } from "node-html-parser";
import { montarHook, prepararAmbienteDeHook } from "./rodarHook.js";
import { AVISO_DE_SALA_ENCERRADA, TETO_DAS_TRAVAS_MS, useKingOnline } from "./useKingOnline.js";
import { conferirEAplicar } from "./useSalaParaVoltar.js";
import type { AbridorDeSessao, Pedido, SessaoKing } from "../net/clienteKing.js";
import { guardarRecuperacao, lerRecuperacao, recuperacaoConferivel } from "../net/recuperacao.js";
import { CHAVE_RECUPERACAO } from "../net/constantes.js";
import { participou } from "../../../server/src/progresso/resultado.js";
import { Home, type OnlineDaHome } from "../ui/Home.js";
import { TEMPOS_PADRAO } from "../../../server/src/match/tempos.js";
import {
  ABANDONO_DO_ANFITRIAO, EXPLICACAO_DA_SAIDA_DA_SALA, EXPLICACAO_DO_ABANDONO, MINUTOS_DA_SALA_VAZIA, PORCENTAGEM_PARA_XP, SaidaDaSala,
} from "../ui/SaidaDaSala.js";
import { torneioParaVoltar } from "../torneio/online/useTorneioParaVoltar.js";
import { esquecerUltimoTorneio, guardarQuemNoTorneio, guardarUltimoTorneio } from "../torneio/online/registro.js";

const ler = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8").replace(/\r\n/g, "\n");

class Armazenamento {
  dados = new Map<string, string>();
  getItem(k: string) { return this.dados.get(k) ?? null; }
  setItem(k: string, v: string) { this.dados.set(k, String(v)); }
  removeItem(k: string) { this.dados.delete(k); }
}

let desfazer = () => {};
beforeEach(() => {
  (globalThis as { localStorage?: unknown }).localStorage = new Armazenamento();
  desfazer = prepararAmbienteDeHook();
  Object.assign((globalThis as unknown as { window: object }).window, {
    setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout,
    setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval,
    addEventListener() {}, removeEventListener() {},
    location: { hostname: "localhost", protocol: "http:" },
  });
});
afterEach(() => { desfazer(); delete (globalThis as { localStorage?: unknown }).localStorage; vi.useRealTimers(); });

type Ouvinte = (...a: never[]) => void;
function sessaoFalsa(o: { status?: string; credencial?: string; abandono?: boolean | Promise<boolean>; ausencia?: Promise<string | null> } = {}) {
  const chamadas: string[] = [];
  const ouvintes: Record<string, Ouvinte> = {};
  const s = {
    roomCode: "0315",
    ao: (tipo: string, fn: Ouvinte) => { ouvintes[tipo] = fn; return () => {}; },
    aoMudarEstado: () => {}, aoErro: () => {},
    aoCair: (fn: Ouvinte) => { ouvintes.cair = fn; },
    aoVoltar: (fn: Ouvinte) => { ouvintes.voltar = fn; },
    aoSair: (fn: Ouvinte) => { ouvintes.sair = fn; },
    enviar: () => {},
    sair: () => { chamadas.push("sair"); },
    ausentar: async () => { chamadas.push("ausentar"); return o.ausencia ?? o.credencial ?? "0315:atual"; },
    abandonar: async () => { chamadas.push("abandonar"); return o.abandono ?? true; },
    credencial: () => o.credencial ?? "0315:atual",
    estado: () => ({ status: o.status ?? "playing", seats: [] }),
  } as unknown as SessaoKing;
  return { s, chamadas, ouvintes };
}
async function naSala(f: ReturnType<typeof sessaoFalsa>) {
  const abrir: AbridorDeSessao = async () => f.s;
  const h = await montarHook(() => useKingOnline(abrir), null);
  h.atual.criarSala("Ana", "leao");
  for (let i = 0; i < 5; i++) await h.deixarPassar();
  expect(h.atual.conexao).toBe("conectado");
  return h;
}
/** O servidor dá as boas-vindas: é assim que a credencial desta sessão é conhecida e guardada. */
function boasVindas(f: ReturnType<typeof sessaoFalsa>, recoveryToken: string) {
  (f.ouvintes.SERVER_WELCOME as unknown as (w: unknown) => void)({ you: { seat: 0, recoveryToken } });
}
const passar = async (h: { deixarPassar(): Promise<void> }, n = 8) => { for (let i = 0; i < n; i++) await h.deixarPassar(); };
const erroCom = (code: number, msg: string) => Object.assign(new Error(msg), { code });
async function voltarCom(abrir: AbridorDeSessao) {
  guardarRecuperacao("0315:guardada");
  const h = await montarHook(() => useKingOnline(abrir), null);
  h.atual.voltarParaSala();
  for (let i = 0; i < 5; i++) await h.deixarPassar();
  return h;
}

describe("ausentar-se e abandonar", () => {
  it("AUSENTAR: não pede saída ao servidor e guarda a credencial ATUAL (ela troca a cada volta)", async () => {
    const f = sessaoFalsa({ credencial: "0315:mais-nova" });
    const h = await naSala(f);
    boasVindas(f, "0315:antiga");
    h.atual.ausentarDaSala();
    await passar(h);
    expect(f.chamadas).toEqual(["ausentar"]);
    expect(lerRecuperacao()).toBe("0315:mais-nova");
    await h.desmontar();
    expect(f.chamadas, "desmontar depois não sai de vez").toEqual(["ausentar"]);
  });

  it("o fechamento pedido não vira queda na tela: os avisos da sessão antiga são ignorados", async () => {
    const f = sessaoFalsa();
    const h = await naSala(f);
    boasVindas(f, "0315:atual");
    h.atual.ausentarDaSala();
    f.ouvintes.cair(); f.ouvintes.sair(...([1005] as never[]));
    boasVindas(f, "0315:de-uma-sessao-que-ja-saiu");
    await passar(h);
    expect(h.atual.conexao).toBe("ocioso");
    expect(lerRecuperacao(), "boas-vindas de sessão antiga não gravam").toBe("0315:atual");
    expect(lerRecuperacao()).not.toBeNull();
    await h.desmontar();
  });

  it("ABANDONAR confirmado: a credencial some. Sem confirmação, nada muda", async () => {
    const sim = sessaoFalsa({ abandono: true });
    const a = await naSala(sim);
    boasVindas(sim, "0315:t");
    expect(await a.atual.abandonarSala()).toBe(true);
    await passar(a);
    expect(lerRecuperacao()).toBeNull();
    expect(a.atual.saiuDeVez, "é isto que leva à Home").toBe(true);
    await a.desmontar();
    expect(sim.chamadas, "nada mais é pedido a uma sessão que o servidor fechou").toEqual(["abandonar"]);

    const nao = sessaoFalsa({ abandono: false });
    const b = await naSala(nao);
    boasVindas(nao, "0315:t");
    expect(await b.atual.abandonarSala()).toBe(false);
    await passar(b);
    expect(lerRecuperacao()).toBe("0315:t");
    expect(b.atual.conexao).toBe("conectado");
    expect(b.atual.saiuDeVez).toBe(false);
    // a confirmação que chega depois do prazo ainda vale: o servidor já liberou o assento
    nao.ouvintes.sair(...([4000] as never[]));
    await passar(b);
    expect(lerRecuperacao()).toBeNull();
    expect(b.atual.saiuDeVez, "a tela não fica presa na falha").toBe(true);
    await b.desmontar();
  });

  it("uma confirmação ANTIGA de abandono não apaga a credencial da sala nova nem tira a pessoa dela", async () => {
    let confirmar: (v: boolean) => void = () => {};
    const velha = sessaoFalsa({ abandono: new Promise<boolean>((ok) => { confirmar = ok; }) });
    const nova = sessaoFalsa({ credencial: "0777:nova", status: "lobby" });
    const fila = [velha.s, nova.s];
    const abrir: AbridorDeSessao = async () => fila.shift()!;
    const h = await montarHook(() => useKingOnline(abrir), null);
    h.atual.criarSala("Ana", "leao");
    await passar(h);
    boasVindas(velha, "0315:velha");
    const pedido = h.atual.abandonarSala();
    h.atual.ausentarDaSala();
    await passar(h);
    h.atual.criarSala("Ana", "leao");
    await passar(h);
    boasVindas(nova, "0777:nova");
    confirmar(true);
    await pedido;
    await passar(h);
    expect(lerRecuperacao()).toBe("0777:nova");
    expect(h.atual.saiuDeVez).toBe(false);
    expect(h.atual.conexao).toBe("conectado");
    expect(nova.chamadas).toEqual([]);
    await h.desmontar();
  });

  it("uma aba VELHA não mexe na credencial de quem assumiu o lugar, nem ao se ausentar, nem ao sair", async () => {
    for (const acao of ["ausentarDaSala", "sairDaSala"] as const) {
      const f = sessaoFalsa({ credencial: "0315:t1", status: "lobby" });
      const h = await naSala(f);
      boasVindas(f, "0315:t1");
      guardarRecuperacao("0315:t2-da-outra-aba");
      h.atual[acao]();
      await passar(h);
      expect(lerRecuperacao(), acao).toBe("0315:t2-da-outra-aba");
      await h.desmontar();
    }
  });

  it("sair 4000 SEM abandono pedido (outro aparelho assumiu) não apaga a credencial", async () => {
    const f = sessaoFalsa();
    const h = await naSala(f);
    guardarRecuperacao("0315:t");
    f.ouvintes.sair(...([4000] as never[]));
    await h.deixarPassar();
    expect(lerRecuperacao()).toBe("0315:t");
    await h.desmontar();
  });

  it("o app desmonta a tela: com a partida em curso é ausência; no lobby, libera o lugar", async () => {
    const jogando = sessaoFalsa({ status: "playing" });
    await (await naSala(jogando)).desmontar();
    expect(jogando.chamadas).toEqual(["ausentar"]);
    const lobby = sessaoFalsa({ status: "lobby" });
    await (await naSala(lobby)).desmontar();
    expect(lobby.chamadas).toEqual(["sair"]);
  });
});

describe("voltar para a sala", () => {
  it("INTERNET FORA, servidor reiniciando ou sala trancada: a credencial FICA", async () => {
    for (const e of [new TypeError("Failed to fetch"), erroCom(500, "x"), erroCom(522, 'room "0315" is locked')]) {
      const h = await voltarCom(async () => { throw e; });
      expect(h.atual.conexao).toBe("erro");
      expect(h.atual.erro).not.toBe(AVISO_DE_SALA_ENCERRADA);
      expect(lerRecuperacao(), e.message).toBe("0315:guardada");
      await h.desmontar();
    }
  });

  it("sala encerrada: some, com o motivo, e sem código", async () => {
    const h = await voltarCom(async () => { throw erroCom(522, 'room "0315" has been disposed.'); });
    expect(h.atual.erro).toBe(AVISO_DE_SALA_ENCERRADA);
    expect(h.atual.codigoDaVolta).toBeNull();
    expect(lerRecuperacao()).toBeNull();
    await h.desmontar();
  });

  it("credencial vencida com a sala viva: ela sai, mas a pessoa recebe o CÓDIGO para entrar de novo, sem promessa", async () => {
    const h = await voltarCom(async () => { throw erroCom(524, "reconnection token invalid or expired."); });
    expect(h.atual.codigoDaVolta).toBe("0315");
    expect(h.atual.erro).toBe("Não deu para voltar automaticamente. Se a partida ainda continua, entre com o código 0315.");
    expect(h.atual.erro).not.toMatch(/guardad|garant|seu lugar/i);
    expect(lerRecuperacao()).toBeNull();
    await h.desmontar();
  });

  it("DESISTIR no 'Conectando…' não custa o lugar: a sessão que chega depois só se ausenta, e a credencial nova fica", async () => {
    let chegar: (s: SessaoKing) => void = () => {};
    const f = sessaoFalsa({ credencial: "0315:trocada" });
    const h = await voltarCom(() => new Promise<SessaoKing>((ok) => { chegar = ok; }));
    h.atual.ausentarDaSala();
    await h.deixarPassar();
    expect(lerRecuperacao()).toBe("0315:guardada");
    chegar(f.s);
    await passar(h);
    expect(f.chamadas).toEqual(["ausentar"]);
    expect(lerRecuperacao()).toBe("0315:trocada");
    await h.desmontar();
  });

  it("UMA VOLTA POR VEZ: a segunda espera a primeira acabar de se ausentar e usa a credencial TROCADA", async () => {
    let fechou: (c: string) => void = () => {};
    const primeira = sessaoFalsa({ ausencia: new Promise<string>((ok) => { fechou = ok; }) });
    const segunda = sessaoFalsa({ credencial: "0315:t2" });
    const chegadas: ((s: SessaoKing) => void)[] = [];
    const usadas: string[] = [];
    const h = await voltarCom((p) => {
      if (p.tipo === "voltar") usadas.push(p.recoveryToken);
      return new Promise<SessaoKing>((ok) => { chegadas.push(ok); });
    });
    h.atual.ausentarDaSala(); // desiste no "Conectando…"
    h.atual.voltarParaSala(); // e toca em Voltar de novo
    await passar(h);
    expect(usadas, "a segunda nem saiu").toEqual(["0315:guardada"]);
    chegadas[0](primeira.s);
    await passar(h);
    expect(usadas, "a primeira ainda está fechando").toEqual(["0315:guardada"]);
    fechou("0315:t1");
    await passar(h, 20);
    expect(usadas).toEqual(["0315:guardada", "0315:t1"]);
    chegadas[1](segunda.s);
    await passar(h);
    expect(h.atual.conexao).toBe("conectado");
    await h.desmontar();
  });

  it("um pedido que NUNCA responde solta as travas no teto: voltar continua possível", async () => {
    vi.useFakeTimers();
    const respostas: Promise<SessaoKing>[] = [new Promise<SessaoKing>(() => {}), Promise.resolve(sessaoFalsa({ credencial: "0315:t1" }).s)];
    let pedidos = 0;
    guardarRecuperacao("0315:guardada");
    const h = await montarHook(() => useKingOnline(() => respostas[pedidos++]), null);
    h.atual.voltarParaSala();
    await vi.advanceTimersByTimeAsync(10);
    expect(pedidos).toBe(1);
    h.atual.ausentarDaSala();
    h.atual.voltarParaSala();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(pedidos, "espera a vez").toBe(1);
    await vi.advanceTimersByTimeAsync(TETO_DAS_TRAVAS_MS);
    h.atual.ausentarDaSala();
    h.atual.voltarParaSala();
    await vi.advanceTimersByTimeAsync(100);
    expect(pedidos, "a vez foi solta").toBe(2);
    expect(lerRecuperacao()).toBe("0315:t1");
    await h.desmontar();
  });

  it("a credencial trocada pela volta é guardada ANTES de passar a vez, sem esperar as boas-vindas", async () => {
    const f = sessaoFalsa({ credencial: "0315:t1" });
    const h = await voltarCom(async () => f.s);
    await passar(h);
    expect(h.atual.conexao).toBe("conectado");
    expect(lerRecuperacao()).toBe("0315:t1");
    await h.desmontar();
  });

  it("a volta AUTOMÁTICA de uma aba não sobrescreve a sala em que outra aba entrou", async () => {
    const f = sessaoFalsa();
    const h = await naSala(f);
    boasVindas(f, "0315:t1");
    boasVindas(f, "0315:t2");
    expect(lerRecuperacao(), "a própria credencial gira normalmente").toBe("0315:t2");
    guardarRecuperacao("0777:outra-aba");
    boasVindas(f, "0315:t3");
    expect(lerRecuperacao()).toBe("0777:outra-aba");
    await h.desmontar();
  });

  it("uma volta TARDIA não sobrescreve a credencial de outra sala", async () => {
    let chegar: (s: SessaoKing) => void = () => {};
    const f = sessaoFalsa({ credencial: "0315:trocada" });
    const h = await voltarCom(() => new Promise<SessaoKing>((ok) => { chegar = ok; }));
    h.atual.ausentarDaSala();
    guardarRecuperacao("0777:outra-sala");
    chegar(f.s);
    await passar(h);
    expect(f.chamadas).toEqual(["ausentar"]);
    expect(lerRecuperacao()).toBe("0777:outra-sala");
    await h.desmontar();
  });

  it("desistir de CRIAR uma sala não apaga a volta de outra", async () => {
    guardarRecuperacao("0315:guardada");
    const h = await montarHook(() => useKingOnline(() => new Promise<SessaoKing>(() => {})), null);
    h.atual.criarSala("Ana", "leao");
    await passar(h);
    h.atual.sairDaSala();
    await passar(h);
    expect(lerRecuperacao()).toBe("0315:guardada");
    await h.desmontar();
  });

  it("desistir de CRIAR ou ENTRAR continua liberando o lugar", async () => {
    let chegar: (s: SessaoKing) => void = () => {};
    const f = sessaoFalsa();
    const pedidos: Pedido[] = [];
    const h = await montarHook(() => useKingOnline((p) => { pedidos.push(p); return new Promise<SessaoKing>((ok) => { chegar = ok; }); }), null);
    // o abridor muda a cada render só neste teste: a entrada usa o da chamada
    h.atual.entrarNaSala("0315", "Bia", "panda");
    for (let i = 0; i < 5; i++) await h.deixarPassar();
    h.atual.sairDaSala();
    chegar(f.s);
    for (let i = 0; i < 5; i++) await h.deixarPassar();
    expect(pedidos.map((p) => p.tipo)).toEqual(["entrar"]);
    expect(f.chamadas).toEqual(["sair"]);
    await h.desmontar();
  });

  it("sem credencial, explica em vez de mostrar uma sala vazia", async () => {
    const abrir = vi.fn();
    const h = await montarHook(() => useKingOnline(abrir as unknown as AbridorDeSessao), null);
    h.atual.voltarParaSala();
    await h.deixarPassar();
    expect(h.atual.erro).toBe(AVISO_DE_SALA_ENCERRADA);
    expect(abrir).not.toHaveBeenCalled();
    await h.desmontar();
  });
});

describe("o botão da Home: só com o que retomar", () => {
  it("sem credencial, nem pergunta", async () => {
    const conferir = vi.fn();
    expect(await conferirEAplicar(conferir)).toBe(false);
    expect(conferir).not.toHaveBeenCalled();
  });
  it("válida e incerta ficam; encerrada é apagada; erro é incerto", async () => {
    guardarRecuperacao("0315:t");
    expect(await conferirEAplicar(async () => "valida")).toBe(true);
    expect(await conferirEAplicar(async () => "incerta")).toBe(true);
    expect(await conferirEAplicar(async () => { throw new Error("x"); })).toBe(true);
    expect(lerRecuperacao()).toBe("0315:t");
    expect(await conferirEAplicar(async () => "encerrada")).toBe(false);
    expect(lerRecuperacao()).toBeNull();
  });
  it("gravada pela VERSÃO ANTERIOR (que joga sem a trava): nunca é perguntada", async () => {
    guardarRecuperacao("0315:nova-versao");
    expect(recuperacaoConferivel()).toBe(true);
    // uma aba aberta na versão anterior só conhece a chave principal
    localStorage.setItem(CHAVE_RECUPERACAO, "0315:da-aba-antiga");
    expect(recuperacaoConferivel()).toBe(false);
    const conferir = vi.fn();
    expect(await conferirEAplicar(conferir)).toBe(true);
    expect(conferir).not.toHaveBeenCalled();
    expect(lerRecuperacao()).toBe("0315:da-aba-antiga");
  });
  it("uma credencial NOVA que entrou durante a pergunta não é apagada pela resposta da antiga", async () => {
    guardarRecuperacao("0315:velha");
    expect(await conferirEAplicar(async () => { guardarRecuperacao("0777:nova"); return "encerrada"; })).toBe(true);
    expect(lerRecuperacao()).toBe("0777:nova");
  });
  it("a volta ao TORNEIO usa a referência dele, some no prazo e não mexe na da sala", () => {
    guardarRecuperacao("0315:t");
    expect(torneioParaVoltar(1_000_000)).toBeNull();
    guardarUltimoTorneio("123456", 1_000_000, null);
    expect(torneioParaVoltar(1_000_000)).toEqual({ codigo: "123456", prazo: null, quem: null });
    guardarQuemNoTorneio("999999", { nick: "Outra", avatar: "sapo" }); // de outro torneio: não vale
    guardarQuemNoTorneio("123456", { nick: "Ana", avatar: "leao" });
    guardarUltimoTorneio("123456", 1_000_000, 1_000_000 + 125_000); // renovar não perde quem é
    expect(torneioParaVoltar(1_000_000)).toEqual({ codigo: "123456", prazo: "2:05", quem: { nick: "Ana", avatar: "leao" } });
    expect(torneioParaVoltar(1_000_000 + 125_000)).toBeNull();
    guardarUltimoTorneio("654321", 1_000_000); // outro torneio não herda a identidade
    expect(torneioParaVoltar(1_000_000)!.quem).toBeNull();
    esquecerUltimoTorneio();
    expect(lerRecuperacao()).toBe("0315:t");
  });
  it("as duas voltas ficam EMBAIXO de Jogar com amigos, a da sala primeiro, e o painel não repete nenhuma", () => {
    desfazer(); desfazer = () => {};
    const online = (o: Partial<OnlineDaHome>): OnlineDaHome => ({
      indisponivel: null, podeVoltar: false, onCriar: () => {}, onEntrar: () => {}, onVoltar: () => {}, ...o,
    });
    const home = (o: OnlineDaHome) => parse(renderToStaticMarkup(<Home onStart={() => {}} onOpenAudio={() => {}} online={o} />));
    const com = online({ podeVoltar: true, onVoltarAoTorneio: () => {}, torneioParaVoltar: { codigo: "123456", prazo: "4:59", quem: null } });
    const coluna = (o: OnlineDaHome) => home(o).querySelectorAll(".row .hm-modalidade").at(-1)!.querySelectorAll("button").map((b) => b.text.trim());
    expect(coluna(com)).toEqual(["Jogar com amigos", "↩ Voltar à sala", "↩ Voltar ao torneio · 4:59"]);
    expect(coluna({ ...com, torneioParaVoltar: null })).toEqual(["Jogar com amigos", "↩ Voltar à sala"]);
    expect(coluna({ ...com, podeVoltar: false })).toEqual(["Jogar com amigos", "↩ Voltar ao torneio · 4:59"]);
    expect(coluna({ ...com, indisponivel: "fora do ar" }), "sem servidor, não há para onde voltar").toEqual(["Jogar com amigos"]);
    const aberto = home({ ...com, preparo: { codigo: "" } });
    expect(aberto.querySelector(".hm-online")!.text).not.toMatch(/Voltar/);
    expect(aberto.querySelectorAll(".tn-continuar")).toHaveLength(2);
    expect(home({ ...online({}), preparo: { codigo: "" } }).text).not.toMatch(/Voltar/);
  });
  it("excluir a conta apaga as voltas DELA; trocar de conta não apaga a de ninguém (ver voltasPorConta.test.ts)", () => {
    const f = ler("../auth/servicosDaConta.ts");
    expect(f.match(/apagarSavesDaConta\(dono, \[\.\.\.CHAVES_DOS_JOGOS_SALVOS, \.\.\.CHAVES_DAS_VOLTAS\]\);/g)).toHaveLength(1);
    expect(f).not.toMatch(/esquecerRecuperacao|esquecerUltimoTorneio/);
  });
  it("o painel mostra a orientação da volta antiga só no lugar de avisos, e só quando há uma", () => {
    expect(ler("../ui/Home.tsx")).toContain("if (!painel) setAviso((atual) => atual ?? online.avisoAoAbrir?.() ?? null);");
    expect(ler("../App.tsx")).toContain("avisoAoAbrir: () => orientacaoDaVoltaAntiga(),");
  });
});

describe("o diálogo de saída", () => {
  // aqui só se desenha texto: sem o `document` mínimo dos hooks, o diálogo não procura onde se pendurar
  beforeEach(() => { desfazer(); desfazer = () => {}; });
  const abrir = (anfitriao: boolean) => parse(renderToStaticMarkup(
    <SaidaDaSala anfitriao={anfitriao} onFicar={() => {}} onAusentar={() => {}} onAbandonar={async () => true} />,
  ));
  it("as três opções, na ordem das outras modalidades, para anfitrião e convidado", () => {
    for (const anfitriao of [true, false]) {
      const r = abrir(anfitriao);
      expect(r.querySelectorAll("button").map((b) => b.text))
        .toEqual(["Continuar jogando", "Ausentar-me temporariamente", "Abandonar partida"]);
      expect(r.querySelector("#sala-saida-texto")!.text).toBe(EXPLICACAO_DA_SAIDA_DA_SALA);
    }
  });
  it("CONTRATO: o texto diz os prazos do SERVIDOR, e não os 5 minutos do torneio", () => {
    expect(TEMPOS_PADRAO.salaOrfa).toBe(MINUTOS_DA_SALA_VAZIA * 60_000);
    expect(EXPLICACAO_DA_SAIDA_DA_SALA).toContain("até o fim da partida");
    expect(EXPLICACAO_DA_SAIDA_DA_SALA).not.toMatch(/5 min/);
    const sala = ler("../../../server/src/rooms/KingRoom.ts");
    expect(sala, "em partida, a reserva não tem prazo").toContain('const espera = this.allowReconnection(client, "manual");');
    expect(EXPLICACAO_DO_ABANDONO).toContain("não ganha XP");
    // a regra do XP dita no diálogo é a do servidor: conectado no fim e 60% das próprias cartas
    const assento = (conectado: boolean, jogadasProprias: number) =>
      ({ seat: 0, playerId: "p", bot: false, permanente: true, conectado, jogadasTotais: 100, jogadasProprias });
    expect(participou(assento(true, PORCENTAGEM_PARA_XP))).toBe(true);
    expect(participou(assento(true, PORCENTAGEM_PARA_XP - 1))).toBe(false);
    expect(participou(assento(false, 100))).toBe(false);
    expect(EXPLICACAO_DA_SAIDA_DA_SALA).toContain(`${PORCENTAGEM_PARA_XP}%`);
    expect(ABANDONO_DO_ANFITRIAO).toContain("anfitrião");
  });
  it("o Sair da Mesa e o VOLTAR do aparelho passam pela pergunta; nenhum sai direto", () => {
    const f = ler("../ModoOnline.tsx");
    expect(f).toContain("onHome={pedirSaida}");
    expect(f).toContain("onRestart={pedirSaida}");
    expect(f).toMatch(/useBotaoVoltar\(g\.screen === "mesa" \|\| !!emPartida, aoVoltarDoAparelho\)/);
    expect(f).not.toMatch(/on(Home|Restart)=\{sair\}/);
    // quem leva à Home é a confirmação do servidor; e o VOLTAR não fecha a espera do abandono
    expect(f).toContain("if (g.saiuDeVez) onSair();");
    expect(f).toContain("if (!abandonando) setSaidaAberta((v) => !v);");
  });
});
