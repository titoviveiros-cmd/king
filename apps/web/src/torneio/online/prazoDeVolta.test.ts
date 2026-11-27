/**
 * O PRAZO DO "VOLTAR AO TORNEIO" ONLINE. Quem decide é o SERVIDOR (4014, pelo relógio dele); o cliente
 * só faz o botão sumir sozinho depois de 5 min sem conexão — nunca reabre uma porta. Relógio controlado.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MatchMakeError } from "@colyseus/sdk";
import {
  AVISO_DE_PRAZO_ESGOTADO, PRAZO_DE_VOLTA_MS, TOLERANCIA_DO_RELOGIO_MS, codigoGuardado, deveEsquecerOUltimo,
  esquecerUltimoTorneio, guardarUltimoTorneio, lerUltimoTorneio, mensagemDoTorneio, prazoDeVoltaEsgotado,
  registroValido, renovarUltimoTorneio, ultimoTorneioExpirado,
} from "./sessao.js";

const T0 = Date.UTC(2026, 10, 20, 15, 0, 0);
const MIN = 60_000;
const recusaDeAbandono = Object.assign(new Error("O prazo para voltar a este torneio expirou"), { code: 4014 });

class Memoria {
  m = new Map<string, string>();
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, v); }
  removeItem(k: string) { this.m.delete(k); }
}
beforeEach(() => { (globalThis as { localStorage?: unknown }).localStorage = new Memoria(); });
afterEach(() => { delete (globalThis as { localStorage?: unknown }).localStorage; });

describe("o registro do último torneio tem prazo", () => {
  it("5 minutos, como o servidor (decisão de 27/11/2026; eram 3)", () => {
    expect(PRAZO_DE_VOLTA_MS).toBe(5 * MIN);
    expect(AVISO_DE_PRAZO_ESGOTADO).toMatch(/5 minutos/);
  });

  it("dentro do prazo (4 min 59 s): o botão aparece; a partir de 5 min (e dias depois): some", () => {
    guardarUltimoTorneio("415073", T0);
    expect(lerUltimoTorneio(T0 + 4 * MIN)).toBe("415073"); // a regra antiga (3 min) já teria apagado
    expect(lerUltimoTorneio(T0 + 5 * MIN - 1_000)).toBe("415073");
    expect(lerUltimoTorneio(T0 + 5 * MIN - 1)).toBe("415073");
    expect(lerUltimoTorneio(T0 + 5 * MIN)).toBeNull();
    expect(ultimoTorneioExpirado(T0 + 5 * MIN)).toBe("415073");
    expect(lerUltimoTorneio(T0 + 5 * 24 * 60 * MIN)).toBeNull();
  });

  it("conectado, o 'visto em' é renovado — só do MESMO torneio", () => {
    guardarUltimoTorneio("415073", T0);
    renovarUltimoTorneio("415073", T0 + 2 * MIN);
    expect(lerUltimoTorneio(T0 + 6 * MIN)).toBe("415073");
    renovarUltimoTorneio("999999", T0 + 10 * MIN); // outro código não mexe no registro
    expect(lerUltimoTorneio(T0 + 7 * MIN)).toBeNull();
    expect(codigoGuardado()).toBe("415073");
  });

  it("registro de versão anterior (sem 'visto em'): expirado", () => {
    localStorage.setItem("king:torneio-online", JSON.stringify({ codigo: "415073" }));
    expect(lerUltimoTorneio(T0)).toBeNull();
    expect(ultimoTorneioExpirado(T0)).toBe("415073");
    expect(registroValido({ codigo: "415073", vistoEm: null }, T0)).toBe(false);
  });

  it("relógio do aparelho voltado para trás além da tolerância: o botão some (o servidor decide de qualquer jeito)", () => {
    guardarUltimoTorneio("415073", T0);
    expect(lerUltimoTorneio(T0 - TOLERANCIA_DO_RELOGIO_MS + 1)).toBe("415073");
    expect(lerUltimoTorneio(T0 - TOLERANCIA_DO_RELOGIO_MS)).toBeNull();
  });

  it("esquecer apaga", () => {
    guardarUltimoTorneio("415073", T0);
    esquecerUltimoTorneio();
    expect(codigoGuardado()).toBeNull();
  });
});

describe("a recusa do servidor por abandono (4014)", () => {
  it("é reconhecida e tem frase própria", () => {
    expect(prazoDeVoltaEsgotado(recusaDeAbandono)).toBe(true);
    expect(prazoDeVoltaEsgotado(new MatchMakeError("4014 prazo", 500))).toBe(true);
    expect(prazoDeVoltaEsgotado(Object.assign(new Error("já começou"), { code: 4009 }))).toBe(false);
    expect(mensagemDoTorneio(recusaDeAbandono)).toBe(AVISO_DE_PRAZO_ESGOTADO);
  });

  it("apaga o registro DAQUELE torneio — e só dele", () => {
    const entrar = (codigo: string) => ({ tipo: "entrar" as const, codigo, nick: "Ana", avatar: "coruja" });
    expect(deveEsquecerOUltimo(entrar("415073"), recusaDeAbandono, "415073")).toBe(true);
    expect(deveEsquecerOUltimo(entrar("999999"), recusaDeAbandono, "415073")).toBe(false);
  });
});
