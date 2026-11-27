/**
 * AS DUAS MODALIDADES DE TORNEIO NÃO SE MISTURAM (27/11/2026).
 *
 *   • individual (contra bots): save `king:torneio`, sem prazo, retomada exata, saída concluída pelos bots;
 *   • online (com amigos): registro `king:torneio-online` (só o código + visto em), prazo de 5 min do
 *     servidor, sala própria.
 * Um nunca lê, grava ou apaga o do outro; a consulta da chave de um nunca abre a do outro; os módulos
 * não se importam (nada de retomada do solo no online, nem de sessão online no solo).
 */
import { afterEach, beforeEach, describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { CHAVE_DO_TORNEIO, apagarTorneio, gravarTorneio, haTorneioParaContinuar, lerTorneio } from "./persistencia.js";
import { criarTorneio } from "./orquestrador.js";
import { esquecerUltimoTorneio, guardarUltimoTorneio, lerUltimoTorneio } from "./online/sessao.js";

const CHAVE_ONLINE = "king:torneio-online";
let dados: Map<string, string>;
const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
beforeEach(() => {
  dados = new Map();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: (k: string) => dados.get(k) ?? null, setItem: (k: string, v: string) => { dados.set(k, v); }, removeItem: (k: string) => { dados.delete(k); } },
  });
});
afterEach(() => {
  if (original) Object.defineProperty(globalThis, "localStorage", original);
  else delete (globalThis as { localStorage?: unknown }).localStorage;
});

describe("saves e sessões independentes", () => {
  it("os dois existem ao mesmo tempo, cada um na sua chave", () => {
    gravarTorneio(criarTorneio("mini16", 5, "leao"));
    guardarUltimoTorneio("123456");
    expect([...dados.keys()].sort()).toEqual([CHAVE_DO_TORNEIO, CHAVE_ONLINE].sort());
    expect(haTorneioParaContinuar()).toBe(true);
    expect(lerUltimoTorneio()).toBe("123456");
  });

  it("encerrar o individual não apaga o online", () => {
    gravarTorneio(criarTorneio("copa32", 6, "leao"));
    guardarUltimoTorneio("654321");
    apagarTorneio();
    expect(dados.has(CHAVE_DO_TORNEIO)).toBe(false);
    expect(lerUltimoTorneio()).toBe("654321");
  });

  it("esquecer o online não apaga o individual", () => {
    gravarTorneio(criarTorneio("mini16", 7, "leao"));
    guardarUltimoTorneio("111111");
    esquecerUltimoTorneio();
    expect(dados.has(CHAVE_ONLINE)).toBe(false);
    expect(lerTorneio().tipo).toBe("ok");
    expect(haTorneioParaContinuar()).toBe(true);
  });

  it("um código online guardado não faz a Home oferecer 'Continuar mini-torneio' (individual)", () => {
    guardarUltimoTorneio("222222");
    expect(haTorneioParaContinuar()).toBe(false);
    expect(lerTorneio().tipo).toBe("vazio");
  });

  it("um save individual não vira 'Voltar ao torneio' online", () => {
    gravarTorneio(criarTorneio("mini16", 8, "leao"));
    expect(lerUltimoTorneio()).toBeNull();
  });
});

describe("módulos separados (na fonte)", () => {
  const pasta = __dirname;
  const fonte = (f: string) => readFileSync(join(pasta, f), "utf8");
  const online = readdirSync(join(pasta, "online")).filter((f) => /\.tsx?$/.test(f) && !/\.test\./.test(f));

  it("o online não importa a persistência, a retomada nem a partida do individual", () => {
    for (const f of online) {
      const s = fonte(join("online", f));
      expect(s, f).not.toMatch(/from "\.\.\/(persistencia|retomada|partidaDoTorneio|ModoTorneio|ConsultaDaChave|ConfirmarSaida)\.js"/);
      expect(s, f).not.toContain('"king:torneio"');
    }
  });

  it("o individual não importa nada do online e usa a própria consulta da chave", () => {
    for (const f of ["ModoTorneio.tsx", "persistencia.ts", "retomada.ts", "partidaDoTorneio.ts", "ConsultaDaChave.tsx", "ConfirmarSaida.tsx"]) {
      expect(fonte(f), f).not.toMatch(/from "\.\/online\//);
      expect(fonte(f), f).not.toContain("king:torneio-online");
    }
    expect(fonte("ModoTorneio.tsx")).toContain('import { ConsultaDaChave } from "./ConsultaDaChave.js";');
  });

  it("a Home: 'Jogar mini-torneio' e 'Continuar mini-torneio' são do individual; o online só dentro de 'Jogar com amigos'", () => {
    const home = fonte("../ui/Home.tsx");
    const painel = home.slice(home.indexOf("{online && painel && ("), home.indexOf("O SELETOR SOB DEMANDA"));
    expect(painel).toContain("Mini-torneio online");
    expect(painel).toContain("<RegraDosHumanos");
    const jsx = home.slice(home.indexOf("<div className=\"home\">"));
    const fora = jsx.replace(painel, ""); // o JSX da Home fora do painel dos amigos
    expect(fora).not.toMatch(/Mini-torneio online|onTorneioOnline/);
    expect(fora).toContain("torneio.onContinuar()");
  });
});
