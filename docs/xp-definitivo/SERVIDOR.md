# Regra 3 de XP no servidor e no banco

Base `2dba473`, branch `feat/xpd-servidor`. **Nada foi aplicado fora do banco local descartável. Nenhuma flag foi ligada.**

## Como ligar (só em homologação)

1. Aplique `supabase/migrations/20261207120000_xp_regra3.sql` no banco de homologação.
2. Suba o servidor desta branch **sem** a flag. O comportamento é idêntico ao de hoje.
3. Ligue `KING_XP_REGRA=3` no ambiente do processo (pm2/ecosystem) e reinicie.
   - Qualquer outro valor deixa a regra desligada: ausente, `""`, `"2"`, `" 3"`, `"true"`.

## O que muda com a flag ligada

### Tradicional online

- Ao fim das 10 mãos, cada humano elegível recebe `calcularXp({ modalidade: "tradicional_online", ... }, CONFIG_XP_ATIVA)`. As regras de elegibilidade são as de hoje:
  - ≥ 60% das próprias jogadas e conectado no fim;
  - ≥ 2 humanos com conta;
  - sem sobreposição.
- A posição, os pontos e as mãos saem do motor autoritativo: `rankings`, `cumulative` e `history.length`.
- Partida com menos de 10 mãos não gera lançamento.
- A penalidade fixa de −60 do K♥ não existe na regra 3.
- A redução ÷4 é **harmonizada** (migration `20261208120000_xp_fechamento.sql`, ver `ANTIFRAUDE.md`): um contador único por conta e por dia de São Paulo. Cada partida (regras 1/2/3 e `individual_v3`) conta 1 entrada; cada torneio conta 1, no dia da primeira mesa creditada. Da 7ª entrada em diante, ÷4, gravado em `reducao_diaria`. Nunca retroativo.
- O lançamento usa `partida_id` = UUID da partida e `motivo = 'partida_v3'`.
- `registrar_placares` continua sendo chamada na mesma transação.
- A sequência de dias passa a contar também `partida_v3`.

### Torneio online 16/32

- Cada mesa concluída gera, na hora em que termina, um lançamento para cada humano da mesa:
  - XP do motor pela posição na mesa (empate = mesma posição), pelos pontos na mesa e pela fase real;
  - quem não foi efetivo na mesa recebe 0: menos de 60% das próprias jogadas, ou bot no lugar dele.
- O identificador é `partida_id = "<torneioId>:<fase>:<mesa>"`, com `motivo = 'mesa_torneio_v3'`.
- Eliminação, abandono posterior e interrupção não revogam nada.
- Mesa incompleta rende 0, porque nunca é registrada.
- Não há XP por entrar, por consultar a chave ou por mudar de fase.
- A política proporcional antiga (`creditar_torneio_v1`) não é usada: não há dupla contagem, mesmo com `KING_XP_PROPORCIONAL=1`.
- `TORNEIO_VOCE` passa a levar `torneioId`, para a tela consultar a composição.
- **Redução harmonizada (fechamento 08/12):** a mesa herda a situação da PRIMEIRA mesa do mesmo torneio (cheia ou ÷4); concluir o torneio nunca piora. Uma mesa por fase por conta e uma modalidade por torneio (banco). Sem teto diário rígido.
- **Torneio online só com ≥ 2 humanos com conta no início**; com 1 humano é individual (`torneio_individual_16/32`, base 55/60), decidido no servidor e fixado no início.

### Individual na conta (salas solo, F2)

- `KingRoom` e `TorneioRoom` com `solo: true`: 1 conta + bots do servidor, sala privada; só com `KING_XP_REGRA=3` e provedor de identidade (senão 4017 `SOLO_INDISPONIVEL`). Uma solo por conta (4018), outra conta não entra (4019).
- Partida solo → `individual_v3` (`tradicional_individual`, base 50, id UUID, `iniciada_em`, 1 humano + 3 bots); fora de `king_private.partidas`.
- Detalhes: `INDIVIDUAL-NA-CONTA.md`.

### Durabilidade e idempotência

- O outbox fica em `<outbox>/v3`. O lançamento é gravado antes do banco e removido só depois do COMMIT.
- Vale o mesmo tratamento das outras filas:
  - retentativa de falha transitória;
  - disjuntor e `open_auth`;
  - reprocessamento no boot;
  - proteção das lápides no expurgo.
- Se o banco ainda não tem a regra 3 (erro `42883`), o lançamento fica pendente e nunca cai para a regra 2.
- Uma pendência v3 é entregue pela regra 3 mesmo que a flag seja desligada depois.
- A pendência antiga continua pelas portas antigas.

## Banco: `king_private.creditar_v3`

- `EXECUTE` só para `king_server`.
- Idempotente pela chave do lançamento. Se a partida já foi creditada pela v1/v2, a função devolve o que foi gravado.
- Atômica: ledger, progresso e `public.xp_composicao_v3` na mesma transação, com `FOR UPDATE` na ordem de `player_id`.
- Respeita as lápides.
- O CHECK de `xp_delta` aceita até 1000 só para os motivos v3. Os limites 150 e 500 continuam como estão.
- A migration funciona com ou sem `20261124120000_xp_torneio.sql`.
- RLS: cada conta lê só as próprias linhas da composição.
- Testes: `npm run test:xp-regra3-sql` (Postgres 17 embutido, descartável, 19 testes).

## Ordem de implantação futura (cada passo com autorização própria)

1. Migrations, nesta ordem: `20261124120000_xp_torneio.sql` (se aplicada) → `20261207120000_xp_regra3.sql` → `20261207130000` → `20261207140000` → `20261208120000_xp_fechamento.sql` → `20261208130000_rankings_v2.sql`. Rollback na ordem inversa.
2. Servidor desta versão com a flag desligada. Confirmar que nada mudou.
3. Ligar `KING_XP_REGRA=3` e reiniciar.

## Rollback

1. Tirar a flag e reiniciar. O jogo volta à regra 2 na hora. O que estiver em `<outbox>/v3` espera, sem perda.
2. Se precisar, voltar o servidor à versão anterior.
3. Se precisar, rodar `supabase/rollback/20261207120000_xp_regra3_rollback.sql`:
   - sem lançamentos v3, o esquema volta ao exato de antes (testado: T15);
   - com lançamentos v3, nada é apagado e o `king_server` perde a porta (testado: T16).
   - Este rollback vem **antes** do rollback da migration de torneio.

## Riscos e pendências

- **Confiança:** desde o fechamento, o banco RECALCULA a composição pela economia versionada e recusa (22023) qualquer divergência; teto por lançamento = máximo da economia para a modalidade/fase (297). Uma credencial do servidor vazada ainda escolhe posição/pontos, limitados a esse teto.
- **Limite diário do torneio:** resolvido pela redução harmonizada (sem teto rígido). Sobreposição individual × tradicional bloqueada nos dois sentidos pelo banco.
- **Bases:** `CONFIG_XP_ATIVA` = 110/105/100/60/55/50, decisão do titular (08/12), gravada como economia versionada 1 no banco.
- **Integridade:** a semente previsível de 32 bits (CONTRATO §1) segue sendo risco de integridade para rankings.
