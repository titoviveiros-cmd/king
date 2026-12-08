// REGRA 3 NO SERVIÇO DE PROGRESSO — flag, outbox (`<outbox>/v3`), entrega, retentativa, disjuntor, reprocessamento,
// lápides e a ausência de crédito duplo. O banco aqui é FALSO, mas IDEMPOTENTE pela chave como o real
// (`king_private.creditar_v3`, provado em Postgres real por scripts/testar-xp-regra3-sql.mjs).
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { OutboxDeProgresso } from "./outbox.js";
import { ServicoDeProgresso, type OpcoesDoServico } from "./servico.js";
import type { RepositorioDeProgresso } from "./repositorio.js";
import type { AssentoAoFim, PartidaEncerrada } from "./resultado.js";
import { lancamentoDaPartidaV3, type LancamentoV3 } from "./regra3.js";
import { nomeDoLancamento, OutboxV3 } from "./outboxV3.js";
import type { LancamentoConfirmado, ResultadoDaPartida } from "./tipos.js";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const TORNEIO = "99999999-8888-4777-8666-555555555555";
let seq = 0;
const novaPartida = () => `11111111-2222-4333-8444-${String(++seq).padStart(12, "0")}`;

const assento = (seat: number, playerId: string, extra: Partial<AssentoAoFim> = {}): AssentoAoFim => ({
  seat, playerId, bot: false, permanente: true, conectado: true, jogadasTotais: 130, jogadasProprias: 130, ...extra,
});
const bot = (seat: number): AssentoAoFim => assento(seat, `bot-${seat}`, { bot: true, permanente: false, jogadasProprias: 0 });
const partida = (id = novaPartida(), maos = 10): PartidaEncerrada => ({
  partidaId: id, iniciadaEm: new Date("2026-12-07T12:00:00Z"), terminadaEm: new Date("2026-12-07T12:40:00Z"),
  assentos: [assento(0, A), assento(1, B), bot(2), bot(3)],
  posicoes: { 0: 1, 1: 2, 2: 3, 3: 4 }, pontos: { 0: 400, 1: 100, 2: -200, 3: -300 }, capturouRei: 1, maosConcluidas: maos,
});
const mesa = (fase = 0, indice = 0, extra: Partial<LancamentoV3> = {}): LancamentoV3 => ({
  versao: 3, partidaId: `${TORNEIO}:${fase}:${indice}`, motivo: "mesa_torneio_v3", modalidade: "torneio_online_16",
  fase: (["inicial", "semifinal", "final"] as const)[fase], iniciadaEm: null, terminadaEm: "2026-12-07T13:00:00.000Z", bots: 3,
  humanos: [{ playerId: A, posicao: 1, pontos: 300, participou: true, base: 105, bonusClassificacao: 53, bonusDesempenho: 15, bonusFase: 0, total: 173 }],
  ...extra,
});

/** Banco falso: idempotente pela CHAVE do lançamento (como o real); conta saldo por conta. */
function bancoFalso(falhas: unknown[] = []) {
  const v3: LancamentoV3[] = [];
  const v2: ResultadoDaPartida[] = [];
  const gravados = new Map<string, LancamentoConfirmado[]>();
  const saldo = new Map<string, number>();
  const repo: RepositorioDeProgresso = {
    async sondar() {},
    async creditar(r) { v2.push(r); return []; },
    async expurgarLapides() { return { removidas: 0, retidas: 0 }; },
    async encerrar() {},
    async creditarV3(l) {
      v3.push(l);
      const f = falhas.shift();
      if (f) throw f;
      const ja = gravados.get(l.partidaId);
      if (ja) return ja.map((x) => ({ ...x, novo: false }));
      const linhas = l.humanos.map((h) => ({ playerId: h.playerId, posicao: h.posicao, xpDelta: h.total, novo: true }));
      for (const x of linhas) saldo.set(x.playerId, (saldo.get(x.playerId) ?? 0) + x.xpDelta);
      gravados.set(l.partidaId, linhas);
      return linhas;
    },
  };
  return { repo, v3, v2, saldo, gravados };
}

