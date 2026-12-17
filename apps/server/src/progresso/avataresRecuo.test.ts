// R7 (revisão de segurança dos avatares Royal, 15/12/2026): o RECUO 42883 de `repositorioPg.avataresDoJogador`, com
// um pool FALSO (o mesmo arranjo de penalidadeDoRei.test.ts), ponta a ponta até a decisão da sala:
//   repositório (porta nova → 42883 → porta antiga)  →  fonteDeCosmeticosPg (catálogo fechado, prazo, `null`)
//   →  AvataresDaSala.podeUsar (livre OU liberado pelo banco para ESTA conta).
//
// O "banco" falso responde pelas regras REAIS de cada versão:
//   • NOVO (20261214200000): `avatares_da_conta` = bichos e personagens até o nível, com os OITO bichos regulares livres;
//   • ANTIGO (20261202120000, em produção): `avatares_da_conta` não existe (42883) e `avatares_do_jogador` devolve SÓ
//     bichos, com raposa/macaco/tucano/unicórnio nos níveis publicados 3/6/9/12.
// O que se prova: só o 42883 recua; qualquer outro erro SOBE (e vira "não deu para saber" = só os livres); e, em
// qualquer combinação, o resultado respeita os livres e os níveis — nenhum personagem Royal sem a porta nova, nenhum
// bicho regular bloqueado.
import { afterEach, describe, expect, it } from "vitest";
import type pg from "pg";
import { CHAMADA_DOS_AVATARES, CHAMADA_DOS_AVATARES_ANTIGA, configurarCosmeticos, fonteDeCosmeticosPg, restaurarCosmeticos } from "./cosmeticos.js";
import { repositorioPg } from "./repositorio.js";
import { AvataresDaSala } from "../rooms/avataresDaConta.js";
import { AVATARES, AVATARES_LIVRES, BICHOS, HUMANOS, NIVEL_DO_AVATAR, avatarLivre, type Avatar } from "../rooms/identidade.js";

/** Os níveis da migração PUBLICADA (20261202120000_avatares.sql), que o banco antigo ainda usa. */
const NIVEL_PUBLICADO: Readonly<Record<(typeof BICHOS)[number], number>> = {
  leao: 1, coruja: 1, panda: 1, sapo: 1, raposa: 3, macaco: 6, tucano: 9, unicornio: 12, "leao-imperial": 20, fenix: 23, dragao: 26,
};
/** Uma conta por nível: o nível vai nos últimos dígitos do UUID (a fonte só aceita UUID). */
const contaNoNivel = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const nivelDaConta = (id: string) => Number(id.slice(-12));

type Banco = "novo" | "antigo";
type Falha = { porta: "nova" | "antiga"; code: string };
function poolFalso(banco: Banco, falha?: Falha) {
  const enviados: string[] = [];
  const query = async (sql: string, params: unknown[] = []) => {
    enviados.push(sql === CHAMADA_DOS_AVATARES ? "nova" : sql === CHAMADA_DOS_AVATARES_ANTIGA ? "antiga" : sql);
    const porta = enviados.at(-1);
    if (falha && falha.porta === porta) throw Object.assign(new Error(`falso ${falha.code}`), { code: falha.code });
    const nivel = nivelDaConta(String(params[0]));
    if (porta === "nova") {
      if (banco === "antigo") throw Object.assign(new Error("function king_private.avatares_da_conta(uuid) does not exist"), { code: "42883" });
      return { rows: [{ avatares: AVATARES.filter((a) => NIVEL_DO_AVATAR[a] <= nivel) }] };
    }
    if (porta === "antiga") {
      // a porta antiga lê `nivel_do_avatar`: no banco antigo, os níveis publicados; no novo, os novos (só bichos)
      const tabela = banco === "antigo" ? NIVEL_PUBLICADO : NIVEL_DO_AVATAR;
      return { rows: [{ avatares: BICHOS.filter((a) => tabela[a] <= nivel) }] };
    }
    throw new Error(`consulta inesperada: ${sql}`);
  };
  const pool = { query, connect: async () => ({ query, release: () => {} }), on: () => pool, end: async () => {} };
  return { pool: pool as unknown as pg.Pool, enviados };
}

/** A sala inteira sobre o pool falso: repositório → fonte → AvataresDaSala. */
async function sala(banco: Banco, nivel: number | null, falha?: Falha) {
  const { pool, enviados } = poolFalso(banco, falha);
  const repo = repositorioPg({ pool });
  configurarCosmeticos(fonteDeCosmeticosPg({
    consultar: async () => [], consultarAvatares: (id) => repo.avataresDoJogador(id), pronto: () => true, log: () => {},
  }, [], AVATARES));
  const id = nivel === null ? null : contaNoNivel(nivel);
  const s = new AvataresDaSala();
  const lido = id ? await s.ler(id) : null;
  return { podeUsar: (a: Avatar) => s.podeUsar(id, a), lido, enviados };
}

afterEach(() => restaurarCosmeticos());

