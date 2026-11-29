/**
 * MINI-TORNEIO SOLO: SEM PRAZO, SAÍDA COM OS BOTS CONCLUINDO, FECHAMENTO ABRUPTO E CONSULTA — no app
 * buildado (decisão do dono, 27/11/2026, que substitui o prazo de 3 min de 26/11).
 *
 *   • com UM humano e bots não há prazo: o "Continuar mini-torneio" volta dias ou semanas depois, e os
 *     saves das versões anteriores (0.1.1 sem data; 0.1.2/0.1.3 com `ativoEm`) são recuperados;
 *   • bloquear a tela, trocar de app ou consultar a chave NÃO é sair: a MESMA partida segue, com o
 *     estado do motor idêntico (as quatro mãos, a vaza, as vazas fechadas, a vez, o placar);
 *   • SAIR durante a partida pergunta antes; confirmado, os bots CONCLUEM a partida pelo motor
 *     oficial, o resultado entra na chave uma vez, e a pessoa o vê ao voltar; a próxima mesa espera;
 *   • INTERRUPÇÃO INVOLUNTÁRIA (recarga, app ou navegador fechado de repente, dias depois): a MESMA
 *     partida volta no ponto exato, refeita pelo registro de jogadas (opção B do dono, 27/11/2026);
 *   • semifinal, final, 16 e 32, eliminação respeitada.
 *
 * O retrato completo do motor vem do gancho de teste `__kingRetratoDaPartida` (só nos builds de e2e).
 * As jogadas do humano são as do piloto de teste (o que o Bot Normal faria): por isso a conclusão
 * pelos bots dá exatamente o caminho das sementes do e2e (`fixtures/torneioDeterministico.ts`).
 */
import { expect, test, type Page } from "@playwright/test";
import { jogarComPiloto, tocar } from "./helpers/torneio.js";
import { MAO_DO_E2E, ROTULO_DO_AVATAR_DO_E2E, SEMENTES_DO_E2E } from "./fixtures/torneioDeterministico.js";

const PROJETO = "852x393";
const MIN = 60_000;
const DIA = 24 * 60 * MIN;
const T0 = new Date("2026-11-27T15:00:00-03:00").getTime();

test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== PROJETO, "regras do torneio: um viewport basta");
  await page.addInitScript(() => {
    try {
      window.localStorage.setItem("king.audio", JSON.stringify({ music: false, sfx: false, haptics: false, musicVol: 0, sfxVol: 0 }));
      window.localStorage.setItem("king:tutorial", JSON.stringify({ iniciado: true, concluido: true, passo: 0 }));
    } catch { /* */ }
  });
});

const continuar = (p: Page) => p.getByRole("button", { name: /Continuar mini-torneio/ });
const saida = (p: Page) => p.getByRole("alertdialog", { name: "Sair da partida?" });
const salvo = (p: Page) => p.evaluate(() => JSON.parse(localStorage.getItem("king:torneio") ?? "null"));
/**
 * O retrato da partida: o `MatchState` INTEIRO do motor (gancho de teste) — ou, num build sem o gancho
 * (a 0.1.3, na prova contra a regra antiga), o que a tela mostra: mão, vaza, HUD e placares.
 */
const retrato = (p: Page) => p.evaluate(() => {
  const g = (window as unknown as { __kingRetratoDaPartida?: () => string | null }).__kingRetratoDaPartida;
  if (g) return g() ?? "sem-partida";
  return "dom:" + [
    [...document.querySelectorAll(".mesa .hand .card")].map((c) => c.getAttribute("aria-label") ?? c.textContent).join(","),
    [...document.querySelectorAll(".mesa .trick .card")].map((c) => c.getAttribute("aria-label") ?? c.textContent).join(","),
    document.querySelector(".mesa .hud")?.textContent ?? "",
    [...document.querySelectorAll(".mesa .pt")].map((e) => e.textContent).join("|"),
  ].join("#");
});
const doMotor = (r: string) => r.startsWith("{");

