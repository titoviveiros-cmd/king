# Caminho para a Google Play: candidata XP + Android (08/12/2026)

**Nada foi publicado, implantado, aplicado ou enviado.** Sem AAB, sem `cap sync`, sem keystore/senhas, sem Play Console, sem GitHub, sem produção.

## 1. Merge de teste
- Branch `feat/xpf-android`: `9f53822` (candidata do XP) + `4a5ad89` (`integra/android-b`, B 5178a9d + Android D 156bbf8). Commit do merge: ver `git log` (mensagem "merge de teste: Android B (4a5ad89)…").
- CONFIRMADO: 1 conflito, em `apps/web/src/torneio/ModoTorneio.tsx` (`comSaida`). Resolvido mantendo as duas partes: `RecompensaDaPartidaTela` (XP) e `ConfirmarSaida ... semSalvar` + `AvisoDeSave` (Android). Os demais arquivos (App.tsx, consultaDaChave.test.tsx, scripts/well-known etc.) mesclaram sozinhos.
- CONFIRMADO: `npm ci` ok; build do `@king/engine` necessário antes do typecheck (dist ausente num clone novo); `npm run typecheck` sem erros; engine 171 passou, 1 pulado.

## 2. Versões (CONFIRMADO no código)
| Item | Valor |
|---|---|
| `package.json` raiz | 0.2.7 (fonte do `versionName`, via `scripts/preparar-mobile.mjs`) |
| `apps/web`, `apps/server`, `packages/engine` | 0.1.0 (não usados no app) |
| `versionCode` | vem de `KING_BUILD_NUMBER` (sem ele, 1); o projeto `apps/web/android` NÃO está versionado (gerado por `cap add/sync`) |
| `appId` | `br.com.playkingcards.king` |
| Próximo vc | **NÃO VERIFICADO**: a memória diz 12, mas o código não fixa; o maior vc publicado só se lê no Play Console (último AAB local conhecido: vc 2) |

## 3. O que a candidata integrada contém
- XP definitivo (regra 3: tradicional online e mesas de torneio, tela de recompensa, rankings, perfil do ranking, nome público opt-in) sobre B 5178a9d (saídas multiplayer C1–C3, avatares desbloqueáveis).
- Preparação Android D: conta identificada antes do mini-torneio, "jogar sem salvar", aviso de save que falha, login nativo Google/Apple, recursos nativos, `assetlinks` (gerador recusa sem SHA-256).

## 4. Dependências do servidor
- O app Android empacota o build web e fala com o servidor por `VITE_KING_SERVER_URL`; o plano oficial usa `wss://server.playkingcards.com.br` (docs/android/PLANO-HOMOLOGACAO.md §4). CONFIRMADO no doc; o `mobile:validar` reprova bundle sem endpoint `wss://`.
- O XP novo só credita com servidor com `KING_XP_REGRA=3` (valor exato "3") e as migrations desta branch aplicadas: `20261207120000_xp_regra3`, `20261207130000_rankings`, `20261207140000_perfil_do_ranking` (CONFIRMADO presentes; as anteriores incluem `20261202120000_avatares`). As migrations `20261208120000/130000` de outras frentes NÃO existem nesta branch (CONFIRMADO): ao integrá-las, reconferir a ordem e o merge.
- Sem servidor novo, o app novo contra o servidor de produção atual (0.2.6, `f4c95f4`) é INFERÊNCIA de incompatibilidade nas telas de XP/ranking: ordem obrigatória = migrations → servidor → web → só então AAB.
- Ordem do plano oficial: A 🔒 → 24 h → migrations (XP desligado) → servidor B → web B → (ativação XP) → AAB.

## 5. Passos até o AAB (só listar)
1. Decisão do titular sobre a candidata final (este merge ou outra) e árvore limpa no commit aprovado; `npm ci`; anotar hash do commit e do lockfile.
2. Servidor/migrations/web implantados conforme §4 (autorizações próprias).
3. Ler no Play Console o maior `versionCode` (inclusive trilhas de teste) e escolher N maior.
4. `KING_BUILD_NUMBER=<N> VITE_KING_SERVER_URL=wss://server.playkingcards.com.br` + `VITE_SUPABASE_*` públicos → `npm run mobile:sync` (exige Android SDK/JDK 21; `cap add android` se a pasta não existir). NÃO VERIFICADO aqui.
5. `cd apps/web/android && ./gradlew bundleRelease` com `KING_UPLOAD_STORE_PASSWORD`/`KEY_PASSWORD` no ambiente.
6. Guardar AAB, SHA-256, saída do `mobile:validar`, commit e versões fora do repositório.
7. Aparelho físico (Android 13+ e 7–10, atualização por cima da versão da loja), teste interno, produção gradual 5/20/50/100% (sem rollback na Play: só novo vc maior).
8. `assetlinks.json` com `scripts/gerar-well-known.mjs` e o SHA-256 oficial.

## 6. O que é do dono
- Keystore `king-upload.jks` e as duas senhas (digitadas por ele na sessão que gerar o AAB).
- Maior `versionCode` publicado (Play Console → Pacotes de apps).
- SHA-256 do certificado de ASSINATURA do app (Integridade do app → Assinatura de apps; não o de upload).
- Autorizar `cap sync` + `bundleRelease`, teste interno, produção gradual; aparelhos físicos.
- (Resolvido no fechamento 08/12: limite diário das mesas de torneio = redução harmonizada, ver ANTIFRAUDE.md.)

## 7. Riscos
- Merge resolvido sem teste de tela real: o ponto do conflito (fim de partida do torneio: recompensa + aviso de save + saída) precisa de homologação visual no navegador e no aparelho. INFERÊNCIA de baixo risco (blocos independentes), NÃO VERIFICADO na tela.
- App novo antes do servidor/migrations = XP/ranking quebrados; Play não tem rollback.
- Migrations 20261208* de outras frentes ainda por integrar.
- Resultado das suítes do servidor/web, build e `mobile:validar`: ver relatório final da frente (anexo abaixo, se concluído).

## 8. Resultados das validações (08/12/2026, máquina com várias frentes em paralelo)
- Web (vitest, PowerShell): 130 arquivos, 1852 passaram, 3 pulados. CONFIRMADO.
- `npm run build` (engine, servidor, web): ok. CONFIRMADO.
- `npm run mobile:validar`: APROVADO, mas só 2 verificações (appId, versão 0.2.7), pois não há projeto nativo; as verificações de manifesto/permissões/bundle NÃO RODARAM. `cap sync`/`cap add`, Gradle, SDK: NÃO VERIFICADO.
- Servidor (vitest): 1ª rodada completa = 866 passaram, 2 falhas de tempo (`presencaNaSala` "uma queda só vira notícia se durar" e `torneioAbandono` "volta antes do prazo", 498 ms contra 550 ms) e 8 arquivos com `HookTimeoutError` por carga. Reexecução dos arquivos afetados: 18 arquivos passaram; os dois testes de tempo passaram isolados (46/46). Conclusão: falsas falhas de tempo sob carga (INFERÊNCIA sustentada pela reexecução). Reexecução com filtro também pegou `dist/rooms/torneioRecuperacao.test.js` (5 falhas, artefato compilado; a versão `src` passou): NÃO investigado.
- Não rodados: `test:*-sql` (PGlite), `test:funcoes`, `test:ops`, e2e Playwright, `smoke:server`.
