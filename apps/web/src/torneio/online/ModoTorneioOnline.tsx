// O MINI-TORNEIO ONLINE — telas: entrada, lobby, chave ao vivo, mesa e fim.
//
// Carregado sob demanda (`lazy()` no App). Reaproveita a identidade visual do torneio solo (as
// classes `tn-*`, a Chave, o bicho de cada um) e a Mesa multiplayer de sempre: a partida de cada
// mesa é uma KingRoom comum, aberta pelo servidor do torneio só para quem senta nela.
//
// A TELA NÃO DECIDE NADA. Quem passou, quem caiu, a fase e o campeão vêm prontos do servidor; o
// texto de cada situação é escrito a partir do estado lido, sem conta nenhuma no cliente.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { sfxTap } from "../../audio/sounds.js";
import { AVATARES, desenhoDoAvatar, type Avatar } from "../../ui/avatares.js";
import { ORIGEM_DO_CONVITE } from "../../net/convite.js";
import { FORMATOS, mesasNaFase, type FormatoId } from "../formatos.js";
import { contracao } from "../telas.js";
import { useTorneioOnline, type TorneioOnline } from "./useTorneioOnline.js";
import { lerUltimoTorneio } from "./sessao.js";
import {
  contagem, ehFinal, mesasDaFaseLidas, minhaSituacao, nomeDaMesaOnline, participante, passou,
  type EstadoDoTorneio, type MesaLida,
} from "./estado.js";
import { MesaDoTorneioOnline } from "./MesaDoTorneioOnline.js";
import "../torneio.css";
import "./torneioOnline.css";

const toque = (f: () => void) => () => { sfxTap(); f(); };

/** O parâmetro do convite de torneio na URL: `?torneio=123456`. */
export const PARAMETRO_DO_TORNEIO = "torneio";
export const linkDoTorneio = (codigo: string) => `${ORIGEM_DO_CONVITE}/?${PARAMETRO_DO_TORNEIO}=${codigo}`;

export default function ModoTorneioOnline({
  nick, avatar, codigoInicial, onSair, onOpenAudio,
}: {
  nick: string;
  avatar: Avatar;
  /** Código vindo de um convite (link) — preenche o campo, nunca entra sozinho. */
  codigoInicial?: string | null;
  onSair: () => void;
  onOpenAudio: () => void;
}) {
  const t = useTorneioOnline();
  const sair = useCallback(() => { t.sair(); onSair(); }, [t, onSair]);
  const [mesaAberta, setMesaAberta] = useState<string | null>(null);
  const [mesasFechadas] = useState(() => new Set<string>());

  // A MESA ABRE SOZINHA quando o servidor a designa — a não ser que a pessoa a tenha fechado.
  const designada = t.minhaMesa;
  useEffect(() => {
    if (designada && !mesasFechadas.has(designada.mesaId)) setMesaAberta(designada.mesaId);
  }, [designada, mesasFechadas]);

  const fecharMesa = useCallback(() => {
    if (mesaAberta) mesasFechadas.add(mesaAberta);
    setMesaAberta(null);
  }, [mesaAberta, mesasFechadas]);

  if (t.indisponivel) {
    return <Moldura titulo="Mini-torneio online" onSair={onSair}><p className="tn-aviso" role="status">{t.indisponivel}</p></Moldura>;
  }

  if (designada && mesaAberta === designada.mesaId && t.estado) {
    return (
      <MesaDoTorneioOnline
        key={designada.codigo}
        codigo={designada.codigo}
        nick={nick}
        avatar={avatar}
        titulo={nomeDaMesaOnline(t.estado, t.estado.mesas.find((m) => m.id === designada.mesaId) ?? { fase: designada.fase, indice: 0 })}
        onVoltarAChave={fecharMesa}
        onOpenAudio={onOpenAudio}
      />
    );
  }

  if (!t.estado || t.conexao === "fora" || t.conexao === "erro" || t.conexao === "conectando") {
    return <TelaEntrada t={t} nick={nick} avatar={avatar} codigoInicial={codigoInicial} onSair={onSair} />;
  }

  const e = t.estado;
  const eu = t.voce?.participanteId ?? null;
  return (
    <Moldura titulo={FORMATOS[e.formato].nome} formato={e.formato} onSair={sair} rotuloSair={e.status === "lobby" ? "Sair" : "Início"}>
      {t.conexao === "reconectando" && <p className="tn-aviso" role="status">Reconectando ao torneio…</p>}
      {t.conexao === "encerrada" && <p className="tn-aviso" role="status">A conexão com o torneio foi encerrada.</p>}
      {t.recusa && <p className="tn-aviso" role="alert">{t.recusa}</p>}
      {e.status === "lobby"
        ? <TelaLobby t={t} e={e} eu={eu} />
        : <TelaAndamento e={e} eu={eu} designada={designada?.mesaId ?? null} onAbrirMesa={(id) => { mesasFechadas.delete(id); setMesaAberta(id); }} />}
    </Moldura>
  );
}

