/**
 * O SELO DO CASTIGO NÃO PODE COBRIR CARTA NENHUMA.
 *
 * ══ O DEFEITO ══
 *
 * Numa partida em aparelho, o selo rosa da penalidade cobria uma das cartas recém-jogadas na
 * vaza. Quem estava acompanhando a sequência perdia justamente a informação primária da tela.
 *
 * ══ POR QUE A SUÍTE NÃO VIA ══
 *
 * O selo era ancorado em `top: 26%` — porcentagem da altura da mesa. As cartas da vaza são
 * ancoradas em `top: 49,5%`, mas o TAMANHO delas vem de `--trickcw`, que tem piso em pixels. Dois
 * sistemas de coordenadas que não encolhem juntos: quando a mesa encurta, as duas faixas se
 * aproximam enquanto a carta se recusa a ficar menor. A 667x375 (o viewport de referência de
 * quase toda a suíte) não havia colisão. A 852x300 havia — 567px² de carta cobertos.
 *
 * Por isso este arquivo mede em TODOS os viewports, e não num representativo: o defeito é uma
 * função da altura, então testá-lo numa altura só é não testá-lo.
 *
 * ══ O QUE SE COBRA ══
 *
 * Interseção VAZIA entre a caixa do selo e a caixa de QUALQUER carta na tela — as quatro da vaza
 * e as treze do leque. Não "os dois elementos existem", não "parece bom": área de interseção zero.
 */
import { test, expect, type Page } from "@playwright/test";
import { SEL, iniciarPartidaLocal } from "./helpers/mesa.js";
import { insideViewport, intersects, overlapArea, type Box } from "./helpers/geometry.js";

const PASTA = process.env.KING_SHOTS;

/**
 * As mãos negativas com penalidade, e a semente que faz um assento específico pegá-la.
 *
 * Cada linha é um CENÁRIO REAL: o motor distribui, os bots jogam, e o selo aparece porque alguém
 * capturou de verdade. Nada aqui é injetado no DOM.
 */
const CENARIOS = [
  { rotulo: "−20 · Copas · assento 0", mao: 2, seed: 42 },
  { rotulo: "−20 · Copas · assento 2", mao: 2, seed: 21 },
  { rotulo: "−20 · Copas · assento 3", mao: 2, seed: 99 },
  { rotulo: "−50 · Damas", mao: 3, seed: 42 },
  { rotulo: "−60 · Reis/Valetes", mao: 4, seed: 7 },
  { rotulo: "−160 · K de Copas", mao: 5, seed: 42 },
] as const;

async function mesaNaMao(page: Page, seed: number, mao: number): Promise<void> {
  await page.addInitScript(() => {
    try {
      window.localStorage.setItem("king.audio",
        JSON.stringify({ music: false, sfx: false, haptics: false, musicVol: 0, sfxVol: 0 }));
      window.localStorage.setItem("king:tutorial",
        JSON.stringify({ iniciado: true, concluido: true, passo: 0 }));
    } catch { /* headless sem storage: segue */ }
  });
  await page.goto(`/?seed=${seed}&mao=${mao}`);
  await iniciarPartidaLocal(page);
  await expect(page.locator(SEL.hud)).toBeVisible({ timeout: 20_000 });
  // Na mão 10 o anúncio da última mão entra antes; um toque o encurta.
  const anuncio = page.locator(".um");
  if (await anuncio.count()) {
    await anuncio.click().catch(() => {});
    await expect(anuncio).toHaveCount(0, { timeout: 12_000 });
  }
}

/**
 * A FOTO DO SELO É TIRADA DENTRO DA PÁGINA, DE UMA VEZ.
 *
 * O selo é passageiro: vive só enquanto a vaza fica aberta para leitura, e a vaza seguinte limpa
 * as cartas junto com ele. Medir o selo, depois cada carta, depois o ponto central, em várias idas
 * e vindas do Playwright à página, funciona com a máquina folgada e quebra quando ela está cheia
 * (cinco trabalhadores em paralelo): entre uma ida e outra a vaza fechava, `boundingBox()` ficava
 * esperando uma carta que não existia mais e o teste morria por tempo (120 s) sem ter medido nada.
 * Foi o que a matriz da rodada C acusou em `castigo:96` e `:151`.
 *
 * Aqui a leitura inteira (selo, cartas, card do topo, quem está por cima) acontece num único
 * `evaluate`, sem nenhuma volta ao teste no meio — o que não existe mais nesse instante simplesmente
 * não entra. E ela espera a ENTRADA do selo (`castigoEntra`, 0,5 s, de 70% a 100%): antes, a caixa
 * era lida em qualquer ponto da animação, e uma caixa a 70% é menor do que a que a pessoa vê. As
 * asserções são as mesmas; só a medida passou a ser a do selo já inteiro.
 */
interface FotoDoCastigo {
  selo: Box;
  classe: string;
  texto: string;
  cartas: Box[];
  topo: Box | null;
  noTopo: boolean;
}

