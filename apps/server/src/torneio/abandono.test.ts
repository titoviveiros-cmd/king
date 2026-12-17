// ABANDONO, AUSÊNCIA, INATIVIDADE E RETOMADA NO TORNEIO ONLINE — a REGRA, pura, com o relógio CONTROLADO.
//
// Decisão do dono (26/11/2026, prazos revistos em 27/11/2026): ausência OU inatividade de um participante
// por 5 min → não volta mais (o bot assume de vez); lobby sem atividade humana 5 min → encerrado; torneio
// iniciado sem nenhum humano ATIVO 5 min → encerrado sem campeão (logo, sem XP); encerrado fica visível
// até 15 min (sala, `retencaoAposFimMs`). Todo instante aqui é passado explicitamente — o relógio é o do
// SERVIDOR, nunca o do celular.
import { afterEach, describe, expect, it } from "vitest";
import { jogarMesaDeBots } from "@king/engine";
import {
  AVISO_DE_ABANDONO, LIMITES_DO_TORNEIO, MOTIVO_DE_ABANDONO, abandonarDeVez, abandonou, abrirMesa, aplicarPresenca, confirmar,
  criarTorneio, desserializar, humanosAtivos, humanosDaMesa, inscrever, marcarAusente, marcarDecisaoAutomatica,
  marcarPresente, mesaAtualDe, mesaPorId, mesasParaAbrir, participanteDe, perderMesa, podeVoltar,
  prazoDeVolta, prepararPresencaNaRecuperacao, registrarAtividade, registrarGestoHumano, registrarJogadaHumana,
  registrarResultado, restaurarLimites, serializar, tempoAusente, tempoInativo,
  type MesaOnline, type TorneioOnline,
} from "./coordenador.js";
import { iniciar } from "../testes/torneioReproduzivel.js";

const T0 = 1_700_000_000_000;
const MIN = 60_000;
const SEG = 1_000;
const nenhum = new Set<string>();
const so = (...c: string[]) => new Set(c);

afterEach(() => restaurarLimites());

function lobby(humanos = 2, formato: "mini16" | "copa32" = "mini16"): TorneioOnline {
  const t = criarTorneio({ id: "00000000-0000-4000-8000-000000000001", codigo: "123456", formato, agora: T0, semente: 77 });
  for (let i = 0; i < humanos; i++) {
    expect(inscrever(t, { playerId: `u${i}`, nick: `H${i}`, avatar: "leao" }).ok).toBe(true);
    expect(confirmar(t, `u${i}`, true).ok).toBe(true);
  }
  return t;
}
function iniciado(humanos = 2, formato: "mini16" | "copa32" = "mini16"): TorneioOnline {
  const t = lobby(humanos, formato);
  expect(iniciar(t, "u0", T0).ok).toBe(true);
  return t;
}
/** Abre a mesa (como a sala faz) e devolve-a. */
function abrir(t: TorneioOnline, m: MesaOnline): MesaOnline {
  expect(abrirMesa(t, m.id, `k-${m.id}`)).toBe(true);
  return mesaPorId(t, m.id)!;
}
function terminarMesa(t: TorneioOnline, m: MesaOnline, agora: number): void {
  const fatos = jogarMesaDeBots(m.assentos.map((id) => t.participantes[id].nome), m.semente);
  expect(registrarResultado(t, { mesaId: m.id, chave: `k-${m.id}`, partidaId: `p-${m.id}`, fatos, agora }).efeito).toBe("registrado");
}
function jogarTudo(t: TorneioOnline): void {
  for (let guarda = 0; t.status === "andamento" && guarda < 10; guarda++) {
    for (const m of mesasParaAbrir(t)) terminarMesa(t, abrir(t, m), T0 + MIN);
  }
}
/** Abre todas as mesas da fase atual e devolve a de uma conta. */
function mesaDe(t: TorneioOnline, playerId: string): MesaOnline {
  for (const m of mesasParaAbrir(t)) abrir(t, m);
  return mesaAtualDe(t, participanteDe(t, playerId)!.id)!;
}

describe("os prazos da decisão", () => {
  it("5 min de ausência, 5 min de inatividade, 5 min de lobby sem atividade, 5 min de torneio sem humano ativo", () => {
    expect(LIMITES_DO_TORNEIO.ausenciaMaxMs).toBe(5 * MIN);
    expect(LIMITES_DO_TORNEIO.inatividadeMaxMs).toBe(5 * MIN);
    expect(LIMITES_DO_TORNEIO.lobbySemHumanosMs).toBe(5 * MIN);
    expect(LIMITES_DO_TORNEIO.torneioSemHumanosMs).toBe(5 * MIN);
    expect(AVISO_DE_ABANDONO).toMatch(/5 minutos/);
  });
});

