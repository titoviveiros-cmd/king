/**
 * A CHAVE REAL (Royal Edition, F2) — o painel da chave dos torneios de 16 e 32, individual e online.
 *
 * Render estático (Node puro, como o resto da suíte), com torneios de VERDADE: o orquestrador do solo e
 * os bots do motor jogando as mesas (`jogarMesaDeBots`); no online, o estado no formato do servidor.
 * Cobre os estados que a chave precisa dizer — em andamento, classificado, eliminado, você, a próxima
 * partida, a final, o campeão e o top 4 — e que tudo vem do estado (nada inventado), que a geometria
 * das conexões fecha com o cruzamento oficial (mesa k ← mesas 2k e 2k+1) e que consultar a chave
 * durante a partida não mexe em nada (o modelo é puro, o painel não tem ação além do "Voltar ao jogo").
 */
import { readFileSync } from "node:fs";
import type { ReactElement } from "react";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { parse, type HTMLElement } from "node-html-parser";
import { jogarMesaDeBots } from "./simulacao.js";
import {
  avancarFase, campeao, criarTorneio, mesasDaFase, nomesDaMesa, registrarResultado, situacao, ID_DO_HUMANO, type Torneio,
} from "./orquestrador.js";
import type { FatosDaMesa } from "./desempate.js";
import { Chave, modeloDaChave } from "./Chave.js";
import { ConsultaDaChave } from "./ConsultaDaChave.js";
import { lerEstadoDoTorneio, type EstadoDoTorneio } from "./online/estado.js";
import { ChaveOnline, ConsultaDaChave as ConsultaOnline, modeloDaChaveOnline } from "./online/ModoTorneioOnline.js";

const noop = () => {};
const fonte = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
const codigo = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const html = (el: ReactElement): HTMLElement => parse(renderToStaticMarkup(el));

// ───────────────────────────── torneios reais (solo) ─────────────────────────────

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
/** Joga o torneio inteiro com o humano vencendo cada mesa (para chegar à final e ao campeão). */
function campeaoEu(t0: Torneio): Torneio {
  let t = ateJogar(t0);
  while (situacao(t).tipo === "jogar") t = ateJogar(registrarResultado(t, minhaMesa(t).id, venci(t)));
  return t;
}
/** O humano registra a vitória na mesa dele, mas a fase seguinte ainda não foi montada. */
function classificadoSemProximaFase(t0: Torneio): Torneio {
  let t = ateJogar(t0);
  t = registrarResultado(t, minhaMesa(t).id, venci(t));
  // as outras mesas da fase já foram jogadas (ateJogar), então só falta o "avançar" — que NÃO chamamos
  return t;
}
function congelar<T>(x: T): T {
  if (x && typeof x === "object" && !Object.isFrozen(x)) { Object.freeze(x); for (const v of Object.values(x)) congelar(v); }
  return x;
}

const mini16 = () => ateJogar(criarTorneio("mini16", 7, "sapo"));
const copa32 = () => ateJogar(criarTorneio("copa32", 11, "sapo"));

// ───────────────────────────── estado online (formato do servidor) ─────────────────────────────

