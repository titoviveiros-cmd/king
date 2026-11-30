# XP dos torneios: abandono, humanos efetivos e fraude (29/11/2026)

**Estado:** implementado e testado só localmente. **Política DESLIGADA.** **Regra 4 aprovada pelo titular em 30/11/2026 (opção A).**
Bases mantidas: 320 / 280 / 250 / 220 / 100 / 50.

## 1. Regras implementadas
| # | Regra | Onde |
|---|---|---|
| 1 | **Humano efetivo** = conta que jogou de verdade ao menos **uma mesa concluída** (conectada no fim e com ≥ 60% das próprias jogadas). Bots, quem só entrou e quem deixou o servidor jogar não contam | `contaEfetiva` (TS) e `conta_efetiva_v1` (SQL) |
| 2 | O **banco** conta os efetivos, com os fatos de **todas** as contas do elenco, e deles tira a categoria e o limite diário. 0 efetivos = zero para todos | `creditar_torneio_v1` |
| 3 | Quem **abandona enquanto disputa** recebe zero (por escolha, ausência ou inatividade), até na final e mesmo com 60% das jogadas. Inatividade que venceu logo antes de a mesa acabar também conta | `abandonouDisputando` |
| 4 | Quem jogou uma mesa de verdade e **depois** abandonou recebe zero, mas **conta** para a categoria dos outros | a mesma função da regra 1 (único lugar em cada linguagem) |
| 5 | **Sair depois de eliminado não é abandono.** O XP fica | `abandonouDisputando` |
| 6 | Torneio interrompido, expirado, incoerente, com participação incompleta ou **iniciado com a política desligada**: nenhum crédito | `creditoDoTorneio` |
| 7 | Reenvio idêntico não duplica. Reenvio com fatos **diferentes** não muda nada e fica registrado (`reenvios_divergentes`, com alerta na auditoria) | `creditar_torneio_v1` |

**Por que a regra 5 precisou de cuidado:** `t.abandonos` também recebe quem já foi eliminado e ficou 5 min fora. Zerar todos os que estão nessa lista tiraria o XP de eliminados legítimos. Por isso a regra compara o horário do abandono com o da eliminação. Na dúvida, o resultado é zero.

## 2. A regra 4 contra fraude
O cúmplice campeão passa de 330 para 420 XP (16) ou de 375 para 480 (32): **+27% e +28%**. Além disso, a faixa de 2+ dá **3 torneios cheios por dia**, separados dos 2 da faixa de 1 humano.

| Ataque | Resultado |
|---|---|
| Conta que só entra, ou abandona antes de concluir uma mesa | **Bloqueado:** não conta |
| Conta parada, com o servidor jogando por ela | **Bloqueado:** não conta |
| Conta que joga **uma** mesa e abandona | **Conta** (regra 4). Ela recebe 0 |
| Conta que joga **uma** mesa e **perde de propósito** | **Conta.** Ela ainda recebe 140 (16) ou 160 (32) |
| Duas contas da mesma pessoa jogando até o fim | **Conta.** Não há como distinguir de dois amigos |
| Uma conta que joga uma mesa e abandona em vários torneios, para ajudar várias contas | **Conta.** Perder de propósito serve para o mesmo fim |

**Conclusão:** existe possibilidade relevante de abuso, mas ela vem da **segunda conta que joga de verdade**, e não do abandono. Quem frauda troca "abandonar" por "perder de propósito", faz o mesmo esforço e ainda recebe XP. Punir a categoria quando alguém abandona prejudicaria quem ficou e **quase não dificultaria** a fraude. O teste "FRAUDE — perder a 1ª mesa de propósito…" registra essa comparação. **Nenhuma alternativa elimina toda fraude com várias contas.**

## 3. Alternativas
| Opção | Efeito na fraude | Custo para quem joga certo |
|---|---|---|
| **A. Conta sempre (implementada e recomendada)** | Bloqueia quem só entra e quem não joga. Não bloqueia a conta que joga de verdade | Nenhum |
| B. Quem abandona nunca conta | Quase nenhum: basta perder de propósito | **Alto:** quem ficou perde até 105 XP por torneio por causa da saída de outra pessoa |
| C. Conta para a base, mas o limite diário usa só quem ficou até o fim | Pequeno, e contornável do mesmo jeito | Médio: a partir do 3º torneio do dia, se alguém sair |
| D. Limite por **dupla repetida**: a mesma dupla vale como 2+ só em N torneios por dia; depois, como 1 humano | O maior entre estas, mas contornável com mais contas | Médio: amigos que sempre jogam juntos. Só em torneios com **exatamente 2** humanos efetivos |
| E. Limite diário único (3 cheios, somando as duas faixas), em vez de 3 + 2 | Reduz o teto diário de qualquer fraude | Baixo: quem faz mais de 3 torneios no mesmo dia. **Muda um limite já aprovado** |

**Recomendação:** ativar com a **A** e medir. A auditoria já mostra, **sem identificar ninguém**:
- torneios em que a categoria 2+ dependeu de quem abandonou;
- a maior repetição da mesma dupla em torneios com 2 humanos **efetivos**, em 7 dias. É uma triagem, não uma prova.

Se houver repetição suspeita, avaliar primeiro a **D**. D e E exigem decisão, migration e testes próprios. Não implementei nenhuma delas.

## 4. Limite conhecido: quando todos saem
Se **todos** os que ainda disputam abandonarem e o torneio ficar 5 min sem nenhum humano ativo, ele é **interrompido**. Pela regra 6, até quem foi eliminado corretamente fica sem XP. Se esse jogador continuar conectado, vendo a chave, o torneio segue.

Isso permite que o último jogador prejudique os eliminados que já saíram. Para evitar isso, o servidor teria de terminar o torneio com bots, o que **muda uma regra do torneio** e por isso não foi feito. Um teste registra esse comportamento ("LIMITE CONHECIDO"). É a decisão 3 do `IMPLANTACAO.md`.

## 5. D6 (sequência de dias): proposta para depois
Hoje, e na primeira ativação, torneio **não** conta para a sequência. O T34 prova isso e também que os torneios não reduzem o XP da partida tradicional. Nada foi mudado.

Proposta para uma rodada própria, depois de ao menos 7 dias com o XP ativo e sem alertas:
1. **O que conta:** o dia do fim oficial do torneio, em Brasília, com crédito **positivo** e **2 ou mais humanos efetivos**. É a mesma exigência de 2+ humanos da partida tradicional.
2. **Banco:** uma nova migration muda só `king_private.sequencia_de`. Ela junta partidas e torneios válidos, com um **marco próprio** para os torneios e sem contar dias passados.
3. **Origem do dia:** hoje, `sequencia_partida` guarda o id de uma **partida**, e o Placar Final compara esse id. Para torneio, é preciso uma coluna nova e opcional. Gravar o id do torneio na mesma coluna confundiria a tela.
4. **Testes:** refazer os testes S (S18 e S19 precisam mudar de propósito), os de virada do dia e os de partida e torneio no mesmo dia.
5. **Rollback próprio:** voltar à função atual. Nenhum XP muda.
