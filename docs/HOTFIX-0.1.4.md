# KING — Web 0.1.4: mini-torneio solo sem prazo; interrupção volta ao ponto exato, saída voluntária concluída pelos bots (preparado em 27/11/2026, NÃO publicado)

> **Ajuste final (opção B do dono, 27/11/2026):** a interrupção **involuntária** volta à mesma partida, no ponto exato. Só a saída **voluntária** faz os bots concluírem. Isso substitui a primeira versão deste documento (commit `d321e30`), que concluía pelos bots também no fechamento abrupto.

A 0.1.4 é a **versão candidata** que substitui a 0.1.3 antes da publicação.
- A 0.1.2 e a 0.1.3 nunca foram ao público.
- Os deployments protegidos dessas versões **não devem ser promovidos**:
  - `dpl_694zvuFLE9wu5BAy3u6Xm2VpCvLN` (0.1.2);
  - `dpl_5dk5eBCLNJu8vzHEuZN12iXdqKSf` (0.1.3).
- A 0.1.4 inclui a 🏆 Chave da 0.1.3. Já o prazo de 3 min da 0.1.2 foi **substituído** pela decisão do dono de 27/11/2026, descrita abaixo.

## A decisão (torneio com UM humano e bots, 16 e 32 participantes)
| Situação | 0.1.2 / 0.1.3 | 0.1.4 |
|---|---|---|
| Ausência (app fechado, outra tela, celular bloqueado) | 3 min encerram o torneio | **Sem prazo.** O "Continuar mini-torneio" fica disponível enquanto o torneio for válido e não concluído, dias ou semanas depois |
| Consultar a chave, bloquear a tela ou receber notificação, com o app vivo | Mesma partida (até 3 min) | Mesma partida, **sem limite de tempo**. Nada roda nem renova enquanto a pessoa está fora |
| "Sair" na Mesa, "Home" no placar ou VOLTAR do Android | Volta ao confronto, e a partida **recomeçava do início** | Pergunta **"Sair da partida?"**. Confirmado: os **bots concluem a partida** pelo motor oficial, a partir de onde ela está; o resultado entra na chave **uma vez**; a pessoa o vê ao voltar; a próxima mesa **espera** o "▶ Jogar" |
| **Interrupção involuntária:** recarga da página, app encerrado pelo Android, navegador fechado de repente, bateria | A partida recomeçava do início | O **registro de jogadas** fica no save a cada jogada. O "Continuar" **refaz a partida pelo motor** e volta **direto à Mesa, no ponto exato** (cartas, vaza, vez, placar), sem prazo. Nenhum resultado é registrado |
| Eliminação (na saída voluntária) | — | Respeitada. Não há classificação artificial |
| Saída voluntária durante a final | — | A final é concluída. O resultado oficial fica guardado até a pessoa vê-lo e depois sai do aparelho |
| Save da 0.1.1 (esquema 1) e da 0.1.2/0.1.3 (esquema 2) | Expirado e apagado | **Recuperado.** Uma partida em andamento desses saves não tem registro de jogadas, então volta o **confronto** da mesma mesa, com um aviso, e o "▶ Jogar" a recomeça do início, com o mesmo baralho. É o último estado válido que existe. O mesmo acontece com um registro danificado |

## Como funciona
- **`partidaDoTorneio.ts`**
  - Cada mutação do estado entra num registro, `acoes`: trunfo, carta e virada de mão, de qualquer assento.
  - **`refazer`** reaplica o registro pelas mesmas funções do motor (`selectTrump`, `playCard`, `startNextHand`). Elas recusam jogada ilegal, carta fora da vez e virada fora de hora.
  - A conferência (mão, vaza, cartas na mesa, vazas fechadas, placar e fim) tem de bater. Os bots **não decidem de novo**: as jogadas deles vêm do registro.
  - **`concluirComBots`** joga o resto com o Bot Normal nos quatro assentos. Com o humano no Bot Normal desde o início, o resultado é idêntico ao da mesa toda de bots.
- **`persistencia.ts`**: esquema 3, sem data nenhuma.
  - `partida` guarda o registro e a conferência.
  - `aVer` guarda o resultado que a pessoa ainda não viu, e `porBots` diz se esse resultado foi concluído pelos bots.
  - A leitura aceita os esquemas 1, 2 e 3. Qualquer coisa adulterada torna o save **inteiro** inválido, que é descartado com aviso e nunca consertado pela metade.
- **`retomada.ts`**: função pura que define o que a pessoa vê ao tocar "Continuar".
  - **Partida pendente com registro válido** → a partida refeita, direto na Mesa.
  - **Sem registro válido** → confronto com aviso.
  - **`aVer`** → classificação.
  - **Caso contrário** → o passo atual.
  - **`concluirNaSaida`** é o caminho da saída voluntária.
- **`ModoTorneio.tsx`**:
  - sem o pulso de 10 s e sem o relógio de ausência;
  - grava o registro a cada jogada;
  - **`ConfirmarSaida`** reutiliza a mecânica do painel da chave (foco, Escape, teclado que não chega ao leque);
  - na saída confirmada, os bots concluem a partida na hora.
- **`App.tsx`**: a Home não reavalia prazo; o botão é só lido.

## Sem mudança
- Partida tradicional: o "Sair" continua indo direto à Home, sem pergunta.
- XP: o modo solo não tem XP.
- Recordes: o torneio não conta.
- Torneio online e XP proporcional: não estão nesta base.
- A 🏆 Chave (0.1.3).
- O 16 e o 32.
- "Recomeçar" no placar entre mãos: recomeça a mesma mesa, com a mesma semente, por escolha da pessoa.

## Provas (no commit desta versão)
- **Unidade:**
  - `retomada.test.ts`:
    - o registro refaz a partida **byte a byte** (o `MatchState` inteiro), em 4 situações;
    - a retomada volta à Mesa com o estado idêntico, e a partida segue igual depois dela;
    - partida terminada no instante do fechamento: o resultado entra uma vez;
    - refazer é recusado com dados adulterados;
    - saída: conclusão = mesa de bots, sem duplicar;
    - casos de eliminação, final, 32 e save 0.1.1.
  - `torneioSemPrazo.test.ts`: dias e semanas, esquemas 1 e 2 recuperados, nada de pulso na fonte.
  - `persistencia.test.ts`: integridade do esquema 3.
- **E2E** (`tests/torneioSolo.spec.ts`, no app buildado):
  - recarga no meio da mão;
  - navegador fechado e reaberto 20 dias depois;
  - bloqueio de 4 min e de 3 dias;
  - consulta;
  - VOLTAR;
  - saída voluntária;
  - semifinal e final;
  - 32;
  - eliminado;
  - partida tradicional.

## Publicação e rollback
- **Publicação:** a mesma rota R1, com um deployment **novo**. Não reutilizar nenhum deployment anterior.
- **Rollback:** `vercel rollback dpl_BUEi2vjN --scope tito-viveiros-games` (v0.1.1).
  - Um save do esquema 3 lido pela 0.1.1 é **descartado** com o aviso de save danificado, porque a 0.1.1 só aceita o esquema 1.
  - O torneio em andamento se perde, mas nada quebra.
