/**
 * A POLÍTICA DE XP POR MODALIDADE (proposta, desligada).
 *
 * Prova: (1) a ORDEM OBRIGATÓRIA vale em toda colocação, cheia e reduzida; (2) a tradicional continua
 * sendo a v2 do banco; (3) o torneio só paga encerrado, com participação elegível; (4) anti-farm e teto;
 * (5) desligada por padrão; e o verificador pega uma política que inverta ou empate a ordem.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  contaEfetiva, FAIXAS, faixaFinal, modalidadeDoTorneio, ORDEM_OBRIGATORIA, participacaoElegivel, POLITICA_PROVISORIA,
  politicaAtiva, violacoesDaOrdem, xpDaColocacao, xpDaPartida, xpDoTorneio,
  type FatosDaPartida, type FatosDoTorneioParaXp, type Politica,
} from "./politicaDeXp.js";

const P = (posicao: 1 | 2 | 3 | 4, extra: Partial<FatosDaPartida> = {}): FatosDaPartida =>
  ({ posicao, participou: true, sobreposta: false, anterioresNoDia: 0, capturouRei: false, ...extra });
/** Um torneio de 32 em que a conta venceu tudo: campeã. */
const campeao32 = (extra: Partial<FatosDoTorneioParaXp> = {}): FatosDoTorneioParaXp => ({
  status: "encerrado", modalidade: "torneio32_2h", totalDeFases: 4, abandonou: false,
  mesas: [0, 1, 2, 3].map((fase) => ({ fase, posicao: 1 as const, participou: true })), torneiosNoDia: 0, ...extra,
});
const campeao16 = (extra: Partial<FatosDoTorneioParaXp> = {}): FatosDoTorneioParaXp => ({
  status: "encerrado", modalidade: "torneio16_2h", totalDeFases: 3, abandonou: false,
  mesas: [0, 1, 2].map((fase) => ({ fase, posicao: 1 as const, participou: true })), torneiosNoDia: 0, ...extra,
});

describe("a ordem obrigatória", () => {
  it("é exatamente a pedida, do maior para o menor", () => {
    expect(ORDEM_OBRIGATORIA).toEqual(["torneio32_2h", "torneio16_2h", "torneio32_1h", "torneio16_1h", "tradicional_2h", "individual"]);
  });

  it("vale na política provisória em TODA colocação, com XP cheio e com a redução diária", () => {
    expect(violacoesDaOrdem(POLITICA_PROVISORIA)).toEqual([]);
  });

  it("O CASO QUE QUEBRAVA SOMANDO MESAS: campeão de 32 com 1 humano (4 mesas) < campeão de 16 com 2 humanos (3 mesas)", () => {
    const c32_1h = xpDoTorneio(campeao32({ modalidade: "torneio32_1h" })).liquido;
    const c16_2h = xpDoTorneio(campeao16()).liquido;
    expect(c16_2h).toBeGreaterThan(c32_1h);
  });

  it("os campeões das quatro modalidades de torneio, na ordem, e todos acima da vitória tradicional", () => {
    const valores = [
      xpDoTorneio(campeao32()).liquido,
      xpDoTorneio(campeao16()).liquido,
      xpDoTorneio(campeao32({ modalidade: "torneio32_1h" })).liquido,
      xpDoTorneio(campeao16({ modalidade: "torneio16_1h" })).liquido,
      xpDaPartida("tradicional_2h", P(1)),
      xpDaPartida("individual", P(1), { ...POLITICA_PROVISORIA, individualValidado: true }),
    ];
    expect(valores).toEqual([480, 420, 375, 330, 150, 75]);
  });

  it("o verificador PEGA uma política que inverte ou empata dois degraus", () => {
    const invertida: Politica = { ...POLITICA_PROVISORIA, base: { ...POLITICA_PROVISORIA.base, torneio16_1h: 260 } };
    expect(violacoesDaOrdem(invertida).length).toBeGreaterThan(0);
    const empatada: Politica = { ...POLITICA_PROVISORIA, base: { ...POLITICA_PROVISORIA.base, torneio32_1h: 221 } };
    expect(violacoesDaOrdem(empatada).some((e) => e.includes("torneio32_1h"))).toBe(true);
    const baixa: Politica = { ...POLITICA_PROVISORIA, base: { ...POLITICA_PROVISORIA.base, torneio16_1h: 190 } };
    expect(violacoesDaOrdem(baixa).some((e) => e.includes("primeira_fase"))).toBe(true); // 95 < 4º tradicional
  });
});

