# KING — Mini-torneio online (multiplayer)

Mini-torneio (16) e Copa Completa (32) disputados pela internet: de 2 até 16/32 humanos com conta
verificada, vagas restantes com Bot Normal, a mesma chave, as mesmas regras e o mesmo desempate do
torneio solo. **O servidor é a autoridade absoluta do torneio.**

Branch: `feat/minitorneio-online` (a partir de `main` 6fa85c5). Independente do PR #16.

## 1. Desenho

```
cliente (web)                        servidor (processo único, ver ecosystem.config.js)
─────────────                        ───────────────────────────────────────────────────
ModoTorneioOnline ──ws──► TorneioRoom  (sala "torneio": lobby, chave, coordenação)
   │                         │  regra: torneio/coordenador.ts (puro)
   │                         │  disco:  torneio/armazem.ts (/var/lib/king/torneios sob o PM2 — obrigatório)
   │                         │
   │                         ├─ mesa SEM humano → motor (partidaDeBots), em fatias, no próprio processo
   │                         └─ mesa COM humano → depositarMesa(cfg) → bilhete de uso único
   │                                              matchMaker.createRoom("king", { mesaDoTorneio: bilhete })
   │                                                         │
MesaDoTorneioOnline ──ws──────────────────────────► KingRoom em modo "mesa de torneio"
   (Mesa multiplayer de sempre)                       └─ fim da partida → cfg.aoTerminar(fatos do motor)
                                                                           → coordenador registra
```

* **Regras compartilhadas, sem cópia.** Sementes, cadeia de desempate (`classificar`), validação dos
  fatos (`fatosValidos`), cruzamento da chave e a mesa só de bots foram MOVIDOS de
  `apps/web/src/torneio/` para `packages/engine/src/torneio.ts`. O torneio solo reexporta pelos nomes
  antigos (suíte do torneio solo inalterada e verde); o servidor importa do motor.
* **KingRoom reaproveitada.** Um campo `#torneio` (nulo em sala comum) liga o modo mesa de torneio:
  assentos nascem com dono (conta do humano ou bot), cartas do servidor (`match/baralho.ts`), só a conta dona entra no
  assento, ausente vira ASSISTIDO, queda não libera assento, sala não morre órfã e o fim vai ao
  coordenador — **nunca ao progresso** (torneio online não gera XP nesta entrega).
* **A mesa de torneio só nasce por bilhete.** `client.create("king", { mesaDoTorneio })` com bilhete
  inexistente/usado/vencido é recusado (4008). Configuração (jogadores, canal de resultado)
  nunca viaja pela rede.

## 2. Estados e transições

Torneio: `lobby → andamento → encerrado` (ou `→ interrompido` por expiração/mesa perdida demais).

Mesa: `pendente → jogando → encerrada`. `jogando` tem uma **chave de tentativa**; só a sala aberta com
ela pode registrar resultado. Sala perdida sem resultado → `pendente` de novo (recomeça do início,
cartas novas) até `tentativasPorMesa` (3); depois disso o torneio é interrompido, sem inventar nada.

Registro de resultado (`registrarResultado`):

| caso | efeito |
|---|---|
| chave da tentativa atual + fatos válidos | `registrado` (classifica pela cadeia oficial; se a fase fechou, monta a próxima ou declara campeão **na mesma chamada**) |
| mesma mesa, mesmos fatos, mesma partida | `duplicado` (nada muda) |
| mesa já com resultado, fatos diferentes | `contraditorio` (o primeiro vale) |
| chave antiga / mesa não aberta | `chave-invalida` |
| fatos que não fecham com as regras | `invalido` |

A fase seguinte só é montada quando **todas** as mesas da fase têm resultado confirmado; as mesas de
uma fase progridem independentes.

## 3. Protocolo (aditivo — `PROTOCOL_VERSION` inalterado)

Sala `torneio`, opções `{ protocolVersion, accessToken, nick, avatar, formato? }`.

* Cliente → servidor: `TORNEIO_AVATAR {avatar}`, `TORNEIO_CONFIRMAR {confirmado}`, `TORNEIO_INICIAR {}`,
  `TORNEIO_SAIR {}`. Qualquer outra mensagem é recusada (`INVALID_MESSAGE`) — o cliente não tem como
  falar de resultado, classificação ou avanço.
* Servidor → cliente (só para a própria pessoa): `TORNEIO_VOCE {participanteId, anfitriao, recoveryToken}`,
  `TORNEIO_SUA_MESA {mesaId, fase, codigo}`, `TORNEIO_RECUSA {code, message}`.
