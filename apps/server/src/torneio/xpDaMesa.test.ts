// REGRA 3 NO TORNEIO ONLINE — o lançamento de cada MESA, lido de torneios de verdade jogados pelo coordenador e
// pelo motor (o mesmo caminho de xpDoTorneio.test.ts). A participação por assento entra como a sala a reportaria.
import { describe, expect, it } from "vitest";
import { calcularXp, CONFIG_XP_ATIVA, jogarMesaDeBots, type FatosDaMesa } from "@king/engine";
import {
  abrirMesa, confirmar, criarTorneio, inscrever, interromper, mesaPorId, mesasParaAbrir, registrarResultado, totalDeFases,
  type MesaOnline, type TorneioOnline,
} from "./coordenador.js";
import { iniciar } from "../testes/torneioReproduzivel.js";
import { lancamentoDaMesaV3, modalidadeDoTorneio } from "./xpDaMesa.js";
import { posicoesPelosPontos, validarLancamentoV3, type LancamentoV3 } from "../progresso/regra3.js";

const AGORA = 1_700_000_000_000;
const ID = "00000000-0000-4000-8000-0000000000aa";
const conta = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
type Quem = (playerId: string, fase: number) => boolean;
const todos: Quem = () => true;

function comHumanos(formato: "mini16" | "copa32", humanos: number, semente: number): TorneioOnline {
  const t = criarTorneio({ id: ID, codigo: "654321", formato, agora: AGORA, semente });
  for (let i = 0; i < humanos; i++) {
    inscrever(t, { playerId: conta(i), nick: `Humano ${i}`, avatar: "leao" });
    confirmar(t, conta(i), true);
  }
  const antes = process.env.KING_TORNEIO_UM_HUMANO;
  process.env.KING_TORNEIO_UM_HUMANO = "1";
  try { expect(iniciar(t, conta(0), AGORA + 1).ok).toBe(true); } finally {
    if (antes === undefined) delete process.env.KING_TORNEIO_UM_HUMANO; else process.env.KING_TORNEIO_UM_HUMANO = antes;
  }
  return t;
}

/**
 * Joga UMA fase como a TorneioRoom: registra cada mesa e, SÓ quando o registro é novo, gera o lançamento (é o
 * que `#registrar` faz com a flag ligada). Devolve os lançamentos gerados nesta fase.
 */
function jogarFase(t: TorneioOnline, quem: Quem = todos, maos = 10, repetir = false): LancamentoV3[] {
  const gerados: LancamentoV3[] = [];
  for (const m of mesasParaAbrir(t)) {
    abrirMesa(t, m.id, `chave-${m.id}`, AGORA + 5);
    const mm = mesaPorId(t, m.id)!;
    const fatos = jogarMesaDeBots(mm.assentos.map((id) => t.participantes[id].nome), mm.semente);
    const participacao = mm.assentos.map((id) => { const p = t.participantes[id]; return p.humano && quem(p.playerId!, mm.fase); });
    const reporte = { mesaId: m.id, chave: mm.chave!, partidaId: `p-${m.id}`, fatos, agora: AGORA + 10, participacao };
    const vezes = repetir ? 2 : 1;
    for (let i = 0; i < vezes; i++) {
      // reconexão/recarga da mesa: o mesmo fim reportado de novo é "duplicado" e não gera lançamento
      if (registrarResultado(t, reporte).efeito !== "registrado") continue;
      const l = lancamentoDaMesaV3(t, mesaPorId(t, m.id)!, maos);
      if (l) gerados.push(l);
    }
  }
  return gerados;
}

const humanosDaMesa = (t: TorneioOnline, m: MesaOnline) => m.assentos.filter((id) => t.participantes[id].humano);

