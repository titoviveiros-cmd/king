// MODO MULTIPLAYER — o hook irmão de `useKingGame`.
//
// Devolve a MESMA forma que o modo local (`game`, `reviewing`, `shake`, `castigo`, `playCard`,
// `chooseTrump`, `advanceHand`), mais o que só existe online: sala, assentos, relógio do
// servidor, consenso da próxima mão, estado da conexão. A Mesa consome os campos comuns e não
// sabe qual dos dois hooks a está alimentando.
//
// ═════════════════ O PROBLEMA CENTRAL DESTE ARQUIVO: DOIS RELÓGIOS ═════════════════
//
// No modo local a apresentação MANDA no jogo: enquanto a mesa está parada mostrando a vaza, os
// bots não jogam. Online isso se inverte — o servidor já resolveu tudo e o `STATE_UPDATE` chega
// no instante seguinte, sem esperar animação nenhuma.
//
// A regra adotada é: **a apresentação pode atrasar, nunca adiantar, e nunca bloqueia o envio.**
//   • as atualizações entram numa fila e são consumidas no ritmo já aprovado;
//   • se a fila cresce demais (aba em segundo plano no iPhone é o caso clássico), ela COLAPSA
//     para o estado mais recente em vez de encenar vinte animações atrasadas;
//   • RESYNC, RECONNECTED e MATCH_STARTED nunca entram na fila: são salto imediato;
//   • `reviewing` é só cosmético aqui — jogar continua liberado enquanto a mesa "descansa",
//     senão o relógio do servidor correria contra uma UI travada.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Card, Seat, Trump } from "@king/engine";
import { PartidaRemota } from "./partidaRemota.js";
import { useApresentacao } from "./useApresentacao.js";
import { useAvisosDaMesa } from "../ui/AvisoNaMesa.js";
import {
  ehCadenciada, ehSalto, instanteDaProximaApresentacao, LIMITE_DA_FILA, proximoPasso, quantosPorTique,
} from "./filaDeApresentacao.js";
import { useSonsDeTransicao } from "./useSonsDeTransicao.js";
import { TEMPOS } from "./timings.js";
import { agoraMonotonico } from "./monotonico.js";
import { audio } from "../audio/engine.js";
import { sfxSocial, sfxTap, sfxTrump } from "../audio/sounds.js";
import { analytics } from "../analytics/analytics.js";
import { anunciarInicioDePartida, contarAssentos } from "../analytics/partida.js";
import { provedorConfigurado } from "../auth/identidade.js";
import {
  abridorColyseus, abrirComPrazo, PRAZO_DA_ENTRADA_MS, PrazoDaEntradaEsgotado,
  SAIDA_PEDIDA, type AbridorDeSessao, type EstadoDaSalaLido, type SessaoKing,
} from "../net/clienteKing.js";
import { servidorConfigurado } from "../net/servidor.js";
import { cofreDaConta, cofreDaVolta, type Armazenamento } from "./donoDosSaves.js";
import { anotarEntradaOnline } from "../net/voltaAntiga.js";
import { AVISO_SOLO_INDISPONIVEL } from "./soloNaConta.js";
import { codigoDaRecuperacao, esquecerSeFor, guardarRecuperacao, lerRecuperacao, trocarRecuperacao } from "../net/recuperacao.js";
import { credencialVencida, ocuparSala, pegarAVezDaVolta, voltaRecusadaDeVez } from "../net/salaParaVoltar.js";
import type { AcaoAutomatica, AtualizacaoDeEstado, RelogioDaDecisao } from "../net/protocolo.js";


/** Ausenta-se e guarda a credencial final, se a desta sessão (`conhecida`) ainda for a guardada neste aparelho. */
async function ausentarGuardando(s: SessaoKing, conhecida: string | null, cofre: Armazenamento | null): Promise<void> {
  const final = await s.ausentar();
  if (final) trocarRecuperacao(conhecida, final, cofre);
}

/**
 * O TETO DAS TRAVAS (30/11/2026): se um pedido de entrada nunca responde, as travas são soltas mesmo assim,
 * um tempo depois do prazo da tela. Sem isto, "Voltar" falharia em todas as abas até fechar a página. Custo
 * aceito: passado o teto, um pedido antigo ainda no ar pode concorrer com uma volta nova (raro).
 */
export const TETO_DAS_TRAVAS_MS = PRAZO_DA_ENTRADA_MS + 15_000;

export type EstadoDaConexao =
  | "ocioso"        // nem tentou
  | "conectando"
  | "conectado"
  | "reconectando"  // caiu; o SDK está tentando voltar sozinho
  | "encerrada"     // saiu, ou a sala morreu
  | "erro";

export interface RelogioRecebido extends RelogioDaDecisao {
  /**
   * Leitura MONOTÔNICA de quando a mensagem chegou. O cliente conta a partir daqui, entre
   * mensagens, e nunca compara carimbos de hora com o servidor: a conta é de duração, então um
   * relógio local errado não muda o restante calculado. Ver `monotonico.ts`.
   */
  recebidoEm: number;
}

export interface AutoAcaoRecebida extends AcaoAutomatica {
  nonce: number;
}

/**
 * `guardarRecuperacao: false` — a MESA DO TORNEIO ONLINE: a volta a ela é pela conta (o torneio
 * reabre a mesa certa), e a credencial dela não pode ocupar o "Voltar à sala" da Home,
 * que é da sala privada.
 */
