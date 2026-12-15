import { useEffect, useRef, useState } from "react";
import { AudioButton } from "./AudioPanel.js";
import { FullscreenButton } from "./FullscreenButton.js";
import { sfxTap } from "../audio/sounds.js";
import { AVATARES, GRUPOS_DE_AVATARES, NIVEL_DO_AVATAR, avatarLiberado, desenhoDoAvatar, type Avatar } from "./avatares.js";
import { PreviaDoAvatar, RostoDoAvatar, SeloDeBloqueio, usePreviaDoAvatar } from "./RostoDoAvatar.js";
import { nivelLembrado } from "../auth/cosmeticos.js";
import { RegraDosHumanos } from "./RegraDosHumanos.js";
import { DialogoDeEscolha } from "./DialogoDeEscolha.js";
import type { ContaDaHome } from "../auth/useConta.js";
import type { ProgressoDoJogador } from "../auth/progresso.js";
import { ProgressoNaHome, type ItensDoCard } from "./Progresso.js";
import { CoroaReal, DivisorReal } from "./Royal.js";
import type { Convite } from "../net/convite.js";
import { ROTULO_DA_VERSAO } from "../versao.js";
import { ROTULO_NA_CONTA, ROTULO_NO_APARELHO, TEXTO_DA_ESCOLHA, TITULO_DA_ESCOLHA } from "../game/soloNaConta.js";

/**
 * O código da sala tem QUATRO DÍGITOS e é sempre string.
 *
 * Descartamos tudo que não é dígito em vez de traduzir: quem colar "03 15" ou "0-3-1-5" entra,
 * e quem digitar letra simplesmente não vê o caractere aparecer. Em nenhum momento o valor passa
 * por `Number` — `0315` viraria `315` e o jogador receberia "sala não encontrada" digitando
 * exatamente o código que está na tela do amigo.
 */
const SOMENTE_DIGITOS = /\D/g;
const TAMANHO_CODIGO = 4;

export interface TutorialDaHome {
  /** Abre APRENDA KING. Sempre disponível — quem já concluiu pode rever quando quiser. */
  onAbrir: () => void;
  /** Já concluiu alguma vez? Muda o rótulo: "Aprenda" convida, "Rever" não insiste. */
  concluido: boolean;
}

/**
 * O QUE A HOME ABRE PRONTO: o painel "Jogar com amigos" já aberto, com o que veio junto — o código
 * de um convite por link, ou a volta de uma entrada que falhou (apelido, código e o motivo). A
 * Home NUNCA entra sozinha: "Entrar na sala" continua sendo o toque de quem foi convidado.
 */
export interface PreparoDaHome {
  codigo?: string;
  nick?: string;
  aviso?: string;
  /**
   * O individual VALENDO XP NA CONTA foi recusado (08/12/2026): a frase curta aparece junto do "Jogar agora", SEM
   * abrir o painel dos amigos — o caminho é jogar neste aparelho.
   */
  avisoDoSolo?: string;
}

/**
 * O INDIVIDUAL VALENDO XP NA CONTA (08/12/2026). Presente = a Home pergunta, ao tocar em "Jogar agora" ou "Jogar
 * mini-torneio", onde vale o XP: na conta (servidor) ou neste aparelho (local, offline, como sempre). Ausente (sem
 * conta, sem rede, sem servidor) = a Home de sempre, direto no jogo local.
 */
export interface NaContaDaHome {
  /** Relido no toque: a rede pode ter caído desde a última pintura. `false` = direto no local. */
  disponivel: () => boolean;
  individual: (nick: string, avatar: Avatar) => void;
  /** Ausente = só a partida individual tem a escolha. */
  torneio?: (nick: string, avatar: Avatar) => void;
}

export const AVISO_DE_LINK_INVALIDO = "Esse link de convite não é válido. Digite o código da sala.";

/**
 * QUANTOS JOGADORES CADA MODALIDADE PEDE — um texto por estado, nunca dois ao mesmo tempo.
 *
 * O rodapé dizia "1 jogador + 3 bots" com o painel "Jogar com amigos" aberto, e a sala multiplayer
 * exige 2 humanos (`MIN_HUMANOS` da KingRoom). Agora:
 *   • painel fechado → o rodapé fala do "Jogar agora" (`REGRA_SOLO`);
 *   • painel aberto → a regra dos amigos é a PRIMEIRA linha do painel (`REGRA_AMIGOS`), porque nas
 *     telas baixas (667×375, 800×360, 852×393) o rodapé fica abaixo da dobra e não seria visto ao
 *     abrir o painel; e o rodapé fica só com a Privacidade, para não repetir nem contradizer.
 * A regra do servidor não muda aqui: isto é só o que a tela promete.
 */
export const REGRA_SOLO = "1 jogador + 3 bots · 10 mãos";
export const REGRA_AMIGOS = "Mínimo de 2 jogadores humanos · bots completam a mesa · 10 mãos";
/** O detalhe que acompanha o selo grande da regra no painel dos amigos (ver `RegraDosHumanos`). */
export const DETALHE_DOS_AMIGOS = "bots completam a mesa · 10 mãos";

