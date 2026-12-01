// CROMO DO MULTIPLAYER — o pouco que a Mesa precisa mostrar A MAIS quando há gente do outro lado.
//
// Tudo aqui é ADITIVO: no modo local a prop `mp` não existe e nenhum destes componentes é
// montado. A Mesa, o leque, o HUD, o Placar e o Placar Final continuam exatamente como foram
// aprovados — a integração adapta DADOS, não redesenha o produto.
//
// São quatro informações que só existem online, e nenhuma delas é opcional para quem joga:
//   1. quanto tempo resta para a decisão (o relógio é do servidor);
//   2. que a conexão caiu e está voltando;
//   3. que o servidor está jogando por alguém que se ausentou;
//   4. quem já confirmou a próxima mão.
//
// A quinta é social e não é informação de jogo: as mensagens rápidas entre os quatro.
import { useEffect, useRef, useState } from "react";
import type { Seat } from "@king/engine";
import { deveAlertar, lerRelogio } from "./relogio.js";
import { sfxTap, sfxSocial, sfxTempoAcabando } from "../audio/sounds.js";
import {
  atalhosDe, COROA, fraseDe, porCategoria, reacaoDe, REACOES_LIVRES, REACOES_SOCIAIS, ROTULO_DA_CATEGORIA, type MomentoSocial,
} from "./social.js";
import type { AssentoLido, EstadoDaSalaLido } from "../net/clienteKing.js";
import type { EstadoDaConexao, RelogioRecebido } from "../game/useKingOnline.js";
import { agoraMonotonico } from "../game/monotonico.js";
import type { LeituraDaPartida } from "../game/leituraDaPartida.js";
import type { LeitorDeProgresso } from "../auth/progresso.js";
import { InsigniaEmLinha, etiquetaDoAvatar } from "./Insignia.js";

/** O contexto multiplayer que a Mesa e o Placar recebem. Ausente = modo local. */
export interface MesaMultiplayer {
  eu: Seat;
  sala: EstadoDaSalaLido | null;
  conexao: EstadoDaConexao;
  relogio: RelogioRecebido | null;
  /** Assentos que já pediram a próxima mão (último `READY_STATE`). */
  prontos: Seat[];
  recusa: { mensagem: string; nonce: number } | null;
  /** `cardId` da carta aguardando confirmação do servidor. */
  emVoo: string | null;
  /** Há intenção em voo: o leque não aceita um segundo toque. */
  aguardando: boolean;
  pediProximaMao: boolean;
  /** Mensagem social em cartaz por assento. Efêmera: não é estado de jogo, não sobrevive à queda. */
  mensagens: Partial<Record<Seat, { id: string; nonce: number }>>;
  onEnviarMensagem: (id: string) => void;
  /** Desfaz o pedido da próxima mão. O servidor continua sendo quem decide. */
  onCancelarProximaMao: () => void;
  /**
   * O `matchId` AUTORITATIVO da partida corrente, como chegou na última `STATE_UPDATE`. É por ele
   * que o fim da partida pergunta ao banco quanto XP ela rendeu. Só existe no multiplayer: o modo
   * local não persiste nada, e por isso não mostra XP nenhum.
   */
  matchId?: string;
  /** Leitor SÓ-LEITURA do progresso. `null`/ausente = publicação sem identidade: sem bloco de XP. */
  progresso?: LeitorDeProgresso | null;
}

/**
 * "O servidor está jogando por este assento agora."
 *
 * Linguagem deliberadamente NÃO punitiva: quem caiu não fez nada de errado, e o objetivo é só
 * explicar por que aquele lugar agiu sem ninguém tocar em nada.
 */
export function SeloDeAssistencia({ assento }: { assento?: AssentoLido }) {
  if (!assento?.assisted) return null;
  return <span className="assist" title="O servidor está jogando por este assento">Assistência</span>;
}

/**
 * Selo de BOT. Enquanto o bot se chamava "BOT NORMAL" o próprio nome já avisava; com nome
 * próprio, o aviso passa a ser este. Ninguém deve descobrir que jogou contra a máquina depois
 * da partida.
 */
export function SeloDeBot({ assento }: { assento?: AssentoLido }) {
  if (!assento?.bot) return null;
  return <span className="robo" title="Jogador controlado pelo servidor">Bot</span>;
}

/**
 * Relógio da decisão. O servidor manda `restanteMs` no início e a cada mudança de fase; entre as
 * mensagens o cliente conta sozinho. Nunca há contador local próprio — dessincronizaria. E o
 * prazo continua sendo do servidor: quem age por estouro é ele, não esta tela.
 *
 * Só aparece em PLAY e TRUMP. O prazo do READY é assunto do Placar, que já mostra o consenso.
 *
 * ESTADO CRÍTICO — últimos 10 segundos. O aviso NÃO depende de um sentido só:
 *   cor   (vermelho + pulso discreto)
 *   TEXTO ("Seu tempo está acabando") — quem não distingue a cor, lê
 *   som   (uma vez, na virada 11 → 10) — quem não olha a tela, ouve
 * O som respeita o toggle de efeitos automaticamente, porque `audio.tone` sai cedo quando eles
 * estão desligados. Quem joga sem áudio continua tendo cor e texto.
 */
