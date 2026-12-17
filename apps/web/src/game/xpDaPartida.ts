// O XP DE UMA PARTIDA ONLINE, NO FIM DELA — só leitura, e só o que o banco confirmou.
//
// O crédito é gravado pelo SERVIDOR depois que a partida termina, de forma assíncrona (outbox →
// banco). Quando o Placar Final abre, ele pode ainda não estar lá. Por isso a busca tenta algumas
// vezes, em intervalos curtos e LIMITADOS, e desiste em silêncio.
//
// O QUE ELA NUNCA FAZ:
//   - inventar zero: `null` quer dizer "ainda não sei" (crédito atrasado, sessão vencida, banco
//     fora) — e não "você não ganhou XP". Sem crédito real, a tela simplesmente não mostra o bloco;
//     o progresso certo aparece na próxima visita à Home;
//   - calcular XP ou nível: os números são os do banco (`meu_progresso`), relidos depois do crédito;
//   - escrever: o leitor não tem caminho de escrita, e o banco recusaria se tivesse;
//   - continuar depois de desmontar: o `cancelado` é conferido antes e depois de cada espera.
import { useEffect, useState } from "react";
import { matchIdValido, type CreditoDaPartida, type LeitorDeProgresso, type ProgressoDoJogador } from "../auth/progresso.js";

export interface XpDaPartida {
  credito: CreditoDaPartida;
  /** O progresso RELIDO depois do crédito. `null` se essa segunda leitura falhar. */
  progresso: ProgressoDoJogador | null;
  /**
   * O progresso relido termina NESTE lançamento? (28/11/2026) `true` só quando, DEPOIS de reler o
   * progresso, o banco confirmou que não há lançamento posterior desta conta. `false` = houve outro
   * crédito depois; `null`/ausente = não se sabe. Só com `true` a subida de nível é atribuída a ESTA partida.
   */
  ultimoLancamento?: boolean | null;
}

/** Espera ANTES de cada tentativa: 5 tentativas em ~15 s. O crédito costuma chegar em segundos. */
export const ESPERAS_DO_CREDITO_MS: readonly number[] = [0, 1_000, 2_000, 4_000, 8_000];

const dormir = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));

export async function buscarXpDaPartida(
  leitor: Pick<LeitorDeProgresso, "creditoDaPartida" | "meuProgresso"> & Partial<Pick<LeitorDeProgresso, "houveLancamentoDepois">>,
  matchId: string,
  opcoes: { cancelado: () => boolean; esperas?: readonly number[]; esperar?: (ms: number) => Promise<void> },
): Promise<XpDaPartida | null> {
  if (!matchIdValido(matchId)) return null; // id estranho não merece nem a primeira tentativa
  const esperar = opcoes.esperar ?? dormir;
  for (const ms of opcoes.esperas ?? ESPERAS_DO_CREDITO_MS) {
    if (opcoes.cancelado()) return null;
    if (ms > 0) await esperar(ms);
    if (opcoes.cancelado()) return null;
    const credito = await leitor.creditoDaPartida(matchId).catch(() => null);
    if (opcoes.cancelado()) return null;
    if (credito) {
      const progresso = await leitor.meuProgresso().catch(() => null);
      if (opcoes.cancelado()) return null;
      // A ORDEM IMPORTA: a conferência vem DEPOIS da releitura do progresso. Se um crédito posterior
      // estiver somado no progresso lido, a linha dele já existe — e a conferência a enxerga.
      let ultimoLancamento: boolean | null = null;
      if (progresso && credito.lancamento !== undefined && leitor.houveLancamentoDepois) {
        const depois = await leitor.houveLancamentoDepois(credito.lancamento).catch(() => null);
        ultimoLancamento = depois === null ? null : !depois;
      }
      // Sem conferência (porta antiga, falha), o campo fica AUSENTE: "não se sabe" — e nada é atribuído.
      return opcoes.cancelado() ? null : { credito, progresso, ...(ultimoLancamento !== null ? { ultimoLancamento } : {}) };
    }
  }
  return null;
}

/**
 * Dá para ENCERRAR a espera por este crédito? Só se ele veio com o progresso relido (há o que mostrar) ou se
 * ele é zero (não há o que mostrar). Crédito lido com a segunda leitura falhando continua pendente.
 */
export const creditoResolvido = (xp: XpDaPartida | null): boolean =>
  xp !== null && (xp.progresso !== null || xp.credito.xpDelta === 0);

/**
 * O MESMO leitor, com o crédito vindo do TORNEIO: a busca, as tentativas e a conferência da ordem dos
 * lançamentos são as da partida; só muda de onde sai o crédito (`xp_eventos.torneio_id`).
 */
