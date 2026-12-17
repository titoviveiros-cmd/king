// A REGRA DOS 2 HUMANOS, À VISTA — o mesmo selo onde quer que ela valha (decisão do dono, 27/11/2026:
// "as informações sobre o mínimo de humanos estão pequenas").
//
// Vale para as modalidades COM AMIGOS: a partida online (KingRoom, `MIN_HUMANOS`) e o mini-torneio
// online (TorneioRoom, que só inicia com 2 humanos confirmados). Nunca aparece no "Jogar agora" nem no
// mini-torneio contra bots — lá é 1 humano por definição.
//
// O texto principal é grande, dourado e em negrito (o mínimo é ≥ 15 px, contra ~10,5 px da linha
// antiga em cinza-claro); o detalhe vem logo ao lado, em tom de leitura (não "apagado"). Quebra em
// duas linhas quando falta largura, nunca encolhe a regra.
export const MINIMO_DE_HUMANOS = "Mínimo de 2 jogadores humanos";

export function RegraDosHumanos({ detalhe, className }: { detalhe?: string; className?: string }) {
  return (
    <p className={className ? `regra-humanos ${className}` : "regra-humanos"} role="note">
      <b>{MINIMO_DE_HUMANOS}</b>
      {detalhe && <span>{` · ${detalhe}`}</span>}
    </p>
  );
}
