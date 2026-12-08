// O INDIVIDUAL VALENDO XP NA CONTA (08/12/2026) — os textos e a pergunta "onde vale o XP?", num módulo puro.
//
// A partida individual e o mini-torneio têm DOIS caminhos, que nunca se misturam:
//   • "Neste aparelho": o jogo local de sempre (offline, pausa sem prazo, XP só deste aparelho);
//   • "Valendo XP na conta": a MESMA partida/torneio, jogada no servidor (sala privada, 1 conta + bots, começa na
//     hora). O XP é calculado e creditado lá; o XP local nunca vai para a conta, e a conta nunca recebe nada daqui.
//
// A escolha só aparece quando o caminho da conta pode funcionar: servidor e identidade configurados, uma conta neste
// aparelho e rede. Faltando qualquer um, a Home é a de sempre — nunca um bloqueio. Recusa do servidor (desligado,
// outra partida da conta aberta) = frase curta e a pessoa joga neste aparelho.
//
// Sem dependência de rede nem de React: o App importa daqui sem puxar o cliente Colyseus para o pacote inicial.
import type { EstadoVisivelDaConta } from "../auth/useConta.js";

export const ROTULO_NA_CONTA = "Valendo XP na conta";
export const ROTULO_NO_APARELHO = "Neste aparelho";
export const TITULO_DA_ESCOLHA = "Onde vale o seu XP?";
export const TEXTO_DA_ESCOLHA = {
  individual: "Na conta, a partida é jogada no servidor (você + 3 bots) e o XP vai para a sua conta. Neste aparelho, ela funciona sem internet, pausa quando quiser, e o XP fica só aqui.",
  torneio: "Na conta, o mini-torneio é jogado no servidor (você + bots) e cada mesa vale XP na sua conta. Neste aparelho, ele funciona sem internet, pausa quando quiser, e o XP fica só aqui.",
} as const;

/** O servidor não abre o individual na conta (desligado, ou servidor anterior a ele). */
export const AVISO_SOLO_INDISPONIVEL = "Valendo XP na conta não está disponível agora. Jogue neste aparelho.";

export interface CondicoesDoSoloNaConta {
  /** Há servidor multiplayer configurado nesta publicação. */
  servidor: boolean;
  /** Há provedor de identidade (a conta que recebe o XP). */
  identidade: boolean;
  /** O aparelho diz estar com rede (`navigator.onLine`). */
  online: boolean;
  /** O estado da conta na Home (`null` = publicação sem contas). */
  conta: EstadoVisivelDaConta | null | undefined;
  /** Há sessão guardada neste aparelho (convidado que já jogou online também tem conta). */
  sessaoGuardada: boolean;
  /** O servidor já disse, nesta execução, que o individual na conta está desligado (4017). */
  recusadoNestaExecucao: boolean;
}

/**
 * A ESCOLHA APARECE? Só quando o caminho da conta pode dar certo. Conta = Google/Apple vinculada, ou uma sessão já
 * guardada (o convidado que já jogou online tem progresso na conta). Conta em processamento/erro, sem rede ou
 * recusada: só o jogo local, como sempre.
 *
 * `conta` ausente (`null`/`undefined`) = o VÍNCULO Google/Apple está desligado nesta publicação (`VITE_KING_GOOGLE_LINK`,
 * como em produção hoje) — não que falte conta: com identidade configurada, quem já jogou online tem a sessão guardada
 * e recebe XP na conta. Então vale a mesma regra do convidado (08/12/2026, achado da fumaça da homologação).
 */
export function oferecerSoloNaConta(c: CondicoesDoSoloNaConta): boolean {
  if (!c.servidor || !c.identidade || !c.online || c.recusadoNestaExecucao) return false;
  if (c.conta === "google" || c.conta === "apple") return true;
  return (c.conta === "guest" || c.conta == null) && c.sessaoGuardada;
}

/** Lê `navigator.onLine` sem quebrar onde não existe (teste, SSR): sem a informação, supõe rede. */
export function aparelhoOnline(): boolean {
  try { return globalThis.navigator?.onLine !== false; } catch { return true; }
}