export function useKingOnline(abridor?: AbridorDeSessao, opcoes: { guardarRecuperacao?: boolean } = {}) {
  const guardaRecuperacao = opcoes.guardarRecuperacao !== false;
  const ap = useApresentacao();
  const { bump, afterPlay, emLeitura, emPausa, pausaAte, limpar } = ap;
  const suspenderDaMesa = ap.suspender;

  const sessao = useRef<SessaoKing | null>(null);
  const partida = useRef<PartidaRemota | null>(null);
  const fila = useRef<AtualizacaoDeEstado[]>([]);
  const assento = useRef<Seat | null>(null);
  /** A última partida anunciada à medição por ESTA montagem (a memória local cobre o reload). */
  const partidaMedida = useRef<string | null>(null);

  const [screen, setScreen] = useState<"home" | "sala" | "mesa">("home");
  const [conexao, setConexao] = useState<EstadoDaConexao>("ocioso");
  const [sala, setSala] = useState<EstadoDaSalaLido | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  /** A volta automática não deu, mas a partida pode continuar: o código para entrar de novo. */
  const [codigoDaVolta, setCodigoDaVolta] = useState<string | null>(null);
  const [relogio, setRelogio] = useState<RelogioRecebido | null>(null);
  const [prontos, setProntos] = useState<Seat[]>([]);
  const [autoAcao, setAutoAcao] = useState<AutoAcaoRecebida | null>(null);
  const [recusa, setRecusa] = useState<{ mensagem: string; nonce: number } | null>(null);
  /**
   * Mensagens sociais em cartaz, por assento. Efêmeras de propósito: nada disso é estado de
   * jogo — não entra no `Schema`, não sobrevive à queda e não vira histórico. Quem chegou
   * depois não vê o que foi dito, como numa mesa de verdade.
   */
  /** Quem se ausentou, caiu, voltou ou foi substituído: só o que o servidor contou (salas com amigos). */
  const { aviso: avisoDaMesa, receber: receberPresenca, limpar: limparAvisos } = useAvisosDaMesa();
  const [mensagens, setMensagens] = useState<Partial<Record<Seat, { id: string; nonce: number }>>>({});

  const servidor = useMemo(() => servidorConfigurado(), []);
  /**
   * O provedor de identidade — `null` quando esta publicação não tem um configurado.
   *
   * Resolvido UMA vez e passado ao abridor, e não consultado a cada entrada: o custo de decidir
   * se há provedor é de arranque, e o de conseguir o token é de cada entrada (dentro do próprio
   * abridor, que já é assíncrono).
   */
  const identidade = useMemo(() => provedorConfigurado(), []);
  const abrir = useMemo<AbridorDeSessao | null>(
    () => abridor ?? (servidor.ok ? abridorColyseus(servidor.url, identidade) : null),
    [abridor, servidor, identidade],
  );

  // ─────────────────────────── aplicação do estado autoritativo ───────────────────────────

  /** Aplica UMA atualização e encena o que ela merece. */
  const aplicar = useCallback((u: AtualizacaoDeEstado) => {
    const p = partida.current;
    if (!p || !p.aplicar(u)) return;
    switch (u.cause) {
      case "CARD_PLAYED":
        afterPlay(p);
        break;
      case "TRUMP_SELECTED":
        sfxTrump();
        break;
      case "HAND_ADVANCED":
      case "MATCH_STARTED":
      case "RESYNC":
      case "RECONNECTED":
        // salto: nada de encenar o que já passou
        limpar();
        break;
    }
    bump();
  }, [afterPlay, bump, limpar]);

  /** Quando a última atualização entrou na mesa. É daqui que a cadência conta. */
  const ultimaApresentacaoEm = useRef<number | null>(null);
  /** O único dreno agendado. Nunca há dois: cada agendamento cancela o anterior. */
  const timerDaFila = useRef<number | null>(null);
  const drenarRef = useRef<() => void>(() => {});
  const cancelarDreno = useCallback(() => {
    if (timerDaFila.current !== null) window.clearTimeout(timerDaFila.current);
    timerDaFila.current = null;
  }, []);

  /** Salto imediato para o estado mais recente — descarta o que estava represado. */
  const saltarPara = useCallback((u: AtualizacaoDeEstado) => {
    cancelarDreno();
    fila.current = [];
    limpar();
    aplicar(u);
    // Um salto também entra na mesa: a carta seguinte respeita a cadência a partir dele.
    ultimaApresentacaoEm.current = Date.now();
  }, [aplicar, cancelarDreno, limpar]);

  // ─────────── a fila de apresentação: cada atualização no instante em que PODE entrar ───────────
  //
  // Mesmo passo do modo local: a mesa tem o mesmo andamento nos dois modos, e é isso que faz o
  // online "parecer" o KING que já foi validado.
  //
  // ══ POR QUE NÃO É MAIS UM `setInterval` ══
  //
  // O laço era um intervalo de `botPasso` com `relogio` nas dependências. Renascia a cada
  // TURN_CLOCK, e toda atualização esperava o tique seguinte; como o relógio chega logo depois do
  // estado que abre a decisão, o turno do humano aparecia ~520ms depois de o prazo começar a
  // correr. Medido na Mesa real (tests/prazoJogavel.spec.ts): carta clicável com 24,47s de 25s
  // em toda decisão, e ~23,95s havendo carta represada.
  //
  // Agora cada atualização entra no instante que `instanteDaProximaApresentacao` diz — a chegada,
  // a cadência desde a anterior e a pausa visual. Nada de lote, nada de descarte, nada de espera
  // inventada: a política de passos é a mesma de antes, só o relógio que a dispara mudou.
  const drenar = useCallback(() => {
    cancelarDreno();
    if (fila.current.length === 0) return;
    const agora = Date.now();
    // Pausa de apresentação: a leitura da vaza que fechou, ou o anúncio da última mão por cima
    // da Mesa. A fila NÃO é descartada — ela REPRESA. O que o servidor mandar durante o anúncio
    // é apresentado depois dele, na ordem, em vez de acontecer atrás do véu.
    if (emPausa()) {
      const ate = pausaAte();
      // O anúncio não tem hora para acabar: quem retoma é `suspender(false)`, sem sondagem.
      if (ate !== Infinity) {
        timerDaFila.current = window.setTimeout(() => drenarRef.current(), Math.max(1, ate - agora));
      }
      return;
    }
    const quando = instanteDaProximaApresentacao({
      agora, ultimaEm: ultimaApresentacaoEm.current, pausaAte: pausaAte(), passo: TEMPOS.botPasso,
    });
    if (quando > agora) {
      timerDaFila.current = window.setTimeout(() => drenarRef.current(), quando - agora);
      return;
    }

    // O RITMO É PARA QUEM ESTÁ EM DIA, NÃO PARA QUEM ESTÁ ATRASADO: só atualizações que não
    // desenham carta podem sair juntas; carta é sempre uma por passo.
    const quantos = quantosPorTique(fila.current, (u) => ehCadenciada(u.cause));
    for (let i = 0; i < quantos; i++) {
      const passo = proximoPasso(fila.current, LIMITE_DA_FILA);
      if (!passo.proxima) break;
      fila.current = passo.resto;
      // Atrasou demais (aba em segundo plano, rede engasgada): vai direto para o presente.
      if (passo.colapsou) limpar();
      aplicar(passo.proxima);
    }
    ultimaApresentacaoEm.current = Date.now();
    // O que sobrou espera o próprio instante — a cadência a partir de agora, e a pausa que a
    // atualização recém-aplicada pode ter aberto (uma vaza que fechou).
    if (fila.current.length > 0) drenarRef.current();
  }, [aplicar, cancelarDreno, emPausa, limpar, pausaAte]);
  drenarRef.current = drenar;

  useEffect(() => cancelarDreno, [cancelarDreno]);

  /** A Mesa avisa que o anúncio saiu de cima dela: a fila retoma no mesmo instante. */
  const suspender = useCallback((v: boolean) => {
    suspenderDaMesa(v);
    if (!v) drenarRef.current();
  }, [suspenderDaMesa]);

  // O CHIP DO RELÓGIO TEM O SEU PRÓPRIO COMPASSO. Ele andava de carona no laço da fila
  // (`if (relogio) bump()`) — e era esse acoplamento que re-armava a fila a cada relógio.
  // Separado, o chip continua redesenhado a cada `botPasso`, o mesmo ritmo de antes, e a fila
  // deixa de depender do relógio para andar.
  useEffect(() => {
    if (screen !== "mesa" || !relogio) return;
    const id = window.setInterval(bump, TEMPOS.botPasso);
    return () => window.clearInterval(id);
  }, [screen, relogio, bump]);

  useSonsDeTransicao(partida.current, screen === "mesa");

  /**
   * A TRAVA ENTRE ABAS (30/11/2026): enquanto esta aba tem, ou tenta abrir, uma sala com credencial guardada,
   * a Home de outra aba não pergunta por ela. A pergunta derrubaria esta conexão (ver `salaParaVoltar.ts`).
   */
  const trava = useRef<(() => void) | null>(null);
  const soltarTrava = useCallback(() => { trava.current?.(); trava.current = null; }, []);
  /** A última credencial DESTA sessão: só ela pode ser trocada ou apagada por esta sessão. */
  const credencialDaSessao = useRef<string | null>(null);
  /** Onde mora a volta de QUEM ENTROU nesta sessão. Trocar de conta no meio não muda isto. */
  const cofreDaSessao = useRef<Armazenamento | null>(null);
  /** A sessão em que a pessoa confirmou o abandono, até o servidor responder ou outra coisa tomar o lugar. */
  const abandonoPedido = useRef<SessaoKing | null>(null);
  /** O servidor confirmou o abandono: é isto que leva à Home, e não a promessa de quem pediu. */
  const [saiuDeVez, setSaiuDeVez] = useState(false);
  const concluirAbandono = useCallback(() => {
    abandonoPedido.current = null;
    if (guardaRecuperacao) esquecerSeFor(credencialDaSessao.current, cofreDaSessao.current);
    sessao.current = null;
    soltarTrava();
    setConexao("encerrada");
    setSaiuDeVez(true);
  }, [guardaRecuperacao, soltarTrava]);

  // ─────────────────────────── assinatura das mensagens do servidor ───────────────────────────

  const assinar = useCallback((s: SessaoKing) => {
    // SÓ A SESSÃO ATUAL FALA (30/11/2026): quem se ausentou ou saiu fecha a própria conexão, e isso não é uma
    // queda (nem na tela, nem na medição). E uma mensagem atrasada dela não muda a tela de ninguém.
    const atual = () => sessao.current === s;
    let primeiraBoasVindas = true;
    const ouvir: SessaoKing["ao"] = (tipo, fn) => s.ao(tipo, (m) => { if (atual()) fn(m); });

    s.aoMudarEstado((e) => {
      if (!atual()) return;
      setSala(e);
      if (e.status !== "lobby") setScreen("mesa");
    });

    ouvir("SERVER_WELCOME", (w) => {
      assento.current = w.you.seat;
      // A credencial ROTACIONA a cada retorno: guardar sempre, não só na primeira vez.
      // (A sessão que está se ausentando guarda a dela por `ausentarGuardando`, que confere antes.)
      // A PRIMEIRA desta sessão é a entrada que a pessoa pediu. As seguintes são voltas automáticas, e só trocam
      // a credencial desta sessão: outra aba pode ter entrado em outra sala nesse meio-tempo.
      if (guardaRecuperacao) {
        if (primeiraBoasVindas) {
          // ENTRADA NOVA: a volta é da conta que o SERVIDOR confirmou, mesmo que a deste aparelho tenha mudado (ou
          // nascido) durante a conexão. Sem conta confirmada, é de quem pediu a entrada.
          if (credencialDaSessao.current === null && w.you.identidadePermanente) cofreDaSessao.current = cofreDaConta(w.you.playerId);
          guardarRecuperacao(w.you.recoveryToken, cofreDaSessao.current);
          anotarEntradaOnline(cofreDaSessao.current);
        } else trocarRecuperacao(credencialDaSessao.current, w.you.recoveryToken, cofreDaSessao.current);
        primeiraBoasVindas = false;
        credencialDaSessao.current = w.you.recoveryToken;
      }
      setConexao("conectado");
      setErro(null);
      setSala(s.estado());
      bump();
    });

    ouvir("STATE_UPDATE", (u) => {
      const eu = assento.current;
      if (eu === null) return;
      // Partida NOVA é id novo. Um reload no meio devolve a mesma partida com o mesmo id, e a
      // memória local de `anunciarInicioDePartida` impede que ela conte duas vezes.
      if (u.matchId && u.matchId !== partidaMedida.current) {
        partidaMedida.current = u.matchId;
        anunciarInicioDePartida({ modo: "online", ...contarAssentos(s.estado()?.seats), partidaId: u.matchId });
      }
      if (!partida.current) {
        partida.current = new PartidaRemota(u, eu, (tipo, payload) => s.enviar(tipo, payload));
        setScreen("mesa");
        // A mesa não pode nascer no meio de uma animação: a primeira visão é sempre um salto.
        cancelarDreno();
        fila.current = [];
        limpar();
        ultimaApresentacaoEm.current = Date.now();
        bump();
        return;
      }
      if (ehSalto(u.cause)) saltarPara(u);
      else {
        fila.current.push(u);
        // Ociosa e fora de pausa, entra agora; senão o dreno encontra o instante dela.
        drenarRef.current();
      }
    });

    ouvir("ACTION_REJECTED", (r) => {
      partida.current?.recusar(r.actionId);
      // A carta nunca saiu da mão (otimismo visual limitado): não há nada a desfazer, só a
      // travação a soltar e a explicação a dar.
      setRecusa({ mensagem: r.message, nonce: Date.now() });
      bump();
    });

    ouvir("READY_STATE", (r) => {
      setProntos(r.ready.slice());
      partida.current?.refletirProntos(r.ready);
      bump();
    });

    ouvir("TURN_CLOCK", (c) => setRelogio({ ...c, recebidoEm: agoraMonotonico() }));

    ouvir("AUTO_ACTION", (a) => {
      setAutoAcao({ ...a, nonce: Date.now() });
      bump();
    });

    ouvir("SOCIAL_MESSAGE", (m) => {
      const nonce = Date.now();
      setMensagens((atual) => ({ ...atual, [m.seat]: { id: m.messageId, nonce } }));
      sfxSocial();
      // Some sozinha. O prazo vem do SERVIDOR para as quatro telas concordarem, e a remoção só
      // vale se ninguém tiver falado por cima nesse meio-tempo.
      window.setTimeout(() => {
        setMensagens((atual) => (atual[m.seat]?.nonce === nonce
          ? { ...atual, [m.seat]: undefined }
          : atual));
      }, m.duracaoMs);
    });

    ouvir("PLAYER_PRESENCE", receberPresenca);
    ouvir("PLAYER_CONNECTION", () => { setSala(s.estado()); bump(); });
    ouvir("PLAYER_JOINED", () => { setSala(s.estado()); bump(); });
    ouvir("PLAYER_LEFT", () => { setSala(s.estado()); bump(); });
    ouvir("SERVER_ERROR", (f) => { setErro(f.message); setConexao("erro"); });

    s.aoCair(() => { if (!atual()) return; setConexao("reconectando"); analytics.track("disconnect", { modo: "online" }); });
    s.aoVoltar(() => { if (!atual()) return; setConexao("conectado"); analytics.track("reconnect", { modo: "online" }); });
    s.aoSair((codigo) => {
      if (!atual()) return;
      // O abandono que a pessoa confirmou chegou ao servidor, mesmo que a resposta tenha passado do prazo.
      if (abandonoPedido.current === s && codigo === SAIDA_PEDIDA) { concluirAbandono(); return; }
      setConexao("encerrada");
      sessao.current = null;
      soltarTrava();
    });
    s.aoErro((_codigo, motivo) => { if (!atual()) return; setErro(motivo ?? "Erro de conexão"); setConexao("erro"); });
  }, [bump, cancelarDreno, limpar, saltarPara, guardaRecuperacao, soltarTrava, concluirAbandono, receberPresenca]);

  // ─────────────────────────── abertura e encerramento da sessão ───────────────────────────

  /**
   * A tentativa de entrar EM CURSO. Sobe a cada entrada nova e a cada limpeza: uma sessão que
   * chegar de uma tentativa que já não vale (a pessoa saiu durante o "Conectando…") é fechada em
   * vez de virar uma sala aberta atrás da Home.
   */
  const tentativa = useRef(0);
  const entrando = useRef(false);

  /** Fecha a sessão (saída de vez, se ainda houver uma) e zera a tela. */
  const limparSessao = useCallback(() => {
    tentativa.current++;
    entrando.current = false;
    const s = sessao.current;
    sessao.current = null; // antes de fechar: o fechamento pedido não é uma queda
    s?.sair();
    soltarTrava();
    partida.current = null;
    assento.current = null;
    cancelarDreno();
    fila.current = [];
    ultimaApresentacaoEm.current = null;
    setSala(null);
    setProntos([]);
    setRelogio(null);
    setAutoAcao(null);
    limparAvisos();
    limpar();
  }, [cancelarDreno, limpar, soltarTrava, limparAvisos]);

  /**
   * Ausenta-se da sessão atual e a tira daqui. A trava da sala e a vez da volta ficam com ela até tudo
   * terminar: um "Voltar" tocado logo em seguida espera a credencial final.
   */
  const ausentarComTravas = useCallback(() => {
    const s = sessao.current;
    if (!s) return;
    const soltarSala = trava.current;
    sessao.current = null;
    trava.current = null;
    if (!guardaRecuperacao) { void s.ausentar(); soltarSala?.(); return; }
    const vez = pegarAVezDaVolta(PRAZO_DA_ENTRADA_MS); // entra na fila antes de qualquer "Voltar"
    void ausentarGuardando(s, credencialDaSessao.current, cofreDaSessao.current).finally(() => {
      soltarSala?.();
      void vez.then((soltar) => soltar?.());
    });
  }, [guardaRecuperacao]);

  const conectar = useCallback(async (pedido: Parameters<AbridorDeSessao>[0]) => {
    if (!abrir) {
      setErro(servidor.ok ? "Multiplayer indisponível" : servidor.motivo);
      setConexao("erro");
      return;
    }
    // Uma entrada por vez: um segundo toque durante o "Conectando…" abriria uma segunda sala.
    if (entrando.current) return;
    entrando.current = true;
    const minha = ++tentativa.current;
    abandonoPedido.current = null; // um abandono antigo não fala por esta sessão
    setSaiuDeVez(false);
    audio.unlock(); // gesto real do usuário: é aqui que o iOS libera o áudio
    setErro(null);
    setCodigoDaVolta(null);
    setConexao("conectando");
    setScreen("sala");
    // AS TRAVAS são desta entrada e só são soltas quando ela termina DE VERDADE: o prazo da tela pode esgotar, ou
    // a pessoa desistir, com o pedido ainda no ar.
    const soltarSala = guardaRecuperacao ? await ocuparSala() : () => {};
    const soltarVez = pedido.tipo === "voltar" ? await pegarAVezDaVolta(PRAZO_DA_ENTRADA_MS) : () => {};
    let teto: ReturnType<typeof setTimeout> | undefined;
    const soltarTudo = () => { clearTimeout(teto); soltarVez?.(); soltarSala(); };
    if (minha !== tentativa.current) { soltarTudo(); return; }
    let p = pedido;
    const cofre = cofreDaVolta(); // a volta é a desta conta, do começo ao fim
    if (pedido.tipo === "voltar") {
      // Lida AGORA: quem estava com a vez antes pode ter trocado a credencial.
      const atual = lerRecuperacao(cofre);
      if (!soltarVez || !atual) {
        soltarTudo();
        entrando.current = false;
        setErro(atual ? mensagemDeFalha(new PrazoDaEntradaEsgotado()) : AVISO_DE_SALA_ENCERRADA);
        setConexao("erro");
        setScreen("home");
        return;
      }
      p = { tipo: "voltar", recoveryToken: atual };
    }
    const daVolta = p.tipo === "voltar" ? p.recoveryToken : null;
    // A SESSÃO QUE CHEGA TARDE (prazo esgotado, ou a pessoa desistiu): numa entrada nova, libera o lugar. Na
    // VOLTA, o lugar já era dela: só se ausenta e guarda a credencial, que acabou de trocar.
    const largar = (s: SessaoKing) => {
      if (daVolta === null) { s.sair(); soltarTudo(); return; }
      void ausentarGuardando(s, daVolta, cofre).finally(soltarTudo);
    };
    const abrirESoltar: AbridorDeSessao = (q) => { const r = abrir(q); r.catch(soltarTudo); return r; };
    teto = setTimeout(soltarTudo, TETO_DAS_TRAVAS_MS);
    try {
      // COM PRAZO: sem ele, uma etapa muda deixava "Conectando…" para sempre (AAB vc1, Android).
      const s = await abrirComPrazo(abrirESoltar, p, undefined, largar);
      if (minha !== tentativa.current) { largar(s); return; }
      clearTimeout(teto);
      // A VOLTA JÁ TROCOU A CREDENCIAL: guarda a nova ANTES de passar a vez. Esperar o SERVER_WELCOME deixaria
      // outra aba usar a velha, receber a recusa e apagá-la.
      const nova = daVolta !== null ? s.credencial() : null;
      cofreDaSessao.current = cofre; // numa entrada nova, as boas-vindas dizem de que conta é
      credencialDaSessao.current = nova !== null && trocarRecuperacao(daVolta, nova, cofre) ? nova : daVolta;
      soltarVez?.();
      soltarTrava();
      trava.current = soltarSala; // agora é desta sessão
      entrando.current = false;
      sessao.current = s;
      assinar(s);
      // A sala só conta quando EXISTE: criar ou entrar que falhou (código errado, sala cheia,
      // servidor fora) não é sala criada. Voltar para a própria sala não é entrar numa nova.
      if (pedido.tipo === "criar") analytics.track("room_created", {});
      if (pedido.tipo === "entrar") analytics.track("room_joined", {});
      setSala(s.estado());
      setConexao("conectado");
      bump();
    } catch (e) {
      if (minha !== tentativa.current) return; // a pessoa já saiu: a falha não é mais dela
      entrando.current = false;
      // (as travas: quem falhou já soltou em `abrirESoltar`; quem só passou do prazo ainda está no ar)
      // SÓ A RECUSA DO JOGO apaga a credencial: a sala acabou, ou ela não vale mais. Prazo esgotado, internet
      // fora ou servidor reiniciando não são recusa: a partida pode estar viva (30/11/2026; antes, qualquer
      // falha que não fosse o prazo custava a volta).
      const acabou = daVolta !== null && voltaRecusadaDeVez(e);
      if (acabou) esquecerSeFor(daVolta, cofre);
      // Credencial vencida com a sala viva: o lugar pode estar guardado para a conta, e a porta é o código.
      const pelo = acabou && credencialVencida(e) ? codigoDaRecuperacao(daVolta) : null;
      setCodigoDaVolta(pelo);
      setErro(pelo ? avisoDeVoltaPeloCodigo(pelo) : acabou ? AVISO_DE_SALA_ENCERRADA : mensagemDeFalha(e));
      setConexao("erro");
      setScreen("home");
    }
  }, [abrir, assinar, bump, servidor, guardaRecuperacao, soltarTrava]);

  const criarSala = useCallback((nick: string, avatar: string, solo?: true) => {
    // Nem o apelido nem o avatar viajam para a medição: um identifica pessoa, o outro é escolha
    // estética que não muda o funil. O que se quer saber é quantas salas nascem — e isso é
    // medido em `conectar`, quando a sala de fato abriu.
    // `solo`: a partida individual valendo XP na conta (privada, 1 conta + 3 bots, começa na hora).
    void conectar(solo === true ? { tipo: "criar", nick, avatar, solo } : { tipo: "criar", nick, avatar });
  }, [conectar]);
  const entrarNaSala = useCallback((codigo: string, nick: string, avatar: string) => {
    // O CÓDIGO NÃO É EVENTO: quatro dígitos são a chave de entrar na partida privada de outras
    // pessoas. Só o fato de alguém ter entrado é métrica (em `conectar`, depois de entrar).
    void conectar({ tipo: "entrar", codigo: codigo.trim().toUpperCase(), nick, avatar });
  }, [conectar]);
  const voltarParaSala = useCallback(() => {
    const token = lerRecuperacao();
    if (token) { void conectar({ tipo: "voltar", recoveryToken: token }); return; }
    // Sumiu entre a Home e o toque (saída em outra aba, conta trocada): diz, em vez de um lobby vazio.
    setErro(AVISO_DE_SALA_ENCERRADA);
    setConexao("erro");
  }, [conectar]);

  /**
   * Manda uma mensagem. Vai só a ETIQUETA — o servidor valida contra o conjunto fechado e aplica
   * o limitador. O cliente não decide se pode: pede.
   */
  const enviarMensagem = useCallback((id: string) => {
    // A etiqueta pode ir: é de conjunto fechado e não é texto de ninguém.
    analytics.track("social_message_sent", { mensagem: id });
    sessao.current?.enviar("CLIENT_SOCIAL_MESSAGE", { messageId: id });
  }, []);

  /**
   * Escolhe a mesa. Só o anfitrião, e quem confere isso é o SERVIDOR.
   *
   * O cliente não aplica localmente: manda a etiqueta e espera o estado sincronizado voltar. É o
   * que garante que os quatro aparelhos trocam de mesa no mesmo instante, e é também o que faz um
   * cliente modificado não conseguir nada — a mensagem de quem não é anfitrião é recusada.
   */
  const definirTemaDaMesa = useCallback((theme: string) => {
    sessao.current?.enviar("CLIENT_SET_TABLE_THEME", { theme });
  }, []);

  /**
   * Troca o avatar do próprio assento, dentro da sala.
   *
   * Nada é aplicado localmente: manda a etiqueta e espera o estado sincronizado voltar. Aplicar
   * antes da confirmação daria, num empate de escolha, meio segundo em que o aparelho mostra um
   * bicho que a mesa não tem — e o desempate é justamente o caso que este caminho existe para
   * tratar. Se o servidor recusar, o estado nunca muda e a recusa chega pelo canal de erro.
   */
  const definirAvatar = useCallback((avatar: string) => {
    sessao.current?.enviar("CLIENT_SET_AVATAR", { avatar });
  }, []);

  const sairDaSala = useCallback(() => {
    sfxTap();
    limparSessao();
    // Só a credencial desta sessão: desistir de criar ou de entrar não apaga a volta de outra sala.
    if (guardaRecuperacao) esquecerSeFor(credencialDaSessao.current, cofreDaSessao.current);
    setConexao("ocioso");
    setScreen("home");
  }, [limparSessao, guardaRecuperacao]);

  /**
   * AUSENTAR-SE: fecha a conexão e GUARDA a credencial. O servidor joga pela pessoa, e o lugar continua dela
   * pelas regras dele. Serve também para desistir de uma volta que ainda está conectando.
   */
  const ausentarDaSala = useCallback(() => {
    abandonoPedido.current = null;
    ausentarComTravas();
    limparSessao();
    setConexao("ocioso");
    setScreen("home");
  }, [ausentarComTravas, limparSessao]);

  /**
   * ABANDONAR DE VEZ: só termina quando o SERVIDOR confirma. Sem a confirmação, nada muda aqui: a
   * credencial fica e a pessoa pode tentar de novo ou se ausentar. Devolve se saiu mesmo.
   */
  const abandonarSala = useCallback(async (): Promise<boolean> => {
    const s = sessao.current;
    if (!s) return false;
    abandonoPedido.current = s;
    const saiu = await s.abandonar();
    // Normalmente o fechamento (`aoSair`) já concluiu. Se outra sessão tomou o lugar, esta resposta não vale.
    if (saiu && abandonoPedido.current === s) concluirAbandono();
    return saiu;
  }, [concluirAbandono]);

  // A sala morre com o componente: sem isto, sair da aba deixaria o assento preso até o TTL. A
  // tentativa sobe junto, para que uma entrada ainda em curso feche a sessão quando chegar.
  // COM A PARTIDA EM CURSO, é ausência e não abandono (30/11/2026): quem desmonta é o app, não a pessoa.
  useEffect(() => () => {
    tentativa.current++;
    abandonoPedido.current = null;
    if (guardaRecuperacao && sessao.current?.estado()?.status === "playing") ausentarComTravas();
    sessao.current?.sair();
    sessao.current = null;
    soltarTrava();
  }, [guardaRecuperacao, soltarTrava, ausentarComTravas]);

  // ─────────────────────────── ações da Mesa ───────────────────────────

  const definirPronto = useCallback((pronto: boolean) => {
    sfxTap();
    sessao.current?.enviar("CLIENT_SET_READY", { ready: pronto });
  }, []);

  /**
   * Composição da mesa — só o anfitrião, e só antes de começar.
   *
   * A interface esconde os botões de quem não é anfitrião, mas isso é apresentação: quem
   * autoriza é o servidor, que recusa a mensagem de qualquer outro. Ver `#autorizarGestaoDeBot`.
   */
  const adicionarBot = useCallback((seat: Seat) => {
    sfxTap();
    sessao.current?.enviar("CLIENT_ADD_BOT", { seat });
  }, []);
  const removerBot = useCallback((seat: Seat) => {
    sfxTap();
    sessao.current?.enviar("CLIENT_REMOVE_BOT", { seat });
  }, []);

  const playCard = useCallback((card: Card) => {
    partida.current?.playHuman(card);
    bump();
  }, [bump]);

  const chooseTrump = useCallback((t: Trump) => {
    partida.current?.chooseTrumpHuman(t);
    bump();
  }, [bump]);

  /**
   * "Continuar" do Placar: no online é um VOTO. O Placar CONTINUA na tela — mostrando que você
   * confirmou e quem falta — até o servidor mandar HAND_ADVANCED. Quem vira a mão é ele.
   */
  const advanceHand = useCallback(() => {
    partida.current?.advanceHand();
    bump();
  }, [bump]);

  /** Desfaz o voto. Mesma natureza do de cima: é um pedido, e quem decide é o servidor. */
  const cancelarProximaMao = useCallback(() => {
    partida.current?.cancelarProximaMao();
    bump();
  }, [bump]);

  const goHome = useCallback(() => sairDaSala(), [sairDaSala]);

  return {
    // ---- forma comum com o modo local ----
    game: partida.current as PartidaRemota | null,
    screen,
    reviewing: emLeitura(),
    shake: ap.shake,
    castigo: ap.castigo,
    playCard, chooseTrump, advanceHand, cancelarProximaMao, goHome,
    suspender,

    // ---- só multiplayer ----
    sala,
    conexao,
    erro,
    codigoDaVolta,
    relogio,
    prontos,
    autoAcao,
    recusa,
    mensagens,
    avisoDaMesa,
    enviarMensagem,
    saiuDeVez,
    humanSeat: assento.current,
    servidor,
    podeVoltar: lerRecuperacao() !== null,
    /** Sou o anfitrião desta sala? Vem do estado sincronizado, não de suposição do cliente. */
    souAnfitriao: assento.current !== null && !!sala?.seats[assento.current]?.host,
    criarSala, entrarNaSala, voltarParaSala, sairDaSala, ausentarDaSala, abandonarSala,
    definirPronto, adicionarBot, removerBot,
    definirTemaDaMesa,
    definirAvatar,
  };
}

