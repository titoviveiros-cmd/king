// A PORTA DO MINI-TORNEIO SOLO: a conta tem de ser conhecida ANTES de a mesa abrir (D1 do Android).
//
// Sem isso, no primeiro uso depois de atualizar o app (sessão no cofre, id ainda não anotado), o torneio
// seria jogado SEM salvar e sem avisar. Aqui:
//   • conta conhecida na hora (web, ou quem joga SEM login) → passa direto, no mesmo quadro: nada muda;
//   • conta ainda desconhecida → "Identificando a sua conta…", com a opção de voltar;
//   • a conta não apareceu (cofre lento, vazio, com erro, sessão vencida) → avisa ANTES de jogar que o
//     torneio não será salvo, e a pessoa escolhe: tentar de novo, jogar sem salvar ou voltar. Jogar sem
//     salvar NUNCA exige internet nem conta, e vale o torneio inteiro: ele não passa a gravar se a conta
//     aparecer depois (gravaria por cima de um save que a pessoa nem viu);
//   • a conta apareceu depois de esperar e ela já TEM um mini-torneio salvo, mas pediu um novo: nada é
//     substituído. A Home não pôde perguntar (não sabia da conta), então aqui só se oferece continuar o
//     salvo ou voltar; para recomeçar do zero vale a pergunta da Home, que apaga só com a escolha dela.
//
// Nenhum save sem dono passa para conta alguma aqui; isso continua sendo só o "Recuperar" da Home.
import { useEffect, useState, type ReactNode } from "react";
import { sfxTap } from "../audio/sounds.js";
import { armazenamentoDoDono } from "../game/donoDosSaves.js";
import { contaJaIdentificada, identificarConta, type MotivoDaEspera, type ResultadoDaConta } from "../game/identificarConta.js";
import { haTorneioParaContinuar, lerTorneio } from "./persistencia.js";
import { Moldura } from "./telas.js";

export const TITULO_DA_ESPERA = "Identificando a sua conta…";
export const TEXTO_DA_ESPERA = "É para guardar o mini-torneio na conta certa. Leva só um instante.";
export const TITULO_SEM_CONTA = "Não deu para identificar a sua conta";
export const AVISO_DE_TORNEIO_NAO_SALVO =
  "Se você jogar agora, este mini-torneio não será salvo e não poderá ser continuado depois. O que você já tem salvo não é alterado.";
export const AVISO_DE_SALVO_FICA_GUARDADO = "Não foi possível abrir o seu mini-torneio agora. Ele continua guardado neste aparelho.";
export const TITULO_JA_HA_SALVO = "Você tem um mini-torneio salvo";
export const AVISO_DE_JA_HA_SALVO =
  "Para não apagar o que está salvo, o novo não foi aberto. Continue o mini-torneio salvo ou volte ao início.";

export const MOTIVO_DA_ESPERA: Record<MotivoDaEspera, string> = {
  demorou: "O aparelho demorou a responder.",
  "sem-sessao": "Não achamos a sessão da sua conta neste aparelho (ela pode ter vencido).",
  erro: "O cofre do aparelho deu erro ao ler a sessão.",
};

export interface Liberacao {
  /** A conta cujo armazenamento guarda o torneio; `null` = sem login (save sem dono, como sempre). */
  dono: string | null;
  /** A pessoa escolheu jogar sem salvar: nada é gravado neste torneio, de ponta a ponta. */
  semSalvar: boolean;
  /** Pode mudar de "novo" para "continuar" quando já havia um torneio salvo. */
  continuar: boolean;
}

export type EstadoDaPorta =
  | { t: "esperando" }
  | { t: "sem-conta"; motivo: MotivoDaEspera }
  | { t: "ja-ha-salvo"; dono: string | null }
  | ({ t: "liberado" } & Liberacao);

/**
 * O que fazer com o resultado da identificação. Puro. `esperou` = a conta não era conhecida de início
 * (só aí a Home não teve como perguntar sobre um torneio salvo); `haSalvo` = a conta já tem um.
 */
export function decidirDaConta(r: ResultadoDaConta, continuar: boolean, esperou: boolean, haSalvo: (dono: string | null) => boolean): EstadoDaPorta {
  if (r.tipo === "indisponivel") return { t: "sem-conta", motivo: r.motivo };
  if (esperou && !continuar && haSalvo(r.dono)) return { t: "ja-ha-salvo", dono: r.dono };
  return { t: "liberado", dono: r.dono, semSalvar: false, continuar };
}

