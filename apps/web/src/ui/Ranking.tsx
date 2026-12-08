// RANKING (07/12/2026) — Semanal, Mensal e Histórico de XP entre jogadores, e "Meus recordes".
//
// Duas famílias, separadas à vista:
//   • XP (PROGRESSÃO) — Semanal / Mensal / Histórico: o XP que o SERVIDOR lançou no ledger, somado pelo
//     banco no período de São Paulo (`public.ranking_xp`). A tela não calcula posição, nível nem desempate.
//   • PONTOS (COMPETITIVO) — Meus recordes: o Top 3 de pontuação final (Solo neste aparelho e Online da
//     conta) e a evolução — o mesmo conteúdo da tela 🏆 (`ConteudoDosRecordes`).
//
// Nunca inventa: sem conta, explica como entrar; sem conexão ou sem a migração, diz "indisponível". Os dados
// de exemplo só existem com `VITE_KING_DEMO_XP=1` (builds de teste) e `?demo-ranking`, com a faixa
// "DEMONSTRAÇÃO" — no build de produção o módulo de exemplo nem entra no pacote.
import { useCallback, useEffect, useState } from "react";
import { sfxTap } from "../audio/sounds.js";
import { Crown } from "./Crown.js";
import { RostoDoAvatar } from "./RostoDoAvatar.js";
import { AVATARES, AVATAR_PADRAO, avatarLiberado, desenhoDoAvatar, type Avatar } from "./avatares.js";
import { NOME_MAXIMO, tamanhoDoNome, validarNomeDoRanking, type GravadorDoPerfil } from "../auth/perfilDoRanking.js";
import { ConteudoDosRecordes } from "./Recordes.js";
import { rotuloDoPeriodo, type LeitorDeRanking, type LeituraDoRanking, type LinhaDoRanking, type MeuBloco, type PeriodoDoRanking }
  from "../auth/ranking.js";
import type { LeitorDeRecordes } from "../auth/recordes.js";
import type { ProgressoDoJogador } from "../auth/progresso.js";
import "./ranking.css";

/** O módulo de exemplo: existe só nos builds de teste. Em produção, `null` e o `import()` some do pacote. */
const CARREGAR_DEMO = import.meta.env.VITE_KING_DEMO_XP === "1" ? () => import("./rankingDemo.js") : null;
/** Pede a demonstração? Só com o build de teste E `?demo-ranking` no endereço. */
export function pedeDemoDoRanking(): boolean {
  if (!CARREGAR_DEMO) return false;
  try { return new URLSearchParams(globalThis.location?.search ?? "").has("demo-ranking"); } catch { return false; }
}

