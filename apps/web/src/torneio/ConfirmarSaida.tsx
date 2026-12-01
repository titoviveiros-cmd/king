// "SAIR DO MINI-TORNEIO?" — só no torneio individual, contra bots (16 ou 32).
//
// Regra do dono de 01/12/2026, que substitui o "Sair (os bots terminam)": continuar, pausar ou ENCERRAR.
// Só a pausa preserva o "Continuar mini-torneio". Encerrar apaga o torneio, mesmo para quem já tinha se
// classificado, e não cria campeão nem resultado; por isso pede confirmação, como a partida individual
// (`ui/SaidaDaPartida.tsx`). Vale na Mesa e nas telas entre as partidas.
//
// O desenho e a mecânica (foco preso, teclado na captura, Escape = a opção que não perde nada) são do
// `DialogoDeEscolha`.
import { useState } from "react";
import { DialogoDeEscolha } from "../ui/DialogoDeEscolha.js";

export const PERGUNTA_DE_SAIDA = "Sair do mini-torneio?";
export const EXPLICACAO_DE_SAIDA =
  "Pausar: o mini-torneio fica salvo neste aparelho e você continua depois, sem prazo. Encerrar: ele acaba agora, sem resultado.";
export const PERGUNTA_DE_ENCERRAMENTO = "Encerrar o mini-torneio?";
export const EXPLICACAO_DE_ENCERRAMENTO =
  "O mini-torneio será apagado e não poderá ser continuado, mesmo que você já tenha se classificado. Não haverá campeão nem resultado.";

export function ConfirmarSaida({ onFicar, onPausar, onEncerrar }: {
  onFicar: () => void; onPausar: () => void; onEncerrar: () => void;
}) {
  const [confirmando, setConfirmando] = useState(false);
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
      texto={EXPLICACAO_DE_SAIDA}
      onCancelar={onFicar}
      opcoes={[
        { rotulo: "Continuar jogando", tom: "gold", onClick: onFicar },
        { rotulo: "Pausar e continuar depois", tom: "violet", onClick: onPausar },
        { rotulo: "Encerrar mini-torneio", tom: "ghost", onClick: () => setConfirmando(true) },
      ]}
    />
  );
}
