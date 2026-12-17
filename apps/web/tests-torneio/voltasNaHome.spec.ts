/**
 * AS VOLTAS ONLINE NA HOME (01/12/2026) — "↩ Voltar à sala" e "↩ Voltar ao torneio" embaixo de "Jogar com
 * amigos", no mesmo padrão das modalidades individuais, e sem cópia dentro do painel.
 *
 * Aqui: os estados (nenhuma, uma, a outra, as duas, com e sem os jogos individuais) e a geometria, com as
 * referências gravadas no aparelho. A volta de verdade, o abandono e o fim da sala, com o servidor real:
 * tests/saidaDaSala.spec.ts (sala) e tempoDoTorneio.spec.ts (torneio).
 */
import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const TELAS = [
  { width: 667, height: 375 }, { width: 740, height: 320 }, { width: 800, height: 360 },
  { width: 852, height: 300 }, { width: 852, height: 393 }, { width: 932, height: 430 },
  { width: 1280, height: 720 }, { width: 1600, height: 900 }, { width: 375, height: 812 },
];
const PARTIDA = readFileSync(new URL("../tests/fixtures/partidaQuaseNoFim.json", import.meta.url), "utf8").trim();
const SAVE_SOLO = JSON.stringify({ v: 3, formato: "mini16", semente: 5, avatar: "leao", qa: false, maoInicial: 1, resultados: {}, emPartida: null, partida: null, aVer: null, porBots: false });

test.beforeEach(({}, info) => { test.skip(info.project.name !== "800x360", "a spec fixa as próprias telas"); });

interface Estado { sala?: boolean; torneio?: boolean; individuais?: boolean; restaMs?: number }

