// ROYAL EDITION (0.3.0) — os SVGs base da identidade. Só apresentação: nenhum estado, nenhuma regra.
//
// Os estilos moram em `royal.css` (o tema único; ver o índice no topo dele). Aqui ficam apenas os
// desenhos que CSS não faz bem: a coroa com a gema violeta, a medalha cunhada e o divisor com o losango.
// As frentes F1 (avatares), F2 (torneios) e F3/F4 (progressão e ranking) usam estes componentes em vez
// de redesenhar coroa e medalha cada uma do seu jeito.
//
// IDs de gradiente: cada instância gera os seus (`useId`), porque o mesmo SVG aparece várias vezes na
// mesma tela (pódio, linhas do ranking) e IDs repetidos fazem o navegador pintar todas com o primeiro.
import { useId } from "react";

/** `useId` devolve algo como `:r3:`; dois-pontos dentro de `url(#…)` não é seguro em todo navegador. */
function idSeguro(bruto: string): string {
  return "rl" + bruto.replace(/[^a-zA-Z0-9_-]/g, "");
}

/**
 * A COROA REAL: cinco pontas, metal dourado, gema VIOLETA no centro e duas menores no aro.
 * Decorativa por padrão (`aria-hidden`); quem precisar que ela "diga" algo passa `rotulo`.
 */
export function CoroaReal({ size = 96, className = "", rotulo }: {
  /** Largura em px. A altura acompanha (proporção 100×80). */
  size?: number;
  className?: string;
  /** Texto acessível. Sem ele, a coroa é só ornamento e fica fora da leitura de tela. */
  rotulo?: string;
}) {
  const id = idSeguro(useId());
  return (
    <svg
      className={`rl-coroa ${className}`.trim()}
      width={size}
      height={Math.round(size * 0.8)}
      viewBox="0 0 100 80"
      fill="none"
      role={rotulo ? "img" : undefined}
      aria-label={rotulo}
      aria-hidden={rotulo ? undefined : true}
    >
      <defs>
        <linearGradient id={`${id}o`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff6cf" />
          <stop offset=".35" stopColor="#ffd75e" />
          <stop offset=".7" stopColor="#e3a21f" />
          <stop offset="1" stopColor="#a86c0c" />
        </linearGradient>
        <linearGradient id={`${id}a`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffe68f" />
          <stop offset=".55" stopColor="#d99a1e" />
          <stop offset="1" stopColor="#8a5a0e" />
        </linearGradient>
        <radialGradient id={`${id}g`} cx="38%" cy="30%" r="75%">
          <stop offset="0" stopColor="#f1e4ff" />
          <stop offset=".4" stopColor="#a970ff" />
          <stop offset="1" stopColor="#4b14a3" />
        </radialGradient>
      </defs>
      {/* corpo: cinco pontas, a do meio mais alta */}
      <path
        d="M10 62 L5 22 L25 40 L35 14 L50 32 L65 14 L75 40 L95 22 L90 62 Z"
        fill={`url(#${id}o)`} stroke="#6b4208" strokeWidth="2.2" strokeLinejoin="round"
      />
      {/* aro */}
      <rect x="8" y="60" width="84" height="14" rx="5" fill={`url(#${id}a)`} stroke="#6b4208" strokeWidth="2.2" />
      {/* pérolas das pontas */}
      <circle cx="5" cy="21" r="4.2" fill={`url(#${id}a)`} stroke="#6b4208" strokeWidth="1.8" />
      <circle cx="35" cy="12" r="4" fill={`url(#${id}a)`} stroke="#6b4208" strokeWidth="1.8" />
      <circle cx="65" cy="12" r="4" fill={`url(#${id}a)`} stroke="#6b4208" strokeWidth="1.8" />
      <circle cx="95" cy="21" r="4.2" fill={`url(#${id}a)`} stroke="#6b4208" strokeWidth="1.8" />
      {/* gema violeta central (losango) e as duas do aro */}
      <path d="M50 34 L59 46 L50 58 L41 46 Z" fill={`url(#${id}g)`} stroke="#3a0d78" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M47 40 L50 36 L53 40" stroke="rgba(255,255,255,.75)" strokeWidth="1.4" strokeLinecap="round" />
      <circle cx="27" cy="67" r="3.2" fill={`url(#${id}g)`} stroke="#3a0d78" strokeWidth="1.2" />
      <circle cx="73" cy="67" r="3.2" fill={`url(#${id}g)`} stroke="#3a0d78" strokeWidth="1.2" />
      {/* brilho do metal */}
      <path d="M14 57 L11 31 L24 43" stroke="rgba(255,255,255,.55)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M13 64 H87" stroke="rgba(255,255,255,.45)" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

export type Metal = "ouro" | "prata" | "bronze";

const METAIS: Record<Metal, { claro: string; medio: string; escuro: string; traco: string; nome: string }> = {
  ouro:   { claro: "#fff3c4", medio: "#f4c542", escuro: "#a86c0c", traco: "#6b4208", nome: "Ouro" },
  prata:  { claro: "#ffffff", medio: "#c9cfdc", escuro: "#7d8597", traco: "#4a5163", nome: "Prata" },
  bronze: { claro: "#ffd9b0", medio: "#d08a4a", escuro: "#7f4a1e", traco: "#5a3212", nome: "Bronze" },
};

/**
 * A MEDALHA cunhada (ouro, prata ou bronze), com a fita violeta. Com `posicao`, o número vai no
 * centro e entra no rótulo acessível ("Ouro, 1º lugar"). O metal NUNCA é o único sinal: o número
 * e o rótulo dizem a mesma coisa para quem não distingue as cores.
 */
export function Medalha({ metal, posicao, size = 28, className = "" }: {
  metal: Metal;
  posicao?: number;
  /** Largura em px; a altura é 1,25× (a fita fica em cima). */
  size?: number;
  className?: string;
}) {
  const id = idSeguro(useId());
  const m = METAIS[metal];
  const rotulo = posicao ? `${m.nome}, ${posicao}º lugar` : m.nome;
  return (
    <svg
      className={`rl-medalha-svg rl-medalha-svg--${metal} ${className}`.trim()}
      width={size}
      height={Math.round(size * 1.25)}
      viewBox="0 0 40 50"
      role="img"
      aria-label={rotulo}
    >
      <defs>
        <radialGradient id={`${id}m`} cx="35%" cy="30%" r="80%">
          <stop offset="0" stopColor={m.claro} />
          <stop offset=".5" stopColor={m.medio} />
          <stop offset="1" stopColor={m.escuro} />
        </radialGradient>
      </defs>
      {/* fita violeta */}
      <path d="M11 0 H19 L24 16 L16 18 Z" fill="#6d28d9" />
      <path d="M29 0 H21 L16 16 L24 18 Z" fill="#9b6cff" />
      {/* disco */}
      <circle cx="20" cy="32" r="16" fill={`url(#${id}m)`} stroke={m.traco} strokeWidth="2" />
      <circle cx="20" cy="32" r="11.5" fill="none" stroke={m.traco} strokeOpacity=".45" strokeWidth="1.2" />
      {posicao !== undefined && (
        <text x="20" y="37" textAnchor="middle" fontFamily="Gabarito, system-ui, sans-serif" fontWeight="800"
          fontSize="14" fill={m.traco}>{posicao}</text>
      )}
    </svg>
  );
}

/** O DIVISOR REAL: dois filetes dourados e o losango violeta no meio (o da referência). Ornamento. */
export function DivisorReal({ className = "" }: { className?: string }) {
  return <span className={`rl-divisor ${className}`.trim()} aria-hidden="true"><i /></span>;
}
