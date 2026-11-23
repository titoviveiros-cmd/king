#!/usr/bin/env bash
# DEPLOY TRANSACIONAL DO SERVIDOR DO KING — para rodar NA VPS.
#
# ══ POR QUE ISTO É UM ARQUIVO, E NÃO UM BLOCO PARA COLAR ══
#
# As duas primeiras implantações foram feitas colando ~80 linhas no Web Terminal do hPanel, e nas
# duas a colagem se embaralhou: na primeira o `king_rollback` saiu com erro de sintaxe (a rede de
# segurança não estava armada, e só não fez falta porque nada falhou); na segunda o `king_deploy`
# foi truncado no meio e não chegou a existir. Um procedimento de implantação que depende de um
# terminal web não corromper um texto longo não é um procedimento: é uma aposta.
#
# Agora o texto viaja por onde texto viaja bem — o próprio repositório — e o que se cola é uma
# linha. Como ele roda em um `bash` próprio, `exit` encerra ESTE processo e nunca a sessão de
# quem executou; por isso aqui não há a disciplina de "só `return`" que o bloco colado exigia.
#
# USO (uma linha, no Web Terminal):
#
#   cd /opt/king && git fetch origin feat/multiplayer-v1 #     && git show origin/feat/multiplayer-v1:scripts/deploy-vps.sh > /tmp/king-deploy.sh #     && bash /tmp/king-deploy.sh <sha-curto>
#
# O script é buscado do REMOTO antes de a árvore de trabalho ser tocada: a versão que roda é a
# revisada no commit, não a que estiver no disco da VPS.
set -uo pipefail

ALVO="${1:-}"
BRANCH="feat/multiplayer-v1"
RAIZ="/opt/king"
APP="king-server"
# A DECLARACAO DE IDENTIDADE DE PRODUCAO. Fora do Git: sobrevive a reset, checkout, shell nova e
# reboot. O servidor a le no boot (apps/server/src/config/ambiente.ts); nao depende do ambiente da
# shell que roda este script nem do que o PM2 guardou.
ENV_FILE="/etc/king/server.env"

if [ -z "$ALVO" ]; then
  echo "xx uso: bash /tmp/king-deploy.sh <sha-curto-alvo>"
  exit 2
fi

ANTERIOR=""
JA_REINICIOU=0
MODO=""

reiniciar() {
  # `--update-env` relê o ambiente DESTA shell. Para a identidade isso deixou de importar: o processo
  # lê $ENV_FILE no boot, e para aquelas chaves o arquivo é a única fonte.
  pm2 restart "$APP" --update-env >/dev/null 2>&1 || return 1
  sleep 4
  pm2 describe "$APP" 2>/dev/null | grep -q "online" || return 1
  [ "$(curl -s -m 5 -o /dev/null -w '%{http_code}' http://127.0.0.1:2567)" != "000" ] || return 1
  return 0
}

