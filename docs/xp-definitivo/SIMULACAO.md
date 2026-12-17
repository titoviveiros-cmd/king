# KING — XP regra 3: motor e simulação da economia

Base `5178a9d`, branch `feat/xp-definitivo`. **Nada foi a produção.** Sem migration, flag, deploy, rede ou banco.

- Motor: `packages/engine/src/xp/economia.ts` (testes em `economia.test.ts`).
- Simulação: `scripts/simular-xp.mjs`, saída bruta em `simulacao-saida.txt`.
- Reproduzir: `npm run build --workspace packages/engine` e depois `node scripts/simular-xp.mjs`.
  - Padrão: semente 20261207, 4.000 partidas, 1.000 torneios por formato, 2.000 reamostras.
  - Duas execuções seguidas deram saída idêntica, salvo a linha de tempo de CPU.

## Legenda
- **MEDIDO**: sai de partidas inteiras jogadas pelo motor real, com Bot Normal nos 4 assentos. Vale para pontos, posições, campanhas e XP.
- **ESTIMADO**: tudo que envolve tempo. Não há telemetria do tempo humano. Durações documentadas (PARECER-TORNEIOS-0.2.1 e TEMPO-DOS-TORNEIOS-0.2.2):

| Modalidade | Duração |
|---|---|
| Partida individual | 15 min |
| Partida online, 2 humanos | 25 min |
| Torneio individual 16 / 32 | 45 / 60 min |
| Torneio online 16 / 32 | 1,3 / 1,7 h |

  - Tempo por mesa de torneio = total ÷ número de mesas.
  - Quem é eliminado gasta só as mesas que jogou.

**Limitações**
- Todos os jogadores têm a habilidade do Bot Normal.
- No torneio, todos os 16 ou 32 participantes são acompanhados; cada um é uma amostra de campanha.
- A posição usada no XP é a oficial (`rankings`, empate = mesma posição). O avanço na chave usa `classificar`.
- A rotação "humano no assento 0" não foi reproduzida.

## 1. Motor (contrato §2)

**API e valores**
- `REGRA_XP=3`, `calcularXp`, `CONFIG_XP_V3`, `fasesDaModalidade` e `faixaDeXp`.
- Os valores são exatamente os do contrato.

**Comportamento de `calcularXp`**
- Decomposição sequencial c1 → c2 → total, com soma exata.
- Arredondamento meio para cima, com aparo do ruído binário: 50 × 1,15 dá 57,4999… em ponto flutuante e precisa virar 58.
- Pontos não finitos contam como 0.
- Menos de 10 mãos (ou um valor não finito): `elegivel=false` e total 0.
- Erro claro quando:
  - a posição está fora de 1..4;
  - a fase não existe na modalidade (quartas só existem no 32; a partida avulsa só tem "inicial");
  - a modalidade é desconhecida;
  - a configuração tem NaN, Infinity ou valor negativo.

**Testes:** 23 casos no vitest, todos verdes. Incluem uma varredura de 16 combinações modalidade×fase × 4 posições × 105 valores de pontos (−1300..1300, passo 25). A varredura confere:
- soma exata;
- total inteiro e ≥ 0;
- hierarquia estrita entre modalidades;
- monotonicidade em posição (estrita), fase (estrita) e pontos (não decrescente).

Também cobrem a configuração alternativa e o determinismo.

### Contraprovas
Cada mutação foi aplicada, rodada e desfeita. Depois da restauração, o sha256 do arquivo foi conferido e os testes voltaram a passar todos.

| Mutação | Testes que falharam |
|---|---|
| Sem a trava das 10 mãos (`maos < 0`) | 3: 9 mãos = 0; mãos ausentes ou não finitas; configuração alternativa (`maosMinimas`) |
| Sem a trava de não negatividade (sem `Math.max(0, …)`) | 1: amplitude > 1 não deixa o total negativo |
| Sem o aparo do ruído binário | 2: exemplos feitos à mão (50 × 1,15 → 58); varredura da soma |
| Sem a validação da configuração | 1: configuração com NaN, Infinity ou negativo |