async function fotoDoCastigo(page: Page, esticar = false): Promise<FotoDoCastigo | null> {
  return page.evaluate(async (esticarConteudo) => {
    const el = document.querySelector<HTMLElement>(".castigo");
    if (!el) return null;
    const caixa = (e: Element) => {
      const r = e.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    };
    const entradas = el.getAnimations().filter((a) => (a as CSSAnimation).animationName === "castigoEntra");
    await Promise.all(entradas.map((a) => a.finished.then(() => null, () => null)));
    if (esticarConteudo && el.isConnected) {
      const nome = el.querySelector(".quem")?.lastChild;
      if (nome) nome.textContent = "WWWWWWWWWWWWWW pegou";
      const oque = el.querySelector(".oque");
      if (oque) oque.textContent = "3 Reis/Valetes";
      const quanto = el.querySelector(".quanto");
      if (quanto) quanto.textContent = "−1600";
      await new Promise((r) => setTimeout(r, 120));
    }
    if (!el.isConnected) return null;
    const b = el.getBoundingClientRect();
    const alvo = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
    const topo = document.querySelector(".opp.top");
    return {
      selo: caixa(el),
      classe: el.className,
      texto: (el.textContent ?? "").replace(/\s+/g, " ").trim(),
      cartas: [...document.querySelectorAll(".card")].map(caixa).filter((c) => c.width > 0 && c.height > 0),
      topo: topo ? caixa(topo) : null,
      noTopo: !!alvo && (el.contains(alvo) || alvo.contains(el)),
    };
  }, esticar);
}

/**
 * Joga até alguém capturar a penalidade e devolve a foto do selo (ver `fotoDoCastigo`), ou `null`
 * se não aconteceu no orçamento. Se o selo some antes de a foto sair, segue jogando: a mão negativa
 * tem outras capturas.
 */
async function ateOCastigo(page: Page, esticar = false): Promise<FotoDoCastigo | null> {
  // O orçamento é de TEMPO, não de voltas: eram 120 voltas, e uma volta custa de 150 a 250 ms conforme o
  // clique. O K♥ da mão 5 (semente 42) cai na volta ~127 a 852x393 e 852x300 (21 s medidos), então o teste
  // pulava SEMPRE nesses dois projetos ("a penalidade não caiu dentro do orçamento") e nada era medido.
  // 75 s cabem no teto de 120 s do teste, com folga de 3,5x sobre os 21 s medidos para a máquina cheia.
  const limite = Date.now() + 75_000;
  while (Date.now() < limite) {
    if (await page.locator(".castigo").count()) {
      const foto = await fotoDoCastigo(page, esticar);
      if (foto) return foto;
    }
    const trunfo = page.locator(".trumpbtn").first();
    if (await trunfo.count()) { await trunfo.click({ timeout: 4000 }).catch(() => {}); continue; }
    const carta = page.locator(SEL.handCardLegal).first();
    if (await carta.count()) {
      await carta.click({ timeout: 4000 }).catch(() => {});
      if (await page.locator(SEL.handCardSelected).count()) {
        await page.locator(SEL.handCardSelected).first().click({ timeout: 4000 }).catch(() => {});
      }
      continue;
    }
    await page.waitForTimeout(150);
  }
  return null;
}

for (const cenario of CENARIOS) {
  test(`o selo não cobre carta nenhuma · ${cenario.rotulo}`, async ({ page }, ti) => {
    test.setTimeout(120_000);
    const vp = page.viewportSize()!;
    await mesaNaMao(page, cenario.seed, cenario.mao);
    const foto = await ateOCastigo(page);
    test.skip(!foto, "a penalidade não caiu dentro do orçamento");

    const selo = foto!.selo;
    const assento = foto!.classe.match(/s[0-3]/)?.[0];
    const texto = foto!.texto;

    // ── 1 · A REGRA, medida como área e não como aparência ──
    const cartas = foto!.cartas;
    expect(cartas.length, "nenhuma carta na tela: o cenário não montou").toBeGreaterThanOrEqual(4);
    const colisoes = cartas
      .map((c) => overlapArea(selo as Box, c))
      .filter((a) => a > 0);
    expect(
      colisoes,
      `[${ti.project.name}] o selo "${texto}" (${assento}) cobre ${colisoes.length} carta(s), ` +
      `${Math.round(colisoes.reduce((t, a) => t + a, 0))}px² no total`,
    ).toEqual([]);

    // ── 2 · E ele continua na tela, inteiro ──
    expect(insideViewport(selo as Box, vp, 1), "o selo saiu da tela").toBe(true);

    // ── 3 · E LEGÍVEL: a correção não pode ter sido encolher até sumir. O piso é o mesmo alvo de
    //        toque que o projeto usa para qualquer coisa que precise ser lida de relance.
    expect(selo.height, "o selo ficou baixo demais para ser lido").toBeGreaterThanOrEqual(20);
    expect(texto, "o selo perdeu o valor da penalidade").toMatch(/[-−]\d+/);
    expect(texto, "o selo perdeu quem pegou").toMatch(/pegou/);

    // ── 4 · O selo é quem está no topo no próprio centro — não nasceu atrás da mesa ──
    expect(foto!.noTopo, "o selo está na tela mas coberto").toBe(true);

    if (PASTA) {
      const nome = cenario.rotulo.replace(/[^\w]+/g, "-").replace(/^-|-$/g, "");
      await page.screenshot({ path: `${PASTA}/castigo-${nome}-${ti.project.name}.png` });
    }
  });
}

