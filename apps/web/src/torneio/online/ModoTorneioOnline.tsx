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
import { AVATARES, GRUPOS_DE_AVATARES, NIVEL_DO_AVATAR, avatarLiberado, desenhoDoAvatar, type Avatar } from "../../ui/avatares.js";
import { PreviaDoAvatar, RostoDoAvatar, SeloDeBloqueio, usePreviaDoAvatar } from "../../ui/RostoDoAvatar.js";
import { nivelLembrado } from "../../auth/cosmeticos.js";
import { CopiarCodigo } from "../../ui/CopiarCodigo.js";
import { EscolhaDaMesa, nomeDaToalha } from "../../ui/EscolhaDaMesa.js";
import { ORIGEM_DO_CONVITE } from "../../net/convite.js";
import { FORMATOS, mesasNaFase, type FormatoId } from "../formatos.js";
import { contracao } from "../telas.js";
import { useTorneioOnline, type TorneioOnline } from "./useTorneioOnline.js";
import {
  contagem, ehFinal, mesasDaFaseLidas, minhaSituacao, nomeDaMesaOnline, participante, passou, podioOficial,
  type EstadoDoTorneio, type MesaLida,
} from "./estado.js";
import { AvisoDaMesaFlutuante, useRelogio } from "../../ui/AvisoNaMesa.js";
import { MesaDoTorneioOnline } from "./MesaDoTorneioOnline.js";
import { useVoltarDaTela } from "../../ui/useBotaoVoltar.js";
import { SaidaDoTorneioOnline } from "./SaidaDoTorneioOnline.js";
import { prazoGuardado, relogioDoPrazo } from "./sessao.js";
import { Confetes, TrofeuDoCampeao } from "../ConquistaFinal.js";
import { ChaveReal, type MesaDaChave, type ModeloDaChave, type Posicao } from "../ChaveReal.js";
import { leitorDeProgressoConfigurado } from "../../auth/progresso.js";
import { SubidaDeNivel, XpConquistado } from "../../ui/CelebracaoDoXp.js";
import type { CelebracaoDoXp } from "../../game/useCelebracaoDoXp.js";
import { usePendenciaDoTorneio, useXpNoPodio } from "./useXpDoTorneio.js";
import { useXpDasMesas } from "./useXpDasMesas.js";
import { RecompensaDaPartidaTela, RecompensaPendente } from "../../ui/RecompensaDaPartida.js";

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

/**
 * Humanos confirmados para o anfitrião poder iniciar. D2 (torneio com UM humano) só com
 * `VITE_KING_TORNEIO_UM_HUMANO=1` — e o SERVIDOR confere de novo (`KING_TORNEIO_UM_HUMANO`): sem as
 * duas, vale o mínimo de sempre, 2. O botão nunca decide sozinho.
 */
export const MIN_HUMANOS_DO_TORNEIO = import.meta.env.VITE_KING_TORNEIO_UM_HUMANO === "1" ? 1 : 2;

/** O parâmetro do convite de torneio na URL: `?torneio=123456`. */
export const PARAMETRO_DO_TORNEIO = "torneio";
export const linkDoTorneio = (codigo: string) => `${ORIGEM_DO_CONVITE}/?${PARAMETRO_DO_TORNEIO}=${codigo}`;

type PropriedadesDoTorneioOnline = {
  /** O avatar confirmado pelo servidor no lobby; `null` quando o torneio começa (o próximo pede de novo). */
  aoMudarAvatar?: (avatar: Avatar | null) => void;
  nick: string;
  avatar: Avatar;
  /** Código vindo de um convite (link) — preenche o campo, nunca entra sozinho. */
  codigoInicial?: string | null;
  /** "Voltar ao torneio" tocado na Home: entra direto neste código. O toque já foi da pessoa. */
  retomar?: string;
  onSair: () => void;
  onOpenAudio: () => void;
  /**
   * O MINI-TORNEIO INDIVIDUAL VALENDO XP NA CONTA (08/12/2026): a entrada só cria torneio solo (1 conta + bots,
   * privado, começa na hora). Sem código, sem convite. Ausente = o torneio com amigos de sempre.
   */
  solo?: boolean;
  /** O servidor recusou o solo: a frase curta, e quem chamou volta para o jogo neste aparelho. */
  onRecusaDoSolo?: (aviso: string) => void;
};

/**
 * O torneio online + a SEQUÊNCIA DE RECOMPENSA de cada mesa concluída (regra 3). A recompensa é uma camada por
 * cima, local e só visual: não participa de nenhuma decisão do torneio, e some sozinha ao tocar em "Pular"/"Fechar".
 */
