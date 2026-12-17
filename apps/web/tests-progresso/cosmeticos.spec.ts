/**
 * OS ITENS DA COROA NA HOME (Entregas B e C), pelo caminho real — SDK do Supabase, sessão guardada,
 * PostgREST — contra um projeto FICTÍCIO cuja rede é interceptada aqui. Nenhum byte sai para a
 * internet. O "banco" deste arquivo imita a regra da migração do catálogo: equipar abaixo do nível é
 * RECUSADO com 42501; moldura e baralho são UM por vez; as reações se somam; e o que fica gravado é o
 * que o próximo aparelho lê.
 *
 * Prova, nos viewports do projeto:
 *   - a vitrine diz bloqueado/desbloqueado/equipado pelo nível do BANCO, na curva combinada;
 *   - equipar e desequipar vão ao banco (UMA porta, `equipar_item`), e a recusa aparece e não muda nada;
 *   - "NOVO ITEM DESBLOQUEADO!" aparece UMA vez — recarregar a Home não repete;
 *   - cada um dos CINCO baralhos vale numa partida contra os bots, sem mudar o tamanho de nenhuma carta;
 *   - as mesas novas valem contra os bots; outro aparelho da mesma conta lê a mesma escolha;
 *   - a vitrine abre SEMPRE por "Itens e níveis": sem sessão, sem progresso ou sem a migração, mostra o catálogo
 *     com os níveis oficiais, diz o motivo, e não inventa nível, XP nem botão (30/11/2026);
 *   - sem a migração no banco, o card da Home é exatamente o de antes;
 *   - tudo cabe na tela, inclusive a 852×300, e com MOVIMENTO REDUZIDO nada anima.
 */
import { expect, test, type Browser, type Page } from "@playwright/test";
import { gap, insideViewport } from "../tests/helpers/geometry.js";

const REF = "abcdefghijklmnopqrst";
const HOST = `https://${REF}.supabase.co`;
const CHAVE_DA_SESSAO = `sb-${REF}-auth-token`;
const UID = "11111111-1111-4111-8111-111111111111";
/** O catálogo do banco (migração 20261119120000): nível de cada item. */
const NIVEIS: Record<string, number> = {
  "moldura-real": 2, "moldura-rubi": 7, "moldura-onix": 11, "moldura-diamante": 15, "moldura-esmeralda": 16,
  "baralho-imperial": 4, "baralho-safira": 9, "baralho-ouro-negro": 13, "baralho-rubi": 17, "baralho-marfim": 18,
  "reacao-fogo": 5, "reacao-coroa": 6, "reacao-caveira": 10, "reacao-aplauso": 14,
  "mesa-imperial": 1, "mesa-verde": 1, "mesa-vinho": 3, "mesa-azul": 8, "mesa-esmeralda": 10, "mesa-preta": 12,
};
/**
 * Os avatares desbloqueáveis (migração 20261202120000): entram na vitrine, mas não se equipam pelo banco. Desde 15/12/2026
 * (decisão definitiva do titular) Raposa, Macaco, Tucano e Unicórnio são LIVRES como os outros quatro bichos: saíram daqui.
 */
const AVATARES: Record<string, [string, number]> = {
  "avatar-leao-imperial": ["Leão Imperial", 20], "avatar-fenix": ["Fênix Dourada", 23], "avatar-dragao": ["Dragão Real", 26],
  // A coleção Royal (migração 20261214200000, 15/12/2026): onze personagens, todos por nível
  "avatar-escudeira": ["Escudeira", 2], "avatar-aprendiz": ["Aprendiz", 3], "avatar-princesa": ["Princesa", 5], "avatar-bobo": ["Bobo da Corte", 6],
  "avatar-principe": ["Príncipe", 8], "avatar-duquesa": ["Duquesa", 9], "avatar-valete": ["Valete de Espadas", 12], "avatar-mestre": ["Mestre do Baralho", 15],
  "avatar-rainha": ["Rainha de Copas", 18], "avatar-rei": ["Rei de Ouros", 21], "avatar-imperador": ["Imperador Royal", 30],
};
const TOTAL = 32; // os itens de nível: 18 de antes, os 3 bichos especiais e os 11 da coleção Royal (os 8 bichos regulares são livres)
/** Os oito bichos regulares, livres para todos desde 15/12/2026. */
const BICHOS_LIVRES = ["leao", "coruja", "panda", "sapo", "raposa", "macaco", "tucano", "unicornio"];
/** Desde 15/12/2026 os avatares aparecem na vitrine pelo SELETOR (duas coleções), não como cartões `.it-item`. */
const avatar = (page: Page, id: string) => vitrine(page).locator(`.sa-av[data-avatar="${id.replace(/^avatar-/, "")}"]`);
const ORDEM_DAS_REACOES = ["fogo", "coroa", "caveira", "aplauso"];
const BARALHOS = ["imperial", "safira", "ouro-negro", "rubi", "marfim"] as const;

const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
function sessaoGuardada() {
  const agora = Math.floor(Date.now() / 1000);
  const jwt = [b64url({ alg: "HS256", typ: "JWT" }), b64url({ sub: UID, role: "authenticated", aud: "authenticated", exp: agora + 3600, is_anonymous: true }), "assinatura-ficticia"].join(".");
  return { access_token: jwt, refresh_token: "ficticio", token_type: "bearer", expires_in: 3600, expires_at: agora + 3600,
    user: { id: UID, aud: "authenticated", role: "authenticated", is_anonymous: true, app_metadata: {}, user_metadata: {} } };
}
async function comSessao(page: Page) {
  await page.addInitScript(([k, v]) => { localStorage.setItem(k, v); }, [CHAVE_DA_SESSAO, JSON.stringify(sessaoGuardada())] as const);
}

/** A linha de `meu_progresso` para um nível. */
const progressoNo = (nivel: number) => ({ player_id: UID, xp_total: 25 * (nivel - 1) * (nivel + 2), nivel, xp_no_nivel: 0, xp_do_nivel: 50 * nivel + 50 });

interface Linha { moldura: string | null; baralho: string | null; reacoes: string[]; toalha: string }
const LINHA_PADRAO: Linha = { moldura: null, baralho: null, reacoes: [], toalha: "imperial" };

