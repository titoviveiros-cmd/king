// A LEITURA do estado do torneio online: o cliente só transforma e pergunta — nunca classifica.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { contagem, lerEstadoDoTorneio, mesaAtual, minhaSituacao, nomeDaMesaOnline, passou, type EstadoDoTorneio } from "./estado.js";
import { ChaveOnline } from "./ModoTorneioOnline.js";
import { provedorDeTeste } from "./provedorDeTeste.js";

const P = (id: number, humano = false, extra: Record<string, unknown> = {}) => ({
  id, nome: humano ? `Humano ${id}` : `Bot ${id}`, avatar: "leao", humano, conectado: true, confirmado: true,
  anfitriao: id === 0, eliminado: false, ...extra,
});

/** Um estado "como o Colyseus entrega": listas com `toArray`. */
const comoSchema = <T,>(xs: T[]) => ({ toArray: () => xs });

function estado(extra: Partial<Record<string, unknown>> = {}): EstadoDoTorneio {
  const bruto = {
    codigo: "123456", formato: "mini16", status: "andamento", fase: 1, totalFases: 3, capacidade: 16, campeao: -1, motivo: "",
    participantes: comoSchema(Array.from({ length: 16 }, (_, i) => P(i, i < 2))),
    mesas: comoSchema([
      { id: "f0m0", fase: 0, indice: 0, assentos: comoSchema([0, 4, 5, 6]), estado: "encerrada", ordem: comoSchema([4, 0, 5, 6]), pontos: comoSchema([10, 50, -30, -30]), desempates: comoSchema([]) },
      { id: "f0m1", fase: 0, indice: 1, assentos: comoSchema([1, 7, 8, 9]), estado: "encerrada", ordem: comoSchema([7, 8, 1, 9]), pontos: comoSchema([-100, 60, 40, 0]), desempates: comoSchema(["1,9,negativas"]) },
      { id: "f1m0", fase: 1, indice: 0, assentos: comoSchema([4, 8, 7, 0]), estado: "jogando", ordem: comoSchema([]), pontos: comoSchema([]), desempates: comoSchema([]) },
    ]),
    ...extra,
  };
  return lerEstadoDoTorneio(bruto)!;
}

describe("leitura do estado", () => {
  it("formato desconhecido não vira estado", () => {
    expect(lerEstadoDoTorneio({ formato: "mini64" })).toBeNull();
    expect(lerEstadoDoTorneio(null)).toBeNull();
  });

  it("lê listas do Colyseus, desempates e o campeão ausente", () => {
    const e = estado();
    expect(e.participantes).toHaveLength(16);
    expect(e.mesas[1].desempates).toEqual([{ acima: 1, abaixo: 9, criterio: "negativas" }]);
    expect(e.campeao).toBeNull();
    expect(contagem(e)).toEqual({ humanos: 2, bots: 14 });
  });

  it("situação de cada humano vem SÓ do que o servidor decidiu", () => {
    const e = estado();
    expect(minhaSituacao(e, 0)).toMatchObject({ tipo: "jogando", mesa: { id: "f1m0" } });
    expect(minhaSituacao(e, 1)).toEqual({ tipo: "eliminado", fase: 0 });
    expect(passou(e, e.mesas[0], 0)).toBe(true);
    expect(mesaAtual(e, 1)).toBeUndefined();
    expect(nomeDaMesaOnline(e, e.mesas[2])).toBe("Semifinal 1");
    expect(nomeDaMesaOnline(e, { fase: 2, indice: 0 })).toBe("Final");
  });

  it("campeão, encerrado e interrompido", () => {
    expect(minhaSituacao(estado({ status: "encerrado", campeao: 0 }), 0)).toEqual({ tipo: "campeao" });
    expect(minhaSituacao(estado({ status: "encerrado", campeao: 4 }), 0)).toEqual({ tipo: "encerrado" });
    expect(minhaSituacao(estado({ status: "interrompido", motivo: "tempo" }), 0)).toEqual({ tipo: "interrompido", motivo: "tempo" });
  });

  it("no lobby, a contagem é de CONFIRMADOS", () => {
    const e = lerEstadoDoTorneio({
      codigo: "1", formato: "copa32", status: "lobby", fase: 0, capacidade: 32, campeao: -1,
      participantes: [P(0, true), P(1, true, { confirmado: false }), P(2, true)], mesas: [],
    })!;
    expect(contagem(e)).toEqual({ humanos: 2, bots: 30 });
    expect(minhaSituacao(e, 0)).toEqual({ tipo: "lobby" });
  });
});

describe("a chave ao vivo", () => {
  it("mostra todas as fases, vagas a definir, quem passou e quem é bot", () => {
    const html = renderToStaticMarkup(<ChaveOnline e={estado()} eu={0} />);
    expect(html.match(/class="tn-col"/g)).toHaveLength(3);
    expect(html).toContain("a definir"); // a final ainda não existe
    expect(html).toContain("em jogo");
    expect(html).toContain("tn-meu-caminho");
    expect(html.match(/aria-label="avança"/g)).toHaveLength(4);
    expect(html).toContain(" bot");
  });
});

describe("provedor de teste", () => {
  it("não existe fora do build de ponta a ponta", () => {
    expect(provedorDeTeste()).toBeNull();
  });
});

describe("interruptor de publicação", () => {
  it("sem VITE_KING_TORNEIO_ONLINE=1 o botão não existe — nem com Supabase configurado", async () => {
    const { torneioOnlineLigado } = await import("./disponibilidade.js");
    expect(torneioOnlineLigado({}, true)).toBe(false);
    expect(torneioOnlineLigado({ VITE_KING_TORNEIO_ONLINE: "0" }, true)).toBe(false);
    expect(torneioOnlineLigado({ VITE_KING_TORNEIO_ONLINE: "true" }, true)).toBe(false);
    expect(torneioOnlineLigado({ VITE_KING_TORNEIO_ONLINE: "1" }, false)).toBe(false); // sem conta, sem torneio
    expect(torneioOnlineLigado({ VITE_KING_TORNEIO_ONLINE: "1" }, true)).toBe(true);
    expect(torneioOnlineLigado({ VITE_KING_TORNEIO_ONLINE: "1", VITE_KING_E2E_EMISSOR: "http://127.0.0.1:2570" }, false)).toBe(true);
  });
});

describe("conta de teste do aparelho", () => {
  it("cria uma conta UUID v4 na primeira vez e a mantém", async () => {
    const { contaDeTeste } = await import("./provedorDeTeste.js");
    const mem = new Map<string, string>();
    const antigo = globalThis.localStorage;
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); } },
    });
    try {
      const a = contaDeTeste();
      expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      expect(contaDeTeste()).toBe(a);
    } finally {
      Object.defineProperty(globalThis, "localStorage", { configurable: true, value: antigo });
    }
  });
});
