// A PROPOSTA DE MIGRATION repete os números da política em TS — e NÃO está em supabase/migrations.
// (Não há Postgres no ambiente nem na CI: aqui se garante a igualdade textual e o isolamento; a execução
// em banco é um passo próprio, depois da aprovação dos valores.)
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { POLITICA_PROVISORIA as P } from "./politicaDeXp.js";

const raiz = new URL("../../../../", import.meta.url);
const sql = readFileSync(new URL("docs/xp-proporcional/migration-proposta.sql", raiz), "utf8");

describe("migration-proposta.sql", () => {
  it("as bases das 4 modalidades de torneio são as da política", () => {
    expect(sql).toContain(`p_formato = 'copa32' and p_humanos = 2 then ${P.base.torneio32_2h}`);
    expect(sql).toContain(`p_formato = 'mini16' and p_humanos = 2 then ${P.base.torneio16_2h}`);
    expect(sql).toContain(`p_formato = 'copa32' and p_humanos = 1 then ${P.base.torneio32_1h}`);
    expect(sql).toContain(`p_formato = 'mini16' and p_humanos = 1 then ${P.base.torneio16_1h}`);
  });

  it("fatores de colocação, limite diário, divisor e teto iguais", () => {
    const f = P.fatorPct;
    expect(sql).toContain(`when 1 then ${f[1]} when 2 then ${f[2]} when 3 then ${f[3]} else ${f[4]} end`);
    expect(sql).toContain(`when v_restam = 1 then ${f.semifinal}`);
    expect(sql).toContain(`when v_restam = 2 and v_fases = 4 then ${f.quartas}`);
    expect(sql).toContain(`else ${f.primeira_fase}`);
    expect(sql).toContain(`case when p_humanos = 1 then ${P.torneiosCheiosPorDia.umHumano} else ${P.torneiosCheiosPorDia.doisHumanos} end`);
    expect(sql).toContain(`v_xp / ${P.divisor}`);
    expect(sql).toContain(`least(v_xp, ${P.tetoPorTorneio})`);
    expect(sql).toContain(`xp_delta between 0 and ${P.tetoPorTorneio}`);
  });

  it("nasce DESLIGADA no banco e só aceita 1 ou 2 humanos", () => {
    expect(sql).toContain("torneio_ativo  boolean not null default false");
    expect(sql).toContain("check (humanos in (1, 2))");
  });

  it("a v2 da partida tradicional não muda: mesmo teto de 150 para 'partida_concluida'", () => {
    expect(sql).toContain("motivo = 'partida_concluida' and xp_delta between 0 and 150");
  });

  it("NÃO está em supabase/migrations (nenhum db push a aplica)", () => {
    const dir = new URL("supabase/migrations/", raiz);
    expect(existsSync(dir)).toBe(true);
    for (const f of readdirSync(dir)) expect(readFileSync(new URL(f, dir), "utf8")).not.toContain("xp_do_torneio_v1");
  });
});
