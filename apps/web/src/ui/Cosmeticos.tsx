// A VITRINE DOS ITENS DA COROA (Entrega B) e a celebração "NOVO ITEM DESBLOQUEADO!".
//
// Enxuta de propósito: uma seção por CATEGORIA (molduras, baralhos, mesas, reações), cada cartão
// dizendo UMA coisa — bloqueado (e em que nível libera), desbloqueado/livre ou em uso — e um botão.
// No topo, quanto falta para o PRÓXIMO desbloqueio: a progressão aparece sem virar painel. Nada de loja, preço, moeda, sorteio ou "falta pouco":
// o único caminho para um item é jogar online e subir de nível, e a vitrine diz isso com todas as
// letras, para ninguém achar que uma partida contra os bots vai liberar alguma coisa.
import { desenhoDoAvatar } from "./avatares.js";
import { RostoDoAvatar } from "./RostoDoAvatar.js";
import { SeletorDeAvatares } from "./SeletorDeAvatares.js";
import { Fragment, useEffect, useRef, useState } from "react";
import { sfxTap } from "../audio/sounds.js";
import type { ProgressoDoJogador } from "../auth/progresso.js";
import type { ResumoLocal } from "../game/xpLocal.js";
import { Barra, SeloDaOrigem } from "./Progresso.js";
import { CoroaReal } from "./Royal.js";
import { classeDaMoldura } from "./Insignia.js";
import { reacaoDe } from "./social.js";
import {
  CATALOGO, CATEGORIAS, DESBLOQUEAVEIS, estadoDoItem, liberadosNo, NADA_EQUIPADO, proximoDesbloqueio,
  type Equipados, type ItemDoCatalogo, type ItemId,
} from "../auth/cosmeticos.js";

/** O que a vitrine diz sobre de onde vem o XP. Sem promessa que a partida solo não cumpre. */
export const ORIGEM_DO_XP = "Itens liberam com o nível. O XP da conta vem das partidas online com outras pessoas e das partidas contra os bots jogadas em “Valendo XP na conta”. Em “Neste aparelho”, o XP fica só aqui.";

const ROTULO: Record<ReturnType<typeof estadoDoItem>, string> = {
  bloqueado: "Bloqueado",
  desbloqueado: "Desbloqueado",
  equipado: "Equipado",
};

/** A amostra de cada item — o mesmo desenho que ele terá na partida. */
export function AmostraDoItem({ id }: { id: ItemId }) {
  const item = CATALOGO.find((i) => i.id === id);
  if (!item) return null;
  // a MESA: um pedaço oval da toalha, com os MESMOS tokens do pano da partida
  if (item.toalha) return <span className="it-amostra" aria-hidden><span className="it-mesa tema-amostra" data-tema={item.toalha}><i /></span></span>;
  // o AVATAR: o rosto dele, no círculo de sempre (os especiais com o acabamento da raridade)
  if (item.categoria === "avatar") {
    const d = desenhoDoAvatar(item.valor);
    return <span className="it-amostra" aria-hidden><span className={`sl-av s0${d.raridade ? ` av-raro raridade-${d.raridade}` : ""}`}><RostoDoAvatar d={d} /></span></span>;
  }
  if (item.categoria === "moldura") {
    return <span className="it-amostra" aria-hidden><span className={`sl-av s0${classeDaMoldura(item.valor)}`}>🦁</span></span>;
  }
  if (item.categoria === "baralho") {
    // as MESMAS classes do baralho na partida (`.card.baralho-<estilo>`), num verso e num Ás
    return (
      <span className="it-amostra it-baralho" aria-hidden>
        <span className={`card back baralho-${item.valor}`} />
        <span className={`card red baralho-${item.valor}`}><span className="idx"><b>A</b><span>♥</span></span><span className="pip">♥</span></span>
      </span>
    );
  }
  // A REAÇÃO: só o emoji no balão dela — a frase inteira não cabe na coluna da amostra.
  const r = reacaoDe(item.valor);
  return (
    <span className="it-amostra" aria-hidden>
      <span className={`balao reacao amostra r-${item.valor}${item.valor === "coroa" ? " coroa" : ""}`}><i className="rc-emoji">{r?.emoji}</i></span>
    </span>
  );
}

/**
 * Um cartão da vitrine. Nas categorias EXCLUSIVAS (a mesa), o item em uso não tem botão — escolher
 * outro é que troca —, e os de nível 1 aparecem como "Livre". Nas outras, o de nível 1 (as reações
 * livres) é "Livre" e não tem botão: é de todo mundo, sempre.
 */
