/**
 * O SELETOR DE AVATARES no navegador de verdade (KING 0.3.0 Royal Edition, 15/12/2026).
 *
 * Duas coleções (Animais e Royal), 22 avatares: os OITO bichos regulares abrem sem nível da conta (decisão definitiva do
 * titular, 15/12/2026); os outros 14 (3 especiais e 11 Royal) ficam visíveis, com cadeado e o nível, e NUNCA são escolhidos (clique ou teclado só consultam). O que só o navegador prova:
 * o diálogo cabe na tela de cada viewport (rolando por dentro, nunca saindo pelo topo), cada avatar é alcançável por
 * um dedo e escolher um livre começa a partida com ele na mesa.
 * Este build não tem conta, então o nível é "nenhum": é exatamente o caso de quem ainda não logou.
 */
import { test, expect, type Page } from "@playwright/test";

const ANIMAIS = ["leao", "coruja", "panda", "sapo", "raposa", "macaco", "tucano", "unicornio", "leao-imperial", "fenix", "dragao"];
const ROYAL = ["escudeira", "aprendiz", "princesa", "bobo", "principe", "duquesa", "valete", "mestre", "rainha", "rei", "imperador"];
const LIVRES = ["leao", "coruja", "panda", "sapo", "raposa", "macaco", "tucano", "unicornio"];
/** O nível de cada bloqueado (espelha NIVEL_DO_AVATAR e as migrações). */
const NIVEL: Record<string, number> = {
  "leao-imperial": 20, fenix: 23, dragao: 26,
  escudeira: 2, aprendiz: 3, princesa: 5, bobo: 6, principe: 8, duquesa: 9, valete: 12, mestre: 15, rainha: 18, rei: 21, imperador: 30,
};
const av = (page: Page, id: string) => page.locator(`.hm-avdialogo .sa-av[data-avatar="${id}"]`);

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
  // O seletor aparece quando uma ação precisa de identidade — aqui, "Jogar agora".
  await page.locator(".home .btn.gold").click();
  // Com uma partida salva no aparelho, começar outra pede confirmação antes do avatar (29/11/2026).
  if (trocandoASalva) await page.getByRole("button", { name: "Começar nova partida" }).click();
  await expect(page.locator(".hm-avdialogo")).toBeVisible({ timeout: 15_000 });
}

test("são 22 em duas coleções (Animais e Royal), na ordem oficial, com três especiais no fim de cada uma", async ({ page }) => {
  await abrirSeletor(page);
  await expect(page.locator(".hm-avdialogo .sa-colecao")).toHaveCount(2);
  await expect(page.locator(".hm-avdialogo .sa-colecao .sa-titulo span")).toHaveText(["Animais", "Royal"]);
  await expect(page.locator(".hm-avdialogo .sa-av")).toHaveCount(22);
  const ids = (sel: string) => page.locator(`.hm-avdialogo ${sel} .sa-av`).evaluateAll((bs) => bs.map((b) => b.getAttribute("data-avatar")));
  expect(await ids(".sa-animais")).toEqual(ANIMAIS);
  expect(await ids(".sa-royal")).toEqual(ROYAL);
  await expect(page.locator(".hm-avdialogo .sa-especiais .sa-av")).toHaveCount(6);
  // A capivara era quem ficava à esquerda do sapo, com 🦫 por não ter emoji próprio; vovó e conselheira nunca foram publicadas.
  const texto = (await page.locator(".hm-avdialogo").innerText()) + (await page.locator(".hm-avdialogo .sa-av").evaluateAll((bs) => bs.map((b) => b.getAttribute("aria-label")).join(" ")));
  expect(texto).not.toMatch(/Capivara|Vovó|Conselheira/i);
});

/**
 * ESCOLHER É UM TOQUE, e o toque leva a ação junto: escolher fecha o diálogo e a partida começa.
 */
test("Panda, Sapo e Coruja (livres) são escolhíveis, e a escolha inicia a partida", async ({ page }) => {
  for (const [i, id] of ["panda", "sapo", "coruja"].entries()) {
    await abrirSeletor(page, i > 0); // a partida da volta anterior ficou salva
    const b = av(page, id);
    await b.scrollIntoViewIfNeeded();
    await expect(b, `${id} não está no seletor`).toBeVisible();
    await b.click();
    await expect(page.locator(".hm-avdialogo")).toHaveCount(0, { timeout: 10_000 });
    await expect(page.locator(".mesa"), "escolher não levou à partida").toBeVisible({ timeout: 20_000 });
  }
});

