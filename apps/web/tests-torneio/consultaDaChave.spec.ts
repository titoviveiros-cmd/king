/**
 * CONSULTAR A CHAVE DURANTE A PARTIDA — no navegador, com o servidor de jogo real deste commit.
 *
 * Dois amigos montam o torneio, cada um cai na própria mesa, e a anfitriã abre "🏆 Chave" no meio
 * da partida. O que só o navegador prova:
 *   • a Mesa NÃO é recriada (o mesmo nó do DOM antes e depois) e nenhum WebSocket abre ou fecha;
 *   • a partida segue andando por baixo — o servidor joga por ela no prazo, o relógio corre;
 *   • a chave muda ABERTA, quando o servidor encerra outra mesa;
 *   • Escape, "Voltar ao jogo" e o VOLTAR do aparelho fecham a consulta e devolvem a mesa intacta;
 *   • a queda e a volta da rede com a consulta aberta: a mesa se recupera sozinha;
 *   • nada de cartas na consulta; geometria em 667×375, 800×360, 852×393, 852×300 e 740×320.
 *
 * Cada teste roda num projeto só (cada um monta um torneio inteiro); as telas são fixadas no teste.
 */
import { test, expect, type Browser, type Page } from "@playwright/test";

let seq = 0;
const novaConta = () => `00000000-0000-4000-b000-${Date.now().toString(16).slice(-8)}${String(++seq).padStart(4, "0")}`;
const AVISO = "O tempo da partida continua enquanto você consulta a chave.";
const TELAS = [
  { width: 667, height: 375 }, { width: 800, height: 360 }, { width: 852, height: 393 },
  { width: 852, height: 300 }, { width: 740, height: 320 },
];

/**
 * Uma pessoa = um contexto com a própria conta. `derrubar()` simula a QUEDA DA REDE: cada socket
 * aberto do aparelho é fechado com 4010 — o "pode tentar de novo" do Colyseus, o código com que o
 * SDK trata uma queda (`onDrop` → reconexão automática) e o servidor guarda o lugar. O `setOffline`
 * do navegador não derruba um WebSocket já aberto, e um proxy do Playwright no meio trava a conexão.
 */
async function pessoa(browser: Browser, viewport: { width: number; height: number }) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  await ctx.addInitScript((s) => {
    try {
      localStorage.setItem("king:e2e-sub", s);
      localStorage.setItem("king.audio", JSON.stringify({ music: false, sfx: false, haptics: false, musicVol: 0, sfxVol: 0 }));
      localStorage.setItem("king:tutorial", JSON.stringify({ iniciado: true, concluido: true, passo: 0 }));
    } catch { /* sem storage */ }
    // só ANOTA os sockets que o jogo abre — o comportamento é o do WebSocket do navegador
    const Original = window.WebSocket;
    const abertos: WebSocket[] = [];
    (window as unknown as { __socketsDoTeste: WebSocket[] }).__socketsDoTeste = abertos;
    window.WebSocket = class extends Original {
      constructor(url: string | URL, protocolos?: string | string[]) { super(url, protocolos); abertos.push(this); }
    };
  }, novaConta());
  const page = await ctx.newPage();
  const derrubar = () => page.evaluate(() => {
    const abertos = (window as unknown as { __socketsDoTeste: WebSocket[] }).__socketsDoTeste;
    let n = 0;
    for (const s of abertos) if (s.readyState === WebSocket.OPEN) { s.close(4010, "queda simulada"); n++; }
    return n;
  });
  return { ctx, page, derrubar };
}

async function abrirTorneioOnline(page: Page, apelido: string, avatar: string): Promise<void> {
  await page.goto("/");
  await page.getByRole("button", { name: "Jogar com amigos" }).click();
  await page.locator(".hm-online input").first().fill(apelido);
  await page.getByRole("button", { name: /Mini-torneio online/ }).click();
  await page.locator(`.hm-avdialogo .sa-av[aria-label="${avatar}"]`).click();
  await expect(page.getByRole("heading", { name: "Mini-torneio online" })).toBeVisible({ timeout: 20_000 });
}

