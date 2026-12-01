/**
 * ELIMINADO NÃO CONTINUA (decisão do dono, 27/11/2026) — torneio individual contra bots.
 *
 * O defeito: `haTorneioParaContinuar` só olhava o campeão. Com o humano eliminado e a chave ainda
 * aberta, o "Continuar mini-torneio" ficava na Home para sempre. Agora, eliminado em QUALQUER fase =
 * o torneio acabou para ele: sem botão, sem mesa, a referência de retomada sai e a Home mostra UMA vez
 * o resultado (fase e posição, lidos do torneio). Quem ainda está classificado continua normalmente.
 *
 * As sementes abaixo levam o humano (jogando como o Bot Normal, mão 10 de QA) a cair na fase indicada. Achadas por busca (BUSCAR_ELIMINACAO=1) e conferidas aqui.
 */
import { describe, it, expect } from "vitest";
import { writeFileSync } from "node:fs";
import { PartidaDoTorneio } from "./partidaDoTorneio.js";
import { jogarMesaDeBots } from "./simulacao.js";
import {
  avancarFase, campeao, criarTorneio, faseDaEliminacao, nomesDaMesa, registrarResultado, situacao, type Torneio,
} from "./orquestrador.js";
import { gravarTorneio, haTorneioParaContinuar, lerTorneio, CHAVE_DO_TORNEIO, type Armazenamento } from "./persistencia.js";
import { encerrarTorneioEliminado, prepararRetomada, avisoDeEliminacao } from "./retomada.js";
import type { FormatoId } from "./formatos.js";

/** A conclusão pelos bots da regra anterior a 01/12/2026: monta os estados e os saves que ela deixou. */
const concluirNaSaida = (t: Torneio, p: PartidaDoTorneio): Torneio => registrarResultado(t, p.mesaId, p.concluirComBots());
function memoria(): Armazenamento {
  const d = new Map<string, string>();
  return { getItem: (k) => d.get(k) ?? null, setItem: (k, v) => { d.set(k, v); }, removeItem: (k) => { d.delete(k); } };
}
const novo = (formato: FormatoId, semente: number) => criarTorneio(formato, semente, "leao", { qa: true, maoInicial: 10 });

/** Bots simulados e fases montadas até a vez do humano (ou o fim, para ele). */
function ateAVezDoHumano(t0: Torneio): Torneio {
  let t = t0;
  for (;;) {
    const s = situacao(t);
    if (s.tipo === "simular") for (const m of s.mesas) t = registrarResultado(t, m.id, jogarMesaDeBots(nomesDaMesa(t, m), m.semente));
    else if (s.tipo === "avancar" && faseDaEliminacao(t) === null) t = avancarFase(t);
    else return t;
  }
}
/** Joga (no Bot Normal) até o humano cair ou o torneio acabar. */
function ateCairOuAcabar(t0: Torneio): Torneio {
  let t = ateAVezDoHumano(t0);
  for (let i = 0; i < 6; i++) {
    const s = situacao(t);
    if (s.tipo !== "jogar") return t;
    t = ateAVezDoHumano(concluirNaSaida(t, new PartidaDoTorneio(t, s.mesa)));
    if (faseDaEliminacao(t) !== null) return t;
  }
  return t;
}

const ELIMINACAO: Array<[string, FormatoId, number, number]> = [
  ["Mesas iniciais (16)", "mini16", 1, 0],
  ["semifinal (16)", "mini16", 3, 1],
  ["quartas (32)", "copa32", 3, 1],
  ["semifinal (32)", "copa32", 21, 2],
];

describe.runIf(process.env.BUSCAR_ELIMINACAO)("BUSCA (manual) das sementes de eliminação por fase", () => {
  it("grava a primeira semente de cada caso em SAIDA_BUSCA", () => {
    const linhas: string[] = [];
    for (const [formato, fase] of [["mini16", 0], ["mini16", 1], ["copa32", 1], ["copa32", 2]] as const) {
      for (let s = 1; s < 400; s++) if (faseDaEliminacao(ateCairOuAcabar(novo(formato, s))) === fase) { linhas.push(`${formato} fase ${fase}: ${s}`); break; }
    }
    writeFileSync(process.env.SAIDA_BUSCA ?? "busca-eliminacao.txt", linhas.join(" | "));
  }, 600_000);
});