describe("R7 — o recuo 42883 de repositorioPg.avataresDoJogador", () => {
  it("banco ANTIGO (42883 na porta nova): pergunta à porta ANTIGA, na mesma chamada, e devolve a resposta dela", async () => {
    const { pool, enviados } = poolFalso("antigo");
    const linhas = await repositorioPg({ pool }).avataresDoJogador(contaNoNivel(12));
    expect(enviados).toEqual(["nova", "antiga"]);
    expect(linhas).toEqual([{ avatares: ["leao", "coruja", "panda", "sapo", "raposa", "macaco", "tucano", "unicornio"] }]);
  });

  it("banco NOVO: só a porta nova, sem recuo", async () => {
    const { pool, enviados } = poolFalso("novo");
    const linhas = await repositorioPg({ pool }).avataresDoJogador(contaNoNivel(3));
    expect(enviados).toEqual(["nova"]);
    expect(linhas).toEqual([{ avatares: [...AVATARES_LIVRES, "escudeira", "aprendiz"] }]);
  });

  it.each(["42501", "22023", "08006", "57014", "40001", "28P01", "42P01", "XX000"])(
    "outro erro na porta nova (%s) SOBE — nunca recua para a antiga; na sala vira \"não deu para saber\" (só os livres)",
    async (code) => {
      const { pool, enviados } = poolFalso("novo", { porta: "nova", code });
      await expect(repositorioPg({ pool }).avataresDoJogador(contaNoNivel(26))).rejects.toMatchObject({ code });
      expect(enviados).toEqual(["nova"]);
      const s = await sala("novo", 26, { porta: "nova", code });
      expect(s.lido).toBeNull();
      expect(AVATARES.filter((a) => s.podeUsar(a))).toEqual([...AVATARES_LIVRES]);
    },
  );

  it("erro na porta ANTIGA durante o recuo também SOBE (e a sala fica só com os livres)", async () => {
    const { pool, enviados } = poolFalso("antigo", { porta: "antiga", code: "42501" });
    await expect(repositorioPg({ pool }).avataresDoJogador(contaNoNivel(26))).rejects.toMatchObject({ code: "42501" });
    expect(enviados).toEqual(["nova", "antiga"]);
    const s = await sala("antigo", 26, { porta: "antiga", code: "42501" });
    expect(AVATARES.filter((a) => s.podeUsar(a))).toEqual([...AVATARES_LIVRES]);
  });

  it("o resultado SEMPRE respeita os livres e os níveis — banco novo, banco antigo (recuo), sem conta e com falha", async () => {
    const NIVEIS = [1, 2, 3, 4, 5, 6, 8, 9, 11, 12, 14, 15, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 29, 30, 100];
    for (const n of NIVEIS) {
      // banco NOVO: exatamente os avatares até o nível da tabela nova; os oito regulares sempre
      const novo = await sala("novo", n);
      expect(AVATARES.filter((a) => novo.podeUsar(a)), `novo, nível ${n}`).toEqual(AVATARES.filter((a) => NIVEL_DO_AVATAR[a] <= n));
      // banco ANTIGO, pelo recuo: os oito regulares (o servidor os libera sozinho), os especiais pelo nível, NENHUM Royal
      const antigo = await sala("antigo", n);
      expect(antigo.enviados, `antigo, nível ${n}`).toEqual(["nova", "antiga"]);
      const esperado = AVATARES.filter((a) => avatarLivre(a) || ((BICHOS as readonly string[]).includes(a) && NIVEL_PUBLICADO[a as (typeof BICHOS)[number]] <= n));
      expect(AVATARES.filter((a) => antigo.podeUsar(a)), `antigo, nível ${n}`).toEqual(esperado);
      for (const h of HUMANOS) expect(antigo.podeUsar(h), `${h} no banco antigo, nível ${n}`).toBe(false);
    }
    // os oito regulares nunca dependem do banco: convidado (sem conta), conta de XP zero e banco fora
    const regulares = ["leao", "coruja", "panda", "sapo", "raposa", "macaco", "tucano", "unicornio"] as const;
    for (const caso of [await sala("novo", null), await sala("antigo", null), await sala("novo", 1), await sala("antigo", 1),
      await sala("novo", 26, { porta: "nova", code: "08006" })]) {
      expect(AVATARES.filter((a) => caso.podeUsar(a))).toEqual([...regulares]);
    }
    // e a sala sem conta nem chega a perguntar
    expect((await sala("novo", null)).enviados).toEqual([]);
  });

  it("cada bloqueado no limite exato: um nível antes NÃO, no nível SIM (banco novo, pelo caminho inteiro)", async () => {
    for (const a of AVATARES.filter((x) => !avatarLivre(x))) {
      const n = NIVEL_DO_AVATAR[a];
      expect((await sala("novo", n - 1)).podeUsar(a), `${a} no nível ${n - 1}`).toBe(false);
      expect((await sala("novo", n)).podeUsar(a), `${a} no nível ${n}`).toBe(true);
      expect((await sala("novo", n + 1)).podeUsar(a), `${a} no nível ${n + 1}`).toBe(true);
    }
  });
});
