/**
 * CONSULTAR A CHAVE DURANTE A PARTIDA DO MINI-TORNEIO CONTRA BOTS (o solo).
 *
 * Render estático (Node puro, como o resto da suíte): o painel, o destaque da mesa atual, a ausência
 * de cartas e — na fonte — as garantias que um render não alcança: a consulta não grava o save, não
 * mexe no prazo de ausência, não troca de tela, não recria a Mesa e não existe fora do torneio. O
 * clique, o teclado, o VOLTAR do aparelho, o prazo e as telas são conferidos no app buildado:
 * tests/consultaDaChaveSolo.spec.ts.
 *
 * O padrão é o do mini-torneio online (online/consultaDaChave.test.tsx, commit d950fa6): o mesmo
 * botão da Mesa, o mesmo contrato do painel.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { parse, type HTMLElement } from "node-html-parser";
import { KingGame } from "../game/kingGame.js";
import { Mesa } from "../ui/Mesa.js";
import { AVISO_DA_CONSULTA_SOLO, ConsultaDaChave } from "./ConsultaDaChave.js";
import { jogarMesaDeBots } from "./simulacao.js";
import {
  avancarFase, criarTorneio, nomesDaMesa, registrarResultado, situacao, ID_DO_HUMANO, type Torneio,
} from "./orquestrador.js";
import type { FatosDaMesa } from "./desempate.js";

const noop = () => {};
const fonte = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
const MODO = fonte("./ModoTorneio.tsx");
const CONSULTA = fonte("./ConsultaDaChave.tsx");
const MESA = fonte("../ui/Mesa.tsx");
/** Só a parte executável: comentários explicam o que NÃO se faz, e citam os nomes de propósito. */
const codigo = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

/** Até a vez do humano: as mesas de bots jogadas de verdade (motor e bots do jogo). */
function ateJogar(t0: Torneio): Torneio {
  let t = t0;
  for (;;) {
    const s = situacao(t);
    if (s.tipo === "simular") for (const m of s.mesas) t = registrarResultado(t, m.id, jogarMesaDeBots(nomesDaMesa(t, m), m.semente));
    else if (s.tipo === "avancar") t = avancarFase(t);
    else return t;
  }
}
const minhaMesa = (t: Torneio) => { const s = situacao(t); if (s.tipo !== "jogar") throw new Error(s.tipo); return s.mesa; };
/** O humano termina em 1º (avança), onde quer que sente. Somas oficiais da partida inteira (0 e −1300). */
function venci(t: Torneio): FatosDaMesa {
  const meu = minhaMesa(t).assentos.indexOf(ID_DO_HUMANO);
  const gira = <T,>(xs: T[]) => xs.map((_, i) => xs[(i - meu + 4) % 4]);
  return { pontos: gira([300, 100, -150, -250]), negativas: gira([-100, -300, -400, -500]), ilesas: gira([3, 1, 0, 0]) };
}

const mini16 = () => ateJogar(criarTorneio("mini16", 7, "sapo"));
const copa32 = () => ateJogar(criarTorneio("copa32", 11, "sapo"));
const consulta = (t: Torneio, atual = minhaMesa(t).id): HTMLElement =>
  parse(renderToStaticMarkup(<ConsultaDaChave torneio={t} atual={atual} onFechar={noop} />));

