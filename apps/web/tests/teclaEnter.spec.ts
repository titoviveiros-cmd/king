/**
 * A TECLA ENTER (01/12/2026), no navegador: aciona o botão principal habilitado, respeita campos, foco e
 * diálogos, não repete ao segurar e nunca sai, abandona ou encerra nada por conta própria.
 * QUAIS botões participam está travado em src/ui/teclaEnter.test.ts.
 */
import { test, expect, type Page } from "@playwright/test";
import { criarSala, entrarNaSala, mesaEmPartida, prepararSessao } from "./helpers/multiplayer.js";

test.beforeEach(({}, info) => { test.skip(info.project.name !== "852x393", "comportamento; uma tela basta"); });

const semFoco = (p: Page) => p.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
const focado = (p: Page) => p.evaluate(() => document.activeElement?.textContent?.trim() ?? "");
/** Segura o Enter: o primeiro toque e as repetições que o navegador manda, sem soltar a tecla. */
async function segurarEnter(p: Page, vezes = 12): Promise<void> {
  for (let i = 0; i < vezes; i++) { await p.keyboard.down("Enter"); await p.waitForTimeout(30); }
  await p.keyboard.up("Enter");
}
/** Quantos cliques de verdade cada botão recebeu. */
async function contarCliques(p: Page): Promise<() => Promise<string[]>> {
  await p.evaluate(() => {
    const w = window as unknown as { __cliques: string[] };
    w.__cliques = [];
    document.addEventListener("click", (e) => {
      const b = (e.target as Element).closest("button");
      if (b) w.__cliques.push(b.textContent?.trim() ?? "");
    }, true);
  });
  return () => p.evaluate(() => (window as unknown as { __cliques: string[] }).__cliques);
}

async function ateATelaDoTorneio(p: Page): Promise<void> {
  await prepararSessao(p);
  await p.goto("/?seed=7&mao=10");
  await p.getByRole("button", { name: "Jogar mini-torneio" }).click();
  await p.locator('.hm-avdialogo .sa-av[aria-label="Sapo"]').click();
  await p.getByRole("button", { name: /Mini-torneio: 16 participantes/ }).click();
  await expect(p.getByRole("button", { name: "Sortear as mesas" })).toBeVisible();
}

test("mini-torneio individual: o Enter avança uma tela por vez, mesmo sem foco; segurar não pula telas", async ({ page }) => {
  await ateATelaDoTorneio(page);
  const cliques = await contarCliques(page);
  await semFoco(page);
  await segurarEnter(page);
  await expect(page.getByRole("button", { name: "Jogar as outras mesas" })).toBeVisible();
  expect(await cliques()).toEqual(["Sortear as mesas"]);
  // com o foco de um clique num botão que NÃO é o principal, o principal vale
  await page.locator(".tn-corpo").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Enter");
  await expect(page.locator(".tn-confronto")).toBeVisible({ timeout: 60_000 });
  expect(await cliques()).toEqual(["Sortear as mesas", "Jogar as outras mesas"]);
});

test("o foco do TECLADO manda: com Tab num botão secundário, o Enter é dele", async ({ page }) => {
  await ateATelaDoTorneio(page);
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await expect(page.locator(".tn-confronto")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("button", { name: "▶ Jogar" })).toBeVisible();
  await semFoco(page);
  for (let i = 0; i < 12 && (await focado(page)) !== "Ver a chave"; i++) await page.keyboard.press("Tab");
  expect(await focado(page)).toBe("Ver a chave");
  await page.keyboard.press("Enter");
  await expect(page.locator(".mesa")).toHaveCount(0);
  await expect(page.locator(".tn-chave")).toBeVisible();
});

test("diálogos: o Enter fica neles, na opção segura; nunca abandona, encerra ou aciona o que está por baixo", async ({ page }) => {
  await ateATelaDoTorneio(page);
  const salvo = () => page.evaluate(() => localStorage.getItem("king:torneio"));
  // "← Início" → a pergunta → Enter = "Continuar jogando", e a tela de baixo não avançou
  await page.getByRole("button", { name: "← Início" }).click();
  const saida = page.getByRole("alertdialog", { name: "Sair do mini-torneio?" });
  await expect(saida).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(saida).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Sortear as mesas" })).toBeVisible();
  // com o foco perdido dentro do diálogo, o Enter não faz nada
  await page.getByRole("button", { name: "← Início" }).click();
  await semFoco(page);
  await page.keyboard.press("Enter");
  await expect(saida).toBeVisible();
  // SEGURAR o Enter em cima de "Encerrar mini-torneio" abre a confirmação e para nela
  await saida.getByRole("button", { name: "Encerrar mini-torneio" }).focus();
  await segurarEnter(page);
  const confirma = page.getByRole("alertdialog", { name: "Encerrar o mini-torneio?" });
  await expect(confirma).toBeVisible();
  expect(await salvo()).not.toBeNull();
  // e um novo Enter volta, em vez de encerrar
  await page.keyboard.press("Enter");
  await expect(confirma).toHaveCount(0);
  await expect(saida).toBeVisible();
  expect(await salvo()).not.toBeNull();
});