let dir = "";
let logs: string[] = [];
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "king-v3-")); logs = []; });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); delete process.env.KING_XP_REGRA; });
const opcoes = (extra: Partial<OpcoesDoServico> = {}): OpcoesDoServico =>
  ({ esperas: [0, 0], esperar: async () => {}, log: (m) => { logs.push(m); }, salasVivas: () => [], ...extra });
const pastaV3 = () => join(dir, "v3");
const pendentesV3 = () => (existsSync(pastaV3()) ? readdirSync(pastaV3()).filter((n) => n.endsWith(".json")) : []);

async function servico(banco: ReturnType<typeof bancoFalso>, extra: Partial<OpcoesDoServico> = {}) {
  const s = new ServicoDeProgresso(new OutboxDeProgresso(dir), banco.repo, opcoes(extra));
  await s.iniciar();
  return s;
}

describe("flag desligada = comportamento antigo", () => {
  it("sem KING_XP_REGRA, a partida vai pela regra 2 (creditar), nada pela v3 e nada em <outbox>/v3", async () => {
    const banco = bancoFalso();
    const s = await servico(banco);
    s.partidaEncerrada(partida());
    await s.ocioso();
    expect(banco.v2).toHaveLength(1);
    expect(banco.v2[0].regra).toBe(2);
    expect(banco.v3).toHaveLength(0);
    expect(existsSync(pastaV3())).toBe(false);
  });
});

