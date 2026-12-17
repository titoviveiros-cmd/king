// ONDE O TORNEIO SOBREVIVE A UM REINÍCIO DO PROCESSO (ou da VPS).
//
// Cada mudança do torneio — inscrição, avatar, confirmação, início, abertura de mesa, resultado,
// avanço de fase, campeão, expiração — é gravada num arquivo JSON por torneio. No boot, os torneios
// ainda válidos são REABERTOS pelo mesmo código (ver `recuperarTorneios` em `rooms/TorneioRoom.ts`):
// inscrições e resultados confirmados voltam intactos; mesas que estavam em jogo recomeçam do início
// com cartas novas (nenhuma carta vai para o arquivo) — nenhum resultado parcial é aproveitado.
//
// POR QUE DISCO LOCAL, E NÃO O BANCO. O estado de um torneio é operacional e efêmero — dura horas, é
// do processo que o executa e não gera XP nem prêmio. O disco da própria VPS é de graça e local; o
// banco exigiria migração, RLS e uma credencial de escrita a mais no meio da partida.
//
// ══ A GRAVAÇÃO (o que uma queda de energia NÃO consegue quebrar) ══
//
//   1. grava `<id>.json.tmp` (0600, sem seguir link simbólico) e faz fsync do ARQUIVO;
//   2. renomeia sobre `<id>.json` — troca atômica no mesmo sistema de arquivos;
//   3. fsync do DIRETÓRIO — é o que torna o rename durável.
//
// Em qualquer instante, `<id>.json` é a versão anterior INTEIRA ou a nova INTEIRA. Um `.tmp` que
// sobrar (queda entre 1 e 2) é lixo e é apagado no boot. Síncrono de propósito: a mudança e a
// gravação acontecem na mesma volta do laço, e não há janela em que um resultado foi anunciado e
// ainda não está no disco. O arquivo é pequeno (medido em armazem.test.ts: 8,6 kB numa Copa encerrada).
//
// ══ A LEITURA (o que um arquivo estranho NÃO consegue fazer) ══
//
// Só arquivos regulares com nome `<uuid>.json`, até 1 MiB, lidos sem seguir link simbólico. O conteúdo
// passa pela validação completa (`desserializar`: forma, consistência da chave, sementes, resultados
// reclassificados). Ilegível vai para QUARENTENA (`.ilegivel`), nunca é carregado e é apagado depois
// de 7 dias. Nada do conteúdo vai para log.
import {
  closeSync, constants, fchmodSync, fstatSync, fsyncSync, lstatSync, openSync, readFileSync, readdirSync, renameSync,
  rmSync, writeSync,
} from "node:fs";
import { join } from "node:path";
import { desserializar, serializar, type TorneioOnline } from "./coordenador.js";
import { sincronizarDiretorio } from "./configuracao.js";

export interface BalancoDaLeitura {
  torneios: TorneioOnline[];
  /** Arquivos `.json` que não passaram na validação (movidos para quarentena). */
  ilegiveis: number;
  /** `.tmp` de gravações interrompidas, apagados. */
  orfaos: number;
  /** Entradas que não são arquivo regular (link simbólico, diretório…): ignoradas, nunca seguidas. */
  ignorados: number;
  /** Arquivos em quarentena há mais de 7 dias, apagados. */
  quarentenaApagada: number;
}

export interface ArmazemDeTorneios {
  readonly duravel: boolean;
  salvar(t: TorneioOnline): void;
  apagar(id: string): void;
  carregarTodos(): BalancoDaLeitura;
}

const vazio = (): BalancoDaLeitura => ({ torneios: [], ilegiveis: 0, orfaos: 0, ignorados: 0, quarentenaApagada: 0 });

/** Em memória: o padrão fora do PM2. Nada sobrevive ao processo — e o boot diz isso. */
export function armazemEmMemoria(): ArmazemDeTorneios {
  const dados = new Map<string, string>();
  return {
    duravel: false,
    salvar: (t) => { dados.set(t.id, serializar(t)); },
    apagar: (id) => { dados.delete(id); },
    carregarTodos: () => {
      const b = vazio();
      for (const v of dados.values()) {
        const t = desserializar(v);
        if (t) b.torneios.push(t); else b.ilegiveis++;
      }
      return b;
    },
  };
}