const comoSchema = <T,>(xs: T[]) => ({ toArray: () => xs });
const P = (id: number, humano = false) => ({
  id, nome: humano ? `Humano ${id}` : `Bot ${id}`, avatar: "leao", humano, conectado: true, confirmado: true, anfitriao: id === 0, eliminado: false,
});
const mesa = (id: string, fase: number, indice: number, assentos: number[], estado: string, ordem: number[] = [], pontos: number[] = []) => ({
  id, fase, indice, assentos: comoSchema(assentos), estado, ordem: comoSchema(ordem), pontos: comoSchema(pontos), desempates: comoSchema([]),
});
/** 16 online: fase 0 com a minha encerrada (passei), uma em jogo, uma aguardando, uma encerrada. */
function online16(extra: Record<string, unknown> = {}): EstadoDoTorneio {
  return lerEstadoDoTorneio({
    codigo: "123456", formato: "mini16", status: "andamento", fase: 0, totalFases: 3, capacidade: 16, campeao: -1, motivo: "",
    participantes: comoSchema(Array.from({ length: 16 }, (_, i) => P(i, i < 2))),
    mesas: comoSchema([
      mesa("f0m0", 0, 0, [0, 2, 3, 4], "encerrada", [2, 0, 3, 4], [-40, 90, -20, -30]),
      mesa("f0m1", 0, 1, [1, 5, 6, 7], "jogando"),
      mesa("f0m2", 0, 2, [8, 9, 10, 11], "pendente"),
      mesa("f0m3", 0, 3, [12, 13, 14, 15], "encerrada", [12, 13, 14, 15], [50, 20, -30, -40]),
    ]),
    ...extra,
  })!;
}
/** 16 online encerrado: a final do servidor, com o campeão dele. */
function online16Encerrado(campeaoId = 2): EstadoDoTorneio {
  const ordemFinal = [campeaoId, ...[0, 2, 9, 12].filter((x) => x !== campeaoId)];
  return lerEstadoDoTorneio({
    codigo: "123456", formato: "mini16", status: "encerrado", fase: 2, totalFases: 3, capacidade: 16, campeao: campeaoId, motivo: "",
    participantes: comoSchema(Array.from({ length: 16 }, (_, i) => P(i, i < 2))),
    mesas: comoSchema([
      mesa("f0m0", 0, 0, [0, 2, 3, 4], "encerrada", [2, 0, 3, 4], [-40, 90, -20, -30]),
      mesa("f0m1", 0, 1, [1, 5, 6, 7], "encerrada", [5, 6, 1, 7], [-20, 70, 10, -60]),
      mesa("f0m2", 0, 2, [8, 9, 10, 11], "encerrada", [9, 8, 10, 11], [20, 60, -30, -50]),
      mesa("f0m3", 0, 3, [12, 13, 14, 15], "encerrada", [12, 13, 14, 15], [50, 20, -30, -40]),
      mesa("f1m0", 1, 0, [2, 6, 5, 0], "encerrada", [2, 0, 5, 6], [80, -10, -20, -50]),
      mesa("f1m1", 1, 1, [9, 13, 12, 8], "encerrada", [9, 12, 13, 8], [70, -30, 10, -50]),
      mesa("f2m0", 2, 0, [2, 12, 9, 0], "encerrada", ordemFinal, [60, 10, -30, -40]),
    ]),
  })!;
}

// ───────────────────────────── utilidades de leitura ─────────────────────────────

const colunas = (r: HTMLElement) => r.querySelectorAll(".tn-col");
const mesasDa = (r: HTMLElement, f: number) => colunas(r)[f].querySelectorAll(".tn-mesa");
const fita = (m: HTMLElement) => m.querySelector(".tn-fita")?.text ?? null;

