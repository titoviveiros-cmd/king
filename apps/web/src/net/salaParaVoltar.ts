// A SALA GUARDADA AINDA PODE SER RETOMADA? (30/11/2026) — para o "Voltar para a minha sala" só aparecer
// quando há para onde voltar. Sem o SDK: a Home usa este módulo sem baixar o cliente Colyseus.
//
// QUEM RESPONDE É O SERVIDOR, pela mesma rota da volta (`/matchmake/reconnect`). Ela diz se a credencial
// vale e NÃO retoma o lugar: isso só acontece quando o socket abre, o que nunca é feito aqui.
//
// A TRAVA ENTRE ABAS É OBRIGATÓRIA. Se a credencial for de uma conexão VIVA, essa rota a derruba (é assim
// que o Colyseus troca um socket morto por um novo). Outra aba deste navegador pode estar jogando com ela.
// Por isso, quem está numa sala segura a trava em modo compartilhado, e a pergunta só é feita com a trava
// EXCLUSIVA, que o navegador recusa enquanto alguém segura a outra. Sem a API de travas, nada é perguntado.
//
// SÓ UM "NÃO" DO PRÓPRIO JOGO APAGA A REFERÊNCIA. Rede fora, proxy, demora ou resposta estranha = "incerta",
// e a volta continua possível.

export const TRAVA_DA_SALA = "king:sala-online";
export const PRAZO_DA_CONFERENCIA_MS = 3_000;
/** Os códigos do matchmaker (Colyseus 0.17): a sala não existe mais, ou a credencial não vale mais. */
export const SALA_INEXISTENTE = 522;
export const CREDENCIAL_VENCIDA = 524;

export type SituacaoDaVolta = "valida" | "encerrada" | "incerta";

/** O mínimo da API de travas que se usa aqui. Escrito à mão para o teste injetar uma falsa. */
export interface Travas {
  request<T>(nome: string, opcoes: { mode: "shared" | "exclusive"; ifAvailable?: boolean }, fn: (trava: unknown) => Promise<T> | T): Promise<T>;
}

/**
 * O servidor disse que não há mais o que retomar? Pelo código do CORPO, com a forma da resposta do jogo:
 * 522 e 524 também são status de proxies, e um proxy fora do ar não pode apagar a volta de ninguém. Serve
 * também para o erro que o SDK lança, que traz os mesmos campos.
 */
export function voltaRecusadaDeVez(resposta: unknown): boolean {
  const r = resposta as { code?: unknown; error?: unknown; message?: unknown } | null;
  if (r?.code !== SALA_INEXISTENTE && r?.code !== CREDENCIAL_VENCIDA) return false;
  const texto = typeof r.error === "string" ? r.error : typeof r.message === "string" ? r.message : "";
  return /disposed|invalid or expired|not found/i.test(texto);
}

/** A sala existe, mas esta credencial não vale mais. */
export const credencialVencida = (resposta: unknown): boolean =>
  voltaRecusadaDeVez(resposta) && (resposta as { code: unknown }).code === CREDENCIAL_VENCIDA;

/** As travas do navegador, ou `null` quando ele não as tem (ou a página não é segura). */
function travasDoNavegador(): Travas | null {
  try { return (globalThis.navigator as unknown as { locks?: Travas } | undefined)?.locks ?? null; } catch { return null; }
}

/**
 * Segura a trava compartilhada ATÉ a função devolvida ser chamada. Resolve com a trava na mão: daí em
 * diante, nenhuma aba pergunta pela credencial. Nunca impede de jogar: a espera tem prazo, maior que o da
 * pergunta que possa estar em curso.
 */
