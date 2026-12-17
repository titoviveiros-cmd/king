/**
 * CONCORDÂNCIA DO "QUANTO FALTA": "Falta 1 XP", "Faltam 2 XP".
 *
 * Fonte única do verbo para todas as mensagens de XP restante (seletor de avatares, Itens e níveis,
 * Recordes, ranking, celebração e recompensa da partida). Só o 1 é singular: 0 e 2 ou mais ficam no plural
 * ("Faltam 0 XP"), como já era. Não toca em valor nem em fórmula: recebe o número já calculado.
 */
export type FormaDoFaltar = "presente" | "condicional";

/** "falta"/"faltam" (ou "faltaria"/"faltariam"), minúsculo; `inicial` põe a primeira letra em maiúscula. */
export function verboFaltar(n: number, forma: FormaDoFaltar = "presente", inicial = false): string {
  const singular = n === 1;
  const v = forma === "condicional" ? (singular ? "faltaria" : "faltariam") : (singular ? "falta" : "faltam");
  return inicial ? v[0].toUpperCase() + v.slice(1) : v;
}
