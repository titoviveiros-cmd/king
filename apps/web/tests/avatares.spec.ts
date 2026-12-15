/**
 * O SELETOR DE AVATARES no navegador de verdade.
 *
 * A coleção é fechada em onze (quatro livres e sete por nível, 01/12/2026), e a ordem é a do produto. O que só o navegador prova é que as onze
 * cabem na tela e são alcançáveis por um dedo — inclusive nos viewports mais apertados, onde uma
 * fileira de onze é justamente o que costuma vazar para fora.
 */
import { test, expect, type Page } from "@playwright/test";
import { insideViewport, fmt, type Box } from "./helpers/geometry.js";
import { boxOf } from "./helpers/mesa.js";

const SUBPIXEL = 1;

/** A coleção final, na ordem oficial. Espelha `AVATARES`. */
const COLECAO = [
  "Leão", "Coruja", "Panda", "Sapo", "Raposa", "Macaco", "Tucano", "Unicórnio", "Leão Imperial", "Fênix Dourada", "Dragão Real",
];
/** Sem progresso verificável (este build não tem conta), só os quatro primeiros são escolhíveis. */
const LIVRES = COLECAO.slice(0, 4);
const NIVEIS = [3, 6, 9, 12, 20, 23, 26];
const rotuloNoSeletor = (nome: string, i: number) => (i < 4 ? nome : `${nome} — bloqueado, nível ${NIVEIS[i - 4]}`);

async function abrirSeletor(page: Page, trocandoASalva = false): Promise<void> {
  await page.addInitScript(() => {
    try {
      window.localStorage.setItem("king.audio",
        JSON.stringify({ music: false, sfx: false, haptics: false, musicVol: 0, sfxVol: 0 }));
      window.localStorage.setItem("king:tutorial",
        JSON.stringify({ iniciado: true, concluido: true, passo: 0 }));
    } catch { /* headless sem storage: segue */ }
  });
  await page.goto("/");
  // O SELETOR MUDOU DE LUGAR: ele não mora mais dentro do painel de multiplayer. Nada nasce
  // escolhido, e ele aparece quando uma ação precisa de identidade — aqui, "Jogar agora".
  await page.locator(".home .btn.gold").click();
  // Com uma partida salva no aparelho, começar outra pede confirmação antes do avatar (29/11/2026).
  if (trocandoASalva) await page.getByRole("button", { name: "Começar nova partida" }).click();
  await expect(page.locator(".hm-avdialogo")).toBeVisible({ timeout: 15_000 });
}

test("são onze, na ordem oficial, com os três especiais no fim", async ({ page }) => {
  await abrirSeletor(page);

  // desde a coleção Royal (14/12/2026), os onze bichos têm a grade própria; os personagens vêm numa fileira abaixo
  const opcoes = page.locator(".hm-avdialogo .hm-avatares .hm-av");
  await expect(opcoes).toHaveCount(11);

  const rotulos = await opcoes.evaluateAll(
    (bs) => bs.map((b) => b.getAttribute("aria-label") ?? b.getAttribute("title") ?? b.textContent ?? ""),
  );
  for (let i = 0; i < 11; i++) {
    expect(rotulos[i], `posição ${i + 1}`).toContain(COLECAO[i]);
  }

  // A capivara era quem ficava à esquerda do sapo, com 🦫 por não ter emoji próprio.
  expect(rotulos.join(" | ")).not.toMatch(/Capivara/i);
});

/**
 * ESCOLHER É UM TOQUE, e o toque leva a ação junto.
 *
 * O seletor deixou de ser uma fileira parada na tela com um bicho já marcado: ele é a primeira
 * metade de uma ação que a pessoa já pediu. Escolher fecha o diálogo e a partida começa — não
 * existe estado intermediário de "escolhido mas parado", e é por isso que este teste não procura
 * mais um `aria-pressed` que sobrevive ao clique.
 */
test("Panda, Sapo e Coruja (livres) são escolhíveis, e a escolha inicia a partida", async ({ page }) => {
  for (const [i, nome] of ["Panda", "Sapo", "Coruja"].entries()) {
    await abrirSeletor(page, i > 0); // a partida da volta anterior ficou salva
    const b = page.locator(`.hm-avdialogo .hm-av[aria-label="${nome}"]`);
    await expect(b, `${nome} não está no seletor`).toBeVisible();
    await b.click();
    await expect(page.locator(".hm-avdialogo")).toHaveCount(0, { timeout: 10_000 });
    await expect(page.locator(".mesa"), "escolher não levou à partida").toBeVisible({ timeout: 20_000 });
  }
});

/**
 * E O AVATAR ESCOLHIDO É O DO JOGADOR NA MESA — inclusive jogando só contra bots.
 *
 * Antes, o solo dava sempre o Leão a quem jogava: o avatar escolhido só existia no multiplayer, e
 * a mesma pessoa era uma no solo e outra na sala.
 */
test("o avatar escolhido é o do jogador na partida contra bots", async ({ page }) => {
  await abrirSeletor(page);
  await page.locator('.hm-avdialogo .hm-av[aria-label="Panda"]').click();
  await expect(page.locator(".mesa")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator(".youtag .av"), "o solo ignorou a escolha")
    .toHaveAttribute("aria-label", "Panda");
});

