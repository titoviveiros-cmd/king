import ReactDOM from "react-dom/client";
import "@fontsource/gabarito/700.css";
import "@fontsource/gabarito/800.css";
import "@fontsource/nunito/400.css";
import "@fontsource/nunito/700.css";
import "./ui/theme.css";
// O TEMA ÚNICO da Royal Edition: tokens e acabamento premium, sempre DEPOIS de theme.css (índice no topo).
import "./ui/royal.css";
import { App } from "./App.js";
import { iniciarAnalytics } from "./analytics/iniciar.js";
import { capturarConvite } from "./net/convite.js";
import { iniciarAppNativo } from "./nativo/arranque.js";
import { conviteDoArranqueDoApp } from "./nativo/linkDoApp.js";
import { aplicarBaralho, baralhoGuardado } from "./auth/cosmeticos.js";
import { instalarTeclaEnter } from "./ui/teclaEnter.js";

/**
 * A altura visível vem do CSS: `--vh` é `1dvh` onde existe e `1vh` como reserva (ver theme.css).
 *
 * Houve aqui uma versão que escrevia `--vh` por JS a partir de `visualViewport`. Foi removida:
 * dependia de eventos de resize que nem sempre chegam, e quando não chegavam o valor **congelava**
 * — a mesa continuava dimensionada para uma tela anterior. `dvh` acompanha a barra flutuante do
 * Safari e a barra do Chrome sozinho, sem evento nenhum. O corte do leque na base, que motivou
 * aquela versão, tinha outra causa (a barriga do arco) e foi resolvido em `--ymax`.
 */

// O CONVITE ANTES DE TUDO. O `?sala=` é lido e APAGADO da barra aqui, antes de o analytics ler a
// URL: o código da sala é a chave dela, e não pode virar dado de ninguém. Travado em convite.test.ts.
const convite = capturarConvite();

// O BARALHO IMPERIAL (Entrega B) é deste aparelho: vale desde o primeiro quadro, inclusive numa
// partida contra os bots. A Home relê a escolha do banco e corrige se outro aparelho mudou.
aplicarBaralho(baralhoGuardado(), false);

// O ENTER aciona o botão principal de cada tela (ver ui/teclaEnter.ts).
instalarTeclaEnter();

// Antes da primeira tela: decide o destino da medição (PostHog ou silêncio) e o contexto. Não
// baixa nada aqui — o SDK, quando configurado, chega depois, num arquivo à parte.
iniciarAnalytics();

// NO APP, a sessão vai para o cofre do sistema antes da primeira tela (ver nativo/arranque.ts).
// Na web isto resolve na hora; no app, espera no máximo um instante e nunca lança.
//
// Sem StrictMode: o loop de bots usa um setInterval; o double-invoke do StrictMode em dev
// poderia duplicar passos. Em produção não faria diferença, mas mantemos previsível.
// No app, o convite que ABRIU o app (App Link / Universal Link) chega pelo arranque, não pela URL.
void iniciarAppNativo().finally(() => {
  ReactDOM.createRoot(document.getElementById("root")!).render(<App convite={convite ?? conviteDoArranqueDoApp()} />);
});
