/**
 * O XP DO TORNEIO NO NAVEGADOR — torneio inteiro no servidor compilado, crédito calculado pelo PostgreSQL
 * com a migration real, leitura com RLS e celebração na tela. Ver `stack.ts` e `servidor.mjs` (inclusive o
 * único fato sintético: a participação). Com `KING_SHOTS=<pasta>`, grava as telas.
 */
import { test, expect, type Browser, type Page } from "@playwright/test";
import pg from "pg";
import type { StackDoXp } from "./stack.js";

const HOST = "https://abcdefghijklmnopqrst.supabase.co";
const SESSAO = "sb-abcdefghijklmnopqrst-auth-token";
const PENDENTES = "king:xp:torneios-pendentes";
const stack = (): StackDoXp => JSON.parse(process.env.KING_E2E_XP_TORNEIO ?? "null");

interface Pessoa { page: Page; consultas: string[]; id: string; fechar: () => Promise<void> }

async function pessoa(browser: Browser, viewport: { width: number; height: number }): Promise<Pessoa> {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const consultas: string[] = [];
  await ctx.route(`${HOST}/**`, async (route) => {
    const u = new URL(route.request().url());
    const r = await route.fetch({ url: `${stack().supabase}${u.pathname}${u.search}` });
    consultas.push(`${u.pathname}${u.search} ${r.status()}`);
    await route.fulfill({ response: r });
  });
  await ctx.addInitScript(() => {
    localStorage.setItem("king.audio", JSON.stringify({ music: false, sfx: false, haptics: false, musicVol: 0, sfxVol: 0 }));
    localStorage.setItem("king:tutorial", JSON.stringify({ iniciado: true, concluido: true, passo: 0 }));
  });
  return { page: await ctx.newPage(), consultas, id: "", fechar: () => ctx.close() };
}

async function abrirTorneioOnline(page: Page, apelido: string, avatar: string): Promise<void> {
  await page.goto("/");
  await page.getByRole("button", { name: "Jogar com amigos" }).click();
  await page.locator(".hm-online input").first().fill(apelido);
  await page.getByRole("button", { name: /Mini-torneio online/ }).click();
  await page.locator(`.hm-avdialogo .sa-av[aria-label="${avatar}"]`).click();
  await expect(page.getByRole("heading", { name: "Mini-torneio online" })).toBeVisible({ timeout: 20_000 });
}

const idDaSessao = (page: Page) =>
  page.evaluate((k) => (JSON.parse(localStorage.getItem(k) ?? "null") as { user?: { id?: string } } | null)?.user?.id ?? "", SESSAO);
const pendencias = (page: Page) => page.evaluate((k) => localStorage.getItem(k), PENDENTES);
const foto = async (page: Page, nome: string) => { if (process.env.KING_SHOTS) await page.screenshot({ path: `${process.env.KING_SHOTS}/${nome}.png` }); };
const semRolagemLateral = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), "rolagem horizontal").toBeLessThanOrEqual(0);

async function configurar(ligada: boolean, participam: string[]): Promise<void> {
  const r = await fetch(`${stack().controle}/configurar?ligada=${ligada ? 1 : 0}&participam=${participam.join(",")}`);
  expect(r.status).toBe(200);
}
const creditosEnviados = async () => ((await (await fetch(`${stack().controle}/`)).json()) as { creditos: number }).creditos;

async function noBanco<T extends pg.QueryResultRow>(sql: string, valores: unknown[]): Promise<T[]> {
  const c = new pg.Client({ connectionString: stack().banco });
  await c.connect();
  try { return (await c.query<T>(sql, valores)).rows; } finally { await c.end(); }
}
const lancamentos = (id: string) => noBanco<{ xp_delta: number; torneio_id: string }>(
  "select xp_delta, torneio_id from public.xp_eventos where player_id = $1 and motivo = 'torneio_concluido'", [id]);

/** Cria, entra, confirma. `participam` escolhe quem o banco verá como participante de verdade. */
async function lobby(a: Pessoa, b: Pessoa, ligada: boolean, participam: (a: Pessoa, b: Pessoa) => string[]): Promise<void> {
  await configurar(ligada, []);
  await abrirTorneioOnline(a.page, "Ana", "Coruja");
  await a.page.getByRole("button", { name: /Criar Mini-torneio online/ }).click();
  const cod = a.page.locator(".tno-codigo-num");
  await expect(cod).toHaveText(/^\d{6}$/, { timeout: 20_000 });
  await abrirTorneioOnline(b.page, "Beto", "Sapo");
  await b.page.getByLabel("Código do torneio").fill((await cod.textContent())!.trim());
  await b.page.getByRole("button", { name: "Entrar no torneio" }).click();
  await expect(a.page.locator(".tno-inscrito")).toHaveCount(2, { timeout: 20_000 });
  for (const p of [a, b]) {
    p.id = await idDaSessao(p.page);
    expect(p.id).toMatch(/^[0-9a-f-]{36}$/);
    await p.page.getByRole("button", { name: /Confirmar participação/ }).click();
  }
  await configurar(ligada, participam(a, b));
  await expect(a.page.getByText(/2\s*humanos confirmados/)).toBeVisible({ timeout: 10_000 });
  expect(await pendencias(a.page)).toBeNull(); // no lobby, nada é lembrado
  await a.page.getByRole("button", { name: /Iniciar torneio/ }).click();
  for (const p of [a.page, b.page]) await expect(p.locator(".mesa")).toBeVisible({ timeout: 30_000 });
}