/** Há um mini-torneio (ou algo que esta versão não entende) já salvo para esta conta? */
export function jaHaTorneioSalvo(dono: string | null): boolean {
  const arm = armazenamentoDoDono(dono);
  return lerTorneio(arm).tipo === "corrompido" || haTorneioParaContinuar(arm);
}

const toque = (f: () => void) => () => { sfxTap(); f(); };

export function TelaDeEspera({ onSair }: { onSair: () => void }) {
  return (
    <Moldura titulo="Identificando a conta" onSair={onSair}>
      <h1 className="tn-h1">{TITULO_DA_ESPERA}</h1>
      <p className="tn-sub" role="status">{TEXTO_DA_ESPERA}</p>
    </Moldura>
  );
}

export function TelaSemConta({ motivo, continuar, onTentar, onJogarSemSalvar, onSair }: {
  motivo: MotivoDaEspera;
  /** Quem queria CONTINUAR um torneio salvo não tem o que jogar sem salvar. */
  continuar: boolean;
  onTentar: () => void;
  onJogarSemSalvar: () => void;
  onSair: () => void;
}) {
  return (
    <Moldura titulo="Conta não identificada" onSair={onSair}>
      <h1 className="tn-h1">{TITULO_SEM_CONTA}</h1>
      <p className="tn-aviso" role="alert">
        {MOTIVO_DA_ESPERA[motivo]} {continuar ? AVISO_DE_SALVO_FICA_GUARDADO : AVISO_DE_TORNEIO_NAO_SALVO}
      </p>
      <div className="tn-acoes">
        <button className="btn gold" autoFocus onClick={toque(onTentar)}>Tentar de novo</button>
        {!continuar && <button className="btn violet" onClick={toque(onJogarSemSalvar)}>Jogar sem salvar</button>}
        <button className="btn ghost" onClick={toque(onSair)}>Voltar</button>
      </div>
    </Moldura>
  );
}

export function TelaJaHaSalvo({ onContinuar, onSair }: { onContinuar: () => void; onSair: () => void }) {
  return (
    <Moldura titulo="Mini-torneio salvo" onSair={onSair}>
      <h1 className="tn-h1">{TITULO_JA_HA_SALVO}</h1>
      <p className="tn-aviso" role="status">{AVISO_DE_JA_HA_SALVO}</p>
      <div className="tn-acoes">
        <button className="btn gold" autoFocus onClick={toque(onContinuar)}>Continuar mini-torneio</button>
        <button className="btn ghost" onClick={toque(onSair)}>Voltar</button>
      </div>
    </Moldura>
  );
}

export function PortaDaConta({ continuar, onSair, children }: {
  continuar: boolean;
  onSair: () => void;
  children: (l: Liberacao) => ReactNode;
}) {
  // Conta já conhecida (ou sem login de verdade): libera no PRIMEIRO quadro, sem tela intermediária.
  const [estado, setEstado] = useState<EstadoDaPorta>(() => {
    const ja = contaJaIdentificada();
    return ja ? decidirDaConta(ja, continuar, false, jaHaTorneioSalvo) : { t: "esperando" };
  });
  const [querContinuar, setQuerContinuar] = useState(continuar);

  useEffect(() => {
    if (estado.t !== "esperando") return;
    let vivo = true;
    void identificarConta().then((r) => { if (vivo) setEstado(decidirDaConta(r, querContinuar, true, jaHaTorneioSalvo)); });
    return () => { vivo = false; };
  }, [estado, querContinuar]);

  switch (estado.t) {
    case "esperando":
      return <TelaDeEspera onSair={onSair} />;
    case "sem-conta":
      return (
        <TelaSemConta
          motivo={estado.motivo}
          continuar={querContinuar}
          onTentar={() => setEstado({ t: "esperando" })}
          onJogarSemSalvar={() => setEstado({ t: "liberado", dono: null, semSalvar: true, continuar: false })}
          onSair={onSair}
        />
      );
    case "ja-ha-salvo":
      return (
        <TelaJaHaSalvo
          onContinuar={() => { setQuerContinuar(true); setEstado({ t: "liberado", dono: estado.dono, semSalvar: false, continuar: true }); }}
          onSair={onSair}
        />
      );
    case "liberado":
      return <>{children({ dono: estado.dono, semSalvar: estado.semSalvar, continuar: estado.continuar })}</>;
  }
}
