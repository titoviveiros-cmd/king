// O PROGRESSO VISTO PELO CLIENTE — só leitura.
//
// O cliente NUNCA escreve progresso: não existe aqui nenhum caminho de insert, update ou RPC de
// crédito, e o banco recusaria se existisse (RLS de leitura própria, zero GRANT de escrita). O XP
// nasce no servidor da partida; o cliente só pergunta "quanto tenho?" e "quanto ganhei nesta?".
//
// Tudo passa pelo MESMO cliente Supabase da identidade (`clienteSupabase.ts`). Nada de segundo
// cliente: dois clientes seriam duas sessões concorrendo pelo mesmo `localStorage`.
import { ehModalidade, fasesDaModalidade, POSICOES, type Fase, type Modalidade, type Posicao } from "@king/engine";
import { clienteCompartilhado } from "./clienteSupabase.js";
import { identidadeConfigurada } from "./identidade.js";
import { marcadorDeSessao } from "./sessaoNativa.js";

export interface ProgressoDoJogador {
  xpTotal: number;
  nivel: number;
  /** XP acumulado DENTRO do nível atual. */
  xpNoNivel: number;
  /** XP que o nível atual exige para subir — a barra vai de 0 a isto. */
  xpDoNivel: number;
  /**
   * Ausente quando o banco ainda não tem a sequência (migração não aplicada) ou mandou dado
   * estranho. Ausente, a tela é exatamente a de antes.
   */
  sequencia?: SequenciaDoJogador;
  /**
   * De QUEM é este progresso (o `player_id` da própria linha). Serve só para guardar, por conta,
   * o que já foi celebrado neste aparelho (Entrega B). Ausente quando o banco não mandou um UUID.
   */
  playerId?: string;
}

/**
 * A SEQUÊNCIA (dias seguidos de São Paulo com XP), como o BANCO a calcula. O cliente não conta
 * dia, não olha relógio e não decide se quebrou: `atual` já chega EFETIVA — zero para quem
 * deixou passar um dia —, e `hoje` diz se o dia de hoje já conta, pelo relógio do banco.
 */
export interface SequenciaDoJogador {
  atual: number;
  recorde: number;
  hoje: boolean;
  /** A partida que qualificou o último dia. O Placar Final só mostra a sequência se for a dele. */
  partida: string | null;
}

export interface CreditoDaPartida {
  xpDelta: number;
  posicao: number;
  /** O `id` do lançamento em `xp_eventos` (sequencial: a ordem de confirmação). Ausente = não lido. */
  lancamento?: number;
  /**
   * PENALIDADE DO REI (Entrega C): as parcelas do XP, COMO O BANCO AS GRAVOU (`xp_composicao`) —
   * só em partida creditada pela regra 2, e só se baterem com o crédito. Ausente (regra 1, banco sem
   * a migração, leitura falhou, dado estranho): a tela mostra o "+N XP" de sempre, sem conta nenhuma.
   */
  composicao?: ComposicaoDoXp;
  /**
   * REGRA 3 (07/12/2026): a composição do XP gravada em `xp_composicao_v3` — só com crédito de regra 3
   * (`partida_v3`/`mesa_torneio_v3`) e só se fechar com o crédito. Ausente = crédito de regra antiga (ou composição
   * ilegível): a tela segue como antes, sem a sequência de recompensa.
   */
  composicaoV3?: ComposicaoV3;
}

/**
 * A composição da regra 3, parcela a parcela, como o banco a grava (`xp_composicao_v3`, conferido em 08/12/2026):
 * `base + bônus = bruto` e `bruto − reducaoDiaria = total = xp_delta` do ledger (o valor CREDITADO).
 */
export interface ComposicaoV3 {
  modalidade: Modalidade;
  fase: Fase;
  posicao: Posicao;
  pontos: number;
  base: number;
  bonusClassificacao: number;
  /** Pode ser NEGATIVO (desempenho abaixo de zero ponto). */
  bonusDesempenho: number;
  bonusFase: number;
  reducaoDiaria: number;
  /** Base + bônus, ANTES da redução diária (o total do motor). */
  bruto: number;
  /** O CREDITADO: `bruto − reducaoDiaria`, igual ao `xp_delta` do lançamento (a coluna `total` do banco). */
  total: number;
}

