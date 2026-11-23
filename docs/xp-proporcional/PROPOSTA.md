# KING — XP proporcional por modalidade (PROPOSTA, desligada)

> Valores **provisórios**, não aprovados. Nada disto está ligado.
> - **Produção continua como hoje:** tradicional = v2 do banco; torneio online = 0 XP; jogo individual = 0 XP.
> - **Para ligar são precisas três coisas:**
>   1. a aprovação dos valores pelo dono (`POLITICA_PROVISORIA.aprovada = true`);
>   2. `KING_XP_PROPORCIONAL=1` no servidor;
>   3. a migration aplicada com `king_private.politica_xp.torneio_ativo = true`.

## 1. Auditoria (conferida no código, 23/11/2026)
| Ponto | Hoje |
|---|---|
| Tradicional | v2 no BANCO (`king_private.xp_da_regra_v2`): 100 + 50/30/15/0; Rei −60; ÷4 da 7ª partida do dia; 0 sem participação (conectado no fim e ≥ 60% das próprias jogadas) ou sobreposta |
| Torneio online | **0 XP**: a mesa de torneio não chama o crédito (`KingRoom`: `if (this.#torneio) return`); teste `torneio.test.ts` exige zero |
| Torneio solo / jogo individual | **0 XP**: roda no aparelho, sem identidade verificável no servidor ("partida contra os bots não dá XP") |
| Banco | `xp_eventos.xp_delta` 0..150, só motivo `partida_concluida`, `posicao` 1..4, único por (partida, conta); `partidas` só 2–4 humanos / 0–2 bots; `xp_composicao.xp_bruto` ∈ {0,100,115,130,150} |
| Permissões | `king_server` só EXECUTE na função de crédito; cliente só lê o próprio progresso (RLS) |
| Nível | nível n começa em 25·(n−1)·(n+2) XP (nível 10 = 2.700) |

**Incompatibilidades confirmadas** para a regra nova:
1. O torneio paga 0 XP: é preciso uma função de crédito nova, e o teto de 150 por lançamento não comporta torneio.
2. O torneio exige 2 humanos (`minHumanos: 2`, no início e na recuperação). O torneio com 1 humano não existe hoje, e liberá-lo é uma decisão de produto.
3. A mesa de torneio não informa ao coordenador a participação de cada humano (só pontos, negativas e ilesas). Sem isso não dá para pagar com segurança, e o extrator usa "não participou" como padrão.
4. O jogo individual não tem servidor que decida o resultado. Pagar XP a ele seria aceitar resultado do cliente.
5. Torneio com 3 ou mais humanos não tem categoria na ordem pedida.

## 2. Modelo: XP = base da modalidade × fator da colocação
"Mesmo desempenho" = a mesma colocação: 1º a 4º (a final do torneio ou a posição na partida) ou a fase em que caiu.
- **Por que não somar mesas:** somando, o campeão de 32 com 1 humano (4 mesas) passaria o de 16 com 2 humanos (3 mesas). A ordem quebraria na mesma colocação.

| # | Modalidade | Base | 1º | 2º | 3º | 4º | Semifinal | Quartas | 1ª fase |
|---|---|---|---|---|---|---|---|---|---|
| 1 | Torneio 32 · 2 humanos | 320 | **480** | 416 | 368 | 320 | 256 | 208 | 160 |
| 2 | Torneio 16 · 2 humanos | 280 | **420** | 364 | 322 | 280 | 224 | — | 140 |
| 3 | Torneio 32 · 1 humano | 250 | **375** | 325 | 287 | 250 | 200 | 162 | 125 |
| 4 | Torneio 16 · 1 humano | 220 | **330** | 286 | 253 | 220 | 176 | — | 110 |
| 5 | Tradicional · 2 humanos (v2) | 100 | **150** | 130 | 115 | 100 | — | — | — |
| 6 | Jogo individual | 0 | 0 | 0 | 0 | 0 | — | — | — |

Fator da colocação, comum a todas as modalidades: 150 / 130 / 115 / 100 / 80 / 65 / 50 %.
A tradicional com base 100 é exatamente o bruto da v2. Captura do Rei e a redução diária continuam só nela.

- **Ordem provada em teste:** vale para toda colocação, com XP cheio e reduzido (÷4).
- **Fases que só existem no torneio:** são comparadas com o 4º da tradicional.
- **Margem mínima:** 1ª fase do 16 com 1 humano = 110, contra 100 do 4º tradicional; reduzido, 27 contra 25.

## 3. Proteções
1. **Quem calcula:** só o servidor manda fatos (posição oficial, participação, fim oficial). O banco calcula o XP. O cliente nunca informa XP nem colocação.
2. **Torneio interrompido:** só `encerrado` paga, e com coerência (o 1º da final é o campeão). Interrompido, expirado ou incoerente = 0.
3. **Idempotência:** um lançamento por (torneio, conta), por índice único. Retry, reconexão e restart devolvem o que já foi gravado.
4. **Participação elegível:** a última mesa jogada de verdade e pelo menos metade das mesas. Mesa assistida pelo servidor não conta.
5. **Anti-farm:**
   - 1 humano: 2 torneios cheios por dia;
   - 2 humanos: 3 torneios cheios por dia;
   - dali em diante ÷4;
   - teto de 500 por torneio;
   - o limite de criações por conta que já existe continua (3 a cada 10 min).
6. **Identidade:** só conta verificada, porque o torneio já exige conta, e 3+ humanos = 0 até decisão.
7. **Ligar exige duas chaves:** código aprovado mais variável no servidor, e a chave no banco (padrão FALSE).

## 4. Decisões pendentes (dono)
- **D1. Os valores da tabela.** Os da tabela são provisórios.
- **D2. Liberar torneio com 1 humano.** Exige mudar `minHumanos` no servidor e aprovar o anti-farm.
- **D3. Torneio com 3+ humanos.** Proposta: pagar como "2 humanos". Hoje = 0.
- **D4. Abandono.** A regra da metade das mesas mais a última é proposta.
- **D5. Jogo individual.** 0 XP é proposto por segurança. Para pagar, ele teria de rodar no servidor.

## 5. Próximos passos técnicos (depois da D1)
- **Participação por mesa:** a `KingRoom` de torneio passa a informar a participação de cada assento ao coordenador (persistida no arquivo do torneio).
- **Crédito:** a `TorneioRoom` chama o crédito no fim oficial, com as duas chaves, pelo outbox de progresso (o mesmo da tradicional).
- **Migration:** escrever o corpo de `creditar_torneio_v1`, testar num Postgres descartável e depois aplicar, com autorização.

## 6. Arquivos
- `apps/server/src/progresso/politicaDeXp.ts`: política, ordem e verificador.
- `apps/server/src/torneio/xpDoTorneio.ts`: os fatos lidos do torneio.
- Testes: `politicaDeXp.test.ts`, `politicaDeXp.migration.test.ts` e `xpDoTorneio.test.ts`.
- `docs/xp-proporcional/migration-proposta.sql`: **não aplicar**; fora de `supabase/migrations`, sem teste em banco.
