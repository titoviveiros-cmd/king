import { Suspense, lazy, useCallback, useEffect, useState } from "react";
import { usePartidaIndividual } from "./game/usePartidaIndividual.js";
import { resumoDaPartidaSalva } from "./game/partidaIndividual.js";
import { jogosSemConta } from "./game/recuperacaoDeSaves.js";
import { SaidaDaPartida } from "./ui/SaidaDaPartida.js";
import { Home, preparoDoConvite, type IndividualDaHome, type NaContaDaHome, type OnlineDaHome, type PreparoDaHome, type TorneioDaHome, type TutorialDaHome } from "./ui/Home.js";
import { AVATARES, type Avatar } from "./ui/avatares.js";
import { haTorneioParaContinuar } from "./torneio/persistencia.js";
import { identificarContaDaHome } from "./game/identificarConta.js";
import { encerrarTorneioEliminado } from "./torneio/retomada.js";
import "./torneio/home.css";
import { Mesa } from "./ui/Mesa.js";
import { AudioPanel } from "./ui/AudioPanel.js";
import { RotateGate } from "./ui/RotateGate.js";
import { useBotaoVoltar } from "./ui/useBotaoVoltar.js";
import { servidorConfigurado } from "./net/servidor.js";
import { useSalaParaVoltar } from "./game/useSalaParaVoltar.js";
import { codigoDaRecuperacao, lerRecuperacao } from "./net/recuperacao.js";
import { orientacaoDaVoltaAntiga } from "./net/voltaAntiga.js";
import { useTorneioParaVoltar } from "./torneio/online/useTorneioParaVoltar.js";
import { identidadeConfigurada } from "./auth/identidade.js";
import { torneioOnlineLigado, type AmbienteDoTorneio } from "./torneio/online/disponibilidade.js";
import type { Entrada } from "./modos.js";
import type { Convite } from "./net/convite.js";
import { anunciarAbertura } from "./analytics/iniciar.js";
import { armazenamentoLocal } from "./tutorial/persistencia.js";
import { useConta, usePainelDaConta } from "./auth/useConta.js";
import { PainelConta } from "./ui/PainelConta.js";
import { aoConviteDoApp } from "./nativo/linkDoApp.js";
import { haSessaoGuardada, leitorDeProgressoConfigurado } from "./auth/progresso.js";
import { ehDeTorneio } from "./game/celebracaoDoXp.js";
import { useCelebracoesDaHome } from "./game/useVitrineEPainel.js";
import { SubidaDeNivel } from "./ui/CelebracaoDoXp.js";

// A SIMULAÇÃO DO XP (só homologação): fora dos builds de teste, `DemoDoXp` é `null` e o import() fica
// num ramo morto — o bundle de produção não contém o arquivo.
const DemoDoXp = import.meta.env.VITE_KING_DEMO_XP === "1" ? lazy(() => import("./ui/DemoDoXp.js")) : null;
const pedeDemoDoXp = (): boolean => {
  try { return new URLSearchParams(window.location.search).has("demo-xp"); } catch { return false; }
};
import { cosmeticosConfigurados, DESBLOQUEAVEIS, liberadosNo } from "./auth/cosmeticos.js";
import { NovoItemDesbloqueado, VitrineDeItens } from "./ui/Cosmeticos.js";
import { lerResumoLocal } from "./game/xpLocal.js";
import { MeusRecordes } from "./ui/Recordes.js";
import { leitorDeRecordesConfigurado } from "./auth/recordes.js";
import { Ranking, pedeDemoDoRanking } from "./ui/Ranking.js";
import { leitorDeRankingConfigurado } from "./auth/ranking.js";
import { gravadorDoPerfilConfigurado } from "./auth/perfilDoRanking.js";
import { AVISO_SOLO_INDISPONIVEL, aparelhoOnline, oferecerSoloNaConta } from "./game/soloNaConta.js";

