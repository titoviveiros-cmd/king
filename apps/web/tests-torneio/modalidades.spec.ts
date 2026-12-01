/**
 * AS MODALIDADES SEPARADAS E A REGRA DOS 2 HUMANOS À VISTA (27/11/2026) — app buildado com o torneio
 * online LIGADO (build e2e-torneio) e servidor de jogo real local (tests-torneio/servidor.mjs).
 *
 *   A. "▶ Jogar agora" — partida individual tradicional;
 *   B. "Jogar mini-torneio" / "↩ Continuar mini-torneio" — SÓ o torneio contra bots;
 *   C. "Jogar com amigos" — a regra "Mínimo de 2 jogadores humanos" no topo, C1 partida online
 *      (criar sala / código) e C2 mini-torneio online (criar 16 ou 32, código, entrar, voltar).
 *
 * Legibilidade medida no navegador: a regra em ≥ 15 px, dourada e em negrito, inteira na tela, sem
 * encostar em nada, nas telas deitadas do celular, em pé e no desktop. As duas sessões (save do
 * individual e registro do online) convivem sem uma tocar na outra.
 */
import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const TELAS = [
  { width: 667, height: 375 }, { width: 740, height: 320 }, { width: 800, height: 360 },
  { width: 852, height: 300 }, { width: 852, height: 393 }, { width: 1600, height: 900 },
];
const EM_PE = [{ width: 375, height: 812 }];

test.beforeEach(({}, info) => { test.skip(info.project.name !== "800x360", "a spec fixa as próprias telas"); });

