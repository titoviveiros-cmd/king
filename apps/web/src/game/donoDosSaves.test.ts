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
import { donoDosSaves } from "./donoDosSaves.js";
import { haPartidaParaContinuar, gravarPartida, PartidaIndividual } from "./partidaIndividual.js";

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
    expect(donoDosSaves()).toBeNull(); // antes de o cliente abrir a sessão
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
    expect(donoDosSaves()).toBeNull();
  });
});
