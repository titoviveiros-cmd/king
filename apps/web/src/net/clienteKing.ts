// CLIENTE MULTIPLAYER — o ÚNICO lugar do app que conhece Colyseus.
//
// Acima daqui só existe `SessaoKing`: uma sala aberta, com envio tipado pelo protocolo e alguns
// eventos. Nenhum componente importa `@colyseus/sdk`, e por isso os testes do hook rodam com uma
// sessão falsa, sem servidor e sem rede.
//
// O que este módulo NÃO faz: não decide regra, não guarda estado de jogo, não interpreta a
// `PlayerView`. Ele transporta.
import type { ProvedorDeIdentidade } from "../auth/identidade.js";
import { Client, type Room } from "@colyseus/sdk";
import { FECHAMENTO_POR_AUSENCIA, PROTOCOL_VERSION } from "./protocolo.js";
import type {
  ClienteParaServidor, MensagemDoCliente, MensagemDoServidor, ServidorParaCliente, StatusDaSala,
} from "./protocolo.js";
import { SALA_KING } from "./constantes.js";

/** Um assento como o lobby o vê. Espelho do `AssentoPublico` sincronizado pela sala. */
export interface AssentoLido {
  seat: number;
  playerId: string;
  nick: string;
  connected: boolean;
  ready: boolean;
  /** O servidor está jogando por este assento agora? */
  assisted: boolean;
  /** Assento de BOT NORMAL — o servidor joga por ele o tempo todo, por definição. */
  bot: boolean;
  /** Anfitrião da sala: o único que adiciona e remove bots. */
  host: boolean;
  /** Avatar escolhido. Vem do estado autoritativo — é o MESMO em todos os aparelhos. */
  avatar: string;
  /**
   * COSMÉTICOS (Entrega B), preenchidos SÓ pelo servidor com o que o banco liberou. Opcionais: um
   * servidor anterior a eles não manda os campos, e aí não há moldura nem coroa — nunca erro.
   */
  moldura?: boolean;
  coroa?: boolean;
  /**
   * ENTREGA C: a moldura escolhida (`real`, `rubi`, `onix`, `diamante`, `esmeralda`) ou `""`, e as
   * reações de NÍVEL liberadas. `reacoes` AUSENTE = servidor da Entrega B, que não conhece as reações
   * livres (a Mesa então só oferece a coroa, se `coroa`).
   */
  estiloMoldura?: string;
  reacoes?: readonly string[];
}

const MOLDURAS_CONHECIDAS = ["real", "rubi", "onix", "diamante", "esmeralda"];
const REACOES_DE_NIVEL = ["fogo", "coroa", "caveira", "aplauso"];

/** A moldura: a nova (`estiloMoldura`) se o servidor a manda; senão a da Entrega B ("tem moldura" = Real). */
function estiloDaMoldura(a: Record<string, unknown>): string {
  if (typeof a.estiloMoldura === "string") return MOLDURAS_CONHECIDAS.includes(a.estiloMoldura) ? a.estiloMoldura : "";
  return a.moldura === true ? "real" : "";
}

/** As reações de nível liberadas; `undefined` quando o servidor ainda não manda o campo. */
function reacoesDoAssento(a: Record<string, unknown>): string[] | undefined {
  if (typeof a.reacoes !== "string") return undefined;
  const ditas = a.reacoes.split(",");
  return REACOES_DE_NIVEL.filter((r) => ditas.includes(r));
}

/** Estado PÚBLICO da sala. Nunca contém mão, baralho nem semente — isso é lei do servidor. */
export interface EstadoDaSalaLido {
  protocolVersion: number;
  roomCode: string;
  roomId: string;
  status: StatusDaSala;
  /** Cosmético da mesa, do estado autoritativo: todos os aparelhos veem a mesma. */
  tableTheme: string;
  seats: AssentoLido[];
}

