/**
 * A COLEÇÃO ROYAL DE AVATARES (KING 0.3.0) — onze personagens humanos (8 regulares + 3 especiais), POR NÍVEL.
 * (14/12/2026 eram doze e livres; 15/12/2026, progressão do titular: saem vovo/conselheira, entra o Imperador,
 * nenhum é livre.)
 *
 * O que se prova aqui:
 *   1. a arte é PRÓPRIA e segura (SVG puro, sem texto, fonte, imagem externa, script ou emoji), um retrato por id;
 *   2. os bichos não mudaram (ids, ordem, níveis) e os bots continuam SÓ com os oito bichos comuns;
 *   3. os personagens aparecem em todos os lugares de avatar: seletores (Home, sala, torneio online), vitrine de
 *      Itens, ranking (perfil e linhas), chave do torneio — sempre como retrato;
 *   4. cada personagem libera no nível da tabela, e nenhum bicho bloqueado fica livre por causa deles.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { parse } from "node-html-parser";
import {
  AVATARES, AVATARES_DE_BOT, BICHOS, COLECOES, HUMANOS, NIVEL_DO_AVATAR, avatarLiberado, avatarValido, desenhoDoAvatar, ehHumano,
} from "./avatares.js";
import { IDS_DOS_PERSONAGENS, svgDoPersonagem } from "./arteDosPersonagens.js";
import { RostoDoAvatar } from "./RostoDoAvatar.js";
import { SeletorDeAvatar } from "./Sala.js";
import { NOTA_DOS_AVATARES, VitrineDeItens } from "./Cosmeticos.js";
import { SeuNomeNoRanking } from "./Ranking.js";
import { criarGravadorDoPerfil } from "../auth/perfilDoRanking.js";
import { lerResposta } from "../auth/ranking.js";
import { CATALOGO, DESBLOQUEAVEIS } from "../auth/cosmeticos.js";
import { avatarDeBotLocal } from "../game/adversarios.js";
import { sortearParticipantes } from "../torneio/participantes.js";
import { FORMATOS } from "../torneio/formatos.js";
import { Chave } from "../torneio/Chave.js";
import { criarTorneio } from "../torneio/orquestrador.js";

const ROTULOS = ["Escudeira", "Aprendiz", "Princesa", "Bobo da Corte", "Príncipe", "Duquesa", "Valete de Espadas", "Mestre do Baralho", "Rainha de Copas", "Rei de Ouros", "Imperador Royal"];
const NIVEIS = [2, 3, 5, 6, 8, 9, 12, 15, 18, 21, 30]; // o Imperador no 30 desde 16/12/2026 (decisão do titular; era 25)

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
    for (const fora of ["vovo", "conselheira", "__proto__", "constructor"]) expect(() => svgDoPersonagem(fora), fora).toThrow();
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
  it("ids, ordem e níveis dos onze bichos; os personagens vêm DEPOIS, cada um no nível da tabela (nenhum livre)", () => {
    expect([...BICHOS]).toEqual(["leao", "coruja", "panda", "sapo", "raposa", "macaco", "tucano", "unicornio", "leao-imperial", "fenix", "dragao"]);
    // 15/12/2026 (decisão definitiva do titular): os oito bichos regulares são livres; os especiais, os mesmos níveis
    expect(BICHOS.map((b) => NIVEL_DO_AVATAR[b])).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 20, 23, 26]);
    expect([...AVATARES]).toEqual([...BICHOS, ...HUMANOS]);
    expect(AVATARES).toHaveLength(22);
    expect(HUMANOS.map((h) => NIVEL_DO_AVATAR[h])).toEqual(NIVEIS);
    for (const h of HUMANOS) {
      expect(avatarLiberado(h, null), `${h} sem nível verificável`).toBe(false);
      expect(avatarLiberado(h, NIVEL_DO_AVATAR[h] - 1), `${h} um nível antes`).toBe(false);
      expect(avatarLiberado(h, NIVEL_DO_AVATAR[h]), `${h} no nível`).toBe(true);
      expect(avatarValido(h)).toBe(h);
    }
    expect(HUMANOS.every(ehHumano)).toBe(true);
    expect(BICHOS.some(ehHumano)).toBe(false);
    // os retirados nunca publicados: desconhecidos (viram o padrão), como as chaves do protótipo
    for (const fora of ["vovo", "conselheira", "__proto__", "constructor", "toString"]) {
      expect(avatarValido(fora), fora).toBe("leao");
      expect(desenhoDoAvatar(fora).rotulo, fora).toBe("Leão");
    }
  });

  it("os personagens SÃO itens do catálogo de nível (contam como desbloqueio e entram na celebração), no MESMO nível", () => {
    for (const h of HUMANOS) expect(CATALOGO.find((i) => i.id === `avatar-${h}`)?.nivel, h).toBe(NIVEL_DO_AVATAR[h]);
    expect(CATALOGO.filter((i) => i.categoria === "avatar")).toHaveLength(14);
    expect(DESBLOQUEAVEIS.filter((i) => i.categoria === "avatar").map((i) => i.valor)).toEqual(
      [...AVATARES].filter((a) => NIVEL_DO_AVATAR[a] > 1).sort((a, b) => NIVEL_DO_AVATAR[a] - NIVEL_DO_AVATAR[b]));
    // os itens que JÁ existiam não mudaram de nível (a economia fica): 18 itens de cosmético + os 3 bichos especiais
    // (raposa, macaco, tucano e unicórnio ficaram livres em 15/12/2026 e saíram do catálogo de recompensas)
    const antigos = CATALOGO.filter((i) => !(HUMANOS as readonly string[]).includes(i.valor) || i.categoria !== "avatar");
    expect(antigos).toHaveLength(4 + 18 + 3); // 4 livres (2 mesas, 2 reações) + 18 itens + 3 bichos especiais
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
  it("as DUAS coleções dos seletores: Animais (8 + 3 especiais) e Royal (8 + 3 especiais), o Imperador por último", () => {
    expect(COLECOES.map((c) => [c.id, c.titulo, c.regulares.length, c.especiais.length])).toEqual([["animais", "Animais", 8, 3], ["royal", "Royal", 8, 3]]);
    expect([...COLECOES[0].especiais]).toEqual(["leao-imperial", "fenix", "dragao"]);
    expect([...COLECOES[1].regulares]).toEqual(["escudeira", "aprendiz", "princesa", "bobo", "principe", "duquesa", "valete", "mestre"]);
    expect([...COLECOES[1].especiais]).toEqual(["rainha", "rei", "imperador"]);
    expect(new Set(COLECOES.flatMap((c) => [...c.regulares, ...c.especiais]))).toEqual(new Set(AVATARES));
    // os QUATRO pontos de escolha (e a vitrine) usam o MESMO componente
    for (const f of ["./Home.tsx", "./Sala.tsx", "../torneio/online/ModoTorneioOnline.tsx", "./Cosmeticos.tsx"]) {
      const fonte = readFileSync(new URL(f, import.meta.url), "utf8");
      expect(fonte, f).toContain("<SeletorDeAvatares");
      expect(fonte, f).not.toContain("GRUPOS_DE_AVATARES");
    }
  });

  it("lobby da sala: duas seções; sem nível, só os 8 livres abertos; o ocupado por outro fica 'em uso'; o de agora nunca bloqueia", () => {
    const root = parse(renderToStaticMarkup(<SeletorDeAvatar atual="rainha" emUso={new Set(["panda"])} nivel={null} onEscolher={() => {}} />));
    expect(root.querySelectorAll(".sa-av")).toHaveLength(22);
    expect(root.querySelectorAll(".sa-colecao h3 span").map((t) => t.text)).toEqual(["Animais", "Royal"]);
    const royal = root.querySelector(".sa-royal")!;
    expect(royal.querySelectorAll(".sa-av.av-humano")).toHaveLength(11);
    expect(royal.querySelectorAll(".sa-especiais .sa-av").map((b) => b.getAttribute("data-avatar"))).toEqual(["rainha", "rei", "imperador"]);
    expect(royal.querySelector('[data-avatar="rainha"]')!.getAttribute("aria-checked")).toBe("true");
    expect(royal.querySelector('[data-avatar="rainha"]')!.classList.contains("bloqueado")).toBe(false);
    expect(royal.querySelectorAll(".sa-av.bloqueado")).toHaveLength(10);
    expect(root.querySelector('[data-avatar="panda"]')!.classList.contains("emuso")).toBe(true);
    expect(root.querySelectorAll(".sa-animais .sa-av.bloqueado").map((b) => b.getAttribute("data-avatar"))).toEqual(["leao-imperial", "fenix", "dragao"]);
  });

  it("Itens: a categoria Avatares mostra as duas coleções no desenho do seletor, só para consultar; as outras categorias intactas", () => {
    const r = parse(renderToStaticMarkup(
      <VitrineDeItens progresso={null} comSessao={false} equipados={null} ocupado={false} aviso={null} onEquipar={() => {}} onFechar={() => {}} />,
    ));
    expect(r.querySelectorAll(".it-categoria .it-cat-titulo").map((t) => t.text)).toEqual(["Avatares", "Molduras", "Baralhos", "Mesas", "Reações"]);
    const secao = r.querySelector(".it-categoria.cat-avatar")!;
    expect(secao.querySelector(".it-personagens-nota")!.text).toBe(NOTA_DOS_AVATARES);
    expect(secao.querySelectorAll(".sa-av")).toHaveLength(22);
    expect(secao.querySelectorAll(".sa-av.bloqueado")).toHaveLength(14); // sem conta: só os 8 livres abertos
    expect(secao.querySelectorAll(".sa-av img.av-retrato")).toHaveLength(11);
    // não se equipa avatar: nenhum está marcado e nenhum botão "Equipar" aparece na categoria
    expect(secao.querySelectorAll('[aria-checked="true"]')).toHaveLength(0);
    expect(secao.text).not.toContain("Equipar");
  });

  it("chave do torneio: quem escolheu personagem aparece com o retrato; os bots, com bichos", () => {
    for (const formato of ["mini16", "copa32"] as const) {
      const root = parse(renderToStaticMarkup(<Chave torneio={criarTorneio(formato, 5, "duquesa")} />));
      const retratos = root.querySelectorAll(".tn-av img.av-retrato");
      expect(retratos.length, formato).toBeGreaterThanOrEqual(1);
      // só o humano: nenhum bot da chave recebeu personagem
      expect(retratos.every((i) => i.getAttribute("src") === desenhoDoAvatar("duquesa").arte), formato).toBe(true);
    }
  });

  it("ranking: o perfil oferece só os personagens LIBERADOS pelo nível da conta, e a linha de quem optou mostra o retrato", () => {
    const gravador = criarGravadorDoPerfil(async () => null);
    const form = parse(renderToStaticMarkup(
      <SeuNomeNoRanking eu={{ posicao: 1, nome: "Ana", avatar: "duquesa", nivel: 10, xp: 2700, faltam: null, noTopo: true } as never}
        nivel={10} playerId="00000000-0000-4000-8000-000000000001" gravador={gravador} onSalvo={() => {}} />,
    ));
    // fechado por padrão: o formulário só abre ao tocar — a regra vale para a lista de liberados abaixo
    expect(form.querySelector(".rk-meu-nome-abrir")).not.toBeNull();
    const fonte = readFileSync(new URL("./Ranking.tsx", import.meta.url), "utf8");
    expect(fonte).toContain("AVATARES.filter((a) => avatarLiberado(a, nivel))");
    expect(AVATARES.filter((a) => avatarLiberado(a, 1)).some(ehHumano)).toBe(false);
    expect(AVATARES.filter((a) => avatarLiberado(a, 10)).filter(ehHumano)).toEqual(["escudeira", "aprendiz", "princesa", "bobo", "principe", "duquesa"]);
    // a leitura do servidor aceita o personagem (e só ids do catálogo)
    const r = lerResposta({ topo: [{ posicao: 1, nome: "Ana", avatar: "duquesa", nivel: 1, xp: 60 }, { posicao: 2, nome: null, avatar: "rei-de-ouros", nivel: 1, xp: 30 }],
      periodo: "historico", total: 2, eu: null, inicio: null, fim: null }, "historico");
    expect(r?.topo.map((l) => l.avatar)).toEqual(["duquesa", null]);
  });
});
