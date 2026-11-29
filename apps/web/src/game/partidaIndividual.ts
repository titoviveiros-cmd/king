// A PARTIDA INDIVIDUAL ("Jogar agora", uma pessoa e três bots) — PAUSA E RETOMADA SEM PRAZO.
//
// Decisão do dono (29/11/2026): a partida individual espera dias ou semanas, como o mini-torneio
// contra bots, e volta EXATAMENTE ao ponto em que parou — por pausa voluntária ou por recarga, app
// encerrado, celular bloqueado, ligação. O mecanismo é o mesmo (ver `partidaComRegistro.ts`).
//
// O que vai para o aparelho (chave própria, `king:partida`, separada do mini-torneio e das salas):
//   semente, mão inicial (só a de depuração difere de 1), avatar, id da partida, se conta para o
//   Top 3 Solo, o registro de jogadas e a conferência.
// O que NÃO vai: cartas, placar, vez, contrato. Tudo sai do motor ao refazer.
//
// O SAVE FICA ATÉ O RESULTADO SER VISTO (29/11/2026). Terminada a partida, ele guarda o resultado até o
// Placar Final aparecer INTEIRO: se o app fechar entre a última carta e o placar, a Home oferece "Ver
// resultado" (nunca "Continuar"). Visto, ou encerrada de vez pela pessoa → a retomada sai (e só a dela).
// Encerrar não cria resultado, recorde nem XP — partida individual não dá XP. O id viaja no save para
// nem o Top 3 Solo nem a medição contarem a mesma partida duas vezes.
//
// A persistência é LOCAL: não há sincronização entre aparelhos. Ver `donoDosSaves.ts` para a
// separação entre contas no mesmo aparelho.
import { AVATARES, type Avatar } from "../ui/avatares.js";
import { NOMES_DA_MESA_LOCAL } from "./adversarios.js";
import { armazenamentoDoDono, type Armazenamento } from "./donoDosSaves.js";
import { MAXIMO_DE_ACOES, PartidaComRegistro } from "./partidaComRegistro.js";

export const CHAVE_DA_PARTIDA = "king:partida";
export const VERSAO_DA_PARTIDA = 1;

export interface ConfigDaPartida {
  semente: number;
  maoInicial: number;
  avatar?: string;
  /** Conta para o Top 3 Solo (partida inteira, sem depuração). */
  recordes: boolean;
  /** Ausente = partida nova (o id nasce com ela). */
  id?: string;
}

export class PartidaIndividual extends PartidaComRegistro {
  readonly config: ConfigDaPartida;

  constructor(c: ConfigDaPartida) {
    super(NOMES_DA_MESA_LOCAL, c.semente, 0, c.maoInicial, c.avatar, { recordes: c.recordes, id: c.id });
    this.config = { ...c, id: this.idDaPartida };
  }

  /** Refaz a partida a partir do registro. `null` = o registro não vale. */
  static refazer(c: ConfigDaPartida, acoes: unknown, conferencia: string): PartidaIndividual | null {
    try {
      const p = new PartidaIndividual(c);
      return p.reaplicarRegistro(acoes, conferencia) ? p : null;
    } catch {
      return null;
    }
  }
}

interface PartidaGravada {
  v: typeof VERSAO_DA_PARTIDA;
  id: string;
  semente: number;
  maoInicial: number;
  avatar: string | null;
  recordes: boolean;
  acoes: string[];
  conferencia: string;
}

function restaurar(bruto: unknown): PartidaIndividual | null {
  if (!bruto || typeof bruto !== "object") return null;
  const o = bruto as Record<string, unknown>;
  if (o.v !== VERSAO_DA_PARTIDA) return null;
  if (typeof o.id !== "string" || o.id.length === 0 || o.id.length > 64) return null;
  if (typeof o.semente !== "number" || !Number.isInteger(o.semente) || o.semente < 0 || o.semente > 0xffffffff) return null;
  if (typeof o.maoInicial !== "number" || !Number.isInteger(o.maoInicial) || o.maoInicial < 1 || o.maoInicial > 10) return null;
  if (o.avatar !== null && !(AVATARES as readonly unknown[]).includes(o.avatar)) return null;
  if (typeof o.recordes !== "boolean" || typeof o.conferencia !== "string") return null;
  if (!Array.isArray(o.acoes) || o.acoes.length > MAXIMO_DE_ACOES) return null;
  return PartidaIndividual.refazer(
    { id: o.id, semente: o.semente, maoInicial: o.maoInicial, avatar: (o.avatar as Avatar | null) ?? undefined, recordes: o.recordes },
    o.acoes,
    o.conferencia,
  );
}

