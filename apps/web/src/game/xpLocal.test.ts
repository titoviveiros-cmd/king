// O XP LOCAL (regra 3): idempotência, 10 mãos, "Encerrar", eliminação, corrompido, versão futura e isolamento entre
// donos. O motor é o real (`calcularXp`); só o armazenamento é falso.
import { describe, expect, it } from "vitest";
import { CONFIG_XP_ATIVA, calcularXp } from "@king/engine";
import { armazenamentoDoDono, type Armazenamento } from "./donoDosSaves.js";
import { progressoPelaCurva, xpParaNivel } from "./curvaDeNivel.js";
import {
  CHAVE_DO_XP_LOCAL, IDS_LEMBRADOS, LANCAMENTOS_GUARDADOS, lerResumoLocal, marcarXpLocalVisto, registrarXpLocal,
  type EntradaLocal,
} from "./xpLocal.js";

function memoria(): Armazenamento & { dados: Map<string, string> } {
  const dados = new Map<string, string>();
  return { dados, getItem: (k) => dados.get(k) ?? null, setItem: (k, v) => { dados.set(k, v); }, removeItem: (k) => { dados.delete(k); } };
}
const E = (id: string, extra: Partial<EntradaLocal> = {}): EntradaLocal => ({
  id, modalidade: "tradicional_individual", fase: "inicial", posicao: 1, pontos: 300, maosConcluidas: 10, ...extra,
});
const total = (e: EntradaLocal) => calcularXp({ modalidade: e.modalidade, maosConcluidas: e.maosConcluidas, posicao: e.posicao as 1, pontos: e.pontos, fase: e.fase }, CONFIG_XP_ATIVA).total;

describe("registrarXpLocal — credita pelo MESMO motor, uma vez", () => {
  it("10 mãos: credita o total do motor e devolve a decomposição que fecha", () => {
    const m = memoria();
    const r = registrarXpLocal(E("a"), m, 1000);
    expect(r.tipo).toBe("creditado");
    if (r.tipo !== "creditado") return;
    const l = r.lancamento!;
    expect(l.total).toBe(total(E("a")));
    expect(l.base + l.bonusClassificacao + l.bonusDesempenho + l.bonusFase).toBe(l.total);
    expect(r.depois.xpTotal).toBe(l.total);
    expect(lerResumoLocal(m)!.progresso.xpTotal).toBe(l.total);
  });

  it("IDEMPOTENTE: o mesmo id, de novo (recarga/reenvio), não credita e devolve o mesmo lançamento", () => {
    const m = memoria();
    const a = registrarXpLocal(E("a"), m);
    const b = registrarXpLocal(E("a"), m);
    const c = registrarXpLocal(E("a", { posicao: 4, pontos: -500 }), m); // mesmo id, outros fatos: continua valendo o primeiro
    expect(a.tipo).toBe("creditado");
    expect(b.tipo).toBe("ja-creditado");
    expect(c.tipo).toBe("ja-creditado");
    if (a.tipo === "creditado" && b.tipo === "ja-creditado") expect(b.lancamento).toEqual(a.lancamento);
    expect(lerResumoLocal(m)!.partidas).toBe(1);
    expect(lerResumoLocal(m)!.progresso.xpTotal).toBe(total(E("a")));
  });

  it("ids diferentes somam; o nível local sai da MESMA curva da conta", () => {
    const m = memoria();
    for (let i = 0; i < 12; i++) registrarXpLocal(E(`p${i}`), m);
    const r = lerResumoLocal(m)!;
    expect(r.partidas).toBe(12);
    expect(r.progresso).toEqual(progressoPelaCurva(12 * total(E("x"))));
    expect(r.progresso.xpTotal - r.progresso.xpNoNivel).toBe(xpParaNivel(r.progresso.nivel));
  });

  it("9 mãos (e 1 mão) = 0 XP e NADA é gravado; 10 mãos credita", () => {
    const m = memoria();
    expect(registrarXpLocal(E("a", { maosConcluidas: 9 }), m).tipo).toBe("nao-elegivel");
    expect(registrarXpLocal(E("a", { maosConcluidas: 1 }), m).tipo).toBe("nao-elegivel");
    expect(registrarXpLocal(E("a", { maosConcluidas: 0 }), m).tipo).toBe("nao-elegivel");
    expect(m.dados.size).toBe(0);
    expect(registrarXpLocal(E("a", { maosConcluidas: 10 }), m).tipo).toBe("creditado");
  });

  it("'Encerrar' antes do fim: a partida incompleta não chega ao registrador e o total não muda", () => {
    const m = memoria();
    registrarXpLocal(E("completa"), m);
    const antes = m.dados.get(CHAVE_DO_XP_LOCAL);
    registrarXpLocal(E("encerrada", { maosConcluidas: 6 }), m); // o que sobraria de uma partida encerrada no meio
    expect(m.dados.get(CHAVE_DO_XP_LOCAL)).toBe(antes);
  });

  it("mini-torneio: cada mesa credita com a fase real; eliminação posterior não tira nada", () => {
    const m = memoria();
    const a = registrarXpLocal(E("m1", { modalidade: "torneio_individual_32", fase: "inicial", posicao: 2, pontos: 100 }), m);
    const b = registrarXpLocal(E("m2", { modalidade: "torneio_individual_32", fase: "quartas", posicao: 1, pontos: 200 }), m);
    const c = registrarXpLocal(E("m3", { modalidade: "torneio_individual_32", fase: "semifinal", posicao: 4, pontos: -100 }), m); // eliminado aqui
    for (const r of [a, b, c]) expect(r.tipo).toBe("creditado");
    const soma = [a, b, c].reduce((s, r) => s + (r.tipo === "creditado" ? r.lancamento!.total : 0), 0);
    expect(lerResumoLocal(m)!.progresso.xpTotal).toBe(soma);
    if (b.tipo === "creditado") expect(b.lancamento!.bonusFase).toBeGreaterThan(0); // quartas > inicial
    if (a.tipo === "creditado") expect(a.lancamento!.bonusFase).toBe(0);
    // reler depois (a eliminação não apaga): o total segue
    expect(lerResumoLocal(m)!.progresso.xpTotal).toBe(soma);
  });

  it("modalidade ONLINE nunca rende XP local; fase que a modalidade não tem, nem posição inválida", () => {
    const m = memoria();
    expect(registrarXpLocal(E("o", { modalidade: "tradicional_online" }), m).tipo).toBe("nao-elegivel");
    expect(registrarXpLocal(E("o", { modalidade: "torneio_online_32", fase: "final" }), m).tipo).toBe("nao-elegivel");
    expect(registrarXpLocal(E("q", { modalidade: "torneio_individual_16", fase: "quartas" }), m).tipo).toBe("nao-elegivel");
    expect(registrarXpLocal(E("p", { posicao: 5 }), m).tipo).toBe("nao-elegivel");
    expect(m.dados.size).toBe(0);
  });

  it("desempenho negativo reduz o bônus (pode ser negativo) e o total nunca fica abaixo de 0", () => {
    const m = memoria();
    const r = registrarXpLocal(E("n", { posicao: 4, pontos: -650 }), m);
    expect(r.tipo).toBe("creditado");
    if (r.tipo === "creditado") { expect(r.lancamento!.bonusDesempenho).toBeLessThan(0); expect(r.lancamento!.total).toBeGreaterThan(0); }
  });
});

