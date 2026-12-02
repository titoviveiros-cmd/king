/**
 * SALVAR O MINI-TORNEIO SOLO E AVISAR QUANDO NÃO DÁ (D2 do Android, 30/11/2026).
 *
 *   • "Pausar" só devolve verdadeiro se o torneio ficou gravado e conferido (sem espaço, armazenamento
 *     que não guarda e conta desconhecida = falso: a pessoa fica na mesa);
 *   • o salvamento automático que falha avisa UMA vez, não a cada jogada, e o aviso sai quando volta;
 *   • quem escolheu jogar sem salvar não grava nada nem é avisado de novo;
 *   • o save de OUTRA conta e o save sem dono nunca são tocados.
 */
import { describe, expect, it, vi } from "vitest";
import { CONTA_DESCONHECIDA, armazenamentoDoDono, type Armazenamento } from "../game/donoDosSaves.js";
import { criarTorneio } from "./orquestrador.js";
import { CHAVE_DO_TORNEIO, haTorneioParaContinuar, lerTorneio } from "./persistencia.js";
import { criarSalvador } from "./salvador.js";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const torneio = criarTorneio("mini16", 8, "leao");
const outro = criarTorneio("copa32", 9, "sapo");

/** O localStorage de mentira, com falhas sob demanda. */
function aparelho() {
  const dados = new Map<string, string>();
  const falha = { gravar: false, esquecer: false };
  const local: Armazenamento = {
    getItem: (k) => dados.get(k) ?? null,
    setItem: (k, v) => {
      if (falha.gravar) throw new DOMException("cheio", "QuotaExceededError");
      if (!falha.esquecer) dados.set(k, v); // `esquecer`: aceita e não guarda
    },
    removeItem: (k) => { dados.delete(k); },
  };
  return { dados, falha, local };
}
const avisos = () => ({ falhou: vi.fn(), voltou: vi.fn() });

describe("Pausar só sai se o save foi gravado", () => {
  it("com espaço: grava, confere e libera a saída", () => {
    const { dados, local } = aparelho();
    const s = criarSalvador({ arm: local, semSalvar: false, avisos: avisos() });
    expect(s.pausar(torneio, {})).toBe(true);
    expect(dados.has(CHAVE_DO_TORNEIO)).toBe(true);
    expect(haTorneioParaContinuar(local)).toBe(true);
  });

  it("SEM ESPAÇO para gravar (QuotaExceeded): não sai, e o save anterior fica intacto", () => {
    const { dados, falha, local } = aparelho();
    const s = criarSalvador({ arm: local, semSalvar: false, avisos: avisos() });
    expect(s.gravar(torneio, {})).toBe(true);
    const antes = dados.get(CHAVE_DO_TORNEIO);
    falha.gravar = true;
    expect(s.pausar(outro, {})).toBe(false);
    expect(dados.get(CHAVE_DO_TORNEIO)).toBe(antes);
  });

  it("armazenamento que ACEITA e NÃO GUARDA (setItem não lança): a conferência pega, não sai", () => {
    const { falha, local } = aparelho();
    falha.esquecer = true;
    const s = criarSalvador({ arm: local, semSalvar: false, avisos: avisos() });
    expect(s.pausar(torneio, {})).toBe(false);
  });

  it("conta ainda desconhecida (sem armazenamento): não sai", () => {
    expect(armazenamentoDoDono(CONTA_DESCONHECIDA)).toBeNull();
    const s = criarSalvador({ arm: armazenamentoDoDono(CONTA_DESCONHECIDA), semSalvar: false, avisos: avisos() });
    expect(s.pausar(torneio, {})).toBe(false);
  });

  it("depois de falhar, tentar de novo com o aparelho recuperado funciona", () => {
    const { falha, local } = aparelho();
    const s = criarSalvador({ arm: local, semSalvar: false, avisos: avisos() });
    falha.gravar = true;
    expect(s.pausar(torneio, {})).toBe(false);
    falha.gravar = false;
    expect(s.pausar(torneio, {})).toBe(true);
  });

  it("jogar SEM SALVAR: nunca pausa, mesmo com espaço (não há o que continuar depois)", () => {
    const { dados, local } = aparelho();
    const s = criarSalvador({ arm: local, semSalvar: true, avisos: avisos() });
    expect(s.pausar(torneio, {})).toBe(false);
    expect(dados.has(CHAVE_DO_TORNEIO)).toBe(false);
  });
});

describe("o salvamento automático que falha avisa uma vez", () => {
  it("falha em várias jogadas seguidas: UM aviso; ao voltar, tira o aviso; falhar de novo avisa de novo", () => {
    const { falha, local } = aparelho();
    const a = avisos();
    const s = criarSalvador({ arm: local, semSalvar: false, avisos: a });
    expect(s.gravar(torneio, {})).toBe(true);
    falha.gravar = true;
    for (let i = 0; i < 6; i++) expect(s.gravar(torneio, {})).toBe(false);
    expect([a.falhou.mock.calls.length, a.voltou.mock.calls.length]).toEqual([1, 0]);
    falha.gravar = false;
    expect(s.gravar(torneio, {})).toBe(true);
    expect(s.gravar(torneio, {})).toBe(true);
    expect([a.falhou.mock.calls.length, a.voltou.mock.calls.length]).toEqual([1, 1]);
    falha.gravar = true;
    s.gravar(torneio, {});
    s.gravar(torneio, {});
    expect([a.falhou.mock.calls.length, a.voltou.mock.calls.length]).toEqual([2, 1]);
  });

  it("conta desconhecida desde o começo (sem armazenamento): avisa, uma vez", () => {
    const a = avisos();
    const s = criarSalvador({ arm: null, semSalvar: false, avisos: a });
    for (let i = 0; i < 4; i++) expect(s.gravar(torneio, {})).toBe(false);
    expect(a.falhou).toHaveBeenCalledTimes(1);
  });

  it("quem escolheu jogar sem salvar NÃO é avisado a cada jogada", () => {
    const a = avisos();
    const s = criarSalvador({ arm: null, semSalvar: true, avisos: a });
    for (let i = 0; i < 4; i++) s.gravar(torneio, {});
    expect([a.falhou, a.voltou].map((f) => f.mock.calls.length)).toEqual([0, 0]);
  });
});

describe("os saves de outras contas e o sem dono nunca são tocados", () => {
  it("jogar e pausar na conta A deixa intactos o save da conta B e o save sem dono", () => {
    const { dados } = aparelho();
    // o `localStorage` global é o que `armazenamentoDoDono(dono)` usa
    const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: { getItem: (k: string) => dados.get(k) ?? null, setItem: (k: string, v: string) => { dados.set(k, v); }, removeItem: (k: string) => { dados.delete(k); } },
    });
    try {
      dados.set(CHAVE_DO_TORNEIO, "SEM-DONO");
      dados.set(`${CHAVE_DO_TORNEIO}:${B}`, "DA-CONTA-B");
      const s = criarSalvador({ arm: armazenamentoDoDono(A), semSalvar: false, avisos: avisos() });
      s.gravar(torneio, {});
      expect(s.pausar(torneio, {})).toBe(true);
      expect(dados.get(CHAVE_DO_TORNEIO)).toBe("SEM-DONO");
      expect(dados.get(`${CHAVE_DO_TORNEIO}:${B}`)).toBe("DA-CONTA-B");
      expect(lerTorneio(armazenamentoDoDono(A)).tipo).toBe("ok");
    } finally {
      if (original) Object.defineProperty(globalThis, "localStorage", original);
      else delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });
});
