/**
 * A HOME — a parte que virou identidade.
 *
 * Render estático (Node puro, sem jsdom): o que dá para afirmar por render é o que aparece antes
 * de qualquer clique. O painel de amigos abre por estado interno, então a ORDEM da entrada e a
 * passagem do avatar adiante são conferidas na fonte — é pouco, mas pega exatamente a regressão
 * que interessa: alguém remover o argumento e nada quebrar.
 */
import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { parse, type HTMLElement } from "node-html-parser";
import { AVISO_DE_LINK_INVALIDO, Home, preparoDoConvite, REGRA_AMIGOS, REGRA_SOLO, type OnlineDaHome } from "./Home.js";
import { AVATAR_PADRAO, AVATARES, desenhoDoAvatar } from "./avatares.js";

const noop = () => {};
const FONTE = readFileSync(new URL("./Home.tsx", import.meta.url), "utf8");

function render(online?: Partial<OnlineDaHome>): HTMLElement {
  const props: OnlineDaHome | undefined = online && {
    indisponivel: null, podeVoltar: false, onCriar: noop, onEntrar: noop, onVoltar: noop, ...online,
  };
  return parse(renderToStaticMarkup(<Home onStart={noop} onOpenAudio={noop} online={props} />));
}

describe("a Home antes do painel abrir", () => {
  it("build local não ganhou nada: sem convite, sem seletor", () => {
    const root = render();
    expect(root.text).not.toContain("Jogar com amigos");
    expect(root.querySelectorAll(".hm-avatares")).toHaveLength(0);
  });

  it("com multiplayer o convite existe, e o seletor só vem quando o painel abre", () => {
    const root = render({});
    expect(root.text).toContain("Jogar com amigos");
    expect(root.querySelectorAll(".hm-online")).toHaveLength(0);
    expect(root.querySelectorAll(".hm-avatares")).toHaveLength(0);
  });
});

/**
 * O AVATAR NÃO VEM ESCOLHIDO, E É PEDIDO QUANDO FAZ FALTA.
 *
 * A Home abria com o último avatar já marcado, lido do `localStorage`. Parecia conveniência; na
 * prática o jogo escolhia por quem chegava, e criar uma sala levava essa decisão silenciosa junto.
 * Agora nasce `null`, e as ações que precisam de identidade abrem o seletor antes de seguir.
 */
describe("o fluxo de entrada", () => {
  it("nenhum avatar nasce escolhido", () => {
    expect(FONTE).toContain("useState<Avatar | null>(null)");
    expect(FONTE, "a pré-seleção por localStorage voltou").not.toContain("avatarLembrado");
  });

  it("nada de avatar é gravado nem lido do armazenamento local", () => {
    // Só a parte EXECUTÁVEL: os comentários citam `localStorage` de propósito, para explicar por
    // que ele saiu. Um teste que lesse a prosa junto proibiria contar a própria história.
    const codigo = FONTE.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    expect(codigo).not.toContain("lembrarAvatar");
    expect(codigo).not.toContain("localStorage");
  });

  it("as três portas passam pelo pedido de avatar antes de seguir", () => {
    // Jogar solo, criar sala e entrar numa sala: todas precisam de identidade, e nenhuma
    // continua sem ela. `comAvatar` é o único caminho.
    expect(FONTE).toContain("comAvatar(onStart)");
    expect(FONTE).toContain("comAvatarDosAmigos((a) => online.onCriar(nome, a))");
    expect(FONTE).toContain("comAvatarDosAmigos((a) => online.onEntrar(codigo, nome, a))");
    // com amigos, o mesmo caminho, já sabendo a escolha deste fluxo; as outras modalidades não a recebem
    expect(FONTE).toContain("comAvatar(acao, online?.avatarEscolhido ?? avatar)");
    expect(FONTE.match(/avatarEscolhido/g), "declarada e usada só no fluxo de amigos").toHaveLength(2);
  });

  it("a ação pedida continua sozinha depois da escolha", () => {
    // O seletor não é um passo que a pessoa precisa lembrar de cumprir: ele é a primeira metade
    // do que ela já pediu. Se o `acao(id)` sumir, o toque vira um beco sem saída.
    expect(FONTE).toContain("acao(id)");
  });
});

