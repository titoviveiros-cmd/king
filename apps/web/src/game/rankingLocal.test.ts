// O RANKING NESTE APARELHO: só o que foi registrado aqui, por modalidade e por período de São Paulo; absorção
// idempotente; recordes que sobrevivem ao limite de 50 do XP local; corrompido/futuro; nenhum caminho de rede.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CONFIG_XP_ATIVA, calcularXp } from "@king/engine";
import type { Armazenamento } from "./donoDosSaves.js";
import { LANCAMENTOS_GUARDADOS, registrarXpLocal, type EntradaLocal } from "./xpLocal.js";
import {
  CHAVE_DO_RANKING_LOCAL, RESULTADOS_GUARDADOS, absorverNoRankingLocal, janelaLocal, lerRankingLocal,
} from "./rankingLocal.js";

function memoria(): Armazenamento & { dados: Map<string, string> } {
  const dados = new Map<string, string>();
  return { dados, getItem: (k) => dados.get(k) ?? null, setItem: (k, v) => { dados.set(k, v); }, removeItem: (k) => { dados.delete(k); } };
}
const E = (id: string, extra: Partial<EntradaLocal> = {}): EntradaLocal => ({
  id, modalidade: "tradicional_individual", fase: "inicial", posicao: 1, pontos: 300, maosConcluidas: 10, ...extra,
});
const xp = (e: EntradaLocal) => calcularXp({ modalidade: e.modalidade, maosConcluidas: 10, posicao: e.posicao as 1, pontos: e.pontos, fase: e.fase }, CONFIG_XP_ATIVA).total;
const T = (iso: string) => Date.parse(iso);
const AGORA = T("2026-12-11T15:00:00Z"); // sexta, semana de 07/12 em SP

describe("janelaLocal — o calendário de São Paulo", () => {
  it("semana de segunda 00:00 a domingo 23:59 em SP; mês civil; histórico sem bordas", () => {
    expect(janelaLocal("semanal", AGORA)).toEqual({ inicio: T("2026-12-07T03:00:00Z"), fim: T("2026-12-14T03:00:00Z") });
    expect(janelaLocal("semanal", T("2026-12-14T02:30:00Z"))).toEqual({ inicio: T("2026-12-07T03:00:00Z"), fim: T("2026-12-14T03:00:00Z") }); // dom 23:30 SP
    expect(janelaLocal("semanal", T("2026-12-14T03:00:00Z")).inicio).toBe(T("2026-12-14T03:00:00Z"));
    expect(janelaLocal("mensal", T("2026-12-01T02:30:00Z"))).toEqual({ inicio: T("2026-11-01T03:00:00Z"), fim: T("2026-12-01T03:00:00Z") });
    expect(janelaLocal("mensal", AGORA)).toEqual({ inicio: T("2026-12-01T03:00:00Z"), fim: T("2027-01-01T03:00:00Z") });
    expect(janelaLocal("historico", AGORA)).toEqual({ inicio: null, fim: null });
  });
});

