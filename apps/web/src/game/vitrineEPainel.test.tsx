/**
 * A VITRINE DE ITENS JUNTO COM O PAINEL DO NÍVEL (30/11/2026) — a ligação REAL da Home (`useCelebracoesDaHome`:
 * progresso + itens da coroa + crédito que chegou depois + quem aparece primeiro), o leitor real e o armazenamento
 * real dos itens vistos (`king:cosmeticos:celebrados`), sobre o "Supabase" de mentira de `mundoDoXpDeTeste.ts`.
 *   • os dois com itens novos nunca repetem o mesmo item;
 *   • um item só é marcado como visto quando a tela que o mostra ABRE de verdade.
 */
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { criarCosmeticos, paraCelebrar, type ItemId } from "../auth/cosmeticos.js";
import { jaCelebrado, torneiosPendentes } from "./celebracaoDoXp.js";
import { TETO_DA_BUSCA_NA_HOME_MS } from "./useCelebracaoDoXp.js";
import { useCelebracoesDaHome } from "./useVitrineEPainel.js";
import { criarMundo, criarTravas, type MundoDoXp } from "./mundoDoXpDeTeste.js";
import { montarHook, prepararAmbienteDeHook, type HookMontado } from "./rodarHook.js";

class Memoria {
  m = new Map<string, string>();
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, v); }
  removeItem(k: string) { this.m.delete(k); }
}
const A = "11111111-1111-4111-8111-111111111111";
const T = "55555555-5555-4555-8555-555555555555";
const PARTIDA = "77777777-7777-4777-8777-777777777777";
const REF_T = `torneio:${T}`;

let mundo: MundoDoXp;
let desfazer: () => void;
const montados: HookMontado<unknown, never>[] = [];

beforeEach(() => {
  desfazer = prepararAmbienteDeHook();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  (globalThis as { localStorage?: unknown }).localStorage = new Memoria();
  vi.stubGlobal("navigator", { locks: criarTravas().api });
  mundo = criarMundo();
});
afterEach(async () => {
  for (const h of montados.splice(0)) await h.desmontar().catch(() => undefined);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (globalThis as { localStorage?: unknown }).localStorage;
  desfazer();
});

const passar = async (ms = 0): Promise<void> => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
    for (let i = 0; i < 30; i++) await Promise.resolve();
  });
};

/** A coroa, de mentira: nada equipado (o que importa aqui é só a celebração dos itens). */
const itens = criarCosmeticos(async () => ({ meus: async () => ({ data: null, error: null }), equipar: async () => ({ data: null, error: null }) }) as never);

async function abrirHome(bloqueado = false) {
  const h = await montarHook(
    (p: { naHome: boolean; bloqueado: boolean }) => useCelebracoesDaHome(mundo.leitor, itens, p.naHome, p.bloqueado),
    { naHome: true, bloqueado },
  );
  montados.push(h as never);
  await passar(10);
  return h;
}
const ids = (l: readonly { id: ItemId }[]) => l.map((i) => i.id);
/** Os itens do nível 4 que a conta A AINDA não viu. */
const naoVistos = () => ids(paraCelebrar(4, A)).sort();

/**
 * A conta A: 100 XP de uma partida (nível 2, com a Moldura Real que ela nunca viu) e depois o torneio T, +380 XP
 * (nível 4). O painel da subida do torneio lista Vinho Imperial e Baralho Imperial (níveis 3 e 4); a vitrine, pelo
 * nível de agora, teria os três — e só a Moldura Real é "dela".
 */
function contaComPainelEVitrine() {
  mundo.entrarComo(A);
  mundo.creditar({ conta: A, partida: PARTIDA, xp: 100 });
  mundo.creditar({ conta: A, torneio: T, xp: 380 });
  torneiosPendentes.lembrar(T);
}
// Desde 15/12/2026 (decisão definitiva do titular) a Raposa é LIVRE e não é mais item do nível 3; pela progressão Royal a
// Escudeira libera no 2 e o Aprendiz no 3: são CINCO itens novos no nível 4 — a vitrine fica com os do nível 2 (Moldura
// Real e Escudeira) e o painel da subida 2 → 4 com os outros três. O que se protege (nenhum item repetido, marcação só
// quando a tela abre) é o mesmo.
const TRES: ItemId[] = ["avatar-aprendiz", "avatar-escudeira", "baralho-imperial", "mesa-vinho", "moldura-real"];
const DO_PAINEL: ItemId[] = ["avatar-aprendiz", "baralho-imperial", "mesa-vinho"];
const DA_VITRINE: ItemId[] = ["moldura-real", "avatar-escudeira"];