describe("a chave real — estados (solo, torneio de verdade)", () => {
  it("EM ANDAMENTO: na consulta, a mesa de agora diz 'você joga aqui · ao vivo' (escrito) e só ela tem aria-current", () => {
    const t = mini16();
    const r = html(<Chave torneio={t} atual={minhaMesa(t).id} />);
    const agora = r.querySelectorAll("[aria-current]");
    expect(agora).toHaveLength(1);
    expect(agora[0].classList.contains("tn-mesa-ao-vivo")).toBe(true);
    expect(fita(agora[0])).toBe("Você joga aqui · ao vivo");
    expect(agora[0].querySelectorAll(".tn-vivo-ponto")).toHaveLength(1);
    // as outras três mesas da fase (de bots) já foram jogadas: encerradas, sem fita
    const outras = mesasDa(r, 0).filter((m) => !m.getAttribute("aria-current"));
    expect(outras.every((m) => m.classList.contains("tn-mesa-encerrada") && fita(m) === null)).toBe(true);
  });

  it("PRÓXIMA PARTIDA: na tela da chave (sem mesa de agora), a minha mesa é a 'sua próxima partida' — sem aria-current", () => {
    const t = mini16();
    const r = html(<Chave torneio={t} />);
    const proximas = r.querySelectorAll(".tn-mesa-proxima");
    expect(proximas).toHaveLength(1);
    expect(proximas[0].classList.contains("tn-meu-caminho")).toBe(true);
    expect(fita(proximas[0])).toBe("Sua próxima partida");
    expect(r.querySelectorAll("[aria-current]")).toHaveLength(0);
  });

  it("CLASSIFICADO × ELIMINADO: em cada mesa encerrada, 2 ✓ 'avança' e 2 ✕ 'eliminado' — símbolo + rótulo, não só cor", () => {
    const t = mini16();
    const r = html(<Chave torneio={t} />);
    for (const m of mesasDa(r, 0).filter((x) => x.classList.contains("tn-mesa-encerrada"))) {
      const linhas = m.querySelectorAll(".tn-linha");
      expect(linhas.filter((l) => l.classList.contains("tn-passou"))).toHaveLength(2);
      expect(linhas.filter((l) => l.classList.contains("tn-caiu"))).toHaveLength(2);
      expect(m.querySelectorAll(".tn-selo[role=img][aria-label='avança']").map((s) => s.text)).toEqual(["✓", "✓"]);
      expect(m.querySelectorAll(".tn-fora[role=img][aria-label='eliminado']").map((s) => s.text)).toEqual(["✕", "✕"]);
      // a ordem é a da classificação registrada: os dois primeiros são os que avançam
      expect(linhas.slice(0, 2).every((l) => l.classList.contains("tn-passou"))).toBe(true);
    }
  });

  it("os resultados são os REGISTRADOS: pontos e ordem de cada mesa batem com o torneio, nada recalculado", () => {
    const t = mini16();
    const r = html(<Chave torneio={t} />);
    for (const m of mesasDaFase(t, 0).filter((x) => x.resultado)) {
      const card = mesasDa(r, 0)[m.indice];
      const esperado = m.resultado!.classificacao.ordem.map((id) => String(m.resultado!.fatos.pontos[m.assentos.indexOf(id)]));
      expect(card.querySelectorAll(".tn-pts").map((p) => p.text)).toEqual(esperado);
      expect(card.querySelectorAll(".tn-nome").map((n) => n.text)).toEqual(m.resultado!.classificacao.ordem.map((id) => t.participantes[id].nome));
    }
  });

  it("VOCÊ: uma linha só por fase, com o aro dourado; no solo o nome já é 'Você' (sem etiqueta repetida)", () => {
    const t = mini16();
    const r = html(<Chave torneio={t} />);
    const eu = r.querySelectorAll(".tn-linha.tn-eu");
    expect(eu).toHaveLength(1);
    expect(eu[0].querySelector(".tn-nome")!.text).toBe("Você");
    expect(eu[0].querySelectorAll(".tn-voce")).toHaveLength(0);
    expect(r.querySelectorAll(".tn-linha .tn-av.rl-aro")).toHaveLength(16);
  });

  it("DESTINO: classificado, com a fase seguinte ainda por montar, a vaga que me recebe diz 'sua próxima mesa'", () => {
    const t = classificadoSemProximaFase(criarTorneio("mini16", 7, "sapo"));
    const r = html(<Chave torneio={t} />);
    const minha = mesasDaFase(t, 0).find((m) => m.assentos.includes(ID_DO_HUMANO))!;
    const vaga = mesasDa(r, 1)[Math.floor(minha.indice / 2)];
    expect(vaga.classList.contains("tn-mesa-vaga")).toBe(true);
    expect(vaga.classList.contains("tn-mesa-proxima")).toBe(true);
    expect(fita(vaga)).toBe("Sua próxima mesa");
    expect(vaga.getAttribute("aria-label")).toMatch(/a definir — a sua próxima mesa$/);
    // a outra semifinal continua só "a definir"
    expect(mesasDa(r, 1)[1 - Math.floor(minha.indice / 2)].classList.contains("tn-mesa-proxima")).toBe(false);
  });

  it("GRANDE FINAL e CAMPEÃO: final com a coroa, top 4 com medalha 1º–4º, um ♛ só, e o campeão em destaque", () => {
    for (const [formato, semente] of [["mini16", 7], ["copa32", 11]] as const) {
      const t = campeaoEu(criarTorneio(formato, semente, "sapo"));
      expect(campeao(t)).toBe(ID_DO_HUMANO);
      const r = html(<Chave torneio={t} />);
      const ultima = colunas(r).length - 1;
      expect(colunas(r)[ultima].getAttribute("data-final")).toBe("");
      const final = mesasDa(r, ultima)[0];
      expect(final.classList.contains("tn-mesa-final")).toBe(true);
      expect(final.querySelectorAll("svg.tn-final-coroa")).toHaveLength(1);
      expect(final.querySelectorAll(".tn-medalha").map((m) => m.getAttribute("aria-label"))).toEqual(["1º lugar", "2º lugar", "3º lugar", "4º lugar"]);
      expect(final.querySelectorAll(".tn-medalha").map((m) => m.text)).toEqual(["1", "2", "3", "4"]);
      expect(r.querySelectorAll(".tn-selo[aria-label='campeão']")).toHaveLength(1);
      expect(final.querySelectorAll(".tn-fora")).toHaveLength(0); // na final ninguém é "eliminado": é 2º, 3º, 4º
      const trono = r.querySelector(".tn-trono")!;
      expect(trono.classList.contains("tn-trono-definido")).toBe(true);
      expect(trono.classList.contains("tn-trono-eu")).toBe(true);
      expect(trono.getAttribute("aria-label")).toBe("Campeão: Você");
      expect(trono.querySelector(".tn-trono-nome")!.text).toBe("Você");
      expect(r.querySelector(".tn-chave")!.classList.contains("tn-chave-sem-campeao")).toBe(false);
    }
  });

  it("sem campeão, a coluna do campeão diz 'a definir' — nunca um nome inventado", () => {
    const r = html(<Chave torneio={mini16()} />);
    expect(r.querySelector(".tn-trono")!.getAttribute("aria-label")).toBe("Campeão: a definir");
    expect(r.querySelector(".tn-trono-nome")!.text).toBe("a definir");
    expect(r.querySelector(".tn-chave")!.classList.contains("tn-chave-sem-campeao")).toBe(true);
  });
});

