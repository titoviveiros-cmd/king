// POLÍTICA DE XP POR MODALIDADE — PROPOSTA, DESLIGADA.
//
// ══ ESTADO ══
// Nada aqui está em uso. Os NÚMEROS são PROVISÓRIOS (`POLITICA_PROVISORIA.aprovada = false`) e só o dono
// do produto os aprova. Enquanto `politicaAtiva()` for falso — o padrão, e o único estado possível
// sem a aprovação gravada no código E a variável de ambiente —, vale o que já vale em produção:
//   • partida online tradicional: regra v2 do BANCO (`king_private.xp_da_regra_v2`), intocada;
//   • torneio online: ZERO XP (KingRoom: `if (this.#torneio) return`);
//   • jogo individual: ZERO XP (roda no aparelho; não há servidor que decida o resultado).
//
// ══ DECISÕES DO DONO (23/11/2026, rodada 2) — valores CANDIDATOS, não ativação ══
//   D1 bases 320/280/250/220/100/50 · fatores 150/130/115/100/80/65/50 % (só os que a modalidade tem).
//   D2 torneio com 1 humano permitido (atrás de `KING_TORNEIO_UM_HUMANO=1`, ver torneio/coordenador.ts).
//   D3 3 ou mais humanos contam como "2 ou mais" (as modalidades `_2h` são "2+").
//   D4 participação: última mesa jogada de verdade (≥ 60% das próprias jogadas, conectado no fim) e
//      ≥ 50% das mesas em que foi escalado. Jogada automática não conta (`jogadasProprias`).
//      (Desde 29/11/2026, "humanos" = humanos EFETIVOS: ver abaixo.)
//   D5 individual: base 50 prevista, mas DESATIVADO (`individualValidado = false`) — o resultado é do
//      cliente. Ligar exige o jogo individual rodar no servidor: pendência registrada, não inventada.
//
// ══ DECISÕES DO DONO (29/11/2026) — abandono e participação humana efetiva ══
//   • HUMANO EFETIVO = conta que jogou de verdade ao menos UMA mesa concluída (`contaEfetiva`). Bot, conta
//     que só entrou e conta cujas mesas foram todas jogadas pelo servidor NÃO contam.
//   • A categoria (1 × 2 ou mais) e o limite diário vêm dos humanos efetivos, calculados pelo BANCO.
//   • Quem abandona definitivamente ENQUANTO DISPUTAVA recebe zero. Sair depois de eliminado não é abandono.
//   • Quem jogou uma mesa de verdade e só depois abandonou recebe zero, mas CONTA para a categoria dos
//     outros. ESTA REGRA AINDA NÃO ESTÁ CONSOLIDADA (docs/xp-proporcional/FRAUDE-E-ABANDONO.md): ela mora
//     só em `contaEfetiva` (TS) e em `king_private.conta_efetiva_v1` (SQL).
//
// ══ A ORDEM OBRIGATÓRIA (do maior para o menor, com o MESMO desempenho) ══
//   1. torneio 32 com 2 humanos   2. torneio 16 com 2 humanos   3. torneio 32 com 1 humano
//   4. torneio 16 com 1 humano    5. partida tradicional com 2 humanos   6. jogo individual
//
// ══ O MODELO: XP = BASE DA MODALIDADE × FATOR DA COLOCAÇÃO ══
// "Mesmo desempenho" = a mesma COLOCAÇÃO: 1º, 2º, 3º, 4º (a final do torneio ou a posição na partida)
// ou, no torneio, a fase em que a pessoa caiu (semifinal, quartas, primeira fase). O fator da colocação
// é o MESMO para todas as modalidades; a base decresce estritamente na ordem obrigatória. Assim a ordem
// vale para toda colocação, inclusive depois do arredondamento e da redução diária (provado em teste).
//
// A partida tradicional tem base 100 e fatores 150/130/115/100: 100 × fator / 100 = o BRUTO DA v2 de
// hoje. Captura do Rei (−60) e a redução da 7ª partida do dia (÷4) continuam só nela — é a v2, intocada.
//
// Por que NÃO somar o XP de cada mesa do torneio: o campeão da Copa (32) joga 4 mesas e o do mini (16)
// joga 3. Somando, o campeão de 32 com 1 humano passaria o de 16 com 2 humanos — a ordem quebraria na
// mesma colocação. Pela colocação final, não quebra.
//
// O banco continua sendo a autoridade do crédito: este módulo é a ESPECIFICAÇÃO executável (e testada)
// que a função SQL proposta repete (supabase/migrations/20261124120000_xp_torneio.sql). Nenhum valor vem do
// cliente: só fatos que o servidor decidiu (posição em cada mesa, participação, fim oficial).