/**
 * Dois modos, uma Mesa.
 *
 * `usePartidaIndividual` (o `useKingGame` com a partida salva) e `useKingOnline` (multiplayer) devolvem a MESMA forma. Como hook
 * não pode ser chamado condicionalmente, cada modo é um COMPONENTE — e é o App que escolhe qual
 * montar. Assim o motor local não fica rodando à toa durante uma partida online.
 *
 * O modo online entra por `lazy()` porque é o único caminho que chega ao cliente Colyseus: quem
 * abre o app para jogar com os bots não baixa o SDK de rede.
 */
const ModoOnline = lazy(() => import("./ModoOnline.js"));

/**
 * APRENDA KING também entra por `lazy()`. Ele carrega quatro cenários e um roteiro que quem já
 * aprendeu nunca mais vai abrir — não faz sentido esse peso viajar em toda visita.
 */
/**
 * O MINI-TORNEIO também entra por `lazy()`: as telas da chave e a celebração só viajam para quem
 * abre o torneio. O orquestrador e a persistência são pequenos e ficam no bundle principal, porque
 * a Home precisa saber, sem abrir nada, se há um torneio para continuar.
 */
const ModoTorneio = lazy(() => import("./torneio/ModoTorneio.js"));
/**
 * O MINI-TORNEIO ONLINE entra por `lazy()` como o multiplayer: é o caminho que fala com a sala de
 * torneio do servidor, e quem nunca o abre não baixa nada dele.
 */
const ModoTorneioOnline = lazy(() => import("./torneio/online/ModoTorneioOnline.js"));

/**
 * O torneio online aparece? Interruptor de publicação () E identidade.
 * Ver torneio/online/disponibilidade.ts — é o que permite fazer o merge antes de ligar o recurso.
 */
function torneioOnlineDisponivel(): boolean {
  return torneioOnlineLigado(import.meta.env as AmbienteDoTorneio, identidadeConfigurada().configurado);
}

/** O código de um convite de torneio na URL (`?torneio=123456`), lido uma vez na abertura. */
function codigoDeTorneioDaUrl(): string | null {
  try {
    const c = new URLSearchParams(window.location.search).get("torneio") ?? "";
    return /^d{6}$/.test(c) ? c : null;
  } catch { return null; }
}

const Tutorial = lazy(() => import("./tutorial/Tutorial.js").then((m) => ({ default: m.Tutorial })));

