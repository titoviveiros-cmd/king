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
   │                         │  disco:  torneio/armazem.ts (KING_TORNEIO_DIR, opcional)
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
  assentos nascem com dono (conta do humano ou bot), semente vem do torneio, só a conta dona entra no
  assento, ausente vira ASSISTIDO, queda não libera assento, sala não morre órfã e o fim vai ao
  coordenador — **nunca ao progresso** (torneio online não gera XP nesta entrega).
* **A mesa de torneio só nasce por bilhete.** `client.create("king", { mesaDoTorneio })` com bilhete
  inexistente/usado/vencido é recusado (4008). Configuração (jogadores, semente, canal de resultado)
  nunca viaja pela rede.

## 2. Estados e transições

Torneio: `lobby → andamento → encerrado` (ou `→ interrompido` por expiração/mesa perdida demais).

Mesa: `pendente → jogando → encerrada`. `jogando` tem uma **chave de tentativa**; só a sala aberta com
ela pode registrar resultado. Sala perdida sem resultado → `pendente` de novo (recomeça do início,
mesma semente) até `tentativasPorMesa` (3); depois disso o torneio é interrompido, sem inventar nada.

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

## 5. Persistência e recuperação

`KING_TORNEIO_DIR` (opcional) liga o armazém em disco: um JSON por torneio, escrita atômica
(`.tmp` + rename), modo 0600, gravado a cada mudança. No boot, torneios `andamento` são reabertos pelo
**mesmo código**; resultados confirmados voltam idênticos; mesas em jogo recomeçam do início com a
mesma semente (nova tentativa). Arquivo truncado/adulterado/com classificação forjada é descartado.
**Sem a variável, não há recuperação após reinício** — o boot diz isso no log.

Prova: `rooms/torneio.test.ts` → "o torneio gravado em disco é reaberto pelo MESMO código…" (derruba
todas as salas, relê o disco, os humanos voltam pelo código e o torneio termina).

**Não há migration.** Nenhuma tabela nova no Supabase, nenhuma RLS nova: o estado do torneio é
operacional e fica no processo/disco da VPS.

## 6. Implantação (NÃO executada — exige autorização)

1. Merge da PR (depois do PR #16, ou em qualquer ordem: os dois não tocam os mesmos arquivos de regra;
   conflitos esperados só em comentários de `KingRoom.ts`/`tempos.ts` — ver PR).
2. Servidor: deploy do SHA na VPS (fluxo de sempre). Opcional para recuperação: criar
   `/var/lib/king/torneios` (dono = usuário do PM2, 0700) e declarar `KING_TORNEIO_DIR` no ambiente
   do PM2 — sem isso o torneio funciona, só não sobrevive a reinício.
3. Web: publicação Vercel. O botão "🏆 Mini-torneio online" só aparece com identidade configurada.
4. Rollback: web anterior (some o botão); servidor anterior (sala `torneio` deixa de existir — clientes
   novos recebem erro de sala, nenhum dado a migrar).

Ordem recomendada: **servidor antes da web** (web nova com servidor antigo mostraria o botão e
receberia "sala não encontrada").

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
* `apps/web/tests-torneio/torneio.spec.ts` — Playwright, dois navegadores independentes, 667×375,
  800×360, 852×393 (`npm run test:e2e:torneio`).
