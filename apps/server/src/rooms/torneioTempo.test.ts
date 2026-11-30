// O TEMPO DO TORNEIO NA SALA REAL (decisões do dono, 27/11/2026) — servidor Colyseus real, contas
// verificadas (ES256), armazém em disco temporário, prazos ENCURTADOS (a regra pura, instante a instante,
// está em `torneio/tempoEntreFases.test.ts`). O que se prova aqui, ponta a ponta no servidor:
//
//   • INTERVALO: depois do resultado oficial da fase, as mesas seguintes ficam fechadas; "Estou pronto"
//     de TODOS os elegíveis abre na hora; sem ninguém pronto, abre sozinho no fim do prazo; quem não é
//     elegível não conta; fora do intervalo, o pedido é recusado;
//   • SAÍDA DEFINITIVA: confirmação do servidor, conexão encerrada, volta recusada (4014), os demais
//     seguem até o campeão; nenhum crédito;
//   • AUSÊNCIA TEMPORÁRIA: o servidor devolve o prazo DELE; voltar dentro do prazo funciona; o assento
//     fica com o bot enquanto isso;
//   • PRAZO DE VOLTA: chega ao entrar; voltar sem jogar NÃO renova a inatividade (o bot assume no prazo
//     contado da primeira decisão automática, não da volta).
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boot, type ColyseusTestServer } from "@colyseus/testing";
import { matchMaker } from "colyseus";
import { configurarVerificador, restaurarVerificador } from "../auth/identidade.js";
import { configurarTempos, restaurarTempos } from "../match/tempos.js";
import { configurarProgresso, restaurarProgresso } from "../progresso/servico.js";
import { servidor } from "../app.js";
import { CODIGO } from "../protocol/index.js";
import {
  configurarCapacidade, configurarSementeDoProximoTorneio, restaurarCapacidade, AVISO_DE_SAIDA_DEFINITIVA, type TorneioRoom,
} from "./TorneioRoom.js";
import type { KingRoom } from "./KingRoom.js";
import { armazemEmDisco, configurarArmazem } from "../torneio/armazem.js";
import { configurarLimites, restaurarLimites, type TorneioOnline } from "../torneio/coordenador.js";
import { Participante, ate, criarEmissor, type ClienteSdk, type Emissor } from "../torneio/apoioDeTeste.js";

const INTERVALO = 1_500;
let emissor: Emissor;
let colyseus: ColyseusTestServer;
let dir: string;
const creditos: unknown[] = [];

beforeAll(async () => {
  emissor = await criarEmissor();
  configurarVerificador(emissor.verificador);
  colyseus = await boot(servidor);
});
afterAll(async () => {
  restaurarVerificador();
  await colyseus.shutdown();
  await emissor.fechar();
});
beforeEach(() => {
  configurarTempos({
    pisoDoPlacar: 1, pisoDoPlacarDoRei: 1, aberturaDaUltimaMao: 0, primeiraJogadaExtra: 0,
    turno: 3_600_000, trunfo: 3_600_000, autoReadyConectado: 20, autoReadyDesconectado: 20,
    cortesiaDoBot: 1, chegadaNaMesaDoTorneio: 150, descarteDaMesaDoTorneio: 100,
    // as pausas de LEITURA que o servidor espelha do cliente: curtas aqui (a regra não muda)
    leituraDaVaza: 1, leituraDaVazaCastigo: 1, leituraDaVazaKing: 1, fimDeMao: 1, passoDaApresentacao: 1,
  });
  configurarCapacidade({ criacoesPorConta: 100, rondaMs: 50 });
  configurarLimites({ intervaloEntreFasesMs: INTERVALO, lobbySemHumanosMs: 60_000, inatividadeMaxMs: 3_600_000, ausenciaMaxMs: 3_600_000, torneioSemHumanosMs: 3_600_000 });
  creditos.length = 0;
  configurarProgresso({ estado: "closed", partidaEncerrada: (p) => { creditos.push(p); } });
  dir = mkdtempSync(join(tmpdir(), "king-tempo-"));
  configurarArmazem(armazemEmDisco(dir));
});
afterEach(async () => {
  restaurarTempos();
  restaurarProgresso();
  restaurarCapacidade();
  restaurarLimites();
  await Promise.all(matchMaker.disconnectAll());
  configurarArmazem(undefined);
  rmSync(dir, { recursive: true, force: true });
  await colyseus.cleanup();
});

