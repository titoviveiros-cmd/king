# KING — Parecer: duração dos torneios, pausas, intervalos e aceleração (27/11/2026)

Decisões de regra competitiva **não foram aplicadas**. Elas dependem de aprovação do dono. Nesta versão (0.2.1) entram só:
- a **conquista final**;
- o **"Pausar e continuar depois"** do torneio individual, um pedido do dono que não muda regra.

## 1. Fontes
- **CONFIRMADO, constantes do código:**
  - **mesa individual** (`apps/web/src/game/timings.ts`):
    - jogada de bot: 520 ms;
    - leitura da vaza: 1,15 s (2,7 s com castigo; 5,7 s na vaza do King);
    - fim de mão: 1,8 s;
    - placar da mão do Rei: 10,7 s;
    - distribuição: 1,02 s.
  - **servidor** (`apps/server/src/match/tempos.ts`, `torneio/coordenador.ts`):
    - prazo por jogada: 25 s; trunfo: 45 s;
    - cortesia do bot: 0,9 s;
    - piso do placar: 8 s; placar do Rei: 10,7 s;
    - chegada à mesa do torneio: 60 s;
    - teto do torneio em andamento: **4 h**.
- **Medições existentes, ACELERADAS (não são duração real):** os E2E rodam com tempos reduzidos (prazo de 1,5 s, piso de 0,3 s) e mão 10 de QA.
  - "Dois amigos e 14 bots até o campeão" leva 1,3 a 2,0 min.
  - O benchmark 16 × 32 (`4d8331b`) mede o servidor, não o jogador.
  - **Não foram usados como duração real.**
- **INFERÊNCIA, a variável dominante:** o tempo de decisão humano. Premissa de 2 a 6 s por jogada (mediana de 3,5 s), sem telemetria real disponível.

## 2. Duração estimada (INFERÊNCIA, da premissa acima e das constantes reais)
**Uma vaza:**
- **Individual (1 humano + 3 bots):** 3 × 0,52 s + 3,5 s + 1,15 s + 0,26 s ≈ **6,5 s** (entre 5 e 9 s).
- **Online, 2 humanos e 2 bots na mesa:** 2 × 3,5 s + 2 × 0,9 s + 1,15 s ≈ **10 s**.
- **Online, 4 humanos:** cerca de **15 s**.

**Uma mão** tem até 13 vazas; as negativas podem acabar antes. Por mão: individual ≈ 1,5 min; online com 2 humanos ≈ 2,3 min; online com 4 humanos ≈ 3,3 min.

**Uma partida (10 mãos):**

| Modalidade | Partida (10 mãos) | Partidas do finalista | Total até o campeão |
|---|---|---|---|
| A. 16, 1 humano + bots | ≈ 15 min (11 a 22) | 3 | **≈ 45 min (35 a 65)**. As mesas de bots levam segundos |
| B. 32, 1 humano + bots | ≈ 15 min | 4 | **≈ 60 min (45 a 90)** |
| C. 16, 2 humanos | 17 a 30 min (2 humanos na mesa) | 3 | **≈ 1,0 a 1,6 h**, mais a chegada de até 60 s por fase |
| D. 32, 2 humanos | idem | 4 | **≈ 1,3 a 2,1 h** |
| E. 3 ou mais humanos | até ≈ 33 min (4 na mesa) | 3 ou 4 | **≈ 1,6 a 2,3 h**. Cada fase espera a mesa **mais lenta** |

- **Humanos em mesas diferentes:** cada mesa anda sozinha, e a fase acaba com a última. Quem termina antes **espera**: é o maior "tempo morto" do online.
- **Abandono ou desconexão:** a ausência deixa a vez correr os 25 s e o servidor joga. Uma vaza com o ausente leva cerca de 25 s a mais, até o bot assumir de vez aos 5 min. Isso alonga a mesa só nos primeiros 5 min.
- **Teto de 4 h:** cobre bem os casos típicos (até cerca de 2,3 h). Ele **pode cortar** uma Copa de 32 legítima com jogadores muito lentos: com 20 s por jogada, a partida fica em cerca de 95 min, ou seja, mais de 6 h no total. **Recomendação (sem alterar):** manter as 4 h no 16 e avaliar 6 h, ou um teto por fase, no 32.

