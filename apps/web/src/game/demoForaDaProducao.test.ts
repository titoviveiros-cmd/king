// A SIMULAÇÃO (`?demo-xp`) NÃO ENTRA NO BUILD DE PRODUÇÃO. Três provas:
//   1. no código: o único caminho até `DemoDoXp` é o `import()` atrás de `VITE_KING_DEMO_XP === "1"`;
//   2. nenhum outro arquivo de produção importa `DemoDoXp`;
//   3. se existir um `dist/` de produção (o `npm run build` normal), nenhum pedaço dele tem o texto da simulação
//      (inspeção do build; sem `dist/`, esta prova é pulada e a evidência vem do passo de build do relatório).
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = fileURLToPath(new URL("../", import.meta.url));
const DIST = fileURLToPath(new URL("../../dist/assets/", import.meta.url));
const ler = (rel: string) => readFileSync(`${SRC}${rel}`, "utf8").replace(/\r\n/g, "\n");

function arquivos(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? arquivos(`${dir}${e.name}/`) : [`${dir}${e.name}`]));
}

describe("a simulação fica fora do build de produção", () => {
  it("só o App a importa, e só dentro do ramo morto da variável de teste", () => {
    const app = ler("App.tsx");
    expect(app).toMatch(/import\.meta\.env\.VITE_KING_DEMO_XP === "1" \? lazy\(\(\) => import\("\.\/ui\/DemoDoXp\.js"\)\) : null/);
    expect(app.match(/DemoDoXp\.js/g)).toHaveLength(1);
    const donos = arquivos(SRC).filter((f) => /\.(ts|tsx)$/.test(f) && !/\.test\.tsx?$/.test(f) && !f.endsWith("/DemoDoXp.tsx"))
      .filter((f) => /DemoDoXp(\.js)?["']/.test(readFileSync(f, "utf8")));
    expect(donos.map((f) => f.replace(SRC, ""))).toEqual(["App.tsx"]);
  });

  it("nenhum arquivo de produção importa nada que só a simulação usa (montarSimulacao/ATALHOS)", () => {
    const donos = arquivos(SRC).filter((f) => /\.(ts|tsx)$/.test(f) && !/\.test\.tsx?$/.test(f) && !f.endsWith("/DemoDoXp.tsx"))
      .filter((f) => /montarSimulacao|xpAntesDoCenario/.test(readFileSync(f, "utf8")));
    expect(donos).toEqual([]);
  });

  it.skipIf(!existsSync(DIST))("o dist de PRODUÇÃO não contém a simulação (inspeção do build)", () => {
    const js = readdirSync(DIST).filter((f) => f.endsWith(".js"));
    expect(js.length).toBeGreaterThan(0);
    const achados = js.filter((f) => /SIMULAÇÃO — dados fictícios|Simulação da experiência de XP|Disparar sequência|xpc-demo/.test(readFileSync(`${DIST}${f}`, "utf8")));
    expect(achados).toEqual([]);
    expect(js.some((f) => /^DemoDoXp-/.test(f))).toBe(false);
  });
});
