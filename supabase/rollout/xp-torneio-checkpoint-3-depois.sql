-- XP DE TORNEIO — CHECKPOINT 3 (DEPOIS). SÓ LEITURA. Rodar logo depois do xp-torneio-aplicar.sql.
-- Esperado: todas as linhas com ok = true e VEREDITO = true. A política tem de estar DESLIGADA.
with c(verificacao, ok) as (values
  ('tabelas do torneio criadas', to_regclass('king_private.torneios') is not null and to_regclass('king_private.politica_xp') is not null),
  ('política DESLIGADA', (select not torneio_ativo from king_private.politica_xp where id)),
  ('função de crédito existe e é SECURITY DEFINER', coalesce((select prosecdef from pg_proc where oid = to_regprocedure('king_private.creditar_torneio_v1(uuid,text,smallint,timestamptz,jsonb)')), false)),
  ('dono da função = king_progress_owner', coalesce((select pg_get_userbyid(proowner) = 'king_progress_owner' from pg_proc where oid = to_regprocedure('king_private.creditar_torneio_v1(uuid,text,smallint,timestamptz,jsonb)')), false)),
  ('servidor pode creditar torneio', has_function_privilege('king_server', 'king_private.creditar_torneio_v1(uuid,text,smallint,timestamptz,jsonb)', 'execute')),
  ('cliente NÃO pode creditar', not has_function_privilege('authenticated', 'king_private.creditar_torneio_v1(uuid,text,smallint,timestamptz,jsonb)', 'execute')
                              and not has_function_privilege('anon', 'king_private.creditar_torneio_v1(uuid,text,smallint,timestamptz,jsonb)', 'execute')),
  ('servidor NÃO lê as tabelas do torneio', not has_table_privilege('king_server', 'king_private.torneios', 'select')
                                          and not has_table_privilege('king_server', 'king_private.politica_xp', 'update')),
  ('humanos efetivos contados pelo banco (colunas e funções)',
      (select count(*) = 5 from information_schema.columns where table_schema = 'king_private' and table_name = 'torneios'
         and column_name in ('humanos_efetivos', 'efetivos_ate_o_fim', 'fatos_sha256', 'reenvios_divergentes', 'divergiu_em'))
      and to_regprocedure('king_private.conta_efetiva_v1(text,jsonb)') is not null
      and to_regprocedure('king_private.mesas_coerentes_v1(text,jsonb)') is not null),
  ('servidor NÃO executa as funções de cálculo', not has_function_privilege('king_server', 'king_private.xp_do_torneio_v1(text,smallint,jsonb,integer)', 'execute')
                                              and not has_function_privilege('king_server', 'king_private.conta_efetiva_v1(text,jsonb)', 'execute')
                                              and not has_function_privilege('king_server', 'king_private.mesas_coerentes_v1(text,jsonb)', 'execute')),
  ('v2 intacta (função)', to_regprocedure('king_private.creditar_partida_v2(uuid,timestamptz,timestamptz,smallint,smallint,jsonb)') is not null),
  ('teto da partida segue 150', exists (select 1 from pg_constraint where conname = 'xp_eventos_delta'
      and pg_get_constraintdef(oid) like '%partida_concluida%' and pg_get_constraintdef(oid) like '%150%')),
  ('nenhum crédito de torneio ainda', not exists (select 1 from public.xp_eventos where motivo = 'torneio_concluido')),
  ('livro íntegro: saldo = soma dos lançamentos', not exists (select 1 from public.progresso g
      where g.xp_total <> (select coalesce(sum(e.xp_delta), 0) from public.xp_eventos e where e.player_id = g.player_id)))
)
select verificacao, ok from c
union all
select 'VEREDITO', bool_and(ok) from c;
