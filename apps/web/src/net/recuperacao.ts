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
import { CHAVE_RECUPERACAO, CHAVE_RECUPERACAO_CONFERIVEL, CHAVE_RECUPERACAO_DONO } from "./constantes.js";
import { donoDaVolta, voltaDestaConta } from "../game/donoDosSaves.js";

/** `localStorage` pode lançar (Safari privado, storage cheio). Nunca derrubar o jogo por isso. */
function cofre(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function guardarRecuperacao(token: string, dono: string | null = donoDaVolta()): void {
  try {
    // O dono vai ANTES: a credencial nova nunca fica guardada sem ele.
    if (dono) cofre()?.setItem(CHAVE_RECUPERACAO_DONO, `${dono} ${token}`);
    else cofre()?.removeItem(CHAVE_RECUPERACAO_DONO);
    cofre()?.setItem(CHAVE_RECUPERACAO, token);
    cofre()?.setItem(CHAVE_RECUPERACAO_CONFERIVEL, token);
  } catch { /* sem persistência: só perde o retorno automático */ }
}

export function lerRecuperacao(): string | null {
  try {
    const v = cofre()?.getItem(CHAVE_RECUPERACAO);
    return v && v.includes(":") ? v : null;
  } catch {
    return null;
  }
}

/** A conta que guardou a credencial ATUAL. `null` = não anotada (ou a marca é de outra credencial). */
function donoDaRecuperacao(): string | null {
  try {
    const [dono, ...resto] = (cofre()?.getItem(CHAVE_RECUPERACAO_DONO) ?? "").split(" ");
    return dono && resto.join(" ") === lerRecuperacao() ? dono : null;
  } catch {
    return null;
  }
}

/** A credencial que a HOME pode oferecer: só a da conta em uso. A de outra conta fica guardada, sem aparecer. */
export function lerRecuperacaoDaConta(): string | null {
  const credencial = lerRecuperacao();
  return credencial !== null && voltaDestaConta(donoDaRecuperacao()) ? credencial : null;
}

export function esquecerRecuperacao(): void {
  try {
    cofre()?.removeItem(CHAVE_RECUPERACAO_DONO);
    cofre()?.removeItem(CHAVE_RECUPERACAO);
    cofre()?.removeItem(CHAVE_RECUPERACAO_CONFERIVEL);
  } catch { /* idem */ }
}

/**
 * Esta credencial foi gravada por uma versão que segura a TRAVA da sala? (30/11/2026) Uma aba aberta na versão
 * anterior grava só a chave principal e joga sem a trava: conferir a credencial dela derrubaria a partida.
 */
export function recuperacaoConferivel(): boolean {
  const atual = lerRecuperacao();
  try { return atual !== null && cofre()?.getItem(CHAVE_RECUPERACAO_CONFERIVEL) === atual; } catch { return false; }
}

/**
 * Troca `de` por `para` SÓ se `de` ainda for a guardada. Outra aba pode ter assumido o lugar, ou outra sala
 * ter entrado: a credencial delas nunca é sobrescrita por uma sessão mais velha.
 */
export function trocarRecuperacao(de: string | null, para: string): boolean {
  if (de === null || lerRecuperacao() !== de) return false;
  guardarRecuperacao(para, donoDaRecuperacao()); // a mesma volta, com a credencial nova: o dono não muda
  return true;
}

/** Apaga SÓ se for esta. */
export function esquecerSeFor(credencial: string | null): void {
  if (credencial !== null && lerRecuperacao() === credencial) esquecerRecuperacao();
}

/**
 * O código da sala embutido na credencial — usado para oferecer "voltar para a sala 0315".
 * Corta no PRIMEIRO ":" e devolve string: o zero à esquerda tem de sobreviver ao caminho todo.
 */
export function codigoDaRecuperacao(token: string): string {
  return token.split(":")[0] ?? "";
}
