// O COORDENADOR DO TORNEIO ONLINE — puro, sem Colyseus, sem rede, sem disco.
//
// É a contraparte do `orquestrador.ts` do torneio solo, com uma diferença que muda tudo: aqui
// quem decide é o SERVIDOR, e os participantes humanos são contas verificadas que jogam ao mesmo
// tempo, cada uma na própria mesa. Este módulo sabe:
//
//   • quem se inscreveu, quem confirmou e quem é o anfitrião (só no lobby);
//   • o sorteio do elenco fechado — humanos confirmados + bots até 16/32 — e das mesas iniciais;
//   • que mesa está pendente, jogando ou encerrada, e QUAL tentativa de cada mesa pode reportar;
//   • o resultado de cada mesa, registrado UMA vez, e a montagem da fase seguinte quando — e só
//     quando — TODAS as mesas da fase atual têm resultado confirmado;
//   • o campeão, a eliminação e a expiração.
//
// O que ele NÃO sabe: jogar. A partida é do motor (mesas só de bots) ou da KingRoom (mesas com
// humano). O coordenador recebe FATOS de partida terminada, confere contra as regras oficiais
// (`fatosValidos`, do motor) e classifica pela MESMA cadeia de desempate do torneio solo
// (`classificar`, do motor). Nada de classificação, desempate ou cruzamento é reimplementado aqui.
//
// ESTADO MUTÁVEL, RESPOSTAS EXPLÍCITAS. A sala mantém um único objeto e o persiste depois de cada
// mudança; cada operação devolve o que aconteceu (registrado, duplicado, contraditório…) em vez de
// lançar, porque o chamador precisa decidir o que dizer a quem pediu.
import {
  ASSENTOS_POR_MESA, CLASSIFICADOS_POR_MESA, NOMES_EXTRAS_DO_TORNEIO, PARTICIPANTES_DO_FORMATO, USO,
  classificar, createRng, cruzarClassificados, derivar, ehFormato, fasesDoTorneio, fatosValidos,
  mesasDaFaseDoTorneio, mesmosFatos, shuffle,
  type Classificacao, type FatosDaMesa, type FormatoId,
} from "@king/engine";
import { createHmac, randomBytes } from "node:crypto";
import { embaralharSeguro, inteiroSeguro } from "../match/baralho.js";
import { AVATARES, AVATARES_DE_BOT, NIVEL_DO_AVATAR, NOMES_DE_BOT, TEMAS_DA_MESA, TEMAS_LIVRES, avatarValido, temaValido, type Avatar, type TemaDaMesa } from "../rooms/identidade.js";
/** A frase da recusa de um avatar ainda bloqueado para a conta. */
const MENSAGEM_DO_AVATAR_BLOQUEADO = (a: Avatar): string => `Esse avatar libera no nível ${NIVEL_DO_AVATAR[a]}. Escolha outro.`;

/** Os limites operacionais. Decisões de produto, num lugar só. */
export const LIMITES_PADRAO = Object.freeze({
  /** Mínimo de humanos para iniciar. Com um só, é o torneio solo — que já existe, sem servidor. */
  minHumanos: 2,
  /** Um lobby que ninguém inicia expira. */
  lobbyExpiraMs: 30 * 60_000,
  /**
   * Teto de duração de um torneio iniciado. A Copa tem 4 fases; uma partida de 10 mãos leva
   * ~15–20 min com humanos. 4 h é folga de mais de duas vezes sobre o pior caso esperado.
   */
  andamentoExpiraMs: 4 * 60 * 60_000,
  /** Quantas vezes uma mesa pode ser reaberta (sala perdida, servidor reiniciado) antes de desistir. */
  tentativasPorMesa: 3,
  /** O limite do apelido — o mesmo da mesa. */
  apelidoMax: 14,
  /**
   * ABANDONO (decisão do dono, 26/11/2026; prazo revisto para 5 min em 27/11/2026). Ausência CONTÍNUA
   * de um participante humano de um torneio iniciado: passado este prazo ele não volta mais — o bot
   * assume o assento dele de vez. Uma queda curta (rede, tela bloqueada, recarga) dentro do prazo
   * continua permitindo a volta.
   */
  ausenciaMaxMs: 5 * 60_000,
  /**
   * INATIVIDADE (decisão do dono, 27/11/2026). Humano CONECTADO que deixa o servidor jogar por ele: a
   * contagem começa na primeira decisão dele (carta ou trunfo) que o servidor teve de tomar por prazo
   * esgotado, e só corre enquanto a mesa dele está em jogo. Qualquer gesto humano dele zera. Passado
   * este prazo: abandono definitivo, igual ao da ausência. Ver `marcarDecisaoAutomatica`.
   */
  inatividadeMaxMs: 5 * 60_000,
  /**
   * Lobby sem ATIVIDADE HUMANA por este prazo: encerrado. Atividade = um gesto de pessoa (entrar pelo
   * código, escolher o bicho, confirmar, iniciar). Conexão aberta, ping/heartbeat e reconexão automática
   * NÃO contam: um celular esquecido com o app aberto não segura o lobby (decisão do dono, 26/11/2026).
   */
  lobbySemHumanosMs: 5 * 60_000,
  /**
   * Torneio iniciado sem NENHUM humano ATIVO (todos ausentes, inativos ou já abandonados) por este
   * prazo: encerrado como abandonado, sem campeão, logo sem XP.
   */
  torneioSemHumanosMs: 5 * 60_000,
  /**
   * INTERVALO ENTRE FASES (decisão do dono, 27/11/2026): até 60 s entre o fim oficial de uma fase e a
   * abertura das mesas da seguinte. Começa antes se TODOS os humanos elegíveis da fase seguinte
   * tocarem "Estou pronto"; bots nunca atrasam; sem humano elegível, não há intervalo. Não conta como
   * inatividade (a inatividade já está pausada entre mesas).
   */
  intervaloEntreFasesMs: 60_000,
});

/**
 * Os limites EM USO. Mutáveis pelo mesmo motivo de `match/tempos.ts`: os testes precisam exercitar
 * expiração sem esperar 30 minutos. Produção nunca chama `configurarLimites`.
 */
export const LIMITES_DO_TORNEIO: { -readonly [K in keyof typeof LIMITES_PADRAO]: number } = { ...LIMITES_PADRAO };
/**
 * D2 (decisão do dono, 23/11/2026): torneio com UM humano autenticado e o resto bots — atrás de
 * `KING_TORNEIO_UM_HUMANO=1` no servidor, DESLIGADO por padrão (vale o mínimo de sempre, 2).
 */
export function minHumanosParaIniciar(env: Record<string, string | undefined> = process.env): number {
  return env.KING_TORNEIO_UM_HUMANO === "1" ? 1 : LIMITES_DO_TORNEIO.minHumanos;
}

/** Só para testes. */
export function configurarLimites(p: Partial<typeof LIMITES_DO_TORNEIO>): void { Object.assign(LIMITES_DO_TORNEIO, p); }
/**
 * A BASE dos testes: a suíte antiga foi escrita antes do intervalo entre fases e o desliga (0) no
 * setup do Vitest (`src/testes/semIntervalo.ts`); os testes do intervalo o ligam explicitamente.
 * Produção nunca chama isto.
 */
let baseDosTestes: Partial<typeof LIMITES_DO_TORNEIO> = {};
export function definirBaseDosLimitesParaTestes(p: Partial<typeof LIMITES_DO_TORNEIO>): void {
  baseDosTestes = { ...p };
  Object.assign(LIMITES_DO_TORNEIO, p);
}
export function restaurarLimites(): void { Object.assign(LIMITES_DO_TORNEIO, LIMITES_PADRAO, baseDosTestes); }

export type StatusDoTorneio = "lobby" | "andamento" | "encerrado" | "interrompido";
export type EstadoDaMesa = "pendente" | "jogando" | "encerrada";

export interface Inscrito {
  playerId: string;
  nick: string;
  avatar: string;
  confirmado: boolean;
  /** Ordem de chegada. É ela que decide o próximo anfitrião. */
  ordem: number;
}

export interface ParticipanteOnline {
  /** Índice estável na chave: 0..15 / 0..31. É o único identificador que vai a público. */
  id: number;
  nome: string;
  avatar: string;
  humano: boolean;
  /** SERVER-ONLY. `null` para bot. Nunca entra no estado sincronizado. */
  playerId: string | null;
}

export interface ResultadoOnline {
  /** A tentativa (chave) que produziu este resultado. */
  chave: string;
  /** O id da partida no servidor que a executou. */
  partidaId: string;
  fatos: FatosDaMesa;
  classificacao: Classificacao;
  registradoEm: number;
  /**
   * Participação de cada ASSENTO (ordem de `assentos`), decidida pela sala que jogou com a mesma regra
   * do XP da partida: conectado no fim e ≥ 60% das próprias jogadas. Ausente (mesa só de bots, arquivo
   * antigo) = não informada, e quem lê trata como NÃO participou.
   */
  participacao?: boolean[];
}

export interface MesaOnline {
  /** `f{fase}m{indice}` — o mesmo formato do torneio solo. */
  id: string;
  fase: number;
  indice: number;
  /** Ids de participante por assento (0..3). */
  assentos: number[];
  /** SERVER-ONLY. Só desempata (`classificar`) e confere o arquivo. NÃO distribui cartas. */
  semente: number;
  estado: EstadoDaMesa;
  /** Quantas vezes a mesa foi aberta. */
  tentativas: number;
  /**
   * SERVER-ONLY. A credencial da tentativa ATUAL. Só a sala aberta com esta chave pode reportar o
   * resultado — uma sala de uma tentativa anterior (que alguém considerou perdida) não pode.
   */
  chave: string | null;
  resultado: ResultadoOnline | null;
  /** SERVER-ONLY. Quando a tentativa atual foi aberta (telemetria de duração). Ausente em arquivo antigo. */
  abertaEm?: number;
}

