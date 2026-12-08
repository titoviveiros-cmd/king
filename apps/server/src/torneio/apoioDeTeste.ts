// APOIO DOS TESTES DO TORNEIO ONLINE — usado só pelos `*.test.ts`. Nada daqui roda em produção.
//
// Três peças:
//   • um EMISSOR local de identidade (JWKS de verdade, tokens ES256 assinados) — o servidor confere
//     cada token exatamente como confere os do Supabase;
//   • um PARTICIPANTE sintético: entra no torneio pela sala `torneio`, recebe "sua mesa" e entra
//     nela com a MESMA conta;
//   • um JOGADOR sintético de mesa: decide só pela própria PlayerView (primeira carta legal, trunfo
//     pelo Bot Normal sobre a própria mão) e pede a próxima mão. Não lê estado de ninguém.
import { createServer, type Server } from "node:http";
import { SignJWT, exportJWK, generateKeyPair, type JWK } from "jose";
import { cardId, chooseNormalTrump, legalCardsFor, type MatchState, type PlayerView, type Seat } from "@king/engine";
import { PROTOCOL_VERSION, type AtualizacaoDeEstado, type BoasVindas, type PresencaNaMesa, type SuaMesa, type VoceNoTorneio, type RecusaDoTorneio } from "../protocol/index.js";
import { VerificadorDeIdentidade } from "../auth/identidade.js";

type Chave = Awaited<ReturnType<typeof generateKeyPair>>["privateKey"];

export interface Emissor {
  verificador: VerificadorDeIdentidade;
  token(sub: string, opcoes?: { anonimo?: boolean; chave?: Chave }): Promise<string>;
  chaveIntrusa: Chave;
  fechar(): Promise<void>;
}

export async function criarEmissor(): Promise<Emissor> {
  const par = await generateKeyPair("ES256");
  const publica: JWK = { ...(await exportJWK(par.publicKey)), kid: "k1", alg: "ES256", use: "sig" };
  const chaveIntrusa = (await generateKeyPair("ES256")).privateKey as Chave;
  const corpo = JSON.stringify({ keys: [publica] });
  const servidor: Server = createServer((_q, res) => { res.writeHead(200, { "content-type": "application/json" }); res.end(corpo); });
  await new Promise<void>((r) => servidor.listen(0, "127.0.0.1", r));
  const issuer = `http://127.0.0.1:${(servidor.address() as { port: number }).port}/auth/v1`;
  return {
    verificador: new VerificadorDeIdentidade({ issuer, jwks: new URL(`${issuer}/.well-known/jwks.json`), audience: "authenticated" }),
    chaveIntrusa,
    async token(sub, o = {}) {
      return await new SignJWT(o.anonimo ? { sub, is_anonymous: true } : { sub, app_metadata: { provider: "google" } })
        .setProtectedHeader({ alg: "ES256", kid: "k1" })
        .setIssuedAt().setIssuer(issuer).setAudience("authenticated").setExpirationTime("30m")
        .sign(o.chave ?? (par.privateKey as Chave));
    },
    fechar: () => new Promise<void>((r) => servidor.close(() => r())),
  };
}

export async function ate(cond: () => boolean, ms = 20_000, rotulo = "?"): Promise<void> {
  const fim = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > fim) throw new Error("tempo esgotado esperando: " + rotulo);
    await new Promise((r) => setTimeout(r, 5));
  }
}

/** A forma mínima de uma sala do SDK que os testes usam. */
export interface SalaSdk {
  roomId: string;
  state: unknown;
  send(t: string, m?: unknown): void;
  onMessage(t: string, cb: (m: never) => void): void;
  onLeave(cb: (code: number) => void): void;
  leave(consented?: boolean): Promise<number>;
  connection: { close(code?: number, reason?: string): void };
}

export interface ClienteSdk {
  create(nome: string, o: unknown): Promise<unknown>;
  joinById(id: string, o: unknown): Promise<unknown>;
  reconnect(token: string): Promise<unknown>;
}

/** Um jogador sintético dentro de UMA KingRoom. */
export class JogadorDeMesa {
  view: PlayerView | null = null;
  versao = 0;
  boasVindas: BoasVindas | null = null;
  saiu: number | null = null;
  #agido = -1;
  #prontoNaMao = 0;
  /** Quando falso, não joga nada (simula quem abandonou a mesa sem fechar a conexão). */
  ativo = true;

  constructor(readonly sala: SalaSdk) {
    sala.onMessage("SERVER_WELCOME", (m: BoasVindas) => { this.boasVindas = m; });
    sala.onMessage("STATE_UPDATE", (m: AtualizacaoDeEstado) => {
      this.view = m.view;
      this.versao = m.stateVersion;
      this.#agir();
    });
    sala.onLeave((code) => { this.saiu = code; });
  }

  get seat(): Seat | null { return (this.boasVindas?.you.seat ?? null) as Seat | null; }
  get terminou(): boolean { return !!this.view?.finished; }

  #agir(): void {
    const v = this.view;
    const seat = this.seat;
    if (!this.ativo || !v || seat === null || v.finished || !v.hand) return;
    const h = v.hand;
    if (h.handScores !== null) {
      if (this.#prontoNaMao !== h.handNumber) {
        this.#prontoNaMao = h.handNumber;
        this.sala.send("CLIENT_READY_NEXT_HAND", { actionId: `r-${seat}-${h.handNumber}` });
      }
      return;
    }
    if (this.#agido === this.versao) return;
    if (h.awaitingTrumpFrom === seat) {
      this.#agido = this.versao;
      this.sala.send("CLIENT_SELECT_TRUMP", { actionId: `t-${seat}-${this.versao}`, trump: chooseNormalTrump(h.hands[seat]) });
      return;
    }
    if (h.awaitingTrumpFrom === null && h.turn === seat) {
      const legais = legalCardsFor(v as unknown as MatchState, seat);
      if (!legais.length) return;
      this.#agido = this.versao;
      this.sala.send("CLIENT_PLAY_CARD", { actionId: `p-${seat}-${this.versao}`, cardId: cardId(legais[0]) });
    }
  }
}