/**
 * A partida salva, refeita e pronta para a Mesa — em andamento, ou terminada com o resultado ainda não
 * visto. `null` = nada salvo, save inválido ou de versão desconhecida. Um save que não se entende NÃO é
 * apagado na leitura (pode ser de uma versão mais nova): ele só não é oferecido.
 */
export function lerPartida(arm: Pick<Armazenamento, "getItem"> | null = armazenamentoDoDono()): PartidaIndividual | null {
  try {
    const bruto = arm?.getItem(CHAVE_DA_PARTIDA);
    return bruto ? restaurar(JSON.parse(bruto)) : null;
  } catch {
    return null;
  }
}

export interface ResumoDaPartida {
  /** `andamento` = "Continuar partida"; `resultado` = terminou e o Placar Final ainda não foi visto. */
  tipo: "andamento" | "resultado";
  mao: number;
}

/** Os últimos saves conferidos: a Home pergunta a cada render, e refazer a partida toda vez seria trabalho à toa. */
const conferidos = new Map<string, ResumoDaPartida | null>();

/** O que há salvo, sem montar a Mesa. */
export function resumoDaPartidaSalva(arm: Pick<Armazenamento, "getItem"> | null = armazenamentoDoDono()): ResumoDaPartida | null {
  try {
    const bruto = arm?.getItem(CHAVE_DA_PARTIDA);
    if (!bruto) return null;
    const visto = conferidos.get(bruto);
    if (visto !== undefined) return visto;
    const p = lerPartida({ getItem: () => bruto });
    const resumo: ResumoDaPartida | null = p && { tipo: p.finished() ? "resultado" : "andamento", mao: p.handNumber() };
    if (conferidos.size >= 4) conferidos.clear();
    conferidos.set(bruto, resumo);
    return resumo;
  } catch {
    return null;
  }
}

/** A Home oferece "Continuar partida"? Só com um save íntegro de uma partida não concluída. */
export const haPartidaParaContinuar = (arm: Armazenamento | null = armazenamentoDoDono()): boolean =>
  resumoDaPartidaSalva(arm)?.tipo === "andamento";

function idGravado(arm: Armazenamento): string | null {
  try {
    const o = JSON.parse(arm.getItem(CHAVE_DA_PARTIDA) ?? "null") as { id?: unknown } | null;
    return typeof o?.id === "string" ? o.id : null;
  } catch {
    return null;
  }
}

/**
 * Grava. `substituir` só no começo de uma partida nova (a pessoa já confirmou, se havia outra salva).
 * Nas gravações seguintes, se o save passou a ser de OUTRA partida (outra aba começou uma nova), esta
 * não o sobrescreve. `false` = não ficou salvo: a partida segue, e quem pausa é avisado.
 */
export function gravarPartida(
  p: PartidaIndividual, { substituir = false } = {}, arm: Armazenamento | null = armazenamentoDoDono(),
): boolean {
  try {
    if (!arm) return false;
    const id = idGravado(arm);
    if (!substituir && id !== null && id !== p.idDaPartida) return false;
    const g: PartidaGravada = {
      v: VERSAO_DA_PARTIDA,
      id: p.idDaPartida,
      semente: p.config.semente,
      maoInicial: p.config.maoInicial,
      avatar: p.config.avatar ?? null,
      recordes: p.config.recordes,
      acoes: p.acoes(),
      conferencia: p.conferencia(),
    };
    arm.setItem(CHAVE_DA_PARTIDA, JSON.stringify(g));
    return true;
  } catch {
    return false;
  }
}

/** Remove a retomada DESTA partida — nunca a de outra, nem a do mini-torneio. */
export function apagarPartida(p: PartidaIndividual, arm: Armazenamento | null = armazenamentoDoDono()): void {
  try {
    if (arm && idGravado(arm) === p.idDaPartida) arm.removeItem(CHAVE_DA_PARTIDA);
  } catch { /* sem armazenamento: nada a apagar */ }
}
