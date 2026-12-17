// A SEQUÊNCIA DE RECOMPENSA (regra 3, 07/12/2026) — o fim de TODA partida/mesa de 10 mãos concluída, nas seis
// modalidades. Só VISUAL e LOCAL: nunca bloqueia outro jogador, prazo ou rodada (o jogo segue por baixo).
//
//   A classificação final · B contagem do XP · C decomposição (base, classificação, desempenho — pode ser
//   negativo —, fase e redução diária, só as que houver) · D barra · E nível atual e próximo · F subida de nível ·
//   G itens realmente liberados (só catálogo existente, só conta) · H progresso até a próxima recompensa ·
//   I ranking (SÓ com dado real; sem dado, nada) · J botão de continuar.
//
// Honestidade acima de brilho:
//   • conta (online) só celebra XP efetivamente creditado (ledger); pendente = `RecompensaPendente`, sem número;
//   • aparelho (individual) diz "neste aparelho" em todo lugar e NUNCA libera item da conta;
//   • a vibração respeita a preferência do app E `prefers-reduced-motion`; com movimento reduzido tudo aparece de
//     uma vez, sem contagem, transição nem confetes. "Pular" mostra tudo na hora.
import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { sfxXpContagem, sfxXpFechou, sfxXpSubiuDeNivel, sfxXpToque, movimentoReduzidoNoSistema } from "../audio/sounds.js";
import {
  comSinal, itensDaRecompensa, proximaRecompensa, rotuloDaDisputa, subiuNaRecompensa,
  type ClassificacaoFinal, type RecompensaDaPartida,
} from "../game/recompensaDoXp.js";
import { Confetes } from "../torneio/ConquistaFinal.js";
import { AmostraDoItem, MAX_NA_CELEBRACAO } from "./Cosmeticos.js";
import { CoroaReal, Medalha } from "./Royal.js";
import { SeloDaOrigem } from "./Progresso.js";
import { ordinal } from "./contractText.js";
import { useContagem } from "./CelebracaoDoXp.js";
import { leitorDeEvolucaoConfigurado, type LeitorDeEvolucao } from "../auth/ranking.js";
import { absorverNoRankingLocal } from "../game/rankingLocal.js";
import "./recompensaDaPartida.css";
import { verboFaltar } from "./faltaXp.js";

/** Marcas da linha do tempo (ms): classificação · XP · decomposição · nível · subida · extras. */
export const MARCAS_DA_RECOMPENSA = [0, 450, 1750, 3000, 4100, 5000] as const;
const MARCAS_SEM_SUBIDA = [0, 450, 1750, 3000, 3000, 3900] as const;
const ULTIMA_ETAPA = 5;

const pct = (no: number, de: number) => (de > 0 ? Math.max(0, Math.min(100, Math.round((no / de) * 100))) : 0);

/** A linha do tempo: `etapa` avança sozinha pelas marcas; `pular` leva ao fim. Sem movimento, já nasce no fim. */
function useEtapas(marcas: readonly number[]): { etapa: number; pular: () => void; reduzido: boolean } {
  const [reduzido] = useState(movimentoReduzidoNoSistema);
  const [etapa, setEtapa] = useState(reduzido ? ULTIMA_ETAPA : 0);
  const ids = useRef<ReturnType<typeof setTimeout>[]>([]);
  const limpar = () => { ids.current.forEach(clearTimeout); ids.current = []; };
  useEffect(() => {
    if (reduzido) return;
    ids.current = marcas.map((ms, i) => setTimeout(() => setEtapa((e) => Math.max(e, i)), ms));
    return limpar;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as marcas são constantes
  }, [reduzido]);
  return { etapa, reduzido, pular: () => { limpar(); setEtapa(ULTIMA_ETAPA); } };
}

/** Escape pula (se ainda anima) ou fecha (se acabou). Capturado: não deixa a tecla chegar à tela de baixo. */
function useEscape(acabou: boolean, pular: () => void, fechar: (() => void) | undefined): void {
  const ref = useRef({ acabou, pular, fechar });
  ref.current = { acabou, pular, fechar };
  useEffect(() => {
    const tecla = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.preventDefault(); ev.stopPropagation();
      const a = ref.current;
      if (!a.acabou) a.pular(); else a.fechar?.();
    };
    window.addEventListener("keydown", tecla, true);
    return () => window.removeEventListener("keydown", tecla, true);
  }, []);
}