const CONVIDADOS = [["Beto", "Sapo"], ["Carla", "Leão"]] as const;

/** Ana cria o formato, os convidados entram pelo código, todos confirmam, ela inicia. Devolve com todos na mesa. */
async function torneioComTodosNaMesa(a: Page, outros: Page[], criar: RegExp): Promise<void> {
  await abrirTorneioOnline(a, "Ana", "Coruja");
  await a.getByRole("button", { name: criar }).click();
  const cod = a.locator(".tno-codigo-num");
  await expect(cod).toHaveText(/^\d{6}$/, { timeout: 20_000 });
  const codigo = (await cod.textContent())!.trim();
  for (const [i, p] of outros.entries()) {
    await abrirTorneioOnline(p, CONVIDADOS[i][0], CONVIDADOS[i][1]);
    await p.getByLabel("Código do torneio").fill(codigo);
    await p.getByRole("button", { name: "Entrar no torneio" }).click();
  }
  await expect(a.locator(".tno-inscrito")).toHaveCount(outros.length + 1, { timeout: 20_000 });
  for (const p of [a, ...outros]) await p.getByRole("button", { name: /Confirmar participação/ }).click();
  await expect(a.getByText(new RegExp(`${outros.length + 1}\\s*humanos confirmados`))).toBeVisible({ timeout: 10_000 });
  await a.getByRole("button", { name: /Iniciar torneio/ }).click();
  for (const p of [a, ...outros]) await expect(p.locator(".mesa")).toBeVisible({ timeout: 30_000 });
}

/** Marca o nó da Mesa e conta os WebSockets: se a Mesa for recriada ou a conexão trocar, aparece. */
async function vigiar(page: Page) {
  const ws = { abertos: 0, fechados: 0 };
  page.on("websocket", (s) => { ws.abertos++; s.on("close", () => { ws.fechados++; }); });
  await page.evaluate(() => { (document.querySelector(".mesa") as unknown as { __consulta: number }).__consulta = 1; });
  return {
    ws,
    mesmaMesa: () => page.evaluate(() => (document.querySelector(".mesa") as unknown as { __consulta?: number } | null)?.__consulta === 1),
  };
}

/** Uma impressão do andamento da partida por baixo: cartas na mão, vaza, placar e relógio. */
const andamento = (page: Page) => page.evaluate(() => [
  document.querySelectorAll(".mesa .hand .card").length,
  document.querySelector(".mesa .hud")?.textContent ?? "",
  document.querySelectorAll(".mesa .trick .card").length,
  [...document.querySelectorAll(".mesa .pt")].map((e) => e.textContent).join("|"),
  document.querySelector(".mprelogio")?.textContent ?? "",
].join("#"));

/**
 * O 🏆 não encosta em nada da Mesa — HUD, trunfo, adversários, relógio, o próprio card, leque, vaza
 * e os outros botões do topo — e a fileira do topo é exatamente a mesma com e sem ele.
 */
async function semColisao(page: Page, rotulo: string) {
  const r = await page.evaluate(() => {
    const caixa = (e: Element) => e.getBoundingClientRect();
    const toca = (x: DOMRect, y: DOMRect) => x.width > 0 && y.width > 0 && x.left < y.right - 0.5 && y.left < x.right - 0.5 && x.top < y.bottom - 0.5 && y.top < x.bottom - 0.5;
    const chave = document.querySelector<HTMLElement>(".topchave")!;
    const c = caixa(chave);
    const alvos = [".hud", ".trumpslot", ".opp", ".mprelogio", ".youtag", ".hand .card", ".trick .card", ".mpconexao", ".topbtn button:not(.topchave)"];
    const colisoes: string[] = [];
    for (const sel of alvos) for (const e of document.querySelectorAll(sel)) if (toca(c, caixa(e))) colisoes.push(sel);
    const fileira = () => { const b = caixa(document.querySelector(".topbtn")!); return [b.left, b.top, b.right, b.bottom].map(Math.round).join(","); };
    const com = fileira();
    chave.style.display = "none";
    const sem = fileira();
    chave.style.display = "";
    // O PIOR NOME, e não o sorteado: o card de cima pode ir até 66vw (centro + max-width 32vw / 2).
    // Onde as alturas se cruzam, o 🏆 tem de começar depois disso — com folga de 4px.
    const cima = caixa(document.querySelector(".opp.top")!);
    const cruzaNaAltura = c.top < cima.bottom && cima.top < c.bottom;
    return {
      dentro: c.left >= 0 && c.top >= 0 && c.right <= innerWidth && c.bottom <= innerHeight,
      lateral: document.documentElement.scrollWidth > innerWidth,
      fileiraIntacta: com === sem,
      piorNomeDeCima: !cruzaNaAltura || c.left >= innerWidth * 0.66 + 4,
      colisoes,
    };
  });
  expect(r, rotulo).toEqual({ dentro: true, lateral: false, fileiraIntacta: true, piorNomeDeCima: true, colisoes: [] });
}