/** As seis modalidades, na ORDEM OBRIGATÓRIA (índice 0 = a que mais rende). */
export const ORDEM_OBRIGATORIA = [
  "torneio32_2h",
  "torneio16_2h",
  "torneio32_1h",
  "torneio16_1h",
  "tradicional_2h",
  "individual",
] as const;
export type Modalidade = (typeof ORDEM_OBRIGATORIA)[number];
export type ModalidadeDeTorneio = Extract<Modalidade, `torneio${string}`>;

export type Colocacao = 1 | 2 | 3 | 4;
/** A colocação final: 1º–4º (final do torneio / posição da partida) ou a fase em que caiu no torneio. */
export type Faixa = Colocacao | "semifinal" | "quartas" | "primeira_fase";
export const FAIXAS: readonly Faixa[] = [1, 2, 3, 4, "semifinal", "quartas", "primeira_fase"];

export interface Politica {
  /**
   * ATIVAÇÃO autorizada pelo dono (chave do CÓDIGO). Os VALORES foram aprovados em 24/11/2026; a ATIVAÇÃO
   * não — é outra autorização. Com `false`, a política não liga, nem com a variável de ambiente.
   */
  readonly aprovada: boolean;
  /** Base de cada modalidade (100 = a partida tradicional de hoje). */
  readonly base: Readonly<Record<Modalidade, number>>;
  /** Fator da colocação, em PORCENTO inteiro, comum a todas as modalidades. */
  readonly fatorPct: Readonly<Record<Faixa, number>>;
  /** Teto por torneio, depois de tudo. */
  readonly tetoPorTorneio: number;
  /** D5: o jogo individual só rende com resultado validado pelo SERVIDOR. Hoje não há: `false`. */
  readonly individualValidado: boolean;
  /** Torneios creditados por conta por dia (Brasília) com XP cheio; dali em diante, ÷ `divisor`. */
  readonly torneiosCheiosPorDia: Readonly<{ doisHumanos: number; umHumano: number }>;
  readonly divisor: number;
}

/**
 * VALORES-BASE APROVADOS PELO DONO em 24/11/2026: 320 / 280 / 250 / 220 / 100 / 50. ATIVAÇÃO: NÃO autorizada
 * (`aprovada: false`). Justificativa (economia atual: vitória tradicional = 150 XP;
 * nível n começa em 25·(n−1)·(n+2) XP, ex.: nível 10 = 2.700):
 *   • tradicional: base 100, fatores 150/130/115/100 — é a v2 exata, ninguém perde nada;
 *   • torneios: 16/1h 220 · 32/1h 250 · 16/2h 280 · 32/2h 320 — o campeão da Copa com 2 humanos leva
 *     480 (= 3,2 vitórias tradicionais) por um evento de 4 mesas: rende MAIS por evento e um pouco
 *     MENOS por minuto que a tradicional, para o torneio não virar a máquina de XP do jogo;
 *   • quem cai na primeira fase (fator 50) ainda leva mais que o 4º de uma tradicional (16/1h: 110 > 100);
 *   • teto 500 por torneio (folga sobre o máximo de 480);
 *   • anti-farm: 1 humano + bots é a modalidade mais repetível → 2 torneios cheios por dia (2 humanos: 3);
 *     dali em diante ÷4 — a mesma redução que a v2 aplica da 7ª partida em diante;
 *   • individual: base 50 (D1), mas `individualValidado = false` (D5) — rende 0 até rodar no servidor.
 */
