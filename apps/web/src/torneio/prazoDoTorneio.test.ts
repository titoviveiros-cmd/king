/**
 * O PRAZO DE AUSÊNCIA DO MINI-TORNEIO SOLO (decisão do dono, 26/11/2026).
 *
 * O DEFEITO: na versão 0.1.1, o save do torneio não tinha data. O "Continuar mini-torneio" aparecia
 * DIAS depois e a pessoa seguia jogando de onde parou. A regra agora: 3 minutos de ausência contínua
 * (app fechado, celular bloqueado, outra tela) e o torneio não volta. Relógio CONTROLADO em todos os
 * testes: `agora` é passado explicitamente — nenhuma espera real.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { jogarMesaDeBots } from "./simulacao.js";
import { avancarFase, criarTorneio, nomesDaMesa, registrarResultado, situacao, type Torneio } from "./orquestrador.js";
import {
  AVISO_DE_TORNEIO_EXPIRADO, CHAVE_DO_TORNEIO, PRAZO_DE_AUSENCIA_MS, TOLERANCIA_DO_RELOGIO_MS, VERSAO_DO_ESQUEMA,
  gravarTorneio, haTorneioParaContinuar, lerTorneio, paraSalvar, renovarPresenca, torneioExpirou, type Armazenamento,
} from "./persistencia.js";

const T0 = Date.UTC(2026, 10, 20, 15, 0, 0); // um instante qualquer, fixo
const MIN = 60_000;

function memoria(): Armazenamento & { dados: Map<string, string> } {
  const dados = new Map<string, string>();
  return { dados, getItem: (k) => dados.get(k) ?? null, setItem: (k, v) => { dados.set(k, v); }, removeItem: (k) => { dados.delete(k); } };
}
function emAndamento(): Torneio {
  let t = criarTorneio("mini16", 7, "leao");
  for (;;) {
    const s = situacao(t);
    if (s.tipo === "simular") for (const m of s.mesas) t = registrarResultado(t, m.id, jogarMesaDeBots(nomesDaMesa(t, m), m.semente));
    else if (s.tipo === "avancar") t = avancarFase(t);
    else return t;
  }
}
function salvoEm(ativoEm: number): ReturnType<typeof memoria> {
  const arm = memoria();
  gravarTorneio(emAndamento(), null, arm, ativoEm);
  return arm;
}

describe("o prazo de 3 minutos", () => {
  it("o prazo é de 3 minutos e o esquema subiu para 2", () => {
    expect(PRAZO_DE_AUSENCIA_MS).toBe(3 * MIN);
    expect(VERSAO_DO_ESQUEMA).toBe(2);
  });

  it("retorno ANTES de 3 min: o torneio volta (falha transitória dentro da tolerância)", () => {
    const arm = salvoEm(T0);
    for (const dt of [0, 30_000, 2 * MIN, 3 * MIN - 1]) {
      expect(lerTorneio(arm, T0 + dt).tipo, `+${dt} ms`).toBe("ok");
      expect(haTorneioParaContinuar(arm, T0 + dt)).toBe(true);
    }
  });

  it("bloqueio a partir de 3 min: não é oferecido nem restaurado", () => {
    const arm = salvoEm(T0);
    for (const dt of [3 * MIN, 3 * MIN + 1, 10 * MIN]) {
      expect(lerTorneio(arm, T0 + dt).tipo, `+${dt} ms`).toBe("expirado");
      expect(haTorneioParaContinuar(arm, T0 + dt)).toBe(false);
      expect(torneioExpirou(arm, T0 + dt)).toBe(true);
    }
  });

  it("tentativa de retorno VÁRIOS DIAS depois (o defeito relatado): expirado", () => {
    const arm = salvoEm(T0);
    expect(lerTorneio(arm, T0 + 4 * 24 * 60 * MIN).tipo).toBe("expirado");
    expect(haTorneioParaContinuar(arm, T0 + 4 * 24 * 60 * MIN)).toBe(false);
  });

  it("sessão antiga da versão 0.1.1 (esquema 1, sem data): expirada — nunca retomada", () => {
    const arm = memoria();
    const v1 = { ...paraSalvar(emAndamento(), null, T0) } as Record<string, unknown>;
    v1.v = 1;
    delete v1.ativoEm;
    arm.setItem(CHAVE_DO_TORNEIO, JSON.stringify(v1));
    expect(lerTorneio(arm, T0).tipo).toBe("expirado");
    expect(haTorneioParaContinuar(arm, T0)).toBe(false);
    expect(renovarPresenca(arm, T0)).toBe("expirado"); // e o pulso não a ressuscita
  });

  it("relógio do celular VOLTADO para trás além da tolerância: expira (na dúvida, nunca reabre)", () => {
    const arm = salvoEm(T0);
    expect(lerTorneio(arm, T0 - TOLERANCIA_DO_RELOGIO_MS + 1).tipo).toBe("ok"); // ajuste fino do relógio: tolerado
    expect(lerTorneio(arm, T0 - TOLERANCIA_DO_RELOGIO_MS).tipo).toBe("expirado");
    expect(lerTorneio(arm, T0 - 24 * 60 * MIN).tipo).toBe("expirado");
  });

  it("relógio ADIANTADO só encurta: expira", () => {
    expect(lerTorneio(salvoEm(T0), T0 + 2 * 24 * 60 * MIN).tipo).toBe("expirado");
  });
});

describe("o pulso (torneio na tela)", () => {
  it("renova dentro do prazo e mantém o torneio vivo enquanto a pessoa está na tela", () => {
    const arm = salvoEm(T0);
    let agora = T0;
    for (let i = 0; i < 60; i++) { // 10 min de jogo contínuo, pulso a cada 10 s
      agora += 10_000;
      expect(renovarPresenca(arm, agora)).toBe("renovado");
    }
    expect(lerTorneio(arm, agora + 3 * MIN - 1).tipo).toBe("ok");
  });

  it("NUNCA ressuscita um save expirado (atualização de página/abrir o app de novo não renova prazo vencido)", () => {
    const arm = salvoEm(T0);
    expect(renovarPresenca(arm, T0 + 3 * MIN)).toBe("expirado");
    expect(lerTorneio(arm, T0 + 3 * MIN).tipo).toBe("expirado");
  });

  it("sem save: nada a renovar", () => {
    expect(renovarPresenca(memoria(), T0)).toBe("sem-save");
    expect(renovarPresenca(null, T0)).toBe("sem-save");
  });

  it("gravar com o ÚLTIMO instante visível (não o relógio do momento): resultado de bots com a tela escondida não renova", () => {
    const arm = memoria();
    gravarTorneio(emAndamento(), null, arm, T0); // última vez visível: T0
    // 5 min depois, com a tela escondida, o executor confirma uma mesa e grava — com ativoEm = T0
    gravarTorneio(emAndamento(), null, arm, T0);
    expect(lerTorneio(arm, T0 + 5 * MIN).tipo).toBe("expirado");
  });
});

describe("o aviso e a tela", () => {
  it("o aviso é discreto e diz o motivo", () => {
    expect(AVISO_DE_TORNEIO_EXPIRADO).toMatch(/expirou/);
    expect(AVISO_DE_TORNEIO_EXPIRADO).toMatch(/3 minutos/);
  });

  it("o ModoTorneio mede a ausência pelo relógio MONOTÔNICO na volta à tela e expira a partida em curso", () => {
    const src = readFileSync(new URL("./ModoTorneio.tsx", import.meta.url), "utf8");
    expect(src).toContain("performance.now() - ocultoDesde");
    expect(src).toMatch(/monotonico >= PRAZO_DE_AUSENCIA_MS\) \{ expirar\(\); return; \}/);
    expect(src).toMatch(/if \(r === "expirado"\) \{ expirar\(\); return; \}/);
    // toda gravação usa o último instante VISÍVEL
    expect(src.match(/gravarTorneio\([^)]*\)/g)!.every((c) => c.includes("vistoEm.current"))).toBe(true);
  });

  it("a Home se reavalia sozinha: o botão some e o save vencido sai", () => {
    const app = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");
    expect(app).toMatch(/if \(torneioExpirou\(\)\) \{ apagarTorneio\(\); setAvisoDoTorneio\(AVISO_DE_TORNEIO_EXPIRADO\); \}/);
    expect(app).toContain("setInterval(ver, 10_000)");
  });
});
