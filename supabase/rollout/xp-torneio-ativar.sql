-- XP DE TORNEIO — ATIVAR (chave do BANCO). Só com autorização expressa do dono e depois do checkpoint 3.
-- É UMA das três chaves: o servidor só credita com KING_XP_PROPORCIONAL=1 e o código aprovado.
-- Desligar a qualquer momento: xp-torneio-desativar.sql.
update king_private.politica_xp set torneio_ativo = true, atualizado_em = now() where id returning torneio_ativo, atualizado_em;