/** O que estava no aparelho ANTES de abrir o app (só na primeira carga). */
async function semear(page: Page, valor: unknown): Promise<void> {
  await page.addInitScript((v) => {
    try { if (!sessionStorage.getItem("semeado")) { localStorage.setItem("king:torneio", v); sessionStorage.setItem("semeado", "1"); } } catch { /* */ }
  }, JSON.stringify(valor));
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

type Sugestao = { tipo: "trunfo" | "carta"; rotulo: string } | null;
const sugestao = (p: Page) => p.evaluate(() => (window as unknown as { __kingPilotoDoTorneio?: () => Sugestao }).__kingPilotoDoTorneio?.() ?? null);

/** Espera a vez do humano (ali a partida PARA até ele agir): um ponto estável para o retrato. */
async function naMinhaVez(page: Page): Promise<void> {
  await expect.poll(async () => {
    await page.locator(".um").click({ timeout: 300 }).catch(() => {});
    return (await sugestao(page)) !== null;
  }, { timeout: 30_000, message: "a vez do humano não chegou" }).toBe(true);
  await page.waitForTimeout(300);
}

/** Joga `n` vezes pelo humano (o que o Bot Normal faria), tocando na carta/trunfo como uma pessoa. */
async function jogarMinhasVezes(page: Page, n: number): Promise<void> {
  for (let i = 0; i < n; i++) {
    await naMinhaVez(page);
    const s = (await sugestao(page))!;
    const antes = await retrato(page);
    if (s.tipo === "trunfo") await page.locator(".trumpbtn", { hasText: s.rotulo }).first().click();
    else {
      await page.locator(`.hand .card[role="button"][aria-label="${s.rotulo}"]`).dispatchEvent("click");
      const sel = page.locator(`.hand .card.sel[role="button"][aria-label="${s.rotulo}"]`);
      if (await sel.count()) await sel.dispatchEvent("click");
    }
    await expect.poll(() => retrato(page), { message: "a jogada não entrou" }).not.toBe(antes);
  }
}

async function visibilidade(page: Page, estado: "hidden" | "visible"): Promise<void> {
  await page.evaluate((e) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => e });
    Object.defineProperty(document, "hidden", { configurable: true, get: () => e === "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  }, estado);
}

/** "Sair" na Mesa → confirma → Home. Devolve a mesa que estava em jogo. */
async function sairDaPartidaDeVez(page: Page): Promise<string> {
  const mesa = (await salvo(page)).emPartida as string;
  await page.locator(".topbtn").getByRole("button", { name: "Sair" }).click();
  await expect(saida(page)).toBeVisible();
  await saida(page).getByRole("button", { name: "Sair" }).click();
  await expect(continuar(page)).toBeVisible({ timeout: 20_000 });
  return mesa;
}

// ───────────────────────────── sem prazo ─────────────────────────────

test.describe("sem prazo de ausência (com um humano)", () => {
  test("save da 0.1.2/0.1.3 com `ativoEm` de 4 DIAS atrás: o Continuar aparece e o torneio volta", async ({ page }) => {
    await page.clock.install({ time: T0 });
    await semear(page, { v: 2, formato: "mini16", semente: 1, avatar: "leao", qa: false, maoInicial: 1, resultados: {}, emPartida: null, ativoEm: T0 - 4 * DIA });
    await page.goto("/");
    await expect(continuar(page)).toBeVisible();
    await continuar(page).click();
    await expect(page.getByRole("heading", { name: "Escolha o seu torneio" })).toHaveCount(0);
    await expect(page.locator(".tn-elenco li, .tn-chave, .tn-confronto, .tn-apresentacao").first()).toBeVisible();
    expect(await salvo(page)).toMatchObject({ v: 3, formato: "mini16", semente: 1 });
  });

  test("save da 0.1.1 (sem data): recuperado", async ({ page }) => {
    await semear(page, { v: 1, formato: "copa32", semente: 3, avatar: "sapo", qa: false, maoInicial: 1, resultados: {}, emPartida: null });
    await page.goto("/");
    await expect(continuar(page)).toBeVisible();
  });

  test("Home parada 10 min: o botão NÃO some sozinho", async ({ page }) => {
    await page.clock.install({ time: T0 });
    await semear(page, { v: 3, formato: "mini16", semente: 1, avatar: "leao", qa: false, maoInicial: 1, resultados: {}, emPartida: null, partida: null, aVer: null, porBots: false });
    await page.goto("/");
    await expect(continuar(page)).toBeVisible();
    await page.clock.fastForward(10 * MIN);
    await expect(continuar(page)).toBeVisible();
  });

  test("celular bloqueado 4 min e depois 3 DIAS com a partida aberta: volta à MESMA partida, motor idêntico", async ({ page }) => {
    test.setTimeout(240_000);
    await page.clock.install({ time: T0 });
    await ateAPartida(page, 7, /Mini-torneio: 16 participantes/);
    await jogarMinhasVezes(page, 2);
    await naMinhaVez(page);
    const antes = await retrato(page);
    for (const ausencia of [4 * MIN, 3 * DIA]) {
      await visibilidade(page, "hidden");
      await page.clock.fastForward(ausencia);
      await visibilidade(page, "visible");
      await expect(page.locator(".mesa .hud")).toBeVisible();
      expect(await retrato(page), `depois de ${ausencia / MIN} min fora`).toBe(antes);
    }
    expect(await salvo(page)).toMatchObject({ emPartida: expect.stringMatching(/^f0m/), partida: { acoes: expect.any(Array) } });
    expect(doMotor(antes), "o retrato comparado é o estado inteiro do motor").toBe(true);
  });
});

// ───────────────────────────── consulta e VOLTAR ─────────────────────────────

test("consultar a chave depois de várias jogadas: a partida fica idêntica e segue (não é saída)", async ({ page }) => {
  test.setTimeout(240_000);
  await ateAPartida(page, 7, /Mini-torneio: 16 participantes/);
  await jogarMinhasVezes(page, 3);
  await naMinhaVez(page);
  const antes = await retrato(page);
  const saveAntes = JSON.stringify(await salvo(page));
  await page.getByRole("button", { name: "Consultar chave do torneio" }).click();
  await expect(page.getByRole("dialog", { name: /Chave d/ })).toBeVisible();
  await page.waitForTimeout(1500);
  await page.keyboard.press("Escape");
  expect(await retrato(page)).toBe(antes);
  expect(JSON.stringify(await salvo(page))).toBe(saveAntes); // a consulta não gravou nada
  await jogarMinhasVezes(page, 1); // e a partida segue normalmente
  expect(doMotor(antes), "o retrato comparado é o estado inteiro do motor").toBe(true);
});

test("VOLTAR do Android na Mesa: pergunta antes; VOLTAR de novo = continuar jogando; a partida fica idêntica", async ({ page }) => {
  test.setTimeout(240_000);
  await ateAPartida(page, 7, /Mini-torneio: 16 participantes/);
  await jogarMinhasVezes(page, 2);
  await naMinhaVez(page);
  const antes = await retrato(page);
  await page.evaluate(() => history.back());
  await expect(saida(page)).toBeVisible();
  await expect(saida(page).getByRole("button", { name: "Continuar jogando" })).toBeFocused();
  await page.evaluate(() => history.back());
  await expect(saida(page)).toHaveCount(0);
  expect(await retrato(page)).toBe(antes);
  // "Sair" + "Continuar jogando" também não muda nada
  await page.locator(".topbtn").getByRole("button", { name: "Sair" }).click();
  await saida(page).getByRole("button", { name: "Continuar jogando" }).click();
  await expect(saida(page)).toHaveCount(0);
  expect(await retrato(page)).toBe(antes);
  expect(await page.evaluate(() => (history.state as { king?: string } | null)?.king)).toBe("mesa");
  expect(doMotor(antes), "o retrato comparado é o estado inteiro do motor").toBe(true);
});

// ───────────────────────────── saída e fechamento ─────────────────────────────

test("SAIR no meio da mão: os bots concluem, o resultado entra UMA vez, a pessoa o vê ao voltar e a próxima mesa espera", async ({ page }) => {
  test.setTimeout(300_000);
  await ateAPartida(page, SEMENTES_DO_E2E.mini16.vitoria, /Mini-torneio: 16 participantes/);
  await jogarMinhasVezes(page, 3);
  const mesa = await sairDaPartidaDeVez(page);
  const depois = await salvo(page);
  expect(depois).toMatchObject({ v: 3, emPartida: null, partida: null, aVer: mesa, porBots: true });
  expect(Object.keys(depois.resultados)).toContain(mesa);

  // dias depois, a volta: primeiro o resultado, com o aviso
  await page.reload();
  await continuar(page).click();
  await expect(page.locator(".tn-tabela li")).toHaveCount(4);
  await expect(page.getByRole("status").filter({ hasText: "Você saiu durante a partida" })).toBeVisible();
  await expect(page.locator(".tn-tabela li.tn-eu.tn-passou")).toHaveCount(1); // jogadas do piloto + bots = o caminho da semente
  await tocar(page, "Continuar");
  await expect(page.locator(".tn-avanco")).toBeVisible({ timeout: 20_000 });
  await tocar(page, "Continuar");
  await expect(page.locator(".tn-confronto")).toBeVisible({ timeout: 90_000 });
  await expect(page.locator(".mesa")).toHaveCount(0); // a próxima mesa NÃO começa sozinha
  const resultados = Object.keys((await salvo(page)).resultados).length;
  // recarregar agora não mostra de novo o resultado nem duplica nada
  await page.reload();
  await continuar(page).click();
  await expect(page.locator(".tn-confronto")).toBeVisible({ timeout: 20_000 });
  expect(Object.keys((await salvo(page)).resultados).length).toBe(resultados);
  expect((await salvo(page)).aVer).toBeNull();
});

// ───────────────── interrupção involuntária: a MESMA partida, no ponto exato ─────────────────

/** Volta pela Home ("Continuar mini-torneio") e espera a Mesa da mesma partida, na vez do humano. */
async function voltarAMesa(p: Page): Promise<void> {
  await expect(continuar(p)).toBeVisible();
  await continuar(p).click();
  await expect(p.locator(".mesa .hud")).toBeVisible({ timeout: 20_000 });
  await expect(p.locator(".tn-tabela")).toHaveCount(0); // nada concluído, nenhum resultado
}

test("RECARGA da página no meio da mão: volta à MESMA partida — cartas, vaza, vez e placar idênticos", async ({ page }) => {
  test.setTimeout(240_000);
  await ateAPartida(page, SEMENTES_DO_E2E.mini16.vitoria, /Mini-torneio: 16 participantes/);
  await jogarMinhasVezes(page, 4);
  await naMinhaVez(page);
  const antes = await retrato(page);
  const mesa = (await salvo(page)).emPartida;
  await page.reload();
  await voltarAMesa(page);
  await naMinhaVez(page);
  expect(await retrato(page)).toBe(antes);
  expect(doMotor(antes), "o retrato comparado é o estado inteiro do motor").toBe(true);
  const depois = await salvo(page);
  expect(depois).toMatchObject({ emPartida: mesa, aVer: null });
  expect(Object.keys(depois.resultados)).not.toContain(mesa); // nenhum resultado registrado
  // e a partida segue até o fim pela Mesa: o resultado entra UMA vez
  await jogarComPiloto(page);
  await expect(page.locator(".tn-tabela li.tn-eu.tn-passou")).toHaveCount(1);
  expect(Object.keys((await salvo(page)).resultados).filter((k) => k === mesa)).toHaveLength(1);
});

test("APP/NAVEGADOR FECHADO de repente e reaberto 20 DIAS depois: volta à MESMA partida, motor idêntico", async ({ page, context }) => {
  test.setTimeout(240_000);
  await page.clock.install({ time: T0 });
  await ateAPartida(page, SEMENTES_DO_E2E.mini16.vitoria, /Mini-torneio: 16 participantes/);
  await jogarMinhasVezes(page, 3);
  await naMinhaVez(page);
  const antes = await retrato(page);
  expect((await salvo(page)).partida.acoes.length).toBeGreaterThan(6);
  await page.close({ runBeforeUnload: false });

  const nova = await context.newPage();
  await nova.clock.install({ time: T0 + 20 * DIA });
  await nova.goto("/");
  await voltarAMesa(nova);
  await naMinhaVez(nova);
  expect(await retrato(nova)).toBe(antes);
  expect(doMotor(antes), "o retrato comparado é o estado inteiro do motor").toBe(true);
  // os bots seguem normalmente depois da volta, e a partida continua jogável
  await jogarMinhasVezes(nova, 1);
});

test("SEMIFINAL e FINAL (16): sair nas duas; a final é concluída e o resultado oficial espera ser visto", async ({ page }) => {
  test.setTimeout(420_000);
  await ateAPartida(page, SEMENTES_DO_E2E.mini16.vitoria, /Mini-torneio: 16 participantes/);
  for (const [fase, rotulo] of [[0, "Mesas iniciais"], [1, "Semifinal"], [2, "Final"]] as const) {
    if (fase > 0) {
      await expect(page.locator(".tn-confronto")).toBeVisible({ timeout: 90_000 });
      await expect(page.locator(".tn-confronto")).toContainText(fase === 2 ? "GRANDE FINAL" : rotulo);
      await tocar(page, "▶ Jogar");
      await expect(page.locator(".mesa .hud")).toBeVisible({ timeout: 20_000 });
    }
    await jogarMinhasVezes(page, 2);
    await sairDaPartidaDeVez(page);
    await continuar(page).click();
    await expect(page.locator(".tn-tabela li")).toHaveCount(4);
    await expect(page.getByRole("status").filter({ hasText: "Você saiu durante a partida" })).toBeVisible();
    await tocar(page, "Continuar");
    if (fase < 2) {
      await expect(page.locator(".tn-avanco")).toBeVisible({ timeout: 20_000 });
      await tocar(page, "Continuar");
    }
  }
  // a final foi concluída pelos bots com as jogadas do piloto: o título é o da semente
  await expect(page.locator(".tn-celebracao, .tn-fim").first()).toBeVisible({ timeout: 30_000 });
  expect(await salvo(page)).toBeNull(); // visto: o encerrado sai e não volta
});

test("COPA (32): sair na fase inicial; o resultado volta e as quartas esperam", async ({ page }) => {
  test.setTimeout(300_000);
  await ateAPartida(page, SEMENTES_DO_E2E.copa32.vitoria, /Copa Completa: 32 participantes/);
  await jogarMinhasVezes(page, 2);
  await sairDaPartidaDeVez(page);
  await continuar(page).click();
  await expect(page.locator(".tn-tabela li")).toHaveCount(4);
  await tocar(page, "Continuar");
  await expect(page.locator(".tn-avanco")).toBeVisible({ timeout: 20_000 });
  await tocar(page, "Continuar");
  await expect(page.locator(".tn-confronto")).toBeVisible({ timeout: 90_000 });
  await expect(page.locator(".tn-fase-rotulo")).toContainText("Quartas");
  await expect(page.locator(".mesa")).toHaveCount(0);
});

// ───────── ELIMINADO NÃO CONTINUA (27/11/2026) ─────────
// O defeito: com o humano eliminado e a chave ainda aberta, o "Continuar mini-torneio" ficava na Home
// para sempre. Agora: o resultado aparece, o botão some, a referência sai e nada disso volta.

/** Na Home: sem "Continuar"; o resultado da participação, uma vez; recarregar não traz nada de volta. */
async function homeSemContinuar(page: Page): Promise<void> {
  await expect(page.getByRole("button", { name: "Jogar mini-torneio" })).toBeVisible({ timeout: 20_000 });
  await expect(continuar(page)).toHaveCount(0);
  await expect(page.locator(".tn-prazo")).toContainText("você foi eliminado em");
  expect(await salvo(page)).toBeNull();
  await page.reload();
  await expect(page.getByRole("button", { name: "Jogar mini-torneio" })).toBeVisible();
  await expect(continuar(page)).toHaveCount(0);
  await expect(page.locator(".tn-prazo")).toHaveCount(0);
}

test("ELIMINADO pela saída voluntária: o resultado aparece NA HORA, sem passar pela Home; depois, nada de 'Continuar'", async ({ page }) => {
  test.setTimeout(240_000);
  await ateAPartida(page, SEMENTES_DO_E2E.mini16.eliminacao, /Mini-torneio: 16 participantes/);
  await jogarMinhasVezes(page, 2);
  await page.locator(".topbtn").getByRole("button", { name: "Sair" }).click();
  await saida(page).getByRole("button", { name: "Sair" }).click();
  // a eliminação é respeitada e mostrada já, com o aviso da conclusão pelos bots
  await expect(page.locator(".tn-tabela li.tn-eu.tn-caiu")).toHaveCount(1, { timeout: 20_000 });
  await expect(page.getByRole("status").filter({ hasText: "Você saiu durante a partida" })).toBeVisible();
  await tocar(page, "Continuar");
  await expect(page.locator(".tn-eliminado")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: "▶ Jogar" })).toHaveCount(0); // nenhuma mesa a disputar
  await page.getByRole("button", { name: /Início|Sair|Home/ }).first().click();
  await homeSemContinuar(page);
  // um torneio NOVO depois da eliminação funciona normalmente
  await page.getByRole("button", { name: "Jogar mini-torneio" }).click();
  const bicho = page.locator(".hm-avdialogo .hm-av").first();
  if (await bicho.isVisible().catch(() => false)) await bicho.click();
  await expect(page.locator(".tn-formato")).toHaveCount(2);
});

