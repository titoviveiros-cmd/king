// O SELETOR DE AVATARES (KING 0.3.0, progressão Royal, 15/12/2026).
//
// O que se prova aqui (sem jsdom: o componente roda como hook dentro do React de verdade, e os manipuladores
// que o navegador chamaria — clique, foco, Enter/Espaço, que num <button> nativo viram o MESMO clique — são
// chamados direto, dentro de `act`):
//   1. duas seções (Animais, Royal), 8 regulares na grade e 3 especiais destacados;
//   2. bloqueado: visível, cadeado + "Nível N", aria-disabled, e NUNCA escolhido — nem por toque, nem por teclado;
//      a consulta mostra quanto XP falta, dizendo se o número é da CONTA ou deste aparelho;
//   3. os dois próximos desbloqueios ganham destaque; o do nível atual, "Novo!";
//   4. o XP deste aparelho nunca abre avatar (só o nível da conta abre).
import { act, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parse } from "node-html-parser";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SeletorDeAvatares, textoDoQueFalta, type XpDoSeletor } from "./SeletorDeAvatares.js";
import { AVATARES, NIVEL_DO_AVATAR, proximosAvatares, type Avatar } from "./avatares.js";
import { xpParaNivel } from "../game/curvaDeNivel.js";
import { montarHook, prepararAmbienteDeHook } from "../game/rodarHook.js";

type Props = Parameters<typeof SeletorDeAvatares>[0];
type Botao = ReactElement<{ "data-avatar"?: string; onClick?: () => void; onFocus?: () => void; onKeyDown?: unknown; disabled?: boolean; "aria-disabled"?: boolean; className?: string }>;

/** Todos os elementos da árvore devolvida (o componente renderiza só elementos nativos e RostoDoAvatar). */
function elementos(n: ReactNode, saida: ReactElement[] = []): ReactElement[] {
  if (Array.isArray(n)) { for (const x of n) elementos(x, saida); return saida; }
  if (!isValidElement(n)) return saida;
  saida.push(n);
  elementos((n.props as { children?: ReactNode }).children, saida);
  return saida;
}
const botao = (arvore: ReactNode, id: string) => elementos(arvore).find((e) => (e.props as Record<string, unknown>)["data-avatar"] === id) as Botao;
const textoDaInfo = (arvore: ReactNode) => {
  const p = elementos(arvore).find((e) => (e.props as { className?: string }).className === "sa-info")!;
  return String((p.props as { children: ReactNode }).children);
};
const html = (p: Props) => parse(renderToStaticMarkup(<SeletorDeAvatares {...p} />));
const CONTA = (xpTotal: number): XpDoSeletor => ({ xpTotal, origem: "conta" });

let desfazer: () => void;
beforeEach(() => { desfazer = prepararAmbienteDeHook(); });
afterEach(() => desfazer());

describe("as duas coleções", () => {
  it("Animais e Royal, cada uma com 8 regulares na grade e 3 especiais destacados; os 22, uma vez só", () => {
    const r = html({ nivel: 1, xp: null });
    const secoes = r.querySelectorAll(".sa-colecao");
    expect(secoes.map((s) => s.querySelector(".sa-titulo span")!.text)).toEqual(["Animais", "Royal"]);
    for (const s of secoes) {
      expect(s.querySelectorAll(".sa-grade .sa-av")).toHaveLength(8);
      expect(s.querySelectorAll(".sa-especiais .sa-av.sa-esp")).toHaveLength(3);
    }
    expect(secoes[1].querySelectorAll(".sa-especiais .sa-av").map((b) => b.getAttribute("data-avatar"))).toEqual(["rainha", "rei", "imperador"]);
    const ids = r.querySelectorAll(".sa-av").map((b) => b.getAttribute("data-avatar"));
    expect([...ids].sort()).toEqual([...AVATARES].sort());
    // 15/12/2026: os oito bichos regulares são livres (nível 1); nenhum Royal
    expect(secoes.map((s) => s.querySelector(".sa-titulo small")!.text)).toEqual(["8/11", "0/11"]);
  });

  it("o Imperador é o especial supremo da Royal, retrato próprio, no nível 30 (decisão do titular, 16/12/2026)", () => {
    const r = html({ nivel: 30, xp: null });
    const imp = r.querySelector('[data-avatar="imperador"]')!;
    expect(imp.classList.contains("raridade-supremo")).toBe(true);
    expect(imp.classList.contains("bloqueado")).toBe(false);
    expect(imp.querySelector("img.av-retrato")).not.toBeNull();
    for (const n of [25, 26, 29]) expect(html({ nivel: n, xp: null }).querySelector('[data-avatar="imperador"] .sa-selo')!.text, `nível ${n}`).toBe("🔒 Nível 30");
    expect(html({ nivel: 26, xp: null }).querySelector('[data-avatar="dragao"]')!.classList.contains("bloqueado")).toBe(false);
  });
});

