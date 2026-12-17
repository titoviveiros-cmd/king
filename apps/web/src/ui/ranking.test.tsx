/**
 * A TELA RANKING — estados (carregando, sem conta, indisponível, vazio, cheio), destaque do pódio, linha fixa do
 * próprio jogador e a separação XP (progressão) × Pontos (recordes).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { parse } from "node-html-parser";
import { ConteudoDoAparelho, ConteudoDoPeriodo, Ranking, SeuNomeNoRanking, textoDaEvolucao } from "./Ranking.js";
import { criarGravadorDoPerfil } from "../auth/perfilDoRanking.js";
import { lerResposta, type LeituraDoRanking, type Ranking as DadosDoRanking } from "../auth/ranking.js";
import { rankingLocalDeDemonstracao, respostaDeDemonstracao } from "./rankingDemo.js";
import type { LeituraDoRankingLocal } from "../game/rankingLocal.js";

const noop = () => {};
class Armazenamento {
  dados = new Map<string, string>();
  getItem(k: string) { return this.dados.get(k) ?? null; }
  setItem(k: string, v: string) { this.dados.set(k, String(v)); }
  removeItem(k: string) { this.dados.delete(k); }
}
beforeEach(() => { (globalThis as { localStorage?: unknown }).localStorage = new Armazenamento(); });
afterEach(() => { delete (globalThis as { localStorage?: unknown }).localStorage; });

const dados = (eu: DadosDoRanking["eu"], topo = 5): DadosDoRanking => ({
  periodo: "semanal", inicio: "2026-12-07T03:00:00Z", fim: "2026-12-14T03:00:00Z", total: 9,
  topo: Array.from({ length: topo }, (_, i) => ({ posicao: i + 1, nome: i === 1 ? null : `J${i + 1}`, avatar: i === 0 ? "fenix" as const : null, nivel: 10 - i, xp: 500 - i * 50 })),
  eu,
});
const ver = (leitura: LeituraDoRanking | undefined) => parse(renderToStaticMarkup(<ConteudoDoPeriodo periodo="semanal" leitura={leitura} onTentar={noop} />));

describe("a lista do período", () => {
  it("pódio: ouro, prata e bronze nos três primeiros; coroa só no 1º; nome nulo vira 'Jogador'; XP com milhar", () => {
    const r = ver({ estado: "ok", ranking: dados(null) });
    const linhas = r.querySelectorAll(".rk-lista .rk-linha");
    expect(linhas.map((l) => ["ouro", "prata", "bronze"].find((c) => l.classList.contains(c)) ?? "")).toEqual(["ouro", "prata", "bronze", "", ""]);
    expect(linhas.map((l) => l.querySelectorAll(".rk-coroa").length)).toEqual([1, 0, 0, 0, 0]);
    expect(linhas.map((l) => l.querySelector(".rk-nome")!.text)).toEqual(["J1", "Jogador", "J3", "J4", "J5"]);
    expect(linhas[0].querySelector(".rk-nivel")!.text).toBe("Nível 10");
    expect(linhas[0].querySelector(".rk-xp")!.text).toBe("500 XP");
    expect(linhas[0].querySelector(".rk-rosto img")).not.toBeNull(); // a arte da Fênix
    expect(linhas[1].querySelector(".rk-rosto")!.text).toBe("?");
    expect(r.querySelector(".rk-periodo")!.text).toContain("07/12 a 13/12");
    expect(r.querySelector(".rk-total")!.text).toBe("9 jogadores");
    expect(r.querySelector(".rk-eu")).toBeNull();
  });

  it("FORA DO TOPO: a linha fixa diz a posição, o XP e quanto falta para passar o próximo", () => {
    const r = ver({ estado: "ok", ranking: dados({ posicao: 27, nome: "Eu", avatar: "raposa", nivel: 4, xp: 90, faltam: 15, noTopo: false }) });
    const eu = r.querySelector(".rk-eu")!;
    expect(eu.querySelector(".rk-pos")!.text).toBe("27º");
    expect(eu.querySelector(".rk-falta")!.text).toBe("Faltam 15 XP para passar o 26º");
    expect(eu.querySelector(".rk-xp")!.text).toBe("90 XP");
    expect(r.querySelectorAll(".rk-linha.minha")).toHaveLength(0);
  });

  it("CONCORDÂNCIA: 'Falta 1 XP' no singular, 'Faltam 2 XP' no plural", () => {
    const com = (faltam: number) => ver({ estado: "ok", ranking: dados({ posicao: 27, nome: "Eu", avatar: "raposa", nivel: 4, xp: 90, faltam, noTopo: false }) });
    expect(com(1).querySelector(".rk-eu .rk-falta")!.text).toBe("Falta 1 XP para passar o 26º");
    expect(com(2).querySelector(".rk-eu .rk-falta")!.text).toBe("Faltam 2 XP para passar o 26º");
  });

  it("NO TOPO: a própria linha é destacada; o 1º lidera; sem XP na semana, explica como entrar", () => {
    const r = ver({ estado: "ok", ranking: dados({ posicao: 3, nome: "J3", avatar: null, nivel: 8, xp: 400, faltam: 51, noTopo: true }) });
    expect(r.querySelectorAll(".rk-linha.minha").map((l) => l.querySelector(".rk-pos")!.text)).toEqual(["3º"]);
    expect(r.querySelector(".rk-eu .rk-falta")!.text).toBe("Faltam 51 XP para passar o 2º");
    const lider = ver({ estado: "ok", ranking: dados({ posicao: 1, nome: "J1", avatar: "fenix", nivel: 10, xp: 500, faltam: null, noTopo: true }) });
    expect(lider.querySelector(".rk-eu .rk-falta")!.text).toContain("Você lidera");
    const fora = ver({ estado: "ok", ranking: dados({ posicao: null, nome: null, avatar: null, nivel: 1, xp: 0, faltam: null, noTopo: false }) });
    expect(fora.querySelector(".rk-eu .rk-pos")!.text).toBe("—");
    expect(fora.querySelector(".rk-eu .rk-falta")!.text).toContain("Sem XP nesta semana");
  });

  it("VAZIO: 'seja o primeiro da semana' — e o próprio bloco continua aparecendo", () => {
    const r = ver({ estado: "ok", ranking: { ...dados({ posicao: null, nome: null, avatar: null, nivel: 1, xp: 0, faltam: null, noTopo: false }, 0), total: 0 } });
    expect(r.querySelector(".rk-vazio")!.text).toContain("Seja o primeiro da semana");
    expect(r.querySelector(".rk-lista")).toBeNull();
    expect(r.querySelector(".rk-eu")).not.toBeNull();
    expect(r.querySelector(".rk-total")).toBeNull();
  });

  it("CARREGANDO, SEM CONTA e INDISPONÍVEL: cada um explica, e nenhum mostra número", () => {
    const carregando = ver(undefined);
    expect(carregando.querySelector("[aria-busy=true]")).not.toBeNull();
    expect(carregando.text).toContain("Carregando ranking");
    const semConta = ver({ estado: "sem-conta" });
    expect(semConta.text).toContain("partidas online");
    expect(semConta.text).toContain("conta de convidado");
    const fora = ver({ estado: "indisponivel" });
    expect(fora.text).toContain("indisponível");
    expect(fora.querySelector(".rk-tentar")!.text).toBe("Tentar de novo");
    for (const r of [carregando, semConta, fora]) expect(r.text).not.toMatch(/\d+ XP/);
  });
});

describe("a moldura", () => {
  const tela = (aba?: "semanal" | "mensal" | "aparelho" | "recordes") => parse(renderToStaticMarkup(
    <Ranking progresso={null} leitor={null} leitorDeRecordes={null} onFechar={noop} abaInicial={aba} />));

  it("três abas em dois grupos rotulados — XP (Online, Neste aparelho) e Pontos (Meus recordes) — e o seletor de período", () => {
    const r = tela();
    expect(r.querySelectorAll(".rk-grupo.xp [role=tab]").map((b) => b.text)).toEqual(["Online", "Neste aparelho"]);
    expect(r.querySelectorAll(".rk-grupo.pontos [role=tab]").map((b) => b.text)).toEqual(["Meus recordes"]);
    expect(r.querySelector(".rk-grupo.xp small")!.text).toBe("XP");
    expect(r.querySelector(".rk-grupo.pontos small")!.text).toBe("Pontos");
    expect(r.querySelector("[role=tab][aria-selected=true]")!.text).toBe("Online");
    expect(r.querySelectorAll(".rk-periodos [role=radio]").map((b) => [b.text, b.getAttribute("aria-checked")])).toEqual([
      ["Semanal", "true"], ["Mensal", "false"], ["Histórico", "false"]]);
    expect(r.querySelector("[role=tabpanel]")!.classList.contains("xp")).toBe(true);
    expect(r.querySelector(".rk-demo")).toBeNull(); // sem o build de teste, nunca a faixa de demonstração
    expect(tela("mensal").querySelector(".rk-periodos [aria-checked=true]")!.text).toBe("Mensal");
    const ap = tela("aparelho");
    expect(ap.querySelector("[role=tab][aria-selected=true]")!.text).toBe("Neste aparelho");
    expect(ap.querySelector(".rk-periodos")).not.toBeNull();
    expect(tela("recordes").querySelector(".rk-periodos")).toBeNull(); // pontos: sem período
  });

  it("a aba 'Meus recordes' é o conteúdo da tela 🏆, com o Top 3 deste aparelho", () => {
    const r = tela("recordes");
    expect(r.querySelector("[role=tabpanel]")!.classList.contains("pontos")).toBe(true);
    expect(r.querySelector(".rec-lista .rec-recordes")).not.toBeNull();
    expect(r.querySelector(".rec-recordes .rec-vazio")!.text).toContain("Nenhum recorde solo ainda");
  });
});

describe("'Seu nome no ranking' (opt-in)", () => {
  const gravador = criarGravadorDoPerfil(async () => null);
  const eu = (nome: string | null) => ({ posicao: 2, nome, avatar: null, nivel: 3, xp: 90, faltam: 5, noTopo: true });
  const ver = (nome: string | null) => parse(renderToStaticMarkup(
    <SeuNomeNoRanking eu={eu(nome)} nivel={3} playerId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" gravador={gravador} onSalvo={noop} />));

  it("FECHADO por padrão: só o convite; nada de campo, nada gravado sem abrir e salvar", () => {
    const r = ver(null);
    expect(r.querySelector("[data-testid=rk-meu-nome-abrir]")!.text).toContain("Mostrar seu nome no ranking");
    expect(r.querySelector("input")).toBeNull();
    expect(ver("Ana").querySelector("[data-testid=rk-meu-nome-abrir]")!.text).toContain("Editar seu nome no ranking");
  });

  it("sem gravador (publicação sem identidade) ou sem leitura do banco: a moldura não mostra o convite", () => {
    const r = parse(renderToStaticMarkup(<Ranking progresso={null} leitor={null} leitorDeRecordes={null} onFechar={noop} gravadorDoPerfil={gravador} />));
    expect(r.querySelector("[data-testid=rk-meu-nome-abrir]")).toBeNull();
  });
});

describe("a demonstração passa pelo MESMO validador da produção", () => {
  it.each(["semanal", "mensal", "historico"] as const)("%s", (p) => {
    const r = lerResposta(respostaDeDemonstracao(p, new Date("2026-12-09T15:00:00Z")), p)!;
    expect(r).not.toBeNull();
    expect(r.topo.every((l) => l.nome === null || l.nome.startsWith("Exemplo"))).toBe(true);
    if (p === "semanal") expect([r.inicio, r.fim]).toEqual(["2026-12-07T03:00:00.000Z", "2026-12-14T03:00:00.000Z"]);
    if (p === "mensal") expect([r.inicio, r.fim]).toEqual(["2026-12-01T03:00:00.000Z", "2027-01-01T03:00:00.000Z"]);
  });
});

describe("v2: evolução, distância e recordes por modalidade (online)", () => {
  const comV2 = (evolucao: unknown, recordes: unknown = []) => lerResposta({
    periodo: "semanal", inicio: "2026-12-07T03:00:00Z", fim: "2026-12-14T03:00:00Z", limite: 50, total: 9,
    topo: [{ posicao: 1, nome: "Ana", avatar: null, nivel: 9, xp: 400 }],
    eu: { posicao: 4, nome: "Eu", avatar: null, nivel: 3, xp: 120, faltam: 31, no_topo: false, evolucao, recordes },
  }, "semanal")!;
  const linhaFixa = (d: DadosDoRanking) => ver({ estado: "ok", ranking: d }).querySelector(".rk-eu")!;

  it("↑N subiu, ↓N caiu, = manteve, — sem base; a distância continua ao lado", () => {
    const sobe = linhaFixa(comV2({ antes: 7, agora: 4, subiu: 3 }));
    expect(sobe.querySelector("[data-testid=rk-evolucao]")!.text).toBe("↑3");
    expect(sobe.querySelector("[data-testid=rk-evolucao]")!.getAttribute("aria-label")).toContain("Subiu 3 posições desde antes do seu último crédito (7º → 4º)");
    expect(sobe.querySelector(".rk-falta")!.text).toBe("Faltam 31 XP para passar o 3º");
    expect(linhaFixa(comV2({ antes: 2, agora: 4, subiu: -2 })).querySelector("[data-testid=rk-evolucao]")!.text).toBe("↓2");
    expect(linhaFixa(comV2({ antes: 4, agora: 4, subiu: 0 })).querySelector("[data-testid=rk-evolucao]")!.text).toBe("=");
    expect(linhaFixa(comV2({ antes: null, agora: 4, subiu: null })).querySelector("[data-testid=rk-evolucao]")!.text).toBe("—");
    expect(linhaFixa(comV2(null)).querySelector("[data-testid=rk-evolucao]")!.text).toBe("—");
    // a v1 (sem o campo): "—" também, nunca um número
    expect(ver({ estado: "ok", ranking: dados({ posicao: 3, nome: "J3", avatar: null, nivel: 8, xp: 400, faltam: 51, noTopo: true }) })
      .querySelector("[data-testid=rk-evolucao]")!.text).toBe("—");
  });

  it("textoDaEvolucao: singular e plural", () => {
    expect(textoDaEvolucao({ antes: 5, agora: 4, subiu: 1 }).leitura).toContain("Subiu 1 posição ");
    expect(textoDaEvolucao({ antes: 3, agora: 4, subiu: -1 }).leitura).toContain("Caiu 1 posição ");
  });

  it("recordes por modalidade da conta: nome da modalidade, partidas, melhor colocação e melhor XP; vazio explica", () => {
    const r = ver({ estado: "ok", ranking: comV2(null, [
      { modalidade: "torneio_online_32", lancamentos: 2, melhor_xp: 248, xp: 300, melhor_posicao: 1 },
      { modalidade: "tradicional_individual", lancamentos: 1, melhor_xp: 50, xp: 50, melhor_posicao: 3 }]) });
    const itens = r.querySelectorAll("[data-testid=rk-recordes-conta] li");
    expect(itens.map((l) => l.getAttribute("data-modalidade"))).toEqual(["torneio_online_32", "tradicional_individual"]);
    expect(itens[0].text).toContain("Torneio online 32");
    expect(itens[0].text).toContain("2 partidas · melhor colocação 1º");
    expect(itens[0].text).toContain("melhor 248 XP · 300 no total");
    expect(itens[1].text).toContain("Partida individual");
    expect(ver({ estado: "ok", ranking: comV2(null, []) }).querySelector("[data-testid=rk-recordes-conta]")!.text).toContain("Nenhuma partida com XP na conta nesta semana");
    // a v1 não tem recordes: a seção nem aparece
    expect(ver({ estado: "ok", ranking: dados(null) }).querySelector("[data-testid=rk-recordes-conta]")).toBeNull();
  });
});

describe("NESTE APARELHO: só os seus resultados, sem jogadores inventados", () => {
  const verLocal = (l: LeituraDoRankingLocal | undefined, periodo: "semanal" | "historico" = "semanal") =>
    parse(renderToStaticMarkup(<ConteudoDoAparelho periodo={periodo} leitura={l} />));
  const vazio: LeituraDoRankingLocal = { estado: "ok", ranking: { periodo: "semanal", inicio: Date.parse("2026-12-07T03:00:00Z"), fim: Date.parse("2026-12-14T03:00:00Z"), xp: 0, partidas: 0, modalidades: [], melhores: [], completo: true } };

  it("vazio: explica como jogar; diz 'neste aparelho' e que não vai para a conta", () => {
    const r = verLocal(vazio);
    expect(r.querySelector(".rk-vazio")!.text).toContain("Nenhuma partida individual com XP neste aparelho nesta semana");
    expect(r.querySelector(".rk-periodo")!.text).toContain("07/12 a 13/12 · neste aparelho");
    expect(r.querySelector("[data-testid=rk-nota-aparelho]")!.text).toContain("não vai para a conta, nem para o ranking online");
    expect(r.querySelectorAll(".rk-rosto")).toHaveLength(0); // nenhum "jogador"
  });

  it("cheio: os melhores resultados (modalidade, fase, colocação na mesa, pontos, XP) e o resumo por modalidade", () => {
    const l = rankingLocalDeDemonstracao("semanal", Date.parse("2026-12-09T15:00:00Z"));
    const r = verLocal(l);
    const linhas = r.querySelectorAll(".rk-melhores .rk-linha");
    expect(linhas).toHaveLength(5);
    expect(linhas[0].querySelector(".rk-nome")!.text).toBe("Copa Completa · Final");
    expect(linhas[0].querySelector(".rk-nivel")!.text).toContain("1º lugar na mesa · +520 pts");
    expect(linhas[0].querySelector(".rk-xp")!.text).toBe("139 XP");
    expect(linhas[2].querySelector(".rk-nome")!.text).toBe("Partida individual"); // avulsa: sem fase
    expect(r.querySelectorAll(".rk-modalidades li").map((x) => x.getAttribute("data-modalidade"))).toEqual(["tradicional_individual", "torneio_individual_16", "torneio_individual_32"]);
    expect(r.querySelector(".rk-total")!.text).toBe("5 partidas · 463 XP");
    expect(r.text).not.toMatch(/Jogador|Exemplo/);
  });

  it("incompleto avisa; indisponível explica; carregando não mostra número", () => {
    const h = rankingLocalDeDemonstracao("historico", Date.parse("2026-12-09T15:00:00Z"));
    expect(verLocal(h, "historico").querySelector("[data-testid=rk-nota-aparelho]")!.text).toContain("Partidas antigas sem detalhe");
    expect(verLocal({ estado: "indisponivel" }).text).toContain("não estão disponíveis");
    expect(verLocal(undefined).text).not.toMatch(/\d+ XP/);
  });

  it("a aba lê o aparelho pelo leitor injetado, sem rede", () => {
    const pedidos: string[] = [];
    const r = parse(renderToStaticMarkup(<Ranking progresso={null} leitor={null} leitorDeRecordes={null} onFechar={noop} abaInicial="aparelho"
      leitorLocal={(p) => { pedidos.push(p); return vazio; }} />));
    expect(r.querySelector("[role=tabpanel]")!.classList.contains("fonte-aparelho")).toBe(true);
    expect(pedidos).toEqual([]); // o render estático não roda efeitos; a leitura é no efeito (no navegador)
  });
});

describe("a demonstração v2 passa pelo MESMO validador da produção", () => {
  it.each(["semanal", "mensal", "historico"] as const)("%s: evolução e recordes válidos", (p) => {
    const r = lerResposta(respostaDeDemonstracao(p, new Date("2026-12-09T15:00:00Z")), p)!;
    expect(r.eu!.evolucao).toBeDefined();
    expect(Array.isArray(r.eu!.recordes)).toBe(true);
  });
});
