// O TORNEIO ONLINE NO CLIENTE — conexão, estado lido, "quem sou eu" e "qual é a minha mesa".
//
// Tudo que decide o torneio está no servidor. O hook só abre a sessão, espelha o estado sincronizado,
// guarda o que o servidor contou SÓ para esta pessoa (`TORNEIO_VOCE`, `TORNEIO_SUA_MESA`) e manda as
// três intenções que existem: escolher bicho, confirmar presença e (anfitrião) iniciar.
import { cofreDaConta, cofreDaVolta, type Armazenamento } from "../../game/donoDosSaves.js";
import { anotarEntradaOnline } from "../../net/voltaAntiga.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormatoDoTorneio, SuaMesa, VoceNoTorneio } from "@king/protocol";
import { servidorConfigurado } from "../../net/servidor.js";
import {
  abridorDeTorneio, abrirTorneioComPrazo, AVISO_DE_PRAZO_ESGOTADO, AVISO_DO_TORNEIO_ANTERIOR, deveEsquecerOUltimo,
  esquecerUltimoTorneio, gravarPrazoDoServidor, guardarQuemNoTorneio, guardarUltimoTorneio, lerUltimoTorneio, mensagemDoTorneio, prazoDeVoltaEsgotado, quemNoTorneio,
  codigoGuardado, provedorDoTorneio, renovarUltimoTorneio, ultimoTorneioExpirado,
  type AbridorDeTorneio, type PedidoDeTorneio, type SessaoDoTorneio,
} from "./sessao.js";
import type { EstadoDoTorneio } from "./estado.js";
import type { AvisoDaMesa } from "../../game/avisosDaMesa.js";
import { useAvisosDaMesa } from "../../ui/AvisoNaMesa.js";

/** O aviso de quem se ausentou de propósito (a volta é pelo botão, dentro do prazo do servidor). */
export const AVISO_DE_AUSENCIA = "Você se ausentou: um bot joga por você até você voltar. Volte pelo botão abaixo dentro do prazo — quem conta o tempo é o servidor.";

/** De quanto em quanto tempo o "visto em" é renovado com a conexão viva — e o botão é reavaliado. */
export const PULSO_DA_RETOMADA_MS = 10_000;

export type ConexaoDoTorneio = "fora" | "conectando" | "conectado" | "reconectando" | "encerrada" | "erro";

export interface TorneioOnline {
  /** `null` quando o torneio online está disponível neste build; texto explicativo quando não está. */
  indisponivel: string | null;
  conexao: ConexaoDoTorneio;
  erro: string | null;
  estado: EstadoDoTorneio | null;
  voce: VoceNoTorneio | null;
  /** A mesa que o servidor abriu para mim agora (código da KingRoom). */
  minhaMesa: SuaMesa | null;
  /** A última recusa de uma intenção (ex.: "só o anfitrião inicia"). */
  recusa: string | null;
  /**
   * O torneio do "Voltar ao torneio" — some quando o servidor confirma que ele não existe mais, quando
   * recusa a volta por abandono (ou retira a conta por ausência/inatividade), ou sozinho, quando passam
   * 5 min sem conexão.
   */
  ultimo: string | null;
  /** Aviso discreto (não é erro): o prazo de volta expirou e o botão saiu. */
  aviso: string | null;
  /**
   * O PRAZO DE VOLTA que o SERVIDOR disse (27/11/2026), contado no relógio MONOTÔNICO deste aparelho a
   * partir do instante em que a resposta chegou: `ate` é um `performance.now()`. `null` = o servidor
   * disse que nada está correndo, ou ainda não disse nada (aí não há contagem na tela).
   */
  prazo: { ate: number; motivo: "ausencia" | "inatividade" } | null;
  /** O intervalo entre fases, pelo servidor: `ate` em `performance.now()`. */
  intervalo: { fase: number; ate: number } | null;
  /** A pessoa saiu DE VEZ (confirmado pelo servidor): a frase dele. O último estado fica para consulta. */
  saiuDeVez: string | null;
  /** "Estou pronto" (intervalo entre fases). */
  pronto(): void;
  /** Saída TEMPORÁRIA: avisa o servidor, guarda o prazo que ele disser e desconecta. */
  ausentar(): Promise<void>;
  /** Saída DEFINITIVA (já confirmada na tela). */
  abandonar(): void;
  /** `solo`: o mini-torneio individual valendo XP na conta (1 conta + bots, privado, começa na hora). */
  criar(formato: FormatoDoTorneio, nick: string, avatar: string, solo?: true): void;
  entrar(codigo: string, nick: string, avatar: string): void;
  confirmar(sim: boolean): void;
  escolherAvatar(avatar: string): void;
  /** A toalha das mesas (só o anfitrião, só no lobby; o servidor confere). */
  escolherToalha(toalha: string): void;
  /** O aviso do momento sobre outra pessoa da mesa, ou nada. Some sozinho. */
  avisoDaMesa: AvisoDaMesa | null;
  iniciar(): void;
  sair(): void;
}