describe("a chave real — conexões e geometria", () => {
  it("16 e 32: uma linha da grade por mesa inicial; a mesa k da fase f ocupa as linhas [k·2^f, (k+1)·2^f)", () => {
    for (const [t, linhas] of [[mini16(), 4], [copa32(), 8]] as const) {
      const r = html(<Chave torneio={t} />);
      expect(r.querySelector(".tn-chave")!.getAttribute("style")).toContain(`--tn-linhas:${linhas}`);
      colunas(r).forEach((_, f) => mesasDa(r, f).forEach((m, k) => {
        expect(m.getAttribute("style")).toBe(`grid-row:${k * 2 ** f + 1} / span ${2 ** f}`);
      }));
    }
  });

  it("uma conexão por mesa de destino (e uma da final ao campeão), na mesma faixa de linhas do destino", () => {
    const t = copa32();
    const r = html(<Chave torneio={t} />);
    const grupos = r.querySelectorAll(".tn-elos:not(.tn-elos-trono)");
    expect(grupos).toHaveLength(3);
    expect(grupos.map((g) => g.querySelectorAll("svg.tn-elo").length)).toEqual([4, 2, 1]);
    grupos.forEach((g, f) => g.querySelectorAll("svg.tn-elo").forEach((s, k) => {
      expect(s.getAttribute("style")).toBe(`grid-row:${k * 2 ** (f + 1) + 1} / span ${2 ** (f + 1)}`);
      // as duas origens (25% e 75%) chegam ao meio (50%) do destino
      expect(s.querySelectorAll("path").map((p) => p.getAttribute("d")).sort()).toEqual(["M0 25 H50 V50 H100", "M0 75 H50 V50 H100"]);
    }));
    expect(r.querySelectorAll(".tn-elos-trono svg.tn-elo")).toHaveLength(1);
    expect(r.querySelectorAll(".tn-elos[aria-hidden]")).toHaveLength(4); // decorativas: fora da leitura de tela
  });

  it("o estado de cada conexão vem da mesa de origem: ouro no meu caminho, cheio se decidido, tracejado em aberto", () => {
    const t = classificadoSemProximaFase(criarTorneio("mini16", 7, "sapo"));
    const r = html(<Chave torneio={t} />);
    const minha = mesasDaFase(t, 0).find((m) => m.assentos.includes(ID_DO_HUMANO))!;
    const elos = r.querySelectorAll(".tn-elos")[0].querySelectorAll("svg.tn-elo");
    const meu = elos[Math.floor(minha.indice / 2)];
    expect(meu.querySelectorAll(".tn-elo-meu")).toHaveLength(1);
    // o traço do meu caminho é desenhado por ÚLTIMO (por cima do outro, no trecho comum)
    const tracos = meu.querySelectorAll("path");
    expect(tracos[tracos.length - 1].classList.contains("tn-elo-meu")).toBe(true);
    expect(r.querySelectorAll(".tn-elo-meu")).toHaveLength(1);
    expect(r.querySelectorAll(".tn-elo-feito")).toHaveLength(3); // as 3 mesas de bots, já jogadas
    // semifinais e final ainda não jogadas: o resto é tracejado
    expect(r.querySelectorAll(".tn-elos")[1].querySelectorAll(".tn-elo-aberto")).toHaveLength(2);
    expect(r.querySelectorAll(".tn-elos-trono .tn-elo-aberto")).toHaveLength(1);
  });
});

