// O TRILHO DO CRÉDITO DE TORNEIO no serviço de progresso — separado do da partida (v2), com outbox
// próprio (<outbox>/torneios), entrega com as mesmas tentativas e o mesmo disjuntor, e reprocessamento
// no boot. O banco aqui é falso; a função SQL é a da migration proposta (ainda não aplicada).
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { OutboxDeProgresso } from "./outbox.js";
import { ServicoDeProgresso, type OpcoesDoServico } from "./servico.js";
import type { RepositorioDeProgresso } from "./repositorio.js";
import { creditoValido, type CreditoDoTorneio } from "./creditoDoTorneio.js";

const TORNEIO = "11111111-1111-4111-8111-111111111111";
const A = "22222222-2222-4222-8222-222222222222";
const B = "33333333-3333-4333-8333-333333333333";

const credito = (extra: Partial<CreditoDoTorneio> = {}): CreditoDoTorneio => ({
  versao: 1, torneioId: TORNEIO, formato: "mini16", humanos: 2, encerradoEm: "2026-11-23T23:00:00.000Z",
  contas: [
    { playerId: A, abandonou: false, mesas: [{ fase: 0, posicao: 1, participou: true }, { fase: 1, posicao: 2, participou: true }, { fase: 2, posicao: 1, participou: true }] },
    { playerId: B, abandonou: false, mesas: [{ fase: 0, posicao: 3, participou: true }] },
  ],
  ...extra,
});

function bancoFalso(falhas: unknown[] = [], comPorta = true) {
  const chamadas: CreditoDoTorneio[] = [];
  const repo: RepositorioDeProgresso = {
    async sondar() {},
    async creditar() { return []; },
    async expurgarLapides() { return { removidas: 0, retidas: 0 }; },
    async encerrar() {},
    ...(comPorta ? {
      async creditarTorneio(c: CreditoDoTorneio) {
        chamadas.push(c);
        const f = falhas.shift();
        if (f) throw f;
        return c.contas.map((k) => ({ playerId: k.playerId, xpDelta: 100, novo: true }));
      },
    } : {}),
  };
  return { repo, chamadas };
}

let dir = "";
let logs: string[] = [];
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "king-torneio-xp-")); logs = []; });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });
const opcoes: OpcoesDoServico = { esperas: [0, 0], esperar: async () => {}, log: (m) => { logs.push(m); }, salasVivas: () => [] };
const pastaDeTorneios = () => join(dir, "torneios");
const pendente = () => existsSync(join(pastaDeTorneios(), `${TORNEIO}.json`));
const aguardar = () => new Promise((r) => setTimeout(r, 20));

async function servico(banco: ReturnType<typeof bancoFalso>) {
  const s = new ServicoDeProgresso(new OutboxDeProgresso(dir), banco.repo, opcoes);
  await s.iniciar();
  return s;
}

