// A EXPERIÊNCIA DO XP (28/11/2026) — "quanto ganhei, quanto evoluí, quanto falta".
//
// Dois desenhos, um só dado (o `ResultadoDoXp`, tirado do crédito OFICIAL — ver game/celebracaoDoXp):
//   • `XpConquistado`  — o bloco do fim de partida: contador +N animado, nível, barra que anda do
//                        ponto de partida até onde a pessoa ficou, e quanto falta para o próximo;
//   • `SubidaDeNivel`  — só quando o nível SUBIU de verdade: coroa, brilho, confetes (os mesmos da
//                        conquista do torneio), o nível novo, os itens que a subida REALMENTE liberou e
//                        o caminho até o próximo. Um só painel, mesmo subindo vários níveis.
//
// Regras de conforto: breve (~1 s de contagem), dispensável (toque, Escape, botão), nunca segura a
// próxima partida; com `prefers-reduced-motion`, sem contagem, sem transição e sem confetes; o som é
// o da coroa, que já respeita a configuração de áudio. Nada de laço contínuo: o contador para sozinho.
import { useEffect, useRef, useState } from "react";
import { sfxCrownLand, sfxTap } from "../audio/sounds.js";
import { desbloqueiosDaSubida, subiuDeNivel, type ResultadoDoXp } from "../game/celebracaoDoXp.js";
import { Confetes } from "../torneio/ConquistaFinal.js";
import { CoroaReal } from "./Royal.js";
import { SeloDaOrigem } from "./Progresso.js";
import { AmostraDoItem, MAX_NA_CELEBRACAO } from "./Cosmeticos.js";
import "./celebracaoDoXp.css";
import { verboFaltar } from "./faltaXp.js";

const movimentoReduzido = (): boolean => {
  try { return globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false; } catch { return false; }
};

/** Contagem de 0 até `alvo` em ~`ms` (para sozinha); sem movimento (ou `parado`), o número final na hora. */
export function useContagem(alvo: number, ms = 900, parado = false): number {
  const [n, setN] = useState(() => (parado || movimentoReduzido() ? alvo : 0));
  useEffect(() => {
    if (parado || movimentoReduzido() || typeof requestAnimationFrame !== "function") { setN(alvo); return; }
    let quadro = 0;
    const inicio = performance.now();
    const passo = (t: number) => {
      const f = Math.min(1, (t - inicio) / ms);
      setN(Math.round(alvo * (1 - (1 - f) ** 3)));
      if (f < 1) quadro = requestAnimationFrame(passo);
    };
    quadro = requestAnimationFrame(passo);
    return () => cancelAnimationFrame(quadro);
  }, [alvo, ms, parado]);
  return n;
}

const pct = (no: number, de: number) => (de > 0 ? Math.max(0, Math.min(100, Math.round((no / de) * 100))) : 0);

/** A frase curta: pela COLOCAÇÃO da partida, nunca confundindo subir de nível com vencer. */
export function fraseDoXp(posicao: number | null): string {
  if (posicao === 1) return "Excelente partida!";
  if (posicao === 2) return "Ótima partida!";
  return "Cada partida conta. Continue evoluindo!";
}

const faltam = (r: ResultadoDoXp) => Math.max(0, r.xpDoNivel - r.xpNoNivel);

/** A barra que anda: de onde a pessoa estava até onde ficou (subiu de nível → começa vazia no nível novo). */
function BarraAnimada({ r, parado }: { r: ResultadoDoXp; parado: boolean }) {
  const destino = pct(r.xpNoNivel, r.xpDoNivel);
  const inicio = subiuDeNivel(r) ? 0 : pct(r.xpNoNivelAntes ?? r.xpNoNivel, r.xpDoNivel);
  const [largura, setLargura] = useState(() => (parado || movimentoReduzido() ? destino : inicio));
  useEffect(() => {
    if (parado || movimentoReduzido()) { setLargura(destino); return; }
    const id = window.setTimeout(() => setLargura(destino), 120);
    return () => window.clearTimeout(id);
  }, [destino, parado]);
  return (
    <span className="xpc-barra" aria-hidden>
      <i className="xpc-barra-antes" style={{ width: `${inicio}%` }} />
      <i className="xpc-barra-agora" style={{ width: `${largura}%` }} />
    </span>
  );
}

