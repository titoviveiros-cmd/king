/**
 * A EXPERIÊNCIA DO XP NA TELA (28/11/2026) — pela SIMULAÇÃO de homologação (`?demo-xp`, só no build de
 * teste; dados fictícios, ditos como tais). Nenhuma conta, banco ou analytics é tocado: é o MESMO
 * componente do Placar Final, desenhado com números de teste, para provar layout, animação, subida de
 * nível, movimento reduzido e o "dispensável". A integração com o crédito oficial da v2 é provada à
 * parte (src/game/celebracaoDoXp.test.tsx, leitor real sobre xp_eventos + meu_progresso).
 * Com `KING_SHOTS=<pasta>`, grava as telas como evidência.
 */
import { test, expect, type Page } from "@playwright/test";

const foto = async (page: Page, nome: string) => {
  const pasta = process.env.KING_SHOTS;
  if (pasta) await page.screenshot({ path: `${pasta}/${nome}.png` });
};
const dentro = (page: Page, sel: string) => page.evaluate((s) => [...document.querySelectorAll(s)].every((e) => {
  const b = e.getBoundingClientRect();
  return b.width > 0 && b.left >= -0.5 && b.right <= innerWidth + 0.5 && b.top >= -0.5 && b.bottom <= innerHeight + 0.5;
}), sel);

async function abrir(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem("king.audio", JSON.stringify({ music: false, sfx: false, haptics: false, musicVol: 0, sfxVol: 0 }));
    localStorage.setItem("king:tutorial", JSON.stringify({ iniciado: true, concluido: true, passo: 0 }));
  });
  await page.goto("/?demo-xp");
  await expect(page.getByRole("note")).toContainText("SIMULAÇÃO — dados fictícios");
  // Desde 07/12/2026 (regra 3, commits 914d720/2036393, em produção na 0.2.7) a simulação abre na SEQUÊNCIA DE RECOMPENSA nova;
  // a celebração de 28/11 que estes testes cobrem (contagem, painel de subida) ficou atrás de "Ver experiência anterior".
  await page.getByRole("button", { name: /Ver experiência anterior/ }).click();
}

test("o ganho animado: contagem até o valor, nível, barra e quanto falta — sem rolar de lado", async ({ page }, info) => {
  await abrir(page);
  await expect(page.locator(".xpc-ganho")).toHaveText("+115 XP", { timeout: 5_000 }); // a contagem PARA no valor
  await expect(page.locator(".xpc-num")).toHaveText("155 / 200 XP · faltam 45");
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  expect(await dentro(page, ".xpc-painel")).toBe(true);
  await foto(page, `xp-ganho-${info.project.name}`);
});

test("subida de nível: um painel, coroa, 'Nível 3 → Nível 4', itens reais do catálogo; fecha com um toque ou Escape", async ({ page }, info) => {
  await abrir(page);
  await page.getByRole("button", { name: "Subida de 1 nível" }).click();
  const painel = page.getByRole("dialog", { name: /SUBIU DE NÍVEL/ });
  await expect(painel).toBeVisible();
  await expect(painel.locator(".xpc-salto")).toHaveAttribute("aria-label", "Do nível 3 para o nível 4");
  await expect(page.getByRole("button", { name: "Continuar" })).toBeFocused();
  expect(await dentro(page, ".xpc-scrim:last-of-type .xpc-painel")).toBe(true);
  await page.waitForTimeout(700);
  await foto(page, `xp-subida-${info.project.name}`);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: /SUBIU DE NÍVEL/ })).toHaveCount(0);
  // vários níveis: UM painel só
  await page.getByRole("button", { name: "Subida de 2 níveis (torneio)" }).click();
  await expect(page.getByRole("dialog", { name: /SUBIU 2 NÍVEIS/ })).toHaveCount(1);
  await foto(page, `xp-subida-2-niveis-${info.project.name}`);
  await page.getByRole("button", { name: "Continuar" }).click();
  await expect(page.getByRole("dialog", { name: /SUBIU/ })).toHaveCount(0);
});

test("movimento reduzido: o número final na hora, sem confetes nem transição", async ({ browser }, info) => {
  const ctx = await browser.newContext({ viewport: info.project.use.viewport!, reducedMotion: "reduce" });
  const page = await ctx.newPage();
  try {
    await abrir(page);
    await expect(page.locator(".xpc-ganho")).toHaveText("+115 XP");
    await page.getByRole("button", { name: "Subida de 1 nível" }).click();
    await expect(page.getByRole("dialog", { name: /SUBIU DE NÍVEL/ })).toBeVisible();
    await expect(page.locator(".tn-confete")).toHaveCount(0);
    expect(await page.locator(".xpc-barra-agora").first().evaluate((e) => getComputedStyle(e).transitionDuration)).toBe("0s");
  } finally {
    await ctx.close();
  }
});
