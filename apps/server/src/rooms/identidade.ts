// IDENTIDADE DOS PARTICIPANTES — avatar e nome de bot.
//
// As duas coisas têm a mesma natureza e por isso moram juntas: são **atribuídas ou validadas
// pelo servidor** e vivem no estado sincronizado, para que todos os clientes vejam exatamente o
// mesmo. Um avatar sorteado no frontend apareceria diferente em cada aparelho; um nome de bot
// sorteado no frontend faria o Tito ver "Reizinho" onde a Raiza vê "Mão Fria".

// ═══════════════════════════════ AVATARES ═══════════════════════════════
//
// O avatar é um IDENTIFICADOR de conjunto fechado, nunca uma URL nem um dado livre do cliente.
// Conjunto fechado significa: o cliente não consegue injetar texto arbitrário no estado público
// que todos os outros vão renderizar. O que o cliente manda é uma etiqueta; o que o servidor
// aceita é só o que está nesta lista.
//
// A COLEÇÃO OFICIAL — oito rostos de bicho, aprovada em 24/08/2026. Mesmo princípio do Verbete,
// personagens próprios do KING: irmãos, não gêmeos.
//
// ⚠ A ARTE FINAL AINDA NÃO EXISTE. Estas são as ETIQUETAS, que é o que o servidor precisa saber;
// o desenho vive no cliente e hoje é provisório. Trocar o desenho depois não toca aqui.
// ONZE AVATARES (decisão do dono, 01/12/2026), na ordem da vitrine. DESDE 15/12/2026 (decisão definitiva do titular,
// KING 0.3.0) os OITO bichos regulares são LIVRES (nível 1), de todo mundo, convidado incluído: raposa, macaco, tucano
// e unicórnio deixaram de ser recompensa dos níveis 3, 6, 9 e 12. Os três especiais continuam por nível (20, 23, 26).
// Os níveis são os de `king_private.nivel_do_avatar` (migração 20261214200000_avatares_humanos.sql). A publicada
// 20261202120000_avatares.sql ainda diz 3/6/9/12 para os quatro: com ela, o servidor novo os libera sozinho
// (`avatarLivre`), sem perguntar ao banco.
export const BICHOS = [
  "leao",     // O Soberano — a juba é a coroa; o padrão da casa          (livre)
  "coruja",   // A Paciente — espera doze vazas para dar o bote           (livre)
  "panda",    // O Tranquilo — leva -160 e ri                             (livre)
  "sapo",     // O Malandro — a ponte com o Verbete, em interpretação própria (livre)
  "raposa",   // A Calculista — conta cartas e sorri quando você erra     (livre; era nível 3)
  "macaco",   // O Bagunceiro — manda "Essa doeu" antes de todo mundo     (livre; era nível 6)
  "tucano",   // O Anunciador — fala primeiro, pensa depois               (livre; era nível 9)
  "unicornio",// O Sonhador — joga pelo espetáculo, não pelo placar       (livre; era nível 12)
  "leao-imperial", // Leão Imperial — épico                                 (nível 20)
  "fenix",    // Fênix Dourada — lendário                                 (nível 23)
  "dragao",   // Dragão Real — supremo                                     (nível 26)
] as const;

// A COLEÇÃO ROYAL (KING 0.3.0): ONZE PERSONAGENS HUMANOS estilizados — oito regulares e três especiais —,
// DESBLOQUEÁVEIS POR NÍVEL (progressão do titular, 15/12/2026; Valete 12 e Mestre 15 pela análise da rodada C). Nenhum
// é livre: a sala pergunta ao banco por eles exatamente como pergunta pelos especiais (`avatarLivre` é falso), pela
// porta `king_private.avatares_da_conta`. Entram DEPOIS dos bichos: nenhum id ou posição muda. 'vovo' e
// 'conselheira' saíram da coleção antes de qualquer publicação (não existem em d7c11b8/681bec6): para o servidor são
// ids desconhecidos, recusados como qualquer outro. Os bots NÃO os recebem (`AVATARES_DE_BOT` = os oito bichos comuns).
// Os níveis são os de `king_private.nivel_do_avatar` (migração 20261214200000_avatares_humanos.sql).
export const HUMANOS = [
  "escudeira",   // Escudeira — a destemida                       (nível 2)
  "aprendiz",    // Aprendiz — o curioso                          (nível 3)
  "princesa",    // Princesa — a prodígio                         (nível 5)
  "bobo",        // Bobo da Corte — o brincalhão                  (nível 6)
  "principe",    // Príncipe — o charmoso                         (nível 8)
  "duquesa",     // Duquesa — a elegante                          (nível 9)
  "valete",      // Valete de Espadas — o ousado                  (nível 12)
  "mestre",      // Mestre do Baralho — o contador de histórias   (nível 15)
  "rainha",      // Rainha de Copas — a estrategista   · especial (nível 18)
  "rei",         // Rei de Ouros — o veterano          · especial (nível 21)
  "imperador",   // Imperador Royal — o soberano       · especial máximo (nível 30; era 25 até 16/12/2026)
] as const;

