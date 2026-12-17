// O REGISTRO DO ÚLTIMO TORNEIO ONLINE neste aparelho: o código e até quando dá para voltar.
//
// Separado de `sessao.ts` (30/11/2026) para a Home mostrar "Voltar ao torneio" sem baixar o cliente de rede.
// Nada mudou nas regras: só o lugar do código. `sessao.ts` continua exportando tudo daqui.

//
// CADA CONTA TEM O SEU (01/12/2026): o padrão é o armazenamento da conta em uso (`cofreDaVolta`). Quem está num
// torneio passa o que capturou ao entrar.

import { cofreDaVolta, type Armazenamento } from "../../game/donoDosSaves.js";

type Cofre = Pick<Armazenamento, "getItem"> | null;

export const CHAVE_DO_ULTIMO = "king:torneio-online";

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
  /**
   * O apelido e o avatar da última entrada (30/11/2026): se a inscrição não existir mais (saiu do lobby), a
   * volta pela Home reinscreve a pessoa com o que ela escolheu. Registro antigo não tem.
   */
  quem?: IdentidadeNoTorneio | null;
}

export interface IdentidadeNoTorneio { nick: string; avatar: string }

function lerQuem(v: unknown): IdentidadeNoTorneio | null {
  const q = v as { nick?: unknown; avatar?: unknown } | null | undefined;
  return typeof q?.nick === "string" && q.nick !== "" && typeof q.avatar === "string" && q.avatar !== ""
    ? { nick: q.nick.slice(0, 14), avatar: q.avatar } : null;
}

function lerRegistro(cofre: Cofre): RegistroDoUltimo | null {
  try {
    const v = JSON.parse(cofre?.getItem(CHAVE_DO_ULTIMO) ?? "null") as { codigo?: unknown; vistoEm?: unknown } | null;
    if (typeof v?.codigo !== "string" || !/^\d{6}$/.test(v.codigo)) return null;
    const prazoAte = (v as { prazoAte?: unknown }).prazoAte;
    return {
      codigo: v.codigo, vistoEm: Number.isSafeInteger(v.vistoEm) ? (v.vistoEm as number) : null,
      prazoAte: Number.isSafeInteger(prazoAte) ? (prazoAte as number) : null,
      quem: lerQuem((v as { quem?: unknown }).quem),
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

/** O código do último torneio online — para o "Voltar ao torneio" — só dentro do prazo e da conta em uso. */
export function lerUltimoTorneio(agora = Date.now(), cofre: Cofre = cofreDaVolta()): string | null {
  const r = lerRegistro(cofre);
  return registroValido(r, agora) ? r!.codigo : null;
}
/** O código guardado, dentro ou fora do prazo (para conferir se uma recusa é DELE). */
export function codigoGuardado(cofre: Cofre = cofreDaVolta()): string | null {
  return lerRegistro(cofre)?.codigo ?? null;
}
/** Há um registro guardado cujo prazo JÁ passou? Devolve o código dele (para o aviso discreto). */
export function ultimoTorneioExpirado(agora = Date.now(), cofre: Cofre = cofreDaVolta()): string | null {
  const r = lerRegistro(cofre);
  return r && !registroValido(r, agora) ? r.codigo : null;
}
export function guardarUltimoTorneio(
  codigo: string, agora = Date.now(), prazoAte: number | null = null, cofre: Armazenamento | null = cofreDaVolta(),
): void {
  const antes = lerRegistro(cofre);
  const quem = antes?.codigo === codigo ? antes.quem : null; // do mesmo torneio: a identidade fica
  try { cofre?.setItem(CHAVE_DO_ULTIMO, JSON.stringify({ codigo, vistoEm: agora, prazoAte, ...(quem ? { quem } : {}) })); } catch { /* sem storage: segue */ }
}
/** Anota com que apelido e avatar a pessoa entrou NESTE torneio. */
export function guardarQuemNoTorneio(codigo: string, quem: IdentidadeNoTorneio, cofre: Armazenamento | null = cofreDaVolta()): void {
  const r = lerRegistro(cofre);
  if (r?.codigo !== codigo || !lerQuem(quem)) return;
  try { cofre?.setItem(CHAVE_DO_ULTIMO, JSON.stringify({ ...r, quem: lerQuem(quem) })); } catch { /* idem */ }
}
/** Com que apelido e avatar a pessoa entrou no torneio guardado, se ele for este. */
export function quemNoTorneio(codigo: string, cofre: Cofre = cofreDaVolta()): IdentidadeNoTorneio | null {
  const r = lerRegistro(cofre);
  return r?.codigo === codigo ? r.quem ?? null : null;
}
/**
 * Conectado agora: renova o "visto em" do registro — só se ele é deste mesmo torneio. O prazo do
 * servidor, se houver, NÃO é renovado por isto: só uma resposta nova do servidor o muda.
 */
export function renovarUltimoTorneio(codigo: string, agora = Date.now(), cofre: Armazenamento | null = cofreDaVolta()): void {
  const r = lerRegistro(cofre);
  if (r?.codigo === codigo) guardarUltimoTorneio(codigo, agora, r.prazoAte ?? null, cofre);
}
/** O servidor disse quanto falta (ou que nada está correndo: `null`). Grava o fim, pelo relógio de agora. */
export function gravarPrazoDoServidor(
  codigo: string, restaMs: number | null, agora = Date.now(), cofre: Armazenamento | null = cofreDaVolta(),
): void {
  const r = lerRegistro(cofre);
  if (r?.codigo !== codigo) return;
  guardarUltimoTorneio(codigo, r.vistoEm ?? agora, restaMs === null ? null : agora + Math.max(0, restaMs), cofre);
}
/** O fim do prazo dito pelo servidor para o torneio guardado (ou `null`: o servidor não disse). */
export function prazoGuardado(cofre: Cofre = cofreDaVolta()): { codigo: string; prazoAte: number } | null {
  const r = lerRegistro(cofre);
  return r && r.prazoAte != null ? { codigo: r.codigo, prazoAte: r.prazoAte } : null;
}
export function esquecerUltimoTorneio(cofre: Armazenamento | null = cofreDaVolta()): void {
  try { cofre?.removeItem(CHAVE_DO_ULTIMO); } catch { /* idem */ }
}

/** "m:ss" de um prazo em ms (nunca negativo). */
export function relogioDoPrazo(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
