/**
 * MINI-TORNEIO ONLINE — ponta a ponta, dois navegadores independentes, contas diferentes.
 *
 * O caminho inteiro pela interface: Home → "Jogar com amigos" → "🏆 Mini-torneio online" → criar
 * (anfitriã) / entrar com o código (convidado) → lobby com os dois → confirmar → iniciar → cada um
 * cai na PRÓPRIA mesa (a Mesa multiplayer de sempre, numa KingRoom do torneio) → volta à chave →
 * as mesas terminam (o servidor joga por quem saiu da mesa: assistência) → fases avançam sozinhas →
 * campeão único na chave dos dois aparelhos.
 *
 * Nada é simulado no navegador: as partidas são do servidor de jogo compilado deste commit, e quem
 * classifica e avança é ele. Os prazos de BOT e de AUSENTE é que são curtos (tests-torneio/servidor.mjs).
 */
import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";

let seq = 0;
/** Um `sub` de UUID único por pessoa — é a "conta" que o emissor local assina. */
const novaConta = () => `00000000-0000-4000-a000-${Date.now().toString(16).slice(-8)}${String(++seq).padStart(4, "0")}`;

async function pessoa(browser: Browser, viewport: { width: number; height: number }): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const sub = novaConta();
  await ctx.addInitScript((s) => {
    try {
      localStorage.setItem("king:e2e-sub", s);
      localStorage.setItem("king.audio", JSON.stringify({ music: false, sfx: false, haptics: false, musicVol: 0, sfxVol: 0 }));
      localStorage.setItem("king:tutorial", JSON.stringify({ iniciado: true, concluido: true, passo: 0 }));
    } catch { /* sem storage */ }
  }, sub);
  return { ctx, page: await ctx.newPage() };
}

/** Home → painel de amigos → apelido → "Mini-torneio online" → avatar. Chega na tela de entrada do torneio. */
async function abrirTorneioOnline(page: Page, apelido: string, avatar: string): Promise<void> {
  await page.goto("/");
  await page.getByRole("button", { name: "Jogar com amigos" }).click();
  await page.locator(".hm-online input").first().fill(apelido);
  await page.getByRole("button", { name: /Mini-torneio online/ }).click();
  await page.locator(`.hm-avdialogo .sa-av[aria-label="${avatar}"]`).click();
  await expect(page.getByRole("heading", { name: "Mini-torneio online" })).toBeVisible({ timeout: 20_000 });
}

/**
 * Sai da mesa pelo painel de saída (27/11/2026): "Ausentar-me" — o servidor joga por ela — e, se
 * `voltar`, volta à chave pelo "Voltar ao torneio" (a mesa não reabre sozinha depois da ausência).
 */
async function ausentar(page: Page, voltar = true): Promise<void> {
  await page.locator(".mesa .btn.ghost", { hasText: "Sair" }).click();
  await page.getByRole("button", { name: "Ausentar-me (volto em até 5 min)" }).click();
  if (!voltar) return;
  await page.getByRole("button", { name: /Voltar ao torneio/ }).click();
  await expect(page.locator(".tn-chave")).toBeVisible({ timeout: 20_000 });
}

/** Nada vaza para o lado: a página nunca ganha rolagem horizontal. */
async function semRolagemLateral(page: Page): Promise<void> {
  const r = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, w: window.innerWidth }));
  expect(r.sw, "rolagem horizontal").toBeLessThanOrEqual(r.w);
}

/** Enquanto não houver campeão: se a Mesa abrir (mesa nova designada), confere e volta à chave. */
async function acompanharAteCampeao(pages: Page[], prazoMs = 240_000): Promise<void> {
  const fim = Date.now() + prazoMs;
  while (Date.now() < fim) {
    for (const page of pages) {
      if (await page.locator(".mesa").isVisible().catch(() => false)) {
        await semRolagemLateral(page);
        await ausentar(page).catch(() => undefined);
      }
      const placarFinal = page.getByRole("button", { name: "Home" });
      if (await placarFinal.isVisible().catch(() => false)) await placarFinal.click().catch(() => undefined);
    }
    // o INTERVALO entre fases: quem é esperado toca "Estou pronto" (a fase começa antes dos 5 s)
    for (const page of pages) await page.getByRole("button", { name: "Estou pronto" }).click({ timeout: 500 }).catch(() => undefined);
    const prontos = await Promise.all(pages.map((p) => p.locator(".tno-faixa-campeao").isVisible().catch(() => false)));
    if (prontos.every(Boolean)) return;
    await pages[0].waitForTimeout(500);
  }
  throw new Error("o torneio não chegou ao campeão no prazo");
}

