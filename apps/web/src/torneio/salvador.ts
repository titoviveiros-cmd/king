// QUEM GRAVA O MINI-TORNEIO SOLO E AVISA QUANDO NÃO DÁ (30/11/2026) — a regra, sem tela.
//
//   • `gravar` é o salvamento automático (a cada resultado e a cada jogada): nunca interrompe a partida;
//     quando falha avisa UMA vez (não a cada jogada) e, se voltar a funcionar, tira o aviso;
//   • `pausar` só devolve `true` se o torneio ficou gravado E conferido no aparelho — é o que deixa
//     "Pausar e continuar depois" sair da mesa, como na partida individual;
//   • `semSalvar` (a pessoa escolheu jogar assim): nada é gravado, ninguém é avisado de novo, e "pausar"
//     nunca é verdadeiro — não há o que continuar depois.
import { gravarTorneio, gravarTorneioConferido, type Armazenamento, type EstadoDoHumano } from "./persistencia.js";
import type { Torneio } from "./orquestrador.js";

export interface AvisosDeSave {
  /** O salvamento automático começou a falhar (chamado uma vez por falha). */
  falhou(): void;
  /** O salvamento voltou a funcionar: o aviso pode sair. */
  voltou(): void;
}

export function criarSalvador({ arm, semSalvar, avisos }: { arm: Armazenamento | null; semSalvar: boolean; avisos: AvisosDeSave }) {
  let falhando = false;
  return {
    gravar(t: Torneio, e: EstadoDoHumano): boolean {
      const ok = gravarTorneio(t, e, arm);
      if (semSalvar) return ok;
      if (!ok && !falhando) { falhando = true; avisos.falhou(); }
      else if (ok && falhando) { falhando = false; avisos.voltou(); }
      return ok;
    },
    pausar(t: Torneio, e: EstadoDoHumano): boolean {
      return !semSalvar && gravarTorneioConferido(t, e, arm);
    },
  };
}
