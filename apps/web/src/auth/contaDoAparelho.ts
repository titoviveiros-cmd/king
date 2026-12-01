// O ID DA CONTA EM USO NO APP — sem segredo, só para separar os jogos salvos por conta.
//
// No app, a sessão mora no cofre do sistema e só é lida de forma assíncrona; a Home precisa saber de
// quem é o jogo salvo na hora. O cliente anota aqui o ID (nunca o token) quando a sessão aparece ou
// muda, e apaga quando ela sai. Na web não é usado: lá a sessão do SDK já responde.
export const MARCA_DA_CONTA = "king:conta-do-aparelho";

/** Só nesta execução do app: vale mesmo quando o cofre do sistema não abriu e a sessão mora só na memória. */
let destaExecucao: string | null = null;
export const contaDestaExecucao = (): string | null => destaExecucao;

export function anotarContaDoAparelho(id: string | null | undefined): void {
  destaExecucao = id || null;
  try {
    if (id) globalThis.localStorage?.setItem(MARCA_DA_CONTA, id);
    else globalThis.localStorage?.removeItem(MARCA_DA_CONTA);
  } catch { /* sem localStorage: vale o save sem dono */ }
}
