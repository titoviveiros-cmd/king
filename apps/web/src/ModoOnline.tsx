// MODO MULTIPLAYER — carregado SOB DEMANDA.
//
// Este arquivo é o único caminho de execução que chega ao `@colyseus/sdk`, e por isso vive
// separado: o `App` o importa com `lazy()`, e quem só quer jogar contra os bots não baixa uma
// linha do cliente de rede. Sem essa separação o bundle inicial cresceria ~127 kB (~41 kB gzip)
// para todo mundo — inclusive para quem nunca vai abrir uma sala.
import { useCallback, useEffect, useRef, useState } from "react";
import { useKingOnline } from "./game/useKingOnline.js";
import { Mesa, type MesaMultiplayer } from "./ui/Mesa.js";
import { Sala } from "./ui/Sala.js";
import { SaidaDaSala } from "./ui/SaidaDaSala.js";
import { AvisoDaMesaFlutuante } from "./ui/AvisoNaMesa.js";
import { sfxTap } from "./audio/sounds.js";
import { useBotaoVoltar } from "./ui/useBotaoVoltar.js";
import { AVATARES, type Avatar } from "./ui/avatares.js";
import type { Entrada } from "./modos.js";
import type { PreparoDaHome } from "./ui/Home.js";
import { leitorDeProgressoConfigurado } from "./auth/progresso.js";

