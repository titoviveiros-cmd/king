/**
 * ROYAL EDITION 0.3.0 — F3 (evolução) e F4 (rankings). O que se prova aqui é HONESTIDADE e PRIVACIDADE, não beleza:
 *   1. pódio: 1º–3º com medalha e metal, coroa só no 1º, o resto da lista a partir do 4º, sem posição inventada;
 *   2. destaque do próprio jogador (no pódio, no resto da lista e na linha fixa);
 *   3. privacidade: sem o opt-in "Seu nome no ranking" a conta é "Jogador" e SEM avatar, nunca um id de conta;
 *   4. conta × aparelho: o selo "Valendo XP na conta" só onde o XP é da conta; "Neste aparelho" no progresso local;
 *   5. só o creditado/desbloqueado: a vitrine mostra conquistas só até o nível LIDO, e nada sem nível lido;
 *   6. o CSS novo só anima transform/opacity e para com movimento reduzido.
 * Todos os dados abaixo são FIXTURES de teste (nomes "J1", "Ana"…), nunca jogadores reais.
 */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { parse } from "node-html-parser";
import { ConteudoDoAparelho, ConteudoDoPeriodo, SeuNomeNoRanking, avatarPublico } from "./Ranking.js";
import { lerResposta, type LeituraDoRanking, type Ranking as DadosDoRanking } from "../auth/ranking.js";
import { criarGravadorDoPerfil } from "../auth/perfilDoRanking.js";
import { CATALOGO, DESBLOQUEAVEIS, NADA_EQUIPADO, liberadosNo, type Equipados } from "../auth/cosmeticos.js";
import { VitrineDeItens, VitrineDaConta, molduraEquipada, PROXIMAS_NA_VITRINE, CONQUISTAS_NA_VITRINE } from "./Cosmeticos.js";
import { ROTULO_DA_ORIGEM, SeloDaOrigem } from "./Progresso.js";
import { RecompensaDaPartidaTela } from "./RecompensaDaPartida.js";
import { SubidaDeNivel } from "./CelebracaoDoXp.js";
import { montarSimulacao, type ParametrosDaSimulacao } from "./DemoDoXp.js";
import { progressoPelaCurva } from "../game/curvaDeNivel.js";
import type { ProgressoDoJogador } from "../auth/progresso.js";
import type { LeituraDoRankingLocal } from "../game/rankingLocal.js";
import type { ResultadoDoXp } from "../game/celebracaoDoXp.js";

const noop = () => {};
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
afterEach(() => vi.unstubAllGlobals());

/** FIXTURE: `n` linhas; as pares SEM nome (sem opt-in) mas com avatar vindo do banco — o caso que a tela precisa esconder. */
const ranking = (n: number, eu: DadosDoRanking["eu"] = null): DadosDoRanking => ({
  periodo: "semanal", inicio: "2026-12-07T03:00:00Z", fim: "2026-12-14T03:00:00Z", total: n + 4,
  topo: Array.from({ length: n }, (_, i) => ({ posicao: i + 1, nome: i % 2 === 1 ? null : `J${i + 1}`, avatar: "fenix" as const, nivel: 20 - i, xp: 900 - i * 40 })),
  eu,
});
const ver = (r: DadosDoRanking) => parse(renderToStaticMarkup(<ConteudoDoPeriodo periodo="semanal" leitura={{ estado: "ok", ranking: r } satisfies LeituraDoRanking} onTentar={noop} />));

