// O MODO MINI-TORNEIO — liga o orquestrador puro, o executor das mesas de bots e a Mesa solo.
//
//   orquestrador (puro)  ←  fatos  ←  partidas reais (bots: executor · humano: Mesa solo)
//          ↓
//   persistência (checkpoint a cada resultado CONFIRMADO e a cada jogada da partida do humano)
//
// O fluxo é uma máquina de telas simples. Quem decide o próximo passo é `situacao()` do
// orquestrador — esta camada só escolhe a tela que mostra esse passo.
//
// A PARTIDA DO HUMANO é a mesma mesa solo de sempre (`useKingGame` + `Mesa`), com a semente e os
// adversários da chave. O resultado volta ao orquestrador UMA vez: o registro é idempotente e é
// gravado no mesmo instante. A tela final do jogo solo (Placar Final) não aparece aqui: ela
// oferece "Jogar novamente", que no torneio seria refazer uma partida já decidida — a classificação
// da mesa toma o lugar dela.
//
// SEM PRAZO E SEM RECOMEÇO (decisão do dono, 27/11/2026, definitiva — substitui o prazo de 3 min):
//   • o torneio com um humano não expira; nada roda nem renova enquanto a pessoa está fora;
//   • consultar a chave, bloquear a tela, receber notificação ou trocar de app NÃO é sair: a Mesa
//     continua montada e a partida segue exatamente de onde estava;
//   • INTERRUPÇÃO INVOLUNTÁRIA (recarga, app encerrado pelo sistema, navegador fechado): o registro
//     de jogadas ficou no save a cada jogada; o "Continuar" refaz a partida pelo motor e volta à
//     Mesa EXATAMENTE no ponto em que parou (`retomada.ts`);
//   • SAÍDA VOLUNTÁRIA (01/12/2026; substitui a conclusão pelos bots): enquanto o torneio está vivo, sair
//     pergunta — na Mesa e nas telas entre as partidas. PAUSAR guarda tudo; ENCERRAR, confirmado, apaga o
//     torneio, mesmo de quem já se classificou, sem campeão, resultado nem XP. Só a pausa (ou uma
//     interrupção involuntária) deixa o "Continuar mini-torneio".
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useKingGame } from "../game/useKingGame.js";
import { TEMPOS } from "../game/timings.js";
import { armazenamentoDoDono } from "../game/donoDosSaves.js";
import { recompensaLocal, type RecompensaDaPartida } from "../game/recompensaDoXp.js";
import { marcarXpLocalVisto } from "../game/xpLocal.js";
import { registrarMesaDoTorneio } from "../game/xpLocalDasPartidas.js";
import { RecompensaDaPartidaTela } from "../ui/RecompensaDaPartida.js";
import { Mesa } from "../ui/Mesa.js";
import { useBotaoVoltar } from "../ui/useBotaoVoltar.js";
import type { Avatar } from "../ui/avatares.js";
import { FORMATOS, type FormatoId } from "./formatos.js";
import {
  avancarFase, campeao, criarTorneio, faseAtual, faseDaEliminacao, mesaPorId, registrarResultado, situacao,
  ID_DO_HUMANO, type Torneio,
} from "./orquestrador.js";
import { simularPendentes } from "./executor.js";
import { apagarTorneio, lerTorneio, type EstadoDoHumano } from "./persistencia.js";
import { criarSalvador } from "./salvador.js";
import { PartidaDoTorneio } from "./partidaDoTorneio.js";
import { prepararRetomada, AVISO_DE_SAVE_DESCARTADO } from "./retomada.js";
import { qaDaUrl, sementeNova } from "./qa.js";
import { Celebracao } from "./Celebracao.js";
import { ConsultaDaChave } from "./ConsultaDaChave.js";
import { ConfirmarSaida } from "./ConfirmarSaida.js";
import { AvisoDeSave } from "./AvisoDeSave.js";
import { PortaDaConta } from "./PortaDaConta.js";
import {
  chaveLocalDoTorneio, contarPausa, descartarMedicao, encerrarMedicao, medirMesaNaTela,
} from "./tempoDoTorneioSolo.js";
import {
  TelaApresentacao, TelaAvanco, TelaChave, TelaClassificacao, TelaConfronto, TelaEliminado, TelaEscolha, TelaFim,
  TelaPreparando,
} from "./telas.js";
import "./torneio.css";

