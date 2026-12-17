# KING — Web 0.2.0: torneio individual (0.1.4) + mini-torneio online (5 min) integrados (preparado em 27/11/2026, NÃO publicado)

A 0.2.0 é a **versão integrada**. Ela junta:
- o **mini-torneio online** (PR #19, abandono de 5 min, `96631d8`);
- o **torneio individual** da 0.1.4 (sem prazo, opção B, 🏆 Chave);
- a regra dos 2 humanos em destaque.

Ela **NÃO está pronta para produção** enquanto o servidor de jogo publicado não for o deste commit. A web 0.2.0 com o torneio online ligado exige o servidor com as regras de 5 min.

## Branch e base
- `integracao/torneio-solo-online`, a partir de `96631d8` (`fix/abandono-torneio-5min`). A branch original não foi alterada.
- **Aplicados nesta ordem:**
  1. `afca55a` (Chave solo);
  2. `4385534` (sem prazo; saída com bots);
  3. `fa45470` (opção B);
  4. o ajuste de 1 linha da trava do 🏆 online;
  5. a legibilidade e as modalidades.
- **Conflitos resolvidos no trecho**, sem substituir arquivos inteiros:
  - `apps/web/src/App.tsx`: sai só o efeito do pulso de 10 s da Home, que vinha do solo antigo (`bc135a5`); o "Voltar ao torneio" online tem pulso próprio;
  - `docs/HOTFIX-0.1.4.md` foi mantido.
- **XP proporcional (PR #20):** fica **separado e desligado**, fora desta branch. As bases 320 / 280 / 250 / 220 / 100 / 50 não foram tocadas. A integração com XP foi verificada à parte (`integracao/abandono-xp-5min` `18332b9`).

## Home (estrutura final)
- **A. "▶ Jogar agora":** partida individual tradicional.
- **B. "Jogar mini-torneio" / "↩ Continuar mini-torneio":** só o torneio contra bots (16 e 32). Save `king:torneio`.
- **C. "Jogar com amigos":**
  - no topo, o selo **"Mínimo de 2 jogadores humanos"** (dourado, negrito, ≥ 15 px);
  - **C1 · Partida online:** criar sala, código da sala, entrar, voltar para a minha sala;
  - **C2 · Mini-torneio online · 16 ou 32:** abre a entrada própria, com criar 16 ou 32, código do torneio, "Entrar no torneio" e "↩ Voltar ao torneio" (na mesma linha quando cabe). Sessão em `king:torneio-online`.
  - A entrada e o lobby do online repetem o selo; com 1 humano, "▶ Iniciar torneio" fica bloqueado.
  - A modalidade online com 1 humano **não** é oferecida (política não autorizada).

## Servidor necessário e sequência de publicação (NÃO executada)
- **Conforme a documentação da Contingência de 26/11** (`SERVIDOR-SEM-GITHUB.md`), a VPS está em `20af147`. Isso NÃO foi reverificado nesta rodada.
  - `20af147` tem a sala de torneio, mas **sem** abandono, inatividade, pódio e os ajustes posteriores.
- **Servidor exigido:** `apps/server` de `96631d8`, idêntico ao desta branch (`git diff` vazio em `apps/server` e `packages`).
  - Protocolo 3, sem mudança.
  - O código 4014 é aditivo: clientes 0.1.1, 0.1.5 e 0.2.0 convivem.

**Ordem segura:**
1. Web **0.1.5** (individual), se o titular quiser publicar já. Não depende do servidor.
2. **Servidor** `96631d8` na VPS, com o procedimento de `SERVIDOR-SEM-GITHUB.md`, homologado em ambiente protegido.
3. Web **0.2.0** num deployment protegido, com `VITE_KING_TORNEIO_ONLINE=1` **só nesse deployment** (Preview ou variável de escopo limitado; nunca mudar a variável de Production sem autorização), homologada contra o servidor do passo 2.
4. Promote da 0.2.0 e ligação da flag em Production, só com autorização expressa.

- **Rollback da web:** voltar ao deployment anterior.
- **Rollback do servidor:** o do script da VPS, voltando ao commit anterior.
