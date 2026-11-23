// A CLASSIFICAÇÃO DE UMA MESA DO TORNEIO — e o desempate, que é só do torneio.
//
// O motor tem o ranking OFICIAL da partida, e nele empate é empate: dois jogadores com a mesma
// pontuação dividem a posição (ver `rankings` em @king/engine). Isso não muda. Mas o torneio
// precisa de exatamente dois classificados por mesa, então ele precisa de uma ordem total — e
// essa ordem é decidida AQUI, por uma cadeia fixa, sem tocar no motor.
//
// A CADEIA, nesta ordem (o primeiro critério que separa decide):
//   1. PONTUAÇÃO TOTAL oficial da partida (maior primeiro).
//   2. MENOS PONTOS PERDIDOS NAS MÃOS NEGATIVAS — a soma das mãos 1–6, mais perto de zero primeiro.
//      Com o total igual, quem perdeu menos na parte defensiva fez menos dano a si mesmo.
//   3. MAIS MÃOS NEGATIVAS ILESAS — negativas em que o jogador não perdeu ponto nenhum.
//   4. SORTEIO DETERMINÍSTICO pela semente da mesa: cada participante recebe um número derivado
//      da semente da mesa e do id dele; o MENOR passa. Não é sorte de quem recarrega a página: a
//      mesma mesa sempre dá o mesmo número, e qualquer um pode refazer a conta.
//
// Os critérios 1–3 são fatos da partida que o próprio motor calcula (`cumulative`, `negatives`,
// `matchStats`). O torneio não reconta carta nenhuma.
// A cadeia e a classificação moram em `@king/engine` (`torneio.ts`): o servidor do torneio online
// classifica pela MESMA função. Aqui ficam só os textos que a tela mostra.
import type { Criterio } from "@king/engine";

export { classificar, numeroDoSorteio } from "@king/engine";
export type { FatosDaMesa, Criterio, Desempate, Classificacao } from "@king/engine";

/** Como cada critério é dito na tela. Uma frase curta que se lê sem animação nenhuma. */
export const TEXTO_DO_CRITERIO: Record<Exclude<Criterio, "pontos">, string> = {
  negativas: "perdeu menos nas mãos negativas",
  ilesas: "saiu ileso de mais mãos negativas",
  sorteio: "venceu o sorteio da mesa (semente)",
};

/** A cadeia inteira, para a tela de regras. */
export const CADEIA_DE_DESEMPATE: readonly string[] = [
  "Pontuação total da partida",
  "Menos pontos perdidos nas mãos negativas",
  "Mais mãos negativas sem perder ponto",
  "Sorteio determinístico pela semente da mesa",
];
