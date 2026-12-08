/**
 * RANKINGS DE XP — a camada de dados do cliente.
 *
 * O cliente só LÊ a RPC `ranking_xp` e confere a FORMA da resposta: qualquer coisa estranha (inclusive um UUID
 * em qualquer lugar) vira "indisponível"; sem sessão é "sem-conta" e nada é pedido ao banco; nada aqui escreve.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  criarLeitorDeEvolucao, criarLeitorDeRanking, lerEvolucaoDoLancamento, lerResposta, LIMITE_DO_RANKING, rotuloDoPeriodo,
  type PeriodoDoRanking, type PortaDoRanking,
} from "./ranking.js";

const semanal = () => ({
  periodo: "semanal",
  inicio: "2026-12-07T03:00:00+00:00",
  fim: "2026-12-14T03:00:00+00:00",
  limite: 50,
  total: 4,
  topo: [
    { posicao: 1, nome: "Ana", avatar: "fenix", nivel: 23, xp: 640 },
    { posicao: 2, nome: null, avatar: null, nivel: 3, xp: 300 },
    { posicao: 3, nome: "Bia", avatar: "leao", nivel: 1, xp: 120 },
  ],
  eu: { posicao: 4, nome: "Eu", avatar: "raposa", nivel: 3, xp: 90, faltam: 31, no_topo: false },
});
const UUID = "11111111-1111-4111-8111-111111111111";

describe("lerResposta — a forma da RPC", () => {
  it("aceita a resposta do banco e traduz o bloco do jogador", () => {
    const r = lerResposta(semanal(), "semanal")!;
    expect(r.topo.map((l) => [l.posicao, l.nome, l.avatar, l.nivel, l.xp])).toEqual([
      [1, "Ana", "fenix", 23, 640], [2, null, null, 3, 300], [3, "Bia", "leao", 1, 120]]);
    expect(r.eu).toEqual({ posicao: 4, nome: "Eu", avatar: "raposa", nivel: 3, xp: 90, faltam: 31, noTopo: false });
    expect([r.inicio, r.fim, r.total]).toEqual(["2026-12-07T03:00:00+00:00", "2026-12-14T03:00:00+00:00", 4]);
  });

  it("histórico: sem bordas; conta fora do ranking: posição e faltam nulos; sem bloco: eu nulo", () => {
    const h = { ...semanal(), periodo: "historico", inicio: null, fim: null, eu: { posicao: null, nome: null, avatar: null, nivel: 1, xp: 0, faltam: null, no_topo: false } };
    expect(lerResposta(h, "historico")!.eu).toEqual({ posicao: null, nome: null, avatar: null, nivel: 1, xp: 0, faltam: null, noTopo: false });
    expect(lerResposta({ ...semanal(), eu: null }, "semanal")!.eu).toBeNull();
    expect(lerResposta({ ...semanal(), topo: [], total: 0 }, "semanal")!.topo).toEqual([]);
  });

  it("UM UUID EM QUALQUER LUGAR derruba a resposta inteira (o banco nunca devolve identificador)", () => {
    expect(lerResposta({ ...semanal(), topo: [{ ...semanal().topo[0], player_id: UUID }, ...semanal().topo.slice(1)] }, "semanal")).toBeNull();
    expect(lerResposta({ ...semanal(), eu: { ...semanal().eu, id: UUID.toUpperCase() } }, "semanal")).toBeNull();
    expect(lerResposta({ ...semanal(), extra: { x: [UUID] } }, "semanal")).toBeNull();
  });

  it("campos extras sem UUID são DESCARTADOS (só os campos públicos chegam à tela)", () => {
    const r = lerResposta({ ...semanal(), topo: [{ ...semanal().topo[0], email: "ana@exemplo.test" }] , total: 1 }, "semanal")!;
    expect(Object.keys(r.topo[0]).sort()).toEqual(["avatar", "nivel", "nome", "posicao", "xp"]);
  });

  it("avatar fora do catálogo vira nulo; nome fora do limite de 14 reprova", () => {
    const r = lerResposta({ ...semanal(), topo: [{ ...semanal().topo[0], avatar: "<img src=x>" }], total: 1 }, "semanal")!;
    expect(r.topo[0].avatar).toBeNull();
    expect(lerResposta({ ...semanal(), topo: [{ ...semanal().topo[0], nome: "x".repeat(15) }], total: 1 }, "semanal")).toBeNull();
    expect(lerResposta({ ...semanal(), topo: [{ ...semanal().topo[0], nome: "" }], total: 1 }, "semanal")).toBeNull();
    // 14 CARACTERES com emoji (15 unidades UTF-16): o banco aceita (char_length), então a tela também — antes isso
    // derrubava o ranking inteiro para "indisponível" (08/12/2026)
    const comEmoji = "Rei da Mesa 1" + String.fromCodePoint(0x1f451);
    expect(lerResposta({ ...semanal(), topo: [{ ...semanal().topo[0], nome: comEmoji }], total: 1 }, "semanal")!.topo[0].nome).toBe(comEmoji);
    expect(lerResposta({ ...semanal(), topo: [{ ...semanal().topo[0], nome: comEmoji + "!" }], total: 1 }, "semanal")).toBeNull();
  });

  it.each([
    ["período trocado", (r: ReturnType<typeof semanal>) => ({ ...r, periodo: "mensal" })],
    ["posições com buraco", (r: ReturnType<typeof semanal>) => ({ ...r, topo: [r.topo[0], { ...r.topo[1], posicao: 3 }] })],
    ["XP zero no topo", (r: ReturnType<typeof semanal>) => ({ ...r, topo: [{ ...r.topo[0], xp: 0 }] })],
    ["XP fracionado", (r: ReturnType<typeof semanal>) => ({ ...r, topo: [{ ...r.topo[0], xp: 1.5 }] })],
    ["topo maior que o total", (r: ReturnType<typeof semanal>) => ({ ...r, total: 2 })],
    ["semanal sem bordas", (r: ReturnType<typeof semanal>) => ({ ...r, inicio: null })],
    ["bloco sem no_topo", (r: ReturnType<typeof semanal>) => ({ ...r, eu: { ...r.eu, no_topo: undefined } })],
    ["faltam zero", (r: ReturnType<typeof semanal>) => ({ ...r, eu: { ...r.eu, faltam: 0 } })],
    ["topo não é lista", (r: ReturnType<typeof semanal>) => ({ ...r, topo: {} })],
  ])("reprova: %s", (_, mudar) => {
    expect(lerResposta(mudar(semanal()), "semanal")).toBeNull();
  });
  it("reprova o que nem é objeto", () => {
    for (const x of [null, undefined, 1, "x", [], [semanal()]]) expect(lerResposta(x, "semanal")).toBeNull();
    expect(lerResposta({ ...semanal(), periodo: "historico" }, "historico")).toBeNull(); // histórico com bordas
  });
});

describe("criarLeitorDeRanking — estados", () => {
  const porta = (resposta: () => Promise<{ data: unknown; error: unknown }>, pedidos: Array<[PeriodoDoRanking, number]> = []): PortaDoRanking =>
    ({ ranking: async (p, l) => { pedidos.push([p, l]); return await resposta(); } });

  it("sem sessão: 'sem-conta' e NENHUM pedido ao banco", async () => {
    let abriu = false;
    const l = criarLeitorDeRanking(async () => { abriu = true; return null; }, () => false);
    expect(await l.ler("semanal")).toEqual({ estado: "sem-conta" });
    expect(abriu).toBe(false);
    expect(await criarLeitorDeRanking(async () => null).ler("semanal")).toEqual({ estado: "sem-conta" });
  });

  it("pede o período e o limite da tela; devolve o ranking conferido", async () => {
    const pedidos: Array<[PeriodoDoRanking, number]> = [];
    const l = criarLeitorDeRanking(async () => porta(async () => ({ data: semanal(), error: null }), pedidos));
    const r = await l.ler("semanal");
    expect(r.estado).toBe("ok");
    expect(pedidos).toEqual([["semanal", LIMITE_DO_RANKING]]);
    expect(LIMITE_DO_RANKING).toBeLessThanOrEqual(100);
  });

  it("erro do banco, exceção, resposta estranha ou período inválido: 'indisponivel'", async () => {
    expect(await criarLeitorDeRanking(async () => porta(async () => ({ data: null, error: { code: "PGRST202" } }))).ler("semanal")).toEqual({ estado: "indisponivel" });
    expect(await criarLeitorDeRanking(async () => porta(async () => { throw new Error("rede"); })).ler("mensal")).toEqual({ estado: "indisponivel" });
    expect(await criarLeitorDeRanking(async () => { throw new Error("sdk"); }).ler("mensal")).toEqual({ estado: "indisponivel" });
    expect(await criarLeitorDeRanking(async () => porta(async () => ({ data: { periodo: "semanal" }, error: null }))).ler("semanal")).toEqual({ estado: "indisponivel" });
    expect(await criarLeitorDeRanking(async () => porta(async () => ({ data: semanal(), error: null }))).ler("anual" as PeriodoDoRanking)).toEqual({ estado: "indisponivel" });
  });
});

describe("rótulo do período, no calendário de São Paulo", () => {
  it("semana de segunda a domingo; mês por extenso; histórico sem data", () => {
    expect(rotuloDoPeriodo({ periodo: "semanal", inicio: "2026-12-07T03:00:00Z", fim: "2026-12-14T03:00:00Z" })).toBe("07/12 a 13/12");
    expect(rotuloDoPeriodo({ periodo: "mensal", inicio: "2026-12-01T03:00:00Z", fim: "2027-01-01T03:00:00Z" })).toBe("Dezembro de 2026");
    expect(rotuloDoPeriodo({ periodo: "historico", inicio: null, fim: null })).toBe("Desde o começo");
  });
});

describe("o leitor real e a demonstração", () => {
  const fonte = readFileSync(new URL("./ranking.ts", import.meta.url), "utf8");
  const tela = readFileSync(new URL("../ui/Ranking.tsx", import.meta.url), "utf8");
  it("o leitor real só chama a RPC de leitura; nada escreve", () => {
    expect(fonte).toContain('c.rpc("ranking_xp", { periodo, limite })');
    expect(fonte).not.toMatch(/\.(insert|update|upsert|delete)\s*\(|\.from\(/);
    // só as três RPCs de LEITURA: a v1 (reserva), a v2 e a evolução de um crédito
    expect(fonte.match(/c\.rpc\("[a-z_0-9]+"/g)).toEqual(['c.rpc("ranking_xp"', 'c.rpc("ranking_xp_v2"', 'c.rpc("evolucao_do_lancamento"']);
  });
  it("os dados de exemplo só entram por um import() atrás de VITE_KING_DEMO_XP === \"1\" (fora do pacote de produção)", () => {
    expect(tela).toContain('const CARREGAR_DEMO = import.meta.env.VITE_KING_DEMO_XP === "1" ? () => import("./rankingDemo.js") : null;');
    expect(tela).not.toMatch(/from "\.\/rankingDemo\.js"/);
    expect(tela).not.toContain("DEMONSTRAÇÃO ·");
  });
});

// ══ v2 (08/12/2026): evolução real, recordes por modalidade, reserva na v1 e a evolução de um crédito ══════════
const v2 = () => ({
  ...semanal(),
  eu: { ...semanal().eu, evolucao: { antes: 6, agora: 4, subiu: 2 },
    recordes: [{ modalidade: "tradicional_online", lancamentos: 3, melhor_xp: 150, xp: 340, melhor_posicao: 1 },
      { modalidade: "torneio_individual_16", lancamentos: 1, melhor_xp: 72, xp: 72, melhor_posicao: 2 }] },
});

describe("lerResposta — os campos da v2", () => {
  it("traduz a evolução e os recordes (snake_case → camelCase); a v1 continua aceita sem eles", () => {
    const r = lerResposta(v2(), "semanal")!;
    expect(r.eu!.evolucao).toEqual({ antes: 6, agora: 4, subiu: 2 });
    expect(r.eu!.recordes).toEqual([
      { modalidade: "tradicional_online", lancamentos: 3, melhorXp: 150, xp: 340, melhorPosicao: 1 },
      { modalidade: "torneio_individual_16", lancamentos: 1, melhorXp: 72, xp: 72, melhorPosicao: 2 }]);
    const v1 = lerResposta(semanal(), "semanal")!;
    expect("evolucao" in v1.eu! || "recordes" in v1.eu!).toBe(false); // v1: AUSENTE (a tela mostra "—" e nada de recordes)
  });

  it("estreia (antes nulo) e sem base (evolução nula) são aceitos; caiu é negativo", () => {
    expect(lerResposta({ ...v2(), eu: { ...v2().eu, evolucao: { antes: null, agora: 4, subiu: null } } }, "semanal")!.eu!.evolucao).toEqual({ antes: null, agora: 4, subiu: null });
    expect(lerResposta({ ...v2(), eu: { ...v2().eu, evolucao: null } }, "semanal")!.eu!.evolucao).toBeNull();
    expect(lerResposta({ ...v2(), eu: { ...v2().eu, evolucao: { antes: 2, agora: 4, subiu: -2 } } }, "semanal")!.eu!.evolucao!.subiu).toBe(-2);
  });

  it.each([
    ["agora ≠ posição", { antes: 6, agora: 5, subiu: 1 }],
    ["subiu que não fecha", { antes: 6, agora: 4, subiu: 3 }],
    ["antes nulo com subiu", { antes: null, agora: 4, subiu: 1 }],
    ["antes zero", { antes: 0, agora: 4, subiu: -4 }],
    ["fracionado", { antes: 6.5, agora: 4, subiu: 2.5 }],
    ["não é objeto", "subiu 2"],
  ])("evolução estranha derruba a resposta: %s", (_, evolucao) => {
    expect(lerResposta({ ...v2(), eu: { ...v2().eu, evolucao } }, "semanal")).toBeNull();
  });
  it("evolução sem posição no período derruba a resposta", () => {
    expect(lerResposta({ ...v2(), eu: { ...v2().eu, posicao: null, faltam: null, evolucao: { antes: 1, agora: 1, subiu: 0 } } }, "semanal")).toBeNull();
  });

  it.each([
    ["modalidade desconhecida", { modalidade: "xp_local", lancamentos: 1, melhor_xp: 10, xp: 10, melhor_posicao: 1 }],
    ["melhor maior que a soma", { modalidade: "tradicional_online", lancamentos: 1, melhor_xp: 90, xp: 10, melhor_posicao: 1 }],
    ["posição 5", { modalidade: "tradicional_online", lancamentos: 1, melhor_xp: 10, xp: 10, melhor_posicao: 5 }],
    ["zero lançamentos", { modalidade: "tradicional_online", lancamentos: 0, melhor_xp: 0, xp: 0, melhor_posicao: 1 }],
  ])("recorde estranho derruba a resposta: %s", (_, x) => {
    expect(lerResposta({ ...v2(), eu: { ...v2().eu, recordes: [x] } }, "semanal")).toBeNull();
  });
  it("modalidade repetida, ou recordes que não são lista, derrubam a resposta", () => {
    const r = v2().eu.recordes[0];
    expect(lerResposta({ ...v2(), eu: { ...v2().eu, recordes: [r, r] } }, "semanal")).toBeNull();
    expect(lerResposta({ ...v2(), eu: { ...v2().eu, recordes: {} } }, "semanal")).toBeNull();
  });
});

describe("o leitor pede a v2 e só cai na v1 quando a v2 NÃO EXISTE no banco", () => {
  const portaDupla = (v2r: () => Promise<{ data: unknown; error: unknown }>, pedidos: string[]): PortaDoRanking => ({
    ranking: async (p) => { pedidos.push(`v1:${p}`); return { data: { ...semanal(), periodo: p }, error: null }; },
    rankingV2: async (p) => { pedidos.push(`v2:${p}`); return await v2r(); },
  });
  it("v2 no ar: só a v2", async () => {
    const pedidos: string[] = [];
    const r = await criarLeitorDeRanking(async () => portaDupla(async () => ({ data: v2(), error: null }), pedidos)).ler("semanal");
    expect(r.estado === "ok" && r.ranking.eu!.evolucao).toEqual({ antes: 6, agora: 4, subiu: 2 });
    expect(pedidos).toEqual(["v2:semanal"]);
  });
  it.each(["PGRST202", "42883"])("v2 ausente (%s): cai na v1, sem evolução nem recordes", async (code) => {
    const pedidos: string[] = [];
    const r = await criarLeitorDeRanking(async () => portaDupla(async () => ({ data: null, error: { code } }), pedidos)).ler("semanal");
    expect(r.estado).toBe("ok");
    expect(r.estado === "ok" && r.ranking.eu!.evolucao).toBeUndefined();
    expect(pedidos).toEqual(["v2:semanal", "v1:semanal"]);
  });
  it("outro erro da v2 (banco fora, permissão): 'indisponivel' e NENHUM pedido dobrado", async () => {
    const pedidos: string[] = [];
    const r = await criarLeitorDeRanking(async () => portaDupla(async () => ({ data: null, error: { code: "57014" } }), pedidos)).ler("semanal");
    expect(r).toEqual({ estado: "indisponivel" });
    expect(pedidos).toEqual(["v2:semanal"]);
  });
});

describe("a evolução de UM crédito (tela de recompensa)", () => {
  const ok = { semanal: { antes: 5, depois: 3 }, mensal: { antes: null, depois: 9 }, historico: { antes: 40, depois: 40 } };
  it("aceita antes/depois; estreia com antes nulo", () => {
    expect(lerEvolucaoDoLancamento(ok)).toEqual(ok);
  });
  it.each([
    ["depois pior que antes (um crédito não derruba)", { ...ok, semanal: { antes: 3, depois: 5 } }],
    ["sem um período", { semanal: ok.semanal, mensal: ok.mensal }],
    ["depois nulo", { ...ok, semanal: { antes: 3, depois: null } }],
    ["UUID", { ...ok, x: "11111111-1111-4111-8111-111111111111" }],
    ["nulo (lançamento alheio, zero ou inexistente)", null],
  ])("nada a mostrar: %s", (_, dado) => {
    expect(lerEvolucaoDoLancamento(dado)).toBeNull();
  });
  it("o leitor: id inválido ou sem sessão não pede nada; erro vira nulo", async () => {
    const pedidos: number[] = [];
    const porta = (r: { data: unknown; error: unknown }) => async () => ({ evolucao: async (n: number) => { pedidos.push(n); return r; } });
    expect(await criarLeitorDeEvolucao(porta({ data: ok, error: null })).ler(42)).toEqual(ok);
    expect(await criarLeitorDeEvolucao(porta({ data: ok, error: null })).ler(0)).toBeNull();
    expect(await criarLeitorDeEvolucao(porta({ data: ok, error: null })).ler(1.5)).toBeNull();
    expect(await criarLeitorDeEvolucao(porta({ data: ok, error: null }), () => false).ler(7)).toBeNull();
    expect(await criarLeitorDeEvolucao(porta({ data: null, error: { code: "PGRST202" } })).ler(43)).toBeNull();
    expect(await criarLeitorDeEvolucao(async () => { throw new Error("sdk"); }).ler(44)).toBeNull();
    expect(pedidos).toEqual([42, 43]);
  });
});
