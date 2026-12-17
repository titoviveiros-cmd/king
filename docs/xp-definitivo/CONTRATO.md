# KING — Sistema definitivo de XP (regra 3): contrato compartilhado

Base: `5178a9d` (B aceita). Branch: `feat/xp-definitivo`. **Nada vai a produção nesta rodada**: sem migration aplicada fora do ambiente isolado, sem flag ligada, sem deploy.

## 1. Diagnóstico (o que existe e por que o "XP não funciona")
- **Produção hoje** (servidor `80ef5e6` + web 0.2.6): só a **partida tradicional online** credita XP, pela regra 2:
  - fórmula: 100 + bônus de colocação (+50/+30/+15/+0);
  - o K♥ capturado na mão 5 tira 60;
  - da 7ª partida do dia em diante, o valor é ÷4.
- **Torneios online e modalidades individuais creditam ZERO.**
  - Torneio online: a política proporcional existe em B, mas está desligada em 3 chaves e a migration não foi aplicada.
  - Individual: sem autoridade no servidor, então sem XP.
  - Isto é política desligada, **não defeito**. A partida de teste de **02/12** (+115 para o 3º, +40 para o 4º com o K♥) bate exatamente com a regra 2.
- Curva oficial (banco + web), **mantida**: XP acumulado para o nível L = 25·(L−1)·(L+2). Níveis 3=250, 6=1.000, 9=2.200, 12=3.850, 20=10.450, 23=13.750, 26=17.500.
- Ledger: `public.xp_eventos` com `unique(partida_id, player_id, motivo)`, `progresso.xp_total`, `xp_composicao`. Outbox do servidor em disco, com crédito idempotente.
- Rankings: só "Meus recordes" (top 3 local + top 3 online da própria conta). Não existe ranking entre jogadores.
- Risco de integridade conhecido (protótipo `223b480`): a semente de 32 bits do `KingRoom` e dos torneios permite prever as mãos futuras a partir das próprias 13 cartas. Isso bloqueia ranking competitivo confiável enquanto não for trocada.

## 2. Motor central (puro, determinístico, versionado) — `packages/engine/src/xp/`
```ts
export const REGRA_XP = 3;
export type Modalidade =
  | "torneio_online_32" | "torneio_online_16" | "tradicional_online"
  | "torneio_individual_32" | "torneio_individual_16" | "tradicional_individual";
export type Fase = "inicial" | "quartas" | "semifinal" | "final"; // partida avulsa = "inicial"
export interface EntradaXp {
  modalidade: Modalidade;
  maosConcluidas: number;      // < 10 => 0 XP
  posicao: 1 | 2 | 3 | 4;      // posição oficial; empate = mesma posição (regra do motor)
  pontos: number;              // pontuação final do jogador na partida/mesa (soma da mesa = 0)
  fase: Fase;
}
export interface ComposicaoXp {
  regra: 3; elegivel: boolean;
  base: number; bonusClassificacao: number; bonusDesempenho: number; bonusFase: number;
  total: number;               // = base + bônus (inteiro >= 0, nunca NaN/Infinity)
  fatores: { classificacao: number; desempenho: number; fase: number };
}
export function calcularXp(e: EntradaXp, cfg?: ConfigXp): ComposicaoXp;
export const CONFIG_XP_V3: ConfigXp; // valores centralizados e ajustáveis
```
- **Fórmula:** total = arred(base × fClass × fDes × fFase), com decomposição sequencial e soma exata:
  - c1 = arred(base × fClass);
  - c2 = arred(c1 × fDes);
  - total = arred(c2 × fFase);
  - bônus = c1−base, c2−c1, total−c2.

  O bônus de desempenho pode ser negativo (fDes < 1), mas o total nunca fica abaixo de 0. Arredondamento: meio para cima, inteiro.
- **fClass** (posição oficial): 1º 1,50 · 2º 1,30 · 3º 1,15 · 4º 1,00.
- **fDes** = 1 + 0,20 × clamp(pontos / 650, −1, 1), no intervalo [0,80; 1,20].
  - Pontos 0 dá 1,00.
  - 650 é metade do total positivo da partida (1.300). Não divide pelo maior placar e aceita pontos negativos.
  - Entrada não finita é tratada como 0 (XP neutro), com teste.
- **fFase:** inicial 1,00 · quartas 1,15 · semifinal 1,30 · final 1,50. O mini 16 não tem quartas.
- **Bases (proposta de trabalho, sujeita à simulação):** 320 / 280 / 100 / 80 / 70 / 50.
- **10 mãos:** maosConcluidas < 10 ⇒ elegivel=false e total=0.
- O motor **não** decide participação humana, abandono, ausência ou antifarming. Isso fica no servidor (online) ou no registrador local (individual).

## 3. Onde cada modalidade credita
| Modalidade | Onde | Para onde |
|---|---|---|
| Tradicional online | Servidor, ao fim das 10 mãos | Conta (ledger), regra 3 |
| Torneio online 16/32 | Servidor, **a cada mesa concluída** (10 mãos) por humano efetivo | Conta; nunca revogado por eliminação ou interrupção posterior |
| Individual (tradicional e mini-torneios) | Aparelho | **Progresso local** ("neste aparelho"), separado da conta e fora de ranking. XP na conta só com a partida conduzida pelo servidor (protótipo `223b480`, NO-GO até a validação na VPS) |

Participação, abandono, ausência, bots e sobreposição: **mantêm as regras aprovadas** (≥60% das jogadas próprias; humano efetivo no torneio; abandono rende 0 pela mesa incompleta). A redução ÷4 da 7ª partida do dia: **mantida e documentada**; qualquer mudança precisa de aprovação. A penalidade fixa de −60 do K♥ **sai na regra 3**, porque a pontuação (−160) já entra pelo fDes (decisão a confirmar pelo titular).

## 4. Idempotência (online)
Chave do lançamento: `(partida_id ou mesa_id, player_id, motivo='partida_v3'|'mesa_torneio_v3')`. O mesmo lançamento entra uma única vez, mesmo com repetição pelo outbox, recarga ou reconexão. A composição fica gravada junto.

## 5. Proibições desta rodada
Produção, flags de produção, migrations em produção, Play Store, GitHub e credenciais: **intocados**. Curva e catálogo de itens: **sem mudança**. Sem moeda, compra ou loot box.