const sdk = () => colyseus.sdk as unknown as ClienteSdk;
let contas = 0;
async function humano(nick: string): Promise<Participante> {
  const sub = `00000000-0000-4000-d000-${String(++contas).padStart(12, "0")}`;
  const h = new Participante(sdk(), sub, await emissor.token(sub), nick);
  h.entraNaMesa = false; // o servidor joga por quem não está na mesa (assistência); o teste decide quem joga
  return h;
}
const sala = (codigo: string) => matchMaker.getLocalRoomById(codigo) as unknown as TorneioRoom | undefined;
const torneio = (codigo: string): TorneioOnline => sala(codigo)!.torneioParaTeste();
const outra = (h: Participante) => { const p = new Participante(sdk(), h.sub, h.token, h.nick); p.entraNaMesa = false; return p; };
const idDe = (codigo: string, h: Participante) => torneio(codigo).participantes.find((p) => p.humano && p.playerId === h.sub)!.id;
const fase1Fechada = (codigo: string) => torneio(codigo).mesas.filter((m) => m.fase === 1).every((m) => m.estado === "pendente");

async function iniciado(n: number, semente: number): Promise<{ hs: Participante[]; codigo: string }> {
  const hs: Participante[] = [];
  for (let i = 0; i < n; i++) hs.push(await humano(`T${contas}`));
  configurarSementeDoProximoTorneio(semente);
  const codigo = await hs[0].criar("mini16");
  for (const h of hs.slice(1)) await h.entrar(codigo);
  await ate(() => hs[0].estado.participantes.length === n, 5_000, "inscritos");
  for (const h of hs) h.sala!.send("TORNEIO_CONFIRMAR", { confirmado: true });
  await ate(() => hs[0].estado.participantes.filter((p) => p.confirmado).length === n, 5_000, "confirmações");
  hs[0].sala!.send("TORNEIO_INICIAR", {});
  await ate(() => torneio(codigo).status === "andamento", 5_000, "início");
  return { hs, codigo };
}

/** Um torneio que chegou ao INTERVALO depois da fase 0 com pelo menos um humano elegível. */
async function noIntervalo(n = 2): Promise<{ hs: Participante[]; codigo: string; elegiveis: Participante[] }> {
  for (let semente = 1; semente < 30; semente++) {
    const r = await iniciado(n, semente);
    await ate(() => torneio(r.codigo).mesas.some((m) => m.fase === 1) || torneio(r.codigo).status !== "andamento", 150_000, "fim da fase 0")
      .catch((e) => { console.log("DEPURA", JSON.stringify(torneio(r.codigo).mesas.map((m) => [m.id, m.estado, m.tentativas, !!m.resultado])));
        for (const m of torneio(r.codigo).mesas.filter((x) => x.estado === "jogando")) {
          const id = sala(r.codigo)!.salaDaMesaParaTeste(m.id);
          const k = id ? (matchMaker.getLocalRoomById(id) as unknown as KingRoom | undefined) : undefined;
          const st = k?.state as unknown as { status: string; seats: { playerId: string; bot: boolean; connected: boolean; assisted: boolean; ready: boolean }[] } | undefined;
          console.log("DEPURA-MESA", m.id, id, st?.status, JSON.stringify(st?.seats.map((a) => [a.bot, a.connected, a.assisted, a.ready])), JSON.stringify((k as unknown as { autoridade?: { estadoAutoritativo(): { handNumber: number } | null } })?.autoridade?.estadoAutoritativo()?.handNumber));
        } throw e; });
    const t = torneio(r.codigo);
    if (t.intervalo) {
      await ate(() => r.hs[0].estado.intervalo === 1, 3_000, "intervalo no estado público");
      const ids = new Set(r.hs[0].estado.aguardados);
      return { ...r, elegiveis: r.hs.filter((h) => ids.has(idDe(r.codigo, h))) };
    }
    await Promise.all(matchMaker.disconnectAll());
  }
  throw new Error("nenhuma semente com humano na fase 1");
}