// ───────────────────────────── moldura ─────────────────────────────

function Moldura({ titulo, formato, onSair, rotuloSair = "Início", children }: {
  titulo: string; formato?: FormatoId; onSair: () => void; rotuloSair?: string; children: ReactNode;
}) {
  return (
    <div className="tn tno">
      <header className="tn-topo">
        <button className="tn-voltar" onClick={toque(onSair)}>← {rotuloSair}</button>
        <span className="tn-marca">{formato ? `${FORMATOS[formato].nome} online` : "Mini-torneio online"}</span>
      </header>
      <main className="tn-corpo" aria-label={titulo}>{children}</main>
    </div>
  );
}

// ───────────────────────────── entrada ─────────────────────────────

function TelaEntrada({ t, nick, avatar, codigoInicial, onSair }: {
  t: TorneioOnline; nick: string; avatar: Avatar; codigoInicial?: string | null; onSair: () => void;
}) {
  const [codigo, setCodigo] = useState(codigoInicial ?? "");
  const ultimo = useMemo(() => lerUltimoTorneio(), []);
  const ocupado = t.conexao === "conectando";
  return (
    <Moldura titulo="Mini-torneio online" onSair={onSair}>
      <h1 className="tn-h1">Mini-torneio online</h1>
      <p className="tn-sub">Amigos de verdade e bots na mesma chave. Mesas de 4, as 10 mãos oficiais, os <b>2 primeiros</b> de cada mesa avançam.</p>
      {t.erro && <p className="tn-aviso" role="alert">{t.erro}</p>}
      {ocupado && <p className="tn-sub" role="status">Conectando…</p>}
      <div className="tn-formatos">
        {(["mini16", "copa32"] as const).map((id) => {
          const f = FORMATOS[id];
          return (
            <button
              key={id}
              className={`tn-formato tn-formato-${id}`}
              disabled={ocupado}
              aria-label={`Criar ${f.nome} online: ${f.participantes} participantes`}
              onClick={toque(() => t.criar(id, nick, avatar))}
            >
              <span className="tn-formato-nome">Criar {f.nome}</span>
              <span className="tn-formato-num">{f.participantes}</span>
              <span className="tn-formato-fases">{f.fases.join(" → ")}</span>
            </button>
          );
        })}
      </div>
      <div className="tno-entrar">
        <label className="hm-campo">
          <span>Código do torneio</span>
          <input
            value={codigo}
            onChange={(ev) => setCodigo(ev.target.value.replace(/\D/g, "").slice(0, 6))}
            placeholder="000000"
            inputMode="numeric"
            autoComplete="one-time-code"
            spellCheck={false}
            aria-label="Código do torneio"
          />
        </label>
        <button className="btn gold" disabled={ocupado || codigo.length !== 6} onClick={toque(() => t.entrar(codigo, nick, avatar))}>
          Entrar no torneio
        </button>
        {ultimo && ultimo !== codigo && (
          <button className="tn-continuar" disabled={ocupado} onClick={toque(() => t.entrar(ultimo, nick, avatar))}>
            ↩ Voltar ao torneio {ultimo}
          </button>
        )}
      </div>
    </Moldura>
  );
}

// ───────────────────────────── lobby ─────────────────────────────

