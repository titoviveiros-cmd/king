// PROTOCOLO V1 — envelope base do Multiplayer (Fase 2).
//
// Duas direções, SEPARADAS por tipo. Um mapa por direção transforma cada nome de mensagem no
// formato do seu payload, e os auxiliares `enviar`/`difundir` só aceitam pares (nome, payload)
// que existam no mapa do SERVIDOR → CLIENTE. Mandar um nome inexistente, ou o payload errado
// para um nome válido, **não compila**.
//
// CAMPOS QUE AINDA NÃO EXISTEM, E POR QUÊ
// A Fase 2 é bootstrap: não há partida, ação de gameplay nem estado versionado. Incluir campos
// agora seria adivinhação, então ficam registrados aqui com o momento exato em que entram:
//   `matchId`      → quando a Room passar a criar um MatchState (Fase 3)
//   `actionId`     → junto da primeira ação idempotente (PLAY_CARD, Fase 3)
//   `stateVersion` → junto do primeiro snapshot autoritativo (Fase 3)
// `protocolVersion`, `playerId`, `sessionToken` e `seat` entram agora porque a Fase 2 já precisa
// deles: negociar compatibilidade, identificar a conexão e devolver o assento atribuído.
import type { PlayerView, Seat, Trump } from "@king/engine";

/**
 * Versão do protocolo. O cliente informa a sua no `join`; divergência é recusada na porta, e não
 * mais adiante com uma mensagem incompreensível.
 *
 * ══ 2 — E POR QUE ESTE NÚMERO PRECISOU MUDAR ══
 *
 * Ele ficou em 1 enquanto três mensagens novas de cliente entraram no contrato
 * (`CLIENT_SET_TABLE_THEME`, `CLIENT_SET_AVATAR` e o `ready:false` de `CLIENT_READY_NEXT_HAND`).
 * Parecia inofensivo: quem não conhece a mensagem simplesmente a ignora.
 *
 * NÃO É ISSO QUE ACONTECE. Em produção, o Colyseus responde a uma mensagem sem handler com
 * `client.leave(CloseCode.WITH_ERROR)` — ele EXPULSA a conexão da sala. Foi exatamente o defeito
 * relatado como "mesa verde impede o início da partida": o anfitrião escolhia a mesa verde, o
 * servidor implantado não conhecia `CLIENT_SET_TABLE_THEME`, e o anfitrião era desconectado no
 * lobby. A sala perdia o dono e a partida nunca começava. Não tinha nada a ver com verde — só
 * acontecia ali porque a outra mesa é o padrão e ninguém precisa clicar nela.
 *
 * A regra que faltava, e que passa a valer: **mensagem nova no contrato = versão nova**. Assim um
 * frontend novo contra um servidor velho é recusado NA PORTA, com mensagem legível, em vez de
 * derrubar jogador no meio do lobby.
 *
 * ══ 3 — IDENTIDADE PENDENTE ══
 *
 * O campo `avatar` de um assento humano passou a admitir **string vazia**, com significado novo:
 * "esta pessoa ainda não escolheu". Antes, um pedido ocupado virava o próximo bicho livre e a
 * pessoa entrava com uma identidade que não pediu.
 *
 * Nenhuma mensagem nova entrou — mas um cliente da versão 2 lê o vazio e desenha o avatar padrão,
 * ou seja, mostra um bicho SELECIONADO onde não houve seleção. É exatamente a mentira que a
 * mudança existe para eliminar, então o contrato mudou de verdade e a versão acompanha. Junto vem
 * a recusa `AVATAR_PENDING` em `CLIENT_SET_READY`.
 */
export const PROTOCOL_VERSION = 3;