describe("ausência de UM participante, com outro humano jogando", () => {
  it("volta com 4 min 59 s (queda curta, tela bloqueada, recarga): permitida; a nova ausência SÓ tem prazo novo depois de jogar", () => {
    const t = iniciado();
    mesaDe(t, "u1");
    marcarAusente(t, "u1", T0 + MIN);
    expect(podeVoltar(t, "u1", T0 + MIN + 5 * MIN - SEG)).toBe(true);
    expect(aplicarPresenca(t, so("u0"), T0 + MIN + 5 * MIN - SEG).abandonaram).toEqual([]);
    marcarPresente(t, "u1", T0 + MIN + 5 * MIN - SEG);
    // voltou e jogou de verdade (carta ou trunfo dele): uma ausência NOVA tem os 5 min inteiros
    expect(registrarJogadaHumana(t, "u1", T0 + 7 * MIN)).toBe(true);
    marcarAusente(t, "u1", T0 + 10 * MIN);
    expect(podeVoltar(t, "u1", T0 + 14 * MIN)).toBe(true);
    expect(podeVoltar(t, "u1", T0 + 15 * MIN)).toBe(false);
  });

  it("a partir de 5 min — no instante exato: a porta fecha, mesmo antes da ronda declarar", () => {
    const t = iniciado();
    marcarAusente(t, "u1", T0 + MIN);
    expect(podeVoltar(t, "u1", T0 + 6 * MIN - 1)).toBe(true);
    expect(podeVoltar(t, "u1", T0 + 6 * MIN)).toBe(false);
    expect(abandonou(t, "u1")).toBe(false); // ainda não declarado…
  });

  it("a ronda declara o abandono DEFINITIVO; o torneio segue para quem ficou", () => {
    const t = iniciado();
    marcarAusente(t, "u1", T0 + MIN);
    expect(aplicarPresenca(t, so("u0"), T0 + 6 * MIN - 1)).toEqual({ abandonaram: [], encerrado: false });
    expect(aplicarPresenca(t, so("u0"), T0 + 6 * MIN)).toEqual({ abandonaram: ["u1"], encerrado: false });
    expect(t.status).toBe("andamento");
    expect(abandonou(t, "u1")).toBe(true);
    // definitivo: mesmo "presente" de novo, não volta — e a inscrição recusa com o motivo
    marcarPresente(t, "u1", T0 + 6 * MIN);
    expect(podeVoltar(t, "u1", T0 + 6 * MIN + 1)).toBe(false);
    const r = inscrever(t, { playerId: "u1" });
    expect(r).toMatchObject({ ok: false, code: "PRAZO_DE_VOLTA_ESGOTADO", message: AVISO_DE_ABANDONO });
    // quem abandonou fica livre para outro torneio; quem ficou continua ativo aqui
    expect(humanosAtivos(t)).toEqual(["u0"]);
    // idempotente
    expect(aplicarPresenca(t, so("u0"), T0 + 19 * MIN).abandonaram).toEqual([]);
  });

  it("tentativa de volta VÁRIOS DIAS depois: recusada", () => {
    const t = iniciado();
    marcarAusente(t, "u1", T0);
    expect(podeVoltar(t, "u1", T0 + 3 * 24 * 60 * MIN)).toBe(false);
  });

  it("o torneio termina normalmente com o abandonado; campeão único, sem 'abandono' no motivo", () => {
    const t = iniciado();
    marcarAusente(t, "u1", T0);
    aplicarPresenca(t, so("u0"), T0 + 5 * MIN);
    jogarTudo(t);
    expect(t.status).toBe("encerrado");
    expect(t.campeao).not.toBeNull();
    expect(t.motivo).toBeNull(); // fim normal ≠ abandono
  });
});

