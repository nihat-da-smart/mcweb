// Text components (Component, ComponentUtils.updateForEntity) as the port writes text: a string, a list, or an object
// with text, translate (and with), score, selector or keybind, a style (colour, bold, italic, underlined, struck through,
// obfuscated, a hover text) and extra parts that take on its style. Read from SNBT or JSON; drawn as formatted text.
import type { Source } from './source';
import { findEntities } from './selector';
import { StringReader } from '../brigadier';
import { withHover } from '../../ui/hover';
import { withClick, parseClick, isClickMark } from '../../ui/click';
import { isHoverMark } from '../../ui/hover';
import { fontMark, isFontMark, normFont, DEFAULT_FONT, FONT_MARK } from '../../ui/fonts';
import { keyDisplay } from '../../engine/keys';
import type { Selector } from './selector';
import type { Ent } from './ents';

/** a team colour's (ChatFormatting's) code */
export const TEAM_CODES: Record<string, string> = { black: '0', dark_blue: '1', dark_green: '2', dark_aqua: '3', dark_red: '4', dark_purple: '5', gold: '6', gray: '7', dark_gray: '8', blue: '9', green: 'a', aqua: 'b', red: 'c', light_purple: 'd', yellow: 'e', white: 'f' };
interface Style { color?: string; bold?: boolean; italic?: boolean; underlined?: boolean; strikethrough?: boolean; obfuscated?: boolean; hover?: string; font?: string }
/**
 * the formatting codes for a style, from the plain default: a colour (or a reset), the font (a colour leaves the font as
 * it was, so with a colour the default font is named too), the styles
 */