/** Motivos de recusa. Numérico para caber no `code` do `ServerError` do Colyseus. */
export const CODIGO = {
  PROTOCOLO_INCOMPATIVEL: 4001,
  SALA_CHEIA: 4002,
  /**
   * A credencial apresentada não passou na verificação.
   *
   * RECUSAR EM VOZ ALTA, e não cair em identidade efêmera. Degradar em silêncio pareceria
   * gentileza e seria o contrário: quem mandou um token adulterado entraria assim mesmo, só que
   * como outra pessoa, e nunca saberia que a identidade dele não foi aceita — nem o dono da conta
   * saberia que alguém tentou. Entrar com um token que não confere é recusado nos DOIS modos em
   * que há verificador. Entrar SEM token depende do modo: permitido no MODO A (servidor sem
   * `SUPABASE_URL`), recusado no MODO B com `CREDENCIAL_AUSENTE` (4005).
   */
  IDENTIDADE_RECUSADA: 4003,
  /**
   * A MESMA identidade permanente já está sentada nesta mesa.
   *
   * Modo de falha que só passou a existir com identidade estável: enquanto o `playerId` era
   * sorteado por conexão, duas conexões jamais colidiam. Com o `sub` fixo, a mesma conta abrindo
   * o jogo em dois aparelhos ocuparia DOIS assentos com um `playerId` só — e o servidor guarda
   * uma conexão ativa por identidade, então o primeiro assento viraria fantasma: ocupado no
   * estado, sem socket que o libere ao sair.
   *
   * Quem quer continuar noutro aparelho tem o caminho certo, que já existe: o `recoveryToken`
   * reabre a MESMA sessão e restaura o MESMO assento. Isto aqui recusa a segunda entrada
   * simultânea, que seria uma pessoa jogando contra si mesma.
   */
  JA_ESTA_NA_MESA: 4004,
  /**
   * O servidor exige credencial e o cliente não apresentou nenhuma.
   *
   * SEPARADO de `IDENTIDADE_RECUSADA` porque as duas pedem frases diferentes. Token que não
   * confere é problema da credencial — "entre de novo" resolve. Token AUSENTE, num servidor que
   * exige, é quase sempre um aplicativo anterior a esta fase, e mandar essa pessoa entrar de
   * novo seria mandá-la repetir um gesto que nunca vai funcionar.
   *
   * Este código só existe no MODO B (servidor com provedor configurado). Enquanto o servidor
   * roda sem `SUPABASE_URL`, entrar sem credencial continua sendo o caminho normal e ninguém
   * jamais vê 4005.
   */
  CREDENCIAL_AUSENTE: 4005,
  // ── MINI-TORNEIO ONLINE (aditivos: o cliente antigo nunca entra numa sala de torneio) ──
  /** O torneio online exige conta verificada — o servidor sem provedor de identidade não o oferece. */
  TORNEIO_EXIGE_CONTA: 4006,
  /** Esta mesa de torneio é de outros participantes. */
  NAO_E_DESTA_MESA: 4007,
  /** Pedido de mesa de torneio sem bilhete válido do coordenador (ver `torneio/mesasDoTorneio.ts`). */
  MESA_DE_TORNEIO_DESCONHECIDA: 4008,
  /** O torneio já começou (o elenco fechou) ou já acabou. */
  TORNEIO_JA_COMECOU: 4009,
  /** O torneio já tem todos os participantes. */
  TORNEIO_CHEIO: 4010,
  /** Limite de capacidade ou de ritmo: torneios demais no servidor, ou criados demais por esta conta. */
  TORNEIO_LIMITE: 4011,
  /** A conta já disputa outro torneio ativo. */
  JA_EM_OUTRO_TORNEIO: 4012,
  /** Código de torneio inexistente ou formato desconhecido. */
  TORNEIO_INVALIDO: 4013,
  /**
   * O participante ficou ausente — ou inativo, com o servidor jogando por ele — além do prazo (5 min)
   * e o torneio seguiu sem ele: o bot assumiu o assento de vez e a volta está fechada. Aditivo: um
   * cliente anterior só mostra a frase genérica. Também vai como `code` de `TORNEIO_RECUSA` /
   * `ACTION_REJECTED` ("TORNEIO_ABANDONADO") a quem estava conectado e foi retirado.
   */
  TORNEIO_ABANDONADO: 4014,
  /** Partida comum: esta conta a abandonou, e um bot ficou com o lugar. Aditivo (cliente anterior: frase genérica). */
  PARTIDA_ABANDONADA: 4015,
  /** Torneio online: o avatar pedido ainda não foi liberado para esta conta (01/12/2026). */
  AVATAR_BLOQUEADO: 4016,
  /**
   * SALA SOLO (08/12/2026) — partida individual ou mini-torneio individual valendo XP na conta. Aditivos: um
   * cliente anterior nunca pede `solo` e não os vê. Ver rooms/solo.ts.
   *   • 4017: este servidor não conduz partida individual na conta (regra 3 de XP desligada, ou sem provedor de
   *     identidade). O cliente volta ao modo "neste aparelho".
   *   • 4018: a conta já tem uma sala solo aberta (outra aba, outro aparelho). Uma por vez.
   *   • 4019: a sala é solo de outra conta: ninguém mais entra, nem com o código.
   */
  SOLO_INDISPONIVEL: 4017,
  SOLO_JA_ABERTO: 4018,
  SOLO_PRIVADO: 4019,
} as const;

