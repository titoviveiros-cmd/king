/**
 * O AVATAR SE ESCOLHE UMA VEZ POR FLUXO — salas com amigos e "Jogar agora" (30/11/2026). Navegadores separados
 * e servidor real. O torneio online está em tests-torneio/avatarUmaVez.spec.ts.
 */
import { test, expect, type Page } from "@playwright/test";
import { criarSala, entrarNaSala, mesaEmPartida, prepararSessao } from "./helpers/multiplayer.js";

test.beforeEach(({}, ti) => { test.skip(ti.project.name !== "667x375", "comportamento, não geometria"); });

const seletor = (p: Page) => p.locator(".hm-avdialogo");
const escolher = (p: Page, nome: string) => seletor(p).locator(`.sa-av[aria-label="${nome}"]`).click();
const amigos = async (p: Page) => {
  await expect(p.getByRole("button", { name: "Jogar com amigos" })).toBeVisible({ timeout: 15_000 });
  if (!(await p.locator(".hm-online").count())) await p.getByRole("button", { name: "Jogar com amigos" }).click();
};
const meuNoLobby = (p: Page, seat: number) => p.locator(`.sl-lugar.s${seat} .sl-av`).first();
const meuNaMesa = (p: Page) => p.getByRole("button", { name: /^Ver o seu perfil/ }).locator("[role=img], [aria-label]").first();

test("código errado, sair e criar de novo: uma escolha só; a troca no lobby vale na próxima; 'Jogar agora' pede a dele", async ({ browser }) => {
  test.setTimeout(90_000);
  const ctx = await browser.newContext({ viewport: { width: 667, height: 375 } });
  try {
    const p = await ctx.newPage();
    await prepararSessao(p);
    await p.goto("/");
    await amigos(p);
    await p.locator(".hm-online input").last().fill("0000");
    await p.getByRole("button", { name: "Entrar na sala" }).click();
    await expect(seletor(p).locator(".sa-av"), "os 22 avatares: onze bichos e onze personagens Royal (os oito bichos regulares livres sem conta, 15/12/2026)").toHaveCount(22);
    await escolher(p, "Coruja");
    // a entrada falhou: volta ao painel com o motivo, e a escolha continua valendo
    await expect(p.locator(".hm-aviso-convite")).toBeVisible({ timeout: 20_000 });
    await p.getByRole("button", { name: "Criar uma sala" }).click();
    await expect(meuNoLobby(p, 0)).toHaveAttribute("aria-label", "Coruja", { timeout: 20_000 });
    await expect(seletor(p)).toHaveCount(0);
    // troca voluntária na sala, sair sem jogar e criar outra: vale a troca
    await p.getByRole("button", { name: "Trocar o seu avatar" }).click();
    await p.locator('.sa-av[aria-label="Sapo"]').click();
    await expect(meuNoLobby(p, 0)).toHaveAttribute("aria-label", "Sapo", { timeout: 10_000 });
    await p.getByRole("button", { name: "Sair", exact: true }).click();
    await amigos(p);
    await p.getByRole("button", { name: "Criar uma sala" }).click();
    await expect(meuNoLobby(p, 0)).toHaveAttribute("aria-label", "Sapo", { timeout: 20_000 });
    await p.getByRole("button", { name: "Sair", exact: true }).click();
    // outra modalidade tem a própria escolha, uma vez
    await p.getByRole("button", { name: /Jogar agora/i }).click();
    await expect(seletor(p)).toHaveCount(1);
    await escolher(p, "Panda");
    await expect(p.locator(".mesa")).toBeVisible({ timeout: 15_000 });
    await expect(seletor(p)).toHaveCount(0);
  } finally { await ctx.close(); }
});

