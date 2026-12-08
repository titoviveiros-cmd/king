-- XP — FECHAMENTO DEFINITIVO (regra 3). NÃO DESTRUTIVA, compatível com o que está no ar e com a 20261207120000.
-- Contrato da rodada: docs/xp-definitivo/ANTIFRAUDE.md (política final) e SERVIDOR.md.
--
-- ══ O QUE MUDA ══
--   1. NOVOS LANÇAMENTOS (contrato banco ↔ servidor):
--        • `individual_v3`  — partida tradicional INDIVIDUAL autenticada (o servidor conduz; 1 humano + 3 bots).
--                             id = UUID da partida (do servidor); `iniciada_em` obrigatório; NÃO entra em
--                             king_private.partidas (ela exige 2+ humanos): só em lancamentos_v3.
--        • `mesa_torneio_v3` passa a aceitar `torneio_individual_32` e `torneio_individual_16` (só a mesa do
--                             humano: 1 humano + 3 bots).
--      SOBREPOSIÇÃO: partida avulsa (tradicional online v1/v2/v3 ou individual) que se sobrepõe a outra partida
--      avulsa creditada da mesma conta rende 0 — agora nos DOIS sentidos (a online também enxerga a individual).
--   2. ECONOMIA OFICIAL VERSIONADA E RECÁLCULO NO BANCO: king_private.economia_xp (+ bases + fatores). A porta
--      RECALCULA a composição de cada humano que participou a partir de (modalidade, fase, posição, pontos) com a
--      versão VIGENTE e recusa o que não bater exatamente:
--        • 22023 — composição adulterada (não bate com nenhuma versão registrada);
--        • KXE01 — composição de uma versão ANTIGA da economia (o servidor ainda não foi atualizado): falha
--                  FECHADA, nada é gravado, o lançamento fica no outbox do servidor;
--        • KXE02 — o banco não tem economia vigente completa (defeito de operação; nada é gravado).
--      Efeito: o que a credencial `king_server` consegue lançar deixa de ser "até 1000 por lançamento" e passa a
--      ser no máximo o teto REAL da economia para aquela modalidade/fase (297 na final do torneio online 32).
--   3. REDUÇÃO DIÁRIA HARMONIZADA: um contador único por conta e por dia de São Paulo de "entradas com XP":
--        • cada partida avulsa (tradicional online v1/v2/v3 — eventos legados 'partida_concluida' incluídos — e
--          `individual_v3`) com XP conta 1, no dia em que terminou;
--        • cada TORNEIO (online ou individual) conta 1, no dia da sua primeira mesa creditada com XP;
--        • da 7ª entrada do dia em diante: total ÷ 4 (redução = total − total/4, a mesma conta de hoje);
--        • mesa de um torneio já iniciado HERDA a situação da primeira mesa com XP daquele torneio (cheia ou
--          reduzida): concluir o torneio nunca piora; e entrar em torneios novos sempre consome entradas.
--        • nunca retroativo: nada já gravado é recalculado.
--      E, no torneio, cada conta é creditada em UMA mesa por fase (outra mesa da mesma fase = 22023).
--   4. PRIVILÉGIO MÍNIMO DO `king_server`: perde EXECUTE em duas funções que o servidor no ar (80ef5e6) não
--      chama: king_private.cosmeticos_da_sala (substituída por cosmeticos_dos_assentos em 20261119) e
--      king_private.creditar_torneio_v1 (política proporcional nunca ligada; a regra 3 a substitui). Uma
--      conferência no fim REPROVA o arquivo inteiro se o `king_server` tiver privilégio de tabela em `public` ou
--      `king_private`, ou EXECUTE em função SECURITY DEFINER fora da lista esperada.
--
-- ══ COMPATIBILIDADE ══
--   • Requer 20261207120000_xp_regra3.sql. Funciona com ou sem 20261124120000_xp_torneio.sql.
--   • creditar_partida (v1), creditar_partida_v2, registrar_placares, expurgar_lapides e as leituras de
--     cosméticos/avatares NÃO mudam. Servidor 80ef5e6 + banco novo: nada muda para ele.
--   • Mesma assinatura e mesmo formato de `p_resultado` de king_private.creditar_v3 (`create or replace`).
--   • O que já foi gravado pela regra 3 continua válido (as CHECKs novas são superconjunto das antigas).
--
-- ══ ROLLBACK ══ supabase/rollback/20261208120000_xp_fechamento_rollback.sql (sem perda de XP legítimo).
-- Ordem: desfazer ESTA antes da 20261207120000 e depois de qualquer migration posterior (20261208130000…).

set role king_progress_owner;

-- ══ 1. A ECONOMIA OFICIAL, VERSIONADA ════════════════════════════════════════════════════════
-- Uma versão registrada é IMUTÁVEL (gatilho abaixo). Mudar a economia = registrar a versão nova e trocar a
-- vigente numa transação; o servidor precisa passar a calcular com ela (até lá: KXE01, tudo fica no outbox).
create table king_private.economia_xp (
  versao               smallint    primary key,
  vigente              boolean     not null default false,
  escala_desempenho    integer     not null,
  amplitude_desempenho numeric     not null,
  descricao            text        not null,
  registrada_em        timestamptz not null default now(),
  constraint economia_xp_versao     check (versao >= 1),
  constraint economia_xp_desempenho check (escala_desempenho > 0 and amplitude_desempenho >= 0 and amplitude_desempenho <= 1)
);
create unique index economia_xp_uma_vigente on king_private.economia_xp ((true)) where vigente;