describe("eliminado não continua — em qualquer fase", () => {
  for (const [rotulo, formato, semente, fase] of ELIMINACAO) {
    it(`eliminado em ${rotulo}: sem "Continuar", referência invalidada, resultado mostrado uma vez`, () => {
      const t = ateCairOuAcabar(novo(formato, semente));
      expect(faseDaEliminacao(t), "a semente não elimina mais nessa fase — rode a busca").toBe(fase);
      expect(campeao(t)).toBeNull(); // a chave ainda está aberta: era exatamente o caso do defeito
      const arm = memoria();
      // mesmo com o resultado "a ver" (saída voluntária), eliminado não ganha botão
      gravarTorneio(t, { aVer: t.mesas.filter((m) => m.resultado && m.assentos.includes(0)).pop()!.id, porBots: true }, arm);
      expect(haTorneioParaContinuar(arm)).toBe(false);
      const aviso = encerrarTorneioEliminado(arm);
      expect(aviso).toMatch(/você foi eliminado em .+ \(\dº na sua mesa\)/);
      expect(arm.getItem(CHAVE_DO_TORNEIO)).toBeNull();
      expect(encerrarTorneioEliminado(arm)).toBeNull(); // não reaparece
      expect(haTorneioParaContinuar(arm)).toBe(false);
    });
  }

  it("save ANTIGO (0.1.1, esquema 1) com o humano eliminado: não é oferecido nem retomado", () => {
    const t = ateCairOuAcabar(novo("mini16", 1));
    const v1 = { v: 1, formato: "mini16", semente: 1, avatar: "leao", qa: true, maoInicial: 10, resultados: {} as Record<string, unknown>, emPartida: null };
    for (const m of t.mesas) if (m.resultado) v1.resultados[m.id] = m.resultado.fatos;
    const arm = memoria();
    arm.setItem(CHAVE_DO_TORNEIO, JSON.stringify(v1));
    expect(lerTorneio(arm).tipo).toBe("ok");
    expect(haTorneioParaContinuar(arm)).toBe(false);
    // uma referência antiga aberta direto: o resultado, a escolha de um novo — nunca uma mesa
    const inicio = prepararRetomada(lerTorneio(arm));
    expect(inicio).toMatchObject({ torneio: null, tela: { t: "escolha" }, efeito: "apagar" });
    expect(inicio.aviso).toBe(avisoDeEliminacao(t));
  });

  it("classificado CONTINUA: depois de passar de fase, o botão e a retomada seguem", () => {
    const t0 = ateAVezDoHumano(novo("mini16", 71)); // a semente da vitória do e2e
    const s = situacao(t0);
    if (s.tipo !== "jogar") throw new Error("esperava a vez do humano");
    const t = ateAVezDoHumano(concluirNaSaida(t0, new PartidaDoTorneio(t0, s.mesa)));
    expect(faseDaEliminacao(t)).toBeNull();
    const arm = memoria();
    gravarTorneio(t, {}, arm);
    expect(haTorneioParaContinuar(arm)).toBe(true);
    expect(encerrarTorneioEliminado(arm)).toBeNull();
    expect(lerTorneio(arm).tipo).toBe("ok"); // nada apagado
  });

  it("torneio concluído e visto: não é retomado; um NOVO torneio depois da eliminação funciona", () => {
    const arm = memoria();
    const fim = ateCairOuAcabar(novo("mini16", 71));
    expect(campeao(fim)).not.toBeNull();
    gravarTorneio(fim, {}, arm);
    expect(haTorneioParaContinuar(arm)).toBe(false);
    gravarTorneio(ateCairOuAcabar(novo("mini16", 1)), {}, arm);
    expect(encerrarTorneioEliminado(arm)).not.toBeNull();
    gravarTorneio(novo("copa32", 5), {}, arm);
    expect(haTorneioParaContinuar(arm)).toBe(true);
  });
});