export function ChipDoRelogio({ relogio, eu }: { relogio: RelogioRecebido | null; eu: Seat }) {
  const leitura = lerRelogio(relogio, eu, agoraMonotonico());
  const jaAvisado = useRef(0);

  useEffect(() => {
    if (!deveAlertar(leitura, jaAvisado.current)) return;
    jaAvisado.current = leitura!.prazoEm;
    sfxTempoAcabando();
  });

  if (!leitura?.visivel) return null;
  const critico = leitura.estado === "critico";
  return (
    <div
      className={`mprelogio ${leitura.estado}${leitura.meu ? " meu" : ""}`}
      role="timer"
      aria-live={critico && leitura.meu ? "assertive" : "off"}
    >
      <b>{leitura.segundos}s</b>
      {critico && leitura.meu && <i>Seu tempo está acabando</i>}
    </div>
  );
}

const TEXTO_DA_CONEXAO: Partial<Record<EstadoDaConexao, string>> = {
  reconectando: "Reconectando…",
  encerrada: "A sala foi encerrada.",
  erro: "Sem conexão com o servidor.",
};

/** Faixa fina no alto. Só existe quando algo está errado — em jogo normal não ocupa nada. */
export function FaixaDaConexao({ conexao, codigo }: { conexao: EstadoDaConexao; codigo: string }) {
  const texto = TEXTO_DA_CONEXAO[conexao];
  if (!texto) return null;
  return (
    <div className={`mpconexao ${conexao}`} role="status">
      {texto}
      {codigo && conexao === "reconectando" && <b> Sala {codigo}</b>}
    </div>
  );
}

/**
 * O servidor recusou a intenção. A carta nunca chegou a sair da mão, então não há nada a desfazer
 * visualmente — falta só dizer por quê, com a mensagem curta que o próprio servidor mandou.
 */
export function AvisoDeRecusa({ recusa }: { recusa: { mensagem: string; nonce: number } | null }) {
  if (!recusa) return null;
  return <div className="mprecusa" key={recusa.nonce} role="alert">{recusa.mensagem}</div>;
}

/**
 * O "Continuar" do Placar no multiplayer.
 *
 * A mão só vira com os QUATRO — e ainda assim só depois do piso de leitura de 8s (10,7s da vaza
 * do K♥ na mão do Rei), que é do servidor. Sem isto o jogador ficaria olhando uma tela parada sem saber se travou ou se está
 * esperando alguém. O Placar continua sendo Placar: resultado, ranking e próximo contrato
 * permanecem intactos; isto entra apenas no lugar do botão.
 */