/** A linha de `xp_composicao_v3`. Outras colunas que um dia apareçam são ignoradas. */
export interface LinhaDaComposicaoV3 {
  partida_id?: unknown;
  modalidade?: unknown;
  fase?: unknown;
  posicao?: unknown;
  pontos?: unknown;
  base?: unknown;
  bonus_classificacao?: unknown;
  bonus_desempenho?: unknown;
  bonus_fase?: unknown;
  reducao_diaria?: unknown;
  total?: unknown;
  regra?: unknown;
}

/** Uma mesa de torneio online JÁ creditada (regra 3): o lançamento do ledger + a composição que o acompanha. */
export interface MesaCreditada {
  /** `<torneioId>:<fase>:<mesa>` */
  partidaId: string;
  xpDelta: number;
  lancamento: number;
  composicaoV3: ComposicaoV3;
}

/** O XP de uma partida, parcela a parcela. `liquido` é sempre o `xpDelta` do crédito. */
export interface ComposicaoDoXp {
  bruto: number;
  /** 60 para quem capturou o Rei de Copas na mão 5; 0 para os outros. */
  penalidadeRei: number;
  /** O que a regra das partidas do dia (da 7ª em diante, ÷4) tirou, depois da penalidade. */
  reducaoDiaria: number;
  liquido: number;
}

/** A linha de `xp_composicao`. Outras colunas que um dia apareçam são ignoradas. */
export interface LinhaDaComposicao {
  xp_bruto?: unknown;
  penalidade_rei?: unknown;
  reducao_diaria?: unknown;
  xp_liquido?: unknown;
}

type Resposta<T> = Promise<{ data: T | null; error: unknown }>;

/** A linha de `meu_progresso`. As colunas da sequência só existem depois da migração dela. */
export interface LinhaDoMeuProgresso {
  xp_total: number;
  nivel: number;
  xp_no_nivel: number;
  xp_do_nivel: number;
  sequencia_atual?: unknown;
  sequencia_recorde?: unknown;
  sequencia_hoje?: unknown;
  sequencia_partida?: unknown;
  player_id?: unknown;
}

