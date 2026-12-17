/**
 * O MINI-TORNEIO SOLO E A CONTA: esperar a conta, avisar quando não vem, e avisar quando salvar falha
 * (D1 e D2 do Android, 30/11/2026) — no app buildado.
 *
 * ESTE ARQUIVO SÓ RODA com um build que tenha IDENTIDADE configurada (o e2e padrão não tem, e o teste é
 * pulado). Para rodar: `KING_E2E_CONTA=1`, e o build com `VITE_SUPABASE_URL` e a chave publicável de um
 * endereço que NUNCA recebe tráfego (ex.: `https://king-e2e.invalid`), servido por `vite preview`.
 *
 * Como o app NATIVO é simulado: o marcador de sessão do cofre (`king:sessao-no-cofre`) aceso e o ID da
 * conta (`king:conta-do-aparelho`) ainda não anotado = "primeiro uso depois de atualizar". No navegador o
 * cofre não existe, então a leitura dele volta vazia ("sessão vencida"); a conta que aparece depois é
 * simulada anotando o ID, como o cliente faz quando a sessão aparece.
 */
import { expect, test, type Page } from "@playwright/test";
import { foto, tocar } from "./helpers/torneio.js";
import { MAO_DO_E2E, ROTULO_DO_AVATAR_DO_E2E, SEMENTES_DO_E2E } from "./fixtures/torneioDeterministico.js";

const A = "11111111-1111-4111-8111-111111111111";
const MARCADOR = "king:sessao-no-cofre";
const MARCA_DA_CONTA = "king:conta-do-aparelho";
const FORMATO = /Mini-torneio: 16 participantes/;

test.beforeEach(async ({ page }, info) => {
  test.skip(!process.env.KING_E2E_CONTA, "precisa de um build com identidade configurada (KING_E2E_CONTA=1)");
  void info;
  await page.addInitScript(() => {
    try {
      window.localStorage.setItem("king.audio", JSON.stringify({ music: false, sfx: false, haptics: false, musicVol: 0, sfxVol: 0 }));
      window.localStorage.setItem("king:tutorial", JSON.stringify({ iniciado: true, concluido: true, passo: 0 }));
    } catch { /* */ }
  });
});

/** Aparelho recém-atualizado: sessão no cofre (marcador aceso), conta ainda não identificada. */
async function primeiroUsoDepoisDeAtualizar(page: Page, extra: Record<string, string> = {}): Promise<void> {
  await page.addInitScript(([marcador, extras]) => {
    try {
      if (sessionStorage.getItem("semeado")) return;
      sessionStorage.setItem("semeado", "1");
      localStorage.setItem(marcador as string, "1");
      for (const [k, v] of Object.entries(extras as Record<string, string>)) localStorage.setItem(k, v);
    } catch { /* */ }
  }, [MARCADOR, extra] as const);
}

const chavesDoTorneio = (p: Page) => p.evaluate(() => Object.keys(localStorage).filter((k) => /^king:torneio(:|$)/.test(k)).sort());
const valor = (p: Page, k: string) => p.evaluate((x) => localStorage.getItem(x), k);

async function abrirTorneio(page: Page): Promise<void> {
  await page.goto(`/?seed=${SEMENTES_DO_E2E.mini16.vitoria}&mao=${MAO_DO_E2E}`);
  await tocar(page, "Jogar mini-torneio");
  await page.locator(`.hm-avdialogo .sa-av[aria-label="${ROTULO_DO_AVATAR_DO_E2E}"]`).click();
}

async function ateAMesa(page: Page): Promise<void> {
  await tocar(page, FORMATO);
  await tocar(page, "Sortear as mesas");
  await tocar(page, "Jogar as outras mesas");
  await expect(page.locator(".tn-confronto")).toBeVisible({ timeout: 90_000 });
  await tocar(page, "▶ Jogar");
  await expect(page.locator(".mesa .hud")).toBeVisible({ timeout: 20_000 });
}

type Sugestao = { tipo: "trunfo" | "carta"; rotulo: string } | null;
const sugestao = (p: Page) => p.evaluate(() => (window as unknown as { __kingPilotoDoTorneio?: () => Sugestao }).__kingPilotoDoTorneio?.() ?? null);

