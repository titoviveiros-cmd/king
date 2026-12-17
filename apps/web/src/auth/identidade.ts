// A IDENTIDADE DO LADO DO CLIENTE — que APRESENTA credencial, e nunca declara quem é.
//
// ══ A DIVISÃO DE TRABALHO ══
//
// Este arquivo tem uma responsabilidade só: conseguir um `access_token` válido, ou admitir que não
// há nenhum. Ele não decide quem é o jogador — quem decide é o servidor, conferindo a assinatura
// contra a chave pública do emissor (ver `apps/server/src/auth/identidade.ts`). Aqui não existe
// `playerId`, de propósito: um `playerId` que o cliente calculasse seria uma segunda verdade, e
// duas verdades sobre quem alguém é acabam divergindo.
//
// ══ POR QUE UMA PORTA, E NÃO O SDK DIRETO ══
//
// `ProvedorDeIdentidade` é uma interface de uma função. Com ela, o `clienteKing` depende de "algo
// que sabe devolver um token", e não do Supabase — o que mantém a rede testável sem rede, deixa o
// modo com bots inteiramente livre de provedor, e faz de trocar de provedor uma troca de
// adaptador em vez de uma cirurgia.
//
// ══ POR QUE NADA DISTO É OBRIGATÓRIO ══
//
// Sem `VITE_SUPABASE_URL`/`VITE_SUPABASE_PUBLISHABLE_KEY`, `identidadeConfigurada()` devolve
// `null` e o KING joga exatamente como sempre jogou: identidade efêmera, sorteada pelo servidor e
// morta com a sala.
//
// ATENÇÃO À ASSIMETRIA. Um servidor SEM provedor atende um cliente COM credencial — ele apenas
// ignora o token. O contrário NÃO vale: um servidor COM provedor configurado EXIGE credencial
// válida (MODO B), e um cliente sem ela é recusado com o código 4005. Publicar o servidor com
// `SUPABASE_URL` antes de publicar o cliente que sabe mandar token tranca todo mundo do lado de
// fora — a ordem correta é cliente primeiro, variável do servidor por último.

import { criarConta, type ContaDoJogador } from "./conta.js";
import { portaDeAutenticacao } from "./clienteSupabase.js";
import { ehAppNativo, fonteNativa, plataformaNativa, type ProvedorNativo } from "./credencialNativa.js";

/**
 * Quem sabe conseguir uma credencial. Uma função, não um objeto de sessão: a única pergunta que o
 * resto do aplicativo faz é "tem token agora?".
 */
export interface ProvedorDeIdentidade {
  /**
   * O `access_token` da sessão atual, criando uma sessão de convidado se ainda não houver.
   *
   * NUNCA LANÇA. Devolve `undefined` quando não conseguiu, e quem decide o que fazer com isso é
   * o servidor: sem provedor configurado ele sorteia um id como sempre fez; com provedor
   * configurado ele recusa a entrada. Lançar aqui seria pior nos dois casos — transformaria uma
   * indisponibilidade do provedor numa exceção não tratada no meio de entrar numa sala.
   */
  token(): Promise<string | undefined>;
}

export interface AmbienteDeIdentidade {
  /** `import.meta.env.VITE_SUPABASE_URL` */
  url?: string;
  /**
   * `VITE_SUPABASE_PUBLISHABLE_KEY`, ou `VITE_SUPABASE_ANON_KEY` para quem já configurou.
   *
   * OS DOIS NOMES SÃO ACEITOS, e não por indecisão. O Supabase renomeou a chave de cliente de
   * `anon` para `publishable` (`sb_publishable_...`), e um projeto novo mostra o nome novo no
   * painel. Aceitar só o antigo obrigaria a traduzir mentalmente o que está na tela — o tipo de
   * atrito que produz uma variável vazia e um diagnóstico de meia hora. Aceitar só o novo
   * quebraria qualquer ambiente já configurado. O formato da chave não é validado: quem decide
   * se ela vale é o Supabase, e adivinhar prefixo aqui só criaria uma recusa nossa para uma
   * chave legítima de amanhã.
   *
   * PÚBLICA POR DESENHO, e é por isso que pode viver no pacote. Ela identifica o projeto e não
   * autoriza nada sozinha — quem autoriza é a RLS do banco, avaliada no servidor a cada consulta.
   * A chave que de fato dá poder é a `service_role`, e ela não entra em Vite, em APK nem em
   * repositório: só existe no ambiente do servidor.
   */
  anonKey?: string;
}

