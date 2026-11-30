// A MIGRAÇÃO DO XP DE TORNEIO (supabase/migrations/20261124120000_xp_torneio.sql) repete os números da política
// em TS, e o arquivo de aplicação (rollout) é ela, idêntica. A EXECUÇÃO em PostgreSQL real está em
// scripts/testar-xp-torneio-sql.mjs (CI: job "rápido").
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { POLITICA_PROVISORIA as P } from "./politicaDeXp.js";

const raiz = new URL("../../../../", import.meta.url);
const sql = readFileSync(new URL("supabase/migrations/20261124120000_xp_torneio.sql", raiz), "utf8");

describe("migração 20261124120000_xp_torneio", () => {
  it("as bases das 4 modalidades de torneio são as da política", () => {
    expect(sql).toContain(`p_formato = 'copa32' and p_efetivos >= 2 then ${P.base.torneio32_2h}`);
    expect(sql).toContain(`p_formato = 'mini16' and p_efetivos >= 2 then ${P.base.torneio16_2h}`);
    expect(sql).toContain(`p_formato = 'copa32' and p_efetivos = 1 then ${P.base.torneio32_1h}`);
    expect(sql).toContain(`p_formato = 'mini16' and p_efetivos = 1 then ${P.base.torneio16_1h}`);
  });

  it("fatores de colocação, limite diário, divisor e teto iguais", () => {
    const f = P.fatorPct;
    expect(sql).toContain(`when 1 then ${f[1]} when 2 then ${f[2]} when 3 then ${f[3]} else ${f[4]} end`);
    expect(sql).toContain(`when v_restam = 1 then ${f.semifinal}`);
    expect(sql).toContain(`when v_restam = 2 and v_fases = 4 then ${f.quartas}`);
    expect(sql).toContain(`else ${f.primeira_fase}`);
    expect(sql).toContain(`case when p_efetivos = 1 then ${P.torneiosCheiosPorDia.umHumano} else ${P.torneiosCheiosPorDia.doisHumanos} end`);
    expect(sql).toContain(`v_xp / ${P.divisor}`);
    expect(sql).toContain(`least(v_xp, ${P.tetoPorTorneio})`);
    expect(sql).toContain(`xp_delta between 0 and ${P.tetoPorTorneio}`);
  });

  it("nasce DESLIGADA no banco (e a função recusa) e aceita de 1 a 32 humanos (D3: 2+ = uma faixa)", () => {
    expect(sql).toContain("torneio_ativo  boolean not null default false");
    expect(sql).toContain("raise exception 'XP de torneio desligado'");
    expect(sql).toContain("check (humanos between 1 and 32)");
  });

  it("idempotente por torneio e por conta; o servidor só EXECUTA", () => {
    expect(sql).toContain("on conflict (id) do nothing");
    expect(sql).toContain("create unique index xp_eventos_torneio_uma_vez on public.xp_eventos (torneio_id, player_id)");
    expect(sql).toMatch(/grant execute on function king_private\.creditar_torneio_v1\([^)]*\) to king_server;/);
    expect(sql).not.toMatch(/grant (select|insert|update|delete)[^;]*king_server/i);
  });

  it("a v2 da partida tradicional não muda: mesmo teto de 150 para 'partida_concluida'", () => {
    expect(sql).toContain("motivo = 'partida_concluida' and xp_delta between 0 and 150");
  });

  it("UMA migração define o crédito de torneio, e o arquivo de aplicação (rollout) é ela, idêntica", async () => {
    const dir = new URL("supabase/migrations/", raiz);
    const com = readdirSync(dir).filter((f) => readFileSync(new URL(f, dir), "utf8").includes("create function king_private.xp_do_torneio_v1"));
    expect(com).toEqual(["20261124120000_xp_torneio.sql"]);
    const { montarRollout, ARQUIVO_DO_ROLLOUT } = await import(new URL("scripts/montar-rollout-xp-torneio.mjs", raiz).href);
    expect(readFileSync(new URL(ARQUIVO_DO_ROLLOUT, raiz), "utf8").replace(/\r\n/g, "\n")).toBe(montarRollout());
    expect(existsSync(new URL("supabase/rollback/20261124120000_xp_torneio_rollback.sql", raiz))).toBe(true);
  });
});