/** Joga UMA vez pelo humano (o que o Bot Normal jogaria), tocando como uma pessoa. */
async function jogarUmaVez(page: Page): Promise<void> {
  await expect.poll(async () => {
    await page.locator(".um").click({ timeout: 300 }).catch(() => {});
    return (await sugestao(page)) !== null;
  }, { timeout: 30_000 }).toBe(true);
  const s = (await sugestao(page))!;
  if (s.tipo === "trunfo") await page.locator(".trumpbtn", { hasText: s.rotulo }).first().click();
  else {
    await page.locator(`.hand .card[role="button"][aria-label="${s.rotulo}"]`).dispatchEvent("click");
    const sel = page.locator(`.hand .card.sel[role="button"][aria-label="${s.rotulo}"]`);
    if (await sel.count()) await sel.dispatchEvent("click");
  }
}

/** O aparelho passa a recusar a gravação do torneio (sem espaço). */
const semEspaco = (p: Page, sim: boolean) => p.evaluate((s) => {
  const w = window as unknown as { __orig?: typeof Storage.prototype.setItem };
  w.__orig ??= Storage.prototype.setItem;
  const orig = w.__orig;
  Storage.prototype.setItem = s
    ? function (this: Storage, k: string, v: string) {
        if (k.startsWith("king:torneio")) throw new DOMException("cheio", "QuotaExceededError");
        return orig.call(this, k, v);
      }
    : orig;
}, sim);

const sair = (p: Page) => p.locator(".topbtn").getByRole("button", { name: "Sair" }).click();
const dialogoDeSaida = (p: Page) => p.getByRole("alertdialog", { name: "Sair do mini-torneio?" });

test("conta ainda desconhecida e cofre sem sessão: espera, avisa ANTES de jogar, e deixa tentar de novo, voltar ou jogar sem salvar", async ({ page }, info) => {
  await primeiroUsoDepoisDeAtualizar(page);
  await abrirTorneio(page);
  await expect(page.getByRole("heading", { name: /Identificando a sua conta/ })).toBeVisible();
  await foto(page, info, "01-espera");
  await expect(page.getByRole("heading", { name: /Não deu para identificar a sua conta/ })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("alert")).toContainText("não será salvo");
  await foto(page, info, "02-aviso-nao-sera-salvo");
  expect(await chavesDoTorneio(page)).toEqual([]);

  // tentar de novo: volta a esperar e avisa de novo
  await tocar(page, "Tentar de novo");
  await expect(page.getByRole("heading", { name: /Identificando a sua conta/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: /Não deu para identificar/ })).toBeVisible({ timeout: 15_000 });

  // voltar: a Home, sem nada gravado
  await tocar(page, /^Voltar$/);
  await expect(page.getByRole("button", { name: "Jogar mini-torneio" })).toBeVisible();
  expect(await chavesDoTorneio(page)).toEqual([]);

  // jogar sem salvar: o torneio abre, e NADA é gravado do começo ao fim
  await tocar(page, "Jogar mini-torneio");
  await page.locator(`.hm-avdialogo .sa-av[aria-label="${ROTULO_DO_AVATAR_DO_E2E}"]`).click();
  await expect(page.getByRole("heading", { name: /Não deu para identificar/ })).toBeVisible({ timeout: 15_000 });
  await tocar(page, "Jogar sem salvar");
  await ateAMesa(page);
  await jogarUmaVez(page);
  expect(await chavesDoTorneio(page)).toEqual([]);
  await sair(page);
  await expect(dialogoDeSaida(page)).toBeVisible();
  await expect(dialogoDeSaida(page)).toContainText("não está sendo salvo");
  await expect(dialogoDeSaida(page).getByRole("button", { name: /Pausar/ })).toHaveCount(0);
  await foto(page, info, "03-sair-sem-salvar");
  await dialogoDeSaida(page).getByRole("button", { name: "Continuar jogando" }).click();
  await expect(dialogoDeSaida(page)).toHaveCount(0);
  expect(await chavesDoTorneio(page)).toEqual([]);
});

test("a conta aparece enquanto espera: o torneio abre normal e grava SÓ na conta, sem tocar no save sem dono", async ({ page }) => {
  await primeiroUsoDepoisDeAtualizar(page, { "king:torneio": "SEM-DONO-INTACTO" });
  await abrirTorneio(page);
  await expect(page.getByRole("heading", { name: /Identificando a sua conta/ })).toBeVisible();
  await page.evaluate(([k, id]) => localStorage.setItem(k, id), [MARCA_DA_CONTA, A]);
  await expect(page.getByRole("heading", { name: /Escolha o seu torneio/ })).toBeVisible({ timeout: 10_000 });
  await ateAMesa(page);
  await jogarUmaVez(page);
  expect(await chavesDoTorneio(page)).toEqual(["king:torneio", `king:torneio:${A}`]);
  expect(await valor(page, "king:torneio")).toBe("SEM-DONO-INTACTO");
});

