// A leitura da REGRA 3 (somente leitura): composição `xp_composicao_v3` junto do crédito da partida, e as mesas de
// torneio online creditadas (`mesa_torneio_v3`). Banco de mentira; nenhuma escrita existe no leitor.
import { describe, expect, it } from "vitest";
import { criarLeitorDeProgresso, partidaDeMesaValida, type LinhaDaComposicaoV3, type PortaDeProgresso } from "./progresso.js";

const PARTIDA = "33333333-3333-4333-8333-333333333333";
const T = "55555555-5555-4555-8555-555555555555";
const ok = <D>(data: D) => Promise.resolve({ data, error: null });

const comp = (partida: string, extra: Partial<LinhaDaComposicaoV3> = {}): LinhaDaComposicaoV3 => ({
  partida_id: partida, modalidade: "torneio_online_32", fase: "quartas", posicao: 1, pontos: 300, base: 110, bonus_classificacao: 55,
  bonus_desempenho: 33, bonus_fase: 30, reducao_diaria: 0, total: 228, regra: 3, ...extra,
});

function porta(extra: Partial<PortaDeProgresso> = {}): () => Promise<PortaDeProgresso> {
  return async () => ({
    meuProgresso: () => ok({ xp_total: 1, nivel: 1, xp_no_nivel: 1, xp_do_nivel: 100 }),
    creditoDaPartida: () => ok({ xp_delta: 228, posicao: 1, id: 9 }),
    ...extra,
  });
}

describe("creditoDaPartida + composição da regra 3", () => {
  it("anexa a composição v3 quando ela fecha com o crédito", async () => {
    const l = criarLeitorDeProgresso(porta({ composicaoV3DaPartida: () => ok(comp(PARTIDA, { modalidade: "tradicional_online", fase: "inicial", base: 100, bonus_classificacao: 50, bonus_desempenho: 78, bonus_fase: 0, total: 228 })) }));
    const c = await l.creditoDaPartida(PARTIDA);
    expect(c?.xpDelta).toBe(228);
    expect(c?.composicaoV3).toMatchObject({ modalidade: "tradicional_online", base: 100, bonusDesempenho: 78, reducaoDiaria: 0, bruto: 228, total: 228 });
  });
  it("sem a tabela (migração não aplicada), erro ou composição que não fecha: o crédito sai SEM composição, nunca derruba", async () => {
    for (const p of [
      {},
      { composicaoV3DaPartida: () => Promise.resolve({ data: null, error: { code: "42P01" } }) },
      { composicaoV3DaPartida: () => Promise.reject(new Error("rede")) },
      { composicaoV3DaPartida: () => ok(comp(PARTIDA, { bonus_fase: 31 })) },
    ] as Partial<PortaDeProgresso>[]) {
      const c = await criarLeitorDeProgresso(porta(p)).creditoDaPartida(PARTIDA);
      expect(c?.xpDelta).toBe(228);
      expect(c?.composicaoV3).toBeUndefined();
    }
  });
});

describe("mesasDoTorneioCreditadas", () => {
  const id = (f: number, m: number) => `${T}:${f}:${m}`;
  const leitor = (lanc: unknown, comps: unknown, sessao = true) => criarLeitorDeProgresso(porta({
    mesasDoTorneioV3: () => ok(lanc) as never,
    composicoesDoTorneioV3: () => ok(comps) as never,
  }), () => sessao);

  it("une lançamento e composição, só do torneio pedido, em ordem de lançamento", async () => {
    const l = leitor(
      [{ partida_id: id(1, 0), xp_delta: 228, id: 30 }, { partida_id: id(0, 2), xp_delta: 228, id: 20 }, { partida_id: `66666666-6666-4666-8666-666666666666:0:0`, xp_delta: 5, id: 31 }],
      [comp(id(1, 0)), comp(id(0, 2)), comp(`66666666-6666-4666-8666-666666666666:0:0`)],
    );
    const r = await l.mesasDoTorneioCreditadas(T);
    expect(r?.map((x) => x.partidaId)).toEqual([id(0, 2), id(1, 0)]);
    expect(r?.[0].lancamento).toBe(20);
  });
  it("mesa sem composição, composição que não fecha ou id estranho: fica de fora (não se inventa)", async () => {
    const l = leitor(
      [{ partida_id: id(0, 0), xp_delta: 228, id: 1 }, { partida_id: id(0, 1), xp_delta: 228, id: 2 }, { partida_id: "lixo", xp_delta: 228, id: 3 }, { partida_id: id(0, 3), xp_delta: 228, id: 4 }],
      [comp(id(0, 1), { base: 1 }), comp(id(0, 3))],
    );
    expect((await l.mesasDoTorneioCreditadas(T))?.map((x) => x.partidaId)).toEqual([id(0, 3)]);
  });
  it("sem sessão, id inválido, banco sem a migração ou erro: null (nunca [])", async () => {
    expect(await leitor([], [], false).mesasDoTorneioCreditadas(T)).toBeNull();
    expect(await leitor([], []).mesasDoTorneioCreditadas("lixo")).toBeNull();
    expect(await criarLeitorDeProgresso(porta()).mesasDoTorneioCreditadas(T)).toBeNull();
    expect(await criarLeitorDeProgresso(porta({ mesasDoTorneioV3: () => Promise.reject(new Error("x")), composicoesDoTorneioV3: () => ok([]) as never })).mesasDoTorneioCreditadas(T)).toBeNull();
    expect(await leitor([], []).mesasDoTorneioCreditadas(T)).toEqual([]);
  });
  it("o formato do partida_id da mesa", () => {
    expect(partidaDeMesaValida(`${T}:0:0`)).toBe(true);
    expect(partidaDeMesaValida(`${T}:3:15`)).toBe(true);
    expect(partidaDeMesaValida(T)).toBe(false);
    expect(partidaDeMesaValida(`${T}:a:0`)).toBe(false);
    expect(partidaDeMesaValida(undefined)).toBe(false);
  });
});
