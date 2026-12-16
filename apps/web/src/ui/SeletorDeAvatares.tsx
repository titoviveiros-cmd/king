// O SELETOR DE AVATARES (KING 0.3.0, progressão Royal, 15/12/2026) — UM componente para todo lugar onde se escolhe:
// Home / Jogar agora (e o mini-torneio, que passa por ela), sala com amigos, torneio online e, só para consultar, a
// vitrine de Itens.
//
// DUAS coleções, sempre na mesma forma: "Animais" e "Royal", cada uma com os oito regulares numa grade e os três
// especiais destacados e centralizados embaixo. Bloqueado continua VISÍVEL (cadeado + "Nível N"), mas não é
// selecionável — nem por toque, nem por teclado: tocar, focar ou passar o mouse só CONSULTA (o nível e o XP que
// falta). Os dois próximos desbloqueios ganham destaque; o avatar que acabou de liberar (o do nível atual da conta)
// ganha um brilho discreto, parado com `prefers-reduced-motion`.
//
// O QUE É APRESENTAÇÃO E O QUE É REGRA: o cadeado vem do nível da CONTA lido do banco (`nivel`). Sem ele (sem conta,
// leitura falhou, modo "Neste aparelho"), só os oito bichos livres abrem — o XP deste aparelho NUNCA libera avatar
// (regra 3: ele não vai para a conta). Online, quem decide é o servidor, que pergunta ao banco e responde
// AVATAR_LOCKED a um cliente adulterado. O "faltam N XP" diz de onde vem o número: da conta ou deste aparelho.
import { useState } from "react";
import { COLECOES, NIVEL_DO_AVATAR, avatarLiberado, desenhoDoAvatar, proximosAvatares, type Avatar } from "./avatares.js";
import { NOME_DA_RARIDADE, RostoDoAvatar } from "./RostoDoAvatar.js";
import { nivelLembrado, xpLembrado } from "../auth/cosmeticos.js";
import { lerResumoLocal } from "../game/xpLocal.js";
import { xpParaNivel } from "../game/curvaDeNivel.js";
import "./seletorDeAvatares.css";
import { verboFaltar } from "./faltaXp.js";

/** De onde vem o XP que o seletor usa para dizer quanto falta. */
export interface XpDoSeletor {
  xpTotal: number;
  /** "conta" = lido do banco; "aparelho" = XP local (que NÃO libera avatar). */
  origem: "conta" | "aparelho";
}

/** O XP disponível agora: o da conta, quando lido; senão, o deste aparelho; senão, nenhum. */
export function xpDisponivel(): XpDoSeletor | null {
  const conta = xpLembrado();
  if (nivelLembrado() !== null && conta !== null) return { xpTotal: conta, origem: "conta" };
  const local = lerResumoLocal();
  return local ? { xpTotal: local.progresso.xpTotal, origem: "aparelho" } : null;
}

/** "Faltam N XP" para o nível de um avatar, com a origem dita. `null` sem XP conhecido. */
export function textoDoQueFalta(id: Avatar, xp: XpDoSeletor | null): string | null {
  if (!xp || !Number.isFinite(xp.xpTotal)) return null;
  const falta = Math.max(0, xpParaNivel(NIVEL_DO_AVATAR[id]) - Math.max(0, Math.floor(xp.xpTotal)));
  if (xp.origem === "conta") return falta > 0 ? `${verboFaltar(falta)} ${falta} XP na conta` : "XP da conta já alcançado — confirmando com o servidor";
  return falta > 0
    ? `Neste aparelho ${verboFaltar(falta, "condicional")} ${falta} XP — avatar só libera com o XP da conta`
    : "Neste aparelho o XP já bateria — avatar só libera com o XP da conta";
}

