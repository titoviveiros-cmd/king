/**
 * IDENTIFICAR A CONTA ANTES DE SALVAR O MINI-TORNEIO (D1 do Android, 30/11/2026).
 *
 * Duas camadas: as PORTAS trocadas por dublês (cofre lento, vazio, com erro, que nunca responde; conta que
 * aparece depois; troca de conta durante a espera; sem login) e o CAMINHO REAL (identidade configurada,
 * localStorage, o cofre registrado no cliente), no mesmo molde de `donoDosSaves.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MARCA_DA_CONTA } from "../auth/contaDoAparelho.js";
import { esquecerPortaDeAutenticacao, registrarArmazenamentoDaSessao, sessaoDoAparelhoPronta } from "../auth/clienteSupabase.js";
import { MARCADOR_DE_SESSAO, type ArmazenamentoDaSessao } from "../auth/sessaoNativa.js";
import { CONTA_DESCONHECIDA, donoDosSaves } from "./donoDosSaves.js";
import {
  contaJaIdentificada, identificarConta, identificarContaDaHome, type PortasDaIdentificacao,
} from "./identificarConta.js";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
function sessao(id: string): string {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  return JSON.stringify({
    access_token: [b64({ alg: "HS256" }), b64({ sub: id, exp }), "TOKEN-SECRETO"].join("."),
    refresh_token: "RT-SECRETO", expires_at: exp, user: { id },
  });
}
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Um aparelho de mentira: o que o cliente anota (marcador, id), o cofre e o estado do arranque. */
function aparelho(opcoes: {
  marcador?: boolean; id?: string | null; sessaoPronta?: boolean;
  cofre?: () => Promise<string | null>;
}) {
  const e = { marcador: opcoes.marcador ?? true, id: opcoes.id ?? null, pronta: opcoes.sessaoPronta ?? true, anotacoes: [] as string[], leituras: 0 };
  const cofre: ArmazenamentoDaSessao = {
    getItem: async () => { e.leituras++; return opcoes.cofre ? opcoes.cofre() : null; },
    setItem: async () => {}, removeItem: async () => {},
  };
  const portas: PortasDaIdentificacao = {
    dono: () => (!e.marcador ? null : e.id ?? CONTA_DESCONHECIDA),
    sessaoPronta: () => e.pronta,
    aguardarSessao: async () => cofre,
    chaveDaSessao: () => "sb-abcdefgh-auth-token",
    marcadorAceso: () => e.marcador,
    anotar: (id) => { e.anotacoes.push(id); e.id = id; },
    agora: () => Date.now(),
    dormir: esperar,
  };
  return { e, portas };
}

describe("a conta já é conhecida: nada de espera", () => {
  it("web, ou conta já anotada: pronta no mesmo quadro, sem tocar no cofre", async () => {
    const { e, portas } = aparelho({ id: A, cofre: async () => { throw new Error("não devia ler"); } });
    expect(contaJaIdentificada(portas)).toEqual({ tipo: "pronta", dono: A });
    expect(await identificarConta(portas, 100)).toEqual({ tipo: "pronta", dono: A });
    expect(e.leituras).toBe(0);
  });

  it("SEM LOGIN de verdade (sem marcador, arranque terminado): pronta com dono nulo, sem esperar nem confundir com conta desconhecida", async () => {
    const { e, portas } = aparelho({ marcador: false, cofre: async () => { throw new Error("não devia ler"); } });
    expect(contaJaIdentificada(portas)).toEqual({ tipo: "pronta", dono: null });
    const t0 = Date.now();
    expect(await identificarConta(portas, 3000)).toEqual({ tipo: "pronta", dono: null });
    expect(Date.now() - t0).toBeLessThan(100);
    expect([e.leituras, e.anotacoes]).toEqual([0, []]);
  });
});

