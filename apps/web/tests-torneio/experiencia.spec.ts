/**
 * A EXPERIÊNCIA DO TORNEIO COM AMIGOS (30/11/2026), com dois navegadores, contas diferentes e o servidor compilado:
 *   • o código se copia com um toque, e só ele;
 *   • o anfitrião escolhe a toalha com prévia, as bloqueadas mostram o nível, e as duas mesas abrem com ela;
 *   • quem fica na mesa é avisado, pelo nome: ausência, retorno, queda e abandono, sem impedir a jogada.
 * As fases e o reinício estão em apps/server/src/rooms/torneioExperiencia.test.ts. Com KING_SHOTS, grava as telas.
 */
import { test, expect, type Browser, type Page } from "@playwright/test";

let seq = 0;
async function pessoa(browser: Browser, viewport: { width: number; height: number }) {
  const ctx = await browser.newContext({ viewport, hasTouch: true, isMobile: true, permissions: ["clipboard-read", "clipboard-write"] });
  await ctx.addInitScript((s) => { try {
    if (!localStorage.getItem("king:e2e-sub")) localStorage.setItem("king:e2e-sub", s);
    localStorage.setItem("king.audio", JSON.stringify({ music: false, sfx: false, haptics: false, musicVol: 0, sfxVol: 0 }));
    localStorage.setItem("king:tutorial", JSON.stringify({ iniciado: true, concluido: true, passo: 0 }));
  } catch { /* sem storage */ } }, `00000000-0000-4000-e000-${Date.now().toString(16).slice(-8)}${String(++seq).padStart(4, "0")}`);
  return { ctx, page: await ctx.newPage() };
}
async function abrirTorneio(p: Page, nome: string, avatar: string) {
  await p.goto("/");
  await p.getByRole("button", { name: "Jogar com amigos" }).click();
  await p.locator(".hm-online input").first().fill(nome);
  await p.getByRole("button", { name: /🏆 Mini-torneio online/ }).click();
  await p.locator(`.hm-avdialogo .sa-av[aria-label="${avatar}"]`).click();
  await expect(p.getByRole("heading", { name: "Mini-torneio online" })).toBeVisible({ timeout: 20_000 });
}
async function voltarParaAMesa(p: Page) {
  await p.getByRole("button", { name: /Voltar ao torneio/ }).first().click({ timeout: 15_000 });
  const ir = p.getByRole("button", { name: /Ir para a mesa/ });
  await expect(ir.or(p.locator(".mesa")).first()).toBeVisible({ timeout: 20_000 });
  if (await ir.isVisible()) await ir.click();
  await expect(p.locator(".mesa")).toBeVisible({ timeout: 20_000 });
}