describe("a chave real — online (só o estado do servidor)", () => {
  it("ao vivo, aguardando e encerrada vêm do estado de cada mesa; a fita 'ao vivo' é escrita", () => {
    const r = html(<ChaveOnline e={online16()} eu={0} />);
    const [m0, m1, m2, m3] = mesasDa(r, 0);
    expect(m0.classList.contains("tn-mesa-encerrada")).toBe(true);
    expect(m1.classList.contains("tn-mesa-ao-vivo")).toBe(true);
    expect(fita(m1)).toBe("Ao vivo");
    expect(m2.classList.contains("tn-mesa-aguardando")).toBe(true);
    expect(fita(m2)).toBeNull();
    expect(m3.classList.contains("tn-mesa-encerrada")).toBe(true);
    // mesa em jogo ou aguardando: nenhum ponto, ✓ ou ✕ (o resultado só existe quando o servidor o manda)
    for (const m of [m1, m2]) expect(m.querySelectorAll(".tn-pts, .tn-selo, .tn-fora")).toHaveLength(0);
  });

  it("você (o nick) ganha a etiqueta escrita; os bots, a etiqueta 'bot'; eu passei e a vaga da semifinal é a minha", () => {
    const r = html(<ChaveOnline e={online16()} eu={0} />);
    const eu = r.querySelectorAll(".tn-linha.tn-eu");
    expect(eu).toHaveLength(1);
    expect(eu[0].querySelector(".tn-voce")!.text).toBe("você");
    expect(eu[0].classList.contains("tn-passou")).toBe(true);
    expect(r.querySelectorAll(".tn-bot").length).toBeGreaterThan(0);
    const vaga = mesasDa(r, 1)[0];
    expect(vaga.classList.contains("tn-mesa-vaga") && vaga.classList.contains("tn-mesa-proxima")).toBe(true);
    expect(fita(vaga)).toBe("Sua próxima mesa");
  });

  it("a minha mesa em jogo, vista da tela do torneio (fora da partida): 'sua mesa · ao vivo'", () => {
    const e = online16({
      mesas: comoSchema([mesa("f0m0", 0, 0, [0, 2, 3, 4], "jogando"), mesa("f0m1", 0, 1, [1, 5, 6, 7], "pendente")]),
    });
    const r = html(<ChaveOnline e={e} eu={0} />);
    expect(fita(mesasDa(r, 0)[0])).toBe("Sua mesa · ao vivo");
    expect(mesasDa(r, 0)[0].getAttribute("aria-current")).toBeUndefined();
    const consulta = html(<ConsultaOnline e={e} eu={0} atual="f0m0" reconectando={false} onFechar={noop} />);
    expect(fita(mesasDa(consulta, 0)[0])).toBe("Você joga aqui · ao vivo");
  });

  it("campeão e top 4 SÓ do servidor: a ordem da final dele, com medalhas, e o campeão do estado", () => {
    const e = online16Encerrado(2);
    const r = html(<ChaveOnline e={e} eu={0} />);
    const final = mesasDa(r, 2)[0];
    expect(final.querySelectorAll(".tn-nome").map((n) => n.text)).toEqual(["Bot 2 bot", "Humano 0", "Bot 9 bot", "Bot 12 bot"]);
    expect(final.querySelectorAll(".tn-medalha").map((m) => m.text)).toEqual(["1", "2", "3", "4"]);
    expect(final.querySelectorAll(".tn-linha.tn-eu .tn-medalha")[0].getAttribute("aria-label")).toBe("2º lugar");
    expect(r.querySelector(".tn-trono")!.getAttribute("aria-label")).toBe("Campeão: Bot 2 (bot)");
    // sem campeão no estado (torneio em andamento), nada de campeão na chave
    expect(modeloDaChaveOnline(online16(), 0).campeao).toBeNull();
    expect(html(<ChaveOnline e={online16()} eu={0} />).querySelector(".tn-trono")!.getAttribute("aria-label")).toBe("Campeão: a definir");
  });

  it("32 online: as quatro fases e as quinze vagas, a grade de 8 linhas", () => {
    const e = lerEstadoDoTorneio({
      codigo: "654321", formato: "copa32", status: "andamento", fase: 0, totalFases: 4, capacidade: 32, campeao: -1, motivo: "",
      participantes: comoSchema(Array.from({ length: 32 }, (_, i) => P(i, i < 3))),
      mesas: comoSchema(Array.from({ length: 8 }, (_, i) => mesa(`f0m${i}`, 0, i, [i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 3], i === 0 ? "jogando" : "pendente"))),
    })!;
    const r = html(<ChaveOnline e={e} eu={2} />);
    expect(colunas(r).map((c) => c.querySelectorAll(".tn-mesa").length)).toEqual([8, 4, 2, 1]);
    expect(r.querySelector(".tn-chave")!.getAttribute("style")).toContain("--tn-linhas:8");
    expect(r.querySelectorAll(".tn-mesa-vaga")).toHaveLength(7);
  });
});

