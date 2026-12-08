// PERSISTÊNCIA DO TORNEIO — guarda o mínimo e REFAZ o resto para conferir.
//
// O que vai para o `localStorage` (esquema versionado, poucos KB):
//   formato, semente, avatar do humano, flag de QA, mão inicial de QA,
//   os FATOS de cada mesa já confirmada (pontos, negativas, ilesas — por assento),
//   qual mesa do humano estava em andamento, se alguma, e o REGISTRO DE JOGADAS dela,
//   e qual resultado do humano ele ainda não viu (`aVer`).
//
// O que NÃO vai: participantes, chave, sementes das mesas, classificações, cartas. Tudo isso é
// derivado da semente, dos fatos e do registro — e por isso a leitura não CONFIA no que leu: ela
// recria o torneio do zero e reaplica os resultados um a um, fase por fase, pelas mesmas funções que
// o jogo usa. Um resultado que não fecha com as regras, uma mesa que não existe na chave refeita, um
// formato desconhecido ou um JSON quebrado tornam o save INTEIRO inválido — e ele é descartado com
// aviso, nunca "consertado" pela metade. Meio torneio adivinhado é pior que nenhum. (O registro de
// jogadas é conferido por `PartidaDoTorneio.refazer`, na retomada: ver `retomada.ts`.)
//
// Nada sensível no conteúdo: nenhum apelido digitado, nenhum id de conta, nenhuma data. (Desde
// 29/11/2026 a CHAVE do save leva o id da conta, para uma conta não continuar o torneio de outra no
// mesmo aparelho — ver `game/donoDosSaves.ts`.)
//
// SEM PRAZO (decisão do dono, 27/11/2026 — substitui o prazo de 3 min de 26/11). O torneio com UM
// humano e bots não expira por ausência: o "Continuar mini-torneio" fica disponível enquanto houver
// um torneio válido não concluído — dias ou semanas depois. Os esquemas antigos são LIDOS:
//   • 1 (v0.1.1, sem data) e 2 (0.1.2/0.1.3, com `ativoEm`): o `ativoEm` é ignorado; uma partida
//     em andamento deles não tem registro de jogadas, então os bots a concluem desde o início dela
//     (o último estado válido que existe) — ver `retomada.ts`;
//   • 3: o atual.
// Um torneio ENCERRADO cujo resultado a pessoa já viu sai do aparelho e não volta.
//
// Toda leitura e escrita está em try/catch: aba anônima, cota cheia e armazenamento ausente são
// reais, e nenhuma delas pode impedir alguém de jogar. Sem armazenamento, perde-se só a retomada.
import { AVATARES, type Avatar } from "../ui/avatares.js";
import { armazenamentoDoDono, type Armazenamento } from "../game/donoDosSaves.js";
import { ehFormato, type FormatoId } from "./formatos.js";
import type { FatosDaMesa } from "./desempate.js";
import {
  criarTorneio, avancarFase, campeao, faseDaEliminacao, registrarResultado, mesaPorId, mesasDaFase, faseAtual, temHumano,
  type Torneio,
} from "./orquestrador.js";
import { MAXIMO_DE_ACOES } from "./partidaDoTorneio.js";

export const CHAVE_DO_TORNEIO = "king:torneio";
export const VERSAO_DO_ESQUEMA = 3;
/** Os esquemas que esta versão sabe ler (os anteriores, sem perder o torneio de ninguém). */
export const ESQUEMAS_LIDOS: readonly number[] = [1, 2, 3];

/** A partida do humano em andamento: o registro de jogadas e a conferência do estado. */
export interface PartidaSalva {
  mesa: string;
  acoes: string[];
  conferencia: string;
}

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
  /** O registro de jogadas dessa mesa (ou `null`: não começou a jogar, ou save antigo). */
  partida: PartidaSalva | null;
  /** A mesa do humano JÁ CONCLUÍDA cujo resultado ele ainda não viu (saiu, ou o app fechou). */
  aVer: string | null;
  /** Essa mesa foi concluída pelos bots (a pessoa saiu ou o app fechou), e não jogada até o fim. */
  porBots: boolean;
}

/** O que a gravação leva além do torneio. Tudo opcional: ausente = nada daquilo. */
export interface EstadoDoHumano {
  emPartida?: string | null;
  partida?: PartidaSalva | null;
  aVer?: string | null;
  porBots?: boolean;
}

export interface Restaurado {
  torneio: Torneio;
  /** Havia uma partida do humano em andamento (o app fechou no meio, ou é um save antigo). */
  pendente: { mesaId: string; acoes: string[]; conferencia?: string } | null;
  /** Resultado do humano que ele ainda não viu. */
  aVer: string | null;
  porBots: boolean;
}

export type Leitura =
  | { tipo: "vazio" }
  | { tipo: "ok"; restaurado: Restaurado }
  | { tipo: "corrompido" };