export async function ocuparSala(t: Travas | null = travasDoNavegador()): Promise<() => void> {
  if (!t) return () => {};
  let soltar: () => void = () => {};
  const solta = new Promise<void>((ok) => { soltar = ok; });
  await new Promise<void>((pronto) => {
    const prazo = setTimeout(pronto, PRAZO_DA_CONFERENCIA_MS + 500);
    const segue = () => { clearTimeout(prazo); pronto(); };
    t.request(TRAVA_DA_SALA, { mode: "shared" }, () => { segue(); return solta; }).catch(segue);
  });
  return soltar;
}

export const TRAVA_DA_VOLTA = "king:volta-online";

/** Sem a API de travas, a fila vale ao menos nesta aba. */
let filaDaAba: Promise<unknown> = Promise.resolve();
const travasDaAba: Travas = {
  request: (_nome, _opcoes, fn) => {
    const vez = filaDaAba.then(() => fn({}));
    filaDaAba = vez.catch(() => undefined);
    return vez;
  },
};

/**
 * UMA VOLTA POR VEZ, entre telas e abas (30/11/2026). Duas voltas com a mesma credencial podem inutilizar a
 * reserva no Colyseus: a segunda a marca como usada antes de ser recusada. Quem volta ou se ausenta pega a
 * vez na hora do pedido e só a devolve quando TUDO terminou, inclusive o fechamento de uma sessão que chegou
 * tarde. Devolve como soltar, ou `null` se a vez não chegou no prazo.
 */
export function pegarAVezDaVolta(prazoMs: number, t: Travas = travasDoNavegador() ?? travasDaAba): Promise<(() => void) | null> {
  return new Promise((ok) => {
    let desistiu = false;
    let soltar: () => void = () => {};
    const solta = new Promise<void>((fim) => { soltar = fim; });
    const prazo = setTimeout(() => { desistiu = true; ok(null); }, prazoMs);
    t.request(TRAVA_DA_VOLTA, { mode: "exclusive" }, () => {
      if (desistiu) return undefined;
      clearTimeout(prazo);
      ok(soltar);
      return solta;
    }).catch(() => { clearTimeout(prazo); ok(() => {}); }); // a trava falhou: voltar continua possível
  });
}

/** Pergunta ao servidor se `credencial` (`sala:token`) ainda vale. Nunca lança. */
export async function conferirVolta(
  urlDoServidor: string,
  credencial: string,
  t: Travas | null = travasDoNavegador(),
  buscar: typeof fetch = (...a) => globalThis.fetch(...a),
): Promise<SituacaoDaVolta> {
  const corte = credencial.indexOf(":");
  const sala = credencial.slice(0, Math.max(0, corte));
  const token = credencial.slice(corte + 1);
  if (!t || !/^[A-Za-z0-9_-]+$/.test(sala) || !token) return "incerta";
  try {
    return await t.request(TRAVA_DA_SALA, { mode: "exclusive", ifAvailable: true }, async (trava): Promise<SituacaoDaVolta> => {
      if (!trava) return "incerta"; // outra aba está numa sala: perguntar poderia derrubá-la
      const corta = new AbortController();
      const prazo = setTimeout(() => corta.abort(), PRAZO_DA_CONFERENCIA_MS);
      try {
        const base = urlDoServidor.replace(/^ws/i, "http").replace(/[/]+$/, "");
        const r = await buscar(`${base}/matchmake/reconnect/${sala}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reconnectionToken: token }),
          signal: corta.signal,
        });
        const corpo: unknown = await r.json();
        if (r.ok) return typeof (corpo as { sessionId?: unknown } | null)?.sessionId === "string" ? "valida" : "incerta";
        // SÓ A SALA QUE NÃO EXISTE MAIS é "encerrada". Com a credencial vencida, a partida pode estar viva e o
        // lugar, guardado (01/12/2026): o botão fica, e a tentativa explica como voltar pelo código.
        return voltaRecusadaDeVez(corpo) && !credencialVencida(corpo) ? "encerrada" : "incerta";
      } finally {
        clearTimeout(prazo);
      }
    });
  } catch {
    return "incerta";
  }
}