function codes(s: Style): string {
  let out = s.color ? (s.color.startsWith('#') ? '§#' + s.color.slice(1) : '§' + (TEAM_CODES[s.color] ?? 'f')) : '§r';
  if (s.font && s.font !== DEFAULT_FONT) out += fontMark(s.font); else if (s.color) out += fontMark(DEFAULT_FONT);
  if (s.obfuscated) out += '§k'; if (s.bold) out += '§l'; if (s.strikethrough) out += '§m'; if (s.underlined) out += '§n'; if (s.italic) out += '§o';
  return out;
}
/** Style codecs: what an object's own style changes */
function styleOf(o: Record<string, unknown>, parent: Style): Style {
  const s: Style = { ...parent }, b = (v: unknown) => v === true || v === 1 || v === 'true';
  if (typeof o.color === 'string') { const c = o.color.toLowerCase(); if (c in TEAM_CODES || /^#[0-9a-f]{6}$/.test(c)) s.color = c; else if (c === 'reset') delete s.color; }
  for (const k of ['bold', 'italic', 'underlined', 'strikethrough', 'obfuscated'] as const) if (k in o) s[k] = b(o[k]);
  // (Style.font: a font's id; FontDescription's other kinds, a sprite or a player's head, are not fonts)
  if (typeof o.font === 'string' && /^([a-z0-9_.-]+:)?[a-z0-9_./-]+$/i.test(o.font)) s.font = normFont(o.font);
  return s;
}
export interface TextContext {
  source: Source | null; tr: (key: string, ...a: (string | number)[]) => string;
  /** ResolutionContext.defaultScoreboardEntity: whose score * names (the source's entity unless overridden) */
  scoreEntity?: Ent | null;
}
/**
 * the codes of formatted text down to what changes the style: a run of codes that leaves the style as it was goes, and one
 * that only adds styles keeps just those (so plain text stays plain); the marks of hover text stay where they are
 */
export function compactCodes(s: string): string {
  let out = '', color = '', flags = '', font = 0, i = 0;
  while (i < s.length) {
    if (s[i] !== '\u00a7' || i + 1 >= s.length) { out += s[i++]; continue; }
    const raw = s.charCodeAt(i + 1);
    if (isHoverMark(raw) || isClickMark(raw)) { out += s.slice(i, i + 2); i += 2; continue; }
    // a run of codes: the colour, styles and font it leaves (a reset ends the font, a colour does not)
    let c = color, f = flags, fo = font;
    while (i + 1 < s.length && s[i] === '\u00a7') {
      const r2 = s.charCodeAt(i + 1); if (isHoverMark(r2) || isClickMark(r2)) break;
      if (isFontMark(r2)) { fo = r2 - FONT_MARK; i += 2; continue; }
      const k = s[i + 1].toLowerCase();
      if (k === '#') { c = '#' + s.slice(i + 2, i + 8); f = ''; i += 8; continue; }
      if (k === 'r') { c = ''; f = ''; fo = 0; } else if ('0123456789abcdef'.includes(k)) { c = k; f = ''; } else if ('klmno'.includes(k) && !f.includes(k)) f = [...f + k].sort().join('');
      i += 2;
    }
    if (c === color && f === flags && fo === font) continue;
    let reset = false;
    if (c === color && [...flags].every((x) => f.includes(x))) out += [...f].filter((x) => !flags.includes(x)).map((x) => '\u00a7' + x).join('');
    else { out += (c ? '\u00a7' + c : '\u00a7r') + [...f].map((x) => '\u00a7' + x).join(''); reset = !c; }
    if (fo !== (reset ? 0 : font)) out += '\u00a7' + String.fromCharCode(FONT_MARK + fo);
    color = c; flags = f; font = fo;
  }
  return out;
}
/** ComponentUtils.updateForEntity and the text it comes to, each part in its style */
export function renderText(v: unknown, ctx: TextContext): string { return compactCodes(render(v, ctx)); }
function render(v: unknown, ctx: TextContext, parent: Style = {}, depth = 0): string {
  if (depth > 32) return '';
  if (v === null || v === undefined) return '';
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return codes(parent) + String(v);
  if (Array.isArray(v)) {
    // (ComponentSerialization: a list is its first part with the rest after its own siblings, so they take on its style,
    // its click and its hover)
    if (!v.length) return '';
    const [first, ...rest] = v;
    if (!rest.length) return render(first, ctx, parent, depth + 1);
    const head = first && typeof first === 'object' && !Array.isArray(first) ? (first as Record<string, unknown>) : { text: Array.isArray(first) ? '' : String(first ?? '') };
    if (Array.isArray(first)) return render({ text: '', extra: [first, ...rest] }, ctx, parent, depth + 1);
    return render({ ...head, extra: [...(Array.isArray(head.extra) ? head.extra : []), ...rest] }, ctx, parent, depth + 1);
  }
  const o = v as Record<string, unknown>, st = styleOf(o, parent);
  let body = '';
  if ('text' in o) body = codes(st) + String(o.text ?? '');
  else if (typeof o.translate === 'string') {
    const args = (Array.isArray(o.with) ? o.with : []).map((a) => render(a, ctx, st, depth + 1) + codes(st));
    let t = ctx.tr(o.translate, ...args);
    if (t === o.translate && typeof o.fallback === 'string') { let i = 0; t = o.fallback.replace(/%(?:(\d+)\$)?([s%])/g, (_m, pos: string | undefined, k: string) => (k === '%' ? '%' : args[pos ? Number(pos) - 1 : i++] ?? '')); }
    body = codes(st) + t;
  } else if (o.score && typeof o.score === 'object') {
    // ScoreContents: the holder's score (* is whoever runs it), empty when there is none
    const sc = o.score as { name?: string; objective?: string }, src = ctx.source;
    let name = String(sc.name ?? '');
    const who = ctx.scoreEntity !== undefined ? ctx.scoreEntity : src?.entity ?? null;
    if (src && name === '*') name = who ? (who.isPlayer ? src.game.playerName : who.uuid) : '';
    else if (src && name.startsWith('@')) { const sel = parseSel(name, src); const e = sel ? findEntities(sel, src)[0] : undefined; name = e ? (e.isPlayer ? src.game.playerName : e.uuid) : ''; }
    const val = src ? src.game.scoreboard.get(name, String(sc.objective ?? ''))?.value : undefined;
    body = codes(st) + (val !== undefined ? String(val) : '');
  } else if (typeof o.selector === 'string') {
    // SelectorContents: the names of what it finds, apart by the separator (", " in grey by default)
    const src = ctx.source, sel = src ? parseSel(o.selector, src) : null, found = sel && src ? findEntities(sel, src) : [];
    const sep = o.separator !== undefined ? render(o.separator, ctx, st, depth + 1) : '§7, ';
    body = found.map((e) => codes(st) + e.display()).join(sep);
  } else if (typeof o.keybind === 'string') body = codes(st) + keyDisplay(o.keybind, ctx.tr);
  if (Array.isArray(o.extra)) body += o.extra.map((x) => render(x, ctx, st, depth + 1)).join('');
  // HoverEvent.ShowText: the text shows its own text when pointed at in the chat
  const hv = o.hover_event ?? o.hoverEvent;
  if (hv && typeof hv === 'object' && (hv as { action?: string }).action === 'show_text') {
    const h = hv as { value?: unknown; contents?: unknown }, tip = compactCodes(render(h.value ?? h.contents, ctx, {}, depth + 1));
    body = withHover('text:' + tip, tip, body);
  }
  // ClickEvent: what clicking the text in the chat, a book or a dialog does
  const ck = parseClick(o.click_event ?? o.clickEvent);
  if (ck) body = withClick(ck, body);
  return body;
}
function parseSel(text: string, src: Source): Selector | null {
  try { const { parseSelector } = selectorParser; return parseSelector(new StringReader(text, 0, src.game.uiAssets.tr.bind(src.game.uiAssets)), src); } catch { return null; }
}
/** set by the command engine: how a selector in a component is read */
export const selectorParser: { parseSelector: (r: StringReader, src: Source) => Selector } = { parseSelector: () => { throw new Error('no selector parser'); } };
/** a style (a style argument, a team colour) as the codes that start it */
export function styleCodes(style: unknown): string { return style && typeof style === 'object' ? codes(styleOf(style as Record<string, unknown>, {})) : ''; }
/**
 * NumberFormat.format: a score as its objective or its own number format shows it (blank, a fixed text, or the number in a
 * style), else in the default style of where it is shown (StyledFormat.SIDEBAR_DEFAULT red, PLAYER_LIST_DEFAULT yellow)
 */
export function formatScore(value: number, own: unknown, objective: unknown, fallback: string): string {
  const f = (own ?? objective) as { type?: string; text?: string; style?: unknown } | undefined;
  if (!f) return fallback + value;
  if (f.type === 'blank') return '';
  if (f.type === 'fixed') return f.text ?? '';
  return styleCodes(f.style) + value;
}
/** PlayerTeam.formatNameForTeam: the team's prefix, the name and its suffix, in the team's colour (each part keeps its own) */
export function teamName(team: { color: string; prefix: string; suffix: string } | undefined, name: string): string {
  if (!team) return name;
  const c = TEAM_CODES[team.color], col = c ? '\u00a7' + c : '\u00a7r', part = (s: string) => (c ? s.replace(/\u00a7r/g, '\u00a7r' + col) : s);
  return compactCodes((c ? col : '') + part(team.prefix) + col + part(name) + col + part(team.suffix));
}
/** the text of a component without its formatting (a plain name) */
export function plainOf(v: unknown, ctx: TextContext): string { return renderText(v, ctx).replace(/§#[0-9a-fA-F]{6}|§./g, ''); }
