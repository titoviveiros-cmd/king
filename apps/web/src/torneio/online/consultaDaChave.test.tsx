/**
 * CONSULTAR A CHAVE DURANTE A PARTIDA DO MINI-TORNEIO ONLINE.
 *
 * Render estático (Node puro, como o resto da suíte): o painel, o botão da Mesa e — na fonte — as
 * garantias que um render não alcança: a consulta não sai da sala, não abre conexão, não recria a
 * Mesa e não existe fora do torneio. O clique, o relógio correndo, o mesmo socket e o VOLTAR do
 * aparelho são conferidos no navegador, com servidor real: tests-torneio/consultaDaChave.spec.ts.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { parse, type HTMLElement } from "node-html-parser";
import { KingGame } from "../../game/kingGame.js";
import { Mesa } from "../../ui/Mesa.js";
import { lerEstadoDoTorneio, type EstadoDoTorneio } from "./estado.js";
import { AVISO_DA_CONSULTA, ConsultaDaChave } from "./ModoTorneioOnline.js";

const noop = () => {};
const fonte = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
const MODO = fonte("./ModoTorneioOnline.tsx");
const MESA_DO_TORNEIO = fonte("./MesaDoTorneioOnline.tsx");
const MESA = fonte("../../ui/Mesa.tsx");
/** Só a parte executável: comentários explicam o que NÃO se faz, e citam os nomes de propósito. */
const codigo = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const comoSchema = <T,>(xs: T[]) => ({ toArray: () => xs });
const P = (id: number, humano = false) => ({
  id, nome: humano ? `Humano ${id}` : `Bot ${id}`, avatar: "leao", humano, conectado: true, confirmado: true,
  anfitriao: id === 0, eliminado: false,
});
const mesa = (id: string, fase: number, indice: number, assentos: number[], estado: string, ordem: number[] = [], pontos: number[] = []) => ({
  id, fase, indice, assentos: comoSchema(assentos), estado, ordem: comoSchema(ordem), pontos: comoSchema(pontos), desempates: comoSchema([]),
});

/** Mini-torneio (16): fase 0 com uma mesa encerrada, a minha em jogo e duas aguardando. */
function mini16(extra: Record<string, unknown> = {}): EstadoDoTorneio {
  return lerEstadoDoTorneio({
    codigo: "123456", formato: "mini16", status: "andamento", fase: 0, totalFases: 3, capacidade: 16, campeao: -1, motivo: "",
    participantes: comoSchema(Array.from({ length: 16 }, (_, i) => P(i, i < 2))),
    mesas: comoSchema([
      mesa("f0m0", 0, 0, [0, 2, 3, 4], "jogando"),
      mesa("f0m1", 0, 1, [1, 5, 6, 7], "encerrada", [5, 6, 1, 7], [-20, 70, 10, -60]),
      mesa("f0m2", 0, 2, [8, 9, 10, 11], "pendente"),
      mesa("f0m3", 0, 3, [12, 13, 14, 15], "jogando"),
    ]),
    ...extra,
  })!;
}

/** Copa Completa (32): oito mesas iniciais, quatro fases. */
function copa32(): EstadoDoTorneio {
  return lerEstadoDoTorneio({
    codigo: "654321", formato: "copa32", status: "andamento", fase: 0, totalFases: 4, capacidade: 32, campeao: -1, motivo: "",
    participantes: comoSchema(Array.from({ length: 32 }, (_, i) => P(i, i < 3))),
    mesas: comoSchema(Array.from({ length: 8 }, (_, i) => mesa(`f0m${i}`, 0, i, [i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 3], i === 0 ? "jogando" : "pendente"))),
  })!;
}

const consulta = (e: EstadoDoTorneio, eu: number | null, atual: string | null, reconectando = false): HTMLElement =>
  parse(renderToStaticMarkup(<ConsultaDaChave e={e} eu={eu} atual={atual} reconectando={reconectando} onFechar={noop} />));

