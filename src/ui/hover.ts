// HoverEvent.ShowText in formatted text: a section sign and a private use character mark where a part with a tooltip
// begins (each tooltip has its own character, kept by a key so that the same text always gets the same one) and the
// section sign and U+E000 where it ends. Gfx draws the marks as nothing; the open chat shows the tooltip of the part
// under the pointer (ChatComponent with HoveredTextEffects.TOOLTIP_AND_CURSOR).
import { FORMAT_COLORS, type Gfx } from './gfx';
import { isFontMark } from './fonts';

const END = 0xe000, MAX = 0xeff, tips = new Map<number, string>(), ids = new Map<string, number>();
let next = 1;
/** a tooltip mark's character (U+E000 to U+EEFF; the fonts' marks follow) */
export const isHoverMark = (code: number) => code >= END && code <= END + MAX;
/** `text` with the tooltip `tip` (lines apart by \n, with formatting codes) when it is pointed at; `key` names the tooltip */
export function withHover(key: string, tip: string, text: string): string {
  let id = ids.get(key);
  if (id === undefined) { id = next; next = next >= MAX ? 1 : next + 1; ids.set(key, id); }
  tips.set(id, tip);
  return '§' + String.fromCharCode(END + id) + text + '§' + String.fromCharCode(END);
}
/** the tooltip of the part of a formatted line under x (measured as Gfx.formatted draws it), if it has one */
export function hoverAtX(g: Gfx, s: string, x: number): string | null {
  if (x < 0) return null;
  let at = 0, bold = false, hover = 0, font = g.a.font;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '§' && i + 1 < s.length) {
      const raw = s.charCodeAt(++i), c = s[i].toLowerCase();
      if (isHoverMark(raw)) hover = raw - END;
      else if (isFontMark(raw)) font = g.a.fonts.ofMark(raw);
      else if (c === '#') { i += 6; bold = false; } else if (c === 'l') bold = true; else if (c === 'r') { bold = false; font = g.a.font; } else if (FORMAT_COLORS[c] !== undefined) bold = false;
      continue;
    }
    const cp = s.codePointAt(i)!, ch = String.fromCodePoint(cp); if (cp > 0xffff) i++;
    const w = font.advance(ch) + (bold ? 1 : 0);
    if (x < at + w) return hover ? tips.get(hover) ?? null : null;
    at += w;
  }
  return null;
}
/**
 * Font.split for a tooltip: lines at most `width` wide, broken at spaces and at \n, each line going on in the colour and
 * styles the one before ended with
 */
export function splitStyled(g: Gfx, text: string, width: number): string[] {
  const out: string[] = []; let carry = '';
  for (const line of g.wrap(text, width)) {
    const full = carry + line; out.push(full);
    // the formatting in force at the end of the line: the last colour (or reset) and the styles after it
    // (and the font, which a colour leaves as it is)
    let font = '';
    for (const m of full.matchAll(/§(#[0-9a-fA-F]{6}|.)/g)) {
      const c = m[1].toLowerCase();
      if (isFontMark(m[1].charCodeAt(0))) font = m[0];
      else if (c.startsWith('#') || FORMAT_COLORS[c] !== undefined) carry = m[0]; else if (c === 'r') { carry = ''; font = ''; } else if ('lonmk'.includes(c)) carry += m[0];
    }
    carry += font;
  }
  return out;
}
