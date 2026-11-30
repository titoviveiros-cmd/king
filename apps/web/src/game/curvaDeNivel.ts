// A CURVA DE NÍVEL, SÓ PARA OLHAR PARA TRÁS (29/11/2026).
//
// O nível ATUAL vem sempre pronto do banco (`meu_progresso`); ele nunca é calculado aqui. Um torneio
// pode pagar até 500 XP e subir VÁRIOS níveis de uma vez, e o crédito não grava o nível anterior.
// Para dizer "Nível 3 → Nível 5" sem inventar, a tela refaz a conta do banco (`public.xp_para_nivel`)
// sobre o saldo de antes do crédito — e SÓ se esta curva explicar exatamente os números que o banco
// acabou de mandar. Se um dia a curva mudar no banco, a conferência falha e a tela volta a mostrar
// apenas o ganho e o nível de agora. A igualdade com o banco é provada em PostgreSQL real
// (scripts/testar-xp-torneio-sql.mjs, T36).

/** XP total em que o nível começa — a mesma fórmula de `public.xp_para_nivel`. */
export const xpParaNivel = (nivel: number): number => 25 * (nivel - 1) * (nivel + 2);

/**
 * O nível que a conta tinha ANTES deste ganho, ou `null` se não dá para afirmar: números fora do
 * formato, saldo menor que o ganho ou banco com uma curva diferente desta.
 */
export function nivelAntesDoGanho(
  p: { xpTotal: number; nivel: number; xpNoNivel: number; xpDoNivel: number }, ganho: number,
): number | null {
  if (![p.xpTotal, p.nivel, p.xpNoNivel, p.xpDoNivel, ganho].every(Number.isSafeInteger)) return null;
  if (p.nivel < 1 || ganho <= 0 || ganho > p.xpTotal) return null;
  // a curva precisa explicar EXATAMENTE o que o banco disse agora
  if (p.xpTotal - p.xpNoNivel !== xpParaNivel(p.nivel)) return null;
  if (xpParaNivel(p.nivel + 1) - xpParaNivel(p.nivel) !== p.xpDoNivel) return null;
  let nivel = p.nivel;
  while (nivel > 1 && xpParaNivel(nivel) > p.xpTotal - ganho) nivel -= 1;
  return nivel;
}