describe("consultar a chave durante a partida não a interrompe", () => {
  it("o modelo é PURO: montar a chave de um torneio congelado não muda nada (solo)", () => {
    const t = congelar(mini16());
    const antes = JSON.stringify(t);
    expect(() => modeloDaChave(t, minhaMesa(t).id)).not.toThrow();
    expect(() => renderToStaticMarkup(<ConsultaDaChave torneio={t} atual={minhaMesa(t).id} onFechar={noop} />)).not.toThrow();
    expect(JSON.stringify(t)).toBe(antes);
  });

  it("o modelo é PURO: o estado recebido do servidor, congelado, sai intacto (online)", () => {
    const e = congelar(online16());
    const antes = JSON.stringify(e);
    expect(() => renderToStaticMarkup(<ConsultaOnline e={e} eu={0} atual="f0m1" reconectando={false} onFechar={noop} />)).not.toThrow();
    expect(JSON.stringify(e)).toBe(antes);
  });

  it("a chave não tem ação: nenhum botão (a consulta segue com o 'Voltar ao jogo' como única ação)", () => {
    const t = mini16();
    expect(html(<Chave torneio={t} />).querySelectorAll("button, a, input")).toHaveLength(0);
    expect(html(<ConsultaDaChave torneio={t} atual={minhaMesa(t).id} onFechar={noop} />).querySelectorAll("button").map((b) => b.text)).toEqual(["Voltar ao jogo"]);
    expect(html(<ConsultaOnline e={online16()} eu={0} atual="f0m1" reconectando={false} onFechar={noop} />).querySelectorAll("button").map((b) => b.text)).toEqual(["Voltar ao jogo"]);
  });

  it("na fonte: o desenho não grava, não pede nada à rede, não mexe em relógio nem em tela", () => {
    const desenho = codigo(fonte("./ChaveReal.tsx"));
    for (const proibido of [
      "localStorage", "sessionStorage", "fetch(", "enviar(", "send(", "setTimeout", "setInterval", "Date.now", "registrarResultado",
      "avancarFase", "gravarTorneio", "useTorneioOnline", "setTela", "onSair", "history.", "visibilityState",
    ]) expect(desenho, proibido).not.toContain(proibido);
    // a única rolagem é a da própria chave (e da caixa dela na conquista) — nunca a da página
    expect(desenho).not.toMatch(/window\.scroll|document\.(documentElement|body)\.scroll|scrollIntoView/);
  });
});

describe("a chave real — acessibilidade, movimento reduzido e tela pequena (CSS)", () => {
  const css = fonte("./torneio.css");
  it("fonte mínima de 11 px na chave (legível em 640×360)", () => {
    expect(css).toMatch(/--tn-fs:clamp\(11px,/);
  });
  it("o ponto 'ao vivo' para com movimento reduzido, e a animação dele é só de opacidade", () => {
    expect(css).toMatch(/@media \(prefers-reduced-motion:reduce\)\{ \.tn-vivo-ponto\{animation:none;\} \}/);
    const kf = css.match(/@keyframes tnVivo\{([^}]*\}[^}]*)\}/)![1];
    expect(kf.replace(/[\d%,.{}\s]/g, "").split(";").filter(Boolean).every((d) => d.startsWith("opacity:"))).toBe(true);
  });
  it("a chave rola por dentro (nos dois eixos), com os títulos das fases presos no topo", () => {
    expect(css).toMatch(/\.tn-chave\{[\s\S]*?overflow:auto;/);
    expect(css).toMatch(/\.tn-col-titulo,\.tn-trono-titulo\{position:sticky;top:0;/);
  });
});
