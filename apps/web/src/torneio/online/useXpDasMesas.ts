// O XP DE CADA MESA DO TORNEIO ONLINE (regra 3, 07/12/2026) — só leitura, só crédito efetivo do ledger.
//
// O servidor credita UMA vez por mesa concluída (motivo `mesa_torneio_v3`, `partida_id` = `<torneio>:<fase>:<mesa>`).
// Ao fim de cada mesa DESTA PESSOA, este hook busca o lançamento (com tentativas limitadas, como o Placar Final) e
// entrega a recompensa para a sequência premium. Regras:
//   • SÓ celebra o que o ledger confirmou. Sem confirmação no fim das tentativas = "XP a confirmar" (mensagem, sem
//     número, sem simulação) — nunca um valor calculado aqui;
//   • UMA vez por mesa e por conta neste aparelho (`king:xp:celebrados`, com a trava do navegador). Recarregar,
//     reconectar ou abrir o torneio em outro aparelho não repete: o gatilho é o FIM DA MESA ao vivo (mesas que
//     já estavam encerradas quando a tela montou nunca disparam);
//   • puramente local e visual: o jogo, os prazos e os outros jogadores nem sabem que isto existe.
import { useCallback, useEffect, useRef, useState } from "react";
import type { Fase, Modalidade, Posicao } from "@king/engine";
import { fasesDaModalidade } from "@king/engine";
import type { LeitorDeProgresso } from "../../auth/progresso.js";
import { liberarCelebracao, reservarCelebracaoComTrava } from "../../game/celebracaoDoXp.js";
import { recompensaDaConta, type ClassificacaoFinal, type RecompensaDaPartida } from "../../game/recompensaDoXp.js";
import type { XpDaPartida } from "../../game/xpDaPartida.js";
import type { EstadoDoTorneio, MesaLida } from "./estado.js";

/** Espera ANTES de cada tentativa (≈15 s no total): o crédito costuma chegar em segundos. */
export const ESPERAS_DA_MESA_MS: readonly number[] = [0, 1_000, 2_000, 4_000, 8_000];

export type RecompensaDaMesa =
  | { tipo: "confirmada"; r: RecompensaDaPartida; avanca: boolean; chave: string }
  | { tipo: "pendente"; c: ClassificacaoFinal; avanca: boolean; chave: string };

type LeitorDaMesa = Pick<LeitorDeProgresso, "mesasDoTorneioCreditadas" | "meuProgresso" | "temSessao"> & Partial<Pick<LeitorDeProgresso, "houveLancamentoDepois">>;

/** O id do lançamento de uma mesa (`<torneioId>:<fase>:<mesa>`), como o servidor o grava. */
export const partidaDaMesa = (torneioId: string, m: Pick<MesaLida, "fase" | "indice">): string => `${torneioId.toLowerCase()}:${m.fase}:${m.indice}`;

/** As mesas ENCERRADAS em que a pessoa jogou. */
export function minhasMesasEncerradas(e: EstadoDoTorneio | null, participanteId: number | null | undefined): MesaLida[] {
  if (!e || participanteId === null || participanteId === undefined) return [];
  return e.mesas.filter((m) => m.estado === "encerrada" && m.assentos.includes(participanteId));
}

/**
 * A MODALIDADE DE XP DESTE TORNEIO, como o servidor a decide (08/12/2026): torneio solo, ou com MENOS DE 2 humanos
 * na chave, é INDIVIDUAL (60/55); com 2+ humanos, online (110/105). Só rótulo da tela "XP a confirmar": o número
 * creditado vem sempre do ledger.
 */
export function modalidadeDoTorneioLido(e: Pick<EstadoDoTorneio, "formato" | "participantes" | "solo">): Modalidade {
  // Sem a lista de participantes (estado ainda incompleto) não há como contar: fica o rótulo de sempre.
  const humanos = e.participantes.filter((p) => p.humano).length;
  const individual = e.solo === true || (e.participantes.length > 0 && humanos < 2);
  if (e.formato === "copa32") return individual ? "torneio_individual_32" : "torneio_online_32";
  return individual ? "torneio_individual_16" : "torneio_online_16";
}

/** A classificação que o SERVIDOR já mandou para a mesa (ordem e pontos), ou `null` se faltar. */
export function classificacaoDaMesa(e: EstadoDoTorneio, m: MesaLida, participanteId: number): ClassificacaoFinal | null {
  const pos = m.ordem.indexOf(participanteId) + 1;
  if (pos < 1 || pos > 4) return null;
  const modalidade = modalidadeDoTorneioLido(e);
  const fase: Fase | undefined = fasesDaModalidade(modalidade)[m.fase];
  if (!fase) return null;
  const assento = m.assentos.indexOf(participanteId);
  return { modalidade, fase, posicao: pos as Posicao, pontos: m.pontos[assento] ?? null };
}

/** Para o botão: "Próxima fase" só se a pessoa avançou e a fase não é a última. */
export const avancouDaMesa = (e: EstadoDoTorneio, m: MesaLida, participanteId: number): boolean =>
  m.ordem.indexOf(participanteId) >= 0 && m.ordem.indexOf(participanteId) < 2 && m.fase < e.totalFases - 1;

const dormir = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));

/**
 * Busca o crédito DESTA mesa. `xp` pronto para `recompensaDaConta`, ou `null` (sem crédito ainda / leitura falhou).
 * A atribuição da subida segue a ordem oficial: só se não há lançamento posterior desta conta.
 */