/** O que a leitura precisa do banco. Duas consultas, nenhuma escrita. */
export interface PortaDeProgresso {
  meuProgresso(): Resposta<LinhaDoMeuProgresso>;
  creditoDaPartida(partidaId: string): Resposta<{ xp_delta: number; posicao: number; id?: number }>;
  /**
   * O crédito de um TORNEIO online. Opcional: só existe com a migração do XP de torneio; sem a coluna,
   * o banco responde erro e a leitura vira "sem crédito".
   */
  creditoDoTorneio?(torneioId: string): Resposta<{ xp_delta: number; posicao: number; id?: number }>;
  /**
   * A ORDEM OFICIAL DOS LANÇAMENTOS (28/11/2026): algum lançamento DESTA conta (RLS) confirmado depois
   * do lançamento `id`? Opcional: sem ela, a tela não atribui subida de nível a uma partida.
   */
  lancamentosDepois?(id: number): Resposta<{ id: number }[]>;
  /**
   * PENALIDADE DO REI (Entrega C): a composição do XP desta partida. Opcional: a porta de quem não a
   * tem (teste, publicação antiga) continua valendo, e o crédito sai sem composição.
   */
  composicaoDaPartida?(partidaId: string): Resposta<LinhaDaComposicao>;
  /** REGRA 3: a composição `xp_composicao_v3` de uma partida tradicional online. Opcional (banco sem a migração). */
  composicaoV3DaPartida?(partidaId: string): Resposta<LinhaDaComposicaoV3>;
  /** REGRA 3: os lançamentos `mesa_torneio_v3` desta conta neste torneio (`partida_id` começa por `<torneioId>:`). */
  mesasDoTorneioV3?(torneioId: string): Resposta<{ partida_id: string; xp_delta: number; id: number }[]>;
  /** REGRA 3: as composições `xp_composicao_v3` desta conta neste torneio. */
  composicoesDoTorneioV3?(torneioId: string): Resposta<LinhaDaComposicaoV3[]>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const inteiro = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

/** O `matchId` tem a forma de um id de partida? Lixo não vira consulta, nem tentativa repetida. */
export const matchIdValido = (matchId: unknown): matchId is string => typeof matchId === "string" && UUID.test(matchId);

/**
 * A composição só passa se for INTEIRA e coerente com o crédito confirmado: inteiros não negativos,
 * penalidade 0 ou 60, e bruto − penalidade − redução = líquido = o `xp_delta` do ledger. Qualquer
 * outra coisa é tratada como "não sei" — a tela não inventa conta.
 */
export function lerComposicao(d: LinhaDaComposicao | null | undefined, xpDelta: number): ComposicaoDoXp | null {
  if (!d) return null;
  const { xp_bruto: bruto, penalidade_rei: pen, reducao_diaria: red, xp_liquido: liq } = d;
  if (![bruto, pen, red, liq].every(inteiro)) return null;
  const [b, p, r, l] = [bruto, pen, red, liq] as number[];
  if ((p !== 0 && p !== 60) || l !== xpDelta || b - p - r !== l) return null;
  return { bruto: b, penalidadeRei: p, reducaoDiaria: r, liquido: l };
}

/**
 * A composição da regra 3 só passa se for INTEIRA e coerente com o crédito: inteiros, modalidade/fase/posição
 * que existem, bruto = base + bônus (o desempenho pode ser negativo), `bruto − redução = crédito` e `total` igual
 * ao CRÉDITO — é o que o banco grava (CHECK `xp_composicao_v3_soma`: total = base + bônus − redução = xp_delta). Um
 * `total` bruto com redução não fecha com o ledger e é recusado. Qualquer outra coisa = "não sei": a tela não inventa.
 */
export function lerComposicaoV3(d: LinhaDaComposicaoV3 | null | undefined, xpDelta: number): ComposicaoV3 | null {
  if (!d || typeof d !== "object") return null;
  const { modalidade, fase, posicao, pontos } = d;
  if (!ehModalidade(modalidade) || !(fasesDaModalidade(modalidade) as readonly unknown[]).includes(fase)) return null;
  if (!(POSICOES as readonly unknown[]).includes(posicao)) return null;
  const qualquer = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v);
  if (!qualquer(pontos) || !qualquer(d.bonus_classificacao) || !qualquer(d.bonus_desempenho) || !qualquer(d.bonus_fase)) return null;
  if (!inteiro(d.base) || !inteiro(d.reducao_diaria) || !inteiro(d.total) || !inteiro(xpDelta)) return null;
  const bruto = d.base + d.bonus_classificacao + d.bonus_desempenho + d.bonus_fase;
  if (bruto < 0 || bruto - d.reducao_diaria !== xpDelta) return null;
  if (d.total !== xpDelta) return null;
  if (d.regra !== undefined && d.regra !== 3) return null;
  return {
    modalidade, fase: fase as Fase, posicao: posicao as Posicao, pontos, base: d.base,
    bonusClassificacao: d.bonus_classificacao, bonusDesempenho: d.bonus_desempenho, bonusFase: d.bonus_fase,
    reducaoDiaria: d.reducao_diaria, bruto, total: d.total,
  };
}

/** `<torneioId>:<fase>:<mesa>` — o id do lançamento de uma mesa de torneio online. */
const PARTIDA_DE_MESA = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:\d{1,2}:\d{1,3}$/i;
export const partidaDeMesaValida = (id: unknown): id is string => typeof id === "string" && PARTIDA_DE_MESA.test(id);

/** A sequência só passa se vier INTEIRA e coerente; senão a tela fica como era antes dela. */
function lerSequencia(d: LinhaDoMeuProgresso): SequenciaDoJogador | null {
  const { sequencia_atual: atual, sequencia_recorde: recorde, sequencia_hoje: hoje, sequencia_partida: partida } = d;
  if (!inteiro(atual) || !inteiro(recorde) || recorde < atual || typeof hoje !== "boolean") return null;
  if (partida !== null && !matchIdValido(partida)) return null;
  return { atual, recorde, hoje, partida: partida === null ? null : partida.toLowerCase() };
}

