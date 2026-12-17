/**
 * A TELA RANKING, pelo caminho real — SDK do Supabase, sessão guardada, RPC `ranking_xp_v2` (reserva: `ranking_xp`)
 * — contra um projeto FICTÍCIO cuja rede é interceptada aqui. Nenhum byte sai para a internet.
 *
 * v2 (08/12/2026): abas Online / Neste aparelho / Meus recordes + seletor de período; evolução real (↑/↓/=/—) e
 * recordes por modalidade da conta; ranking deste aparelho (XP local semeado no armazenamento); reserva na v1
 * quando a v2 não existe; a evolução na tela de recompensa pela simulação `?demo-xp`.
 *
 * Prova, em cada tamanho do config (568×320, 667×375, 852×393, 320×568, 393×852, e toque):
 *   - o atalho "🏅 Ranking" da Home abre a tela; Semanal, Mensal e Histórico vêm da RPC, UMA leitura por aba;
 *   - pódio em ouro/prata/bronze com coroa no 1º; a linha fixa do próprio jogador fora do topo, com "faltam";
 *   - a aba "Meus recordes" é a tela 🏆 (Top 3 deste aparelho), separada das abas de XP;
 *   - cabe na tela: cartão dentro da viewport, sem rolagem lateral, Voltar e a própria linha à vista, a lista rola;
 *   - estados: sem conta (nenhum pedido), indisponível (com "Tentar de novo"), vazio ("seja o primeiro");
 *   - demonstração (`?demo-ranking`) com a faixa DEMONSTRAÇÃO e nenhum pedido ao banco;
 *   - reduced-motion desliga as animações; em retrato num aparelho de toque, o "Gire o aparelho" cobre tudo.
 */
import { expect, test, type Page } from "@playwright/test";

const REF = "abcdefghijklmnopqrst";
const HOST = `https://${REF}.supabase.co`;
const CHAVE_DA_SESSAO = `sb-${REF}-auth-token`;
const UID = "11111111-1111-4111-8111-111111111111";
const SHOTS = process.env.KING_SHOTS;

const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
function sessaoGuardada() {
  const agora = Math.floor(Date.now() / 1000);
  const jwt = [b64url({ alg: "HS256", typ: "JWT" }), b64url({ sub: UID, role: "authenticated", aud: "authenticated", exp: agora + 3600, is_anonymous: true }), "assinatura-ficticia"].join(".");
  return { access_token: jwt, refresh_token: "ficticio", token_type: "bearer", expires_in: 3600, expires_at: agora + 3600,
    user: { id: UID, aud: "authenticated", role: "authenticated", is_anonymous: true, app_metadata: {}, user_metadata: {} } };
}
const PROGRESSO = { player_id: UID, xp_total: 1500, nivel: 7, xp_no_nivel: 150, xp_do_nivel: 400,
  sequencia_atual: 2, sequencia_recorde: 6, sequencia_hoje: true, sequencia_ultimo_dia: "2026-12-07", sequencia_partida: null };