/** O "banco" compartilhado entre aparelhos do mesmo teste. */
interface Banco {
  nivel: number;
  /** `null` = a tabela não existe; `"antiga"` = só as partes 1–2 (sem as colunas do catálogo); `{}` = sem linha ainda. */
  linha: Partial<Linha> | null | "antiga";
  chamadas: string[];
  /** Força o banco a recusar o próximo equipar (cliente com vitrine desatualizada). */
  recusarProximo?: boolean;
}
const novoBanco = (nivel: number, linha: Banco["linha"] = {}): Banco => ({ nivel, linha, chamadas: [] });

async function supabaseFicticio(page: Page, banco: Banco) {
  await page.route(`${HOST}/**`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    banco.chamadas.push(`${req.method()} ${url.pathname}`);
    const json = (status: number, body: unknown) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (url.pathname === "/rest/v1/meu_progresso") return json(200, [{ ...progressoNo(banco.nivel), ...banco.progresso }]);
    if (url.pathname === "/rest/v1/cosmeticos_equipados") {
      if (!banco.linha) return json(404, { code: "42P01", message: "relation does not exist" });
      if (banco.linha === "antiga") return json(400, { code: "42703", message: "column cosmeticos_equipados.moldura does not exist" });
      return json(200, Object.keys(banco.linha).length === 0 ? [] : [{ ...LINHA_PADRAO, ...banco.linha }]);
    }
    if (url.pathname === "/rest/v1/rpc/equipar_item" && req.method() === "POST") {
      const { p_item, p_equipado } = JSON.parse(req.postData() ?? "{}") as { p_item: string; p_equipado: boolean };
      if (!(p_item in NIVEIS) || typeof p_equipado !== "boolean") return json(400, { code: "22023", message: "item fora do catálogo" });
      if (banco.recusarProximo || (p_equipado && banco.nivel < NIVEIS[p_item])) {
        banco.recusarProximo = false;
        return json(403, { code: "42501", message: "nível insuficiente" });
      }
      const l: Linha = { ...LINHA_PADRAO, ...(typeof banco.linha === "object" ? banco.linha : {}) };
      const [tipo, ...resto] = p_item.split("-");
      const v = resto.join("-");
      if (tipo === "moldura") l.moldura = p_equipado ? v : (l.moldura === v ? null : l.moldura);
      if (tipo === "baralho") l.baralho = p_equipado ? v : (l.baralho === v ? null : l.baralho);
      if (tipo === "mesa") l.toalha = p_equipado ? v : (l.toalha === v ? "imperial" : l.toalha);
      if (tipo === "reacao") l.reacoes = ORDEM_DAS_REACOES.filter((r) => (r === v ? p_equipado : l.reacoes.includes(r)));
      banco.linha = l;
      return json(200, [l]);
    }
    return json(404, {});
  });
}

const itensBtn = (page: Page) => page.locator(".pg-itens");
/** "Jogar agora", escolhendo um bicho se a Home pedir — o mesmo caminho de `iniciarPartidaLocal`. */
async function jogarContraOsBots(page: Page) {
  await page.getByRole("button", { name: /jogar agora/i }).click();
  // A partida anterior deste navegador ficou salva (29/11/2026): começar outra pede confirmação.
  const trocar = page.getByRole("button", { name: "Começar nova partida" });
  if (await trocar.count()) await trocar.click();
  const seletor = page.locator(".hm-avdialogo");
  if (await seletor.count()) {
    await seletor.locator(".sa-av").first().click();
    await expect(seletor).toHaveCount(0, { timeout: 10_000 });
  }
}
const vitrine = (page: Page) => page.locator(".ovcard.itens");
const item = (page: Page, id: string) => page.locator(`.it-item[data-item="${id}"]`);
const celebracao = (page: Page) => page.locator(".novoitem");
/** Todos os itens de nível até `n` já celebrados (para a celebração não cobrir o que se quer testar). */
const celebradosAte = (n: number) => [
  ...Object.entries(NIVEIS).filter(([, x]) => x > 1 && x <= n).map(([id]) => id),
  ...Object.entries(AVATARES).filter(([, [, x]]) => x <= n).map(([id]) => id),
];

async function abrirHome(page: Page, banco: Banco, { celebrados }: { celebrados?: string[] } = {}) {
  await comSessao(page);
  if (celebrados) {
    await page.addInitScript(([k, v]) => { if (!localStorage.getItem(k)) localStorage.setItem(k, v); },
      ["king:cosmeticos:celebrados", JSON.stringify({ [UID]: celebrados })] as const);
  }
  await supabaseFicticio(page, banco);
  await page.goto("/");
  await expect(page.locator(".hm-progresso")).toBeVisible();
}

/**
 * A mão é medida PARADA. Desde a animação de distribuição e pouso (Entrega A), as cartas chegam com
 * `transform` por ~1,3 s, e o `getBoundingClientRect` mede a carta em voo. Espera as animações
 * finitas da mão terminarem por conta própria (sem `finish()`), para comparar tamanhos finais.
 */
async function maoParada(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const mao = document.querySelector(".hand");
    return !!mao && mao.getAnimations({ subtree: true })
      .filter((a) => a.effect?.getTiming().iterations !== Infinity)
      .every((a) => a.playState === "finished");
  }, undefined, { timeout: 10_000 });
}

test("nível 1: a vitrine mostra os 32 desbloqueios BLOQUEADOS (18 + 14 avatares, estes no seletor), com o nível de cada um; as livres sem botão", async ({ page }) => {
  const banco = novoBanco(1);
  await abrirHome(page, banco);
  await expect(itensBtn(page)).toHaveText(`👑 0/${TOTAL}`);
  await expect(celebracao(page)).toHaveCount(0);
  await itensBtn(page).click();
  await expect(vitrine(page)).toBeVisible();
  for (const [id, n] of Object.entries(NIVEIS).filter(([, x]) => x > 1)) {
    await expect(item(page, id).locator(".it-estado")).toHaveText(`🔒 Nível ${n}`);
    await expect(item(page, id).locator(".it-botao")).toHaveCount(0);
  }
  for (const [id, [, n]] of Object.entries(AVATARES)) {
    await expect(avatar(page, id), id).toHaveClass(/bloqueado/);
    await expect(avatar(page, id), id).toHaveAttribute("aria-disabled", "true"); // bloqueado só consulta, nunca se escolhe
    await expect(avatar(page, id).locator(".sa-selo"), id).toHaveText(`🔒 Nível ${n}`);
  }
  for (const id of BICHOS_LIVRES) await expect(vitrine(page).locator(`.sa-av[data-avatar="${id}"]`), id).not.toHaveClass(/bloqueado/);
  await expect(vitrine(page).locator(".sa-av.bloqueado")).toHaveCount(14);
  for (const id of ["reacao-risada", "reacao-choro"]) {
    await expect(item(page, id).locator(".it-estado")).toHaveText("Livre");
    await expect(item(page, id).locator(".it-botao")).toHaveCount(0);
  }
  await expect(vitrine(page)).toContainText("O XP da conta vem das partidas online com outras pessoas e das partidas contra os bots jogadas em “Valendo XP na conta”");
  expect(banco.chamadas.filter((c) => c.startsWith("POST"))).toEqual([]);
});

