// ABANDONO, AUSÊNCIA E RETOMADA NO TORNEIO ONLINE — a REGRA, pura, com o relógio CONTROLADO.
//
// Decisão do dono (26/11/2026): ausência contínua de um participante 3 min → não volta mais (o bot
// assume de vez); lobby sem nenhum humano 5 min → encerrado; torneio iniciado sem nenhum humano 3 min →
// encerrado sem campeão (logo, sem XP); encerrado fica visível até 15 min (sala, `retencaoAposFimMs`).
// Todo instante aqui é passado explicitamente — o relógio é o do SERVIDOR, nunca o do celular.
import { afterEach, describe, expect, it } from "vitest";
import { jogarMesaDeBots } from "@king/engine";
import {
  AVISO_DE_ABANDONO, LIMITES_DO_TORNEIO, MOTIVO_DE_ABANDONO, abandonou, abrirMesa, aplicarPresenca, confirmar,
  criarTorneio, desserializar, humanosAtivos, iniciar, inscrever, marcarAusente, marcarPresente, mesaPorId,
  mesasParaAbrir, podeVoltar, prepararPresencaNaRecuperacao, registrarAtividade, registrarResultado, restaurarLimites,
  serializar,
  type TorneioOnline,
} from "./coordenador.js";

const T0 = 1_700_000_000_000;
const MIN = 60_000;
const nenhum = new Set<string>();
const so = (...c: string[]) => new Set(c);

afterEach(() => restaurarLimites());

function lobby(humanos = 2): TorneioOnline {
  const t = criarTorneio({ id: "00000000-0000-4000-8000-000000000001", codigo: "123456", formato: "mini16", agora: T0, semente: 77 });
  for (let i = 0; i < humanos; i++) {
    expect(inscrever(t, { playerId: `u${i}`, nick: `H${i}`, avatar: "leao" }).ok).toBe(true);
    expect(confirmar(t, `u${i}`, true).ok).toBe(true);
  }
  return t;
}
function iniciado(humanos = 2): TorneioOnline {
  const t = lobby(humanos);
  expect(iniciar(t, "u0", T0).ok).toBe(true);
  return t;
}
function jogarTudo(t: TorneioOnline): void {
  for (let guarda = 0; t.status === "andamento" && guarda < 10; guarda++) {
    for (const m of mesasParaAbrir(t)) {
      expect(abrirMesa(t, m.id, `k-${m.id}`)).toBe(true);
      const mesa = mesaPorId(t, m.id)!;
      const fatos = jogarMesaDeBots(mesa.assentos.map((id) => t.participantes[id].nome), mesa.semente);
      expect(registrarResultado(t, { mesaId: m.id, chave: `k-${m.id}`, partidaId: `p-${m.id}`, fatos, agora: T0 + MIN }).efeito).toBe("registrado");
    }
  }
}

describe("os prazos da decisão", () => {
  it("3 min de ausência, 5 min de lobby vazio, 3 min de torneio sem humano", () => {
    expect(LIMITES_DO_TORNEIO.ausenciaMaxMs).toBe(3 * MIN);
    expect(LIMITES_DO_TORNEIO.lobbySemHumanosMs).toBe(5 * MIN);
    expect(LIMITES_DO_TORNEIO.torneioSemHumanosMs).toBe(3 * MIN);
  });
});

describe("ausência de UM participante, com outro humano jogando", () => {
  it("volta ANTES de 3 min (queda curta, tela bloqueada, recarga): permitida, e o contador zera", () => {
    const t = iniciado();
    marcarAusente(t, "u1", T0 + MIN);
    expect(podeVoltar(t, "u1", T0 + MIN + 3 * MIN - 1)).toBe(true);
    marcarPresente(t, "u1");
    // uma ausência NOVA começa do zero
    marcarAusente(t, "u1", T0 + 10 * MIN);
    expect(podeVoltar(t, "u1", T0 + 12 * MIN)).toBe(true);
  });

  it("a partir de 3 min: a porta fecha no instante exato, mesmo antes da ronda declarar", () => {
    const t = iniciado();
    marcarAusente(t, "u1", T0 + MIN);
    expect(podeVoltar(t, "u1", T0 + 4 * MIN)).toBe(false);
    expect(abandonou(t, "u1")).toBe(false); // ainda não declarado…
  });

  it("a ronda declara o abandono DEFINITIVO; o torneio segue para quem ficou", () => {
    const t = iniciado();
    marcarAusente(t, "u1", T0 + MIN);
    expect(aplicarPresenca(t, so("u0"), T0 + 4 * MIN - 1)).toEqual({ abandonaram: [], encerrado: false });
    expect(aplicarPresenca(t, so("u0"), T0 + 4 * MIN)).toEqual({ abandonaram: ["u1"], encerrado: false });
    expect(t.status).toBe("andamento");
    expect(abandonou(t, "u1")).toBe(true);
    // definitivo: mesmo "presente" de novo, não volta — e a inscrição recusa com o motivo
    marcarPresente(t, "u1");
    expect(podeVoltar(t, "u1", T0 + 4 * MIN + 1)).toBe(false);
    const r = inscrever(t, { playerId: "u1" });
    expect(r).toMatchObject({ ok: false, code: "PRAZO_DE_VOLTA_ESGOTADO", message: AVISO_DE_ABANDONO });
    // quem abandonou fica livre para outro torneio; quem ficou continua ativo aqui
    expect(humanosAtivos(t)).toEqual(["u0"]);
    // idempotente
    expect(aplicarPresenca(t, so("u0"), T0 + 9 * MIN).abandonaram).toEqual([]);
  });

  it("tentativa de volta VÁRIOS DIAS depois: recusada", () => {
    const t = iniciado();
    marcarAusente(t, "u1", T0);
    expect(podeVoltar(t, "u1", T0 + 3 * 24 * 60 * MIN)).toBe(false);
  });

  it("o torneio termina normalmente com o abandonado; campeão único, sem 'abandono' no motivo", () => {
    const t = iniciado();
    marcarAusente(t, "u1", T0);
    aplicarPresenca(t, so("u0"), T0 + 3 * MIN);
    jogarTudo(t);
    expect(t.status).toBe("encerrado");
    expect(t.campeao).not.toBeNull();
    expect(t.motivo).toBeNull(); // fim normal ≠ abandono
  });
});