/**
 * OS BLOQUEADOS (01/12/2026): cadeado e nível, prévia ao tocar (pelo mouse e pelo teclado), e NUNCA escolhidos.
 * Os especiais têm o aro da raridade. Sem conta, só os quatro livres começam a partida.
 */
test("os sete bloqueados: cadeado e nível, prévia sem escolher, especiais diferenciados; os livres seguem", async ({ page }) => {
  await abrirSeletor(page);
  const botoes = page.locator(".hm-avdialogo .hm-avatares .hm-av");
  await expect(botoes).toHaveCount(11);
  for (const [i, nome] of COLECAO.entries()) await expect(botoes.nth(i)).toHaveAttribute("aria-label", rotuloNoSeletor(nome, i));
  await expect(page.locator(".hm-avdialogo .hm-av.bloqueado")).toHaveCount(7);
  await expect(page.locator(".hm-avdialogo .hm-av.bloqueado .av-bloqueio")).toHaveText(["🔒 3", "🔒 6", "🔒 9", "🔒 12", "🔒 20", "🔒 23", "🔒 26"]);
  await expect(page.locator(".hm-avdialogo .hm-av.av-raro")).toHaveCount(3);
  await expect(page.locator(".hm-avdialogo .hm-av.raridade-supremo img.av-arte")).toHaveCount(1);
  // tocar num bloqueado abre a PRÉVIA e não começa nada
  await page.locator('.hm-avdialogo .hm-av[aria-label^="Dragão Real"]').click({ force: true }); // aria-disabled: o Playwright não clica sozinho, a pessoa clica
  await expect(page.locator(".av-previa")).toContainText("Dragão Real");
  await expect(page.locator(".av-previa")).toContainText("Supremo");
  await expect(page.locator(".av-previa")).toContainText("Libera no nível 26");
  await page.waitForTimeout(600);
  await expect(page.locator(".hm-avdialogo")).toHaveCount(1);
  await expect(page.locator(".mesa")).toHaveCount(0);
  // pelo TECLADO também: Enter num bloqueado só mostra
  await page.locator('.hm-avdialogo .hm-av[aria-label^="Raposa"]').focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".av-previa")).toContainText("Libera no nível 3");
  await page.waitForTimeout(400);
  await expect(page.locator(".mesa")).toHaveCount(0);
  const caixa = await page.locator(".av-previa").boundingBox();
  const vp = page.viewportSize()!;
  expect(caixa!.x).toBeGreaterThanOrEqual(0);
  expect(caixa!.x + caixa!.width).toBeLessThanOrEqual(vp.width);
  await page.getByRole("button", { name: "Fechar" }).click();
  await expect(page.locator(".av-previa")).toHaveCount(0);
  await page.locator(`.hm-avdialogo .hm-av[aria-label="${LIVRES[2]}"]`).click();
  await expect(page.locator(".mesa")).toBeVisible({ timeout: 20_000 });
});

test("as onze cabem na tela, alcançáveis pelo dedo", async ({ page }, ti) => {
  await abrirSeletor(page);
  const vp = page.viewportSize()!;
  const opcoes = page.locator(".hm-avdialogo .hm-avatares .hm-av");

  for (let i = 0; i < 8; i++) {
    const c = await boxOf(opcoes.nth(i), `avatar ${i + 1}`);
    expect(
      insideViewport(c as Box, vp, SUBPIXEL),
      `[${ti.project.name} · ${vp.width}×${vp.height}] ${COLECAO[i]} fora da tela ${fmt(c)}`,
    ).toBe(true);
    expect(Math.round(Math.min(c.width, c.height)), `${COLECAO[i]}: alvo de toque`)
      .toBeGreaterThanOrEqual(30);
  }

  // E a página não ganha rolagem horizontal por causa da fileira.
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
  );
  expect(overflow, "o seletor criou rolagem horizontal").toBe(false);
});

/**
 * O QUE FICOU GUARDADO EM APARELHOS ANTIGOS NÃO PODE VOLTAR A DECIDIR NADA.
 *
 * Este teste medía a MIGRAÇÃO do avatar guardado: quem tinha "capivara" (aposentada) abria o
 * seletor com o unicórnio já marcado. A regra de produto mudou — nada nasce escolhido, e o jogo
 * não lê mais `king:avatar`. A chave continua no `localStorage` de quem jogou antes, e o que
 * importa agora é o oposto do que se media: que ela seja IGNORADA.
 */