/** Uma sala aberta. É tudo que as camadas de cima enxergam da rede. */
export interface SessaoKing {
  readonly roomCode: string;
  /** Assina uma mensagem do servidor. Devolve a função que cancela a assinatura. */
  ao<T extends MensagemDoServidor>(tipo: T, fn: (payload: ServidorParaCliente[T]) => void): () => void;
  aoMudarEstado(fn: (estado: EstadoDaSalaLido) => void): void;
  /** A conexão caiu; o SDK vai tentar voltar sozinho. */
  aoCair(fn: () => void): void;
  aoVoltar(fn: () => void): void;
  /** Saída definitiva (sala encerrada, expulso, ou saímos nós). */
  aoSair(fn: (codigo: number, motivo?: string) => void): void;
  aoErro(fn: (codigo: number, motivo?: string) => void): void;
  enviar<T extends MensagemDoCliente>(tipo: T, payload: ClienteParaServidor[T]): void;
  /**
   * Sai sem esperar resposta. No lobby e no fim, libera o assento. Com a partida em curso, NÃO é abandono: o
   * servidor guarda o lugar da conta. Abandonar de verdade é só `abandonar()`.
   */
  sair(): void;
  /**
   * AUSENTAR-SE (30/11/2026): fecha a conexão SEM sair da partida e sem tentar voltar sozinha. Para o
   * servidor é uma queda de propósito: o assento fica reservado, ele joga pela pessoa e a credencial traz ela de volta.
   * Termina quando nada mais vai acontecer nesta conexão, e devolve a credencial FINAL (ela pode trocar aqui).
   */
  ausentar(): Promise<string | null>;
  /** ABANDONO, já confirmado pela pessoa: `true` só quando o servidor fechou a conexão por este pedido. */
  abandonar(prazoMs?: number): Promise<boolean>;
  /** A credencial de retorno atual (`sala:token`), ou `null`. Ela troca a cada volta. */
  credencial(): string | null;
  estado(): EstadoDaSalaLido | null;
}

export type Pedido =
  | { tipo: "criar"; nick: string; avatar: string; solo?: true }
  | { tipo: "entrar"; codigo: string; nick: string; avatar: string }
  | { tipo: "voltar"; recoveryToken: string };

/** Abre uma sessão. A implementação real fala Colyseus; os testes injetam uma falsa. */
export type AbridorDeSessao = (pedido: Pedido) => Promise<SessaoKing>;

// ───────────────────────── leitura tolerante do estado sincronizado ─────────────────────────
//
// O estado chega decodificado por REFLEXÃO (o servidor manda a definição do schema no handshake),
// então não é preciso duplicar as classes de Schema aqui — o que seria uma segunda fonte de
// verdade fadada a divergir. Em troca, a leitura é defensiva.

function texto(v: unknown, padrao = ""): string { return typeof v === "string" ? v : padrao; }
function numero(v: unknown, padrao = 0): number { return typeof v === "number" ? v : padrao; }
function booleano(v: unknown): boolean { return v === true; }

/** ArraySchema, array comum ou nada — sai sempre um array de verdade. */
function comoLista(v: unknown): unknown[] {
  if (Array.isArray(v)) return v;
  if (v && typeof (v as { toArray?: () => unknown[] }).toArray === "function") {
    return (v as { toArray: () => unknown[] }).toArray();
  }
  if (v && typeof (v as Iterable<unknown>)[Symbol.iterator] === "function") return [...(v as Iterable<unknown>)];
  return [];
}

export function lerEstadoDaSala(bruto: unknown): EstadoDaSalaLido | null {
  if (!bruto || typeof bruto !== "object") return null;
  const e = bruto as Record<string, unknown>;
  const status = texto(e.status, "lobby");
  return {
    protocolVersion: numero(e.protocolVersion),
    roomCode: texto(e.roomCode),
    roomId: texto(e.roomId),
    status: (status === "playing" || status === "finished" ? status : "lobby") satisfies StatusDaSala,
    // Etiqueta crua: quem traduz para desenho é o cliente, e um valor desconhecido cai no padrão
    // lá, não aqui. Esta camada só lê o que o servidor sincronizou.
    tableTheme: texto(e.tableTheme, "imperial"),
    seats: comoLista(e.seats).map((s, i) => {
      const a = (s ?? {}) as Record<string, unknown>;
      return {
        seat: numero(a.seat, i),
        playerId: texto(a.playerId),
        nick: texto(a.nick),
        connected: booleano(a.connected),
        ready: booleano(a.ready),
        assisted: booleano(a.assisted),
        bot: booleano(a.bot),
        host: booleano(a.host),
        avatar: texto(a.avatar),
        moldura: booleano(a.moldura),
        coroa: booleano(a.coroa),
        estiloMoldura: estiloDaMoldura(a),
        reacoes: reacoesDoAssento(a),
      };
    }),
  };
}

// ───────────────────────── implementação Colyseus ─────────────────────────

