/**
 * SAIR DE UMA PARTIDA COM AMIGOS (30/11/2026) — duas pessoas em navegadores separados e o servidor real.
 *
 *   • "Sair" e o VOLTAR do aparelho abrem as três opções, para o anfitrião e para o convidado;
 *   • ausentar-se guarda o lugar: o outro segue jogando, e a volta traz o MESMO lugar e as MESMAS cartas;
 *   • abandonar pede confirmação, tira o botão de volta e não prende ninguém;
 *   • recarregar a página continua permitindo voltar; a sala que acabou some da Home;
 *   • a Home de OUTRA ABA nunca derruba a aba que está jogando.
 */
import { test, expect, type Page } from "@playwright/test";
import { entrarNaSala, mesaEmPartida } from "./helpers/multiplayer.js";

test.beforeEach(({}, ti) => { test.skip(ti.project.name !== "667x375", "comportamento; as telas são fixadas aqui"); });

const dialogo = (p: Page) => p.getByRole("alertdialog").filter({ hasText: "partida" });
const sair = (p: Page) => p.getByRole("button", { name: "Sair", exact: true }).first();
const voltarBtn = (p: Page) => p.getByRole("button", { name: "Voltar para a minha sala" });
const credencial = (p: Page) => p.evaluate(() => localStorage.getItem("king:recovery"));
/** As cartas da própria mão, na ordem da tela. */
const mao = (p: Page) => p.locator(".hand .card").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? e.textContent ?? ""));
const abrirAmigos = async (p: Page) => {
  await expect(p.getByRole("button", { name: "Jogar com amigos" })).toBeVisible({ timeout: 15_000 });
  await p.getByRole("button", { name: "Jogar com amigos" }).click();
};

test("as três opções para o anfitrião e o convidado, no Sair e no VOLTAR; continuar não sai; cabe no celular", async ({ browser }) => {
  test.setTimeout(150_000);
  const { anfitriao, convidado, fechar } = await mesaEmPartida(browser, { width: 667, height: 375 });
  try {
    for (const p of [convidado, anfitriao]) {
      await sair(p).click();
      await expect(dialogo(p).getByRole("button")).toHaveText(["Continuar jogando", "Ausentar-me temporariamente", "Abandonar partida"]);
      for (const vp of [{ width: 667, height: 375 }, { width: 740, height: 320 }, { width: 800, height: 360 }, { width: 852, height: 300 }, { width: 852, height: 393 }]) {
        await p.setViewportSize(vp);
        for (const el of [dialogo(p), ...(await dialogo(p).getByRole("button").all())]) {
          const b = (await el.boundingBox())!;
          expect(b.x, JSON.stringify(vp)).toBeGreaterThanOrEqual(-0.5);
          expect(b.y, JSON.stringify(vp)).toBeGreaterThanOrEqual(-0.5);
          expect(b.x + b.width, JSON.stringify(vp)).toBeLessThanOrEqual(vp.width + 0.5);
          expect(b.y + b.height, JSON.stringify(vp)).toBeLessThanOrEqual(vp.height + 0.5);
        }
        if (process.env.KING_SHOTS && p === convidado) await p.screenshot({ path: `${process.env.KING_SHOTS}/saida-${vp.width}x${vp.height}.png` });
      }
      await p.setViewportSize({ width: 667, height: 375 });
      await dialogo(p).getByRole("button", { name: "Continuar jogando" }).click();
      await expect(dialogo(p)).toHaveCount(0);
      // o VOLTAR do aparelho: abre, fecha, e abre de novo — sem nunca sair da mesa
      for (const aberto of [1, 0, 1]) {
        await p.evaluate(() => history.back());
        await expect(dialogo(p)).toHaveCount(aberto);
        await expect(p.locator(".mesa")).toBeVisible();
      }
      // abandonar pede a segunda confirmação, e dá para desistir dela
      await dialogo(p).getByRole("button", { name: "Abandonar partida" }).click();
      const avisaAnfitriao = dialogo(p).getByText("passa a ser o anfitrião");
      await expect(avisaAnfitriao).toHaveCount(p === anfitriao ? 1 : 0);
      await dialogo(p).getByRole("button", { name: "Não, voltar" }).click();
      await p.keyboard.press("Escape");
      await expect(dialogo(p)).toHaveCount(0);
      expect(await credencial(p)).not.toBeNull();
    }
  } finally { await fechar(); }
});

