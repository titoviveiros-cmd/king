// SIMULAÇÃO DA EXPERIÊNCIA DO XP — SÓ PARA HOMOLOGAÇÃO (28/11/2026; estendida em 07/12/2026 para a regra 3).
//
// Existe SÓ nos builds de teste que ligam `VITE_KING_DEMO_XP=1` (o de homologação LAN / E2E). O build de produção
// nem carrega este arquivo: o `import()` em `App.tsx` fica num ramo morto que o Vite remove (provado por teste e
// por inspeção do `dist`, ver `game/demoForaDaProducao.test.ts`). Nada aqui lê ou grava crédito, banco, conta,
// armazenamento ou analytics: os números são FICTÍCIOS (mas saem do MESMO motor, `calcularXp`), ditos na tela como
// simulação. Serve para ver a sequência de recompensa nas seis modalidades, sem gerar XP de verdade em lugar nenhum.
import { useMemo, useState } from "react";
import {
  CONFIG_XP_ATIVA, MODALIDADES, calcularXp, fasesDaModalidade, POSICOES,
  type Fase, type Modalidade, type Posicao,
} from "@king/engine";
import { DESBLOQUEAVEIS } from "../auth/cosmeticos.js";
import type { ResultadoDoXp } from "../game/celebracaoDoXp.js";
import { progressoPelaCurva, xpParaNivel } from "../game/curvaDeNivel.js";
import {
  NOME_DA_FASE, NOME_DA_MODALIDADE, type RecompensaDaPartida,
} from "../game/recompensaDoXp.js";
import { SubidaDeNivel, XpConquistado } from "./CelebracaoDoXp.js";
import { RecompensaDaPartidaTela, RecompensaPendente } from "./RecompensaDaPartida.js";
import "./demoDoXp.css";

const BASE: ResultadoDoXp = {
  referencia: "simulacao", conta: "simulacao", xpGanho: 115, nivelAntes: 3, nivelDepois: 3,
  xpNoNivelAntes: 40, xpNoNivel: 155, xpDoNivel: 200, xpTotal: 405, atribuicao: "partida",
};
const CENAS: { rotulo: string; r: ResultadoDoXp; painel: boolean }[] = [
  { rotulo: "Ganho sem subir de nível", r: BASE, painel: false },
  { rotulo: "Subida de 1 nível", r: { ...BASE, xpGanho: 150, nivelAntes: 3, nivelDepois: 4, xpNoNivelAntes: null, xpNoNivel: 30, xpDoNivel: 250, xpTotal: 530 }, painel: true },
  { rotulo: "Subida de 2 níveis (torneio)", r: { ...BASE, xpGanho: 420, nivelAntes: 2, nivelDepois: 4, xpNoNivelAntes: null, xpNoNivel: 70, xpDoNivel: 250, xpTotal: 570 }, painel: true },
];

export type CenarioDeNivel = "sem-subir" | "sobe-1" | "sobe-varios" | "libera-item";
export type EstadoDoCreditoSimulado = "creditado" | "pendente";

export interface ParametrosDaSimulacao {
  modalidade: Modalidade;
  fase: Fase;
  posicao: Posicao;
  pontos: number;
  nivel: CenarioDeNivel;
  estado: EstadoDoCreditoSimulado;
  reducaoDiaria: boolean;
  comRanking: boolean;
  /** Qual evolução simular quando `comRanking` (v2, 08/12/2026): subiu, entrou no ranking ou manteve a posição. */
  estadoDoRanking?: EstadoDoRankingSimulado;
}

export type EstadoDoRankingSimulado = "subiu" | "entrou" | "manteve";
const RANKING_SIMULADO: Record<EstadoDoRankingSimulado, NonNullable<RecompensaDaPartida["ranking"]>> = {
  subiu: { periodo: "semanal", antes: 14, depois: 9 },
  entrou: { periodo: "semanal", antes: null, depois: 23 },
  manteve: { periodo: "semanal", antes: 4, depois: 4 },
};

const INDIVIDUAIS: readonly Modalidade[] = ["tradicional_individual", "torneio_individual_16", "torneio_individual_32"];

/** O ponto de partida do XP (total) para o cenário de nível pedido, dado o ganho. Só ilustração. */
export function xpAntesDoCenario(nivel: CenarioDeNivel, ganho: number): number {
  switch (nivel) {
    case "sem-subir": return xpParaNivel(12) + 5; // meio do nível 12: 650 de largura
    case "sobe-1": return Math.max(0, xpParaNivel(5) - Math.max(1, Math.ceil(ganho / 2)));
    case "sobe-varios": return xpParaNivel(2) - 1;
    case "libera-item": { const alvo = DESBLOQUEAVEIS[0]?.nivel ?? 2; return Math.max(0, xpParaNivel(alvo) - Math.max(1, Math.ceil(ganho / 2))); }
  }
}

