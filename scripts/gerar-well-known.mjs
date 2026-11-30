// GERA e CONFERE os arquivos de domínio associado (App Links / Universal Links) de apps/web/public/.well-known/.
//
//   KING_ANDROID_SHA256="AA:BB:…" node scripts/gerar-well-known.mjs                  (só o assetlinks.json)
//   KING_APPLE_TEAM_ID="ABCDE12345" node scripts/gerar-well-known.mjs --ios          (só o AASA do iOS)
//   KING_ANDROID_SHA256="…" KING_APPLE_TEAM_ID="…" node scripts/gerar-well-known.mjs --tudo
//   node scripts/gerar-well-known.mjs --validar <arquivo>     (confere um assetlinks.json existente; não grava nada)
//
//   --saida <pasta>   grava em outra pasta (ex.: para conferir antes de levar ao repositório)
//   --substituir      permite trocar um arquivo que já existe e é diferente
//
// GATE MANUAL: o SHA-256 só existe fora do repositório — é o do certificado de ASSINATURA DO APP, que
// está no Play Console (Integridade do app → Assinatura de apps → Certificado da chave de assinatura do
// app). NÃO é o do certificado de upload e NÃO é o de debug: o aparelho do usuário recebe o app assinado
// pela chave de assinatura, e é ela que o Android compara. Este script não deriva, não procura e não
// inventa impressão nenhuma: sem o valor, RECUSA e não grava nada. O mesmo vale para valor de modelo
// ("TROCAR…", bytes todos iguais) e formato inválido. Gerados os arquivos, eles vão para o repositório
// e só ficam públicos quando a web for publicada — decisão do dono do projeto, não deste script.
//
// Depois de gravar, o script LÊ o arquivo de volta e o confere (pacote, relação, impressões).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { arquivoDoAndroid, arquivoDoIos, validarAssetLinks } from "./lib/well-known.mjs";

const PADRAO = fileURLToPath(new URL("../apps/web/public/.well-known/", import.meta.url));

function opcoes(argv) {
  const o = { ios: false, tudo: false, substituir: false, saida: PADRAO, validar: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--ios") o.ios = true;
    else if (a === "--tudo") o.tudo = true;
    else if (a === "--substituir") o.substituir = true;
    else if (a === "--saida" || a === "--validar") {
      const v = argv[++i];
      if (!v) throw new Error(`${a} pede um caminho`);
      if (a === "--saida") o.saida = resolve(v) + "/";
      else o.validar = resolve(v);
    } else throw new Error(`argumento desconhecido: ${a}`);
  }
  return o;
}

try {
  const o = opcoes(process.argv.slice(2));

  if (o.validar) {
    const { pacote, impressoes } = validarAssetLinks(readFileSync(o.validar, "utf8"));
    console.log(`  ok  ${o.validar}\n      pacote ${pacote}, ${impressoes.length} impressão(ões) SHA-256 válida(s) no formato.`);
    console.log("      (O formato está certo; QUE a impressão é a do certificado de ASSINATURA do Play só o Play Console confirma.)");
    process.exit(0);
  }

  const arquivos = {};
  if (!o.ios || o.tudo) Object.assign(arquivos, arquivoDoAndroid({ sha256: process.env.KING_ANDROID_SHA256 }));
  if (o.ios || o.tudo) Object.assign(arquivos, arquivoDoIos({ teamId: process.env.KING_APPLE_TEAM_ID }));

  // Tudo conferido ANTES de gravar qualquer coisa: um arquivo inválido ou uma troca não autorizada não deixa meia entrega.
  if (arquivos["assetlinks.json"]) validarAssetLinks(arquivos["assetlinks.json"]);
  for (const [nome, conteudo] of Object.entries(arquivos)) {
    const alvo = o.saida + nome;
    if (existsSync(alvo) && readFileSync(alvo, "utf8") !== conteudo && !o.substituir) {
      throw new Error(`${alvo} já existe e é DIFERENTE; confira e use --substituir se for de propósito`);
    }
  }

  mkdirSync(o.saida, { recursive: true });
  for (const [nome, conteudo] of Object.entries(arquivos)) {
    writeFileSync(o.saida + nome, conteudo);
    if (nome === "assetlinks.json") validarAssetLinks(readFileSync(o.saida + nome, "utf8"));
    console.log(`  ok  ${nome}`);
  }
  console.log(`\nGravado em ${o.saida}\nConfira, faça o commit, e publique só com autorização.\n`);
} catch (e) {
  console.error(`\nNADA GRAVADO: ${e.message}\n`);
  process.exit(1);
}
