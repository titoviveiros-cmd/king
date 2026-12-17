# CONTROLE F6: identidade das lojas (KING 0.3.0 Royal Edition)

Gerado por `gerar.mjs` (render Playwright/Chromium, fontes Gabarito 900/800 e Nunito do @fontsource do app) e conferido por `conferir.mjs` (IHDR).

| Arquivo | Dimensões | Tipo de cor (byte 25) | Bytes | SHA-256 | Regra |
|---|---|---|---|---|---|
| KING-1024x500.png | 1024x500 | 2 (RGB) | 478679 | 4d9937c152e014b3de81f15851dbbc5b460e51bd65ab42bda46a2c578fad9d14 | 1024x500, RGB sem alfa, <=15 MB: OK |
| king-destaque-royal-1024x500.png | 1024x500 | 2 (RGB) | 298751 | 625147d11266d963e29c90abe1395e09ffc49cc5480f2fa08e804222209e86cf | 1024x500, RGB sem alfa, <=15 MB: OK |
| king-icone-royal-A-coroa-naipes-king.png | 512x512 | 6 (RGBA) | 190630 | 31788149d45c108a2416935bbf6095a715ddb896a446f4e95a5f9cdcb6bff7f0 | 512x512, RGBA, <=1 MB: OK |
| king-icone-royal-B-sem-palavra.png | 512x512 | 6 (RGBA) | 184783 | 4e392023575820328d0c78de8b0b403a534057cbe58c198f5a1ddb3190346ea3 | 512x512, RGBA, <=1 MB: OK |
| king-icone-royal-C-king-grande.png | 512x512 | 6 (RGBA) | 182200 | ac0cb7e1454b658ba5c4621f7401cff586bd9a94da524c4e61c6f11dc09dd5d0 | 512x512, RGBA, <=1 MB: OK |

## Decisão do titular (16/12/2026)

- **Ícone definitivo = opção C** (`king-icone-royal-C-king-grande.png`, KING em destaque). A e B ficam só como alternativas descartadas, não são padrão em lugar nenhum. A C alimenta a ficha da Play (cópia byte a byte), os recursos Android (`res-android/`), o favicon e os ícones da web.
- **Recurso gráfico definitivo = `KING-1024x500.png`** (A♠, K♥, Q♣, J♦), cópia byte a byte de `rodada-e/pacote-E/KING-Royal-E/loja/KING-1024x500.png` (SHA-256 conferido contra o SHA256SUMS.txt do pacote E). Entra ao lado do `king-destaque-royal-1024x500.png` anterior, que NÃO foi apagado.


Fontes SVG: `*.svg` na mesma pasta. Lema no destaque: "Fuja do King. Domine a mesa." (igual a apps/web/src/ui/Home.tsx linha 372). Sem rosto de pessoa, sem promessa de funcionalidade.
