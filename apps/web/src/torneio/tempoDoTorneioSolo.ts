// TELEMETRIA MÍNIMA DO TORNEIO INDIVIDUAL (27/11/2026) — quanto tempo a pessoa JOGA, separado do tempo
// fora da mesa (pausa, saída, telas da chave, app fechado). Serve para trocar as ESTIMATIVAS de duração
// do parecer por medição real, sem identificar ninguém.
//
//   • o registro fica SÓ neste aparelho (localStorage), sob uma chave local do torneio — formato e
//     semente — que NUNCA sai daqui;
//   • ao fim do torneio para a pessoa (campeã, eliminada, ou vendo o fim), sai UM evento pelo analytics
//     neutro do KING (`tournament_finished`), só com contagens e segundos — e o registro é apagado
//     (nunca dois eventos do mesmo torneio);
//   • sem analytics configurado (testes, homologação local, builds de E2E), o adaptador é o silêncio:
//     nenhum dado artificial chega a painel nenhum.
import { analytics } from "../analytics/analytics.js";
import type { FormatoId } from "./formatos.js";

const CHAVE = "king:torneio-tempo";

interface Registro {
  /** A chave LOCAL do torneio (`formato:semente`). Não vai a lugar nenhum. */
  torneio: string;
  /** O instante do primeiro segmento de jogo. */
  inicioEm: number;
  /** Soma dos segmentos com a mesa na tela e visível. */
  jogoMs: number;
  /** Segmento aberto agora (mesa na tela), ou `null`. */
  desde: number | null;
  /** Último instante registrado (fim do último segmento). */
  ultimoEm: number;
  pausas: number;
  /** Saídas da regra anterior a 01/12/2026 (os bots concluíam). Hoje só vem de registros antigos. */
  saidasComBots: number;
}

export const chaveLocalDoTorneio = (t: { formato: string; semente: number }): string => `${t.formato}:${t.semente >>> 0}`;

function ler(torneio: string): Registro | null {
  try {
    const r = JSON.parse(localStorage.getItem(CHAVE) ?? "null") as Registro | null;
    if (!r || r.torneio !== torneio) return null;
    if (![r.inicioEm, r.jogoMs, r.ultimoEm, r.pausas, r.saidasComBots].every((x) => Number.isSafeInteger(x) && x >= 0)) return null;
    return r;
  } catch { return null; }
}
function gravar(r: Registro): void {
  try { localStorage.setItem(CHAVE, JSON.stringify(r)); } catch { /* sem storage: sem medição, o jogo segue */ }
}

/** A mesa do torneio entrou na tela (ou o app voltou a ficar visível com ela). */
export function comecarSegmento(torneio: string, agora = Date.now()): void {
  const r = ler(torneio) ?? { torneio, inicioEm: agora, jogoMs: 0, desde: null, ultimoEm: agora, pausas: 0, saidasComBots: 0 };
  if (r.desde === null) r.desde = agora;
  gravar(r);
}

/** A mesa saiu da tela (fim da partida, pausa, saída, app oculto). Idempotente. */
export function fecharSegmento(torneio: string, agora = Date.now()): void {
  const r = ler(torneio);
  if (!r || r.desde === null) return;
  r.jogoMs += Math.max(0, agora - r.desde);
  r.desde = null;
  r.ultimoEm = agora;
  gravar(r);
}

/**
 * Mede enquanto a mesa está na tela: segmento aberto agora, fechado quando o app fica oculto (e
 * reaberto quando volta), e fechado de vez na devolução. SÓ MEDE — não há prazo nem expiração aqui.
 */
export function medirMesaNaTela(torneio: string): () => void {
  comecarSegmento(torneio);
  const aoMudar = () => (document.visibilityState === "hidden" ? fecharSegmento(torneio) : comecarSegmento(torneio));
  document.addEventListener("visibilitychange", aoMudar);
  return () => { document.removeEventListener("visibilitychange", aoMudar); fecharSegmento(torneio); };
}

export function contarPausa(torneio: string): void {
  const r = ler(torneio);
  if (r) { r.pausas++; gravar(r); }
}
/** ENCERRADO pela pessoa (01/12/2026): a medição some, sem evento — não houve fim de torneio a contar. */
export function descartarMedicao(torneio: string): void {
  try { if (ler(torneio)) localStorage.removeItem(CHAVE); } catch { /* sem storage: nada a descartar */ }
}

export interface ResumoDoTorneioSolo {
  jogoS: number;
  foraS: number;
  pausas: number;
  saidasComBots: number;
}

/**
 * O torneio acabou para a pessoa: devolve o resumo, manda UM evento e apaga o registro. Sem
 * registro (outro aparelho, storage limpo, já enviado), não manda nada — nunca inventa.
 */
export function encerrarMedicao(
  torneio: string, p: { formato: FormatoId; campeao: boolean; partidas: number }, agora = Date.now(),
): ResumoDoTorneioSolo | null {
  fecharSegmento(torneio, agora);
  const r = ler(torneio);
  if (!r) return null;
  try { localStorage.removeItem(CHAVE); } catch { /* idem */ }
  const total = Math.max(0, r.ultimoEm - r.inicioEm);
  const resumo: ResumoDoTorneioSolo = {
    jogoS: Math.round(r.jogoMs / 1000),
    foraS: Math.round(Math.max(0, total - r.jogoMs) / 1000),
    pausas: r.pausas,
    saidasComBots: r.saidasComBots,
  };
  analytics.track("tournament_finished", {
    modalidade: "solo",
    formato: p.formato,
    campeao: p.campeao,
    partidas: p.partidas,
    jogo_s: resumo.jogoS,
    fora_s: resumo.foraS,
    pausas: resumo.pausas,
    saidas_bots: resumo.saidasComBots,
  });
  return resumo;
}