export default function ModoTorneioOnline(props: PropriedadesDoTorneioOnline) {
  const t = useTorneioOnline();
  const recompensa = useXpDasMesas(t.voce?.torneioId, t.voce?.participanteId, t.estado, leitorDeProgressoConfigurado());
  const a = recompensa.atual;
  return (
    <>
      <TorneioOnlineTela {...props} t={t} />
      {a?.tipo === "confirmada" && (
        <RecompensaDaPartidaTela r={a.r} rotuloContinuar={a.avanca ? "Próxima fase" : "Continuar"}
          onContinuar={recompensa.fechar} onFechar={recompensa.fechar} />
      )}
      {a?.tipo === "pendente" && (
        <RecompensaPendente c={a.c} rotuloContinuar={a.avanca ? "Próxima fase" : "Continuar"}
          onContinuar={recompensa.fechar} onFechar={recompensa.fechar} />
      )}
    </>
  );
}

function TorneioOnlineTela({
  nick, avatar: avatarDeEntrada, codigoInicial, retomar, onSair, onOpenAudio, aoMudarAvatar, t, solo, onRecusaDoSolo,
}: PropriedadesDoTorneioOnline & { t: TorneioOnline }) {
  // SOLO RECUSADO na criação (desligado, outra partida da conta aberta): volta para o jogo neste aparelho.
  const recusaDoSolo = solo && !t.estado && t.conexao === "erro" ? t.erro : null;
  useEffect(() => { if (recusaDoSolo) onRecusaDoSolo?.(recusaDoSolo); }, [recusaDoSolo, onRecusaDoSolo]);
  // UMA ESCOLHA POR FLUXO (30/11/2026): vale o avatar da Home até a pessoa trocar no lobby e o servidor
  // confirmar. É com ele que se cria, entra ou volta. Durante o torneio, o servidor guarda o de cada um.
  const [avatar, setAvatar] = useState<Avatar>(avatarDeEntrada);
  const statusDoTorneio = t.estado?.status;
  const confirmado = statusDoTorneio === "lobby" && t.voce
    ? AVATARES.find((a) => a === t.estado?.participantes.find((p) => p.id === t.voce?.participanteId)?.avatar) : undefined;
  useEffect(() => {
    if (confirmado) { setAvatar(confirmado); aoMudarAvatar?.(confirmado); }
    else if (statusDoTorneio && statusDoTorneio !== "lobby") aoMudarAvatar?.(null);
  }, [confirmado, statusDoTorneio, aoMudarAvatar]);
  const retomou = useRef(false);
  useEffect(() => {
    if (!retomar || retomou.current) return;
    retomou.current = true; // uma vez: se a volta for recusada, a tela explica e não insiste sozinha
    t.entrar(retomar, nick, avatar);
  }, [retomar, nick, avatar, t]);
  const sair = useCallback(() => { t.sair(); onSair(); }, [t, onSair]);
  // XP do torneio: só com a política ligada o servidor manda o id; sem ele, nada acontece.
  usePendenciaDoTorneio(t.voce?.torneioId, t.estado?.status, !!t.saiuDeVez);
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

  // O PAINEL DE SAÍDA (27/11/2026): continuar, ausentar-me (5 min, servidor) ou abandonar de vez.
  const [saidaAberta, setSaidaAberta] = useState(false);
  const painelDeSaida = saidaAberta && (
    <SaidaDoTorneioOnline
      onFicar={() => setSaidaAberta(false)}
      onAusentar={() => {
        // Ausente de propósito: na volta, a mesa NÃO reabre sozinha — a pessoa cai na chave e toca
        // "Ir para a mesa" quando quiser (enquanto isso o bot segue jogando por ela, e o prazo corre).
        if (designada) mesasFechadas.add(designada.mesaId);
        setMesaAberta(null);
        setSaidaAberta(false); setConsultaEm(null); void t.ausentar();
      }}
      onAbandonar={() => { setSaidaAberta(false); setConsultaEm(null); t.abandonar(); }}
    />
  );

  // O VOLTAR DO APARELHO FORA DA MESA (02/12/2026): na chave, no lobby e na entrada ele saía do site.
  // Agora segue a tela: pergunta aberta → fecha; chave com a sua mesa em jogo → volta para ela (o
  // contexto anterior do torneio, como "Ir para a mesa"); participante vivo sem mesa → a mesma pergunta
  // do "← Início"; sem nada a perder (entrada, lobby, eliminado, fim) → o mesmo "Início" da tela. Nada
  // aqui fala com o servidor além do que o botão visível já fazia: prazos e estado seguem os dele.
  const naMesa = !!(designada && mesaAberta === designada.mesaId && t.estado);
  const naEntrada = !t.estado || t.conexao === "fora" || t.conexao === "erro" || t.conexao === "conectando";
  const situacao = t.estado ? minhaSituacao(t.estado, t.voce?.participanteId ?? null) : null;
  const vivo = !!t.estado && t.estado.status === "andamento" && t.conexao === "conectado"
    && (situacao?.tipo === "jogando" || situacao?.tipo === "aguardando");
  const mesaParaVoltar = situacao?.tipo === "jogando" && t.estado?.intervalo === null && designada?.mesaId === situacao.mesa.id
    ? situacao.mesa.id : null;
  useVoltarDaTela("torneio-online", () => {
    if (saidaAberta) { setSaidaAberta(false); return true; }
    if (t.saiuDeVez) { sair(); return false; }
    if (t.indisponivel || (!naMesa && naEntrada)) { onSair(); return false; }
    // Mesa aberta, mas ainda sem a partida na tela ("aguardando a mesa"): a Mesa não tem VOLTAR próprio.
    if (naMesa) { setSaidaAberta(true); return true; }
    if (mesaParaVoltar) { mesasFechadas.delete(mesaParaVoltar); setMesaAberta(mesaParaVoltar); return true; }
    if (vivo) { setSaidaAberta(true); return true; }
    sair();
    return false;
  });

  // SAIU DE VEZ: confirmado pelo servidor. A chave fica como estava quando a pessoa saiu — dito assim,
  // para não parecer ao vivo. Nada de mesa, nada de "Voltar ao torneio".
  if (t.saiuDeVez) {
    return (
      <Moldura titulo="Você saiu do torneio" onSair={sair}>
        <p className="tno-faixa tno-faixa-caiu" role="status">{t.saiuDeVez}</p>
        {t.estado && t.estado.status !== "lobby" && (
          <>
            <p className="tn-sub">A chave como estava quando você saiu (ela não se atualiza mais aqui):</p>
            <ChaveOnline e={t.estado} eu={t.voce?.participanteId ?? null} />
          </>
        )}
        <div className="tn-acoes"><button className="btn gold" onClick={toque(sair)}>Início</button></div>
      </Moldura>
    );
  }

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
          onPedirSaida={() => setSaidaAberta(true)}
          saidaAberta={saidaAberta}
          onFecharSaida={() => setSaidaAberta(false)}
        />
        {/* O prazo de volta, se o SERVIDOR disser que um está correndo (o servidor joga por você). */}
        <AvisoDoPrazo prazo={t.prazo} flutuante />
        <AvisoDaMesaFlutuante aviso={t.avisoDaMesa} naMesa />
        {painelDeSaida}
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
    return solo
      ? <TelaEntradaSolo t={t} nick={nick} avatar={avatar} onSair={onSair} />
      : <TelaEntrada t={t} nick={nick} avatar={avatar} codigoInicial={codigoInicial} onSair={onSair} />;
  }

  const e = t.estado;
  const eu = t.voce?.participanteId ?? null;
  // Participante VIVO de um torneio em andamento (`vivo`, acima): o "← Início" pergunta (ausentar-me / abandonar).
  return (
    <Moldura titulo={FORMATOS[e.formato].nome} formato={e.formato} onSair={vivo ? () => setSaidaAberta(true) : sair} rotuloSair={e.status === "lobby" ? "Sair" : "Início"}>
      {painelDeSaida}
      <AvisoDaMesaFlutuante aviso={t.avisoDaMesa} />
      {/* Só para quem ainda está no torneio (jogando ou esperando): eliminado e fim não têm prazo. */}
      <AvisoDoPrazo prazo={vivo ? t.prazo : null} />
      {t.conexao === "reconectando" && <p className="tn-aviso" role="status">Reconectando ao torneio…</p>}
      {t.conexao === "encerrada" && <p className="tn-aviso" role="status">{t.aviso ?? "A conexão com o torneio foi encerrada."}</p>}
      {t.recusa && <p className="tn-aviso" role="alert">{t.recusa}</p>}
      {e.status === "lobby"
        ? <TelaLobby t={t} e={e} eu={eu} />
        : <TelaAndamento e={e} eu={eu} designada={designada?.mesaId ?? null} onAbrirMesa={(id) => { mesasFechadas.delete(id); setMesaAberta(id); }}
            intervalo={t.intervalo} onPronto={t.pronto} torneioId={t.voce?.torneioId} />}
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
  // O prazo que o SERVIDOR disse para este torneio (gravado quando ele disse). Sem ele, sem contagem.
  const agora = useRelogioDeParede(!!ultimo);
  const guardado = prazoGuardado();
  const resta = guardado && guardado.codigo === ultimo ? guardado.prazoAte - agora : null;
  const prazoEsgotado = resta !== null && resta <= 0;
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
        {/* Formulário de verdade: o Enter no código entra, e só com os 6 números. */}
        <form className="form-do-codigo" onSubmit={(ev) => { ev.preventDefault(); toque(() => t.entrar(codigo, nick, avatar))(); }}>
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
        <button type="submit" className="btn gold" disabled={ocupado || codigo.length !== 6}>
          Entrar no torneio
        </button>
        </form>
        {ultimo && ultimo !== codigo && !prazoEsgotado && (
          <button className="tn-continuar" disabled={ocupado} onClick={toque(() => t.entrar(ultimo, nick, avatar))}
            aria-label={`Voltar ao torneio ${ultimo}${resta !== null ? `: prazo de ${relogioDoPrazo(resta)}, contado pelo servidor` : ""}`}>
            ↩ Voltar ao torneio {ultimo}
            {resta !== null && <span className="tno-volta-prazo"> · prazo {relogioDoPrazo(resta)}</span>}
          </button>
        )}
        {ultimo && prazoEsgotado && <p className="tn-sub tno-prazo" role="status">{AVISO_DE_PRAZO_ESGOTADO_NA_TELA}</p>}
      </div>
    </Moldura>
  );
}

