// REGRA 3 NA TRADICIONAL ONLINE — do fim da partida ao lançamento (puro). A conta é a do MOTOR: aqui se prova
// que o servidor entrega os FATOS certos a ela e aplica as travas que são dele (10 mãos, participação,
// identidade verificada), nunca uma fórmula própria.
import { afterEach, describe, expect, it } from "vitest";
import { calcularXp, CONFIG_XP_ATIVA } from "@king/engine";
import type { AssentoAoFim, PartidaEncerrada } from "./resultado.js";
import { lancamentoDaPartidaV3, MAOS_DA_PARTIDA, posicoesPelosPontos, regraXp3Ativa, validarLancamentoV3, type LancamentoV3 } from "./regra3.js";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const D = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const PARTIDA = "11111111-2222-4333-8444-555555555555";

const assento = (seat: number, playerId: string, extra: Partial<AssentoAoFim> = {}): AssentoAoFim => ({
  seat, playerId, bot: false, permanente: true, conectado: true, jogadasTotais: 130, jogadasProprias: 130, ...extra,
});
const bot = (seat: number): AssentoAoFim => assento(seat, `bot-${seat}`, { bot: true, permanente: false, jogadasProprias: 0 });

function partida(extra: Partial<PartidaEncerrada> = {}): PartidaEncerrada {
  return {
    partidaId: PARTIDA,
    iniciadaEm: new Date("2026-12-07T12:00:00Z"),
    terminadaEm: new Date("2026-12-07T12:40:00Z"),
    assentos: [assento(0, A), assento(1, B), assento(2, C), assento(3, D)],
    posicoes: { 0: 1, 1: 2, 2: 3, 3: 4 },
    pontos: { 0: 520, 1: 90, 2: -150, 3: -460 },
    capturouRei: 2,
    maosConcluidas: 10,
    ...extra,
  };
}
const motor = (posicao: 1 | 2 | 3 | 4, pontos: number, maos = 10) =>
  calcularXp({ modalidade: "tradicional_online", maosConcluidas: maos, posicao, pontos, fase: "inicial" }, CONFIG_XP_ATIVA);

afterEach(() => { delete process.env.KING_XP_REGRA; });

describe("liga/desliga", () => {
  it("só KING_XP_REGRA=3 liga; ausente, vazio, '2', ' 3' ou 'true' não", () => {
    expect(regraXp3Ativa({})).toBe(false);
    for (const v of ["", "2", " 3", "3 ", "true", "1", "03"]) expect(regraXp3Ativa({ KING_XP_REGRA: v })).toBe(false);
    expect(regraXp3Ativa({ KING_XP_REGRA: "3" })).toBe(true);
    expect(regraXp3Ativa()).toBe(false); // o processo dos testes nasce sem a flag
  });
});

describe("a trava das 10 mãos", () => {
  it("9 mãos = nenhum lançamento; 10 mãos = lançamento com o XP do motor", () => {
    expect(MAOS_DA_PARTIDA).toBe(10);
    expect(lancamentoDaPartidaV3(partida({ maosConcluidas: 9 }))).toBeNull();
    expect(lancamentoDaPartidaV3(partida({ maosConcluidas: 0 }))).toBeNull();
    expect(lancamentoDaPartidaV3(partida({ maosConcluidas: undefined }))).toBeNull(); // sem o fato do motor
    expect(lancamentoDaPartidaV3(partida({ maosConcluidas: Number.NaN }))).toBeNull();
    const l = lancamentoDaPartidaV3(partida())!;
    expect(l).not.toBeNull();
    expect(l.humanos.map((h) => h.total)).toEqual([motor(1, 520).total, motor(2, 90).total, motor(3, -150).total, motor(4, -460).total]);
    expect(l.humanos.every((h) => h.total > 0)).toBe(true);
  });

  it("forma do lançamento: id da partida, motivo, modalidade, fase inicial, sem bots; composição do motor e soma fechada", () => {
    const l = lancamentoDaPartidaV3(partida())!;
    expect(l).toMatchObject({ versao: 3, partidaId: PARTIDA, motivo: "partida_v3", modalidade: "tradicional_online", fase: "inicial", bots: 0 });
    const m = motor(1, 520);
    expect(l.humanos[0]).toEqual({
      playerId: A, posicao: 1, pontos: 520, participou: true,
      base: m.base, bonusClassificacao: m.bonusClassificacao, bonusDesempenho: m.bonusDesempenho, bonusFase: m.bonusFase, total: m.total,
    });
    for (const h of l.humanos) expect(h.base + h.bonusClassificacao + h.bonusDesempenho + h.bonusFase).toBe(h.total);
    expect(validarLancamentoV3(JSON.parse(JSON.stringify(l)))).toEqual(l);
  });

  it("SEM a penalidade fixa do K♥: quem capturou o Rei recebe a mesma conta do motor (os −160 já estão nos pontos)", () => {
    const l = lancamentoDaPartidaV3(partida({ capturouRei: 2 }))!;
    const sem = lancamentoDaPartidaV3(partida({ capturouRei: null }))!;
    expect(l.humanos[2].total).toBe(sem.humanos[2].total);
    expect(l.humanos[2].total).toBe(motor(3, -150).total);
  });
});

