// OS JOGOS SALVOS SEM CONTA QUE ESTA CONTA PODE RECUPERAR (29/11/2026) — sempre por escolha da pessoa.
//
//   • só para quem tem conta conhecida (sem conta, o save sem dono já é o dela: "Continuar" normal);
//   • uma modalidade por vez: recuperar a partida não toca no mini-torneio, e vice-versa;
//   • só um save íntegro, e só se a conta não tiver NADA salvo naquela modalidade (nem algo que esta
//     versão não entenda): recuperar nunca substitui;
//   • quem não confirma não muda nada: o save fica onde está, para quem for o dono dele.
import type { JogosSemConta } from "../ui/Home.js";
import { FORMATOS } from "../torneio/formatos.js";
import { CHAVE_DO_TORNEIO, haTorneioParaContinuar, lerTorneio } from "../torneio/persistencia.js";
import { armazenamentoDoDono, donoDosSaves, recuperarSaveSemDono, savesSemDono, type Armazenamento } from "./donoDosSaves.js";
import { CHAVE_DA_PARTIDA, resumoDaPartidaSalva } from "./partidaIndividual.js";

function descreverPartida(sem: Pick<Armazenamento, "getItem">): string | null {
  const r = resumoDaPartidaSalva(sem);
  if (!r) return null;
  return r.tipo === "resultado" ? "uma partida individual já terminada, com o resultado por ver" : `uma partida individual na mão ${r.mao} de 10`;
}

function descreverTorneio(sem: Pick<Armazenamento, "getItem">): string | null {
  const soLeitura: Armazenamento = { getItem: (k) => sem.getItem(k), setItem: () => {}, removeItem: () => {} };
  if (!haTorneioParaContinuar(soLeitura)) return null;
  const l = lerTorneio(soLeitura);
  return l.tipo === "ok" ? `um mini-torneio de ${FORMATOS[l.restaurado.torneio.formato].participantes} participantes` : null;
}

/** `aoRecuperar` redesenha a Home depois de um jogo passar para a conta. */
export function jogosSemConta(aoRecuperar: () => void): JogosSemConta {
  const dono = donoDosSaves();
  const sem = savesSemDono(dono);
  const meus = armazenamentoDoDono(dono);
  if (!sem || !meus) return {};
  const oferecer = (chave: string, descrever: typeof descreverPartida) => {
    try {
      const bruto = sem.getItem(chave);
      if (!bruto || meus.getItem(chave) !== null) return null;
      const descricao = descrever(sem);
      if (!descricao) return null;
      // A conta e o save são conferidos de novo no toque: se qualquer um mudou, nada acontece.
      return {
        descricao,
        onRecuperar: () => {
          const ok = donoDosSaves() === dono && recuperarSaveSemDono(chave, bruto, dono);
          if (ok) aoRecuperar();
          return ok;
        },
      };
    } catch {
      return null;
    }
  };
  return { individual: oferecer(CHAVE_DA_PARTIDA, descreverPartida), torneio: oferecer(CHAVE_DO_TORNEIO, descreverTorneio) };
}
