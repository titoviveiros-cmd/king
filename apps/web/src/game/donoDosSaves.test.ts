/**
 * DE QUEM É O JOGO SALVO, no caminho real: identidade configurada, a sessão como o SDK a guarda na web,
 * e, no app (sessão no cofre), o id que o CLIENTE anota — com o SDK de verdade e a rede trocada.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MARCA_DA_CONTA } from "../auth/contaDoAparelho.js";
import {
  clienteCompartilhado, esquecerPortaDeAutenticacao, registrarArmazenamentoDaSessao, sairDeProposito,
} from "../auth/clienteSupabase.js";
import { MARCADOR_DE_SESSAO } from "../auth/sessaoNativa.js";
import { CONTA_DESCONHECIDA, donoDosSaves } from "./donoDosSaves.js";
import { jogosSemConta } from "./recuperacaoDeSaves.js";
import { CHAVE_DO_TORNEIO, gravarTorneio, haTorneioParaContinuar } from "../torneio/persistencia.js";
import { criarTorneio } from "../torneio/orquestrador.js";
import { haPartidaParaContinuar, gravarPartida, PartidaIndividual } from "./partidaIndividual.js";
import { conferirEAplicar } from "./useSalaParaVoltar.js";
import { esquecerRecuperacao, guardarRecuperacao, lerRecuperacao, lerRecuperacaoDaConta, trocarRecuperacao } from "../net/recuperacao.js";
import { torneioParaVoltar } from "../torneio/online/useTorneioParaVoltar.js";
import { gravarPrazoDoServidor, guardarQuemNoTorneio, guardarUltimoTorneio, lerUltimoTorneio } from "../torneio/online/registro.js";

const URL_SUPABASE = "https://abcdefgh.supabase.co";
const CHAVE = "sb-abcdefgh-auth-token";
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");

function sessao(id: string): string {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  return JSON.stringify({
    access_token: [b64({ alg: "HS256", typ: "JWT" }), b64({ sub: id, exp, role: "authenticated" }), "TOKEN-SECRETO"].join("."),
    refresh_token: "RT-SECRETO", token_type: "bearer", expires_in: 3600, expires_at: exp,
    user: { id, aud: "authenticated", is_anonymous: true },
  });
}

let local: Map<string, string>;
beforeEach(() => {
  local = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => local.get(k) ?? null,
    setItem: (k: string, v: string) => { local.set(k, v); },
    removeItem: (k: string) => { local.delete(k); },
  });
  vi.stubEnv("VITE_SUPABASE_URL", URL_SUPABASE);
  vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "chave-publica");
});
afterEach(() => {
  esquecerPortaDeAutenticacao();
  registrarArmazenamentoDaSessao(Promise.resolve(null));
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const nova = () => new PartidaIndividual({ semente: 9, maoInicial: 1, avatar: "sapo", recordes: true });

describe("web: a sessão guardada pelo SDK", () => {
  it("sem sessão, sem dono; trocar de conta troca o que a Home oferece, e voltar traz de volta", () => {
    expect(donoDosSaves()).toBeNull();
    local.set(CHAVE, sessao(A));
    expect(donoDosSaves()).toBe(A);
    gravarPartida(nova(), { substituir: true });
    expect(haPartidaParaContinuar()).toBe(true);
    local.set(CHAVE, sessao(B));
    expect(haPartidaParaContinuar()).toBe(false);
    local.delete(CHAVE);
    expect(haPartidaParaContinuar()).toBe(false);
    local.set(CHAVE, sessao(A));
    expect(haPartidaParaContinuar()).toBe(true);
    // na web, nada além da sessão do próprio SDK leva o token
    for (const [k, v] of local) if (k !== CHAVE) expect(k + v).not.toMatch(/SECRETO/);
  });

  it("jogos de antes da conta: continuam de quem joga SEM conta; com conta, só por escolha, um de cada vez", () => {
    gravarPartida(nova(), { substituir: true });
    gravarTorneio(criarTorneio("copa32", 5, "leao"));
    expect([haPartidaParaContinuar(), haTorneioParaContinuar()]).toEqual([true, true]);
    expect(jogosSemConta(() => {})).toEqual({}); // sem conta não há o que recuperar

    local.set(CHAVE, sessao(A));
    expect([haPartidaParaContinuar(), haTorneioParaContinuar()]).toEqual([false, false]);
    let redesenhos = 0;
    const da = jogosSemConta(() => { redesenhos++; });
    expect([da.individual?.descricao, da.torneio?.descricao]).toEqual([
      "uma partida individual na mão 1 de 10", "um mini-torneio de 32 participantes",
    ]);
    const deB = (() => { local.set(CHAVE, sessao(B)); return jogosSemConta(() => {}); })();
    expect(da.individual!.onRecuperar()).toBe(false); // a conta mudou depois da pergunta
    local.set(CHAVE, sessao(A));
    expect(da.individual!.onRecuperar()).toBe(true);
    expect([redesenhos, haPartidaParaContinuar(), haTorneioParaContinuar()]).toEqual([1, true, false]);
    expect(local.has(CHAVE_DO_TORNEIO)).toBe(true);
    expect(jogosSemConta(() => {}).individual).toBeNull();

    local.set(CHAVE, sessao(B));
    expect(deB.individual!.onRecuperar()).toBe(false); // já é de A
    expect([haPartidaParaContinuar(), jogosSemConta(() => {}).individual ?? null]).toEqual([false, null]);
  });

  it("sessão que não dá para entender = conta DESCONHECIDA: não vê o jogo sem dono, nem grava por cima", () => {
    gravarPartida(nova(), { substituir: true });
    const antes = new Map(local);
    local.set(CHAVE, "{formato novo do SDK");
    expect(donoDosSaves()).toBe(CONTA_DESCONHECIDA);
    expect([haPartidaParaContinuar(), gravarPartida(nova(), { substituir: true }), jogosSemConta(() => {})]).toEqual([false, false, {}]);
    local.delete(CHAVE);
    expect(new Map(local)).toEqual(antes);
  });

  it("sem identidade nesta publicação, a chave é a de sempre", () => {
    vi.stubEnv("VITE_SUPABASE_URL", "");
    local.set(CHAVE, sessao(A));
    expect(donoDosSaves()).toBeNull();
  });
});

describe("app: a sessão mora no cofre", () => {
  const cofre = (inicial: string) => {
    const guardado = new Map([[CHAVE, inicial]]);
    registrarArmazenamentoDaSessao(Promise.resolve({
      getItem: async (k: string) => guardado.get(k) ?? null,
      setItem: async (k: string, v: string) => { guardado.set(k, v); },
      removeItem: async (k: string) => { guardado.delete(k); },
    }));
  };

  it("o cliente anota o ID (nunca o token), e a saída o apaga", async () => {
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 200 }));
    cofre(sessao(A));
    local.set(MARCADOR_DE_SESSAO, "1");
    expect(donoDosSaves()).toBe(CONTA_DESCONHECIDA); // antes de o cliente abrir a sessão
    const c = (await clienteCompartilhado({ url: URL_SUPABASE, anonKey: "chave-publica" }))!;
    await c.auth.getSession();
    await vi.waitFor(() => expect(local.get(MARCA_DA_CONTA)).toBe(A));
    expect(donoDosSaves()).toBe(A);
    for (const [k, v] of local) expect(k + v).not.toMatch(/SECRETO/);
    await sairDeProposito(() => c.auth.signOut({ scope: "local" }));
    await vi.waitFor(() => expect(local.has(MARCA_DA_CONTA)).toBe(false));
  });

  it("sem o marcador de sessão, um id antigo não vale", () => {
    local.set(MARCA_DA_CONTA, A);
    expect(donoDosSaves()).toBeNull();
    local.set(MARCADOR_DE_SESSAO, "1");
    expect(donoDosSaves()).toBe(A);
    local.set(MARCA_DA_CONTA, "lixo");
    expect(donoDosSaves()).toBe(CONTA_DESCONHECIDA);
  });
});

describe("as voltas ONLINE da Home (01/12/2026): cada conta só vê as dela, e nada é apagado", () => {
  const entrar = (id: string | null) => { if (id) local.set(CHAVE, sessao(id)); else local.delete(CHAVE); };
  const entrarNosDois = () => {
    guardarRecuperacao("0315:t1");
    guardarUltimoTorneio("123456");
    guardarQuemNoTorneio("123456", { nick: "Ana", avatar: "coruja" });
  };
  const visiveis = () => [lerRecuperacaoDaConta(), torneioParaVoltar()?.codigo ?? null];

  it("a outra conta, ou ninguém, não vê nem pergunta ao servidor; a dona reencontra as duas", async () => {
    entrar(A);
    entrarNosDois();
    expect(visiveis()).toEqual(["0315:t1", "123456"]);
    for (const outra of [B, null]) {
      entrar(outra);
      expect(visiveis()).toEqual([null, null]);
      const conferir = vi.fn(async () => "encerrada" as const);
      expect(await conferirEAplicar(conferir)).toBe(false);
      expect(conferir, "perguntou pela sala de outra conta").not.toHaveBeenCalled();
      expect(lerRecuperacao(), "apagou a volta de outra conta").toBe("0315:t1");
    }
    local.set(CHAVE, "sessão ilegível"); // há sessão, mas não se sabe de quem
    expect(visiveis()).toEqual([null, null]);
    entrar(A);
    expect(visiveis()).toEqual(["0315:t1", "123456"]);
    expect([...local.values()].join(), "nenhum token fica na marca").not.toMatch(/"dono":"[^"]*SECRETO/);
  });

  it("a credencial renovada e o prazo novo continuam da mesma conta; uma entrada nova passa a ser de quem entrou", () => {
    entrar(A);
    entrarNosDois();
    entrar(null); // a sessão se perdeu no meio da partida
    expect(trocarRecuperacao("0315:t1", "0315:t2")).toBe(true);
    gravarPrazoDoServidor("123456", 120_000);
    expect(visiveis()).toEqual([null, null]);
    entrar(A);
    expect(visiveis()).toEqual(["0315:t2", "123456"]);
    entrar(B);
    entrarNosDois(); // o mesmo torneio e a mesma sala, agora por outra conta
    expect(visiveis()).toEqual(["0315:t1", "123456"]);
    entrar(A);
    expect(visiveis()).toEqual([null, null]);
    esquecerRecuperacao();
    expect([...local.keys()].filter((k) => k.startsWith("king:recovery"))).toEqual([]);
  });

  it("referência de versão anterior, sem conta anotada, continua valendo: ninguém perde a volta ao atualizar", () => {
    entrar(A);
    guardarRecuperacao("0777:antiga-da-a");
    local.set("king:recovery", "0315:de-aba-antiga"); // a marca que sobrou é de OUTRA credencial
    local.set("king:torneio-online", JSON.stringify({ codigo: "654321", vistoEm: Date.now() }));
    entrar(B);
    expect(lerRecuperacaoDaConta()).toBe("0315:de-aba-antiga");
    expect(lerUltimoTorneio()).toBe("654321");
  });
});