async function painelNaTela(page: Page, rotulo: string) {
  const r = await page.evaluate(() => {
    const dentro = (e: Element | null) => {
      if (!e) return false;
      const b = e.getBoundingClientRect();
      return b.left >= -0.5 && b.top >= -0.5 && b.right <= innerWidth + 0.5 && b.bottom <= innerHeight + 0.5;
    };
    const voltar = [...document.querySelectorAll(".tno-consulta button")].find((x) => x.textContent === "Voltar ao jogo") ?? null;
    return {
      painel: dentro(document.querySelector(".tno-consulta")),
      voltar: dentro(voltar),
      aviso: dentro(document.querySelector(".tno-consulta-aviso")),
      lateral: document.documentElement.scrollWidth > innerWidth,
    };
  });
  expect(r, rotulo).toEqual({ painel: true, voltar: true, aviso: true, lateral: false });
}

test("mini-torneio (16): consultar a chave no meio da partida, sem sair dela", async ({ browser }, info) => {
  test.skip(info.project.name !== "800x360", "monta um torneio inteiro: um projeto basta (as telas são fixadas no teste)");
  const a = await pessoa(browser, { width: 800, height: 360 });
  const b = await pessoa(browser, { width: 800, height: 360 });
  const c = await pessoa(browser, { width: 800, height: 360 });
  try {
    await torneioComTodosNaMesa(a.page, [b.page, c.page], /Criar Mini-torneio online/);
    const p = a.page;
    const v = await vigiar(p);
    const botao = p.getByRole("button", { name: "Consultar chave do torneio" });
    await expect(botao).toBeVisible();

    // ── abre: a chave inteira, o aviso, a minha mesa em destaque, nada de cartas ──
    await botao.click();
    const painel = p.getByRole("dialog", { name: /Chave do mini-torneio/ });
    await expect(painel).toBeVisible();
    await expect(painel.locator(".tno-consulta-aviso")).toHaveText(AVISO);
    await expect(painel.locator(".tn-col")).toHaveCount(3);
    await expect(painel.locator(".tn-col").first().locator(".tn-mesa")).toHaveCount(4);
    await expect(painel.locator(".tno-mesa-agora")).toHaveCount(1);
    await expect(painel.locator(".tno-mesa-agora .tn-linha.tn-eu")).toContainText("Ana");
    await expect(painel.locator(".card")).toHaveCount(0);
    await expect(painel.getByRole("button", { name: "Voltar ao jogo" })).toBeFocused();

    // ── a partida anda por baixo: o servidor joga pela Ana no prazo dela ──
    const antes = await andamento(p);
    await expect.poll(() => andamento(p), { timeout: 20_000, message: "a partida parou durante a consulta" }).not.toBe(antes);

    // ── a chave muda ABERTA: Beto e Carla saem das próprias mesas, o servidor as termina por eles,
    //    e a Ana vê isso acontecer sem fechar a consulta. (O sorteio pode pôr um deles na mesa da
    //    Ana; com dois convidados, ao menos uma mesa de outro humano quase sempre existe.) ──
    const mesasDeOutros = painel.locator(".tn-col").first().locator(".tn-mesa:not(.tno-mesa-agora)", { hasText: /Beto|Carla/ });
    const alvos = await mesasDeOutros.count();
    console.log(`[consulta] mesas de outros humanos fora da mesa da Ana: ${alvos}`);
    const mesaDaAna = (await painel.locator(".tno-mesa-agora").textContent()) ?? "";
    for (const [i, outro] of [b.page, c.page].entries()) {
      // quem está na mesa da Ana fica nela: sair dali não muda nada na chave
      if (!mesaDaAna.includes(CONVIDADOS[i][0])) {
        // 27/11/2026: o "Sair" no meio da partida abre o painel; "Ausentar-me" = o servidor joga por ele
        await outro.locator(".mesa .btn.ghost", { hasText: "Sair" }).click();
        await outro.getByRole("button", { name: "Ausentar-me (volto em até 5 min)" }).click();
      }
    }
    if (alvos > 0) {
      await expect(mesasDeOutros.locator(".tno-mesa-encerrada").first(), "a chave não acompanhou o servidor com a consulta aberta")
        .toBeVisible({ timeout: 120_000 });
      await expect(mesasDeOutros.filter({ has: p.locator(".tno-mesa-encerrada") }).first().locator(".tn-pts")).toHaveCount(4);
    } else {
      test.info().annotations.push({ type: "nota", description: "Beto e Carla caíram na mesa da Ana: atualização ao vivo não exercitada nesta rodada" });
    }

    // ── o teclado é da consulta: setas e Enter não chegam ao leque por baixo ──
    await p.keyboard.press("ArrowRight");
    await p.keyboard.press("ArrowRight");
    await expect(p.locator(".mesa .hand .card.sel")).toHaveCount(0);

    // ── Escape fecha, o foco volta para o 🏆, a mesa é a mesma e a conexão também ──
    await p.keyboard.press("Escape");
    await expect(painel).toHaveCount(0);
    await expect(botao).toBeFocused();
    expect(await v.mesmaMesa(), "a Mesa foi recriada").toBe(true);
    expect(v.ws, "a consulta mexeu na conexão").toEqual({ abertos: 0, fechados: 0 });

    // ── "Voltar ao jogo" fecha do mesmo jeito ──
    await botao.click();
    await p.getByRole("button", { name: "Voltar ao jogo" }).click();
    await expect(painel).toHaveCount(0);
    expect(await v.mesmaMesa()).toBe(true);

    // ── o VOLTAR do aparelho fecha a consulta e NÃO sai da mesa; o próximo VOLTAR segue valendo para a mesa ──
    await botao.click();
    await expect(painel).toBeVisible();
    await p.evaluate(() => history.back());
    await expect(painel).toHaveCount(0);
    await expect(p.locator(".mesa")).toBeVisible();
    expect(await v.mesmaMesa(), "o VOLTAR com a consulta aberta saiu da mesa").toBe(true);
    expect(await p.evaluate(() => (history.state as { king?: string } | null)?.king)).toBe("mesa");
    expect(v.ws).toEqual({ abertos: 0, fechados: 0 });

    // ── geometria: o 🏆 nas cinco telas, sem encostar em nada; o painel inteiro na tela, saída à vista ──
    for (const tela of TELAS) {
      await p.setViewportSize(tela);
      await p.waitForTimeout(250);
      await semColisao(p, `${tela.width}×${tela.height}: 🏆 no topo`);
      await p.screenshot({ path: info.outputPath(`mesa-${tela.width}x${tela.height}.png`) });
      await botao.click();
      await expect(painel).toBeVisible();
      await painelNaTela(p, `${tela.width}×${tela.height}: consulta`);
      await p.screenshot({ path: info.outputPath(`consulta-${tela.width}x${tela.height}.png`) });
      await p.keyboard.press("Escape");
      await expect(painel).toHaveCount(0);
    }
    await p.setViewportSize({ width: 800, height: 360 });

    // ── a rede cai com a consulta aberta e volta: a mesa se recupera sozinha, a consulta segue de pé ──
    await botao.click();
    await expect(painel).toBeVisible();
    const socketsAntes = v.ws.abertos;
    expect(await a.derrubar(), "nenhum socket aberto para derrubar").toBeGreaterThan(0);
    // a queda foi de verdade: o SDK abriu sockets NOVOS sozinho (a mesa e o torneio voltaram)
    await expect.poll(() => v.ws.abertos, { timeout: 30_000, message: "o aparelho não reconectou depois da queda" }).toBeGreaterThan(socketsAntes);
    await expect(p.locator(".mpconexao")).toHaveCount(0, { timeout: 45_000 });
    await expect(painel).toBeVisible();
    expect(await v.mesmaMesa(), "a reconexão com a consulta aberta recriou a Mesa").toBe(true);
    await p.getByRole("button", { name: "Voltar ao jogo" }).click();
    await expect(p.locator(".mesa")).toBeVisible();
    const depois = await andamento(p);
    await expect.poll(() => andamento(p), { timeout: 20_000, message: "a partida não andou depois da reconexão" }).not.toBe(depois);
  } finally {
    await a.ctx.close();
    await b.ctx.close();
    await c.ctx.close();
  }
});

