// IDENTIDADE — avatar validado e nome de bot atribuído pelo servidor.
//
// Testes puros: nada de sala, nada de rede. O que está em jogo aqui é uma regra só, e ela é
// severa — o cliente NÃO escreve no estado público. Ele sugere; quem decide é este módulo.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { NIVEL_DO_AVATAR, AVATARES_LIVRES, AVATARES_DE_BOT, AVATARES_ESPECIAIS, BICHOS, HUMANOS, ESPECIAIS_ROYAL, type Avatar,
  AVATAR_PADRAO, AVATARES, avatarDeBot, avatarLivre, avatarValido, NOMES_DE_BOT, nomeDeBotLivre,
} from "./identidade.js";

describe("avatar: conjunto fechado", () => {
  it("aceita cada um dos avatares da lista, exatamente como veio", () => {
    for (const a of AVATARES) expect(avatarValido(a)).toBe(a);
  });

  it("qualquer coisa fora da lista vira o padrão — o cliente não injeta texto no estado público", () => {
    for (const lixo of [
      "", "  ", "leaoX", "LEAO", "sapo ", "tigre", "<img src=x onerror=alert(1)>",
      "https://exemplo.com/foto.png", "../../etc/passwd", "a".repeat(5000),
      undefined, null, 7, true, {}, [], { toString: () => "coroa" },
    ]) {
      expect(avatarValido(lixo)).toBe(AVATAR_PADRAO);
    }
  });

  it("o padrão é um avatar de verdade, nunca vazio: o assento não fica com buraco", () => {
    expect(AVATARES).toContain(AVATAR_PADRAO);
    expect(AVATAR_PADRAO.length).toBeGreaterThan(0);
  });

  it("a lista não tem repetidos", () => {
    expect(new Set(AVATARES).size).toBe(AVATARES.length);
  });

  // 14/12/2026 (Royal): os onze bichos passaram a se chamar BICHOS, e AVATARES = bichos + os doze personagens. O que
  // este teste protegia (os onze, na ordem, com Sapo e sem Tigre) continua conferido, agora em BICHOS e no começo de AVATARES.
  it("a coleção oficial (01/12/2026): onze, quatro livres primeiro e sete por nível — com Sapo, sem Tigre", () => {
    expect([...BICHOS]).toEqual(
      ["leao", "coruja", "panda", "sapo", "raposa", "macaco", "tucano", "unicornio", "leao-imperial", "fenix", "dragao"],
    );
    expect(BICHOS).toHaveLength(11);
    expect(AVATARES.slice(0, 11)).toEqual([...BICHOS]);
    expect(AVATARES as readonly string[]).toContain("sapo");
    expect(AVATARES as readonly string[]).not.toContain("tigre");
  });

  // 15/12/2026 (progressão do titular): a coleção Royal passa a ter ONZE personagens (8 regulares + 3 especiais),
  // TODOS por nível — nenhum livre. 'vovo' e 'conselheira' saíram antes de qualquer publicação; 'imperador' entrou.
  it("a coleção Royal: onze personagens DEPOIS dos bichos, todos por nível (nenhum livre), nenhum id de bicho mudou", () => {
    expect([...HUMANOS]).toEqual(["escudeira", "aprendiz", "princesa", "bobo", "principe", "duquesa", "valete", "mestre", "rainha", "rei", "imperador"]);
    expect(HUMANOS.map((h) => NIVEL_DO_AVATAR[h])).toEqual([2, 3, 5, 6, 8, 9, 12, 15, 18, 21, 30]);
    expect([...ESPECIAIS_ROYAL]).toEqual(["rainha", "rei", "imperador"]);
    expect([...AVATARES]).toEqual([...BICHOS, ...HUMANOS]);
    expect(AVATARES).toHaveLength(22);
    for (const h of HUMANOS) {
      expect(NIVEL_DO_AVATAR[h], h).toBeGreaterThan(1);
      expect(avatarLivre(h), h).toBe(false);
      expect(avatarValido(h)).toBe(h);
    }
    // 15/12/2026 (decisão definitiva do titular): os OITO bichos regulares são livres; nenhum especial, nenhum Royal
    expect([...AVATARES_LIVRES]).toEqual(["leao", "coruja", "panda", "sapo", "raposa", "macaco", "tucano", "unicornio"]);
    for (const a of ["raposa", "macaco", "tucano", "unicornio"]) { expect(NIVEL_DO_AVATAR[a as Avatar], a).toBe(1); expect(avatarLivre(a), a).toBe(true); }
    for (const a of [...AVATARES_ESPECIAIS, ...HUMANOS]) expect(avatarLivre(a), a).toBe(false);
    expect(AVATARES.filter((a) => !avatarLivre(a))).toHaveLength(14);
    expect([NIVEL_DO_AVATAR["leao-imperial"], NIVEL_DO_AVATAR.fenix, NIVEL_DO_AVATAR.dragao]).toEqual([20, 23, 26]);
    // os ids retirados (nunca publicados) são desconhecidos: viram o padrão, como qualquer lixo
    for (const fora of ["vovo", "conselheira"]) { expect(avatarValido(fora)).toBe(AVATAR_PADRAO); expect(avatarLivre(fora)).toBe(false); }
    // chaves do protótipo nunca são "livres" nem válidas
    for (const p of ["__proto__", "constructor", "toString", "hasOwnProperty", "valueOf"]) {
      expect(avatarLivre(p), p).toBe(false);
      expect(avatarValido(p), p).toBe(AVATAR_PADRAO);
    }
    // os bots continuam SÓ com os oito bichos comuns, na mesma ordem
    expect([...AVATARES_DE_BOT]).toEqual(["leao", "coruja", "panda", "sapo", "raposa", "macaco", "tucano", "unicornio"]);
    for (let s = 0; s < 40; s++) expect(HUMANOS as readonly string[]).not.toContain(avatarDeBot(s, HUMANOS));
  });

  it("o avatar do bot é DETERMINÍSTICO pelo assento e sempre válido", () => {
    for (const seat of [0, 1, 2, 3]) {
      expect(avatarDeBot(seat)).toBe(avatarDeBot(seat));
      expect(AVATARES).toContain(avatarDeBot(seat));
    }
    // quatro assentos, quatro desenhos: dois bots na mesma mesa não ficam idênticos
    expect(new Set([0, 1, 2, 3].map((s) => avatarDeBot(s))).size).toBe(4);
  });

  it("o bot NÃO copia um avatar que alguém na mesa já escolheu", () => {
    // aconteceu de verdade num teste contra a VPS: a Raiza escolheu a Dama e o bot do assento 2
    // nasceu Dama também. Dois desenhos iguais na mesma mesa, distinguíveis só pela cor.
    const preferido = avatarDeBot(2);
    const outro = avatarDeBot(2, [preferido]);
    expect(outro).not.toBe(preferido);
    expect(AVATARES).toContain(outro);
  });

  it("com a mesa inteira ocupada, ainda devolve um avatar válido em vez de explodir", () => {
    expect(AVATARES).toContain(avatarDeBot(1, [...AVATARES]));
  });

  it("sem colisão, o determinismo continua valendo", () => {
    expect(avatarDeBot(3, ["coroa", "rei"])).toBe(avatarDeBot(3));
  });
});