export type ResultadoDaIdentidade =
  | { configurado: true; url: string; anonKey: string }
  | { configurado: false; motivo: string };

/**
 * Puro, para poder ser testado sem `import.meta`, sem rede e sem provedor — o mesmo desenho de
 * `resolverServidor` em `net/servidor.ts`.
 */
export function resolverIdentidade(env: AmbienteDeIdentidade): ResultadoDaIdentidade {
  const url = env.url?.trim().replace(/\/+$/, "");
  const anonKey = env.anonKey?.trim();
  if (!url || !anonKey) {
    return {
      configurado: false,
      motivo:
        "Identidade permanente indisponível nesta publicação: VITE_SUPABASE_URL e " +
        "VITE_SUPABASE_PUBLISHABLE_KEY não estão configuradas. O jogo funciona normalmente, " +
        "com identidade válida apenas durante cada sala.",
    };
  }
  // Um `https://` é exigido porque o token viaja nele. Aceitar `http://` aqui deixaria a
  // credencial em texto claro na rede de quem estiver no mesmo Wi-Fi.
  //
  // A ÚNICA EXCEÇÃO é o próprio aparelho (`127.0.0.1` e `localhost`), para a homologação local com contas
  // fictícias (30/11/2026): nada sai da máquina. É a mesma exceção do servidor (`config/ambiente.ts`).
  if (!/^https:\/\//i.test(url) && !noProprioAparelho(url)) {
    return { configurado: false, motivo: "VITE_SUPABASE_URL precisa ser https://" };
  }
  return { configurado: true, url, anonKey };
}

/** `http://` só para este aparelho. Confere o HOST já interpretado, e não o começo do texto. */
function noProprioAparelho(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "http:" && (u.hostname === "127.0.0.1" || u.hostname === "localhost");
  } catch { return false; }
}

/** Leitura do ambiente real do Vite. */
export function identidadeConfigurada(): ResultadoDaIdentidade {
  const env = import.meta.env as {
    VITE_SUPABASE_URL?: string;
    VITE_SUPABASE_PUBLISHABLE_KEY?: string;
    VITE_SUPABASE_ANON_KEY?: string;
  };
  return resolverIdentidade({
    url: env.VITE_SUPABASE_URL,
    anonKey: env.VITE_SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_ANON_KEY,
  });
}

/**
 * O ADAPTADOR SUPABASE.
 *
 * O `import` é DINÂMICO por dois motivos, e os dois importam. O primeiro é peso: quem só joga
 * contra bots nunca baixa o SDK do provedor. O segundo é isolamento — uma falha ao carregar o
 * módulo vira um `undefined` tratado aqui dentro, e não uma tela branca no arranque.
 *
 * A sessão é guardada pelo próprio SDK em `localStorage` e renovada por ele; por isso `token()`
 * chama `getSession()` toda vez em vez de guardar o valor. Um token vencido em cache seria pior
 * que nenhum: seria recusado na porta, e a recusa é em voz alta.
 */
export function identidadeSupabase(cfg: { url: string; anonKey: string }): ProvedorDeIdentidade {
  return {
    // UMA BUSCA POR VEZ (hotfix vc1). O prazo da credencial (`credencialPara`, 8 s) abandona a
    // espera, não a busca: um `signInAnonymously` lento segue em voo. Uma segunda chamada nesse
    // meio-tempo leria a sessão ainda vazia e criaria OUTRO convidado por cima — então ela espera
    // a mesma busca. Nada fica guardado depois que ela termina.
    token() {
      tokenEmCurso ??= buscarToken(cfg).finally(() => { tokenEmCurso = null; });
      return tokenEmCurso;
    },
  };
}

let tokenEmCurso: Promise<string | undefined> | null = null;