/** Sai da mesa por "Ausentar-me" (o servidor joga por ela) e volta à chave. */
async function ausentar(page: Page): Promise<void> {
  await page.locator(".mesa .btn.ghost", { hasText: "Sair" }).click();
  await page.getByRole("button", { name: "Ausentar-me (volto em até 5 min)" }).click();
  await page.getByRole("button", { name: /Voltar ao torneio/ }).click();
  await expect(page.locator(".tn-chave")).toBeVisible({ timeout: 20_000 });
}

async function ateOPodio(pages: Page[], prazoMs = 240_000): Promise<void> {
  const fim = Date.now() + prazoMs;
  while (Date.now() < fim) {
    for (const page of pages) {
      if (await page.locator(".mesa").isVisible().catch(() => false)) await ausentar(page).catch(() => undefined);
      await page.getByRole("button", { name: "Estou pronto" }).click({ timeout: 300 }).catch(() => undefined);
    }
    if ((await Promise.all(pages.map((p) => p.locator(".tn-conquista").isVisible().catch(() => false)))).every(Boolean)) return;
    await pages[0].waitForTimeout(400);
  }
  throw new Error("o torneio não chegou ao pódio no prazo");
}

test("LIGADA: crédito oficial no pódio, uma subida só, sem repetir na recarga; quem fechou o app antes vê UMA vez na Home", async ({ browser }, info) => {
  const a = await pessoa(browser, info.project.use.viewport!);
  const b = await pessoa(browser, info.project.use.viewport!);
  try {
    await lobby(a, b, true, (x, y) => [x.id, y.id]);
    expect(JSON.parse((await pendencias(b.page)) ?? "[]")).toHaveLength(1); // lembrado DURANTE o torneio
    await ausentar(b.page);
    await b.page.goto("about:blank"); // fecha o app antes do fim
    await ateOPodio([a.page]);
    const [linha] = await expect.poll(() => lancamentos(a.id), { timeout: 20_000 }).toHaveLength(1).then(() => lancamentos(a.id));
    expect(linha.xp_delta).toBeGreaterThanOrEqual(140); // 16 · 2+ humanos
    const [nivel] = await noBanco<{ n: number }>("select public.nivel_de(xp_total) as n from public.progresso where player_id = $1", [a.id]);

    // ── no pódio: o valor EXATO do banco, o salto de níveis e a chave/pódio ainda lá ──
    await expect(a.page.locator(".tn-conquista .xpc-ganho")).toHaveText(`+${linha.xp_delta} XP`, { timeout: 20_000 });
    await expect(a.page.locator(".tn-conquista .xpc-selo")).toHaveText(`Nível 1 → Nível ${nivel.n}`);
    await expect(a.page.locator(".tno-podio .tno-lugar")).toHaveCount(4);
    // sem a pessoa rolar: o bloco do XP inteiro está na tela, e o pódio continua à vista
    await expect(a.page.locator(".tn-conquista .xpc")).toBeInViewport({ ratio: 0.98, timeout: 3_000 });
    await expect(a.page.locator(".tno-podio")).toBeInViewport({ ratio: 0.3 });
    await foto(a.page, `podio-xp-${info.project.name}`);
    const painel = a.page.locator(".xpc-scrim");
    await expect(painel).toHaveCount(1, { timeout: 10_000 }); // depois do momento do pódio
    await expect(painel.locator(".xpc-titulo")).toHaveText(nivel.n === 2 ? "SUBIU DE NÍVEL!" : `SUBIU ${nivel.n - 1} NÍVEIS!`);
    await expect(painel.locator(".xpc-origem")).toHaveText("Do torneio que acabou de terminar");
    await semRolagemLateral(a.page);
    await a.page.waitForTimeout(1_200);
    // nada cortado: o bloco do ganho cabe inteiro, e o painel (com o botão) cabe na tela sem rolar
    expect(await painel.locator(".xpc").evaluate((e) => e.scrollHeight - e.clientHeight), "bloco cortado").toBeLessThanOrEqual(0);
    expect(await painel.locator(".xpc-painel").evaluate((e) => e.scrollHeight - e.clientHeight), "painel rola").toBeLessThanOrEqual(1);
    await expect(painel.getByRole("button", { name: "Continuar" })).toBeInViewport({ ratio: 1 });
    await foto(a.page, `podio-subida-${info.project.name}`);
    await a.page.getByRole("button", { name: "Continuar" }).click();
    await expect(painel).toHaveCount(0);
    const caixa = (await a.page.locator(".tn-conquista .xpc").boundingBox())!;
    expect(caixa.x).toBeGreaterThanOrEqual(0);
    expect(caixa.x + caixa.width).toBeLessThanOrEqual(info.project.use.viewport!.width + 0.5);
    await foto(a.page, `podio-depois-${info.project.name}`);
    expect(await pendencias(a.page)).toBe("[]");

    // ── recarregar e voltar ao torneio: o bloco fica PARADO e o painel não reabre ──
    await abrirTorneioOnline(a.page, "Ana", "Coruja").catch(() => undefined);
    await a.page.getByRole("button", { name: /Voltar ao torneio/ }).click();
    await expect(a.page.locator(".tn-conquista .xpc-parado .xpc-ganho")).toHaveText(`+${linha.xp_delta} XP`, { timeout: 20_000 });
    await a.page.waitForTimeout(5_500);
    await expect(a.page.locator(".xpc-scrim")).toHaveCount(0);

    // ── quem fechou o app: a Home celebra UMA vez, com o valor do banco ──
    const [doBeto] = await lancamentos(b.id);
    await b.page.goto("/");
    const naHome = b.page.locator(".xpc-scrim");
    await expect(naHome).toHaveCount(1, { timeout: 20_000 });
    await expect(naHome.locator(".xpc-origem")).toHaveText("Do seu último torneio online");
    await expect(naHome.locator(".xpc-ganho")).toHaveText(`+${doBeto.xp_delta} XP`);
    await foto(b.page, `home-xp-${info.project.name}`);
    await b.page.getByRole("button", { name: "Continuar" }).click();
    await b.page.reload();
    await b.page.waitForTimeout(3_000);
    await expect(b.page.locator(".xpc-scrim")).toHaveCount(0);

    // ── no banco: um torneio, um lançamento por conta, 2 efetivos, saldo = livro ──
    expect(await noBanco("select humanos, humanos_efetivos, efetivos_ate_o_fim, reenvios_divergentes from king_private.torneios where id = $1", [linha.torneio_id]))
      .toEqual([{ humanos: 2, humanos_efetivos: 2, efetivos_ate_o_fim: 2, reenvios_divergentes: 0 }]);
    for (const [p, valor] of [[a, linha.xp_delta], [b, doBeto.xp_delta]] as const) {
      expect(await lancamentos(p.id)).toHaveLength(1);
      expect(await noBanco("select xp_total from public.progresso where player_id = $1", [p.id])).toEqual([{ xp_total: valor }]);
    }
  } finally { await a.fechar(); await b.fechar(); }
});

