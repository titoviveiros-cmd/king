// QUANDO CELEBRAR O XP (28/11/2026). A decisão é tomada UMA vez por lançamento:
//   • crédito confirmado e positivo + progresso relido + conta conhecida → reserva a celebração;
//   • reservou agora → anima, e a subida de nível (se houve) abre sozinha uma vez;
//   • já estava reservada (recarga, outra aba, reenvio) → nada anima: o bloco estático de antes;
//   • sem crédito no fim das tentativas → a partida fica PENDENTE para a Home; confirmado → sai.
// Os itens que a subida liberou são marcados como celebrados no MESMO armazenamento da vitrine, para a
// Home não celebrá-los de novo.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { marcarCelebrados } from "../auth/cosmeticos.js";
import type { ProgressoDoJogador, LeitorDeProgresso } from "../auth/progresso.js";
import {
  desbloqueiosDaSubida, liberarCelebracao, partidasPendentes, reservarCelebracaoComTrava, resultadoDaPartida, resultadoDoCreditoV3, resultadoDoTorneio, subiuDeNivel,
  torneiosPendentes, type FilaDePendentes, type ResultadoDoXp,
} from "./celebracaoDoXp.js";
import { buscarXpDaPartida, creditoResolvido, leitorComoDePartida, type FaseDoXp, type XpDaPartida } from "./xpDaPartida.js";

export interface CelebracaoDoXp {
  resultado: ResultadoDoXp | null;
  /** Esta tela é a que celebra (primeira vez deste lançamento aqui). */
  animar: boolean;
  subiu: boolean;
  subidaAberta: boolean;
  abrirSubida: () => void;
  fecharSubida: () => void;
}

function marcarItensDaSubida(r: ResultadoDoXp): void {
  const itens = desbloqueiosDaSubida(r);
  if (itens.length) marcarCelebrados(r.conta, itens.map((i) => i.id));
}

export function useCelebracaoDoXp(xp: XpDaPartida | null, matchId: string | undefined, fase: FaseDoXp, painelPodeAbrir = true): CelebracaoDoXp {
  // REGRA 3: crédito com composição nova usa o resultado da regra 3 (sem o teto de 150 nem o "uma subida só" da regra 2).
  const resultado = useMemo(
    () => (xp?.credito.composicaoV3 && matchId ? resultadoDoCreditoV3(xp, `partida:${matchId.toLowerCase()}`) : resultadoDaPartida(xp, matchId)),
    [xp, matchId],
  );
  return useCelebracaoDoResultado(resultado, matchId, fase, partidasPendentes, creditoResolvido(xp), painelPodeAbrir);
}

/**
 * O mesmo, para um resultado já montado: partida ou torneio (`id` é o da fila de pendências dele).
 * `resolvido`: ver `creditoResolvido`. `painelPodeAbrir`: segura o painel da subida (o pódio tem o seu
 * momento antes). Os itens só são marcados como vistos quando o painel abre DE VERDADE: quem sai antes
 * ainda os vê na vitrine da Home.
 *
 * SAIR ANTES DE VER (30/11/2026): se esta tela reservou a celebração mas a pessoa saiu antes de o painel da subida
 * abrir, a reserva é DEVOLVIDA e a pendência volta: a Home celebra UMA vez. O mesmo vale se ela sair enquanto a
 * trava do navegador ainda estava sendo obtida (a reserva chegaria depois, sem ninguém para ver).
 */
export function useCelebracaoDoResultado(
  resultado: ResultadoDoXp | null, id: string | undefined, fase: FaseDoXp, fila: FilaDePendentes,
  resolvido: boolean, painelPodeAbrir = true,
): CelebracaoDoXp {
  const decidido = useRef<string | null>(null);
  const [animar, setAnimar] = useState(false);
  const [subidaAberta, setSubidaAberta] = useState(false);
  const montado = useRef(true);
  const reservado = useRef<ResultadoDoXp | null>(null); // o que ESTA tela reservou
  const painelJaAbriu = useRef(false);
  const daFila = useRef({ id, fila });
  daFila.current = { id, fila };
  const naTela = useRef<ResultadoDoXp | null>(null); // o lançamento que a tela mostra AGORA
  naTela.current = resultado;

  useEffect(() => {
    montado.current = true;
    return () => {
      montado.current = false;
      const r = reservado.current;
      if (r && subiuDeNivel(r) && !painelJaAbriu.current) {
        liberarCelebracao(r.conta, r.referencia);
        if (daFila.current.id) daFila.current.fila.lembrar(daFila.current.id);
      }
    };
  }, []);

  useEffect(() => {
    if (!id) return;
    if (fase === "nao-confirmado" || (fase === "confirmado" && !resolvido)) fila.lembrar(id);
    else if (fase === "confirmado") fila.esquecer(id);
  }, [fase, id, fila, resolvido]);

  useEffect(() => {
    if (!resultado || decidido.current === resultado.referencia) return;
    decidido.current = resultado.referencia;
    void reservarCelebracaoComTrava(resultado.conta, resultado.referencia).then((minha) => {
      if (!minha) return;
      // A tela foi embora, ou passou a mostrar outro lançamento ou conta, durante a trava: ninguém viu,
      // nada é gasto. Reler o MESMO lançamento só troca o objeto, e a celebração continua valendo.
      const agora = naTela.current;
      if (!montado.current || agora?.referencia !== resultado.referencia || agora.conta !== resultado.conta) {
        liberarCelebracao(resultado.conta, resultado.referencia);
        if (daFila.current.id) daFila.current.fila.lembrar(daFila.current.id);
        return;
      }
      reservado.current = resultado;
      setAnimar(true);
      if (subiuDeNivel(resultado)) setSubidaAberta(true);
    });
  }, [resultado]);

  const painelAberto = subidaAberta && painelPodeAbrir;
  useEffect(() => {
    if (!painelAberto || !resultado) return;
    painelJaAbriu.current = true;
    marcarItensDaSubida(resultado);
  }, [painelAberto, resultado]);

  return {
    resultado,
    animar,
    subiu: !!resultado && subiuDeNivel(resultado),
    subidaAberta: painelAberto,
    abrirSubida: useCallback(() => setSubidaAberta(true), []),
    fecharSubida: useCallback(() => setSubidaAberta(false), []),
  };
}

