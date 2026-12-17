// O TEMPO DO TORNEIO ONLINE (decisões do dono, 27/11/2026) — a REGRA, pura, com o relógio CONTROLADO:
//
//   • INTERVALO de até 60 s entre fases, "Estou pronto", início antecipado com TODOS os humanos
//     elegíveis prontos, início automático aos 60 s, bots nunca atrasam, nada abre antes do resultado
//     oficial de TODAS as mesas da fase, e o intervalo não conta como inatividade;
//   • SAÍDA DEFINITIVA: o bot assume de vez, sem volta, sem crédito; os demais seguem;
//   • PRAZO DE VOLTA calculado só com as marcas do servidor (recarregar/reconectar não renova);
//   • reinício do servidor no meio do intervalo NÃO o renova; teto de 4 h encerra limpo;
//   • telemetria mínima sem PII.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { jogarMesaDeBots } from "@king/engine";
import {
  LIMITES_DO_TORNEIO, abandonarDeVez, abandonou, abrirMesa, aplicarPresenca, confirmar, configurarLimites, criarTorneio,
  desserializar, elegiveisDoIntervalo, emIntervalo, expirarSeVencido, faseAtual, fecharIntervaloSeAcabou, humanosAtivos,
  inscrever, marcarAusente, marcarDecisaoAutomatica, marcarPresente, marcarPronto, mesaAtualDe, mesaPorId,
  mesasDaFase, mesasParaAbrir, participanteDe, podeVoltar, prazoDeVolta, prepararPresencaNaRecuperacao,
  registrarResultado, restaurarLimites, restoDoIntervalo, resumoDeDuracao, serializar, tempoInativo,
  type MesaOnline, type TorneioOnline,
} from "./coordenador.js";
import { iniciar } from "../testes/torneioReproduzivel.js";

const T0 = 1_700_000_000_000;
const SEG = 1_000;
const MIN = 60_000;

beforeEach(() => configurarLimites({ intervaloEntreFasesMs: 60_000 }));
afterEach(() => restaurarLimites());

function iniciado(humanos: number, formato: "mini16" | "copa32" = "mini16", semente = 77): TorneioOnline {
  const t = criarTorneio({ id: "00000000-0000-4000-8000-000000000001", codigo: "123456", formato, agora: T0, semente });
  for (let i = 0; i < humanos; i++) {
    expect(inscrever(t, { playerId: `u${i}`, nick: `H${i}`, avatar: "leao" }).ok).toBe(true);
    expect(confirmar(t, `u${i}`, true).ok).toBe(true);
  }
  expect(iniciar(t, "u0", T0).ok).toBe(true);
  return t;
}
const chaveDe = (m: MesaOnline) => `k-${m.id}-${m.tentativas}`;
function abrirFase(t: TorneioOnline, agora: number): MesaOnline[] {
  const abertas: MesaOnline[] = [];
  for (const m of mesasParaAbrir(t)) {
    expect(abrirMesa(t, m.id, `k-${m.id}-${m.tentativas + 1}`, agora)).toBe(true);
    abertas.push(mesaPorId(t, m.id)!);
  }
  return abertas;
}
function terminar(t: TorneioOnline, m: MesaOnline, agora: number) {
  const fatos = jogarMesaDeBots(m.assentos.map((id) => t.participantes[id].nome), m.semente);
  return registrarResultado(t, { mesaId: m.id, chave: chaveDe(m), partidaId: `p-${m.id}`, fatos, agora });
}
/** Joga a fase atual inteira (todas as mesas terminam em `agora`). */
function jogarFase(t: TorneioOnline, agora: number): void {
  for (const m of abrirFase(t, agora)) expect(terminar(t, m, agora).efeito).toBe("registrado");
}
const humanosDaFase = (t: TorneioOnline, f: number) =>
  mesasDaFase(t, f).flatMap((m) => m.assentos).map((id) => t.participantes[id]).filter((p) => p.humano).map((p) => p.playerId!);

