// UM "SUPABASE" DE MENTIRA PARA OS TESTES DE COMPORTAMENTO DO XP (30/11/2026). Só para os testes.
// O LEITOR É O REAL (`criarLeitorDeProgresso`); só a porta é falsa, no formato do Supabase, e com as duas
// propriedades que importam aqui:
//   • RLS: cada leitura vale para a conta da SESSÃO NO INSTANTE DO PEDIDO (a de agora não lê o que é de outra);
//   • respostas seguráveis: `segurar(conta)` deixa as leituras dessa conta pendentes até `soltar()` — uma
//     resposta ATRASADA que chega depois de o jogador ter trocado de conta.
// Nada aqui escreve: o log de chamadas só tem leituras, e `instantaneo()` fotografa o banco para provar que
// nenhuma tela mudou saldo ou lançamento.
import { criarLeitorDeProgresso, type LinhaDoMeuProgresso, type ProgressoDoJogador } from "../auth/progresso.js";
import { xpParaNivel } from "./curvaDeNivel.js";

export interface Lancamento { id: number; conta: string; torneio?: string; partida?: string; xp: number; posicao?: number }

/** O progresso como o banco o mandaria para este saldo. */
export function progressoDoBanco(conta: string, xpTotal: number): ProgressoDoJogador {
  let nivel = 1;
  while (xpParaNivel(nivel + 1) <= xpTotal) nivel += 1;
  return { xpTotal, nivel, xpNoNivel: xpTotal - xpParaNivel(nivel), xpDoNivel: xpParaNivel(nivel + 1) - xpParaNivel(nivel), playerId: conta };
}

export function criarMundo() {
  const livro: Lancamento[] = [];
  const estado = { conta: null as string | null, chamadas: [] as string[] };
  let porteiro: { conta: string; so: RegExp | null; porta: Promise<void>; soltar: () => void } | null = null;

  const saldo = (conta: string) => livro.filter((l) => l.conta === conta).reduce((s, l) => s + l.xp, 0);
  const linhaDoProgresso = (conta: string): LinhaDoMeuProgresso => {
    const p = progressoDoBanco(conta, saldo(conta));
    return { xp_total: p.xpTotal, nivel: p.nivel, xp_no_nivel: p.xpNoNivel, xp_do_nivel: p.xpDoNivel, player_id: conta } as LinhaDoMeuProgresso;
  };
  /** A sessão no instante do pedido; se a conta está "segurada", a resposta só sai depois de `soltar()`. */
  const pedir = async <T>(nome: string, resposta: (conta: string) => T): Promise<T> => {
    const conta = estado.conta ?? "";
    estado.chamadas.push(`${nome}@${conta.slice(0, 4)}`);
    if (porteiro && porteiro.conta === conta && (!porteiro.so || porteiro.so.test(nome))) await porteiro.porta;
    return resposta(conta);
  };
  const credito = (filtro: (l: Lancamento) => boolean) => (conta: string) => {
    const l = livro.find((x) => x.conta === conta && filtro(x));
    return { data: l ? { xp_delta: l.xp, posicao: l.posicao ?? 1, id: l.id } : null, error: null };
  };

  const leitor = criarLeitorDeProgresso(async () => ({
    meuProgresso: () => pedir("meuProgresso", (c) => ({ data: livro.some((l) => l.conta === c) ? linhaDoProgresso(c) : null, error: null })),
    creditoDaPartida: (id: string) => pedir(`creditoDaPartida:${id}`, credito((l) => l.partida === id)),
    creditoDoTorneio: (id: string) => pedir(`creditoDoTorneio:${id}`, credito((l) => l.torneio === id)),
    lancamentosDepois: (id: number) => pedir(`lancamentosDepois:${id}`, (c) => ({ data: livro.filter((l) => l.conta === c && l.id > id).slice(0, 1).map((l) => ({ id: l.id })), error: null })),
  }) as never, () => estado.conta !== null);

  return {
    leitor,
    estado,
    /** Quem está com a sessão neste aparelho (`null` = saiu da conta). */
    entrarComo(conta: string | null) { estado.conta = conta; },
    creditar(l: Omit<Lancamento, "id">): Lancamento {
      const novo = { ...l, id: livro.length + 100 };
      livro.push(novo);
      return novo;
    },
    saldo,
    progressoDe: (conta: string) => progressoDoBanco(conta, saldo(conta)),
    /** As leituras desta conta (só as de nome `so`, se dado) ficam pendentes até `soltar()`. */
    segurar(conta: string, so: RegExp | null = null): () => void {
      let soltar = () => {};
      const porta = new Promise<void>((ok) => { soltar = ok; });
      porteiro = { conta, so, porta, soltar };
      return () => { soltar(); if (porteiro?.soltar === soltar) porteiro = null; };
    },
    /** Uma fotografia do banco: se as telas escrevessem algo, ela mudaria. */
    instantaneo: () => JSON.stringify({ livro, saldos: [...new Set(livro.map((l) => l.conta))].map((c) => [c, saldo(c)]) }),
  };
}
export type MundoDoXp = ReturnType<typeof criarMundo>;

/** A API de travas do navegador (Web Locks), de mentira: exclusão mútua por nome, em fila — e, se pedido, atrasada. */
export function criarTravas() {
  const filas = new Map<string, Promise<unknown>>();
  const registro = { pedidos: 0, atraso: null as Promise<void> | null };
  return {
    registro,
    api: {
      async request<T>(nome: string, fn: () => T | Promise<T>): Promise<T> {
        registro.pedidos += 1;
        const anterior = filas.get(nome) ?? Promise.resolve();
        const minha = anterior.then(async () => { if (registro.atraso) await registro.atraso; return fn(); });
        filas.set(nome, minha.catch(() => undefined));
        return minha;
      },
    },
  };
}
