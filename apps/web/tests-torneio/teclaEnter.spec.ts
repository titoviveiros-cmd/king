/**
 * A TECLA ENTER no TORNEIO ONLINE (01/12/2026): o código entra só completo, e confirmar, iniciar e ir para a mesa
 * funcionam pelo teclado. O Enter nunca cancela a confirmação, nem se ausenta ou abandona.
 */
import { expect, test, type Page } from "@playwright/test";

let seq = 0;
test("torneio online de 16 pelo teclado: entrar, confirmar, iniciar e abrir a mesa; nada é desfeito", async ({ browser }, info) => {
  test.skip(info.project.name !== "852x393", "comportamento; uma tela basta");
  test.setTimeout(180_000);
  const pessoa = async () => {
    const ctx = await browser.newContext({ viewport: info.project.use.viewport! });
    await ctx.addInitScript((sub) => { try {
      localStorage.setItem("king:e2e-sub", sub);
      localStorage.setItem("king.audio", JSON.stringify({ music: false, sfx: false, haptics: false, musicVol: 0, sfxVol: 0 }));
      localStorage.setItem("king:tutorial", JSON.stringify({ iniciado: true, concluido: true, passo: 0 }));
    } catch { /* sem storage */ } }, `00000000-0000-4000-f000-${Date.now().toString(16).slice(-8)}${String(++seq).padStart(4, "0")}`);
    return ctx.newPage();
  };
  const enter = async (p: Page) => {
    await p.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    for (let i = 0; i < 8; i++) { await p.keyboard.down("Enter"); await p.waitForTimeout(25); }
    await p.keyboard.up("Enter");
  };
  const abrir = async (p: Page, nome: string, bicho: string) => {
    await p.goto("/");
    await p.getByRole("button", { name: "Jogar com amigos" }).click();
    await p.locator(".hm-online input").first().fill(nome);
    await p.getByRole("button", { name: /🏆 Mini-torneio online/ }).click();
    await p.locator(`.hm-avdialogo .hm-av[aria-label="${bicho}"]`).click();
    await expect(p.getByRole("heading", { name: "Mini-torneio online" })).toBeVisible({ timeout: 20_000 });
  };
  const [a, b] = [await pessoa(), await pessoa()];
  try {
    await abrir(a, "Ana", "Coruja");
    await enter(a); // na escolha do formato não há botão principal: o Enter não cria nada
    await a.waitForTimeout(500);
    await expect(a.locator(".tno-codigo-num")).toHaveCount(0);
    await a.getByRole("button", { name: /Criar Mini-torneio online: 16/ }).click();
    await expect(a.locator(".tno-codigo-num")).toHaveText(/^\d{6}$/, { timeout: 20_000 });
    const codigo = (await a.locator(".tno-codigo-num").textContent())!.trim();

    await abrir(b, "Beto", "Sapo");
    const campo = b.getByLabel("Código do torneio");
    await campo.fill(codigo.slice(0, 5));
    await campo.press("Enter");
    await b.waitForTimeout(500);
    await expect(b.locator(".tno-codigo-num")).toHaveCount(0);
    await campo.fill(codigo);
    await campo.press("Enter");
    await expect(b.locator(".tno-codigo-num")).toHaveText(codigo, { timeout: 20_000 });

    for (const p of [b, a]) {
      await enter(p);
      await expect(p.getByRole("button", { name: "Cancelar confirmação" })).toBeVisible({ timeout: 10_000 });
    }
    await enter(b); // não é o anfitrião e já confirmou: nada a fazer, e nada é desfeito
    await b.waitForTimeout(500);
    await expect(b.getByRole("button", { name: "Cancelar confirmação" })).toBeVisible();
    await expect(a.getByRole("button", { name: /Iniciar torneio/ })).toBeEnabled({ timeout: 10_000 });
    await enter(a);
    for (const p of [a, b]) await expect(p.locator(".mesa .hand .card").first()).toBeVisible({ timeout: 30_000 });

    // na mesa, o Enter não abre a saída; na chave, leva de volta à mesa
    await b.getByRole("button", { name: "Sair", exact: true }).first().click();
    await b.getByRole("button", { name: /Ausentar-me/ }).click();
    await b.getByRole("button", { name: /Voltar ao torneio/ }).first().click({ timeout: 15_000 });
    await expect(b.getByRole("button", { name: /Ir para a mesa/ })).toBeVisible({ timeout: 20_000 });
    await enter(b);
    await expect(b.locator(".mesa .hand .card").first()).toBeVisible({ timeout: 20_000 });
    await expect(b.getByRole("alertdialog")).toHaveCount(0);
  } finally { await a.context().close(); await b.context().close(); }
});
