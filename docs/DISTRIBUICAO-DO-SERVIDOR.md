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
Uma mesa de torneio **reaberta** (a sala caiu ou o servidor reiniciou) agora recomeça com **cartas novas**, independentes das anteriores. O limite de tentativas continua igual. A proteção contra erros provocados por um cliente está na seção abaixo.

## Robustez das salas
- **Erros contidos:** um erro inesperado em gesto, entrada ou temporizador fica na sala. Na leitura de uma mensagem, fecha só aquela conexão (`rooms/contencao.ts`). Pedido inválido não dá nova tentativa nem desfaz a mesa. Se uma publicação falhar no meio, a sala envia o estado de novo e rearma o relógio.
- **Logs:** os de `contencao.ts` mostram só o nome do erro e do método, com limite por minuto. O Colyseus também registra alguns erros por conta própria, **sem esse limite**. O teto de 120 mensagens por segundo e por conexão reduz o volume. **Nunca ligar `DEBUG` em produção.**
- **Mensagem desconhecida:** nas salas comuns, a conexão é fechada, como antes, mas sem devolver nada do que chegou. O torneio responde com um texto fixo.
- **`actionId`:** precisa ser um texto de até 64 caracteres. Qualquer outro valor é recusado e não é devolvido.
- **Ações automáticas:** têm uma assinatura do servidor, separada dos ids que os jogadores escolhem. Cada pronto automático é uma ação nova.
- **Assento vago (muda o comportamento de salas comuns):** quem sai de vez continua liberando o lugar. Antes, a partida podia parar quando chegasse a vez dele. Agora, o servidor joga e pede a próxima mão por esse lugar, com as mesmas regras de um jogador ausente, **até alguém sentar**. Quem senta recebe o prazo cheio a partir da próxima decisão. Participação, XP e elenco não mudam.
  - **Substituído na 0.2.7 (01/12/2026, decisão do dono):** quem abandona uma partida em curso é trocado por um **bot** na hora, e a conta não volta a ela. Isso só vale com o **pedido explícito** (`CLIENT_ABANDON`) seguido da saída consentida, na mesma conexão. Quem só caiu ou se ausentou mantém o lugar, mesmo se a conexão cair antes de confirmar uma volta. O mesmo vale para quem sai sem o pedido, como nos clientes antigos. Com conta, nenhum lugar fica vago em partida. As proteções desta lista continuam no código e nos testes (`rooms/presencaNaSala.test.ts` e `rooms/robustez.test.ts`).
- **Desfazer o "pronto":** o pronto automático volta a contar com o mesmo prazo, e a mesa não fica parada.
- **Prazo da jogada:** entrar, sair, cair sem confirmar a entrada ou alternar ausência e volta **nunca** faz o prazo recomeçar. No torneio, a ausência só pode encurtá-lo. O prazo do Placar conta sempre do fim da mão, e quem sai de vez no Placar passa a ter o prazo curto, de quem está desconectado.
- **"Pronto" repetido:** reenviar um pedido antigo não conta como gesto contra a inatividade no torneio. Cartas e trunfo já seguiam essa regra.
- **Sala comum vazia:** é encerrada no prazo de sempre (2 min), mesmo com um lugar reservado para quem caiu.
- **Mesas de torneio que não abriram:** a ronda tenta abrir de novo.
- **Um assento por mão:** numa sala comum, quem já viu as cartas de um assento não senta em outro na mesma mão. Volta para o seu ou espera a próxima. Isso vale por conta, e não impede alguém de usar outra conta.
- **Credencial antiga:** depois que a conta entra por outro aparelho, a conexão antiga é fechada e não recebe visões.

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
