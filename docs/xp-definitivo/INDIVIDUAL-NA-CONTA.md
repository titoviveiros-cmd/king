# KING — Individual valendo XP na conta (frente F2 "solo", 08/12/2026)

Branch `feat/xpf-solo` (base `9f53822`). **Só local**: nada em produção, nenhuma flag ligada fora dos testes, nenhuma migration.

## 1. Desenho

A partida individual e o mini-torneio agora têm **dois caminhos**, e os dois nunca se misturam.

**"Neste aparelho"** é o de sempre, sem mudança:
- funciona sem internet e pausa sem prazo;
- o XP fica só neste aparelho;
- `xpLocal*.ts`, `partidaIndividual.ts` e `torneio/ModoTorneio.tsx` não foram tocados.

**"Valendo XP na conta"** é a mesma partida ou torneio, só que o **servidor** conduz:
- **Partida individual:** uma `KingRoom` em modo solo. É a conta + 3 bots do servidor, numa sala privada que começa na hora.
- **Mini-torneio 16/32:** uma `TorneioRoom` em modo solo. É a conta + bots no resto da chave, também privada e começando na hora. As mesas da dona são `KingRoom` comuns de torneio; as mesas só de bots são simuladas pelo motor, como já era.
- Valem as mesmas regras do jogo de sempre:
  - o baralho criptográfico (`77b5768`) e o desempate por HMAC (`3ae0549`);
  - os mesmos prazos, a assistência e o abandono;
  - nenhum timeout aumentou.
- O XP é calculado **só no servidor**: o motor `calcularXp` com a `CONFIG_XP_ATIVA`, validado por `validarLancamentoV3` e gravado no outbox (crédito idempotente).
- O cliente só pede `solo: true` e mostra o que o servidor disser. Nenhum placar, XP ou resultado viaja do cliente.

### Crédito (com `KING_XP_REGRA=3`)

**Partida solo → `individual_v3`** (`lancamentoIndividualV3`):
- modalidade `tradicional_individual`, fase `inicial`, base 50;
- exige exatamente 4 assentos, **1 humano** com identidade verificada e 3 bots;
- exige **≥ 10 mãos**; com menos, nada é lançado;
- exige **participação ≥ 60%**, pelo mesmo `participou()` da regra 2: conectado no fim e jogadas próprias × 5 ≥ total × 3. Sem participação, o lançamento sai com total 0;
- nunca vira `partida_v3`.

**Mesas do torneio solo → `mesa_torneio_v3`**:
- modalidade `torneio_individual_16` (base 55) ou `torneio_individual_32` (base 60);
- uma mesa por lançamento, na fase real da mesa.

**Antifraude no torneio online comum** (`modalidadeDoTorneio`): a base 110/105 vale só com **≥ 2 humanos com conta no início**.
- Com 1 humano (hoje possível com `KING_TORNEIO_UM_HUMANO=1`), o torneio é **individual** (60/55).
- Quem abandona depois do início não rebaixa o torneio: a contagem é a do início.

**`validarLancamentoV3`**:
- aceita `individual_v3` só com id UUID, `tradicional_individual`, fase `inicial`, `iniciadaEm` e exatamente 1 humano + 3 bots;
- em `mesa_torneio_v3`, aceita `torneio_individual_*` só com exatamente 1 humano na mesa.

**Sem a flag:** a criação solo é recusada com `SOLO_INDISPONIVEL` (4017), e nada mais muda (a sala ou torneio comum fica idêntico, sem o campo `solo` no estado).

## 2. Protocolo

| Item | Valor |
|---|---|
| Opção de criação (`king` e `torneio`) | `solo: true` (qualquer outro valor = criação comum) |
| Estado sincronizado | `solo: true` **só** em sala/torneio solo; ausente nos outros (chaves do `toJSON` iguais) |
| `PROTOCOL_VERSION` | inalterado (campos aditivos) |
| 4017 `SOLO_INDISPONIVEL` | regra 3 desligada ou servidor sem provedor de identidade |
| 4018 `SOLO_JA_ABERTO` | a conta já tem outra solo aberta (partida **ou** torneio; 2ª aba, 2º aparelho, criações simultâneas) |
| 4019 `SOLO_PRIVADO` | outra conta tentou entrar (mesmo com o código) |
| `SOLO_TABLE` (recusa de mensagem) | adicionar/remover bot numa sala solo |
| Sem token | `CREDENCIAL_AUSENTE` (4005), como sempre |

### Regras de vida da sala

- **Uma solo por conta** (`rooms/solo.ts`, só em memória):
  - a reserva nasce no `onAuth` da criação, depois de a identidade ser verificada;
  - ela sai no fim da partida ou do torneio, no abandono e no `onDispose`;
  - reservar de novo para a mesma sala é idempotente: reconexão, recarga e recuperação do torneio.
- **Reconexão e recarga** usam os caminhos de sempre (credencial ou conta + código). O crédito sai uma vez só.
- **Abandono** confirmado da partida solo: a sala se desfaz na hora, sem fim nem XP, e a vaga solo volta.
- **Abandono** no torneio solo: o torneio é interrompido na hora, a vaga volta, e nada já creditado é desfeito.
- **Inatividade** (dona conectada que não joga): o servidor joga por ela, `participou=false` e o lançamento sai com 0.
- **Recuperação** do torneio solo depois de um reinício: a dona é relida do arquivo e reserva a vaga de novo. A marca `solo` em outra forma que não `true` = arquivo adulterado, e o torneio não se reabre.