/**
 * A ENTRADA DO MINI-TORNEIO NA CONTA: só o formato. Sem código nem convite — é privado, e começa na hora com bots
 * no resto da chave. "Voltar ao torneio" (o mesmo registro do torneio com amigos) continua na Home.
 */
function TelaEntradaSolo({ t, nick, avatar, onSair }: { t: TorneioOnline; nick: string; avatar: Avatar; onSair: () => void }) {
  const ocupado = t.conexao === "conectando";
  return (
    <Moldura titulo="Mini-torneio valendo XP na conta" onSair={onSair}>
      <h1 className="tn-h1">Mini-torneio na conta</h1>
      <p className="tn-sub">Você e bots na chave, sem esperar ninguém. Mesas de 4, as 10 mãos oficiais, os <b>2 primeiros</b> de cada mesa avançam. Cada mesa vale XP na sua conta.</p>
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
              aria-label={`Jogar ${f.nome} valendo XP na conta: ${f.participantes} participantes`}
              onClick={toque(() => t.criar(id, nick, avatar, true))}
            >
              <span className="tn-formato-nome">{f.nome}</span>
              <span className="tn-formato-num">{f.participantes}</span>
              <span className="tn-formato-fases">{f.fases.join(" → ")}</span>
            </button>
          );
        })}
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
  // O avatar já foi escolhido na entrada: a grade só abre se a pessoa quiser trocar.
  const [trocando, setTrocando] = useState(false);
  const previaDoAvatar = usePreviaDoAvatar();
  const [escolhendoToalha, setEscolhendoToalha] = useState(false);
  // Sem o campo, o servidor é anterior e não oferece a escolha.
  const comToalha = e.toalha !== "";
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
        <CopiarCodigo className="tno-codigo-num" codigo={e.codigo} />
        <button className="btn violet" onClick={toque(() => { void convidar(); })}>Convidar</button>
      </div>
      {aviso && <p className="tn-sub" role="status">{aviso}</p>}
      <p className="tn-sub" role="status">
        <b>{humanos}</b> {humanos === 1 ? "humano confirmado" : "humanos confirmados"} · <b>{bots}</b> {bots === 1 ? "vaga vira bot" : "vagas viram bots"} · {e.capacidade} no total
      </p>
      <ul className="tn-elenco tno-inscritos" aria-label="Inscritos">
        {e.participantes.map((p) => (
          <li key={p.id} className={`tno-inscrito ${p.id === eu ? "tn-eu" : ""}`}>
            <span className="tn-av" role="img" aria-label={desenhoDoAvatar(p.avatar).rotulo}><RostoDoAvatar d={desenhoDoAvatar(p.avatar)} /></span>
            <span className="tn-nome">{p.nome}{p.id === eu && " (você)"}</span>
            {p.anfitriao && <span className="tno-selo" title="Anfitrião">anfitrião</span>}
            <span className={`tno-estado ${p.confirmado ? "tno-ok" : ""}`}>{p.confirmado ? "✓ confirmado" : "aguardando"}</span>
            {!p.conectado && <span className="tno-off">desconectado</span>}
          </li>
        ))}
      </ul>
      {comToalha && escolhendoToalha && souAnfitriao && (
        <section className="tno-toalha" aria-label="Toalha das mesas do torneio">
          <span className="tno-toalha-previa tema-amostra" data-tema={e.toalha} role="img" aria-label={`Prévia: ${nomeDaToalha(e.toalha)}`}><i /><b aria-hidden>{nomeDaToalha(e.toalha)}</b></span>
          <EscolhaDaMesa atual={e.toalha} souAnfitriao podeMexer={t.conexao === "conectado"} onEscolher={t.escolherToalha} comNiveis />
        </section>
      )}
      {!trocando ? (
        <div className="tno-escolhas">
          <button className="tn-continuar" onClick={toque(() => { setTrocando(true); setEscolhendoToalha(false); })}>Trocar avatar</button>
          {comToalha && (souAnfitriao ? (
            <button className="tn-continuar tno-toalha-botao" aria-expanded={escolhendoToalha} onClick={toque(() => setEscolhendoToalha((v) => !v))}>
              <i aria-hidden className="tema-amostra" data-tema={e.toalha} />
              {escolhendoToalha ? "Concluir toalha" : `Toalha: ${nomeDaToalha(e.toalha)}`}
            </button>
          ) : (
            <span className="tno-toalha-botao tn-sub">
              <i aria-hidden className="tema-amostra" data-tema={e.toalha} />
              Toalha do anfitrião: {nomeDaToalha(e.toalha)}
            </span>
          ))}
        </div>
      ) : (
      <>
      {GRUPOS_DE_AVATARES.map((g) => (
      <div key={g.id} className={g.id === "bichos" ? "tno-bichos" : "tno-bichos tno-personagens"} role="radiogroup"
        aria-label={g.id === "bichos" ? "Seu avatar no torneio" : "Personagens da coleção Royal"}>
        {g.ids.map((id) => {
          const d = desenhoDoAvatar(id);
          const marcado = eu_?.avatar === id;
          // o da inscrição nunca aparece bloqueado: o torneio em que ele foi escolhido continua com ele
          const bloqueado = !marcado && !avatarLiberado(id, nivelLembrado());
          return (
            <button key={id} type="button" role="radio" aria-checked={marcado} aria-disabled={bloqueado || undefined}
              aria-label={bloqueado ? `${d.rotulo} — bloqueado, nível ${NIVEL_DO_AVATAR[id]}` : d.rotulo}
              className={`hm-av ${marcado ? "tno-av-marcado" : ""}${bloqueado ? " bloqueado" : ""}${d.raridade ? ` av-raro raridade-${d.raridade}` : ""}${d.retrato ? " av-humano" : ""}`}
              onClick={toque(() => { if (bloqueado) { previaDoAvatar.abrir(id); return; } t.escolherAvatar(id); setTrocando(false); })}>
              <RostoDoAvatar d={d} />
              {bloqueado && <SeloDeBloqueio id={id} />}
            </button>
          );
        })}
      </div>
      ))}
      </>
      )}
      {trocando && previaDoAvatar.previa && <PreviaDoAvatar id={previaDoAvatar.previa} onFechar={previaDoAvatar.fechar} />}
      <div className="tn-acoes">
        <button data-enter={eu_?.confirmado ? undefined : ""} className={`btn ${eu_?.confirmado ? "violet" : "gold"}`} onClick={toque(() => t.confirmar(!eu_?.confirmado))}>
          {eu_?.confirmado ? "Cancelar confirmação" : "✓ Confirmar participação"}
        </button>
        {souAnfitriao && (
          <button data-enter={eu_?.confirmado ? "" : undefined} className="btn gold" disabled={humanos < MIN_HUMANOS_DO_TORNEIO} onClick={toque(t.iniciar)}>
            ▶ Iniciar torneio
          </button>
        )}
      </div>
      {/* Com a toalha aberta, as explicações do fim dão lugar a ela: senão a lista de inscritos é cortada. */}
      {humanos < 2 && !escolhendoToalha && <RegraDosHumanos detalhe={`confirmados agora: ${humanos}`} />}
      {!escolhendoToalha && <p className="tn-sub">
        {souAnfitriao
          ? humanos < MIN_HUMANOS_DO_TORNEIO ? (MIN_HUMANOS_DO_TORNEIO === 1 ? "Você pode iniciar quando confirmar a sua participação." : "Você pode iniciar com pelo menos 2 humanos confirmados.") : "Ao iniciar, o elenco fecha: quem não confirmou fica de fora e as vagas viram bots."
          : "O anfitrião inicia quando todos estiverem prontos."}
      </p>}
    </>
  );
}

