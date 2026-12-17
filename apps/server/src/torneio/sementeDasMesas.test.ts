// AS SEMENTES DAS MESAS DO TORNEIO ONLINE — de onde saem, e por que uma não entrega as outras.
//
// A semente de uma mesa só desempata (`classificar`): as cartas vêm do `crypto` a cada mão. Mesmo assim,
// a derivação ANTIGA (`derivar`, do motor) é uma cadeia de misturas de 32 bits INVERSÍVEIS: quem tivesse
// a semente de uma mesa voltaria à do torneio (32 bits) e dali às de todas as outras mesas e fases. A
// NOVA sai de um HMAC-SHA-256 com 256 bits do `crypto`, guardados só no servidor (`sementeDasMesas`).
//
// Compatibilidade: arquivo gravado antes (sem `sementeDasMesas`) continua retomável, pela derivação
// antiga; arquivo novo exige o campo, e trocar ou tirar o campo condena o arquivo (as sementes gravadas
// deixam de bater).
import { randomInt } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { USO, derivar, jogarMesaDeBots } from "@king/engine";
import { armazemEmDisco } from "./armazem.js";
import {
  abrirMesa, confirmar, criarTorneio, desserializar, fecharIntervaloSeAcabou, inscrever, mesasDaFase, mesasParaAbrir, novaSementeDasMesas,
  registrarResultado, sementeDaMesa, serializar, type TorneioOnline,
} from "./coordenador.js";
import { iniciar } from "../testes/torneioReproduzivel.js";

const ANTIGO = readFileSync(new URL("./fixtures/torneio-antigo-edf297c.json", import.meta.url), "utf8");

// ── O ATACANTE: inverte a derivação antiga (finalizador do MurmurHash3, bijetivo em 32 bits) ──
const inverso = (a: number): number => { let x = a; for (let i = 0; i < 5; i++) x = Math.imul(x, 2 - Math.imul(a, x)); return x >>> 0; };
const INV1 = inverso(0x85ebca6b);
const INV2 = inverso(0xc2b2ae35);
function desmisturar(h: number): number {
  h = (h ^ (h >>> 16)) >>> 0;
  h = Math.imul(h, INV2) >>> 0;
  h = (h ^ (h >>> 13) ^ (h >>> 26)) >>> 0;
  h = Math.imul(h, INV1) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}
/** De UMA semente de mesa (e da posição dela, que é pública) à semente do torneio — sem busca nenhuma. */
function sementeDoTorneioPelaMesa(sementeDaMesa: number, fase: number, indice: number): number {
  let h = sementeDaMesa >>> 0;
  for (const r of [indice, fase, USO.mesa]) h = (desmisturar(h) ^ Math.imul(r + 1, 0x9e3779b1)) >>> 0;
  return (desmisturar(h) ^ 0x4b494e47) >>> 0;
}

let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
function iniciado(semente: number, sementeDasMesas?: string, formato: "mini16" | "copa32" = "copa32"): TorneioOnline {
  const t = criarTorneio({ id: uuid(), codigo: "123456", formato, agora: 1_000, semente, sementeDasMesas });
  for (const p of ["a", "b"]) { inscrever(t, { playerId: p, nick: p }); confirmar(t, p, true); }
  expect(iniciar(t, "a", 2_000).ok).toBe(true);
  return t;
}
function jogarFase(t: TorneioOnline): void {
  for (const m of mesasParaAbrir(t)) {
    abrirMesa(t, m.id, `k-${m.id}-${m.tentativas + 1}`, 2_500);
    const fatos = jogarMesaDeBots(m.assentos.map((id) => t.participantes[id].nome), m.semente);
    expect(registrarResultado(t, { mesaId: m.id, chave: m.chave!, partidaId: `p-${m.id}`, fatos, agora: 3_000 }).efeito).toBe("registrado");
  }
}
function jogarAteOFim(t: TorneioOnline): void {
  for (let guarda = 0; t.status === "andamento"; guarda++) {
    if (guarda > 10) throw new Error("o torneio não terminou");
    // O arquivo antigo foi gravado com o intervalo entre fases correndo: passa o relógio até o fim dele.
    if (t.intervalo) expect(fecharIntervaloSeAcabou(t, t.intervalo.ate)).toBe(true);
    jogarFase(t);
  }
}