const CLASSE_DA_POSICAO = { 1: "ouro", 2: "prata", 3: "bronze", 4: "violeta" } as const;

/** (A) A classificação final: o lugar, a disputa e os pontos. */
function Classificacao({ c, pular, mostrarPular }: { c: ClassificacaoFinal; pular: () => void; mostrarPular: boolean }) {
  return (
    <header className={`rc-topo pos-${CLASSE_DA_POSICAO[c.posicao]}`}>
      <span className="rc-coroa" aria-hidden>
        {c.posicao === 1 ? <CoroaReal size={50} />
          : c.posicao === 2 ? <Medalha metal="prata" posicao={2} size={34} />
          : c.posicao === 3 ? <Medalha metal="bronze" posicao={3} size={34} />
          : <span className="rc-medalha">{c.posicao}</span>}
      </span>
      <span className="rc-lugar">
        <small className="rc-rotulo">CLASSIFICAÇÃO FINAL</small>
        <b id="rc-titulo" className="rc-posicao">{ordinal(c.posicao)} lugar</b>
        <span className="rc-disputa">{rotuloDaDisputa(c)}{c.pontos !== null && <> · <span className={c.pontos < 0 ? "neg" : "pos"}>{comSinal(c.pontos)} pts</span></>}</span>
      </span>
      {mostrarPular && <button type="button" className="rc-pular" onClick={() => { sfxXpToque(); pular(); }}>Pular</button>}
    </header>
  );
}

function textoDaClassificacao(c: ClassificacaoFinal): string {
  return `${ordinal(c.posicao)} lugar em ${rotuloDaDisputa(c)}${c.pontos !== null ? `, ${comSinal(c.pontos)} pontos` : ""}`;
}

/** (C) A decomposição: só as parcelas que existem. O bônus de desempenho pode ser negativo. */
function Decomposicao({ r, visivel }: { r: RecompensaDaPartida; visivel: boolean }) {
  const c = r.composicao;
  const linhas: { chave: string; rotulo: ReactNode; valor: number }[] = [
    { chave: "base", rotulo: "Base", valor: c.base },
    { chave: "classificacao", rotulo: <>Bônus de classificação <small>{ordinal(r.posicao)} lugar</small></>, valor: c.bonusClassificacao },
    { chave: "desempenho", rotulo: <>Bônus de desempenho{r.pontos !== null && <small>{comSinal(r.pontos)} pts</small>}</>, valor: c.bonusDesempenho },
  ];
  if (c.bonusFase !== 0) linhas.push({ chave: "fase", rotulo: <>Bônus de fase <small>{r.fase === "inicial" ? "" : fraseDaFase(r)}</small></>, valor: c.bonusFase });
  if (c.reducaoDiaria > 0) linhas.push({ chave: "reducao", rotulo: <>Redução diária <small>partidas do dia</small></>, valor: -c.reducaoDiaria });
  return (
    <ul className={`rc-decomp${visivel ? " on" : ""}`} aria-hidden={!visivel} data-testid="rc-decomposicao">
      {linhas.map((l, i) => (
        <li key={l.chave} data-linha={l.chave} className={l.valor < 0 ? "neg" : l.valor > 0 ? "pos" : ""} style={{ animationDelay: `${i * 130}ms` }}>
          <span>{l.rotulo}</span><b>{l.chave === "base" ? c.base : comSinal(l.valor)}</b>
        </li>
      ))}
      <li className="rc-total-linha" data-linha="total" style={{ animationDelay: `${linhas.length * 130}ms` }}>
        <span>{r.origem === "conta" ? "XP creditado na conta" : "XP neste aparelho"}</span><b>{c.total}</b>
      </li>
    </ul>
  );
}

const fraseDaFase = (r: Pick<RecompensaDaPartida, "fase">): string =>
  ({ inicial: "", quartas: "quartas de final", semifinal: "semifinal", final: "final" })[r.fase];