/** Só o formato de id que o servidor gera (UUID v4 em minúsculas). Nada de caminho vindo de fora. */
export const ID_SEGURO = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const TAMANHO_MAXIMO = 1024 * 1024;
export const QUARENTENA_MS = 7 * 24 * 60 * 60_000;
const SEM_SEGUIR_LINK = constants.O_NOFOLLOW ?? 0;
const POSIX = process.platform !== "win32";

export function armazemEmDisco(dir: string, agora: () => number = Date.now): ArmazemDeTorneios {
  const caminho = (id: string) => {
    if (!ID_SEGURO.test(id)) throw new Error("id de torneio fora do formato");
    return join(dir, `${id}.json`);
  };

  /** Lê um arquivo regular sem seguir link simbólico, com teto de tamanho. `null` se não der. */
  const lerSeguro = (arquivo: string): string | null => {
    let fd: number;
    try { fd = openSync(arquivo, constants.O_RDONLY | SEM_SEGUIR_LINK); } catch { return null; }
    try {
      const st = fstatSync(fd);
      if (!st.isFile() || st.size > TAMANHO_MAXIMO) return null;
      return readFileSync(fd, "utf8");
    } catch {
      return null;
    } finally {
      closeSync(fd);
    }
  };

  return {
    duravel: true,
    salvar: (t) => {
      const final = caminho(t.id);
      const tmp = `${final}.tmp`;
      const texto = serializar(t);
      if (Buffer.byteLength(texto) > TAMANHO_MAXIMO) throw new Error("torneio maior que o teto do arquivo");
      // Um `.tmp` deixado por uma queda anterior (ou plantado como link) é removido, nunca seguido.
      rmSync(tmp, { force: true });
      const fd = openSync(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | SEM_SEGUIR_LINK, 0o600);
      try {
        if (POSIX) fchmodSync(fd, 0o600); // a umask nunca abre mais do que isso, mas não se aposta nela
        const b = Buffer.from(texto, "utf8");
        let escrito = 0;
        while (escrito < b.length) escrito += writeSync(fd, b, escrito, b.length - escrito);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      renameSync(tmp, final);
      sincronizarDiretorio(dir);
    },
    apagar: (id) => {
      rmSync(caminho(id), { force: true });
      rmSync(`${caminho(id)}.tmp`, { force: true });
      sincronizarDiretorio(dir);
    },
    carregarTodos: () => {
      const b = vazio();
      for (const nome of readdirSync(dir)) {
        if (nome.startsWith(".sonda-")) continue; // sonda de outro processo (portão de deploy)
        const arquivo = join(dir, nome);
        let st;
        try { st = lstatSync(arquivo); } catch { continue; }
        if (!st.isFile()) { b.ignorados++; continue; }
        if (nome.endsWith(".json.tmp")) {
          rmSync(arquivo, { force: true });
          b.orfaos++;
          continue;
        }
        if (nome.endsWith(".ilegivel")) {
          if (agora() - st.mtimeMs > QUARENTENA_MS) { rmSync(arquivo, { force: true }); b.quarentenaApagada++; }
          continue;
        }
        if (!nome.endsWith(".json")) { b.ignorados++; continue; }
        const texto = lerSeguro(arquivo);
        const t = texto === null ? null : desserializar(texto);
        if (t && `${t.id}.json` === nome) {
          // Permissão aberta por alguém de fora: fecha de novo (o conteúdo já foi validado inteiro).
          if (POSIX && (st.mode & 0o077) !== 0) { try { const fd = openSync(arquivo, constants.O_RDONLY | SEM_SEGUIR_LINK); try { fchmodSync(fd, 0o600); } finally { closeSync(fd); } } catch { /* segue */ } }
          b.torneios.push(t);
        } else {
          try { renameSync(arquivo, `${arquivo}.ilegivel`); } catch { /* fica onde está; não é carregado */ }
          b.ilegiveis++;
        }
      }
      sincronizarDiretorio(dir);
      return b;
    },
  };
}

let atual: ArmazemDeTorneios | undefined;

/**
 * O armazém em uso. O BOOT (`index.ts`) decide uma vez, por `config/torneio`: disco em produção
 * (conferido), memória fora do PM2. Sem decisão — testes que não configuram nada — é memória.
 */
export function armazemEmUso(): ArmazemDeTorneios {
  if (!atual) atual = armazemEmMemoria();
  return atual;
}

/** O boot (e os testes) instalam o armazém. */
export function configurarArmazem(a: ArmazemDeTorneios | undefined): void { atual = a; }