/** O intervalo em curso entre duas fases (relógio do servidor; gravado: o reinício não renova). */
export interface IntervaloEntreFases {
  /** A fase cujas mesas esperam o intervalo acabar. */
  fase: number;
  desde: number;
  ate: number;
  /** Contas que tocaram "Estou pronto". */
  prontos: string[];
}

export interface TorneioOnline {
  versao: 1;
  id: string;
  codigo: string;
  formato: FormatoId;
  status: StatusDoTorneio;
  criadoEm: number;
  iniciadoEm: number | null;
  encerradoEm: number | null;
  /** `playerId` do anfitrião. Só tem poder no lobby: confirmar o início. */
  anfitriao: string | null;
  inscritos: Inscrito[];
  participantes: ParticipanteOnline[];
  mesas: MesaOnline[];
  /**
   * SERVER-ONLY. 32 bits. As cartas e o sorteio público (chave, nomes e avatares dos bots) NÃO saem
   * dela. Só decide as sementes de desempate das mesas nos torneios SEM `sementeDasMesas` (arquivos
   * gravados antes de 08/12/2026); nos novos, fica só pela forma do arquivo e pelos testes.
   */
  semente: number;
  /**
   * SERVER-ONLY (08/12/2026). 256 bits do `crypto`, em hex: a chave do HMAC-SHA-256 de onde saem as
   * sementes das mesas (`sementeDaMesa`). Uma semente de mesa não leva a esta chave nem às outras mesas.
   * Fica no processo e no arquivo do torneio (0600); nunca no estado sincronizado, em mensagem ou em log.
   * Ausente = arquivo anterior: as mesas dele seguem a derivação antiga, para retomar igual.
   */
  sementeDasMesas?: string;
  campeao: number | null;
  motivo: string | null;
  proximaOrdem: number;
  /**
   * SERVER-ONLY. Conta → desde quando está AUSENTE (relógio do servidor). Gravado no arquivo: um
   * reinício do servidor não zera o contador de ninguém. Arquivos anteriores não têm o campo (= {}).
   */
  ausencias?: Record<string, number>;
  /**
   * SERVER-ONLY. Conta → ms de AUSÊNCIA já gastos desde a última jogada humana efetiva dela (02/12/2026).
   * Voltar ao torneio PAUSA a contagem (o tempo conectado não conta), mas não a zera: uma nova ausência
   * continua de onde a anterior parou. Só uma jogada válida da própria pessoa na mesa (carta ou trunfo)
   * devolve os 5 min inteiros — reconexão, recarga, heartbeat, consulta da chave e jogada de bot não.
   * Gravado: reinício não zera. Arquivo anterior não tem (= {}).
   */
  ausenciaConsumida?: Record<string, number>;
  /** SERVER-ONLY. Conta → quando o abandono foi declarado. Definitivo: a conta não volta a este torneio. */
  abandonos?: Record<string, number>;
  /** SERVER-ONLY. Último GESTO humano no lobby (relógio do servidor). Ausente em arquivo antigo = `criadoEm`. */
  atividadeEm?: number;
  /**
   * SERVER-ONLY. Conta → desde quando está INATIVA com a mesa em jogo (relógio do servidor): o instante
   * da primeira decisão que o servidor tomou por ela sem gesto dela depois — recuado do que já estava
   * acumulado (ver `inatividadeAcumulada`). Gravado: reinício não zera. Arquivo anterior não tem (= {}).
   */
  inativos?: Record<string, number>;
  /**
   * SERVER-ONLY. Conta → ms de inatividade já acumulados e PAUSADOS (a mesa dela acabou e ela espera
   * as outras; ou o servidor reiniciou). Retomam na próxima decisão tomada por ela; um gesto zera.
   */
  inatividadeAcumulada?: Record<string, number>;
  /** O intervalo entre fases em curso (ou nada). Arquivo anterior não tem (= sem intervalo). */
  intervalo?: IntervaloEntreFases | null;
  /** SERVER-ONLY. Duração de cada intervalo já encerrado, em ms (telemetria). */
  intervalosMs?: number[];
  /** SERVER-ONLY. Conta → quando saiu DE VEZ por escolha própria (subconjunto de `abandonos`). */
  saidasVoluntarias?: Record<string, number>;
  /**
   * SERVER-ONLY. O torneio COMEÇOU com a política de XP ligada. Só estes podem render XP: ligar a política
   * nunca alcança um torneio anterior (em andamento ou já encerrado). Ausente = não rende.
   */
  xpLigado?: true;
  /**
   * MINI-TORNEIO INDIVIDUAL NA CONTA (08/12/2026, `rooms/solo.ts`): 1 conta + bots no resto da chave, privado,
   * começa na hora. Gravado: a recuperação o reabre como solo. Ausente = torneio comum.
   */
  solo?: true;
  /**
   * A TOALHA das mesas (30/11/2026): a que o anfitrião escolheu no lobby ou, sem escolha, a que ele equipou.
   * Vale em todas as fases e sobrevive ao reinício. Ausente (arquivo anterior) = a padrão.
   */
  toalha?: TemaDaMesa;
}

export type Recusa =
  | "AVATAR_BLOQUEADO"
  | "TORNEIO_JA_COMECOU" | "TORNEIO_CHEIO" | "TORNEIO_ENCERRADO" | "NAO_INSCRITO" | "NAO_ANFITRIAO"
  | "HUMANOS_INSUFICIENTES" | "AVATAR_INVALIDO" | "TOALHA_INVALIDA" | "TOALHA_BLOQUEADA" | "FORA_DA_FASE" | "PRAZO_DE_VOLTA_ESGOTADO";

export type Resposta<T = object> = ({ ok: true } & T) | { ok: false; code: Recusa; message: string };

const recusa = (code: Recusa, message: string): { ok: false; code: Recusa; message: string } => ({ ok: false, code, message });

export const idDaMesaOnline = (fase: number, indice: number): string => `f${fase}m${indice}`;

/** Quantas pessoas o formato tem. */
export const capacidade = (t: Pick<TorneioOnline, "formato">): number => PARTICIPANTES_DO_FORMATO[t.formato];
export const totalDeFases = (t: Pick<TorneioOnline, "formato">): number => fasesDoTorneio(capacidade(t));

// ═══════════════════════════════ CRIAÇÃO E LOBBY ═══════════════════════════════

// ═══════════════════════════════ SEMENTES DAS MESAS ═══════════════════════════════
//
// A semente de uma mesa só desempata (`classificar`). Antes, saía de `derivar(semente, …)`, do motor:
// misturas de 32 bits INVERSÍVEIS — quem tivesse a semente de uma mesa voltaria à do torneio e dali às
// de todas as outras mesas e fases. Agora sai de um HMAC-SHA-256 com chave de 256 bits do `crypto`.
// A derivação antiga continua só para os arquivos gravados antes (sem `sementeDasMesas`).

const FORMA_DA_SEMENTE_DAS_MESAS = /^[0-9a-f]{64}$/;

/** 256 bits do gerador criptográfico do sistema, em hex. Um por torneio, sorteado na criação. */
export const novaSementeDasMesas = (): string => randomBytes(32).toString("hex");

/** A semente de desempate da mesa (fase, índice). Determinística dado o torneio: a retomada refaz igual. */
export function sementeDaMesa(t: Pick<TorneioOnline, "semente" | "sementeDasMesas">, fase: number, indice: number): number {
  if (t.sementeDasMesas === undefined) return derivar(t.semente, USO.mesa, fase, indice); // arquivo anterior
  return createHmac("sha256", Buffer.from(t.sementeDasMesas, "hex"))
    .update(`king:torneio:mesa:v1:${fase}:${indice}`)
    .digest()
    .readUInt32BE(0);
}

/**
 * `sementeDasMesas`: a produção (`TorneioRoom`) SEMPRE passa `novaSementeDasMesas()`. Omitir é o caminho
 * dos testes reproduzíveis e o mesmo dos arquivos antigos (derivação antiga, só desempate).
 */
export function criarTorneio(p: {
  id: string; codigo: string; formato: FormatoId; agora: number; semente: number; sementeDasMesas?: string;
}): TorneioOnline {
  if (!ehFormato(p.formato)) throw new Error("formato desconhecido");
  if (p.sementeDasMesas !== undefined && !FORMA_DA_SEMENTE_DAS_MESAS.test(p.sementeDasMesas)) {
    throw new Error("semente das mesas fora da forma (256 bits em hex)");
  }
  return {
    versao: 1,
    id: p.id,
    codigo: p.codigo,
    formato: p.formato,
    status: "lobby",
    criadoEm: p.agora,
    iniciadoEm: null,
    encerradoEm: null,
    anfitriao: null,
    inscritos: [],
    participantes: [],
    mesas: [],
    semente: p.semente >>> 0,
    ...(p.sementeDasMesas !== undefined ? { sementeDasMesas: p.sementeDasMesas } : {}),
    campeao: null,
    motivo: null,
    proximaOrdem: 0,
  };
}

/**
 * O apelido de quem se inscreve: aparado, no limite da mesa, e ÚNICO no torneio (a chave mostra
 * nomes, e dois "Ana" na mesma chave seriam ilegíveis). Não único → recebe " 2", " 3"…
 */
