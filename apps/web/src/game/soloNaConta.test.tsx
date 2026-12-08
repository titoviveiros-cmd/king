/**
 * O INDIVIDUAL VALENDO XP NA CONTA (08/12/2026) — o lado do cliente.
 *
 * O cliente só PEDE (`solo: true` na criação) e mostra o que o servidor disser: a escolha aparece só quando o caminho
 * da conta pode dar certo, a sala que não volta marcada como solo é abandonada (servidor anterior), e cada recusa
 * vira uma frase curta que leva de volta ao jogo neste aparelho. Nenhum XP é calculado nem enviado daqui.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { parse } from "node-html-parser";
import { AVISO_SOLO_INDISPONIVEL, oferecerSoloNaConta, ROTULO_NA_CONTA, ROTULO_NO_APARELHO, type CondicoesDoSoloNaConta } from "./soloNaConta.js";
import { confirmarSalaSolo, opcoesDeEntrada, PRAZO_DA_CONFIRMACAO_SOLO_MS, SOLO_INDISPONIVEL, type AbridorDeSessao, type Pedido, type SessaoKing } from "../net/clienteKing.js";
import { mensagemDeFalha, useKingOnline } from "./useKingOnline.js";
import { mensagemDoTorneio } from "../torneio/online/sessao.js";
import { lerEstadoDoTorneio } from "../torneio/online/estado.js";
import { montarHook, prepararAmbienteDeHook } from "./rodarHook.js";
import { Home, type OnlineDaHome } from "../ui/Home.js";

const ler = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const erroCom = (code: number, msg = "recusa") => Object.assign(new Error(msg), { code });

describe("a escolha só aparece quando a conta pode receber o XP", () => {
  const tudo: CondicoesDoSoloNaConta = {
    servidor: true, identidade: true, online: true, conta: "google", sessaoGuardada: true, recusadoNestaExecucao: false,
  };
  it("conta vinculada (Google/Apple) com servidor, identidade e rede: oferece", () => {
    expect(oferecerSoloNaConta(tudo)).toBe(true);
    expect(oferecerSoloNaConta({ ...tudo, conta: "apple", sessaoGuardada: false })).toBe(true);
  });
  it("convidado só com sessão já guardada neste aparelho (nunca cria conta por causa da escolha)", () => {
    expect(oferecerSoloNaConta({ ...tudo, conta: "guest", sessaoGuardada: true })).toBe(true);
    expect(oferecerSoloNaConta({ ...tudo, conta: "guest", sessaoGuardada: false })).toBe(false);
  });
  it("vínculo Google/Apple desligado (conta ausente, como em produção hoje): vale a sessão guardada, igual ao convidado", () => {
    expect(oferecerSoloNaConta({ ...tudo, conta: null, sessaoGuardada: true })).toBe(true);
    expect(oferecerSoloNaConta({ ...tudo, conta: undefined, sessaoGuardada: true })).toBe(true);
    expect(oferecerSoloNaConta({ ...tudo, conta: null, sessaoGuardada: false })).toBe(false);
    expect(oferecerSoloNaConta({ ...tudo, conta: null, sessaoGuardada: true, identidade: false })).toBe(false);
  });
  it("sem rede, sem servidor, sem identidade, conta processando/erro/ausente ou recusado: só o local, nunca bloqueia", () => {
    expect(oferecerSoloNaConta({ ...tudo, online: false })).toBe(false);
    expect(oferecerSoloNaConta({ ...tudo, servidor: false })).toBe(false);
    expect(oferecerSoloNaConta({ ...tudo, identidade: false })).toBe(false);
    expect(oferecerSoloNaConta({ ...tudo, conta: "processando" })).toBe(false);
    expect(oferecerSoloNaConta({ ...tudo, conta: "erro" })).toBe(false);
    expect(oferecerSoloNaConta({ ...tudo, conta: null, sessaoGuardada: false })).toBe(false);
    expect(oferecerSoloNaConta({ ...tudo, conta: undefined, sessaoGuardada: false })).toBe(false);
    expect(oferecerSoloNaConta({ ...tudo, recusadoNestaExecucao: true })).toBe(false);
  });
});

describe("o pedido: só `solo: true`, e nada de XP ou placar", () => {
  it("criação solo leva `solo: true`; a comum continua com as MESMAS opções de sempre (sem a chave)", () => {
    const solo = opcoesDeEntrada({ nick: "Ana", avatar: "leao", solo: true }, "tok");
    expect(solo).toMatchObject({ solo: true, accessToken: "tok", nick: "Ana", avatar: "leao" });
    const comum = opcoesDeEntrada({ nick: "Ana", avatar: "leao" }, "tok");
    expect("solo" in comum).toBe(false);
    // nenhuma opção de pontuação, XP ou resultado viaja do cliente
    expect(Object.keys(solo).sort()).toEqual(["accessToken", "avatar", "nick", "protocolVersion", "recursos", "solo"]);
  });

  it("o caminho na conta nunca toca o XP local (e o XP local nunca vai para a conta)", () => {
    for (const arq of ["./soloNaConta.ts", "../net/clienteKing.ts", "../ModoOnline.tsx", "../torneio/online/sessao.ts"]) {
      expect(ler(arq), arq).not.toMatch(/xpLocal/);
    }
  });
});

describe("confirmarSalaSolo — servidor anterior ao solo não vira lobby esperando amigos", () => {
  afterEach(() => { vi.useRealTimers(); });
  function sala(estado: unknown) {
    const ouvintes: ((s: unknown) => void)[] = [];
    const saidas: unknown[] = [];
    return {
      state: estado, saidas, ouvintes,
      onStateChange: (fn: (s: unknown) => void) => { ouvintes.push(fn); },
      leave: (c?: boolean) => { saidas.push(c); },
      mudar(s: unknown) { this.state = s; ouvintes.forEach((f) => f(s)); },
    };
  }
  it("estado já marcado como solo: passa na hora, sem sair", async () => {
    const s = sala({ solo: true });
    await expect(confirmarSalaSolo(s)).resolves.toBeUndefined();
    expect(s.saidas).toEqual([]);
  });
  it("o primeiro estado chega depois com `solo: true`: passa", async () => {
    const s = sala({});
    const p = confirmarSalaSolo(s, 1_000);
    s.mudar({ solo: false });
    s.mudar({ solo: true });
    await expect(p).resolves.toBeUndefined();
    expect(s.saidas).toEqual([]);
  });
  it("sem `solo: true` no prazo (servidor anterior): SAI da sala e falha com 4017 → a frase curta", async () => {
    vi.useFakeTimers();
    const s = sala({ status: "lobby" });
    const p = confirmarSalaSolo(s);
    s.mudar({ status: "lobby", seats: [] });
    vi.advanceTimersByTime(PRAZO_DA_CONFIRMACAO_SOLO_MS);
    const e = await p.catch((x: unknown) => x);
    expect((e as { code: number }).code).toBe(SOLO_INDISPONIVEL);
    expect(s.saidas).toEqual([true]);
    expect(mensagemDeFalha(e)).toBe(AVISO_SOLO_INDISPONIVEL);
    s.mudar({ solo: true }); // tarde demais: nada muda
    expect(s.saidas).toEqual([true]);
  });
});

describe("as recusas do servidor viram frases curtas (sala e torneio)", () => {
  it("4017 desligado · 4018 outra solo da conta aberta · 4019 sala privada de outra conta", () => {
    expect(mensagemDeFalha(erroCom(4017))).toBe(AVISO_SOLO_INDISPONIVEL);
    expect(mensagemDeFalha(erroCom(4018))).toMatch(/já tem uma partida individual aberta/);
    expect(mensagemDeFalha(erroCom(4019))).toMatch(/só quem a criou/);
    expect(mensagemDoTorneio(erroCom(4017))).toBe(AVISO_SOLO_INDISPONIVEL);
    expect(mensagemDoTorneio(erroCom(4018))).toMatch(/já tem uma partida individual aberta/);
    expect(mensagemDoTorneio(erroCom(4019))).toMatch(/só quem o criou/);
    // as frases de sempre continuam as de sempre
    expect(mensagemDeFalha(erroCom(4002))).toBe("Essa sala já tem quatro jogadores.");
    expect(mensagemDoTorneio(erroCom(4012))).toMatch(/outro torneio/);
  });
  it("o estado do torneio solo é lido; o comum continua sem a chave", () => {
    const base = { codigo: "1", formato: "mini16", status: "andamento", participantes: [], mesas: [] };
    expect(lerEstadoDoTorneio({ ...base, solo: true })?.solo).toBe(true);
    expect("solo" in lerEstadoDoTorneio(base)!).toBe(false);
    expect("solo" in lerEstadoDoTorneio({ ...base, solo: false })!).toBe(false);
  });
});

describe("useKingOnline: a criação solo pede `solo` e a recusa volta para a Home", () => {
  class Armazenamento {
    dados = new Map<string, string>();
    getItem(k: string) { return this.dados.get(k) ?? null; }
    setItem(k: string, v: string) { this.dados.set(k, String(v)); }
    removeItem(k: string) { this.dados.delete(k); }
  }
  let desfazer = () => {};
  beforeEach(() => {
    (globalThis as { localStorage?: unknown }).localStorage = new Armazenamento();
    desfazer = prepararAmbienteDeHook();
    Object.assign((globalThis as unknown as { window: object }).window, {
      setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout,
      setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval,
      addEventListener() {}, removeEventListener() {},
      location: { hostname: "localhost", protocol: "http:" },
    });
  });
  afterEach(() => { desfazer(); delete (globalThis as { localStorage?: unknown }).localStorage; });

  it("criarSala(..., true) leva `solo: true`; sem o terceiro argumento, o pedido é o de sempre", async () => {
    const pedidos: Pedido[] = [];
    const abrir: AbridorDeSessao = async (p) => { pedidos.push(p); throw erroCom(4018); };
    const h = await montarHook(() => useKingOnline(abrir), null);
    h.atual.criarSala("Ana", "leao", true);
    for (let i = 0; i < 6; i++) await h.deixarPassar();
    expect(pedidos[0]).toEqual({ tipo: "criar", nick: "Ana", avatar: "leao", solo: true });
    expect(h.atual.conexao).toBe("erro");
    expect(h.atual.erro).toMatch(/já tem uma partida individual aberta/);
    expect(h.atual.screen).toBe("home");
    h.atual.criarSala("Ana", "leao");
    for (let i = 0; i < 6; i++) await h.deixarPassar();
    expect(pedidos[1]).toEqual({ tipo: "criar", nick: "Ana", avatar: "leao" });
  });

  it("a sessão solo aberta segue o mesmo caminho da sala comum (sem nada novo no cliente)", async () => {
    const s = {
      roomCode: "ABCD", ao: () => () => {}, aoMudarEstado: () => {}, aoErro: () => {}, aoCair: () => {}, aoVoltar: () => {}, aoSair: () => {},
      enviar: () => {}, sair: () => {}, ausentar: async () => null, abandonar: async () => true, credencial: () => null,
      estado: () => ({ status: "playing", seats: [] }),
    } as unknown as SessaoKing;
    const h = await montarHook(() => useKingOnline(async () => s), null);
    h.atual.criarSala("Ana", "leao", true);
    for (let i = 0; i < 6; i++) await h.deixarPassar();
    expect(h.atual.conexao).toBe("conectado");
  });
});

describe("a Home: a pergunta, a frase da recusa e o local de sempre", () => {
  const noop = () => {};
  const online = (preparo: OnlineDaHome["preparo"]): OnlineDaHome => ({ indisponivel: null, podeVoltar: false, onCriar: noop, onEntrar: noop, onVoltar: noop, preparo });
  const FONTE = ler("../ui/Home.tsx");

  it("a recusa do solo aparece junto da fileira principal, SEM abrir o painel dos amigos", () => {
    const root = parse(renderToStaticMarkup(<Home onStart={noop} onOpenAudio={noop} online={online({ avisoDoSolo: AVISO_SOLO_INDISPONIVEL })} />));
    expect(root.querySelector(".hm-aviso-solo")?.text).toBe(AVISO_SOLO_INDISPONIVEL);
    expect(root.querySelectorAll(".hm-online")).toHaveLength(0);
  });
  it("um preparo dos amigos continua abrindo o painel (nada mudou para eles)", () => {
    const root = parse(renderToStaticMarkup(<Home onStart={noop} onOpenAudio={noop} online={online({ codigo: "0315" })} />));
    expect(root.querySelectorAll(".hm-online").length).toBeGreaterThan(0);
    expect(root.querySelectorAll(".hm-aviso-solo")).toHaveLength(0);
  });
  it("com a escolha disponível nada muda antes do toque (a pergunta só abre no 'Jogar')", () => {
    const naConta = { disponivel: () => true, individual: noop, torneio: noop };
    const html = renderToStaticMarkup(<Home onStart={noop} onOpenAudio={noop} naConta={naConta} />);
    expect(html).not.toContain(ROTULO_NA_CONTA);
    expect(html).toContain("Jogar agora");
  });
  it("a pergunta: na conta pede o avatar e segue; neste aparelho passa pela proteção do jogo salvo; sem rede, direto no local", () => {
    expect(FONTE).toContain("if (naContaDe(m) && naConta!.disponivel()) setEscolhendoOnde(m);");
    expect(FONTE).toContain("else jogarNoAparelho(m);");
    expect(FONTE).toContain("comAvatar((a) => ir(nome, a))");
    expect(FONTE).toContain("const jogarNoAparelho = (m: Modalidade) => { if (salvo[m]) setSubstituindo(m); else comecar[m](); };");
    expect(ROTULO_NA_CONTA).toBe("Valendo XP na conta");
    expect(ROTULO_NO_APARELHO).toBe("Neste aparelho");
  });
});
