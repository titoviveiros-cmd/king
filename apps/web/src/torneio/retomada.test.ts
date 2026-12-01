/**
 * RETOMADA DO TORNEIO SOLO (decisão do dono, 27/11/2026, opção B) — interrupção involuntária volta ao
 * ponto exato pelo registro de jogadas. Os saves da saída ANTIGA (os bots concluíam, até 01/12/2026)
 * continuam lidos: resultado uma vez, próxima mesa esperando, eliminação respeitada, final preservada.
 *
 * O "retrato" é o `MatchState` INTEIRO do motor (as quatro mãos, a vaza, as vazas fechadas, trunfo,
 * vez, placar, histórico): refazer a partida tem de dar o mesmo JSON, byte a byte.
 */
import { describe, it, expect } from "vitest";
import { PartidaDoTorneio, MAXIMO_DE_ACOES } from "./partidaDoTorneio.js";
import { jogarMesaDeBots } from "./simulacao.js";
import {
  avancarFase, campeao, criarTorneio, faseDaEliminacao, mesaPorId, nomesDaMesa, registrarResultado, situacao,
  ID_DO_HUMANO, type MesaDoTorneio, type Torneio,
} from "./orquestrador.js";
import { gravarTorneio, haTorneioParaContinuar, lerTorneio, type Armazenamento } from "./persistencia.js";
import {
  AVISO_DE_PARTIDA_SEM_REGISTRO, AVISO_DE_SAIDA_CONCLUIDA, prepararRetomada,
} from "./retomada.js";
import { sugestaoDoBotNormal } from "./pilotoDeTeste.js";
import { SEMENTES_DO_E2E, AVATAR_DO_E2E, MAO_DO_E2E } from "../../tests/fixtures/torneioDeterministico.js";

/** A conclusão pelos bots da regra anterior a 01/12/2026: monta os estados e os saves que ela deixou. */
const concluirNaSaida = (t: Torneio, p: PartidaDoTorneio): Torneio => registrarResultado(t, p.mesaId, p.concluirComBots());
function memoria(): Armazenamento {
  const d = new Map<string, string>();
  return { getItem: (k) => d.get(k) ?? null, setItem: (k, v) => { d.set(k, v); }, removeItem: (k) => { d.delete(k); } };
}
const retrato = (p: PartidaDoTorneio) => JSON.stringify((p as unknown as { m: unknown }).m);

/** Bots simulados e fases montadas até a vez do humano. */
function ateAVezDoHumano(t0: Torneio): Torneio {
  let t = t0;
  for (;;) {
    const s = situacao(t);
    if (s.tipo === "simular") for (const m of s.mesas) t = registrarResultado(t, m.id, jogarMesaDeBots(nomesDaMesa(t, m), m.semente));
    else if (s.tipo === "avancar" && faseDaEliminacao(t) === null) t = avancarFase(t);
    else return t;
  }
}
const minhaMesa = (t: Torneio): MesaDoTorneio => {
  const s = situacao(t);
  if (s.tipo !== "jogar") throw new Error("não é a vez do humano");
  return s.mesa;
};

/**
 * Joga `n` passos como o app: bots no passo deles; o humano joga a ÚLTIMA carta legal (não a do Bot
 * Normal — assim o estado é um que os bots sozinhos não produziriam) e o trunfo sugerido; vira a mão.
 */
function jogarPassos(p: PartidaDoTorneio, n: number): void {
  for (let i = 0; i < n && !p.finished(); i++) {
    const ph = p.phase();
    if (ph === "handEnd") p.advanceHand();
    else if (p.needsBotTrump()) p.stepBotTrump();
    else if (p.needsBotPlay()) p.stepBotPlay();
    else if (p.humanChoosesTrump()) { const s = sugestaoDoBotNormal(p)!; if (s.tipo === "trunfo") p.chooseTrumpHuman(s.trunfo); }
    else { const l = p.legalCards(); p.playHuman(l[l.length - 1]); }
  }
}

