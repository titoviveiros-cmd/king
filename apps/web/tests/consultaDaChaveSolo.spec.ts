/**
 * 🏆 CHAVE NA PARTIDA DO MINI-TORNEIO CONTRA BOTS (o solo), no APP BUILDADO.
 *
 * A mesma consulta do mini-torneio online (tests-torneio/consultaDaChave.spec.ts, commit d950fa6),
 * agora na mesa do torneio individual:
 *   • o 🏆 aparece pendurado sob a Última vaza e não encosta em nada da Mesa, em seis telas;
 *   • abre a chave inteira por cima da partida, com a mesa atual em destaque, os resultados das
 *     mesas de bots já jogadas e nenhuma carta;
 *   • fecha por "Voltar ao jogo", Escape e pelo VOLTAR do aparelho (só a consulta, não a partida);
 *   • a partida fica INTACTA (mesma Mesa montada, mesma mão, mesmo placar, mesma vez) e o teclado não
 *     joga carta por baixo;
 *   • a chave acompanha o torneio (na semifinal, as iniciais com os 4 resultados);
 *   • o prazo de ausência de 3 min vale igual com a consulta aberta, e a retomada legítima também;
 *   • a partida tradicional não tem 🏆.
 *
 * Sementes e `?mao=10` são os do QA que já existia (ver minitorneio.spec.ts). Nada de rede.
 */
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { jogarComPiloto, tocar } from "./helpers/torneio.js";
import { MAO_DO_E2E, ROTULO_DO_AVATAR_DO_E2E, SEMENTES_DO_E2E } from "./fixtures/torneioDeterministico.js";

const PROJETO = "852x393";
const MIN = 60_000;
/** As telas da geometria: as cinco do online + o desktop. */
const TELAS = [
  { width: 667, height: 375 },
  { width: 800, height: 360 },
  { width: 852, height: 393 },
  { width: 852, height: 300 },
  { width: 740, height: 320 },
  { width: 1600, height: 900 },
];
const AVISO = "A partida continua por baixo: os adversários jogam até chegar a sua vez.";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try {
      window.localStorage.setItem("king.audio", JSON.stringify({ music: false, sfx: false, haptics: false, musicVol: 0, sfxVol: 0 }));
      window.localStorage.setItem("king:tutorial", JSON.stringify({ iniciado: true, concluido: true, passo: 0 }));
    } catch { /* */ }
  });
});

const botao = (p: Page) => p.getByRole("button", { name: "Consultar chave do torneio" });
const painel = (p: Page) => p.getByRole("dialog", { name: /Chave d/ });

