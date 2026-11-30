/**
 * SAIR DE UMA SALA COM AMIGOS (30/11/2026): ausentar-se guarda o lugar, abandonar só vale com a confirmação do
 * servidor, e nenhuma falha de rede custa a volta. O hook roda de verdade, com uma sessão falsa.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { parse } from "node-html-parser";
import { montarHook, prepararAmbienteDeHook } from "./rodarHook.js";
import { AVISO_DE_SALA_ENCERRADA, useKingOnline } from "./useKingOnline.js";
import { conferirEAplicar } from "./useSalaParaVoltar.js";
import type { AbridorDeSessao, Pedido, SessaoKing } from "../net/clienteKing.js";
import { guardarRecuperacao, lerRecuperacao } from "../net/recuperacao.js";
import { TEMPOS_PADRAO } from "../../../server/src/match/tempos.js";
import {
  ABANDONO_DO_ANFITRIAO, EXPLICACAO_DA_SAIDA_DA_SALA, EXPLICACAO_DO_ABANDONO, MINUTOS_DA_SALA_VAZIA, SaidaDaSala,
} from "../ui/SaidaDaSala.js";
import { torneioParaVoltar } from "../torneio/online/useTorneioParaVoltar.js";
import { esquecerUltimoTorneio, guardarUltimoTorneio } from "../torneio/online/registro.js";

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
function sessaoFalsa(o: { status?: string; credencial?: string; abandono?: boolean } = {}) {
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
    ausentar: () => { chamadas.push("ausentar"); },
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
    guardarRecuperacao("0315:antiga");
    h.atual.ausentarDaSala();
    await h.deixarPassar();
    expect(f.chamadas).toEqual(["ausentar"]);
    expect(lerRecuperacao()).toBe("0315:mais-nova");
    await h.desmontar();
    expect(f.chamadas, "desmontar depois não sai de vez").toEqual(["ausentar"]);
  });

  it("o fechamento pedido não vira queda na tela: os avisos da sessão antiga são ignorados", async () => {
    const f = sessaoFalsa();
    const h = await naSala(f);
    h.atual.ausentarDaSala();
    f.ouvintes.cair(); f.ouvintes.sair(...([1005] as never[]));
    await h.deixarPassar();
    expect(h.atual.conexao).toBe("ocioso");
    expect(lerRecuperacao()).not.toBeNull();
    await h.desmontar();
  });

  it("ABANDONAR confirmado: a credencial some. Sem confirmação, nada muda", async () => {
    const sim = sessaoFalsa({ abandono: true });
    const a = await naSala(sim);
    guardarRecuperacao("0315:t");
    expect(await a.atual.abandonarSala()).toBe(true);
    expect(lerRecuperacao()).toBeNull();
    expect(sim.chamadas).toEqual(["abandonar"]);
    await a.desmontar();

    const nao = sessaoFalsa({ abandono: false });
    const b = await naSala(nao);
    guardarRecuperacao("0315:t");
    expect(await b.atual.abandonarSala()).toBe(false);
    await b.deixarPassar();
    expect(lerRecuperacao()).toBe("0315:t");
    expect(b.atual.conexao).toBe("conectado");
    // a confirmação que chega depois do prazo ainda vale: o servidor já liberou o assento
    nao.ouvintes.sair(...([4000] as never[]));
    await b.deixarPassar();
    expect(lerRecuperacao()).toBeNull();
    await b.desmontar();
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

  it("sala encerrada ou credencial vencida: some, com o motivo", async () => {
    for (const e of [erroCom(522, 'room "0315" has been disposed.'), erroCom(524, "reconnection token invalid or expired.")]) {
      const h = await voltarCom(async () => { throw e; });
      expect(h.atual.erro).toBe(AVISO_DE_SALA_ENCERRADA);
      expect(lerRecuperacao()).toBeNull();
      await h.desmontar();
    }
  });

  it("DESISTIR no 'Conectando…' não custa o lugar: a sessão que chega depois só se ausenta, e a credencial nova fica", async () => {
    let chegar: (s: SessaoKing) => void = () => {};
    const f = sessaoFalsa({ credencial: "0315:trocada" });
    const h = await voltarCom(() => new Promise<SessaoKing>((ok) => { chegar = ok; }));
    h.atual.ausentarDaSala();
    await h.deixarPassar();
    expect(lerRecuperacao()).toBe("0315:guardada");
    chegar(f.s);
    for (let i = 0; i < 5; i++) await h.deixarPassar();
    expect(f.chamadas).toEqual(["ausentar"]);
    expect(lerRecuperacao()).toBe("0315:trocada");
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
  it("uma credencial NOVA que entrou durante a pergunta não é apagada pela resposta da antiga", async () => {
    guardarRecuperacao("0315:velha");
    expect(await conferirEAplicar(async () => { guardarRecuperacao("0777:nova"); return "encerrada"; })).toBe(true);
    expect(lerRecuperacao()).toBe("0777:nova");
  });
  it("a volta ao TORNEIO usa a referência dele, some no prazo e não mexe na da sala", () => {
    guardarRecuperacao("0315:t");
    expect(torneioParaVoltar(1_000_000)).toBeNull();
    guardarUltimoTorneio("123456", 1_000_000, null);
    expect(torneioParaVoltar(1_000_000)).toEqual({ codigo: "123456", prazo: null });
    guardarUltimoTorneio("123456", 1_000_000, 1_000_000 + 125_000);
    expect(torneioParaVoltar(1_000_000)).toEqual({ codigo: "123456", prazo: "2:05" });
    expect(torneioParaVoltar(1_000_000 + 125_000)).toBeNull();
    esquecerUltimoTorneio();
    expect(lerRecuperacao()).toBe("0315:t");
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
    expect(ABANDONO_DO_ANFITRIAO).toContain("anfitrião");
  });
  it("o Sair da Mesa e o VOLTAR do aparelho passam pela pergunta; nenhum sai direto", () => {
    const f = ler("../ModoOnline.tsx");
    expect(f).toContain("onHome={pedirSaida}");
    expect(f).toContain("onRestart={pedirSaida}");
    expect(f).toMatch(/useBotaoVoltar\(g\.screen === "mesa" \|\| !!emPartida, aoVoltarDoAparelho\)/);
    expect(f).not.toMatch(/on(Home|Restart)=\{sair\}/);
  });
});
