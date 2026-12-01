// DE QUEM É O JOGO SALVO — a separação entre contas no MESMO aparelho (29/11/2026).
//
// A partida individual e o mini-torneio contra bots moram no `localStorage`. Com mais de uma conta no
// aparelho, o "Continuar" de uma não pode aparecer para a outra. Cada save passa a ter a chave da
// conta: `king:partida:<id>`, `king:torneio:<id>`. Sem conta, a chave é a de sempre, sem sufixo.
//
// O SAVE SEM DONO (o de quem ainda não tinha conta, ou o de uma versão anterior) NUNCA passa sozinho
// para uma conta (decisão do dono, 29/11/2026): não há como saber de quem ele é. Quem joga sem conta
// continua a usá-lo normalmente; quem tem conta só fica com ele se disser que é seu — uma modalidade por
// vez, sem substituir um save que a conta já tenha (ver `recuperacaoDeSaves.ts`). Até lá, ele fica intacto.
//
// A leitura é SÍNCRONA, sem rede e sem criar ninguém: só o ID da conta, nunca o token.
//   • web: a sessão que o SDK guarda no `localStorage`;
//   • app: a sessão mora no cofre, então vale o id que o cliente anota (`MARCA_DA_CONTA`, sem segredo)
//     enquanto o marcador de sessão existir.
// Há sessão, mas não dá para saber de quem (`CONTA_DESCONHECIDA`): nada é lido nem gravado, até o id
// aparecer. Tratar essa pessoa como "sem conta" mostraria a ela o jogo sem dono de outra.
//
// Nada aqui sincroniza aparelhos: outro aparelho, outro jogo salvo.
import { identidadeConfigurada } from "../auth/identidade.js";
import { chaveDaSessao } from "../auth/progresso.js";
import { marcadorDeSessao } from "../auth/sessaoNativa.js";
import { MARCA_DA_CONTA } from "../auth/contaDoAparelho.js";

/** Onde um save é lido e gravado. Interface estreita: os testes passam um armazenamento falso. */
export interface Armazenamento {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

/** Há uma sessão neste aparelho, mas o id dela ainda não é conhecido. */
export const CONTA_DESCONHECIDA = "?";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const idValido = (v: unknown): string | null => (typeof v === "string" && UUID.test(v) ? v.toLowerCase() : null);

function localDoAparelho(): Armazenamento | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null; // acessar o `localStorage` pode LANÇAR (Safari com cookies bloqueados)
  }
}

/** O id da conta na sessão guardada pelo SDK (`user.id`, ou o `sub` do token). Nunca devolve o token. */
export function idDaSessao(bruto: string | null | undefined): string | null {
  if (!bruto) return null;
  try {
    const s = JSON.parse(bruto) as { user?: { id?: unknown }; access_token?: unknown } | null;
    const direto = idValido(s?.user?.id);
    if (direto) return direto;
    if (typeof s?.access_token !== "string") return null;
    const corpo = s.access_token.split(".")[1]?.replace(/-/g, "+").replace(/_/g, "/");
    return corpo ? idValido((JSON.parse(atob(corpo)) as { sub?: unknown }).sub) : null;
  } catch {
    return null;
  }
}

/** A conta em uso neste aparelho; `null` = sem conta; `CONTA_DESCONHECIDA` = há sessão, sem id conhecido. */
export function donoDosSaves(local: Armazenamento | null = localDoAparelho()): string | null {
  try {
    const r = identidadeConfigurada();
    if (!r.configurado || !local) return null;
    const chave = chaveDaSessao(r.url);
    const daWeb = chave ? local.getItem(chave) : null;
    if (daWeb) return idDaSessao(daWeb) ?? CONTA_DESCONHECIDA;
    return marcadorDeSessao(local) ? idValido(local.getItem(MARCA_DA_CONTA)) ?? CONTA_DESCONHECIDA : null;
  } catch {
    return null;
  }
}

/** A conta a anotar numa VOLTA ONLINE (sala ou torneio). Sem conta conhecida, nada é anotado. */
export function donoDaVolta(): string | null {
  const dono = donoDosSaves();
  return dono === CONTA_DESCONHECIDA ? null : dono;
}

/**
 * Esta volta online pode ser mostrada à conta em uso? (01/12/2026: as voltas ficam na Home.) A de outra conta
 * é só ESCONDIDA, nunca apagada. Sem conta anotada (versão anterior, ou jogo sem contas), vale como antes:
 * esconder faria alguém perder uma volta boa.
 */
export const voltaDestaConta = (anotada: string | null): boolean => anotada === null || anotada === donoDosSaves();

/**
 * O armazenamento visto pela conta `dono`. Quem joga o captura UMA vez, no começo: se a conta mudar no
 * meio, a partida em curso continua sendo gravada para quem a começou.
 */
export function armazenamentoDoDono(
  dono: string | null = donoDosSaves(), local: Armazenamento | null = localDoAparelho(),
): Armazenamento | null {
  if (dono === CONTA_DESCONHECIDA) return null;
  if (!local || !dono) return local;
  const minha = (k: string) => `${k}:${dono}`;
  return {
    getItem(k) { return local.getItem(minha(k)); },
    setItem(k, v) { local.setItem(minha(k), v); },
    removeItem(k) { local.removeItem(minha(k)); },
  };
}

/** Os saves SEM DONO, só para quem tem conta conhecida (é quem pode recuperá-los). Somente leitura. */
export function savesSemDono(
  dono: string | null = donoDosSaves(), local: Armazenamento | null = localDoAparelho(),
): Pick<Armazenamento, "getItem"> | null {
  return local && dono && dono !== CONTA_DESCONHECIDA ? { getItem: (k) => local.getItem(k) } : null;
}

/**
 * A pessoa disse que o save sem dono é DELA: ele passa a ser só desta conta. `esperado` é o save que ela
 * viu ao confirmar — se ele mudou nesse meio-tempo, nada acontece. Nunca substitui um save da conta.
 * A ordem protege o dado: grava com dono, confere, e só então remove o sem dono; se a remoção falhar, a
 * cópia é desfeita (o mesmo jogo não pode ficar disponível para duas contas). `false` = nada mudou.
 */
export function recuperarSaveSemDono(
  chave: string, esperado: string, dono: string | null = donoDosSaves(), local: Armazenamento | null = localDoAparelho(),
): boolean {
  if (!local || !dono || dono === CONTA_DESCONHECIDA) return false;
  const minha = `${chave}:${dono}`;
  try {
    if (local.getItem(minha) !== null || local.getItem(chave) !== esperado) return false;
    local.setItem(minha, esperado);
    if (local.getItem(minha) !== esperado) { local.removeItem(minha); return false; }
    try {
      local.removeItem(chave);
    } catch {
      local.removeItem(minha);
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/** Exclusão da conta: os jogos salvos DELA saem deste aparelho. Os de outras contas ficam. */
export function apagarSavesDaConta(dono: string | null, chaves: readonly string[], local: Armazenamento | null = localDoAparelho()): void {
  if (!dono || dono === CONTA_DESCONHECIDA) return;
  for (const k of chaves) {
    try { local?.removeItem(`${k}:${dono}`); } catch { /* sem armazenamento: nada a apagar */ }
  }
}