describe("a conta ainda não foi anotada (primeiro uso depois de atualizar)", () => {
  it("cofre RÁPIDO: lê o id, anota e devolve a conta (e só então)", async () => {
    const { e, portas } = aparelho({ cofre: async () => sessao(A) });
    expect(contaJaIdentificada(portas)).toBeNull();
    expect(await identificarConta(portas, 1000)).toEqual({ tipo: "pronta", dono: A });
    expect(e.anotacoes).toEqual([A]);
  });

  it("cofre LENTO (mas dentro do prazo): espera e devolve a conta", async () => {
    const { portas } = aparelho({ cofre: async () => { await esperar(120); return sessao(A); } });
    expect(await identificarConta(portas, 1500)).toEqual({ tipo: "pronta", dono: A });
  });

  it("cofre que NUNCA responde: 'demorou' no prazo, sem pendurar", async () => {
    const { e, portas } = aparelho({ cofre: () => new Promise(() => {}) });
    const t0 = Date.now();
    expect(await identificarConta(portas, 200)).toEqual({ tipo: "indisponivel", motivo: "demorou" });
    expect(Date.now() - t0).toBeLessThan(600);
    expect(e.anotacoes).toEqual([]);
  });

  it("cofre VAZIO (marcador aceso, sessão sumiu): 'sem-sessao'; nada é anotado", async () => {
    const { e, portas } = aparelho({ cofre: async () => null });
    expect(await identificarConta(portas, 200)).toEqual({ tipo: "indisponivel", motivo: "sem-sessao" });
    expect(e.anotacoes).toEqual([]);
  });

  it("sessão ILEGÍVEL no cofre: também 'sem-sessao' (nunca inventa um id)", async () => {
    const { e, portas } = aparelho({ cofre: async () => "{formato novo" });
    expect(await identificarConta(portas, 200)).toEqual({ tipo: "indisponivel", motivo: "sem-sessao" });
    expect(e.anotacoes).toEqual([]);
  });

  it("cofre com ERRO: 'erro'", async () => {
    const { e, portas } = aparelho({ cofre: async () => { throw new Error("keystore"); } });
    expect(await identificarConta(portas, 200)).toEqual({ tipo: "indisponivel", motivo: "erro" });
    expect(e.anotacoes).toEqual([]);
  });

  it("cofre com erro NA PRIMEIRA leitura e certo na seguinte: a espera se recupera", async () => {
    let n = 0;
    const { portas } = aparelho({ cofre: async () => { if (n++ === 0) throw new Error("transitório"); return sessao(A); } });
    expect(await identificarConta(portas, 1500)).toEqual({ tipo: "pronta", dono: A });
  });

  it("a conta APARECE DEPOIS (o cliente anota por conta própria no meio da espera): vale ela", async () => {
    const { e, portas } = aparelho({ cofre: async () => null });
    setTimeout(() => { e.id = A; }, 120);
    expect(await identificarConta(portas, 1500)).toEqual({ tipo: "pronta", dono: A });
    expect(e.anotacoes).toEqual([]); // este código não anotou nada: a conta veio de fora
  });

  it("TROCA DE CONTA durante a espera: o id lido do cofre NÃO sobrescreve o que outra conta anotou antes", async () => {
    const { e, portas } = aparelho({ cofre: async () => { await esperar(150); return sessao(A); } });
    setTimeout(() => { e.id = B; }, 50); // o cliente anotou B enquanto o cofre ainda respondia A
    expect(await identificarConta(portas, 1500)).toEqual({ tipo: "pronta", dono: B });
    expect(e.anotacoes).toEqual([]);
    expect(e.id).toBe(B);
  });

  it("a pessoa SAIU da conta durante a espera: o marcador apaga, vira sem login e o id velho não é anotado", async () => {
    const { e, portas } = aparelho({ cofre: async () => { await esperar(100); return sessao(A); } });
    setTimeout(() => { e.marcador = false; }, 30);
    expect(await identificarConta(portas, 1500)).toEqual({ tipo: "pronta", dono: null });
    expect(e.anotacoes).toEqual([]);
  });

  it("sem o marcador de sessão, o id lido do cofre nunca é anotado (só o marcador autoriza)", async () => {
    const { e, portas } = aparelho({ marcador: true, cofre: async () => sessao(A) });
    portas.marcadorAceso = () => false;
    expect((await identificarConta(portas, 150)).tipo).toBe("indisponivel");
    expect(e.anotacoes).toEqual([]);
  });
});

