/**
 * O BALÃO SOCIAL NA MESA — UM LADO POR ASSENTO.
 *
 * ══ O QUE A MEDIÇÃO ENCONTROU ══
 *
 * O relato foi que a mensagem de uma jogadora lateral colidia com o card de Trunfo. Medindo os
 * quatro assentos numa partida real com trunfo, TRÊS estavam errados:
 *
 *   • ESQUERDA — subia direto para dentro do card de Trunfo, que mora na mesma coluna, logo
 *     acima do card. A 852x300: balão x 18..144 / y 135..159 contra trunfo x 9..127 / y 99..144.
 *   • TOPO — o card subiu numa rodada anterior e acima dele não sobrou nada. O balão nascia em
 *     y −11: inteiramente fora da tela. Ninguém nunca viu uma mensagem do jogador de cima.
 *   • VOCÊ — ancorado por `right:0` num card de 90px, um balão de 126px começava em x −35.
 *     Também fora da tela, e é por isso que "nem quem enviou via".
 *   • DIREITA — o único correto, e o único que não mudou.
 *
 * ══ POR QUE ESTE TESTE INJETA O BALÃO ══
 *
 * Fazer um bot mandar mensagem não é possível, e esperar que a distribuição entregue os quatro
 * assentos falando seria testar a sorte. A POSIÇÃO do balão é CSS puro ancorado no card do
 * assento — não depende de quem falou, nem do texto. Injetar um balão em cada card mede a mesma
 * geometria que o produto produz, nos quatro, de forma determinística. O texto injetado é a frase
 * MAIS LONGA do catálogo fechado, que é o pior caso de largura.
 *
 * O que o teste NÃO faz é afirmar que a mensagem chega — isso é `socialPlacar.spec.ts`, com dois
 * clientes de verdade e o servidor no meio.
 */
import { test, expect, type Page } from "@playwright/test";
import { SEL, iniciarPartidaLocal } from "./helpers/mesa.js";
import { insideViewport, overlapArea, type Box } from "./helpers/geometry.js";

const PASTA = process.env.KING_SHOTS;
/** A pior largura possível: 23 caracteres, a maior frase de `social.ts`. */
const FRASE_MAIS_LONGA = "−160 com carinho 😈";

const ASSENTOS = [
  { sel: ".youtag", rotulo: "jogador inferior" },
  { sel: ".opp.left", rotulo: "lateral esquerdo" },
  { sel: ".opp.top", rotulo: "jogador superior" },
  { sel: ".opp.right", rotulo: "lateral direito" },
] as const;

/** Tudo que o balão não pode cobrir. Cartas entram por último, e todas. */
const INTOCAVEIS = [
  ".trumpslot", ".hud", ".topbtn", ".mprelogio", ".confirmchip", ".castigo",
] as const;

async function mesaPositivaComTrunfo(page: Page): Promise<boolean> {
  await page.addInitScript(() => {
    try {
      window.localStorage.setItem("king.audio",
        JSON.stringify({ music: false, sfx: false, haptics: false, musicVol: 0, sfxVol: 0 }));
      window.localStorage.setItem("king:tutorial",
        JSON.stringify({ iniciado: true, concluido: true, passo: 0 }));
    } catch { /* headless sem storage: segue */ }
  });
  // A mão 7 é positiva: é ela que faz nascer o card de Trunfo, que é o vizinho em disputa.
  await page.goto("/?seed=42&mao=7");
  await iniciarPartidaLocal(page);
  await expect(page.locator(SEL.hud)).toBeVisible({ timeout: 20_000 });
  for (let i = 0; i < 40; i++) {
    if (await page.locator(".trumpslot").count()) return true;
    const t = page.locator(".trumpbtn").first();
    if (await t.count()) { await t.click({ timeout: 4000 }).catch(() => {}); continue; }
    await page.waitForTimeout(200);
  }
  return (await page.locator(".trumpslot").count()) > 0;
}

