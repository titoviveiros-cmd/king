/**
 * A REGRA DE JOGADORES NA HOME, no navegador.
 *
 * O rodapé dizia "1 jogador + 3 bots" com o painel "Jogar com amigos" aberto, e a sala multiplayer
 * exige 2 humanos. Aqui se confere o que o render estático não alcança: o CLIQUE que abre e fecha o
 * painel, e que a regra dos amigos fica À VISTA ao abrir — nas telas baixas, o rodapé fica abaixo
 * da dobra, e por isso a regra mora no topo do painel.
 *
 * Roda nas três telas da QA (667×375, 800×360, 852×393), cada teste fixando a própria geometria.
 */
import { test, expect, type Page } from "@playwright/test";

const SOLO = "1 jogador + 3 bots · 10 mãos";
const AMIGOS = "Mínimo de 2 jogadores humanos · bots completam a mesa · 10 mãos";
const TELAS = [{ width: 667, height: 375 }, { width: 800, height: 360 }, { width: 852, height: 393 }];

// A geometria é fixada no teste: basta um projeto para rodar as três telas.
test.beforeEach(({}, info) => { test.skip(info.project.name !== "800x360", "a spec fixa as próprias telas"); });

const rodape = (page: Page) => page.locator(".home .foot");

async function semSobreposicao(page: Page) {
  return page.evaluate(() => {
    const doc = document.documentElement;
    const rolagemLateral = doc.scrollWidth > doc.clientWidth || document.querySelector(".home")!.scrollWidth > document.querySelector(".home")!.clientWidth;
    const regra = document.querySelector(".hm-regra");
    const colisoes: string[] = [];
    if (regra) {
      const r = regra.getBoundingClientRect();
      for (const e of document.querySelectorAll(".home .row, .hm-online > *:not(.hm-regra), .hm-tutorial, .home .foot")) {
        const b = e.getBoundingClientRect();
        if (b.width && r.left < b.right && b.left < r.right && r.top < b.bottom && b.top < r.bottom) colisoes.push(e.className);
      }
    }
    return { rolagemLateral, colisoes };
  });
}

for (const tela of TELAS) {
  test(`${tela.width}×${tela.height}: solo → amigos aberto → fechado`, async ({ page }) => {
    await page.setViewportSize(tela);
    await page.goto("/");

    // 1. modo solo
    await expect(rodape(page)).toHaveText(`${SOLO} · Privacidade`);
    await expect(page.locator(".hm-regra")).toHaveCount(0);

    // 2. painel aberto: a regra dos 2 humanos À VISTA, sem rolar; o rodapé não diz "3 bots"
    await page.getByRole("button", { name: "Jogar com amigos" }).click();
    const regra = page.locator(".hm-online .hm-regra");
    await expect(regra).toHaveText(AMIGOS);
    await expect(regra).toBeInViewport({ ratio: 1 });
    await expect(rodape(page)).toHaveText("Privacidade");
    await expect(page.locator(".home")).not.toContainText("3 bots");
    await expect(page.locator(".home .foot .hm-privacidade")).toHaveAttribute("href", "/privacidade.html");
    expect(await semSobreposicao(page)).toEqual({ rolagemLateral: false, colisoes: [] });

    // 3. painel fechado: volta o texto do Jogar agora
    await page.getByRole("button", { name: "Jogar com amigos" }).click();
    await expect(page.locator(".hm-online")).toHaveCount(0);
    await expect(rodape(page)).toHaveText(`${SOLO} · Privacidade`);
    expect(await semSobreposicao(page)).toEqual({ rolagemLateral: false, colisoes: [] });
  });

  test(`${tela.width}×${tela.height}: convite por link abre o painel já com a regra certa`, async ({ page }) => {
    await page.setViewportSize(tela);
    await page.goto("/?sala=0315");
    const regra = page.locator(".hm-online .hm-regra");
    await expect(regra).toHaveText(AMIGOS);
    await expect(regra).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole("button", { name: "Entrar na sala" })).toBeInViewport();
    await expect(rodape(page)).toHaveText("Privacidade");
    await expect(page.locator(".home")).not.toContainText("3 bots");
    expect(await semSobreposicao(page)).toEqual({ rolagemLateral: false, colisoes: [] });
  });
}
