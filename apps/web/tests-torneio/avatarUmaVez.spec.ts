/**
 * O AVATAR SE ESCOLHE UMA VEZ — mini-torneio online de 16 e copa de 32 (30/11/2026). Dois navegadores, contas
 * diferentes e o servidor compilado. As salas com amigos estão em tests/avatarUmaVez.spec.ts.
 */
import { test, expect, type Browser, type Page } from "@playwright/test";

test.beforeEach(({}, ti) => { test.skip(ti.project.name !== "800x360", "comportamento, não geometria"); });

let seq = 0;
async function pessoa(browser: Browser) {
  const ctx = await browser.newContext({ viewport: { width: 800, height: 360 } });
  await ctx.addInitScript((s) => { try {
    if (!localStorage.getItem("king:e2e-sub")) localStorage.setItem("king:e2e-sub", s);
    localStorage.setItem("king.audio", JSON.stringify({ music: false, sfx: false, haptics: false, musicVol: 0, sfxVol: 0 }));
    localStorage.setItem("king:tutorial", JSON.stringify({ iniciado: true, concluido: true, passo: 0 }));
  } catch { /* sem storage */ } }, `00000000-0000-4000-c000-${Date.now().toString(16).slice(-8)}${String(++seq).padStart(4, "0")}`);
  return { ctx, page: await ctx.newPage() };
}
const seletor = (p: Page) => p.locator(".hm-avdialogo");
const grade = (p: Page) => p.getByRole("radiogroup", { name: "Seu avatar no torneio" });
const meuNoLobby = (p: Page) => p.locator(".tno-inscrito.tn-eu .tn-av");
async function abrirTorneio(p: Page, avatar: string | null) {
  if (p.url() === "about:blank") await p.goto("/");
  await expect(p.getByRole("button", { name: "Jogar com amigos" })).toBeVisible({ timeout: 15_000 });
  await p.getByRole("button", { name: "Jogar com amigos" }).click();
  await p.locator(".hm-online input").first().fill("Ana");
  await p.getByRole("button", { name: /🏆 Mini-torneio online/ }).click();
  if (avatar) {
    await expect(seletor(p)).toHaveCount(1);
    await seletor(p).locator(`.hm-av[aria-label="${avatar}"]`).click();
  }
  await expect(p.getByRole("heading", { name: "Mini-torneio online" })).toBeVisible({ timeout: 20_000 });
  await expect(seletor(p)).toHaveCount(0);
}

test("escolheu uma vez: voltar ao início, criar 16, trocar por vontade própria e criar 32 não perguntam de novo", async ({ browser }) => {
  test.setTimeout(90_000);
  const { ctx, page: p } = await pessoa(browser);
  try {
    await abrirTorneio(p, "Coruja");
    await p.getByRole("button", { name: /Início/ }).click();
    await abrirTorneio(p, null);
    await p.getByRole("button", { name: /Criar Mini-torneio online: 16/ }).click();
    await expect(meuNoLobby(p)).toHaveAttribute("aria-label", "Coruja", { timeout: 20_000 });
    await expect(grade(p), "a grade repetia a pergunta já respondida").toHaveCount(0);
    if (process.env.KING_SHOTS) await p.screenshot({ path: `${process.env.KING_SHOTS}/avatar-lobby-800x360.png` });
    // trocar continua possível antes de começar: os mesmos oito, e a grade fecha depois
    await p.getByRole("button", { name: "Trocar avatar" }).click();
    await expect(grade(p).getByRole("radio")).toHaveCount(8);
    await grade(p).getByRole("radio", { name: "Sapo" }).click();
    await expect(meuNoLobby(p)).toHaveAttribute("aria-label", "Sapo", { timeout: 10_000 });
    await expect(grade(p)).toHaveCount(0);
    await p.getByRole("button", { name: /← Sair/ }).click();
    await abrirTorneio(p, null);
    await p.getByRole("button", { name: /Criar Copa Completa online: 32/ }).click();
    await expect(meuNoLobby(p)).toHaveAttribute("aria-label", "Sapo", { timeout: 20_000 });
    await expect(grade(p)).toHaveCount(0);
    // o mini-torneio INDIVIDUAL tem a própria escolha
    await p.getByRole("button", { name: /← Sair/ }).click();
    await p.getByRole("button", { name: "Jogar mini-torneio" }).click();
    await expect(seletor(p)).toHaveCount(1);
    await seletor(p).locator('.hm-av[aria-label="Panda"]').click();
    await expect(seletor(p)).toHaveCount(0);
  } finally { await ctx.close(); }
});