# Só erro GRAVE reprova. Recusas de protocolo (`AVATAR_TAKEN`, `WRONG_PHASE`…) são o servidor
# funcionando, e o próprio nome do arquivo de log do PM2 contém "error" — um portão que reprovasse
# por isso reverteria implantações boas, que é pior que não ter portão.
conferir_logs() {
  echo "=== LOGS POS-RESTART (ultimas 200 linhas) ==="
  local LOGS GRAVES SUSPEITAS
  LOGS=$(pm2 logs "$APP" --lines 200 --nostream 2>/dev/null)
  GRAVES=$(printf '%s
' "$LOGS" | grep -iE "unhandledpromiserejection|uncaught|EADDRINUSE|FATAL" | head -20)
  SUSPEITAS=$(printf '%s
' "$LOGS"     | grep -iE "error|exception|ECONNREFUSED"     | grep -viE "ACTION_REJECTED|AVATAR_TAKEN|AVATAR_PENDING|INVALID_PAYLOAD|WRONG_PHASE|MATCH_NOT_STARTED|error.log"     | head -20)
  if [ -n "$SUSPEITAS" ]; then
    echo "  ?? para leitura humana (nao reprova):"
    printf '     %s
' "$SUSPEITAS"
  fi
  if [ -n "$GRAVES" ]; then
    echo "  xx ERROS GRAVES:"
    printf '     %s
' "$GRAVES"
    return 1
  fi
  echo "  ok nenhum erro grave nos logs"
  return 0
}

reverter() {
  echo ""
  echo "!! ROLLBACK para ${ANTERIOR:0:7}"
  git reset --hard "$ANTERIOR" >/dev/null 2>&1 || { echo "   xx reset falhou - INTERVENCAO MANUAL"; return 1; }
  npm ci --silent >/dev/null 2>&1 && npm run build:server >/dev/null 2>&1     || { echo "   xx build do rollback falhou - INTERVENCAO MANUAL"; return 1; }
  # Codigo anterior a leitura do arquivo persistente IGNORA $ENV_FILE: com o modo permanent
  # declarado, reiniciar nele voltaria ao MODO A em silencio. Nesse caso nao se reinicia.
  if [ "$JA_REINICIOU" = "1" ] && [ ! -f apps/server/dist/config/ambiente.js ] \
     && grep -qE '^[[:space:]]*(export[[:space:]]+)?KING_IDENTITY_MODE[[:space:]]*=[[:space:]]*["'"'"']?permanent' "$ENV_FILE" 2>/dev/null; then
    echo "   xx o codigo de retorno nao le $ENV_FILE e o modo declarado e permanent - INTERVENCAO MANUAL"
    echo "      (mude para legacy em $ENV_FILE antes de voltar a um codigo tao antigo)"
    return 1
  fi
  if [ "$JA_REINICIOU" = "1" ]; then
    reiniciar || { echo "   xx o servidor NAO voltou - INTERVENCAO MANUAL"; return 1; }
    # O rollback tambem nao pode trocar o modo em silencio.
    if [ -n "$MODO" ]; then
      pm2 logs "$APP" --lines 200 --nostream 2>/dev/null | grep -oE "identity mode: (legacy|permanent)" | tail -1 \
        | grep -q "identity mode: $MODO" \
        && echo "   ok modo efetivo apos o rollback: $MODO" \
        || echo "   xx modo efetivo apos o rollback NAO e $MODO - INTERVENCAO MANUAL"
    fi
    systemctl is-active --quiet nginx || echo "   !! nginx nao esta ativo"
    ufw status 2>/dev/null | grep -q "Status: active" || echo "   !! UFW nao esta ativo"
    echo "   ok versao anterior no ar, Nginx e UFW conferidos"
  else
    echo "   ok codigo anterior restaurado - o processo vivo nunca foi tocado"
  fi
  return 0
}

abortar() {
  echo "xx $1"
  reverter
  exit 1
}

echo ""
echo "DEPLOY DO KING — alvo $ALVO"
echo ""
echo "=== PRE-CONDICOES ==="
cd "$RAIZ" 2>/dev/null || { echo "xx $RAIZ nao existe"; exit 1; }
ATUAL=$(git rev-parse --abbrev-ref HEAD 2>/dev/null)
[ "$ATUAL" = "$BRANCH" ] || { echo "xx branch e '$ATUAL', esperado '$BRANCH'"; exit 1; }
echo "  ok branch $ATUAL"
git diff --quiet && git diff --cached --quiet || { echo "xx working tree sujo - PARE e investigue"; exit 1; }
echo "  ok working tree limpo"
pm2 describe "$APP" >/dev/null 2>&1 || { echo "xx '$APP' nao esta registrado no PM2"; exit 1; }
echo "  ok $APP registrado no PM2"
node -v | grep -qE '^v(2[2-9]|[3-9][0-9])' || { echo "xx Node $(node -v) - o projeto exige >= 22"; exit 1; }
echo "  ok Node $(node -v)"
ANTERIOR=$(git rev-parse HEAD)
echo "  ok ponto de retorno: ${ANTERIOR:0:7}"

echo "=== ATUALIZAR (fast-forward only) ==="
git fetch origin "$BRANCH" || { echo "xx fetch falhou - nada foi alterado"; exit 1; }
git merge --ff-only "origin/$BRANCH" || { echo "xx nao e fast-forward - PARE, nada foi alterado"; exit 1; }
NOVO=$(git rev-parse HEAD)
case "$NOVO" in
  "$ALVO"*) echo "  ok HEAD em ${NOVO:0:7}" ;;
  *) abortar "HEAD ${NOVO:0:7}, esperado $ALVO" ;;
esac