describe("TODOS os humanos ausentes", () => {
  it("menos de 3 min desde a saída do ÚLTIMO: nada muda; 3 min: interrompido como abandono, sem campeão (sem XP)", () => {
    const t = iniciado();
    marcarAusente(t, "u0", T0);
    marcarAusente(t, "u1", T0 + MIN); // o último saiu 1 min depois
    expect(aplicarPresenca(t, nenhum, T0 + 4 * MIN - 1).encerrado).toBe(false);
    const e = aplicarPresenca(t, nenhum, T0 + 4 * MIN);
    expect(e.encerrado).toBe(true);
    expect(t.status).toBe("interrompido");
    expect(t.campeao).toBeNull();
    expect(t.motivo!.startsWith(MOTIVO_DE_ABANDONO)).toBe(true);
    expect(t.encerradoEm).toBe(T0 + 4 * MIN);
    // nenhuma mesa fica "jogando" com chave viva: nada mais registra resultado
    expect(t.mesas.every((m) => m.resultado || (m.estado === "pendente" && m.chave === null))).toBe(true);
    expect(humanosAtivos(t)).toEqual([]);
  });

  it("um humano presente basta para o torneio seguir", () => {
    const t = iniciado(3);
    marcarAusente(t, "u1", T0);
    marcarAusente(t, "u2", T0);
    expect(aplicarPresenca(t, so("u0"), T0 + 60 * MIN).encerrado).toBe(false);
    expect(t.status).toBe("andamento");
  });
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
    expect(podeVoltar(t, "u1", T0 + 4 * MIN)).toBe(true);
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
    // u1: 3 min desde T0, não desde o boot
    expect(podeVoltar(r, "u1", T0 + 3 * MIN)).toBe(false);
    expect(podeVoltar(r, "u0", T0 + 3 * MIN)).toBe(true);
    expect(aplicarPresenca(r, nenhum, T0 + 3 * MIN).abandonaram).toEqual(["u1"]);
  });

  it("o abandono declarado sobrevive ao reinício", () => {
    const t = iniciado();
    marcarAusente(t, "u1", T0);
    aplicarPresenca(t, so("u0"), T0 + 3 * MIN);
    const r = desserializar(serializar(t))!;
    expect(abandonou(r, "u1")).toBe(true);
    prepararPresencaNaRecuperacao(r, T0 + 10 * MIN);
    expect(podeVoltar(r, "u1", T0 + 10 * MIN)).toBe(false);
  });
});

describe("o arquivo", () => {
  it("arquivo ANTERIOR (sem os campos novos) continua legível — e sem ausências", () => {
    const t = iniciado();
    const o = JSON.parse(serializar(t));
    delete o.ausencias;
    delete o.abandonos;
    const r = desserializar(JSON.stringify(o))!;
    expect(r).not.toBeNull();
    expect(podeVoltar(r, "u1", T0 + 99 * MIN)).toBe(true);
  });

  it("campos de presença adulterados: o arquivo inteiro é recusado", () => {
    const t = iniciado();
    for (const ruim of [{ ausencias: [1] }, { ausencias: { u1: "ontem" } }, { abandonos: { u1: 1.5 } }, { abandonos: null }, { ausencias: { "": 1 } }]) {
      expect(desserializar(JSON.stringify({ ...JSON.parse(serializar(t)), ...ruim })), JSON.stringify(ruim)).toBeNull();
    }
  });
});
