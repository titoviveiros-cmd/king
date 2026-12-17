/**
 * A PORTA DO MINI-TORNEIO SOLO (D1 do Android, 30/11/2026): a conta tem de ser conhecida antes da mesa.
 *
 * Render estático (Node puro, como o resto da suíte) para as telas e a decisão; o fluxo com clique, a
 * espera de verdade, o "Pausar" e o aviso no meio da partida estão em `tests/contaDoTorneio.spec.ts`
 * (app buildado). Na fonte, as garantias que um render não alcança.
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { CONTA_DESCONHECIDA } from "../game/donoDosSaves.js";
import { MARCADOR_DE_SESSAO } from "../auth/sessaoNativa.js";
import { criarTorneio } from "./orquestrador.js";
import { CHAVE_DO_TORNEIO, gravarTorneio } from "./persistencia.js";
import {
  AVISO_DE_JA_HA_SALVO, AVISO_DE_SALVO_FICA_GUARDADO, AVISO_DE_TORNEIO_NAO_SALVO, MOTIVO_DA_ESPERA, TITULO_DA_ESPERA,
  TelaDeEspera, TelaJaHaSalvo, TelaSemConta, decidirDaConta, jaHaTorneioSalvo,
} from "./PortaDaConta.js";
import { ConfirmarSaida, AVISO_DE_PAUSA_NAO_SALVA_NO_TORNEIO, EXPLICACAO_SEM_SALVAR } from "./ConfirmarSaida.js";
import { AVISO_DE_SAVE_AUTOMATICO_FALHOU, AvisoDeSave } from "./AvisoDeSave.js";

const A = "11111111-1111-4111-8111-111111111111";
const noop = () => {};
const sem = () => false;
const com = () => true;

describe("a decisão depois de identificar a conta", () => {
  it("conta conhecida e nada salvo: libera, com a conta e sem 'sem salvar'", () => {
    expect(decidirDaConta({ tipo: "pronta", dono: A }, false, true, sem)).toEqual({ t: "liberado", dono: A, semSalvar: false, continuar: false });
  });

  it("SEM LOGIN (dono nulo): libera com dono nulo — não é conta desconhecida e não pede aviso", () => {
    expect(decidirDaConta({ tipo: "pronta", dono: null }, false, false, sem)).toEqual({ t: "liberado", dono: null, semSalvar: false, continuar: false });
  });

  it("conta não identificada: AVISA antes de jogar, com o motivo", () => {
    for (const motivo of ["demorou", "sem-sessao", "erro"] as const) {
      expect(decidirDaConta({ tipo: "indisponivel", motivo }, false, true, sem)).toEqual({ t: "sem-conta", motivo });
    }
  });

  it("conta que apareceu DEPOIS de esperar e já tem um torneio salvo: NADA é substituído (continuar ou voltar)", () => {
    expect(decidirDaConta({ tipo: "pronta", dono: A }, false, true, com)).toEqual({ t: "ja-ha-salvo", dono: A });
  });

  it("conta conhecida DE INÍCIO com torneio salvo: a Home já perguntou, então não pergunta de novo", () => {
    expect(decidirDaConta({ tipo: "pronta", dono: A }, false, false, com).t).toBe("liberado");
  });

  it("quem pediu para CONTINUAR passa direto: o save é o que ele quer abrir", () => {
    expect(decidirDaConta({ tipo: "pronta", dono: A }, true, true, com)).toEqual({ t: "liberado", dono: A, semSalvar: false, continuar: true });
  });
});

describe("há torneio salvo para a conta? (nunca substituir)", () => {
  let dados: Map<string, string>;
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  beforeEach(() => {
    dados = new Map();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: { getItem: (k: string) => dados.get(k) ?? null, setItem: (k: string, v: string) => { dados.set(k, v); }, removeItem: (k: string) => { dados.delete(k); } },
    });
  });
  afterEach(() => {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
    vi.unstubAllEnvs();
  });

  it("vazio = não; íntegro e em andamento = sim; ilegível (ou de versão que não se entende) = sim, é protegido", () => {
    expect(jaHaTorneioSalvo(A)).toBe(false);
    dados.set(`${CHAVE_DO_TORNEIO}:${A}`, "{versão do futuro");
    expect(jaHaTorneioSalvo(A)).toBe(true);
    dados.clear();
    gravarTorneio(criarTorneio("mini16", 3, "leao"), {}, { getItem: (k) => dados.get(`${k}:${A}`) ?? null, setItem: (k, v) => { dados.set(`${k}:${A}`, v); }, removeItem: () => {} });
    expect(jaHaTorneioSalvo(A)).toBe(true);
  });

  it("o save de OUTRA conta ou o sem dono não contam como da conta A", () => {
    dados.set(CHAVE_DO_TORNEIO, "sem-dono");
    dados.set(`${CHAVE_DO_TORNEIO}:22222222-2222-4222-8222-222222222222`, "de-outra");
    expect(jaHaTorneioSalvo(A)).toBe(false);
  });

  it("conta desconhecida: sem armazenamento, não há o que ler", () => {
    expect(jaHaTorneioSalvo(CONTA_DESCONHECIDA)).toBe(false);
    expect(MARCADOR_DE_SESSAO).toBeTruthy();
  });
});

describe("as telas (texto e botões)", () => {
  const html = (e: JSX.Element) => renderToStaticMarkup(e);

  it("espera: diz o que acontece e deixa voltar", () => {
    const h = html(<TelaDeEspera onSair={noop} />);
    expect(h).toContain(TITULO_DA_ESPERA);
    expect(h).toContain("Início");
    expect(h).toContain('role="status"');
  });

  it("conta não identificada, torneio NOVO: avisa que não será salvo e oferece tentar de novo, jogar sem salvar e voltar", () => {
    const h = html(<TelaSemConta motivo="erro" continuar={false} onTentar={noop} onJogarSemSalvar={noop} onSair={noop} />);
    expect(h).toContain(AVISO_DE_TORNEIO_NAO_SALVO);
    expect(h).toContain(MOTIVO_DA_ESPERA.erro);
    for (const botao of ["Tentar de novo", "Jogar sem salvar", "Voltar"]) expect(h).toContain(botao);
    expect(h).toContain('role="alert"');
  });

  it("conta não identificada, CONTINUAR um salvo: nada de 'jogar sem salvar' (não há o que jogar); o salvo segue guardado", () => {
    const h = html(<TelaSemConta motivo="demorou" continuar onTentar={noop} onJogarSemSalvar={noop} onSair={noop} />);
    expect(h).not.toContain("Jogar sem salvar");
    expect(h).toContain(AVISO_DE_SALVO_FICA_GUARDADO);
    expect(h).toContain("Tentar de novo");
  });

  it("já há torneio salvo: só continuar o salvo ou voltar (nada de começar outro por cima)", () => {
    const h = html(<TelaJaHaSalvo onContinuar={noop} onSair={noop} />);
    expect(h).toContain(AVISO_DE_JA_HA_SALVO);
    expect(h).toContain("Continuar mini-torneio");
    expect(h).not.toMatch(/Novo|Recomeçar|Apagar|Substituir/);
  });

  it("'Sair da partida?': sem salvar não oferece Pausar; com falha de pausa, o texto é o do aviso (testado também no app)", () => {
    const h = html(<ConfirmarSaida onFicar={noop} onPausar={() => true} onEncerrar={noop} semSalvar />);
    expect(h).toContain(EXPLICACAO_SEM_SALVAR);
    expect(h).toContain("Encerrar mini-torneio");
    expect(h).not.toContain("Pausar");
    const normal = html(<ConfirmarSaida onFicar={noop} onPausar={() => true} onEncerrar={noop} />);
    expect(normal).toContain("Pausar e continuar depois");
    expect(normal).toContain("Encerrar mini-torneio");
    expect(normal).not.toContain(AVISO_DE_PAUSA_NAO_SALVA_NO_TORNEIO);
  });

  it("o aviso do salvamento automático é uma faixa que não bloqueia (role=status), com 'Entendi'", () => {
    const h = html(<AvisoDeSave onEntendi={noop} />);
    expect(h).toContain(AVISO_DE_SAVE_AUTOMATICO_FALHOU);
    expect(h).toContain("Entendi");
    expect(h).toContain('role="status"');
    expect(h).not.toContain("alertdialog");
  });
});

describe("na fonte: a mesa nunca abre antes da conta, e sem salvar nada é gravado", () => {
  const fonte = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const codigo = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const modo = codigo(fonte("./ModoTorneio.tsx"));

  it("o torneio exportado é a PORTA; a mesa só recebe a conta que ela liberou", () => {
    expect(modo).toMatch(/export default function ModoTorneio\(props: PropsDoModo\) \{\s*return \(\s*<PortaDaConta/);
    expect(modo).toContain("<ModoTorneioDaConta {...props} continuar={l.continuar} dono={l.dono} semSalvar={l.semSalvar} />");
  });

  it("o armazenamento é o da conta liberada, e NULO quando se escolheu jogar sem salvar; nunca lê a conta 'de novo'", () => {
    expect(modo).toContain("useState(() => (semSalvar ? null : armazenamentoDoDono(dono)))");
    expect(modo).not.toMatch(/armazenamentoDoDono\(\)/);
  });

  it("'Pausar' só sai se o salvador confirmou", () => {
    expect(modo).toMatch(/if \(!t \|\| !salvador\.pausar\(t, humano\.current\)\) return false;\s*contarPausa/);
  });

  it("a conta desconhecida nunca vira save sem dono: a porta não escreve em lugar nenhum", () => {
    const porta = codigo(fonte("./PortaDaConta.tsx"));
    expect(porta).not.toMatch(/setItem|removeItem|recuperarSaveSemDono|gravarTorneio/);
  });
});
