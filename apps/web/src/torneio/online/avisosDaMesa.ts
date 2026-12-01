// AS NOTÍCIAS SOBRE QUEM JOGA COM VOCÊ — a fila e o texto, sem React.
//
// O servidor manda um fato por vez (`TORNEIO_PRESENCA`), só aos humanos da mesa. Aqui ele vira um aviso curto:
// fatos iguais de pessoas diferentes se juntam numa frase, e um fato novo da MESMA pessoa substitui o anterior.
// Nada disto muda prazo, vez ou jogada.
import type { PresencaNaMesa, TipoDePresenca } from "@king/protocol";
import { relogioDoPrazo } from "./sessao.js";

/** Quanto cada aviso fica na tela. */
export const DURACAO_DO_AVISO_MS = 7_000;

export interface AvisoDaMesa {
  tipo: TipoDePresenca;
  nomes: readonly string[];
  /** Até quando dá para voltar (`performance.now()`), pelo prazo que o servidor disse. Em grupo, o que acaba primeiro. */
  ate: number | null;
}

/** Entra na fila. `agora` é o relógio monotônico deste aparelho. */
export function receberPresenca(fila: readonly AvisoDaMesa[], p: PresencaNaMesa, agora: number): readonly AvisoDaMesa[] {
  // O mesmo fato repetido não reabre nem prolonga o aviso.
  if (fila.some((a) => a.tipo === p.tipo && a.nomes.includes(p.nome))) return fila;
  const ate = p.restaMs === null ? null : agora + p.restaMs;
  const semEla = fila
    .map((a) => (a.nomes.includes(p.nome) ? { ...a, nomes: a.nomes.filter((n) => n !== p.nome) } : a))
    .filter((a) => a.nomes.length > 0);
  const i = semEla.findIndex((a) => a.tipo === p.tipo);
  if (i < 0) return [...semEla, { tipo: p.tipo, nomes: [p.nome], ate }];
  const a = semEla[i];
  const junto = { ...a, nomes: [...a.nomes, p.nome], ate: a.ate === null || ate === null ? a.ate ?? ate : Math.min(a.ate, ate) };
  return semEla.map((x, k) => (k === i ? junto : x));
}

/** "Rafael", "Rafael e Pedro", "Rafael, Pedro e Ana". */
export const juntarNomes = (nomes: readonly string[]): string =>
  nomes.length < 2 ? nomes.join("") : `${nomes.slice(0, -1).join(", ")} e ${nomes[nomes.length - 1]}`;

/** A frase do aviso. `resta` só existe quando o servidor informou o prazo. */
export function textoDoAviso(a: AvisoDaMesa, agora: number): string {
  const quem = juntarNomes(a.nomes);
  const n = a.nomes.length > 1;
  const bot = n ? "Bots jogarão em seus lugares" : "Um bot jogará em seu lugar";
  const resta = a.ate === null ? 0 : a.ate - agora;
  const prazo = resta > 0 ? ` Prazo para voltar: ${relogioDoPrazo(resta)}.` : "";
  switch (a.tipo) {
    case "ausente": return `${quem} ${n ? "se ausentaram" : "se ausentou"} temporariamente. ${bot}.${prazo}`;
    case "caiu": return `${quem} ${n ? "perderam" : "perdeu"} a conexão. ${bot}, se for preciso.${prazo}`;
    case "voltou": return `${quem} ${n ? "retornaram" : "retornou"} à partida.`;
    case "prazo": return `O prazo de ${quem} terminou. ${bot} até o fim.`;
    case "abandonou": return `${quem} ${n ? "abandonaram" : "abandonou"} o torneio. ${bot} até o fim.`;
  }
}

export const ICONE_DO_AVISO: Record<TipoDePresenca, string> = { ausente: "☕", caiu: "📶", voltou: "👑", prazo: "⏳", abandonou: "🚪" };
