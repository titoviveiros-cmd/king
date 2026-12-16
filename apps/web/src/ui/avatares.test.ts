// AVATARES no cliente — validação, desenho e a memória local da última escolha.
//
// A regra que este arquivo protege: o `localStorage` LEMBRA, não MANDA. O avatar que os outros
// veem é o do estado autoritativo; aqui só mora a conveniência de já vir pré-selecionado.
import { AVATARES_DE_BOT, AVATARES_ESPECIAIS, AVATARES_LIVRES, BICHOS, HUMANOS, NIVEL_DO_AVATAR, avatarLiberado, ehHumano } from "./avatares.js";
import { afterEach, describe, expect, it } from "vitest";
import {
  AVATAR_PADRAO, AVATARES, avatarValido, desenhoDoAvatar,
} from "./avatares.js";

/** Um `localStorage` de mentira, porque estes testes rodam em Node puro. */
function comArmazenamento(inicial: Record<string, string> = {}) {
  const dados = new Map(Object.entries(inicial));
  (globalThis as Record<string, unknown>).localStorage = {
    getItem: (k: string) => dados.get(k) ?? null,
    setItem: (k: string, v: string) => { dados.set(k, v); },
    removeItem: (k: string) => { dados.delete(k); },
  };
  return dados;
}

afterEach(() => { delete (globalThis as Record<string, unknown>).localStorage; });

describe("desenho", () => {
  it("todo avatar da lista tem desenho (arte própria ou glifo) e ROTULO legível — identidade não pode ser só símbolo", () => {
    for (const a of AVATARES) {
      const d = desenhoDoAvatar(a);
      expect((d.arte ?? d.glifo).length).toBeGreaterThan(0);
      expect(d.rotulo.length).toBeGreaterThan(0);
    }
  });

  it("os onze são distinguíveis entre si", () => {
    expect(new Set(AVATARES.map((a) => desenhoDoAvatar(a).arte ?? desenhoDoAvatar(a).glifo)).size).toBe(AVATARES.length);
    expect(new Set(AVATARES.map((a) => desenhoDoAvatar(a).rotulo)).size).toBe(AVATARES.length);
  });

  // 14/12/2026 (Royal): os onze viraram BICHOS, e AVATARES = bichos + personagens. A ordem dos onze continua conferida.
  it("a coleção oficial (01/12/2026): onze, quatro livres primeiro, depois os sete por nível; com Sapo e sem Tigre", () => {
    expect([...BICHOS]).toEqual(
      ["leao", "coruja", "panda", "sapo", "raposa", "macaco", "tucano", "unicornio", "leao-imperial", "fenix", "dragao"],
    );
    expect(AVATARES.slice(0, 11)).toEqual([...BICHOS]);
    expect(AVATARES as readonly string[]).toContain("sapo");
    expect(AVATARES as readonly string[]).not.toContain("tigre");
  });

  it("cada bicho tem PERSONA — é o que orienta o brief de arte", () => {
    for (const a of AVATARES) expect(desenhoDoAvatar(a).persona).toMatch(/\S/);
    expect(new Set(AVATARES.map((a) => desenhoDoAvatar(a).persona)).size).toBe(AVATARES.length);
    expect(desenhoDoAvatar("sapo").persona).toBe("O Malandro");
  });

  it("o desenho provisório se declara provisório onde o emoji não é o bicho", () => {
    // tucano não existe em Unicode: fica com o substituto mais próximo, marcado como tal.
    expect(desenhoDoAvatar("tucano").aproximado).toBe(true);
    expect(desenhoDoAvatar("sapo").aproximado).toBeUndefined();
  });

  it("etiqueta desconhecida cai no padrão em vez de desenhar buraco", () => {
    for (const lixo of ["", "tigre", "leaoX", "<script>", undefined]) {
      expect(desenhoDoAvatar(lixo)).toEqual(desenhoDoAvatar(AVATAR_PADRAO));
    }
  });

  it("avatarValido espelha a regra do servidor", () => {
    for (const a of AVATARES) expect(avatarValido(a)).toBe(a);
    for (const lixo of ["", "LEAO", "tigre", 3, null, undefined, {}]) expect(avatarValido(lixo)).toBe(AVATAR_PADRAO);
  });
});

/**
 * ══ AQUI FICAVAM OS TESTES DA MEMÓRIA LOCAL ══
 *
 * `lembrarAvatar`/`avatarLembrado` gravavam a última escolha e a Home a devolvia pré-selecionada.
 * A regra de produto mudou: a escolha vale para o fluxo atual e morre ao voltar para a Home, para
 * que nenhum bicho apareça marcado como se a pessoa o tivesse escolhido. Sem leitura, a escrita
 * não servia a ninguém — as duas saíram, e os testes delas com elas.
 *
 * O que restou desta família está em `home.test.tsx`: que nada nasce escolhido e que nenhuma ação
 * segue sem identidade.
 */