create table king_private.economia_xp_bases (
  versao     smallint not null references king_private.economia_xp (versao),
  modalidade text     not null,
  base       integer  not null,
  primary key (versao, modalidade),
  constraint economia_xp_bases_modalidade check (modalidade in ('torneio_online_32', 'torneio_online_16', 'tradicional_online',
                                                                'torneio_individual_32', 'torneio_individual_16', 'tradicional_individual')),
  constraint economia_xp_bases_faixa      check (base between 0 and 1000)
);

create table king_private.economia_xp_fatores (
  versao smallint not null references king_private.economia_xp (versao),
  tipo   text     not null,
  chave  text     not null,
  fator  numeric  not null,
  primary key (versao, tipo, chave),
  constraint economia_xp_fatores_chave check ((tipo = 'classificacao' and chave in ('1', '2', '3', '4'))
                                           or (tipo = 'fase' and chave in ('inicial', 'quartas', 'semifinal', 'final'))),
  constraint economia_xp_fatores_faixa check (fator >= 0 and fator <= 3)
);

create function king_private.economia_xp_imutavel() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Na tabela das versões, só `vigente` muda. Bases e fatores: nada muda, nada sai.
  if tg_table_name = 'economia_xp' and tg_op = 'UPDATE' then
    -- (IF aninhado: os campos só existem nesta tabela.)
    if (new.versao, new.escala_desempenho, new.amplitude_desempenho, new.descricao, new.registrada_em)
       is not distinct from (old.versao, old.escala_desempenho, old.amplitude_desempenho, old.descricao, old.registrada_em) then
      return new;
    end if;
  end if;
  raise exception 'economia de XP: versão registrada é imutável (registre uma versão nova)' using errcode = '55000';
end $$;
create trigger economia_xp_imutavel before update or delete on king_private.economia_xp
  for each row execute function king_private.economia_xp_imutavel();
create trigger economia_xp_bases_imutavel before update or delete on king_private.economia_xp_bases
  for each row execute function king_private.economia_xp_imutavel();
create trigger economia_xp_fatores_imutavel before update or delete on king_private.economia_xp_fatores
  for each row execute function king_private.economia_xp_imutavel();

-- Versão 1 = a economia oficial decidida pelo titular em 08/12/2026 = `CONFIG_XP_ATIVA` do motor
-- (packages/engine/src/xp/economia.ts). A igualdade com o motor é PROVADA em todas as combinações pelo teste
-- scripts/testar-xp-fechamento-sql.mjs (F01).
insert into king_private.economia_xp (versao, vigente, escala_desempenho, amplitude_desempenho, descricao)
values (1, true, 650, 0.20, 'Economia oficial de 08/12/2026: bases 110/105/100/60/55/50; fClass 1,50/1,30/1,15/1,00; fDes 1 + 0,20 × clamp(pontos/650); fFase 1,00/1,15/1,30/1,50');
insert into king_private.economia_xp_bases (versao, modalidade, base) values
  (1, 'torneio_online_32', 110), (1, 'torneio_online_16', 105), (1, 'tradicional_online', 100),
  (1, 'torneio_individual_32', 60), (1, 'torneio_individual_16', 55), (1, 'tradicional_individual', 50);
insert into king_private.economia_xp_fatores (versao, tipo, chave, fator) values
  (1, 'classificacao', '1', 1.50), (1, 'classificacao', '2', 1.30), (1, 'classificacao', '3', 1.15), (1, 'classificacao', '4', 1.00),
  (1, 'fase', 'inicial', 1.00), (1, 'fase', 'quartas', 1.15), (1, 'fase', 'semifinal', 1.30), (1, 'fase', 'final', 1.50);

-- A MESMA conta do motor (`calcularXp`), em numeric EXATO: c1 = arred(base × fClass); c2 = arred(c1 × fDes);
-- total = max(0, arred(c2 × fFase)); arred = meio para cima. O motor faz em ponto flutuante com o aparo de 1e-6;
-- aqui é aritmética EXATA: produtos de decimais e UMA divisão inteira (sem quociente arredondado). A igualdade com
-- o motor é provada em todas as combinações (F01). Só elegível (10+ mãos): a trava das mãos é do servidor.
create function king_private.xp_da_economia(
  p_versao smallint, p_modalidade text, p_fase text, p_posicao smallint, p_pontos integer,
  out base integer, out bonus_classificacao integer, out bonus_desempenho integer, out bonus_fase integer, out total integer)
language plpgsql
stable
set search_path = ''
as $$
declare
  v_escala integer;
  v_amp    numeric;
  v_fc     numeric;
  v_ff     numeric;
  v_c1     integer;
  v_c2     integer;