/** Uma semente em que os 2 humanos passam da fase 0 (para haver intervalo com 2 elegíveis). */
function comDoisNaFase1(): TorneioOnline {
  for (let s = 1; s < 400; s++) {
    const t = iniciado(2, "mini16", s);
    jogarFase(t, T0 + 10 * MIN);
    if (faseAtual(t) === 1 && humanosDaFase(t, 1).length === 2) return t;
  }
  throw new Error("sem semente com dois humanos na fase 1");
}

describe("INTERVALO ENTRE FASES — até 60 s, 'Estou pronto', bots não atrasam", () => {
  it("a fase seguinte é montada (a chave mostra) mas NENHUMA mesa abre durante o intervalo", () => {
    const t = comDoisNaFase1();
    expect(emIntervalo(t)).toBe(true);
    expect(t.intervalo).toMatchObject({ fase: 1, desde: T0 + 10 * MIN, ate: T0 + 10 * MIN + 60 * SEG, prontos: [] });
    expect(mesasDaFase(t, 1)).toHaveLength(2);
    expect(mesasParaAbrir(t)).toEqual([]);
    expect(abrirMesa(t, mesasDaFase(t, 1)[0].id, "k-x", T0 + 10 * MIN)).toBe(false);
  });

  it("início ANTECIPADO: com todos os humanos elegíveis prontos, o intervalo fecha na hora", () => {
    const t = comDoisNaFase1();
    const [a, b] = elegiveisDoIntervalo(t);
    expect(marcarPronto(t, a)).toBe(true);
    expect(marcarPronto(t, a)).toBe(false); // duplicado não muda nada
    expect(fecharIntervaloSeAcabou(t, T0 + 10 * MIN + 5 * SEG)).toBe(false); // falta um
    expect(marcarPronto(t, b)).toBe(true);
    expect(fecharIntervaloSeAcabou(t, T0 + 10 * MIN + 7 * SEG)).toBe(true);
    expect(emIntervalo(t)).toBe(false);
    expect(mesasParaAbrir(t)).toHaveLength(2);
    expect(t.intervalosMs).toEqual([7 * SEG]);
  });

  it("início AUTOMÁTICO aos 60 s, mesmo sem ninguém pronto; nunca antes", () => {
    const t = comDoisNaFase1();
    expect(fecharIntervaloSeAcabou(t, T0 + 10 * MIN + 59_999)).toBe(false);
    expect(restoDoIntervalo(t, T0 + 10 * MIN + 59_000)).toBe(1_000);
    expect(fecharIntervaloSeAcabou(t, T0 + 10 * MIN + 60 * SEG)).toBe(true);
    expect(mesasParaAbrir(t)).toHaveLength(2);
    expect(t.intervalosMs).toEqual([60 * SEG]);
  });

  it("só humanos ELEGÍVEIS (na fase seguinte, sem abandono) contam; eliminado, bot e estranho não", () => {
    const t = comDoisNaFase1();
    expect(marcarPronto(t, "estranho")).toBe(false);
    // um 3º humano eliminado na fase 0 não é elegível
    const t3 = (() => {
      for (let s = 1; s < 400; s++) {
        const x = iniciado(3, "mini16", s);
        jogarFase(x, T0 + 10 * MIN);
        if (humanosDaFase(x, 1).length === 2) return x;
      }
      throw new Error("sem semente");
    })();
    const fora = ["u0", "u1", "u2"].find((c) => !elegiveisDoIntervalo(t3).includes(c))!;
    expect(marcarPronto(t3, fora)).toBe(false);
    for (const c of elegiveisDoIntervalo(t3)) marcarPronto(t3, c);
    expect(fecharIntervaloSeAcabou(t3, T0 + 10 * MIN + SEG)).toBe(true); // o eliminado não segura ninguém
  });

  it("SEM humano elegível (só bots seguem), não há intervalo nenhum: os bots não esperam", () => {
    for (let s = 1; s < 400; s++) {
      const t = iniciado(2, "mini16", s);
      jogarFase(t, T0 + 10 * MIN);
      if (humanosDaFase(t, 1).length === 0) {
        expect(emIntervalo(t)).toBe(false);
        expect(mesasParaAbrir(t)).toHaveLength(2);
        return;
      }
    }
    throw new Error("sem semente em que os dois humanos caem na fase 0");
  });

  it("mesas em fases diferentes: a fase seguinte NÃO existe enquanto alguma mesa não tem resultado oficial", () => {
    const t = iniciado(2, "mini16", 5);
    const abertas = abrirFase(t, T0);
    for (const m of abertas.slice(0, -1)) terminar(t, m, T0 + 5 * MIN);
    expect(mesasDaFase(t, 1)).toHaveLength(0);
    expect(emIntervalo(t)).toBe(false);
    terminar(t, abertas[abertas.length - 1], T0 + 20 * MIN);
    expect(mesasDaFase(t, 1)).toHaveLength(2);
    expect(t.intervalo?.desde).toBe(T0 + 20 * MIN); // conta do ÚLTIMO resultado oficial
  });

  it("o intervalo NÃO conta como inatividade (a inatividade fica pausada entre as mesas)", () => {
    const t = comDoisNaFase1();
    const [a] = elegiveisDoIntervalo(t);
    // 50 s parado no intervalo: nada corre
    expect(tempoInativo(t, a, T0 + 10 * MIN + 50 * SEG)).toBe(0);
    expect(prazoDeVolta(t, a, T0 + 10 * MIN + 50 * SEG, true)).toBeNull();
    expect(aplicarPresenca(t, new Set(elegiveisDoIntervalo(t)), T0 + 10 * MIN + 59 * SEG).abandonaram).toEqual([]);
  });

  it("ausência DURANTE o intervalo continua contando (quem fecha o app não ganha prazo extra)", () => {
    const t = comDoisNaFase1();
    const [a, b] = elegiveisDoIntervalo(t);
    marcarAusente(t, a, T0 + 10 * MIN);
    expect(prazoDeVolta(t, a, T0 + 10 * MIN + 30 * SEG, false)).toEqual({ restaMs: 4 * MIN + 30 * SEG, motivo: "ausencia" });
    // o ausente não segura o intervalo além dos 60 s
    marcarPronto(t, b);
    expect(fecharIntervaloSeAcabou(t, T0 + 10 * MIN + 40 * SEG)).toBe(false);
    expect(fecharIntervaloSeAcabou(t, T0 + 11 * MIN)).toBe(true);
  });

  it("REINÍCIO do servidor no meio do intervalo: gravado, relido e NÃO renovado (o `ate` é absoluto)", () => {
    const t = comDoisNaFase1();
    marcarPronto(t, elegiveisDoIntervalo(t)[0]);
    const relido = desserializar(serializar(t))!;
    expect(relido).not.toBeNull();
    expect(relido.intervalo).toEqual(t.intervalo);
    prepararPresencaNaRecuperacao(relido, T0 + 10 * MIN + 30 * SEG);
    expect(restoDoIntervalo(relido, T0 + 10 * MIN + 30 * SEG)).toBe(30 * SEG);
    // o servidor ficou fora além do fim: fecha no boot
    expect(fecharIntervaloSeAcabou(relido, T0 + 15 * MIN)).toBe(true);
    expect(mesasParaAbrir(relido)).toHaveLength(2);
  });

  it("arquivo adulterado com intervalo incoerente é recusado inteiro", () => {
    const t = comDoisNaFase1();
    const o = JSON.parse(serializar(t));
    expect(desserializar(JSON.stringify({ ...o, intervalo: { ...o.intervalo, fase: 0 } }))).toBeNull();
    expect(desserializar(JSON.stringify({ ...o, intervalo: { ...o.intervalo, prontos: ["intruso"] } }))).toBeNull();
    expect(desserializar(JSON.stringify({ ...o, intervalo: { ...o.intervalo, ate: o.intervalo.desde - 1 } }))).toBeNull();
    expect(desserializar(JSON.stringify({ ...o, intervalosMs: [-1] }))).toBeNull();
    // arquivo anterior (sem os campos novos) continua legível
    const { intervalo: _i, ...semIntervalo } = o;
    expect(desserializar(JSON.stringify({ ...semIntervalo, mesas: o.mesas.filter((m: MesaOnline) => m.fase === 0) }))).not.toBeNull();
  });

  it("TETO DE 4 H no meio do intervalo: interrompido limpo, sem intervalo pendurado, sem campeão", () => {
    const t = comDoisNaFase1();
    expect(expirarSeVencido(t, T0 + LIMITES_DO_TORNEIO.andamentoExpiraMs + 1)).toBe(true);
    expect(t.status).toBe("interrompido");
    expect(t.intervalo).toBeNull();
    expect(t.campeao).toBeNull();
    expect(mesasParaAbrir(t)).toEqual([]);
  });

  it("16 E 32: o intervalo existe entre CADA par de fases com humano, e o campeão é único", () => {
    for (const formato of ["mini16", "copa32"] as const) {
      for (let s = 1; s < 400; s++) {
        const t = iniciado(2, formato, s);
        let agora = T0;
        let intervalos = 0;
        for (let g = 0; g < 10 && t.status === "andamento"; g++) {
          if (emIntervalo(t)) {
            intervalos++;
            agora += 60 * SEG;
            expect(fecharIntervaloSeAcabou(t, agora)).toBe(true);
          }
          agora += 10 * MIN;
          jogarFase(t, agora);
        }
        expect(t.status).toBe("encerrado");
        expect(t.campeao).not.toBeNull();
        if (intervalos === (formato === "mini16" ? 2 : 3)) {
          expect(t.intervalosMs).toHaveLength(intervalos);
          break;
        }
        if (s === 399) throw new Error(`sem semente com um humano até a final (${formato})`);
      }
    }
  });
});

