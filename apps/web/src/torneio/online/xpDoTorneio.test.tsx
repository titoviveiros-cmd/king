/**
 * O XP DO TORNEIO NA WEB (29/11/2026) — só o crédito oficial, uma vez, sem número inventado; e NADA
 * (nem consulta) quando o servidor não manda o `torneioId`, que é o estado de hoje (política desligada).
 * O leitor é o REAL, sobre uma porta no formato do Supabase, sem rede. A prova no navegador, com o
 * servidor compilado e PostgreSQL de verdade, está em tests-xp-torneio/.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { parse } from "node-html-parser";
import { criarLeitorDeProgresso, type LinhaDoMeuProgresso, type ProgressoDoJogador } from "../../auth/progresso.js";
import {
  ehDeTorneio, partidasPendentes, resultadoDaPartida, resultadoDoTorneio, subiuDeNivel, torneiosPendentes, XP_MAXIMO_DO_TORNEIO,
} from "../../game/celebracaoDoXp.js";
import { nivelAntesDoGanho, xpParaNivel } from "../../game/curvaDeNivel.js";
import { buscarXpDaPartida, creditoResolvido, leitorComoDePartida, type XpDaPartida } from "../../game/xpDaPartida.js";
import { XpConquistado } from "../../ui/CelebracaoDoXp.js";

class Memoria {
  m = new Map<string, string>();
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, v); }
  removeItem(k: string) { this.m.delete(k); }
}
beforeEach(() => { (globalThis as { localStorage?: unknown }).localStorage = new Memoria(); });
afterEach(() => { delete (globalThis as { localStorage?: unknown }).localStorage; });

const TORNEIO = "55555555-5555-4555-8555-555555555555";
const CONTA = "11111111-1111-4111-8111-111111111111";
/** O progresso como o banco o mandaria para este saldo. */
function doBanco(xpTotal: number): ProgressoDoJogador {
  let nivel = 1;
  while (xpParaNivel(nivel + 1) <= xpTotal) nivel += 1;
  return { xpTotal, nivel, xpNoNivel: xpTotal - xpParaNivel(nivel), xpDoNivel: xpParaNivel(nivel + 1) - xpParaNivel(nivel), playerId: CONTA };
}
const xp = (xpDelta: number, progresso: ProgressoDoJogador | null, ultimoLancamento: boolean | null = true): XpDaPartida =>
  ({ credito: { xpDelta, posicao: 1 }, progresso, ultimoLancamento });

