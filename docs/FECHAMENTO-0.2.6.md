# 0.2.6: fechamento das ressalvas de persistência (29/11/2026)

Base: 0.2.5 (`c66d9fd`), homologada. **Só a web muda.** Servidor (`f4c95f4`, no ar), motor, migrations, protocolo e economia ficam iguais. Este documento substitui, em `RETOMADA-INDIVIDUAL-0.2.5.md`, as partes "Fim da partida", "Contas" e "Rollback".

## A. App fechado entre a última carta e o placar final
- **Antes (0.2.5):** a retomada saía na última carta. Se o app fechasse ali, o resultado e o recorde se perdiam.
- **Agora:** o save guarda a partida concluída até o Placar Final aparecer **por inteiro** (depois da animação, ou se a pessoa pular). Enquanto isso, a Home mostra **"↩ Ver resultado"**, nunca "Continuar". O resultado volta idêntico, refeito pelo motor.
- **Sem duplicar:**
  - **Recorde:** usa o ID da partida e é registrado uma vez. Se o app fechar antes da comemoração, ela aparece ao ver o resultado, uma única vez.
  - **Analytics:** o fim da partida também usa o ID, guardado só no aparelho e nunca enviado no evento.
  - **XP:** partida individual não dá XP, e isso não mudou.
- **Começar outra sem ver o resultado** pede confirmação. O placar antigo deixa de aparecer, mas o recorde dele, se houver, é registrado.
- **Mini-torneio individual:** já recuperava a partida concluída nesse caso (conferido). Não mudou.

## B. Saves sem conta
- **Antes (0.2.5):** o primeiro login no aparelho ficava automaticamente com o save sem conta.
- **Agora, nada é passado sozinho.**
  - **Sem conta:** a pessoa continua usando esses saves normalmente.
  - **Com conta:** se não houver nada salvo naquele modo, aparece **"Recuperar partida"** ou **"Recuperar mini-torneio"** (tracejado). A pergunta mostra o que está salvo ("mão 4 de 10", "16 participantes"). Só a opção "É meu, recuperar" passa o save para a conta. A opção destacada é "Deixar como está".
- **Garantias** (`game/donoDosSaves.ts`, `game/recuperacaoDeSaves.ts`):
  - uma modalidade por vez, sem mexer na outra;
  - nunca substitui um save da conta, nem um que esta versão não entenda;
  - confere de novo a conta e o save na hora do toque;
  - grava na conta, confere a gravação e só então remove o save sem conta. Se a remoção falhar, desfaz a cópia, para o mesmo save não ficar com duas contas;
  - se algo falhar, o save sem conta continua guardado.
- **Limite:** o aparelho não tem como provar de quem é um save sem conta. A recuperação confia na confirmação de quem está usando a conta.
- **Conta ainda não identificada** (há sessão, mas o ID não é conhecido): nenhum save é lido ou gravado. Isso pode acontecer no app logo após atualizar. A partida individual volta a salvar quando a conta é identificada, sem substituir outro save; antes disso, "Pausar" avisa. Um **mini-torneio** aberto nesse intervalo **não fica salvo**. É preciso resolver isso antes de publicar o Android.
- **Quem já jogou sozinho e depois recebe uma conta**, inclusive ao entrar como convidado numa partida online, precisará tocar em "Recuperar" uma vez.
- A persistência continua local. Não há sincronização entre aparelhos.

## Rollback da web (nenhum apaga saves ligados a uma conta)
| Voltar para | Efeito nos saves |
|---|---|
| **0.1.1** (pública atual) | Não conhece a partida individual salva nem os saves por conta: somem da tela, mas continuam guardados. Só lê o formato 1 do mini-torneio: um save novo **sem conta** não aparece. Se a pessoa **começar outro mini-torneio nela, o salvo é sobrescrito sem aviso** (conferido no código de `71a68a3`) |
| **0.2.4** | Os saves ligados a uma conta somem da tela, mas continuam guardados. Os mini-torneios sem conta continuam aparecendo |
| **0.2.5** | Um resultado ainda não visto não aparece, mas continua guardado se nenhuma partida nova começar. **Volta a passar saves sem conta automaticamente: não usar como rollback** |

## Não mudou
As dez mãos, torneios de 16 e 32, partidas com amigos, prazos e intervalos, taça e pódio, celebração de XP e de nível, velocidade dos bots e economia. XP individual e proporcional continuam desligados.
