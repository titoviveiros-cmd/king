// A CHAVE REAL (Royal Edition, F2) — o desenho único da chave dos torneios de 16 e 32, nas duas
// modalidades: o mini-torneio contra bots (`Chave.tsx`, estado LOCAL) e o online (`ChaveOnline`, estado
// AUTORIZADO pelo servidor). Este arquivo não decide nada: recebe um MODELO já montado por quem lê o
// estado e só desenha. Quem passou, quem caiu, a ordem, os pontos e o campeão chegam prontos.
//
// O DESENHO (por que é assim):
//   • Uma grade com uma linha por mesa da 1ª fase. A mesa k da fase f ocupa as linhas [k·2^f, (k+1)·2^f)
//     e fica centrada nelas — por isso o centro de cada mesa cai EXATAMENTE no meio das duas mesas que a
//     alimentam (2k e 2k+1, o cruzamento oficial do motor). As conexões entre as fases são SVGs que
//     ocupam as mesmas linhas, com coordenadas em %: 25% e 75% (as duas de origem) → 50% (a de destino).
//     Nada é medido em tempo de execução: o desenho é o mesmo no servidor, no teste e em qualquer tela.
//   • 32 jogadores não cabem em 640×360: a chave inteira ROLA POR DENTRO (nos dois eixos), com os títulos
//     das fases presos no topo, e abre já centrada na mesa que interessa (a que você joga agora, a sua
//     próxima ou a última sua). Sem zoom (texto pequeno demais) e sem "uma fase por vez" (perderia as
//     conexões, que são o ponto da chave). A consulta durante a partida continua com UMA ação só.
//   • Estado nunca só por cor: ✓ (avança), ✕ (eliminado), ♛ (campeão), medalha com o número (1º a 4º
//     na final), "ao vivo" escrito, "você" escrito, e rótulos acessíveis em cada marca.
import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { RostoDoAvatar } from "../ui/RostoDoAvatar.js";
import { desenhoDoAvatar } from "../ui/avatares.js";
import { CoroaReal } from "../ui/Royal.js";
import { NOME_DO_HUMANO } from "../game/adversarios.js";

export type SituacaoDaLinha = "aguarda" | "passou" | "caiu";
export type EstadoDaMesaNaChave = "vaga" | "aguardando" | "ao-vivo" | "encerrada";
export type Posicao = 1 | 2 | 3 | 4;

export interface LinhaDaChave {
  id: number;
  nome: string;
  avatar?: string;
  /** Mostrar a etiqueta "bot" (só o online distingue humano de bot; no solo todos os outros são bots). */
  bot: boolean;
  /** Pontos da mesa ENCERRADA; `null` enquanto ela não tem resultado. */
  pontos: number | null;
  situacao: SituacaoDaLinha;
  /** O lugar na FINAL encerrada (1º a 4º); `null` fora dela. */
  medalha: Posicao | null;
  eu: boolean;
}

export interface MesaDaChave {
  fase: number;
  indice: number;
  nome: string;
  estado: EstadoDaMesaNaChave;
  /** As quatro linhas na ordem certa (classificação, ou assentos sem resultado). `null` = vaga a definir. */
  linhas: LinhaDaChave[] | null;
  /** O complemento do nome, do jeito de cada modalidade: " · a jogar" (solo), "· em jogo" (online). */
  complemento: { antes: string; texto: string; classe?: string } | null;
  rotulo: string;
  /** A pessoa senta (ou sentou) nesta mesa: o caminho dela, em ouro. */
  minha: boolean;
  /** A mesa que a pessoa está jogando AGORA (só na consulta durante a partida). */
  agora: boolean;
  classeAgora: string;
  /** A próxima partida da pessoa: mesa dela, ainda sem resultado, que não é a de agora. */
  proxima: boolean;
  /** Vaga que vai receber a pessoa (ela já se classificou para ela). */
  destino: boolean;
}

