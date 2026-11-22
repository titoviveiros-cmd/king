// ONDE O TORNEIO SOBREVIVE A UM REINÍCIO DO PROCESSO.
//
// O torneio vive na memória da sala dele. Sem armazém em disco, um reinício do servidor perde o
// torneio inteiro — como hoje já perde uma partida multiplayer em curso. COM armazém, cada mudança
// do torneio (inscrição, início, resultado, avanço) é gravada num arquivo JSON por torneio, e no boot
// os torneios em andamento são REABERTOS: a chave e os resultados já confirmados voltam intactos, e
// as mesas que estavam sendo jogadas recomeçam do início com a mesma semente (nenhum resultado
// parcial é aproveitado ou inventado). Ver `recuperarTorneios` em `rooms/TorneioRoom.ts`.
//
// POR QUE DISCO LOCAL, E NÃO O BANCO. O estado de um torneio é operacional e efêmero — dura horas,
// é do processo que o executa e não gera XP nem prêmio. Gravar no Supabase exigiria migração, RLS,
// uma credencial de escrita a mais e um caminho de falha a mais no meio da partida, para guardar
// algo que ninguém consulta depois. O disco da própria VPS é de graça, local e atômico o bastante
// (escreve em `.tmp` e renomeia). É o mesmo desenho do outbox do progresso.
//
// LIGADO SÓ POR DECLARAÇÃO: `KING_TORNEIO_DIR`. Sem ela, o armazém é em memória — e a recuperação
// após reinício NÃO existe. Isso é dito no log do boot, sem fingir o contrário.
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { desserializar, serializar, type TorneioOnline } from "./coordenador.js";

export interface ArmazemDeTorneios {
  readonly duravel: boolean;
  salvar(t: TorneioOnline): void;
  apagar(id: string): void;
  /** Os torneios gravados que são legíveis. Arquivo ilegível é contado, nunca carregado. */
  carregarTodos(): { torneios: TorneioOnline[]; ilegiveis: number };
}

/** Em memória: o padrão. Nada sobrevive ao processo — e o boot diz isso. */
export function armazemEmMemoria(): ArmazemDeTorneios {
  const dados = new Map<string, string>();
  return {
    duravel: false,
    salvar: (t) => { dados.set(t.id, serializar(t)); },
    apagar: (id) => { dados.delete(id); },
    carregarTodos: () => {
      const torneios: TorneioOnline[] = [];
      let ilegiveis = 0;
      for (const v of dados.values()) {
        const t = desserializar(v);
        if (t) torneios.push(t); else ilegiveis++;
      }
      return { torneios, ilegiveis };
    },
  };
}

/** Só o formato de id que o servidor gera (UUID). Nada de caminho vindo de fora. */
const ID_SEGURO = /^[0-9a-f-]{36}$/;

/**
 * Em disco. Escrita SÍNCRONA e atômica: grava `<id>.json.tmp` e renomeia. Síncrona de propósito —
 * a mudança e a gravação acontecem na mesma volta do laço, e não existe uma janela em que o
 * resultado foi anunciado e ainda não está no disco. O arquivo é pequeno (dezenas de kB na Copa).
 */
export function armazemEmDisco(dir: string): ArmazemDeTorneios {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const caminho = (id: string) => {
    if (!ID_SEGURO.test(id)) throw new Error("id de torneio fora do formato");
    return join(dir, `${id}.json`);
  };
  return {
    duravel: true,
    salvar: (t) => {
      const final = caminho(t.id);
      const tmp = `${final}.tmp`;
      writeFileSync(tmp, serializar(t), { mode: 0o600 });
      renameSync(tmp, final);
    },
    apagar: (id) => { rmSync(caminho(id), { force: true }); },
    carregarTodos: () => {
      const torneios: TorneioOnline[] = [];
      let ilegiveis = 0;
      for (const nome of readdirSync(dir)) {
        if (!nome.endsWith(".json")) continue;
        try {
          if (!statSync(join(dir, nome)).isFile()) continue;
          const t = desserializar(readFileSync(join(dir, nome), "utf8"));
          if (t && `${t.id}.json` === nome) torneios.push(t); else ilegiveis++;
        } catch {
          ilegiveis++;
        }
      }
      return { torneios, ilegiveis };
    },
  };
}

let atual: ArmazemDeTorneios | undefined;

/** O armazém em uso: disco se `KING_TORNEIO_DIR` foi declarado, senão memória. */
export function armazemEmUso(): ArmazemDeTorneios {
  if (!atual) {
    const dir = process.env.KING_TORNEIO_DIR?.trim();
    atual = dir ? armazemEmDisco(dir) : armazemEmMemoria();
  }
  return atual;
}

/** SÓ PARA TESTE (e para o boot, que decide uma vez). */
export function configurarArmazem(a: ArmazemDeTorneios | undefined): void { atual = a; }
