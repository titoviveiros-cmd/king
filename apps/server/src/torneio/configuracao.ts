// ONDE O TORNEIO ONLINE GRAVA — decidido no BOOT, conferido no BOOT, e nunca pela shell.
//
// ══ A DECISÃO ══
//
// A persistência dos torneios online em produção é OBRIGATÓRIA, no diretório aprovado
// `/var/lib/king/torneios`. Ela não pode depender de uma variável que alguém lembrou de exportar
// numa sessão de terminal: o deploy reinicia com `pm2 restart --update-env` (que relê a shell), e
// um reboot volta por `pm2 resurrect` (com o ambiente que o PM2 guardou). Qualquer dos dois perderia
// uma variável temporária — e o servidor cairia em memória sem ninguém perceber.
//
// Por isso o caminho de produção está NO CÓDIGO, como o do arquivo de identidade:
//
//   KING_TORNEIO_DIR definida   → disco, nesse diretório (precisa ser caminho absoluto)
//   processo sob o PM2 (pm_id)  → disco, em /var/lib/king/torneios         ← produção
//   nenhum dos dois             → memória (máquina local, CI, smoke e testes)
//
// O PM2 injeta `pm_id` em todo processo que gerencia, venha o restart de onde vier — é o mesmo
// marcador que `config/ambiente.ts` usa para exigir o arquivo de identidade. O smoke e o contrato
// pré-restart do deploy rodam FORA do PM2 e sem estas chaves (`scripts/lib/servidor-isolado.mjs`):
// nunca tocam o diretório de produção.
//
// `/etc/king/server.env` NÃO é usado para isto: ele aceita só chaves de identidade, e o contrato
// dele continua intacto.
//
// ══ A CONFERÊNCIA ══
//
// Em modo disco, o diretório é conferido ANTES de escutar: existe, é diretório de verdade (não link
// simbólico), pertence ao usuário do processo, tem permissão 0700, e aceita criar → gravar → fsync →
// renomear → ler → apagar um arquivo de sonda, sem deixar resíduo. Qualquer falha derruba o boot
// com 78 (EX_CONFIG): produção NUNCA cai em memória em silêncio. As mensagens citam o motivo, nunca
// o conteúdo de arquivo nenhum.
import { randomBytes } from "node:crypto";
import {
  closeSync, constants, fsyncSync, lstatSync, openSync, readFileSync, readdirSync, renameSync, rmSync, writeSync,
  type Stats,
} from "node:fs";
import { isAbsolute, join } from "node:path";

/** O diretório aprovado para produção. Dono = usuário do PM2; 0700; arquivos 0600. */
export const DIRETORIO_DE_PRODUCAO = "/var/lib/king/torneios";

export class ConfiguracaoDeTorneioInvalida extends Error {
  constructor(mensagem: string) {
    super(mensagem);
    this.name = "ConfiguracaoDeTorneioInvalida";
  }
}

export type ModoDoArmazem =
  | { modo: "disco"; dir: string; origem: "KING_TORNEIO_DIR" | "pm2" }
  | { modo: "memoria"; motivo: string };

export function resolverArmazemDeTorneios(env: Record<string, string | undefined>): ModoDoArmazem {
  const declarado = env.KING_TORNEIO_DIR?.trim();
  if (declarado) {
    if (!isAbsolute(declarado)) throw new ConfiguracaoDeTorneioInvalida("KING_TORNEIO_DIR precisa ser um caminho absoluto");
    return { modo: "disco", dir: declarado, origem: "KING_TORNEIO_DIR" };
  }
  if (env.pm_id !== undefined) return { modo: "disco", dir: DIRETORIO_DE_PRODUCAO, origem: "pm2" };
  return { modo: "memoria", motivo: "fora do PM2 e sem KING_TORNEIO_DIR" };
}

/** O que o boot e o portão de deploy imprimem: sem caminho de arquivo de torneio, sem conteúdo. */
export interface DiagnosticoDoDiretorio {
  dir: string;
  dono: "processo" | "nao-conferido";
  permissao: "0700" | "nao-conferida";
  sonda: "ok";
}

const POSIX = process.platform !== "win32";
const SEM_SEGUIR_LINK = constants.O_NOFOLLOW ?? 0;

/**
 * Confere o diretório inteiro, ou lança `ConfiguracaoDeTorneioInvalida` com o MOTIVO.
 * Em Windows (só desenvolvimento) não há dono/permissão POSIX a conferir: só a sonda roda.
 */
export function verificarDiretorio(dir: string, uid: number | null = POSIX ? process.getuid!() : null): DiagnosticoDoDiretorio {
  let st: Stats;
  try {
    st = lstatSync(dir);
  } catch {
    throw new ConfiguracaoDeTorneioInvalida(`o diretório dos torneios não existe: ${dir}`);
  }
  if (st.isSymbolicLink()) throw new ConfiguracaoDeTorneioInvalida(`o diretório dos torneios é um link simbólico: ${dir}`);
  if (!st.isDirectory()) throw new ConfiguracaoDeTorneioInvalida(`o caminho dos torneios não é um diretório: ${dir}`);
  if (POSIX && uid !== null) {
    if (st.uid !== uid) throw new ConfiguracaoDeTorneioInvalida(`o diretório dos torneios não pertence ao usuário do processo (uid ${uid}): ${dir}`);
    const modo = st.mode & 0o777;
    if (modo !== 0o700) throw new ConfiguracaoDeTorneioInvalida(`o diretório dos torneios tem permissão ${modo.toString(8).padStart(4, "0")}, esperada 0700: ${dir}`);
  }
  // A SONDA: o mesmo caminho de uma gravação de torneio (criar exclusivo, gravar, fsync, renomear),
  // depois ler e apagar. Nome que nunca colide com torneio (`.sonda-*`, sem `.json`).
  const base = join(dir, `.sonda-${process.pid}-${randomBytes(6).toString("hex")}`);
  const tmp = `${base}.tmp`;
  const final = `${base}.ok`;
  const marca = randomBytes(16).toString("hex");
  try {
    const fd = openSync(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | SEM_SEGUIR_LINK, 0o600);
    try {
      writeSync(fd, marca);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, final);
    sincronizarDiretorio(dir);
    if (readFileSync(final, "utf8") !== marca) throw new Error("conteúdo divergente");
    if (POSIX && (lstatSync(final).mode & 0o077) !== 0) throw new Error("arquivo criado com permissão aberta");
  } catch (e) {
    throw new ConfiguracaoDeTorneioInvalida(`o diretório dos torneios não aceitou a sonda de gravação (${(e as Error)?.message ?? "erro"}): ${dir}`);
  } finally {
    rmSync(tmp, { force: true });
    rmSync(final, { force: true });
  }
  if (readdirSync(dir).some((n) => n.startsWith(".sonda-"))) {
    throw new ConfiguracaoDeTorneioInvalida(`a sonda deixou resíduo no diretório dos torneios: ${dir}`);
  }
  return { dir, dono: POSIX && uid !== null ? "processo" : "nao-conferido", permissao: POSIX && uid !== null ? "0700" : "nao-conferida", sonda: "ok" };
}

/**
 * fsync do DIRETÓRIO depois de um rename: é o que torna a troca do nome durável numa queda de
 * energia (sem isto, o arquivo novo pode existir com o nome velho, ou nenhum dos dois). No Windows
 * não se abre diretório para fsync — e o Windows só existe aqui em desenvolvimento.
 */
export function sincronizarDiretorio(dir: string): void {
  if (!POSIX) return;
  const fd = openSync(dir, constants.O_RDONLY);
  try { fsyncSync(fd); } finally { closeSync(fd); }
}
