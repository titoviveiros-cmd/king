// SERVIDOR DE JOGO DO TESTE DE PONTA A PONTA DO TORNEIO ONLINE.
//
// É o servidor COMPILADO deste commit (apps/server/dist), o mesmo `servidor` que a produção sobe —
// só que iniciado por este script, que antes acelera os prazos de BOT e de AUSENTE (o bot joga em
// 1 ms, quem saiu da mesa vira assistido em 1,5 s) pela mesma costura dos testes do servidor
// (`configurarTempos`). Os prazos de quem está na mesa jogando não mudam de natureza: só ficam curtos.
//
// A identidade é a de produção (MODO B): KING_IDENTITY_MODE=permanent e SUPABASE_URL apontando para
// o emissor local (loopback HTTP é aceito só para 127.0.0.1/localhost — ver config/ambiente.ts).
import { servidor } from "../../server/dist/app.js";
import { configurarTempos } from "../../server/dist/match/tempos.js";
import { armazemEmDisco, configurarArmazem } from "../../server/dist/torneio/armazem.js";
import { verificarDiretorio } from "../../server/dist/torneio/configuracao.js";
import { configurarLimites } from "../../server/dist/torneio/coordenador.js";
import { chmodSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

configurarTempos({
  cortesiaDoBot: 1,
  turno: 1_500,
  trunfo: 1_500,
  primeiraJogadaExtra: 0,
  autoReadyConectado: 1_500,
  autoReadyDesconectado: 50,
  pisoDoPlacar: 300,
  pisoDoPlacarDoRei: 300,
  aberturaDaUltimaMao: 0,
  chegadaNaMesaDoTorneio: 2_000,
  descarteDaMesaDoTorneio: 60_000,
});

// O INTERVALO ENTRE FASES (27/11/2026) fica curto aqui (5 s por padrão), mas EXISTE: os testes veem a
// contagem, o "Estou pronto" e a abertura automática pelo mesmo servidor compilado.
configurarLimites({ intervaloEntreFasesMs: Number(process.env.KING_E2E_INTERVALO_MS ?? 5_000) });

// PERSISTÊNCIA EM DISCO, como em produção: diretório temporário 0700, conferido pela MESMA função do
// boot (dono, permissão, sonda de gravação) e gravado a cada mudança das partidas jogadas pela interface.
const dirDosTorneios = mkdtempSync(join(tmpdir(), "king-e2e-torneios-"));
if (process.platform !== "win32") chmodSync(dirDosTorneios, 0o700);
verificarDiretorio(dirDosTorneios);
configurarArmazem(armazemEmDisco(dirDosTorneios));
console.log(`[servidor-e2e-torneio] torneios em disco: ${dirDosTorneios}`);

const porta = Number(process.env.PORT ?? 2569);
await servidor.listen(porta);
console.log(`[servidor-e2e-torneio] ouvindo em ${porta}`);
