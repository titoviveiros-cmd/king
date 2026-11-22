// AS MESAS SÓ DE BOTS — partidas DE VERDADE, sem tela.
//
// Nenhum resultado de bot é inventado: cada mesa sem o humano é uma partida inteira do KING,
// jogada pelo motor oficial com o Bot Normal nos quatro assentos — o mesmo `chooseNormalCard` /
// `chooseNormalTrump` que joga contra você na mesa solo (ver `KingGame.stepBotPlay`). A diferença
// é só que ninguém assiste: não há animação, pausa de leitura nem som.
//
// DETERMINISMO: o motor embaralha pela semente da partida e o Bot Normal não sorteia nada. Mesma
// semente e mesmos nomes → mesma partida, jogada por jogada. É o que deixa a persistência conferir
// um resultado salvo refazendo a partida, e o teste provar que nada mudou de uma execução a outra.
//
// FATIAS: a simulação é um GERADOR que cede o controle ao fim de cada mão. Quem a conduz
// (`executor.ts`) devolve a vez ao navegador entre uma fatia e outra, e a interface não congela
// enquanto oito mesas de Copa são jogadas.
// O código mora em `@king/engine` (`torneio.ts`): o servidor do torneio online joga as mesas só de
// bots pela MESMA função, e o resultado de uma mesa sem humano é o mesmo nos dois lugares.
export { fatosDoEstado, partidaDeBots, jogarMesaDeBots } from "@king/engine";