test("subiu para o nível 4: NOVO ITEM DESBLOQUEADO! com os quatro mais novos da curva (Escudeira e Aprendiz entre eles) aparece UMA vez — recarregar não repete", async ({ page }) => {
  const banco = novoBanco(4);
  await abrirHome(page, banco);
  await expect(celebracao(page)).toBeVisible();
  await expect(celebracao(page).locator(".ni-titulo")).toHaveText("NOVO ITEM DESBLOQUEADO!");
  await expect(celebracao(page).locator(".ni-itens li > span:last-child")).toHaveText(["Escudeira", "Vinho Imperial", "Aprendiz", "Baralho Imperial"]); // os quatro mais novos dos cinco (a Moldura Real fica em "e mais 1"); a Raposa, livre, não é celebrada
  await expect(celebracao(page).locator(".ni-mais")).toHaveText("e mais 1 item");
  await page.mouse.click(5, 5);
  await expect(celebracao(page)).toHaveCount(0, { timeout: 2_000 });
  await expect(page.getByRole("button", { name: /jogar agora/i })).toBeEnabled();
  await page.reload();
  await expect(page.locator(".hm-progresso")).toBeVisible();
  await expect(itensBtn(page)).toHaveText(`👑 5/${TOTAL}`); // Moldura Real, Escudeira, Vinho, Aprendiz, Baralho Imperial
  await page.waitForTimeout(800);
  await expect(celebracao(page)).toHaveCount(0);
});

test("subiu do 1 ao 18 de uma vez: a celebração mostra os QUATRO mais novos e 'e mais 18 itens', inteira na tela", async ({ page }, ti) => {
  await abrirHome(page, novoBanco(18));
  await expect(celebracao(page)).toBeVisible();
  await expect(celebracao(page).locator(".ni-itens li > span:last-child")).toHaveText(["Moldura Esmeralda Suprema", "Baralho Imperial Rubi", "Baralho Marfim Real", "Rainha de Copas"]); // a Rainha de Copas (18) entra na curva: os quatro mais novos
  await expect(celebracao(page).locator(".ni-mais")).toHaveText(`e mais ${celebradosAte(18).length - 4} itens`);
  const vp = page.viewportSize()!;
  const c = (await celebracao(page).locator(".ni-cartao").boundingBox())!;
  expect(c.y).toBeGreaterThanOrEqual(0);
  expect(c.y + c.height, "a celebração passou da tela").toBeLessThanOrEqual(vp.height + 0.5);
  await expect(celebracao(page).getByRole("button", { name: "Ver itens" })).toBeInViewport();
  if (process.env.KING_SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: `${process.env.KING_SHOTS}/celebracao-nivel18-${ti.project.name}.png` }); }
});

/**
 * NA CELEBRAÇÃO NADA ENCOSTA (15/12/2026). A moldura desenha o aro (`::before`) e o selo da coroa (`::after`)
 * POR FORA da caixa do avatar — de propósito, para não mudar o tamanho dele —, então a caixa que o layout
 * enxerga não os conta. Foi assim que o selo da Ônix Imperial subiu até "NOVO ITEM DESBLOQUEADO!" e entrou
 * no nome do próprio item (APROVACAO-FINAL-ROYAL, 09b).
 *
 * A medida é a do DESENHO: a caixa de cada elemento da linha unida às dos pseudo-elementos visíveis, com o
 * giro do selo. Nenhum número de pixel: entre vizinhos a folga tem de ser POSITIVA, e tudo fica dentro do
 * cartão e da tela. Brilhos (box-shadow, drop-shadow) não contam: são luz, não forma. Mede-se com movimento
 * reduzido, que só desliga animações (o aro que gira e a entrada em escala) e deixa a geometria final.
 */
