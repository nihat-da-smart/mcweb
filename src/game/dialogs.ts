// Dialogs (server/dialog: Dialog, CommonDialogData, ActionButton, the inputs, the bodies and the actions), read from the
// game's data (data/minecraft/dialog) or from a dialog written out in a command: what the dialog screen shows and what its
// buttons do.
import type { ClickAction } from '../ui/click';
import { parseClick } from '../ui/click';

/** StringTemplate: text with $(name) variables in it */
export class StringTemplate {
  private constructor(readonly segments: string[], readonly variables: string[]) {}
  /** StringTemplate.fromString (an error for a template without a variable, or with a bad one) */
  static parse(input: string): StringTemplate {
    const segments: string[] = [], variables: string[] = [];
    let start = 0, index = input.indexOf('$');
    while (index !== -1) {
      if (index !== input.length - 1 && input[index + 1] === '(') {
        segments.push(input.slice(start, index));
        const end = input.indexOf(')', index + 1);
        if (end === -1) throw new Error('Unterminated macro variable');
        const v = input.slice(index + 2, end);
        if (!StringTemplate.validName(v)) throw new Error("Invalid macro variable name '" + v + "'");
        variables.push(v); start = end + 1; index = input.indexOf('$', start);
      } else index = input.indexOf('$', index + 1);
    }
    if (start === 0) throw new Error('No variables in macro');
    if (start !== input.length) segments.push(input.slice(start));
    return new StringTemplate(segments, variables);
  }
  /** (Character.isLetterOrDigit or _) */
  static validName(v: string): boolean { return /^[\p{L}\p{Nd}_]*$/u.test(v); }
  substitute(args: string[]): string {
    let out = '';
    for (let i = 0; i < this.variables.length; i++) out += this.segments[i] + args[i];
    if (this.segments.length > this.variables.length) out += this.segments[this.segments.length - 1];
    return out;
  }
  /** ParsedTemplate.instantiate: each variable's value, or nothing */
  instantiate(values: Record<string, string>): string { return this.substitute(this.variables.map((k) => values[k] ?? '')); }
}

/** an Action of a dialog button: a click event as it is, a command made from a template, or a custom payload */
export type DialogAction = { kind: 'static'; click: ClickAction } | { kind: 'command'; template: StringTemplate } | { kind: 'custom'; id: string; additions?: Record<string, unknown> };
export interface DialogButton { label: unknown; tooltip?: unknown; width: number; action: DialogAction | null }
export type DialogBody = { kind: 'message'; contents: unknown; width: number } | { kind: 'item'; item: Record<string, unknown>; description: { contents: unknown; width: number } | null; decorations: boolean; tooltip: boolean; width: number; height: number };
export type DialogInput = { key: string } & (
  | { kind: 'text'; width: number; label: unknown; labelVisible: boolean; initial: string; maxLength: number; multiline: { maxLines?: number; height?: number } | null }
  | { kind: 'boolean'; label: unknown; initial: boolean; onTrue: string; onFalse: string }
  | { kind: 'single_option'; width: number; options: { id: string; display?: unknown; initial: boolean }[]; label: unknown; labelVisible: boolean }
  | { kind: 'number_range'; width: number; label: unknown; labelFormat: string; start: number; end: number; initial?: number; step?: number }
);
export interface Dialog {
  type: 'notice' | 'confirmation' | 'multi_action' | 'server_links' | 'dialog_list';
  title: unknown; externalTitle: unknown | null; canCloseWithEscape: boolean; pause: boolean; afterAction: 'close' | 'none' | 'wait_for_response';
  body: DialogBody[]; inputs: DialogInput[];
  /** the buttons along the bottom (notice: one; confirmation: yes and no) */
  main: DialogButton[];
  /** the buttons in columns in the body (multi_action, dialog_list), and the one at the bottom */
  list: DialogButton[]; exit: DialogButton | null; columns: number;
  /** what Escape does: the notice's action, the confirmation's no, the exit action */
  onCancel: DialogAction | null;
}
/** what a dialog's id or a tag of them comes to (the registry: the game's data) */
export interface DialogSource {
  byId(id: string): unknown | undefined; tag(id: string): string[]; tr(key: string): string;
  /** DialogConnectionAccess.serverLinks: the server's links (a label component and the address) */
  serverLinks?(): { label: unknown; url: string }[];
}

const ns = (id: string) => (id.includes(':') ? id : 'minecraft:' + id);
const bool = (v: unknown, d: boolean) => (v === undefined ? d : v === true || v === 1 || v === 'true');
const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const fail = (m: string): never => { throw new Error(m); };
/** Dialog.WIDTH_CODEC: 1 to 1024 */
const width = (v: unknown, d: number) => { const w = num(v, d); if (w < 1 || w > 1024 || !Number.isInteger(w)) fail('Width out of range: ' + w); return w; };
/** ExtraCodecs.POSITIVE_INT */
const positive = (v: unknown, d: number) => { const n = num(v, d); if (n <= 0 || !Number.isInteger(n)) fail('Value must be positive: ' + n); return n; };

