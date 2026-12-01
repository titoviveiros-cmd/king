/**
 * COPIAR O CÓDIGO DA SALA (30/11/2026): o próprio código é o botão. Copia só ele, confirma no lugar sem mexer no
 * layout, e funciona também sem a API moderna. O "Convidar" continua ao lado. Torneio: tests-torneio/experiencia.spec.ts.
 */
import { test, expect } from "@playwright/test";
import { criarSala } from "./helpers/multiplayer.js";

test.beforeEach(({}, ti) => { test.skip(!["667x375", "852x393"].includes(ti.project.name), "duas telas bastam"); });

for (const modo of ["moderna", "antiga"] as const) {
  test(`API ${modo}, num aparelho de toque`, async ({ browser }, ti) => {
    const ctx = await browser.newContext({
      viewport: ti.project.use.viewport!, hasTouch: true, isMobile: true, permissions: ["clipboard-read", "clipboard-write"],
    });
    try {
      const p = await ctx.newPage();
      const codigo = await criarSala(p, "Tito", "Sapo");
      const botao = p.getByRole("button", { name: /^Copiar o código/ });
      await expect(botao).toHaveText(codigo);
      await expect(botao.locator("svg")).toBeVisible();
      await p.evaluate(() => navigator.clipboard.writeText("nada"));
      if (modo === "antiga") {
        await p.evaluate(() => { Object.defineProperty(navigator.clipboard, "writeText", { configurable: true, value: () => Promise.reject(new Error("NotAllowedError")) }); });
      }
      const linha = p.locator(".sl-cod-linha");
      const antes = await linha.boundingBox();
      await botao.tap();
      await expect(p.getByText("Código copiado!")).toBeVisible();
      expect(await linha.boundingBox(), "a confirmação não mexe na linha").toEqual(antes);
      expect(await p.evaluate(() => navigator.clipboard.readText())).toBe(codigo);
      await expect(p.getByRole("button", { name: "Convidar" })).toBeVisible();
      // o 4º lugar, o rótulo e a linha continuam inteiros na tela
      for (const alvo of [p.locator(".sl-lugar.s3"), linha]) {
        const c = (await alvo.boundingBox())!;
        expect(c.y + c.height).toBeLessThanOrEqual(ti.project.use.viewport!.height);
        expect(c.x + c.width).toBeLessThanOrEqual(ti.project.use.viewport!.width);
      }
      if (process.env.KING_SHOTS) await p.screenshot({ path: `${process.env.KING_SHOTS}/sala-copiar-${modo}-${ti.project.name}.png` });
      await expect(p.getByText("Código copiado!")).toBeHidden({ timeout: 5_000 });
    } finally { await ctx.close(); }
  });
}