describe("o registro de jogadas refaz a partida IGUAL (todas as cartas, vaza, vez, placar)", () => {
  for (const [rotulo, maoInicial, passos] of [
    ["várias vazas na mão 1", 1, 30], ["virando de mão (mão 1 → 3)", 1, 150], ["mão positiva com trunfo (mão 7)", 7, 40],
    ["mão 10 (QA), quase no fim", 10, 45],
  ] as const) {
    it(rotulo, () => {
      const t = ateAVezDoHumano(criarTorneio("mini16", 404, "leao", { qa: maoInicial !== 1, maoInicial }));
      const mesa = minhaMesa(t);
      const p = new PartidaDoTorneio(t, mesa);
      let avisos = 0;
      p.aoMudar = () => { avisos++; };
      jogarPassos(p, passos);
      expect(avisos).toBe(p.acoes().length); // toda mutação foi anotada e avisada (= gravada)
      const q = PartidaDoTorneio.refazer(t, mesa, p.acoes(), p.conferencia());
      expect(q).not.toBeNull();
      expect(retrato(q!)).toBe(retrato(p));
      expect(q!.acoes()).toEqual(p.acoes()); // nenhuma jogada a mais: os bots não decidiram de novo
      expect(q!.phase()).toBe(p.phase());
    });
  }

  it("refazer é recusado (null) com ação ilegal, fora da vez, desconhecida, conferência divergente ou registro gigante", () => {
    const t = ateAVezDoHumano(criarTorneio("mini16", 404, "leao"));
    const mesa = minhaMesa(t);
    const p = new PartidaDoTorneio(t, mesa);
    jogarPassos(p, 12);
    const a = p.acoes();
    const outro = (x: string) => x.replace(/^c(\d)/, (_m, s) => `c${(Number(s) + 1) % 4}`);
    expect(PartidaDoTorneio.refazer(t, mesa, [...a.slice(0, 3), outro(a[3]), ...a.slice(4)])).toBeNull(); // fora da vez
    expect(PartidaDoTorneio.refazer(t, mesa, [...a, "c0:A-hearts", "c0:A-hearts"])).toBeNull(); // repetida/ilegal
    expect(PartidaDoTorneio.refazer(t, mesa, ["x9:qualquer"])).toBeNull();
    expect(PartidaDoTorneio.refazer(t, mesa, ["m"])).toBeNull(); // virar a mão no meio dela
    expect(PartidaDoTorneio.refazer(t, mesa, a, "conferência de outra partida")).toBeNull();
    expect(PartidaDoTorneio.refazer(t, mesa, Array(MAXIMO_DE_ACOES + 1).fill("m"))).toBeNull();
    expect(PartidaDoTorneio.refazer(t, mesa, "não é lista")).toBeNull();
    expect(PartidaDoTorneio.refazer(t, mesa, a, p.conferencia())).not.toBeNull();
  });
});

describe("os bots CONCLUEM a partida (motor oficial, sem recomeçar, sem inventar)", () => {
  it("do início, com o humano no Bot Normal = exatamente a mesma mesa toda de bots", () => {
    const t = criarTorneio("mini16", 77, AVATAR_DO_E2E);
    const mesa = t.mesas.find((m) => m.assentos[0] === ID_DO_HUMANO)!;
    expect(new PartidaDoTorneio(t, mesa).concluirComBots()).toEqual(jogarMesaDeBots(nomesDaMesa(t, mesa), mesa.semente));
  });

  it("do meio: as jogadas já feitas FICAM (o registro só cresce), os fatos fecham com as regras e a chave aceita uma vez", () => {
    const t = ateAVezDoHumano(criarTorneio("copa32", 9, "leao"));
    const mesa = minhaMesa(t);
    const p = new PartidaDoTorneio(t, mesa);
    jogarPassos(p, 70);
    const antes = p.acoes();
    const fatos = p.concluirComBots();
    expect(p.finished()).toBe(true);
    expect(p.acoes().slice(0, antes.length)).toEqual(antes);
    const t2 = registrarResultado(t, mesa.id, fatos); // lança se os fatos não fecham
    expect(registrarResultado(t2, mesa.id, fatos)).toBe(t2); // idempotente: não duplica
    // determinístico: refazer e concluir de novo dá o mesmo
    expect(PartidaDoTorneio.refazer(t, mesa, antes)!.concluirComBots()).toEqual(fatos);
  });
});