export function ConsensoDaProximaMao({
  game, mp, players, onAdvance, onCancelar,
}: {
  /** Só para resolver identidade — o consenso em si é todo do servidor. */
  game: LeituraDaPartida;
  mp: MesaMultiplayer;
  players: string[];
  onAdvance: () => void;
  /** Desfaz o pedido. Ausente = sem volta (modo local não tem consenso). */
  onCancelar?: () => void;
}) {
  const assentos = mp.sala?.seats ?? [];
  const faltam = players
    .map((nome, s) => ({ nome, s: s as Seat }))
    .filter(({ s }) => !mp.prontos.includes(s));

  const pronto = mp.pediProximaMao;
  /** Já não dá para voltar atrás: os quatro confirmaram e a mão vai começar. */
  const travado = faltam.length === 0;
  const legenda = !pronto
    ? "quando quiser seguir"
    : travado
      ? "começando…"
      : faltam.length === 1
        ? `aguardando ${faltam[0].nome}\u00a0· toque\u00a0para\u00a0desfazer`
        : `aguardando ${faltam.length} jogadores\u00a0· toque\u00a0para\u00a0desfazer`;

  return (
    <div className="pl-consenso">
      <div className="pl-prontos" aria-label="Quem já confirmou a próxima mão">
        {players.map((nome, i) => {
          const s = i as Seat;
          const ok = mp.prontos.includes(s);
          const ausente = assentos[i] && !assentos[i].connected;
          return (
            <span
              key={i}
              className={`pl-pronto s${i}${ok ? " ok" : ""}${ausente ? " ausente" : ""}`}
              title={`${nome}${ok ? " · pronto" : " · aguardando"}`}
            >
              {/* O mesmo bicho da mesa. Aqui a lista serve para procurar UMA pessoa
                  específica ("falta o Sapo"), e procurar por inicial não funciona quando
                  dois nomes começam com a mesma letra. */}
              <InsigniaEmLinha
                seat={s}
                avatar={etiquetaDoAvatar(game, assentos, s)}
                nome={nome}
                classe="pl-pronto-av"
              />
            </span>
          );
        })}
      </div>
      {/* UM BOTÃO SÓ, E A MESMA CAIXA NOS DOIS ESTADOS.
          Eram dois botões diferentes trocando de lugar: um `btn gold` de uma linha quando não
          pronto, um `pl-desfazer` de duas linhas quando pronto. Cada toque trocava um elemento
          por outro de altura e largura diferentes, o rodapé mudava de tamanho, o `.placar` (que é
          `overflow:auto`) passava a caber ou não caber, e nascia uma barra de rolagem no meio da
          interação. Quem tocasse duas vezes via a tela inteira se reorganizar embaixo do dedo.

          Agora é o MESMO botão com a mesma geometria: duas linhas sempre, largura fixa, a segunda
          linha reticenciada quando o texto é maior. O que muda entre os estados é a cor, o texto e
          o que o clique faz — nada que ocupe espaço. Alternar não pode mexer no layout.

          A reversibilidade continua sendo do SERVIDOR: marcar envia `ready:true`, desmarcar envia
          `ready:false`, e a lista de prontos que os quatro veem vem do `READY_STATE` dele. */}
      <button
        data-enter={pronto ? undefined : ""}
        className={`btn ${pronto ? "ghost" : "gold"} pl-toggle${pronto ? " on" : ""}`}
        autoFocus={!pronto}
        onClick={pronto ? onCancelar : onAdvance}
        disabled={pronto && (!onCancelar || travado)}
        aria-pressed={pronto}
        aria-label={pronto ? "Desfazer o pedido da próxima mão" : "Confirmar a próxima mão"}
      >
        <b>{pronto ? "✓ Pronto" : "Estou pronto"}</b>
        <i>{legenda}</i>
      </button>
    </div>
  );
}

// ══════════════════════ SOCIAL ══════════════════════

/**
 * O balão de quem falou. Fica ao lado do avatar do REMETENTE, e não num painel central: numa
 * mesa de quatro, "quem disse" é metade da graça.
 *
 * `key={nonce}` de propósito — repetir a mesma frase remonta o elemento e a animação toca de
 * novo. Sem isso, mandar "Boa!" duas vezes seguidas pareceria um clique perdido.
 */
export function BalaoSocial({ mensagem }: { mensagem?: { id: string; nonce: number } }) {
  const frase = fraseDe(mensagem?.id);
  if (!frase) return null;
  // AS REAÇÕES usam o MESMO balão, no MESMO lugar (ao lado de quem mandou) e pelo MESMO tempo — só
  // ganham o emoji grande, a cor de cada uma e a entrada com estouro. Nenhum segundo canal, nenhuma
  // tela à parte, nada no meio da mesa: quem está jogando não perde carta de vista.
  const r = reacaoDe(frase.id);
  if (!r) return <span key={mensagem!.nonce} className="balao" role="status">{frase.texto}</span>;
  return (
    <span key={mensagem!.nonce} className={`balao reacao r-${r.id}${r.id === COROA.id ? " coroa" : ""}`} role="status" aria-label={r.texto}>
      <i className="rc-emoji" aria-hidden>{r.emoji}</i><span className="rc-txt" aria-hidden>{r.curto}</span>
    </span>
  );
}

/**
 * AS REAÇÕES NESTE APARELHO: as que o servidor liberou para o MEU assento (as de nível) e as livres.
 * A `chave` é a mão corrente desta sala — o servidor aceita cada reação uma vez por mão, e o botão se
 * apaga depois de usado para ninguém tocar à toa. Quem decide continua sendo o servidor.
 *
 * Servidor da Entrega B (sem o campo `reacoes`): só a coroa, se ele a liberou — as livres ele não
 * conhece e recusaria.
 */
export function reacoesDaMesa(mp: MesaMultiplayer, mao: number): { chave: string; liberadas: readonly string[] } | undefined {
  const a = mp.sala?.seats[mp.eu];
  if (!mp.sala || !a) return undefined;
  const deNivel: readonly string[] = a.reacoes ?? (a.coroa ? [COROA.id] : []);
  const livres = a.reacoes !== undefined ? REACOES_LIVRES : [];
  const liberadas = REACOES_SOCIAIS.map((r) => r.id).filter((id) => livres.includes(id) || deNivel.includes(id));
  if (liberadas.length === 0) return undefined;
  return { chave: `${mp.sala.roomCode}:${mao}`, liberadas };
}