describe("SAÍDA DEFINITIVA — o bot assume de vez, sem volta, os demais seguem", () => {
  it("abandona na hora: a volta fecha, a conta fica livre para outro torneio, ninguém mais é tocado", () => {
    const t = iniciado(3);
    expect(abandonarDeVez(t, "u1", T0 + MIN)).toBe("saiu");
    expect(abandonou(t, "u1")).toBe(true);
    expect(podeVoltar(t, "u1", T0 + MIN)).toBe(false);
    expect(humanosAtivos(t)).toEqual(["u0", "u2"]);
    expect(podeVoltar(t, "u0", T0 + MIN)).toBe(true);
    expect(abandonarDeVez(t, "u1", T0 + 2 * MIN)).toBe("ja-saiu");
    expect(t.saidasVoluntarias).toEqual({ u1: T0 + MIN });
  });

  it("não sai quem não está no torneio, quem já foi eliminado, nem do lobby (lá é o 'Sair' comum)", () => {
    const t = iniciado(2);
    expect(abandonarDeVez(t, "estranho", T0)).toBe("fora");
    const l = criarTorneio({ id: "00000000-0000-4000-8000-000000000002", codigo: "654321", formato: "mini16", agora: T0, semente: 1 });
    inscrever(l, { playerId: "x", nick: "X" });
    expect(abandonarDeVez(l, "x", T0)).toBe("fora");
  });

  it("durante o intervalo: quem sai deixa de ser esperado — o intervalo fecha se os que ficaram estão prontos", () => {
    const t = comDoisNaFase1();
    const [a, b] = elegiveisDoIntervalo(t);
    marcarPronto(t, a);
    expect(abandonarDeVez(t, b, T0 + 10 * MIN + 3 * SEG)).toBe("saiu");
    expect(elegiveisDoIntervalo(t)).toEqual([a]);
    expect(fecharIntervaloSeAcabou(t, T0 + 10 * MIN + 3 * SEG)).toBe(true);
  });

  it("todos saem de vez → sem humano ativo → encerrado sem campeão (sem XP) após o prazo", () => {
    const t = iniciado(2);
    abandonarDeVez(t, "u0", T0 + MIN);
    abandonarDeVez(t, "u1", T0 + MIN);
    expect(aplicarPresenca(t, new Set(), T0 + MIN + LIMITES_DO_TORNEIO.torneioSemHumanosMs).encerrado).toBe(true);
    expect(t.status).toBe("interrompido");
    expect(t.campeao).toBeNull();
  });
});