/** Respostas no formato EXATO da RPC (o que `king_private.ranking_xp_em` devolve), sem identificador nenhum. */
const NOMES = ["Mariana", "Tio Zé", null, "Lu", "Rafa", "Bia", "Caio", "Duda", "Edu", "Fê", "Gabi", "Hugo"];
const AV = ["dragao", "fenix", "leao-imperial", "unicornio", "tucano", "macaco", "raposa", "sapo", "panda", "coruja", "leao", null];
const NIV = [26, 23, 20, 14, 11, 8, 5, 4, 3, 2, 1, 1];
function resposta(periodo: string, { vazio = false, v1 = false } = {}) {
  const base = periodo === "semanal" ? 900 : periodo === "mensal" ? 3_400 : 18_000;
  const topo = vazio ? [] : NOMES.map((nome, i) => ({ posicao: i + 1, nome, avatar: AV[i], nivel: NIV[i], xp: base - i * Math.round(base / 14) }));
  const bordas = periodo === "semanal" ? ["2026-12-07T03:00:00+00:00", "2026-12-14T03:00:00+00:00"]
    : periodo === "mensal" ? ["2026-12-01T03:00:00+00:00", "2027-01-01T03:00:00+00:00"] : [null, null];
  return {
    periodo, inicio: bordas[0], fim: bordas[1], limite: 50, total: vazio ? 0 : 31, topo,
    eu: {
      ...(vazio ? { posicao: null, nome: "Tito", avatar: "raposa", nivel: 7, xp: 0, faltam: null, no_topo: false }
        : { posicao: 23, nome: "Tito", avatar: "raposa", nivel: 7, xp: Math.round(base / 9), faltam: 12, no_topo: false }),
      // v2: a evolução REAL (um estado por período) e os recordes por modalidade da conta
      ...(v1 ? {} : {
        evolucao: vazio ? null : periodo === "semanal" ? { antes: 27, agora: 23, subiu: 4 } : periodo === "mensal" ? { antes: 21, agora: 23, subiu: -2 } : { antes: null, agora: 23, subiu: null },
        recordes: vazio ? [] : [
          { modalidade: "tradicional_online", lancamentos: 4, melhor_xp: 150, xp: 470, melhor_posicao: 1 },
          { modalidade: "torneio_online_32", lancamentos: 3, melhor_xp: 248, xp: 402, melhor_posicao: 1 },
          { modalidade: "tradicional_individual", lancamentos: 2, melhor_xp: 75, xp: 128, melhor_posicao: 2 },
        ],
      }),
    },
  };
}

/** O XP LOCAL deste aparelho (formato de `game/xpLocal.ts`, v1), por conta: semeado para a aba "Neste aparelho". */
function xpLocalSemeado(agora: number) {
  const l = (id: string, modalidade: string, fase: string, posicao: number, pontos: number, base: number, cl: number, de: number, fa: number, minutosAtras: number, xpAntes: number) =>
    ({ id, modalidade, fase, posicao, pontos, base, bonusClassificacao: cl, bonusDesempenho: de, bonusFase: fa, total: base + cl + de + fa, xpAntes, visto: true, em: agora - minutosAtras * 60_000 });
  const lancamentos = [
    l("individual:a", "tradicional_individual", "inicial", 1, 420, 50, 25, 6, 0, 40, 0),
    l("individual:b", "tradicional_individual", "inicial", 3, -150, 50, 8, -2, 0, 30, 81),
    l("torneio:copa16:1:m1", "torneio_individual_16", "semifinal", 2, 120, 55, 17, 2, 21, 20, 137),
    l("torneio:copa32:9:m7", "torneio_individual_32", "final", 1, 650, 60, 30, 12, 51, 10, 232),
  ];
  return { v: 1, xpTotal: lancamentos.reduce((s, x) => s + x.total, 0), partidas: 4, ids: lancamentos.map((x) => x.id), lancamentos };
}