## 3. Política de pausas (recomendação)
- **Individual:**
  - **IMPLEMENTADO:** "Pausar e continuar depois", no painel do "Sair", sem prazo e na mesma mesa.
  - Já existiam a saída com os bots e a retomada exata depois de interrupção. Os três ficam reunidos num só painel, sem botões novos na mesa.
- **Multiplayer:**
  - **A. Saída temporária:** já é o comportamento (5 min de ausência, o servidor joga a vez enquanto isso, volta ao mesmo assento). Proposta: mostrar o tempo que resta na tela de "Voltar ao torneio".
  - **B. Saída definitiva:** proposta de um botão "Sair do torneio" com confirmação, que encerra a ausência na hora (o bot assume de vez, sem XP, os demais seguem). Hoje, só esperando os 5 min.
  - **C. Pausa coletiva:** **não recomendada agora.** Se aprovada, as condições seriam:
    - até 60 s;
    - só no placar entre mãos;
    - todos os humanos ativos da mesa concordando;
    - 1 por partida e por mesa;
    - não conta como atividade e não renova o prazo de 5 min;
    - retomada automática ao fim;
    - impacto: a fase pode atrasar até 60 s por mesa.
- **D. Intervalo entre fases:**
  - hoje há uma janela de chegada de até 60 s à mesa seguinte;
  - **proposta:** contagem visível de 45 a 60 s, "Estou pronto" para começar antes e início automático ao fim;
  - impacto: até 3 min no 32;
  - a espera entre fases **não conta como abandono** (a contagem de inatividade fica pausada, já implementado).
- **E. Todos ausentes:** encerramento seguro aos 5 min (já implementado). Batimento, reconexão e jogada de bot não renovam o prazo.

## 4. Aceleração sem mudar regra (estimativas por partida de 10 mãos)
| Alternativa | Ganho estimado | Limitação |
|---|---|---|
| 1. Clássico (hoje) | — | — |
| 2. Bot mais rápido (520 → 350 ms no individual; 900 → 600 ms no online) | cerca de 1 min (individual); cerca de 1,3 min (online, 2 bots) | Menos tempo para acompanhar a carta do bot |
| 3. Leitura da vaza mais curta (1,15 → 0,8 s, exceto castigo e King) | cerca de 45 s | Afeta a legibilidade; os pisos do Rei ficam |
| 4. Intervalos mais eficientes ("Estou pronto" coletivo) | 0,5 a 2 min por fase | Depende de todos tocarem |
| 5. Menos mãos | Grande | **Muda a regra oficial: não recomendado e não feito** |

O tempo humano domina (cerca de 55% da vaza no individual). Ganhos reais só vêm de **intervalos** e **esperas entre mesas**.

## 5. Informação na criação do torneio (proposta, não implementada)
- **Participantes:** 16 ou 32.
- **Mínimo de humanos:** 2 no online.
- **Partidas do finalista:** 3 ou 4.
- **Duração estimada:** mostrar só depois de medir com telemetria real; hoje é inferência.
- **Pausa e retomada:** no individual, "Pausar" sem prazo. No online, ausência até 5 min; depois o bot assume.

## 6. Impacto no servidor e nos jogadores
- **Nesta versão:** nada mudou no servidor.
- **Se as propostas forem aprovadas:**
  - pausa coletiva e intervalo usam os timers que já existem, sem processamento contínuo;
  - a saída definitiva libera o assento mais cedo, o que reduz o tempo morto dos demais.

## 7. Decisões de produto pendentes
1. Teto de 4 h no 32: manter, ou 6 h, ou teto por fase?
2. Saída definitiva explícita no online?
3. Pausa coletiva: sim ou não, e com quais limites?
4. Intervalo entre fases de 45 ou 60 s, com "Estou pronto"?
5. Mostrar o prazo de volta no online?
6. Acelerar bots e leitura (alternativas 2 e 3)?
7. Coletar telemetria de duração para trocar as estimativas por medição?
