# Semente das cartas e das mesas (08/12/2026, branch `feat/xpd-semente`, base `edf297c`)

## Problema
O protótipo `223b480` registrou: semente de 32 bits por partida online e por torneio, e derivação por
mesa (`derivar`, em `packages/engine/src/torneio.ts`) inversível. Quem conhece as próprias 13 cartas
acha a semente por força bruta e prevê as mãos dos outros.

**Situação na base `edf297c`, conferida no código:**
- **Cartas: o problema já estava corrigido** desde `77b5768` (30/11, `fix/servidor-distribuicao`).
  O protótipo `223b480` não contém esse commit. Hoje toda partida do servidor (sala comum, mesa de
  torneio com humano e mesa só de bots) recebe um baralho novo por mão de `crypto.randomInt`
  (`apps/server/src/match/baralho.ts`). A partida é criada sem semente (`createMatch(…, null)`), e a
  visão do cliente leva `seed: 0` (`redactFor`).
- **Sorteio público** (chave, nomes, avatares): `crypto` (`sorteioSeguro`).
- **Restava:** a semente de desempate de cada mesa saía de `derivar(semente32, USO.mesa, fase, índice)`.
  Ela não vai ao cliente e não decide carta nenhuma, só o último critério de desempate. Mesmo assim,
  uma semente de mesa levava à do torneio e às de todas as mesas e fases.

## Prova (testes locais, sem rede)
- `apps/server/src/match/ataqueDaSemente.test.ts`: na origem antiga (`baralhoDaSemente`, 32 bits), o
  ataque pelas 13 cartas acha a semente numa janela de 2^18 e prevê as 3 outras mãos nas 10 rodadas.
  A vazão medida foi de cerca de 400 mil sementes/s, o que dá cerca de 3 h para os 2^32 num núcleo
  (INFERÊNCIA, extrapolação). Contra a origem do servidor, o **mesmo** ataque não acha semente.
- `apps/server/src/torneio/sementeDasMesas.test.ts`: na derivação antiga, a inversão analítica de UMA
  semente de mesa revela a do torneio e as das outras mesas e fases em 1000 de 1000 casos. Na nova,
  0 de 1000.

## Correção (só servidor)
- `TorneioOnline.sementeDasMesas`: 256 bits de `randomBytes(32)`, em hex, criados em todo torneio da
  `TorneioRoom`. A semente de cada mesa vem de `HMAC-SHA-256(chave, "king:torneio:mesa:v1:<fase>:<índice>")`,
  com os 32 primeiros bits (`sementeDaMesa`).
- Fica no processo e no arquivo do torneio (0600, necessária para retomar). Não vai para o estado
  sincronizado, para mensagens nem para logs. Teste com sala real: `rooms/distribuicao.test.ts`.
- Nada mudou nas regras, nos bots, nos prazos, no protocolo nem no motor.

## Compatibilidade
- **Arquivo antigo** (sem o campo): é retomado pela derivação antiga, até o fim. A fixture
  `torneio/fixtures/torneio-antigo-edf297c.json` foi gravada pelo código da base, com o intervalo
  entre fases em curso.
- **Arquivo novo:** a validação exige que o campo tenha a forma exata e confere cada semente de mesa.
  Se o campo for retirado ou trocado, o arquivo vai para a quarentena.
- **Rollback do servidor para uma versão anterior a esta:** os torneios **novos** que estiverem em
  andamento vão para a quarentena (`.ilegivel`, guardados por 7 dias), porque o servidor antigo
  confere as mesas pela derivação antiga. Fazer o rollback sem torneio em andamento.
- **Testes:** `criarTorneio` sem `sementeDasMesas` continua reproduzível (caminho antigo). A injeção
  de semente e de sorteio não mudou.
- **Modo individual e mini-torneio LOCAIS** (no aparelho): mantêm a semente local de 32 bits. Não há
  competição, e o XP local nunca vai para a conta nem para o ranking.

## Para depois
- A semente de 32 bits do torneio (`semente`) continua no arquivo, para manter a forma e servir aos
  testes. Nos torneios novos ela não decide nada.
- Os backups de `/var/lib/king/torneios` passam a conter a chave das mesas, que só serve para desempate.
- O `derivar` do motor continua inversível. Ele é usado só no torneio local e nos testes.