test("dois amigos e 14 bots: lobby, mesas reais, chave ao vivo e campeão único", async ({ browser }, info) => {
  const viewport = info.project.use.viewport!;
  const a = await pessoa(browser, viewport);
  const b = await pessoa(browser, viewport);
  try {
    // ── a anfitriã cria ──
    await abrirTorneioOnline(a.page, "Ana", "Coruja");
    await semRolagemLateral(a.page);
    await a.page.getByRole("button", { name: /Criar Mini-torneio online/ }).click();
    const cod = a.page.locator(".tno-codigo-num");
    await expect(cod).toHaveText(/^\d{6}$/, { timeout: 20_000 });
    const codigo = (await cod.textContent())!.trim();
    await semRolagemLateral(a.page);

    // ── o convidado entra pelo código ──
    await abrirTorneioOnline(b.page, "Beto", "Sapo");
    await b.page.getByLabel("Código do torneio").fill(codigo);
    await b.page.getByRole("button", { name: "Entrar no torneio" }).click();
    for (const p of [a.page, b.page]) {
      await expect(p.locator(".tno-inscrito")).toHaveCount(2, { timeout: 20_000 });
      await expect(p.locator(".tno-inscrito", { hasText: "Ana" })).toContainText("anfitrião");
    }
    // só a anfitriã vê o "Iniciar"
    await expect(b.page.getByRole("button", { name: /Iniciar torneio/ })).toHaveCount(0);

    // ── confirmam e a anfitriã inicia ──
    await a.page.getByRole("button", { name: /Confirmar participação/ }).click();
    await b.page.getByRole("button", { name: /Confirmar participação/ }).click();
    await expect(a.page.getByText(/2\s*humanos confirmados/)).toBeVisible({ timeout: 10_000 });
    await expect(a.page.getByText(/14\s*vagas viram bots/)).toBeVisible();
    await a.page.getByRole("button", { name: /Iniciar torneio/ }).click();

    // ── cada um cai na própria mesa: a Mesa multiplayer de verdade ──
    for (const p of [a.page, b.page]) {
      await expect(p.locator(".mesa")).toBeVisible({ timeout: 30_000 });
      await semRolagemLateral(p);
    }
    // ── volta à chave: a chave inteira, humanos e bots, a fase e a situação ──
    for (const p of [a.page, b.page]) await ausentar(p);
    for (const p of [a.page, b.page]) {
      await expect(p.locator(".tn-chave")).toBeVisible({ timeout: 10_000 });
      await expect(p.locator(".tn-col")).toHaveCount(3); // Mesas iniciais → Semifinal → Final
      await expect(p.getByText(/2 humanos e 14 bots/)).toBeVisible();
      await semRolagemLateral(p);
    }

    // ── as mesas terminam no servidor; fases avançam; campeão único nos dois aparelhos ──
    await acompanharAteCampeao([a.page, b.page]);
    const textoA = await a.page.locator(".tno-faixa-campeao").textContent();
    const textoB = await b.page.locator(".tno-faixa-campeao").textContent();
    // os dois aparelhos leem o MESMO desfecho do servidor (o campeão ou "você venceu")
    expect(textoA?.length).toBeGreaterThan(0);
    expect(textoB?.length).toBeGreaterThan(0);
    for (const p of [a.page, b.page]) {
      await expect(p.locator(".tn-col").last().locator(".tn-selo[aria-label='campeão']")).toHaveCount(1);
      await semRolagemLateral(p);
    }

    // ── o PÓDIO: os quatro da mesa final, na ordem oficial, iguais nos dois aparelhos ──
    const podio = async (p: Page) => {
      await expect(p.locator(".tno-podio > li")).toHaveCount(4);
      return p.locator(".tno-podio > li").evaluateAll((ls) => ls.map((l) => ({
        classe: [...l.classList].filter((c) => c.startsWith("tno-lugar-")).join(),
        nome: (l.querySelector(".tno-lugar-nome")?.textContent ?? "").replace(" (você)", ""),
        pts: l.querySelector(".tno-lugar-pts")?.textContent ?? null,
      })));
    };
    const [pa, pb] = [await podio(a.page), await podio(b.page)];
    expect(pa, "os dois aparelhos veem o mesmo pódio").toEqual(pb);
    expect(pa.map((l) => l.classe)).toEqual(["tno-lugar-1", "tno-lugar-2", "tno-lugar-3", "tno-lugar-4"]);
    expect(new Set(pa.map((l) => l.nome)).size, "quatro pessoas distintas").toBe(4);
    for (const p of [a.page, b.page]) {
      // o 1º do pódio é o ♛ da final, e o pódio segue a ORDEM da mesa final da chave (o servidor)
      const final = p.locator(".tn-col").last().locator(".tn-linha");
      const ordemDaFinal = (await final.locator(".tn-nome").allTextContents()).map((t) => t.replace(/ bot$/, "").replace(/bot$/, "").trim());
      expect(pa.map((l) => l.nome.replace(/ bot$/, "").trim()), "pódio ≠ ordem da mesa final").toEqual(ordemDaFinal);
      expect(await final.first().locator(".tn-selo[aria-label='campeão']").count(), "o 1º da final é o campeão").toBe(1);
      await expect(p.locator(".tno-lugar-1")).toHaveCount(1);
    }

    // telas: o pódio cabe sem rolar de lado e sem se sobrepor (e a chave continua lá)
    const telas = info.project.name === "800x360"
      ? [viewport, { width: 852, height: 300 }, { width: 740, height: 320 }, { width: 375, height: 812 }]
      : [viewport];
    for (const t of telas) {
      await a.page.setViewportSize(t);
      await a.page.waitForTimeout(250);
      const m = await a.page.evaluate(() => {
        const cx = [...document.querySelectorAll(".tno-podio > li")].map((e) => e.getBoundingClientRect());
        const toca = cx.some((x, i) => cx.some((y, j) => i < j && x.left < y.right - 0.5 && y.left < x.right - 0.5 && x.top < y.bottom - 0.5 && y.top < x.bottom - 0.5));
        return { toca, fora: cx.some((x) => x.left < -0.5 || x.right > innerWidth + 0.5), chave: !!document.querySelector(".tn-chave") };
      });
      expect(m, `${t.width}×${t.height}: pódio`).toEqual({ toca: false, fora: false, chave: true });
      await semRolagemLateral(a.page);
      const pasta = process.env.KING_SHOTS;
      if (pasta) await a.page.screenshot({ path: `${pasta}/podio-${t.width}x${t.height}.png` });
    }
  } finally {
    await a.ctx.close();
    await b.ctx.close();
  }
});