describe("INTERRUPÇÃO INVOLUNTÁRIA (recarga, app encerrado, navegador fechado): volta EXATAMENTE onde parou", () => {
  it("partida com registro: refeita pelo motor, estado idêntico, direto na Mesa; nenhum resultado; abrir de novo dá o mesmo", () => {
    const t = ateAVezDoHumano(criarTorneio("mini16", 404, "leao"));
    const mesa = minhaMesa(t);
    const p = new PartidaDoTorneio(t, mesa);
    jogarPassos(p, 40);
    const arm = memoria();
    gravarTorneio(t, { emPartida: mesa.id, partida: { mesa: mesa.id, acoes: p.acoes(), conferencia: p.conferencia() } }, arm);

    const inicio = prepararRetomada(lerTorneio(arm));
    expect(inicio.tela).toEqual({ t: "partida", mesaId: mesa.id });
    expect(inicio.aviso).toBeNull();
    expect(retrato(inicio.partida!)).toBe(retrato(p)); // cartas, vaza, vez, placar: tudo igual
    expect(inicio.partida!.acoes()).toEqual(p.acoes()); // nada jogado de novo
    expect(mesaPorId(inicio.torneio!, mesa.id)!.resultado).toBeNull(); // nenhum resultado inventado
    expect(inicio.estado).toEqual({ emPartida: mesa.id, partida: { mesa: mesa.id, acoes: p.acoes(), conferencia: p.conferencia() } });
    gravarTorneio(inicio.torneio!, inicio.estado, arm);
    const de2 = prepararRetomada(lerTorneio(arm));
    expect(retrato(de2.partida!)).toBe(retrato(p));
    // e a partida segue jogável dali, exatamente como seguiria sem a interrupção
    jogarPassos(de2.partida!, 5);
    jogarPassos(p, 5);
    expect(retrato(de2.partida!)).toBe(retrato(p));
  });

  it("partida terminada no instante do fechamento (antes de registrar): volta refeita no fim, e o resultado entra UMA vez", () => {
    const t = ateAVezDoHumano(criarTorneio("mini16", 404, "leao", { qa: true, maoInicial: 10 }));
    const mesa = minhaMesa(t);
    const p = new PartidaDoTorneio(t, mesa);
    jogarPassos(p, 400);
    expect(p.finished()).toBe(true);
    const arm = memoria();
    gravarTorneio(t, { emPartida: mesa.id, partida: { mesa: mesa.id, acoes: p.acoes(), conferencia: p.conferencia() } }, arm);
    const inicio = prepararRetomada(lerTorneio(arm));
    expect(inicio.partida!.finished()).toBe(true);
    const t2 = registrarResultado(inicio.torneio!, mesa.id, inicio.partida!.fatos()!);
    expect(registrarResultado(t2, mesa.id, inicio.partida!.fatos()!)).toBe(t2);
    expect(mesaPorId(t2, mesa.id)!.resultado!.fatos).toEqual(p.fatos());
  });

  it("partida começada sem nenhuma jogada ainda: volta à Mesa, no início, sem aviso", () => {
    const t = ateAVezDoHumano(criarTorneio("mini16", 404, "leao"));
    const mesa = minhaMesa(t);
    const p = new PartidaDoTorneio(t, mesa);
    const arm = memoria();
    gravarTorneio(t, { emPartida: mesa.id, partida: { mesa: mesa.id, acoes: [], conferencia: p.conferencia() } }, arm);
    const inicio = prepararRetomada(lerTorneio(arm));
    expect(inicio.tela).toEqual({ t: "partida", mesaId: mesa.id });
    expect(inicio.aviso).toBeNull();
    expect(retrato(inicio.partida!)).toBe(retrato(p));
  });

  it("save ANTIGO (0.1.1, sem registro) ou registro adulterado: o confronto da mesma mesa, com aviso; nada concluído", () => {
    const t = ateAVezDoHumano(criarTorneio("mini16", 404, "leao"));
    const mesa = minhaMesa(t);
    const v1 = { v: 1, formato: "mini16", semente: 404, avatar: "leao", qa: false, maoInicial: 1, resultados: {} as Record<string, unknown>, emPartida: mesa.id };
    for (const m of t.mesas) if (m.resultado) v1.resultados[m.id] = m.resultado.fatos;
    for (const salvo of [v1, { ...v1, v: 3, partida: { mesa: mesa.id, acoes: ["c3:A-spades"], conferencia: "x" }, aVer: null, porBots: false }]) {
      const arm = memoria();
      arm.setItem("king:torneio", JSON.stringify(salvo));
      expect(haTorneioParaContinuar(arm)).toBe(true);
      const inicio = prepararRetomada(lerTorneio(arm));
      expect(inicio.tela).toEqual({ t: "momento" });
      expect(inicio.aviso).toBe(AVISO_DE_PARTIDA_SEM_REGISTRO);
      expect(inicio.partida).toBeNull();
      expect(mesaPorId(inicio.torneio!, mesa.id)!.resultado).toBeNull();
      expect(situacao(inicio.torneio!)).toMatchObject({ tipo: "jogar", mesa: { id: mesa.id } });
    }
  });
});