describe("4. A VITRINE DE ITENS JUNTO COM O PAINEL DO NÍVEL", () => {
  it("a base do cenário: 5 itens novos no nível 4; o painel mostra 3 deles e a vitrine, os 2 do nível 2", async () => {
    contaComPainelEVitrine();
    expect(naoVistos()).toEqual(TRES);
    const h = await abrirHome();
    expect(ids(h.atual.vitrinePainel.itensDaVitrine)).toEqual(DA_VITRINE);
    expect(h.atual.vitrinePainel.painel).toBeNull();     // um por vez: a vitrine vai antes
    expect(h.atual.cosmeticos.celebrar).toHaveLength(5);  // o hook de itens enxerga os cinco
  });

  it("NUNCA repetem o mesmo item: o que o painel mostra não aparece na vitrine, nem depois", async () => {
    contaComPainelEVitrine();
    const h = await abrirHome();
    const vistos: ItemId[] = [...ids(h.atual.vitrinePainel.itensDaVitrine)];
    await act(async () => { h.atual.vitrinePainel.dispensarVitrine(); });
    await passar(10);
    expect(h.atual.vitrinePainel.itensDaVitrine).toEqual([]);
    const painel = h.atual.vitrinePainel.painel!;
    expect(painel).toMatchObject({ referencia: REF_T, nivelAntes: 2, nivelDepois: 4 });
    vistos.push(...DO_PAINEL);                            // o painel lista os dois (desbloqueiosDaSubida)
    await act(async () => { h.atual.vitrinePainel.fecharPainel(); });
    await passar(10);
    expect(h.atual.vitrinePainel).toMatchObject({ itensDaVitrine: [], painel: null });
    expect([...vistos].sort()).toEqual(TRES);             // cada item apareceu exatamente uma vez
    expect(new Set(vistos).size).toBe(vistos.length);
    expect(naoVistos()).toEqual([]);
  });

  it("um item só é marcado como visto quando a tela que o mostra ABRE: vitrine marca a dela, painel marca a dele", async () => {
    contaComPainelEVitrine();
    const h = await abrirHome();
    expect(naoVistos()).toEqual(DO_PAINEL);   // a vitrine abriu: só a Moldura Real foi marcada
    await act(async () => { h.atual.vitrinePainel.dispensarVitrine(); });
    await passar(10);
    expect(h.atual.vitrinePainel.painel).not.toBeNull();               // o painel abriu AGORA…
    expect(naoVistos()).toEqual([]);                                   // …e só agora os itens dele ficam vistos
  });

  it("o painel ATRÁS de outra tela (conta, recordes, itens) não gasta os itens: quem fecha o app ainda os vê", async () => {
    contaComPainelEVitrine();
    const h = await abrirHome(true);                                   // alguma tela por cima da Home
    expect(h.atual.vitrinePainel).toMatchObject({ itensDaVitrine: [], painel: null });
    expect(naoVistos()).toEqual(TRES);                                 // nada marcado: nenhuma tela abriu
    await h.desmontar();                                               // a pessoa fecha o app
    const volta = await abrirHome();                                   // próxima abertura
    expect(ids(volta.atual.vitrinePainel.itensDaVitrine).sort()).toEqual(TRES); // vê os três na vitrine
  });

  it("DURANTE a busca do crédito atrasado a vitrine espera, e nada é marcado; passado o teto, a rede travada não a prende", async () => {
    contaComPainelEVitrine();
    const soltar = mundo.segurar(A, /^creditoDoTorneio/);              // o progresso chega; só a busca do crédito demora
    const h = await montarHook(
      (p: { naHome: boolean; bloqueado: boolean }) => useCelebracoesDaHome(mundo.leitor, itens, p.naHome, p.bloqueado),
      { naHome: true, bloqueado: false },
    );
    montados.push(h as never);
    await passar(10);
    expect(h.atual.cosmeticos.celebrar).toHaveLength(5);                // os itens já estão lidos…
    expect(h.atual.vitrinePainel.itensDaVitrine).toEqual([]);          // …mas a vitrine espera a busca
    expect(naoVistos()).toEqual(TRES);                                  // e nada foi marcado
    soltar();
    await passar(10);
    expect(ids(h.atual.vitrinePainel.itensDaVitrine)).toEqual(DA_VITRINE);
    expect(h.atual.vitrinePainel.painel).toBeNull();
  });

  it("o teto da espera (8 s): com a rede travada a vitrine aparece sozinha, com o que o nível de agora liberou", async () => {
    contaComPainelEVitrine();
    mundo.segurar(A, /^creditoDoTorneio/);                              // nunca solta
    const h = await abrirHome();
    expect(h.atual.vitrinePainel.itensDaVitrine).toEqual([]);
    await passar(TETO_DA_BUSCA_NA_HOME_MS + 100);
    expect(ids(h.atual.vitrinePainel.itensDaVitrine).sort()).toEqual(TRES);
  });

  it("sem crédito pendente, a vitrine sozinha mostra cada item UMA vez e a Home seguinte não repete", async () => {
    mundo.entrarComo(A);
    mundo.creditar({ conta: A, partida: PARTIDA, xp: 480 });          // nível 4, sem torneio pendente
    const h = await abrirHome();
    expect(ids(h.atual.vitrinePainel.itensDaVitrine).sort()).toEqual(TRES);
    expect(h.atual.vitrinePainel.painel).toBeNull();
    expect(naoVistos()).toEqual([]);                                   // abriu → marcados
    await h.desmontar();
    const outra = await abrirHome();
    expect(outra.atual.vitrinePainel).toMatchObject({ itensDaVitrine: [], painel: null });
  });

  it("o painel que já abriu e fechou não volta na visita seguinte (a celebração e os itens ficaram vistos)", async () => {
    contaComPainelEVitrine();
    const h = await abrirHome();
    await act(async () => { h.atual.vitrinePainel.dispensarVitrine(); });
    await passar(10);
    await act(async () => { h.atual.vitrinePainel.fecharPainel(); });
    await h.desmontar();
    const outra = await abrirHome();
    expect(outra.atual.vitrinePainel).toMatchObject({ itensDaVitrine: [], painel: null });
    expect(jaCelebrado(A, REF_T)).toBe(true);
    expect(torneiosPendentes.listar()).toEqual([]);
  });
});
