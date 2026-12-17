// A VELOCIDADE DO BOT SÓ NOS TORNEIOS (28/11/2026): a mesa de torneio usa a cortesia própria (600 ms);
// a partida tradicional continua com a de sempre (900 ms). Vez humana, leitura e placar não mudam.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { TEMPOS_PADRAO } from "./tempos.js";

describe("cortesia do bot no torneio", () => {
  it("tradicional intacta (900), torneio mais curto (600); prazos humanos e leituras iguais aos de antes", () => {
    expect(TEMPOS_PADRAO.cortesiaDoBot).toBe(900);
    expect(TEMPOS_PADRAO.cortesiaDoBotNoTorneio).toBe(600);
    expect(TEMPOS_PADRAO).toMatchObject({ turno: 25_000, trunfo: 45_000, leituraDaVaza: 1_150, pisoDoPlacar: 8_000 });
  });
  it("a KingRoom só usa a do torneio numa MESA DE TORNEIO (e a menor das duas)", () => {
    const f = readFileSync(new URL("../rooms/KingRoom.ts", import.meta.url), "utf8");
    expect(f).toContain("return this.#torneio ? Math.min(TEMPOS.cortesiaDoBot, TEMPOS.cortesiaDoBotNoTorneio) : TEMPOS.cortesiaDoBot;");
    expect(f.match(/TEMPOS\.cortesiaDoBot\b(?!NoTorneio)/g)).toHaveLength(2); // só dentro de #cortesiaDoBot()
  });
});
