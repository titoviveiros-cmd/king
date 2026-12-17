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

/**
 * O PROGRESSO PELA CURVA (regra 3, 07/12/2026) — para o XP LOCAL, que não tem banco. É a MESMA curva da conta
 * (`xpParaNivel`): o nível deste aparelho e o da conta andam na mesma régua, mas são contas separadas.
 * Nunca é usada para a conta: o nível da conta vem sempre do banco.
 */
export interface ProgressoPelaCurva { xpTotal: number; nivel: number; xpNoNivel: number; xpDoNivel: number }

export function progressoPelaCurva(xpTotal: number): ProgressoPelaCurva {
  const xp = Number.isFinite(xpTotal) ? Math.max(0, Math.min(Math.floor(xpTotal), 1_000_000_000)) : 0;
  let nivel = Math.max(1, Math.floor((-1 + Math.sqrt(1 + 4 * (xp / 25 + 2))) / 2));
  while (nivel > 1 && xpParaNivel(nivel) > xp) nivel -= 1;
  while (xpParaNivel(nivel + 1) <= xp) nivel += 1;
  return { xpTotal: xp, nivel, xpNoNivel: xp - xpParaNivel(nivel), xpDoNivel: xpParaNivel(nivel + 1) - xpParaNivel(nivel) };
}
