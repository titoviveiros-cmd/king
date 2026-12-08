# Segurança de dependências — auditoria 08/12/2026 (F4, base 9f53822)

Fonte: `npm audit --json` (somente leitura do registro npm) na branch `feat/xpf-audit`, após `npm ci`.
Rótulos: CONFIRMADO = comando executado nesta rodada; INFERÊNCIA = dedução sem execução direta.

## Resultado

Antes: 18 (1 crítica, 5 altas, 7 moderadas, 5 baixas). Depois da correção única: **17** (1 crítica, 4 altas, 7 moderadas, 5 baixas). CONFIRMADO.

Contexto de produção (CONFIRMADO por leitura): o servidor roda em Node (PM2, `ecosystem.config.js` → `apps/server/dist/index.js`); a VPS faz `npm ci` completo (scripts/deploy-vps.sh), então pacotes de dev ficam em disco, mas NÃO são carregados pelo processo. O navegador recebe só o bundle de `apps/web/dist`; o Android usa esse mesmo bundle (Capacitor). `@capacitor/cli` é devDependency (ferramenta de build do Android, roda no PC do Tito, nunca em produção).

## Tabela (cada vulnerabilidade)

| # | Pacote (versão) | Sev. npm | Caminho | Prod/dev | Onde o código vulnerável roda | Exposição real | Justificativa / evidência |
|---|---|---|---|---|---|---|---|
| 1 | **ws** 8.21.3 → 8.23.1 | alta | colyseus → @colyseus/ws-transport → ws (server); @colyseus/sdk → ws | PRODUÇÃO | Servidor Node (WebSocket público das salas). No navegador não entra (usa WebSocket nativo; `ws` ausente do dist) | **ALTA → CORRIGIDA** | DoS por memória (pongs automáticos ilimitados). É o transporte do servidor autoritativo, exposto à internet. `npm ls ws`; `grep` no dist sem ocorrência |
| 2 | cross-spawn 7.0.6 (crítica) | crítica | @capacitor/cli → @ionic/utils-subprocess → cross-spawn | dev | Só no PC do Tito ao rodar `cap sync`/`cap build`; as 3 falhas são de **Windows** (batch/aspas) e exigem argumentos controlados por atacante | **NENHUMA** em produção; BAIXA no PC de build | Não está no bundle (grep `cross-spawn` no dist = 0) nem no servidor (`npm ls` mostra só o caminho do Capacitor CLI) |
| 3 | tar 7.5.22 (alta, 23 advisories) | alta | @capacitor/cli → tar | dev | Só ao extrair tarballs no CLI do Capacitor (templates) | **NENHUMA** em produção; BAIXA no build | Exige arquivo tar malicioso fornecido ao CLI; não carregado por servidor/web |
| 4 | brace-expansion 5.0.9 (alta) | alta | @capacitor/cli → rimraf → glob → minimatch → brace-expansion | dev | CLI do Capacitor (limpeza de pastas) | **NENHUMA** | DoS por padrão de chave controlado; padrões não vêm de usuário |
| 5 | glob 13.0.6 (moderada) | moderada | @capacitor/cli → rimraf → glob | dev | idem | **NENHUMA** | idem |
| 6 | minimatch 10.2.6 (moderada) | moderada | @capacitor/cli → rimraf → glob → minimatch | dev | idem | **NENHUMA** | idem |
| 7 | @capacitor/cli 8.5.3 (moderada) | moderada | direto em apps/web (devDependencies) | dev | CLI de build Android | **NENHUMA** | agregador de `xcode`→`uuid`; xcode só manipula projetos iOS (não usado) |
| 8 | xcode 3.0.1 (moderada) | moderada | @capacitor/cli → xcode | dev | idem | **NENHUMA** | via uuid 7.0.3; só o `.pbxproj` do iOS |
| 9 | uuid 7.0.3 e 8.3.2 (moderada) | moderada | xcode → uuid; colyseus → @colyseus/auth → grant → request-oauth → uuid | dev (7.0.3) / prod carregado, não usado (8.3.2) | v3/v5/v6 **com `buf` informado** | **NENHUMA/BAIXA** | O código do KING não chama `uuid` com `buf`; nenhuma rota de auth do Colyseus é montada (`apps/server/src/app.ts` sem auth/playground/monitor) |
| 10 | dompurify 3.4.16 (alta, 5 advisories) | alta | @king/web → posthog-js → dompurify | prod (dependência) | **Não entra no bundle**: `grep` por `DOMPurify`, `SAFE_FOR_TEMPLATES`, `PARSER_MEDIA_TYPE` em `apps/web/dist/assets` = 0 ocorrências (build gerado nesta rodada) | **NENHUMA** (hoje) | O posthog-js só usa dompurify nos módulos de pesquisas/surveys, que o app não carrega. Reavaliar se ativarem surveys/session replay |
| 11 | source-map-js 1.2.1 (alta) | alta | web → vite → postcss → source-map-js | dev (build) | Só na compilação do Vite, em arquivos do próprio projeto | **NENHUMA** | DoS exige source map malicioso; não está no dist (grep `source-map` = 0) |
| 12 | grant 5.4.24 (moderada) | moderada | colyseus → @colyseus/auth → grant | prod (carregado via `export *`) | Módulo importado no start, **nunca invocado** | **BAIXA/NENHUMA** | O servidor usa `jose` para JWT (`apps/server/src/auth/identidade.ts`); sem rotas OAuth do Colyseus |
| 13 | request-oauth 1.0.1 (moderada) | moderada | … → grant → request-oauth | idem | idem | **NENHUMA/BAIXA** | via uuid; mesmo raciocínio |
| 14 | jwk-to-pem 2.0.7 (baixa) | baixa | … → grant → jwk-to-pem | idem | idem | **NENHUMA** | não usado |
| 15 | elliptic 6.6.1 (baixa) | baixa | … → jwk-to-pem → elliptic | idem | idem | **NENHUMA** | primitiva arriscada, sem chamada |
| 16 | @colyseus/auth 0.17.9 (baixa) | baixa | colyseus → @colyseus/auth | idem | idem | **NENHUMA/BAIXA** | agregador de grant; auth do Colyseus não é usada |
| 17 | @colyseus/playground 0.17.12 (baixa) | baixa | colyseus → @colyseus/playground | idem | importado, rota não montada | **NENHUMA** | agregador |
| 18 | colyseus 0.17.10 (baixa) | baixa | direto em apps/server | prod | agregador de 16–17; o "fix" sugerido pelo npm é `colyseus@0.15.13` (**downgrade major**, inaceitável) | **BAIXA** (só pelos filhos acima) | Nenhuma vulnerabilidade própria |