test("LIGADA, segunda conta sem participação: categoria de 1 humano; ela recebe ZERO e a tela não mostra nada", async ({ browser }, info) => {
  const a = await pessoa(browser, info.project.use.viewport!);
  const b = await pessoa(browser, info.project.use.viewport!);
  try {
    await lobby(a, b, true, (x) => [x.id]);
    await ateOPodio([a.page, b.page]);
    await expect.poll(() => lancamentos(b.id), { timeout: 20_000 }).toHaveLength(1);
    const [doA] = await lancamentos(a.id);
    expect([330, 286, 253, 220, 176, 110]).toContain(doA.xp_delta); // tabela do 16 com 1 humano
    expect((await lancamentos(b.id))[0].xp_delta).toBe(0);
    await expect(a.page.locator(".tn-conquista .xpc-ganho")).toHaveText(`+${doA.xp_delta} XP`, { timeout: 20_000 });
    // o crédito zero foi LIDO (a pendência saiu) — e mesmo assim nada aparece
    await expect.poll(() => pendencias(b.page), { timeout: 20_000 }).toBe("[]");
    await b.page.waitForTimeout(5_000);
    await expect(b.page.locator(".xpc")).toHaveCount(0);
    expect(await b.page.locator(".tn-conquista").innerText()).not.toMatch(/\bXP\b/);
  } finally { await a.fechar(); await b.fechar(); }
});

test("DESLIGADA (o estado de hoje): nenhum crédito, nenhum id, nenhuma consulta, nenhuma pendência e nada na tela", async ({ browser }, info) => {
  const a = await pessoa(browser, info.project.use.viewport!);
  const b = await pessoa(browser, info.project.use.viewport!);
  try {
    await lobby(a, b, false, (x, y) => [x.id, y.id]);
    await ateOPodio([a.page, b.page]);
    await a.page.waitForTimeout(6_000);
    expect(await creditosEnviados()).toBe(0);
    for (const p of [a, b]) {
      expect(await lancamentos(p.id)).toEqual([]);
      expect(p.consultas.filter((c) => c.includes("torneio_id"))).toEqual([]);
      expect(await pendencias(p.page)).toBeNull();
      await expect(p.page.locator(".xpc")).toHaveCount(0);
    }
  } finally { await a.fechar(); await b.fechar(); }
});
