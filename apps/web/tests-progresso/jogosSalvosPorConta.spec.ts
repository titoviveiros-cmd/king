/**
 * JOGOS SALVOS E CONTAS (29/11/2026) — com a sessão como o SDK a guarda, e o Supabase fictício do build de
 * teste. Um jogo salvo SEM conta nunca passa sozinho para a conta que abrir o app: a pessoa vê o que é e
 * escolhe, uma modalidade por vez. Uma conta nunca vê o jogo da outra.
 */
import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

const REF = "abcdefghijklmnopqrst";
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const PARTIDA = readFileSync(new URL("../tests/fixtures/partidaQuaseNoFim.json", import.meta.url), "utf8").trim();
const TORNEIO = JSON.stringify({
  v: 3, formato: "mini16", semente: 5, avatar: "leao", qa: false, maoInicial: 1,
  resultados: {}, emPartida: null, partida: null, aVer: null, porBots: false,
});
const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");

function sessao(id: string): string {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const jwt = [b64url({ alg: "HS256", typ: "JWT" }), b64url({ sub: id, role: "authenticated", aud: "authenticated", exp, is_anonymous: true }), "assinatura"].join(".");
  return JSON.stringify({
    access_token: jwt, refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: exp,
    user: { id, aud: "authenticated", role: "authenticated", is_anonymous: true, app_metadata: {}, user_metadata: {} },
  });
}

/** Entra com a conta (ou sem nenhuma) e recarrega — o mesmo recomeço que a troca de conta faz. */
async function comConta(page: Page, id: string | null): Promise<void> {
  await page.evaluate(([k, v]) => { if (v) localStorage.setItem(k!, v); else localStorage.removeItem(k!); }, [`sb-${REF}-auth-token`, id ? sessao(id) : null]);
  await page.reload();
  await expect(page.getByRole("button", { name: /Jogar agora/ })).toBeVisible();
}
const jogos = (page: Page) => page.evaluate(() =>
  Object.fromEntries(Object.entries(localStorage).filter(([k]) => /^king:(partida|torneio)(:|$)/.test(k))));
const botao = (page: Page, nome: string | RegExp) => page.getByRole("button", { name: nome });
const pergunta = (page: Page) => page.getByRole("alertdialog", { name: "Este jogo salvo é seu?" });