describe("crédito de torneio no serviço", () => {
  it("entrega ao banco e remove a pendência depois do COMMIT", async () => {
    const banco = bancoFalso();
    const s = await servico(banco);
    s.torneioEncerrado(credito());
    await aguardar();
    expect(banco.chamadas).toHaveLength(1);
    expect(pendente()).toBe(false);
  });

  it("REGRA 3 (F1 revogou o EXECUTE de creditar_torneio_v1): nem a entrega nem o boot chamam a porta antiga; a pendência fica no disco", async () => {
    process.env.KING_XP_REGRA = "3";
    try {
      const banco = bancoFalso();
      const s = await servico(banco);
      s.torneioEncerrado(credito());
      await aguardar();
      expect(banco.chamadas).toHaveLength(0);
      expect(pendente()).toBe(true);
      const depois = bancoFalso();
      await new ServicoDeProgresso(new OutboxDeProgresso(dir), depois.repo, opcoes).iniciar();
      expect(depois.chamadas).toHaveLength(0);
      expect(pendente()).toBe(true);
    } finally {
      delete process.env.KING_XP_REGRA;
    }
  });

  it("diz se o crédito ficou GUARDADO: sim em disco; não quando é inválido ou a fila não grava (mas ainda tenta entregar)", async () => {
    const banco = bancoFalso();
    const s = await servico(banco);
    expect(s.torneioEncerrado(credito())).toBe(true);
    expect(s.torneioEncerrado(credito({ humanos: 5 }))).toBe(false);
    await aguardar();
    rmSync(pastaDeTorneios(), { recursive: true, force: true });
    writeFileSync(pastaDeTorneios(), "um arquivo no lugar da pasta: a fila não grava");
    expect(s.torneioEncerrado(credito())).toBe(false);
    await aguardar();
    expect(banco.chamadas).toHaveLength(2);
  });

  it("falha transitória: tenta de novo; esgotada, a pendência fica no disco e o boot seguinte entrega", async () => {
    const erro = Object.assign(new Error("conexão caiu"), { code: "ECONNRESET" });
    const banco = bancoFalso([erro, erro, erro]);
    const s = await servico(banco);
    s.torneioEncerrado(credito());
    await aguardar();
    expect(banco.chamadas).toHaveLength(3); // 1 + 2 esperas
    expect(pendente()).toBe(true);
    // REINÍCIO: o BOOT de um serviço novo lê o outbox e entrega
    const depois = bancoFalso();
    const { balanco } = await new ServicoDeProgresso(new OutboxDeProgresso(dir), depois.repo, opcoes).iniciar();
    expect(depois.chamadas).toHaveLength(1);
    expect(balanco).toMatchObject({ entregues: 1, pendentes: 0 });
    expect(pendente()).toBe(false);
  });

  it("o mesmo torneio duas vezes = UMA pendência (o banco, idempotente, devolve o já gravado)", async () => {
    const banco = bancoFalso([], false); // sem a porta: nada é entregue, fica tudo em disco
    const s = await servico(banco);
    s.torneioEncerrado(credito());
    s.torneioEncerrado(credito());
    await aguardar();
    expect(readdirSync(pastaDeTorneios()).filter((n) => n.endsWith(".json"))).toEqual([`${TORNEIO}.json`]);
  });

  it("sem a porta no banco (migration não aplicada): não quebra, fica pendente", async () => {
    const banco = bancoFalso([], false);
    const s = await servico(banco);
    s.torneioEncerrado(credito());
    await aguardar();
    expect(pendente()).toBe(true);
  });

  it("crédito inválido é descartado (nunca vai ao disco nem ao banco)", async () => {
    const banco = bancoFalso();
    const s = await servico(banco);
    for (const ruim of [
      credito({ torneioId: "nao-e-uuid" }),
      credito({ humanos: 0 }),
      credito({ contas: [{ playerId: A, abandonou: false, mesas: [{ fase: 0, posicao: 5 as 1, participou: true }] }] }),
      credito({ contas: [{ playerId: A, abandonou: false, mesas: [{ fase: 0, posicao: 1, participou: true }] }, { playerId: A, abandonou: false, mesas: [{ fase: 0, posicao: 2, participou: true }] }] }),
      credito({ contas: [{ playerId: A, abandonou: false, mesas: [{ fase: 1, posicao: 1, participou: true }, { fase: 0, posicao: 1, participou: true }] }] }),
      credito({ formato: "mini64" as "mini16" }),
      credito({ humanos: 3 }), // falta um humano do elenco: o banco não saberia contar os efetivos
      credito({ humanos: 1 }),
      credito({ contas: credito().contas.map((k) => ({ ...k, abandonou: undefined as unknown as boolean })) }),
      credito({ contas: credito().contas.map((k) => ({ ...k, abandonou: "false" as unknown as boolean })) }),
      credito({ contas: [credito().contas[0], null as never] }),
    ]) {
      expect(creditoValido(ruim)).toBe(false);
      s.torneioEncerrado(ruim);
    }
    await aguardar();
    expect(banco.chamadas).toHaveLength(0);
    expect(existsSync(pastaDeTorneios())).toBe(false);
  });

  it("fora de `closed` o banco não é tocado: a pendência espera no disco", async () => {
    const banco = bancoFalso();
    const s = new ServicoDeProgresso(new OutboxDeProgresso(dir), banco.repo, opcoes); // sem iniciar(): "probing"
    s.torneioEncerrado(credito());
    await aguardar();
    expect(banco.chamadas).toHaveLength(0);
    expect(pendente()).toBe(true);
  });

  it("arquivo ilegível no outbox de torneios fica no disco para análise e não trava o resto", async () => {
    mkdirSync(pastaDeTorneios(), { recursive: true });
    writeFileSync(join(pastaDeTorneios(), "lixo.json"), "{nao json");
    const banco = bancoFalso();
    const r = await (await servico(banco)).reprocessar();
    expect(r.corrompidas).toContain("lixo.json");
    expect(existsSync(join(pastaDeTorneios(), "lixo.json"))).toBe(true);
  });

  it("EXPURGO das lápides: a fila de torneios protege as contas dela; arquivo ilegível na fila adia tudo", async () => {
    const outbox = new OutboxDeProgresso(dir);
    const pedidos: string[][] = [];
    const banco = bancoFalso([], false); // sem a porta: o crédito fica parado no disco
    banco.repo.expurgarLapides = async (_m: string, protegidas: string[]) => { pedidos.push(protegidas); return { removidas: 0, retidas: 0 }; };
    const s = new ServicoDeProgresso(outbox, banco.repo, opcoes);
    await s.iniciar();
    s.torneioEncerrado(credito());
    await aguardar();
    expect(await s.expurgarLapides()).toMatchObject({ desfecho: "expurgado" });
    expect(pedidos).toEqual([[A, B]]);
    writeFileSync(join(pastaDeTorneios(), "lixo.json"), "{nao json");
    expect(await s.expurgarLapides()).toMatchObject({ desfecho: "adiado" });
    expect(pedidos).toHaveLength(1);
  });

  it("o trilho da partida (v2) não vê a pasta de torneios", async () => {
    const banco = bancoFalso([], false);
    const s = await servico(banco);
    s.torneioEncerrado(credito());
    await aguardar();
    expect(new OutboxDeProgresso(dir).pendentes()).toEqual({ validas: [], corrompidas: [] });
  });
});

describe("a porta do banco", () => {
  it("manda `player_id` (como a função lê) e só os três fatos de cada mesa — nunca o objeto do servidor cru", async () => {
    const { parametrosDoCreditoDoTorneio } = await import("./repositorio.js");
    const p = parametrosDoCreditoDoTorneio(credito());
    expect(p.slice(0, 4)).toEqual([TORNEIO, "mini16", 2, "2026-11-23T23:00:00.000Z"]);
    const contas = JSON.parse(p[4] as string) as Record<string, unknown>[];
    expect(contas.map((k) => Object.keys(k).sort())).toEqual([["abandonou", "mesas", "player_id"], ["abandonou", "mesas", "player_id"]]);
    expect(contas[0].player_id).toBe(A);
    expect(JSON.stringify(contas)).not.toContain("playerId");
  });
});