describe("o painel da consulta (solo)", () => {
  it("diálogo acessível: título, aviso e o Voltar ao jogo como única ação", () => {
    const root = consulta(mini16());
    const dlg = root.querySelector("[role=dialog]")!;
    expect(dlg.getAttribute("aria-modal")).toBe("true");
    expect(root.querySelector(`#${dlg.getAttribute("aria-labelledby")}`)!.text).toBe("🏆 Chave do mini-torneio");
    expect(root.querySelector(".tn-consulta-aviso")!.text).toBe(AVISO_DA_CONSULTA_SOLO);
    expect(root.querySelectorAll("button").map((b) => b.text)).toEqual(["Voltar ao jogo"]);
  });

  it("16: a chave inteira — 3 fases, 4 mesas sorteadas + 2 + 1 a definir, nomes e bichos dos 16", () => {
    const root = consulta(mini16());
    expect(root.querySelectorAll(".tn-col").map((c) => c.querySelector(".tn-col-titulo")!.text)).toEqual(["Mesas iniciais", "Semifinal", "Final"]);
    expect(root.querySelectorAll(".tn-col").map((c) => c.querySelectorAll(".tn-mesa").length)).toEqual([4, 2, 1]);
    expect(root.querySelectorAll(".tn-mesa-vaga")).toHaveLength(3);
    const inicial = root.querySelectorAll(".tn-col")[0];
    expect(inicial.querySelectorAll(".tn-linha")).toHaveLength(16);
    expect(inicial.querySelectorAll(".tn-av").every((a) => a.text.trim().length > 0)).toBe(true);
    expect(root.querySelectorAll(".tn-linha.tn-eu")).toHaveLength(1);
  });

  it("32: a Copa Completa inteira — 4 fases, 8 + 4 + 2 + 1 mesas", () => {
    const root = consulta(copa32());
    expect(root.querySelector("h2")!.text).toBe("🏆 Chave da Copa Completa");
    expect(root.querySelectorAll(".tn-col").map((c) => c.querySelector(".tn-col-titulo")!.text)).toEqual(["Mesas iniciais", "Quartas de final", "Semifinal", "Final"]);
    expect(root.querySelectorAll(".tn-col").map((c) => c.querySelectorAll(".tn-mesa").length)).toEqual([8, 4, 2, 1]);
    expect(root.querySelectorAll(".tn-col")[0].querySelectorAll(".tn-linha")).toHaveLength(32);
  });

  it("a mesa em que estou jogando em destaque (e só ela), dentro do meu caminho", () => {
    const t = mini16();
    const root = consulta(t);
    const agora = root.querySelectorAll(".tn-mesa-agora");
    expect(agora).toHaveLength(1);
    expect(agora[0].getAttribute("aria-current")).toBe("true");
    expect(agora[0].getAttribute("aria-label")).toMatch(/ — a mesa em que você está jogando$/);
    expect(agora[0].classList.contains("tn-meu-caminho")).toBe(true);
    expect(agora[0].querySelector(".tn-mesa-nome em")!.text).toBe(" · a jogar");
  });

  it("resultados: pontos e ✓ nas 3 mesas de bots já jogadas; nada na minha, que está em jogo", () => {
    const root = consulta(mini16());
    const mesas = root.querySelectorAll(".tn-col")[0].querySelectorAll(".tn-mesa");
    for (const m of mesas) {
      if (m.classList.contains("tn-mesa-agora")) {
        expect(m.querySelectorAll(".tn-pts")).toHaveLength(0);
        expect(m.querySelectorAll(".tn-selo")).toHaveLength(0);
      } else {
        expect(m.querySelectorAll(".tn-pts")).toHaveLength(4);
        expect(m.querySelectorAll(".tn-selo[aria-label='avança']")).toHaveLength(2);
      }
    }
  });

  it("atualiza com o torneio: na semifinal, as iniciais com os 4 resultados e a mesa atual é a nova", () => {
    const t0 = mini16();
    const t1 = ateJogar(registrarResultado(t0, minhaMesa(t0).id, venci(t0)));
    const semi = minhaMesa(t1);
    expect(semi.fase).toBe(1);
    const root = consulta(t1);
    const [iniciais, semis, final] = root.querySelectorAll(".tn-col");
    expect(iniciais.querySelectorAll(".tn-pts")).toHaveLength(16);
    expect(iniciais.querySelectorAll(".tn-mesa-agora")).toHaveLength(0);
    expect(iniciais.querySelectorAll(".tn-meu-caminho")).toHaveLength(1);
    expect(semis.querySelectorAll(".tn-mesa:not(.tn-mesa-vaga)")).toHaveLength(2);
    expect(semis.querySelectorAll(".tn-mesa-agora")).toHaveLength(1);
    expect(final.querySelectorAll(".tn-mesa-vaga")).toHaveLength(1);
  });

  it("nenhuma carta, de mesa nenhuma: o painel só recebe o torneio, a mesa atual e o fechar", () => {
    for (const root of [consulta(mini16()), consulta(copa32())]) {
      expect(root.querySelectorAll(".card, .hand, .trick, .uv-cartas")).toHaveLength(0);
    }
    const assinatura = CONSULTA.match(/export function ConsultaDaChave\(\{([^}]*)\}/)![1].replace(/\s/g, "");
    expect(assinatura).toBe("torneio,atual,onFechar");
  });

  it("sem a mesa atual, a Chave da tela do torneio fica exatamente como antes (nenhum destaque)", () => {
    const t = mini16();
    const root = parse(renderToStaticMarkup(<ConsultaDaChave torneio={t} atual="nenhuma" onFechar={noop} />));
    expect(root.querySelectorAll(".tn-mesa-agora, [aria-current]")).toHaveLength(0);
  });
});

