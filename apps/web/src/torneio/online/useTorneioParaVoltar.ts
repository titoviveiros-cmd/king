// O "VOLTAR AO TORNEIO" DA HOME (30/11/2026; desde 01/12/2026, fora do painel). Só lê o registro do torneio online, com as
// MESMAS regras do botão da tela do torneio: some no fim do prazo, e quem decide se a volta vale é o servidor.
// Nada aqui toca na sala, na partida individual nem no mini-torneio contra bots.
import { useEffect, useState } from "react";
import { lerUltimoTorneio, prazoGuardado, quemNoTorneio, relogioDoPrazo, type IdentidadeNoTorneio } from "./registro.js";

export interface TorneioParaVoltar {
  codigo: string;
  /** "m:ss" do prazo que o SERVIDOR disse, ou `null`: sem ele, nenhuma contagem é inventada. */
  prazo: string | null;
  /** O apelido e o avatar com que a pessoa entrou, ou `null` (registro antigo): aí a Home pede, como sempre. */
  quem: IdentidadeNoTorneio | null;
}

export function torneioParaVoltar(agora = Date.now()): TorneioParaVoltar | null {
  const codigo = lerUltimoTorneio(agora);
  if (!codigo) return null;
  const guardado = prazoGuardado();
  return {
    codigo,
    prazo: guardado?.codigo === codigo ? relogioDoPrazo(guardado.prazoAte - agora) : null,
    quem: quemNoTorneio(codigo),
  };
}

export function useTorneioParaVoltar(naHome: boolean): TorneioParaVoltar | null {
  const [, redesenhar] = useState(0);
  // Lido a cada render, como os outros jogos salvos. O relógio só anda enquanto há o que contar.
  const atual = naHome ? torneioParaVoltar() : null;
  const contando = atual !== null;
  useEffect(() => {
    if (!contando) return;
    const id = window.setInterval(() => redesenhar((n) => n + 1), 1_000);
    return () => window.clearInterval(id);
  }, [contando]);
  return atual;
}