/** O conjunto fechado: os bichos, depois os personagens. */
export const AVATARES = [...BICHOS, ...HUMANOS] as const;

export type Avatar = (typeof AVATARES)[number];

/** O nível em que cada avatar libera. Espelho de `king_private.nivel_do_avatar` (teste de contrato). */
export const NIVEL_DO_AVATAR: Readonly<Record<Avatar, number>> = {
  leao: 1, coruja: 1, panda: 1, sapo: 1, raposa: 1, macaco: 1, tucano: 1, unicornio: 1, "leao-imperial": 20, fenix: 23, dragao: 26,
  escudeira: 2, aprendiz: 3, princesa: 5, bobo: 6, principe: 8, duquesa: 9, valete: 12, mestre: 15, rainha: 18, rei: 21, imperador: 30,
};
/**
 * De todo mundo, com ou sem conta: é o que vale quando o progresso não pode ser verificado (convidado, banco fora,
 * prazo, disjuntor aberto, banco sem a migração). Os OITO bichos regulares; nenhum especial, nenhum personagem Royal.
 */
export const AVATARES_LIVRES: readonly Avatar[] = AVATARES.filter((a) => NIVEL_DO_AVATAR[a] === 1);
/** Os três especiais dos bichos. Nunca vão para um bot: são conquista de quem joga. */
export const AVATARES_ESPECIAIS: readonly Avatar[] = ["leao-imperial", "fenix", "dragao"];
/** Os três especiais da coleção Royal (nenhum personagem vai para bot, especial ou não). */
export const ESPECIAIS_ROYAL: readonly Avatar[] = ["rainha", "rei", "imperador"];
/** Os que um bot pode receber: os OITO bichos comuns, como sempre (os personagens são de quem joga). */
export const AVATARES_DE_BOT: readonly Avatar[] = BICHOS.filter((a) => !AVATARES_ESPECIAIS.includes(a));
/** Livre = nível 1. `Object.hasOwn`: `__proto__`, `constructor` e afins nunca chegam ao protótipo. */
export const avatarLivre = (a: string): boolean =>
  typeof a === "string" && Object.hasOwn(NIVEL_DO_AVATAR, a) && NIVEL_DO_AVATAR[a as Avatar] === 1;

// ═══════════════════════════════ TEMA DA MESA ═══════════════════════════════
//
// Mesma disciplina do avatar, e pelo mesmo motivo: é uma ETIQUETA de conjunto fechado, nunca um
// valor livre. O que o cliente manda é o nome do tema; o que o servidor aceita é o que está aqui.
// O desenho vive no cliente — trocar a cor não toca neste arquivo.
//
// É configuração de SALA, não de jogador: todo mundo joga na mesma mesa, então quem escolhe é o
// anfitrião e o valor é sincronizado como qualquer outro estado público.
//
// DESDE A TOALHA COMO COSMÉTICO: as duas mesas de sempre continuam LIVRES; as outras liberam pelo
// nível do ANFITRIÃO, que o servidor pergunta ao banco (`king_private.toalhas_do_anfitriao`). A
// ordem é a do catálogo do banco. Um cliente antigo desenha só o que conhece e cai no padrão.
export const TEMAS_DA_MESA = [
  "imperial",  // Noite Imperial — o roxo aprovado, o padrão da casa (livre)
  "verde",     // Verde Clássica — mesa clássica de baralho, na paleta do KING (livre)
  "vinho",     // Vinho Imperial — nível 3
  "azul",      // Azul Royal — nível 8
  "esmeralda", // Esmeralda Real — nível 10
  "preta",     // Preta Premium — nível 12
] as const;

export type TemaDaMesa = (typeof TEMAS_DA_MESA)[number];

/** As que qualquer anfitrião escolhe, sem banco nenhum — eram livres antes da toalha virar item. */
export const TEMAS_LIVRES: readonly TemaDaMesa[] = ["imperial", "verde"];

export const TEMA_PADRAO: TemaDaMesa = "imperial";

/** Nunca falha: etiqueta desconhecida cai no padrão, do mesmo jeito que o avatar. */
export const temaValido = (id: unknown): TemaDaMesa =>
  typeof id === "string" && (TEMAS_DA_MESA as readonly string[]).includes(id)
    ? (id as TemaDaMesa)
    : TEMA_PADRAO;

