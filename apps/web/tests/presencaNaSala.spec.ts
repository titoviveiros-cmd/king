/**
 * QUEM SAI DE UMA PARTIDA COM AMIGOS (01/12/2026), na tela, com o servidor real: as mesmas notícias do torneio
 * (ausência, queda, volta e abandono), pelo nome, e o bot que fica com o lugar. As regras do servidor, com 2, 3 e
 * 4 pessoas e a partida até o fim, estão em apps/server/src/rooms/presencaNaSala.test.ts.
 */
import { test, expect, type Browser, type Page } from "@playwright/test";
import { criarSala, entrarNaSala, mesaEmPartida } from "./helpers/multiplayer.js";

const TELAS = ["667x375", "740x320", "800x360", "852x300", "852x393"];
const sair = (p: Page) => p.getByRole("button", { name: "Sair", exact: true }).first();
const dialogo = (p: Page) => p.getByRole("alertdialog");
const aviso = (p: Page) => p.locator(".tno-aviso");
const foto = async (p: Page, nome: string) => {
  if (!process.env.KING_SHOTS) return;
  await p.waitForTimeout(500); // a entrada do aviso assenta
  await p.screenshot({ path: `${process.env.KING_SHOTS}/${nome}.png` });
};
const ausentar = async (p: Page) => { await sair(p).click(); await dialogo(p).getByRole("button", { name: "Ausentar-me temporariamente" }).click(); };
const abandonar = async (p: Page) => {
  await sair(p).click();
  await dialogo(p).getByRole("button", { name: "Abandonar partida" }).click();
  await dialogo(p).getByRole("button", { name: "Sim, abandonar de vez" }).click();
};
const voltar = async (p: Page) => {
  await p.getByRole("button", { name: "Jogar com amigos" }).click();
  await p.getByRole("button", { name: "Voltar para a minha sala" }).click({ timeout: 10_000 });
  await expect(p.locator(".mesa")).toBeVisible({ timeout: 20_000 });
};

/** Durante `ms`: o que se usa para jogar que o aviso tocou, e o que estava na tela para ser tocado. */
const cobertos = (p: Page, ms: number) => p.evaluate(async (duracao) => {
  const achados = new Set<string>(), vistos = new Set<string>();
  const fim = performance.now() + duracao;
  while (performance.now() < fim) {
    const w = document.querySelector(".tno-aviso")?.getBoundingClientRect();
    if (w) for (const s of [".hud", ".trumpslot", ".mprelogio", ".opp.left", ".opp.right", ".opp.top", ".youtag", ".hand .card", ".trick .slot", ".topbtn button", ".soc", ".suavez"]) {
      for (const el of document.querySelectorAll(s)) {
        const r = el.getBoundingClientRect();
        if (!r.width) continue;
        vistos.add(s);
        if (r.left < w.right - 1 && r.right > w.left + 1 && r.top < w.bottom - 1 && r.bottom > w.top + 1) achados.add(s);
      }
    }
    await new Promise((ok) => requestAnimationFrame(ok));
  }
  return { achados: [...achados], vistos: [...vistos] };
}, ms);

