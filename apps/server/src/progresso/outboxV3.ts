// O OUTBOX DA REGRA 3 — o mesmo mecanismo do outbox da partida, numa pasta própria (`<outbox>/v3`).
//
// Grava ANTES de qualquer tentativa (temporário exclusivo → fsync → rename), remove só DEPOIS do COMMIT,
// e não apaga o que não entende: arquivo que não valida fica em `corrompidas`, para análise. Pasta
// própria para a pendência antiga (regra 1/2, na raiz) continuar sendo lida pelo validador de sempre, sem
// mudança nenhuma. O nome do arquivo é a chave do lançamento (o `:` da mesa vira `_`, que o Windows aceita).
import { randomBytes } from "node:crypto";
import { closeSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, unlinkSync, writeSync } from "node:fs";
import { join } from "node:path";
import { validarLancamentoV3, type LancamentoV3 } from "./regra3.js";

/** O nome do arquivo de um lançamento. Só caracteres de UUID, dígitos e `_`. */
export const nomeDoLancamento = (partidaId: string): string => `${partidaId.replace(/:/g, "_")}.json`;
const NOME_SEGURO = /^[0-9a-f_-]+\.json$/i;

export class OutboxV3 {
  constructor(readonly diretorio: string) {}

  /** Grava a pendência (atômica e durável). Lança se não conseguir. A mesma chave sobrescreve: nunca duplica. */
  gravar(l: LancamentoV3): void {
    validarLancamentoV3(l);
    const nome = nomeDoLancamento(l.partidaId);
    if (!NOME_SEGURO.test(nome)) throw new Error("nome de lançamento inseguro");
    mkdirSync(this.diretorio, { recursive: true, mode: 0o700 });
    const final = join(this.diretorio, nome);
    const temporario = join(this.diretorio, `.${nome}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`);
    const fd = openSync(temporario, "wx", 0o600);
    try {
      writeSync(fd, JSON.stringify(l));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temporario, final);
  }

  /** Remove a pendência de um lançamento confirmado. Ausente = já removida. */
  remover(partidaId: string): void {
    const nome = nomeDoLancamento(partidaId);
    if (!NOME_SEGURO.test(nome)) return;
    try {
      unlinkSync(join(this.diretorio, nome));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
  }

  /** O que está pendente. Ilegível fica no disco, em `corrompidas` (nomes, nunca conteúdo). */
  pendentes(): { validos: LancamentoV3[]; corrompidas: string[] } {
    let nomes: string[];
    try {
      nomes = readdirSync(this.diretorio);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return { validos: [], corrompidas: [] };
      throw e;
    }
    const validos: LancamentoV3[] = [];
    const corrompidas: string[] = [];
    for (const nome of nomes.sort()) {
      if (nome.startsWith(".") || !nome.endsWith(".json")) continue;
      let bruto: string;
      try {
        bruto = readFileSync(join(this.diretorio, nome), "utf8");
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") continue; // confirmada entre listar e ler
        corrompidas.push(nome);
        continue;
      }
      try {
        const l = validarLancamentoV3(JSON.parse(bruto));
        if (nomeDoLancamento(l.partidaId) !== nome) throw new Error("nome não bate com o lançamento");
        validos.push(l);
      } catch {
        corrompidas.push(nome);
      }
    }
    return { validos, corrompidas };
  }
}
