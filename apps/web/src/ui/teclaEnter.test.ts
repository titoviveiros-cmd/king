/**
 * A TECLA ENTER (01/12/2026) — o que dá para travar na fonte: QUAIS botões participam. O comportamento (foco,
 * diálogos, segurar a tecla, telas por cima) está em tests/teclaEnter.spec.ts, no navegador.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const RAIZ = join(__dirname, "..");
const telas = (pasta: string): string[] => readdirSync(pasta, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? telas(join(pasta, e.name)) : /\.tsx$/.test(e.name) && !/\.test\./.test(e.name) ? [join(pasta, e.name)] : []);

/** Cada `<button …>…</button>` das telas que tem a marca, com o arquivo. */
const marcados = telas(RAIZ).flatMap((arq) =>
  [...readFileSync(arq, "utf8").matchAll(/<button\b(?:(?!<\/button>)[\s\S])*<\/button>/g)]
    .map((m) => m[0]).filter((b) => b.includes("data-enter")).map((b) => ({ arq: arq.slice(RAIZ.length + 1).replace(/\\/g, "/"), b })));

describe("os botões que o Enter pode acionar", () => {
  it("são exatamente estes (um botão novo com a marca precisa passar por aqui)", () => {
    const conta = new Map<string, number>();
    for (const { arq } of marcados) conta.set(arq, (conta.get(arq) ?? 0) + 1);
    expect(Object.fromEntries([...conta].sort())).toEqual({
      "torneio/online/ModoTorneioOnline.tsx": 4, // confirmar, iniciar, ir para a mesa, pronto no intervalo
      "torneio/telas.tsx": 6, // sortear, ação da chave, jogar, dois "Continuar" e ver o campeão
      "tutorial/Tutorial.tsx": 1,
      "ui/CelebracaoDoXp.tsx": 1,
      "ui/MesaOnline.tsx": 1, // pronto para a próxima mão
      "ui/Placar.tsx": 1, // próxima mão
      "ui/RecompensaDaPartida.tsx": 2, // Continuar / Jogar de novo / Próxima fase da sequência de recompensa (nunca sai nem apaga)
      "ui/Sala.tsx": 1, // pronto
    });
  });

  it("nenhum sai, abandona, encerra, apaga, exclui ou substitui nada", () => {
    for (const { arq, b } of marcados) {
      expect(b.replace(/disabled=\{[^}]*\}/, ""), arq).not.toMatch(/abandon|encerr|apag|exclu|onSair|onHome|onRestart|onNovo|sairDe|irParaHome|onCancelar\}/i);
    }
  });

  it("os que alternam só têm a marca ANTES de confirmar: o Enter nunca desfaz um pronto ou uma confirmação", () => {
    const alternam = marcados.filter(({ b }) => /\bpronto \?|confirmado \?/.test(b));
    expect(alternam.length).toBeGreaterThanOrEqual(5);
    for (const { arq, b } of alternam) {
      expect(b, arq).toMatch(/data-enter=\{(pronto \? undefined : ""|eu_\?\.confirmado \? undefined : ""|eu_\?\.confirmado \? "" : undefined)\}/);
    }
  });

  it("os diálogos de saída e de confirmação não têm nenhum botão marcado", () => {
    for (const f of ["ui/DialogoDeEscolha.tsx", "ui/SaidaDaSala.tsx", "ui/SaidaDaPartida.tsx", "torneio/ConfirmarSaida.tsx",
      "torneio/online/SaidaDoTorneioOnline.tsx", "ui/PainelConta.tsx"]) {
      expect(readFileSync(join(RAIZ, f), "utf8"), f).not.toContain("data-enter");
    }
  });
});
