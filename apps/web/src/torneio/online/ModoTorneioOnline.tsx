// O MINI-TORNEIO ONLINE — telas: entrada, lobby, chave ao vivo, mesa e fim.
//
// Carregado sob demanda (`lazy()` no App). Reaproveita a identidade visual do torneio solo (as
// classes `tn-*`, a Chave, o bicho de cada um) e a Mesa multiplayer de sempre: a partida de cada
// mesa é uma KingRoom comum, aberta pelo servidor do torneio só para quem senta nela.
//
// A TELA NÃO DECIDE NADA. Quem passou, quem caiu, a fase e o campeão vêm prontos do servidor; o
// texto de cada situação é escrito a partir do estado lido, sem conta nenhuma no cliente.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { sfxTap } from "../../audio/sounds.js";
import { AVATARES, desenhoDoAvatar, type Avatar } from "../../ui/avatares.js";
import { ORIGEM_DO_CONVITE } from "../../net/convite.js";
import { FORMATOS, mesasNaFase, type FormatoId } from "../formatos.js";
import { contracao } from "../telas.js";
import { useTorneioOnline, type TorneioOnline } from "./useTorneioOnline.js";
import {
  contagem, ehFinal, mesasDaFaseLidas, minhaSituacao, nomeDaMesaOnline, participante, passou, podioOficial,
  type EstadoDoTorneio, type MesaLida,
} from "./estado.js";
import { MesaDoTorneioOnline } from "./MesaDoTorneioOnline.js";
import { Confetes, TrofeuDoCampeao } from "../ConquistaFinal.js";

