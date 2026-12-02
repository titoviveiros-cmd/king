import { useEffect, useRef, useState } from "react";
import type { LeituraDaPartida } from "../game/leituraDaPartida.js";
import { ehPlacarDoRei, leituraDoPlacarDoRei } from "../game/placarDoRei.js";
import {
  contractTitle, penaltyTextLong, trumpLabel, earlyEndText, unitsText, fmtSigned, ordinal,
} from "./contractText.js";
import {
  BalaoSocial, BotaoSocial, ConsensoDaProximaMao, reacoesDaMesa, type MesaMultiplayer,
} from "./MesaOnline.js";
import { InsigniaEmLinha, etiquetaDoAvatar } from "./Insignia.js";

/**
 * PLACAR ENTRE-MÃOS — o que aconteceu na mão que acabou, quanto cada um somou,
 * como ficou a classificação e qual é o próximo contrato.
 * Todos os números vêm de `game.summary()` (autoridade do motor); aqui só se formata.
 * Na 10ª mão a mesma tela vira o placar final da partida.
 */
export function Placar({
  game, onAdvance, onHome, onRestart, mp,
}: {
  game: LeituraDaPartida;
  onAdvance: () => void;
  onHome: () => void;
  onRestart: () => void;
  /** Presente só no multiplayer: "Continuar" vira voto e o Placar mostra quem já confirmou. */
  mp?: MesaMultiplayer;
}) {
  // SOLO, MÃO DO REI: "Próxima mão" nasce desabilitado e só responde depois da leitura mínima.
  // Online quem segura é o servidor — o voto "Estou pronto" continua livre (ver placarDoRei.ts).
  const segurando = useLeituraMinima(!mp && ehPlacarDoRei(game), leituraDoPlacarDoRei());
  const proxima = useRef<HTMLButtonElement>(null);
  // O `autoFocus` não pega num botão desabilitado: quando ele libera, o foco vem para ele, e o
  // Enter volta a funcionar como em qualquer outra mão.
  const segurou = useRef(segurando);
  useEffect(() => {
    if (segurando) { segurou.current = true; return; }
    if (segurou.current) proxima.current?.focus();
  }, [segurando]);

  const s = game.summary();
  if (!s) return null;

  const { breakdown: bd, contract } = s;
  const rows = s.rankAfter;
  const posBefore = new Map(s.rankBefore.map((r) => [r.seat, r.position]));
  const champions = rows.filter((r) => r.position === 1);

  return (
    <div className="ov placarov">
      <div className="placar">
        <header className="pl-head">
          <div className="pl-eyebrow">
            {s.finished
              ? "Partida encerrada · 10 mãos"
              : `Mão ${s.handNumber} de 10 · ${contract.isPositive ? "Fase positiva" : "Fase negativa"}`}
          </div>
          <h2 className="pl-title">
            {s.finished
              ? (champions.length > 1
                  ? `🏆 Empate: ${champions.map((c) => c.player).join(" e ")}`
                  : `🏆 ${champions[0].player} venceu!`)
              : contractTitle(contract.kind)}
          </h2>
          <div className="pl-meta">
            {s.finished && <span className="pl-tag">Última mão: {contractTitle(contract.kind)}</span>}
            <span className="pl-tag">{penaltyTextLong(contract.kind)}</span>
            {s.trump && (
              <span className="pl-tag turq">
                Trunfo {trumpLabel(s.trump)}
                {s.chooser !== null && ` · ${game.players()[s.chooser]}`}
              </span>
            )}
            <span className="pl-tag">{bd.tricksPlayed} vazas jogadas</span>
            {s.earlyEnd && <span className="pl-tag early">{earlyEndText(contract.kind, bd.tricksPlayed)}</span>}
          </div>
        </header>

        <div className="pl-legend">
          <span /><span /><span />
          <span>Jogador</span>
          <span className="rt">Nesta mão</span>
          <span className="rt">Total</span>
        </div>

        <div className="pl-rows">
          {rows.map((r) => {
            const b = bd.rows[r.seat];
            const move = (posBefore.get(r.seat) ?? r.position) - r.position;
            return (
              <div key={r.seat} className={`pl-row${r.seat === game.humanSeat ? " you" : ""}${r.position === 1 ? " lead" : ""}`}>
                <span className="pl-pos">{ordinal(r.position)}{r.tied && <i>=</i>}</span>
                <span className={`pl-mov ${move > 0 ? "up" : move < 0 ? "down" : "flat"}`}>
                  {move > 0 ? `▲${move}` : move < 0 ? `▼${-move}` : "–"}
                </span>
                {/* O BICHO, não a inicial. Este placar mostrava "T", "V", "R", "R" — a mesa
                    inteira de animais virava um placar de letras a cada fim de mão. */}
                <InsigniaEmLinha
                  seat={r.seat}
                  avatar={etiquetaDoAvatar(game, mp?.sala?.seats, r.seat)}
                  nome={r.player}
                  classe="pl-av"
                />
                <span className="pl-name">
                  {r.player}
                  <i className="pl-detail">{detail(b.units, bd, contract.isPositive)}</i>
                  {/* O BALÃO MORA AQUI, na célula do nome — e não solto na linha.
                      Solto, ele era o SÉTIMO filho de um grid de seis trilhas: caía numa linha
                      implícita, na primeira coluna, com ~30px, e "Essa doeu" virava reticências.
                      Absoluto direto na linha resolvia o recorte e criava outro problema: um
                      elemento absoluto dentro de um grid com `align-items:center` tem a altura
                      resolvida pelo alinhamento, e o Chromium a espremia a zero (medido:
                      `clientHeight` 8 para um conteúdo de 20). Dentro da célula do nome não há
                      grid nenhum — é uma caixa comum, e uma caixa comum se comporta. */}
                  {mp && <BalaoSocial mensagem={mp.mensagens[r.seat]} />}
                </span>
                <span className={`pl-delta ${deltaClass(b.points)}`}>{fmtSigned(b.points)}</span>
                <span className="pl-total">{fmtSigned(r.score)}</span>
              </div>
            );
          })}
        </div>

        <footer className="pl-foot">
          {s.nextContract ? (
            <div className="pl-next">
              <b>A seguir · Mão {s.nextContract.hand}</b>
              <span>
                {contractTitle(s.nextContract.kind)}{"\u00a0· "}{inseparavel(penaltyTextLong(s.nextContract.kind))}
                {s.nextTrumpChooser !== null && `\u00a0· ${inseparavel(`trunfo com ${game.players()[s.nextTrumpChooser]}`)}`}
              </span>
            </div>
          ) : (
            <div className="pl-next">
              <b>Fim de partida</b>
              <span>Soma dos saldos = 0 (checksum do KING)</span>
            </div>
          )}
          {/* MENSAGENS RÁPIDAS TAMBÉM AQUI.
              Entre as mãos existe a única pausa do KING: todo mundo parado, olhando a mesma tela
              ao mesmo tempo. Era o melhor momento para dizer algo e o único em que não dava, porque
              o Placar cobre a Mesa e levava o botão junto.

              É o MESMO componente da Mesa, com o mesmo catálogo fechado, a mesma etiqueta viajando,
              a mesma validação e o mesmo anti-spam do servidor. Só o ponto de ancoragem muda, e os
              seis atalhos são outros: no intervalo ninguém comenta a jogada que passou, comenta o
              resultado da mão e o que vem pela frente. */}
          {mp && !s.finished && (
            <BotaoSocial status="placar" variante="placar" onEnviar={mp.onEnviarMensagem} reacoes={reacoesDaMesa(mp, game.handNumber())} />
          )}

          <div className="pl-actions">
            {s.finished ? (
              <>
                <button className="btn violet" onClick={onHome}>Home</button>
                {mp
                  ? <button className="btn gold" autoFocus onClick={onHome}>Sair da sala</button>
                  : <button className="btn gold" autoFocus onClick={onRestart}>Nova partida</button>}
              </>
            ) : mp ? (
              <>
                {/* SAIR TAMBÉM NO PLACAR (02/12/2026). O Placar cobre a Mesa, e com ela o "Sair" do topo:
                    na pausa entre mãos, só o VOLTAR do aparelho chegava às opções de saída. Este botão
                    abre a MESMA pergunta (continuar, ausentar-me, abandonar): não sai direto, não marca
                    pronto e não mexe no relógio nem no placar — os outros seguem normalmente. */}
                <button className="btn ghost pl-sair" onClick={onHome}>Sair</button>
                <ConsensoDaProximaMao
                  game={game}
                  mp={mp}
                  players={game.players()}
                  onAdvance={onAdvance}
                  onCancelar={mp.onCancelarProximaMao}
                />
              </>
            ) : (
              <button
                ref={proxima}
                data-enter=""
                className="btn gold"
                autoFocus
                onClick={onAdvance}
                disabled={segurando}
                // Estilo em linha, e não no theme.css: só a opacidade muda, nada de geometria —
                // o rodapé não pode mudar de tamanho quando o botão libera.
                style={segurando ? ESPERANDO_A_LEITURA : undefined}
              >
                Próxima mão ▸
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}

/** Botão segurado pela leitura mínima: visivelmente em espera, mesma caixa. */
const ESPERANDO_A_LEITURA = { opacity: 0.55, cursor: "default" } as const;

/**
 * `true` durante os primeiros `ms` em que `ativa` vale — contados da montagem do Placar, que é
 * quando ele entra na tela (depois da pausa do King). Remontar (girar o aparelho) só pode esticar a
 * espera, nunca encurtá-la; e a guarda do hook do solo (`podeAvancarDoPlacar`) é a autoridade.
 */
function useLeituraMinima(ativa: boolean, ms: number): boolean {
  const [segurando, setSegurando] = useState(ativa);
  useEffect(() => {
    if (!ativa) { setSegurando(false); return; }
    setSegurando(true);
    const id = window.setTimeout(() => setSegurando(false), ms);
    return () => window.clearTimeout(id);
  }, [ativa, ms]);
  return segurando;
}

/**
 * Mantém uma expressão curta numa linha só ("+25 por vaza", "trunfo com Valete Folgado"): quando o
 * próximo contrato quebra, quebra entre as partes, depois do "·", e não no meio delas.
 */
const inseparavel = (t: string): string => t.replace(/ /g, "\u00a0");

/** "2 damas · 5 vazas" — nas mãos em que unidade ≠ vaza, mostra as duas informações. */
/**
 * O que cada jogador capturou. Mostra **só o que pontua**.
 *
 * Em "Não pegar Q", quantas vazas alguém levou é irrelevante — vaza sem Dama não custa nada,
 * e informar isso só concorre com o número que importa. O mesmo vale para Copas, Reis/Valetes,
 * K de Copas e as duas últimas. Nos contratos em que a **vaza é a própria unidade** (não pegar
 * Vazas e as positivas), ela continua sendo o dado principal.
 */
function detail(units: number, bd: { unit: string; unitPlural: string }, isPositive: boolean): string {
  if (units === 0) return isPositive ? "nenhuma vaza" : "escapou";
  return unitsText(units, bd.unit, bd.unitPlural);
}

const deltaClass = (n: number) => (n < 0 ? "neg" : n > 0 ? "pos" : "zero");
