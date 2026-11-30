// OS FATOS DE XP E O CRÉDITO DE UM TORNEIO, lidos de torneios de verdade jogados pelo coordenador e pelo
// motor (o mesmo caminho de coordenador.test.ts). A participação por assento entra como a sala a
// reportaria (`registrarResultado({ participacao })`) e sobrevive ao arquivo do torneio.
import { describe, expect, it } from "vitest";
import { jogarMesaDeBots } from "@king/engine";
import {
  abrirMesa, confirmar, criarTorneio, desserializar, iniciar, inscrever, interromper, mesaPorId, mesasParaAbrir,
  registrarResultado, serializar, totalDeFases, type TorneioOnline,
} from "./coordenador.js";
import { creditoDoTorneio, fatosDeXpDoTorneio } from "./xpDoTorneio.js";
import { creditoValido } from "../progresso/creditoDoTorneio.js";
import { xpDoTorneio } from "../progresso/politicaDeXp.js";

const AGORA = 1_700_000_000_000;
const conta = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
/** Como a sala reportaria: humano participou (ou não, conforme `quem`), bot = false. */
type Quem = (playerId: string, fase: number) => boolean;
const todos: Quem = () => true;

function jogarFase(t: TorneioOnline, quem: Quem): void {
  for (const m of mesasParaAbrir(t)) {
    abrirMesa(t, m.id, `chave-${m.id}`);
    const mm = mesaPorId(t, m.id)!;
    const fatos = jogarMesaDeBots(mm.assentos.map((id) => t.participantes[id].nome), mm.semente);
    const participacao = mm.assentos.map((id) => {
      const p = t.participantes[id];
      return p.humano && quem(p.playerId!, mm.fase);
    });
    registrarResultado(t, { mesaId: m.id, chave: mm.chave!, partidaId: `p-${m.id}`, fatos, agora: AGORA + 2, participacao });
  }
}

function comHumanos(formato: "mini16" | "copa32", humanos: number, semente: number): TorneioOnline {
  const t = criarTorneio({ id: "00000000-0000-4000-8000-0000000000aa", codigo: "654321", formato, agora: AGORA, semente });
  for (let i = 0; i < humanos; i++) {
    inscrever(t, { playerId: conta(i), nick: `Humano ${i}`, avatar: "leao" });
    confirmar(t, conta(i), true);
  }
  return t;
}

function jogado(formato: "mini16" | "copa32", humanos: number, semente = 777, quem: Quem = todos): TorneioOnline {
  const t = comHumanos(formato, humanos, semente);
  // 1 humano precisa da D2 ligada para INICIAR (o coordenador lê a variável na hora)
  const antes = process.env.KING_TORNEIO_UM_HUMANO;
  process.env.KING_TORNEIO_UM_HUMANO = "1";
  try { expect(iniciar(t, conta(0), AGORA + 1).ok).toBe(true); } finally {
    if (antes === undefined) delete process.env.KING_TORNEIO_UM_HUMANO; else process.env.KING_TORNEIO_UM_HUMANO = antes;
  }
  for (let guarda = 0; t.status === "andamento" && guarda < 10; guarda++) jogarFase(t, quem);
  expect(t.status).toBe("encerrado");
  return t;
}