/** A festa da conquista só na PRIMEIRA vez que a pessoa vê o fim DESTE torneio (recarregar não repete). */
function primeiraVezNoFim(codigo: string): boolean {
  try {
    const k = `king:festa-torneio:${codigo}`;
    if (sessionStorage.getItem(k)) return false;
    sessionStorage.setItem(k, "1");
    return true;
  } catch { return false; }
}
import { RegraDosHumanos } from "../../ui/RegraDosHumanos.js";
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

  // A consulta à chave durante a partida: o código da mesa sobre a qual ela foi aberta, ou nada.
  const [consultaEm, setConsultaEm] = useState<string | null>(null);
  const fecharConsulta = useCallback(() => setConsultaEm(null), []);

  if (t.indisponivel) {
    return <Moldura titulo="Mini-torneio online" onSair={onSair}><p className="tn-aviso" role="status">{t.indisponivel}</p></Moldura>;
  }

  if (designada && mesaAberta === designada.mesaId && t.estado) {
    // CONSULTAR A CHAVE SEM SAIR DA PARTIDA. O painel é um IRMÃO da Mesa, depois dela no mesmo
    // fragmento: abrir e fechar não muda a posição nem a `key` da Mesa, então o React não a
    // desmonta — a sala, o socket, o relógio e a mão seguem exatamente onde estavam. A consulta
    // vale para ESTA mesa (o código dela): se o servidor abrir outra mesa, ela some sozinha.
    return (
      <>
        <MesaDoTorneioOnline
          key={designada.codigo}
          codigo={designada.codigo}
          nick={nick}
          avatar={avatar}
          titulo={nomeDaMesaOnline(t.estado, t.estado.mesas.find((m) => m.id === designada.mesaId) ?? { fase: designada.fase, indice: 0 })}
          onVoltarAChave={fecharMesa}
          onOpenAudio={onOpenAudio}
          onConsultarChave={() => setConsultaEm(designada.codigo)}
          consultaAberta={consultaEm === designada.codigo}
          onFecharConsulta={fecharConsulta}
        />
        {consultaEm === designada.codigo && (
          <ConsultaDaChave
            e={t.estado}
            eu={t.voce?.participanteId ?? null}
            atual={designada.mesaId}
            reconectando={t.conexao === "reconectando"}
            onFechar={fecharConsulta}
          />
        )}
      </>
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
      {t.conexao === "encerrada" && <p className="tn-aviso" role="status">{t.aviso ?? "A conexão com o torneio foi encerrada."}</p>}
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
  // Vem do hook, e não de uma leitura única: quando o servidor confirma que o torneio guardado não
  // existe mais, o "Voltar ao torneio" some na hora, sem recarregar.
  const ultimo = t.ultimo;
  const ocupado = t.conexao === "conectando";
  return (
    <Moldura titulo="Mini-torneio online" onSair={onSair}>
      <h1 className="tn-h1">Mini-torneio online</h1>
      <p className="tn-sub">Amigos de verdade e bots na mesma chave. Mesas de 4, as 10 mãos oficiais, os <b>2 primeiros</b> de cada mesa avançam.</p>
      <RegraDosHumanos detalhe="as vagas sem humano viram bots" />
      {t.erro && <p className="tn-aviso" role="alert">{t.erro}</p>}
      {t.aviso && <p className="tn-sub tno-prazo" role="status">{t.aviso}</p>}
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
      {humanos < 2 && <RegraDosHumanos detalhe={`confirmados agora: ${humanos}`} />}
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
      {podioOficial(e) && campeao ? (
        // A CONQUISTA (referência aprovada em 27/11/2026): a chave ao lado da taça, da placa do campeão e
        // do pódio OFICIAL do servidor — o mesmo desenho do mini-torneio contra bots.
        <ConquistaOnline e={e} eu={eu} campeao={campeao} />
      ) : (
        <>
          <PodioOnline e={e} eu={eu} />
          <ChaveOnline e={e} eu={eu} />
        </>
      )}
    </>
  );
}

function ConquistaOnline({ e, eu, campeao }: { e: EstadoDoTorneio; eu: number | null; campeao: NonNullable<ReturnType<typeof participante>> }) {
  const [festa] = useState(() => primeiraVezNoFim(e.codigo));
  return (
    <div className="tn-conquista">
      {festa && <Confetes />}
      <div className="tn-conquista-chave"><ChaveOnline e={e} eu={eu} /></div>
      <div className="tn-conquista-trofeu">
        <TrofeuDoCampeao campeao={{ nome: campeao.nome, avatar: campeao.avatar, bot: !campeao.humano }} />
        <p className="tn-resultado-rotulo" aria-hidden>RESULTADO FINAL</p>
        <PodioOnline e={e} eu={eu} />
      </div>
    </div>
  );
}

const MEDALHA = { 1: "🥇", 2: "🥈", 3: "🥉", 4: "🏅" } as const;
const TITULO_DO_LUGAR = { 1: "Campeão", 2: "Vice-campeão", 3: "3º lugar", 4: "4º lugar" } as const;

/**
 * O PÓDIO — os quatro da mesa final, na ordem oficial do servidor (`podioOficial`). Igual para todo
 * participante: só o destaque "(você)" muda. Sem pódio coerente, não desenha nada — a chave continua.
 */
export function PodioOnline({ e, eu }: { e: EstadoDoTorneio; eu: number | null }) {
  const podio = podioOficial(e);
  if (!podio) return null;
  return (
    <ol className="tno-podio" aria-label="Pódio final">
      {podio.map((l) => {
        const d = desenhoDoAvatar(l.participante?.avatar);
        const nome = l.participante?.nome ?? "?";
        const bot = l.participante ? !l.participante.humano : false;
        return (
          <li
            key={l.id}
            className={["tno-lugar", `tno-lugar-${l.posicao}`, l.id === eu && "tn-eu"].filter(Boolean).join(" ")}
            aria-label={`${l.posicao}º lugar${l.posicao === 1 ? ", campeão" : ""}: ${nome}${bot ? " (bot)" : ""}${l.id === eu ? " — você" : ""}${l.pontos !== null ? `, ${l.pontos} pontos na final` : ""}`}
          >
            <span className="tno-medalha" aria-hidden>{MEDALHA[l.posicao]}</span>
            <span className="tno-lugar-titulo" aria-hidden>{TITULO_DO_LUGAR[l.posicao]}</span>
            <span className="tn-av" aria-hidden>{d.glifo}</span>
            <span className="tno-lugar-nome" aria-hidden>{nome}{bot && <span className="tn-bot"> bot</span>}{l.id === eu && " (você)"}</span>
            {l.pontos !== null && <span className="tno-lugar-pts" aria-hidden>{l.pontos}</span>}
          </li>
        );
      })}
    </ol>
  );
}

/** A chave ao vivo: todas as fases, cada mesa com estado, quem passou (✓) e os pontos do servidor. */
export function ChaveOnline({ e, eu, atual = null }: {
  e: EstadoDoTorneio;
  eu: number | null;
  /** A mesa em que a pessoa está jogando AGORA (na consulta durante a partida), em destaque. */
  atual?: string | null;
}) {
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
                return m ? <CartaoDaMesaOnline key={i} e={e} m={m} eu={eu} agora={m.id === atual} /> : (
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

/** O aviso fixo da consulta: o servidor não espera por quem está olhando a chave. */
export const AVISO_DA_CONSULTA = "O tempo da partida continua enquanto você consulta a chave.";

/**
 * A CHAVE POR CIMA DA PARTIDA — consulta, não pausa.
 *
 * Mostra a MESMA `ChaveOnline` da tela do torneio, lida do MESMO estado sincronizado (`t.estado`):
 * nenhuma conexão nova, nenhum pedido ao servidor, nenhum dado além do que a chave já mostra — nomes,
 * bichos, estado de cada mesa e, só nas mesas ENCERRADAS, os pontos e quem avançou. Nada de cartas,
 * nem de placar parcial de mesa em jogo. Quando o servidor muda a chave, ela muda aqui, aberta.
 *
 * Enquanto está aberta, o teclado é DELA: a Mesa por baixo escuta o `window` e jogaria carta com
 * Enter/setas — a consulta segura as teclas na captura (Tab, Enter e Espaço seguem funcionando nos
 * próprios botões, que são ação padrão do navegador). O VOLTAR do Android fecha a consulta em vez de
 * sair da mesa — quem decide isso é a MesaDoTorneioOnline, dona do VOLTAR da mesa (`consultaAberta`):
 * um segundo ouvinte de `popstate` aqui não roda antes do dela. Ao fechar, o foco volta para quem a
 * abriu (o "🏆 Chave").
 */
export function ConsultaDaChave({ e, eu, atual, reconectando, onFechar }: {
  e: EstadoDoTorneio;
  eu: number | null;
  atual: string | null;
  reconectando: boolean;
  onFechar: () => void;
}) {
  const caixa = useRef<HTMLDivElement>(null);
  const voltar = useRef<HTMLButtonElement>(null);
  const fechar = useRef(onFechar);
  fechar.current = onFechar;

  useEffect(() => {
    const quemAbriu = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    voltar.current?.focus();
    caixa.current?.querySelector(".tno-mesa-agora")?.scrollIntoView?.({ block: "nearest", inline: "nearest" });

    const teclas = (ev: KeyboardEvent) => {
      ev.stopPropagation();
      if (ev.key === "Escape") { ev.preventDefault(); fechar.current(); return; }
      if (ev.key !== "Tab" || !caixa.current) return;
      const focaveis = [...caixa.current.querySelectorAll<HTMLElement>("button, [tabindex]:not([tabindex='-1'])")];
      if (!focaveis.length) return;
      const [primeiro, ultimo] = [focaveis[0], focaveis[focaveis.length - 1]];
      const dentro = caixa.current.contains(document.activeElement);
      if (ev.shiftKey && (document.activeElement === primeiro || !dentro)) { ev.preventDefault(); ultimo.focus(); }
      else if (!ev.shiftKey && (document.activeElement === ultimo || !dentro)) { ev.preventDefault(); primeiro.focus(); }
    };
    window.addEventListener("keydown", teclas, true);
    return () => {
      window.removeEventListener("keydown", teclas, true);
      if (quemAbriu?.isConnected) quemAbriu.focus();
    };
  }, []);

  const sair = () => { sfxTap(); fechar.current(); };
  const painel = (
    <div className="tno-consulta-scrim" onClick={sair}>
      <div
        ref={caixa}
        className="tno-consulta"
        role="dialog"
        aria-modal="true"
        aria-labelledby="tno-consulta-titulo"
        onClick={(ev) => ev.stopPropagation()}
      >
        <div className="tno-consulta-topo">
          <h2 id="tno-consulta-titulo">🏆 Chave {FORMATOS[e.formato].doNome}</h2>
          <button ref={voltar} className="btn gold tno-consulta-voltar" onClick={sair}>Voltar ao jogo</button>
        </div>
        <p className="tno-consulta-aviso">{AVISO_DA_CONSULTA}</p>
        {reconectando && <p className="tn-aviso" role="status">Reconectando ao torneio…</p>}
        <ChaveOnline e={e} eu={eu} atual={atual} />
      </div>
    </div>
  );
  return typeof document === "undefined" ? painel : createPortal(painel, document.body);
}

const ESTADO_DA_MESA: Record<MesaLida["estado"], string> = { pendente: "aguardando", jogando: "em jogo", encerrada: "encerrada" };

function CartaoDaMesaOnline({ e, m, eu, agora = false }: { e: EstadoDoTorneio; m: MesaLida; eu: number | null; agora?: boolean }) {
  const minha = eu !== null && m.assentos.includes(eu);
  const final = ehFinal(e, m);
  const ordem = m.ordem.length ? m.ordem : m.assentos;
  return (
    <div
      className={`tn-mesa ${minha ? "tn-meu-caminho" : ""} ${agora ? "tno-mesa-agora" : ""}`}
      aria-current={agora ? "true" : undefined}
      aria-label={`${nomeDaMesaOnline(e, m)}${agora ? " — a mesa em que você está jogando" : minha ? " — a sua mesa" : ""}, ${ESTADO_DA_MESA[m.estado]}`}
    >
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
