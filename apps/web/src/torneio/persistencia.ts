// PERSISTÊNCIA DO TORNEIO — guarda o mínimo e REFAZ o resto para conferir.
//
// O que vai para o `localStorage` (esquema versionado, poucas centenas de bytes):
//   formato, semente, avatar do humano, flag de QA, mão inicial de QA,
//   os FATOS de cada mesa já confirmada (pontos, negativas, ilesas — por assento)
//   e qual mesa do humano estava em andamento, se alguma.
//
// O que NÃO vai: participantes, chave, sementes das mesas, classificações. Tudo isso é derivado
// da semente e dos fatos — e por isso a leitura não CONFIA no que leu: ela recria o torneio do
// zero e reaplica os resultados um a um, fase por fase, pelas mesmas funções que o jogo usa. Um
// resultado que não fecha com as regras, uma mesa que não existe na chave refeita, um formato
// desconhecido ou um JSON quebrado tornam o save INTEIRO inválido — e ele é descartado com aviso,
// nunca "consertado" pela metade. Meio torneio adivinhado é pior que nenhum.
//
// Nada sensível: nenhum apelido digitado, nenhum id de conta. O avatar é uma das oito etiquetas
// públicas. A ÚNICA data é `ativoEm` (esquema 2): o último instante em que o torneio esteve na tela.
//
// O PRAZO DE AUSÊNCIA (decisão do dono, 26/11/2026). Um torneio que ficou mais de 3 minutos sem ninguém
// olhando — app fechado, celular bloqueado, outra tela — NÃO volta: ele é descartado e a Home mostra um
// aviso discreto. Antes disto o save não tinha data e o "Continuar mini-torneio" aparecia DIAS depois.
// Um save do esquema 1 (versão 0.1.1 e anteriores) não tem como provar quando foi visto: conta como
// expirado. O relógio é o do aparelho (este modo é local, sem servidor): voltar a hora para trás além
// da tolerância também expira — na dúvida, nunca reabre.
//
// Toda leitura e escrita está em try/catch: aba anônima, cota cheia e armazenamento ausente são
// reais, e nenhuma delas pode impedir alguém de jogar. Sem armazenamento, perde-se só a retomada.
import { AVATARES, type Avatar } from "../ui/avatares.js";
import { ehFormato, type FormatoId } from "./formatos.js";
import type { FatosDaMesa } from "./desempate.js";
import {
  criarTorneio, avancarFase, campeao, registrarResultado, mesaPorId, mesasDaFase, faseAtual, temHumano,
  type Torneio,
} from "./orquestrador.js";

export const CHAVE_DO_TORNEIO = "king:torneio";
export const VERSAO_DO_ESQUEMA = 2;
/** Ausência contínua máxima: passado isto, o torneio salvo não é mais oferecido nem retomado. */
export const PRAZO_DE_AUSENCIA_MS = 3 * 60_000;
/** O relógio voltou para trás mais do que isto desde a última gravação: o save não é confiável. */
export const TOLERANCIA_DO_RELOGIO_MS = 60_000;
export const AVISO_DE_TORNEIO_EXPIRADO =
  "O mini-torneio anterior expirou: ele ficou mais de 3 minutos sem ninguém jogando. Comece um novo quando quiser.";

/** O formato gravado. Mudou a forma? Sobe a versão — um save antigo nunca é lido como novo. */
export interface TorneioSalvo {
  v: typeof VERSAO_DO_ESQUEMA;
  formato: FormatoId;
  semente: number;
  avatar: Avatar;
  qa: boolean;
  maoInicial: number;
  resultados: Record<string, FatosDaMesa>;
  /** A mesa do humano que estava em andamento quando o save foi feito. Nunca um resultado. */
  emPartida: string | null;
  /** Último instante (ms, relógio do aparelho) em que o torneio esteve VISÍVEL na tela. */
  ativoEm: number;
}

export interface Restaurado {
  torneio: Torneio;
  /** Havia uma partida do humano em andamento: ela recomeça do início, com a semente original. */
  partidaReiniciada: string | null;
}

