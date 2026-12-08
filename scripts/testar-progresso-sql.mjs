// TESTES DA MIGRAÇÃO DE PROGRESSO — Postgres REAL, descartável, com conexões independentes.
//
// Sobe um Postgres 17 embutido (`embedded-postgres`, só devDependency) num diretório temporário
// FORA do repositório, aplica o bootstrap que emula o mínimo do Supabase e as migrações reais, e
// roda os testes. Ao terminar, o banco é destruído.
//
// ══ COMO AS CORRIDAS SÃO PROVADAS ══
//
// Corrida que depende de sorte — ou de cronômetro — não prova nada. A serialização POR JOGADOR (T4,
// T4b, T6, T9) é provada sem relógio: uma conexão de fora segura a linha do jogador com a MESMA
// trava da função (`for update`), as chamadas são disparadas, e o teste espera o PRÓPRIO Postgres
// dizer que cada uma está parada (`pg_blocking_pids`). Com a trava da função, elas param ANTES de
// olhar o passado; sem ela, só param no UPDATE final, DEPOIS de ler e gravar o ledger — e o
// `pg_locks` mostra isso. Solta a trava, e o resultado é o mesmo em máquina rápida ou lenta.
// (O T3 — a MESMA partida duas vezes — ainda usa a variante em que o marcador
// `-- [ponto-de-corrida]` vira `perform pg_sleep(0.4)`; lá a prova é a chave única, não o tempo.)
//
// ══ RED → GREEN ══
//
// Com `--provas`, cada proteção é removida por uma MUTAÇÃO EM MEMÓRIA do texto da migração — o
// arquivo em disco nunca é tocado — e os testes que dependem dela precisam REPROVAR. Depois, a
// migração original precisa passar em tudo.
//
// ══ SEQUÊNCIA (Fases 6A e 6B) ══
//
// Os modelos aplicam também `20261001120000_sequencia.sql`, com o marco fixado em 31/12/2025 (ver
// ROLLOUT_DOS_TESTES); o `modelo_sem_sequencia` é o banco de Production de hoje, onde S16, S17 e
// S21–S23 aplicam a migração — e o arquivo do rollout e o do rollback — com o relógio REAL. Os
// testes de calendário usam instantes FIXOS com fuso explícito (março de 2026), exceto o S13, que
// prova a view com o relógio do próprio banco. As mutações `seq-*` e `ledger-*` mexem no texto da
// migração da sequência (`trocasSeq`) ou no do progresso (`trocas`).
//
// ══ RETENÇÃO DAS LÁPIDES (Fase 9, E-2) ══
//
// Os modelos aplicam também `20261026120000_retencao_das_lapides.sql`. R1–R12 provam o expurgo: o
// prazo (720 h, relógio do banco, à prova de fuso), a proteção do que o SERVIDOR ainda tem em aberto
// (outbox, sala viva — com o serviço compilado de verdade), a dúvida que adia, a falha que não tira
// nada, os privilégios (com a migração aplicada por um papel NÃO superusuário, como o `postgres` do
// Supabase) e os rollbacks. As mutações `expurgo-*`, `lapide-*` e `rollback-*` mexem no texto da
// E-2 (`trocasRetencao`) ou dos rollbacks — e as de privilégio tiram junto as conferências da própria
// migração, para os TESTES provarem sozinhos.
//
// ══ PASSO D2 — O ARQUIVO DO TITO PARA A E-2 ══
//
// R13–R16 provam `supabase/rollout/retencao-aplicar.sql` (montado por scripts/montar-rollout-retencao.mjs) e
// os checkpoints só de leitura, aplicados pelo papel do SQL Editor sobre o banco de Production de hoje
// (`modelo_sem_retencao`): nenhuma lápide sai na instalação, defeito ou queda no meio não gravam nada,
// colar de novo é recusado, a exclusão de conta no meio espera e o crédito não. As mutações `d2-*`
// tiram cada proteção das partes do arquivo (`trocasD2Antes`, `trocasD2Conferencias`).
//
// USO:
//   node scripts/testar-progresso-sql.mjs            # suíte GREEN
//   node scripts/testar-progresso-sql.mjs --provas   # mutações (RED) + suíte GREEN
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { gerarSenha, validarVerificador, verificadorScram } from "./lib/scram.mjs";

const RAIZ = new URL("../", import.meta.url);
const ler = (rel) => readFileSync(new URL(rel, RAIZ), "utf8").replace(/\r\n/g, "\n");
const BOOTSTRAP = ler("supabase/tests/bootstrap-supabase-local.sql");
const IDENTIDADE = ler("supabase/migrations/20260830120000_identidade.sql");
const PROGRESSO = ler("supabase/migrations/20260925120000_progresso.sql");
const SEQUENCIA = ler("supabase/migrations/20261001120000_sequencia.sql");
// FASE 9: o crédito redefinido para tolerar conta excluída. Repete o corpo da função — por isso toda
// mutação de 'trocas' vale também para ele (ver 'mutarSePresente'), e 'trocasCredito' muta só ele.
const CREDITO = ler("supabase/migrations/20261025130000_credito_com_conta_excluida.sql");
const ROLLBACK_SEQUENCIA = ler("supabase/rollback/20261001120000_sequencia_rollback.sql");
// FASE 9, E-2: a retenção das lápides. 'trocasRetencao' muta só ela; 'trocasRollback*', os rollbacks.
const RETENCAO = ler("supabase/migrations/20261026120000_retencao_das_lapides.sql");
const ROLLBACK_RETENCAO = ler("supabase/rollback/20261026120000_retencao_das_lapides_rollback.sql");
const ROLLBACK_CREDITO = ler("supabase/rollback/20261025130000_credito_com_conta_excluida_rollback.sql");
const ROLLBACK_CREDITO_POS_E = ler("supabase/rollback/20261025130000_credito_com_conta_excluida_rollback_pos_E.sql");
/** As conferências do fim da E-2. Mutação de privilégio as tira junto: quem tem de reprovar é o TESTE. */
const CONFERENCIAS_RETENCAO = RETENCAO.slice(RETENCAO.indexOf("do $conferencias$"), RETENCAO.indexOf("$conferencias$;") + "$conferencias$;".length);
const GRANT_DO_EXPURGO = "grant execute on function king_private.expurgar_lapides(uuid, uuid[]) to king_server;";
const FILTRO_DO_EXPURGO = "   where x.excluida_em < v_corte\n     and x.player_id <> all (p_protegidas);";
const ROLLOUT_ANTES = ler("supabase/rollout/partes/1-antes.sql");
const ROLLOUT_CONFERENCIAS = ler("supabase/rollout/partes/3-conferencias.sql");
// FASE 9, D2: o arquivo do Tito para a E-2 (as partes; a E-2 entra verbatim) e os checkpoints só de leitura.
const D2_ANTES = ler("supabase/rollout/partes/retencao-1-antes.sql");
const D2_CONFERENCIAS = ler("supabase/rollout/partes/retencao-3-conferencias.sql");
const CHECKPOINT_D2_ANTES = ler("supabase/rollout/retencao-checkpoint-1-antes.sql");
const CHECKPOINT_D2_DEPOIS = ler("supabase/rollout/retencao-checkpoint-3-depois.sql");
function trecho(texto, de, ate) {
  const i = texto.indexOf(de);
  const j = texto.indexOf(ate, i);
  if (i < 0 || j < 0) throw new Error(`trecho ausente: ${de.slice(0, 50)}`);
  return texto.slice(i, j);
}
const D2_RECUSA_DA_REAPLICACAO = trecho(D2_ANTES, "  if to_regprocedure('king_private.expurgar_lapides(uuid,uuid[])') is not null", "end $$;");
const D2_CONFERENCIA_DAS_LAPIDES = trecho(D2_CONFERENCIAS, "  -- 1. nenhuma lápide", "  -- 2. o estado");
const D2_CONFERENCIA_DO_ESTADO = trecho(D2_CONFERENCIAS, "  -- 2. o estado", "  -- 3. a porta");
const D2_CONFERENCIA_DE_PRIVILEGIO = trecho(D2_CONFERENCIAS, "  -- 4. quem executa", "  -- 6. o passo D");
const D2_CONFERENCIA_DO_PASSO_D = trecho(D2_CONFERENCIAS, "  -- 6. o passo D", "  -- 7. XP, ledger");

const MARCADOR = "  -- [ponto-de-corrida]";
const JANELA_MS = 400;
const TRAVA = "  perform 1 from public.progresso as g where g.player_id = any (v_ids) order by g.player_id for update;\n";

/** Cada mutação remove UMA proteção. `alvos` são os testes que precisam reprovar sem ela. */
const MUTACOES = {
  // ── PASSO D2 (o arquivo do Tito): cada proteção do arquivo, tirada em memória ──
  "d2-sem-trava-da-lapide": {
    // a exclusão de conta no meio gravaria lápide DURANTE a transação (e o retrato mudaria debaixo dela)
    trocasD2Antes: [["lock table king_private.contas_excluidas in share mode;\n", ""]],
    alvos: ["R16"],
  },
  "d2-aceita-reaplicar": {
    // colado de novo, cairia no meio da E-2 ("already exists") em vez de recusar na parte 1
    trocasD2Antes: [[D2_RECUSA_DA_REAPLICACAO, ""]],
    alvos: ["R14"],
  },
  "d2-sem-conferencia-das-lapides": { trocasD2Conferencias: [[D2_CONFERENCIA_DAS_LAPIDES, ""]], alvos: ["R14"] },
  "d2-sem-conferencia-do-estado": { trocasD2Conferencias: [[D2_CONFERENCIA_DO_ESTADO, ""]], alvos: ["R14"] },
  "d2-sem-conferencia-de-privilegio": { trocasD2Conferencias: [[D2_CONFERENCIA_DE_PRIVILEGIO, ""]], alvos: ["R14"] },
  "d2-sem-conferencia-do-passo-d": { trocasD2Conferencias: [[D2_CONFERENCIA_DO_PASSO_D, ""]], alvos: ["R14"] },
  // ── RETENÇÃO DAS LÁPIDES (Fase 9, E-2) ──
  "expurgo-sem-prazo": {
    // o pg_cron cego ao contrário: tira toda lápide não protegida, de qualquer idade
    trocasRetencao: [[FILTRO_DO_EXPURGO, "   where x.player_id <> all (p_protegidas);"]],
    alvos: ["R1"],
  },
  "expurgo-prazo-com-fuso": {
    // "30 days" depende do fuso da sessão: com horário de verão recente, vale 719 h
    trocasRetencao: [["now() - interval '720 hours'", "now() - interval '30 days'"]],
    alvos: ["R1"],
  },
  "expurgo-ignora-pendencias": {
    // o pg_cron cego: só o relógio decide
    trocasRetencao: [[FILTRO_DO_EXPURGO, "   where x.excluida_em < v_corte;"]],
    alvos: ["R3", "R3b", "R8"],
  },
  "expurgo-aceita-outro-outbox": {
    // um diretório recriado vazio (caminho trocado, volume que não montou) passaria por "nada pendente"
    trocasRetencao: [["  elsif v_registrado <> p_outbox then\n    raise exception 'o outbox não é o registrado: nada foi expurgado' using errcode = 'KL001';\n", ""]],
    alvos: ["R4"],
  },
  "expurgo-nulo-silencioso": {
    trocasRetencao: [["  if p_outbox is null or p_protegidas is null or array_position(p_protegidas, null) is not null then\n    raise exception 'expurgo sem o marcador do outbox ou sem a lista completa de protegidas' using errcode = '22023';\n  end if;\n", ""]],
    alvos: ["R5"],
  },
  "expurgo-espera-sem-prazo": {
    trocasRetencao: [["set lock_timeout = '5s'\n", ""], [CONFERENCIAS_RETENCAO, ""]],
    alvos: ["R5", "R7"],
  },
  "expurgo-aberto": {
    trocasRetencao: [[GRANT_DO_EXPURGO, GRANT_DO_EXPURGO.replace("to king_server;", "to king_server, authenticated;")], [CONFERENCIAS_RETENCAO, ""]],
    alvos: ["R6", "R7"],
  },
  "expurgo-sem-definer": {
    trocasRetencao: [["returns table (removidas integer, retidas integer)\nlanguage plpgsql\nsecurity definer\n", "returns table (removidas integer, retidas integer)\nlanguage plpgsql\n"], [CONFERENCIAS_RETENCAO, ""]],
    alvos: ["R2", "R7"],
  },
  "expurgo-grant-de-tabela": {
    // o atalho errado: dar ao servidor DELETE na lápide
    trocasRetencao: [[GRANT_DO_EXPURGO, GRANT_DO_EXPURGO + "\ngrant select, delete on table king_private.contas_excluidas to king_server;"], [CONFERENCIAS_RETENCAO, ""]],
    alvos: ["R6", "R7"],
  },
  "expurgo-search-path-aberto": {
    trocasRetencao: [["security definer\nset search_path = ''\nset lock_timeout = '5s'\n", "security definer\nset lock_timeout = '5s'\n"], [CONFERENCIAS_RETENCAO, ""]],
    alvos: ["R7"],
  },
  "lapide-com-data-velha": {
    trocasRetencao: [["  on conflict (player_id) do update set excluida_em = greatest(x.excluida_em, excluded.excluida_em);\n", "  on conflict (player_id) do nothing;\n"]],
    alvos: ["R12"],
  },
  "rollback-pre-e-ignora-e2": {
    trocasRollbackCredito: [["  if to_regclass('king_private.expurgo_das_lapides') is not null then\n", "  if false then\n"]],
    alvos: ["R11"],
  },
  "rollback-pos-e-sem-trava": {
    trocasRollbackPosE: [["lock table king_private.contas_excluidas in share mode;\n", ""]],
    alvos: ["R11"],
  },
  "rollback-e2-apaga-a-prova": {
    trocasRollbackRetencao: [["  if (select a.ja_removidas from rollback_e2_antes as a) = 0 then\n    drop table king_private.expurgo_das_lapides;\n  end if;\n", "  drop table king_private.expurgo_das_lapides;\n"]],
    alvos: ["R11"],
  },
  // ── EXCLUSÃO DE CONTA (Fase 9). 'trocasCredito' muta só a migração do crédito. ──
  "credito-derruba-com-excluido": {
    // o defeito original: a chave do excluído derruba o crédito da mesa inteira
    trocasCredito: [["      v_excluidos := v_excluidos || v_id;\n", "      raise;\n"]],
    alvos: ["X1", "X2", "X4"],
  },
  "credito-aceita-id-inexistente": {
    // o atalho errado: pular QUALQUER id que reprove a chave — um id que nunca foi jogador passaria
    trocasCredito: [["      if not exists (select 1 from king_private.contas_excluidas as x where x.player_id = v_id) then\n        raise;\n      end if;\n", ""]],
    alvos: ["T12"],
  },
  "credito-sem-lapide": {
    // a exclusão não deixa lápide: o excluído vira "nunca foi jogador" e derruba a mesa de novo
    trocasCredito: [["create trigger players_lapide_da_exclusao\n  after delete on public.players\n  for each row execute function king_private.registrar_conta_excluida();\n", ""]],
    alvos: ["X1", "X5"],
  },
  "credito-lanca-para-excluido": {
    // a linha de progresso é pulada, mas o lançamento não: a chave reprova no ledger
    trocasCredito: [["     where not ((e.value ->> 'player_id')::uuid = any (v_excluidos))\n", ""]],
    alvos: ["X1", "X4"],
  },
  "sem-trava": {
    trocas: [[TRAVA, ""]],
    alvos: ["T4", "T6", "T9"],
  },
  // O erro oposto: serializar TODO MUNDO. Correto, mas uma mesa passaria a esperar a outra à toa.
  "trava-global": {
    trocas: [[TRAVA, "  lock table public.progresso in exclusive mode;\n"]],
    alvos: ["T4b"],
  },
  "sem-idempotencia": {
    trocas: [["  values (p_partida, p_iniciada, p_terminada, p_humanos, p_bots, 1)\n  on conflict (id) do nothing;\n",
              "  values (p_partida, p_iniciada, p_terminada, p_humanos, p_bots, 1);\n"]],
    alvos: ["T2", "T3", "T21"],
  },
  "sem-sobreposicao": {
    trocas: [["                and q.terminada_em > p_iniciada\n", "                and false\n"]],
    alvos: ["T5", "T6"],
  },
  "sem-reducao": {
    trocas: [["/ case when p_anteriores_no_dia >= 6 then 4 else 1 end", "/ 1"]],
    alvos: ["T8", "T9"],
  },
  "sem-unicidade-no-resultado": {
    trocas: [["  if cardinality(v_ids) <> p_humanos then\n    raise exception 'jogador repetido no resultado' using errcode = '22023';\n  end if;\n", ""]],
    alvos: ["T13"],
  },
  "aceita-campo-extra": {
    trocas: [["    if v_chaves is distinct from array['participou', 'player_id', 'posicao']::text[] then",
              "    if not (v_chaves @> array['participou', 'player_id', 'posicao']::text[]) then"]],
    alvos: ["T13b"],
  },
  "escrita-aberta": {
    trocas: [["grant select on table public.progresso     to authenticated;",
              "grant select, insert, update on table public.progresso to authenticated;\n" +
              "grant select, insert, update on table public.xp_eventos to authenticated;\n" +
              "create policy progresso_aberto on public.progresso for all to authenticated using (true) with check (true);\n" +
              "create policy eventos_aberto on public.xp_eventos for all to authenticated using (true) with check (true);"]],
    alvos: ["T14", "T15"],
  },
  "execucao-aberta": {
    trocas: [["grant usage on schema king_private to king_server;", "grant usage on schema king_private to king_server, authenticated;"],
             ["  to king_server;\n\ncomment on table public.xp_eventos", "  to king_server, authenticated;\n\ncomment on table public.xp_eventos"]],
    alvos: ["T16"],
  },
  "leitura-alheia": {
    trocas: [["for select to authenticated using ((select auth.uid()) = player_id);\ncreate policy progresso_leio_o_meu",
              "for select to authenticated using (true);\ncreate policy progresso_leio_o_meu"],
             ["create policy progresso_leio_o_meu on public.progresso\n  for select to authenticated using ((select auth.uid()) = player_id);",
              "create policy progresso_leio_o_meu on public.progresso\n  for select to authenticated using (true);"]],
    alvos: ["T17"],
  },

  // ── SEQUÊNCIA (Fase 6A). `trocasSeq` muta o texto da migração da sequência; `trocas`, o do
  //    progresso. Cada uma é um defeito plausível de quem implementa streak. ──
  "seq-sem-trava-do-dia": {
    // conta PARTIDAS em vez de DIAS: a 2ª partida do mesmo dia viraria +1
    trocasSeq: [["count(distinct i.dia)::integer as tamanho", "count(*)::integer as tamanho"]],
    alvos: ["S2", "S11"],
  },
  "seq-qualquer-data": {
    // "ontem" vira "qualquer dia anterior": todos os dias numa ilha só, buraco nenhum quebra
    trocasSeq: [["d.dia - (dense_rank() over (order by d.dia))::integer as ilha", "0 as ilha"]],
    alvos: ["S4", "S9"],
  },
  "seq-sem-reset": {
    // a Home mostraria a sequência de semanas atrás como se estivesse viva
    trocasSeq: [["select case when p_ultimo_dia >= public.dia_de_sao_paulo(p_agora) - 1 then p_atual else 0 end", "select p_atual"]],
    alvos: ["S12", "S13"],
  },
  "seq-dia-de-graca": {
    // um dia sem jogar não quebraria: congelamento disfarçado, que a regra proíbe
    trocasSeq: [["public.dia_de_sao_paulo(p_agora) - 1 then p_atual", "public.dia_de_sao_paulo(p_agora) - 2 then p_atual"]],
    alvos: ["S12"],
  },
  "seq-aceita-duplicata": {
    // o reenvio da mesma partida passa direto: lança de novo em vez de devolver o que já existe
    trocas: [
      ["  constraint xp_eventos_uma_vez unique (partida_id, player_id, motivo),\n", ""],
      ["  if not found then\n    return query", "  if false then\n    return query"],
      ["on conflict on constraint xp_eventos_uma_vez do nothing", "on conflict do nothing"],
    ],
    alvos: ["S7", "S8"],
  },
  "seq-sem-xp": {
    // partida que rendeu 0 (abandono, participação insuficiente, sobreposta) qualificaria o dia
    trocasSeq: [["       and e.xp_delta > 0\n", "       and e.xp_delta >= 0\n"]],
    alvos: ["S10"],
  },
  // ── SEM BACKFILL (correção final da 6A): nada anterior ao rollout conta ──
  "seq-backfill": {
    // a migração volta a "preencher pelo histórico": marco no começo dos tempos + UPDATE retroativo
    trocasSeq: [
      ["select t.agora, t.agora + interval '5 minutes', (select coalesce(max(e.id), 0) from public.xp_eventos as e)\n  from (select clock_timestamp() as agora) as t;",
       "select '-infinity'::timestamptz, '-infinity'::timestamptz, 0;"],
      ["-- todo mundo (os defaults acima), e o marco garante que o histórico também não volte pelo gatilho.\n",
       "-- todo mundo (os defaults acima), e o marco garante que o histórico também não volte pelo gatilho.\n" +
       "update public.progresso as g set sequencia_atual = s.atual, sequencia_recorde = greatest(g.sequencia_recorde, s.recorde),\n" +
       "  sequencia_ultimo_dia = s.ultimo_dia, sequencia_partida = s.partida\n" +
       "  from public.progresso as p cross join lateral king_private.sequencia_de(p.player_id) as s where g.player_id = p.player_id;\n"],
    ],
    alvos: ["S16", "S17", "S22", "S23"],
  },
  "seq-historico-no-recalculo": {
    // sem o marco no cálculo: o primeiro crédito pós-rollout reconstrói o histórico pelo gatilho
    trocasSeq: [["       and e.id > m.ultimo_evento_anterior\n       and q.iniciada_em >= m.partidas_a_partir_de\n", ""]],
    alvos: ["S16", "S22"],
  },
  "seq-xp-anterior-ao-rollout": {
    // XP lançado ANTES do rollout passaria a contar (aqui, de partida com início marcado depois do marco)
    trocasSeq: [["       and e.id > m.ultimo_evento_anterior\n", ""]],
    alvos: ["S16"],
  },
  "seq-partida-anterior-ao-rollout": {
    // crédito ATRASADO de partida pré-rollout, ou partida que ATRAVESSOU o rollout, passaria a contar
    trocasSeq: [["       and q.iniciada_em >= m.partidas_a_partir_de\n", ""]],
    alvos: ["S16", "S22"],
  },
  // ── O MARCO: instante depois da trava, margem de relógio, imutável (auditoria da 6B) ──
  "seq-sem-margem-de-relogio": {
    // sem os 5 min: com a VPS adiantada, partida que começou ANTES do rollout chega carimbada depois
    trocasSeq: [
      ["select t.agora, t.agora + interval '5 minutes',", "select t.agora, t.agora,"],
      ["check (partidas_a_partir_de = aplicado_em + interval '5 minutes')", "check (partidas_a_partir_de = aplicado_em)"],
    ],
    alvos: ["S16", "S22"],
  },
  "seq-marco-com-now": {
    // now() é o INÍCIO da transação: se a migração esperou a trava, o marco fica para trás
    trocasSeq: [["  from (select clock_timestamp() as agora) as t;", "  from (select now() as agora) as t;"]],
    alvos: ["S21"],
  },
  "seq-marco-mutavel": {
    // sem os gatilhos de imutabilidade, o dono (ou o postgres) reescreve o marco à vontade
    trocasSeq: [[
      "create trigger sequencia_inicio_sem_alteracao\n  before update or delete on king_private.sequencia_inicio\n" +
      "  for each row execute function king_private.sequencia_inicio_imutavel();\n" +
      "create trigger sequencia_inicio_sem_truncate\n  before truncate on king_private.sequencia_inicio\n" +
      "  for each statement execute function king_private.sequencia_inicio_imutavel();\n", ""]],
    alvos: ["S20", "S22"],
  },
  "seq-qualquer-origem": {
    // uma origem futura de XP que não é partida (bônus, evento) qualificaria o dia
    trocasSeq: [["       and e.motivo = 'partida_concluida'\n", ""]],
    alvos: ["S19"],
  },
  // ── QUEM ESCREVE NO LEDGER: um escritor novo ou um GRANT de escrita precisam ser vistos ──
  "ledger-segundo-escritor": {
    trocasSeq: [["comment on table king_private.sequencia_inicio is",
      "create function king_private.bonus_de_boas_vindas(p uuid) returns void language sql security definer set search_path = '' as $$\n" +
      "  insert into public.xp_eventos (player_id, partida_id, motivo, posicao, xp_delta) select p, q.id, 'partida_concluida', 1, 50 from king_private.partidas as q limit 1\n$$;\n" +
      "comment on table king_private.sequencia_inicio is"]],
    alvos: ["S18"],
  },
  "ledger-escrita-service-role": {
    trocasSeq: [["comment on table king_private.sequencia_inicio is", "grant insert on table public.xp_eventos to service_role;\ncomment on table king_private.sequencia_inicio is"]],
    alvos: ["S18"],
  },
  "seq-solo-no-recalculo": {
    // uma partida solo gravada por um escritor futuro qualificaria o dia
    trocasSeq: [["       and q.humanos >= 2\n", ""]],
    alvos: ["S19"],
  },
  "seq-em-utc": {
    trocasSeq: [["select (p_instante at time zone 'America/Sao_Paulo')::date", "select (p_instante at time zone 'UTC')::date"]],
    alvos: ["S5", "S6", "S12"],
  },
  "seq-conta-solo": {
    // partida com 1 humano (local/solo contra bots) chegaria ao crédito — e à sequência
    trocas: [
      ["humanos between 2 and 4 and bots between 0 and 2", "humanos between 1 and 4 and bots between 0 and 3"],
      ["if p_humanos < 2 or p_humanos > 4", "if p_humanos < 1 or p_humanos > 4"],
    ],
    alvos: ["S10b"],
  },
};