describe("INATIVIDADE: humano CONECTADO que deixa o servidor jogar por ele", () => {
  it("5 min de jogadas automáticas sem gesto: abandonado (conectado o tempo todo); 4 min 59 s ainda não", () => {
    const t = iniciado();
    mesaDe(t, "u1");
    expect(marcarDecisaoAutomatica(t, "u1", T0 + MIN)).toBe(true); // 1ª decisão tomada pelo servidor
    // as seguintes não mexem no começo (nem gravam de novo)
    for (let k = 1; k <= 12; k++) expect(marcarDecisaoAutomatica(t, "u1", T0 + MIN + k * 25 * SEG)).toBe(false);
    expect(tempoInativo(t, "u1", T0 + 6 * MIN - SEG)).toBe(5 * MIN - SEG);
    expect(podeVoltar(t, "u1", T0 + 6 * MIN - SEG)).toBe(true);
    expect(aplicarPresenca(t, so("u0", "u1"), T0 + 6 * MIN - SEG).abandonaram).toEqual([]);
    expect(podeVoltar(t, "u1", T0 + 6 * MIN)).toBe(false); // a porta fecha no instante exato
    expect(aplicarPresenca(t, so("u0", "u1"), T0 + 6 * MIN)).toEqual({ abandonaram: ["u1"], encerrado: false });
    expect(abandonou(t, "u1")).toBe(true);
    expect(t.status).toBe("andamento"); // o u0, ativo, segue
    expect(humanosAtivos(t)).toEqual(["u0"]);
  });

  it("qualquer gesto humano zera (carta, trunfo, próxima mão); depois, o prazo recomeça na próxima decisão expirada", () => {
    const t = iniciado();
    mesaDe(t, "u1");
    marcarDecisaoAutomatica(t, "u1", T0);
    expect(registrarGestoHumano(t, "u1", T0 + 5 * MIN - SEG)).toBe(true); // jogou com 4:59
    expect(tempoInativo(t, "u1", T0 + 9 * MIN)).toBe(0);
    expect(aplicarPresenca(t, so("u0", "u1"), T0 + 9 * MIN).abandonaram).toEqual([]);
    expect(registrarGestoHumano(t, "u1", T0 + 9 * MIN)).toBe(false); // nada a zerar: não grava
    marcarDecisaoAutomatica(t, "u1", T0 + 10 * MIN);
    expect(aplicarPresenca(t, so("u0", "u1"), T0 + 15 * MIN - 1).abandonaram).toEqual([]);
    expect(aplicarPresenca(t, so("u0", "u1"), T0 + 15 * MIN).abandonaram).toEqual(["u1"]);
  });

  it("gesto que chega DEPOIS do prazo não salva: a porta já fechou", () => {
    const t = iniciado();
    mesaDe(t, "u1");
    marcarDecisaoAutomatica(t, "u1", T0);
    expect(registrarGestoHumano(t, "u1", T0 + 5 * MIN)).toBe(false);
    expect(podeVoltar(t, "u1", T0 + 5 * MIN)).toBe(false);
    expect(aplicarPresenca(t, so("u0", "u1"), T0 + 5 * MIN + 10 * SEG).abandonaram).toEqual(["u1"]);
  });

  it("conexão, heartbeat e reconexão automática NÃO contam: a inatividade segue correndo", () => {
    const t = iniciado();
    mesaDe(t, "u1");
    marcarDecisaoAutomatica(t, "u1", T0);
    // o socket cai e volta sozinho (reconexão automática), a ronda vê a conexão viva várias vezes
    marcarAusente(t, "u1", T0 + MIN);
    marcarPresente(t, "u1", T0 + MIN);
    for (let k = 2; k <= 4; k++) expect(aplicarPresenca(t, so("u0", "u1"), T0 + k * MIN).abandonaram).toEqual([]);
    registrarAtividade(t, T0 + 4 * MIN); // "atividade de lobby" não existe no torneio iniciado
    expect(tempoInativo(t, "u1", T0 + 4 * MIN)).toBe(4 * MIN);
    expect(aplicarPresenca(t, so("u0", "u1"), T0 + 5 * MIN).abandonaram).toEqual(["u1"]);
  });

  it("jogadas de BOT não contam: decisão automática de quem não é humano do torneio não mexe em nada", () => {
    const t = iniciado();
    expect(marcarDecisaoAutomatica(t, "bot:2", T0)).toBe(false);
    expect(t.inativos).toBeUndefined();
    // nem de quem já abandonou
    marcarAusente(t, "u1", T0);
    aplicarPresenca(t, so("u0"), T0 + 5 * MIN);
    expect(marcarDecisaoAutomatica(t, "u1", T0 + 6 * MIN)).toBe(false);
  });

  it("ESPERA LEGÍTIMA não acumula: a mesa dele acaba e ele espera as outras (pausa), sem decisão pendente", () => {
    const t = iniciado();
    const m = mesaDe(t, "u1");
    marcarDecisaoAutomatica(t, "u1", T0); // inativo nos últimos 2 min da mesa dele
    terminarMesa(t, m, T0 + 2 * MIN); // a mesa acaba: pausa com 2 min
    expect(t.inativos?.u1).toBeUndefined();
    expect(t.inatividadeAcumulada?.u1).toBe(2 * MIN);
    // espera 20 min pelas outras mesas (ou assiste à chave): nada acontece
    expect(aplicarPresenca(t, so("u0", "u1"), T0 + 22 * MIN).abandonaram).toEqual([]);
    expect(tempoInativo(t, "u1", T0 + 22 * MIN)).toBe(2 * MIN);
    expect(podeVoltar(t, "u1", T0 + 22 * MIN)).toBe(true);
  });

  it("retoma de onde pausou na próxima decisão tomada por ele; um gesto zera também a parte pausada", () => {
    const t = iniciado();
    const m = mesaDe(t, "u1");
    marcarDecisaoAutomatica(t, "u1", T0);
    terminarMesa(t, m, T0 + 2 * MIN);
    // fase seguinte: a próxima decisão expirada retoma com 2 min já somados
    expect(marcarDecisaoAutomatica(t, "u1", T0 + 30 * MIN)).toBe(true);
    expect(aplicarPresenca(t, so("u0", "u1"), T0 + 33 * MIN - 1).abandonaram).toEqual([]);
    expect(aplicarPresenca(t, so("u0", "u1"), T0 + 33 * MIN).abandonaram).toEqual(["u1"]);
    // outro torneio: a pausa zera com um gesto
    const t2 = iniciado();
    const m2 = mesaDe(t2, "u1");
    marcarDecisaoAutomatica(t2, "u1", T0);
    terminarMesa(t2, m2, T0 + 4 * MIN);
    expect(registrarGestoHumano(t2, "u1", T0 + 10 * MIN)).toBe(true);
    expect(tempoInativo(t2, "u1", T0 + 10 * MIN)).toBe(0);
  });

  it("mesa perdida (será reaberta do início): a inatividade pausa até a mesa voltar a exigir decisão", () => {
    const t = iniciado();
    const m = mesaDe(t, "u1");
    marcarDecisaoAutomatica(t, "u1", T0);
    expect(perderMesa(t, m.id, `k-${m.id}`)).toBe("reaberta");
    expect(t.inatividadeAcumulada?.u1).toBeGreaterThanOrEqual(0);
    expect(t.inativos?.u1).toBeUndefined();
  });

  it("eliminado assistindo / sem mesa: nunca vira inativo (não há decisão a tomar por ele)", () => {
    const t = iniciado();
    // u1 sem nenhuma decisão automática, conectado, por 1 h
    expect(aplicarPresenca(t, so("u0", "u1"), T0 + 60 * MIN).abandonaram).toEqual([]);
    expect(t.inativos).toBeUndefined();
  });
});