/**
 * AUSÊNCIA DE PROPÓSITO (01/12/2026): quem se ausenta de uma sala comum fecha a conexão com este código. Não é
 * mensagem (uma mensagem nova derrubaria o cliente num servidor anterior) e não muda regra nenhuma: continua
 * sendo uma queda, com o lugar reservado. Só deixa o servidor contar à mesa que foi de propósito. Um servidor
 * anterior trata como qualquer queda.
 */
export const FECHAMENTO_POR_AUSENCIA = 4120;
export type Codigo = (typeof CODIGO)[keyof typeof CODIGO];

// ───────────────────────── CLIENTE → SERVIDOR ─────────────────────────

/** Enviado nas opções do `join` (não como mensagem): é o handshake. */
export interface OpcoesDeEntrada {
  protocolVersion: number;
  nick?: string;
  /**
   * Etiqueta do avatar escolhido. O servidor VALIDA contra um conjunto fechado — o cliente não
   * injeta texto livre num campo que todos os outros vão renderizar. Ausente ou inválido vira o
   * padrão. Ver rooms/identidade.ts.
   */
  avatar?: string;
  /**
   * CREDENCIAL DE IDENTIDADE — opcional, e é isso que torna a fase aditiva.
   *
   * Um `access_token` emitido pelo provedor de identidade. O servidor VERIFICA a assinatura
   * contra o JWKS do emissor e deriva o `playerId` do claim `sub`; ele nunca acredita num
   * `playerId` que o cliente tenha declarado.
   *
   * Ausente, depende do MODO do servidor — e o cliente não escolhe o modo:
   *
   *   MODO A (sem `SUPABASE_URL`): o KING se comporta exatamente como antes — identidade efêmera,
   *            sorteada na entrada e morta com a sala. Presente, o token é IGNORADO.
   *   MODO B (com `SUPABASE_URL`): a entrada é RECUSADA com `CREDENCIAL_AUSENTE` (4005). Um
   *            cliente antigo, ou um cliente novo cujo provedor está fora do ar, não entra.
   *
   * É por isso que a ordem de ativação é cliente primeiro, `SUPABASE_URL` no servidor por último.
   */
  accessToken?: string;
  /**
   * O que este cliente SABE MOSTRAR além do conjunto original — hoje só `"coroa"` (Reação da
   * Coroa). Opcional e aditivo: o cliente antigo não manda, e por isso não recebe a coroa (para ele
   * seria som sem balão). Não autoriza nada: quem pode ENVIAR a coroa é decidido pelo banco.
   */
  recursos?: readonly string[];
  /**
   * SALA SOLO (08/12/2026), só na CRIAÇÃO: 1 conta + 3 bots, privada, começa na hora e credita a partida na
   * conta como `individual_v3`. Exige conta verificada e a regra 3 ligada (senão 4017). Só `true` liga; o
   * estado da sala criada traz `solo: true` — um servidor anterior ignora o pedido e o cliente percebe pela
   * ausência do campo.
   */
  solo?: boolean;
}

export interface DefinirPronto {
  ready: boolean;
}

/**
 * O ANFITRIÃO pede um BOT NORMAL num assento vazio, ou o remove antes de começar.
 *
 * Só carrega o assento — nunca "qual bot" nem "que dificuldade". Quem valida que quem pediu é o
 * anfitrião é o SERVIDOR: esconder o botão na interface não é autorização, é decoração.
 */
export interface GerirBot {
  seat: Seat;
}