test("ELIMINADO jogando até o fim (piloto): ao voltar à Home o botão some e não reaparece", async ({ page }) => {
  test.setTimeout(240_000);
  await ateAPartida(page, SEMENTES_DO_E2E.mini16.eliminacao, /Mini-torneio: 16 participantes/);
  await jogarComPiloto(page);
  await expect(page.locator(".tn-tabela li.tn-eu.tn-caiu")).toHaveCount(1);
  await tocar(page, "Continuar");
  await expect(page.locator(".tn-eliminado")).toBeVisible({ timeout: 20_000 });
  await page.reload(); // fechou o app ali: a referência não volta a oferecer nada
  await homeSemContinuar(page);
});

test("save ANTIGO (0.1.1) com o humano eliminado: não é oferecido; o resultado aparece uma vez", async ({ page }) => {
  test.setTimeout(240_000);
  // o torneio da semente 1 com a mesa do humano já perdida (fatos reais: gerados aqui pelo próprio jogo)
  await ateAPartida(page, SEMENTES_DO_E2E.mini16.eliminacao, /Mini-torneio: 16 participantes/);
  await jogarComPiloto(page);
  await expect(page.locator(".tn-tabela li.tn-eu.tn-caiu")).toHaveCount(1);
  const v3 = await salvo(page);
  const v1 = { v: 1, formato: v3.formato, semente: v3.semente, avatar: v3.avatar, qa: v3.qa, maoInicial: v3.maoInicial, resultados: v3.resultados, emPartida: null };
  await page.evaluate((v) => localStorage.setItem("king:torneio", JSON.stringify(v)), v1);
  await page.goto("/");
  await homeSemContinuar(page);
});