test("ausência, volta, queda e abandono: cada um pelo nome, sem cobrir a jogada nem receber toque; um bot fica com o lugar", async ({ browser }, info) => {
  test.skip(!TELAS.includes(info.project.name), "as telas baixas de celular");
  test.setTimeout(240_000);
  const viewport = info.project.use.viewport!;
  const { anfitriao, convidado, fechar } = await mesaEmPartida(browser, viewport, { toque: true });
  try {
    await expect(aviso(anfitriao)).toHaveCount(0);

    // ── ausência: na hora, sem prazo (na sala comum, o lugar fica guardado até o fim) ──
    await ausentar(convidado);
    await expect(aviso(anfitriao)).toHaveText(/Raiza se ausentou temporariamente\. Um bot jogará em seu lugar\.$/, { timeout: 2_500 });
    await foto(anfitriao, `sala-ausente-${info.project.name}`);
    const c = (await aviso(anfitriao).boundingBox())!;
    expect(c.x).toBeGreaterThanOrEqual(0);
    expect(c.x + c.width).toBeLessThanOrEqual(viewport.width);
    expect(c.y + c.height).toBeLessThanOrEqual(viewport.height / 2);
    expect(await anfitriao.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest(".tno-avisos"), [c.x + c.width / 2, c.y + c.height / 2])).toBe(false);
    expect((await cobertos(anfitriao, 3_000)).achados, "o aviso de ausência cobre algo da jogada").toEqual([]);
    await expect(aviso(anfitriao), "some sozinho").toHaveCount(0, { timeout: 12_000 });

    // ── volta: mesmo lugar, e quem voltou não recebe nada antigo ──
    await voltar(convidado);
    await expect(aviso(anfitriao)).toHaveText(/Raiza retornou à partida\.$/, { timeout: 5_000 });
    await expect(aviso(convidado)).toHaveCount(0);
    await expect(aviso(anfitriao)).toHaveCount(0, { timeout: 12_000 });

    // ── recarregar e voltar logo não avisa ninguém; fechar a página de verdade, sim ──
    const vistos: string[] = [];
    await anfitriao.exposeFunction("__anotar", (t: string) => { vistos.push(t); });
    await anfitriao.evaluate(() => {
      new MutationObserver(() => {
        const t = document.querySelector(".tno-aviso")?.textContent;
        if (t) void (window as unknown as { __anotar: (t: string) => void }).__anotar(t);
      }).observe(document.body, { childList: true, subtree: true, characterData: true });
    });
    await convidado.reload();
    await voltar(convidado);
    await anfitriao.waitForTimeout(3_500);
    expect(vistos.filter((t) => /perdeu|retornou/.test(t)), "recarregar não vira notícia").toEqual([]);
    const ctx = convidado.context();
    await convidado.close();
    await expect(aviso(anfitriao)).toHaveText(/Raiza perdeu a conexão\. Um bot jogará em seu lugar, se for preciso\.$/, { timeout: 8_000 });
    const raiza = await ctx.newPage();
    await raiza.goto("/");
    await voltar(raiza);
    await expect(aviso(anfitriao)).toHaveText(/Raiza retornou à partida\.$/, { timeout: 8_000 });
    await expect(aviso(anfitriao)).toHaveCount(0, { timeout: 12_000 });

    // ── abandono: a frase pedida, o selo de bot, o mesmo nome, e a partida segue ──
    const codigo = (await raiza.evaluate(() => localStorage.getItem("king:recovery")))!.split(":")[0];
    await abandonar(raiza);
    await expect(aviso(anfitriao)).toHaveText(/Raiza abandonou a partida e foi substituído por um bot\. A partida continuará normalmente\.$/, { timeout: 5_000 });
    await foto(anfitriao, `sala-abandono-${info.project.name}`);
    const { achados, vistos: naTela } = await cobertos(anfitriao, 3_000);
    console.log(info.project.name, "na tela durante o aviso mais longo:", naTela.join(" "));
    expect(achados, "o aviso de abandono cobre algo da jogada").toEqual([]);
    const card = anfitriao.locator(".opp", { hasText: "Raiza" });
    await expect(card.locator(".robo")).toHaveText("Bot");
    await expect(anfitriao.locator(".mesa")).toBeVisible();
    await expect(dialogo(anfitriao)).toHaveCount(0);

    // quem abandonou: sem volta pela Home, e o código não abre a partida
    await raiza.getByRole("button", { name: "Jogar com amigos" }).click();
    await raiza.waitForTimeout(1_500);
    await expect(raiza.getByRole("button", { name: "Voltar para a minha sala" })).toHaveCount(0);
    await raiza.locator(".hm-online input").last().fill(codigo);
    await raiza.getByRole("button", { name: "Entrar na sala" }).click();
    if (await raiza.locator(".hm-avdialogo").count()) await raiza.locator('.hm-avdialogo .hm-av[aria-label="Panda"]').click();
    await expect(raiza.getByText("Essa sala já tem quatro jogadores.")).toBeVisible({ timeout: 15_000 });
    await expect(raiza.locator(".mesa")).toHaveCount(0);

    // COM UMA PESSOA SÓ, a partida anda: o servidor joga pelos bots, e ela, pela própria vez
    const cartas = anfitriao.locator(".hand .card");
    const antes = await cartas.count();
    await expect.poll(async () => {
      const legal = anfitriao.locator('.hand .card.legal[role="button"]').first();
      if (await legal.count()) { await legal.dispatchEvent("click").catch(() => {}); await anfitriao.locator('.hand .card.sel[role="button"]').dispatchEvent("click").catch(() => {}); }
      return cartas.count();
    }, { timeout: 90_000, message: "a partida parou com uma pessoa só" }).toBeLessThanOrEqual(antes - 2);
  } finally { await fechar(); }
});