export function useTorneioOnline(abridor?: AbridorDeTorneio): TorneioOnline {
  const servidor = useMemo(() => servidorConfigurado(), []);
  const identidade = useMemo(() => provedorDoTorneio(), []);
  const indisponivel = !servidor.ok
    ? "Torneio online indisponível nesta publicação: o servidor do jogo não está configurado."
    : !identidade && !abridor
      ? "O torneio online precisa de conta. Ele está disponível na versão publicada do KING."
      : null;
  const abrir = useMemo<AbridorDeTorneio | null>(
    () => abridor ?? (servidor.ok && identidade ? abridorDeTorneio(servidor.url, identidade) : null),
    [abridor, servidor, identidade],
  );

  const sessao = useRef<SessaoDoTorneio | null>(null);
  /** Onde mora a volta de QUEM ENTROU nesta sessão. Trocar de conta no meio não muda isto. */
  const cofreDaSessao = useRef<Armazenamento | null>(null);
  const [conexao, setConexao] = useState<ConexaoDoTorneio>("fora");
  const [erro, setErro] = useState<string | null>(null);
  const [estado, setEstado] = useState<EstadoDoTorneio | null>(null);
  const [voce, setVoce] = useState<VoceNoTorneio | null>(null);
  const [minhaMesa, setMinhaMesa] = useState<SuaMesa | null>(null);
  const [recusa, setRecusa] = useState<string | null>(null);
  const [ultimo, setUltimo] = useState<string | null>(() => lerUltimoTorneio());
  const [aviso, setAviso] = useState<string | null>(null);
  const [prazo, setPrazo] = useState<TorneioOnline["prazo"]>(null);
  const [intervalo, setIntervalo] = useState<TorneioOnline["intervalo"]>(null);
  const [saiuDeVez, setSaiuDeVez] = useState<string | null>(null);
  const { aviso: avisoDaMesa, receber: receberPresenca, limpar: limparAvisos } = useAvisosDaMesa();
  /** Quem espera a resposta do "Ausentar-me" (o prazo do servidor). */
  const esperaDoPrazo = useRef<(() => void) | null>(null);

  // O PRAZO DE VOLTA, NO CLIENTE: conectado, o "visto em" é renovado; fora, o registro vencido é
  // apagado e o botão some sozinho, com um aviso discreto. Quem decide de verdade é o servidor.
  useEffect(() => {
    const pulso = () => {
      const s = sessao.current;
      if (s && conexao === "conectado") { renovarUltimoTorneio(s.codigo, undefined, cofreDaSessao.current); return; }
      if (s) return; // reconectando: o servidor ainda decide
      const vencido = ultimoTorneioExpirado();
      if (vencido) {
        esquecerUltimoTorneio();
        setUltimo(null);
        setAviso(AVISO_DE_PRAZO_ESGOTADO);
      }
    };
    pulso();
    const id = setInterval(pulso, PULSO_DA_RETOMADA_MS);
    const aoVoltarATela = () => { if (document.visibilityState === "visible") pulso(); };
    document.addEventListener("visibilitychange", aoVoltarATela);
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", aoVoltarATela); };
  }, [conexao]);

  const conectar = useCallback(async (pedido: PedidoDeTorneio) => {
    if (!abrir || sessao.current || conexao === "conectando") return;
    setErro(null);
    setAviso(null);
    setSaiuDeVez(null);
    setPrazo(null);
    setIntervalo(null);
    limparAvisos();
    setConexao("conectando");
    const antes = cofreDaVolta();
    try {
      const s = await abrirTorneioComPrazo(abrir, pedido);
      sessao.current = s;
      // A conta que ENTROU, mesmo que a deste aparelho tenha mudado (ou nascido) durante a conexão.
      const cofre = s.conta ? cofreDaConta(s.conta) : antes;
      cofreDaSessao.current = cofre;
      guardarUltimoTorneio(s.codigo, undefined, undefined, cofre);
      setUltimo(s.codigo);
      guardarQuemNoTorneio(s.codigo, { nick: pedido.nick, avatar: pedido.avatar }, cofre);
      anotarEntradaOnline(cofre);
      s.aoMudarEstado((e) => setEstado(e));
      s.ao("TORNEIO_VOCE", (v) => setVoce(v));
      s.ao("TORNEIO_SUA_MESA", (m) => setMinhaMesa(m));
      // O PRAZO, PELO SERVIDOR: conta a partir de quando chegou, no relógio monotônico; e fica gravado
      // (`prazoAte`) para o "Voltar ao torneio" saber até quando — sem nunca renovar sozinho.
      s.ao("TORNEIO_PRAZO", (p) => {
        setPrazo(p.restaMs === null || p.motivo === null ? null : { ate: performance.now() + p.restaMs, motivo: p.motivo });
        gravarPrazoDoServidor(s.codigo, p.restaMs, undefined, cofre);
        esperaDoPrazo.current?.();
      });
      s.ao("TORNEIO_PRESENCA", receberPresenca);
      s.ao("TORNEIO_INTERVALO", (iv) => setIntervalo({ fase: iv.fase, ate: performance.now() + iv.restaMs }));
      s.ao("TORNEIO_SAIU", (r) => {
        esquecerUltimoTorneio(cofre);
        setUltimo(null);
        setSaiuDeVez(r.message);
        setPrazo(null);
      });
      s.ao("TORNEIO_RECUSA", (r) => {
        // RETIRADO PELO SERVIDOR (ausência ou inatividade além do prazo, com a conexão ainda aberta): a
        // volta já está fechada — o "Voltar ao torneio" sai e fica só o aviso discreto.
        if (r.code === "TORNEIO_ABANDONADO") {
          esquecerUltimoTorneio(cofre);
          setUltimo(null);
          setAviso(AVISO_DE_PRAZO_ESGOTADO);
          return;
        }
        setRecusa(r.message);
      });
      // A queda é o último instante em que a conexão foi vista: o prazo de volta conta dali.
      s.aoCair(() => { renovarUltimoTorneio(s.codigo, undefined, cofre); setConexao("reconectando"); });
      s.aoVoltar(() => setConexao("conectado"));
      s.aoSair(() => { renovarUltimoTorneio(s.codigo, undefined, cofre); sessao.current = null; setConexao("encerrada"); });
      setEstado(s.estado());
      setConexao("conectado");
    } catch (e) {
      // O "Voltar ao torneio" some SÓ quando o servidor confirma que aquele torneio não existe mais
      // (ver `deveEsquecerOUltimo`). Prazo, rede, 5xx ou recusa: a retomada fica para a próxima.
      if (deveEsquecerOUltimo(pedido, e, codigoGuardado(antes))) {
        esquecerUltimoTorneio(antes);
        setUltimo(null);
        if (prazoDeVoltaEsgotado(e)) setAviso(AVISO_DE_PRAZO_ESGOTADO);
        else setErro(AVISO_DO_TORNEIO_ANTERIOR);
      } else if (prazoDeVoltaEsgotado(e)) {
        setAviso(AVISO_DE_PRAZO_ESGOTADO);
      } else {
        setErro(mensagemDoTorneio(e));
      }
      setConexao("erro");
    }
  }, [abrir, conexao]);

  useEffect(() => () => { sessao.current?.sair(); sessao.current = null; }, []);

  // O AVATAR TROCADO NO LOBBY, quando o servidor confirma: se a pessoa sair e voltar pela Home, volta com ele.
  // Só no lobby: ao iniciar, os números mudam, e por um instante o meu poderia ser o de outra pessoa.
  const meuAvatar = estado?.status === "lobby" && voce
    ? estado.participantes.find((x) => x.id === voce.participanteId)?.avatar : undefined;
  useEffect(() => {
    const codigo = sessao.current?.codigo;
    const cofre = cofreDaSessao.current;
    const quem = codigo ? quemNoTorneio(codigo, cofre) : null;
    if (codigo && quem && meuAvatar && meuAvatar !== quem.avatar) guardarQuemNoTorneio(codigo, { ...quem, avatar: meuAvatar }, cofre);
  }, [meuAvatar]);

  const enviar = sessao.current;
  const ausentar = useCallback(async () => {
    const s = sessao.current;
    if (!s) return;
    // Espera o servidor dizer o prazo (até 3 s); sem resposta, sai assim mesmo — e a tela não inventa contagem.
    await new Promise<void>((ok) => {
      const id = setTimeout(() => { esperaDoPrazo.current = null; ok(); }, 3_000);
      esperaDoPrazo.current = () => { clearTimeout(id); esperaDoPrazo.current = null; ok(); };
      s.enviar("TORNEIO_AUSENTAR", {});
    });
    s.sair();
    sessao.current = null;
    setEstado(null);
    setVoce(null);
    setMinhaMesa(null);
    setIntervalo(null);
    limparAvisos();
    setUltimo(lerUltimoTorneio());
    setAviso(AVISO_DE_AUSENCIA);
    setConexao("fora");
  }, []);
  return {
    indisponivel,
    conexao,
    erro,
    estado,
    voce,
    minhaMesa,
    recusa,
    ultimo,
    aviso,
    prazo,
    intervalo,
    saiuDeVez,
    pronto: () => { setRecusa(null); enviar?.enviar("TORNEIO_PRONTO", {}); },
    ausentar,
    abandonar: () => { setRecusa(null); enviar?.enviar("TORNEIO_ABANDONAR", {}); },
    criar: (formato, nick, avatar, solo) => {
      void conectar(solo === true ? { tipo: "criar", formato, nick, avatar, solo } : { tipo: "criar", formato, nick, avatar });
    },
    entrar: (codigo, nick, avatar) => { void conectar({ tipo: "entrar", codigo: codigo.replace(/\D/g, ""), nick, avatar }); },
    confirmar: (sim) => { setRecusa(null); enviar?.enviar("TORNEIO_CONFIRMAR", { confirmado: sim }); },
    escolherAvatar: (avatar) => { setRecusa(null); enviar?.enviar("TORNEIO_AVATAR", { avatar }); },
    escolherToalha: (theme) => { setRecusa(null); enviar?.enviar("TORNEIO_TOALHA", { theme }); },
    avisoDaMesa,
    iniciar: () => { setRecusa(null); enviar?.enviar("TORNEIO_INICIAR", {}); },
    sair: () => {
      sessao.current?.sair();
      sessao.current = null;
      setEstado(null);
      setVoce(null);
      setMinhaMesa(null);
      setIntervalo(null);
      limparAvisos();
      setSaiuDeVez(null);
      setConexao("fora");
    },
  };
}