describe("TODOS os humanos sem atividade (ausentes e/ou inativos)", () => {
  it("todos AUSENTES: com 4 min 59 s desde a saída do ÚLTIMO nada muda; com 5 min, interrompido sem campeão (sem XP)", () => {
    const t = iniciado();
    marcarAusente(t, "u0", T0);
    marcarAusente(t, "u1", T0 + MIN); // o último saiu 1 min depois
    expect(aplicarPresenca(t, nenhum, T0 + 6 * MIN - SEG).encerrado).toBe(false);
    const e = aplicarPresenca(t, nenhum, T0 + 6 * MIN);
    expect(e.encerrado).toBe(true);
    expect(t.status).toBe("interrompido");
    expect(t.campeao).toBeNull();
    expect(t.motivo!.startsWith(MOTIVO_DE_ABANDONO)).toBe(true);
    expect(t.motivo).toBe("abandono: nenhum humano ativo");
    expect(t.encerradoEm).toBe(T0 + 6 * MIN);
    // nenhuma mesa fica "jogando" com chave viva: nada mais registra resultado
    expect(t.mesas.every((m) => m.resultado || (m.estado === "pendente" && m.chave === null))).toBe(true);
    expect(humanosAtivos(t)).toEqual([]);
  });

  it("todos CONECTADOS mas INATIVOS por 5 min: abandonados e torneio interrompido (sem XP)", () => {
    const t = iniciado();
    for (const m of mesasParaAbrir(t)) abrir(t, m);
    marcarDecisaoAutomatica(t, "u0", T0);
    marcarDecisaoAutomatica(t, "u1", T0 + 30 * SEG);
    expect(aplicarPresenca(t, so("u0", "u1"), T0 + 5 * MIN + 30 * SEG - 1).encerrado).toBe(false);
    const e = aplicarPresenca(t, so("u0", "u1"), T0 + 5 * MIN + 30 * SEG);
    expect(e.encerrado).toBe(true);
    expect(t.status).toBe("interrompido");
    expect(t.campeao).toBeNull();
    expect(t.motivo).toBe("abandono: nenhum humano ativo");
  });

  it("um AUSENTE e um INATIVO: conta desde que o ÚLTIMO deixou de estar ativo", () => {
    const t = iniciado();
    mesaDe(t, "u0");
    marcarAusente(t, "u1", T0);
    marcarDecisaoAutomatica(t, "u0", T0 + 2 * MIN);
    expect(aplicarPresenca(t, so("u0"), T0 + 7 * MIN - 1).encerrado).toBe(false);
    expect(abandonou(t, "u1")).toBe(true); // o ausente já caiu antes, sozinho
    expect(aplicarPresenca(t, so("u0"), T0 + 7 * MIN).encerrado).toBe(true);
    expect(t.status).toBe("interrompido");
  });

  it("um humano ATIVO basta: os outros ausentes viram bot e o torneio segue", () => {
    const t = iniciado(3);
    marcarAusente(t, "u1", T0);
    marcarAusente(t, "u2", T0);
    expect(aplicarPresenca(t, so("u0"), T0 + 60 * MIN)).toMatchObject({ encerrado: false });
    expect(t.status).toBe("andamento");
    expect(abandonou(t, "u1") && abandonou(t, "u2")).toBe(true);
    expect(abandonou(t, "u0")).toBe(false);
  });

  it("um ativo e um INATIVO: o inativo vira bot, o ativo segue (mesmo quando o inativo é o anfitrião)", () => {
    const t = iniciado();
    mesaDe(t, "u0");
    marcarDecisaoAutomatica(t, "u0", T0); // o anfitrião larga o celular conectado
    expect(aplicarPresenca(t, so("u0", "u1"), T0 + 5 * MIN)).toEqual({ abandonaram: ["u0"], encerrado: false });
    expect(aplicarPresenca(t, so("u1"), T0 + 30 * MIN).encerrado).toBe(false);
    expect(t.status).toBe("andamento");
  });
});