describe("tradicional pela regra 3", () => {
  it("KING_XP_REGRA=3: outbox v3 ANTES do banco, entrega o lançamento do servidor e remove depois do COMMIT", async () => {
    process.env.KING_XP_REGRA = "3";
    const banco = bancoFalso();
    let noDiscoAntes = false;
    const original = banco.repo.creditarV3!.bind(banco.repo);
    banco.repo.creditarV3 = async (l) => { noDiscoAntes = pendentesV3().includes(nomeDoLancamento(l.partidaId)); return original(l); };
    const s = await servico(banco);
    const p = partida();
    s.partidaEncerrada(p);
    await s.ocioso();
    expect(noDiscoAntes).toBe(true);
    expect(banco.v2).toHaveLength(0);
    expect(banco.v3).toEqual([lancamentoDaPartidaV3(p)]);
    expect(pendentesV3()).toEqual([]);
  });

  it("9 mãos: nada no outbox, nada no banco", async () => {
    process.env.KING_XP_REGRA = "3";
    const banco = bancoFalso();
    const s = await servico(banco);
    s.partidaEncerrada(partida(novaPartida(), 9));
    await s.ocioso();
    expect(banco.v3).toHaveLength(0);
    expect(banco.v2).toHaveLength(0);
    expect(pendentesV3()).toEqual([]);
  });

  it("falha TRANSITÓRIA: tenta de novo e credita UMA vez; esgotada, fica pendente e o boot seguinte entrega", async () => {
    process.env.KING_XP_REGRA = "3";
    const transit = Object.assign(new Error("reset"), { code: "ECONNRESET" });
    const banco = bancoFalso([transit, transit]);
    const s = await servico(banco);
    s.partidaEncerrada(partida());
    await s.ocioso();
    expect(banco.v3).toHaveLength(3);
    expect(banco.saldo.get(A)).toBe(banco.v3[0].humanos[0].total);
    const banco2 = bancoFalso([transit, transit, transit]);
    const s2 = await servico(banco2);
    s2.partidaEncerrada(partida());
    await s2.ocioso();
    expect(pendentesV3()).toHaveLength(1);
    const banco3 = bancoFalso();
    const s3 = await servico(banco3); // "reboot": o iniciar() reprocessa o outbox
    await s3.ocioso();
    expect(banco3.v3).toHaveLength(1);
    expect(pendentesV3()).toEqual([]);
  });

  it("disjuntor e credencial: abre, não martela, e o lançamento fica no disco", async () => {
    process.env.KING_XP_REGRA = "3";
    const banco = bancoFalso([{ code: "28P01" }]);
    const s = await servico(banco);
    s.partidaEncerrada(partida());
    await s.ocioso();
    expect(s.estado).toBe("open_auth");
    expect(banco.v3).toHaveLength(1);
    s.partidaEncerrada(partida());
    await s.ocioso();
    expect(banco.v3).toHaveLength(1); // fora de closed o banco não é tocado
    expect(pendentesV3()).toHaveLength(2);
  });

  it("banco SEM a regra 3 (42883): fica pendente sem retentativa, e NUNCA cai para a regra 2", async () => {
    process.env.KING_XP_REGRA = "3";
    const banco = bancoFalso([{ code: "42883" }]);
    const s = await servico(banco);
    s.partidaEncerrada(partida());
    await s.ocioso();
    expect(banco.v3).toHaveLength(1);
    expect(banco.v2).toHaveLength(0);
    expect(pendentesV3()).toHaveLength(1);
    expect(logs.some((m) => m.includes("banco sem a regra de XP 3"))).toBe(true);
  });

  it("economia do banco (KXE01/KXE02): pendente SEM retentativa, nunca regra 2; 22023 (recusa): NÃO repete e fica no disco", async () => {
    process.env.KING_XP_REGRA = "3";
    for (const code of ["KXE01", "KXE02", "22023"]) {
      rmSync(dir, { recursive: true, force: true });
      dir = mkdtempSync(join(tmpdir(), "king-v3-")); // outbox limpo: só a partida deste código
      const banco = bancoFalso([{ code }]);
      const s = await servico(banco);
      s.partidaEncerrada(partida());
      await s.ocioso();
      expect(banco.v3, code).toHaveLength(1); // uma chamada só: sem martelar (as esperas permitiriam 3)
      expect(banco.v2, code).toHaveLength(0);
      expect(s.estado, code).toBe("closed"); // não é disjuntor nem credencial
      expect(pendentesV3(), code).toHaveLength(1); // fica no disco
    }
    expect(logs.filter((m) => m.includes("economia de XP do banco"))).toHaveLength(2);
    expect(logs.some((m) => m.includes("recusado pelo banco (22023)"))).toBe(true);
  });

  it("SEM CRÉDITO DUPLO: o mesmo lançamento repetido pelo outbox (remoção que falhou, reboot) é reconhecido pela chave", async () => {
    process.env.KING_XP_REGRA = "3";
    const banco = bancoFalso();
    const s = await servico(banco);
    const p = partida();
    s.partidaEncerrada(p);
    await s.ocioso();
    // a pendência "volta" ao disco (como se a remoção tivesse falhado depois do COMMIT) e o boot reenvia
    new OutboxV3(pastaV3()).gravar(lancamentoDaPartidaV3(p)!);
    const balanco = await s.reprocessar();
    expect(balanco).toMatchObject({ entregues: 1, pendentes: 0 });
    expect(banco.v3).toHaveLength(2);
    expect(banco.gravados.size).toBe(1);
    expect(banco.saldo.get(A)).toBe(lancamentoDaPartidaV3(p)!.humanos[0].total);
  });

  it("pendência v3 é entregue pela regra 3 mesmo com a flag DESLIGADA depois (desligar não perde nem troca de regra)", async () => {
    process.env.KING_XP_REGRA = "3";
    new OutboxV3(pastaV3()).gravar(lancamentoDaPartidaV3(partida())!);
    delete process.env.KING_XP_REGRA;
    const banco = bancoFalso();
    await servico(banco);
    expect(banco.v3).toHaveLength(1);
    expect(banco.v2).toHaveLength(0);
  });
});

// ═══════════════════ PARTIDA INDIVIDUAL NA CONTA (sala solo, 08/12/2026) ═══════════════════

const partidaSolo = (id = novaPartida(), maos = 10, extra: Partial<AssentoAoFim> = {}): PartidaEncerrada => ({
  ...partida(id, maos), assentos: [assento(0, A, extra), bot(1), bot(2), bot(3)], solo: true,
});