test("AUSENTAR e VOLTAR: mesmo lugar e mesmas cartas; o outro segue; recarregar também permite voltar", async ({ browser }) => {
  test.setTimeout(150_000);
  const { anfitriao, convidado, fechar } = await mesaEmPartida(browser, { width: 667, height: 375 });
  try {
    for (const p of [convidado, anfitriao]) {
      const outro = p === convidado ? anfitriao : convidado;
      const antes = await mao(p);
      expect(antes.length).toBeGreaterThan(0);
      await sair(p).click();
      await dialogo(p).getByRole("button", { name: "Ausentar-me temporariamente" }).click();
      await abrirAmigos(p);
      await expect(voltarBtn(p)).toBeVisible({ timeout: 5_000 });
      await expect(outro.locator(".mesa"), "o outro continua na mesa").toBeVisible();
      await voltarBtn(p).click();
      await expect(p.locator(".mesa")).toBeVisible({ timeout: 20_000 });
      await expect(p.locator(".sl-lugares"), "nunca a sala de espera").toHaveCount(0);
      // o servidor pode ter jogado por ela: as cartas de agora têm de ser das que ela já tinha
      const depois = await mao(p);
      expect(depois.length).toBeGreaterThan(0);
      for (const c of depois) expect(antes, "carta que não era dela").toContain(c);
    }
    // INTERRUPÇÃO INVOLUNTÁRIA: recarregar cai na Home, e a volta continua lá
    const antes = await mao(convidado);
    await convidado.reload();
    await abrirAmigos(convidado);
    await voltarBtn(convidado).click({ timeout: 10_000 });
    await expect(convidado.locator(".mesa")).toBeVisible({ timeout: 20_000 });
    for (const c of await mao(convidado)) expect(antes).toContain(c);
  } finally { await fechar(); }
});

test("ABANDONAR (convidado e anfitrião): confirma, tira a volta e o outro segue; entrar pelo código não mostra a sala de espera", async ({ browser }) => {
  test.setTimeout(180_000);
  for (const quem of ["convidado", "anfitriao"] as const) {
    const m = await mesaEmPartida(browser, { width: 667, height: 375 });
    try {
      const p = m[quem];
      const outro = quem === "convidado" ? m.anfitriao : m.convidado;
      const codigo = (await credencial(p))!.split(":")[0];
      await sair(p).click();
      await dialogo(p).getByRole("button", { name: "Abandonar partida" }).click();
      await dialogo(p).getByRole("button", { name: "Sim, abandonar de vez" }).click();
      await abrirAmigos(p);
      expect(await credencial(p)).toBeNull();
      await p.waitForTimeout(2_000);
      await expect(voltarBtn(p)).toHaveCount(0);
      await expect(outro.locator(".mesa")).toBeVisible();
      await expect(outro.getByRole("alertdialog").filter({ hasText: "partida" })).toHaveCount(0);
      if (quem === "convidado") {
        // quem volta pelo CÓDIGO no meio da mão espera a mesa, e não vê o "Estou pronto" da sala
        const campos = p.locator(".hm-online input");
        await campos.first().fill("Raiza");
        await campos.last().fill(codigo);
        await p.getByRole("button", { name: "Entrar na sala" }).click();
        const seletor = p.locator(".hm-avdialogo");
        if (await seletor.count()) await p.locator('.hm-avdialogo .hm-av[aria-label="Panda"]').click();
        await expect(p.getByText("Entrando na partida").or(p.locator(".mesa"))).toBeVisible({ timeout: 20_000 });
        await expect(p.getByRole("button", { name: /Estou pronto/ })).toHaveCount(0);
        await expect(p.locator(".mesa")).toBeVisible({ timeout: 60_000 });
      }
    } finally { await m.fechar(); }
  }
});

test("a Home de OUTRA ABA não pergunta pela sala e não derruba quem está jogando", async ({ browser }) => {
  test.setTimeout(120_000);
  const { convidado, fechar } = await mesaEmPartida(browser, { width: 667, height: 375 });
  try {
    const outraAba = await convidado.context().newPage();
    const perguntas: string[] = [];
    outraAba.on("request", (r) => { if (r.url().includes("/matchmake/reconnect/")) perguntas.push(r.url()); });
    const caiu: string[] = [];
    convidado.on("console", (m) => { if (m.text().includes("Colyseus reconnection")) caiu.push(m.text()); });
    const antes = await credencial(convidado);
    await outraAba.goto("/");
    await abrirAmigos(outraAba);
    await expect(voltarBtn(outraAba), "não dá para saber: a volta continua à mão").toBeVisible({ timeout: 5_000 });
    await outraAba.waitForTimeout(4_000);
    expect(perguntas, "perguntou com uma sala aberta em outra aba").toEqual([]);
    expect(caiu).toEqual([]);
    expect(await credencial(convidado)).toBe(antes);
    await expect(convidado.locator(".mesa")).toBeVisible();
    // sem ninguém na sala, a mesma Home pergunta — e só pela rota da volta
    await sair(convidado).click();
    await dialogo(convidado).getByRole("button", { name: "Ausentar-me temporariamente" }).click();
    await outraAba.reload();
    await expect.poll(() => perguntas.length, { timeout: 10_000 }).toBeGreaterThan(0);
    await abrirAmigos(outraAba);
    await expect(voltarBtn(outraAba)).toBeVisible();
    expect(await credencial(convidado), "perguntar não gasta a credencial").toBe(antes);
    await voltarBtn(outraAba).click();
    await expect(outraAba.locator(".mesa")).toBeVisible({ timeout: 20_000 });
  } finally { await fechar(); }
});