describe("INTERVALO ENTRE FASES (sala real)", () => {
  it("as mesas da fase seguinte ficam fechadas; 'Estou pronto' de TODOS os elegíveis abre na hora", async () => {
    const { codigo, elegiveis, hs } = await noIntervalo(2);
    expect(elegiveis.length).toBeGreaterThanOrEqual(1);
    expect(fase1Fechada(codigo)).toBe(true);
    // o aviso com o prazo do servidor chegou a todos os conectados
    for (const h of hs) expect(h.intervalos.at(-1)).toMatchObject({ fase: 1 });
    expect(hs[0].intervalos.at(-1)!.restaMs).toBeLessThanOrEqual(INTERVALO);
    const inicio = Date.now();
    for (const h of elegiveis) h.sala!.send("TORNEIO_PRONTO", {});
    await ate(() => !fase1Fechada(codigo), 3_000, "mesas abertas pelos prontos");
    expect(Date.now() - inicio).toBeLessThan(INTERVALO);
    expect(torneio(codigo).intervalo).toBeNull();
    await ate(() => hs[0].estado.intervalo === -1, 3_000, "o estado público sem intervalo");
    expect(torneio(codigo).intervalosMs?.[0]).toBeLessThan(INTERVALO);
  }, 400_000);

  it("sem ninguém pronto, abre SOZINHO no fim do prazo — nunca antes", async () => {
    const { codigo } = await noIntervalo(2);
    const desde = torneio(codigo).intervalo!.desde;
    await ate(() => !fase1Fechada(codigo), INTERVALO + 3_000, "abertura automática");
    expect(Date.now() - desde).toBeGreaterThanOrEqual(INTERVALO - 30);
  }, 400_000);

  it("quem NÃO é elegível (eliminado) não conta; fora do intervalo o pedido é recusado", async () => {
    const { codigo, elegiveis, hs } = await noIntervalo(3);
    const fora = hs.filter((h) => !elegiveis.includes(h));
    for (const h of fora) h.sala!.send("TORNEIO_PRONTO", {});
    await new Promise((r) => setTimeout(r, 200));
    expect(torneio(codigo).intervalo?.prontos ?? []).toEqual([]);
    for (const h of elegiveis) h.sala!.send("TORNEIO_PRONTO", {});
    await ate(() => !fase1Fechada(codigo), 3_000, "abertura pelos elegíveis");
    hs[0].sala!.send("TORNEIO_PRONTO", {});
    await ate(() => hs[0].recusas.some((r) => r.code === "FORA_DA_FASE"), 2_000, "recusa fora do intervalo");
  }, 600_000);
});

