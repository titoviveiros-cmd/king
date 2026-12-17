/**
 * A REGRA DOS 2 HUMANOS LEGÍVEL (27/11/2026: "as informações do mínimo de humanos estão pequenas").
 *
 * Medida no navegador, com o servidor de jogo real da suíte: no painel "Jogar com amigos" da Home e
 * na sala da partida online enquanto falta o 2º jogador. A regra em ≥ 15 px, dourada e em negrito,
 * inteira na tela, sem encostar em nada, nas telas deitadas do celular, em pé e no desktop.
 */
import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { criarSala } from "./helpers/multiplayer.js";

const TELAS = [
  { width: 667, height: 375 }, { width: 852, height: 300 }, { width: 852, height: 393 }, { width: 1600, height: 900 }, { width: 375, height: 812 },
];
test.beforeEach(({}, info) => { test.skip(info.project.name !== "852x393", "a spec fixa as próprias telas"); });

async function foto(page: Page, nome: string) {
  const dir = process.env.KING_TELAS_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${nome}.png`) });
}

const medir = (page: Page, caixa: string, vizinhos: string) => page.evaluate(({ caixa, vizinhos }) => {
  const el = document.querySelector(caixa)!;
  const b = el.querySelector("b")!;
  const cs = getComputedStyle(b);
  const r = el.getBoundingClientRect();
  const toca = (x: DOMRect, y: DOMRect) => x.left < y.right - 0.5 && y.left < x.right - 0.5 && x.top < y.bottom - 0.5 && y.top < x.bottom - 0.5;
  return {
    px: parseFloat(cs.fontSize), peso: Number(cs.fontWeight), cor: cs.color,
    dentro: r.left >= -0.5 && r.right <= innerWidth + 0.5 && r.top >= -0.5 && r.bottom <= innerHeight + 0.5,
    colisoes: [...document.querySelectorAll(vizinhos)].filter((v) => v !== el && !el.contains(v) && !v.contains(el) && toca(r, v.getBoundingClientRect())).map((v) => v.className || v.tagName),
    lateral: document.documentElement.scrollWidth > innerWidth,
  };
}, { caixa, vizinhos });

for (const tela of TELAS) {
  test(`${tela.width}×${tela.height}: Home (amigos) e sala — a regra grande, dourada, inteira e sem encostar`, async ({ page }) => {
    await page.setViewportSize(tela);
    await criarSala(page, "Ana", "Coruja");
    await expect(page.locator(".sl-regra")).toBeVisible();
    const sala = await medir(page, ".sl-regra", ".sala .sl-lugar, .sala .btn, .sala header, .sl-cod");
    expect(sala).toMatchObject({ dentro: true, colisoes: [], lateral: false, cor: "rgb(244, 197, 66)" });
    expect(sala.px, "a regra da sala em ≥ 15 px").toBeGreaterThanOrEqual(15);
    expect(sala.peso).toBeGreaterThanOrEqual(700);
    await foto(page, `sala-regra-${tela.width}x${tela.height}`);
  });
}

test("Home, painel dos amigos aberto: o selo da regra no topo, grande", async ({ page }) => {
  await page.addInitScript(() => {
    try {
      localStorage.setItem("king.audio", JSON.stringify({ music: false, sfx: false, haptics: false, musicVol: 0, sfxVol: 0 }));
      localStorage.setItem("king:tutorial", JSON.stringify({ iniciado: true, concluido: true, passo: 0 }));
    } catch { /* */ }
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Jogar com amigos" }).click();
  const selo = page.locator(".hm-online .regra-humanos");
  await expect(selo).toBeVisible();
  await expect(selo.locator("b")).toHaveText("Mínimo de 2 jogadores humanos");
  const m = await medir(page, ".hm-online .regra-humanos", ".hm-online > *, .home .row > *");
  expect(m).toMatchObject({ colisoes: [], lateral: false, cor: "rgb(244, 197, 66)" });
  expect(m.px).toBeGreaterThanOrEqual(15);
  await foto(page, "home-amigos-852x393");
});