/** Quanto a vitrine da Home espera, no máximo, pela busca dos créditos atrasados. */
export const TETO_DA_BUSCA_NA_HOME_MS = 8_000;

/**
 * NA HOME: o crédito que chegou DEPOIS do Placar Final (ou com o app fechado). Para cada partida
 * pendente deste aparelho, relê o crédito pelo leitor oficial — sob a sessão de agora — e celebra
 * UMA (a mais recente com crédito não celebrado). Uma leitura por pendência, por visita à Home.
 * Depois das partidas, os TORNEIOS pendentes (quem foi eliminado e saiu antes do fim): a outra
 * celebração, se houver, fica para a próxima visita — nunca duas em cima uma da outra.
 */
export function useXpQueChegouDepois(
  leitor: (Pick<LeitorDeProgresso, "creditoDaPartida" | "meuProgresso"> & Partial<Pick<LeitorDeProgresso, "houveLancamentoDepois" | "creditoDoTorneio">>) | null,
  progresso: ProgressoDoJogador | null, ativo: boolean,
): { resultado: ResultadoDoXp | null; buscando: boolean; fechar: () => void } {
  const [resultado, setResultado] = useState<ResultadoDoXp | null>(null);
  // Enquanto procura, a vitrine espera (senão ela e o painel anunciariam os MESMOS itens). Com teto: rede
  // travada nunca segura a vitrine para sempre.
  const [buscando, setBuscando] = useState(false);
  useEffect(() => {
    if (!ativo || !leitor || !progresso?.playerId) return;
    const { creditoDoTorneio } = leitor;
    const deTorneio = creditoDoTorneio ? leitorComoDePartida({ ...leitor, creditoDoTorneio }) : null;
    const lista = [
      ...partidasPendentes.listar().reverse().map((id) => ({ id, fila: partidasPendentes, fonte: leitor, montar: resultadoDaPartida })),
      ...(deTorneio ? torneiosPendentes.listar().reverse().map((id) => ({ id, fila: torneiosPendentes, fonte: deTorneio, montar: resultadoDoTorneio })) : []),
    ];
    if (!lista.length) return;
    let cancelado = false;
    setBuscando(true);
    const teto = setTimeout(() => setBuscando(false), TETO_DA_BUSCA_NA_HOME_MS);
    void (async () => {
      for (const { id, fila, fonte, montar } of lista) {
        // Uma tentativa só (sem esperas): a Home não fica perguntando.
        const r = await buscarXpDaPartida(fonte, id, { cancelado: () => cancelado, esperas: [0] });
        if (cancelado) return;
        if (!r || !creditoResolvido(r)) continue; // segue pendente (sem crédito ainda, outra conta, leitura pela metade)
        // A atribuição segue a ordem oficial: sem lançamento posterior, a subida é deste crédito; com
        // outro crédito depois, mostra-se a conta como está, sem "A → B".
        const res = montar(r, id);
        const minha = res ? await reservarCelebracaoComTrava(res.conta, res.referencia) : false;
        // Saiu da Home (ou trocou de conta) durante a trava: a reserva é devolvida e a pendência NÃO é apagada.
        if (cancelado) { if (res && minha) liberarCelebracao(res.conta, res.referencia); return; }
        fila.esquecer(id);
        if (res && minha) {
          // os itens da subida só são marcados como vistos quando o painel ABRE (`useVitrineEPainelDaHome`)
          setResultado(res);
          return;
        }
      }
    })().catch(() => undefined).finally(() => { if (!cancelado) { clearTimeout(teto); setBuscando(false); } });
    return () => { cancelado = true; clearTimeout(teto); setBuscando(false); };
  }, [leitor, progresso?.playerId, ativo]);
  return { resultado, buscando, fechar: useCallback(() => setResultado(null), []) };
}