echo "=== CONSTRUIR - o processo vivo NAO e tocado ==="
npm ci || abortar "npm ci falhou"
npm run build:server || abortar "build falhou"
echo "  ok artefato compilado"

echo "=== O ARTEFATO CARREGA O QUE FOI APROVADO ==="
# Conferencia de ARTEFATO, e nao de comportamento. O portao bloqueante responde "o binario certo
# esta no ar"; "a mao 10 se comporta certo" e pergunta de outra natureza, ja respondida pela
# suite de servidor no CI e reconferida depois por `verificar-ultima-mao.mjs`, que roda FORA do
# caminho transacional. Um portao que exigisse jogar dez maos reais reverteria implantacoes boas
# por lentidao de rede, que e pior do que nao ter o portao.
conferir_artefato() {
  local ARQ="$1" PADRAO="$2" QUE="$3"
  [ -f "$ARQ" ] || { echo "  xx $ARQ nao existe"; return 1; }
  grep -qE "$PADRAO" "$ARQ" || { echo "  xx $QUE ausente em $ARQ"; return 1; }
  echo "  ok $QUE"
  return 0
}
ART=""
# ── OS VALORES DE TEMPO SAO CONFERIDOS EXATOS ──
#
# `5_200` no fonte sobrevive a compilacao com o separador; o padrao aceita as duas grafias. Cada
# padrao e ANCORADO (inicio da linha + virgula no fim): `5_?200,` reprova 6000 e 3720 (os valores
# anteriores), 52000 e 5201. Um padrao sem ancora aprovaria `turno: 25_0000` — um prazo dez vezes
# maior.
#
# CONTRATO: cada numero abaixo e igual a `TEMPOS_PADRAO` em apps/server/src/match/tempos.ts.
# `scripts/ops/deploy-vps-portoes.test.mjs` (job rapido da CI) compara os dois e reprova se um
# lado mudar sem o outro — foi exatamente o que aconteceu com 3720 → 6000 na cinematica longa.
conferir_artefato "apps/server/dist/match/tempos.js" \
  "^[[:space:]]*aberturaDaUltimaMao: 5_?200,$" "constante aberturaDaUltimaMao = 5200" || ART="$ART constante"
conferir_artefato "apps/server/dist/rooms/KingRoom.js" \
  "respiroDaAbertura" "respiro da abertura integrado a KingRoom" || ART="$ART integracao"
conferir_artefato "apps/server/dist/rooms/KingRoom.js" \
  "aberturaDaUltimaMao" "prazo da decisao consulta a constante" || ART="$ART consulta"
conferir_artefato "apps/server/dist/protocol/index.js" \
  "PROTOCOL_VERSION = 3;" "PROTOCOL_VERSION = 3 no artefato" || ART="$ART protocolo"

# ── A CINEMATICA LONGA (PR #18, 20/11) ──
#
# A cena do Rei (mao 5) segura a mesa 5,7s, e o Placar dessa mao tem piso proprio de 10,7s contado
# da entrada da vaza do K♥ na mesa (ajuste de 21/11: eram 6,5s e 11,5s). Sem estas linhas, um
# binario que perdesse a cinematica (ou a trouxesse com tempos antigos: 3400/6500 e piso geral de
# 8s/11500) passaria pelo portao.
conferir_artefato "apps/server/dist/match/tempos.js" \
  "^[[:space:]]*leituraDaVazaKing: 5_?700,$" "pausa da vaza do Rei = 5700ms" || ART="$ART vaza-rei"
conferir_artefato "apps/server/dist/match/tempos.js" \
  "^[[:space:]]*pisoDoPlacarDoRei: 10_?700,$" "piso do Placar da mao do Rei = 10700ms" || ART="$ART piso-rei"
conferir_artefato "apps/server/dist/match/tempos.js" \
  "^[[:space:]]*pisoDoPlacar: 8_?000,$" "piso geral do Placar = 8000ms" || ART="$ART piso-geral"
conferir_artefato "apps/server/dist/match/pausaDaVaza.js" \
  "TEMPOS\.leituraDaVazaKing" "pausa da vaza do Rei consulta a constante" || ART="$ART vaza-rei-consulta"
conferir_artefato "apps/server/dist/match/pisoDoPlacar.js" \
  "TEMPOS\.pisoDoPlacarDoRei" "piso do Rei compilado (pisoDoPlacar.js)" || ART="$ART piso-rei-compilado"
