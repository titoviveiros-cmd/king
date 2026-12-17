# KING 0.3.0: ROYAL EDITION. Plano compartilhado das frentes (14/12/2026)

Base: branch `royal/0.3.0` @ 597e890 (= d7c11b8, web em produção, + 681bec6, servidor em produção).
Evidências e relatórios: `C:\Users\titov\Documents\CONTINGENCIA-PROJETOS\16-king-royal-030\`.
Referência visual: a imagem promocional do titular, descrita no §1.

## 0. GUARDAS OBRIGATÓRIAS (valem para TODA frente; violar = reprovar)
NÃO modificar:
- regras ou pontuação do KING; o motor do jogo (`packages/engine`, só leitura);
- a economia de XP e níveis: tabelas, fórmulas, `politicaDeXp`, `regra3`, `calcularXp`, níveis de desbloqueio já existentes;
- a segurança do multiplayer: o servidor é a autoridade; o cliente só exibe o estado autorizado;
- contas, conquistas e itens já existentes: nenhum ID removido ou renomeado, nada revogado;
- os critérios oficiais de classificação, progressão e desempate dos torneios;
- a versão 0.2.7 em produção, a faixa Alpha e os testadores.

Proibido:
- push, merge em main, deploy, publicação, migration em produção, acesso ao banco de produção, reativar integração automática;
- trocar de branch em worktree alheio; stash; reset; commit em `royal/0.3.0` (só o integrador faz isso).

Outras regras:
- Nada de rosto de pessoa real e nada de dado inventado (jogadores, XP, posições).
- Telas vazias mostram estado vazio honesto. Em teste: dados sintéticos só em fixtures.
- Diferenciar sempre o XP da CONTA ("Valendo XP na conta", confirmado pelo servidor) do progresso LOCAL ("Neste aparelho").
- Orientação landscape preservada, legível em telas pequenas (mínimo 640×360 CSS px), sem aparência de cassino, sem excesso de efeitos.
  Respeitar `prefers-reduced-motion`. Desempenho: o bundle inicial não cresce mais de 15% (medir antes e depois); animações só em transform e opacity.
- Orçamento de bytes: CSS acima do teto de +15% sobre `d7c11b8` (hoje +19,50%) é EXCEÇÃO ACEITA pelo titular em 16/12/2026; JS+CSS segue dentro do limite (+5,86%). Nova alta de CSS exige nova decisão (ver `rodada-e\EXCECAO-CSS-ACEITA.md`).
- Testes existentes NÃO podem ser enfraquecidos. Teste que encode texto ou estrutura antiga pode ser atualizado só quando o comportamento
  protegido continua coberto (dizer qual e por quê no relatório).
- Migrations ou permissões novas: só arquivo novo em `supabase/migrations`, testado localmente (PGlite ou Postgres descartável). Nunca aplicar em produção.

## 1. Direção visual (da referência)
- Roxo profundo e violeta (fundos em gradiente radial, vinheta suave);
- dourado metálico (gradiente ouro claro → âmbar, borda e brilho discretos);
- coroa dourada com gema violeta como emblema;
- cartas brancas limpas, com naipes vermelho e preto;
- títulos em caixa alta, peso alto, com contorno ou sombra dourada;
- botões dourados com relevo;
- cartões de painel roxo-escuros com borda fina violeta ou dourada;
- avatares redondos com aro dourado;
- pódio e medalhas (ouro, prata, bronze).
- Fontes atuais do app: Gabarito e Nunito. Manter.

## 2. Frentes, donos e arquivos (evitar sobreposição)
| Frente | Branch / worktree | Escopo |
|---|---|---|
| F5 fundação visual (PRIMEIRO) | `royal/f5-visual` · `C:\Users\titov\Documents\king-royal-f5` | Tokens de tema (cores, gradientes, sombras, raios, tipografia, movimento) num arquivo de tema único e componentes base (botão, painel, aro de avatar, título, medalha, insígnia). Mesa e cartas refinadas. Home. Celebrações premium base. |
| F6 lojas (paralela à F5) | `royal/f6-lojas` · `C:\Users\titov\Documents\king-royal-f6` | Ícone 512 com os 4 naipes intercalados vermelho e preto (copas, espadas, ouros, paus) e coroa. Feature graphic 1024×500. Fontes SVG e PNG em `apps/web/recursos-nativos/play-store/royal/`. As capturas ficam para a integração. |
| F1 avatares | `royal/f1-avatares` (a partir da F5) | Coleção de personagens humanos estilizados, com profundidade e sombreamento em SVG, diversidade e sem pessoa real. Catálogo, seleção, perfil, mesa, ranking e chaves. Servidor e banco só se exigirem (validação de avatar_id), com testes. Avatares de animais intactos. |
| F2 torneios | `royal/f2-torneios` (a partir da F5) | Chave 16/32, individual e online: conexões entre fases, avatares e nomes, mesas em andamento, classificados e eliminados, "você", próxima partida, final diferenciada, campeão e top 4, consulta da chave durante a partida sem interrompê-la. Só estado autorizado pelo servidor; regras intactas. |
| F3+F4 progressão e ranking | `royal/f34-progresso-ranking` (a partir da F5) | Evolução (avatar e moldura, nível, XP, barra animada, quanto falta, próximas recompensas, vitrine, celebração), conta × aparelho. Ranking semanal, mensal e histórico com pódio, medalhas, avatares e destaque do próprio jogador, com privacidade preservada. |
| Integração | `royal/0.3.0` · `C:\Users\titov\Documents\king-royal-030` | Merge das frentes, suíte completa, visual antes × depois, 8 capturas reais, homologação local. |

## 3. Comandos
- Dependências: `npm ci --prefer-offline` na raiz do worktree.
- Web: `npm test --workspace apps/web` (vitest) · `npx tsc --noEmit -p apps/web` · `npm run build --workspace apps/web`.
- Servidor: `npm test --workspace apps/server`. Motor: `npm test --workspace packages/engine` (não pode mudar).
- Visual: Playwright em `C:\Users\titov\Documents\king-xp-definitivo\node_modules`. Use os scripts de
  `C:\Users\titov\Documents\CONTINGENCIA-PROJETOS\15-king-publicacao\loja-0.2.7\_scripts\` como modelo (servidor estático e rede externa bloqueada).
- Commits: mensagens em português, terminando com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## 4. Relatório de cada frente
Escrever em `C:\Users\titov\Documents\CONTINGENCIA-PROJETOS\16-king-royal-030\F<n>-RELATORIO.md`:
- commits;
- arquivos tocados;
- o que é real × o que ficou pendente;
- testes (contagens);
- capturas antes × depois em `evidencias\F<n>\`;
- riscos;
- decisões que dependem do titular.