describe("o painel da consulta", () => {
  it("diálogo acessível: título, aviso do tempo e o Voltar ao jogo", () => {
    const root = consulta(mini16(), 0, "f0m0");
    const dlg = root.querySelector("[role=dialog]")!;
    expect(dlg.getAttribute("aria-modal")).toBe("true");
    expect(root.querySelector(`#${dlg.getAttribute("aria-labelledby")}`)!.text).toBe("🏆 Chave do mini-torneio");
    expect(root.querySelector(".tno-consulta-aviso")!.text).toBe(AVISO_DA_CONSULTA);
    expect(AVISO_DA_CONSULTA).toBe("O tempo da partida continua enquanto você consulta a chave.");
    expect(root.querySelectorAll("button").map((b) => b.text)).toEqual(["Voltar ao jogo"]);
  });

  it("16: a chave inteira — 3 fases, 4 + 2 + 1 mesas, com nomes, bichos e estado de cada mesa", () => {
    const root = consulta(mini16(), 0, "f0m0");
    expect(root.querySelectorAll(".tn-col").map((c) => c.querySelector(".tn-col-titulo")!.text)).toEqual(["Mesas iniciais", "Semifinal", "Final"]);
    expect(root.querySelectorAll(".tn-col").map((c) => c.querySelectorAll(".tn-mesa").length)).toEqual([4, 2, 1]);
    const estados = root.querySelectorAll(".tn-col")[0].querySelectorAll(".tn-mesa-nome em").map((x) => x.text);
    expect(estados).toEqual(["· em jogo", "· encerrada", "· aguardando", "· em jogo"]);
    expect(root.querySelectorAll(".tn-col")[0].querySelectorAll(".tn-linha")).toHaveLength(16);
    expect(root.querySelectorAll(".tn-col")[0].querySelectorAll(".tn-av").every((a) => a.text.trim().length > 0)).toBe(true);
    expect(root.text).toContain("Humano 0");
    expect(root.text).toContain("Bot 15");
  });

  it("32: a Copa Completa inteira — 4 fases, 8 + 4 + 2 + 1 mesas", () => {
    const root = consulta(copa32(), 2, "f0m0");
    expect(root.querySelector("h2")!.text).toBe("🏆 Chave da Copa Completa");
    expect(root.querySelectorAll(".tn-col").map((c) => c.querySelector(".tn-col-titulo")!.text)).toEqual(["Mesas iniciais", "Quartas de final", "Semifinal", "Final"]);
    expect(root.querySelectorAll(".tn-col").map((c) => c.querySelectorAll(".tn-mesa").length)).toEqual([8, 4, 2, 1]);
    expect(root.querySelectorAll(".tn-col")[0].querySelectorAll(".tn-linha")).toHaveLength(32);
  });

  it("a mesa em que estou jogando em destaque, e o meu caminho marcado", () => {
    const root = consulta(mini16(), 0, "f0m0");
    const agora = root.querySelectorAll(".tno-mesa-agora");
    expect(agora).toHaveLength(1);
    expect(agora[0].getAttribute("aria-current")).toBe("true");
    expect(agora[0].getAttribute("aria-label")).toBe("Mesa 1 — a mesa em que você está jogando, em jogo");
    expect(agora[0].classList.contains("tn-meu-caminho")).toBe(true);
    // Royal Edition (F2): a linha da pessoa ganhou a etiqueta escrita "você" (o destaque não é só cor).
    // Continua sendo UMA linha só, com o bicho e o nome dela; a etiqueta fica fora do `.tn-nome`.
    expect(root.querySelectorAll(".tn-linha.tn-eu").map((l) => l.text)).toEqual(["🦁Humano 0você"]);
    expect(root.querySelector(".tn-linha.tn-eu .tn-nome")!.text).toBe("Humano 0");
  });

  it("resultados SÓ do que o servidor confirmou: pontos e ✓ na encerrada, nada nas em jogo ou aguardando", () => {
    const root = consulta(mini16(), 0, "f0m0");
    const [emJogo, encerrada, aguardando] = root.querySelectorAll(".tn-col")[0].querySelectorAll(".tn-mesa");
    expect(emJogo.querySelectorAll(".tn-pts")).toHaveLength(0);
    expect(emJogo.querySelectorAll(".tn-selo")).toHaveLength(0);
    expect(aguardando.querySelectorAll(".tn-pts")).toHaveLength(0);
    expect(encerrada.querySelectorAll(".tn-pts").map((p) => p.text)).toEqual(["70", "10", "-20", "-60"]);
    expect(encerrada.querySelectorAll(".tn-selo[aria-label='avança']")).toHaveLength(2);
  });

  it("nenhuma carta, de mesa nenhuma: a consulta não tem como mostrar mão de ninguém", () => {
    for (const root of [consulta(mini16(), 0, "f0m0"), consulta(copa32(), 2, "f0m0")]) {
      expect(root.querySelectorAll(".card, .hand, .trick, .uv-cartas")).toHaveLength(0);
    }
    // e o componente não recebe nada além do estado público do torneio
    const assinatura = MODO.match(/export function ConsultaDaChave\(\{([^}]*)\}/)![1].replace(/\s/g, "");
    expect(assinatura).toBe("e,eu,atual,reconectando,onFechar");
  });

  it("atualiza com o estado recebido: a mesma consulta, outro estado, outra chave", () => {
    const antes = consulta(mini16(), 0, "f0m0");
    const depois = consulta(mini16({
      mesas: comoSchema([
        mesa("f0m0", 0, 0, [0, 2, 3, 4], "jogando"),
        mesa("f0m1", 0, 1, [1, 5, 6, 7], "encerrada", [5, 6, 1, 7], [-20, 70, 10, -60]),
        mesa("f0m2", 0, 2, [8, 9, 10, 11], "encerrada", [8, 9, 10, 11], [50, 20, -30, -40]),
        mesa("f0m3", 0, 3, [12, 13, 14, 15], "jogando"),
      ]),
    }), 0, "f0m0");
    const estadoDa3 = (r: HTMLElement) => r.querySelectorAll(".tn-col")[0].querySelectorAll(".tn-mesa")[2].querySelector("em")!.text;
    expect(estadoDa3(antes)).toBe("· aguardando");
    expect(estadoDa3(depois)).toBe("· encerrada");
  });

  it("a queda da conexão do torneio aparece na própria consulta", () => {
    expect(consulta(mini16(), 0, "f0m0", true).querySelector("[role=status]")!.text).toBe("Reconectando ao torneio…");
    expect(consulta(mini16(), 0, "f0m0", false).querySelectorAll("[role=status]")).toHaveLength(0);
  });
});