/** O BLOCO DO FIM DE PARTIDA: EXPERIÊNCIA CONQUISTADA, +N XP, nível e barra. */
export function XpConquistado({ r, posicao = null, onVerSubida, parado = false }: {
  r: ResultadoDoXp;
  posicao?: number | null;
  /** Subiu de nível: o selo "Nível A → B" reabre o painel da subida. */
  onVerSubida?: () => void;
  /** Já celebrado (recarga, outra aba): o mesmo bloco, sem contagem, barra nem brilho em movimento. */
  parado?: boolean;
}) {
  const n = useContagem(r.xpGanho, undefined, parado);
  const subiu = subiuDeNivel(r);
  return (
    <div
      className={`xpc${subiu ? " xpc-subiu" : ""}${parado ? " xpc-parado" : ""}`}
      role="status"
      aria-label={`Experiência conquistada: ${r.xpGanho} XP. ${subiu ? `Você subiu do nível ${r.nivelAntes} para o nível ${r.nivelDepois}. ` : `Nível ${r.nivelDepois}. `}${verboFaltar(faltam(r), "presente", true)} ${faltam(r)} XP para o nível ${r.nivelDepois + 1}.`}
    >
      <span className="xpc-rotulo" aria-hidden>EXPERIÊNCIA CONQUISTADA</span>
      <b className="xpc-ganho" aria-hidden>+{n} XP</b>
      <span className="xpc-frase" aria-hidden>{fraseDoXp(posicao)}</span>
      <span className="xpc-nivel" aria-hidden>
        {subiu ? (
          <button type="button" className="xpc-selo" onClick={() => { sfxTap(); onVerSubida?.(); }} disabled={!onVerSubida}>
            Nível {r.nivelAntes} → <b>Nível {r.nivelDepois}</b>
          </button>
        ) : <span className="xpc-selo">Nível {r.nivelDepois}{r.atribuicao === "conta" ? " agora" : ""}</span>}
        <BarraAnimada r={r} parado={parado} />
        <span className="xpc-num">{r.xpNoNivel} / {r.xpDoNivel} XP · {verboFaltar(faltam(r))} {faltam(r)}</span>
      </span>
    </div>
  );
}

/**
 * A SUBIDA DE NÍVEL — um painel só (vários níveis de uma vez cabem nele), dispensável por toque,
 * Escape ou botão. `origem` diz de onde veio o XP quando a celebração chega depois (Home).
 */
export function SubidaDeNivel({ r, onFechar, origem }: { r: ResultadoDoXp; onFechar: () => void; origem?: string }) {
  const fechar = useRef(onFechar);
  fechar.current = onFechar;
  const botao = useRef<HTMLButtonElement>(null);
  const [festa] = useState(() => !movimentoReduzido());
  const itens = desbloqueiosDaSubida(r);
  const subiu = subiuDeNivel(r);
  useEffect(() => {
    if (subiu) sfxCrownLand();
    botao.current?.focus();
    const tecla = (ev: KeyboardEvent) => { if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); fechar.current(); } };
    window.addEventListener("keydown", tecla, true);
    return () => window.removeEventListener("keydown", tecla, true);
  }, [subiu]);
  const niveis = r.nivelDepois - r.nivelAntes;
  return (
    <div className="xpc-scrim" onClick={() => { sfxTap(); fechar.current(); }}>
      {festa && subiu && <Confetes />}
      <div className="xpc-painel" role="dialog" aria-modal="true" aria-labelledby="xpc-titulo" onClick={(e) => e.stopPropagation()}>
        {/* A CELEBRAÇÃO REAL (Royal 0.3.0): a coroa de gema violeta no halo, com raios lentos atrás (param com
            movimento reduzido). Só quando o nível SUBIU de verdade, no crédito oficial da conta. */}
        {subiu && <span className="xpc-coroa rl-emblema" aria-hidden><span className="xpc-raios" /><CoroaReal size={64} /></span>}
        <h2 id="xpc-titulo" className="xpc-titulo">{subiu ? (niveis > 1 ? `SUBIU ${niveis} NÍVEIS!` : "SUBIU DE NÍVEL!") : "EXPERIÊNCIA CONQUISTADA"}</h2>
        {subiu && <SeloDaOrigem origem="conta" className="xpc-selo-origem" />}
        {origem && <p className="xpc-origem">{origem}</p>}
        {subiu && (
          <p className="xpc-salto" aria-label={`Do nível ${r.nivelAntes} para o nível ${r.nivelDepois}`}>
            <span>Nível {r.nivelAntes}</span><span aria-hidden> → </span><b>Nível {r.nivelDepois}</b>
          </p>
        )}
        <XpConquistado r={r} />
        {itens.length > 0 && (
          <div className="xpc-itens">
            <b>{itens.length === 1 ? "Item liberado" : "Itens liberados"}</b>
            <ul>
              {itens.slice(-MAX_NA_CELEBRACAO).map((i) => <li key={i.id}><AmostraDoItem id={i.id} /><span>{i.nome}</span></li>)}
            </ul>
            {itens.length > MAX_NA_CELEBRACAO && <p className="xpc-mais">e mais {itens.length - MAX_NA_CELEBRACAO}</p>}
          </div>
        )}
        <button ref={botao} type="button" data-enter="" className="btn gold xpc-fechar" onClick={() => { sfxTap(); fechar.current(); }}>Continuar</button>
      </div>
    </div>
  );
}