/**
 * 15/12/2026 (decisão definitiva do titular): Raposa, Macaco, Tucano e Unicórnio deixaram de ser recompensa de nível —
 * SEM conta, cada um é escolhível e vai para a mesa com o jogador.
 */
test("Raposa, Macaco, Tucano e Unicórnio (livres) são escolhíveis sem conta, e o escolhido é o do jogador na mesa", async ({ page }) => {
  const ROTULO: Record<string, string> = { raposa: "Raposa", macaco: "Macaco", tucano: "Tucano", unicornio: "Unicórnio" };
  for (const [i, id] of ["raposa", "macaco", "tucano", "unicornio"].entries()) {
    await abrirSeletor(page, i > 0); // a partida da volta anterior ficou salva
    const b = av(page, id);
    await b.scrollIntoViewIfNeeded();
    await expect(b, id).not.toHaveClass(/bloqueado/);
    await expect(b, id).not.toHaveAttribute("aria-disabled", "true");
    await expect(b.locator(".sa-selo"), id).toHaveCount(0);
    await b.click();
    await expect(page.locator(".hm-avdialogo")).toHaveCount(0, { timeout: 10_000 });
    await expect(page.locator(".mesa"), `escolher ${id} não levou à partida`).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(".youtag .av"), `o solo ignorou ${id}`).toHaveAttribute("aria-label", ROTULO[id]);
  }
});

/** E O AVATAR ESCOLHIDO É O DO JOGADOR NA MESA — inclusive jogando só contra bots. */
test("o avatar escolhido é o do jogador na partida contra bots", async ({ page }) => {
  await abrirSeletor(page);
  await av(page, "panda").click();
  await expect(page.locator(".mesa")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator(".youtag .av"), "o solo ignorou a escolha").toHaveAttribute("aria-label", "Panda");
});

/**
 * OS BLOQUEADOS: cadeado e nível, consulta ao tocar (mouse e teclado), e NUNCA escolhidos — dos dois lados (bichos e
 * Royal). Sem conta, só os oito livres começam a partida.
 */
test("os 14 bloqueados: cadeado e nível, consulta sem escolher, especiais diferenciados; os livres seguem", async ({ page }) => {
  await abrirSeletor(page);
  await expect(page.locator(".hm-avdialogo .sa-av.bloqueado")).toHaveCount(14);
  await expect(page.locator(".hm-avdialogo .sa-animais .sa-av.bloqueado")).toHaveCount(3);
  for (const id of LIVRES) await expect(av(page, id)).not.toHaveClass(/bloqueado/);
  for (const [id, n] of Object.entries(NIVEL)) {
    await expect(av(page, id), id).toHaveClass(/bloqueado/);
    await expect(av(page, id), id).toHaveAttribute("aria-disabled", "true");
    await expect(av(page, id).locator(".sa-selo"), id).toHaveText(`🔒 Nível ${n}`);
  }
  // tocar num bloqueado CONSULTA (o nível e o que falta) e não começa nada
  await av(page, "dragao").click({ force: true }); // aria-disabled: o Playwright não clica sozinho, a pessoa clica
  await expect(page.locator(".hm-avdialogo .sa-info")).toContainText("Dragão Real");
  await expect(page.locator(".hm-avdialogo .sa-info")).toContainText("Nível 26");
  await av(page, "imperador").click({ force: true });
  await expect(page.locator(".hm-avdialogo .sa-info")).toContainText("Imperador Royal");
  await expect(page.locator(".hm-avdialogo .sa-info")).toContainText("Nível 30");
  await page.waitForTimeout(600);
  await expect(page.locator(".hm-avdialogo")).toHaveCount(1);
  await expect(page.locator(".mesa")).toHaveCount(0);
  // pelo TECLADO também: Enter num bloqueado só mostra
  await av(page, "duquesa").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".hm-avdialogo .sa-info")).toContainText("Duquesa");
  await expect(page.locator(".hm-avdialogo .sa-info")).toContainText("Nível 9");
  await page.waitForTimeout(400);
  await expect(page.locator(".mesa")).toHaveCount(0);
  await expect(page.locator(".hm-avdialogo")).toHaveCount(1);
  await av(page, LIVRES[2]).click();
  await expect(page.locator(".mesa")).toBeVisible({ timeout: 20_000 });
});

