// A RECOMPENSA (regra 3): a decomposição fecha com o motor nas 6 modalidades, só celebra o que o ledger confirmou,
// os itens vêm só do catálogo e só da conta, e o ranking nunca aparece sem dado.
import { describe, expect, it } from "vitest";
import { CONFIG_XP_ATIVA, MODALIDADES, POSICOES, calcularXp, fasesDaModalidade, type Modalidade, type Posicao } from "@king/engine";
import { DESBLOQUEAVEIS } from "../auth/cosmeticos.js";
import { lerComposicaoV3, type CreditoDaPartida, type LinhaDaComposicaoV3, type ProgressoDoJogador } from "../auth/progresso.js";
import { progressoPelaCurva, xpParaNivel } from "./curvaDeNivel.js";
import { resultadoDoCreditoV3, XP_MAXIMO_DA_REGRA_3 } from "./celebracaoDoXp.js";
import {
  comSinal, itensDaRecompensa, proximaRecompensa, recompensaDaConta, recompensaLocal, rotuloDaDisputa, subiuNaRecompensa,
} from "./recompensaDoXp.js";
import type { XpDaPartida } from "./xpDaPartida.js";
import { registrarXpLocal } from "./xpLocal.js";
import type { Armazenamento } from "./donoDosSaves.js";

const CONTA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

/** A linha que o servidor gravaria em `xp_composicao_v3` para esta entrada (o MESMO motor). */
function linha(modalidade: Modalidade, fase: ReturnType<typeof fasesDaModalidade>[number], posicao: Posicao, pontos: number, reducao = 0): { l: LinhaDaComposicaoV3; credito: number } {
  const c = calcularXp({ modalidade, maosConcluidas: 10, posicao, pontos, fase }, CONFIG_XP_ATIVA);
  return {
    credito: c.total - reducao,
    l: { partida_id: "x", modalidade, fase, posicao, pontos, base: c.base, bonus_classificacao: c.bonusClassificacao, bonus_desempenho: c.bonusDesempenho, bonus_fase: c.bonusFase, reducao_diaria: reducao, total: c.total - reducao, regra: 3 }, // o banco grava o CREDITADO em `total`
  };
}

function xpDe(modalidade: Modalidade, fase: ReturnType<typeof fasesDaModalidade>[number], posicao: Posicao, pontos: number, p: ProgressoDoJogador, extra: Partial<XpDaPartida> = {}, reducao = 0): XpDaPartida {
  const { l, credito } = linha(modalidade, fase, posicao, pontos, reducao);
  const v3 = lerComposicaoV3(l, credito)!;
  const c: CreditoDaPartida = { xpDelta: credito, posicao, lancamento: 10, composicaoV3: v3 };
  return { credito: c, progresso: p, ultimoLancamento: true, ...extra };
}
const prog = (xpTotal: number): ProgressoDoJogador => ({ ...progressoPelaCurva(xpTotal), playerId: CONTA });

