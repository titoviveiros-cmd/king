// MOTOR DE XP — REGRA 3 (docs/xp-definitivo/CONTRATO.md, §2). Puro, determinístico e versionado.
//
// O motor só faz a CONTA. Não decide participação humana, abandono, ausência, sobreposição nem
// antifarming (a redução ÷4 da 7ª partida do dia, por exemplo): isso é do servidor (online) ou do
// registrador local (individual). Quem chama entrega fatos já decididos; o motor devolve o XP e a
// decomposição que fica gravada junto com o lançamento.
//
// ══ A FÓRMULA ══
//   total = arred(base × fClass × fDes × fFase), em DECOMPOSIÇÃO SEQUENCIAL com soma exata:
//     c1 = arred(base × fClass)      → bônus de classificação = c1 − base
//     c2 = arred(c1 × fDes)          → bônus de desempenho    = c2 − c1   (pode ser negativo)
//     total = arred(c2 × fFase)      → bônus de fase          = total − c2
//   Arredondamento meio para cima, inteiro. O total nunca fica abaixo de 0 nem vira NaN/Infinity.
//
//   fClass (posição oficial; empate = mesma posição): 1º 1,50 · 2º 1,30 · 3º 1,15 · 4º 1,00.
//   fDes = 1 + 0,20 × clamp(pontos / 650, −1, 1) ∈ [0,80; 1,20]. 650 é metade do total positivo da
//     partida (1.300). Pontos não finitos contam como 0 (XP neutro).
//   fFase: inicial 1,00 · quartas 1,15 · semifinal 1,30 · final 1,50. Partida avulsa = "inicial";
//     o torneio de 16 não tem quartas.
//   Menos de 10 mãos concluídas: inelegível, total 0.

/** Versão da regra de XP que este módulo implementa. Fica gravada em cada composição. */
export const REGRA_XP = 3;

export type Modalidade =
  | "torneio_online_32"
  | "torneio_online_16"
  | "tradicional_online"
  | "torneio_individual_32"
  | "torneio_individual_16"
  | "tradicional_individual";

/** Fase da mesa. Partida avulsa (tradicional) é sempre "inicial". */
export type Fase = "inicial" | "quartas" | "semifinal" | "final";

export type Posicao = 1 | 2 | 3 | 4;

export interface EntradaXp {
  modalidade: Modalidade;
  /** Mãos concluídas da partida/mesa. Menos de 10 → 0 XP. */
  maosConcluidas: number;
  /** Posição oficial; empate = mesma posição (regra do motor da partida, `rankFrom`). */
  posicao: Posicao;
  /** Pontuação final do jogador na partida/mesa (a soma da mesa é 0). */
  pontos: number;
  fase: Fase;
}

export interface ComposicaoXp {
  regra: 3;
  elegivel: boolean;
  base: number;
  bonusClassificacao: number;
  /** Negativo quando o desempenho foi abaixo de zero ponto (fDes < 1). */
  bonusDesempenho: number;
  bonusFase: number;
  /** = base + bônus. Inteiro ≥ 0, nunca NaN/Infinity. */
  total: number;
  fatores: { classificacao: number; desempenho: number; fase: number };
}

export interface ConfigXp {
  /** Base de cada modalidade. */
  bases: Readonly<Record<Modalidade, number>>;
  /** Fator pela posição oficial. */
  fatorClassificacao: Readonly<Record<Posicao, number>>;
  /** fDes = 1 + amplitude × clamp(pontos / escala, −1, 1). */
  desempenho: Readonly<{ escala: number; amplitude: number }>;
  /** Fator pela fase da mesa. */
  fatorFase: Readonly<Record<Fase, number>>;
  /** Mínimo de mãos concluídas para render XP. */
  maosMinimas: number;
}

export const MODALIDADES: readonly Modalidade[] = Object.freeze([
  "torneio_online_32",
  "torneio_online_16",
  "tradicional_online",
  "torneio_individual_32",
  "torneio_individual_16",
  "tradicional_individual",
]);

export const POSICOES: readonly Posicao[] = Object.freeze([1, 2, 3, 4] as Posicao[]);

