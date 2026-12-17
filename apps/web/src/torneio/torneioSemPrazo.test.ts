/**
 * O TORNEIO SOLO NÃO TEM PRAZO (decisão do dono, 27/11/2026 — substitui o prazo de 3 min de 26/11).
 *
 * Com UM humano e bots, o "Continuar mini-torneio" fica disponível enquanto houver um torneio válido
 * não concluído: dias ou semanas depois. Os saves das versões anteriores (esquema 1 da 0.1.1, sem
 * data; esquema 2 da 0.1.2/0.1.3, com `ativoEm`) são recuperados. Nada roda enquanto a pessoa está
 * fora (sem pulso, sem relógio de ausência). Um torneio encerrado e visto não volta.
 */
import { afterEach, describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as persistencia from "./persistencia.js";
import { CHAVE_DO_TORNEIO, gravarTorneio, haTorneioParaContinuar, lerTorneio, type Armazenamento } from "./persistencia.js";
import { criarTorneio } from "./orquestrador.js";

const DIA = 24 * 60 * 60_000;
function memoria(): Armazenamento {
  const d = new Map<string, string>();
  return { getItem: (k) => d.get(k) ?? null, setItem: (k, v) => { d.set(k, v); }, removeItem: (k) => { d.delete(k); } };
}
afterEach(() => { vi.useRealTimers(); });

describe("sem prazo de ausência", () => {
  it("retomado depois de dias e de semanas: o botão continua e o torneio volta igual", () => {
    vi.useFakeTimers({ now: new Date("2026-11-27T10:00:00-03:00") });
    const arm = memoria();
    const t = criarTorneio("mini16", 5, "leao");
    gravarTorneio(t, {}, arm);
    for (const dias of [0, 1, 3, 14, 45]) {
      vi.setSystemTime(new Date("2026-11-27T10:00:00-03:00").getTime() + dias * DIA);
      expect(haTorneioParaContinuar(arm), `${dias} dias depois`).toBe(true);
      const l = lerTorneio(arm);
      expect(l.tipo).toBe("ok");
      if (l.tipo === "ok") expect(JSON.stringify(l.restaurado.torneio)).toBe(JSON.stringify(t));
    }
  });

  it("o save não tem data nenhuma (não há o que expirar) e o módulo não exporta prazo, pulso nem expiração", () => {
    const arm = memoria();
    gravarTorneio(criarTorneio("copa32", 6, "leao"), {}, arm);
    expect(arm.getItem(CHAVE_DO_TORNEIO)).not.toMatch(/ativoEm|Em"|data/);
    for (const nome of ["PRAZO_DE_AUSENCIA_MS", "renovarPresenca", "torneioExpirou", "dentroDoPrazo", "AVISO_DE_TORNEIO_EXPIRADO"]) {
      expect(nome in persistencia, nome).toBe(false);
    }
  });

  it("save da 0.1.1 (esquema 1, sem data) é RECUPERADO — antes era descartado como expirado", () => {
    const arm = memoria();
    arm.setItem(CHAVE_DO_TORNEIO, JSON.stringify({ v: 1, formato: "mini16", semente: 1, avatar: "leao", qa: false, maoInicial: 1, resultados: {}, emPartida: null }));
    expect(lerTorneio(arm).tipo).toBe("ok");
    expect(haTorneioParaContinuar(arm)).toBe(true);
  });

  it("save da 0.1.2/0.1.3 (esquema 2) com `ativoEm` de dias atrás é RECUPERADO (a data é ignorada)", () => {
    const arm = memoria();
    arm.setItem(CHAVE_DO_TORNEIO, JSON.stringify({ v: 2, formato: "copa32", semente: 9, avatar: "sapo", qa: false, maoInicial: 1, resultados: {}, emPartida: null, ativoEm: Date.now() - 20 * DIA }));
    expect(lerTorneio(arm).tipo).toBe("ok");
    expect(haTorneioParaContinuar(arm)).toBe(true);
  });
});

describe("nada roda enquanto a pessoa está fora (na fonte)", () => {
  const fonte = (f: string) => readFileSync(join(__dirname, f), "utf8");
  it("o ModoTorneio não tem pulso, relógio de ausência nem expiração", () => {
    const m = fonte("ModoTorneio.tsx").replace(/\/\/.*$/gm, "");
    for (const proibido of ["setInterval", "visibilitychange", "performance.now", "renovarPresenca", "expirar", "PRAZO_DE_AUSENCIA"]) {
      expect(m.includes(proibido), proibido).toBe(false);
    }
  });
  it("a Home não reavalia prazo nenhum: o botão é só lido", () => {
    const app = fonte("../App.tsx");
    expect(app).not.toMatch(/torneioExpirou|AVISO_DE_TORNEIO_EXPIRADO|setPulsoDaHome/);
    expect(app).toMatch(/podeContinuar: haTorneioParaContinuar\(\)/);
  });
});