function ItemDaVitrine({ item, exclusiva, nivel, equipados, ocupado, podeEquipar, onEquipar }: {
  item: ItemDoCatalogo;
  exclusiva: boolean;
  /** 0 = nível desconhecido: só os itens livres aparecem abertos, e nenhum nível é inventado. */
  nivel: number;
  equipados: Equipados;
  ocupado: boolean;
  /** Falso = as escolhas não foram lidas: mostra o que está liberado, sem "em uso" e sem botões. */
  podeEquipar: boolean;
  onEquipar: (item: ItemId, equipado: boolean) => void;
}) {
  const livre = item.nivel <= 1;
  const lido = livre && nivel < 1 ? "desbloqueado" : estadoDoItem(item, nivel, equipados);
  const estado = lido === "equipado" && !podeEquipar ? "desbloqueado" : lido;
  const livreSempre = !exclusiva && item.nivel <= 1;
  const rotulo = estado === "bloqueado" ? `🔒 Nível ${item.nivel}`
    : livreSempre ? "Livre"
    : exclusiva ? (estado === "equipado" ? "Em uso" : item.nivel <= 1 ? "Livre" : "Desbloqueado")
    : ROTULO[estado];
  // o avatar não se equipa: vale na escolha de avatar de cada partida
  const comBotao = item.categoria !== "avatar" && podeEquipar && estado !== "bloqueado" && !livreSempre && !(exclusiva && estado === "equipado");
  return (
    <li className={`it-item ${estado}`} data-item={item.id}>
      <span className="it-quadro">
        <AmostraDoItem id={item.id} />
        {estado === "bloqueado" && <span className="it-cadeado" aria-hidden>🔒</span>}
      </span>
      <span className="it-texto">
        <b className="it-nome">{item.nome}</b>
        <span className="it-desc">{item.descricao}</span>
      </span>
      <span className="it-lado">
        <span className="it-estado">{rotulo}</span>
        {comBotao && (
          <button
            className={`btn ${estado === "equipado" ? "ghost" : "gold"} it-botao`}
            disabled={ocupado}
            aria-pressed={estado === "equipado"}
            onClick={() => { sfxTap(); onEquipar(item.id, estado !== "equipado"); }}
          >
            {exclusiva ? "Usar" : estado === "equipado" ? "Desequipar" : "Equipar"}
          </button>
        )}
      </span>
    </li>
  );
}

/** O que a vitrine diz dos avatares: por nível da conta, nas duas coleções, e onde se escolhe. */
export const NOTA_DOS_AVATARES = "Os oito animais regulares são livres; os animais especiais e os personagens Royal liberam no nível da conta. Escolha na hora de jogar, em todas as modalidades.";

/** Por que a vitrine não mostra nível nem XP. Nunca um "nível 1" ou "0 XP" inventado. */
export const SEM_SESSAO = "Seu nível e seu XP aparecem aqui depois da sua primeira partida online com outras pessoas.";
export const SEM_PROGRESSO = "Não foi possível ler seu nível agora. Confira sua internet e abra a Home de novo.";
export const LENDO = "Lendo seu nível…";
export const SEM_ESCOLHAS = "Não foi possível ler o que você equipou. Dá para ver os itens, mas não para equipar agora.";

/** Quanto a vitrine espera uma leitura antes de dizer que ela falhou. */
export const ESPERA_DA_LEITURA_MS = 3_000;

/** `true` depois da espera, se ainda faltar a leitura. Começa de novo quando o que falta muda. */
function useDemorou(falta: string | null): boolean {
  const [vencida, setVencida] = useState<string | null>(null);
  useEffect(() => {
    if (!falta) return;
    const id = window.setTimeout(() => setVencida(falta), ESPERA_DA_LEITURA_MS);
    return () => window.clearTimeout(id);
  }, [falta]);
  return falta !== null && vencida === falta;
}

/**
 * O TOPO DA VITRINE (30/11/2026): nível, XP acumulado, quanto falta e a próxima recompensa. Os números são os
 * do BANCO (`meu_progresso`), sem fórmula aqui. O que falta é a diferença entre dois deles.
 */
