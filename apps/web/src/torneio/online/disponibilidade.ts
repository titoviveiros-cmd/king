// O TORNEIO ONLINE APARECE NA HOME? — duas condições, as duas de BUILD:
//
//   1. `VITE_KING_TORNEIO_ONLINE=1` — o interruptor de PUBLICAÇÃO. A main faz deploy automático da
//      web na Vercel; sem este interruptor, o merge da PR publicaria um botão que fala com uma sala
//      `torneio` que o servidor de produção ainda não tem. Com ele, a ordem fica: servidor novo
//      aprovado → merge (web sem o botão, nada muda para ninguém) → ligar a variável e republicar.
//      Rollback da web = desligar a variável e republicar.
//   2. Identidade configurada (Supabase, ou o emissor do teste de ponta a ponta): o torneio exige conta.
//
// Puro, para ser testado sem `import.meta`. Pequeno de propósito: mora no bundle principal.
export interface AmbienteDoTorneio {
  VITE_KING_TORNEIO_ONLINE?: string;
  VITE_KING_E2E_EMISSOR?: string;
}

export function torneioOnlineLigado(env: AmbienteDoTorneio, identidadeConfigurada: boolean): boolean {
  if ((env.VITE_KING_TORNEIO_ONLINE ?? "").trim() !== "1") return false;
  return identidadeConfigurada || !!env.VITE_KING_E2E_EMISSOR?.trim();
}
