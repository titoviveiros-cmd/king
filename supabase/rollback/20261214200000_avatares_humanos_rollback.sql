-- ROLLBACK DA COLEÇÃO ROYAL DE AVATARES (20261214200000_avatares_humanos.sql).
--
-- Devolve `king_private.nivel_do_avatar` ao corpo de 20261202120000_avatares.sql (os personagens voltam a ser "fora
-- do catálogo", nulo) e tira a porta nova `king_private.avatares_da_conta`. Não apaga nada: um `players.avatar_id`
-- com personagem que já tenha sido gravado FICA, e o ranking volta a filtrá-lo para NULL na leitura.
--
-- OS QUATRO BICHOS LIBERADOS NA RODADA C (raposa, macaco, tucano, unicórnio) voltam aos níveis publicados 3, 6, 9 e
-- 12 no BANCO. Quem os gravou no perfil abaixo desses níveis MANTÉM a escolha gravada (o gatilho refinado não
-- revalida o que não mudou), mas o ranking a mostra como NULL na leitura até a conta alcançar o nível; um pedido
-- NOVO abaixo do nível vira NULL. Na SALA, o servidor novo (se ainda estiver no ar) continua liberando os oito pela
-- própria tabela; o 681bec6 volta a exigir 3/6/9/12. Nada é apagado.
--
-- O GATILHO REFINADO `king_private.perfil_publico_valido` FICA DE PROPÓSITO (ressalva R2 da revisão F1): com o corpo
-- antigo, a próxima gravação só do NOME revalidaria o avatar salvo e o zeraria. Com o refinado, o avatar só é
-- revalidado quando é trocado; escolher um personagem depois do rollback continua virando NULL (fora do catálogo).
-- Se um dia for preciso o corpo antigo exato, ele está em 20261207140000_perfil_do_ranking.sql — sabendo que ele
-- zera, na próxima edição do nome, o personagem de quem o escolheu.
--
-- NÃO toca em `progresso`, `xp_eventos`, `players`, no crédito, nos cosméticos nem em `king_private.avatares_do_jogador`.
-- ORDEM: primeiro o servidor novo sai (ele é o único que chama `avatares_da_conta`; se ainda estiver no ar, cai na
-- porta antiga e só os bichos valem), depois este arquivo. Idempotente.

begin;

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
  end
$$;

drop function if exists king_private.avatares_da_conta(uuid);

reset role;

revoke all on function king_private.nivel_do_avatar(text) from public, anon, authenticated, service_role, king_server;

commit;