function mutar(texto, trocas) {
  let t = texto;
  for (const [de, para] of trocas) {
    const n = t.split(de).length - 1;
    if (n !== 1) throw new Error(`âncora de mutação encontrada ${n}x: ${de.slice(0, 70)}`);
    t = t.replace(de, () => para); // literal: `$$` do SQL não é padrão de substituição
  }
  return t;
}
const comJanela = (texto) => mutar(texto, [[MARCADOR, `  perform pg_sleep(${JANELA_MS / 1000});`]]);
/**
 * Como 'mutar', mas só com as trocas cujo trecho existe UMA vez no texto. É o que deixa as mutações
 * do corpo da função de crédito valerem também para a migração da Fase 9, que repete esse corpo — sem
 * isso, ela recriaria a função original por cima da mutada e a prova passaria a não provar nada.
 */
function mutarSePresente(texto, trocas) {
  return mutar(texto, trocas.filter(([de]) => texto.split(de).length - 1 === 1));
}

// ─────────────────────────── infraestrutura ───────────────────────────

async function portaLivre() {
  return await new Promise((ok, erro) => {
    const s = createServer();
    s.on("error", erro);
    s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); });
  });
}

const SENHA_ADMIN = randomBytes(18).toString("base64url");
const SENHA_SERVIDOR = randomBytes(18).toString("base64url"); // só existe dentro do banco descartável
// O papel que imita o `postgres` do Supabase: NÃO superusuário, membro (com herança) de king_progress_owner.
const SENHA_SUPABASE = randomBytes(18).toString("base64url");
let PORTA = 0;

const conectar = async (database, user = "postgres", password = SENHA_ADMIN) => {
  const c = new pg.Client({ host: "127.0.0.1", port: PORTA, database, user, password });
  await c.connect();
  return c;
};

/**
 * O ROLLOUT DOS TESTES DE CALENDÁRIO. A migração grava o marco com o relógio real, e o crédito não
 * aceita fim no futuro — então os testes S1–S15 vivem num banco cujo rollout aconteceu em
 * 31/12/2025 23:55 (partidas contam a partir de 01/01/2026, depois da margem de 5 min) e usam
 * partidas de março. Os testes de NÃO-BACKFILL (S16, S17, S21, S22, S23) não usam isto: aplicam a
 * migração de verdade, com o relógio real, sobre um banco que já tem histórico.
 *
 * O marco é imutável de propósito (S20); só o teste, como superusuário de um banco descartável,
 * desliga os gatilhos dele um instante para fixar a data — e liga de novo.
 */
const ROLLOUT_DOS_TESTES = "2026-01-01T00:00:00-03:00";
const MOVER_MARCO = "update king_private.sequencia_inicio set " +
  // a margem que a migração gravou é preservada (inclusive numa mutação que a remova)
  "aplicado_em = $1::timestamptz - (case when isfinite(aplicado_em) and isfinite(partidas_a_partir_de) " +
  "then partidas_a_partir_de - aplicado_em else interval '5 minutes' end), partidas_a_partir_de = $1::timestamptz";

/** `textoSequencia` null = o banco como está em Production hoje, SEM a migração da sequência. */
async function criarModelo(nome, textoProgresso, textoSequencia, textoCredito = null, textoRetencao = null) {
  const adm = await conectar("postgres");
  await adm.query(`create database ${nome}`);
  await adm.end();
  const c = await conectar(nome);
  try {
    await c.query(BOOTSTRAP);
    await c.query(IDENTIDADE);
    await c.query(textoProgresso);
    if (textoSequencia) {
      await c.query(textoSequencia);
      await c.query("alter table king_private.sequencia_inicio disable trigger user");
      await c.query(MOVER_MARCO, [ROLLOUT_DOS_TESTES]);
      await c.query("alter table king_private.sequencia_inicio enable trigger user");
    }
    if (textoCredito) await c.query(textoCredito);
    if (textoRetencao) await c.query(textoRetencao);
  } finally {
    await c.end();
  }
}

let contador = 0;
async function bancoDeTeste(modelo) {
  const nome = `t_${++contador}_${randomBytes(3).toString("hex")}`;
  const adm = await conectar("postgres");
  await adm.query(`create database ${nome} template ${modelo}`);
  await adm.end();
  const admin = await conectar(nome);
  const abertos = [admin];
  return {
    nome, admin,
    async servidor() { const c = await conectar(nome, "king_server", SENHA_SERVIDOR); abertos.push(c); return c; },
    /** Como o `postgres` do Supabase (SQL Editor): não superusuário, membro do dono. */
    async supabase() { const c = await conectar(nome, "supa_postgres", SENHA_SUPABASE); abertos.push(c); return c; },
    /** Conexão do servidor que aguenta ser DERRUBADA (pg_terminate_backend) sem derrubar a suíte. */
    async servidorDerrubavel() {
      const c = new pg.Client({ host: "127.0.0.1", port: PORTA, database: nome, user: "king_server", password: SENHA_SERVIDOR });
      c.on("error", () => {});
      await c.connect();
      abertos.push(c);
      return c;
    },
    async como(sub) {
      const c = await conectar(nome);
      abertos.push(c);
      await c.query("set role authenticated");
      if (sub) await c.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub, role: "authenticated" })]);
      return c;
    },
    async anonimo() { const c = await conectar(nome); abertos.push(c); await c.query("set role anon"); return c; },
    async outraAdmin() { const c = await conectar(nome); abertos.push(c); return c; },
    async jogadores(n) {
      const ids = Array.from({ length: n }, () => randomUUID());
      for (const id of ids) await admin.query("insert into auth.users (id) values ($1)", [id]);
      return ids;
    },
    async fechar() {
      for (const c of abertos) await c.end().catch(() => {});
      const adm = await conectar("postgres");
      await adm.query(`drop database if exists ${nome} with (force)`);
      await adm.end();
    },
  };
}

// ─────────────────────────── domínio dos testes ───────────────────────────