for (const formato of [/Criar Mini-torneio online: 16/, /Criar Copa Completa online: 32/]) {
  test(`${formato.source.includes("16") ? "16" : "32"}: entrada pelo código, mesa, ausência e F5 com o MESMO avatar, sem perguntar`, async ({ browser }) => {
    test.setTimeout(240_000);
    const [a, b] = [await pessoa(browser), await pessoa(browser)];
    try {
      await abrirTorneio(a.page, "Coruja");
      await a.page.getByRole("button", { name: formato }).click();
      const codigo = (await a.page.locator(".tno-codigo-num").textContent({ timeout: 20_000 }))!.trim();
      await abrirTorneio(b.page, "Coruja"); // no torneio, duas pessoas podem usar o mesmo
      await b.page.getByLabel("Código do torneio").fill(codigo);
      await b.page.getByRole("button", { name: "Entrar no torneio" }).click();
      await expect(meuNoLobby(b.page)).toHaveAttribute("aria-label", "Coruja", { timeout: 20_000 });
      await a.page.getByRole("button", { name: "Trocar avatar" }).click();
      await grade(a.page).getByRole("radio", { name: "Tucano" }).click();
      await expect(meuNoLobby(a.page)).toHaveAttribute("aria-label", "Tucano", { timeout: 10_000 });
      for (const x of [a, b]) await x.page.getByRole("button", { name: /Confirmar participação/ }).click();
      await expect(a.page.getByRole("button", { name: /Iniciar torneio/ })).toBeEnabled({ timeout: 10_000 });
      await a.page.getByRole("button", { name: /Iniciar torneio/ }).click();

      const meuNaMesa = (p: Page) => p.getByRole("button", { name: /^Ver o seu perfil/ }).locator("[aria-label]").first();
      const p = a.page;
      await expect(meuNaMesa(p)).toHaveAttribute("aria-label", "Tucano", { timeout: 30_000 });
      // ausentar-se e voltar pela Home; depois, recarregar e voltar
      await p.getByRole("button", { name: "Sair", exact: true }).first().click();
      await p.getByRole("button", { name: /Ausentar-me/ }).click();
      await p.getByRole("button", { name: /Início/ }).first().click();
      for (const recarregar of [false, true]) {
        if (recarregar) await p.reload();
        await p.getByRole("button", { name: "Jogar com amigos" }).click({ timeout: 15_000 });
        await p.locator(".hm-online").getByRole("button", { name: /Voltar ao torneio/ }).click();
        await expect(seletor(p)).toHaveCount(0);
        // a mesa, ou a chave se a partida dela já acabou: nas duas, o avatar é o mesmo
        await expect(meuNaMesa(p).or(p.locator(".tn-eu .tn-av").first()).first()).toHaveAttribute("aria-label", "Tucano", { timeout: 25_000 });
      }
    } finally { await a.ctx.close(); await b.ctx.close(); }
  });
}

