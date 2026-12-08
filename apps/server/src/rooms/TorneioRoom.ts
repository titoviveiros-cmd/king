// TorneioRoom — o MINI-TORNEIO ONLINE: lobby, chave e coordenação das mesas.
//
// ═══════════════════ O QUE ESTA SALA É, E O QUE ELA NÃO É ═══════════════════
//
// Ela NÃO joga carta nenhuma. Cada partida do torneio é uma KingRoom de verdade — o mesmo motor, o
// mesmo relógio autoritativo, a mesma reconexão do multiplayer privado —, aberta por esta sala com
// um bilhete de uso único (`torneio/mesasDoTorneio.ts`) e jogada pelos humanos daquela mesa. As
// mesas sem humano são jogadas aqui mesmo, pelo motor, em fatias que devolvem a vez ao laço.
//
// Esta sala é a AUTORIDADE do torneio: quem está inscrito, quem confirmou, o sorteio do elenco, que
// mesa está aberta, o resultado de cada uma (recebido SÓ da sala que jogou, pela chave da tentativa),
// o avanço de fase, a eliminação e o campeão. A regra disso tudo vive em `torneio/coordenador.ts`,
// puro; aqui ficam a rede, os prazos, a persistência e a abertura das mesas.
//
// O ESTADO SINCRONIZADO é público e não carrega conta de ninguém: participantes aparecem pelo índice
// na chave, com nome, bicho, humano/bot, conectado e eliminado. Semente, chaves de tentativa e
// `playerId` ficam no processo. Quem é "você" vai só para você, em `TORNEIO_VOCE`.
import { randomBytes, randomUUID } from "node:crypto";
import { CloseCode, Room, ServerError, matchMaker, type Client } from "colyseus";
import { ArraySchema, schema } from "@colyseus/schema";
import { partidaDeBots, type FatosDaMesa } from "@king/engine";
import { baralhoSeguro } from "../match/baralho.js";
import { protegerEntrada, registrarErroContido } from "./contencao.js";
import { IdentidadeRecusada, verificadorEmUso, type IdentidadeVerificada } from "../auth/identidade.js";
import { AVATARES, avatarLivre } from "./identidade.js";
import { AvataresDaSala } from "./avataresDaConta.js";
import {
  CODIGO, PROTOCOL_VERSION,
  type DefinirAvatar, type DefinirConfirmacao, type DefinirTemaDaMesa, type OpcoesDoTorneio,
  type ServidorParaClienteTorneio, type TipoDePresenca,
} from "../protocol/index.js";
import {
  AVISO_DE_ABANDONO, abandonarDeVez, abandonou, abrirMesa, elegiveisDoIntervalo, emIntervalo, fecharIntervaloSeAcabou,
  marcarPronto, prazoDeVolta, restoDoIntervalo, resumoDeDuracao, aplicarPresenca, capacidade, confirmar, criarTorneio, definirAvatar, definirToalha,
  desinscrever, eliminado, expirarSeVencido, faseAtual, humanosAtivos, humanosDaMesa, iniciar, inscrever, interromper, marcarAusente,
  marcarDecisaoAutomatica, marcarPresente, mesaAtualDe, mesaPorId, mesasParaAbrir, novaSementeDasMesas, participanteDe, perderMesa,
  podeVoltar, prepararPresencaNaRecuperacao, registrarAtividade, registrarGestoHumano, registrarJogadaHumana, registrarResultado,
  sorteioDaSemente, sorteioSeguro, temHumano, toalhaDoTorneio, totalDeFases, usarToalhaEquipada,
  type MesaOnline, type SorteioPublico, type TorneioOnline,
} from "../torneio/coordenador.js";
/** A frase da saída definitiva (escolha da pessoa, já confirmada na tela). */
export const AVISO_DE_SAIDA_DEFINITIVA = "Você saiu do torneio. Um bot assumiu o seu lugar até o fim, e os demais seguem jogando.";
import { armazemEmUso } from "../torneio/armazem.js";
import { aceitaRetirada, depositarMesa, type MesaQueAceitaRetirada } from "../torneio/mesasDoTorneio.js";
import { creditoDoTorneio, fimCoerente } from "../torneio/xpDoTorneio.js";
import { cosmeticosEmUso } from "../progresso/cosmeticos.js";
import { politicaAtiva } from "../progresso/politicaDeXp.js";
import { regraXp3Ativa } from "../progresso/regra3.js";
import { liberarSolo, reservarSolo, soloDisponivel } from "./solo.js";
import { lancamentoDaMesaV3 } from "../torneio/xpDaMesa.js";
import { progressoEmUso } from "../progresso/servico.js";
import { SALA_KING } from "./nomesDasSalas.js";
import { ehFormato } from "@king/engine";

// ═══════════════════════════════ LIMITES OPERACIONAIS ═══════════════════════════════

export const CAPACIDADE_PADRAO = Object.freeze({
  /**
   * Torneios vivos ao mesmo tempo (lobby + andamento). Uma Copa com 32 humanos abre até 8 mesas
   * simultâneas; 12 torneios cheios seriam ~96 mesas — muito acima do que o KING vê hoje, e ainda
   * um teto que impede um abuso de transformar a VPS em fila. Medido em `torneioCarga.test.ts`.
   */
  torneiosAtivos: 12,
  /** Criações por conta numa janela: impede uma conta de abrir lobbies em série. */
  criacoesPorConta: 3,
  janelaDeCriacaoMs: 10 * 60_000,
  /** Mensagens por conexão por segundo (avatar, confirmar, iniciar). */
  mensagensPorSegundo: 8,
  /** Quanto um torneio encerrado fica de pé para a chave final ser vista. */
  retencaoAposFimMs: 15 * 60_000,
  /** Janela de reconexão rápida (token da sala). Depois dela, a volta é pela conta + código. */
  reconexaoSegundos: 120,
  /**
   * Intervalo da ronda (expiração e PRESENÇA). 15 s: o abandono de 5 min (ausência ou inatividade) é
   * declarado entre 5:00 e 5:15 — e a porta fecha no instante exato de qualquer jeito (`podeVoltar` no
   * onAuth, na entrada da mesa e em cada gesto na mesa).
   */
  rondaMs: 15_000,
  /**
   * Quanto uma queda espera antes de virar notícia na mesa: recarregar ou oscilar por um instante não avisa
   * ninguém. Só atrasa o AVISO. A ausência continua contando do instante da queda.
   */
  avisoDeQuedaMs: 3_000,
});

/** Os limites EM USO. Mutáveis só para teste (mesmo padrão de `match/tempos.ts`). */
export const CAPACIDADE_DO_SERVIDOR: { -readonly [K in keyof typeof CAPACIDADE_PADRAO]: number } = { ...CAPACIDADE_PADRAO };
/** Só para testes. */
export function configurarCapacidade(p: Partial<typeof CAPACIDADE_DO_SERVIDOR>): void { Object.assign(CAPACIDADE_DO_SERVIDOR, p); }
export function restaurarCapacidade(): void {
  Object.assign(CAPACIDADE_DO_SERVIDOR, CAPACIDADE_PADRAO);
  sementeDeTeste = null;
  criacoes.clear();
}
/**
 * SÓ PARA TESTE: fixa a semente e a chave do PRÓXIMO torneio criado (é o que permite provar "dois
 * humanos na mesma mesa" e "em mesas diferentes"). Não fixa carta nenhuma. Produção nunca chama.
 */
let sementeDeTeste: number | null = null;
export function configurarSementeDoProximoTorneio(s: number | null): void { sementeDeTeste = s; }

/** Código do torneio: 6 dígitos — nunca colide com o de 4 dígitos da sala comum. */
const TAMANHO_DO_CODIGO = 6;
const codigosEmUso = new Set<string>();
function reservarCodigoDeTorneio(exigido?: string): string {
  // Na RECUPERAÇÃO o código é o do torneio, e só ele: quem tem o convite volta pelo mesmo número.
  // Ocupado é falha da recuperação — trocar o código em silêncio deixaria os participantes sem
  // caminho de volta.
  if (exigido !== undefined) {
    if (!/^\d{6}$/.test(exigido) || codigosEmUso.has(exigido)) throw new Error("código do torneio recuperado indisponível");
    codigosEmUso.add(exigido);
    return exigido;
  }
  for (let i = 0; i < 200; i++) {
    const c = String(randomBytes(4).readUInt32LE() % 10 ** TAMANHO_DO_CODIGO).padStart(TAMANHO_DO_CODIGO, "0");
    if (!codigosEmUso.has(c)) { codigosEmUso.add(c); return c; }
  }
  throw new ServerError(CODIGO.TORNEIO_LIMITE, "Não há código de torneio livre agora");
}

/** As salas de torneio vivas neste processo (para capacidade e "já está em outro torneio"). */
const salasVivas = new Set<TorneioRoom>();
const criacoes = new Map<string, number[]>();

/** O torneio a recuperar no boot, entregue à sala pelo mesmo padrão de bilhete das mesas. */
const recuperacoes = new Map<string, TorneioOnline>();

/**
 * A ÚLTIMA GRAVAÇÃO FALHOU? (disco cheio, permissão mexida). Com o armazém durável e a gravação
 * falhando, nenhum torneio NOVO é aberto — ele não sobreviveria a um reinício, e a persistência é
 * obrigatória. Os que já estão em curso seguem (e o log diz que estão sem rede).
 */