describe("o arranque do app ainda decide onde a sessão mora", () => {
  it("sem marcador AINDA (arranque lento) NÃO é 'sem login': espera o arranque e só então decide", async () => {
    const { e, portas } = aparelho({ marcador: false, sessaoPronta: false, cofre: async () => sessao(A) });
    expect(contaJaIdentificada(portas)).toBeNull();
    setTimeout(() => { e.marcador = true; e.pronta = true; }, 100); // o arranque acende o marcador e termina
    expect(await identificarConta(portas, 1500)).toEqual({ tipo: "pronta", dono: A });
  });

  it("o arranque termina e confirma que NÃO há sessão: aí sim, sem login", async () => {
    const { e, portas } = aparelho({ marcador: false, sessaoPronta: false });
    setTimeout(() => { e.pronta = true; }, 80);
    expect(await identificarConta(portas, 1500)).toEqual({ tipo: "pronta", dono: null });
  });

  it("o arranque nunca termina: 'demorou' (não decide sem login por falta de resposta)", async () => {
    const { portas } = aparelho({ marcador: false, sessaoPronta: false });
    portas.aguardarSessao = () => new Promise(() => {});
    expect(await identificarConta(portas, 150)).toEqual({ tipo: "indisponivel", motivo: "demorou" });
  });
});

describe("caminho real: identidade configurada, localStorage e o cofre registrado no cliente", () => {
  const URL_SUPABASE = "https://abcdefgh.supabase.co";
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
  const cofre = (valor: () => Promise<string | null>) => registrarArmazenamentoDaSessao(Promise.resolve({
    getItem: valor, setItem: async () => {}, removeItem: async () => {},
  }));

  it("lê o id do cofre, anota SÓ o id (nunca o token) e a conta passa a ser conhecida", async () => {
    cofre(async () => sessao(A));
    local.set(MARCADOR_DE_SESSAO, "1");
    await vi.waitFor(() => expect(sessaoDoAparelhoPronta()).toBe(true));
    expect(donoDosSaves()).toBe(CONTA_DESCONHECIDA);
    expect(await identificarConta(undefined, 1500)).toEqual({ tipo: "pronta", dono: A });
    expect(local.get(MARCA_DA_CONTA)).toBe(A);
    expect(donoDosSaves()).toBe(A);
    for (const [k, v] of local) expect(k + v).not.toMatch(/SECRETO/);
  });

  it("sem login: nada de marcador, nada para ler: pronta com dono nulo", async () => {
    cofre(async () => { throw new Error("não devia ler"); });
    await vi.waitFor(() => expect(sessaoDoAparelhoPronta()).toBe(true));
    expect(await identificarConta(undefined, 500)).toEqual({ tipo: "pronta", dono: null });
  });

  it("cofre pendente no arranque: 'pronta' só depois; antes disso o app NÃO se declara sem login", async () => {
    let liberar!: (a: ArmazenamentoDaSessao) => void;
    registrarArmazenamentoDaSessao(new Promise<ArmazenamentoDaSessao>((r) => { liberar = r; }));
    expect(sessaoDoAparelhoPronta()).toBe(false);
    expect(contaJaIdentificada()).toBeNull();
    const resposta = identificarConta(undefined, 1500);
    local.set(MARCADOR_DE_SESSAO, "1");
    liberar({ getItem: async () => sessao(B), setItem: async () => {}, removeItem: async () => {} });
    expect(await resposta).toEqual({ tipo: "pronta", dono: B });
  });

  it("a Home só é avisada quando a conta é identificada; com a conta já conhecida, não faz nada", async () => {
    cofre(async () => sessao(A));
    local.set(MARCADOR_DE_SESSAO, "1");
    await vi.waitFor(() => expect(sessaoDoAparelhoPronta()).toBe(true));
    const aviso = vi.fn();
    const cancelar = identificarContaDaHome(aviso);
    await vi.waitFor(() => expect(aviso).toHaveBeenCalledTimes(1));
    cancelar();
    const outro = vi.fn();
    identificarContaDaHome(outro)();
    await esperar(30);
    expect(outro).not.toHaveBeenCalled();
  });
});