test("tutorial: o Enter avança um passo por vez; com 'Sair do tutorial?' aberto, ele não avança por baixo nem sai", async ({ page }) => {
  await prepararSessao(page);
  await page.goto("/");
  await page.getByRole("button", { name: /Rever como se joga|Aprenda KING/ }).click();
  const avancar = page.getByRole("button", { name: "Avançar" });
  await expect(avancar).toBeVisible();
  const fala = () => page.locator(".tut-linha").innerText();
  const cliques = await contarCliques(page);
  await page.getByRole("button", { name: "Pular o tutorial" }).click();
  const pergunta = page.getByRole("dialog", { name: "Sair do tutorial" });
  await expect(pergunta).toBeVisible();
  await semFoco(page);
  await segurarEnter(page);
  await expect(pergunta).toBeVisible();
  expect(await cliques()).toEqual(["Pular"]);
  await pergunta.getByRole("button", { name: "Continuar aprendendo" }).click();
  await semFoco(page);
  const antes = await fala();
  await segurarEnter(page);
  await expect.poll(fala).not.toBe(antes);
  expect(await cliques()).toEqual(["Pular", "Continuar aprendendo", "Avançar"]);
});

test("na Mesa: segurar não joga a carta; com um painel por cima, o Enter só fecha o painel", async ({ page }) => {
  await prepararSessao(page);
  await page.goto("/?seed=42");
  await page.locator(".home .btn.gold").click();
  await page.locator('.hm-avdialogo .sa-av[aria-label="Sapo"]').click();
  const cartas = page.locator(".hand .card");
  await expect(page.locator('.hand .card.legal[role="button"]').first()).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.hand .card[class*="distrib"]')).toHaveCount(0);
  await semFoco(page);

  await segurarEnter(page);
  await expect(page.locator(".hand .card.sel"), "segurar só seleciona").toHaveCount(1);
  await expect(cartas).toHaveCount(13);

  await page.locator("button.hud").click();
  await expect(page.locator(".dm-scrim")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.locator(".dm-scrim"), "o Enter fecha o painel").toHaveCount(0);
  await expect(cartas, "e nenhuma carta saiu por baixo").toHaveCount(13);

  // de volta à mesa, sem foco de teclado em outro controle, um novo Enter joga a carta escolhida
  await semFoco(page);
  await page.keyboard.press("Enter");
  if ((await cartas.count()) === 13) await page.keyboard.press("Enter");
  await expect(cartas).toHaveCount(12, { timeout: 5_000 });
});

test("código da sala: o Enter só entra com os 4 números; no lobby, confirma o pronto e nunca o desfaz", async ({ browser }) => {
  test.setTimeout(120_000);
  const a = await (await browser.newContext()).newPage();
  const b = await (await browser.newContext()).newPage();
  try {
    const codigo = await criarSala(a, "Ana", "Leão");
    await prepararSessao(b);
    await b.goto("/");
    await b.getByRole("button", { name: "Jogar com amigos" }).click();
    const campos = b.locator(".hm-online input");
    await campos.first().fill("Beto");
    await campos.last().fill(codigo.slice(0, 3));
    await b.keyboard.press("Enter"); // incompleto: nada acontece, nem "Criar uma sala"
    await campos.first().press("Enter");
    await b.waitForTimeout(500);
    await expect(b.locator(".hm-avdialogo")).toHaveCount(0);
    await expect(b.locator(".sl-lugares")).toHaveCount(0);
    await campos.last().fill(codigo);
    await campos.last().press("Enter");
    await b.locator('.hm-avdialogo .sa-av[aria-label="Panda"]').click();
    await expect(b.locator(".sl-lugares")).toBeVisible({ timeout: 20_000 });

    // com o painel de áudio por cima (uma tela que não é um diálogo marcado), o botão coberto não responde
    await b.getByRole("button", { name: /áudio|som/i }).first().click();
    await expect(b.getByRole("button", { name: "Voltar ao jogo" })).toBeVisible();
    await semFoco(b);
    await b.keyboard.press("Enter");
    await b.waitForTimeout(500);
    await expect(b.locator(".sl-lugar.voce")).not.toContainText("pronto ✓");
    await b.getByRole("button", { name: "Voltar ao jogo" }).click();

    // com o foco NO PRÓPRIO botão, que alterna: o primeiro Enter confirma, e nenhum dos seguintes desfaz
    await b.getByRole("button", { name: "Estou pronto" }).focus();
    await segurarEnter(b);
    await expect(b.locator(".sl-lugar.voce")).toContainText("pronto ✓", { timeout: 5_000 });
    for (let i = 0; i < 2; i++) {
      await b.keyboard.press("Enter");
      await b.waitForTimeout(400);
      await expect(b.locator(".sl-lugar.voce")).toContainText("pronto ✓");
      await semFoco(b);
    }
    // desfazer continua possível: quem leva o foco até o botão decide por ele
    await b.getByRole("button", { name: /Pronto — cancelar/ }).focus();
    await b.keyboard.press("Space");
    await expect(b.locator(".sl-lugar.voce")).not.toContainText("pronto ✓", { timeout: 5_000 });
  } finally { await a.context().close(); await b.context().close(); }
});