export const POLITICA_PROVISORIA: Politica = Object.freeze({
  aprovada: false,
  base: Object.freeze({
    torneio32_2h: 320,
    torneio16_2h: 280,
    torneio32_1h: 250,
    torneio16_1h: 220,
    tradicional_2h: 100,
    individual: 50,
  }),
  individualValidado: false,
  fatorPct: Object.freeze({ 1: 150, 2: 130, 3: 115, 4: 100, semifinal: 80, quartas: 65, primeira_fase: 50 }),
  tetoPorTorneio: 500,
  torneiosCheiosPorDia: Object.freeze({ doisHumanos: 3, umHumano: 2 }),
  divisor: 4,
});

/** Liga SÓ com as duas chaves: aprovação no código (dono) e `KING_XP_PROPORCIONAL=1` no ambiente. */
let politicaEmUso: Politica = POLITICA_PROVISORIA;
/** A política que o servidor consulta. Só testes trocam (`configurarPoliticaDeXp`). */
export const politicaDeXpEmUso = (): Politica => politicaEmUso;
/** Só para testes. */
export function configurarPoliticaDeXp(p: Politica): void { politicaEmUso = p; }
export function restaurarPoliticaDeXp(): void { politicaEmUso = POLITICA_PROVISORIA; }

export function politicaAtiva(p: Politica = politicaEmUso, env: Record<string, string | undefined> = process.env): boolean {
  return p.aprovada === true && env.KING_XP_PROPORCIONAL === "1";
}

/** Base × fator, truncado — o núcleo comum às modalidades. */
export const xpDaColocacao = (m: Modalidade, f: Faixa, p: Politica = POLITICA_PROVISORIA): number =>
  Math.trunc((p.base[m] * p.fatorPct[f]) / 100);

// ─────────────────────────────── a partida (tradicional = v2) ───────────────────────────────

export interface FatosDaPartida {
  posicao: Colocacao;
  /** Decidido pelo servidor: conectado no fim e ≥ 60% das próprias jogadas (`progresso/resultado.ts`). */
  participou: boolean;
  sobreposta: boolean;
  /** Lançamentos positivos da conta no mesmo dia (Brasília), antes deste. */
  anterioresNoDia: number;
  capturouRei: boolean;
}

/**
 * O XP de uma partida avulsa. Tradicional = `king_private.xp_da_regra_v2`. Individual: base 50 × fator,
 * ÷4 da 7ª do dia (sem a penalidade do Rei), e SÓ com `individualValidado` — hoje, sempre 0.
 */
export function xpDaPartida(m: "tradicional_2h" | "individual", f: FatosDaPartida, p: Politica = POLITICA_PROVISORIA): number {
  if (!f.participou || f.sobreposta) return 0;
  if (m === "individual") {
    if (!p.individualValidado) return 0;
    return Math.trunc(xpDaColocacao(m, f.posicao, p) / (f.anterioresNoDia >= 6 ? 4 : 1));
  }
  const bruto = xpDaColocacao(m, f.posicao, p);
  const base = bruto - (f.capturouRei && bruto > 0 ? 60 : 0);
  return Math.trunc(base / (f.anterioresNoDia >= 6 ? 4 : 1));
}

// ─────────────────────────────── o torneio ───────────────────────────────

/** A modalidade pelo formato e pelos humanos EFETIVOS (D3: 3 ou mais contam como "2 ou mais"; 0 = nenhuma). */
export function modalidadeDoTorneio(formato: "mini16" | "copa32", humanos: number): ModalidadeDeTorneio | null {
  if (!Number.isInteger(humanos) || humanos < 1) return null;
  if (humanos >= 2) return formato === "copa32" ? "torneio32_2h" : "torneio16_2h";
  return formato === "copa32" ? "torneio32_1h" : "torneio16_1h";
}