// A MUDANÇA DE FASE, de verdade: as duas pessoas voltam para a CHAVE (a mesa delas não reabre sozinha), o servidor
// termina a partida, e a próxima mesa que abrir sozinha só pode ser da fase SEGUINTE. Passar de fase depende das
// cartas: se ninguém passar, começa outro torneio. Sem ver uma mesa nova, o teste REPROVA.
for (const formato of [/Criar Mini-torneio online: 16/, /Criar Copa Completa online: 32/]) {
  test(`${formato.source.includes("16") ? "16" : "32"}: a mesa da FASE SEGUINTE abre com o mesmo avatar`, async ({ browser }) => {
    test.setTimeout(420_000);
    let visto = "";
    for (let tentativa = 1; tentativa <= 6 && !visto; tentativa++) {
      const [a, b] = [await pessoa(browser), await pessoa(browser)];
      try {
        await abrirTorneio(a.page, "Tucano");
        await a.page.getByRole("button", { name: formato }).click();
        const codigo = (await a.page.locator(".tno-codigo-num").textContent({ timeout: 20_000 }))!.trim();
        await abrirTorneio(b.page, "Raposa");
        await b.page.getByLabel("Código do torneio").fill(codigo);
        await b.page.getByRole("button", { name: "Entrar no torneio" }).click();
        for (const x of [a, b]) await x.page.getByRole("button", { name: /Confirmar participação/ }).click({ timeout: 20_000 });
        await a.page.getByRole("button", { name: /Iniciar torneio/ }).click({ timeout: 10_000 });
        for (const x of [a, b]) await expect(x.page.locator(".mesa")).toBeVisible({ timeout: 30_000 });
        for (const x of [a, b]) {
          await x.page.getByRole("button", { name: "Sair", exact: true }).first().click();
          await x.page.getByRole("button", { name: /Ausentar-me/ }).click();
          await x.page.getByRole("button", { name: /Voltar ao torneio/ }).click({ timeout: 15_000 });
          await expect(x.page.locator(".mesa")).toHaveCount(0);
          await expect(x.page.getByText(/fase 1 de/i).first()).toBeVisible({ timeout: 15_000 });
        }
        const fim = Date.now() + 50_000;
        while (Date.now() < fim && !visto) {
          for (const [x, avatar] of [[a, "Tucano"], [b, "Raposa"]] as const) {
            if (visto || !(await x.page.locator(".mesa").isVisible())) continue;
            await expect(x.page.getByRole("button", { name: /^Ver o seu perfil/ }).locator("[aria-label]").first()).toHaveAttribute("aria-label", avatar);
            await expect(seletor(x.page)).toHaveCount(0);
            visto = `tentativa ${tentativa}: ${avatar}`;
          }
          await a.page.waitForTimeout(200);
        }
      } finally { await a.ctx.close(); await b.ctx.close(); }
    }
    console.log("fase seguinte vista —", visto || "nenhuma");
    expect(visto, "nenhuma mesa da fase seguinte foi vista").not.toBe("");
  });
}

test("um torneio que COMEÇOU encerra a escolha: o próximo pede de novo, uma vez", async ({ browser }) => {
  test.setTimeout(120_000);
  const [a, b] = [await pessoa(browser), await pessoa(browser)];
  try {
    await abrirTorneio(a.page, "Coruja");
    await a.page.getByRole("button", { name: /Criar Mini-torneio online: 16/ }).click();
    const codigo = (await a.page.locator(".tno-codigo-num").textContent({ timeout: 20_000 }))!.trim();
    await abrirTorneio(b.page, "Sapo");
    await b.page.getByLabel("Código do torneio").fill(codigo);
    await b.page.getByRole("button", { name: "Entrar no torneio" }).click();
    for (const x of [a, b]) await x.page.getByRole("button", { name: /Confirmar participação/ }).click({ timeout: 20_000 });
    await a.page.getByRole("button", { name: /Iniciar torneio/ }).click({ timeout: 10_000 });
    await expect(a.page.locator(".mesa")).toBeVisible({ timeout: 30_000 });
    await a.page.getByRole("button", { name: "Sair", exact: true }).first().click();
    await a.page.getByRole("button", { name: "Abandonar o torneio" }).click();
    await a.page.getByRole("button", { name: /Sim, abandonar de vez/ }).click();
    await expect(a.page.getByText("Você saiu do torneio").first()).toBeVisible({ timeout: 15_000 });
    await a.page.getByRole("button", { name: "Início", exact: true }).click();
    await abrirTorneio(a.page, "Leão");
  } finally { await a.ctx.close(); await b.ctx.close(); }
});
