// MONTA supabase/rollout/xp-torneio-aplicar.sql — o arquivo que o dono cola no SQL Editor para aplicar a
// migração do XP de torneio. UMA transação: a migração (texto idêntico ao do repositório, conferido por
// SHA-256) e, no fim, CONFERÊNCIAS que abortam tudo se o resultado não for o esperado (política desligada,
// privilégios mínimos, função definer). Se qualquer coisa falhar, nada fica aplicado.
//
//   node scripts/montar-rollout-xp-torneio.mjs          # (re)gera o arquivo
//   node scripts/montar-rollout-xp-torneio.mjs --conferir  # falha se o arquivo em disco estiver velho
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const RAIZ = new URL("../", import.meta.url);
const ler = (rel) => readFileSync(new URL(rel, RAIZ), "utf8").replace(/\r\n/g, "\n");
export const MIGRACAO = "supabase/migrations/20261124120000_xp_torneio.sql";
export const ARQUIVO_DO_ROLLOUT = "supabase/rollout/xp-torneio-aplicar.sql";

const CONFERENCIAS = `
do $conferencias$
begin
  if (select torneio_ativo from king_private.politica_xp where id) then
    raise exception 'xp-torneio: a política nasceu LIGADA — abortado';
  end if;
  if not has_function_privilege('king_server', 'king_private.creditar_torneio_v1(uuid,text,smallint,timestamptz,jsonb)', 'execute') then
    raise exception 'xp-torneio: king_server sem EXECUTE na função de crédito — abortado';
  end if;
  if has_function_privilege('authenticated', 'king_private.creditar_torneio_v1(uuid,text,smallint,timestamptz,jsonb)', 'execute')
     or has_function_privilege('anon', 'king_private.creditar_torneio_v1(uuid,text,smallint,timestamptz,jsonb)', 'execute') then
    raise exception 'xp-torneio: cliente com EXECUTE na função de crédito — abortado';
  end if;
  if has_table_privilege('king_server', 'king_private.torneios', 'select') then
    raise exception 'xp-torneio: king_server lê king_private.torneios — abortado';
  end if;
  if not (select prosecdef from pg_proc where oid = 'king_private.creditar_torneio_v1(uuid,text,smallint,timestamptz,jsonb)'::regprocedure) then
    raise exception 'xp-torneio: a função de crédito não é SECURITY DEFINER — abortado';
  end if;
  raise notice 'xp-torneio: aplicado e conferido (política DESLIGADA)';
end
$conferencias$;
`;

export function montarRollout(migracao = ler(MIGRACAO)) {
  const sha = createHash("sha256").update(migracao).digest("hex");
  return `-- XP DE TORNEIO — APLICAR. COLAR ESTE ARQUIVO INTEIRO NO SQL EDITOR E RODAR UMA VEZ (com autorização).
--
-- ARQUIVO GERADO por scripts/montar-rollout-xp-torneio.mjs — não editar à mão.
-- Migração dentro dele, com o texto idêntico ao do repositório:
--   ${MIGRACAO}  sha256 ${sha}
--
-- Antes: supabase/rollout/xp-torneio-checkpoint-1-antes.sql (VEREDITO = true).
-- Depois: supabase/rollout/xp-torneio-checkpoint-3-depois.sql (VEREDITO = true).
-- A política NASCE DESLIGADA. Ligar é outro passo: xp-torneio-ativar.sql.

begin;

${migracao}
${CONFERENCIAS}
commit;
`;
}

if (import.meta.url === new URL(process.argv[1], "file:").href || process.argv[1]?.endsWith("montar-rollout-xp-torneio.mjs")) {
  const novo = montarRollout();
  if (process.argv.includes("--conferir")) {
    const atual = (() => { try { return ler(ARQUIVO_DO_ROLLOUT); } catch { return ""; } })();
    if (atual !== novo) { console.error(`${ARQUIVO_DO_ROLLOUT} está desatualizado: rode node scripts/montar-rollout-xp-torneio.mjs`); process.exit(1); }
    console.log(`${ARQUIVO_DO_ROLLOUT} confere com a migração`);
  } else {
    writeFileSync(new URL(ARQUIVO_DO_ROLLOUT, RAIZ), novo);
    console.log(`escrito ${ARQUIVO_DO_ROLLOUT}`);
  }
}