describe("a decomposição fecha com o motor — 6 modalidades × fases × 4 posições", () => {
  it("base + bônus (− redução) = o crédito, em toda combinação; e o servidor-falso passa na leitura", () => {
    let n = 0;
    for (const m of MODALIDADES) for (const f of fasesDaModalidade(m)) for (const pos of POSICOES) for (const pts of [-650, -120, 0, 90, 650]) {
      const { l, credito } = linha(m, f, pos, pts);
      const v3 = lerComposicaoV3(l, credito);
      expect(v3, `${m}/${f}/${pos}/${pts}`).not.toBeNull();
      expect(v3!.base + v3!.bonusClassificacao + v3!.bonusDesempenho + v3!.bonusFase - v3!.reducaoDiaria).toBe(credito);
      n++;
    }
    expect(n).toBe((4 * 2 + 3 * 2 + 1 * 2 /* fases: 32→4, 16→3, avulsa→1 (×2 online/individual) */) * 4 * 5);
  });

  it("o bônus de desempenho pode ser NEGATIVO e o total fica ≥ 0", () => {
    const { l, credito } = linha("tradicional_online", "inicial", 4, -650);
    const v3 = lerComposicaoV3(l, credito)!;
    expect(v3.bonusDesempenho).toBeLessThan(0);
    expect(credito).toBeGreaterThanOrEqual(0);
    expect(comSinal(v3.bonusDesempenho)).toMatch(/^−\d+$/);
  });

  it("a redução diária entra: bruto − redução = crédito = `total` (a coluna do banco é o CREDITADO, não o bruto)", () => {
    const { l, credito } = linha("tradicional_online", "inicial", 1, 300, 60);
    const v3 = lerComposicaoV3(l, credito)!;
    expect(v3.reducaoDiaria).toBe(60);
    expect(v3.total).toBe(credito);
    expect(v3.bruto).toBe(credito + 60);
    expect(v3.base + v3.bonusClassificacao + v3.bonusDesempenho + v3.bonusFase - v3.reducaoDiaria).toBe(v3.total);
    expect(lerComposicaoV3({ ...l, total: credito + 60 }, credito)).toBeNull(); // `total` bruto com redução: não fecha com o ledger
    expect(lerComposicaoV3({ ...l, total: credito + 7 }, credito)).toBeNull();
  });

  it("a tela de recompensa mostra a decomposição que FECHA com o ledger (base + bônus − redução = creditado)", () => {
    const { l, credito } = linha("tradicional_online", "inicial", 2, 120, 41);
    const xp: XpDaPartida = { credito: { xpDelta: credito, posicao: 2, lancamento: 10, composicaoV3: lerComposicaoV3(l, credito)! }, progresso: prog(5_000), ultimoLancamento: true };
    const r = recompensaDaConta(xp, "partida:x")!;
    const c = r.composicao;
    expect(c.total).toBe(credito);
    expect(c.bruto - c.reducaoDiaria).toBe(c.total);
    expect(c.base + c.bonusClassificacao + c.bonusDesempenho + c.bonusFase).toBe(c.bruto);
    expect(r.nivel.xpGanho).toBe(credito);
  });

  it("composição adulterada ou incoerente é recusada (a tela não inventa conta)", () => {
    const { l, credito } = linha("torneio_online_32", "final", 1, 650);
    expect(lerComposicaoV3(l, credito)).not.toBeNull();
    expect(lerComposicaoV3(l, credito + 1)).toBeNull();                       // não fecha com o ledger
    expect(lerComposicaoV3({ ...l, bonus_fase: (l.bonus_fase as number) + 1 }, credito)).toBeNull();
    expect(lerComposicaoV3({ ...l, modalidade: "inventada" }, credito)).toBeNull();
    expect(lerComposicaoV3({ ...l, fase: "quartas", modalidade: "torneio_online_16" }, credito)).toBeNull(); // 16 não tem quartas
    expect(lerComposicaoV3({ ...l, posicao: 5 }, credito)).toBeNull();
    expect(lerComposicaoV3({ ...l, pontos: 1.5 }, credito)).toBeNull();
    expect(lerComposicaoV3({ ...l, base: -1 }, credito)).toBeNull();
    expect(lerComposicaoV3({ ...l, regra: 2 }, credito)).toBeNull();
    expect(lerComposicaoV3(null, credito)).toBeNull();
    expect(lerComposicaoV3({ ...l, base: "100" }, credito)).toBeNull();
  });
});

