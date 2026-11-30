// A ORIGEM DAS CARTAS DO SERVIDOR: gerador criptográfico, sem viés, um baralho novo por mão.
import * as crypto from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { baralhoCompleto, cardId, type Card } from "@king/engine";

vi.mock("node:crypto", async (original) => {
  const real = await original<typeof import("node:crypto")>();
  return { ...real, randomInt: vi.fn(real.randomInt) };
});
// O setup do Vitest já importou o servidor: sem isto, o módulo viria do cache, com o `crypto` original.
vi.resetModules();
const { baralhoSeguro, embaralharSeguro } = await import("./baralho.js");
const { AutoridadeDaPartida } = await import("./autoridade.js");
const sorteio = vi.mocked(crypto.randomInt);

const P = ["P0", "P1", "P2", "P3"];
const ids = (cs: readonly Card[]) => cs.map(cardId).join();

afterEach(() => { vi.restoreAllMocks(); sorteio.mockClear(); });

/** Fecha a mão em curso sem jogar (o que importa aqui é a distribuição seguinte) e avança por consenso. */
function proximaMao(a: InstanceType<typeof AutoridadeDaPartida>, rotulo: string): void {
  a.estadoAutoritativo()!.hand!.handScores = [0, 0, 0, 0];
  P.forEach((p, s) => a.marcarPronto(s as 0 | 1 | 2 | 3, p, { actionId: `${rotulo}-${s}` }));
  expect(a.avancarMao().ok).toBe(true);
}

describe("baralhoSeguro", () => {
  it("é um baralho completo, sorteado pelo crypto com um inteiro por posição (52, 51, …, 2)", () => {
    expect(baralhoCompleto(baralhoSeguro())).toBe(true);
    expect(sorteio.mock.calls.map((c) => c[0])).toEqual(Array.from({ length: 51 }, (_, i) => 52 - i));
  });

  it("não usa Math.random nem relógio: com os dois travados, os baralhos continuam diferentes", () => {
    const aleatorio = vi.spyOn(Math, "random").mockReturnValue(0.5);
    vi.spyOn(Date, "now").mockReturnValue(1);
    const vistos = new Set(Array.from({ length: 200 }, () => ids(baralhoSeguro())));
    expect(vistos.size).toBe(200);
    expect(aleatorio).not.toHaveBeenCalled();
  });

  it("se o gerador do sistema falhar, a partida NÃO começa e nada fica pela metade", () => {
    sorteio.mockImplementationOnce(() => { throw new Error("sem entropia"); });
    const a = new AutoridadeDaPartida();
    expect(() => a.iniciar(P, "m")).toThrow("sem entropia");
    expect(a.iniciada).toBe(false);
    expect(a.stateVersion).toBe(0);
    expect(a.iniciar(P, "m").ok).toBe(true);
  });

  it("SEM VIÉS: em 10.400 baralhos, cada carta cai em cada posição na proporção esperada (qui-quadrado)", () => {
    const N = 10_400;
    const canonicos = new Map<string, number>();
    const contagem: number[][] = Array.from({ length: 52 }, () => new Array<number>(52).fill(0));
    for (let i = 0; i < N; i++) {
      if (i % 100 === 0) sorteio.mockClear(); // o registro de chamadas do espião não se acumula
      baralhoSeguro().forEach((c, pos) => {
        const id = cardId(c);
        if (!canonicos.has(id)) canonicos.set(id, canonicos.size);
        contagem[canonicos.get(id)!][pos]++;
      });
    }
    const esperado = N / 52;
    let qui2 = 0;
    for (const linha of contagem) for (const v of linha) qui2 += (v - esperado) ** 2 / esperado;
    // Sob uniformidade, (51/52)·soma tem média 51² = 2601 e desvio ≈ 72. A faixa é de ±7 desvios:
    // um sorteio correto praticamente nunca reprova, e o Fisher-Yates com defeito passa longe.
    const z = (qui2 * (51 / 52) - 2601) / Math.sqrt(2 * 2601);
    expect(Math.abs(z)).toBeLessThan(7);
  }, 120_000);

  it("embaralharSeguro não altera a lista recebida", () => {
    const lista = Object.freeze([1, 2, 3, 4, 5]);
    expect([...embaralharSeguro(lista)].sort()).toEqual([1, 2, 3, 4, 5]);
  });
});

describe("a partida do servidor", () => {
  it("sorteia SÓ a mão que começa: 51 sorteios por mão, e a próxima ainda não existe", () => {
    const a = new AutoridadeDaPartida();
    a.iniciar(P, "m");
    expect(sorteio).toHaveBeenCalledTimes(51);
    const m = a.estadoAutoritativo()!;
    expect(m).toMatchObject({ seed: 0, baralhoExterno: true });
    expect(new Set(m.hand!.hands.flat().map(cardId)).size).toBe(52);
    for (let mao = 2; mao <= 10; mao++) {
      const anterior = ids(m.hand!.hands.flat());
      proximaMao(a, `mao${mao}`);
      expect(sorteio).toHaveBeenCalledTimes(51 * mao);
      expect(ids(m.hand!.hands.flat())).not.toBe(anterior);
    }
  });

  it("duas partidas com os mesmos jogadores e o mesmo id têm cartas diferentes", () => {
    const [a, b] = [new AutoridadeDaPartida(), new AutoridadeDaPartida()];
    a.iniciar(P, "igual");
    b.iniciar(P, "igual");
    expect(ids(a.estadoAutoritativo()!.hand!.hands.flat())).not.toBe(ids(b.estadoAutoritativo()!.hand!.hands.flat()));
  });
});

describe("alarme: outro ponto do servidor distribuindo cartas", () => {
  const raiz = fileURLToPath(new URL("..", import.meta.url));
  const fontes = (readdirSync(raiz, { recursive: true }) as string[])
    .map((f) => f.replace(/\\/g, "/"))
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !f.startsWith("testes/") && !/apoioDeTeste/.test(f));
  const onde = (padrao: RegExp) => fontes.filter((f) => padrao.test(readFileSync(join(raiz, f), "utf8"))).sort();

  // Um ALARME contra descuido (busca no texto), e não uma garantia: não enxerga apelidos de função.
  it("só a autoridade cria partida e distribui, e a mesa de bots usa a fonte segura", () => {
    expect(fontes.length).toBeGreaterThan(20);
    expect(onde(/\bcreateMatch\(/)).toEqual(["match/autoridade.ts"]);
    expect(onde(/\bstartNextHand\(/)).toEqual(["match/autoridade.ts"]);
    expect(onde(/\bbaralhoDaSemente\b|testes\/baralhos/)).toEqual([]);
    expect(onde(/\b(?:partidaDeBots|jogarMesaDeBots)\(/)).toEqual(["rooms/TorneioRoom.ts"]);
    expect(readFileSync(join(raiz, "rooms/TorneioRoom.ts"), "utf8").match(/partidaDeBots\([^)]*\)/g))
      .toEqual(["partidaDeBots(nomes, baralhoSeguro)"]);
    // A sala nunca escolhe a fonte das cartas: o padrão (seguro) é o único caminho.
    expect(readFileSync(join(raiz, "rooms/KingRoom.ts"), "utf8").match(/autoridade\.iniciar\(.*\);/g)).toEqual([
      "autoridade.iniciar(this.state.seats.map((a) => a.nick), randomUUID());",
      "autoridade.iniciar(nomes, randomUUID());",
    ]);
  });
});
