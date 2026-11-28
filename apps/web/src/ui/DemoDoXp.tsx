// SIMULAÇÃO DA EXPERIÊNCIA DO XP — SÓ PARA HOMOLOGAÇÃO (28/11/2026).
//
// Existe SÓ nos builds de teste que ligam `VITE_KING_DEMO_XP=1` (o de homologação LAN / E2E do
// torneio). O build de produção nem carrega este arquivo (o `import()` fica num ramo morto). Nada aqui
// lê ou grava crédito: os números são FICTÍCIOS, ditos na tela como simulação, e nenhuma conta, banco ou
// analytics é tocado. Serve para ver a animação no celular sem gerar XP de verdade em lugar nenhum.
import { useState } from "react";
import type { ResultadoDoXp } from "../game/celebracaoDoXp.js";
import { SubidaDeNivel, XpConquistado } from "./CelebracaoDoXp.js";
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

export default function DemoDoXp({ onFechar }: { onFechar: () => void }) {
  const [cena, setCena] = useState(0);
  const [painel, setPainel] = useState(false);
  const c = CENAS[cena];
  return (
    <div className="xpc-scrim xpc-demo" role="dialog" aria-modal="true" aria-label="Simulação da experiência de XP">
      <div className="xpc-painel">
        <p className="xpc-aviso-demo" role="note">🧪 SIMULAÇÃO — dados fictícios de teste. Nenhum XP é creditado.</p>
        <div className="xpc-demo-cenas">
          {CENAS.map((x, i) => (
            <button key={x.rotulo} type="button" className={`btn ${i === cena ? "gold" : "violet"}`}
              onClick={() => { setCena(i); setPainel(x.painel); }}>{x.rotulo}</button>
          ))}
        </div>
        <XpConquistado key={cena} r={c.r} posicao={1} onVerSubida={() => setPainel(true)} />
        <button type="button" className="btn ghost" onClick={onFechar}>Fechar simulação</button>
      </div>
      {painel && <SubidaDeNivel r={c.r} origem="🧪 Simulação — dados fictícios" onFechar={() => setPainel(false)} />}
    </div>
  );
}
