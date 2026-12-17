// RANKING (07/12/2026; v2 em 08/12/2026) — XP Online (entre jogadores), XP Neste aparelho (só os seus resultados) e
// "Meus recordes" (pontos).
//
// Três fontes, separadas à vista:
//   • XP · ONLINE — Semanal / Mensal / Histórico: o XP que o SERVIDOR lançou no ledger, somado pelo banco no período
//     de São Paulo (`public.ranking_xp_v2`, com reserva na v1). A tela não calcula posição, nível, desempate,
//     distância nem evolução: mostra o que o banco devolveu. Inclui os recordes POR MODALIDADE da própria conta.
//   • XP · NESTE APARELHO — os melhores resultados das partidas individuais e dos mini-torneios offline, só com o
//     que este aparelho registrou (`game/rankingLocal.ts`). Nenhum jogador e nenhuma posição inventados.
//   • PONTOS · Meus recordes — o Top 3 de pontuação final, o mesmo conteúdo da tela 🏆 (`ConteudoDosRecordes`).
//
// Nunca inventa: sem conta, explica como entrar; sem conexão ou sem a migração, diz "indisponível". Os dados de
// exemplo só existem com `VITE_KING_DEMO_XP=1` (builds de teste) e `?demo-ranking`, com a faixa "DEMONSTRAÇÃO" — no
// build de produção o módulo de exemplo nem entra no pacote.
import { useCallback, useEffect, useState } from "react";
import { sfxTap } from "../audio/sounds.js";
import { CoroaReal, Medalha } from "./Royal.js";
import { RostoDoAvatar } from "./RostoDoAvatar.js";
import { AVATARES, AVATAR_PADRAO, avatarLiberado, desenhoDoAvatar, type Avatar } from "./avatares.js";
import { NOME_MAXIMO, tamanhoDoNome, validarNomeDoRanking, type GravadorDoPerfil } from "../auth/perfilDoRanking.js";
import { ConteudoDosRecordes } from "./Recordes.js";
import { SeloDaOrigem } from "./Progresso.js";
import {
  rotuloDoPeriodo, type EvolucaoNoRanking, type LeitorDeRanking, type LeituraDoRanking, type LinhaDoRanking, type MeuBloco,
  type PeriodoDoRanking, type RecordeDaModalidade,
} from "../auth/ranking.js";
import type { LeitorDeRecordes } from "../auth/recordes.js";
import type { ProgressoDoJogador } from "../auth/progresso.js";
import { lerRankingLocal, type LeituraDoRankingLocal, type PeriodoLocal } from "../game/rankingLocal.js";
import { NOME_DA_FASE, NOME_DA_MODALIDADE } from "../game/recompensaDoXp.js";
import "./ranking.css";
import { verboFaltar } from "./faltaXp.js";

/** O módulo de exemplo: existe só nos builds de teste. Em produção, `null` e o `import()` some do pacote. */
const CARREGAR_DEMO = import.meta.env.VITE_KING_DEMO_XP === "1" ? () => import("./rankingDemo.js") : null;
/** Pede a demonstração? Só com o build de teste E `?demo-ranking` no endereço. */
export function pedeDemoDoRanking(): boolean {
  if (!CARREGAR_DEMO) return false;
  try { return new URLSearchParams(globalThis.location?.search ?? "").has("demo-ranking"); } catch { return false; }
}