type Caixa = { x: number; y: number; width: number; height: number };
async function desenhoDaCelebracao(page: Page) {
  return page.evaluate(() => {
    const uniao = (a: Caixa | null, b: Caixa): Caixa => {
      if (!a) return b;
      const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
      return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
    };
    const caixa = (r: DOMRect): Caixa => ({ x: r.left, y: r.top, width: r.width, height: r.height });
    /** A caixa de um pseudo-elemento ABSOLUTO, no viewport: posição dentro da caixa de preenchimento do pai e o `transform` dele. */
    const pseudo = (el: Element, qual: "::before" | "::after"): Caixa | null => {
      const cs = getComputedStyle(el, qual);
      if (cs.content === "none" || cs.content === "normal" || cs.display === "none" || cs.position !== "absolute") return null;
      const pai = el.getBoundingClientRect(), ps = getComputedStyle(el);
      const extra = cs.boxSizing === "border-box" ? 0
        : parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth);
      const extraV = cs.boxSizing === "border-box" ? 0
        : parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth);
      const w = parseFloat(cs.width) + extra, h = parseFloat(cs.height) + extraV;
      const x0 = pai.left + parseFloat(ps.borderLeftWidth) + parseFloat(cs.left);
      const y0 = pai.top + parseFloat(ps.borderTopWidth) + parseFloat(cs.top);
      if (!(w > 0 && h > 0) || Number.isNaN(x0) || Number.isNaN(y0)) return null;
      const m = cs.transform === "none" ? new DOMMatrix() : new DOMMatrix(cs.transform);
      const [ox, oy] = cs.transformOrigin.split(" ").map(parseFloat);
      const cantos = [[0, 0], [w, 0], [0, h], [w, h]].map(([cx, cy]) => m.transformPoint(new DOMPoint(cx - ox, cy - oy)));
      const xs = cantos.map((p) => x0 + ox + p.x), ys = cantos.map((p) => y0 + oy + p.y);
      return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
    };
    const desenho = (raiz: Element): Caixa => {
      let u: Caixa | null = null;
      for (const el of [raiz, ...raiz.querySelectorAll("*")]) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) u = uniao(u, caixa(r));
        for (const q of ["::before", "::after"] as const) { const p = pseudo(el, q); if (p) u = uniao(u, p); }
      }
      return u!;
    };
    const um = (sel: string) => document.querySelector(sel);
    return {
      cartao: caixa(um(".ni-cartao")!.getBoundingClientRect()),
      titulo: caixa(um(".ni-titulo")!.getBoundingClientRect()),
      coroa: um(".ni-coroa") && getComputedStyle(um(".ni-coroa")!).display !== "none" ? desenho(um(".ni-coroa")!) : null,
      mais: um(".ni-mais") ? caixa(um(".ni-mais")!.getBoundingClientRect()) : null,
      acoes: caixa(um(".ni-acoes")!.getBoundingClientRect()),
      itens: [...document.querySelectorAll(".ni-itens li")].map((li) => ({
        nome: li.querySelector(":scope > span:last-child")!.textContent!,
        linha: desenho(li),
        amostra: desenho(li.querySelector(".it-amostra")!),
        texto: caixa(li.querySelector(":scope > span:last-child")!.getBoundingClientRect()),
      })),
    };
  });
}

async function nadaEncostaNaCelebracao(page: Page, rotulo: string) {
  await expect(celebracao(page)).toBeVisible();
  await expect(celebracao(page).locator(".ni-cartao")).toHaveCSS("opacity", "1");
  const vp = page.viewportSize()!;
  const d = await desenhoDaCelebracao(page);
  const nomes = d.itens.map((i) => i.nome).join(", ");
  expect(d.itens.length, `${rotulo}: a celebração não montou`).toBeGreaterThan(0);
  const blocos: [string, Caixa][] = [["o título", d.titulo], ["os botões", d.acoes]];
  if (d.coroa) blocos.push(["a coroa", d.coroa]);
  if (d.mais) blocos.push(["o 'e mais'", d.mais]);
  for (const [i, it] of d.itens.entries()) {
    // dentro do cartão e da tela
    expect(insideViewport(it.linha, vp), `${rotulo}: ${it.nome} sai da tela`).toBe(true);
    for (const [lado, ok] of [["esquerda", it.linha.x >= d.cartao.x], ["topo", it.linha.y >= d.cartao.y],
      ["direita", it.linha.x + it.linha.width <= d.cartao.x + d.cartao.width], ["base", it.linha.y + it.linha.height <= d.cartao.y + d.cartao.height]] as const) {
      expect(ok, `${rotulo}: ${it.nome} passa da borda ${lado} do cartão`).toBe(true);
    }
    // a amostra (aro e selo) não entra no próprio nome
    expect(gap(it.amostra, it.texto), `${rotulo}: a amostra de ${it.nome} encosta no próprio nome`).toBeGreaterThan(0);
    // nem no título, na coroa, no "e mais" ou nos botões
    for (const [qual, b] of blocos) expect(gap(it.linha, b), `${rotulo}: ${it.nome} encosta n${qual}`).toBeGreaterThan(0);
    // nem no vizinho
    for (const outro of d.itens.slice(i + 1)) {
      expect(gap(it.linha, outro.linha), `${rotulo}: ${it.nome} encosta em ${outro.nome} (${nomes})`).toBeGreaterThan(0);
    }
  }
}

/** As cenas: a da evidência (nível 12: Caveira, Ônix, Preta, Valete), as outras quatro molduras juntas e o nível 18. */
const QUATRO_MOLDURAS = ["moldura-real", "moldura-rubi", "moldura-diamante", "moldura-esmeralda"];
const CENAS_DA_CELEBRACAO: { nome: string; nivel: number; celebrados?: string[] }[] = [
  { nome: "nível 12 (Ônix Imperial)", nivel: 12 },
  { nome: "as outras quatro molduras", nivel: 16, celebrados: celebradosAte(16).filter((id) => !QUATRO_MOLDURAS.includes(id)) },
  { nome: "nível 18", nivel: 18 },
];

for (const cena of CENAS_DA_CELEBRACAO) {
  test(`celebração (${cena.nome}): nenhuma moldura, amostra ou nome encosta no título, no vizinho ou na borda`, async ({ page }, ti) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await abrirHome(page, novoBanco(cena.nivel), cena.celebrados ? { celebrados: cena.celebrados } : {});
    await nadaEncostaNaCelebracao(page, `[${ti.project.name}] ${cena.nome}`);
    if (process.env.KING_SHOTS) await page.screenshot({ path: `${process.env.KING_SHOTS}/celebracao-${cena.nivel}-${cena.celebrados ? "molduras" : "curva"}-${ti.project.name}.png` });
  });
}

/**
 * EM RETRATO E NO CELULAR BAIXO. A matriz deste arquivo é de paisagem; a celebração também aparece com o
 * aparelho em pé. Como a prova fixa a própria tela, roda num projeto só (o mesmo critério do androidReal).
 */
test("celebração em retrato e em telas baixas: nada encosta em nenhuma das cenas", async ({ browser }, ti) => {
  test.skip(ti.project.name !== "852x393", "a prova fixa as próprias telas: roda num projeto só");
  test.setTimeout(120_000);
  for (const vp of [{ width: 390, height: 844 }, { width: 360, height: 640 }, { width: 320, height: 568 }, { width: 960, height: 540 }]) {
    for (const cena of CENAS_DA_CELEBRACAO) {
      const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 1, reducedMotion: "reduce" });
      const page = await ctx.newPage();
      await abrirHome(page, novoBanco(cena.nivel), cena.celebrados ? { celebrados: cena.celebrados } : {});
      await nadaEncostaNaCelebracao(page, `[${vp.width}x${vp.height}] ${cena.nome}`);
      if (process.env.KING_SHOTS) await page.screenshot({ path: `${process.env.KING_SHOTS}/celebracao-${cena.nivel}-${cena.celebrados ? "molduras" : "curva"}-${vp.width}x${vp.height}.png` });
      await ctx.close();
    }
  }
});