/** Põe um balão no card do assento e devolve a caixa dele. Remove tudo ao sair. */
async function balaoEm(page: Page, sel: string): Promise<Box | null> {
  return page.evaluate(({ sel, texto }) => {
    document.querySelectorAll(".balao").forEach((n) => n.remove());
    const card = document.querySelector(sel);
    if (!card) return null;
    const b = document.createElement("span");
    b.className = "balao";
    b.textContent = texto;
    card.appendChild(b);
    const r = b.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  }, { sel, texto: FRASE_MAIS_LONGA });
}

async function caixasDe(page: Page, sel: string): Promise<Box[]> {
  const caixas: Box[] = [];
  for (const el of await page.locator(sel).all()) {
    const b = await el.boundingBox();
    if (b && b.width > 0 && b.height > 0) caixas.push(b as Box);
  }
  return caixas;
}

for (const assento of ASSENTOS) {
  test(`o balão do ${assento.rotulo} não cobre o Trunfo nem carta nenhuma`, async ({ page }, ti) => {
    test.setTimeout(120_000);
    const vp = page.viewportSize()!;
    test.skip(!(await mesaPositivaComTrunfo(page)), "a mão positiva não montou dentro do orçamento");

    const balao = await balaoEm(page, assento.sel);
    expect(balao, `o card do ${assento.rotulo} não existe nesta mesa`).not.toBeNull();

    // ── 1 · ESTÁ NA TELA. Foi assim que o do topo e o do jogador local se perderam: nasciam em
    //        coordenada negativa e ninguém nunca os viu.
    expect(
      insideViewport(balao!, vp, 1),
      `[${ti.project.name}] o balão do ${assento.rotulo} saiu da tela: ` +
      `x ${Math.round(balao!.x)}..${Math.round(balao!.x + balao!.width)}, ` +
      `y ${Math.round(balao!.y)}..${Math.round(balao!.y + balao!.height)}`,
    ).toBe(true);

    // ── 2 · NÃO COBRE O TRUNFO. Feedback passageiro não esconde informação permanente.
    for (const sel of INTOCAVEIS) {
      for (const [i, alvo] of (await caixasDe(page, sel)).entries()) {
        expect(
          Math.round(overlapArea(balao!, alvo)),
          `[${ti.project.name}] o balão do ${assento.rotulo} cobre ${sel}[${i}]`,
        ).toBe(0);
      }
    }

    // ── 3 · NEM CARTA NENHUMA: as da vaza e as do leque.
    for (const [i, carta] of (await caixasDe(page, ".card")).entries()) {
      expect(
        Math.round(overlapArea(balao!, carta)),
        `[${ti.project.name}] o balão do ${assento.rotulo} cobre a carta ${i}`,
      ).toBe(0);
    }

    // ── 4 · NEM CARD DE JOGADOR NENHUM, INCLUSIVE O DO PRÓPRIO REMETENTE.
    //        Cobrir o card de quem falou parecia barato e não é: ele diz quem é a pessoa, quanto
    //        ela tem e quantas cartas restam. Foi essa exigência que derrubou a colocação
    //        anterior e mandou os balões para as faixas laterais.
    for (const outro of ASSENTOS) {
      for (const alvo of await caixasDe(page, outro.sel)) {
        expect(
          Math.round(overlapArea(balao!, alvo)),
          `[${ti.project.name}] o balão do ${assento.rotulo} cobre o card do ${outro.rotulo}`,
        ).toBe(0);
      }
    }

    if (PASTA) {
      const nome = assento.rotulo.replace(/[^\w]+/g, "-");
      await page.screenshot({ path: `${PASTA}/social-trunfo-${nome}-${ti.project.name}.png` });
    }
  });
}

/**
 * OS QUATRO AO MESMO TEMPO.
 *
 * Um por vez prova que cada direção é livre. Os quatro juntos provam que as direções não foram
 * escolhidas para o mesmo lugar — que é o erro fácil de cometer quando se resolve um assento de
 * cada vez.
 */
