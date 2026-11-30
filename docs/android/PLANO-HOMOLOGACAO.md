# Android: homologação e publicação gradual (preparado em 30/11/2026, NADA executado)

Base: web 0.2.6 (`8368415`) + a preparação em `prep/android-026` (D1, D2, D3). Nenhum AAB/APK foi gerado, nenhum `cap sync`, Gradle ou assinatura rodou, e a Play Console não foi tocada. Rótulos: **CONFIRMADO** (visto/executado aqui), **INFERÊNCIA**, **NÃO VERIFICADO**. Cada ação na loja exige autorização própria do titular.

## 1. O que a preparação mudou (resumo do comportamento)

| Situação | Mini-torneio solo |
|---|---|
| Web (conta já conhecida na hora) ou **sem login** | Igual a antes: abre no mesmo quadro, salva como sempre (na conta, ou sem dono se não há login) |
| App recém-atualizado, conta ainda não identificada | Tela "Identificando a sua conta…" (até 4 s, só lê o cofre, sem rede). Conta aparece: abre e salva **só nela** |
| Conta não identificada (cofre lento, vazio, com erro, sessão vencida) | Avisa **antes** de jogar: "não será salvo". Escolhas: **Tentar de novo**, **Jogar sem salvar** (nada é gravado até o fim, mesmo que a conta apareça depois) ou **Voltar**. Sem internet nunca bloqueia |
| Conta apareceu depois da espera e já tem torneio salvo | Nada é substituído: só **Continuar mini-torneio** ou **Voltar** (recomeçar do zero continua sendo a pergunta da Home) |
| "Pausar" e a gravação falha (sem espaço, armazenamento recusa) | Fica na mesa e avisa; opções: continuar, **Tentar pausar de novo**, **Sair mesmo assim** |
| Salvamento automático falha | Faixa "Não foi possível salvar o mini-torneio…" **uma vez** por falha, com "Entendi"; some sozinha se voltar a salvar |
| Jogando sem salvar | "Sair" avisa que o torneio será perdido; não há "Pausar" |

Save sem dono nunca passa para conta sozinho (só o "Recuperar" da Home, por escolha da pessoa) e o save de outra conta nunca é tocado. A partida individual não mudou. Limite conhecido: o aviso de falha automática só aparece na mesa (nas outras telas do torneio a falha fica registrada e aparece ao voltar à mesa; o "Pausar" é sempre conferido).

## 2. Pré-requisitos (nenhum cumprido por mim)

1. Web desta preparação **integrada à linha oficial e publicada** (ou o AAB embute exatamente este commit): decisão do titular, junto da 0.2.7 (ver HANDOFF de compatibilidade).
2. **SHA-256 do certificado de ASSINATURA do app** (Play Console → Integridade do app → Assinatura de apps). Não é o de upload nem o de debug. Sem ele, `assetlinks.json` não existe e os links não abrem o app.
3. Play App Signing ativo e a chave de upload (`king-upload.jks`) **fora do projeto**; senhas só no ambiente da sessão que compila.
4. Aparelhos físicos: um Android 13+ e um mais antigo (7 a 10), com a versão **instalada da loja** (para testar a atualização por cima), um com bloqueio de tela e chip para ligação.
5. Mesma configuração pública da Vercel no build (`VITE_SUPABASE_*`, servidor `wss://server.playkingcards.com.br`): o APK de teste sem ela não serve para QA de conta.

## 3. versionCode

`preparar-mobile.mjs` usa `KING_BUILD_NUMBER` (inteiro que só cresce; sem ele, vale **1**). Antes de gerar: ler no Play Console o **maior versionCode já enviado** (inclusive trilhas de teste) e usar um número **maior**. **NÃO VERIFICADO**: o valor atual na loja não foi consultado. Regra: nunca reutilizar, nem em build descartado enviado.

## 4. Build reproduzível (comandos, sem executar)

1. Árvore limpa no commit aprovado; `npm ci`; anotar o hash do commit e o do `package-lock.json`.
2. `KING_BUILD_NUMBER=<N> VITE_KING_SERVER_URL=wss://server.playkingcards.com.br npm run mobile:sync` (build web, `cap sync`, `mobile:preparar`, `mobile:validar` — o validar precisa terminar **sem falhas**; confere `applicationId`, permissões, ícone, backup).
3. `cd apps/web/android && ./gradlew bundleRelease --no-daemon` com JDK 21 e `KING_UPLOAD_STORE_PASSWORD` no ambiente (sem keystore ou senha o Gradle **recusa**).
4. Guardar: AAB, SHA-256 do AAB, saída do `mobile:validar`, commit, `versionName`/`versionCode`, tudo fora do repositório e com cópia. O `versionName` vem do `package.json` da raiz (hoje 0.2.6; mudar é decisão do titular).
5. **INFERÊNCIA**: o AAB não é idêntico bit a bit entre builds (assinatura e carimbos de tempo). "Reproduzível" aqui = mesmas entradas registradas + mesmo hash de cada AAB guardado; não prometer igualdade de bytes.

## 5. Links do app (D3, `assetlinks.json`)

