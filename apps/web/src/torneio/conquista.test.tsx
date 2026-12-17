/**
 * A CONQUISTA FINAL (27/11/2026) — taça, campeão único, pódio dos quatro com os dados OFICIAIS.
 * Venceu a pessoa → "Parabéns"; venceu outro (bot) → o campeão verdadeiro, nunca "você venceu";
 * sem final concluída → sem pódio (nunca se inventa campeão). Confetes só com a festa ligada.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { parse } from "node-html-parser";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PartidaDoTorneio } from "./partidaDoTorneio.js";
import { jogarMesaDeBots } from "./simulacao.js";
import {
  avancarFase, campeao, criarTorneio, faseDaEliminacao, mesasDaFase, nomesDaMesa, registrarResultado, situacao, ID_DO_HUMANO, type Torneio,
} from "./orquestrador.js";
import { podioDoTorneio, TelaFim } from "./telas.js";
import { SEMENTES_DO_E2E, AVATAR_DO_E2E, MAO_DO_E2E } from "../../tests/fixtures/torneioDeterministico.js";

/** O torneio inteiro com o humano jogando como o Bot Normal (o caminho das sementes do e2e). */
function ateOFim(t0: Torneio): Torneio {
  let t = t0;
  for (let i = 0; i < 200; i++) {
    const s = situacao(t);
    if (s.tipo === "encerrado") return t;
    if (s.tipo === "simular") for (const m of s.mesas) t = registrarResultado(t, m.id, jogarMesaDeBots(nomesDaMesa(t, m), m.semente));
    else if (s.tipo === "jogar") t = registrarResultado(t, s.mesa.id, new PartidaDoTorneio(t, s.mesa).concluirComBots());
    else t = avancarFase(t);
  }
  throw new Error("não terminou");
}
const tela = (t: Torneio, festa = false) => parse(renderToStaticMarkup(
  <TelaFim torneio={t} campeaoId={campeao(t)!} onNovo={() => {}} onChave={() => {}} onSair={() => {}} festa={festa} />,
));

describe("o pódio oficial da mesa final", () => {
  for (const formato of ["mini16", "copa32"] as const) {
    it(`${formato}: os quatro na ordem da classificação registrada, com os pontos registrados`, () => {
      const t = ateOFim(criarTorneio(formato, SEMENTES_DO_E2E[formato].vitoria, AVATAR_DO_E2E, { qa: true, maoInicial: MAO_DO_E2E }));
      const final = mesasDaFase(t, t.mesas.reduce((f, m) => Math.max(f, m.fase), 0))[0];
      const p = podioDoTorneio(t);
      expect(p.map((l) => l.posicao)).toEqual([1, 2, 3, 4]);
      expect(p.map((l) => l.nome)).toEqual(final.resultado!.classificacao.ordem.map((id) => t.participantes[id].nome));
      expect(p.map((l) => l.pontos)).toEqual(final.resultado!.classificacao.ordem.map((id) => final.resultado!.fatos.pontos[final.assentos.indexOf(id)]));
      expect(p[0].nome).toBe(t.participantes[campeao(t)!].nome); // campeão único = 1º do pódio
      expect(p.filter((l) => l.eu).length).toBeLessThanOrEqual(1);
    });
  }

  it("sem final concluída: pódio vazio (nunca se inventa campeão)", () => {
    expect(podioDoTorneio(criarTorneio("mini16", 5, "leao"))).toEqual([]);
  });
});

describe("a tela da conquista", () => {
  it("a PESSOA campeã: taça, placa, pódio de 4, 'Parabéns' e a frase da vitória", () => {
    const t = ateOFim(criarTorneio("mini16", SEMENTES_DO_E2E.mini16.vitoria, AVATAR_DO_E2E, { qa: true, maoInicial: MAO_DO_E2E }));
    expect(campeao(t)).toBe(ID_DO_HUMANO);
    const r = tela(t, true);
    expect(r.querySelector(".tn-fim.tn-fim-venci")).not.toBeNull();
    expect(r.querySelector(".tn-taca")).not.toBeNull();
    expect(r.querySelectorAll(".tn-podio4 > li")).toHaveLength(4);
    expect(r.querySelector(".tn-degrau-1")!.classList.contains("tn-eu")).toBe(true);
    expect(r.querySelector(".tn-faixa-msg")!.text).toContain("Parabéns!");
    expect(r.querySelector(".tn-vitoria")!.text).toBe("Você venceu o mini-torneio!");
    expect(r.querySelectorAll(".tn-confete").length).toBeGreaterThan(0);
    expect(r.querySelector(".tn-conquista-chave .tn-chave")).not.toBeNull(); // a chave, só consulta
  });

  it("um BOT campeão: o campeão verdadeiro celebrado, a pessoa lê o próprio resultado, nunca que venceu", () => {
    let t = criarTorneio("mini16", SEMENTES_DO_E2E.mini16.eliminacao, AVATAR_DO_E2E, { qa: true, maoInicial: MAO_DO_E2E });
    t = ateOFim(t);
    expect(faseDaEliminacao(t)).toBe(0);
    const r = tela(t);
    const nomeDoCampeao = t.participantes[campeao(t)!].nome;
    expect(r.querySelector(".tn-fim-venci")).toBeNull();
    expect(r.querySelector(".tn-placa-campeao")!.getAttribute("aria-label")).toBe(`Campeão: ${nomeDoCampeao} (bot)`);
    expect(r.text).not.toMatch(/Parabéns|Você venceu/);
    expect(r.querySelector(".tn-faixa-msg")!.text).toMatch(/Você parou nas Mesas iniciais \(\dº\)/);
    expect(r.querySelectorAll(".tn-confete")).toHaveLength(0); // festa desligada
  });

  it("a festa respeita movimento reduzido e nunca captura toque (no CSS)", () => {
    const css = readFileSync(join(__dirname, "conquista.css"), "utf8");
    expect(css).toMatch(/@media \(prefers-reduced-motion:reduce\)\{ \.tn-confetes\{display:none;\} \}/);
    expect(css).toMatch(/\.tn-confetes\{[^}]*pointer-events:none/);
    expect(css).toMatch(/animation:tn-cai [\d.]+s ease-in 1 forwards/); // uma passada só
  });

  it("nenhuma promessa de prêmio: a conquista não fala em presente, recompensa ou XP", () => {
    const t = ateOFim(criarTorneio("mini16", SEMENTES_DO_E2E.mini16.vitoria, AVATAR_DO_E2E, { qa: true, maoInicial: MAO_DO_E2E }));
    expect(tela(t, true).text).not.toMatch(/presente|prêmio|recompensa|XP|🎁/i);
  });
});