describe("nome de bot: quem batiza é o servidor", () => {
  it("mesa vazia devolve um nome da lista", () => {
    expect(NOMES_DE_BOT as readonly string[]).toContain(nomeDeBotLivre([]));
  });

  it("não repete um nome que já está na mesa — nem de bot, nem de humano", () => {
    const quase = NOMES_DE_BOT.slice(0, NOMES_DE_BOT.length - 1);
    expect(nomeDeBotLivre(quase)).toBe(NOMES_DE_BOT[NOMES_DE_BOT.length - 1]);

    // um humano chamado "Reizinho" também bloqueia o nome: a confusão seria a mesma
    const semReizinho = nomeDeBotLivre(["Reizinho"], () => 0);
    expect(semReizinho).not.toBe("Reizinho");
  });

  it("ignora caixa e espaço ao comparar — 'reizinho ' já é 'Reizinho'", () => {
    expect(nomeDeBotLivre(["  REIZINHO "], () => 0)).not.toBe("Reizinho");
  });

  it("lista esgotada gera sufixo em vez de repetir: ambíguo é pior que feio", () => {
    const nome = nomeDeBotLivre([...NOMES_DE_BOT]);
    expect(NOMES_DE_BOT as readonly string[]).not.toContain(nome);
    expect(nome).toMatch(/ \d+$/);
  });

  it("três chamadas seguidas numa mesma mesa dão três nomes distintos", () => {
    const mesa: string[] = ["Tito"];
    for (let i = 0; i < 3; i++) mesa.push(nomeDeBotLivre(mesa));
    expect(new Set(mesa).size).toBe(mesa.length);
  });

  it("sorteio nas pontas nunca sai da lista", () => {
    for (const r of [0, 0.5, 0.999999, 1]) {
      expect(NOMES_DE_BOT as readonly string[]).toContain(nomeDeBotLivre([], () => r));
    }
  });

  it("a lista não tem repetidos", () => {
    expect(new Set(NOMES_DE_BOT).size).toBe(NOMES_DE_BOT.length);
  });
});