function apelidoUnico(t: TorneioOnline, bruto: unknown, playerId: string): string {
  const base = (typeof bruto === "string" ? bruto.replace(/\s+/g, " ").trim() : "").slice(0, LIMITES_DO_TORNEIO.apelidoMax)
    || `Jogador ${t.inscritos.length + 1}`;
  const usados = new Set(t.inscritos.filter((i) => i.playerId !== playerId).map((i) => i.nick.toLowerCase()));
  if (!usados.has(base.toLowerCase())) return base;
  for (let n = 2; n < 100; n++) {
    const sufixo = ` ${n}`;
    const tentativa = base.slice(0, LIMITES_DO_TORNEIO.apelidoMax - sufixo.length) + sufixo;
    if (!usados.has(tentativa.toLowerCase())) return tentativa;
  }
  return base;
}

/**
 * Inscreve — ou reconhece quem já estava inscrito. Depois do início, só reconhece: o elenco está
 * fechado, e quem não é participante humano recebe `TORNEIO_JA_COMECOU`.
 */
export function inscrever(
  t: TorneioOnline, p: { playerId: string; nick?: unknown; avatar?: unknown; podeUsar?: (avatar: string) => boolean },
): Resposta<{ inscrito: Inscrito | null; participante: ParticipanteOnline | null; novo: boolean }> {
  if (t.status === "andamento" || t.status === "encerrado") {
    const participante = t.participantes.find((x) => x.humano && x.playerId === p.playerId) ?? null;
    if (!participante) return recusa("TORNEIO_JA_COMECOU", "Este torneio já começou");
    if (abandonou(t, p.playerId)) return recusa("PRAZO_DE_VOLTA_ESGOTADO", AVISO_DE_ABANDONO);
    return { ok: true, inscrito: null, participante, novo: false };
  }
  if (t.status !== "lobby") return recusa("TORNEIO_ENCERRADO", "Este torneio foi encerrado");
  const existente = t.inscritos.find((i) => i.playerId === p.playerId);
  if (existente) return { ok: true, inscrito: existente, participante: null, novo: false };
  if (t.inscritos.length >= capacidade(t)) return recusa("TORNEIO_CHEIO", "O torneio já está completo");
  // SÓ NA INSCRIÇÃO NOVA: quem já está no torneio fica com o avatar que tinha (acima).
  const avatar = avatarValido(p.avatar);
  if (p.podeUsar && !p.podeUsar(avatar)) return recusa("AVATAR_BLOQUEADO", MENSAGEM_DO_AVATAR_BLOQUEADO(avatar));
  const inscrito: Inscrito = {
    playerId: p.playerId,
    nick: apelidoUnico(t, p.nick, p.playerId),
    avatar,
    confirmado: false,
    ordem: t.proximaOrdem++,
  };
  t.inscritos.push(inscrito);
  if (t.anfitriao === null) t.anfitriao = p.playerId;
  return { ok: true, inscrito, participante: null, novo: true };
}

/** Sai do lobby. Se era o anfitrião, o posto passa ao inscrito mais antigo. */
export function desinscrever(t: TorneioOnline, playerId: string): boolean {
  if (t.status !== "lobby") return false;
  const antes = t.inscritos.length;
  t.inscritos = t.inscritos.filter((i) => i.playerId !== playerId);
  if (t.inscritos.length === antes) return false;
  if (t.anfitriao === playerId) {
    const proximo = [...t.inscritos].sort((a, b) => a.ordem - b.ordem)[0];
    t.anfitriao = proximo?.playerId ?? null;
    delete t.toalha; // a toalha era do anterior: o novo começa na padrão, ou na que ele equipou
  }
  return true;
}

export function definirAvatar(t: TorneioOnline, playerId: string, avatar: unknown, podeUsar?: (avatar: string) => boolean): Resposta {
  if (t.status !== "lobby") return recusa("FORA_DA_FASE", "O torneio já começou");
  const i = t.inscritos.find((x) => x.playerId === playerId);
  if (!i) return recusa("NAO_INSCRITO", "Você não está inscrito neste torneio");
  if (typeof avatar !== "string" || !(AVATARES as readonly string[]).includes(avatar)) {
    return recusa("AVATAR_INVALIDO", "Avatar desconhecido");
  }
  if (podeUsar && !podeUsar(avatar)) return recusa("AVATAR_BLOQUEADO", MENSAGEM_DO_AVATAR_BLOQUEADO(avatar as Avatar));
  i.avatar = avatar;
  return { ok: true };
}

const ehToalha = (v: unknown): v is TemaDaMesa => typeof v === "string" && (TEMAS_DA_MESA as readonly string[]).includes(v);

/** A toalha com que as mesas abrem. */
export const toalhaDoTorneio = (t: Pick<TorneioOnline, "toalha">): TemaDaMesa => temaValido(t.toalha);

/**
 * O anfitrião escolhe a toalha das mesas, só no lobby: uma livre, ou uma das `liberadas` (as que o BANCO diz que
 * ELE liberou). A mesma regra da sala comum.
 */
export function definirToalha(t: TorneioOnline, playerId: string, toalha: unknown, liberadas: ReadonlySet<string>): Resposta {
  if (t.status !== "lobby") return recusa("FORA_DA_FASE", "O torneio já começou");
  if (t.anfitriao !== playerId) return recusa("NAO_ANFITRIAO", "Só o anfitrião escolhe a toalha das mesas");
  if (!ehToalha(toalha)) return recusa("TOALHA_INVALIDA", "Toalha desconhecida");
  if (!TEMAS_LIVRES.includes(toalha) && !liberadas.has(toalha)) return recusa("TOALHA_BLOQUEADA", "Essa toalha ainda não foi liberada");
  t.toalha = toalha;
  return { ok: true };
}

/** Sem escolha ainda: vale a toalha que o anfitrião equipou. Devolve se mudou. */
export function usarToalhaEquipada(t: TorneioOnline, playerId: string, toalha: unknown): boolean {
  if (t.status !== "lobby" || t.anfitriao !== playerId || t.toalha !== undefined || !ehToalha(toalha)) return false;
  t.toalha = toalha;
  return true;
}

export function confirmar(t: TorneioOnline, playerId: string, confirmado: boolean): Resposta {
  if (t.status !== "lobby") return recusa("FORA_DA_FASE", "O torneio já começou");
  const i = t.inscritos.find((x) => x.playerId === playerId);
  if (!i) return recusa("NAO_INSCRITO", "Você não está inscrito neste torneio");
  i.confirmado = confirmado === true;
  return { ok: true };
}

export const confirmados = (t: TorneioOnline): Inscrito[] =>
  t.inscritos.filter((i) => i.confirmado).sort((a, b) => a.ordem - b.ordem);

// ═══════════════════════════════ INÍCIO: O ELENCO FECHA ═══════════════════════════════

/** Quem sorteia o que TODOS veem: a ordem da chave e os nomes e avatares dos bots. */
export interface SorteioPublico {
  embaralhar<T>(itens: readonly T[], uso: number): T[];
  /** Um inteiro em [0, n). `rotulo` só importa ao sorteio reproduzível. */
  inteiro(n: number, rotulo: number): number;
}

/** O da produção: gerador criptográfico, sem nenhuma relação com a semente do torneio. */
export const sorteioSeguro: SorteioPublico = {
  embaralhar: (itens) => embaralharSeguro(itens),
  inteiro: (n) => inteiroSeguro(n),
};

/** O reproduzível, para testes: o mesmo elenco e a mesma semente dão a mesma chave. */
export const sorteioDaSemente = (semente: number): SorteioPublico => ({
  embaralhar: (itens, uso) => shuffle(itens, createRng(derivar(semente, uso))),
  inteiro: (n, rotulo) => derivar(semente, USO.nomes, rotulo) % n,
});

/**
 * O anfitrião inicia. Regras:
 *   • só o anfitrião, só no lobby;
 *   • pelo menos DOIS humanos CONFIRMADOS;
 *   • quem estava inscrito e não confirmou fica de fora (devolvido em `removidos`) — um inscrito
 *     ausente não pode travar o torneio dos outros;
 *   • as vagas restantes são bots; depois disso, o elenco não muda mais.
 *
 * O sorteio é PÚBLICO (todos veem a chave e os nomes) e, por padrão, usa o gerador do sistema. O
 * reproduzível (`sorteioDaSemente`) é só dos testes, que precisam pedi-lo.
 */
