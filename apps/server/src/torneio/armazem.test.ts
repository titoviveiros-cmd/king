// O ARMAZÉM EM DISCO, num diretório temporário de verdade: gravação atômica com fsync, leitura que
// não segue link, quarentena do ilegível, limpeza do órfão, permissões e a coerência do conteúdo.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { jogarMesaDeBots } from "@king/engine";
import { QUARENTENA_MS, TAMANHO_MAXIMO, armazemEmDisco } from "./armazem.js";
import { ConfiguracaoDeTorneioInvalida, DIRETORIO_DE_PRODUCAO, resolverArmazemDeTorneios, verificarDiretorio } from "./configuracao.js";
import {
  abrirMesa, confirmar, criarTorneio, desserializar, inscrever, mesasParaAbrir, registrarResultado, serializar,
  type TorneioOnline,
} from "./coordenador.js";
import { iniciar } from "../testes/torneioReproduzivel.js";

const POSIX = process.platform !== "win32";
let dir: string;
let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "king-armazem-"));
  if (POSIX) chmodSync(dir, 0o700);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function torneio(formato: "mini16" | "copa32" = "mini16", humanos = 2): TorneioOnline {
  const t = criarTorneio({ id: uuid(), codigo: String(100000 + n), formato, agora: 1_000, semente: 77 + n });
  for (let i = 0; i < humanos; i++) { inscrever(t, { playerId: `h${i}`, nick: `H${i}` }); confirmar(t, `h${i}`, true); }
  iniciar(t, "h0", 2_000);
  return t;
}

function jogarAteOFim(t: TorneioOnline): void {
  while (t.status === "andamento") {
    for (const m of mesasParaAbrir(t)) {
      abrirMesa(t, m.id, `k-${m.id}`);
      const fatos = jogarMesaDeBots(m.assentos.map((id) => t.participantes[id].nome), m.semente);
      registrarResultado(t, { mesaId: m.id, chave: `k-${m.id}`, partidaId: `p-${m.id}`, fatos, agora: 3_000 });
    }
  }
}

describe("gravação", () => {
  it("atômica: grava inteiro, sem .tmp sobrando, e relê igual", () => {
    const a = armazemEmDisco(dir);
    const t = torneio();
    a.salvar(t);
    a.salvar(t); // idempotente: a mesma gravação de novo não muda nada
    expect(readdirSync(dir)).toEqual([`${t.id}.json`]);
    expect(readFileSync(join(dir, `${t.id}.json`), "utf8")).toBe(serializar(t));
    const lido = a.carregarTodos();
    expect(lido.torneios).toHaveLength(1);
    expect(serializar(lido.torneios[0])).toBe(serializar(t));
  });

  it.skipIf(!POSIX)("arquivos 0600, mesmo com umask frouxa", () => {
    const antiga = process.umask(0o000);
    try {
      const a = armazemEmDisco(dir);
      const t = torneio();
      a.salvar(t);
      expect(statSync(join(dir, `${t.id}.json`)).mode & 0o777).toBe(0o600);
    } finally {
      process.umask(antiga);
    }
  });

  it("a última gravação vence (mudanças em sequência)", () => {
    const a = armazemEmDisco(dir);
    const t = torneio();
    a.salvar(t);
    jogarAteOFim(t);
    a.salvar(t);
    expect(a.carregarTodos().torneios[0].status).toBe("encerrado");
  });

  it("id fora do formato não vira caminho (sem travessia de diretório)", () => {
    const a = armazemEmDisco(dir);
    const t = torneio();
    t.id = "../../etc/passwd";
    expect(() => a.salvar(t)).toThrow(/fora do formato/);
    expect(() => a.apagar("../x")).toThrow(/fora do formato/);
  });

  it.skipIf(!POSIX)(".tmp plantado como link simbólico é removido, nunca seguido", () => {
    const a = armazemEmDisco(dir);
    const t = torneio();
    const alvo = join(dir, "..", `alvo-${n}.txt`);
    writeFileSync(alvo, "intocado");
    try {
      symlinkSync(alvo, join(dir, `${t.id}.json.tmp`));
      a.salvar(t);
      expect(readFileSync(alvo, "utf8")).toBe("intocado");
      expect(readdirSync(dir)).toEqual([`${t.id}.json`]);
    } finally {
      rmSync(alvo, { force: true });
    }
  });

  it("tamanho medido: Copa (32) encerrada cabe com folga no teto do arquivo", () => {
    const t = torneio("copa32", 9);
    jogarAteOFim(t);
    const bytes = Buffer.byteLength(serializar(t));
    console.log(`[armazem] Copa encerrada: ${bytes} bytes; mini-torneio iniciado: ${Buffer.byteLength(serializar(torneio()))} bytes`);
    expect(bytes).toBeLessThan(TAMANHO_MAXIMO / 10);
  });
});

