-- A COLEÇÃO ROYAL DE AVATARES (KING 0.3.0) — onze personagens humanos, DESBLOQUEÁVEIS POR NÍVEL.
--
-- ══ HISTÓRICO DESTE ARQUIVO (nunca publicado) ══
--
--   14/12/2026: primeira versão — doze personagens LIVRES (nível 1).
--   15/12/2026: progressão do titular — nenhum personagem é livre; saem 'vovo' e 'conselheira' (nunca publicados:
--   não existem em d7c11b8 nem em 681bec6, então ninguém perde nada) e entra o especial máximo 'imperador'.
--
-- ══ A TABELA (só os personagens; os onze bichos continuam EXATAMENTE como em 20261202120000_avatares.sql) ══
--
--   regulares: escudeira 2 · aprendiz 4 · princesa 5 · bobo 7 · principe 8 · duquesa 10 · valete 11 · mestre 14
--   especiais: rainha 18 · rei 21 · imperador 25
--   (a proposta punha a rainha no 16, junto da Moldura Esmeralda Suprema; ver AVATARES-RELATORIO.md, validação)
--
-- ══ O QUE MUDA ══
--
--   1. `king_private.nivel_do_avatar`: os onze personagens ganham o nível acima. A curva (`public.xp_para_nivel`),
--      `public.nivel_de`, os níveis dos bichos e dos itens NÃO mudam. Fora do catálogo continua nulo.
--   2. NOVA porta do servidor, `king_private.avatares_da_conta(id)`: os avatares que a conta já liberou, bichos E
--      personagens, na ordem do catálogo. SECURITY DEFINER, EXECUTE só do `king_server`. O servidor novo pergunta
--      por ela (os personagens deixaram de ser livres, então a sala precisa do banco para eles, como já faz com a
--      raposa).
--   3. `king_private.perfil_publico_valido` (gatilho do perfil do ranking): o avatar só é REVALIDADO quando muda
--      (ou no INSERT). Antes, qualquer gravação do nome revalidava também o avatar já salvo — e, depois de um
--      rollback deste arquivo, trocar só o nome zerava um personagem escolhido (ressalva R2 da revisão F1). Escolher
--      um avatar NOVO continua exigindo o catálogo e o nível; o nome continua com todas as regras; a leitura do
--      ranking continua filtrando o avatar pelo nível (`ranking_xp_em`), então nada inválido aparece.
--
-- ══ O QUE NÃO MUDA ══
--
--   • `king_private.avatares_do_jogador` continua devolvendo SÓ os onze bichos, na mesma ordem: o servidor ANTIGO
--     (681bec6, em produção) lê esta porta e descartaria a resposta inteira se visse um id que não conhece.
--   • XP, contas, ledger, crédito, cosméticos, toalhas, RLS, grants existentes. Nenhum dado é escrito.
--
-- ══ ORDEM DE PUBLICAÇÃO ══
--
--   Esta migração ANTES do servidor novo (ela é compatível com o 681bec6). Se o servidor novo subir antes, ele
--   pergunta pela porta antiga (fallback em `repositorio.ts`): os bichos funcionam e os personagens ficam
--   bloqueados até a migração — fail-closed, nada liberado por engano.
--
-- ══ ROLLBACK ══
--
--   `supabase/rollback/20261214200000_avatares_humanos_rollback.sql`: devolve `nivel_do_avatar` ao corpo de
--   20261202120000 e tira `avatares_da_conta`. O gatilho refinado FICA (de propósito: é ele que impede o rollback de
--   apagar a escolha de quem trocar só o nome). Ordem: primeiro o servidor e a web voltam, depois o rollback.
--   Idempotente: `create or replace` em tudo; reaplicar não duplica nada.

set role king_progress_owner;