describe("a partida tradicional continua sendo a v2 (base 100)", () => {
  it("bruto 150/130/115/100, Rei −60, ÷4 da 7ª do dia, zero sem participação ou sobreposta", () => {
    expect([1, 2, 3, 4].map((p) => xpDaPartida("tradicional_2h", P(p as 1)))).toEqual([150, 130, 115, 100]);
    expect(xpDaPartida("tradicional_2h", P(1, { capturouRei: true }))).toBe(90);
    expect(xpDaPartida("tradicional_2h", P(1, { anterioresNoDia: 6 }))).toBe(37);
    expect(xpDaPartida("tradicional_2h", P(4, { capturouRei: true, anterioresNoDia: 6 }))).toBe(10);
    expect(xpDaPartida("tradicional_2h", P(1, { participou: false }))).toBe(0);
    expect(xpDaPartida("tradicional_2h", P(1, { sobreposta: true }))).toBe(0);
  });

  it("os números batem com a função do BANCO (xp_da_regra_v2)", () => {
    const sql = readFileSync(new URL("../../../../supabase/migrations/20261121120000_xp_penalidade_rei.sql", import.meta.url), "utf8");
    expect(sql).toContain("100 + case p_posicao when 1 then 50 when 2 then 30 when 3 then 15 else 0 end");
    expect(sql).toContain("case when p_capturou_rei and b.bruto > 0 then 60 else 0 end");
    expect(sql).toContain("case when p_anteriores_no_dia >= 6 then 4 else 1 end");
  });

  it("D5 — jogo individual: base 50 prevista, mas DESATIVADO (resultado do cliente) → 0", () => {
    expect(POLITICA_PROVISORIA.base.individual).toBe(50);
    expect(POLITICA_PROVISORIA.individualValidado).toBe(false);
    for (const p of [1, 2, 3, 4] as const) expect(xpDaPartida("individual", P(p))).toBe(0);
  });

  it("D5 — no dia em que for validado pelo servidor: 75/65/57/50, sempre abaixo da tradicional", () => {
    const validado = { ...POLITICA_PROVISORIA, individualValidado: true };
    expect([1, 2, 3, 4].map((p) => xpDaPartida("individual", P(p as 1), validado))).toEqual([75, 65, 57, 50]);
    expect(xpDaPartida("individual", P(4, { anterioresNoDia: 6 }), validado)).toBe(12);
  });
});

