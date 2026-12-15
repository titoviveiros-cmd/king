// AVATARES — a coleção oficial do KING e como ela é desenhada hoje.
//
// A COLEÇÃO está fechada e aprovada: oito rostos de bicho antropomorfizados, mesmo princípio do
// Verbete, personagens próprios do KING. As etiquetas são o contrato com o servidor
// (`apps/server/src/rooms/identidade.ts`) e não mudam quando a arte chegar.
//
// ⚠ O DESENHO ABAIXO É PROVISÓRIO E DELIBERADAMENTE NÃO É ARTE.
//
// São emoji do sistema, escolhidos como marcador temporário para a arquitetura ficar jogável e
// testável hoje. Eles têm dois defeitos conhecidos, e os dois são argumentos a favor da arte
// própria, não contra o placeholder:
//
//   1. RENDERIZAM DIFERENTE em cada sistema — o leão da Apple não é o leão do Android. Um sistema
//      de IDENTIDADE que muda de cara conforme o aparelho é justamente o que não pode existir, e
//      é por isso que a ilustração própria é obrigatória antes de publicar.
//   2. UM NÃO TEM EMOJI: tucano não existe no conjunto Unicode. Está com o substituto mais
//      próximo (papagaio) e fica visivelmente errado de propósito — é um lembrete de que isto é
//      andaime.
//
// E O SEGUNDO DEFEITO JÁ COBROU O PREÇO. A capivara também não tinha emoji e estava com 🦫, o
// castor. Ao lado do 🐵 do macaco, o placeholder criava uma duplicidade que não existia nas
// personas: dois primatas pequenos e marrons na mesma fileira. Ela saiu da coleção e deu lugar ao
// unicórnio, que tem glifo próprio e não se confunde com ninguém.
//
// Quando a arte chegar, muda este arquivo e nada mais: nem o protocolo, nem o servidor, nem os
// testes de contrato.

// ONZE AVATARES (decisão do dono, 01/12/2026), na ordem da vitrine. Desde 15/12/2026 (decisão definitiva do titular)
// os OITO bichos regulares são livres e só os três especiais são por nível. Os três especiais têm ILUSTRAÇÃO PRÓPRIA (`arteDosAvatares.ts`); os outros oito seguem com o marcador
// provisório descrito acima.
import { SVG_DRAGAO, SVG_FENIX, SVG_LEAO_IMPERIAL, src } from "./arteDosAvatares.js";
import { svgDoPersonagem } from "./arteDosPersonagens.js";

/** Os ONZE BICHOS (01/12/2026), na ordem da vitrine. Espelha `BICHOS` de `apps/server/src/rooms/identidade.ts`. */
export const BICHOS = [
  "leao", "coruja", "panda", "sapo", "raposa", "macaco", "tucano", "unicornio", "leao-imperial", "fenix", "dragao",
] as const;
/**
 * A COLEÇÃO ROYAL (KING 0.3.0): onze personagens HUMANOS estilizados — oito regulares e três especiais —, todos
 * DESBLOQUEÁVEIS POR NÍVEL (progressão do titular, 15/12/2026; nenhum é livre). Entram DEPOIS dos bichos, sem mexer em
 * nenhum id, nível ou posição deles. Arte própria em `arteDosPersonagens.ts`. Espelha `HUMANOS` do servidor (teste de
 * contrato), na ordem dos níveis.
 */
export const HUMANOS = [
  "escudeira", "aprendiz", "princesa", "bobo", "principe", "duquesa", "valete", "mestre", "rainha", "rei", "imperador",
] as const;
/** As etiquetas: os bichos, depois os personagens. Espelha `AVATARES` do servidor. */
export const AVATARES = [...BICHOS, ...HUMANOS] as const;
export type Avatar = (typeof AVATARES)[number];
export type Humano = (typeof HUMANOS)[number];

/** O nível em que cada avatar libera. Espelho de `king_private.nivel_do_avatar` e do servidor (teste de contrato). */
export const NIVEL_DO_AVATAR: Readonly<Record<Avatar, number>> = {
  leao: 1, coruja: 1, panda: 1, sapo: 1, raposa: 1, macaco: 1, tucano: 1, unicornio: 1, "leao-imperial": 20, fenix: 23, dragao: 26,
  // a coleção Royal, por nível (a curva de XP e os níveis dos especiais não mudam)
  escudeira: 2, aprendiz: 3, princesa: 5, bobo: 6, principe: 8, duquesa: 9, valete: 12, mestre: 15, rainha: 18, rei: 21, imperador: 25,
};
/**
 * De todo mundo, com ou sem conta (convidado incluído): é o que vale quando o progresso não pode ser verificado. Os OITO
 * bichos regulares (decisão definitiva do titular, 15/12/2026); nenhum especial e nenhum personagem Royal.
 */
