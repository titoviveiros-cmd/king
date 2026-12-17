// SEMENTES DO TORNEIO — tudo que o torneio sorteia sai de UMA semente.
//
// É isso que torna o torneio auditável: com a semente e as escolhas do humano na mesa dele, a
// chave inteira se refaz igual — o sorteio das mesas, os baralhos de cada partida e as jogadas
// dos bots (o Bot Normal é determinístico). E é o que permite à persistência guardar só o mínimo
// e REFAZER o resto para conferir (ver `persistencia.ts`).
//
// O código mora em `@king/engine` (`torneio.ts`) desde o torneio ONLINE: o servidor sorteia e
// desempata pela MESMA função, e uma cópia aqui seria uma regra esperando para divergir.
export { misturar, derivar, USO } from "@king/engine";