describe("leitura e recuperação do diretório", () => {
  it("queda no meio da gravação: .tmp órfão é apagado e o .json anterior vale inteiro", () => {
    const a = armazemEmDisco(dir);
    const t = torneio();
    a.salvar(t);
    writeFileSync(join(dir, `${t.id}.json.tmp`), serializar(t).slice(0, 100)); // gravação interrompida
    const b = a.carregarTodos();
    expect(b.orfaos).toBe(1);
    expect(b.torneios.map((x) => x.id)).toEqual([t.id]);
    expect(readdirSync(dir)).toEqual([`${t.id}.json`]);
  });

  it("truncado, adulterado, nome trocado e grande demais vão para quarentena; o resto carrega", () => {
    const a = armazemEmDisco(dir);
    const bom = torneio();
    a.salvar(bom);
    const truncado = torneio();
    writeFileSync(join(dir, `${truncado.id}.json`), serializar(truncado).slice(0, 200));
    const adulterado = torneio();
    const o = JSON.parse(serializar(adulterado));
    o.mesas[0].semente += 1; // semente forjada: a mesa não é a que o torneio produziria
    writeFileSync(join(dir, `${adulterado.id}.json`), JSON.stringify(o));
    const trocado = torneio();
    writeFileSync(join(dir, `${uuid()}.json`), serializar(trocado)); // conteúdo de outro id
    const enorme = uuid();
    writeFileSync(join(dir, `${enorme}.json`), " ".repeat(TAMANHO_MAXIMO + 1));
    writeFileSync(join(dir, "leia-me.txt"), "x");
    const b = a.carregarTodos();
    expect(b.torneios.map((x) => x.id)).toEqual([bom.id]);
    expect(b.ilegiveis).toBe(4);
    expect(b.ignorados).toBe(1);
    expect(readdirSync(dir).filter((x) => x.endsWith(".ilegivel"))).toHaveLength(4);
    // segunda leitura: a quarentena não é relida nem recontada
    expect(a.carregarTodos().ilegiveis).toBe(0);
  });

  it("quarentena com mais de 7 dias é apagada", () => {
    const agora = Date.now();
    const a = armazemEmDisco(dir, () => agora);
    const velho = join(dir, `${uuid()}.json.ilegivel`);
    writeFileSync(velho, "x");
    const antes = (agora - QUARENTENA_MS - 60_000) / 1000;
    utimesSync(velho, antes, antes);
    const recente = join(dir, `${uuid()}.json.ilegivel`);
    writeFileSync(recente, "x");
    expect(a.carregarTodos().quarentenaApagada).toBe(1);
    expect(existsSync(velho)).toBe(false);
    expect(existsSync(recente)).toBe(true);
  });

  it.skipIf(!POSIX)("link simbólico com nome de torneio é ignorado, nunca seguido", () => {
    const a = armazemEmDisco(dir);
    const fora = mkdtempSync(join(tmpdir(), "king-fora-"));
    try {
      const t = torneio();
      writeFileSync(join(fora, "t.json"), serializar(t));
      symlinkSync(join(fora, "t.json"), join(dir, `${t.id}.json`));
      const b = a.carregarTodos();
      expect(b.torneios).toHaveLength(0);
      expect(b.ignorados).toBe(1);
    } finally {
      rmSync(fora, { recursive: true, force: true });
    }
  });

  it.skipIf(!POSIX)("permissão aberta por fora é fechada de novo na leitura", () => {
    const a = armazemEmDisco(dir);
    const t = torneio();
    a.salvar(t);
    chmodSync(join(dir, `${t.id}.json`), 0o644);
    a.carregarTodos();
    expect(statSync(join(dir, `${t.id}.json`)).mode & 0o777).toBe(0o600);
  });
});

