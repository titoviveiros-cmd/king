// A SEQUÊNCIA DE RECOMPENSA em markup estático: o que aparece, o que NÃO aparece e os textos que o jogador lê.
// (A animação, o "Pular" e as quatro resoluções são do Playwright: tests-xp-recompensa/.)
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { parse } from "node-html-parser";
import { DESBLOQUEAVEIS } from "../auth/cosmeticos.js";
import { progressoPelaCurva, xpParaNivel } from "../game/curvaDeNivel.js";
import type { RecompensaDaPartida } from "../game/recompensaDoXp.js";
import { LinhaDoRanking, RecompensaDaPartidaTela, RecompensaPendente, useEvolucaoNoRanking } from "./RecompensaDaPartida.js";
import { criarLeitorDeEvolucao } from "../auth/ranking.js";
import { montarHook, prepararAmbienteDeHook } from "../game/rodarHook.js";
import { montarSimulacao, xpAntesDoCenario, ATALHOS, type ParametrosDaSimulacao } from "./DemoDoXp.js";

const semMovimento = () => vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
afterEach(() => vi.unstubAllGlobals());

const P = (extra: Partial<ParametrosDaSimulacao> = {}): ParametrosDaSimulacao => ({
  modalidade: "tradicional_online", fase: "inicial", posicao: 1, pontos: 300, nivel: "sem-subir", estado: "creditado", reducaoDiaria: false, comRanking: false, ...extra,
});
const html = (r: RecompensaDaPartida, extra: { aviso?: string } = {}) => parse(renderToStaticMarkup(
  <RecompensaDaPartidaTela r={r} rotuloContinuar="Jogar novamente" onContinuar={() => undefined} onFechar={() => undefined} {...extra} />,
));

describe("com movimento reduzido: tudo de uma vez", () => {
  it("conta: classificação, XP, decomposição (só o que existe), nível, itens e próxima recompensa", () => {
    semMovimento();
    const r = montarSimulacao(P({ modalidade: "torneio_online_32", fase: "final", pontos: -120, nivel: "libera-item", reducaoDiaria: true }));
    const h = html(r);
    expect(h.querySelector(".rc-posicao")!.text).toBe("1º lugar");
    expect(h.querySelector(".rc-disputa")!.text).toContain("Torneio online 32 · Final");
    expect(h.querySelector(".rc-disputa")!.text).toContain("−120 pts");
    const linhas = h.querySelectorAll("[data-linha]").map((l) => l.getAttribute("data-linha"));
    expect(linhas).toEqual(["base", "classificacao", "desempenho", "fase", "reducao", "total"]);
    expect(h.querySelector('[data-linha="desempenho"]')!.classList.contains("neg")).toBe(true);
    expect(h.querySelector('[data-linha="reducao"] b')!.text).toMatch(/^−\d+$/);
    expect(h.querySelector('[data-linha="total"] b')!.text).toBe(String(r.composicao.total));
    expect(h.querySelector(".rc-ganho")!.text).toBe(`+${r.composicao.total} XP`);
    expect(h.querySelector(".rc-nivel-rotulo")!.text).toBe("Nível da conta");
    expect(h.querySelector('[data-testid="rc-itens"]')!.text).toContain(DESBLOQUEAVEIS[0].nome);
    expect(h.querySelector('[data-testid="rc-proxima"]')!.text).toContain("Próxima recompensa");
    expect(h.querySelector(".rc-continuar")!.text).toBe("Jogar novamente");
    expect(h.querySelector(".rc-pular")).toBeNull();                      // já acabou: não há o que pular
    expect(h.querySelector('[data-testid="rc-ranking"]')).toBeNull();     // SEM dado real, sem ranking
  });

  it("sem bônus de fase (partida avulsa) e sem redução, essas linhas NÃO existem", () => {
    semMovimento();
    const h = html(montarSimulacao(P()));
    expect(h.querySelectorAll("[data-linha]").map((l) => l.getAttribute("data-linha"))).toEqual(["base", "classificacao", "desempenho", "total"]);
  });

  it("RANKING só aparece com dado real", () => {
    semMovimento();
    const r = montarSimulacao(P({ comRanking: true }));
    expect(html(r).querySelector('[data-testid="rc-ranking"]')!.text).toContain("14º → 9º");
    expect(html({ ...r, ranking: null }).querySelector('[data-testid="rc-ranking"]')).toBeNull();
  });

  it("APARELHO: diz 'neste aparelho', avisa que não vai à conta e NÃO lista item algum, mesmo em nível alto", () => {
    semMovimento();
    const r = montarSimulacao(P({ modalidade: "torneio_individual_32", fase: "final", nivel: "libera-item" }));
    expect(r.origem).toBe("aparelho");
    expect(r.nivel.nivelDepois).toBeGreaterThan(r.nivel.nivelAntes); // subiu…
    const h = html(r);
    expect(h.querySelector('[data-testid="rc-itens"]')).toBeNull();   // …e mesmo assim nenhum item
    expect(h.querySelector(".rc-nivel-rotulo")!.text).toBe("Nível neste aparelho");
    expect(h.querySelector(".rc-ganho")!.parentNode.querySelector(".rc-rotulo")!.text).toBe("XP NESTE APARELHO");
    expect(h.querySelector('[data-testid="rc-nota-local"]')!.text).toContain("só neste aparelho");
    expect(h.querySelector('[data-testid="rc-proxima"]')!.text).toContain("Próximo nível neste aparelho");
    expect(h.querySelector('[data-testid="rc-ranking"]')).toBeNull();
  });

  it("o resumo falado (leitor de tela) traz o essencial e o botão é o destacado", () => {
    semMovimento();
    const r = montarSimulacao(P({ nivel: "sobe-1" }));
    const falado = html(r).querySelector(".rc-sr")!.text;
    expect(falado).toContain("1º lugar");
    expect(falado).toContain(`${r.composicao.total} XP`);
    expect(falado).toMatch(/subiu do nível \d+ para o nível \d+/);
    expect(renderToStaticMarkup(<RecompensaDaPartidaTela r={r} rotuloContinuar="Próxima fase" onContinuar={() => undefined} />)).toContain("Próxima fase");
  });
});

