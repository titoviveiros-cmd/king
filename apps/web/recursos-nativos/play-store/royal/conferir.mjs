import fs from 'node:fs';
const nomes={0:'cinza',2:'RGB',3:'indexado',4:'cinza+alfa',6:'RGBA'};
let md='# CONTROLE F6: identidade das lojas (KING 0.3.0 Royal Edition)\n\nGerado por `gerar.mjs` (render Playwright/Chromium, fontes Gabarito 900/800 e Nunito do @fontsource do app) e conferido por `conferir.mjs` (IHDR).\n\n| Arquivo | Dimensões | Tipo de cor (byte 25) | Bytes | Regra |\n|---|---|---|---|---|\n';
for(const f of fs.readdirSync('.').filter(f=>f.endsWith('.png')).sort()){
 const b=fs.readFileSync(f),w=b.readUInt32BE(16),h=b.readUInt32BE(20),t=b[25],n=b.length;
 const ico=f.includes('icone');
 const ok=ico?(w===512&&h===512&&t===6&&n<=1048576):(w===1024&&h===500&&t===2&&n<=15728640);
 md+=`| ${f} | ${w}x${h} | ${t} (${nomes[t]}) | ${n} | ${ico?'512x512, RGBA, <=1 MB':'1024x500, RGB sem alfa, <=15 MB'}: ${ok?'OK':'FALHOU'} |\n`;
 console.log(f,w,h,t,n,ok?'OK':'FALHOU');
}
md+='\nFontes SVG: `*.svg` na mesma pasta. Lema no destaque: "Fuja do King. Domine a mesa." (igual a apps/web/src/ui/Home.tsx linha 372). Sem rosto de pessoa, sem promessa de funcionalidade.\n';
fs.writeFileSync('CONTROLE.md',md);