describe("o torneio", () => {
  it("a faixa final sai da ÚLTIMA mesa: final = 1º–4º; antes dela, a fase em que caiu", () => {
    expect(faixaFinal(4, { fase: 3, posicao: 2 })).toBe(2);
    expect(faixaFinal(4, { fase: 2, posicao: 3 })).toBe("semifinal");
    expect(faixaFinal(4, { fase: 1, posicao: 4 })).toBe("quartas");
    expect(faixaFinal(4, { fase: 0, posicao: 3 })).toBe("primeira_fase");
    expect(faixaFinal(3, { fase: 1, posicao: 3 })).toBe("semifinal");
    expect(faixaFinal(3, { fase: 0, posicao: 4 })).toBe("primeira_fase");
  });

  it("tabela de exemplo (32 com 2 humanos): 480 · 416 · 368 · 320 · semifinal 256 · quartas 208 · 1ª fase 160", () => {
    expect(FAIXAS.map((f) => xpDaColocacao("torneio32_2h", f))).toEqual([480, 416, 368, 320, 256, 208, 160]);
  });

  it("dentro da modalidade, desempenho melhor rende mais (faixas estritamente decrescentes)", () => {
    for (const m of ORDEM_OBRIGATORIA.filter((x) => x.startsWith("torneio"))) {
      const v = FAIXAS.map((f) => xpDaColocacao(m, f));
      for (let i = 0; i + 1 < v.length; i++) expect(v[i]).toBeGreaterThan(v[i + 1]);
    }
  });

  it("só paga ENCERRADO: interrompido, em andamento ou lobby = zero", () => {
    for (const status of ["interrompido", "andamento", "lobby"] as const) {
      expect(xpDoTorneio(campeao32({ status }))).toMatchObject({ liquido: 0, motivoZero: "nao_encerrado" });
    }
  });

  it("D3 — 3 ou mais humanos contam como \"2 ou mais\"; 1 humano tem modalidade própria; 0 humanos, nenhuma", () => {
    expect(modalidadeDoTorneio("copa32", 3)).toBe("torneio32_2h");
    expect(modalidadeDoTorneio("mini16", 16)).toBe("torneio16_2h");
    expect(modalidadeDoTorneio("copa32", 2)).toBe("torneio32_2h");
    expect(modalidadeDoTorneio("mini16", 1)).toBe("torneio16_1h");
    expect(modalidadeDoTorneio("mini16", 0)).toBeNull();
    expect(xpDoTorneio(campeao32({ modalidade: null }))).toMatchObject({ liquido: 0, motivoZero: "sem_modalidade" });
  });

  it("participação elegível: a última mesa jogada de verdade e ao menos metade das mesas", () => {
    const m = (...p: boolean[]) => p.map((participou, fase) => ({ fase, posicao: 1 as const, participou }));
    expect(participacaoElegivel(m(true, true, true, true))).toBe(true);
    expect(participacaoElegivel(m(false, true, false, true))).toBe(true);
    expect(participacaoElegivel(m(true, true, true, false))).toBe(false); // final assistida
    expect(participacaoElegivel(m(false, false, false, true))).toBe(false); // só a final
    expect(participacaoElegivel([])).toBe(false);
    expect(xpDoTorneio(campeao32({ mesas: m(true, true, true, false) }))).toMatchObject({ liquido: 0, motivoZero: "sem_participacao" });
  });

  it("abandono definitivo = zero, mesmo campeão; só `false` explícito libera (ausente, nulo ou texto = zero)", () => {
    expect(xpDoTorneio(campeao32({ abandonou: true }))).toMatchObject({ liquido: 0, motivoZero: "abandonou" });
    for (const ruim of [undefined, null, "false", 0]) {
      expect(xpDoTorneio(campeao32({ abandonou: ruim as unknown as boolean }))).toMatchObject({ liquido: 0, motivoZero: "abandonou" });
    }
  });

  it("humano efetivo: uma mesa coerente jogada de verdade basta; nenhuma, incoerente ou mal tipada = não conta", () => {
    const ms = (...x: [number, number, unknown][]) => x.map(([fase, posicao, participou]) => ({ fase, posicao, participou })) as FatosDoTorneioParaXp["mesas"];
    expect(contaEfetiva(3, ms([0, 3, true]))).toBe(true);
    expect(contaEfetiva(3, ms([0, 1, true], [1, 4, false]))).toBe(true); // jogou a 1ª e saiu: conta
    expect(contaEfetiva(3, ms([0, 1, false], [1, 4, true]))).toBe(true);
    expect(contaEfetiva(3, ms([0, 3, false]))).toBe(false); // só entrou
    expect(contaEfetiva(3, ms([0, 1, false], [1, 1, false], [2, 1, false]))).toBe(false); // o servidor jogou tudo
    for (const ruim of [ms(), ms([0, 3, null]), ms([0, 3, "true"]), ms([0, 3, 1]), ms([1, 3, true]), ms([0, 1, true]), ms([0, 3, true], [1, 3, true])]) {
      expect(contaEfetiva(3, ruim)).toBe(false);
    }
  });

  it("FRAUDE — perder a 1ª mesa de propósito vale o mesmo para o cúmplice que jogá-la e abandonar, e ainda paga a 2ª conta", () => {
    // Por isso tirar quem abandona da contagem NÃO fecharia a fraude, e puniria quem ficou.
    const umaMesa = [{ fase: 0, posicao: 3 as const, participou: true }];
    const abandonoTardio = [{ fase: 0, posicao: 1 as const, participou: true }, { fase: 1, posicao: 4 as const, participou: false }];
    expect([contaEfetiva(3, umaMesa), contaEfetiva(3, abandonoTardio)]).toEqual([true, true]); // o cúmplice ganha igual
    expect(xpDoTorneio(campeao16({ mesas: umaMesa })).liquido).toBe(140);
    expect(xpDoTorneio(campeao16({ mesas: abandonoTardio, abandonou: true })).liquido).toBe(0);
    // o ganho do cúmplice campeão: 330 → 420 (16) e 375 → 480 (32)
    expect([xpDoTorneio(campeao16({ modalidade: "torneio16_1h" })).liquido, xpDoTorneio(campeao16()).liquido]).toEqual([330, 420]);
    expect([xpDoTorneio(campeao32({ modalidade: "torneio32_1h" })).liquido, xpDoTorneio(campeao32()).liquido]).toEqual([375, 480]);
  });

  it("anti-farm: 1 humano tem 2 torneios cheios por dia, 2 humanos têm 3; dali em diante ÷4", () => {
    const um = (torneiosNoDia: number) => xpDoTorneio(campeao16({ modalidade: "torneio16_1h", torneiosNoDia })).liquido;
    expect([um(0), um(1), um(2)]).toEqual([330, 330, 82]);
    const dois = (torneiosNoDia: number) => xpDoTorneio(campeao32({ torneiosNoDia })).liquido;
    expect([dois(2), dois(3)]).toEqual([480, 120]);
  });

  it("teto por torneio: nunca passa de 500, mesmo com uma base mais generosa", () => {
    const generosa: Politica = { ...POLITICA_PROVISORIA, base: { ...POLITICA_PROVISORIA.base, torneio32_2h: 900 } };
    expect(xpDoTorneio(campeao32(), generosa).liquido).toBe(500);
  });
});

