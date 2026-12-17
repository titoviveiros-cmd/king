// IDENTIFICAR A CONTA ANTES DE SALVAR — a espera do mini-torneio solo (D1 do Android, 30/11/2026).
//
// No app, logo depois de atualizar, a sessão está no cofre mas o ID da conta ainda não foi anotado no
// aparelho (`donoDosSaves()` = `CONTA_DESCONHECIDA`). Nesse intervalo nenhum save é lido nem gravado:
// um mini-torneio aberto agora não ficaria salvo e ninguém seria avisado. Antes de abrir o torneio, a
// tela espera a conta aparecer, por no máximo `LIMITE_DA_ESPERA_MS`.
//
// TRÊS RESPOSTAS DIFERENTES, que não se confundem:
//   • `pronta` com `dono` = a conta é conhecida (web: sempre, na hora);
//   • `pronta` com `dono: null` = SEM LOGIN, de verdade: não há sessão nem marcador. Joga e salva como
//     sempre, no save sem dono. Só vale com o arranque do app terminado (`sessaoDoAparelhoPronta`): antes
//     disso, "sem marcador" ainda pode ser "marcador não aceso ainda";
//   • `indisponivel` = há sessão (ou o arranque não acabou) e a conta não apareceu. A pessoa decide.
//
// O QUE ESTE ARQUIVO NÃO FAZ: não usa rede (o id vem do próprio cofre, sem renovar token), não cria
// sessão nem convidado, nunca lê nem guarda o token, e não move nenhum save. Só ANOTA o id que o cofre
// já tinha (o mesmo que o cliente anota quando a sessão aparece), e só se ninguém anotou outro enquanto
// ele lia: a conta que aparecer primeiro e por conta própria prevalece.
import { aguardarSessaoDoAparelho, sessaoDoAparelhoPronta } from "../auth/clienteSupabase.js";
import { anotarContaDoAparelho } from "../auth/contaDoAparelho.js";
import { identidadeConfigurada } from "../auth/identidade.js";
import { chaveDaSessao } from "../auth/progresso.js";
import { marcadorDeSessao, type ArmazenamentoDaSessao } from "../auth/sessaoNativa.js";
import { CONTA_DESCONHECIDA, donoDosSaves, idDaSessao } from "./donoDosSaves.js";

/** Quanto a tela espera pela conta antes de avisar. O cofre responde em milissegundos; isto é folga. */
export const LIMITE_DA_ESPERA_MS = 4000;
/** De quanto em quanto tempo a conta é conferida de novo enquanto se espera. */
export const INTERVALO_DA_ESPERA_MS = 250;

export type MotivoDaEspera =
  /** O aparelho (cofre ou arranque) não respondeu no prazo. */
  | "demorou"
  /** O cofre respondeu, mas sem sessão legível: vencida, apagada ou ilegível. */
  | "sem-sessao"
  /** O cofre falhou ao ler. */
  | "erro";

export type ResultadoDaConta =
  | { tipo: "pronta"; dono: string | null }
  | { tipo: "indisponivel"; motivo: MotivoDaEspera };

/** As portas do mundo real, trocáveis nos testes. */
export interface PortasDaIdentificacao {
  dono(): string | null;
  sessaoPronta(): boolean;
  aguardarSessao(): Promise<ArmazenamentoDaSessao | null>;
  chaveDaSessao(): string | null;
  marcadorAceso(): boolean;
  anotar(id: string): void;
  agora(): number;
  dormir(ms: number): Promise<void>;
}

const reais: PortasDaIdentificacao = {
  dono: () => donoDosSaves(),
  sessaoPronta: sessaoDoAparelhoPronta,
  aguardarSessao: aguardarSessaoDoAparelho,
  chaveDaSessao: () => {
    const r = identidadeConfigurada();
    return r.configurado ? chaveDaSessao(r.url) : null;
  },
  marcadorAceso: () => {
    try { return marcadorDeSessao(globalThis.localStorage ?? null); } catch { return false; }
  },
  anotar: anotarContaDoAparelho,
  agora: () => Date.now(),
  dormir: (ms) => new Promise((r) => setTimeout(r, ms)),
};

const EXPIROU = Symbol("expirou");
const FALHOU = Symbol("falhou");

/** A conta já é conhecida SEM esperar nada? É o caso da web e de quem joga sem login. */
export function contaJaIdentificada(p: Pick<PortasDaIdentificacao, "dono" | "sessaoPronta"> = reais): ResultadoDaConta | null {
  const dono = p.dono();
  if (dono === CONTA_DESCONHECIDA) return null;
  return dono !== null || p.sessaoPronta() ? { tipo: "pronta", dono } : null;
}

export async function identificarConta(
  p: PortasDaIdentificacao = reais, limiteMs: number = LIMITE_DA_ESPERA_MS,
): Promise<ResultadoDaConta> {
  const fim = p.agora() + limiteMs;
  const restante = () => Math.max(0, fim - p.agora());
  const corrida = <T,>(x: Promise<T>) => Promise.race([x, p.dormir(restante()).then(() => EXPIROU)]);
  let motivo: MotivoDaEspera = "demorou";

  for (;;) {
    const ja = contaJaIdentificada(p);
    if (ja) return ja;
    if (restante() === 0) return { tipo: "indisponivel", motivo };

    if (!p.sessaoPronta()) {
      // O arranque do app ainda decide onde a sessão mora: espera por ele, sem passar do prazo.
      const r = await corrida(p.aguardarSessao().then(() => true, () => true));
      if (r === EXPIROU) return { tipo: "indisponivel", motivo: "demorou" };
      motivo = "demorou";
    } else {
      // Há sessão, mas o id ainda não foi anotado: ele está no cofre. Lê, sem rede e sem renovar nada.
      const lido = await corrida((async (): Promise<string | null> => {
        const arm = await p.aguardarSessao();
        const chave = p.chaveDaSessao();
        return arm && chave ? idDaSessao(await arm.getItem(chave)) : null;
      })().catch(() => FALHOU));
      if (lido === EXPIROU) return { tipo: "indisponivel", motivo: "demorou" };
      if (lido === FALHOU) motivo = "erro";
      else if (lido === null) motivo = "sem-sessao";
      // Confere de novo, na mesma volta do relógio da página: se outra conta foi anotada enquanto o cofre
      // respondia, ela prevalece e este id velho não a sobrescreve.
      else if (typeof lido === "string" && p.dono() === CONTA_DESCONHECIDA && p.marcadorAceso()) p.anotar(lido);
    }

    const espera = Math.min(INTERVALO_DA_ESPERA_MS, restante());
    if (espera > 0 && !contaJaIdentificada(p)) await p.dormir(espera);
  }
}

/**
 * Para a Home: com a conta ainda desconhecida, tenta identificá-la e avisa quando conseguir, para o
 * "Continuar" aparecer sem a pessoa precisar abrir o torneio. Só lê; devolve como cancelar.
 */
export function identificarContaDaHome(aoIdentificar: () => void): () => void {
  if (contaJaIdentificada()) return () => {};
  let vivo = true;
  void identificarConta().then((r) => { if (vivo && r.tipo === "pronta") aoIdentificar(); });
  return () => { vivo = false; };
}