// O cliente desenha os avatares a partir da MESMA lista de etiquetas. Se uma das duas mudar
// sozinha, um jogador veria a coroa onde o outro vê a dama — e nenhum teste de sala pegaria
// isso, porque o servidor continuaria mandando uma etiqueta perfeitamente válida.
describe("contrato com o cliente", () => {
  it("a lista de avatares do web é idêntica à do servidor, na mesma ordem", () => {
    const caminho = fileURLToPath(new URL("../../../web/src/ui/avatares.ts", import.meta.url));
    const fonte = readFileSync(caminho, "utf8");
    // desde a coleção Royal, AVATARES = [...BICHOS, ...HUMANOS] dos dois lados: confere as duas listas e a composição
    const lista = (nome: string) => {
      const bloco = new RegExp(`export const ${nome} = \\[([^\\]]*)\\]`).exec(fonte);
      expect(bloco, `${nome} não encontrado em apps/web/src/ui/avatares.ts`).not.toBeNull();
      return [...bloco![1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    };
    expect(lista("BICHOS")).toEqual([...BICHOS]);
    expect(lista("HUMANOS")).toEqual([...HUMANOS]);
    expect(fonte).toContain("export const AVATARES = [...BICHOS, ...HUMANOS] as const;");
    expect([...lista("BICHOS"), ...lista("HUMANOS")]).toEqual([...AVATARES]);

    const padrao = /export const AVATAR_PADRAO: Avatar = "([^"]+)"/.exec(fonte);
    expect(padrao![1]).toBe(AVATAR_PADRAO);
  });
});

/**
 * A COLEÇÃO DEPOIS DA TROCA — capivara fora, unicórnio dentro, macaco de volta.
 *
 * O critério da remoção não foi o nome e sim a POSIÇÃO: o avatar imediatamente à esquerda do sapo
 * no seletor, que desenha esta lista na ordem em que ela está escrita. Era a capivara, e ela
 * parecia um mico porque capivara não tem emoji no Unicode: o marcador provisório era 🦫, o
 * castor, que ao lado do 🐵 do macaco lia-se como um segundo primata menor.
 */
