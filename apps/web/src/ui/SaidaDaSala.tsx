// "SAIR DA PARTIDA?" — na partida online com amigos (30/11/2026), no mesmo padrão das outras modalidades.
//
// Vale para o anfitrião e para os convidados, no botão "Sair" e no VOLTAR do aparelho. A mesa segue montada
// por baixo, e a partida continua: nada aqui pausa o relógio de ninguém.
//
// OS PRAZOS SÃO DO SERVIDOR, e o texto só diz o que ele já faz: o lugar de quem se ausenta fica guardado até o
// fim da partida, e a sala sem ninguém conectado fecha em 2 minutos (`salaOrfa`, com teste de contrato).
//
// ABANDONAR pede confirmação e só termina quando o servidor confirma. Sem resposta, nada muda.
import { useEffect, useRef, useState } from "react";
import { DialogoDeEscolha } from "./DialogoDeEscolha.js";

/** Igual a `salaOrfa` do servidor (teste de contrato). */
export const MINUTOS_DA_SALA_VAZIA = 2;
/** Igual a `participou` do servidor (teste de contrato). */
export const PORCENTAGEM_PARA_XP = 60;

export const EXPLICACAO_DA_SAIDA_DA_SALA =
  "Ausentar-me: o servidor joga por você, e o seu lugar fica guardado até o fim da partida. Para voltar, use Voltar à sala na tela inicial. "
  + `Se ninguém ficar conectado, a sala fecha em ${MINUTOS_DA_SALA_VAZIA} minutos. Abandonar: um bot fica com o seu lugar, sem volta. `
  + `Para ganhar XP, esteja na mesa no fim e jogue pelo menos ${PORCENTAGEM_PARA_XP}% das suas cartas.`;

export const EXPLICACAO_DO_ABANDONO =
  "Um bot fica com o seu lugar na hora, e os outros continuam a partida. Você não poderá voltar a ela, nem pelo código. "
  + "Quem não está na mesa no fim não ganha XP nem recorde desta partida.";

export const ABANDONO_DO_ANFITRIAO = " Se houver outra pessoa na partida, ela passa a ser o anfitrião.";

export const AVISO_DE_ABANDONO_NAO_CONFIRMADO =
  "Não foi possível confirmar a saída com o servidor. Confira sua internet e tente de novo, ou se ausente: assim você ainda pode voltar.";

export function SaidaDaSala({ anfitriao, onFicar, onAusentar, onAbandonar }: {
  anfitriao: boolean;
  onFicar: () => void;
  onAusentar: () => void;
  /** Devolve `true` quando o servidor confirmou (e aí a tela já mudou), ou `false` se nada mudou. */
  onAbandonar: () => Promise<boolean>;
}) {
  const [passo, setPasso] = useState<"escolher" | "confirmar" | "aguardar" | "falhou">("escolher");
  const vivo = useRef(true);
  useEffect(() => { vivo.current = true; return () => { vivo.current = false; }; }, []);

  const abandonar = () => {
    setPasso("aguardar");
    onAbandonar().then(
      (saiu) => { if (!saiu && vivo.current) setPasso("falhou"); },
      () => { if (vivo.current) setPasso("falhou"); },
    );
  };

  if (passo === "aguardar") {
    return (
      <DialogoDeEscolha
        key="aguardar" id="sala-aguardar" titulo="Saindo da partida…" texto="Aguardando a confirmação do servidor."
        onCancelar={() => {}} opcoes={[]}
      />
    );
  }
  if (passo === "falhou") {
    return (
      <DialogoDeEscolha
        key="falhou" id="sala-falhou" titulo="A saída não foi confirmada" texto={AVISO_DE_ABANDONO_NAO_CONFIRMADO}
        onCancelar={onFicar}
        opcoes={[
          { rotulo: "Continuar jogando", tom: "gold", onClick: onFicar },
          { rotulo: "Ausentar-me temporariamente", tom: "violet", onClick: onAusentar },
          { rotulo: "Tentar de novo", tom: "ghost", onClick: abandonar },
        ]}
      />
    );
  }
  if (passo === "confirmar") {
    return (
      <DialogoDeEscolha
        key="confirmar" id="sala-abandonar" titulo="Abandonar a partida?"
        texto={EXPLICACAO_DO_ABANDONO + (anfitriao ? ABANDONO_DO_ANFITRIAO : "")}
        onCancelar={() => setPasso("escolher")}
        opcoes={[
          { rotulo: "Não, voltar", tom: "gold", onClick: () => setPasso("escolher") },
          { rotulo: "Sim, abandonar de vez", tom: "ghost", onClick: abandonar },
        ]}
      />
    );
  }
  return (
    <DialogoDeEscolha
      key="escolher" id="sala-saida" titulo="Sair da partida?" texto={EXPLICACAO_DA_SAIDA_DA_SALA}
      onCancelar={onFicar}
      opcoes={[
        { rotulo: "Continuar jogando", tom: "gold", onClick: onFicar },
        { rotulo: "Ausentar-me temporariamente", tom: "violet", onClick: onAusentar },
        { rotulo: "Abandonar partida", tom: "ghost", onClick: () => setPasso("confirmar") },
      ]}
    />
  );
}
