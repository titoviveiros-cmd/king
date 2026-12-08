/**
 * A SEQUÊNCIA DE RECOMPENSA (regra 3) NO NAVEGADOR — pela simulação `?demo-xp`, nos quatro tamanhos pedidos.
 * Sem servidor, sem banco: o XP simulado sai do MESMO motor (`calcularXp`); o que se prova aqui é a TELA —
 * cabe, anima, pula, respeita o movimento reduzido, mostra só o que existe e nunca mostra ranking sem dado.
 * As capturas ficam em docs/xp-definitivo/evidencias-web/.
 */
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test, expect, type Page } from "@playwright/test";

const PASTA = fileURLToPath(new URL("../../../docs/xp-definitivo/evidencias-web/", import.meta.url));
mkdirSync(PASTA, { recursive: true });

async function abrir(page: Page): Promise<void> {
  await page.addInitScript(() => {
    (window as unknown as { __vibradas: unknown[] }).__vibradas = [];
    Object.defineProperty(navigator, "vibrate", { configurable: true, value: (p: unknown) => { (window as unknown as { __vibradas: unknown[] }).__vibradas.push(p); return true; } });
  });
  await page.goto("/?demo-xp");
  await expect(page.getByRole("dialog", { name: "Simulação da experiência de XP" })).toBeVisible();
}
const atalho = (page: Page, id: string) => page.getByTestId(`atalho-${id}`).click();
const fim = (page: Page) => expect(page.locator('.rc-scrim[data-etapa="5"]')).toBeVisible({ timeout: 12_000 });

/** O painel cabe na tela, o botão destacado está inteiro e nada vaza para o lado. */
async function cabe(page: Page): Promise<void> {
  const vp = page.viewportSize()!;
  const caixa = async (sel: string) => (await page.locator(sel).first().boundingBox())!;
  const painel = await caixa(".rc-painel");
  expect(painel.x).toBeGreaterThanOrEqual(-1); expect(painel.y).toBeGreaterThanOrEqual(-1);
  expect(painel.x + painel.width).toBeLessThanOrEqual(vp.width + 1); expect(painel.y + painel.height).toBeLessThanOrEqual(vp.height + 1);
  const cta = await caixa(".rc-continuar");
  expect(cta.y).toBeGreaterThanOrEqual(0); expect(cta.y + cta.height).toBeLessThanOrEqual(vp.height + 1);
  expect(cta.x).toBeGreaterThanOrEqual(0); expect(cta.x + cta.width).toBeLessThanOrEqual(vp.width + 1);
  const estouro = await page.evaluate(() => {
    const c = document.querySelector(".rc-corpo") as HTMLElement; const p = document.querySelector(".rc-painel") as HTMLElement;
    return { corpo: c.scrollWidth - c.clientWidth, painel: p.scrollWidth - p.clientWidth, doc: document.documentElement.scrollWidth - document.documentElement.clientWidth };
  });
  expect(estouro.corpo).toBeLessThanOrEqual(1); expect(estouro.painel).toBeLessThanOrEqual(1); expect(estouro.doc).toBeLessThanOrEqual(1);
}

const CASOS = [
  ["individual-1", "individual-1o"],
  ["mini-semi-2", "mini-semifinal-2o"],
  ["copa-final-1", "copa-final-1o-sobe-niveis"],
  ["online-4-neg", "online-4o-desempenho-negativo"],
  ["torneio-online-final", "torneio-online-final-item-ranking"],
  ["torneio-online-quartas", "torneio-online-quartas-reducao"],
  ["pendente", "credito-pendente"],
] as const;

