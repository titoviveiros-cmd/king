// OS ARQUIVOS DE DOMÍNIO ASSOCIADO (Fase 9) — conteúdo exato, recusa de modelo e de formato, e a
// coerência com o que o app e o servidor web esperam (pacote, bundle, só a raiz com ?sala=).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  PACOTE_ANDROID, appleAppSiteAssociation, arquivoDoAndroid, arquivosDeDominio, assetLinks, impressoesDigitais, problemasNosCaminhosPublicaveis,
  teamIdDaApple, validarAssetLinks,
} from "../lib/well-known.mjs";

const SHA = Array.from({ length: 32 }, (_, i) => i.toString(16).padStart(2, "0").toUpperCase()).join(":");
const RAIZ = new URL("../../", import.meta.url);

test("assetlinks: só este pacote, só handle_all_urls, impressões normalizadas e sem repetição", () => {
  const impressoes = impressoesDigitais(` ${SHA.toLowerCase()} , ${SHA} `);
  assert.deepEqual(impressoes, [SHA]);
  assert.deepEqual(assetLinks(impressoes), [{
    relation: ["delegate_permission/common.handle_all_urls"],
    target: { namespace: "android_app", package_name: "br.com.playkingcards.king", sha256_cert_fingerprints: [SHA] },
  }]);
});

test("AASA: o appID é TeamID.bundle, e só a raiz com ?sala= de quatro caracteres", () => {
  const aasa = appleAppSiteAssociation("ABCDE12345");
  assert.deepEqual(aasa.applinks.details[0].appIDs, ["ABCDE12345.br.com.playkingcards.king"]);
  const [c] = aasa.applinks.details[0].components;
  assert.equal(c["/"], "/");
  assert.deepEqual(c["?"], { sala: "????" });
  assert.equal(aasa.applinks.details[0].components.length, 1);
});

test("recusa valor de MODELO e formato errado — nada de arquivo inválido publicado em silêncio", () => {
  for (const ruim of [undefined, "", "TROCAR-PELO-SHA-256", "AA:BB", SHA.replace(/:/g, ""), SHA + ":00", SHA.replace("00", "GG")]) {
    assert.throws(() => impressoesDigitais(ruim), /SHA-256|KING_ANDROID_SHA256/, String(ruim));
  }
  for (const ruim of [undefined, "", "TROCAR-PELO-TEAM-ID", "ABC", "ABCDE12345X", "ABCD-12345"]) {
    assert.throws(() => teamIdDaApple(ruim), /KING_APPLE_TEAM_ID/, String(ruim));
  }
});

test("os modelos versionados batem com o gerador (pacote, relação, componentes)", () => {
  const modeloAndroid = JSON.parse(readFileSync(new URL("docs/mobile/assetlinks.modelo.json", RAIZ), "utf8"));
  assert.equal(modeloAndroid[0].target.package_name, "br.com.playkingcards.king");
  assert.deepEqual(modeloAndroid[0].relation, assetLinks([SHA])[0].relation);
  const modeloIos = JSON.parse(readFileSync(new URL("docs/mobile/apple-app-site-association.modelo.json", RAIZ), "utf8"));
  assert.deepEqual(modeloIos.applinks.details[0].components.map((c) => [c["/"], c["?"]]), [["/", { sala: "????" }]]);
  const gerado = JSON.parse(arquivosDeDominio({ sha256: SHA, teamId: "ABCDE12345" })["apple-app-site-association"]);
  assert.deepEqual(gerado.applinks.details[0].components.map((c) => [c["/"], c["?"]]), [["/", { sala: "????" }]]);
});

test("o script SEM os valores recusa e não grava nada", () => {
  const script = fileURLToPath(new URL("scripts/gerar-well-known.mjs", RAIZ));
  const env = { ...process.env };
  delete env.KING_ANDROID_SHA256;
  delete env.KING_APPLE_TEAM_ID;
  assert.throws(() => execFileSync(process.execPath, [script], { env, stdio: "pipe" }), /NADA GRAVADO|status 1|Command failed/);
});

test("a Vercel serve o AASA como JSON (sem extensão, o tipo viria errado)", () => {
  const vercel = JSON.parse(readFileSync(new URL("vercel.json", RAIZ), "utf8"));
  const regra = (vercel.headers ?? []).find((h) => h.source === "/.well-known/apple-app-site-association");
  assert.ok(regra, "vercel.json sem cabeçalho para o AASA");
  assert.deepEqual(regra.headers, [{ key: "Content-Type", value: "application/json" }]);
});

// ───────────────────────── D3 do Android (30/11/2026): gerar, VALIDAR e nunca publicar impressão falsa ─────────────────────────
// As impressões abaixo são SINTÉTICAS e só existem dentro deste arquivo de teste: nenhuma é de certificado real.
const SHA_B = Array.from({ length: 32 }, (_, i) => ((i * 7 + 3) % 256).toString(16).padStart(2, "0").toUpperCase()).join(":");
const SINTETICAS = [SHA, SHA_B];

