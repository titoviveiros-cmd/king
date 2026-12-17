// Testes do motor de XP da regra 3 (docs/xp-definitivo/CONTRATO.md, §2).
import { describe, expect, it } from "vitest";
import {
  CONFIG_XP_V3,
  CONFIG_XP_V3_RECOMENDADA,
  MODALIDADES,
  POSICOES,
  REGRA_XP,
  calcularXp,
  faixaDeXp,
  fasesDaModalidade,
  type ConfigXp,
  type EntradaXp,
  type Fase,
  type Modalidade,
  type Posicao,
} from "./economia.js";

const entrada = (p: Partial<EntradaXp> = {}): EntradaXp => ({
  modalidade: "tradicional_online",
  maosConcluidas: 10,
  posicao: 1,
  pontos: 0,
  fase: "inicial",
  ...p,
});

const xp = (p: Partial<EntradaXp> = {}, cfg?: ConfigXp): number => calcularXp(entrada(p), cfg).total;

/** Pontos de −1300 a 1300, de 25 em 25 (a granularidade real de uma vaza positiva). */
const PONTOS: number[] = Array.from({ length: 105 }, (_, i) => -1300 + i * 25);

/** Toda combinação válida modalidade × posição × fase. */
function* combinacoes(): Generator<{ modalidade: Modalidade; posicao: Posicao; fase: Fase }> {
  for (const modalidade of MODALIDADES) {
    for (const fase of fasesDaModalidade(modalidade)) {
      for (const posicao of POSICOES) yield { modalidade, posicao, fase };
    }
  }
}

describe("regra 3 — valores do contrato", () => {
  it("versão e configuração centralizada", () => {
    expect(REGRA_XP).toBe(3);
    expect(CONFIG_XP_V3.bases).toEqual({
      torneio_online_32: 320,
      torneio_online_16: 280,
      tradicional_online: 100,
      torneio_individual_32: 80,
      torneio_individual_16: 70,
      tradicional_individual: 50,
    });
    expect(CONFIG_XP_V3.fatorClassificacao).toEqual({ 1: 1.5, 2: 1.3, 3: 1.15, 4: 1.0 });
    expect(CONFIG_XP_V3.fatorFase).toEqual({ inicial: 1.0, quartas: 1.15, semifinal: 1.3, final: 1.5 });
    expect(CONFIG_XP_V3.desempenho).toEqual({ escala: 650, amplitude: 0.2 });
    expect(CONFIG_XP_V3.maosMinimas).toBe(10);
    expect(Object.isFrozen(CONFIG_XP_V3)).toBe(true);
  });

  it("decomposição sequencial de exemplos calculados à mão", () => {
    // 100 × 1,50 = 150; 150 × 1,10 (325 pontos) = 165; × 1,00 = 165.
    expect(calcularXp(entrada({ posicao: 1, pontos: 325 }))).toEqual({
      regra: 3, elegivel: true, base: 100, bonusClassificacao: 50, bonusDesempenho: 15, bonusFase: 0, total: 165,
      fatores: { classificacao: 1.5, desempenho: 1.1, fase: 1 },
    });
    // 320 × 1,50 = 480; × 1,20 = 576; × 1,50 = 864 (o máximo do jogo).
    const max = calcularXp(entrada({ modalidade: "torneio_online_32", posicao: 1, pontos: 2000, fase: "final" }));
    expect([max.base, max.bonusClassificacao, max.bonusDesempenho, max.bonusFase, max.total]).toEqual([320, 160, 96, 288, 864]);
    // 70 × 1,15 = 80,5 → 81 (meio para cima). 50 × 1,15 = 57,5 → 58, sem cair no ruído binário 57,4999….
    expect(calcularXp(entrada({ modalidade: "torneio_individual_16", posicao: 3 })).total).toBe(81);
    expect(calcularXp(entrada({ modalidade: "tradicional_individual", posicao: 3 })).total).toBe(58);
    expect(calcularXp(entrada({ modalidade: "tradicional_online", posicao: 3 })).total).toBe(115);
    // 4º com −1300: 100 × 1,00 = 100; × 0,80 = 80; bônus de desempenho −20.
    const ultimo = calcularXp(entrada({ posicao: 4, pontos: -1300 }));
    expect([ultimo.bonusDesempenho, ultimo.total]).toEqual([-20, 80]);
  });

  it("fDes satura em ±650 pontos e vale 1 em 0", () => {
    expect(calcularXp(entrada({ pontos: 0 })).fatores.desempenho).toBe(1);
    expect(calcularXp(entrada({ pontos: 650 })).fatores.desempenho).toBeCloseTo(1.2, 12);
    expect(calcularXp(entrada({ pontos: -650 })).fatores.desempenho).toBeCloseTo(0.8, 12);
    expect(xp({ pontos: 650 })).toBe(xp({ pontos: 1300 }));
    expect(xp({ pontos: -650 })).toBe(xp({ pontos: -1300 }));
  });
});