/** O convite lido da URL, do jeito que a Home abre. */
export function preparoDoConvite(c: Convite | null): PreparoDaHome | null {
  if (!c) return null;
  return "codigo" in c ? { codigo: c.codigo } : { aviso: AVISO_DE_LINK_INVALIDO };
}

export interface OnlineDaHome {
  /** `null` quando o multiplayer está disponível; texto explicativo quando não está. */
  indisponivel: string | null;
  podeVoltar: boolean;
  /**
   * O código da sala da credencial guardada, lido NA HORA do toque (ou `null`). Vale mesmo antes de o servidor
   * confirmar a volta: é ela que a entrada em outra sala substituiria.
   */
  salaGuardada?: () => string | null;
  /** Uma orientação para o lugar de avisos do painel, lida quando ele abre. `null` = nada a dizer. */
  avisoAoAbrir?: () => string | null;
  /**
   * O avatar já escolhido NESTE fluxo de amigos (30/11/2026), até a partida começar. Só em memória, e só para
   * as entradas deste painel: "Jogar agora" e o mini-torneio individual têm a própria escolha.
   */
  avatarEscolhido?: Avatar | null;
  onCriar: (nick: string, avatar: Avatar) => void;
  onEntrar: (codigo: string, nick: string, avatar: Avatar) => void;
  onVoltar: () => void;
  /**
   * VOLTAR AO TORNEIO ONLINE (01/12/2026), na Home, embaixo da volta à sala. Só com um torneio
   * que ainda dá para retomar; `prazo` é o que o SERVIDOR disse ("m:ss"), se disse. Referência própria, sem
   * relação com a da sala nem com os jogos salvos neste aparelho.
   */
  torneioParaVoltar?: { codigo: string; prazo: string | null; quem: { nick: string; avatar: string } | null } | null;
  /** Com o apelido e o avatar da inscrição: se ela não existir mais, é com eles que a pessoa volta. */
  onVoltarAoTorneio?: (codigo: string, nick: string, avatar: Avatar) => void;
  /**
   * O MINI-TORNEIO ONLINE (amigos + bots na mesma chave). Fica no painel de amigos, separado do
   * "Jogar mini-torneio" da fileira principal, que é o torneio SOLO. Ausente = build sem ele.
   */
  onTorneioOnline?: (nick: string, avatar: Avatar) => void;
  /** O painel pronto (convite ou volta de uma entrada que falhou). Lido UMA vez, na montagem. */
  preparo?: PreparoDaHome | null;
  /** Avisa que o preparo já foi lido — voltar à Home depois disso abre a Home de sempre. */
  onPreparoLido?: () => void;
}

/**
 * O MINI-TORNEIO (Entrega B): a terceira modalidade. Local, contra bots, sem rede. Ausente = a Home
 * de sempre, com duas portas.
 */
export interface TorneioDaHome {
  /** Começa um torneio novo. Pede o avatar antes, como as outras portas. */
  onAbrir: (avatar: Avatar) => void;
  /** Há um torneio salvo, íntegro e não concluído (ou com resultado ainda não visto)? Então a Home oferece "Continuar mini-torneio". O solo não tem prazo. */
  podeContinuar: boolean;
  onContinuar: () => void;
  /** Aviso discreto opcional sob o botão (o solo não expira desde 27/11/2026: hoje ninguém o usa). */
  aviso?: string | null;
}

/**
 * A PARTIDA INDIVIDUAL SALVA (29/11/2026): sem prazo, e independente da do mini-torneio. As duas podem
 * existir ao mesmo tempo. Ausente = sem retomada (a Home de sempre).
 */
export interface IndividualDaHome {
  /** Há uma partida salva: em andamento, ou terminada com o resultado ainda não visto. */
  podeContinuar: boolean;
  /** A salva já TERMINOU e o Placar Final não foi visto: a Home diz "Ver resultado", nunca "Continuar". */
  resultado?: boolean;
  onContinuar: () => void;
}

/**
 * UM JOGO SALVO SEM CONTA, para quem tem conta (29/11/2026): nunca passa sozinho para ninguém. A pessoa
 * vê o que é e diz se é dela. Só é oferecido quando a conta não tem jogo salvo da mesma modalidade.
 */
export interface JogoSemConta {
  /** O que há salvo, sem dado pessoal: "uma partida individual na mão 4 de 10". */
  descricao: string;
  /** Passa o jogo para esta conta. `false` = nada mudou, e ele continua guardado. */
  onRecuperar: () => boolean;
}

export type JogosSemConta = { [m in "individual" | "torneio"]?: JogoSemConta | null };

