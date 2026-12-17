-- XP DE TORNEIO — AUDITORIA. SÓ LEITURA. Rodar a qualquer momento (diária durante as primeiras semanas).
-- "alerta" = true pede investigação. Não mostra e-mail nem id de jogador.
with dia as (
  select e.player_id, (t.encerrado_em at time zone 'America/Sao_Paulo')::date as d, (t.humanos_efetivos = 1) as um_humano,
         count(*) filter (where e.xp_delta > 0) as positivos
  from public.xp_eventos e join king_private.torneios t on t.id = e.torneio_id
  where e.motivo = 'torneio_concluido'
  group by 1, 2, 3
),
-- Duplas de contas nos torneios com 2 humanos EFETIVOS dos últimos 7 dias (só a contagem; nenhuma conta
-- aparece). É triagem, não prova: com uma 3ª conta parada no elenco, os pares com ela também entram.
duplas as (
  select a.player_id as x, b.player_id as y, count(*) as vezes
  from public.xp_eventos a
  join public.xp_eventos b on b.torneio_id = a.torneio_id and b.player_id > a.player_id
  join king_private.torneios t on t.id = a.torneio_id
  where a.motivo = 'torneio_concluido' and b.motivo = 'torneio_concluido' and t.humanos_efetivos = 2 and t.encerrado_em > now() - interval '7 days'
  group by 1, 2
)
select item, valor, alerta from (values
  ('política ativa', (select torneio_ativo::text from king_private.politica_xp where id), false),
  ('torneios creditados', (select count(*)::text from king_private.torneios), false),
  ('lançamentos de torneio', (select count(*)::text from public.xp_eventos where motivo = 'torneio_concluido'), false),
  ('XP total de torneio', (select coalesce(sum(xp_delta), 0)::text from public.xp_eventos where motivo = 'torneio_concluido'), false),
  ('lançamentos de torneio nas últimas 24 h', (select count(*)::text from public.xp_eventos e join king_private.torneios t on t.id = e.torneio_id
      where t.encerrado_em > now() - interval '24 hours'), false),
  ('saldos divergentes do livro', (select count(*)::text from public.progresso g
      where g.xp_total <> (select coalesce(sum(e.xp_delta), 0) from public.xp_eventos e where e.player_id = g.player_id)),
      exists (select 1 from public.progresso g where g.xp_total <> (select coalesce(sum(e.xp_delta), 0) from public.xp_eventos e where e.player_id = g.player_id))),
  ('lançamentos de torneio acima de 500', (select count(*)::text from public.xp_eventos where motivo = 'torneio_concluido' and xp_delta > 500),
      exists (select 1 from public.xp_eventos where motivo = 'torneio_concluido' and xp_delta > 500)),
  ('torneios sem nenhum lançamento', (select count(*)::text from king_private.torneios t where not exists (select 1 from public.xp_eventos e where e.torneio_id = t.id)), false),
  ('reenvios com fatos DIFERENTES dos gravados', (select coalesce(sum(reenvios_divergentes), 0)::text from king_private.torneios),
      exists (select 1 from king_private.torneios where reenvios_divergentes > 0)),
  ('torneios com algum humano que não participou de verdade', (select count(*)::text from king_private.torneios where humanos_efetivos < humanos), false),
  ('torneios "2+ humanos" só por causa de quem abandonou depois de jogar', (select count(*)::text from king_private.torneios
      where humanos_efetivos >= 2 and efetivos_ate_o_fim < 2), false),
  ('maior repetição da MESMA dupla em torneios com 2 efetivos (7 dias)', (select coalesce(max(vezes), 0)::text from duplas), false),
  ('maior nº de torneios com XP de uma conta num dia', (select coalesce(max(positivos), 0)::text from dia), false),
  ('contas acima do anti-farm (créditos positivos no dia > limite + 3)', (select count(*)::text from dia where positivos > (case when um_humano then 2 else 3 end) + 3),
      exists (select 1 from dia where positivos > (case when um_humano then 2 else 3 end) + 3))
) as a(item, valor, alerta);