describe("o resultado do torneio vem do crédito oficial", () => {
  it("sem subida: ponto de partida exato; um nível e VÁRIOS níveis: o nível anterior é o do saldo de antes", () => {
    expect(resultadoDoTorneio(xp(140, doBanco(400)), TORNEIO)).toMatchObject({ xpGanho: 140, nivelAntes: 3, nivelDepois: 3, atribuicao: "partida", xpNoNivelAntes: 10 });
    expect(resultadoDoTorneio(xp(140, doBanco(500)), TORNEIO)).toMatchObject({ nivelAntes: 3, nivelDepois: 4, xpNoNivelAntes: null });
    const tres = resultadoDoTorneio(xp(480, doBanco(480)), TORNEIO.toUpperCase())!; // conta nova: 0 → 480
    expect(tres).toMatchObject({ referencia: `torneio:${TORNEIO}`, nivelAntes: 1, nivelDepois: 4, atribuicao: "partida" });
    expect([subiuDeNivel(tres), ehDeTorneio(tres)]).toEqual([true, true]);
    expect(ehDeTorneio(resultadoDaPartida(xp(100, doBanco(370)), TORNEIO)!)).toBe(false);
  });

  it("ZERO (abandono, sem participação), acima do teto, sem conta, sem progresso ou sem id: NADA a celebrar", () => {
    const p = doBanco(480);
    for (const r of [
      resultadoDoTorneio(xp(0, p), TORNEIO), resultadoDoTorneio(xp(XP_MAXIMO_DO_TORNEIO + 1, doBanco(5_000)), TORNEIO),
      resultadoDoTorneio(xp(140, { ...p, playerId: undefined }), TORNEIO), resultadoDoTorneio(xp(140, null), TORNEIO),
      resultadoDoTorneio(xp(140, p), undefined), resultadoDoTorneio(null, TORNEIO),
    ]) expect(r).toBeNull();
  });

  it("outro crédito depois, ou ordem desconhecida: o ganho é exato, mas nenhum salto é atribuído ao torneio", () => {
    for (const ultimo of [false, null]) {
      const r = resultadoDoTorneio(xp(480, doBanco(630), ultimo), TORNEIO)!;
      expect(r).toMatchObject({ xpGanho: 480, atribuicao: "conta", xpNoNivelAntes: null });
      expect(subiuDeNivel(r)).toBe(false);
    }
  });

  it("CURVA DIFERENTE no banco: a tela percebe e não inventa o nível anterior", () => {
    const p = doBanco(480);
    expect(nivelAntesDoGanho(p, 480)).toBe(1);
    for (const outro of [{ ...p, xpDoNivel: p.xpDoNivel + 1 }, { ...p, xpNoNivel: p.xpNoNivel - 1 }, { ...p, nivel: p.nivel + 1 }, { ...p, xpTotal: p.xpTotal + 1 }]) {
      expect(nivelAntesDoGanho(outro, 100)).toBeNull();
    }
    expect(nivelAntesDoGanho(p, 481)).toBeNull(); // ganho maior que o saldo
    expect(nivelAntesDoGanho(p, 0)).toBeNull();
    expect(nivelAntesDoGanho({ ...p, xpTotal: 480.5 }, 100)).toBeNull();
    expect(resultadoDoTorneio(xp(140, { ...p, xpDoNivel: p.xpDoNivel + 1 }), TORNEIO)).toMatchObject({ atribuicao: "conta", xpGanho: 140 });
  });

  it("o nível anterior bate com a conta direta em todo saldo de 0 a 6.000 e todo ganho possível do torneio", () => {
    for (let antes = 0; antes <= 6_000; antes += 7) {
      for (const ganho of [27, 110, 140, 162, 224, 330, 375, 420, 480]) {
        expect(nivelAntesDoGanho(doBanco(antes + ganho), ganho)).toBe(doBanco(antes).nivel);
      }
    }
  });
});

