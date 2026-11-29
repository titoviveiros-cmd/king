/**
 * A PARTIDA INDIVIDUAL PAUSA E VOLTA EXATAMENTE DE ONDE PAROU (29/11/2026), sem prazo, com um save que
 * não se mistura com o do mini-torneio nem com o de outra conta.
 */
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildBotView, chooseNormalCard, chooseNormalTrump, type MatchState } from "@king/engine";
import { CHAVE_DO_TORNEIO, apagarTorneio, gravarTorneio, haTorneioParaContinuar, lerTorneio } from "../torneio/persistencia.js";
import { criarTorneio } from "../torneio/orquestrador.js";
import { registrarSolo } from "../auth/recordes.js";
import { CHAVES_DOS_JOGOS_SALVOS } from "../auth/servicosDaConta.js";
import { apagarSavesDaConta, armazenamentoDoDono, idDaSessao, type Armazenamento } from "./donoDosSaves.js";
import {
  CHAVE_DA_PARTIDA, PartidaIndividual, apagarPartida, gravarPartida, haPartidaParaContinuar, lerPartida,
} from "./partidaIndividual.js";

class Memoria implements Armazenamento {
  m = new Map<string, string>();
  cheia = false;
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { if (this.cheia) throw new Error("QuotaExceededError"); this.m.set(k, v); }
  removeItem(k: string) { this.m.delete(k); }
}

const CONTA_A = "11111111-1111-4111-8111-111111111111";
const CONTA_B = "22222222-2222-4222-8222-222222222222";
const estado = (p: PartidaIndividual): MatchState => (p as unknown as { m: MatchState }).m;
const nova = (semente = 42, maoInicial = 1) => new PartidaIndividual({ semente, maoInicial, avatar: "sapo", recordes: maoInicial === 1 });

/** Um passo da partida (humano e bots pelo Bot Normal). `false` = acabou. */
function passo(p: PartidaIndividual): boolean {
  switch (p.phase()) {
    case "handEnd": p.advanceHand(); return true;
    case "trump":
      if (p.humanChoosesTrump()) p.chooseTrumpHuman(chooseNormalTrump(buildBotView(estado(p), 0).hand));
      else p.stepBotTrump();
      return true;
    case "play":
      if (p.isHumanTurn()) p.playHuman(chooseNormalCard(buildBotView(estado(p), 0)));
      else p.stepBotPlay();
      return true;
    default: return false;
  }
}
function terminar(p: PartidaIndividual): void { while (!p.finished() && passo(p)); }