function TelaLobby({ t, e, eu }: { t: TorneioOnline; e: EstadoDoTorneio; eu: number | null }) {
  const eu_ = e.participantes.find((p) => p.id === eu);
  const souAnfitriao = !!t.voce?.anfitriao;
  const { humanos, bots } = contagem(e);
  const [aviso, setAviso] = useState<string | null>(null);
  const convidar = async () => {
    const link = linkDoTorneio(e.codigo);
    const texto = `Vem jogar o mini-torneio do KING comigo 👑\nCódigo: ${e.codigo}\n${link}`;
    try {
      if (navigator.share) { await navigator.share({ text: texto }); return; }
      await navigator.clipboard.writeText(texto);
      setAviso("Convite copiado.");
    } catch {
      setAviso(`Código do torneio: ${e.codigo}`);
    }
  };
  return (
    <>
      <div className="tno-codigo">
        <span className="tno-codigo-rotulo">Código do torneio</span>
        <span className="tno-codigo-num" aria-label={`Código ${e.codigo.split("").join(" ")}`}>{e.codigo}</span>
        <button className="btn violet" onClick={toque(() => { void convidar(); })}>Convidar</button>
      </div>
      {aviso && <p className="tn-sub" role="status">{aviso}</p>}
      <p className="tn-sub" role="status">
        <b>{humanos}</b> {humanos === 1 ? "humano confirmado" : "humanos confirmados"} · <b>{bots}</b> {bots === 1 ? "vaga vira bot" : "vagas viram bots"} · {e.capacidade} no total
      </p>
      <ul className="tn-elenco tno-inscritos" aria-label="Inscritos">
        {e.participantes.map((p) => (
          <li key={p.id} className={`tno-inscrito ${p.id === eu ? "tn-eu" : ""}`}>
            <span className="tn-av" role="img" aria-label={desenhoDoAvatar(p.avatar).rotulo}>{desenhoDoAvatar(p.avatar).glifo}</span>
            <span className="tn-nome">{p.nome}{p.id === eu && " (você)"}</span>
            {p.anfitriao && <span className="tno-selo" title="Anfitrião">anfitrião</span>}
            <span className={`tno-estado ${p.confirmado ? "tno-ok" : ""}`}>{p.confirmado ? "✓ confirmado" : "aguardando"}</span>
            {!p.conectado && <span className="tno-off">desconectado</span>}
          </li>
        ))}
      </ul>
      <div className="tno-bichos" role="radiogroup" aria-label="Seu avatar no torneio">
        {AVATARES.map((id) => {
          const d = desenhoDoAvatar(id);
          const marcado = eu_?.avatar === id;
          return (
            <button key={id} type="button" role="radio" aria-checked={marcado} aria-label={d.rotulo}
              className={`hm-av ${marcado ? "tno-av-marcado" : ""}`} onClick={toque(() => t.escolherAvatar(id))}>
              {d.glifo}
            </button>
          );
        })}
      </div>
      <div className="tn-acoes">
        <button className={`btn ${eu_?.confirmado ? "violet" : "gold"}`} onClick={toque(() => t.confirmar(!eu_?.confirmado))}>
          {eu_?.confirmado ? "Cancelar confirmação" : "✓ Confirmar participação"}
        </button>
        {souAnfitriao && (
          <button className="btn gold" disabled={humanos < 2} onClick={toque(t.iniciar)}>
            ▶ Iniciar torneio
          </button>
        )}
      </div>
      <p className="tn-sub">
        {souAnfitriao
          ? humanos < 2 ? "Você pode iniciar com pelo menos 2 humanos confirmados." : "Ao iniciar, o elenco fecha: quem não confirmou fica de fora e as vagas viram bots."
          : "O anfitrião inicia quando todos estiverem prontos."}
      </p>
    </>
  );
}

// ───────────────────────────── andamento e fim ─────────────────────────────

function TelaAndamento({ e, eu, designada, onAbrirMesa }: {
  e: EstadoDoTorneio; eu: number | null; designada: string | null; onAbrirMesa: (mesaId: string) => void;
}) {
  const f = FORMATOS[e.formato];
  const s = minhaSituacao(e, eu);
  const { humanos, bots } = contagem(e);
  const campeao = e.campeao !== null ? participante(e, e.campeao) : undefined;
  let faixa: ReactNode;
  switch (s.tipo) {
    case "jogando":
      faixa = (
        <div className="tno-faixa tno-faixa-jogar" role="status">
          <span>Sua mesa: <b>{nomeDaMesaOnline(e, s.mesa)}</b>{s.mesa.estado === "jogando" ? " — em jogo" : " — abrindo…"}</span>
          {designada === s.mesa.id && <button className="btn gold" onClick={toque(() => onAbrirMesa(s.mesa.id))}>▶ Ir para a mesa</button>}
        </div>
      );
      break;
    case "aguardando":
      faixa = <p className="tno-faixa" role="status">Você avançou! Aguardando outras mesas terminarem {contracao("a", f.fases[s.faseConcluida])}…</p>;
      break;
    case "eliminado":
      faixa = <p className="tno-faixa tno-faixa-caiu" role="status">Você foi eliminado {contracao("em", f.fases[s.fase])}. A chave continua aqui.</p>;
      break;
    case "campeao":
      faixa = <p className="tno-faixa tno-faixa-campeao" role="status">♛ {f.tituloDoCampeao} {f.fraseDaVitoria}</p>;
      break;
    case "encerrado":
      faixa = <p className="tno-faixa tno-faixa-campeao" role="status">♛ Campeão: <b>{campeao?.nome ?? "—"}</b>{campeao && !campeao.humano ? " (bot)" : ""}</p>;
      break;
    case "interrompido":
      faixa = <p className="tno-faixa tno-faixa-caiu" role="alert">O torneio foi encerrado sem campeão: {s.motivo || "interrompido"}.</p>;
      break;
    default:
      faixa = null;
  }
  return (
    <>
      <p className="tn-fase-rotulo">
        {e.status === "andamento" ? `${f.fases[e.fase]} · fase ${e.fase + 1} de ${f.fases.length}` : "Resultado final"}
        {" · "}{humanos} humanos e {bots} bots
      </p>
      {faixa}
      {/* No fim, quem caiu no caminho também vê quem levou o título — a chave é de todos. */}
      {e.status === "encerrado" && s.tipo === "eliminado" && (
        <p className="tno-faixa tno-faixa-campeao" role="status">
          ♛ Campeão: <b>{campeao?.nome ?? "—"}</b>{campeao && !campeao.humano ? " (bot)" : ""}
        </p>
      )}
      <ChaveOnline e={e} eu={eu} />
    </>
  );
}