const SCRIPT = fileURLToPath(new URL("scripts/gerar-well-known.mjs", RAIZ));
const bom = (extra = {}) => ({
  relation: ["delegate_permission/common.handle_all_urls"],
  target: { namespace: "android_app", package_name: "br.com.playkingcards.king", sha256_cert_fingerprints: [SHA], ...extra },
});
const gerar = (args, env = {}) => {
  const e = { ...process.env, ...env };
  if (!("KING_ANDROID_SHA256" in env)) delete e.KING_ANDROID_SHA256;
  delete e.KING_APPLE_TEAM_ID;
  return spawnSync(process.execPath, [SCRIPT, ...args], { env: e, encoding: "utf8" });
};

test("validar: aceita o que o gerador produz, com um ou VÁRIOS certificados", () => {
  const um = validarAssetLinks(arquivoDoAndroid({ sha256: SHA })["assetlinks.json"]);
  assert.deepEqual(um, { pacote: "br.com.playkingcards.king", impressoes: [SHA] });
  const dois = validarAssetLinks(arquivoDoAndroid({ sha256: `${SHA}, ${SHA_B.toLowerCase()}` })["assetlinks.json"]);
  assert.deepEqual(dois.impressoes, [SHA, SHA_B]);
});

test("validar: recusa FORMATO inválido, AUSENTE, repetido, de modelo e pacote ERRADO", () => {
  const casos = {
    "JSON quebrado": "[{ relation",
    "não é lista": JSON.stringify({ a: 1 }),
    "lista vazia": "[]",
    "duas declarações": JSON.stringify([bom(), bom()]),
    "relação errada": JSON.stringify([{ ...bom(), relation: ["delegate_permission/common.get_login_creds"] }]),
    "namespace errado": JSON.stringify([bom({ namespace: "web" })]),
    "pacote ERRADO": JSON.stringify([bom({ package_name: "br.com.outro.app" })]),
    "pacote com sufixo (debug)": JSON.stringify([bom({ package_name: "br.com.playkingcards.king.debug" })]),
    "impressão AUSENTE": JSON.stringify([bom({ sha256_cert_fingerprints: undefined })]),
    "impressões vazias": JSON.stringify([bom({ sha256_cert_fingerprints: [] })]),
    "impressão curta": JSON.stringify([bom({ sha256_cert_fingerprints: ["AA:BB"] })]),
    "impressão sem dois-pontos": JSON.stringify([bom({ sha256_cert_fingerprints: [SHA.replace(/:/g, "")] })]),
    "impressão com caractere inválido": JSON.stringify([bom({ sha256_cert_fingerprints: [SHA.replace("00", "GG")] })]),
    "impressão em minúsculas (fora do canônico)": JSON.stringify([bom({ sha256_cert_fingerprints: [SHA.toLowerCase()] })]),
    "impressão de MODELO (bytes iguais)": JSON.stringify([bom({ sha256_cert_fingerprints: [Array(32).fill("AA").join(":")] })]),
    "impressão repetida": JSON.stringify([bom({ sha256_cert_fingerprints: [SHA, SHA] })]),
    "não é texto": JSON.stringify([bom({ sha256_cert_fingerprints: [42] })]),
  };
  for (const [nome, texto] of Object.entries(casos)) assert.throws(() => validarAssetLinks(texto), Error, nome);
});

test("o pacote do gerador é o applicationId do projeto (capacitor.config.ts)", () => {
  const cap = readFileSync(new URL("apps/web/capacitor.config.ts", RAIZ), "utf8");
  assert.equal(/appId:\s*"([^"]+)"/.exec(cap)?.[1], PACOTE_ANDROID);
});