describe("fatos de XP do torneio", () => {
  for (const [formato, fases] of [["mini16", 3], ["copa32", 4]] as const) {
    for (const humanos of [1, 2, 3]) {
      it(`${formato} com ${humanos} humano(s): mesas, posição oficial, participação da sala e a modalidade certa`, () => {
        const t = jogado(formato, humanos);
        expect(totalDeFases(t)).toBe(fases);
        for (const p of t.participantes.filter((x) => x.humano)) {
          const f = fatosDeXpDoTorneio(t, p.playerId!)!;
          const minhas = t.mesas.filter((m) => m.assentos.includes(p.id)).sort((a, b) => a.fase - b.fase);
          expect(f.mesas.map((x) => [x.fase, x.posicao, x.participou])).toEqual(
            minhas.map((m) => [m.fase, m.resultado!.classificacao.ordem.indexOf(p.id) + 1, true]));
          const esperada = humanos >= 2 ? (formato === "copa32" ? "torneio32_2h" : "torneio16_2h") : (formato === "copa32" ? "torneio32_1h" : "torneio16_1h");
          expect(f.modalidade).toBe(esperada);
          expect(xpDoTorneio(f).liquido).toBeGreaterThan(0);
        }
      });
    }
  }

  it("um 1º lugar só: entre 32 humanos, só o campeão oficial termina em 1º na final (e 2º, 3º, 4º uma vez cada)", () => {
    const t = jogado("copa32", 32, 4242);
    const finais = t.participantes.map((p) => {
      const f = fatosDeXpDoTorneio(t, p.playerId!)!;
      const u = f.mesas[f.mesas.length - 1];
      return u.fase === f.totalDeFases - 1 ? u.posicao : null;
    });
    expect(finais.indexOf(1)).toBe(t.campeao);
    expect([1, 2, 3, 4].map((k) => finais.filter((x) => x === k).length)).toEqual([1, 1, 1, 1]);
  });

  it("sem participação informada (mesa sem o campo, arquivo antigo): não participou → zero", () => {
    const t = jogado("mini16", 2);
    for (const m of t.mesas) if (m.resultado) delete m.resultado.participacao;
    expect(xpDoTorneio(fatosDeXpDoTorneio(t, conta(0))!)).toMatchObject({ liquido: 0, motivoZero: "sem_participacao" });
  });

  it("abandono (D4): quem foi assistido na última mesa não ganha", () => {
    const t = jogado("copa32", 2, 777, (playerId, fase) => !(playerId === conta(0) && fase >= 1));
    const f = fatosDeXpDoTorneio(t, conta(0))!;
    expect(f.mesas[f.mesas.length - 1].participou).toBe(false);
    expect(xpDoTorneio(f).liquido).toBe(0);
  });

  it("interrompido no meio: zero, e nenhum crédito é montado", () => {
    const t = comHumanos("mini16", 2, 9);
    expect(iniciar(t, conta(0), AGORA + 1).ok).toBe(true);
    jogarFase(t, todos);
    interromper(t, "teste", AGORA + 3);
    expect(xpDoTorneio(fatosDeXpDoTorneio(t, conta(0))!)).toMatchObject({ liquido: 0, motivoZero: "nao_encerrado" });
    expect(creditoDoTorneio(t)).toBeNull();
  });

  it("encerrado incoerente (1º da final ≠ campeão): zero e sem crédito", () => {
    const t = jogado("mini16", 2);
    t.campeao = (t.campeao! + 1) % 16;
    expect(xpDoTorneio(fatosDeXpDoTorneio(t, conta(0))!).motivoZero).toBe("nao_encerrado");
    expect(creditoDoTorneio(t)).toBeNull();
  });

  it("quem não é participante humano não tem fatos", () => {
    expect(fatosDeXpDoTorneio(jogado("mini16", 2), "00000000-0000-4000-8000-999999999999")).toBeNull();
  });
});

describe("o arquivo do torneio guarda a participação", () => {
  it("sobrevive a serializar → desserializar (reinício do servidor)", () => {
    const t = jogado("mini16", 2);
    const volta = desserializar(serializar(t))!;
    expect(volta).not.toBeNull();
    expect(volta.mesas.map((m) => m.resultado?.participacao)).toEqual(t.mesas.map((m) => m.resultado?.participacao));
    expect(creditoDoTorneio(volta)).toEqual(creditoDoTorneio(t));
  });

  it("participação malformada no arquivo NÃO condena o torneio: some e vira 'não participou'", () => {
    const t = jogado("mini16", 2);
    const bruto = JSON.parse(serializar(t)) as { mesas: { resultado: { participacao?: unknown } | null }[] };
    bruto.mesas[0].resultado!.participacao = ["sim", 1, null, true];
    const volta = desserializar(JSON.stringify(bruto))!;
    expect(volta).not.toBeNull();
    expect(volta.mesas[0].resultado!.participacao).toBeUndefined();
  });
});

describe("o crédito do torneio", () => {
  it("um por torneio, com uma entrada por conta humana, válido e idempotente (montar duas vezes = igual)", () => {
    const t = jogado("copa32", 3);
    const c = creditoDoTorneio(t)!;
    expect(creditoValido(c)).toBe(true);
    expect(c).toMatchObject({ versao: 1, torneioId: t.id, formato: "copa32", humanos: 3 });
    expect(c.contas.map((k) => k.playerId).sort()).toEqual([conta(0), conta(1), conta(2)]);
    expect(creditoDoTorneio(t)).toEqual(c);
  });

  it("só fatos — nenhum número de XP vai no crédito (o banco calcula)", () => {
    const c = creditoDoTorneio(jogado("mini16", 2))!;
    expect(JSON.stringify(c)).not.toMatch(/xp|bonus|liquido|bruto/i);
  });
});