export interface FatosDoTorneioParaXp {
  /** Só `encerrado` (campeão oficial) paga. Interrompido, expirado ou em andamento: zero. */
  status: "lobby" | "andamento" | "encerrado" | "interrompido";
  modalidade: ModalidadeDeTorneio | null;
  totalDeFases: number;
  /** Abandonou de vez enquanto ainda disputava? Só `false` explícito libera o XP. */
  abandonou: boolean;
  /** Cada mesa que ESTA conta jogou, em ordem de fase, com os fatos que o servidor decidiu. */
  mesas: { fase: number; posicao: Colocacao; participou: boolean }[];
  /** Torneios já creditados a esta conta hoje (Brasília), antes deste, na mesma faixa de humanos. */
  torneiosNoDia: number;
}

/** A colocação final pela ÚLTIMA mesa jogada: a final dá 1º–4º; antes dela, a fase em que caiu. */
export function faixaFinal(totalDeFases: number, ultima: { fase: number; posicao: Colocacao }): Faixa {
  const restantes = totalDeFases - 1 - ultima.fase;
  if (restantes === 0) return ultima.posicao;
  if (restantes === 1) return "semifinal";
  if (restantes === 2 && totalDeFases === 4) return "quartas";
  return "primeira_fase";
}

/**
 * Participação elegível no torneio: jogou de verdade a ÚLTIMA mesa (onde a colocação se decidiu) e
 * pelo menos metade das mesas. Mesa assistida pelo servidor não conta como jogada.
 */
export function participacaoElegivel(mesas: FatosDoTorneioParaXp["mesas"]): boolean {
  if (mesas.length === 0 || !mesas[mesas.length - 1].participou) return false;
  return mesas.filter((x) => x.participou).length * 2 >= mesas.length;
}

/**
 * FAIL-SAFE: as mesas têm a estrutura REAL de um torneio? (a mesma checagem da função SQL)
 *   • 1 a `totalDeFases` mesas, fases 0, 1, 2… consecutivas (a pessoa joga toda fase até cair);
 *   • posição inteira 1–4 e participação booleana em todas;
 *   • antes da última, posição 1 ou 2 (só os dois primeiros avançam);
 *   • a última, se não for a final, com posição 3 ou 4 (1º/2º teria avançado).
 * Qualquer coisa fora disso — dado ausente, nulo, mal tipado ou incoerente — rende ZERO.
 */
export function mesasCoerentes(totalDeFases: number, mesas: FatosDoTorneioParaXp["mesas"]): boolean {
  if (!Number.isInteger(totalDeFases) || totalDeFases < 1 || !Array.isArray(mesas)) return false;
  if (mesas.length < 1 || mesas.length > totalDeFases) return false;
  for (let i = 0; i < mesas.length; i++) {
    const m = mesas[i] as { fase?: unknown; posicao?: unknown; participou?: unknown } | null;
    if (!m || m.fase !== i || ![1, 2, 3, 4].includes(m.posicao as number) || typeof m.participou !== "boolean") return false;
    if (i < mesas.length - 1 && (m.posicao as number) > 2) return false;
  }
  const ultima = mesas[mesas.length - 1];
  return !(mesas.length < totalDeFases && ultima.posicao <= 2);
}

/**
 * HUMANO EFETIVO: mesas coerentes e participação real (a regra da sala) em ao menos UMA mesa concluída.
 * Não depende de a conta receber XP. Dado ausente, mal tipado ou incoerente = não conta.
 */
export function contaEfetiva(totalDeFases: number, mesas: FatosDoTorneioParaXp["mesas"]): boolean {
  return mesasCoerentes(totalDeFases, mesas) && mesas.some((m) => m.participou === true);
}