// ───────── PAUSAR E CONTINUAR DEPOIS (27/11/2026) ─────────
test("PAUSAR e continuar depois: a Home com 'Continuar', e a MESMA mesa volta — nada concluído", async ({ page }) => {
  test.setTimeout(240_000);
  await ateAPartida(page, 7, /Mini-torneio: 16 participantes/);
  await jogarMinhasVezes(page, 2);
  await naMinhaVez(page);
  const antes = await retrato(page);
  const mesa = (await salvo(page)).emPartida;
  await page.locator(".topbtn").getByRole("button", { name: "Sair" }).click();
  await saida(page).getByRole("button", { name: "Pausar e continuar depois" }).click();
  await expect(continuar(page)).toBeVisible({ timeout: 20_000 });
  expect(await salvo(page)).toMatchObject({ emPartida: mesa, aVer: null });
  expect(Object.keys((await salvo(page)).resultados)).not.toContain(mesa);
  await page.reload();
  await continuar(page).click();
  await expect(page.locator(".mesa .hud")).toBeVisible({ timeout: 20_000 });
  await naMinhaVez(page);
  expect(await retrato(page)).toBe(antes);
  expect(doMotor(antes)).toBe(true);
});

// ───────── A CONQUISTA FINAL (referência aprovada em 27/11/2026) ─────────
const TELAS_DA_CONQUISTA = [
  { width: 852, height: 393 }, { width: 667, height: 375 }, { width: 800, height: 360 },
  { width: 852, height: 300 }, { width: 1600, height: 900 }, { width: 375, height: 812 },
];
async function fotoConquista(page: Page, nome: string) {
  const dir = process.env.KING_TELAS_DIR;
  if (!dir) return;
  await page.screenshot({ path: `${dir}/${nome}.png` });
}
/** Joga cada fase saindo (os bots concluem pelo piloto = Bot Normal) até a tela final. */
async function ateAConquista(page: Page, semente: number, formato: RegExp, fases: number) {
  await ateAPartida(page, semente, formato);
  for (let f = 0; f < fases; f++) {
    if (f > 0) {
      await expect(page.locator(".tn-confronto")).toBeVisible({ timeout: 90_000 });
      await tocar(page, "▶ Jogar");
      await expect(page.locator(".mesa .hud")).toBeVisible({ timeout: 20_000 });
    }
    await jogarMinhasVezes(page, 1);
    await sairDaPartidaDeVez(page);
    await continuar(page).click();
    await expect(page.locator(".tn-tabela li")).toHaveCount(4, { timeout: 20_000 });
    await tocar(page, "Continuar");
    if (f < fases - 1) {
      await expect(page.locator(".tn-avanco")).toBeVisible({ timeout: 20_000 });
      await tocar(page, "Continuar");
    }
  }
  // a celebração curta (8 s) do campeão humano se dispensa com um toque; depois, a conquista
  const celebra = page.locator(".tn-celebra");
  if (await celebra.count()) { await page.keyboard.press("Escape"); await expect(celebra).toHaveCount(0, { timeout: 12_000 }); }
  await expect(page.locator(".tn-fim .tn-conquista")).toBeVisible({ timeout: 20_000 });
}
const medirConquista = (page: Page) => page.evaluate(() => {
  const dentro = (sel: string) => [...document.querySelectorAll(sel)].every((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.left >= -0.5 && b.right <= innerWidth + 0.5; });
  return {
    lateral: document.documentElement.scrollWidth > innerWidth,
    taca: !!document.querySelector(".tn-taca"),
    placa: document.querySelector(".tn-placa-campeao")?.getAttribute("aria-label"),
    degraus: [...document.querySelectorAll(".tn-podio4 > li")].map((l) => l.getAttribute("aria-label")),
    dentro: dentro(".tn-placa-campeao, .tn-podio4 > li, .tn-faixa-msg, .tn-conquista-acoes .btn, .tn-faixa-campeao"),
    nomesInteiros: [...document.querySelectorAll(".tn-degrau-nome")].every((n) => n.scrollWidth <= n.clientWidth + 1 || getComputedStyle(n).textOverflow === "ellipsis"),
  };
});

