// REGRESSÃO DA DECISÃO DE 27/11/2026: o prazo de abandono do torneio online passou de 3 para 5 minutos.
//
// Este arquivo usa SÓ a API que já existia com a regra antiga (3 min) — de propósito: rodado contra o
// código anterior (7728165) ele compila e REPROVA nas asserções; com a regra nova, passa. É a prova de
// que a mudança de prazo está de fato em vigor no servidor (a autoridade), e não só nos textos.
import { afterEach, describe, expect, it } from "vitest";
import {
  aplicarPresenca, confirmar, criarTorneio, inscrever, marcarAusente, podeVoltar, restaurarLimites,
  type TorneioOnline,
} from "./coordenador.js";
import { iniciar } from "../testes/torneioReproduzivel.js";

const T0 = 1_700_000_000_000;
const MIN = 60_000;
const SEG = 1_000;

afterEach(() => restaurarLimites());

function iniciado(): TorneioOnline {
  const t = criarTorneio({ id: "00000000-0000-4000-8000-000000000009", codigo: "999999", formato: "mini16", agora: T0, semente: 5 });
  for (const c of ["u0", "u1"]) { inscrever(t, { playerId: c, nick: c }); confirmar(t, c, true); }
  expect(iniciar(t, "u0", T0).ok).toBe(true);
  return t;
}

describe("regressão: 5 min, não 3", () => {
  it("ausente há 4 min (a regra antiga já fecharia a porta aos 3): ainda volta, e a ronda não declara abandono", () => {
    const t = iniciado();
    marcarAusente(t, "u1", T0);
    expect(podeVoltar(t, "u1", T0 + 3 * MIN)).toBe(true);
    expect(podeVoltar(t, "u1", T0 + 4 * MIN + 59 * SEG)).toBe(true);
    expect(aplicarPresenca(t, new Set(["u0"]), T0 + 4 * MIN + 59 * SEG).abandonaram).toEqual([]);
    expect(podeVoltar(t, "u1", T0 + 5 * MIN)).toBe(false);
  });

  it("todos fora há 4 min (a regra antiga já encerraria aos 3): o torneio continua; aos 5 min, encerra", () => {
    const t = iniciado();
    marcarAusente(t, "u0", T0);
    marcarAusente(t, "u1", T0);
    expect(aplicarPresenca(t, new Set(), T0 + 3 * MIN).encerrado).toBe(false);
    expect(aplicarPresenca(t, new Set(), T0 + 4 * MIN + 59 * SEG).encerrado).toBe(false);
    expect(t.status).toBe("andamento");
    expect(aplicarPresenca(t, new Set(), T0 + 5 * MIN).encerrado).toBe(true);
  });
});