// ───────────────────────────── andamento e fim ─────────────────────────────

function TelaAndamento({ e, eu, designada, onAbrirMesa, intervalo, onPronto, torneioId }: {
  e: EstadoDoTorneio; eu: number | null; designada: string | null; onAbrirMesa: (mesaId: string) => void;
  intervalo: TorneioOnline["intervalo"]; onPronto: () => void; torneioId?: string;
}) {
  const f = FORMATOS[e.formato];
  const s = minhaSituacao(e, eu);
  const { humanos, bots } = contagem(e);
  const campeao = e.campeao !== null ? participante(e, e.campeao) : undefined;
  let faixa: ReactNode;
  switch (s.tipo) {
    case "jogando":
      // No INTERVALO a mesa ainda não abriu: quem fala é o painel do intervalo.
      if (e.intervalo !== null) { faixa = null; break; }
      faixa = (
        <div className="tno-faixa tno-faixa-jogar" role="status">
          <span>Sua mesa: <b>{nomeDaMesaOnline(e, s.mesa)}</b>{s.mesa.estado === "jogando" ? " — em jogo" : " — abrindo…"}</span>
          {designada === s.mesa.id && <button data-enter="" className="btn gold" onClick={toque(() => onAbrirMesa(s.mesa.id))}>▶ Ir para a mesa</button>}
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
      {e.intervalo !== null && <PainelDoIntervalo e={e} eu={eu} intervalo={intervalo} onPronto={onPronto} />}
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
        <ConquistaComXp e={e} eu={eu} campeao={campeao} torneioId={torneioId} />
      ) : (
        <>
          <PodioOnline e={e} eu={eu} />
          <ChaveOnline e={e} eu={eu} />
        </>
      )}
    </>
  );
}