/** A recompensa simulada: o XP vem do motor real (`calcularXp`), o nível da curva real; nada vem de banco. */
export function montarSimulacao(p: ParametrosDaSimulacao): RecompensaDaPartida {
  const c = calcularXp({ modalidade: p.modalidade, maosConcluidas: 10, posicao: p.posicao, pontos: p.pontos, fase: p.fase }, CONFIG_XP_ATIVA);
  const bruto = c.total;
  const reducao = p.reducaoDiaria ? Math.round(bruto * 0.75) : 0;
  const total = bruto - reducao;
  const antes = progressoPelaCurva(xpAntesDoCenario(p.nivel, total));
  const depois = progressoPelaCurva(antes.xpTotal + total);
  const origem = INDIVIDUAIS.includes(p.modalidade) ? "aparelho" : "conta";
  const chave = `simulacao:${p.modalidade}:${p.fase}:${p.posicao}`;
  return {
    chave, origem, modalidade: p.modalidade, fase: p.fase, posicao: p.posicao, pontos: p.pontos,
    composicao: { base: c.base, bonusClassificacao: c.bonusClassificacao, bonusDesempenho: c.bonusDesempenho, bonusFase: c.bonusFase, reducaoDiaria: reducao, bruto, total },
    nivel: {
      referencia: chave, conta: "simulacao", xpGanho: total, nivelAntes: antes.nivel, nivelDepois: depois.nivel,
      xpNoNivelAntes: antes.nivel === depois.nivel ? antes.xpNoNivel : null, xpNoNivel: depois.xpNoNivel, xpDoNivel: depois.xpDoNivel,
      xpTotal: depois.xpTotal, atribuicao: "partida",
    },
    ranking: p.comRanking && origem === "conta" ? RANKING_SIMULADO[p.estadoDoRanking ?? "subiu"] : null,
  };
}

const PADRAO: ParametrosDaSimulacao = {
  modalidade: "tradicional_online", fase: "inicial", posicao: 1, pontos: 300, nivel: "sem-subir", estado: "creditado", reducaoDiaria: false, comRanking: false,
};

/** Atalhos: um clique, um caso. */
export const ATALHOS: { id: string; rotulo: string; p: ParametrosDaSimulacao }[] = [
  { id: "individual-1", rotulo: "Individual · 1º", p: { ...PADRAO, modalidade: "tradicional_individual", posicao: 1, pontos: 420 } },
  { id: "mini-semi-2", rotulo: "Mini-torneio · semifinal 2º", p: { ...PADRAO, modalidade: "torneio_individual_16", fase: "semifinal", posicao: 2, pontos: 120 } },
  { id: "copa-final-1", rotulo: "Copa · final 1º (sobe níveis)", p: { ...PADRAO, modalidade: "torneio_individual_32", fase: "final", posicao: 1, pontos: 650, nivel: "sobe-varios" } },
  { id: "online-4-neg", rotulo: "Online · 4º, desempenho negativo", p: { ...PADRAO, posicao: 4, pontos: -400 } },
  { id: "torneio-online-final", rotulo: "Torneio online 32 · final 1º + item", p: { ...PADRAO, modalidade: "torneio_online_32", fase: "final", posicao: 1, pontos: 650, nivel: "libera-item", comRanking: true } },
  { id: "torneio-online-quartas", rotulo: "Torneio online 32 · quartas 3º + redução", p: { ...PADRAO, modalidade: "torneio_online_32", fase: "quartas", posicao: 3, pontos: -50, reducaoDiaria: true } },
  { id: "pendente", rotulo: "Crédito pendente", p: { ...PADRAO, modalidade: "torneio_online_16", fase: "semifinal", posicao: 2, pontos: 80, estado: "pendente" } },
];

const rotuloDoContinuar = (p: ParametrosDaSimulacao): string => {
  const avulsa = p.modalidade === "tradicional_individual" || p.modalidade === "tradicional_online";
  if (avulsa) return "Jogar novamente";
  const fases = fasesDaModalidade(p.modalidade);
  return p.fase !== fases[fases.length - 1] && p.posicao <= 2 ? "Próxima fase" : "Continuar";
};

