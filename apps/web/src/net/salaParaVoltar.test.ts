/**
 * A CONFERÊNCIA DA VOLTA. O que se cobra: ela nunca pergunta enquanto alguém está numa sala (a pergunta derruba
 * a conexão viva), só o "não" do próprio jogo apaga a referência, e nenhuma falha impede de jogar ou de voltar.
 */
import { describe, expect, it, vi } from "vitest";
import {
  conferirVolta, ocuparSala, pegarAVezDaVolta, PRAZO_DA_CONFERENCIA_MS, voltaRecusadaDeVez, type Travas,
} from "./salaParaVoltar.js";

/** As travas do navegador, no essencial: compartilhadas convivem; a exclusiva espera, ou é recusada com `ifAvailable`. */
function travasFalsas() {
  let compartilhadas = 0;
  let exclusiva = false;
  let fila: (() => void)[] = [];
  const andar = () => { const f = fila; fila = []; for (const x of f) x(); };
  const t: Travas = {
    async request(_nome, o, fn) {
      const livre = () => (o.mode === "shared" ? !exclusiva : !exclusiva && compartilhadas === 0);
      if (!livre() && o.ifAvailable) return fn(null);
      while (!livre()) await new Promise<void>((ok) => { fila.push(ok); });
      if (o.mode === "shared") compartilhadas++; else exclusiva = true;
      try { return await fn({}); } finally {
        if (o.mode === "shared") compartilhadas--; else exclusiva = false;
        andar();
      }
    },
  };
  return { t, ocupadas: () => compartilhadas };
}
const resposta = (ok: boolean, corpo: unknown) =>
  vi.fn(async () => ({ ok, json: async () => corpo }) as unknown as Response) as unknown as typeof fetch & ReturnType<typeof vi.fn>;

describe("voltaRecusadaDeVez: só o não do próprio jogo", () => {
  it("sala encerrada e credencial vencida, no corpo da resposta e no erro do SDK", () => {
    expect(voltaRecusadaDeVez({ code: 522, error: 'room "0315" has been disposed.' })).toBe(true);
    expect(voltaRecusadaDeVez({ code: 524, error: "reconnection token invalid or expired." })).toBe(true);
    expect(voltaRecusadaDeVez(Object.assign(new Error("reconnection token invalid or expired."), { code: 524 }))).toBe(true);
  });
  it("sala só trancada, erro de rede, proxy, recusa da sala ou nada: não", () => {
    for (const e of [
      { code: 522, error: 'room "0315" is locked' }, { code: 522 }, { code: 524, error: "A timeout occurred" },
      { code: 4002, error: "has been disposed" }, { code: "522", error: "has been disposed" },
      new TypeError("Failed to fetch"), null, undefined, "522", {},
    ]) expect(voltaRecusadaDeVez(e), JSON.stringify(e)).toBe(false);
  });
});