* Estado sincronizado: código, formato, status, fase, campeão, participantes (índice, nome, bicho,
  humano/bot, conectado, confirmado, anfitrião, eliminado) e mesas (assentos, estado, ordem, pontos,
  desempates). **Sem `playerId`, sem semente, sem chave de tentativa** (teste: "o estado público não
  carrega conta de ninguém").
* Códigos novos: 4006 exige conta · 4007 não é desta mesa · 4008 mesa forjada · 4009 já começou ·
  4010 cheio · 4011 limite (capacidade/ritmo) · 4012 já em outro torneio · 4013 inválido.
* Código do torneio: **6 dígitos** (a sala comum tem 4; não colidem).

## 4. Segurança e políticas

* JWT verificado no servidor (mesmo verificador da sala comum, ES256/RS256 via JWKS do Supabase).
  Convidado anônimo do Supabase é conta verificada e participa. Servidor sem provedor de identidade
  não oferece torneio (4006).
* Código ≠ credencial: depois do início só entra participante humano do elenco (4009); na mesa, só a
  conta dona do assento (4007).
* Uma conta, uma vaga: reentrar reconhece a mesma inscrição; a conexão nova substitui a antiga.
  Uma conta, um torneio ativo (4012).
* Ritmo: 3 criações por conta a cada 10 min; 8 mensagens/s por conexão; teto de 12 torneios vivos.
* Desistência/abandono: no lobby, sair libera a vaga (anfitrião passa ao inscrito mais antigo);
  depois do início, a vaga é da pessoa até o fim. Quem não chega à mesa em 60 s, ou cai, é ASSISTIDO
  (o servidor joga por ele pelo mesmo caminho do multiplayer) e retoma ao voltar. Anfitrião que sai
  depois do início não interrompe nada (ele não tem poder depois do início).
* Sem humanos classificados: as mesas restantes são só de bots e o motor as joga até o campeão.
* Expiração: lobby não iniciado em 30 min → encerrado e fechado; torneio com mais de 4 h →
  interrompido (chave visível por 15 min); encerrado → sala e arquivo descartados após 15 min.
* Logs: nenhum token, nenhuma conta — só id de mesa e o efeito.
* **Sem XP, sem prêmio, sem nova fonte de economia** (testes: `creditos` vazio em todos os torneios).

## 5. Persistência e recuperação (OBRIGATÓRIA em produção)

**Onde.** Sob o PM2 o servidor grava em **`/var/lib/king/torneios`**. O caminho está no CÓDIGO
(`torneio/configuracao.ts`), não numa variável de shell, por isso sobrevive a `pm2 restart`,
`pm2 resurrect`, reboot, deploy transacional e rollback. `KING_TORNEIO_DIR` só sobrepõe, de forma
explícita (caminho absoluto). Fora do PM2 (máquina local, CI, smoke e testes) é memória, e o boot diz
isso. `/etc/king/server.env` **não** foi tocado: continua aceitando só chaves de identidade.

**Conferência no boot (antes de escutar).** O diretório precisa:
- existir e não ser link simbólico;
- pertencer ao usuário do processo;
- ter permissão **0700**;
- aceitar a sonda criar → gravar → fsync → renomear → ler → apagar, sem resíduo.

Se qualquer item falhar, o servidor **sai com 78** e nunca cai em memória em silêncio. O deploy faz a
mesma conferência **antes do restart** (`scripts/conferir-torneios.mjs`, usando o próprio artefato);
se ela reprovar, aborta com o servidor antigo intacto.

**Gravação.** Cada mudança gera uma gravação síncrona: lobby, avatar, confirmação, início, abertura de
mesa, resultado, avanço, campeão e expiração. Os passos são:
1. grava `<id>.json.tmp` (0600, `O_NOFOLLOW`, `O_EXCL`) e faz fsync do arquivo;
2. faz `rename` sobre `<id>.json`;
3. faz fsync do diretório.

Uma queda de energia deixa a versão anterior inteira ou a nova inteira, nunca um meio-termo. Tamanho
medido: 8,6 kB por Copa encerrada; teto de 1 MiB por arquivo.

**Leitura.** Só é lido arquivo regular `<uuid>.json`, sem seguir link. O conteúdo passa por duas
validações:
- forma;
- coerência: contas únicas, sementes rederivadas, chave refeita pelo cruzamento oficial, campeão igual
  ao 1º da final, estados de mesa coerentes.

O que for ilegível vai para **quarentena** (`.ilegivel`, apagada após 7 dias) e nunca é carregado. O
`.tmp` órfão de uma gravação interrompida é apagado. Permissão aberta por fora é fechada de novo.
Nenhum conteúdo vai para o log.

**Recuperação (`recuperarTorneios`, depois do listen).**
- **Lobby no prazo:** mesmo código, mesmas inscrições, confirmações e anfitrião.
- **Andamento:** resultados confirmados idênticos. Cada mesa que estava em jogo recomeça do início com
  **cartas novas** e **chave nova**, de modo que a sala antiga nunca registra nada. O reinício **não
  consome** tentativa da mesa.
- **Encerrado ou interrompido:** volta só pelo que resta dos 15 min de retenção.
- **Vencido enquanto o servidor estava fora:** é encerrado, apagado e **contado no log**.
- **Recuperação chamada duas vezes:** não abre duas salas do mesmo torneio.
- **Código do torneio ocupado:** a reabertura falha e o arquivo fica para o próximo boot. O código nunca
  é trocado em silêncio.

**Encerramento do processo.** No `onBeforeShutdown` do servidor, a saída das conexões não desinscreve
ninguém, a queda das mesas não conta como mesa perdida e nenhum arquivo é apagado. O arquivo só sai
quando o torneio acaba de verdade: lobby esvaziado, expiração ou fim da retenção.

**Disco falhando** (ENOSPC, permissão): o torneio em curso segue em memória, com erro no log, e
**nenhum torneio novo abre** até uma gravação voltar a funcionar.

**Não há migration.** Nenhuma tabela, RLS ou credencial nova no Supabase.

## 6. Publicação — ordem segura (NADA executado; cada passo exige autorização própria)

Há dois fatos que tornam esta ordem obrigatória:
- A **main publica a web sozinha** na Vercel.
- O PR #19 nasceu da main antiga (6fa85c5) e **não tem o XP v2** do PR #16.

Os portões de artefato do `deploy-vps.sh`, tanto o da branch de deploy (a35b63c) quanto o do PR #16
(496428d), **reprovam** o artefato do PR #19 sozinho: faltam a captura do Rei, a regra 2, a porta v2
e a troca de ocupante. Além disso, a branch de deploy não avança para ele por fast-forward. A web tem
o interruptor `VITE_KING_TORNEIO_ONLINE`: sem `1`, o botão não aparece.

| # | Passo | Prova antes de seguir | Rollback |
|---|---|---|---|
| 0 | **Diretório na VPS**, uma vez, com o usuário do PM2: `sudo install -d -m 0700 -o <usuario-do-pm2> -g <usuario-do-pm2> /var/lib/king/torneios` | `node scripts/conferir-torneios.mjs` → `ok` (com o artefato novo) | `sudo rmdir /var/lib/king/torneios` (vazio) |
| 1 | Concluir o **PR #16** (F′ real, merge, D′/E′) | CIs do SHA; deploy aprovado; XP v2 conferido | o do próprio PR #16 |
| 2 | **Atualizar o PR #19 com a main nova** (merge da main na branch, nunca force push) | CIs no SHA; suíte local da integração; tempos 5200/5700/10700 e portões de XP no `deploy-vps.sh` | reverter o merge na branch |
| 3 | **Deploy do servidor** do SHA integrado (FF da branch de deploy + `deploy-vps.sh`) | portões de artefato (XP v2 + torneio) e `conferir-torneios` **antes** do restart; contrato pós-restart; log `persistência em disco … 0700 conferidos` | automático do script (volta ao SHA anterior; os arquivos de torneio ficam intactos) |
| 4 | **Merge do PR #19** na main → Vercel publica a web **sem o botão** (interruptor desligado) | Production idêntica para o jogador; CIs da main | Instant Rollback da Vercel |
| 5 | **Ligar** `VITE_KING_TORNEIO_ONLINE=1` na Vercel (Production) e republicar | criar e entrar num torneio com 2 contas reais em aparelhos diferentes | apagar a variável e republicar (o botão some; o servidor segue intacto) |

Rollback do servidor depois do passo 3: o código anterior não conhece torneio e **não toca** o
diretório. Ao voltar para a versão com torneio, o que ainda estiver no prazo é reaberto e o que venceu
é contado e apagado.

## 7. Testes

* `apps/server/src/torneio/coordenador.test.ts` — regra pura: 16/32 com 2, 3, 4, 9, 12, 16, 32
  humanos; bots completam; humanos na mesma mesa e em mesas diferentes; 2 por mesa; cruzamento;
  desempate pela cadeia oficial; idempotência; resultado contraditório; fatos forjados; chave de
  tentativa; corrida; mesa perdida; expiração; persistência ida-e-volta; arquivo adulterado.
* `apps/server/src/rooms/torneio.test.ts` — servidor Colyseus real, WebSocket real, tokens ES256
  reais, humanos sintéticos jogando carta a carta pela própria visão: entrada/autorização, lobby,
  torneios completos de 16 (2 humanos na mesma mesa; 3 em mesas diferentes) e de 32 (4 humanos),
  anfitrião saindo, queda e volta à mesma cadeira, troca de conexão, abandono assistido, fraude,
  convidado anônimo, recuperação após reinício, expiração, sala comum intacta, **zero XP**.
* `apps/server/src/rooms/torneioCarga.test.ts` — 2 Copas + 2 mini-torneios simultâneos com 24 humanos
  sintéticos (prazos acelerados): isolamento, custo medido, zero XP.
* `apps/web/src/torneio/online/estado.test.tsx` — leitura do estado e chave ao vivo.
* `apps/server/src/torneio/armazem.test.ts` — disco real: atomicidade, 0600, link simbólico, travessia,
  .tmp órfão, quarentena, coerência, configuração e sonda.
* `apps/server/src/rooms/torneioRecuperacao.test.ts` — reinício do processo: lobby, final, Copa com dois
  reinícios, retenção, vencido fora do ar, recuperação dupla, rollback, disco falhando.
* `scripts/ops/torneio-persistencia.test.mjs` — portão do deploy e boot sob "PM2" saindo com 78.
* `apps/web/tests-torneio/torneio.spec.ts` — Playwright, dois navegadores independentes, 667×375,
  800×360, 852×393 (`npm run test:e2e:torneio`).