describe("o lançamento de cada mesa", () => {
  for (const [formato, fases, modalidade, nomes] of [
    ["mini16", 3, "torneio_online_16", ["inicial", "semifinal", "final"]],
    ["copa32", 4, "torneio_online_32", ["inicial", "quartas", "semifinal", "final"]],
  ] as const) {
    it(`${formato}: uma por mesa com humano, em cada fase, com a fase REAL, a posição e os pontos NA MESA e o XP do motor`, () => {
      const t = comHumanos(formato, 3, 4242);
      expect(totalDeFases(t)).toBe(fases);
      const todosOsLancamentos: LancamentoV3[] = [];
      for (let g = 0; t.status === "andamento" && g < 10; g++) todosOsLancamentos.push(...jogarFase(t));
      expect(t.status).toBe("encerrado");
      const comHumano = t.mesas.filter((m) => humanosDaMesa(t, m).length > 0);
      expect(todosOsLancamentos).toHaveLength(comHumano.length); // mesa só de bots não gera nada
      for (const l of todosOsLancamentos) {
        expect(validarLancamentoV3(JSON.parse(JSON.stringify(l)))).toEqual(l);
        const m = t.mesas.find((x) => `${t.id}:${x.fase}:${x.indice}` === l.partidaId)!;
        expect(m).toBeDefined();
        expect(l).toMatchObject({ motivo: "mesa_torneio_v3", modalidade, fase: nomes[m.fase], bots: 4 - humanosDaMesa(t, m).length });
        const posicoes = posicoesPelosPontos(m.resultado!.fatos.pontos);
        for (const h of l.humanos) {
          const assento = m.assentos.findIndex((id) => t.participantes[id].playerId === h.playerId);
          const c = calcularXp({ modalidade, maosConcluidas: 10, posicao: posicoes[assento], pontos: m.resultado!.fatos.pontos[assento], fase: nomes[m.fase] }, CONFIG_XP_ATIVA);
          expect(h).toEqual({ playerId: h.playerId, posicao: posicoes[assento], pontos: m.resultado!.fatos.pontos[assento], participou: true,
            base: c.base, bonusClassificacao: c.bonusClassificacao, bonusDesempenho: c.bonusDesempenho, bonusFase: c.bonusFase, total: c.total });
          expect(h.total).toBeGreaterThan(0);
        }
      }
      expect(new Set(todosOsLancamentos.map((l) => l.partidaId)).size).toBe(todosOsLancamentos.length); // chaves únicas
    });
  }

  it("ELIMINADO mantém o que ganhou: as mesas dele foram lançadas na hora, e nada depois as desfaz", () => {
    const t = comHumanos("mini16", 2, 99);
    const fase0 = jogarFase(t);
    const deQuem = (id: string) => fase0.filter((l) => l.humanos.some((h) => h.playerId === id && h.total > 0));
    expect(deQuem(conta(0)).length + deQuem(conta(1)).length).toBeGreaterThan(0);
    const antes = JSON.stringify(fase0);
    for (let g = 0; t.status === "andamento" && g < 10; g++) jogarFase(t);
    expect(JSON.stringify(fase0)).toBe(antes); // lançamento é valor: o torneio seguir não o muda
    // e a mesa já registrada continua gerando o MESMO lançamento (mesma chave, mesmos valores)
    const m = t.mesas.find((x) => `${t.id}:${x.fase}:${x.indice}` === fase0[0].partidaId)!;
    expect(lancamentoDaMesaV3(t, m, 10)).toEqual(fase0[0]);
  });

  it("MESA INCOMPLETA = 0: menos de 10 mãos não gera lançamento; mesa sem resultado também não", () => {
    const t = comHumanos("mini16", 2, 7);
    expect(jogarFase(t, todos, 9)).toEqual([]);
    const pendente = comHumanos("mini16", 2, 7);
    const m = mesasParaAbrir(pendente)[0];
    expect(lancamentoDaMesaV3(pendente, m, 10)).toBeNull();
    const fatos: FatosDaMesa = { pontos: [0, 0, 0, 0], negativas: [0, 0, 0, 0], ilesas: [0, 0, 0, 0] };
    expect(lancamentoDaMesaV3(pendente, { ...m, resultado: { chave: "c", partidaId: "p", fatos, classificacao: { ordem: m.assentos, desempates: [] }, registradoEm: AGORA } }, undefined)).toBeNull();
  });

  it("INTERRUPÇÃO posterior não revoga: o lançamento da mesa concluída antes segue igual; as mesas não concluídas não geram nada", () => {
    const t = comHumanos("copa32", 2, 31);
    const fase0 = jogarFase(t);
    expect(fase0.length).toBeGreaterThan(0);
    interromper(t, "teste", AGORA + 100);
    expect(t.status).toBe("interrompido");
    for (const l of fase0) {
      const m = t.mesas.find((x) => `${t.id}:${x.fase}:${x.indice}` === l.partidaId)!;
      expect(lancamentoDaMesaV3(t, m, 10)).toEqual(l);
    }
    expect(jogarFase(t)).toEqual([]); // interrompido: nenhuma mesa abre, nada novo
    for (const m of t.mesas.filter((x) => !x.resultado)) expect(lancamentoDaMesaV3(t, m, 10)).toBeNull();
  });

  it("HUMANO NÃO EFETIVO na mesa (bot jogou por ele, < 60%) recebe 0 nela; o outro humano da mesma mesa recebe", () => {
    // semente com os dois humanos na MESMA mesa inicial
    let t!: TorneioOnline;
    for (let s = 1; s < 5000; s++) {
      t = comHumanos("mini16", 2, s);
      const m0 = t.mesas.filter((m) => m.fase === 0 && humanosDaMesa(t, m).length === 2);
      if (m0.length === 1) break;
    }
    const l = jogarFase(t, (id) => id === conta(0)).find((x) => x.humanos.length === 2)!;
    const de = (id: string) => l.humanos.find((h) => h.playerId === id)!;
    expect(de(conta(0)).total).toBeGreaterThan(0);
    expect(de(conta(1))).toMatchObject({ participou: false, base: 0, total: 0 });
  });

  it("RECONEXÃO/RECARGA: o mesmo fim reportado duas vezes gera UM lançamento por mesa", () => {
    const t = comHumanos("mini16", 2, 5);
    const ls = jogarFase(t, todos, 10, true);
    expect(new Set(ls.map((l) => l.partidaId)).size).toBe(ls.length);
    expect(ls.length).toBe(t.mesas.filter((m) => m.fase === 0 && humanosDaMesa(t, m).length > 0).length);
  });

  it("participação AUSENTE (arquivo antigo) = não participou: composição zerada, nunca XP por padrão", () => {
    const t = comHumanos("mini16", 1, 3);
    const m = mesasParaAbrir(t).find((x) => humanosDaMesa(t, x).length > 0)!;
    abrirMesa(t, m.id, "k", AGORA + 5);
    const fatos = jogarMesaDeBots(m.assentos.map((id) => t.participantes[id].nome), m.semente);
    registrarResultado(t, { mesaId: m.id, chave: "k", partidaId: "p", fatos, agora: AGORA + 10 });
    const l = lancamentoDaMesaV3(t, mesaPorId(t, m.id)!, 10)!;
    expect(l.humanos).toHaveLength(1);
    expect(l.humanos[0]).toMatchObject({ participou: false, total: 0 });
    expect(l.bots).toBe(3);
  });
});