describe("regra 3 — trava das 10 mãos", () => {
  it("9 mãos = 0 XP, inelegível, em toda modalidade, posição e fase", () => {
    for (const c of combinacoes()) {
      const r = calcularXp(entrada({ ...c, maosConcluidas: 9, pontos: 1300 }));
      expect(r.elegivel).toBe(false);
      expect(r.total).toBe(0);
      expect(r.base + r.bonusClassificacao + r.bonusDesempenho + r.bonusFase).toBe(0);
    }
  });

  it("10 mãos credita (e mais de 10 também)", () => {
    for (const c of combinacoes()) {
      const r = calcularXp(entrada({ ...c, maosConcluidas: 10 }));
      expect(r.elegivel).toBe(true);
      expect(r.total).toBeGreaterThan(0);
    }
    expect(xp({ maosConcluidas: 11 })).toBe(xp({ maosConcluidas: 10 }));
  });

  it("mãos ausentes, negativas ou não finitas = inelegível", () => {
    for (const maos of [0, -1, 9.99, Number.NaN, Number.NEGATIVE_INFINITY, undefined as unknown as number]) {
      expect(calcularXp(entrada({ maosConcluidas: maos })).total).toBe(0);
    }
  });
});

describe("regra 3 — hierarquia e monotonicidade", () => {
  it("hierarquia estrita entre modalidades com a mesma posição, pontos e fase", () => {
    for (const fase of ["inicial", "semifinal", "final", "quartas"] as Fase[]) {
      const ordem = MODALIDADES.filter((m) => fasesDaModalidade(m).includes(fase));
      for (const posicao of POSICOES) {
        for (const pontos of PONTOS) {
          for (let i = 0; i + 1 < ordem.length; i++) {
            expect(xp({ modalidade: ordem[i], posicao, pontos, fase })).toBeGreaterThan(
              xp({ modalidade: ordem[i + 1], posicao, pontos, fase }),
            );
          }
        }
      }
    }
  });

  it("melhor posição rende estritamente mais, com os mesmos pontos e fase", () => {
    for (const { modalidade, fase } of combinacoes()) {
      for (const pontos of PONTOS) {
        for (let p = 1; p < 4; p++) {
          expect(xp({ modalidade, fase, pontos, posicao: p as Posicao })).toBeGreaterThan(
            xp({ modalidade, fase, pontos, posicao: (p + 1) as Posicao }),
          );
        }
      }
    }
  });

  it("mais pontos nunca rendem menos", () => {
    for (const c of combinacoes()) {
      let anterior = -1;
      for (const pontos of PONTOS) {
        const t = xp({ ...c, pontos });
        expect(t).toBeGreaterThanOrEqual(anterior);
        anterior = t;
      }
      expect(xp({ ...c, pontos: 650 })).toBeGreaterThan(xp({ ...c, pontos: -650 }));
    }
  });

  it("fase mais alta rende estritamente mais, com a mesma posição e pontos", () => {
    for (const modalidade of MODALIDADES) {
      const fases = fasesDaModalidade(modalidade);
      for (const posicao of POSICOES) {
        for (const pontos of PONTOS) {
          for (let i = 0; i + 1 < fases.length; i++) {
            expect(xp({ modalidade, posicao, pontos, fase: fases[i + 1] })).toBeGreaterThan(
              xp({ modalidade, posicao, pontos, fase: fases[i] }),
            );
          }
        }
      }
    }
  });
});

