// A CONQUISTA FINAL DO TORNEIO — taça, faixa "CAMPEÃO", placa do campeão e o PÓDIO DOS QUATRO da mesa
// final (referência visual aprovada pelo dono em 27/11/2026). O MESMO desenho no mini-torneio contra
// bots e no online: quem chama passa só os dados OFICIAIS (a ordem e os pontos da mesa final); nada
// aqui calcula, inventa ou promete prêmio.
//
//   • 1º ouro (destaque máximo, ao centro), 2º prata, 3º bronze, 4º com cor própria — a ordem visual
//     é 2-1-3-4, como no pódio de verdade; a ordem de LEITURA (lista) é 1-2-3-4;
//   • quem venceu foi a pessoa → "Parabéns" para ela; venceu outro (humano ou bot) → o verdadeiro
//     campeão é celebrado e a pessoa lê o próprio resultado, nunca que venceu;
//   • a FESTA (confetes, brilho) é curta (uma passada de ~5 s), não bloqueia toque nenhum
//     (`pointer-events: none`) e some com `prefers-reduced-motion`. Partículas determinísticas
//     (posição pelo índice), como na celebração de 8 s.
import { RostoDoAvatar } from "../ui/RostoDoAvatar.js";
import type { ReactNode } from "react";
import type { ResultadoDoXp } from "../game/celebracaoDoXp.js";
import { XpConquistado } from "../ui/CelebracaoDoXp.js";
import { desenhoDoAvatar } from "../ui/avatares.js";
import "./conquista.css";

export interface LugarFinal {
  posicao: 1 | 2 | 3 | 4;
  nome: string;
  avatar?: string;
  /** Pontos oficiais na mesa final (null = o servidor não mandou). */
  pontos: number | null;
  bot: boolean;
  eu: boolean;
  /** Rótulo acessível do lugar (cada modalidade escreve o seu). */
  rotulo: string;
}

const NOME_DO_LUGAR = { 1: "1º", 2: "2º", 3: "3º", 4: "4º" } as const;
const CONFETES = 26;

/** As partículas da festa: posição, atraso e cor pelo índice (sem `Math.random`). */
export function Confetes() {
  return (
    <div className="tn-confetes" aria-hidden>
      {Array.from({ length: CONFETES }, (_, i) => (
        <i
          key={i}
          style={{
            left: `${(i * 37) % 100}%`,
            animationDelay: `${((i * 7) % 13) * 0.12}s`,
            ["--giro" as string]: `${(i * 53) % 360}deg`,
          }}
          className={`tn-confete tn-confete-${i % 3}`}
        />
      ))}
    </div>
  );
}

/** O pódio dos quatro, com o desenho aprovado; classes extras deixam cada modalidade manter as suas. */
export function PodioDosQuatro({ lugares, classeDaLista = "", classeDoLugar = () => "" }: {
  lugares: LugarFinal[];
  classeDaLista?: string;
  classeDoLugar?: (posicao: 1 | 2 | 3 | 4) => string;
}) {
  // Ordem do DOM = ordem de LEITURA (1º, 2º, 3º, 4º); a ordem VISUAL do pódio (2-1-3-4) é do CSS.
  const ordenados = [...lugares].sort((a, b) => a.posicao - b.posicao);
  return (
    <ol className={`tn-podio4 ${classeDaLista}`.trim()} aria-label="Pódio final">
      {ordenados.map((l) => {
        const pos = l.posicao;
        const d = desenhoDoAvatar(l.avatar);
        return (
          <li
            key={pos}
            value={pos}
            className={["tn-degrau", `tn-degrau-${pos}`, l.eu && "tn-eu", classeDoLugar(pos)].filter(Boolean).join(" ")}
            aria-label={l.rotulo}
          >
            <span className="tn-degrau-quem" aria-hidden>
              <span className="tn-av"><RostoDoAvatar d={d} /></span>
              <span className="tn-degrau-nome">{l.nome}{l.bot && <span className="tn-bot"> bot</span>}{l.eu && l.nome !== "Você" && " (você)"}</span>
              {l.pontos !== null && <span className="tn-degrau-pts">{l.pontos}</span>}
            </span>
            <span className="tn-degrau-base" aria-hidden><b>{NOME_DO_LUGAR[pos]}</b></span>
          </li>
        );
      })}
    </ol>
  );
}

/** A taça com brilho, a faixa "CAMPEÃO" e a placa do campeão — o topo da conquista, nas duas modalidades. */
export function TrofeuDoCampeao({ campeao, titulo = "Campeão" }: { campeao: { nome: string; avatar?: string; bot: boolean }; titulo?: string }) {
  const d = desenhoDoAvatar(campeao.avatar);
  return (
    <>
      <div className="tn-taca" aria-hidden><span>🏆</span></div>
      <p className="tn-faixa-campeao" aria-hidden>{titulo.toUpperCase()}</p>
      <p className="tn-placa-campeao" role="status" aria-label={`Campeão: ${campeao.nome}${campeao.bot ? " (bot)" : ""}`}>
        <span className="tn-av" aria-hidden><RostoDoAvatar d={d} /></span>
        <b>{campeao.nome}</b>{campeao.bot && <span className="tn-bot"> bot</span>}
      </p>
    </>
  );
}

/**
 * A TELA DE CONQUISTA: a chave (só consulta) ao lado da taça, da placa do campeão e do pódio. `festa`
 * liga os confetes (a primeira vez); `acoes` são os botões da modalidade.
 */
export function ConquistaFinal({ chave, campeao, lugares, venci, mensagem, festa, acoes, titulo = "Campeão", xp = null }: {
  chave?: ReactNode;
  campeao: { nome: string; avatar?: string; bot: boolean };
  lugares: LugarFinal[];
  venci: boolean;
  /** A frase sob o pódio: parabéns (se venceu) ou o resultado da pessoa. */
  mensagem: ReactNode;
  festa: boolean;
  acoes: ReactNode;
  titulo?: string;
  /**
   * O XP DO TORNEIO (28/11/2026) — SÓ com crédito oficial confirmado (política proporcional, PR #20).
   * Enquanto a política está desligada, ninguém passa isto: nenhuma tela mostra ganho fictício.
   */
  xp?: ResultadoDoXp | null;
}) {
  return (
    <div className={`tn-conquista ${venci ? "tn-conquista-venci" : ""}`}>
      {festa && <Confetes />}
      {chave && <div className="tn-conquista-chave">{chave}</div>}
      <div className="tn-conquista-trofeu">
        <TrofeuDoCampeao campeao={campeao} titulo={titulo} />
        <p className="tn-resultado-rotulo" aria-hidden>RESULTADO FINAL</p>
        <PodioDosQuatro lugares={lugares} />
        <div className={`tn-faixa-msg ${venci ? "tn-faixa-msg-venci" : ""}`}>{mensagem}</div>
        {xp && <XpConquistado r={xp} />}
        <div className="tn-acoes tn-conquista-acoes">{acoes}</div>
      </div>
    </div>
  );
}
