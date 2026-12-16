import { describe, expect, it } from "vitest";
import { verboFaltar } from "./faltaXp.js";

describe("concordância do 'quanto falta' (verboFaltar)", () => {
  it("só o 1 é singular; 0 e 2 ou mais ficam no plural", () => {
    expect(verboFaltar(1)).toBe("falta");
    expect(verboFaltar(2)).toBe("faltam");
    expect(verboFaltar(0)).toBe("faltam");
    expect(verboFaltar(23199)).toBe("faltam");
  });
  it("condicional e inicial maiúscula", () => {
    expect(verboFaltar(1, "condicional")).toBe("faltaria");
    expect(verboFaltar(2, "condicional")).toBe("faltariam");
    expect(verboFaltar(1, "presente", true)).toBe("Falta");
    expect(verboFaltar(2, "presente", true)).toBe("Faltam");
  });
});