/** O que a Home pergunta antes de substituir um jogo salvo. Um texto por modalidade. */
const SUBSTITUIR = {
  individual: {
    titulo: "Você tem uma partida salva",
    texto: "Se você começar outra, a partida salva será apagada e não poderá ser retomada.",
    continuar: "Continuar partida",
    nova: "Começar nova partida",
  },
  resultado: {
    titulo: "Você tem um resultado para ver",
    texto: "A última partida terminou e você ainda não viu o placar final. Se começar outra, ele não aparecerá mais. Se for um recorde, ele continua valendo.",
    continuar: "Ver resultado",
    nova: "Começar nova partida",
  },
  torneio: {
    titulo: "Você tem um mini-torneio salvo",
    texto: "Se você começar outro, o mini-torneio salvo será apagado quando você escolher o novo formato.",
    continuar: "Continuar mini-torneio",
    nova: "Começar outro",
  },
} as const;

export function Home({
  individual, semConta, naConta,
  onStart, onOpenAudio, online, tutorial, conta, progresso, onAbrirConta, itens, onAbrirItens, onAbrirRecordes, onAbrirRanking, torneio,
}: {
  individual?: IndividualDaHome;
  /** A escolha "Valendo XP na conta" × "Neste aparelho". Ausente = só o jogo local, como sempre. */
  naConta?: NaContaDaHome;
  /** Jogos salvos sem conta que esta conta pode recuperar. Ausente = nenhum. */
  semConta?: JogosSemConta;
  torneio?: TorneioDaHome;
  onStart: (avatar: Avatar) => void;
  onOpenAudio: () => void;
  /** Ausente = build sem multiplayer. A Home continua a de sempre. */
  online?: OnlineDaHome;
  tutorial?: TutorialDaHome;
  /** Ausente = esta publicação não vincula contas. A Home continua a de sempre. */
  conta?: ContaDaHome;
  /**
   * O progresso LIDO do banco. Ausente/`null` = sem sessão, leitura falhou ou ainda não chegou — e
   * a Home continua a de sempre. Nunca um "0 XP" desenhado para quem não tem conta.
   */
  progresso?: ProgressoDoJogador | null;
  /**
   * Abre o painel "Conta" (vincular, "Já tenho uma conta", excluir). Ausente = nada a gerenciar
   * nesta publicação (sem identidade, ou web sem conta neste navegador) — e o botão não aparece.
   */
  onAbrirConta?: () => void;
  /** MEUS RECORDES (Entrega D): o Top 3 e a evolução. Ausente = sem o botão. */
  onAbrirRecordes?: () => void;
  /** O RANKING (07/12/2026): Semanal, Mensal, Histórico e Meus recordes. Ausente = sem o atalho. */
  onAbrirRanking?: () => void;
  /**
   * Os ITENS DA COROA (Entrega B): quantos estão liberados e como abrir a vitrine. Ausente = vitrine
   * indisponível (sem sessão, banco sem a migração, leitura falhou) — e o card é o de sempre.
   */
  itens?: ItensDoCard;
  /**
   * A PORTA FIXA da vitrine (30/11/2026): existe com ou sem conta, progresso ou itens lidos. Antes, a única
   * era o "👑 n/18" do card, que some quando alguma leitura falha, e os itens sumiam junto.
   */
  onAbrirItens?: () => void;
}) {
  const preparo = online?.preparo ?? null;
  // Só a frase da recusa do individual na conta não abre o painel dos amigos: ela é da fileira principal.
  const [painel, setPainel] = useState(() => !!(preparo && (preparo.codigo !== undefined || preparo.nick !== undefined || preparo.aviso !== undefined)));
  const [avisoDoSolo, setAvisoDoSolo] = useState<string | null>(() => preparo?.avisoDoSolo ?? null);
  const [nick, setNick] = useState(() => (preparo?.nick ?? "").slice(0, 14));
  const [codigo, setCodigo] = useState(() => (preparo?.codigo ?? "").replace(SOMENTE_DIGITOS, "").slice(0, TAMANHO_CODIGO));
  const [aviso, setAviso] = useState<string | null>(() => preparo?.aviso ?? null);
  const entrarRef = useRef<HTMLButtonElement>(null);
  // O preparo vale UMA vez, na montagem: o App é avisado de que foi lido, e o foco vai para
  // "Entrar na sala" quando o código já está completo. Focar não é entrar — o toque é da pessoa.
  // A rolagem é a MÍNIMA para o botão aparecer (`nearest`), e o foco não rola de novo: nas telas
  // baixas, o "centro" do foco padrão jogava a fileira de ações para cima do topo (852x300).
  useEffect(() => {
    if (!preparo) return;
    online?.onPreparoLido?.();
    const entrar = entrarRef.current;
    if (codigo.length !== TAMANHO_CODIGO || !entrar) return;
    entrar.scrollIntoView?.({ block: "nearest" });
    entrar.focus({ preventScroll: true });
    // As FONTES chegam depois e crescem o conteúdo (~12px a 852x300): o "Entrar" desce, a rolagem o
    // acompanha e a fileira de ações saía pelo topo. Refeita a conta com a altura final: rola de volta o
    // necessário para a fileira caber, sem tirar o "Entrar" da tela.
    const manterAcoes = () => {
      const home = entrar.closest(".home") as HTMLElement | null;
      const fileira = home?.querySelector(".row");
      if (!home || !fileira) return;
      const topo = home.getBoundingClientRect().top;
      // O "nearest" alinha a borda de baixo do "Entrar" à da tela, mas a posição tem FRAÇÃO de pixel
      // (o scrollTop é inteiro): sobrava 0,09 px do botão fora da tela a 852x300. Uma fração assim
      // vira 1 px a mais de rolagem — a fileira de ações tem folga (o selo da regra usa px inteiros).
      const passou = entrar.getBoundingClientRect().bottom - (topo + home.clientHeight);
      if (passou > 0 && passou < 1) home.scrollTop += 1;
      const acima = topo - fileira.getBoundingClientRect().top;
      const folga = home.clientHeight - (entrar.getBoundingClientRect().bottom - topo);
      // Em PIXELS INTEIROS: o scrollTop arredonda, e "voltar 0,3 px" não voltava nada — a fileira
      // ficava 0,3 px acima do topo. Sobe o necessário arredondado para cima, sem passar da folga.
      if (acima > 0 && folga >= 1) home.scrollTop -= Math.min(Math.ceil(acima), Math.floor(folga));
    };
    void globalThis.document?.fonts?.ready.then(manterAcoes);
  }, []);
  /**
   * NENHUM AVATAR VEM ESCOLHIDO, e a escolha é pedida quando faz falta.
   *
   * Antes, a Home abria com o último avatar já marcado (lido do `localStorage`) e o fluxo seguia
   * com ele. Parecia conveniência; na prática o jogo escolhia por quem chegava, e criar uma sala
   * levava essa decisão silenciosa junto.
   *
   * Agora: `null` até haver um toque. Quem pede uma ação que precisa de identidade — jogar solo,
   * criar sala, entrar numa sala — abre o seletor primeiro, e a ação continua sozinha assim que a
   * escolha acontece. A Home não vira ficha de cadastro para quem só quer jogar rápido: o seletor
   * só aparece quando é necessário, e uma vez por passagem pela Home.
   *
   * A escolha morre ao voltar para cá — este estado é da montagem atual do componente. Dentro da
   * partida ou da sala ela vale normalmente, e "Jogar novamente" a conserva porque não passa por
   * aqui: é continuação da mesma experiência.
   */
  const [avatar, setAvatar] = useState<Avatar | null>(null);
  /** A ação que espera a escolha. `null` = seletor fechado. */
  const [pedindoAvatar, setPedindoAvatar] = useState<((a: Avatar) => void) | null>(null);
  // O NÍVEL que destrava avatares: o lido do banco nesta tela, ou o último lido nesta execução. Sem ele, só os livres.
  const nivelParaAvatar = progresso?.nivel ?? nivelLembrado();
  const previaDoAvatar = usePreviaDoAvatar();

  /**
   * Executa `acao` — pedindo o avatar antes, se ainda não houver um.
   *
   * O seletor não é um passo separado que a pessoa precisa lembrar de cumprir: ele é a primeira
   * metade da ação que ela já pediu, e a segunda metade acontece sozinha na sequência.
   */
  const comAvatar = (acao: (a: Avatar) => void, jaEscolhido: Avatar | null = avatar) => {
    if (jaEscolhido) { acao(jaEscolhido); return; }
    setPedindoAvatar(() => acao);
  };

  /** Nas entradas com amigos: uma escolha vale para a sala e para o torneio online. */
  const comAvatarDosAmigos = (acao: (a: Avatar) => void) => comAvatar(acao, online?.avatarEscolhido ?? avatar);

  const nome = nick.trim() || "Jogador";

  /** Volta ao torneio com a identidade da inscrição. Sem ela (registro antigo), pede o avatar, como sempre. */
  const voltarAoTorneio = () => {
    const t = online?.torneioParaVoltar;
    const voltar = online?.onVoltarAoTorneio;
    if (!t || !voltar) return;
    const avatarDela = AVATARES.find((a) => a === t.quem?.avatar);
    if (t.quem && avatarDela) voltar(t.codigo, t.quem.nick, avatarDela);
    else comAvatarDosAmigos((a) => voltar(t.codigo, nome, a));
  };

  /**
   * TROCAR DE SALA COM UM LUGAR GUARDADO (30/11/2026): a credencial é uma só, e a da sala nova substitui a
   * antiga. Pergunta antes; a entrada só acontece com o toque da pessoa.
   */
  const [trocandoDeSala, setTrocandoDeSala] = useState<(() => void) | null>(null);
  const entrarEmSala = (acao: () => void, codigoPedido?: string) => {
    const guardada = online?.salaGuardada?.() ?? null;
    if (guardada === null) acao();
    else if (guardada === codigoPedido) online!.onVoltar(); // é a própria sala: volta ao lugar, sem trocar nada
    else setTrocandoDeSala(() => acao);
  };
  // A volta acabou com a pergunta aberta: não há mais o que perguntar, e a entrada guardada não ressurge depois.
  const semSalaGuardada = (online?.salaGuardada?.() ?? null) === null;
  useEffect(() => { if (semSalaGuardada) setTrocandoDeSala(null); }, [semSalaGuardada]);

  // PROTEÇÃO DO JOGO SALVO: com um salvo na mesma modalidade, começar outro pergunta antes. O salvo só é
  // substituído quando o novo começa de fato — fechar o seletor de avatar, ou voltar da escolha do
  // formato do mini-torneio, não perde nada. Uma modalidade nunca pergunta pela outra.
  type Modalidade = "individual" | "torneio";
  const [substituindo, setSubstituindo] = useState<Modalidade | null>(null);
  const [recuperando, setRecuperando] = useState<{ m: Modalidade; falhou?: boolean } | null>(null);
  const comecar = {
    individual: () => comAvatar(onStart),
    torneio: () => { if (torneio) comAvatar(torneio.onAbrir); },
  };
  const salvo = { individual: individual?.podeContinuar ? individual : null, torneio: torneio?.podeContinuar ? torneio : null };
  const jogarNoAparelho = (m: Modalidade) => { if (salvo[m]) setSubstituindo(m); else comecar[m](); };
  // ONDE VALE O XP (08/12/2026): com conta e rede, a pergunta vem antes; o jogo salvo NESTE aparelho só é
  // protegido no caminho local (o da conta não toca em nada salvo aqui).
  const [escolhendoOnde, setEscolhendoOnde] = useState<Modalidade | null>(null);
  const naContaDe = (m: Modalidade) => (m === "individual" ? naConta?.individual : naConta?.torneio);
  const jogar = (m: Modalidade) => {
    setAvisoDoSolo(null);
    if (naContaDe(m) && naConta!.disponivel()) setEscolhendoOnde(m);
    else jogarNoAparelho(m);
  };
  const textos = substituindo && SUBSTITUIR[substituindo === "individual" && individual?.resultado ? "resultado" : substituindo];
  // Sem conta → só com a vaga livre na mesma modalidade: recuperar nunca substitui.
  const recuperavel = { individual: salvo.individual ? null : semConta?.individual, torneio: salvo.torneio ? null : semConta?.torneio };
  // AS VOLTAS ONLINE (01/12/2026): embaixo de "Jogar com amigos", sem abrir o painel. Podem aparecer as duas.
  const comAmigos = online && !online.indisponivel ? online : null;
  const voltaASala = !!comAmigos?.podeVoltar;
  const voltaAoTorneio = comAmigos?.onVoltarAoTorneio ? comAmigos.torneioParaVoltar : null;
  const temEmbaixo = !!(salvo.individual || salvo.torneio || recuperavel.individual || recuperavel.torneio || voltaASala || voltaAoTorneio);
  const botaoDeRecuperar = (m: Modalidade) => recuperavel[m] && (
    <button className="tn-continuar hm-recuperar" onClick={() => { sfxTap(); setRecuperando({ m }); }}>
      {m === "individual" ? "Recuperar partida" : "Recuperar mini-torneio"}
    </button>
  );
  const jogoARecuperar = recuperando && recuperavel[recuperando.m];

  return (
    <div className="home">
      {/* A MARCA (Royal Edition): a coroa com a gema violeta, o wordmark e o divisor. Só ornamento:
          a coroa e o divisor ficam fora da leitura de tela; o texto continua sendo "KING". */}
      <div className="rl-marca">
        <span className="rl-emblema"><CoroaReal size={96} /></span>
        <div className="kw">KING</div>
        <DivisorReal />
      </div>
      <div className="tg">Fuja do <b>King</b>. Domine a mesa.</div>
      {/* POR MODALIDADE (29/11/2026): individual, mini-torneio, amigos. O "↩ Continuar" fica EMBAIXO do
          "Jogar" da mesma modalidade, só de contorno (o cheio começa, o contornado continua), e só
          aparece com um jogo salvo válido e não concluído. As voltas online seguem o mesmo padrão. */}
      <div className={`row${temEmbaixo ? " hm-com-salvos" : ""}${voltaASala && voltaAoTorneio ? " hm-duas-voltas" : ""}`}>
        <div className="hm-modalidade">
          <button className="btn gold" autoFocus onClick={() => { sfxTap(); jogar("individual"); }}>
            ▶ Jogar agora
          </button>
          {salvo.individual && (
            <button className="tn-continuar" onClick={() => { sfxTap(); individual!.onContinuar(); }}>
              {individual!.resultado ? "↩ Ver resultado" : "↩ Continuar partida"}
            </button>
          )}
          {botaoDeRecuperar("individual")}
        </div>
        {torneio && (
          <div className="hm-modalidade">
            <button className="btn tn-home" onClick={() => { sfxTap(); jogar("torneio"); }}>
              Jogar mini-torneio
            </button>
            {/* CONTINUAR MINI-TORNEIO: só com um salvo, íntegro e sem campeão. O avatar é o do torneio. */}
            {salvo.torneio && (
              <button className="tn-continuar" onClick={() => { sfxTap(); torneio.onContinuar(); }}>
                ↩ Continuar mini-torneio
              </button>
            )}
            {botaoDeRecuperar("torneio")}
          </div>
        )}
        {online && (
          <div className="hm-modalidade">
            <button className="btn violet" onClick={() => {
              sfxTap();
              if (!painel) setAviso((atual) => atual ?? online.avisoAoAbrir?.() ?? null);
              setPainel((v) => !v);
            }}>
              Jogar com amigos
            </button>
            {(voltaASala || voltaAoTorneio) && (
              <div className="hm-voltas">
                {voltaASala && (
                  <button className="tn-continuar" onClick={() => { sfxTap(); online.onVoltar(); }}>
                    ↩ Voltar à sala
                  </button>
                )}
                {voltaAoTorneio && (
                  <button
                    className="tn-continuar"
                    aria-label={`Voltar ao torneio ${voltaAoTorneio.codigo}${voltaAoTorneio.prazo ? `: prazo de ${voltaAoTorneio.prazo}, contado pelo servidor` : ""}`}
                    onClick={() => { sfxTap(); voltarAoTorneio(); }}
                  >
                    ↩ Voltar ao torneio{voltaAoTorneio.prazo ? ` · ${voltaAoTorneio.prazo}` : ""}
                  </button>
                )}
              </div>
            )}
          </div>
        )}
        <div className="hm-utilidades">
        <FullscreenButton />
        <AudioButton onOpen={onOpenAudio} />
        {onAbrirRecordes && (
          <button className="audiobtn recordesbtn" onClick={() => { sfxTap(); onAbrirRecordes(); }} aria-label="Meus Recordes" title="Meus Recordes">
            🏆
          </button>
        )}
        {onAbrirConta && (
          <button className="audiobtn contabtn" onClick={() => { sfxTap(); onAbrirConta(); }} aria-label="Conta" title="Conta">
            👤
          </button>
        )}
        </div>
      </div>

      {/* O PROGRESSO FICA ABAIXO DAS AÇÕES, e é o card do jogador, não um painel: quem abre o jogo
          veio jogar, e o XP é a lembrança de que cada partida conta — não o assunto da tela. */}
      {!torneio?.podeContinuar && torneio?.aviso && <p className="tn-prazo" role="status">{torneio.aviso}</p>}
      {avisoDoSolo && <p className="tn-prazo hm-aviso-solo" role="alert">{avisoDoSolo}</p>}

      {progresso && <ProgressoNaHome progresso={progresso} itens={itens} />}

      {/* APRENDA KING fica FORA da fileira principal e em tom discreto: quem já sabe jogar não
          deve tropeçar nele toda vez que abre o app, e quem não sabe precisa achá-lo sem
          procurar. Ele NUNCA se abre sozinho: este botão é a única porta de entrada dele. */}
      {(tutorial || onAbrirItens || onAbrirRanking) && (
        <div className="hm-atalhos">
          {tutorial && (
            <button className="hm-tutorial" onClick={() => { sfxTap(); tutorial.onAbrir(); }}>
              {tutorial.concluido ? "Rever como se joga" : "Aprenda KING"}
            </button>
          )}
          {onAbrirItens && (
            <button className="hm-itens" onClick={() => { sfxTap(); onAbrirItens(); }}>
              👑 Itens e níveis
            </button>
          )}
          {onAbrirRanking && (
            <button className="hm-itens hm-ranking" onClick={() => { sfxTap(); onAbrirRanking(); }}>
              🏅 Ranking
            </button>
          )}
        </div>
      )}

      {/* A CONTA, EM TOM MENOR — e com o verbo certo.

          Quem chega aqui JÁ tem conta: o convidado do Supabase é uma conta de verdade, e o
          progresso e a identidade na mesa já são dele. Por isso a palavra não é "entrar", que
          prometeria trocar de usuário, e sim salvar: o Google vira uma chave a mais para a MESMA
          conta, e é isso que o botão faz. */}
      {conta && (
        <div className="hm-conta">
          {conta.estado === "google" || conta.estado === "apple" ? (
            <p className="hm-conta-ok" role="status">{conta.estado === "apple" ? "Apple conectada" : "Google conectado"}</p>
          ) : conta.nativo ? (
            // NO APP, o provedor se escolhe no painel "Conta" — e no iPhone a Apple vem primeiro
            // (diretriz 4.8): aqui não cabe um botão "com Google" sozinho.
            <button
              className="hm-conta-btn"
              disabled={conta.estado === "processando" || !onAbrirConta}
              onClick={() => { sfxTap(); onAbrirConta?.(); }}
            >
              {conta.estado === "processando" ? "Conectando…" : "Salvar progresso"}
            </button>
          ) : (
            <button
              className="hm-conta-btn"
              disabled={conta.estado === "processando"}
              onClick={() => { sfxTap(); conta.onVincular(); }}
            >
              {conta.estado === "processando" ? "Conectando…" : "Salvar progresso com Google"}
            </button>
          )}
          {conta.aviso && <p className="hm-conta-aviso" role="status">{conta.aviso}</p>}
        </div>
      )}

      {online && painel && (
        online.indisponivel ? (
          <div className="hm-online"><p className="hm-aviso" role="status">{online.indisponivel}</p></div>
        ) : (
          <div className="hm-online">
            {/* A REGRA DOS 2 HUMANOS, em destaque (27/11/2026): vale para as DUAS modalidades com
                amigos — a partida online e o mini-torneio online — e por isso fica no topo do painel. */}
            <RegraDosHumanos className="hm-regra" detalhe={DETALHE_DOS_AMIGOS} />
            {/* Formulário de verdade: o Enter no apelido ou no código entra na sala, e só com o código completo. */}
            <form className="form-do-codigo" onSubmit={(ev) => {
              ev.preventDefault();
              sfxTap();
              entrarEmSala(() => comAvatarDosAmigos((a) => online.onEntrar(codigo, nome, a)), codigo);
            }}>
            <label className="hm-campo">
              <span>Seu apelido</span>
              <input
                value={nick}
                onChange={(e) => setNick(e.target.value.slice(0, 14))}
                placeholder="Como aparecer na mesa"
                maxLength={14}
              />
            </label>
            {/* C1 — PARTIDA ONLINE (a sala de 4, as 10 mãos). */}
            <p className="hm-modo">Partida online</p>
            <button
              type="button"
              className="btn violet wide"
              onClick={() => { sfxTap(); entrarEmSala(() => comAvatarDosAmigos((a) => online.onCriar(nome, a))); }}
            >
              Criar uma sala
            </button>
            <div className="hm-ou">ou</div>
            <label className="hm-campo">
              <span>Código da sala</span>
              <input
                value={codigo}
                onChange={(e) => { setAviso(null); setCodigo(e.target.value.replace(SOMENTE_DIGITOS, "").slice(0, TAMANHO_CODIGO)); }}
                placeholder="0000"
                inputMode="numeric"
                autoComplete="one-time-code"
                spellCheck={false}
              />
            </label>
            {aviso && <p className="hm-aviso hm-aviso-convite" role="status">{aviso}</p>}
            <button
              ref={entrarRef}
              type="submit"
              className="btn gold wide"
              disabled={codigo.length < TAMANHO_CODIGO}
            >
              Entrar na sala
            </button>
            </form>
            {/* C2 — MINI-TORNEIO ONLINE (16 ou 32, com amigos). Separado da partida online e do
                mini-torneio contra bots: criar, código e entrar ficam na tela
                própria dele, com a sessão própria (`king:torneio-online`), sem tocar no save solo. */}
            {online.onTorneioOnline && (
              <>
                <p className="hm-modo">Mini-torneio online · 16 ou 32</p>
                <button
                  className="btn tn-home wide"
                  onClick={() => { sfxTap(); const abrir = online.onTorneioOnline!; comAvatarDosAmigos((a) => abrir(nome, a)); }}
                >
                  🏆 Mini-torneio online
                </button>
              </>
            )}
          </div>
        )
      )}

      {trocandoDeSala && online && !semSalaGuardada && (
        <DialogoDeEscolha
          id="trocar-sala"
          titulo="Seu lugar em outra sala está guardado"
          texto="Se você for para outra sala, o botão de voltar para a atual some. Se a partida continuar, o servidor segue jogando por você."
          onCancelar={() => setTrocandoDeSala(null)}
          opcoes={[
            { rotulo: "Voltar à sala", tom: "gold", onClick: () => { setTrocandoDeSala(null); online.onVoltar(); } },
            { rotulo: "Cancelar", tom: "violet", onClick: () => setTrocandoDeSala(null) },
            { rotulo: "Ir para outra sala", tom: "ghost", onClick: () => { const ir = trocandoDeSala; setTrocandoDeSala(null); ir(); } },
          ]}
        />
      )}

      {recuperando && jogoARecuperar && (
        <DialogoDeEscolha
          key={recuperando.falhou ? "falhou" : "pergunta"}
          id="recuperar"
          titulo="Este jogo salvo é seu?"
          texto={recuperando.falhou
            ? "Não foi possível recuperar agora. Nada mudou: o jogo continua guardado neste aparelho."
            : `Há ${jogoARecuperar.descricao} neste aparelho, sem conta. Se for seu, ele passa a ser só da sua conta. Se não for, deixe como está: ele continua guardado.`}
          onCancelar={() => setRecuperando(null)}
          opcoes={[
            { rotulo: "Deixar como está", tom: "gold", onClick: () => setRecuperando(null) },
            {
              rotulo: recuperando.falhou ? "Tentar de novo" : "É meu, recuperar", tom: "violet",
              onClick: () => setRecuperando(jogoARecuperar.onRecuperar() ? null : { m: recuperando.m, falhou: true }),
            },
          ]}
        />
      )}

      {escolhendoOnde && naContaDe(escolhendoOnde) && (
        <DialogoDeEscolha
          id="onde-vale-o-xp"
          titulo={TITULO_DA_ESCOLHA}
          texto={TEXTO_DA_ESCOLHA[escolhendoOnde]}
          onCancelar={() => setEscolhendoOnde(null)}
          opcoes={[
            {
              rotulo: ROTULO_NA_CONTA, tom: "gold",
              onClick: () => { const ir = naContaDe(escolhendoOnde)!; setEscolhendoOnde(null); comAvatar((a) => ir(nome, a)); },
            },
            { rotulo: ROTULO_NO_APARELHO, tom: "violet", onClick: () => { const m = escolhendoOnde; setEscolhendoOnde(null); jogarNoAparelho(m); } },
          ]}
        />
      )}

      {substituindo && textos && salvo[substituindo] && (
        <DialogoDeEscolha
          id="substituir"
          titulo={textos.titulo}
          texto={textos.texto}
          onCancelar={() => setSubstituindo(null)}
          opcoes={[
            { rotulo: textos.continuar, tom: "gold", onClick: () => { setSubstituindo(null); salvo[substituindo]?.onContinuar(); } },
            { rotulo: "Cancelar", tom: "violet", onClick: () => setSubstituindo(null) },
            { rotulo: textos.nova, tom: "ghost", onClick: () => { setSubstituindo(null); comecar[substituindo](); } },
          ]}
        />
      )}

      {/* O SELETOR SOB DEMANDA.
          Ele não fica na tela esperando ser notado: aparece quando uma ação precisa de
          identidade, e some assim que a escolha acontece — levando a ação junto. Nenhum bicho
          nasce marcado, e é isso que separa "escolher" de "aceitar o que já estava lá". */}
      {pedindoAvatar && (
        <>
          <div className="hm-avscrim" onClick={() => setPedindoAvatar(null)} aria-hidden />
          <div className="hm-avdialogo" role="dialog" aria-label="Escolha o seu avatar">
            <span className="hm-avtitulo">Escolha o seu avatar</span>
            {GRUPOS_DE_AVATARES.map((g) => (
            <div key={g.id} className={g.id === "bichos" ? "hm-avatares" : "hm-personagens"} role="radiogroup"
              aria-label={g.id === "bichos" ? "Escolha o seu avatar" : "Personagens da coleção Royal"}>
              {g.id === "personagens" && <span className="hm-avlegenda" aria-hidden>Personagens · coleção Royal</span>}
              {g.ids.map((id) => {
                const d = desenhoDoAvatar(id);
                const bloqueado = !avatarLiberado(id, nivelParaAvatar);
                return (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={false}
                    aria-disabled={bloqueado || undefined}
                    aria-label={bloqueado ? `${d.rotulo} — bloqueado, nível ${NIVEL_DO_AVATAR[id]}` : d.rotulo}
                    title={bloqueado ? `${d.rotulo} — libera no nível ${NIVEL_DO_AVATAR[id]}` : `${d.rotulo} — ${d.persona}`}
                    className={`hm-av${bloqueado ? " bloqueado" : ""}${d.raridade ? ` av-raro raridade-${d.raridade}` : ""}${d.retrato ? " av-humano" : ""}`}
                    onClick={() => {
                      sfxTap();
                      if (bloqueado) { previaDoAvatar.abrir(id); return; }
                      const acao = pedindoAvatar;
                      setAvatar(id);
                      setPedindoAvatar(null);
                      acao(id);
                    }}
                  >
                    <RostoDoAvatar d={d} />
                    {bloqueado && <SeloDeBloqueio id={id} />}
                  </button>
                );
              })}
            </div>
            ))}
            {previaDoAvatar.previa && <PreviaDoAvatar id={previaDoAvatar.previa} onFechar={previaDoAvatar.fechar} />}
            <button className="hm-avcancela" onClick={() => { sfxTap(); setPedindoAvatar(null); }}>
              agora não
            </button>
          </div>
        </>
      )}

      {/* A PRIVACIDADE NA MESMA LINHA DO RODAPÉ: discreta, sempre alcançável, e sem acrescentar
          altura a uma Home que precisa caber em 852×300. Aponta para o arquivo (e não para a URL
          limpa `/privacidade`) porque é o único caminho que existe igual na web e dentro do app. */}
      <div className="foot">
        {!(online && painel) && <>{REGRA_SOLO} ·{" "}</>}
        <a className="hm-privacidade" href="/privacidade.html">Privacidade</a>
      </div>

      {/* A VERSÃO, NO CANTO: fora do fluxo (não acrescenta altura a uma Home que precisa caber em
          852×300), sem toque e abaixo de qualquer painel. Vem do build — ver `src/versao.ts`. */}
      {ROTULO_DA_VERSAO && <p className="hm-versao">{ROTULO_DA_VERSAO}</p>}
    </div>
  );
}