describe("partida individual (solo) no serviço", () => {
  it("SEM a flag: a solo não credita NADA — nem regra 2, nem v3, nem outbox (a sala nem existe sem a flag)", async () => {
    const banco = bancoFalso();
    const s = await servico(banco);
    s.partidaEncerrada(partidaSolo());
    await s.ocioso();
    expect(banco.v2).toHaveLength(0);
    expect(banco.v3).toHaveLength(0);
    expect(existsSync(pastaV3())).toBe(false);
  });

  it("com a flag: individual_v3 pelo outbox v3; o MESMO fim reenviado (reconexão, recarga, reboot) = um crédito", async () => {
    process.env.KING_XP_REGRA = "3";
    const banco = bancoFalso();
    const s = await servico(banco);
    const p = partidaSolo();
    s.partidaEncerrada(p);
    s.partidaEncerrada(p); // repetição
    await s.ocioso();
    expect(banco.v2).toHaveLength(0);
    expect(banco.v3.every((l) => l.motivo === "individual_v3" && l.modalidade === "tradicional_individual" && l.partidaId === p.partidaId)).toBe(true);
    expect(banco.gravados.size).toBe(1);
    const total = banco.v3[0].humanos[0].total;
    expect(total).toBeGreaterThan(0);
    expect(banco.saldo.get(A)).toBe(total);
    // a pendência volta ao disco e o boot reenvia: a chave é a mesma, o saldo não muda
    new OutboxV3(pastaV3()).gravar(banco.v3[0]);
    await s.reprocessar();
    expect(banco.saldo.get(A)).toBe(total);
    expect(pendentesV3()).toEqual([]);
  });

  it("menos de 10 mãos = nada; abaixo de 60% = lançamento com 0; e a solo NUNCA vira partida_v3", async () => {
    process.env.KING_XP_REGRA = "3";
    const banco = bancoFalso();
    const s = await servico(banco);
    s.partidaEncerrada(partidaSolo(novaPartida(), 9));
    s.partidaEncerrada(partidaSolo(novaPartida(), 10, { jogadasProprias: 77 }));
    await s.ocioso();
    expect(banco.v3).toHaveLength(1);
    expect(banco.v3[0].humanos[0]).toMatchObject({ participou: false, total: 0 });
    expect(banco.v3.some((l) => l.motivo === "partida_v3")).toBe(false);
  });
});

describe("mesas de torneio no serviço", () => {
  it("cada mesa é um lançamento; a mesma mesa duas vezes = um arquivo e um crédito; inválida é descartada", async () => {
    const banco = bancoFalso();
    const s = await servico(banco);
    expect(s.mesaDeTorneioConcluida(mesa(0, 1))).toBe(true);
    expect(s.mesaDeTorneioConcluida(mesa(1, 0))).toBe(true);
    expect(s.mesaDeTorneioConcluida(mesa(1, 0))).toBe(true);
    await s.ocioso();
    expect(banco.gravados.size).toBe(2);
    expect(banco.saldo.get(A)).toBe(173 * 2);
    expect(s.mesaDeTorneioConcluida(mesa(0, 0, { fase: "final" }))).toBe(false); // fase não bate com o índice
    expect(s.mesaDeTorneioConcluida({ ...mesa(), motivo: "partida_v3" } as LancamentoV3)).toBe(false);
    expect(logs.some((m) => m.includes("lançamento de mesa inválido descartado"))).toBe(true);
  });

  it("a fila v3 protege as lápides: quem tem mesa pendente vai na lista protegida; arquivo ilegível adia o expurgo", async () => {
    const protegidas: string[][] = [];
    const banco = bancoFalso([{ code: "ECONNRESET" }, { code: "ECONNRESET" }, { code: "ECONNRESET" }]);
    banco.repo.expurgarLapides = async (_m, p) => { protegidas.push(p); return { removidas: 0, retidas: 0 }; };
    const s = await servico(banco, { esperas: [] });
    s.mesaDeTorneioConcluida(mesa());
    await s.ocioso();
    banco.repo.creditarV3 = async () => { throw Object.assign(new Error("x"), { code: "ECONNRESET" }); };
    const r = await s.expurgarLapides();
    expect(r.desfecho).toBe("expurgado");
    expect(protegidas[0]).toContain(A);
    mkdirSync(pastaV3(), { recursive: true });
    writeFileSync(join(pastaV3(), "lixo.json"), "{");
    expect((await s.expurgarLapides()).desfecho).toBe("adiado");
  });
});
