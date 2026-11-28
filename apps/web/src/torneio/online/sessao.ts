// A CONEXÃO COM A SALA DO TORNEIO — o único lugar do torneio online que fala Colyseus.
//
// Carregado sob demanda (o módulo inteiro do torneio online entra por `lazy()`), como o
// multiplayer: quem nunca abre o torneio online não baixa nada disto.
import { Client, type Room } from "@colyseus/sdk";
import { PROTOCOL_VERSION } from "../../net/protocolo.js";
import type {
  ClienteParaServidorTorneio, FormatoDoTorneio, ServidorParaClienteTorneio,
} from "@king/protocol";
import type { ProvedorDeIdentidade } from "../../auth/identidade.js";
import { credencialPara, PrazoDaEntradaEsgotado, PRAZO_DA_ENTRADA_MS } from "../../net/clienteKing.js";
import { lerEstadoDoTorneio, type EstadoDoTorneio } from "./estado.js";
import { provedorDeTeste } from "./provedorDeTeste.js";
import { provedorConfigurado } from "../../auth/identidade.js";

/** O nome da sala no servidor. Igual a `SALA_TORNEIO` do servidor. */
export const SALA_TORNEIO = "torneio";

export type PedidoDeTorneio =
  | { tipo: "criar"; formato: FormatoDoTorneio; nick: string; avatar: string }
  | { tipo: "entrar"; codigo: string; nick: string; avatar: string };

export interface SessaoDoTorneio {
  readonly codigo: string;
  estado(): EstadoDoTorneio | null;
  aoMudarEstado(fn: (e: EstadoDoTorneio) => void): void;
  ao<T extends keyof ServidorParaClienteTorneio>(tipo: T, fn: (p: ServidorParaClienteTorneio[T]) => void): void;
  enviar<T extends keyof ClienteParaServidorTorneio>(tipo: T, p: ClienteParaServidorTorneio[T]): void;
  aoCair(fn: () => void): void;
  aoVoltar(fn: () => void): void;
  aoSair(fn: (codigo: number) => void): void;
  sair(): void;
}

export type AbridorDeTorneio = (p: PedidoDeTorneio) => Promise<SessaoDoTorneio>;

/**
 * A identidade do torneio online: a conta do Supabase (a mesma do multiplayer) — ou, SÓ no build de
 * teste de ponta a ponta, o emissor local de teste. O torneio exige conta: sem provedor, não abre.
 */
export function provedorDoTorneio(): ProvedorDeIdentidade | null {
  return provedorDeTeste() ?? provedorConfigurado();
}

export function envolverTorneio(sala: Room): SessaoDoTorneio {
  let ultimo = lerEstadoDoTorneio(sala.state);
  sala.onStateChange((s) => { ultimo = lerEstadoDoTorneio(s); });
  return {
    get codigo() { return sala.roomId; },
    estado: () => ultimo,
    aoMudarEstado(fn) { sala.onStateChange((s) => { const e = lerEstadoDoTorneio(s); if (e) fn(e); }); },
    ao(tipo, fn) { sala.onMessage(tipo as string, fn as (p: unknown) => void); },
    enviar(tipo, p) { sala.send(tipo as string, p); },
    aoCair(fn) { sala.onDrop(() => fn()); },
    aoVoltar(fn) { sala.onReconnect(() => fn()); },
    aoSair(fn) { sala.onLeave((c) => fn(c)); },
    sair() { void sala.leave(true); },
  };
}

export function abridorDeTorneio(url: string, identidade: ProvedorDeIdentidade | null): AbridorDeTorneio {
  const client = new Client(url);
  return async (pedido) => {
    const accessToken = await credencialPara(identidade);
    const opcoes = {
      protocolVersion: PROTOCOL_VERSION, nick: pedido.nick, avatar: pedido.avatar,
      ...(accessToken ? { accessToken } : {}),
      ...(pedido.tipo === "criar" ? { formato: pedido.formato } : {}),
    };
    const sala = pedido.tipo === "criar"
      ? await client.create(SALA_TORNEIO, opcoes)
      : await client.joinById(pedido.codigo, opcoes);
    return envolverTorneio(sala);
  };
}

/** Abre com prazo — a mesma regra do multiplayer: nada de "Conectando…" para sempre. */
export function abrirTorneioComPrazo(abrir: AbridorDeTorneio, pedido: PedidoDeTorneio, prazoMs = PRAZO_DA_ENTRADA_MS): Promise<SessaoDoTorneio> {
  return new Promise((ok, falha) => {
    let esgotou = false;
    const id = setTimeout(() => { esgotou = true; falha(new PrazoDaEntradaEsgotado()); }, prazoMs);
    abrir(pedido).then(
      (s) => { if (esgotou) { s.sair(); return; } clearTimeout(id); ok(s); },
      (e: unknown) => { if (esgotou) return; clearTimeout(id); falha(e); },
    );
  });
}

