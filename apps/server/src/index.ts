// Ponto de entrada do servidor do KING. Sobe a instância definida em `app.ts` e escuta.
//
// A PORTA vem do ambiente quando ele a fornece. Provedores de hospedagem — Colyseus Cloud
// inclusive — escolhem a porta e a injetam em `PORT`; um servidor que ignora essa variável sobe
// numa porta que ninguém está escutando e aparenta estar "no ar" sem receber uma conexão sequer.
// Sem `PORT` definida, o comportamento local continua exatamente o mesmo de antes: 2567.
//
// A IDENTIDADE É RESOLVIDA ANTES DE ESCUTAR. O arquivo persistente (`/etc/king/server.env`) é lido
// aqui, pelo próprio processo — e não pela shell que o (re)iniciou —, e o modo é decidido já no
// boot. Configuração incoerente derruba a subida com o código 78 (EX_CONFIG), em vez de deixar o
// servidor no ar num modo que ninguém declarou. Ver `config/ambiente.ts`.
import { PORTA_PADRAO, servidor } from "./app.js";
import { verificadorEmUso } from "./auth/identidade.js";
import { ConfiguracaoInvalida, prepararIdentidade } from "./config/ambiente.js";
import { ConfiguracaoDeProgressoInvalida, lerConfiguracaoDeProgresso } from "./progresso/config.js";
import { OutboxDeProgresso } from "./progresso/outbox.js";
import { resumoSeguro } from "./progresso/falhas.js";
import { repositorioPg } from "./progresso/repositorio.js";
import { ServicoDeProgresso, configurarProgresso } from "./progresso/servico.js";
import { configurarCosmeticos, fonteDeCosmeticosPg } from "./progresso/cosmeticos.js";
import { AVATARES, TEMAS_DA_MESA } from "./rooms/identidade.js";
import { armazemEmDisco, armazemEmMemoria, configurarArmazem, type ArmazemDeTorneios } from "./torneio/armazem.js";
import { ConfiguracaoDeTorneioInvalida, resolverArmazemDeTorneios, verificarDiretorio } from "./torneio/configuracao.js";
import { marcarEncerramentoDoProcesso, recuperarTorneios } from "./rooms/TorneioRoom.js";

const SAIDA_CONFIGURACAO_INVALIDA = 78;

try {
  const { resumo } = prepararIdentidade(process.env);
  // Resolve e guarda o verificador AGORA: um erro aqui derruba o boot, e não a primeira entrada.
  verificadorEmUso();
  console.log(`[king] ${resumo}`);
} catch (e) {
  if (e instanceof ConfiguracaoInvalida) {
    console.error(`[king] configuração de identidade inválida: ${e.message}`);
    process.exit(SAIDA_CONFIGURACAO_INVALIDA);
  }
  throw e;
}

