// O XP DE CADA MESA DO TORNEIO ONLINE (regra 3): só celebra o que o ledger creditou, UMA vez por mesa, sem repetir
// depois de recarga/reconexão/outro aparelho; pendente = "XP a confirmar", sem número. Banco e relógio falsos.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { CONFIG_XP_ATIVA, calcularXp } from "@king/engine";
import { lerComposicaoV3, type MesaCreditada, type ProgressoDoJogador } from "../../auth/progresso.js";
import { jaCelebrado, reservarCelebracao } from "../../game/celebracaoDoXp.js";
import { progressoPelaCurva } from "../../game/curvaDeNivel.js";
import { montarHook, prepararAmbienteDeHook, type HookMontado } from "../../game/rodarHook.js";
import type { EstadoDoTorneio, MesaLida } from "./estado.js";
import {
  avancouDaMesa, buscarXpDaMesa, classificacaoDaMesa, ESPERAS_DA_MESA_MS, minhasMesasEncerradas, partidaDaMesa, useXpDasMesas,
} from "./useXpDasMesas.js";

const T = "55555555-5555-4555-8555-555555555555";
const EU = 0;
const CONTA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

class Memoria {
  m = new Map<string, string>();
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, v); }
  removeItem(k: string) { this.m.delete(k); }
}

function mesa(fase: number, indice: number, estado: MesaLida["estado"], ordem: number[] = []): MesaLida {
  return { id: `f${fase}m${indice}`, fase, indice, assentos: [0, 1, 2, 3], estado, ordem, pontos: ordem.length ? [300, 100, -150, -250] : [], desempates: [] };
}
const estado = (mesas: MesaLida[], extra: Partial<EstadoDoTorneio> = {}): EstadoDoTorneio => ({
  codigo: "ABC", formato: "copa32", status: "andamento", fase: 0, totalFases: 4, capacidade: 32, campeao: null, motivo: "",
  participantes: [], mesas, intervalo: null, aguardados: [], prontos: [], toalha: "", ...extra,
});

/** A linha que o servidor gravaria para esta mesa (o mesmo motor) → `MesaCreditada` já validada. */
function creditada(m: MesaLida, lancamento: number, posicao: 1 | 2 | 3 | 4 = 1): MesaCreditada {
  const fase = (["inicial", "quartas", "semifinal", "final"] as const)[m.fase];
  const c = calcularXp({ modalidade: "torneio_online_32", maosConcluidas: 10, posicao, pontos: 300, fase }, CONFIG_XP_ATIVA);
  const v3 = lerComposicaoV3({ modalidade: "torneio_online_32", fase, posicao, pontos: 300, base: c.base, bonus_classificacao: c.bonusClassificacao, bonus_desempenho: c.bonusDesempenho, bonus_fase: c.bonusFase, reducao_diaria: 0, total: c.total }, c.total)!;
  return { partidaId: partidaDaMesa(T, m), xpDelta: c.total, lancamento, composicaoV3: v3 };
}

function leitor(creditos: () => MesaCreditada[] | null, progresso: () => ProgressoDoJogador | null, opc: { depois?: boolean | null; sessao?: boolean } = {}) {
  const chamadas = { mesas: 0, progresso: 0 };
  return {
    chamadas,
    temSessao: () => opc.sessao ?? true,
    mesasDoTorneioCreditadas: async () => { chamadas.mesas++; return creditos(); },
    meuProgresso: async () => { chamadas.progresso++; return progresso(); },
    houveLancamentoDepois: async () => (opc.depois === undefined ? false : opc.depois),
  };
}
const prog = (xp: number): ProgressoDoJogador => ({ ...progressoPelaCurva(xp), playerId: CONTA });