test("os quatro balões coexistem sem se cobrirem", async ({ page }, ti) => {
  test.setTimeout(120_000);
  const vp = page.viewportSize()!;
  test.skip(!(await mesaPositivaComTrunfo(page)), "a mão positiva não montou dentro do orçamento");

  const caixas = await page.evaluate(({ alvos, texto }) => {
    document.querySelectorAll(".balao").forEach((n) => n.remove());
    const out: { rotulo: string; caixa: { x: number; y: number; width: number; height: number } }[] = [];
    for (const { sel, rotulo } of alvos) {
      const card = document.querySelector(sel);
      if (!card) continue;
      const b = document.createElement("span");
      b.className = "balao";
      b.textContent = texto;
      card.appendChild(b);
    }
    for (const { sel, rotulo } of alvos) {
      const b = document.querySelector(`${sel} .balao`);
      if (!b) continue;
      const r = b.getBoundingClientRect();
      out.push({ rotulo, caixa: { x: r.x, y: r.y, width: r.width, height: r.height } });
    }
    return out;
  }, { alvos: ASSENTOS.map((a) => ({ sel: a.sel, rotulo: a.rotulo })), texto: FRASE_MAIS_LONGA });

  expect(caixas.length, "nem todos os assentos têm card nesta mesa").toBe(ASSENTOS.length);
  for (const { rotulo, caixa } of caixas) {
    expect(insideViewport(caixa as Box, vp, 1), `${rotulo} fora da tela`).toBe(true);
  }
  for (let i = 0; i < caixas.length; i++) {
    for (let j = i + 1; j < caixas.length; j++) {
      expect(
        Math.round(overlapArea(caixas[i].caixa as Box, caixas[j].caixa as Box)),
        `[${ti.project.name}] o balão de ${caixas[i].rotulo} cobre o de ${caixas[j].rotulo}`,
      ).toBe(0);
    }
  }

  if (PASTA) await page.screenshot({ path: `${PASTA}/social-quatro-assentos-${ti.project.name}.png` });
});

/**
 * NÃO REGRESSÃO: SOCIAL × TRUNFO, medido isoladamente.
 *
 * O card de Trunfo foi o primeiro a ser reportado e é o mais caro de cobrir: ele é informação
 * PERMANENTE e estratégica, enquanto o balão dura segundos. Os testes acima já o incluem entre os
 * intocáveis, mas ele merece uma asserção com nome próprio — quando falhar, a mensagem tem de
 * dizer "trunfo", não "um dos intocáveis".
 *
 * E mede a distância, não só a ausência de sobreposição: encostar sem cruzar já é aviso de que a
 * faixa está fechando.
 */
test("nenhum balão encosta no card de Trunfo", async ({ page }, ti) => {
  test.setTimeout(120_000);
  test.skip(!(await mesaPositivaComTrunfo(page)), "a mão positiva não montou dentro do orçamento");

  const trunfo = (await caixasDe(page, ".trumpslot"))[0];
  expect(trunfo, "esta mão não tem card de trunfo").toBeTruthy();

  for (const assento of ASSENTOS) {
    const balao = await balaoEm(page, assento.sel);
    if (!balao) continue;
    expect(
      Math.round(overlapArea(balao, trunfo)),
      `[${ti.project.name}] o balão do ${assento.rotulo} COBRE o card de Trunfo`,
    ).toBe(0);

    // E não encosta: se a folga chegar a zero, a próxima mudança de tipografia volta a colidir.
    const folga = Math.max(
      trunfo.x - (balao.x + balao.width), balao.x - (trunfo.x + trunfo.width),
      trunfo.y - (balao.y + balao.height), balao.y - (trunfo.y + trunfo.height),
    );
    expect(
      Math.round(folga),
      `[${ti.project.name}] o balão do ${assento.rotulo} está colado no Trunfo`,
    ).toBeGreaterThan(0);
  }

  if (PASTA) await page.screenshot({ path: `${PASTA}/social-trunfo-nao-regressao-${ti.project.name}.png` });
});