describe("SAVES DA SAÍDA ANTIGA (os bots concluíam): o resultado entra uma vez", () => {
  it("a partir de onde parou; resultado visto primeiro na volta, com o aviso; a próxima mesa NÃO começa", () => {
    const t = ateAVezDoHumano(criarTorneio("mini16", 404, "leao"));
    const mesa = minhaMesa(t);
    const p = new PartidaDoTorneio(t, mesa);
    jogarPassos(p, 40);
    const esperado = PartidaDoTorneio.refazer(t, mesa, p.acoes())!.concluirComBots();
    const t2 = concluirNaSaida(t, p);
    expect(mesaPorId(t2, mesa.id)!.resultado!.fatos).toEqual(esperado);
    expect(concluirNaSaida(t2, p)).toBe(t2); // de novo: nada duplica
    // (nesta semente os bots, jogando por ele, o eliminam: eliminado não volta — o resultado e um novo)
    expect(faseDaEliminacao(t2)).toBe(0);
    const arm = memoria();
    gravarTorneio(t2, { aVer: mesa.id, porBots: true }, arm);
    expect(prepararRetomada(lerTorneio(arm))).toMatchObject({ torneio: null, tela: { t: "escolha" }, efeito: "apagar" });
  });

  it("classificado: resultado visto primeiro na volta, com o aviso; a próxima mesa NÃO começa", () => {
    const t = ateAVezDoHumano(criarTorneio("mini16", SEMENTES_DO_E2E.mini16.vitoria, AVATAR_DO_E2E, { qa: true, maoInicial: MAO_DO_E2E }));
    const mesa = minhaMesa(t);
    const t2 = concluirNaSaida(t, new PartidaDoTorneio(t, mesa));
    expect(faseDaEliminacao(t2)).toBeNull();
    const arm = memoria();
    gravarTorneio(t2, { aVer: mesa.id, porBots: true }, arm);
    const inicio = prepararRetomada(lerTorneio(arm));
    expect(inicio.tela).toEqual({ t: "classificacao", mesaId: mesa.id });
    expect(inicio.aviso).toBe(AVISO_DE_SAIDA_CONCLUIDA);
    expect(inicio.partida).toBeNull();
    expect(inicio.estado.emPartida).toBeUndefined();
    for (const m of t2.mesas) expect(mesaPorId(inicio.torneio!, m.id)!.resultado).toEqual(m.resultado);
  });

  it("eliminação respeitada: sem classificação artificial", () => {
    const t = ateAVezDoHumano(criarTorneio("mini16", SEMENTES_DO_E2E.mini16.eliminacao, AVATAR_DO_E2E, { qa: true, maoInicial: MAO_DO_E2E }));
    const t2 = concluirNaSaida(t, new PartidaDoTorneio(t, minhaMesa(t)));
    expect(faseDaEliminacao(t2)).toBe(0);
  });

  it("saída na FINAL: a final é concluída, o campeão fica oficial e o torneio continua oferecido até a pessoa ver", () => {
    let t = criarTorneio("mini16", SEMENTES_DO_E2E.mini16.vitoria, AVATAR_DO_E2E, { qa: true, maoInicial: MAO_DO_E2E });
    for (;;) {
      t = ateAVezDoHumano(t);
      const s = situacao(t);
      if (s.tipo !== "jogar") throw new Error("o humano não chegou à final");
      if (s.mesa.fase === 2) break;
      t = concluirNaSaida(t, new PartidaDoTorneio(t, s.mesa));
    }
    const final = minhaMesa(t);
    const p = new PartidaDoTorneio(t, final);
    jogarPassos(p, 8);
    const t2 = concluirNaSaida(t, p);
    expect(campeao(t2)).not.toBeNull();
    const arm = memoria();
    gravarTorneio(t2, { aVer: final.id, porBots: true }, arm);
    expect(haTorneioParaContinuar(arm)).toBe(true); // o resultado oficial espera ser visto
    gravarTorneio(t2, {}, arm); // visto
    expect(haTorneioParaContinuar(arm)).toBe(false); // encerrado e visto: não ressuscita
  });

  it("Copa de 32: concluída na fase 1, e nenhuma fase é jogada sozinha", () => {
    const t = ateAVezDoHumano(criarTorneio("copa32", SEMENTES_DO_E2E.copa32.vitoria, AVATAR_DO_E2E, { qa: true, maoInicial: MAO_DO_E2E }));
    const mesa = minhaMesa(t);
    const t2 = concluirNaSaida(t, new PartidaDoTorneio(t, mesa));
    expect(mesaPorId(t2, mesa.id)!.resultado).not.toBeNull();
    expect(t2.mesas.length).toBe(t.mesas.length);
  });
});
