// A RECOMPENSA DE FIM DE PARTIDA/MESA (regra 3, 07/12/2026) — o dado da sequência premium
// (`ui/RecompensaDaPartida.tsx`). Só TRADUZ números já decididos para a tela:
//   • conta: o crédito do LEDGER (`xp_eventos`) + a composição gravada (`xp_composicao_v3`) + o progresso relido;
//   • aparelho: o lançamento do registrador local (`xpLocal.ts`) + a curva.
// Nenhuma fórmula de XP aqui (o motor é `calcularXp`, no servidor ou no registrador local) e nenhum item inventado:
// os itens liberados são só os do catálogo existente, e só para a CONTA — o XP deste aparelho nunca libera item.
import type { Fase, Modalidade, Posicao } from "@king/engine";
import { DESBLOQUEAVEIS, proximoDesbloqueio, type ItemDoCatalogo } from "../auth/cosmeticos.js";
import type { ComposicaoV3 } from "../auth/progresso.js";
import { desbloqueiosDaSubida, resultadoDoCreditoV3, subiuDeNivel, type ResultadoDoXp } from "./celebracaoDoXp.js";
import { xpParaNivel } from "./curvaDeNivel.js";
import type { XpDaPartida } from "./xpDaPartida.js";
import type { LancamentoLocal, ResultadoDoRegistro } from "./xpLocal.js";

/** De onde vem o XP: da CONTA (servidor, ledger) ou só DESTE APARELHO (modalidades individuais). */
export type OrigemDoXp = "conta" | "aparelho";

/** A classificação final: a única parte que existe mesmo quando o XP ainda não foi confirmado. */
export interface ClassificacaoFinal {
  modalidade: Modalidade;
  fase: Fase;
  posicao: Posicao;
  pontos: number | null;
}

export interface ComposicaoDaRecompensa {
  base: number;
  bonusClassificacao: number;
  bonusDesempenho: number;
  bonusFase: number;
  reducaoDiaria: number;
  /** Base + bônus, antes da redução. */
  bruto: number;
  /** O que de fato foi creditado (= `xpGanho`). */
  total: number;
}

export interface RecompensaDaPartida extends ClassificacaoFinal {
  /** Chave estável da celebração (a mesma que impede repetir). */
  chave: string;
  origem: OrigemDoXp;
  composicao: ComposicaoDaRecompensa;
  /** Nível/barra, no formato que a experiência de XP já usa. */
  nivel: ResultadoDoXp;
  /**
   * Evolução no ranking: SÓ com dado real — a posição antes e logo depois DESTE crédito, refeita do ledger pelo banco
   * (`evolucao_do_lancamento`). `antes` nulo = entrou no ranking com ele. Sem dado: `null` e a tela não mostra nada.
   */
  ranking: { periodo: "semanal" | "mensal" | "historico"; antes: number | null; depois: number } | null;
  /** O `id` do crédito no ledger (`xp_eventos`), quando o leitor o trouxe: é com ele que a tela pede a evolução. */
  lancamento?: number;
}

export const NOME_DA_MODALIDADE: Readonly<Record<Modalidade, string>> = {
  tradicional_individual: "Partida individual",
  tradicional_online: "Partida online",
  torneio_individual_16: "Mini-torneio",
  torneio_individual_32: "Copa Completa",
  torneio_online_16: "Torneio online 16",
  torneio_online_32: "Torneio online 32",
};

export const NOME_DA_FASE: Readonly<Record<Fase, string>> = {
  inicial: "Mesas iniciais",
  quartas: "Quartas de final",
  semifinal: "Semifinal",
  final: "Final",
};

/** "Mini-torneio · Semifinal"; partida avulsa não tem fase para mostrar. */
export function rotuloDaDisputa(c: Pick<ClassificacaoFinal, "modalidade" | "fase">): string {
  const avulsa = c.modalidade === "tradicional_individual" || c.modalidade === "tradicional_online";
  return avulsa ? NOME_DA_MODALIDADE[c.modalidade] : `${NOME_DA_MODALIDADE[c.modalidade]} · ${NOME_DA_FASE[c.fase]}`;
}

