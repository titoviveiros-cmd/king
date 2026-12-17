// OS ARQUIVOS DE DOMÍNIO ASSOCIADO — o que prova ao Android e ao iOS que o app é dono do convite.
//
//   /.well-known/assetlinks.json            (Android App Links — Digital Asset Links)
//   /.well-known/apple-app-site-association (iOS Universal Links — sem extensão, JSON)
//
// Puro: recebe os dois valores que só existem fora do repositório (a impressão digital SHA-256 do
// certificado de assinatura da Play e o Team ID da Apple) e devolve o conteúdo. Recusa valor de
// modelo ("TROCAR…") e formato errado — publicar um arquivo inválido quebraria a verificação em
// silêncio, e o link voltaria a abrir o navegador sem ninguém saber por quê.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const PACOTE_ANDROID = "br.com.playkingcards.king";
export const BUNDLE_IOS = "br.com.playkingcards.king";

const SHA256 = /^[0-9A-F]{2}(:[0-9A-F]{2}){31}$/;
/** Os 32 bytes iguais (00:00:…, FF:FF:…, AA:AA:…): valor de modelo, nunca a impressão de um certificado. */
const bytesTodosIguais = (s) => new Set(s.split(":")).size === 1;
const RELACAO = "delegate_permission/common.handle_all_urls";
const TEAM_ID = /^[A-Z0-9]{10}$/;

/** Normaliza e confere as impressões digitais (vírgula entre várias: upload + Play App Signing). */
export function impressoesDigitais(bruto) {
  const lista = String(bruto ?? "").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);
  if (lista.length === 0) throw new Error("KING_ANDROID_SHA256 ausente (Play Console → Integridade do app → Assinatura de apps)");
  for (const s of lista) {
    if (!SHA256.test(s)) throw new Error(`impressão digital SHA-256 inválida: "${s.slice(0, 20)}…" (esperado AA:BB:… com 32 bytes)`);
    if (bytesTodosIguais(s)) throw new Error(`impressão digital SHA-256 de modelo (bytes todos iguais): "${s.slice(0, 11)}…" — use a do certificado de ASSINATURA do app, do Play Console`);
  }
  return [...new Set(lista)];
}

export function teamIdDaApple(bruto) {
  const t = String(bruto ?? "").trim().toUpperCase();
  if (!TEAM_ID.test(t)) throw new Error("KING_APPLE_TEAM_ID ausente ou inválido (10 letras/números — Apple Developer → Membership)");
  return t;
}

/** O assetlinks.json: só este pacote, só `handle_all_urls`, só as impressões dadas. */
export function assetLinks(impressoes) {
  return [
    {
      relation: [RELACAO],
      target: { namespace: "android_app", package_name: PACOTE_ANDROID, sha256_cert_fingerprints: impressoes },
    },
  ];
}

/**
 * O apple-app-site-association: SÓ a raiz com `?sala=` de quatro caracteres. Qualquer outra página
 * do site (privacidade, exclusão de conta) continua abrindo no navegador.
 */
export function appleAppSiteAssociation(teamId) {
  return {
    applinks: {
      details: [
        {
          appIDs: [`${teamId}.${BUNDLE_IOS}`],
          components: [
            { "/": "/", "?": { sala: "????" }, comment: "Só o convite: a raiz com ?sala= de quatro caracteres. O app confere os dígitos e nunca entra sozinho." },
          ],
        },
      ],
    },
  };
}

/**
 * CONFERE um assetlinks.json (texto ou objeto): é a validação que vale para o arquivo ANTES de ser
 * publicado e para o que já está num caminho publicável. Estrita de propósito — uma declaração só, deste
 * pacote, com a relação certa e impressões válidas e sem repetição. Devolve `{ pacote, impressoes }`.
 */
export function validarAssetLinks(conteudo) {
  let doc = conteudo;
  if (typeof conteudo === "string") {
    try { doc = JSON.parse(conteudo); } catch { throw new Error("assetlinks.json não é um JSON válido"); }
  }
  if (!Array.isArray(doc) || doc.length !== 1) throw new Error("assetlinks.json deve ser uma lista com UMA declaração");
  const [d] = doc;
  if (!Array.isArray(d?.relation) || d.relation.length !== 1 || d.relation[0] !== RELACAO) {
    throw new Error(`relação inesperada (esperado só "${RELACAO}")`);
  }
  const t = d.target;
  if (t?.namespace !== "android_app") throw new Error('namespace inesperado (esperado "android_app")');
  if (t.package_name !== PACOTE_ANDROID) {
    throw new Error(`pacote "${String(t.package_name)}" não é o do app ("${PACOTE_ANDROID}")`);
  }
  const lista = t.sha256_cert_fingerprints;
  if (!Array.isArray(lista) || lista.length === 0) throw new Error("sha256_cert_fingerprints ausente ou vazio");
  for (const s of lista) {
    if (typeof s !== "string" || s !== s.trim().toUpperCase()) throw new Error("impressão digital fora do formato canônico (maiúsculas, sem espaços)");
  }
  const normalizadas = impressoesDigitais(lista.join(","));
  if (normalizadas.length !== lista.length) throw new Error("impressão digital repetida em sha256_cert_fingerprints");
  return { pacote: t.package_name, impressoes: normalizadas };
}

/**
 * A TRAVA DOS CAMINHOS PUBLICÁVEIS: devolve os problemas de um assetlinks.json que esteja em `public/` ou em
 * `dist/` sob `raiz` — arquivo inválido, ou com alguma impressão de `proibidas` (as sintéticas dos testes).
 * Sem arquivo, não há problema (é o estado correto enquanto o SHA-256 oficial não existe).
 */
export function problemasNosCaminhosPublicaveis(raiz, proibidas = []) {
  const problemas = [];
  for (const rel of ["apps/web/public/.well-known/assetlinks.json", "apps/web/dist/.well-known/assetlinks.json"]) {
    const alvo = join(raiz, rel);
    if (!existsSync(alvo)) continue;
    try {
      const { impressoes } = validarAssetLinks(readFileSync(alvo, "utf8"));
      for (const s of impressoes) if (proibidas.includes(s)) problemas.push(`${rel}: impressão SINTÉTICA de teste num caminho publicável`);
    } catch (e) {
      problemas.push(`${rel}: ${e.message}`);
    }
  }
  return problemas;
}

/** Só o do Android: o Team ID da Apple é outra frente e não deve travar este arquivo. */
export function arquivoDoAndroid({ sha256 }) {
  return { "assetlinks.json": JSON.stringify(assetLinks(impressoesDigitais(sha256)), null, 2) + "\n" };
}

/** Só o do iOS. */
export function arquivoDoIos({ teamId }) {
  return { "apple-app-site-association": JSON.stringify(appleAppSiteAssociation(teamIdDaApple(teamId)), null, 2) + "\n" };
}

/** Os dois arquivos, prontos para gravar em apps/web/public/.well-known/. */
export function arquivosDeDominio({ sha256, teamId }) {
  const impressoes = impressoesDigitais(sha256);
  const time = teamIdDaApple(teamId);
  return {
    "assetlinks.json": JSON.stringify(assetLinks(impressoes), null, 2) + "\n",
    "apple-app-site-association": JSON.stringify(appleAppSiteAssociation(time), null, 2) + "\n",
  };
}