test.describe("A sequência de recompensa", () => {
  for (const [id, nome] of CASOS) {
    test(`${id}: a sequência corre inteira, cabe na tela e é capturada`, async ({ page }, info) => {
      await abrir(page);
      await atalho(page, id);
      await expect(page.locator(".rc-scrim")).toBeVisible();
      await expect(page.locator(".rc-posicao")).toBeVisible(); // A: classificação já na primeira etapa
      await fim(page);
      if (id !== "pendente") {
        await expect(page.getByTestId("rc-decomposicao")).toBeVisible();
        await expect(page.getByTestId("rc-nivel")).toBeVisible();
        await expect(page.getByTestId("rc-proxima")).toBeVisible();
      } else {
        await expect(page.getByTestId("rc-pendente")).toContainText("XP a confirmar");
        await expect(page.locator(".rc-ganho")).toHaveCount(0); // pendente: NENHUM número de XP inventado
      }
      await cabe(page);
      await page.screenshot({ path: `${PASTA}${nome}-${info.project.name}.png` });
    });
  }

  test("a decomposição mostra só as parcelas que existem, e o desempenho pode ser negativo", async ({ page }) => {
    await abrir(page);
    await atalho(page, "online-4-neg");
    await fim(page);
    const linhas = page.getByTestId("rc-decomposicao").locator("li");
    await expect(page.locator('[data-linha="base"]')).toBeVisible();
    await expect(page.locator('[data-linha="desempenho"]')).toHaveClass(/neg/);
    await expect(page.locator('[data-linha="desempenho"] b')).toContainText("−");
    await expect(page.locator('[data-linha="fase"]')).toHaveCount(0);      // partida avulsa: sem bônus de fase
    await expect(page.locator('[data-linha="reducao"]')).toHaveCount(0);
    expect(await linhas.count()).toBe(4); // base, classificação, desempenho, total
    await page.locator(".rc-continuar").click();
    await atalho(page, "torneio-online-quartas");
    await fim(page);
    await expect(page.locator('[data-linha="fase"]')).toBeVisible();
    await expect(page.locator('[data-linha="reducao"] b')).toContainText("−");
  });

  test("individual: 'neste aparelho', sem item e sem ranking; online com dado: item e ranking", async ({ page }) => {
    await abrir(page);
    await atalho(page, "individual-1");
    await fim(page);
    await expect(page.locator(".rc-scrim")).toHaveAttribute("data-origem", "aparelho");
    await expect(page.getByTestId("rc-nota-local")).toContainText("só neste aparelho");
    await expect(page.getByTestId("rc-itens")).toHaveCount(0);
    await expect(page.getByTestId("rc-ranking")).toHaveCount(0);
    await expect(page.locator(".rc-nivel-rotulo")).toHaveText("Nível neste aparelho");
    await page.locator(".rc-continuar").click();
    await atalho(page, "torneio-online-final");
    await fim(page);
    await expect(page.locator(".rc-scrim")).toHaveAttribute("data-origem", "conta");
    await expect(page.getByTestId("rc-itens")).toBeVisible();
    await expect(page.getByTestId("rc-ranking")).toBeVisible();
    await expect(page.getByTestId("rc-subida")).toBeVisible();
  });

  test("Pular mostra tudo na hora; o contador termina no total", async ({ page }) => {
    await abrir(page);
    await atalho(page, "copa-final-1");
    await expect(page.locator(".rc-pular")).toBeVisible();
    await page.locator(".rc-pular").click();
    await expect(page.locator('.rc-scrim[data-etapa="5"]')).toBeVisible({ timeout: 1_000 });
    await expect(page.locator(".rc-pular")).toHaveCount(0);
    const total = await page.locator('[data-linha="total"] b').innerText();
    await expect(page.locator(".rc-ganho")).toHaveText(`+${total} XP`);
    await cabe(page);
  });

  test("movimento reduzido: tudo de uma vez, sem confete, sem contagem; vibração calada", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await abrir(page);
    await atalho(page, "copa-final-1");
    await expect(page.locator('.rc-scrim[data-etapa="5"]')).toBeVisible({ timeout: 800 });
    await expect(page.locator(".tn-confetes")).toHaveCount(0);
    const total = await page.locator('[data-linha="total"] b').innerText();
    await expect(page.locator(".rc-ganho")).toHaveText(`+${total} XP`);
    await page.waitForTimeout(400);
    expect(await page.evaluate(() => (window as unknown as { __vibradas: unknown[] }).__vibradas.length)).toBe(0);
    await cabe(page);
  });

  test("sem pedir redução de movimento, a subida de nível vibra de leve", async ({ page }) => {
    await abrir(page);
    await atalho(page, "copa-final-1");
    await fim(page);
    expect(await page.evaluate(() => (window as unknown as { __vibradas: unknown[] }).__vibradas.length)).toBeGreaterThan(0);
  });

  test("Continuar fecha a sequência e devolve a simulação; Escape pula e depois fecha", async ({ page }) => {
    await abrir(page);
    await atalho(page, "individual-1");
    await page.keyboard.press("Escape"); // 1º Escape: pula
    await expect(page.locator('.rc-scrim[data-etapa="5"]')).toBeVisible({ timeout: 1_000 });
    await page.keyboard.press("Escape"); // 2º: fecha
    await expect(page.locator(".rc-scrim")).toHaveCount(0);
    await expect(page.getByRole("dialog", { name: "Simulação da experiência de XP" })).toBeVisible();
  });
});