export interface CampeaoDaChave {
  nome: string;
  avatar?: string;
  bot: boolean;
  eu: boolean;
}

export interface ModeloDaChave {
  rotulo: string;
  fases: readonly string[];
  /** Por fase, TODAS as vagas da fase (com mesa ou a definir), na ordem do índice. */
  mesas: MesaDaChave[][];
  /** O campeão, só quando a final tem resultado. */
  campeao: CampeaoDaChave | null;
}

/** Quantas linhas da grade a mesa da fase `f` ocupa (1, 2, 4, 8). */
const vaoDaFase = (f: number) => 2 ** f;
const linhaDaGrade = (fase: number, indice: number): CSSProperties =>
  ({ gridRow: `${indice * vaoDaFase(fase) + 1} / span ${vaoDaFase(fase)}` });

/** O estado de uma conexão: o caminho da pessoa (ouro), já decidido (cheio) ou ainda em aberto (tracejado). */
type EstadoDoElo = "meu" | "feito" | "aberto";
function estadoDoElo(m: MesaDaChave | undefined): EstadoDoElo {
  if (!m?.linhas || m.estado !== "encerrada") return "aberto";
  return m.linhas.some((l) => l.eu && l.situacao === "passou") ? "meu" : "feito";
}
const PESO: Record<EstadoDoElo, number> = { aberto: 0, feito: 1, meu: 2 };

/** O ponto em que a chave abre centrada: a mesa de agora, a próxima, a vaga de destino, a última sua. */
function idDoFoco(modelo: ModeloDaChave): string | null {
  const todas = modelo.mesas.flat();
  const achar = (p: (m: MesaDaChave) => boolean) => todas.find(p);
  const minhas = todas.filter((m) => m.minha);
  const m = achar((x) => x.agora) ?? achar((x) => x.proxima) ?? achar((x) => x.destino) ?? minhas[minhas.length - 1];
  return m ? `${m.fase}-${m.indice}` : null;
}