describe("buscarXpDaMesa — tentativas curtas, nunca um zero inventado", () => {
  const m0 = mesa(0, 0, "encerrada", [0, 1, 2, 3]);
  const sempreEspera = () => { const esperas: number[] = []; return { esperas, esperar: async (ms: number) => { esperas.push(ms); } }; };

  it("crédito na 3ª tentativa: esperou 1 s e 2 s e parou; o progresso foi RELIDO depois", async () => {
    let n = 0;
    const l = leitor(() => (++n >= 3 ? [creditada(m0, 7)] : []), () => prog(500));
    const r = sempreEspera();
    const xp = await buscarXpDaMesa(l, T, partidaDaMesa(T, m0), { cancelado: () => false, esperar: r.esperar });
    expect(xp?.credito.lancamento).toBe(7);
    expect(xp?.credito.composicaoV3?.fase).toBe("inicial");
    expect(xp?.progresso?.xpTotal).toBe(500);
    expect(xp?.ultimoLancamento).toBe(true);
    expect(r.esperas).toEqual([1_000, 2_000]);
    expect(l.chamadas.progresso).toBe(1);
  });

  it("crédito que NUNCA chega: 5 tentativas em ~15 s e null (e o progresso nem é lido)", async () => {
    const l = leitor(() => [], () => prog(500));
    const r = sempreEspera();
    expect(await buscarXpDaMesa(l, T, partidaDaMesa(T, m0), { cancelado: () => false, esperar: r.esperar })).toBeNull();
    expect(l.chamadas.mesas).toBe(ESPERAS_DA_MESA_MS.length);
    expect(l.chamadas.progresso).toBe(0);
    expect(r.esperas.reduce((a, b) => a + b, 0)).toBe(15_000);
  });

  it("crédito de OUTRA mesa não vale; leitura que falha vira 'sem crédito'; progresso ilegível segue tentando", async () => {
    const outra = mesa(1, 0, "encerrada", [0, 1, 2, 3]);
    expect(await buscarXpDaMesa(leitor(() => [creditada(outra, 1)], () => prog(1)), T, partidaDaMesa(T, m0), { cancelado: () => false, esperar: sempreEspera().esperar })).toBeNull();
    expect(await buscarXpDaMesa(leitor(() => null, () => prog(1)), T, partidaDaMesa(T, m0), { cancelado: () => false, esperar: sempreEspera().esperar })).toBeNull();
    const lSemProg = leitor(() => [creditada(m0, 1)], () => null);
    expect(await buscarXpDaMesa(lSemProg, T, partidaDaMesa(T, m0), { cancelado: () => false, esperar: sempreEspera().esperar })).toBeNull();
    expect(lSemProg.chamadas.mesas).toBe(ESPERAS_DA_MESA_MS.length);
  });

  it("lançamento POSTERIOR da conta: sem atribuir a subida a esta mesa (ultimoLancamento=false)", async () => {
    const l = leitor(() => [creditada(m0, 7)], () => prog(500), { depois: true });
    const xp = await buscarXpDaMesa(l, T, partidaDaMesa(T, m0), { cancelado: () => false, esperar: sempreEspera().esperar });
    expect(xp?.ultimoLancamento).toBe(false);
  });

  it("cancelado (a tela saiu): para na hora", async () => {
    const l = leitor(() => [], () => prog(1));
    expect(await buscarXpDaMesa(l, T, partidaDaMesa(T, m0), { cancelado: () => true })).toBeNull();
    expect(l.chamadas.mesas).toBe(0);
  });
});

