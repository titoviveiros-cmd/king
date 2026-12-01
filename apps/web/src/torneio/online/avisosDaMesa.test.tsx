/**
 * AS NOTÍCIAS SOBRE QUEM JOGA COM VOCÊ, A TOALHA DO TORNEIO E A CÓPIA DO CÓDIGO (30/11/2026) — a parte que não
 * precisa de navegador. Ponta a ponta: tests-torneio/experiencia.spec.ts e tests/copiarCodigo.spec.ts.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { parse } from "node-html-parser";
import type { PresencaNaMesa, TipoDePresenca } from "@king/protocol";
import { juntarNomes, receberPresenca, textoDoAviso, type AvisoDaMesa } from "../../game/avisosDaMesa.js";
import { AvisoDaMesaFlutuante } from "../../ui/AvisoNaMesa.js";
import { lerEstadoDoTorneio } from "./estado.js";
import { EscolhaDaMesa, MESAS } from "../../ui/EscolhaDaMesa.js";
import { CopiarCodigo } from "../../ui/CopiarCodigo.js";
import { copiarTexto } from "../../net/copiar.js";

const p = (tipo: TipoDePresenca, nome: string, restaMs: number | null = null): PresencaNaMesa => ({ tipo, nome, restaMs });
const fila = (...ps: PresencaNaMesa[]) => ps.reduce<readonly AvisoDaMesa[]>((f, x) => receberPresenca(f, x, 1_000), []);
const textos = (f: readonly AvisoDaMesa[]) => f.map((a) => textoDoAviso(a, 1_000));

describe("as frases", () => {
  it("ausência, queda, prazo esgotado e abandono dizem coisas diferentes; só mostram prazo se o servidor informou", () => {
    expect(textos(fila(p("ausente", "Rafael", 299_000)))).toEqual(["Rafael se ausentou temporariamente. Um bot jogará em seu lugar. Prazo para voltar: 4:59."]);
    expect(textos(fila(p("ausente", "Rafael")))).toEqual(["Rafael se ausentou temporariamente. Um bot jogará em seu lugar."]);
    expect(textos(fila(p("caiu", "Rafael", 297_000)))).toEqual(["Rafael perdeu a conexão. Um bot jogará em seu lugar, se for preciso. Prazo para voltar: 4:57."]);
    expect(textos(fila(p("voltou", "Rafael")))).toEqual(["Rafael retornou à partida."]);
    expect(textos(fila(p("prazo", "Rafael")))).toEqual(["O prazo de Rafael terminou. Um bot jogará em seu lugar até o fim."]);
    expect(textos(fila(p("abandonou", "Rafael")))).toEqual(["Rafael abandonou o torneio. Um bot jogará em seu lugar até o fim."]);
  });

  it("várias pessoas: uma frase só, no plural; com dois prazos, vale o que acaba primeiro", () => {
    expect(juntarNomes(["Rafael", "Pedro", "Ana"])).toBe("Rafael, Pedro e Ana");
    expect(textos(fila(p("abandonou", "Rafael"), p("abandonou", "Pedro")))).toEqual(["Rafael e Pedro abandonaram o torneio. Bots jogarão em seus lugares até o fim."]);
    expect(textos(fila(p("voltou", "Rafael"), p("voltou", "Pedro")))).toEqual(["Rafael e Pedro retornaram à partida."]);
    expect(textos(fila(p("ausente", "Rafael", 299_000), p("ausente", "Pedro", 240_000)))[0]).toContain("Prazo para voltar: 4:00.");
    expect(textos(fila(p("prazo", "Rafael"), p("prazo", "Pedro")))).toEqual(["O prazo de Rafael e Pedro terminou. Bots jogarão em seus lugares até o fim."]);
  });

  it("sala com amigos: o abandono diz que o bot JÁ entrou e que a partida continua; nunca fala em torneio ou prazo", () => {
    expect(textos(fila(p("substituido", "Rafael")))).toEqual(["Rafael abandonou a partida e foi substituído por um bot. A partida continuará normalmente."]);
    expect(textos(fila(p("substituido", "Rafael"), p("substituido", "Pedro")))).toEqual(["Rafael e Pedro abandonaram a partida e foram substituídos por bots. A partida continuará normalmente."]);
    for (const t of ["ausente", "caiu", "voltou", "substituido"] as const) expect(textos(fila(p(t, "Rafael")))[0]).not.toMatch(/torneio|prazo/i);
    // o abandono substitui a ausência da mesma pessoa que ainda estivesse na fila
    expect(textos(fila(p("ausente", "Rafael"), p("substituido", "Rafael")))).toHaveLength(1);
  });

  it("o prazo corre na tela, e vencido não promete nada", () => {
    const [a] = fila(p("caiu", "Rafael", 10_000));
    expect(textoDoAviso(a, 6_000)).toContain("0:05");
    expect(textoDoAviso(a, 20_000)).toBe("Rafael perdeu a conexão. Um bot jogará em seu lugar, se for preciso.");
  });
});

describe("a fila", () => {
  it("fatos diferentes ficam separados e em ordem; repetido não muda nada (nem recomeça o tempo do aviso)", () => {
    const f = fila(p("ausente", "Rafael"), p("caiu", "Pedro"));
    expect(f.map((a) => [a.tipo, ...a.nomes])).toEqual([["ausente", "Rafael"], ["caiu", "Pedro"]]);
    expect(receberPresenca(f, p("ausente", "Rafael", 1_000), 5_000)).toBe(f);
  });

  it("o fato novo da MESMA pessoa substitui o antigo, sem apagar o das outras", () => {
    expect(textos(fila(p("caiu", "Rafael"), p("voltou", "Rafael")))).toEqual(["Rafael retornou à partida."]);
    const f = fila(p("ausente", "Rafael"), p("ausente", "Pedro"), p("abandonou", "Rafael"));
    expect(f.map((a) => [a.tipo, ...a.nomes])).toEqual([["ausente", "Pedro"], ["abandonou", "Rafael"]]);
  });
});

describe("sala com amigos: dois apelidos iguais", () => {
  const s = (tipo: TipoDePresenca, nome: string, seat: 0 | 1 | 2 | 3): PresencaNaMesa => ({ tipo, nome, seat, restaMs: null });
  it("são pessoas diferentes, pelo assento: nenhum aviso some, e o fato novo de uma não apaga o da outra", () => {
    expect(textos(fila(s("caiu", "Jogador", 1), s("caiu", "Jogador", 2)))).toEqual(["Jogador e Jogador perderam a conexão. Bots jogarão em seus lugares, se for preciso."]);
    expect(textos(fila(s("substituido", "Jogador", 1), s("voltou", "Jogador", 2)))).toHaveLength(2);
    expect(textos(fila(s("caiu", "Jogador", 1), s("caiu", "Jogador", 2), s("voltou", "Jogador", 2)))).toEqual([
      "Jogador perdeu a conexão. Um bot jogará em seu lugar, se for preciso.", "Jogador retornou à partida.",
    ]);
    const f = fila(s("caiu", "Jogador", 1));
    expect(receberPresenca(f, s("caiu", "Jogador", 1), 2_000)).toBe(f);
  });
});

describe("na tela", () => {
  it("a área fica sempre montada (o leitor de tela anuncia) e nada nela é botão", () => {
    const vazio = parse(renderToStaticMarkup(<AvisoDaMesaFlutuante aviso={null} naMesa />));
    expect(vazio.querySelectorAll('[role="status"]')).toHaveLength(1);
    expect(vazio.querySelectorAll(".tno-aviso")).toHaveLength(0);
    const r = parse(renderToStaticMarkup(<AvisoDaMesaFlutuante aviso={fila(p("voltou", "Rafael"))[0]} naMesa />));
    expect(r.querySelector('[role="status"]')!.text).toBe("Rafael retornou à partida.");
    expect(r.querySelector(".tno-aviso")!.getAttribute("aria-hidden")).toBe("true");
    expect(r.querySelectorAll("button, a")).toHaveLength(0);
    const css = readFileSync(new URL("../../ui/avisoNaMesa.css", import.meta.url), "utf8");
    expect(css).toMatch(/\.tno-avisos\{[^}]*pointer-events:none/);
  });

  it("toalha do torneio: servidor anterior (sem o campo) não oferece a escolha", () => {
    const base = { codigo: "123456", formato: "mini16", status: "lobby" };
    expect(lerEstadoDoTorneio(base)!.toalha).toBe("");
    expect(lerEstadoDoTorneio({ ...base, toalha: "verde" })!.toalha).toBe("verde");
  });

  it("as seis toalhas: com o nível à vista só quando pedido; as livres abrem e as de nível ficam travadas", () => {
    const html = (comNiveis: boolean) => parse(renderToStaticMarkup(
      <EscolhaDaMesa atual="verde" souAnfitriao podeMexer onEscolher={() => {}} comNiveis={comNiveis} />));
    const r = html(true);
    const botoes = r.querySelectorAll("button");
    expect(botoes).toHaveLength(MESAS.length);
    expect(MESAS).toHaveLength(6);
    expect(botoes.filter((b) => b.getAttribute("disabled") === undefined).map((b) => b.getAttribute("aria-label"))).toEqual(["Noite Imperial", "Verde Clássica"]);
    expect(botoes.filter((b) => b.getAttribute("disabled") !== undefined).map((b) => b.text.trim())).toEqual(["🔒 Nível 3", "🔒 Nível 8", "🔒 Nível 10", "🔒 Nível 12"]);
    expect(html(false).text).not.toContain("Nível");
  });
});

describe("copiar o código", () => {
  it("o botão é o próprio código, com ícone; a confirmação fica fora dele", () => {
    const r = parse(renderToStaticMarkup(<CopiarCodigo className="x" codigo="0315" />));
    const b = r.querySelector("button")!;
    expect(b.text.trim()).toBe("0315");
    expect(b.querySelectorAll("svg")).toHaveLength(1);
    expect(b.querySelectorAll('[role="status"]')).toHaveLength(0);
    expect(r.querySelectorAll('[role="status"]')).toHaveLength(1);
  });

  it("sem a API moderna, copia pelo caminho antigo, marcando o texto inteiro (iPhone)", async () => {
    const marcado: number[] = [];
    let valor = "";
    const doc = {
      body: { appendChild: () => undefined, removeChild: () => undefined },
      createElement: () => ({
        set value(v: string) { valor = v; }, get value() { return valor; },
        setAttribute: () => undefined, style: {} as Record<string, string>, select: () => undefined,
        setSelectionRange: (a: number, b: number) => { marcado.push(a, b); },
      }),
      execCommand: () => true,
    };
    expect(await copiarTexto("123456", {}, doc)).toBe("copiado-alternativo");
    expect([valor, ...marcado]).toEqual(["123456", 0, 6]);
  });
});
