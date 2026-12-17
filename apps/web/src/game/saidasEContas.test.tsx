/**
 * O XP DO TORNEIO NAS SAÍDAS E NAS CONTAS (30/11/2026) — o hook REAL (`useXpNoPodio`, `useXpQueChegouDepois`),
 * o leitor REAL e o React DOM real (sem jsdom: `rodarHook.ts`), sobre um "Supabase" de mentira com RLS
 * (`mundoDoXpDeTeste.ts`). Três dos quatro comportamentos que não tinham prova nenhuma:
 *   1. sair do pódio antes da pausa de 4 s;
 *   2. a mesma conta em duas abas;
 *   3. trocar de conta, sair da conta e a resposta atrasada de quem ficou para trás.
 * O quarto (vitrine de itens junto com o painel) está em vitrineEPainel.test.tsx. O que SÓ um navegador de
 * verdade prova (Web Locks entre duas abas reais) está em tests-xp-torneio/duasAbas.spec.ts.
 */
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { desbloqueiosDaSubida, jaCelebrado, torneiosPendentes } from "./celebracaoDoXp.js";
import { paraCelebrar } from "../auth/cosmeticos.js";
import type { ResultadoDoXp } from "./celebracaoDoXp.js";
import { useCelebracaoDoResultado, useXpQueChegouDepois } from "./useCelebracaoDoXp.js";
import { PAUSA_DO_PODIO_MS, useXpNoPodio } from "../torneio/online/useXpDoTorneio.js";
import { criarMundo, criarTravas, type MundoDoXp } from "./mundoDoXpDeTeste.js";
import { montarHook, prepararAmbienteDeHook, type HookMontado } from "./rodarHook.js";
import type { ProgressoDoJogador } from "../auth/progresso.js";

class Memoria {
  m = new Map<string, string>();
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, v); }
  removeItem(k: string) { this.m.delete(k); }
}
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const T = "55555555-5555-4555-8555-555555555555";
const REF_T = `torneio:${T}`;
const OUTRA = "66666666-6666-4666-8666-666666666666";

let mundo: MundoDoXp;
let travas: ReturnType<typeof criarTravas>;
let desfazer: () => void;
const montados: HookMontado<unknown, never>[] = [];

beforeEach(() => {
  desfazer = prepararAmbienteDeHook();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  (globalThis as { localStorage?: unknown }).localStorage = new Memoria();
  travas = criarTravas();
  vi.stubGlobal("navigator", { locks: travas.api });
  mundo = criarMundo();
});
afterEach(async () => {
  for (const h of montados.splice(0)) await h.desmontar().catch(() => undefined);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (globalThis as { localStorage?: unknown }).localStorage;
  desfazer();
});

/** Deixa passar `ms` de relógio falso e as promessas que dependem dele. */
const passar = async (ms = 0): Promise<void> => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
    for (let i = 0; i < 20; i++) await Promise.resolve();
  });
};
async function montar<R, P>(hook: (p: P) => R, props: P): Promise<HookMontado<R, P>> {
  const h = await montarHook(hook, props);
  montados.push(h as never);
  return h;
}

const podio = (id: string | undefined = T) => montar(({ id: x }: { id: string | undefined }) => useXpNoPodio(x, mundo.leitor), { id });
const home = (progresso: ProgressoDoJogador | null, ativo = true) =>
  montar((p: { progresso: ProgressoDoJogador | null; ativo: boolean }) => useXpQueChegouDepois(mundo.leitor, p.progresso, p.ativo), { progresso, ativo });

/** A conta A jogou o torneio T (480 XP: do nível 1 ao 4, com itens liberados) e o id ficou pendente neste aparelho. */
function torneioDeA() {
  mundo.entrarComo(A);
  mundo.creditar({ conta: A, torneio: T, xp: 480 });
  torneiosPendentes.lembrar(T);
}
const itensNovosDeA = () => paraCelebrar(4, A).length;

