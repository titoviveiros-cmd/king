// RODAR UM HOOK DE VERDADE, SEM jsdom (30/11/2026). Só para os testes: o React DOM real (`createRoot` +
// `act`) sobre um conteiner mínimo, porque o hook renderiza `null` e nunca toca em elemento nenhum. Os efeitos
// e os estados rodam como no navegador; o que a suíte já faz com `renderToStaticMarkup` não os roda.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

type Global = Record<string, unknown>;
const g = globalThis as unknown as Global;
const CHAVES = ["window", "document", "IS_REACT_ACT_ENVIRONMENT"] as const;

export interface HookMontado<R, P> {
  /** O retorno MAIS RECENTE do hook. */
  readonly atual: R;
  /** Rerenderiza com outros argumentos (a ordem dos efeitos é a do React). */
  atualizar(props: P): Promise<void>;
  /** Deixa passar o que estiver pendente (promessas, temporizadores falsos já avançados). */
  deixarPassar(): Promise<void>;
  /** Desmonta (e roda as limpezas dos efeitos). */
  desmontar(): Promise<void>;
}

/** Instala o mínimo de `window`/`document` que o React DOM consulta; devolve o que desfaz. */
export function prepararAmbienteDeHook(): () => void {
  const antes = new Map<string, { tinha: boolean; valor: unknown }>();
  for (const k of CHAVES) antes.set(k, { tinha: k in g, valor: g[k] });
  g.window = { event: undefined, HTMLIFrameElement: class {} };
  g.document = { activeElement: null, body: null };
  g.IS_REACT_ACT_ENVIRONMENT = true;
  return () => { for (const [k, v] of antes) { if (v.tinha) g[k] = v.valor; else delete g[k]; } };
}

export async function montarHook<R, P>(hook: (props: P) => R, props: P): Promise<HookMontado<R, P>> {
  const doc = { nodeType: 9, addEventListener() {}, removeEventListener() {} } as Record<string, unknown>;
  doc.ownerDocument = doc;
  const conteiner = {
    nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: doc,
    addEventListener() {}, removeEventListener() {}, textContent: "", childNodes: [],
  };
  let ultimo: R;
  const Sonda = ({ p }: { p: P }) => { ultimo = hook(p); return null; };
  const raiz: Root = createRoot(conteiner as unknown as Element);
  await act(async () => { raiz.render(createElement(Sonda, { p: props })); });
  return {
    get atual() { return ultimo; },
    atualizar: async (p) => { await act(async () => { raiz.render(createElement(Sonda, { p })); }); },
    deixarPassar: async () => { await act(async () => { await Promise.resolve(); }); },
    desmontar: async () => { await act(async () => { raiz.unmount(); }); },
  };
}
