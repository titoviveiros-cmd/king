// A VITRINE "Itens e níveis" com o bloco "Neste aparelho" (regra 3): o XP local aparece SEPARADO do nível da conta,
// sem mudar quem está liberado, e some quando não há leitura local.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { parse } from "node-html-parser";
import { DESBLOQUEAVEIS, NADA_EQUIPADO, liberadosNo } from "../auth/cosmeticos.js";
import { progressoPelaCurva } from "../game/curvaDeNivel.js";
import type { ProgressoDoJogador } from "../auth/progresso.js";
import type { ResumoLocal } from "../game/xpLocal.js";
import { VitrineDeItens } from "./Cosmeticos.js";

const conta = (nivel: number): ProgressoDoJogador => ({ xpTotal: 500, nivel, xpNoNivel: 40, xpDoNivel: 200 });
const desenhar = (progresso: ProgressoDoJogador | null, local?: ResumoLocal | null) => parse(renderToStaticMarkup(
  <VitrineDeItens progresso={progresso} comSessao equipados={NADA_EQUIPADO} ocupado={false} aviso={null} onEquipar={() => undefined} onFechar={() => undefined} local={local} />,
));

describe("vitrine: nível da conta × neste aparelho", () => {
  it("mostra os dois blocos separados, cada um com os SEUS números", () => {
    const local: ResumoLocal = { progresso: progressoPelaCurva(1200), partidas: 7 };
    const h = desenhar(conta(3), local);
    expect(h.querySelector(".it-conta-titulo")!.text).toBe("Nível da conta");
    expect(h.querySelector(".it-nivel .pg-nivel b")!.text).toBe("3");                    // conta: do banco
    const bloco = h.querySelector('[data-testid="it-local"]')!;
    expect(bloco.querySelector(".it-sub-titulo")!.text).toBe("Neste aparelho");
    expect(bloco.querySelector(".pg-nivel b")!.text).toBe(String(local.progresso.nivel)); // local: da curva
    expect(bloco.text).toContain(`${local.progresso.xpTotal} XP · 7 partidas`);
    expect(bloco.text).toContain("Não vai para a conta nem para o ranking, e não libera itens");
  });

  it("o XP local NÃO muda quem está liberado: os itens seguem o nível da CONTA", () => {
    const semLocal = desenhar(conta(3));
    const altoLocal = desenhar(conta(3), { progresso: progressoPelaCurva(500_000), partidas: 999 });
    const estados = (h: ReturnType<typeof desenhar>) => h.querySelectorAll(".it-item").map((i) => `${i.getAttribute("data-item")}:${i.querySelector(".it-estado")!.text}`);
    expect(estados(altoLocal)).toEqual(estados(semLocal));
    expect(h2(altoLocal).liberados).toBe(`✓ ${liberadosNo(3).length} desbloqueados · 🔒 ${DESBLOQUEAVEIS.length - liberadosNo(3).length} bloqueados`);
  });

  it("sem leitura local (null/ausente) o bloco some; sem conta lida, o bloco local ainda aparece sozinho", () => {
    expect(desenhar(conta(3), null).querySelector('[data-testid="it-local"]')).toBeNull();
    expect(desenhar(conta(3)).querySelector('[data-testid="it-local"]')).toBeNull();
    const h = desenhar(null, { progresso: progressoPelaCurva(0), partidas: 0 });
    expect(h.querySelector('[data-testid="it-local"]')).not.toBeNull();
    expect(h.querySelector(".it-nivel")).toBeNull(); // nenhum "nível da conta" inventado
    expect(h.querySelector('[data-testid="it-local"]')!.text).toContain("0 partidas");
  });

  it("mostra próxima recompensa, conquistados e bloqueados com o nível necessário (dados atuais)", () => {
    const h = desenhar(conta(3));
    expect(h.querySelector(".it-proximo b")!.text).toBe(DESBLOQUEAVEIS.find((i) => i.nivel > 3)!.nome);
    const bloqueado = DESBLOQUEAVEIS.find((i) => i.nivel > 3)!;
    expect(h.querySelector(`[data-item="${bloqueado.id}"] .it-estado`)!.text).toBe(`🔒 Nível ${bloqueado.nivel}`);
  });
});
function h2(h: ReturnType<typeof desenhar>) { return { liberados: h.querySelector(".it-contagem")!.text }; }