describe("recompensaDaConta — só o crédito do ledger", () => {
  it("monta a recompensa com a decomposição, o nível e a origem 'conta'", () => {
    const antes = progressoPelaCurva(100).xpTotal;
    const xp = xpDe("tradicional_online", "inicial", 1, 300, prog(antes + 0));
    const total = xp.credito.xpDelta;
    const depois = prog(antes + total);
    const r = recompensaDaConta({ ...xp, progresso: depois }, "partida:abc")!;
    expect(r.origem).toBe("conta");
    expect(r.composicao.total).toBe(total);
    expect(r.nivel.xpGanho).toBe(total);
    expect(r.nivel.xpTotal).toBe(depois.xpTotal);
    expect(r.ranking).toBeNull(); // sem dado real, sem ranking
    expect(rotuloDaDisputa(r)).toBe("Partida online");
  });

  it("SEM composição v3 (crédito da regra antiga) ou sem progresso relido ou sem conta: nada é celebrado", () => {
    const xp = xpDe("tradicional_online", "inicial", 1, 0, prog(500));
    expect(recompensaDaConta({ ...xp, credito: { ...xp.credito, composicaoV3: undefined } }, "r")).toBeNull();
    expect(recompensaDaConta({ ...xp, progresso: null }, "r")).toBeNull();
    expect(recompensaDaConta({ ...xp, progresso: { ...prog(500), playerId: undefined } }, "r")).toBeNull();
    expect(recompensaDaConta(null, "r")).toBeNull();
    expect(recompensaDaConta(xp, "")).toBeNull();
  });

  it("crédito zero ou além do teto de sanidade: nada a celebrar", () => {
    const xp = xpDe("tradicional_online", "inicial", 1, 0, prog(500));
    expect(resultadoDoCreditoV3({ ...xp, credito: { ...xp.credito, xpDelta: 0 } }, "r")).toBeNull();
    expect(resultadoDoCreditoV3({ ...xp, credito: { ...xp.credito, xpDelta: XP_MAXIMO_DA_REGRA_3 + 1 } }, "r")).toBeNull();
  });

  it("a subida de VÁRIOS níveis é atribuída só com a ordem oficial confirmada; sem ela, ganho exato + nível da conta", () => {
    const ganho = xpDe("torneio_online_32", "final", 1, 650, prog(0)).credito.xpDelta; // ≈297
    const antes = xpParaNivel(2) - 1;                                                   // 99: quase no nível 2
    const base = xpDe("torneio_online_32", "final", 1, 650, prog(antes + ganho));
    const com = recompensaDaConta(base, "mesa:t:3:0")!;
    expect(subiuNaRecompensa(com)).toBe(true);
    expect(com.nivel.nivelAntes).toBe(1);
    expect(com.nivel.nivelDepois).toBeGreaterThan(2);
    expect(com.nivel.atribuicao).toBe("partida");
    const sem = recompensaDaConta({ ...base, ultimoLancamento: false }, "mesa:t:3:0")!;
    expect(subiuNaRecompensa(sem)).toBe(false);
    expect(sem.nivel.atribuicao).toBe("conta");
    expect(sem.composicao.total).toBe(ganho);
  });

  it("ITENS: só os do catálogo existente que a subida liberou, e só para a conta", () => {
    const item = DESBLOQUEAVEIS[0]; // o primeiro do catálogo
    const ganho = xpDe("tradicional_online", "inicial", 1, 300, prog(0)).credito.xpDelta;
    const antes = xpParaNivel(item.nivel) - 1;
    const xp = xpDe("tradicional_online", "inicial", 1, 300, prog(antes + ganho));
    const r = recompensaDaConta(xp, "partida:x")!;
    const ids = itensDaRecompensa(r).map((i) => i.id);
    expect(ids).toContain(item.id);
    for (const i of itensDaRecompensa(r)) expect(DESBLOQUEAVEIS.some((d) => d.id === i.id)).toBe(true);
    for (const i of itensDaRecompensa(r)) expect(i.nivel).toBeGreaterThan(r.nivel.nivelAntes), expect(i.nivel).toBeLessThanOrEqual(r.nivel.nivelDepois);
    // sem subir: nenhum item
    const parado = recompensaDaConta(xpDe("tradicional_online", "inicial", 1, 300, prog(xpParaNivel(12) + 400)), "partida:y")!;
    expect(itensDaRecompensa(parado)).toEqual([]);
  });

  it("próxima recompensa: o próximo item do catálogo e quanto falta até o nível dele", () => {
    const xp = xpDe("tradicional_online", "inicial", 1, 300, prog(300));
    const r = recompensaDaConta(xp, "partida:z")!;
    const p = proximaRecompensa(r)!;
    expect(p.item).not.toBeNull();
    expect(p.item!.nivel).toBeGreaterThan(r.nivel.nivelDepois);
    expect(p.faltam).toBe(xpParaNivel(p.item!.nivel) - r.nivel.xpTotal);
  });
});

describe("recompensaLocal — só neste aparelho", () => {
  const mem = (): Armazenamento => { const d = new Map<string, string>(); return { getItem: (k) => d.get(k) ?? null, setItem: (k, v) => { d.set(k, v); }, removeItem: (k) => { d.delete(k); } }; };

  it("origem 'aparelho', decomposição do motor, nenhum item (nem com nível alto) e nenhum ranking", () => {
    const m = mem();
    for (let i = 0; i < 40; i++) registrarXpLocal({ id: `p${i}`, modalidade: "tradicional_individual", fase: "inicial", posicao: 1, pontos: 400, maosConcluidas: 10 }, m);
    const reg = registrarXpLocal({ id: "ultima", modalidade: "torneio_individual_32", fase: "final", posicao: 1, pontos: 650, maosConcluidas: 10 }, m);
    const r = recompensaLocal(reg)!;
    expect(r.origem).toBe("aparelho");
    expect(r.nivel.conta).toBe("aparelho");
    expect(r.nivel.nivelDepois).toBeGreaterThan(5); // nível local alto…
    expect(itensDaRecompensa(r)).toEqual([]);        // …e mesmo assim NENHUM item da conta
    expect(r.ranking).toBeNull();
    const p = proximaRecompensa(r)!;
    expect(p.item).toBeNull();
    expect(p.nivel).toBe(r.nivel.nivelDepois + 1);
    expect(r.composicao.base + r.composicao.bonusClassificacao + r.composicao.bonusDesempenho + r.composicao.bonusFase).toBe(r.composicao.total);
  });

  it("não elegível/indisponível: nenhuma recompensa", () => {
    expect(recompensaLocal({ tipo: "nao-elegivel" })).toBeNull();
    expect(recompensaLocal({ tipo: "indisponivel" })).toBeNull();
  });
});