/** Captura para a evidência da rodada, só quando `KING_TELAS_DIR` aponta uma pasta. */
async function foto(page: Page, nome: string): Promise<void> {
  const dir = process.env.KING_TELAS_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${nome}.png`) });
}

async function ateAPartida(page: Page, semente: number, formato: RegExp): Promise<void> {
  await page.goto(`/?seed=${semente}&mao=${MAO_DO_E2E}`);
  await tocar(page, "Jogar mini-torneio");
  await page.locator(`.hm-avdialogo .hm-av[aria-label="${ROTULO_DO_AVATAR_DO_E2E}"]`).click();
  await tocar(page, formato);
  await tocar(page, "Sortear as mesas");
  await tocar(page, "Jogar as outras mesas");
  await expect(page.locator(".tn-confronto")).toBeVisible({ timeout: 90_000 });
  await tocar(page, "▶ Jogar");
  await expect(page.locator(".mesa .hud")).toBeVisible({ timeout: 20_000 });
}

/** Espera a vez do humano (carta jogável ou escolha de trunfo): ali a partida PARA até ele agir. */
async function naMinhaVez(page: Page): Promise<void> {
  await page.locator(".um").click({ timeout: 3000 }).catch(() => {}); // o anúncio da última mão
  await expect(page.locator('.hand .card[role="button"], .trumpbtn').first()).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(400);
}

/** O retrato da partida: mão, HUD, vaza, placares, trunfo e a MESMA Mesa montada (marca no DOM). */
const retrato = (page: Page) => page.evaluate(() => [
  [...document.querySelectorAll(".mesa .hand .card")].map((c) => c.getAttribute("aria-label") ?? c.textContent).join(","),
  document.querySelector(".mesa .hud")?.textContent ?? "",
  document.querySelectorAll(".mesa .trick .card").length,
  [...document.querySelectorAll(".mesa .pt")].map((e) => e.textContent).join("|"),
  document.querySelectorAll(".trumpbtn").length,
  [...document.querySelectorAll(".mesa .hand .card.sel")].map((c) => c.getAttribute("aria-label")).join(","),
  (document.querySelector(".mesa") as HTMLElement | null)?.dataset.marca ?? "sem-marca",
].join("#"));

/** O save sem o carimbo do pulso de presença (que anda sozinho a cada 10 s com a página visível). */
const saveSemPulso = (page: Page) => page.evaluate(() => {
  const s = localStorage.getItem("king:torneio");
  if (!s) return null;
  const o = JSON.parse(s) as Record<string, unknown>;
  delete o.ativoEm;
  return JSON.stringify(o);
});

async function semColisao(page: Page, rotulo: string) {
  const r = await page.evaluate(() => {
    const caixa = (e: Element) => e.getBoundingClientRect();
    const toca = (x: DOMRect, y: DOMRect) => x.width > 0 && y.width > 0 && x.left < y.right - 0.5 && y.left < x.right - 0.5 && x.top < y.bottom - 0.5 && y.top < x.bottom - 0.5;
    const chave = document.querySelector<HTMLElement>(".topchave")!;
    const c = caixa(chave);
    const alvos = [".hud", ".trumpslot", ".opp", ".youtag", ".hand .card", ".trick .card", ".topbtn button:not(.topchave)"];
    const colisoes: string[] = [];
    for (const sel of alvos) for (const e of document.querySelectorAll(sel)) if (toca(c, caixa(e))) colisoes.push(sel);
    const fileira = () => { const b = caixa(document.querySelector(".topbtn")!); return [b.left, b.top, b.right, b.bottom].map(Math.round).join(","); };
    const com = fileira();
    chave.style.display = "none";
    const sem = fileira();
    chave.style.display = "";
    const vaza = caixa(document.querySelector(".topvaza")!);
    const cima = caixa(document.querySelector(".opp.top")!);
    const cruzaNaAltura = c.top < cima.bottom && cima.top < c.bottom;
    return {
      dentro: c.left >= 0 && c.top >= 0 && c.right <= innerWidth && c.bottom <= innerHeight,
      sobAUltimaVaza: c.top >= vaza.bottom,
      lateral: document.documentElement.scrollWidth > innerWidth,
      fileiraIntacta: com === sem,
      piorNomeDeCima: !cruzaNaAltura || c.left >= innerWidth * 0.66 + 4,
      colisoes,
    };
  });
  expect(r, rotulo).toEqual({ dentro: true, sobAUltimaVaza: true, lateral: false, fileiraIntacta: true, piorNomeDeCima: true, colisoes: [] });
}

async function painelNaTela(page: Page, rotulo: string) {
  const r = await page.evaluate(() => {
    const dentro = (e: Element | null) => {
      if (!e) return false;
      const b = e.getBoundingClientRect();
      return b.left >= -0.5 && b.top >= -0.5 && b.right <= innerWidth + 0.5 && b.bottom <= innerHeight + 0.5;
    };
    const voltar = [...document.querySelectorAll(".tn-consulta button")].find((x) => x.textContent === "Voltar ao jogo") ?? null;
    return {
      painel: dentro(document.querySelector(".tn-consulta")),
      voltar: dentro(voltar),
      aviso: dentro(document.querySelector(".tn-consulta-aviso")),
      lateral: document.documentElement.scrollWidth > innerWidth,
    };
  });
  expect(r, rotulo).toEqual({ painel: true, voltar: true, aviso: true, lateral: false });
}

test("mini-torneio (16): consultar a chave no meio da partida, voltar à mesma mesa, intacta", async ({ page }, info) => {
  test.skip(info.project.name !== PROJETO, "monta um torneio: um projeto basta (as telas são fixadas no teste)");
  test.setTimeout(300_000);
  const erros: string[] = [];
  page.on("pageerror", (e) => erros.push(e.message));
  await ateAPartida(page, 7, /Mini-torneio: 16 participantes/);
  await naMinhaVez(page);
  await page.evaluate(() => { (document.querySelector(".mesa") as HTMLElement).dataset.marca = "a-mesma"; });
  const antes = await retrato(page);
  const saveAntes = await saveSemPulso(page);
  expect(JSON.parse(saveAntes!)).toMatchObject({ v: 2, formato: "mini16" });
  expect(JSON.parse(saveAntes!).emPartida).toMatch(/^f0m[0-3]$/);

  // ── abre: a chave inteira, o aviso, a minha mesa em destaque, resultados das mesas de bots, nada de cartas ──
  await expect(botao(page)).toBeVisible();
  await foto(page, "solo-mesa-852x393");
  await botao(page).click();
  await expect(painel(page)).toBeVisible();
  await expect(painel(page).locator(".tn-consulta-aviso")).toHaveText(AVISO);
  await expect(painel(page).locator(".tn-col-titulo")).toHaveText(["Mesas iniciais", "Semifinal", "Final"]);
  await expect(painel(page).locator(".tn-mesa:not(.tn-mesa-vaga)")).toHaveCount(4);
  await expect(painel(page).locator(".tn-mesa-vaga")).toHaveCount(3);
  await expect(painel(page).locator(".tn-col").first().locator(".tn-linha")).toHaveCount(16);
  const agora = painel(page).locator(".tn-mesa-agora");
  await expect(agora).toHaveCount(1);
  await expect(agora).toHaveAttribute("aria-current", "true");
  await expect(agora.locator(".tn-pts")).toHaveCount(0);
  await expect(painel(page).locator(".tn-pts")).toHaveCount(12); // as 3 mesas de bots, 4 pontuações cada
  await expect(painel(page).locator(".tn-selo")).toHaveCount(6);
  await expect(painel(page).locator(".card, .hand, .trick")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Voltar ao jogo" })).toBeFocused();
  await foto(page, "solo-consulta-852x393");

  // ── o teclado é da consulta: setas, Enter, Espaço e 1–5 não jogam carta nem escolhem trunfo ──
  for (const k of ["ArrowRight", "ArrowLeft", "1", "2"]) await page.keyboard.press(k);
  await page.waitForTimeout(1500);
  await expect(painel(page)).toBeVisible();
  expect(await retrato(page), "a partida mudou com a consulta aberta").toBe(antes);

  // ── Escape fecha; o foco volta ao 🏆; a partida é a mesma ──
  await page.keyboard.press("Escape");
  await expect(painel(page)).toHaveCount(0);
  await expect(botao(page)).toBeFocused();
  expect(await retrato(page)).toBe(antes);

  // ── "Voltar ao jogo" fecha ──
  await botao(page).click();
  await page.getByRole("button", { name: "Voltar ao jogo" }).click();
  await expect(painel(page)).toHaveCount(0);
  expect(await retrato(page)).toBe(antes);

  // ── o VOLTAR do aparelho fecha SÓ a consulta; a entrada da Mesa no histórico é reposta ──
  await botao(page).click();
  await expect(painel(page)).toBeVisible();
  await page.evaluate(() => history.back());
  await expect(painel(page)).toHaveCount(0);
  await expect(page.locator(".mesa")).toBeVisible();
  expect(await retrato(page), "o VOLTAR com a consulta aberta saiu da mesa").toBe(antes);
  expect(await page.evaluate(() => (history.state as { king?: string } | null)?.king)).toBe("mesa");

  // ── geometria: o 🏆 em seis telas, sem encostar em nada; o painel inteiro na tela, saída à vista ──
  for (const tela of TELAS) {
    await page.setViewportSize(tela);
    await page.waitForTimeout(250);
    await semColisao(page, `${tela.width}×${tela.height}: 🏆 no topo`);
    await foto(page, `solo-mesa-${tela.width}x${tela.height}`);
    await botao(page).click();
    await expect(painel(page)).toBeVisible();
    await painelNaTela(page, `${tela.width}×${tela.height}: consulta`);
    await foto(page, `solo-consulta-${tela.width}x${tela.height}`);
    await page.keyboard.press("Escape");
    await expect(painel(page)).toHaveCount(0);
  }

  // ── retrato (celular em pé): o aviso de girar fica POR CIMA da consulta; deitado, tudo volta ──
  await page.setViewportSize({ width: 852, height: 393 });
  await botao(page).click();
  await page.setViewportSize({ width: 393, height: 852 });
  // O aviso é `@media (orientation:portrait) and (pointer:coarse)`: o Chromium de desktop não tem
  // ponteiro grosso, então a regra é ligada aqui exatamente como o celular a ligaria (display:flex).
  const gire = await page.addStyleTag({ content: ".rotate{display:flex !important}" });
  await expect(page.getByRole("alertdialog", { name: "Gire o aparelho" })).toBeVisible();
  expect(await page.evaluate(() => !!document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest(".rotate")),
    "a consulta ficou por cima do aviso de girar").toBe(true);
  await foto(page, "solo-consulta-retrato-393x852");
  await gire.evaluate((s) => s.remove());
  await page.setViewportSize({ width: 852, height: 393 });
  await expect(painel(page)).toBeVisible();
  await page.keyboard.press("Escape");
  expect(await retrato(page), "girar o aparelho com a consulta aberta mexeu na partida").toBe(antes);

  // ── nada foi gravado pela consulta: o save é o mesmo (fora o carimbo do pulso) ──
  expect(await saveSemPulso(page)).toBe(saveAntes);

  // ── a partida segue até o fim pela própria Mesa: a mesma mesa termina e vai à classificação ──
  await jogarComPiloto(page);
  await expect(painel(page)).toHaveCount(0);
  await expect(page.locator(".tn-tabela li")).toHaveCount(4);
  expect(erros).toEqual([]);
});

test("a chave acompanha o torneio: na semifinal, as iniciais com os 4 resultados e a mesa atual é a nova", async ({ page }, info) => {
  test.skip(info.project.name !== PROJETO, "monta um torneio: um projeto basta");
  test.setTimeout(360_000);
  await ateAPartida(page, SEMENTES_DO_E2E.mini16.vitoria, /Mini-torneio: 16 participantes/);
  await jogarComPiloto(page);
  await expect(page.locator(".tn-tabela li.tn-eu.tn-passou")).toHaveCount(1);
  await tocar(page, "Continuar");
  await expect(page.locator(".tn-avanco")).toBeVisible({ timeout: 20_000 });
  await tocar(page, "Continuar");
  await expect(page.locator(".tn-confronto")).toBeVisible({ timeout: 90_000 });
  await expect(page.locator(".tn-fase-rotulo")).toContainText("Semifinal");
  await tocar(page, "▶ Jogar");
  await naMinhaVez(page);
  await botao(page).click();
  const cols = painel(page).locator(".tn-col");
  await expect(cols.nth(0).locator(".tn-pts")).toHaveCount(16);
  await expect(cols.nth(0).locator(".tn-mesa-agora")).toHaveCount(0);
  await expect(cols.nth(1).locator(".tn-mesa:not(.tn-mesa-vaga)")).toHaveCount(2);
  await expect(cols.nth(1).locator(".tn-mesa-agora")).toHaveCount(1);
  await expect(cols.nth(1).locator(".tn-mesa-agora .tn-pts")).toHaveCount(0);
  await expect(cols.nth(1).locator(".tn-mesa:not(.tn-mesa-agora) .tn-pts")).toHaveCount(4); // a outra semi, de bots
  await expect(cols.nth(2).locator(".tn-mesa-vaga")).toHaveCount(1);
  await expect(painel(page).locator(".tn-linha.tn-eu")).toHaveCount(2); // o meu nome nas duas fases
  await foto(page, "solo-consulta-semifinal-852x393");
  await page.getByRole("button", { name: "Voltar ao jogo" }).click();
  await expect(painel(page)).toHaveCount(0);
});

test("Copa Completa (32): a consulta mostra as quatro fases e as quinze mesas, rolando por dentro", async ({ page }, info) => {
  test.skip(info.project.name !== PROJETO, "monta um torneio: um projeto basta");
  test.setTimeout(300_000);
  await ateAPartida(page, SEMENTES_DO_E2E.copa32.vitoria, /Copa Completa: 32 participantes/);
  await naMinhaVez(page);
  const antes = await retrato(page);
  await botao(page).click();
  await expect(painel(page)).toBeVisible();
  await expect(painel(page).locator(".tn-col-titulo")).toHaveText(["Mesas iniciais", "Quartas de final", "Semifinal", "Final"]);
  await expect(painel(page).locator(".tn-mesa")).toHaveCount(15);
  await expect(painel(page).locator(".tn-col").first().locator(".tn-linha")).toHaveCount(32);
  await expect(painel(page).locator(".tn-mesa-agora")).toHaveCount(1);
  await expect(painel(page).locator(".tn-pts")).toHaveCount(28); // 7 mesas de bots
  await expect(painel(page).locator(".card")).toHaveCount(0);
  const rolagem = await painel(page).locator(".tn-chave").evaluate((c) => ({
    interna: c.scrollHeight > c.clientHeight || c.scrollWidth > c.clientWidth,
    pagina: document.documentElement.scrollWidth > innerWidth,
  }));
  expect(rolagem).toEqual({ interna: true, pagina: false });
  await painelNaTela(page, "852×393: Copa Completa");
  await foto(page, "solo-consulta-copa32-852x393");
  await page.getByRole("button", { name: "Voltar ao jogo" }).click();
  await expect(painel(page)).toHaveCount(0);
  expect(await retrato(page)).toBe(antes);
});

test.describe("o prazo de ausência com a consulta aberta", () => {
  test.beforeEach(async ({ page }, info) => {
    test.skip(info.project.name !== PROJETO, "regra de prazo: um viewport basta");
    await page.clock.install({ time: new Date("2026-11-20T15:00:00-03:00").getTime() });
  });

  async function visibilidade(page: Page, estado: "hidden" | "visible"): Promise<void> {
    await page.evaluate((e) => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => e });
      Object.defineProperty(document, "hidden", { configurable: true, get: () => e === "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
    }, estado);
  }

  test("celular bloqueado MAIS de 3 min com a chave aberta: o torneio acaba igual, com aviso", async ({ page }) => {
    test.setTimeout(240_000);
    await ateAPartida(page, 7, /Mini-torneio: 16 participantes/);
    await naMinhaVez(page);
    await botao(page).click();
    await expect(painel(page)).toBeVisible();
    await visibilidade(page, "hidden");
    await page.clock.fastForward(4 * MIN);
    await visibilidade(page, "visible");
    await expect(page.getByRole("heading", { name: "Escolha o seu torneio" })).toBeVisible();
    await expect(page.getByText(/expirou/)).toBeVisible();
    await expect(painel(page)).toHaveCount(0);
    await expect(page.locator(".mesa")).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem("king:torneio"))).toBeNull();
  });

  test("bloqueado MENOS de 3 min com a chave aberta: volta à mesma partida, consulta e mão intactas", async ({ page }) => {
    test.setTimeout(240_000);
    await ateAPartida(page, 7, /Mini-torneio: 16 participantes/);
    await naMinhaVez(page);
    await page.evaluate(() => { (document.querySelector(".mesa") as HTMLElement).dataset.marca = "a-mesma"; });
    const antes = await retrato(page);
    const saveAntes = await saveSemPulso(page);
    await botao(page).click();
    await visibilidade(page, "hidden");
    await page.clock.fastForward(2 * MIN);
    await visibilidade(page, "visible");
    await expect(painel(page)).toBeVisible();
    await page.keyboard.press("Escape");
    expect(await retrato(page)).toBe(antes);
    expect(await saveSemPulso(page)).toBe(saveAntes);
  });

  test("abrir e fechar a chave não renova um prazo vencido: a ausência é medida igual", async ({ page }) => {
    test.setTimeout(240_000);
    await ateAPartida(page, 7, /Mini-torneio: 16 participantes/);
    await naMinhaVez(page);
    await visibilidade(page, "hidden");
    await page.clock.fastForward(4 * MIN);
    // a pessoa volta e, no MESMO instante, toca no 🏆 — o prazo já venceu e vence igual
    await visibilidade(page, "visible");
    await botao(page).click({ timeout: 2000 }).catch(() => {});
    await expect(page.getByRole("heading", { name: "Escolha o seu torneio" })).toBeVisible();
    await expect(painel(page)).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem("king:torneio"))).toBeNull();
  });

  test("retomada legítima: recarregar com a chave aberta (antes de 3 min) volta ao confronto, como sempre", async ({ page }) => {
    test.setTimeout(240_000);
    await ateAPartida(page, 7, /Mini-torneio: 16 participantes/);
    await naMinhaVez(page);
    await botao(page).click();
    await expect(painel(page)).toBeVisible();
    await page.reload();
    await tocar(page, /Continuar mini-torneio/);
    await expect(page.locator(".tn-confronto")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("status").filter({ hasText: "recomeça do início" })).toBeVisible();
    await expect(painel(page)).toHaveCount(0);
  });
});

test("partida tradicional (Jogar agora): sem 🏆", async ({ page }, info) => {
  test.skip(info.project.name !== "667x375", "um projeto basta");
  await page.goto("/");
  await page.getByRole("button", { name: /Jogar agora/ }).click();
  const bicho = page.locator(".hm-avdialogo .hm-av").first();
  if (await bicho.isVisible().catch(() => false)) await bicho.click();
  await expect(page.locator(".mesa")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator(".topbtn")).toBeVisible();
  await expect(page.locator(".topchave, .topconsulta")).toHaveCount(0);
  await expect(botao(page)).toHaveCount(0);
});