describe("o botão 🏆 Chave na Mesa (o mesmo do online)", () => {
  const mesaHtml = (onConsultarChave?: () => void) => parse(renderToStaticMarkup(
    <Mesa game={new KingGame(["Você", "Ana", "Beto", "Caio"], 42)} reviewing={false} shake={0} castigo={null}
      onPlay={noop} onChooseTrump={noop} onAdvance={noop} onHome={noop} onRestart={noop} onOpenAudio={noop}
      onConsultarChave={onConsultarChave} />,
  ));

  it("ausente sem a prop: a partida tradicional e o tutorial ficam exatamente como antes", () => {
    const root = mesaHtml();
    expect(root.querySelectorAll(".topchave, .topconsulta")).toHaveLength(0);
    expect(root.querySelector(".topbtn")!.firstElementChild!.classList.toString()).toBe("btn ghost topvaza");
  });

  it("presente com a prop: logo depois da Última vaza (pendurado sob ela)", () => {
    const root = mesaHtml(noop);
    const b = root.querySelector(".topbtn .topchave")!;
    expect(b.getAttribute("aria-label")).toBe("Consultar chave do torneio");
    expect(b.getAttribute("aria-haspopup")).toBe("dialog");
    expect(b.text).toBe("🏆Chave");
    const dupla = root.querySelector(".topbtn")!.firstElementChild!;
    expect(dupla.classList.contains("topconsulta")).toBe(true);
    expect(dupla.querySelectorAll("button").map((x) => x.classList.toString())).toEqual(["btn ghost topvaza", "btn ghost topchave"]);
  });

  it("o toque só avisa: não sai, não pausa, não mexe na partida", () => {
    expect(MESA.match(/className="btn ghost topchave"\s*onClick=\{([^\n]*)\}/)![1]).toBe("() => { sfxTap(); onConsultarChave(); }");
  });

  it("nesta base, só o mini-torneio solo liga a consulta: App (tradicional), sala de amigos e tutorial não", () => {
    const raiz = fileURLToPath(new URL("../", import.meta.url));
    const usam: string[] = [];
    const varrer = (dir: string) => {
      for (const n of readdirSync(dir)) {
        const p = join(dir, n);
        if (statSync(p).isDirectory()) varrer(p);
        else if (/\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n) && codigo(readFileSync(p, "utf8")).includes("onConsultarChave")) usam.push(n);
      }
    };
    varrer(raiz);
    // Ao integrar com o mini-torneio online, entram MesaDoTorneioOnline.tsx e ModoTorneioOnline.tsx.
    expect(usam.filter((n) => !/TorneioOnline\.tsx$/.test(n)).sort()).toEqual(["Mesa.tsx", "ModoTorneio.tsx"]);
  });
});

describe("a consulta não mexe no torneio (na fonte)", () => {
  const painel = codigo(CONSULTA);
  const modo = codigo(MODO);

  it("o painel não grava, não apaga, não renova presença, não troca de tela nem sai da partida", () => {
    for (const proibido of [
      "gravarTorneio", "apagarTorneio", "renovarPresenca", "lerTorneio", "localStorage", "setTela", "goHome", "onHome",
      "sairDaPartida", "suspender", "visibilityState", "registrarResultado", "Date.now", "setTimeout", "setInterval",
    ]) expect(painel, proibido).not.toContain(proibido);
  });

  it("abrir e fechar só trocam `consultaSobre`: nada de save, de relógio ou de tela", () => {
    expect(modo).toContain("onConsultarChave={torneio ? () => setConsultaSobre(partida) : undefined}");
    expect(modo).toContain("const fecharConsulta = useCallback(() => setConsultaSobre(null), []);");
    expect(modo).toContain('const consultaAberta = tela.t === "partida" && consultaSobre === tela;');
  });

  it("a Mesa é o 1º filho fixo do fragmento: abrir e fechar não a recria", () => {
    const ramo = modo.match(/return comSaida\(\s*<>\s*<Mesa\s[\s\S]*?<\/>,\s*\);/);
    expect(ramo, "a Mesa deixou de ser o 1º filho fixo do fragmento").not.toBeNull();
    expect(ramo![0]).toMatch(/\{consultaAberta && torneio && \(\s*<ConsultaDaChave torneio=\{torneio\} atual=\{partida\.mesaId\} onFechar=\{fecharConsulta\} \/>/);
    // a pergunta da saída vem DEPOIS da tela, numa posição própria: abrir e fechar também não recria a Mesa
    expect(modo).toMatch(/<>\s*\{conteudo\}\s*(?:\{recompensa && tela\.t === "classificacao" && \([\s\S]*?\n\s*\)\}\s*)?\{saidaAberta && <ConfirmarSaida /);
  });

  it("Escape fecha e o teclado não chega à Mesa por baixo", () => {
    expect(painel).toContain('window.addEventListener("keydown", teclas, true)');
    expect(painel).toContain("ev.stopPropagation()");
    expect(painel).toMatch(/ev\.key === "Escape"\) \{ ev\.preventDefault\(\); fechar\.current\(\); return; \}/);
  });

  it("o VOLTAR do aparelho com a consulta aberta só a fecha — e repõe a entrada da Mesa no histórico", () => {
    expect(modo).toContain('useBotaoVoltar(tela.t === "partida", aoVoltarDoAparelho)');
    // a entrada da Mesa é reposta ANTES de tudo; com a consulta aberta, só a consulta fecha
    expect(modo).toMatch(/window\.history\.pushState\(\{ king: "mesa" \}, ""\);\s*if \(consultaAberta\) \{ fecharConsulta\(\); return; \}/);
  });

  it("consultar a chave NÃO é sair (27/11/2026): o painel não conclui a partida", () => {
    // pausar ou encerrar só pelo "Sair do mini-torneio?" — nunca pela consulta. E nada mais conclui a partida pelos bots.
    expect(modo).toContain("{saidaAberta && <ConfirmarSaida onFicar={ficar} onPausar={pausar} onEncerrar={encerrar} semSalvar={semSalvar} />}");
    expect(modo).not.toMatch(/concluirComBots|concluirNaSaida/);
    for (const proibido of ["concluirComBots", "encerrar", "apagarTorneio", "perguntarSaida"]) expect(painel, proibido).not.toContain(proibido);
  });
});
