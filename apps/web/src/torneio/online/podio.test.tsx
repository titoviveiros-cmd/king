/**
 * O PÓDIO DOS QUATRO — lido do servidor, nunca calculado no cliente.
 *
 * A mesa final já sai do servidor com a classificação oficial completa (`classificacao.ordem`, a
 * cadeia de desempate do motor) e o campeão é o 1º dela. Aqui se prova que o pódio é exatamente
 * essa ordem, que existe um campeão só, que todos os participantes veem o mesmo pódio, e que, sem
 * dados coerentes, não há pódio inventado.
 */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { parse } from "node-html-parser";
import { lerEstadoDoTorneio, podioOficial, type EstadoDoTorneio } from "./estado.js";
import { PodioOnline } from "./ModoTorneioOnline.js";

const lista = <T,>(xs: T[]) => ({ toArray: () => xs });
const P = (id: number, humano = false) => ({
  id, nome: humano ? `Humano ${id}` : `Bot ${id}`, avatar: "leao", humano, conectado: true, confirmado: true,
  anfitriao: id === 0, eliminado: false,
});
const mesa = (id: string, fase: number, indice: number, assentos: number[], ordem: number[], pontos: number[]) => ({
  id, fase, indice, assentos: lista(assentos), estado: "encerrada", ordem: lista(ordem), pontos: lista(pontos), desempates: lista([]),
});

/** Torneio de `n` encerrado. A mesa final tem assentos [8, 3, 0, 12] e a ordem oficial 3 → 0 → 12 → 8. */
function encerrado(n: 16 | 32, extra: Record<string, unknown> = {}): EstadoDoTorneio {
  const fases = n === 16 ? 3 : 4;
  return lerEstadoDoTorneio({
    codigo: "123456", formato: n === 16 ? "mini16" : "copa32", status: "encerrado", fase: fases - 1, totalFases: fases,
    capacidade: n, campeao: 3, motivo: "",
    participantes: lista(Array.from({ length: n }, (_, i) => P(i, i < 2))),
    mesas: lista([mesa(`f${fases - 1}m0`, fases - 1, 0, [8, 3, 0, 12], [3, 0, 12, 8], [-40, 120, 20, -100])]),
    ...extra,
  })!;
}

describe("podioOficial", () => {
  for (const n of [16, 32] as const) {
    it(`${n}: os quatro da mesa final, na ordem oficial, com os pontos da final`, () => {
      expect(podioOficial(encerrado(n))!.map((l) => [l.posicao, l.id, l.pontos])).toEqual([
        [1, 3, 120], [2, 0, 20], [3, 12, -100], [4, 8, -40],
      ]);
    });
  }

  it("um campeão só, e ele é o `campeao` do estado", () => {
    const p = podioOficial(encerrado(16))!;
    expect(p.filter((l) => l.posicao === 1)).toHaveLength(1);
    expect(p[0].id).toBe(3);
  });

  it("sem pódio inventado: andamento, interrompido, sem final, final aberta, 1º ≠ campeão, ordem incompleta ou repetida", () => {
    const casos: Record<string, unknown>[] = [
      { status: "andamento" },
      { status: "interrompido", campeao: -1 },
      { campeao: -1 },
      { mesas: lista([]) },
      { mesas: lista([{ ...mesa("f2m0", 2, 0, [8, 3, 0, 12], [], []), estado: "jogando" }]) },
      { campeao: 0 },
      { mesas: lista([mesa("f2m0", 2, 0, [8, 3, 0, 12], [3, 0, 12], [-40, 120, 20, -100])]) },
      { mesas: lista([mesa("f2m0", 2, 0, [8, 3, 0, 12], [3, 0, 0, 8], [-40, 120, 20, -100])]) },
      { mesas: lista([mesa("f2m0", 2, 0, [8, 3, 0, 12], [3, 0, 12, 99], [-40, 120, 20, -100])]) },
    ];
    for (const extra of casos) expect(podioOficial(encerrado(16, extra)), JSON.stringify(extra)).toBeNull();
  });
});

describe("o pódio na tela", () => {
  const html = (e: EstadoDoTorneio, eu: number | null) => parse(renderToStaticMarkup(<PodioOnline e={e} eu={eu} />));

  it("quatro lugares, medalhas e títulos na ordem, nomes, bichos e 'bot'", () => {
    const root = html(encerrado(16), 0);
    const lugares = root.querySelectorAll(".tno-podio > li");
    expect(lugares.map((l) => l.classList.toString().replace(/\s+/g, " ").trim())).toEqual([
      "tno-lugar tno-lugar-1", "tno-lugar tno-lugar-2 tn-eu", "tno-lugar tno-lugar-3", "tno-lugar tno-lugar-4",
    ]);
    expect(lugares.map((l) => l.querySelector(".tno-medalha")!.text)).toEqual(["🥇", "🥈", "🥉", "🏅"]);
    expect(lugares.map((l) => l.querySelector(".tno-lugar-titulo")!.text)).toEqual(["Campeão", "Vice-campeão", "3º lugar", "4º lugar"]);
    expect(lugares[0].getAttribute("aria-label")).toBe("1º lugar, campeão: Bot 3 (bot), 120 pontos na final");
    expect(lugares[1].getAttribute("aria-label")).toBe("2º lugar: Humano 0 — você, 20 pontos na final");
    expect(lugares.every((l) => l.querySelector(".tn-av")!.text.trim().length > 0)).toBe(true);
    expect(root.querySelectorAll("[aria-label*='campeão']")).toHaveLength(1);
  });

  it("todos veem o MESMO pódio: só o destaque de 'você' muda", () => {
    const limpar = (s: string) => s.replace(/ tn-eu/g, "").replace(/ \(você\)/g, "").replace(/ — você/g, "");
    const vistas = [0, 1, 3, 8, null].map((eu) => limpar(renderToStaticMarkup(<PodioOnline e={encerrado(32)} eu={eu} />)));
    expect(new Set(vistas).size).toBe(1);
  });

  it("sem pódio coerente, nada é desenhado", () => {
    expect(renderToStaticMarkup(<PodioOnline e={encerrado(16, { status: "andamento" })} eu={0} />)).toBe("");
  });
});