describe("a retomada é exata", () => {
  it("em pontos das 10 mãos (meio de vaza, trunfo, entre mãos): estado idêntico, e o mesmo fim", () => {
    const original = nova(20261129);
    const arm = new Memoria();
    const maosVistas = new Set<number>();
    const fases = new Set<string>();
    const meios: PartidaIndividual[] = [];
    for (let i = 0; !original.finished(); i++) {
      // Cada ponto relevante: a cada 13 ações, e sempre no trunfo e entre as mãos.
      if (i % 13 === 0 || original.phase() !== "play") {
        expect(gravarPartida(original, {}, arm)).toBe(true);
        const volta = lerPartida(arm)!;
        expect(estado(volta)).toEqual(estado(original)); // cartas, baralho, vaza, vez, contrato, placar, histórico
        expect(volta.acoes()).toEqual(original.acoes());
        expect(volta.idDaPartida).toBe(original.idDaPartida);
        expect(volta.contaParaRecordes).toBe(true);
        expect([0, 1, 2, 3].map((s) => volta.avatarDoAssento(s as 0))).toEqual([0, 1, 2, 3].map((s) => original.avatarDoAssento(s as 0)));
        expect(volta.phase()).toBe(original.phase());
        expect(volta.turn()).toBe(original.turn());
        maosVistas.add(original.handNumber());
        fases.add(original.phase());
        if (i % 130 === 0) meios.push(volta);
      }
      if (!passo(original)) break;
    }
    expect([...maosVistas].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect([...fases].sort()).toEqual(expect.arrayContaining(["handEnd", "play", "trump"]));
    expect(meios.length).toBeGreaterThan(2);
    for (const m of meios) {
      terminar(m);
      expect(estado(m)).toEqual(estado(original));
    }
  });

  it("nenhum bot anda ao salvar, ler ou perguntar se há partida", () => {
    const p = nova();
    const arm = new Memoria();
    for (let i = 0; i < 7; i++) passo(p);
    const antes = p.acoes();
    gravarPartida(p, {}, arm);
    haPartidaParaContinuar(arm);
    expect(lerPartida(arm)!.acoes()).toEqual(antes);
    expect(p.acoes()).toEqual(antes);
  });

  it("sem prazo: o save não tem data nenhuma", () => {
    const arm = new Memoria();
    gravarPartida(nova(), {}, arm);
    expect(Object.keys(JSON.parse(arm.getItem(CHAVE_DA_PARTIDA)!)).sort()).toEqual(
      ["acoes", "avatar", "conferencia", "id", "maoInicial", "recordes", "semente", "v"]);
  });
});

describe("concluir, encerrar e saves que não valem", () => {
  it("partida terminada não é gravada nem oferecida; apagar remove só a desta partida", () => {
    const arm = new Memoria();
    const p = nova(7, 10);
    gravarPartida(p, {}, arm);
    expect(haPartidaParaContinuar(arm)).toBe(true);
    const outra = nova(8);
    apagarPartida(outra, arm);
    expect(haPartidaParaContinuar(arm)).toBe(true);
    terminar(p);
    expect(gravarPartida(p, {}, arm)).toBe(false);
    apagarPartida(p, arm);
    expect(arm.getItem(CHAVE_DA_PARTIDA)).toBeNull();
    expect(haPartidaParaContinuar(arm)).toBe(false);
  });

  it("um save de partida já concluída nunca vira 'Continuar'", () => {
    const arm = new Memoria();
    const p = nova(7, 10);
    gravarPartida(p, {}, arm);
    const salvo = JSON.parse(arm.getItem(CHAVE_DA_PARTIDA)!);
    terminar(p);
    arm.setItem(CHAVE_DA_PARTIDA, JSON.stringify({ ...salvo, acoes: p.acoes(), conferencia: p.conferencia() }));
    expect(lerPartida(arm)).toBeNull();
    expect(haPartidaParaContinuar(arm)).toBe(false);
  });

  it("corrompido, adulterado ou de versão desconhecida: não é oferecido, não lança e não toca no torneio", () => {
    const arm = new Memoria();
    gravarTorneio(criarTorneio("mini16", 5, "leao"), {}, arm);
    const torneio = arm.getItem(CHAVE_DO_TORNEIO);
    const p = nova();
    for (let i = 0; i < 9; i++) passo(p);
    gravarPartida(p, {}, arm);
    const bom = JSON.parse(arm.getItem(CHAVE_DA_PARTIDA)!);
    const ruins: unknown[] = [
      null, 5, [], {}, { ...bom, v: 2 }, { ...bom, semente: -1 }, { ...bom, semente: 1.5 }, { ...bom, maoInicial: 11 },
      { ...bom, avatar: "dragao-inexistente" }, { ...bom, id: "" }, { ...bom, recordes: "sim" }, { ...bom, semente: bom.semente + 1 },
      { ...bom, conferencia: "9|9|9|9|0,0,0,0|0" }, { ...bom, acoes: [...bom.acoes, bom.acoes[0]] }, { ...bom, acoes: ["m"] },
      { ...bom, acoes: Array(541).fill("m") }, { ...bom, acoes: [1] },
    ];
    for (const r of ruins) {
      arm.setItem(CHAVE_DA_PARTIDA, JSON.stringify(r));
      expect(lerPartida(arm), JSON.stringify(r)?.slice(0, 80)).toBeNull();
      expect(haPartidaParaContinuar(arm)).toBe(false);
    }
    arm.setItem(CHAVE_DA_PARTIDA, "{lixo");
    expect(lerPartida(arm)).toBeNull();
    expect(arm.getItem(CHAVE_DO_TORNEIO)).toBe(torneio);
    expect(haTorneioParaContinuar(arm)).toBe(true);
    // e a próxima partida volta a salvar por cima do que não vale
    expect(gravarPartida(nova(), { substituir: true }, arm)).toBe(true);
    expect(haPartidaParaContinuar(arm)).toBe(true);
  });

  it("outra aba começou outra partida: a antiga não sobrescreve a nova; começar de novo substitui", () => {
    const arm = new Memoria();
    const antiga = nova(1);
    const recente = nova(2);
    gravarPartida(antiga, { substituir: true }, arm);
    gravarPartida(recente, { substituir: true }, arm);
    passo(antiga);
    expect(gravarPartida(antiga, {}, arm)).toBe(false);
    expect(lerPartida(arm)!.idDaPartida).toBe(recente.idDaPartida);
  });

  it("sem espaço ou sem armazenamento: diz que não salvou (é o que segura a pausa)", () => {
    const arm = new Memoria();
    arm.cheia = true;
    expect(gravarPartida(nova(), { substituir: true }, arm)).toBe(false);
    expect(gravarPartida(nova(), { substituir: true }, null)).toBe(false);
    expect(lerPartida(null)).toBeNull();
  });
});

describe("o recorde da partida retomada", () => {
  it("é o da mesma partida: refazê-la e terminá-la de novo não registra duas vezes; depuração não conta", () => {
    const dados = new Memoria();
    vi.stubGlobal("localStorage", dados);
    try {
      const arm = new Memoria();
      const p = nova(11);
      for (let i = 0; i < 400; i++) passo(p);
      gravarPartida(p, {}, arm);
      const volta = lerPartida(arm)!;
      const outraVez = lerPartida(arm)!;
      for (const x of [volta, outraVez]) terminar(x);
      const em = "2026-11-29T20:00:00.000Z";
      expect(registrarSolo(volta.idDaPartida, volta.cumulative()[0], em)).toBe(1);
      expect(registrarSolo(outraVez.idDaPartida, outraVez.cumulative()[0], em)).toBeNull();
      const depuracao = new PartidaIndividual({ semente: 1, maoInicial: 1, recordes: false });
      gravarPartida(depuracao, { substituir: true }, arm);
      expect(lerPartida(arm)!.contaParaRecordes).toBe(false);
    } finally { vi.unstubAllGlobals(); }
  });
});

describe("os dois jogos salvos coexistem", () => {
  it("cada um na sua chave; apagar um não toca no outro", () => {
    const arm = new Memoria();
    const p = nova();
    gravarPartida(p, {}, arm);
    gravarTorneio(criarTorneio("copa32", 6, "leao"), {}, arm);
    expect([...arm.m.keys()].sort()).toEqual([CHAVE_DA_PARTIDA, CHAVE_DO_TORNEIO].sort());
    expect([haPartidaParaContinuar(arm), haTorneioParaContinuar(arm)]).toEqual([true, true]);
    apagarTorneio(arm);
    expect([haPartidaParaContinuar(arm), haTorneioParaContinuar(arm)]).toEqual([true, false]);
    gravarTorneio(criarTorneio("mini16", 7, "leao"), {}, arm);
    apagarPartida(p, arm);
    expect([haPartidaParaContinuar(arm), haTorneioParaContinuar(arm)]).toEqual([false, true]);
  });
});

describe("contas diferentes no mesmo aparelho", () => {
  it("cada conta vê só os próprios saves, nas duas modalidades, e os reencontra ao voltar", () => {
    const local = new Memoria();
    const a = armazenamentoDoDono(CONTA_A, local);
    const b = armazenamentoDoDono(CONTA_B, local);
    const pa = nova(1);
    gravarPartida(pa, { substituir: true }, a);
    gravarTorneio(criarTorneio("mini16", 5, "leao"), {}, a);
    expect([haPartidaParaContinuar(b), lerTorneio(b).tipo]).toEqual([false, "vazio"]);
    expect([haPartidaParaContinuar(local), lerTorneio(local).tipo]).toEqual([false, "vazio"]); // sem conta também não
    const pb = nova(2);
    gravarPartida(pb, { substituir: true }, b);
    apagarPartida(pb, b);
    expect(lerPartida(a)!.idDaPartida).toBe(pa.idDaPartida);
    expect(lerTorneio(a).tipo).toBe("ok");
  });

  it("o save SEM dono (antes da conta, ou de versão anterior) é adotado uma vez, pela primeira conta", () => {
    const local = new Memoria();
    const p = nova(3);
    gravarPartida(p, { substituir: true }, local);
    gravarTorneio(criarTorneio("mini16", 5, "leao"), {}, local);
    const a = armazenamentoDoDono(CONTA_A, local);
    expect(lerPartida(a)!.idDaPartida).toBe(p.idDaPartida);
    expect(lerTorneio(a).tipo).toBe("ok");
    expect([...local.m.keys()].sort()).toEqual([`${CHAVE_DA_PARTIDA}:${CONTA_A}`, `${CHAVE_DO_TORNEIO}:${CONTA_A}`].sort());
    expect(haPartidaParaContinuar(armazenamentoDoDono(CONTA_B, local))).toBe(false);
  });

  it("quem já tem um save próprio não o perde para o sem dono; sem espaço para adotar, nada some", () => {
    const local = new Memoria();
    const a = armazenamentoDoDono(CONTA_A, local);
    const minha = nova(1);
    gravarPartida(minha, { substituir: true }, a);
    gravarPartida(nova(2), { substituir: true }, local);
    expect(lerPartida(a)!.idDaPartida).toBe(minha.idDaPartida);
    const cheio = new Memoria();
    const solta = nova(4);
    gravarPartida(solta, { substituir: true }, cheio);
    cheio.cheia = true;
    expect(lerPartida(armazenamentoDoDono(CONTA_A, cheio))!.idDaPartida).toBe(solta.idDaPartida);
    expect(cheio.getItem(CHAVE_DA_PARTIDA)).not.toBeNull();
  });

  it("excluir a conta apaga os jogos dela, e só os dela", () => {
    expect([...CHAVES_DOS_JOGOS_SALVOS].sort()).toEqual([CHAVE_DA_PARTIDA, CHAVE_DO_TORNEIO].sort());
    const local = new Memoria();
    for (const c of [CONTA_A, CONTA_B]) gravarPartida(nova(), { substituir: true }, armazenamentoDoDono(c, local));
    apagarSavesDaConta(CONTA_A, CHAVES_DOS_JOGOS_SALVOS, local);
    expect([...local.m.keys()]).toEqual([`${CHAVE_DA_PARTIDA}:${CONTA_B}`]);
    apagarSavesDaConta(null, CHAVES_DOS_JOGOS_SALVOS, local);
    expect(local.m.size).toBe(1);
  });

  it("o id sai da sessão guardada (usuário ou `sub`); lixo não vira conta, e o token nunca é devolvido", () => {
    expect(idDaSessao(JSON.stringify({ access_token: "a.b.c", user: { id: CONTA_A } }))).toBe(CONTA_A);
    const corpo = btoa(JSON.stringify({ sub: CONTA_B }));
    expect(idDaSessao(JSON.stringify({ access_token: `x.${corpo}.z` }))).toBe(CONTA_B);
    for (const ruim of [null, "", "{lixo", "null", "{}", JSON.stringify({ user: { id: "nao-e-uuid" } }), JSON.stringify({ access_token: "x" })]) {
      expect(idDaSessao(ruim)).toBeNull();
    }
  });
});

describe("a ligação com a tela (na fonte)", () => {
  const ler = (f: string) => readFileSync(join(__dirname, f), "utf8");
  it("a individual grava a cada mudança, apaga ao terminar e fixa o armazenamento da conta", () => {
    const hook = ler("usePartidaIndividual.ts");
    expect(hook).toContain("p.aoMudar = () => { if (p.finished()) apagarPartida(p, arm); else gravarPartida(p, {}, arm); };");
    expect(hook).toContain("pararOculto: true");
  });
  it("com a pergunta aberta ou a tela oculta, o intervalo dos bots não anda; o torneio não pede o segundo", () => {
    const hook = ler("useKingGame.ts");
    expect(hook).toContain('if (pausada.current || (ops.current.pararOculto && document.visibilityState === "hidden")) return;');
    expect(ler("../torneio/ModoTorneio.tsx")).toContain("useKingGame({ passoDoBot: TEMPOS.botPassoNoTorneio })");
    expect(ler("../App.tsx")).toContain("pausar(perguntando)");
  });
});