test("a celebração some SOZINHA e 'Ver itens' leva à vitrine", async ({ page }) => {
  await abrirHome(page, novoBanco(2));
  await expect(celebracao(page)).toBeVisible();
  await expect(celebracao(page)).toHaveCount(0, { timeout: 7_000 });
  const outra = await page.context().newPage();
  await comSessao(outra);
  await supabaseFicticio(outra, novoBanco(6));
  await outra.goto("/");
  await expect(celebracao(outra)).toBeVisible();
  // a moldura já foi celebrada neste aparelho: Vinho, Baralho, Fogo e Coroa
  await expect(celebracao(outra).locator(".ni-itens li")).toHaveCount(4);
  await celebracao(outra).getByRole("button", { name: "Ver itens" }).click();
  await expect(vitrine(outra)).toBeVisible();
  await outra.close();
});

test("UMA MOLDURA POR VEZ: equipar outra troca (pelo banco); desequipar a que está em uso tira", async ({ page }) => {
  const banco = novoBanco(16, { moldura: "real" });
  await abrirHome(page, banco, { celebrados: celebradosAte(18) });
  await itensBtn(page).click();
  await expect(item(page, "moldura-real").locator(".it-estado")).toHaveText("Equipado");
  await item(page, "moldura-esmeralda").getByRole("button", { name: "Equipar" }).click();
  await expect(item(page, "moldura-esmeralda").locator(".it-estado")).toHaveText("Equipado");
  await expect(item(page, "moldura-real").locator(".it-estado")).toHaveText("Desbloqueado");
  expect(banco.chamadas).toContain("POST /rest/v1/rpc/equipar_item");
  expect(banco.linha).toMatchObject({ moldura: "esmeralda" });
  await item(page, "moldura-esmeralda").getByRole("button", { name: "Desequipar" }).click();
  await expect(item(page, "moldura-esmeralda").locator(".it-estado")).toHaveText("Desbloqueado");
  expect(banco.linha).toMatchObject({ moldura: null });
  // e as reações de nível ligam e desligam uma a uma
  await item(page, "reacao-aplauso").getByRole("button", { name: "Equipar" }).click();
  await item(page, "reacao-fogo").getByRole("button", { name: "Equipar" }).click();
  await expect(item(page, "reacao-fogo").locator(".it-estado")).toHaveText("Equipado");
  expect(banco.linha).toMatchObject({ reacoes: ["fogo", "aplauso"] });
});

test("cada um dos CINCO baralhos vale na partida contra os bots, com verso e face próprios e SEM mudar o tamanho de carta nenhuma", async ({ page }, ti) => {
  test.setTimeout(150_000);
  const banco = novoBanco(18);
  await abrirHome(page, banco, { celebrados: celebradosAte(18) });
  await jogarContraOsBots(page);
  await expect(page.locator(".hand .card")).toHaveCount(13, { timeout: 20_000 });
  await maoParada(page);
  const tamanhos = () => page.locator(".hand .card").evaluateAll((cs) => cs.map((c) => { const r = c.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; }));
  const semBaralho = await tamanhos();
  const vistos = new Set<string>();
  for (const b of BARALHOS) {
    await page.goto("/");
    await itensBtn(page).click();
    await item(page, `baralho-${b}`).getByRole("button", { name: "Equipar" }).click();
    await expect(item(page, `baralho-${b}`).locator(".it-estado")).toHaveText("Equipado");
    expect(banco.linha).toMatchObject({ baralho: b });
    await expect(page.locator("html")).toHaveAttribute("data-baralho", b);
    await vitrine(page).getByRole("button", { name: "Voltar" }).click();
    await jogarContraOsBots(page);
    await expect(page.locator(".hand .card")).toHaveCount(13, { timeout: 20_000 });
    await maoParada(page);
    const cartas = await page.locator(".hand .card").evaluateAll((cs) => cs.map((c) => {
      const s = getComputedStyle(c);
      return { contorno: s.outlineStyle, face: c.textContent, pinta: `${s.borderTopColor}|${s.outlineColor}|${s.backgroundImage.slice(0, 60)}` };
    }));
    expect(await tamanhos(), `${b}: o baralho mudou o tamanho de alguma carta`).toEqual(semBaralho);
    expect(cartas.every((c) => c.contorno === "solid"), `${b}: o acabamento não chegou às cartas`).toBe(true);
    expect(cartas.every((c) => /[A2-9JQK]|10/.test(c.face ?? "")), `${b}: uma face perdeu o valor`).toBe(true);
    vistos.add(cartas[0].pinta);
    if (process.env.KING_SHOTS && ti.project.name === "852x393") await page.screenshot({ path: `${process.env.KING_SHOTS}/baralho-${b}-${ti.project.name}.png` });
  }
  expect(vistos.size, "dois baralhos com a MESMA face").toBe(BARALHOS.length);
  // a carta jogável continua com a MESMA marca turquesa (o estado do jogo não é do cosmético)
  const legal = page.locator(".hand .card.legal").first();
  if (await legal.count()) expect(await legal.evaluate((c) => getComputedStyle(c, "::after").backgroundColor)).toBe("rgb(45, 212, 191)");
});

test("a RECUSA do banco aparece e não muda nada (vitrine desatualizada ou cliente adulterado)", async ({ page }) => {
  const banco = novoBanco(6);
  await abrirHome(page, banco, { celebrados: celebradosAte(6) });
  await itensBtn(page).click();
  banco.recusarProximo = true;
  await item(page, "reacao-coroa").getByRole("button", { name: "Equipar" }).click();
  await expect(vitrine(page).locator(".it-aviso")).toContainText("ainda não foi liberado");
  await expect(item(page, "reacao-coroa").locator(".it-estado")).toHaveText("Desbloqueado");
  expect(banco.linha).toEqual({});
});