export { AVISO_DE_SAVE_DESCARTADO };

type Tela =
  | { t: "escolha" }
  | { t: "apresentacao" }
  | { t: "chave" }
  | { t: "preparando" }
  | { t: "confronto" }
  | { t: "partida"; mesaId: string }
  | { t: "classificacao"; mesaId: string }
  | { t: "avanco"; fase: number }
  | { t: "eliminado" }
  | { t: "celebracao" }
  | { t: "fim" };

/**
 * O PILOTO DE TESTE (ver `pilotoDeTeste.ts`) só existe no servidor de desenvolvimento e nos builds
 * de e2e. O Vite troca `import.meta.env` por constantes: no build de produção isto é `false`, o
 * ramo morre e o módulo do piloto não entra no bundle.
 */
const PILOTO_DE_TESTE: boolean =
  import.meta.env.DEV || import.meta.env.MODE === "e2e" || import.meta.env.MODE === "e2e-nativo";

/** A tela que mostra o passo atual do torneio. Usada ao retomar e depois de cada etapa. */
function telaDoMomento(t: Torneio): Tela {
  const s = situacao(t);
  if (s.tipo === "encerrado") return { t: "fim" };
  if (faseDaEliminacao(t) !== null) return { t: "eliminado" };
  if (s.tipo === "simular") return { t: "preparando" };
  if (s.tipo === "jogar") return { t: "confronto" };
  return { t: "avanco", fase: s.proximaFase };
}

interface PropsDoModo {
  /** `true` = "Continuar mini-torneio" da Home; `false` = começar um novo (escolha do formato). */
  continuar: boolean;
  /** O bicho escolhido na Home para um torneio NOVO. Ao continuar, vale o do save. */
  avatar?: Avatar;
  onSair: () => void;
  onOpenAudio: () => void;
}

/**
 * A conta é identificada ANTES de a mesa abrir (`PortaDaConta`): conhecida na hora (web, ou sem login), passa
 * no mesmo quadro; ainda desconhecida (app recém-atualizado), espera, e se não aparecer avisa que o torneio
 * não será salvo e deixa a pessoa escolher. Daí em diante o armazenamento é o da conta que a porta liberou.
 */
export default function ModoTorneio(props: PropsDoModo) {
  return (
    <PortaDaConta continuar={props.continuar} onSair={props.onSair}>
      {(l) => <ModoTorneioDaConta {...props} continuar={l.continuar} dono={l.dono} semSalvar={l.semSalvar} />}
    </PortaDaConta>
  );
}

