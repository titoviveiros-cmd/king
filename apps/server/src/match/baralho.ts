// A ORIGEM DAS CARTAS DAS PARTIDAS DO SERVIDOR — salas comuns, mesas de torneio e mesas só de bots.
//
// Cada mão recebe um baralho NOVO, sorteado no instante em que começa, pelo gerador criptográfico do
// sistema (`crypto.randomInt`, uniforme: sem o viés de arredondar um número em [0, 1)).
//
// Não existe semente nem segredo de partida, então não há o que guardar, gravar, enviar ou proteger em
// backup: a única cópia das cartas é a mão em curso, na memória do servidor. A mão seguinte ainda não
// existe, e nada que um cliente veja — cartas, placares, nomes, chave — tem relação com ela.
//
// Uma mesa de torneio REABERTA (a sala caiu, o servidor reiniciou) joga com cartas novas: as da
// tentativa anterior já foram vistas por quem estava nela.
//
// Não há caminho alternativo. Se o gerador do sistema falhar, a exceção sobe e a mão não começa.
import { randomInt } from "node:crypto";
import { embaralharCom, makeDeck, type Card } from "@king/engine";

/** Um inteiro uniforme em [0, n), do gerador criptográfico do sistema. */
export const inteiroSeguro = (n: number): number => randomInt(n);

/** Uma cópia embaralhada, sem viés. */
export const embaralharSeguro = <T>(itens: readonly T[]): T[] => embaralharCom(itens, inteiroSeguro);

/** Um baralho completo, independente de qualquer outro. É a fonte de cartas do servidor. */
export const baralhoSeguro = (): Card[] => embaralharSeguro(makeDeck());
