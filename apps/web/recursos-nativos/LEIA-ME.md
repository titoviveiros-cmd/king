# Recursos nativos do KING

- `arte/king-icone-royal-C-512.png` — o ícone **DEFINITIVO escolhido pelo titular em 16/12/2026** (opção C do Royal,
  KING em destaque: coroa dourada, KING grande e os quatro naipes sobre roxo). É a única fonte; cópia byte a byte de
  `play-store/royal/king-icone-royal-C-king-grande.png`. O hash está fixado em `scripts/gerar-recursos-android.mjs` e
  `scripts/lib/identidade-web.mjs`. `arte/king-icone-aprovado-512.png` (KING branco sobre feltro verde) é só histórico:
  nada mais é gerado a partir dele (a prévia social v4 ainda foi feita com ele).
- `res-android/` — ícone adaptativo, legado, redondo e splash, já nos tamanhos do Android. O splash
  do Android 7–11 é a `layer-list` `drawable/king_splash.xml` (cor do app + emblema de 128 dp
  centralizado), que não estica em tela nenhuma; o Android 12+ usa o splash do sistema. **Gerado** (inclui `mipmap-anydpi-v26` explícito):
  `node scripts/gerar-recursos-android.mjs`. Copiado para `apps/web/android/` pelo `npm run mobile:preparar`
  (que roda dentro do `mobile:sync`) e conferido byte a byte pelo `npm run mobile:validar`.
- `play-store/king-icone-play-512.png` — a própria arte C, byte a byte (512x512, RGBA, cantos já transparentes). Ficha da loja.
- `play-store/royal/KING-1024x500.png` — recurso gráfico definitivo (A♠ K♥ Q♣ J♦), ao lado do anterior; ver `play-store/royal/CONTROLE.md`.

Nenhuma intervenção na arte C: os cantos já são transparentes e o gerador só recorta se o canto vier opaco.