describe("regra 3 — piso, empate e entradas extremas", () => {
  it("último lugar com −1300 ainda recebe XP > 0 em toda modalidade e fase", () => {
    for (const modalidade of MODALIDADES) {
      for (const fase of fasesDaModalidade(modalidade)) {
        const r = calcularXp(entrada({ modalidade, fase, posicao: 4, pontos: -1300 }));
        expect(r.total).toBeGreaterThan(0);
        expect(r.bonusDesempenho).toBeLessThan(0);
      }
    }
  });

  it("empate (mesma posição e mesma pontuação) dá o mesmo XP", () => {
    // Dois jogadores empatados em 1º com 400 pontos cada: o motor dá a mesma posição aos dois.
    const a = calcularXp(entrada({ posicao: 1, pontos: 400 }));
    const b = calcularXp(entrada({ posicao: 1, pontos: 400 }));
    expect(a).toEqual(b);
    // Empatados em 2º numa final de torneio.
    expect(xp({ modalidade: "torneio_online_16", fase: "final", posicao: 2, pontos: -50 })).toBe(
      xp({ modalidade: "torneio_online_16", fase: "final", posicao: 2, pontos: -50 }),
    );
  });

  it("pontos NaN e ±Infinity contam como 0 (XP neutro), sem NaN nem Infinity na saída", () => {
    const neutro = calcularXp(entrada({ posicao: 2, pontos: 0 }));
    for (const pontos of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, "300" as unknown as number, null as unknown as number]) {
      const r = calcularXp(entrada({ posicao: 2, pontos }));
      expect(r).toEqual(neutro);
      for (const v of [r.total, r.base, r.bonusClassificacao, r.bonusDesempenho, r.bonusFase, r.fatores.desempenho]) {
        expect(Number.isFinite(v)).toBe(true);
      }
    }
  });

  it("pontos extremos finitos saturam (±1e15, ±MAX_VALUE)", () => {
    expect(xp({ pontos: 1e15 })).toBe(xp({ pontos: 650 }));
    expect(xp({ pontos: Number.MAX_VALUE })).toBe(xp({ pontos: 650 }));
    expect(xp({ pontos: -1e15 })).toBe(xp({ pontos: -650 }));
    expect(xp({ pontos: -Number.MAX_VALUE })).toBe(xp({ pontos: -650 }));
    expect(xp({ pontos: 1e-12 })).toBe(xp({ pontos: 0 }));
  });

  it("erro claro para posição, fase ou modalidade inválidas", () => {
    for (const posicao of [0, 5, 1.5, -1, Number.NaN, "1"]) {
      expect(() => calcularXp(entrada({ posicao: posicao as Posicao }))).toThrow(/posição inválida/);
    }
    expect(() => calcularXp(entrada({ modalidade: "torneio_online_16", fase: "quartas" }))).toThrow(/não existe em torneio_online_16/);
    expect(() => calcularXp(entrada({ modalidade: "torneio_individual_16", fase: "quartas" }))).toThrow(/quartas/);
    expect(() => calcularXp(entrada({ modalidade: "tradicional_online", fase: "final" }))).toThrow(/não existe em tradicional_online/);
    expect(() => calcularXp(entrada({ fase: "oitavas" as Fase }))).toThrow(/fase/);
    expect(() => calcularXp(entrada({ modalidade: "ranqueada" as Modalidade }))).toThrow(/modalidade desconhecida/);
    expect(() => calcularXp(null as unknown as EntradaXp)).toThrow(/entrada ausente/);
    // A validação vale mesmo para a partida inelegível: dado impossível não vira "0 XP" silencioso.
    expect(() => calcularXp(entrada({ maosConcluidas: 3, posicao: 7 as Posicao }))).toThrow(/posição inválida/);
  });

  it("fases por modalidade: quartas só no 32; avulsa só inicial", () => {
    expect(fasesDaModalidade("torneio_online_32")).toEqual(["inicial", "quartas", "semifinal", "final"]);
    expect(fasesDaModalidade("torneio_individual_32")).toEqual(["inicial", "quartas", "semifinal", "final"]);
    expect(fasesDaModalidade("torneio_online_16")).toEqual(["inicial", "semifinal", "final"]);
    expect(fasesDaModalidade("torneio_individual_16")).toEqual(["inicial", "semifinal", "final"]);
    expect(fasesDaModalidade("tradicional_online")).toEqual(["inicial"]);
    expect(fasesDaModalidade("tradicional_individual")).toEqual(["inicial"]);
    expect(() => fasesDaModalidade("x" as Modalidade)).toThrow(/modalidade desconhecida/);
  });

  it("faixaDeXp: mínimo e máximo teóricos batem com a varredura", () => {
    expect(faixaDeXp("torneio_online_32")).toEqual({ min: 256, max: 864 });
    expect(faixaDeXp("tradicional_online")).toEqual({ min: 80, max: 180 });
    expect(faixaDeXp("tradicional_individual")).toEqual({ min: 40, max: 90 });
    for (const m of MODALIDADES) {
      let min = Infinity, max = -Infinity;
      for (const fase of fasesDaModalidade(m)) {
        for (const posicao of POSICOES) {
          for (const pontos of PONTOS) {
            const t = xp({ modalidade: m, fase, posicao, pontos });
            min = Math.min(min, t);
            max = Math.max(max, t);
          }
        }
      }
      expect(faixaDeXp(m)).toEqual({ min, max });
    }
  });
});