describe("o botão 🏆 Chave na Mesa", () => {
  const mesaHtml = (onConsultarChave?: () => void) => parse(renderToStaticMarkup(
    <Mesa game={new KingGame(["Você", "Ana", "Beto", "Caio"], 42)} reviewing={false} shake={0} castigo={null}
      onPlay={noop} onChooseTrump={noop} onAdvance={noop} onHome={noop} onRestart={noop} onOpenAudio={noop}
      onConsultarChave={onConsultarChave} />,
  ));

  it("ausente sem a prop: solo, tutorial e sala de amigos ficam exatamente como antes", () => {
    const root = mesaHtml();
    expect(root.querySelectorAll(".topchave")).toHaveLength(0);
    expect(root.querySelectorAll("[aria-label='Consultar chave do torneio']")).toHaveLength(0);
  });

  it("presente com a prop: nas utilidades do topo, logo depois da Última vaza (pendurado sob ela)", () => {
    const root = mesaHtml(noop);
    const b = root.querySelector(".topbtn .topchave")!;
    expect(b.getAttribute("aria-label")).toBe("Consultar chave do torneio");
    expect(b.getAttribute("aria-haspopup")).toBe("dialog");
    expect(b.text).toBe("🏆Chave");
    // a dupla de consultas é o 1º item da fileira: Última vaza e, em seguida (na ordem do Tab), a Chave
    const dupla = root.querySelector(".topbtn")!.firstElementChild!;
    expect(dupla.classList.contains("topconsulta")).toBe(true);
    expect(dupla.querySelectorAll("button").map((x) => x.classList.toString())).toEqual(["btn ghost topvaza", "btn ghost topchave"]);
    expect(root.querySelector(".topbtn")!.lastElementChild!.text).toBe("Sair");
  });

  it("sem a prop a fileira é a de antes: a Última vaza direto na fileira, sem invólucro", () => {
    const root = mesaHtml();
    expect(root.querySelectorAll(".topconsulta")).toHaveLength(0);
    expect(root.querySelector(".topbtn")!.firstElementChild!.classList.toString()).toBe("btn ghost topvaza");
  });

  it("o toque só avisa: não sai, não pausa, não mexe na partida", () => {
    const onClick = MESA.match(/className="btn ghost topchave"\s*onClick=\{([^\n]*)\}/)![1];
    expect(onClick).toBe("() => { sfxTap(); onConsultarChave(); }");
  });

  it("só os mini-torneios (online e solo) ligam a consulta: nenhum outro chamador da Mesa passa a prop", () => {
    const raiz = fileURLToPath(new URL("../../", import.meta.url));
    const usam: string[] = [];
    const varrer = (dir: string) => {
      for (const n of readdirSync(dir)) {
        const p = join(dir, n);
        if (statSync(p).isDirectory()) varrer(p);
        else if (/\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n) && codigo(readFileSync(p, "utf8")).includes("onConsultarChave")) usam.push(n);
      }
    };
    varrer(raiz);
    expect(usam.sort()).toEqual(["Mesa.tsx", "MesaDoTorneioOnline.tsx", "ModoTorneio.tsx", "ModoTorneioOnline.tsx"]);
  });
});