for (const [rotulo, semente, formato, fases] of [["16", SEMENTES_DO_E2E.mini16.vitoria, /Mini-torneio: 16 participantes/, 3], ["32", SEMENTES_DO_E2E.copa32.vitoria, /Copa Completa: 32 participantes/, 4]] as const) {
  test(`CONQUISTA (${rotulo}): a pessoa campeã — taça, placa, pódio de 4 oficial, 'Parabéns'; em 6 telas; recarregar não repete`, async ({ page }) => {
    test.setTimeout(480_000);
    await ateAConquista(page, semente, formato, fases);
    await expect(page.locator(".tn-fim.tn-fim-venci")).toBeVisible();
    await expect(page.locator(".tn-faixa-msg")).toContainText("Parabéns!");
    await expect(page.locator(".tn-degrau-1.tn-eu")).toHaveCount(1);
    for (const tela of TELAS_DA_CONQUISTA) {
      await page.setViewportSize(tela);
      await page.waitForTimeout(300);
      const m = await medirConquista(page);
      expect(m, `${tela.width}x${tela.height}`).toMatchObject({ lateral: false, taca: true, dentro: true, nomesInteiros: true });
      expect(m.degraus).toHaveLength(4);
      expect(m.degraus[0]).toMatch(/^1º lugar, campeão: .+ — você/);
      await fotoConquista(page, `conquista-${rotulo}-humano-${tela.width}x${tela.height}`);
    }
    await page.setViewportSize({ width: 852, height: 393 });
    await page.reload(); // o torneio acabou e foi visto: sem festa de novo, sem "Continuar"
    await expect(page.getByRole("button", { name: "Jogar mini-torneio" })).toBeVisible({ timeout: 20_000 });
    await expect(continuar(page)).toHaveCount(0);
    await expect(page.locator(".tn-confete")).toHaveCount(0);
  });
}