export function leitorComoDePartida(
  leitor: Pick<LeitorDeProgresso, "creditoDoTorneio" | "meuProgresso"> & Partial<Pick<LeitorDeProgresso, "houveLancamentoDepois" | "temSessao">>,
) {
  return {
    creditoDaPartida: (torneioId: string) => leitor.creditoDoTorneio(torneioId),
    meuProgresso: () => leitor.meuProgresso(),
    ...(leitor.houveLancamentoDepois ? { houveLancamentoDepois: leitor.houveLancamentoDepois } : {}),
    ...(leitor.temSessao ? { temSessao: leitor.temSessao } : {}),
  };
}

/**
 * ONDE ESTÁ A CONFIRMAÇÃO do XP desta partida (Entrega C) — para a tela nunca inventar número:
 *   - `fora`           sem busca: modo local/solo/mini-torneio, publicação sem identidade, sem sessão
 *                      neste aparelho (sem sessão não há de quem ler XP), `matchId` estranho;
 *   - `buscando`       a busca está em curso: o crédito ainda não chegou ao banco;
 *   - `confirmado`     o banco confirmou o crédito (`xp`), e só ele traz números;
 *   - `nao-confirmado` as tentativas acabaram sem crédito — continua pendente, e a Home mostra depois.
 */
export type FaseDoXp = "fora" | "buscando" | "confirmado" | "nao-confirmado";
export interface BuscaDoXp { fase: FaseDoXp; xp: XpDaPartida | null }

/** O que o hook precisa do leitor. `temSessao` ausente (porta antiga, teste) = "pode haver sessão". */
type LeitorDoFim = Pick<LeitorDeProgresso, "creditoDaPartida" | "meuProgresso"> & Partial<Pick<LeitorDeProgresso, "houveLancamentoDepois">> & { temSessao?: () => boolean };

/** Há o que buscar? Pura: decide a fase ANTES da primeira resposta. */
export function haBuscaDoXp(matchId: string | undefined, leitor: LeitorDoFim | null | undefined): boolean {
  if (!matchIdValido(matchId) || !leitor) return false;
  try { return leitor.temSessao ? leitor.temSessao() : true; } catch { return false; }
}

/** A fase, pela busca e pelo que ela devolveu (`undefined` = ainda não devolveu). */
export function faseDoXp(haBusca: boolean, resolvido: XpDaPartida | null | undefined): BuscaDoXp {
  if (!haBusca) return { fase: "fora", xp: null };
  if (resolvido === undefined) return { fase: "buscando", xp: null };
  return resolvido ? { fase: "confirmado", xp: resolvido } : { fase: "nao-confirmado", xp: null };
}

/**
 * O XP desta partida, para o Placar Final do MULTIPLAYER. Sem `matchId` ou sem leitor (modo local,
 * publicação sem identidade) não há busca nenhuma. A busca começa quando a tela monta — o crédito
 * tem até a encenação terminar para chegar — e morre com ela.
 */
export function useXpDaPartida(matchId: string | undefined, leitor: LeitorDoFim | null | undefined): BuscaDoXp {
  const [resposta, setResposta] = useState<{ matchId: string; xp: XpDaPartida | null } | null>(null);
  const haBusca = haBuscaDoXp(matchId, leitor);
  useEffect(() => {
    if (!haBusca || !matchId || !leitor) return;
    let cancelado = false;
    void buscarXpDaPartida(leitor, matchId, { cancelado: () => cancelado }).then((r) => {
      if (!cancelado) setResposta({ matchId, xp: r });
    });
    return () => { cancelado = true; };
  }, [matchId, leitor, haBusca]);
  // uma resposta de OUTRA partida (a tela trocou de matchId) não vale para esta
  return faseDoXp(haBusca, resposta && resposta.matchId === matchId ? resposta.xp : undefined);
}

/**
 * O que o fim de partida MOSTRA. Crédito real e positivo: "+N XP". Crédito real de ZERO (abandono,
 * partida sobreposta) também é verdade, mas "+0 XP" sem o porquê só confunde — o bloco não aparece,
 * e a Home mostra o progresso de sempre.
 */
export function xpParaExibir(xp: XpDaPartida | null): XpDaPartida | null {
  return xp && xp.credito.xpDelta > 0 ? xp : null;
}

/**
 * "🔥 Sequência: N dias" no fim da partida — SÓ se foi ESTA partida que qualificou o dia. Quem
 * decide é o banco (`sequencia_partida`, gravado na mesma transação do XP); aqui só se compara o
 * id. Por isso a 2ª partida do dia não finge um avanço, o reload do Placar mostra o mesmo, e o
 * relógio do aparelho não entra na conta.
 */
export function sequenciaDaPartida(xp: XpDaPartida | null, matchId: string | undefined): number | null {
  const s = xp?.progresso?.sequencia;
  if (!s || !s.partida || !matchId || s.partida !== matchId.toLowerCase() || s.atual < 1) return null;
  return s.atual;
}