describe("ANTIFRAUDE (08/12/2026): torneio 'online' só com ≥ 2 humanos com conta no início", () => {
  for (const [formato, online, individual] of [
    ["mini16", "torneio_online_16", "torneio_individual_16"],
    ["copa32", "torneio_online_32", "torneio_individual_32"],
  ] as const) {
    it(`${formato}: 1 humano (KING_TORNEIO_UM_HUMANO=1 ou solo) = ${individual} (base 60/55); 2 humanos = ${online}`, () => {
      expect(modalidadeDoTorneio(comHumanos(formato, 1, 11))).toBe(individual);
      expect(modalidadeDoTorneio(comHumanos(formato, 2, 11))).toBe(online);
      const sozinho = comHumanos(formato, 1, 11);
      const ls: LancamentoV3[] = [];
      for (let g = 0; sozinho.status === "andamento" && g < 10; g++) ls.push(...jogarFase(sozinho));
      expect(ls.length).toBeGreaterThan(0);
      for (const l of ls) {
        expect(l.modalidade).toBe(individual);
        expect(l.humanos).toHaveLength(1);
        expect(l.bots).toBe(3);
        expect(validarLancamentoV3(JSON.parse(JSON.stringify(l)))).toEqual(l);
        // a base é a do individual, pela fase real da mesa
        const h = l.humanos[0];
        expect(h.base).toBe(h.participou ? calcularXp({ modalidade: individual, maosConcluidas: 10, posicao: h.posicao, pontos: h.pontos, fase: l.fase }, CONFIG_XP_ATIVA).base : 0);
      }
      expect(ls[0].humanos[0].base).toBe(formato === "copa32" ? 60 : 55);
    });
  }

  it("ABANDONO depois do início não rebaixa: começou com 2 humanos, segue online mesmo que um saia", () => {
    const t = comHumanos("mini16", 2, 21);
    t.abandonos = { [conta(1)]: AGORA + 2 };
    expect(modalidadeDoTorneio(t)).toBe("torneio_online_16");
  });

  it("o MINI-TORNEIO SOLO começa com exatamente a dona confirmada, sem precisar de KING_TORNEIO_UM_HUMANO", () => {
    const t = criarTorneio({ id: ID, codigo: "654321", formato: "mini16", agora: AGORA, semente: 1 });
    t.solo = true;
    inscrever(t, { playerId: conta(0), nick: "Dona", avatar: "leao" });
    expect(iniciar(t, conta(0), AGORA + 1).ok).toBe(false); // sem confirmar
    confirmar(t, conta(0), true);
    expect(process.env.KING_TORNEIO_UM_HUMANO).toBeUndefined();
    expect(iniciar(t, conta(0), AGORA + 1).ok).toBe(true);
    expect(t.participantes.filter((p) => p.humano)).toHaveLength(1);
    expect(modalidadeDoTorneio(t)).toBe("torneio_individual_16");
    // e um torneio comum com 1 humano continua recusado sem a flag
    const comum = criarTorneio({ id: ID, codigo: "654322", formato: "mini16", agora: AGORA, semente: 1 });
    inscrever(comum, { playerId: conta(0) }); confirmar(comum, conta(0), true);
    expect(iniciar(comum, conta(0), AGORA + 1)).toMatchObject({ ok: false, code: "HUMANOS_INSUFICIENTES" });
  });
});