describe("FAIL-SAFE: dado ausente, nulo, mal tipado ou incoerente nunca rende XP", () => {
  const base = campeao32();
  const com = (mesas: unknown[]) => xpDoTorneio({ ...base, mesas: mesas as FatosDoTorneioParaXp["mesas"] });
  const ok = (fase: number, posicao: number, participou: unknown = true) => ({ fase, posicao, participou });

  it("o caso coerente rende (controle)", () => {
    expect(com([ok(0, 1), ok(1, 1), ok(2, 1), ok(3, 1)]).liquido).toBe(480);
  });

  it.each([
    ["participou nulo na última", [ok(0, 1), ok(1, 1), ok(2, 1), ok(3, 1, null)]],
    ["participou ausente", [ok(0, 1), ok(1, 1), ok(2, 1), { fase: 3, posicao: 1 }]],
    ["participou não booleano", [ok(0, 1), ok(1, 1), ok(2, 1), ok(3, 1, "sim")]],
    ["lista vazia", []],
    ["fase ausente", [ok(0, 1), { posicao: 1, participou: true }]],
    ["fases fora de ordem", [ok(1, 1), ok(0, 1)]],
    ["fase pulada", [ok(0, 1), ok(2, 3)]],
    ["posição 0", [ok(0, 0)]],
    ["posição 5", [ok(0, 5)]],
    ["posição fracionária", [ok(0, 3.5)]],
    ["mais mesas que fases", [ok(0, 1), ok(1, 1), ok(2, 1), ok(3, 1), ok(4, 1)]],
    ["3º antes da final e seguiu jogando", [ok(0, 3), ok(1, 1)]],
    ["1º antes da final e parou (teria avançado)", [ok(0, 1)]],
    ["mesa nula", [null]],
  ])("%s → 0", (_nome, mesas) => {
    const x = com(mesas as unknown[]);
    expect(x.liquido).toBe(0);
    expect(x.motivoZero).toBe("incoerente");
  });

  it("torneiosNoDia negativo ou fracionário → 0", () => {
    expect(xpDoTorneio({ ...base, torneiosNoDia: -1 }).liquido).toBe(0);
    expect(xpDoTorneio({ ...base, torneiosNoDia: 0.5 }).liquido).toBe(0);
  });
});

describe("desligada por padrão", () => {
  it("não aprovada: não liga nem com a variável de ambiente", () => {
    expect(POLITICA_PROVISORIA.aprovada).toBe(false);
    expect(politicaAtiva(POLITICA_PROVISORIA, { KING_XP_PROPORCIONAL: "1" })).toBe(false);
  });

  it("aprovada: só liga com KING_XP_PROPORCIONAL=1", () => {
    const aprovada = { ...POLITICA_PROVISORIA, aprovada: true };
    expect(politicaAtiva(aprovada, {})).toBe(false);
    expect(politicaAtiva(aprovada, { KING_XP_PROPORCIONAL: "true" })).toBe(false);
    expect(politicaAtiva(aprovada, { KING_XP_PROPORCIONAL: "1" })).toBe(true);
  });

  it("a mesa de torneio continua SEM crédito de partida; o torneio só credita com a política ligada", () => {
    const kingRoom = readFileSync(new URL("../rooms/KingRoom.ts", import.meta.url), "utf8");
    expect(kingRoom).toContain("if (this.#torneio) return this.#reportarAoTorneio();");
    expect(kingRoom).not.toContain("politicaDeXp");
    const torneioRoom = readFileSync(new URL("../rooms/TorneioRoom.ts", import.meta.url), "utf8");
    expect(torneioRoom).toMatch(/function creditarTorneioSeLigado\(t: TorneioOnline\): boolean \{\s*if \(!politicaAtiva\(\)\) return true;/);
    expect(torneioRoom.match(/torneioEncerrado/g)).toHaveLength(1); // um caminho só para o crédito
  });
});