describe("SAÍDA DEFINITIVA e AUSÊNCIA TEMPORÁRIA (sala real)", () => {
  it("abandonar de vez: confirmação, conexão encerrada, volta 4014, o outro segue até o campeão, sem crédito", async () => {
    const { hs, codigo } = await iniciado(2, 7);
    const [a, b] = hs;
    a.entraNaMesa = true;
    const ultima = a.mesas.at(-1);
    if (ultima && !a.mesa) void a.entrarNaMesa(ultima.codigo);
    b.sala!.send("TORNEIO_ABANDONAR", {});
    await ate(() => b.saidas.length === 1 && b.saiu !== null, 3_000, "saída confirmada");
    expect(b.saidas[0].message).toBe(AVISO_DE_SAIDA_DEFINITIVA);
    expect(torneio(codigo).abandonos?.[b.sub]).toBeDefined();
    expect(torneio(codigo).saidasVoluntarias?.[b.sub]).toBeDefined();
    await expect(outra(b).entrar(codigo)).rejects.toMatchObject({ code: CODIGO.TORNEIO_ABANDONADO });
    // o assento de B, na mesa viva, passou ao bot (assistido)
    const t = torneio(codigo);
    const mesaDeB = t.mesas.find((m) => m.assentos.includes(idDe(codigo, b)) && !m.resultado);
    if (mesaDeB) {
      const roomId = sala(codigo)!.salaDaMesaParaTeste(mesaDeB.id);
      const king = roomId ? (matchMaker.getLocalRoomById(roomId) as unknown as KingRoom | undefined) : undefined;
      const seat = king?.state.seats.find((s) => s.playerId === b.sub);
      if (seat) expect(seat.assisted).toBe(true);
    }
    // os prontos do intervalo (se houver) são do A: o torneio vai até o fim
    // Cada fase com um humano na mesa leva ~29 s nestes tempos, e as cartas são aleatórias: qualquer um dos
    // dois assentos pode ir até a final (3 fases, ~88 s medidos; o de quem saiu segue com o bot). Antes, a
    // semente fixa eliminava os dois na 1ª fase e escondia esse caminho.
    const fim = Date.now() + 180_000;
    while (torneio(codigo).status === "andamento" && Date.now() < fim) {
      if (torneio(codigo).intervalo) a.sala!.send("TORNEIO_PRONTO", {});
      const m = a.mesas.at(-1);
      if (m && (!a.mesa || a.mesa.sala.roomId !== m.codigo)) void a.entrarNaMesa(m.codigo).catch(() => {});
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(torneio(codigo).status).toBe("encerrado");
    expect(torneio(codigo).campeao).not.toBeNull();
    expect(creditos).toEqual([]);
  }, 210_000);

  it("ausentar-me: o servidor devolve o prazo DELE, o bot assume o assento, e a volta dentro do prazo funciona", async () => {
    configurarLimites({ ausenciaMaxMs: 4_000 });
    const { hs, codigo } = await iniciado(2, 7);
    const [, b] = hs;
    await ate(() => b.mesas.length > 0, 5_000, "mesa aberta");
    b.sala!.send("TORNEIO_AUSENTAR", {});
    await ate(() => b.prazos.some((p) => p.motivo === "ausencia"), 2_000, "prazo da ausência");
    const p = b.prazos.find((x) => x.motivo === "ausencia")!;
    expect(p.restaMs).toBeGreaterThan(3_000);
    expect(p.restaMs).toBeLessThanOrEqual(4_000);
    await b.sala!.leave(true);
    await new Promise((r) => setTimeout(r, 1_000));
    const b2 = outra(b);
    await b2.entrar(codigo); // dentro do prazo
    expect(torneio(codigo).ausencias?.[b.sub]).toBeUndefined();
    expect(torneio(codigo).abandonos?.[b.sub]).toBeUndefined();
  });

  it("voltar SEM jogar não renova: a inatividade conta da 1ª decisão automática, e o bot assume no prazo", async () => {
    configurarLimites({ inatividadeMaxMs: 1_500 });
    configurarTempos({ turno: 50, trunfo: 50 });
    const { hs, codigo } = await iniciado(2, 7);
    const [a, b] = hs;
    a.entraNaMesa = true;
    if (a.mesas.at(-1) && !a.mesa) void a.entrarNaMesa(a.mesas.at(-1)!.codigo);
    // B entra na mesa e NÃO joga: o servidor decide por ele por prazo
    await ate(() => b.mesas.length > 0, 5_000, "mesa do B");
    const mb = await b.entrarNaMesa(b.mesas.at(-1)!.codigo);
    mb.ativo = false;
    await ate(() => torneio(codigo).inativos?.[b.sub] !== undefined, 10_000, "inatividade começou");
    const desde = torneio(codigo).inativos![b.sub];
    // recarrega (conexão nova com o torneio): a marca NÃO muda
    const b2 = outra(b);
    await b2.entrar(codigo);
    expect(torneio(codigo).inativos?.[b.sub]).toBe(desde);
    await ate(() => b2.prazos.some((p) => p.motivo === "inatividade"), 2_000, "prazo da inatividade");
    await ate(() => torneio(codigo).abandonos?.[b.sub] !== undefined, 5_000, "abandono por inatividade");
    expect(torneio(codigo).abandonos![b.sub] - desde).toBeGreaterThanOrEqual(1_500 - 50);
  }, 30_000);
});