export function iniciar(
  t: TorneioOnline, playerId: string, agora: number, sorteio: SorteioPublico = sorteioSeguro,
): Resposta<{ removidos: string[] }> {
  if (t.status !== "lobby") return recusa("FORA_DA_FASE", "O torneio já começou");
  if (t.anfitriao !== playerId) return recusa("NAO_ANFITRIAO", "Só o anfitrião pode iniciar o torneio");
  const humanos = confirmados(t);
  // O MINI-TORNEIO SOLO é a exceção explícita ao mínimo de humanos: exatamente a dona, confirmada.
  if (t.solo === true && humanos.length !== 1) return recusa("HUMANOS_INSUFICIENTES", "O torneio individual é só seu");
  const minimo = t.solo === true ? 1 : minHumanosParaIniciar();
  if (humanos.length < minimo) {
    return recusa("HUMANOS_INSUFICIENTES", minimo === 1 ? "É preciso pelo menos um jogador confirmado" : "São precisos pelo menos dois jogadores confirmados");
  }
  const n = capacidade(t);
  const removidos = t.inscritos.filter((i) => !i.confirmado).map((i) => i.playerId);

  const participantes: ParticipanteOnline[] = humanos.map((h, id) => ({
    id, nome: h.nick, avatar: h.avatar, humano: true, playerId: h.playerId,
  }));
  // Nomes de bot: os da mesa + os do torneio, embaralhados, sem repetir o apelido de
  // nenhum humano (um bot chamado "Duquesa" ao lado da humana "Duquesa" seria uma pegadinha).
  const nicks = new Set(humanos.map((h) => h.nick.toLowerCase()));
  const nomes = sorteio.embaralhar([...NOMES_DE_BOT, ...NOMES_EXTRAS_DO_TORNEIO], USO.nomes)
    .filter((nome) => !nicks.has(nome.toLowerCase()));
  for (let id = humanos.length; id < n; id++) {
    participantes.push({ id, nome: nomes[id - humanos.length] ?? `Bot ${id + 1}`, avatar: "", humano: false, playerId: null });
  }
  const ordem = sorteio.embaralhar(participantes.map((p) => p.id), USO.sorteio);

  // Avatares dos bots: distintos DENTRO de cada mesa inicial, desviando dos bichos dos humanos dela.
  // Oito bichos para quatro lugares: sempre cabe.
  for (let m = 0; m < ordem.length; m += ASSENTOS_POR_MESA) {
    const mesa = ordem.slice(m, m + ASSENTOS_POR_MESA);
    const usados = new Set(mesa.map((id) => participantes[id]).filter((p) => p.humano).map((p) => p.avatar));
    // Os especiais nunca vão para um bot: são conquista de quem joga.
    let k = sorteio.inteiro(AVATARES_DE_BOT.length, m);
    for (const id of mesa) {
      const p = participantes[id];
      if (p.humano) continue;
      while (usados.has(AVATARES_DE_BOT[k % AVATARES_DE_BOT.length])) k++;
      p.avatar = AVATARES_DE_BOT[k % AVATARES_DE_BOT.length];
      usados.add(p.avatar);
    }
  }

  t.participantes = participantes;
  t.mesas = [];
  for (let m = 0; m < ordem.length; m += ASSENTOS_POR_MESA) {
    t.mesas.push(novaMesa(t, 0, m / ASSENTOS_POR_MESA, ordem.slice(m, m + ASSENTOS_POR_MESA)));
  }
  t.inscritos = humanos;
  t.status = "andamento";
  t.iniciadoEm = agora;
  return { ok: true, removidos };
}

function novaMesa(t: TorneioOnline, fase: number, indice: number, assentos: number[]): MesaOnline {
  return {
    id: idDaMesaOnline(fase, indice), fase, indice, assentos,
    semente: sementeDaMesa(t, fase, indice),
    estado: "pendente", tentativas: 0, chave: null, resultado: null,
  };
}

// ═══════════════════════════════ LEITURA ═══════════════════════════════

export const faseAtual = (t: TorneioOnline): number => t.mesas.reduce((f, m) => Math.max(f, m.fase), 0);
export const mesasDaFase = (t: TorneioOnline, fase: number): MesaOnline[] =>
  t.mesas.filter((m) => m.fase === fase).sort((a, b) => a.indice - b.indice);
export const mesaPorId = (t: TorneioOnline, id: string): MesaOnline | undefined => t.mesas.find((m) => m.id === id);
export const temHumano = (t: TorneioOnline, m: MesaOnline): boolean => m.assentos.some((id) => t.participantes[id]?.humano);
export const participanteDe = (t: TorneioOnline, playerId: string): ParticipanteOnline | undefined =>
  t.participantes.find((p) => p.humano && p.playerId === playerId);
/** As contas humanas sentadas numa mesa. */
export const humanosDaMesa = (t: TorneioOnline, m: MesaOnline): string[] =>
  m.assentos.map((id) => t.participantes[id]).filter((p) => p?.humano && p.playerId).map((p) => p.playerId!);

/** A mesa em que o participante está AGORA (a da fase atual, sem resultado), se houver. */
export function mesaAtualDe(t: TorneioOnline, id: number): MesaOnline | undefined {
  if (t.status !== "andamento") return undefined;
  return mesasDaFase(t, faseAtual(t)).find((m) => m.assentos.includes(id) && !m.resultado);
}

export const classificouNa = (m: MesaOnline, id: number): boolean => {
  const i = m.resultado ? m.resultado.classificacao.ordem.indexOf(id) : -1;
  return i >= 0 && i < CLASSIFICADOS_POR_MESA;
};

/**
 * Eliminado: tem uma mesa com resultado em que não seguiu adiante — fora dos dois primeiros numa
 * fase comum; fora do PRIMEIRO lugar na final, que tem um campeão só.
 */
export const eliminado = (t: TorneioOnline, id: number): boolean =>
  t.mesas.some((m) => m.resultado && m.assentos.includes(id) && (
    m.fase >= totalDeFases(t) - 1 ? m.resultado.classificacao.ordem[0] !== id : !classificouNa(m, id)
  ));

/** O que o participante está vivendo agora — é o que a tela dele mostra. */
export type SituacaoDoParticipante = "jogando" | "aguardando" | "eliminado" | "campeao" | "encerrado";
export function situacaoDe(t: TorneioOnline, id: number): SituacaoDoParticipante {
  if (t.campeao === id) return "campeao";
  if (eliminado(t, id)) return "eliminado";
  if (t.status !== "andamento") return "encerrado";
  return mesaAtualDe(t, id) ? "jogando" : "aguardando";
}

/**
 * Os playerIds de humanos ainda VIVOS (não eliminados) num torneio em andamento, ou inscritos no lobby.
 * Quem ABANDONOU não está mais aqui: fica livre para outro torneio (e não volta a este).
 */
export function humanosAtivos(t: TorneioOnline): string[] {
  if (t.status === "lobby") return t.inscritos.map((i) => i.playerId);
  if (t.status !== "andamento") return [];
  return t.participantes.filter((p) => p.humano && !eliminado(t, p.id) && !abandonou(t, p.playerId!)).map((p) => p.playerId!);
}

// ═══════════════════════════════ PRESENÇA, AUSÊNCIA E ABANDONO ═══════════════════════════════
//
// O RELÓGIO É O DO SERVIDOR, sempre recebido como `agora` (os testes controlam o tempo). O do celular
// nunca entra aqui: mudar a hora do aparelho não muda prazo nenhum.

export const AVISO_DE_ABANDONO =
  "O prazo para voltar a este torneio expirou: você ficou mais de 5 minutos fora ou sem jogar, e um bot assumiu o seu lugar.";
/** Prefixo do `motivo` de um fim por abandono — distingue abandono de fim normal (campeão) e de expiração. */
export const MOTIVO_DE_ABANDONO = "abandono:";

export const abandonou = (t: TorneioOnline, playerId: string): boolean => t.abandonos?.[playerId] !== undefined;

/** As contas humanas que contam para a presença: inscritas (lobby) ou participantes humanos (iniciado). */
function contasHumanas(t: TorneioOnline): string[] {
  if (t.status === "lobby") return t.inscritos.map((i) => i.playerId);
  return t.participantes.filter((p) => p.humano).map((p) => p.playerId!);
}

/** A conta saiu (queda, aba fechada, "Sair"): começa a contar a ausência — se ainda não estava contando. */
export function marcarAusente(t: TorneioOnline, playerId: string, agora: number): void {
  if (!contasHumanas(t).includes(playerId)) return;
  t.ausencias ??= {};
  if (t.ausencias[playerId] === undefined) t.ausencias[playerId] = agora;
}

/** Um gesto humano no lobby (entrar, bicho, confirmar, iniciar). Conexão e heartbeat não chamam isto. */
export function registrarAtividade(t: TorneioOnline, agora: number): void {
  if (t.status === "lobby") t.atividadeEm = Math.max(t.atividadeEm ?? 0, agora);
}

/**
 * A conta está conectada: a ausência acaba (só depois de `podeVoltar` ter dito sim). NOVAS AUSÊNCIAS
 * (decisão do dono, 02/12/2026): num torneio iniciado, o tempo que ela ficou fora é GUARDADO em
 * `ausenciaConsumida` — voltar não devolve o prazo. Ele só volta inteiro depois de uma jogada humana
 * efetiva (`registrarJogadaHumana`).
 */
export function marcarPresente(t: TorneioOnline, playerId: string, agora: number): void {
  const desde = t.ausencias?.[playerId];
  if (desde === undefined) return;
  delete t.ausencias![playerId];
  if (t.status !== "andamento") return;
  t.ausenciaConsumida ??= {};
  t.ausenciaConsumida[playerId] = (t.ausenciaConsumida[playerId] ?? 0) + Math.max(0, agora - desde);
}

/**
 * Quanto do prazo de ausência a conta já gastou AGORA: a ausência corrente (se está fora) mais o que
 * sobrou das anteriores sem jogada efetiva depois. Conectada, só conta o que já foi guardado.
 */
export function tempoAusente(t: TorneioOnline, playerId: string, agora: number): number {
  const desde = t.ausencias?.[playerId];
  const corrente = desde === undefined ? 0 : Math.max(0, agora - desde);
  return corrente + (t.ausenciaConsumida?.[playerId] ?? 0);
}

/**
 * Uma JOGADA humana da própria conta foi aceita na mesa (carta ou trunfo; nunca pedir a próxima mão,
 * conexão, recarga, heartbeat, consulta da chave ou jogada de bot): a próxima ausência volta a ter os
 * 5 min inteiros. Depois do prazo, não desfaz nada. Devolve `true` se o estado mudou.
 */
export function registrarJogadaHumana(t: TorneioOnline, playerId: string, agora: number): boolean {
  if (!humanoVivoNoTorneio(t, playerId) || t.ausenciaConsumida?.[playerId] === undefined) return false;
  if (!podeVoltar(t, playerId, agora)) return false;
  delete t.ausenciaConsumida[playerId];
  return true;
}

