/**
 * O PRAZO DE AUSÊNCIA DO MINI-TORNEIO (decisão do dono, 26/11/2026), no APP BUILDADO.
 *
 * O defeito relatado: no ícone instalado (v0.1.1), o "Continuar mini-torneio" apareceu para um
 * torneio de VÁRIOS DIAS antes, e a pessoa seguiu jogando. Agora: 3 min de ausência contínua e o
 * torneio não volta — o botão some sozinho, o save sai e fica um aviso discreto.
 *
 * Relógio CONTROLADO (`page.clock`): nenhuma espera real de minutos. O "celular bloqueado" é a página
 * escondida (`visibilityState`), que é exatamente o que o navegador do celular informa.
 */
import { expect, test, type Page } from "@playwright/test";

const SO_NESTE_VIEWPORT = "852x393";
const MIN = 60_000;
const T0 = new Date("2026-11-20T15:00:00-03:00").getTime();

/** Um save íntegro e mínimo (torneio recém-criado, sem resultados), do esquema pedido. */
const salvo = (v: 1 | 2, ativoEm?: number) => JSON.stringify({
  v, formato: "mini16", semente: 1, avatar: "leao", qa: false, maoInicial: 1, resultados: {}, emPartida: null,
  ...(ativoEm === undefined ? {} : { ativoEm }),
});

test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== SO_NESTE_VIEWPORT, "regra de prazo: um viewport basta");
  await page.clock.install({ time: T0 });
  await page.addInitScript(() => {
    try {
      window.localStorage.setItem("king.audio", JSON.stringify({ music: false, sfx: false, haptics: false, musicVol: 0, sfxVol: 0 }));
      window.localStorage.setItem("king:tutorial", JSON.stringify({ iniciado: true, concluido: true, passo: 0 }));
    } catch { /* */ }
  });
});

/** O que estava no aparelho ANTES de abrir o app (só na primeira carga). */
async function semear(page: Page, valor: string): Promise<void> {
  await page.addInitScript((v) => {
    try { if (!sessionStorage.getItem("semeado")) { localStorage.setItem("king:torneio", v); sessionStorage.setItem("semeado", "1"); } } catch { /* */ }
  }, valor);
}
const continuar = (page: Page) => page.getByRole("button", { name: /Continuar mini-torneio/ });
const salvoAgora = (page: Page) => page.evaluate(() => localStorage.getItem("king:torneio"));

/** Esconde/mostra a página como o celular faz ao bloquear a tela ou trocar de app. */
async function visibilidade(page: Page, estado: "hidden" | "visible"): Promise<void> {
  await page.evaluate((e) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => e });
    Object.defineProperty(document, "hidden", { configurable: true, get: () => e === "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  }, estado);
}

test("tentativa de retorno VÁRIOS DIAS depois (o caso relatado): sem botão, aviso discreto, save apagado", async ({ page }) => {
  await semear(page, salvo(2, T0 - 4 * 24 * 60 * MIN));
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Jogar mini-torneio" })).toBeVisible();
  await expect(continuar(page)).toHaveCount(0);
  await expect(page.locator(".tn-prazo")).toContainText("expirou");
  expect(await salvoAgora(page)).toBeNull();
});

test("sessão antiga da versão 0.1.1 (save sem data): não é retomada", async ({ page }) => {
  await semear(page, salvo(1));
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Jogar mini-torneio" })).toBeVisible();
  await expect(continuar(page)).toHaveCount(0);
  await expect(page.locator(".tn-prazo")).toContainText("expirou");
  expect(await salvoAgora(page)).toBeNull();
});

test("app fechado e reaberto ANTES de 3 min: o Continuar aparece e o torneio volta", async ({ page }) => {
  await semear(page, salvo(2, T0 - 2 * MIN));
  await page.goto("/");
  await expect(continuar(page)).toBeVisible();
  await continuar(page).click();
  await expect(page.locator(".tn-elenco li, .tn-chave, .tn-confronto, .tn-apresentacao").first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Escolha o seu torneio" })).toHaveCount(0);
});

test("o botão SOME SOZINHO ao passar de 3 min, sem recarregar (e a recarga não o traz de volta)", async ({ page }) => {
  await semear(page, salvo(2, T0 - 2 * MIN));
  await page.goto("/");
  await expect(continuar(page)).toBeVisible();
  await page.clock.fastForward(70_000); // passa dos 3 min desde a última vez na tela
  await expect(continuar(page)).toHaveCount(0);
  await expect(page.locator(".tn-prazo")).toContainText("expirou");
  expect(await salvoAgora(page)).toBeNull();
  await page.reload();
  await expect(page.getByRole("button", { name: "Jogar mini-torneio" })).toBeVisible();
  await expect(continuar(page)).toHaveCount(0);
});

async function abrirTorneioNovo(page: Page): Promise<void> {
  await page.goto("/");
  await page.getByRole("button", { name: "Jogar mini-torneio" }).click();
  await page.locator(".hm-avdialogo .hm-av").first().click();
  await expect(page.getByRole("heading", { name: "Escolha o seu torneio" })).toBeVisible();
  await page.locator(".tn-formato-mini16").click();
  await expect(page.locator(".tn-elenco li")).toHaveCount(16);
  expect(JSON.parse((await salvoAgora(page))!)).toMatchObject({ v: 2, formato: "mini16" });
}

test("celular bloqueado MAIS de 3 min com o torneio aberto: na volta, o torneio acaba com aviso", async ({ page }) => {
  await abrirTorneioNovo(page);
  await visibilidade(page, "hidden");
  await page.clock.fastForward(4 * MIN);
  await visibilidade(page, "visible");
  await expect(page.getByRole("heading", { name: "Escolha o seu torneio" })).toBeVisible();
  await expect(page.getByText(/expirou/)).toBeVisible();
  expect(await salvoAgora(page)).toBeNull();
});

test("celular bloqueado MENOS de 3 min: o torneio continua de onde estava", async ({ page }) => {
  await abrirTorneioNovo(page);
  await visibilidade(page, "hidden");
  await page.clock.fastForward(2 * MIN);
  await visibilidade(page, "visible");
  await expect(page.locator(".tn-elenco li")).toHaveCount(16);
  await expect(page.getByRole("heading", { name: "Escolha o seu torneio" })).toHaveCount(0);
  expect(JSON.parse((await salvoAgora(page))!)).toMatchObject({ v: 2 });
});

test("relógio do celular ATRASADO (voltado para trás) não reabre um torneio vencido", async ({ page }) => {
  await semear(page, salvo(2, T0 + 2 * 24 * 60 * MIN)); // gravado "no futuro" = relógio voltou para trás
  await page.goto("/");
  await expect(continuar(page)).toHaveCount(0);
  expect(await salvoAgora(page)).toBeNull();
});
