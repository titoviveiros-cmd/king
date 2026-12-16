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
  return jogarAteOSelo(page, () => fotoDoCastigo(page, esticar));
}

/** O laço de `ateOCastigo`, com a foto escolhida por quem chama (ver `fotoDoSeloComBalao`). */
async function jogarAteOSelo<T>(page: Page, foto: () => Promise<T | null>): Promise<T | null> {
  // O orçamento é de TEMPO, não de voltas: eram 120 voltas, e uma volta custa de 150 a 250 ms conforme o
  // clique. O K♥ da mão 5 (semente 42) cai na volta ~127 a 852x393 e 852x300 (21 s medidos), então o teste
  // pulava SEMPRE nesses dois projetos ("a penalidade não caiu dentro do orçamento") e nada era medido.
  // 75 s cabem no teto de 120 s do teste, com folga de 3,5x sobre os 21 s medidos para a máquina cheia.
  const limite = Date.now() + 75_000;
  while (Date.now() < limite) {
    if (await page.locator(".castigo").count()) {
      const f = await foto();
      if (f) return f;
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

/**
 * O SELO E OS BALÕES DO JOGADOR DE CIMA E DO DA DIREITA NA MESMA HORA.
 *
 * Em paisagem de celular (até 480px de altura) o balão do jogador de cima fala para a DIREITA do card,
 * e o selo do castigo nasce logo abaixo do mesmo card, centrado e mais largo que ele. Os dois são
 * passageiros e coincidem quando alguém pega uma penalidade enquanto o jogador de cima fala: o selo
 * (z-index maior) cobria o balão por ~1 s — 887 a 1331px² a 852x300 e 800x300. Nenhum teste via,
 * porque os de balão (`social.spec.ts`) montam a mesa sem selo e os de selo não têm balão.
 *
 * Tirar o balão do topo de baixo do selo o levou para perto do balão do jogador da DIREITA, que mora
 * acima do card dele: a 667x375, com os três na mesa, os dois balões se cobriam (384px²). Por isso a
 * cena tem os TRÊS — selo, topo e direita — e cobra também que um balão não cubra o outro.
 *
 * A cena é a real: a mão 2 com a semente 42 (o mesmo cenário do teste acima), jogada até o selo
 * aparecer; no mesmo `evaluate`, sem voltar ao teste, os balões entram nos dois cards, as entradas
 * (deles e do selo) terminam, e tudo é medido de uma vez — o selo vive só enquanto a vaza está aberta.
 * De cada balão cobra-se o mesmo de `social.spec.ts` (na tela, sem cobrir carta — as da vaza
 * incluídas —, trunfo, HUD, botões, relógio, chip nem card de jogador), interseção ZERO com o selo,
 * que continua inteiro por cima no próprio centro, e ZERO com o outro balão. Nos treze tamanhos: nas
 * telas altas o balão do topo já fica acima do card, longe do selo.
 */
const BALOES_DA_CENA = [
  { rotulo: "a frase mais longa", classe: "balao", html: "−160 com carinho 😈" },
  { rotulo: "a reação mais larga", classe: "balao reacao r-fogo",
    html: '<i class="rc-emoji">🔥</i><span class="rc-txt">Pegou fogo!</span>' },
] as const;

/** Os assentos que falam na cena. */
const QUEM_FALA = [
  { sel: ".opp.top", rotulo: "do topo" },
  { sel: ".opp.right", rotulo: "da direita" },
] as const;

/** Tudo o que o balão não pode cobrir, além das cartas (o mesmo de `social.spec.ts`) e do selo. */
const INTOCAVEIS_DO_BALAO = [
  ".trumpslot", ".hud", ".topbtn", ".mprelogio", ".confirmchip",
  ".youtag", ".opp.left", ".opp.top", ".opp.right",
] as const;

interface FotoDoSeloComBaloes {
  selo: Box;
  baloes: { rotulo: string; caixa: Box }[];
  cartas: Box[];
  outros: { sel: string; caixa: Box }[];
  seloNoTopo: boolean;
}

async function fotoDoSeloComBaloes(page: Page, classe: string, html: string): Promise<FotoDoSeloComBaloes | null> {
  return page.evaluate(async ({ classe, html, quem, intocaveis }) => {
    const el = document.querySelector<HTMLElement>(".castigo");
    if (!el) return null;
    const caixa = (e: Element) => {
      const r = e.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    };
    document.querySelectorAll(".balao").forEach((n) => n.remove());
    const postos: { rotulo: string; b: HTMLElement }[] = [];
    for (const { sel, rotulo } of quem) {
      const card = document.querySelector(sel);
      if (!card) return null;
      const b = document.createElement("span");
      b.className = classe;
      b.innerHTML = html;
      card.appendChild(b);
      postos.push({ rotulo, b });
    }
    // As ENTRADAS terminam antes da medida: a do selo (castigoEntra, de 70% a 100%) e a dos balões
    // (sobem 6px e crescem de 90%). O pulso do selo continua, e é assim que a pessoa o vê.
    const entradas = [
      ...el.getAnimations().filter((a) => (a as CSSAnimation).animationName === "castigoEntra"),
      ...postos.flatMap(({ b }) => b.getAnimations()),
    ];
    await Promise.all(entradas.map((a) => a.finished.then(() => null, () => null)));
    if (!el.isConnected || postos.some(({ b }) => !b.isConnected)) return null;
    const s = el.getBoundingClientRect();
    const alvo = document.elementFromPoint(s.x + s.width / 2, s.y + s.height / 2);
    return {
      selo: caixa(el),
      baloes: postos.map(({ rotulo, b }) => ({ rotulo, caixa: caixa(b) })),
      cartas: [...document.querySelectorAll(".card")].map(caixa).filter((c) => c.width > 0 && c.height > 0),
      outros: intocaveis.flatMap((sel) => [...document.querySelectorAll(sel)]
        .map((e) => ({ sel, caixa: caixa(e) })).filter((o) => o.caixa.width > 0 && o.caixa.height > 0)),
      seloNoTopo: !!alvo && (el.contains(alvo) || alvo.contains(el)),
    };
  }, { classe, html, quem: QUEM_FALA.map((q) => ({ ...q })), intocaveis: [...INTOCAVEIS_DO_BALAO] });
}

const ondeEsta = (rotulo: string, b: Box): string =>
  `${rotulo} x ${Math.round(b.x)}..${Math.round(b.x + b.width)} y ${Math.round(b.y)}..${Math.round(b.y + b.height)}`;

for (const balao of BALOES_DA_CENA) {
  test(`o selo e os balões do topo e da direita (${balao.rotulo}) não se cobrem`, async ({ page }, ti) => {
    test.setTimeout(120_000);
    const vp = page.viewportSize()!;
    await mesaNaMao(page, 42, 2);
    const foto = await jogarAteOSelo(page, () => fotoDoSeloComBaloes(page, balao.classe, balao.html));
    test.skip(!foto, "a penalidade não caiu dentro do orçamento");
    const { selo, baloes } = foto!;
    expect(baloes.length, "faltou o card de quem fala").toBe(QUEM_FALA.length);

    // O selo continua por cima no próprio centro: nenhum balão o empurrou para trás de nada.
    expect(foto!.seloNoTopo, "o selo está na tela mas coberto").toBe(true);

    for (const { rotulo, caixa } of baloes) {
      const onde = `${ondeEsta(`balão ${rotulo}`, caixa as Box)}, ${ondeEsta("selo", selo as Box)}`;

      // ── 1 · O PEDIDO: o selo e o balão não se cobrem.
      expect(
        Math.round(overlapArea(caixa as Box, selo as Box)),
        `[${ti.project.name}] o selo e o balão ${rotulo} se cobrem (${onde})`,
      ).toBe(0);

      // ── 2 · O balão inteiro na tela.
      expect(insideViewport(caixa as Box, vp, 1), `[${ti.project.name}] o balão ${rotulo} saiu da tela (${onde})`).toBe(true);

      // ── 3 · E não foi parar em cima de carta (vaza e leque), botão, HUD nem card de jogador.
      for (const [i, carta] of foto!.cartas.entries()) {
        expect(Math.round(overlapArea(caixa as Box, carta as Box)), `[${ti.project.name}] o balão ${rotulo} cobre a carta ${i}`).toBe(0);
      }
      for (const { sel, caixa: alvo } of foto!.outros) {
        expect(Math.round(overlapArea(caixa as Box, alvo as Box)), `[${ti.project.name}] o balão ${rotulo} cobre ${sel}`).toBe(0);
      }
    }

    // ── 4 · Um balão não cobre o outro.
    const [a, b] = baloes;
    expect(
      Math.round(overlapArea(a.caixa as Box, b.caixa as Box)),
      `[${ti.project.name}] o balão ${a.rotulo} e o ${b.rotulo} se cobrem ` +
      `(${ondeEsta(a.rotulo, a.caixa as Box)}; ${ondeEsta(b.rotulo, b.caixa as Box)})`,
    ).toBe(0);

    if (PASTA) {
      const nome = balao.rotulo.replace(/[^\w]+/g, "-").replace(/^-|-$/g, "");
      await page.screenshot({ path: `${PASTA}/castigo-baloes-topo-direita-${nome}-${ti.project.name}.png` });
    }
  });
}
