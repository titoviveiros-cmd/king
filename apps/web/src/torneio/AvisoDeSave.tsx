// O AVISO DE SAVE QUE FALHOU, no meio da partida do mini-torneio (30/11/2026).
//
// O salvamento acontece a cada jogada. Se o aparelho para de aceitar a gravação (sem espaço, armazenamento
// bloqueado), a partida segue, mas a retomada fica velha ou inexistente: a pessoa tem de saber. O aviso
// aparece UMA vez por falha (não a cada jogada), não bloqueia a mesa e sai sozinho se o salvamento
// voltar a funcionar. É uma faixa fina no topo; a escolha de sair vem no "Sair da partida?".
import { sfxTap } from "../audio/sounds.js";

export const AVISO_DE_SAVE_AUTOMATICO_FALHOU =
  "Não foi possível salvar o mini-torneio. Se o app fechar, ele pode ser perdido.";

export function AvisoDeSave({ onEntendi }: { onEntendi: () => void }) {
  return (
    <div className="tn-save-aviso" role="status" data-testid="aviso-de-save">
      <span>{AVISO_DE_SAVE_AUTOMATICO_FALHOU}</span>
      <button className="btn ghost" onClick={() => { sfxTap(); onEntendi(); }}>Entendi</button>
    </div>
  );
}