function action(v: unknown): DialogAction | null {
  if (v === undefined) return null;
  if (!v || typeof v !== 'object') return fail('Not an action');
  const o = v as Record<string, unknown>, type = String(o.type ?? '').replace(/^minecraft:/, '');
  if (type === 'dynamic/run_command') return { kind: 'command', template: StringTemplate.parse(String(o.template ?? '')) };
  if (type === 'dynamic/custom') return { kind: 'custom', id: ns(String(o.id ?? fail('Missing id'))), additions: o.additions && typeof o.additions === 'object' ? (o.additions as Record<string, unknown>) : undefined };
  const click = parseClick({ ...o, action: type });
  return click ? { kind: 'static', click } : fail('Unknown action type: ' + type);
}
function button(v: unknown, defWidth = 150): DialogButton {
  if (!v || typeof v !== 'object') return fail('Not a button');
  const o = v as Record<string, unknown>;
  if (o.label === undefined) fail('Missing label');
  return { label: o.label, tooltip: o.tooltip, width: width(o.width, defWidth), action: action(o.action) };
}
function body(v: unknown): DialogBody {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return fail('Not a dialog body');
  const o = v as Record<string, unknown>, type = String(o.type ?? '').replace(/^minecraft:/, '');
  if (type === 'plain_message') return { kind: 'message', contents: o.contents ?? fail('Missing contents'), width: width(o.width, 200) };
  if (type === 'item') {
    const d = o.description;
    // (PlainMessage.CODEC: a plain message, or just its contents)
    const desc = d === undefined ? null : d && typeof d === 'object' && !Array.isArray(d) && 'contents' in (d as object) ? { contents: (d as Record<string, unknown>).contents, width: width((d as Record<string, unknown>).width, 200) } : { contents: d, width: 200 };
    const it = o.item; if (!it || typeof it !== 'object') fail('Missing item');
    const side = (x: unknown) => { const n = num(x, 16); if (n < 1 || n > 256) fail('Size out of range'); return n; };
    return { kind: 'item', item: it as Record<string, unknown>, description: desc, decorations: bool(o.show_decorations, true), tooltip: bool(o.show_tooltip, true), width: side(o.width), height: side(o.height) };
  }
  return fail('Unknown dialog body type: ' + type);
}
function input(v: unknown): DialogInput {
  if (!v || typeof v !== 'object') return fail('Not an input');
  const o = v as Record<string, unknown>, type = String(o.type ?? '').replace(/^minecraft:/, ''), key = String(o.key ?? fail('Missing key'));
  if (!StringTemplate.validName(key)) fail(key + ' is not a valid input name');
  if (o.label === undefined && type !== 'single_option') fail('Missing label');
  switch (type) {
    case 'text': {
      const max = positive(o.max_length, 32), initial = String(o.initial ?? '');
      if (initial.length > max) fail('Default text length exceeds allowed size');
      const m = o.multiline && typeof o.multiline === 'object' ? (o.multiline as Record<string, unknown>) : null;
      return { key, kind: 'text', width: width(o.width, 200), label: o.label, labelVisible: bool(o.label_visible, true), initial, maxLength: max, multiline: m ? { maxLines: m.max_lines === undefined ? undefined : positive(m.max_lines, 1), height: m.height === undefined ? undefined : Math.min(512, Math.max(1, num(m.height, 1))) } : null };
    }
    case 'boolean': return { key, kind: 'boolean', label: o.label, initial: bool(o.initial, false), onTrue: String(o.on_true ?? 'true'), onFalse: String(o.on_false ?? 'false') };
    case 'single_option': {
      if (o.label === undefined) fail('Missing label');
      const list = Array.isArray(o.options) ? o.options : fail('Missing options');
      const options = list.map((e) => (typeof e === 'string' ? { id: e, initial: false } : e && typeof e === 'object' ? { id: String((e as Record<string, unknown>).id ?? fail('Missing id')), display: (e as Record<string, unknown>).display, initial: bool((e as Record<string, unknown>).initial, false) } : fail('Bad option')));
      if (!options.length) fail('List must have contents');
      if (options.filter((e) => e.initial).length > 1) fail('Multiple initial values');
      return { key, kind: 'single_option', width: width(o.width, 200), options, label: o.label, labelVisible: bool(o.label_visible, true) };
    }
    case 'number_range': {
      const start = num(o.start, NaN), end = num(o.end, NaN);
      if (!Number.isFinite(start) || !Number.isFinite(end)) fail('Missing start or end');
      const initial = o.initial === undefined ? undefined : num(o.initial, NaN), step = o.step === undefined ? undefined : num(o.step, NaN);
      if (initial !== undefined && (initial < Math.min(start, end) || initial > Math.max(start, end))) fail('Initial value ' + initial + ' is outside of range');
      if (step !== undefined && !(step > 0)) fail('Value must be positive: ' + step);
      return { key, kind: 'number_range', width: width(o.width, 200), label: o.label, labelFormat: String(o.label_format ?? 'options.generic_value'), start, end, initial, step };
    }
  }
  return fail('Unknown input type: ' + type);
}
/** Dialog.DIRECT_CODEC: a dialog written out (or the id of one in the game's data); an error says what is wrong */
export function parseDialog(v: unknown, src: DialogSource, depth = 0): Dialog {
  if (depth > 8) fail('Too deep');
  if (typeof v === 'string') { const d = src.byId(ns(v)); return d === undefined ? fail('Unknown dialog: ' + v) : parseDialog(d, src, depth + 1); }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return fail('Not a dialog');
  const o = v as Record<string, unknown>, type = String(o.type ?? '').replace(/^minecraft:/, '');
  if (o.title === undefined) fail('Missing title');
  const after = String(o.after_action ?? 'close');
  if (after !== 'close' && after !== 'none' && after !== 'wait_for_response') fail('Unknown after_action: ' + after);
  const pause = bool(o.pause, true);
  // (CommonDialogData: a dialog that pauses the game must let it go on after an action)
  if (pause && after === 'none') fail('Dialogs that pause the game must use after_action values that unpause it after user action!');
  const bodies = o.body === undefined ? [] : Array.isArray(o.body) ? o.body.map(body) : [body(o.body)];
  const d: Dialog = {
    type: 'notice', title: o.title, externalTitle: o.external_title ?? null, canCloseWithEscape: bool(o.can_close_with_escape, true), pause, afterAction: after as Dialog['afterAction'],
    body: bodies, inputs: Array.isArray(o.inputs) ? o.inputs.map(input) : [], main: [], list: [], exit: null, columns: 2, onCancel: null,
  };
  const exit = () => (o.exit_action === undefined ? null : button(o.exit_action));
  switch (type) {
    case 'notice': {
      // (NoticeDialog.DEFAULT_ACTION: OK, doing nothing more)
      const b = o.action === undefined ? { label: { translate: 'gui.ok' }, width: 150, action: null } : button(o.action);
      d.type = 'notice'; d.main = [b]; d.onCancel = b.action; break;
    }
    case 'confirmation': {
      const yes = button(o.yes ?? fail('Missing yes')), no = button(o.no ?? fail('Missing no'));
      d.type = 'confirmation'; d.main = [yes, no]; d.onCancel = no.action; break;
    }
    case 'multi_action': {
      const list = Array.isArray(o.actions) ? o.actions.map((b) => button(b)) : fail('Missing actions');
      if (!list.length) fail('List must have contents');
      d.type = 'multi_action'; d.list = list; d.exit = exit(); d.columns = positive(o.columns, 2); d.onCancel = d.exit?.action ?? null; break;
    }
    case 'server_links': {
      // ServerLinksDialogScreen.createListActions: a button for each of the server's links, which opens its address
      const bw = width(o.button_width, 150);
      d.type = 'server_links'; d.exit = exit(); d.columns = positive(o.columns, 2); d.onCancel = d.exit?.action ?? null;
      d.list = (src.serverLinks?.() ?? []).map((l) => ({ label: l.label, width: bw, action: { kind: 'static', click: { action: 'open_url', url: l.url } } }));
      break;
    }
    case 'dialog_list': {
      // (Dialog.LIST_CODEC: a tag of dialogs, a list of them, or one; each button opens one, titled with its external title)
      const bw = width(o.button_width, 150), ds = o.dialogs;
      const entries: unknown[] = typeof ds === 'string' && ds.startsWith('#') ? src.tag(ns(ds.slice(1))).map(ns) : Array.isArray(ds) ? ds : ds !== undefined ? [ds] : fail('Missing dialogs');
      d.type = 'dialog_list';
      d.list = entries.map((e) => { const sub = parseDialog(e, src, depth + 1); return { label: sub.externalTitle ?? sub.title, width: bw, action: { kind: 'static', click: { action: 'show_dialog', dialog: e } } }; });
      d.exit = exit(); d.columns = positive(o.columns, 2); d.onCancel = d.exit?.action ?? null; break;
    }
    default: fail('Unknown dialog type: ' + type);
  }
  return d;
}
