// OS FATOS DE XP DE UM TORNEIO, lidos de um torneio de verdade jogado pelo coordenador e pelo motor
// (o mesmo caminho de coordenador.test.ts). Nada aqui liga a política: só prova que os fatos que ela
// receberia são os que o servidor decidiu — e que, sem participação informada, o padrão é zero.
import { describe, expect, it } from "vitest";
import { jogarMesaDeBots } from "@king/engine";
import {
  abrirMesa, confirmar, criarTorneio, iniciar, inscrever, interromper, mesaPorId, mesasParaAbrir, registrarResultado,
  totalDeFases, type TorneioOnline,
} from "./coordenador.js";
import { fatosDeXpDoTorneio } from "./xpDoTorneio.js";
import { xpDoTorneio } from "../progresso/politicaDeXp.js";

const AGORA = 1_700_000_000_000;

function jogarFase(t: TorneioOnline): void {
  for (const m of mesasParaAbrir(t)) {
    abrirMesa(t, m.id, `chave-${m.id}`);
    const mm = mesaPorId(t, m.id)!;
    const fatos = jogarMesaDeBots(mm.assentos.map((id) => t.participantes[id].nome), mm.semente);
    registrarResultado(t, { mesaId: m.id, chave: mm.chave!, partidaId: `p-${m.id}`, fatos, agora: AGORA + 2 });
  }
}

function comHumanos(formato: "mini16" | "copa32", humanos: number, semente: number): TorneioOnline {
  const t = criarTorneio({ id: "00000000-0000-4000-8000-0000000000aa", codigo: "654321", formato, agora: AGORA, semente });
  for (let i = 0; i < humanos; i++) {
    inscrever(t, { playerId: `u${i}`, nick: `Humano ${i}`, avatar: "leao" });
    confirmar(t, `u${i}`, true);
  }
  expect(iniciar(t, "u0", AGORA + 1).ok).toBe(true);
  return t;
}

function jogado(formato: "mini16" | "copa32", humanos: number, semente = 777): TorneioOnline {
  const t = comHumanos(formato, humanos, semente);
  for (let guarda = 0; t.status === "andamento" && guarda < 10; guarda++) jogarFase(t);
  expect(t.status).toBe("encerrado");
  return t;
}

const sempre = () => true;

describe("fatosDeXpDoTorneio", () => {
  for (const [formato, fases] of [["mini16", 3], ["copa32", 4]] as const) {
    it(`${formato}: cada humano recebe só as SUAS mesas, em ordem de fase, com a posição oficial`, () => {
      const t = jogado(formato, 2);
      expect(totalDeFases(t)).toBe(fases);
      for (const p of t.participantes.filter((x) => x.humano)) {
        const f = fatosDeXpDoTorneio(t, p.playerId!, sempre)!;
        const minhas = t.mesas.filter((m) => m.assentos.includes(p.id)).sort((a, b) => a.fase - b.fase);
        expect(f.mesas.map((x) => [x.fase, x.posicao])).toEqual(minhas.map((m) => [m.fase, m.resultado!.classificacao.ordem.indexOf(p.id) + 1]));
        expect(f.modalidade).toBe(formato === "copa32" ? "torneio32_2h" : "torneio16_2h");
        expect(f.totalDeFases).toBe(fases);
      }
    });
  }

  it("uma colocação 1 só: entre 32 participantes, só o campeão oficial tem faixa 1 (e 2, 3, 4 uma vez cada)", () => {
    const t = jogado("copa32", 32, 4242); // 32 humanos: todos têm fatos (3+ humanos não pagam, mas as faixas existem)
    const faixas = t.participantes.map((p) => {
      const f = fatosDeXpDoTorneio(t, p.playerId!, sempre)!;
      const u = f.mesas[f.mesas.length - 1];
      return u.fase === f.totalDeFases - 1 ? u.posicao : null;
    });
    expect(faixas.indexOf(1)).toBe(t.campeao);
    expect([1, 2, 3, 4].map((k) => faixas.filter((x) => x === k).length)).toEqual([1, 1, 1, 1]);
  });

  it("3+ humanos: sem modalidade aprovada → zero", () => {
    const t = jogado("copa32", 3, 4242);
    const f = fatosDeXpDoTorneio(t, "u0", sempre)!;
    expect(f.modalidade).toBeNull();
    expect(xpDoTorneio(f)).toMatchObject({ liquido: 0, motivoZero: "sem_modalidade" });
  });

  it("com 2 humanos e participação, paga pela faixa final da conta", () => {
    const t = jogado("mini16", 2);
    const x = xpDoTorneio(fatosDeXpDoTorneio(t, "u0", sempre)!);
    expect(x.motivoZero).toBeNull();
    expect(x.liquido).toBeGreaterThan(0);
  });

  it("sem participação informada, o padrão é SEGURO: não participou → zero XP", () => {
    const t = jogado("mini16", 2);
    const f = fatosDeXpDoTorneio(t, "u0")!;
    expect(f.mesas.every((x) => !x.participou)).toBe(true);
    expect(xpDoTorneio(f)).toMatchObject({ liquido: 0, motivoZero: "sem_participacao" });
  });

  it("interrompido no meio (depois da 1ª fase): zero XP", () => {
    const t = comHumanos("mini16", 2, 9);
    jogarFase(t);
    interromper(t, "teste", AGORA + 3);
    expect(t.status).toBe("interrompido");
    const f = fatosDeXpDoTorneio(t, "u0", sempre)!;
    expect(f.mesas.length).toBeGreaterThan(0);
    expect(xpDoTorneio(f)).toMatchObject({ liquido: 0, motivoZero: "nao_encerrado" });
  });

  it("encerrado incoerente (1º da final ≠ campeão) não paga", () => {
    const t = jogado("mini16", 2);
    t.campeao = (t.campeao! + 1) % 16;
    expect(xpDoTorneio(fatosDeXpDoTorneio(t, "u0", sempre)!).motivoZero).toBe("nao_encerrado");
  });

  it("quem não é participante humano não tem fatos", () => {
    expect(fatosDeXpDoTorneio(jogado("mini16", 2), "intruso", sempre)).toBeNull();
  });

  it("idempotente: ler duas vezes dá os mesmos fatos e o mesmo XP (o crédito é por torneio + conta)", () => {
    const t = jogado("copa32", 2);
    expect(xpDoTorneio(fatosDeXpDoTorneio(t, "u1", sempre)!)).toEqual(xpDoTorneio(fatosDeXpDoTorneio(t, "u1", sempre)!));
  });
});