async function abrir(page: Page, { comConta = true, rpc = "ok", url = "/", local = false }: { comConta?: boolean; rpc?: "ok" | "erro" | "vazio" | "v1"; url?: string; local?: boolean } = {}) {
  const chamadas: string[] = [];
  if (local) {
    await page.addInitScript(([k, v]) => { localStorage.setItem(k as string, v as string); },
      [`king:xplocal:${UID}`, JSON.stringify(xpLocalSemeado(Date.now()))] as const);
  }
  await page.addInitScript(([k, v, comConta]) => {
    if (comConta) localStorage.setItem(k as string, v as string);
    localStorage.setItem("king:cosmeticos:celebrados", JSON.stringify({ "11111111-1111-4111-8111-111111111111":
      ["moldura-real", "mesa-vinho", "baralho-imperial", "reacao-fogo", "reacao-coroa", "moldura-rubi", "avatar-raposa", "avatar-macaco"] }));
    localStorage.setItem("king:recordes:solo", JSON.stringify({ v: 1, vistos: ["a"], top: [{ id: "a", pontos: 180, em: "2026-12-05T15:00:00Z" }] }));
  }, [CHAVE_DA_SESSAO, JSON.stringify(sessaoGuardada()), comConta] as const);
  await page.route(`${HOST}/**`, async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    chamadas.push(`${req.method()} ${u.pathname}${req.postData() ? " " + req.postData() : ""}`);
    const json = (status: number, body: unknown) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (u.pathname === "/rest/v1/meu_progresso") return json(200, [PROGRESSO]);
    if (u.pathname === "/rest/v1/cosmeticos_equipados") return json(200, []);
    if (u.pathname === "/rest/v1/rpc/ranking_xp_v2") {
      if (rpc === "erro") return json(500, { code: "XX000", message: "banco fora" });
      if (rpc === "v1") return json(404, { code: "PGRST202", message: "Could not find the function" });
      const corpo = JSON.parse(req.postData() ?? "{}") as { periodo: string };
      return json(200, resposta(corpo.periodo, { vazio: rpc === "vazio" }));
    }
    if (u.pathname === "/rest/v1/rpc/ranking_xp") {
      if (rpc === "erro") return json(404, { code: "PGRST202", message: "Could not find the function" });
      const corpo = JSON.parse(req.postData() ?? "{}") as { periodo: string };
      return json(200, resposta(corpo.periodo, { vazio: rpc === "vazio", v1: true }));
    }
    if (u.pathname === "/rest/v1/placares_online" || u.pathname === "/rest/v1/xp_eventos") return json(200, []);
    if (u.pathname === "/rest/v1/xp_por_nivel") return json(200, [{ xp: 1750 }]);
    return json(404, {});
  });
  await page.goto(url);
  return chamadas;
}
const tela = (page: Page) => page.locator(".ovcard.ranking");
const retratoDeToque = (nome: string) => nome === "393x852-toque";

/** Cabe na tela: cartão dentro da viewport, nada vaza para o lado, Voltar à vista, a linha fixa à vista. */
async function medir(page: Page) {
  return await page.evaluate(() => {
    const c = document.querySelector(".ovcard.ranking")!.getBoundingClientRect();
    const voltar = document.querySelector(".rk-fechar")!.getBoundingClientRect();
    const eu = document.querySelector(".rk-eu")?.getBoundingClientRect();
    const vazaLado = [...document.querySelectorAll(".rk-linha, .rk-eu, .rk-abas, .rk-periodo, .rk-periodos, .rk-modalidades")].filter((e) => e.scrollWidth > e.clientWidth + 1).length;
    const dentro = (r: DOMRect) => r.top >= -0.5 && r.bottom <= innerHeight + 0.5 && r.left >= -0.5 && r.right <= innerWidth + 0.5;
    return { cartao: dentro(c), voltar: dentro(voltar), eu: eu ? dentro(eu) : null, vazaLado, lado: document.documentElement.scrollWidth > innerWidth };
  });
}

