/**
 * O TEMPO DO TORNEIO ONLINE, PONTA A PONTA (decisões do dono, 27/11/2026) — dois navegadores, contas
 * diferentes, o servidor compilado deste commit (prazos de bot curtos; intervalo entre fases de 5 s).
 *
 *   • o "Sair" no meio da partida abre o painel de 3 opções; "Continuar jogando" fica na mesa;
 *   • "Ausentar-me": o servidor devolve o prazo DELE, a tela de entrada mostra "Voltar ao torneio ·
 *     prazo m:ss", a volta funciona e cai na chave (a mesa não reabre sozinha);
 *   • o INTERVALO entre fases aparece com contagem e "Estou pronto";
 *   • "Abandonar" pede a segunda confirmação; depois, "Você saiu do torneio", sem volta, e o outro
 *     segue até o campeão;
 *   • a CONQUISTA online (taça, placa, pódio) aparece nos dois aparelhos, em várias telas, e recarregar
 *     não repete a festa.
 * Com `KING_SHOTS=<pasta>`, grava as telas como evidência.
 */
import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";

let seq = 0;
const novaConta = () => `00000000-0000-4000-b000-${Date.now().toString(16).slice(-8)}${String(++seq).padStart(4, "0")}`;
const foto = async (page: Page, nome: string) => {
  const pasta = process.env.KING_SHOTS;
  if (pasta) await page.screenshot({ path: `${pasta}/${nome}.png` });
};

async function pessoa(browser: Browser, viewport: { width: number; height: number }): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  await ctx.addInitScript((s) => {
    try {
      localStorage.setItem("king:e2e-sub", s);
      localStorage.setItem("king.audio", JSON.stringify({ music: false, sfx: false, haptics: false, musicVol: 0, sfxVol: 0 }));
      localStorage.setItem("king:tutorial", JSON.stringify({ iniciado: true, concluido: true, passo: 0 }));
    } catch { /* sem storage */ }
  }, novaConta());
  return { ctx, page: await ctx.newPage() };
}

async function abrirTorneioOnline(page: Page, apelido: string, avatar: string): Promise<void> {
  await page.goto("/");
  await page.getByRole("button", { name: "Jogar com amigos" }).click();
  await page.locator(".hm-online input").first().fill(apelido);
  await page.getByRole("button", { name: /Mini-torneio online/ }).click();
  await page.locator(`.hm-avdialogo .hm-av[aria-label="${avatar}"]`).click();
  await expect(page.getByRole("heading", { name: "Mini-torneio online" })).toBeVisible({ timeout: 20_000 });
}

/** Ana cria, Beto entra, os dois confirmam e Ana inicia. Devolve quando os dois estão na própria mesa. */
async function iniciar(a: Page, b: Page): Promise<string> {
  await abrirTorneioOnline(a, "Ana", "Coruja");
  await a.getByRole("button", { name: /Criar Mini-torneio online/ }).click();
  const cod = a.locator(".tno-codigo-num");
  await expect(cod).toHaveText(/^\d{6}$/, { timeout: 20_000 });
  const codigo = (await cod.textContent())!.trim();
  await abrirTorneioOnline(b, "Beto", "Sapo");
  await b.getByLabel("Código do torneio").fill(codigo);
  await b.getByRole("button", { name: "Entrar no torneio" }).click();
  await expect(a.locator(".tno-inscrito")).toHaveCount(2, { timeout: 20_000 });
  await a.getByRole("button", { name: /Confirmar participação/ }).click();
  await b.getByRole("button", { name: /Confirmar participação/ }).click();
  await expect(a.getByText(/2\s*humanos confirmados/)).toBeVisible({ timeout: 10_000 });
  await a.getByRole("button", { name: /Iniciar torneio/ }).click();
  for (const p of [a, b]) await expect(p.locator(".mesa")).toBeVisible({ timeout: 30_000 });
  return codigo;
}

async function ausentarEVoltar(page: Page): Promise<void> {
  await page.locator(".mesa .btn.ghost", { hasText: "Sair" }).click();
  await page.getByRole("button", { name: "Ausentar-me (volto em até 5 min)" }).click();
  await page.getByRole("button", { name: /Voltar ao torneio/ }).click();
  await expect(page.locator(".tn-chave")).toBeVisible({ timeout: 20_000 });
}