test("os 22 cabem no diálogo, que cabe na tela e rola por dentro; cada um é alcançável pelo dedo", async ({ page }, ti) => {
  await abrirSeletor(page);
  const vp = page.viewportSize()!;
  const dlg = page.locator(".hm-avdialogo");
  const d = (await dlg.boundingBox())!;
  expect(d.y, "o diálogo saiu pelo topo").toBeGreaterThanOrEqual(-0.5);
  expect(d.x, "o diálogo saiu pela esquerda").toBeGreaterThanOrEqual(-0.5);
  expect(d.y + d.height, "o diálogo passou da base").toBeLessThanOrEqual(vp.height + 0.5);
  expect(d.x + d.width, "o diálogo passou da direita").toBeLessThanOrEqual(vp.width + 0.5);
  const opcoes = page.locator(".hm-avdialogo .sa-av");
  for (let i = 0; i < 22; i++) {
    const o = opcoes.nth(i);
    await o.scrollIntoViewIfNeeded();
    const c = (await o.boundingBox())!;
    const id = await o.getAttribute("data-avatar");
    // depois de rolar, o avatar está dentro do diálogo e da tela
    expect(c.y, `${id} acima do diálogo`).toBeGreaterThanOrEqual(d.y - 1);
    expect(c.y + c.height, `${id} abaixo do diálogo`).toBeLessThanOrEqual(d.y + d.height + 1);
    expect(c.x, `${id} fora à esquerda`).toBeGreaterThanOrEqual(-0.5);
    expect(c.x + c.width, `${id} fora à direita`).toBeLessThanOrEqual(vp.width + 0.5);
    expect(Math.round(Math.min(c.width, c.height)), `[${ti.project.name}] ${id}: alvo de toque`).toBeGreaterThanOrEqual(30);
  }
  // E a página não ganha rolagem horizontal por causa do seletor.
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
  expect(overflow, "o seletor criou rolagem horizontal").toBe(false);
  if (process.env.KING_SHOTS) await dlg.screenshot({ path: `${process.env.KING_SHOTS}/seletor-22-${ti.project.name}.png` });
});

/**
 * O QUE FICOU GUARDADO EM APARELHOS ANTIGOS NÃO PODE VOLTAR A DECIDIR NADA: nada nasce escolhido, e o jogo não lê
 * `king:avatar` (a chave continua no `localStorage` de quem jogou antes e é IGNORADA).
 */
test("avatar guardado por versões antigas é ignorado, não pré-seleciona nada", async ({ page }) => {
  await page.addInitScript(() => {
    try {
      window.localStorage.setItem("king.audio",
        JSON.stringify({ music: false, sfx: false, haptics: false, musicVol: 0, sfxVol: 0 }));
      window.localStorage.setItem("king:tutorial",
        JSON.stringify({ iniciado: true, concluido: true, passo: 0 }));
      window.localStorage.setItem("king:avatar", "capivara");
    } catch { /* headless sem storage: segue */ }
  });
  await page.goto("/");
  await page.locator(".home .btn.gold").click();
  await expect(page.locator(".hm-avdialogo")).toBeVisible({ timeout: 15_000 });
  const marcados = await page.locator('.hm-avdialogo .sa-av[aria-checked="true"]').count();
  expect(marcados, "o valor guardado voltou a pré-selecionar um avatar").toBe(0);
});

/**
 * A COLEÇÃO ROYAL é por nível (nenhum personagem é livre): sem conta, escolher um deles não começa a partida;
 * o retrato dos 11 personagens aparece no seletor.
 */
test("Royal: onze personagens com retrato, todos bloqueados sem conta, e escolher um não leva à mesa", async ({ page }) => {
  await abrirSeletor(page);
  await expect(page.locator(".hm-avdialogo .sa-royal .sa-av")).toHaveCount(11);
  await expect(page.locator(".hm-avdialogo .sa-royal .sa-av.bloqueado")).toHaveCount(11);
  await expect(page.locator(".hm-avdialogo .sa-royal img.av-retrato")).toHaveCount(11);
  await av(page, "duquesa").click({ force: true });
  await page.waitForTimeout(500);
  await expect(page.locator(".mesa")).toHaveCount(0);
  await expect(page.locator(".hm-avdialogo")).toHaveCount(1);
});