describe("bloqueado: visível, mas nunca escolhido", () => {
  it("cadeado + 'Nível N' + aria-disabled em cada um acima do nível; o livre, não", () => {
    const r = html({ nivel: 5, xp: null, onEscolher: () => {} });
    for (const a of AVATARES) {
      const b = r.querySelector(`[data-avatar="${a}"]`)!;
      const travado = NIVEL_DO_AVATAR[a] > 5;
      expect(b.classList.contains("bloqueado"), a).toBe(travado);
      expect(b.getAttribute("aria-disabled") === "true", a).toBe(travado);
      if (travado) expect(b.querySelector(".sa-selo")!.text, a).toBe(`🔒 Nível ${NIVEL_DO_AVATAR[a]}`);
    }
  });

  it("clique OU teclado (Enter/Espaço num <button> nativo = o mesmo clique) num bloqueado: só consulta, nada é escolhido", async () => {
    const escolhidos: Avatar[] = [];
    const h = await montarHook((p: Props) => SeletorDeAvatares(p), { nivel: 4, xp: CONTA(xpParaNivel(4) + 30), onEscolher: (a) => escolhidos.push(a) });
    const rei = botao(h.atual, "rei");
    expect(rei.props.onKeyDown).toBeUndefined(); // nenhum atalho de teclado contorna o clique
    await act(async () => { rei.props.onFocus!(); });
    expect(textoDaInfo(h.atual)).toBe(`Rei de Ouros · 🔒 Nível 21 · faltam ${xpParaNivel(21) - xpParaNivel(4) - 30} XP na conta`);
    await act(async () => { botao(h.atual, "rei").props.onClick!(); });
    await act(async () => { botao(h.atual, "imperador").props.onClick!(); });
    expect(escolhidos).toEqual([]);
    // o liberado, sim
    await act(async () => { botao(h.atual, "aprendiz").props.onClick!(); });
    expect(escolhidos).toEqual(["aprendiz"]);
    await h.desmontar();
  });

  it("vitrine (sem onEscolher): nada é escolhido; ocupado e sem conexão continuam desabilitados de verdade", async () => {
    const h = await montarHook((p: Props) => SeletorDeAvatares(p), { nivel: 26, xp: null });
    expect(botao(h.atual, "dragao").props["aria-disabled"]).toBe(true);
    const r = html({ nivel: 26, xp: null, atual: "leao", emUso: new Set(["panda"]), onEscolher: () => {} });
    expect(r.querySelector('[data-avatar="panda"]')!.getAttribute("disabled")).not.toBeUndefined();
    expect(r.querySelector('[data-avatar="leao"]')!.getAttribute("aria-checked")).toBe("true");
    const off = html({ nivel: 26, xp: null, travado: true, onEscolher: () => {} });
    expect(off.querySelectorAll(".sa-av").every((b) => b.getAttribute("disabled") !== undefined)).toBe(true);
    await h.desmontar();
  });

  it("o avatar de AGORA nunca aparece bloqueado (quem já está sentado não perde a escolha na tela)", () => {
    const r = html({ nivel: 1, xp: null, atual: "rainha", onEscolher: () => {} });
    const b = r.querySelector('[data-avatar="rainha"]')!;
    expect(b.classList.contains("bloqueado")).toBe(false);
    expect(b.getAttribute("aria-checked")).toBe("true");
  });
});

