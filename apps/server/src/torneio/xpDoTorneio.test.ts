// OS FATOS DE XP E O CRÉDITO DE UM TORNEIO, lidos de torneios de verdade jogados pelo coordenador e pelo
// motor (o mesmo caminho de coordenador.test.ts). A participação por assento entra como a sala a
// reportaria (`registrarResultado({ participacao })`) e sobrevive ao arquivo do torneio.
import { describe, expect, it } from "vitest";
import { jogarMesaDeBots } from "@king/engine";
import {
  abandonarDeVez, abandonou, abrirMesa, aplicarPresenca, confirmar, criarTorneio, eliminado, LIMITES_DO_TORNEIO, participanteDe, desserializar, inscrever, interromper, mesaPorId, mesasParaAbrir,
  registrarResultado, serializar, totalDeFases, type TorneioOnline,
} from "./coordenador.js";
import { iniciar } from "../testes/torneioReproduzivel.js";
import { abandonouDisputando, creditoDoTorneio, fatosDeXpDoTorneio, humanosEfetivos } from "./xpDoTorneio.js";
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
  t.xpLigado = true; // como a sala marca ao iniciar com a política ligada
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
    // ninguém participou = 0 humanos efetivos = nenhuma modalidade
    expect(xpDoTorneio(fatosDeXpDoTorneio(t, conta(0))!)).toMatchObject({ liquido: 0, motivoZero: "sem_modalidade" });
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

// ═════════════ ABANDONO, HUMANOS EFETIVOS E ELIMINADOS (29/11/2026) ═════════════

/**
 * Joga fase a fase, chamando `antes(fase)` antes de cada uma. Quem abandonou é jogado pelo bot (a sala
 * reporta `false`). O relógio anda 1 h por fase, para a ordem dos fatos ser a de um torneio de verdade.
 */
function comRoteiro(humanos: number, semente: number, roteiro: {
  formato?: "mini16" | "copa32"; quem?: Quem; antes?: (t: TorneioOnline, fase: number, agora: number) => void;
}): TorneioOnline {
  const t = comHumanos(roteiro.formato ?? "mini16", humanos, semente);
  expect(iniciar(t, conta(0), AGORA + 1).ok).toBe(true);
  for (let fase = 0; t.status === "andamento" && fase < 6; fase++) {
    const agora = AGORA + (fase + 1) * 3_600_000;
    roteiro.antes?.(t, fase, agora);
    if (t.status !== "andamento") break;
    for (const m of mesasParaAbrir(t)) {
      abrirMesa(t, m.id, `chave-${m.id}`);
      const mm = mesaPorId(t, m.id)!;
      const fatos = jogarMesaDeBots(mm.assentos.map((id) => t.participantes[id].nome), mm.semente);
      const participacao = mm.assentos.map((id) => {
        const p = t.participantes[id];
        return p.humano && !abandonou(t, p.playerId!) && (roteiro.quem ?? todos)(p.playerId!, mm.fase);
      });
      registrarResultado(t, { mesaId: m.id, chave: mm.chave!, partidaId: `p-${m.id}`, fatos, agora: agora + 60_000, participacao });
    }
  }
  return t;
}
/** Uma semente em que a conta 1 passa da 1ª fase (`passa`) ou cai nela. Determinística: a busca é sempre a mesma. */
function sementeEmQue(passa: boolean): number {
  for (let s = 1; s < 400; s++) {
    const t = comRoteiro(2, s, {});
    // a conta 0 sempre passa da 1ª fase: é ela quem segue no torneio quando a conta 1 cai ou sai
    if (fatosDeXpDoTorneio(t, conta(0))!.mesas.length > 1 && (fatosDeXpDoTorneio(t, conta(1))!.mesas.length > 1) === passa) return s;
  }
  throw new Error("nenhuma semente serve");
}
const PASSA = sementeEmQue(true);
const CAI = sementeEmQue(false);
const xpDe = (t: TorneioOnline, c: string) => xpDoTorneio(fatosDeXpDoTorneio(t, c)!);