function ResumoDoNivel({ p, moldura }: {
  p: ProgressoDoJogador;
  /** A moldura EQUIPADA (lida do banco); `null` = nenhuma ou escolhas ainda não lidas. */
  moldura: ItemDoCatalogo | null;
}) {
  const proximo = proximoDesbloqueio(p.nivel);
  const falta = Math.max(0, p.xpDoNivel - p.xpNoNivel);
  const liberados = liberadosNo(p.nivel).length;
  return (
    <div className="it-resumo">
      <div className="it-resumo-cabeca">
        <h3 className="it-sub-titulo it-conta-titulo">Nível da conta</h3>
        <SeloDaOrigem origem="conta" />
      </div>
      <div className="it-nivel" role="group"
        aria-label={`Nível ${p.nivel}. ${p.xpTotal} XP acumulados. ${p.xpNoNivel} de ${p.xpDoNivel} XP neste nível; faltam ${falta} para o nível ${p.nivel + 1}`}>
        {/* O DESTAQUE: a moldura em uso (a da conta, lida do banco) com o emblema da coroa. O avatar não aparece
            aqui de propósito: ele é escolhido a cada partida e não fica guardado (ver avatares.ts). */}
        <span className="it-heroi" role="img" aria-label={moldura ? `Moldura em uso: ${moldura.nome}` : "Sem moldura em uso"}>
          <span className={`sl-av s0 it-heroi-av${classeDaMoldura(moldura?.valor)}`} data-moldura={moldura?.valor ?? ""}><CoroaReal size={30} /></span>
        </span>
        <span className="pg-nivel"><small>Nível</small><b>{p.nivel}</b></span>
        <span className="it-xp">
          <span className="it-xp-linha"><b>{p.xpNoNivel} / {p.xpDoNivel} XP</b><span className="it-total">{p.xpTotal} XP total</span></span>
          <Barra p={p} />
          <span className="it-falta">Faltam {falta} XP para o nível {p.nivel + 1}</span>
        </span>
      </div>
      <div className="it-proxima" data-proximo={proximo?.id ?? ""}>
        {proximo ? (
          <>
            <AmostraDoItem id={proximo.id} />
            <span className="it-proximo">Próxima recompensa: <b>{proximo.nome}</b> no nível {proximo.nivel}</span>
          </>
        ) : <span className="it-proximo"><b>Todos os itens da Coroa desbloqueados</b></span>}
      </div>
      <p className="sub it-contagem">✓ {liberados} desbloqueados · 🔒 {DESBLOQUEAVEIS.length - liberados} bloqueados</p>
    </div>
  );
}

/** A moldura equipada na conta (no máximo uma), lida dos equipados que o banco devolveu. */
export const molduraEquipada = (e: Equipados): ItemDoCatalogo | null =>
  CATALOGO.find((i) => i.categoria === "moldura" && e[i.id]) ?? null;

/** Quantas próximas recompensas e quantas conquistas a vitrine do topo mostra. */
export const PROXIMAS_NA_VITRINE = 3;
export const CONQUISTAS_NA_VITRINE = 4;

/**
 * A VITRINE DA CONTA (Royal 0.3.0), no topo da lista: as PRÓXIMAS recompensas (o catálogo e o nível em que cada uma
 * libera — regra fixa, não promessa de prazo) e as CONQUISTAS já liberadas pelo nível da conta (as mais recentes).
 * Só com o nível LIDO do banco; sem ele, nada aparece (nenhum nível inventado).
 */
export function VitrineDaConta({ nivel }: { nivel: number }) {
  const proximas = DESBLOQUEAVEIS.filter((i) => i.nivel > nivel).slice(0, PROXIMAS_NA_VITRINE);
  const conquistas = liberadosNo(nivel).slice(-CONQUISTAS_NA_VITRINE).reverse();
  return (
    <section className="it-vitrine" aria-label="Vitrine da conta" data-testid="it-vitrine">
      <div className="it-vitrine-bloco proximas">
        <h3 className="it-vitrine-titulo">Próximas recompensas</h3>
        {proximas.length === 0
          ? <p className="it-vitrine-vazio">Todos os itens da Coroa já foram liberados.</p>
          : (
            <ul className="it-vitrine-itens">
              {proximas.map((i) => (
                <li key={i.id} data-proxima={i.id}>
                  <span className="it-vitrine-quadro bloqueado"><AmostraDoItem id={i.id} /><span className="it-vitrine-cadeado" aria-hidden>🔒</span></span>
                  <b>{i.nome}</b><small>nível {i.nivel}</small>
                </li>
              ))}
            </ul>
          )}
      </div>
      <div className="it-vitrine-bloco conquistas">
        <h3 className="it-vitrine-titulo">Conquistas <small>{liberadosNo(nivel).length} de {DESBLOQUEAVEIS.length}</small></h3>
        {conquistas.length === 0
          ? <p className="it-vitrine-vazio">Nenhum item conquistado ainda. O primeiro libera no nível {DESBLOQUEAVEIS[0].nivel}.</p>
          : (
            <ul className="it-vitrine-itens">
              {conquistas.map((i) => (
                <li key={i.id} data-conquista={i.id}>
                  <span className="it-vitrine-quadro"><AmostraDoItem id={i.id} /></span>
                  <b>{i.nome}</b>
                </li>
              ))}
            </ul>
          )}
      </div>
    </section>
  );
}