conferir_artefato "apps/server/dist/rooms/KingRoom.js" \
  "from \"\.\./match/pisoDoPlacar\.js\"" "piso do Rei integrado a KingRoom" || ART="$ART piso-rei-integrado"

# ── A CORRECAO DE CADENCIA E PRAZO (rodada de 03/09) ──
#
# O portao acima nasceu para a ultima mao e continua valendo. Estas linhas existem porque um
# portao que so confere a correcao ANTERIOR aprova, sem perceber, uma implantacao que perdeu a
# nova. Continua sendo conferencia de ARTEFATO: responde "o binario certo esta no ar", nao
# "o jogo se comporta certo" — essa a suite do CI ja respondeu.
conferir_artefato "apps/server/dist/match/pausaDaVaza.js" \
  "respiroDaLeitura" "respiro da leitura da vaza compilado" || ART="$ART respiro"
conferir_artefato "apps/server/dist/rooms/KingRoom.js" \
  "respiroDaLeitura" "respiro integrado a KingRoom" || ART="$ART respiro-integrado"
# O espelho da fila do cliente: sem ele o prazo volta a ser inflado (lider) ou erodido (cadencia).
# Substitui a antiga "parcela do represamento", que a medicao no navegador reprovou.
conferir_artefato "apps/server/dist/rooms/KingRoom.js" \
  "publicarNoEspelho" "espelho da fila do cliente presente" || ART="$ART apresentacao"
# O prazo NOMINAL do jogador. Um valor de instrumentacao aqui seria a falha mais silenciosa
# possivel: o jogo funcionaria, so que com menos tempo para jogar.
conferir_artefato "apps/server/dist/match/tempos.js" \
  "^[[:space:]]*turno: 25_?000,$" "prazo do turno = 25000ms" || ART="$ART prazo"
# Nenhum atraso novo no gameplay: a cortesia do bot continua a de producao.
conferir_artefato "apps/server/dist/match/tempos.js" \
  "^[[:space:]]*cortesiaDoBot: 900,$" "cortesia do bot inalterada = 900ms" || ART="$ART cortesia"
# IDENTIDADE DORMENTE: o artefato traz o verificador, e ele so acorda com SUPABASE_URL.
# Esta linha confere que o binario nao chegou com o provedor embutido de outra forma.
conferir_artefato "apps/server/dist/auth/identidade.js" \
  "SUPABASE_URL" "identidade le o ambiente (dormente sem SUPABASE_URL)" || ART="$ART identidade"
# O MODO DECLARADO E O ARQUIVO PERSISTENTE: sem eles o modo volta a depender da shell.
conferir_artefato "apps/server/dist/config/ambiente.js" \
  "KING_IDENTITY_MODE" "modo de identidade declarado (legacy/permanent)" || ART="$ART modo-declarado"
conferir_artefato "apps/server/dist/index.js" \
  "prepararIdentidade" "boot le o arquivo persistente antes de escutar" || ART="$ART arquivo-persistente"
# A RETENCAO DAS LAPIDES (Fase 9, E-2): sem o expurgo no artefato, a lapide de quem excluiu a conta
# nunca sai e a politica de privacidade ("30 dias") deixa de dizer a verdade. Sem as salas vivas, o
# expurgo tiraria a lapide de quem ainda esta num lobby.
conferir_artefato "apps/server/dist/progresso/servico.js" \
  "iniciarExpurgoDeLapides" "expurgo das lapides (E-2) no servico" || ART="$ART expurgo"
conferir_artefato "apps/server/dist/index.js" \
  "iniciarExpurgoDeLapides" "boot liga o expurgo das lapides" || ART="$ART expurgo-boot"
conferir_artefato "apps/server/dist/rooms/KingRoom.js" \
  "registrarSala" "salas vivas protegem a lapide de quem esta nelas" || ART="$ART salas-vivas"
# PENALIDADE DO REI (Entrega C, PR #16): o servidor le do HISTORICO do motor quem capturou o K♥ na
# mao 5, entrega o fato ao registrador e credita pela porta v2 (que cai na v1 se o banco nao a tiver).
# Sem estes, o binario seria o da Fase II e a regra 2 nunca entraria - em silencio.
conferir_artefato "apps/server/dist/progresso/capturaDoRei.js" \
  "^export function capturadorDoRei\(" "captura do Rei lida do historico do motor" || ART="$ART rei-captura"