const FASES_DO_32: readonly Fase[] = Object.freeze(["inicial", "quartas", "semifinal", "final"] as Fase[]);
const FASES_DO_16: readonly Fase[] = Object.freeze(["inicial", "semifinal", "final"] as Fase[]);
const FASES_AVULSA: readonly Fase[] = Object.freeze(["inicial"] as Fase[]);

/** Valores do contrato (bases da proposta de trabalho). Centralizados e ajustáveis. */
export const CONFIG_XP_V3: ConfigXp = Object.freeze({
  bases: Object.freeze({
    torneio_online_32: 320,
    torneio_online_16: 280,
    tradicional_online: 100,
    torneio_individual_32: 80,
    torneio_individual_16: 70,
    tradicional_individual: 50,
  }),
  fatorClassificacao: Object.freeze({ 1: 1.5, 2: 1.3, 3: 1.15, 4: 1.0 }),
  desempenho: Object.freeze({ escala: 650, amplitude: 0.2 }),
  fatorFase: Object.freeze({ inicial: 1.0, quartas: 1.15, semifinal: 1.3, final: 1.5 }),
  maosMinimas: 10,
});

/**
 * ALTERNATIVA RECOMENDADA PELA SIMULAÇÃO (docs/xp-definitivo/SIMULACAO.md). NÃO está em uso: a escolha é do
 * titular. Só as BASES mudam (fatores, fases, 10 mãos e curva iguais ao contrato).
 *
 * Motivo medido: o contrato credita POR MESA, e as bases 320/280 vieram da política de 24/11, que pagava
 * UMA vez por torneio. Aplicadas a cada mesa, o torneio online rende ≈3,5× o XP por hora da tradicional
 * online e leva ao nível 26 em ≈17 h (contra ≈59 h na tradicional). Com 110/105 o torneio continua acima
 * da tradicional em cada mesa (hierarquia do contrato preservada) e por evento, mas fica ≈1,2× por hora.
 */
export const CONFIG_XP_V3_RECOMENDADA: ConfigXp = Object.freeze({
  ...CONFIG_XP_V3,
  bases: Object.freeze({
    torneio_online_32: 110,
    torneio_online_16: 105,
    tradicional_online: 100,
    torneio_individual_32: 60,
    torneio_individual_16: 55,
    tradicional_individual: 50,
  }),
});

/**
 * A configuração EM USO por servidor e aparelho. Ponto único de troca.
 * Hoje = a recomendada pela simulação (docs/xp-definitivo/SIMULACAO.md); a escolha final é do titular
 * (contrato 320/280/100/80/70/50 × recomendada 110/105/100/60/55/50).
 */
export const CONFIG_XP_ATIVA: ConfigXp = CONFIG_XP_V3_RECOMENDADA;

export const ehModalidade =(v: unknown): v is Modalidade =>
  typeof v === "string" && (MODALIDADES as readonly string[]).includes(v);

/** As fases que existem na modalidade, em ordem. Partida avulsa só tem "inicial"; o 16 não tem quartas. */
export function fasesDaModalidade(m: Modalidade): readonly Fase[] {
  switch (m) {
    case "torneio_online_32":
    case "torneio_individual_32":
      return FASES_DO_32;
    case "torneio_online_16":
    case "torneio_individual_16":
      return FASES_DO_16;
    case "tradicional_online":
    case "tradicional_individual":
      return FASES_AVULSA;
    default:
      throw new Error(`XP: modalidade desconhecida (${String(m)})`);
  }
}

/**
 * Arredondamento meio para cima, inteiro. Antes, apara o ruído binário: 1,15 não é exato em ponto
 * flutuante e 50 × 1,15 dá 57,4999…, que sem a aparada viraria 57 em vez de 58.
 */
function arred(x: number): number {
  const limpo = Math.round(x * 1e6) / 1e6;
  return Math.floor(limpo + 0.5);
}

const clamp = (x: number, min: number, max: number): number => Math.min(max, Math.max(min, x));

function exigirFinito(v: number, nome: string): void {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0) {
    throw new Error(`XP: configuração inválida em ${nome} (${String(v)})`);
  }
}