## 2. Partidas avulsas: 4.000 × 4 bots (MEDIDO)
Houve empate em alguma posição em 3,8% das partidas.

| Posição | Mín | p10 | Mediana | p90 | Máx | Média |
|---|---|---|---|---|---|---|
| 1º | 10 | 90 | **190** | 305 | 545 | 194,5 |
| 2º | −125 | −10 | **65** | 155 | 350 | 68,6 |
| 3º | −320 | −135 | **−50** | 30 | 195 | −50,7 |
| 4º | −785 | −365 | **−200** | −95 | −10 | −217,6 |

O fDes satura em ±650 pontos. Na prática, mexe entre −6% e +6% na mediana: a posição domina o XP.

### XP por mesa com os pontos medianos, fase inicial (1º / 4º)
| Modalidade | V3 (contrato) | V3 recomendada |
|---|---|---|
| torneio_online_32 | 508 / 300 | 175 / 103 |
| torneio_online_16 | 445 / 263 | 167 / 99 |
| tradicional_online | 159 / 94 | 159 / 94 |
| torneio_individual_32 | 127 / 75 | 95 / 56 |
| torneio_individual_16 | 111 / 66 | 88 / 52 |
| tradicional_individual | 79 / 47 | 79 / 47 |

A tabela completa (todas as fases e posições, mais a distribuição) está na saída bruta, seção (a).

## 3. Torneios: 1.000 de 16 e 1.000 de 32, chave real (MEDIDO)
XP médio da campanha inteira; mín–máx entre parênteses.

| Campanha | Online 32 V3 | Online 32 rec. | Indiv. 32 V3 | Indiv. 32 rec. |
|---|---|---|---|---|
| Campeão | 2.371 (2.167–2.588) | 815 (746–890) | 593 (542–650) | 445 (407–486) |
| Final 2º / 3º / 4º | 2.259 / 2.161 / 2.057 | 777 / 744 / 708 | 565 / 541 / 515 | 424 / 406 / 386 |
| Eliminado na semifinal | 1.435 | 494 | 359 | 269 |
| Eliminado nas quartas | 848 | 292 | 212 | 159 |
| Eliminado na 1ª fase | 331 (256–484) | 114 (88–166) | 83 (64–121) | 62 (48–91) |
| Participante qualquer | 834 | 287 | 208 | 156 |

| Campanha | Online 16 V3 | Online 16 rec. | Indiv. 16 V3 | Indiv. 16 rec. |
|---|---|---|---|---|
| Campeão | 1.608 (1.482–1.752) | 605 (558–659) | 402 (370–438) | 318 (293–346) |
| Final 2º / 3º / 4º | 1.499 / 1.419 / 1.333 | 564 / 534 / 501 | 375 / 356 / 334 | 297 / 280 / 263 |
| Eliminado na semifinal | 786 | 296 | 197 | 155 |
| Eliminado na 1ª fase | 290 (224–427) | 109 (84–161) | 73 (56–107) | 57 (44–84) |
| Participante qualquer | 708 | 266 | 177 | 140 |

## 4. XP por hora (ESTIMADO = XP medido ÷ tempo documentado)
| Modalidade | V3 | Recomendada |
|---|---|---|
| Tradicional individual | 250 | 250 |
| Tradicional online | 299 | 299 |
| Tradicional online, da 7ª do dia em diante (÷4) | 74 | 74 |
| Torneio online 32, participante médio / campeão | **1.046 / 1.395** | 360 / 480 |
| Torneio online 16, participante médio / campeão | **933 / 1.237** | 351 / 465 |
| Torneio individual 32, participante médio / campeão | 445 / 593 | 333 / 445 |
| Torneio individual 16, participante médio / campeão | 405 / 536 | 319 / 424 |

## 5. Até cada nível (curva oficial mantida: 25·(L−1)·(L+2))
Unidades = MEDIDO, por reamostragem das partidas e campanhas jogadas. Horas = ESTIMADO. Valores medianos.

**V3 (contrato)**: quantidade de unidades, e as horas entre parênteses.