describe("1. SAIR DO PÓDIO ANTES DA PAUSA DE 4 s", () => {
  it("crédito já confirmado: o painel só abre depois da pausa; saindo antes, a pendência continua e a Home celebra UMA vez", async () => {
    torneioDeA();
    expect(itensNovosDeA()).toBeGreaterThan(0);
    const p = await podio();
    await passar(10);
    expect(p.atual.resultado).toMatchObject({ referencia: REF_T, xpGanho: 480, nivelAntes: 1, nivelDepois: 4 });
    expect(p.atual.animar).toBe(true);               // o bloco do XP já festeja no pódio
    expect(p.atual.subidaAberta).toBe(false);        // mas o painel da subida espera a pausa
    await passar(PAUSA_DO_PODIO_MS - 500);
    expect(p.atual.subidaAberta).toBe(false);
    expect(itensNovosDeA()).toBeGreaterThan(0);      // e os itens NÃO foram dados como vistos
    await p.desmontar();                              // a pessoa sai do pódio aos 3,5 s

    expect(torneiosPendentes.listar()).toEqual([T]); // a pendência continua
    const h1 = await home(mundo.progressoDe(A));
    await passar(10);
    expect(h1.atual.resultado).toMatchObject({ referencia: REF_T, xpGanho: 480 });
    expect(desbloqueiosDaSubida(h1.atual.resultado!).length).toBeGreaterThan(0);
    h1.atual.fechar();
    await h1.desmontar();
    expect(torneiosPendentes.listar()).toEqual([]);

    const h2 = await home(mundo.progressoDe(A));    // outra visita à Home: nada de novo
    await passar(10);
    expect(h2.atual.resultado).toBeNull();
    expect(jaCelebrado(A, REF_T)).toBe(true);
  });

  it("depois da pausa o painel abre UMA vez, os itens ficam vistos e a Home não repete", async () => {
    torneioDeA();
    const p = await podio();
    await passar(PAUSA_DO_PODIO_MS + 100);
    expect(p.atual.subidaAberta).toBe(true);
    expect(itensNovosDeA()).toBe(0);                 // aberto de verdade: itens marcados
    await p.desmontar();
    expect(torneiosPendentes.listar()).toEqual([]);
    const h = await home(mundo.progressoDe(A));
    await passar(10);
    expect(h.atual.resultado).toBeNull();
  });

  it("saindo ANTES de o crédito existir, a Home continua esperando; quando o crédito chega, celebra UMA vez", async () => {
    mundo.entrarComo(A);
    torneiosPendentes.lembrar(T);                    // lembrado durante o torneio
    const p = await podio();
    await passar(1_500);                             // a busca do pódio ainda tenta (esperas de 0, 1, 2, 4 e 8 s)
    expect(p.atual.resultado).toBeNull();
    await p.desmontar();
    expect(torneiosPendentes.listar()).toEqual([T]);

    mundo.creditar({ conta: A, torneio: OUTRA, xp: 30 }); // A já tem saldo, mas o crédito do torneio T ainda não saiu
    const h1 = await home(mundo.progressoDe(A));
    await passar(10);
    expect(h1.atual.resultado).toBeNull();           // Home sem crédito: nada, e SEM apagar a pendência
    expect(h1.atual.buscando).toBe(false);
    expect(torneiosPendentes.listar()).toEqual([T]);
    await h1.desmontar();

    mundo.creditar({ conta: A, torneio: T, xp: 480 }); // o servidor termina de creditar
    const h2 = await home(mundo.progressoDe(A));
    await passar(10);
    expect(h2.atual.resultado).toMatchObject({ referencia: REF_T, xpGanho: 480 });
    h2.atual.fechar();
    await h2.desmontar();
    const h3 = await home(mundo.progressoDe(A));
    await passar(10);
    expect(h3.atual.resultado).toBeNull();
    expect(torneiosPendentes.listar()).toEqual([]);
  });

  it("sair do pódio com a TRAVA ainda pendente (outra aba segurando): a celebração não é queimada", async () => {
    torneioDeA();
    let liberar = () => {};
    travas.registro.atraso = new Promise<void>((ok) => { liberar = ok; });
    const p = await podio();
    await passar(10);                                // crédito lido; a reserva espera a trava
    expect(p.atual.animar).toBe(false);
    await p.desmontar();                             // a pessoa sai nesse intervalo
    liberar();
    await passar(10);
    travas.registro.atraso = null;
    expect(jaCelebrado(A, REF_T)).toBe(false);       // nada foi gasto sem ninguém ver
    expect(torneiosPendentes.listar()).toEqual([T]);
    const h = await home(mundo.progressoDe(A));
    await passar(10);
    expect(h.atual.resultado).toMatchObject({ referencia: REF_T });
  });
});