/** De onde vem o ranking da aba: o banco (online), este aparelho, ou os recordes de pontos. */
export type FonteDoRanking = "online" | "aparelho" | "recordes";
/** A aba inicial: um período (= online nesse período), "aparelho" ou "recordes". */
export type AbaDoRanking = PeriodoDoRanking | "aparelho" | "recordes";
const PERIODOS_DA_TELA: ReadonlyArray<{ id: PeriodoDoRanking; rotulo: string }> = [
  { id: "semanal", rotulo: "Semanal" }, { id: "mensal", rotulo: "Mensal" }, { id: "historico", rotulo: "Histórico" },
];
const NUM = new Intl.NumberFormat("pt-BR");
const MEDALHA = ["ouro", "prata", "bronze"] as const;
const VAZIO: Record<PeriodoDoRanking, string> = {
  semanal: "Ninguém ganhou XP nesta semana ainda. Seja o primeiro da semana!",
  mensal: "Ninguém ganhou XP neste mês ainda. Seja o primeiro do mês!",
  historico: "Ainda não há XP registrado. Seja o primeiro!",
};
const DO_PERIODO: Record<PeriodoDoRanking, string> = { semanal: "nesta semana", mensal: "neste mês", historico: "ainda" };
const nomeDe = (n: string | null) => n ?? "Jogador";
const ord = (n: number) => `${n}º`;

/**
 * PRIVACIDADE (Royal 0.3.0): o avatar só aparece ao lado de um NOME público — o opt-in "Seu nome no ranking".
 * Sem nome, a conta é "Jogador" e o rosto é o neutro ("?"), mesmo que o banco devolva um avatar: "Jogador" com
 * avatar ainda seria um sinal para reconhecer alguém. Nenhum id de conta chega aqui (o leitor recusa UUID).
 */
export const avatarPublico = (l: Pick<LinhaDoRanking, "nome" | "avatar">): LinhaDoRanking["avatar"] => (l.nome === null ? null : l.avatar);

function Rosto({ avatar }: { avatar: LinhaDoRanking["avatar"] }) {
  const d = desenhoDoAvatar(avatar ?? undefined);
  return <span className={`rk-rosto${avatar ? "" : " sem"}`} aria-hidden>{avatar ? <RostoDoAvatar d={d} /> : "?"}</span>;
}

/**
 * Uma linha do ranking online. No PÓDIO (1º–3º) a mesma linha vira um degrau: coroa (só no 1º), avatar no aro do
 * metal, nome, nível, XP e a base com a medalha. A ordem no documento continua 1º, 2º, 3º (leitores de tela e
 * testes); só o CSS põe o 1º no meio.
 */
function Linha({ l, minha, podio = false }: { l: LinhaDoRanking; minha: boolean; podio?: boolean }) {
  const medalha = l.posicao <= 3 ? MEDALHA[l.posicao - 1] : null;
  const coroa = l.posicao === 1 && <span className="rk-coroa"><CoroaReal size={podio ? 30 : 20} /></span>;
  return (
    <li className={`rk-linha${medalha ? ` ${medalha}` : ""}${minha ? " minha" : ""}${podio ? " rk-degrau" : ""}`}
      data-posicao={l.posicao}
      aria-label={`${l.posicao}º, ${nomeDe(l.nome)}${minha ? " (você)" : ""}, nível ${l.nivel}, ${NUM.format(l.xp)} XP`}>
      {podio && coroa}
      <span className="rk-pos" aria-hidden>
        {!podio && coroa}
        {podio && medalha && <span className="rk-medalha-svg"><Medalha metal={medalha} size={18} /></span>}
        {l.posicao}º
      </span>
      <Rosto avatar={avatarPublico(l)} />
      <span className="rk-quem">
        <b className="rk-nome">{nomeDe(l.nome)}{minha && <em> · você</em>}</b>
        <span className="rk-nivel">Nível {l.nivel}</span>
      </span>
      <span className="rk-xp">{NUM.format(l.xp)}<small> XP</small></span>
    </li>
  );
}

/**
 * A EVOLUÇÃO REAL da própria posição (v2): ↑N / ↓N / "=" desde antes do SEU último crédito deste período, refeita do
 * ledger pelo banco. Sem base (estreou com esse crédito, sem XP no período, ou o banco só tem a v1): "—".
 */