export const AVATARES_LIVRES: readonly Avatar[] = AVATARES.filter((a) => NIVEL_DO_AVATAR[a] === 1);
/** Os três especiais: conquista de quem joga, e nunca de um bot. */
export const AVATARES_ESPECIAIS: readonly Avatar[] = ["leao-imperial", "fenix", "dragao"];
/** Os oito bichos comuns. Os bots continuam SÓ com eles: os personagens são de quem joga. */
export const AVATARES_DE_BOT: readonly Avatar[] = BICHOS.filter((a) => !AVATARES_ESPECIAIS.includes(a));
/** É um personagem humano da coleção Royal? */
export const ehHumano = (a: string): a is Humano => (HUMANOS as readonly string[]).includes(a);

/** Os três especiais da coleção Royal (o Imperador é o máximo). Também nunca de bot. */
export const ESPECIAIS_ROYAL: readonly Avatar[] = ["rainha", "rei", "imperador"];

export interface Colecao {
  id: "animais" | "royal";
  titulo: string;
  /** Os oito regulares, na grade, na ordem dos níveis. */
  regulares: readonly Avatar[];
  /** Os três especiais, destacados e centralizados. */
  especiais: readonly Avatar[];
}
/** As DUAS coleções, na ordem da tela, em todos os seletores e na vitrine: Animais e Royal, 11 + 11. */
export const COLECOES: readonly Colecao[] = [
  { id: "animais", titulo: "Animais", regulares: AVATARES_DE_BOT, especiais: AVATARES_ESPECIAIS },
  { id: "royal", titulo: "Royal", regulares: HUMANOS.filter((h) => !ESPECIAIS_ROYAL.includes(h)), especiais: ESPECIAIS_ROYAL },
];

/**
 * Pode ser escolhido AGORA, com este nível? Sem nível verificável (`null`: sem conta, sem progresso lido), só os
 * livres. É apresentação: online, quem decide é o servidor, perguntando ao banco.
 */
export const avatarLiberado = (id: Avatar, nivel: number | null): boolean => NIVEL_DO_AVATAR[id] <= (nivel ?? 1);

/**
 * Os PRÓXIMOS desbloqueios de avatar acima deste nível (os de menor nível primeiro; empate na ordem das coleções).
 * Sem nível verificável, conta a partir do nível 1.
 */
export const proximosAvatares = (nivel: number | null, quantos = 2): Avatar[] => {
  const n = nivel ?? 1;
  return [...AVATARES].filter((a) => NIVEL_DO_AVATAR[a] > n).sort((a, b) => NIVEL_DO_AVATAR[a] - NIVEL_DO_AVATAR[b]).slice(0, quantos);
};

export const AVATAR_PADRAO: Avatar = "leao";

export interface Desenho {
  /** Marcador provisório. Ver o aviso no topo do arquivo. */
  glifo: string;
  /** Nome do bicho. Vai para `aria-label` — acessibilidade, não decoração. */
  rotulo: string;
  /** O personagem. Aparece no seletor e é o norte do brief de arte. */
  persona: string;
  /** `true` enquanto o emoji não for o bicho certo. Some quando a ilustração entrar. */
  aproximado?: boolean;
  /** A ILUSTRAÇÃO PRÓPRIA (`data:` SVG). Quando existe, é ela que aparece, e não o `glifo`. */
  arte?: string;
  /** Só os especiais (bichos e Royal). */
  raridade?: "epico" | "lendario" | "supremo";
  /** Os personagens humanos: a arte é um RETRATO que preenche o círculo do avatar (e não um ícone do tamanho do texto). */
  retrato?: true;
}

const personagem = (id: Humano, rotulo: string, persona: string, raridade?: Desenho["raridade"]): Desenho =>
  ({ glifo: "", rotulo, persona, arte: src(svgDoPersonagem(id)), retrato: true, ...(raridade ? { raridade } : {}) });

