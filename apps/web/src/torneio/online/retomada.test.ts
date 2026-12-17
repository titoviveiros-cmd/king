/**
 * O "VOLTAR AO TORNEIO" QUE APONTAVA PARA UM TORNEIO QUE JÁ NÃO EXISTE.
 *
 * O código ficava guardado para sempre: o servidor dizia "não encontrado" e o botão continuava lá,
 * inclusive depois de recarregar. A regra agora: esquecer SÓ quando o servidor confirma a
 * inexistência DAQUELE código — nunca por prazo, rede, 5xx, sala trancada ou recusa.
 * (O caminho completo, com servidor real e recarga, está em tests-torneio/retomada.spec.ts.)
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MatchMakeError } from "@colyseus/sdk";
import { PrazoDaEntradaEsgotado } from "../../net/clienteKing.js";
import { AVISO_DO_TORNEIO_ANTERIOR, deveEsquecerOUltimo, mensagemDoTorneio, torneioInexistente, type PedidoDeTorneio } from "./sessao.js";

const entrar = (codigo: string): PedidoDeTorneio => ({ tipo: "entrar", codigo, nick: "Ana", avatar: "coruja" });
const naoEncontrado = new MatchMakeError('room "415073" not found', 522);
const descartado = new MatchMakeError('room "415073" has been disposed.', 522);
const trancado = new MatchMakeError('room "415073" is locked', 522);

describe("o servidor confirmou que o torneio não existe", () => {
  it("not found e has been disposed (522) = inexistente", () => {
    expect(torneioInexistente(naoEncontrado)).toBe(true);
    expect(torneioInexistente(descartado)).toBe(true);
  });

  it("nada mais é inexistência: sala trancada, prazo, rede, 5xx, recusas da sala, resposta sem código", () => {
    for (const e of [
      trancado,
      new PrazoDaEntradaEsgotado(),
      new TypeError("Failed to fetch"),
      new MatchMakeError("Internal Server Error", 500),
      new MatchMakeError("not found", 500),
      new MatchMakeError("unexpected", 522),
      Object.assign(new Error("4009 já começou"), { code: 4009 }),
      new Error('room "415073" not found'),
      null, undefined, "not found",
    ]) expect(torneioInexistente(e), String((e as Error)?.message ?? e)).toBe(false);
  });
});

describe("esquecer o Voltar ao torneio", () => {
  it("esquece quando o código guardado é o mesmo que o servidor diz que não existe", () => {
    expect(deveEsquecerOUltimo(entrar("415073"), naoEncontrado, "415073")).toBe(true);
    expect(deveEsquecerOUltimo(entrar("415073"), descartado, "415073")).toBe(true);
  });

  it("preserva o guardado em qualquer outro caso", () => {
    // outro código digitado à mão: o guardado não é dele
    expect(deveEsquecerOUltimo(entrar("999999"), naoEncontrado, "415073")).toBe(false);
    // outra aba já guardou um torneio novo nesse meio-tempo (corrida)
    expect(deveEsquecerOUltimo(entrar("415073"), naoEncontrado, "777777")).toBe(false);
    // nada guardado
    expect(deveEsquecerOUltimo(entrar("415073"), naoEncontrado, null)).toBe(false);
    // falha transitória ou ambígua
    for (const e of [trancado, new PrazoDaEntradaEsgotado(), new TypeError("Failed to fetch"), new MatchMakeError("boom", 500)]) {
      expect(deveEsquecerOUltimo(entrar("415073"), e, "415073")).toBe(false);
    }
    // criar nunca esquece nada
    expect(deveEsquecerOUltimo({ tipo: "criar", formato: "mini16", nick: "Ana", avatar: "coruja" }, naoEncontrado, "415073")).toBe(false);
  });

  it("as mensagens: aviso discreto do torneio anterior; código digitado inexistente segue 'não encontrado'", () => {
    expect(AVISO_DO_TORNEIO_ANTERIOR).toBe("O torneio anterior não está mais disponível. Crie um novo ou entre com outro código.");
    expect(mensagemDoTorneio(naoEncontrado)).toBe("Código de torneio não encontrado.");
    expect(mensagemDoTorneio(new PrazoDaEntradaEsgotado())).toMatch(/demorou a responder/);
  });

  it("o hook esquece e atualiza a tela na hora; a tela lê o código do hook, não de uma leitura única", () => {
    const hook = readFileSync(new URL("./useTorneioOnline.ts", import.meta.url), "utf8");
    // O guardado é conferido pelo CÓDIGO (dentro ou fora do prazo): uma recusa só apaga o registro DELE.
    expect(hook).toMatch(/if \(deveEsquecerOUltimo\(pedido, e, codigoGuardado\(antes\)\)\) \{\s*esquecerUltimoTorneio\(antes\);\s*setUltimo\(null\);\s*if \(prazoDeVoltaEsgotado\(e\)\) setAviso\(AVISO_DE_PRAZO_ESGOTADO\);\s*else setErro\(AVISO_DO_TORNEIO_ANTERIOR\);/);
    expect(hook).toContain("guardarUltimoTorneio(s.codigo, undefined, undefined, cofre);\n      setUltimo(s.codigo);".replace(/\n/g, hook.includes("\r\n") ? "\r\n" : "\n"));
    const tela = readFileSync(new URL("./ModoTorneioOnline.tsx", import.meta.url), "utf8");
    expect(tela).toContain("const ultimo = t.ultimo;");
    expect(tela).not.toContain("lerUltimoTorneio");
  });
});