let gravacaoFalhou = false;

/**
 * O PROCESSO ESTÁ SENDO ENCERRADO (pm2 restart/stop, deploy, reboot)? Nesse momento o Colyseus
 * derruba TODAS as salas — mesas e torneios —, e nada disso é o fim do torneio: o arquivo FICA, e
 * mesa derrubada não conta como mesa perdida. O boot seguinte reabre tudo (`recuperarTorneios`).
 *
 * Marcado pelo `index.ts` no `onBeforeShutdown` do servidor; o estado do matchmaker é conferido
 * também, por redundância.
 */
let encerrandoProcesso = false;
export function marcarEncerramentoDoProcesso(sim = true): void { encerrandoProcesso = sim; }
const processoEncerrando = (): boolean =>
  encerrandoProcesso || matchMaker.state === matchMaker.MatchMakerState.SHUTTING_DOWN;

export const torneiosVivos = (): number => salasVivas.size;

// ═══════════════════════════════ ESTADO PÚBLICO ═══════════════════════════════

export const ParticipanteDoTorneio = schema({
  /** No lobby: número de inscrição. Iniciado: índice na chave. */
  id: "number",
  nome: "string",
  avatar: "string",
  humano: "boolean",
  conectado: "boolean",
  confirmado: "boolean",
  anfitriao: "boolean",
  eliminado: "boolean",
}, "ParticipanteDoTorneio");
export type ParticipanteDoTorneio = InstanceType<typeof ParticipanteDoTorneio>;

export const MesaPublicaDoTorneio = schema({
  id: "string",
  fase: "number",
  indice: "number",
  /** Ids de participante por assento. */
  assentos: ["number"],
  /** pendente | jogando | encerrada */
  estado: "string",
  /** Classificação final (ids, do 1º ao 4º) — vazia até o resultado ser confirmado pelo servidor. */
  ordem: ["number"],
  /** Pontos por ASSENTO, na ordem de `assentos`. Vazio até o resultado. */
  pontos: ["number"],
  /** Desempates que aconteceram: `acima,abaixo,criterio`. */
  desempates: ["string"],
}, "MesaPublicaDoTorneio");
export type MesaPublicaDoTorneio = InstanceType<typeof MesaPublicaDoTorneio>;

export const EstadoPublicoDoTorneio = schema({
  protocolVersion: "number",
  codigo: "string",
  formato: "string",
  /** lobby | andamento | encerrado | interrompido */
  status: "string",
  fase: "number",
  totalFases: "number",
  capacidade: "number",
  /** Id do campeão, ou -1. */
  campeao: "number",
  motivo: "string",
  participantes: [ParticipanteDoTorneio],
  mesas: [MesaPublicaDoTorneio],
  /** Intervalo entre fases: a fase que espera para abrir, ou -1 (sem intervalo). Aditivo. */
  intervalo: "number",
  /** Ids de participante que podem tocar "Estou pronto" neste intervalo. */
  aguardados: ["number"],
  /** Ids de participante que já tocaram "Estou pronto". */
  prontos: ["number"],
  /** A toalha das mesas. Aditivo: o cliente anterior a ignora, e o novo não oferece a escolha sem este campo. */
  toalha: "string",
  /**
   * MINI-TORNEIO INDIVIDUAL NA CONTA (08/12/2026). Só o torneio solo o preenche (`true`); nos outros fica ausente.
   * Um servidor anterior ignora o pedido e cria um lobby comum: o cliente percebe pela ausência e volta ao local.
   */
  solo: "boolean",
}, "EstadoPublicoDoTorneio");
export type EstadoPublicoDoTorneio = InstanceType<typeof EstadoPublicoDoTorneio>;

interface DadosDaConexaoNoTorneio {
  playerId: string;
}
type ClienteDoTorneio = Client<{ userData: DadosDaConexaoNoTorneio }>;

function identidadeDe(auth: unknown): IdentidadeVerificada | null {
  if (!auth || typeof auth !== "object") return null;
  const c = auth as Partial<IdentidadeVerificada>;
  return typeof c.playerId === "string" && c.playerId !== "" ? (c as IdentidadeVerificada) : null;
}

const esperar = () => new Promise<void>((r) => setImmediate(r));

export class TorneioRoom extends Room<{ state: EstadoPublicoDoTorneio; client: ClienteDoTorneio }> {
  /** Uma conexão por conta; a capacidade de fato é o formato (conferida no onAuth). */
  maxClients = 64;

  /** SERVER-ONLY. O torneio inteiro, com semente, chaves e contas. NUNCA vai para o Schema. */
  #t!: TorneioOnline;
  /** Quem sorteia o que TODOS veem (chave, nomes e avatares dos bots). Só um teste troca. */
  #sorteio: SorteioPublico = sorteioSeguro;
  /** Conta → conexão ativa. A nova vence. */
  #conexoes = new Map<string, ClienteDoTorneio>();
  /** Os avatares bloqueados que cada conta liberou, pelo banco (01/12/2026). */
  readonly #avatares = new AvataresDaSala();
  /** Quantas escolhas de avatar cada conta já mandou: só a mais nova vale depois de esperar o banco. */
  readonly #pedidoDeAvatar = new Map<string, number>();
  /** Mesa → roomId da KingRoom aberta para ela (tentativa atual). */
  #salasDasMesas = new Map<string, string>();
  #ritmo = new Map<string, { janela: number; n: number }>();
  /** Contas com a conexão CAÍDA, dentro da janela de reconexão (ainda em #conexoes, mas ausentes). */
  #caidos = new Set<string>();
  /**
   * NOTÍCIAS DA MESA: quem os colegas já sabem que está fora, e por quê. É o que garante uma notícia por
   * mudança (sair depois de avisar a ausência, ou reconectar em partes, não repete). Só em memória: nenhum prazo
   * ou assento depende disto.
   */
  #fora = new Map<string, "ausente" | "caiu">();
  /** As toalhas que o anfitrião `#toalhasDe` liberou, pelo banco. As livres valem sempre. */
  #toalhas: ReadonlySet<string> = new Set();
  #toalhasDe: string | null = null;
  #vivo = true;
  #encerrando = false;
  /** O torneio acabou de verdade (não foi só a sala derrubada): o arquivo pode sair. */
  #fimNatural = false;
  /** `false` = havia crédito de XP e ele NÃO foi guardado: o arquivo fica, e o próximo boot tenta de novo. */
  #creditoGuardado = true;
  /** A criação foi recusada: toda entrada recebe esta recusa (ver onCreate). */
  #recusa: ServerError | null = null;
  /** TORNEIO SOLO: a conta dona (a 1ª verificada, ou a participante humana na recuperação). Ninguém mais entra. */
  #donoSolo: string | null = null;

  /** O id do torneio desta sala — para a recuperação nunca abrir duas salas do mesmo torneio. */
  idDoTorneio(): string | undefined {
    return this.#t?.id;
  }