describe("1b. O RESULTADO É RELIDO ENQUANTO A TRAVA NÃO SAI", () => {
  const tela = (r: ResultadoDoXp | null) => montar(
    (p: { r: ResultadoDoXp | null }) => useCelebracaoDoResultado(p.r, T, "confirmado", torneiosPendentes, true), { r });
  async function resultadoDeA(): Promise<ResultadoDoXp> {
    torneioDeA();
    const p = await podio();
    await passar(10);
    const r = p.atual.resultado!;
    await p.desmontar();
    localStorage.removeItem("king:xp:celebrados"); // começa sem nenhuma reserva
    return r;
  }
  async function comTravaPendente(r: ResultadoDoXp, depois: ResultadoDoXp | null) {
    let liberar = () => {};
    travas.registro.atraso = new Promise<void>((ok) => { liberar = ok; });
    const t = await tela(r);
    await passar(10);
    expect(t.atual.animar).toBe(false);
    await t.atualizar({ r: depois });
    liberar();
    await passar(10);
    travas.registro.atraso = null;
    return t;
  }

  it("o mesmo lançamento em outro objeto: a celebração continua nesta tela, e a reserva fica", async () => {
    const r = await resultadoDeA();
    const t = await comTravaPendente(r, { ...r });
    expect(t.atual).toMatchObject({ animar: true, subidaAberta: true });
    expect(jaCelebrado(A, REF_T)).toBe(true);
  });

  it("outra conta, ou nenhum resultado: nada anima, e a reserva é devolvida", async () => {
    const r = await resultadoDeA();
    for (const depois of [{ ...r, conta: B }, null]) {
      const t = await comTravaPendente(r, depois);
      expect(t.atual.subidaAberta).toBe(false);
      expect(jaCelebrado(A, REF_T)).toBe(false);
      expect(torneiosPendentes.listar()).toContain(T);
      await t.desmontar();
      localStorage.removeItem("king:xp:celebrados");
    }
  });
});