test.beforeEach(async ({ page }) => {
  await page.route(`https://${REF}.supabase.co/**`, (r) => r.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
  await page.addInitScript(([p, t]) => {
    localStorage.setItem("king.audio", JSON.stringify({ music: false, sfx: false, haptics: false, musicVol: 0, sfxVol: 0 }));
    localStorage.setItem("king:tutorial", JSON.stringify({ iniciado: true, concluido: true, passo: 0 }));
    if (!sessionStorage.getItem("semeado")) {
      localStorage.setItem("king:partida", p!);
      localStorage.setItem("king:torneio", t!);
      sessionStorage.setItem("semeado", "1");
    }
  }, [PARTIDA, TORNEIO]);
  await page.goto("/");
});

test("sem conta, continuam; com conta, NADA passa sozinho — e recusar não muda nada", async ({ page }) => {
  await expect(botao(page, /Continuar partida/)).toBeVisible();
  await expect(botao(page, /Continuar mini-torneio/)).toBeVisible();
  await expect(botao(page, /Recuperar/)).toHaveCount(0);
  for (const conta of [A, B]) {
    await comConta(page, conta);
    await page.waitForTimeout(800);
    await expect(botao(page, /Continuar/)).toHaveCount(0);
    await expect(botao(page, "Recuperar partida")).toBeVisible();
    await expect(botao(page, "Recuperar mini-torneio")).toBeVisible();
    await botao(page, "Recuperar partida").click();
    await expect(pergunta(page)).toContainText("uma partida individual na mão 10 de 10");
    await expect(pergunta(page).getByRole("button", { name: "Deixar como está" })).toBeFocused();
    await pergunta(page).getByRole("button", { name: "Deixar como está" }).click();
    expect(await jogos(page)).toEqual({ "king:partida": PARTIDA, "king:torneio": TORNEIO });
  }
  await comConta(page, null);
  await expect(botao(page, /Continuar partida/)).toBeVisible();
});

test("recuperar: só a modalidade escolhida, só para uma conta; a outra conta não vê, e a dona reencontra", async ({ page }) => {
  await comConta(page, A);
  await botao(page, "Recuperar partida").click();
  await pergunta(page).getByRole("button", { name: "É meu, recuperar" }).click();
  await expect(pergunta(page)).toHaveCount(0);
  await expect(botao(page, /Continuar partida/)).toBeVisible();
  await expect(botao(page, "Recuperar mini-torneio")).toBeVisible();
  expect(await jogos(page)).toEqual({ [`king:partida:${A}`]: PARTIDA, "king:torneio": TORNEIO });

  await comConta(page, B);
  await expect(botao(page, "Recuperar mini-torneio")).toBeVisible();
  await expect(botao(page, /(Continuar|Recuperar) partida/)).toHaveCount(0);
  await botao(page, "Recuperar mini-torneio").click();
  await expect(pergunta(page)).toContainText("um mini-torneio de 16 participantes");
  await pergunta(page).getByRole("button", { name: "É meu, recuperar" }).click();
  await expect(botao(page, /Continuar mini-torneio/)).toBeVisible();

  await comConta(page, A);
  await expect(botao(page, /Continuar partida/)).toBeVisible();
  await expect(botao(page, /mini-torneio/)).toHaveText(["Jogar mini-torneio"]);
  expect(await jogos(page)).toEqual({ [`king:partida:${A}`]: PARTIDA, [`king:torneio:${B}`]: TORNEIO });
});

test("jogar com conta não toca no jogo sem conta, e ele não é oferecido enquanto a vaga estiver ocupada", async ({ page }) => {
  await comConta(page, A);
  await botao(page, /Jogar agora/).click(); // o salvo não é desta conta: nada a substituir
  await page.locator('.hm-avdialogo .hm-av[aria-label="Sapo"]').click();
  await expect(page.locator(".mesa .hud")).toBeVisible({ timeout: 20_000 });
  await page.locator(".topbtn").getByRole("button", { name: "Sair" }).click();
  await botao(page, "Pausar e continuar depois").click();
  await expect(botao(page, /Continuar partida/)).toBeVisible();
  await expect(botao(page, "Recuperar partida")).toHaveCount(0);
  expect((await jogos(page))["king:partida"]).toBe(PARTIDA);
  await botao(page, /Continuar partida/).click();
  await page.locator(".topbtn").getByRole("button", { name: "Sair" }).click();
  await botao(page, "Encerrar partida").click();
  await botao(page, "Encerrar de vez").click();
  await expect(botao(page, "Recuperar partida")).toBeVisible(); // vaga livre: volta a ser oferecido
  expect((await jogos(page))["king:partida"]).toBe(PARTIDA);
});

test("sem espaço: avisa, e o jogo continua guardado", async ({ page }) => {
  await comConta(page, A);
  await page.evaluate(() => {
    Storage.prototype.setItem = () => { throw new DOMException("cheio", "QuotaExceededError"); };
  });
  await botao(page, "Recuperar partida").click();
  await pergunta(page).getByRole("button", { name: "É meu, recuperar" }).click();
  await expect(pergunta(page)).toContainText("Nada mudou: o jogo continua guardado neste aparelho.");
  expect(await jogos(page)).toEqual({ "king:partida": PARTIDA, "king:torneio": TORNEIO });
});

test("os botões e a pergunta cabem na tela", async ({ page }, info) => {
  await comConta(page, A);
  await page.evaluate(() => document.fonts.ready);
  const fora = await page.evaluate(() => {
    const bs = [...document.querySelectorAll(".home .row button")];
    const r = bs.map((b) => b.getBoundingClientRect());
    let sobrepostos = 0;
    r.forEach((a, i) => r.slice(i + 1).forEach((b) => {
      if (a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5) sobrepostos++;
    }));
    return {
      sobrepostos,
      fora: r.filter((x) => x.left < 0 || x.right > innerWidth || x.top < 0 || x.bottom > innerHeight).length,
      cortados: bs.filter((b) => b.scrollWidth > b.clientWidth + 1).length,
    };
  });
  expect(fora).toEqual({ sobrepostos: 0, fora: 0, cortados: 0 });
  if (["667x375", "852x393"].includes(info.project.name)) await page.screenshot({ path: `test-results/026-recuperar-${info.project.name}.png` });
  await botao(page, "Recuperar mini-torneio").click();
  const d = await pergunta(page).evaluate((el) => {
    const c = el.getBoundingClientRect();
    return c.top >= 0 && c.bottom <= innerHeight + 0.5 && [...el.querySelectorAll("h2, p, button")].every((f) => {
      const x = f.getBoundingClientRect();
      return x.top >= c.top - 0.5 && x.bottom <= c.bottom + 0.5 && x.right <= c.right + 0.5;
    });
  });
  expect(d, "a pergunta saiu da tela ou cortou o conteúdo").toBe(true);
  if (["667x375", "852x393"].includes(info.project.name)) await page.screenshot({ path: `test-results/026-pergunta-${info.project.name}.png` });
});