create or replace function king_private.nivel_do_avatar(p_avatar text) returns integer
language sql immutable
set search_path = ''
as $$
  select case
    when p_avatar in ('leao', 'coruja', 'panda', 'sapo') then  1
    when p_avatar = 'raposa'                             then  3
    when p_avatar = 'macaco'                             then  6
    when p_avatar = 'tucano'                             then  9
    when p_avatar = 'unicornio'                          then 12
    when p_avatar = 'leao-imperial'                      then 20
    when p_avatar = 'fenix'                              then 23
    when p_avatar = 'dragao'                             then 26
    -- a coleção Royal
    when p_avatar = 'escudeira'                          then  2
    when p_avatar = 'aprendiz'                           then  4
    when p_avatar = 'princesa'                           then  5
    when p_avatar = 'bobo'                               then  7
    when p_avatar = 'principe'                           then  8
    when p_avatar = 'duquesa'                            then 10
    when p_avatar = 'valete'                             then 11
    when p_avatar = 'mestre'                             then 14
    when p_avatar = 'rainha'                             then 18
    when p_avatar = 'rei'                                then 21
    when p_avatar = 'imperador'                          then 25
  end
$$;

create or replace function king_private.avatares_da_conta(p_id uuid) returns text[]
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_nivel integer;
begin
  if p_id is null then
    raise exception 'sem jogador' using errcode = '22023';
  end if;
  v_nivel := public.nivel_de(coalesce((select g.xp_total from public.progresso as g where g.player_id = p_id), 0));
  return array(
    select a from unnest(array['leao', 'coruja', 'panda', 'sapo', 'raposa', 'macaco', 'tucano', 'unicornio',
                               'leao-imperial', 'fenix', 'dragao',
                               'escudeira', 'aprendiz', 'princesa', 'bobo', 'principe', 'duquesa', 'valete', 'mestre',
                               'rainha', 'rei', 'imperador']) with ordinality as x(a, n)
     where v_nivel >= king_private.nivel_do_avatar(a)
     order by n);
end $$;

create or replace function king_private.perfil_publico_valido() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_nome  text;
  v_exige integer;
  v_nivel integer;
begin
  if new.display_name is not null then
    -- Controle (C0, DEL, C1) e invisíveis de formatação: recusados ANTES de aparar (um \t na ponta não some calado).
    if new.display_name ~ '[\x01-\x1f\x7f-\x9f\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u2064\ufeff]' then
      raise exception 'nome público com caractere de controle ou invisível' using errcode = '22023';
    end if;
    v_nome := regexp_replace(new.display_name, '^[[:space:]]+|[[:space:]]+$', '', 'g');
    if v_nome = '' then
      v_nome := null;
    elsif char_length(v_nome) < 2 or char_length(v_nome) > 14 then
      raise exception 'nome público precisa ter de 2 a 14 caracteres' using errcode = '22023';
    end if;
    new.display_name := v_nome;
  end if;

  -- o avatar só é validado quando é ESCOLHIDO agora (INSERT ou valor diferente do salvo): gravar só o nome não
  -- apaga uma escolha já feita. A leitura do ranking filtra o avatar pelo nível de qualquer jeito.
  if new.avatar_id is not null and (tg_op = 'INSERT' or new.avatar_id is distinct from old.avatar_id) then
    v_exige := king_private.nivel_do_avatar(new.avatar_id);
    v_nivel := public.nivel_de(coalesce((select g.xp_total from public.progresso as g where g.player_id = new.id), 0));
    if v_exige is null or v_exige > v_nivel then
      new.avatar_id := null; -- fora do catálogo ou acima do nível: o padrão
    end if;
  end if;
  return new;
end $$;

reset role;

-- ══ GRANTS — explícitos, contra os privilégios padrão permissivos do Supabase ═══════════════
revoke all on function king_private.nivel_do_avatar(text) from public, anon, authenticated, service_role, king_server;
revoke all on function king_private.avatares_da_conta(uuid) from public, anon, authenticated, service_role;
grant execute on function king_private.avatares_da_conta(uuid) to king_server;
revoke all on function king_private.perfil_publico_valido() from public, anon, authenticated, service_role, king_server;

comment on function king_private.avatares_da_conta(uuid) is
  'Avatares (bichos e coleção Royal) que a conta já liberou pelo nível do banco, na ordem do catálogo. Só o king_server executa.';
comment on function king_private.perfil_publico_valido() is
  'Gatilho de players: nome público aparado, 2–14 caracteres, sem controle/invisível (22023); avatar ESCOLHIDO fora do catálogo ou acima do nível vira NULL (padrão); avatar já salvo não é revalidado ao gravar só o nome.';