/** Até o campeão: mesa nova → ausenta e volta; intervalo → foto (uma vez) e "Estou pronto". */
async function ateOCampeao(pages: Page[], fotos: { intervalo: boolean }, prazoMs = 300_000): Promise<void> {
  const fim = Date.now() + prazoMs;
  while (Date.now() < fim) {
    for (const page of pages) {
      if (await page.locator(".mesa").isVisible().catch(() => false)) {
        if (await page.locator(".mesa .btn.ghost", { hasText: "Sair" }).isVisible().catch(() => false)) {
          await ausentarEVoltar(page).catch(() => undefined);
        } else {
          await page.getByRole("button", { name: "Home" }).click().catch(() => undefined);
        }
      }
      const intervalo = page.locator(".tno-intervalo");
      if (await intervalo.isVisible().catch(() => false)) {
        if (!fotos.intervalo) {
          await expect(intervalo.locator(".tno-intervalo-titulo")).toContainText(/começa/);
          await foto(page, "intervalo-entre-fases");
          fotos.intervalo = true;
        }
        await page.getByRole("button", { name: "Estou pronto" }).click({ timeout: 500 }).catch(() => undefined);
      }
    }
    const fimVisto = await Promise.all(pages.map((p) => p.locator(".tno-faixa-campeao, .tn-conquista").first().isVisible().catch(() => false)));
    if (fimVisto.every(Boolean)) return;
    await pages[0].waitForTimeout(400);
  }
  throw new Error("o torneio não chegou ao campeão no prazo");
}

test("saída em 3 opções, ausência com o prazo do servidor, intervalo e a conquista online", async ({ browser }, info) => {
  test.setTimeout(420_000);
  const viewport = info.project.use.viewport!;
  const a = await pessoa(browser, viewport);
  const b = await pessoa(browser, viewport);
  try {
    await iniciar(a.page, b.page);

    // ── o painel de 3 opções; "Continuar jogando" fica na mesa ──
    await a.page.locator(".mesa .btn.ghost", { hasText: "Sair" }).click();
    const painel = a.page.getByRole("alertdialog");
    await expect(painel).toBeVisible();
    await expect(painel.getByRole("button")).toHaveText(["Continuar jogando", "Ausentar-me (volto em até 5 min)", "Abandonar o torneio"]);
    await expect(painel.getByRole("button", { name: "Continuar jogando" })).toBeFocused();
    await foto(a.page, "saida-3-opcoes");
    await painel.getByRole("button", { name: "Continuar jogando" }).click();
    await expect(painel).toHaveCount(0);
    await expect(a.page.locator(".mesa")).toBeVisible();

    // ── ausentar-me: o prazo que o SERVIDOR disse, na tela de entrada; a volta cai na chave ──
    await b.page.locator(".mesa .btn.ghost", { hasText: "Sair" }).click();
    await b.page.getByRole("button", { name: "Ausentar-me (volto em até 5 min)" }).click();
    const voltar = b.page.getByRole("button", { name: /Voltar ao torneio/ });
    await expect(voltar).toBeVisible({ timeout: 20_000 });
    await expect(voltar).toContainText(/prazo [45]:\d\d/, { timeout: 5_000 });
    await expect(b.page.getByText(/Você se ausentou/)).toBeVisible();
    await foto(b.page, "ausencia-voltar-com-prazo");
    await voltar.click();
    await expect(b.page.locator(".tn-chave")).toBeVisible({ timeout: 20_000 });
    await expect(b.page.locator(".mesa")).toHaveCount(0); // a mesa não reabre sozinha depois da ausência

    // ── até o campeão (com o intervalo entre fases no caminho, se um humano passar de fase) ──
    await ausentarEVoltar(a.page);
    const fotos = { intervalo: false };
    await ateOCampeao([a.page, b.page], fotos);
    if (!fotos.intervalo) info.annotations.push({ type: "nota", description: "nenhum humano passou da 1ª fase nesta rodada: intervalo sem humano = sem intervalo (regra)" });

    // ── a CONQUISTA online, nos dois aparelhos ──
    for (const p of [a.page, b.page]) {
      await expect(p.locator(".tn-conquista")).toBeVisible({ timeout: 20_000 });
      await expect(p.locator(".tn-placa-campeao")).toHaveCount(1);
      await expect(p.locator(".tno-podio > li")).toHaveCount(4);
      // torneio acabado: nenhum prazo correndo na tela de ninguém (o servidor zerou)
      await expect(p.locator(".tno-prazo-servidor")).toHaveCount(0, { timeout: 10_000 });
    }
    const telas = [viewport, { width: 852, height: 393 }, { width: 667, height: 375 }, { width: 852, height: 300 }, { width: 1600, height: 900 }, { width: 375, height: 812 }];
    for (const t of telas) {
      await a.page.setViewportSize(t);
      await a.page.waitForTimeout(300);
      const lateral = await a.page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      expect(lateral, `${t.width}x${t.height}: rolagem lateral`).toBe(false);
      await foto(a.page, `conquista-online-${t.width}x${t.height}`);
    }
    await a.page.reload();
    // recarregar não repete a festa (a chave final volta pela conta; confete nenhum)
    await expect(a.page.locator(".tn-confete")).toHaveCount(0);
  } finally {
    await a.ctx.close();
    await b.ctx.close();
  }
});

