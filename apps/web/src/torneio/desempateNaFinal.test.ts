import { describe, expect, it } from "vitest";
import { classificar, numeroDoSorteio, type FatosDaMesa } from "./desempate.js";

/**
 * A FINAL TERMINA 100 × 100 (rodada F). Captura real da rodada E: o 1º e o 2º do pódio tinham 100 pontos.
 * A regra é a cadeia fixa de `@king/engine` (`comparar`/`classificar`, torneio.ts): pontos → MENOS pontos perdidos
 * nas negativas → MAIS negativas ilesas → sorteio determinístico pela semente da mesa (menor número passa; o id
 * desfaz o raro empate de número). Aqui só se confirma, com a mesa da final e o humano (id 0) no empate, que
 * ela decide como documentada e não mudou.
 */
describe("desempate na final com 100 × 100", () => {
  const VOCE = 0, VALETE = 7;
  const ids = [VOCE, 3, VALETE, 12]; // assentos 0..3
  const fatos = (negativas: number[], ilesas: number[]): FatosDaMesa => ({ pontos: [100, 75, 100, 50], negativas, ilesas });

  it("as negativas decidem primeiro: quem perdeu menos fica à frente, em qualquer assento", () => {
    const a = classificar(ids, fatos([-300, -200, -250, -400], [1, 1, 1, 1]), 99);
    expect(a.ordem.slice(0, 2)).toEqual([VALETE, VOCE]);
    expect(a.desempates[0]).toEqual({ acima: VALETE, abaixo: VOCE, criterio: "negativas" });
    const b = classificar(ids, fatos([-250, -200, -300, -400], [1, 1, 1, 1]), 99);
    expect(b.ordem.slice(0, 2)).toEqual([VOCE, VALETE]);
  });

  it("com as negativas iguais, as ilesas decidem", () => {
    const c = classificar(ids, fatos([-250, -200, -250, -400], [1, 1, 3, 1]), 99);
    expect(c.ordem.slice(0, 2)).toEqual([VALETE, VOCE]);
    expect(c.desempates[0]).toEqual({ acima: VALETE, abaixo: VOCE, criterio: "ilesas" });
  });

  it("com tudo igual, o sorteio da semente da mesa decide: o MENOR número passa, e a ordem dos assentos não importa", () => {
    const f = fatos([-250, -200, -250, -400], [2, 1, 2, 0]);
    for (const semente of [1, 42, 4242, 99999]) {
      const menor = numeroDoSorteio(semente, VOCE) < numeroDoSorteio(semente, VALETE) ? VOCE : VALETE;
      const c = classificar(ids, f, semente);
      expect(c.ordem[0], `semente ${semente}`).toBe(menor);
      expect(c.desempates[0].criterio).toBe("sorteio");
      // trocar de lugar na mesa (e os fatos junto) não muda quem passa
      const invertida = classificar([12, VALETE, 3, VOCE], { pontos: [50, 100, 75, 100], negativas: [-400, -250, -200, -250], ilesas: [0, 2, 1, 2] }, semente);
      expect(invertida.ordem).toEqual(c.ordem);
    }
  });
});