| Nível (XP) | Só trad. individual (partidas) | Só trad. online ≤ 6/dia | Trad. online 12/dia (6 ÷4) | Só torneio online 32 | Só torneio online 16 | Misto (dias) |
|---|---|---|---|---|---|---|
| 3 (250) | 4 (1,0 h) | 3 (1,3 h) | 3 (1,3 h) | 1 (0,4 h) | 1 (0,9 h) | 1 (3,3 h) |
| 6 (1.000) | 16 (4,0) | 9 (3,8) | 13 (5,4) | 2 (1,7) | 2 (1,7) | 1 (3,5) |
| 9 (2.200) | 36 (9,0) | 18 (7,5) | 27 (11,3) | 3 (2,5) | 4 (3,0) | 2 (6,6) |
| 12 (3.850) | 62 (15,5) | 31 (12,9) | 49 (20,4) | 5 (4,3) | 6 (4,8) | 3 (10,3) |
| 20 (10.450) | 168 (42,0) | 84 (35,0) | 134 (55,8) | 13 (10,6) | 15 (11,7) | 7 (25,2) |
| 23 (13.750) | 220 (55,0) | 111 (46,3) | 174 (72,5) | 17 (13,6) | 20 (15,2) | 10 (32,8) |
| 26 (17.500) | 280 (70,0) | 141 (58,8) | 222 (92,5) | **22 (17,4)** | **25 (19,5)** | 12 (40,9) |

**Recomendada**: as colunas da tradicional são idênticas às da V3 (mesmas bases e mesmas sementes de reamostragem).

| Nível | Só torneio online 32 | Só torneio online 16 | Misto (dias) |
|---|---|---|---|
| 3 | 1 (1,3 h) | 1 (1,3 h) | 1 (3,4 h) |
| 6 | 4 (3,4) | 4 (3,5) | 1 (4,2) |
| 9 | 8 (6,8) | 9 (6,9) | 3 (9,4) |
| 12 | 14 (11,5) | 15 (11,7) | 4 (14,0) |
| 20 | 37 (29,8) | 40 (30,3) | 11 (36,0) |
| 23 | 49 (38,7) | 52 (39,9) | 14 (46,7) |
| 26 | **62 (49,3)** | **66 (50,3)** | 18 (58,9) |

**Avatares especiais (e)**: horas ESTIMADAS até os níveis 20, 23 e 26.
- V3, só tradicional online ≤ 6/dia: 35, 46 e 59 h.
- V3, só torneio online 32: 10,6, 13,6 e 17,4 h.
- V3, misto: 25, 33 e 41 h.
- Recomendada, só torneio online 32: 30, 39 e 49 h.
- Recomendada, misto: 36, 47 e 59 h.

Intervalos p10–p90 completos na saída bruta, seção (d)+(e).

**Perfil misto ("dia de jogo"):** 2 partidas tradicionais individuais + 4 tradicionais online + 1 torneio individual 16 + 1 torneio online 16. Dá ≈ 3,3 h por dia, abaixo do limite de 6 partidas online, então sem a redução ÷4.

## 6. Regra 2 (produção) × regra 3 na tradicional online, nas mesmas partidas (MEDIDO)
O XP já creditado não muda: o ledger é histórico. A comparação vale só para partidas novas.

| Posição (pontos medianos) | v2 média (com o −60 do K♥) | v2 sem / com K♥ | v3 média | v3 com pontos medianos |
|---|---|---|---|---|
| 1º (190) | 145,8 | 150 / 90 | 159,0 | 159 |
| 2º (65) | 120,1 | 130 / 70 | 132,7 | 133 |
| 3º (−50) | 97,8 | 115 / 55 | 113,2 | 113 |
| 4º (−200) | 71,0 | 100 / 40 | 93,3 | 94 |
| Qualquer posição | **108,9** | — | **124,8 (+14,6%)** | — |

**Quem leva o K♥**
- Hoje: 52,8 XP em média, contra 127,6 de quem não leva (−59%).
- Na v3: 109,3 contra 129,9 (−16%). A penalidade deixa de ser dupla, porque o −160 já entra pelo fDes.

As bases da tradicional são iguais na V3 e na recomendada.

