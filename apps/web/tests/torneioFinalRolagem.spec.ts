/**
 * A TELA FINAL DO TORNEIO ROLA ATÉ OS QUATRO COLOCADOS E ATÉ O BOTÃO "Home" (rodada F, 852x393).
 *
 * Em 852x393 a tela final (a conquista) é mais alta que a janela: o botão "Home" fica abaixo da dobra. A
 * promessa é que ele, e cada degrau do pódio, seja ALCANÇÁVEL pela rolagem e CLICÁVEL ali. Este teste usa
 * o fluxo real do app (torneio local com bots, `?seed=` + `?mao=` do E2E determinístico, o mesmo de
 * `torneioSolo.spec.ts`) para 16 e 32 jogadores e, na tela final, rola até cada um dos quatro lugares e até
 * "Home": cada um tem de ficar inteiro à vista e ser o alvo real do toque (`elementFromPoint`) e passar na
 * checagem de acionabilidade do Playwright (`click({ trial: true })`, que não clica).
 *
 * Também registra, sem afirmar regra nova, o que a mesa da final mostrou do DESEMPATE (a cadeia mora em
 * `@king/engine`, `torneio.ts`): se houve empate de pontos, a frase da tela diz quem ficou à frente e por quê.
 */
import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { RELOGIO_DA_CELEBRACAO, jogarComPiloto, tocar } from "./helpers/torneio.js";
import { MAO_DO_E2E, ROTULO_DO_AVATAR_DO_E2E, SEMENTES_DO_E2E } from "./fixtures/torneioDeterministico.js";

const PASTA = process.env.KING_SHOTS;

test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== "852x393", "evidência de rolagem pedida para 852x393 (os outros tamanhos têm os próprios testes)");
  await page.addInitScript(() => {
    window.localStorage.setItem("king.audio", JSON.stringify({ music: false, sfx: false, haptics: false, musicVol: 0, sfxVol: 0 }));
    window.localStorage.setItem("king:tutorial", JSON.stringify({ iniciado: true, concluido: true, passo: 0 }));
  });
  await page.addInitScript(RELOGIO_DA_CELEBRACAO);
});

async function abrir(page: Page, formato: RegExp, n: number) {
  await tocar(page, "Jogar mini-torneio");
  await expect(page.locator(".hm-avdialogo")).toBeVisible();
  await page.locator(`.hm-avdialogo .sa-av[aria-label="${ROTULO_DO_AVATAR_DO_E2E}"]`).click();
  await tocar(page, formato);
  await expect(page.locator(".tn-elenco li")).toHaveCount(n);
  await tocar(page, "Sortear as mesas");
  await tocar(page, "Jogar as outras mesas");
  await expect(page.locator(".tn-confronto")).toBeVisible({ timeout: 60_000 });
}

/** Rola até o alvo, confere que está INTEIRO na janela e que o toque no centro cai nele. */
async function alcancavel(page: Page, alvo: ReturnType<Page["locator"]>, oque: string): Promise<void> {
  await alvo.scrollIntoViewIfNeeded();
  await page.waitForTimeout(250);
  const vp = page.viewportSize()!;
  const b = await alvo.boundingBox();
  expect(b, `${oque}: sem caixa`).not.toBeNull();
  expect(b!.x, `${oque}: sai pela esquerda`).toBeGreaterThanOrEqual(-1);
  expect(b!.y, `${oque}: sai por cima`).toBeGreaterThanOrEqual(-1);
  expect(b!.x + b!.width, `${oque}: sai pela direita`).toBeLessThanOrEqual(vp.width + 1);
  expect(b!.y + b!.height, `${oque}: sai por baixo`).toBeLessThanOrEqual(vp.height + 1);
  const noToque = await alvo.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const topo = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return !!topo && (el === topo || el.contains(topo) || topo.contains(el));
  });
  expect(noToque, `${oque}: outro elemento cobre o toque`).toBe(true);
}

for (const [n, formato, sem, fases, titulo] of [
  [16, /Mini-torneio: 16 participantes/, SEMENTES_DO_E2E.mini16.vitoria, 3, "Campeão do mini-torneio!"],
  [32, /Copa Completa: 32 participantes/, SEMENTES_DO_E2E.copa32.vitoria, 4, "Campeão da Copa!"],
] as const) {
  test(`tela final de ${n}: rola até os quatro colocados e até o Home, todos inteiros e clicáveis`, async ({ page }, info) => {
    test.setTimeout(600_000);
    await page.goto(`/?seed=${sem}&mao=${MAO_DO_E2E}`);
    await abrir(page, formato, n);
    let desempate = "";
    for (let f = 0; f < fases; f++) {
      const final = f === fases - 1;
      await expect(page.locator(".tn-confronto")).toBeVisible({ timeout: 60_000 });
      await tocar(page, "▶ Jogar");
      await jogarComPiloto(page);
      await expect(page.locator(".tn-tabela li.tn-eu.tn-passou")).toHaveCount(1);
      if (final) {
        const nota = page.locator(".tn-desempate");
        desempate = (await nota.count()) ? (await nota.innerText()).replace(/\s+/g, " ").trim() : "(sem empate de pontos na final)";
      }
      await tocar(page, "Continuar");
      if (!final) { await expect(page.locator(".tn-avanco")).toBeVisible({ timeout: 20_000 }); await tocar(page, "Continuar"); }
    }
    const celebra = page.getByRole("dialog", { name: titulo });
    await expect(celebra).toBeVisible({ timeout: 20_000 });
    await expect(celebra).toHaveCount(0, { timeout: 20_000 });
    const fim = page.locator(".tn-fim");
    await expect(fim).toBeVisible();
    await page.waitForTimeout(1500);

    const degraus = page.locator(".tn-podio4 > li");
    await expect(degraus).toHaveCount(4);
    const log: string[] = [`${n} jogadores · desempate na final: ${desempate}`];
    if (PASTA) { mkdirSync(PASTA, { recursive: true }); await page.screenshot({ path: join(PASTA, `final-${n}-0-topo.png`) }); }
    for (let i = 0; i < 4; i++) {
      const lugar = degraus.nth(i);
      await alcancavel(page, lugar, `${i + 1}º colocado`);
      log.push(`${(await lugar.getAttribute("aria-label")) ?? ""} | rolagem ${await page.evaluate(() => Math.round(Math.max(window.scrollY, ...[...document.querySelectorAll("*")].map((e) => e.scrollTop))))}px`);
      if (PASTA) await page.screenshot({ path: join(PASTA, `final-${n}-${i + 1}-colocado.png`) });
    }
    const home = fim.getByRole("button", { name: "Home", exact: true });
    await alcancavel(page, home, "botão Home");
    await home.click({ trial: true }); // acionável (visível, estável, recebe o toque) sem clicar
    if (PASTA) {
      await page.screenshot({ path: join(PASTA, `final-${n}-5-home.png`) });
      writeFileSync(join(PASTA, `final-${n}-log.txt`), log.join("\n") + "\n");
    }
    info.annotations.push({ type: "desempate", description: desempate });
    // o Home de fato leva à Home
    await home.click();
    await expect(page.locator(".home")).toBeVisible({ timeout: 15_000 });
  });
}