describe("16 e 32 participantes: a mesma regra", () => {
  for (const formato of ["mini16", "copa32"] as const) {
    it(`${formato}: ausência e inatividade de 5 min, retomada com 4:59, fim sem humano ativo`, () => {
      const t = iniciado(4, formato);
      expect(t.participantes).toHaveLength(formato === "mini16" ? 16 : 32);
      for (const m of mesasParaAbrir(t)) abrir(t, m);
      marcarAusente(t, "u1", T0);
      marcarDecisaoAutomatica(t, "u2", T0);
      expect(podeVoltar(t, "u1", T0 + 5 * MIN - SEG)).toBe(true);
      expect(podeVoltar(t, "u2", T0 + 5 * MIN - SEG)).toBe(true);
      expect(aplicarPresenca(t, so("u0", "u2", "u3"), T0 + 5 * MIN).abandonaram.sort()).toEqual(["u1", "u2"]);
      expect(t.status).toBe("andamento");
      // os outros dois também param: 5 min depois do último, fim sem campeão
      marcarAusente(t, "u0", T0 + 6 * MIN);
      marcarDecisaoAutomatica(t, "u3", T0 + 7 * MIN);
      expect(aplicarPresenca(t, so("u3"), T0 + 12 * MIN - 1).encerrado).toBe(false);
      expect(aplicarPresenca(t, so("u3"), T0 + 12 * MIN).encerrado).toBe(true);
      expect(t.campeao).toBeNull();
    });
  }
});