describe("F4 · o pódio", () => {
  it("1º, 2º e 3º viram degraus com medalha de ouro, prata e bronze; coroa só no 1º; o resto começa no 4º", () => {
    const h = ver(ranking(6));
    const degraus = h.querySelectorAll(".rk-podio > .rk-degrau");
    expect(degraus.map((d) => d.getAttribute("data-posicao"))).toEqual(["1", "2", "3"]); // ordem do documento = ordem real
    expect(degraus.map((d) => ["ouro", "prata", "bronze"].find((c) => d.classList.contains(c)))).toEqual(["ouro", "prata", "bronze"]);
    expect(degraus.map((d) => d.querySelector(".rk-medalha-svg svg")!.getAttribute("aria-label"))).toEqual(["Ouro", "Prata", "Bronze"]);
    expect(degraus.map((d) => d.querySelectorAll(".rk-coroa").length)).toEqual([1, 0, 0]);
    expect(degraus.map((d) => d.querySelector(".rk-pos")!.text)).toEqual(["1º", "2º", "3º"]);
    expect(degraus[0].querySelector(".rk-xp")!.text).toBe("900 XP");
    const resto = h.querySelector(".rk-resto")!;
    expect(resto.getAttribute("start")).toBe("4");
    expect(resto.querySelectorAll(".rk-linha").map((l) => l.querySelector(".rk-pos")!.text)).toEqual(["4º", "5º", "6º"]);
    expect(resto.querySelectorAll(".rk-medalha-svg, .rk-coroa")).toHaveLength(0);
  });

  it("com menos de 3 no período, o pódio tem só quem existe e não há lista do 4º (nenhum lugar inventado)", () => {
    for (const n of [1, 2, 3]) {
      const h = ver(ranking(n));
      expect(h.querySelectorAll(".rk-podio .rk-degrau")).toHaveLength(n);
      expect(h.querySelector(".rk-resto")).toBeNull();
    }
  });

  it("vazio: estado honesto, sem pódio, sem número de XP, coroa só decorativa", () => {
    const h = ver({ ...ranking(0, { posicao: null, nome: null, avatar: null, nivel: 1, xp: 0, faltam: null, noTopo: false }), total: 0 });
    expect(h.querySelector(".rk-podio")).toBeNull();
    expect(h.querySelector(".rk-vazio")!.text).toContain("Seja o primeiro da semana");
    expect(h.querySelector(".rk-vazio .rk-vazio-coroa")!.getAttribute("aria-hidden")).toBe("true");
    expect(h.querySelector(".rk-rolagem")!.text).not.toMatch(/\d+ XP/);
  });
});

describe("F4 · o destaque do próprio jogador", () => {
  it("no pódio: o degrau dele leva 'minha' e diz '(você)' no rótulo; a linha fixa continua no pé", () => {
    const h = ver(ranking(6, { posicao: 2, nome: "Ana", avatar: "raposa", nivel: 18, xp: 860, faltam: 41, noTopo: true }));
    const meus = h.querySelectorAll(".rk-linha.minha");
    expect(meus.map((l) => l.getAttribute("data-posicao"))).toEqual(["2"]);
    expect(meus[0].classList.contains("rk-degrau")).toBe(true);
    expect(meus[0].getAttribute("aria-label")).toContain("(você)");
    expect(h.querySelector(".rk-eu .rk-nome")!.text).toBe("Você · Ana");
    expect(h.querySelector(".rk-eu .rk-falta")!.text).toBe("Faltam 41 XP para passar o 1º");
  });

  it("do 4º em diante: a linha dele na lista; fora do topo, só a linha fixa (nada destacado na lista)", () => {
    const naLista = ver(ranking(6, { posicao: 5, nome: "Ana", avatar: null, nivel: 16, xp: 740, faltam: 40, noTopo: true }));
    expect(naLista.querySelectorAll(".rk-resto .rk-linha.minha").map((l) => l.getAttribute("data-posicao"))).toEqual(["5"]);
    expect(naLista.querySelectorAll(".rk-podio .minha")).toHaveLength(0);
    const fora = ver(ranking(6, { posicao: 31, nome: "Ana", avatar: null, nivel: 3, xp: 20, faltam: 5, noTopo: false }));
    expect(fora.querySelectorAll(".rk-linha.minha")).toHaveLength(0);
    expect(fora.querySelector(".rk-eu .rk-pos")!.text).toBe("31º");
  });
});