test("Online — Semanal, Mensal e Histórico pela RPC v2: pódio, linha fixa com evolução, recordes, uma leitura por período, cabe", async ({ page }, ti) => {
  test.skip(ti.project.name.endsWith("toque") && ti.project.use.viewport!.width < ti.project.use.viewport!.height, "retrato de toque: ver o teste do RotateGate");
  const chamadas = await abrir(page);
  await expect(page.locator(".hm-ranking")).toBeVisible();
  await page.locator(".hm-ranking").click();
  await expect(tela(page)).toBeVisible();
  // SEMANAL
  await expect(tela(page).locator(".rk-lista .rk-linha")).toHaveCount(12);
  const linhas = tela(page).locator(".rk-lista .rk-linha");
  await expect(linhas.nth(0)).toHaveClass(/ouro/);
  await expect(linhas.nth(1)).toHaveClass(/prata/);
  await expect(linhas.nth(2)).toHaveClass(/bronze/);
  await expect(linhas.nth(0).locator(".rk-coroa")).toHaveCount(1);
  await expect(linhas.nth(2).locator(".rk-nome")).toHaveText("Jogador");
  await expect(linhas.nth(0).locator(".rk-nivel")).toHaveText("Nível 26");
  await expect(linhas.nth(0).locator(".rk-xp")).toHaveText("900 XP");
  await expect(tela(page).locator(".rk-periodo")).toContainText("07/12 a 13/12");
  await expect(tela(page).locator(".rk-eu .rk-pos")).toHaveText("23º");
  await expect(tela(page).locator(".rk-eu .rk-falta")).toHaveText("Faltam 12 XP para passar o 22º");
  await expect(tela(page).getByRole("tab", { name: "Online" })).toHaveAttribute("aria-selected", "true");
  await expect(tela(page).getByRole("radio", { name: "Semanal" })).toHaveAttribute("aria-checked", "true");
  await expect(tela(page).getByTestId("rk-evolucao")).toHaveText("↑4");
  await expect(tela(page).getByTestId("rk-evolucao")).toHaveAttribute("aria-label", /Subiu 4 posições desde antes do seu último crédito \(27º → 23º\)/);
  const m = await medir(page);
  expect(m, JSON.stringify(m)).toEqual({ cartao: true, voltar: true, eu: true, vazaLado: 0, lado: false });
  // a lista rola por dentro até o último
  await linhas.last().scrollIntoViewIfNeeded();
  await expect(linhas.last()).toBeInViewport();
  if (SHOTS) {
    await tela(page).locator(".rk-rolagem").evaluate((el) => { el.scrollTop = 0; });
    await page.screenshot({ path: `${SHOTS}/ranking-semanal-${ti.project.name}.png` });
  }
  // OS RECORDES POR MODALIDADE DA CONTA: no fim da rolagem, depois do topo
  const recordes = tela(page).getByTestId("rk-recordes-conta");
  await recordes.scrollIntoViewIfNeeded();
  await expect(recordes).toBeInViewport();
  await expect(recordes.locator("li")).toHaveCount(3);
  await expect(recordes.locator("li").nth(1)).toContainText("Torneio online 32");
  await expect(recordes.locator("li").nth(1)).toContainText("melhor 248 XP · 402 no total");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/ranking-recordes-da-conta-${ti.project.name}.png` });
  // MENSAL (caiu) e HISTÓRICO (sem base)
  await tela(page).getByRole("radio", { name: "Mensal" }).click();
  await expect(tela(page).locator(".rk-periodo")).toContainText("Dezembro de 2026");
  await expect(tela(page).locator(".rk-lista .rk-linha").first().locator(".rk-xp")).toHaveText("3.400 XP");
  await expect(tela(page).getByTestId("rk-evolucao")).toHaveText("↓2");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/ranking-mensal-caiu-${ti.project.name}.png` });
  await tela(page).getByRole("radio", { name: "Histórico" }).click();
  await expect(tela(page).locator(".rk-periodo")).toContainText("Desde o começo");
  await expect(tela(page).locator(".rk-lista .rk-linha").first().locator(".rk-xp")).toHaveText("18.000 XP");
  await expect(tela(page).getByTestId("rk-evolucao")).toHaveText("—");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/ranking-historico-${ti.project.name}.png` });
  // voltar ao Semanal NÃO relê
  await tela(page).getByRole("radio", { name: "Semanal" }).click();
  await expect(tela(page).locator(".rk-periodo")).toContainText("07/12 a 13/12");
  const rpcs = chamadas.filter((c) => c.includes("/rpc/ranking_xp"));
  expect(rpcs.map((c) => c.split(" ")[1])).toEqual(["/rest/v1/rpc/ranking_xp_v2", "/rest/v1/rpc/ranking_xp_v2", "/rest/v1/rpc/ranking_xp_v2"]);
  expect(rpcs.map((c) => JSON.parse(c.split(" ").slice(2).join(" ")))).toEqual([
    { periodo: "semanal", limite: 50 }, { periodo: "mensal", limite: 50 }, { periodo: "historico", limite: 50 }]);
  expect(chamadas.filter((c) => !c.startsWith("GET") && !c.includes("/rpc/ranking_xp"))).toEqual([]);
  // MEUS RECORDES: o conteúdo da tela 🏆, no grupo "Pontos"
  await tela(page).getByRole("tab", { name: "Meus recordes" }).click();
  await expect(tela(page).locator("[role=tabpanel].pontos .rec-top .rec-pontos").first()).toHaveText("+180 pts");
  await expect(tela(page).locator(".rec-nota").first()).toContainText("deste aparelho");
  const r = await medir(page);
  expect([r.cartao, r.voltar, r.lado]).toEqual([true, true, false]);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/ranking-recordes-${ti.project.name}.png` });
  await tela(page).getByRole("button", { name: "Voltar" }).click();
  await expect(tela(page)).toHaveCount(0);
});

