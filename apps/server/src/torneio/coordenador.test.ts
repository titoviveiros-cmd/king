// O COORDENADOR, sem rede: a chave inteira de 16 e de 32, com 2, 3, 4 e muitos humanos, jogada
// pelo MOTOR (Bot Normal nos quatro assentos de cada mesa — os humanos aqui são só identidades).
// A sala e a rede têm suíte própria (`rooms/torneio.test.ts`); aqui se prova a REGRA.
import { describe, expect, it } from "vitest";
import { classificar, jogarMesaDeBots, type FatosDaMesa } from "@king/engine";
import {
  LIMITES_DO_TORNEIO, abrirMesa, avancar, capacidade, confirmar, criarTorneio, desinscrever, desserializar,
  eliminado, expirarSeVencido, faseAtual, humanosAtivos, inscrever, mesaAtualDe, mesaPorId,
  mesasDaFase, mesasParaAbrir, perderMesa, registrarResultado, serializar, situacaoDe, temHumano,
  totalDeFases, type TorneioOnline,
} from "./coordenador.js";
import { iniciar } from "../testes/torneioReproduzivel.js";

const AGORA = 1_700_000_000_000;

function novo(formato: "mini16" | "copa32", semente = 12345): TorneioOnline {
  return criarTorneio({ id: "00000000-0000-4000-8000-000000000001", codigo: "123456", formato, agora: AGORA, semente });
}

function comHumanos(formato: "mini16" | "copa32", humanos: number, semente = 12345): TorneioOnline {
  const t = novo(formato, semente);
  for (let i = 0; i < humanos; i++) {
    const r = inscrever(t, { playerId: `u${i}`, nick: `Humano ${i}`, avatar: "leao" });
    expect(r.ok).toBe(true);
    expect(confirmar(t, `u${i}`, true).ok).toBe(true);
  }
  const r = iniciar(t, "u0", AGORA + 1);
  expect(r.ok).toBe(true);
  return t;
}

/** Joga a mesa pelo motor e registra com a chave da tentativa — como a sala faria. */
function jogarMesa(t: TorneioOnline, mesaId: string): FatosDaMesa {
  const m = mesaPorId(t, mesaId)!;
  if (m.estado === "pendente") expect(abrirMesa(t, mesaId, `chave-${mesaId}-${m.tentativas + 1}`)).toBe(true);
  const fatos = jogarMesaDeBots(m.assentos.map((id) => t.participantes[id].nome), m.semente);
  const r = registrarResultado(t, { mesaId, chave: m.chave!, partidaId: `p-${mesaId}`, fatos, agora: AGORA + 2 });
  expect(r.efeito).toBe("registrado");
  return fatos;
}

/** Joga o torneio inteiro, fase a fase, na ordem que a sala usaria. */
function jogarTudo(t: TorneioOnline): void {
  let guarda = 0;
  while (t.status === "andamento") {
    const abertas = mesasParaAbrir(t);
    expect(abertas.length).toBeGreaterThan(0);
    for (const m of abertas) jogarMesa(t, m.id);
    if (++guarda > 10) throw new Error("o torneio não terminou");
  }
}