describe("a coleção depois da troca", () => {
  // 14/12/2026 (Royal): o tripwire continua — onze BICHOS, com os níveis da migração de 01/12 — e ganha o par dele:
  // onze HUMANOS (15/12), cada um no nível da migração nova. AVATARES = 22 (o número também não muda em silêncio).
  it("são exatamente onze, e o número não muda em silêncio; os níveis são os da migração do banco", () => {
    expect(BICHOS).toHaveLength(11);
    expect(new Set(BICHOS).size).toBe(11);
    expect(AVATARES).toHaveLength(22);
    expect(new Set(AVATARES).size).toBe(22);
    const ler = (m: string) => readFileSync(fileURLToPath(new URL(`../../../../supabase/migrations/${m}`, import.meta.url)), "utf8");
    // a migração PUBLICADA (em produção) não muda: raposa, macaco, tucano e unicórnio ainda são 3, 6, 9 e 12 nela
    const sql = ler("20261202120000_avatares.sql");
    const PUBLICADA = { raposa: 3, macaco: 6, tucano: 9, unicornio: 12, "leao-imperial": 20, fenix: 23, dragao: 26 } as const;
    for (const [a, n] of Object.entries(PUBLICADA)) expect(sql).toMatch(new RegExp(`when p_avatar = '${a}'\\s+then\\s+${n}\\b`));
    expect(sql).toContain("when p_avatar in ('leao', 'coruja', 'panda', 'sapo') then  1");
    expect(sql).toContain(`array[${BICHOS.slice(0, 8).map((x) => `'${x}'`).join(", ")},`);
    // a migração da coleção Royal: os OITO bichos regulares livres, os especiais e cada personagem no MESMO nível deste espelho
    const royal = ler("20261214200000_avatares_humanos.sql").replace(/\s+/g, " ");
    for (const a of ["raposa", "macaco", "tucano", "unicornio"]) expect(royal).not.toMatch(new RegExp(`when p_avatar = '${a}' then`));
    for (const a of [...BICHOS, ...HUMANOS].filter((x) => NIVEL_DO_AVATAR[x] > 1)) expect(royal).toMatch(new RegExp(`when p_avatar = '${a}' then ${NIVEL_DO_AVATAR[a]}\\b`));
    expect(royal).toContain(`when p_avatar in (${BICHOS.filter((x) => NIVEL_DO_AVATAR[x] === 1).map((x) => `'${x}'`).join(", ")}) then 1`);
    for (const fora of ["vovo", "conselheira"]) expect(royal.split("$$").filter((_, i) => i % 2 === 1).join(" ")).not.toContain(`'${fora}'`);
    // a porta NOVA lista os 22 na ordem do catálogo; a antiga (do servidor 681bec6) não é tocada
    expect(royal).toContain(`array[${AVATARES.map((x) => `'${x}'`).join(", ")}]`);
    expect(royal, "a porta do servidor antigo não pode mudar nesta migração").not.toContain("avatares_do_jogador(");
  });

  it("o macaco está de volta e a capivara saiu", () => {
    expect(AVATARES as readonly string[]).toContain("macaco");
    expect(AVATARES as readonly string[]).toContain("unicornio");
    expect(AVATARES as readonly string[]).not.toContain("capivara");
  });

  it("o unicórnio fecha os livres (os oito bichos regulares, 15/12/2026)", () => {
    expect(AVATARES.indexOf("unicornio")).toBe(AVATARES_LIVRES.length - 1);
    expect(AVATARES[7]).toBe("unicornio");
  });

  it("o servidor RECUSA a etiqueta aposentada — conjunto fechado é conjunto fechado", () => {
    // A tradução de `capivara` para `unicornio` é do cliente. Aqui, quem manda uma etiqueta que
    // não existe recebe o padrão, como qualquer outro valor desconhecido.
    expect(avatarValido("capivara")).toBe(AVATAR_PADRAO);
    expect(avatarValido("mico")).toBe(AVATAR_PADRAO);
  });

  it("macaco e unicórnio são aceitos normalmente", () => {
    expect(avatarValido("macaco")).toBe("macaco");
    expect(avatarValido("unicornio")).toBe("unicornio");
  });
});

describe("avatar de bot", () => {
  it("qualquer assento recebe um avatar VÁLIDO", () => {
    for (let seat = 0; seat < 8; seat++) {
      expect(AVATARES as readonly string[]).toContain(avatarDeBot(seat));
    }
  });

  it("nunca recebe a etiqueta removida", () => {
    for (let seat = 0; seat < 8; seat++) {
      expect(avatarDeBot(seat)).not.toBe("capivara");
    }
  });

  it("macaco e unicórnio podem ser sorteados como qualquer outro", () => {
    const todos = new Set<string>();
    for (let seat = 0; seat < AVATARES.length; seat++) todos.add(avatarDeBot(seat));
    expect(todos.has("macaco")).toBe(true);
    expect(todos.has("unicornio")).toBe(true);
  });

  it("com a mesa quase cheia, ainda devolve algo válido em vez de repetir por acidente", () => {
    const ocupados = ["leao", "coruja", "raposa", "macaco", "panda", "tucano", "unicornio"];
    const escolhido = avatarDeBot(0, ocupados);
    expect(AVATARES as readonly string[]).toContain(escolhido);
    expect(escolhido).toBe("sapo");
  });
});