conferir_artefato "apps/server/dist/rooms/KingRoom.js" \
  "capturouRei: capturadorDoRei\(m\)," "captura do Rei entregue ao registrador" || ART="$ART rei-integrado"
conferir_artefato "apps/server/dist/progresso/tipos.js" \
  "^export const REGRA_ATUAL = 2;$" "regra de XP atual = 2" || ART="$ART rei-regra"
conferir_artefato "apps/server/dist/progresso/repositorio.js" \
  "king_private\.creditar_partida_v2\(" "porta v2 do credito (cai na v1 sem o banco novo)" || ART="$ART rei-porta-v2"
# Quem senta no lugar de quem saiu joga pelo assento, mas nao vira participacao (nem XP) do dono ausente.
conferir_artefato "apps/server/dist/rooms/KingRoom.js" \
  "dados\.playerId === this\.#elenco\[dados\.seat\]\?\.playerId" "troca de ocupante nao credita o dono ausente" || ART="$ART troca-ocupante"
[ -z "$ART" ] || abortar "artefato nao carrega a correcao aprovada:$ART"

echo "=== IDENTIDADE: ARQUIVO PERSISTENTE, ANTES DO RESTART ==="
# Mesmo caminho que o processo vai percorrer sob o PM2: arquivo obrigatorio, shell descartada,
# modo resolvido pelo proprio artefato. Imprime so o modo e se a URL esta configurada.
IDENT=$(node scripts/conferir-identidade.mjs "$ENV_FILE" --conferir-jwks 2>&1)
IDENT_OK=$?
printf '%s\n' "$IDENT"
[ "$IDENT_OK" = "0" ] || abortar "configuracao de identidade incoerente em $ENV_FILE - o processo vivo NAO foi tocado"
# O MODO DESTE DEPLOY E O DECLARADO NO ARQUIVO. O deploy nunca escreve nele: um deploy em
# permanent continua permanent do comeco ao fim, sem janela em legacy.
MODO=$(printf '%s' "$IDENT" | grep -oE "identity mode: (legacy|permanent)" | head -1 | sed 's/identity mode: //')
[ -n "$MODO" ] || abortar "o portao de identidade nao informou o modo declarado"
echo "  ok modo declarado para este deploy: $MODO ($ENV_FILE nao e alterado)"

echo "=== SMOKE EM PORTA SEPARADA (2599), ISOLADO EM LEGACY ==="
# O smoke prova o ARTEFATO: sobe com um arquivo de identidade temporario (legacy), nunca com
# $ENV_FILE. Producao permanent nao contamina o smoke.
SMOKE_PORT=2599 npm run smoke:server || abortar "o artefato novo nao sobe"

if [ "$MODO" = "permanent" ]; then
  echo "=== CONTRATO COMPLETO NO ARTEFATO NOVO ISOLADO (legacy, porta 2598) ==="
  # Em permanent o processo no ar so aceita credencial, e o deploy nao tem - nem deve ter - uma
  # credencial real. O contrato de duas pessoas roda AQUI, contra o artefato novo isolado, antes do
  # restart; o processo vivo nao e tocado e continua permanent.
  node scripts/verificar-artefato-isolado.mjs 2598 || abortar "o contrato reprovou no artefato novo isolado"
fi

echo "=== TORNEIO ONLINE: PERSISTENCIA OBRIGATORIA, ANTES DO RESTART ==="
# Sob o PM2 o servidor novo grava os torneios em /var/lib/king/torneios e CONFERE o diretorio no
# boot: ausente, com outro dono, permissao diferente de 0700 ou sem gravacao, ele sai com 78. Este
# portao faz a MESMA conferencia (com o proprio artefato) antes de tocar o processo vivo — e o
# deploy aborta com o servidor antigo intacto. Rode o deploy com o mesmo usuario do PM2.
# O diretorio e criado UMA vez, fora do deploy (ver docs/KING-TORNEIO-ONLINE.md, secao 6).
TORNEIO=""
conferir_artefato "apps/server/dist/torneio/configuracao.js" \
  "\"/var/lib/king/torneios\"" "diretorio de producao dos torneios = /var/lib/king/torneios" || TORNEIO="$TORNEIO caminho"