test("o código não é credencial: depois do início, quem não é participante não entra", async ({ browser }, info) => {
  const viewport = info.project.use.viewport!;
  const a = await pessoa(browser, viewport);
  const b = await pessoa(browser, viewport);
  const c = await pessoa(browser, viewport);
  try {
    await abrirTorneioOnline(a.page, "Ana", "Coruja");
    await a.page.getByRole("button", { name: /Criar Mini-torneio online/ }).click();
    const codigo = (await a.page.locator(".tno-codigo-num").textContent({ timeout: 20_000 }))!.trim();
    await abrirTorneioOnline(b.page, "Beto", "Sapo");
    await b.page.getByLabel("Código do torneio").fill(codigo);
    await b.page.getByRole("button", { name: "Entrar no torneio" }).click();
    await expect(a.page.locator(".tno-inscrito")).toHaveCount(2, { timeout: 20_000 });
    await a.page.getByRole("button", { name: /Confirmar participação/ }).click();
    await b.page.getByRole("button", { name: /Confirmar participação/ }).click();
    await expect(a.page.getByText(/2\s*humanos confirmados/)).toBeVisible({ timeout: 10_000 });
    await a.page.getByRole("button", { name: /Iniciar torneio/ }).click();
    await expect(a.page.locator(".mesa")).toBeVisible({ timeout: 30_000 });

    await abrirTorneioOnline(c.page, "Carla", "Leão");
    await c.page.getByLabel("Código do torneio").fill(codigo);
    await c.page.getByRole("button", { name: "Entrar no torneio" }).click();
    await expect(c.page.getByRole("alert")).toContainText("já começou", { timeout: 20_000 });
    await semRolagemLateral(c.page);
  } finally {
    await a.ctx.close();
    await b.ctx.close();
    await c.ctx.close();
  }
});
