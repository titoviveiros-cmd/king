/**
 * TELEMETRIA MÍNIMA DO TORNEIO INDIVIDUAL — jogo efetivo separado do tempo fora da mesa; UM evento por
 * torneio, só contagens e segundos; nada de semente, código, carta ou pessoa; e nenhum prazo.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { analytics, type Adaptador } from "../analytics/analytics.js";
import {
  chaveLocalDoTorneio, comecarSegmento, contarPausa, descartarMedicao, encerrarMedicao, fecharSegmento,
} from "./tempoDoTorneioSolo.js";

class Memoria {
  m = new Map<string, string>();
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, v); }
  removeItem(k: string) { this.m.delete(k); }
}
const enviados: { evento: string; payload: Record<string, unknown> }[] = [];
const espiao: Adaptador = { nome: "espiao", enviar(evento, payload) { enviados.push({ evento, payload }); } } as Adaptador;
const T0 = Date.UTC(2026, 10, 27, 20, 0, 0);
const MIN = 60_000;
const K = chaveLocalDoTorneio({ formato: "mini16", semente: 987654321 });

beforeEach(() => {
  (globalThis as { localStorage?: unknown }).localStorage = new Memoria();
  enviados.length = 0;
  analytics.usar(espiao);
  analytics.definirContexto({});
});
afterEach(() => {
  delete (globalThis as { localStorage?: unknown }).localStorage;
  analytics.usar({ nome: "silencioso", enviar() {} } as Adaptador);
});

describe("jogo efetivo × fora da mesa", () => {
  it("soma só os segmentos com a mesa na tela; pausa e saída contadas; fora = o resto", () => {
    comecarSegmento(K, T0);
    fecharSegmento(K, T0 + 12 * MIN);          // 12 min jogando
    contarPausa(K);                             // pausou…
    comecarSegmento(K, T0 + 3 * 60 * MIN);      // …e voltou 3 h depois
    fecharSegmento(K, T0 + 3 * 60 * MIN + 15 * MIN); // +15 min
    // um registro antigo, com uma saída da regra anterior (os bots concluíam)
    localStorage.setItem("king:torneio-tempo", JSON.stringify({ ...JSON.parse(localStorage.getItem("king:torneio-tempo")!), saidasComBots: 1 }));
    comecarSegmento(K, T0 + 4 * 60 * MIN);
    comecarSegmento(K, T0 + 4 * 60 * MIN + MIN); // idempotente: o segmento aberto não reinicia
    const r = encerrarMedicao(K, { formato: "mini16", campeao: true, partidas: 3 }, T0 + 4 * 60 * MIN + 18 * MIN);
    expect(r).toEqual({ jogoS: 45 * 60, foraS: (4 * 60 + 18 - 45) * 60, pausas: 1, saidasComBots: 1 });
    expect(enviados).toEqual([{
      evento: "tournament_finished",
      payload: { modalidade: "solo", formato: "mini16", campeao: true, partidas: 3, jogo_s: 2700, fora_s: 12_780, pausas: 1, saidas_bots: 1 },
    }]);
  });

  it("UM evento por torneio: encerrar de novo não manda nada; sem registro, nada é inventado", () => {
    comecarSegmento(K, T0);
    encerrarMedicao(K, { formato: "mini16", campeao: false, partidas: 1 }, T0 + MIN);
    expect(encerrarMedicao(K, { formato: "mini16", campeao: false, partidas: 1 }, T0 + 2 * MIN)).toBeNull();
    expect(encerrarMedicao("copa32:1", { formato: "copa32", campeao: false, partidas: 1 }, T0)).toBeNull();
    expect(enviados).toHaveLength(1);
  });

  it("ENCERRADO pela pessoa: a medição some sem evento nenhum, e só a do próprio torneio", () => {
    comecarSegmento(K, T0);
    descartarMedicao("copa32:1");
    expect(localStorage.getItem("king:torneio-tempo")).not.toBeNull();
    descartarMedicao(K);
    expect(localStorage.getItem("king:torneio-tempo")).toBeNull();
    fecharSegmento(K, T0 + MIN); // a Mesa desmonta depois: nada renasce
    expect(localStorage.getItem("king:torneio-tempo")).toBeNull();
    expect(encerrarMedicao(K, { formato: "mini16", campeao: false, partidas: 1 }, T0 + MIN)).toBeNull();
    expect(enviados).toEqual([]);
  });

  it("o evento não leva semente, chave local, código nem nada fora do esquema", () => {
    comecarSegmento(K, T0);
    encerrarMedicao(K, { formato: "mini16", campeao: false, partidas: 2 }, T0 + MIN);
    const texto = JSON.stringify(enviados);
    expect(texto).not.toContain("987654321");
    expect(texto).not.toContain(K);
    expect(Object.keys(enviados[0].payload).sort()).toEqual(
      ["campeao", "fora_s", "formato", "jogo_s", "modalidade", "partidas", "pausas", "saidas_bots"],
    );
  });

  it("o módulo só mede: nenhum prazo, nenhuma expiração, e não toca no save do torneio", () => {
    const f = readFileSync(new URL("./tempoDoTorneioSolo.ts", import.meta.url), "utf8").replace(/\/\/.*$/gm, "");
    for (const proibido of ["setInterval", "setTimeout", "expirar", "\"king:torneio\"", "apagarTorneio", "gravarTorneio"]) {
      expect(f.includes(proibido), proibido).toBe(false);
    }
  });
});
