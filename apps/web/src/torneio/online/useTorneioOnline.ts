// O TORNEIO ONLINE NO CLIENTE — conexão, estado lido, "quem sou eu" e "qual é a minha mesa".
//
// Tudo que decide o torneio está no servidor. O hook só abre a sessão, espelha o estado sincronizado,
// guarda o que o servidor contou SÓ para esta pessoa (`TORNEIO_VOCE`, `TORNEIO_SUA_MESA`) e manda as
// três intenções que existem: escolher bicho, confirmar presença e (anfitrião) iniciar.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormatoDoTorneio, SuaMesa, VoceNoTorneio } from "@king/protocol";
import { servidorConfigurado } from "../../net/servidor.js";
import {
  abridorDeTorneio, abrirTorneioComPrazo, AVISO_DE_PRAZO_ESGOTADO, AVISO_DO_TORNEIO_ANTERIOR, deveEsquecerOUltimo,
  esquecerUltimoTorneio, guardarUltimoTorneio, lerUltimoTorneio, mensagemDoTorneio, prazoDeVoltaEsgotado,
  codigoGuardado, provedorDoTorneio, renovarUltimoTorneio, ultimoTorneioExpirado,
  type AbridorDeTorneio, type PedidoDeTorneio, type SessaoDoTorneio,
} from "./sessao.js";
import type { EstadoDoTorneio } from "./estado.js";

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
  criar(formato: FormatoDoTorneio, nick: string, avatar: string): void;
  entrar(codigo: string, nick: string, avatar: string): void;
  confirmar(sim: boolean): void;
  escolherAvatar(avatar: string): void;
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
  const [conexao, setConexao] = useState<ConexaoDoTorneio>("fora");
  const [erro, setErro] = useState<string | null>(null);
  const [estado, setEstado] = useState<EstadoDoTorneio | null>(null);
  const [voce, setVoce] = useState<VoceNoTorneio | null>(null);
  const [minhaMesa, setMinhaMesa] = useState<SuaMesa | null>(null);
  const [recusa, setRecusa] = useState<string | null>(null);
  const [ultimo, setUltimo] = useState<string | null>(() => lerUltimoTorneio());
  const [aviso, setAviso] = useState<string | null>(null);

  // O PRAZO DE VOLTA, NO CLIENTE: conectado, o "visto em" é renovado; fora, o registro vencido é
  // apagado e o botão some sozinho, com um aviso discreto. Quem decide de verdade é o servidor.
  useEffect(() => {
    const pulso = () => {
      const s = sessao.current;
      if (s && conexao === "conectado") { renovarUltimoTorneio(s.codigo); return; }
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
    setConexao("conectando");
    try {
      const s = await abrirTorneioComPrazo(abrir, pedido);
      sessao.current = s;
      guardarUltimoTorneio(s.codigo);
      setUltimo(s.codigo);
      s.aoMudarEstado((e) => setEstado(e));
      s.ao("TORNEIO_VOCE", (v) => setVoce(v));
      s.ao("TORNEIO_SUA_MESA", (m) => setMinhaMesa(m));
      s.ao("TORNEIO_RECUSA", (r) => {
        // RETIRADO PELO SERVIDOR (ausência ou inatividade além do prazo, com a conexão ainda aberta): a
        // volta já está fechada — o "Voltar ao torneio" sai e fica só o aviso discreto.
        if (r.code === "TORNEIO_ABANDONADO") {
          esquecerUltimoTorneio();
          setUltimo(null);
          setAviso(AVISO_DE_PRAZO_ESGOTADO);
          return;
        }
        setRecusa(r.message);
      });
      // A queda é o último instante em que a conexão foi vista: o prazo de volta conta dali.
      s.aoCair(() => { renovarUltimoTorneio(s.codigo); setConexao("reconectando"); });
      s.aoVoltar(() => setConexao("conectado"));
      s.aoSair(() => { renovarUltimoTorneio(s.codigo); sessao.current = null; setConexao("encerrada"); });
      setEstado(s.estado());
      setConexao("conectado");
    } catch (e) {
      // O "Voltar ao torneio" some SÓ quando o servidor confirma que aquele torneio não existe mais
      // (ver `deveEsquecerOUltimo`). Prazo, rede, 5xx ou recusa: a retomada fica para a próxima.
      if (deveEsquecerOUltimo(pedido, e, codigoGuardado())) {
        esquecerUltimoTorneio();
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

  const enviar = sessao.current;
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
    criar: (formato, nick, avatar) => { void conectar({ tipo: "criar", formato, nick, avatar }); },
    entrar: (codigo, nick, avatar) => { void conectar({ tipo: "entrar", codigo: codigo.replace(/\D/g, ""), nick, avatar }); },
    confirmar: (sim) => { setRecusa(null); enviar?.enviar("TORNEIO_CONFIRMAR", { confirmado: sim }); },
    escolherAvatar: (avatar) => { setRecusa(null); enviar?.enviar("TORNEIO_AVATAR", { avatar }); },
    iniciar: () => { setRecusa(null); enviar?.enviar("TORNEIO_INICIAR", {}); },
    sair: () => {
      sessao.current?.sair();
      sessao.current = null;
      setEstado(null);
      setVoce(null);
      setMinhaMesa(null);
      setConexao("fora");
    },
  };
}
