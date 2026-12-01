# KING 0.2.2 — gestão do tempo dos torneios (27/11/2026)

Base: a 0.2.1 (`6cfe4fa`). Ela traz a conquista final e o "Pausar" no torneio individual.
Servidor: o de `96631d8` mais as mudanças abaixo, todas no mesmo branch `feat/torneio-tempo-022`.

**A web 0.2.2 exige o servidor 0.2.2 para o torneio online.** O protocolo continua na versão 3, porque as mensagens são aditivas: um servidor anterior recusa as mensagens novas ("Mensagem desconhecida") e não fecha intervalo nenhum. O torneio online continua atrás de `VITE_KING_TORNEIO_ONLINE=1`.

> **Regra 1 substituída em 01/12/2026 pelo dono.** No torneio individual, "Sair (os bots terminam)" virou **"Encerrar mini-torneio"**: pede confirmação, apaga o torneio (mesmo de quem já se classificou) e não cria campeão nem resultado. Só a pausa ou uma interrupção involuntária permite continuar. A pergunta também aparece entre as partidas. O torneio online não mudou.

## Regras implementadas (decisões do dono, 27/11/2026)

1. **Individual, sem mudança.** Continua sem prazo, com as opções "Continuar jogando", "Pausar e continuar depois" e "Sair (os bots terminam)". A telemetria só mede.
2. **"Sair" no online: um painel com 3 opções.**
   - **A. Continuar jogando:** já vem focado. Escape ou toque fora escolhe esta opção.
   - **B. Ausentar-me (volto em até 5 min):**
     - o servidor marca a ausência na hora, pelo relógio dele, e o bot joga pela pessoa com a cortesia curta;
     - o servidor devolve o prazo, e a pessoa vai para a tela de entrada, onde aparece "Voltar ao torneio · prazo m:ss";
     - na volta, a pessoa cai na chave e a mesa não reabre sozinha: ela toca "Ir para a mesa".
   - **C. Abandonar o torneio:** pede uma 2ª confirmação ("Não, voltar" já focado).
     - O servidor declara o abandono na hora, o bot assume de vez e a volta é recusada (4014).
     - Os demais seguem jogando. A tela mostra "Você saiu do torneio" e a chave como estava, avisando que ela não se atualiza.
   - **Sem pausa coletiva.**
3. **Contador de volta do servidor** (`TORNEIO_PRAZO`):
   - o servidor calcula só com as marcas que ele mesmo gravou (ausência e inatividade) e reenvia a cada ronda;
   - recarregar, reconectar ou bater ponto não renova nada;
   - sem contador correndo, o servidor manda `null` e nenhuma contagem aparece;
   - quando o prazo zera, a tela diz que está aguardando a confirmação do servidor;
   - depois do prazo, a volta some e um aviso discreto aparece.
4. **Intervalo entre fases, de até 60 s** (`LIMITES.intervaloEntreFasesMs`):
   - **Quando começa:** depois do resultado oficial de TODAS as mesas da fase. A fase seguinte é montada e aparece na chave, mas nenhuma mesa abre.
   - **Na tela:** a contagem do servidor (`TORNEIO_INTERVALO`), quem está pronto e o botão "Estou pronto".
   - **Início antes do prazo:** quando todos os humanos elegíveis estão prontos. Elegível é o humano que está na fase seguinte e não abandonou.
   - **Início automático:** aos 60 s.
   - **Quem não atrasa:** bots e eliminados. Sem humano elegível, não há intervalo.
   - **Não conta como inatividade:** a inatividade continua pausada entre mesas.
   - **Ausência:** continua contando.
   - **Reinício do servidor:** o intervalo fica gravado com um `ate` absoluto e não é renovado. Se o fim já passou, as mesas abrem no boot.
   - **Teto de 4 h** no meio do intervalo: o torneio é interrompido de forma limpa.
5. **Integridade do XP:**
   - nada mudou em crédito: o torneio online não credita XP nesta entrega e o XP continua desligado;
   - a saída voluntária é um abandono, logo sem crédito;
   - torneio interrompido não credita;
   - nenhuma migration, economia ou D6 foi tocada.

## Telemetria mínima, sem PII

- **Servidor:** no fim de cada torneio, uma linha `[torneio:duracao] {json}` no log. A linha traz:
  - formato, status, quantidade de humanos e fases jogadas;
  - duração total, de cada fase e de cada mesa com humano;
  - espera média entre mesas e duração dos intervalos;
  - abandonos por prazo e saídas voluntárias.
  - Não vai nenhuma conta, nome, código, carta ou token. Um teste confere as chaves e a ausência de PII.
- **Web, individual:** o evento `tournament_finished` vai pelo analytics neutro. Ele leva:
  - `modalidade`, `formato`, `campeao`, `partidas`;
  - `jogo_s`: o tempo com a mesa na tela e visível;
  - `fora_s`: pausa, telas e app fechado;
  - `pausas` e `saidas_bots`.
- **Garantias do evento:** um evento por torneio, com esquema fechado. A chave local (formato:semente) nunca sai do aparelho.
- **Onde não envia:** sem `VITE_POSTHOG_*` (testes, builds de E2E e homologação LAN), o adaptador é o silêncio. Nenhum dado artificial chega a painel.

## Duração: medição (motor real) e propostas — NADA APLICADO

`node scripts/medir-tempo-artificial.mjs 200` joga 200 partidas reais de 10 mãos, com Bot Normal e as sementes 1000 a 1199. Média por partida: 10 mãos, 122,3 vazas e 489,3 jogadas.

O tempo artificial é o que a mesa espera por si mesma: bot "pensando", leitura da vaza, fim de mão e distribuição. A conta é um LIMITE INFERIOR, porque castigo e King usam a leitura comum e o tempo humano fica fora.

| Mesa | Hoje | Proposta | Ganho por partida |
|---|---|---|---|
| Individual (bot 520 ms) | **359,7 s** | 297,3 s (bot 350 ms) | −62 s |
| Online, 2 humanos e 2 bots (cortesia 900 ms) | **440,8 s** | 367,5 s (cortesia 600 ms) | −73 s |

- **Por que não foi aplicado:** essas constantes são as MESMAS das partidas tradicionais. A ordem foi não alterar as partidas tradicionais nem fazer mudança agressiva sem antes mostrar o efeito.
- **Se aprovado:** criar constantes próprias do torneio, ou um "ritmo rápido" opcional só no individual.
- **Leitura da vaza, placar e tempo de decisão humano:** intocados.
- **Teto de 4 h:** fica como está. A medição real (a telemetria acima) é o que vai sustentar ou não a mudança.

## Testes

- **Servidor, regra pura:** `torneio/tempoEntreFases.test.ts` (21 testes).
- **Servidor, sala real:** `rooms/torneioTempo.test.ts`:
  - intervalo com prontos, abertura automática e elegibilidade;
  - saída definitiva;
  - ausência;
  - volta sem jogar não renova.
- **Suíte anterior do servidor:** roda sem o intervalo (setup `src/testes/semIntervalo.ts`), sem mudança de regra.
- **Web:**
  - `online/tempoDoTorneio.test.tsx`: prazo, intervalo e painel;
  - `tempoDoTorneioSolo.test.ts`: telemetria;
  - `consultaDaChave.test.tsx`: atualizado para o VOLTAR, que agora abre o painel.
- **Ponta a ponta:** `tests-torneio/tempoDoTorneio.spec.ts`, com dois navegadores e o servidor compilado. O intervalo é de 5 s no servidor de E2E.