  /** SÓ PARA TESTE E DIAGNÓSTICO: o torneio (cópia, para ninguém mexer por fora). */
  torneioParaTeste(): TorneioOnline {
    return JSON.parse(JSON.stringify(this.#t)) as TorneioOnline;
  }
  /** SÓ PARA TESTE: o roomId da KingRoom de uma mesa. */
  salaDaMesaParaTeste(mesaId: string): string | undefined {
    return this.#salasDasMesas.get(mesaId);
  }

  onCreate(options?: Partial<OpcoesDoTorneio> & { recuperar?: unknown }): void {
    protegerEntrada(this, "torneio");
    const recuperado = typeof options?.recuperar === "string" ? recuperacoes.get(options.recuperar) : undefined;
    // MINI-TORNEIO SOLO: só `solo === true` liga. Fora da regra 3 ou sem identidade, a criação é recusada.
    const pedeSolo = options?.recuperar === undefined && options?.solo === true;
    if (options?.recuperar !== undefined) {
      if (!recuperado) throw new ServerError(CODIGO.TORNEIO_INVALIDO, "Torneio a recuperar desconhecido");
      recuperacoes.delete(options.recuperar as string);
    } else {
      // A RECUSA DA CRIAÇÃO É ENTREGUE NO onAuth. O matchmaking HTTP do Colyseus só sabe responder
      // códigos HTTP; um 4xxx lançado aqui vira "500". A sala recusada não reserva código, não entra
      // na contagem, não aceita ninguém e é descartada vazia pelo próprio framework.
      this.#recusa = pedeSolo && !soloDisponivel()
        ? new ServerError(CODIGO.SOLO_INDISPONIVEL, "O torneio individual na conta não está disponível neste servidor")
        : !verificadorEmUso()
        ? new ServerError(CODIGO.TORNEIO_EXIGE_CONTA, "O torneio online exige conta verificada")
        : salasVivas.size >= CAPACIDADE_DO_SERVIDOR.torneiosAtivos
          ? new ServerError(CODIGO.TORNEIO_LIMITE, "Muitos torneios em andamento agora. Tente daqui a pouco.")
          : !ehFormato(options?.formato)
            ? new ServerError(CODIGO.TORNEIO_INVALIDO, "Formato de torneio desconhecido")
            : null;
      if (this.#recusa) return;
    }

    const codigo = reservarCodigoDeTorneio(recuperado?.codigo);
    this.roomId = codigo;
    this.#t = recuperado ?? criarTorneio({
      id: randomUUID(), codigo, formato: options!.formato as "mini16" | "copa32",
      agora: Date.now(), semente: sementeDeTeste ?? randomBytes(4).readUInt32LE(),
      // As sementes de desempate das mesas: HMAC com 256 bits do crypto, SEMPRE (também com a semente de teste).
      sementeDasMesas: novaSementeDasMesas(),
    });
    if (sementeDeTeste !== null && !recuperado) this.#sorteio = sorteioDaSemente(sementeDeTeste);
    sementeDeTeste = null;
    if (pedeSolo) this.#t.solo = true;
    if (this.#t.solo === true) {
      // Privado: fora de listagem e pareamento; pelo código, só a dona passa do onAuth.
      void this.setPrivate(true);
      // Recuperado: a vaga solo volta a ser da participante humana (uma por conta, também depois do reinício).
      const dona = this.#t.participantes.find((p) => p.humano && p.playerId)?.playerId ?? this.#t.anfitriao;
      if (recuperado && dona) {
        this.#donoSolo = dona;
        if (this.#t.status === "lobby" || this.#t.status === "andamento") reservarSolo(dona, this);
      }
    }
    salasVivas.add(this);
    this.setMetadata({ torneio: true });

    const estado = new EstadoPublicoDoTorneio();
    estado.protocolVersion = PROTOCOL_VERSION;
    estado.codigo = codigo;
    estado.formato = this.#t.formato;
    estado.capacidade = capacidade(this.#t);
    estado.totalFases = totalDeFases(this.#t);
    estado.participantes = new ArraySchema<ParticipanteDoTorneio>();
    estado.mesas = new ArraySchema<MesaPublicaDoTorneio>();
    estado.intervalo = -1;
    estado.aguardados = new ArraySchema<number>();
    estado.prontos = new ArraySchema<number>();
    if (this.#t.solo === true) estado.solo = true;
    this.setState(estado);

    if (recuperado) {
      // REINÍCIO DO SERVIDOR (ou da VPS). A sala volta com o MESMO código e ninguém conectado; não
      // morre por estar vazia — quem decide o fim é a ronda (expiração) ou o próprio torneio.
      this.autoDispose = false;
      if (this.#t.status === "andamento") {
        // As tentativas que estavam em jogo morreram com o processo anterior. Cada uma volta a
        // pendente (e conta como tentativa) e é reaberta do início, cartas NOVAS, chave NOVA — a
        // sala antiga, se reaparecesse, não conseguiria registrar nada.
        for (const m of recuperado.mesas) if (m.estado === "jogando") perderMesa(recuperado, m.id, null, true);
      }
      // Ninguém está conectado à sala recuperada: o prazo de quem estava presente começa AGORA; o de
      // quem já estava ausente continua de onde parou (o reinício não zera contador nenhum).
      prepararPresencaNaRecuperacao(this.#t, Date.now());
      this.#salvar();
      this.#refletir();
      if (this.#t.status === "andamento") {
        // Intervalo gravado: continua de onde estava, pelo relógio do servidor (o reinício não o renova).
        if (emIntervalo(this.#t)) this.#armarFimDoIntervalo();
        else this.#abrirPendentes();
      } else if (this.#t.status === "encerrado" || this.#t.status === "interrompido") {
        // A chave final fica visível só pelo que resta da retenção.
        this.#encerrando = true;
        // Reinício depois do fim: o crédito é reenviado (idempotente no banco por torneio + conta).
        this.#creditarSeLigado();
        const resta = (this.#t.encerradoEm ?? Date.now()) + CAPACIDADE_DO_SERVIDOR.retencaoAposFimMs - Date.now();
        this.clock.setTimeout(() => this.#encerrarDeVez(), Math.max(1_000, resta));
      }
    } else {
      this.#refletir();
    }

    this.clock.setInterval(() => this.#ronda(), CAPACIDADE_DO_SERVIDOR.rondaMs);

    this.onMessage("TORNEIO_AVATAR", (client: ClienteDoTorneio, msg: DefinirAvatar) => {
      if (!this.#noRitmo(client)) return;
      const conta = client.userData?.playerId ?? "";
      // A escolha MAIS NOVA vale: um bloqueado que ainda espera o banco não passa por cima de uma troca posterior.
      const vez = (this.#pedidoDeAvatar.get(conta) ?? 0) + 1;
      this.#pedidoDeAvatar.set(conta, vez);
      // Bloqueado e ainda sem a resposta do banco: pergunta, e só então decide.
      if (typeof msg?.avatar === "string" && (AVATARES as readonly string[]).includes(msg.avatar) && !this.#avatares.podeUsar(conta, msg.avatar)) {
        void this.#avatares.ler(conta).then(() => {
          if (client.userData?.playerId !== conta || this.#pedidoDeAvatar.get(conta) !== vez) return;
          const r = definirAvatar(this.#t, conta, msg.avatar, (x) => this.#avatares.podeUsar(conta, x));
          if (!r.ok) return this.#recusar(client, r.code, r.message);
          registrarAtividade(this.#t, Date.now());
          this.#mudou();
        }).catch((e) => registrarErroContido("torneio", e, "troca de avatar bloqueado"));
        return;
      }
      const r = definirAvatar(this.#t, conta, msg?.avatar, (x) => this.#avatares.podeUsar(conta, x));
      if (!r.ok) return this.#recusar(client, r.code, r.message);
      registrarAtividade(this.#t, Date.now());
      this.#mudou();
    });
    this.onMessage("TORNEIO_CONFIRMAR", (client: ClienteDoTorneio, msg: DefinirConfirmacao) => {
      if (!this.#noRitmo(client)) return;
      const r = confirmar(this.#t, client.userData?.playerId ?? "", msg?.confirmado === true);
      if (!r.ok) return this.#recusar(client, r.code, r.message);
      registrarAtividade(this.#t, Date.now());
      this.#mudou();
    });
    this.onMessage("TORNEIO_TOALHA", (client: ClienteDoTorneio, msg: DefinirTemaDaMesa) => {
      if (!this.#noRitmo(client)) return;
      const playerId = client.userData?.playerId ?? "";
      const r = definirToalha(this.#t, playerId, msg?.theme, this.#toalhasDe === playerId ? this.#toalhas : new Set());
      if (!r.ok) return this.#recusar(client, r.code, r.message);
      registrarAtividade(this.#t, Date.now());
      this.#mudou();
    });
    this.onMessage("TORNEIO_INICIAR", (client: ClienteDoTorneio) => {
      if (!this.#noRitmo(client)) return;
      this.#iniciar(client);
    });
    this.onMessage("TORNEIO_SAIR", (client: ClienteDoTorneio) => {
      if (this.#t.status === "lobby") void client.leave(CloseCode.CONSENTED);
    });
    // INTERVALO ENTRE FASES: "Estou pronto". Todos os elegíveis prontos → a fase começa já.
    this.onMessage("TORNEIO_PRONTO", (client: ClienteDoTorneio) => {
      if (!this.#noRitmo(client)) return;
      const playerId = client.userData?.playerId ?? "";
      if (!emIntervalo(this.#t)) return this.#recusar(client, "FORA_DA_FASE", "Não há intervalo agora");
      if (!marcarPronto(this.#t, playerId)) return;
      this.#mudou();
      this.#talvezFecharIntervalo();
    });
    // SAÍDA TEMPORÁRIA: a ausência conta JÁ (relógio do servidor) e o bot joga por ele na mesa, até
    // ele voltar dentro dos 5 min. O prazo devolvido é o do servidor — o cliente só o mostra.
    this.onMessage("TORNEIO_AUSENTAR", (client: ClienteDoTorneio) => {
      if (!this.#noRitmo(client)) return;
      const playerId = client.userData?.playerId ?? "";
      if (this.#t.status !== "andamento" || !participanteDe(this.#t, playerId) || abandonou(this.#t, playerId)) {
        return this.#recusar(client, "FORA_DA_FASE", "Não há partida do torneio da qual se ausentar agora");
      }
      marcarAusente(this.#t, playerId, Date.now());
      this.#salvar();
      this.#naMesaDe(playerId, (mesa) => mesa.assistirNoTorneio?.(playerId));
      this.#mandarPrazo(playerId, false);
      this.#noticiarSaida(playerId, "ausente");
    });
    // SAÍDA DEFINITIVA (já confirmada na tela): o bot assume de vez, sem volta; os demais seguem.
    this.onMessage("TORNEIO_ABANDONAR", (client: ClienteDoTorneio) => {
      if (!this.#noRitmo(client)) return;
      const playerId = client.userData?.playerId ?? "";
      const r = abandonarDeVez(this.#t, playerId, Date.now());
      if (r === "fora") return this.#recusar(client, "FORA_DA_FASE", "Não há torneio em andamento do qual sair");
      this.#retirar(playerId, true);
      if (this.#encerrarSoloSemDona()) return;
      this.#mudou();
      this.#talvezFecharIntervalo();
    });
    // Qualquer outra mensagem — inclusive "resultado", "avançar", "classificar" — não existe aqui.
    // O cliente não tem como dizer nada sobre partidas: elas só chegam pelas salas que as jogaram.
    this.onMessage("*", (client: ClienteDoTorneio) => this.#recusar(client, "INVALID_MESSAGE", "Mensagem desconhecida"));
  }

  // ══════════════════ ENTRADA ══════════════════

  async onAuth(_client: ClienteDoTorneio, options?: Partial<OpcoesDoTorneio>): Promise<IdentidadeVerificada> {
    if (this.#recusa) throw this.#recusa;
    const verificador = verificadorEmUso();
    if (!verificador) throw new ServerError(CODIGO.TORNEIO_EXIGE_CONTA, "O torneio online exige conta verificada");
    const versao = options?.protocolVersion ?? PROTOCOL_VERSION;
    if (versao !== PROTOCOL_VERSION) {
      throw new ServerError(CODIGO.PROTOCOLO_INCOMPATIVEL, `Protocolo incompatível: cliente ${versao}, servidor ${PROTOCOL_VERSION}`);
    }
    let id: IdentidadeVerificada;
    try {
      id = await verificador.verificar(options?.accessToken);
    } catch (e) {
      const motivo = e instanceof IdentidadeRecusada ? e.motivo : "assinatura-invalida";
      throw new ServerError(
        motivo === "sem-token" ? CODIGO.CREDENCIAL_AUSENTE : CODIGO.IDENTIDADE_RECUSADA,
        `Identidade recusada: ${motivo}`,
      );
    }
    // AVATAR BLOQUEADO PEDIDO NA ENTRADA: o banco diz, antes de inscrever, se esta conta já o liberou.
    if (typeof options?.avatar === "string" && (AVATARES as readonly string[]).includes(options.avatar) && !avatarLivre(options.avatar)) {
      await this.#avatares.ler(id.playerId);
    }
    const t = this.#t;
    // TORNEIO SOLO (síncrono, depois do último await): a 1ª conta é a dona e reserva a vaga solo; outra conta não
    // entra nem com o código. As demais regras (abandono, um torneio por conta, ritmo de criação) seguem abaixo.
    if (t.solo === true) {
      if (this.#donoSolo === null) {
        if (!reservarSolo(id.playerId, this)) {
          throw new ServerError(CODIGO.SOLO_JA_ABERTO, "Você já tem uma partida individual aberta. Termine ou saia dela antes de abrir outra.");
        }
        this.#donoSolo = id.playerId;
      } else if (id.playerId !== this.#donoSolo) {
        throw new ServerError(CODIGO.SOLO_PRIVADO, "Este é o torneio individual de outra pessoa");
      }
    }
    // O CÓDIGO NÃO É CREDENCIAL: depois do início, só entra quem é participante humano do torneio.
    if (t.status !== "lobby") {
      if (!participanteDe(t, id.playerId)) {
        throw new ServerError(CODIGO.TORNEIO_JA_COMECOU, t.status === "andamento" ? "Este torneio já começou" : "Este torneio já terminou");
      }
      // ABANDONO: ausente além do prazo (relógio do SERVIDOR) — a volta está fechada, mesmo que a ronda
      // ainda não tenha declarado. Recarregar a página ou mudar a hora do celular não reabre a porta.
      if (!podeVoltar(t, id.playerId, Date.now())) throw new ServerError(CODIGO.TORNEIO_ABANDONADO, AVISO_DE_ABANDONO);
      return id;
    }
    if (t.inscritos.some((i) => i.playerId === id.playerId)) return id;
    if (t.inscritos.length >= capacidade(t)) throw new ServerError(CODIGO.TORNEIO_CHEIO, "O torneio já está completo");
    // UMA CONTA, UM TORNEIO ATIVO: ninguém ocupa vaga em dois torneios ao mesmo tempo.
    for (const sala of salasVivas) {
      if (sala !== this && humanosAtivos(sala.#t).includes(id.playerId)) {
        throw new ServerError(CODIGO.JA_EM_OUTRO_TORNEIO, "Você já está em outro torneio");
      }
    }
    // RITMO DE CRIAÇÃO: o primeiro a entrar num lobby vazio é quem criou.
    if (t.inscritos.length === 0) {
      if (gravacaoFalhou && armazemEmUso().duravel) {
        throw new ServerError(CODIGO.TORNEIO_LIMITE, "Torneios online indisponíveis no momento. Tente daqui a pouco.");
      }
      const agora = Date.now();
      const recentes = (criacoes.get(id.playerId) ?? []).filter((x) => agora - x < CAPACIDADE_DO_SERVIDOR.janelaDeCriacaoMs);
      if (recentes.length >= CAPACIDADE_DO_SERVIDOR.criacoesPorConta) {
        throw new ServerError(CODIGO.TORNEIO_LIMITE, "Você criou muitos torneios agora. Tente daqui a alguns minutos.");
      }
      recentes.push(agora);
      criacoes.set(id.playerId, recentes);
    }
    return id;
  }

  onJoin(client: ClienteDoTorneio, options?: Partial<OpcoesDoTorneio>, auth?: unknown): void {
    const id = identidadeDe(auth ?? client.auth);
    if (!id) throw new ServerError(CODIGO.CREDENCIAL_AUSENTE, "O torneio online exige conta verificada");
    const r = inscrever(this.#t, {
      playerId: id.playerId, nick: options?.nick, avatar: options?.avatar, podeUsar: (x) => this.#avatares.podeUsar(id.playerId, x),
    });
    if (!r.ok) {
      throw new ServerError(
        r.code === "TORNEIO_CHEIO" ? CODIGO.TORNEIO_CHEIO
          : r.code === "AVATAR_BLOQUEADO" ? CODIGO.AVATAR_BLOQUEADO
          : r.code === "PRAZO_DE_VOLTA_ESGOTADO" ? CODIGO.TORNEIO_ABANDONADO : CODIGO.TORNEIO_JA_COMECOU,
        r.message,
      );
    }
    if (!podeVoltar(this.#t, id.playerId, Date.now())) throw new ServerError(CODIGO.TORNEIO_ABANDONADO, AVISO_DE_ABANDONO);
    marcarPresente(this.#t, id.playerId, Date.now());
    this.#caidos.delete(id.playerId);
    registrarAtividade(this.#t, Date.now()); // entrar pelo código é gesto; a reconexão automática (onReconnect) não

    // UMA CONEXÃO POR CONTA, e a NOVA vence (recarregou, trocou de aparelho). A antiga é fechada
    // DEPOIS de a nova ser registrada — a guarda do onDrop/onLeave a reconhece como obsoleta.
    const anterior = this.#conexoes.get(id.playerId);
    client.userData = { playerId: id.playerId };
    this.#conexoes.set(id.playerId, client);
    if (anterior && anterior !== client && this.clients.includes(anterior)) anterior.leave(CloseCode.CONSENTED);

    this.#mudou();
    this.#contarQuemE(client);
    this.#mandarMesaSeHouver(id.playerId);
    this.#mandarPrazo(id.playerId, true);
    this.#mandarIntervalo(client);
    this.#noticiarVolta(id.playerId);
    this.#lerToalhas();
    // TORNEIO SOLO: sem lobby — a dona é confirmada e o torneio começa já, com bots no resto da chave.
    if (this.#t.solo === true && this.#t.status === "lobby") {
      confirmar(this.#t, id.playerId, true);
      this.#iniciar(client);
    }
  }

  onReconnect(client: ClienteDoTorneio): void {
    const playerId = client.userData?.playerId;
    if (!playerId) return;
    if (!podeVoltar(this.#t, playerId, Date.now())) {
      // Rede de segurança: a janela do token (2 min) é menor que o prazo de ausência (5 min).
      this.#recusar(client, "TORNEIO_ABANDONADO", AVISO_DE_ABANDONO);
      void client.leave(CloseCode.CONSENTED);
      return;
    }
    marcarPresente(this.#t, playerId, Date.now());
    this.#caidos.delete(playerId);
    this.#salvar();
    const anterior = this.#conexoes.get(playerId);
    this.#conexoes.set(playerId, client);
    if (anterior && anterior !== client && this.clients.includes(anterior)) anterior.leave(CloseCode.CONSENTED);
    this.#refletir();
    this.#contarQuemE(client);
    this.#mandarMesaSeHouver(playerId);
    this.#mandarPrazo(playerId, true);
    this.#mandarIntervalo(client);
    this.#noticiarVolta(playerId);
  }

  async onDrop(client: ClienteDoTorneio, code?: number): Promise<void> {
    const playerId = client.userData?.playerId;
    if (!playerId || this.#conexoes.get(playerId) !== client) return;
    if (code === CloseCode.CONSENTED || processoEncerrando()) return; // saída de propósito, ou o processo caindo
    // A AUSÊNCIA COMEÇA NA QUEDA (não no fim da janela do token): é ela que o prazo de 5 min mede.
    this.#caidos.add(playerId);
    marcarAusente(this.#t, playerId, Date.now());
    this.#salvar();
    this.#refletir(playerId);
    this.clock.setTimeout(() => { if (this.#caidos.has(playerId)) this.#noticiarSaida(playerId, "caiu"); }, CAPACIDADE_DO_SERVIDOR.avisoDeQuedaMs);
    try {
      await this.allowReconnection(client, CAPACIDADE_DO_SERVIDOR.reconexaoSegundos);
    } catch {
      // A janela fechou. No lobby, a vaga é liberada no onLeave; iniciado, a vaga é dele para sempre
      // e a volta é pelo código + conta.
    }
  }

  onLeave(client: ClienteDoTorneio): void {
    const playerId = client.userData?.playerId;
    if (!playerId || this.#conexoes.get(playerId) !== client) return; // conexão obsoleta
    // ENCERRAMENTO DO PROCESSO: o Colyseus tira cada conexão ao derrubar a sala. Ninguém "saiu do
    // lobby" — a inscrição fica, e o arquivo também. O boot seguinte reabre tudo.
    if (processoEncerrando()) return;
    this.#conexoes.delete(playerId);
    this.#caidos.delete(playerId);
    if (this.#t.status === "lobby") desinscrever(this.#t, playerId);
    else marcarAusente(this.#t, playerId, Date.now()); // saiu de propósito ou a janela fechou: conta desde a 1ª saída
    this.#mudou();
    // Lobby que ficou sem ninguém inscrito acabou (inclusive o recuperado, que não morre sozinho).
    if (this.#t.status === "lobby" && this.#t.inscritos.length === 0) { this.#encerrarDeVez(); return; }
    // Anfitrião novo? Ele precisa saber que agora pode iniciar.
    if (this.#t.status === "lobby" && this.#t.anfitriao) {
      const c = this.#conexoes.get(this.#t.anfitriao);
      if (c) this.#contarQuemE(c);
      this.#lerToalhas();
    }
    this.#noticiarSaida(playerId, "ausente"); // já avisada (ausência ou queda), não repete
  }

  onDispose(): void {
    this.#vivo = false;
    if (this.#recusa) return; // nunca existiu de fato
    liberarSolo(this.#donoSolo, this);
    salasVivas.delete(this);
    codigosEmUso.delete(this.roomId);
    // O ARQUIVO SÓ SAI QUANDO O TORNEIO ACABOU DE VERDADE: lobby que ficou vazio ou expirou, retenção
    // da chave final esgotada, ou encerrado que ficou sem ninguém olhando. Sala derrubada por
    // encerramento do processo (pm2 restart, deploy, reboot) ou por qualquer outra razão MANTÉM o
    // arquivo — o próximo boot decide (reabre ou conta como expirado), nunca em silêncio.
    const acabou = this.#fimNatural
      || (!processoEncerrando() && (this.#t?.status === "encerrado" || this.#t?.status === "interrompido"));
    if (this.#t && acabou && this.#creditoGuardado) armazemEmUso().apagar(this.#t.id);
    for (const roomId of this.#salasDasMesas.values()) void matchMaker.getLocalRoomById(roomId)?.disconnect();
  }

  // ══════════════════ INÍCIO E MESAS ══════════════════

  #iniciar(client: ClienteDoTorneio): void {
    const playerId = client.userData?.playerId ?? "";
    const r = iniciar(this.#t, playerId, Date.now(), this.#sorteio);
    if (!r.ok) return this.#recusar(client, r.code, r.message);
    // Só rende XP o torneio que COMEÇA com a política ligada (gravado no arquivo com o início).
    // Com a REGRA 3 ligada, o XP do torneio é POR MESA (`#creditarMesaV3`) e a política proporcional não vale.
    if (politicaAtiva() && !regraXp3Ativa()) this.#t.xpLigado = true;
    // O elenco fechou. A sala não morre mais por ficar vazia: o torneio vai até o fim (ou expira).
    this.autoDispose = false;
    for (const fora of r.removidos) {
      const c = this.#conexoes.get(fora);
      if (!c) continue;
      this.#enviar(c, "TORNEIO_RECUSA", { code: "FORA_DO_ELENCO", message: "O torneio começou sem a sua confirmação" });
      this.#conexoes.delete(fora);
      c.leave(CloseCode.CONSENTED);
    }
    this.#mudou();
    for (const c of this.#conexoes.values()) this.#contarQuemE(c);
    this.#abrirPendentes();
  }

  /**
   * Abre as mesas pendentes, sem deixar erro escapar. O que não abrir continua pendente, e a ronda
   * tenta de novo: o torneio não para nem derruba o servidor.
   */
  #abrirPendentes(): void {
    this.#abrirMesas().catch((e) => { registrarErroContido("torneio", e, "abertura das mesas"); });
  }

  /** Abre todas as mesas pendentes da fase atual: KingRoom para as com humano, motor para as de bots. */
  async #abrirMesas(): Promise<void> {
    for (const m of mesasParaAbrir(this.#t)) {
      if (!this.#vivo || this.#t.status !== "andamento") return;
      const chave = randomUUID();
      if (!abrirMesa(this.#t, m.id, chave, Date.now())) continue;
      this.#salvar();
      const abertura = temHumano(this.#t, m) ? this.#abrirSala(m, chave) : this.#simular(m, chave);
      abertura.catch((e) => { registrarErroContido("torneio", e, "mesa"); });
    }
    this.#refletir();
  }

  async #abrirSala(m: MesaOnline, chave: string): Promise<void> {
    const t = this.#t;
    try {
      const bilhete = depositarMesa({
        torneioId: t.id,
        mesaId: m.id,
        chave,
        // Quem ABANDONOU senta como bot desde o início desta mesa: ninguém espera por ele.
        assentos: m.assentos.map((id) => {
          const p = t.participantes[id];
          const humano = p.humano && !abandonou(t, p.playerId!);
          return { playerId: humano ? p.playerId : null, nick: p.nome, avatar: p.avatar };
        }),
        toalha: toalhaDoTorneio(t),
        aoSentar: (playerId) => { if (this.#tentativaViva(m.id, chave)) this.#noticiarVolta(playerId); },
        aoTerminar: (r) => this.#registrar(m.id, chave, r.partidaId, r.fatos, r.participacao, r.maosConcluidas),
        aoPerder: () => this.#mesaPerdida(m.id, chave),
        podeSentar: (playerId) => this.#vivo && podeVoltar(this.#t, playerId, Date.now()),
        // INATIVIDADE: o servidor decidiu por ele / ele fez um gesto. Grava só quando o estado muda
        // (o início de uma sequência, ou o gesto que a zera) — nunca a cada carta.
        aoDecidirPeloHumano: (playerId) => {
          if (!this.#tentativaViva(m.id, chave)) return;
          if (marcarDecisaoAutomatica(this.#t, playerId, Date.now())) { this.#salvar(); this.#mandarPrazo(playerId, true); }
        },
        aoGestoHumano: (playerId, jogada) => {
          if (!this.#tentativaViva(m.id, chave)) return;
          const agora = Date.now();
          // Carta ou trunfo da própria pessoa: além de zerar a inatividade, devolve o prazo inteiro de
          // ausência (02/12/2026). Pedir a próxima mão zera só a inatividade.
          const devolveuPrazo = jogada && registrarJogadaHumana(this.#t, playerId, agora);
          if (registrarGestoHumano(this.#t, playerId, agora) || devolveuPrazo) { this.#salvar(); this.#mandarPrazo(playerId, true); }
        },
      });
      const sala = await matchMaker.createRoom(SALA_KING, { mesaDoTorneio: bilhete });
      if (!this.#vivo || mesaPorId(this.#t, m.id)?.chave !== chave) {
        // O torneio acabou ou a tentativa foi substituída enquanto a sala nascia.
        void matchMaker.getLocalRoomById(sala.roomId)?.disconnect();
        return;
      }
      this.#salasDasMesas.set(m.id, sala.roomId);
      for (const id of m.assentos) {
        const p = t.participantes[id];
        if (p.humano) this.#mandarMesaSeHouver(p.playerId!);
      }
    } catch (e) {
      console.error(`[torneio] não foi possível abrir a mesa ${m.id}: ${(e as Error)?.name ?? "erro"}`);
      this.#mesaPerdida(m.id, chave);
    }
  }

  /**
   * Mesa só de bots: a partida inteira, pelo motor, uma mão por volta do laço (não trava as outras
   * salas). Nenhum resultado é inventado — é o mesmo `partidaDeBots` do torneio solo.
   */
  async #simular(m: MesaOnline, chave: string): Promise<void> {
    const nomes = m.assentos.map((id) => this.#t.participantes[id].nome);
    let fatos: FatosDaMesa | null = null;
    try {
      const partida = partidaDeBots(nomes, baralhoSeguro);
      for (;;) {
        const r = partida.next();
        if (r.done) { fatos = r.value; break; }
        await esperar();
        if (!this.#vivo || mesaPorId(this.#t, m.id)?.chave !== chave) return;
      }
      this.#registrar(m.id, chave, `motor:${chave}`, fatos);
    } catch (e) {
      // A simulação falhou: conta como mesa perdida, que tem limite de tentativas. Nada é inventado. Se o
      // resultado já tinha entrado, `perderMesa` o ignora, e a ronda abre o que faltar.
      registrarErroContido("torneio", e, "mesa de bots");
      this.#mesaPerdida(m.id, chave);
    }
  }

  /** ERRO INESPERADO, CONTIDO NESTA SALA (ver `contencao.ts`): o torneio e as outras salas seguem. */
  onUncaughtException(erro: Error, metodo: string): void {
    registrarErroContido("torneio", erro, metodo);
  }

  /** A tentativa `chave` da mesa ainda é a atual, com o torneio em andamento? */
  #tentativaViva(mesaId: string, chave: string): boolean {
    return this.#vivo && this.#t.status === "andamento" && mesaPorId(this.#t, mesaId)?.chave === chave;
  }

  /**
   * Abandono declarado (ausência ou INATIVIDADE): o assento dele na mesa em jogo passa ao bot agora, e
   * a conexão que ainda houver (o inativo está conectado) recebe o aviso e é encerrada. A volta já é
   * recusada por `podeVoltar` (4014). Quem ficou não é tocado.
   */
  #retirar(playerId: string, voluntaria = false): void {
    this.#fora.delete(playerId);
    this.#noticiar(playerId, voluntaria ? "abandonou" : "prazo");
    const p = participanteDe(this.#t, playerId);
    const m = p ? mesaAtualDe(this.#t, p.id) : undefined;
    const roomId = m ? this.#salasDasMesas.get(m.id) : undefined;
    const mesa = roomId ? matchMaker.getLocalRoomById(roomId) : undefined;
    if (aceitaRetirada(mesa)) {
      try { mesa.retirarDoTorneio(playerId); } catch { /* a mesa não derruba o torneio */ }
    }
    const c = this.#conexoes.get(playerId);
    if (!c) return;
    // Fora do mapa ANTES de fechar: o onLeave dessa conexão passa a vê-la como obsoleta.
    this.#conexoes.delete(playerId);
    this.#caidos.delete(playerId);
    if (this.clients.includes(c)) {
      if (voluntaria) this.#enviar(c, "TORNEIO_SAIU", { message: AVISO_DE_SAIDA_DEFINITIVA });
      else this.#recusar(c, "TORNEIO_ABANDONADO", AVISO_DE_ABANDONO);
      void c.leave(CloseCode.CONSENTED);
    }
  }

  /** A KingRoom viva da mesa atual desta conta, se houver. */
  #naMesaDe(playerId: string, fn: (mesa: MesaQueAceitaRetirada) => void): void {
    const p = participanteDe(this.#t, playerId);
    const m = p ? mesaAtualDe(this.#t, p.id) : undefined;
    const roomId = m ? this.#salasDasMesas.get(m.id) : undefined;
    const mesa = roomId ? matchMaker.getLocalRoomById(roomId) : undefined;
    if (aceitaRetirada(mesa)) {
      try { fn(mesa); } catch { /* a mesa não derruba o torneio */ }
    }
  }

  // ══════════════════ NOTÍCIAS DA MESA (só aviso: nada aqui muda prazo, vez ou assento) ══════════════════

  /**
   * Conta aos outros humanos da MESA ATUAL desta conta. Quem está fora agora não recebe, nem depois ao voltar.
   * Nunca lança: avisar não pode impedir uma entrada, uma volta ou a retirada de quem abandonou.
   */
  #noticiar(playerId: string, tipo: TipoDePresenca): void {
    try {
      const p = participanteDe(this.#t, playerId);
      const m = p ? mesaAtualDe(this.#t, p.id) : undefined;
      if (!p || !m) return;
      const restaMs = tipo === "ausente" || tipo === "caiu" ? prazoDeVolta(this.#t, playerId, Date.now(), false)?.restaMs ?? null : null;
      for (const outro of humanosDaMesa(this.#t, m)) {
        const c = this.#conexoes.get(outro);
        if (outro === playerId || !c || this.#caidos.has(outro) || this.#fora.has(outro) || !this.clients.includes(c)) continue;
        this.#enviar(c, "TORNEIO_PRESENCA", { tipo, nome: p.nome, restaMs });
      }
    } catch (e) {
      registrarErroContido("torneio", e, "notícia da mesa");
    }
  }

  #noticiarSaida(playerId: string, tipo: "ausente" | "caiu"): void {
    if (this.#t.status !== "andamento" || this.#fora.has(playerId)) return;
    if (!participanteDe(this.#t, playerId) || !podeVoltar(this.#t, playerId, Date.now())) return;
    this.#fora.set(playerId, tipo);
    this.#noticiar(playerId, tipo);
  }

  /**
   * "Retornou" só quando é verdade: conectado ao torneio E, com a mesa em jogo, sentado nela jogando por si
   * (quem volta só para a chave ainda tem o bot jogando). Chamada pelas duas conexões; avisa na última.
   */
  #noticiarVolta(playerId: string): void {
    if (!this.#fora.has(playerId) || !this.#conexoes.has(playerId) || this.#caidos.has(playerId)) return;
    const p = participanteDe(this.#t, playerId);
    if (p && mesaAtualDe(this.#t, p.id)?.estado === "jogando") {
      let jogando = false;
      this.#naMesaDe(playerId, (mesa) => { jogando = mesa.jogandoNoTorneio?.(playerId) === true; });
      if (!jogando) return;
    }
    this.#fora.delete(playerId);
    this.#noticiar(playerId, "voltou");
  }

  // ══════════════════ TOALHA ══════════════════

  /**
   * As toalhas do anfitrião atual, pelo banco (como na sala comum). Assíncrono e sem lançar: ninguém espera por
   * isto, e a resposta só vale se ele ainda for o anfitrião. Sem resposta, só as livres.
   */
  #lerToalhas(): void {
    const anfitriao = this.#t.anfitriao;
    if (this.#t.status !== "lobby" || !anfitriao || this.#toalhasDe === anfitriao) return;
    this.#toalhasDe = anfitriao;
    this.#toalhas = new Set();
    void (async () => {
      const m = await cosmeticosEmUso().mesaDoJogador?.(anfitriao).catch(() => null);
      if (!this.#vivo || this.#t.status !== "lobby" || this.#t.anfitriao !== anfitriao) return;
      if (!m) { this.#toalhasDe = null; return; } // a próxima entrada dele tenta de novo
      this.#toalhas = new Set(m.liberadas);
      if (usarToalhaEquipada(this.#t, anfitriao, m.toalha)) this.#mudou();
    })().catch((e) => { registrarErroContido("torneio", e, "toalhas do anfitrião"); });
  }

  // ══════════════════ INTERVALO ENTRE FASES ══════════════════

  #timerDoIntervalo: { clear(): void } | null = null;

  /** Agenda o fim automático do intervalo no instante gravado (`ate`, relógio do servidor). */
  #armarFimDoIntervalo(): void {
    this.#timerDoIntervalo?.clear();
    const resta = restoDoIntervalo(this.#t, Date.now());
    if (resta === null) return;
    this.#timerDoIntervalo = this.clock.setTimeout(() => this.#talvezFecharIntervalo(), resta + 5);
    for (const c of this.#conexoes.values()) this.#mandarIntervalo(c);
  }

  /** Fecha o intervalo se acabou (prazo, todos prontos, ninguém elegível) e abre as mesas. */
  #talvezFecharIntervalo(): void {
    if (!this.#vivo || !fecharIntervaloSeAcabou(this.#t, Date.now())) return;
    this.#timerDoIntervalo?.clear();
    this.#timerDoIntervalo = null;
    this.#mudou();
    this.#abrirPendentes();
  }

  #mandarIntervalo(c: ClienteDoTorneio): void {
    const iv = this.#t.intervalo;
    const resta = restoDoIntervalo(this.#t, Date.now());
    if (iv && resta !== null) this.#enviar(c, "TORNEIO_INTERVALO", { fase: iv.fase, restaMs: resta });
  }

  /** O prazo de volta desta conta, como o servidor o vê agora (só para ela). */
  #mandarPrazo(playerId: string, conectada: boolean): void {
    const c = this.#conexoes.get(playerId);
    if (!c || !this.clients.includes(c)) return;
    const p = prazoDeVolta(this.#t, playerId, Date.now(), conectada && !this.#caidos.has(playerId));
    this.#enviar(c, "TORNEIO_PRAZO", { restaMs: p?.restaMs ?? null, motivo: p?.motivo ?? null });
  }

  /** O ÚNICO caminho de um resultado para dentro do torneio. Quem chama é a sala que jogou (ou o motor). */
  #registrar(mesaId: string, chave: string, partidaId: string, fatos: FatosDaMesa, participacao?: boolean[], maosConcluidas?: number): void {
    if (!this.#vivo) return;
    const r = registrarResultado(this.#t, { mesaId, chave, partidaId, fatos, agora: Date.now(), participacao });
    if (r.efeito !== "registrado") {
      if (r.efeito !== "duplicado") console.warn(`[torneio] resultado da mesa ${mesaId} recusado: ${r.efeito}`);
      return;
    }
    // REGRA 3: o XP da mesa nasce AQUI, uma vez (só o 1º registro chega até este ponto), e vai ao outbox ANTES
    // de o torneio ser gravado — se o processo cair entre os dois, a mesa é rejogada e o banco reconhece a
    // mesma chave `<torneio>:<fase>:<mesa>`. Nada do que vier depois (eliminação, abandono, interrupção) o desfaz.
    if (regraXp3Ativa()) this.#creditarMesaV3(mesaId, maosConcluidas);
    this.#salasDasMesas.delete(mesaId);
    this.#salvar();
    this.#mudou();
    // A mesa acabou: a inatividade de quem sentava nela PAUSOU — o prazo que a tela mostra muda já.
    const m = mesaPorId(this.#t, mesaId);
    if (m) for (const id of m.assentos) { const p = this.#t.participantes[id]; if (p?.humano && p.playerId) this.#mandarPrazo(p.playerId, true); }
    if (this.#t.status === "encerrado") return this.#aoTerminar();
    if (r.avancou) {
      for (const c of this.#conexoes.values()) this.#contarQuemE(c);
      if (emIntervalo(this.#t)) this.#armarFimDoIntervalo();
      else this.#abrirPendentes();
    }
  }

  /** REGRA 3: o lançamento da mesa ao progresso. Nunca lança: XP nunca é pedágio do torneio. */
  #creditarMesaV3(mesaId: string, maosConcluidas: number | undefined): void {
    try {
      const m = mesaPorId(this.#t, mesaId);
      const l = m ? lancamentoDaMesaV3(this.#t, m, maosConcluidas) : null;
      if (l && progressoEmUso().mesaDeTorneioConcluida?.(l) === false) {
        console.error(`[torneio] XP da mesa ${mesaId} do torneio ${this.#t.codigo} não ficou guardado em disco`);
      }
    } catch (e) {
      console.error(`[torneio] XP da mesa ${mesaId} não enviado (${(e as Error)?.name ?? "erro"})`);
    }
  }

  #mesaPerdida(mesaId: string, chave: string): void {
    // Processo encerrando: a mesa caiu junto com tudo, não falhou. Nada é gravado; o boot seguinte
    // a reabre do início sem consumir tentativa (ver recuperação).
    if (!this.#vivo || this.#encerrando || processoEncerrando()) return;
    const r = perderMesa(this.#t, mesaId, chave);
    if (r === "ignorada") return;
    this.#salasDasMesas.delete(mesaId);
    this.#salvar();
    this.#mudou();
    if (r === "interrompido") return this.#aoTerminar();
    // Reabre do início, com cartas novas, depois de um respiro.
    this.clock.setTimeout(() => this.#abrirPendentes(), 1_000);
  }

  /** O fim DE VERDADE desta sala: o arquivo do torneio pode ser apagado no onDispose. */
  #encerrarDeVez(): void {
    this.#fimNatural = true;
    void this.disconnect();
  }

  /**
   * TORNEIO SOLO cuja dona saiu de vez (abandono escolhido ou prazo de ausência/inatividade): sem ninguém para
   * quem jogar, ele é interrompido JÁ — em vez de esperar `torneioSemHumanosMs` — e a vaga solo é liberada. As
   * mesas já creditadas continuam creditadas (nada é revogado); o resto não rende nada. Devolve se encerrou.
   */
  #encerrarSoloSemDona(): boolean {
    const t = this.#t;
    if (t.solo !== true || t.status !== "andamento" || !this.#donoSolo || !abandonou(t, this.#donoSolo)) return false;
    interromper(t, "a dona saiu do torneio individual", Date.now());
    this.#mudou();
    this.#aoTerminar();
    if (this.clients.length === 0) this.#encerrarDeVez();
    return true;
  }

  #aoTerminar(): void {
    this.#encerrando = true;
    // Torneio solo acabou (campeão, interrupção, expiração): a conta já pode abrir outra partida individual.
    if (this.#t.solo === true) liberarSolo(this.#donoSolo, this);
    this.#timerDoIntervalo?.clear();
    this.#timerDoIntervalo = null;
    this.#salvar();
    // O crédito ANTES dos avisos: o fim já está em disco, e avisar uma conexão não pode impedir o envio.
    this.#creditarSeLigado();
    // Fim (campeão, interrupção, expiração): nenhum prazo corre mais — a tela de ninguém fica contando.
    for (const cli of this.#conexoes.values()) {
      if (this.clients.includes(cli)) this.#enviar(cli, "TORNEIO_PRAZO", { restaMs: null, motivo: null });
    }
    // TELEMETRIA MÍNIMA: durações e contagens, nada de conta, nome, código, carta ou token.
    try { console.info(`[torneio:duracao] ${JSON.stringify(resumoDeDuracao(this.#t))}`); } catch { /* medir nunca derruba */ }
    this.#refletir();
    for (const roomId of this.#salasDasMesas.values()) void matchMaker.getLocalRoomById(roomId)?.disconnect();
    this.#salasDasMesas.clear();
    // A chave final fica visível por um tempo; depois a sala some (e o arquivo com ela).
    this.autoDispose = true;
    this.clock.setTimeout(() => this.#encerrarDeVez(), CAPACIDADE_DO_SERVIDOR.retencaoAposFimMs);
  }

  /** Ver `creditarTorneioSeLigado`. Guardado com sucesso (ou nada a guardar) libera apagar o arquivo. */
  #creditarSeLigado(): void {
    this.#creditoGuardado = creditarTorneioSeLigado(this.#t);
  }

  /** De minuto em minuto: lobby esquecido e torneio além do teto são encerrados — honestamente. */
  #ronda(): void {
    if (this.#encerrando) return;
    if (this.#rondaDaPresenca()) return;
    this.#talvezFecharIntervalo();
    // Mesa que deveria estar aberta e não está (um erro interrompeu a abertura): abre agora.
    if (this.#t.status === "andamento" && !emIntervalo(this.#t) && mesasParaAbrir(this.#t).length > 0) this.#abrirPendentes();
    if (this.#t.status === "andamento") for (const c of this.#conexoes.keys()) this.#mandarPrazo(c, true);
    const eraLobby = this.#t.status === "lobby";
    if (!expirarSeVencido(this.#t, Date.now())) return;
    this.#mudou();
    for (const c of this.#conexoes.values()) {
      this.#recusar(c, "TORNEIO_EXPIRADO", eraLobby ? "O torneio não foi iniciado a tempo e foi encerrado" : "O torneio passou do tempo máximo e foi encerrado");
    }
    this.#aoTerminar();
    // Lobby vencido não tem chave para mostrar: a sala fecha já. Torneio interrompido fica visível.
    if (eraLobby || this.clients.length === 0) this.#encerrarDeVez();
  }

  /**
   * A PRESENÇA (ver `aplicarPresenca`): declara abandonos e encerra o torneio/lobby que ficou sem
   * nenhum humano. Devolve `true` se a sala acabou aqui. Sem XP: torneio interrompido não credita.
   */
  #rondaDaPresenca(): boolean {
    const conectadas = new Set([...this.#conexoes.keys()].filter((c) => !this.#caidos.has(c)));
    const marcas = () => JSON.stringify([
      this.#t.ausencias ?? {}, this.#t.ausenciaConsumida ?? {}, this.#t.abandonos ?? {}, this.#t.inativos ?? {}, this.#t.inatividadeAcumulada ?? {},
    ]);
    const antes = marcas();
    const efeito = aplicarPresenca(this.#t, conectadas, Date.now());
    if (efeito.encerrado) {
      if (this.#t.iniciadoEm === null) {
        for (const c of this.#conexoes.values()) {
          this.#recusar(c, "LOBBY_INATIVO", "O lobby ficou 5 minutos sem nenhuma ação e foi encerrado. Crie outro quando quiserem jogar.");
        }
      }
      this.#mudou();
      // Sem ninguém olhando, a chave final não tem para quem ficar visível: a sala fecha e o arquivo sai.
      this.#aoTerminar();
      if (this.clients.length === 0) this.#encerrarDeVez();
      // Lobby com gente conectada (mas parada): o aviso precisa CHEGAR antes de a sala fechar.
      else if (this.#t.iniciadoEm === null) this.clock.setTimeout(() => this.#encerrarDeVez(), 500);
      return true;
    }
    if (efeito.abandonaram.length > 0) {
      console.warn(`[torneio] ${efeito.abandonaram.length} participante(s) abandonaram o torneio ${this.#t.codigo}: o bot assume`);
      for (const c of efeito.abandonaram) this.#retirar(c);
      if (this.#encerrarSoloSemDona()) return true;
      this.#mudou();
      this.#talvezFecharIntervalo();
    } else if (marcas() !== antes) {
      this.#salvar();
    }
    return false;
  }

  // ══════════════════ SAÍDA DE ESTADO ══════════════════

  #salvar(): void {
    try {
      armazemEmUso().salvar(this.#t);
      gravacaoFalhou = false;
    } catch (e) {
      // Disco cheio ou sem permissão: o torneio segue em memória — e o log diz que ele não
      // sobreviveria. Torneios NOVOS ficam recusados até uma gravação voltar a funcionar.
      gravacaoFalhou = true;
      const motivo = (e as NodeJS.ErrnoException)?.code ?? (e as Error)?.name ?? "erro";
      console.error(`[torneio] não foi possível gravar o torneio (${motivo}): sem recuperação após reinício até a gravação voltar`);
    }
  }

  #mudou(): void {
    this.#salvar();
    this.#refletir();
  }

  /** Projeta o torneio no estado público. `semConexao` marca alguém que acabou de cair. */
  #refletir(semConexao?: string): void {
    const t = this.#t;
    const e = this.state;
    e.status = t.status;
    e.toalha = toalhaDoTorneio(t);
    e.fase = faseAtual(t);
    e.campeao = t.campeao ?? -1;
    e.motivo = t.motivo ?? "";
    e.intervalo = t.status === "andamento" && t.intervalo ? t.intervalo.fase : -1;
    const idDe = (c: string) => participanteDe(t, c)?.id;
    const ids = (cs: string[]) => cs.map(idDe).filter((x): x is number => x !== undefined);
    e.aguardados.clear();
    e.prontos.clear();
    if (e.intervalo >= 0) {
      for (const id of ids(elegiveisDoIntervalo(t))) e.aguardados.push(id);
      for (const id of ids(t.intervalo!.prontos)) e.prontos.push(id);
    }
    const conectado = (playerId: string | null) =>
      !!playerId && playerId !== semConexao && this.#conexoes.has(playerId);

    const participantes: ParticipanteDoTorneio[] = [];
    if (t.status === "lobby") {
      for (const i of t.inscritos) {
        const p = new ParticipanteDoTorneio();
        p.id = i.ordem; p.nome = i.nick; p.avatar = i.avatar; p.humano = true;
        p.conectado = conectado(i.playerId); p.confirmado = i.confirmado;
        p.anfitriao = t.anfitriao === i.playerId; p.eliminado = false;
        participantes.push(p);
      }
    } else {
      for (const x of t.participantes) {
        const p = new ParticipanteDoTorneio();
        p.id = x.id; p.nome = x.nome; p.avatar = x.avatar; p.humano = x.humano;
        p.conectado = x.humano ? conectado(x.playerId) : true;
        p.confirmado = true; p.anfitriao = x.humano && t.anfitriao === x.playerId;
        p.eliminado = eliminado(t, x.id);
        participantes.push(p);
      }
    }
    e.participantes.clear();
    for (const p of participantes) e.participantes.push(p);

    e.mesas.clear();
    for (const m of [...t.mesas].sort((a, b) => a.fase - b.fase || a.indice - b.indice)) {
      const p = new MesaPublicaDoTorneio();
      p.id = m.id; p.fase = m.fase; p.indice = m.indice; p.estado = m.estado;
      p.assentos = new ArraySchema<number>(...m.assentos);
      p.ordem = new ArraySchema<number>(...(m.resultado?.classificacao.ordem ?? []));
      p.pontos = new ArraySchema<number>(...(m.resultado?.fatos.pontos ?? []));
      p.desempates = new ArraySchema<string>(
        ...(m.resultado?.classificacao.desempates ?? []).map((d) => `${d.acima},${d.abaixo},${d.criterio}`),
      );
      e.mesas.push(p);
    }
  }

  /** Diz a uma conexão quem ela é no torneio (só para ela). */
  #contarQuemE(client: ClienteDoTorneio): void {
    const playerId = client.userData?.playerId;
    if (!playerId) return;
    const t = this.#t;
    const id = t.status === "lobby"
      ? t.inscritos.find((i) => i.playerId === playerId)?.ordem
      : participanteDe(t, playerId)?.id;
    if (id === undefined) return;
    this.#enviar(client, "TORNEIO_VOCE", {
      participanteId: id,
      anfitriao: t.anfitriao === playerId,
      recoveryToken: `${this.roomId}:${(client as unknown as { reconnectionToken: string }).reconnectionToken}`,
      // O id do torneio vai só quando há XP para a tela consultar: política proporcional ou regra 3 (as mesas
      // são lançadas como `<torneioId>:<fase>:<mesa>`).
      ...((t.xpLigado === true && politicaAtiva()) || regraXp3Ativa() ? { torneioId: t.id } : {}),
    });
  }

  /** Se a pessoa tem mesa aberta AGORA, diz qual (só para ela). */
  #mandarMesaSeHouver(playerId: string): void {
    const c = this.#conexoes.get(playerId);
    const p = participanteDe(this.#t, playerId);
    if (!c || !p) return;
    const m = mesaAtualDe(this.#t, p.id);
    const codigo = m ? this.#salasDasMesas.get(m.id) : undefined;
    if (m && codigo && m.estado === "jogando") this.#enviar(c, "TORNEIO_SUA_MESA", { mesaId: m.id, fase: m.fase, codigo });
  }

  #enviar<T extends keyof ServidorParaClienteTorneio>(c: ClienteDoTorneio, tipo: T, payload: ServidorParaClienteTorneio[T]): void {
    c.send(tipo, payload);
  }

  #recusar(client: ClienteDoTorneio, code: string, message: string): void {
    this.#enviar(client, "TORNEIO_RECUSA", { code, message });
  }

  /** Teto de mensagens por conexão: avatar e confirmação não viram martelada no servidor. */
  #noRitmo(client: ClienteDoTorneio): boolean {
    const agora = Date.now();
    const r = this.#ritmo.get(client.sessionId);
    if (!r || agora - r.janela >= 1_000) {
      this.#ritmo.set(client.sessionId, { janela: agora, n: 1 });
      return true;
    }
    r.n += 1;
    if (r.n > CAPACIDADE_DO_SERVIDOR.mensagensPorSegundo) {
      this.#recusar(client, "RATE_LIMITED", "Calma: muitas ações em pouco tempo");
      return false;
    }
    return true;
  }
}

// ═══════════════════════════════ RECUPERAÇÃO NO BOOT ═══════════════════════════════

/**
 * Reabre os torneios em andamento gravados no armazém. Chamado UMA vez, pelo `index.ts`, depois de o
 * servidor escutar. Lobby, encerrado e interrompido não são reabertos (e o arquivo é apagado).
 *
 * O que volta: a chave, o elenco, os resultados já confirmados e a fase. O que NÃO volta: as partidas
 * que estavam em curso — elas recomeçam do início, com cartas novas. Os participantes voltam pelo
 * MESMO código, com a mesma conta.
 */
export interface BalancoDaRecuperacao {
  reabertos: number;
  /** Lobby ou torneio que expirou enquanto o servidor estava fora: encerrado, apagado e CONTADO. */
  expirados: number;
  /** Encerrado/interrompido cuja retenção já passou: apagado. */
  descartados: number;
  ilegiveis: number;
  orfaos: number;
  ignorados: number;
  /** Não reabriu (o arquivo FICA para o próximo boot). */
  falhas: number;
}

/**
 * XP DO TORNEIO — SÓ com a política de XP por modalidade LIGADA (aprovada no código + variável no
 * servidor), SÓ se o torneio COMEÇOU com ela ligada e SÓ com o fim oficial coerente e os fatos completos
 * (`creditoDoTorneio` devolve `null` no resto). Desligada — o padrão —, nada acontece: zero XP.
 * Nunca lança. Devolve `false` só quando HAVIA crédito e ele não ficou guardado na fila em disco.
 */
function creditarTorneioSeLigado(t: TorneioOnline): boolean {
  if (!politicaAtiva()) return true;
  // REGRA 3: o torneio já foi creditado mesa a mesa. A política antiga (torneio inteiro) não roda: sem dupla contagem.
  if (regraXp3Ativa()) return true;
  try {
    const c = creditoDoTorneio(t);
    if (c) return progressoEmUso().torneioEncerrado?.(c) !== false;
    if (t.xpLigado === true && fimCoerente(t)) console.error(`[torneio] torneio ${t.codigo} encerrou com fatos de XP incompletos: nenhum crédito`);
    return true;
  } catch (e) {
    console.error(`[torneio] crédito do torneio não enviado (${(e as Error)?.name ?? "erro"})`);
    return false;
  }
}

/**
 * Reabre os torneios gravados no armazém. Chamado UMA vez pelo `index.ts`, depois do listen.
 *
 *   • lobby no prazo      → reaberto com o MESMO código e as MESMAS inscrições (voltam pelo código);
 *   • andamento no prazo  → reaberto; resultados confirmados intactos; mesas em jogo recomeçam;
 *   • encerrado/interrompido → reaberto só pelo resto da retenção (a chave final segue visível);
 *   • vencido             → encerrado, apagado e contado no log — nunca em silêncio.
 */
export async function recuperarTorneios(): Promise<BalancoDaRecuperacao> {
  const armazem = armazemEmUso();
  const lidos = armazem.carregarTodos();
  const b: BalancoDaRecuperacao = {
    reabertos: 0, expirados: 0, descartados: 0, ilegiveis: lidos.ilegiveis, orfaos: lidos.orfaos,
    ignorados: lidos.ignorados, falhas: 0,
  };
  const agora = Date.now();
  // Recuperação chamada duas vezes não abre duas salas do mesmo torneio.
  const vivos = new Set([...salasVivas].map((s) => s.idDoTorneio()));
  for (const t of lidos.torneios) {
    if (vivos.has(t.id)) continue;
    if (expirarSeVencido(t, agora)) {
      armazem.apagar(t.id);
      b.expirados++;
      continue;
    }
    if ((t.status === "encerrado" || t.status === "interrompido")
      && (t.encerradoEm ?? 0) + CAPACIDADE_DO_SERVIDOR.retencaoAposFimMs <= agora) {
      // O processo pode ter caído entre gravar o fim e guardar o crédito: guarda agora (idempotente no
      // banco) e só então apaga. Se não deu para guardar, o arquivo fica para o próximo boot.
      if (!creditarTorneioSeLigado(t)) { b.falhas++; continue; }
      armazem.apagar(t.id);
      b.descartados++;
      continue;
    }
    const bilhete = randomUUID();
    recuperacoes.set(bilhete, t);
    try {
      await matchMaker.createRoom("torneio", { recuperar: bilhete });
      b.reabertos++;
    } catch (e) {
      recuperacoes.delete(bilhete);
      b.falhas++;
      console.error(`[torneio] não foi possível reabrir um torneio (${(e as Error)?.name ?? "erro"})`);
    }
  }
  return b;
}