describe("perguntas de tela", () => {
  it("minhas mesas encerradas, classificação do servidor e 'avançou'", () => {
    const m = mesa(1, 2, "encerrada", [0, 3, 1, 2]);
    const e = estado([mesa(0, 0, "jogando"), m, { ...mesa(1, 1, "encerrada", [1, 2, 3, 0]), assentos: [4, 5, 6, 7] }]);
    expect(minhasMesasEncerradas(e, EU).map((x) => x.id)).toEqual([m.id]);
    expect(minhasMesasEncerradas(null, EU)).toEqual([]);
    expect(minhasMesasEncerradas(e, null)).toEqual([]);
    expect(classificacaoDaMesa(e, m, EU)).toEqual({ modalidade: "torneio_online_32", fase: "quartas", posicao: 1, pontos: 300 });
    expect(avancouDaMesa(e, m, EU)).toBe(true);
    expect(avancouDaMesa(e, { ...m, ordem: [3, 1, 0, 2] }, EU)).toBe(false);   // 3º: eliminado
    expect(avancouDaMesa(e, { ...m, fase: 3 }, EU)).toBe(false);               // final: não há próxima fase
    expect(classificacaoDaMesa(e, { ...m, ordem: [] }, EU)).toBeNull();
  });
  it("a modalidade segue a do servidor: solo ou 1 humano na chave = INDIVIDUAL; 2+ humanos = online (08/12/2026)", () => {
    const m = mesa(1, 2, "encerrada", [0, 3, 1, 2]);
    const p = (id: number, humano: boolean) => ({ id, nome: `p${id}`, avatar: "leao", humano, conectado: true, confirmado: true, anfitriao: id === 0, eliminado: false });
    const umHumano = [p(0, true), p(1, false), p(2, false), p(3, false)];
    const doisHumanos = [p(0, true), p(1, true), p(2, false), p(3, false)];
    expect(classificacaoDaMesa(estado([m], { participantes: umHumano }), m, EU)?.modalidade).toBe("torneio_individual_32");
    expect(classificacaoDaMesa(estado([m], { participantes: doisHumanos }), m, EU)?.modalidade).toBe("torneio_online_32");
    expect(classificacaoDaMesa(estado([m], { participantes: doisHumanos, solo: true }), m, EU)?.modalidade).toBe("torneio_individual_32");
    expect(classificacaoDaMesa(estado([m], { formato: "mini16", totalFases: 3, solo: true, participantes: umHumano }), m, EU))
      .toEqual({ modalidade: "torneio_individual_16", fase: "semifinal", posicao: 1, pontos: 300 });
  });
  it("partida_id = <torneio>:<fase>:<mesa>", () => {
    expect(partidaDaMesa(T.toUpperCase(), { fase: 2, indice: 1 })).toBe(`${T}:2:1`);
  });
});

