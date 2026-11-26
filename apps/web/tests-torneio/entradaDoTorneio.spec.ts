/**
 * A ENTRADA DO MINI-TORNEIO ONLINE — código, "Entrar no torneio" e "Voltar ao torneio" numa linha só.
 *
 * O rótulo "Código do torneio" ocupava a largura inteira (`.hm-campo{width:100%}`, herdado da Home),
 * e o flex quebrava: campo numa linha, botões em outra. Aqui se exige, nas telas deitadas, os três
 * grupos na MESMA linha (centros alinhados), na ordem certa, sem colisão nem rolagem lateral, com
 * alvos de toque ≥ 40px de altura; e, onde a linha única não cabe (celular em pé), uma quebra
 * organizada: nada cortado, nada sobreposto, tudo dentro da tela.
 *
 * Roda num projeto só; cada teste fixa a própria tela. `KING_SHOTS` = pasta para as capturas.
 */
import { test, expect, type Page } from "@playwright/test";

const DEITADAS = [
  { width: 667, height: 375 }, { width: 740, height: 320 }, { width: 800, height: 360 },
  { width: 852, height: 300 }, { width: 852, height: 393 },
];
const EM_PE = [{ width: 375, height: 812 }, { width: 360, height: 740 }];

test.beforeEach(({}, info) => { test.skip(info.project.name !== "800x360", "a spec fixa as próprias telas"); });

async function abrirEntrada(page: Page, comTorneioAnterior: boolean) {
  await page.addInitScript((anterior) => {
    try {
      localStorage.setItem("king:e2e-sub", "00000000-0000-4000-d000-000000000001");
      localStorage.setItem("king.audio", JSON.stringify({ music: false, sfx: false, haptics: false, musicVol: 0, sfxVol: 0 }));
      localStorage.setItem("king:tutorial", JSON.stringify({ iniciado: true, concluido: true, passo: 0 }));
      if (anterior) localStorage.setItem("king:torneio-online", JSON.stringify({ codigo: "123456", vistoEm: Date.now() }));
      else localStorage.removeItem("king:torneio-online");
    } catch { /* sem storage */ }
  }, comTorneioAnterior);
  await page.goto("/");
  await page.getByRole("button", { name: "Jogar com amigos" }).click();
  await page.locator(".hm-online input").first().fill("Ana");
  await page.getByRole("button", { name: /Mini-torneio online/ }).click();
  await page.locator('.hm-avdialogo .hm-av[aria-label="Coruja"]').click();
  await expect(page.getByRole("heading", { name: "Mini-torneio online" })).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => document.fonts.ready);
  // as animações de entrada dos cartões (finitas) terminam antes de medir e de fotografar
  await page.evaluate(() => Promise.all(document.getAnimations()
    .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => undefined))));
}

/** Caixas do grupo de entrada e dos cartões, medidas na tela. */
const medir = (page: Page) => page.evaluate(() => {
  const r = (e: Element | null) => {
    if (!e) return null;
    const b = e.getBoundingClientRect();
    return { l: b.left, t: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height, cy: (b.top + b.bottom) / 2 };
  };
  const bloco = document.querySelector(".tno-entrar")!;
  return {
    vw: innerWidth, vh: innerHeight,
    lateral: document.documentElement.scrollWidth > innerWidth || document.querySelector(".tn-corpo")!.scrollWidth > document.querySelector(".tn-corpo")!.clientWidth,
    rotulo: r(bloco.querySelector(".hm-campo span")),
    campo: r(bloco.querySelector(".hm-campo input")),
    grupoCampo: r(bloco.querySelector(".hm-campo")),
    entrar: r([...bloco.querySelectorAll("button")].find((b) => b.textContent!.includes("Entrar no torneio")) ?? null),
    voltar: r(bloco.querySelector(".tn-continuar")),
    cartoes: [...document.querySelectorAll(".tn-formato")].map(r),
  };
});

type Caixa = { l: number; t: number; r: number; b: number; w: number; h: number; cy: number };
const tocam = (a: Caixa, b: Caixa) => a.l < b.r - 0.5 && b.l < a.r - 0.5 && a.t < b.b - 0.5 && b.t < a.b - 0.5;
const dentro = (a: Caixa, vw: number) => a.l >= -0.5 && a.r <= vw + 0.5;