async function foto(page: Page, nome: string) {
  const dir = process.env.KING_TELAS_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${nome}.png`) });
}

const SAVE_SOLO = { v: 3, formato: "mini16", semente: 5, avatar: "leao", qa: false, maoInicial: 1, resultados: {}, emPartida: null, partida: null, aVer: null, porBots: false };

async function preparar(page: Page, { solo, online }: { solo: boolean; online: boolean }) {
  await page.addInitScript(({ solo, online, save }) => {
    try {
      if (sessionStorage.getItem("preparado")) return;
      sessionStorage.setItem("preparado", "1");
      localStorage.setItem("king:e2e-sub", "00000000-0000-4000-d000-000000000011");
      localStorage.setItem("king.audio", JSON.stringify({ music: false, sfx: false, haptics: false, musicVol: 0, sfxVol: 0 }));
      localStorage.setItem("king:tutorial", JSON.stringify({ iniciado: true, concluido: true, passo: 0 }));
      if (solo) localStorage.setItem("king:torneio", JSON.stringify(save)); else localStorage.removeItem("king:torneio");
      if (online) localStorage.setItem("king:torneio-online", JSON.stringify({ codigo: "123456", vistoEm: Date.now() }));
      else localStorage.removeItem("king:torneio-online");
    } catch { /* */ }
  }, { solo, online, save: SAVE_SOLO });
}

/** A regra: tamanho, peso, cor, inteira na tela e sem encostar em nada do painel. */
const medirRegra = (page: Page, seletor: string, vizinhos: string) => page.evaluate(({ seletor, vizinhos }) => {
  const el = document.querySelector(seletor);
  if (!el) return null;
  const b = el.querySelector("b")!;
  const cs = getComputedStyle(b);
  const r = el.getBoundingClientRect();
  const toca = (x: DOMRect, y: DOMRect) => x.left < y.right - 0.5 && y.left < x.right - 0.5 && x.top < y.bottom - 0.5 && y.top < x.bottom - 0.5;
  const colisoes = [...document.querySelectorAll(vizinhos)].filter((v) => v !== el && !el.contains(v) && toca(r, v.getBoundingClientRect())).map((v) => v.className || v.tagName);
  return {
    texto: b.textContent,
    px: parseFloat(cs.fontSize),
    peso: Number(cs.fontWeight),
    cor: cs.color,
    dentro: r.left >= -0.5 && r.right <= innerWidth + 0.5 && r.width > 0,
    colisoes,
    lateral: document.documentElement.scrollWidth > innerWidth,
  };
}, { seletor, vizinhos });

for (const tela of [...TELAS, ...EM_PE]) {
  test(`${tela.width}×${tela.height}: Home separada; a regra dos 2 humanos grande no painel dos amigos`, async ({ page }) => {
    await page.setViewportSize(tela);
    await preparar(page, { solo: false, online: false });
    await page.goto("/");
    // painel fechado: nada de online, nada de regra dos 2; o mini-torneio da fileira é o individual
    await expect(page.getByRole("button", { name: "Jogar mini-torneio" })).toBeVisible();
    await expect(page.getByText(/Mini-torneio online/)).toHaveCount(0);
    await expect(page.locator(".regra-humanos")).toHaveCount(0);
    await page.getByRole("button", { name: "Jogar com amigos" }).click();
    const painel = page.locator(".hm-online");
    await expect(painel.locator(".regra-humanos")).toBeVisible();
    await expect(painel.getByText("Partida online", { exact: true })).toBeVisible();
    await expect(painel.getByText("Mini-torneio online · 16 ou 32")).toHaveCount(1);
    await expect(painel.getByRole("button", { name: "Criar uma sala" })).toHaveCount(1);
    await expect(painel.getByRole("button", { name: /🏆 Mini-torneio online/ })).toHaveCount(1);
    await painel.locator(".regra-humanos").scrollIntoViewIfNeeded();
    const m = await medirRegra(page, ".hm-online .regra-humanos", ".hm-online > *, .home .row > *");
    expect(m).toMatchObject({ texto: "Mínimo de 2 jogadores humanos", dentro: true, colisoes: [], lateral: false });
    expect(m!.px, "a regra em ≥ 15 px").toBeGreaterThanOrEqual(15);
    expect(m!.peso, "em negrito").toBeGreaterThanOrEqual(700);
    expect(m!.cor, "dourada (não o cinza apagado de antes)").toBe("rgb(244, 197, 66)");
    // os dois títulos dourados no mesmo eixo do bloco logo abaixo de cada um (30/11/2026)
    const desvios = await painel.locator(".hm-modo").evaluateAll((els) => els.map((e) => {
      const texto = document.createRange();
      texto.selectNodeContents(e);
      const [t, b] = [texto.getBoundingClientRect(), e.nextElementSibling!.getBoundingClientRect()];
      return Math.abs(t.left + t.width / 2 - (b.left + b.width / 2));
    }));
    expect(desvios).toHaveLength(2);
    for (const d of desvios) expect(d, "título fora do centro").toBeLessThanOrEqual(1);
    await foto(page, `home-amigos-${tela.width}x${tela.height}`);
  });
}

test("entrada e lobby do mini-torneio online: a regra grande; com 1 humano, 'Iniciar' bloqueado", async ({ page }) => {
  await preparar(page, { solo: false, online: false });
  await page.goto("/");
  await page.getByRole("button", { name: "Jogar com amigos" }).click();
  await page.locator(".hm-online input").first().fill("Ana");
  await page.getByRole("button", { name: /🏆 Mini-torneio online/ }).click();
  await page.locator('.hm-avdialogo .hm-av[aria-label="Coruja"]').click();
  await expect(page.getByRole("heading", { name: "Mini-torneio online" })).toBeVisible({ timeout: 20_000 });
  const entrada = await medirRegra(page, ".regra-humanos", ".tn-formato, .tno-entrar, .tn-sub, .tn-h1");
  expect(entrada).toMatchObject({ texto: "Mínimo de 2 jogadores humanos", dentro: true, colisoes: [], lateral: false });
  expect(entrada!.px).toBeGreaterThanOrEqual(15);
  await foto(page, "online-entrada-800x360");
  // cria o de 32 e fica sozinho no lobby: a regra à vista e o início bloqueado
  await page.getByRole("button", { name: /Criar Copa Completa online/ }).click();
  await expect(page.getByRole("button", { name: /Confirmar participação/ })).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: /Confirmar participação/ }).click();
  await expect(page.getByRole("button", { name: /Iniciar torneio/ })).toBeDisabled();
  const lobby = await medirRegra(page, ".regra-humanos", ".tn-acoes > *");
  expect(lobby).toMatchObject({ texto: "Mínimo de 2 jogadores humanos", dentro: true, colisoes: [] });
  expect(lobby!.px).toBeGreaterThanOrEqual(15);
  await foto(page, "online-lobby-32-800x360");
});

// A sala da partida online (C1) é medida em tests/regraDosHumanos.spec.ts, no servidor da suíte principal.

test("ENCERRAR o mini-torneio individual não toca no torneio online: a volta continua embaixo de 'Jogar com amigos'", async ({ page }) => {
  await preparar(page, { solo: true, online: true });
  await page.goto("/");
  const online = await page.evaluate(() => localStorage.getItem("king:torneio-online"));
  await page.getByRole("button", { name: /Continuar mini-torneio/ }).click();
  await page.getByRole("button", { name: "← Início" }).click();
  await page.getByRole("button", { name: "Encerrar mini-torneio" }).click();
  await page.getByRole("button", { name: "Encerrar de vez" }).click();
  await expect(page.getByRole("button", { name: "Jogar mini-torneio" })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: /Continuar mini-torneio/ })).toHaveCount(0);
  expect(await page.evaluate(() => [localStorage.getItem("king:torneio"), localStorage.getItem("king:torneio-online")])).toEqual([null, online]);
  await expect(page.locator(".home .row").getByRole("button", { name: /Voltar ao torneio 123456/ })).toBeVisible();
  await page.getByRole("button", { name: "Jogar com amigos" }).click();
  await expect(page.locator(".hm-online").getByRole("button", { name: /🏆 Mini-torneio online/ })).toBeVisible();
});

test("as duas sessões convivem: 'Continuar mini-torneio' é do individual, 'Voltar ao torneio' do online", async ({ page }) => {
  await preparar(page, { solo: true, online: true });
  await page.goto("/");
  // B: o continuar do individual, fora do painel dos amigos
  const continuarSolo = page.getByRole("button", { name: /Continuar mini-torneio/ });
  await expect(continuarSolo).toBeVisible();
  await expect(page.locator(".hm-online")).toHaveCount(0);
  // C2: o "voltar" do online fica na HOME, embaixo de "Jogar com amigos" (01/12/2026), e na entrada do torneio
  // online, nunca no painel — e não mexe no save individual nem na referência da sala
  await expect(page.locator(".home .row").getByRole("button", { name: /Voltar ao torneio 123456/ })).toBeVisible();
  await page.getByRole("button", { name: "Jogar com amigos" }).click();
  await expect(page.locator(".hm-online").getByRole("button", { name: /Voltar/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Voltar à sala" })).toHaveCount(0);
  await page.locator(".hm-online input").first().fill("Ana");
  await page.getByRole("button", { name: /🏆 Mini-torneio online/ }).click();
  await page.locator('.hm-avdialogo .hm-av[aria-label="Coruja"]').click();
  await expect(page.getByRole("button", { name: /Voltar ao torneio 123456/ })).toBeVisible({ timeout: 20_000 });
  expect(JSON.parse((await page.evaluate(() => localStorage.getItem("king:torneio")))!)).toMatchObject({ v: 3, semente: 5 });
  // entrar num código inexistente NÃO apaga o save do individual
  await page.getByRole("button", { name: /Voltar ao torneio 123456/ }).click();
  await expect(page.getByRole("button", { name: /Voltar ao torneio 123456/ })).toHaveCount(0, { timeout: 20_000 });
  expect(await page.evaluate(() => localStorage.getItem("king:torneio"))).not.toBeNull();
  // de volta à Home: o individual continua lá e abre a própria tela (sem nada do online)
  await page.getByRole("button", { name: /Início|Sair/ }).first().click();
  await expect(continuarSolo).toBeVisible({ timeout: 20_000 });
  await continuarSolo.click();
  await expect(page.locator(".tn-apresentacao, .tn-chave, .tn-confronto").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/online/i)).toHaveCount(0);
});