### Web

**Home:**
- Com conta neste aparelho, servidor, identidade e rede, "▶ Jogar agora" e "Jogar mini-torneio" perguntam **"Onde vale o seu XP?"**: "Valendo XP na conta" × "Neste aparelho".
- "Conta neste aparelho" quer dizer Google/Apple vinculada, ou convidado que já tem sessão guardada. A escolha nunca cria conta.
- A rede é relida no toque.
- Faltando qualquer condição, a Home é a de sempre (só local), nunca um bloqueio.
- A proteção do jogo salvo continua no caminho local; o caminho da conta não toca nada salvo aqui.

**Recusa do servidor:**
- a frase curta aparece junto da fileira principal, sem abrir o painel dos amigos, e a pessoa joga neste aparelho;
- depois de um 4017, a escolha some até recarregar.

**Servidor anterior ao solo** (ignora a opção e abriria uma sala comum): `confirmarSalaSolo` espera `solo: true` no estado por até 5 s. Sem isso, **sai da sala** e falha com 4017.

**Reaproveitados:**
- `useKingOnline`: `criarSala(nick, avatar, solo?)`;
- `ModoOnline`;
- `ModoTorneioOnline`: prop `solo`, entrada só com o formato, sem código nem convite;
- `useTorneioOnline`: `criar(..., solo?)`;
- `useXpDasMesas`: o rótulo "XP a confirmar" usa a modalidade individual quando o torneio é solo ou tem < 2 humanos.

**Textos:** ficam num helper próprio, `game/soloNaConta.ts`. `RecompensaDaPartida.*`, `Ranking.*` e `Recordes.*` não foram editados (são da F3).

### Alinhamento com a F1 (`feat/xpf-credito` 8606d19, migration `20261208120000_xp_fechamento.sql`)
- `validarLancamentoV3`: `individual_v3` (tradicional_individual, 1 humano + 3 bots, `iniciadaEm` obrigatório, id UUID) e `mesa_torneio_v3` com `torneio_individual_32/16` (1 humano + 3 bots).
- **Erros do banco no outbox v3:**
  - `KXE01` (calculado com a economia anterior) e `KXE02` (sem economia vigente) = pendência no outbox, sem retentativa, como o `42883`;
  - `22023` (recusa) = não repete e fica no disco para auditoria.
  - Observação: o reprocessamento de hora em hora (uma tentativa) ainda o reenvia.
- **Uma modalidade por torneio:** decidida pelos humanos **no início** (o elenco fecha em `iniciar`). **Uma mesa por fase por conta:** é a própria chave.
- **Regra 3:** o serviço **não chama** `creditar_torneio_v1`. Pendências antigas da política proporcional ficam no disco. `cosmeticos_da_sala` só aparece em comentários; a consulta é `cosmeticos_dos_assentos`.
- **Composição:** continua a do motor (`CONFIG_XP_ATIVA`); o banco recalcula e recusa divergência.

## 3. O que veio do protótipo `223b480` (não mergeado)

| Do protótipo | Decisão |
|---|---|
| "Um jogo aberto por conta" (bilhete) | **Ideia reaproveitada**: `rooms/solo.ts` (reserva por conta, idempotente para a mesma sala) |
| Crédito uma vez por chave | **Reaproveitado** pelo mecanismo já existente (outbox + `unique(partida_id, player_id, motivo)`) |
| Persistência e diários próprios do individual | **Fora**: as salas já têm recuperação (torneio em arquivo; partida pela credencial) |
| Endpoints HTTP próprios | **Fora**: tudo pelas salas Colyseus de sempre (identidade, prazos e antifraude já existentes) |
| Pausa sem prazo no servidor | **Fora**: pausa sem prazo é do caminho "Neste aparelho". Na conta valem os prazos de sempre (decisão: preservar jogabilidade e regras de abandono) |
| Achado da semente de 32 bits | **Já resolvido** antes desta frente (`77b5768` baralho criptográfico, `3ae0549` desempate HMAC) |

## 4. Limites e riscos (conhecidos)

1. **Garimpo de mão.** Abandonar no início e abrir outra solo até receber cartas boas é possível. Abandono = 0 XP, então o custo é só tempo. Não há limite de criações para a partida solo além do de sempre.
2. **Bot jogando pela conta.** Um cliente automatizado que joga sozinho não é detectado (vale para todo o online).
3. **Sala órfã.** Se o cliente sumir sem abandonar, a sala solo segue com o servidor jogando pela pessoa até os prazos de sempre. Se ela não voltar, `participou=false` e o lançamento sai com 0.
4. **Banco.** O motivo `individual_v3` e as modalidades `torneio_individual_*` precisam ser aceitos pela função/migration da regra 3. Isso é da F1/F3: nenhuma migration foi editada aqui. Até lá, o crédito fica no outbox.
5. **Placares.** `individual_v3` não grava placares/recordes, porque `parametrosDosPlacaresV3` só trata `partida_v3`. Isso é decisão da F3.
6. **Convidado.** Token anônimo verificado conta como identidade permanente, como em todo o online. A web só oferece a escolha a convidado que já tem sessão guardada.
7. **Capacidade.** O torneio solo divide a capacidade (12 salas) e o limite de criação (3 a cada 10 min) com o torneio comum.
8. **Navegador.** Sem Playwright desta frente. Os builds e2e não têm conta (`useConta` = null), então a escolha não aparece neles sem um ramo só de teste. O ponta a ponta do servidor está nos testes de sala com Colyseus real.