test("Copa Completa (32): a consulta mostra as quatro fases e as quinze mesas", async ({ browser }, info) => {
  test.skip(info.project.name !== "852x393", "monta um torneio inteiro: um projeto basta");
  const a = await pessoa(browser, { width: 852, height: 393 });
  const b = await pessoa(browser, { width: 852, height: 393 });
  try {
    await torneioComTodosNaMesa(a.page, [b.page], /Criar Copa Completa online/);
    const p = a.page;
    const v = await vigiar(p);
    await p.getByRole("button", { name: "Consultar chave do torneio" }).click();
    const painel = p.getByRole("dialog", { name: /Chave da Copa Completa/ });
    await expect(painel).toBeVisible();
    await expect(painel.locator(".tn-col-titulo")).toHaveText(["Mesas iniciais", "Quartas de final", "Semifinal", "Final"]);
    await expect(painel.locator(".tn-mesa")).toHaveCount(15);
    await expect(painel.locator(".tn-col").first().locator(".tn-linha")).toHaveCount(32);
    await expect(painel.locator(".tno-mesa-agora")).toHaveCount(1);
    await expect(painel.locator(".card")).toHaveCount(0);
    // a chave de 32 não cabe inteira: rola POR DENTRO, nunca a página
    const rolagem = await painel.locator(".tn-chave").evaluate((c) => ({
      interna: c.scrollHeight > c.clientHeight || c.scrollWidth > c.clientWidth,
      pagina: document.documentElement.scrollWidth > innerWidth,
    }));
    expect(rolagem).toEqual({ interna: true, pagina: false });
    await painelNaTela(p, "852×393: Copa Completa");
    await p.getByRole("button", { name: "Voltar ao jogo" }).click();
    await expect(painel).toHaveCount(0);
    expect(await v.mesmaMesa()).toBe(true);
    expect(v.ws).toEqual({ abertos: 0, fechados: 0 });
  } finally {
    await a.ctx.close();
    await b.ctx.close();
  }
});

test("fora do torneio online não há 🏆: a partida solo continua como sempre", async ({ page }, info) => {
  test.skip(info.project.name !== "667x375", "um projeto basta");
  await page.addInitScript(() => {
    try {
      localStorage.setItem("king.audio", JSON.stringify({ music: false, sfx: false, haptics: false, musicVol: 0, sfxVol: 0 }));
      localStorage.setItem("king:tutorial", JSON.stringify({ iniciado: true, concluido: true, passo: 0 }));
    } catch { /* sem storage */ }
  });
  await page.goto("/");
  await page.getByRole("button", { name: /Jogar agora/ }).click();
  const bicho = page.locator(".hm-avdialogo .sa-av").first();
  if (await bicho.isVisible().catch(() => false)) await bicho.click();
  await expect(page.locator(".mesa")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator(".topbtn")).toBeVisible();
  await expect(page.locator(".topchave")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Consultar chave do torneio" })).toHaveCount(0);
});