/** O relógio da tela (monotônico), a cada meio segundo enquanto `ativo`. */
/** Idem, no relógio de parede (para o prazo gravado, que sobrevive a fechar o app). */
function useRelogioDeParede(ativo: boolean): number {
  const [agora, setAgora] = useState(() => Date.now());
  useEffect(() => {
    if (!ativo) return;
    setAgora(Date.now());
    const id = setInterval(() => setAgora(Date.now()), 500);
    return () => clearInterval(id);
  }, [ativo]);
  return agora;
}

const AVISO_DE_PRAZO_ESGOTADO_NA_TELA = "O prazo para voltar a este torneio terminou (pelo servidor): um bot assumiu o seu lugar.";

/**
 * O PRAZO DE VOLTA, COMO O SERVIDOR O DISSE — só quando ele diz que um contador está correndo. A
 * contagem é local (monotônica) a partir da resposta e é corrigida a cada ronda do servidor; chegou a
 * zero, a tela não promete nada: espera a confirmação dele.
 */
export function AvisoDoPrazo({ prazo, flutuante = false }: { prazo: TorneioOnline["prazo"]; flutuante?: boolean }) {
  const agora = useRelogio(!!prazo);
  if (!prazo) return null;
  const resta = prazo.ate - agora;
  // Sobre a MESA (flutuante) a frase é curta: não pode cobrir a mesa; na chave, a frase inteira.
  const texto = resta <= 0
    ? "O prazo terminou. Aguardando a confirmação do servidor…"
    : prazo.motivo === "inatividade"
      ? flutuante
        ? `Jogue em até ${relogioDoPrazo(resta)} ou um bot assume de vez`
        : `O servidor está jogando por você. Jogue em até ${relogioDoPrazo(resta)} ou um bot assume o seu lugar de vez.`
      : `Prazo para voltar: ${relogioDoPrazo(resta)}.`;
  return <p className={`tno-prazo-servidor${flutuante ? " tno-prazo-flutuante" : ""}`} role="status" aria-live="off">⏳ {texto}</p>;
}