export function textoDaEvolucao(e: EvolucaoNoRanking | null | undefined): { marca: string; classe: string; leitura: string } {
  if (!e || e.subiu === null || e.antes === null) {
    return { marca: "—", classe: "sem", leitura: e && e.antes === null ? "Entrou no ranking com o último crédito: sem posição anterior para comparar" : "Sem base para comparar a posição" };
  }
  const desde = `desde antes do seu último crédito (${ord(e.antes)} → ${ord(e.agora)})`;
  if (e.subiu > 0) return { marca: `↑${e.subiu}`, classe: "sobe", leitura: `Subiu ${e.subiu} ${e.subiu === 1 ? "posição" : "posições"} ${desde}` };
  if (e.subiu < 0) return { marca: `↓${-e.subiu}`, classe: "desce", leitura: `Caiu ${-e.subiu} ${e.subiu === -1 ? "posição" : "posições"} ${desde}` };
  return { marca: "=", classe: "igual", leitura: `Manteve a posição ${desde}` };
}

/** A LINHA FIXA do próprio jogador, no pé da lista: posição, evolução, XP e quanto falta para passar o próximo. */
function MinhaLinha({ eu, periodo }: { eu: MeuBloco; periodo: PeriodoDoRanking }) {
  const ev = textoDaEvolucao(eu.posicao === null ? null : eu.evolucao);
  return (
    <div className="rk-eu" role="status" aria-label="Sua posição">
      <span className="rk-pos-coluna">
        <span className="rk-pos">{eu.posicao ? `${eu.posicao}º` : "—"}</span>
        {eu.posicao !== null && (
          <span className={`rk-evol ${ev.classe}`} data-testid="rk-evolucao" title={ev.leitura} aria-label={ev.leitura}>{ev.marca}</span>
        )}
      </span>
      <Rosto avatar={avatarPublico(eu)} />
      <span className="rk-quem">
        <b className="rk-nome">Você{eu.nome ? <em> · {eu.nome}</em> : null}</b>
        <span className="rk-falta">
          {eu.posicao === null
            ? `Sem XP ${DO_PERIODO[periodo]}: uma partida valendo XP na conta já coloca você no ranking.`
            : eu.faltam === null
              ? "Você lidera! Ninguém à sua frente."
              : `${verboFaltar(eu.faltam, "presente", true)} ${NUM.format(eu.faltam)} XP para passar o ${eu.posicao - 1}º`}
        </span>
      </span>
      <span className="rk-xp">{NUM.format(eu.xp)}<small> XP</small></span>
    </div>
  );
}

/** Recordes POR MODALIDADE da própria conta no período (v2). Só créditos do servidor com composição (regra 3). */
export function RecordesDaConta({ recordes, periodo }: { recordes: RecordeDaModalidade[]; periodo: PeriodoDoRanking }) {
  return (
    <section className="rk-modalidades" aria-label="Seus recordes por modalidade (conta)" data-testid="rk-recordes-conta">
      <h3>Seus recordes por modalidade <small>· conta</small></h3>
      {recordes.length === 0
        ? <p className="rk-nota">Nenhuma partida com XP na conta {DO_PERIODO[periodo]}.</p>
        : (
          <ul>
            {recordes.map((r) => (
              <li key={r.modalidade} data-modalidade={r.modalidade}>
                <b>{NOME_DA_MODALIDADE[r.modalidade]}</b>
                <span>{r.lancamentos} {r.lancamentos === 1 ? "partida" : "partidas"} · melhor colocação {ord(r.melhorPosicao)}</span>
                <span className="rk-mod-xp">melhor <b>{NUM.format(r.melhorXp)} XP</b> · {NUM.format(r.xp)} no total</span>
              </li>
            ))}
          </ul>
        )}
    </section>
  );
}