/** A decomposição que fecha com o ledger: base + bônus − redução = `total` = `xp_delta` creditado. */
const composicaoDe = (c: ComposicaoV3, total: number): ComposicaoDaRecompensa => ({
  base: c.base, bonusClassificacao: c.bonusClassificacao, bonusDesempenho: c.bonusDesempenho, bonusFase: c.bonusFase,
  reducaoDiaria: c.reducaoDiaria, bruto: c.bruto, total,
});

/** A recompensa de um crédito da CONTA (regra 3) já confirmado no ledger. `null` = nada a celebrar com segurança. */
export function recompensaDaConta(
  xp: XpDaPartida | null, referencia: string, ranking: RecompensaDaPartida["ranking"] = null,
): RecompensaDaPartida | null {
  const c = xp?.credito.composicaoV3;
  if (!xp || !c) return null;
  const nivel = resultadoDoCreditoV3(xp, referencia);
  if (!nivel) return null;
  return {
    chave: referencia, origem: "conta", modalidade: c.modalidade, fase: c.fase, posicao: c.posicao, pontos: c.pontos,
    composicao: composicaoDe(c, xp.credito.xpDelta), nivel, ranking,
    ...(xp.credito.lancamento !== undefined ? { lancamento: xp.credito.lancamento } : {}),
  };
}

/** A recompensa de um lançamento do XP LOCAL (só neste aparelho). `null` se nada foi creditado/gravado. */
export function recompensaLocal(reg: ResultadoDoRegistro): RecompensaDaPartida | null {
  if (reg.tipo !== "creditado" && reg.tipo !== "ja-creditado") return null;
  const l: LancamentoLocal | null = reg.lancamento;
  if (!l) return null;
  const { antes, depois } = reg;
  return {
    chave: `aparelho:${l.id}`, origem: "aparelho", modalidade: l.modalidade, fase: l.fase, posicao: l.posicao, pontos: l.pontos,
    composicao: {
      base: l.base, bonusClassificacao: l.bonusClassificacao, bonusDesempenho: l.bonusDesempenho, bonusFase: l.bonusFase,
      reducaoDiaria: 0, bruto: l.total, total: l.total,
    },
    nivel: {
      referencia: `aparelho:${l.id}`, conta: "aparelho", xpGanho: l.total,
      nivelAntes: antes.nivel, nivelDepois: depois.nivel,
      xpNoNivelAntes: antes.nivel === depois.nivel ? antes.xpNoNivel : null,
      xpNoNivel: depois.xpNoNivel, xpDoNivel: depois.xpDoNivel, xpTotal: depois.xpTotal, atribuicao: "partida",
    },
    ranking: null,
  };
}

/** Os itens que a sequência anuncia: SÓ da conta, e só os que a subida realmente liberou (catálogo existente). */
export const itensDaRecompensa = (r: RecompensaDaPartida): ItemDoCatalogo[] =>
  r.origem === "conta" ? desbloqueiosDaSubida(r.nivel) : [];

export const subiuNaRecompensa = (r: RecompensaDaPartida): boolean => subiuDeNivel(r.nivel);

export interface ProximaRecompensa {
  /** `conta`: o próximo item do catálogo; `aparelho`: só o próximo nível local (não há item). */
  item: ItemDoCatalogo | null;
  nivel: number;
  /** XP que ainda falta para chegar lá. */
  faltam: number;
}

/**
 * O progresso até a PRÓXIMA recompensa. Conta: o próximo item do catálogo (nível exigido) e quantos XP faltam até
 * o início desse nível. Aparelho: o próximo nível local. `null` = tudo desbloqueado (conta) ou dado incoerente.
 */
export function proximaRecompensa(r: RecompensaDaPartida): ProximaRecompensa | null {
  const n = r.nivel;
  if (r.origem === "aparelho") return { item: null, nivel: n.nivelDepois + 1, faltam: Math.max(0, n.xpDoNivel - n.xpNoNivel) };
  const item = proximoDesbloqueio(n.nivelDepois);
  if (!item) return null;
  const faltam = xpParaNivel(item.nivel) - n.xpTotal;
  return Number.isFinite(faltam) ? { item, nivel: item.nivel, faltam: Math.max(0, faltam) } : null;
}

/** Soma/diferença com sinal explícito: "+12", "−30" (menos tipográfico), "0". */
export const comSinal = (n: number): string => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : "0");

export const TOTAL_DE_ITENS = DESBLOQUEAVEIS.length;