async function buscarToken(cfg: { url: string; anonKey: string }): Promise<string | undefined> {
  try {
    const porta = await portaDeAutenticacao(cfg);
    if (!porta) return undefined;
    const atual = await porta.getSession();
    const token = atual.data.session?.access_token;
    if (token) return token;
    // A RENOVAÇÃO FALHOU (rede ou 5xx, que o SDK trata como passageiros): o SDK MANTÉM a sessão do convidado
    // guardada e responde `session: null` COM `error`. Criar convidado aqui gravaria OUTRO
    // usuário por cima do único que o aparelho conhece — no celular, voltar do segundo plano
    // com o token vencido e a rede piscando bastaria para o jogador perder a conta (provado
    // com o SDK real no red team de 23/10/2026). Sem token agora; a próxima tentativa renova.
    if (atual.error) return undefined;
    // ENTRAR PARA JOGAR PODE CRIAR CONVIDADO. É uma conta de verdade, sem cadastro — e é ela
    // que, mais tarde, o jogador vincula ao Google sem perder o que já é dele.
    //
    // Esta permissão é DESTE caminho e de mais nenhum. Concluir um vínculo de conta sem
    // sessão precisa FALHAR, nunca inventar um usuário novo para "continuar" — ver
    // `concluirRetornoOAuth` em `conta.ts`.
    const novo = await porta.signInAnonymously();
    return novo.data.session?.access_token ?? undefined;
  } catch {
    return undefined; // provedor indisponível ≠ jogador impedido de jogar
  }
}

/** O provedor real, ou `null` quando esta publicação não tem identidade configurada. */
export function provedorConfigurado(): ProvedorDeIdentidade | null {
  const r = identidadeConfigurada();
  return r.configurado ? identidadeSupabase(r) : null;
}

/**
 * VÍNCULO DE CONTA LIGADO NESTA PUBLICAÇÃO?
 *
 * Duas condições, e as duas importam. A identidade precisa estar configurada — sem provedor não
 * há o que vincular — e o vínculo precisa estar explicitamente ligado em `VITE_KING_GOOGLE_LINK`.
 * A segunda existe porque o Google só passa a funcionar quando alguém o configurar no painel do
 * Supabase: até lá, um botão "Conectar com Google" publicado seria um convite para um erro. Com o
 * gate, a Production continua exatamente como está hoje enquanto a fase não fecha.
 */
export function vinculoDeContaLigado(): boolean {
  const env = import.meta.env as { VITE_KING_GOOGLE_LINK?: string };
  const ligado = (env.VITE_KING_GOOGLE_LINK ?? "").trim().toLowerCase();
  return identidadeConfigurada().configurado && (ligado === "1" || ligado === "true");
}

/**
 * OS PROVEDORES QUE ESTA TELA OFERECE PARA VINCULAR, na ordem de exibição.
 *
 * Na web, o Google (OAuth com PKCE). No app, o que a fonte nativa registrou — e no iPhone a Apple
 * é OBRIGATÓRIA: oferecer Google lá exige oferecer Sign in with Apple (diretriz 4.8). Sem Apple no
 * iPhone, nenhum provedor aparece, nem o Google.
 */
export function provedoresDaConta(): ProvedorNativo[] {
  if (!ehAppNativo()) return ["google"];
  const fonte = fonteNativa();
  const lista = [...(fonte?.provedores ?? [])];
  if (plataformaNativa() === "ios" && !lista.includes("apple")) return [];
  return lista;
}

/** A conta do jogador, ou `null` quando esta publicação não vincula contas. */
export function contaConfigurada(): ContaDoJogador | null {
  const r = identidadeConfigurada();
  if (!r.configurado || !vinculoDeContaLigado()) return null;
  // No app, sem o plugin nativo registrado (ou sem provedor permitido) não há como vincular: a
  // conta nem aparece na tela.
  if (ehAppNativo() && (!fonteNativa() || provedoresDaConta().length === 0)) return null;
  return criarConta({
    porta: () => portaDeAutenticacao(r),
    armazenamento: () => { try { return localStorage ?? null; } catch { return null; } },
    urlAtual: () => window.location.href,
    trocarUrl: (nova) => window.history.replaceState(null, "", nova),
    nativo: () => ehAppNativo(),
  });
}