/** Um participante humano sintético do torneio: a conexão com a sala `torneio` e a da mesa atual. */
export class Participante {
  sala: SalaSdk | null = null;
  voce: VoceNoTorneio | null = null;
  mesas: SuaMesa[] = [];
  recusas: RecusaDoTorneio[] = [];
  /** Os prazos de volta que o servidor mandou (27/11/2026). */
  prazos: { restaMs: number | null; motivo: string | null; em: number }[] = [];
  /** Os avisos de intervalo entre fases. */
  intervalos: { fase: number; restaMs: number; em: number }[] = [];
  /** A confirmação da saída definitiva. */
  saidas: { message: string }[] = [];
  /** As notícias sobre os outros humanos da mesa dele. */
  presencas: PresencaNaMesa[] = [];
  mesa: JogadorDeMesa | null = null;
  /** Se falso, recebe "sua mesa" mas não entra (abandono). */
  entraNaMesa = true;
  saiu: number | null = null;
  #entrando = false;

  constructor(readonly sdk: ClienteSdk, readonly sub: string, readonly token: string, readonly nick: string, readonly avatar = "leao") {}

  opcoes(extra: Record<string, unknown> = {}) {
    return { protocolVersion: PROTOCOL_VERSION, accessToken: this.token, nick: this.nick, avatar: this.avatar, ...extra };
  }

  #escutar(sala: SalaSdk): void {
    this.sala = sala;
    this.saiu = null;
    sala.onMessage("TORNEIO_VOCE", (m: VoceNoTorneio) => { this.voce = m; });
    sala.onMessage("TORNEIO_RECUSA", (m: RecusaDoTorneio) => { this.recusas.push(m); });
    sala.onMessage("TORNEIO_PRAZO", (m: { restaMs: number | null; motivo: string | null }) => { this.prazos.push({ ...m, em: Date.now() }); });
    sala.onMessage("TORNEIO_INTERVALO", (m: { fase: number; restaMs: number }) => { this.intervalos.push({ ...m, em: Date.now() }); });
    sala.onMessage("TORNEIO_SAIU", (m: { message: string }) => { this.saidas.push(m); });
    sala.onMessage("TORNEIO_PRESENCA", (m: PresencaNaMesa) => { this.presencas.push(m); });
    sala.onMessage("TORNEIO_SUA_MESA", (m: SuaMesa) => {
      this.mesas.push(m);
      if (this.entraNaMesa) void this.entrarNaMesa(m.codigo);
    });
    sala.onLeave((code) => { this.saiu = code; });
  }

  async criar(formato: "mini16" | "copa32", extra: Record<string, unknown> = {}): Promise<string> {
    this.#escutar((await this.sdk.create("torneio", this.opcoes({ formato, ...extra }))) as SalaSdk);
    return this.sala!.roomId;
  }

  async entrar(codigo: string): Promise<void> {
    this.#escutar((await this.sdk.joinById(codigo, this.opcoes())) as SalaSdk);
  }

  async entrarNaMesa(codigo: string): Promise<JogadorDeMesa> {
    if (this.#entrando && this.mesa && this.mesa.sala.roomId === codigo && this.mesa.saiu === null) return this.mesa;
    this.#entrando = true;
    try {
      const sala = (await this.sdk.joinById(codigo, { protocolVersion: PROTOCOL_VERSION, accessToken: this.token })) as SalaSdk;
      this.mesa = new JogadorDeMesa(sala);
      return this.mesa;
    } finally {
      this.#entrando = false;
    }
  }

  get estado(): EstadoLido {
    return lerEstado(this.sala?.state);
  }
}

export interface EstadoLido {
  status: string;
  codigo: string;
  fase: number;
  campeao: number;
  participantes: { id: number; nome: string; humano: boolean; conectado: boolean; confirmado: boolean; anfitriao: boolean; eliminado: boolean; avatar: string }[];
  mesas: { id: string; fase: number; estado: string; assentos: number[]; ordem: number[]; pontos: number[] }[];
  /** Intervalo entre fases: a fase que espera, ou -1. */
  intervalo: number;
  aguardados: number[];
  prontos: number[];
}

export function lerEstado(s: unknown): EstadoLido {
  const o = (s ?? {}) as Record<string, unknown>;
  const lista = (v: unknown): unknown[] => (v && typeof (v as { toArray?: () => unknown[] }).toArray === "function"
    ? (v as { toArray: () => unknown[] }).toArray() : Array.isArray(v) ? v : []);
  return {
    status: String(o.status ?? ""),
    codigo: String(o.codigo ?? ""),
    fase: Number(o.fase ?? 0),
    campeao: Number(o.campeao ?? -1),
    intervalo: Number(o.intervalo ?? -1),
    aguardados: lista(o.aguardados) as number[],
    prontos: lista(o.prontos) as number[],
    participantes: lista(o.participantes).map((p) => ({ ...(p as object) }) as EstadoLido["participantes"][number]),
    mesas: lista(o.mesas).map((m) => {
      const x = m as Record<string, unknown>;
      return {
        id: String(x.id), fase: Number(x.fase), estado: String(x.estado),
        assentos: lista(x.assentos) as number[], ordem: lista(x.ordem) as number[], pontos: lista(x.pontos) as number[],
      };
    }),
  };
}