/** A credencial atual da sala, se tiver a forma certa. */
function credencialDe(sala: Room): string | null {
  const c: unknown = sala.reconnectionToken;
  return typeof c === "string" && c.includes(":") ? c : null;
}

/** Há um socket conectando (0) ou aberto (1)? Sem conseguir ler, supõe que sim: esperar nunca custa o lugar. */
function tentativaNoAr(sala: Room): boolean {
  const estado = (sala.connection as unknown as { transport?: { ws?: { readyState?: unknown } } } | undefined)?.transport?.ws?.readyState;
  return typeof estado !== "number" || estado <= 1;
}

/** Exportado para teste: liga um objeto com a forma de `Room` à interface `SessaoKing`. */
export function envolverSala(sala: Room): SessaoKing {
  let ultimo: EstadoDaSalaLido | null = lerEstadoDaSala(sala.state);
  sala.onStateChange((s) => { ultimo = lerEstadoDaSala(s); });

  return {
    get roomCode() { return sala.roomId; },
    ao(tipo, fn) {
      return sala.onMessage(tipo as string, fn as (p: unknown) => void);
    },
    aoMudarEstado(fn) { sala.onStateChange((s) => fn(lerEstadoDaSala(s) ?? vazio())); },
    aoCair(fn) { sala.onDrop(() => fn()); },
    aoVoltar(fn) { sala.onReconnect(() => fn()); },
    aoSair(fn) { sala.onLeave((codigo, motivo) => fn(codigo, motivo)); },
    aoErro(fn) { sala.onError((codigo, motivo) => fn(codigo, motivo)); },
    enviar(tipo, payload) { sala.send(tipo as string, payload); },
    sair() { void sala.leave(true); },
    ausentar() {
      // Sem isto, o SDK trataria o próprio fechamento como queda e traria a pessoa de volta sozinho.
      sala.reconnection.enabled = false;
      // O código diz ao servidor que foi de propósito, e mais nada: para ele continua sendo uma queda.
      const fechar = () => sala.connection.close(FECHAMENTO_POR_AUSENCIA);
      return new Promise<string | null>((ok) => {
        let acabou = false;
        const acabar = () => {
          if (acabou) return;
          acabou = true;
          clearTimeout(limite);
          ok(credencialDe(sala));
        };
        const limite = setTimeout(() => { if (!acabou) fechar(); acabar(); }, PRAZO_DA_AUSENCIA_MS);
        sala.onLeave(acabar);
        if (!sala.reconnection.isReconnecting) {
          if (sala.connection?.isOpen) fechar(); else acabar();
          return;
        }
        // A VOLTA AUTOMÁTICA ESTÁ EM ANDAMENTO. Fechar agora poderia custar o LUGAR: se o servidor já aceitou a
        // volta, ele trocou a credencial e espera a confirmação (ACK). Sem ela, desiste da reserva.
        //  • tentativa só agendada: não sai mais, e a credencial guardada continua valendo;
        //  • tentativa no ar: espera o resultado. Se voltou, o SDK grava a credencial nova e confirma logo DEPOIS
        //    deste aviso, por isso o fechamento espera um passo. Se falhou, ele encerra (a volta está desligada).
        sala.connection.reconnect = () => {};
        if (!tentativaNoAr(sala)) { acabar(); return; }
        sala.onReconnect(() => { setTimeout(fechar, 0); });
      });
    },
    abandonar(prazoMs = PRAZO_DO_ABANDONO_MS) {
      // Sem conexão, o pedido não chega, e o assento continuaria reservado: não dá para dizer "saiu".
      // No meio de uma volta, o socket pode estar aberto sem o servidor ainda escutar: também não chega.
      if (!sala.connection?.isOpen || sala.reconnection.isReconnecting) return Promise.resolve(false);
      return new Promise<boolean>((ok) => {
        const id = setTimeout(() => ok(false), prazoMs);
        sala.onLeave((codigo) => { clearTimeout(id); ok(codigo === SAIDA_PEDIDA); });
        // O PEDIDO EXPLÍCITO, antes da saída: sem ele, o servidor só guarda o lugar. Um servidor anterior não o
        // conhece (e derrubaria a conexão): nele, sair já libera o lugar.
        if ((sala.state as { abandonoExplicito?: unknown } | null)?.abandonoExplicito === true) sala.send("CLIENT_ABANDON", {});
        void sala.leave(true);
      });
    },
    credencial() { return credencialDe(sala); },
    estado() { return ultimo; },
  };
}

