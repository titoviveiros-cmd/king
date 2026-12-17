-- PERFIL PÚBLICO DO RANKING (08/12/2026) — o nome e o avatar que a PRÓPRIA conta escolhe mostrar.
--
-- ══ POR QUE EXISTE ══
--
--   O ranking (20261207130000_rankings.sql) mostra `players.display_name` e `players.avatar_id`, mas ninguém
--   os gravava: todo mundo aparecia como "Jogador". A decisão (opção "a" de docs/xp-definitivo/RANKINGS.md) é
--   um OPT-IN explícito na tela Ranking ("Seu nome no ranking"), que grava pela política que já existe
--   ("cada um atualiza o próprio perfil", 20260830120000_identidade.sql). Quem não opta continua "Jogador".
--
--   Interface não é validação: esta migração repete NO BANCO as regras da tela, para qualquer escrita em
--   `players` (pela API, com a chave pública, ou por qualquer outro caminho):
--
--   • NOME (`display_name`): espaços das pontas aparados; vazio vira NULL (= "Jogador"); 2 a 14 caracteres
--     (14 é o limite do apelido do KING, o mesmo do CHECK original e do leitor do ranking); nenhum caractere
--     de controle nem invisível de formatação (zero-width, marcas e sobreposições bidirecionais, BOM). Fora
--     disso: erro 22023 e nada é gravado.
--   • AVATAR (`avatar_id`): só um avatar do catálogo (`king_private.nivel_do_avatar`) JÁ LIBERADO pelo nível
--     da conta (`public.nivel_de(progresso.xp_total)`). Fora do catálogo ou acima do nível: vira o PADRÃO
--     (NULL = avatar neutro), sem erro — é só uma preferência, e a leitura do ranking já fazia o mesmo filtro.
--
-- ══ O QUE NASCE ══
--
--   king_private.perfil_publico_valido()   função de gatilho, SECURITY DEFINER do `king_progress_owner` (lê o
--                                          nível em `progresso`). Ninguém a executa diretamente.
--   gatilho players_perfil_publico         BEFORE INSERT OR UPDATE OF display_name, avatar_id ON public.players.
--
--   Nada muda em RLS, grants, `progresso`, ledger, crédito, cosméticos ou na função do ranking.
--
-- ══ ROLLBACK ══
--
--   supabase/rollback/20261207140000_perfil_do_ranking_rollback.sql: tira o gatilho e a função. Os nomes e
--   avatares já gravados FICAM (são escolha das contas); o ranking continua filtrando o avatar pelo nível.
--   Ordem: primeiro a web (sem o formulário), depois o rollback.

set role king_progress_owner;

create function king_private.perfil_publico_valido() returns trigger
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

  if new.avatar_id is not null then
    v_exige := king_private.nivel_do_avatar(new.avatar_id);
    v_nivel := public.nivel_de(coalesce((select g.xp_total from public.progresso as g where g.player_id = new.id), 0));
    if v_exige is null or v_exige > v_nivel then
      new.avatar_id := null; -- fora do catálogo ou acima do nível: o padrão
    end if;
  end if;
  return new;
end $$;

reset role;

create trigger players_perfil_publico
  before insert or update of display_name, avatar_id on public.players
  for each row execute function king_private.perfil_publico_valido();

-- ══ GRANTS — explícitos, contra os privilégios padrão permissivos do Supabase ═══════════════
revoke all on function king_private.perfil_publico_valido() from public, anon, authenticated, service_role, king_server;

comment on function king_private.perfil_publico_valido() is
  'Gatilho de players: nome público aparado, 2–14 caracteres, sem controle/invisível (22023); avatar fora do catálogo ou acima do nível vira NULL (padrão).';