describe("lobby", () => {
  it("CONECTADO mas sem nenhum gesto humano por 5 min: encerrado (conexão/heartbeat não é atividade)", () => {
    const t = lobby();
    registrarAtividade(t, T0 + MIN); // último gesto: alguém confirmou
    // os dois seguem conectados o tempo todo (o "heartbeat" é só a conexão viva)
    expect(aplicarPresenca(t, so("u0", "u1"), T0 + 6 * MIN - 1).encerrado).toBe(false);
    expect(aplicarPresenca(t, so("u0", "u1"), T0 + 6 * MIN).encerrado).toBe(true);
    expect(t.status).toBe("interrompido");
    expect(t.motivo).toBe("abandono: lobby sem atividade humana");
  });

  it("cada gesto renova os 5 min; o relógio nunca anda para trás", () => {
    const t = lobby();
    for (let k = 1; k <= 10; k++) {
      registrarAtividade(t, T0 + k * 4 * MIN); // um gesto a cada 4 min, por 40 min
      expect(aplicarPresenca(t, so("u0"), T0 + k * 4 * MIN + 4 * MIN).encerrado).toBe(false);
    }
    registrarAtividade(t, T0); // gesto "velho" chegando atrasado não encurta o prazo
    expect(t.atividadeEm).toBe(T0 + 40 * MIN);
  });

  it("arquivo antigo, sem atividade registrada: conta desde a criação do lobby", () => {
    const t = lobby();
    expect(t.atividadeEm).toBeUndefined();
    expect(aplicarPresenca(t, so("u0"), T0 + 5 * MIN).encerrado).toBe(true);
  });

  it("sem nenhum humano conectado por 5 min: encerrado", () => {
    const t = lobby();
    registrarAtividade(t, T0);
    marcarAusente(t, "u0", T0);
    marcarAusente(t, "u1", T0);
    expect(aplicarPresenca(t, nenhum, T0 + 5 * MIN - 1).encerrado).toBe(false);
    expect(aplicarPresenca(t, nenhum, T0 + 5 * MIN).encerrado).toBe(true);
    expect(t.status).toBe("interrompido");
    expect(t.motivo).toMatch(/^abandono: lobby/);
    // e o campo inválido no arquivo é recusado
    expect(desserializar(JSON.stringify({ ...JSON.parse(serializar(lobby())), atividadeEm: "agora" }))).toBeNull();
  });

  it("ausência no lobby não fecha a porta (o lobby tem a regra própria de desinscrição)", () => {
    const t = lobby();
    marcarAusente(t, "u1", T0);
    expect(podeVoltar(t, "u1", T0 + 6 * MIN)).toBe(true);
  });

  it("decisão automática ou gesto de mesa no lobby não existem: nada muda", () => {
    const t = lobby();
    expect(marcarDecisaoAutomatica(t, "u0", T0)).toBe(false);
    expect(registrarGestoHumano(t, "u0", T0)).toBe(false);
    expect(t.inativos).toBeUndefined();
  });
});

describe("reinício do servidor", () => {
  it("quem estava conectado começa a contar no BOOT; quem já estava ausente NÃO ganha prazo novo", () => {
    const t = iniciado();
    marcarAusente(t, "u1", T0); // u1 saiu em T0; u0 estava jogando quando o processo caiu
    const texto = serializar(t);
    const boot = T0 + 2 * MIN; // 2 min fora do ar
    const r = desserializar(texto)!;
    prepararPresencaNaRecuperacao(r, boot);
    expect(r.ausencias).toEqual({ u1: T0, u0: boot });
    // u1: 5 min desde T0, não desde o boot
    expect(podeVoltar(r, "u1", T0 + 5 * MIN)).toBe(false);
    expect(podeVoltar(r, "u0", T0 + 5 * MIN)).toBe(true);
    expect(aplicarPresenca(r, nenhum, T0 + 5 * MIN).abandonaram).toEqual(["u1"]);
  });

  it("a INATIVIDADE não zera no reinício: o arquivo relido guarda o que já somava e retoma dali", () => {
    const t = iniciado();
    mesaDe(t, "u1");
    marcarDecisaoAutomatica(t, "u1", T0); // inativo desde T0
    const boot = T0 + 3 * MIN; // o processo cai e volta (o tempo fora do ar entra na conta de quem já estava inativo)
    const r = desserializar(serializar(t))!;
    expect(r.inativos).toEqual({ u1: T0 });
    // a sala recuperada prepara a presença (pausa a inatividade com o que já somava)
    prepararPresencaNaRecuperacao(r, boot);
    expect(tempoInativo(r, "u1", boot + 10 * MIN)).toBe(3 * MIN); // pausado: esperando a mesa reabrir
    // segundo reinício, com a pausa gravada: ainda não zera
    const r2 = desserializar(serializar(r))!;
    expect(r2.inatividadeAcumulada).toEqual({ u1: 3 * MIN });
    // o u1 volta conectado e a mesa reaberta decide por ele de novo: retoma dos 3 min
    marcarPresente(r2, "u1", boot);
    marcarPresente(r2, "u0", boot);
    marcarDecisaoAutomatica(r2, "u1", boot + MIN);
    expect(aplicarPresenca(r2, so("u0", "u1"), boot + 3 * MIN - 1).abandonaram).toEqual([]);
    expect(aplicarPresenca(r2, so("u0", "u1"), boot + 3 * MIN).abandonaram).toEqual(["u1"]);
  });

  it("o abandono declarado sobrevive ao reinício", () => {
    const t = iniciado();
    marcarAusente(t, "u1", T0);
    aplicarPresenca(t, so("u0"), T0 + 5 * MIN);
    const r = desserializar(serializar(t))!;
    expect(abandonou(r, "u1")).toBe(true);
    prepararPresencaNaRecuperacao(r, T0 + 10 * MIN);
    expect(podeVoltar(r, "u1", T0 + 10 * MIN)).toBe(false);
  });
});

