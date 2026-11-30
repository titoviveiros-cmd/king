// SERVIDOR DE JOGO DA PROVA DO XP DE TORNEIO — o COMPILADO deste commit, com a política ligada SÓ AQUI.
//
// Igual ao de tests-torneio/servidor.mjs (prazos de bot e de ausente curtos), mais:
//   • a POLÍTICA de XP aprovada por uma costura de TESTE (`configurarPoliticaDeXp`). No código continua
//     `aprovada: false`; a 2ª chave (KING_XP_PROPORCIONAL) é ligada e desligada pelo controle;
//   • o SERVIÇO de progresso de verdade (outbox em disco, tentativas), entregando pela PORTA compilada a um
//     PostgreSQL local descartável com a migration real;
//   • um FATO SINTÉTICO, dito como tal: neste teste ninguém joga pela interface (o servidor assiste os
//     dois), então a participação das contas escolhidas pelo controle é marcada como verdadeira ANTES de ir
//     ao banco. A participação de verdade é provada nas salas reais (apps/server/src/rooms/torneio.test.ts).
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { servidor } from "../../server/dist/app.js";
import { configurarTempos } from "../../server/dist/match/tempos.js";
import { configurarLimites } from "../../server/dist/torneio/coordenador.js";
import { configurarPoliticaDeXp, POLITICA_PROVISORIA } from "../../server/dist/progresso/politicaDeXp.js";
import { OutboxDeProgresso } from "../../server/dist/progresso/outbox.js";
import { CHAMADA_DE_CREDITO_DO_TORNEIO, parametrosDoCreditoDoTorneio } from "../../server/dist/progresso/repositorio.js";
import { configurarProgresso, ServicoDeProgresso } from "../../server/dist/progresso/servico.js";

configurarTempos({
  cortesiaDoBot: 1, turno: 1_500, trunfo: 1_500, primeiraJogadaExtra: 0, autoReadyConectado: 1_500, autoReadyDesconectado: 50,
  pisoDoPlacar: 300, pisoDoPlacarDoRei: 300, aberturaDaUltimaMao: 0, chegadaNaMesaDoTorneio: 2_000, descarteDaMesaDoTorneio: 60_000,
});
configurarLimites({ intervaloEntreFasesMs: 2_000 });
configurarPoliticaDeXp({ ...POLITICA_PROVISORIA, aprovada: true });

const controle = { participam: [], creditos: 0 };
const pool = new pg.Pool({ connectionString: process.env.BANCO_DO_TESTE, max: 2 });
const servico = new ServicoDeProgresso(new OutboxDeProgresso(mkdtempSync(join(tmpdir(), "king-e2e-xp-outbox-"))), {
  async sondar() { await pool.query("select 1"); },
  async creditar() { return []; },
  async expurgarLapides() { return { removidas: 0, retidas: 0 }; },
  async encerrar() { await pool.end(); },
  async creditarTorneio(c) {
    controle.creditos += 1;
    const contas = c.contas.map((k) => ({ ...k, mesas: k.mesas.map((m) => ({ ...m, participou: controle.participam.includes(k.playerId) })) }));
    const { rows } = await pool.query(CHAMADA_DE_CREDITO_DO_TORNEIO, parametrosDoCreditoDoTorneio({ ...c, contas }));
    return rows.map((r) => ({ playerId: r.player_id, xpDelta: r.xp_delta, novo: r.novo }));
  },
}, { salasVivas: () => [] });
await servico.iniciar();
configurarProgresso(servico);

// O controle do teste (só loopback): liga/desliga a 2ª chave e diz quem "participou".
createServer((req, res) => {
  const u = new URL(req.url ?? "/", "http://127.0.0.1");
  if (u.pathname === "/configurar") {
    if (u.searchParams.get("ligada") === "1") process.env.KING_XP_PROPORCIONAL = "1"; else delete process.env.KING_XP_PROPORCIONAL;
    controle.participam = (u.searchParams.get("participam") ?? "").split(",").filter(Boolean);
    controle.creditos = 0;
  }
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify(controle));
}).listen(Number(process.env.PORTA_DO_CONTROLE), "127.0.0.1");

await servidor.listen(Number(process.env.PORT));
console.log("[servidor-e2e-xp-torneio] pronto");