begin
  select e.escala_desempenho, e.amplitude_desempenho into v_escala, v_amp from king_private.economia_xp as e where e.versao = p_versao;
  select b.base into base from king_private.economia_xp_bases as b where b.versao = p_versao and b.modalidade = p_modalidade;
  select f.fator into v_fc from king_private.economia_xp_fatores as f
   where f.versao = p_versao and f.tipo = 'classificacao' and f.chave = p_posicao::text;
  select f.fator into v_ff from king_private.economia_xp_fatores as f
   where f.versao = p_versao and f.tipo = 'fase' and f.chave = p_fase;
  if v_escala is null or base is null or v_fc is null or v_ff is null or p_pontos is null then
    raise exception 'economia de XP % incompleta para %/%/%', p_versao, p_modalidade, p_fase, p_posicao using errcode = 'KXE02';
  end if;
  v_c1  := floor(base * v_fc + 0.5);
  -- c1 × (1 + a × clamp(p/e, −1, 1)) = c1 × (e + a × clamp(p, −e, e)) / e; meio para cima = divisão inteira
  -- EXATA de (2·c1·(e + a·p') + e) por 2e (numerador > 0). Sem quociente arredondado: com e = 650 (2·5²·13) o
  -- p/e decimal não termina e, na meia-unidade exata, o arredondamento do numeric erraria o lado (provado: F01).
  v_c2  := div(2 * v_c1 * (v_escala + v_amp * greatest(-v_escala, least(v_escala, p_pontos))) + v_escala, 2 * v_escala);
  total := greatest(0, floor(v_c2 * v_ff + 0.5));
  bonus_classificacao := v_c1 - base;
  bonus_desempenho    := v_c2 - v_c1;
  bonus_fase          := total - v_c2;
end $$;

-- ══ 2. O REGISTRO DOS LANÇAMENTOS ACEITA OS NOVOS ════════════════════════════════════════════
-- Superconjunto da forma antiga: toda linha já gravada continua válida.
alter table king_private.lancamentos_v3 drop constraint lancamentos_v3_forma;
alter table king_private.lancamentos_v3 add constraint lancamentos_v3_forma check (
  (motivo = 'partida_v3' and modalidade = 'tradicional_online' and fase = 'inicial'
     and partida_id is not null and id = partida_id::text and torneio_id is null and indice_fase is null and indice_mesa is null
     and iniciada_em is not null and humanos >= 2)
  or
  (motivo = 'individual_v3' and modalidade = 'tradicional_individual' and fase = 'inicial'
     and partida_id is null and torneio_id is null and indice_fase is null and indice_mesa is null
     and id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     and iniciada_em is not null and humanos = 1 and bots = 3)
  or
  (motivo = 'mesa_torneio_v3' and partida_id is null and torneio_id is not null and indice_fase >= 0 and indice_mesa >= 0
     and id = torneio_id::text || ':' || indice_fase || ':' || indice_mesa
     and ((modalidade in ('torneio_online_32', 'torneio_individual_32') and fase = (array['inicial', 'quartas', 'semifinal', 'final'])[indice_fase + 1])
       or (modalidade in ('torneio_online_16', 'torneio_individual_16') and fase = (array['inicial', 'semifinal', 'final'])[indice_fase + 1]))
     and (modalidade in ('torneio_online_32', 'torneio_online_16') or (humanos = 1 and bots = 3)))
);
create index lancamentos_v3_por_torneio on king_private.lancamentos_v3 (torneio_id) where torneio_id is not null;

-- ══ 3. O LEDGER ACEITA `individual_v3` ═══════════════════════════════════════════════════════
do $fechamento$
declare
  v_com_torneio boolean := exists (
    select 1 from pg_catalog.pg_attribute as a
     where a.attrelid = 'public.xp_eventos'::regclass and a.attname = 'torneio_id' and not a.attisdropped);
begin
  alter table public.xp_eventos drop constraint xp_eventos_motivo, drop constraint xp_eventos_delta;
  if v_com_torneio then
    alter table public.xp_eventos drop constraint xp_eventos_origem;
    alter table public.xp_eventos
      add constraint xp_eventos_motivo
        check (motivo in ('partida_concluida', 'torneio_concluido', 'partida_v3', 'mesa_torneio_v3', 'individual_v3')),
      add constraint xp_eventos_delta check (
        (motivo = 'partida_concluida' and xp_delta between 0 and 150) or
        (motivo = 'torneio_concluido' and xp_delta between 0 and 500) or
        (motivo in ('partida_v3', 'mesa_torneio_v3', 'individual_v3') and xp_delta between 0 and 1000)),
      add constraint xp_eventos_origem check (
        (motivo = 'partida_concluida' and partida_id is not null and torneio_id is null) or
        (motivo = 'torneio_concluido' and torneio_id is not null and partida_id is null) or
        (motivo in ('partida_v3', 'mesa_torneio_v3', 'individual_v3') and torneio_id is null));
  else
    alter table public.xp_eventos
      add constraint xp_eventos_motivo check (motivo in ('partida_concluida', 'partida_v3', 'mesa_torneio_v3', 'individual_v3')),
      add constraint xp_eventos_delta check (
        (motivo = 'partida_concluida' and xp_delta between 0 and 150) or
        (motivo in ('partida_v3', 'mesa_torneio_v3', 'individual_v3') and xp_delta between 0 and 1000));
  end if;
end
$fechamento$;

alter table public.xp_eventos drop constraint xp_eventos_origem_v3;
alter table public.xp_eventos add constraint xp_eventos_origem_v3 check (
  ((motivo in ('partida_v3', 'mesa_torneio_v3', 'individual_v3')) = (lancamento_v3 is not null))
  and (motivo <> 'partida_v3' or (partida_id is not null and lancamento_v3 = partida_id::text))
  and (motivo not in ('mesa_torneio_v3', 'individual_v3') or partida_id is null)
  and (motivo <> 'partida_concluida' or partida_id is not null)
);

-- ══ 4. A COMPOSIÇÃO: o motivo novo, a redução em qualquer lançamento e a versão da economia ═════
alter table public.xp_composicao_v3 drop constraint xp_composicao_v3_motivo, drop constraint xp_composicao_v3_reducao;
alter table public.xp_composicao_v3
  add constraint xp_composicao_v3_motivo  check (motivo in ('partida_v3', 'mesa_torneio_v3', 'individual_v3')),
  add constraint xp_composicao_v3_reducao check (reducao_diaria >= 0);
-- Nula nas linhas gravadas antes desta migration (a economia não era conferida pelo banco).
alter table public.xp_composicao_v3 add column economia smallint references king_private.economia_xp (versao);

-- ══ 5. O CONTADOR ÚNICO DE ENTRADAS DO DIA ═══════════════════════════════════════════════════
-- Entradas com XP da conta no dia de São Paulo, ANTES da que está sendo lançada (chamado com a linha de
-- progresso travada). Partida avulsa = 1 (no dia em que terminou); torneio = 1, no dia da sua primeira mesa
-- com XP (motor > 0). Os eventos legados 'partida_concluida' (regras 1 e 2) contam.
create function king_private.entradas_do_dia_v3(p_player uuid, p_dia date) returns integer
language sql
stable
set search_path = ''
as $$
  select (
    (select count(*) from public.xp_eventos as e
       join king_private.partidas as q on q.id = e.partida_id
      where e.player_id = p_player and e.xp_delta > 0
        and (q.terminada_em at time zone 'America/Sao_Paulo')::date = p_dia)
  + (select count(*) from public.xp_eventos as e
       join king_private.lancamentos_v3 as l on l.id = e.lancamento_v3
      where e.player_id = p_player and e.xp_delta > 0 and e.motivo = 'individual_v3'
        and (l.terminada_em at time zone 'America/Sao_Paulo')::date = p_dia)
  + (select count(*) from (
       select distinct on (l.torneio_id) l.terminada_em
         from public.xp_composicao_v3 as k
         join king_private.lancamentos_v3 as l on l.id = k.partida_id
        where k.player_id = p_player and k.motivo = 'mesa_torneio_v3'
          and k.base + k.bonus_classificacao + k.bonus_desempenho + k.bonus_fase > 0
        order by l.torneio_id, k.evento_id) as primeira
      where (primeira.terminada_em at time zone 'America/Sao_Paulo')::date = p_dia)
  )::integer
$$;

-- ══ 6. A PORTA DE ESCRITA (mesma assinatura; `create or replace` preserva dono e privilégios) ══
-- p_resultado: [{ player_id, posicao, pontos, participou, base, bonus_classificacao, bonus_desempenho,
--                 bonus_fase, total }, ...] — exatamente os humanos declarados, campos EXATOS (sem mudança).
create or replace function king_private.creditar_v3(
  p_lancamento text,
  p_motivo     text,
  p_modalidade text,
  p_fase       text,
  p_iniciada   timestamptz,
  p_terminada  timestamptz,
  p_humanos    smallint,
  p_bots       smallint,
  p_resultado  jsonb
) returns table (player_id uuid, posicao smallint, xp_delta integer, novo boolean)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  c_uuid      constant text := '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
  v_item      jsonb;
  v_chaves    text[];
  v_ids       uuid[];
  v_id        uuid;
  v_excluidos uuid[] := '{}';
  v_trad      boolean;  -- tradicional online (passa por king_private.partidas)
  v_avulsa    boolean;  -- partida avulsa (tradicional online ou individual): sobreposição + 1 entrada
  v_canonico  text;
  v_partida   uuid;
  v_torneio   uuid;
  v_ifase     integer;
  v_imesa     integer;
  v_fases     text[];
  v_m         text[];
  v_dia       date;
  v_economia  smallint;
  v_calc      record;
  v_antiga    boolean;
  v_gravado   record;
  v_sobreposta boolean;
  v_reduzida  boolean;
  v_herdada   boolean;
  v_part      boolean;
  v_pos       smallint;
  v_pontos    integer;
  v_base      integer;
  v_bc        integer;
  v_bd        integer;
  v_bf        integer;
  v_total     integer;
  v_reducao   integer;
  v_evento    bigint;
begin
  -- ── 1. VALIDAÇÃO INTEIRA ANTES DE QUALQUER ESCRITA ──
  if p_lancamento is null or p_motivo is null or p_modalidade is null or p_fase is null or p_terminada is null
     or p_humanos is null or p_bots is null or p_resultado is null then
    raise exception 'lançamento incompleto' using errcode = '22023';
  end if;
  if p_terminada > now() + interval '5 minutes' then
    raise exception 'fim no futuro' using errcode = '22023';
  end if;
  if p_iniciada is not null and p_iniciada >= p_terminada then
    raise exception 'o início não é anterior ao fim' using errcode = '22023';
  end if;
  if p_bots < 0 or p_humanos < 1 or p_humanos + p_bots <> 4 then
    raise exception 'composição inválida' using errcode = '22023';
  end if;

  if p_motivo = 'partida_v3' then
    v_trad := true; v_avulsa := true;
    if p_modalidade is distinct from 'tradicional_online' or p_fase is distinct from 'inicial' then
      raise exception 'partida tradicional incoerente' using errcode = '22023';
    end if;
    if p_lancamento !~ ('^' || c_uuid || '$') or p_iniciada is null or p_humanos < 2 then
      raise exception 'partida tradicional inválida' using errcode = '22023';
    end if;
    v_partida  := p_lancamento::uuid;
    v_canonico := v_partida::text;
  elsif p_motivo = 'individual_v3' then
    v_trad := false; v_avulsa := true;
    if p_modalidade is distinct from 'tradicional_individual' or p_fase is distinct from 'inicial' then
      raise exception 'partida individual incoerente' using errcode = '22023';
    end if;
    if p_lancamento !~ ('^' || c_uuid || '$') or p_iniciada is null or p_humanos <> 1 or p_bots <> 3 then
      raise exception 'partida individual inválida (UUID, início e 1 humano + 3 bots)' using errcode = '22023';
    end if;
    v_canonico := p_lancamento::uuid::text;
    -- O mesmo id nunca é partida online E individual.
    if exists (select 1 from king_private.partidas as q where q.id = v_canonico::uuid) then
      raise exception 'id já usado por uma partida online' using errcode = '22023';
    end if;
  elsif p_motivo = 'mesa_torneio_v3' then
    v_trad := false; v_avulsa := false;
    v_fases := case p_modalidade
                 when 'torneio_online_32'     then array['inicial', 'quartas', 'semifinal', 'final']
                 when 'torneio_individual_32' then array['inicial', 'quartas', 'semifinal', 'final']
                 when 'torneio_online_16'     then array['inicial', 'semifinal', 'final']
                 when 'torneio_individual_16' then array['inicial', 'semifinal', 'final']
               end;
    if v_fases is null then
      raise exception 'modalidade de torneio desconhecida' using errcode = '22023';
    end if;
    if p_modalidade in ('torneio_individual_32', 'torneio_individual_16') and (p_humanos <> 1 or p_bots <> 3) then
      raise exception 'mesa de torneio individual: 1 humano + 3 bots' using errcode = '22023';
    end if;
    v_m := regexp_match(p_lancamento, '^(' || c_uuid || '):([0-9]{1,2}):([0-9]{1,2})$');
    if v_m is null then
      raise exception 'id da mesa inválido' using errcode = '22023';
    end if;
    v_torneio := v_m[1]::uuid;
    v_ifase   := v_m[2]::integer;
    v_imesa   := v_m[3]::integer;
    if v_ifase >= cardinality(v_fases) or v_fases[v_ifase + 1] is distinct from p_fase then
      raise exception 'a fase não bate com o índice da mesa' using errcode = '22023';
    end if;
    -- mesas por fase: 8/4/2/1 no 32, 4/2/1 no 16
    if v_imesa >= (1 << (cardinality(v_fases) - 1 - v_ifase)) then
      raise exception 'mesa fora da fase' using errcode = '22023';
    end if;
    v_canonico := v_torneio::text || ':' || v_ifase || ':' || v_imesa;
  else
    raise exception 'motivo desconhecido' using errcode = '22023';
  end if;

  if jsonb_typeof(p_resultado) is distinct from 'array' or jsonb_array_length(p_resultado) <> p_humanos then
    raise exception 'o resultado não traz exatamente os humanos declarados' using errcode = '22023';
  end if;

  -- A economia que vale AGORA. Sem ela (ou incompleta): KXE02, nada é gravado.
  select e.versao into v_economia from king_private.economia_xp as e where e.vigente;
  if v_economia is null then
    raise exception 'sem economia de XP vigente' using errcode = 'KXE02';
  end if;

  for v_item in select e.value from jsonb_array_elements(p_resultado) as e (value) loop
    if jsonb_typeof(v_item) is distinct from 'object' then
      raise exception 'entrada não é objeto' using errcode = '22023';
    end if;
    select array_agg(k.chave order by k.chave) into v_chaves from jsonb_object_keys(v_item) as k (chave);
    -- Campos EXATOS: um `xp`, um `xp_delta`, uma `reducao_diaria` vindos de fora reprovam a chamada.
    if v_chaves is distinct from array['base', 'bonus_classificacao', 'bonus_desempenho', 'bonus_fase',
                                       'participou', 'player_id', 'pontos', 'posicao', 'total']::text[] then
      raise exception 'entrada com campos inesperados' using errcode = '22023';
    end if;
    if jsonb_typeof(v_item -> 'player_id') is distinct from 'string' or (v_item ->> 'player_id') !~ ('^' || c_uuid || '$') then
      raise exception 'player_id inválido (bot e id sorteado não entram)' using errcode = '22023';
    end if;
    if jsonb_typeof(v_item -> 'posicao') is distinct from 'number' or (v_item ->> 'posicao') !~ '^[1-4]$' then
      raise exception 'posição inválida' using errcode = '22023';
    end if;
    if jsonb_typeof(v_item -> 'participou') is distinct from 'boolean' then
      raise exception 'participação inválida' using errcode = '22023';
    end if;
    if jsonb_typeof(v_item -> 'pontos') is distinct from 'number' or (v_item ->> 'pontos') !~ '^-?[0-9]{1,4}$'
       or abs((v_item ->> 'pontos')::integer) > 5000 then
      raise exception 'pontuação inválida' using errcode = '22023';
    end if;
    if jsonb_typeof(v_item -> 'base') is distinct from 'number' or (v_item ->> 'base') !~ '^[0-9]{1,4}$'
       or jsonb_typeof(v_item -> 'total') is distinct from 'number' or (v_item ->> 'total') !~ '^[0-9]{1,4}$'
       or jsonb_typeof(v_item -> 'bonus_classificacao') is distinct from 'number' or (v_item ->> 'bonus_classificacao') !~ '^-?[0-9]{1,4}$'
       or jsonb_typeof(v_item -> 'bonus_desempenho') is distinct from 'number' or (v_item ->> 'bonus_desempenho') !~ '^-?[0-9]{1,4}$'
       or jsonb_typeof(v_item -> 'bonus_fase') is distinct from 'number' or (v_item ->> 'bonus_fase') !~ '^-?[0-9]{1,4}$' then
      raise exception 'composição inválida' using errcode = '22023';
    end if;
    v_pos   := (v_item ->> 'posicao')::smallint;
    v_pontos := (v_item ->> 'pontos')::integer;
    v_base  := (v_item ->> 'base')::integer;
    v_bc    := (v_item ->> 'bonus_classificacao')::integer;
    v_bd    := (v_item ->> 'bonus_desempenho')::integer;
    v_bf    := (v_item ->> 'bonus_fase')::integer;
    v_total := (v_item ->> 'total')::integer;
    if v_base > 1000 or v_total > 1000 or abs(v_bc) > 1000 or abs(v_bd) > 1000 or abs(v_bf) > 1000 then
      raise exception 'composição fora da faixa' using errcode = '22023';
    end if;
    if v_base + v_bc + v_bd + v_bf <> v_total then
      raise exception 'a composição não fecha (base + bônus ≠ total)' using errcode = '22023';
    end if;
    if (v_item -> 'participou') = 'false'::jsonb then
      if (v_base, v_bc, v_bd, v_bf, v_total) <> (0, 0, 0, 0, 0) then
        raise exception 'XP para quem não participou' using errcode = '22023';
      end if;
    else
      -- RECÁLCULO: a composição tem de ser EXATAMENTE a da economia vigente para estes fatos.
      select * into v_calc from king_private.xp_da_economia(v_economia, p_modalidade, p_fase, v_pos, v_pontos);
      if (v_base, v_bc, v_bd, v_bf, v_total)
         is distinct from (v_calc.base, v_calc.bonus_classificacao, v_calc.bonus_desempenho, v_calc.bonus_fase, v_calc.total) then
        -- Bate com uma versão ANTERIOR? Então é servidor desatualizado: falha fechada específica.
        select exists (
          select 1 from king_private.economia_xp as e
            cross join lateral king_private.xp_da_economia(e.versao, p_modalidade, p_fase, v_pos, v_pontos) as x
           where e.versao <> v_economia
             and (x.base, x.bonus_classificacao, x.bonus_desempenho, x.bonus_fase, x.total) = (v_base, v_bc, v_bd, v_bf, v_total))
          into v_antiga;
        if v_antiga then
          raise exception 'composição de uma economia de XP anterior à vigente (%): o lançamento fica pendente', v_economia
            using errcode = 'KXE01';
        end if;
        raise exception 'a composição não é a da economia de XP vigente para estes fatos' using errcode = '22023';
      end if;
    end if;
  end loop;

  select array_agg(distinct (e.value ->> 'player_id')::uuid order by (e.value ->> 'player_id')::uuid)
    into v_ids from jsonb_array_elements(p_resultado) as e (value);
  if cardinality(v_ids) <> p_humanos then
    raise exception 'jogador repetido' using errcode = '22023';
  end if;

  -- Um torneio é de UMA modalidade só (online e individual, 32 e 16 nunca se misturam no mesmo id).
  if v_torneio is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('king.torneio_v3:' || v_torneio::text, 0));
    if exists (select 1 from king_private.lancamentos_v3 as l
                where l.torneio_id = v_torneio and l.modalidade <> p_modalidade) then
      raise exception 'o torneio já tem mesas de outra modalidade' using errcode = '22023';
    end if;
  end if;

  -- ── 2. IDEMPOTÊNCIA. Tradicional: a partida entra UMA vez em `partidas` (se a v1/v2 já a creditou, ou a
  --       própria v3, devolve o que já foi gravado — nunca duas regras para a mesma partida). Os outros: a
  --       chave do lançamento. A chave nunca muda de natureza: reenviada com outro motivo/modalidade = 22023. ──
  if v_trad then
    insert into king_private.partidas (id, iniciada_em, terminada_em, humanos, bots, versao_regra)
    values (v_partida, p_iniciada, p_terminada, p_humanos, p_bots, 3)
    on conflict (id) do nothing;
    if not found then
      return query
        select e.player_id, e.posicao, e.xp_delta, false from public.xp_eventos as e
         where e.partida_id = v_partida order by e.player_id;
      return;
    end if;
  end if;
  insert into king_private.lancamentos_v3
    (id, motivo, modalidade, fase, partida_id, torneio_id, indice_fase, indice_mesa, iniciada_em, terminada_em, humanos, bots)
  values
    (v_canonico, p_motivo, p_modalidade, p_fase, v_partida, v_torneio, v_ifase, v_imesa, p_iniciada, p_terminada, p_humanos, p_bots)
  on conflict (id) do nothing;
  if not found then
    select l.motivo, l.modalidade, l.fase into v_gravado from king_private.lancamentos_v3 as l where l.id = v_canonico;
    if (v_gravado.motivo, v_gravado.modalidade, v_gravado.fase) is distinct from (p_motivo, p_modalidade, p_fase) then
      raise exception 'id já usado por outro tipo de lançamento' using errcode = '22023';
    end if;
    return query
      select e.player_id, e.posicao, e.xp_delta, false from public.xp_eventos as e
       where e.lancamento_v3 = v_canonico order by e.player_id;
    return;
  end if;

  -- ── 3. LINHA DE PROGRESSO de quem ainda existe; LÁPIDE de quem excluiu a conta fica de fora; id que nunca
  --       foi jogador derruba tudo (23503: erro do servidor, nada é gravado). ──
  foreach v_id in array v_ids loop
    begin
      insert into public.progresso (player_id) values (v_id)
      on conflict (player_id) do nothing;
    exception when foreign_key_violation then
      if not exists (select 1 from king_private.contas_excluidas as x where x.player_id = v_id) then
        raise;
      end if;
      v_excluidos := v_excluidos || v_id;
    end;
  end loop;

  -- ── 4. A TRAVA, na mesma ordem das outras portas: v1, v2, torneio e v3 serializam entre si. ──
  perform 1 from public.progresso as g where g.player_id = any (v_ids) order by g.player_id for update;

  -- ── 5. Só agora o passado: sobreposição (partida avulsa), redução diária harmonizada, e a gravação. ──
  v_dia := (p_terminada at time zone 'America/Sao_Paulo')::date;
  for v_item in
    select e.value from jsonb_array_elements(p_resultado) as e (value) order by (e.value ->> 'player_id')::uuid
  loop
    v_id := (v_item ->> 'player_id')::uuid;
    continue when v_id = any (v_excluidos);
    -- Num torneio, cada conta senta em UMA mesa por fase. Outra mesa da mesma fase para a mesma conta = lançamento
    -- forjado ou defeituoso: recusa tudo (com a linha travada, sem corrida).
    if v_torneio is not null and exists (
         select 1 from public.xp_composicao_v3 as k
           join king_private.lancamentos_v3 as l on l.id = k.partida_id
          where k.player_id = v_id and l.torneio_id = v_torneio and l.indice_fase = v_ifase and l.id <> v_canonico) then
      raise exception 'a conta já foi creditada noutra mesa desta fase do torneio' using errcode = '22023';
    end if;
    v_part   := (v_item ->> 'participou')::boolean;
    v_pos    := (v_item ->> 'posicao')::smallint;
    v_pontos := (v_item ->> 'pontos')::integer;
    v_base   := (v_item ->> 'base')::integer;
    v_bc     := (v_item ->> 'bonus_classificacao')::integer;
    v_bd     := (v_item ->> 'bonus_desempenho')::integer;
    v_bf     := (v_item ->> 'bonus_fase')::integer;
    v_total  := (v_item ->> 'total')::integer;
    v_sobreposta := false;
    v_reduzida   := false;
    if v_avulsa then
      -- SOBREPOSIÇÃO, nos dois sentidos: outra partida avulsa creditada (online v1/v2/v3 ou individual).
      v_sobreposta := exists (
          select 1 from public.xp_eventos as e
            join king_private.partidas as q on q.id = e.partida_id
           where e.player_id = v_id and q.id is distinct from v_partida
             and q.iniciada_em < p_terminada and q.terminada_em > p_iniciada)
        or exists (
          select 1 from public.xp_eventos as e
            join king_private.lancamentos_v3 as l on l.id = e.lancamento_v3
           where e.player_id = v_id and e.motivo = 'individual_v3' and l.id <> v_canonico
             and l.iniciada_em < p_terminada and l.terminada_em > p_iniciada);
    end if;
    if not v_part or v_sobreposta then
      v_base := 0; v_bc := 0; v_bd := 0; v_bf := 0; v_total := 0;
    end if;
    if v_total > 0 then
      if v_avulsa then
        -- 7ª entrada com XP do dia em diante: ÷ 4.
        v_reduzida := king_private.entradas_do_dia_v3(v_id, v_dia) >= 6;
      else
        -- Mesa: HERDA a situação da primeira mesa com XP deste torneio; se é ela, decide agora (e conta 1).
        v_herdada := null;
        select k.reducao_diaria > 0 into v_herdada
          from public.xp_composicao_v3 as k
          join king_private.lancamentos_v3 as l on l.id = k.partida_id
         where k.player_id = v_id and k.motivo = 'mesa_torneio_v3' and l.torneio_id = v_torneio
           and k.base + k.bonus_classificacao + k.bonus_desempenho + k.bonus_fase > 0
         order by k.evento_id
         limit 1;
        if v_herdada is not null then
          v_reduzida := v_herdada;
        else
          v_reduzida := king_private.entradas_do_dia_v3(v_id, v_dia) >= 6;
        end if;
      end if;
    end if;
    v_reducao := case when v_reduzida then v_total - v_total / 4 else 0 end;

    insert into public.xp_eventos (player_id, partida_id, lancamento_v3, motivo, posicao, xp_delta)
    values (v_id, v_partida, v_canonico, p_motivo, v_pos, v_total - v_reducao)
    returning id into v_evento;
    insert into public.xp_composicao_v3
      (evento_id, partida_id, player_id, motivo, modalidade, fase, posicao, pontos,
       base, bonus_classificacao, bonus_desempenho, bonus_fase, reducao_diaria, total, economia)
    values
      (v_evento, v_canonico, v_id, p_motivo, p_modalidade, p_fase, v_pos, v_pontos,
       v_base, v_bc, v_bd, v_bf, v_reducao, v_total - v_reducao, v_economia);
    update public.progresso as g
       set xp_total = g.xp_total + (v_total - v_reducao), atualizado_em = now()
     where g.player_id = v_id;

    player_id := v_id; posicao := v_pos; xp_delta := v_total - v_reducao; novo := true;
    return next;
  end loop;
end $$;

reset role;

-- ══ 7. GRANTS — explícitos, contra os privilégios padrão permissivos do Supabase ═══════════════
revoke all on table king_private.economia_xp, king_private.economia_xp_bases, king_private.economia_xp_fatores
  from public, anon, authenticated, service_role, king_server;
revoke all on function king_private.economia_xp_imutavel() from public, anon, authenticated, service_role, king_server;
revoke all on function king_private.xp_da_economia(smallint, text, text, smallint, integer)
  from public, anon, authenticated, service_role, king_server;
revoke all on function king_private.entradas_do_dia_v3(uuid, date) from public, anon, authenticated, service_role, king_server;
revoke all on function king_private.creditar_v3(text, text, text, text, timestamptz, timestamptz, smallint, smallint, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function king_private.creditar_v3(text, text, text, text, timestamptz, timestamptz, smallint, smallint, jsonb)
  to king_server;

-- PRIVILÉGIO MÍNIMO: o que o servidor no ar (80ef5e6) e o desta rodada NÃO chamam sai.
do $revogacoes$
begin
  if to_regprocedure('king_private.cosmeticos_da_sala(uuid[])') is not null then
    revoke execute on function king_private.cosmeticos_da_sala(uuid[]) from king_server;
  end if;
  if to_regprocedure('king_private.creditar_torneio_v1(uuid,text,smallint,timestamptz,jsonb)') is not null then
    revoke execute on function king_private.creditar_torneio_v1(uuid, text, smallint, timestamptz, jsonb) from king_server;
  end if;
end
$revogacoes$;

comment on table king_private.economia_xp is
  'Regra de XP 3: versões da economia oficial (uma vigente). Versão registrada é imutável. creditar_v3 recalcula com a vigente.';
comment on table king_private.economia_xp_bases is 'Regra de XP 3: base de cada modalidade, por versão da economia.';
comment on table king_private.economia_xp_fatores is 'Regra de XP 3: fatores de classificação e de fase, por versão da economia.';
comment on function king_private.xp_da_economia(smallint, text, text, smallint, integer) is
  'Regra de XP 3: a composição (base, bônus, total) da economia versionada — a mesma conta de calcularXp do motor, em numeric exato.';
comment on function king_private.entradas_do_dia_v3(uuid, date) is
  'Regra de XP 3: entradas com XP da conta no dia de São Paulo (partida avulsa = 1; torneio = 1 no dia da 1ª mesa com XP).';
comment on function king_private.creditar_v3(text, text, text, text, timestamptz, timestamptz, smallint, smallint, jsonb) is
  'Regra de XP 3: recebe do servidor os fatos e a composição do motor; RECALCULA com a economia vigente e recusa o que não bate (22023; KXE01 = economia anterior); aplica sobreposição e a redução diária harmonizada; grava ledger + progresso + composição de forma idempotente e atômica.';

-- ══ 8. CONFERÊNCIAS — qualquer divergência reprova o arquivo inteiro ═══════════════════════════
do $conferencias$
declare
  v_porta regprocedure := 'king_private.creditar_v3(text,text,text,text,timestamptz,timestamptz,smallint,smallint,jsonb)'::regprocedure;
  v_esperadas text[] := array[
    'king_private.creditar_partida(uuid,timestamp with time zone,timestamp with time zone,smallint,smallint,jsonb)',
    'king_private.creditar_partida_v2(uuid,timestamp with time zone,timestamp with time zone,smallint,smallint,jsonb)',
    'king_private.creditar_v3(text,text,text,text,timestamp with time zone,timestamp with time zone,smallint,smallint,jsonb)',
    'king_private.registrar_placares(uuid,jsonb)',
    'king_private.expurgar_lapides(uuid,uuid[])',
    'king_private.cosmeticos_dos_assentos(uuid[])',
    'king_private.toalhas_do_anfitriao(uuid)',
    'king_private.avatares_do_jogador(uuid)'];
  v_extra text;
  v_tabela text;
begin
  if (select pg_get_userbyid(p.proowner) from pg_proc as p where p.oid = v_porta) <> 'king_progress_owner'
     or not (select p.prosecdef from pg_proc as p where p.oid = v_porta) then
    raise exception 'XP-FECHAMENTO ABORTADA: a porta perdeu o dono ou o SECURITY DEFINER. Nada foi aplicado.';
  end if;
  if pg_has_role('king_server', 'king_progress_owner', 'MEMBER') then
    raise exception 'XP-FECHAMENTO ABORTADA: king_server é membro do dono (SET ROLE escaparia de tudo). Nada foi aplicado.';
  end if;
  if not has_function_privilege('king_server', v_porta, 'execute')
     or has_function_privilege('anon', v_porta, 'execute') or has_function_privilege('authenticated', v_porta, 'execute')
     or has_function_privilege('service_role', v_porta, 'execute') then
    raise exception 'XP-FECHAMENTO ABORTADA: EXECUTE da porta fora do esperado. Nada foi aplicado.';
  end if;
  -- Nenhum privilégio de TABELA (nem sequência) do king_server em public/king_private.
  select c.oid::regclass::text into v_tabela
    from pg_class as c join pg_namespace as n on n.oid = c.relnamespace
   where n.nspname in ('public', 'king_private') and c.relkind in ('r', 'v', 'm', 'p', 'f', 'S')
     and (case when c.relkind = 'S' then has_sequence_privilege('king_server', c.oid, 'usage, select, update')
               else has_table_privilege('king_server', c.oid, 'select, insert, update, delete, truncate, references, trigger') end)
   limit 1;
  if v_tabela is not null then
    raise exception 'XP-FECHAMENTO ABORTADA: king_server tem privilégio na relação %. Nada foi aplicado.', v_tabela;
  end if;
  -- Funções SECURITY DEFINER (rodam com o poder do dono) que o king_server executa: só as esperadas. Funções de
  -- GATILHO ficam de fora: o Postgres recusa chamá-las diretamente (só disparam pela tabela).
  select p.oid::regprocedure::text into v_extra
    from pg_proc as p join pg_namespace as n on n.oid = p.pronamespace
   where n.nspname in ('public', 'king_private') and p.prosecdef
     and p.prorettype not in ('trigger'::regtype, 'event_trigger'::regtype)
     and has_function_privilege('king_server', p.oid, 'execute')
     and not (p.oid::regprocedure::text = any (v_esperadas))
   limit 1;
  if v_extra is not null then
    raise exception 'XP-FECHAMENTO ABORTADA: king_server executa % (fora da lista). Nada foi aplicado.', v_extra;
  end if;
  -- Nenhuma função do esquema privado fora da lista (SECURITY DEFINER ou não).
  select p.oid::regprocedure::text into v_extra
    from pg_proc as p join pg_namespace as n on n.oid = p.pronamespace
   where n.nspname = 'king_private'
     and p.prorettype not in ('trigger'::regtype, 'event_trigger'::regtype)
     and has_function_privilege('king_server', p.oid, 'execute')
     and not (p.oid::regprocedure::text = any (v_esperadas))
   limit 1;
  if v_extra is not null then
    raise exception 'XP-FECHAMENTO ABORTADA: king_server executa % (fora da lista). Nada foi aplicado.', v_extra;
  end if;
  if (select count(*) from king_private.economia_xp where vigente) <> 1
     or (select count(*) from king_private.economia_xp_bases where versao = 1) <> 6
     or (select count(*) from king_private.economia_xp_fatores where versao = 1) <> 8 then
    raise exception 'XP-FECHAMENTO ABORTADA: a economia oficial não nasceu completa. Nada foi aplicado.';
  end if;
end
$conferencias$;
