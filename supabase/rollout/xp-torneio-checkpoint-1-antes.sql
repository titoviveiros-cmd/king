-- XP DE TORNEIO — CHECKPOINT 1 (ANTES). SÓ LEITURA. SQL Editor, projeto king. Não grava nada.
-- Esperado: todas as linhas com ok = true e VEREDITO = true. Qualquer false → NÃO aplicar.
with c(verificacao, ok) as (values
  ('v2 (penalidade do Rei) aplicada', to_regprocedure('king_private.creditar_partida_v2(uuid,timestamptz,timestamptz,smallint,smallint,jsonb)') is not null),
  ('xp de torneio AINDA não aplicado', to_regclass('king_private.torneios') is null and to_regclass('king_private.politica_xp') is null),
  ('papel king_server existe', exists (select 1 from pg_roles where rolname = 'king_server')),
  ('papel king_progress_owner existe', exists (select 1 from pg_roles where rolname = 'king_progress_owner')),
  ('livro íntegro: saldo = soma dos lançamentos', not exists (select 1 from public.progresso g
      where g.xp_total <> (select coalesce(sum(e.xp_delta), 0) from public.xp_eventos e where e.player_id = g.player_id))),
  ('nenhum lançamento acima de 150 (teto da v2)', not exists (select 1 from public.xp_eventos where xp_delta > 150)),
  ('só lançamentos de partida no livro', not exists (select 1 from public.xp_eventos where motivo <> 'partida_concluida'))
)
select verificacao, ok from c
union all
select 'VEREDITO', bool_and(ok) from c;
