// EMISSOR LOCAL DE IDENTIDADE — só para o teste de ponta a ponta do torneio online.
//
// Faz o papel do Supabase Auth: publica um JWKS e assina tokens ES256 com `iss`, `aud` e `sub` como
// os do Supabase. O servidor de jogo de teste (servidor.mjs) confere cada token contra este JWKS pelo
// MESMO verificador da produção. Escuta em 127.0.0.1 — ou, para o teste no CELULAR, no endereço que
// HOST_DO_EMISSOR disser (ex.: 0.0.0.0 na rede local). O `iss` dos tokens continua 127.0.0.1: é o servidor
// de jogo, na mesma máquina, quem confere. Nada daqui vai para o bundle publicado.
import { createServer } from "node:http";
import { SignJWT, exportJWK, generateKeyPair } from "jose";

const PORTA = Number(process.env.PORTA_DO_EMISSOR ?? 2570);
const HOST = process.env.HOST_DO_EMISSOR ?? "127.0.0.1";
const ISSUER = `http://127.0.0.1:${PORTA}/auth/v1`;
const par = await generateKeyPair("ES256");
const publica = { ...(await exportJWK(par.publicKey)), kid: "e2e", alg: "ES256", use: "sig" };

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", ISSUER);
  const cors = { "access-control-allow-origin": "*" };
  if (url.pathname === "/auth/v1/.well-known/jwks.json") {
    res.writeHead(200, { "content-type": "application/json", ...cors });
    return res.end(JSON.stringify({ keys: [publica] }));
  }
  if (url.pathname === "/token") {
    const sub = url.searchParams.get("sub") ?? "";
    if (!/^[0-9a-f-]{36}$/.test(sub)) { res.writeHead(400, cors); return res.end("sub inválido"); }
    const token = await new SignJWT({ sub, app_metadata: { provider: "google" } })
      .setProtectedHeader({ alg: "ES256", kid: "e2e" })
      .setIssuedAt().setIssuer(ISSUER).setAudience("authenticated").setExpirationTime("1h")
      .sign(par.privateKey);
    res.writeHead(200, { "content-type": "text/plain", ...cors });
    return res.end(token);
  }
  if (url.pathname === "/") { res.writeHead(200, cors); return res.end("ok"); }
  res.writeHead(404, cors);
  res.end();
}).listen(PORTA, HOST, () => console.log(`[emissor-e2e] ${ISSUER} (escutando em ${HOST})`));