describe("a leitura: o leitor real, o crédito do torneio e a ordem oficial", () => {
  const consultas: string[] = [];
  const leitorCom = (linha: { xp_delta: number; posicao: number; id?: number } | null, depois: { id: number }[] = [], temSessao = true, erro: unknown = null) => {
    consultas.length = 0;
    const p = doBanco(480);
    return criarLeitorDeProgresso(async () => ({
      meuProgresso: async () => ({ data: { xp_total: p.xpTotal, nivel: p.nivel, xp_no_nivel: p.xpNoNivel, xp_do_nivel: p.xpDoNivel, player_id: CONTA } as LinhaDoMeuProgresso, error: null }),
      creditoDaPartida: async () => { consultas.push("partida"); return { data: null, error: null }; },
      creditoDoTorneio: async (id) => { consultas.push(`torneio:${id}`); return { data: linha, error: erro }; },
      lancamentosDepois: async () => ({ data: depois, error: null }),
    }), () => temSessao);
  };
  const buscar = (leitor: ReturnType<typeof leitorCom>, id = TORNEIO) =>
    buscarXpDaPartida(leitorComoDePartida(leitor), id, { cancelado: () => false, esperas: [0] });

  it("crédito confirmado e último lançamento → celebra com o salto de níveis; nunca consulta o crédito de partida", async () => {
    const r = await buscar(leitorCom({ xp_delta: 480, posicao: 1, id: 9 }));
    expect(r).toMatchObject({ credito: { xpDelta: 480, lancamento: 9 }, ultimoLancamento: true });
    expect(resultadoDoTorneio(r, TORNEIO)).toMatchObject({ nivelAntes: 1, nivelDepois: 4 });
    expect(consultas).toEqual([`torneio:${TORNEIO}`]);
  });

  it("outro lançamento depois → sem salto atribuído", async () => {
    expect(resultadoDoTorneio(await buscar(leitorCom({ xp_delta: 480, posicao: 1, id: 9 }, [{ id: 10 }])), TORNEIO)).toMatchObject({ atribuicao: "conta" });
  });

  it("sem crédito ainda, erro (banco sem a migração), sem sessão ou id estranho → nada; lixo nem vira consulta", async () => {
    expect(await buscar(leitorCom(null))).toBeNull();
    expect(await buscar(leitorCom({ xp_delta: 480, posicao: 1, id: 9 }, [], true, { code: "42703" }))).toBeNull();
    expect(await buscar(leitorCom({ xp_delta: -1, posicao: 1 }))).toBeNull();
    expect(await buscar(leitorCom({ xp_delta: 480, posicao: 1, id: 9 }, [], false))).toBeNull();
    expect(consultas).toEqual([]);
    expect(await buscar(leitorCom({ xp_delta: 480, posicao: 1, id: 9 }), "nao-e-uuid")).toBeNull();
    expect(consultas).toEqual([]);
  });

  it("crédito lido com o progresso falhando NÃO encerra a espera; com progresso, ou zero, encerra", () => {
    expect(creditoResolvido(null)).toBe(false);
    expect(creditoResolvido(xp(480, null))).toBe(false);
    expect(creditoResolvido(xp(480, doBanco(480)))).toBe(true);
    expect(creditoResolvido(xp(0, null))).toBe(true);
  });

  it("porta antiga (sem o crédito de torneio): nada", async () => {
    const leitor = criarLeitorDeProgresso(async () => ({ meuProgresso: async () => ({ data: null, error: null }), creditoDaPartida: async () => ({ data: null, error: null }) }));
    expect(await leitor.creditoDoTorneio(TORNEIO)).toBeNull();
  });
});

describe("pendências de torneio: fila própria, sem misturar com as partidas", () => {
  it("lembra, não duplica, vence em 7 dias e esquece; a fila das partidas não muda", () => {
    const T0 = Date.UTC(2026, 10, 29, 12);
    torneiosPendentes.lembrar(TORNEIO.toUpperCase(), T0);
    torneiosPendentes.lembrar(TORNEIO, T0 + 1);
    torneiosPendentes.lembrar("lixo", T0);
    expect(torneiosPendentes.listar(T0 + 2)).toEqual([TORNEIO]);
    expect(partidasPendentes.listar(T0 + 2)).toEqual([]);
    expect(torneiosPendentes.listar(T0 + 8 * 24 * 3_600_000)).toEqual([]);
    torneiosPendentes.esquecer(TORNEIO, T0 + 2);
    expect(torneiosPendentes.listar(T0 + 2)).toEqual([]);
  });

  it("esquecer o que não está na fila não escreve nada (a política desligada é provada no E2E)", () => {
    torneiosPendentes.esquecer(TORNEIO);
    expect((localStorage as unknown as Memoria).m.size).toBe(0);
  });
});

describe("a tela: o bloco homologado; já celebrado, fica parado", () => {
  it("parado: o mesmo conteúdo, com o número final na hora e a classe que tira o movimento", () => {
    const r = resultadoDoTorneio(xp(480, doBanco(480)), TORNEIO)!;
    const h = parse(renderToStaticMarkup(<XpConquistado r={r} parado onVerSubida={() => {}} />));
    expect(h.querySelector(".xpc")!.classList.contains("xpc-parado")).toBe(true);
    expect(h.querySelector(".xpc-ganho")!.text).toBe("+480 XP");
    expect(h.querySelector(".xpc-selo")!.text).toBe("Nível 1 → Nível 4");
    const vivo = parse(renderToStaticMarkup(<XpConquistado r={r} />));
    expect(vivo.querySelector(".xpc")!.classList.contains("xpc-parado")).toBe(false);
    expect(vivo.querySelector(".xpc")!.getAttribute("aria-label")).toBe(h.querySelector(".xpc")!.getAttribute("aria-label"));
  });
});