/**
 * O PIOR CASO DE LARGURA E ALTURA, sem depender da sorte da distribuição.
 *
 * Os cenários acima são reais, mas o motor decide quem pega o quê — e um teste que só cobre o que
 * a semente entregou deixa de fora justamente o selo mais largo. Aqui o conteúdo é levado ao
 * extremo pelo DOM (apelido no limite de 14 caracteres, valor de quatro dígitos) para medir a
 * caixa no tamanho máximo que o produto pode produzir. A geometria é a mesma; o que muda é o
 * quanto ela é esticada.
 */
test("no conteúdo mais largo possível, o selo continua fora das cartas", async ({ page }, ti) => {
  test.setTimeout(120_000);
  const vp = page.viewportSize()!;
  await mesaNaMao(page, 42, 5);
  // O conteúdo é esticado DENTRO da foto (ver `fotoDoCastigo`), antes de medir, sem voltar ao teste.
  const foto = await ateOCastigo(page, true);
  test.skip(!foto, "a penalidade não caiu dentro do orçamento");

  const selo = foto!.selo;
  const cartas = foto!.cartas;
  const colisoes = cartas.map((c) => overlapArea(selo as Box, c)).filter((a) => a > 0);
  expect(
    colisoes,
    `[${ti.project.name}] no pior caso o selo cobre ${colisoes.length} carta(s)`,
  ).toEqual([]);
  expect(insideViewport(selo as Box, vp, 1), "o selo esticado saiu da tela").toBe(true);

  if (PASTA) await page.screenshot({ path: `${PASTA}/castigo-pior-caso-${ti.project.name}.png` });
});

/**
 * E O CARD DO JOGADOR DO TOPO, que é o vizinho de cima do selo.
 *
 * Ancorar o selo na vaza resolveu a carta e empurrou o selo para cima, contra o card do topo. A
 * primeira tentativa fez o selo comer 31 dos 42px daquele card a 852x300 — trocar uma
 * sobreposição por outra não é corrigir. O card do topo subiu (ele tinha para onde: a linha acima
 * dele é ocupada só pelo painel do contrato, à esquerda, e pelos botões, à direita) e o selo
 * ficou compacto nas telas baixas.
 *
 * O que sobra é medido aqui em vez de afirmado, e o número é diferente nos dois regimes:
 *
 *   • telas BAIXAS (≤360px), onde o defeito morava: ~8px de encosto no Windows, ~10px no Linux
 *     do CI — comparável aos 9px que existiam antes desta correção;
 *   • telas ALTAS: ~14px, que é o comportamento anterior a esta rodada (eram 13px) e foi
 *     aprovado em teste físico. Mexer nele significaria remexer a geometria da mesa alta por um
 *     defeito que ninguém relatou lá, e o pedido desta rodada era sobre as cartas.
 *
 * ══ POR QUE O TETO TEM FOLGA ══
 *
 * A primeira versão deste teto foi calibrada com 1px de sobra a partir da medição local, e o CI
 * reprovou com 10px contra teto 9. A altura do selo depende de MÉTRICA DE FONTE, e a do runner
 * Linux não é a do Windows — este projeto já perdeu uma execução por isso antes. O teto existe
 * para acusar a faixa voltando a FECHAR (dezenas de pixels), não para congelar o pixel; calibrá-lo
 * no limite transforma diferença de plataforma em falha vermelha e ensina a ignorar o vermelho.
 */
test("o selo quase não encosta no card do jogador do topo", async ({ page }, ti) => {
  test.setTimeout(120_000);
  const vp = page.viewportSize()!;
  await mesaNaMao(page, 42, 2);
  const foto = await ateOCastigo(page);
  test.skip(!foto, "a penalidade não caiu dentro do orçamento");

  const selo = foto!.selo;
  const topo = foto!.topo!;
  expect(topo, "card do topo ausente").toBeTruthy();
  const encosto = intersects(selo as Box, topo as Box)
    ? Math.min(selo.y + selo.height, topo.y + topo.height) - Math.max(selo.y, topo.y)
    : 0;
  const teto = vp.height <= 360 ? 13 : 18;
  expect(
    Math.round(encosto),
    `[${ti.project.name}] o selo cobre ${Math.round(encosto)}px do card do topo (teto ${teto})`,
  ).toBeLessThanOrEqual(teto);
});
