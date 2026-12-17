// "SEU NOME NO RANKING" — a validação (a MESMA do gatilho do banco) e a gravação opt-in do próprio perfil.
// Banco de mentira: a porta registra o que seria enviado e devolve o que o banco devolveria.
import { describe, expect, it } from "vitest";
import { criarGravadorDoPerfil, tamanhoDoNome, validarNomeDoRanking, type PortaDoPerfil } from "./perfilDoRanking.js";

const ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const c = (n: number) => String.fromCodePoint(n);
const COROA = c(0x1f451);

describe("validarNomeDoRanking — a regra do banco, antes de enviar", () => {
  it("apara as pontas; 2 a 14 caracteres contados como o Postgres (emoji = 1)", () => {
    expect(validarNomeDoRanking("  Tito Rei  ")).toEqual({ ok: true, nome: "Tito Rei" });
    expect(validarNomeDoRanking("Jo")).toEqual({ ok: true, nome: "Jo" });
    expect(validarNomeDoRanking("Ação Çãoé 1234")).toEqual({ ok: true, nome: "Ação Çãoé 1234" });
    const comEmoji = `Rei da Mesa 1${COROA}`; // 14 caracteres, 15 unidades UTF-16
    expect(comEmoji.length).toBe(15);
    expect(tamanhoDoNome(comEmoji)).toBe(14);
    expect(validarNomeDoRanking(comEmoji)).toEqual({ ok: true, nome: comEmoji });
    expect(validarNomeDoRanking("J").ok).toBe(false);
    expect(validarNomeDoRanking("  J  ").ok).toBe(false);
    expect(validarNomeDoRanking("Quinze Letras X").ok).toBe(false);
  });

  it("vazio ou só espaços = não mostrar (null)", () => {
    expect(validarNomeDoRanking("")).toEqual({ ok: true, nome: null });
    expect(validarNomeDoRanking("    ")).toEqual({ ok: true, nome: null });
  });

  it("controle e invisíveis de formatação são recusados (mesmo nas pontas)", () => {
    for (const ruim of ["Ti\tto", "Tito\n", `Ti${c(0x200b)}to`, `${c(0x202e)}otiT`, `Ti${c(7)}to`, `Ti${c(0x85)}to`, `${c(0xfeff)}Tito`, `Ti${c(0xad)}to`, `Ti${c(0x2060)}to`]) {
      expect(validarNomeDoRanking(ruim).ok, JSON.stringify(ruim)).toBe(false);
    }
  });
});

function porta(resposta: { data: unknown; error: unknown } | Error) {
  const chamadas: { playerId: string; campos: unknown }[] = [];
  const p: PortaDoPerfil = {
    gravar: (playerId, campos) => {
      chamadas.push({ playerId, campos });
      return resposta instanceof Error ? Promise.reject(resposta) : Promise.resolve(resposta);
    },
  };
  return { chamadas, porta: async () => p };
}

describe("criarGravadorDoPerfil — só o próprio perfil, e a tela mostra o que o banco gravou", () => {
  it("grava nome aparado + avatar escolhido no próprio id e devolve o que VOLTOU (avatar rebaixado pelo banco)", async () => {
    const f = porta({ data: [{ display_name: "Tito Rei", avatar_id: null }], error: null });
    const r = await criarGravadorDoPerfil(f.porta).salvar(ID, "  Tito Rei ", "dragao");
    expect(f.chamadas).toEqual([{ playerId: ID, campos: { display_name: "Tito Rei", avatar_id: "dragao" } }]);
    expect(r).toEqual({ estado: "ok", perfil: { nome: "Tito Rei", avatar: null } });
  });

  it("'Não mostrar meu nome': nome E avatar vão a null", async () => {
    const f = porta({ data: [{ display_name: null, avatar_id: null }], error: null });
    const r = await criarGravadorDoPerfil(f.porta).salvar(ID, "   ", "raposa");
    expect(f.chamadas[0].campos).toEqual({ display_name: null, avatar_id: null });
    expect(r).toEqual({ estado: "ok", perfil: { nome: null, avatar: null } });
  });

  it("nome inválido não chega ao banco; id inválido não grava; 22023 do banco = inválido; resto = falhou", async () => {
    const f = porta({ data: [], error: null });
    expect(await criarGravadorDoPerfil(f.porta).salvar(ID, "J", null)).toMatchObject({ estado: "invalido" });
    expect(await criarGravadorDoPerfil(f.porta).salvar(undefined, "Tito", null)).toEqual({ estado: "falhou" });
    expect(await criarGravadorDoPerfil(f.porta).salvar("lixo", "Tito", null)).toEqual({ estado: "falhou" });
    expect(f.chamadas).toHaveLength(0);
    expect(await criarGravadorDoPerfil(porta({ data: null, error: { code: "22023" } }).porta).salvar(ID, "Tito", null)).toMatchObject({ estado: "invalido" });
    expect(await criarGravadorDoPerfil(porta({ data: null, error: { code: "42501" } }).porta).salvar(ID, "Tito", null)).toEqual({ estado: "falhou" });
    expect(await criarGravadorDoPerfil(porta(new Error("rede")).porta).salvar(ID, "Tito", null)).toEqual({ estado: "falhou" });
    // RLS: 0 linhas = nada foi gravado (não é sucesso)
    expect(await criarGravadorDoPerfil(porta({ data: [], error: null }).porta).salvar(ID, "Tito", null)).toEqual({ estado: "falhou" });
    expect(await criarGravadorDoPerfil(async () => null).salvar(ID, "Tito", null)).toEqual({ estado: "falhou" });
  });

  it("avatar fora do catálogo na volta vira null (a tela não desenha o que não conhece)", async () => {
    const r = await criarGravadorDoPerfil(porta({ data: [{ display_name: "Ana", avatar_id: "<img>" }], error: null }).porta).salvar(ID, "Ana", "leao");
    expect(r).toEqual({ estado: "ok", perfil: { nome: "Ana", avatar: null } });
  });
});