/** A chave ao vivo: todas as fases, cada mesa com estado, quem passou (✓) e os pontos do servidor. */
export function ChaveOnline({ e, eu }: { e: EstadoDoTorneio; eu: number | null }) {
  const f = FORMATOS[e.formato];
  return (
    <div className="tn-chave" role="region" aria-label={`Chave ${f.doNome}`} tabIndex={0}>
      {f.fases.map((nomeDaFase, fase) => {
        const mesas = mesasDaFaseLidas(e, fase);
        const vagas = mesasNaFase(f, fase);
        return (
          <section key={fase} className="tn-col" aria-label={nomeDaFase}>
            <h3 className="tn-col-titulo">{nomeDaFase}</h3>
            <div className="tn-col-mesas">
              {Array.from({ length: vagas }, (_, i) => {
                const m = mesas.find((x) => x.indice === i);
                const nome = nomeDaMesaOnline(e, { fase, indice: i });
                return m ? <CartaoDaMesaOnline key={i} e={e} m={m} eu={eu} /> : (
                  <div key={i} className="tn-mesa tn-mesa-vaga" aria-label={`${nome}: a definir`}>
                    <span className="tn-mesa-nome">{nome}</span>
                    <span className="tn-vaga">a definir</span>
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}

const ESTADO_DA_MESA: Record<MesaLida["estado"], string> = { pendente: "aguardando", jogando: "em jogo", encerrada: "encerrada" };

function CartaoDaMesaOnline({ e, m, eu }: { e: EstadoDoTorneio; m: MesaLida; eu: number | null }) {
  const minha = eu !== null && m.assentos.includes(eu);
  const final = ehFinal(e, m);
  const ordem = m.ordem.length ? m.ordem : m.assentos;
  return (
    <div className={`tn-mesa ${minha ? "tn-meu-caminho" : ""}`} aria-label={`${nomeDaMesaOnline(e, m)}${minha ? " — a sua mesa" : ""}, ${ESTADO_DA_MESA[m.estado]}`}>
      <span className="tn-mesa-nome">{nomeDaMesaOnline(e, m)} <em className={`tno-mesa-${m.estado}`}>· {ESTADO_DA_MESA[m.estado]}</em></span>
      <ol className="tn-mesa-lista">
        {ordem.map((id) => {
          const p = participante(e, id);
          const foi = m.ordem.length > 0 && passou(e, m, id);
          const pts = m.ordem.length ? m.pontos[m.assentos.indexOf(id)] : null;
          return (
            <li key={id} className={`tn-linha ${foi ? "tn-passou" : ""} ${m.ordem.length && !foi ? "tn-caiu" : ""} ${id === eu ? "tn-eu" : ""}`}>
              <span className="tn-av" aria-hidden>{desenhoDoAvatar(p?.avatar).glifo}</span>
              <span className="tn-nome">{p?.nome ?? "?"}{p && !p.humano && <span className="tn-bot"> bot</span>}</span>
              {pts !== null && pts !== undefined && <span className="tn-pts">{pts}</span>}
              {foi && (final ? <span className="tn-selo" aria-label="campeão">♛</span> : <span className="tn-selo" aria-label="avança">✓</span>)}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
