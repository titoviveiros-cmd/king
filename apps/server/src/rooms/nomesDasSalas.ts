// Os nomes das salas no matchmaking. Num módulo próprio para a sala do torneio poder criar mesas
// (`king`) sem importar `app.ts` — que importa as próprias salas.

/** A mesa do KING: multiplayer privado e, com bilhete do coordenador, mesa de torneio. */
export const SALA_KING = "king";

/** O torneio online: lobby, chave e coordenação das mesas. */
export const SALA_TORNEIO = "torneio";
