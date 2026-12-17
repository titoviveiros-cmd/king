# 0.2.5: pausa e retomada da partida individual (29/11/2026)

Base: 0.2.4 (`f4c95f4`). **Só a web muda.** Servidor, motor, migrations, protocolo e economia ficam iguais. O servidor 0.2.4 que está no ar é compatível.

## O que muda para quem joga
- **Sair da partida individual** (botão "Sair" ou VOLTAR do aparelho) abre o mesmo diálogo do mini-torneio:
  - Continuar jogando;
  - Pausar e continuar depois;
  - Encerrar partida, que pede confirmação e não cria resultado, recorde nem XP.
- **Home por modalidade:** Jogar agora / ↩ Continuar partida; Jogar mini-torneio / ↩ Continuar mini-torneio; Jogar com amigos.
  - "Continuar" fica abaixo do "Jogar" da mesma modalidade e tem só contorno; "Jogar" é preenchido. Ele só aparece se houver um jogo salvo válido e não concluído.
  - O arranjo vertical foi escolhido porque, nas telas de 667 px, colocar os botões lado a lado exigiria mais uma linha e separaria "Jogar" de "Continuar".
- **Jogo salvo:** começar outro na mesma modalidade pede confirmação. O salvo só é trocado quando o novo começa. Desistir na escolha do avatar ou do formato não perde nada.

## Como funciona
| Peça | Onde |
|---|---|
| Registro de jogadas, o mesmo do mini-torneio, agora comum aos dois | `game/partidaComRegistro.ts` |
| Partida individual e save `king:partida` (esquema 1, **sem data**) | `game/partidaIndividual.ts` |
| Gravar a cada mudança, pausar, continuar e encerrar | `game/usePartidaIndividual.ts` |
| Separação por conta | `game/donoDosSaves.ts`, `auth/contaDoAparelho.ts` |
| Diálogo comum (estilos de `torneio.css`, sem mudar valores) | `ui/DialogoDeEscolha.tsx`, `ui/SaidaDaPartida.tsx` |

- **Retomada exata:** o save guarda a semente, as jogadas e uma conferência. O motor refaz a partida e recusa jogadas ilegais. Assim voltam o baralho, as mãos, a vaza, a vez, o contrato, as penalidades, a pontuação e o histórico. Os bots não têm memória própria: decidem pelo estado da partida.
- **Pausa visual:** se a pessoa sair enquanto uma vaza já encerrada ainda aparece, ao voltar essa pausa não se repete. Na mão 10, o anúncio aparece de novo ao retomar. O estado da partida é o mesmo.
- **Os bots não jogam** com a pergunta de saída aberta, na Home ou, na partida individual, com a tela oculta. A velocidade deles não mudou.
- **Fim da partida:** a retomada sai quando a última carta é jogada. Se o app fechar antes do Placar Final, essa tela e o registro do recorde se perdem, como já acontecia.
- **Sem conseguir salvar** (aba anônima, sem espaço), a pausa **não** sai da mesa e avisa. O encerramento do app nesse caso perde a partida.
- **Duas abas:** uma partida antiga não sobrescreve uma nova aberta em outra aba. Duas abas na **mesma** partida gravam no mesmo save, e vale a última gravação.
- **Save inválido ou de versão desconhecida:** não aparece na Home, não é apagado ao ser lido e não afeta o outro modo.
- **Recorde:** o ID da partida fica no save, então uma partida retomada não entra duas vezes no Top 3.

## Contas
- Com conta, a chave do save leva o ID: `king:partida:<id>` e `king:torneio:<id>`. Sem conta, ela continua a mesma de antes.
- O save **sem dono** (feito antes da conta ou em versão anterior) passa para a **primeira conta** que o lê. Se essa conta já tiver um save, ela mantém o dela, e o sem dono não é alterado.
- A partida em andamento continua gravada para a conta que a abriu. Excluir a conta apaga os jogos salvos **dela** neste aparelho.
- Na web, o ID vem da sessão já guardada. No app, o cliente grava só o ID, nunca o token.
- Se um convidado perder a sessão e receber outro ID, os jogos salvos do ID antigo não aparecem para o novo.
- **Não há sincronização entre aparelhos.**

## Compatibilidade e rollback
- Nenhuma mensagem, versão de protocolo, migration ou variável nova. Não é preciso mudar o servidor.
- **Rollback da web para a 0.2.4 ou anterior:** essas versões não leem os saves separados por conta. O "Continuar mini-torneio" de quem tem conta **some, mas o save não é apagado** e volta com a 0.2.5. A retomada individual só existe a partir da 0.2.5.

## Não mudou
Regras das dez mãos, torneios de 16 e 32, limite multiplayer de 5 minutos, intervalos, celebração de XP, taça e pódio, velocidade dos bots, economia. XP individual e proporcional continuam desligados.