describe("conferirVolta", () => {
  const URL_DO_SERVIDOR = "wss://jogo.exemplo/";
  it("pergunta pela rota da volta, com a credencial no CORPO (nunca no endereço)", async () => {
    const buscar = resposta(true, { sessionId: "abc" });
    expect(await conferirVolta(URL_DO_SERVIDOR, "0315:segredo:com:dois", travasFalsas().t, buscar)).toBe("valida");
    const [url, opcoes] = buscar.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://jogo.exemplo/matchmake/reconnect/0315");
    expect(url).not.toContain("segredo");
    expect(JSON.parse(String(opcoes.body))).toEqual({ reconnectionToken: "segredo:com:dois" });
  });

  it("encerrada só quando o jogo diz que a SALA acabou; credencial vencida (o lugar pode estar guardado) e o resto são incertas", async () => {
    const com = (ok: boolean, corpo: unknown) => conferirVolta(URL_DO_SERVIDOR, "0315:t", travasFalsas().t, resposta(ok, corpo));
    expect(await com(false, { code: 524, error: "reconnection token invalid or expired." })).toBe("incerta");
    expect(await com(false, { code: 522, error: 'room "0315" has been disposed.' })).toBe("encerrada");
    expect(await com(false, { code: 500, error: "x" })).toBe("incerta");
    expect(await com(true, {})).toBe("incerta");
    const semJson = (async () => ({ ok: false, json: async () => { throw new SyntaxError("<html>"); } })) as unknown as typeof fetch;
    expect(await conferirVolta(URL_DO_SERVIDOR, "0315:t", travasFalsas().t, semJson)).toBe("incerta");
    const semRede = (async () => { throw new TypeError("Failed to fetch"); }) as unknown as typeof fetch;
    expect(await conferirVolta(URL_DO_SERVIDOR, "0315:t", travasFalsas().t, semRede)).toBe("incerta");
  });

  it("COM ALGUÉM NUMA SALA, NÃO PERGUNTA: perguntar derrubaria a conexão dessa aba", async () => {
    const { t } = travasFalsas();
    const soltar = await ocuparSala(t);
    const buscar = resposta(false, { code: 522, error: 'room "0315" has been disposed.' });
    expect(await conferirVolta(URL_DO_SERVIDOR, "0315:t", t, buscar)).toBe("incerta");
    expect(buscar).not.toHaveBeenCalled();
    soltar();
    await new Promise((ok) => setTimeout(ok, 0));
    expect(await conferirVolta(URL_DO_SERVIDOR, "0315:t", t, buscar)).toBe("encerrada");
  });

  it("com DUAS abas em sala, basta uma para a pergunta não sair", async () => {
    const { t } = travasFalsas();
    const a = await ocuparSala(t);
    const b = await ocuparSala(t);
    a();
    await new Promise((ok) => setTimeout(ok, 0));
    const buscar = resposta(true, { sessionId: "x" });
    expect(await conferirVolta(URL_DO_SERVIDOR, "0315:t", t, buscar)).toBe("incerta");
    b();
    await new Promise((ok) => setTimeout(ok, 0));
    expect(await conferirVolta(URL_DO_SERVIDOR, "0315:t", t, buscar)).toBe("valida");
  });

  it("quem entra numa sala ESPERA a pergunta em curso terminar", async () => {
    const { t, ocupadas } = travasFalsas();
    let responder: (r: Response) => void = () => {};
    const buscar = (() => new Promise<Response>((ok) => { responder = ok; })) as unknown as typeof fetch;
    const pergunta = conferirVolta(URL_DO_SERVIDOR, "0315:t", t, buscar);
    await new Promise((ok) => setTimeout(ok, 0));
    let entrou = false;
    const entrada = ocuparSala(t).then((s) => { entrou = true; return s; });
    await new Promise((ok) => setTimeout(ok, 5));
    expect(entrou).toBe(false);
    responder({ ok: true, json: async () => ({ sessionId: "x" }) } as unknown as Response);
    expect(await pergunta).toBe("valida");
    (await entrada)();
    await new Promise((ok) => setTimeout(ok, 0));
    expect(ocupadas()).toBe(0);
  });

  it("a pergunta tem prazo: sem resposta, vira incerta e solta a trava", async () => {
    vi.useFakeTimers();
    try {
      const { t } = travasFalsas();
      const buscar = ((_u: string, o: RequestInit) => new Promise((_ok, falha) => {
        o.signal!.addEventListener("abort", () => falha(new DOMException("cortado", "AbortError")));
      })) as unknown as typeof fetch;
      const p = conferirVolta(URL_DO_SERVIDOR, "0315:t", t, buscar);
      await vi.advanceTimersByTimeAsync(PRAZO_DA_CONFERENCIA_MS + 1);
      expect(await p).toBe("incerta");
      const soltar = await ocuparSala(t);
      soltar();
    } finally { vi.useRealTimers(); }
  });

  it("sem travas no navegador, ou com credencial torta: nada é perguntado", async () => {
    const buscar = resposta(true, { sessionId: "x" });
    expect(await conferirVolta(URL_DO_SERVIDOR, "0315:t", null, buscar)).toBe("incerta");
    for (const c of ["", "semdois", ":t", "0315:", "../x:t", "a/b:t", "a?b:t"]) {
      expect(await conferirVolta(URL_DO_SERVIDOR, c, travasFalsas().t, buscar), c).toBe("incerta");
    }
    expect(buscar).not.toHaveBeenCalled();
  });
});

describe("pegarAVezDaVolta: uma volta por vez", () => {
  it("a segunda espera a primeira terminar de verdade", async () => {
    const { t } = travasFalsas();
    const primeira = await pegarAVezDaVolta(1_000, t);
    let chegou = false;
    const segunda = pegarAVezDaVolta(1_000, t).then((s) => { chegou = true; return s; });
    await new Promise((ok) => setTimeout(ok, 10));
    expect(chegou).toBe(false);
    primeira!();
    (await segunda)!();
  });
  it("sem a vez no prazo, devolve null; e não fica com ela quando chegar depois", async () => {
    const { t } = travasFalsas();
    const primeira = await pegarAVezDaVolta(1_000, t);
    expect(await pegarAVezDaVolta(5, t)).toBeNull();
    primeira!();
    await new Promise((ok) => setTimeout(ok, 0));
    (await pegarAVezDaVolta(100, t))!();
  });
  it("sem a API, a fila vale nesta aba; com a API falhando, voltar continua possível", async () => {
    const quebrada: Travas = { request: () => Promise.reject(new Error("recusada")) };
    expect(await pegarAVezDaVolta(100, quebrada)).toBeTypeOf("function");
  });
});

describe("ocuparSala nunca impede de jogar", () => {
  it("sem a API, ou com ela falhando, segue na hora", async () => {
    (await ocuparSala(null))();
    const quebrada: Travas = { request: () => Promise.reject(new Error("recusada")) };
    (await ocuparSala(quebrada))();
  });
  it("com a trava presa, segue depois do prazo", async () => {
    vi.useFakeTimers();
    try {
      const presa: Travas = { request: () => new Promise(() => {}) };
      const p = ocuparSala(presa);
      await vi.advanceTimersByTimeAsync(PRAZO_DA_CONFERENCIA_MS + 501);
      expect(typeof (await p)).toBe("function");
    } finally { vi.useRealTimers(); }
  });
});