/**
 * AS FRASES DO RELATO, no tamanho novo.
 *
 * Os testes acima usam a MAIOR frase do catálogo, que é o pior caso de largura. Estas duas são as
 * que apareceram no aparelho — "Segura essa!" e "Essa doeu" — e o que se cobra delas é o oposto:
 * que sejam grandes. Elas têm 12 e 9 caracteres e não deveriam pagar pelo pior caso.
 */
for (const frase of ["Segura essa!", "Essa doeu 😅"]) {
  test(`"${frase}" fica legível e sem sobrepor nada`, async ({ page }, ti) => {
    test.setTimeout(120_000);
    const vp = page.viewportSize()!;
    test.skip(!(await mesaPositivaComTrunfo(page)), "a mão positiva não montou dentro do orçamento");

    const caixas = await page.evaluate(({ alvos, texto }) => {
      document.querySelectorAll(".balao").forEach((n) => n.remove());
      for (const sel of alvos) {
        const card = document.querySelector(sel);
        if (!card) continue;
        const b = document.createElement("span");
        b.className = "balao";
        b.textContent = texto;
        card.appendChild(b);
      }
      return [...document.querySelectorAll(".balao")].map((b) => {
        const r = b.getBoundingClientRect();
        const cs = getComputedStyle(b);
        return {
          x: r.x, y: r.y, width: r.width, height: r.height,
          fonte: parseFloat(cs.fontSize), linhas: Math.round(r.height / parseFloat(cs.lineHeight)),
        };
      });
    }, { alvos: ASSENTOS.map((a) => a.sel), texto: frase });

    expect(caixas.length).toBe(ASSENTOS.length);
    for (const c of caixas) {
      // GRANDE: o corpo antigo era `--ui * .82`; nenhuma superfície ficou abaixo de `.88`.
      //
      // A métrica de legibilidade é o CORPO DA LETRA, não a altura da pílula: nos corredores
      // estreitos ela mede ~21px para um corpo de 11px, e é perfeitamente lida. A altura entra só
      // como guarda contra caixa COLAPSADA — foi assim que o balão do placar passou despercebido
      // com 15px de altura e o texto cortado.
      expect(c.fonte, "o balão encolheu").toBeGreaterThanOrEqual(11);
      expect(c.height, "a caixa do balão colapsou").toBeGreaterThanOrEqual(c.fonte * 1.6);
      // UMA LINHA: frases curtas não têm por que quebrar.
      expect(c.linhas, `"${frase}" quebrou em ${c.linhas} linhas`).toBe(1);
      expect(insideViewport(c as Box, vp, 1), "saiu da tela").toBe(true);
    }

    // E nada de sobreposição, nem entre eles nem com carta/trunfo/HUD/botões.
    const proibidos = [...INTOCAVEIS, ".card", ...ASSENTOS.map((a) => a.sel)];
    for (const c of caixas) {
      for (const sel of proibidos) {
        for (const alvo of await caixasDe(page, sel)) {
          expect(Math.round(overlapArea(c as Box, alvo)), `cobre ${sel}`).toBe(0);
        }
      }
    }

    if (PASTA) {
      const nome = frase.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");
      await page.screenshot({ path: `${PASTA}/social-frase-${nome}-${ti.project.name}.png` });
    }
  });
}

/**
 * AS REAÇÕES (Entrega C) — o balão de EMOJI GRANDE é mais largo e mais alto que o das frases. O pior
 * caso de largura é "Pegou fogo!". Em cada assento, nos treze tamanhos, ele precisa ficar INTEIRO na
 * tela e não cobrir carta, Trunfo, HUD, botões do topo, relógio nem o card de outro jogador. Mede
 * depois da entrada (o estouro anima o emoji, não a caixa).
 */