/** (D/E/F) A barra que enche e o nível atual e próximo. Subiu: a barra recomeça no nível novo. */
function NivelEBarra({ r, ativo, parado, subiu }: { r: RecompensaDaPartida; ativo: boolean; parado: boolean; subiu: boolean }) {
  const n = r.nivel;
  const destino = pct(n.xpNoNivel, n.xpDoNivel);
  const inicio = subiu ? 0 : pct(n.xpNoNivelAntes ?? n.xpNoNivel, n.xpDoNivel);
  const [largura, setLargura] = useState(parado ? destino : inicio);
  useEffect(() => {
    if (parado) { setLargura(destino); return; }
    if (!ativo) return;
    const id = setTimeout(() => setLargura(destino), 140);
    return () => clearTimeout(id);
  }, [ativo, parado, destino]);
  const faltam = Math.max(0, n.xpDoNivel - n.xpNoNivel);
  return (
    <div className={`rc-nivel${subiu ? " subiu" : ""}`} data-testid="rc-nivel">
      <span className="rc-nivel-rotulo">{r.origem === "conta" ? "Nível da conta" : "Nível neste aparelho"}</span>
      <span className="rc-nivel-linha">
        <span className="rc-selo">{subiu ? <>{n.nivelAntes} → <b>{n.nivelDepois}</b></> : <b>{n.nivelDepois}</b>}</span>
        <span className="rc-barra" aria-hidden>
          <i className="rc-barra-antes" style={{ width: `${inicio}%` }} />
          <i className="rc-barra-agora" style={{ width: `${largura}%` }} />
        </span>
      </span>
      <span className="rc-nivel-num">{n.xpNoNivel} / {n.xpDoNivel} XP · {verboFaltar(faltam)} {faltam} para o nível {n.nivelDepois + 1}</span>
    </div>
  );
}

const NOME_DO_PERIODO = { semanal: "semanal", mensal: "mensal", historico: "histórico" } as const;

/**
 * (I) A EVOLUÇÃO NO RANKING — SÓ o real: o crédito da CONTA já está no ledger e o banco diz a posição antes e logo
 * depois DELE (`evolucao_do_lancamento`). XP local, crédito sem id, banco sem a v2 ou qualquer falha: nada aparece.
 * Também ABSORVE o resultado local no ranking "Neste aparelho" (idempotente; sem rede).
 */