describe("sem pedir movimento reduzido: começa pela classificação", () => {
  it("na primeira etapa só a classificação existe (o XP e o resto entram pela linha do tempo)", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    const h = html(montarSimulacao(P()));
    expect(h.querySelector(".rc-posicao")).not.toBeNull();
    expect(h.querySelector(".rc-pular")).not.toBeNull();
    expect(h.querySelector(".rc-decomp")).toBeNull();
    expect(h.querySelector('[data-testid="rc-nivel"]')).toBeNull();
    expect(h.querySelector(".rc-ganho")!.text).toBe("+0 XP");
  });
});

describe("XP pendente: mensagem elegante, nenhum número de XP, nenhuma simulação", () => {
  it("'XP a confirmar' e só a classificação", () => {
    const h = parse(renderToStaticMarkup(
      <RecompensaPendente c={{ modalidade: "torneio_online_16", fase: "semifinal", posicao: 2, pontos: 80 }} rotuloContinuar="Próxima fase" onContinuar={() => undefined} />,
    ));
    expect(h.querySelector('[data-testid="rc-pendente"]')!.text).toContain("XP a confirmar");
    expect(h.querySelector(".rc-posicao")!.text).toBe("2º lugar");
    expect(h.querySelector(".rc-ganho")).toBeNull();
    expect(h.querySelector(".rc-decomp")).toBeNull();
    expect(h.querySelector('[data-testid="rc-pendente"]')!.text).not.toMatch(/\+\d|\d+ XP/);
    expect(h.querySelector(".rc-continuar")!.text).toBe("Próxima fase");
  });
});

describe("o simulador usa o motor real e fica coerente", () => {
  it("todo atalho gera uma recompensa cuja decomposição fecha", () => {
    for (const a of ATALHOS) {
      if (a.p.estado === "pendente") continue;
      const r = montarSimulacao(a.p);
      const c = r.composicao;
      expect(c.base + c.bonusClassificacao + c.bonusDesempenho + c.bonusFase - c.reducaoDiaria, a.id).toBe(c.total);
      expect(r.nivel.xpGanho).toBe(c.total);
      expect(r.nivel.xpTotal - r.nivel.xpNoNivel).toBe(xpParaNivel(r.nivel.nivelDepois));
    }
  });
  it("os cenários de nível fazem o que dizem", () => {
    const g = 150;
    expect(progressoPelaCurva(xpAntesDoCenario("sem-subir", g) + g).nivel).toBe(progressoPelaCurva(xpAntesDoCenario("sem-subir", g)).nivel);
    expect(progressoPelaCurva(xpAntesDoCenario("sobe-1", g) + g).nivel - progressoPelaCurva(xpAntesDoCenario("sobe-1", g)).nivel).toBe(1);
    expect(progressoPelaCurva(xpAntesDoCenario("sobe-varios", 297) + 297).nivel - progressoPelaCurva(xpAntesDoCenario("sobe-varios", 297)).nivel).toBeGreaterThanOrEqual(2);
    const antes = progressoPelaCurva(xpAntesDoCenario("libera-item", g)).nivel;
    expect(progressoPelaCurva(xpAntesDoCenario("libera-item", g) + g).nivel).toBeGreaterThanOrEqual(DESBLOQUEAVEIS[0].nivel);
    expect(antes).toBeLessThan(DESBLOQUEAVEIS[0].nivel);
  });
});

