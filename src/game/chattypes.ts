// The chat types (the chat_type registry, the game's own with the data packs' laid over them): how each kind of message
// is put to the chat, by a translation key, the parameters it is given (the sender, the target, the content) and a style.
import { styleCodes } from './cmd/text';

interface ChatTypeHolder { survival: { gameData: unknown }; uiAssets: { tr(k: string, ...a: (string | number)[]): string } }
/** ChatTypeDecoration.decorate: a message as its chat type puts it (`type` without its namespace for the game's) */
export function decorateChat(g: ChatTypeHolder, type: string, sender: string, content: string, target = ''): string {
  const all = (g.survival.gameData as { chatTypes?: Record<string, { chat?: { translation_key?: string; parameters?: string[]; style?: unknown } }> }).chatTypes ?? {};
  const d = (all[type] ?? all[type.replace(/^minecraft:/, '')])?.chat;
  if (!d?.translation_key) return g.uiAssets.tr('chat.type.text', sender, content);
  const args = (d.parameters ?? []).map((p) => (p === 'sender' ? sender : p === 'target' ? target : content));
  return styleCodes(d.style) + g.uiAssets.tr(d.translation_key, ...args);
}
