/**
 * CRÉDITOS QUASE SIMULTÂNEOS (correção de 28/11/2026). A subida de nível só é atribuída a uma partida
 * quando o banco confirma — DEPOIS da releitura do progresso — que não há lançamento posterior desta
 * conta (ordem oficial = `xp_eventos.id`, sequencial). Exercitado com o LEITOR REAL sobre uma porta no
 * formato do Supabase, sem rede.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { parse } from "node-html-parser";
import { criarLeitorDeProgresso } from "../auth/progresso.js";
import { reservarCelebracao, resultadoDaPartida, subiuDeNivel } from "./celebracaoDoXp.js";
import { buscarXpDaPartida } from "./xpDaPartida.js";
import { XpConquistado } from "../ui/CelebracaoDoXp.js";

class Memoria {
  m = new Map<string, string>();
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, v); }
  removeItem(k: string) { this.m.delete(k); }
}
beforeEach(() => { (globalThis as { localStorage?: unknown }).localStorage = new Memoria(); });
afterEach(() => { delete (globalThis as { localStorage?: unknown }).localStorage; });

const CONTA = "11111111-1111-4111-8111-111111111111";
const A = "33333333-3333-4333-8333-333333333333";
const B = "55555555-5555-4555-8555-555555555555";
const uma = { cancelado: () => false, esperas: [0] as const };

/** Um banco de mentira com a ORDEM oficial: lançamentos (id sequencial) e o progresso que soma todos. */
function banco(lancamentos: { partida: string; id: number; xp: number }[], progresso: Record<string, unknown>, falhaNaOrdem = false) {
  return criarLeitorDeProgresso(async () => ({
    meuProgresso: async () => ({ data: progresso, error: null }),
    creditoDaPartida: async (pid: string) => {
      const l = lancamentos.find((x) => x.partida === pid);
      return { data: l ? { xp_delta: l.xp, posicao: 1, id: l.id } : null, error: null };
    },
    lancamentosDepois: async (id: number) => falhaNaOrdem
      ? { data: null, error: { message: "rede" } }
      : { data: lancamentos.filter((x) => x.id > id).slice(0, 1).map((x) => ({ id: x.id })), error: null },
  }) as never);
}

// A conta estava no nível 3 com 190/200. A partida A (+20) a leva ao nível 4; logo depois a partida B
// (+30) é creditada. O progresso relido já soma as duas: nível 4, 40/250.
const DEPOIS_DAS_DUAS = { xp_total: 450, nivel: 4, xp_no_nivel: 40, xp_do_nivel: 250, player_id: CONTA };
const DUAS = [{ partida: A, id: 100, xp: 20 }, { partida: B, id: 101, xp: 30 }];

describe("créditos quase simultâneos", () => {
  it("a partida A, com B confirmada DEPOIS: ganho exato, SEM 'A → B' e sem ponto de partida atribuído", async () => {
    const r = await buscarXpDaPartida(banco(DUAS, DEPOIS_DAS_DUAS), A, uma);
    expect(r?.ultimoLancamento).toBe(false);
    const res = resultadoDaPartida(r, A)!;
    expect(res).toMatchObject({ xpGanho: 20, nivelAntes: 4, nivelDepois: 4, xpNoNivelAntes: null, atribuicao: "conta" });
    expect(subiuDeNivel(res)).toBe(false);
    expect(parse(renderToStaticMarkup(<XpConquistado r={res} />)).querySelector(".xpc-selo")!.text).toBe("Nível 4 agora");
  });

  it("a partida B, a ÚLTIMA: atribuição exata (e ela não subiu de nível: 30 ≤ 40)", async () => {
    const r = await buscarXpDaPartida(banco(DUAS, DEPOIS_DAS_DUAS), B, uma);
    expect(r?.ultimoLancamento).toBe(true);
    expect(resultadoDaPartida(r, B)).toMatchObject({ xpGanho: 30, nivelAntes: 4, nivelDepois: 4, xpNoNivelAntes: 10, atribuicao: "partida" });
  });

  it("ORDEM DE CHEGADA INVERTIDA (B lida antes de A): vale a ordem oficial do banco, não a da tela", async () => {
    const leitor = banco(DUAS, DEPOIS_DAS_DUAS);
    const b = resultadoDaPartida(await buscarXpDaPartida(leitor, B, uma), B)!;
    const a = resultadoDaPartida(await buscarXpDaPartida(leitor, A, uma), A)!;
    expect([b.atribuicao, a.atribuicao]).toEqual(["partida", "conta"]);
  });

  it("uma partida só, e ela subiu: atribuição exata, 'Nível 3 → 4'", async () => {
    const r = await buscarXpDaPartida(banco([{ partida: A, id: 100, xp: 20 }], { ...DEPOIS_DAS_DUAS, xp_total: 420, xp_no_nivel: 10 }), A, uma);
    expect(resultadoDaPartida(r, A)).toMatchObject({ nivelAntes: 3, nivelDepois: 4, atribuicao: "partida" });
  });

  it("NÃO SE SABE (a conferência falhou): nunca atribui subida", async () => {
    const r = await buscarXpDaPartida(banco([{ partida: A, id: 100, xp: 20 }], { ...DEPOIS_DAS_DUAS, xp_total: 420, xp_no_nivel: 10 }, true), A, uma);
    expect(r?.ultimoLancamento ?? null).toBeNull();
    expect(resultadoDaPartida(r, A)).toMatchObject({ atribuicao: "conta", nivelAntes: 4, nivelDepois: 4 });
  });

  it("idempotência: o mesmo lançamento relido dá o MESMO resultado, e só UMA reserva vale", async () => {
    const leitor = banco(DUAS, DEPOIS_DAS_DUAS);
    const r1 = resultadoDaPartida(await buscarXpDaPartida(leitor, B, uma), B)!;
    const r2 = resultadoDaPartida(await buscarXpDaPartida(leitor, B, uma), B)!;
    expect(r2).toEqual(r1);
    expect(reservarCelebracao(r1.conta, r1.referencia)).toBe(true);
    expect(reservarCelebracao(r2.conta, r2.referencia)).toBe(false);
  });

  it("outra conta: a reserva de uma não bloqueia a outra (e o banco só mostra os lançamentos de cada uma, RLS)", () => {
    expect(reservarCelebracao(CONTA, `partida:${A}`)).toBe(true);
    expect(reservarCelebracao("22222222-2222-4222-8222-222222222222", `partida:${A}`)).toBe(true);
  });
});
