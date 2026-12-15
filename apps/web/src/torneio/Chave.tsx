// A CHAVE — todas as fases lado a lado, com o caminho do jogador em ouro.
//
// Lê-se sem animação: cada mesa diz quem senta, quem passou (✓ e o texto "avança") e a pontuação
// de quem já jogou. Fases que ainda não existem aparecem como vagas "a definir" — a pessoa vê o
// tamanho do caminho desde a primeira tela. Rola por dentro (as 8 mesas da Copa não cabem em 393px
// de altura), e nunca de lado na página.
//
// Royal Edition (F2): o DESENHO mora em `ChaveReal.tsx` (o mesmo do online). Aqui só se LÊ o torneio
// em memória — o mesmo `Torneio` que a tela e a consulta usam — e se monta o modelo dele. Nada é
// recalculado: a ordem é a da classificação registrada (com desempate), quem passou é `classificou`,
// o campeão é `campeao(t)`; a única conta é a do caminho, a mesma do orquestrador (mesa k da fase
// seguinte = mesas 2k e 2k+1), para apontar a vaga que vai receber a pessoa.
import { FORMATOS, mesasNaFase, CLASSIFICADOS_POR_MESA, ultimaFase } from "./formatos.js";
import {
  ID_DO_HUMANO, campeao, mesasDaFase, temHumano, classificou, type MesaDoTorneio, type Torneio,
} from "./orquestrador.js";
import { ChaveReal, type LinhaDaChave, type MesaDaChave, type ModeloDaChave, type Posicao } from "./ChaveReal.js";

export function nomeDaMesa(t: Torneio, m: Pick<MesaDoTorneio, "fase" | "indice">): string {
  const f = FORMATOS[t.formato];
  const total = mesasNaFase(f, m.fase);
  if (total === 1) return f.fases[m.fase];
  if (m.fase === 0) return `Mesa ${m.indice + 1}`;
  return `${f.fases[m.fase]} ${m.indice + 1}`;
}

/** As linhas de uma mesa: com resultado, na ordem da classificação (com desempate); sem, na dos assentos. */
function linhasDaMesa(t: Torneio, m: MesaDoTorneio, final: boolean): LinhaDaChave[] {
  const ordem = m.resultado ? m.resultado.classificacao.ordem : m.assentos;
  return ordem.map((id, pos) => {
    const p = t.participantes[id];
    // Na FINAL só um "passa": o campeão leva a coroa, e o 2º não ganha o ✓ de quem avança.
    const passou = m.resultado ? (final ? pos === 0 : classificou(m, id)) : false;
    const caiu = !!m.resultado && pos >= (final ? 1 : CLASSIFICADOS_POR_MESA);
    return {
      id,
      nome: p.nome,
      avatar: p.avatar,
      bot: false,
      pontos: m.resultado ? m.resultado.fatos.pontos[m.assentos.indexOf(id)] : null,
      situacao: passou ? "passou" : caiu ? "caiu" : "aguarda",
      medalha: final && m.resultado ? ((pos + 1) as Posicao) : null,
      eu: id === ID_DO_HUMANO,
    };
  });
}

/** O modelo da chave do torneio solo, lido do `Torneio` em memória. `atual` = a mesa jogada agora. */
export function modeloDaChave(t: Torneio, atual: string | null = null): ModeloDaChave {
  const f = FORMATOS[t.formato];
  const ultima = ultimaFase(f);
  // A vaga que vai receber a pessoa: ela passou na última mesa dela e a fase seguinte ainda não foi montada.
  const minhas = t.mesas.filter(temHumano).sort((a, b) => a.fase - b.fase);
  const ultimaMinha = minhas[minhas.length - 1];
  const destino = ultimaMinha?.resultado && ultimaMinha.fase < ultima && classificou(ultimaMinha, ID_DO_HUMANO)
    ? { fase: ultimaMinha.fase + 1, indice: Math.floor(ultimaMinha.indice / 2) }
    : null;
  const c = campeao(t);
  return {
    rotulo: `Chave ${f.doNome}`,
    fases: f.fases,
    campeao: c === null ? null : {
      nome: t.participantes[c].nome, avatar: t.participantes[c].avatar, bot: false, eu: c === ID_DO_HUMANO,
    },
    mesas: f.fases.map((_, fase) => {
      const existentes = mesasDaFase(t, fase);
      const final = fase === ultima;
      return Array.from({ length: mesasNaFase(f, fase) }, (_, i): MesaDaChave => {
        const m = existentes.find((x) => x.indice === i);
        const nome = nomeDaMesa(t, { fase, indice: i });
        if (!m) {
          const meuDestino = destino?.fase === fase && destino.indice === i;
          return {
            fase, indice: i, nome, estado: "vaga", linhas: null, complemento: null,
            rotulo: `${nome}: a definir${meuDestino ? " — a sua próxima mesa" : ""}`,
            minha: false, agora: false, classeAgora: "tn-mesa-agora", proxima: false, destino: meuDestino,
          };
        }
        const minha = temHumano(m);
        const agora = m.id === atual;
        return {
          fase, indice: i, nome,
          estado: m.resultado ? "encerrada" : agora ? "ao-vivo" : "aguardando",
          linhas: linhasDaMesa(t, m, final),
          complemento: m.resultado ? null : { antes: "", texto: " · a jogar" },
          rotulo: `${nome}${agora ? " — a mesa em que você está jogando" : minha ? " — a sua mesa" : ""}`,
          minha, agora, classeAgora: "tn-mesa-agora",
          proxima: minha && !m.resultado && !agora,
          destino: false,
        };
      });
    }),
  };
}

export function Chave({ torneio: t, atual = null }: {
  torneio: Torneio;
  /** A mesa que a pessoa está jogando AGORA (na consulta durante a partida), em destaque. */
  atual?: string | null;
}) {
  return <ChaveReal modelo={modeloDaChave(t, atual)} />;
}
