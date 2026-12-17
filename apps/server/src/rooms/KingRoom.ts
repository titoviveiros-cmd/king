// KingRoom — a sala autoritativa: lobby (Fase 2) + partida real governada pelo motor (Fase 3).
//
// ═══════════════════ A REGRA DE SEGURANÇA CENTRAL DESTE ARQUIVO ═══════════════════
//
// O Colyseus sincroniza automaticamente — e SÓ — o que estiver dentro do `Schema` passado a
// `setState()`. Qualquer outro campo da classe é um campo TypeScript comum: fica no processo do
// servidor e **nunca** é serializado para ninguém.
//
// Por isso a separação é física, não disciplinar:
//
//   this.state      → EstadoPublicoDaSala (Schema) → sincronizado: roomId, assentos, ready
//   this.autoridade → MatchState lá dentro         → campo privado comum: NUNCA sai daqui
//
// O `MatchState` carrega as mãos completas (as cartas vêm de `match/baralho.ts`, uma mão por vez
// — ver `playerView.ts`). Ele não pode estar dentro de um `Schema` em hipótese alguma. A ÚNICA
// saída de estado é `autoridade.visaoDe(seat)` → `redactFor`, enviada individualmente a cada
// cliente. Nunca há broadcast de uma visão comum.
//
// A Room é transporte e fan-out; a validação vive em `match/autoridade.ts`, pura e sem Colyseus;
// e a REGRA vive só em `@king/engine`. Nada de KING é reimplementado aqui.
import { randomUUID } from "node:crypto";
import { ClientState, CloseCode, Room, ServerError, generateId, type Client } from "colyseus";
import { liberarCodigo, reservarCodigo } from "./codigos.js";
import {
  AVATAR_PADRAO, AVATARES, NIVEL_DO_AVATAR, TEMA_PADRAO, TEMAS_DA_MESA, TEMAS_LIVRES, avatarDeBot, avatarLivre, avatarValido,
  nomeDeBotLivre, temaValido, type Avatar,
} from "./identidade.js";
import { AvataresDaSala } from "./avataresDaConta.js";
import { DURACAO_MS, REACAO_DA_COROA, RitmoSocial, ehReacao, ehReacaoLivre, mensagemValida } from "./social.js";
import { cosmeticosEmUso } from "../progresso/cosmeticos.js";
import { ArraySchema, schema } from "@colyseus/schema";
import { TOTAL_HANDS, fatosDoEstado, rankings, type Seat } from "@king/engine";
import { retirarMesa, type ConfigDaMesaDoTorneio } from "../torneio/mesasDoTorneio.js";
import { AutoridadeDaPartida, actionIdValido, type Resultado } from "../match/autoridade.js";
import { protegerEntrada, registrarErroContido } from "./contencao.js";
import { TEMPOS } from "../match/tempos.js";
import {
  espelhoVazio, pausaDaLeitura, publicarNoEspelho, respiroDaLeitura, saltarEspelho, type EspelhoDaFila,
} from "../match/pausaDaVaza.js";
import { placarLiberadoEm } from "../match/pisoDoPlacar.js";
import { IdentidadeRecusada, verificadorEmUso, type IdentidadeVerificada } from "../auth/identidade.js";
import { progressoEmUso } from "../progresso/servico.js";
import { esquecerSala, registrarSala } from "../progresso/salasVivas.js";
import { liberarSolo, reservarSolo, soloDisponivel } from "./solo.js";
import { participou, type AssentoAoFim } from "../progresso/resultado.js";
import { capturadorDoRei } from "../progresso/capturaDoRei.js";
import type { Posicao } from "../progresso/tipos.js";
import {
  FECHAMENTO_POR_AUSENCIA, type TipoDePresenca,
  CODIGO, PROTOCOL_VERSION, difundir, enviar,
  type Causa, type DefinirAvatar, type DefinirPronto, type DefinirTemaDaMesa, type EnviarMensagemSocial,
  type EscolherTrunfo,
  type FaseDoRelogio, type GerirBot, type JogarCarta, type OpcoesDeEntrada, type ProntoParaProximaMao,
  type StatusDaSala, type TipoDeDecisao,
} from "../protocol/index.js";

/** KING é sempre 4 assentos. Não é configurável — é regra do jogo. */
export const ASSENTOS = 4;

/**
 * Mínimo de HUMANOS numa mesa multiplayer privada.
 *
 * A mesa tem sempre 4 assentos, mas não exige 4 pessoas: bots completam. O piso é DOIS — com um
 * humano só, a sala privada não seria multiplayer, seria o modo local com passos extras. Quem
 * quer jogar sozinho contra bots usa "Jogar agora", que não passa por servidor nenhum.
 *
 * EXCEÇÃO EXPLÍCITA (08/12/2026): a SALA SOLO (`solo: true` na criação, só com conta verificada e a regra 3 de
 * XP ligada) é a partida individual valendo XP na conta — a dona + 3 bots. Ver rooms/solo.ts.
 */
export const MIN_HUMANOS = 2;

/**
 * Com que nome o SERVIDOR assina as ações que ele mesmo decide por um assento. A autoridade usa esse
 * nome só para reconhecer ação repetida. É separado do nome do jogador, que escolhe os próprios
 * `actionId`: nenhuma ação dele pode passar por uma do servidor. `:` não existe em conta nem em
 * identificador sorteado.
 */
const assinaturaDoServidor = (playerId: string): string => `servidor:${playerId}`;

/** Quantas vezes seguidas a sala tenta de novo depois de um erro dela mesma, e a espera entre elas. */
export const NOVAS_TENTATIVAS = Object.freeze({ vezes: 5, esperaMs: 1_000 });

/** Prefixo do identificador sintético de um assento de bot. Nunca colide com `generateId()`. */
const PREFIXO_BOT = "bot:";

/**
 * A dificuldade do bot. Só existe NORMAL, e é o que foi validado em partida humana completa.
 *
 * O tipo existe agora, com um valor só, porque acrescentar `"facil" | "dificil"` depois é
 * mudar uma linha — enquanto trocar um campo booleano por um enum quando já há salas no ar é
 * mudança de protocolo. Custa nada hoje e evita uma migração amanhã. **Nenhum algoritmo de
 * dificuldade foi escrito**: o Bot Normal segue exatamente como estava.
 */
export type DificuldadeDoBot = "normal";
export const DIFICULDADE_PADRAO: DificuldadeDoBot = "normal";

/**
 * Um assento, do ponto de vista PÚBLICO. Nada aqui é secreto: quem está sentado, com que apelido,
 * conectado e pronto. É o que o lobby precisa desenhar — e é o teto do que a sala sincroniza.
 */
export const AssentoPublico = schema({
  seat: "number",
  playerId: "string",
  nick: "string",
  connected: "boolean",
  ready: "boolean",
  /** O servidor está agindo por este assento? Informação pública — a Mesa precisa mostrar. */
  assisted: "boolean",
  /** Assento ocupado por BOT NORMAL. Público: o lobby e a Mesa mostram quem é bot. */
  bot: "boolean",
  /** Anfitrião da sala — o único que adiciona e remove bots. */
  host: "boolean",
  /**
   * Avatar do participante. Público de propósito: é identidade, e identidade tem de ser a MESMA
   * em todos os aparelhos. Sempre um valor do conjunto fechado, nunca texto livre do cliente.
   */
  avatar: "string",
  /**
   * COSMÉTICOS (Entrega B). Público porque é para os quatro verem — e quem preenche é SÓ o servidor,
   * com o que o BANCO devolveu para a identidade verificada (`progresso/cosmeticos.ts`). O cliente
   * não tem mensagem para escrever aqui.
   *
   * Campos NOVOS no estado, e não mensagem nova: o estado chega por reflexão e o cliente antigo lê
   * só os campos que conhece (`lerEstadoDaSala`), então isto não sobe `PROTOCOL_VERSION`.
   */
  moldura: "boolean",
  /** A Reação da Coroa está liberada para este assento (equipada e com nível, segundo o banco). */
  coroa: "boolean",
  /**
   * ENTREGA C. A moldura escolhida (`real`, `rubi`, `onix`, `diamante`, `esmeralda`) ou `""`; e as
   * reações de NÍVEL liberadas, separadas por vírgula, na ordem do catálogo. `moldura`/`coroa` acima
   * continuam valendo para o cliente da Entrega B (que só conhece a Moldura Real e a coroa).
   */
  estiloMoldura: "string",
  reacoes: "string",
}, "AssentoPublico");
export type AssentoPublico = InstanceType<typeof AssentoPublico>;

/**
 * Estado PÚBLICO da sala — o único objeto que o Colyseus sincroniza.
 * Contém exclusivamente informação de lobby. Sem `MatchState`, sem mãos, sem baralho, sem semente.
 */
export const EstadoPublicoDaSala = schema({
  protocolVersion: "number",
  /** Código curto de compartilhamento — é também o `roomId`. */
  roomCode: "string",
  roomId: "string",
  /** lobby | playing | finished. Vagas são derivadas de `seats` — não duplico estado. */
  status: "string",
  /**
   * Cosmético da mesa, escolhido pelo ANFITRIÃO e válido para a sala inteira.
   *
   * Está no estado sincronizado, e não no cliente, por uma razão de produto: todo mundo joga na
   * MESMA mesa. Se cada aparelho guardasse a própria preferência, duas pessoas na mesma partida
   * veriam mesas diferentes, e a mesa deixaria de ser um lugar comum.
   */
  tableTheme: "string",
  seats: [AssentoPublico],
  /** Este servidor entende `CLIENT_ABANDON`. Ausente = servidor anterior, que derrubaria quem a enviasse. */
  abandonoExplicito: "boolean",
  /**
   * SALA SOLO (08/12/2026): partida individual conduzida pelo servidor, valendo XP na conta. Só a sala solo o
   * preenche (`true`); nas outras fica ausente, e o estado delas é o de sempre. Um servidor anterior ignora o
   * pedido de solo e cria uma sala comum: o cliente percebe pela ausência deste campo e volta ao local.
   */
  solo: "boolean",
}, "EstadoPublicoDaSala");
export type EstadoPublicoDaSala = InstanceType<typeof EstadoPublicoDaSala>;

/**
 * Dados por conexão. Ficam em `client.userData`, que o Colyseus documenta como **não
 * sincronizado** com o cliente — é memória do servidor sobre aquela conexão.
 */
export interface DadosDaConexao {
  playerId: string;
  sessionToken: string;
  seat: Seat;
  /**
   * O `playerId` acima veio de uma credencial verificada, ou foi sorteado para esta sala?
   *
   * Os dois são identificadores válidos e o jogo trata os dois igual — a diferença é o que
   * SOBREVIVE. O permanente é o mesmo em outra sala, outro dia, outro aparelho; o sorteado morre
   * com a sala. Guardar a distinção aqui é o que vai permitir, quando o progresso existir, saber
   * de quem gravar e de quem não há o que gravar.
   */
  identidadePermanente: boolean;
}

type ClienteDoKing = Client<{ userData: DadosDaConexao }>;

/**
 * Lê `client.auth` como identidade — ou como ausência dela.
 *
 * `onAuth` devolve `true` quando aprova sem saber de quem se trata, e um objeto quando sabe. Ler
 * pela FORMA (tem `playerId`?), e não pela verdade do valor, é o que impede o `true` de virar
 * uma identidade vazia com `playerId` indefinido.
 */
function identidadeDe(auth: unknown): IdentidadeVerificada | null {
  if (!auth || typeof auth !== "object") return null;
  const c = auth as Partial<IdentidadeVerificada>;
  return typeof c.playerId === "string" && c.playerId !== "" ? (c as IdentidadeVerificada) : null;
}

const ASSENTO_VAZIO = "";
/** De quanto em quanto tempo se confere se uma volta já foi confirmada. Só atrasa o aviso "retornou". */
const ESPERA_DA_CONFIRMACAO_MS = 50;
/**
 * O avatar de quem ainda não escolheu.
 *
 * String vazia porque é a ausência de escolha, e não uma escolha a mais: qualquer etiqueta real
 * aqui apareceria na tela como um bicho selecionado, que é exatamente a mentira que se quer
 * evitar. O cliente reconhece o vazio e desenha um estado neutro.
 */
const AVATAR_PENDENTE = "";

