/**
 * "VOLTAR AO TORNEIO" — com o servidor de jogo real deste commit.
 *
 * A. torneio que não existe mais: o servidor confirma, o botão some na hora e a referência é apagada;
 * B. recarregar: o botão não volta;
 * C. torneio válido: a retomada leva de volta ao MESMO torneio;
 * D. falha transitória (rede caída, 500): a retomada fica, intacta;
 * E. depois de tudo isso, criar e entrar em outro torneio seguem funcionando.
 *
 * Um projeto basta (a lógica não depende da tela; a geometria está em entradaDoTorneio.spec.ts).
 */
import { test, expect, type Page } from "@playwright/test";

const CHAVE = "king:torneio-online";
const AVISO = "O torneio anterior não está mais disponível. Crie um novo ou entre com outro código.";
const INEXISTENTE = "999998";
let seq = 0;
const novaConta = () => `00000000-0000-4000-e000-${Date.now().toString(16).slice(-8)}${String(++seq).padStart(4, "0")}`;

test.beforeEach(({}, info) => { test.skip(info.project.name !== "800x360", "um projeto basta"); });

/** Conta própria e, só na PRIMEIRA carga, um "último torneio" guardado (recargas leem o que ficou). */
async function preparar(page: Page, guardado: string | null) {
  await page.addInitScript(([sub, cod, chave]) => {
    try {
      localStorage.setItem("king:e2e-sub", sub as string);
      localStorage.setItem("king.audio", JSON.stringify({ music: false, sfx: false, haptics: false, musicVol: 0, sfxVol: 0 }));
      localStorage.setItem("king:tutorial", JSON.stringify({ iniciado: true, concluido: true, passo: 0 }));
      if (!sessionStorage.getItem("semeado")) {
        sessionStorage.setItem("semeado", "1");
        if (cod) localStorage.setItem(chave as string, JSON.stringify({ codigo: cod, vistoEm: Date.now() }));
      }
    } catch { /* sem storage */ }
  }, [novaConta(), guardado, CHAVE]);
}

async function abrirEntrada(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Jogar com amigos" }).click();
  await page.locator(".hm-online input").first().fill("Ana");
  await page.getByRole("button", { name: /Mini-torneio online/ }).click();
  await page.locator('.hm-avdialogo .hm-av[aria-label="Coruja"]').click();
  await expect(page.getByRole("heading", { name: "Mini-torneio online" })).toBeVisible({ timeout: 20_000 });
}

const guardado = (page: Page) => page.evaluate((c) => localStorage.getItem(c), CHAVE);
const voltar = (page: Page) => page.locator(".tn-continuar");

test("A+B+E: torneio inexistente — o botão some na hora, não volta ao recarregar, e criar segue funcionando", async ({ page }) => {
  await preparar(page, INEXISTENTE);
  await abrirEntrada(page);
  await expect(voltar(page)).toHaveText(`↩ Voltar ao torneio ${INEXISTENTE}`);
  await voltar(page).click();
  // A — confirmado pelo servidor: aviso discreto, botão fora, referência apagada, sem recarregar
  await expect(page.getByRole("alert")).toHaveText(AVISO, { timeout: 20_000 });
  await expect(voltar(page)).toHaveCount(0);
  expect(await guardado(page)).toBeNull();
  // B — recarregar não traz o botão de volta
  await page.reload();
  await abrirEntrada(page);
  await expect(voltar(page)).toHaveCount(0);
  // E — criar um torneio novo funciona e passa a ser o novo "último"
  await page.getByRole("button", { name: /Criar Mini-torneio online/ }).click();
  const cod = page.locator(".tno-codigo-num");
  await expect(cod).toHaveText(/^\d{6}$/, { timeout: 20_000 });
  expect(JSON.parse((await guardado(page))!)).toMatchObject({ codigo: (await cod.textContent())!.trim(), vistoEm: expect.any(Number) });
});

test("C+E: torneio válido — a retomada leva ao MESMO torneio; um código digitado inexistente não apaga a referência", async ({ page }) => {
  await preparar(page, null);
  await abrirEntrada(page);
  await page.getByRole("button", { name: /Criar Mini-torneio online/ }).click();
  const cod = page.locator(".tno-codigo-num");
  await expect(cod).toHaveText(/^\d{6}$/, { timeout: 20_000 });
  const codigo = (await cod.textContent())!.trim();

  // sai do app (recarga) e volta à entrada: o botão aponta para o torneio criado
  await page.reload();
  await abrirEntrada(page);
  await expect(voltar(page)).toHaveText(`↩ Voltar ao torneio ${codigo}`);

  // E — digitar um código que não existe: "não encontrado", e a retomada do válido FICA
  await page.getByLabel("Código do torneio").fill(INEXISTENTE);
  await page.getByRole("button", { name: "Entrar no torneio" }).click();
  await expect(page.getByRole("alert")).toHaveText("Código de torneio não encontrado.", { timeout: 20_000 });
  await expect(voltar(page)).toHaveText(`↩ Voltar ao torneio ${codigo}`);
  expect(JSON.parse((await guardado(page))!)).toMatchObject({ codigo, vistoEm: expect.any(Number) });

  // C — a retomada: de volta ao mesmo torneio
  await voltar(page).click();
  await expect(cod).toHaveText(codigo, { timeout: 20_000 });
});

for (const falha of ["rede caída", "erro 500"] as const) {
  test(`D: falha transitória (${falha}) — a retomada fica intacta`, async ({ page }) => {
    await preparar(page, INEXISTENTE);
    await abrirEntrada(page);
    await page.route("**/matchmake/**", (r) => falha === "rede caída"
      ? r.abort("internetdisconnected")
      : r.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ code: 500, error: "Internal Server Error" }) }));
    await voltar(page).click();
    await expect(page.getByRole("alert")).toBeVisible({ timeout: 25_000 });
    await expect(page.getByRole("alert")).not.toHaveText(AVISO);
    await expect(voltar(page)).toHaveText(`↩ Voltar ao torneio ${INEXISTENTE}`);
    expect(JSON.parse((await guardado(page))!)).toMatchObject({ codigo: INEXISTENTE, vistoEm: expect.any(Number) });
    // e quando a rede volta, a mesma retomada chega à resposta definitiva do servidor
    await page.unroute("**/matchmake/**");
    await voltar(page).click();
    await expect(page.getByRole("alert")).toHaveText(AVISO, { timeout: 20_000 });
    await expect(voltar(page)).toHaveCount(0);
  });
}