export function ConteudoDoPeriodo({ periodo, leitura, onTentar }: { periodo: PeriodoDoRanking; leitura: LeituraDoRanking | undefined; onTentar: () => void }) {
  if (!leitura) {
    return (
      <div className="rk-corpo" aria-busy="true">
        <p className="rk-aviso" role="status">Carregando ranking…</p>
        <ol className="rk-lista esqueleto" aria-hidden>{[0, 1, 2, 3].map((i) => <li key={i} className="rk-linha" />)}</ol>
      </div>
    );
  }
  if (leitura.estado === "sem-conta") {
    return (
      <div className="rk-corpo">
        <p className="rk-aviso">
          O ranking online é das <b>partidas online</b> e das partidas valendo XP na conta: o XP é confirmado pelo servidor e fica na sua conta.
          Jogue uma partida online com outras pessoas — a conta de convidado é criada na hora — para aparecer aqui.
        </p>
        <p className="rk-nota">Partidas contra os bots sem conta contam em "Neste aparelho".</p>
      </div>
    );
  }
  if (leitura.estado === "indisponivel") {
    const offline = typeof navigator !== "undefined" && navigator.onLine === false;
    return (
      <div className="rk-corpo">
        <p className="rk-aviso">{offline ? "Sem conexão: o ranking online precisa de internet." : "Ranking indisponível agora."}</p>
        <button className="rk-tentar" onClick={() => { sfxTap(); onTentar(); }}>Tentar de novo</button>
      </div>
    );
  }
  const { ranking } = leitura;
  const eu = ranking.eu;
  const minhaPosicao = eu?.noTopo ? eu.posicao : null;
  const podio = ranking.topo.slice(0, 3);
  const resto = ranking.topo.slice(3);
  return (
    <div className="rk-corpo">
      <p className="rk-periodo">
        <span>{rotuloDoPeriodo(ranking)}</span>
        <SeloDaOrigem origem="conta" className="rk-selo" />
        {ranking.total > 0 && <span className="rk-total">{NUM.format(ranking.total)} {ranking.total === 1 ? "jogador" : "jogadores"}</span>}
      </p>
      <div className="rk-rolagem">
        {ranking.topo.length === 0
          ? <p className="rk-aviso rk-vazio"><span className="rk-vazio-coroa" aria-hidden><CoroaReal size={40} /></span>{VAZIO[periodo]}</p>
          : (
            <>
              <ol className="rk-lista rk-podio" aria-label={`Pódio ${periodo}`} data-lugares={podio.length}>
                {podio.map((l) => <Linha key={l.posicao} l={l} minha={l.posicao === minhaPosicao} podio />)}
              </ol>
              {resto.length > 0 && (
                <ol className="rk-lista rk-resto" start={4} aria-label={`Ranking ${periodo}, do 4º em diante`}>
                  {resto.map((l) => <Linha key={l.posicao} l={l} minha={l.posicao === minhaPosicao} />)}
                </ol>
              )}
            </>
          )}
        {eu?.recordes && <RecordesDaConta recordes={eu.recordes} periodo={periodo} />}
      </div>
      {eu && <MinhaLinha eu={eu} periodo={periodo} />}
    </div>
  );
}