describe("coerência do conteúdo (o que a forma não pega)", () => {
  const ida = (t: TorneioOnline, mexer: (o: any) => void) => { // eslint-disable-line @typescript-eslint/no-explicit-any
    const o = JSON.parse(serializar(t));
    mexer(o);
    return desserializar(JSON.stringify(o));
  };
  it("rejeita: conta repetida, campeão que não é o 1º da final, fase montada fora do cruzamento, código fora do formato", () => {
    const t = torneio("mini16", 3);
    jogarAteOFim(t);
    expect(desserializar(serializar(t))).not.toBeNull();
    expect(ida(t, (o) => { o.participantes[1].playerId = o.participantes[0].playerId; })).toBeNull();
    expect(ida(t, (o) => { o.campeao = (o.campeao + 1) % 16; })).toBeNull();
    expect(ida(t, (o) => { const m = o.mesas.find((x: { fase: number }) => x.fase === 1); m.assentos.reverse(); })).toBeNull();
    expect(ida(t, (o) => { o.codigo = "12a456"; })).toBeNull();
    expect(ida(t, (o) => { o.status = "andamento"; })).toBeNull(); // andamento com campeão
    expect(ida(t, (o) => { o.mesas.pop(); })).toBeNull(); // final sumida com status encerrado
  });
  it("rejeita estado de mesa incoerente (jogando sem chave, encerrada sem resultado)", () => {
    const t = torneio();
    expect(ida(t, (o) => { o.mesas[0].estado = "jogando"; })).toBeNull();
    expect(ida(t, (o) => { o.mesas[0].estado = "encerrada"; })).toBeNull();
  });
});

describe("configuração (sem shell, sem variável esquecida)", () => {
  it("sob PM2 é disco no diretório aprovado; fora dele, memória; variável só com caminho absoluto", () => {
    expect(resolverArmazemDeTorneios({ pm_id: "0" })).toEqual({ modo: "disco", dir: DIRETORIO_DE_PRODUCAO, origem: "pm2" });
    expect(resolverArmazemDeTorneios({})).toMatchObject({ modo: "memoria" });
    expect(resolverArmazemDeTorneios({ KING_TORNEIO_DIR: dir })).toMatchObject({ modo: "disco", dir, origem: "KING_TORNEIO_DIR" });
    expect(() => resolverArmazemDeTorneios({ KING_TORNEIO_DIR: "relativo/torneios" })).toThrow(ConfiguracaoDeTorneioInvalida);
    expect(DIRETORIO_DE_PRODUCAO).toBe("/var/lib/king/torneios");
  });

  it("a sonda grava, renomeia, lê e apaga sem deixar resíduo", () => {
    const d = verificarDiretorio(dir);
    expect(d.sonda).toBe("ok");
    expect(readdirSync(dir)).toEqual([]);
  });

  it("diretório ausente ou que é arquivo é recusado com motivo", () => {
    expect(() => verificarDiretorio(join(dir, "nao-existe"))).toThrow(/não existe/);
    writeFileSync(join(dir, "arquivo"), "x");
    expect(() => verificarDiretorio(join(dir, "arquivo"))).toThrow(/não é um diretório/);
  });

  it.skipIf(!POSIX)("dono diferente e permissão diferente de 0700 são recusados", () => {
    expect(() => verificarDiretorio(dir, process.getuid!() + 1)).toThrow(/não pertence/);
    chmodSync(dir, 0o750);
    expect(() => verificarDiretorio(dir)).toThrow(/0750, esperada 0700/);
  });
});