/**
 * `temSessao`: há uma sessão GUARDADA neste aparelho? Sem ela não existe de quem ler progresso — e
 * a leitura NÃO cria uma. Quem só jogou contra os bots nunca entrou online, então nunca teve
 * convidado; mostrar "0 XP" para essa pessoa exigiria criar um usuário só para desenhar um zero.
 * Sem sessão, nem o SDK é baixado.
 */
export function criarLeitorDeProgresso(porta: () => Promise<PortaDeProgresso | null>, temSessao: () => boolean = () => true) {
  return {
    /**
     * Há sessão GUARDADA neste aparelho? Sem ela nenhuma leitura acontece — e o Placar Final não
     * anuncia um XP "em confirmação" para quem não tem de quem ler XP (Entrega C).
     */
    temSessao,

    /** O progresso do jogador desta sessão. `null` quando não há sessão, provedor, ou a leitura falha. */
    async meuProgresso(): Promise<ProgressoDoJogador | null> {
      if (!temSessao()) return null;
      try {
        const p = await porta();
        if (!p) return null;
        const { data, error } = await p.meuProgresso();
        if (error || !data) return null;
        const { xp_total, nivel, xp_no_nivel, xp_do_nivel } = data;
        if (![xp_total, nivel, xp_no_nivel, xp_do_nivel].every(inteiro) || nivel < 1) return null;
        const sequencia = lerSequencia(data);
        const playerId = typeof data.player_id === "string" && UUID.test(data.player_id) ? data.player_id.toLowerCase() : null;
        return {
          xpTotal: xp_total, nivel, xpNoNivel: xp_no_nivel, xpDoNivel: xp_do_nivel,
          ...(sequencia ? { sequencia } : {}), ...(playerId ? { playerId } : {}),
        };
      } catch {
        return null;
      }
    },

    /**
     * Quanto esta partida rendeu, pelo `matchId` que o servidor entrega na `STATE_UPDATE`.
     *
     * `null` também quando o crédito ainda não chegou: ele é gravado depois do fim da partida, de
     * forma assíncrona. Quem mostrar isto na tela tenta de novo algumas vezes.
     */
    async creditoDaPartida(matchId: string): Promise<CreditoDaPartida | null> {
      if (!matchIdValido(matchId)) return null; // lixo não vira consulta
      if (!temSessao()) return null;
      try {
        const p = await porta();
        if (!p) return null;
        const { data, error } = await p.creditoDaPartida(matchId);
        if (error || !data || !inteiro(data.xp_delta) || !inteiro(data.posicao)) return null;
        const credito: CreditoDaPartida = { xpDelta: data.xp_delta, posicao: data.posicao };
        if (Number.isSafeInteger(data.id) && (data.id as number) > 0) credito.lancamento = data.id as number;
        // A composição é um DETALHE do crédito: falhar em lê-la nunca derruba o crédito confirmado.
        try {
          const c = p.composicaoDaPartida ? await p.composicaoDaPartida(matchId) : null;
          const composicao = c && !c.error ? lerComposicao(c.data, credito.xpDelta) : null;
          if (composicao) credito.composicao = composicao;
        } catch {
          // banco sem a tabela (migração não aplicada), rede: sem composição, e só
        }
        // REGRA 3: idem — a composição nova é um detalhe; falhar em lê-la devolve o crédito sem ela.
        try {
          const c3 = p.composicaoV3DaPartida ? await p.composicaoV3DaPartida(matchId) : null;
          const v3 = c3 && !c3.error ? lerComposicaoV3(c3.data, credito.xpDelta) : null;
          if (v3) credito.composicaoV3 = v3;
        } catch {
          // idem
        }
        return credito;
      } catch {
        return null;
      }
    },

    /**
     * Quanto este TORNEIO rendeu a esta conta (RLS). `null` = ainda não há crédito, ou não deu para
     * ler. Quem chama nunca transforma `null` em zero.
     */
    async creditoDoTorneio(torneioId: string): Promise<CreditoDaPartida | null> {
      if (!matchIdValido(torneioId) || !temSessao()) return null;
      try {
        const p = await porta();
        if (!p?.creditoDoTorneio) return null;
        const { data, error } = await p.creditoDoTorneio(torneioId);
        if (error || !data || !inteiro(data.xp_delta) || !inteiro(data.posicao)) return null;
        const credito: CreditoDaPartida = { xpDelta: data.xp_delta, posicao: data.posicao };
        if (Number.isSafeInteger(data.id) && (data.id as number) > 0) credito.lancamento = data.id as number;
        return credito;
      } catch {
        return null;
      }
    },

    /**
     * REGRA 3: as mesas deste torneio online JÁ creditadas a esta conta (RLS), com a composição de cada uma.
     * `null` = não deu para ler (sem sessão, banco sem a migração, erro); `[]` = nada creditado ainda. Só entram
     * mesas cujo lançamento E composição existem, são do torneio pedido e fecham entre si.
     */
    async mesasDoTorneioCreditadas(torneioId: string): Promise<MesaCreditada[] | null> {
      if (!matchIdValido(torneioId) || !temSessao()) return null;
      try {
        const p = await porta();
        if (!p?.mesasDoTorneioV3 || !p.composicoesDoTorneioV3) return null;
        const [lanc, comps] = await Promise.all([p.mesasDoTorneioV3(torneioId), p.composicoesDoTorneioV3(torneioId)]);
        if (lanc.error || !Array.isArray(lanc.data) || comps.error || !Array.isArray(comps.data)) return null;
        const prefixo = `${torneioId.toLowerCase()}:`;
        const saida: MesaCreditada[] = [];
        for (const l of lanc.data) {
          if (!l || !partidaDeMesaValida(l.partida_id) || !l.partida_id.toLowerCase().startsWith(prefixo)) continue;
          if (!inteiro(l.xp_delta) || !Number.isSafeInteger(l.id) || l.id <= 0) continue;
          const c = comps.data.find((x) => typeof x?.partida_id === "string" && x.partida_id.toLowerCase() === l.partida_id.toLowerCase());
          const v3 = lerComposicaoV3(c, l.xp_delta);
          if (v3) saida.push({ partidaId: l.partida_id.toLowerCase(), xpDelta: l.xp_delta, lancamento: l.id, composicaoV3: v3 });
        }
        return saida.sort((a, b) => a.lancamento - b.lancamento);
      } catch {
        return null;
      }
    },

    /**
     * HOUVE LANÇAMENTO DESTA CONTA DEPOIS DO `id`? `true`/`false` só com resposta limpa do banco;
     * `null` = não se sabe (sem sessão, porta antiga, erro) — e quem chama trata como "não se sabe".
     */
    async houveLancamentoDepois(id: number): Promise<boolean | null> {
      if (!Number.isSafeInteger(id) || id <= 0 || !temSessao()) return null;
      try {
        const p = await porta();
        if (!p?.lancamentosDepois) return null;
        const { data, error } = await p.lancamentosDepois(id);
        if (error || !Array.isArray(data)) return null;
        return data.length > 0;
      } catch {
        return null;
      }
    },
  };
}

