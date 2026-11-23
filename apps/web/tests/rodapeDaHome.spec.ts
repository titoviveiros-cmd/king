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

/**
 * O CASO DIFÍCIL: convite nas alturas compactas. A linha da regra empurrava "Entrar na sala" e, em
 * 852×300, a fileira de ações saía 13 px pelo topo (CI 45099738912). Aqui a exigência é a fileira
 * INTEIRA na tela (topo ≥ 0), a regra visível e o "Entrar" alcançável — sem a tolerância de −1 px.
 */
for (const tela of [{ width: 852, height: 300 }, { width: 740, height: 320 }, { width: 852, height: 330 }]) {
  test(`${tela.width}×${tela.height} (compacta): convite com a regra, a fileira inteira e o Entrar na tela`, async ({ page }) => {
    await page.setViewportSize(tela);
    await page.goto("/?sala=0315");
    await expect(page.locator(".hm-online .hm-regra")).toHaveText(AMIGOS);
    await page.evaluate(() => document.fonts.ready);
    // A Home leva o "Entrar" à vista e depois devolve a fileira ao topo (dois quadros de rolagem).
    // Sob carga (13 telas em paralelo) isso passava dos 300 ms que este teste esperava às cegas:
    // espera-se a CONDIÇÃO. E o "Entrar" admite MENOS DE 1px de resíduo: o `scrollTop` é inteiro, e
    // um botão de borda fracionária fica 0,2px além da tela em 852×330 (medido) — invisível com
    // densidade 1. A fileira do topo segue sem tolerância nenhuma (foi lá que o defeito real de 13px apareceu).
    const RESIDUO = 0.99;
    const medir = () => page.evaluate(() => {
      const caixa = (e: Element) => e.getBoundingClientRect();
      const entrar = [...document.querySelectorAll(".hm-online button")].find((b) => b.textContent!.includes("Entrar"))!;
      return { fileira: caixa(document.querySelector(".home .row")!).top, regra: caixa(document.querySelector(".hm-regra")!).top, entrar: caixa(entrar).bottom, h: innerHeight };
    });
    await expect.poll(async () => { const x = await medir(); return x.fileira >= 0 && x.entrar <= x.h + RESIDUO; }, { timeout: 5_000 }).toBe(true);
    const m = await medir();
    expect(m.fileira, "a fileira de ações inteira na tela").toBeGreaterThanOrEqual(0);
    expect(m.regra, "a regra abaixo da fileira, na tela").toBeGreaterThan(m.fileira);
    expect(m.entrar, "Entrar na sala inteiro na tela").toBeLessThanOrEqual(m.h + RESIDUO);
    expect(await semSobreposicao(page)).toEqual({ rolagemLateral: false, colisoes: [] });
  });
}
