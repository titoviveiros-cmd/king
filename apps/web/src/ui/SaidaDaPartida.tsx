// "SAIR DA PARTIDA?" — na partida individual (29/11/2026), no mesmo padrão do mini-torneio.
//
// Pausar não perde nada; ENCERRAR pede confirmação, porque apaga a partida e não cria resultado. Se o
// navegador recusar a gravação (aba anônima, sem espaço), a pausa NÃO acontece e a pessoa fica sabendo:
// sair fingindo que salvou perderia a partida.
import { useState } from "react";
import { DialogoDeEscolha } from "./DialogoDeEscolha.js";

export const EXPLICACAO_DA_SAIDA_INDIVIDUAL =
  "Pausar: a partida fica salva neste aparelho exatamente como está e você continua depois, sem prazo. Encerrar: a partida acaba agora, sem resultado.";
export const EXPLICACAO_DO_ENCERRAMENTO =
  "A partida será apagada e não poderá ser retomada. Ela não conta resultado nem recorde.";
export const AVISO_DE_PAUSA_NAO_SALVA =
  "Não foi possível salvar a partida neste aparelho. Se você sair agora, ela será perdida. Continue jogando ou tente pausar de novo.";

export function SaidaDaPartida({ onFicar, onPausar, onEncerrar }: {
  onFicar: () => void;
  /** Devolve `false` se a partida não ficou salva. */
  onPausar: () => boolean;
  onEncerrar: () => void;
}) {
  const [passo, setPasso] = useState<"escolher" | "nao-salvou" | "confirmar">("escolher");
  if (passo === "confirmar") {
    return (
      <DialogoDeEscolha
        key="confirmar"
        id="encerrar"
        titulo="Encerrar a partida?"
        texto={EXPLICACAO_DO_ENCERRAMENTO}
        onCancelar={() => setPasso("escolher")}
        opcoes={[
          { rotulo: "Voltar", tom: "gold", onClick: () => setPasso("escolher") },
          { rotulo: "Encerrar de vez", tom: "ghost", onClick: onEncerrar },
        ]}
      />
    );
  }
  return (
    <DialogoDeEscolha
      key="escolher"
      id="saida"
      titulo="Sair da partida?"
      texto={passo === "nao-salvou" ? AVISO_DE_PAUSA_NAO_SALVA : EXPLICACAO_DA_SAIDA_INDIVIDUAL}
      onCancelar={onFicar}
      opcoes={[
        { rotulo: "Continuar jogando", tom: "gold", onClick: onFicar },
        { rotulo: "Pausar e continuar depois", tom: "violet", onClick: () => { if (!onPausar()) setPasso("nao-salvou"); } },
        { rotulo: "Encerrar partida", tom: "ghost", onClick: () => setPasso("confirmar") },
      ]}
    />
  );
}