test("o balão de REAÇÃO (o mais largo, 'Pegou fogo!') cabe em cada assento e não cobre nada do jogo", async ({ page }, ti) => {
  test.setTimeout(120_000);
  const vp = page.viewportSize()!;
  test.skip(!(await mesaPositivaComTrunfo(page)), "a mão positiva não montou dentro do orçamento");
  for (const assento of ASSENTOS) {
    await page.evaluate((sel) => {
      document.querySelectorAll(".balao").forEach((n) => n.remove());
      const card = document.querySelector(sel);
      if (!card) return;
      const b = document.createElement("span");
      b.className = "balao reacao r-fogo";
      b.innerHTML = '<i class="rc-emoji">🔥</i><span class="rc-txt">Pegou fogo!</span>';
      card.appendChild(b);
    }, assento.sel);
    await page.waitForTimeout(450);
    const caixa = (await page.locator(".balao.reacao").boundingBox()) as Box;
    expect(caixa, `${assento.rotulo}: balão não apareceu`).toBeTruthy();
    expect(insideViewport(caixa, vp, 1), `${assento.rotulo}: saiu da tela`).toBe(true);
    const proibidos = [...INTOCAVEIS, ".card", ...ASSENTOS.filter((a) => a.sel !== assento.sel).map((a) => a.sel)];
    for (const sel of proibidos) {
      for (const alvo of await caixasDe(page, sel)) {
        expect(Math.round(overlapArea(caixa, alvo)), `${assento.rotulo}: cobre ${sel}`).toBe(0);
      }
    }
    if (PASTA) {
      const nome = assento.rotulo.replace(/[^A-Za-z0-9]+/g, "-");
      await page.screenshot({ path: `${PASTA}/social-reacao-${nome}-${ti.project.name}.png` });
    }
  }
});

/**
 * O BALÃO DA ESQUERDA NÃO COBRE A CARTA QUE A VAZA ACABOU DE RECEBER (rodada F).
 *
 * Os testes acima medem a mesa ANTES da primeira jogada: sem carta na vaza. Com a vaza completa
 * (4 cartas), o balão do jogador da ESQUERDA, centrado no card dele, cobria a carta que ele mesmo
 * jogou (`.trick .slot.l`) a 667x375: 499 px² da frase longa e 101 px² da reação na mão negativa
 * (?mao=2); 136 e 26 px² na positiva (?mao=7). A correção é vertical (ver `theme.css`).
 *
 * A vaza completa só fica na mesa durante a pausa de leitura (`TEMPOS.leituraDaVaza`, 1150 ms) e some
 * em seguida. Por isso a medição é SÍNCRONA, numa única passada dentro da página: espera o pouso das
 * cartas (as animações do Web Animations terminam), injeta cada balão com a entrada desligada
 * (`animation:none`: só a posição FINAL interessa) e lê as caixas no mesmo instante. Se a vaza
 * já foi recolhida, a passada devolve null e o laço joga a vaza seguinte.
 *
 * O que se cobra aqui são as cartas da VAZA. O leque de uma mão já em andamento (10 cartas) é maior que o de
 * 13 e, a 800x300 com trunfo, a reação 'Pegou fogo!' da esquerda roça uma carta dele (48 px²): é outro achado,
 * anterior a esta rodada e fora do pedido; fica registrado no relatório e não entra neste teste.
 */
const BALOES_DA_VAZA = [
  { nome: "frase longa", classe: "balao", html: FRASE_MAIS_LONGA },
  { nome: "Essa doeu", classe: "balao", html: "Essa doeu 😅" },
  { nome: "Pegou fogo!", classe: "balao reacao r-fogo", html: '<i class="rc-emoji">🔥</i><span class="rc-txt">Pegou fogo!</span>' },
] as const;

interface Medida { assento: string; balao: string; caixa: Box; sobre: number[]; naTela: boolean; intocaveis: string[] }