test("abandonar de vez: duas confirmações, sem volta, e o outro segue até o campeão", async ({ browser }, info) => {
  test.setTimeout(420_000);
  const viewport = info.project.use.viewport!;
  const a = await pessoa(browser, viewport);
  const b = await pessoa(browser, viewport);
  try {
    await iniciar(a.page, b.page);
    await b.page.locator(".mesa .btn.ghost", { hasText: "Sair" }).click();
    await b.page.getByRole("button", { name: "Abandonar o torneio" }).click();
    const conf = b.page.getByRole("alertdialog");
    await expect(conf.getByRole("heading")).toHaveText("Abandonar o torneio de vez?");
    await expect(conf.getByRole("button", { name: "Não, voltar" })).toBeFocused();
    await foto(b.page, "abandono-confirmacao");
    await conf.getByRole("button", { name: "Sim, abandonar de vez" }).click();
    await expect(b.page.getByText(/Você saiu do torneio\. Um bot assumiu o seu lugar/)).toBeVisible({ timeout: 20_000 });
    await expect(b.page.locator(".tn-chave")).toBeVisible();
    await expect(b.page.getByRole("button", { name: /Voltar ao torneio/ })).toHaveCount(0);
    await foto(b.page, "abandono-saiu-de-vez");
    // o outro segue até o fim
    await ausentarEVoltar(a.page);
    await ateOCampeao([a.page], { intervalo: true });
    await expect(a.page.locator(".tno-faixa-campeao, .tn-conquista").first()).toBeVisible();
  } finally {
    await a.ctx.close();
    await b.ctx.close();
  }
});

test("VOLTAR AO TORNEIO PELA HOME (30/11/2026): no painel de amigos, com o prazo do servidor; o toque volta direto ao mesmo torneio", async ({ browser }) => {
  test.skip(test.info().project.name !== "800x360", "comportamento, não geometria");
  test.setTimeout(120_000);
  const a = await pessoa(browser, { width: 800, height: 360 });
  const b = await pessoa(browser, { width: 800, height: 360 });
  try {
    const codigo = await iniciar(a.page, b.page);
    await a.page.getByRole("button", { name: "Sair", exact: true }).first().click();
    await a.page.getByRole("button", { name: /Ausentar-me/ }).click();
    await expect(a.page.getByRole("button", { name: new RegExp(`Voltar ao torneio ${codigo}`) })).toBeVisible({ timeout: 20_000 });
    await a.page.getByRole("button", { name: /Início/ }).first().click();
    await a.page.getByRole("button", { name: "Jogar com amigos" }).click();
    const volta = a.page.locator(".hm-online").getByRole("button", { name: new RegExp(`Voltar ao torneio ${codigo}: prazo de [0-4]:\\d\\d, contado pelo servidor`) });
    await expect(volta).toBeVisible();
    await foto(a.page, "home-voltar-ao-torneio-800x360");
    await volta.click();
    // direto no torneio: sem pedir apelido nem avatar, e com o nome da inscrição
    await expect(a.page.locator(".hm-avdialogo")).toHaveCount(0);
    await expect(a.page.getByText("Ana").first()).toBeVisible({ timeout: 20_000 });
    await expect(a.page.getByText("Jogador", { exact: true })).toHaveCount(0);
    await expect(a.page.getByLabel("Código do torneio")).toHaveCount(0);
  } finally { await a.ctx.close(); await b.ctx.close(); }
});