export async function buscarXpDaMesa(
  leitor: LeitorDaMesa, torneioId: string, partidaId: string,
  opcoes: { cancelado: () => boolean; esperas?: readonly number[]; esperar?: (ms: number) => Promise<void> },
): Promise<XpDaPartida | null> {
  const esperar = opcoes.esperar ?? dormir;
  for (const ms of opcoes.esperas ?? ESPERAS_DA_MESA_MS) {
    if (opcoes.cancelado()) return null;
    if (ms > 0) await esperar(ms);
    if (opcoes.cancelado()) return null;
    const mesas = await leitor.mesasDoTorneioCreditadas(torneioId).catch(() => null);
    if (opcoes.cancelado()) return null;
    const mesa = mesas?.find((x) => x.partidaId === partidaId);
    if (!mesa) continue;
    const progresso = await leitor.meuProgresso().catch(() => null);
    if (opcoes.cancelado()) return null;
    if (!progresso) continue; // sem o progresso relido não há o que mostrar com segurança: tenta de novo
    let ultimoLancamento: boolean | null = null;
    if (leitor.houveLancamentoDepois) {
      const depois = await leitor.houveLancamentoDepois(mesa.lancamento).catch(() => null);
      ultimoLancamento = depois === null ? null : !depois;
    }
    return {
      credito: { xpDelta: mesa.xpDelta, posicao: mesa.composicaoV3.posicao, lancamento: mesa.lancamento, composicaoV3: mesa.composicaoV3 },
      progresso,
      ...(ultimoLancamento !== null ? { ultimoLancamento } : {}),
    };
  }
  return null;
}

/**
 * Observa o fim das mesas da pessoa e entrega, uma por vez, a recompensa de cada uma. `fechar()` passa à próxima.
 * Sem leitor (publicação sem identidade) ou sem sessão: nunca celebra nada.
 */
export function useXpDasMesas(
  torneioId: string | undefined, participanteId: number | null | undefined, estado: EstadoDoTorneio | null,
  leitor: LeitorDaMesa | null,
  /** Só para teste: tentativas e espera próprias (relógio falso). */
  busca: { esperas?: readonly number[]; esperar?: (ms: number) => Promise<void> } = {},
): { atual: RecompensaDaMesa | null; fechar: () => void } {
  const buscaAgora = useRef(busca);
  buscaAgora.current = busca;
  const [atual, setAtual] = useState<RecompensaDaMesa | null>(null);
  const baseline = useRef<Set<string> | null>(null); // mesas já encerradas quando a tela montou: nunca disparam
  const fila = useRef<MesaLida[]>([]);
  const ocupado = useRef(false);
  const viva = useRef(true);
  const estadoAgora = useRef(estado);
  estadoAgora.current = estado;
  const [versao, acordar] = useState(0);

  useEffect(() => { viva.current = true; return () => { viva.current = false; }; }, []);

  // 1) detectar as mesas que ACABARAM de terminar
  const encerradas = minhasMesasEncerradas(estado, participanteId);
  const chaveDasEncerradas = encerradas.map((m) => m.id).sort().join("|");
  useEffect(() => {
    if (!estado || participanteId === null || participanteId === undefined) return;
    if (baseline.current === null) { baseline.current = new Set(encerradas.map((m) => m.id)); return; }
    const novas = encerradas.filter((m) => !baseline.current!.has(m.id));
    if (!novas.length) return;
    novas.forEach((m) => baseline.current!.add(m.id));
    fila.current.push(...novas.sort((a, b) => a.fase - b.fase || a.indice - b.indice));
    acordar((n) => n + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a chave resume a lista
  }, [chaveDasEncerradas, participanteId, !!estado]);

  // 2) processar a fila, uma mesa por vez (só quando não há recompensa na tela)
  const processar = useCallback(async () => {
    if (ocupado.current || !torneioId || !leitor || participanteId === null || participanteId === undefined) return;
    ocupado.current = true;
    try {
      while (fila.current.length && viva.current) {
        const m = fila.current.shift()!;
        const e = estadoAgora.current;
        if (!e) continue;
        const sessao = (() => { try { return leitor.temSessao(); } catch { return false; } })();
        if (!sessao) continue; // sem conta lida, nada é celebrado
        const partidaId = partidaDaMesa(torneioId, m);
        const xp = await buscarXpDaMesa(leitor, torneioId, partidaId, { cancelado: () => !viva.current, ...buscaAgora.current });
        if (!viva.current) return;
        const eAgora = estadoAgora.current ?? e;
        const mAgora = eAgora.mesas.find((x) => x.id === m.id) ?? m;
        const avanca = avancouDaMesa(eAgora, mAgora, participanteId);
        const chave = `mesa:${partidaId}`;
        const r = xp ? recompensaDaConta(xp, chave) : null;
        if (r) {
          const minha = await reservarCelebracaoComTrava(r.nivel.conta, chave);
          if (!viva.current) { if (minha) liberarCelebracao(r.nivel.conta, chave); return; }
          if (!minha) continue; // já celebrada neste aparelho
          setAtual({ tipo: "confirmada", r, avanca, chave });
        } else {
          // Crédito não confirmado (ou ilegível): a classificação do servidor + "XP a confirmar". Sem número.
          const c = classificacaoDaMesa(eAgora, mAgora, participanteId);
          if (!c) continue;
          setAtual({ tipo: "pendente", c, avanca, chave });
        }
        return; // uma por vez: a próxima só depois de `fechar`
      }
    } finally {
      ocupado.current = false;
    }
  }, [torneioId, leitor, participanteId]);

  const naTela = atual !== null;
  useEffect(() => {
    if (naTela) return;
    void processar();
  }, [naTela, processar, versao]);

  const fechar = useCallback(() => {
    setAtual(null);
    acordar((n) => n + 1);
  }, []);
  return { atual, fechar };
}
