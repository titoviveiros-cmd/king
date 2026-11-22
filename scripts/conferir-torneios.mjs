// PORTÃO OPERACIONAL DA PERSISTÊNCIA DO TORNEIO ONLINE — roda NA VPS, antes do restart.
//
// Usa o PRÓPRIO artefato compilado (apps/server/dist/torneio/configuracao.js), a mesma função que o
// servidor roda no boot sob o PM2: o diretório existe, é diretório de verdade (não link), pertence a
// QUEM RODA ESTE SCRIPT (rode com o mesmo usuário do PM2), tem 0700 e aceita criar → gravar → fsync
// → renomear → ler → apagar uma sonda sem deixar resíduo.
//
// Se reprovar, o processo vivo NÃO é tocado pelo deploy: o servidor novo sairia com 78 no boot.
// Imprime só o diagnóstico — nunca o conteúdo de um torneio. Nenhum arquivo de torneio é lido.
//
// USO:   node scripts/conferir-torneios.mjs [diretório]      (padrão: /var/lib/king/torneios)
import { fileURLToPath } from "node:url";
import { existsSync, readdirSync } from "node:fs";

const URL_DO_MODULO = new URL("../apps/server/dist/torneio/configuracao.js", import.meta.url);
if (!existsSync(fileURLToPath(URL_DO_MODULO))) {
  console.error("xx artefato do servidor ausente (rode npm run build:server)");
  process.exit(1);
}
const { DIRETORIO_DE_PRODUCAO, verificarDiretorio, ConfiguracaoDeTorneioInvalida } = await import(URL_DO_MODULO.href);
const dir = process.argv[2] ?? DIRETORIO_DE_PRODUCAO;
try {
  const d = verificarDiretorio(dir);
  const torneios = readdirSync(dir).filter((n) => n.endsWith(".json")).length;
  console.log(`  ok torneios: ${d.dir} · dono ${d.dono} · permissão ${d.permissao} · sonda de gravação ${d.sonda} · ${torneios} torneio(s) gravado(s)`);
  process.exit(0);
} catch (e) {
  if (e instanceof ConfiguracaoDeTorneioInvalida) {
    console.error(`  xx torneios: ${e.message}`);
    process.exit(78);
  }
  console.error(`  xx torneios: falha inesperada (${e?.name ?? "erro"})`);
  process.exit(1);
}