test("OUTRO APARELHO da mesma conta lê a mesma escolha (o baralho chega pelo banco, não pelo cache)", async ({ browser }) => {
  const banco = novoBanco(13, { moldura: "onix", baralho: "ouro-negro", reacoes: ["fogo"], toalha: "preta" });
  const ctx = await (browser as Browser).newContext();
  const page = await ctx.newPage();
  await abrirHome(page, banco, { celebrados: celebradosAte(13) });
  await expect(page.locator("html")).toHaveAttribute("data-baralho", "ouro-negro");
  await itensBtn(page).click();
  await expect(item(page, "moldura-onix").locator(".it-estado")).toHaveText("Equipado");
  await expect(item(page, "baralho-ouro-negro").locator(".it-estado")).toHaveText("Equipado");
  await expect(item(page, "mesa-preta").locator(".it-estado")).toHaveText("Em uso");
  await expect(item(page, "reacao-fogo").locator(".it-estado")).toHaveText("Equipado");
  await expect(item(page, "reacao-aplauso").locator(".it-estado")).toHaveText("🔒 Nível 14");
  await ctx.close();
});

test("SEM A MIGRAÇÃO no banco (nenhuma, ou só as partes 1–2): sem vitrine, sem celebração — a Home é a de antes", async ({ page }) => {
  for (const linha of [null, "antiga"] as const) {
    const p = await page.context().newPage();
    await abrirHome(p, novoBanco(6, linha));
    await p.waitForTimeout(1200);
    await expect(itensBtn(p)).toHaveCount(0);
    await expect(celebracao(p)).toHaveCount(0);
    await expect(p.locator(".hm-progresso")).toContainText("Nível6");
    // ...mas os itens continuam à mão: o que o nível 6 libera aparece liberado, sem botão de equipar
    await p.getByRole("button", { name: /Itens e níveis/ }).click();
    await expect(vitrine(p).locator(".it-explica")).toContainText("não para equipar");
    await expect(item(p, "moldura-real").locator(".it-estado")).toHaveText("Desbloqueado");
    await expect(item(p, "moldura-rubi").locator(".it-estado")).toHaveText("🔒 Nível 7");
    await expect(vitrine(p).locator(".it-botao")).toHaveCount(0);
    await p.close();
  }
});

test("SEM SESSÃO e SEM PROGRESSO a vitrine abre com o catálogo inteiro, o motivo e nenhum número inventado", async ({ page }, ti) => {
  // sem sessão: nada é perguntado ao banco, e nenhum convidado é criado
  const banco = novoBanco(6);
  await supabaseFicticio(page, banco);
  await page.goto("/");
  await page.getByRole("button", { name: /Itens e níveis/ }).click();
  await expect(vitrine(page).locator(".it-explica")).toContainText("primeira partida online");
  await expect(vitrine(page).locator(".it-item")).toHaveCount(Object.keys(NIVEIS).length + 2); // + as reações livres (os avatares são do seletor)
  await expect(vitrine(page).locator(".sa-av")).toHaveCount(22);
  for (const [id, nivel] of Object.entries(NIVEIS)) {
    await expect(item(page, id).locator(".it-estado"), id).toHaveText(nivel > 1 ? `🔒 Nível ${nivel}` : "Livre");
  }
  for (const [id, [, nivel]] of Object.entries(AVATARES)) await expect(avatar(page, id).locator(".sa-selo"), id).toHaveText(`🔒 Nível ${nivel}`);
  await expect(vitrine(page).locator(".it-resumo, .it-botao")).toHaveCount(0);
  expect(banco.chamadas).toEqual([]);
  if (process.env.KING_SHOTS) await page.screenshot({ path: `${process.env.KING_SHOTS}/vitrine-sem-sessao-${ti.project.name}.png` });

  // com sessão e o progresso fora do ar: outro motivo, o mesmo catálogo
  const p = await page.context().newPage();
  await comSessao(p);
  await p.route(`${HOST}/**`, (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await p.goto("/");
  await p.getByRole("button", { name: /Itens e níveis/ }).click();
  await expect(vitrine(p).locator(".it-explica")).toContainText("Não foi possível ler seu nível");
  await expect(vitrine(p).locator(".it-cadeado")).toHaveCount(Object.keys(NIVEIS).filter((id) => NIVEIS[id] > 1).length);
  await expect(vitrine(p).locator(".sa-av.bloqueado")).toHaveCount(14); // os 3 especiais e os 11 Royal; os 8 bichos regulares seguem livres
  await expect(vitrine(p).locator(".it-resumo")).toHaveCount(0);
});

test("a porta fixa da vitrine cabe na Home, na mesma linha do tutorial, sem empurrar nada", async ({ page }, ti) => {
  await abrirHome(page, novoBanco(6), { celebrados: celebradosAte(18) });
  const porta = page.getByRole("button", { name: /Itens e níveis/ });
  const tutorial = page.locator(".hm-atalhos .hm-tutorial").first();
  await expect(porta).toBeVisible();
  const [a, b] = [(await tutorial.boundingBox())!, (await porta.boundingBox())!];
  expect(Math.abs(a.y - b.y), "em linhas diferentes").toBeLessThanOrEqual(2);
  expect(b.x).toBeGreaterThanOrEqual(a.x + a.width);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  if (process.env.KING_SHOTS) {
    await page.screenshot({ path: `${process.env.KING_SHOTS}/home-itens-${ti.project.name}.png` });
    await porta.click();
    await page.screenshot({ path: `${process.env.KING_SHOTS}/vitrine-topo-${ti.project.name}.png` });
  }
});

test("tudo cabe: o card com o botão de itens não vaza, e a vitrine fica inteira na tela (com rolagem própria)", async ({ page }, ti) => {
  const banco = novoBanco(10, { moldura: "rubi" });
  await abrirHome(page, banco, { celebrados: celebradosAte(10) });
  await page.waitForFunction(() =>
    document.querySelector(".hm-progresso")!.getAnimations({ subtree: true }).every((a) => a.playState === "finished"));
  const vp = page.viewportSize()!;
  const card = (await page.locator(".hm-progresso").boundingBox())!;
  const btn = (await itensBtn(page).boundingBox())!;
  expect(card.x + card.width).toBeLessThanOrEqual(vp.width);
  expect(btn.x + btn.width, "o botão saiu do card").toBeLessThanOrEqual(card.x + card.width + 0.5);
  expect(btn.height, "alvo de dedo").toBeGreaterThanOrEqual(24);
  const vaza = await page.locator(".hm-progresso").evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(vaza, `[${ti.project.name}] o card vaza ${vaza}px`).toBeLessThanOrEqual(0);
  const lateral = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(lateral).toBeLessThanOrEqual(0);

  await itensBtn(page).click();
  const v = (await vitrine(page).boundingBox())!;
  expect(v.x).toBeGreaterThanOrEqual(0);
  expect(v.y).toBeGreaterThanOrEqual(0);
  expect(v.x + v.width).toBeLessThanOrEqual(vp.width);
  expect(v.y + v.height).toBeLessThanOrEqual(vp.height + 0.5);
  // cada botão é alcançável (rolando a vitrine) e tem alvo de dedo; nenhum item vaza para o lado
  for (const id of ["moldura-real", "baralho-safira", "mesa-esmeralda", "reacao-caveira"] as const) {
    const b = item(page, id).locator(".it-botao");
    await b.scrollIntoViewIfNeeded();
    const caixa = (await b.boundingBox())!;
    expect(caixa.y + caixa.height).toBeLessThanOrEqual(vp.height + 0.5);
    expect(caixa.height).toBeGreaterThanOrEqual(30);
  }
  const vazamLado = await vitrine(page).locator(".it-item").evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).length);
  expect(vazamLado, "item da vitrine vazando para o lado").toBe(0);
  if (process.env.KING_SHOTS) await page.screenshot({ path: `${process.env.KING_SHOTS}/itens-vitrine-${ti.project.name}.png` });
});

