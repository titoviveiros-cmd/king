// A MESA DE UMA PARTIDA DO TORNEIO ONLINE — a Mesa multiplayer de sempre, numa KingRoom aberta
// pelo servidor do torneio só para quem senta nela.
//
// Diferenças em relação à sala privada, todas de apresentação:
//   • não há lobby da sala: enquanto os humanos da mesa chegam, aparece "aguardando a mesa";
//   • a credencial desta mesa NÃO vai para o "Voltar à sala" da Home (a volta é pelo
//     torneio, com a conta);
//   • "Início" e o fim da partida levam de volta à CHAVE, e não à Home;
//   • o "🏆 Chave" do topo CONSULTA a chave sem sair: só repassa o toque a quem a desenha
//     (`onConsultarChave`, do ModoTorneioOnline). Este arquivo não importa a chave — o painel é
//     montado AO LADO desta Mesa, que segue de pé, na mesma sala e com o mesmo relógio.
import { useCallback, useEffect, useMemo, useRef } from "react";
import { useKingOnline } from "../../game/useKingOnline.js";
import { Mesa, type MesaMultiplayer } from "../../ui/Mesa.js";
import { useBotaoVoltar } from "../../ui/useBotaoVoltar.js";
import { abridorColyseus } from "../../net/clienteKing.js";
import { servidorConfigurado } from "../../net/servidor.js";
import { sfxTap } from "../../audio/sounds.js";
import { provedorDoTorneio } from "./sessao.js";

export function MesaDoTorneioOnline({
  codigo, nick, avatar, titulo, onVoltarAChave, onOpenAudio, onConsultarChave, consultaAberta = false, onFecharConsulta,
  onPedirSaida, saidaAberta = false, onFecharSaida,
}: {
  codigo: string;
  nick: string;
  avatar: string;
  titulo: string;
  onVoltarAChave: () => void;
  onOpenAudio: () => void;
  /** Abre a consulta à chave POR CIMA da partida. Nunca sai da sala. */
  onConsultarChave?: () => void;
  /** A consulta está aberta agora: o VOLTAR do aparelho a fecha em vez de sair da mesa. */
  consultaAberta?: boolean;
  onFecharConsulta?: () => void;
  /**
   * O "Sair" no MEIO da partida (27/11/2026) abre o painel de 3 opções do torneio online (continuar,
   * ausentar-me, abandonar) — quem o desenha é o ModoTorneioOnline. Com a partida encerrada (Placar
   * Final), o "Início" volta à chave direto, como sempre.
   */
  onPedirSaida?: () => void;
  /** A pergunta de saída está aberta agora: o VOLTAR do aparelho a FECHA (como o Escape) e fica na mesa. */
  saidaAberta?: boolean;
  onFecharSaida?: () => void;
}) {
  const abridor = useMemo(() => {
    const s = servidorConfigurado();
    return s.ok ? abridorColyseus(s.url, provedorDoTorneio()) : undefined;
  }, []);
  const g = useKingOnline(abridor, { guardarRecuperacao: false });
  const disparado = useRef(false);
  const { entrarNaSala, sairDaSala } = g;
  useEffect(() => {
    if (disparado.current) return;
    disparado.current = true;
    entrarNaSala(codigo, nick, avatar);
  }, [codigo, nick, avatar, entrarNaSala]);

  const voltar = useCallback(() => { sairDaSala(); onVoltarAChave(); }, [sairDaSala, onVoltarAChave]);
  // O VOLTAR do aparelho com a consulta à chave aberta FECHA A CONSULTA — não sai da mesa. O
  // `popstate` já consumiu a entrada da Mesa no histórico: ela é reposta, para o próximo VOLTAR
  // continuar valendo para a Mesa (e a limpeza do `useBotaoVoltar` seguir achando a dela).
  const aoVoltarDoAparelho = useCallback(() => {
    // O 2º VOLTAR com a pergunta aberta FECHA a pergunta e preserva a partida (02/12/2026), como o
    // Escape e como na sala com amigos. Nunca abandona: abandonar exige os dois toques confirmados.
    if (saidaAberta && onFecharSaida) {
      window.history.pushState({ king: "mesa" }, "");
      onFecharSaida();
      return;
    }
    if (consultaAberta && onFecharConsulta) {
      window.history.pushState({ king: "mesa" }, "");
      onFecharConsulta();
      return;
    }
    if (onPedirSaida && g.game?.phase() !== "matchEnd") {
      window.history.pushState({ king: "mesa" }, "");
      onPedirSaida();
      return;
    }
    voltar();
  }, [saidaAberta, onFecharSaida, consultaAberta, onFecharConsulta, onPedirSaida, voltar, g.game]);
  useBotaoVoltar(g.screen === "mesa", aoVoltarDoAparelho);

  if (g.screen !== "mesa" || !g.game) {
    const falhou = g.conexao === "erro" && !!g.erro;
    return (
      <div className="tn tno">
        <header className="tn-topo">
          <button className="tn-voltar" onClick={() => { sfxTap(); voltar(); }}>← Chave</button>
          <span className="tn-marca">{titulo}</span>
        </header>
        <main className="tn-corpo" aria-label={titulo}>
          {falhou ? (
            <>
              <p className="tn-aviso" role="alert">{g.erro}</p>
              <div className="tn-acoes"><button className="btn gold" onClick={() => { sfxTap(); voltar(); }}>Voltar à chave</button></div>
            </>
          ) : (
            <>
              <h1 className="tn-h1">{titulo}</h1>
              <p className="tn-sub" role="status">
                {g.conexao === "conectando" ? "Entrando na mesa…" : "Aguardando os outros jogadores desta mesa. A partida começa quando todos chegarem — ou em até um minuto, com o servidor jogando por quem faltar."}
              </p>
            </>
          )}
        </main>
      </div>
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
    matchId: g.game.matchId,
    // Partida de torneio não gera XP: o Placar Final não pergunta ao banco quanto ela rendeu.
    progresso: null,
  };

  return (
    <Mesa
      game={g.game}
      reviewing={g.reviewing}
      shake={g.shake}
      castigo={g.castigo}
      onPlay={g.playCard}
      onChooseTrump={g.chooseTrump}
      onAdvance={g.advanceHand}
      onHome={onPedirSaida && g.game.phase() !== "matchEnd" ? onPedirSaida : voltar}
      onRestart={voltar}
      onOpenAudio={onOpenAudio}
      suspender={g.suspender}
      mp={mp}
      onConsultarChave={onConsultarChave}
    />
  );
}