// O PROGRESSO É RESOLVIDO DO MESMO JEITO, EM ARQUIVO PRÓPRIO (`/etc/king/progress.env`). Ausente,
// o progresso fica desligado e o jogo segue igual. Presente e incoerente, derruba o boot com 78.
// Ver `progresso/config.ts`.
try {
  const progresso = lerConfiguracaoDeProgresso(process.env);
  if (progresso.modo === "database") {
    const repositorio = repositorioPg({ connectionString: progresso.url, ca: progresso.ca });
    const servico = new ServicoDeProgresso(new OutboxDeProgresso(progresso.outbox), repositorio);
    configurarProgresso(servico);
    // OS COSMÉTICOS (Entrega B) leem pelo MESMO pool e obedecem ao MESMO disjuntor: fora de
    // `closed`, nenhuma mesa pergunta nada ao banco e todo mundo joga sem cosmético.
    configurarCosmeticos(fonteDeCosmeticosPg({
      consultar: (ids) => repositorio.cosmeticosDaSala(ids),
      consultarMesa: (id) => repositorio.mesaDoAnfitriao(id),
      consultarAvatares: (id) => repositorio.avataresDoJogador(id),
      pronto: () => servico.estado === "closed",
    }, TEMAS_DA_MESA, AVATARES));
    console.log("[king] progress mode: database");
    // UMA sonda e, se passar, as pendências de um boot anterior. NÃO segura a subida: o jogo sobe
    // mesmo com o banco recusando a credencial (open_auth) ou com o pooler bloqueado (open_circuit).
    // Depois dela, e SÓ AQUI (a sonda de ativação nunca), o expurgo das lápides de hora em hora (E-2)
    // — nos DOIS desfechos: com o outbox ilegível no boot, a rodada adia sozinha e volta a valer quando
    // o disco voltar, em vez de o expurgo ficar desligado até o próximo restart.
    void servico.iniciar().then(
      ({ estado, balanco }) => console.log(`[king] progresso: ${estado}${balanco
        ? ` · reprocessado: ${balanco.entregues} entregue(s), ${balanco.pendentes} pendente(s), ${balanco.corrompidas.length} ilegível(is)`
        : ""}`),
      (e) => console.error(`[king] progresso: ${servico.estado} · o outbox não pôde ser reprocessado no boot (${resumoSeguro(e)})`),
    ).finally(() => servico.iniciarExpurgoDeLapides());
  } else {
    console.log(`[king] progress mode: disabled (${progresso.motivo})`);
  }
} catch (e) {
  if (e instanceof ConfiguracaoDeProgressoInvalida) {
    console.error(`[king] configuração de progresso inválida: ${e.message}`);
    process.exit(SAIDA_CONFIGURACAO_INVALIDA);
  }
  throw e;
}

const porta = Number(process.env.PORT) || PORTA_PADRAO;

// O MINI-TORNEIO ONLINE. Sob o PM2 (produção) a persistência em `/var/lib/king/torneios` é
// OBRIGATÓRIA e conferida AGORA, antes de escutar: diretório ausente, com outro dono, permissão
// diferente de 0700 ou que recuse a sonda de gravação derruba o boot com 78 — produção nunca cai em
// memória em silêncio. Fora do PM2 (local, CI, smoke) é memória, e o log diz isso. Ver torneio/configuracao.ts.
let armazemDeTorneios: ArmazemDeTorneios;
try {
  const modo = resolverArmazemDeTorneios(process.env);
  if (modo.modo === "disco") {
    const d = verificarDiretorio(modo.dir);
    armazemDeTorneios = armazemEmDisco(modo.dir);
    console.log(`[king] torneio online: persistência em disco (${modo.dir}, origem ${modo.origem}, dono ${d.dono}, permissão ${d.permissao}, sonda ${d.sonda})`);
  } else {
    armazemDeTorneios = armazemEmMemoria();
    console.log(`[king] torneio online: memória — ${modo.motivo}; um reinício perde os torneios`);
  }
  configurarArmazem(armazemDeTorneios);
} catch (e) {
  if (e instanceof ConfiguracaoDeTorneioInvalida) {
    console.error(`[king] configuração do torneio online inválida: ${e.message}`);
    process.exit(SAIDA_CONFIGURACAO_INVALIDA);
  }
  throw e;
}

// Encerramento do processo (pm2 restart/stop, deploy, reboot): o Colyseus vai derrubar todas as
// salas. Isso NÃO é o fim de nenhum torneio — os arquivos ficam e o próximo boot reabre tudo.
servidor.onBeforeShutdown(() => { marcarEncerramentoDoProcesso(); });

void servidor.listen(porta).then(async () => {
  if (!armazemDeTorneios.duravel) return;
  try {
    const r = await recuperarTorneios();
    console.log(`[king] torneio online: ${r.reabertos} reaberto(s), ${r.expirados} expirado(s), ${r.descartados} descartado(s), `
      + `${r.ilegiveis} ilegível(is) em quarentena, ${r.orfaos} temporário(s) órfão(s) apagado(s), ${r.ignorados} ignorado(s), ${r.falhas} falha(s)`);
  } catch (e) {
    console.error(`[king] torneio online: a recuperação falhou (${resumoSeguro(e)})`);
  }
});
