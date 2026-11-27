/**
 * RETOMADA DO TORNEIO SOLO (decisão do dono, 27/11/2026) — registro de jogadas, conclusão pelos bots,
 * resultado uma vez, próxima mesa esperando, eliminação respeitada, final preservada.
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
  AVISO_DE_INTERRUPCAO_CONCLUIDA, AVISO_DE_SAIDA_CONCLUIDA, concluirPendente, prepararRetomada,
} from "./retomada.js";
import { sugestaoDoBotNormal } from "./pilotoDeTeste.js";
import { SEMENTES_DO_E2E, AVATAR_DO_E2E, MAO_DO_E2E } from "../../tests/fixtures/torneioDeterministico.js";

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

describe("retomada na abertura (o app tinha fechado de repente)", () => {
  it("partida pendente com registro: concluída pelos bots A PARTIR DE ONDE PAROU, resultado visto primeiro, próxima mesa NÃO começa", () => {
    const t = ateAVezDoHumano(criarTorneio("mini16", 404, "leao"));
    const mesa = minhaMesa(t);
    const p = new PartidaDoTorneio(t, mesa);
    jogarPassos(p, 40);
    const arm = memoria();
    gravarTorneio(t, { emPartida: mesa.id, partida: { mesa: mesa.id, acoes: p.acoes(), conferencia: p.conferencia() } }, arm);

    const inicio = prepararRetomada(lerTorneio(arm));
    expect(inicio.tela).toEqual({ t: "classificacao", mesaId: mesa.id });
    expect(inicio.aviso).toBe(AVISO_DE_INTERRUPCAO_CONCLUIDA);
    expect(inicio.efeito).toBe("gravar");
    const esperado = PartidaDoTorneio.refazer(t, mesa, p.acoes())!.concluirComBots();
    expect(mesaPorId(inicio.torneio!, mesa.id)!.resultado!.fatos).toEqual(esperado);
    expect(inicio.estado).toEqual({ aVer: mesa.id, porBots: true });
    // a gravação que o ModoTorneio faz: sem partida em andamento, com o "a ver"
    gravarTorneio(inicio.torneio!, inicio.estado, arm);
    const salvo = JSON.parse(arm.getItem("king:torneio")!);
    expect(salvo).toMatchObject({ emPartida: null, partida: null, aVer: mesa.id, porBots: true });
    // abrir DE NOVO não conclui de novo nem duplica: mostra o mesmo resultado, com o aviso de saída
    const de2 = prepararRetomada(lerTorneio(arm));
    expect(de2.tela).toEqual({ t: "classificacao", mesaId: mesa.id });
    expect(de2.aviso).toBe(AVISO_DE_SAIDA_CONCLUIDA);
    // o MESMO resultado, uma vez (a leitura monta a fase seguinte quando a fase fecha — sem jogá-la)
    expect(mesaPorId(de2.torneio!, mesa.id)!.resultado).toEqual(mesaPorId(inicio.torneio!, mesa.id)!.resultado);
    for (const m of inicio.torneio!.mesas) expect(mesaPorId(de2.torneio!, m.id)!.resultado).toEqual(m.resultado);
    expect(de2.torneio!.mesas.filter((m) => m.fase > mesa.fase).every((m) => m.resultado === null || !m.assentos.includes(ID_DO_HUMANO))).toBe(true);
    expect(de2.efeito).toBeNull();
    // e nada de partida nova começada por conta própria
    expect(de2.estado.emPartida).toBeUndefined();
  });

  it("save ANTIGO (0.1.1, esquema 1, sem registro) com partida em andamento: recuperado; os bots concluem do início dela", () => {
    const t = ateAVezDoHumano(criarTorneio("mini16", 404, "leao"));
    const mesa = minhaMesa(t);
    const arm = memoria();
    const v1 = { v: 1, formato: "mini16", semente: 404, avatar: "leao", qa: false, maoInicial: 1, resultados: {} as Record<string, unknown>, emPartida: mesa.id };
    for (const m of t.mesas) if (m.resultado) v1.resultados[m.id] = m.resultado.fatos;
    arm.setItem("king:torneio", JSON.stringify(v1));
    expect(haTorneioParaContinuar(arm)).toBe(true);
    const inicio = prepararRetomada(lerTorneio(arm));
    expect(mesaPorId(inicio.torneio!, mesa.id)!.resultado!.fatos).toEqual(new PartidaDoTorneio(t, mesa).concluirComBots());
  });

  it("registro adulterado: não é 'consertado' — os bots concluem do início daquela partida (o último estado válido)", () => {
    const t = ateAVezDoHumano(criarTorneio("mini16", 404, "leao"));
    const mesa = minhaMesa(t);
    expect(concluirPendente(t, mesa.id, ["c3:A-spades"], "x")).toEqual(registrarResultado(t, mesa.id, new PartidaDoTorneio(t, mesa).concluirComBots()));
  });

  it("eliminação respeitada: sem classificação artificial", () => {
    // semente de eliminação do e2e (mão 10): o humano no Bot Normal termina fora dos dois primeiros
    const t = ateAVezDoHumano(criarTorneio("mini16", SEMENTES_DO_E2E.mini16.eliminacao, AVATAR_DO_E2E, { qa: true, maoInicial: MAO_DO_E2E }));
    const mesa = minhaMesa(t);
    const t2 = concluirPendente(t, mesa.id, []);
    expect(faseDaEliminacao(t2)).toBe(0);
    expect(mesaPorId(t2, mesa.id)!.resultado!.classificacao.ordem.indexOf(ID_DO_HUMANO)).toBeGreaterThanOrEqual(2);
  });

  it("saída na FINAL: a final é concluída, o campeão fica oficial e o torneio continua oferecido até a pessoa ver", () => {
    let t = criarTorneio("mini16", SEMENTES_DO_E2E.mini16.vitoria, AVATAR_DO_E2E, { qa: true, maoInicial: MAO_DO_E2E });
    for (;;) {
      t = ateAVezDoHumano(t);
      const s = situacao(t);
      if (s.tipo !== "jogar") throw new Error("o humano não chegou à final");
      if (s.mesa.fase === 2) break;
      t = registrarResultado(t, s.mesa.id, new PartidaDoTorneio(t, s.mesa).concluirComBots());
    }
    const final = minhaMesa(t);
    const p = new PartidaDoTorneio(t, final);
    jogarPassos(p, 8);
    const arm = memoria();
    gravarTorneio(t, { emPartida: final.id, partida: { mesa: final.id, acoes: p.acoes(), conferencia: p.conferencia() } }, arm);
    const inicio = prepararRetomada(lerTorneio(arm));
    expect(campeao(inicio.torneio!)).not.toBeNull();
    gravarTorneio(inicio.torneio!, inicio.estado, arm);
    expect(haTorneioParaContinuar(arm)).toBe(true); // o resultado oficial espera ser visto
    gravarTorneio(inicio.torneio!, {}, arm); // visto
    expect(haTorneioParaContinuar(arm)).toBe(false); // encerrado e visto: não ressuscita
  });

  it("Copa de 32: pendente na fase 1 concluída e a chave avança só quando a pessoa pede", () => {
    const t = ateAVezDoHumano(criarTorneio("copa32", SEMENTES_DO_E2E.copa32.vitoria, AVATAR_DO_E2E, { qa: true, maoInicial: MAO_DO_E2E }));
    const mesa = minhaMesa(t);
    const t2 = concluirPendente(t, mesa.id, []);
    expect(mesaPorId(t2, mesa.id)!.resultado).not.toBeNull();
    expect(t2.mesas.length).toBe(t.mesas.length); // nenhuma fase montada sozinha
  });
});
