/**
 * A CELEBRAÇÃO DO XP (28/11/2026) — só com o crédito OFICIAL, uma vez por lançamento, sem ganho
 * fictício. O caminho oficial da v2 é exercitado com o LEITOR REAL (`criarLeitorDeProgresso`) sobre uma
 * porta no formato do Supabase (xp_eventos + meu_progresso), sem rede.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { parse } from "node-html-parser";
import { criarLeitorDeProgresso, type ProgressoDoJogador } from "../auth/progresso.js";
import { DESBLOQUEAVEIS, paraCelebrar, marcarCelebrados } from "../auth/cosmeticos.js";
import {
  desbloqueiosDaSubida, esquecerPendente, jaCelebrado, lembrarPendente, pendentes, reservarCelebracao,
  resultadoDaPartida, resultadoDoTorneio, subiuDeNivel, XP_MAXIMO_DA_PARTIDA, type ResultadoDoXp,
} from "./celebracaoDoXp.js";
import { buscarXpDaPartida, type XpDaPartida } from "./xpDaPartida.js";
import { SubidaDeNivel, XpConquistado, fraseDoXp } from "../ui/CelebracaoDoXp.js";

class Memoria {
  m = new Map<string, string>();
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, v); }
  removeItem(k: string) { this.m.delete(k); }
}
beforeEach(() => { (globalThis as { localStorage?: unknown }).localStorage = new Memoria(); });
afterEach(() => { delete (globalThis as { localStorage?: unknown }).localStorage; });

const PARTIDA = "33333333-3333-4333-8333-333333333333";
const CONTA_A = "11111111-1111-4111-8111-111111111111";
const CONTA_B = "22222222-2222-4222-8222-222222222222";
const prog = (o: Partial<ProgressoDoJogador> = {}): ProgressoDoJogador =>
  ({ xpTotal: 370, nivel: 3, xpNoNivel: 120, xpDoNivel: 200, playerId: CONTA_A, ...o });
const xp = (delta: number, p: ProgressoDoJogador | null = prog(), posicao = 1, ultimoLancamento: boolean | null = true): XpDaPartida =>
  ({ credito: { xpDelta: delta, posicao }, progresso: p, ultimoLancamento });

describe("o resultado vem do crédito oficial (v2), nunca da diferença do saldo", () => {
  it("sem subida: o ganho cabe no nível atual — ponto de partida exato", () => {
    expect(resultadoDaPartida(xp(100), PARTIDA)).toEqual({
      referencia: `partida:${PARTIDA}`, conta: CONTA_A, xpGanho: 100, nivelAntes: 3, nivelDepois: 3,
      xpNoNivelAntes: 20, xpNoNivel: 120, xpDoNivel: 200, xpTotal: 370, atribuicao: "partida",
    });
  });
  it("com subida: o ganho passou do acumulado no nível — UMA subida (v2 credita ≤150, nível custa ≥100)", () => {
    const r = resultadoDaPartida(xp(150, prog({ nivel: 4, xpNoNivel: 30, xpDoNivel: 250 })), PARTIDA)!;
    expect(r).toMatchObject({ nivelAntes: 3, nivelDepois: 4, xpNoNivelAntes: null });
    expect(subiuDeNivel(r)).toBe(true);
  });
  it("XP ZERO, crédito acima do teto, sem progresso, sem conta ou incoerente: NADA a celebrar", () => {
    expect(resultadoDaPartida(xp(0), PARTIDA)).toBeNull();
    expect(resultadoDaPartida(xp(XP_MAXIMO_DA_PARTIDA + 1), PARTIDA)).toBeNull();
    expect(resultadoDaPartida(xp(50, null), PARTIDA)).toBeNull();
    expect(resultadoDaPartida(xp(50, prog({ playerId: undefined })), PARTIDA)).toBeNull();
    expect(resultadoDaPartida(xp(50, prog({ nivel: 1, xpNoNivel: 10, xpDoNivel: 100 })), PARTIDA)).toBeNull(); // subida a partir do 1? impossível
    expect(resultadoDaPartida(xp(50, prog({ xpNoNivel: 300 })), PARTIDA)).toBeNull();
    expect(resultadoDaPartida(null, PARTIDA)).toBeNull();
    expect(resultadoDaPartida(xp(50), undefined)).toBeNull();
  });
  it("CAMINHO OFICIAL: leitor real sobre xp_eventos + meu_progresso → o mesmo resultado", async () => {
    const leitor = criarLeitorDeProgresso(async () => ({
      meuProgresso: async () => ({ data: { xp_total: 370, nivel: 3, xp_no_nivel: 120, xp_do_nivel: 200, player_id: CONTA_A }, error: null }),
      creditoDaPartida: async (id: string) => ({ data: id === PARTIDA ? { xp_delta: 100, posicao: 2, id: 41 } : null, error: null }),
      lancamentosDepois: async () => ({ data: [], error: null }),
    }) as never);
    const r = await buscarXpDaPartida(leitor, PARTIDA, { cancelado: () => false, esperas: [0] });
    expect(r?.credito).toMatchObject({ xpDelta: 100, posicao: 2, lancamento: 41 });
    expect(r?.ultimoLancamento).toBe(true);
    expect(resultadoDaPartida(r, PARTIDA)).toMatchObject({ xpGanho: 100, nivelDepois: 3, xpNoNivelAntes: 20, atribuicao: "partida" });
    // partida sem lançamento: nenhuma celebração (e nenhum zero inventado)
    expect(await buscarXpDaPartida(leitor, "44444444-4444-4444-8444-444444444444", { cancelado: () => false, esperas: [0] })).toBeNull();
  });
});

describe("TORNEIO (política proporcional, desligada): só com o nível anterior OFICIAL; vários níveis num painel", () => {
  it("multiníveis vindos do crédito; sem dado oficial, nada", () => {
    const r = resultadoDoTorneio({ torneioId: "AAAAAAAA-0000-4000-8000-000000000001", xpDelta: 420, nivelAntes: 2 }, prog({ nivel: 4, xpNoNivel: 30, xpDoNivel: 250 }))!;
    expect(r).toMatchObject({ referencia: "torneio:aaaaaaaa-0000-4000-8000-000000000001", nivelAntes: 2, nivelDepois: 4 });
    expect(resultadoDoTorneio(null, prog())).toBeNull();
    expect(resultadoDoTorneio({ torneioId: "x", xpDelta: 0, nivelAntes: 3 }, prog())).toBeNull();
    expect(resultadoDoTorneio({ torneioId: "x", xpDelta: 10, nivelAntes: 9 }, prog())).toBeNull(); // nível anterior acima do atual
    const h = parse(renderToStaticMarkup(<SubidaDeNivel r={r} onFechar={() => {}} />));
    expect(h.querySelector("#xpc-titulo")!.text).toBe("SUBIU 2 NÍVEIS!");
    expect(h.querySelectorAll("[role=dialog]")).toHaveLength(1); // um painel só
  });
});

describe("desbloqueios: só os que a subida REALMENTE liberou", () => {
  it("itens com nível acima do anterior e até o novo; sem subida, nenhum", () => {
    const alvo = DESBLOQUEAVEIS[0];
    const r: ResultadoDoXp = { referencia: "partida:x", conta: CONTA_A, xpGanho: 120, nivelAntes: alvo.nivel - 1, nivelDepois: alvo.nivel, xpNoNivelAntes: null, xpNoNivel: 10, xpDoNivel: 200, xpTotal: 999 };
    expect(desbloqueiosDaSubida(r).map((i) => i.id)).toEqual(DESBLOQUEAVEIS.filter((i) => i.nivel === alvo.nivel).map((i) => i.id));
    expect(desbloqueiosDaSubida({ ...r, nivelAntes: r.nivelDepois })).toEqual([]);
    const h = parse(renderToStaticMarkup(<SubidaDeNivel r={r} onFechar={() => {}} />));
    expect(h.querySelector(".xpc-itens")!.text).toContain(alvo.nome);
    // a vitrine da Home não celebra de novo o que a subida já mostrou
    marcarCelebrados(CONTA_A, desbloqueiosDaSubida(r).map((i) => i.id));
    expect(paraCelebrar(alvo.nivel, CONTA_A).filter((i) => i.nivel === alvo.nivel)).toEqual([]);
  });
});

describe("uma vez por lançamento, por conta", () => {
  it("recarga/reenvio/outra tela: a 2ª reserva do MESMO lançamento falha; outra conta é independente", () => {
    expect(reservarCelebracao(CONTA_A, `partida:${PARTIDA}`)).toBe(true);
    expect(reservarCelebracao(CONTA_A, `partida:${PARTIDA}`)).toBe(false);
    expect(jaCelebrado(CONTA_A, `partida:${PARTIDA}`)).toBe(true);
    expect(jaCelebrado(CONTA_B, `partida:${PARTIDA}`)).toBe(false);
    expect(reservarCelebracao(CONTA_B, `partida:${PARTIDA}`)).toBe(true);
  });
  it("o registro tem teto (as mais recentes) e lixo no armazenamento não trava nada", () => {
    for (let i = 0; i < 250; i++) reservarCelebracao(CONTA_A, `partida:${i}`);
    expect(jaCelebrado(CONTA_A, "partida:0")).toBe(false);
    expect(jaCelebrado(CONTA_A, "partida:249")).toBe(true);
    localStorage.setItem("king:xp:celebrados", "{lixo");
    expect(reservarCelebracao(CONTA_A, "partida:z")).toBe(true);
  });
});

describe("crédito que chega depois: pendente, uma vez, expira", () => {
  it("lembra, esquece, ignora lixo, limita a 10 e expira em 7 dias", () => {
    const T0 = Date.UTC(2026, 10, 28, 9, 0, 0);
    lembrarPendente(PARTIDA, T0);
    lembrarPendente("nao-e-uuid", T0);
    expect(pendentes(T0)).toEqual([PARTIDA]);
    esquecerPendente(PARTIDA, T0);
    expect(pendentes(T0)).toEqual([]);
    for (let i = 0; i < 12; i++) lembrarPendente(`00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, T0);
    expect(pendentes(T0)).toHaveLength(10);
    expect(pendentes(T0 + 8 * 24 * 3_600_000)).toEqual([]);
  });
});

describe("a tela: o valor oficial, nível, barra e quanto falta; nada de vitória confundida", () => {
  it("+N XP, nível e 'faltam' do banco; frase pela colocação", () => {
    const r = resultadoDaPartida(xp(100), PARTIDA)!;
    const h = parse(renderToStaticMarkup(<XpConquistado r={r} posicao={3} />));
    expect(h.querySelector(".xpc")!.getAttribute("aria-label")).toBe("Experiência conquistada: 100 XP. Nível 3. Faltam 80 XP para o nível 4.");
    expect(h.querySelector(".xpc-num")!.text).toBe("120 / 200 XP · faltam 80");
    expect(h.text).toContain(fraseDoXp(3));
    expect(fraseDoXp(3)).not.toMatch(/venc|vitória/i);
  });
  it("subida de 1 nível: 'Nível A → B' no bloco e no painel", () => {
    const r = resultadoDaPartida(xp(150, prog({ nivel: 4, xpNoNivel: 30, xpDoNivel: 250 })), PARTIDA)!;
    const h = parse(renderToStaticMarkup(<SubidaDeNivel r={r} onFechar={() => {}} />));
    expect(h.querySelector("#xpc-titulo")!.text).toBe("SUBIU DE NÍVEL!");
    expect(h.querySelector(".xpc-salto")!.getAttribute("aria-label")).toBe("Do nível 3 para o nível 4");
    expect(h.querySelector(".xpc-fechar")!.text).toBe("Continuar");
  });
});