describe("o arquivo", () => {
  it("arquivo ANTERIOR (sem os campos novos) continua legível — sem ausências nem inatividade", () => {
    const t = iniciado();
    mesaDe(t, "u1");
    marcarDecisaoAutomatica(t, "u1", T0);
    const o = JSON.parse(serializar(t));
    for (const campo of ["ausencias", "abandonos", "atividadeEm", "inativos", "inatividadeAcumulada"]) delete o[campo];
    const r = desserializar(JSON.stringify(o))!;
    expect(r).not.toBeNull();
    expect(podeVoltar(r, "u1", T0 + 99 * MIN)).toBe(true);
    expect(tempoInativo(r, "u1", T0 + 99 * MIN)).toBe(0);
    expect(aplicarPresenca(r, so("u0", "u1"), T0 + 99 * MIN).abandonaram).toEqual([]);
  });

  it("os campos novos vão e voltam pelo arquivo", () => {
    const t = iniciado();
    const m = mesaDe(t, "u1");
    marcarDecisaoAutomatica(t, "u0", T0);
    marcarDecisaoAutomatica(t, "u1", T0);
    terminarMesa(t, m, T0 + MIN);
    const r = desserializar(serializar(t))!;
    expect(r.inativos).toEqual(t.inativos);
    expect(r.inatividadeAcumulada).toEqual(t.inatividadeAcumulada);
    expect(r.inatividadeAcumulada?.u1).toBe(MIN);
    expect(humanosDaMesa(t, m)).toContain("u1");
  });

  it("campos de presença adulterados: o arquivo inteiro é recusado", () => {
    const t = iniciado();
    for (const ruim of [
      { ausencias: [1] }, { ausencias: { u1: "ontem" } }, { abandonos: { u1: 1.5 } }, { abandonos: null }, { ausencias: { "": 1 } },
      { inativos: [1] }, { inativos: { u1: "ontem" } }, { inativos: null }, { inatividadeAcumulada: { u1: -1 } },
      { inatividadeAcumulada: { u1: 0.5 } }, { inatividadeAcumulada: { "": 1 } },
    ]) {
      expect(desserializar(JSON.stringify({ ...JSON.parse(serializar(t)), ...ruim })), JSON.stringify(ruim)).toBeNull();
    }
  });
});