test("avatar EM USO: só a sala pede outro, com o motivo; nada é trocado em silêncio, e a nova escolha fica", async ({ browser }) => {
  test.setTimeout(90_000);
  const [ca, cb] = [await browser.newContext(), await browser.newContext()];
  try {
    const [a, b] = [await ca.newPage(), await cb.newPage()];
    const codigo = await criarSala(a, "Tito", "Sapo");
    await entrarNaSala(b, codigo, "Raiza", "Sapo");
    await expect(meuNoLobby(b, 1)).toHaveText("?");
    await expect(b.locator(".sl-pendente")).toContainText("já está em uso");
    await expect(b.locator(".sa-av")).toHaveCount(22); // onze bichos + onze personagens Royal, por nível (15/12/2026)
    await expect(seletor(b)).toHaveCount(0);
    await b.locator('.sa-av[aria-label="Panda"]').click();
    await expect(meuNoLobby(b, 1)).toHaveAttribute("aria-label", "Panda", { timeout: 10_000 });
    await expect(meuNoLobby(a, 0)).toHaveAttribute("aria-label", "Sapo");
    await b.getByRole("button", { name: "Sair", exact: true }).click();
    await amigos(b);
    await b.locator(".hm-online input").last().fill(codigo);
    await b.getByRole("button", { name: "Entrar na sala" }).click();
    await expect(meuNoLobby(b, 1)).toHaveAttribute("aria-label", "Panda", { timeout: 20_000 });
    await expect(seletor(b)).toHaveCount(0);
  } finally { await ca.close(); await cb.close(); }
});

test("ausência e F5 voltam com o MESMO avatar e sem perguntar; depois de uma partida, a próxima pede uma vez", async ({ browser }) => {
  test.setTimeout(120_000);
  const { convidado: p, fechar } = await mesaEmPartida(browser, { width: 667, height: 375 });
  try {
    const antes = await meuNaMesa(p).getAttribute("aria-label");
    expect(antes).toBe("Panda");
    const voltar = async () => {
      await p.getByRole("button", { name: "Voltar à sala" }).click({ timeout: 15_000 });
      await expect(p.locator(".mesa")).toBeVisible({ timeout: 20_000 });
      await expect(seletor(p)).toHaveCount(0);
      await expect(meuNaMesa(p)).toHaveAttribute("aria-label", "Panda");
    };
    await p.getByRole("button", { name: "Sair", exact: true }).first().click();
    await p.getByRole("button", { name: "Ausentar-me temporariamente" }).click();
    await voltar();
    await p.reload();
    await voltar();
    await p.getByRole("button", { name: "Sair", exact: true }).first().click();
    await p.getByRole("button", { name: "Abandonar partida" }).click();
    await p.getByRole("button", { name: "Sim, abandonar de vez" }).click();
    await amigos(p);
    await p.getByRole("button", { name: "Criar uma sala" }).click();
    await expect(seletor(p), "partida nova: pode escolher outro").toHaveCount(1);
    await escolher(p, "Leão");
    await expect(meuNoLobby(p, 0)).toHaveAttribute("aria-label", "Leão", { timeout: 20_000 });
    await expect(seletor(p)).toHaveCount(0);
  } finally { await fechar(); }
});

// SEM recarregar: o F5 do teste acima já apaga a memória e não provaria que é o INÍCIO da partida que a limpa.
test("uma partida que COMEÇOU encerra a escolha: a próxima sala pede de novo, uma vez", async ({ browser }) => {
  test.setTimeout(90_000);
  const { convidado: p, fechar } = await mesaEmPartida(browser, { width: 667, height: 375 });
  try {
    await p.getByRole("button", { name: "Sair", exact: true }).first().click();
    await p.getByRole("button", { name: "Abandonar partida" }).click();
    await p.getByRole("button", { name: "Sim, abandonar de vez" }).click();
    await amigos(p);
    await p.getByRole("button", { name: "Criar uma sala" }).click();
    await expect(seletor(p)).toHaveCount(1);
    await escolher(p, "Leão");
    await expect(meuNoLobby(p, 0)).toHaveAttribute("aria-label", "Leão", { timeout: 20_000 });
  } finally { await fechar(); }
});