export function ChaveReal({ modelo }: { modelo: ModeloDaChave }) {
  const linhas = modelo.mesas[0]?.length ?? 1;
  const ultima = modelo.fases.length - 1;
  const caixa = useRef<HTMLDivElement>(null);
  const foco = idDoFoco(modelo);

  // Abre centrada no que interessa — rolando SÓ a chave (e, na tela da conquista, a caixa dela), nunca a
  // página. Recentra só quando o foco muda ou a CAIXA muda de tamanho (girar o aparelho, redimensionar a
  // janela): a atualização do estado (o servidor mandou outra mesa encerrada) não arranca a rolagem de
  // quem está lendo.
  useEffect(() => {
    const c = caixa.current;
    const alvo = foco ? c?.querySelector<HTMLElement>(`[data-foco="${foco}"]`) : null;
    if (!c || !alvo || typeof alvo.getBoundingClientRect !== "function") return;
    const centrar = () => {
      const caixas = [c, c.parentElement?.classList.contains("tn-conquista-chave") ? c.parentElement : null];
      for (const cx of caixas) {
        if (!cx || typeof cx.scrollBy !== "function") continue;
        const a = alvo.getBoundingClientRect();
        const b = cx.getBoundingClientRect();
        cx.scrollBy({ left: a.left + a.width / 2 - (b.left + b.width / 2), top: a.top + a.height / 2 - (b.top + b.height / 2) });
      }
    };
    centrar();
    if (typeof ResizeObserver !== "function") return;
    let tamanho = `${c.clientWidth}x${c.clientHeight}`;
    const ro = new ResizeObserver(() => {
      const agora = `${c.clientWidth}x${c.clientHeight}`;
      if (agora !== tamanho) { tamanho = agora; centrar(); }
    });
    ro.observe(c);
    return () => ro.disconnect();
  }, [foco]);

  const colunas: ReactNode[] = [];
  modelo.fases.forEach((nomeDaFase, fase) => {
    const final = fase === ultima;
    colunas.push(
      <section key={`f${fase}`} className="tn-col" aria-label={nomeDaFase} data-final={final ? "" : undefined}>
        <h3 className="tn-col-titulo">{nomeDaFase}</h3>
        <div className="tn-col-mesas">
          {modelo.mesas[fase].map((m) => <CartaoDaMesa key={m.indice} m={m} final={final} />)}
        </div>
      </section>,
    );
    if (!final) {
      colunas.push(
        <div key={`e${fase}`} className="tn-elos" aria-hidden>
          <div className="tn-elos-cab" />
          <div className="tn-elos-grade">
            {modelo.mesas[fase + 1].map((destino) => {
              const de = [modelo.mesas[fase][2 * destino.indice], modelo.mesas[fase][2 * destino.indice + 1]];
              const tracos = [
                { d: "M0 25 H50 V50 H100", e: estadoDoElo(de[0]) },
                { d: "M0 75 H50 V50 H100", e: estadoDoElo(de[1]) },
              ].sort((x, y) => PESO[x.e] - PESO[y.e]);
              return (
                <svg key={destino.indice} className="tn-elo" style={linhaDaGrade(fase + 1, destino.indice)}
                  viewBox="0 0 100 100" preserveAspectRatio="none" focusable="false">
                  {tracos.map((t, i) => <path key={i} className={`tn-elo-traco tn-elo-${t.e}`} d={t.d} vectorEffect="non-scaling-stroke" />)}
                </svg>
              );
            })}
          </div>
        </div>,
      );
    }
  });

  const c = modelo.campeao;
  return (
    <div ref={caixa} className={`tn-chave${c ? "" : " tn-chave-sem-campeao"}`} role="region" aria-label={modelo.rotulo} tabIndex={0}
      style={{ ["--tn-linhas" as string]: linhas, ["--tn-fases" as string]: modelo.fases.length }}>
      {colunas}
      <div className="tn-elos tn-elos-trono" aria-hidden>
        <div className="tn-elos-cab" />
        <div className="tn-elos-grade">
          <svg className="tn-elo" style={{ gridRow: `1 / span ${linhas}` }} viewBox="0 0 100 100" preserveAspectRatio="none" focusable="false">
            <path className={`tn-elo-traco tn-elo-${c ? (c.eu ? "meu" : "feito") : "aberto"}`} d="M0 50 H100" vectorEffect="non-scaling-stroke" />
          </svg>
        </div>
      </div>
      <section className={["tn-trono", c && "tn-trono-definido", c?.eu && "tn-trono-eu"].filter(Boolean).join(" ")} aria-label={c ? `Campeão: ${c.nome}${c.bot ? " (bot)" : ""}${c.eu && c.nome !== NOME_DO_HUMANO ? " — você" : ""}` : "Campeão: a definir"}>
        <p className="tn-trono-titulo" aria-hidden>Campeão</p>
        <div className="tn-trono-grade">
          <div className="tn-trono-lugar" style={{ gridRow: `1 / span ${linhas}` }} aria-hidden>
            <CoroaReal size={44} className="tn-trono-coroa" />
            {c ? (
              <>
                <span className="tn-av rl-aro tn-trono-av"><RostoDoAvatar d={desenhoDoAvatar(c.avatar)} /></span>
                <b className="tn-trono-nome">{c.nome}</b>
                {(c.bot || (c.eu && c.nome !== NOME_DO_HUMANO)) && (
                  <span className="tn-trono-extra">{c.bot && <span className="tn-bot">bot</span>}{c.eu && c.nome !== NOME_DO_HUMANO && <span className="tn-voce">você</span>}</span>
                )}
              </>
            ) : (
              <>
                <span className="tn-av tn-trono-av tn-trono-vazio">?</span>
                <span className="tn-trono-nome tn-trono-adefinir">a definir</span>
              </>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

/** O texto da fita no alto da mesa: o que a pessoa precisa saber dela num relance. */
function fitaDaMesa(m: MesaDaChave): { texto: string; classe: string } | null {
  if (m.agora) return { texto: "Você joga aqui · ao vivo", classe: "tn-fita-agora" };
  if (m.proxima) return m.estado === "ao-vivo"
    ? { texto: "Sua mesa · ao vivo", classe: "tn-fita-proxima" }
    : { texto: "Sua próxima partida", classe: "tn-fita-proxima" };
  if (m.destino) return { texto: "Sua próxima mesa", classe: "tn-fita-proxima" };
  if (m.estado === "ao-vivo") return { texto: "Ao vivo", classe: "tn-fita-vivo" };
  return null;
}

const ROTULO_DA_MEDALHA: Record<Posicao, string> = { 1: "1º lugar", 2: "2º lugar", 3: "3º lugar", 4: "4º lugar" };
const CLASSE_DA_MEDALHA: Record<Posicao, string> = { 1: "rl-medalha--ouro", 2: "rl-medalha--prata", 3: "rl-medalha--bronze", 4: "tn-medalha-4" };

function CartaoDaMesa({ m, final }: { m: MesaDaChave; final: boolean }) {
  const fita = fitaDaMesa(m);
  const foco = `${m.fase}-${m.indice}`;
  const classes = [
    "tn-mesa",
    !m.linhas && "tn-mesa-vaga",
    m.minha && "tn-meu-caminho",
    m.agora && m.classeAgora,
    final && "tn-mesa-final",
    m.linhas && `tn-mesa-${m.estado}`,
    (m.proxima || m.destino) && "tn-mesa-proxima",
  ].filter(Boolean).join(" ");
  return (
    <div
      className={classes}
      style={linhaDaGrade(m.fase, m.indice)}
      data-foco={foco}
      aria-current={m.agora ? "true" : undefined}
      aria-label={m.rotulo}
    >
      {fita && (
        <span className={`tn-fita ${fita.classe}`} aria-hidden>
          {(m.estado === "ao-vivo") && <i className="tn-vivo-ponto" />}{fita.texto}
        </span>
      )}
      {final && <CoroaReal size={22} className="tn-final-coroa" />}
      <span className="tn-mesa-nome">
        {m.nome}
        {m.complemento && <>{m.complemento.antes}<em className={m.complemento.classe}>{m.complemento.texto}</em></>}
      </span>
      {m.linhas ? (
        <ol className="tn-mesa-lista">
          {m.linhas.map((l) => (
            <li
              key={l.id}
              className={["tn-linha", l.situacao === "passou" && "tn-passou", l.situacao === "caiu" && "tn-caiu", l.eu && "tn-eu", l.medalha && `tn-lugar-${l.medalha}`]
                .filter(Boolean).join(" ")}
            >
              {l.medalha && (
                <span className={`rl-medalha tn-medalha ${CLASSE_DA_MEDALHA[l.medalha]}`} role="img" aria-label={ROTULO_DA_MEDALHA[l.medalha]}>{l.medalha}</span>
              )}
              <span className="tn-av rl-aro" aria-hidden><RostoDoAvatar d={desenhoDoAvatar(l.avatar)} /></span>
              <span className="tn-nome">{l.nome}{l.bot && <span className="tn-bot"> bot</span>}</span>
              {l.eu && l.nome !== NOME_DO_HUMANO && <span className="tn-voce">você</span>}
              {l.pontos !== null && <span className="tn-pts">{l.pontos}</span>}
              {l.situacao === "passou" && (final
                ? <span className="tn-selo" role="img" aria-label="campeão">♛</span>
                : <span className="tn-selo" role="img" aria-label="avança">✓</span>)}
              {l.situacao === "caiu" && !l.medalha && <span className="tn-fora" role="img" aria-label="eliminado">✕</span>}
            </li>
          ))}
        </ol>
      ) : (
        <span className="tn-vaga">a definir</span>
      )}
    </div>
  );
}