test("com MOVIMENTO REDUZIDO, a celebração diz tudo sem animar — e a moldura que gira fica parada", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await abrirHome(page, novoBanco(16));
  await expect(celebracao(page)).toBeVisible();
  await expect(celebracao(page).locator(".ni-titulo")).toHaveText("NOVO ITEM DESBLOQUEADO!");
  const animando = await celebracao(page).evaluate((el) => el.getAnimations({ subtree: true }).filter((a) => a.playState === "running").length);
  expect(animando).toBe(0);
});

// ═══════════════════ AS MESAS e a vitrine por categoria ═══════════════════

test("nível 3: a Vinho Imperial e a Aprendiz são desbloqueadas, celebradas UMA vez, e o contador da Home diz 4/32", async ({ page }) => {
  const banco = novoBanco(3);
  await abrirHome(page, banco, { celebrados: ["moldura-real", "avatar-escudeira"] });
  await expect(celebracao(page)).toBeVisible();
  await expect(celebracao(page).locator(".ni-itens li > span:last-child")).toHaveText(["Vinho Imperial", "Aprendiz"]);
  await page.mouse.click(5, 5);
  await expect(celebracao(page)).toHaveCount(0, { timeout: 2_000 });
  await expect(itensBtn(page)).toHaveText(`👑 4/${TOTAL}`); // Moldura Real, Escudeira, Vinho e Aprendiz
});

test("MESA equipável: a Azul Royal e a Preta Premium vão ao BANCO e valem na partida contra os bots; voltar à Noite Imperial também", async ({ page }, ti) => {
  const banco = novoBanco(12);
  await abrirHome(page, banco, { celebrados: celebradosAte(18) });
  for (const t of ["azul", "preta"]) {
    await page.goto("/");
    await itensBtn(page).click();
    await item(page, `mesa-${t}`).getByRole("button", { name: "Usar" }).click();
    await expect(item(page, `mesa-${t}`).locator(".it-estado")).toHaveText("Em uso");
    expect(banco.linha).toMatchObject({ toalha: t });
    await vitrine(page).getByRole("button", { name: "Voltar" }).click();
    await jogarContraOsBots(page);
    await expect(page.locator(".mesa")).toHaveAttribute("data-tema", t, { timeout: 20_000 });
    await expect(page.locator(".hand .card")).toHaveCount(13, { timeout: 20_000 });
    await maoParada(page);
    if (process.env.KING_SHOTS && ti.project.name === "852x393") await page.screenshot({ path: `${process.env.KING_SHOTS}/mesa-${t}-solo-${ti.project.name}.png` });
  }
  await page.goto("/");
  await itensBtn(page).click();
  await item(page, "mesa-imperial").getByRole("button", { name: "Usar" }).click();
  await expect(item(page, "mesa-imperial").locator(".it-estado")).toHaveText("Em uso");
  expect(banco.linha).toMatchObject({ toalha: "imperial" });
});

test("a RECUSA do banco na toalha aparece e a mesa não muda", async ({ page }) => {
  const banco = novoBanco(12);
  await abrirHome(page, banco, { celebrados: celebradosAte(18) });
  await itensBtn(page).click();
  banco.recusarProximo = true;
  await item(page, "mesa-preta").getByRole("button", { name: "Usar" }).click();
  await expect(vitrine(page).locator(".it-aviso")).toContainText("ainda não foi liberado");
  await expect(item(page, "mesa-imperial").locator(".it-estado")).toHaveText("Em uso");
  expect(banco.linha).toEqual({});
});

