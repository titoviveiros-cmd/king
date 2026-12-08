/**
 * A TELA RANKING — estados (carregando, sem conta, indisponível, vazio, cheio), destaque do pódio, linha fixa do
 * próprio jogador e a separação XP (progressão) × Pontos (recordes).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { parse } from "node-html-parser";
import { ConteudoDoPeriodo, Ranking, SeuNomeNoRanking } from "./Ranking.js";
import { criarGravadorDoPerfil } from "../auth/perfilDoRanking.js";
import { lerResposta, type LeituraDoRanking, type Ranking as DadosDoRanking } from "../auth/ranking.js";
import { respostaDeDemonstracao } from "./rankingDemo.js";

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
  const tela = (aba?: "semanal" | "recordes") => parse(renderToStaticMarkup(
    <Ranking progresso={null} leitor={null} leitorDeRecordes={null} onFechar={noop} abaInicial={aba} />));

  it("quatro abas em dois grupos rotulados: XP (Semanal, Mensal, Histórico) e Pontos (Meus recordes)", () => {
    const r = tela();
    expect(r.querySelectorAll(".rk-grupo.xp [role=tab]").map((b) => b.text)).toEqual(["Semanal", "Mensal", "Histórico"]);
    expect(r.querySelectorAll(".rk-grupo.pontos [role=tab]").map((b) => b.text)).toEqual(["Meus recordes"]);
    expect(r.querySelector(".rk-grupo.xp small")!.text).toBe("XP");
    expect(r.querySelector(".rk-grupo.pontos small")!.text).toBe("Pontos");
    expect(r.querySelector("[role=tab][aria-selected=true]")!.text).toBe("Semanal");
    expect(r.querySelector("[role=tabpanel]")!.classList.contains("xp")).toBe(true);
    expect(r.querySelector(".rk-demo")).toBeNull(); // sem o build de teste, nunca a faixa de demonstração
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