test("o script GRAVA numa pasta à escolha, confere o que gravou, e nunca toca no caminho publicável", () => {
  const publico = new URL("apps/web/public/.well-known/", RAIZ);
  const antes = existsSync(publico);
  const pasta = mkdtempSync(join(tmpdir(), "king-wk-"));
  try {
    const r = gerar(["--saida", pasta], { KING_ANDROID_SHA256: `${SHA},${SHA_B}` });
    assert.equal(r.status, 0, r.stderr);
    const txt = readFileSync(join(pasta, "assetlinks.json"), "utf8");
    assert.deepEqual(validarAssetLinks(txt).impressoes, [SHA, SHA_B]);
    assert.equal(existsSync(join(pasta, "apple-app-site-association")), false, "o do iOS não é gerado sem --ios/--tudo");
    assert.equal(existsSync(publico), antes, "o teste não pode criar nada em apps/web/public/.well-known");

    // trocar por outro arquivo exige --substituir
    const outro = gerar(["--saida", pasta], { KING_ANDROID_SHA256: SHA_B });
    assert.equal(outro.status, 1);
    assert.match(outro.stderr, /--substituir/);
    assert.equal(readFileSync(join(pasta, "assetlinks.json"), "utf8"), txt, "recusado: nada mudou");
    assert.equal(gerar(["--saida", pasta, "--substituir"], { KING_ANDROID_SHA256: SHA_B }).status, 0);
    // o mesmo conteúdo de novo não precisa de --substituir
    assert.equal(gerar(["--saida", pasta], { KING_ANDROID_SHA256: SHA_B }).status, 0);

    // --validar: lê, confere, não grava
    assert.equal(gerar(["--validar", join(pasta, "assetlinks.json")]).status, 0);
    writeFileSync(join(pasta, "ruim.json"), JSON.stringify([bom({ package_name: "br.com.outro.app" })]));
    const ruim = gerar(["--validar", join(pasta, "ruim.json")]);
    assert.equal(ruim.status, 1);
    assert.match(ruim.stderr, /não é o do app/);
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
});

test("o script RECUSA sem o SHA-256 oficial, com valor de modelo ou com formato errado — e não grava nada", () => {
  const pasta = mkdtempSync(join(tmpdir(), "king-wk-"));
  try {
    for (const [nome, env] of Object.entries({
      ausente: {},
      vazio: { KING_ANDROID_SHA256: "" },
      "modelo (TROCAR…)": { KING_ANDROID_SHA256: "TROCAR-PELO-SHA-256" },
      "bytes iguais": { KING_ANDROID_SHA256: Array(32).fill("00").join(":") },
      "formato errado": { KING_ANDROID_SHA256: "AA:BB:CC" },
      "uma boa e uma ruim": { KING_ANDROID_SHA256: `${SHA},XX` },
    })) {
      const r = gerar(["--saida", pasta], env);
      assert.equal(r.status, 1, nome);
      assert.match(r.stderr, /NADA GRAVADO/, nome);
      assert.equal(existsSync(join(pasta, "assetlinks.json")), false, nome);
    }
    // o iOS sem o Team ID também recusa, sem gravar o do Android junto
    const ios = gerar(["--tudo", "--saida", pasta], { KING_ANDROID_SHA256: SHA });
    assert.equal(ios.status, 1);
    assert.equal(existsSync(join(pasta, "assetlinks.json")), false, "meia entrega: nada gravado");
    assert.equal(gerar(["--argumento-que-nao-existe"]).status, 1);
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
});

test("a trava dos caminhos publicáveis PEGA impressão sintética e arquivo inválido (numa raiz de mentira)", () => {
  const raiz = mkdtempSync(join(tmpdir(), "king-raiz-"));
  try {
    assert.deepEqual(problemasNosCaminhosPublicaveis(raiz, SINTETICAS), [], "sem arquivo: nada a reclamar");
    for (const onde of ["public", "dist"]) {
      const pasta = join(raiz, `apps/web/${onde}/.well-known`);
      mkdirSync(pasta, { recursive: true });
      writeFileSync(join(pasta, "assetlinks.json"), arquivoDoAndroid({ sha256: SHA_B })["assetlinks.json"]);
    }
    const sinteticos = problemasNosCaminhosPublicaveis(raiz, SINTETICAS);
    assert.equal(sinteticos.length, 2);
    assert.match(sinteticos.join("\n"), /SINTÉTICA/);
    // uma impressão que não está na lista proibida passa; um arquivo inválido não
    assert.deepEqual(problemasNosCaminhosPublicaveis(raiz, []), []);
    writeFileSync(join(raiz, "apps/web/dist/.well-known/assetlinks.json"), "isto não é JSON");
    assert.match(problemasNosCaminhosPublicaveis(raiz, []).join("\n"), /dist.*JSON/);
  } finally {
    rmSync(raiz, { recursive: true, force: true });
  }
});

test("NENHUMA impressão sintética, ou arquivo inválido, num caminho publicável deste repositório (public/ e dist/)", () => {
  assert.deepEqual(problemasNosCaminhosPublicaveis(fileURLToPath(RAIZ), SINTETICAS), []);
});

test("a hospedagem: sem redirecionamento, e o 'tudo vira index.html' é o ÚLTIMO (o arquivo existente vence; o do AASA já é assim)", () => {
  const vercel = JSON.parse(readFileSync(new URL("vercel.json", RAIZ), "utf8"));
  assert.equal(vercel.redirects, undefined, "um redirecionamento quebraria a verificação (o Android não segue)");
  assert.notEqual(vercel.trailingSlash, true);
  const rewrites = vercel.rewrites ?? [];
  assert.equal(rewrites.at(-1)?.source, "/(.*)", "o 'tudo vira index.html' tem de ser o ÚLTIMO");
  assert.ok(!rewrites.some((r) => String(r.source).includes("well-known")), "nenhuma regra própria desvia o .well-known");
});