/**
 * "NESTE APARELHO" (regra 3): o XP LOCAL das partidas individuais, SEPARADO do nível da conta. Mesma curva, outra
 * conta: não vai para o servidor nem para o ranking e NÃO libera nenhum item (os itens seguem o nível da conta).
 */
export function BlocoNesteAparelho({ local }: { local: ResumoLocal }) {
  const p = local.progresso;
  const falta = Math.max(0, p.xpDoNivel - p.xpNoNivel);
  return (
    <div className="it-local" data-testid="it-local" role="group"
      aria-label={`Progresso neste aparelho: nível ${p.nivel}, ${p.xpTotal} XP somados nas partidas individuais; faltam ${falta} XP para o nível ${p.nivel + 1}. Não vale para a conta.`}>
      <h3 className="it-sub-titulo">Neste aparelho</h3>
      <span className="it-local-linha">
        <span className="pg-nivel"><small>Nível</small><b>{p.nivel}</b></span>
        <span className="it-xp">
          <span className="it-xp-linha"><b>{p.xpNoNivel} / {p.xpDoNivel} XP</b><span className="it-total">{p.xpTotal} XP · {local.partidas} {local.partidas === 1 ? "partida" : "partidas"}</span></span>
          <span className="pg-barra" aria-hidden><i style={{ width: `${p.xpDoNivel > 0 ? Math.round((p.xpNoNivel / p.xpDoNivel) * 100) : 0}%` }} /></span>
          <span className="it-falta">Faltam {falta} XP para o nível {p.nivel + 1} neste aparelho</span>
        </span>
      </span>
      <p className="it-local-nota">Vem das partidas e mini-torneios contra bots jogados em “Neste aparelho”. Não vai para a conta nem para o ranking, e não libera itens.</p>
    </div>
  );
}

export function VitrineDeItens({ progresso, comSessao, equipados, ocupado, aviso, onEquipar, onFechar, local = null }: {
  /** O XP local (só neste aparelho), ou null (indisponível): o bloco "Neste aparelho" some. */
  local?: ResumoLocal | null;
  /** O progresso LIDO do banco, ou `null`: o catálogo aparece igual, sem nível inventado. */
  progresso: ProgressoDoJogador | null;
  /** Há sessão neste aparelho? Só escolhe a explicação de por que não há progresso. */
  comSessao: boolean;
  /** `null` = não deu para ler as escolhas. */
  equipados: Equipados | null;
  ocupado: boolean;
  aviso: string | null;
  onEquipar: (item: ItemId, equipado: boolean) => void;
  onFechar: () => void;
}) {
  const nivel = progresso?.nivel ?? 0;
  const podeEquipar = !!progresso && !!equipados;
  const demorou = useDemorou(!comSessao ? null : !progresso ? "progresso" : !equipados ? "escolhas" : null);
  return (
    <div className="ov" onClick={onFechar}>
      <div className="ovcard itens" role="dialog" aria-modal="true" aria-labelledby="it-titulo" onClick={(e) => e.stopPropagation()}>
        <h2 id="it-titulo">Itens da Coroa</h2>
        {progresso
          ? <ResumoDoNivel p={progresso} moldura={podeEquipar ? molduraEquipada(equipados!) : null} />
          : <p className="it-explica" role="status">{!comSessao ? SEM_SESSAO : demorou ? SEM_PROGRESSO : LENDO}</p>}
        {progresso && !equipados && demorou && <p className="it-explica" role="status">{SEM_ESCOLHAS}</p>}
        <div className="it-lista">
          {/* "Neste aparelho" mora na área rolável: no celular deitado a coluna do nível não o comporta e o Voltar cobria a origem do XP */}
          {local && <BlocoNesteAparelho local={local} />}
          {progresso && <VitrineDaConta nivel={progresso.nivel} />}
          {CATEGORIAS.map((cat) => (
            <Fragment key={cat.id}>
            <section className={`it-categoria cat-${cat.id}`} aria-labelledby={`it-cat-${cat.id}`}>
              <h3 id={`it-cat-${cat.id}`} className="it-cat-titulo">{cat.nome}</h3>
              {cat.id === "avatar" ? (
                // OS AVATARES: as duas coleções no MESMO desenho do seletor, só para consultar (não se equipam)
                <>
                  <p className="it-personagens-nota">{NOTA_DOS_AVATARES}</p>
                  <SeletorDeAvatares rotulo="Avatares por nível" nivel={progresso ? progresso.nivel : null}
                    xp={progresso ? { xpTotal: progresso.xpTotal, origem: "conta" } : local ? { xpTotal: local.progresso.xpTotal, origem: "aparelho" } : null} />
                </>
              ) : (
              <ul className={`it-itens${cat.exclusiva ? " exclusiva" : ""}`}>
                {CATALOGO.filter((i) => i.categoria === cat.id).map((item) => (
                  <ItemDaVitrine key={item.id} item={item} exclusiva={cat.exclusiva} nivel={nivel}
                    equipados={equipados ?? NADA_EQUIPADO} ocupado={ocupado} podeEquipar={podeEquipar} onEquipar={onEquipar} />
                ))}
              </ul>
              )}
            </section>
            </Fragment>
          ))}
        </div>
        {aviso && <p className="it-aviso" role="status">{aviso}</p>}
        <p className="it-origem">{ORIGEM_DO_XP}</p>
        <button className="btn gold it-fechar" onClick={() => { sfxTap(); onFechar(); }}>Voltar</button>
      </div>
    </div>
  );
}