const DATA = (ms: number) => {
  try { return new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit" }).format(new Date(ms)); } catch { return ""; }
};
const VAZIO_LOCAL: Record<PeriodoLocal, string> = {
  semanal: "Nenhuma partida individual com XP neste aparelho nesta semana.",
  mensal: "Nenhuma partida individual com XP neste aparelho neste mês.",
  historico: "Nenhuma partida individual com XP neste aparelho ainda.",
};

/**
 * NESTE APARELHO: os SEUS melhores resultados nas partidas individuais e nos mini-torneios offline (por modalidade e
 * por período). Não é uma disputa com outras pessoas: nenhum jogador e nenhuma posição de ranking são inventados.
 */
export function ConteudoDoAparelho({ periodo, leitura }: { periodo: PeriodoLocal; leitura: LeituraDoRankingLocal | undefined }) {
  if (!leitura) return <div className="rk-corpo" aria-busy="true"><p className="rk-aviso" role="status">Carregando…</p></div>;
  if (leitura.estado === "indisponivel") {
    return (
      <div className="rk-corpo">
        <p className="rk-aviso">Os resultados deste aparelho não estão disponíveis agora (armazenamento indisponível).</p>
      </div>
    );
  }
  const r = leitura.ranking;
  const rotulo = r.inicio === null ? "Desde o começo" : rotuloDoPeriodo({ periodo, inicio: new Date(r.inicio).toISOString(), fim: new Date(r.fim as number).toISOString() });
  return (
    <div className="rk-corpo rk-aparelho" data-testid="rk-aparelho">
      <p className="rk-periodo">
        <span>{rotulo} · neste aparelho</span>
        <SeloDaOrigem origem="aparelho" className="rk-selo" />
        {r.partidas > 0 && <span className="rk-total">{NUM.format(r.partidas)} {r.partidas === 1 ? "partida" : "partidas"} · {NUM.format(r.xp)} XP</span>}
      </p>
      <div className="rk-rolagem">
        {r.melhores.length === 0
          ? <p className="rk-aviso rk-vazio"><span className="rk-vazio-coroa" aria-hidden><CoroaReal size={40} /></span>{VAZIO_LOCAL[periodo]}<br /><small>Jogue uma partida individual ou um mini-torneio contra os bots.</small></p>
          : (
            <>
              <h3 className="rk-sub">Seus melhores resultados</h3>
              <ol className="rk-lista rk-melhores" aria-label="Seus melhores resultados neste aparelho">
                {r.melhores.map((m, i) => {
                  const avulsa = m.modalidade === "tradicional_individual";
                  return (
                    <li key={m.id} className={`rk-linha${i < 3 ? ` ${MEDALHA[i]}` : ""}`} data-modalidade={m.modalidade}>
                      <span className="rk-pos" aria-hidden>{i + 1}.</span>
                      <span className="rk-quem">
                        <b className="rk-nome">{NOME_DA_MODALIDADE[m.modalidade]}{avulsa ? "" : ` · ${NOME_DA_FASE[m.fase]}`}</b>
                        <span className="rk-nivel">{ord(m.posicao)} lugar na mesa · {m.pontos > 0 ? "+" : ""}{NUM.format(m.pontos)} pts · {DATA(m.em)}</span>
                      </span>
                      <span className="rk-xp">{NUM.format(m.xp)}<small> XP</small></span>
                    </li>
                  );
                })}
              </ol>
            </>
          )}
        {r.modalidades.length > 0 && (
          <section className="rk-modalidades" aria-label="Seus recordes por modalidade (neste aparelho)">
            <h3>Por modalidade <small>· neste aparelho</small></h3>
            <ul>
              {r.modalidades.map((x) => (
                <li key={x.modalidade} data-modalidade={x.modalidade}>
                  <b>{NOME_DA_MODALIDADE[x.modalidade]}</b>
                  <span>{x.partidas} {x.partidas === 1 ? "partida" : "partidas"} · melhor colocação {ord(x.melhorPosicao)}</span>
                  <span className="rk-mod-xp">melhor <b>{NUM.format(x.melhorXp)} XP</b> · {NUM.format(x.xp)} no total</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
      <p className="rk-nota" data-testid="rk-nota-aparelho">
        Só neste aparelho: não vai para a conta, nem para o ranking online.
        {!r.completo && " Partidas antigas sem detalhe guardado podem não aparecer aqui."}
      </p>
    </div>
  );
}

type EstadoDoFormulario = { tipo: "parado" } | { tipo: "salvando" } | { tipo: "erro"; texto: string } | { tipo: "ok"; texto: string };

/**
 * "SEU NOME NO RANKING" (08/12/2026) — OPT-IN explícito: fechado por padrão, nada é gravado sem "Salvar". Sem nome,
 * a conta aparece como "Jogador". O avatar só pode ser um já liberado pelo nível (o banco confere de novo e, acima
 * do nível, grava o padrão). O que a tela mostra depois é o que VOLTOU do banco.
 */
export function SeuNomeNoRanking({ eu, nivel, playerId, gravador, onSalvo }: {
  eu: MeuBloco; nivel: number; playerId: string; gravador: GravadorDoPerfil; onSalvo: () => void;
}) {
  const [aberto, setAberto] = useState(false);
  const [nome, setNome] = useState(eu.nome ?? "");
  const [avatar, setAvatar] = useState<Avatar>(eu.avatar && avatarLiberado(eu.avatar, nivel) ? eu.avatar : AVATAR_PADRAO);
  const [estado, setEstado] = useState<EstadoDoFormulario>({ tipo: "parado" });
  const liberados = AVATARES.filter((a) => avatarLiberado(a, nivel));
  const salvar = async (texto: string) => {
    sfxTap();
    const previa = validarNomeDoRanking(texto);
    if (!previa.ok) { setEstado({ tipo: "erro", texto: previa.motivo }); return; }
    setEstado({ tipo: "salvando" });
    const r = await gravador.salvar(playerId, texto, avatar);
    if (r.estado === "invalido") { setEstado({ tipo: "erro", texto: r.motivo }); return; }
    if (r.estado === "falhou") { setEstado({ tipo: "erro", texto: "Não deu para salvar agora. Tente de novo." }); return; }
    setNome(r.perfil.nome ?? "");
    if (r.perfil.avatar) setAvatar(r.perfil.avatar);
    setEstado({ tipo: "ok", texto: r.perfil.nome ? `Pronto! Você aparece como “${r.perfil.nome}”.` : "Pronto: você aparece como “Jogador”." });
    setAberto(false);
    onSalvo();
  };
  if (!aberto) {
    return (
      <div className="rk-meu-nome">
        <button className="rk-meu-nome-abrir" data-testid="rk-meu-nome-abrir" onClick={() => { sfxTap(); setEstado({ tipo: "parado" }); setAberto(true); }}>
          ✏️ {eu.nome ? "Editar seu nome no ranking" : "Mostrar seu nome no ranking"}
        </button>
        {estado.tipo === "ok" && <p className="rk-meu-nome-aviso ok" role="status">{estado.texto}</p>}
      </div>
    );
  }
  const salvando = estado.tipo === "salvando";
  return (
    <form className="rk-meu-nome aberto" aria-label="Seu nome no ranking" onSubmit={(e) => { e.preventDefault(); void salvar(nome); }}>
      <p className="rk-meu-nome-nota">
        <b>Seu nome no ranking</b> — opcional. Fica visível para todos que abrem o ranking. Sem ele, você aparece como “Jogador”, sem avatar.
      </p>
      <label className="rk-meu-nome-campo">
        <span>Nome (2 a {NOME_MAXIMO})</span>
        <input data-testid="rk-meu-nome-campo" value={nome} maxLength={NOME_MAXIMO * 2} autoComplete="off" spellCheck={false}
          onChange={(e) => { setNome(e.target.value); setEstado({ tipo: "parado" }); }} />
        <small aria-hidden>{tamanhoDoNome(nome.trim())}/{NOME_MAXIMO}</small>
      </label>
      <div className="rk-meu-nome-avatares" role="radiogroup" aria-label="Seu avatar no ranking">
        {liberados.map((a) => {
          const d = desenhoDoAvatar(a);
          return (
            <button key={a} type="button" role="radio" aria-checked={avatar === a} aria-label={d.rotulo} data-avatar={a}
              className={`rk-rosto${avatar === a ? " on" : ""}`} onClick={() => { sfxTap(); setAvatar(a); }}>
              <RostoDoAvatar d={d} />
            </button>
          );
        })}
      </div>
      {estado.tipo === "erro" && <p className="rk-meu-nome-aviso erro" role="alert">{estado.texto}</p>}
      <div className="rk-meu-nome-acoes">
        <button type="submit" className="btn gold" data-testid="rk-meu-nome-salvar" disabled={salvando}>{salvando ? "Salvando…" : "Salvar"}</button>
        {eu.nome && (
          <button type="button" className="btn" data-testid="rk-meu-nome-remover" disabled={salvando} onClick={() => void salvar("")}>Não mostrar meu nome</button>
        )}
        <button type="button" className="btn" disabled={salvando} onClick={() => { sfxTap(); setAberto(false); setEstado({ tipo: "parado" }); }}>Cancelar</button>
      </div>
    </form>
  );
}

const fonteInicial = (a: AbaDoRanking): FonteDoRanking => (a === "aparelho" || a === "recordes" ? a : "online");

export function Ranking({ progresso, leitor, leitorDeRecordes, onFechar, abaInicial = "semanal", gravadorDoPerfil = null, leitorLocal = lerRankingLocal }: {
  /** O progresso do banco (`meu_progresso`), para a aba "Meus recordes"; `null` = sem conta ou indisponível. */
  progresso: ProgressoDoJogador | null;
  /** O leitor do ranking; `null` = esta publicação não tem identidade (fica "sem conta"). */
  leitor: LeitorDeRanking | null;
  leitorDeRecordes: LeitorDeRecordes | null;
  onFechar: () => void;
  abaInicial?: AbaDoRanking;
  /** "Seu nome no ranking": `null` = sem identidade (ou demonstração) — o formulário não aparece. */
  gravadorDoPerfil?: GravadorDoPerfil | null;
  /** O ranking deste aparelho (padrão: o registro local real). */
  leitorLocal?: (periodo: PeriodoLocal) => LeituraDoRankingLocal;
}) {
  const [fonte, setFonte] = useState<FonteDoRanking>(() => fonteInicial(abaInicial));
  const [periodo, setPeriodo] = useState<PeriodoDoRanking>(abaInicial === "aparelho" || abaInicial === "recordes" ? "semanal" : abaInicial);
  const [leituras, setLeituras] = useState<Partial<Record<PeriodoDoRanking, LeituraDoRanking>>>({});
  const [locais, setLocais] = useState<Partial<Record<PeriodoLocal, LeituraDoRankingLocal>>>({});
  const [demo, setDemo] = useState<{ leitor: LeitorDeRanking; local: (p: PeriodoLocal) => LeituraDoRankingLocal; faixa: string } | null>(null);
  const [esperaDemo, setEsperaDemo] = useState(() => pedeDemoDoRanking());
  const fonteOnline = demo?.leitor ?? leitor;
  const fonteLocal = demo?.local ?? leitorLocal;

  useEffect(() => {
    if (!esperaDemo || !CARREGAR_DEMO) return;
    let vivo = true;
    void CARREGAR_DEMO().then((m) => {
      if (vivo) { setDemo({ leitor: m.leitorDeDemonstracao, local: m.rankingLocalDeDemonstracao, faixa: m.FAIXA_DA_DEMONSTRACAO }); setEsperaDemo(false); }
    });
    return () => { vivo = false; };
  }, [esperaDemo]);

  const carregar = useCallback((p: PeriodoDoRanking) => {
    setLeituras((l) => { const n = { ...l }; delete n[p]; return n; });
    if (!fonteOnline) { setLeituras((l) => ({ ...l, [p]: { estado: "sem-conta" } })); return () => {}; }
    let vivo = true;
    void fonteOnline.ler(p).then((r) => { if (vivo) setLeituras((l) => ({ ...l, [p]: r })); });
    return () => { vivo = false; };
  }, [fonteOnline]);

  // UMA leitura por período online, na primeira vez que ele aparece (e de novo só no "Tentar de novo").
  const online = fonte === "online";
  const jaTem = leituras[periodo] !== undefined;
  useEffect(() => {
    if (!online || esperaDemo || jaTem) return;
    return carregar(periodo);
  }, [online, periodo, esperaDemo, fonteOnline]);

  // Neste aparelho: leitura local (sem rede), uma por período enquanto a tela está aberta.
  useEffect(() => {
    if (fonte !== "aparelho" || esperaDemo || locais[periodo]) return;
    let r: LeituraDoRankingLocal;
    try { r = fonteLocal(periodo); } catch { r = { estado: "indisponivel" }; }
    setLocais((l) => ({ ...l, [periodo]: r }));
  }, [fonte, periodo, esperaDemo, fonteLocal]);

  const escolherFonte = (f: FonteDoRanking) => { sfxTap(); setFonte(f); };
  const escolherPeriodo = (p: PeriodoDoRanking) => { sfxTap(); setPeriodo(p); };
  // O formulário do nome só com conta lida (o bloco "eu" do banco e o id do próprio progresso) e fora da demonstração.
  const leituraAtual = online ? leituras[periodo] : undefined;
  const euDoBanco = leituraAtual?.estado === "ok" ? leituraAtual.ranking.eu : null;
  const podeEditarNome = !!gravadorDoPerfil && !demo && !!euDoBanco && !!progresso?.playerId;
  const recarregarTudo = () => { setLeituras({}); carregar(periodo); };
  const abaAtiva = fonte;
  return (
    <div className="ov" onClick={onFechar}>
      <div className="ovcard ranking" role="dialog" aria-modal="true" aria-labelledby="rk-titulo"
        onClick={(e) => e.stopPropagation()}>
        <h2 id="rk-titulo" className="rk-cabeca"><CoroaReal size={34} className="rk-cabeca-coroa" /><span className="rl-titulo rk-titulo">Ranking</span></h2>
        {demo && <p className="rk-demo" role="note">{demo.faixa}</p>}
        <div className="rk-abas" role="tablist" aria-label="Ranking">
          <span className="rk-grupo xp" role="presentation">
            <small aria-hidden>XP</small>
            <button role="tab" id="rk-aba-online" aria-selected={fonte === "online"} aria-controls="rk-painel"
              className={`rk-aba${fonte === "online" ? " on" : ""}`} onClick={() => escolherFonte("online")}>Online</button>
            <button role="tab" id="rk-aba-aparelho" aria-selected={fonte === "aparelho"} aria-controls="rk-painel"
              className={`rk-aba${fonte === "aparelho" ? " on" : ""}`} onClick={() => escolherFonte("aparelho")}>Neste aparelho</button>
          </span>
          <span className="rk-grupo pontos" role="presentation">
            <small aria-hidden>Pontos</small>
            <button role="tab" id="rk-aba-recordes" aria-selected={fonte === "recordes"} aria-controls="rk-painel"
              className={`rk-aba${fonte === "recordes" ? " on" : ""}`} onClick={() => escolherFonte("recordes")}>Meus recordes</button>
          </span>
        </div>
        {fonte !== "recordes" && (
          <div className="rk-periodos" role="radiogroup" aria-label="Período">
            {PERIODOS_DA_TELA.map((p) => (
              <button key={p.id} type="button" role="radio" aria-checked={periodo === p.id} data-periodo={p.id}
                className={`rk-periodo-botao${periodo === p.id ? " on" : ""}`} onClick={() => escolherPeriodo(p.id)}>{p.rotulo}</button>
            ))}
          </div>
        )}
        <div id="rk-painel" role="tabpanel" aria-labelledby={`rk-aba-${abaAtiva}`} className={`rk-painel ${fonte === "recordes" ? "pontos" : "xp"} fonte-${fonte}`}>
          {fonte === "online" && <ConteudoDoPeriodo periodo={periodo} leitura={esperaDemo ? undefined : leituras[periodo]} onTentar={() => carregar(periodo)} />}
          {fonte === "aparelho" && <ConteudoDoAparelho periodo={periodo} leitura={esperaDemo ? undefined : locais[periodo]} />}
          {fonte === "recordes" && <ConteudoDosRecordes progresso={progresso} leitor={leitorDeRecordes} />}
          {online && podeEditarNome && (
            <SeuNomeNoRanking eu={euDoBanco!} nivel={progresso!.nivel} playerId={progresso!.playerId!} gravador={gravadorDoPerfil!} onSalvo={recarregarTudo} />
          )}
        </div>
        <button className="btn gold rk-fechar" onClick={() => { sfxTap(); onFechar(); }}>Voltar</button>
      </div>
    </div>
  );
}