export type Leitura =
  | { tipo: "vazio" }
  | { tipo: "ok"; restaurado: Restaurado }
  | { tipo: "corrompido" }
  /** Ficou mais de 3 min sem ninguém (ou é de uma versão sem data): não volta. */
  | { tipo: "expirado" };

/** O torneio com `ativoEm` = agora está dentro do prazo? (Também falso com relógio voltando para trás.) */
export function dentroDoPrazo(ativoEm: number, agora: number): boolean {
  const passou = agora - ativoEm;
  return passou < PRAZO_DE_AUSENCIA_MS && passou > -TOLERANCIA_DO_RELOGIO_MS;
}

export function paraSalvar(t: Torneio, emPartida: string | null, ativoEm: number = Date.now()): TorneioSalvo {
  const resultados: Record<string, FatosDaMesa> = {};
  for (const m of t.mesas) if (m.resultado) resultados[m.id] = m.resultado.fatos;
  const mesa = emPartida ? mesaPorId(t, emPartida) : undefined;
  return {
    v: VERSAO_DO_ESQUEMA,
    formato: t.formato,
    semente: t.semente,
    avatar: t.avatar,
    qa: t.qa,
    maoInicial: t.maoInicial,
    resultados,
    emPartida: mesa && temHumano(mesa) && !mesa.resultado ? mesa.id : null,
    ativoEm,
  };
}

/**
 * Recria o torneio a partir do que foi salvo. `null` = o save não é íntegro.
 *
 * O laço reaplica os resultados FASE POR FASE: registra os da fase atual que estão no save,
 * monta a próxima, e repete. Se sobrar resultado que não coube em mesa nenhuma, o save mentia
 * sobre a chave — inválido.
 */
export function restaurar(bruto: unknown): Restaurado | null {
  if (!bruto || typeof bruto !== "object") return null;
  const o = bruto as Record<string, unknown>;
  if (o.v !== VERSAO_DO_ESQUEMA || !ehFormato(o.formato)) return null;
  if (typeof o.semente !== "number" || !Number.isInteger(o.semente) || o.semente < 0 || o.semente > 0xffffffff) return null;
  if (typeof o.avatar !== "string" || !(AVATARES as readonly string[]).includes(o.avatar)) return null;
  if (typeof o.qa !== "boolean" || typeof o.maoInicial !== "number") return null;
  if (!o.resultados || typeof o.resultados !== "object" || Array.isArray(o.resultados)) return null;
  if (o.emPartida !== null && typeof o.emPartida !== "string") return null;
  if (!Number.isSafeInteger(o.ativoEm)) return null;

  try {
    let t = criarTorneio(o.formato, o.semente, o.avatar as Avatar, { qa: o.qa, maoInicial: o.maoInicial });
    if (t.maoInicial !== o.maoInicial || t.qa !== o.qa) return null;
    const resultados = o.resultados as Record<string, unknown>;
    const pendentes = new Set(Object.keys(resultados));
    for (;;) {
      const f = faseAtual(t);
      for (const m of mesasDaFase(t, f)) {
        if (!pendentes.has(m.id)) continue;
        // `registrarResultado` lança para fatos que não fecham com as regras: o catch abaixo
        // transforma isso em save inválido.
        t = registrarResultado(t, m.id, resultados[m.id] as FatosDaMesa);
        pendentes.delete(m.id);
      }
      const seguinte = avancarFase(t);
      if (seguinte === t) break;
      t = seguinte;
    }
    if (pendentes.size > 0) return null;
    const emPartida = typeof o.emPartida === "string" ? mesaPorId(t, o.emPartida) : undefined;
    if (o.emPartida !== null && (!emPartida || !temHumano(emPartida) || emPartida.resultado)) return null;
    return { torneio: t, partidaReiniciada: emPartida ? emPartida.id : null };
  } catch {
    return null;
  }
}

