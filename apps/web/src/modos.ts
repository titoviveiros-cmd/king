// Como se entra no multiplayer. Fica num módulo próprio para o `App` poder falar do modo
// online sem importá-lo — é o que permite carregar o cliente de rede sob demanda.
export type Entrada =
  // `solo`: a partida individual VALENDO XP NA CONTA (08/12/2026) — sala privada, 1 conta + 3 bots, começa na hora.
  | { tipo: "criar"; nick: string; avatar: string; solo?: true }
  | { tipo: "entrar"; codigo: string; nick: string; avatar: string }
  | { tipo: "voltar" };