export function useEvolucaoNoRanking(r: RecompensaDaPartida, leitor: LeitorDeEvolucao | null): RecompensaDaPartida["ranking"] {
  const [ev, setEv] = useState<RecompensaDaPartida["ranking"]>(r.ranking);
  useEffect(() => {
    if (r.origem === "aparelho") { try { absorverNoRankingLocal(); } catch { /* sem armazenamento: nada */ } return; }
    if (r.ranking || r.origem !== "conta" || r.lancamento === undefined || !leitor) return;
    let vivo = true;
    void leitor.ler(r.lancamento).then((e) => { if (vivo && e) setEv({ periodo: "semanal", ...e.semanal }); }).catch(() => undefined);
    return () => { vivo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- uma vez por recompensa
  }, [r.chave]);
  return ev;
}

/** A linha da evolução: "6º → 4º (↑2)", "entrou em 9º" ou "manteve 3º". Nunca uma queda (um crédito não derruba). */
export function LinhaDoRanking({ ranking }: { ranking: NonNullable<RecompensaDaPartida["ranking"]> }) {
  const { periodo, antes, depois } = ranking;
  const sobe = antes === null ? 0 : antes - depois;
  return (
    <p className={`rc-ranking${sobe > 0 || antes === null ? " sobe" : ""}`} data-testid="rc-ranking">
      Ranking {NOME_DO_PERIODO[periodo]}:{" "}
      {antes === null
        ? <>entrou em <b>{ordinal(depois)}</b></>
        : sobe > 0
          ? <><b>{ordinal(antes)}</b> → <b>{ordinal(depois)}</b> <span className="rc-ranking-sobe">↑{sobe}</span></>
          : <>manteve <b>{ordinal(depois)}</b></>}
    </p>
  );
}

/**
 * A SEQUÊNCIA COMPLETA. `rotuloContinuar` é o botão destacado ("Jogar novamente", "Próxima fase", "Continuar");
 * `onContinuar` é o que ele faz; `onFechar` (opcional) vira um "Fechar" discreto depois que a sequência acaba.
 */
export function RecompensaDaPartidaTela({ r, rotuloContinuar, onContinuar, onFechar, aviso, leitorDeEvolucao }: {
  r: RecompensaDaPartida;
  /** Quem lê a evolução no ranking de um crédito da conta (padrão: o leitor real; `null` = não pedir). */
  leitorDeEvolucao?: LeitorDeEvolucao | null;
  rotuloContinuar: string;
  onContinuar: () => void;
  onFechar?: () => void;
  /** Uma linha de contexto no topo (ex.: "Simulação"). */
  aviso?: ReactNode;
}) {
  const subiu = subiuNaRecompensa(r);
  const { etapa, pular, reduzido } = useEtapas(subiu ? MARCAS_DA_RECOMPENSA : MARCAS_SEM_SUBIDA);
  const parado = reduzido;
  const [pulou, setPulou] = useState(false);
  const acabou = etapa >= ULTIMA_ETAPA;
  const itens = useMemo(() => itensDaRecompensa(r), [r]);
  const proxima = useMemo(() => proximaRecompensa(r), [r]);
  const botao = useRef<HTMLButtonElement>(null);
  useEffect(() => { botao.current?.focus(); }, []);
  useEscape(acabou, () => { setPulou(true); pular(); }, onFechar);
  const [leitorDaEvolucao] = useState(() => (leitorDeEvolucao === undefined ? leitorDeEvolucaoConfigurado() : leitorDeEvolucao));
  const ranking = useEvolucaoNoRanking(r, leitorDaEvolucao);

  // B: a contagem; sem movimento (ou depois de "Pular"), o número final na hora.
  const n = useContagem(etapa >= 1 ? r.composicao.total : 0, 1100, parado || pulou);

  // sons: tique durante a contagem, fecho do total, subida de nível (cada um UMA vez)
  const soou = useRef({ conta: false, fecho: false, subida: false });
  useEffect(() => {
    if (etapa < 1 || soou.current.conta) return;
    soou.current.conta = true;
    if (parado || pulou) return;
    let k = 0;
    const id = setInterval(() => { sfxXpContagem(k++); if (k >= 12) clearInterval(id); }, 85);
    return () => clearInterval(id);
  }, [etapa, parado, pulou]);
  useEffect(() => {
    if (etapa < 2 || soou.current.fecho) return;
    soou.current.fecho = true;
    sfxXpFechou();
  }, [etapa]);
  useEffect(() => {
    if (!subiu || etapa < 4 || soou.current.subida) return;
    soou.current.subida = true;
    sfxXpSubiuDeNivel();
  }, [etapa, subiu]);

  const resumo = `${textoDaClassificacao(r)}. ${r.origem === "conta" ? "Você ganhou" : "Você somou, só neste aparelho,"} ${r.composicao.total} XP`
    + `${subiu ? `; subiu do nível ${r.nivel.nivelAntes} para o nível ${r.nivel.nivelDepois}` : `; nível ${r.nivel.nivelDepois}`}`
    + `${itens.length ? `; ${itens.length === 1 ? "item liberado" : "itens liberados"}: ${itens.map((i) => i.nome).join(", ")}` : ""}.`;
  const mostrarCelebracao = subiu && etapa >= 4 && !reduzido;

  return (
    <div className={`rc-scrim origem-${r.origem}${acabou ? " acabou" : ""}${reduzido ? " sem-movimento" : ""}`} data-etapa={etapa} data-origem={r.origem}>
      {mostrarCelebracao && !pulou && <Confetes />}
      <div className="rc-painel" role="dialog" aria-modal="true" aria-labelledby="rc-titulo">
        <p className="rc-sr" role="status">{resumo}</p>
        {aviso && <p className="rc-aviso" role="note">{aviso}</p>}
        <Classificacao c={r} pular={() => { setPulou(true); pular(); }} mostrarPular={!acabou} />
        <div className="rc-corpo">
          <section className="rc-col rc-col-xp" aria-hidden>
            <div className={`rc-xp${etapa >= 1 ? " on" : ""}`} data-testid="rc-xp">
              <small className="rc-rotulo">{r.origem === "conta" ? "XP DA CONTA" : "XP NESTE APARELHO"}</small>
              <b className="rc-ganho">+{n} XP</b>
              <SeloDaOrigem origem={r.origem} className="rc-origem-selo" />
            </div>
            {etapa >= 2 && <Decomposicao r={r} visivel />}
          </section>
          <section className="rc-col rc-col-nivel" aria-hidden>
            {etapa >= 3 && <NivelEBarra r={r} ativo={etapa >= 3} parado={parado || pulou} subiu={subiu} />}
            {subiu && etapa >= 4 && (
              <p className="rc-subida" data-testid="rc-subida">
                <span className="rc-coroa-sobe"><CoroaReal size={40} /></span>
                <b>{r.nivel.nivelDepois - r.nivel.nivelAntes > 1 ? `SUBIU ${r.nivel.nivelDepois - r.nivel.nivelAntes} NÍVEIS!` : "SUBIU DE NÍVEL!"}</b>
                <span>{r.origem === "conta" ? `Nível ${r.nivel.nivelDepois} da conta` : `Nível ${r.nivel.nivelDepois} neste aparelho`}</span>
              </p>
            )}
            {etapa >= 5 && (
              <div className="rc-extras" data-testid="rc-extras">
                {itens.length > 0 && (
                  <div className="rc-itens" data-testid="rc-itens">
                    <b>{itens.length === 1 ? "Item liberado" : "Itens liberados"}</b>
                    <ul>{itens.slice(-MAX_NA_CELEBRACAO).map((i) => <li key={i.id}><AmostraDoItem id={i.id} /><span>{i.nome}</span></li>)}</ul>
                    {itens.length > MAX_NA_CELEBRACAO && <small>e mais {itens.length - MAX_NA_CELEBRACAO}</small>}
                  </div>
                )}
                {r.origem === "aparelho" && <p className="rc-nota" data-testid="rc-nota-local">Este XP vale só neste aparelho: não vai para a conta, nem para o ranking, e não libera itens.</p>}
                {proxima && (
                  <p className="rc-proxima" data-testid="rc-proxima">
                    {proxima.item
                      ? <>Próxima recompensa: <b>{proxima.item.nome}</b> no nível {proxima.nivel} · {verboFaltar(proxima.faltam)} {proxima.faltam} XP</>
                      : <>Próximo nível neste aparelho: <b>{proxima.nivel}</b> · {verboFaltar(proxima.faltam)} {proxima.faltam} XP</>}
                  </p>
                )}
                {ranking && r.origem === "conta" && <LinhaDoRanking ranking={ranking} />}
              </div>
            )}
          </section>
        </div>
        <footer className="rc-rodape">
          <button ref={botao} type="button" data-enter="" className="btn gold rc-continuar" onClick={() => { sfxXpToque(); onContinuar(); }}>{rotuloContinuar}</button>
          {acabou && onFechar && <button type="button" className="btn ghost rc-fechar" onClick={() => { sfxXpToque(); onFechar(); }}>Fechar</button>}
        </footer>
      </div>
    </div>
  );
}

/**
 * O XP AINDA NÃO FOI CONFIRMADO (online): a classificação existe, o XP não — e nada é simulado. Mensagem elegante,
 * sem número, e o botão de continuar igual. O XP aparece na Home depois, quando o servidor confirmar.
 */
export function RecompensaPendente({ c, rotuloContinuar, onContinuar, onFechar, aviso }: {
  c: ClassificacaoFinal;
  rotuloContinuar: string;
  onContinuar: () => void;
  onFechar?: () => void;
  aviso?: ReactNode;
}) {
  const botao = useRef<HTMLButtonElement>(null);
  useEffect(() => { botao.current?.focus(); }, []);
  useEscape(true, () => undefined, onFechar ?? onContinuar);
  return (
    <div className="rc-scrim origem-conta pendente acabou" data-etapa={ULTIMA_ETAPA} data-origem="conta">
      <div className="rc-painel" role="dialog" aria-modal="true" aria-labelledby="rc-titulo">
        {aviso && <p className="rc-aviso" role="note">{aviso}</p>}
        <Classificacao c={c} pular={() => undefined} mostrarPular={false} />
        <div className="rc-corpo rc-corpo-pendente">
          <p className="rc-pendente" role="status" data-testid="rc-pendente">
            <b>XP a confirmar</b>
            <span>O servidor ainda não confirmou o XP desta partida. Ele aparece na Home assim que for confirmado.</span>
          </p>
        </div>
        <footer className="rc-rodape">
          <button ref={botao} type="button" data-enter="" className="btn gold rc-continuar" onClick={() => { sfxXpToque(); onContinuar(); }}>{rotuloContinuar}</button>
          {onFechar && <button type="button" className="btn ghost rc-fechar" onClick={() => { sfxXpToque(); onFechar(); }}>Fechar</button>}
        </footer>
      </div>
    </div>
  );
}