describe("o ataque à derivação das mesas", () => {
  it("a inversão do atacante está certa (contra o `derivar` do motor)", () => {
    for (let i = 0; i < 1_000; i++) {
      const s = randomInt(2 ** 32);
      const [f, k] = [randomInt(5), randomInt(8)];
      expect(sementeDoTorneioPelaMesa(derivar(s, USO.mesa, f, k), f, k)).toBe(s);
    }
  });

  it("DERIVAÇÃO ANTIGA: a semente de uma mesa revela a do torneio e as de TODAS as outras mesas e fases (1000/1000)", () => {
    let revelados = 0;
    for (let i = 0; i < 1_000; i++) {
      const t = iniciado(randomInt(2 ** 32)); // sem `sementeDasMesas`: o caminho dos arquivos antigos
      const vista = mesasDaFase(t, 0)[randomInt(8)];
      const s = sementeDoTorneioPelaMesa(vista.semente, vista.fase, vista.indice);
      const outras = t.mesas.filter((m) => m !== vista);
      if (s === t.semente && outras.every((m) => m.semente === derivar(s, USO.mesa, m.fase, m.indice))
        && derivar(s, USO.mesa, 3, 0) === sementeDaMesa(t, 3, 0)) revelados++; // a final, antes de existir
    }
    expect(revelados).toBe(1_000);
  });

  it("DERIVAÇÃO NOVA (HMAC-SHA-256, 256 bits): a mesma inversão não revela nada (0/1000)", () => {
    let revelados = 0;
    for (let i = 0; i < 1_000; i++) {
      const t = iniciado(randomInt(2 ** 32), novaSementeDasMesas());
      const vista = mesasDaFase(t, 0)[randomInt(8)];
      const s = sementeDoTorneioPelaMesa(vista.semente, vista.fase, vista.indice);
      const outras = t.mesas.filter((m) => m !== vista);
      if (s === t.semente || outras.some((m) => m.semente === derivar(s, USO.mesa, m.fase, m.indice))
        || derivar(s, USO.mesa, 3, 0) === sementeDaMesa(t, 3, 0)) revelados++;
    }
    expect(revelados).toBe(0);
  });

  it("nem a semente de 32 bits do torneio novo ajuda: com ela, nenhuma mesa sai pela derivação antiga", () => {
    const t = iniciado(randomInt(2 ** 32), novaSementeDasMesas());
    for (const m of t.mesas) expect(m.semente).not.toBe(derivar(t.semente, USO.mesa, m.fase, m.indice));
  });

  it("torneios diferentes, mesmas posições e mesma semente de 32 bits: sementes das mesas independentes", () => {
    const [a, b] = [iniciado(7, novaSementeDasMesas()), iniciado(7, novaSementeDasMesas())];
    expect(a.sementeDasMesas).not.toBe(b.sementeDasMesas);
    for (const m of a.mesas) expect(sementeDaMesa(b, m.fase, m.indice)).not.toBe(m.semente);
  });
});

describe("a semente das mesas nova", () => {
  // Um ALARME contra descuido (busca no texto): a sala de produção é o único lugar que cria torneio.
  it("a TorneioRoom cria todo torneio com `novaSementeDasMesas()`, inclusive com a semente de teste", () => {
    const fonte = readFileSync(new URL("../rooms/TorneioRoom.ts", import.meta.url), "utf8");
    const chamadas = fonte.match(/criarTorneio\(\{[\s\S]*?\}\)/g) ?? [];
    expect(chamadas).toHaveLength(1);
    expect(chamadas[0]).toContain("sementeDasMesas: novaSementeDasMesas()");
    expect(chamadas[0]).not.toMatch(/sementeDasMesas:[^,}]*sementeDeTeste/);
  });

  it("256 bits do crypto, em hex; cada chamada, uma nova", () => {
    const vistas = new Set(Array.from({ length: 100 }, () => novaSementeDasMesas()));
    expect(vistas.size).toBe(100);
    for (const s of vistas) expect(s).toMatch(/^[0-9a-f]{64}$/);
  });

  it("forma inválida é recusada na criação (nunca vira semente fraca em silêncio)", () => {
    for (const ruim of ["", "abc", "A".repeat(64), "0".repeat(63), "g".repeat(64)]) {
      expect(() => criarTorneio({ id: uuid(), codigo: "123456", formato: "mini16", agora: 0, semente: 1, sementeDasMesas: ruim })).toThrow();
    }
  });

  it("determinística dado o segredo: a mesma posição dá sempre a mesma semente (é o que permite retomar)", () => {
    const t = iniciado(1, novaSementeDasMesas());
    for (const m of t.mesas) expect(sementeDaMesa(t, m.fase, m.indice)).toBe(m.semente);
  });

  it("uniforme o bastante: os 32 bits das sementes das mesas não têm viés grosseiro (bits e 16 faixas)", () => {
    const N = 32_000;
    const bits = new Array<number>(32).fill(0);
    const faixas = new Array<number>(16).fill(0);
    const t = { semente: 0, sementeDasMesas: novaSementeDasMesas() };
    for (let i = 0; i < N; i++) {
      const v = sementeDaMesa(t, i >> 5, i & 31);
      for (let b = 0; b < 32; b++) bits[b] += (v >>> b) & 1;
      faixas[v >>> 28]++;
    }
    // Cada bit: binomial(N, 1/2), desvio ≈ 89; ±7 desvios. Faixas: qui-quadrado com 15 g.l., z < 7.
    for (const b of bits) expect(Math.abs(b - N / 2)).toBeLessThan(7 * Math.sqrt(N / 4));
    const esperado = N / 16;
    const qui2 = faixas.reduce((s, v) => s + (v - esperado) ** 2 / esperado, 0);
    expect(Math.abs((qui2 - 15) / Math.sqrt(30))).toBeLessThan(7);
  });
});