const DESENHOS: Record<Avatar, Desenho> = {
  leao:     { glifo: "🦁", rotulo: "Leão",     persona: "O Soberano" },
  coruja:   { glifo: "🦉", rotulo: "Coruja",   persona: "A Paciente" },
  raposa:   { glifo: "🦊", rotulo: "Raposa",   persona: "A Calculista" },
  macaco:   { glifo: "🐵", rotulo: "Macaco",   persona: "O Bagunceiro" },
  panda:    { glifo: "🐼", rotulo: "Panda",    persona: "O Tranquilo" },
  tucano:   { glifo: "🦜", rotulo: "Tucano",   persona: "O Anunciador", aproximado: true },
  unicornio:{ glifo: "🦄", rotulo: "Unicórnio", persona: "O Sonhador" },
  sapo:     { glifo: "🐸", rotulo: "Sapo",     persona: "O Malandro" },
  "leao-imperial": { glifo: "", rotulo: "Leão Imperial", persona: "O Monarca", arte: src(SVG_LEAO_IMPERIAL), raridade: "epico" },
  fenix:    { glifo: "", rotulo: "Fênix Dourada", persona: "A Renascida", arte: src(SVG_FENIX), raridade: "lendario" },
  dragao:   { glifo: "", rotulo: "Dragão Real", persona: "O Guardião da Coroa", arte: src(SVG_DRAGAO), raridade: "supremo" },
  // A COLEÇÃO ROYAL — tipos de baralho, de corte e de mesa de família; nenhum é retrato de pessoa real.
  escudeira:   personagem("escudeira", "Escudeira", "A Destemida"),
  aprendiz:    personagem("aprendiz", "Aprendiz", "O Curioso"),
  princesa:    personagem("princesa", "Princesa", "A Prodígio"),
  bobo:        personagem("bobo", "Bobo da Corte", "O Brincalhão"),
  principe:    personagem("principe", "Príncipe", "O Charmoso"),
  duquesa:     personagem("duquesa", "Duquesa", "A Elegante"),
  valete:      personagem("valete", "Valete de Espadas", "O Ousado"),
  mestre:      personagem("mestre", "Mestre do Baralho", "O Contador de Histórias"),
  // os três especiais Royal: as mesmas raridades dos especiais dos bichos, em paralelo (20/23/26 × 18/21/25)
  rainha:      personagem("rainha", "Rainha de Copas", "A Estrategista", "epico"),
  rei:         personagem("rei", "Rei de Ouros", "O Veterano", "lendario"),
  imperador:   personagem("imperador", "Imperador Royal", "O Soberano de Todas as Mesas", "supremo"),
};

/** Nunca falha: etiqueta desconhecida cai no padrão, do mesmo jeito que o servidor faz. */
export function desenhoDoAvatar(id: string | undefined): Desenho {
  // chave PRÓPRIA: `__proto__`/`constructor` vindos de fora nunca devolvem o protótipo (R4 da revisão F1)
  return typeof id === "string" && Object.prototype.hasOwnProperty.call(DESENHOS, id) ? DESENHOS[id as Avatar] : DESENHOS[AVATAR_PADRAO];
}

/**
 * ETIQUETAS APOSENTADAS, e para onde elas vão.
 *
 * QUEM SAIU FOI A CAPIVARA, e vale registrar como ela foi identificada, porque o critério não era
 * o nome: o pedido era "o avatar imediatamente à esquerda do Sapo". No seletor, que desenha
 * `AVATARES` na ordem do array, esse lugar era o da capivara.
 *
 * E ela parecia um mico por um motivo concreto: capivara NÃO TEM emoji no Unicode. O marcador
 * provisório era 🦫, o castor — um mamífero pequeno, marrom e de cara redonda que, ao lado do
 * 🐵 do macaco quatro posições antes, lia-se como um segundo primata menor. A duplicidade era
 * visual, criada pelo placeholder, e não conceitual: as personas nunca foram parecidas.
 *
 * O MACACO FICA. Ele é a posição 4 da coleção e nunca foi o problema.
 *
 * A tabela abaixo é de MIGRAÇÃO, não de descarte: quem escolheu a capivara reabre o KING e
 * encontra o unicórnio selecionado, em vez de cair no leão padrão sem explicação. `mico` entra
 * como apelido do mesmo caso, porque é o nome pelo qual o bicho foi pedido.
 *
 * O que NÃO pode existir aqui é uma entrada para `macaco`: ele está na coleção, então
 * `avatarValido` o devolve intacto na primeira linha, sem nunca consultar este mapa.
 */
const APOSENTADOS: Record<string, Avatar> = {
  capivara: "unicornio",
  mico: "unicornio",
};

export const avatarValido = (id: unknown): Avatar => {
  if (typeof id !== "string") return AVATAR_PADRAO;
  if ((AVATARES as readonly string[]).includes(id)) return id as Avatar;
  return Object.prototype.hasOwnProperty.call(APOSENTADOS, id) ? APOSENTADOS[id] : AVATAR_PADRAO;
};

/** Onde a última escolha do jogador é lembrada. Conveniência local — NUNCA a fonte da verdade. */
/**
 * ══ AQUI MORAVA A MEMÓRIA DO ÚLTIMO AVATAR ══
 *
 * `lembrarAvatar` gravava a escolha em `localStorage` e `avatarLembrado` a devolvia pré-selecionada
 * na Home. Era conveniência, e virou o contrário: quem abria o jogo encontrava um bicho já
 * marcado, como se ele tivesse escolhido — e ao criar uma sala levava essa escolha silenciosa
 * junto. Avatar é identidade; identidade que aparece sozinha não é escolha.
 *
 * A regra passou a ser: a escolha vale para o FLUXO ATUAL e morre ao voltar para a Home. Sem
 * leitura não há pré-seleção, e sem pré-seleção a escrita não serve a ninguém — guardar algo que
 * nunca é lido é a pior das combinações, porque parece intenção e não é.
 *
 * Quem quiser reintroduzir memória entre sessões precisa resolver antes o que ela significa na
 * tela: sugerir sem parecer decidido.
 */