describe("posição, empate e pontos", () => {
  it("EMPATE = mesma posição, como o motor; a posição vem do ranking da partida", () => {
    expect(posicoesPelosPontos([100, 100, -50, -150])).toEqual([1, 1, 3, 4]);
    expect(posicoesPelosPontos([300, 0, 0, -300])).toEqual([1, 2, 2, 4]);
    expect(posicoesPelosPontos([0, 0, 0, 0])).toEqual([1, 1, 1, 1]);
    const l = lancamentoDaPartidaV3(partida({ posicoes: { 0: 1, 1: 1, 2: 3, 3: 4 }, pontos: { 0: 200, 1: 200, 2: -100, 3: -300 } }))!;
    expect(l.humanos[0].total).toBe(l.humanos[1].total);
    expect(l.humanos[0].total).toBe(motor(1, 200).total);
  });

  it("pontos NEGATIVOS e EXTREMOS: piso e teto do desempenho; fora da faixa do banco = sem lançamento", () => {
    const piso = lancamentoDaPartidaV3(partida({ pontos: { 0: 1300, 1: 0, 2: -650, 3: -5000 } }))!;
    expect(piso.humanos[3].total).toBe(motor(4, -5000).total);
    expect(piso.humanos[3].total).toBe(motor(4, -650).total); // abaixo de −650 não tira mais
    expect(piso.humanos[0].total).toBe(motor(1, 650).total); // acima de +650 não dá mais
    expect(piso.humanos[3].bonusDesempenho).toBeLessThan(0);
    expect(piso.humanos[3].total).toBeGreaterThan(0);
    expect(lancamentoDaPartidaV3(partida({ pontos: { 0: 5001, 1: 0, 2: 0, 3: -5001 } }))).toBeNull();
    expect(lancamentoDaPartidaV3(partida({ pontos: undefined }))).toBeNull();
  });
});

describe("participação, bots e abandono", () => {
  it("AUSENTE substituído por bot (abaixo de 60% das próprias jogadas) NÃO credita; quem fica jogando RECEBE", () => {
    const l = lancamentoDaPartidaV3(partida({
      assentos: [assento(0, A), assento(1, B, { conectado: false, jogadasProprias: 13 }), assento(2, C), assento(3, D)],
    }))!;
    expect(l.humanos[1]).toMatchObject({ playerId: B, participou: false, base: 0, bonusClassificacao: 0, bonusDesempenho: 0, bonusFase: 0, total: 0 });
    for (const i of [0, 2, 3]) expect(l.humanos[i].total).toBeGreaterThan(0);
  });

  it("a borda dos 60% é inteira: 78/130 participa, 77/130 não; desconectado no fim não participa", () => {
    const de = (proprias: number, conectado = true) =>
      lancamentoDaPartidaV3(partida({ assentos: [assento(0, A, { jogadasProprias: proprias, conectado }), assento(1, B), bot(2), bot(3)] }))!.humanos[0];
    expect(de(78).participou).toBe(true);
    expect(de(77)).toMatchObject({ participou: false, total: 0 });
    expect(de(130, false)).toMatchObject({ participou: false, total: 0 });
  });

  it("bots nunca entram; 2 humanos + 2 bots credita; 1 humano + bots ou identidade sorteada = nada a gravar", () => {
    const dois = lancamentoDaPartidaV3(partida({ assentos: [assento(0, A), bot(1), assento(2, C), bot(3)] }))!;
    expect(dois.bots).toBe(2);
    expect(dois.humanos.map((h) => h.playerId)).toEqual([A, C]);
    expect(lancamentoDaPartidaV3(partida({ assentos: [assento(0, A), bot(1), bot(2), bot(3)] }))).toBeNull();
    expect(lancamentoDaPartidaV3(partida({ assentos: [assento(0, A), assento(1, B, { permanente: false }), bot(2), bot(3)] }))).toBeNull();
  });
});

describe("validação do lançamento (outbox)", () => {
  const ok = (): LancamentoV3 => JSON.parse(JSON.stringify(lancamentoDaPartidaV3(partida())));
  it("recusa campo a mais, soma que não fecha, XP de quem não participou, regra/motivo desconhecidos e id de mesa malformado", () => {
    expect(() => validarLancamentoV3({ ...ok(), xp: 1 })).toThrow();
    const soma = ok(); soma.humanos[0].total += 1;
    expect(() => validarLancamentoV3(soma)).toThrow(/não fecha/);
    const zero = ok(); zero.humanos[0].participou = false;
    expect(() => validarLancamentoV3(zero)).toThrow(/não participou/);
    expect(() => validarLancamentoV3({ ...ok(), versao: 2 })).toThrow();
    expect(() => validarLancamentoV3({ ...ok(), motivo: "partida_v4" })).toThrow();
    expect(() => validarLancamentoV3({ ...ok(), motivo: "mesa_torneio_v3", partidaId: "x:0:0", modalidade: "torneio_online_16" })).toThrow();
    expect(() => validarLancamentoV3({ ...ok(), motivo: "mesa_torneio_v3", partidaId: `${PARTIDA}:1:0`, modalidade: "torneio_online_16", fase: "quartas" })).toThrow();
    const extra = ok(); (extra.humanos[0] as unknown as Record<string, unknown>).xp = 5;
    expect(() => validarLancamentoV3(extra)).toThrow(/campos inesperados/);
  });
});
