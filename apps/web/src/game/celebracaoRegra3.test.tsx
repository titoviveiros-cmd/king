// A CELEBRAÇÃO DA REGRA 3 NO PLACAR FINAL ONLINE: só com crédito CONFIRMADO, uma vez por partida e por conta,
// e sem repetir depois de recarga (nova montagem). Armazenamento falso; nenhum banco.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIG_XP_ATIVA, calcularXp } from "@king/engine";
import { lerComposicaoV3, type ProgressoDoJogador } from "../auth/progresso.js";
import { jaCelebrado } from "./celebracaoDoXp.js";
import { progressoPelaCurva } from "./curvaDeNivel.js";
import { montarHook, prepararAmbienteDeHook, type HookMontado } from "./rodarHook.js";
import { recompensaDaConta } from "./recompensaDoXp.js";
import { useCelebracaoDoXp } from "./useCelebracaoDoXp.js";
import type { XpDaPartida } from "./xpDaPartida.js";

const PARTIDA = "33333333-3333-4333-8333-333333333333";
const CONTA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
class Memoria {
  m = new Map<string, string>();
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, v); }
  removeItem(k: string) { this.m.delete(k); }
}

function xpDa(modalidade: "tradicional_online" | "torneio_online_16" = "tradicional_online", total0 = 0): XpDaPartida {
  const c = calcularXp({ modalidade, maosConcluidas: 10, posicao: 1, pontos: 650, fase: "inicial" }, CONFIG_XP_ATIVA);
  const v3 = lerComposicaoV3({ modalidade, fase: "inicial", posicao: 1, pontos: 650, base: c.base, bonus_classificacao: c.bonusClassificacao, bonus_desempenho: c.bonusDesempenho, bonus_fase: c.bonusFase, reducao_diaria: 0, total: c.total }, c.total)!;
  const progresso: ProgressoDoJogador = { ...progressoPelaCurva(total0 + c.total), playerId: CONTA };
  return { credito: { xpDelta: c.total, posicao: 1, lancamento: 5, composicaoV3: v3 }, progresso, ultimoLancamento: true };
}

describe("useCelebracaoDoXp com crédito da regra 3", () => {
  let desfazer: () => void;
  const montados: HookMontado<unknown, never>[] = [];
  beforeEach(() => { desfazer = prepararAmbienteDeHook(); vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }); (globalThis as { localStorage?: unknown }).localStorage = new Memoria(); });
  afterEach(async () => {
    for (const h of montados.splice(0)) await h.desmontar().catch(() => undefined);
    vi.useRealTimers(); delete (globalThis as { localStorage?: unknown }).localStorage; desfazer();
  });
  type P = { xp: XpDaPartida | null; fase: "confirmado" | "buscando" | "nao-confirmado" };
  const montar = async (p: P) => { const h = await montarHook((x: P) => useCelebracaoDoXp(x.xp, PARTIDA, x.fase), p); montados.push(h as unknown as HookMontado<unknown, never>); return h; };
  const passar = async () => { const { act } = await import("react"); await act(async () => { await vi.advanceTimersByTimeAsync(0); for (let i = 0; i < 30; i++) await Promise.resolve(); }); };

  it("crédito acima de 150 (regra 3 paga mais que a regra 2) celebra, com o nível certo; a recompensa sai do MESMO resultado", async () => {
    const xp = xpDa("tradicional_online");
    expect(xp.credito.xpDelta).toBeGreaterThan(150);
    const h = await montar({ xp, fase: "confirmado" }); await passar();
    expect(h.atual.resultado?.xpGanho).toBe(xp.credito.xpDelta);
    expect(h.atual.animar).toBe(true);
    expect(jaCelebrado(CONTA, `partida:${PARTIDA}`)).toBe(true);
    expect(recompensaDaConta(xp, h.atual.resultado!.referencia)?.composicao.total).toBe(xp.credito.xpDelta);
  });

  it("NÃO REPETE: a segunda montagem (recarga, reconexão, outra aba) mostra o resultado parado, sem celebrar", async () => {
    const xp = xpDa();
    const a = await montar({ xp, fase: "confirmado" }); await passar();
    expect(a.atual.animar).toBe(true);
    const b = await montar({ xp, fase: "confirmado" }); await passar();
    expect(b.atual.resultado).not.toBeNull();
    expect(b.atual.animar).toBe(false);
    expect(b.atual.subidaAberta).toBe(false);
  });

  it("SÓ CELEBRA CREDITADO: sem crédito (buscando / não confirmado) não há resultado, nem reserva gasta", async () => {
    for (const fase of ["buscando", "nao-confirmado"] as const) {
      const h = await montar({ xp: null, fase }); await passar();
      expect(h.atual.resultado).toBeNull();
      expect(h.atual.animar).toBe(false);
    }
    expect(jaCelebrado(CONTA, `partida:${PARTIDA}`)).toBe(false);
  });

  it("crédito com composição ILEGÍVEL não vira celebração da regra 3 (cai no fluxo antigo, que recusa >150)", async () => {
    const xp = xpDa();
    const sem = { ...xp, credito: { ...xp.credito, composicaoV3: undefined } };
    const h = await montar({ xp: sem, fase: "confirmado" }); await passar();
    expect(h.atual.resultado).toBeNull(); // 150+ não passa no leitor da regra 2: nada é celebrado sem composição
  });
});