/**
 * Uma mensagem social. Só a ETIQUETA viaja — nunca texto. Ver rooms/social.ts.
 */
export interface EnviarMensagemSocial {
  messageId: string;
}

/**
 * Trocar o próprio avatar, dentro da sala.
 *
 * O avatar da entrada vem nas `OpcoesDeEntrada`, escolhido na Home — onde ainda não se sabe quem
 * mais está na sala. Esta mensagem é o segundo momento: já dentro do lobby, vendo quem escolheu o
 * quê. Muda o avatar do PRÓPRIO assento e de nenhum outro; o assento sai da sessão, nunca do
 * payload.
 */
export interface DefinirAvatar {
  /** Etiqueta do conjunto fechado `AVATARES`. Nunca imagem, nunca URL. */
  avatar: string;
}

/** Cosmético da sala. Só o anfitrião; o servidor recusa de qualquer outro. */
export interface DefinirTemaDaMesa {
  /** Etiqueta do conjunto fechado `TEMAS_DA_MESA`. Nunca cor, nunca CSS, nunca texto livre. */
  theme: string;
}

export interface ClienteParaServidor {
  CLIENT_SET_READY: DefinirPronto;
  CLIENT_PLAY_CARD: JogarCarta;
  CLIENT_SELECT_TRUMP: EscolherTrunfo;
  CLIENT_READY_NEXT_HAND: ProntoParaProximaMao;
  CLIENT_ADD_BOT: GerirBot;
  CLIENT_REMOVE_BOT: GerirBot;
  CLIENT_SOCIAL_MESSAGE: EnviarMensagemSocial;
  CLIENT_SET_TABLE_THEME: DefinirTemaDaMesa;
  CLIENT_SET_AVATAR: DefinirAvatar;
  /**
   * ABANDONO CONFIRMADO PELA PESSOA (01/12/2026), logo antes da saída consentida. Sem ele, sair com a partida em
   * curso NÃO é abandono: pode ser um cliente anterior, que sai sem perguntar, ou uma tela que fechou cedo.
   * SÓ PODE SER ENVIADA se o estado da sala trouxer `abandonoExplicito`: um servidor anterior derrubaria a
   * conexão. É por isso que esta mensagem não precisou de uma versão nova do protocolo.
   */
  CLIENT_ABANDON: Record<string, never>;
}

// ───────────────────────── SERVIDOR → CLIENTE ─────────────────────────

/**
 * Identidade da conexão + assento atribuído. `playerId` e `sessionToken` já existem como TIPO para
 * que a Fase de reconexão não precise mudar o envelope — mas nesta fase são apenas identificadores
 * opacos gerados por conexão. **Não há conta, perfil nem XP.**
 */
export interface BoasVindas {
  protocolVersion: number;
  /** O código que se compartilha para os outros entrarem. É o próprio `roomId`. */
  roomCode: string;
  roomId: string;
  you: {
    playerId: string;
    sessionToken: string;
    seat: Seat;
    /**
     * CREDENCIAL DE RETORNO — `roomCode:token`. Guardar no cliente e reapresentar após uma queda
     * para recuperar **o mesmo assento**. É segredo do dono: nunca é difundida nem entra no
     * estado sincronizado. Quem a tem, é o jogador.
     */
    recoveryToken: string;
    /**
     * A identidade deste jogador SOBREVIVE a esta sala?
     *
     * Vai no fio porque o cliente não consegue descobrir sozinho. Ele sabe se MANDOU credencial;
     * não sabe se o servidor a ACEITOU — um servidor ainda sem provedor configurado ignora o
     * token e segue com identidade efêmera, sem erro nenhum. Sem este campo, o cliente acharia
     * que está permanente enquanto o servidor o trata como convidado de uma sala só, e a
     * divergência só apareceria quando houvesse progresso para perder.
     *
     * Campo NOVO em mensagem servidor→cliente: um cliente antigo simplesmente o ignora, então
     * não é quebra de protocolo e `PROTOCOL_VERSION` não sobe por causa dele.
     */
    identidadePermanente: boolean;
  };
}

export interface EventoDeJogador {
  seat: Seat;
  playerId: string;
  nick: string;
}

