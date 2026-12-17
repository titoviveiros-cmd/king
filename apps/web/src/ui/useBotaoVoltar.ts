import { useEffect, useRef } from "react";

/**
 * Botão VOLTAR do Android: sai da mesa para a tela anterior em vez de abandonar a página.
 *
 * O efeito depende SÓ de `naMesa`, e nunca da identidade da função de saída.
 *
 * Isso não é preciosismo: a limpeza deste efeito chama `history.back()` para desfazer a entrada
 * que empurramos. Se o efeito reexecutasse a cada render — o que acontece quando quem chama passa
 * uma arrow function nova toda vez —, o `back()` da limpeza dispararia um `popstate` que o
 * listener recém-registrado interpretaria como "o usuário apertou VOLTAR", e a Mesa se fecharia
 * sozinha. Foi exatamente o que aconteceu no multiplayer: a partida começava e a tela voltava
 * para a Home no mesmo instante. Guardar a função numa ref elimina a classe inteira do defeito.
 */
export function useBotaoVoltar(naMesa: boolean, sair: () => void): void {
  const acao = useRef(sair);
  acao.current = sair;

  useEffect(() => {
    if (!naMesa) return;
    window.history.pushState({ king: "mesa" }, "");
    const onPop = () => acao.current();
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      // saiu pelo botão "Sair": desfaz a entrada que empurramos, para não sobrar histórico
      if ((window.history.state as { king?: string } | null)?.king === "mesa") window.history.back();
    };
  }, [naMesa]);
}

/**
 * VOLTAR DE UMA TELA INTEIRA (02/12/2026; hoje, a do torneio online fora da Mesa: chave, lobby, entrada).
 * Antes, o VOLTAR do aparelho nessas telas não tinha dono e tirava a pessoa do site.
 *
 * Diferente do `useBotaoVoltar`, a entrada no histórico é empurrada UMA vez, ao montar a tela, e fica
 * por baixo da entrada da Mesa quando ela abre. Assim, quando a Mesa desfaz a dela (a limpeza chama
 * `history.back()`), o `popstate` cai na NOSSA entrada — e isso não é um VOLTAR desta tela: é
 * ignorado. Só o `popstate` que tira a nossa entrada é um VOLTAR de verdade. `acao` devolve `true`
 * quando a pessoa continua nesta tela (a entrada é reposta) e `false` quando ela sai dela.
 */
export function useVoltarDaTela(marca: string, acao: () => boolean): void {
  const ref = useRef(acao);
  ref.current = acao;

  useEffect(() => {
    const nossa = () => (window.history.state as { king?: string } | null)?.king === marca;
    window.history.pushState({ king: marca }, "");
    const onPop = () => {
      if (nossa()) return; // uma sub-tela (a Mesa) desfez a própria entrada
      if (ref.current()) window.history.pushState({ king: marca }, "");
    };
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      if (nossa()) window.history.back();
    };
  }, [marca]);
}