/** As reações que ESTE aparelho já mandou na mão corrente. Fora do React: Mesa e Placar dividem. */
let reacoesUsadas: { chave: string; ids: Set<string> } = { chave: "", ids: new Set() };
const usadasNa = (chave: string): Set<string> => {
  if (reacoesUsadas.chave !== chave) reacoesUsadas = { chave, ids: new Set() };
  return reacoesUsadas.ids;
};

/**
 * O botão de falar e o painel.
 *
 * Discreto de propósito: fechado, é um botão junto dos controles do topo, e nada mais.
 *
 * Aberto, é MODAL — com véu e tudo. Em landscape de celular não existe canto livre: o leque
 * ocupa a metade de baixo e os cards dos jogadores as bordas. Medido em 852×393, qualquer painel
 * com dezoito frases encosta no leque. Em vez de fingir que cabe, o painel assume que está por
 * cima: escurece a mesa, fecha ao tocar fora e some assim que a frase é escolhida. Ler cartas e
 * escolher frase são coisas que ninguém faz ao mesmo tempo.
 *
 * O que NUNCA cobre carta é o que fica permanente — o botão e os balões.
 *
 * Não existe campo de texto. Não é limitação de implementação: é a decisão de produto.
 */
export function BotaoSocial({ status, onEnviar, variante = "mesa", reacoes }: {
  status: MomentoSocial;
  onEnviar: (id: string) => void;
  /**
   * Onde o botão está morando.
   *
   * O MESMO componente serve a Mesa e o Placar entre-mãos: mesmo catálogo fechado, mesma etiqueta
   * viajando, mesma validação e mesmo anti-spam do servidor. Duplicar isso criaria um segundo
   * sistema social com um segundo conjunto de regras para divergir, que é exatamente o que não
   * se quer. O que muda entre os dois é só ONDE o gatilho se ancora, e isso é CSS.
   */
  variante?: "mesa" | "placar" | "fim";
  /** As reações liberadas para este assento nesta mão (ver `reacoesDaMesa`). */
  reacoes?: { chave: string; liberadas: readonly string[] };
}) {
  const [aberto, setAberto] = useState(false);
  const [tudo, setTudo] = useState(false);

  const mandar = (id: string) => {
    sfxSocial();
    if (reacoes && reacaoDe(id)) usadasNa(reacoes.chave).add(id);
    onEnviar(id);
    setAberto(false);
    setTudo(false);
  };
  const usadas = reacoes ? usadasNa(reacoes.chave) : new Set<string>();

  return (
    <>
      <button
        className={`soc soc-${variante}${aberto ? " on" : ""}`}
        aria-label="Mensagens rápidas"
        aria-expanded={aberto}
        onClick={() => { sfxTap(); setAberto((v) => !v); setTudo(false); }}
      >
        💬
      </button>

      {aberto && <div className="socscrim" onClick={() => setAberto(false)} aria-hidden />}
      {aberto && (
        <div className={`socpanel socpanel-${variante}`} role="dialog" aria-modal="true" aria-label="Mensagens rápidas">
          {/* AS REAÇÕES: uma fileira de emojis grandes no topo — um toque, e cada uma se apaga depois
              de usada na mão. */}
          {reacoes && (
            <div className="socreacoes" role="group" aria-label="Reações">
              {reacoes.liberadas.map((id) => {
                const r = reacaoDe(id);
                if (!r) return null;
                const gasta = usadas.has(id);
                return (
                  <button
                    key={id}
                    className={`socbtn socreacao r-${id}${id === COROA.id ? " soccoroa" : ""}`}
                    disabled={gasta}
                    onClick={() => mandar(id)}
                    aria-label={gasta ? `Reação ${r.nome}: já usada nesta mão` : `Reação ${r.nome}`}
                    title={gasta ? `${r.nome} · já usada nesta mão` : r.nome}
                  >
                    <i aria-hidden>{r.emoji}</i>
                  </button>
                );
              })}
            </div>
          )}
          {tudo ? (
            porCategoria().map(({ categoria, frases }) => (
              <div key={categoria} className="socgrupo">
                <span className="soclb">{ROTULO_DA_CATEGORIA[categoria]}</span>
                <div className="socfrases">
                  {frases.map((f) => (
                    <button key={f.id} className="socbtn" onClick={() => mandar(f.id)}>{f.texto}</button>
                  ))}
                </div>
              </div>
            ))
          ) : (
            <div className="socfrases">
              {atalhosDe(status).map((f) => (
                <button key={f.id} className="socbtn" onClick={() => mandar(f.id)}>{f.texto}</button>
              ))}
            </div>
          )}
          <div className="socpe">
            <button className="socmais" onClick={() => { sfxTap(); setTudo((v) => !v); }}>
              {tudo ? "menos" : "mais mensagens"}
            </button>
            <button className="socmais" onClick={() => { sfxTap(); setAberto(false); }}>fechar</button>
          </div>
        </div>
      )}
    </>
  );
}