A contagem de 18 inclui os agregadores (itens 7, 16, 17, 18, 12/13 etc.) — o npm lista cada pacote da cadeia como um item.

## Decisão

- **Corrigido (1):** `ws` 8.21.3 → 8.23.1, único item de exposição real em produção (servidor Node, WebSocket público). Mudança mínima: `npm update ws`, só o `package-lock.json` (3 linhas); dentro do semver dos pacotes que o exigem (`^8.19.0`, `^8.13.0`); sem `npm audit fix --force`, sem `overrides`, sem mudança em `package.json`.
- **Risco aceito (os outros 17):** sem exposição em produção (devDependencies de build/Android, cadeias carregadas e nunca usadas, ou código ausente do bundle). Corrigi-los exigiria atualizações maiores/downgrade (`colyseus@0.15.13`) ou trocar o Capacitor CLI, sem ganho de segurança real.
- **Reavaliar:** se ativarem surveys/replay do PostHog (dompurify entraria no bundle); se o servidor passar a montar rotas de auth do Colyseus (grant/uuid/elliptic); ao subir o Capacitor CLI (resolve cross-spawn/tar/glob/minimatch).
- **Fora do escopo desta rodada:** NÃO VERIFICADO o efeito da correção em produção (nada foi implantado; implantação só com autorização, via procedimento normal de deploy).

## Evidência de regressão (após a correção, ws 8.23.1)

- `npm run build:server` e `npm run typecheck` (engine + server + web): saída 0. CONFIRMADO.
- `npm run smoke:server` (servidor compilado sobe, handshake WebSocket, sala criada, estado sincronizado, SIGTERM limpo): 7 verificações OK. CONFIRMADO. É o teste que exercita o `ws` novo de ponta a ponta.
- `npm run build --workspace apps/web`: OK (executado antes da atualização; `ws` não entra no bundle, logo não é afetado). CONFIRMADO.
- Testes de `apps/server` (vitest): 587 passaram, 0 falha de asserção. 26 arquivos de sala NÃO RODARAM: a porta fixa 2568 do `@colyseus/testing` estava ocupada por outra frente da rodada (as 26 falhas são todas EADDRINUSE; processo alheio, não encerrado). NÃO VERIFICADO para esses 26 arquivos: repetir `npm run test --workspace apps/server` com a porta livre antes de implantar.
- Pós-correção: `npm audit` = 17 (1 crítica, 4 altas, 7 moderadas, 5 baixas). CONFIRMADO.