conferir_artefato "apps/server/dist/index.js" \
  "verificarDiretorio\(" "boot confere o diretorio dos torneios antes de escutar" || TORNEIO="$TORNEIO boot"
conferir_artefato "apps/server/dist/torneio/armazem.js" \
  "fsyncSync\(" "gravacao dos torneios com fsync" || TORNEIO="$TORNEIO fsync"
[ -z "$TORNEIO" ] || abortar "artefato nao carrega a persistencia do torneio:$TORNEIO"
node scripts/conferir-torneios.mjs || abortar "diretorio dos torneios reprovado - o processo vivo NAO foi tocado"

echo "=== REINICIAR ==="
JA_REINICIOU=1
reiniciar || abortar "o servidor nao voltou online"
echo "  ok $APP online e porta 2567 respondendo no loopback"

echo "=== PORTOES POS-RESTART ==="
FALHA=""
systemctl is-active --quiet nginx || FALHA="$FALHA nginx-inativo"
ufw status 2>/dev/null | grep -q "Status: active" || FALHA="$FALHA ufw-inativo"
ufw status 2>/dev/null | grep -E "^2567(/tcp)?[[:space:]]" | grep -qi "ALLOW" && FALHA="$FALHA porta-2567-exposta"
node scripts/verificar-implantacao.mjs ws://127.0.0.1:2567 --modo="$MODO" || FALHA="$FALHA contrato-reprovado"
# O modo em que o processo REALMENTE subiu - registrado por ele mesmo no boot - tem de ser o
# declarado. E o que impede um rebaixamento silencioso para legacy de passar como deploy aprovado.
pm2 logs "$APP" --lines 400 --nostream 2>/dev/null | node scripts/conferir-modo-efetivo.mjs "$MODO" || FALHA="$FALHA modo-efetivo-divergente"
conferir_logs || FALHA="$FALHA logs-com-erro-grave"

if [ -n "$FALHA" ]; then
  echo "xx PORTOES REPROVADOS:$FALHA"
  reverter
  exit 1
fi

echo ""
echo "=== SHA IMPLANTADO, CONFERIDO DEPOIS DE TUDO ==="
# Repetido de proposito no fim. A conferencia anterior foi ANTES do build e do restart; esta
# responde "o que ficou no ar e o alvo", que e outra pergunta — entre as duas houve `npm ci`,
# compilacao e reinicio, e um portao de implantacao afirma sobre o estado final.
FINAL=$(git rev-parse HEAD)
case "$FINAL" in
  "$ALVO"*) echo "  ok commit implantado = ${FINAL:0:7}" ;;
  *) echo "xx commit implantado ${FINAL:0:7}, esperado $ALVO"; reverter; exit 1 ;;
esac

echo ""
echo "  ok Nginx . UFW . 2567 fechada . contrato aprovado . modo efetivo $MODO . logs limpos . artefato conferido"
echo ""
echo "DEPLOY TRANSACIONAL APROVADO - ${NOVO:0:7} (identidade: $MODO)"
if [ "$MODO" = "permanent" ]; then
  echo ""
  echo "T4 REAL POS-DEPLOY AINDA PENDENTE - este deploy provou 4005, 4003, processo vivo e modo efetivo"
  echo "  permanent, mas NAO uma entrada com JWT valido: ele nao tem, nem deve ter, credencial real."
  echo "  No notebook: node scripts/verificar-modo-b-real.mjs --server-url=wss://server.playkingcards.com.br"
fi
echo ""
echo "PROXIMO PASSO (fora do caminho transacional, sem rollback automatico):"
if [ "$MODO" = "permanent" ]; then
  echo "  cd $RAIZ && node scripts/verificar-ultima-mao.mjs ws://127.0.0.1:2567 20 --modo=permanent"
  echo "  (com KING_VERIFICACAO_TOKEN_A e KING_VERIFICACAO_TOKEN_B no ambiente: dois humanos distintos)"
else
  echo "  cd $RAIZ && node scripts/verificar-ultima-mao.mjs ws://127.0.0.1:2567"
fi
echo "retorno manual: cd $RAIZ && git reset --hard ${ANTERIOR:0:7} && npm ci && npm run build:server && pm2 restart $APP"
echo "identidade: o modo vem de $ENV_FILE (legacy|permanent); nunca volte a um codigo que nao o leia com permanent declarado"
exit 0