async function medirBaloesNaVaza(page: Page): Promise<Medida[] | null> {
  return page.evaluate(async ({ assentos, baloes, intocaveis }) => {
    await Promise.all(document.getAnimations().map((a) => a.finished.then(() => null, () => null)));
    if (document.querySelectorAll(".trick .card").length < 4) return null;
    const caixa = (e: Element) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; };
    const area = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
      Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
      Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
    const cartas = [...document.querySelectorAll(".trick .card")].map(caixa).filter((c) => c.width > 0 && c.height > 0);
    const out: Medida[] = [];
    for (const a of assentos) {
      for (const b of baloes) {
        document.querySelectorAll(".balao").forEach((n) => n.remove());
        const card = document.querySelector(a.sel);
        if (!card) continue;
        const el = document.createElement("span");
        el.className = b.classe;
        el.style.animation = "none";
        el.innerHTML = b.html;
        card.appendChild(el);
        const c = caixa(el);
        // o que o balão também não pode cobrir: HUD, botões, trunfo, chip de teclas, relógio e os cards dos 4 assentos
        const cobertos = [...intocaveis, ...assentos.map((x) => x.sel)].flatMap((sel) =>
          [...document.querySelectorAll(sel)].map((e) => ({ sel, c: caixa(e) })))
          .filter((o) => o.c.width > 0 && o.c.height > 0 && Math.round(area(c, o.c)) > 0).map((o) => `${o.sel} ${Math.round(area(c, o.c))}px²`);
        out.push({
          assento: a.rotulo, balao: b.nome, caixa: c, intocaveis: cobertos,
          sobre: cartas.map((k) => Math.round(area(c, k))),
          naTela: c.x >= -1 && c.y >= -1 && c.x + c.width <= window.innerWidth + 1 && c.y + c.height <= window.innerHeight + 1,
        });
      }
    }
    document.querySelectorAll(".balao").forEach((n) => n.remove());
    return out;
  }, { assentos: ASSENTOS.map((a) => ({ sel: a.sel, rotulo: a.rotulo })), baloes: BALOES_DA_VAZA.map((b) => ({ ...b })), intocaveis: [...INTOCAVEIS, ".keyhint"] });
}

for (const mao of [7, 2]) {
  test(`com a vaza completa, nenhum balão cobre carta da vaza · mão ${mao}`, async ({ page }, ti) => {
    test.setTimeout(120_000);
    await page.addInitScript(() => {
      try {
        window.localStorage.setItem("king.audio",
          JSON.stringify({ music: false, sfx: false, haptics: false, musicVol: 0, sfxVol: 0 }));
        window.localStorage.setItem("king:tutorial",
          JSON.stringify({ iniciado: true, concluido: true, passo: 0 }));
      } catch { /* headless sem storage: segue */ }
    });
    await page.goto(`/?seed=42&mao=${mao}`);
    await iniciarPartidaLocal(page);
    await expect(page.locator(SEL.hud)).toBeVisible({ timeout: 20_000 });

    let medidas: Medida[] | null = null;
    const limite = Date.now() + 90_000;
    while (Date.now() < limite && !medidas) {
      if ((await page.locator(SEL.trickCard).count()) >= 4) {
        medidas = await medirBaloesNaVaza(page);
        if (medidas) break;
        continue;
      }
      const t = page.locator(".trumpbtn").first();
      if (await t.count()) { await t.click({ timeout: 4000 }).catch(() => {}); continue; }
      const carta = page.locator(SEL.handCardLegal).first();
      if (await carta.count()) {
        await carta.click({ timeout: 4000 }).catch(() => {});
        if (await page.locator(SEL.handCardSelected).count()) {
          await page.locator(SEL.handCardSelected).first().click({ timeout: 4000 }).catch(() => {});
        }
        continue;
      }
      await page.waitForTimeout(40);
    }
    expect(medidas, "nenhuma vaza completa foi medida dentro do orçamento").not.toBeNull();
    expect(medidas!.length, "faltou assento ou balão na medição").toBe(ASSENTOS.length * BALOES_DA_VAZA.length);
    for (const m of medidas!) {
      expect(m.naTela, `[${ti.project.name}] mão ${mao} · ${m.assento} (${m.balao}): saiu da tela`).toBe(true);
      expect(m.intocaveis, `[${ti.project.name}] mão ${mao} · o balão do ${m.assento} (${m.balao}) cobre`).toEqual([]);
      m.sobre.forEach((px, i) => {
        expect(px, `[${ti.project.name}] mão ${mao} · o balão do ${m.assento} (${m.balao}) cobre a carta ${i}`).toBe(0);
      });
    }
  });
}
