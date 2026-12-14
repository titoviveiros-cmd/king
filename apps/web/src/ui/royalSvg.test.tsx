/**
 * ROYAL EDITION — os SVGs base da F5 (ui/Royal.tsx): coroa com gema violeta, medalha e divisor.
 * As frentes F1, F2 e F3/F4 vão usá-los em várias instâncias por tela; o contrato é ser acessível do
 * jeito certo (ornamento fora da leitura, medalha com metal e posição em texto) e não colidir IDs.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { parse } from "node-html-parser";
import { CoroaReal, DivisorReal, Medalha } from "./Royal.js";

describe("os SVGs base", () => {
  it("a coroa é ornamento por padrão e vira imagem com rótulo quando pedido", () => {
    const deco = parse(renderToStaticMarkup(<CoroaReal />)).querySelector("svg")!;
    expect(deco.getAttribute("aria-hidden")).toBe("true");
    expect(deco.getAttribute("role")).toBeUndefined();
    const comRotulo = parse(renderToStaticMarkup(<CoroaReal rotulo="Campeão" />)).querySelector("svg")!;
    expect(comRotulo.getAttribute("role")).toBe("img");
    expect(comRotulo.getAttribute("aria-label")).toBe("Campeão");
    expect(comRotulo.getAttribute("aria-hidden")).toBeUndefined();
  });

  it("duas coroas na mesma tela não dividem IDs de gradiente", () => {
    const html = renderToStaticMarkup(<><CoroaReal /><CoroaReal /><Medalha metal="ouro" /><Medalha metal="prata" /></>);
    const ids = parse(html).querySelectorAll("[id]").map((e) => e.getAttribute("id")!);
    expect(ids.length).toBeGreaterThan(4);
    expect(new Set(ids).size).toBe(ids.length);
    // e nenhum ID tem caractere que quebre `url(#…)`
    for (const id of ids) expect(id).toMatch(/^[a-zA-Z0-9_-]+$/);
  });

  it("a medalha diz o metal e a posição em texto (a cor nunca é o único sinal)", () => {
    const r = (m: "ouro" | "prata" | "bronze", p?: number) => parse(renderToStaticMarkup(<Medalha metal={m} posicao={p} />)).querySelector("svg")!;
    expect(r("ouro", 1).getAttribute("aria-label")).toBe("Ouro, 1º lugar");
    expect(r("prata", 2).getAttribute("aria-label")).toBe("Prata, 2º lugar");
    expect(r("bronze", 3).getAttribute("aria-label")).toBe("Bronze, 3º lugar");
    expect(r("bronze").getAttribute("aria-label")).toBe("Bronze");
    expect(r("ouro", 1).text).toContain("1");
    expect(r("prata", 2).classList.contains("rl-medalha-svg--prata")).toBe(true);
  });

  it("o divisor é ornamento", () => {
    const d = parse(renderToStaticMarkup(<DivisorReal />)).querySelector(".rl-divisor")!;
    expect(d.getAttribute("aria-hidden")).toBe("true");
  });
});