test("NESTE APARELHO: os seus melhores resultados e o resumo por modalidade, só do XP local, sem rede", async ({ page }, ti) => {
  test.skip(retratoDeToque(ti.project.name), "retrato de toque");
  const chamadas = await abrir(page, { local: true });
  await page.locator(".hm-ranking").click();
  await expect(tela(page).locator(".rk-lista .rk-linha")).toHaveCount(12); // o Online carregou primeiro
  const antes = chamadas.length;
  await tela(page).getByRole("tab", { name: "Neste aparelho" }).click();
  const ap = tela(page).getByTestId("rk-aparelho");
  await expect(ap).toBeVisible();
  await expect(ap.locator(".rk-periodo")).toContainText("neste aparelho");
  await expect(ap.locator(".rk-melhores .rk-linha")).toHaveCount(4);
  await expect(ap.locator(".rk-melhores .rk-linha").first().locator(".rk-nome")).toHaveText("Copa Completa · Final");
  await expect(ap.locator(".rk-melhores .rk-linha").first().locator(".rk-xp")).toHaveText("153 XP");
  await expect(ap.locator(".rk-modalidades li")).toHaveCount(3);
  await expect(ap.getByTestId("rk-nota-aparelho")).toContainText("não vai para a conta, nem para o ranking online");
  await expect(ap.locator(".rk-rosto")).toHaveCount(0); // nenhum "jogador"
  const m = await medir(page);
  expect([m.cartao, m.voltar, m.vazaLado, m.lado]).toEqual([true, true, 0, false]);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/aparelho-semanal-${ti.project.name}.png` });
  await tela(page).getByRole("radio", { name: "Histórico" }).click();
  await expect(ap.locator(".rk-total")).toHaveText("4 partidas · 385 XP");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/aparelho-historico-${ti.project.name}.png` });
  // o histórico do Online não foi pedido por causa do aparelho: a aba local não usa rede
  expect(chamadas.slice(antes).filter((c) => !c.startsWith("GET"))).toEqual([]);
});