/**
 * A conta pode (re)entrar neste torneio — ou continuar agindo na mesa — AGORA? Não, se o abandono já
 * foi declarado, ou se — num torneio iniciado — a ausência OU a inatividade dela já passou do prazo
 * (mesmo que a ronda ainda não tenha passado para declarar: a porta fecha no instante exato, não no
 * próximo tique).
 */
export function podeVoltar(t: TorneioOnline, playerId: string, agora: number): boolean {
  if (abandonou(t, playerId)) return false;
  if (t.status !== "andamento") return true;
  if (t.ausencias?.[playerId] !== undefined && tempoAusente(t, playerId, agora) >= LIMITES_DO_TORNEIO.ausenciaMaxMs) return false;
  return tempoInativo(t, playerId, agora) < LIMITES_DO_TORNEIO.inatividadeMaxMs;
}

// ─────────────── INATIVIDADE (humano conectado que deixa o servidor jogar por ele) ───────────────
//
// A SEMÂNTICA (decisão do dono, 27/11/2026):
//   • COMEÇA na primeira decisão de mesa da conta — carta ou trunfo — que o servidor tomou por ela
//     porque o prazo da vez esgotou (`#expirou` da KingRoom), sem gesto dela depois;
//   • ZERA com qualquer gesto humano dela aceito na mesa: jogar carta, escolher trunfo, pedir (ou
//     desfazer) a próxima mão. No lobby vale a regra do lobby (`registrarAtividade`);
//   • NÃO conta como gesto: conexão, ping/heartbeat, reconexão automática, entrar na mesa, jogadas de
//     bot, nem o "pronto" automático do Placar (que também não inicia a contagem: não é jogada);
//   • PAUSA quando a mesa dela termina (espera pelas outras mesas, eliminada assistindo, apresentação
//     da mesa seguinte) e no reinício do servidor; RETOMA, do ponto em que parou, na próxima decisão
//     tomada por ela. Esperar não acumula: só acumula o tempo com a mesa dela em jogo;
//   • chegou a `inatividadeMaxMs` → abandono definitivo (igual ao da ausência): o bot assume o
//     assento, a volta é recusada, e um gesto que chegue DEPOIS do prazo não salva mais.

/** Quanto tempo de inatividade a conta soma AGORA (a corrente, ou a pausada). */
export function tempoInativo(t: TorneioOnline, playerId: string, agora: number): number {
  const desde = t.inativos?.[playerId];
  if (desde !== undefined) return Math.max(0, agora - desde);
  return t.inatividadeAcumulada?.[playerId] ?? 0;
}

const humanoVivoNoTorneio = (t: TorneioOnline, playerId: string): boolean =>
  t.status === "andamento" && !abandonou(t, playerId) && t.participantes.some((p) => p.humano && p.playerId === playerId);

/**
 * O servidor decidiu POR esta conta (prazo da vez esgotado, carta ou trunfo). Começa — ou retoma, do
 * ponto em que pausou — a contagem de inatividade. Devolve `true` se o estado mudou (a sala só grava
 * quando muda: uma vez por sequência, não a cada jogada).
 */
export function marcarDecisaoAutomatica(t: TorneioOnline, playerId: string, agora: number): boolean {
  if (!humanoVivoNoTorneio(t, playerId) || t.inativos?.[playerId] !== undefined) return false;
  const acumulado = t.inatividadeAcumulada?.[playerId] ?? 0;
  t.inativos ??= {};
  t.inativos[playerId] = agora - acumulado;
  if (t.inatividadeAcumulada) delete t.inatividadeAcumulada[playerId];
  return true;
}

/**
 * Um gesto humano da conta foi aceito na mesa: a inatividade ZERA — se a porta ainda estava aberta.
 * Depois do prazo o gesto não desfaz nada (a sala já recusa o gesto antes; isto é a rede de
 * segurança). Devolve `true` se o estado mudou.
 */
export function registrarGestoHumano(t: TorneioOnline, playerId: string, agora: number): boolean {
  if (!humanoVivoNoTorneio(t, playerId)) return false;
  if (tempoInativo(t, playerId, agora) >= LIMITES_DO_TORNEIO.inatividadeMaxMs) return false;
  let mudou = false;
  if (t.inativos?.[playerId] !== undefined) { delete t.inativos[playerId]; mudou = true; }
  if (t.inatividadeAcumulada?.[playerId] !== undefined) { delete t.inatividadeAcumulada[playerId]; mudou = true; }
  return mudou;
}

/**
 * PAUSA a inatividade corrente das contas dadas (a mesa delas acabou, ou o servidor reiniciou): o que
 * já correu fica guardado e só volta a correr na próxima decisão tomada pelo servidor por elas.
 */
export function pausarInatividade(t: TorneioOnline, contas: readonly string[], agora: number): void {
  for (const c of contas) {
    const desde = t.inativos?.[c];
    if (desde === undefined) continue;
    delete t.inativos![c];
    t.inatividadeAcumulada ??= {};
    t.inatividadeAcumulada[c] = Math.max(0, agora - desde);
  }
}

export interface EfeitoDaPresenca {
  /** Contas cujo abandono foi declarado AGORA. */
  abandonaram: string[];
  /** O torneio foi encerrado agora por não ter nenhum humano (lobby ou iniciado). */
  encerrado: boolean;
}

/**
 * A RONDA DA PRESENÇA. `conectadas` = as contas com conexão viva nesta sala agora. Idempotente.
 *
 *   • iniciado: ausente há `ausenciaMaxMs` ou mais, OU inativo (conectado, com o servidor jogando por
 *     ele) há `inatividadeMaxMs` ou mais → abandono DEFINITIVO (o bot assume o assento dali em
 *     diante; quem ficou segue jogando normalmente);
 *   • iniciado sem NENHUM humano ATIVO (ausente, inativo ou abandonado) há `torneioSemHumanosMs` →
 *     interrompido, motivo "abandono:" — sem campeão, logo sem crédito de XP (só ENCERRADO credita);
 *   • lobby sem NENHUM humano conectado há `lobbySemHumanosMs` → interrompido (lobby abandonado).
 *
 * Conta humana desconectada sem ausência registrada (não deveria acontecer) passa a contar AGORA —
 * a dúvida nunca encurta o prazo de ninguém.
 */
export function aplicarPresenca(t: TorneioOnline, conectadas: ReadonlySet<string>, agora: number): EfeitoDaPresenca {
  const efeito: EfeitoDaPresenca = { abandonaram: [], encerrado: false };
  if (t.status !== "lobby" && t.status !== "andamento") return efeito;
  const contas = contasHumanas(t);
  for (const c of contas) if (!conectadas.has(c)) marcarAusente(t, c, agora);
  const ausentes = contas.filter((c) => !conectadas.has(c));
  if (t.status === "andamento") {
    // Abandono por AUSÊNCIA (desconectado há o prazo) ou por INATIVIDADE (conectado, mas o servidor
    // joga por ele há o prazo, com a mesa em jogo). Conectado e ativo — ou esperando sem decisão
    // pendente — nunca entra aqui.
    for (const c of contas) {
      if (abandonou(t, c)) continue;
      const ausente = !conectadas.has(c) && tempoAusente(t, c, agora) >= LIMITES_DO_TORNEIO.ausenciaMaxMs;
      const inativo = tempoInativo(t, c, agora) >= LIMITES_DO_TORNEIO.inatividadeMaxMs;
      if (ausente || inativo) {
        t.abandonos ??= {};
        t.abandonos[c] = agora;
        efeito.abandonaram.push(c);
      }
    }
    // NENHUM HUMANO ATIVO: todos ausentes, inativos (com a mesa em jogo) ou já abandonados — conta
    // desde que o ÚLTIMO deixou de estar ativo. Um humano ativo (ou esperando) basta para seguir.
    const desde = contas.map((c) => naoAtivoDesde(t, c, conectadas));
    if (contas.length > 0 && desde.every((d): d is number => d !== null)) {
      if (agora - Math.max(...desde) >= LIMITES_DO_TORNEIO.torneioSemHumanosMs) {
        interromper(t, `${MOTIVO_DE_ABANDONO} nenhum humano ativo`, agora);
        efeito.encerrado = true;
      }
    }
    return efeito;
  }
  // LOBBY SEM ATIVIDADE HUMANA: conta desde o último gesto, com ou sem gente conectada.
  if (agora - (t.atividadeEm ?? t.criadoEm) >= LIMITES_DO_TORNEIO.lobbySemHumanosMs) {
    interromper(t, `${MOTIVO_DE_ABANDONO} lobby sem atividade humana`, agora);
    efeito.encerrado = true;
    return efeito;
  }
  if (contas.length > 0 && ausentes.length === contas.length) {
    // Lobby sem ninguém: conta desde a saída do ÚLTIMO humano.
    const ultimaSaida = Math.max(...ausentes.map((c) => t.ausencias?.[c] ?? agora));
    if (agora - ultimaSaida >= LIMITES_DO_TORNEIO.lobbySemHumanosMs) {
      interromper(t, `${MOTIVO_DE_ABANDONO} lobby sem nenhum humano`, agora);
      efeito.encerrado = true;
    }
  }
  return efeito;
}

/**
 * Desde quando a conta NÃO está ativa no torneio iniciado — ou `null` se está ativa (conectada e sem
 * inatividade correndo; esperar a próxima mesa com inatividade pausada também é estar ativo).
 */