// ─────────────── NOVAS AUSÊNCIAS (decisão do dono, 02/12/2026) ───────────────
// O prazo de 5 min só volta inteiro depois de um retorno legítimo ao assento E de uma jogada humana
// efetiva da própria pessoa (carta ou trunfo). Reconexão, recarga, heartbeat, consulta da chave, pedir a
// próxima mão e jogada de bot não renovam. O tempo conectado não conta como ausência.
describe("novas ausências: prazo novo só depois de jogar de verdade", () => {
  it("voltar SEM jogar: a segunda ausência continua de onde a primeira parou (o tempo conectado não conta)", () => {
    const t = iniciado();
    mesaDe(t, "u1");
    marcarAusente(t, "u1", T0);
    marcarPresente(t, "u1", T0 + 2 * MIN); // ficou 2 min fora
    // 10 min conectado, sem jogar (esperando a vez ou a próxima mesa): nada corre
    expect(aplicarPresenca(t, so("u0", "u1"), T0 + 12 * MIN).abandonaram).toEqual([]);
    expect(tempoAusente(t, "u1", T0 + 12 * MIN)).toBe(2 * MIN);
    marcarAusente(t, "u1", T0 + 12 * MIN);
    expect(prazoDeVolta(t, "u1", T0 + 12 * MIN, false)).toEqual({ restaMs: 3 * MIN, motivo: "ausencia" });
    expect(podeVoltar(t, "u1", T0 + 15 * MIN - 1)).toBe(true);
    expect(aplicarPresenca(t, so("u0"), T0 + 15 * MIN - 1).abandonaram).toEqual([]);
    expect(podeVoltar(t, "u1", T0 + 15 * MIN)).toBe(false);
    expect(aplicarPresenca(t, so("u0"), T0 + 15 * MIN).abandonaram).toEqual(["u1"]);
  });

  it("renovação ARTIFICIAL: recarregar/reconectar várias vezes não devolve o prazo", () => {
    const t = iniciado();
    mesaDe(t, "u1");
    for (let k = 0; k < 4; k++) {
      marcarAusente(t, "u1", T0 + k * 10 * MIN);
      marcarPresente(t, "u1", T0 + k * 10 * MIN + MIN); // 1 min fora, volta, sai de novo
    }
    // 4 min já gastos: a quinta saída tem só 1 min
    marcarAusente(t, "u1", T0 + 50 * MIN);
    expect(podeVoltar(t, "u1", T0 + 51 * MIN - 1)).toBe(true);
    expect(aplicarPresenca(t, so("u0"), T0 + 51 * MIN).abandonaram).toEqual(["u1"]);
  });

  it("pedir a próxima mão (gesto) zera a inatividade, mas NÃO devolve o prazo de ausência; carta/trunfo devolve", () => {
    const t = iniciado();
    mesaDe(t, "u1");
    marcarAusente(t, "u1", T0);
    marcarPresente(t, "u1", T0 + 3 * MIN);
    registrarGestoHumano(t, "u1", T0 + 4 * MIN); // "próxima mão"
    expect(tempoAusente(t, "u1", T0 + 4 * MIN)).toBe(3 * MIN);
    expect(registrarJogadaHumana(t, "u1", T0 + 5 * MIN)).toBe(true); // carta dele
    expect(tempoAusente(t, "u1", T0 + 5 * MIN)).toBe(0);
    expect(registrarJogadaHumana(t, "u1", T0 + 5 * MIN)).toBe(false); // nada mais a devolver
    marcarAusente(t, "u1", T0 + 6 * MIN);
    expect(prazoDeVolta(t, "u1", T0 + 6 * MIN, false)).toEqual({ restaMs: 5 * MIN, motivo: "ausencia" });
  });

  it("jogada de BOT, conta abandonada e jogada depois do prazo não devolvem nada", () => {
    const t = iniciado();
    mesaDe(t, "u1");
    expect(registrarJogadaHumana(t, "bot:2", T0)).toBe(false);
    marcarAusente(t, "u1", T0);
    marcarPresente(t, "u1", T0 + 4 * MIN);
    abandonarDeVez(t, "u1", T0 + 4 * MIN + SEG);
    expect(registrarJogadaHumana(t, "u1", T0 + 4 * MIN + 2 * SEG)).toBe(false);
    expect(t.ausenciaConsumida).toEqual({ u1: 4 * MIN });
  });

  it("o tempo gasto sobrevive ao REINÍCIO do servidor (o boot não renova)", () => {
    const t = iniciado();
    mesaDe(t, "u1");
    marcarAusente(t, "u1", T0);
    marcarPresente(t, "u1", T0 + 3 * MIN);
    const r = desserializar(serializar(t))!;
    expect(r.ausenciaConsumida).toEqual({ u1: 3 * MIN });
    const boot = T0 + 20 * MIN;
    prepararPresencaNaRecuperacao(r, boot);
    expect(podeVoltar(r, "u1", boot + 2 * MIN - 1)).toBe(true);
    expect(podeVoltar(r, "u1", boot + 2 * MIN)).toBe(false);
    // valor inválido no arquivo: recusado
    expect(desserializar(JSON.stringify({ ...JSON.parse(serializar(t)), ausenciaConsumida: { u1: -1 } }))).toBeNull();
  });

  it("todos os humanos fora: o encerramento continua contando da saída REAL do último (5 min)", () => {
    const t = iniciado();
    mesaDe(t, "u1");
    marcarAusente(t, "u0", T0);
    marcarPresente(t, "u0", T0 + 2 * MIN); // u0 já gastou 2 min
    marcarAusente(t, "u0", T0 + 10 * MIN);
    marcarAusente(t, "u1", T0 + 10 * MIN);
    expect(aplicarPresenca(t, nenhum, T0 + 13 * MIN)).toEqual({ abandonaram: ["u0"], encerrado: false });
    expect(aplicarPresenca(t, nenhum, T0 + 15 * MIN - 1).encerrado).toBe(false);
    expect(aplicarPresenca(t, nenhum, T0 + 15 * MIN).encerrado).toBe(true);
  });

  it("no LOBBY, sair e voltar não acumula nada", () => {
    const t = lobby();
    marcarAusente(t, "u1", T0);
    marcarPresente(t, "u1", T0 + 4 * MIN);
    expect(t.ausenciaConsumida).toBeUndefined();
  });
});
