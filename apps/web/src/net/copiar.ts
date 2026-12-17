// COPIAR UM TEXTO, inclusive em celulares: a API moderna e, quando ela falta ou recusa, o caminho antigo.
// Num módulo próprio para a sala e o torneio não carregarem o diagnóstico de áudio, onde esta função nasceu.

export type ResultadoDaCopia = "copiado" | "copiado-alternativo" | "falhou";

export interface NavegadorParaCopiar {
  clipboard?: { writeText(t: string): Promise<void> };
}
export interface DocumentoParaCopiar {
  body: { appendChild(n: unknown): unknown; removeChild(n: unknown): unknown } | null;
  createElement(tag: "textarea"): { value: string; setAttribute(k: string, v: string): void; style: Record<string, string>; select(): void; setSelectionRange?(a: number, b: number): void };
  execCommand?(cmd: string): boolean;
}

/** Copiar: a API moderna (com prazo — há WebView que nunca responde), depois o caminho antigo. */
export async function copiarTexto(texto: string, nav: NavegadorParaCopiar | undefined, doc: DocumentoParaCopiar | undefined, prazoMs = 1500): Promise<ResultadoDaCopia> {
  try {
    if (nav?.clipboard?.writeText) {
      const ok = await Promise.race([
        nav.clipboard.writeText(texto).then(() => true),
        new Promise<boolean>((r) => setTimeout(() => r(false), prazoMs)),
      ]);
      if (ok) return "copiado";
    }
  } catch { /* WebView sem permissão: tenta o caminho antigo */ }
  try {
    if (!doc?.body || typeof doc.execCommand !== "function") return "falhou";
    const ta = doc.createElement("textarea");
    ta.value = texto;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    doc.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange?.(0, texto.length); // iPhone: select() sozinho pode não marcar nada
    const ok = doc.execCommand("copy");
    doc.body.removeChild(ta);
    return ok ? "copiado-alternativo" : "falhou";
  } catch {
    return "falhou";
  }
}