export default function DemoDoXp({ onFechar }: { onFechar: () => void }) {
  const [cena, setCena] = useState(0);
  const [painel, setPainel] = useState(false);
  const [antigo, setAntigo] = useState(false);
  const [p, setP] = useState<ParametrosDaSimulacao>(PADRAO);
  const [disparo, setDisparo] = useState<ParametrosDaSimulacao | null>(null);
  const c = CENAS[cena];
  const fases = useMemo(() => fasesDaModalidade(p.modalidade), [p.modalidade]);
  const mudar = (parcial: Partial<ParametrosDaSimulacao>) => setP((a) => {
    const n = { ...a, ...parcial };
    const fs = fasesDaModalidade(n.modalidade);
    return fs.includes(n.fase) ? n : { ...n, fase: fs[0] };
  });
  const recompensa = useMemo(() => (disparo && disparo.estado === "creditado" ? montarSimulacao(disparo) : null), [disparo]);

  return (
    <div className="xpc-scrim xpc-demo" role="dialog" aria-modal="true" aria-label="Simulação da experiência de XP">
      <div className="xpc-painel xpc-demo-painel">
        <p className="xpc-aviso-demo" role="note">🧪 SIMULAÇÃO — dados fictícios de teste. Nenhum XP é creditado.</p>
        <div className="xpc-demo-cenas" aria-label="Atalhos">
          {ATALHOS.map((a) => (
            <button key={a.id} type="button" className="btn violet" data-testid={`atalho-${a.id}`} onClick={() => { setP(a.p); setDisparo(a.p); }}>{a.rotulo}</button>
          ))}
        </div>
        <div className="xpc-demo-form">
          <label>Modalidade
            <select data-testid="demo-modalidade" value={p.modalidade} onChange={(e) => mudar({ modalidade: e.target.value as Modalidade })}>
              {MODALIDADES.map((m) => <option key={m} value={m}>{NOME_DA_MODALIDADE[m]}</option>)}
            </select></label>
          <label>Fase
            <select data-testid="demo-fase" value={p.fase} onChange={(e) => mudar({ fase: e.target.value as Fase })}>
              {fases.map((f) => <option key={f} value={f}>{NOME_DA_FASE[f]}</option>)}
            </select></label>
          <label>Posição
            <select data-testid="demo-posicao" value={p.posicao} onChange={(e) => mudar({ posicao: Number(e.target.value) as Posicao })}>
              {POSICOES.map((x) => <option key={x} value={x}>{x}º</option>)}
            </select></label>
          <label>Pontos
            <input data-testid="demo-pontos" type="number" min={-1300} max={1300} step={10} value={p.pontos} onChange={(e) => mudar({ pontos: Math.max(-1300, Math.min(1300, Number(e.target.value) || 0)) })} /></label>
          <label>Nível
            <select data-testid="demo-nivel" value={p.nivel} onChange={(e) => mudar({ nivel: e.target.value as CenarioDeNivel })}>
              <option value="sem-subir">Sem subir</option>
              <option value="sobe-1">Sobe 1 nível</option>
              <option value="sobe-varios">Sobe vários níveis</option>
              <option value="libera-item">Libera item</option>
            </select></label>
          <label>Crédito
            <select data-testid="demo-estado" value={p.estado} onChange={(e) => mudar({ estado: e.target.value as EstadoDoCreditoSimulado })}>
              <option value="creditado">Creditado</option>
              <option value="pendente">Pendente (a confirmar)</option>
            </select></label>
          <label className="xpc-demo-check"><input data-testid="demo-reducao" type="checkbox" checked={p.reducaoDiaria} onChange={(e) => mudar({ reducaoDiaria: e.target.checked })} /> Redução diária</label>
          <label className="xpc-demo-check"><input data-testid="demo-ranking" type="checkbox" checked={p.comRanking} onChange={(e) => mudar({ comRanking: e.target.checked })} /> Ranking (dado fictício)</label>
          <label>Evolução
            <select data-testid="demo-ranking-estado" value={p.estadoDoRanking ?? "subiu"} disabled={!p.comRanking} onChange={(e) => mudar({ estadoDoRanking: e.target.value as EstadoDoRankingSimulado })}>
              <option value="subiu">subiu (14º → 9º)</option><option value="entrou">entrou (23º)</option><option value="manteve">manteve (4º)</option>
            </select></label>
        </div>
        <div className="xpc-demo-cenas">
          <button type="button" className="btn gold" data-testid="demo-disparar" onClick={() => setDisparo({ ...p })}>Disparar sequência</button>
          <button type="button" className="btn ghost" onClick={() => setAntigo((v) => !v)}>{antigo ? "Ocultar" : "Ver"} experiência anterior</button>
          <button type="button" className="btn ghost" onClick={onFechar}>Fechar simulação</button>
        </div>
        {antigo && (
          <>
            <div className="xpc-demo-cenas">
              {CENAS.map((x, i) => (
                <button key={x.rotulo} type="button" className={`btn ${i === cena ? "gold" : "violet"}`}
                  onClick={() => { setCena(i); setPainel(x.painel); }}>{x.rotulo}</button>
              ))}
            </div>
            <XpConquistado key={cena} r={c.r} posicao={1} onVerSubida={() => setPainel(true)} />
          </>
        )}
      </div>
      {antigo && painel && <SubidaDeNivel r={c.r} origem="🧪 Simulação — dados fictícios" onFechar={() => setPainel(false)} />}
      {disparo && recompensa && (
        <RecompensaDaPartidaTela key={`${recompensa.chave}:${recompensa.composicao.total}:${recompensa.nivel.xpTotal}`} r={recompensa}
          aviso="🧪 Simulação — dados fictícios" rotuloContinuar={rotuloDoContinuar(disparo)}
          onContinuar={() => setDisparo(null)} onFechar={() => setDisparo(null)} />
      )}
      {disparo && disparo.estado === "pendente" && (
        <RecompensaPendente c={{ modalidade: disparo.modalidade, fase: disparo.fase, posicao: disparo.posicao, pontos: disparo.pontos }}
          aviso="🧪 Simulação — dados fictícios" rotuloContinuar={rotuloDoContinuar(disparo)}
          onContinuar={() => setDisparo(null)} onFechar={() => setDisparo(null)} />
      )}
    </div>
  );
}