describe("registrarXpLocal — armazenamento por dono, versionado e validado", () => {
  it("ISOLAMENTO: o XP de uma conta não aparece na outra, nem no aparelho sem conta", () => {
    const local = memoria();
    const conta1 = "11111111-1111-4111-8111-111111111111";
    const conta2 = "22222222-2222-4222-8222-222222222222";
    const a1 = armazenamentoDoDono(conta1, local), a2 = armazenamentoDoDono(conta2, local), sem = armazenamentoDoDono(null, local);
    registrarXpLocal(E("x"), a1);
    expect(lerResumoLocal(a1)!.partidas).toBe(1);
    expect(lerResumoLocal(a2)!.partidas).toBe(0);
    expect(lerResumoLocal(sem)!.partidas).toBe(0);
    // o MESMO id em outra conta credita de novo (são contas diferentes), e cada uma tem o seu
    expect(registrarXpLocal(E("x"), a2).tipo).toBe("creditado");
    expect(lerResumoLocal(a1)!.partidas).toBe(1);
    expect(lerResumoLocal(a2)!.partidas).toBe(1);
    expect([...local.dados.keys()].sort()).toEqual([`${CHAVE_DO_XP_LOCAL}:${conta1}`, `${CHAVE_DO_XP_LOCAL}:${conta2}`].sort());
  });

  it("conta ainda desconhecida (armazenamento nulo): indisponível — nada creditado, nada celebrado", () => {
    expect(registrarXpLocal(E("a"), null).tipo).toBe("indisponivel");
    expect(lerResumoLocal(null)).toBeNull();
  });

  it("CORROMPIDO é ignorado com segurança: lê como vazio e o próximo crédito regrava limpo", () => {
    for (const lixo of ["{", "null", "[]", '"x"', '{"v":1}', '{"v":1,"xpTotal":-5,"partidas":0,"ids":[],"lancamentos":[]}',
      '{"v":1,"xpTotal":1,"partidas":1,"ids":[1],"lancamentos":[]}', '{"v":1,"xpTotal":1,"partidas":1,"ids":["a"],"lancamentos":[{"id":"a"}]}',
      '{"v":0,"xpTotal":0,"partidas":0,"ids":[],"lancamentos":[]}']) {
      const m = memoria();
      m.dados.set(CHAVE_DO_XP_LOCAL, lixo);
      expect(lerResumoLocal(m)).toEqual({ progresso: progressoPelaCurva(0), partidas: 0 });
      expect(registrarXpLocal(E("a"), m).tipo).toBe("creditado");
      expect(lerResumoLocal(m)!.partidas).toBe(1);
    }
  });

  it("lançamento com decomposição que NÃO fecha invalida o registro inteiro", () => {
    const m = memoria();
    registrarXpLocal(E("a"), m);
    const o = JSON.parse(m.dados.get(CHAVE_DO_XP_LOCAL)!);
    o.lancamentos[0].total += 1;
    m.dados.set(CHAVE_DO_XP_LOCAL, JSON.stringify(o));
    expect(lerResumoLocal(m)!.partidas).toBe(0);
  });

  it("VERSÃO FUTURA: não é usada e NUNCA sobrescrita", () => {
    const m = memoria();
    const futuro = JSON.stringify({ v: 2, qualquerCoisa: true });
    m.dados.set(CHAVE_DO_XP_LOCAL, futuro);
    expect(lerResumoLocal(m)).toBeNull();
    expect(registrarXpLocal(E("a"), m).tipo).toBe("indisponivel");
    expect(m.dados.get(CHAVE_DO_XP_LOCAL)).toBe(futuro);
  });

  it("gravação que não pega (cota cheia / modo privado): indisponível, nada é celebrado", () => {
    const quebrado: Armazenamento = { getItem: () => null, setItem: () => { throw new Error("cota"); }, removeItem: () => undefined };
    expect(registrarXpLocal(E("a"), quebrado).tipo).toBe("indisponivel");
    const calado: Armazenamento = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined }; // grava e perde
    expect(registrarXpLocal(E("a"), calado).tipo).toBe("indisponivel");
  });

  it("limites: lançamentos detalhados e ids lembrados são aparados, e o total continua certo", () => {
    const m = memoria();
    const n = LANCAMENTOS_GUARDADOS + 5;
    for (let i = 0; i < n; i++) registrarXpLocal(E(`p${i}`), m);
    const o = JSON.parse(m.dados.get(CHAVE_DO_XP_LOCAL)!);
    expect(o.lancamentos).toHaveLength(LANCAMENTOS_GUARDADOS);
    expect(o.ids.length).toBeLessThanOrEqual(IDS_LEMBRADOS);
    expect(lerResumoLocal(m)!.partidas).toBe(n);
    expect(registrarXpLocal(E("p0"), m).tipo).toBe("ja-creditado"); // mesmo aparado dos detalhes, o id ainda é lembrado
    expect(lerResumoLocal(m)!.partidas).toBe(n);
  });

  it("visto: marcado uma vez, persiste, e não muda o total", () => {
    const m = memoria();
    registrarXpLocal(E("a"), m);
    const antes = lerResumoLocal(m)!;
    marcarXpLocalVisto("a", m);
    const r = registrarXpLocal(E("a"), m);
    expect(r.tipo === "ja-creditado" && r.lancamento!.visto).toBe(true);
    expect(lerResumoLocal(m)).toEqual(antes);
    marcarXpLocalVisto("inexistente", m); // não quebra
  });
});

