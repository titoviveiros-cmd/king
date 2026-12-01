// A TECLA ENTER (01/12/2026): aciona o botão PRINCIPAL da tela, em todas as modalidades.
//
// SÓ BOTÕES MARCADOS com `data-enter` participam. Nenhum botão que abandona, encerra, apaga, sai ou desfaz tem a
// marca (travado em `teclaEnter.test.ts`): para usar um deles pelo teclado, é preciso levar o foco até ele.
//
// A ordem de quem responde ao Enter:
//   1. segurar a tecla NUNCA repete nada, nem o clique do próprio navegador num botão com foco;
//   2. campos de texto ficam com o navegador (os campos de código são formulários de verdade);
//   3. o controle que a pessoa alcançou pelo TECLADO, ou qualquer um com foco no diálogo aberto, responde por si;
//   4. senão, o botão principal, se houver exatamente um, habilitado e sem nada por cima.

const CAMPO = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';
const CONTROLE = 'button, a[href], summary, [role="button"], [role="radio"], [role="switch"]';
const MODAL = '[aria-modal="true"]';

const temArea = (el: Element): boolean => {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
};

/** O diálogo aberto por cima de tudo, ou `null`. */
export function modalAberto(): Element | null {
  const abertos = [...document.querySelectorAll(MODAL)].filter(temArea);
  return abertos[abertos.length - 1] ?? null;
}

/** Nada cobre o centro do elemento? É o que um toque ali acertaria: vale para qualquer tela por cima. */
function descoberto(el: Element): boolean {
  if (!temArea(el)) return false;
  const r = el.getBoundingClientRect();
  const topo = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return topo !== null && el.contains(topo);
}

/** O Enter é do elemento com foco? (casos 2 e 3) */
export function enterEhDoFoco(): boolean {
  const foco = document.activeElement;
  if (!foco || foco === document.body) return false;
  if (foco.matches(CAMPO)) return true;
  if (!foco.matches(CONTROLE)) return false;
  const modal = modalAberto();
  return modal ? modal.contains(foco) : foco.matches(":focus-visible") && descoberto(foco);
}

/** O botão principal da tela. Na dúvida (nenhum ou mais de um), o Enter não faz nada. */
export function botaoPrincipal(): HTMLButtonElement | null {
  const candidatos = [...(modalAberto() ?? document).querySelectorAll<HTMLButtonElement>("button[data-enter]")]
    .filter((b) => !b.disabled && temArea(b));
  if (candidatos.length !== 1) return null;
  const [b] = candidatos;
  if (descoberto(b)) return b;
  b.scrollIntoView({ block: "nearest" }); // pode só estar fora da rolagem
  return descoberto(b) ? b : null;
}

/** Instala uma vez, antes da primeira tela: assim vale antes de qualquer outro ouvinte de teclado. */
export function instalarTeclaEnter(): void {
  window.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || !e.repeat) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
  window.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.defaultPrevented || e.isComposing || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    const b = botaoPrincipal();
    if (!b || (document.activeElement !== b && enterEhDoFoco())) return;
    // Sem isto, um botão que ganhasse foco na tela seguinte receberia a MESMA tecla.
    e.preventDefault();
    e.stopImmediatePropagation();
    b.click();
    // Um botão que ALTERNA ("Estou pronto" → "✓ Pronto") ficaria com o foco, e um segundo Enter o desfaria.
    // Quem quer desfazer pelo teclado volta a ele com Tab (ou usa Espaço).
    b.blur();
  });
}