/** Quantos itens a celebração mostra de uma vez. */
export const MAX_NA_CELEBRACAO = 4;

/** Quanto a celebração fica sozinha na tela, se ninguém tocar. */
export const DURACAO_DA_CELEBRACAO_MS = 4_500;

/**
 * "NOVO ITEM DESBLOQUEADO!" — curta, uma vez por item, e nunca no meio de uma partida: ela só
 * aparece na Home, quando o nível novo é lido. Um toque fecha; "Ver itens" leva à vitrine. Não
 * toca som nem vibra (a Home pode estar em silêncio por escolha de quem joga).
 */
export function NovoItemDesbloqueado({ itens, onVer, onFechar }: {
  itens: readonly ItemDoCatalogo[];
  onVer: () => void;
  onFechar: () => void;
}) {
  const [saindo, setSaindo] = useState(false);
  const fim = useRef(onFechar);
  fim.current = onFechar;
  useEffect(() => {
    const id = window.setTimeout(() => setSaindo(true), DURACAO_DA_CELEBRACAO_MS);
    return () => window.clearTimeout(id);
  }, []);
  useEffect(() => {
    if (!saindo) return;
    const id = window.setTimeout(() => fim.current(), 300);
    return () => window.clearTimeout(id);
  }, [saindo]);

  return (
    <div className={`novoitem${saindo ? " saindo" : ""}`} onClick={() => setSaindo(true)} role="status" aria-live="polite">
      <div className="ni-cartao" onClick={(e) => e.stopPropagation()}>
        <span className="ni-coroa rl-emblema" aria-hidden><CoroaReal size={56} /></span>
        <b className="ni-titulo">NOVO ITEM DESBLOQUEADO!</b>
        {/* No máximo QUATRO na celebração (os mais altos, os mais novos); o resto vira "e mais N" —
            quem sobe vários níveis de uma vez não ganha uma lista que passa da tela. */}
        <ul className="ni-itens">
          {itens.slice(-MAX_NA_CELEBRACAO).map((i) => (
            <li key={i.id}><AmostraDoItem id={i.id} /><span>{i.nome}</span></li>
          ))}
        </ul>
        {itens.length > MAX_NA_CELEBRACAO && (
          <p className="ni-mais">e mais {itens.length - MAX_NA_CELEBRACAO} {itens.length - MAX_NA_CELEBRACAO === 1 ? "item" : "itens"}</p>
        )}
        <div className="ni-acoes">
          <button className="btn gold" onClick={() => { sfxTap(); onVer(); }}>Ver itens</button>
          <button className="btn ghost" onClick={() => { sfxTap(); setSaindo(true); }}>Fechar</button>
        </div>
      </div>
    </div>
  );
}