/**
 * O INTERVALO ENTRE FASES (até 60 s): quanto falta (pelo servidor), quem já está pronto e o "Estou
 * pronto" de quem é esperado. Todos os humanos da próxima fase prontos → começa já; senão, sozinho.
 */
export function PainelDoIntervalo({ e, eu, intervalo, onPronto }: {
  e: EstadoDoTorneio; eu: number | null; intervalo: TorneioOnline["intervalo"]; onPronto: () => void;
}) {
  const agora = useRelogio(true);
  const fase = e.intervalo;
  if (fase === null) return null;
  const f = FORMATOS[e.formato];
  const resta = intervalo && intervalo.fase === fase ? intervalo.ate - agora : null;
  const esperado = eu !== null && e.aguardados.includes(eu);
  const pronto = eu !== null && e.prontos.includes(eu);
  return (
    <section className="tno-intervalo" aria-label="Intervalo entre fases">
      <p className="tno-intervalo-titulo" role="status">
        <b>{f.fases[fase]}</b>{" "}
        {resta === null ? "começa em até 1 minuto" : resta <= 0 ? "começando…" : <>começa em <b className="tno-intervalo-relogio">{relogioDoPrazo(resta)}</b></>}
      </p>
      <p className="tn-sub">Ou antes, assim que todos os humanos da próxima fase tocarem “Estou pronto”. O intervalo não conta como ausência de jogo.</p>
      <ul className="tno-prontos" aria-label="Humanos da próxima fase">
        {e.aguardados.map((id) => {
          const p = participante(e, id);
          const ok = e.prontos.includes(id);
          return (
            <li key={id} className={`tno-pronto ${ok ? "tno-ok" : ""} ${id === eu ? "tn-eu" : ""}`}>
              <span className="tn-av" aria-hidden><RostoDoAvatar d={desenhoDoAvatar(p?.avatar)} /></span>
              <span className="tn-nome">{p?.nome ?? "?"}{id === eu && " (você)"}</span>
              <span className="tno-estado">{ok ? "✓ pronto" : "aguardando"}</span>
            </li>
          );
        })}
      </ul>
      {esperado && (
        <div className="tn-acoes">
          <button data-enter={pronto ? undefined : ""} className="btn gold" disabled={pronto} onClick={toque(onPronto)}>{pronto ? "✓ Você está pronto" : "Estou pronto"}</button>
        </div>
      )}
    </section>
  );
}