function ModoTorneioDaConta({
  continuar, avatar, onSair, onOpenAudio, dono, semSalvar,
}: PropsDoModo & {
  /** A conta liberada pela porta; `null` = sem login (save sem dono, como sempre). */
  dono: string | null;
  /** A pessoa escolheu jogar sem salvar: nenhum save é lido nem gravado neste torneio. */
  semSalvar: boolean;
}) {
  // O bot do TORNEIO anda no passo próprio (350 ms); o "Jogar agora" segue no de sempre.
  const g = useKingGame({ passoDoBot: TEMPOS.botPassoNoTorneio });
  // A RETOMADA É LIDA NA MONTAGEM, antes do primeiro quadro: quem toca "Continuar mini-torneio" nunca
  // vê a escolha de formato piscar. Uma partida interrompida sem querer volta direto à Mesa, refeita
  // pelo registro de jogadas, no ponto exato; um resultado ainda não visto aparece antes de tudo.
  // O armazenamento é o da conta que ABRIU o torneio, do começo ao fim (ver `donoDosSaves.ts`).
  const [arm] = useState(() => (semSalvar ? null : armazenamentoDoDono(dono)));
  const [inicio] = useState(() => (continuar ? prepararRetomada(lerTorneio(arm)) : null));
  const [torneio, setTorneio] = useState<Torneio | null>(() => inicio?.torneio ?? null);
  const [tela, setTela] = useState<Tela>(() => {
    if (!inicio?.torneio) return { t: "escolha" };
    return inicio.tela.t === "classificacao" || inicio.tela.t === "partida" ? inicio.tela : telaDoMomento(inicio.torneio);
  });
  const [aviso, setAviso] = useState<string | null>(() => inicio?.aviso ?? null);
  const [progresso, setProgresso] = useState({ feitas: 0, total: 0 });
  const [saindo, setSaindo] = useState(false);

  // Ref espelho: os callbacks assíncronos do executor precisam do torneio de AGORA.
  const atual = useRef<Torneio | null>(inicio?.torneio ?? null);
  // O que o save diz do humano: partida em andamento (com o registro), ou resultado ainda não visto.
  const humano = useRef<EstadoDoHumano>(inicio?.estado ?? {});
  // ENCERRADO pela pessoa: nada mais grava, nem uma jogada ou mesa de bots que termine neste instante.
  const encerrado = useRef(false);
  // SALVAR QUE FALHA AVISA (30/11/2026): uma vez por falha, nunca a cada jogada; o aviso sai se o salvamento
  // voltar. Quem escolheu jogar sem salvar já sabe, e não é avisado de novo.
  const [saveFalhou, setSaveFalhou] = useState(false);
  const salvador = useMemo(
    () => criarSalvador({ arm, semSalvar, avisos: { falhou: () => setSaveFalhou(true), voltou: () => setSaveFalhou(false) } }),
    [arm, semSalvar],
  );
  const gravar = useCallback(() => {
    if (atual.current && !encerrado.current) salvador.gravar(atual.current, humano.current);
  }, [salvador]);
  const confirmar = useCallback((t: Torneio) => {
    atual.current = t;
    setTorneio(t);
    gravar();
  }, [gravar]);

  // O que a leitura pede para o armazenamento: save danificado sai; uma partida concluída na
  // abertura é gravada (o resultado e o "a ver"). Idempotente: rodar duas vezes grava o mesmo.
  useEffect(() => {
    if (inicio?.efeito === "apagar") apagarTorneio(arm);
    else if (inicio?.efeito === "gravar") gravar();
  }, [inicio, gravar, arm]);

  const novo = useCallback((formato: FormatoId) => {
    const qa = qaDaUrl();
    const t = criarTorneio(formato, qa.semente ?? sementeNova(), avatar ?? "leao", {
      qa: qa.semente !== null || qa.maoInicial !== null,
      maoInicial: qa.maoInicial ?? 1,
    });
    setAviso(null);
    humano.current = {};
    setSaindo(false);
    confirmar(t);
    setTela({ t: "apresentacao" });
  }, [avatar, confirmar]);

  const recomecar = useCallback(() => {
    apagarTorneio(arm);
    atual.current = null;
    humano.current = {};
    setTorneio(null);
    setAviso(null);
    setTela({ t: "escolha" });
  }, [arm]);

  // ── as mesas de bots: em fatias, gravando cada mesa confirmada ──
  useEffect(() => {
    if (tela.t !== "preparando" || !atual.current) return;
    let cancelado = false;
    void (async () => {
      let t = atual.current!;
      for (;;) {
        const s = situacao(t);
        if (s.tipo === "simular") {
          const r = await simularPendentes(t, {
            aoProgresso: (feitas, total) => { if (!cancelado) setProgresso({ feitas, total }); },
            aoResultado: (x) => { if (!cancelado) confirmar(x); },
            cancelado: () => cancelado || encerrado.current,
          });
          if (!r) return;
          t = r;
          continue;
        }
        // Eliminado e pedindo para ver o resto: as fases seguintes são todas de bots.
        if (s.tipo === "avancar" && faseDaEliminacao(t) !== null) {
          t = avancarFase(t);
          confirmar(t);
          continue;
        }
        break;
      }
      if (cancelado) return;
      const c = campeao(t);
      setTela(c === null ? telaDoMomento(t) : c === ID_DO_HUMANO ? { t: "celebracao" } : { t: "fim" });
    })();
    return () => { cancelado = true; };
  }, [tela, confirmar]);

  // ── a partida do humano ──
  // Cada jogada (de qualquer assento) entra no registro e é gravada na hora: se o app fechar de
  // repente, a próxima abertura sabe exatamente onde a partida estava. "Recomeçar" (no placar entre
  // mãos) é o mesmo `jogar`: a MESMA mesa, a mesma semente, do início, registro novo.
  const ligar = useCallback((p: PartidaDoTorneio) => {
    const registrar = () => {
      humano.current = { emPartida: p.mesaId, partida: { mesa: p.mesaId, acoes: p.acoes(), conferencia: p.conferencia() } };
      gravar();
    };
    p.aoMudar = registrar;
    registrar();
    g.start(undefined, () => p);
  }, [g, gravar]);
  const jogar = useCallback(() => {
    const t = atual.current;
    const s = t && situacao(t);
    if (!t || !s || s.tipo !== "jogar") return;
    setAviso(null);
    ligar(new PartidaDoTorneio(t, s.mesa));
    setTela({ t: "partida", mesaId: s.mesa.id });
  }, [ligar]);

  // A partida INTERROMPIDA sem querer, refeita pela retomada: liga à Mesa uma vez, na montagem — e os
  // bots retomam o passo deles normalmente (as jogadas já feitas vieram do registro, não de novo).
  const refeita = useRef(inicio?.partida ?? null);
  useEffect(() => {
    const p = refeita.current;
    refeita.current = null;
    if (p) ligar(p);
  }, [ligar]);

  // ── O XP LOCAL DA MESA (regra 3): cada mesa CONCLUÍDA do humano credita, com a fase real, no instante em que a
  // classificação oficial existe — idempotente pelo id estável do save (formato + semente + mesa). Retomar na tela
  // de classificação (app fechado entre a última carta e o resultado) credita a mesma coisa, uma vez. A sequência
  // aparece uma vez por mesa; eliminar depois nunca tira o ganho. Mesas de bots e 1–9 mãos não rendem nada.
  const [recompensa, setRecompensa] = useState<{ r: RecompensaDaPartida; avanca: boolean } | null>(null);
  const mesaClassificada = tela.t === "classificacao" ? tela.mesaId : null;
  useEffect(() => {
    const t = atual.current;
    if (!mesaClassificada || !t) return;
    const out = registrarMesaDoTorneio(t, mesaClassificada, arm);
    if (!out) return;
    const reg = out.registro;
    if ((reg.tipo !== "creditado" && reg.tipo !== "ja-creditado") || !reg.lancamento) return;
    if (reg.tipo === "ja-creditado" && reg.lancamento.visto) return;
    const r = recompensaLocal(reg);
    if (!r) return;
    marcarXpLocalVisto(reg.lancamento.id, arm);
    setRecompensa({ r, avanca: out.avanca });
  }, [mesaClassificada, arm]);

  // ── a CONSULTA DA CHAVE (painel por cima da Mesa) ──
  // Guarda a TELA (o objeto) sobre a qual foi aberta: qualquer troca de tela — fim da partida,
  // "Recomeçar", sair — cria um objeto novo e o painel deixa de valer sozinho. Abrir e fechar não
  // toca em `tela`, no torneio nem no save: a Mesa segue montada por baixo.
  const [consultaSobre, setConsultaSobre] = useState<Tela | null>(null);
  const consultaAberta = tela.t === "partida" && consultaSobre === tela;
  const fecharConsulta = useCallback(() => setConsultaSobre(null), []);

  // ── "SAIR DO MINI-TORNEIO?" (por cima de qualquer tela, com o torneio VIVO) ──
  // A pergunta continua aberta se a tela mudar por baixo (as mesas de bots terminaram, a partida acabou) e
  // some sozinha se o torneio acabar para a pessoa: aí não há o que pausar nem encerrar.
  const vivo = torneio !== null && campeao(torneio) === null && faseDaEliminacao(torneio) === null;
  const saidaAberta = saindo && vivo;
  useEffect(() => { if (!vivo) setSaindo(false); }, [vivo]);
  const perguntarSaida = useCallback(() => setSaindo(true), []);
  const ficar = useCallback(() => setSaindo(false), []);
  // PAUSAR E CONTINUAR DEPOIS (27/11/2026): a Home, sem concluir nada. O registro de jogadas já está no
  // save (gravado a cada jogada), então o "Continuar mini-torneio" refaz a MESMA mesa, sem prazo.
  // Só sai da mesa se o save foi GRAVADO e conferido; senão a pessoa fica, e o diálogo avisa.
  const pausar = useCallback((): boolean => {
    const t = atual.current;
    if (!t || !salvador.pausar(t, humano.current)) return false;
    contarPausa(chaveLocalDoTorneio(t));
    g.goHome();
    onSair();
    return true;
  }, [g, onSair, salvador]);

  // ENCERRAR, já confirmado: primeiro nada mais grava, depois a referência sai do aparelho. A Home desmonta
  // esta tela, e com ela param os bots da Mesa e as mesas simuladas. Nenhum resultado, campeão ou evento.
  const encerrar = useCallback(() => {
    encerrado.current = true;
    if (g.game instanceof PartidaDoTorneio) g.game.aoMudar = null;
    if (atual.current) descartarMedicao(chaveLocalDoTorneio(atual.current));
    apagarTorneio(arm);
    g.goHome();
    onSair();
  }, [g, onSair, arm]);

  // O VOLTAR do aparelho: com um painel aberto, FECHA o painel (não sai da partida); sem painel,
  // pergunta "Sair do mini-torneio?". O `popstate` já consumiu a entrada da Mesa no histórico: ela é
  // reposta, para o próximo VOLTAR continuar valendo para a Mesa (e a limpeza do `useBotaoVoltar`
  // seguir achando a dela).
  const aoVoltarDoAparelho = useCallback(() => {
    window.history.pushState({ king: "mesa" }, "");
    if (consultaAberta) { fecharConsulta(); return; }
    if (saidaAberta) { ficar(); return; }
    perguntarSaida();
  }, [consultaAberta, fecharConsulta, saidaAberta, ficar, perguntarSaida]);
  useBotaoVoltar(tela.t === "partida", aoVoltarDoAparelho);

  // O piloto de teste lê a partida do humano de AGORA — e só enquanto ela está na tela.
  const jogoDoPiloto = useRef<PartidaDoTorneio | null>(null);
  jogoDoPiloto.current = tela.t === "partida" && g.game instanceof PartidaDoTorneio ? g.game : null;
  useEffect(() => {
    if (!PILOTO_DE_TESTE) return;
    let vivo = true;
    let tirar: (() => void) | undefined;
    void import("./pilotoDeTeste.js").then((p) => {
      if (vivo) tirar = p.instalarPilotoDeTeste(() => jogoDoPiloto.current);
    });
    return () => { vivo = false; tirar?.(); };
  }, []);

  // O fim da partida: assim que a leitura da última vaza termina, os fatos vão para o
  // orquestrador — UMA vez (o registro é idempotente, e a mesa sai do estado "em partida").
  const jogo = g.game;
  const fimDaPartida = tela.t === "partida" && jogo instanceof PartidaDoTorneio
    && jogo.mesaId === tela.mesaId && jogo.phase() === "matchEnd" && !g.reviewing;
  useEffect(() => {
    if (!fimDaPartida || !(jogo instanceof PartidaDoTorneio)) return;
    const t = atual.current;
    const fatos = jogo.fatos();
    if (!t || !fatos) return;
    jogo.aoMudar = null;
    humano.current = { aVer: jogo.mesaId, porBots: false };
    confirmar(registrarResultado(t, jogo.mesaId, fatos));
    setAviso(null);
    g.goHome();
    setTela({ t: "classificacao", mesaId: jogo.mesaId });
  }, [fimDaPartida, jogo, confirmar, g]);

  const depoisDaClassificacao = useCallback(() => {
    const t = atual.current;
    if (!t) return;
    // Visto: o resultado deixa de ser "a ver" (e um torneio encerrado pode sair do aparelho).
    humano.current = {};
    gravar();
    setAviso(null);
    const c = campeao(t);
    if (c !== null) { apagarTorneio(arm); setTela(c === ID_DO_HUMANO ? { t: "celebracao" } : { t: "fim" }); return; }
    if (faseDaEliminacao(t) !== null) { setTela({ t: "eliminado" }); return; }
    const s = situacao(t);
    if (s.tipo === "avancar") {
      const t2 = avancarFase(t);
      confirmar(t2);
      setTela({ t: "avanco", fase: faseAtual(t2) });
      return;
    }
    // Na retomada a leitura do save já montou a fase seguinte (ela monta toda fase fechada): quem
    // avançou vê o mesmo "avanço" do fluxo normal antes do próximo confronto.
    const vista = tela.t === "classificacao" ? mesaPorId(t, tela.mesaId) : undefined;
    if (vista && faseAtual(t) > vista.fase) { setTela({ t: "avanco", fase: faseAtual(t) }); return; }
    setTela(telaDoMomento(t));
  }, [confirmar, gravar, tela, arm]);

  // O torneio acabou e o resultado já foi visto: o save sai (não há o que continuar). Enquanto há
  // resultado "a ver" (saiu durante a final), ele fica — a pessoa ainda não viu o desfecho.
  useEffect(() => {
    if (torneio && campeao(torneio) !== null && !humano.current.aVer) apagarTorneio(arm);
  }, [torneio, arm]);

  // O "← Início" das telas: com o torneio vivo, pergunta; acabado (ou ainda sem torneio), só volta.
  const sair = useCallback(() => {
    if (vivo) { perguntarSaida(); return; }
    g.goHome();
    onSair();
  }, [vivo, perguntarSaida, g, onSair]);

  // ── TELEMETRIA MÍNIMA (27/11/2026): tempo com a mesa na tela e visível = jogo efetivo; o resto é
  // "fora". Fim do torneio para a pessoa (campeã, eliminada, ou o fim visto) → UM evento, sem PII.
  const naMesa = tela.t === "partida" ? chaveLocalDoTorneio(torneio ?? { formato: "mini16", semente: 0 }) : null;
  // (Só MEDE: nenhum prazo, nenhuma expiração — o torneio individual continua sem prazo.)
  useEffect(() => (naMesa ? medirMesaNaTela(naMesa) : undefined), [naMesa]);
  const fimParaAPessoa = tela.t === "fim" || tela.t === "celebracao" || tela.t === "eliminado";
  useEffect(() => {
    const t = atual.current;
    if (!fimParaAPessoa || !t) return;
    encerrarMedicao(chaveLocalDoTorneio(t), {
      formato: t.formato,
      campeao: campeao(t) === ID_DO_HUMANO,
      partidas: t.mesas.filter((m) => m.assentos.includes(ID_DO_HUMANO) && m.resultado).length,
    });
  }, [fimParaAPessoa]);

  // A FESTA DA CONQUISTA (confetes) só na PRIMEIRA vez que a tela final aparece: voltar da chave para
  // ela não repete. A passada dura ~5 s; depois de 6 s a festa sai do DOM.
  const [festejou, setFestejou] = useState(false);
  useEffect(() => {
    if (festejou || (tela.t !== "fim" && tela.t !== "celebracao")) return;
    const id = setTimeout(() => setFestejou(true), 6000);
    return () => clearTimeout(id);
  }, [tela, festejou]);

  // ─────────────────────────── render ───────────────────────────
  // A pergunta da saída é sempre a IRMÃ da tela, na mesma posição: abrir, fechar ou trocar a tela por
  // baixo não desmonta a Mesa nem a própria pergunta.
  const comSaida = (conteudo: ReactNode) => (
    <>
      {conteudo}
      {recompensa && tela.t === "classificacao" && (
        <RecompensaDaPartidaTela
          r={recompensa.r}
          rotuloContinuar={recompensa.avanca ? "Próxima fase" : "Continuar"}
          onContinuar={() => { setRecompensa(null); depoisDaClassificacao(); }}
          onFechar={() => setRecompensa(null)}
        />
      )}
      {saidaAberta && <ConfirmarSaida onFicar={ficar} onPausar={pausar} onEncerrar={encerrar} semSalvar={semSalvar} />}
      {saveFalhou && <AvisoDeSave onEntendi={() => setSaveFalhou(false)} />}
    </>
  );
  if (tela.t === "partida") {
    if (!jogo || fimDaPartida) return comSaida(<div className="tn" aria-busy="true" />);
    // A consulta é IRMÃ da Mesa, depois dela no mesmo fragmento (sempre presente): abrir e fechar não
    // muda a posição da Mesa, então o React não a desmonta — mão, placar, vez e relógio seguem iguais.
    const partida = tela;
    return comSaida(
      <>
        <Mesa
          game={jogo}
          reviewing={g.reviewing}
          shake={g.shake}
          castigo={g.castigo}
          onPlay={g.playCard}
          onChooseTrump={g.chooseTrump}
          onAdvance={g.advanceHand}
          onHome={perguntarSaida}
          // "Recomeçar" no placar entre mãos: a MESMA mesa, a mesma semente, do início.
          onRestart={jogar}
          onOpenAudio={onOpenAudio}
          suspender={g.suspender}
          onConsultarChave={torneio ? () => setConsultaSobre(partida) : undefined}
        />
        {consultaAberta && torneio && (
          <ConsultaDaChave torneio={torneio} atual={partida.mesaId} onFechar={fecharConsulta} />
        )}
      </>,
    );
  }

  if (tela.t === "escolha" || !torneio) {
    return <TelaEscolha onEscolher={novo} onSair={sair} aviso={aviso} />;
  }

  const t = torneio;
  const irParaChave = () => setTela({ t: "chave" });

  switch (tela.t) {
    case "apresentacao":
      return comSaida(<TelaApresentacao torneio={t} onComecar={irParaChave} onSair={sair} />);
    case "chave": {
      const s = situacao(t);
      const eliminado = faseDaEliminacao(t) !== null;
      const acao = s.tipo === "encerrado"
        ? { rotulo: "Ver o resultado", onClick: () => setTela({ t: "fim" }) }
        : eliminado
          ? { rotulo: "Voltar", onClick: () => setTela({ t: "eliminado" }) }
          : s.tipo === "jogar"
            ? { rotulo: "Ir para o meu confronto", onClick: () => setTela({ t: "confronto" }) }
            : s.tipo === "simular"
              ? { rotulo: "Jogar as outras mesas", onClick: () => setTela({ t: "preparando" }) }
              : { rotulo: "Continuar", onClick: depoisDaClassificacao };
      return comSaida(<TelaChave torneio={t} aviso={aviso} acao={acao} onSair={sair} />);
    }
    case "preparando":
      return comSaida(<TelaPreparando torneio={t} feitas={progresso.feitas} total={progresso.total} onSair={sair} />);
    case "confronto": {
      const s = situacao(t);
      if (s.tipo !== "jogar") return comSaida(<TelaChave torneio={t} acao={null} onSair={sair} />);
      return comSaida(<TelaConfronto torneio={t} mesa={s.mesa} aviso={aviso} onJogar={jogar} onChave={irParaChave} onSair={sair} />);
    }
    case "classificacao": {
      const m = mesaPorId(t, tela.mesaId);
      if (!m?.resultado) return comSaida(<TelaChave torneio={t} acao={null} onSair={sair} />);
      return comSaida(<TelaClassificacao torneio={t} mesa={m} aviso={aviso} onContinuar={depoisDaClassificacao} onSair={sair} />);
    }
    case "avanco":
      return comSaida(<TelaAvanco torneio={t} fase={tela.fase} onContinuar={() => setTela(telaDoMomento(atual.current ?? t))} onSair={sair} />);
    case "eliminado":
      return (
        <TelaEliminado
          torneio={t}
          onVerResto={campeao(t) === null ? () => setTela({ t: "preparando" }) : null}
          onNovo={recomecar}
          onSair={sair}
        />
      );
    case "celebracao": {
      const c = campeao(t) ?? ID_DO_HUMANO;
      const p = t.participantes[c];
      return (
        <>
          <TelaFim torneio={t} campeaoId={c} onNovo={recomecar} onChave={irParaChave} onSair={sair} festa={!festejou} />
          <Celebracao
            titulo={FORMATOS[t.formato].tituloDoCampeao} frase={FORMATOS[t.formato].fraseDaVitoria} nome={p.nome} avatar={p.avatar} onFim={() => setTela({ t: "fim" })} />
        </>
      );
    }
    case "fim": {
      const c = campeao(t);
      if (c === null) return comSaida(<TelaChave torneio={t} acao={null} onSair={sair} />);
      return <TelaFim torneio={t} campeaoId={c} onNovo={recomecar} onChave={irParaChave} onSair={sair} festa={!festejou} />;
    }
  }
  return null;
}