test("v2 AUSENTE no banco: cai na v1 — o ranking aparece, a evolução é '—' e não há recordes por modalidade", async ({ page }, ti) => {
  test.skip(ti.project.name !== "667x375" && ti.project.name !== "320x568", "dois tamanhos bastam");
  const chamadas = await abrir(page, { rpc: "v1" });
  await page.locator(".hm-ranking").click();
  await expect(tela(page).locator(".rk-lista .rk-linha")).toHaveCount(12);
  await expect(tela(page).getByTestId("rk-evolucao")).toHaveText("—");
  await expect(tela(page).getByTestId("rk-recordes-conta")).toHaveCount(0);
  expect(chamadas.filter((c) => c.includes("/rpc/")).map((c) => c.split(" ")[1])).toEqual(["/rest/v1/rpc/ranking_xp_v2", "/rest/v1/rpc/ranking_xp"]);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/v1-reserva-${ti.project.name}.png` });
});

test("RECOMPENSA (?demo-xp): a evolução no ranking aparece SÓ com dado — subiu, entrou, manteve; nunca no XP local", async ({ page }, ti) => {
  test.skip(retratoDeToque(ti.project.name), "retrato de toque");
  await page.goto("/?demo-xp");
  await expect(page.getByRole("dialog", { name: "Simulação da experiência de XP" })).toBeVisible();
  const fim = () => expect(page.locator('.rc-scrim[data-etapa="5"]')).toBeVisible({ timeout: 12_000 });
  await page.getByTestId("atalho-individual-1").click();
  await fim();
  await expect(page.getByTestId("rc-ranking")).toHaveCount(0); // XP local: nada de ranking
  await page.locator(".rc-continuar").click();
  await page.getByTestId("atalho-torneio-online-final").click();
  await fim();
  await expect(page.getByTestId("rc-ranking")).toHaveText("Ranking semanal: 14º → 9º ↑5");
  const vp = page.viewportSize()!;
  const caixa = (await page.locator(".rc-continuar").boundingBox())!;
  expect(caixa.y + caixa.height).toBeLessThanOrEqual(vp.height + 1);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/recompensa-subiu-${ti.project.name}.png` });
  await page.locator(".rc-continuar").click();
  for (const [estado, texto] of [["entrou", "Ranking semanal: entrou em 23º"], ["manteve", "Ranking semanal: manteve 4º"]] as const) {
    await page.getByTestId("demo-ranking-estado").selectOption(estado);
    await page.getByTestId("demo-disparar").click();
    await fim();
    await expect(page.getByTestId("rc-ranking")).toHaveText(texto);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/recompensa-${estado}-${ti.project.name}.png` });
    await page.locator(".rc-continuar").click();
  }
});

test("a Home com o atalho: os três atalhos numa linha só e nada vaza para o lado", async ({ page }, ti) => {
  test.skip(retratoDeToque(ti.project.name), "retrato de toque");
  await abrir(page);
  await expect(page.locator(".hm-ranking")).toBeVisible();
  const h = await page.evaluate(() => {
    const at = [...document.querySelectorAll(".hm-atalhos > button")].map((b) => b.getBoundingClientRect());
    return { tops: [...new Set(at.map((r) => Math.round(r.top)))].length, n: at.length, lado: document.documentElement.scrollWidth > innerWidth,
      dentro: at.every((r) => r.right <= innerWidth && r.left >= 0) };
  });
  expect(h.n).toBe(3);
  expect(h.lado).toBe(false);
  expect(h.dentro).toBe(true);
  if (ti.project.use.viewport!.width >= 568) expect(h.tops, "atalhos quebraram linha").toBe(1);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/home-atalho-${ti.project.name}.png` });
});