- Pacote do projeto: `br.com.playkingcards.king` (**CONFIRMADO** em `apps/web/capacitor.config.ts`, e o gerador usa o mesmo; um teste compara os dois).
- Hoje **não existe** `apps/web/public/.well-known/` (**CONFIRMADO**); a rota cai no `index.html`, como na 0.1.1. Quando o arquivo existir, o arquivo estático vence a regra "tudo vira index.html" (**INFERÊNCIA** pela precedência da Vercel; no `vite preview` local, **CONFIRMADO**: 200, `application/json`, sem redirecionamento). `vercel.json` não tem redirecionamento, e um teste trava isso. Nenhuma mudança de configuração foi necessária; **proposta opcional** (só com autorização): cabeçalho `Content-Type: application/json` para `/.well-known/assetlinks.json`, como já existe para o AASA.
- Gerar (sem impressão falsa em lugar nenhum): `KING_ANDROID_SHA256="AA:BB:…" node scripts/gerar-well-known.mjs --saida <pasta de conferência>`; conferir: `node scripts/gerar-well-known.mjs --validar <pasta>/assetlinks.json`; só então repetir sem `--saida` (grava em `public/.well-known/`), commit e publicação (🔒). Sem o SHA, com valor de modelo ou formato errado, o script recusa e nada é gravado.
- Depois de publicado: `curl -sI --max-redirs 0 https://playkingcards.com.br/.well-known/assetlinks.json` (200, `application/json`, sem `Location`) e, no aparelho, `adb shell pm get-app-links br.com.playkingcards.king` (domínio `verified`).

## 6. Roteiro de aparelho físico (aprovação do titular)

Cada linha: resultado esperado + marcar OK/falhou.

| # | Teste | Esperado |
|---|---|---|
| 1 | Instalar a versão **da loja**, jogar, ter conta e um mini-torneio e uma partida salvos; instalar o AAB novo **por cima** | Sessão e saves intactos; "Continuar" aparece (pode demorar um instante no 1º uso) |
| 2 | Primeiro uso depois de atualizar, **com internet** | Home sem travar; mini-torneio novo abre (espera curta) e salva na conta |
| 3 | Primeiro uso depois de atualizar, **sem internet** (modo avião) | Joga normal; mini-torneio abre sem bloquear; salva na conta (o id vem do cofre, sem rede) |
| 4 | Sessão vencida (ex.: revogada pelo servidor, ou app parado por muito tempo) e depois abrir o mini-torneio | Se o app já a tratou como sem login: salva sem dono como sempre. Se o cofre ainda indica sessão e a conta não aparece: aviso "não será salvo" e as três escolhas |
| 5 | Mini-torneio: jogar umas jogadas, **encerrar o app pelo sistema**, reabrir | "Continuar" volta ao ponto exato |
| 6 | Mini-torneio: Pausar com o aparelho **quase sem espaço** (encher o armazenamento) | Pausa recusada com aviso; nada perdido; sair mesmo assim só por escolha |
| 7 | **Ligação** durante a partida, atender e voltar | Mesma mesa, mesmo ponto |
| 8 | **Bloquear a tela** por alguns minutos e voltar | Mesma mesa, mesmo ponto; nada foi concluído sem a pessoa |
| 9 | Botão/gesto **Voltar** na mesa, nos painéis e no aviso de conta | Painel fecha; na mesa pergunta "Sair da partida?"; nunca sai calado |
| 10 | **Links**: abrir `https://playkingcards.com.br/?sala=1234` com o app instalado (só depois de publicar o `assetlinks.json`) | Abre o KING, código no campo da Home, **nunca** entra sozinho na sala; `/privacidade` abre no navegador |
| 11 | Duas contas no mesmo aparelho (trocar) | Cada uma vê só o seu "Continuar"; o save sem dono só por "Recuperar" |
| 12 | Partida individual, amigos online e torneio online (regressão) | Iguais à 0.2.6 |

## 7. Publicação gradual (cada passo 🔒 autorização própria)

| Etapa | Alcance | Mínimo de espera | Avança se (GO) |
|---|---|---|---|
| Teste **interno** | só o titular e poucos testadores | até o roteiro da seção 6 fechar | roteiro 100% OK; verificação de links aprovada |
| Teste **fechado** (se a conta da Play exigir, ex.: testadores por 14 dias: **NÃO VERIFICADO**) | grupo pequeno | o prazo que a Play exigir | sem relato de save perdido ou na conta errada |
| Produção **5%** | pequena parcela | 48 h | taxa de falhas e ANR abaixo do limite do Android vitals; nenhum relato de perda de save |
| **20%** → **50%** | crescente | 48 h cada | os mesmos critérios; ≥ 99% de usuários sem falha (**sugestão**, não regra da Play) |
| **100%** | todos | acompanhar 7 dias | os mesmos critérios |

**NO-GO / PARAR** (interromper o lançamento gradual na hora): qualquer caso de save na conta errada ou perdido, torneio que não retoma, falha ao abrir o app após atualizar, aumento de falhas/ANR acima do limite do Android vitals, links abrindo o app para outra página que não a raiz, sessão derrubada em massa.

## 8. Se algo falhar

Não há rollback de versão na Play: **interromper o lançamento gradual** (impede novas instalações da versão ruim) e publicar **outra versão com versionCode maior** (corrigida, ou a anterior reempacotada com número novo). Quem já atualizou fica com a versão ruim até a nova chegar. Saves: a 0.2.6 não apaga saves de conta ao voltar de versão; o rollback para a 0.1.1 esconde os saves por conta (ver `docs/FECHAMENTO-0.2.6.md`). O `assetlinks.json` errado se corrige publicando a web de novo, sem loja.

## 9. Decisões do titular

1. Integrar esta preparação à linha oficial da web (junto da 0.2.7) e a versão/`versionName` do app.
2. Fornecer o **SHA-256 do certificado de assinatura do app** e autorizar a publicação do `assetlinks.json`.
3. Consultar o maior `versionCode` na loja e escolher o próximo.
4. Autorizar o build do AAB (com a chave de upload fora do projeto) e cada passo da loja (interno, fechado, % de produção).
5. Aprovar o visual das telas novas (capturas em `C:\Users\titov\Documents\CONTINGENCIA-PROJETOS\15-king-publicacao\evidencias-android-prep\`).
6. Aprovar o roteiro da seção 6 e os critérios da seção 7 (as porcentagens e o 99% são sugestões).