describe("EVOLUÇÃO NO RANKING (v2): só o real, só da conta", () => {
  const ver = (ranking: NonNullable<RecompensaDaPartida["ranking"]>) => parse(renderToStaticMarkup(<LinhaDoRanking ranking={ranking} />)).querySelector('[data-testid="rc-ranking"]')!;
  it("subiu: '6º → 4º ↑2'; entrou: 'entrou em 9º'; manteve: 'manteve 3º' — nunca uma queda", () => {
    expect(ver({ periodo: "semanal", antes: 6, depois: 4 }).text).toBe("Ranking semanal: 6º → 4º ↑2");
    expect(ver({ periodo: "semanal", antes: null, depois: 9 }).text).toBe("Ranking semanal: entrou em 9º");
    expect(ver({ periodo: "mensal", antes: 3, depois: 3 }).text).toBe("Ranking mensal: manteve 3º");
    expect(ver({ periodo: "historico", antes: 3, depois: 3 }).text).toContain("histórico");
  });

  it("XP LOCAL nunca mostra ranking, mesmo se alguém preencher o campo", () => {
    semMovimento();
    const r = montarSimulacao(P({ modalidade: "tradicional_individual" }));
    expect(r.origem).toBe("aparelho");
    expect(html({ ...r, ranking: { periodo: "semanal", antes: 9, depois: 2 } }).querySelector('[data-testid="rc-ranking"]')).toBeNull();
  });

  describe("o pedido ao banco (hook real, sem jsdom)", () => {
    const pedidos: number[] = [];
    const leitor = (resposta: unknown) => criarLeitorDeEvolucao(async () => ({ evolucao: async (n: number) => { pedidos.push(n); return { data: resposta, error: null }; } }));
    const OK = { semanal: { antes: 7, depois: 4 }, mensal: { antes: 12, depois: 10 }, historico: { antes: 40, depois: 39 } };
    const conta = (extra: Partial<RecompensaDaPartida> = {}): RecompensaDaPartida => ({ ...montarSimulacao(P()), lancamento: 321, ...extra });
    let desfazer: () => void = () => {};
    afterEach(() => { desfazer(); pedidos.length = 0; });

    it("crédito da conta com id: pede UMA vez e devolve a semana do lançamento", async () => {
      desfazer = prepararAmbienteDeHook();
      const h = await montarHook(({ r, l }: { r: RecompensaDaPartida; l: ReturnType<typeof leitor> }) => useEvolucaoNoRanking(r, l), { r: conta(), l: leitor(OK) });
      await h.deixarPassar(); await h.deixarPassar();
      expect(h.atual).toEqual({ periodo: "semanal", antes: 7, depois: 4 });
      expect(pedidos).toEqual([321]);
      await h.desmontar();
    });

    it.each([
      ["XP local (aparelho)", () => ({ ...conta(), origem: "aparelho" as const })],
      ["crédito sem id do ledger", () => { const r = conta(); delete r.lancamento; return r; }],
    ])("nada é pedido: %s", async (_, montar) => {
      desfazer = prepararAmbienteDeHook();
      const h = await montarHook(({ r, l }: { r: RecompensaDaPartida; l: ReturnType<typeof leitor> }) => useEvolucaoNoRanking(r, l), { r: montar(), l: leitor(OK) });
      await h.deixarPassar(); await h.deixarPassar();
      expect(h.atual).toBeNull();
      expect(pedidos).toEqual([]);
      await h.desmontar();
    });

    it("o banco não tem o dado (lançamento alheio, sem a v2, estranho): nada aparece", async () => {
      desfazer = prepararAmbienteDeHook();
      for (const resposta of [null, { semanal: { antes: 2, depois: 5 } }]) {
        const h = await montarHook(({ r, l }: { r: RecompensaDaPartida; l: ReturnType<typeof leitor> }) => useEvolucaoNoRanking(r, l), { r: conta(), l: leitor(resposta) });
        await h.deixarPassar(); await h.deixarPassar();
        expect(h.atual).toBeNull();
        await h.desmontar();
      }
    });
  });
});