describe("lobby", () => {
  it("o primeiro inscrito é o anfitrião; o anfitrião que sai passa o posto ao mais antigo", () => {
    const t = novo("mini16");
    inscrever(t, { playerId: "a", nick: "Ana" });
    inscrever(t, { playerId: "b", nick: "Bia" });
    inscrever(t, { playerId: "c", nick: "Caio" });
    expect(t.anfitriao).toBe("a");
    desinscrever(t, "a");
    expect(t.anfitriao).toBe("b");
  });

  it("a MESMA conta não ocupa duas vagas: inscrever de novo reconhece, não duplica", () => {
    const t = novo("mini16");
    inscrever(t, { playerId: "a", nick: "Ana" });
    const r = inscrever(t, { playerId: "a", nick: "Outra" });
    expect(r.ok && r.novo).toBe(false);
    expect(t.inscritos).toHaveLength(1);
    expect(t.inscritos[0].nick).toBe("Ana");
  });

  it("apelidos repetidos ganham sufixo; avatar fora do catálogo é recusado", () => {
    const t = novo("mini16");
    inscrever(t, { playerId: "a", nick: "Ana" });
    inscrever(t, { playerId: "b", nick: "ana" });
    expect(t.inscritos.map((i) => i.nick)).toEqual(["Ana", "ana 2"]);
    expect(confirmar(t, "zz", true).ok).toBe(false);
    const r = (definir: unknown) => inscrever(t, { playerId: "c", nick: "C", avatar: definir });
    expect(r("<script>").ok).toBe(true);
    expect(t.inscritos[2].avatar).toBe("leao"); // o padrão, nunca o texto do cliente
  });

  it("lotado: a 17ª inscrição num mini-torneio é recusada", () => {
    const t = novo("mini16");
    for (let i = 0; i < 16; i++) expect(inscrever(t, { playerId: `u${i}` }).ok).toBe(true);
    const r = inscrever(t, { playerId: "u16" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("TORNEIO_CHEIO");
  });

  it("só o anfitrião inicia, e só com DOIS humanos confirmados", () => {
    const t = novo("mini16");
    inscrever(t, { playerId: "a" });
    inscrever(t, { playerId: "b" });
    confirmar(t, "a", true);
    const naoAnfitriao = iniciar(t, "b", AGORA);
    expect(naoAnfitriao.ok || naoAnfitriao.code).toBe("NAO_ANFITRIAO");
    const sozinho = iniciar(t, "a", AGORA);
    expect(sozinho.ok || sozinho.code).toBe("HUMANOS_INSUFICIENTES");
    confirmar(t, "b", true);
    expect(iniciar(t, "a", AGORA).ok).toBe(true);
    // o elenco fechou: ninguém novo entra, e o início não se repete
    const tarde = inscrever(t, { playerId: "c" });
    expect(tarde.ok || tarde.code).toBe("TORNEIO_JA_COMECOU");
    const deNovo = iniciar(t, "a", AGORA);
    expect(deNovo.ok || deNovo.code).toBe("FORA_DA_FASE");
  });

  it("quem não confirmou fica de fora do elenco (e não trava os outros)", () => {
    const t = novo("mini16");
    for (const id of ["a", "b", "c"]) inscrever(t, { playerId: id });
    confirmar(t, "a", true);
    confirmar(t, "b", true);
    const r = iniciar(t, "a", AGORA);
    expect(r.ok && r.removidos).toEqual(["c"]);
    expect(t.participantes.filter((p) => p.humano).map((p) => p.playerId)).toEqual(["a", "b"]);
    expect(inscrever(t, { playerId: "c" }).ok).toBe(false);
  });
});

describe("elenco e chave", () => {
  for (const [formato, humanos] of [["mini16", 2], ["mini16", 3], ["mini16", 4], ["mini16", 16], ["copa32", 2], ["copa32", 9], ["copa32", 32]] as const) {
    it(`${formato} com ${humanos} humanos: bots completam até ${formato === "mini16" ? 16 : 32}, todos sentados uma vez`, () => {
      const t = comHumanos(formato, humanos);
      const n = capacidade(t);
      expect(t.participantes).toHaveLength(n);
      expect(t.participantes.filter((p) => p.humano)).toHaveLength(humanos);
      expect(t.participantes.filter((p) => !p.humano)).toHaveLength(n - humanos);
      // nenhum bot com playerId; nenhum humano sem
      expect(t.participantes.every((p) => (p.humano ? !!p.playerId : p.playerId === null))).toBe(true);
      // nomes únicos
      expect(new Set(t.participantes.map((p) => p.nome)).size).toBe(n);
      const sentados = mesasDaFase(t, 0).flatMap((m) => m.assentos).sort((a, b) => a - b);
      expect(sentados).toEqual(Array.from({ length: n }, (_, i) => i));
      expect(mesasDaFase(t, 0)).toHaveLength(n / 4);
      // bots não repetem bicho dentro da mesa inicial
      for (const m of mesasDaFase(t, 0)) {
        const bichosDeBot = m.assentos.filter((id) => !t.participantes[id].humano).map((id) => t.participantes[id].avatar);
        expect(new Set(bichosDeBot).size).toBe(bichosDeBot.length);
      }
    });
  }

  it("dois humanos na MESMA mesa e em mesas DIFERENTES: as duas situações acontecem pelo sorteio", () => {
    let mesma = 0;
    let diferentes = 0;
    for (let s = 1; s <= 60; s++) {
      const t = comHumanos("mini16", 2, s);
      const mesasDosHumanos = new Set(mesasDaFase(t, 0).filter((m) => m.assentos.some((id) => id < 2)).map((m) => m.id));
      if (mesasDosHumanos.size === 1) mesma++; else diferentes++;
    }
    expect(mesma).toBeGreaterThan(0);
    expect(diferentes).toBeGreaterThan(0);
  });
});

describe("torneio inteiro pelo motor", () => {
  for (const [formato, humanos] of [["mini16", 2], ["mini16", 4], ["copa32", 3], ["copa32", 12]] as const) {
    it(`${formato} com ${humanos} humanos: fases na ordem, 2 por mesa, campeão único`, () => {
      const t = comHumanos(formato, humanos, 777 + humanos);
      jogarTudo(t);
      expect(t.status).toBe("encerrado");
      const fases = totalDeFases(t);
      expect(faseAtual(t)).toBe(fases - 1);
      for (let f = 0; f < fases; f++) {
        const mesas = mesasDaFase(t, f);
        expect(mesas).toHaveLength(capacidade(t) / 4 / 2 ** f);
        for (const m of mesas) {
          expect(m.resultado).not.toBeNull();
          // a classificação é a da cadeia oficial, refeita aqui
          expect(m.resultado!.classificacao).toEqual(classificar(m.assentos, m.resultado!.fatos, m.semente));
        }
        if (f > 0) {
          // quem joga a fase f são exatamente os 2 primeiros de cada mesa da fase f-1
          const vindos = mesasDaFase(t, f - 1).flatMap((m) => m.resultado!.classificacao.ordem.slice(0, 2)).sort((a, b) => a - b);
          expect(mesas.flatMap((m) => m.assentos).sort((a, b) => a - b)).toEqual(vindos);
        }
      }
      expect(t.campeao).not.toBeNull();
      const vivos = t.participantes.filter((p) => !eliminado(t, p.id));
      expect(vivos.map((p) => p.id)).toEqual([t.campeao]);
      expect(situacaoDe(t, t.campeao!)).toBe("campeao");
    });
  }

  it("as mesas da fase progridem independentes; a fase seguinte só nasce com TODAS confirmadas", () => {
    const t = comHumanos("mini16", 2);
    const [m0, m1, m2, m3] = mesasDaFase(t, 0);
    jogarMesa(t, m2.id);
    jogarMesa(t, m0.id);
    jogarMesa(t, m3.id);
    expect(faseAtual(t)).toBe(0);
    expect(mesasDaFase(t, 1)).toHaveLength(0);
    // um "avanço" forçado com mesa pendente não faz nada
    avancar(t, AGORA);
    expect(mesasDaFase(t, 1)).toHaveLength(0);
    jogarMesa(t, m1.id);
    expect(mesasDaFase(t, 1)).toHaveLength(2);
  });

  it("cruzamento oficial: [1º de A, 2º de B, 1º de B, 2º de A]", () => {
    const t = comHumanos("mini16", 2);
    for (const m of mesasDaFase(t, 0)) jogarMesa(t, m.id);
    const [a, b] = mesasDaFase(t, 0).map((m) => m.resultado!.classificacao.ordem);
    expect(mesasDaFase(t, 1)[0].assentos).toEqual([a[0], b[1], b[0], a[1]]);
  });

  it("situação de cada humano: jogando → aguardando → eliminado/classificado", () => {
    const t = comHumanos("mini16", 2, 99);
    const mesaDo0 = mesaAtualDe(t, 0)!;
    expect(situacaoDe(t, 0)).toBe("jogando");
    jogarMesa(t, mesaDo0.id);
    const passou = mesaDo0.resultado!.classificacao.ordem.slice(0, 2).includes(0);
    expect(situacaoDe(t, 0)).toBe(passou ? "aguardando" : "eliminado");
    expect(humanosAtivos(t).includes("u0")).toBe(passou);
  });
});

describe("integridade do resultado", () => {
  it("idempotente: a mesma mesa reportada de novo não conta duas vezes", () => {
    const t = comHumanos("mini16", 2);
    const m = mesasDaFase(t, 0)[0];
    const fatos = jogarMesa(t, m.id);
    const antes = serializar(t);
    const r = registrarResultado(t, { mesaId: m.id, chave: m.resultado!.chave, partidaId: `p-${m.id}`, fatos, agora: AGORA + 9 });
    expect(r.efeito).toBe("duplicado");
    expect(serializar(t)).toBe(antes);
  });

  it("resultado CONTRADITÓRIO é recusado e o primeiro continua valendo", () => {
    const t = comHumanos("mini16", 2);
    const m = mesasDaFase(t, 0)[0];
    jogarMesa(t, m.id);
    const outra = jogarMesaDeBots(["a", "b", "c", "d"], 1);
    const r = registrarResultado(t, { mesaId: m.id, chave: m.resultado!.chave, partidaId: "outra", fatos: outra, agora: AGORA });
    expect(r.efeito).toBe("contraditorio");
    expect(m.resultado!.partidaId).toBe(`p-${m.id}`);
  });

  it("fatos que não fecham com as regras oficiais são recusados", () => {
    const t = comHumanos("mini16", 2);
    const m = mesasDaFase(t, 0)[0];
    abrirMesa(t, m.id, "k");
    const fatos = jogarMesaDeBots(["a", "b", "c", "d"], 3);
    const adulterado = { ...fatos, pontos: [fatos.pontos[0] + 25, fatos.pontos[1] - 25, fatos.pontos[2], fatos.pontos[3] + 1] };
    expect(registrarResultado(t, { mesaId: m.id, chave: "k", partidaId: "p", fatos: adulterado, agora: AGORA }).efeito).toBe("invalido");
    expect(registrarResultado(t, { mesaId: m.id, chave: "k", partidaId: "p", fatos: "lixo", agora: AGORA }).efeito).toBe("invalido");
    expect(m.resultado).toBeNull();
  });

  it("só a tentativa ATUAL reporta: chave errada, mesa não aberta ou de outra fase são recusadas", () => {
    const t = comHumanos("mini16", 2);
    const m = mesasDaFase(t, 0)[0];
    const fatos = jogarMesaDeBots(m.assentos.map((id) => t.participantes[id].nome), m.semente);
    // sem abrir
    expect(registrarResultado(t, { mesaId: m.id, chave: "x", partidaId: "p", fatos, agora: AGORA }).efeito).toBe("chave-invalida");
    abrirMesa(t, m.id, "tentativa-1");
    expect(perderMesa(t, m.id, "tentativa-1")).toBe("reaberta");
    abrirMesa(t, m.id, "tentativa-2");
    // a sala da tentativa 1, que foi dada como perdida, tenta reportar depois
    expect(registrarResultado(t, { mesaId: m.id, chave: "tentativa-1", partidaId: "p", fatos, agora: AGORA }).efeito).toBe("chave-invalida");
    expect(registrarResultado(t, { mesaId: "f9m9", chave: "tentativa-2", partidaId: "p", fatos, agora: AGORA }).efeito).toBe("mesa-desconhecida");
    expect(registrarResultado(t, { mesaId: m.id, chave: "tentativa-2", partidaId: "p", fatos, agora: AGORA }).efeito).toBe("registrado");
  });

  it("corrida: duas mesas registradas na mesma volta do laço montam a fase seguinte UMA vez", () => {
    const t = comHumanos("mini16", 2);
    const mesas = mesasDaFase(t, 0);
    for (const m of mesas.slice(0, 2)) jogarMesa(t, m.id);
    const fatos = mesas.slice(2).map((m) => {
      abrirMesa(t, m.id, `k-${m.id}`);
      return jogarMesaDeBots(m.assentos.map((id) => t.participantes[id].nome), m.semente);
    });
    const r1 = registrarResultado(t, { mesaId: mesas[2].id, chave: `k-${mesas[2].id}`, partidaId: "a", fatos: fatos[0], agora: AGORA });
    const r2 = registrarResultado(t, { mesaId: mesas[3].id, chave: `k-${mesas[3].id}`, partidaId: "b", fatos: fatos[1], agora: AGORA });
    const r3 = registrarResultado(t, { mesaId: mesas[3].id, chave: `k-${mesas[3].id}`, partidaId: "b", fatos: fatos[1], agora: AGORA });
    expect([r1.efeito, r2.efeito, r3.efeito]).toEqual(["registrado", "registrado", "duplicado"]);
    expect(mesasDaFase(t, 1)).toHaveLength(2);
    avancar(t, AGORA);
    expect(mesasDaFase(t, 1)).toHaveLength(2);
  });

  it("mesa perdida demais interrompe o torneio, sem inventar resultado", () => {
    const t = comHumanos("mini16", 2);
    const m = mesasDaFase(t, 0)[0];
    for (let i = 1; i <= LIMITES_DO_TORNEIO.tentativasPorMesa; i++) {
      expect(abrirMesa(t, m.id, `k${i}`)).toBe(true);
      expect(perderMesa(t, m.id, `k${i}`)).toBe(i < LIMITES_DO_TORNEIO.tentativasPorMesa ? "reaberta" : "interrompido");
    }
    expect(t.status).toBe("interrompido");
    expect(m.resultado).toBeNull();
    expect(t.campeao).toBeNull();
  });

  it("mesas só de bots e mesas com humano são distinguidas", () => {
    const t = comHumanos("copa32", 2);
    const comGente = mesasDaFase(t, 0).filter((m) => temHumano(t, m));
    expect(comGente.length === 1 || comGente.length === 2).toBe(true);
  });
});

describe("expiração", () => {
  it("lobby esquecido expira; torneio em andamento tem teto", () => {
    const t = novo("mini16");
    inscrever(t, { playerId: "a" });
    expect(expirarSeVencido(t, AGORA + LIMITES_DO_TORNEIO.lobbyExpiraMs - 1)).toBe(false);
    expect(expirarSeVencido(t, AGORA + LIMITES_DO_TORNEIO.lobbyExpiraMs + 1)).toBe(true);
    expect(t.status).toBe("interrompido");

    const u = comHumanos("mini16", 2);
    expect(expirarSeVencido(u, AGORA + 1 + LIMITES_DO_TORNEIO.andamentoExpiraMs + 1)).toBe(true);
    expect(u.status).toBe("interrompido");
    expect(humanosAtivos(u)).toEqual([]);
  });
});

describe("persistência", () => {
  it("ida e volta no meio do torneio, e o torneio recuperado termina igual ao original", () => {
    const original = comHumanos("copa32", 5, 4242);
    const copia = desserializar(serializar(original))!;
    expect(copia).not.toBeNull();
    for (const m of mesasDaFase(original, 0).slice(0, 5)) jogarMesa(original, m.id);
    const meio = desserializar(serializar(original))!;
    expect(meio).toEqual(JSON.parse(serializar(original)));
    jogarTudo(original);
    jogarTudo(meio);
    expect(meio.campeao).toBe(original.campeao);
    expect(meio.mesas.map((m) => m.resultado?.classificacao.ordem)).toEqual(original.mesas.map((m) => m.resultado?.classificacao.ordem));
  });

  it("arquivo adulterado ou truncado não vira torneio", () => {
    const t = comHumanos("mini16", 2);
    jogarMesa(t, mesasDaFase(t, 0)[0].id);
    const json = serializar(t);
    expect(desserializar(json.slice(0, json.length - 10))).toBeNull();
    const o = JSON.parse(json);
    o.mesas[0].resultado.classificacao.ordem.reverse(); // classificação forjada
    expect(desserializar(JSON.stringify(o))).toBeNull();
    const p = JSON.parse(json);
    p.mesas[0].resultado.fatos.pontos[0] += 25; // fatos forjados
    expect(desserializar(JSON.stringify(p))).toBeNull();
    const q = JSON.parse(json);
    q.participantes[0].playerId = null; // humano sem dono
    expect(desserializar(JSON.stringify(q))).toBeNull();
  });
});