test("partida com amigos: o Enter não sai nem abandona; segurar em 'Abandonar partida' para na confirmação", async ({ browser }) => {
  test.setTimeout(150_000);
  const { anfitriao, convidado, fechar } = await mesaEmPartida(browser, { width: 852, height: 393 });
  try {
    const credencial = () => convidado.evaluate(() => localStorage.getItem("king:recovery"));
    const antes = await credencial();
    await semFoco(convidado);
    for (let i = 0; i < 3; i++) await convidado.keyboard.press("Enter");
    await expect(convidado.locator(".mesa")).toBeVisible();
    await expect(convidado.getByRole("alertdialog")).toHaveCount(0);

    await convidado.getByRole("button", { name: "Sair", exact: true }).first().click();
    const d = convidado.getByRole("alertdialog");
    await d.getByRole("button", { name: "Abandonar partida" }).focus();
    await segurarEnter(convidado);
    await expect(d).toContainText("Abandonar a partida?");
    await convidado.keyboard.press("Enter"); // a opção segura é "Não, voltar"
    await expect(d).toContainText("Sair da partida?");
    await convidado.keyboard.press("Enter"); // e aqui é "Continuar jogando"
    await expect(d).toHaveCount(0);
    expect(await credencial()).toBe(antes);
    await expect(anfitriao.locator(".tno-aviso")).toHaveCount(0);
    await expect(anfitriao.locator(".opp", { hasText: "Raiza" }).locator(".robo")).toHaveCount(0);
  } finally { await fechar(); }
});

test("Placar da partida individual: um Enter por mão, mesmo com o foco em 'Sair'", async ({ page }) => {
  test.setTimeout(120_000);
  await prepararSessao(page);
  await page.goto("/?seed=42");
  await page.locator(".home .btn.gold").click();
  await page.locator('.hm-avdialogo .sa-av[aria-label="Sapo"]').click();
  const placar = page.getByRole("button", { name: /Próxima mão/ });
  // joga a mão 1 até o Placar, pela própria tela
  await expect.poll(async () => {
    if (await placar.count()) return true;
    await page.evaluate(() => document.querySelector<HTMLElement>('.hand .card.legal[role="button"]')?.click());
    return false;
  }, { timeout: 90_000, intervals: [60] }).toBe(true);
  await expect(placar).toBeEnabled({ timeout: 15_000 });
  const cliques = await contarCliques(page);
  await page.evaluate(() => { [...document.querySelectorAll<HTMLElement>(".topbtn button")].find((b) => b.textContent === "Sair")!.focus(); });
  await segurarEnter(page);
  await expect(placar).toHaveCount(0);
  expect(await cliques()).toEqual(["Próxima mão ▸"]);
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(page.locator(".hud")).toContainText("Mão 2");
});

test("entrar pelo código continua só por um gesto: o convite preenche e foca, e espera", async ({ browser }) => {
  const a = await (await browser.newContext()).newPage();
  const b = await (await browser.newContext()).newPage();
  try {
    const codigo = await criarSala(a, "Ana", "Leão");
    await prepararSessao(b);
    await b.goto(`/?sala=${codigo}`);
    await expect(b.getByRole("button", { name: "Entrar na sala" })).toBeFocused();
    await b.waitForTimeout(1_000);
    await expect(b.locator(".sl-lugares, .hm-avdialogo")).toHaveCount(0);
    await entrarNaSala(b, codigo, "Beto", "Panda");
  } finally { await a.context().close(); await b.context().close(); }
});