describe("F4 · privacidade: sem opt-in, 'Jogador' e SEM avatar; nunca id de conta", () => {
  it("linha sem nome público: 'Jogador' e o rosto neutro '?', mesmo com avatar vindo do banco — no pódio e na lista", () => {
    const h = ver(ranking(6));
    const linhas = h.querySelectorAll(".rk-lista .rk-linha");
    for (const l of linhas) {
      const semNome = l.querySelector(".rk-nome")!.text === "Jogador";
      expect(!!l.querySelector(".rk-rosto img"), `posição ${l.getAttribute("data-posicao")}`).toBe(!semNome);
      if (semNome) expect(l.querySelector(".rk-rosto")!.text).toBe("?");
    }
    expect(linhas.filter((l) => l.querySelector(".rk-nome")!.text === "Jogador")).toHaveLength(3);
  });

  it("a própria linha fixa segue a MESMA regra (o jogador vê o que os outros veem)", () => {
    const h = ver(ranking(3, { posicao: 9, nome: null, avatar: "raposa", nivel: 4, xp: 80, faltam: 3, noTopo: false }));
    expect(h.querySelector(".rk-eu .rk-rosto")!.text).toBe("?");
    expect(h.querySelector(".rk-eu .rk-rosto img")).toBeNull();
    expect(avatarPublico({ nome: null, avatar: "dragao" })).toBeNull();
    expect(avatarPublico({ nome: "Ana", avatar: "dragao" })).toBe("dragao");
  });

  it("nenhum id de conta: uma resposta com UUID é recusada inteira; a tela desenhada não tem UUID", () => {
    const comId = { periodo: "semanal", inicio: "2026-12-07T03:00:00Z", fim: "2026-12-14T03:00:00Z", limite: 50, total: 1,
      topo: [{ posicao: 1, nome: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa".slice(0, 14), avatar: null, nivel: 2, xp: 10, player_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }], eu: null };
    expect(lerResposta(comId, "semanal")).toBeNull();
    expect(renderToStaticMarkup(<ConteudoDoPeriodo periodo="semanal" leitura={{ estado: "ok", ranking: ranking(8) }} onTentar={noop} />)).not.toMatch(UUID);
  });

  it("o opt-in continua FECHADO por padrão e diz que sem nome não há avatar", () => {
    const h = parse(renderToStaticMarkup(<SeuNomeNoRanking eu={{ posicao: 2, nome: null, avatar: null, nivel: 3, xp: 90, faltam: 5, noTopo: true }}
      nivel={3} playerId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" gravador={criarGravadorDoPerfil(async () => null)} onSalvo={noop} />));
    expect(h.querySelector("input")).toBeNull();
    expect(h.toString()).not.toMatch(UUID);
    const fonte = readFileSync(new URL("./Ranking.tsx", import.meta.url), "utf8");
    expect(fonte).toContain("Sem ele, você aparece como “Jogador”, sem avatar.");
  });
});

const semMovimento = () => vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
const P = (extra: Partial<ParametrosDaSimulacao> = {}): ParametrosDaSimulacao => ({
  modalidade: "tradicional_online", fase: "inicial", posicao: 1, pontos: 300, nivel: "sem-subir", estado: "creditado", reducaoDiaria: false, comRanking: false, ...extra,
});
const selos = (h: ReturnType<typeof parse>) => h.querySelectorAll(".selo-origem").map((s) => s.getAttribute("data-origem"));

describe("F3/F4 · conta × aparelho: o selo diz de onde vem o XP", () => {
  it("os dois rótulos são os da escolha da Home", () => {
    expect(ROTULO_DA_ORIGEM).toEqual({ conta: "Valendo XP na conta", aparelho: "Neste aparelho" });
    expect(parse(renderToStaticMarkup(<SeloDaOrigem origem="conta" />)).text).toBe("Valendo XP na conta");
  });

  it("ranking: Online = conta; Neste aparelho = aparelho (e nunca o selo da conta)", () => {
    expect(selos(ver(ranking(4)))).toEqual(["conta"]);
    const local: LeituraDoRankingLocal = { estado: "ok", ranking: { periodo: "semanal", inicio: Date.parse("2026-12-07T03:00:00Z"), fim: Date.parse("2026-12-14T03:00:00Z"), xp: 0, partidas: 0, modalidades: [], melhores: [], completo: true } };
    expect(selos(parse(renderToStaticMarkup(<ConteudoDoAparelho periodo="semanal" leitura={local} />)))).toEqual(["aparelho"]);
  });

  it("Itens e níveis: o nível lido do banco leva 'Valendo XP na conta'; o bloco local, não", () => {
    const p: ProgressoDoJogador = { xpTotal: 500, nivel: 3, xpNoNivel: 40, xpDoNivel: 200 };
    const h = parse(renderToStaticMarkup(<VitrineDeItens progresso={p} comSessao equipados={NADA_EQUIPADO} ocupado={false} aviso={null}
      onEquipar={noop} onFechar={noop} local={{ progresso: progressoPelaCurva(300), partidas: 2 }} />));
    expect(h.querySelector(".it-resumo .selo-origem")!.getAttribute("data-origem")).toBe("conta");
    expect(h.querySelector('[data-testid="it-local"] .selo-origem.conta')).toBeNull();
    // sem nível lido da conta: nenhum selo de conta (nada a confirmar)
    const sem = parse(renderToStaticMarkup(<VitrineDeItens progresso={null} comSessao={false} equipados={null} ocupado={false} aviso={null}
      onEquipar={noop} onFechar={noop} local={{ progresso: progressoPelaCurva(300), partidas: 2 }} />));
    expect(sem.querySelectorAll(".selo-origem.conta")).toHaveLength(0);
  });

  it("recompensa: crédito da conta = selo da conta; partida neste aparelho = selo do aparelho, sem itens", () => {
    semMovimento();
    const tela = (r: ReturnType<typeof montarSimulacao>) => parse(renderToStaticMarkup(<RecompensaDaPartidaTela r={r} rotuloContinuar="Continuar" onContinuar={noop} leitorDeEvolucao={null} />));
    expect(selos(tela(montarSimulacao(P())))).toEqual(["conta"]);
    const local = tela(montarSimulacao(P({ modalidade: "tradicional_individual", nivel: "libera-item" })));
    expect(selos(local)).toEqual(["aparelho"]);
    expect(local.querySelector('[data-testid="rc-itens"]')).toBeNull();
  });

  it("a celebração de nível (só crédito oficial da conta) diz 'Valendo XP na conta'; sem subida, sem selo", () => {
    const r: ResultadoDoXp = { referencia: "partida:x", conta: "c", xpGanho: 150, nivelAntes: 3, nivelDepois: 4, xpNoNivelAntes: null, xpNoNivel: 30, xpDoNivel: 250, xpTotal: 530, atribuicao: "partida" };
    const h = parse(renderToStaticMarkup(<SubidaDeNivel r={r} onFechar={noop} />));
    expect(selos(h)).toEqual(["conta"]);
    expect(h.querySelector(".xpc-coroa svg.rl-coroa")).not.toBeNull();
    expect(selos(parse(renderToStaticMarkup(<SubidaDeNivel r={{ ...r, nivelAntes: 4 }} onFechar={noop} />)))).toEqual([]);
  });
});

describe("F3 · só o que foi creditado/desbloqueado", () => {
  const vitrine = (nivel: number) => parse(renderToStaticMarkup(<VitrineDaConta nivel={nivel} />));

  it("conquistas = só os itens que o nível LIDO já liberou (os mais recentes primeiro); próximas = só acima dele", () => {
    for (const nivel of [2, 7, 13]) {
      const h = vitrine(nivel);
      const conquistas = h.querySelectorAll("[data-conquista]").map((l) => l.getAttribute("data-conquista"));
      expect(conquistas).toEqual(liberadosNo(nivel).slice(-CONQUISTAS_NA_VITRINE).reverse().map((i) => i.id));
      for (const id of conquistas) expect(CATALOGO.find((i) => i.id === id)!.nivel).toBeLessThanOrEqual(nivel);
      const proximas = h.querySelectorAll("[data-proxima]").map((l) => l.getAttribute("data-proxima"));
      expect(proximas).toEqual(DESBLOQUEAVEIS.filter((i) => i.nivel > nivel).slice(0, PROXIMAS_NA_VITRINE).map((i) => i.id));
      expect(h.querySelector(".conquistas .it-vitrine-titulo small")!.text).toBe(`${liberadosNo(nivel).length} de ${DESBLOQUEAVEIS.length}`);
    }
  });

  it("nível 1: nenhuma conquista inventada; no topo da curva, nenhuma próxima", () => {
    const um = vitrine(1);
    expect(um.querySelectorAll("[data-conquista]")).toHaveLength(0);
    expect(um.querySelector(".conquistas .it-vitrine-vazio")!.text).toContain(`nível ${DESBLOQUEAVEIS[0].nivel}`);
    const topo = vitrine(DESBLOQUEAVEIS[DESBLOQUEAVEIS.length - 1].nivel);
    expect(topo.querySelectorAll("[data-proxima]")).toHaveLength(0);
    expect(topo.querySelector(".proximas .it-vitrine-vazio")).not.toBeNull();
  });

  it("sem nível lido do banco, a vitrine da conta nem aparece", () => {
    const h = parse(renderToStaticMarkup(<VitrineDeItens progresso={null} comSessao equipados={null} ocupado={false} aviso={null} onEquipar={noop} onFechar={noop} />));
    expect(h.querySelector('[data-testid="it-vitrine"]')).toBeNull();
    expect(h.querySelector(".it-heroi")).toBeNull();
  });

  it("o destaque mostra a moldura EQUIPADA (lida do banco); sem escolhas lidas, nenhuma moldura é afirmada", () => {
    const p: ProgressoDoJogador = { xpTotal: 2000, nivel: 9, xpNoNivel: 40, xpDoNivel: 500 };
    const com: Equipados = { ...NADA_EQUIPADO, "moldura-rubi": true };
    expect(molduraEquipada(com)!.id).toBe("moldura-rubi");
    expect(molduraEquipada(NADA_EQUIPADO)).toBeNull();
    const desenhar = (e: Equipados | null) => parse(renderToStaticMarkup(<VitrineDeItens progresso={p} comSessao equipados={e} ocupado={false} aviso={null} onEquipar={noop} onFechar={noop} />));
    const h = desenhar(com);
    expect(h.querySelector(".it-heroi-av")!.getAttribute("data-moldura")).toBe("rubi");
    expect(h.querySelector(".it-heroi")!.getAttribute("aria-label")).toBe("Moldura em uso: Moldura Rubi Real");
    const lendo = desenhar(null);
    expect(lendo.querySelector(".it-heroi-av")!.getAttribute("data-moldura")).toBe("");
    expect(lendo.querySelector(".it-heroi")!.getAttribute("aria-label")).toBe("Sem moldura em uso");
  });
});

describe("F3/F4 · o CSS novo: só transform/opacity, e parado com movimento reduzido", () => {
  const EVOLUCAO = readFileSync(new URL("./evolucao.css", import.meta.url), "utf8");
  const RANKING = readFileSync(new URL("./ranking.css", import.meta.url), "utf8");
  const ROYAL_RK = RANKING.slice(RANKING.indexOf("ROYAL EDITION 0.3.0"));
  const keyframes = (css: string) => [...css.matchAll(/@keyframes ([A-Za-z]+)\{([\s\S]*?)\}\s*\n/g)];
  const reduzido = (css: string) => [...css.matchAll(/@media \(prefers-reduced-motion:reduce\)\{([\s\S]*?)\n\}/g)].map((m) => m[1]).join("\n");

  it("keyframes novos animam só transform e opacity", () => {
    const ks = [...keyframes(EVOLUCAO), ...keyframes(ROYAL_RK)];
    expect(ks.map((k) => k[1]).sort()).toEqual(["evEnche", "evGira", "rkSobe"]);
    for (const [, nome, corpo] of ks) {
      for (const p of [...corpo.matchAll(/([a-z-]+)\s*:/g)].map((m) => m[1])) expect(["transform", "opacity"], `@keyframes ${nome} anima ${p}`).toContain(p);
    }
  });

  it("toda animação nova está desligada no bloco de movimento reduzido", () => {
    expect(reduzido(EVOLUCAO)).toContain(".xpc-raios");
    expect(reduzido(EVOLUCAO)).toContain(".ovcard.itens .pg-barra i");
    expect(reduzido(EVOLUCAO)).toContain(".ovcard.recordes .rec-barra i");
    expect(reduzido(ROYAL_RK)).toContain(".rk-linha.rk-degrau{animation:none;}");
  });

  it("todo token --rl-* usado existe em royal.css", () => {
    const ROYAL = readFileSync(new URL("./royal.css", import.meta.url), "utf8");
    const declarados = new Set([...ROYAL.matchAll(/(--rl-[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
    for (const t of new Set([...(EVOLUCAO + ROYAL_RK).matchAll(/var\((--rl-[a-z0-9-]+)/g)].map((m) => m[1]))) expect(declarados.has(t), t).toBe(true);
  });
});