test("TROCAR DE SALA com um lugar guardado pergunta antes; cancelar não perde a volta", async ({ browser }) => {
  test.setTimeout(120_000);
  const { convidado: p, fechar } = await mesaEmPartida(browser, { width: 667, height: 375 });
  try {
    await sair(p).click();
    await dialogo(p).getByRole("button", { name: "Ausentar-me temporariamente" }).click();
    await abrirAmigos(p);
    await expect(voltarBtn(p)).toBeVisible({ timeout: 5_000 });
    const antes = await credencial(p);
    const pergunta = p.getByRole("alertdialog").filter({ hasText: "outra sala" });
    await p.getByRole("button", { name: "Criar uma sala" }).click();
    await expect(pergunta.getByRole("button")).toHaveText(["Voltar para a minha sala", "Cancelar", "Ir para outra sala"]);
    await pergunta.getByRole("button", { name: "Cancelar" }).click();
    await expect(p.locator(".hm-avdialogo")).toHaveCount(0);
    expect(await credencial(p)).toBe(antes);

    // ANTES de o servidor confirmar a volta (convite com o código preenchido): pergunta do mesmo jeito
    await p.route("**/matchmake/reconnect/**", async (r) => { await new Promise((ok) => setTimeout(ok, 1_200)); await r.continue().catch(() => {}); });
    await p.goto("/");
    await p.getByRole("button", { name: "Jogar com amigos" }).click();
    await p.locator(".hm-online input").last().fill("0000");
    await p.getByRole("button", { name: "Entrar na sala" }).click();
    await expect(pergunta).toBeVisible({ timeout: 1_000 });
    await pergunta.getByRole("button", { name: "Cancelar" }).click();
    expect(await credencial(p)).toBe(antes);
    await p.unrouteAll({ behavior: "wait" });

    // o código da PRÓPRIA sala é a volta, e não uma troca: sem pergunta, sem avatar, direto à mesa
    await p.locator(".hm-online input").last().fill(antes!.split(":")[0]);
    await p.getByRole("button", { name: "Entrar na sala" }).click();
    await expect(p.locator(".mesa")).toBeVisible({ timeout: 20_000 });
    await expect(pergunta).toHaveCount(0);
  } finally { await fechar(); }
});

test("EXPIRAÇÃO: todos ausentes, a sala fecha em 2 minutos, e a volta some sozinha da Home", async ({ browser }) => {
  test.setTimeout(300_000);
  const { anfitriao, convidado, fechar } = await mesaEmPartida(browser, { width: 667, height: 375 });
  try {
    for (const p of [convidado, anfitriao]) {
      await sair(p).click();
      await dialogo(p).getByRole("button", { name: "Ausentar-me temporariamente" }).click();
      await abrirAmigos(p);
    }
    await expect(voltarBtn(anfitriao)).toBeVisible({ timeout: 5_000 });
    // antes dos 2 minutos a volta vale; depois, some sem a pessoa tocar em nada
    await anfitriao.waitForTimeout(60_000);
    await expect(voltarBtn(anfitriao)).toBeVisible();
    await expect(voltarBtn(anfitriao)).toHaveCount(0, { timeout: 120_000 });
    expect(await credencial(anfitriao)).toBeNull();
  } finally { await fechar(); }
});

test("no LOBBY não há partida a perder: sai direto, e o lugar fica livre na hora", async ({ browser }) => {
  test.setTimeout(90_000);
  const ctx = await browser.newContext({ viewport: { width: 667, height: 375 } });
  const ctx2 = await browser.newContext({ viewport: { width: 667, height: 375 } });
  try {
    const a = await ctx.newPage();
    const b = await ctx2.newPage();
    const { criarSala } = await import("./helpers/multiplayer.js");
    const codigo = await criarSala(a, "Tito", "Sapo");
    await entrarNaSala(b, codigo, "Raiza", "Panda");
    await expect(a.getByText("Raiza")).toBeVisible({ timeout: 10_000 });
    await b.getByRole("button", { name: "Sair", exact: true }).click();
    await expect(b.getByRole("button", { name: "Jogar com amigos" })).toBeVisible({ timeout: 10_000 });
    expect(await credencial(b)).toBeNull();
    await expect(a.getByText("Raiza")).toHaveCount(0, { timeout: 10_000 });
  } finally { await ctx.close(); await ctx2.close(); }
});