test("a vitrine é organizada por CATEGORIA, aponta o PRÓXIMO desbloqueio e cabe na tela (rolando por dentro)", async ({ page }, ti) => {
  const banco = novoBanco(6, { moldura: "real", baralho: "imperial" });
  await abrirHome(page, banco, { celebrados: celebradosAte(18) });
  await itensBtn(page).click();
  await expect(vitrine(page).locator(".it-cat-titulo")).toHaveText(["Avatares", "Molduras", "Baralhos", "Mesas", "Reações"]);
  await expect(vitrine(page).locator(".it-proximo")).toHaveText("Próxima recompensa: Moldura Rubi Real no nível 7");
  await expect(vitrine(page).locator(".it-contagem")).toHaveText(`✓ 9 desbloqueados · 🔒 ${TOTAL - 9} bloqueados`); // 5 itens, Escudeira, Aprendiz, Princesa e Bobo (os 8 bichos livres não contam)
  // o bloco da CONTA (o "Neste aparelho" tem os mesmos seletores, por isso o escopo `.it-nivel`)
  await expect(vitrine(page).locator(".it-nivel .pg-nivel b")).toHaveText("6");
  await expect(vitrine(page).locator(".it-nivel .it-total")).toHaveText(`${progressoNo(6).xp_total} XP total`);
  await expect(vitrine(page).locator(".it-nivel .it-falta")).toHaveText("Faltam 350 XP para o nível 7");
  // cadeado nos cartões (os avatares bloqueados têm o seletor, com seu próprio selo)
  await expect(vitrine(page).locator(".it-cadeado")).toHaveCount(Object.values(NIVEIS).filter((n) => n > 6).length);
  await expect(vitrine(page).locator(".sa-av.bloqueado")).toHaveCount(Object.values(AVATARES).filter(([, n]) => n > 6).length);
  // Pelo menos DOIS itens inteiros à vista, até no celular deitado mais baixo; e nada do resumo por cima da lista
  const lista = (await vitrine(page).locator(".it-lista").boundingBox())!;
  const inteiros = (await vitrine(page).locator(".it-item, .sa-av").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON())))
    .filter((r) => r.top >= lista.y - 0.5 && r.bottom <= lista.y + lista.height + 0.5);
  expect(inteiros.length, "itens (cartões ou avatares do seletor) inteiros à vista").toBeGreaterThanOrEqual(2);
  for (const sel of [".it-resumo", ".it-fechar", "#it-titulo", ".it-origem"]) {
    const r = (await vitrine(page).locator(sel).boundingBox())!;
    const cruza = r.x < lista.x + lista.width - 1 && lista.x < r.x + r.width - 1 && r.y < lista.y + lista.height - 1 && lista.y < r.y + r.height - 1;
    expect(cruza, `${sel} por cima da lista`).toBe(false);
  }
  // o estado e o botão nunca cobrem o nome do item
  const cobertos = await vitrine(page).locator(".it-item").evaluateAll((els) => els.filter((e) => {
    const faixa = document.createRange();
    faixa.selectNodeContents(e.querySelector(".it-nome")!);
    const lado = e.querySelector(".it-lado")!.getBoundingClientRect();
    return [...faixa.getClientRects()].some((n) => n.right > lado.left + 0.5 && n.bottom > lado.top && n.top < lado.bottom);
  }).map((e) => e.getAttribute("data-item")));
  expect(cobertos, "nome coberto pelo estado").toEqual([]);
  const voltarDaVitrine = (await vitrine(page).locator(".it-fechar").boundingBox())!;
  const origem = (await vitrine(page).locator(".it-origem").boundingBox())!;
  expect(origem.y + origem.height, "o Voltar por cima do texto").toBeLessThanOrEqual(voltarDaVitrine.y + 1);
  const vp = page.viewportSize()!;
  const v = (await vitrine(page).boundingBox())!;
  expect(v.y).toBeGreaterThanOrEqual(0);
  expect(v.y + v.height, "a vitrine passou da tela").toBeLessThanOrEqual(vp.height + 0.5);
  await expect(vitrine(page).getByRole("button", { name: "Voltar" })).toBeInViewport();
  await expect(vitrine(page).locator("#it-titulo")).toBeInViewport();
  await item(page, "reacao-aplauso").scrollIntoViewIfNeeded();
  await expect(item(page, "reacao-aplauso")).toBeInViewport();
  const lateral = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(lateral).toBeLessThanOrEqual(0);
  if (process.env.KING_SHOTS) {
    for (const [sec, nome] of [["cat-moldura", "molduras"], ["cat-baralho", "baralhos"], ["cat-mesa", "mesas"], ["cat-reacao", "reacoes"]] as const) {
      await vitrine(page).locator(`.${sec}`).evaluate((el) => el.scrollIntoView({ block: "start" }));
      await page.waitForTimeout(150);
      await page.screenshot({ path: `${process.env.KING_SHOTS}/vitrine-${nome}-${ti.project.name}.png` });
    }
  }
});

/**
 * CONCORDÂNCIA DO "QUANTO FALTA" (rodada F): 1 XP é singular, 2 ou mais é plural, e o XP exato do limiar do
 * Imperador (nível 30 = 23.200 XP) libera o avatar. O valor vem do banco (`meu_progresso`), nada é recalculado
 * no cliente.
 */
const XP_DO_IMPERADOR = 23200;
for (const [xp, esperado] of [[XP_DO_IMPERADOR - 1, "falta 1 XP na conta"], [XP_DO_IMPERADOR - 2, "faltam 2 XP na conta"]] as const) {
  test(`Imperador com ${xp} XP: o seletor diz "${esperado}"`, async ({ page }) => {
    const banco = novoBanco(29); banco.progresso = { xp_total: xp, xp_no_nivel: 0, xp_do_nivel: 1500 };
    await abrirHome(page, banco, { celebrados: celebradosAte(29) });
    await itensBtn(page).click();
    await avatar(page, "imperador").click({ force: true });
    await expect(vitrine(page).locator(".sa-info")).toContainText(esperado);
    await expect(avatar(page, "imperador")).toHaveClass(/bloqueado/);
    if (process.env.KING_SHOTS) await vitrine(page).locator(".sa-info").screenshot({ path: `${process.env.KING_SHOTS}/xp-${xp}-${test.info().project.name}.png` });
  });
}

test("Imperador com 23.200 XP: o avatar está liberado e a mensagem de falta some", async ({ page }) => {
  const banco = novoBanco(30); banco.progresso = { xp_total: XP_DO_IMPERADOR, xp_no_nivel: 0, xp_do_nivel: 1500 };
  await abrirHome(page, banco, { celebrados: celebradosAte(30) });
  await itensBtn(page).click();
  await expect(avatar(page, "imperador")).not.toHaveClass(/bloqueado/);
  await avatar(page, "imperador").click({ force: true });
  await expect(vitrine(page).locator(".sa-info")).not.toContainText(/falta/i);
});

test("Itens e níveis: \"Falta 1 XP\" no singular e \"Faltam 2 XP\" no plural", async ({ page }) => {
  for (const [falta, esperado] of [[1, "Falta 1 XP para o nível 8"], [2, "Faltam 2 XP para o nível 8"]] as const) {
    const banco = novoBanco(7); banco.progresso = { xp_no_nivel: 400 - falta, xp_do_nivel: 400 };
    await abrirHome(page, banco, { celebrados: celebradosAte(18) });
    await itensBtn(page).click();
    await expect(vitrine(page).locator(".it-nivel .it-falta")).toHaveText(esperado);
    await page.reload();
  }
});
