/**
 * ROYAL EDITION — a fundação visual (F5).
 *
 * (Os SVGs base têm o próprio arquivo: royalSvg.test.tsx.)
 *
 * O que se prova aqui é o CONTRATO que as outras frentes vão usar, não a beleza:
 *   1. cada classe base documentada no topo de royal.css existe de verdade no arquivo;
 *   2. o movimento novo para com `prefers-reduced-motion`;
 *   3. o tema é carregado DEPOIS de theme.css (senão o acabamento perde a cascata);
 */
import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";

const CSS = readFileSync(new URL("./royal.css", import.meta.url), "utf8");
const MAIN = readFileSync(new URL("../main.tsx", import.meta.url), "utf8");

describe("royal.css, o tema único", () => {
  const cabecalho = CSS.slice(0, CSS.indexOf("§1 TOKENS ═"));

  it("toda classe base documentada no índice existe no arquivo", () => {
    const documentadas = [...new Set([...cabecalho.matchAll(/^\s+(\.rl-[a-z-]+)/gm)].map((m) => m[1]))];
    expect(documentadas.length).toBeGreaterThanOrEqual(15);
    const corpo = CSS.slice(CSS.indexOf("§2 CLASSES BASE ═"));
    for (const c of documentadas) {
      expect(corpo, `${c} está no índice mas não tem regra`).toMatch(new RegExp(`${c.replace(".", "\\.")}[\\s{,:.]`));
    }
  });

  it("todo token usado no arquivo está declarado no :root", () => {
    const declarados = new Set([...CSS.matchAll(/(--rl-[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
    const usados = new Set([...CSS.matchAll(/var\((--rl-[a-z0-9-]+)/g)].map((m) => m[1]));
    for (const t of usados) expect(declarados.has(t), `${t} usado sem declaração`).toBe(true);
  });

  it("movimento reduzido: as durações zeram e as animações novas param", () => {
    const blocos = [...CSS.matchAll(/@media \(prefers-reduced-motion:reduce\)\{([\s\S]*?)\n\}/g)].map((m) => m[1]).join("\n");
    expect(blocos).toMatch(/--rl-dur-festa:0s/);
    for (const anim of [".rl-aro--vez::after", ".rl-emblema--flutua .rl-coroa", ".rl-entra", ".rl-brilho::after"]) {
      expect(blocos, `${anim} continua animando com movimento reduzido`).toContain(anim);
    }
  });

  it("animação nova só mexe em transform e opacity", () => {
    const keyframes = [...CSS.matchAll(/@keyframes (rl[A-Za-z]+)\{([\s\S]*?)\}\s*\n/g)];
    expect(keyframes.length).toBeGreaterThanOrEqual(4);
    for (const [, nome, corpo] of keyframes) {
      const props = [...corpo.matchAll(/([a-z-]+)\s*:/g)].map((m) => m[1]);
      for (const p of props) expect(["transform", "opacity"], `@keyframes ${nome} anima ${p}`).toContain(p);
    }
  });

  it("é carregado logo depois de theme.css", () => {
    const tema = MAIN.indexOf('import "./ui/theme.css"');
    const royal = MAIN.indexOf('import "./ui/royal.css"');
    expect(tema).toBeGreaterThan(-1);
    expect(royal).toBeGreaterThan(tema);
  });
});