describe("a coleção oferecida", () => {
  // 15/12/2026 (Royal por nível): onze bichos + onze personagens. O tripwire do número continua, com o número novo.
  it("são vinte e dois (onze bichos e onze personagens), e o padrão está entre elas", () => {
    expect(AVATARES).toHaveLength(22);
    expect(AVATARES as readonly string[]).toContain(AVATAR_PADRAO);
  });

  it("cada uma tem rótulo próprio — o seletor não é oito símbolos mudos", () => {
    for (const a of AVATARES) expect(desenhoDoAvatar(a).rotulo).toMatch(/\S/);
    expect(new Set(AVATARES.map((a) => desenhoDoAvatar(a).rotulo)).size).toBe(AVATARES.length);
  });
});

/**
 * O CONVITE POR LINK E A VOLTA DE UMA ENTRADA QUE FALHOU. A Home abre o painel pronto — e NUNCA
 * entra sozinha: abrir um link não é sentar numa mesa.
 */
describe("o painel pronto (convite por link ou entrada que falhou)", () => {
  const valor = (root: HTMLElement, i: number) => root.querySelectorAll(".hm-online input")[i]?.getAttribute("value") ?? "";
  const entrar = (root: HTMLElement) => root.querySelectorAll(".hm-online button").find((b) => b.text.trim() === "Entrar na sala");

  it("convite válido: painel aberto, código preenchido, Entrar habilitado — e ninguém entrou", () => {
    let entradas = 0;
    const root = render({ preparo: { codigo: "0315" }, onEntrar: () => { entradas++; } });
    expect(root.querySelectorAll(".hm-online")).toHaveLength(1);
    expect(valor(root, 1)).toBe("0315");
    expect(entrar(root)!.hasAttribute("disabled")).toBe(false);
    expect(root.querySelectorAll(".hm-aviso-convite")).toHaveLength(0);
    expect(entradas).toBe(0);
  });

  it("link inválido: painel aberto, aviso curto, código vazio e Entrar desabilitado", () => {
    const root = render({ preparo: preparoDoConvite({ invalido: true }) });
    expect(root.querySelector(".hm-aviso-convite")!.text).toBe(AVISO_DE_LINK_INVALIDO);
    expect(valor(root, 1)).toBe("");
    expect(entrar(root)!.hasAttribute("disabled")).toBe(true);
  });

  it("volta de uma entrada que falhou: apelido e código mantidos, motivo escrito", () => {
    const root = render({ preparo: { codigo: "0315", nick: "Raiza", aviso: "Essa sala já tem quatro jogadores." } });
    expect(valor(root, 0)).toBe("Raiza");
    expect(valor(root, 1)).toBe("0315");
    expect(root.querySelector(".hm-aviso-convite")!.text).toBe("Essa sala já tem quatro jogadores.");
  });

  it("sem preparo, a Home de sempre: painel fechado", () => {
    expect(render({ preparo: null }).querySelectorAll(".hm-online")).toHaveLength(0);
    expect(preparoDoConvite(null)).toBeNull();
    expect(preparoDoConvite({ codigo: "0315" })).toEqual({ codigo: "0315" });
  });

  it("entrar SÓ por um gesto: a única chamada a onEntrar está no envio do formulário (o botão ou o Enter, com o código completo)", () => {
    const codigo = FONTE.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    expect(codigo.match(/online\.onEntrar\(/g)).toHaveLength(1);
    expect(codigo).toMatch(/onSubmit=\{\(ev\) => \{\s*ev\.preventDefault\(\);\s*sfxTap\(\);\s*entrarEmSala\(\(\) => comAvatarDosAmigos\(\(a\) => online\.onEntrar\(codigo, nome, a\)\), codigo\);\s*\}\}/);
    expect(codigo).toMatch(/type="submit"\s*className="btn gold wide"\s*disabled=\{codigo\.length < TAMANHO_CODIGO\}/);
    expect(codigo).not.toMatch(/requestSubmit|\.submit\(/); // o convite preenche e foca; nunca envia
    // a troca de sala só roda a entrada guardada quando a pessoa toca em "Ir para outra sala"
    expect(codigo.match(/\bir\(\)/g)).toHaveLength(1);
    expect(codigo).toContain('rotulo: "Ir para outra sala", tom: "ghost", onClick: () => { const ir = trocandoDeSala; setTrocandoDeSala(null); ir(); }');
  });
});

/**
 * QUANTOS JOGADORES CADA MODALIDADE PEDE. O rodapé dizia "1 jogador + 3 bots" com o painel
 * "Jogar com amigos" aberto — e a sala multiplayer exige 2 humanos. Um texto por estado, nunca os dois.
 * (Abrir e fechar o painel por clique é conferido no navegador: tests/rodapeDaHome.spec.ts.)
 */
describe("a regra de jogadores na Home", () => {
  const rodape = (root: HTMLElement) => root.querySelector(".foot")!.text.replace(/\s+/g, " ").trim();
  const regra = (root: HTMLElement) => root.querySelectorAll(".hm-regra").map((p) => p.text);

  it("os textos são os combinados", () => {
    expect(REGRA_SOLO).toBe("1 jogador + 3 bots · 10 mãos");
    expect(REGRA_AMIGOS).toBe("Mínimo de 2 jogadores humanos · bots completam a mesa · 10 mãos");
  });

  it("modo solo (painel fechado): o rodapé fala do Jogar agora, com a Privacidade", () => {
    for (const root of [render(), render({})]) {
      expect(rodape(root)).toBe(`${REGRA_SOLO} · Privacidade`);
      expect(root.querySelector(".foot .hm-privacidade")!.getAttribute("href")).toBe("/privacidade.html");
      expect(regra(root)).toEqual([]);
    }
  });

  it("painel de amigos aberto: a regra dos 2 humanos no topo do painel, e o rodapé não diz 1 + 3 bots", () => {
    const root = render({ preparo: { codigo: "" } });
    expect(regra(root)).toEqual([REGRA_AMIGOS]);
    // é a primeira coisa do painel — à vista assim que ele abre, mesmo nas telas baixas
    expect(root.querySelector(".hm-online")!.firstElementChild!.classList.contains("hm-regra")).toBe(true);
    expect(rodape(root)).toBe("Privacidade");
    expect(root.text).not.toContain("3 bots");
    expect(root.text.split(REGRA_AMIGOS)).toHaveLength(2); // uma vez só
  });

  it("entrada por link de convite: o mesmo texto correto", () => {
    for (const preparo of [{ codigo: "0315" }, preparoDoConvite({ invalido: true })!]) {
      const root = render({ preparo });
      expect(regra(root)).toEqual([REGRA_AMIGOS]);
      expect(rodape(root)).toBe("Privacidade");
      expect(root.text).not.toContain("3 bots");
    }
  });

  it("servidor indisponível com o painel aberto: nada de 1 + 3 bots no rodapé", () => {
    const root = render({ preparo: { codigo: "" }, indisponivel: "Multiplayer indisponível agora." });
    expect(rodape(root)).toBe("Privacidade");
    expect(root.text).not.toContain("3 bots");
  });

  it("fechar o painel devolve o texto do Jogar agora: o rodapé depende só do painel aberto", () => {
    expect(FONTE).toContain("{!(online && painel) && <>{REGRA_SOLO} ·{\" \"}</>}");
    expect(FONTE).toContain("setPainel((v) => !v)");
  });
});
