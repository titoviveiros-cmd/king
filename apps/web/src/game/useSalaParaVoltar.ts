// O "VOLTAR À SALA" DA HOME (30/11/2026): só aparece quando há uma sala para retomar.
//
//   • sem credencial guardada, ou com a de outra conta: não aparece, e nada é perguntado nem apagado;
//   • o servidor confirmou: aparece;
//   • o servidor disse que acabou: a credencial é apagada, e o botão some;
//   • não deu para saber (sem rede, outra aba na sala, navegador sem travas, credencial gravada pela versão
//     anterior, que joga sem a trava): aparece, porque a partida pode
//     estar viva. Se não estiver, a tentativa explica.
//
// Com a Home à vista, pergunta de novo a cada 30 s, quando a internet volta e quando a pessoa volta ao app.
import { useEffect, useState } from "react";
import { conferirVolta, type SituacaoDaVolta } from "../net/salaParaVoltar.js";
import { esquecerSeFor, lerRecuperacaoDaConta, recuperacaoConferivel } from "../net/recuperacao.js";
import { servidorConfigurado } from "../net/servidor.js";

/** A primeira resposta demorou mais do que isto: o botão aparece sem esperar por ela. */
export const ESPERA_DA_PRIMEIRA_RESPOSTA_MS = 1_500;
export const NOVA_CONFERENCIA_MS = 30_000;

export type Conferir = (credencial: string) => Promise<SituacaoDaVolta>;

const conferirNoServidor: Conferir = async (credencial) => {
  const s = servidorConfigurado();
  return s.ok ? conferirVolta(s.url, credencial) : "incerta";
};

/**
 * Pergunta uma vez e aplica a resposta. Só apaga a credencial PERGUNTADA: se outra entrou no lugar dela
 * enquanto a resposta vinha, a nova fica. Devolve se ainda há para onde voltar.
 */
export async function conferirEAplicar(conferir: Conferir = conferirNoServidor): Promise<boolean> {
  const credencial = lerRecuperacaoDaConta();
  if (!credencial) return false;
  if (!recuperacaoConferivel()) return true; // uma aba da versão anterior pode estar jogando com ela
  let situacao: SituacaoDaVolta = "incerta";
  try { situacao = await conferir(credencial); } catch { /* não deu para saber */ }
  if (situacao === "encerrada") esquecerSeFor(credencial);
  return lerRecuperacaoDaConta() !== null;
}

export function useSalaParaVoltar(naHome: boolean, conferir: Conferir = conferirNoServidor): boolean {
  const [mostrar, setMostrar] = useState(false);
  useEffect(() => {
    setMostrar(false);
    if (!naHome || lerRecuperacaoDaConta() === null) return;
    let vivo = true;
    let perguntando = false;
    const perguntar = () => {
      if (perguntando || document.visibilityState === "hidden") return;
      perguntando = true;
      void conferirEAplicar(conferir).then((sim) => {
        perguntando = false;
        window.clearTimeout(semResposta);
        if (vivo) setMostrar(sim);
      });
    };
    const semResposta = window.setTimeout(() => { if (vivo) setMostrar(true); }, ESPERA_DA_PRIMEIRA_RESPOSTA_MS);
    const deNovo = window.setInterval(perguntar, NOVA_CONFERENCIA_MS);
    perguntar();
    window.addEventListener("online", perguntar);
    document.addEventListener("visibilitychange", perguntar);
    return () => {
      vivo = false;
      window.clearTimeout(semResposta);
      window.clearInterval(deNovo);
      window.removeEventListener("online", perguntar);
      document.removeEventListener("visibilitychange", perguntar);
    };
  }, [naHome, conferir]);
  // Lido também agora: se a credencial sumiu (conta trocada, saída em outra aba), o botão some junto.
  return naHome && mostrar && lerRecuperacaoDaConta() !== null;
}