describe("abandono definitivo, humanos efetivos e eliminados", () => {
  it("segunda conta que entra e não joga (ausente, inativa ou assistida) NÃO aumenta a categoria; fica nos fatos com zero", () => {
    const t = comRoteiro(2, CAI, { quem: (c) => c === conta(0) });
    expect(humanosEfetivos(t)).toBe(1);
    expect(fatosDeXpDoTorneio(t, conta(0))!.modalidade).toBe("torneio16_1h");
    expect(xpDe(t, conta(1)).liquido).toBe(0);
    const c = creditoDoTorneio(t)!;
    expect(c.humanos).toBe(2);
    expect(c.contas.map((k) => k.playerId).sort()).toEqual([conta(0), conta(1)]);
  });

  it("segunda conta que abandona por escolha ANTES de terminar a 1ª mesa: zero, e a categoria continua a de 1 humano", () => {
    const t = comRoteiro(2, PASSA, { antes: (x, fase, agora) => { if (fase === 0) expect(abandonarDeVez(x, conta(1), agora)).toBe("saiu"); } });
    expect(humanosEfetivos(t)).toBe(1);
    expect(xpDe(t, conta(1))).toMatchObject({ liquido: 0, motivoZero: "abandonou" });
    expect(fatosDeXpDoTorneio(t, conta(0))!.modalidade).toBe("torneio16_1h");
    expect(xpDe(t, conta(0)).liquido).toBeGreaterThan(0);
    expect(creditoDoTorneio(t)!.contas.find((k) => k.playerId === conta(1))!.abandonou).toBe(true);
  });

  it("jogou a 1ª mesa de verdade e abandonou no INTERVALO: zero para quem saiu; os outros seguem com 2 humanos e o mesmo XP", () => {
    const controle = comRoteiro(2, PASSA, {});
    const t = comRoteiro(2, PASSA, { antes: (x, fase, agora) => { if (fase === 1) expect(abandonarDeVez(x, conta(1), agora)).toBe("saiu"); } });
    expect(xpDe(controle, conta(1)).liquido).toBeGreaterThan(0);
    expect(xpDe(t, conta(1))).toMatchObject({ liquido: 0, motivoZero: "abandonou" });
    expect(humanosEfetivos(t)).toBe(2);
    expect(xpDe(t, conta(0))).toEqual(xpDe(controle, conta(0)));
  });

  it("abandono no meio da mesa, DEPOIS de 60% das jogadas (participação `true`): continua zero", () => {
    // pior caso: mesmo que a sala reportasse participação, o abandono declarado manda
    const t = comRoteiro(2, PASSA, { antes: (x, fase, agora) => { if (fase === 1) abandonarDeVez(x, conta(1), agora); } });
    for (const m of t.mesas) {
      const i = m.assentos.indexOf(participanteDe(t, conta(1))!.id);
      if (i >= 0 && m.resultado?.participacao) m.resultado.participacao[i] = true;
    }
    expect(fatosDeXpDoTorneio(t, conta(1))!.mesas.every((m) => m.participou)).toBe(true);
    expect(xpDe(t, conta(1))).toMatchObject({ liquido: 0, motivoZero: "abandonou" });
  });

  it("abandono por AUSÊNCIA além do prazo, ainda disputando: zero; quem ficou não muda", () => {
    const controle = comRoteiro(2, PASSA, {});
    const t = comRoteiro(2, PASSA, { antes: (x, fase, agora) => {
      if (fase !== 1) return;
      aplicarPresenca(x, new Set([conta(0)]), agora - LIMITES_DO_TORNEIO.ausenciaMaxMs - 1);
      expect(aplicarPresenca(x, new Set([conta(0)]), agora).abandonaram).toEqual([conta(1)]);
    } });
    expect(xpDe(t, conta(1))).toMatchObject({ liquido: 0, motivoZero: "abandonou" });
    expect(xpDe(t, conta(0))).toEqual(xpDe(controle, conta(0)));
  });

  it("abandono NA FINAL (o finalista sai antes do fim): zero", () => {
    let achou = false;
    for (let s = 1; s < 800 && !achou; s++) {
      const t = comRoteiro(2, s, { antes: (x, fase, agora) => {
        if (fase === 2 && x.mesas.some((m) => m.fase === 2 && m.assentos.includes(participanteDe(x, conta(1))!.id))) {
          achou = abandonarDeVez(x, conta(1), agora) === "saiu";
        }
      } });
      if (!achou) continue;
      expect(t.status).toBe("encerrado");
      expect(fatosDeXpDoTorneio(t, conta(1))!.mesas).toHaveLength(3);
      expect(xpDe(t, conta(1))).toMatchObject({ liquido: 0, motivoZero: "abandonou" });
    }
    expect(achou).toBe(true);
  });

  it("ELIMINADO que foi embora: a ronda o registra em `abandonos`, mas isso NÃO é abandono — o XP dele fica", () => {
    const controle = comRoteiro(2, CAI, {});
    const t = comRoteiro(2, CAI, { antes: (x, fase, agora) => {
      if (fase !== 1) return;
      expect(eliminado(x, participanteDe(x, conta(1))!.id)).toBe(true);
      aplicarPresenca(x, new Set([conta(0)]), agora - LIMITES_DO_TORNEIO.ausenciaMaxMs - 1);
      expect(aplicarPresenca(x, new Set([conta(0)]), agora).abandonaram).toEqual([conta(1)]);
    } });
    expect(t.abandonos?.[conta(1)]).toBeDefined(); // a armadilha existe de verdade
    expect(abandonouDisputando(t, participanteDe(t, conta(1))!)).toBe(false);
    expect(xpDe(t, conta(1)).liquido).toBe(140);
    expect(xpDe(t, conta(1))).toEqual(xpDe(controle, conta(1)));
    expect(humanosEfetivos(t)).toBe(2);
    expect(abandonarDeVez(t, conta(1), AGORA)).toBe("fora"); // e o eliminado nem pode "abandonar de vez"
  });

  it("horário ilegível ou abandono anterior à queda: na dúvida, abandonou (zero)", () => {
    const t = comRoteiro(2, CAI, {});
    const eu = participanteDe(t, conta(1))!;
    const queda = t.mesas.find((m) => m.assentos.includes(eu.id))!.resultado!;
    t.abandonos = { [conta(1)]: queda.registradoEm - 1 };
    expect(abandonouDisputando(t, eu)).toBe(true);
    t.abandonos = { [conta(1)]: queda.registradoEm };
    expect(abandonouDisputando(t, eu)).toBe(false);
    queda.registradoEm = undefined as unknown as number;
    expect(abandonouDisputando(t, eu)).toBe(true);
  });

  it("três contas, uma ausente: 2 efetivos (categoria de 2+); as três vão nos fatos", () => {
    const t = comRoteiro(3, CAI, { quem: (c) => c !== conta(2) });
    expect(humanosEfetivos(t)).toBe(2);
    expect(creditoDoTorneio(t)!.contas).toHaveLength(3);
    expect(fatosDeXpDoTorneio(t, conta(0))!.modalidade).toBe("torneio16_2h");
  });

  it("ninguém jogou de verdade: 0 efetivos, nenhuma modalidade, zero para todos (bots nunca contam)", () => {
    const t = comRoteiro(2, CAI, { quem: () => false });
    expect(humanosEfetivos(t)).toBe(0);
    expect(xpDe(t, conta(0))).toMatchObject({ liquido: 0, motivoZero: "sem_modalidade" });
  });

  it("LIMITE CONHECIDO: se TODOS os que ainda disputavam somem, o torneio é interrompido — e o eliminado também fica sem XP", () => {
    const t = comRoteiro(2, CAI, { antes: (x, fase, agora) => {
      if (fase !== 1) return;
      expect([0, 1].map((i) => eliminado(x, participanteDe(x, conta(i))!.id))).toEqual([false, true]);
      aplicarPresenca(x, new Set(), agora - LIMITES_DO_TORNEIO.torneioSemHumanosMs - 1);
      expect(aplicarPresenca(x, new Set(), agora).encerrado).toBe(true);
    } });
    expect(t.status).toBe("interrompido");
    expect(creditoDoTorneio(t)).toBeNull();
  });

  it("sobrevive ao reinício: depois de serializar, o crédito (com abandono e eliminados) é idêntico", () => {
    const t = comRoteiro(3, PASSA, { antes: (x, fase, agora) => { if (fase === 1) abandonarDeVez(x, conta(1), agora); } });
    const volta = desserializar(serializar(t))!;
    expect(creditoDoTorneio(volta)).toEqual(creditoDoTorneio(t));
  });

  it("INATIVIDADE que venceu antes de a ronda declarar (mesa ou final acabou primeiro): abandonou; um gesto a zera", () => {
    const t = comRoteiro(2, CAI, {});
    const eu = participanteDe(t, conta(1))!;
    t.inatividadeAcumulada = { [conta(1)]: LIMITES_DO_TORNEIO.inatividadeMaxMs - 1 };
    expect(abandonouDisputando(t, eu)).toBe(false);
    t.inatividadeAcumulada = { [conta(1)]: LIMITES_DO_TORNEIO.inatividadeMaxMs };
    expect(xpDe(t, conta(1))).toMatchObject({ liquido: 0, motivoZero: "abandonou" });
    t.abandonos = { [conta(1)]: AGORA * 2 }; // declarado DEPOIS da eliminação: não vira "saída legítima"
    expect(abandonouDisputando(t, eu)).toBe(true);
  });

  it("torneio que começou com a política DESLIGADA nunca rende, mesmo completo; marca estranha no arquivo some", () => {
    const t = comRoteiro(2, CAI, {});
    expect(creditoDoTorneio(t)).not.toBeNull();
    delete t.xpLigado;
    expect(creditoDoTorneio(t)).toBeNull();
    const bruto = JSON.parse(serializar(t)) as Record<string, unknown>;
    for (const ruim of [false, 1, "true", null]) {
      const volta = desserializar(JSON.stringify({ ...bruto, xpLigado: ruim }))!;
      expect(volta).not.toBeNull();
      expect("xpLigado" in volta).toBe(false);
      expect(creditoDoTorneio(volta)).toBeNull();
    }
    expect(creditoDoTorneio(desserializar(JSON.stringify({ ...bruto, xpLigado: true }))!)).not.toBeNull();
  });

  it("participação faltando em UMA mesa com humano (passou por servidor anterior): nenhum crédito, nunca um zero definitivo", () => {
    const t = comRoteiro(2, PASSA, {});
    const comHumano = t.mesas.filter((m) => m.assentos.some((id) => t.participantes[id].humano));
    expect(comHumano.length).toBeGreaterThan(1);
    for (const m of comHumano) {
      const guardada = m.resultado!.participacao;
      delete m.resultado!.participacao;
      expect(creditoDoTorneio(t)).toBeNull();
      m.resultado!.participacao = guardada;
    }
    expect(creditoDoTorneio(t)).not.toBeNull();
    // mesas só de bots não têm participação de verdade: a falta dela não atrapalha
    for (const m of t.mesas.filter((x) => !comHumano.includes(x))) delete m.resultado!.participacao;
    expect(creditoDoTorneio(t)).not.toBeNull();
  });

  it("humano do elenco sem nenhuma mesa registrada: incoerente, nenhum crédito", () => {
    const t = comRoteiro(2, CAI, {});
    const eu = participanteDe(t, conta(1))!;
    t.mesas.find((m) => m.assentos.includes(eu.id))!.resultado = null;
    expect(creditoDoTorneio(t)).toBeNull();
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