/** Alguém caiu ou voltou. A Mesa usa isto para esmaecer/reacender o avatar — sem texto técnico. */
export interface ConexaoDeJogador {
  seat: Seat;
  connected: boolean;
}

export interface Falha {
  code: Codigo;
  message: string;
}

/**
 * Alguém mandou uma mensagem. Evento pontual e efêmero: não entra no `Schema`, não sobrevive ao
 * reconnect e não vira histórico. Quem chegou depois não vê o que foi dito — como numa mesa.
 */
export interface MensagemSocialDifundida {
  seat: Seat;
  messageId: string;
  /** Por quantos ms o balão deve ficar. Vem do servidor para as quatro telas concordarem. */
  duracaoMs: number;
}

export interface ServidorParaCliente {
  SERVER_WELCOME: BoasVindas;
  PLAYER_JOINED: EventoDeJogador;
  PLAYER_LEFT: EventoDeJogador;
  SERVER_ERROR: Falha;
  STATE_UPDATE: AtualizacaoDeEstado;
  ACTION_REJECTED: AcaoRecusada;
  READY_STATE: EstadoDeConsenso;
  PLAYER_CONNECTION: ConexaoDeJogador;
  /** Só nas salas comuns, com a partida em curso (o torneio tem `TORNEIO_PRESENCA`). `restaMs` é sempre `null`. */
  PLAYER_PRESENCE: PresencaNaMesa;
  TURN_CLOCK: RelogioDaDecisao;
  AUTO_ACTION: AcaoAutomatica;
  SOCIAL_MESSAGE: MensagemSocialDifundida;
}

export type MensagemDoCliente = keyof ClienteParaServidor;
export type MensagemDoServidor = keyof ServidorParaCliente;

// ───────────────────────── envio tipado ─────────────────────────
//
// O estado PÚBLICO da sala não viaja por aqui: o Colyseus sincroniza o `Schema` da Room sozinho.
// Estas mensagens são os EVENTOS pontuais (entrou, saiu, recusado) que a apresentação precisa
// para som e animação — o `Schema` diz "como está", as mensagens dizem "o que acabou de mudar".

/** Alvo mínimo de envio — evita acoplar o protocolo ao tipo `Client` do framework. */
export interface AlvoDeEnvio {
  send(type: string, message?: unknown): void;
}

/** Alvo mínimo de difusão. `opcoes` é repassado ao framework (ex.: `{ except: client }`). */
export interface AlvoDeDifusao {
  broadcast(type: string, message?: unknown, options?: unknown): void;
}

export function enviar<T extends MensagemDoServidor>(
  alvo: AlvoDeEnvio,
  tipo: T,
  payload: ServidorParaCliente[T],
): void {
  alvo.send(tipo, payload);
}

export function difundir<T extends MensagemDoServidor>(
  alvo: AlvoDeDifusao,
  tipo: T,
  payload: ServidorParaCliente[T],
  opcoes?: unknown,
): void {
  alvo.broadcast(tipo, payload, opcoes);
}

// ══════════════════════ FASE 3 — GAMEPLAY ══════════════════════
//
// O cliente envia INTENÇÃO, nunca estado. Repare no que NÃO existe nestes payloads: `seat`,
// `score`, `turn`, `winner`, `legalCards`, `stateVersion` autoritativa. O assento sai da sessão
// no servidor; todo o resto é calculado pelo motor.

/** Campos comuns a toda intenção de gameplay. */
export interface IntencaoBase {
  /** Identificador único da ação, gerado pelo cliente. Base da idempotência. */
  actionId: string;
  /** Opcional: a versão sobre a qual o cliente acredita estar agindo. */
  expectedStateVersion?: number;
}

export interface JogarCarta extends IntencaoBase {
  /** `cardId(carta)` do motor — `"${rank}-${suit}"`. Nunca o objeto carta. */
  cardId: string;
}

export interface EscolherTrunfo extends IntencaoBase {
  trump: Trump;
}

/** "Estou pronto para a próxima mão." Só o consenso dos quatro avança a partida. */
export interface ProntoParaProximaMao extends IntencaoBase {
  /**
   * `false` DESFAZ o pedido da próxima mão. Ausente vale `true`, que é como todo cliente antigo
   * se comporta — o campo é aditivo e não quebra nenhuma versão já publicada.
   *
   * Desfazer só vale enquanto a transição não foi consumada. Depois que a mão virou, não há o
   * que desfazer: o servidor recusa, e é ele quem sabe, não a tela.
   */
  ready?: boolean;
}

