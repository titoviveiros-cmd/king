// "SAIR DA PARTIDA?" — só no mini-torneio contra bots.
//
// Desde 27/11/2026 sair no meio da partida do torneio tem consequência (decisão do dono): os
// adversários CONCLUEM a partida pelas regras do KING, o resultado vale para a chave e a próxima mesa
// espera a pessoa voltar. Um toque sem querer no "Sair" ou no VOLTAR do Android não pode entregar a
// partida sem a pessoa saber — por isso a pergunta, com "Continuar jogando" já focado.
//
// O desenho e a mecânica (foco preso, teclado na captura, Escape = continuar jogando) são do
// `DialogoDeEscolha`, o mesmo da partida individual desde 29/11/2026.
//
// PAUSAR SÓ SAI SE O SAVE FOI GRAVADO (30/11/2026), como na partida individual (`ui/SaidaDaPartida.tsx`):
// se o aparelho recusar a gravação (sem espaço, armazenamento bloqueado), a pessoa fica na mesa, é
// avisada, e pode tentar de novo ou sair mesmo assim. Um torneio que NÃO está sendo salvo (a pessoa
// escolheu jogar sem salvar) não oferece "Pausar": só continuar ou sair, com o aviso de que se perde.
import { useState } from "react";
import { DialogoDeEscolha } from "../ui/DialogoDeEscolha.js";

export const PERGUNTA_DE_SAIDA = "Sair da partida?";
export const EXPLICACAO_DE_SAIDA =
  "Pausar: a partida fica salva exatamente como está e você continua depois, sem prazo. Sair: os adversários terminam esta partida por você, pelas regras do KING, e o resultado vale para a chave.";

export const EXPLICACAO_SEM_SALVAR =
  "Este mini-torneio não está sendo salvo neste aparelho. Se você sair agora, ele será perdido.";
export const AVISO_DE_PAUSA_NAO_SALVA_NO_TORNEIO =
  "Não foi possível salvar o mini-torneio neste aparelho. Se você sair agora, ele pode ser perdido. Continue jogando, tente pausar de novo ou saia mesmo assim.";

export function ConfirmarSaida({ onFicar, onPausar, onSair, semSalvar = false }: {
  onFicar: () => void;
  /** Devolve `false` se o torneio não ficou salvo: a pessoa continua na mesa e é avisada. */
  onPausar?: () => boolean;
  onSair: () => void;
  /** O torneio não está sendo salvo (a pessoa escolheu jogar assim): não há o que pausar. */
  semSalvar?: boolean;
}) {
  const [naoSalvou, setNaoSalvou] = useState(false);
  if (semSalvar) {
    return (
      <DialogoDeEscolha
        id="tn-saida"
        titulo={PERGUNTA_DE_SAIDA}
        texto={EXPLICACAO_SEM_SALVAR}
        onCancelar={onFicar}
        opcoes={[
          { rotulo: "Continuar jogando", tom: "gold", onClick: onFicar },
          { rotulo: "Sair sem salvar", tom: "ghost", onClick: onSair },
        ]}
      />
    );
  }
  return (
    <DialogoDeEscolha
      id="tn-saida"
      titulo={PERGUNTA_DE_SAIDA}
      texto={naoSalvou ? AVISO_DE_PAUSA_NAO_SALVA_NO_TORNEIO : EXPLICACAO_DE_SAIDA}
      onCancelar={onFicar}
      opcoes={[
        { rotulo: "Continuar jogando", tom: "gold", onClick: onFicar },
        // PAUSAR (27/11/2026): volta à Home SEM concluir nada — o "Continuar mini-torneio" traz a mesma mesa.
        ...(onPausar ? [{ rotulo: naoSalvou ? "Tentar pausar de novo" : "Pausar e continuar depois", tom: "violet", onClick: () => { if (!onPausar()) setNaoSalvou(true); } } as const] : []),
        { rotulo: naoSalvou ? "Sair mesmo assim" : "Sair (os bots terminam)", tom: "ghost", onClick: onSair },
      ]}
    />
  );
}
