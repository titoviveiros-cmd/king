/**
 * DUAS ABAS DA MESMA CONTA, DE VERDADE (30/11/2026) — o único teste do XP em que um navegador real é a prova honesta:
 * as travas do navegador (Web Locks) e o armazenamento valem entre ABAS REAIS do mesmo aparelho (o mesmo contexto).
 *
 * A conta tem um crédito de torneio oficial (gravado pelo PostgreSQL real, com a migration real) e o id dele
 * pendente neste aparelho. As DUAS abas abrem a Home ao mesmo tempo e leem o crédito; a resposta é atrasada de
 * propósito para as duas terem lido ANTES de qualquer uma reservar a celebração. O que precisa ser verdade:
 *   • o XP mostrado é o do servidor (`+330 XP`) — nenhuma aba inventa número;
 *   • o painel do XP aparece em UMA aba só (a outra não repete);
 *   • nenhuma aba escreveu nada: um lançamento, saldo = 330.
 * A parte que não depende de navegador (o hook real, o leitor real, RLS, troca de conta) está em
 * src/game/saidasEContas.test.tsx.
 */
import { test, expect, type Page } from "@playwright/test";
import pg from "pg";
import { randomUUID } from "node:crypto";
import type { StackDoXp } from "./stack.js";

const HOST = "https://abcdefghijklmnopqrst.supabase.co";
const SESSAO = "sb-abcdefghijklmnopqrst-auth-token";
const PENDENTES = "king:xp:torneios-pendentes";
const stack = (): StackDoXp => JSON.parse(process.env.KING_E2E_XP_TORNEIO ?? "null");

async function noBanco<T extends pg.QueryResultRow>(sql: string, valores: unknown[]): Promise<T[]> {
  const c = new pg.Client({ connectionString: stack().banco });
  await c.connect();
  try { return (await c.query<T>(sql, valores)).rows; } finally { await c.end(); }
}

test("DUAS ABAS na Home com o MESMO crédito pendente: o painel do XP aparece em UMA só, com o valor do servidor, sem escrever nada", async ({ browser }, info) => {
  const ctx = await browser.newContext({ viewport: info.project.use.viewport!, deviceScaleFactor: 1 });
  const consultas: string[] = [];
  await ctx.route(`${HOST}/**`, async (route) => {
    const u = new URL(route.request().url());
    const doCredito = u.search.includes("torneio_id");
    if (doCredito) await new Promise((r) => setTimeout(r, 2_500)); // as duas abas leem ANTES de qualquer uma reservar
    const r = await route.fetch({ url: `${stack().supabase}${u.pathname}${u.search}` });
    consultas.push(`${u.pathname}${u.search} ${r.status()}`);
    await route.fulfill({ response: r });
  });
  await ctx.addInitScript(() => {
    localStorage.setItem("king.audio", JSON.stringify({ music: false, sfx: false, haptics: false, musicVol: 0, sfxVol: 0 }));
    localStorage.setItem("king:tutorial", JSON.stringify({ iniciado: true, concluido: true, passo: 0 }));
  });
  try {
    // ── o "aparelho": uma sessão (convidado) criada pelo próprio app, como sempre ──
    const inicial: Page = await ctx.newPage();
    await inicial.goto("/");
    await inicial.getByRole("button", { name: "Jogar com amigos" }).click();
    await inicial.locator(".hm-online input").first().fill("Ana");
    await inicial.getByRole("button", { name: /Mini-torneio online/ }).click();
    await inicial.locator('.hm-avdialogo .sa-av[aria-label="Coruja"]').click();
    await expect(inicial.getByRole("heading", { name: "Mini-torneio online" })).toBeVisible({ timeout: 20_000 });
    await inicial.getByRole("button", { name: /Criar Mini-torneio online/ }).click(); // é aqui que o app cria a sessão
    await expect(inicial.locator(".tno-codigo-num")).toHaveText(/^[0-9]{6}$/, { timeout: 20_000 });
    const idDaSessao = () => inicial.evaluate((k) => (JSON.parse(localStorage.getItem(k) ?? "null") as { user?: { id?: string } } | null)?.user?.id ?? "", SESSAO);
    await expect.poll(idDaSessao, { timeout: 10_000 }).toMatch(/^[0-9a-f-]{36}$/);
    const id = await idDaSessao();

    // ── o crédito OFICIAL (um humano que ganhou o mini-torneio: 330 XP), gravado pela função real do banco ──
    const torneio = randomUUID();
    const mesas = [0, 1, 2].map((fase) => ({ fase, posicao: 1, participou: true }));
    const contas = [{ player_id: id, abandonou: false, mesas }];
    const [credito] = await noBanco<{ xp_delta: number }>(
      "select xp_delta from king_private.creditar_torneio_v1($1::uuid, 'mini16', 1::smallint, $2::timestamptz, $3::jsonb)",
      [torneio, new Date(Date.now() - 60_000).toISOString(), JSON.stringify(contas)]);
    expect(credito.xp_delta).toBe(330);
    // …e o id pendente neste aparelho (como o pódio/ a Home de quem saiu antes do fim o deixariam)
    await inicial.evaluate(([k, t]) => localStorage.setItem(k, JSON.stringify([{ matchId: t, em: Date.now() }])), [PENDENTES, torneio] as const);
    await inicial.close();
    consultas.length = 0;

    // ── duas abas, ao mesmo tempo ──
    const [a, b] = [await ctx.newPage(), await ctx.newPage()];
    await Promise.all([a.goto("/"), b.goto("/")]);
    await expect.poll(() => consultas.filter((c) => c.includes("torneio_id")).length, { timeout: 30_000 }).toBeGreaterThanOrEqual(2); // as duas leram
    const paineis = async () => (await a.locator(".xpc-scrim").count()) + (await b.locator(".xpc-scrim").count());
    await expect.poll(paineis, { timeout: 20_000 }).toBeGreaterThanOrEqual(1);
    await a.waitForTimeout(3_500); // tempo de a outra aba repetir, se repetisse
    expect(await paineis(), "o painel do XP em mais de uma aba").toBe(1);
    const aba = (await a.locator(".xpc-scrim").count()) === 1 ? a : b;
    await expect(aba.locator(".xpc-scrim .xpc-ganho")).toHaveText("+330 XP");   // o número do servidor
    await expect(aba.locator(".xpc-scrim .xpc-origem")).toHaveText("Do seu último torneio online");

    // ── nenhuma aba escreveu nada: um lançamento, saldo = 330 ──
    expect(await noBanco("select xp_delta from public.xp_eventos where player_id = $1", [id])).toEqual([{ xp_delta: 330 }]);
    expect(await noBanco("select xp_total from public.progresso where player_id = $1", [id])).toEqual([{ xp_total: 330 }]);
  } finally { await ctx.close(); }
});