test("a conta aparece depois e JÁ havia um torneio salvo: nada é substituído (continuar ou voltar)", async ({ page }, info) => {
  await primeiroUsoDepoisDeAtualizar(page, { [MARCA_DA_CONTA]: A });
  await abrirTorneio(page);
  await ateAMesa(page);
  await jogarUmaVez(page);
  const salvo = await valor(page, `king:torneio:${A}`);
  expect(salvo).toBeTruthy();
  await sair(page);
  await dialogoDeSaida(page).getByRole("button", { name: /Pausar/ }).click();
  await expect(page.getByRole("button", { name: /Continuar mini-torneio/ })).toBeVisible();
  const pausado = await valor(page, `king:torneio:${A}`);

  // a conta "some" (app reaberto antes de o cliente anotar) e a pessoa pede um torneio NOVO
  await page.evaluate((k) => localStorage.removeItem(k), MARCA_DA_CONTA);
  await page.reload(); // a Home é redesenhada com a conta ainda desconhecida
  await tocar(page, "Jogar mini-torneio");
  await page.locator(`.hm-avdialogo .sa-av[aria-label="${ROTULO_DO_AVATAR_DO_E2E}"]`).click();
  await expect(page.getByRole("heading", { name: /Identificando a sua conta/ })).toBeVisible();
  await page.evaluate(([k, id]) => localStorage.setItem(k, id), [MARCA_DA_CONTA, A]);
  await expect(page.getByRole("heading", { name: /Você tem um mini-torneio salvo/ })).toBeVisible({ timeout: 10_000 });
  await foto(page, info, "04-ja-ha-salvo");
  expect(await valor(page, `king:torneio:${A}`)).toBe(pausado);
  await tocar(page, /^Voltar$/);
  expect(await valor(page, `king:torneio:${A}`)).toBe(pausado);
});

test("SEM LOGIN: nada muda — abre na hora, salva sem dono, pausa e continua", async ({ page }) => {
  await abrirTorneio(page);
  await expect(page.getByRole("heading", { name: /Identificando a sua conta/ })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: /Escolha o seu torneio/ })).toBeVisible();
  await ateAMesa(page);
  await jogarUmaVez(page);
  expect(await chavesDoTorneio(page)).toEqual(["king:torneio"]);
  await sair(page);
  await dialogoDeSaida(page).getByRole("button", { name: /Pausar/ }).click();
  await expect(page.getByRole("button", { name: /Continuar mini-torneio/ })).toBeVisible();
});

test("'Pausar' sem espaço para gravar: NÃO sai, avisa, e encerrar ou tentar de novo são claros", async ({ page }, info) => {
  await abrirTorneio(page);
  await ateAMesa(page);
  await jogarUmaVez(page);
  await semEspaco(page, true);
  await sair(page);
  await dialogoDeSaida(page).getByRole("button", { name: /Pausar/ }).click();
  await expect(dialogoDeSaida(page)).toContainText("Não foi possível salvar o mini-torneio");
  await expect(page.locator(".mesa .hud")).toBeVisible(); // continua na mesa
  await expect(dialogoDeSaida(page).getByRole("button", { name: "Tentar pausar de novo" })).toBeVisible();
  await expect(dialogoDeSaida(page).getByRole("button", { name: "Encerrar mini-torneio" })).toBeVisible();
  await foto(page, info, "05-pausa-nao-salvou");
  await semEspaco(page, false);
  await dialogoDeSaida(page).getByRole("button", { name: "Tentar pausar de novo" }).click();
  await expect(page.getByRole("button", { name: /Continuar mini-torneio/ })).toBeVisible();
});

test("salvamento automático que falha avisa UMA vez, sem bloquear a mesa, e o aviso sai ao voltar", async ({ page }, info) => {
  await abrirTorneio(page);
  await ateAMesa(page);
  await jogarUmaVez(page);
  await semEspaco(page, true);
  await jogarUmaVez(page);
  const aviso = page.getByTestId("aviso-de-save");
  await expect(aviso).toBeVisible();
  await foto(page, info, "06-aviso-de-save");
  await aviso.getByRole("button", { name: "Entendi" }).click();
  await expect(aviso).toHaveCount(0);
  await jogarUmaVez(page);
  await jogarUmaVez(page);
  await expect(aviso).toHaveCount(0); // falhou de novo, mas é o MESMO problema: não repete
  await semEspaco(page, false);
  await jogarUmaVez(page);
  await expect(aviso).toHaveCount(0);
});