test("copiar, toalha e notícias da mesa", async ({ browser }, info) => {
  test.setTimeout(240_000);
  const viewport = info.project.use.viewport!;
  const foto = async (p: Page, nome: string) => {
    if (process.env.KING_SHOTS) await p.screenshot({ path: `${process.env.KING_SHOTS}/${nome}-${info.project.name}.png` });
  };
  const [a, b] = [await pessoa(browser, viewport), await pessoa(browser, viewport)];
  try {
    expect(await (await fetch(`http://127.0.0.1:${process.env.PORTA_DE_CONTROLE ?? 2571}/juntos`, { method: "POST" })).text()).toBe("ok");
    await abrirTorneio(a.page, "Ana", "Coruja");
    await a.page.getByRole("button", { name: /Criar Mini-torneio online: 16/ }).click();

    // ── copiar só o código ──
    const copiar = a.page.getByRole("button", { name: /^Copiar o código/ });
    await expect(copiar).toHaveText(/^\d{6}$/, { timeout: 20_000 });
    const codigo = (await copiar.textContent())!.trim();
    const linha = a.page.locator(".tno-codigo");
    const antes = await linha.boundingBox();
    const alvo = await copiar.evaluate((el) => { const s = getComputedStyle(el, "::after"); return el.getBoundingClientRect().height - parseFloat(s.top) - parseFloat(s.bottom); });
    expect(alvo, "área de toque do código").toBeGreaterThanOrEqual(44);
    expect(antes!.height, "a linha do código não cresce").toBeLessThanOrEqual(34.5);
    await copiar.tap();
    await expect(a.page.getByText("Código copiado!")).toBeVisible();
    expect(await linha.boundingBox(), "a confirmação não mexe na linha").toEqual(antes);
    expect(await a.page.evaluate(() => navigator.clipboard.readText())).toBe(codigo);
    await expect(a.page.getByRole("button", { name: "Convidar" })).toBeVisible();
    await foto(a.page, "lobby-copiado");
    await expect(a.page.getByText("Código copiado!"), "a confirmação some").toHaveCount(0, { timeout: 5_000 });
    await expect(copiar).toHaveText(codigo);

    await abrirTorneio(b.page, "Rafael", "Sapo");
    await b.page.getByLabel("Código do torneio").fill(codigo);
    await b.page.getByRole("button", { name: "Entrar no torneio" }).click();
    await expect(a.page.locator(".tno-inscrito")).toHaveCount(2, { timeout: 20_000 });

    // ── a toalha: só o anfitrião escolhe; as bloqueadas mostram o nível; a prévia acompanha a escolha ──
    await expect(b.page.getByText("Toalha do anfitrião: Noite Imperial")).toBeVisible();
    await expect(b.page.getByRole("button", { name: /Toalha/ })).toHaveCount(0);
    await a.page.getByRole("button", { name: /Toalha: Noite Imperial/ }).click();
    const painel = a.page.getByRole("region", { name: "Toalha das mesas do torneio" });
    await expect(painel.getByRole("radio")).toHaveCount(6);
    for (const nivel of [3, 8, 10, 12]) await expect(painel.getByText(`🔒 Nível ${nivel}`, { exact: true })).toBeVisible();
    await expect(painel.getByRole("radio", { name: /Azul Royal/ })).toBeDisabled();
    await painel.getByRole("radio", { name: "Verde Clássica" }).click();
    await expect(painel.locator(".tno-toalha-previa")).toHaveAttribute("data-tema", "verde", { timeout: 10_000 });
    await expect(b.page.getByText("Toalha do anfitrião: Verde Clássica")).toBeVisible();
    await painel.scrollIntoViewIfNeeded();
    for (const x of await painel.getByRole("radio").all()) {
      const c = (await x.boundingBox())!;
      expect(c.x).toBeGreaterThanOrEqual(0);
      expect(c.x + c.width).toBeLessThanOrEqual(viewport.width);
    }
    expect(await a.page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    // abrir a toalha não corta a lista de inscritos nem esconde as ações
    const inteira = () => a.page.evaluate(() => {
      const ul = document.querySelector(".tno-inscritos")!.getBoundingClientRect();
      return [...document.querySelectorAll(".tno-inscrito")].every((li) => li.getBoundingClientRect().bottom <= ul.bottom + 1);
    });
    expect(await inteira(), "inscritos inteiros com a toalha aberta").toBe(true);
    await expect(a.page.getByRole("button", { name: /Confirmar participação/ })).toBeInViewport({ ratio: 1 });
    await foto(a.page, "lobby-toalha");
    await a.page.getByRole("button", { name: "Concluir toalha" }).click();
    await expect(painel).toHaveCount(0);
    expect(await inteira(), "inscritos inteiros com a toalha fechada").toBe(true);
    await foto(a.page, "lobby-anfitriao");
    await foto(b.page, "lobby-convidado");

    for (const x of [a, b]) await x.page.getByRole("button", { name: /Confirmar participação/ }).click();
    await expect(a.page.getByRole("button", { name: /Iniciar torneio/ })).toBeEnabled({ timeout: 10_000 });
    await a.page.getByRole("button", { name: /Iniciar torneio/ }).click();
    for (const x of [a, b]) await expect(x.page.locator(".mesa")).toHaveAttribute("data-tema", "verde", { timeout: 30_000 });

    // ── ausência, com o prazo do servidor ──
    const aviso = a.page.locator(".tno-aviso");
    await expect(aviso).toHaveCount(0);
    await b.page.getByRole("button", { name: "Sair", exact: true }).first().click();
    await b.page.getByRole("button", { name: /Ausentar-me/ }).click();
    await expect(aviso).toHaveText(/Rafael se ausentou temporariamente\. Um bot jogará em seu lugar\. Prazo para voltar: [45]:\d\d\./, { timeout: 10_000 });
    await foto(a.page, "aviso-ausente");
    // Durante 4 s (o relógio aparece e fica crítico, as cartas entram na vaza): nada que se usa para jogar é coberto.
    const tocados = await a.page.evaluate(async () => {
      const achados = new Set<string>(), vistos = new Set<string>();
      const fim = performance.now() + 4_000;
      while (performance.now() < fim) {
        const w = document.querySelector(".tno-aviso")?.getBoundingClientRect();
        if (w) for (const s of [".hud", ".trumpslot", ".mprelogio", ".opp.left", ".opp.right", ".youtag", ".hand .card", ".trick .slot", ".topbtn button", ".suavez"]) {
          for (const el of document.querySelectorAll(s)) {
            const r = el.getBoundingClientRect();
            vistos.add(s);
            if (r.width && r.left < w.right - 1 && r.right > w.left + 1 && r.top < w.bottom - 1 && r.bottom > w.top + 1) achados.add(s);
          }
        }
        await new Promise((ok) => requestAnimationFrame(ok));
      }
      return { achados: [...achados], vistos: [...vistos] };
    });
    console.log(info.project.name, "presentes durante o aviso:", tocados.vistos.join(" "));
    expect(tocados.achados, "o aviso cobre algo da jogada").toEqual([]);
    // dentro da tela e sem receber toque
    const c = (await aviso.boundingBox())!;
    expect(c.x).toBeGreaterThanOrEqual(0);
    expect(c.x + c.width).toBeLessThanOrEqual(viewport.width);
    expect(c.y + c.height, "fica na parte de cima").toBeLessThanOrEqual(viewport.height / 2);
    expect(await a.page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest(".tno-avisos"), [c.x + c.width / 2, c.y + c.height / 2])).toBe(false);
    await expect(aviso, "some sozinho").toHaveCount(0, { timeout: 12_000 });

    // ── retorno: só quando senta de novo, com a mesma toalha ──
    await voltarParaAMesa(b.page);
    await expect(aviso).toHaveText(/Rafael retornou à partida\./, { timeout: 10_000 });
    await foto(a.page, "aviso-voltou");
    await expect(b.page.locator(".mesa")).toHaveAttribute("data-tema", "verde");
    await expect(aviso).toHaveCount(0, { timeout: 12_000 });

    // ── queda de verdade: a página fecha, sem avisar ninguém; depois, volta pela Home ──
    await b.page.close();
    await expect(aviso).toHaveText(/Rafael perdeu a conexão\. Um bot jogará em seu lugar, se for preciso\. Prazo para voltar: 4:\d\d\./, { timeout: 15_000 });
    await foto(a.page, "aviso-caiu");
    const b2 = await b.ctx.newPage();
    await b2.goto("/");
    await b2.getByRole("button", { name: "Jogar com amigos" }).click();
    await voltarParaAMesa(b2);
    await expect(aviso).toHaveText(/Rafael retornou à partida\./, { timeout: 15_000 });
    await expect(b2.locator(".mesa")).toHaveAttribute("data-tema", "verde");
    await expect(b2.locator(".tno-aviso"), "quem voltou não recebe notícia antiga").toHaveCount(0);

    // ── abandono ──
    await b2.getByRole("button", { name: "Sair", exact: true }).first().click();
    await b2.getByRole("button", { name: "Abandonar o torneio" }).click();
    await b2.getByRole("button", { name: /Sim, abandonar de vez/ }).click();
    await expect(aviso).toHaveText(/Rafael abandonou o torneio\. Um bot jogará em seu lugar até o fim\./, { timeout: 10_000 });
    await foto(a.page, "aviso-abandonou");
    await expect(a.page.locator(".mesa")).toHaveAttribute("data-tema", "verde");
  } finally { await a.ctx.close(); await b.ctx.close(); }
});
