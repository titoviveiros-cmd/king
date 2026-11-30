# Distribuição das cartas no servidor

**Estado:** candidata local, sem publicação. Base: `8368415` (web 0.2.6). Nesse commit, o servidor e o motor são iguais aos de `f4c95f4`. **Não inclui XP, migration, mudança de protocolo nem de regra.** A web não precisa ser publicada de novo.

## Como funciona
| Parte | Regra |
|---|---|
| **Origem** | Cada mão recebe um baralho novo, sorteado no momento em que começa. O sorteio usa `crypto.randomInt` em um Fisher-Yates com inteiros, sem viés (`match/baralho.ts`) |
| **Segredo** | Não existe semente nem segredo de partida. Nada vai para arquivo, log, backup ou mensagem. A próxima mão ainda não existe |
| **Proteção no motor** | `createMatch(jogadores, null)` cria uma partida que **recusa** começar uma mão sem um baralho completo. Esquecer o baralho causa erro e nunca volta à semente |
| **Falha do gerador** | A mão não começa e nada fica pela metade. A sala tenta de novo, 5 vezes, com 1 s entre elas. No limite, só ela se desfaz. No torneio, isso gasta uma das 3 tentativas da mesa, inclusive nas mesas de bots. Não existe caminho alternativo |
| **Onde vale** | Salas comuns, mesas de torneio e mesas só de bots |
| **Sorteio público do torneio** | Chave, nomes e avatares dos bots usam o gerador do sistema, sem relação com a semente do torneio |
| **Semente do torneio** | Continua no arquivo só para o último critério de desempate e para conferir o arquivo. Não distribui cartas |
| **Partidas no aparelho** | Sem mudança: mesma semente, mesmas cartas, mesmos saves |

## Mudança de comportamento
Uma mesa de torneio **reaberta** (a sala caiu ou o servidor reiniciou) agora recomeça com **cartas novas**, independentes das anteriores. O limite de tentativas continua igual. Os gestos e entradas de um cliente não derrubam a sala nem o servidor (seção abaixo).

## Robustez das salas
- **Erros contidos:** um erro inesperado em gesto, entrada ou temporizador fica na sala (`rooms/contencao.ts`). O log mostra só o nome do erro e do método, com limite por minuto. Pedido inválido não dá nova tentativa nem desfaz a mesa.
- **`actionId`:** precisa ser um texto de até 64 caracteres. Qualquer outro valor é recusado e não é devolvido.
- **Ações automáticas:** têm uma assinatura do servidor, separada dos ids que os jogadores escolhem.
- **Um assento por mão:** numa sala comum, quem já viu as cartas de um assento não senta em outro na mesma mão. Volta para o seu ou espera a próxima. Isso vale por conta, e não impede alguém de usar outra conta.
- **Credencial antiga:** depois que a conta entra por outro aparelho, a conexão antiga é fechada e não recebe visões.
- **Fora desta mudança:** sair de vez de uma sala comum continua liberando o assento para outra pessoa (regra atual).

## Torneios em andamento e rollback
- O formato do arquivo não muda. Os dois servidores leem os arquivos um do outro em todas as fases.
- **Na atualização:** resultados confirmados ficam iguais. Mesas em jogo recomeçam com cartas novas. Num torneio iniciado pelo servidor anterior, a chave e os nomes não mudam, e todas as próximas mãos usam a distribuição nova.
- **Salas comuns:** como em qualquer reinício, as partidas em andamento terminam. Escolher um momento sem partidas.
- **No rollback para `f4c95f4`:** os torneios continuam, mas a distribuição **volta à anterior**. Usar só em regressão crítica e corrigir logo.

## Testes
- `packages/engine/src/baralhoExterno.test.ts`
- `apps/server/src/match/baralho.test.ts`: inclui o teste de viés e um alarme para o caso de outro ponto do servidor distribuir cartas.
- `apps/server/src/rooms/robustez.test.ts`: os itens da seção "Robustez das salas" e a falha do gerador.
- `apps/server/src/rooms/distribuicao.test.ts`: salas reais, queda da sala, reinício, arquivo e sorteio público.

## Próximas partidas individuais com XP
Elas devem usar a mesma entrada (`createMatch(…, null)` e um baralho por mão). Para pausar sem prazo, o registro precisa guardar a mão **já distribuída**, e nunca algo que permita calcular as próximas.