test("estados: sem conta (nenhum pedido), indisponível (Tentar de novo) e vazio (seja o primeiro)", async ({ page, context }, ti) => {
  test.skip(ti.project.name !== "667x375" && ti.project.name !== "320x568", "estados: dois tamanhos bastam");
  const semConta = await abrir(page, { comConta: false });
  await page.locator(".hm-ranking").click();
  await expect(tela(page).locator(".rk-aviso")).toContainText("partidas online");
  expect(semConta.filter((c) => c.includes("ranking_xp"))).toEqual([]);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/estado-sem-conta-${ti.project.name}.png` });

  const p2 = await context.newPage();
  const fora = await abrir(p2, { rpc: "erro" });
  await p2.locator(".hm-ranking").click();
  await expect(tela(p2).locator(".rk-aviso")).toHaveText("Ranking indisponível agora.");
  await expect(tela(p2).locator(".rk-lista")).toHaveCount(0);
  await tela(p2).getByRole("button", { name: "Tentar de novo" }).click();
  await expect(tela(p2).locator(".rk-aviso")).toHaveText("Ranking indisponível agora.");
  expect(fora.filter((c) => c.includes("ranking_xp"))).toHaveLength(2);
  if (SHOTS) await p2.screenshot({ path: `${SHOTS}/estado-indisponivel-${ti.project.name}.png` });

  const p3 = await context.newPage();
  await abrir(p3, { rpc: "vazio" });
  await p3.locator(".hm-ranking").click();
  await expect(tela(p3).locator(".rk-vazio")).toContainText("Seja o primeiro da semana");
  await expect(tela(p3).locator(".rk-eu .rk-falta")).toContainText("Sem XP nesta semana");
  if (SHOTS) await p3.screenshot({ path: `${SHOTS}/estado-vazio-${ti.project.name}.png` });
});

test("DEMONSTRAÇÃO (?demo-ranking, só no build de teste): faixa visível e NENHUM pedido ao banco", async ({ page }, ti) => {
  test.skip(retratoDeToque(ti.project.name), "retrato de toque");
  const chamadas = await abrir(page, { comConta: false, url: "/?demo-ranking" });
  await page.locator(".hm-ranking").click();
  await expect(tela(page).locator(".rk-demo")).toHaveText(/DEMONSTRAÇÃO/);
  await expect(tela(page).locator(".rk-lista .rk-linha").first().locator(".rk-nome")).toHaveText("Exemplo 1");
  await expect(tela(page).locator(".rk-eu .rk-falta")).toContainText("Faltam 15 XP");
  await expect(tela(page).getByTestId("rk-evolucao")).toHaveText("↑4");
  expect(chamadas.filter((c) => c.includes("ranking_xp"))).toEqual([]);
  const m = await medir(page);
  expect(m, JSON.stringify(m)).toEqual({ cartao: true, voltar: true, eu: true, vazaLado: 0, lado: false });
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/demonstracao-${ti.project.name}.png` });
  await tela(page).getByRole("tab", { name: "Neste aparelho" }).click();
  await expect(tela(page).locator(".rk-melhores .rk-linha")).toHaveCount(5);
  expect(chamadas.filter((c) => c.includes("ranking_xp"))).toEqual([]);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/demonstracao-aparelho-${ti.project.name}.png` });
});

test("reduced-motion: a coroa e o esqueleto ficam parados", async ({ browser }, ti) => {
  test.skip(ti.project.name !== "852x393", "um tamanho basta");
  const ctx = await browser.newContext({ viewport: { width: 852, height: 393 }, reducedMotion: "reduce" });
  const page = await ctx.newPage();
  await abrir(page);
  await page.locator(".hm-ranking").click();
  await expect(tela(page).locator(".rk-lista .rk-linha")).toHaveCount(12);
  expect(await tela(page).locator(".rk-linha.ouro .rk-coroa").evaluate((e) => getComputedStyle(e).animationName)).toBe("none");
  await ctx.close();
  const normal = await browser.newContext({ viewport: { width: 852, height: 393 } });
  const p2 = await normal.newPage();
  await abrir(p2);
  await p2.locator(".hm-ranking").click();
  expect(await tela(p2).locator(".rk-linha.ouro .rk-coroa").evaluate((e) => getComputedStyle(e).animationName)).toBe("rkCoroa");
  await normal.close();
});

test("retrato num aparelho de TOQUE: o 'Gire o aparelho' cobre a tela (o KING é deitado)", async ({ browser }, ti) => {
  test.skip(ti.project.name !== "852x393-toque", "um projeto basta");
  for (const [w, h] of [[320, 568], [393, 852]] as const) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true });
    const page = await ctx.newPage();
    await abrir(page);
    await expect(page.getByRole("alertdialog", { name: "Gire o aparelho" })).toBeVisible();
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/retrato-toque-${w}x${h}.png` });
    await ctx.close();
  }
});
