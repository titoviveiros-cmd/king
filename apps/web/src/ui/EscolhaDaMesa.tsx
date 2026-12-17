// AS TOALHAS DA MESA — o mesmo seletor na sala comum e no lobby do torneio online.
//
// As mesas são as do CATÁLOGO de cosméticos (categoria `mesa`), que espelha `TEMAS_DA_MESA` do servidor — e é o
// servidor quem valida, perguntando ao banco o que o anfitrião liberou. O cadeado aqui é APRESENTAÇÃO.
//
// O NOME é do produto, não da cor. O desenho de cada uma vive no `theme.css`, em tokens — nenhum componente
// sabe qual mesa está no ar.
import { sfxTap } from "../audio/sounds.js";
import { CATALOGO, nivelLembrado } from "../auth/cosmeticos.js";

export const MESAS = CATALOGO.filter((i) => i.toalha).map((i) => ({ id: i.toalha!, nome: i.nome, nivel: i.nivel }));
export const nomeDaToalha = (id: string): string => MESAS.find((m) => m.id === id)?.nome ?? MESAS[0].nome;

export function EscolhaDaMesa({ atual, souAnfitriao, podeMexer, onEscolher, comNiveis = false }: {
  atual: string;
  souAnfitriao: boolean;
  podeMexer: boolean;
  onEscolher: (tema: string) => void;
  /** Escreve o nível ao lado do cadeado. Na sala comum a linha é estreita, e ele fica só no rótulo. */
  comNiveis?: boolean;
}) {
  /** Sem nível lido, só as livres abrem. */
  const meuNivel = nivelLembrado() ?? 1;
  return (
    <div className="sl-mesa-ops" role="radiogroup" aria-label="Cor da mesa">
      {MESAS.map((m) => {
        const escolhida = atual === m.id;
        const trancada = souAnfitriao && meuNivel < m.nivel;
        return (
          <button
            key={m.id}
            type="button"
            role="radio"
            aria-checked={escolhida}
            aria-label={trancada ? `${m.nome} — libera no nível ${m.nivel}` : m.nome}
            className={`sl-mesa-op ${m.id}${escolhida ? " on" : ""}${trancada ? " trancada" : ""}`}
            disabled={!podeMexer || trancada}
            onClick={() => { sfxTap(); onEscolher(m.id); }}
            title={trancada ? `${m.nome} · nível ${m.nivel}` : m.nome}
          >
            <i aria-hidden className="tema-amostra" data-tema={m.id} />
            {trancada && <b aria-hidden>🔒{comNiveis && ` Nível ${m.nivel}`}</b>}
          </button>
        );
      })}
    </div>
  );
}
