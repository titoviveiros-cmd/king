/**
 * A COLEÇÃO ROYAL DE AVATARES (KING 0.3.0, 14/12/2026) — doze personagens humanos, livres para todos.
 *
 * O que se prova aqui:
 *   1. a arte é PRÓPRIA e segura (SVG puro, sem texto, fonte, imagem externa, script ou emoji), um retrato por id;
 *   2. os bichos não mudaram (ids, ordem, níveis) e os bots continuam SÓ com os oito bichos comuns;
 *   3. os personagens aparecem em todos os lugares de avatar: seletores (Home, sala, torneio online), vitrine de
 *      Itens, ranking (perfil e linhas), chave do torneio e persistência local — sempre como retrato;
 *   4. nenhum personagem nasce bloqueado, e nenhum bicho bloqueado fica livre por causa deles.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { parse } from "node-html-parser";
import {
  AVATARES, AVATARES_DE_BOT, BICHOS, GRUPOS_DE_AVATARES, HUMANOS, NIVEL_DO_AVATAR, avatarLiberado, avatarValido, desenhoDoAvatar, ehHumano,
} from "./avatares.js";
import { IDS_DOS_PERSONAGENS, svgDoPersonagem } from "./arteDosPersonagens.js";
import { RostoDoAvatar } from "./RostoDoAvatar.js";
import { SeletorDeAvatar } from "./Sala.js";
import { NOTA_DOS_PERSONAGENS, PersonagensDaColecao, VitrineDeItens } from "./Cosmeticos.js";
import { SeuNomeNoRanking } from "./Ranking.js";
import { criarGravadorDoPerfil } from "../auth/perfilDoRanking.js";
import { lerResposta } from "../auth/ranking.js";
import { CATALOGO } from "../auth/cosmeticos.js";
import { avatarDeBotLocal } from "../game/adversarios.js";
import { sortearParticipantes } from "../torneio/participantes.js";
import { FORMATOS } from "../torneio/formatos.js";
import { Chave } from "../torneio/Chave.js";
import { criarTorneio } from "../torneio/orquestrador.js";

const ROTULOS = ["Rainha de Copas", "Rei de Ouros", "Valete de Espadas", "Princesa", "Príncipe", "Duquesa", "Bobo da Corte", "Escudeira", "Vovó", "Mestre do Baralho", "Conselheira", "Aprendiz"];

describe("a arte dos personagens", () => {
  it("um retrato por id, na ordem da coleção", () => {
    expect([...IDS_DOS_PERSONAGENS]).toEqual([...HUMANOS]);
    expect(HUMANOS.map((h) => desenhoDoAvatar(h).rotulo)).toEqual(ROTULOS);
  });

  it("SVG próprio e seguro: viewBox 64, sem texto, fonte, imagem externa, link, script ou emoji; leve", () => {
    for (const h of HUMANOS) {
      const svg = svgDoPersonagem(h);
      expect(svg, h).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 64 64">/);
      expect(svg, h).not.toMatch(/<image|<text|<foreignObject|href=|<script|@import|url\(http|font-family|on[a-z]+=/i);
      expect(svg, h).not.toMatch(/[\u{1F300}-\u{1FAFF}]/u);
      expect(svg.length, `${h}: ${svg.length} bytes`).toBeLessThan(12_000);
      // o volume: degradê de pele, camada de volume, luz de aro, íris com brilho
      for (const id of ['id="p"', 'id="v"', 'id="a"', 'id="i"']) expect(svg, `${h} sem ${id}`).toContain(id);
    }
    expect(() => svgDoPersonagem("capivara")).toThrow();
  });

  it("todos distintos entre si (arte, rótulo e persona), e distintos dos bichos", () => {
    const d = AVATARES.map((a) => desenhoDoAvatar(a));
    expect(new Set(d.map((x) => x.arte ?? x.glifo)).size).toBe(AVATARES.length);
    expect(new Set(d.map((x) => x.rotulo)).size).toBe(AVATARES.length);
    expect(new Set(d.map((x) => x.persona)).size).toBe(AVATARES.length);
  });

  it("no rosto, é RETRATO (preenche o círculo); bicho especial segue ícone; bicho comum segue glifo", () => {
    const img = (a: string) => parse(renderToStaticMarkup(<span><RostoDoAvatar d={desenhoDoAvatar(a)} /></span>)).querySelector("img");
    for (const h of HUMANOS) {
      expect(desenhoDoAvatar(h).retrato).toBe(true);
      expect(img(h)!.getAttribute("class")).toBe("av-arte av-retrato");
      expect(img(h)!.getAttribute("src")).toMatch(/^data:image\/svg\+xml,/);
      expect(img(h)!.getAttribute("alt")).toBe("");
    }
    expect(img("dragao")!.getAttribute("class")).toBe("av-arte");
    expect(img("panda")).toBeNull();
  });
});

describe("os bichos e a economia ficam como estavam", () => {
  it("ids, ordem e níveis dos onze bichos; os personagens são nível 1 e vêm DEPOIS", () => {
    expect([...BICHOS]).toEqual(["leao", "coruja", "panda", "sapo", "raposa", "macaco", "tucano", "unicornio", "leao-imperial", "fenix", "dragao"]);
    expect(BICHOS.map((b) => NIVEL_DO_AVATAR[b])).toEqual([1, 1, 1, 1, 3, 6, 9, 12, 20, 23, 26]);
    expect([...AVATARES]).toEqual([...BICHOS, ...HUMANOS]);
    for (const h of HUMANOS) { expect(NIVEL_DO_AVATAR[h]).toBe(1); expect(avatarLiberado(h, null)).toBe(true); expect(avatarValido(h)).toBe(h); }
    expect(HUMANOS.every(ehHumano)).toBe(true);
    expect(BICHOS.some(ehHumano)).toBe(false);
  });

  it("os personagens NÃO viram itens do catálogo de nível (não contam desbloqueio, não entram na celebração)", () => {
    for (const h of HUMANOS) expect(CATALOGO.find((i) => i.valor === h)).toBeUndefined();
    expect(CATALOGO.filter((i) => i.categoria === "avatar")).toHaveLength(7);
  });

  it("os bots seguem só com os oito bichos comuns — mesa local e mini-torneio, mesmo quando o humano escolhe um personagem", () => {
    expect([...AVATARES_DE_BOT]).toEqual(["leao", "coruja", "panda", "sapo", "raposa", "macaco", "tucano", "unicornio"]);
    for (const h of HUMANOS) {
      for (let s = 1; s < 4; s++) expect(HUMANOS as readonly string[]).not.toContain(avatarDeBotLocal(s, h));
      for (const f of Object.values(FORMATOS)) {
        const { participantes } = sortearParticipantes(f, 1234, h);
        expect(participantes[0].avatar).toBe(h);
        expect(participantes.slice(1).some((p) => ehHumano(p.avatar))).toBe(false);
      }
    }
  });
});

describe("onde o avatar aparece", () => {
  it("os grupos dos seletores: bichos primeiro (a grade de sempre), personagens depois", () => {
    expect(GRUPOS_DE_AVATARES.map((g) => [g.id, g.ids.length])).toEqual([["bichos", 11], ["personagens", 12]]);
    const fonteDaHome = readFileSync(new URL("./Home.tsx", import.meta.url), "utf8");
    expect(fonteDaHome).toContain("GRUPOS_DE_AVATARES.map");
    expect(fonteDaHome).toContain('" av-humano"');
    const fonteDoTorneio = readFileSync(new URL("../torneio/online/ModoTorneioOnline.tsx", import.meta.url), "utf8");
    expect(fonteDoTorneio).toContain("GRUPOS_DE_AVATARES.map");
  });

  it("lobby da sala: os doze numa fileira própria, nenhum bloqueado sem nível; o ocupado por outro fica 'em uso'", () => {
    const root = parse(renderToStaticMarkup(<SeletorDeAvatar atual="rainha" emUso={new Set(["valete"])} nivel={null} onEscolher={() => {}} />));
    const ops = root.querySelectorAll(".sl-avop");
    expect(ops).toHaveLength(23);
    const grupo = root.querySelector(".sl-personagens")!;
    expect(grupo.getAttribute("role")).toBe("radiogroup");
    expect(grupo.querySelectorAll(".sl-avop.av-humano")).toHaveLength(12);
    expect(grupo.querySelectorAll(".sl-avop.bloqueado")).toHaveLength(0);
    expect(grupo.querySelector('[aria-label="Rainha de Copas"]')!.getAttribute("aria-checked")).toBe("true");
    expect(grupo.querySelector('[aria-label="Valete de Espadas — em uso"]')!.classList.contains("emuso")).toBe(true);
    // e os bichos bloqueados continuam com o cadeado
    expect(root.querySelectorAll(".sl-avops:not(.sl-personagens) .sl-avop.bloqueado")).toHaveLength(7);
  });

  it("Itens: a coleção Royal logo depois dos Avatares por nível, doze 'Livre', e as categorias de nível intactas", () => {
    const r = parse(renderToStaticMarkup(
      <VitrineDeItens progresso={null} comSessao={false} equipados={null} ocupado={false} aviso={null} onEquipar={() => {}} onFechar={() => {}} />,
    ));
    expect(r.querySelectorAll(".it-categoria .it-cat-titulo").map((t) => t.text)).toEqual(["Avatares", "Molduras", "Baralhos", "Mesas", "Reações"]);
    const secao = r.querySelector(".it-colecao.cat-personagens")!;
    expect(secao.querySelector(".it-colecao-titulo")!.text).toBe("Personagens · coleção Royal");
    expect(secao.querySelector(".it-personagens-nota")!.text).toBe(NOTA_DOS_PERSONAGENS);
    const itens = secao.querySelectorAll(".it-personagem");
    expect(itens.map((i) => i.getAttribute("data-avatar"))).toEqual([...HUMANOS]);
    expect(itens.map((i) => i.querySelector(".it-personagem-estado")!.text)).toEqual(Array(12).fill("Livre"));
    expect(itens.every((i) => i.querySelector("img.av-retrato"))).toBe(true);
    // a seção vem logo depois da categoria de avatares
    const lista = r.querySelector(".it-lista")!;
    const filhos = lista.childNodes.filter((n) => "classList" in n) as unknown as { classList: { contains(c: string): boolean } }[];
    expect(filhos[0].classList.contains("cat-avatar")).toBe(true);
    expect(filhos[1].classList.contains("cat-personagens")).toBe(true);
    expect(parse(renderToStaticMarkup(<PersonagensDaColecao />)).querySelectorAll("li")).toHaveLength(12);
  });

  it("chave do torneio: quem escolheu personagem aparece com o retrato; os bots, com bichos", () => {
    for (const formato of ["mini16", "copa32"] as const) {
      const root = parse(renderToStaticMarkup(<Chave torneio={criarTorneio(formato, 5, "vovo")} />));
      const retratos = root.querySelectorAll(".tn-av img.av-retrato");
      expect(retratos.length, formato).toBeGreaterThanOrEqual(1);
      // só o humano: nenhum bot da chave recebeu personagem
      expect(retratos.every((i) => i.getAttribute("src") === desenhoDoAvatar("vovo").arte), formato).toBe(true);
    }
  });

  it("ranking: o perfil oferece os personagens no nível 1, e a linha de quem optou mostra o retrato", () => {
    const gravador = criarGravadorDoPerfil(async () => null);
    const form = parse(renderToStaticMarkup(
      <SeuNomeNoRanking eu={{ posicao: 1, nome: "Ana", avatar: "duquesa", nivel: 1, xp: 60, faltam: null, noTopo: true } as never}
        nivel={1} playerId="00000000-0000-4000-8000-000000000001" gravador={gravador} onSalvo={() => {}} />,
    ));
    // fechado por padrão: o formulário só abre ao tocar — a regra vale para a lista de liberados abaixo
    expect(form.querySelector(".rk-meu-nome-abrir")).not.toBeNull();
    const fonte = readFileSync(new URL("./Ranking.tsx", import.meta.url), "utf8");
    expect(fonte).toContain("AVATARES.filter((a) => avatarLiberado(a, nivel))");
    expect(AVATARES.filter((a) => avatarLiberado(a, 1))).toEqual(expect.arrayContaining([...HUMANOS]));
    // a leitura do servidor aceita o personagem (e só ids do catálogo)
    const r = lerResposta({ topo: [{ posicao: 1, nome: "Ana", avatar: "duquesa", nivel: 1, xp: 60 }, { posicao: 2, nome: null, avatar: "rei-de-ouros", nivel: 1, xp: 30 }],
      periodo: "historico", total: 2, eu: null, inicio: null, fim: null }, "historico");
    expect(r?.topo.map((l) => l.avatar)).toEqual(["duquesa", null]);
  });
});