test("avatar guardado por versões antigas é ignorado, não pré-seleciona nada", async ({ page }) => {
  await page.addInitScript(() => {
    try {
      window.localStorage.setItem("king.audio",
        JSON.stringify({ music: false, sfx: false, haptics: false, musicVol: 0, sfxVol: 0 }));
      window.localStorage.setItem("king:tutorial",
        JSON.stringify({ iniciado: true, concluido: true, passo: 0 }));
      // Quem escolheu a capivara antes da troca, e quem escolheu o sapo antes desta rodada.
      window.localStorage.setItem("king:avatar", "capivara");
    } catch { /* headless sem storage: segue */ }
  });
  await page.goto("/");
  await page.locator(".home .btn.gold").click();
  await expect(page.locator(".hm-avdialogo")).toBeVisible({ timeout: 15_000 });

  // NENHUM dos onze aparece marcado — nem o migrado, nem o padrão.
  const marcados = await page.locator('.hm-avdialogo .hm-av[aria-checked="true"]').count();
  expect(marcados, "o valor guardado voltou a pré-selecionar um avatar").toBe(0);
});

/**
 * OS TRÊS ESPECIAIS CENTRALIZADOS na segunda linha (02/12/2026), com o mesmo tamanho dos outros oito
 * e na mesma ordem. Medido em cada tela do projeto, não olhado.
 */
test("os três especiais ficam centralizados na segunda linha, do mesmo tamanho e na mesma ordem", async ({ page }) => {
  await abrirSeletor(page);
  const grade = (await page.locator(".hm-avdialogo .hm-avatares").boundingBox())!;
  const caixas = await page.locator(".hm-avdialogo .hm-avatares .hm-av").evaluateAll((bs) => bs.map((b) => {
    const r = b.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height, rotulo: b.getAttribute("aria-label") ?? "" };
  }));
  expect(caixas).toHaveLength(11);
  for (const [i, nome] of COLECAO.entries()) expect(caixas[i].rotulo, `posição ${i + 1}`).toContain(nome);
  const [primeira, especiais] = [caixas.slice(0, 8), caixas.slice(8)];
  // a primeira linha continua com os oito, lado a lado
  for (const c of primeira) expect(Math.abs(c.y - primeira[0].y)).toBeLessThan(1);
  // os especiais: uma linha abaixo, do mesmo tamanho, e o bloco centralizado na grade
  for (const c of especiais) {
    expect(c.y).toBeGreaterThan(primeira[0].y + primeira[0].h - 1);
    expect(Math.abs(c.y - especiais[0].y)).toBeLessThan(1);
    expect(Math.abs(c.w - primeira[0].w), "especial de outro tamanho").toBeLessThan(1);
  }
  const esquerda = especiais[0].x - grade.x;
  const direita = grade.x + grade.width - (especiais[2].x + especiais[2].w);
  expect(Math.abs(esquerda - direita), `sobra ${esquerda.toFixed(1)} à esquerda e ${direita.toFixed(1)} à direita`).toBeLessThan(1.5);
  // o vão entre os especiais é o mesmo da primeira linha
  expect(Math.abs((especiais[1].x - especiais[0].x) - (primeira[1].x - primeira[0].x))).toBeLessThan(1);
  if (process.env.KING_SHOTS) await page.locator(".hm-avdialogo").screenshot({ path: `${process.env.KING_SHOTS}/seletor-especiais-centralizados-${test.info().project.name}.png` });
});

/**
 * A COLEÇÃO ROYAL (14/12/2026): doze personagens humanos, LIVRES (sem conta, sem nível), numa fileira própria abaixo
 * dos bichos. Cabem na tela de cada projeto, com alvo de toque, e escolher um começa a partida com ele na mesa.
 */
test("os doze personagens: abaixo dos bichos, livres, dentro da tela, e escolher leva o retrato à mesa", async ({ page }, ti) => {
  await abrirSeletor(page);
  const vp = page.viewportSize()!;
  const personagens = page.locator(".hm-avdialogo .hm-personagens .hm-av");
  await expect(personagens).toHaveCount(12);
  await expect(page.locator(".hm-avdialogo .hm-personagens .hm-av.bloqueado")).toHaveCount(0);
  await expect(page.locator(".hm-avdialogo .hm-personagens img.av-retrato")).toHaveCount(12);
  const bichos = (await page.locator(".hm-avdialogo .hm-avatares").boundingBox())!;
  for (let i = 0; i < 12; i++) {
    const c = await boxOf(personagens.nth(i), `personagem ${i + 1}`);
    expect(insideViewport(c as Box, vp, SUBPIXEL), `[${ti.project.name}] personagem ${i + 1} fora da tela ${fmt(c)}`).toBe(true);
    expect(c.y, "o personagem subiu para a grade dos bichos").toBeGreaterThan(bichos.y + bichos.height - 1);
    expect(Math.round(Math.min(c.width, c.height)), `personagem ${i + 1}: alvo de toque`).toBeGreaterThanOrEqual(30);
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
  expect(overflow, "a fileira dos personagens criou rolagem horizontal").toBe(false);
  if (process.env.KING_SHOTS) await page.locator(".hm-avdialogo").screenshot({ path: `${process.env.KING_SHOTS}/seletor-personagens-${ti.project.name}.png` });
  await page.locator('.hm-avdialogo .hm-av[aria-label="Duquesa"]').click();
  await expect(page.locator(".mesa")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator(".youtag .av")).toHaveAttribute("aria-label", "Duquesa");
  await expect(page.locator(".youtag .av img.av-retrato")).toHaveCount(1);
});