export type AbaDoRanking = PeriodoDoRanking | "recordes";
const ABAS_DE_XP: ReadonlyArray<{ id: PeriodoDoRanking; rotulo: string }> = [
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

function Rosto({ avatar }: { avatar: LinhaDoRanking["avatar"] }) {
  const d = desenhoDoAvatar(avatar ?? undefined);
  return <span className={`rk-rosto${avatar ? "" : " sem"}`} aria-hidden>{avatar ? <RostoDoAvatar d={d} /> : "?"}</span>;
}

function Linha({ l, minha }: { l: LinhaDoRanking; minha: boolean }) {
  const medalha = l.posicao <= 3 ? MEDALHA[l.posicao - 1] : null;
  return (
    <li className={`rk-linha${medalha ? ` ${medalha}` : ""}${minha ? " minha" : ""}`}
      aria-label={`${l.posicao}º, ${nomeDe(l.nome)}${minha ? " (você)" : ""}, nível ${l.nivel}, ${NUM.format(l.xp)} XP`}>
      <span className="rk-pos" aria-hidden>
        {l.posicao === 1 && <span className="rk-coroa"><Crown size={18} /></span>}
        {l.posicao}º
      </span>
      <Rosto avatar={l.avatar} />
      <span className="rk-quem">
        <b className="rk-nome">{nomeDe(l.nome)}{minha && <em> · você</em>}</b>
        <span className="rk-nivel">Nível {l.nivel}</span>
      </span>
      <span className="rk-xp">{NUM.format(l.xp)}<small> XP</small></span>
    </li>
  );
}

/** A LINHA FIXA do próprio jogador, no pé da lista: posição, XP e quanto falta para passar o próximo. */
function MinhaLinha({ eu, periodo }: { eu: MeuBloco; periodo: PeriodoDoRanking }) {
  return (
    <div className="rk-eu" role="status" aria-label="Sua posição">
      <span className="rk-pos">{eu.posicao ? `${eu.posicao}º` : "—"}</span>
      <Rosto avatar={eu.avatar} />
      <span className="rk-quem">
        <b className="rk-nome">Você{eu.nome ? <em> · {eu.nome}</em> : null}</b>
        <span className="rk-falta">
          {eu.posicao === null
            ? `Sem XP ${DO_PERIODO[periodo]}: uma partida online completa já coloca você no ranking.`
            : eu.faltam === null
              ? "Você lidera! Ninguém à sua frente."
              : `Faltam ${NUM.format(eu.faltam)} XP para passar o ${eu.posicao - 1}º`}
        </span>
      </span>
      <span className="rk-xp">{NUM.format(eu.xp)}<small> XP</small></span>
    </div>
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
          O ranking é das <b>partidas online</b>: o XP é confirmado pelo servidor e fica na sua conta. Jogue uma partida
          online com outras pessoas — a conta de convidado é criada na hora — para aparecer aqui.
        </p>
        <p className="rk-nota">Partidas contra os bots contam só para "Meus recordes", neste aparelho.</p>
      </div>
    );
  }
  if (leitura.estado === "indisponivel") {
    const offline = typeof navigator !== "undefined" && navigator.onLine === false;
    return (
      <div className="rk-corpo">
        <p className="rk-aviso">{offline ? "Sem conexão: o ranking precisa de internet." : "Ranking indisponível agora."}</p>
        <button className="rk-tentar" onClick={() => { sfxTap(); onTentar(); }}>Tentar de novo</button>
      </div>
    );
  }
  const { ranking } = leitura;
  const eu = ranking.eu;
  const minhaPosicao = eu?.noTopo ? eu.posicao : null;
  return (
    <div className="rk-corpo">
      <p className="rk-periodo">
        <span>{rotuloDoPeriodo(ranking)}</span>
        {ranking.total > 0 && <span className="rk-total">{NUM.format(ranking.total)} {ranking.total === 1 ? "jogador" : "jogadores"}</span>}
      </p>
      {ranking.topo.length === 0
        ? <p className="rk-aviso rk-vazio">{VAZIO[periodo]}</p>
        : (
          <ol className="rk-lista" aria-label={`Ranking ${periodo}`}>
            {ranking.topo.map((l) => <Linha key={l.posicao} l={l} minha={l.posicao === minhaPosicao} />)}
          </ol>
        )}
      {eu && <MinhaLinha eu={eu} periodo={periodo} />}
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
        <b>Seu nome no ranking</b> — opcional. Fica visível para todos que abrem o ranking. Sem ele, você aparece como “Jogador”.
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

export function Ranking({ progresso, leitor, leitorDeRecordes, onFechar, abaInicial = "semanal", gravadorDoPerfil = null }: {
  /** O progresso do banco (`meu_progresso`), para a aba "Meus recordes"; `null` = sem conta ou indisponível. */
  progresso: ProgressoDoJogador | null;
  /** O leitor do ranking; `null` = esta publicação não tem identidade (fica "sem conta"). */
  leitor: LeitorDeRanking | null;
  leitorDeRecordes: LeitorDeRecordes | null;
  onFechar: () => void;
  abaInicial?: AbaDoRanking;
  /** "Seu nome no ranking": `null` = sem identidade (ou demonstração) — o formulário não aparece. */
  gravadorDoPerfil?: GravadorDoPerfil | null;
}) {
  const [aba, setAba] = useState<AbaDoRanking>(abaInicial);
  const [leituras, setLeituras] = useState<Partial<Record<PeriodoDoRanking, LeituraDoRanking>>>({});
  const [demo, setDemo] = useState<{ leitor: LeitorDeRanking; faixa: string } | null>(null);
  const [esperaDemo, setEsperaDemo] = useState(() => pedeDemoDoRanking());
  const fonte = demo?.leitor ?? leitor;

  useEffect(() => {
    if (!esperaDemo || !CARREGAR_DEMO) return;
    let vivo = true;
    void CARREGAR_DEMO().then((m) => { if (vivo) { setDemo({ leitor: m.leitorDeDemonstracao, faixa: m.FAIXA_DA_DEMONSTRACAO }); setEsperaDemo(false); } });
    return () => { vivo = false; };
  }, [esperaDemo]);

  const carregar = useCallback((p: PeriodoDoRanking) => {
    setLeituras((l) => { const n = { ...l }; delete n[p]; return n; });
    if (!fonte) { setLeituras((l) => ({ ...l, [p]: { estado: "sem-conta" } })); return () => {}; }
    let vivo = true;
    void fonte.ler(p).then((r) => { if (vivo) setLeituras((l) => ({ ...l, [p]: r })); });
    return () => { vivo = false; };
  }, [fonte]);

  // UMA leitura por aba, na primeira vez que ela aparece (e de novo só no "Tentar de novo").
  const periodo = aba === "recordes" ? null : aba;
  const jaTem = periodo ? leituras[periodo] !== undefined : true;
  useEffect(() => {
    if (!periodo || esperaDemo || jaTem) return;
    return carregar(periodo);
  }, [periodo, esperaDemo, fonte]);

  const escolher = (a: AbaDoRanking) => { sfxTap(); setAba(a); };
  // O formulário do nome só com conta lida (o bloco "eu" do banco e o id do próprio progresso) e fora da demonstração.
  const leituraAtual = periodo ? leituras[periodo] : undefined;
  const euDoBanco = leituraAtual?.estado === "ok" ? leituraAtual.ranking.eu : null;
  const podeEditarNome = !!gravadorDoPerfil && !demo && !!euDoBanco && !!progresso?.playerId;
  const recarregarTudo = () => { setLeituras({}); if (periodo) carregar(periodo); };
  return (
    <div className="ov" onClick={onFechar}>
      <div className="ovcard ranking" role="dialog" aria-modal="true" aria-labelledby="rk-titulo"
        onClick={(e) => e.stopPropagation()}>
        <h2 id="rk-titulo"><span aria-hidden>🏅</span> Ranking</h2>
        {demo && <p className="rk-demo" role="note">{demo.faixa}</p>}
        <div className="rk-abas" role="tablist" aria-label="Ranking">
          <span className="rk-grupo xp" role="presentation">
            <small aria-hidden>XP</small>
            {ABAS_DE_XP.map((a) => (
              <button key={a.id} role="tab" id={`rk-aba-${a.id}`} aria-selected={aba === a.id} aria-controls="rk-painel"
                className={`rk-aba${aba === a.id ? " on" : ""}`} onClick={() => escolher(a.id)}>{a.rotulo}</button>
            ))}
          </span>
          <span className="rk-grupo pontos" role="presentation">
            <small aria-hidden>Pontos</small>
            <button role="tab" id="rk-aba-recordes" aria-selected={aba === "recordes"} aria-controls="rk-painel"
              className={`rk-aba${aba === "recordes" ? " on" : ""}`} onClick={() => escolher("recordes")}>Meus recordes</button>
          </span>
        </div>
        <div id="rk-painel" role="tabpanel" aria-labelledby={`rk-aba-${aba}`} className={`rk-painel ${aba === "recordes" ? "pontos" : "xp"}`}>
          {periodo
            ? <ConteudoDoPeriodo periodo={periodo} leitura={esperaDemo ? undefined : leituras[periodo]} onTentar={() => carregar(periodo)} />
            : <ConteudoDosRecordes progresso={progresso} leitor={leitorDeRecordes} />}
          {periodo && podeEditarNome && (
            <SeuNomeNoRanking eu={euDoBanco!} nivel={progresso!.nivel} playerId={progresso!.playerId!} gravador={gravadorDoPerfil!} onSalvo={recarregarTudo} />
          )}
        </div>
        <button className="btn gold rk-fechar" onClick={() => { sfxTap(); onFechar(); }}>Voltar</button>
      </div>
    </div>
  );
}