describe("PRAZO DE VOLTA — dito pelo servidor, não renovável", () => {
  it("ausente: conta da saída; recarregar/reconectar NÃO renova (a marca é a mesma)", () => {
    const t = iniciado(2);
    marcarAusente(t, "u0", T0 + MIN);
    expect(prazoDeVolta(t, "u0", T0 + 2 * MIN, false)).toEqual({ restaMs: 4 * MIN, motivo: "ausencia" });
    marcarAusente(t, "u0", T0 + 3 * MIN); // nova queda não empurra o início
    expect(prazoDeVolta(t, "u0", T0 + 3 * MIN, false)).toEqual({ restaMs: 3 * MIN, motivo: "ausencia" });
    expect(prazoDeVolta(t, "u0", T0 + 7 * MIN, false)).toEqual({ restaMs: 0, motivo: "ausencia" });
    expect(podeVoltar(t, "u0", T0 + 6 * MIN)).toBe(false);
  });

  it("voltou a tempo, mas com o servidor jogando por ele: o prazo passa a ser o da INATIVIDADE, que um gesto zera", () => {
    const t = iniciado(2);
    for (const m of mesasParaAbrir(t)) abrirMesa(t, m.id, `k-${m.id}`, T0);
    marcarAusente(t, "u0", T0);
    marcarDecisaoAutomatica(t, "u0", T0 + 30 * SEG);
    marcarPresente(t, "u0", T0 + 2 * MIN); // reconectou aos 2 min
    expect(prazoDeVolta(t, "u0", T0 + 2 * MIN, true)).toEqual({ restaMs: 3 * MIN + 30 * SEG, motivo: "inatividade" });
  });

  it("presente e jogando, ou esperando a próxima mesa: NENHUM prazo (sem contador enganoso)", () => {
    const t = iniciado(2);
    expect(prazoDeVolta(t, "u0", T0, true)).toBeNull();
    abandonarDeVez(t, "u1", T0);
    expect(prazoDeVolta(t, "u1", T0, false)).toBeNull(); // já saiu: não há volta para contar
  });
});

