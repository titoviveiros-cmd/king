// DE QUEM É O JOGO SALVO — a separação entre contas no MESMO aparelho (29/11/2026).
//
// A partida individual e o mini-torneio contra bots moram no `localStorage`. Com mais de uma conta no
// aparelho, o "Continuar" de uma não pode aparecer para a outra. Cada save passa a ter a chave da
// conta: `king:partida:<id>`, `king:torneio:<id>`. Sem conta, a chave é a de sempre, sem sufixo.
//
// O SAVE SEM DONO (o de quem ainda não tinha conta, ou o de uma versão anterior) é ADOTADO pela
// primeira conta que o lê, e deixa de existir sem dono. É o caminho comum: a pessoa joga sozinha, entra
// numa sala, ganha a conta de convidado e continua com o mesmo jogo salvo. Se a conta já tem um save
// próprio, ele vale, e o sem dono não é tocado.
//
// A leitura é SÍNCRONA, sem rede e sem criar ninguém: só o ID da conta, nunca o token.
//   • web: a sessão que o SDK guarda no `localStorage`;
//   • app: a sessão mora no cofre, então vale o id que o cliente anota (`MARCA_DA_CONTA`, sem segredo)
//     enquanto o marcador de sessão existir.
// Sem como saber o id, vale o save sem dono: nenhum save que já é de uma conta aparece.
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

/** A conta em uso neste aparelho, ou `null` (sem conta, ou sem como saber). */
export function donoDosSaves(local: Armazenamento | null = localDoAparelho()): string | null {
  try {
    const r = identidadeConfigurada();
    if (!r.configurado || !local) return null;
    const chave = chaveDaSessao(r.url);
    const daWeb = chave ? local.getItem(chave) : null;
    if (daWeb) return idDaSessao(daWeb);
    return marcadorDeSessao(local) ? idValido(local.getItem(MARCA_DA_CONTA)) : null;
  } catch {
    return null;
  }
}

/**
 * O armazenamento visto pela conta `dono`. Quem joga o captura UMA vez, no começo: se a conta mudar no
 * meio, a partida em curso continua sendo gravada para quem a começou.
 */
export function armazenamentoDoDono(
  dono: string | null = donoDosSaves(), local: Armazenamento | null = localDoAparelho(),
): Armazenamento | null {
  if (!local || !dono) return local;
  const minha = (k: string) => `${k}:${dono}`;
  return {
    getItem(k) {
      const meu = local.getItem(minha(k));
      if (meu !== null) return meu;
      const semDono = local.getItem(k);
      if (semDono === null) return null;
      // Adoção: primeiro grava com dono, só depois remove o sem dono. Sem espaço, fica como estava.
      try { local.setItem(minha(k), semDono); local.removeItem(k); } catch { /* segue legível */ }
      return semDono;
    },
    setItem(k, v) { local.setItem(minha(k), v); },
    removeItem(k) { local.removeItem(minha(k)); },
  };
}

/** Exclusão da conta: os jogos salvos DELA saem deste aparelho. Os de outras contas ficam. */
export function apagarSavesDaConta(dono: string | null, chaves: readonly string[], local: Armazenamento | null = localDoAparelho()): void {
  if (!dono) return;
  for (const k of chaves) {
    try { local?.removeItem(`${k}:${dono}`); } catch { /* sem armazenamento: nada a apagar */ }
  }
}