/** Quem já pediu a próxima mão. O Placar entre-mãos usa isto para dizer "aguardando Bia…". */
export interface EstadoDeConsenso {
  handNumber: number;
  ready: Seat[];
}

/**
 * Estado da sala. `lobby` = ninguém recebeu carta ainda; `playing` = partida em curso;
 * `finished` = as 10 mãos acabaram.
 */
export type StatusDaSala = "lobby" | "playing" | "finished";

/** Por que o estado mudou. É dica de apresentação — o estado autoritativo é a `view`. */
export type Causa = "MATCH_STARTED" | "CARD_PLAYED" | "TRUMP_SELECTED" | "HAND_ADVANCED" | "RESYNC" | "RECONNECTED";

export interface AtualizacaoDeEstado {
  matchId: string;
  stateVersion: number;
  /** Visão redigida DESTE assento — cada cliente recebe a sua. */
  view: PlayerView;
  cause: Causa;
}

export interface AcaoRecusada {
  actionId: string;
  code: string;
  message: string;
  /** Versão corrente, para o cliente se realinhar sem pedir resync. */
  stateVersion: number;
}

// ══════════════════════ FASE 7 — RELÓGIO E ASSISTÊNCIA ══════════════════════

/** O que a partida está esperando agora. */
export type TipoDeDecisao = "PLAY" | "TRUMP" | "READY";

export type FaseDoRelogio = "NORMAL" | "WARNING" | "CRITICAL";

/**
 * Relógio autoritativo. Enviado no início da decisão e a cada mudança de fase — **não** a cada
 * segundo: um tique por segundo seria banda desperdiçada e ainda assim aproximado. O cliente
 * conta localmente entre as mensagens, e o servidor o realinha em cada transição.
 *
 * `restanteMs` em vez de instante absoluto: assim não é preciso sincronizar relógios, e a
 * mensagem continua correta para quem acabou de reconectar.
 */
export interface RelogioDaDecisao {
  tipo: TipoDeDecisao;
  /** De quem é a decisão. `null` em READY, que é de todos. */
  seat: Seat | null;
  fase: FaseDoRelogio;
  restanteMs: number;
}

/** O servidor agiu por um assento. É o que a Mesa usa para dizer "jogou automaticamente". */
export interface AcaoAutomatica {
  seat: Seat;
  tipo: TipoDeDecisao;
  /** O assento está em assistência contínua (jogador ausente), não só um estouro isolado. */
  assistido: boolean;
}

// ═══════════════════════════════ MINI-TORNEIO ONLINE (sala `torneio`) ═══════════════════════════════
//
// Protocolo PRÓPRIO da sala do torneio, aditivo: nenhuma mensagem da mesa muda, e o cliente antigo
// nunca entra numa sala de torneio. As partidas do torneio acontecem em KingRooms comuns (mesmo
// protocolo de sempre), abertas pelo coordenador e anunciadas por `TORNEIO_SUA_MESA`.
//
// O estado sincronizado da sala (participantes, mesas, fase) NÃO traz conta de ninguém: cada
// participante aparece pelo índice na chave. Quem é "você" chega só para você, em `TORNEIO_VOCE`.

export type FormatoDoTorneio = "mini16" | "copa32";
export type StatusDoTorneioPublico = "lobby" | "andamento" | "encerrado" | "interrompido";

/** Opções de criação/entrada na sala do torneio. */
export interface OpcoesDoTorneio {
  protocolVersion: number;
  accessToken?: string;
  nick?: string;
  avatar?: string;
  /** Só na criação. */
  formato?: FormatoDoTorneio;
  /**
   * Só na criação (08/12/2026): MINI-TORNEIO INDIVIDUAL valendo XP na conta — 1 conta + bots no resto da
   * chave, privado, começa na hora. Mesmas exigências e recusas da sala solo (4017/4018/4019).
   */
  solo?: boolean;
}

export interface DefinirConfirmacao {
  confirmado: boolean;
}