/** Quem entra sem escolher fica com o Leão. Nunca `""` — o estado público não tem buraco. */
export const AVATAR_PADRAO: Avatar = "leao";

/**
 * Aceita só o que está no conjunto. Qualquer outra coisa — texto livre, número, objeto, HTML —
 * vira o padrão em silêncio, porque avatar inválido é erro de cliente e não vale derrubar a
 * entrada de alguém na sala por causa disso.
 */
export function avatarValido(bruto: unknown): Avatar {
  return typeof bruto === "string" && (AVATARES as readonly string[]).includes(bruto)
    ? (bruto as Avatar)
    : AVATAR_PADRAO;
}

// ═══════════════════════════════ NOMES DE BOT ═══════════════════════════════
//
// Uma mesa com "BOT NORMAL" e "BOT NORMAL" não é uma mesa, é uma planilha. O nome dá cara ao
// oponente sem fingir que ele é gente: a interface continua marcando o assento como bot, e o
// nome é claramente de personagem, não de pessoa.
//
// A dificuldade continua sendo NORMAL e só. O nome é identidade, não nível.
export const NOMES_DE_BOT = [
  "Reizinho",       // o Rei que ninguém quer, no diminutivo de quem já levou -160
  "Dama de Ferro",  // a mão das Damas
  "Valete Folgado", // joga como quem não está nem aí — e às vezes está certo
  "Baralhado",      // baralho + atrapalhado
  "Mão Fria",       // "mão" é a mão de cartas E o sangue-frio
  "Fura-Vaza",      // quem entra na vaza que era sua
  "Sr. Trunfo",     // o tratamento de mesa de família, por extenso
  "Zé do Naipe",    // o sujeito que sempre tem o naipe que falta
] as const;

/**
 * Escolhe um nome que ainda não esteja na mesa.
 *
 * `ocupados` são os apelidos já sentados — inclusive de humanos, porque duas "Mão Fria" na mesma
 * mesa confundiria igual, venha o nome de onde vier. Se a lista se esgotar (não acontece com 8
 * nomes e 3 bots, mas o código não pode depender disso), cai num sufixo numérico em vez de
 * repetir: "Reizinho 2" é feio, dois "Reizinho" é ambíguo, e ambíguo é pior.
 */
export function nomeDeBotLivre(ocupados: readonly string[], rnd: () => number = Math.random): string {
  const usados = new Set(ocupados.map((n) => n.trim().toLowerCase()));
  const livres = NOMES_DE_BOT.filter((n) => !usados.has(n.toLowerCase()));
  if (livres.length > 0) return livres[Math.floor(rnd() * livres.length) % livres.length];

  for (let i = 2; i < 100; i++) {
    for (const base of NOMES_DE_BOT) {
      const tentativa = `${base} ${i}`;
      if (!usados.has(tentativa.toLowerCase())) return tentativa;
    }
  }
  return "Bot";
}

/**
 * ══ AQUI MORAVA `avatarLivre` ══
 *
 * Ela devolvia "o próximo bicho livre" quando o pedido estava ocupado, e a sala usava isso para
 * sentar a pessoa com um avatar que ela não escolheu. Parecia gentil e não era: quem salvou o
 * Sapo no aparelho entrava como Coruja sem ter pedido nada, e só descobria reparando no próprio
 * card. Avatar é identidade, e identidade não se atribui em silêncio.
 *
 * A regra passou a ser: ocupado vira PENDENTE, e a pessoa escolhe. A função sai junto com o
 * comportamento — deixá-la aqui seria deixar a armadilha montada para o próximo.
 */

/**
 * Avatar do bot.
 *
 * A base é DETERMINÍSTICA pelo assento — não faz sentido sortear duas coisas ao mesmo tempo, e
 * assento fixo garante que dois bots nunca nasçam iguais entre si.
 *
 * Mas o assento não sabe o que os humanos escolheram. Num teste real contra a VPS, a Raiza
 * escolheu a Dama e o bot do assento 2 recebeu a Dama também: dois desenhos idênticos na mesma
 * mesa, distinguíveis só pela cor. Com glifos isso é feio; com os rostos de bicho seria confusão
 * de verdade. Então o determinismo cede quando há colisão, e só então.
 */
export function avatarDeBot(seat: number, ocupados: readonly string[] = []): Avatar {
  const lista = AVATARES_DE_BOT;
  const preferido = lista[((seat % lista.length) + lista.length) % lista.length];
  const usados = new Set(ocupados);
  if (!usados.has(preferido)) return preferido;
  return lista.find((a) => !usados.has(a)) ?? preferido;
}