export type LeitorDeProgresso = ReturnType<typeof criarLeitorDeProgresso>;

/**
 * Onde o SDK guarda a sessão: `sb-<ref do projeto>-auth-token`, o padrão do supabase-js v2. Se um
 * dia o SDK mudar isso, o efeito é o módulo de progresso não aparecer — nunca um convidado novo.
 */
export function chaveDaSessao(url: string): string | null {
  try { return `sb-${new URL(url).hostname.split(".")[0]}-auth-token`; } catch { return null; }
}

function sessaoGuardada(url: string): boolean {
  const chave = chaveDaSessao(url);
  if (!chave) return false;
  let local: Storage | null = null;
  try { local = globalThis.localStorage ?? null; } catch { return false; }
  // Na web, a própria sessão do SDK; no app, o marcador do cofre (a sessão não fica no WebView).
  try { return !!local?.getItem(chave) || marcadorDeSessao(local); } catch { return false; }
}

/**
 * Este aparelho tem sessão guardada? Só para a vitrine dizer o motivo certo quando não há progresso:
 * "jogue online para começar" ou "não foi possível ler agora". Não abre conexão nem cria convidado.
 */
export function haSessaoGuardada(): boolean {
  const r = identidadeConfigurada();
  return r.configurado && sessaoGuardada(r.url);
}