/** Uma configuração com NaN, Infinity ou valor negativo é defeito de quem a montou: recusa na hora. */
function validarConfig(cfg: ConfigXp): void {
  for (const m of MODALIDADES) exigirFinito(cfg.bases[m], `bases.${m}`);
  for (const p of POSICOES) exigirFinito(cfg.fatorClassificacao[p], `fatorClassificacao.${p}`);
  for (const f of FASES_DO_32) exigirFinito(cfg.fatorFase[f], `fatorFase.${f}`);
  exigirFinito(cfg.desempenho.amplitude, "desempenho.amplitude");
  exigirFinito(cfg.desempenho.escala, "desempenho.escala");
  if (cfg.desempenho.escala === 0) throw new Error("XP: configuração inválida em desempenho.escala (0)");
  exigirFinito(cfg.maosMinimas, "maosMinimas");
}

/** fDes pela pontuação. Pontos não finitos contam como 0. */
export function fatorDeDesempenho(pontos: number, cfg: ConfigXp = CONFIG_XP_V3): number {
  const p = typeof pontos === "number" && Number.isFinite(pontos) ? pontos : 0;
  return 1 + cfg.desempenho.amplitude * clamp(p / cfg.desempenho.escala, -1, 1);
}

/**
 * O XP de UMA partida (ou de uma mesa de torneio), com a decomposição sequencial do contrato.
 *
 * Lança erro claro para entrada que não pode existir (modalidade desconhecida, posição fora de 1..4,
 * fase que a modalidade não tem). Pontos não finitos são tratados como 0. Mãos abaixo do mínimo
 * (ou não finitas) tornam a entrada inelegível, com total 0.
 */
export function calcularXp(e: EntradaXp, cfg: ConfigXp = CONFIG_XP_V3): ComposicaoXp {
  if (!e || typeof e !== "object") throw new Error("XP: entrada ausente");
  if (!ehModalidade(e.modalidade)) throw new Error(`XP: modalidade desconhecida (${String(e.modalidade)})`);
  if (!(POSICOES as readonly unknown[]).includes(e.posicao)) {
    throw new Error(`XP: posição inválida (${String(e.posicao)}); esperado 1, 2, 3 ou 4`);
  }
  const fases = fasesDaModalidade(e.modalidade);
  if (!fases.includes(e.fase)) {
    throw new Error(`XP: a fase "${String(e.fase)}" não existe em ${e.modalidade} (fases: ${fases.join(", ")})`);
  }
  validarConfig(cfg);

  const fatores = {
    classificacao: cfg.fatorClassificacao[e.posicao],
    desempenho: fatorDeDesempenho(e.pontos, cfg),
    fase: cfg.fatorFase[e.fase],
  };

  const maos = e.maosConcluidas;
  if (typeof maos !== "number" || !Number.isFinite(maos) || maos < cfg.maosMinimas) {
    return { regra: 3, elegivel: false, base: 0, bonusClassificacao: 0, bonusDesempenho: 0, bonusFase: 0, total: 0, fatores };
  }

  const base = cfg.bases[e.modalidade];
  const c1 = arred(base * fatores.classificacao);
  const c2 = arred(c1 * fatores.desempenho);
  // Com a configuração validada (tudo ≥ 0) o total já é ≥ 0; o piso fica como trava de segurança.
  const total = Math.max(0, arred(c2 * fatores.fase));
  return {
    regra: 3,
    elegivel: true,
    base,
    bonusClassificacao: c1 - base,
    bonusDesempenho: c2 - c1,
    bonusFase: total - c2,
    total,
    fatores,
  };
}

/**
 * Mínimo e máximo teóricos de UMA partida/mesa elegível da modalidade (10 mãos ou mais).
 * Mínimo: 4º lugar, desempenho no piso, fase mais baixa. Máximo: 1º, desempenho no teto, fase mais alta.
 * A partida inelegível rende 0 e fica fora da faixa.
 */
export function faixaDeXp(m: Modalidade, cfg: ConfigXp = CONFIG_XP_V3): { min: number; max: number } {
  const fases = fasesDaModalidade(m);
  const escala = cfg.desempenho.escala;
  const maos = cfg.maosMinimas;
  const min = calcularXp({ modalidade: m, maosConcluidas: maos, posicao: 4, pontos: -escala, fase: fases[0] }, cfg).total;
  const max = calcularXp({ modalidade: m, maosConcluidas: maos, posicao: 1, pontos: escala, fase: fases[fases.length - 1] }, cfg).total;
  return { min, max };
}