/** Só na primeira carga: recarregar lê o que ficou. A credencial sem a marca de conferível não é perguntada. */
async function preparar(page: Page, e: Estado) {
  await page.addInitScript(({ e, partida, solo }) => {
    if (sessionStorage.getItem("preparado")) return;
    sessionStorage.setItem("preparado", "1");
    localStorage.setItem("king:e2e-sub", "00000000-0000-4000-d000-000000000077");
    localStorage.setItem("king.audio", JSON.stringify({ music: false, sfx: false, haptics: false, musicVol: 0, sfxVol: 0 }));
    localStorage.setItem("king:tutorial", JSON.stringify({ iniciado: true, concluido: true, passo: 0 }));
    if (e.sala) localStorage.setItem("king:recovery", "0315:credencial-de-teste");
    if (e.torneio) {
      localStorage.setItem("king:torneio-online", JSON.stringify({
        codigo: "123456", vistoEm: Date.now(), prazoAte: Date.now() + (e.restaMs ?? 290_000), quem: { nick: "Ana", avatar: "coruja" },
      }));
    }
    if (e.individuais) { localStorage.setItem("king:partida", partida); localStorage.setItem("king:torneio", solo); }
  }, { e, partida: PARTIDA, solo: SAVE_SOLO });
  await page.goto("/");
  await expect(page.getByRole("button", { name: /Jogar agora/ })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

const sala = (p: Page) => p.getByRole("button", { name: "Voltar à sala" });
const torneio = (p: Page) => p.getByRole("button", { name: /^Voltar ao torneio 123456/ });
const voltas = (p: Page) => p.locator(".home .tn-continuar");

async function foto(page: Page, nome: string) {
  const dir = process.env.KING_TELAS_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${nome}.png`) });
}

const ESTADOS: { nome: string; e: Estado; textos: (string | RegExp)[] }[] = [
  { nome: "nenhuma", e: {}, textos: [] },
  { nome: "so-sala", e: { sala: true }, textos: ["↩ Voltar à sala"] },
  { nome: "so-torneio", e: { torneio: true }, textos: [/^↩ Voltar ao torneio · 4:\d\d$/] },
  { nome: "as-duas", e: { sala: true, torneio: true }, textos: ["↩ Voltar à sala", /^↩ Voltar ao torneio · 4:\d\d$/] },
  {
    nome: "tudo", e: { sala: true, torneio: true, individuais: true },
    textos: ["↩ Continuar partida", "↩ Continuar mini-torneio", "↩ Voltar à sala", /^↩ Voltar ao torneio · 4:\d\d$/],
  },
];

for (const { nome, e, textos } of ESTADOS) {
  test(`${nome}: só as voltas válidas, cada uma embaixo do seu botão, em todas as telas`, async ({ page }) => {
    await preparar(page, e);
    await expect(voltas(page)).toHaveText(textos, { timeout: 5_000 });
    for (const tela of TELAS) {
      const onde = `${nome} ${tela.width}x${tela.height}`;
      await page.setViewportSize(tela);
      await page.waitForTimeout(150);
      await foto(page, `${nome}-${tela.width}x${tela.height}`);
      const g = await page.evaluate(() => {
        const r = (el: Element) => { const b = el.getBoundingClientRect(); return { l: b.left, d: b.right, t: b.top, b: b.bottom, m: (b.left + b.right) / 2, h: b.height }; };
        const home = document.querySelector(".home")!;
        const botoes = [...document.querySelectorAll(".home .row button")].map(r);
        let sobrepostos = 0;
        for (let i = 0; i < botoes.length; i++) for (let j = i + 1; j < botoes.length; j++) {
          const [a, b] = [botoes[i], botoes[j]];
          if (a.l < b.d - 0.5 && b.l < a.d - 0.5 && a.t < b.b - 0.5 && b.t < a.b - 0.5) sobrepostos++;
        }
        return {
          colunas: [...document.querySelectorAll(".home .hm-modalidade")].map((c) => ({
            jogar: r(c.querySelector(".btn")!), voltas: [...c.querySelectorAll(".tn-continuar")].map(r),
          })),
          cortado: [...document.querySelectorAll(".home .row button")].some((b) => b.scrollWidth > b.clientWidth + 1),
          lateral: document.documentElement.scrollWidth > innerWidth || home.scrollWidth > home.clientWidth,
          estilos: new Set([...document.querySelectorAll(".home .tn-continuar")].map((b) => {
            const s = getComputedStyle(b);
            return [s.color, s.backgroundColor, s.border, s.borderRadius, s.fontFamily, s.fontSize, s.fontWeight, s.height].join("|");
          })).size,
          sobrepostos, largura: innerWidth, altura: innerHeight,
        };
      });
      expect(g.colunas, onde).toHaveLength(3);
      expect(g.lateral, onde).toBe(false);
      expect(g.sobrepostos, onde).toBe(0);
      expect(g.cortado, onde).toBe(false);
      expect(g.estilos, `${onde}: um estilo só`).toBe(textos.length ? 1 : 0);
      for (const c of g.colunas) {
        let acima = c.jogar;
        // "Jogar agora" é mais alto que os outros: a primeira volta espera o botão mais alto DA LINHA, e mais nada.
        const maisAlto = Math.max(...g.colunas.filter((x) => Math.abs(x.jogar.t - c.jogar.t) < 15).map((x) => x.jogar.h));
        for (const [i, v] of c.voltas.entries()) {
          expect(v.t - acima.b, `${onde}: perto do botão de cima`).toBeGreaterThanOrEqual(i === 0 ? 10 : 6);
          expect(v.t - acima.b, `${onde}: perto do botão de cima`).toBeLessThanOrEqual(i === 0 ? 14 + maisAlto - c.jogar.h + 1 : 9);
          expect(Math.abs(v.m - c.jogar.m), `${onde}: no mesmo eixo`).toBeLessThanOrEqual(1);
          expect(v.h, onde).toBeGreaterThanOrEqual(34);
          for (const [a, b] of [[v.l, 0], [g.largura, v.d], [v.t, 0], [g.altura, v.b]]) expect(a, `${onde}: na tela`).toBeGreaterThanOrEqual(b);
          acima = v;
        }
      }
      // Na mesma linha, a primeira volta de cada modalidade fica na mesma altura.
      const comVolta = g.colunas.filter((c) => c.voltas.length);
      for (const a of comVolta) for (const b of comVolta) {
        if (Math.abs(a.jogar.t - b.jogar.t) < 15) expect(Math.abs(a.voltas[0].t - b.voltas[0].t), `${onde}: alinhadas`).toBeLessThanOrEqual(1);
      }
    }
    // O PAINEL não repete nada, e continua abrindo e fechando.
    await page.setViewportSize({ width: 852, height: 393 });
    await page.getByRole("button", { name: "Jogar com amigos" }).click();
    await expect(page.locator(".hm-online")).toBeVisible();
    await expect(page.locator(".hm-online").getByRole("button", { name: /Voltar/ })).toHaveCount(0);
    await expect(voltas(page)).toHaveText(textos);
    await foto(page, `${nome}-painel-852x393`);
    // RECARREGAR mantém exatamente as mesmas.
    await page.reload();
    await expect(voltas(page)).toHaveText(textos, { timeout: 5_000 });
    await expect(page.locator(".hm-online")).toHaveCount(0);
  });
}

test("EXPIRAÇÃO: o contador anda, e só a volta do torneio some no fim do prazo, inclusive ao recarregar", async ({ page }) => {
  await preparar(page, { sala: true, torneio: true, individuais: true, restaMs: 6_000 });
  await expect(torneio(page)).toHaveText(/ · 0:0[1-6]$/);
  await expect(torneio(page)).toHaveCount(0, { timeout: 10_000 });
  for (const recarregar of [false, true]) {
    if (recarregar) await page.reload();
    await expect(voltas(page)).toHaveText(["↩ Continuar partida", "↩ Continuar mini-torneio", "↩ Voltar à sala"], { timeout: 5_000 });
  }
});

test("FALHA TEMPORÁRIA: sem rede, o toque volta direto, explica e não apaga nenhuma referência", async ({ page }) => {
  await preparar(page, { sala: true, torneio: true });
  const refs = () => page.evaluate(() => [localStorage.getItem("king:recovery"), JSON.parse(localStorage.getItem("king:torneio-online") ?? "null")?.codigo]);
  await page.route("**/matchmake/**", (r) => r.abort());
  await sala(page).click();
  await expect(page.locator(".hm-avdialogo"), "sem pedir o avatar").toHaveCount(0);
  await expect(page.locator(".hm-online .hm-aviso-convite")).toBeVisible({ timeout: 30_000 });
  expect(await refs()).toEqual(["0315:credencial-de-teste", "123456"]);
  await expect(sala(page)).toBeVisible({ timeout: 5_000 });
  await torneio(page).click();
  await expect(page.locator(".hm-avdialogo"), "sem pedir o avatar").toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Mini-torneio online" })).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(1_500);
  expect(await refs()).toEqual(["0315:credencial-de-teste", "123456"]);
  await page.getByRole("button", { name: /Início/ }).first().click();
  await expect(voltas(page)).toHaveCount(2, { timeout: 5_000 });
});