describe("quanto XP falta — e de onde vem o número", () => {
  it("da CONTA: 'faltam N XP na conta'; deste APARELHO: diz que o aparelho não libera", () => {
    expect(textoDoQueFalta("escudeira", CONTA(40))).toBe("faltam 60 XP na conta");
    expect(textoDoQueFalta("imperador", CONTA(0))).toBe(`faltam ${xpParaNivel(30)} XP na conta`);
    expect(xpParaNivel(30)).toBe(23200);
    expect(textoDoQueFalta("imperador", CONTA(16200))).toBe("faltam 7000 XP na conta");
    expect(textoDoQueFalta("imperador", CONTA(23199))).toBe("falta 1 XP na conta");
    expect(textoDoQueFalta("imperador", CONTA(23198))).toBe("faltam 2 XP na conta");
    expect(textoDoQueFalta("imperador", CONTA(23200))).toBe("XP da conta já alcançado — confirmando com o servidor");
    expect(textoDoQueFalta("imperador", { xpTotal: 23199, origem: "aparelho" }))
      .toBe("Neste aparelho faltaria 1 XP — avatar só libera com o XP da conta");
    expect(textoDoQueFalta("imperador", { xpTotal: 23198, origem: "aparelho" }))
      .toBe("Neste aparelho faltariam 2 XP — avatar só libera com o XP da conta");
    expect(textoDoQueFalta("escudeira", { xpTotal: 40, origem: "aparelho" }))
      .toBe("Neste aparelho faltariam 60 XP — avatar só libera com o XP da conta");
    expect(textoDoQueFalta("escudeira", { xpTotal: 5000, origem: "aparelho" }))
      .toBe("Neste aparelho o XP já bateria — avatar só libera com o XP da conta");
    expect(textoDoQueFalta("escudeira", null)).toBeNull();
    expect(textoDoQueFalta("escudeira", { xpTotal: Number.NaN, origem: "conta" })).toBeNull();
  });

  it("muito XP NESTE APARELHO, sem nível da conta: só os 8 livres abrem", () => {
    const r = html({ nivel: null, xp: { xpTotal: 999_999, origem: "aparelho" }, onEscolher: () => {} });
    expect(r.querySelectorAll(".sa-av:not(.bloqueado)").map((b) => b.getAttribute("data-avatar")))
      .toEqual(["leao", "coruja", "panda", "sapo", "raposa", "macaco", "tucano", "unicornio"]);
    expect(r.querySelector(".sa-info")!.text).toContain("avatar só libera com o XP da conta");
  });
});

describe("os próximos desbloqueios", () => {
  it("os dois próximos ganham destaque, na ordem do nível; o do nível atual, 'Novo!'", () => {
    expect(proximosAvatares(null, 2)).toEqual(["escudeira", "aprendiz"]);
    expect(proximosAvatares(1, 2)).toEqual(["escudeira", "aprendiz"]);
    expect(proximosAvatares(4, 2)).toEqual(["princesa", "bobo"]);
    expect(proximosAvatares(9, 2)).toEqual(["valete", "mestre"]);
    expect(proximosAvatares(23, 2)).toEqual(["dragao", "imperador"]);
    expect(proximosAvatares(25, 2)).toEqual(["dragao", "imperador"]);
    expect(proximosAvatares(26, 2)).toEqual(["imperador"]);
    expect(proximosAvatares(29, 2)).toEqual(["imperador"]);
    expect(proximosAvatares(30, 2)).toEqual([]);
    const r = html({ nivel: 3, xp: CONTA(xpParaNivel(3)) });
    expect(r.querySelectorAll(".sa-av.proximo").map((b) => b.getAttribute("data-avatar")).sort()).toEqual(["bobo", "princesa"]);
    expect(r.querySelectorAll(".sa-av.novo").map((b) => b.getAttribute("data-avatar"))).toEqual(["aprendiz"]);
    expect(r.querySelector(".sa-info")!.text).toBe(`Próximo: Princesa · 🔒 Nível 5 · faltam ${xpParaNivel(5) - xpParaNivel(3)} XP na conta`);
    // no nível 4 nenhum avatar libera: nada de 'Novo!'
    expect(html({ nivel: 4, xp: CONTA(xpParaNivel(4)) }).querySelectorAll(".sa-av.novo")).toHaveLength(0);
    expect(html({ nivel: 26, xp: null }).querySelector(".sa-info")!.text).toBe("Próximo: Imperador Royal · 🔒 Nível 30");
    expect(html({ nivel: 30, xp: null }).querySelector(".sa-info")!.text).toBe("Todos os 22 avatares liberados.");
  });
});

describe("a celebração respeita prefers-reduced-motion e só anima opacidade/transform", async () => {
  const css = (await import("node:fs")).readFileSync(new URL("./seletorDeAvatares.css", import.meta.url), "utf8");
  it("a animação do 'Novo!' some com reduced-motion; nada de animar largura, altura, top ou left", () => {
    expect(css).toMatch(/@media \(prefers-reduced-motion:\s*reduce\)\{[^@]*\.sa-av\.novo::after\{animation:none/);
    for (const m of css.matchAll(/@keyframes [\w-]+\s*\{([\s\S]*?)\}\s*\}/g)) {
      const props = [...m[1].matchAll(/([a-z-]+)\s*:/g)].map((x) => x[1]);
      expect(props.every((p) => p === "opacity" || p === "transform"), m[0]).toBe(true);
    }
  });
});

vi.mock("../auth/cosmeticos.js", async (orig) => ({ ...(await orig<object>()), nivelLembrado: () => null, xpLembrado: () => null }));