export interface ClienteParaServidorTorneio {
  TORNEIO_AVATAR: DefinirAvatar;
  TORNEIO_CONFIRMAR: DefinirConfirmacao;
  TORNEIO_INICIAR: Record<string, never>;
  /** A toalha das mesas do torneio: só o anfitrião, só no lobby, só a que ele liberou (conferido no servidor). */
  TORNEIO_TOALHA: DefinirTemaDaMesa;
  TORNEIO_SAIR: Record<string, never>;
  /** Intervalo entre fases: "Estou pronto" (só humanos elegíveis da fase seguinte). */
  TORNEIO_PRONTO: Record<string, never>;
  /** Saída TEMPORÁRIA: o bot joga por você até você voltar, dentro do prazo de 5 min (servidor). */
  TORNEIO_AUSENTAR: Record<string, never>;
  /** Saída DEFINITIVA, já confirmada na tela: o bot assume de vez, sem volta. */
  TORNEIO_ABANDONAR: Record<string, never>;
}

export interface VoceNoTorneio {
  /** No lobby, o número de inscrição; com o torneio iniciado, o id na chave. */
  participanteId: number;
  anfitriao: boolean;
  /** Credencial de reconexão rápida desta sala (`roomId:token`). */
  recoveryToken: string;
  /**
   * O id do torneio, para a pessoa ler o PRÓPRIO crédito de XP (RLS). Aditivo e opcional (protocolo 3):
   * só vem para participante do elenco, depois do início e com a política de XP LIGADA. Ausente, a
   * tela não faz consulta nenhuma nem mostra XP de torneio.
   */
  torneioId?: string;
}

export interface SuaMesa {
  mesaId: string;
  fase: number;
  /** O código (roomId) da KingRoom desta mesa. Entrar exige a MESMA conta. */
  codigo: string;
}

export interface RecusaDoTorneio {
  code: string;
  message: string;
}

/**
 * O PRAZO DE VOLTA desta conta, calculado pelo SERVIDOR (relógio e marcas dele). `restaMs: null` =
 * nenhum contador correndo. O cliente conta para baixo a partir do instante em que recebeu — nunca
 * pelo relógio do aparelho — e o servidor reenvia a cada ronda.
 */
export interface PrazoDeVoltaNoTorneio {
  restaMs: number | null;
  motivo: "ausencia" | "inatividade" | null;
}

/** O intervalo entre fases: quanto falta (servidor) para as mesas da fase `fase` abrirem sozinhas. */
export interface IntervaloDoTorneio {
  fase: number;
  restaMs: number;
}

/** Confirmação da saída definitiva: a conta não volta a este torneio. */
export interface SaidaDoTorneio {
  message: string;
}

/**
 * O que aconteceu com OUTRA pessoa da sua mesa (aditivo, só para os humanos dela):
 *   "ausente" = ausentou-se de propósito · "caiu" = perdeu a conexão · "voltou" = está jogando de novo ·
 *   no torneio: "prazo" = o prazo dela acabou · "abandonou" = saiu de vez por escolha ·
 *   na sala comum: "substituido" = abandonou a partida, e um bot JÁ ficou com o lugar dela.
 * É só uma notícia: não muda prazo, vez nem assento, e nunca é reenviada. `restaMs` (servidor) só em "ausente" e "caiu".
 */
export type TipoDePresenca = "ausente" | "caiu" | "voltou" | "prazo" | "abandonou" | "substituido";
export interface PresencaNaMesa {
  tipo: TipoDePresenca;
  /** O apelido, já público na mesa ou na chave. */
  nome: string;
  /** Só na sala comum, onde dois apelidos podem ser iguais: é o assento que diz quem é. */
  seat?: Seat;
  restaMs: number | null;
}

export interface ServidorParaClienteTorneio {
  TORNEIO_PRESENCA: PresencaNaMesa;
  TORNEIO_VOCE: VoceNoTorneio;
  TORNEIO_SUA_MESA: SuaMesa;
  TORNEIO_RECUSA: RecusaDoTorneio;
  TORNEIO_PRAZO: PrazoDeVoltaNoTorneio;
  TORNEIO_INTERVALO: IntervaloDoTorneio;
  TORNEIO_SAIU: SaidaDoTorneio;
}