export function App({ convite = null }: { convite?: Convite | null } = {}) {
  const [audioOpen, setAudioOpen] = useState(false);
  const [entrada, setEntrada] = useState<Entrada | null>(null);
  // O QUE A HOME ABRE PRONTO: o convite do link (código preenchido, ou o aviso de link inválido)
  // e, depois, a volta de uma entrada que falhou (apelido e código mantidos, com o motivo). Vale
  // UMA vez: a Home avisa que leu, e voltar de uma partida depois disso abre a Home de sempre.
  const [preparo, setPreparo] = useState<PreparoDaHome | null>(() => preparoDoConvite(convite)
    ?? (codigoDeTorneioDaUrl() ? { aviso: `Convite para o torneio ${codigoDeTorneioDaUrl()}: toque em "Mini-torneio online".` } : null));
  // O TUTORIAL NUNCA SE ABRE SOZINHO. Quem abre o KING cai na Home, sempre — mesmo na primeira
  // vez, mesmo com armazenamento zerado. O APRENDA KING é um convite na Home ("Aprenda KING" /
  // "Rever como se joga"), e só o toque nele monta o tutorial. O progresso salvo continua valendo:
  // é lido quando ele abre, para retomar de onde parou.
  const [tutorialAberto, setTutorialAberto] = useState(false);
  // O MINI-TORNEIO ABERTO: novo (com o avatar recém-escolhido na Home) ou a continuação do salvo.
  const [torneioAberto, setTorneioAberto] = useState<{ continuar: boolean; avatar?: Avatar } | null>(null);
  // O MINI-TORNEIO ONLINE aberto, com o apelido e o bicho escolhidos na Home.
  // `solo`: o mini-torneio individual VALENDO XP NA CONTA (08/12/2026), aberto pela escolha do "Jogar mini-torneio".
  const [torneioOnline, setTorneioOnline] = useState<{ nick: string; avatar: Avatar; retomar?: string; solo?: true } | null>(null);
  // O SERVIDOR DISSE que o individual na conta está desligado (4017): nesta execução a Home volta a ser só local.
  const [soloDesligado, setSoloDesligado] = useState(false);
  /**
   * O AVATAR DO FLUXO DE AMIGOS (30/11/2026): escolhido uma vez, vale para a sala e para o torneio online,
   * acompanha a troca feita no lobby e é esquecido quando a partida começa — a próxima pede de novo. Só em
   * memória: trocar ou excluir a conta recarrega o app, e nada passa de uma conta para outra.
   */
  const [avatarDosAmigos, setAvatarDosAmigos] = useState<Avatar | null>(null);
  const [conviteDeTorneio] = useState(codigoDeTorneioDaUrl);
  const [tutorialConcluido, setTutorialConcluido] = useState(() => armazenamentoLocal.ler().concluido);

  // Uma abertura por página: a trava mora no módulo, e não num ref, para que nem uma remontagem
  // do App anuncie duas vezes.
  useEffect(() => { anunciarAbertura(); }, []);

  // CONVITE COM O APP JÁ ABERTO (App Link / Universal Link): o código vai para o campo da Home —
  // nunca uma entrada na sala. A Home lê o preparo na montagem; a versão nova a remonta (só a Home:
  // uma partida contra os bots em andamento não é tocada, e o preparo espera a volta à Home).
  const [versaoDoPreparo, setVersaoDoPreparo] = useState(0);
  useEffect(() => aoConviteDoApp((c) => {
    setPreparo(preparoDoConvite(c));
    setVersaoDoPreparo((v) => v + 1);
  }), []);

  // Esc fecha o painel de áudio (teclado de PC).
  useEffect(() => {
    if (!audioOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setAudioOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [audioOpen]);

  const abrirAudio = useCallback(() => setAudioOpen(true), []);
  const voltarParaLocal = useCallback((retorno?: PreparoDaHome) => {
    if (retorno?.avisoDoSolo === AVISO_SOLO_INDISPONIVEL) setSoloDesligado(true);
    setPreparo(retorno ?? null);
    setEntrada(null);
  }, []);
  // O MINI-TORNEIO NA CONTA RECUSADO: a mesma volta, com a frase junto da fileira principal.
  const recusaDoTorneioNaConta = useCallback((aviso: string) => {
    if (aviso === AVISO_SOLO_INDISPONIVEL) setSoloDesligado(true);
    setPreparo({ avisoDoSolo: aviso });
    setTorneioOnline(null);
  }, []);
  const preparoLido = useCallback(() => setPreparo(null), []);

  const tutorial: TutorialDaHome = {
    onAbrir: () => setTutorialAberto(true),
    concluido: tutorialConcluido,
  };
  const fecharTutorial = useCallback((concluido: boolean) => {
    setTutorialAberto(false);
    if (concluido) setTutorialConcluido(true);
  }, []);

  // O "CONTINUAR MINI-TORNEIO" NÃO TEM PRAZO (decisão do dono, 27/11/2026 — o torneio com um humano
  // e bots espera dias ou semanas). Nada roda na Home para isso: o botão é lido a cada render.
  // ELIMINADO NÃO CONTINUA (27/11/2026): ao chegar à Home com um torneio salvo em que o humano foi
  // eliminado, a referência de retomada sai e o resultado da participação aparece UMA vez — recarregar
  // não traz nem o botão nem o aviso de volta.
  const [avisoDoTorneio, setAvisoDoTorneio] = useState<string | null>(null);
  useEffect(() => {
    if (torneioAberto) return;
    const aviso = encerrarTorneioEliminado();
    if (aviso) setAvisoDoTorneio(aviso);
  }, [torneioAberto]);

  const torneio: TorneioDaHome = {
    onAbrir: (avatar) => { setAvisoDoTorneio(null); setTorneioAberto({ continuar: false, avatar }); },
    aviso: avisoDoTorneio,
    // Lido a cada render da Home: é um JSON pequeno, e a resposta muda quando um torneio termina.
    podeContinuar: haTorneioParaContinuar(),
    onContinuar: () => setTorneioAberto({ continuar: true }),
  };
  const fecharTorneio = useCallback(() => setTorneioAberto(null), []);
  const fecharTorneioOnline = useCallback(() => setTorneioOnline(null), []);

  return (
    <>
      {torneioOnline ? (
        <Suspense fallback={<Carregando texto="Conectando ao torneio…" />}>
          <ModoTorneioOnline
            nick={torneioOnline.nick} avatar={torneioOnline.avatar} codigoInicial={conviteDeTorneio}
            retomar={torneioOnline.retomar}
            onSair={fecharTorneioOnline} onOpenAudio={abrirAudio}
            // O avatar do solo é da escolha da fileira principal: não vira o "avatar dos amigos".
            aoMudarAvatar={torneioOnline.solo ? undefined : setAvatarDosAmigos}
            solo={torneioOnline.solo === true} onRecusaDoSolo={recusaDoTorneioNaConta}
          />
        </Suspense>
      ) : torneioAberto ? (
        <Suspense fallback={<Carregando texto="Montando a chave…" />}>
          <ModoTorneio
            continuar={torneioAberto.continuar} avatar={torneioAberto.avatar}
            onSair={fecharTorneio} onOpenAudio={abrirAudio}
          />
        </Suspense>
      ) : tutorialAberto ? (
        <Suspense fallback={<Carregando texto="Preparando a mesa…" />}>
          <Tutorial onSair={fecharTutorial} onOpenAudio={abrirAudio} />
        </Suspense>
      ) : entrada === null ? (
        <ModoLocal
          onOpenAudio={abrirAudio} tutorial={tutorial} torneio={torneio} avatarDosAmigos={avatarDosAmigos}
          onIrParaOnline={(e) => {
            if (e.tipo !== "voltar" && !(e.tipo === "criar" && e.solo)) setAvatarDosAmigos(AVATARES.find((a) => a === e.avatar) ?? null);
            setEntrada(e);
          }}
          onTorneioOnline={(nick, avatar, retomar) => { if (!retomar) setAvatarDosAmigos(avatar); setTorneioOnline({ nick, avatar, retomar }); }}
          onTorneioNaConta={(nick, avatar) => setTorneioOnline({ nick, avatar, solo: true })}
          soloDesligado={soloDesligado}
          preparo={preparo} onPreparoLido={preparoLido} versaoDoPreparo={versaoDoPreparo}
        />
      ) : (
        <Suspense fallback={<Carregando texto="Conectando…" />}>
          <ModoOnline entrada={entrada} onOpenAudio={abrirAudio} onSair={voltarParaLocal} aoMudarAvatar={setAvatarDosAmigos} />
        </Suspense>
      )}
      {audioOpen && <AudioPanel onClose={() => setAudioOpen(false)} />}
      <RotateGate />
    </>
  );
}

/** Enquanto um pedaço carregado sob demanda chega. Na prática, um piscar. */
function Carregando({ texto }: { texto: string }) {
  return (
    <div className="home">
      <div className="kw">KING</div>
      <div className="foot">{texto}</div>
    </div>
  );
}

// ─────────────────────────────── MODO LOCAL / BOTS ───────────────────────────────

function ModoLocal({
  onOpenAudio, onIrParaOnline, tutorial, preparo, onPreparoLido, versaoDoPreparo = 0, torneio, onTorneioOnline,
  avatarDosAmigos, onTorneioNaConta, soloDesligado = false,
}: {
  /** O mini-torneio individual VALENDO XP NA CONTA (08/12/2026). */
  onTorneioNaConta?: (nick: string, avatar: Avatar) => void;
  /** O servidor recusou o individual na conta por estar desligado: a Home volta a ser só local. */
  soloDesligado?: boolean;
  /** O avatar já escolhido no fluxo de amigos, ou `null`. */
  avatarDosAmigos: Avatar | null;
  onOpenAudio: () => void;
  /** O mini-torneio ONLINE (amigos + bots), oferecido no painel de amigos. */
  onTorneioOnline?: (nick: string, avatar: Avatar, retomar?: string) => void;
  /** O mini-torneio na Home (Entrega B). */
  torneio?: TorneioDaHome;
  onIrParaOnline: (e: Entrada) => void;
  tutorial: TutorialDaHome;
  preparo: PreparoDaHome | null;
  /** Muda quando um convite chega com o app aberto: remonta a Home para ela ler o preparo novo. */
  versaoDoPreparo?: number;
  onPreparoLido: () => void;
}) {
  const g = usePartidaIndividual();
  const { screen, goHome, pausar } = g;

  // SAIR DA PARTIDA INDIVIDUAL (29/11/2026): "Sair" e o VOLTAR do aparelho perguntam — continuar, pausar
  // ou encerrar. Terminada a partida, não há o que perguntar. Com a pergunta aberta, os bots esperam.
  const [saidaAberta, setSaidaAberta] = useState(false);
  const emAndamento = screen === "mesa" && !!g.game && !g.game.finished();
  const perguntando = saidaAberta && emAndamento;
  useEffect(() => { pausar(perguntando); }, [perguntando, pausar]);
  const sair = useCallback(() => { if (emAndamento) setSaidaAberta(true); else goHome(); }, [emAndamento, goHome]);
  const ficar = useCallback(() => setSaidaAberta(false), []);
  const aoVoltarDoAparelho = useCallback(() => {
    if (!emAndamento) { goHome(); return; }
    // O `popstate` já consumiu a entrada da Mesa no histórico: ela é reposta (como no mini-torneio).
    window.history.pushState({ king: "mesa" }, "");
    setSaidaAberta((v) => !v);
  }, [emAndamento, goHome]);
  useBotaoVoltar(screen === "mesa", aoVoltarDoAparelho);
  // Lido a cada render da Home, como o do mini-torneio: muda ao pausar, terminar, encerrar ou trocar de conta.
  const [, reler] = useState(0);
  // App recém-atualizado: a sessão está no cofre e o id da conta ainda não foi anotado. Identifica-o (sem rede)
  // e redesenha a Home, para o "Continuar" aparecer. Conta já conhecida, ou sem login: não faz nada.
  useEffect(() => identificarContaDaHome(() => reler((n) => n + 1)), []);
  const salva = screen === "home" ? resumoDaPartidaSalva() : null;
  const individual: IndividualDaHome = {
    podeContinuar: salva !== null,
    resultado: salva?.tipo === "resultado",
    onContinuar: () => { if (!g.continuar()) reler((n) => n + 1); },
  };

  // A conta vive na Home, e o retorno do Google é processado aqui dentro, uma vez. `null` quando
  // esta publicação não vincula contas — e aí a Home é exatamente a de sempre.
  const conta = useConta();
  // O PAINEL "CONTA" (Fase 9): vincular, "Já tenho uma conta" e excluir. Oferecido no app sempre
  // que houver identidade; na web, só para quem já tem conta neste navegador.
  const painelDaConta = usePainelDaConta();
  const [contaAberta, setContaAberta] = useState(false);

  // O PROGRESSO É RELIDO CADA VEZ QUE A HOME APARECE — é assim que o XP de uma partida online
  // aparece na volta dela. Só leitura, e só com sessão já guardada neste aparelho: quem nunca
  // entrou online não ganha convidado novo para ver um zero.
  const naHome = screen === "home" || !g.game;
  const [demoXp, setDemoXp] = useState(() => DemoDoXp !== null && pedeDemoDoXp());
  const [itensAbertos, setItensAbertos] = useState(false);
  const [recordesAbertos, setRecordesAbertos] = useState(false);
  const [rankingAberto, setRankingAberto] = useState(false);
  // O progresso, OS ITENS DA COROA (Entrega B, lidos junto com ele), o XP QUE CHEGOU DEPOIS (28/11/2026) e a vitrine
  // junto com o painel da subida: nunca repetem o mesmo item, e um item só é marcado como visto quando a tela que o
  // mostra abre de verdade (ver `useCelebracoesDaHome`). Atrás de outra tela, nada aparece nem é marcado.
  const { progresso, cosmeticos, vitrinePainel } = useCelebracoesDaHome(
    leitorDeProgressoConfigurado(), cosmeticosConfigurados(), naHome, itensAbertos || contaAberta || recordesAbertos || rankingAberto,
  );

  // Lidos direto dos módulos puros: saber se há servidor configurado não exige abrir conexão
  // nenhuma — e nenhum destes dois módulos toca no cliente Colyseus.
  const servidor = servidorConfigurado();
  const salaParaVoltar = useSalaParaVoltar(naHome);
  const torneioParaVoltar = useTorneioParaVoltar(naHome);
  const abreTorneio = servidor.ok && torneioOnlineDisponivel() ? onTorneioOnline : undefined;
  const online: OnlineDaHome = {
    indisponivel: servidor.ok ? null : servidor.motivo,
    podeVoltar: salaParaVoltar,
    avatarEscolhido: avatarDosAmigos,
    salaGuardada: () => { const c = lerRecuperacao(); return c && codigoDaRecuperacao(c); },
    avisoAoAbrir: () => orientacaoDaVoltaAntiga(),
    torneioParaVoltar: abreTorneio ? torneioParaVoltar : null,
    onVoltarAoTorneio: abreTorneio && ((codigo, nick, avatar) => abreTorneio(nick, avatar, codigo)),
    onCriar: (nick, avatar) => onIrParaOnline({ tipo: "criar", nick, avatar }),
    onEntrar: (codigo, nick, avatar) => onIrParaOnline({ tipo: "entrar", codigo, nick, avatar }),
    onVoltar: () => onIrParaOnline({ tipo: "voltar" }),
    // O torneio online exige CONTA verificada: só é oferecido onde há provedor de identidade (a
    // publicação com Supabase, ou o build de teste com o emissor local).
    onTorneioOnline: abreTorneio && ((nick, avatar) => abreTorneio(nick, avatar)),
    preparo,
    onPreparoLido,
  };
  // ONDE VALE O XP (08/12/2026): "Valendo XP na conta" só com servidor, identidade, conta neste aparelho e rede.
  // Faltando algo, a Home é a de sempre (só local). O torneio na conta segue também o interruptor do torneio online.
  const oferecerNaConta = oferecerSoloNaConta({
    servidor: servidor.ok, identidade: identidadeConfigurada().configurado, online: aparelhoOnline(),
    conta: conta?.estado, sessaoGuardada: haSessaoGuardada(), recusadoNestaExecucao: soloDesligado,
  });
  const naConta: NaContaDaHome | undefined = oferecerNaConta ? {
    disponivel: aparelhoOnline,
    individual: (nick, avatar) => onIrParaOnline({ tipo: "criar", nick, avatar, solo: true }),
    ...(abreTorneio && onTorneioNaConta ? { torneio: onTorneioNaConta } : {}),
  } : undefined;

  if (screen === "home" || !g.game) {
    return (
      <>
        <Home
          key={versaoDoPreparo}
          individual={individual}
          naConta={naConta}
          semConta={jogosSemConta(() => reler((n) => n + 1))}
          onStart={g.start}
          onOpenAudio={onOpenAudio}
          online={online}
          tutorial={tutorial}
          conta={conta ?? undefined}
          progresso={progresso}
          onAbrirConta={painelDaConta.oferecer ? () => setContaAberta(true) : undefined}
          itens={cosmeticos.disponivel
            ? { liberados: liberadosNo(cosmeticos.nivel).length, total: DESBLOQUEAVEIS.length, onAbrir: () => setItensAbertos(true) }
            : undefined}
          onAbrirItens={() => setItensAbertos(true)}
          onAbrirRecordes={() => setRecordesAbertos(true)}
          // O ranking existe onde há identidade (ou na demonstração dos builds de teste): sem conta possível, nada a mostrar.
          onAbrirRanking={leitorDeRankingConfigurado() || pedeDemoDoRanking() ? () => setRankingAberto(true) : undefined}
          // Relido aqui: recuperar um jogo (ou a conta aparecer) redesenha só este modo.
          torneio={torneio && { ...torneio, podeContinuar: haTorneioParaContinuar() }}
        />
        {rankingAberto && (
          <Ranking progresso={progresso} leitor={leitorDeRankingConfigurado()} leitorDeRecordes={leitorDeRecordesConfigurado()}
            gravadorDoPerfil={gravadorDoPerfilConfigurado()}
            onFechar={() => setRankingAberto(false)} />
        )}
        {recordesAbertos && (
          <MeusRecordes progresso={progresso} leitor={leitorDeRecordesConfigurado()} onFechar={() => setRecordesAbertos(false)} />
        )}
        {itensAbertos && (
          <VitrineDeItens
            progresso={progresso}
            comSessao={haSessaoGuardada()}
            local={lerResumoLocal()}
            equipados={cosmeticos.equipados}
            ocupado={cosmeticos.ocupado}
            aviso={cosmeticos.aviso}
            onEquipar={(item, sim) => { void cosmeticos.equipar(item, sim); }}
            onFechar={() => setItensAbertos(false)}
          />
        )}
        {vitrinePainel.itensDaVitrine.length > 0 && (
          <NovoItemDesbloqueado
            itens={vitrinePainel.itensDaVitrine}
            onVer={() => { vitrinePainel.dispensarVitrine(); setItensAbertos(true); }}
            onFechar={vitrinePainel.dispensarVitrine}
          />
        )}
        {vitrinePainel.painel && (
          <SubidaDeNivel r={vitrinePainel.painel} origem={ehDeTorneio(vitrinePainel.painel) ? "Do seu último torneio online" : "Da sua última partida online"} onFechar={vitrinePainel.fecharPainel} />
        )}
        {DemoDoXp && demoXp && (
          <Suspense fallback={null}><DemoDoXp onFechar={() => setDemoXp(false)} /></Suspense>
        )}
        {contaAberta && (
          <PainelConta
            conta={conta}
            servicos={painelDaConta.servicos}
            onFechar={() => setContaAberta(false)}
            // Trocar ou excluir a conta muda QUEM joga: o app recomeça do zero, sem estado antigo.
            onRecomecar={() => window.location.reload()}
          />
        )}
      </>
    );
  }
  return (
    <>
      <Mesa
        game={g.game}
        reviewing={g.reviewing}
        shake={g.shake}
        castigo={g.castigo}
        onPlay={g.playCard}
        onChooseTrump={g.chooseTrump}
        onAdvance={g.advanceHand}
        onHome={sair}
        onRestart={g.start}
        onOpenAudio={onOpenAudio}
        suspender={g.suspender}
        onResultadoVisto={g.resultadoVisto}
      />
      {perguntando && (
        <SaidaDaPartida
          onFicar={ficar}
          onPausar={() => { const salvou = g.pausarPartida(); if (salvou) ficar(); return salvou; }}
          onEncerrar={() => { ficar(); g.encerrar(); }}
        />
      )}
    </>
  );
}
