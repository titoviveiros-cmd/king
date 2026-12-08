// As PONTES do XP local: partida individual REAL do motor (10 mãos) e mesa REAL do mini-torneio (orquestrador).
import { describe, expect, it } from "vitest";
import { CONFIG_XP_ATIVA, calcularXp } from "@king/engine";
import { avancarFase, criarTorneio, ID_DO_HUMANO, registrarResultado, situacao } from "../torneio/orquestrador.js";
import { jogarMesaDeBots } from "../torneio/simulacao.js";
import { nomesDaMesa } from "../torneio/orquestrador.js";
import type { Armazenamento } from "./donoDosSaves.js";
import { PartidaIndividual } from "./partidaIndividual.js";
import { lerResumoLocal } from "./xpLocal.js";
import {
  entradaDaMesaDoTorneio, entradaDaPartidaIndividual, idLocalDaMesa, maosConcluidasAoFim, registrarFimIndividual, registrarMesaDoTorneio,
} from "./xpLocalDasPartidas.js";

const mem = (): Armazenamento => { const d = new Map<string, string>(); return { getItem: (k) => d.get(k) ?? null, setItem: (k, v) => { d.set(k, v); }, removeItem: (k) => { d.delete(k); } }; };

/** Joga a partida individual até o fim com os bots (também no assento do humano). */
function jogarAteOFim(p: PartidaIndividual): void {
  let guarda = 0;
  while (!p.finished()) {
    if (++guarda > 5000) throw new Error("não terminou");
    const ph = p.phase();
    if (ph === "handEnd") { p.advanceHand(); continue; }
    if (ph === "trump") { if (p.humanChoosesTrump()) p.chooseTrumpHuman("hearts"); else p.stepBotTrump(); continue; }
    if (p.isHumanTurn()) { p.playHuman(p.legalCards()[0]); continue; }
    p.stepBotPlay();
  }
}

describe("partida individual → XP local", () => {
  it("10 mãos: credita pelo motor com a posição e os pontos do humano; de novo (recarga) não credita", () => {
    const p = new PartidaIndividual({ semente: 12345, maoInicial: 1, recordes: true });
    expect(registrarFimIndividual(p, mem()).tipo).toBe("nao-elegivel"); // ainda não acabou
    jogarAteOFim(p);
    const e = entradaDaPartidaIndividual(p)!;
    expect(e.modalidade).toBe("tradicional_individual");
    expect(e.maosConcluidas).toBe(10);
    expect(e.posicao).toBe(p.rankings().find((r) => r.seat === p.humanSeat)!.position);
    expect(e.pontos).toBe(p.cumulative()[p.humanSeat]);
    const m = mem();
    const a = registrarFimIndividual(p, m);
    expect(a.tipo).toBe("creditado");
    const esperado = calcularXp({ modalidade: "tradicional_individual", maosConcluidas: 10, posicao: e.posicao as 1, pontos: e.pontos, fase: "inicial" }, CONFIG_XP_ATIVA).total;
    expect(lerResumoLocal(m)!.progresso.xpTotal).toBe(esperado);
    expect(registrarFimIndividual(p, m).tipo).toBe("ja-creditado");
    expect(lerResumoLocal(m)!.partidas).toBe(1);
  });

  it("partida que começou na mão 9 (QA) tem 2 mãos e NÃO rende; a partida em andamento também não", () => {
    const qa = new PartidaIndividual({ semente: 7, maoInicial: 9, recordes: false });
    jogarAteOFim(qa);
    expect(maosConcluidasAoFim(9)).toBe(2);
    expect(registrarFimIndividual(qa, mem()).tipo).toBe("nao-elegivel");
    const andamento = new PartidaIndividual({ semente: 8, maoInicial: 1, recordes: true });
    expect(entradaDaPartidaIndividual(andamento)).toBeNull();
    expect(registrarFimIndividual(andamento, mem()).tipo).toBe("nao-elegivel");
  });

  it("o id é o do save da partida: refazê-la pelo registro (retomada) dá o MESMO id e não credita de novo", () => {
    const p = new PartidaIndividual({ semente: 99, maoInicial: 1, recordes: true });
    jogarAteOFim(p);
    const m = mem();
    registrarFimIndividual(p, m);
    const refeita = PartidaIndividual.refazer(p.config, p.acoes(), p.conferencia())!;
    expect(refeita.idDaPartida).toBe(p.idDaPartida);
    expect(registrarFimIndividual(refeita, m).tipo).toBe("ja-creditado");
  });
});

describe("mesa do mini-torneio → XP local", () => {
  for (const formato of ["mini16", "copa32"] as const) {
    it(`${formato}: cada mesa concluída do humano credita com a FASE real; a eliminação não tira o ganho`, () => {
      let t = criarTorneio(formato, 4242, "leao");
      const m = mem();
      const fasesVistas: string[] = [];
      for (let guarda = 0; guarda < 100; guarda++) {
        const s = situacao(t);
        if (s.tipo === "encerrado") break;
        if (s.tipo === "simular") { for (const x of s.mesas) t = registrarResultado(t, x.id, jogarMesaDeBots(nomesDaMesa(t, x), x.semente)); continue; }
        if (s.tipo === "jogar") {
          t = registrarResultado(t, s.mesa.id, jogarMesaDeBots(nomesDaMesa(t, s.mesa), s.mesa.semente));
          const out = registrarMesaDoTorneio(t, s.mesa.id, m)!;
          expect(out.registro.tipo).toBe("creditado");
          expect(registrarMesaDoTorneio(t, s.mesa.id, m)!.registro.tipo).toBe("ja-creditado"); // retomar na classificação não repete
          const e = entradaDaMesaDoTorneio(t, s.mesa.id)!;
          expect(e.id).toBe(idLocalDaMesa(t, s.mesa.id));
          fasesVistas.push(e.fase);
          continue;
        }
        // avançar / eliminado vendo o resto: nada mais do humano
        t = avancarFase(t);
      }
      const esperadas = formato === "copa32" ? ["inicial", "quartas", "semifinal", "final"] : ["inicial", "semifinal", "final"];
      expect(fasesVistas).toEqual(esperadas.slice(0, fasesVistas.length));
      expect(fasesVistas.length).toBeGreaterThanOrEqual(1);
      expect(lerResumoLocal(m)!.partidas).toBe(fasesVistas.length);
    });
  }

  it("mesa de bots, mesa sem resultado e QA com poucas mãos não rendem", () => {
    const t = criarTorneio("mini16", 5, "leao");
    expect(entradaDaMesaDoTorneio(t, t.mesas[0].id)).toBeNull();                     // sem resultado ainda
    const qa = criarTorneio("mini16", 5, "leao", { qa: true, maoInicial: 10 });
    expect(maosConcluidasAoFim(qa.maoInicial)).toBe(1); // a mesa do humano tem UMA mão: abaixo das 10, não rende
    const mesaDoHumano = t.mesas.find((x) => x.assentos.includes(ID_DO_HUMANO))!;
    const t2 = registrarResultado(t, mesaDoHumano.id, jogarMesaDeBots(nomesDaMesa(t, mesaDoHumano), mesaDoHumano.semente));
    const bots = t2.mesas.find((x) => !x.assentos.includes(ID_DO_HUMANO))!;
    expect(entradaDaMesaDoTorneio(t2, bots.id)).toBeNull();
    expect(registrarMesaDoTorneio(t2, bots.id, mem())).toBeNull();
  });
});
