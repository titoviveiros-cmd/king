/**
 * PARTIDA INDIVIDUAL: PAUSA E RETOMADA SEM PRAZO, E A HOME POR MODALIDADE — no app buildado (29/11/2026).
 *
 *   • "Sair" e o VOLTAR do aparelho perguntam: continuar, pausar ou encerrar (que pede confirmação);
 *   • pausa, recarga e fechamento abrupto voltam ao MESMO ponto, mesmo semanas depois;
 *   • com a pergunta aberta, na Home ou com a tela oculta, nenhum bot joga;
 *   • a individual e o mini-torneio coexistem; começar outro jogo pergunta antes de substituir o salvo;
 *   • a Home e os diálogos cabem em todas as telas da suíte.
 */
import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

const PROJETO = "852x393";
const CHAVE = "king:partida";
const DIA = 24 * 60 * 60_000;
/** Uma partida inteira (10 mãos, conta para recorde) em que falta só a última carta da pessoa. */
const QUASE_NO_FIM = readFileSync(new URL("./fixtures/partidaQuaseNoFim.json", import.meta.url), "utf8").trim();

/** Um mini-torneio de 16 recém-sorteado (esquema 3): só a semente importa, o resto é refeito. */
const TORNEIO_SALVO = {
  v: 3, formato: "mini16", semente: 5, avatar: "leao", qa: false, maoInicial: 1,
  resultados: {}, emPartida: null, partida: null, aVer: null, porBots: false,
};

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try {
      window.localStorage.setItem("king.audio", JSON.stringify({ music: false, sfx: false, haptics: false, musicVol: 0, sfxVol: 0 }));
      window.localStorage.setItem("king:tutorial", JSON.stringify({ iniciado: true, concluido: true, passo: 0 }));
    } catch { /* */ }
  });
});

const botao = (p: Page, nome: string | RegExp) => p.getByRole("button", { name: nome });
const continuar = (p: Page) => botao(p, /Continuar partida/);
const continuarTorneio = (p: Page) => botao(p, /Continuar mini-torneio/);
const dialogo = (p: Page, nome: string) => p.getByRole("alertdialog", { name: nome });
const sair = (p: Page) => p.locator(".topbtn").getByRole("button", { name: "Sair" }).click();
const salva = (p: Page) => p.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? "null") as { id: string; acoes: string[]; conferencia: string } | null, CHAVE);
/** O que a tela mostra: mão, vaza, HUD e placares. */
const retrato = (p: Page) => p.evaluate(() => [
  [...document.querySelectorAll(".mesa .hand .card")].map((c) => c.getAttribute("aria-label") ?? c.textContent).sort().join(","),
  [...document.querySelectorAll(".mesa .trick .card")].map((c) => c.getAttribute("aria-label") ?? c.textContent).sort().join(","),
  document.querySelector(".mesa .hud")?.textContent ?? "",
  [...document.querySelectorAll(".mesa .pt")].map((e) => e.textContent).join("|"),
].join("#"));

async function escolherAvatar(page: Page): Promise<void> {
  await page.locator('.hm-avdialogo .sa-av[aria-label="Sapo"]').click();
  await expect(page.locator(".mesa .hud")).toBeVisible({ timeout: 20_000 });
}
async function comecar(page: Page, url = "/?seed=42"): Promise<void> {
  await page.goto(url);
  await botao(page, /Jogar agora/).click();
  await escolherAvatar(page);
}
async function naMinhaVez(page: Page): Promise<void> {
  await expect.poll(async () => {
    await page.locator(".um").click({ timeout: 300 }).catch(() => {});
    return page.locator('.hand .card[role="button"], .trumpbtn').count();
  }, { timeout: 30_000, message: "a vez do humano não chegou" }).toBeGreaterThan(0);
}
async function jogar(page: Page): Promise<void> {
  await naMinhaVez(page);
  const antes = (await salva(page))?.acoes.length ?? -1;
  if (await page.locator(".trumpbtn").count()) await page.locator(".trumpbtn").first().click();
  else {
    const carta = page.locator('.hand .card[role="button"]').first();
    await carta.dispatchEvent("click");
    const sel = page.locator('.hand .card.sel[role="button"]');
    if (await sel.count()) await sel.first().dispatchEvent("click");
  }
  await expect.poll(async () => (await salva(page))?.acoes.length ?? 9999, { message: "a jogada não foi salva" }).toBeGreaterThan(antes);
}