/** Meio-dia de ONTEM em São Paulo: passado garantido, e todo mundo no mesmo dia da regra. */
function ancora() {
  const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  const d = new Date(`${hoje}T12:00:00-03:00`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.getTime();
}
const BASE = ancora();
/** A k-ésima partida do dia: 10 minutos cada, sem sobrepor a próxima. */
const janelaDaPartida = (k) => ({ iniciada: new Date(BASE + k * 20 * 60_000), terminada: new Date(BASE + k * 20 * 60_000 + 10 * 60_000) });

async function creditar(c, { partida = randomUUID(), iniciada, terminada, humanos, bots, extra }) {
  const resultado = humanos.map((h) => ({ player_id: h.id, posicao: h.posicao, participou: h.participou ?? true, ...(extra ?? {}) }));
  const r = await c.query(
    "select player_id, posicao, xp_delta, novo from king_private.creditar_partida($1::uuid, $2::timestamptz, $3::timestamptz, $4::smallint, $5::smallint, $6::jsonb)",
    [partida, iniciada.toISOString(), terminada.toISOString(), humanos.length, bots ?? 4 - humanos.length, JSON.stringify(resultado)],
  );
  return { partida, linhas: r.rows };
}
const xpDe = (linhas, id) => linhas.find((l) => l.player_id === id)?.xp_delta;
async function total(admin, id) {
  const r = await admin.query("select xp_total from public.progresso where player_id = $1", [id]);
  return r.rows[0]?.xp_total ?? 0;
}

// ── sequência: relógio CONTROLADO. Todo instante é fixo, com fuso explícito, no passado. ──

/** Partida que TERMINA no instante dado, com `min` minutos de duração. */
const terminandoEm = (iso, min = 10) => { const t = new Date(iso); return { iniciada: new Date(t.getTime() - min * 60_000), terminada: t }; };
const dupla = (a, x) => [{ id: a, posicao: 1 }, { id: x, posicao: 2 }];
/** O RETRATO gravado em `progresso` (sem linha = nunca creditado). */
async function sequencia(admin, id) {
  const r = await admin.query(
    "select sequencia_atual as atual, sequencia_recorde as recorde, sequencia_ultimo_dia::text as dia, sequencia_partida as partida from public.progresso where player_id = $1", [id]);
  return r.rows[0] ?? { atual: 0, recorde: 0, dia: null, partida: null };
}
const DIA_SP = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" });
/** O dia de São Paulo calculado FORA do banco — o oráculo não pode usar o código que testa. */
const diaSP = (d) => DIA_SP.format(d);
const numeroDoDia = (iso) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86_400_000;

/**
 * O ORÁCULO: a regra escrita como o produto a descreve — "primeiro dia = 1, ontem = +1, hoje =
 * igual, buraco = 1" — em JavaScript, sem nada do SQL. `eventos` = o ledger de UM jogador.
 */
function oraculo(eventos) {
  const positivos = eventos.filter((e) => e.xp > 0);
  if (!positivos.length) return { atual: 0, recorde: 0, dia: null, partida: null };
  const dias = [...new Set(positivos.map((e) => e.dia))].sort();
  let corrida = 1, recorde = 1;
  for (let i = 1; i < dias.length; i++) {
    corrida = numeroDoDia(dias[i]) - numeroDoDia(dias[i - 1]) === 1 ? corrida + 1 : 1;
    recorde = Math.max(recorde, corrida);
  }
  const ultimo = dias.at(-1);
  const partida = positivos.filter((e) => e.dia === ultimo).sort((p, q) => p.id - q.id)[0].partida;
  return { atual: corrida, recorde, dia: ultimo, partida };
}
function mulberry32(semente) {
  let s = semente >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** O dia de São Paulo `k` dias antes de `iso` (AAAA-MM-DD). */
const diaMenos = (iso, k) => new Date((numeroDoDia(iso) - k) * 86_400_000).toISOString().slice(0, 10);
/** O marco do rollout que a migração gravou. */
async function marco(admin) {
  const r = await admin.query("select aplicado_em as aplicado, partidas_a_partir_de as partidas, " +
    "ultimo_evento_anterior::int as ultimo from king_private.sequencia_inicio");
  return r.rows[0] ?? null;
}
/**
 * "O rollout aconteceu há N minutos": recua o marco INTEIRO (instante e margem juntos; o id fica).
 * É o mesmo que esperar N minutos — necessário porque o crédito não aceita fim no futuro e a margem
 * de 5 min deixa de fora as partidas iniciadas logo depois da migração. Só em banco descartável.
 */
async function recuarMarco(admin, minutos) {
  await admin.query("alter table king_private.sequencia_inicio disable trigger user");
  await admin.query("update king_private.sequencia_inicio set aplicado_em = aplicado_em - make_interval(mins => $1), " +
    "partidas_a_partir_de = partidas_a_partir_de - make_interval(mins => $1)", [minutos]);
  await admin.query("alter table king_private.sequencia_inicio enable trigger user");
  return marco(admin);
}
/** O texto do rollout, montado como o arquivo do Tito — mas com a migração deste modelo (mutada ou não). */
const textoDoRollout = (seq) => "begin;\n\n" + ROLLOUT_ANTES + seq + ROLLOUT_CONFERENCIAS;
/** Dispara um SQL sem esperar; anota quando termina (para `paradaOuTerminou`). */
function dispararSql(c, sql) {
  const p = c.query(sql);
  const estado = { terminou: false };
  p.then(() => { estado.terminou = true; }, () => { estado.terminou = true; });
  return { pid: c.processID, p, estado };
}
const ZERADO = JSON.stringify({ atual: 0, recorde: 0, dia: null, partida: null });
/** Quantos jogadores têm QUALQUER traço de sequência. */
async function naoZerados(admin) {
  const r = await admin.query("select count(*)::int n from public.progresso where sequencia_atual <> 0 or sequencia_recorde <> 0 " +
    "or sequencia_ultimo_dia is not null or sequencia_partida is not null");
  return r.rows[0].n;
}
async function resumoDoLedger(admin) {
  return (await admin.query("select count(*)::int n, coalesce(sum(xp_delta), 0)::int soma, coalesce(max(id), 0)::int ultimo from public.xp_eventos")).rows[0];
}

// ── retenção das lápides (E-2) ──

/** Exclui a CONTA (cascata + gatilho, como a Edge Function) e ENVELHECE a lápide — só no banco descartável. */
async function excluirHa(admin, id, horas) {
  await admin.query("delete from auth.users where id = $1", [id]);
  await admin.query("update king_private.contas_excluidas set excluida_em = now() - make_interval(secs => $2) where player_id = $1", [id, Math.round(horas * 3600)]);
}
async function expurgar(c, marcador, protegidas = []) {
  return (await c.query("select removidas, retidas from king_private.expurgar_lapides($1::uuid, $2::uuid[])", [marcador, protegidas])).rows[0];
}
const lapides = async (admin) => (await admin.query("select player_id from king_private.contas_excluidas order by player_id")).rows.map((r) => r.player_id);
async function estadoDoExpurgo(admin) {
  const r = await admin.query("select outbox, rodadas::int as rodadas, lapides_removidas::int as removidas, ultima_rodada from king_private.expurgo_das_lapides");
  return r.rows[0] ?? null;
}
// ── passo D2 (o arquivo do Tito para a E-2) ──

/** O texto do D2 como o Tito cola (sem o cabeçalho, que é só comentário): BEGIN, partes e a E-2 deste modelo — ou uma mutada. */
const textoD2 = (ctx, migracao = ctx.retencao) => "begin;\n\n" + ctx.d2Antes + migracao + ctx.d2Conferencias;
const lapidesComHora = async (admin) => (await admin.query(
  "select player_id::text || '@' || extract(epoch from excluida_em)::text as l from king_private.contas_excluidas order by player_id")).rows.map((r) => r.l);
const md5DoCredito = async (admin) => (await admin.query("select md5(prosrc) as m from pg_proc where oid = " +
  "'king_private.creditar_partida(uuid,timestamptz,timestamptz,smallint,smallint,jsonb)'::regprocedure")).rows[0].m;
/** Que pedaço da E-2 existe no banco: "nenhum", ou quais. */
async function pedacosDaE2(admin) {
  const r = (await admin.query("select to_regprocedure('king_private.expurgar_lapides(uuid,uuid[])') is not null as porta, " +
    "to_regclass('king_private.expurgo_das_lapides') is not null as estado, " +
    "coalesce(position('greatest' in pg_get_functiondef(to_regprocedure('king_private.registrar_conta_excluida()'))) > 0, false) as lapide_nova")).rows[0];
  const pedacos = Object.entries(r).filter(([, v]) => v).map(([k]) => k);
  return pedacos.length ? pedacos.join(",") : "nenhum";
}
/** Até a conexão `pid` ter a trava CONCEDIDA na tabela. */
async function esperarTrava(b, pid, tabela) {
  const prazo = Date.now() + 30_000;
  while ((await b.admin.query("select count(*)::int as n from pg_locks where pid = $1 and relation = $2::regclass and granted", [pid, tabela])).rows[0].n === 0) {
    if (Date.now() > prazo) throw new Error(`a conexão ${pid} não pegou a trava de ${tabela}`);
    await new Promise((ok) => setTimeout(ok, 5));
  }
}
/** Até a conexão `pid` estar parada num pg_sleep: o ponto exato em que o teste a quer. */
async function esperarDormindo(b, pid) {
  const prazo = Date.now() + 30_000;
  while ((await b.admin.query("select count(*)::int as n from pg_stat_activity where pid = $1 and wait_event = 'PgSleep'", [pid])).rows[0].n === 0) {
    if (Date.now() > prazo) throw new Error(`a conexão ${pid} não chegou na pausa`);
    await new Promise((ok) => setTimeout(ok, 5));
  }
}
/** Como o SQL Editor (o `postgres` do Supabase), numa conexão que aguenta ser DERRUBADA sem derrubar a suíte. */
async function conexaoDoSqlEditorDerrubavel(b) {
  const c = new pg.Client({ host: "127.0.0.1", port: PORTA, database: b.nome, user: "supa_postgres", password: SENHA_SUPABASE });
  c.on("error", () => {});
  await c.connect();
  return c;
}

/** Um fuso POSIX cujo horário de verão começou há 10 dias: nele, "30 days" valeria 719 h. */
function fusoComVeraoRecente(agora = Date.now()) {
  const dia = (ms) => Math.floor((ms - Date.UTC(new Date(ms).getUTCFullYear(), 0, 1)) / 86_400_000);
  return `KST5KDT,${dia(agora - 10 * 86_400_000)}/0,${dia(agora + 10 * 86_400_000)}/0`;
}
/** O serviço COMPILADO de verdade (o mesmo artefato que vai para a VPS). */
async function modulosDoServidor() {
  const [{ OutboxDeProgresso }, { repositorioPg }, { ServicoDeProgresso }] = await Promise.all([
    import(new URL("apps/server/dist/progresso/outbox.js", RAIZ).href),
    import(new URL("apps/server/dist/progresso/repositorio.js", RAIZ).href),
    import(new URL("apps/server/dist/progresso/servico.js", RAIZ).href),
  ]);
  return { OutboxDeProgresso, repositorioPg, ServicoDeProgresso };
}
const poolDoServidor = (b) => new pg.Pool({ host: "127.0.0.1", port: PORTA, database: b.nome, user: "king_server", password: SENHA_SERVIDOR, max: 2 });
const SEM_ESPERA = { esperas: [0], esperar: async () => {}, log: () => {} };
/** Todos os privilégios de king_private e public, objeto a objeto. */
const RETRATO_DE_PRIVILEGIOS =
  "select c.oid::regclass::text as obj, coalesce(c.relacl::text, '(padrão)') as acl from pg_class c join pg_namespace n on n.oid = c.relnamespace " +
  "where n.nspname in ('king_private', 'public') and c.relkind in ('r', 'v', 'm', 'S', 'p', 'f') " +
  "union all select p.oid::regprocedure::text, coalesce(p.proacl::text, '(padrão)') from pg_proc p join pg_namespace n on n.oid = p.pronamespace " +
  "where n.nspname in ('king_private', 'public') " +
  "union all select 'schema ' || n.nspname, coalesce(n.nspacl::text, '(padrão)') from pg_namespace n where n.nspname in ('king_private', 'public') order by 1";
/** Uma pausa logo antes do preflight do rollback pós-E: a janela em que um expurgo entraria. */
const comPausaNoPosE = (texto) => mutar(texto, [["do $preflight$", "select pg_sleep(1.5);\ndo $preflight$"]]);

function afirmar(cond, msg) { if (!cond) throw new Error(msg); }
async function reprova(promessa, padrao, msg) {
  try { await promessa; } catch (e) {
    if (padrao && !padrao.test(String(e.message))) throw new Error(`${msg} — falhou pelo motivo errado: ${e.message}`);
    return;
  }
  throw new Error(msg);
}

/** A "transação 1": segura a linha do jogador com a MESMA trava da função, até `soltar()`. */
async function segurarJogador(b, id) {
  const c = await b.outraAdmin();
  await c.query("begin");
  await c.query("select 1 from public.progresso where player_id = $1 for update", [id]);
  return { pid: c.processID, soltar: () => c.query("commit") };
}

/** Crédito disparado SEM esperar; a rejeição fica anotada, nunca solta. */
function disparar(c, args) {
  const p = creditar(c, args);
  const estado = { terminou: false };
  p.then(() => { estado.terminou = true; }, () => { estado.terminou = true; });
  return { pid: c.processID, p, estado };
}

/**
 * Até o Postgres dizer que a chamada está PARADA esperando só as conexões `por` — ou que terminou.
 * Não há limiar: cada desfecho é determinado pelo código SQL. O prazo só impede a suíte de pendurar.
 */
async function paradaOuTerminou(b, chamada, por) {
  const prazo = Date.now() + 60_000;
  while (Date.now() < prazo) {
    const { rows: [r] } = await b.admin.query("select pg_blocking_pids($1) as quem", [chamada.pid]);
    if (chamada.estado.terminou) return "terminou";
    if (r.quem.length && r.quem.every((q) => por.includes(q))) return "parada";
    await new Promise((ok) => setTimeout(ok, 5));
  }
  throw new Error("a chamada nem parou nem terminou em 60 s");
}

/** Quantos locks a conexão tem no LEDGER — tocou `xp_eventos` = já olhou o passado. */
async function tocouOLedger(b, pid) {
  const r = await b.admin.query("select count(*)::int n from pg_locks where pid = $1 and relation = 'public.xp_eventos'::regclass", [pid]);
  return r.rows[0].n > 0;
}

/**
 * Corrida SEM relógio: segura o jogador, dispara as chamadas, espera TODAS pararem (na trava da
 * função, ou — sem ela — no UPDATE final), e só então solta. Sem a trava, todas já leram o mesmo
 * passado quando param; com ela, nenhuma leu, e passam uma de cada vez.
 */
async function corridaSobATrava(b, jogador, pares) {
  const trava = await segurarJogador(b, jogador);
  const chamadas = pares.map(([c, args]) => disparar(c, args));
  const por = [trava.pid, ...chamadas.map((c) => c.pid)];
  for (const c of chamadas) afirmar(await paradaOuTerminou(b, c, por) === "parada", "uma chamada terminou com o jogador travado por fora");
  await trava.soltar();
  return Promise.all(chamadas.map((c) => c.p));
}

// ─────────────────────────── os testes ───────────────────────────
// `janela: true` = roda no modelo com o amplificador de corrida.

const TESTES = [
  { id: "T1", nome: "partida elegível credita uma vez, com a regra M2", async fn(b) {
    const [a, x] = await b.jogadores(2);
    const s = await b.servidor();
    const { linhas } = await creditar(s, { ...janelaDaPartida(0), humanos: [{ id: a, posicao: 1 }, { id: x, posicao: 3 }] });
    afirmar(xpDe(linhas, a) === 150 && xpDe(linhas, x) === 115, `XP inesperado: ${JSON.stringify(linhas)}`);
    afirmar(linhas.every((l) => l.novo === true), "lançamentos novos deveriam vir com novo=true");
    afirmar(await total(b.admin, a) === 150 && await total(b.admin, x) === 115, "progresso não bate");
  } },
  { id: "T2", nome: "retry da mesma partida não duplica e devolve o que já existe", async fn(b) {
    const [a, x] = await b.jogadores(2);
    const s = await b.servidor();
    const args = { partida: randomUUID(), ...janelaDaPartida(0), humanos: [{ id: a, posicao: 2 }, { id: x, posicao: 4 }] };
    await creditar(s, args);
    const segunda = await creditar(s, args);
    afirmar(segunda.linhas.length === 2 && segunda.linhas.every((l) => l.novo === false), "o retry deveria devolver os mesmos lançamentos com novo=false");
    afirmar(await total(b.admin, a) === 130, "o retry somou de novo");
    const n = await b.admin.query("select count(*)::int n from public.xp_eventos where partida_id = $1", [args.partida]);
    afirmar(n.rows[0].n === 2, "o ledger duplicou");
  } },
  { id: "T3", janela: true, nome: "a MESMA partida, em duas conexões ao mesmo tempo, credita uma vez", async fn(b) {
    const [a, x] = await b.jogadores(2);
    const [s1, s2] = [await b.servidor(), await b.servidor()];
    const args = { partida: randomUUID(), ...janelaDaPartida(0), humanos: [{ id: a, posicao: 1 }, { id: x, posicao: 2 }] };
    const [r1, r2] = await Promise.all([creditar(s1, args), creditar(s2, args)]);
    const novos = [...r1.linhas, ...r2.linhas].filter((l) => l.novo).length;
    afirmar(novos === 2, `deveria haver exatamente 2 lançamentos novos, houve ${novos}`);
    afirmar(await total(b.admin, a) === 150, `progresso de A = ${await total(b.admin, a)}, esperado 150`);
  } },
  { id: "T4", nome: "partidas DIFERENTES com o mesmo jogador serializam NA TRAVA, antes de olhar o passado", async fn(b) {
    const [a, x, w] = await b.jogadores(3);
    const [s0, s1] = [await b.servidor(), await b.servidor()];
    // O CASO DIFÍCIL: A já tem linha em `progresso`. No primeiro crédito de um jogador, o
    // INSERT ... ON CONFLICT espera a linha ainda não confirmada da outra transação — uma
    // serialização ACIDENTAL que esconde a falta da trava. Com a linha já existente, só a trava
    // explícita serializa.
    await creditar(s0, { ...janelaDaPartida(9), humanos: [{ id: a, posicao: 4 }, { id: w, posicao: 1 }] });
    const trava = await segurarJogador(b, a); // a transação 1
    const segunda = disparar(s1, { ...janelaDaPartida(1), humanos: [{ id: a, posicao: 2 }, { id: x, posicao: 1 }] });
    const onde = await paradaOuTerminou(b, segunda, [trava.pid]);
    const olhouAntes = onde === "parada" && await tocouOLedger(b, segunda.pid);
    await trava.soltar();
    afirmar(onde === "parada", "a segunda partida terminou sem esperar o jogador travado");
    afirmar(!olhouAntes, "a segunda partida parou só DEPOIS de ler e gravar o ledger — não houve trava por jogador antes do passado");
    const { linhas } = await segunda.p; // soltou a 1: a 2 prossegue
    afirmar(xpDe(linhas, a) === 130 && await total(b.admin, a) === 230, `A = ${await total(b.admin, a)}, esperado 100 + 130`);
  } },
  { id: "T4b", nome: "jogadores DISTINTOS não esperam a trava de quem não está na mesa, e nada se corrompe", async fn(b) {
    const [a, x, y, z] = await b.jogadores(4);
    const [s0, s1] = [await b.servidor(), await b.servidor()];
    await creditar(s0, { ...janelaDaPartida(9), humanos: [{ id: a, posicao: 1 }, { id: x, posicao: 2 }] });
    const trava = await segurarJogador(b, a);
    const outra = disparar(s1, { ...janelaDaPartida(0), humanos: [{ id: y, posicao: 1 }, { id: z, posicao: 2 }] });
    const onde = await paradaOuTerminou(b, outra, [trava.pid]);
    await trava.soltar();
    afirmar(onde === "terminou", "uma mesa SEM o jogador travado ficou esperando por ele — a trava não é por jogador");
    await outra.p;
    for (const [id, esperado] of [[a, 150], [x, 130], [y, 150], [z, 130]]) {
      afirmar(await total(b.admin, id) === esperado, `progresso corrompido para um jogador distinto`);
    }
  } },
  { id: "T5", nome: "partida sobreposta no tempo à anterior do mesmo jogador rende 0", async fn(b) {
    const [a, x, y] = await b.jogadores(3);
    const s = await b.servidor();
    const j = janelaDaPartida(0);
    await creditar(s, { ...j, humanos: [{ id: a, posicao: 1 }, { id: x, posicao: 2 }] });
    const meio = { iniciada: new Date(j.iniciada.getTime() + 5 * 60_000), terminada: new Date(j.terminada.getTime() + 5 * 60_000) };
    const { linhas } = await creditar(s, { ...meio, humanos: [{ id: a, posicao: 1 }, { id: y, posicao: 2 }] });
    afirmar(xpDe(linhas, a) === 0, `A estava em duas mesas ao mesmo tempo e ganhou ${xpDe(linhas, a)}`);
    afirmar(xpDe(linhas, y) === 130, "quem não estava na outra mesa ganha normalmente");
  } },
  { id: "T6", nome: "corrida de sobreposição não premia as duas partidas (jogador que JÁ tem progresso)", async fn(b) {
    const [a, x, y, w] = await b.jogadores(4);
    const [s0, s1, s2] = [await b.servidor(), await b.servidor(), await b.servidor()];
    // Mesmo cuidado do T4: sem progresso prévio, a espera acidental do INSERT mascararia a corrida.
    await creditar(s0, { ...janelaDaPartida(9), humanos: [{ id: a, posicao: 4 }, { id: w, posicao: 1 }] });
    const j = janelaDaPartida(0);
    const meio = { iniciada: new Date(j.iniciada.getTime() + 5 * 60_000), terminada: new Date(j.terminada.getTime() + 5 * 60_000) };
    const [r1, r2] = await corridaSobATrava(b, a, [
      [s1, { ...j, humanos: [{ id: a, posicao: 1 }, { id: x, posicao: 2 }] }],
      [s2, { ...meio, humanos: [{ id: a, posicao: 1 }, { id: y, posicao: 2 }] }],
    ]);
    const positivas = [xpDe(r1.linhas, a), xpDe(r2.linhas, a)].filter((v) => v > 0).length;
    afirmar(positivas === 1, `A ganhou XP em ${positivas} de 2 partidas sobrepostas`);
  } },
  { id: "T7", nome: "as 6 primeiras partidas com XP do dia rendem 100%", async fn(b) {
    const [a, ...outros] = await b.jogadores(7);
    const s = await b.servidor();
    for (let k = 0; k < 6; k++) {
      const { linhas } = await creditar(s, { ...janelaDaPartida(k), humanos: [{ id: a, posicao: 1 }, { id: outros[k], posicao: 2 }] });
      afirmar(xpDe(linhas, a) === 150, `a ${k + 1}ª partida rendeu ${xpDe(linhas, a)}`);
    }
  } },
  { id: "T8", nome: "a 7ª partida com XP do dia rende 25% (redução após 6 partidas)", async fn(b) {
    const [a, ...outros] = await b.jogadores(8);
    const s = await b.servidor();
    for (let k = 0; k < 6; k++) await creditar(s, { ...janelaDaPartida(k), humanos: [{ id: a, posicao: 1 }, { id: outros[k], posicao: 2 }] });
    const { linhas } = await creditar(s, { ...janelaDaPartida(6), humanos: [{ id: a, posicao: 1 }, { id: outros[6], posicao: 2 }] });
    afirmar(xpDe(linhas, a) === 37, `a 7ª rendeu ${xpDe(linhas, a)}, esperado 37 (150/4)`);
    afirmar(xpDe(linhas, outros[6]) === 130, "a redução é por jogador, não por mesa");
  } },
  { id: "T9", nome: "na fronteira 6ª/7ª, duas partidas simultâneas não levam as duas 100%", async fn(b) {
    const [a, ...outros] = await b.jogadores(8);
    const [s0, s1, s2] = [await b.servidor(), await b.servidor(), await b.servidor()];
    for (let k = 0; k < 5; k++) await creditar(s0, { ...janelaDaPartida(k), humanos: [{ id: a, posicao: 1 }, { id: outros[k], posicao: 2 }] });
    const [r1, r2] = await corridaSobATrava(b, a, [
      [s1, { ...janelaDaPartida(5), humanos: [{ id: a, posicao: 1 }, { id: outros[5], posicao: 2 }] }],
      [s2, { ...janelaDaPartida(6), humanos: [{ id: a, posicao: 1 }, { id: outros[6], posicao: 2 }] }],
    ]);
    const xs = [xpDe(r1.linhas, a), xpDe(r2.linhas, a)].sort((p, q) => p - q);
    afirmar(xs[0] === 37 && xs[1] === 150, `na fronteira A recebeu ${xs.join(" e ")}, esperado 37 e 150`);
  } },
  { id: "T10", nome: "abandono rende 0, e o lançamento fica registrado", async fn(b) {
    const [a, x] = await b.jogadores(2);
    const s = await b.servidor();
    const { linhas } = await creditar(s, { ...janelaDaPartida(0), humanos: [{ id: a, posicao: 1, participou: false }, { id: x, posicao: 2 }] });
    afirmar(xpDe(linhas, a) === 0 && await total(b.admin, a) === 0, "quem abandonou ganhou XP");
    afirmar(linhas.length === 2, "o abandono também é lançado, com zero, para auditoria e idempotência");
  } },
  { id: "T11", nome: "bot não entra: id sintético reprova a chamada inteira", async fn(b) {
    const [a] = await b.jogadores(1);
    const s = await b.servidor();
    await reprova(creditar(s, { ...janelaDaPartida(0), humanos: [{ id: a, posicao: 1 }, { id: "bot:1", posicao: 2 }] }), /player_id inválido/, "um bot foi aceito no resultado");
    afirmar(await total(b.admin, a) === 0, "a chamada reprovada deixou rastro");
  } },
  { id: "T12", nome: "jogador inexistente reprova a transação inteira", async fn(b) {
    const [a] = await b.jogadores(1);
    const s = await b.servidor();
    const partida = randomUUID();
    await reprova(creditar(s, { partida, ...janelaDaPartida(0), humanos: [{ id: a, posicao: 1 }, { id: randomUUID(), posicao: 2 }] }), /foreign key|violates/, "um id sem jogador foi aceito");
    const n = await b.admin.query("select count(*)::int n from king_private.partidas where id = $1", [partida]);
    afirmar(n.rows[0].n === 0 && await total(b.admin, a) === 0, "a transação reprovada deixou a partida ou o XP gravados");
  } },
  { id: "T13", nome: "jogador repetido no resultado reprova", async fn(b) {
    const [a, x] = await b.jogadores(2);
    const s = await b.servidor();
    await reprova(creditar(s, { ...janelaDaPartida(0), humanos: [{ id: a, posicao: 1 }, { id: a, posicao: 2 }, { id: x, posicao: 3 }] }), /repetido/, "o mesmo jogador entrou duas vezes");
  } },
  { id: "T13b", nome: "resultado com campo de XP reprova — o servidor não informa XP", async fn(b) {
    const [a, x] = await b.jogadores(2);
    const s = await b.servidor();
    await reprova(creditar(s, { ...janelaDaPartida(0), humanos: [{ id: a, posicao: 1 }, { id: x, posicao: 2 }], extra: { xp: 9999 } }), /campos inesperados/, "um campo de XP foi aceito");
    afirmar(await total(b.admin, a) === 0, "o XP informado vazou para o total");
  } },
  { id: "T13c", nome: "composição inconsistente reprova", async fn(b) {
    const [a, x] = await b.jogadores(2);
    const s = await b.servidor();
    await reprova(creditar(s, { ...janelaDaPartida(0), humanos: [{ id: a, posicao: 1 }, { id: x, posicao: 2 }], bots: 1 }), /composição/, "2 humanos + 1 bot foi aceito");
    const j = janelaDaPartida(0);
    await reprova(creditar(s, { iniciada: j.terminada, terminada: j.iniciada, humanos: [{ id: a, posicao: 1 }, { id: x, posicao: 2 }] }), /início/, "fim antes do início foi aceito");
  } },
  { id: "T14", nome: "authenticated não INSERE em progresso nem no ledger", async fn(b) {
    const [a] = await b.jogadores(1);
    const c = await b.como(a);
    await reprova(c.query("insert into public.progresso (player_id, xp_total) values ($1, 999999)", [a]), /permission denied|row-level security/, "o jogador inseriu o próprio progresso");
    await reprova(c.query("insert into public.xp_eventos (player_id, partida_id, motivo, posicao, xp_delta) values ($1, gen_random_uuid(), 'partida_concluida', 1, 150)", [a]), /permission denied|row-level security|foreign key/, "o jogador inseriu no ledger");
  } },
  { id: "T15", nome: "authenticated não ATUALIZA o próprio total", async fn(b) {
    const [a, x] = await b.jogadores(2);
    await creditar(await b.servidor(), { ...janelaDaPartida(0), humanos: [{ id: a, posicao: 4 }, { id: x, posicao: 1 }] });
    const c = await b.como(a);
    try { await c.query("update public.progresso set xp_total = 999999 where player_id = $1", [a]); } catch { /* recusado: ótimo */ }
    afirmar(await total(b.admin, a) === 100, "o jogador alterou o próprio xp_total");
  } },
  { id: "T16", nome: "cliente não executa creditar_partida (nem authenticated, nem anon)", async fn(b) {
    const [a, x] = await b.jogadores(2);
    for (const c of [await b.como(a), await b.anonimo()]) {
      await reprova(creditar(c, { ...janelaDaPartida(0), humanos: [{ id: a, posicao: 1 }, { id: x, posicao: 2 }] }), /permission denied/, "um cliente executou a função de crédito");
    }
    afirmar(await total(b.admin, a) === 0, "o cliente conseguiu creditar");
  } },
  { id: "T16b", nome: "king_server não escreve direto em tabela nenhuma", async fn(b) {
    const [a] = await b.jogadores(1);
    const s = await b.servidor();
    await reprova(s.query("insert into public.progresso (player_id, xp_total) values ($1, 5)", [a]), /permission denied/, "king_server escreveu direto em progresso");
    await reprova(s.query("select * from public.xp_eventos"), /permission denied/, "king_server lê o ledger direto");
    await reprova(s.query("select king_private.xp_da_regra(1::smallint, true, false, 0)"), /permission denied/, "king_server chama a regra direto");
  } },
  { id: "T17", nome: "A não lê o progresso nem o ledger de B", async fn(b) {
    const [a, x] = await b.jogadores(2);
    await creditar(await b.servidor(), { ...janelaDaPartida(0), humanos: [{ id: a, posicao: 1 }, { id: x, posicao: 2 }] });
    const c = await b.como(a);
    const p = await c.query("select player_id from public.progresso");
    const e = await c.query("select player_id from public.xp_eventos");
    afirmar(p.rows.length === 1 && p.rows[0].player_id === a, `A enxerga ${p.rows.length} linha(s) de progresso`);
    afirmar(e.rows.every((r) => r.player_id === a), "A enxerga lançamentos de B");
    const anon = await b.anonimo();
    await reprova(anon.query("select * from public.progresso"), /permission denied/, "anon lê progresso");
  } },
  { id: "T18", nome: "meu_progresso: sem linha, XP 0 e nível 1; com XP, os números certos", async fn(b) {
    const [a, x] = await b.jogadores(2);
    const zero = (await (await b.como(a)).query("select * from public.meu_progresso")).rows;
    afirmar(zero.length === 1 && zero[0].xp_total === 0 && zero[0].nivel === 1 && zero[0].xp_no_nivel === 0 && zero[0].xp_do_nivel === 100,
      `sem linha: ${JSON.stringify(zero)}`);
    await creditar(await b.servidor(), { ...janelaDaPartida(0), humanos: [{ id: a, posicao: 1 }, { id: x, posicao: 2 }] });
    const um = (await (await b.como(a)).query("select * from public.meu_progresso")).rows[0];
    afirmar(um.xp_total === 150 && um.nivel === 2 && um.xp_no_nivel === 50 && um.xp_do_nivel === 150, `com 150 XP: ${JSON.stringify(um)}`);
    const anon = await b.anonimo();
    await reprova(anon.query("select * from public.meu_progresso"), /permission denied/, "anon lê meu_progresso");
  } },
  { id: "T19", nome: "nível: bordas, tabela aprovada e varredura de 0 a 70.000", async fn(b) {
    const bordas = [[0, 1], [99, 1], [100, 2], [249, 2], [250, 3], [699, 4], [700, 5], [2699, 9], [2700, 10]];
    for (const [xp, n] of bordas) {
      const r = await b.admin.query("select public.nivel_de($1) n", [xp]);
      afirmar(r.rows[0].n === n, `nivel_de(${xp}) = ${r.rows[0].n}, esperado ${n}`);
    }
    const tabela = { 1: 0, 2: 100, 3: 250, 5: 700, 10: 2700, 20: 10450, 30: 23200, 50: 63700 };
    for (const [n, xp] of Object.entries(tabela)) {
      const r = await b.admin.query("select public.xp_para_nivel($1)::int x", [Number(n)]);
      afirmar(r.rows[0].x === xp, `xp_para_nivel(${n}) = ${r.rows[0].x}, esperado ${xp}`);
    }
    const v = await b.admin.query(`
      select count(*)::int erros from generate_series(0, 70000) as g(xp)
       where not (public.xp_para_nivel(public.nivel_de(g.xp)) <= g.xp
                  and g.xp < public.xp_para_nivel(public.nivel_de(g.xp) + 1))`);
    afirmar(v.rows[0].erros === 0, `${v.rows[0].erros} valores de XP caem no nível errado`);
  } },
  { id: "T20", nome: "soma do ledger = progresso.xp_total, para todo mundo", async fn(b) {
    const ids = await b.jogadores(5);
    const s = await b.servidor();
    for (let k = 0; k < 9; k++) {
      const quem = [ids[k % 5], ids[(k + 1) % 5], ids[(k + 2) % 5]];
      await creditar(s, { ...janelaDaPartida(k), humanos: quem.map((id, i) => ({ id, posicao: i + 1, participou: k % 4 !== i })) });
    }
    const r = await b.admin.query(`
      select count(*)::int divergentes from public.progresso g
       where g.xp_total <> (select coalesce(sum(e.xp_delta), 0) from public.xp_eventos e where e.player_id = g.player_id)`);
    afirmar(r.rows[0].divergentes === 0, `${r.rows[0].divergentes} jogador(es) com total diferente do ledger`);
  } },
  { id: "T21", nome: "servidor ↔ banco: crash DEPOIS do COMMIT e ANTES de limpar o outbox não duplica", async fn(b) {
    // Os módulos REAIS do servidor (compilados em apps/server/dist), falando com este Postgres
    // como `king_server`. Nada de dublê: o que se prova aqui é a idempotência de ponta a ponta.
    const { OutboxDeProgresso } = await import(new URL("apps/server/dist/progresso/outbox.js", RAIZ).href);
    const { repositorioPg } = await import(new URL("apps/server/dist/progresso/repositorio.js", RAIZ).href);
    const { ServicoDeProgresso } = await import(new URL("apps/server/dist/progresso/servico.js", RAIZ).href);
    const [a, x] = await b.jogadores(2);
    const dirOutbox = mkdtempSync(join(tmpdir(), "king-outbox-real-"));
    const pool = new pg.Pool({ host: "127.0.0.1", port: PORTA, database: b.nome, user: "king_server", password: SENHA_SERVIDOR, max: 2 });
    const repo = repositorioPg({ pool });
    const semEspera = { esperas: [0], esperar: async () => {}, log: () => {} };
    try {
      const j = janelaDaPartida(0);
      const partida = {
        partidaId: randomUUID(), iniciadaEm: j.iniciada, terminadaEm: j.terminada,
        posicoes: { 0: 1, 1: 2, 2: 3, 3: 4 },
        assentos: [
          { seat: 0, playerId: a, bot: false, permanente: true, conectado: true, jogadasTotais: 30, jogadasProprias: 30 },
          { seat: 1, playerId: "bot:1", bot: true, permanente: false, conectado: true, jogadasTotais: 30, jogadasProprias: 0 },
          { seat: 2, playerId: x, bot: false, permanente: true, conectado: true, jogadasTotais: 30, jogadasProprias: 18 },
          { seat: 3, playerId: "bot:3", bot: true, permanente: false, conectado: true, jogadasTotais: 30, jogadasProprias: 0 },
        ],
      };
      // 1ª vida: o COMMIT acontece e o processo "morre" antes de remover a pendência
      class OutboxQueMorre extends OutboxDeProgresso { remover() { throw new Error("o processo morreu aqui"); } }
      const primeira = new ServicoDeProgresso(new OutboxQueMorre(dirOutbox), repo, semEspera);
      afirmar((await primeira.iniciar()).estado === "closed", "a sonda do boot não fechou o disjuntor");
      primeira.partidaEncerrada(partida);
      await primeira.ocioso();
      afirmar(await total(b.admin, a) === 150 && await total(b.admin, x) === 115, "a primeira vida não creditou (x participou com 18/30 = 60%)");
      afirmar(new OutboxDeProgresso(dirOutbox).pendentes().validas.length === 1, "a pendência deveria ter sobrado no outbox");
      // 2ª vida: boot — UMA sonda, closed, e reprocessa a MESMA partida
      const { estado, balanco } = await new ServicoDeProgresso(new OutboxDeProgresso(dirOutbox), repo, semEspera).iniciar();
      afirmar(estado === "closed" && balanco?.entregues === 1 && balanco?.pendentes === 0, `boot: ${estado} ${JSON.stringify(balanco)}`);
      afirmar(await total(b.admin, a) === 150 && await total(b.admin, x) === 115, "o reprocessamento somou de novo");
      const n = await b.admin.query("select count(*)::int n from public.xp_eventos where partida_id = $1", [partida.partidaId]);
      afirmar(n.rows[0].n === 2, "o ledger duplicou no reprocessamento");
      afirmar(new OutboxDeProgresso(dirOutbox).pendentes().validas.length === 0, "a pendência não saiu do outbox depois de confirmada");
    } finally {
      await repo.encerrar().catch(() => {});
      rmSync(dirOutbox, { recursive: true, force: true });
    }
  } },
  { id: "T22", nome: "a credencial da ferramenta (scripts/lib/scram.mjs) autentica por SCRAM num Postgres de verdade", async fn(b) {
    // A suíte sobe com `scram-sha-256`: o login abaixo é a troca SCRAM completa — o servidor confere
    // a prova do cliente pela StoredKey e assina com a ServerKey, que o cliente confere.
    const papel = `t22_${randomBytes(4).toString("hex")}`;
    const senha = gerarSenha();
    const verificador = verificadorScram(senha);
    afirmar(validarVerificador(verificador), "a ferramenta gerou verificador inválido");
    await b.admin.query(`create role ${papel} login password '${verificador}'`);
    try {
      const guardado = await b.admin.query("select rolpassword = $1 as igual from pg_authid where rolname = $2", [verificador, papel]);
      afirmar(guardado.rows[0].igual, "o Postgres não guardou o verificador como veio — tratou como senha em texto");
      const c = await conectar(b.nome, papel, senha);
      const quem = (await c.query("select current_user as u")).rows[0].u;
      await c.end();
      afirmar(quem === papel, "o login com a senha certa não entrou como o papel");
      let codigo = null;
      try { const e = await conectar(b.nome, papel, `${senha}x`); await e.end(); } catch (e) { codigo = e.code; }
      afirmar(codigo === "28P01", `senha errada deveria dar 28P01, deu ${codigo}`);
      // O INSTRUMENTO: a troca é SCRAM mesmo? Com `password`, o servidor só confere a ServerKey. Uma
      // StoredKey adulterada (ServerKey intacta) SÓ é recusada numa troca SCRAM de verdade.
      const metodos = await b.admin.query("select distinct auth_method from pg_hba_file_rules where type = 'host'");
      afirmar(metodos.rows.length === 1 && metodos.rows[0].auth_method === "scram-sha-256",
        `pg_hba não está em scram-sha-256: ${JSON.stringify(metodos.rows)}`);
      const [, iter, sal, stored, server] = /^SCRAM-SHA-256\$(\d+):([^$]+)\$([^:]+):(.+)$/.exec(verificador);
      const adulterada = Buffer.from(stored, "base64");
      adulterada[0] ^= 0xff;
      await b.admin.query(`alter role ${papel} password 'SCRAM-SHA-256$${iter}:${sal}$${adulterada.toString("base64")}:${server}'`);
      let recusada = null;
      try { const e = await conectar(b.nome, papel, senha); await e.end(); } catch (e) { recusada = e.code; }
      afirmar(recusada === "28P01", `StoredKey adulterada deveria ser recusada (28P01), deu ${recusada} — a troca não é SCRAM`);
    } finally {
      await b.admin.query(`drop role if exists ${papel}`);
    }
  } },
  { id: "T23", nome: "a sonda da ativação com 28P01 DE VERDADE: uma confirmação, e acabou", async fn(b) {
    // A sonda REAL (apps/server/dist/progresso/sonda.js) contra este Postgres. Só o TLS fica de fora
    // (o Postgres embutido não tem certificado); parser, repositório e lógica de sonda são os mesmos.
    const { sondarProgresso } = await import(new URL("apps/server/dist/progresso/sonda.js", RAIZ).href);
    const { repositorioPg } = await import(new URL("apps/server/dist/progresso/repositorio.js", RAIZ).href);
    const papel = `t23_${randomBytes(4).toString("hex")}`;
    const [certa, velha] = [gerarSenha(), gerarSenha()];
    const dir = mkdtempSync(join(tmpdir(), "king-t23-"));
    const arquivo = join(dir, "progress.env.pendente");
    writeFileSync(arquivo, [
      "KING_PROGRESS_MODE=database",
      `KING_PROGRESS_DATABASE_URL=postgresql://${papel}:${certa}@127.0.0.1:${PORTA}/${b.nome}`,
      `KING_PROGRESS_SSL_ROOT_CERT=${fileURLToPath(new URL("scripts/ops/fixtures/ca-teste.pem", RAIZ))}`,
    ].join("\n"));
    const semTls = ({ url }) => repositorioPg({ pool: new pg.Pool({ connectionString: url, max: 1 }) });
    const agendados = [];
    const agendar = (fn, ms) => { agendados.push({ fn, ms }); };
    const ate = async (cond) => { for (let i = 0; i < 1000 && !cond(); i++) await new Promise((r) => setTimeout(r, 10)); afirmar(cond(), "a sonda não chegou ao ponto esperado"); };
    const trocar = (senha) => b.admin.query(`alter role ${papel} password '${verificadorScram(senha)}'`);
    await b.admin.query(`create role ${papel} login password '${verificadorScram(certa)}'`);
    try {
      // (a) credencial certa: closed de primeira
      const a = await sondarProgresso({ arquivo, criarRepositorio: semTls, agendar });
      afirmar(a.desfecho === "closed" && a.tentativas === 1 && agendados.length === 0, `certa: ${JSON.stringify(a)}`);
      // (b) O CASO DO POOLER: o banco ainda recusa (senha velha); a confirmação chega DEPOIS da troca
      await trocar(velha);
      const pb = sondarProgresso({ arquivo, criarRepositorio: semTls, agendar });
      await ate(() => agendados.length === 1);
      afirmar(agendados[0].ms === 30_000, `confirmação agendada para ${agendados[0].ms} ms`);
      await trocar(certa);
      agendados.shift().fn();
      const rb = await pb;
      afirmar(rb.desfecho === "closed" && rb.tentativas === 2 && rb.codigos.join(",") === "28P01/autenticacao,ok", `pooler: ${JSON.stringify(rb)}`);
      // (c) senha errada de verdade: 28P01, confirmação 28P01, open_auth — e NENHUMA terceira
      await trocar(velha);
      const pc = sondarProgresso({ arquivo, criarRepositorio: semTls, agendar });
      await ate(() => agendados.length === 1);
      agendados.shift().fn();
      const rc = await pc;
      afirmar(rc.desfecho === "open_auth" && rc.tentativas === 2 && rc.saida === 10 && agendados.length === 0, `errada: ${JSON.stringify(rc)}`);
    } finally {
      await b.admin.query(`drop role if exists ${papel}`);
      rmSync(dir, { recursive: true, force: true });
    }
  } },

  // ═════════════════════ SEQUÊNCIA (Fase 6A) — relógio controlado ═════════════════════
  // Os instantes são fixos (março de 2026, fuso explícito) e as conclusões não dependem de que
  // horas são agora. A única exceção é o S13, que prova a view com o relógio do próprio banco.

  { id: "S1", nome: "sequência A — primeira qualificação: 1, recorde 1, e a partida que qualificou", async fn(b) {
    const [a, x] = await b.jogadores(2);
    const s = await b.servidor();
    const { partida } = await creditar(s, { ...terminandoEm("2026-03-10T15:00:00-03:00"), humanos: dupla(a, x) });
    const q = await sequencia(b.admin, a);
    afirmar(q.atual === 1 && q.recorde === 1 && q.dia === "2026-03-10" && q.partida === partida, `A: ${JSON.stringify(q)}`);
    const qx = await sequencia(b.admin, x);
    afirmar(qx.atual === 1 && qx.partida === partida, `o 2º colocado (130 XP) também qualifica o dia: ${JSON.stringify(qx)}`);
  } },
  { id: "S2", nome: "sequência B — 2ª partida no MESMO dia: XP normal, sequência igual, a 1ª continua sendo a que qualificou", async fn(b) {
    const [a, x] = await b.jogadores(2);
    const s = await b.servidor();
    const p1 = await creditar(s, { ...terminandoEm("2026-03-10T15:00:00-03:00"), humanos: dupla(a, x) });
    const p2 = await creditar(s, { ...terminandoEm("2026-03-10T21:30:00-03:00"), humanos: dupla(a, x) });
    afirmar(xpDe(p2.linhas, a) === 150 && await total(b.admin, a) === 300, "a 2ª partida do dia deveria render XP normalmente");
    const q = await sequencia(b.admin, a);
    afirmar(q.atual === 1 && q.recorde === 1 && q.dia === "2026-03-10", `2 partidas no dia 10 deram sequência ${q.atual}`);
    afirmar(q.partida === p1.partida, "a 2ª partida do dia tomou o lugar da que qualificou — o Placar dela fingiria um avanço");
  } },
  { id: "S3", nome: "sequência C/D — dia seguinte: 2; o outro dia seguinte: 3", async fn(b) {
    const [a, x] = await b.jogadores(2);
    const s = await b.servidor();
    const esperado = [["2026-03-10", 1], ["2026-03-11", 2], ["2026-03-12", 3]];
    for (const [dia, n] of esperado) {
      const { partida } = await creditar(s, { ...terminandoEm(`${dia}T19:00:00-03:00`), humanos: dupla(a, x) });
      const q = await sequencia(b.admin, a);
      afirmar(q.atual === n && q.recorde === n && q.dia === dia && q.partida === partida, `em ${dia}: ${JSON.stringify(q)}, esperado ${n}`);
    }
  } },
  { id: "S4", nome: "sequência E/F — um dia sem jogar: volta a 1; o recorde fica, e só cresce quando é superado", async fn(b) {
    const [a, x] = await b.jogadores(2);
    const s = await b.servidor();
    const passos = [["10", 1, 1], ["11", 2, 2], ["12", 3, 3], /* 13: não jogou */ ["14", 1, 3], ["15", 2, 3], ["16", 3, 3], ["17", 4, 4]];
    for (const [dia, atual, recorde] of passos) {
      await creditar(s, { ...terminandoEm(`2026-03-${dia}T12:00:00-03:00`), humanos: dupla(a, x) });
      const q = await sequencia(b.admin, a);
      afirmar(q.atual === atual && q.recorde === recorde, `dia ${dia}: atual ${q.atual} recorde ${q.recorde}, esperado ${atual}/${recorde}`);
    }
  } },
  { id: "S5", nome: "sequência G — virada 23:59 → 00:00 em São Paulo conta como dia seguinte", async fn(b) {
    const [a, x] = await b.jogadores(2);
    const s = await b.servidor();
    await creditar(s, { ...terminandoEm("2026-03-10T23:59:00-03:00", 19), humanos: dupla(a, x) });
    const { partida, linhas } = await creditar(s, {
      iniciada: new Date("2026-03-10T23:59:30-03:00"), terminada: new Date("2026-03-11T00:00:30-03:00"), humanos: dupla(a, x) });
    afirmar(xpDe(linhas, a) === 150, "a partida da virada deveria render XP (não se sobrepõe à anterior)");
    const q = await sequencia(b.admin, a);
    afirmar(q.atual === 2 && q.dia === "2026-03-11" && q.partida === partida, `23:59 → 00:00:30 deu ${JSON.stringify(q)}`);
  } },
  { id: "S6", nome: "sequência H — 02:30 UTC ainda é o dia ANTERIOR em São Paulo", async fn(b) {
    const [a, x] = await b.jogadores(2);
    const s = await b.servidor();
    const p1 = await creditar(s, { ...terminandoEm("2026-03-11T12:00:00-03:00"), humanos: dupla(a, x) });
    // 2026-03-12T02:30Z = 11/03 23:30 em São Paulo: MESMO dia da anterior
    await creditar(s, { ...terminandoEm("2026-03-12T02:30:00Z"), humanos: dupla(a, x) });
    let q = await sequencia(b.admin, a);
    afirmar(q.atual === 1 && q.dia === "2026-03-11" && q.partida === p1.partida, `02:30 UTC virou dia novo: ${JSON.stringify(q)}`);
    // 2026-03-12T03:30Z = 12/03 00:30 em São Paulo: agora sim, dia seguinte
    await creditar(s, { ...terminandoEm("2026-03-12T03:30:00Z"), humanos: dupla(a, x) });
    q = await sequencia(b.admin, a);
    afirmar(q.atual === 2 && q.dia === "2026-03-12", `03:30 UTC (00:30 SP) deveria ser o dia 12: ${JSON.stringify(q)}`);
  } },
  { id: "S7", nome: "sequência I — o mesmo crédito repetido (mesma conexão e outra instância) não mexe em XP nem em sequência", async fn(b) {
    const [a, x] = await b.jogadores(2);
    const s = await b.servidor();
    const args = { partida: randomUUID(), ...terminandoEm("2026-03-10T15:00:00-03:00"), humanos: dupla(a, x) };
    await creditar(s, args);
    const antes = await sequencia(b.admin, a);
    for (const c of [s, s, await b.servidor()]) {
      const r = await creditar(c, args);
      afirmar(r.linhas.length === 2 && r.linhas.every((l) => l.novo === false), `o reenvio deveria devolver o que já existe: ${JSON.stringify(r.linhas)}`);
    }
    afirmar(await total(b.admin, a) === 150, `o reenvio somou XP: ${await total(b.admin, a)}`);
    const n = await b.admin.query("select count(*)::int n from public.xp_eventos where partida_id = $1", [args.partida]);
    afirmar(n.rows[0].n === 2, "o ledger duplicou");
    afirmar(JSON.stringify(await sequencia(b.admin, a)) === JSON.stringify(antes), "o reenvio mexeu na sequência");
    await creditar(s, { ...terminandoEm("2026-03-11T15:00:00-03:00"), humanos: dupla(a, x) });
    afirmar((await sequencia(b.admin, a)).atual === 2, "depois dos reenvios, o dia seguinte deveria dar 2");
  } },
  { id: "S8", nome: "sequência J — retry do outbox (crash DEPOIS do COMMIT): XP e sequência não contam duas vezes", async fn(b) {
    // Módulos REAIS do servidor (apps/server/dist), como no T21.
    const { OutboxDeProgresso } = await import(new URL("apps/server/dist/progresso/outbox.js", RAIZ).href);
    const { repositorioPg } = await import(new URL("apps/server/dist/progresso/repositorio.js", RAIZ).href);
    const { ServicoDeProgresso } = await import(new URL("apps/server/dist/progresso/servico.js", RAIZ).href);
    const [a, x] = await b.jogadores(2);
    const dirOutbox = mkdtempSync(join(tmpdir(), "king-outbox-seq-"));
    const pool = new pg.Pool({ host: "127.0.0.1", port: PORTA, database: b.nome, user: "king_server", password: SENHA_SERVIDOR, max: 2 });
    const repo = repositorioPg({ pool });
    const semEspera = { esperas: [0], esperar: async () => {}, log: () => {} };
    const partidaEm = (iso) => {
      const j = terminandoEm(iso);
      return {
        partidaId: randomUUID(), iniciadaEm: j.iniciada, terminadaEm: j.terminada, posicoes: { 0: 1, 1: 2, 2: 3, 3: 4 },
        assentos: [
          { seat: 0, playerId: a, bot: false, permanente: true, conectado: true, jogadasTotais: 30, jogadasProprias: 30 },
          { seat: 1, playerId: "bot:1", bot: true, permanente: false, conectado: true, jogadasTotais: 30, jogadasProprias: 0 },
          { seat: 2, playerId: x, bot: false, permanente: true, conectado: true, jogadasTotais: 30, jogadasProprias: 30 },
          { seat: 3, playerId: "bot:3", bot: true, permanente: false, conectado: true, jogadasTotais: 30, jogadasProprias: 0 },
        ],
      };
    };
    try {
      class OutboxQueMorre extends OutboxDeProgresso { remover() { throw new Error("o processo morreu aqui"); } }
      const primeira = new ServicoDeProgresso(new OutboxQueMorre(dirOutbox), repo, semEspera);
      afirmar((await primeira.iniciar()).estado === "closed", "a sonda do boot não fechou o disjuntor");
      const p1 = partidaEm("2026-03-10T15:00:00-03:00");
      primeira.partidaEncerrada(p1);
      await primeira.ocioso();
      const depoisDaPrimeira = await sequencia(b.admin, a);
      afirmar(depoisDaPrimeira.atual === 1 && depoisDaPrimeira.partida === p1.partidaId, `1ª vida: ${JSON.stringify(depoisDaPrimeira)}`);
      afirmar(new OutboxDeProgresso(dirOutbox).pendentes().validas.length === 1, "a pendência deveria ter sobrado no outbox");
      // 2ª vida: o boot reprocessa a MESMA partida
      const { balanco } = await new ServicoDeProgresso(new OutboxDeProgresso(dirOutbox), repo, semEspera).iniciar();
      afirmar(balanco?.entregues === 1 && balanco?.pendentes === 0, `boot: ${JSON.stringify(balanco)}`);
      afirmar(await total(b.admin, a) === 150, `o reprocessamento somou XP: ${await total(b.admin, a)}`);
      afirmar(JSON.stringify(await sequencia(b.admin, a)) === JSON.stringify(depoisDaPrimeira), "o reprocessamento mexeu na sequência");
      // 3ª vida: a partida do dia seguinte, entregue normalmente
      const terceira = new ServicoDeProgresso(new OutboxDeProgresso(dirOutbox), repo, semEspera);
      await terceira.iniciar();
      terceira.partidaEncerrada(partidaEm("2026-03-11T15:00:00-03:00"));
      await terceira.ocioso();
      const q = await sequencia(b.admin, a);
      afirmar(q.atual === 2 && q.recorde === 2 && await total(b.admin, a) === 300, `dia seguinte depois do retry: ${JSON.stringify(q)}`);
    } finally {
      await repo.encerrar().catch(() => {});
      rmSync(dirOutbox, { recursive: true, force: true });
    }
  } },
  { id: "S9", nome: "sequência — crédito ATRASADO (outbox fora de ordem) entra no dia certo", async fn(b) {
    const [a, x] = await b.jogadores(2);
    const s = await b.servidor();
    const p12 = await creditar(s, { ...terminandoEm("2026-03-12T15:00:00-03:00"), humanos: dupla(a, x) });
    await creditar(s, { ...terminandoEm("2026-03-10T15:00:00-03:00"), humanos: dupla(a, x) });
    let q = await sequencia(b.admin, a);
    afirmar(q.atual === 1 && q.recorde === 1 && q.dia === "2026-03-12" && q.partida === p12.partida, `10 e 12 (buraco no 11): ${JSON.stringify(q)}`);
    await creditar(s, { ...terminandoEm("2026-03-11T15:00:00-03:00"), humanos: dupla(a, x) }); // chegou por último
    q = await sequencia(b.admin, a);
    afirmar(q.atual === 3 && q.recorde === 3 && q.dia === "2026-03-12" && q.partida === p12.partida, `o dia 11 atrasado deveria fechar 10-11-12: ${JSON.stringify(q)}`);
  } },
  { id: "S10", nome: "elegibilidade — partida sem XP (abandono / participação insuficiente) não qualifica o dia", async fn(b) {
    const [a, x] = await b.jogadores(2);
    const s = await b.servidor();
    // `participou: false` é como o servidor entrega abandono E participação insuficiente (<60%)
    const fora = (dia) => creditar(s, { ...terminandoEm(`2026-03-${dia}T15:00:00-03:00`), humanos: [{ id: a, posicao: 1, participou: false }, { id: x, posicao: 2 }] });
    const dentro = (dia) => creditar(s, { ...terminandoEm(`2026-03-${dia}T15:00:00-03:00`), humanos: dupla(a, x) });
    await fora("10");
    let q = await sequencia(b.admin, a);
    afirmar(q.atual === 0 && q.recorde === 0 && q.dia === null && q.partida === null, `0 XP qualificou o dia: ${JSON.stringify(q)}`);
    afirmar((await sequencia(b.admin, x)).atual === 1, "quem jogou de verdade na mesma mesa qualifica");
    await dentro("11");
    await fora("12");
    q = await sequencia(b.admin, a);
    afirmar(q.atual === 1 && q.dia === "2026-03-11", `o dia 12 sem XP mexeu na sequência: ${JSON.stringify(q)}`);
    await dentro("13");
    q = await sequencia(b.admin, a);
    afirmar(q.atual === 1 && q.recorde === 1, `o dia 12 sem XP deveria ser buraco: ${JSON.stringify(q)}`);
  } },
  { id: "S10b", nome: "elegibilidade — partida local/solo (1 humano + bots) e bot não chegam ao crédito nem à sequência", async fn(b) {
    const [a] = await b.jogadores(1);
    const s = await b.servidor();
    await reprova(creditar(s, { ...terminandoEm("2026-03-10T15:00:00-03:00"), humanos: [{ id: a, posicao: 1 }], bots: 3 }), /composição/, "uma partida solo (1 humano + 3 bots) foi creditada");
    await reprova(creditar(s, { ...terminandoEm("2026-03-10T16:00:00-03:00"), humanos: [{ id: a, posicao: 1 }, { id: "bot:1", posicao: 2 }] }), /player_id inválido/, "um bot entrou no crédito");
    const q = await sequencia(b.admin, a);
    afirmar(q.atual === 0 && q.recorde === 0 && await total(b.admin, a) === 0, `solo/bot deixou rastro: ${JSON.stringify(q)}`);
  } },
  { id: "S11", nome: "concorrência — duas partidas simultâneas do mesmo jogador: o dia conta uma vez; dias seguidos somam", async fn(b) {
    const [a, w, x, y, z, v] = await b.jogadores(6);
    const [s0, s1, s2] = [await b.servidor(), await b.servidor(), await b.servidor()];
    await creditar(s0, { ...terminandoEm("2026-03-09T15:00:00-03:00"), humanos: dupla(a, w) }); // A já tem linha (caso difícil do T4)
    await corridaSobATrava(b, a, [
      [s1, { ...terminandoEm("2026-03-10T15:00:00-03:00"), humanos: dupla(a, x) }],
      [s2, { ...terminandoEm("2026-03-10T18:00:00-03:00"), humanos: dupla(a, y) }],
    ]);
    let q = await sequencia(b.admin, a);
    const primeira = (await b.admin.query(
      "select e.partida_id from public.xp_eventos e join king_private.partidas p on p.id = e.partida_id where e.player_id = $1 and p.terminada_em >= '2026-03-10T00:00:00-03:00' order by e.id limit 1", [a])).rows[0].partida_id;
    afirmar(q.atual === 2 && q.recorde === 2 && q.dia === "2026-03-10" && q.partida === primeira, `duas simultâneas no dia 10: ${JSON.stringify(q)}`);
    await corridaSobATrava(b, a, [
      [s1, { ...terminandoEm("2026-03-11T15:00:00-03:00"), humanos: dupla(a, z) }],
      [s2, { ...terminandoEm("2026-03-12T15:00:00-03:00"), humanos: dupla(a, v) }],
    ]);
    q = await sequencia(b.admin, a);
    afirmar(q.atual === 4 && q.recorde === 4 && q.dia === "2026-03-12", `dias 11 e 12 simultâneos: ${JSON.stringify(q)}`);
  } },
  { id: "S12", nome: "valor EFETIVO com relógio fixo: viva até o fim de ontem, quebrada no primeiro segundo de anteontem, em SP", async fn(b) {
    const [a] = await b.jogadores(1);
    const c = await b.como(a); // roda como o JOGADOR: é assim que a view as chama
    const casos = [
      [3, "2026-03-11", "2026-03-11T15:00:00-03:00", 3],  // qualificou hoje
      [3, "2026-03-11", "2026-03-12T15:00:00-03:00", 3],  // qualificou ontem: viva, esperando hoje
      [3, "2026-03-11", "2026-03-12T23:59:59-03:00", 3],  // último segundo de "ontem"
      [3, "2026-03-11", "2026-03-13T00:00:00-03:00", 0],  // virou o dia sem jogar: quebrou
      [3, "2026-03-11", "2026-03-20T12:00:00-03:00", 0],  // semanas depois
      [3, "2026-03-11", "2026-03-13T02:30:00Z", 3],       // 02:30 UTC do dia 13 = 23:30 do dia 12 em SP
      [0, null, "2026-03-11T15:00:00-03:00", 0],          // nunca qualificou
    ];
    for (const [atual, dia, agora, esperado] of casos) {
      const r = (await c.query("select public.sequencia_efetiva($1, $2::date, $3::timestamptz) as v", [atual, dia, agora])).rows[0].v;
      afirmar(r === esperado, `efetiva(${atual}, ${dia}, ${agora}) = ${r}, esperado ${esperado}`);
    }
    const hoje = [
      ["2026-03-11", "2026-03-11T00:00:00-03:00", true],
      ["2026-03-11", "2026-03-11T23:59:59-03:00", true],
      ["2026-03-11", "2026-03-12T00:00:00-03:00", false],
      ["2026-03-11", "2026-03-12T01:00:00Z", true],       // 22:00 do dia 11 em SP
      [null, "2026-03-11T12:00:00-03:00", false],
    ];
    for (const [dia, agora, esperado] of hoje) {
      const r = (await c.query("select public.sequencia_qualificada_hoje($1::date, $2::timestamptz) as v", [dia, agora])).rows[0].v;
      afirmar(r === esperado, `qualificada_hoje(${dia}, ${agora}) = ${r}, esperado ${esperado}`);
    }
  } },
  { id: "S13", nome: "meu_progresso com o relógio DO BANCO: efetiva, recorde, hoje, último dia e partida; colunas antigas intactas", async fn(b) {
    const [a, x, c, y, d] = await b.jogadores(5);
    const s = await b.servidor();
    for (const dia of ["10", "11", "12"]) await creditar(s, { ...terminandoEm(`2026-03-${dia}T15:00:00-03:00`), humanos: dupla(c, y) });
    const fim = new Date(Date.now() - 1000);
    const { partida } = await creditar(s, { iniciada: new Date(fim.getTime() - 10 * 60_000), terminada: fim, humanos: dupla(a, x) });
    const ler = async (id) => (await (await b.como(id)).query(
      "select sequencia_atual, sequencia_recorde, sequencia_hoje, sequencia_ultimo_dia::text as dia, sequencia_partida from public.meu_progresso")).rows[0];
    const va = await ler(a);
    afirmar(va.sequencia_atual === 1 && va.sequencia_recorde === 1 && va.dia === diaSP(fim) && va.sequencia_partida === partida, `quem acabou de jogar: ${JSON.stringify(va)}`);
    if (diaSP(fim) === diaSP(new Date())) afirmar(va.sequencia_hoje === true, "jogou hoje e a view diz que não");
    const vc = await ler(c);
    afirmar(vc.sequencia_atual === 0 && vc.sequencia_recorde === 3 && vc.sequencia_hoje === false && vc.dia === "2026-03-12",
      `corrida de março vista hoje deveria estar QUEBRADA (0), com recorde 3: ${JSON.stringify(vc)}`);
    afirmar((await sequencia(b.admin, c)).atual === 3, "o retrato guardado é o da corrida (3); quem zera é a leitura efetiva");
    const vd = await ler(d);
    afirmar(vd.sequencia_atual === 0 && vd.sequencia_recorde === 0 && vd.sequencia_hoje === false && vd.dia === null && vd.sequencia_partida === null,
      `nunca jogou online: ${JSON.stringify(vd)}`);
    const cols = (await b.admin.query(
      "select column_name from information_schema.columns where table_schema = 'public' and table_name = 'meu_progresso' order by ordinal_position")).rows.map((r) => r.column_name);
    afirmar(cols.join(",") === "player_id,xp_total,nivel,xp_no_nivel,xp_do_nivel,sequencia_atual,sequencia_recorde,sequencia_hoje,sequencia_ultimo_dia,sequencia_partida",
      `colunas de meu_progresso: ${cols.join(",")}`);
  } },
  { id: "S14", nome: "sequência gravada = ORÁCULO independente, para todo mundo (60 partidas, 6 jogadores, chegada fora de ordem)", async fn(b) {
    const ids = await b.jogadores(6);
    const s = await b.servidor();
    const rnd = mulberry32(0x6a);
    for (let k = 0; k < 60; k++) {
      const mesa = [...ids];
      for (let i = mesa.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [mesa[i], mesa[j]] = [mesa[j], mesa[i]]; }
      const n = 2 + Math.floor(rnd() * 3);
      const dia = 1 + Math.floor(rnd() * 24), hora = Math.floor(rnd() * 24), minuto = Math.floor(rnd() * 50);
      const fim = new Date(Date.UTC(2026, 2, dia, hora + 3, minuto)); // hora de SP = UTC−3; 21h–23h já é o dia seguinte em UTC
      await creditar(s, { iniciada: new Date(fim.getTime() - 8 * 60_000), terminada: fim,
        humanos: mesa.slice(0, n).map((id, i) => ({ id, posicao: i + 1, participou: rnd() < 0.85 })) });
    }
    const ev = (await b.admin.query(
      "select e.id::text as id, e.player_id, e.partida_id, e.xp_delta, q.terminada_em from public.xp_eventos e join king_private.partidas q on q.id = e.partida_id")).rows;
    let buracos = 0, maior = 0, zeros = 0;
    for (const id of ids) {
      const meus = ev.filter((e) => e.player_id === id).map((e) => ({ id: Number(e.id), partida: e.partida_id, dia: diaSP(e.terminada_em), xp: e.xp_delta }));
      const esperado = oraculo(meus);
      const real = await sequencia(b.admin, id);
      afirmar(JSON.stringify(real) === JSON.stringify(esperado), `${id.slice(0, 8)}: gravado ${JSON.stringify(real)} ≠ oráculo ${JSON.stringify(esperado)}`);
      if (esperado.atual < esperado.recorde) buracos++;
      maior = Math.max(maior, esperado.recorde);
      zeros += meus.filter((e) => e.xp === 0).length;
    }
    // o instrumento: o sorteio precisa ter produzido os casos que importam
    afirmar(buracos > 0 && maior >= 3 && zeros > 0, `sorteio pobre demais: buracos=${buracos} maior=${maior} zeros=${zeros}`);
  } },
  { id: "S15", nome: "segurança — ninguém escreve a sequência; funções com search_path vazio, dono dedicado e EXECUTE mínimo", async fn(b) {
    const [a, x] = await b.jogadores(2);
    const s = await b.servidor();
    await creditar(s, { ...terminandoEm("2026-03-10T15:00:00-03:00"), humanos: dupla(a, x) });
    const c = await b.como(a);
    try { await c.query("update public.progresso set sequencia_atual = 99, sequencia_recorde = 99 where player_id = $1", [a]); } catch { /* recusado: ótimo */ }
    afirmar((await sequencia(b.admin, a)).atual === 1, "o jogador alterou a própria sequência");
    await reprova(c.query("select * from king_private.sequencia_de($1)", [a]), /permission denied/, "o jogador chamou o cálculo do ledger");
    await reprova(s.query("select * from king_private.sequencia_de($1)", [a]), /permission denied/, "king_server chamou o cálculo do ledger");
    await reprova(s.query("update public.progresso set sequencia_atual = 9"), /permission denied/, "king_server escreveu a sequência direto");
    const funcs = ["public.dia_de_sao_paulo(timestamptz)", "public.sequencia_efetiva(integer, date, timestamptz)",
      "public.sequencia_qualificada_hoje(date, timestamptz)", "king_private.sequencia_de(uuid)", "king_private.sequencia_apos_lancamento()",
      "king_private.sequencia_inicio_imutavel()"];
    for (const f of funcs) {
      const { rows: [r] } = await b.admin.query(
        "select pg_get_userbyid(p.proowner) as dono, p.prosecdef, p.proconfig, p.proacl is not null as acl_explicita, " +
        "exists (select 1 from aclexplode(p.proacl) a where a.grantee = 0) as publico, " +
        "has_function_privilege('anon', p.oid, 'execute') as anon, has_function_privilege('king_server', p.oid, 'execute') as servidor, " +
        "has_function_privilege('authenticated', p.oid, 'execute') as autenticado " +
        "from pg_proc p where p.oid = $1::regprocedure", [f]);
      afirmar(r.dono === "king_progress_owner", `${f}: dono ${r.dono}`);
      afirmar(r.prosecdef === false, `${f}: SECURITY DEFINER sem necessidade`);
      afirmar(JSON.stringify(r.proconfig) === JSON.stringify(['search_path=""']), `${f}: search_path ${JSON.stringify(r.proconfig)}`);
      afirmar(r.acl_explicita && !r.publico && !r.anon && !r.servidor, `${f}: EXECUTE aberto demais ${JSON.stringify(r)}`);
      afirmar(r.autenticado === f.startsWith("public."), `${f}: authenticated ${r.autenticado ? "PODE" : "não pode"} executar`);
    }
    const t = await b.admin.query("select tgenabled from pg_trigger where tgname = 'xp_eventos_sequencia' and tgrelid = 'public.xp_eventos'::regclass");
    afirmar(t.rows.length === 1 && t.rows[0].tgenabled === "O", "o gatilho da sequência não está ativo");
    const cred = await b.admin.query("select has_function_privilege('king_server', 'king_private.creditar_partida(uuid, timestamptz, timestamptz, smallint, smallint, jsonb)', 'execute') as ok");
    afirmar(cred.rows[0].ok, "a migração tirou do servidor a única porta que ele tinha");
    // o MARCO do rollout: privado, com RLS, do dono dedicado, sem acesso para ninguém da API
    const { rows: [mk] } = await b.admin.query(
      "select pg_get_userbyid(c.relowner) as dono, c.relrowsecurity as rls, " +
      "(select bool_or(has_table_privilege(r, 'king_private.sequencia_inicio', p)) from unnest(array['anon','authenticated','service_role','king_server']) as r, " +
      "unnest(array['SELECT','INSERT','UPDATE','DELETE']) as p) as alguem " +
      "from pg_class c where c.oid = 'king_private.sequencia_inicio'::regclass");
    afirmar(mk.dono === "king_progress_owner" && mk.rls === true && mk.alguem === false, `marco do rollout exposto: ${JSON.stringify(mk)}`);
    for (const f of funcs) {
      const r = await b.admin.query("select has_function_privilege('service_role', $1::regprocedure, 'execute') as ok", [f]);
      afirmar(!r.rows[0].ok, `service_role executa ${f}`);
    }
  } },
  // ═══════════════ SEM BACKFILL HISTÓRICO (correção final da 6A) ═══════════════
  // S16/S17 aplicam a migração DE VERDADE — relógio real, marco real — sobre o banco de Production
  // de hoje, que já tem XP. Nada anterior ao rollout pode virar sequência.

  { id: "S16", semSequencia: true, nome: "SEM BACKFILL — sobre banco COM XP histórico: todos zerados; o 1º crédito elegível dá 1; nada pré-rollout entra (nem com a VPS adiantada)", async fn(b, ctx) {
    const [a, x, y, z, w, v, u, r1, r2] = await b.jogadores(9);
    const s = await b.servidor();
    // A. O HISTÓRICO, antes da migração: A e X jogaram nos 3 dias anteriores e hoje mais cedo. Se o
    //    histórico entrasse, o 1º crédito de depois daria 4 ou 5 — nunca 1.
    const hoje = diaSP(new Date());
    for (const k of [3, 2, 1]) await creditar(s, { ...terminandoEm(`${diaMenos(hoje, k)}T12:00:00-03:00`), humanos: dupla(a, x) });
    const cedo = new Date(Date.now() - 2 * 3_600_000);
    await creditar(s, { iniciada: new Date(cedo.getTime() - 10 * 60_000), terminada: cedo, humanos: dupla(a, x) });
    // Z e W: XP lançado ANTES da migração, de partida com início e fim marcados à frente (VPS
    //    adiantada; o crédito aceita fim até 5 min no futuro). Só o id do marco a barra.
    await creditar(s, { iniciada: new Date(Date.now() + 60_000), terminada: new Date(Date.now() + 4 * 60_000), humanos: dupla(z, w) });
    const antes = await resumoDoLedger(b.admin);
    const xpAntes = { a: await total(b.admin, a), z: await total(b.admin, z) };

    // B. a migração, como o Tito a aplicaria, com o relógio real
    await b.admin.query(ctx.sequencia);

    // C. todo mundo zerado — retrato e leitura. É AQUI que um backfill tem de ser pego.
    afirmar(await naoZerados(b.admin) === 0, "a migração preencheu sequência a partir do histórico");
    for (const id of [a, x, z, w]) {
      const q = await sequencia(b.admin, id);
      afirmar(JSON.stringify(q) === ZERADO, `${id.slice(0, 8)} depois da migração: ${JSON.stringify(q)}`);
    }
    const va = (await (await b.como(a)).query(
      "select sequencia_atual, sequencia_recorde, sequencia_hoje, sequencia_ultimo_dia, sequencia_partida from public.meu_progresso")).rows[0];
    afirmar(va.sequencia_atual === 0 && va.sequencia_recorde === 0 && va.sequencia_hoje === false && va.sequencia_ultimo_dia === null && va.sequencia_partida === null,
      `meu_progresso de A depois da migração: ${JSON.stringify(va)}`);
    const depois = await resumoDoLedger(b.admin);
    afirmar(depois.n === antes.n && depois.soma === antes.soma && await total(b.admin, a) === xpAntes.a, "a migração mexeu no XP ou no ledger");
    const m = await marco(b.admin);
    afirmar(m && m.aplicado instanceof Date && m.ultimo === antes.ultimo, `marco ${JSON.stringify(m)}; o ledger terminava no lançamento ${antes.ultimo}`);

    // A partir daqui, "o rollout aconteceu há 10 minutos" (o marco recua inteiro; ver recuarMarco).
    const r = await recuarMarco(b.admin, 10);
    const t = (rel) => new Date(r.aplicado.getTime() + rel * 60_000); // minutos relativos ao marco

    // D/E. o PRIMEIRO crédito elegível: partida iniciada depois de `partidas_a_partir_de`
    const { partida } = await creditar(s, { iniciada: t(6), terminada: t(7), humanos: dupla(a, y) });
    const qa = await sequencia(b.admin, a);
    afirmar(qa.atual === 1 && qa.recorde === 1 && qa.dia === diaSP(t(7)) && qa.partida === partida,
      `1º crédito elegível de quem tinha 4 dias de histórico: ${JSON.stringify(qa)}`);
    afirmar((await sequencia(b.admin, y)).atual === 1, "quem nunca tinha jogado também começa em 1");

    // F. o histórico não participa — nem do recálculo, nem de quem só tem histórico
    const rec = (await b.admin.query("select atual, recorde from king_private.sequencia_de($1)", [a])).rows[0];
    afirmar(rec.atual === 1 && rec.recorde === 1, `o recálculo do ledger enxergou o histórico: ${JSON.stringify(rec)}`);
    afirmar(JSON.stringify(await sequencia(b.admin, x)) === ZERADO, "X só tem histórico e ganhou sequência");

    // T2/T4 — crédito ATRASADO (outbox) de partida que terminou ANTES do marco: o XP entra; a
    //    sequência, não. E o recálculo que ele dispara não aproveita o lançamento de Z feito antes.
    const { linhas } = await creditar(s, { iniciada: t(-40), terminada: t(-30), humanos: dupla(z, w) });
    afirmar(xpDe(linhas, z) === 150 && await total(b.admin, z) === xpAntes.z + 150, "o XP do crédito atrasado deveria entrar normalmente");
    // T3 — partida que ATRAVESSOU o rollout (começou antes, terminou depois): anterior, não conta
    const atravessou = await creditar(s, { iniciada: t(-1), terminada: t(1), humanos: dupla(v, u) });
    afirmar(xpDe(atravessou.linhas, v) === 150, "o XP da partida que atravessou o rollout deveria entrar normalmente");
    // RELÓGIO DA VPS ADIANTADO 4 min: a partida começou, de verdade, 3 min ANTES do marco e chegou
    //    carimbada 1 min DEPOIS dele. A margem de 5 min a mantém fora.
    const adiantada = await creditar(s, { iniciada: t(1), terminada: t(3), humanos: dupla(r1, r2) });
    afirmar(xpDe(adiantada.linhas, r1) === 150, "o XP da partida com relógio adiantado deveria entrar normalmente");
    for (const id of [z, w, v, u, r1, r2]) {
      const q = await sequencia(b.admin, id);
      afirmar(JSON.stringify(q) === ZERADO, `XP ou partida anterior ao rollout contou para ${id.slice(0, 8)}: ${JSON.stringify(q)}`);
    }
    // por último, a forma do marco (o comportamento acima já tem de pegar uma margem errada sozinho)
    afirmar(m.partidas.getTime() - m.aplicado.getTime() === 5 * 60_000, `margem do marco: ${JSON.stringify(m)}`);
  } },
  { id: "S17", semSequencia: true, nome: "rollback remove só a sequência (XP e ledger intactos) e REAPLICAR não reconstrói nada", async fn(b, ctx) {
    const [a, x] = await b.jogadores(2);
    const s = await b.servidor();
    const hoje = diaSP(new Date());
    for (const k of [2, 1]) await creditar(s, { ...terminandoEm(`${diaMenos(hoje, k)}T12:00:00-03:00`), humanos: dupla(a, x) });
    await b.admin.query(ctx.sequencia);
    afirmar(await naoZerados(b.admin) === 0, "a 1ª aplicação preencheu sequência a partir do histórico");
    const m1 = await recuarMarco(b.admin, 10);
    const t1 = (rel) => new Date(m1.aplicado.getTime() + rel * 60_000);
    await creditar(s, { iniciada: t1(6), terminada: t1(7), humanos: dupla(a, x) });
    afirmar((await sequencia(b.admin, a)).atual === 1, "o 1º crédito elegível depois da 1ª aplicação deveria dar 1");
    const ledger1 = await resumoDoLedger(b.admin);
    const xp1 = await total(b.admin, a);

    // G. rollback — o arquivo de verdade, com as conferências dele
    const saida = await b.admin.query(ROLLBACK_SEQUENCIA);
    const relatorio = [].concat(saida).at(-1).rows[0];
    afirmar(relatorio?.resultado === "SEQUÊNCIA REMOVIDA E CONFERIDA", `relatório do rollback: ${JSON.stringify(relatorio)}`);
    const cols = async (tabela) => (await b.admin.query(
      "select column_name from information_schema.columns where table_schema = 'public' and table_name = $1 order by ordinal_position", [tabela])).rows.map((r) => r.column_name).join(",");
    afirmar(await cols("meu_progresso") === "player_id,xp_total,nivel,xp_no_nivel,xp_do_nivel", `view depois do rollback: ${await cols("meu_progresso")}`);
    afirmar(await cols("progresso") === "player_id,xp_total,atualizado_em", `progresso depois do rollback: ${await cols("progresso")}`);
    const sobras = await b.admin.query(
      "select (select count(*)::int from pg_trigger where tgname = 'xp_eventos_sequencia')" +
      " + (select count(*)::int from pg_proc where proname in ('dia_de_sao_paulo','sequencia_efetiva','sequencia_qualificada_hoje','sequencia_de','sequencia_apos_lancamento','sequencia_inicio_imutavel'))" +
      " + (select count(*)::int from pg_class where oid = to_regclass('king_private.sequencia_inicio')) as n");
    afirmar(sobras.rows[0].n === 0, "o rollback deixou gatilho, função ou marco para trás");
    const ledgerR = await resumoDoLedger(b.admin);
    afirmar(JSON.stringify(ledgerR) === JSON.stringify(ledger1) && await total(b.admin, a) === xp1, "o rollback mexeu no XP ou no ledger");
    // com a sequência fora do ar, o crédito e a leitura seguem como antes dela
    const f2 = new Date(Date.now() + 2 * 60_000);
    await creditar(s, { iniciada: new Date(f2.getTime() - 30_000), terminada: f2, humanos: dupla(a, x) });
    const mp = (await (await b.como(a)).query("select * from public.meu_progresso")).rows[0];
    afirmar(mp.xp_total === xp1 + 150 && Object.keys(mp).length === 5, `crédito e leitura sem a sequência: ${JSON.stringify(mp)}`);

    // H. reaplicar
    await b.admin.query(ctx.sequencia);
    // I. sem reconstrução: nem o histórico, nem o que contou na 1ª aplicação, nem o crédito durante o rollback
    afirmar(await naoZerados(b.admin) === 0, "reaplicar reconstruiu sequência a partir do ledger");
    for (const id of [a, x]) afirmar(JSON.stringify(await sequencia(b.admin, id)) === ZERADO, "reaplicar devolveu sequência antiga");
    const m2 = await marco(b.admin);
    afirmar(m2.ultimo > m1.ultimo && m2.aplicado > m1.aplicado, `o marco não foi renovado: ${JSON.stringify({ m1, m2 })}`);
    // e o fluxo normal recomeça do 1 (partida iniciada depois do NOVO marco)
    const m2r = await recuarMarco(b.admin, 10);
    const t2 = (rel) => new Date(m2r.aplicado.getTime() + rel * 60_000);
    await creditar(s, { iniciada: t2(7.5), terminada: t2(8), humanos: dupla(a, x) });
    const q = await sequencia(b.admin, a);
    afirmar(q.atual === 1 && q.recorde === 1, `1º crédito elegível depois da reaplicação: ${JSON.stringify(q)}`);
    const div = await b.admin.query(
      "select count(*)::int n from public.progresso g where g.xp_total <> (select coalesce(sum(e.xp_delta), 0) from public.xp_eventos e where e.player_id = g.player_id)");
    afirmar(div.rows[0].n === 0, "XP total divergiu do ledger depois do ciclo migração → rollback → migração");
  } },

  // ═══════════════ QUEM ESCREVE NO LEDGER (a sequência nasce dele) ═══════════════

  { id: "S18", nome: "escritores do ledger: só creditar_partida lança XP — no catálogo e em TODAS as migrações do repositório", async fn(b) {
    // 1. escrita direta no ledger: ninguém da API, nem service_role, nem o servidor da partida
    for (const papel of ["anon", "authenticated", "service_role", "king_server"]) {
      for (const priv of ["INSERT", "UPDATE", "DELETE", "TRUNCATE"]) {
        const r = await b.admin.query("select has_table_privilege($1, 'public.xp_eventos', $2) as ok", [papel, priv]);
        afirmar(!r.rows[0].ok, `${papel} tem ${priv} em xp_eventos`);
      }
    }
    // 2. função que INSERE no ledger: uma só, a do crédito
    const escritoras = (await b.admin.query(
      "select n.nspname || '.' || p.proname as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace " +
      "where n.nspname not in ('pg_catalog', 'information_schema') and p.prosrc ~* $1 order by 1", ["insert\\s+into\\s+(public\\.)?xp_eventos\\M"])).rows.map((r) => r.f);
    afirmar(escritoras.join(",") === "king_private.creditar_partida", `funções que escrevem no ledger: ${escritoras.join(", ")}`);
    // 3. SECURITY DEFINER: lista FECHADA e justificada. Uma nova derruba o teste e obriga revisão.
    //    creditar_partida — a porta do crédito; criar_player — gatilho da identidade, só cria o perfil.
    const definidoras = (await b.admin.query(
      "select n.nspname || '.' || p.proname as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace " +
      "where p.prosecdef and n.nspname not in ('pg_catalog', 'information_schema') order by 1")).rows.map((r) => r.f);
    // Fase 9: + o gatilho da lápide (só grava o id apagado; quem apaga é o papel do Auth — ver X5/X6).
    // E-2: + a porta do expurgo (tira só lápide com mais de 720 h que o servidor não cite — ver R1–R12).
    afirmar(definidoras.join(",") === "king_private.creditar_partida,king_private.expurgar_lapides,king_private.registrar_conta_excluida,public.criar_player", `funções SECURITY DEFINER: ${definidoras.join(", ")}`);
    // 4. quem executa o crédito: só king_server
    for (const [papel, pode] of [["anon", false], ["authenticated", false], ["service_role", false], ["king_server", true]]) {
      const r = await b.admin.query("select has_function_privilege($1, 'king_private.creditar_partida(uuid, timestamptz, timestamptz, smallint, smallint, jsonb)', 'execute') as ok", [papel]);
      afirmar(r.rows[0].ok === pode, `${papel} ${pode ? "não executa" : "executa"} creditar_partida`);
    }
    // 5. o ledger só aceita o motivo de partida
    const motivo = (await b.admin.query("select pg_get_constraintdef(oid) as d from pg_constraint where conname = 'xp_eventos_motivo'")).rows[0].d;
    afirmar(/'partida_concluida'/.test(motivo) && (motivo.match(/'[^']+'/g) ?? []).length === 1, `motivos aceitos no ledger: ${motivo}`);
    // 6. ESTÁTICO: todas as migrações do repositório, inclusive as que ainda vão ser escritas.
    //    Um escritor novo, um GRANT de escrita ou um motivo novo derruba ESTE teste — e obriga a
    //    revisar o discriminador da sequência (ver S19) antes de seguir.
    const dirMig = new URL("supabase/migrations/", RAIZ);
    const arquivos = readdirSync(dirMig).filter((n) => n.endsWith(".sql")).sort();
    const insercoes = [], grants = [], motivos = [];
    for (const n of arquivos) {
      const t = readFileSync(new URL(n, dirMig), "utf8").replace(/--[^\n]*/g, "");
      for (const _ of t.matchAll(/insert\s+into\s+(public\.)?xp_eventos\b/gi)) insercoes.push(n);
      if (/grant\s+[^;]*\b(insert|update|delete|truncate|all)\b[^;]*\bon\s+(table\s+)?public\.xp_eventos\b/i.test(t)) grants.push(n);
      for (const _ of t.matchAll(/xp_eventos_motivo/gi)) motivos.push(n);
    }
    // Revisado na Fase 9 (S19 conferido): 20261025130000 recria a MESMA função de crédito — mesmo
    // motivo, mesma regra —, só pulando quem excluiu a conta. Outro escritor continua reprovando aqui.
    // Revisado na Entrega C (S19 conferido): 20261121120000 cria a porta v2 (penalidade do Rei) — o MESMO
    // motivo 'partida_concluida', o MESMO papel (king_server), a mesma partida online com 2+ humanos em
    // `partidas`; o XP continua > 0 para quem participa (mínimo 10), então a sequência não muda de regra.
    // Revisado no PR #20 (S19 conferido, 24/11/2026): 20261124120000 cria a porta do TORNEIO
    // (creditar_torneio_v1, só king_server, nasce DESLIGADA) com o motivo NOVO 'torneio_concluido' e
    // torneio_id no lugar de partida_id. Pelo discriminador da sequência (S19), XP com motivo que não é
    // 'partida_concluida' NÃO qualifica dia — logo, XP de torneio não mantém sequência. Coerente e seguro;
    // se o dono quiser que conte, é mudança da sequência com teste próprio (decisão D6, pendente).
    // A migração é exercitada em PostgreSQL real por scripts/testar-xp-torneio-sql.mjs.
    // Revisado no FECHAMENTO DO XP (S19 conferido, 08/12/2026): 20261207120000 (regra 3) recria a porta
    // creditar_v3 (só king_server) com os motivos 'partida_v3' e 'mesa_torneio_v3', e sequencia_de passa a
    // contar 'partida_v3' (a tradicional online da regra 3, mesmos 2+ humanos). 20261208120000 recria a MESMA
    // porta (só king_server) e acrescenta o motivo 'individual_v3' (1 humano + 3 bots), que sequencia_de NÃO
    // conta — partida solo não qualifica dia, como o S19 exige. Exercitadas em PostgreSQL real por
    // scripts/testar-xp-regra3-sql.mjs e scripts/testar-xp-fechamento-sql.mjs.
    afirmar(insercoes.join() === "20260925120000_progresso.sql,20261025130000_credito_com_conta_excluida.sql,20261121120000_xp_penalidade_rei.sql,20261124120000_xp_torneio.sql,20261207120000_xp_regra3.sql,20261208120000_xp_fechamento.sql", `INSERT no ledger nas migrações: ${insercoes.join(", ")}`);
    afirmar(grants.length === 0, `GRANT de escrita no ledger em: ${grants.join(", ")}`);
    afirmar(motivos.join() === "20260925120000_progresso.sql,20261124120000_xp_torneio.sql,20261124120000_xp_torneio.sql,20261207120000_xp_regra3.sql,20261207120000_xp_regra3.sql,20261207120000_xp_regra3.sql,20261208120000_xp_fechamento.sql,20261208120000_xp_fechamento.sql,20261208120000_xp_fechamento.sql", `o conjunto de motivos do ledger mudou em: ${motivos.join(", ")}`);
  } },
  { id: "S19", nome: "origem: XP que não é de partida online (bônus futuro, partida solo de um escritor futuro) não qualifica dia", async fn(b) {
    const [a, x, w] = await b.jogadores(3);
    const s = await b.servidor();
    // A já tem linha de progresso (abandono, 0 XP): o gatilho tem onde gravar se errar
    await creditar(s, { ...terminandoEm("2026-03-09T15:00:00-03:00"), humanos: [{ id: a, posicao: 1, participou: false }, { id: x, posicao: 2 }] });
    const { partida } = await creditar(s, { ...terminandoEm("2026-03-10T15:00:00-03:00"), humanos: dupla(x, w) });
    const confere = async (quando) => {
      const q = await sequencia(b.admin, a);
      const r = (await b.admin.query("select atual, recorde from king_private.sequencia_de($1)", [a])).rows[0];
      afirmar(JSON.stringify(q) === ZERADO && r.atual === 0 && r.recorde === 0, `${quando}: ${JSON.stringify({ q, r })}`);
    };
    // (a) uma ORIGEM NOVA de XP, como uma migração futura poderia criar
    await b.admin.query("alter table public.xp_eventos drop constraint xp_eventos_motivo, " +
      "add constraint xp_eventos_motivo check (motivo in ('partida_concluida', 'bonus_futuro'))");
    await b.admin.query("insert into public.xp_eventos (player_id, partida_id, motivo, posicao, xp_delta) values ($1, $2, 'bonus_futuro', 1, 50)", [a, partida]);
    await confere("um bônus que não é partida qualificou o dia");
    // (b) uma partida SOLO gravada por um escritor futuro (a composição do banco relaxada à força)
    await b.admin.query("alter table king_private.partidas drop constraint partidas_composicao");
    const solo = randomUUID();
    await b.admin.query("insert into king_private.partidas (id, iniciada_em, terminada_em, humanos, bots, versao_regra) " +
      "values ($1, '2026-03-11T14:50:00-03:00', '2026-03-11T15:00:00-03:00', 1, 3, 1)", [solo]);
    await b.admin.query("insert into public.xp_eventos (player_id, partida_id, motivo, posicao, xp_delta) values ($1, $2, 'partida_concluida', 1, 150)", [a, solo]);
    await confere("uma partida solo qualificou o dia");
    // controle: partida online de verdade continua contando — e só ela
    await creditar(s, { ...terminandoEm("2026-03-12T15:00:00-03:00"), humanos: dupla(a, x) });
    const q = await sequencia(b.admin, a);
    afirmar(q.atual === 1 && q.recorde === 1 && q.dia === "2026-03-12", `a partida online depois das origens falsas: ${JSON.stringify(q)}`);
  } },
  // ═══════════════ O MARCO E O ROLLOUT (auditoria da 6B) ═══════════════

  { id: "S20", nome: "marco do rollout: nasce UMA vez e é imutável — nem o dono altera; reaplicar sem rollback falha inteiro", async fn(b, ctx) {
    const antes = await marco(b.admin);
    await reprova(b.admin.query("update king_private.sequencia_inicio set partidas_a_partir_de = partidas_a_partir_de - interval '1 day', aplicado_em = aplicado_em - interval '1 day'"),
      /imutável/, "o marco aceitou UPDATE");
    await reprova(b.admin.query("delete from king_private.sequencia_inicio"), /imutável/, "o marco aceitou DELETE");
    await reprova(b.admin.query("truncate king_private.sequencia_inicio"), /imutável/, "o marco aceitou TRUNCATE");
    await reprova(b.admin.query("insert into king_private.sequencia_inicio (unica, aplicado_em, partidas_a_partir_de, ultimo_evento_anterior) " +
      "values (true, now(), now() + interval '5 minutes', 0)"), /duplicate key|sequencia_inicio_pkey/, "um 2º marco entrou");
    const dono = await b.outraAdmin();
    await dono.query("set role king_progress_owner");
    await reprova(dono.query("update king_private.sequencia_inicio set ultimo_evento_anterior = 0"), /imutável/, "o dono dedicado alterou o marco");
    // reaplicar a migração SEM rollback: falha inteira (é uma transação só) e nada muda
    await reprova(b.admin.query(ctx.sequencia), /already exists|já existe/, "a migração rodou duas vezes");
    afirmar(JSON.stringify(await marco(b.admin)) === JSON.stringify(antes), "o marco mudou");
    const g = await b.admin.query("select (select count(*)::int from king_private.sequencia_inicio) as marcos, " +
      "(select count(*)::int from pg_trigger where tgrelid = 'king_private.sequencia_inicio'::regclass and not tgisinternal and tgenabled = 'O') as gatilhos");
    afirmar(g.rows[0].marcos === 1 && g.rows[0].gatilhos === 2, `marcos/gatilhos: ${JSON.stringify(g.rows[0])}`);
  } },
  { id: "S21", semSequencia: true, nome: "T5 — crédito EM CURSO quando a migração começa: ela espera a trava, e o marco (lido depois) deixa o lançamento ANTES dele", async fn(b, ctx) {
    const [a, x] = await b.jogadores(2);
    const s1 = await b.servidor();
    await s1.query("begin");
    const { partida } = await creditar(s1, { iniciada: new Date(Date.now() - 20 * 60_000), terminada: new Date(Date.now() - 10 * 60_000), humanos: dupla(a, x) });
    const mig = await b.outraAdmin();
    const migracao = dispararSql(mig, ctx.sequencia);
    afirmar(await paradaOuTerminou(b, migracao, [s1.processID]) === "parada", "a migração não esperou o crédito em curso");
    // a migração está ESPERANDO a trava; o tempo corre
    await new Promise((ok) => setTimeout(ok, 300));
    const antesDoCommit = (await s1.query("select clock_timestamp() as t")).rows[0].t;
    await s1.query("commit");
    await migracao.p;
    const m = await marco(b.admin);
    const id = (await b.admin.query("select max(id)::int as id from public.xp_eventos where partida_id = $1", [partida])).rows[0].id;
    afirmar(m.ultimo >= id, `o crédito em curso ficou DEPOIS do marco (id ${id}, marco ${m.ultimo})`);
    afirmar(m.aplicado > antesDoCommit, `o marco foi lido antes de a trava ser concedida: ${m.aplicado.toISOString()} ≤ ${antesDoCommit.toISOString()}`);
    afirmar(await naoZerados(b.admin) === 0, "o crédito em curso virou sequência");
  } },
  { id: "S21b", semSequencia: true, nome: "T5 — crédito que chega DURANTE a migração espera a trava, cai DEPOIS do marco, e a partida pré-rollout continua fora", async fn(b, ctx) {
    const [a, x] = await b.jogadores(2);
    const mig = await b.outraAdmin();
    await mig.query("begin");
    await mig.query(ctx.sequencia); // migração aplicada, transação ABERTA (trava exclusiva em progresso)
    const s = await b.servidor();
    const credito = disparar(s, { iniciada: new Date(Date.now() - 20 * 60_000), terminada: new Date(Date.now() - 10 * 60_000), humanos: dupla(a, x) });
    afirmar(await paradaOuTerminou(b, credito, [mig.processID]) === "parada", "o crédito não esperou a migração em curso");
    await mig.query("commit");
    const { linhas, partida } = await credito.p;
    afirmar(xpDe(linhas, a) === 150, "o XP do crédito que esperou deveria entrar normalmente");
    const m = await marco(b.admin);
    const id = (await b.admin.query("select max(id)::int as id from public.xp_eventos where partida_id = $1", [partida])).rows[0].id;
    afirmar(id > m.ultimo, `o crédito que esperou a migração ficou ANTES do marco (id ${id}, marco ${m.ultimo})`);
    afirmar(JSON.stringify(await sequencia(b.admin, a)) === ZERADO, "partida pré-rollout contou por ter sido creditada depois do marco");
  } },
  { id: "S22", semSequencia: true, nome: "ENSAIO DO ROLLOUT com os arquivos de verdade: base realista (histórico, sem XP, outbox antigo, partida atravessando) → aplicar → créditos → rollback → reaplicar", async fn(b, ctx) {
    const { OutboxDeProgresso } = await import(new URL("apps/server/dist/progresso/outbox.js", RAIZ).href);
    const { repositorioPg } = await import(new URL("apps/server/dist/progresso/repositorio.js", RAIZ).href);
    const { ServicoDeProgresso } = await import(new URL("apps/server/dist/progresso/servico.js", RAIZ).href);
    const [a, x, h, n1, zero, semXp, o1, o2, t1, t2] = await b.jogadores(10);
    const s = await b.servidor();
    const hoje = diaSP(new Date());
    // ── a base de antes: cinco dias de A e X, dias alternados de H, um abandono (0 XP), um jogador sem XP
    for (const k of [5, 4, 3, 2, 1]) await creditar(s, { ...terminandoEm(`${diaMenos(hoje, k)}T12:00:00-03:00`), humanos: dupla(a, x) });
    for (const k of [4, 2]) await creditar(s, { ...terminandoEm(`${diaMenos(hoje, k)}T15:00:00-03:00`), humanos: dupla(h, n1) });
    await creditar(s, { ...terminandoEm(`${diaMenos(hoje, 1)}T18:00:00-03:00`), humanos: [{ id: zero, posicao: 1, participou: false }, { id: n1, posicao: 2 }] });
    // ── OUTBOX ANTIGO: a partida de O1 e O2 terminou antes do rollout e o crédito ficou PENDENTE (banco fora)
    const dirOutbox = mkdtempSync(join(tmpdir(), "king-outbox-ensaio-"));
    const semEspera = { esperas: [0], esperar: async () => {}, log: () => {} };
    const partidaDoOutbox = {
      partidaId: randomUUID(), iniciadaEm: new Date(Date.now() - 90 * 60_000), terminadaEm: new Date(Date.now() - 80 * 60_000),
      posicoes: { 0: 1, 1: 2, 2: 3, 3: 4 },
      assentos: [
        { seat: 0, playerId: o1, bot: false, permanente: true, conectado: true, jogadasTotais: 30, jogadasProprias: 30 },
        { seat: 1, playerId: "bot:1", bot: true, permanente: false, conectado: true, jogadasTotais: 30, jogadasProprias: 0 },
        { seat: 2, playerId: o2, bot: false, permanente: true, conectado: true, jogadasTotais: 30, jogadasProprias: 30 },
        { seat: 3, playerId: "bot:3", bot: true, permanente: false, conectado: true, jogadasTotais: 30, jogadasProprias: 0 },
      ],
    };
    const bancoFora = repositorioPg({ pool: new pg.Pool({ host: "127.0.0.1", port: 1, database: b.nome, user: "king_server", password: SENHA_SERVIDOR, max: 1 }) });
    const poolReal = new pg.Pool({ host: "127.0.0.1", port: PORTA, database: b.nome, user: "king_server", password: SENHA_SERVIDOR, max: 2 });
    const repo = repositorioPg({ pool: poolReal });
    try {
      const fora = new ServicoDeProgresso(new OutboxDeProgresso(dirOutbox), bancoFora, semEspera);
      await fora.iniciar();
      fora.partidaEncerrada(partidaDoOutbox);
      await fora.ocioso();
      afirmar(new OutboxDeProgresso(dirOutbox).pendentes().validas.length === 1, "o crédito antigo deveria estar pendente no outbox");
      // ── a partida que vai ATRAVESSAR o marco: começa antes da migração, é creditada depois
      const atravessa = { iniciada: new Date(Date.now() - 3 * 60_000), terminada: new Date(Date.now() + 60_000) };
      const antes = await resumoDoLedger(b.admin);
      const xpAntes = {};
      for (const id of [a, x, h, n1, zero]) xpAntes[id] = await total(b.admin, id);

      // ── APLICAR: o arquivo do rollout (antes + migração + conferências), numa transação
      const saida = await b.admin.query(textoDoRollout(ctx.sequencia));
      const rel = [].concat(saida).at(-1).rows[0];
      afirmar(rel?.resultado === "SEQUÊNCIA APLICADA E CONFERIDA" && Number(rel.jogadores_com_sequencia) === 0 && Number(rel.ultimo_evento_anterior) === antes.ultimo,
        `relatório do rollout: ${JSON.stringify(rel)}`);
      // inspeções
      afirmar(await naoZerados(b.admin) === 0, "alguém nasceu com sequência");
      afirmar(JSON.stringify(await resumoDoLedger(b.admin)) === JSON.stringify(antes), "o rollout mexeu no ledger");
      for (const id of [a, x, h, n1, zero]) afirmar(await total(b.admin, id) === xpAntes[id], "o rollout mexeu no XP");
      afirmar((await (await b.como(semXp)).query("select sequencia_atual, sequencia_recorde from public.meu_progresso")).rows[0].sequencia_atual === 0,
        "quem nunca teve XP deveria ler sequência 0");

      // ── depois do rollout: o servidor volta e entrega o crédito ANTIGO do outbox
      const { balanco } = await new ServicoDeProgresso(new OutboxDeProgresso(dirOutbox), repo, semEspera).iniciar();
      afirmar(balanco?.entregues === 1 && balanco?.pendentes === 0, `entrega do outbox antigo: ${JSON.stringify(balanco)}`);
      afirmar(await total(b.admin, o1) === 150, "o XP do crédito antigo deveria entrar normalmente");
      // e a partida que atravessou o marco é creditada
      await creditar(s, { ...atravessa, humanos: dupla(t1, t2) });
      for (const id of [o1, o2, t1, t2]) afirmar(JSON.stringify(await sequencia(b.admin, id)) === ZERADO, `partida anterior ao rollout contou (${id.slice(0, 8)})`);

      // ── a 1ª partida elegível ("o rollout aconteceu há 10 minutos") e a 2ª do MESMO dia
      const r = await recuarMarco(b.admin, 10);
      const t = (rel2) => new Date(r.aplicado.getTime() + rel2 * 60_000);
      const p1 = await creditar(s, { iniciada: t(6), terminada: t(7), humanos: dupla(a, x) });
      await creditar(s, { iniciada: t(8), terminada: t(9), humanos: dupla(a, x) });
      const qa = await sequencia(b.admin, a);
      afirmar(qa.atual === 1 && qa.recorde === 1 && qa.partida === p1.partida, `A depois de 2 partidas no 1º dia (5 dias de histórico antes): ${JSON.stringify(qa)}`);
      afirmar(JSON.stringify(await sequencia(b.admin, h)) === ZERADO, "H só tem histórico e ganhou sequência");

      // ── ROLLBACK: o arquivo de verdade
      const ledgerAntesDoRollback = await resumoDoLedger(b.admin);
      const rb = [].concat(await b.admin.query(ROLLBACK_SEQUENCIA)).at(-1).rows[0];
      afirmar(rb?.resultado === "SEQUÊNCIA REMOVIDA E CONFERIDA", `relatório do rollback: ${JSON.stringify(rb)}`);
      afirmar(JSON.stringify(await resumoDoLedger(b.admin)) === JSON.stringify(ledgerAntesDoRollback), "o rollback mexeu no ledger");
      const objetos = await b.admin.query("select to_regclass('king_private.sequencia_inicio') is null as sem_marco, " +
        "(select count(*)::int from information_schema.columns where table_schema = 'public' and table_name = 'progresso' and column_name like 'sequencia%') as colunas");
      afirmar(objetos.rows[0].sem_marco && objetos.rows[0].colunas === 0, `sobra depois do rollback: ${JSON.stringify(objetos.rows[0])}`);

      // ── REAPLICAR: de novo o arquivo do rollout — e NADA volta
      const rel2 = [].concat(await b.admin.query(textoDoRollout(ctx.sequencia))).at(-1).rows[0];
      afirmar(rel2?.resultado === "SEQUÊNCIA APLICADA E CONFERIDA" && Number(rel2.jogadores_com_sequencia) === 0, `relatório da reaplicação: ${JSON.stringify(rel2)}`);
      afirmar(await naoZerados(b.admin) === 0, "a reaplicação reconstruiu a sequência de antes do rollback");
      const r2 = await recuarMarco(b.admin, 10);
      const u2 = (rel3) => new Date(r2.aplicado.getTime() + rel3 * 60_000);
      await creditar(s, { iniciada: u2(9.5), terminada: u2(9.8), humanos: dupla(a, x) });
      const qa2 = await sequencia(b.admin, a);
      afirmar(qa2.atual === 1 && qa2.recorde === 1, `1º crédito elegível depois da reaplicação: ${JSON.stringify(qa2)}`);
    } finally {
      await repo.encerrar().catch(() => {});
      await bancoFora.encerrar().catch(() => {});
      rmSync(dirOutbox, { recursive: true, force: true });
    }
  } },
  // ── EXCLUSÃO DE CONTA (Fase 9): excluir a conta não pode custar o XP de mais ninguém ──
  { id: "X1", nome: "conta EXCLUÍDA antes do crédito: os outros recebem como sempre; o excluído não ganha linha", async fn(b) {
    const [a, x] = await b.jogadores(2);
    await b.admin.query("delete from auth.users where id = $1", [a]); // como a Edge Function: a cascata leva players
    const s = await b.servidor();
    const { partida, linhas } = await creditar(s, { ...janelaDaPartida(0), humanos: [{ id: a, posicao: 4, participou: false }, { id: x, posicao: 1 }] });
    afirmar(linhas.length === 1 && xpDe(linhas, x) === 150, `crédito inesperado: ${JSON.stringify(linhas)}`);
    afirmar(await total(b.admin, x) === 150, "o XP do outro jogador não foi gravado");
    const dele = await b.admin.query("select (select count(*) from public.progresso where player_id = $1)::int p, (select count(*) from public.xp_eventos where player_id = $1)::int e", [a]);
    afirmar(dele.rows[0].p === 0 && dele.rows[0].e === 0, "o excluído ganhou linha");
    const reg = await b.admin.query("select humanos, bots from king_private.partidas where id = $1", [partida]);
    afirmar(reg.rows[0]?.humanos === 2 && reg.rows[0]?.bots === 2, "a partida não ficou registrada com a composição real");
  } },
  { id: "X2", nome: "o outbox repete o crédito depois da exclusão: devolve o mesmo, sem erro e sem duplicar", async fn(b) {
    const [a, x] = await b.jogadores(2);
    await b.admin.query("delete from auth.users where id = $1", [a]);
    const s = await b.servidor();
    const args = { partida: randomUUID(), ...janelaDaPartida(0), humanos: [{ id: a, posicao: 2 }, { id: x, posicao: 3 }] };
    await creditar(s, args);
    const segunda = await creditar(s, args);
    afirmar(segunda.linhas.length === 1 && segunda.linhas[0].novo === false && xpDe(segunda.linhas, x) === 115, `repetição inesperada: ${JSON.stringify(segunda.linhas)}`);
    afirmar(await total(b.admin, x) === 115, "a repetição somou de novo");
  } },
  { id: "X3", nome: "conta excluída DEPOIS do crédito: a cascata leva o XP dela; o dos outros fica intacto", async fn(b) {
    const [a, x] = await b.jogadores(2);
    const s = await b.servidor();
    await creditar(s, { ...janelaDaPartida(0), humanos: [{ id: a, posicao: 1 }, { id: x, posicao: 2 }] });
    await b.admin.query("delete from auth.users where id = $1", [a]);
    const dele = await b.admin.query("select (select count(*) from public.progresso where player_id = $1)::int p, (select count(*) from public.xp_eventos where player_id = $1)::int e", [a]);
    afirmar(dele.rows[0].p === 0 && dele.rows[0].e === 0, "sobrou dado do excluído");
    afirmar(await total(b.admin, x) === 130, "o XP do outro jogador mudou");
  } },
  { id: "X4", nome: "TODOS os humanos excluídos: a partida é registrada e ninguém é creditado — sem erro", async fn(b) {
    const [a, x] = await b.jogadores(2);
    await b.admin.query("delete from auth.users where id = any ($1::uuid[])", [[a, x]]);
    const s = await b.servidor();
    const { partida, linhas } = await creditar(s, { ...janelaDaPartida(0), humanos: dupla(a, x) });
    afirmar(linhas.length === 0, `lançou para excluídos: ${JSON.stringify(linhas)}`);
    const reg = await b.admin.query("select count(*)::int n from king_private.partidas where id = $1", [partida]);
    afirmar(reg.rows[0].n === 1, "a partida não foi registrada");
  } },
  { id: "X5", nome: "a exclusão feita pelo papel do AUTH (dono de auth.users, sem acesso ao progresso) grava a lápide e não falha", async fn(b) {
    const [a, x] = await b.jogadores(2);
    // Como no Supabase: auth.users é do supabase_auth_admin, que apaga a conta; a cascata em
    // players roda com o dono de players, e o gatilho da lápide precisa funcionar assim.
    await b.admin.query("do $$ begin if not exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') then create role supabase_auth_admin nologin noinherit; end if; end $$");
    await b.admin.query("grant usage on schema auth to supabase_auth_admin");
    await b.admin.query("alter table auth.users owner to supabase_auth_admin");
    const c = await b.outraAdmin();
    await c.query("set role supabase_auth_admin");
    await c.query("delete from auth.users where id = $1", [a]);
    await c.query("reset role");
    const lapide = await b.admin.query("select count(*)::int n from king_private.contas_excluidas where player_id = $1", [a]);
    const perfil = await b.admin.query("select count(*)::int n from public.players where id = $1", [a]);
    afirmar(lapide.rows[0].n === 1 && perfil.rows[0].n === 0, `lápide ${lapide.rows[0].n}, perfil ${perfil.rows[0].n}`);
    const s = await b.servidor();
    const { linhas } = await creditar(s, { ...janelaDaPartida(0), humanos: [{ id: a, posicao: 2, participou: false }, { id: x, posicao: 1 }] });
    afirmar(linhas.length === 1 && xpDe(linhas, x) === 150, `crédito inesperado: ${JSON.stringify(linhas)}`);
  } },
  { id: "X6", nome: "a lápide guarda SÓ o id e a hora, e ninguém a lê pela API nem pelo servidor", async fn(b) {
    const colunas = (await b.admin.query("select string_agg(column_name, ',' order by ordinal_position) c from information_schema.columns where table_schema = 'king_private' and table_name = 'contas_excluidas'")).rows[0].c;
    afirmar(colunas === "player_id,excluida_em", `colunas da lápide: ${colunas}`);
    for (const papel of ["anon", "authenticated", "service_role", "king_server"]) {
      const r = await b.admin.query("select has_table_privilege($1, 'king_private.contas_excluidas', 'select') as ok", [papel]);
      afirmar(r.rows[0].ok === false, `${papel} lê a lápide`);
    }
    // SECURITY DEFINER (quem apaga é o papel do Auth — X5), mas preso: search_path vazio e EXECUTE para ninguém.
    const d = await b.admin.query("select prosecdef, proconfig from pg_proc where oid = 'king_private.registrar_conta_excluida()'::regprocedure");
    afirmar(d.rows[0].prosecdef === true && (d.rows[0].proconfig ?? []).includes('search_path=""'), `gatilho da lápide: ${JSON.stringify(d.rows[0])}`);
    for (const papel of ["anon", "authenticated", "service_role", "king_server"]) {
      const r = await b.admin.query("select has_function_privilege($1, 'king_private.registrar_conta_excluida()', 'execute') as ok", [papel]);
      afirmar(r.rows[0].ok === false, `${papel} executa o gatilho da lápide`);
    }
  } },
  // ── RETENÇÃO DAS LÁPIDES (Fase 9, E-2): 30 dias, e nunca enquanto um crédito ainda puder lê-las ──
  { id: "R1", nome: "lápide com MENOS de 30 dias (720 h) nunca sai — nem com lista vazia, nem num fuso com horário de verão recém-começado", async fn(b) {
    const ids = await b.jogadores(4);
    const idades = [0, 29 * 24, 720 - 5 / 60, 720 - 0.5]; // horas
    for (const [i, id] of ids.entries()) await excluirHa(b.admin, id, idades[i]);
    const s = await b.servidor();
    // o fuso da SESSÃO não pode mexer no prazo: com horário de verão começado há 10 dias, "30 days" seria 719 h
    await s.query(`set timezone = '${fusoComVeraoRecente()}'`);
    const r = await expurgar(s, randomUUID(), []);
    afirmar(r.removidas === 0 && r.retidas === 0, `saiu lápide no prazo: ${JSON.stringify(r)}`);
    afirmar((await lapides(b.admin)).length === 4, "uma lápide com menos de 720 h sumiu");
  } },
  { id: "R2", nome: "lápide com MAIS de 30 dias e sem pendência sai — só ela; a jovem fica; o estado conta a rodada", async fn(b) {
    const [a, x, y] = await b.jogadores(3);
    await excluirHa(b.admin, a, 720 + 5 / 60);
    await excluirHa(b.admin, x, 45 * 24);
    await excluirHa(b.admin, y, 24);
    const s = await b.servidor();
    const marcador = randomUUID();
    const r = await expurgar(s, marcador, []);
    afirmar(r.removidas === 2 && r.retidas === 0, `rodada: ${JSON.stringify(r)}`);
    afirmar(JSON.stringify(await lapides(b.admin)) === JSON.stringify([y]), "não sobrou só a lápide jovem");
    const e = await estadoDoExpurgo(b.admin);
    afirmar(e.outbox === marcador && e.rodadas === 1 && e.removidas === 2 && e.ultima_rodada !== null, `estado: ${JSON.stringify(e)}`);
  } },
  { id: "R3", nome: "lápide VENCIDA citada por pendência VÁLIDA do outbox fica; o crédito atrasado fecha para os outros; só depois ela sai", async fn(b) {
    const { OutboxDeProgresso, repositorioPg, ServicoDeProgresso } = await modulosDoServidor();
    const [a, x, solta] = await b.jogadores(3);
    const dirOutbox = mkdtempSync(join(tmpdir(), "king-outbox-r3-"));
    const repo = repositorioPg({ pool: poolDoServidor(b) });
    const opcoes = { ...SEM_ESPERA, salasVivas: () => [] };
    try {
      // a partida terminou há 40 dias e o crédito ficou PENDENTE; A excluiu a conta 1 h depois
      const fim = Date.now() - 40 * 86_400_000;
      new OutboxDeProgresso(dirOutbox).gravar({ partidaId: randomUUID(), iniciadaEm: new Date(fim - 10 * 60_000).toISOString(),
        terminadaEm: new Date(fim).toISOString(), bots: 2,
        humanos: [{ playerId: a, posicao: 2, participou: true }, { playerId: x, posicao: 1, participou: true }] });
      await excluirHa(b.admin, a, 40 * 24 - 1);
      await excluirHa(b.admin, solta, 45 * 24);
      // o banco recusa o crédito (pooler instável), mas o expurgo roda: A fica, a solta sai
      const instavel = { ...repo, async creditar() { throw Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }); } };
      const s1 = new ServicoDeProgresso(new OutboxDeProgresso(dirOutbox), instavel, opcoes);
      await s1.iniciar();
      const r1 = await s1.expurgarLapides();
      afirmar(r1.desfecho === "expurgado" && r1.removidas === 1 && r1.retidas === 1, `1ª rodada: ${JSON.stringify(r1)}`);
      afirmar(JSON.stringify(await lapides(b.admin)) === JSON.stringify([a]), "a lápide pendente não ficou, ou a solta não saiu");
      // o banco volta: o crédito atrasado fecha (X recebe; A é pulado pela lápide) e só então a de A sai
      const s2 = new ServicoDeProgresso(new OutboxDeProgresso(dirOutbox), repo, opcoes);
      await s2.iniciar();
      afirmar(await total(b.admin, x) === 150, `XP de X depois do crédito atrasado: ${await total(b.admin, x)}`);
      const r2 = await s2.expurgarLapides();
      afirmar(r2.removidas === 1 && r2.retidas === 0 && (await lapides(b.admin)).length === 0, `2ª rodada: ${JSON.stringify(r2)}`);
      const e = await estadoDoExpurgo(b.admin);
      afirmar(e.outbox === readFileSync(join(dirOutbox, ".king-outbox"), "utf8").trim() && e.rodadas === 2 && e.removidas === 2,
        `o banco não registrou o marcador do diretório: ${JSON.stringify(e)}`);
    } finally {
      await repo.encerrar().catch(() => {});
      rmSync(dirOutbox, { recursive: true, force: true });
    }
  } },
  { id: "R3b", nome: "lápide VENCIDA de quem está numa SALA VIVA fica (o lobby devolve o assento sem token); saiu da sala, ela sai", async fn(b) {
    const { OutboxDeProgresso, repositorioPg, ServicoDeProgresso } = await modulosDoServidor();
    const [a] = await b.jogadores(1);
    await excluirHa(b.admin, a, 60 * 24);
    const dirOutbox = mkdtempSync(join(tmpdir(), "king-outbox-r3b-"));
    const repo = repositorioPg({ pool: poolDoServidor(b) });
    const naSala = new Set([a.toUpperCase()]);
    try {
      const s = new ServicoDeProgresso(new OutboxDeProgresso(dirOutbox), repo, { ...SEM_ESPERA, salasVivas: () => naSala });
      await s.iniciar();
      const r1 = await s.expurgarLapides();
      afirmar(r1.removidas === 0 && r1.retidas === 1 && (await lapides(b.admin)).length === 1, `com A na sala: ${JSON.stringify(r1)}`);
      naSala.clear();
      const r2 = await s.expurgarLapides();
      afirmar(r2.removidas === 1 && (await lapides(b.admin)).length === 0, `sem A na sala: ${JSON.stringify(r2)}`);
    } finally {
      await repo.encerrar().catch(() => {});
      rmSync(dirOutbox, { recursive: true, force: true });
    }
  } },
  { id: "R4", nome: "outbox duvidoso — arquivo ilegível, diretório ausente, caminho que é arquivo, OUTRO marcador: nenhuma lápide sai", async fn(b) {
    const { OutboxDeProgresso, repositorioPg, ServicoDeProgresso } = await modulosDoServidor();
    const [a] = await b.jogadores(1);
    await excluirHa(b.admin, a, 60 * 24);
    const base = mkdtempSync(join(tmpdir(), "king-outbox-r4-"));
    const repo = repositorioPg({ pool: poolDoServidor(b) });
    const naSala = new Set();
    const servicoEm = async (dirOutbox) => {
      const s = new ServicoDeProgresso(new OutboxDeProgresso(dirOutbox), repo, { ...SEM_ESPERA, salasVivas: () => naSala });
      await s.iniciar().catch(() => {}); // caminho que é arquivo: o reprocesso do boot já lança (comportamento de antes)
      return s;
    };
    try {
      const corrompido = join(base, "corrompido");
      mkdirSync(corrompido);
      writeFileSync(join(corrompido, `${randomUUID()}.json`), "{quebrado");
      writeFileSync(join(base, "arquivo"), "x");
      for (const [rotulo, dirOutbox] of [["arquivo ilegível", corrompido], ["diretório ausente", join(base, "ausente")], ["caminho que é arquivo", join(base, "arquivo")]]) {
        const r = await (await servicoEm(dirOutbox)).expurgarLapides();
        afirmar(r.desfecho === "adiado", `${rotulo}: ${JSON.stringify(r)}`);
        afirmar(JSON.stringify(await lapides(b.admin)) === JSON.stringify([a]), `${rotulo}: a lápide saiu`);
      }
      afirmar(!existsSync(join(base, "ausente")), "o expurgo criou o diretório que não existia");
      // o diretório certo registra o seu marcador (A protegida por estar numa sala)...
      const certo = join(base, "certo");
      mkdirSync(certo);
      naSala.add(a);
      const r0 = await (await servicoEm(certo)).expurgarLapides();
      afirmar(r0.desfecho === "expurgado" && r0.retidas === 1, `diretório certo: ${JSON.stringify(r0)}`);
      naSala.clear();
      // ...e um diretório NOVO e vazio (caminho trocado, volume que não montou) tem outro marcador: recusado
      const novo = join(base, "novo");
      mkdirSync(novo);
      const r = await (await servicoEm(novo)).expurgarLapides();
      afirmar(r.desfecho === "falhou" && String(r.motivo).startsWith("KL001"), `diretório novo: ${JSON.stringify(r)}`);
      afirmar(JSON.stringify(await lapides(b.admin)) === JSON.stringify([a]), "o diretório novo expurgou");
      // controle: de volta ao certo, sem pendência nem sala, a vencida sai — o teste não é vazio
      const r2 = await (await servicoEm(certo)).expurgarLapides();
      afirmar(r2.removidas === 1 && (await lapides(b.admin)).length === 0, `controle: ${JSON.stringify(r2)}`);
    } finally {
      await repo.encerrar().catch(() => {});
      rmSync(base, { recursive: true, force: true });
    }
  } },
  { id: "R5", nome: "falha no meio do expurgo — chamada incompleta, trava, conexão derrubada: nenhuma lápide sai e nenhuma rodada conta", async fn(b) {
    const ids = await b.jogadores(3);
    for (const id of ids) await excluirHa(b.admin, id, 60 * 24);
    const s = await b.servidor();
    const marcador = randomUUID();
    // (a) sem marcador, sem lista, lista com nulo: recusa — NULL nunca quer dizer "nada pendente"
    for (const [m, lista] of [[null, []], [marcador, null], [marcador, [ids[0], null]]]) {
      await reprova(s.query("select * from king_private.expurgar_lapides($1::uuid, $2::uuid[])", [m, lista]), /marcador do outbox|lista completa/,
        `aceitou ${JSON.stringify([m, lista])}`);
    }
    afirmar((await lapides(b.admin)).length === 3, "uma chamada recusada tirou lápide");
    // (b) uma lápide presa por outra transação: o expurgo desiste em 5 s e não leva NENHUMA — nem as soltas
    const trava = await b.outraAdmin();
    await trava.query("begin");
    await trava.query("select 1 from king_private.contas_excluidas where player_id = $1 for update", [ids[1]]);
    const chamada = expurgar(s, marcador, []).then(() => null, (e) => e);
    const desfecho = await Promise.race([chamada, new Promise((ok) => setTimeout(() => ok("pendurada"), 15_000))]);
    if (desfecho === "pendurada") {
      await trava.query("commit");
      await chamada;
      throw new Error("o expurgo esperou a trava sem prazo");
    }
    afirmar(desfecho?.code === "55P03", `o expurgo travado não desistiu pela trava: ${desfecho?.code ?? "PASSOU"}`);
    afirmar((await lapides(b.admin)).length === 3, "o expurgo travado tirou lápide");
    // (c) a conexão do servidor derrubada no meio (o expurgo parado na mesma trava): idem
    const d = await b.servidorDerrubavel();
    const derrubada = { pid: d.processID, estado: { terminou: false } };
    derrubada.p = expurgar(d, marcador, []).then(() => null, (e) => e).finally(() => { derrubada.estado.terminou = true; });
    // Parada na trava → derrubada. (Numa máquina muito lenta o prazo de 5 s da própria trava pode vencer
    // antes; também é falha no meio, e as conferências abaixo valem igual.)
    if (await paradaOuTerminou(b, derrubada, [trava.processID]) === "parada") {
      await b.admin.query("select pg_terminate_backend($1)", [d.processID]);
    }
    afirmar((await derrubada.p) !== null, "a chamada derrubada terminou sem erro");
    await trava.query("commit");
    afirmar((await lapides(b.admin)).length === 3, "a chamada derrubada tirou lápide");
    const e = await estadoDoExpurgo(b.admin);
    afirmar(e.rodadas === 0 && e.outbox === null, `uma rodada que falhou ficou registrada: ${JSON.stringify(e)}`);
  } },
  { id: "R6", semRetencao: true, nome: "a E-2, aplicada por papel NÃO superusuário, só acrescenta o EXECUTE de king_server; com GRANT a mais, ela aborta inteira", async fn(b, ctx) {
    const retrato = async () => (await b.admin.query(RETRATO_DE_PRIVILEGIOS)).rows.map((r) => `${r.obj} ${r.acl}`);
    const antes = await retrato();
    const sp = await b.supabase();
    // (a) a E-2 com um GRANT a mais e as conferências INTACTAS: aborta, e nada fica. O 2º caso (o
    //     servidor virando membro do dono) só um superusuário consegue conceder — e a transação o desfaz.
    const comGrantAMais = mutar(RETENCAO, [[GRANT_DO_EXPURGO, GRANT_DO_EXPURGO.replace("to king_server;", "to king_server, anon;")]]);
    const comServidorDono = mutar(RETENCAO, [[GRANT_DO_EXPURGO, GRANT_DO_EXPURGO + "\ngrant king_progress_owner to king_server;"]]);
    const adm = await b.outraAdmin();
    for (const [rotulo, quem, texto] of [["privilégio a mais", sp, comGrantAMais], ["servidor membro do dono", adm, comServidorDono]]) {
      await reprova(quem.query(texto), /E-2 ABORTADA/, `a E-2 com ${rotulo} passou pelas próprias conferências`);
      await quem.query("rollback").catch(() => {});
      afirmar(JSON.stringify(await retrato()) === JSON.stringify(antes), `a E-2 abortada (${rotulo}) deixou objeto ou privilégio`);
    }
    afirmar((await b.admin.query("select pg_has_role('king_server', 'king_progress_owner', 'MEMBER') as m")).rows[0].m === false,
      "a E-2 abortada deixou king_server membro do dono");
    // (b) a E-2 deste teste, pelo papel do Supabase: só dois objetos novos, e nenhum privilégio público
    await sp.query(ctx.retencao);
    const depois = await retrato();
    const novos = depois.filter((l) => !antes.includes(l));
    const sumidos = antes.filter((l) => !depois.includes(l));
    afirmar(sumidos.length === 0, `privilégio mudou: ${sumidos.join(" | ")}`);
    afirmar(novos.length === 2, `objetos/privilégios novos: ${novos.join(" | ")}`);
    const porta = novos.find((l) => l.startsWith("king_private.expurgar_lapides("));
    const estado = novos.find((l) => l.startsWith("king_private.expurgo_das_lapides "));
    afirmar(porta?.endsWith(" {king_progress_owner=X/king_progress_owner,king_server=X/king_progress_owner}"), `ACL da porta: ${porta}`);
    afirmar(estado && /^\S+ \{king_progress_owner=[a-zA-Z]+\/king_progress_owner\}$/.test(estado), `ACL do estado do expurgo: ${estado}`);
    for (const papel of ["public", "anon", "authenticated", "service_role"]) {
      const r = (await b.admin.query(
        "select has_function_privilege($1, 'king_private.expurgar_lapides(uuid,uuid[])', 'execute') as f, " +
        "has_table_privilege($1, 'king_private.contas_excluidas', 'select, insert, update, delete, truncate, references, trigger') as l, " +
        "has_table_privilege($1, 'king_private.expurgo_das_lapides', 'select, insert, update, delete, truncate, references, trigger') as e, " +
        "has_schema_privilege($1, 'king_private', 'usage') as u", [papel])).rows[0];
      afirmar(!r.f && !r.l && !r.e && !r.u, `${papel} ganhou acesso: ${JSON.stringify(r)}`);
    }
  } },
  { id: "R7", nome: "king_server: só EXECUTE na porta — não lê, não escreve, não apaga lápide direto; e nem pela porta tira lápide jovem", async fn(b) {
    const [a, x] = await b.jogadores(2);
    await excluirHa(b.admin, a, 1);
    await excluirHa(b.admin, x, 60 * 24);
    const s = await b.servidor();
    for (const sql of ["select * from king_private.contas_excluidas", "delete from king_private.contas_excluidas",
      "update king_private.contas_excluidas set excluida_em = now() - interval '1 year'", "truncate king_private.contas_excluidas",
      `insert into king_private.contas_excluidas (player_id) values ('${randomUUID()}')`,
      "select * from king_private.expurgo_das_lapides", "update king_private.expurgo_das_lapides set outbox = null",
      "delete from king_private.expurgo_das_lapides", "select king_private.registrar_conta_excluida()"]) {
      await reprova(s.query(sql), /permission denied/, `king_server conseguiu: ${sql}`);
    }
    const r = await expurgar(s, randomUUID(), []);
    afirmar(r.removidas === 1 && JSON.stringify(await lapides(b.admin)) === JSON.stringify([a]), `a porta tirou mais que a vencida: ${JSON.stringify(r)}`);
    // a porta é presa: dono dedicado, SECURITY DEFINER, search_path vazio, trava com prazo — e devolve só contagens
    const f = (await b.admin.query("select pg_get_userbyid(proowner) as dono, prosecdef, proconfig, pg_get_function_result(oid) as ret " +
      "from pg_proc where oid = 'king_private.expurgar_lapides(uuid,uuid[])'::regprocedure")).rows[0];
    afirmar(f.dono === "king_progress_owner" && f.prosecdef && JSON.stringify(f.proconfig) === JSON.stringify(['search_path=""', "lock_timeout=5s"])
      && f.ret === "TABLE(removidas integer, retidas integer)", `porta: ${JSON.stringify(f)}`);
    for (const [papel, pode] of [["king_server", true], ["anon", false], ["authenticated", false], ["service_role", false], ["public", false]]) {
      const p = (await b.admin.query("select has_function_privilege($1, 'king_private.expurgar_lapides(uuid,uuid[])', 'execute') as ok", [papel])).rows[0].ok;
      afirmar(p === pode, `${papel} ${pode ? "não executa" : "executa"} a porta do expurgo`);
    }
    for (const tabela of ["king_private.contas_excluidas", "king_private.expurgo_das_lapides", "king_private.partidas", "public.progresso", "public.xp_eventos"]) {
      const p = (await b.admin.query("select has_table_privilege('king_server', $1, 'insert, update, delete, truncate') as ok", [tabela])).rows[0].ok;
      afirmar(p === false, `king_server escreve em ${tabela}`);
    }
    // NOINHERIT esconde o privilégio de um papel de que ele seja membro — mas SET ROLE não: membro do dono, nunca
    afirmar((await b.admin.query("select pg_has_role('king_server', 'king_progress_owner', 'MEMBER') as m")).rows[0].m === false,
      "king_server é membro do dono das lápides");
  } },
  { id: "R8", nome: "reexecução é idempotente: a 2ª rodada não tira mais nada, a protegida segue retida, o estado só conta a rodada", async fn(b) {
    const [a, x, y] = await b.jogadores(3);
    await excluirHa(b.admin, a, 60 * 24);
    await excluirHa(b.admin, x, 61 * 24);
    await excluirHa(b.admin, y, 2);
    const s = await b.servidor();
    const marcador = randomUUID();
    const r1 = await expurgar(s, marcador, [x]);
    const depois1 = await lapides(b.admin);
    const r2 = await expurgar(s, marcador, [x]);
    const depois2 = await lapides(b.admin);
    afirmar(r1.removidas === 1 && r1.retidas === 1 && r2.removidas === 0 && r2.retidas === 1, `rodadas: ${JSON.stringify([r1, r2])}`);
    afirmar(JSON.stringify(depois1) === JSON.stringify(depois2) && JSON.stringify(depois2) === JSON.stringify([x, y].sort()), `lápides: ${JSON.stringify(depois2)}`);
    const e = await estadoDoExpurgo(b.admin);
    afirmar(e.rodadas === 2 && e.removidas === 1 && e.outbox === marcador, `estado: ${JSON.stringify(e)}`);
  } },
  { id: "R9", semRetencao: true, nome: "a E-2 não toca o crédito: a MESMA função, e o crédito normal com lápide vencida por perto credita como sempre", async fn(b, ctx) {
    const md5 = async () => (await b.admin.query("select md5(prosrc) as m from pg_proc where oid = " +
      "'king_private.creditar_partida(uuid,timestamptz,timestamptz,smallint,smallint,jsonb)'::regprocedure")).rows[0].m;
    const antes = await md5();
    await (await b.supabase()).query(ctx.retencao);
    afirmar(await md5() === antes, "a E-2 mudou a função de crédito");
    const [a, x, z] = await b.jogadores(3);
    await excluirHa(b.admin, z, 60 * 24);
    const s = await b.servidor();
    await expurgar(s, randomUUID(), []);
    const { linhas } = await creditar(s, { ...janelaDaPartida(0), humanos: [{ id: a, posicao: 1 }, { id: x, posicao: 2 }] });
    afirmar(xpDe(linhas, a) === 150 && xpDe(linhas, x) === 130 && await total(b.admin, a) === 150 && await total(b.admin, x) === 130,
      `crédito normal: ${JSON.stringify(linhas)}`);
  } },
  { id: "R10", nome: "cenário do D com o expurgo rodando: conta excluída pelo papel do Auth antes do crédito segue protegendo os demais", async fn(b) {
    const [a, x, velho] = await b.jogadores(3);
    await excluirHa(b.admin, velho, 60 * 24);
    // como no Supabase: quem apaga é o supabase_auth_admin (ver X5)
    await b.admin.query("do $$ begin if not exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') then create role supabase_auth_admin nologin noinherit; end if; end $$");
    await b.admin.query("grant usage on schema auth to supabase_auth_admin");
    await b.admin.query("alter table auth.users owner to supabase_auth_admin");
    const auth = await b.outraAdmin();
    await auth.query("set role supabase_auth_admin");
    await auth.query("delete from auth.users where id = $1", [a]);
    await auth.query("reset role");
    const s = await b.servidor();
    const r = await expurgar(s, randomUUID(), []);
    afirmar(r.removidas === 1 && JSON.stringify(await lapides(b.admin)) === JSON.stringify([a]), `o expurgo levou a lápide jovem: ${JSON.stringify(r)}`);
    const args = { partida: randomUUID(), ...janelaDaPartida(0), humanos: [{ id: a, posicao: 2, participou: false }, { id: x, posicao: 1 }] };
    const { linhas } = await creditar(s, args);
    afirmar(linhas.length === 1 && xpDe(linhas, x) === 150, `crédito com o excluído: ${JSON.stringify(linhas)}`);
    const repetido = await creditar(s, args);
    afirmar(repetido.linhas.length === 1 && repetido.linhas[0].novo === false && await total(b.admin, x) === 150, `repetição: ${JSON.stringify(repetido.linhas)}`);
  } },
  { id: "R11", nome: "rollbacks: pré-E recusa com a E-2; o da E-2 tira só a porta e MANTÉM a prova de exclusão; pós-E com expurgo no meio não aborta à toa", async fn(b, ctx) {
    await b.admin.query("alter table public.players owner to supa_postgres"); // como no Supabase: o postgres é dono de players
    const sp = await b.supabase();
    // (a) sem lápide nenhuma e com a E-2: o pré-E recusa e não muda nada
    await reprova(sp.query(ctx.rollbackCredito), /retenção das lápides \(E-2\)/, "o rollback pré-E rodou com a E-2 aplicada");
    await sp.query("rollback").catch(() => {});
    const intacto = await b.admin.query("select to_regclass('king_private.contas_excluidas') is not null as tabela, " +
      "exists (select 1 from pg_trigger where tgname = 'players_lapide_da_exclusao') as gatilho");
    afirmar(intacto.rows[0].tabela && intacto.rows[0].gatilho, "o rollback pré-E recusado mexeu em algo");
    // (b) com remoção feita: o rollback da E-2 tira a porta, devolve o gatilho do D e MANTÉM o estado
    const [a, x, y] = await b.jogadores(3);
    await excluirHa(b.admin, a, 60 * 24);
    const s = await b.servidor();
    const marcador = randomUUID();
    afirmar((await expurgar(s, marcador, [])).removidas === 1, "a vencida não saiu");
    await excluirHa(b.admin, x, 1);
    const rb = [].concat(await sp.query(ctx.rollbackRetencao)).at(-1).rows[0];
    afirmar(rb?.resultado === "ROLLBACK E-2 APLICADO" && rb.sem_expurgo && rb.estado_mantido && Number(rb.lapides_preservadas) === 1,
      `rollback da E-2: ${JSON.stringify(rb)}`);
    const def = (await b.admin.query("select pg_get_functiondef('king_private.registrar_conta_excluida()'::regprocedure) as d")).rows[0].d;
    afirmar(def.includes("do nothing") && !def.includes("greatest"), "o gatilho da lápide não voltou ao texto do passo D");
    await reprova(sp.query(ctx.rollbackCredito), /ROLLBACK RECUSADO/, "o pré-E rodou depois de uma exclusão real");
    await sp.query("rollback").catch(() => {});
    // (c) reaplicar a E-2 reaproveita o estado (mesmo marcador) — e o pós-E com um expurgo no meio aplica
    await sp.query(ctx.retencao);
    afirmar((await estadoDoExpurgo(b.admin)).outbox === marcador, "a reaplicação perdeu o marcador registrado");
    await excluirHa(b.admin, y, 60 * 24);
    const rbConn = await b.supabase();
    const rollback = rbConn.query(comPausaNoPosE(ctx.rollbackCreditoPosE)).then((r) => ({ linha: [].concat(r).at(-1).rows[0] }), (e) => ({ erro: e.message }));
    const prazo = Date.now() + 10_000;
    while ((await b.admin.query("select count(*)::int as n from pg_locks where pid = $1 and relation = 'king_private.contas_excluidas'::regclass and granted",
      [rbConn.processID])).rows[0].n === 0) {
      if (Date.now() > prazo) throw new Error("o rollback pós-E não chegou na lápide");
      await new Promise((ok) => setTimeout(ok, 5));
    }
    const expurgo = expurgar(s, marcador, []).then((r) => r, (e) => ({ erro: e.code }));
    const r = await rollback;
    const e = await expurgo;
    afirmar(r.linha?.resultado === "ROLLBACK PÓS-E APLICADO", `rollback pós-E com um expurgo no meio: ${r.erro ?? JSON.stringify(r.linha)}`);
    // o expurgo esperou a trava e rodou depois — ou, numa máquina lenta, desistiu pela trava (55P03)
    afirmar(e.removidas === 1 || e.erro === "55P03", `o expurgo que esperou o rollback: ${JSON.stringify(e)}`);
    if (e.erro) await expurgar(s, marcador, []);
    afirmar(!(await lapides(b.admin)).includes(y), "a vencida não saiu depois do rollback pós-E");
  } },
  { id: "R11b", nome: "rollback da E-2 SEM remoção nenhuma: o estado sai junto, e o rollback pré-E do passo D volta a valer", async fn(b, ctx) {
    await b.admin.query("alter table public.players owner to supa_postgres");
    const sp = await b.supabase();
    const rb = [].concat(await sp.query(ctx.rollbackRetencao)).at(-1).rows[0];
    afirmar(rb?.resultado === "ROLLBACK E-2 APLICADO" && rb.sem_expurgo && rb.estado_mantido === false, `rollback da E-2: ${JSON.stringify(rb)}`);
    await sp.query(ctx.rollbackCredito);
    const fim = await b.admin.query("select to_regclass('king_private.contas_excluidas') is null as sem_lapide, " +
      "not exists (select 1 from pg_trigger where tgname = 'players_lapide_da_exclusao') as sem_gatilho, " +
      "position('contas_excluidas' in pg_get_functiondef('king_private.creditar_partida(uuid,timestamptz,timestamptz,smallint,smallint,jsonb)'::regprocedure)) = 0 as original");
    afirmar(fim.rows[0].sem_lapide && fim.rows[0].sem_gatilho && fim.rows[0].original, `depois do pré-E: ${JSON.stringify(fim.rows[0])}`);
  } },
  { id: "R12", nome: "a lápide guarda a exclusão MAIS RECENTE: um id excluído de novo não herda a idade da primeira e não sai antes do prazo", async fn(b) {
    const [a] = await b.jogadores(1);
    await excluirHa(b.admin, a, 31 * 24); // a 1ª exclusão, já vencida
    await b.admin.query("insert into auth.users (id) values ($1)", [a]); // o mesmo id volta (o gatilho da identidade recria o perfil)
    await b.admin.query("delete from auth.users where id = $1", [a]); // e é excluído de novo agora
    const idade = (await b.admin.query("select extract(epoch from now() - excluida_em)::int as s from king_private.contas_excluidas where player_id = $1", [a])).rows[0].s;
    afirmar(idade < 120, `a lápide ficou com a idade da 1ª exclusão: ${idade} s`);
    const r = await expurgar(await b.servidor(), randomUUID(), []);
    afirmar(r.removidas === 0 && (await lapides(b.admin)).length === 1, `a lápide de uma exclusão de agora saiu: ${JSON.stringify(r)}`);
  } },
  // ── PASSO D2: o ARQUIVO que o Tito cola no SQL Editor de Production (partes + E-2 verbatim) ──
  { id: "R13", semRetencao: true, nome: "D2 — o arquivo é o que as partes e a E-2 montam; pelo papel do SQL Editor, sobre o banco de hoje (XP, lápide jovem e VENCIDAS): aplica, confere e NÃO tira lápide nenhuma; o servidor antigo segue creditando", async fn(b, ctx) {
    const { montarRollout } = await import(new URL("scripts/montar-rollout-retencao.mjs", RAIZ).href);
    afirmar(ler("supabase/rollout/retencao-aplicar.sql") === montarRollout(), "supabase/rollout/retencao-aplicar.sql está desatualizado (rode node scripts/montar-rollout-retencao.mjs)");
    afirmar(montarRollout().includes(RETENCAO), "a E-2 não entra verbatim no arquivo do D2");
    afirmar(montarRollout().includes(createHash("sha256").update(RETENCAO).digest("hex")), "o cabeçalho do D2 não traz o sha256 da E-2");
    // o banco de hoje: XP no ledger e lápides — uma jovem, duas vencidas (uma de mais de um ano)
    const [a, x, jovem, v1, v2] = await b.jogadores(5);
    const s = await b.servidor();
    await creditar(s, { ...janelaDaPartida(0), humanos: [{ id: a, posicao: 1 }, { id: x, posicao: 2 }] });
    await excluirHa(b.admin, jovem, 2);
    await excluirHa(b.admin, v1, 31 * 24);
    await excluirHa(b.admin, v2, 400 * 24);
    const antes = { lapides: await lapidesComHora(b.admin), ledger: await resumoDoLedger(b.admin), credito: await md5DoCredito(b.admin) };
    const rel = [].concat(await (await b.supabase()).query(textoD2(ctx))).at(-1).rows[0];
    afirmar(rel?.resultado === "RETENÇÃO DAS LÁPIDES (E-2) APLICADA E CONFERIDA" && rel.expurgo === true && rel.servidor_executa === true
      && Number(rel.estado) === 1 && rel.marcador_vazio_ate_o_passo_s === true && Number(rel.rodadas) === 0 && Number(rel.lapides_removidas) === 0
      && Number(rel.lapides) === 3 && Number(rel.vencidas_esperando_o_passo_s) === 2, `relatório do D2: ${JSON.stringify(rel)}`);
    afirmar(JSON.stringify(await lapidesComHora(b.admin)) === JSON.stringify(antes.lapides), "o D2 mexeu nas lápides");
    afirmar(JSON.stringify(await resumoDoLedger(b.admin)) === JSON.stringify(antes.ledger), "o D2 mexeu no ledger");
    afirmar(await md5DoCredito(b.admin) === antes.credito, "o D2 mudou a função de crédito");
    // o servidor ANTIGO (sem expurgo, antes do passo S): crédito normal, e quem excluiu a conta é pulado
    const { linhas } = await creditar(s, { ...janelaDaPartida(1), humanos: [{ id: a, posicao: 1 }, { id: v1, posicao: 2, participou: false }] });
    afirmar(linhas.length === 1 && xpDe(linhas, a) > 0, `crédito do servidor antigo depois do D2: ${JSON.stringify(linhas)}`);
    afirmar((await lapides(b.admin)).length === 3, "uma lápide saiu sem ninguém chamar o expurgo");
  } },
  { id: "R14", semRetencao: true, nome: "D2 — com defeito (lápide apagada, expurgo na instalação, GRANT a mais, o D desfeito) ou derrubado no meio, NADA é gravado; colado de novo, recusa na parte 1; a E-2 solta reaplicada também não muda nada", async fn(b, ctx) {
    const [jovem, velha] = await b.jogadores(2);
    await excluirHa(b.admin, jovem, 2);
    await excluirHa(b.admin, velha, 45 * 24);
    const retrato = async () => JSON.stringify({ acl: (await b.admin.query(RETRATO_DE_PRIVILEGIOS)).rows, lapides: await lapidesComHora(b.admin), e2: await pedacosDaE2(b.admin) });
    const antes = await retrato();
    afirmar(JSON.parse(antes).e2 === "nenhum", `o banco de hoje já tem pedaço da E-2: ${JSON.parse(antes).e2}`);
    // (a) cada defeito, dentro do arquivo do D2: aborta na conferência e nada fica
    const comoDono = (sql) => mutar(ctx.retencao, [["reset role;\n\nrevoke all on function king_private.expurgar_lapides", sql + "\nreset role;\n\nrevoke all on function king_private.expurgar_lapides"]]);
    const defeitos = [
      ["lápide vencida apagada na instalação", comoDono("delete from king_private.contas_excluidas where excluida_em < now() - interval '720 hours';"), /CONFERÊNCIA 1 FALHOU/],
      ["marcador registrado na instalação", comoDono("update king_private.expurgo_das_lapides set outbox = gen_random_uuid();"), /CONFERÊNCIA 2 FALHOU/],
      ["GRANT a mais (sem as conferências da própria E-2)", mutar(ctx.retencao, [[GRANT_DO_EXPURGO, GRANT_DO_EXPURGO.replace("to king_server;", "to king_server, anon;")], [CONFERENCIAS_RETENCAO, ""]]), /CONFERÊNCIA 4 FALHOU/],
      ["gatilho da lápide de volta ao texto do D", mutar(ctx.retencao, [["on conflict (player_id) do update set excluida_em = greatest(x.excluida_em, excluded.excluida_em);", "on conflict (player_id) do nothing;"]]), /CONFERÊNCIA 6 FALHOU/],
      ["GRANT de COLUNA na lápide para o servidor", comoDono("grant select (player_id) on king_private.contas_excluidas to king_server;"), /CONFERÊNCIA 5 FALHOU/],
    ];
    for (const [rotulo, migracao, motivo] of defeitos) {
      const c = await b.supabase();
      await reprova(c.query(textoD2(ctx, migracao)), motivo, `o D2 com defeito (${rotulo}) passou pelas conferências`);
      await c.query("rollback").catch(() => {}); // como o Tito faria, para limpar a sessão
      afirmar(await retrato() === antes, `o D2 que falhou (${rotulo}) deixou algo gravado`);
    }
    // (b) a conexão cai no meio da transação (depois da E-2, antes do COMMIT): nada fica
    const caindo = await conexaoDoSqlEditorDerrubavel(b);
    const meio = caindo.query(textoD2({ ...ctx, d2Conferencias: "select pg_sleep(30);\n" + ctx.d2Conferencias })).catch((e) => e);
    await esperarTrava(b, caindo.processID, "king_private.contas_excluidas");
    await esperarDormindo(b, caindo.processID);
    await b.admin.query("select pg_terminate_backend($1)", [caindo.processID]);
    afirmar((await meio) instanceof Error, "o D2 derrubado no meio terminou como se nada fosse");
    afirmar(await retrato() === antes, "o D2 derrubado no meio deixou algo gravado");
    // (c) o arquivo de verdade aplica; colado de novo, recusa na parte 1 e nada muda
    const sp = await b.supabase();
    const rel = [].concat(await sp.query(textoD2(ctx))).at(-1).rows[0];
    afirmar(rel?.resultado === "RETENÇÃO DAS LÁPIDES (E-2) APLICADA E CONFERIDA", `relatório: ${JSON.stringify(rel)}`);
    const aplicado = await retrato();
    const c2 = await b.supabase();
    await reprova(c2.query(textoD2(ctx)), /ROLLOUT D2 ABORTADO \(parte 1\)/, "o D2 rodou duas vezes");
    await c2.query("rollback").catch(() => {});
    afirmar(await retrato() === aplicado, "o D2 repetido mexeu em algo");
    // (d) a E-2 SOLTA colada de novo por engano: falha inteira (a porta já existe) e nada muda
    const c3 = await b.supabase();
    await reprova(c3.query(ctx.retencao), /already exists|já existe/, "a E-2 reaplicada por cima do D2 não falhou");
    await c3.query("rollback").catch(() => {});
    afirmar(await retrato() === aplicado && (await estadoDoExpurgo(b.admin)).rodadas === 0, "a E-2 reaplicada mexeu em algo");
  } },
  { id: "R15", semRetencao: true, nome: "D2 — checkpoints: o 1 diz pronto antes e não depois; o 3 diz tudo_certo depois, com o crédito e as lápides iguais aos do 1; o rollback da E-2 logo em seguida devolve o banco ao retrato de antes", async fn(b, ctx) {
    const [jovem, velha] = await b.jogadores(2);
    await excluirHa(b.admin, jovem, 3);
    await excluirHa(b.admin, velha, 50 * 24);
    // como no Supabase: o postgres do SQL Editor lê auth.users (a consulta de anomalia do checkpoint 1)
    await b.admin.query("grant usage on schema auth to supa_postgres; grant select on auth.users to supa_postgres");
    const sp = await b.supabase();
    const um = async () => (await sp.query(CHECKPOINT_D2_ANTES)).rows[0];
    const tres = async () => (await sp.query(CHECKPOINT_D2_DEPOIS)).rows[0];
    const acl = async () => JSON.stringify((await b.admin.query(RETRATO_DE_PRIVILEGIOS)).rows);
    const antes = await um();
    afirmar(antes.pronto_para_aplicar === true && antes.passo_d_inteiro === true && antes.e2_ausente === true && antes.aplicador_herda_o_dono === true
      && antes.servidor_fora_do_dono === true && Number(antes.lapides) === 2 && Number(antes.vencidas_720h) === 1
      && antes.lapide_de_conta_viva !== null && Number(antes.lapide_de_conta_viva) === 0 && antes.rollback_pre_e_do_d_ainda_vale === false
      && antes.api_executa_credito === false && antes.alguem_le_ou_escreve_lapide === false && Number(antes.progresso_divergente_do_ledger) === 0,
    `checkpoint 1 antes: ${JSON.stringify(antes)}`);
    afirmar((await tres()).tudo_certo === false, "o checkpoint 3 disse tudo_certo antes do D2");
    // o arquivo CORTADO antes do COMMIT, conferido na MESMA sessão: o checkpoint 3 não pode dizer tudo_certo
    const cortado = await b.supabase();
    const texto = textoD2(ctx);
    await cortado.query(texto.slice(0, texto.indexOf("\ncommit;\n")));
    const naMesma = (await cortado.query(CHECKPOINT_D2_DEPOIS)).rows[0];
    afirmar(naMesma.tudo_certo === false && naMesma.transacao_aberta === true, `checkpoint 3 com o D2 sem COMMIT: ${JSON.stringify(naMesma)}`);
    await cortado.query("rollback");
    afirmar(await pedacosDaE2(b.admin) === "nenhum", "o D2 cortado deixou pedaço da E-2");
    const aclAntes = await acl();
    await sp.query(textoD2(ctx));
    const depois1 = await um();
    afirmar(depois1.pronto_para_aplicar === false && depois1.e2_ausente === false, `checkpoint 1 depois do D2: ${JSON.stringify(depois1)}`);
    const depois3 = await tres();
    afirmar(depois3.tudo_certo === true && depois3.funcao_de_expurgo_existe === true && depois3.servidor_executa_expurgo === true
      && depois3.alguem_le_ou_escreve_lapide_ou_estado === false && depois3.rollback_e2_tira_tambem_o_estado === true
      && depois3.credito_md5 === antes.credito_md5 && Number(depois3.lapides) === 2 && Number(depois3.vencidas_720h) === 1
      && Number(depois3.progresso_divergente_do_ledger) === 0, `checkpoint 3 depois do D2: ${JSON.stringify(depois3)}`);
    // o rollback da E-2, logo depois: sem remoção, o estado sai junto — e o banco volta ao retrato de antes
    const rb = [].concat(await sp.query(ctx.rollbackRetencao)).at(-1).rows[0];
    afirmar(rb?.resultado === "ROLLBACK E-2 APLICADO" && rb.sem_expurgo && rb.estado_mantido === false && Number(rb.lapides_preservadas) === 2,
      `rollback da E-2 depois do D2: ${JSON.stringify(rb)}`);
    afirmar(await acl() === aclAntes, "o rollback da E-2 não devolveu os privilégios de antes do D2");
    const de_novo = await um();
    afirmar(de_novo.pronto_para_aplicar === true && de_novo.credito_md5 === antes.credito_md5 && Number(de_novo.lapides) === 2,
      `checkpoint 1 depois do rollback: ${JSON.stringify(de_novo)}`);
    afirmar((await tres()).tudo_certo === false, "o checkpoint 3 disse tudo_certo depois do rollback");
  } },
  { id: "R15b", semSequencia: true, nome: "D2 — num banco SEM o passo D, os checkpoints não dão erro: o 1 diz não pronto (passo D incompleto) e o 3 diz não tudo_certo; o arquivo do D2 recusa na parte 1", async fn(b, ctx) {
    const sp = await b.supabase();
    const um = (await sp.query(CHECKPOINT_D2_ANTES)).rows[0];
    afirmar(um.pronto_para_aplicar === false && um.passo_d_inteiro === false && um.lapides === null, `checkpoint 1 sem o D: ${JSON.stringify(um)}`);
    afirmar((await sp.query(CHECKPOINT_D2_DEPOIS)).rows[0].tudo_certo === false, "o checkpoint 3 disse tudo_certo sem o D");
    await reprova(sp.query(textoD2(ctx)), /ROLLOUT D2 ABORTADO \(parte 1\): o passo D/, "o D2 rodou sem o passo D");
    await sp.query("rollback").catch(() => {});
    afirmar(await pedacosDaE2(b.admin) === "nenhum", "o D2 recusado deixou pedaço da E-2");
  } },
  { id: "R16", semRetencao: true, nome: "D2 com o servidor ANTIGO no ar: a exclusão de conta que chega no meio ESPERA o COMMIT (e grava a lápide depois dele); o crédito de XP não espera; nada chama o expurgo", async fn(b, ctx) {
    const [a, x, sai, velha] = await b.jogadores(4);
    await excluirHa(b.admin, velha, 40 * 24);
    const s = await b.servidor();
    // uma pausa logo DEPOIS do retrato (a lápide já travada) e ANTES da E-2: a janela em que a conta sai
    const sp = await b.supabase();
    const d2 = dispararSql(sp, textoD2({ ...ctx, d2Antes: ctx.d2Antes + "select pg_sleep(3);\n" }));
    await esperarTrava(b, d2.pid, "king_private.contas_excluidas");
    const saida = dispararSql(await b.outraAdmin(), `delete from auth.users where id = '${sai}'`);
    afirmar(await paradaOuTerminou(b, saida, [d2.pid]) === "parada", "a exclusão de conta não esperou o D2 (a lápide não estava travada)");
    const { linhas } = await creditar(s, { ...janelaDaPartida(0), humanos: [{ id: a, posicao: 1 }, { id: x, posicao: 2 }] });
    afirmar(!d2.estado.terminou && linhas.length === 2, "o crédito de XP esperou o D2");
    const rel = [].concat(await d2.p).at(-1).rows[0];
    afirmar(rel?.resultado === "RETENÇÃO DAS LÁPIDES (E-2) APLICADA E CONFERIDA", `relatório do D2: ${JSON.stringify(rel)}`);
    await saida.p;
    const l = await lapides(b.admin);
    afirmar(l.includes(sai) && l.includes(velha) && l.length === 2, `lápides depois do D2 com a exclusão no meio: ${JSON.stringify(l)}`);
    const e = await estadoDoExpurgo(b.admin);
    afirmar(e.rodadas === 0 && e.removidas === 0 && e.outbox === null, `alguém chamou o expurgo: ${JSON.stringify(e)}`);
  } },
  { id: "S23", semSequencia: true, nome: "o ARQUIVO do rollout: igual à migração; com defeito (backfill), aborta e não grava NADA; repetido, recusa na parte 1", async fn(b, ctx) {
    // (a) o arquivo que o Tito cola é exatamente o que as partes e a migração montam hoje
    const { montarRollout } = await import(new URL("scripts/montar-rollout-sequencia.mjs", RAIZ).href);
    afirmar(ler("supabase/rollout/sequencia-aplicar.sql") === montarRollout(), "supabase/rollout/sequencia-aplicar.sql está desatualizado (rode node scripts/montar-rollout-sequencia.mjs)");
    afirmar(montarRollout().includes(SEQUENCIA), "a migração não entra verbatim no arquivo do rollout");
    const [a, x] = await b.jogadores(2);
    const s = await b.servidor();
    const hoje = diaSP(new Date());
    for (const k of [2, 1]) await creditar(s, { ...terminandoEm(`${diaMenos(hoje, k)}T12:00:00-03:00`), humanos: dupla(a, x) });
    const antes = await resumoDoLedger(b.admin);
    const nadaDaSequencia = async () => (await b.admin.query("select to_regclass('king_private.sequencia_inicio') is null " +
      "and not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'progresso' and column_name like 'sequencia%') " +
      "and to_regprocedure('public.dia_de_sao_paulo(timestamptz)') is null as limpo")).rows[0].limpo;
    // (b) uma migração com BACKFILL dentro do arquivo do rollout: a conferência pega, e nada é gravado
    const comBackfill = mutar(SEQUENCIA, MUTACOES["seq-backfill"].trocasSeq);
    const c1 = await b.outraAdmin();
    await reprova(c1.query(textoDoRollout(comBackfill)), /CONFERÊNCIA [0-9] FALHOU/, "o rollout com backfill passou pelas conferências");
    await c1.query("rollback").catch(() => {}); // como o Tito faria, para limpar a sessão
    afirmar(await nadaDaSequencia(), "o rollout que falhou deixou objeto da sequência gravado");
    afirmar(JSON.stringify(await resumoDoLedger(b.admin)) === JSON.stringify(antes), "o rollout que falhou mexeu no ledger");
    // (c) o arquivo de verdade: aplica e confere
    const rel = [].concat(await b.admin.query(textoDoRollout(ctx.sequencia))).at(-1).rows[0];
    afirmar(rel?.resultado === "SEQUÊNCIA APLICADA E CONFERIDA", `relatório: ${JSON.stringify(rel)}`);
    const m = await marco(b.admin);
    // (d) colado de novo, por engano: recusa na parte 1, e nada muda
    const c2 = await b.outraAdmin();
    await reprova(c2.query(textoDoRollout(ctx.sequencia)), /ROLLOUT ABORTADO \(parte 1\)/, "o rollout rodou duas vezes");
    await c2.query("rollback").catch(() => {});
    afirmar(JSON.stringify(await marco(b.admin)) === JSON.stringify(m), "o rollout repetido mexeu no marco");
  } },
];

// ─────────────────────────── execução ───────────────────────────

async function rodar(testes, modelos, { esperaReprovar = false } = {}) {
  const resultados = [];
  for (const t of testes) {
    const b = await bancoDeTeste(t.semRetencao ? modelos.semRetencao : t.semSequencia ? modelos.semSequencia : t.janela ? modelos.janela : modelos.plano);
    let erro = null;
    const ctx = {
      sequencia: modelos.textoSequencia, retencao: modelos.textoRetencao ?? RETENCAO,
      rollbackRetencao: modelos.rollbackRetencao ?? ROLLBACK_RETENCAO, rollbackCredito: modelos.rollbackCredito ?? ROLLBACK_CREDITO,
      rollbackCreditoPosE: modelos.rollbackCreditoPosE ?? ROLLBACK_CREDITO_POS_E,
      d2Antes: modelos.d2Antes ?? D2_ANTES, d2Conferencias: modelos.d2Conferencias ?? D2_CONFERENCIAS,
    };
    try { await t.fn(b, ctx); } catch (e) { erro = e; } finally { await b.fechar(); }
    resultados.push({ t, erro });
    const marca = esperaReprovar ? (erro ? "🔴 RED" : "⚠️  PASSOU") : (erro ? "✗" : "✓");
    console.log(`   ${marca} ${t.id} ${t.nome}${erro ? `\n        → ${String(erro.message).split("\n")[0]}` : ""}`);
  }
  return resultados;
}

const PROVAS = process.argv.includes("--provas");
const dir = mkdtempSync(join(tmpdir(), "king-progresso-sql-"));
let banco = null;
let falhou = false;
try {
  PORTA = await portaLivre();
  banco = new EmbeddedPostgres({
    databaseDir: join(dir, "data"), port: PORTA, user: "postgres", password: SENHA_ADMIN,
    persistent: false, onLog: () => {}, onError: () => {},
    // SCRAM como no Supabase: todo login aqui é a troca SCRAM completa (o T22 depende disso).
    authMethod: "scram-sha-256",
    // UTF-8 como no Supabase. Sem isto, no Windows o cluster nasce em WIN1252 e recusa os
    // comentários da própria migração.
    initdbFlags: ["--encoding=UTF8", "--locale=C"],
  });
  await banco.initialise();
  await banco.start();
  const v = await conectar("postgres");
  const versao = (await v.query("select current_setting('server_version') v")).rows[0].v;
  await v.end();
  console.log(`\nPROGRESSO — testes SQL em Postgres ${versao} descartável (porta ${PORTA})\n`);

  // Modelos: as migrações ORIGINAIS, a mesma com a janela de corrida alargada, e o banco como está
  // em Production hoje (sem a sequência), onde a migração da sequência é aplicada pelo próprio teste.
  await criarModelo("modelo_plano", PROGRESSO, SEQUENCIA, CREDITO, RETENCAO);
  await criarModelo("modelo_janela", comJanela(PROGRESSO), SEQUENCIA, comJanela(CREDITO), RETENCAO);
  await criarModelo("modelo_sem_sequencia", PROGRESSO, null);
  // O banco de hoje em Production + o passo D: é nele que R6/R9 aplicam a E-2 com o papel do Supabase.
  await criarModelo("modelo_sem_retencao", PROGRESSO, SEQUENCIA, CREDITO);
  // O LOGIN do servidor existe SÓ neste banco descartável, com senha aleatória desta execução.
  const adm = await conectar("postgres");
  await adm.query(`alter role king_server login password '${SENHA_SERVIDOR}'`);
  await adm.query(`create role supa_postgres login nosuperuser inherit password '${SENHA_SUPABASE}'`);
  await adm.query("grant king_progress_owner to supa_postgres");
  await adm.end();

  if (PROVAS) {
    console.log("RED — cada proteção removida em memória; os testes que dependem dela PRECISAM reprovar\n");
    for (const [nome, m] of Object.entries(MUTACOES)) {
      const mutado = mutar(PROGRESSO, m.trocas ?? []);
      const mutadoSeq = mutar(SEQUENCIA, m.trocasSeq ?? []);
      const sufixo = nome.replace(/-/g, "_");
      const mutadoCredito = mutar(mutarSePresente(CREDITO, m.trocas ?? []), m.trocasCredito ?? []);
      const mutadoRetencao = mutar(RETENCAO, m.trocasRetencao ?? []);
      await criarModelo(`modelo_plano_${sufixo}`, mutado, mutadoSeq, mutadoCredito, mutadoRetencao);
      await criarModelo(`modelo_janela_${sufixo}`, comJanela(mutado), mutadoSeq, comJanela(mutadoCredito), mutadoRetencao);
      console.log(`  mutação: ${nome}`);
      const alvos = TESTES.filter((t) => m.alvos.includes(t.id));
      if (alvos.length !== m.alvos.length) throw new Error(`mutação ${nome}: alvo inexistente em ${m.alvos.join(",")}`);
      const r = await rodar(alvos, { plano: `modelo_plano_${sufixo}`, janela: `modelo_janela_${sufixo}`,
        semSequencia: "modelo_sem_sequencia", semRetencao: "modelo_sem_retencao", textoSequencia: mutadoSeq, textoRetencao: mutadoRetencao,
        rollbackRetencao: mutar(ROLLBACK_RETENCAO, m.trocasRollbackRetencao ?? []),
        rollbackCredito: mutar(ROLLBACK_CREDITO, m.trocasRollbackCredito ?? []),
        rollbackCreditoPosE: mutar(ROLLBACK_CREDITO_POS_E, m.trocasRollbackPosE ?? []),
        d2Antes: mutar(D2_ANTES, m.trocasD2Antes ?? []), d2Conferencias: mutar(D2_CONFERENCIAS, m.trocasD2Conferencias ?? []) }, { esperaReprovar: true });
      const passaram = r.filter((x) => !x.erro).map((x) => x.t.id);
      if (passaram.length) { falhou = true; console.log(`   ✗ MUTAÇÃO NÃO DETECTADA por: ${passaram.join(", ")}`); }
    }
    console.log("");
  }

  console.log("GREEN — migração original\n");
  const r = await rodar(TESTES, { plano: "modelo_plano", janela: "modelo_janela", semSequencia: "modelo_sem_sequencia",
    semRetencao: "modelo_sem_retencao", textoSequencia: SEQUENCIA, textoRetencao: RETENCAO });
  const falhas = r.filter((x) => x.erro).length;
  if (falhas) falhou = true;
  console.log(`\n${falhou ? "❌ REPROVADO" : "✅ APROVADO"} — ${r.length - falhas}/${r.length} testes verdes${PROVAS ? `, ${Object.keys(MUTACOES).length} mutações` : ""}`);
} catch (e) {
  falhou = true;
  console.error("\n❌ ERRO DE INFRAESTRUTURA:", e?.message ?? e);
} finally {
  if (banco) await banco.stop().catch(() => {});
  rmSync(dir, { recursive: true, force: true });
}
process.exit(falhou ? 1 : 0);