/**
 * O PÓDIO COM O XP: a leitura e a celebração só existem com o pódio na tela. Vale igual para quem foi
 * eliminado e ficou até o fim. O painel da subida de nível abre depois de o pódio ter o seu momento.
 */
function ConquistaComXp({ torneioId, ...resto }: {
  e: EstadoDoTorneio; eu: number | null; campeao: NonNullable<ReturnType<typeof participante>>; torneioId?: string;
}) {
  const xp = useXpNoPodio(torneioId, leitorDeProgressoConfigurado());
  return (
    <>
      <ConquistaOnline {...resto} xp={xp} />
      {xp.resultado && xp.subidaAberta && <SubidaDeNivel r={xp.resultado} origem="Do torneio que acabou de terminar" onFechar={xp.fecharSubida} />}
    </>
  );
}

export function ConquistaOnline({ e, eu, campeao, xp = null }: {
  e: EstadoDoTorneio; eu: number | null; campeao: NonNullable<ReturnType<typeof participante>>;
  /** O XP do torneio — só com crédito oficial (política proporcional desligada: nunca há resultado). */
  xp?: Pick<CelebracaoDoXp, "resultado" | "animar" | "subiu" | "abrirSubida"> | null;
}) {
  const [festa] = useState(() => primeiraVezNoFim(e.codigo));
  // No celular deitado o XP nasce ABAIXO do pódio: na primeira vez, a tela rola só o bastante para ele
  // aparecer (o pódio continua à vista). Já celebrado, não mexe na rolagem de ninguém.
  const blocoDoXp = useRef<HTMLDivElement>(null);
  const celebrando = !!xp?.resultado && xp.animar;
  useEffect(() => {
    if (!celebrando) return;
    const suave = !globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    blocoDoXp.current?.scrollIntoView?.({ block: "nearest", behavior: suave ? "smooth" : "auto" });
  }, [celebrando]);
  return (
    <div className="tn-conquista">
      {festa && <Confetes />}
      <div className="tn-conquista-chave"><ChaveOnline e={e} eu={eu} /></div>
      <div className="tn-conquista-trofeu">
        <TrofeuDoCampeao campeao={{ nome: campeao.nome, avatar: campeao.avatar, bot: !campeao.humano }} />
        <p className="tn-resultado-rotulo" aria-hidden>RESULTADO FINAL</p>
        <PodioOnline e={e} eu={eu} />
        {xp?.resultado && (
          <div ref={blocoDoXp} className="tno-xp">
            <XpConquistado key={xp.animar ? "festa" : "parado"} r={xp.resultado} parado={!xp.animar} onVerSubida={xp.subiu ? xp.abrirSubida : undefined} />
          </div>
        )}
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
            <span className="tn-av" aria-hidden><RostoDoAvatar d={d} /></span>
            <span className="tno-lugar-nome" aria-hidden>{nome}{bot && <span className="tn-bot"> bot</span>}{l.id === eu && " (você)"}</span>
            {l.pontos !== null && <span className="tno-lugar-pts" aria-hidden>{l.pontos}</span>}
          </li>
        );
      })}
    </ol>
  );
}