function vazio(): EstadoDaSalaLido {
  return {
    protocolVersion: PROTOCOL_VERSION, roomCode: "", roomId: "",
    status: "lobby", tableTheme: "imperial", seats: [],
  };
}

/** O código com que o servidor fecha a conexão de quem pediu para sair (Colyseus: `CloseCode.CONSENTED`). */
export const SAIDA_PEDIDA = 4000;
/** Quanto se espera uma volta em andamento terminar antes de fechar assim mesmo. A tela não espera por isso. */
export const PRAZO_DA_AUSENCIA_MS = 15_000;
/** Quanto a pessoa espera a confirmação do abandono. */
export const PRAZO_DO_ABANDONO_MS = 5_000;

/**
 * OS PRAZOS DA ENTRADA (hotfix do AAB 0.1.0 vc1). No Android, "Criar sala" ficou em "Conectando…"
 * para sempre: a credencial esperava um cofre que nunca ficava pronto, e nada ali tinha prazo.
 * Corrigida a causa, o prazo continua — qualquer etapa muda (cofre, Supabase, matchmaking, socket)
 * repetiria o mesmo sintoma.
 *
 * A credencial tem a menor parte: esgotada, a entrada segue SEM token e quem responde é o servidor
 * (com identidade obrigatória, a frase do 4005). Nunca se cria convidado por causa de um prazo.
 */
export const PRAZO_DA_CREDENCIAL_MS = 8_000;
export const PRAZO_DA_ENTRADA_MS = 20_000;

/** A entrada não terminou no prazo. Tem frase própria em `mensagemDeFalha`. */
export class PrazoDaEntradaEsgotado extends Error {
  constructor() {
    super("prazo da entrada esgotado");
    this.name = "PrazoDaEntradaEsgotado";
  }
}

/**
 * A CREDENCIAL, SE HOUVER — e nunca uma exceção, nem uma espera sem fim.
 *
 * O adaptador do provedor já engole os próprios erros, mas a garantia não pode depender de quem
 * implementa a porta: `ProvedorDeIdentidade` é uma interface, e um provedor futuro pode lançar.
 * Falha de identidade que virasse falha de ENTRAR NA SALA seria a fase aditiva se tornando um
 * ponto único de falha para o multiplayer inteiro, e o KING jogava sem ela até ontem.
 */
export async function credencialPara(
  identidade?: ProvedorDeIdentidade | null,
  prazoMs = PRAZO_DA_CREDENCIAL_MS,
): Promise<string | undefined> {
  if (!identidade) return undefined;
  let id: ReturnType<typeof setTimeout> | undefined;
  try {
    const token = await Promise.race([
      identidade.token(),
      new Promise<undefined>((ok) => { id = setTimeout(() => ok(undefined), prazoMs); }),
    ]);
    return token || undefined;
  } catch {
    return undefined;
  } finally {
    clearTimeout(id);
  }
}

/**
 * ABRE COM PRAZO. Sem resposta no prazo, falha com `PrazoDaEntradaEsgotado`; a sessão que ainda
 * chegar depois é FECHADA na hora — a pessoa já viu a falha, e uma sala aberta que ninguém vê
 * ficaria presa no servidor (e com o assento dela) até o TTL.
 */
export function abrirComPrazo(
  abrir: AbridorDeSessao, pedido: Pedido, prazoMs = PRAZO_DA_ENTRADA_MS,
  /** O que fazer com a sessão que chegou tarde. Na VOLTA, sair de vez custaria o lugar da pessoa. */
  largar: (s: SessaoKing) => void = (s) => s.sair(),
): Promise<SessaoKing> {
  return new Promise((ok, falha) => {
    let esgotou = false;
    const id = setTimeout(() => { esgotou = true; falha(new PrazoDaEntradaEsgotado()); }, prazoMs);
    abrir(pedido).then(
      (s) => {
        if (esgotou) { largar(s); return; }
        clearTimeout(id);
        ok(s);
      },
      (e: unknown) => {
        if (esgotou) return;
        clearTimeout(id);
        falha(e);
      },
    );
  });
}

/**
 * As opções do `join`. Pura, porque é o que dá para testar sem servidor — e é exatamente o
 * ponto em que um engano some sem deixar rastro: um `accessToken: undefined` explícito viaja
 * como campo presente e vazio, e o que se quer é o campo AUSENTE.
 */