describe("TELEMETRIA MÍNIMA — durações e contagens, sem PII", () => {
  it("resume fases, mesas com humano, espera entre mesas, intervalos e saídas — nada de conta, nome ou código", () => {
    let t!: TorneioOnline;
    for (let s = 1; s < 400; s++) {
      t = iniciado(2, "mini16", s);
      for (const m of abrirFase(t, T0)) terminar(t, m, T0 + 10 * MIN); // as mesas levam 10 min
      if (humanosDaFase(t, 1).length === 2) break;
    }
    marcarPronto(t, elegiveisDoIntervalo(t)[0]);
    fecharIntervaloSeAcabou(t, T0 + 10 * MIN + 60 * SEG);
    abandonarDeVez(t, elegiveisDoIntervalo(t)[0] ?? "u0", T0 + 11 * MIN);
    const r = resumoDeDuracao(t);
    expect(r).toMatchObject({ formato: "mini16", humanos: 2, intervalosMs: [60 * SEG], saidasVoluntarias: 1, abandonosPorPrazo: 0 });
    expect(r.fasesMs[0]).toBe(10 * MIN);
    expect(r.mesasComHumanoMs.every((ms) => ms === 10 * MIN)).toBe(true);
    expect(r.esperaMediaEntreMesasMs).toBe(0); // todas terminaram juntas: ninguém esperou outra mesa
    const texto = JSON.stringify(r);
    for (const proibido of ["u0", "u1", "H0", "H1", "123456", t.id, "k-", "p-"]) expect(texto).not.toContain(proibido);
    expect(Object.keys(r).sort()).toEqual(["abandonosPorPrazo", "esperaMediaEntreMesasMs", "fasesJogadas", "fasesMs", "formato",
      "humanos", "intervalosMs", "mesasComHumanoMs", "saidasVoluntarias", "status", "totalMs"]);
  });
});

it("participanteDe/mesaAtualDe seguem coerentes depois da saída (o assento continua no torneio, com o bot)", () => {
  const t = iniciado(2);
  for (const m of mesasParaAbrir(t)) abrirMesa(t, m.id, `k-${m.id}`, T0);
  abandonarDeVez(t, "u0", T0);
  const p = participanteDe(t, "u0")!;
  expect(mesaAtualDe(t, p.id)).toBeDefined();
});