/**
 * A chave ao vivo: todas as fases, cada mesa com estado, quem passou (✓) e os pontos do servidor. O desenho
 * é o da Royal Edition (`ChaveReal`, o mesmo do solo); o modelo é lido do estado sincronizado
 * (`modeloDaChaveOnline`, abaixo), sem conta nenhuma no cliente.
 */
export function ChaveOnline({ e, eu, atual = null }: {
  e: EstadoDoTorneio;
  eu: number | null;
  /** A mesa em que a pessoa está jogando AGORA (na consulta durante a partida), em destaque. */
  atual?: string | null;
}) {
  return <ChaveReal modelo={modeloDaChaveOnline(e, eu, atual)} />;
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

/**
 * O MODELO DA CHAVE ONLINE — só leitura do que o servidor decidiu. A ordem de cada mesa (`ordem`), os
 * pontos, quem passou (`passou`, 2 primeiros; na final só o 1º), o estado da mesa e o campeão vêm do
 * estado sincronizado. Mesa sem `ordem` não mostra ponto, ✓ nem ✕: o resultado só existe quando o
 * servidor o manda. A única conta é a do CAMINHO, para apontar a vaga que vai receber a pessoa: a
 * mesma regra do servidor (a mesa k da fase seguinte junta as mesas 2k e 2k+1).
 */
export function modeloDaChaveOnline(e: EstadoDoTorneio, eu: number | null, atual: string | null = null): ModeloDaChave {
  const f = FORMATOS[e.formato];
  const ultima = f.fases.length - 1;
  const minhas = eu === null ? [] : e.mesas.filter((m) => m.assentos.includes(eu)).sort((a, b) => a.fase - b.fase);
  const ultimaMinha = minhas[minhas.length - 1];
  const destino = eu !== null && ultimaMinha && ultimaMinha.ordem.length > 0 && ultimaMinha.fase < ultima && passou(e, ultimaMinha, eu)
    ? { fase: ultimaMinha.fase + 1, indice: Math.floor(ultimaMinha.indice / 2) }
    : null;
  const c = e.campeao !== null ? participante(e, e.campeao) : undefined;
  return {
    rotulo: `Chave ${f.doNome}`,
    fases: f.fases,
    campeao: e.campeao === null ? null : { nome: c?.nome ?? "?", avatar: c?.avatar, bot: !!c && !c.humano, eu: e.campeao === eu },
    mesas: f.fases.map((_, fase) => {
      const lidas = mesasDaFaseLidas(e, fase);
      return Array.from({ length: mesasNaFase(f, fase) }, (_, i): MesaDaChave => {
        const m = lidas.find((x) => x.indice === i);
        const nome = nomeDaMesaOnline(e, { fase, indice: i });
        if (!m) {
          const meuDestino = destino?.fase === fase && destino.indice === i;
          return {
            fase, indice: i, nome, estado: "vaga", linhas: null, complemento: null,
            rotulo: `${nome}: a definir${meuDestino ? " — a sua próxima mesa" : ""}`,
            minha: false, agora: false, classeAgora: "tno-mesa-agora", proxima: false, destino: meuDestino,
          };
        }
        const minha = eu !== null && m.assentos.includes(eu);
        const agora = m.id === atual;
        const final = ehFinal(e, m);
        const temResultado = m.ordem.length > 0;
        const ordem = temResultado ? m.ordem : m.assentos;
        return {
          fase, indice: i, nome,
          estado: temResultado ? "encerrada" : m.estado === "jogando" ? "ao-vivo" : "aguardando",
          linhas: ordem.map((id, pos) => {
            const p = participante(e, id);
            const foi = temResultado && passou(e, m, id);
            const pts = temResultado ? m.pontos[m.assentos.indexOf(id)] : null;
            return {
              id, nome: p?.nome ?? "?", avatar: p?.avatar, bot: !!p && !p.humano,
              pontos: typeof pts === "number" ? pts : null,
              situacao: foi ? "passou" : temResultado ? "caiu" : "aguarda",
              medalha: final && temResultado ? ((pos + 1) as Posicao) : null,
              eu: id === eu,
            };
          }),
          complemento: { antes: " ", texto: `· ${ESTADO_DA_MESA[m.estado]}`, classe: `tno-mesa-${m.estado}` },
          rotulo: `${nome}${agora ? " — a mesa em que você está jogando" : minha ? " — a sua mesa" : ""}, ${ESTADO_DA_MESA[m.estado]}`,
          minha, agora, classeAgora: "tno-mesa-agora",
          proxima: minha && !temResultado && !agora,
          destino: false,
        };
      });
    }),
  };
}