function naoAtivoDesde(t: TorneioOnline, c: string, conectadas: ReadonlySet<string>): number | null {
  const marcas: number[] = [];
  if (!conectadas.has(c) && t.ausencias?.[c] !== undefined) marcas.push(t.ausencias[c]);
  if (t.inativos?.[c] !== undefined) marcas.push(t.inativos[c]);
  if (t.abandonos?.[c] !== undefined) marcas.push(t.abandonos[c]);
  return marcas.length ? Math.min(...marcas) : null;
}

/**
 * REINÍCIO DO SERVIDOR: ninguém está conectado à sala recuperada. Quem NÃO tinha ausência registrada
 * estava conectado quando o processo caiu — servidor fora do ar não é abandono dele, e o prazo começa
 * no boot. Quem JÁ estava ausente continua contando de onde parou: o reinício NÃO zera o contador.
 *
 * INATIVIDADE: a que estava correndo é PAUSADA no boot com o que já somava (o tempo fora do ar entra
 * na conta de quem já estava inativo — o reinício não zera nem dá prazo novo); ela retoma na próxima
 * decisão que o servidor tomar por aquela conta na mesa reaberta, e um gesto dela zera.
 */
export function prepararPresencaNaRecuperacao(t: TorneioOnline, agora: number): void {
  const contas = contasHumanas(t);
  for (const c of contas) marcarAusente(t, c, agora);
  pausarInatividade(t, contas, agora);
}

// ─────────────── SAÍDA DEFINITIVA (decisão do dono, 27/11/2026) ───────────────
//
// A pessoa escolheu, com confirmação, abandonar o torneio: o efeito é EXATAMENTE o do abandono por
// prazo (o bot assume o assento de vez, a volta é recusada, os demais seguem), só que AGORA — sem
// esperar 5 min. Não dá crédito nenhum: quem abandona não termina como participante ativo, e o
// torneio online não credita XP nesta entrega. Idempotente; eliminado ou fora do torneio: nada muda.

export type ResultadoDaSaida = "saiu" | "ja-saiu" | "fora";

export function abandonarDeVez(t: TorneioOnline, playerId: string, agora: number): ResultadoDaSaida {
  const p = participanteDe(t, playerId);
  if (t.status !== "andamento" || !p) return "fora";
  if (abandonou(t, playerId)) return "ja-saiu";
  if (eliminado(t, p.id)) return "fora";
  t.abandonos ??= {};
  t.abandonos[playerId] = agora;
  t.saidasVoluntarias ??= {};
  t.saidasVoluntarias[playerId] = agora;
  return "saiu";
}

// ─────────────── O PRAZO DE VOLTA, DITO PELO SERVIDOR ───────────────

export interface PrazoDeVolta {
  /** Quanto falta, pelo relógio do servidor, para a volta fechar. */
  restaMs: number;
  /** O que está correndo: a ausência (desconectado) ou a inatividade (o servidor joga por ele). */
  motivo: "ausencia" | "inatividade";
}

/**
 * Quanto resta para a volta desta conta fechar — só quando um contador ESTÁ CORRENDO (ausência ou
 * inatividade com a mesa em jogo). Esperando a próxima mesa, ou presente e jogando: `null` (não há
 * prazo correndo, e mostrar um seria enganoso). O cálculo usa só marcas gravadas pelo servidor:
 * recarregar, reconectar ou bater ponto não muda nada aqui.
 */
export function prazoDeVolta(t: TorneioOnline, playerId: string, agora: number, conectada: boolean): PrazoDeVolta | null {
  if (!humanoVivoNoTorneio(t, playerId)) return null;
  const p = participanteDe(t, playerId);
  if (!p || eliminado(t, p.id)) return null;
  const candidatos: PrazoDeVolta[] = [];
  if (!conectada && t.ausencias?.[playerId] !== undefined) {
    candidatos.push({ restaMs: Math.max(0, LIMITES_DO_TORNEIO.ausenciaMaxMs - tempoAusente(t, playerId, agora)), motivo: "ausencia" });
  }
  if (t.inativos?.[playerId] !== undefined) {
    candidatos.push({ restaMs: Math.max(0, LIMITES_DO_TORNEIO.inatividadeMaxMs - tempoInativo(t, playerId, agora)), motivo: "inatividade" });
  }
  if (!candidatos.length) return null;
  return candidatos.sort((a, b) => a.restaMs - b.restaMs)[0];
}

// ─────────────── O INTERVALO ENTRE FASES ───────────────

/** Há intervalo correndo agora? */
export const emIntervalo = (t: TorneioOnline): boolean => t.status === "andamento" && !!t.intervalo;

/**
 * Quem pode tocar "Estou pronto": os humanos sentados nas mesas da fase que espera, que não
 * abandonaram. Bots e eliminados não contam (nunca atrasam ninguém).
 */
export function elegiveisDoIntervalo(t: TorneioOnline): string[] {
  const iv = t.intervalo;
  if (!iv) return [];
  return mesasDaFase(t, iv.fase).flatMap((m) => humanosDaMesa(t, m)).filter((c) => !abandonou(t, c));
}

function abrirIntervalo(t: TorneioOnline, fase: number, agora: number): void {
  if (LIMITES_DO_TORNEIO.intervaloEntreFasesMs <= 0) return; // intervalo desligado
  t.intervalo = { fase, desde: agora, ate: agora + LIMITES_DO_TORNEIO.intervaloEntreFasesMs, prontos: [] };
  if (elegiveisDoIntervalo(t).length === 0) t.intervalo = null; // só bots seguem: ninguém a esperar
}

function fecharIntervalo(t: TorneioOnline, agora: number): void {
  const iv = t.intervalo;
  if (!iv) return;
  t.intervalosMs ??= [];
  t.intervalosMs.push(Math.max(0, Math.min(agora, iv.ate) - iv.desde));
  t.intervalo = null;
}

/**
 * Fecha o intervalo se ele terminou: prazo vencido (relógio do servidor) OU todos os elegíveis
 * prontos (ou nenhum elegível sobrou — todos abandonaram). Devolve `true` se fechou AGORA. Idempotente.
 */
export function fecharIntervaloSeAcabou(t: TorneioOnline, agora: number): boolean {
  const iv = t.intervalo;
  if (!iv || t.status !== "andamento") return false;
  const elegiveis = elegiveisDoIntervalo(t);
  if (agora >= iv.ate || elegiveis.every((c) => iv.prontos.includes(c))) {
    fecharIntervalo(t, agora);
    return true;
  }
  return false;
}

/** "Estou pronto". Só de quem é elegível, só com intervalo em curso. Devolve se o estado mudou. */
export function marcarPronto(t: TorneioOnline, playerId: string): boolean {
  const iv = t.intervalo;
  if (!iv || t.status !== "andamento") return false;
  if (!elegiveisDoIntervalo(t).includes(playerId) || iv.prontos.includes(playerId)) return false;
  iv.prontos.push(playerId);
  return true;
}

/** Quanto falta para o intervalo acabar sozinho (relógio do servidor), ou `null` sem intervalo. */
export const restoDoIntervalo = (t: TorneioOnline, agora: number): number | null =>
  t.intervalo ? Math.max(0, t.intervalo.ate - agora) : null;

// ─────────────── TELEMETRIA MÍNIMA (sem PII: nenhuma conta, nome, carta ou código) ───────────────

export interface ResumoDeDuracao {
  formato: FormatoId;
  status: StatusDoTorneio;
  humanos: number;
  fasesJogadas: number;
  /** Do início ao fim (ou à interrupção), em ms. */
  totalMs: number | null;
  /** Por fase: da primeira mesa aberta ao último resultado. */
  fasesMs: (number | null)[];
  /** Duração de cada mesa COM humano (abertura → resultado). */
  mesasComHumanoMs: number[];
  /** Espera média de quem avançou: do resultado da própria mesa ao fim da fase. */
  esperaMediaEntreMesasMs: number | null;
  intervalosMs: number[];
  abandonosPorPrazo: number;
  saidasVoluntarias: number;
}

export function resumoDeDuracao(t: TorneioOnline): ResumoDeDuracao {
  const fases = t.mesas.reduce((f, m) => Math.max(f, m.fase + 1), 0);
  const fasesMs: (number | null)[] = [];
  const esperas: number[] = [];
  for (let f = 0; f < fases; f++) {
    const ms = mesasDaFase(t, f);
    const inicio = Math.min(...ms.map((m) => m.abertaEm ?? Infinity));
    const fins = ms.map((m) => m.resultado?.registradoEm);
    const fim = fins.every((x): x is number => x !== undefined) ? Math.max(...fins) : null;
    fasesMs.push(fim !== null && Number.isFinite(inicio) ? fim - inicio : null);
    if (fim !== null) {
      for (const m of ms) {
        if (!m.resultado) continue;
        for (const c of humanosDaMesa(t, m)) {
          const p = participanteDe(t, c);
          if (p && classificouNa(m, p.id) && f < totalDeFases(t) - 1) esperas.push(fim - m.resultado.registradoEm);
        }
      }
    }
  }
  const abandonos = Object.keys(t.abandonos ?? {});
  const voluntarias = Object.keys(t.saidasVoluntarias ?? {});
  return {
    formato: t.formato,
    status: t.status,
    humanos: t.participantes.filter((p) => p.humano).length,
    fasesJogadas: fases,
    totalMs: t.iniciadoEm !== null && t.encerradoEm !== null ? t.encerradoEm - t.iniciadoEm : null,
    fasesMs,
    mesasComHumanoMs: t.mesas.filter((m) => temHumano(t, m) && m.resultado && m.abertaEm !== undefined)
      .map((m) => m.resultado!.registradoEm - m.abertaEm!),
    esperaMediaEntreMesasMs: esperas.length ? Math.round(esperas.reduce((a, b) => a + b, 0) / esperas.length) : null,
    intervalosMs: [...(t.intervalosMs ?? [])],
    abandonosPorPrazo: abandonos.filter((c) => !voluntarias.includes(c)).length,
    saidasVoluntarias: voluntarias.length,
  };
}