describe("a consulta não sai da partida (na fonte)", () => {
  const corpo = codigo(MODO.slice(MODO.indexOf("export function ConsultaDaChave"), MODO.indexOf("const ESTADO_DA_MESA")));

  it("o painel não sai da sala, não volta à chave, não abre conexão nem pede nada ao servidor", () => {
    for (const proibido of ["sairDaSala", "onVoltarAChave", "fecharMesa", "onSair", "onHome", "t.sair", "useTorneioOnline", "useKingOnline", "abridor", "enviar(", "suspender"]) {
      expect(corpo, proibido).not.toContain(proibido);
    }
  });

  it("a Mesa continua no mesmo lugar e com a mesma key: abrir e fechar não a recria", () => {
    const ramo = codigo(MODO).match(/return \(\s*<>\s*<MesaDoTorneioOnline\s+key=\{designada\.codigo\}[\s\S]*?<\/>\s*\);/);
    expect(ramo, "a Mesa deixou de ser o 1º filho fixo do fragmento").not.toBeNull();
    expect(ramo![0]).toContain("onConsultarChave={() => setConsultaEm(designada.codigo)}");
    expect(ramo![0]).toMatch(/\{consultaEm === designada\.codigo && \(\s*<ConsultaDaChave/);
  });

  it("a MesaDoTorneioOnline só repassa o toque à Mesa, e não importa a chave (sem import circular)", () => {
    expect(codigo(MESA_DO_TORNEIO)).toContain("onConsultarChave={onConsultarChave}");
    expect(MESA_DO_TORNEIO).not.toMatch(/from "\.\/ModoTorneioOnline/);
  });

  it("Escape fecha e o teclado não chega à Mesa por baixo", () => {
    expect(corpo).toContain('window.addEventListener("keydown", teclas, true)');
    expect(corpo).toContain("ev.stopPropagation()");
    expect(corpo).toMatch(/ev\.key === "Escape"\) \{ ev\.preventDefault\(\); fechar\.current\(\); return; \}/);
  });

  it("o VOLTAR do aparelho com a consulta aberta só a fecha — e repõe a entrada da Mesa no histórico", () => {
    const mesa = codigo(MESA_DO_TORNEIO);
    expect(mesa).toContain("useBotaoVoltar(g.screen === \"mesa\", aoVoltarDoAparelho)");
    expect(mesa).toMatch(/if \(consultaAberta && onFecharConsulta\) \{\s*window\.history\.pushState\(\{ king: "mesa" \}, ""\);\s*onFecharConsulta\(\);\s*return;\s*\}\s*if \(onPedirSaida && g\.game\?\.phase\(\) !== "matchEnd"\) \{\s*window\.history\.pushState\(\{ king: "mesa" \}, ""\);\s*onPedirSaida\(\);\s*return;\s*\}\s*voltar\(\);/);
    // 27/11/2026: no meio da partida, o VOLTAR (sem consulta aberta) abre o painel de saída de 3 opções.
    const ramo = codigo(MODO).match(/<MesaDoTorneioOnline[\s\S]*?\/>/)![0];
    expect(ramo).toContain("consultaAberta={consultaEm === designada.codigo}");
    expect(ramo).toContain("onFecharConsulta={fecharConsulta}");
  });
});

describe("VOLTAR do aparelho no torneio online (02/12/2026: C2 e C3)", () => {
  it("C2: com a pergunta de saída aberta, o VOLTAR a FECHA antes de tudo (como o Escape) e fica na mesa", () => {
    const mesa = codigo(MESA_DO_TORNEIO);
    expect(mesa).toMatch(/const aoVoltarDoAparelho = useCallback\(\(\) => \{\s*if \(saidaAberta && onFecharSaida\) \{\s*window\.history\.pushState\(\{ king: "mesa" \}, ""\);\s*onFecharSaida\(\);\s*return;\s*\}/);
    const ramo = codigo(MODO).match(/<MesaDoTorneioOnline[\s\S]*?\/>/)![0];
    expect(ramo).toContain("saidaAberta={saidaAberta}");
    expect(ramo).toContain("onFecharSaida={() => setSaidaAberta(false)}");
  });

  it("C3: fora da Mesa o VOLTAR tem dono (antes saía do site) — e nunca abandona nem fala com o servidor", () => {
    const modo = codigo(MODO);
    const ini = modo.indexOf('useVoltarDaTela("torneio-online", () => {');
    expect(ini).toBeGreaterThan(0);
    const corpo = modo.slice(ini, modo.indexOf("});", ini));
    expect(corpo).not.toMatch(/abandonar|ausentar|t\.entrar/); // só fecha, reabre a mesa, pergunta ou vai à Home
    expect(corpo).toMatch(/if \(saidaAberta\) \{ setSaidaAberta\(false\); return true; \}/);
    expect(corpo).toMatch(/if \(mesaParaVoltar\) \{ mesasFechadas\.delete\(mesaParaVoltar\); setMesaAberta\(mesaParaVoltar\); return true; \}/);
    expect(corpo).toMatch(/if \(vivo\) \{ setSaidaAberta\(true\); return true; \}/);
  });
});