let leitorUnico: { url: string; leitor: LeitorDeProgresso } | null = null;

/**
 * O leitor real, sobre o cliente único. `null` quando esta publicação não tem identidade.
 *
 * É SEMPRE O MESMO objeto por configuração: quem o recebe usa-o como dependência de efeito, e um
 * leitor novo a cada render reiniciaria a leitura a cada render.
 */
export function leitorDeProgressoConfigurado(): LeitorDeProgresso | null {
  const r = identidadeConfigurada();
  if (!r.configurado) return null;
  if (leitorUnico?.url === r.url) return leitorUnico.leitor;
  const leitor = criarLeitorDeProgresso(async () => {
    const c = await clienteCompartilhado(r);
    if (!c) return null;
    return {
      // `*` DE PROPÓSITO: num banco sem a migração da sequência, pedir as colunas novas pelo nome
      // derrubaria a leitura inteira — e o card de XP junto. Com `*`, banco velho devolve as 5
      // colunas de sempre e a sequência simplesmente não aparece. A ordem do rollout não importa.
      meuProgresso: async () => await c.from("meu_progresso").select("*").maybeSingle<LinhaDoMeuProgresso>(),
      // REGRA 3 (09/12/2026): o id do lançamento v3 mora em `lancamento_v3`; na partida individual na conta
      // (`individual_v3`) `partida_id` fica NULO. Sem achar por `partida_id`, procura por `lancamento_v3` (só `eq`).
      creditoDaPartida: async (partidaId) => {
        const r = await c.from("xp_eventos").select("xp_delta, posicao, id").eq("partida_id", partidaId).maybeSingle();
        if (r.error || r.data) return r;
        return await c.from("xp_eventos").select("xp_delta, posicao, id").eq("lancamento_v3", partidaId).maybeSingle();
      },
      creditoDoTorneio: async (torneioId) =>
        await c.from("xp_eventos").select("xp_delta, posicao, id").eq("torneio_id", torneioId).eq("motivo", "torneio_concluido").maybeSingle(),
      // A ORDEM: o RLS (`xp_eventos_leio_os_meus`) limita às linhas DESTA conta; `id` é sequencial.
      lancamentosDepois: async (id) => await c.from("xp_eventos").select("id").gt("id", id).limit(1),
      // `*` pelo mesmo motivo de `meu_progresso`: coluna nova num banco futuro não derruba a leitura.
      // Num banco SEM a migração a tabela não existe: o erro vira "sem composição" lá em cima.
      composicaoDaPartida: async (partidaId) =>
        await c.from("xp_composicao").select("*").eq("partida_id", partidaId).maybeSingle<LinhaDaComposicao>(),
      // REGRA 3 (07/12/2026): leitura PRÓPRIA (RLS) do ledger e da composição novos. Só leitura, `*` pelo mesmo motivo.
      composicaoV3DaPartida: async (partidaId) =>
        await c.from("xp_composicao_v3").select("*").eq("partida_id", partidaId).maybeSingle<LinhaDaComposicaoV3>(),
      // A mesa (`<torneio>:<fase>:<mesa>`) NÃO é UUID: no ledger ela está em `lancamento_v3` (`partida_id` é uuid e
      // fica nulo). Devolvida com o nome `partida_id` para casar com a composição (09/12/2026, achado da fumaça).
      mesasDoTorneioV3: async (torneioId) => {
        const r = await c.from("xp_eventos").select("lancamento_v3, xp_delta, id").eq("motivo", "mesa_torneio_v3").like("lancamento_v3", `${torneioId}:%`);
        if (r.error || !Array.isArray(r.data)) return { data: null, error: r.error ?? new Error("sem dados") };
        return { data: (r.data as { lancamento_v3: string; xp_delta: number; id: number }[]).map((l) => ({ partida_id: l.lancamento_v3, xp_delta: l.xp_delta, id: l.id })), error: null };
      },
      composicoesDoTorneioV3: async (torneioId) =>
        await c.from("xp_composicao_v3").select("*").like("partida_id", `${torneioId}:%`),
    };
  }, () => sessaoGuardada(r.url));
  leitorUnico = { url: r.url, leitor };
  return leitor;
}