/**
 * A TROCA DO MACACO PELO UNICÓRNIO, sem deixar ninguém para trás.
 *
 * Trocar uma etiqueta de conjunto fechado tem um custo escondido: quem já escolheu a antiga tem
 * ela guardada no aparelho. Descartar em silêncio joga a pessoa no padrão sem explicação, e ela
 * reabre o jogo achando que perdeu a escolha.
 */
describe("a coleção final: onze, com o Macaco, o Unicórnio e os três especiais", () => {
  /**
   * TRIPWIRE. A coleção é fechada em OITO, e o número não pode mudar em silêncio: cada avatar a
   * mais é arte a mais no brief, uma linha a mais no seletor e um caso a mais no servidor.
   */
  it("são exatamente onze: 8 livres e 3 especiais por nível (decisão definitiva do titular, 15/12/2026)", () => {
    expect(BICHOS).toHaveLength(11);
    const REGULARES = ["leao", "coruja", "panda", "sapo", "raposa", "macaco", "tucano", "unicornio"];
    expect(AVATARES_LIVRES.filter((a) => !ehHumano(a))).toEqual(REGULARES);
    // os livres são os OITO bichos regulares, e só eles: nenhum especial, nenhum personagem Royal
    expect(AVATARES_LIVRES).toEqual(REGULARES);
    expect(AVATARES.filter((a) => NIVEL_DO_AVATAR[a] > 1)).toHaveLength(14);
    expect(BICHOS.filter((a) => NIVEL_DO_AVATAR[a] > 1).map((a) => [a, NIVEL_DO_AVATAR[a]])).toEqual([
      ["leao-imperial", 20], ["fenix", 23], ["dragao", 26],
    ]);
    expect(HUMANOS.map((a) => [a, NIVEL_DO_AVATAR[a]])).toEqual([
      ["escudeira", 2], ["aprendiz", 3], ["princesa", 5], ["bobo", 6], ["principe", 8], ["duquesa", 9],
      ["valete", 12], ["mestre", 15], ["rainha", 18], ["rei", 21], ["imperador", 30],
    ]);
    expect(AVATARES_ESPECIAIS).toEqual(["leao-imperial", "fenix", "dragao"]);
    expect(AVATARES_DE_BOT).toHaveLength(8);
    expect(AVATARES_DE_BOT.some((a) => AVATARES_ESPECIAIS.includes(a))).toBe(false);
  });

  it("os ESPECIAIS têm ilustração PRÓPRIA (SVG, sem emoji nem imagem externa) e raridade crescente", () => {
    expect(AVATARES_ESPECIAIS.map((a) => desenhoDoAvatar(a).raridade)).toEqual(["epico", "lendario", "supremo"]);
    for (const a of AVATARES_ESPECIAIS) {
      const d = desenhoDoAvatar(a);
      expect(d.glifo).toBe("");
      expect(d.arte).toMatch(/^data:image\/svg\+xml,/);
      const svg = decodeURIComponent(d.arte!.slice("data:image/svg+xml,".length));
      expect(svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 64 64">/);
      expect(svg).not.toMatch(/<image|<text|href=|<script|@import|url\(http/i);
      expect(svg).not.toMatch(/[\u{1F300}-\u{1FAFF}]/u);
    }
    expect(NIVEL_DO_AVATAR["leao-imperial"]).toBeLessThan(NIVEL_DO_AVATAR.fenix);
    expect(NIVEL_DO_AVATAR.fenix).toBeLessThan(NIVEL_DO_AVATAR.dragao);
  });

  it("sem nível verificável, só os oito livres; com nível, até ele, e nunca além", () => {
    expect(AVATARES.filter((a) => avatarLiberado(a, null))).toEqual([...AVATARES_LIVRES]);
    expect(AVATARES.filter((a) => avatarLiberado(a, 1))).toEqual([...AVATARES_LIVRES]);
    expect(AVATARES.filter((a) => avatarLiberado(a, 2))).toEqual([...AVATARES_LIVRES, "escudeira"]);
    expect(AVATARES.filter((a) => avatarLiberado(a, 3))).toEqual(["leao", "coruja", "panda", "sapo", "raposa", "macaco", "tucano", "unicornio", "escudeira", "aprendiz"]);
    expect(AVATARES.filter((a) => avatarLiberado(a, 4))).toEqual(AVATARES.filter((a) => avatarLiberado(a, 3)));
    // 16/12/2026 (decisão do titular): o Imperador libera no 30; o Dragão continua no 26
    expect(AVATARES.filter((a) => avatarLiberado(a, 25))).not.toContain("imperador");
    expect(AVATARES.filter((a) => avatarLiberado(a, 25))).not.toContain("dragao");
    expect(AVATARES.filter((a) => avatarLiberado(a, 26))).toContain("dragao");
    expect(AVATARES.filter((a) => avatarLiberado(a, 26))).not.toContain("imperador");
    expect(AVATARES.filter((a) => avatarLiberado(a, 26))).toHaveLength(21);
    expect(AVATARES.filter((a) => avatarLiberado(a, 29))).not.toContain("imperador");
    expect(AVATARES.filter((a) => avatarLiberado(a, 29))).toHaveLength(21);
    expect(AVATARES.filter((a) => avatarLiberado(a, 30))).toContain("imperador");
    expect(AVATARES.filter((a) => avatarLiberado(a, 30))).toHaveLength(22);
    expect(AVATARES.filter((a) => avatarLiberado(a, 31))).toHaveLength(22);
    // nada acima do nível 1 abre no nível 1 — especial ou personagem; os oito regulares abrem sem nível nenhum
    for (const a of ["leao-imperial", "fenix", "dragao", ...HUMANOS] as const) expect(avatarLiberado(a, 1), a).toBe(false);
    for (const a of ["raposa", "macaco", "tucano", "unicornio"] as const) expect(avatarLiberado(a, null), a).toBe(true);
  });

  it("os IDs são únicos, e os rótulos também", () => {
    expect(new Set(AVATARES).size).toBe(AVATARES.length);
    const rotulos = AVATARES.map((id) => desenhoDoAvatar(id).rotulo);
    expect(new Set(rotulos).size).toBe(rotulos.length);
  });

  it("o MACACO está na coleção — ele nunca foi o problema", () => {
    expect(AVATARES as readonly string[]).toContain("macaco");
    expect(desenhoDoAvatar("macaco").rotulo).toBe("Macaco");
  });

  it("o UNICÓRNIO entrou, com desenho, rótulo e persona como os outros sete", () => {
    const d = desenhoDoAvatar("unicornio");
    expect(AVATARES as readonly string[]).toContain("unicornio");
    expect(d.rotulo).toBe("Unicórnio");
    expect(d.glifo.length).toBeGreaterThan(0);
    expect(d.persona.length).toBeGreaterThan(0);
    // Tem glifo próprio no Unicode: não é aproximação, e por isso não se confunde com ninguém.
    expect(d.aproximado).toBeUndefined();
  });

  it("o SAPO fecha os livres, e o Unicórnio fecha os desbloqueáveis comuns, antes dos especiais", () => {
    expect(AVATARES[3]).toBe("sapo");
    expect(AVATARES[7]).toBe("unicornio");
  });

  it("a CAPIVARA saiu da coleção visível", () => {
    // Era ela quem ocupava o lugar à esquerda do Sapo, com 🦫 (castor) por não ter emoji próprio.
    // Ao lado do 🐵 do macaco, o placeholder criava dois primatas pequenos na mesma fileira.
    expect(AVATARES as readonly string[]).not.toContain("capivara");
  });
});

describe("migração das etiquetas aposentadas", () => {
  it("quem tinha a CAPIVARA reencontra o Unicórnio", () => {
    expect(avatarValido("capivara")).toBe("unicornio");
  });

  it("o apelido `mico` também cai no Unicórnio", () => {
    expect(avatarValido("mico")).toBe("unicornio");
  });

  it("MACACO CONTINUA MACACO — nunca vira Unicórnio", () => {
    // É a asserção central desta rodada: a versão anterior migrava o macaco por engano.
    expect(avatarValido("macaco")).toBe("macaco");
    expect(avatarValido("macaco")).not.toBe("unicornio");
  });

  it("todo avatar da coleção é devolvido intacto, sem passar pelo mapa de aposentados", () => {
    for (const id of AVATARES) expect(avatarValido(id)).toBe(id);
  });

  it("etiqueta que nunca existiu continua caindo no padrão", () => {
    expect(avatarValido("tigre")).toBe(AVATAR_PADRAO);
    expect(avatarValido(42)).toBe(AVATAR_PADRAO);
    expect(avatarValido(undefined)).toBe(AVATAR_PADRAO);
  });

  it("persistência antiga não quebra a leitura, seja qual for o valor guardado", () => {
    for (const guardado of ["capivara", "mico", "macaco", "lixo", ""]) {
      comArmazenamento({ "king:avatar": guardado });
    }
  });
});