export function opcoesDeEntrada(
  pedido: { nick: string; avatar: string; solo?: true }, accessToken?: string,
) {
  return {
    protocolVersion: PROTOCOL_VERSION, nick: pedido.nick, avatar: pedido.avatar,
    // Este cliente sabe desenhar as reações; sem isto o servidor não as envia (o cliente antigo
    // tocaria o som social sem mostrar balão nenhum).
    recursos: RECURSOS_DO_CLIENTE,
    ...(accessToken ? { accessToken } : {}),
    // Só presente quando pedido: a criação comum continua com as mesmas opções de sempre.
    ...(pedido.solo === true ? { solo: true } : {}),
  };
}

/** O servidor não confirmou a sala solo (recusa ou servidor anterior a ela). Mesmo código da recusa do servidor. */
export const SOLO_INDISPONIVEL = 4017;

/** Quanto se espera o estado dizer `solo: true` depois de criar. O servidor o marca antes da primeira entrada. */
export const PRAZO_DA_CONFIRMACAO_SOLO_MS = 5_000;

/**
 * A SALA SOLO É MESMO SOLO? Um servidor ANTERIOR à sala solo ignora a opção e abriria uma sala COMUM (lobby, código
 * para amigos): sem esta confirmação, a pessoa que pediu "valendo XP na conta" cairia num lobby esperando gente.
 * Só passa com `solo === true` no estado sincronizado; sem isso no prazo, SAI da sala e falha com 4017 — a tela
 * mostra a frase curta e volta para o jogo neste aparelho.
 */
export function confirmarSalaSolo(
  sala: { state: unknown; onStateChange(fn: (s: unknown) => void): unknown; leave(consentido?: boolean): unknown },
  prazoMs = PRAZO_DA_CONFIRMACAO_SOLO_MS,
): Promise<void> {
  const ehSolo = (s: unknown) => (s as { solo?: unknown } | null)?.solo === true;
  if (ehSolo(sala.state)) return Promise.resolve();
  return new Promise((ok, falha) => {
    let feito = false;
    const id = setTimeout(() => {
      if (feito) return;
      feito = true;
      void sala.leave(true);
      falha(Object.assign(new Error("sala solo não confirmada"), { code: SOLO_INDISPONIVEL }));
    }, prazoMs);
    sala.onStateChange((s) => {
      if (feito || !ehSolo(s)) return;
      feito = true;
      clearTimeout(id);
      ok();
    });
  });
}

/** O que este cliente sabe mostrar além do conjunto original: as reações. Igual a `REACOES` do servidor. */
export const RECURSOS_DO_CLIENTE: readonly string[] = ["risada", "choro", "fogo", "coroa", "caveira", "aplauso"];

/**
 * Fabrica o abridor real, ligado a uma URL. É aqui — e só aqui — que `@colyseus/sdk` é usado.
 *
 * Reconexão automática de queda transitória é do PRÓPRIO SDK (habilitada por padrão, com
 * backoff): a sessão só precisa expor `aoCair`/`aoVoltar` para a UI contar a história. O
 * `recoveryToken` cobre o outro caso — recarregar a página ou esgotar as tentativas.
 */
export function abridorColyseus(url: string, identidade?: ProvedorDeIdentidade | null): AbridorDeSessao {
  const client = new Client(url);
  return async (pedido) => {
    if (pedido.tipo === "voltar") {
      // A VOLTA NÃO REAPRESENTA CREDENCIAL, e não é esquecimento: `recoveryToken` reabre a
      // sessão que o servidor já guardava, com o `playerId` que ela já tinha. Mandar token aqui
      // abriria a porta para a identidade MUDAR no meio de uma partida.
      return envolverSala(await client.reconnect(pedido.recoveryToken));
    }
    const opcoes = opcoesDeEntrada(pedido, await credencialPara(identidade));
    const sala = pedido.tipo === "criar"
      ? await client.create(SALA_KING, opcoes)
      : await client.joinById(pedido.codigo, opcoes);
    // Envolvida ANTES da confirmação: o primeiro estado (o que traz `solo`) não se perde para a sessão.
    const sessao = envolverSala(sala);
    if (pedido.tipo === "criar" && pedido.solo === true) await confirmarSalaSolo(sala);
    return sessao;
  };
}