export interface XpDoTorneio {
  faixa: Faixa | null;
  bruto: number;
  liquido: number;
  motivoZero: null | "nao_encerrado" | "sem_modalidade" | "incoerente" | "abandonou" | "sem_participacao";
}

export function xpDoTorneio(f: FatosDoTorneioParaXp, p: Politica = POLITICA_PROVISORIA): XpDoTorneio {
  const zero = (motivoZero: XpDoTorneio["motivoZero"]): XpDoTorneio => ({ faixa: null, bruto: 0, liquido: 0, motivoZero });
  if (f.status !== "encerrado") return zero("nao_encerrado");
  if (f.modalidade === null) return zero("sem_modalidade");
  if (!mesasCoerentes(f.totalDeFases, f.mesas)) return zero("incoerente");
  if (!Number.isInteger(f.torneiosNoDia) || f.torneiosNoDia < 0) return zero("incoerente");
  if (f.abandonou !== false) return zero("abandonou");
  if (!participacaoElegivel(f.mesas)) return zero("sem_participacao");
  const faixa = faixaFinal(f.totalDeFases, f.mesas[f.mesas.length - 1]);
  const bruto = xpDaColocacao(f.modalidade, faixa, p);
  const limite = f.modalidade.endsWith("_1h") ? p.torneiosCheiosPorDia.umHumano : p.torneiosCheiosPorDia.doisHumanos;
  const reduzido = f.torneiosNoDia >= limite ? Math.trunc(bruto / p.divisor) : bruto;
  return { faixa, bruto, liquido: Math.min(reduzido, p.tetoPorTorneio), motivoZero: null };
}

/**
 * A ORDEM OBRIGATÓRIA vale para esta política? Para cada colocação, cheia e reduzida (÷divisor), cada
 * modalidade rende ESTRITAMENTE mais que a seguinte. Faixas que só existem no torneio (semifinal,
 * quartas, primeira fase) são comparadas com o 4º da partida tradicional — a pior colocação dela.
 * Devolve as violações (vazio = ok).
 */
export function violacoesDaOrdem(p: Politica = POLITICA_PROVISORIA): string[] {
  const erros: string[] = [];
  // O individual entra COMO SE estivesse validado: a ordem tem de valer também no dia em que ligar.
  const comIndividual: Politica = { ...p, individualValidado: true };
  const individual = (faixa: Faixa, reduzido: boolean) => {
    const pos: Colocacao = typeof faixa === "number" ? faixa : 4;
    return xpDaPartida("individual", { posicao: pos, participou: true, sobreposta: false, anterioresNoDia: reduzido ? 6 : 0, capturouRei: false }, comIndividual);
  };
  const tradicional = (faixa: Faixa, reduzido: boolean) => {
    const pos: Colocacao = typeof faixa === "number" ? faixa : 4;
    return xpDaPartida("tradicional_2h", { posicao: pos, participou: true, sobreposta: false, anterioresNoDia: reduzido ? 6 : 0, capturouRei: false }, p);
  };
  const torneio = (m: ModalidadeDeTorneio, faixa: Faixa, reduzido: boolean) => {
    const x = xpDaColocacao(m, faixa, p);
    return Math.min(reduzido ? Math.trunc(x / p.divisor) : x, p.tetoPorTorneio);
  };
  for (const faixa of FAIXAS) {
    for (const reduzido of [false, true]) {
      const valores = ORDEM_OBRIGATORIA.map((m) =>
        m === "tradicional_2h" ? tradicional(faixa, reduzido) : m === "individual" ? individual(faixa, reduzido) : torneio(m, faixa, reduzido));
      for (let i = 0; i + 1 < valores.length; i++) {
        if (!(valores[i] > valores[i + 1])) {
          erros.push(`${String(faixa)}${reduzido ? " (reduzido)" : ""}: ${ORDEM_OBRIGATORIA[i]}=${valores[i]} não é > ${ORDEM_OBRIGATORIA[i + 1]}=${valores[i + 1]}`);
        }
      }
    }
  }
  return erros;
}
