// ClickEvent in formatted text: like the tooltips of hover.ts, a section sign and a private use character mark where a part
// with a click event begins (each event has its own character, U+F001 on, kept by a key) and a section sign and U+F000
// where it ends. Gfx draws the marks as nothing; the open chat, books and dialogs run the event of the part clicked.
import { FORMAT_COLORS, type Gfx } from './gfx';
import { isFontMark } from './fonts';

/** ClickEvent: open_url, run_command, suggest_command, change_page, copy_to_clipboard, show_dialog or custom */
export interface ClickAction { action: string; url?: string; command?: string; page?: number; value?: string; dialog?: unknown; id?: string; payload?: unknown }
const END = 0xf000, MAX = 0x8ff, events = new Map<number, ClickAction>(), ids = new Map<string, number>();
let next = 1;
/** a click mark's character (for code that keeps the marks as they are) */
export const isClickMark = (code: number) => code >= END && code <= END + MAX;
/** `text` with the event `ev` when clicked */
export function withClick(ev: ClickAction, text: string): string {
  const key = JSON.stringify(ev);
  let id = ids.get(key);
  if (id === undefined) { id = next; next = next >= MAX ? 1 : next + 1; ids.set(key, id); }
  events.set(id, ev);
  return '§' + String.fromCharCode(END + id) + text + '§' + String.fromCharCode(END);
}
/**
 * ClickEvent.CODEC (and the older clickEvent with its value): what a component's click event does, null when it is not one
 * the game knows
 */
export function parseClick(v: unknown): ClickAction | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>, action = typeof o.action === 'string' ? o.action : '', val = o.value;
  const s = (k: string) => (typeof o[k] === 'string' ? (o[k] as string) : typeof val === 'string' ? val : undefined);
  switch (action) {
    case 'open_url': { const url = s('url'); return url ? { action, url } : null; }
    case 'run_command': case 'suggest_command': { const command = s('command'); return command !== undefined ? { action, command } : null; }
    case 'copy_to_clipboard': { const value = s('value'); return value !== undefined ? { action, value } : null; }
    case 'change_page': { const p = Number(o.page ?? val); return Number.isFinite(p) ? { action, page: Math.trunc(p) } : null; }
    case 'show_dialog': return o.dialog !== undefined ? { action, dialog: o.dialog } : null;
    case 'custom': return typeof o.id === 'string' ? { action, id: o.id, payload: o.payload } : null;
  }
  return null;
}
/** the click event of the part of a formatted line under x (measured as Gfx.formatted draws it), if it has one */
export function clickAtX(g: Gfx, s: string, x: number): ClickAction | null {
  if (x < 0) return null;
  let at = 0, bold = false, click = 0, font = g.a.font;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '§' && i + 1 < s.length) {
      const raw = s.charCodeAt(++i), c = s[i].toLowerCase();
      if (isClickMark(raw)) click = raw - END;
      else if (isFontMark(raw)) font = g.a.fonts.ofMark(raw);
      else if (c === '#') { i += 6; bold = false; } else if (c === 'l') bold = true; else if (c === 'r') { bold = false; font = g.a.font; } else if (FORMAT_COLORS[c] !== undefined) bold = false;
      continue;
    }
    const cp = s.codePointAt(i)!, ch = String.fromCodePoint(cp); if (cp > 0xffff) i++;
    const w = font.advance(ch) + (bold ? 1 : 0);
    if (x < at + w) return click ? events.get(click) ?? null : null;
    at += w;
  }
  return null;
}