export class KingRoom extends Room<{
  state: EstadoPublicoDaSala;
  client: ClienteDoKing;
}> {
  /** O 5º cliente é recusado pelo próprio matchmaking do framework. */
  maxClients = ASSENTOS;

  /**
   * SERVER-ONLY. Guarda o `MatchState` autoritativo (mãos completas) num campo privado
   * de classe — **fora** do `Schema`, portanto jamais sincronizado. A única saída de estado é
   * `visaoDe(seat)`, que passa por `redactFor`.
   * NUNCA mover para dentro de um `Schema`.
   */
  private autoridade = new AutoridadeDaPartida();

  /**
   * SERVER-ONLY. Sessão lógica por conexão, guardada FORA do `Schema`.
   *
   * O `sessionId` do socket não é identidade: uma queda produz socket novo. A identidade estável
   * é o `playerId`, e o vínculo é reconstruído no retorno através do `recoveryToken`. Este mapa
   * é o que permite devolver o MESMO assento a quem volta.
   */
  #sessoes = new Map<string, DadosDaConexao>();

  /**
   * UMA identidade, UMA conexão ativa.
   *
   * O framework aceita reconectar com a credencial mesmo que o socket anterior ainda esteja de pé
   * — e não derruba o antigo. Sem esta trava, dois sockets representariam o mesmo assento.
   * A política é "a conexão nova vence": ao voltar, o socket anterior é encerrado, e qualquer
   * evento vindo dele passa a ser ignorado (ver a guarda em `onDrop`/`onLeave`).
   */
  #conexaoAtiva = new Map<string, ClienteDoKing>();

  /**
   * O ELENCO DA PARTIDA, congelado no início: quem ocupa cada assento, se é bot e se a identidade
   * é permanente. É deste retrato — e não de quem estiver conectado no fim — que o crédito de
   * progresso nasce. Durante a partida o assento não muda de dono (decisão D1), mas o retrato
   * deixa isso explícito em vez de depender dessa regra.
   */
  #elenco: { playerId: string; bot: boolean; permanente: boolean }[] = [];
  #iniciadaEm: Date | null = null;
  /**
   * PARTICIPAÇÃO, contada só em JOGADAS DE CARTA. `#jogadas` conta toda carta que saiu do assento;
   * `#jogadasProprias`, só as que o PRÓPRIO humano enviou. Assistência e estouro de prazo contam
   * no total e não nas próprias. Escolha de trunfo não entra em nenhum dos dois.
   */
  #jogadas = [0, 0, 0, 0];
  #jogadasProprias = [0, 0, 0, 0];

  /**
   * RELÓGIO AUTORITATIVO. O servidor é a única fonte de tempo; o cliente só representa.
   *
   * `#pendencia` descreve a decisão que a partida está esperando AGORA. Todo timer agendado
   * carrega o `id` e a `versao` do momento do agendamento — se qualquer um dos dois mudar, o
   * callback é inerte. É assim que timer velho nunca age sobre estado novo.
   */
  #pendencia: {
    id: number; tipo: TipoDeDecisao; seat: Seat | null; versao: number; deadlineEm: number;
  } | null = null;
  #timers: { clear(): void }[] = [];
  #decisaoSeq = 0;
  /** Quando a mão corrente terminou — origem dos prazos de auto-ready. */
  #maoTerminouEm = 0;
  /**
   * Quando a vaza que ENCERROU a mão entra na mesa dos clientes (espelho da fila). Origem do piso
   * do Placar da mão do Rei (`placarLiberadoEm`). Gravado UMA vez, na publicação que fecha a mão;
   * reconexão e ressincronização não o mexem — a cena do Rei não recomeça e o piso não reinicia.
   */
  #vazaFinalEntraEm = 0;

  /**
   * ══ A APRESENTAÇÃO DA VAZA QUE FECHOU ══
   *
   * Quando uma vaza fecha, a mesa PARA para todo mundo ler o que aconteceu — 1150ms numa vaza
   * comum, 5700ms no Rei de Copas (que encerra a mão 5: depois dela vem o Placar, não uma vez).
   * O servidor não para junto, e é isso que estava certo: parar somaria espera sobre uma espera
   * que o jogador já vê.
   *
   * O que estava errado era COBRAR esse tempo do próximo jogador. O prazo dele começava com a
   * mesa parada, e ele recebia 23s de um prazo de 25s sem ter feito nada.
   *
   * Estes campos são o ESPELHO da fila do cliente (`publicarNoEspelho`): o que ainda está
   * represado, quando a última atualização entrou na mesa e até quando a mesa fica parada lendo a
   * vaza que fechou — com o colapso incluído. A decisão aberta por uma publicação só fica visível
   * quando ela entra; é esse instante, e não o do servidor, que o prazo do humano precisa respeitar.
   *
   * Substituem a conta "fechamento + pausa + represadas × passo", reprovada pela medição no
   * navegador real: inflava até +523ms e deixava o líder erodir até −329ms.
   */
  #espelhoDaFila: EspelhoDaFila = espelhoVazio();
  /** Quando a última publicação fica visível nos clientes. */
  #visivelEm: number | null = null;
  /** Quantas vazas o motor já fechou nesta mão. A SUBIDA é o gatilho. */
  #vazasFechadas = 0;
  /** Quando a mão corrente COMEÇOU, e qual é ela — origem do respiro da última mão. */
  #maoComecouEm = 0;
  #maoEmCurso = 0;
  /**
   * SERVER-ONLY. O último assento cujas cartas cada identidade viu, e em que mão. Numa mesma mão, quem
   * já viu as cartas de um assento não senta em outro (ver `#assentoPermitido`).
   */
  #ultimaVisao = new Map<string, { seat: Seat; mao: number }>();
  /** Erros seguidos da própria sala (distribuição ou relógio). Uma publicação bem-sucedida zera. */
  #errosSeguidos = 0;
  /** A nova tentativa agendada: uma por vez. Enquanto existe, ninguém tenta por fora nem conta outro erro. */
  #novaTentativa: { clear(): void } | null = null;
  /** A última versão que chegou inteira aos jogadores. Atrás da autoridade = uma publicação falhou no meio. */
  #versaoPublicada = 0;
  /** Assentos que ficaram VAGOS com a partida em curso e já deixaram um prazo vencer (ver `#assistido`). */
  #vagosAssistidos = new Set<Seat>();
  /** Numera os prontos automáticos: cada um é uma ação nova, mesmo depois de a pessoa desfazer o anterior. */
  #prontosAutomaticos = 0;
  /** Sala sem nenhuma conexão viva: se ninguém voltar, ela morre. */
  #timerOrfa: { clear(): void } | null = null;
  /** A sala está sendo desfeita: os fechamentos que vêm daí não são abandono nem notícia. */
  #encerrando = false;
  /** As conexões que pediram o abandono. É da CONEXÃO: se ela cair antes de sair, o pedido morre com ela. */
  #pediuAbandono = new WeakSet<ClienteDoKing>();
  /** Quem está fora com a credencial ainda valendo (a espera do framework), por conta. `assumida`: voltou pelo código. */
  #reservas = new Map<string, { espera: ReturnType<Room["allowReconnection"]>; assumida: boolean }>();
  /** Os avatares bloqueados que cada conta liberou, pelo banco (01/12/2026). */
  readonly #avatares = new AvataresDaSala();
  /** Quantas escolhas de avatar cada conta já mandou: só a mais nova vale depois de esperar o banco. */
  readonly #pedidoDeAvatar = new Map<string, number>();
  /** SERVER-ONLY. Quem abandonou ESTA partida: um bot ficou com o lugar, e a conta não entra mais nela. */
  #abandonaram = new Set<string>();
  /** Quem está fora e já virou notícia na mesa (só a volta dessas pessoas é contada), e as quedas a contar. */
  #foraDaMesa = new Set<string>();
  #quedasAContar = new Map<string, { clear(): void }>();

  /**
   * ANFITRIÃO — o `playerId` de quem manda nos bots. É o primeiro humano a entrar.
   *
   * Ele NÃO tem autoridade sobre a partida: não inicia, não decide regra, não escolhe cartas.
   * A única coisa que lhe pertence é a composição da mesa antes do começo, e mesmo isso o
   * servidor confere a cada pedido.
   */
  #host: string | null = null;
  /** Ritmo das mensagens sociais, por assento. Conferido AQUI — no cliente seria sugestão. */
  readonly #ritmoSocial = new RitmoSocial();
  /**
   * AS REAÇÕES: a mão em que cada assento já usou CADA uma (chave `assento:reação`). Um teto PRÓPRIO,
   * de uma por mão por reação, por cima do ritmo geral — a reação especial não vira a frase de todo lance.
   */
  readonly #reacaoNaMao = new Map<string, number>();
  /**
   * O que cada sessão SABE MOSTRAR (o que declarou em `recursos` ao entrar). O cliente antigo — inclusive
   * o que vai dentro do Android 0.1.1 — toca o som social para qualquer SOCIAL_MESSAGE e só desenha frases
   * que conhece: receber uma reação nova seria som sem balão. Para ele a reação simplesmente não é
   * enviada. Por `sessionId`, que a reconexão preserva.
   */
  readonly #mostra = new Map<string, ReadonlySet<string>>();
  /**
   * A TOALHA COMO COSMÉTICO: as toalhas que o anfitrião ATUAL liberou, pelo banco
   * (`toalhas_do_anfitriao`). As livres (`TEMAS_LIVRES`) valem sempre, sem banco. Quem passa a ser
   * anfitrião começa sem nenhuma além das livres até o banco responder.
   */
  #toalhasDoAnfitriao = new Set<string>();
  /**
   * O anfitrião já escolheu a mesa nesta sala? Até a primeira escolha, a sala usa a toalha que ele
   * EQUIPOU na vitrine — é assim que a toalha "vai com ele". Depois, a escolha da sala manda.
   */
  #mesaEscolhida = false;

  /**
   * ══ MESA DE TORNEIO ONLINE ══
   *
   * `null` numa sala comum — e aí NADA abaixo muda de comportamento. Preenchido só pelo coordenador
   * do torneio, pelo balcão de bilhetes de uso único (`torneio/mesasDoTorneio.ts`): nunca por opção
   * de cliente. Numa mesa de torneio:
   *   • os quatro assentos já nascem com dono — humanos do torneio e bots —, e só a CONTA dona do
   *     assento senta nele (mais ninguém, nem com o código da sala);
   *   • as cartas são do servidor, como em toda partida, e a partida começa quando os humanos
   *     chegam — ou, passado `chegadaNaMesaDoTorneio`, assim mesmo, com o ausente assistido;
   *   • queda nunca libera assento, e a sala não morre órfã: a partida vai até o fim;
   *   • o fim NÃO vai ao progresso (torneio online não gera XP nesta entrega): vai ao coordenador,
   *     com os fatos do motor, uma única vez.
   */
  #torneio: ConfigDaMesaDoTorneio | null = null;
  /** Pedido de mesa de torneio sem bilhete válido: a sala existe só para recusar e sumir. */
  #mesaForjada = false;
  #resultadoReportado = false;
  #timerDeChegada: { clear(): void } | null = null;

  /**
   * ══ SALA SOLO (08/12/2026) ══ — ver rooms/solo.ts. Partida individual conduzida pelo servidor: a conta que
   * criou + 3 bots, privada, começa assim que ela senta. Cartas, prazos, assistência e abandono são os de
   * sempre; o mínimo de 2 humanos continua valendo para toda sala que NÃO é solo.
   */
  #solo = false;
  /** Pedido de solo recusado na criação: a sala existe só para recusar (no onAuth) e sumir. */
  #recusaSolo: ServerError | null = null;
  /** A conta dona da sala solo (a 1ª verificada). Ninguém mais entra. */
  #donoSolo: string | null = null;

  /** Há partida em curso? Só o BOOLEANO — nunca o estado. */
  partidaIniciada(): boolean {
    return this.autoridade.iniciada;
  }

  /** Acesso SERVER-ONLY para os testes e, adiante, para os bots. Nunca serializado. */
  autoridadeDaPartida(): AutoridadeDaPartida {
    return this.autoridade;
  }

  /** É mesa de torneio online? (Só o booleano: a configuração não sai daqui.) */
  mesaDeTorneio(): boolean {
    return this.#torneio !== null;
  }

  /** É sala solo? (Só o booleano.) */
  salaSolo(): boolean {
    return this.#solo;
  }

  onCreate(options?: { mesaDoTorneio?: unknown; solo?: unknown }): void {
    protegerEntrada(this, "mesa");
    // SALA SOLO: só `solo === true` liga, e nunca numa mesa de torneio (que vem do coordenador, por bilhete).
    // Sem a regra 3 ou sem identidade verificável, a sala existe só para recusar no onAuth — sem reservar código
    // nem criar estado (mesmo padrão da mesa forjada, abaixo).
    if (options && typeof options === "object" && options.solo === true && !("mesaDoTorneio" in options)) {
      if (!soloDisponivel()) {
        this.#recusaSolo = new ServerError(CODIGO.SOLO_INDISPONIVEL, "A partida individual na conta não está disponível neste servidor");
        return;
      }
      this.#solo = true;
      // Privada: fora de qualquer listagem ou pareamento automático. A entrada pelo código ainda chega ao onAuth,
      // que só deixa passar a dona.
      void this.setPrivate(true);
    }
    // MESA DE TORNEIO: só com bilhete válido do coordenador. Pedido com a chave e sem bilhete bom
    // é recusado ANTES de reservar código ou criar estado — a sala não vira mesa nem sala comum.
    if (options && typeof options === "object" && "mesaDoTorneio" in options) {
      const cfg = retirarMesa(options.mesaDoTorneio);
      if (!cfg || cfg.assentos.length !== ASSENTOS) {
        // A recusa é entregue no onAuth (o matchmaking HTTP do Colyseus não carrega código 4xxx do
        // onCreate). A sala recusada não reserva código e não aceita ninguém — nem como sala comum.
        this.#mesaForjada = true;
        return;
      }
      this.#torneio = cfg;
      // A sala só morre quando a partida termina (ou o torneio a encerra), nunca por ficar vazia.
      this.autoDispose = false;
      // Folga para a troca de conexão: quem recarrega entra com um socket novo enquanto o antigo
      // ainda não caiu (a conexão nova vence e fecha a antiga). Quem SENTA continua sendo só o dono
      // de um dos quatro assentos — conferido pela conta em `#entrarNaMesaDoTorneio`.
      this.maxClients = ASSENTOS * 2;
    }
    // O CÓDIGO É O roomId: `joinById(codigo)` passa a funcionar nativamente, sem uma segunda
    // tabela de mapeamento para manter em sincronia. Substituir o roomId no onCreate é suportado.
    const codigo = reservarCodigo();
    this.roomId = codigo;
    this.setMetadata({ roomCode: codigo });

    const estado = new EstadoPublicoDaSala();
    estado.protocolVersion = PROTOCOL_VERSION;
    estado.roomCode = codigo;
    estado.roomId = this.roomId;
    estado.status = "lobby" satisfies StatusDaSala;
    estado.tableTheme = TEMA_PADRAO;
    estado.abandonoExplicito = true;
    if (this.#solo) estado.solo = true;
    estado.seats = new ArraySchema<AssentoPublico>();
    for (let s = 0; s < ASSENTOS; s++) estado.seats.push(assentoVazio(s));
    this.setState(estado);
    if (this.#torneio) this.#prepararMesaDoTorneio(this.#torneio);
    // Expurgo das lápides (E-2): enquanto esta sala viver, quem ela conhece pode ainda entrar num
    // crédito — inclusive quem entrou com token e excluiu a conta depois. Ver progresso/salasVivas.ts.
    registrarSala(this, () => this.#idsConhecidos());

    // READY / UNREADY. É o ÚNICO gatilho de início: quando os quatro assentos estão ocupados e
    // os quatro estão prontos, o servidor inicia. Nenhum jogador — nem o anfitrião — decide a
    // regra; ele só participa dela.
    this.onMessage("CLIENT_SET_READY", (client: ClienteDoKing, msg: DefinirPronto) => {
      const dados = client.userData;
      if (!dados) return this.#recusar(client, "", "NOT_IN_ROOM", "Você não está sentado");
      if (this.#recusarNaMesaDeTorneio(client)) return;
      if (this.state.status !== "lobby") {
        return this.#recusar(client, "", "WRONG_PHASE", "A partida já começou");
      }
      // PRONTO EXIGE IDENTIDADE. Ficar pronto é dizer "pode começar por mim", e quem ainda não
      // escolheu o próprio bicho não tem o que dizer. Esconder o botão no cliente é apresentação;
      // recusar aqui é a regra.
      if (this.state.seats[dados.seat].avatar === AVATAR_PENDENTE) {
        return this.#recusar(client, "", "AVATAR_PENDING", "Escolha um avatar para continuar");
      }
      this.state.seats[dados.seat].ready = !!msg?.ready;
      this.#iniciarSePronto();
    });

    // ── composição da mesa: só o ANFITRIÃO, e só antes de começar ────────────────────────────
    // A verificação é do servidor. Esconder o botão de quem não é anfitrião é apresentação;
    // recusar a mensagem é autorização. Um cliente modificado manda a mensagem do mesmo jeito.

    this.onMessage("CLIENT_ADD_BOT", (client: ClienteDoKing, msg: GerirBot) => {
      if (this.#recusarNaMesaDeTorneio(client)) return;
      const erro = this.#autorizarGestaoDeBot(client, msg);
      if (erro) return;
      const seat = msg.seat as Seat;
      const a = this.state.seats[seat];
      if (a.playerId !== ASSENTO_VAZIO) {
        return this.#recusar(client, "", "SEAT_TAKEN", "Esse lugar já está ocupado");
      }
      this.#sentarBot(seat);
      this.#iniciarSePronto();
    });

    this.onMessage("CLIENT_REMOVE_BOT", (client: ClienteDoKing, msg: GerirBot) => {
      if (this.#recusarNaMesaDeTorneio(client)) return;
      const erro = this.#autorizarGestaoDeBot(client, msg);
      if (erro) return;
      const seat = msg.seat as Seat;
      const a = this.state.seats[seat];
      if (!a.bot) {
        return this.#recusar(client, "", "NOT_A_BOT", "Esse lugar não é de um bot");
      }
      const evento = { seat, playerId: a.playerId, nick: a.nick };
      this.#esvaziarAssento(a);
      difundir(this, "PLAYER_LEFT", evento);
    });

    // ── gameplay (Fase 3) ─────────────────────────────────────────────────────
    // Todo handler segue o MESMO roteiro: o assento sai da SESSÃO (nunca do payload), a
    // autoridade valida e aplica pelo motor, e o resultado vira ou fan-out de visões
    // individuais, ou uma recusa endereçada a quem tentou.

    // Mensagem que esta sala não conhece: a conexão é fechada, como sempre foi, mas SEM motivo. Nada do
    // que chegou é devolvido.
    this.onMessage("*", (client: ClienteDoKing) => client.leave(CloseCode.WITH_ERROR));

    this.onMessage("CLIENT_PLAY_CARD", (client: ClienteDoKing, msg: JogarCarta) => {
      const dados = client.userData;
      if (!dados) return;
      if (this.#portaDoTorneioFechada(dados.playerId)) return;
      const r = this.autoridade.jogarCarta(dados.seat, dados.playerId, msg);
      // "Própria" é do DONO do assento no elenco congelado. Quem se sentasse num lugar que ficou vago
      // joga pelo assento, mas as cartas dele não viram participação (nem XP) de outra pessoa.
      if (r.ok && !r.duplicada) this.#contarJogada(dados.seat, dados.playerId === this.#elenco[dados.seat]?.playerId);
      if (r.ok && !r.duplicada) this.#gestoNoTorneio(dados.playerId, true);
      this.#responder(client, msg?.actionId ?? "", r, "CARD_PLAYED");
    });

    this.onMessage("CLIENT_SELECT_TRUMP", (client: ClienteDoKing, msg: EscolherTrunfo) => {
      const dados = client.userData;
      if (!dados) return;
      if (this.#portaDoTorneioFechada(dados.playerId)) return;
      const r = this.autoridade.escolherTrunfo(dados.seat, dados.playerId, msg);
      if (r.ok && !r.duplicada) this.#gestoNoTorneio(dados.playerId, true);
      this.#responder(client, msg?.actionId ?? "", r, "TRUMP_SELECTED");
    });

    this.onMessage("CLIENT_READY_NEXT_HAND", (client: ClienteDoKing, msg: ProntoParaProximaMao) => {
      const dados = client.userData;
      if (!dados) return;
      if (this.#portaDoTorneioFechada(dados.playerId)) return;
      const r = this.autoridade.marcarPronto(dados.seat, dados.playerId, msg);
      if (!r.ok) return this.#recusar(client, msg?.actionId ?? "", r.code, r.message);
      if (!r.duplicada) this.#gestoNoTorneio(dados.playerId, false);
      this.#refletirProntos(r.prontos);
      difundir(this, "READY_STATE", {
        handNumber: this.autoridade.estadoAutoritativo()?.hand?.handNumber ?? 0,
        ready: r.prontos,
      });
      // Desfazer pode ter desmontado a espera do piso do Placar, que trocou o relógio do pronto automático:
      // ele volta a contar. O prazo é o de sempre (do fim da mão): desfazer não rende tempo.
      if (!this.#tentarAvancar() && !r.duplicada && msg?.ready === false) this.#reagendar();
    });

    this.onMessage("CLIENT_ABANDON", (client: ClienteDoKing) => {
      if (client.userData && !this.#torneio && this.state.status === "playing") this.#pediuAbandono.add(client);
    });

    // ── cosmético da sala ─────────────────────────────────────────────────────────────────────
    //
    // Autorização é do SERVIDOR. Esconder o seletor de quem não é anfitrião é apresentação; recusar
    // a mensagem é autorização, e um cliente modificado manda a mensagem do mesmo jeito.
    //
    // Vale em qualquer fase, inclusive com a partida em curso: é cosmético, não toca no estado da
    // partida, não mexe no relógio e não gera ação de gameplay. Trocar a cor da mesa no meio de uma
    // mão é inofensivo, e proibir seria uma restrição sem razão.
    this.onMessage("CLIENT_SET_TABLE_THEME", (client: ClienteDoKing, msg: DefinirTemaDaMesa) => {
      const dados = client.userData;
      if (!dados) return this.#recusar(client, "", "NOT_IN_ROOM", "Você não está sentado");
      if (this.#recusarNaMesaDeTorneio(client)) return;
      if (!this.state.seats[dados.seat]?.host) {
        return this.#recusar(client, "", "NOT_HOST", "Só o anfitrião escolhe a mesa");
      }
      const tema = msg?.theme;
      if (!(TEMAS_DA_MESA as readonly string[]).includes(tema ?? "")) {
        return this.#recusar(client, "", "INVALID_PAYLOAD", "Tema desconhecido");
      }
      // As toalhas de nível valem só para quem as liberou — e quem diz isso é o BANCO, não o botão.
      // Um cliente modificado que mande "esmeralda" sem o nível leva esta recusa.
      if (!(TEMAS_LIVRES as readonly string[]).includes(tema as string) && !this.#toalhasDoAnfitriao.has(tema as string)) {
        return this.#recusar(client, "", "NOT_UNLOCKED", "Essa mesa ainda não foi liberada");
      }
      this.state.tableTheme = tema as string;
      this.#mesaEscolhida = true;
    });

    // ── avatar: um por mesa ───────────────────────────────────────────────────────────────────
    //
    // A regra é do SERVIDOR, e não podia ser de outro lugar. O lobby de cada aparelho desabilita o
    // que já está em uso, mas ele desabilita com a foto da sala que TEM — e entre a foto e a
    // mensagem chegando aqui cabe a escolha de outra pessoa. A checagem do cliente evita o toque
    // inútil; esta evita a mesa com dois unicórnios.
    //
    // Recusa em vez de substituir. Se o avatar pedido não está disponível, o assento fica com o que
    // já tinha e quem pediu recebe `AVATAR_TAKEN` — trocar em silêncio por outro bicho responderia
    // uma pergunta que ninguém fez.
    this.onMessage("CLIENT_SET_AVATAR", (client: ClienteDoKing, msg: DefinirAvatar) => {
      const dados = client.userData;
      if (!dados) return this.#recusar(client, "", "NOT_IN_ROOM", "Você não está sentado");
      if (this.#recusarNaMesaDeTorneio(client)) return;
      if (this.state.status !== "lobby") {
        return this.#recusar(client, "", "WRONG_PHASE", "A partida já começou");
      }
      const pedido = msg?.avatar;
      if (!(AVATARES as readonly string[]).includes(pedido ?? "")) {
        return this.#recusar(client, "", "INVALID_PAYLOAD", "Avatar desconhecido");
      }
      // A escolha MAIS NOVA vale: um bloqueado que ainda espera o banco não passa por cima de uma troca posterior.
      const vez = (this.#pedidoDeAvatar.get(dados.playerId) ?? 0) + 1;
      this.#pedidoDeAvatar.set(dados.playerId, vez);
      const assento = this.state.seats[dados.seat];
      if (assento.avatar === pedido) return; // já é o dele; nada a fazer e nada a recusar
      if (this.#avataresEmUso(dados.seat).includes(pedido as string)) {
        return this.#recusar(client, "", "AVATAR_TAKEN", "Esse avatar já está em uso na mesa");
      }
      const conta = dados.identidadePermanente ? dados.playerId : null;
      if (!this.#avatares.podeUsar(conta, pedido as string)) {
        return void this.#trocarParaBloqueado(client, dados, pedido as string, vez)
          .catch((e) => registrarErroContido("mesa", e, "troca de avatar bloqueado"));
      }
      assento.avatar = pedido as string;
      // Sala solo esperando o bicho da dona: com ele resolvido, a partida começa.
      if (this.#solo) this.#iniciarSePronto();
    });

    // ── mensagens sociais ─────────────────────────────────────────────────────────────────────
    //
    // O que este bloco NÃO faz é a parte importante: não toca no estado da partida, não mexe no
    // relógio da decisão, não adia o timeout e não gera ação de gameplay nenhuma. Uma mensagem
    // social é ruído amistoso difundido por cima de um jogo que continua exatamente igual.

    this.onMessage("CLIENT_SOCIAL_MESSAGE", (client: ClienteDoKing, msg: EnviarMensagemSocial) => {
      const dados = client.userData;
      if (!dados) return this.#recusar(client, "", "NOT_IN_ROOM", "Você não está sentado");

      // A ORDEM importa: "isto é uma mensagem?" antes de "é hora de falar?".
      //
      // Etiqueta desconhecida é RECUSADA, não substituída por um padrão — avatar tem padrão
      // porque todo assento precisa de um; mensagem não: quem mandou lixo simplesmente não
      // falou. E validar primeiro dá o diagnóstico certo em qualquer fase, o que é justamente
      // o que permite ao verificador de implantação provar, do lobby, que o conjunto fechado
      // existe naquele servidor.
      const id = msg?.messageId;
      if (!mensagemValida(id)) {
        return this.#recusar(client, "", "INVALID_PAYLOAD", "Mensagem desconhecida");
      }
      if (this.state.status === "lobby") {
        return this.#recusar(client, "", "WRONG_PHASE", "A partida ainda não começou");
      }
      // AS REAÇÕES (Entregas B e C): mesma etiqueta, mesmo canal, mesmo anti-spam — e duas travas a
      // mais, as duas aqui. A de NÍVEL só passa se o BANCO a liberou ao sentar (`assento.reacoes`); o
      // cliente não tem como afirmar isso. E cada reação uma vez por mão, conferida ANTES do ritmo:
      // uma reação recusada não gasta o fôlego das frases comuns.
      const reacao = ehReacao(id);
      const mao = this.autoridade.estadoAutoritativo()?.hand?.handNumber ?? 0;
      if (reacao && !ehReacaoLivre(id) && !reacoesDoAssento(this.state.seats[dados.seat]).includes(id)) {
        return this.#recusar(client, "", "INVALID_PAYLOAD", "Reação ainda não desbloqueada");
      }
      const chave = `${dados.seat}:${id}`;
      if (reacao && this.#reacaoNaMao.get(chave) === mao) {
        return this.#recusar(client, "", "RATE_LIMITED",
          id === REACAO_DA_COROA ? "A coroa já foi usada nesta mão" : "Esta reação já foi usada nesta mão");
      }
      const veredicto = this.#ritmoSocial.permitir(dados.seat, Date.now());
      if (!veredicto.ok) return this.#recusar(client, "", veredicto.code, veredicto.message);
      if (reacao) this.#reacaoNaMao.set(chave, mao);

      const social = { seat: dados.seat, messageId: id, duracaoMs: DURACAO_MS };
      if (!reacao) return difundir(this, "SOCIAL_MESSAGE", social);
      // A reação vai só a quem sabe mostrá-la (ver `#mostra`); o cliente antigo não a recebe.
      for (const c of this.clients) if (this.#mostra.get(c.sessionId)?.has(id)) enviar(c, "SOCIAL_MESSAGE", social);
    });
  }

  /**
   * Os avatares dos OUTROS assentos ocupados — humanos e bots.
   *
   * Bots entram na conta de propósito: `avatarDeBot` já desviava de colisão na hora de nascer, e
   * seria estranho que um humano pudesse depois assumir o bicho do bot ao lado. A mesa tem quatro
   * lugares e o catálogo tem oito bichos; não falta espaço para todo mundo ser diferente.
   */
  #avataresEmUso(exceto: Seat): string[] {
    return this.state.seats
      .filter((a, s) => s !== exceto && a.playerId !== ASSENTO_VAZIO)
      .map((a) => a.avatar);
  }

/**
   * Autorização da gestão de bots. Devolve `true` se RECUSOU (e já respondeu ao cliente).
   */
  #autorizarGestaoDeBot(client: ClienteDoKing, msg: GerirBot): boolean {
    const dados = client.userData;
    if (!dados) { this.#recusar(client, "", "NOT_IN_ROOM", "Você não está sentado"); return true; }
    // SALA SOLO: a mesa é sempre a conta + 3 bots do servidor. Ninguém mexe na composição.
    if (this.#solo) { this.#recusar(client, "", "SOLO_TABLE", "Na partida individual a mesa é você e três bots"); return true; }
    if (this.state.status !== "lobby") {
      this.#recusar(client, "", "WRONG_PHASE", "A partida já começou");
      return true;
    }
    if (dados.playerId !== this.#host) {
      this.#recusar(client, "", "NOT_HOST", "Só quem criou a sala pode mexer nos bots");
      return true;
    }
    const seat = msg?.seat;
    if (typeof seat !== "number" || !Number.isInteger(seat) || seat < 0 || seat >= ASSENTOS) {
      this.#recusar(client, "", "INVALID_PAYLOAD", "Assento inválido");
      return true;
    }
    return false;
  }

  /** Quantos assentos são de gente de verdade. */
  #humanos(): number {
    return this.state.seats.filter((a) => a.playerId !== ASSENTO_VAZIO && !a.bot).length;
  }

  /**
   * Início automático. A regra oficial da mesa:
   *
   *   • os QUATRO assentos ocupados (por humano ou bot);
   *   • pelo menos DOIS humanos;
   *   • todos os HUMANOS prontos — bots não marcam nada, já nascem prontos.
   *
   * Idempotente por construção: `autoridade.iniciar` recusa a segunda chamada, e o `status`
   * deixa de ser "lobby" na primeira.
   */
  /**
   * Alguém sentado, humano, e ainda sem avatar confirmado.
   *
   * Bot nunca entra nesta conta: o avatar dele é do servidor e nasce resolvido.
   */
  #identidadePendente(): boolean {
    return this.state.seats.some(
      (a) => a.playerId !== ASSENTO_VAZIO && !a.bot && a.avatar === AVATAR_PENDENTE,
    );
  }

  // ══════════════════ MESA DE TORNEIO ONLINE ══════════════════

  /**
   * Mesa de torneio: esta conta já perdeu o direito de agir (ausência ou inatividade além do prazo,
   * relógio do servidor)? Então o gesto é recusado — a porta fecha no instante exato, não no próximo
   * tique da ronda — e o assento passa ao bot agora. Fora do torneio, nunca.
   */
  #portaDoTorneioFechada(playerId: string): boolean {
    if (!this.#torneio || this.#torneio.podeSentar?.(playerId) !== false) return false;
    this.retirarDoTorneio(playerId);
    return true;
  }

  /** Mesa de torneio: um gesto humano do dono do assento foi aceito — a inatividade dele zera. */
  #gestoNoTorneio(playerId: string, jogada: boolean): void {
    if (!this.#torneio) return;
    try { this.#torneio.aoGestoHumano?.(playerId, jogada); } catch { /* o torneio não derruba a mesa */ }
  }

  /**
   * O TORNEIO declarou o abandono desta conta (ausência OU inatividade): o assento passa ao BOT até o
   * fim da partida — assistência contínua, com a cortesia curta do bot em vez do prazo humano — e a
   * conexão dela, se ainda houver (o inativo está conectado), é encerrada com o aviso. A volta já é
   * recusada por `podeSentar`. Idempotente.
   */
  retirarDoTorneio(playerId: string): void {
    if (!this.#torneio) return;
    const seat = this.state.seats.findIndex((a) => !a.bot && a.playerId === playerId);
    if (seat < 0) return;
    const assento = this.state.seats[seat];
    const conexao = this.#conexaoAtiva.get(playerId);
    // Tirar do mapa ANTES de fechar: o onLeave/onDrop dessa conexão passa a vê-la como obsoleta.
    this.#conexaoAtiva.delete(playerId);
    const mudou = assento.connected || !assento.assisted;
    assento.connected = false;
    assento.assisted = true;
    if (conexao && this.clients.includes(conexao)) {
      this.#recusar(conexao, "", "TORNEIO_ABANDONADO", "O prazo do torneio expirou: um bot assumiu o seu lugar.");
      conexao.leave(CloseCode.CONSENTED);
    }
    if (!mudou) return;
    difundir(this, "PLAYER_CONNECTION", { seat: seat as Seat, connected: false });
    // A vez DELE (ou o Placar) passa a ter o prazo do bot. A vez de OUTRO humano não é tocada: o
    // relógio dele não reinicia por causa disto (mesma regra D3 da queda).
    this.#encurtarPrazo(seat as Seat);
  }

  /**
   * AUSÊNCIA TEMPORÁRIA declarada pela pessoa ("Ausentar-me"): o bot joga por ela já, com a cortesia
   * curta, até ela voltar a entrar na mesa (`#entrarNaMesaDoTorneio` desfaz a assistência). Não
   * fecha porta nenhuma: o prazo de 5 min é do coordenador. Idempotente.
   */
  assistirNoTorneio(playerId: string): void {
    if (!this.#torneio) return;
    const seat = this.state.seats.findIndex((a) => !a.bot && a.playerId === playerId);
    if (seat < 0) return;
    const assento = this.state.seats[seat];
    if (assento.assisted) return;
    assento.assisted = true;
    this.#encurtarPrazo(seat as Seat);
  }

  /** Está na mesa, conectada e jogando por si? Só leitura, para o torneio saber se a pessoa voltou mesmo. */
  jogandoNoTorneio(playerId: string): boolean {
    return this.state.seats.some((a) => !a.bot && a.playerId === playerId && a.connected && !a.assisted);
  }

  /** Mesa de torneio: avisa o coordenador que o dono do assento sentou (ou voltou). */
  #sentouNoTorneio(playerId: string): void {
    try { this.#torneio?.aoSentar?.(playerId); } catch { /* o torneio não derruba a mesa */ }
  }

  /**
   * O assento passou ao bot. O prazo da jogada dele só pode ENCURTAR, nunca recomeçar: senão, alternar
   * ausência e volta pararia a mesa. O do Placar conta do fim da mão, e rearmar não rende tempo.
   */
  #encurtarPrazo(seat: Seat): void {
    const p = this.#pendencia;
    if (this.state.status !== "playing" || !p) return;
    if (p.tipo !== "READY") {
      if (p.seat !== seat) return;
      const novo = this.#decisaoPendente()?.prazo ?? 0;
      if (p.deadlineEm - Date.now() <= novo) return;
    }
    this.#reagendar();
  }

  /**
   * Saiu ou caiu da mesa do torneio. Se já tinha avisado a ausência, o bot assume agora (o prazo só
   * encurta). Senão, é uma queda comum: só o Placar é rearmado.
   */
  #aoSairDaMesaDoTorneio(seat: Seat): void {
    if (this.state.seats[seat].assisted) this.#encurtarPrazo(seat);
    else if (this.#pendencia?.tipo === "READY") this.#reagendar();
  }

  /** Numa mesa de torneio, a composição é do torneio: pronto, bots, avatar e toalha não se mexem. */
  #recusarNaMesaDeTorneio(client: ClienteDoKing): boolean {
    if (!this.#torneio) return false;
    this.#recusar(client, "", "TOURNAMENT_TABLE", "Nesta mesa de torneio a composição é do torneio");
    return true;
  }

  /**
   * Os quatro assentos nascem com DONO: os bots já sentados e prontos; os humanos reservados para a
   * conta deles (desconectados até chegarem). Nome e bicho vêm do torneio — nunca do cliente.
   */
  #prepararMesaDoTorneio(cfg: ConfigDaMesaDoTorneio): void {
    this.state.tableTheme = temaValido(cfg.toalha);
    cfg.assentos.forEach((p, s) => {
      const a = this.state.seats[s];
      a.nick = p.nick;
      a.avatar = avatarValido(p.avatar);
      a.host = false;
      a.ready = false;
      a.assisted = false;
      if (p.playerId === null) {
        a.playerId = PREFIXO_BOT + s;
        a.bot = true;
        a.connected = true;
        a.ready = true;
      } else {
        a.playerId = p.playerId;
        a.bot = false;
        a.connected = false;
      }
    });
    this.setMetadata({ roomCode: this.roomId, torneio: true });
    // Se ninguém chegar, a mesa começa assim mesmo — o torneio dos outros não fica refém.
    this.#timerDeChegada = this.clock.setTimeout(() => this.#iniciarMesaDoTorneio(true), TEMPOS.chegadaNaMesaDoTorneio);
  }

  /**
   * Começa a partida da mesa de torneio: quando os humanos estão todos conectados, ou quando o prazo
   * de chegada esgota (aí quem faltou fica ASSISTIDO e o servidor joga por ele até ele conectar).
   * Idempotente: a segunda chamada encontra o status fora de "lobby".
   */
  #iniciarMesaDoTorneio(prazoEsgotado: boolean): void {
    const cfg = this.#torneio;
    if (!cfg || this.state.status !== "lobby" || this.#novaTentativa) return;
    const humanos = this.state.seats.filter((a) => !a.bot);
    if (!prazoEsgotado && humanos.some((a) => !a.connected)) return;
    this.#timerDeChegada?.clear();
    this.#timerDeChegada = null;
    for (const a of humanos) if (!a.connected) a.assisted = true;
    let r: Resultado;
    try {
      r = this.autoridade.iniciar(this.state.seats.map((a) => a.nick), randomUUID());
    } catch (e) {
      return this.#tentarDeNovo("início da mesa", e, () => this.#iniciarMesaDoTorneio(true));
    }
    if (!r.ok) return;
    this.#congelarElenco();
    this.state.status = "playing" satisfies StatusDaSala;
    for (const a of this.state.seats) a.ready = false;
    this.#publicar("MATCH_STARTED");
  }

  /** Um humano do torneio chegou (ou voltou por uma entrada nova): o assento é o DELE, achado pela conta. */
  #entrarNaMesaDoTorneio(client: ClienteDoKing, identidade: IdentidadeVerificada | null, options?: Partial<OpcoesDeEntrada>): void {
    if (!identidade) throw new ServerError(CODIGO.CREDENCIAL_AUSENTE, "A mesa de torneio exige conta verificada");
    const seat = this.state.seats.findIndex((a) => !a.bot && a.playerId === identidade.playerId);
    if (seat < 0) throw new ServerError(CODIGO.NAO_E_DESTA_MESA, "Esta mesa é de outros participantes do torneio");
    // ABANDONO: passado o prazo de ausência, o assento é do bot até o fim — a conta não senta mais.
    if (this.#torneio?.podeSentar?.(identidade.playerId) === false) {
      throw new ServerError(CODIGO.TORNEIO_ABANDONADO, "O prazo para voltar a este torneio expirou");
    }

    // UMA conexão por conta, e a NOVA vence: a pessoa recarregou a página ou trocou de aparelho.
    // A conta já foi provada pelo token; a sessão antiga é descartada (mesma ordem do onReconnect:
    // registrar a nova antes de fechar a velha, para a guarda do onDrop ver a velha como obsoleta).
    const anterior = this.#conexaoAtiva.get(identidade.playerId);
    for (const [sid, d] of this.#sessoes) {
      if (d.playerId === identidade.playerId) { this.#sessoes.delete(sid); this.#mostra.delete(sid); }
    }
    const dados: DadosDaConexao = {
      playerId: identidade.playerId, sessionToken: generateId(), seat: seat as Seat, identidadePermanente: true,
    };
    client.userData = dados;
    this.#sessoes.set(client.sessionId, dados);
    if (Array.isArray(options?.recursos)) {
      const sabe = new Set(options.recursos.slice(0, 16).filter((r) => ehReacao(r)));
      if (sabe.size > 0) this.#mostra.set(client.sessionId, sabe);
    }
    this.#conexaoAtiva.set(identidade.playerId, client);
    if (anterior && anterior !== client && this.clients.includes(anterior)) anterior.leave(CloseCode.CONSENTED);

    const assento = this.state.seats[seat];
    assento.connected = true;
    assento.assisted = false;
    enviar(client, "SERVER_WELCOME", {
      protocolVersion: PROTOCOL_VERSION,
      roomCode: this.state.roomCode,
      roomId: this.roomId,
      you: { ...dados, recoveryToken: this.#credencial(client) },
    });
    difundir(this, "PLAYER_CONNECTION", { seat: seat as Seat, connected: true }, { except: client });
    this.#sentouNoTorneio(identidade.playerId);
    if (this.state.status === "lobby") {
      this.#iniciarMesaDoTorneio(false);
      return;
    }
    this.#publicarPara(client, "RECONNECTED");
    if (this.#pendencia?.tipo === "READY") this.#reagendar();
  }

  /** O fim da partida de uma mesa de torneio: os fatos do motor vão ao coordenador, UMA vez. */
  #reportarAoTorneio(): void {
    const cfg = this.#torneio;
    const m = this.autoridade.estadoAutoritativo();
    if (!cfg || !m?.finished || this.#resultadoReportado) return;
    this.#resultadoReportado = true;
    // PARTICIPAÇÃO POR ASSENTO, com a MESMA regra do XP da partida (`participou`): o DONO do assento
    // conectado no fim e ≥ 60% das próprias jogadas. Jogada automática (assistência, prazo) não conta;
    // reconexão legítima conta, porque a jogada feita depois de voltar é do dono. Bot = false.
    const participacao = this.#elenco.map((e, seat) => !e.bot && participou({
      seat, playerId: e.playerId, bot: e.bot, permanente: e.permanente,
      conectado: this.state.seats[seat].connected && this.state.seats[seat].playerId === e.playerId,
      jogadasTotais: this.#jogadas[seat],
      jogadasProprias: this.#jogadasProprias[seat],
    }));
    try {
      // `maosConcluidas`: do histórico do MOTOR — é com ele que a regra 3 aplica a trava das 10 mãos.
      cfg.aoTerminar({ partidaId: this.autoridade.matchId, fatos: fatosDoEstado(m), participacao, maosConcluidas: m.history.length });
    } catch (e) {
      console.error(`[torneio] mesa ${cfg.mesaId}: o coordenador recusou o fim da partida (${(e as Error)?.name ?? "erro"})`);
    }
    // A sala fica de pé o bastante para o Placar Final ser lido, e então se desfaz sozinha.
    this.clock.setTimeout(() => { void this.disconnect(); }, TEMPOS.descarteDaMesaDoTorneio);
  }

  #iniciarSePronto(): void {
    if (this.#torneio) return this.#iniciarMesaDoTorneio(false);
    if (this.state.status !== "lobby" || this.#novaTentativa) return;
    if (this.state.seats.some((a) => a.playerId === ASSENTO_VAZIO)) return;
    // A ÚNICA EXCEÇÃO ao mínimo de 2 humanos é a SALA SOLO (conta verificada + regra 3): ela tem exatamente a
    // dona e três bots, e começa sem "estou pronto". Toda outra sala segue a regra de sempre.
    if (this.#solo) {
      if (this.#humanos() !== 1) return;
    } else {
      if (this.#humanos() < MIN_HUMANOS) return;
      if (this.state.seats.some((a) => !a.bot && !a.ready)) return;
    }
    // NINGUÉM COMEÇA COM UM ASSENTO SEM DONO DE VERDADE. A partida distribui cartas para quatro
    // identidades; começar com uma delas em branco produziria um jogador que a mesa não sabe
    // nomear. O anfitrião também não escapa disso: a regra é do servidor, não do botão.
    if (this.#identidadePendente()) return;

    const nomes = this.state.seats.map((a) => a.nick);
    // AS CARTAS são do servidor (`match/baralho.ts`): um baralho novo por mão, sem semente de partida.
    // Nada do cliente nem das opções da sala influi nelas.
    // O ID DA PARTIDA é um UUID do servidor, gerado UMA vez aqui. É com ele que o progresso é
    // creditado uma vez só — retry, reconexão e reprocessamento reenviam o mesmo. Continua sendo
    // uma `string` no protocolo, e o cliente só o lê.
    let r: Resultado;
    try {
      r = this.autoridade.iniciar(nomes, randomUUID());
    } catch (e) {
      return this.#tentarDeNovo("início da partida", e, () => this.#iniciarSePronto());
    }
    if (!r.ok) return;
    this.#congelarElenco();
    this.state.status = "playing" satisfies StatusDaSala;
    // FOLGA SÓ DE CONEXÃO, como nas mesas de torneio: o lugar reservado conta como conexão, e com quatro pessoas o
    // framework barraria até o dono dele. Os lugares continuam quatro, e quem não tem um é recusado no `onJoin`.
    this.maxClients = ASSENTOS * 2;
    // O ready do LOBBY cumpriu o papel dele. Entre mãos a mesma flag passa a significar
    // "pedi a próxima mão" — deixá-la ligada faria o consenso nascer satisfeito.
    for (const a of this.state.seats) a.ready = false;
    this.#publicar("MATCH_STARTED");
    // Quem caiu no lobby depois de ficar pronto começa a partida fora: os outros também ficam sabendo.
    for (const a of this.state.seats) if (!a.bot && !a.connected) this.#noticiarQueda({ playerId: a.playerId, seat: a.seat as Seat });
  }

  // ══════════════════ RELÓGIO AUTORITATIVO E ASSISTÊNCIA ══════════════════

  /**
   * O servidor decide por este assento AGORA?
   *
   * Três casos, com naturezas diferentes e o mesmo tratamento no relógio:
   *   • BOT — decide sempre, por definição;
   *   • humano ausente em assistência contínua — decide enquanto ele não voltar;
   *   • assento VAGO (só um convidado sem conta deixa um em partida, ver `#guardarLugar`) — decide a partir do 1º prazo vencido e até
   *     alguém sentar nele, para quem ficou nunca ter a partida parada.
   *
   * Em todos, o prazo é a cortesia curta em vez do prazo humano: ninguém precisa esperar 25s
   * por quem não vai pensar. E os dois passam pelo MESMO caminho de uma jogada humana, com a
   * mesma visão redigida — não existe bot privilegiado.
   */
  /** A cortesia do bot: a do TORNEIO nas mesas de torneio (a menor das duas), a de sempre nas outras. */
  #cortesiaDoBot(): number {
    return this.#torneio ? Math.min(TEMPOS.cortesiaDoBot, TEMPOS.cortesiaDoBotNoTorneio) : TEMPOS.cortesiaDoBot;
  }

  #assistido(seat: Seat): boolean {
    const a = this.state.seats[seat];
    return a.bot || (a.assisted && !a.connected) || (a.playerId === ASSENTO_VAZIO && this.#vagosAssistidos.has(seat));
  }

  /**
   * O RESPIRO DA ABERTURA DA ÚLTIMA MÃO — quanto ainda falta dele, em ms.
   *
   * A décima mão começa e o cliente cobre a Mesa com o anúncio "ÚLTIMA MÃO": durante ele nada da
   * mão nova é apresentado, e nada pode ser jogado. O servidor não sabe do anúncio; sabe que a
   * primeira decisão da última mão cai numa janela em que ninguém está olhando para a mesa.
   *
   * Sem isto, os dois lados perdem: quem escolhe o trunfo perderia do próprio prazo o tempo do
   * anúncio, e um bot escolheria por trás dele (cortesia de 900ms contra ~5,2s de animação) — a
   * mesa reapareceria com a mão já em curso. Nenhum dos dois se conserta no cliente, porque o
   * prazo é autoritativo e o bot é o servidor.
   *
   * DECAI SOZINHO, medido a partir do início da mão: não é um bônus somado a cada decisão. Se a
   * escolha do trunfo consumir o respiro inteiro, a primeira jogada não ganha nada — o total
   * nunca passa da duração do anúncio, que é o limite pedido.
   */
  #respiroDaAbertura(handNumber: number): number {
    if (handNumber !== TOTAL_HANDS || this.#maoComecouEm === 0) return 0;
    return Math.max(0, this.#maoComecouEm + TEMPOS.aberturaDaUltimaMao - Date.now());
  }

  /** Qual decisão a partida espera agora, e por quanto tempo. */
  #decisaoPendente(): { tipo: TipoDeDecisao; seat: Seat | null; prazo: number } | null {
    if (this.state.status !== "playing") return null;
    const m = this.autoridade.estadoAutoritativo();
    if (!m || m.finished || !m.hand) return null;
    const h = m.hand;
    const respiro = this.#respiroDaAbertura(h.handNumber);

    if (h.awaitingTrumpFrom !== null) {
      const seat = h.awaitingTrumpFrom;
      const base = this.#assistido(seat) ? this.#cortesiaDoBot() : TEMPOS.trunfo;
      return { tipo: "TRUMP", seat, prazo: base + respiro };
    }
    if (h.handScores !== null) {
      // READY é de todos: o prazo é o do assento que estoura primeiro.
      const base = this.#maoTerminouEm || Date.now();
      const piso = this.#placarLiberadoEm();
      let menor = Infinity;
      for (const a of this.state.seats) {
        if (a.ready) continue; // o assento vago também conta: pelo prazo de quem está desconectado
        const limite = a.connected ? TEMPOS.autoReadyConectado : TEMPOS.autoReadyDesconectado;
        menor = Math.min(menor, Math.max(piso, base + limite) - Date.now());
      }
      if (menor === Infinity) return null; // todos prontos: quem cuida é #tentarAvancar
      return { tipo: "READY", seat: null, prazo: Math.max(0, menor) };
    }
    if (h.turn === null) return null;
    const seat = h.turn;
    if (this.#assistido(seat)) return { tipo: "PLAY", seat, prazo: this.#cortesiaDoBot() + respiro };
    // primeira jogada da mão: 13 cartas novas e um contrato novo para ler
    const primeira = h.completedTricks.length === 0 && h.currentTrick.length === 0;
    /**
     * O RESPIRO DA LEITURA É SÓ PARA HUMANO, e isso não é exceção: o bot não olha para a mesa.
     * Dar respiro a ele apenas atrasaria a próxima carta, deixando o jogo mais lento sem
     * devolver tempo a ninguém.
     */
    const leitura = respiroDaLeitura(Date.now(), this.#visivelEm);
    return {
      tipo: "PLAY", seat,
      prazo: TEMPOS.turno + (primeira ? TEMPOS.primeiraJogadaExtra : 0) + respiro + leitura,
    };
  }

  /**
   * Reagenda o relógio. Chamado depois de TODA mutação autoritativa — e SÓ aí.
   *
   * Nunca é chamado por conexão ou desconexão: é o que garante a decisão D3 (uma queda não
   * reinicia, não pausa e não estende o prazo). Trocar de socket não muda nada aqui.
   */
  #reagendar(): void {
    for (const t of this.#timers) t.clear();
    this.#timers = [];
    this.#pendencia = null;

    const d = this.#decisaoPendente();
    if (!d) {
      // OS QUATRO JÁ ESTÃO PRONTOS e o piso do Placar ainda corre: o timer do avanço era um dos
      // que acabaram de ser limpos acima (queda ou volta no Placar chama `#reagendar`). Sem
      // rearmá-lo a mesa ficava parada para sempre — ninguém mais manda mensagem. Medido em
      // `placarDoRei.test.ts` (queda/volta aos 4s do Placar do Rei: a mão 6 nunca abria).
      // `#tentarAvancar` não faz nada sem os quatro, e rearma pelo MESMO instante: não reinicia.
      this.#tentarAvancar();
      return;
    }

    const id = ++this.#decisaoSeq;
    const versao = this.autoridade.stateVersion;
    this.#pendencia = { id, tipo: d.tipo, seat: d.seat, versao, deadlineEm: Date.now() + d.prazo };

    const agendar = (ms: number, fn: () => void) => {
      if (ms < 0) return;
      this.#timers.push(this.clock.setTimeout(() => {
        // GUARDA DE STALENESS: mesma decisão E mesma versão, senão o timer é inerte.
        if (!this.#pendencia || this.#pendencia.id !== id) return;
        if (this.autoridade.stateVersion !== versao) return;
        fn();
      }, ms));
    };

    if (d.prazo > TEMPOS.aviso) agendar(d.prazo - TEMPOS.aviso, () => this.#anunciarRelogio("WARNING"));
    if (d.prazo > TEMPOS.critico) agendar(d.prazo - TEMPOS.critico, () => this.#anunciarRelogio("CRITICAL"));
    agendar(d.prazo, () => this.#expirou());

    this.#anunciarRelogio(
      d.prazo <= TEMPOS.critico ? "CRITICAL" : d.prazo <= TEMPOS.aviso ? "WARNING" : "NORMAL",
    );
  }

  #anunciarRelogio(fase: FaseDoRelogio): void {
    const p = this.#pendencia;
    if (!p) return;
    difundir(this, "TURN_CLOCK", {
      tipo: p.tipo,
      seat: p.seat,
      fase,
      restanteMs: Math.max(0, p.deadlineEm - Date.now()),
    });
  }

  /** O prazo estourou. O servidor age — pelo MESMO caminho de uma ação humana. */
  #expirou(): void {
    const p = this.#pendencia;
    if (!p) return;

    if (p.tipo === "READY") return this.#autoReady();

    const seat = p.seat as Seat;
    const assento = this.state.seats[seat];
    const playerId = assento.playerId; // vazio = assento vago: o servidor joga por ele até alguém sentar

    const acao = "auto:" + seat + ":" + p.versao;
    let r: Resultado;

    if (p.tipo === "PLAY") {
      const cardId = this.autoridade.cartaAutomatica(seat);
      if (!cardId) return;
      r = this.autoridade.jogarCarta(seat, assinaturaDoServidor(playerId), { actionId: acao, cardId });
      if (r.ok && !r.duplicada) this.#contarJogada(seat, false);
    } else {
      const trump = this.autoridade.trunfoAutomatico(seat);
      if (!trump) return;
      r = this.autoridade.escolherTrunfo(seat, assinaturaDoServidor(playerId), { actionId: acao, trump });
    }
    if (!r.ok) return;

    // MESA DE TORNEIO: o servidor acabou de decidir POR um humano. É isso — e não a conexão — que o
    // coordenador mede como inatividade (começa aqui; um gesto dele zera). Bot não conta.
    if (this.#torneio && !assento.bot && playerId) {
      try { this.#torneio.aoDecidirPeloHumano?.(playerId); } catch { /* o torneio não derruba a mesa */ }
    }

    // Assistência CONTÍNUA só quando o jogador está ausente. Um estouro isolado de quem está
    // conectado NÃO o coloca em modo bot: na próxima decisão ele recebe controle e prazo cheio.
    if (playerId === ASSENTO_VAZIO) this.#vagosAssistidos.add(seat);
    else if (!assento.connected) assento.assisted = true;

    difundir(this, "AUTO_ACTION", { seat, tipo: p.tipo, assistido: playerId === ASSENTO_VAZIO || assento.assisted });
    this.#publicar(p.tipo === "PLAY" ? "CARD_PLAYED" : "TRUMP_SELECTED");
  }

  /** Marca pronto quem já passou do próprio prazo, respeitando o piso do Placar. */
  #autoReady(): void {
    const base = this.#maoTerminouEm || Date.now();
    const agora = Date.now();
    const piso = this.#placarLiberadoEm();
    for (const a of this.state.seats) {
      if (a.ready) continue;
      const limite = a.connected ? TEMPOS.autoReadyConectado : TEMPOS.autoReadyDesconectado;
      if (agora + 1 < Math.max(piso, base + limite)) continue;
      const seat = a.seat as Seat;
      const r = this.autoridade.marcarPronto(seat, assinaturaDoServidor(a.playerId), {
        actionId: "auto:ready:" + seat + ":" + ++this.#prontosAutomaticos,
      });
      if (r.ok) difundir(this, "AUTO_ACTION", { seat, tipo: "READY", assistido: !a.connected });
    }
    this.#refletirProntos(this.autoridade.prontos);
    difundir(this, "READY_STATE", {
      handNumber: this.autoridade.estadoAutoritativo()?.hand?.handNumber ?? 0,
      ready: this.autoridade.prontos,
    });
    if (!this.#tentarAvancar()) this.#reagendar();
  }

  /**
   * Avança a mão se houver consenso E o piso de leitura do Placar já tiver passado.
   * O piso vale mesmo com os quatro prontos de imediato: o Placar entre-mãos precisa ser visto.
   * Na mão do Rei o piso é outro, maior e contado de outro instante (`placarLiberadoEm`).
   */
  #tentarAvancar(): boolean {
    if (this.autoridade.prontos.length < 4) return false;
    if (this.#novaTentativa) return true; // ela mesma volta a tentar
    const falta = this.#placarLiberadoEm() - Date.now();
    if (falta > 0) {
      const id = ++this.#decisaoSeq;
      const versao = this.autoridade.stateVersion;
      this.#pendencia = { id, tipo: "READY", seat: null, versao, deadlineEm: Date.now() + falta };
      this.#timers.push(this.clock.setTimeout(() => {
        if (!this.#pendencia || this.#pendencia.id !== id) return;
        if (this.autoridade.stateVersion !== versao) return;
        if (!this.#tentarAvancar()) this.#reagendar();
      }, falta));
      return true;
    }
    let r: Resultado;
    try {
      r = this.autoridade.avancarMao();
    } catch (e) {
      // Nada mudou: os quatro continuam prontos. A próxima tentativa sorteia de novo, pela mesma fonte.
      this.#tentarDeNovo("distribuição da mão", e, () => { if (!this.#tentarAvancar()) this.#reagendar(); });
      return true;
    }
    if (!r.ok) return false;
    for (const a of this.state.seats) a.ready = false; // mão nova, consenso zerado
    this.#publicar("HAND_ADVANCED");
    return true;
  }

  /**
   * Um erro da PRÓPRIA sala (distribuição ou relógio): tenta de novo, com espera e limite. No limite, só
   * esta sala se desfaz. Numa mesa de torneio, isso gasta uma tentativa (`aoPerder`): nunca é sem fim.
   */
  #tentarDeNovo(onde: string, erro: unknown, acao: () => void): void {
    registrarErroContido("mesa", erro, onde);
    if (this.#novaTentativa) return;
    this.#errosSeguidos += 1;
    if (this.#errosSeguidos > NOVAS_TENTATIVAS.vezes) {
      void this.disconnect();
      return;
    }
    this.#novaTentativa = this.clock.setTimeout(() => {
      this.#novaTentativa = null; // antes de agir: a ação pode precisar agendar outra
      acao();
    }, NOVAS_TENTATIVAS.esperaMs);
  }

  /** Depois de um erro: entrega a todos o que ficou sem publicar e rearma o relógio. */
  #retomar(): void {
    if (!this.autoridade.iniciada) return this.#iniciarSePronto(); // confere tudo de novo
    if (this.#versaoPublicada !== this.autoridade.stateVersion) this.#publicar("RESYNC");
    else if (this.state.status === "playing") this.#reagendar();
  }

  /**
   * ERRO INESPERADO, CONTIDO NESTA SALA (ver `contencao.ts`). Em gesto ou entrada de um cliente, só
   * aquele pedido falha: quem manda pedido inválido não ganha novas tentativas nem desfaz a sala. Se o
   * erro veio DEPOIS de a partida mudar (a publicação falhou no meio) ou num temporizador, que é da
   * sala, ela se retoma sozinha, com limite.
   */
  onUncaughtException(erro: Error, metodo: string): void {
    const daSala = metodo === "setTimeout" || metodo === "setInterval";
    const semPublicar = this.autoridade.iniciada && this.#versaoPublicada !== this.autoridade.stateVersion;
    if (daSala || semPublicar) this.#tentarDeNovo(metodo, erro, () => this.#retomar());
    else registrarErroContido("mesa", erro, metodo);
  }

  /**
   * Quando a mão seguinte pode começar, no mais cedo: o piso geral do Placar (8s do fim da mão)
   * ou, na mão do Rei, o piso dela (10,7s da entrada da vaza do K♥ na mesa). Vale para o consenso
   * dos quatro, para o auto-ready e para o prazo anunciado no `TURN_CLOCK` do READY.
   */
  #placarLiberadoEm(): number {
    return placarLiberadoEm({
      m: this.autoridade.estadoAutoritativo(),
      maoTerminouEm: this.#maoTerminouEm || Date.now(),
      vazaFinalEntraEm: this.#vazaFinalEntraEm,
    });
  }

  /** Espelha no estado público quem já pediu a próxima mão. */
  #refletirProntos(prontos: Seat[]): void {
    for (const a of this.state.seats) a.ready = prontos.includes(a.seat as Seat);
  }

  /**
   * Resultado de uma intenção.
   *
   * IDEMPOTÊNCIA — política adotada: uma `actionId` repetida **não reexecuta nada**, e o servidor
   * reenvia o estado corrente SÓ para quem repetiu. Escolhi reenviar em vez de ignorar em silêncio
   * porque a causa quase sempre é resposta perdida na rede: reenviar faz o cliente convergir; o
   * silêncio o deixaria travado esperando.
   */
  #responder(client: ClienteDoKing, actionId: string, r: Resultado, causa: Causa): void {
    if (!r.ok) return this.#recusar(client, actionId, r.code, r.message);
    if (r.duplicada) return this.#publicarPara(client, "RESYNC");
    this.#publicar(causa);
  }

  // ══════════════════ PROGRESSO ══════════════════

  #congelarElenco(): void {
    this.#iniciadaEm = new Date();
    this.#jogadas = [0, 0, 0, 0];
    this.#jogadasProprias = [0, 0, 0, 0];
    this.#elenco = this.state.seats.map((a) => ({
      playerId: a.playerId,
      bot: a.bot,
      permanente: !a.bot && [...this.#sessoes.values()].some((d) => d.playerId === a.playerId && d.identidadePermanente),
    }));
  }

  #contarJogada(seat: Seat, propria: boolean): void {
    this.#jogadas[seat] += 1;
    if (propria) this.#jogadasProprias[seat] += 1;
  }

  /**
   * Entrega o fim da partida ao registrador de progresso. Tudo o que vai daqui é FATO que o
   * servidor já decidiu — elenco, posição do motor, conexão no fim, contagem de jogadas. Nenhum
   * XP. E nada aqui pode quebrar a mesa: qualquer falha fica no registrador.
   */
  #aoTerminarPartida(): void {
    // MESA DE TORNEIO: nenhum crédito de progresso — o fim vai ao coordenador do torneio, e só.
    if (this.#torneio) return this.#reportarAoTorneio();
    const m = this.autoridade.estadoAutoritativo();
    if (!m || !this.#iniciadaEm || this.#elenco.length !== ASSENTOS) return;
    const posicoes: Record<number, Posicao> = {};
    for (const linha of rankings(m)) posicoes[linha.seat] = linha.position as Posicao;
    // RECORDES (Entrega D): a pontuação FINAL de cada assento, do motor — nunca do cliente.
    const pontos: Record<number, number> = {};
    m.cumulative.forEach((total, seat) => { pontos[seat] = total; });
    const assentos: AssentoAoFim[] = this.#elenco.map((e, seat) => ({
      seat,
      playerId: e.playerId,
      bot: e.bot,
      permanente: e.permanente,
      // conectado no fim = o DONO do assento está sentado e conectado (a conexão de um substituto não é a dele)
      conectado: this.state.seats[seat].connected && this.state.seats[seat].playerId === e.playerId,
      jogadasTotais: this.#jogadas[seat],
      jogadasProprias: this.#jogadasProprias[seat],
    }));
    try {
      progressoEmUso().partidaEncerrada({
        partidaId: this.autoridade.matchId,
        iniciadaEm: this.#iniciadaEm,
        terminadaEm: new Date(),
        assentos,
        posicoes,
        pontos,
        // PENALIDADE DO REI (Entrega C): quem levou o K♥ na mão 5, do HISTÓRICO do motor — nunca do cliente.
        capturouRei: capturadorDoRei(m),
        // REGRA 3: as mãos concluídas, do histórico do motor (a regra 2 não lê).
        maosConcluidas: m.history.length,
        // SALA SOLO: credita como `individual_v3` (1 conta + 3 bots), nunca como tradicional online.
        ...(this.#solo ? { solo: true } : {}),
      });
    } catch (e) {
      console.error(`[progresso] registrador falhou ao receber o fim da partida: ${(e as Error)?.name ?? "erro"}`);
    }
    // A partida solo acabou: a conta já pode abrir outra (o Placar Final desta continua visível).
    if (this.#solo) liberarSolo(this.#donoSolo, this);
  }

  #recusar(client: ClienteDoKing, actionId: unknown, code: string, message: string): void {
    enviar(client, "ACTION_REJECTED", {
      // Só volta o que tem a forma de um id: conteúdo arbitrário recebido nunca é devolvido.
      actionId: actionIdValido(actionId) ? actionId : "",
      code,
      message, // humano e curto: NUNCA stack trace, nunca informação de outro assento
      stateVersion: this.autoridade.stateVersion,
    });
  }

  /** Fan-out: cada cliente recebe a SUA visão redigida. Nunca uma visão comum difundida. */
  #publicar(causa: Causa): void {
    const m = this.autoridade.estadoAutoritativo();
    // o fim da partida é do MOTOR; a sala só reflete
    if (m?.finished && this.state.status !== "finished") {
      this.state.status = "finished" satisfies StatusDaSala;
      // O PROGRESSO NASCE AQUI, e só aqui: na transição única para `finished`. Nunca em reconexão,
      // nunca em mensagem de cliente, nunca em pedido de próxima mão.
      this.#aoTerminarPartida();
    }
    // instante em que a mão acabou: origem do piso do Placar e dos prazos de auto-ready
    if (m?.hand && m.hand.handScores !== null) {
      if (this.#maoTerminouEm === 0) this.#maoTerminouEm = Date.now();
    } else {
      this.#maoTerminouEm = 0;
      this.#vazaFinalEntraEm = 0;
    }
    // instante em que a mão COMEÇOU: origem do respiro de abertura da última mão. Marcado pela
    // TROCA do número da mão, e não pela ausência de `handScores` — senão cada publicação da
    // mesma mão reiniciaria a contagem e o respiro nunca acabaria.
    if (m?.hand && m.hand.handNumber !== this.#maoEmCurso) {
      this.#maoEmCurso = m.hand.handNumber;
      this.#maoComecouEm = Date.now();
    }
    // A FILA DO CLIENTE, ESPELHADA: quando esta publicação vai entrar na mesa.
    const agora = Date.now();
    const fechadas = m?.hand?.completedTricks.length ?? 0;
    if (causa === "MATCH_STARTED" || causa === "RESYNC" || causa === "RECONNECTED") {
      // Salto: o cliente mostra na hora, sem fila e sem pausa.
      this.#espelhoDaFila = saltarEspelho(agora);
      this.#visivelEm = agora;
    } else {
      // A carta que FECHA a vaza abre a pausa a partir da PRÓPRIA apresentação. O gatilho é a
      // SUBIDA do número de vazas completas — não a causa, que se repete para os quatro clientes.
      const fechou = causa === "CARD_PLAYED" && fechadas > this.#vazasFechadas;
      const r = publicarNoEspelho(this.#espelhoDaFila, {
        chegada: agora,
        pausa: fechou ? pausaDaLeitura(m) : 0,
        viraMao: causa === "HAND_ADVANCED",
      }, TEMPOS.passoDaApresentacao);
      this.#espelhoDaFila = r.espelho;
      this.#visivelEm = r.visivelEm;
      // A vaza que ENCERROU a mão: quando ela entra na mesa é quando a pausa de leitura começa
      // (a cena do Rei, na mão 5). Uma vez só por mão — é a origem do piso do Placar do Rei.
      if (fechou && m?.hand?.handScores != null && this.#vazaFinalEntraEm === 0) {
        this.#vazaFinalEntraEm = r.visivelEm;
      }
    }
    this.#vazasFechadas = fechadas;
    for (const c of this.clients) this.#publicarPara(c as ClienteDoKing, causa);
    // Chegou a todos: o que estava por retomar já foi. Vem ANTES do relógio, que pode precisar tentar de novo.
    this.#versaoPublicada = this.autoridade.stateVersion;
    this.#errosSeguidos = 0;
    this.#novaTentativa?.clear();
    this.#novaTentativa = null;
    this.#reagendar();
    // A mão pode ter acabado agora: os bots entram no consenso na hora, sem esperar prazo.
    if (this.#prontosDosBots()) this.#tentarAvancar();
  }

  #publicarPara(client: ClienteDoKing, causa: Causa): void {
    const dados = client.userData;
    if (!dados) return;
    const view = this.autoridade.visaoDe(dados.seat);
    if (view === null) return;
    this.#ultimaVisao.set(dados.playerId, { seat: dados.seat, mao: view.handNumber });
    enviar(client, "STATE_UPDATE", {
      matchId: this.autoridade.matchId,
      stateVersion: this.autoridade.stateVersion,
      view,
      cause: causa,
    });
  }

  /**
   * Handshake + atribuição de assento.
   *
   * A atribuição é DETERMINÍSTICA: sempre o menor índice livre. Quatro entradas em sequência numa
   * sala vazia produzem 0, 1, 2, 3 — sem sorteio, sem duplicidade, e reprodutível em teste.
   * Quando alguém sai, o assento volta a ser o menor livre e é reaproveitado.
   */
  /**
   * A CREDENCIAL É CONFERIDA ANTES DE ALGUÉM SENTAR.
   *
   * Vive aqui, e não no `onJoin`, por uma razão concreta: verificar assinatura exige buscar a
   * chave pública do emissor, que é assíncrono, e `onJoin` é síncrono. `onAuth` é o único ponto do
   * ciclo em que dá para recusar alguém ANTES de existir assento, estado ou difusão.
   *
   * DOIS MODOS, E O AMBIENTE DECIDE QUAL — não o cliente.
   *
   *   MODO A — sem `SUPABASE_URL`: `true` para todo mundo. É o KING publicado hoje, com
   *            identidade sorteada por sala. Token enviado por um cliente novo é IGNORADO, e
   *            não recusado: não há com o que conferi-lo, e recusar por precaução trancaria a
   *            porta durante a janela em que o servidor novo já está no ar e o provedor ainda
   *            não foi configurado.
   *
   *   MODO B — com `SUPABASE_URL`: credencial válida é OBRIGATÓRIA para humano. Sem token
   *            (4005) e token que não confere (4003) são as duas recusas, com códigos
   *            separados porque pedem frases diferentes ao jogador.
   *
   * POR QUE O MODO B NÃO ADMITE MEIO-TERMO. A primeira versão desta fase deixava entrar sem
   * credencial mesmo com provedor configurado. Parecia gentileza e era um buraco: bastava não
   * mandar token para jogar como ninguém num servidor que anuncia identidade permanente, e
   * duas classes de jogador conviveriam na mesma mesa sem nada no protocolo dizendo isso.
   * Degradar em silêncio é pior que recusar: quem mandou credencial adulterada entraria assim
   * mesmo, como outra pessoa, sem nunca saber — nem o dono da conta saberia que alguém tentou.
   *
   * `true`, E NÃO `null`, NO MODO A. No Colyseus, `onAuth` que devolve valor falsy REPROVA a
   * entrada. A primeira versão devolvia `null` e derrubou 129 testes de sala de uma vez, todos
   * falando de prazos e vazas e nenhum dizendo "a porta está trancada". O valor de retorno
   * significa "pode entrar", não "quem é".
   *
   * A RECONEXÃO NÃO PASSA POR AQUI. Em `@colyseus/core`, o ramo de retorno por `recoveryToken`
   * é anterior à chamada de `onAuth` (ver `Room.ts`, `_onJoin`). É o que faz o MODO B não
   * quebrar quem caiu — e é também o que obriga a tratar o `recoveryToken` pelo que ele é: uma
   * credencial ao portador com alcance de UMA sala, que não prova identidade fora dela.
   */
  async onAuth(
    _client: ClienteDoKing, options?: Partial<OpcoesDeEntrada>,
  ): Promise<IdentidadeVerificada | true> {
    if (this.#mesaForjada) throw new ServerError(CODIGO.MESA_DE_TORNEIO_DESCONHECIDA, "Mesa de torneio desconhecida");
    if (this.#recusaSolo) throw this.#recusaSolo;
    const verificador = verificadorEmUso();
    // Sala solo sem provedor (só se ele sumisse depois da criação): sem conta não há de quem creditar.
    if (!verificador && this.#solo) {
      throw new ServerError(CODIGO.SOLO_INDISPONIVEL, "A partida individual na conta não está disponível neste servidor");
    }
    // Mesa de torneio sem provedor de identidade não tem como saber quem é o dono de cada assento.
    if (!verificador && this.#torneio) {
      throw new ServerError(CODIGO.TORNEIO_EXIGE_CONTA, "O torneio online exige conta verificada");
    }
    if (!verificador) return true;
    let id: IdentidadeVerificada;
    try {
      // `verificar(undefined)` já recusa com o motivo `sem-token`: a ausência de credencial é
      // uma recusa como outra qualquer, e não um caso especial tratado antes da verificação.
      id = await verificador.verificar(options?.accessToken);
    } catch (e) {
      const motivo = e instanceof IdentidadeRecusada ? e.motivo : "assinatura-invalida";
      // O MOTIVO VAI, O TOKEN NÃO. Registrar a credencial inteira num log a transformaria numa
      // chave em texto claro dentro de um arquivo que muita gente lê.
      throw new ServerError(
        motivo === "sem-token" ? CODIGO.CREDENCIAL_AUSENTE : CODIGO.IDENTIDADE_RECUSADA,
        `Identidade recusada: ${motivo}`,
      );
    }
    // AVATAR BLOQUEADO PEDIDO NA ENTRADA: o banco diz, antes de sentar, se esta conta já o liberou. Livre não espera nada.
    const pedido = options?.avatar;
    if (!this.#torneio && typeof pedido === "string" && (AVATARES as readonly string[]).includes(pedido) && !avatarLivre(pedido)) {
      await this.#avatares.ler(id.playerId);
    }
    if (this.#solo) this.#autorizarNaSalaSolo(id.playerId);
    return id;
  }

  /**
   * SALA SOLO: a 1ª conta verificada é a DONA, e reserva a vaga solo dela (uma por conta, somando partida e
   * torneio). Qualquer outra conta é recusada, mesmo com o código. Síncrono, DEPOIS do último `await` do onAuth:
   * duas criações simultâneas da mesma conta nunca passam as duas.
   */
  #autorizarNaSalaSolo(playerId: string): void {
    if (this.#donoSolo === null) {
      if (!reservarSolo(playerId, this)) {
        throw new ServerError(CODIGO.SOLO_JA_ABERTO, "Você já tem uma partida individual aberta. Termine ou saia dela antes de abrir outra.");
      }
      this.#donoSolo = playerId;
      return;
    }
    if (playerId !== this.#donoSolo) throw new ServerError(CODIGO.SOLO_PRIVADO, "Esta é a partida individual de outra pessoa");
  }

  onJoin(client: ClienteDoKing, options?: Partial<OpcoesDeEntrada>): void {
    const versao = options?.protocolVersion ?? PROTOCOL_VERSION;
    if (versao !== PROTOCOL_VERSION) {
      throw new ServerError(
        CODIGO.PROTOCOLO_INCOMPATIVEL,
        `Protocolo incompatível: cliente ${versao}, servidor ${PROTOCOL_VERSION}`,
      );
    }

    const identidade = identidadeDe(client.auth);
    if (this.#torneio) return this.#entrarNaMesaDoTorneio(client, identidade, options);
    if (identidade && this.#abandonaram.has(identidade.playerId)) {
      throw new ServerError(CODIGO.PARTIDA_ABANDONADA, "Você abandonou esta partida e não pode voltar a ela");
    }

    /**
     * UMA IDENTIDADE PERMANENTE, UM ASSENTO POR MESA.
     *
     * A trava vale só para identidade verificada, e isso não é uma exceção: para quem entra sem
     * credencial o `playerId` é sorteado e a colisão é impossível, então a verificação seria um
     * `if` que nunca dá verdadeiro. Guardar na identidade permanente deixa escrito que o risco
     * nasceu com ela.
     */
    const guardado = identidade ? this.state.seats.findIndex((a) => !a.bot && a.playerId === identidade.playerId) : -1;
    if (identidade && this.#conexaoAtiva.has(identidade.playerId) && !this.#assumirReserva(identidade.playerId, guardado)) {
      throw new ServerError(
        CODIGO.JA_ESTA_NA_MESA,
        "Esta conta já está nesta mesa — para continuar noutro aparelho, reconecte.",
      );
    }

    // O LUGAR DA CONTA (guardado por `#guardarLugar`, ou assumido da reserva): ela volta a ele pelo código da
    // sala, e a nenhum outro.
    const seat = guardado >= 0 ? guardado as Seat : this.#assentoPermitido(identidade?.playerId);
    if (seat === null) {
      // No lobby, o `maxClients` já barra o 5º antes de chegar aqui. Em partida, quem barra é esta linha.
      throw new ServerError(CODIGO.SALA_CHEIA, "A sala já tem quatro jogadores");
    }

    /**
     * O `playerId` VEM DO CLAIM VERIFICADO, ou é sorteado.
     *
     * `client.auth` é o que o `onAuth` acima devolveu — já conferido contra a chave pública do
     * emissor. Nunca é algo que o cliente escreveu: a única coisa que ele envia é o token, e um
     * token adulterado nem chega aqui.
     *
     * Sem identidade verificada, cai no comportamento de sempre: um identificador aleatório que
     * vale enquanto a sala existir. É o KING que está no ar hoje, e ele continua funcionando.
     */
    const dados: DadosDaConexao = {
      playerId: identidade?.playerId ?? generateId(),
      sessionToken: generateId(),
      seat,
      identidadePermanente: identidade !== null,
    };
    client.userData = dados;
    this.#sessoes.set(client.sessionId, dados);
    // O que este cliente sabe mostrar: só etiquetas de reação conhecidas, e no máximo as seis.
    if (Array.isArray(options?.recursos)) {
      const sabe = new Set(options.recursos.slice(0, 16).filter((r) => ehReacao(r)));
      if (sabe.size > 0) this.#mostra.set(client.sessionId, sabe);
    }
    this.#conexaoAtiva.set(dados.playerId, client);
    this.#timerOrfa?.clear();
    this.#timerOrfa = null;
    if (guardado >= 0) return this.#retomarLugar(client, dados);

    // O PRIMEIRO humano a entrar é o anfitrião. Se o anfitrião anterior saiu, o assento fica
    // órfão de dono e o próximo a chegar assume — senão ninguém poderia mexer nos bots.
    if (this.#host === null) {
      this.#host = dados.playerId;
      this.#toalhasDoAnfitriao = new Set();
      if (dados.identidadePermanente) void this.#lerMesaDoAnfitriao(dados.playerId);
    }

    const nick = (typeof options?.nick === "string" ? options.nick.trim().slice(0, 40) : "") || `Jogador ${seat + 1}`;
    const assento = this.state.seats[seat];
    assento.playerId = dados.playerId;
    assento.nick = nick;
    assento.connected = true;
    assento.ready = false;
    assento.bot = false;
    assento.host = dados.playerId === this.#host;
    // O AVATAR PEDIDO — OU NENHUM.
    //
    // Antes, um pedido ocupado virava "o próximo livre" e a pessoa entrava com um bicho que não
    // escolheu. Parecia gentil e não era: quem salvou o Sapo no aparelho entrava como Coruja sem
    // ter pedido, e a única forma de perceber era reparar no próprio card. O avatar é identidade,
    // e identidade não se atribui em silêncio.
    //
    // Agora, ocupado significa PENDENTE: o assento fica com `AVATAR_PENDENTE` (string vazia), o
    // cliente é avisado, e a pessoa escolhe conscientemente. Enquanto isso ela senta, vê a sala e
    // conversa — só não fica pronta nem deixa a partida começar. Ver `#identidadePendente`.
    const pedido = avatarValido(options?.avatar);
    const ocupado = this.#avataresEmUso(seat).includes(pedido);
    // BLOQUEADO é como ocupado: a pessoa escolhe outro, sem nenhum bicho trocado em silêncio.
    const bloqueado = !this.#avatares.podeUsar(identidade?.playerId, pedido);
    assento.avatar = ocupado || bloqueado ? AVATAR_PENDENTE : pedido;
    // Cosméticos começam DESLIGADOS e só acendem com a resposta do banco, depois de sentar.
    // Quem sentou tem o prazo cheio a partir da PRÓXIMA decisão. A que já está correndo não é rearmada:
    // sair e voltar renderia tempo.
    this.#vagosAssistidos.delete(seat);
    apagarCosmeticos(assento);
    if (dados.identidadePermanente) void this.#lerCosmeticos(dados.playerId, seat);

    enviar(client, "SERVER_WELCOME", {
      protocolVersion: PROTOCOL_VERSION,
      roomCode: this.state.roomCode,
      roomId: this.roomId,
      you: {
        playerId: dados.playerId,
        sessionToken: dados.sessionToken,
        seat,
        recoveryToken: this.#credencial(client),
        identidadePermanente: dados.identidadePermanente,
      },
    });
    difundir(this, "PLAYER_JOINED", { seat, playerId: dados.playerId, nick }, { except: client });
    if (bloqueado) this.#recusar(client, "", "AVATAR_LOCKED", this.#motivoDoBloqueio(identidade?.playerId, pedido));
    if (this.#solo) this.#prepararSolo();
  }

  /**
   * SALA SOLO: os três lugares restantes recebem bots do SERVIDOR (nome e bicho dele, como no "adicionar bot") e a
   * partida começa já — sem "estou pronto". Avatar pendente (bloqueado) espera a escolha: começa quando ela vier.
   */
  #prepararSolo(): void {
    if (this.state.status !== "lobby") return;
    for (let s = 0; s < ASSENTOS; s++) if (this.state.seats[s].playerId === ASSENTO_VAZIO) this.#sentarBot(s as Seat);
    this.#iniciarSePronto();
  }

  /** Um bot do servidor no assento vazio `seat`. */
  #sentarBot(seat: Seat): void {
    const a = this.state.seats[seat];
    a.playerId = PREFIXO_BOT + seat;
    // O NOME É DO SERVIDOR. Sorteado no frontend, cada cliente veria um nome diferente para o
    // mesmo bot. Aqui ele entra no estado sincronizado e chega igual a todo mundo.
    a.nick = nomeDeBotLivre(this.state.seats.map((x) => x.nick).filter(Boolean));
    a.avatar = avatarDeBot(seat, this.state.seats.filter((x) => x.playerId !== ASSENTO_VAZIO).map((x) => x.avatar));
    a.connected = true;
    a.bot = true;
    // Bot não clica em "estou pronto": ele já nasce pronto. Ver a regra de início.
    a.ready = true;
    a.assisted = false;
    difundir(this, "PLAYER_JOINED", { seat, playerId: a.playerId, nick: a.nick });
  }

  /** O motivo dito à pessoa: o nível só quando o banco respondeu; sem resposta, dizer "nível N" seria um palpite. */
  #motivoDoBloqueio(conta: string | null | undefined, pedido: string): string {
    return this.#avatares.conhecida(conta)
      ? `Esse avatar libera no nível ${NIVEL_DO_AVATAR[pedido as Avatar]}. Escolha outro.`
      : "Não deu para conferir seu nível agora. Escolha um avatar livre ou tente de novo.";
  }

  /** Um avatar bloqueado pedido no lobby: o banco diz se esta conta já o liberou, e só então vale (se ainda couber). */
  async #trocarParaBloqueado(client: ClienteDoKing, dados: DadosDaConexao, pedido: string, vez: number): Promise<void> {
    if (dados.identidadePermanente) await this.#avatares.ler(dados.playerId);
    const assento = this.state.seats[dados.seat];
    if (client.userData !== dados || assento.playerId !== dados.playerId || this.state.status !== "lobby") return;
    if (this.#pedidoDeAvatar.get(dados.playerId) !== vez) return; // outra escolha chegou depois desta
    const conta = dados.identidadePermanente ? dados.playerId : null;
    if (!this.#avatares.podeUsar(conta, pedido)) {
      return this.#recusar(client, "", "AVATAR_LOCKED", this.#motivoDoBloqueio(conta, pedido));
    }
    if (this.#avataresEmUso(dados.seat).includes(pedido)) return this.#recusar(client, "", "AVATAR_TAKEN", "Esse avatar já está em uso na mesa");
    assento.avatar = pedido;
    if (this.#solo) this.#iniciarSePronto();
  }

  /**
   * Queda de conexão (ou saída). O Colyseus chama `onDrop` na perda; `onLeave` só quando a saída
   * é DEFINITIVA — ou seja, quando a janela de reconexão termina.
   *
   * Regra adotada:
   *   • saída CONSENTIDA no lobby  → libera o assento na hora (comportamento da Fase 5)
   *   • qualquer outra queda       → o assento é RESERVADO e ninguém mais pode ocupá-lo
   *
   * Quem cai durante a partida mantém o assento até o fim dela. Só quem ABANDONA (`CLIENT_ABANDON` e a
   * saída consentida, em `onLeave`) perde o lugar, que passa a um bot (01/12/2026).
   */
  async onDrop(client: ClienteDoKing, code?: number): Promise<void> {
    const dados = client.userData;
    if (!dados) return;
    // Socket obsoleto (já substituído por uma conexão mais nova): não mexe em nada.
    if (this.#conexaoAtiva.get(dados.playerId) !== client) return;

    if (this.#torneio) return this.#quedaNaMesaDoTorneio(client, dados, code);

    if (code === CloseCode.CONSENTED && this.state.status === "lobby") {
      this.#liberarAssento(dados);
      return;
    }

    this.#marcarQueda(dados, code);

    const espera = this.allowReconnection(client, "manual");
    const reserva = { espera, assumida: false };
    this.#reservas.set(dados.playerId, reserva);

    // No LOBBY o assento é reservado por um prazo: ninguém está no meio de uma partida, e um
    // assento preso para sempre travaria a sala dos amigos. Em PARTIDA a reserva não expira —
    // o assento continua sendo do humano até o fim (decisão D1).
    let prazo: { clear(): void } | null = null;
    if (this.state.status === "lobby") {
      prazo = this.clock.setTimeout(
        // A partida pode ter começado enquanto a pessoa estava fora: aí a reserva já não expira.
        () => { if (this.state.status === "lobby") espera.reject(new Error("prazo de reserva do lobby esgotado")); },
        TEMPOS.lobbyReservaAposQueda,
      );
    }

    try {
      await espera;
      prazo?.clear();
    } catch {
      prazo?.clear();
      if (reserva.assumida) return; // a conta já está de volta ao lugar, por outra conexão
      // Em partida, a espera só falha sozinha quando a conexão cai antes de confirmar uma volta: não é abandono.
      if (this.state.status === "playing") this.#guardarLugar(dados);
      else this.#liberarAssento(dados);
    } finally {
      if (this.#reservas.get(dados.playerId) === reserva) this.#reservas.delete(dados.playerId);
    }
  }

  /**
   * A CONTA VOLTA PELO CÓDIGO, sem a credencial (01/12/2026): outro aparelho, dados apagados, ou uma volta antiga
   * que não diz de que conta é. Quem prova de quem é o lugar é a conta VERIFICADA, e só vale com a partida em
   * curso e NINGUÉM conectado no lugar: uma conexão viva nunca é derrubada por aqui. A reserva acaba, e a
   * credencial antiga deixa de valer. Nenhum prazo de jogada muda. Devolve se o lugar pode ser retomado.
   */
  #assumirReserva(playerId: string, seat: number): boolean {
    if (this.state.status !== "playing" || seat < 0 || this.state.seats[seat].connected) return false;
    const reserva = this.#reservas.get(playerId);
    if (!reserva) return false;
    reserva.assumida = true;
    this.#reservas.delete(playerId);
    this.#esquecerConexoes(playerId);
    reserva.espera.reject(new Error("a conta voltou pelo código"));
    return true;
  }

  /** A conexão caiu: o lugar continua da pessoa, e o resto da mesa fica sabendo. */
  #marcarQueda(dados: DadosDaConexao, code?: number): void {
    this.state.seats[dados.seat].connected = false;
    difundir(this, "PLAYER_CONNECTION", { seat: dados.seat, connected: false });
    this.#armarTimerDeSalaOrfa();
    // Uma queda NÃO reagenda PLAY nem TRUMP: o prazo é do ESTADO, não da conexão — é o que
    // impede transformar "cair" em pedir tempo (decisão D3). O relógio de READY é a exceção
    // legítima: quem sumiu passa a ter o prazo CURTO, o que encurta a espera dos outros.
    if (this.#pendencia?.tipo === "READY") this.#reagendar();
    this.#noticiarQueda(dados, code);
  }

  /**
   * Sem volta pela credencial (a conexão caiu antes de confirmar uma volta, ou a pessoa saiu sem pedir o
   * abandono), com a partida em curso: o lugar continua da CONTA, que volta a ele pelo código. Enquanto isso, vale a regra de quem caiu.
   * Um convidado sem conta não tem como provar que o lugar é dele: ele fica vago, como antes.
   */
  #guardarLugar(dados: DadosDaConexao): void {
    if (this.#encerrando || !dados.identidadePermanente) return this.#liberarAssento(dados);
    if (this.state.seats[dados.seat].playerId !== dados.playerId) return;
    this.#esquecerConexoes(dados.playerId);
    // Sem reserva no framework, a sala vazia seria desfeita na hora. Daqui em diante, quem a encerra é o prazo
    // da sala vazia (`salaOrfa`), como sempre.
    this.autoDispose = false;
  }

  #esquecerConexoes(playerId: string): void {
    for (const [sid, d] of this.#sessoes) {
      if (d.playerId === playerId) { this.#sessoes.delete(sid); this.#mostra.delete(sid); }
    }
    this.#conexaoAtiva.delete(playerId);
  }

  // ══════════════════ NOTÍCIAS DA MESA (salas comuns, 01/12/2026) ══════════════════
  //
  // Um fato por vez, depois de acontecer, só aos outros e só com a partida em curso. Nada é guardado nem
  // reenviado, e nenhum prazo, vez ou assento depende disto.

  /** Nunca lança: avisar não pode impedir uma queda, uma volta ou uma substituição. */
  #noticiar(tipo: TipoDePresenca, de: string, nome: string, seat: Seat): void {
    if (this.#torneio || this.#encerrando || this.state.status !== "playing") return;
    try {
      for (const c of this.clients) {
        if (c.userData && c.userData.playerId !== de) enviar(c, "PLAYER_PRESENCE", { tipo, nome, seat, restaMs: null });
      }
    } catch (e) {
      registrarErroContido("mesa", e, "notícia da mesa");
    }
  }

  /**
   * A ausência de propósito (e a saída sem abandono) é contada na hora. A queda espera um pouco: recarregar a
   * página não avisa ninguém.
   */
  #noticiarQueda({ playerId, seat }: { playerId: string; seat: Seat }, code?: number): void {
    if (this.state.status !== "playing" || this.#foraDaMesa.has(playerId)) return;
    const contar = (tipo: "ausente" | "caiu") => {
      this.#quedasAContar.delete(playerId);
      const a = this.state.seats[seat];
      if (a.playerId !== playerId || a.connected || this.state.status !== "playing") return;
      this.#foraDaMesa.add(playerId);
      this.#noticiar(tipo, playerId, a.nick, seat);
    };
    this.#quedasAContar.get(playerId)?.clear();
    if (code === FECHAMENTO_POR_AUSENCIA || code === CloseCode.CONSENTED) return contar("ausente");
    this.#quedasAContar.set(playerId, this.clock.setTimeout(() => contar("caiu"), TEMPOS.avisoDeQueda));
  }

  #cancelarAvisoDeQueda(playerId: string): void {
    this.#quedasAContar.get(playerId)?.clear();
    this.#quedasAContar.delete(playerId);
  }

  /**
   * "Retornou" só depois que o aparelho da pessoa CONFIRMA a volta. Uma volta que cai antes disso não conta: ela
   * continua fora, e a queda não é contada de novo.
   */
  #noticiarVolta(client: ClienteDoKing, dados: DadosDaConexao): void {
    const { playerId, seat } = dados;
    if (!this.#foraDaMesa.has(playerId)) return;
    this.clock.setTimeout(() => {
      if (this.#conexaoAtiva.get(playerId) !== client || !this.clients.includes(client)) return;
      if (client.state !== ClientState.JOINED) return this.#noticiarVolta(client, dados);
      if (this.#foraDaMesa.delete(playerId)) this.#noticiar("voltou", playerId, this.state.seats[seat].nick, seat);
    }, ESPERA_DA_CONFIRMACAO_MS);
  }

  /**
   * Queda numa mesa de torneio: o assento NUNCA é liberado e a sala não morre órfã. Quem caiu tem
   * uma janela de reconexão pelo token da sala; passada ela, volta entrando de novo com a conta
   * (`#entrarNaMesaDoTorneio`). Enquanto isso, a regra de sempre: no primeiro prazo estourado o
   * assento passa a ASSISTIDO e o servidor joga por ele.
   */
  async #quedaNaMesaDoTorneio(client: ClienteDoKing, dados: DadosDaConexao, code?: number): Promise<void> {
    this.state.seats[dados.seat].connected = false;
    difundir(this, "PLAYER_CONNECTION", { seat: dados.seat, connected: false });
    this.#aoSairDaMesaDoTorneio(dados.seat);
    if (code === CloseCode.CONSENTED) return; // saiu de propósito ("Voltar à chave"): volta pela conta
    try {
      await this.allowReconnection(client, 120);
    } catch {
      // A janela fechou. O assento continua dele; nada a liberar.
    }
  }

  /** Sala sem nenhuma conexão viva morre — senão reconexões pendentes a manteriam para sempre. */
  #armarTimerDeSalaOrfa(): void {
    // Mesa de torneio vai até o fim da partida, assistida se preciso, e morre pelo próprio descarte.
    if (this.#torneio) return;
    this.#timerOrfa?.clear();
    this.#timerOrfa = null;
    if (this.clients.length > 0) return;
    this.#timerOrfa = this.clock.setTimeout(() => {
      if (this.clients.length === 0) void this.disconnect();
    }, TEMPOS.salaOrfa);
  }

  /**
   * O mesmo jogador voltou, num socket NOVO. A identidade não vem do socket: vem da sessão que
   * o `recoveryToken` reabriu. O assento é RESTAURADO, nunca escolhido pelo cliente.
   */
  onReconnect(client: ClienteDoKing): void {
    const dados = this.#sessoes.get(client.sessionId);
    if (!dados) {
      // A sessão foi substituída (a conta entrou por outro aparelho) ou encerrada, mas a credencial
      // antiga ainda valia para o framework, que já copiou o `userData` dela. Sem ele, e fechada, esta
      // conexão não joga nem recebe visão.
      client.userData = undefined;
      client.leave(CloseCode.CONSENTED);
      return;
    }

    // A conexão NOVA vence. A ORDEM importa: registrar a nova PRIMEIRO faz a guarda de
    // `onDrop`/`onLeave` já enxergar o socket anterior como obsoleto — se fosse ao contrário,
    // fechá-lo dispararia a liberação do próprio assento que estamos restaurando.
    const anterior = this.#conexaoAtiva.get(dados.playerId);
    this.#conexaoAtiva.set(dados.playerId, client);
    if (anterior && anterior !== client && this.clients.includes(anterior)) {
      anterior.leave(CloseCode.CONSENTED);
    }

    // Mesa de torneio: quem abandonou (prazo de ausência esgotado) não volta nem pelo token da sala.
    if (this.#torneio?.podeSentar?.(dados.playerId) === false) {
      this.#conexaoAtiva.delete(dados.playerId);
      client.leave(CloseCode.CONSENTED);
      return;
    }
    client.userData = dados;
    this.#timerOrfa?.clear();
    this.#timerOrfa = null;
    this.#retomarLugar(client, dados);
    // Mesa de torneio ainda esperando os humanos: quem voltou pode ser o último que faltava.
    if (this.#torneio && this.state.status === "lobby") this.#iniciarMesaDoTorneio(false);
  }

  /** A pessoa está de novo no lugar dela, pela credencial ou pela conta. */
  #retomarLugar(client: ClienteDoKing, dados: DadosDaConexao): void {
    const assento = this.state.seats[dados.seat];
    assento.connected = true;
    // O humano voltou: a assistência contínua termina AQUI. A próxima decisão é dele, com prazo
    // cheio. O que o bot já fez continua valendo — o estado autoritativo vence, sem rollback.
    assento.assisted = false;
    difundir(this, "PLAYER_CONNECTION", { seat: dados.seat, connected: true });
    this.#sentouNoTorneio(dados.playerId);
    if (this.#pendencia?.tipo === "READY") this.#reagendar();

    enviar(client, "SERVER_WELCOME", {
      protocolVersion: PROTOCOL_VERSION,
      roomCode: this.state.roomCode,
      roomId: this.roomId,
      you: { ...dados, recoveryToken: this.#credencial(client) },
    });
    // estado ATUAL, nunca o de antes da queda
    this.#publicarPara(client, "RECONNECTED");
    this.#cancelarAvisoDeQueda(dados.playerId);
    this.#noticiarVolta(client, dados);
  }

  /**
   * A conexão acabou sem reserva. Nem sempre é abandono: só a saída consentida de quem o PEDIU
   * (`CLIENT_ABANDON`). O framework também chama isto quando a conexão cai no meio de uma volta, para todos ao
   * desfazer a sala, e para um cliente anterior, cujo "Sair" não pergunta nada.
   */
  onLeave(client: ClienteDoKing, code?: number): void {
    const dados = client.userData;
    if (!dados) return;
    if (this.#conexaoAtiva.get(dados.playerId) !== client) return; // socket obsoleto
    if (this.#torneio) {
      // Mesa de torneio: o assento é dele até o fim. Só a conexão deixa de existir.
      this.#conexaoAtiva.delete(dados.playerId);
      const assento = this.state.seats[dados.seat];
      if (assento.connected) {
        assento.connected = false;
        difundir(this, "PLAYER_CONNECTION", { seat: dados.seat, connected: false });
        this.#aoSairDaMesaDoTorneio(dados.seat);
      }
      // Partida encerrada e ninguém mais olhando o Placar: a sala já cumpriu o papel.
      if (this.state.status === "finished" && this.clients.length === 0) void this.disconnect();
      return;
    }
    if (this.state.status !== "playing" || this.#encerrando) this.#liberarAssento(dados);
    else if (code === CloseCode.CONSENTED && this.#pediuAbandono.has(client)) {
      this.#substituirPorBot(dados);
      // SALA SOLO abandonada: não sobra ninguém para jogar contra os bots. A sala se desfaz já (sem XP: a partida
      // não terminou) e a conta pode abrir outra. Numa sala comum, quem ficou segue jogando, como sempre.
      if (this.#solo) { void this.disconnect(); return; }
    }
    else if (!dados.identidadePermanente) this.#liberarAssento(dados);
    else {
      this.#marcarQueda(dados, code);
      this.#guardarLugar(dados);
    }
    // Quem sai de vez pode ser a última conexão viva, com outro lugar reservado para quem só caiu.
    this.#armarTimerDeSalaOrfa();
  }

  /**
   * ABANDONO (decisão do dono, 01/12/2026): um BOT fica com o lugar até o fim, na hora. Cartas, pontos, mão e
   * vez são do ASSENTO e não mudam. O nome e o avatar também ficam: são os do placar desta partida, e o selo de
   * bot diz quem joga agora. Com uma pessoa só, a partida segue até o fim: o mínimo de 2 vale para começar.
   *
   * O XP não muda: ele nasce do elenco congelado no início, em que o lugar continua sendo de quem saiu
   * (desconectado), e as jogadas do bot não são jogadas próprias de ninguém.
   */
  #substituirPorBot(dados: DadosDaConexao): void {
    const assento = this.state.seats[dados.seat];
    if (assento.playerId !== dados.playerId) return;
    const evento = { seat: dados.seat, playerId: dados.playerId, nick: assento.nick };
    this.#esquecerConexoes(dados.playerId);
    this.#cancelarAvisoDeQueda(dados.playerId);
    this.#foraDaMesa.delete(dados.playerId);
    this.#abandonaram.add(dados.playerId);
    assento.playerId = PREFIXO_BOT + dados.seat;
    assento.bot = true;
    assento.connected = true;
    assento.assisted = false;
    apagarCosmeticos(assento);
    if (this.#host === dados.playerId) this.#passarAnfitriao();
    difundir(this, "PLAYER_LEFT", evento);
    // O prazo da jogada em curso só pode ENCURTAR. No Placar, o bot já entra pronto; o piso continua valendo.
    if (this.#pendencia?.tipo === "READY") {
      this.#prontosDosBots();
      if (!this.#tentarAvancar()) this.#reagendar();
    } else this.#encurtarPrazo(dados.seat);
    this.#noticiar("substituido", dados.playerId, evento.nick, dados.seat);
  }

  /** Desfazer a sala fecha todas as conexões como "saída": isso não é abandono de ninguém. */
  disconnect(closeCode?: number): Promise<unknown> {
    this.#encerrando = true;
    // `#guardarLugar` pode ter desligado isto com um temporizador do framework pendente. Religar o renova: sem
    // isso, em casos raros, o framework nunca terminaria de desfazer a sala.
    if (!this.#torneio && !this.autoDispose) this.autoDispose = true;
    return super.disconnect(closeCode);
  }

  #liberarAssento(dados: DadosDaConexao): void {
    const assento = this.state.seats[dados.seat];
    if (assento.playerId !== dados.playerId) return; // o assento já é de outra pessoa
    const evento = { seat: dados.seat, playerId: dados.playerId, nick: assento.nick };
    this.#esvaziarAssento(assento);
    this.#esquecerConexoes(dados.playerId);
    this.#cancelarAvisoDeQueda(dados.playerId);
    this.#foraDaMesa.delete(dados.playerId);
    if (this.#host === dados.playerId) this.#passarAnfitriao();
    difundir(this, "PLAYER_LEFT", evento);
    // Como em qualquer queda: só o Placar é rearmado, e o prazo dele conta do fim da mão. A jogada em curso
    // mantém o prazo: senão, ocupar e largar um lugar vago em sequência pararia a mesa. Se os quatro já
    // estavam prontos, vale o piso do Placar, e não o prazo do lugar que ficou vago.
    if (this.#pendencia?.tipo === "READY" && !this.#tentarAvancar()) this.#reagendar();
  }

  /** Zera um assento. Campo a campo, NUNCA `Object.assign` de outra instância de Schema. */
  #esvaziarAssento(assento: AssentoPublico): void {
    assento.playerId = ASSENTO_VAZIO;
    assento.nick = "";
    assento.connected = false;
    assento.ready = false;
    assento.assisted = false;
    assento.bot = false;
    assento.host = false;
    assento.avatar = AVATAR_PADRAO;
    apagarCosmeticos(assento);
    // o histórico de mensagens não pode punir quem sentar aqui depois
    this.#ritmoSocial.esquecer(assento.seat);
    for (const k of [...this.#reacaoNaMao.keys()]) if (k.startsWith(`${assento.seat}:`)) this.#reacaoNaMao.delete(k);
  }

  /**
   * Os cosméticos de quem acabou de sentar, pelo BANCO. Assíncrono e sem lançar: a entrada já
   * aconteceu, e a resposta só vale se o assento ainda for da MESMA pessoa — quem saiu antes de o
   * banco responder não deixa moldura para quem sentou no lugar.
   */
  async #lerCosmeticos(playerId: string, seat: Seat): Promise<void> {
    const c = await cosmeticosEmUso().doJogador(playerId).catch(() => null);
    const assento = this.state.seats[seat];
    if (!c || assento.playerId !== playerId) return;
    assento.estiloMoldura = c.moldura;
    assento.reacoes = c.reacoes.join(",");
    // os dois campos da Entrega B, para o cliente que só os conhece: "tem moldura" e "tem a coroa"
    assento.moldura = c.moldura !== "";
    assento.coroa = c.reacoes.includes(REACAO_DA_COROA);
  }

  /**
   * O anfitrião saiu. Passa o posto ao próximo HUMANO sentado — sem isso, uma sala com bots
   * ficaria sem ninguém autorizado a mexer na composição, e travada para sempre no lobby.
   */
  #passarAnfitriao(): void {
    this.#host = null;
    for (const a of this.state.seats) a.host = false;
    const proximo = this.state.seats.find((a) => a.playerId !== ASSENTO_VAZIO && !a.bot);
    this.#toalhasDoAnfitriao = new Set();
    if (!proximo) return;
    this.#host = proximo.playerId;
    proximo.host = true;
    // NO LOBBY, a mesa passa a ser a do NOVO anfitrião (a que ele equipou, ou a padrão até o banco
    // responder): uma toalha que só o anterior liberou não fica na mão de quem não a tem. COM A
    // PARTIDA EM CURSO, a mesa fica — trocar a toalha no meio do jogo porque alguém saiu seria ruído.
    if (this.state.status === "lobby") {
      this.#mesaEscolhida = false;
      this.state.tableTheme = TEMA_PADRAO;
    }
    const permanente = [...this.#sessoes.values()].some((d) => d.playerId === proximo.playerId && d.identidadePermanente);
    if (permanente) void this.#lerMesaDoAnfitriao(proximo.playerId);
  }

  /**
   * A MESA DO ANFITRIÃO, pelo banco: as toalhas liberadas e, enquanto ninguém escolheu a mesa desta
   * sala e ela ainda está no lobby, a toalha que ele equipou. Assíncrono e sem lançar; a resposta só
   * vale se ele ainda for o anfitrião.
   */
  async #lerMesaDoAnfitriao(playerId: string): Promise<void> {
    const m = await cosmeticosEmUso().mesaDoJogador?.(playerId).catch(() => null);
    if (!m || this.#host !== playerId) return;
    this.#toalhasDoAnfitriao = new Set(m.liberadas);
    if (!this.#mesaEscolhida && this.state.status === "lobby" && (TEMAS_DA_MESA as readonly string[]).includes(m.toalha)) {
      this.state.tableTheme = m.toalha;
    }
  }

  /**
   * Bots não pedem a próxima mão — eles já estão prontos assim que a mão acaba.
   * Devolve `true` se marcou alguém, para quem chamou saber se vale tentar avançar.
   */
  #prontosDosBots(): boolean {
    const m = this.autoridade.estadoAutoritativo();
    if (!m?.hand || m.hand.handScores === null) return false;
    let mudou = false;
    for (const a of this.state.seats) {
      if (!a.bot || a.ready) continue;
      const r = this.autoridade.marcarPronto(a.seat as Seat, assinaturaDoServidor(a.playerId), {
        actionId: "bot:ready:" + a.seat + ":" + m.hand.handNumber,
      });
      if (r.ok) mudou = true;
    }
    if (!mudou) return false;
    this.#refletirProntos(this.autoridade.prontos);
    difundir(this, "READY_STATE", { handNumber: m.hand.handNumber, ready: this.autoridade.prontos });
    return true;
  }

  /** `roomCode:token` — o formato que o SDK espera em `reconnect()`. */
  #credencial(client: ClienteDoKing): string {
    return `${this.roomId}:${(client as unknown as { reconnectionToken: string }).reconnectionToken}`;
  }

  /**
   * Todo id que esta sala conhece: assentos (inclusive o reservado de quem caiu), sessões e elenco. A
   * sala ENCERRADA não protege ninguém: o crédito dela nasceu na transição para `finished` (outbox ou
   * crédito em voo) e ela não joga de novo.
   */
  #idsConhecidos(): string[] {
    if (this.state.status === "finished") return [];
    return [
      ...this.state.seats.map((a) => a.playerId),
      ...[...this.#sessoes.values()].map((d) => d.playerId),
      ...this.#elenco.filter((e) => !e.bot).map((e) => e.playerId),
    ];
  }

  onDispose(): void {
    if (this.#mesaForjada || this.#recusaSolo) return; // nunca existiu de fato
    if (this.#solo) liberarSolo(this.#donoSolo, this);
    // Mesa de torneio que morre sem ter reportado (derrubada, encerrada pelo torneio): o coordenador
    // decide se reabre — do início, com cartas novas — ou se já não importa.
    this.#timerDeChegada?.clear();
    this.#novaTentativa?.clear();
    for (const t of this.#quedasAContar.values()) t.clear();
    if (this.#torneio && !this.#resultadoReportado) {
      try { this.#torneio.aoPerder(); } catch { /* o coordenador não derruba o descarte */ }
    }
    esquecerSala(this);
    // a sala morreu: nada de estado autoritativo sobrevivendo ao processo
    this.autoridade = new AutoridadeDaPartida();
    liberarCodigo(this.state?.roomCode ?? "");
  }

  /**
   * O assento de quem entra: o menor livre. Exceção: com uma mão em andamento, quem já viu as cartas de
   * um assento NESTA mão só volta a ele. Se ele estiver ocupado, a entrada espera a mão seguinte, para
   * a mesma pessoa não conhecer as cartas de dois assentos ao mesmo tempo.
   */
  #assentoPermitido(playerId: string | undefined): Seat | null {
    const livre = this.primeiroAssentoLivre();
    const visto = playerId === undefined ? undefined : this.#ultimaVisao.get(playerId);
    const h = this.autoridade.estadoAutoritativo()?.hand;
    if (!visto || !h || h.handScores !== null || visto.mao !== h.handNumber) return livre;
    if (this.state.seats[visto.seat].playerId === ASSENTO_VAZIO) return visto.seat;
    if (livre === null) return null;
    throw new ServerError(CODIGO.SALA_CHEIA, "Seu lugar já foi ocupado. Tente de novo na próxima mão.");
  }

  /** Menor índice livre, ou `null` se os quatro estiverem ocupados. */
  private primeiroAssentoLivre(): Seat | null {
    for (let s = 0; s < ASSENTOS; s++) {
      if (this.state.seats[s].playerId === ASSENTO_VAZIO) return s as Seat;
    }
    return null;
  }
}

function assentoVazio(seat: number): AssentoPublico {
  const a = new AssentoPublico();
  a.seat = seat;
  a.playerId = ASSENTO_VAZIO;
  a.nick = "";
  a.connected = false;
  a.ready = false;
  a.assisted = false;
  a.bot = false;
  a.host = false;
  a.avatar = AVATAR_PADRAO;
  apagarCosmeticos(a);
  return a;
}

/** Sem cosmético nenhum: o estado de quem acabou de sentar (até o banco responder) e do assento vazio. */
function apagarCosmeticos(a: AssentoPublico): void {
  a.moldura = false;
  a.coroa = false;
  a.estiloMoldura = "";
  a.reacoes = "";
}

/** As reações de nível que o banco liberou para este assento. */
function reacoesDoAssento(a: AssentoPublico): string[] {
  return a.reacoes ? a.reacoes.split(",") : [];
}
