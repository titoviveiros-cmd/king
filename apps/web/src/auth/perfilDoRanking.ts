// "SEU NOME NO RANKING" (08/12/2026) — o nome e o avatar que a PRÓPRIA conta escolhe mostrar no ranking.
//
// OPT-IN EXPLÍCITO: nada é gravado sem a pessoa abrir o formulário e tocar em "Salvar". Quem nunca opta aparece
// como "Jogador" (o banco devolve `null`). "Não mostrar meu nome" apaga a escolha (NULL nos dois campos).
//
// A escrita é um UPDATE no PRÓPRIO `players` pela política que já existe ("cada um atualiza o próprio perfil",
// RLS por `auth.uid() = id`). O banco repete as regras daqui no gatilho `players_perfil_publico`
// (supabase/migrations/20261207140000_perfil_do_ranking.sql): nome aparado, 2 a 14 caracteres (contados como o
// Postgres conta: por caractere, não por unidade UTF-16), sem controle nem invisível; avatar só se o nível
// permitir — senão vira o padrão (NULL). A tela valida antes só para avisar cedo; quem decide é o banco, e o que
// volta da gravação é o que a tela mostra.
import { clienteCompartilhado } from "./clienteSupabase.js";
import { identidadeConfigurada } from "./identidade.js";
import { AVATARES, type Avatar } from "../ui/avatares.js";

/** O limite do apelido do KING (Home, CHECK de `players.display_name` e leitor do ranking). */
export const NOME_MINIMO = 2;
export const NOME_MAXIMO = 14;
/** Controle (C0, DEL, C1) e invisíveis de formatação — o mesmo conjunto do gatilho do banco. */
const PROIBIDOS = /[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u2064\ufeff]/;

/** Quantos caracteres o BANCO conta (`char_length`, por ponto de código): "👑" vale 1, não 2. */
export const tamanhoDoNome = (s: string): number => [...s].length;

export type NomeValidado = { ok: true; nome: string | null } | { ok: false; motivo: string };

/** A mesma regra do banco. Vazio (ou só espaços) = `null`: não mostrar o nome. */
export function validarNomeDoRanking(texto: string): NomeValidado {
  if (PROIBIDOS.test(texto)) return { ok: false, motivo: "Use só letras, números, espaços e símbolos visíveis." };
  const nome = texto.trim();
  if (!nome) return { ok: true, nome: null };
  const n = tamanhoDoNome(nome);
  if (n < NOME_MINIMO) return { ok: false, motivo: `O nome precisa ter pelo menos ${NOME_MINIMO} caracteres.` };
  if (n > NOME_MAXIMO) return { ok: false, motivo: `O nome pode ter no máximo ${NOME_MAXIMO} caracteres.` };
  return { ok: true, nome };
}

export interface PerfilPublico {
  nome: string | null;
  avatar: Avatar | null;
}

export type ResultadoDaGravacao =
  | { estado: "ok"; perfil: PerfilPublico }
  | { estado: "invalido"; motivo: string }
  | { estado: "falhou" };

type Resposta<T> = Promise<{ data: T | null; error: unknown }>;
/** A porta: só o UPDATE do próprio perfil, devolvendo o que ficou gravado. */
export interface PortaDoPerfil {
  gravar(playerId: string, campos: { display_name: string | null; avatar_id: string | null }): Resposta<unknown>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const avatarDoCatalogo = (a: unknown): Avatar | null => (typeof a === "string" && (AVATARES as readonly string[]).includes(a) ? (a as Avatar) : null);

export function criarGravadorDoPerfil(porta: () => Promise<PortaDoPerfil | null>) {
  return {
    /** `nome` = o texto digitado (vazio = não mostrar); `avatar` = o escolhido, ou `null`. */
    async salvar(playerId: string | undefined, nomeDigitado: string, avatar: Avatar | null): Promise<ResultadoDaGravacao> {
      const v = validarNomeDoRanking(nomeDigitado);
      if (!v.ok) return { estado: "invalido", motivo: v.motivo };
      if (!playerId || !UUID.test(playerId)) return { estado: "falhou" };
      // Sem nome, nada é mostrado: o avatar também sai (não fica um rosto "solto" de quem pediu para sumir).
      const avatarId = v.nome === null ? null : avatar;
      try {
        const p = await porta();
        if (!p) return { estado: "falhou" };
        const { data, error } = await p.gravar(playerId, { display_name: v.nome, avatar_id: avatarId });
        if (error) {
          const codigo = (error as { code?: unknown }).code;
          return codigo === "22023" ? { estado: "invalido", motivo: "O servidor recusou este nome. Tente outro." } : { estado: "falhou" };
        }
        // O que VOLTOU do banco (RLS: a própria linha). Nenhuma linha = nada foi gravado.
        const linha = (Array.isArray(data) ? data[0] : data) as { display_name?: unknown; avatar_id?: unknown } | null | undefined;
        if (!linha || (linha.display_name !== null && typeof linha.display_name !== "string")) return { estado: "falhou" };
        return { estado: "ok", perfil: { nome: linha.display_name ?? null, avatar: avatarDoCatalogo(linha.avatar_id) } };
      } catch {
        return { estado: "falhou" };
      }
    },
  };
}

export type GravadorDoPerfil = ReturnType<typeof criarGravadorDoPerfil>;

let unico: { url: string; gravador: GravadorDoPerfil } | null = null;

/** O gravador real, sobre o MESMO cliente Supabase da identidade. `null` sem identidade configurada. */
export function gravadorDoPerfilConfigurado(): GravadorDoPerfil | null {
  const r = identidadeConfigurada();
  if (!r.configurado) return null;
  if (unico?.url === r.url) return unico.gravador;
  const gravador = criarGravadorDoPerfil(async () => {
    const c = await clienteCompartilhado(r);
    if (!c) return null;
    return {
      gravar: async (playerId, campos) =>
        await c.from("players").update(campos).eq("id", playerId).select("display_name, avatar_id"),
    };
  });
  unico = { url: r.url, gravador };
  return gravador;
}
