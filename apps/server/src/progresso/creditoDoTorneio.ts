// O CRÉDITO DE UM TORNEIO ONLINE — o que o servidor manda ao banco quando a política estiver LIGADA.
//
// São FATOS, como na partida: o torneio (id, formato, humanos do elenco fechado, fim oficial) e, por
// conta HUMANA DO ELENCO — todas, inclusive as que vão receber zero —, se abandonou de vez enquanto
// disputava e as mesas que jogou (fase, posição oficial, participação decidida pela sala). O BANCO
// conta os humanos efetivos e calcula o XP (`king_private.creditar_torneio_v1`), pela mesma conta de
// `xpDoTorneio()`. Idempotente por (torneio, conta): o mesmo crédito reenviado devolve o que já foi
// gravado; um reenvio com fatos DIFERENTES não muda nada e fica registrado no banco.
//
// Durabilidade: um outbox PRÓPRIO (`<outbox>/torneios/<torneioId>.json`), separado do outbox da partida
// para não tocar no caminho da v2. Gravação atômica (tmp + fsync + rename), como o da partida.
import { randomBytes } from "node:crypto";
import { closeSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, unlinkSync, writeSync } from "node:fs";
import { join } from "node:path";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface MesaDoCredito { fase: number; posicao: 1 | 2 | 3 | 4; participou: boolean }

export interface ContaDoCredito { playerId: string; abandonou: boolean; mesas: MesaDoCredito[] }

export interface CreditoDoTorneio {
  versao: 1;
  torneioId: string;
  formato: "mini16" | "copa32";
  /** Humanos do elenco fechado no início = `contas.length`. A categoria sai dos EFETIVOS, no banco. */
  humanos: number;
  /** ISO 8601 do fim oficial (campeão declarado). */
  encerradoEm: string;
  contas: ContaDoCredito[];
}

/** Valida o formato inteiro. Qualquer coisa fora do esperado reprova — o banco valida de novo. */
export function creditoValido(c: unknown): c is CreditoDoTorneio {
  if (!c || typeof c !== "object") return false;
  const x = c as Record<string, unknown>;
  const max = x.formato === "copa32" ? 32 : x.formato === "mini16" ? 16 : 0;
  const fases = max === 32 ? 4 : 3;
  if (x.versao !== 1 || typeof x.torneioId !== "string" || !UUID.test(x.torneioId) || max === 0) return false;
  if (!Number.isInteger(x.humanos) || (x.humanos as number) < 1 || (x.humanos as number) > max) return false;
  if (typeof x.encerradoEm !== "string" || Number.isNaN(Date.parse(x.encerradoEm))) return false;
  if (!Array.isArray(x.contas) || x.contas.length !== x.humanos) return false;
  const vistos = new Set<string>();
  for (const conta of x.contas as unknown[]) {
    const k = conta as { playerId?: unknown; abandonou?: unknown; mesas?: unknown } | null;
    if (!k || typeof k.abandonou !== "boolean") return false;
    if (typeof k.playerId !== "string" || !UUID.test(k.playerId) || vistos.has(k.playerId.toLowerCase())) return false;
    vistos.add(k.playerId.toLowerCase());
    if (!Array.isArray(k.mesas) || k.mesas.length < 1 || k.mesas.length > fases) return false;
    let anterior = -1;
    for (const m of k.mesas as unknown[]) {
      const y = m as Record<string, unknown> | null;
      if (!y || !Number.isInteger(y.fase) || (y.fase as number) <= anterior || (y.fase as number) >= fases) return false;
      if (![1, 2, 3, 4].includes(y.posicao as number) || typeof y.participou !== "boolean") return false;
      anterior = y.fase as number;
    }
  }
  return true;
}

export class OutboxDeTorneios {
  constructor(readonly diretorio: string) {}

  gravar(c: CreditoDoTorneio): void {
    if (!creditoValido(c)) throw new Error("crédito de torneio inválido");
    mkdirSync(this.diretorio, { recursive: true, mode: 0o700 });
    const final = join(this.diretorio, `${c.torneioId}.json`);
    const tmp = join(this.diretorio, `.${c.torneioId}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`);
    const fd = openSync(tmp, "wx", 0o600);
    try {
      writeSync(fd, JSON.stringify(c));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, final);
  }

  remover(torneioId: string): void {
    if (!UUID.test(torneioId)) return;
    try { unlinkSync(join(this.diretorio, `${torneioId}.json`)); } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
  }

  /** O que está pendente. Ilegível fica no disco, em `corrompidas`, para análise — nunca é apagado. */
  pendentes(): { validos: CreditoDoTorneio[]; corrompidas: string[] } {
    let nomes: string[];
    try { nomes = readdirSync(this.diretorio); } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return { validos: [], corrompidas: [] };
      throw e;
    }
    const validos: CreditoDoTorneio[] = [];
    const corrompidas: string[] = [];
    for (const nome of nomes.sort()) {
      if (nome.startsWith(".") || !nome.endsWith(".json")) continue;
      try {
        const c = JSON.parse(readFileSync(join(this.diretorio, nome), "utf8")) as unknown;
        if (creditoValido(c) && `${c.torneioId}.json` === nome) validos.push(c);
        else corrompidas.push(nome);
      } catch { corrompidas.push(nome); }
    }
    return { validos, corrompidas };
  }
}
