/**
 * O TEMPO DO TORNEIO ONLINE NA TELA (decisões do dono, 27/11/2026):
 *   • o PRAZO DE VOLTA mostrado é o que o SERVIDOR disse — gravado no instante da resposta, nunca
 *     renovado por recarga ou batimento; sem palavra do servidor, nenhuma contagem;
 *   • o INTERVALO entre fases: contagem, "Estou pronto", quem está pronto; quem não é esperado não vê botão;
 *   • a SAÍDA tem 3 opções e o abandono pede uma segunda confirmação; nada de pausa coletiva.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { parse } from "node-html-parser";
import {
  gravarPrazoDoServidor, guardarUltimoTorneio, lerUltimoTorneio, prazoGuardado, registroValido, relogioDoPrazo,
  renovarUltimoTorneio,
} from "./sessao.js";
import { lerEstadoDoTorneio, type EstadoDoTorneio } from "./estado.js";
import { AvisoDoPrazo, PainelDoIntervalo } from "./ModoTorneioOnline.js";
import {
  EXPLICACAO_DE_ABANDONO, EXPLICACAO_DE_SAIDA_ONLINE, SaidaDoTorneioOnline,
} from "./SaidaDoTorneioOnline.js";

const T0 = Date.UTC(2026, 10, 27, 23, 0, 0);
const SEG = 1_000;
const MIN = 60_000;

class Memoria {
  m = new Map<string, string>();
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, v); }
  removeItem(k: string) { this.m.delete(k); }
}
beforeEach(() => { (globalThis as { localStorage?: unknown }).localStorage = new Memoria(); });
afterEach(() => { delete (globalThis as { localStorage?: unknown }).localStorage; });

describe("o prazo de volta é o do SERVIDOR", () => {
  it("gravado no instante da resposta; o botão some quando ele passa, mesmo com o 'visto em' recente", () => {
    guardarUltimoTorneio("123456", T0);
    gravarPrazoDoServidor("123456", 4 * MIN + 30 * SEG, T0);
    expect(prazoGuardado()).toEqual({ codigo: "123456", prazoAte: T0 + 4 * MIN + 30 * SEG });
    expect(lerUltimoTorneio(T0 + 4 * MIN)).toBe("123456");
    renovarUltimoTorneio("123456", T0 + 4 * MIN); // batimento com a conexão viva: NÃO renova o prazo
    expect(prazoGuardado()!.prazoAte).toBe(T0 + 4 * MIN + 30 * SEG);
    expect(lerUltimoTorneio(T0 + 4 * MIN + 30 * SEG)).toBeNull();
  });

  it("só o servidor muda o prazo: 'nada correndo' (null) apaga a contagem; prazo de outro torneio é ignorado", () => {
    guardarUltimoTorneio("123456", T0);
    gravarPrazoDoServidor("123456", 60 * SEG, T0);
    gravarPrazoDoServidor("999999", 5 * SEG, T0); // outro torneio: não mexe
    expect(prazoGuardado()!.prazoAte).toBe(T0 + 60 * SEG);
    gravarPrazoDoServidor("123456", null, T0 + 10 * SEG);
    expect(prazoGuardado()).toBeNull();
    expect(registroValido({ codigo: "123456", vistoEm: T0, prazoAte: null }, T0 + 4 * MIN)).toBe(true);
  });

  it("sem palavra do servidor, nenhuma contagem na tela", () => {
    expect(renderToStaticMarkup(<AvisoDoPrazo prazo={null} />)).toBe("");
  });

  it("com prazo correndo: a frase certa para ausência e para inatividade; zerado, não promete nada", () => {
    const agora = performance.now();
    const aus = renderToStaticMarkup(<AvisoDoPrazo prazo={{ ate: agora + 4 * MIN + 10 * SEG, motivo: "ausencia" }} />);
    expect(aus).toMatch(/Prazo para voltar: 4:(09|10)/);
    const ina = renderToStaticMarkup(<AvisoDoPrazo prazo={{ ate: agora + 90 * SEG, motivo: "inatividade" }} />);
    expect(ina).toMatch(/O servidor está jogando por você\. Jogue em até 1:(29|30)/);
    const fim = renderToStaticMarkup(<AvisoDoPrazo prazo={{ ate: agora - 1, motivo: "ausencia" }} />);
    expect(fim).toContain("Aguardando a confirmação do servidor");
  });

  it("o relógio m:ss nunca fica negativo", () => {
    expect(relogioDoPrazo(0)).toBe("0:00");
    expect(relogioDoPrazo(-5_000)).toBe("0:00");
    expect(relogioDoPrazo(61_001)).toBe("1:02");
  });
});

const lista = <T,>(xs: T[]) => ({ toArray: () => xs });
const P = (id: number, humano: boolean) => ({
  id, nome: humano ? `Humano ${id}` : `Bot ${id}`, avatar: "leao", humano, conectado: true, confirmado: true, anfitriao: id === 0, eliminado: false,
});
function noIntervalo(extra: Record<string, unknown> = {}): EstadoDoTorneio {
  return lerEstadoDoTorneio({
    codigo: "123456", formato: "mini16", status: "andamento", fase: 1, totalFases: 3, capacidade: 16, campeao: -1, motivo: "",
    participantes: lista(Array.from({ length: 16 }, (_, i) => P(i, i < 3))),
    mesas: lista([]), intervalo: 1, aguardados: lista([0, 1]), prontos: lista([1]),
    ...extra,
  })!;
}

describe("o intervalo entre fases", () => {
  it("lê o estado do servidor; servidor antigo (sem o campo) = sem intervalo", () => {
    const e = noIntervalo();
    expect(e).toMatchObject({ intervalo: 1, aguardados: [0, 1], prontos: [1] });
    expect(noIntervalo({ intervalo: undefined }).intervalo).toBeNull();
    expect(noIntervalo({ intervalo: -1 }).intervalo).toBeNull();
    expect(noIntervalo({ status: "encerrado" }).intervalo).toBeNull();
  });

  it("contagem do servidor, quem está pronto, e o 'Estou pronto' só para quem é esperado", () => {
    const e = noIntervalo();
    const h = parse(renderToStaticMarkup(
      <PainelDoIntervalo e={e} eu={0} intervalo={{ fase: 1, ate: performance.now() + 42 * SEG }} onPronto={() => {}} />,
    ));
    expect(h.querySelector(".tno-intervalo-titulo")!.text).toMatch(/Semifinal começa em 0:4[12]/);
    const itens = h.querySelectorAll(".tno-pronto").map((li) => li.text);
    expect(itens).toEqual([expect.stringMatching(/Humano 0 \(você\).*aguardando/), expect.stringMatching(/Humano 1.*✓ pronto/)]);
    expect(h.querySelector(".tno-intervalo button")!.text).toBe("Estou pronto");
    // já pronto: o botão vira confirmação, desabilitado
    const p = parse(renderToStaticMarkup(<PainelDoIntervalo e={e} eu={1} intervalo={null} onPronto={() => {}} />));
    expect(p.querySelector(".tno-intervalo button")!.text).toBe("✓ Você está pronto");
    expect(p.querySelector(".tno-intervalo button")!.hasAttribute("disabled")).toBe(true);
    expect(p.querySelector(".tno-intervalo-titulo")!.text).toContain("em até 1 minuto"); // sem palavra do servidor: sem contagem
    // eliminado (não esperado): vê o intervalo, não tem botão
    const x = parse(renderToStaticMarkup(<PainelDoIntervalo e={e} eu={2} intervalo={null} onPronto={() => {}} />));
    expect(x.querySelector(".tno-intervalo button")).toBeNull();
  });
});

describe("a saída do torneio online: 3 opções, sem pausa coletiva", () => {
  it("continuar (focado), ausentar-me (5 min, servidor) e abandonar — e nada de 'pausar'", () => {
    const h = parse(renderToStaticMarkup(<SaidaDoTorneioOnline onFicar={() => {}} onAusentar={() => {}} onAbandonar={() => {}} />));
    expect(h.querySelectorAll("button").map((b) => b.text)).toEqual([
      "Continuar jogando", "Ausentar-me (volto em até 5 min)", "Abandonar o torneio",
    ]);
    expect(h.text).toContain(EXPLICACAO_DE_SAIDA_ONLINE);
    expect(h.text).not.toMatch(/pausa/i);
    expect(EXPLICACAO_DE_SAIDA_ONLINE).toMatch(/5 minutos — o servidor conta o tempo/);
    expect(EXPLICACAO_DE_ABANDONO).toMatch(/não poderá voltar/);
    expect(EXPLICACAO_DE_ABANDONO).toMatch(/jogadas do bot não contam como suas/);
  });
});