## 7. Abuso (teto teórico do motor × medido; por hora = ESTIMADO)

**Partida de 9 mãos:** 0 XP em qualquer modalidade.

**Teto por mesa** (1º lugar com ≥650 pontos, fase inicial). É ≈1,4× a média medida em todas as modalidades: o fDes limita o ganho de conluio a +20%.

| Modalidade | Teto V3 | Teto rec. | Teto/h V3 | Teto/h rec. |
|---|---|---|---|---|
| Tradicional online | 180 | 180 | 432 | 432 |
| Torneio online 32 | 576 | 198 | 1.355 | 466 |
| Torneio online 16 | 504 | 190 | 1.163 | 438 |

**Conluio na tradicional online, 12 partidas por dia:** teto de 1.350 XP por dia (6 cheias + 6 ÷4).

**Campanha-teto** (1º com ≥650 pontos em todas as mesas), torneio online 32:
- V3: 2.851 XP, ou 1.677/h. Nível 26 com 7 torneios, ≈ 11,9 h.
- Recomendada: 980 XP, ou 576/h. Nível 26 com 18 torneios, ≈ 30,6 h.

**"Entrar no torneio online 32, jogar só a mesa inicial e sair"**
- V3: rende 3,2× uma partida tradicional online da mesma duração. O torneio não tem a redução diária ÷4.
- Recomendada: 1,1×.

**Torneio só com bots repetido:** individual credita só no progresso local, fora da conta e do ranking (contrato §3). Teto/h individual 32: 713 na V3, 534 na recomendada.

## 8. Recomendação (h)
**Motivo medido**
- O contrato credita **por mesa**.
- As bases 320/280 vieram da política de 24/11 (`apps/server/src/progresso/politicaDeXp.ts`), que pagava **uma vez por torneio**. Lá o dono registrou que o torneio deveria render "mais por evento e um pouco menos por minuto que a tradicional, para não virar a máquina de XP do jogo".
- Com as bases por mesa, o torneio online rende **3,5× por hora** (1.046 contra 299).
- O nível 26 (último avatar especial) cai em **≈ 17 h** só de torneio online 32, contra ≈ 59 h só de tradicional online.
- Sair depois da mesa inicial vale 3,2× uma partida tradicional.

**Proposta: `CONFIG_XP_V3_RECOMENDADA`**

| | Torneio online 32 | Torneio online 16 | Tradicional online | Torneio indiv. 32 | Torneio indiv. 16 | Tradicional indiv. |
|---|---|---|---|---|---|---|
| Bases | 110 | 105 | 100 | 60 | 55 | 50 |

Fatores, fases, trava das 10 mãos e curva: sem mudança.

**Efeito**
- A hierarquia estrita do contrato continua valendo em toda posição, fase e pontuação (testado).
- Por evento, o torneio continua bem acima: o campeão do online 32 leva 815 XP, cerca de 5 vitórias tradicionais.
- Por hora, o torneio fica ≈ 1,2× a tradicional (360 contra 299).
- O nível 26 passa a levar ≈ 49 h só de torneio online 32, perto das ≈ 59 h da tradicional.

`CONFIG_XP_V3` **continua com os valores do contrato**. A recomendada é só uma alternativa e não está ligada a nada.

**Pendências de decisão (fora do motor)**
- Nenhum limite diário cobre as mesas de torneio na regra 3. Mesmo com as bases recomendadas, depois de 6 partidas tradicionais o torneio rende 360/h contra 74/h da tradicional ÷4.
- Aplicar uma redução diária às mesas de torneio exige aprovação do titular.

## 9. Não verificado
- **Tempo real das partidas:** não há telemetria; todas as contas por hora são estimativa.
- **Habilidade humana diferente do Bot Normal:** um jogador melhor desloca a distribuição na direção dos tetos da §7.
- **Torneio online com 1 humano:** a duração não está documentada; foram usadas as de 2 humanos.
- **Regras do servidor:** participação de ≥60% das jogadas, sobreposição e abandono não são simulados.
- **Integração com o servidor e o banco:** não houve migration, outbox nem ledger.
