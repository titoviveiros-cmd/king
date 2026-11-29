// "SAIR DA PARTIDA?" — só no mini-torneio contra bots.
//
// Desde 27/11/2026 sair no meio da partida do torneio tem consequência (decisão do dono): os
// adversários CONCLUEM a partida pelas regras do KING, o resultado vale para a chave e a próxima mesa
// espera a pessoa voltar. Um toque sem querer no "Sair" ou no VOLTAR do Android não pode entregar a
// partida sem a pessoa saber — por isso a pergunta, com "Continuar jogando" já focado.
//
// O desenho e a mecânica (foco preso, teclado na captura, Escape = continuar jogando) são do
// `DialogoDeEscolha`, o mesmo da partida individual desde 29/11/2026.
import { DialogoDeEscolha } from "../ui/DialogoDeEscolha.js";

export const PERGUNTA_DE_SAIDA = "Sair da partida?";
export const EXPLICACAO_DE_SAIDA =
  "Pausar: a partida fica salva exatamente como está e você continua depois, sem prazo. Sair: os adversários terminam esta partida por você, pelas regras do KING, e o resultado vale para a chave.";

export function ConfirmarSaida({ onFicar, onPausar, onSair }: { onFicar: () => void; onPausar?: () => void; onSair: () => void }) {
  return (
    <DialogoDeEscolha
      id="tn-saida"
      titulo={PERGUNTA_DE_SAIDA}
      texto={EXPLICACAO_DE_SAIDA}
      onCancelar={onFicar}
      opcoes={[
        { rotulo: "Continuar jogando", tom: "gold", onClick: onFicar },
        // PAUSAR (27/11/2026): volta à Home SEM concluir nada — o "Continuar mini-torneio" traz a mesma mesa.
        ...(onPausar ? [{ rotulo: "Pausar e continuar depois", tom: "violet", onClick: onPausar } as const] : []),
        { rotulo: "Sair (os bots terminam)", tom: "ghost", onClick: onSair },
      ]}
    />
  );
}