describe("2. A MESMA CONTA EM DUAS ABAS", () => {
  /** O que vem do servidor, sem escrever: nenhuma chamada além de leitura, e o banco igual. */
  const soLeituras = () => mundo.estado.chamadas.every((c) => /^(meuProgresso|creditoDoTorneio|creditoDaPartida|lancamentosDepois)/.test(c));

  it("duas abas no pódio do MESMO torneio: as duas mostram o XP do servidor; só UMA festeja e abre o painel; nada é escrito", async () => {
    torneioDeA();
    const antes = mundo.instantaneo();
    const soltar = mundo.segurar(A, /^creditoDoTorneio/);   // as duas abas leem ao mesmo tempo
    const [x, y] = [await podio(), await podio()];
    soltar();
    await passar(10);
    for (const aba of [x, y]) {
      expect(aba.atual.resultado).toMatchObject({ xpGanho: 480, xpTotal: mundo.saldo(A), conta: A }); // o número é o do servidor
    }
    expect([x.atual.animar, y.atual.animar].filter(Boolean)).toHaveLength(1);
    await passar(PAUSA_DO_PODIO_MS + 100);
    expect([x.atual.subidaAberta, y.atual.subidaAberta].filter(Boolean)).toHaveLength(1);
    expect(travas.registro.pedidos).toBe(2);        // as duas passaram pela trava do navegador
    expect(mundo.instantaneo()).toBe(antes);        // nenhuma aba mexeu em saldo ou lançamento
    expect(mundo.saldo(A)).toBe(480);
    expect(soLeituras()).toBe(true);
    expect(torneiosPendentes.listar()).toEqual([]);
  });

  it("duas abas na Home com a MESMA pendência: o painel aparece em UMA só", async () => {
    torneioDeA();
    const soltar = mundo.segurar(A, /^creditoDoTorneio/);   // as duas abas leem ao mesmo tempo: nenhuma termina antes da outra montar
    const [x, y] = [await home(mundo.progressoDe(A)), await home(mundo.progressoDe(A))];
    soltar();
    await passar(10);
    expect([x.atual.resultado, y.atual.resultado].filter(Boolean)).toHaveLength(1);
    expect((x.atual.resultado ?? y.atual.resultado)).toMatchObject({ referencia: REF_T, xpGanho: 480 });
    expect(soLeituras()).toBe(true);
    expect(mundo.saldo(A)).toBe(480);
  });

  it("uma aba no pódio e outra na Home ao mesmo tempo: o crédito é celebrado em UMA delas", async () => {
    torneioDeA();
    const soltar = mundo.segurar(A, /^creditoDoTorneio/);
    const [p, h] = [await podio(), await home(mundo.progressoDe(A))];
    soltar();
    await passar(10);
    expect([p.atual.animar, h.atual.resultado !== null].filter(Boolean)).toHaveLength(1);
  });

  it("navegador sem a API de travas: a reserva simples ainda impede a repetição entre abas", async () => {
    vi.stubGlobal("navigator", {});
    torneioDeA();
    const soltar = mundo.segurar(A, /^creditoDoTorneio/);
    const [x, y] = [await podio(), await podio()];
    soltar();
    await passar(10);
    expect([x.atual.animar, y.atual.animar].filter(Boolean)).toHaveLength(1);
  });

  it("OUTRA conta no mesmo aparelho não é bloqueada pela celebração de A", async () => {
    torneioDeA();
    mundo.creditar({ conta: B, torneio: OUTRA, xp: 140 });
    const a = await podio();
    await passar(10);
    expect(a.atual.animar).toBe(true);
    mundo.entrarComo(B);
    const b = await podio(OUTRA);
    await passar(10);
    expect(b.atual.animar).toBe(true);
    expect(b.atual.resultado).toMatchObject({ conta: B, xpGanho: 140 });
  });
});

