// O PORTÃO DA PERSISTÊNCIA DO TORNEIO ONLINE — contra o ARTEFATO compilado, como na VPS.
//
// Prova três coisas sobre `scripts/conferir-torneios.mjs` e `scripts/deploy-vps.sh`:
//   1. o deploy confere a persistência ANTES de reiniciar (o processo vivo não é tocado se reprovar);
//   2. um diretório certo passa, SEM deixar resíduo da sonda;
//   3. diretório ausente, com permissão aberta, ou que é link simbólico reprova com 78 — e o
//      servidor compilado, sob "PM2", recusa subir com 78 em vez de cair em memória.
// Requer `npm run build:server` (o `test:ops` já faz).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SCRIPT = join(RAIZ, "scripts/conferir-torneios.mjs");
const POSIX = process.platform !== "win32";
const conferir = (dir) => spawnSync(process.execPath, [SCRIPT, dir], { encoding: "utf8" });

test("o deploy confere a persistência do torneio ANTES do restart, com o artefato", () => {
  const deploy = readFileSync(join(RAIZ, "scripts/deploy-vps.sh"), "utf8");
  const portao = deploy.indexOf("node scripts/conferir-torneios.mjs");
  const reiniciar = deploy.indexOf('echo "=== REINICIAR ==="');
  assert.ok(portao > 0, "deploy-vps.sh não chama o portão dos torneios");
  assert.ok(reiniciar > portao, "o portão dos torneios precisa vir ANTES do restart");
  assert.match(deploy.slice(portao, portao + 200), /abortar/);
});

test("diretório certo passa e a sonda não deixa resíduo", () => {
  const dir = mkdtempSync(join(tmpdir(), "king-torneios-ok-"));
  try {
    if (POSIX) chmodSync(dir, 0o700);
    const r = conferir(dir);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /sonda de gravação ok/);
    assert.deepEqual(readdirSync(dir), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("diretório ausente reprova com 78", () => {
  const r = conferir(join(tmpdir(), `king-torneios-inexistente-${process.pid}`));
  assert.equal(r.status, 78);
  assert.match(r.stderr, /não existe/);
});

test("permissão aberta (0755) reprova com 78", { skip: !POSIX && "permissão POSIX não existe no Windows" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "king-torneios-aberto-"));
  try {
    chmodSync(dir, 0o755);
    const r = conferir(dir);
    assert.equal(r.status, 78);
    assert.match(r.stderr, /0755, esperada 0700/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("link simbólico no lugar do diretório reprova com 78", { skip: !POSIX && "criar link exige privilégio no Windows" }, () => {
  const base = mkdtempSync(join(tmpdir(), "king-torneios-link-"));
  try {
    const real = join(base, "real");
    mkdirSync(real, { mode: 0o700 });
    const link = join(base, "link");
    symlinkSync(real, link);
    const r = conferir(link);
    assert.equal(r.status, 78);
    assert.match(r.stderr, /link simbólico/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("servidor compilado sob 'PM2' com diretório inválido NÃO sobe em memória: sai com 78", () => {
  const ausente = join(tmpdir(), `king-torneios-boot-${process.pid}`);
  const r = spawnSync(process.execPath, [join(RAIZ, "apps/server/dist/index.js")], {
    encoding: "utf8",
    timeout: 30_000,
    env: {
      PATH: process.env.PATH, SystemRoot: process.env.SystemRoot,
      // marcador do PM2 + arquivo de identidade legacy próprio (o de produção nunca é lido)
      pm_id: "0", KING_ENV_FILE: join(RAIZ, "scripts/ops/fixtures/legacy.env"),
      KING_PROGRESS_ENV_FILE: join(tmpdir(), "progress.env.inexistente"),
      KING_TORNEIO_DIR: ausente, PORT: "0",
    },
  });
  assert.equal(r.status, 78, `saída ${r.status}\n${r.stdout}\n${r.stderr}`);
  assert.match(r.stderr, /configuração do torneio online inválida/);
  assert.doesNotMatch(r.stdout, /torneio online: memória/);
});