test.describe("regras", () => {
  test.beforeEach(({}, info) => { test.skip(info.project.name !== PROJETO, "regra do jogo salvo: um viewport basta"); });

  test("pausar, voltar 30 dias depois, recarregar e fechar a aba: sempre o mesmo ponto", async ({ page, context }) => {
    await page.clock.install({ time: new Date("2026-11-29T20:00:00-03:00") });
    await page.clock.resume();
    await comecar(page);
    await jogar(page);
    await jogar(page);
    await naMinhaVez(page);
    await page.waitForTimeout(4500); // a vaza já fechada sai da tela (leitura): o retrato é o do ESTADO
    const antes = await salva(page);
    const tela = await retrato(page);

    await sair(page);
    await dialogo(page, "Sair da partida?").getByRole("button", { name: "Pausar e continuar depois" }).click();
    await expect(continuar(page)).toBeVisible();
    await page.waitForTimeout(1500); // na Home, nenhum bot anda
    expect(await salva(page)).toEqual(antes);

    await page.clock.setSystemTime(new Date(Date.now() + 30 * DIA));
    await page.reload();
    await continuar(page).click();
    await naMinhaVez(page);
    await page.waitForTimeout(400);
    expect(await salva(page)).toEqual(antes);
    expect(await retrato(page)).toBe(tela);

    await page.reload(); // interrupção no meio da partida
    await continuar(page).click();
    await naMinhaVez(page);
    expect(await retrato(page)).toBe(tela);

    await page.close({ runBeforeUnload: false }); // fechamento abrupto
    const outra = await context.newPage();
    await outra.goto("/");
    await continuar(outra).click();
    await naMinhaVez(outra);
    expect(await salva(outra)).toEqual(antes);
    expect(await retrato(outra)).toBe(tela);
    await jogar(outra); // e a partida segue
    expect((await salva(outra))!.id).toBe(antes!.id);
  });

  test("recarga no MEIO da vez dos bots: nada se perde e nada é jogado duas vezes", async ({ page }) => {
    await comecar(page);
    await jogar(page);
    const noAto = (await salva(page))!;
    await page.reload();
    const depois = (await salva(page))!;
    expect(depois.acoes.slice(0, noAto.acoes.length)).toEqual(noAto.acoes);
    await continuar(page).click();
    await naMinhaVez(page);
    const fim = (await salva(page))!;
    expect(fim.acoes.slice(0, depois.acoes.length)).toEqual(depois.acoes);
    const cartas = fim.acoes.filter((a) => a.startsWith("c"));
    expect(new Set(cartas).size).toBe(cartas.length); // na mesma mão, nenhuma carta repetida
  });

  test("pergunta aberta e tela oculta: os bots esperam; depois seguem", async ({ page }) => {
    await comecar(page);
    await sair(page); // ainda na vez dos bots (a mão 1 abre no assento 1)
    await expect(dialogo(page, "Sair da partida?")).toBeVisible();
    const parada = (await salva(page))!.acoes.length;
    expect(parada).toBeLessThan(3);
    await page.waitForTimeout(3500);
    expect((await salva(page))!.acoes.length).toBe(parada);
    await page.keyboard.press("Escape");
    await expect(dialogo(page, "Sair da partida?")).toHaveCount(0);
    await naMinhaVez(page);

    const visibilidade = (e: string) => page.evaluate((v) => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => v });
      document.dispatchEvent(new Event("visibilitychange"));
    }, e);
    await jogar(page); // fecha a 1ª vaza e a vence (semente 42): quem abre a 2ª é a pessoa
    await naMinhaVez(page);
    await page.waitForTimeout(4500);
    await jogar(page); // abre a 2ª vaza: faltam os três bots (a vaza fecha com 8 ações)
    await visibilidade("hidden");
    await page.waitForTimeout(300);
    const oculta = (await salva(page))!.acoes.length;
    expect(oculta).toBeLessThan(8);
    await page.waitForTimeout(5000);
    expect((await salva(page))!.acoes.length).toBe(oculta);
    await visibilidade("visible");
    await expect.poll(async () => (await salva(page))!.acoes.length, { timeout: 15_000 }).toBeGreaterThanOrEqual(8);
  });

  test("VOLTAR do aparelho abre e fecha a pergunta; encerrar pede confirmação e só então apaga", async ({ page }) => {
    await comecar(page);
    await page.goBack();
    const pergunta = dialogo(page, "Sair da partida?");
    await expect(pergunta.getByRole("button")).toHaveText(["Continuar jogando", "Pausar e continuar depois", "Encerrar partida"]);
    await expect(pergunta.getByRole("button", { name: "Continuar jogando" })).toBeFocused();
    await page.goBack();
    await expect(pergunta).toHaveCount(0);
    await expect(page.locator(".mesa .hud")).toBeVisible();

    await sair(page);
    await pergunta.getByRole("button", { name: "Encerrar partida" }).click();
    const certeza = dialogo(page, "Encerrar a partida?");
    await expect(certeza.getByRole("button", { name: "Voltar" })).toBeFocused();
    expect(await salva(page)).not.toBeNull();
    await certeza.getByRole("button", { name: "Voltar" }).click();
    await pergunta.getByRole("button", { name: "Encerrar partida" }).click();
    await certeza.getByRole("button", { name: "Encerrar de vez" }).click();
    await expect(botao(page, /Jogar agora/)).toBeVisible();
    await expect(continuar(page)).toHaveCount(0);
    expect(await salva(page)).toBeNull();
    expect(await page.evaluate(() => localStorage.getItem("king:recordes:solo"))).toBeNull();
    await page.reload();
    await expect(continuar(page)).toHaveCount(0);
  });

  test("os dois jogos salvos coexistem; cada pergunta protege só o seu", async ({ page }) => {
    await page.addInitScript((t) => {
      if (!sessionStorage.getItem("semeado")) { localStorage.setItem("king:torneio", t); sessionStorage.setItem("semeado", "1"); }
    }, JSON.stringify(TORNEIO_SALVO));
    await comecar(page);
    await sair(page);
    await botao(page, "Pausar e continuar depois").click();
    await expect(continuar(page)).toBeVisible();
    await expect(continuarTorneio(page)).toBeVisible();
    const torneio = await page.evaluate(() => localStorage.getItem("king:torneio"));
    const primeira = (await salva(page))!.id;

    // individual: cancelar, Escape e desistir no avatar não perdem nada
    const sub = dialogo(page, "Você tem uma partida salva");
    await botao(page, /Jogar agora/).click();
    await sub.getByRole("button", { name: "Cancelar" }).click();
    await botao(page, /Jogar agora/).click();
    await page.keyboard.press("Escape");
    await expect(sub).toHaveCount(0);
    await botao(page, /Jogar agora/).click();
    await sub.getByRole("button", { name: "Começar nova partida" }).click();
    await botao(page, "agora não").click();
    expect((await salva(page))!.id).toBe(primeira);

    // torneio: a pergunta é a dele, e voltar da escolha do formato também não perde nada
    await botao(page, "Jogar mini-torneio").click();
    const subT = dialogo(page, "Você tem um mini-torneio salvo");
    await subT.getByRole("button", { name: "Começar outro" }).click();
    await page.locator('.hm-avdialogo .sa-av[aria-label="Sapo"]').click();
    await expect(page.locator(".tn-formato").first()).toBeVisible({ timeout: 20_000 });
    expect(await page.evaluate(() => localStorage.getItem("king:torneio"))).toBe(torneio);
    await page.reload();
    await expect(continuarTorneio(page)).toBeVisible();

    // confirmar substitui SÓ a individual
    await botao(page, /Jogar agora/).click();
    await sub.getByRole("button", { name: "Começar nova partida" }).click();
    await escolherAvatar(page);
    expect((await salva(page))!.id).not.toBe(primeira);
    expect(await page.evaluate(() => localStorage.getItem("king:torneio"))).toBe(torneio);

    // encerrar a individual mantém o torneio
    await sair(page);
    await botao(page, "Encerrar partida").click();
    await botao(page, "Encerrar de vez").click();
    await expect(continuar(page)).toHaveCount(0);
    await expect(continuarTorneio(page)).toBeVisible();
    await botao(page, /Jogar agora/).click(); // sem salvo: sem pergunta, direto ao avatar
    await expect(page.locator(".hm-avdialogo")).toBeVisible();
  });

  test("sem como salvar, a pausa NÃO sai da Mesa e avisa", async ({ page }) => {
    await page.addInitScript((k) => {
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function (chave: string, valor: string) {
        if (chave === k) throw new DOMException("cheio", "QuotaExceededError");
        return original.call(this, chave, valor);
      };
    }, CHAVE);
    await comecar(page);
    await sair(page);
    await botao(page, "Pausar e continuar depois").click();
    await expect(page.getByText("Não foi possível salvar a partida neste aparelho.")).toBeVisible();
    await botao(page, "Continuar jogando").click();
    await expect(page.locator(".mesa .hud")).toBeVisible();
  });

  test("save corrompido: some só o 'Continuar partida'; o torneio segue, e dá para jogar", async ({ page }) => {
    await page.addInitScript((t) => {
      if (sessionStorage.getItem("semeado")) return;
      localStorage.setItem("king:partida", "{lixo");
      localStorage.setItem("king:torneio", t);
      sessionStorage.setItem("semeado", "1");
    }, JSON.stringify(TORNEIO_SALVO));
    await page.goto("/");
    await expect(continuarTorneio(page)).toBeVisible();
    await expect(continuar(page)).toHaveCount(0);
    await botao(page, /Jogar agora/).click();
    await escolherAvatar(page);
    expect((await salva(page))!.acoes).toBeDefined();
  });

  const terminada = async (p: Page) => ((await salva(p))?.conferencia ?? "").endsWith("|1");
  const verResultado = (p: Page) => botao(p, /Ver resultado/);
  const recordes = (p: Page) => p.evaluate(() => (JSON.parse(localStorage.getItem("king:recordes:solo") ?? "null")?.top ?? []) as { id: string; pontos: number }[]);
  const placarInteiro = (p: Page) => p.locator(".fimacoes").getByRole("button", { name: "Home" });
  async function jogarAUltimaCarta(page: Page): Promise<void> {
    await page.addInitScript((s) => {
      if (!sessionStorage.getItem("semeado")) { localStorage.setItem("king:partida", s); sessionStorage.setItem("semeado", "1"); }
    }, QUASE_NO_FIM);
    await page.goto("/");
    await continuar(page).click();
    await naMinhaVez(page);
    await page.locator('.hand .card[role="button"]').first().dispatchEvent("click");
    const sel = page.locator('.hand .card.sel[role="button"]');
    if (await sel.count()) await sel.first().dispatchEvent("click");
    await expect.poll(() => terminada(page), { timeout: 20_000, intervals: [50] }).toBe(true);
  }

  test("app fechado ENTRE a última carta e o placar: o resultado volta inteiro, com UM recorde, e depois sai", async ({ page, context }) => {
    test.setTimeout(120_000);
    await jogarAUltimaCarta(page);
    await expect(page.locator(".fimtitulo")).toHaveCount(0); // o placar ainda não apareceu
    const guardada = await salva(page);
    expect(await recordes(page)).toEqual([]);
    await page.close({ runBeforeUnload: false });

    const outra = await context.newPage();
    await outra.goto("/");
    await expect(verResultado(outra)).toBeVisible();
    await expect(continuar(outra)).toHaveCount(0);
    expect(await salva(outra)).toEqual(guardada);

    // Fechado de novo, agora NO MEIO do placar: o resultado segue guardado, e o recorde é o mesmo.
    await verResultado(outra).click();
    await expect(outra.locator(".fimtitulo")).toBeVisible({ timeout: 10_000 });
    await expect.poll(() => recordes(outra)).toEqual([expect.objectContaining({ id: "fixture-quase-no-fim" })]);
    expect(await salva(outra)).toEqual(guardada);
    const registrado = await recordes(outra);
    await outra.reload();

    await verResultado(outra).click();
    await expect(placarInteiro(outra)).toBeAttached({ timeout: 60_000 });
    await expect(outra.locator(".fimtitulo")).not.toHaveText("…");
    expect(await recordes(outra)).toEqual(registrado); // nunca um segundo registro
    await expect(outra.getByText("NOVO RECORDE", { exact: false }).first()).toBeVisible(); // celebrado agora, uma vez
    expect(await salva(outra)).toBeNull(); // visto inteiro: nada mais a recuperar
    await outra.reload();
    await expect(botao(outra, /Jogar agora/)).toBeVisible();
    await expect(botao(outra, /Ver resultado|Continuar partida/)).toHaveCount(0);
    expect(await recordes(outra)).toEqual(registrado);
  });

  test("resultado não visto: começar outra avisa; confirmado, o recorde vale e a partida nova fica salva", async ({ page }) => {
    await jogarAUltimaCarta(page);
    await page.reload();
    await botao(page, /Jogar agora/).click();
    const aviso = dialogo(page, "Você tem um resultado para ver");
    await expect(aviso.getByRole("button")).toHaveText(["Ver resultado", "Cancelar", "Começar nova partida"]);
    await aviso.getByRole("button", { name: "Cancelar" }).click();
    await expect(verResultado(page)).toBeVisible();
    expect(await recordes(page)).toEqual([]);
    await botao(page, /Jogar agora/).click();
    await aviso.getByRole("button", { name: "Começar nova partida" }).click();
    await escolherAvatar(page);
    expect((await recordes(page)).map((r) => r.id)).toEqual(["fixture-quase-no-fim"]);
    expect((await salva(page))!.id).not.toBe("fixture-quase-no-fim");
  });

  test("partida concluída (mão 10): com o placar inteiro a retomada sai, e o fim vai à Home sem pergunta", async ({ page }) => {
    test.setTimeout(240_000);
    await comecar(page, "/?seed=42&mao=10");
    for (let i = 0; i < 15 && !(await terminada(page)); i++) {
      await naMinhaVez(page);
      const trunfo = await page.locator(".trumpbtn").count();
      if (trunfo) { await page.locator(".trumpbtn").first().click(); continue; }
      const n = await page.locator(".hand .card").count();
      await page.locator('.hand .card[role="button"]').first().dispatchEvent("click");
      const sel = page.locator('.hand .card.sel[role="button"]');
      if (await sel.count()) await sel.first().dispatchEvent("click");
      if (n === 1) break;
      await expect.poll(() => page.locator(".hand .card").count()).toBeLessThan(n);
    }
    await expect.poll(() => terminada(page), { timeout: 30_000 }).toBe(true);
    const home = placarInteiro(page);
    await expect(home).toBeVisible({ timeout: 60_000 });
    expect(await salva(page)).toBeNull();
    await home.click();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(botao(page, /Jogar agora/)).toBeVisible();
    await expect(continuar(page)).toHaveCount(0);
  });
});

