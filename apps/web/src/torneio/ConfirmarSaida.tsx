// "SAIR DO MINI-TORNEIO?" — só no torneio individual, contra bots (16 ou 32).
//
// Regra do dono de 01/12/2026, que substitui o "Sair (os bots terminam)": continuar, pausar ou ENCERRAR.
// Só a pausa preserva o "Continuar mini-torneio". Encerrar apaga o torneio, mesmo para quem já tinha se
// classificado, e não cria campeão nem resultado; por isso pede confirmação, como a partida individual
// (`ui/SaidaDaPartida.tsx`). Vale na Mesa e nas telas entre as partidas.
//
// O desenho e a mecânica (foco preso, teclado na captura, Escape = a opção que não perde nada) são do
// `DialogoDeEscolha`.
//
// PAUSAR SÓ SAI SE O SAVE FOI GRAVADO (30/11/2026), como na partida individual (`ui/SaidaDaPartida.tsx`):
// se o aparelho recusar a gravação (sem espaço, armazenamento bloqueado), a pessoa fica na mesa, é
// avisada, e pode tentar de novo ou encerrar. Um torneio que NÃO está sendo salvo (a pessoa escolheu
// jogar sem salvar) não oferece "Pausar": só continuar ou encerrar, com o aviso de que se perde.
import { useState } from "react";
import { DialogoDeEscolha } from "../ui/DialogoDeEscolha.js";

export const PERGUNTA_DE_SAIDA = "Sair do mini-torneio?";
export const EXPLICACAO_DE_SAIDA =
  "Pausar: o mini-torneio fica salvo neste aparelho e você continua depois, sem prazo. Encerrar: ele acaba agora, sem resultado.";
export const PERGUNTA_DE_ENCERRAMENTO = "Encerrar o mini-torneio?";
export const EXPLICACAO_DE_ENCERRAMENTO =
  "O mini-torneio será apagado e não poderá ser continuado, mesmo que você já tenha se classificado. Não haverá campeão nem resultado.";

export const EXPLICACAO_SEM_SALVAR =
  "Este mini-torneio não está sendo salvo neste aparelho. Se você sair agora, ele será perdido.";
export const AVISO_DE_PAUSA_NAO_SALVA_NO_TORNEIO =
  "Não foi possível salvar o mini-torneio neste aparelho. Se você sair agora, ele pode ser perdido. Continue jogando, tente pausar de novo ou encerre.";

export function ConfirmarSaida({ onFicar, onPausar, onEncerrar, semSalvar = false }: {
  onFicar: () => void;
  /** Devolve `false` se o torneio não ficou salvo: a pessoa continua na mesa e é avisada. */
  onPausar: () => boolean;
  onEncerrar: () => void;
  /** O torneio não está sendo salvo (a pessoa escolheu jogar assim): não há o que pausar. */
  semSalvar?: boolean;
}) {
  const [confirmando, setConfirmando] = useState(false);
  const [naoSalvou, setNaoSalvou] = useState(false);
  if (confirmando) {
    return (
      <DialogoDeEscolha
        key="encerrar"
        id="tn-encerrar"
        titulo={PERGUNTA_DE_ENCERRAMENTO}
        texto={EXPLICACAO_DE_ENCERRAMENTO}
        onCancelar={() => setConfirmando(false)}
        opcoes={[
          { rotulo: "Voltar", tom: "gold", onClick: () => setConfirmando(false) },
          { rotulo: "Encerrar de vez", tom: "ghost", onClick: onEncerrar },
        ]}
      />
    );
  }
  return (
    <DialogoDeEscolha
      key="escolher"
      id="tn-saida"
      titulo={PERGUNTA_DE_SAIDA}
      texto={semSalvar ? EXPLICACAO_SEM_SALVAR : naoSalvou ? AVISO_DE_PAUSA_NAO_SALVA_NO_TORNEIO : EXPLICACAO_DE_SAIDA}
      onCancelar={onFicar}
      opcoes={[
        { rotulo: "Continuar jogando", tom: "gold", onClick: onFicar },
        ...(semSalvar ? [] : [{ rotulo: naoSalvou ? "Tentar pausar de novo" : "Pausar e continuar depois", tom: "violet", onClick: () => { if (!onPausar()) setNaoSalvou(true); } } as const]),
        { rotulo: "Encerrar mini-torneio", tom: "ghost", onClick: () => setConfirmando(true) },
      ]}
    />
  );
}