/** A frase de cada recusa do servidor. Nunca código cru, nunca detalhe interno. */
export function mensagemDoTorneio(e: unknown): string {
  if (e instanceof PrazoDaEntradaEsgotado) return "O servidor demorou a responder. Confira sua internet e tente de novo.";
  const m = `${(e as { code?: unknown })?.code ?? ""} ${(e as Error)?.message ?? ""}`;
  if (/4014/.test(m)) return AVISO_DE_PRAZO_ESGOTADO;
  if (/4006/.test(m)) return "O torneio online precisa de conta. Ele está disponível na versão publicada do KING.";
  if (/4005|4003/.test(m)) return "Não foi possível confirmar a sua conta agora. Tente de novo em instantes.";
  if (/4009/.test(m)) return "Este torneio já começou — só os participantes podem voltar a ele.";
  if (/4010/.test(m)) return "Este torneio já está completo.";
  if (/4011/.test(m)) return "Muitos torneios agora, ou você criou vários seguidos. Tente daqui a alguns minutos.";
  if (/4012/.test(m)) return "Você já está em outro torneio. Termine (ou saia de) aquele antes de entrar em outro.";
  if (/4013/.test(m)) return "Torneio inválido.";
  if (/4001/.test(m)) return "O app está desatualizado em relação ao servidor. Atualize o KING para jogar.";
  if (torneioInexistente(e) || /not found|não encontrad|4212|invalid room|room .* not found/i.test(m)) return "Código de torneio não encontrado.";
  return "Não foi possível conectar ao torneio. Confira o código e a sua internet.";
}

// ───────────────────────────── retomar ─────────────────────────────

const CHAVE_DO_ULTIMO = "king:torneio-online";

/**
 * O PRAZO DE VOLTA (decisão do dono, 26/11/2026; revisto para 5 min em 27/11/2026): 5 minutos de
 * ausência — ou de inatividade, com o servidor jogando por você. QUEM DECIDE É O SERVIDOR, pelo relógio
 * dele (`TORNEIO_ABANDONADO`, 4014). Aqui o prazo só serve para o botão "Voltar ao torneio" SUMIR
 * sozinho — nunca para abrir uma porta que o servidor fechou.
 */
export const PRAZO_DE_VOLTA_MS = 5 * 60_000;
/** O relógio do aparelho voltou para trás mais do que isto: o registro deixa de ser confiável e some. */
export const TOLERANCIA_DO_RELOGIO_MS = 60_000;
export const AVISO_DE_PRAZO_ESGOTADO =
  "O prazo para voltar ao torneio expirou: você ficou mais de 5 minutos fora ou sem jogar, e um bot assumiu o seu lugar.";

interface RegistroDoUltimo {
  codigo: string;
  vistoEm: number | null;
  /**
   * O fim do prazo de volta COMO O SERVIDOR O DISSE (27/11/2026): `agora + restaMs` no instante em que
   * a resposta chegou. Sem ele (o servidor não disse nada), a tela não mostra contagem nenhuma.
   */
  prazoAte?: number | null;
}

function lerRegistro(): RegistroDoUltimo | null {
  try {
    const v = JSON.parse(localStorage.getItem(CHAVE_DO_ULTIMO) ?? "null") as { codigo?: unknown; vistoEm?: unknown } | null;
    if (typeof v?.codigo !== "string" || !/^\d{6}$/.test(v.codigo)) return null;
    const prazoAte = (v as { prazoAte?: unknown }).prazoAte;
    return {
      codigo: v.codigo, vistoEm: Number.isSafeInteger(v.vistoEm) ? (v.vistoEm as number) : null,
      prazoAte: Number.isSafeInteger(prazoAte) ? (prazoAte as number) : null,
    };
  } catch { return null; }
}

/**
 * O registro ainda vale? Precisa de `vistoEm` (registro de versão anterior, sem data = expirado), de
 * menos de 5 min desde a última vez que a conexão foi vista, e de um relógio que não andou para trás.
 */
export function registroValido(r: RegistroDoUltimo | null, agora: number): boolean {
  if (!r || r.vistoEm === null) return false;
  // O servidor disse até quando: passou disso, a volta está fechada — o botão some.
  if (r.prazoAte != null && agora >= r.prazoAte) return false;
  const passou = agora - r.vistoEm;
  return passou < PRAZO_DE_VOLTA_MS && passou > -TOLERANCIA_DO_RELOGIO_MS;
}