export function SeletorDeAvatares({
  nivel = nivelLembrado(), xp, atual = null, emUso, travado = false, onEscolher, rotulo = "Escolha o seu avatar",
}: {
  /** O nível da CONTA lido do banco; `null` = só os livres. */
  nivel?: number | null;
  /** Para "faltam N XP". Ausente: o disponível agora (`xpDisponivel`). `null`: não mostra número. */
  xp?: XpDoSeletor | null;
  /** O avatar de agora (da partida/sala/inscrição): nunca aparece bloqueado. */
  atual?: string | null;
  /** Os avatares dos OUTROS lugares ocupados: visíveis, "em uso", não clicáveis. */
  emUso?: ReadonlySet<string>;
  /** Sem conexão não se escolhe nada. */
  travado?: boolean;
  /** Ausente = vitrine (só consulta). */
  onEscolher?: (avatar: Avatar) => void;
  rotulo?: string;
}) {
  const [consulta, setConsulta] = useState<Avatar | null>(null);
  const xpUsado = xp === undefined ? xpDisponivel() : xp;
  const proximos = proximosAvatares(nivel, 2);
  const novoNivel = nivel !== null && nivel > 1 ? nivel : null;

  const info = (() => {
    const alvo = consulta ?? proximos[0] ?? null;
    if (!alvo) return "Todos os 22 avatares liberados.";
    const d = desenhoDoAvatar(alvo);
    const bloqueado = alvo !== atual && !avatarLiberado(alvo, nivel);
    if (!bloqueado) return `${d.rotulo} — ${d.persona}${d.raridade ? ` · ${NOME_DA_RARIDADE[d.raridade]}` : ""}`;
    const falta = textoDoQueFalta(alvo, xpUsado);
    const prefixo = consulta ? "" : "Próximo: ";
    return `${prefixo}${d.rotulo} · 🔒 Nível ${NIVEL_DO_AVATAR[alvo]}${falta ? ` · ${falta}` : ""}`;
  })();

  const botao = (id: Avatar, especial: boolean) => {
    const d = desenhoDoAvatar(id);
    const meu = atual === id;
    const ocupado = !meu && !!emUso?.has(id);
    const bloqueado = !meu && !avatarLiberado(id, nivel);
    const proximo = bloqueado && proximos.includes(id);
    const novo = !bloqueado && novoNivel !== null && NIVEL_DO_AVATAR[id] === novoNivel;
    const rotuloA11y = bloqueado
      ? `${d.rotulo} — bloqueado, nível ${NIVEL_DO_AVATAR[id]}${proximo ? ", próximo desbloqueio" : ""}`
      : ocupado ? `${d.rotulo} — em uso` : `${d.rotulo}${novo ? " — novo" : ""}`;
    return (
      <button
        key={id}
        type="button"
        role="radio"
        data-avatar={id}
        aria-checked={meu}
        aria-disabled={bloqueado || ocupado || travado || !onEscolher || undefined}
        aria-label={rotuloA11y}
        title={bloqueado ? `${d.rotulo} — libera no nível ${NIVEL_DO_AVATAR[id]}` : ocupado ? `${d.rotulo} — em uso` : `${d.rotulo} — ${d.persona}`}
        // sem conexão TUDO fica desabilitado de verdade (como sempre foi); o ocupado também; o bloqueado fica focável
        // para CONSULTAR, e o clique dele só mostra o nível
        disabled={travado || (!bloqueado && ocupado)}
        className={`sa-av${especial ? " sa-esp" : ""}${meu ? " on" : ""}${bloqueado ? " bloqueado" : ""}${ocupado ? " emuso" : ""}${proximo ? " proximo" : ""}${novo ? " novo" : ""}${d.raridade ? ` av-raro raridade-${d.raridade}` : ""}${d.retrato ? " av-humano" : ""}`}
        onFocus={() => setConsulta(id)}
        onMouseEnter={() => setConsulta(id)}
        onClick={() => {
          setConsulta(id);
          if (bloqueado || ocupado || travado || !onEscolher) return; // bloqueado NUNCA é escolhido daqui
          onEscolher(id);
        }}
      >
        <span className="sa-rosto"><RostoDoAvatar d={d} /></span>
        {bloqueado && <b className="sa-selo" aria-hidden>🔒 Nível {NIVEL_DO_AVATAR[id]}</b>}
        {ocupado && <b className="sa-selo sa-emuso" aria-hidden>Em uso</b>}
        {proximo && <i className="sa-marca" aria-hidden>Próximo</i>}
        {novo && <i className="sa-marca sa-novo" aria-hidden>Novo!</i>}
      </button>
    );
  };

  return (
    <div className="sa" data-testid="seletor-de-avatares" aria-label={rotulo} role="group">
      <div className="sa-colecoes">
        {COLECOES.map((c) => {
          const todos = [...c.regulares, ...c.especiais];
          const liberados = todos.filter((a) => a === atual || avatarLiberado(a, nivel)).length;
          return (
            <section key={c.id} className={`sa-colecao sa-${c.id}`} aria-label={`Coleção ${c.titulo}`}>
              <h3 className="sa-titulo"><span>{c.titulo}</span><small>{liberados}/{todos.length}</small></h3>
              <div className="sa-grade" role="radiogroup" aria-label={`${c.titulo}: regulares`}>{c.regulares.map((id) => botao(id, false))}</div>
              <div className="sa-especiais" role="radiogroup" aria-label={`${c.titulo}: especiais`}>{c.especiais.map((id) => botao(id, true))}</div>
            </section>
          );
        })}
      </div>
      <p className="sa-info" role="status" aria-live="polite">{info}</p>
    </div>
  );
}