export function paraSalvar(t: Torneio, e: EstadoDoHumano = {}): TorneioSalvo {
  const resultados: Record<string, FatosDaMesa> = {};
  for (const m of t.mesas) if (m.resultado) resultados[m.id] = m.resultado.fatos;
  const mesa = e.emPartida ? mesaPorId(t, e.emPartida) : undefined;
  const emPartida = mesa && temHumano(mesa) && !mesa.resultado ? mesa.id : null;
  const ver = e.aVer ? mesaPorId(t, e.aVer) : undefined;
  return {
    v: VERSAO_DO_ESQUEMA,
    formato: t.formato,
    semente: t.semente,
    avatar: t.avatar,
    qa: t.qa,
    maoInicial: t.maoInicial,
    resultados,
    emPartida,
    partida: emPartida && e.partida?.mesa === emPartida ? { ...e.partida, acoes: e.partida.acoes.slice() } : null,
    aVer: ver && temHumano(ver) && ver.resultado ? ver.id : null,
    porBots: Boolean(ver && temHumano(ver) && ver.resultado && e.porBots),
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
  if (typeof o.v !== "number" || !ESQUEMAS_LIDOS.includes(o.v) || !ehFormato(o.formato)) return null;
  if (typeof o.semente !== "number" || !Number.isInteger(o.semente) || o.semente < 0 || o.semente > 0xffffffff) return null;
  if (typeof o.avatar !== "string" || !(AVATARES as readonly string[]).includes(o.avatar)) return null;
  if (typeof o.qa !== "boolean" || typeof o.maoInicial !== "number") return null;
  if (!o.resultados || typeof o.resultados !== "object" || Array.isArray(o.resultados)) return null;
  if (o.emPartida !== null && typeof o.emPartida !== "string") return null;
  if (o.v === 2 && !Number.isSafeInteger(o.ativoEm)) return null; // o esquema 2 sempre teve a data
  const v3 = o.v === 3;
  if (v3 && o.aVer !== null && typeof o.aVer !== "string") return null;
  if (v3 && typeof o.porBots !== "boolean") return null;
  if (v3 && o.partida !== null) {
    const p = o.partida as Record<string, unknown> | undefined;
    if (!p || typeof p !== "object" || p.mesa !== o.emPartida || typeof p.conferencia !== "string") return null;
    if (!Array.isArray(p.acoes) || p.acoes.length > MAXIMO_DE_ACOES || p.acoes.some((a) => typeof a !== "string")) return null;
  }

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
    const aVerId = v3 ? (o.aVer as string | null) : null;
    const aVer = aVerId === null ? undefined : mesaPorId(t, aVerId);
    if (aVerId !== null && (!aVer || !temHumano(aVer) || !aVer.resultado)) return null;
    const partida = v3 ? (o.partida as PartidaSalva | null) : null;
    return {
      torneio: t,
      pendente: emPartida
        ? { mesaId: emPartida.id, acoes: partida?.acoes ?? [], conferencia: partida?.conferencia }
        : null,
      aVer: aVer ? aVer.id : null,
      porBots: aVer ? o.porBots === true : false,
    };
  } catch {
    return null;
  }
}

export type { Armazenamento };

/** O armazenamento da conta em uso (ou o sem dono). */
const armazenamentoPadrao = (): Armazenamento | null => armazenamentoDoDono();

/** Lê o torneio salvo. Sem prazo: o que conta é só a integridade. */
export function lerTorneio(arm: Armazenamento | null = armazenamentoPadrao()): Leitura {
  try {
    const bruto = arm?.getItem(CHAVE_DO_TORNEIO);
    if (!bruto) return { tipo: "vazio" };
    const r = restaurar(JSON.parse(bruto));
    return r ? { tipo: "ok", restaurado: r } : { tipo: "corrompido" };
  } catch {
    return { tipo: "corrompido" };
  }
}

/** Grava. Devolve `false` se não deu — a partida segue; perde-se só a retomada. */
export function gravarTorneio(t: Torneio, e: EstadoDoHumano = {}, arm: Armazenamento | null = armazenamentoPadrao()): boolean {
  try {
    if (!arm) return false;
    arm.setItem(CHAVE_DO_TORNEIO, JSON.stringify(paraSalvar(t, e)));
    return true;
  } catch {
    return false;
  }
}

/**
 * Grava e CONFERE: o que ficou no aparelho tem de ser exatamente o que foi enviado. É o que "Pausar"
 * exige para sair da mesa (um `setItem` que não lança, mas não guarda, não conta). `false` = não ficou salvo.
 */
export function gravarTorneioConferido(t: Torneio, e: EstadoDoHumano = {}, arm: Armazenamento | null = armazenamentoPadrao()): boolean {
  try {
    if (!arm) return false;
    const bruto = JSON.stringify(paraSalvar(t, e));
    arm.setItem(CHAVE_DO_TORNEIO, bruto);
    return arm.getItem(CHAVE_DO_TORNEIO) === bruto;
  } catch {
    return false;
  }
}

export function apagarTorneio(arm: Armazenamento | null = armazenamentoPadrao()): void {
  try { arm?.removeItem(CHAVE_DO_TORNEIO); } catch { /* sem armazenamento: nada a apagar */ }
}

/**
 * A Home pergunta só isto: existe um torneio para continuar? Um save corrompido responde "não"
 * aqui — o aviso de descarte aparece quando a pessoa abre o torneio, não na Home. Um torneio
 * ENCERRADO só se oferece se a pessoa ainda não viu o próprio resultado (saiu durante a final).
 *
 * ELIMINADO NÃO CONTINUA (decisão do dono, 27/11/2026). Antes, só o campeão encerrava o torneio:
 * com o humano eliminado e a chave ainda aberta (as fases seguintes, de bots, só rodam se ele pedir),
 * o "Continuar" ficava na Home para sempre. Agora, eliminado em qualquer fase = o torneio acabou PARA
 * ELE: nenhuma mesa a jogar, nenhum botão de continuação (o resultado é mostrado e a referência sai —
 * ver `encerrarTorneioEliminado` em `retomada.ts`).
 */
export function haTorneioParaContinuar(arm: Armazenamento | null = armazenamentoPadrao()): boolean {
  const l = lerTorneio(arm);
  if (l.tipo !== "ok") return false;
  const t = l.restaurado.torneio;
  if (faseDaEliminacao(t) !== null) return false;
  return campeao(t) === null || l.restaurado.aVer !== null;
}