// ═══════════════════════════════ MESAS: ABRIR, PERDER, REGISTRAR ═══════════════════════════════

/** As mesas da fase atual que ainda precisam ser abertas. */
export const mesasParaAbrir = (t: TorneioOnline): MesaOnline[] =>
  t.status === "andamento" && !t.intervalo ? mesasDaFase(t, faseAtual(t)).filter((m) => m.estado === "pendente") : [];

/**
 * Abre uma tentativa da mesa: pendente → jogando, com uma chave nova. Só a sala que recebeu ESTA
 * chave pode reportar o resultado.
 */
export function abrirMesa(t: TorneioOnline, mesaId: string, chave: string, agora = Date.now()): boolean {
  const m = mesaPorId(t, mesaId);
  if (!m || t.status !== "andamento" || m.estado !== "pendente" || m.fase !== faseAtual(t)) return false;
  // Durante o intervalo entre fases, nenhuma mesa da fase seguinte abre.
  if (t.intervalo) return false;
  m.estado = "jogando";
  m.tentativas += 1;
  m.chave = chave;
  m.abertaEm = agora;
  return true;
}

/**
 * A tentativa morreu sem resultado (a sala caiu, o servidor reiniciou). A mesa volta a pendente —
 * e será REINICIADA do começo, com CARTAS NOVAS: as da tentativa que morreu já foram vistas por quem
 * jogava. Nenhum resultado parcial é aproveitado ou inventado. Passou do teto de tentativas: o torneio é interrompido, honestamente.
 *
 * `porReinicio`: a tentativa morreu porque o PROCESSO reiniciou (deploy, pm2 restart, reboot), não
 * porque a mesa falhou. Ela não consome o teto — senão três reinícios durante a mesma final
 * interromperiam um torneio que não teve defeito nenhum. O teto de duração (4 h) continua valendo.
 */
export function perderMesa(
  t: TorneioOnline, mesaId: string, chave: string | null, porReinicio = false,
): "reaberta" | "interrompido" | "ignorada" {
  const m = mesaPorId(t, mesaId);
  if (!m || m.resultado || m.estado !== "jogando") return "ignorada";
  if (chave !== null && m.chave !== chave) return "ignorada";
  m.estado = "pendente";
  m.chave = null;
  // A mesa vai recomeçar do início: até lá ninguém decide nada nela, e a inatividade PAUSA.
  pausarInatividade(t, humanosDaMesa(t, m), Date.now());
  if (porReinicio) {
    m.tentativas = Math.max(0, m.tentativas - 1);
    return "reaberta";
  }
  if (m.tentativas >= LIMITES_DO_TORNEIO.tentativasPorMesa) {
    interromper(t, `mesa ${m.id} não terminou em ${m.tentativas} tentativas`, Date.now());
    return "interrompido";
  }
  return "reaberta";
}

export type Registro =
  | { efeito: "registrado"; avancou: boolean; campeao: number | null }
  | { efeito: "duplicado" }
  | { efeito: "contraditorio" | "invalido" | "chave-invalida" | "mesa-desconhecida" | "fora-de-fase" };

/**
 * Registra o resultado de uma mesa — UMA vez, de forma idempotente:
 *   • a chave precisa ser a da tentativa atual (senão `chave-invalida`);
 *   • fatos que não fecham com as regras são recusados (`invalido`);
 *   • a mesma mesa reportada de novo com os MESMOS fatos e a mesma partida é `duplicado` (nada muda);
 *   • com fatos DIFERENTES é `contraditorio` — o primeiro resultado vale, e o segundo é recusado.
 *
 * Quando o registro completa a fase, a fase seguinte é montada NA MESMA chamada (nada fica entre
 * os dois passos para alguém observar uma fase "meio avançada").
 */
export function registrarResultado(
  t: TorneioOnline, p: { mesaId: string; chave: string; partidaId: string; fatos: unknown; agora: number; participacao?: unknown },
): Registro {
  const m = mesaPorId(t, p.mesaId);
  if (!m) return { efeito: "mesa-desconhecida" };
  if (m.resultado) {
    const igual = m.resultado.partidaId === p.partidaId && fatosValidos(p.fatos) && mesmosFatos(m.resultado.fatos, p.fatos);
    return igual ? { efeito: "duplicado" } : { efeito: "contraditorio" };
  }
  if (t.status !== "andamento" || m.fase !== faseAtual(t)) return { efeito: "fora-de-fase" };
  if (m.estado !== "jogando" || m.chave !== p.chave) return { efeito: "chave-invalida" };
  if (!fatosValidos(p.fatos)) return { efeito: "invalido" };
  const fatos: FatosDaMesa = { pontos: p.fatos.pontos.slice(), negativas: p.fatos.negativas.slice(), ilesas: p.fatos.ilesas.slice() };
  m.resultado = {
    chave: p.chave, partidaId: p.partidaId, fatos,
    classificacao: classificar(m.assentos, fatos, m.semente),
    registradoEm: p.agora,
    ...(participacaoValida(p.participacao) ? { participacao: p.participacao.slice() } : {}),
  };
  m.estado = "encerrada";
  // A mesa acabou: a inatividade de quem sentava nela PAUSA (esperar as outras mesas não acumula).
  pausarInatividade(t, humanosDaMesa(t, m), p.agora);
  const antes = t.mesas.length;
  avancar(t, p.agora);
  return { efeito: "registrado", avancou: t.mesas.length > antes || t.campeao !== null, campeao: t.campeao };
}

/**
 * Se a fase atual acabou, monta a próxima (cruzamento oficial) ou declara o campeão. Idempotente:
 * com mesa pendente, ou já avançado, não faz nada.
 */
export function avancar(t: TorneioOnline, agora: number): void {
  if (t.status !== "andamento") return;
  const f = faseAtual(t);
  const atuais = mesasDaFase(t, f);
  if (atuais.some((m) => !m.resultado)) return;
  if (f >= totalDeFases(t) - 1) {
    t.campeao = atuais[0].resultado!.classificacao.ordem[0];
    t.status = "encerrado";
    t.encerradoEm = agora;
    return;
  }
  for (let k = 0; k < mesasDaFaseDoTorneio(capacidade(t), f + 1); k++) {
    const a = atuais[2 * k].resultado!.classificacao.ordem;
    const b = atuais[2 * k + 1].resultado!.classificacao.ordem;
    t.mesas.push(novaMesa(t, f + 1, k, cruzarClassificados(a, b)));
  }
  // As mesas da fase seguinte já existem (a chave as mostra), mas só abrem depois do intervalo.
  abrirIntervalo(t, f + 1, agora);
}

// ═══════════════════════════════ FIM, INTERRUPÇÃO, EXPIRAÇÃO ═══════════════════════════════

export function interromper(t: TorneioOnline, motivo: string, agora: number): void {
  if (t.status === "encerrado" || t.status === "interrompido") return;
  t.status = "interrompido";
  t.motivo = motivo;
  t.encerradoEm = agora;
  if (t.intervalo) fecharIntervalo(t, agora);
  for (const m of t.mesas) if (!m.resultado) { m.chave = null; if (m.estado === "jogando") m.estado = "pendente"; }
}

/** O torneio passou do prazo? (lobby esquecido, ou andamento além do teto). Devolve se expirou agora. */
export function expirarSeVencido(t: TorneioOnline, agora: number): boolean {
  if (t.status === "lobby" && agora - t.criadoEm > LIMITES_DO_TORNEIO.lobbyExpiraMs) {
    interromper(t, "lobby expirado sem início", agora);
    return true;
  }
  if (t.status === "andamento" && t.iniciadoEm !== null && agora - t.iniciadoEm > LIMITES_DO_TORNEIO.andamentoExpiraMs) {
    interromper(t, "tempo máximo do torneio esgotado", agora);
    return true;
  }
  return false;
}

// ═══════════════════════════════ PERSISTÊNCIA (formato) ═══════════════════════════════

/** Uma participação por assento, booleana. */
export const participacaoValida = (v: unknown): v is boolean[] =>
  Array.isArray(v) && v.length === ASSENTOS_POR_MESA && v.every((x) => typeof x === "boolean");

export function serializar(t: TorneioOnline): string {
  return JSON.stringify(t);
}

const ehTexto = (v: unknown): v is string => typeof v === "string";
const ehInteiro = (v: unknown): v is number => Number.isSafeInteger(v);
const ehTempo = (v: unknown): v is number | null => v === null || ehInteiro(v);

/**
 * Lê um torneio salvo, CONFERINDO a forma inteira. Um arquivo truncado, adulterado ou de outra
 * versão devolve `null` — nunca um torneio meio-válido. Os resultados são reconferidos contra as
 * regras E reclassificados: a classificação salva tem de bater com a que a cadeia produz hoje.
 */
