// CREDENCIAL DE RETORNO — o que permite voltar ao MESMO assento depois de recarregar a página.
//
// Formato entregue pelo servidor: `roomCode:token`. É segredo do dono: chega só no
// `SERVER_WELCOME` de quem entrou, nunca é difundida e nunca entra no estado sincronizado.
//
// Ela ROTACIONA a cada retorno — o servidor manda uma nova no `SERVER_WELCOME` da reconexão.
// Por isso `guardar` é chamado sempre que um `SERVER_WELCOME` chega, e não só no primeiro.
//
// Nível de segurança: credencial *bearer* de MVP. Quem tiver a string, tem o assento. É coerente
// com o estágio do produto (sala privada entre amigos, código de 4 dígitos) e está registrado
// como dívida — não como descuido.
//
// CADA CONTA TEM A SUA (01/12/2026): o padrão é o armazenamento da conta em uso (`cofreDaVolta`). Quem joga passa
// o que capturou ao entrar, do começo ao fim.
import { CHAVE_RECUPERACAO, CHAVE_RECUPERACAO_CONFERIVEL } from "./constantes.js";
import { cofreDaVolta, type Armazenamento } from "../game/donoDosSaves.js";

// `localStorage` pode lançar (Safari privado, storage cheio). Nunca derrubar o jogo por isso.

export function guardarRecuperacao(token: string, cofre: Armazenamento | null = cofreDaVolta()): void {
  try {
    cofre?.setItem(CHAVE_RECUPERACAO, token);
    cofre?.setItem(CHAVE_RECUPERACAO_CONFERIVEL, token);
  } catch { /* sem persistência: só perde o retorno automático */ }
}

export function lerRecuperacao(cofre: Pick<Armazenamento, "getItem"> | null = cofreDaVolta()): string | null {
  try {
    const v = cofre?.getItem(CHAVE_RECUPERACAO);
    return v && v.includes(":") ? v : null;
  } catch {
    return null;
  }
}

export function esquecerRecuperacao(cofre: Armazenamento | null = cofreDaVolta()): void {
  try {
    cofre?.removeItem(CHAVE_RECUPERACAO);
    cofre?.removeItem(CHAVE_RECUPERACAO_CONFERIVEL);
  } catch { /* idem */ }
}

/**
 * Esta credencial foi gravada por uma versão que segura a TRAVA da sala? (30/11/2026) Uma aba aberta na versão
 * anterior grava só a chave principal e joga sem a trava: conferir a credencial dela derrubaria a partida.
 */
export function recuperacaoConferivel(cofre: Armazenamento | null = cofreDaVolta()): boolean {
  const atual = lerRecuperacao(cofre);
  try { return atual !== null && cofre?.getItem(CHAVE_RECUPERACAO_CONFERIVEL) === atual; } catch { return false; }
}

/**
 * Troca `de` por `para` SÓ se `de` ainda for a guardada. Outra aba pode ter assumido o lugar, ou outra sala
 * ter entrado: a credencial delas nunca é sobrescrita por uma sessão mais velha.
 */
export function trocarRecuperacao(de: string | null, para: string, cofre: Armazenamento | null = cofreDaVolta()): boolean {
  if (de === null || lerRecuperacao(cofre) !== de) return false;
  guardarRecuperacao(para, cofre);
  return true;
}

/** Apaga SÓ se for esta. */
export function esquecerSeFor(credencial: string | null, cofre: Armazenamento | null = cofreDaVolta()): void {
  if (credencial !== null && lerRecuperacao(cofre) === credencial) esquecerRecuperacao(cofre);
}

/**
 * O código da sala embutido na credencial — usado para oferecer "voltar para a sala 0315".
 * Corta no PRIMEIRO ":" e devolve string: o zero à esquerda tem de sobreviver ao caminho todo.
 */
export function codigoDaRecuperacao(token: string): string {
  return token.split(":")[0] ?? "";
}