describe("progressoPelaCurva — a mesma régua do banco", () => {
  it("fronteiras da curva oficial: 3=250, 6=1000, 9=2200, 20=10450", () => {
    expect(progressoPelaCurva(0)).toEqual({ xpTotal: 0, nivel: 1, xpNoNivel: 0, xpDoNivel: 100 });
    expect(progressoPelaCurva(249).nivel).toBe(2);
    expect(progressoPelaCurva(250).nivel).toBe(3);
    expect(progressoPelaCurva(1000).nivel).toBe(6);
    expect(progressoPelaCurva(2200).nivel).toBe(9);
    expect(progressoPelaCurva(10450).nivel).toBe(20);
    for (const xp of [0, 1, 99, 100, 101, 249, 250, 3849, 3850, 13750, 17499, 17500, 999999]) {
      const p = progressoPelaCurva(xp);
      expect(p.xpTotal - p.xpNoNivel).toBe(xpParaNivel(p.nivel));
      expect(p.xpNoNivel).toBeGreaterThanOrEqual(0);
      expect(p.xpNoNivel).toBeLessThan(p.xpDoNivel);
    }
  });
  it("entrada estranha vira 0 com segurança", () => {
    expect(progressoPelaCurva(NaN).nivel).toBe(1);
    expect(progressoPelaCurva(-50).xpTotal).toBe(0);
    expect(progressoPelaCurva(Infinity).nivel).toBe(1);
  });
});
