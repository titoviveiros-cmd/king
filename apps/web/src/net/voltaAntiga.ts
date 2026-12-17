// A VOLTA DE VERSÃO ANTERIOR (01/12/2026): não diz de que conta é.
//
// Ela nunca aparece na Home, nunca é usada nem passada a uma conta e nunca é apagada. A credencial da sala abriria
// o lugar para quem tocasse, e nada neste aparelho prova de quem ela é. A porta segura é o CÓDIGO: a pessoa o
// digita, e o servidor só devolve o lugar à conta verificada que é dona dele. O código guardado também não é
// mostrado: pode ser o da sala particular de outra pessoa.
//
// A orientação usa o lugar de avisos do painel "Jogar com amigos", que fica ao lado do código da SALA. O código do
// torneio (seis números) é digitado na tela dele: aqui, os quatro primeiros poderiam abrir a sala de outras
// pessoas. No lobby, o lugar não é prometido. Ela some quando esta conta entra online.
import { cofreDaVolta, voltasSemDono, type Armazenamento } from "../game/donoDosSaves.js";
import { lerUltimoTorneio } from "../torneio/online/registro.js";
import { CHAVE_JA_ENTROU } from "./constantes.js";
import { lerRecuperacao } from "./recuperacao.js";

export const ORIENTACAO_DA_SALA =
  "Estava em uma partida antes da atualização? Digite aqui o mesmo código da sala, com a mesma conta. O servidor confere se o lugar é seu.";
export const ORIENTACAO_DO_TORNEIO =
  "Estava em um torneio antes da atualização? Toque em Mini-torneio online e digite lá o mesmo código, com a mesma conta.";

/** O que dizer a quem tem uma volta de versão anterior e ainda não entrou online desde a atualização, ou `null`. */
export function orientacaoDaVoltaAntiga(agora = Date.now()): string | null {
  try {
    const antigas = voltasSemDono();
    const meu = cofreDaVolta();
    if (!antigas || !meu || meu.getItem(CHAVE_JA_ENTROU) !== null) return null;
    const sala = lerRecuperacao(antigas) !== null ? [ORIENTACAO_DA_SALA] : [];
    const torneio = lerUltimoTorneio(agora, antigas) !== null ? [ORIENTACAO_DO_TORNEIO] : [];
    return [...sala, ...torneio].join(" ") || null;
  } catch {
    return null;
  }
}

/** A conta que capturou `cofre` entrou online. Sem contas nesta publicação, não há o que anotar. */
export function anotarEntradaOnline(cofre: Armazenamento | null): void {
  try { if (voltasSemDono()) cofre?.setItem(CHAVE_JA_ENTROU, "1"); } catch { /* sem armazenamento: só o aviso fica */ }
}