test("CONQUISTA com um BOT campeão (a pessoa eliminada): o campeão verdadeiro, o resultado dela, sem 'Parabéns'", async ({ page }) => {
  test.setTimeout(300_000);
  await ateAPartida(page, SEMENTES_DO_E2E.mini16.eliminacao, /Mini-torneio: 16 participantes/);
  await jogarMinhasVezes(page, 1);
  await page.locator(".topbtn").getByRole("button", { name: "Sair" }).click();
  await saida(page).getByRole("button", { name: "Sair" }).click();
  await expect(page.locator(".tn-tabela li.tn-eu.tn-caiu")).toHaveCount(1, { timeout: 20_000 });
  await tocar(page, "Continuar");
  await tocar(page, "Ver quem será o campeão");
  await expect(page.locator(".tn-fim .tn-conquista")).toBeVisible({ timeout: 90_000 });
  await expect(page.locator(".tn-fim-venci")).toHaveCount(0);
  await expect(page.locator(".tn-placa-campeao")).toHaveAttribute("aria-label", / \(bot\)$/);
  await expect(page.locator(".tn-faixa-msg")).toContainText("Você parou nas Mesas iniciais");
  await expect(page.getByText(/Parabéns|Você venceu/)).toHaveCount(0);
  await fotoConquista(page, "conquista-16-bot-852x393");
});

test("partida individual (Jogar agora): o Sair pergunta (29/11/2026), e pausar não cria nem toca em torneio", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Jogar agora/ }).click();
  const bicho = page.locator(".hm-avdialogo .hm-av").first();
  if (await bicho.isVisible().catch(() => false)) await bicho.click();
  await expect(page.locator(".mesa .hud")).toBeVisible({ timeout: 20_000 });
  await page.locator(".topbtn").getByRole("button", { name: "Sair" }).click();
  await saida(page).getByRole("button", { name: "Pausar e continuar depois" }).click();
  await expect(page.getByRole("button", { name: "Jogar mini-torneio" })).toBeVisible();
  await expect(continuar(page)).toHaveCount(0);
  expect(await salvo(page)).toBeNull();
});
