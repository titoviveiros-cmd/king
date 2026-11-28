# KING 0.2.3 — a experiência do XP e a velocidade dos torneios (28/11/2026)

**Base:** 0.2.2 (`2b28b90`).
**Branch:** `feat/xp-celebracao-023`, local.
**Política proporcional (PR #20):** NÃO ativada.
**Economia:** não modificada.
**Migrations:** nenhuma aplicada.

## 1. Auditoria: por que o XP não era celebrado

| Informação | Fonte oficial | Onde aparecia |
|---|---|---|
| XP de uma partida | `xp_eventos.xp_delta` (livro de XP, um lançamento por `partida_id`) | Placar Final do multiplayer: texto "+N XP" estático |
| Total, nível, barra | view `meu_progresso` (`nivel_de` e `xp_para_nivel` no banco) | Home (card) e Placar Final: barra estática |
| Composição (Rei, redução diária) | `xp_composicao` | Placar Final |
| Sequência de dias | `meu_progresso.sequencia_*` | Home e Placar Final |
| Itens da coroa | `cosmeticos.ts` (nível exigido, espelho do banco) | Home: "NOVO ITEM DESBLOQUEADO!" (uma vez por item e conta) |
| Recordes | `recordes.ts` | Celebração de novo recorde |

**Causa:** o crédito real já chegava à tela, mas de propósito "em tom menor" (bloco estático, último da coluna). Não existia celebração de subida de nível; a única celebração era a dos itens, na Home, desligada do momento do ganho.

**Modalidades:**
- **A. Tradicional online (v2):** OPERACIONAL. Credita até 150 XP por partida.
- **B. Torneios (política proporcional):**
  - pronta no PR #20 e DESLIGADA, com bases 320/280/250/220/100/50 e multiplicadores por colocação;
  - lançamento único por `(torneio_id, player_id)`;
  - na web ainda não há leitor do crédito do torneio. Para existir, o cliente precisa do id do torneio ou de uma leitura por código.
- **C. Individual:** NÃO credita. Falta a validação pelo servidor (seção 5).

## 2. O que foi implementado

- `game/celebracaoDoXp.ts`, núcleo puro:
  - monta o resultado a partir do lançamento e do progresso relido;
  - referência estável `partida:<id>` / `torneio:<id>`;
  - reserva "uma vez por lançamento, por conta, neste aparelho";
  - mantém as pendências do crédito atrasado.
- `ui/CelebracaoDoXp.tsx`:
  - **EXPERIÊNCIA CONQUISTADA:** contagem até o valor oficial (cerca de 0,9 s, depois para), nível, barra animada de onde a pessoa estava até onde ficou, e "faltam N";
  - **SUBIDA DE NÍVEL:** coroa, confetes da conquista do torneio, "Nível A → B", itens que a subida realmente liberou, um só painel mesmo para vários níveis, fechado por toque, Escape ou "Continuar".
- **Placar Final:**
  - na primeira vez do lançamento aparece a experiência animada; numa recarga, o bloco estático de sempre;
  - a subida de nível abre depois da encenação e do novo recorde;
  - os itens mostrados são marcados como celebrados, e a Home não repete.
- **Home:** o crédito que chegou depois (busca do placar esgotada, ou app fechado) é relido pelo leitor oficial e celebrado uma vez. Aqui não aparece "A → B", porque o progresso atual pode somar outras partidas.
- **Torneios:** `ConquistaFinal` e `ConquistaOnline` aceitam `xp`, mas ninguém o passa enquanto a política está desligada.
- **Simulação de homologação:** `?demo-xp`, só com `VITE_KING_DEMO_XP=1`, que está só em `.env.e2e-torneio`.
  - Dados fictícios, ditos na tela como tais.
  - O bundle de produção não contém o arquivo. Conferido no build: 0 ocorrências de "SIMULAÇÃO", "DemoDoXp" e "demo-xp".

## 3. Segurança e idempotência

- A animação nunca escreve: lê `xp_eventos` e `meu_progresso`. O valor é o `xp_delta` do lançamento, nunca a diferença do saldo.
- **Estados do crédito:**
  - "Confirmando o XP…": pendente;
  - "XP em confirmação · aparece na Home": não confirmado, fica pendente neste aparelho;
  - XP 0 ou partida sem lançamento: nada aparece;
  - local, solo e torneio: não elegíveis, sem busca.
- **Contra repetição:** `king:xp:celebrados` por conta, com as últimas 200 referências e a reserva feita no mesmo instante em que aparece. Cobre recarga, reconexão, fechamento do app, reenvio, troca de tela e outra aba (salvo duas abas no mesmo milissegundo).
- **Isolamento:**
  - por `player_id`;
  - pendências relidas sob a sessão atual: o RLS de `xp_eventos` não deixa uma conta ler o lançamento da outra;
  - pendências expiram em 7 dias (no máximo 10).
- **Limitações declaradas:**
  - outro aparelho da mesma conta pode mostrar uma vez também. A solução proporcional seria uma coluna `celebrado_em` no lançamento, com migration (não aplicada);
  - se outro crédito da mesma conta cair entre este e a releitura do progresso, a subida pode ser atribuída a esta partida. O valor ganho continua exato.
- **Nível anterior:**
  - **v2:** no máximo uma subida por partida (crédito de até 150 contra custo de 100 ou mais por nível) e sem fórmula de nível no cliente;
  - **torneio:** exige o `nivelAntes` oficial do crédito.
- **Bots:** a regra v2 do banco zera o XP de abandono (`participou` falso). Quem informa `participou` é o servidor da partida: está inalterado e não foi reauditado nesta rodada. A celebração só mostra o que o lançamento disser.

## 4. Velocidade dos torneios: aplicada só neles

| Constante | Tradicional | Torneio |
|---|---|---|
| Passo do bot, individual (`botPasso`) | 520 ms (inalterado) | `botPassoNoTorneio` 350 ms (só a mesa do mini-torneio) |
| Cortesia do bot, servidor (`cortesiaDoBot`) | 900 ms (inalterado) | `cortesiaDoBotNoTorneio` 600 ms (só mesa de torneio; vale a menor das duas) |

Medição pelo mesmo método (`scripts/medir-tempo-artificial.mjs`, 200 partidas reais, sementes 1000 a 1199, limite inferior), em espera artificial por partida:
- **Individual:** 359,7 s → 297,3 s (−62,4 s). Com 3 a 4 partidas por torneio, cerca de −3 a −4 min por torneio.
- **Online com 2 humanos:** 440,8 s → 367,5 s (−73,3 s).

Vez humana, leitura da vaza, fim de mão, placar, número de mãos, contratos e pontuações ficaram intocados. O teto de 4 h foi mantido.

## 5. XP individual: o caminho mais eficiente (proposta, não iniciada)

O cliente já grava o registro exato de jogadas, usado na retomada do torneio (`acoes`). O motor é determinístico: semente + jogadas reproduzem a partida.

1. **Semente emitida pelo servidor:** um bilhete assinado e de uso único ao iniciar, para ninguém escolher semente.
2. **Envio no fim:** bilhete + registro de jogadas.
3. **Replay no servidor (motor oficial):**
   - cada carta humana tem de ser legal;
   - cada jogada de bot tem de ser a do Bot Normal;
   - colocação calculada pelo servidor.
4. **Crédito:** pela política aprovada (base 50 × colocação), com `motivo='individual_concluido'` (migration), limite diário/anti-farm e idempotência por bilhete.

Custo: um endpoint, a migration e testes. Nenhuma mudança na mesa.

## 6. Sequência de publicação (nada disso foi feito)

| # | Etapa | Depende de |
|---|---|---|
| 1 | Homologação física da 0.2.3 (2+ celulares, LAN) | — |
| 2 | Servidor 0.2.3 na VPS, com backup e rollback ensaiado | 1 |
| 3 | Deployment protegido da web 0.2.3 (R1) | 2 (a web exige o servidor 0.2.3 para o torneio online) |
| 4 | Validação web + servidor no ambiente protegido | 3 |
| 5 | Promote público autorizado | 4 + autorização expressa |
| 6 | Monitoramento e rollback pronto | 5 |
| 7 | Ativação do XP proporcional (migration + flags) | 6 + decisão D6 |
| 8 | XP individual validado pelo servidor (seção 5) | 7 (mesmo livro de XP) |
| 9 | Android (AAB) | 5; idealmente depois de 7 |

## 7. Proposta de pesos formais do KING (para aprovação; NÃO é medição oficial)

| Frente | Peso | Critério verificável |
|---|---|---|
| A. Candidata integrada com portões técnicos | 15 | Suítes oficiais e E2E verdes, build de produção, pacote com SHA, backup restaurado |
| B. Homologação física aprovada | 10 | O dono aprova em 2+ celulares |
| C. Servidor novo na VPS | 15 | Versão conferida na VPS + rollback ensaiado |
| D. Web pública | 15 | Promote autorizado + validação pós-publicação |
| E. Monitoramento estável | 5 | 7 dias sem incidente crítico |
| F. XP proporcional ativo | 15 | Migration aplicada + 1º crédito real conferido |
| G. XP individual validado pelo servidor | 10 | Endpoint + crédito real conferido |
| H. Android atualizado | 10 | AAB publicado na loja |
| I. Fim da contingência (repositório/CI) | 5 | Push e CI restabelecidos |
| **Total** | **100** | |