describe("retomada de torneio gravado", () => {
  it("ARQUIVO ANTIGO (gravado pelo servidor edf297c, semente de 32 bits): relê, monta as fases seguintes pela derivação antiga e termina", () => {
    const t = desserializar(ANTIGO);
    expect(t).not.toBeNull();
    expect(t!.sementeDasMesas).toBeUndefined();
    expect(t!.status).toBe("andamento");
    jogarAteOFim(t!);
    expect(t!.status).toBe("encerrado");
    for (const m of t!.mesas) expect(m.semente).toBe(derivar(t!.semente, USO.mesa, m.fase, m.indice));
    // E a gravação seguinte continua sendo um arquivo antigo válido (o campo não aparece do nada).
    const relido = desserializar(serializar(t!));
    expect(relido).not.toBeNull();
    expect(serializar(t!)).not.toContain("sementeDasMesas");
  });

  it("ARQUIVO NOVO: grava, relê no disco, continua com as MESMAS sementes e termina", () => {
    const dir = mkdtempSync(join(tmpdir(), "king-semente-"));
    try {
      const a = armazemEmDisco(dir);
      const t = iniciado(randomInt(2 ** 32), novaSementeDasMesas(), "mini16");
      jogarFase(t);
      a.salvar(t);
      const [relido] = a.carregarTodos().torneios;
      expect(relido.sementeDasMesas).toBe(t.sementeDasMesas);
      expect(serializar(relido)).toBe(serializar(t));
      jogarAteOFim(relido);
      jogarAteOFim(t);
      expect(serializar(relido)).toBe(serializar(t)); // mesmas mesas, mesmas sementes, mesmo campeão
      for (const m of relido.mesas) expect(m.semente).toBe(sementeDaMesa(relido, m.fase, m.indice));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("arquivo novo adulterado vai para a quarentena: sem o campo, com outro valor ou com forma inválida", () => {
    const t = iniciado(randomInt(2 ** 32), novaSementeDasMesas(), "mini16");
    jogarFase(t);
    const o = JSON.parse(serializar(t)) as Record<string, unknown>;
    expect(desserializar(JSON.stringify(o))).not.toBeNull();
    const sem = { ...o }; delete sem.sementeDasMesas;
    expect(desserializar(JSON.stringify(sem))).toBeNull(); // cair para a derivação antiga não passa
    expect(desserializar(JSON.stringify({ ...o, sementeDasMesas: novaSementeDasMesas() }))).toBeNull();
    for (const ruim of [null, 1, "", "A".repeat(64), "0".repeat(65)]) {
      expect(desserializar(JSON.stringify({ ...o, sementeDasMesas: ruim }))).toBeNull();
    }
    const dir = mkdtempSync(join(tmpdir(), "king-semente-"));
    try {
      writeFileSync(join(dir, `${t.id}.json`), JSON.stringify(sem));
      expect(armazemEmDisco(dir).carregarTodos()).toMatchObject({ torneios: [], ilegiveis: 1 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