describe("regra 3 — soma exata, determinismo e configuração", () => {
  it("soma da decomposição = total, inteiro, ≥ 0, em toda modalidade × posição × fase × pontos (−1300..1300, passo 25)", () => {
    let casos = 0;
    for (const c of combinacoes()) {
      for (const pontos of PONTOS) {
        const r = calcularXp(entrada({ ...c, pontos }));
        expect(r.base + r.bonusClassificacao + r.bonusDesempenho + r.bonusFase).toBe(r.total);
        expect(Number.isInteger(r.total)).toBe(true);
        expect(r.total).toBeGreaterThanOrEqual(0);
        // a decomposição é exatamente a sequência do contrato
        const c1 = r.base + r.bonusClassificacao;
        const c2 = c1 + r.bonusDesempenho;
        expect(c1).toBe(Math.floor(r.base * r.fatores.classificacao + 0.5 + 1e-9));
        expect(c2).toBe(Math.floor(c1 * r.fatores.desempenho + 0.5 + 1e-9));
        casos++;
      }
    }
    // (4 fases × 2 + 3 fases × 2 + 1 × 2) × 4 posições × 105 pontos
    expect(casos).toBe(16 * 4 * 105);
  });

  it("determinístico: mesma entrada, mesma composição, e a entrada não é alterada", () => {
    const e = entrada({ modalidade: "torneio_online_32", posicao: 2, pontos: 175, fase: "quartas" });
    const copia = { ...e };
    const a = calcularXp(e);
    for (let i = 0; i < 50; i++) expect(calcularXp(e)).toEqual(a);
    expect(e).toEqual(copia);
  });

  it("configuração alternativa é respeitada e não altera a padrão", () => {
    const alt: ConfigXp = {
      ...CONFIG_XP_V3,
      bases: { ...CONFIG_XP_V3.bases, tradicional_online: 200 },
      fatorClassificacao: { 1: 2, 2: 1.5, 3: 1.2, 4: 1 },
      desempenho: { escala: 1300, amplitude: 0.5 },
      maosMinimas: 5,
    };
    // 200 × 2 = 400; fDes = 1 + 0,5 × (650/1300) = 1,25 → 500.
    expect(xp({ posicao: 1, pontos: 650 }, alt)).toBe(500);
    expect(xp({ posicao: 1, pontos: 650, maosConcluidas: 5 }, alt)).toBe(500);
    expect(xp({ posicao: 1, pontos: 650, maosConcluidas: 5 })).toBe(0);
    expect(xp({ posicao: 1, pontos: 650 })).toBe(180);
  });

  it("alternativa recomendada: só as bases mudam, a hierarquia estrita continua e a padrão fica intacta", () => {
    const { bases, ...resto } = CONFIG_XP_V3_RECOMENDADA;
    const { bases: basesV3, ...restoV3 } = CONFIG_XP_V3;
    expect(resto).toEqual(restoV3);
    expect(basesV3.torneio_online_32).toBe(320);
    expect(Object.isFrozen(CONFIG_XP_V3_RECOMENDADA)).toBe(true);
    for (let i = 0; i + 1 < MODALIDADES.length; i++) expect(bases[MODALIDADES[i]]).toBeGreaterThan(bases[MODALIDADES[i + 1]]);
    for (const fase of ["inicial", "quartas", "semifinal", "final"] as Fase[]) {
      const ordem = MODALIDADES.filter((m) => fasesDaModalidade(m).includes(fase));
      for (const posicao of POSICOES) {
        for (const pontos of PONTOS) {
          for (let i = 0; i + 1 < ordem.length; i++) {
            expect(xp({ modalidade: ordem[i], posicao, pontos, fase }, CONFIG_XP_V3_RECOMENDADA)).toBeGreaterThan(
              xp({ modalidade: ordem[i + 1], posicao, pontos, fase }, CONFIG_XP_V3_RECOMENDADA),
            );
          }
        }
      }
    }
    for (const c of combinacoes()) {
      for (const pontos of PONTOS) {
        const r = calcularXp(entrada({ ...c, pontos }), CONFIG_XP_V3_RECOMENDADA);
        expect(r.base + r.bonusClassificacao + r.bonusDesempenho + r.bonusFase).toBe(r.total);
        expect(r.total).toBeGreaterThan(0);
      }
    }
  });

  it("configuração com NaN, Infinity ou negativo é recusada (nunca vira XP NaN)", () => {
    const ruins: ConfigXp[] = [
      { ...CONFIG_XP_V3, bases: { ...CONFIG_XP_V3.bases, tradicional_online: Number.NaN } },
      { ...CONFIG_XP_V3, bases: { ...CONFIG_XP_V3.bases, tradicional_online: -100 } },
      { ...CONFIG_XP_V3, fatorFase: { ...CONFIG_XP_V3.fatorFase, inicial: Number.POSITIVE_INFINITY } },
      { ...CONFIG_XP_V3, desempenho: { escala: 0, amplitude: 0.2 } },
      { ...CONFIG_XP_V3, desempenho: { escala: 650, amplitude: -0.2 } },
    ];
    for (const cfg of ruins) expect(() => calcularXp(entrada(), cfg)).toThrow(/configuração inválida/);
  });

  it("amplitude acima de 1 não deixa o total negativo (piso em 0)", () => {
    const agressiva: ConfigXp = { ...CONFIG_XP_V3, desempenho: { escala: 650, amplitude: 3 } };
    const r = calcularXp(entrada({ posicao: 4, pontos: -1300 }), agressiva);
    expect(r.total).toBe(0);
    expect(r.base + r.bonusClassificacao + r.bonusDesempenho + r.bonusFase).toBe(0);
  });
});