for (const tela of DEITADAS) {
  for (const anterior of [true, false]) {
    test(`${tela.width}×${tela.height}${anterior ? " com torneio anterior" : ""}: código, Entrar${anterior ? " e Voltar" : ""} na mesma linha`, async ({ page }, info) => {
      await page.setViewportSize(tela);
      await abrirEntrada(page, anterior);
      const m = await medir(page);
      const pasta = process.env.KING_SHOTS;
      await page.screenshot({ path: pasta ? `${pasta}/entrada-${tela.width}x${tela.height}${anterior ? "-voltar" : ""}.png` : info.outputPath("entrada.png") });

      const grupos = [m.grupoCampo!, m.entrar!, ...(anterior ? [m.voltar!] : [])];
      expect(m.voltar === null, "o Voltar aparece só com torneio anterior").toBe(!anterior);
      // a mesma linha: os controles (campo e botões) com os centros alinhados (≤ 2px)
      const centros = [m.campo!.cy, m.entrar!.cy, ...(anterior ? [m.voltar!.cy] : [])];
      expect(Math.max(...centros) - Math.min(...centros), "controles fora da mesma linha").toBeLessThanOrEqual(2);
      // a ordem: código → Entrar → Voltar, da esquerda para a direita, sem se tocar
      for (let i = 1; i < grupos.length; i++) expect(grupos[i].l, `ordem/colisão do grupo ${i}`).toBeGreaterThanOrEqual(grupos[i - 1].r);
      // o rótulo fica acima do campo, no mesmo grupo
      expect(m.rotulo!.b).toBeLessThanOrEqual(m.campo!.t + 0.5);
      // tudo dentro da tela, sem rolagem lateral, nada encostando nos cartões
      for (const g of grupos) expect(dentro(g, m.vw)).toBe(true);
      for (const c of m.cartoes) for (const g of grupos) expect(tocam(c!, g), "colisão com os cartões").toBe(false);
      expect(m.lateral, "rolagem lateral").toBe(false);
      // alvos de toque
      for (const g of [m.campo!, m.entrar!, ...(anterior ? [m.voltar!] : [])]) expect(g.h, "alvo de toque baixo").toBeGreaterThanOrEqual(40);
      // os cartões de 16 e 32 continuam lá, lado a lado
      expect(m.cartoes).toHaveLength(2);
      expect(Math.abs(m.cartoes[0]!.cy - m.cartoes[1]!.cy), "cartões fora da mesma linha").toBeLessThanOrEqual(1);
      // os 6 dígitos cabem no campo (o antigo cortava o "000000")
      const campo = page.getByLabel("Código do torneio");
      await campo.fill("888888");
      expect(await campo.evaluate((e: HTMLInputElement) => e.scrollWidth <= e.clientWidth), "os 6 dígitos não cabem no campo").toBe(true);
    });
  }
}

for (const tela of EM_PE) {
  test(`${tela.width}×${tela.height} (em pé): quebra organizada, nada cortado nem sobreposto`, async ({ page }, info) => {
    await page.setViewportSize(tela);
    await abrirEntrada(page, true);
    const pasta = process.env.KING_SHOTS;
    await page.screenshot({ path: pasta ? `${pasta}/entrada-${tela.width}x${tela.height}-voltar.png` : info.outputPath("entrada.png") });
    const rotacao = await page.locator(".rotate").isVisible().catch(() => false);
    test.skip(rotacao, "em pé o jogo mostra o aviso de girar o aparelho");
    const m = await medir(page);
    const grupos = [m.grupoCampo!, m.entrar!, m.voltar!];
    for (const g of grupos) expect(dentro(g, m.vw), "controle cortado").toBe(true);
    for (let i = 0; i < grupos.length; i++) for (let j = i + 1; j < grupos.length; j++) expect(tocam(grupos[i], grupos[j]), "controles sobrepostos").toBe(false);
    expect(m.lateral, "rolagem lateral").toBe(false);
  });
}