// ─────────────── o desenho, em TODAS as telas da suíte ───────────────

test("Home com os dois jogos salvos e os diálogos: tudo cabe, alinhado por modalidade", async ({ page }, info) => {
  test.setTimeout(60_000);
  await page.addInitScript((t) => { localStorage.setItem("king:torneio", t); }, JSON.stringify(TORNEIO_SALVO));
  await comecar(page);
  await sair(page);

  const cabe = async (nome: string) => {
    const d = dialogo(page, nome);
    await expect(d).toBeVisible();
    const m = await d.evaluate((el) => {
      const c = el.getBoundingClientRect();
      const dentro = (r: DOMRect) => r.top >= c.top - 0.5 && r.bottom <= c.bottom + 0.5 && r.left >= c.left - 0.5 && r.right <= c.right + 0.5;
      return {
        naTela: c.top >= 0 && c.bottom <= innerHeight + 0.5 && c.left >= 0 && c.right <= innerWidth + 0.5,
        filhos: [...el.querySelectorAll("h2, p, button")].every((f) => dentro(f.getBoundingClientRect())),
        alturas: [...el.querySelectorAll("button")].map((b) => b.getBoundingClientRect().height),
      };
    });
    expect(m.naTela, `${nome}: fora da tela`).toBe(true);
    expect(m.filhos, `${nome}: conteúdo cortado`).toBe(true);
    for (const h of m.alturas) expect(h).toBeGreaterThanOrEqual(40);
  };
  await cabe("Sair da partida?");
  if (["667x375", "852x393", "852x300"].includes(info.project.name)) await page.screenshot({ path: `test-results/025-saida-${info.project.name}.png` });
  await botao(page, "Encerrar partida").click();
  await cabe("Encerrar a partida?");
  await botao(page, "Voltar").click();
  await botao(page, "Pausar e continuar depois").click();
  await expect(continuar(page)).toBeVisible();
  await page.evaluate(() => document.fonts.ready);

  const g = await page.evaluate(() => {
    const r = (e: Element | null) => e!.getBoundingClientRect();
    const por = (t: string) => [...document.querySelectorAll(".home .row button")].find((b) => b.textContent!.includes(t))!;
    const bs = ["Jogar agora", "Continuar partida", "Jogar mini-torneio", "Continuar mini-torneio", "Jogar com amigos"].map(por);
    const caixas = bs.map((b) => r(b));
    const todos = [...document.querySelectorAll(".home .row button")].map((b) => r(b));
    let sobrepostos = 0;
    for (let i = 0; i < todos.length; i++) for (let j = i + 1; j < todos.length; j++) {
      const [a, b] = [todos[i], todos[j]];
      if (a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5) sobrepostos++;
    }
    const home = document.querySelector(".home")!;
    return {
      ordem: [...document.querySelectorAll(".home .row .btn")].map((b) => b.textContent!.trim()),
      c: caixas.map((x) => ({ t: x.top, b: x.bottom, m: (x.left + x.right) / 2, h: x.height, l: x.left, d: x.right })),
      cortado: bs.some((b) => b.scrollWidth > b.clientWidth + 1),
      lateral: document.documentElement.scrollWidth > innerWidth || home.scrollWidth > home.clientWidth,
      sobrepostos, largura: innerWidth, altura: innerHeight,
    };
  });
  expect(g.ordem).toEqual(["▶ Jogar agora", "Jogar mini-torneio", "Jogar com amigos"]);
  expect(g.lateral).toBe(false);
  expect(g.sobrepostos).toBe(0);
  expect(g.cortado).toBe(false);
  for (const c of g.c) {
    expect(c.l).toBeGreaterThanOrEqual(0);
    expect(c.d).toBeLessThanOrEqual(g.largura);
    expect(c.t).toBeGreaterThanOrEqual(0);
    expect(c.b).toBeLessThanOrEqual(g.altura);
    // 34 px de alvo de toque. A tolerância é 1/64 px, a resolução do layout do Chromium: a medida chegou
    // a 33,99998474 (= 34 − 1/65536) em 1 de 104 execuções, ponto flutuante e não altura menor.
    expect(c.h).toBeGreaterThanOrEqual(34 - 1 / 64);
  }
  expect(Math.abs(g.c[1].b - g.c[3].b)).toBeLessThanOrEqual(1); // os dois "Continuar" na mesma linha
  expect(g.c[1].t - g.c[0].b).toBeGreaterThanOrEqual(12); // fora da sombra do botão dourado
  for (const [jogarEm, continuarEm] of [[0, 1], [2, 3]]) {
    expect(g.c[continuarEm].t).toBeGreaterThanOrEqual(g.c[jogarEm].b); // embaixo…
    expect(Math.abs(g.c[continuarEm].m - g.c[jogarEm].m)).toBeLessThanOrEqual(1); // …e no mesmo eixo
  }
  if (["667x375", "852x393", "852x300", "1600x900"].includes(info.project.name)) await page.screenshot({ path: `test-results/025-home-${info.project.name}.png` });

  await botao(page, /Jogar agora/).click();
  await cabe("Você tem uma partida salva");
  await botao(page, "Cancelar").click();
  await botao(page, "Jogar mini-torneio").click();
  await cabe("Você tem um mini-torneio salvo");
});