async function pessoa(browser: Browser): Promise<Page> {
  return (await browser.newContext({ viewport: { width: 852, height: 393 } })).newPage();
}

test("quatro pessoas: duas saem juntas (uma frase só) e o abandono do anfitrião passa o posto", async ({ browser }, info) => {
  test.skip(info.project.name !== "852x393", "comportamento; uma tela basta");
  test.setTimeout(180_000);
  const [ana, beto, caio, duda] = await Promise.all([1, 2, 3, 4].map(() => pessoa(browser)));
  try {
    const codigo = await criarSala(ana, "Ana", "Leão");
    await entrarNaSala(beto, codigo, "Beto", "Panda");
    await entrarNaSala(caio, codigo, "Caio", "Sapo");
    await entrarNaSala(duda, codigo, "Duda", "Coruja");
    for (const p of [ana, beto, caio, duda]) await p.getByRole("button", { name: /Estou pronto/ }).click();
    for (const p of [ana, beto, caio, duda]) await expect(p.locator(".mesa")).toBeVisible({ timeout: 30_000 });

    for (const p of [beto, caio]) await sair(p).click();
    await Promise.all([beto, caio].map((p) => dialogo(p).getByRole("button", { name: "Ausentar-me temporariamente" }).click()));
    for (const p of [ana, duda]) {
      await expect(aviso(p)).toHaveText(/(Beto e Caio|Caio e Beto) se ausentaram temporariamente\. Bots jogarão em seus lugares\.$/, { timeout: 5_000 });
      await expect(aviso(p)).toHaveCount(1);
    }
    await abandonar(ana); // a anfitriã
    await expect(aviso(duda)).toHaveText(/Ana abandonou a partida e foi substituído por um bot\. A partida continuará normalmente\.$/, { timeout: 15_000 });
    await foto(duda, "sala-quatro-abandono-da-anfitria");
    await voltar(beto);
    await expect(aviso(duda)).toHaveText(/Beto retornou à partida\.$/, { timeout: 15_000 });
    await expect(beto.locator(".opp", { hasText: "Ana" }).locator(".robo")).toHaveText("Bot");
    await expect(aviso(beto), "quem estava fora não recebe as antigas").toHaveCount(0);
    // o posto é de uma pessoa: quem o recebeu vê o aviso do anfitrião ao pedir para abandonar
    await sair(beto).click();
    await dialogo(beto).getByRole("button", { name: "Abandonar partida" }).click();
    await expect(dialogo(beto)).toContainText("passa a ser o anfitrião");
    await expect(dialogo(beto)).toContainText("nem pelo código");
    await dialogo(beto).getByRole("button", { name: "Não, voltar" }).click();
  } finally { for (const p of [ana, beto, caio, duda]) await p.context().close(); }
});