export function desserializar(texto: string): TorneioOnline | null {
  let o: Record<string, unknown>;
  try { o = JSON.parse(texto) as Record<string, unknown>; } catch { return null; }
  if (!o || typeof o !== "object" || o.versao !== 1) return null;
  if (!ehTexto(o.id) || !ehTexto(o.codigo) || !ehFormato(o.formato)) return null;
  if (!["lobby", "andamento", "encerrado", "interrompido"].includes(o.status as string)) return null;
  if (!ehInteiro(o.criadoEm) || !ehTempo(o.iniciadoEm) || !ehTempo(o.encerradoEm) || !ehInteiro(o.semente) || !ehInteiro(o.proximaOrdem)) return null;
  // Semente das mesas (08/12/2026): ausente = arquivo anterior; presente, só na forma exata. Trocar ou
  // tirar o campo de um arquivo novo também não passa: as sementes gravadas deixam de bater (`consistente`).
  if (o.sementeDasMesas !== undefined && !(ehTexto(o.sementeDasMesas) && FORMA_DA_SEMENTE_DAS_MESAS.test(o.sementeDasMesas))) return null;
  if (!(o.anfitriao === null || ehTexto(o.anfitriao))) return null;
  if (!(o.campeao === null || ehInteiro(o.campeao)) || !(o.motivo === null || ehTexto(o.motivo))) return null;
  if (!Array.isArray(o.inscritos) || !Array.isArray(o.participantes) || !Array.isArray(o.mesas)) return null;
  const n = PARTICIPANTES_DO_FORMATO[o.formato];
  // Presença (opcional: arquivos anteriores não têm). Conta → instante; qualquer outra forma é recusada.
  if (o.atividadeEm !== undefined && !ehInteiro(o.atividadeEm)) return null;
  // Inatividade (27/11/2026), idem: opcional, e um servidor anterior simplesmente a ignora.
  for (const campo of ["ausencias", "ausenciaConsumida", "abandonos", "inativos", "inatividadeAcumulada"] as const) {
    const v = o[campo];
    if (v === undefined) continue;
    if (!v || typeof v !== "object" || Array.isArray(v)) return null;
    if (!Object.entries(v as Record<string, unknown>).every(([k, x]) => k !== "" && ehInteiro(x))) return null;
    if ((campo === "inatividadeAcumulada" || campo === "ausenciaConsumida") && Object.values(v as Record<string, number>).some((x) => x < 0)) return null;
  }
  // Marca do XP: só `true` vale. Outra forma não condena o torneio: some (= não rende XP).
  if (o.xpLigado !== undefined && o.xpLigado !== true) delete o.xpLigado;
  // Marca do solo: só `true` vale; outra forma = arquivo adulterado, e o torneio não se reabre.
  if (o.solo !== undefined && o.solo !== true) return null;
  // Toalha desconhecida também não condena o torneio: vale a padrão.
  if (o.toalha !== undefined && !ehToalha(o.toalha)) delete o.toalha;
  // Intervalo entre fases e telemetria (27/11/2026): opcionais; qualquer outra forma é recusada.
  if (o.intervalo !== undefined && o.intervalo !== null) {
    const iv = o.intervalo as Record<string, unknown>;
    if (typeof iv !== "object" || !ehInteiro(iv.fase) || !ehInteiro(iv.desde) || !ehInteiro(iv.ate) || (iv.ate as number) < (iv.desde as number)) return null;
    if (!Array.isArray(iv.prontos) || !iv.prontos.every(ehTexto) || new Set(iv.prontos).size !== iv.prontos.length) return null;
  }
  if (o.intervalosMs !== undefined && !(Array.isArray(o.intervalosMs) && o.intervalosMs.every((x) => ehInteiro(x) && x >= 0))) return null;
  if (o.saidasVoluntarias !== undefined) {
    const v = o.saidasVoluntarias;
    if (!v || typeof v !== "object" || Array.isArray(v) || !Object.entries(v as Record<string, unknown>).every(([k, x]) => k !== "" && ehInteiro(x))) return null;
  }
  const t = o as unknown as TorneioOnline;
  for (const i of t.inscritos) {
    if (!i || !ehTexto(i.playerId) || !ehTexto(i.nick) || !ehTexto(i.avatar) || typeof i.confirmado !== "boolean" || !ehInteiro(i.ordem)) return null;
  }
  if (t.status !== "lobby") {
    if (t.participantes.length !== n) return null;
    for (const [k, p] of t.participantes.entries()) {
      if (!p || p.id !== k || !ehTexto(p.nome) || !ehTexto(p.avatar) || typeof p.humano !== "boolean") return null;
      if (p.humano ? !ehTexto(p.playerId) : p.playerId !== null) return null;
    }
  }
  for (const m of t.mesas) {
    if (!m || !ehTexto(m.id) || !ehInteiro(m.fase) || !ehInteiro(m.indice) || !ehInteiro(m.semente) || !ehInteiro(m.tentativas)) return null;
    if (m.id !== idDaMesaOnline(m.fase, m.indice)) return null;
    if (!Array.isArray(m.assentos) || m.assentos.length !== ASSENTOS_POR_MESA || !m.assentos.every((id) => ehInteiro(id) && id >= 0 && id < n)) return null;
    if (!["pendente", "jogando", "encerrada"].includes(m.estado) || !(m.chave === null || ehTexto(m.chave))) return null;
    if (m.abertaEm !== undefined && !ehInteiro(m.abertaEm)) return null;
    if (m.resultado !== null) {
      const r = m.resultado;
      if (!r || !ehTexto(r.chave) || !ehTexto(r.partidaId) || !ehInteiro(r.registradoEm) || !fatosValidos(r.fatos)) return null;
      const refeita = classificar(m.assentos, r.fatos, m.semente);
      if (refeita.ordem.join() !== (r.classificacao?.ordem ?? []).join()) return null;
      r.classificacao = refeita;
      // Participação malformada não condena o torneio: some (vira "não informada" = não participou).
      if (r.participacao !== undefined && !participacaoValida(r.participacao)) delete r.participacao;
      if (m.estado !== "encerrada") return null;
    } else {
      if (m.estado === "encerrada") return null;
      if (m.estado === "pendente" && m.chave !== null) return null;
      if (m.estado === "jogando" && m.chave === null) return null;
    }
  }
  return consistente(t, n) ? t : null;
}

/**
 * A COERÊNCIA DO TORNEIO INTEIRO — o que a forma de cada campo não pega. Um arquivo que passou na
 * forma mas foi montado à mão (ou corrompido de um jeito que ainda é JSON válido) não pode virar
 * chave: a estrutura tem de ser exatamente a que o coordenador produziria a partir da semente e dos
 * resultados que ele mesmo contém.
 */
function consistente(t: TorneioOnline, n: number): boolean {
  if (!/^\d{6}$/.test(t.codigo) || !/^[0-9a-f-]{36}$/.test(t.id)) return false;
  const contas = t.inscritos.map((i) => i.playerId);
  if (new Set(contas).size !== contas.length) return false;
  // Lobby — ou lobby que expirou sem início (interrompido sem nunca ter começado).
  if (t.status === "lobby" || (t.status === "interrompido" && t.iniciadoEm === null)) {
    if (t.participantes.length || t.mesas.length || t.campeao !== null || t.iniciadoEm !== null) return false;
    if (t.inscritos.length > n) return false;
    if (t.inscritos.length > 0 && !contas.includes(t.anfitriao ?? "")) return false;
    return true;
  }
  // Iniciado: humanos únicos, ao menos dois, e as mesas são EXATAMENTE as da chave.
  const humanos = t.participantes.filter((p) => p.humano).map((p) => p.playerId);
  // Recuperação aceita 1 humano: um torneio de 1 humano gravado com a D2 ligada não pode ser descartado
  // se a flag for desligada depois (o arquivo seria condenado). Quem barra o INÍCIO é `iniciar`.
  if (humanos.length < 1 || new Set(humanos).size !== humanos.length) return false;
  if (t.iniciadoEm === null) return false;
  const ids = new Set(t.mesas.map((m) => m.id));
  if (ids.size !== t.mesas.length) return false;
  const fases = fasesDoTorneio(n);
  const ultimaComMesa = t.mesas.reduce((f, m) => Math.max(f, m.fase), 0);
  for (let f = 0; f <= ultimaComMesa; f++) {
    const mesas = mesasDaFase(t, f);
    if (mesas.length !== mesasDaFaseDoTorneio(n, f) || f >= fases) return false;
    for (const [k, m] of mesas.entries()) {
      if (m.indice !== k || m.semente !== sementeDaMesa(t, f, k)) return false;
      if (f === 0) continue;
      const anteriores = mesasDaFase(t, f - 1);
      const a = anteriores[2 * k]?.resultado?.classificacao.ordem;
      const b = anteriores[2 * k + 1]?.resultado?.classificacao.ordem;
      if (!a || !b || m.assentos.join() !== cruzarClassificados(a, b).join()) return false;
    }
    // Uma fase só existe depois de a anterior estar inteira; e então todos aparecem uma vez na fase 0.
    if (f < ultimaComMesa && mesas.some((m) => !m.resultado)) return false;
  }
  const naFase0 = mesasDaFase(t, 0).flatMap((m) => m.assentos).sort((x, y) => x - y);
  if (naFase0.join() !== Array.from({ length: n }, (_, i) => i).join()) return false;
  // O intervalo só existe entre fases: na última fase montada, com TODAS as mesas dela ainda fechadas,
  // num torneio em andamento; e os prontos são contas humanas do torneio.
  if (t.intervalo) {
    if (t.status !== "andamento" || t.intervalo.fase !== ultimaComMesa || t.intervalo.fase === 0) return false;
    if (mesasDaFase(t, ultimaComMesa).some((m) => m.estado !== "pendente")) return false;
    if (!t.intervalo.prontos.every((c) => humanos.includes(c))) return false;
  }
  const final = ultimaComMesa === fases - 1 ? mesasDaFase(t, ultimaComMesa)[0] : undefined;
  if (t.status === "encerrado") {
    if (!final?.resultado || t.campeao !== final.resultado.classificacao.ordem[0] || t.encerradoEm === null) return false;
  } else if (t.campeao !== null) {
    return false;
  }
  return true;
}