describe("useXpDasMesas — o hook de verdade", () => {
  let desfazer: () => void;
  const montados: HookMontado<unknown, never>[] = [];
  beforeEach(() => {
    desfazer = prepararAmbienteDeHook();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    (globalThis as { localStorage?: unknown }).localStorage = new Memoria();
  });
  afterEach(async () => {
    for (const h of montados.splice(0)) await h.desmontar().catch(() => undefined);
    vi.useRealTimers();
    delete (globalThis as { localStorage?: unknown }).localStorage;
    desfazer();
  });
  const passar = async () => { await act(async () => { await vi.advanceTimersByTimeAsync(0); for (let i = 0; i < 40; i++) await Promise.resolve(); }); };
  const sem = { esperas: [0, 0] as readonly number[], esperar: async () => undefined };
  type P = { e: EstadoDoTorneio | null; l: ReturnType<typeof leitor> | null };
  const montar = async (p: P) => {
    const h = await montarHook((x: P) => useXpDasMesas(T, EU, x.e, x.l, sem), p);
    montados.push(h as unknown as HookMontado<unknown, never>);
    return h;
  };

  it("a mesa que ACABA de terminar é celebrada UMA vez, com o crédito do ledger", async () => {
    const m = mesa(0, 0, "jogando");
    const fim = { ...m, estado: "encerrada" as const, ordem: [0, 1, 2, 3], pontos: [300, 100, -150, -250] };
    const l = leitor(() => [creditada(fim, 7)], () => prog(400));
    const h = await montar({ e: estado([m]), l });
    expect(h.atual.atual).toBeNull();
    await h.atualizar({ e: estado([fim]), l }); await passar();
    const a = h.atual.atual;
    expect(a?.tipo).toBe("confirmada");
    if (a?.tipo !== "confirmada") return;
    expect(a.r.origem).toBe("conta");
    expect(a.r.fase).toBe("inicial");
    expect(a.avanca).toBe(true);
    expect(jaCelebrado(CONTA, `mesa:${partidaDaMesa(T, fim)}`)).toBe(true);
    // reler o MESMO estado (reconexão): nada de segunda celebração
    await act(async () => { h.atual.fechar(); }); await passar();
    await h.atualizar({ e: estado([{ ...fim }]), l }); await passar();
    expect(h.atual.atual).toBeNull();
  });

  it("RECARGA: mesa que já estava encerrada quando a tela montou nunca dispara (nem consulta o banco)", async () => {
    const fim = { ...mesa(0, 0, "encerrada", [0, 1, 2, 3]) };
    const l = leitor(() => [creditada(fim, 7)], () => prog(400));
    const h = await montar({ e: estado([fim]), l }); await passar();
    expect(h.atual.atual).toBeNull();
    expect(l.chamadas.mesas).toBe(0);
  });

  it("OUTRO APARELHO / já reservada: a reserva existente impede a repetição", async () => {
    const m = mesa(0, 0, "jogando");
    const fim = { ...m, estado: "encerrada" as const, ordem: [0, 1, 2, 3], pontos: [300, 100, -150, -250] };
    expect(reservarCelebracao(CONTA, `mesa:${partidaDaMesa(T, fim)}`)).toBe(true);
    const l = leitor(() => [creditada(fim, 7)], () => prog(400));
    const h = await montar({ e: estado([m]), l });
    await h.atualizar({ e: estado([fim]), l }); await passar();
    expect(h.atual.atual).toBeNull();
  });

  it("SEM crédito confirmado: 'XP a confirmar' (pendente) com a classificação do servidor — nenhum número de XP", async () => {
    const m = mesa(0, 0, "jogando");
    const fim = { ...m, estado: "encerrada" as const, ordem: [2, 0, 1, 3], pontos: [10, 100, 200, -310] };
    const l = leitor(() => [], () => prog(400));
    const h = await montar({ e: estado([m]), l });
    await h.atualizar({ e: estado([fim]), l }); await passar();
    const a = h.atual.atual;
    expect(a?.tipo).toBe("pendente");
    if (a?.tipo !== "pendente") return;
    expect(a.c.posicao).toBe(2);
    expect(JSON.stringify(a)).not.toMatch(/xpDelta|total|composicao/);
    expect(jaCelebrado(CONTA, `mesa:${partidaDaMesa(T, fim)}`)).toBe(false); // nada foi gasto
  });

  it("sem sessão ou sem leitor: nunca celebra nada", async () => {
    const m = mesa(0, 0, "jogando");
    const fim = { ...m, estado: "encerrada" as const, ordem: [0, 1, 2, 3], pontos: [1, 2, 3, -6] };
    const l = leitor(() => [creditada(fim, 7)], () => prog(400), { sessao: false });
    const h = await montar({ e: estado([m]), l });
    await h.atualizar({ e: estado([fim]), l }); await passar();
    expect(h.atual.atual).toBeNull();
    const h2 = await montar({ e: estado([m]), l: null });
    await h2.atualizar({ e: estado([fim]), l: null }); await passar();
    expect(h2.atual.atual).toBeNull();
  });

  it("duas mesas seguidas: uma de cada vez, na ordem; a segunda só depois de fechar a primeira", async () => {
    const a0 = mesa(0, 0, "jogando"), b0 = mesa(1, 0, "pendente");
    const a1 = { ...a0, estado: "encerrada" as const, ordem: [0, 1, 2, 3], pontos: [9, 3, 2, -14] };
    const b1 = { ...b0, estado: "encerrada" as const, ordem: [0, 1, 2, 3], pontos: [9, 3, 2, -14] };
    const l = leitor(() => [creditada(a1, 7), creditada(b1, 8)], () => prog(900));
    const h = await montar({ e: estado([a0, b0]), l });
    await h.atualizar({ e: estado([a1, b1]), l }); await passar();
    const primeira = h.atual.atual;
    expect(primeira?.tipo === "confirmada" && primeira.r.fase).toBe("inicial");
    await act(async () => { h.atual.fechar(); }); await passar();
    const segunda = h.atual.atual;
    expect(segunda?.tipo === "confirmada" && segunda.r.fase).toBe("quartas");
    await act(async () => { h.atual.fechar(); }); await passar();
    expect(h.atual.atual).toBeNull();
  });
});