/** Onde o torneio é lido e gravado. Interface estreita: os testes passam um armazenamento falso. */
export interface Armazenamento {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

function armazenamentoPadrao(): Armazenamento | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null; // acessar o `localStorage` pode LANÇAR (Safari com cookies bloqueados)
  }
}

/**
 * Lê o torneio salvo. A ORDEM importa: primeiro o PRAZO (um save velho não é nem reconstruído), depois
 * a integridade. Esquema 1 (sem data) = expirado; esquema desconhecido = corrompido.
 */
export function lerTorneio(arm: Armazenamento | null = armazenamentoPadrao(), agora: number = Date.now()): Leitura {
  try {
    const bruto = arm?.getItem(CHAVE_DO_TORNEIO);
    if (!bruto) return { tipo: "vazio" };
    const o = JSON.parse(bruto) as { v?: unknown; ativoEm?: unknown } | null;
    if (o?.v === 1) return { tipo: "expirado" };
    if (o?.v === VERSAO_DO_ESQUEMA && Number.isSafeInteger(o.ativoEm) && !dentroDoPrazo(o.ativoEm as number, agora)) {
      return { tipo: "expirado" };
    }
    const r = restaurar(o);
    return r ? { tipo: "ok", restaurado: r } : { tipo: "corrompido" };
  } catch {
    return { tipo: "corrompido" };
  }
}

/**
 * Grava. Devolve `false` se não deu — a partida segue; perde-se só a retomada. `ativoEm` é o último
 * instante VISÍVEL (o `ModoTorneio` passa o dele: um resultado gravado com a tela escondida não
 * renova o prazo de ninguém).
 */
export function gravarTorneio(
  t: Torneio, emPartida: string | null, arm: Armazenamento | null = armazenamentoPadrao(), ativoEm: number = Date.now(),
): boolean {
  try {
    if (!arm) return false;
    arm.setItem(CHAVE_DO_TORNEIO, JSON.stringify(paraSalvar(t, emPartida, ativoEm)));
    return true;
  } catch {
    return false;
  }
}

/**
 * O PULSO: o torneio está na tela agora. Renova `ativoEm` SÓ de um save que ainda está no prazo —
 * nunca ressuscita um expirado. "expirado" = o chamador encerra o torneio; "sem-save" = não há nada
 * a renovar (torneio acabou ou nunca foi gravado).
 */
export function renovarPresenca(
  arm: Armazenamento | null = armazenamentoPadrao(), agora: number = Date.now(),
): "renovado" | "expirado" | "sem-save" {
  const l = lerTorneio(arm, agora);
  if (l.tipo === "expirado") return "expirado";
  if (l.tipo !== "ok") return "sem-save";
  try {
    const o = JSON.parse(arm!.getItem(CHAVE_DO_TORNEIO)!) as TorneioSalvo;
    arm!.setItem(CHAVE_DO_TORNEIO, JSON.stringify({ ...o, ativoEm: agora }));
    return "renovado";
  } catch {
    return "sem-save";
  }
}

/** Há um torneio salvo que expirou? (A Home apaga e mostra o aviso discreto.) */
export function torneioExpirou(arm: Armazenamento | null = armazenamentoPadrao(), agora: number = Date.now()): boolean {
  return lerTorneio(arm, agora).tipo === "expirado";
}

export function apagarTorneio(arm: Armazenamento | null = armazenamentoPadrao()): void {
  try { arm?.removeItem(CHAVE_DO_TORNEIO); } catch { /* sem armazenamento: nada a apagar */ }
}

/**
 * A Home pergunta só isto: existe um torneio para continuar? Um save corrompido responde "não"
 * aqui — o aviso de descarte aparece quando a pessoa abre o torneio, não na Home.
 * Um torneio já ENCERRADO também não se oferece para continuar.
 */
export function haTorneioParaContinuar(arm: Armazenamento | null = armazenamentoPadrao(), agora: number = Date.now()): boolean {
  const l = lerTorneio(arm, agora);
  if (l.tipo !== "ok") return false;
  return campeao(l.restaurado.torneio) === null;
}
