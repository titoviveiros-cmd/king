// SETUP DO VITEST (só testes): a suíte escrita antes do intervalo entre fases (27/11/2026) roda sem
// ele. Os testes do intervalo o ligam com `configurarLimites({ intervaloEntreFasesMs })`.
import { definirBaseDosLimitesParaTestes } from "../torneio/coordenador.js";

definirBaseDosLimitesParaTestes({ intervaloEntreFasesMs: 0 });