export default function ModoOnline({
  entrada, onOpenAudio, onSair, aoMudarAvatar,
}: {
  /** O avatar confirmado pelo servidor no lobby; `null` quando a partida começa (a próxima pede de novo). */
  aoMudarAvatar?: (avatar: Avatar | null) => void;
  entrada: Entrada;
  onOpenAudio: () => void;
  /** Sair do online. Com `retorno`, a Home abre o painel pronto (entrada que falhou). */
  onSair: (retorno?: PreparoDaHome) => void;
}) {
  const g = useKingOnline();
  const disparado = useRef(false);

  const { criarSala, entrarNaSala, voltarParaSala } = g;
  useEffect(() => {
    // A entrada é disparada UMA vez: em React 18 estrito o efeito roda duas vezes, e abrir duas
    // salas por um clique deixaria a primeira órfã até o TTL do servidor.
    if (disparado.current) return;
    disparado.current = true;
    if (entrada.tipo === "criar") criarSala(entrada.nick, entrada.avatar, entrada.solo);
    else if (entrada.tipo === "entrar") entrarNaSala(entrada.codigo, entrada.nick, entrada.avatar);
    else voltarParaSala();
  }, [entrada, criarSala, entrarNaSala, voltarParaSala]);

  const { sairDaSala, ausentarDaSala, abandonarSala } = g;
  // O AVATAR DO FLUXO: o que o servidor confirma no lobby, inclusive trocado ali. Pendente (o pedido estava em
  // uso) não é uma escolha: nada muda até a pessoa escolher outro na própria sala.
  const statusDaSala = g.sala?.status;
  const meuAvatar = g.humanSeat === null ? undefined : AVATARES.find((a) => a === g.sala?.seats[g.humanSeat!]?.avatar);
  useEffect(() => {
    if (statusDaSala === "lobby") { if (meuAvatar) aoMudarAvatar?.(meuAvatar); }
    else if (statusDaSala) aoMudarAvatar?.(null);
  }, [statusDaSala, meuAvatar, aoMudarAvatar]);

  // DESISTIR DE UMA VOLTA que ainda não abriu não é sair da partida: o lugar continua guardado.
  const voltando = entrada.tipo === "voltar" && !g.sala;
  const sair = useCallback(() => {
    if (voltando) ausentarDaSala(); else sairDaSala();
    onSair();
  }, [voltando, ausentarDaSala, sairDaSala, onSair]);

  // SAIR COM A PARTIDA EM CURSO PERGUNTA (30/11/2026), para o anfitrião e para os convidados. Antes, o
  // "Sair" e o VOLTAR liberavam o assento na hora e apagavam a volta. No lobby e no Placar Final não há
  // partida a perder: sai direto.
  const emPartida = g.game ? g.game.phase() !== "matchEnd" : g.sala?.status === "playing";
  const [saidaAberta, setSaidaAberta] = useState(false);
  const perguntando = saidaAberta && emPartida && (g.conexao !== "encerrada" || g.saiuDeVez);
  const ficar = useCallback(() => setSaidaAberta(false), []);
  /** O pedido de abandono está no ar: nada fecha a espera, nem o VOLTAR. */
  const [abandonando, setAbandonando] = useState(false);
  // A CONEXÃO ACABOU sem abandono confirmado: não há o que perguntar. Vai à Home e GUARDA a volta, que lá é
  // conferida com o servidor.
  const semConexao = g.conexao === "encerrada";
  const irParaHome = useCallback(() => { ausentarDaSala(); onSair(); }, [ausentarDaSala, onSair]);
  const pedirSaida = useCallback(() => {
    if (!emPartida) sair();
    else if (semConexao) irParaHome();
    else setSaidaAberta(true);
  }, [emPartida, semConexao, sair, irParaHome]);
  const aoVoltarDoAparelho = useCallback(() => {
    if (!emPartida) { sair(); return; }
    if (semConexao && !abandonando) { irParaHome(); return; }
    // O `popstate` já consumiu a entrada da Mesa no histórico: ela é reposta (como nas outras modalidades).
    window.history.pushState({ king: "mesa" }, "");
    if (!abandonando) setSaidaAberta((v) => !v);
  }, [emPartida, semConexao, abandonando, sair, irParaHome]);
  // QUEM LEVA À HOME É A CONFIRMAÇÃO DO SERVIDOR, mesmo depois do prazo da tela.
  useEffect(() => { if (g.saiuDeVez) onSair(); }, [g.saiuDeVez, onSair]);
  // A partida acabou com a pergunta aberta: ela não reaparece sozinha numa partida seguinte.
  useEffect(() => { if (!emPartida) setSaidaAberta(false); }, [emPartida]);
  const painelDeSaida = perguntando && (
    <SaidaDaSala
      anfitriao={g.souAnfitriao}
      onFicar={ficar}
      onAusentar={irParaHome}
      onAbandonar={async () => {
        setAbandonando(true);
        try { return await abandonarSala(); } finally { setAbandonando(false); }
      }}
    />
  );

  // A ENTRADA QUE FALHOU VOLTA PARA O PAINEL. Sala cheia, encerrada ou inexistente: em vez de um
  // lobby vazio dizendo "Sem conexão", a pessoa volta para a Home com o painel aberto, o apelido e o
  // código mantidos e o motivo escrito — corrige o código ou tenta de novo, sem redigitar nada.
  // Só a ENTRADA (nunca chegou a ter sala): queda no meio do lobby continua tratada lá.
  // NÃO passa por `sairDaSala`: ele esquece a recuperação, que vale para TODAS as abas — o
  // anfitrião que toca o próprio link no mesmo celular (4004) perderia o "Voltar para a minha
  // sala" da partida de verdade. Entrada que falhou não abriu sessão: não há o que fechar.
  // CRIAR também volta (hotfix do vc1): antes, a falha deixava um lobby vazio com "Sem conexão" e
  // só o Sair; agora a pessoa lê o motivo no painel e toca "Criar sala" de novo, com o apelido mantido.
  // VOLTAR também (30/11/2026): a pessoa lê por que não deu. A credencial só some se a sala acabou.
  const falhou = !g.sala && g.conexao === "erro" && !!g.erro;
  useEffect(() => {
    if (!falhou) return;
    if (entrada.tipo === "entrar") onSair({ codigo: entrada.codigo, nick: entrada.nick, aviso: g.erro ?? undefined });
    // A PARTIDA NA CONTA RECUSADA (08/12/2026): a frase curta fica junto do "Jogar agora", sem abrir o painel dos
    // amigos — o caminho de sempre é jogar neste aparelho.
    else if (entrada.tipo === "criar" && entrada.solo) onSair({ avisoDoSolo: g.erro ?? undefined });
    else if (entrada.tipo === "criar") onSair({ nick: entrada.nick, aviso: g.erro ?? undefined });
    // Credencial vencida com a partida talvez viva: o painel abre com o código preenchido, e entrar é da pessoa.
    else onSair({ codigo: g.codigoDaVolta ?? undefined, aviso: g.erro ?? undefined });
  }, [falhou, entrada, g.erro, g.codigoDaVolta, onSair]);
  // Vale também enquanto a mesa de uma partida em curso não chegou (quem entra pelo código no meio dela).
  useBotaoVoltar(g.screen === "mesa" || !!emPartida, aoVoltarDoAparelho);

  // ENTROU COM A PARTIDA EM CURSO e a mesa ainda não chegou (30/11/2026): o servidor só a manda na próxima
  // jogada. Aqui aparecia a sala de espera, com um "Estou pronto" que não servia para nada.
  if (!g.game && g.sala?.status === "playing") {
    return (
      <>
        <div className="home">
          <div className="kw">KING</div>
          <p className="tg" role="status">
            {semConexao || g.conexao === "erro" ? "A conexão com a partida terminou. Toque em Sair e depois em Voltar à sala."
              : g.conexao === "reconectando" ? "Reconectando à partida…"
              : "Entrando na partida… A mesa aparece na próxima jogada."}
          </p>
          <button className="btn violet" onClick={() => { sfxTap(); pedirSaida(); }}>Sair</button>
        </div>
        {painelDeSaida}
      </>
    );
  }

  if (g.screen !== "mesa" || !g.game) {
    return (
      <Sala
        sala={g.sala}
        conexao={g.conexao}
        erro={g.erro}
        eu={g.humanSeat}
        souAnfitriao={g.souAnfitriao}
        onPronto={g.definirPronto}
        onAdicionarBot={g.adicionarBot}
        onRemoverBot={g.removerBot}
        onEscolherMesa={g.definirTemaDaMesa}
        onEscolherAvatar={g.definirAvatar}
        recusa={g.recusa}
        onSair={sair}
        onOpenAudio={onOpenAudio}
      />
    );
  }

  const mp: MesaMultiplayer = {
    eu: g.game.humanSeat,
    sala: g.sala,
    conexao: g.conexao,
    relogio: g.relogio,
    prontos: g.prontos,
    recusa: g.recusa,
    emVoo: g.game.cartaEmVoo(),
    aguardando: g.game.aguardandoServidor(),
    pediProximaMao: g.game.pediProximaMao(),
    mensagens: g.mensagens,
    onEnviarMensagem: g.enviarMensagem,
    onCancelarProximaMao: g.cancelarProximaMao,
    // O id que o SERVIDOR deu a esta partida, e o leitor só-leitura: é o que o Placar Final usa
    // para perguntar ao banco quanto ela rendeu. O leitor é o mesmo objeto a cada render.
    matchId: g.game.matchId,
    progresso: leitorDeProgressoConfigurado(),
  };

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
      onHome={pedirSaida}
      // No multiplayer não existe "nova partida" local: a saída é sempre sair da sala.
      onRestart={pedirSaida}
      onOpenAudio={onOpenAudio}
      suspender={g.suspender}
      mp={mp}
    />
    <AvisoDaMesaFlutuante aviso={g.avisoDaMesa} naMesa />
    {painelDeSaida}
    </>
  );
}