/** O código do último torneio online — para o "Voltar ao torneio" — só se ainda dentro do prazo. */
export function lerUltimoTorneio(agora = Date.now()): string | null {
  const r = lerRegistro();
  return registroValido(r, agora) ? r!.codigo : null;
}
/** O código guardado, dentro ou fora do prazo (para conferir se uma recusa é DELE). */
export function codigoGuardado(): string | null {
  return lerRegistro()?.codigo ?? null;
}
/** Há um registro guardado cujo prazo JÁ passou? Devolve o código dele (para o aviso discreto). */
export function ultimoTorneioExpirado(agora = Date.now()): string | null {
  const r = lerRegistro();
  return r && !registroValido(r, agora) ? r.codigo : null;
}
export function guardarUltimoTorneio(codigo: string, agora = Date.now(), prazoAte: number | null = null): void {
  try { localStorage.setItem(CHAVE_DO_ULTIMO, JSON.stringify({ codigo, vistoEm: agora, prazoAte })); } catch { /* sem storage: segue */ }
}
/**
 * Conectado agora: renova o "visto em" do registro — só se ele é deste mesmo torneio. O prazo do
 * servidor, se houver, NÃO é renovado por isto: só uma resposta nova do servidor o muda.
 */
export function renovarUltimoTorneio(codigo: string, agora = Date.now()): void {
  const r = lerRegistro();
  if (r?.codigo === codigo) guardarUltimoTorneio(codigo, agora, r.prazoAte ?? null);
}
/** O servidor disse quanto falta (ou que nada está correndo: `null`). Grava o fim, pelo relógio de agora. */
export function gravarPrazoDoServidor(codigo: string, restaMs: number | null, agora = Date.now()): void {
  const r = lerRegistro();
  if (r?.codigo !== codigo) return;
  guardarUltimoTorneio(codigo, r.vistoEm ?? agora, restaMs === null ? null : agora + Math.max(0, restaMs));
}
/** O fim do prazo dito pelo servidor para o torneio guardado (ou `null`: o servidor não disse). */
export function prazoGuardado(): { codigo: string; prazoAte: number } | null {
  const r = lerRegistro();
  return r && r.prazoAte != null ? { codigo: r.codigo, prazoAte: r.prazoAte } : null;
}
export function esquecerUltimoTorneio(): void {
  try { localStorage.removeItem(CHAVE_DO_ULTIMO); } catch { /* idem */ }
}
/** O servidor recusou a volta por abandono (prazo de ausência esgotado). */
export function prazoDeVoltaEsgotado(e: unknown): boolean {
  return (e as { code?: unknown } | null)?.code === 4014 || /\b4014\b/.test(String((e as Error | null)?.message ?? ""));
}

/** O código de "sala inválida" do matchmaker do Colyseus 0.17 (`ErrorCode.MATCHMAKE_INVALID_ROOM_ID`). */
const SALA_INVALIDA = 522;

/**
 * O SERVIDOR CONFIRMOU QUE O TORNEIO NÃO EXISTE MAIS — e só isso.
 *
 * O matchmaker usa o mesmo 522 para três casos: "not found" e "has been disposed" (a sala acabou)
 * e "is locked" (a sala EXISTE, só está trancada). Só os dois primeiros autorizam esquecer o "Voltar
 * ao torneio". Prazo esgotado, rede caída, 5xx, recusa da sala (4xxx) ou qualquer resposta sem esse
 * código e essa frase = NÃO é inexistência: a retomada fica.
 */
export function torneioInexistente(e: unknown): boolean {
  const codigo = (e as { code?: unknown } | null)?.code;
  const texto = (e as { message?: unknown } | null)?.message;
  return codigo === SALA_INVALIDA && typeof texto === "string" && /\b(not found|has been disposed)\b/i.test(texto);
}

/**
 * Depois de uma entrada que falhou: o "Voltar ao torneio" deve ser esquecido?
 *
 * Só quando o servidor confirmou a inexistência DO MESMO código que está guardado — se outra aba já
 * guardou um torneio novo nesse meio-tempo, ele é preservado.
 */
export function deveEsquecerOUltimo(pedido: PedidoDeTorneio, erro: unknown, guardado: string | null): boolean {
  return pedido.tipo === "entrar" && guardado !== null && pedido.codigo === guardado
    && (torneioInexistente(erro) || prazoDeVoltaEsgotado(erro));
}

/** "m:ss" de um prazo em ms (nunca negativo). */
export function relogioDoPrazo(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export const AVISO_DO_TORNEIO_ANTERIOR = "O torneio anterior não está mais disponível. Crie um novo ou entre com outro código.";