describe("3. TROCA DE CONTA E SAÍDA DA CONTA", () => {
  const entrouB = () => {
    mundo.creditar({ conta: B, partida: "77777777-7777-4777-8777-777777777777", xp: 100 });
    mundo.entrarComo(B);
  };

  it("entrar na conta B: nada de A aparece, a pendência de A fica e a celebração de A não é gasta", async () => {
    torneioDeA();
    entrouB();
    const h = await home(mundo.progressoDe(B));
    await passar(10);
    expect(h.atual.resultado).toBeNull();
    expect(h.atual.buscando).toBe(false);
    expect(torneiosPendentes.listar()).toEqual([T]);
    expect(jaCelebrado(A, REF_T)).toBe(false);
    expect(jaCelebrado(B, REF_T)).toBe(false);
    expect(itensNovosDeA()).toBeGreaterThan(0);      // itens de A intocados
  });

  it("sair da conta (sem sessão): nenhuma consulta, nada na tela, pendência de A intacta; ao voltar para A, celebra UMA vez", async () => {
    torneioDeA();
    mundo.entrarComo(null);
    const h = await home(null);
    await passar(10);
    expect(h.atual.resultado).toBeNull();
    expect(mundo.estado.chamadas).toEqual([]);
    // mesmo com o progresso velho de A ainda na tela, sem sessão o leitor não devolve nada
    await h.atualizar({ progresso: mundo.progressoDe(A), ativo: true });
    await passar(10);
    expect(h.atual.resultado).toBeNull();
    expect(mundo.estado.chamadas).toEqual([]);        // o leitor recusa na porta: sem sessão não há de quem ler
    expect(torneiosPendentes.listar()).toEqual([T]);
    expect(jaCelebrado(A, REF_T)).toBe(false);

    mundo.entrarComo(A);
    await h.atualizar({ progresso: null, ativo: true });
    await h.atualizar({ progresso: mundo.progressoDe(A), ativo: true });
    await passar(10);
    expect(h.atual.resultado).toMatchObject({ referencia: REF_T, xpGanho: 480 });
    h.atual.fechar();
    await h.atualizar({ progresso: null, ativo: true });
    await h.atualizar({ progresso: mundo.progressoDe(A), ativo: true });
    await passar(10);
    expect(h.atual.resultado).toBeNull();            // uma vez só
  });

  it("resposta ATRASADA de A que chega depois da troca para B é descartada; ao voltar para A, celebra UMA vez", async () => {
    torneioDeA();
    const soltar = mundo.segurar(A);
    const h = await home(mundo.progressoDe(A));
    await passar(10);
    expect(h.atual.buscando).toBe(true);             // a leitura de A está em andamento
    entrouB();                                       // troca de conta no meio dela
    await h.atualizar({ progresso: mundo.progressoDe(B), ativo: true });
    await passar(10);
    soltar();                                        // a resposta de A chega, atrasada
    await passar(10);
    expect(h.atual.resultado).toBeNull();            // descartada: nada de A na tela de B
    expect(jaCelebrado(A, REF_T)).toBe(false);
    expect(torneiosPendentes.listar()).toEqual([T]); // e a pendência de A não foi apagada
    expect(itensNovosDeA()).toBeGreaterThan(0);

    mundo.entrarComo(A);
    await h.atualizar({ progresso: mundo.progressoDe(A), ativo: true });
    await passar(10);
    expect(h.atual.resultado).toMatchObject({ conta: A, referencia: REF_T, xpGanho: 480 });
    h.atual.fechar();
    await h.atualizar({ progresso: null, ativo: true });
    await h.atualizar({ progresso: mundo.progressoDe(A), ativo: true });
    await passar(10);
    expect(h.atual.resultado).toBeNull();
  });

  it("a troca na hora de RESERVAR (trava atrasada) não queima a celebração de A nem apaga a pendência", async () => {
    torneioDeA();
    let liberar = () => {};
    travas.registro.atraso = new Promise<void>((ok) => { liberar = ok; });
    const h = await home(mundo.progressoDe(A));
    await passar(10);                                // crédito lido, reserva esperando a trava
    entrouB();
    await h.atualizar({ progresso: mundo.progressoDe(B), ativo: true });
    liberar();
    await passar(10);
    travas.registro.atraso = null;
    expect(h.atual.resultado).toBeNull();
    expect(jaCelebrado(A, REF_T)).toBe(false);       // nada gasto sem ninguém ver
    expect(torneiosPendentes.listar()).toEqual([T]);

    mundo.entrarComo(A);
    await h.atualizar({ progresso: mundo.progressoDe(A), ativo: true });
    await passar(10);
    expect(h.atual.resultado).toMatchObject({ conta: A, referencia: REF_T });
  });

  it("sair da Home (começar uma partida) no meio da leitura: nada aparece e a pendência fica", async () => {
    torneioDeA();
    const soltar = mundo.segurar(A);
    const h = await home(mundo.progressoDe(A));
    await passar(10);
    await h.atualizar({ progresso: mundo.progressoDe(A), ativo: false });
    soltar();
    await passar(10);
    expect(h.atual.resultado).toBeNull();
    expect(torneiosPendentes.listar()).toEqual([T]);
    expect(jaCelebrado(A, REF_T)).toBe(false);
  });
});