/** A volta que não existe mais: a credencial já saiu, e o botão não aparece de novo. */
export const AVISO_DE_SALA_ENCERRADA = "Essa partida já terminou ou a sala foi encerrada. Crie outra sala ou entre com um código.";

/** Não promete que o lugar existe: só diz como tentar. */
export const avisoDeVoltaPeloCodigo = (codigo: string): string =>
  `Não deu para voltar automaticamente. Se a partida ainda continua, entre com o código ${codigo}.`;

/**
 * A frase que o jogador lê quando a entrada falha. Exportada para poder ser testada: é a única
 * parte da falha que ele vê, e uma frase errada é um defeito tão real quanto um estado errado.
 */
export function mensagemDeFalha(e: unknown): string {
  // Nenhuma etapa respondeu no prazo (cofre, sessão, servidor ou rede). Não se afirma a causa — o
  // cliente não sabe qual foi — e o gesto que costuma resolver é tentar de novo.
  if (e instanceof PrazoDaEntradaEsgotado) {
    return "O servidor demorou a responder. Confira sua internet e tente de novo.";
  }
  // O CÓDIGO NUMÉRICO ENTRA NO TEXTO COMPARADO. O erro do Colyseus traz a mensagem do servidor
  // (em português, sem o número) e o código à parte, em `code`: "A sala já tem quatro jogadores"
  // com `code: 4002` caía no genérico "Não foi possível conectar". Visto no e2e do convite por
  // link (sala lotada por bots entre abrir o link e tocar em Entrar).
  // E O QUE VEM ENTRE ASPAS SAI: é o código da SALA (`room "4004" is locked`), nunca código de
  // erro — sem isso, a sala 4004 lotada virava "você já está nesta mesa".
  const codigo = (e as { code?: unknown } | null)?.code;
  const texto = (e instanceof Error ? e.message : String(e)).replace(/"[^"]*"/g, '""');
  const m = `${texto}${typeof codigo === "number" ? ` ${codigo}` : ""}`;
  if (/4015/.test(m)) return "Você abandonou esta partida e não pode voltar a ela.";
  // A PARTIDA INDIVIDUAL NA CONTA (08/12/2026). Frases curtas: a tela volta para o jogo neste aparelho.
  if (/4017/.test(m)) return AVISO_SOLO_INDISPONIVEL;
  if (/4018/.test(m)) return "Você já tem uma partida individual aberta na conta. Termine aquela ou jogue neste aparelho.";
  if (/4019/.test(m)) return "Essa partida é individual: só quem a criou joga nela.";
  if (/not found|does not exist|disposed|404/i.test(m)) return "Sala não encontrada. Confira o código.";
  // `is locked`: o Colyseus trava a sala quando os QUATRO assentos são de gente (`maxClients`) —
  // a recusa chega sem o 4002, e caía no genérico (achado do red team da Fase 7).
  if (/full|is locked|4002/i.test(m)) return "Essa sala já tem quatro jogadores.";
  // Os dois lados do mesmo desencontro cabem numa frase só: o app e o servidor não falam a
  // mesma versão. Dizer "recarregue a página" seria um palpite — quando quem está velho é o
  // servidor, recarregar não muda nada, e mandar alguém repetir um gesto inútil é pior que
  // dizer que ainda não dá.
  if (/4001|protocol/i.test(m)) {
    return "Esta versão do jogo e o servidor não são compatíveis. Tente de novo mais tarde.";
  }
  // Servidor com identidade obrigatória, e a entrada chegou SEM sessão. A causa pode ser um app
  // anterior à identidade, mas também uma sessão de convidado que ainda não pôde ser criada — e o
  // cliente não sabe qual. Então a frase diz o que aconteceu e o gesto que costuma resolver, sem
  // afirmar causa, sem culpar ninguém e sem expor detalhe de autenticação.
  if (/4005/.test(m)) {
    return "Não foi possível validar sua sessão. Reabra o jogo e tente novamente.";
  }
    // A mesma conta já está nesta mesa noutro aparelho. É a única falha desta lista em que o
  // jogador tem um gesto claro a fazer, então a frase diz qual é — cair no genérico aqui
  // deixaria alguém tentando de novo o que nunca vai dar certo.
  if (/4004/.test(m)) {
    return "Você já está nesta mesa em outro aparelho. Feche o jogo lá. Se acabou de perder a conexão, espere alguns segundos e tente de novo.";
  }
  // Credencial recusada. NÃO se diz o motivo técnico: o jogador não pode fazer nada com
  // "assinatura inválida", e o detalhe só ajudaria quem estivesse testando forjar token.
  if (/4003/.test(m)) {
    return "Não foi possível confirmar sua identidade. Entre novamente para continuar.";
  }
  return "Não foi possível conectar ao servidor.";
}