describe("lerRankingLocal — só os resultados registrados neste aparelho", () => {
  it("sem nada jogado: ok, zerado, sem modalidades nem melhores (nenhum jogador inventado)", () => {
    const r = lerRankingLocal("semanal", memoria(), AGORA);
    expect(r).toEqual({ estado: "ok", ranking: { periodo: "semanal", inicio: T("2026-12-07T03:00:00Z"), fim: T("2026-12-14T03:00:00Z"), xp: 0, partidas: 0, modalidades: [], melhores: [], completo: true } });
  });

  it("por modalidade e por período: semana, mês e histórico com os valores exatos do motor", () => {
    const m = memoria();
    const casos: Array<[EntradaLocal, string]> = [
      [E("ind-nov", { pontos: 650 }), "2026-11-20T12:00:00Z"],
      [E("ind-dez1", { posicao: 2, pontos: 100 }), "2026-12-02T12:00:00Z"],
      [E("ind-sem", { posicao: 3, pontos: -200 }), "2026-12-08T12:00:00Z"],
      [E("mini-semi", { modalidade: "torneio_individual_16", fase: "semifinal", posicao: 2, pontos: 120 }), "2026-12-09T12:00:00Z"],
      [E("copa-final", { modalidade: "torneio_individual_32", fase: "final", posicao: 1, pontos: 650 }), "2026-12-10T12:00:00Z"],
    ];
    for (const [e, quando] of casos) expect(registrarXpLocal(e, m, T(quando)).tipo).toBe("creditado");
    const [nov, dez1, sem, mini, copa] = casos.map(([e]) => xp(e));

    const s = lerRankingLocal("semanal", m, AGORA);
    if (s.estado !== "ok") throw new Error("indisponível");
    expect([s.ranking.xp, s.ranking.partidas]).toEqual([sem + mini + copa, 3]);
    expect(s.ranking.modalidades.map((r) => [r.modalidade, r.partidas, r.melhorXp, r.xp, r.melhorPosicao])).toEqual([
      ["tradicional_individual", 1, sem, sem, 3], ["torneio_individual_16", 1, mini, mini, 2], ["torneio_individual_32", 1, copa, copa, 1]]);
    expect(s.ranking.melhores.map((r) => r.id)).toEqual(["copa-final", "mini-semi", "ind-sem"].sort((a, b) =>
      xp(casos.find(([e]) => e.id === b)![0]) - xp(casos.find(([e]) => e.id === a)![0])));

    const mes = lerRankingLocal("mensal", m, AGORA);
    if (mes.estado !== "ok") throw new Error("indisponível");
    expect(mes.ranking.partidas).toBe(4);
    expect(mes.ranking.modalidades[0]).toMatchObject({ modalidade: "tradicional_individual", partidas: 2, melhorXp: Math.max(dez1, sem), xp: dez1 + sem, melhorPosicao: 2 });

    const h = lerRankingLocal("historico", m, AGORA);
    if (h.estado !== "ok") throw new Error("indisponível");
    expect([h.ranking.xp, h.ranking.partidas]).toEqual([nov + dez1 + sem + mini + copa, 5]);
    expect(h.ranking.modalidades[0]).toMatchObject({ partidas: 3, melhorXp: nov, melhorPosicao: 1, melhorPontos: 650 });
    expect(h.ranking.completo).toBe(true);
    // virar a semana não apaga nada: a semana nova começa vazia, o histórico continua igual
    const nova = lerRankingLocal("semanal", m, T("2026-12-14T03:00:00Z"));
    expect(nova.estado === "ok" && [nova.ranking.partidas, nova.ranking.melhores.length]).toEqual([0, 0]);
    expect(lerRankingLocal("historico", m, T("2027-02-01T12:00:00Z"))).toEqual(h);
  });

  it("melhores: maior XP primeiro; empate de XP → o resultado mais ANTIGO primeiro; no máximo 5", () => {
    const m = memoria();
    for (let i = 0; i < 7; i++) registrarXpLocal(E(`x${i}`, { posicao: 1, pontos: 300 }), m, T("2026-12-08T10:00:00Z") + i * 60_000);
    const r = lerRankingLocal("semanal", m, AGORA);
    if (r.estado !== "ok") throw new Error("indisponível");
    expect(r.ranking.melhores.map((x) => x.id)).toEqual(["x0", "x1", "x2", "x3", "x4"]);
  });

  it("IDEMPOTENTE: ler várias vezes não soma de novo; os recordes sobrevivem ao limite de 50 do XP local", () => {
    const m = memoria();
    registrarXpLocal(E("melhor", { pontos: 650 }), m, T("2026-12-01T10:00:00Z")); // o maior XP, o mais antigo
    absorverNoRankingLocal(m);
    for (let i = 0; i < LANCAMENTOS_GUARDADOS + 10; i++) {
      registrarXpLocal(E(`p${i}`, { posicao: 4, pontos: -100 }), m, T("2026-12-02T10:00:00Z") + i * 1000);
      if (i % 20 === 0) absorverNoRankingLocal(m); // a tela/recompensa absorve de tempos em tempos
    }
    for (let k = 0; k < 3; k++) lerRankingLocal("historico", m, AGORA);
    const h = lerRankingLocal("historico", m, AGORA);
    if (h.estado !== "ok") throw new Error("indisponível");
    expect(h.ranking.partidas).toBe(LANCAMENTOS_GUARDADOS + 11);
    expect(h.ranking.modalidades[0].partidas).toBe(LANCAMENTOS_GUARDADOS + 11);
    expect(h.ranking.melhores[0].id).toBe("melhor"); // já saiu do XP local, ficou no ranking do aparelho
    expect(h.ranking.completo).toBe(true);
  });

  it("partidas antigas SEM detalhe (antes do ranking local existir): a tela é avisada (completo = false)", () => {
    const m = memoria();
    for (let i = 0; i < LANCAMENTOS_GUARDADOS + 5; i++) registrarXpLocal(E(`v${i}`), m, T("2026-12-08T10:00:00Z") + i * 1000);
    const s = lerRankingLocal("semanal", m, AGORA);
    const h = lerRankingLocal("historico", m, AGORA);
    if (s.estado !== "ok" || h.estado !== "ok") throw new Error("indisponível");
    expect([h.ranking.partidas, h.ranking.modalidades[0].partidas, h.ranking.completo]).toEqual([LANCAMENTOS_GUARDADOS + 5, LANCAMENTOS_GUARDADOS, false]);
    expect(s.ranking.completo).toBe(false);
    // mês seguinte: o resultado guardado mais antigo é anterior ao período → o período está completo
    const jan = lerRankingLocal("mensal", m, T("2027-01-10T12:00:00Z"));
    expect(jan.estado === "ok" && jan.ranking.completo).toBe(true);
  });

  it("corrompido é ignorado (e reescrito limpo); versão futura nunca é sobrescrita; sem armazenamento = indisponível", () => {
    const m = memoria();
    registrarXpLocal(E("a"), m, T("2026-12-08T10:00:00Z"));
    m.setItem(CHAVE_DO_RANKING_LOCAL, "{lixo");
    const r = lerRankingLocal("semanal", m, AGORA);
    expect(r.estado === "ok" && r.ranking.partidas).toBe(1);
    expect(JSON.parse(m.getItem(CHAVE_DO_RANKING_LOCAL)!).v).toBe(1);
    const futuro = JSON.stringify({ v: 99, qualquer: true });
    m.setItem(CHAVE_DO_RANKING_LOCAL, futuro);
    expect(lerRankingLocal("semanal", m, AGORA)).toEqual({ estado: "indisponivel" });
    expect(m.getItem(CHAVE_DO_RANKING_LOCAL)).toBe(futuro);
    expect(lerRankingLocal("semanal", null, AGORA)).toEqual({ estado: "indisponivel" });
    // dado adulterado no registro (XP impossível) = corrompido, não um recorde
    m.setItem(CHAVE_DO_RANKING_LOCAL, JSON.stringify({ v: 1, ids: ["z"], cortou: false, acumulado: [],
      resultados: [{ id: "z", modalidade: "tradicional_online", fase: "inicial", posicao: 1, pontos: 0, xp: 999, em: 1 }] }));
    const limpo = lerRankingLocal("historico", m, AGORA);
    expect(limpo.estado === "ok" && limpo.ranking.melhores.map((x) => x.id)).toEqual(["a"]);
  });

  it("o registro guarda no máximo 500 resultados detalhados", () => {
    const m = memoria();
    for (let i = 0; i < RESULTADOS_GUARDADOS + 30; i++) {
      registrarXpLocal(E(`r${i}`), m, T("2026-12-08T10:00:00Z") + i * 1000);
      if (i % 25 === 0) absorverNoRankingLocal(m);
    }
    absorverNoRankingLocal(m);
    const g = JSON.parse(m.getItem(CHAVE_DO_RANKING_LOCAL)!);
    expect([g.resultados.length, g.cortou]).toEqual([RESULTADOS_GUARDADOS, true]);
    const h = lerRankingLocal("historico", m, AGORA);
    expect(h.estado === "ok" && [h.ranking.modalidades[0].partidas, h.ranking.completo]).toEqual([RESULTADOS_GUARDADOS + 30, false]);
  });

  it("NENHUM caminho de rede, conta ou ranking online no módulo", () => {
    const fonte = readFileSync(new URL("./rankingLocal.ts", import.meta.url), "utf8");
    expect(fonte).not.toMatch(/from "\.\.\/auth\/|supabase|fetch\(|\.rpc\(|XMLHttpRequest|WebSocket/);
  });
});
