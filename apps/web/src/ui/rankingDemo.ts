// DADOS DE DEMONSTRAÇÃO DO RANKING — SÓ para homologar a tela com o ranking cheio.
//
// Este módulo só é alcançável por um `import()` que existe quando o build tem `VITE_KING_DEMO_XP=1` (os
// builds de teste/homologação). No build de produção o ramo é eliminado e este arquivo NÃO entra no pacote.
// Todos os nomes dizem "Exemplo", e a tela mostra a faixa "DEMONSTRAÇÃO": nada aqui é jogador de verdade.
import { criarLeitorDeRanking, type PeriodoDoRanking } from "../auth/ranking.js";
import { AVATARES, NIVEL_DO_AVATAR } from "./avatares.js";

const NIVEIS = [26, 23, 20, 14, 12, 11, 9, 9, 8, 7, 6, 6, 5, 4, 3, 3, 2, 2, 1, 1];
const xpDoNivel = (n: number) => 25 * (n - 1) * (n + 2);
/** Um avatar que o nível já liberou: o mais raro para os de nível alto, e variado para os outros. */
function avatarAte(nivel: number, i: number): string {
  const livres = AVATARES.filter((a) => NIVEL_DO_AVATAR[a] <= nivel);
  return nivel >= 20 ? livres[livres.length - 1] : livres[i % livres.length];
}

/** Resposta no MESMO formato da RPC `ranking_xp`, para passar pelo mesmo validador da produção. */
export function respostaDeDemonstracao(periodo: PeriodoDoRanking, agora = new Date()) {
  const base = periodo === "semanal" ? 1_480 : periodo === "mensal" ? 5_900 : 0;
  const topo = NIVEIS.map((nivel, i) => ({
    posicao: i + 1,
    nome: i === 6 ? null : `Exemplo ${i + 1}`,
    avatar: avatarAte(nivel, i),
    nivel,
    xp: periodo === "historico" ? xpDoNivel(nivel) + 90 - i : Math.max(1, Math.round(base * (1 - i / 22)) - (i === 4 ? 0 : i)),
  }));
  const acima = topo[topo.length - 1];
  // As bordas no relógio de São Paulo (UTC−3), como o banco devolveria.
  const sp = new Date(agora.getTime() - 3 * 3_600_000);
  const [y, m, d] = [sp.getUTCFullYear(), sp.getUTCMonth(), sp.getUTCDate()];
  const segunda = Date.UTC(y, m, d - ((sp.getUTCDay() + 6) % 7), 3);
  const [inicio, fim] = periodo === "semanal" ? [segunda, segunda + 7 * 86_400_000]
    : periodo === "mensal" ? [Date.UTC(y, m, 1, 3), Date.UTC(y, m + 1, 1, 3)] : [null, null];
  return {
    periodo,
    inicio: inicio === null ? null : new Date(inicio).toISOString(),
    fim: fim === null ? null : new Date(fim).toISOString(),
    limite: 20,
    total: 57,
    topo,
    eu: { posicao: 27, nome: "Você (exemplo)".slice(0, 14), avatar: "raposa", nivel: 4, xp: Math.max(1, acima.xp - 40), faltam: 15, no_topo: false },
  };
}

/** A faixa no topo da tela: mora AQUI para nem o texto entrar no pacote de produção. */
export const FAIXA_DA_DEMONSTRACAO = "DEMONSTRAÇÃO · dados de exemplo, não são jogadores reais";

export const leitorDeDemonstracao = criarLeitorDeRanking(async () => ({
  ranking: async (periodo) => {
    await new Promise((r) => setTimeout(r, 250)); // o "Carregando…" aparece, como na rede de verdade
    return { data: respostaDeDemonstracao(periodo), error: null };
  },
}));
