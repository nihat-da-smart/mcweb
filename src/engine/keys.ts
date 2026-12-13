// Key bindings: port of KeyMapping, ToggleKeyMapping and the key table of InputConstants.
// The game binds physical keys (scancodes); the browser's KeyboardEvent.code names the same physical keys. Keys are
// identified by the names the game saves in options.txt ("key.keyboard.w", "key.mouse.left", "key.keyboard.unknown").

export const UNKNOWN = 'key.keyboard.unknown';
const NAMED: Record<string, string> = {
  Space: 'space', Tab: 'tab', Enter: 'enter', Escape: 'escape', Backspace: 'backspace', Delete: 'delete', Insert: 'insert', Home: 'home', End: 'end',
  PageUp: 'page.up', PageDown: 'page.down', ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
  ShiftLeft: 'left.shift', ShiftRight: 'right.shift', ControlLeft: 'left.control', ControlRight: 'right.control', AltLeft: 'left.alt', AltRight: 'right.alt',
  MetaLeft: 'left.win', MetaRight: 'right.win', OSLeft: 'left.win', OSRight: 'right.win', ContextMenu: 'menu',
  Minus: 'minus', Equal: 'equal', BracketLeft: 'left.bracket', BracketRight: 'right.bracket', Backslash: 'backslash', Semicolon: 'semicolon', Quote: 'apostrophe',
  Backquote: 'grave.accent', Comma: 'comma', Period: 'period', Slash: 'slash', IntlBackslash: 'world.1', IntlHash: 'world.2',
  CapsLock: 'caps.lock', NumLock: 'num.lock', ScrollLock: 'scroll.lock', Pause: 'pause', PrintScreen: 'print.screen',
  NumpadDivide: 'keypad.divide', NumpadMultiply: 'keypad.multiply', NumpadSubtract: 'keypad.subtract', NumpadAdd: 'keypad.add', NumpadEnter: 'keypad.enter',
  NumpadDecimal: 'keypad.period', NumpadEqual: 'keypad.equal', NumpadComma: 'keypad.comma',
};
/** the game's name for a KeyboardEvent.code */
export function keyName(code: string): string {
  if (code.length === 4 && code.startsWith('Key')) return 'key.keyboard.' + code[3].toLowerCase();
  if (code.length === 6 && code.startsWith('Digit')) return 'key.keyboard.' + code[5];
  if (/^F\d\d?$/.test(code)) return 'key.keyboard.' + code.toLowerCase();
  if (/^Numpad\d$/.test(code)) return 'key.keyboard.keypad.' + code[6];
  const n = NAMED[code];
  return n ? 'key.keyboard.' + n : code ? 'key.keyboard.' + code.toLowerCase() : UNKNOWN;
}
/** the game's name for a MouseEvent.button: the game counts 1 left, 2 middle, 3 right, then the extra buttons */
export function mouseName(button: number): string { return button === 0 ? 'key.mouse.left' : button === 1 ? 'key.mouse.middle' : button === 2 ? 'key.mouse.right' : 'key.mouse.' + (button + 1); }
export const isMouse = (key: string) => key.startsWith('key.mouse');
/** InputConstants.Key.getNumericKeyValue: the digit of a number row or keypad key, else -1 */
export function numericValue(key: string): number { const m = /^key\.keyboard\.(?:keypad\.)?(\d)$/.exec(key); return m ? +m[1] : -1; }

export type Category = 'movement' | 'misc' | 'multiplayer' | 'gameplay' | 'inventory' | 'creative' | 'spectator' | 'debug';
/** KeyMapping.Category.SORT_ORDER */
export const CATEGORIES: Category[] = ['movement', 'misc', 'multiplayer', 'gameplay', 'inventory', 'creative', 'spectator', 'debug'];

export class KeyMapping {
  key: string; isDown = false; protected clickCount = 0;
  constructor(public readonly name: string, public readonly defaultKey: string, public readonly category: Category, public readonly order = 0) { this.key = defaultKey; }
  consumeClick(): boolean { if (this.clickCount === 0) return false; this.clickCount--; return true; }
  click() { this.clickCount++; }
  /** drop the clicks that queued up (the game's `while (consumeClick()) {}`) */
  drain() { this.clickCount = 0; }
  release() { this.clickCount = 0; this.setDown(false); }
  setDown(down: boolean) { this.isDown = down; }
  get unbound(): boolean { return this.key === UNKNOWN; }
  get isDefault(): boolean { return this.key === this.defaultKey; }
  matches(key: string): boolean { return this.key === key && !this.unbound; }
  /** only keyboard keys are read back from the keyboard when the game gets its input back */
  shouldSetOnIngameFocus(): boolean { return !isMouse(this.key) && !this.unbound; }
}
/** a key that can work as a switch (toggle sneak, toggle sprint, ...) */
export class ToggleKeyMapping extends KeyMapping {
  private releasedByScreenWhenDown = false;
  constructor(name: string, defaultKey: string, category: Category, private needsToggle: () => boolean, private shouldRestore: boolean) { super(name, defaultKey, category); }
  shouldSetOnIngameFocus(): boolean { return super.shouldSetOnIngameFocus() && !this.needsToggle(); }
  setDown(down: boolean) { if (this.needsToggle()) { if (down) this.isDown = !this.isDown; } else this.isDown = down; }
  release() { if ((this.needsToggle() && this.isDown) || this.releasedByScreenWhenDown) this.releasedByScreenWhenDown = true; this.reset(); }
  shouldRestoreStateOnScreenClosed(): boolean {
    const r = this.shouldRestore && this.needsToggle() && !isMouse(this.key) && this.releasedByScreenWhenDown;
    this.releasedByScreenWhenDown = false; return r;
  }
  reset() { this.clickCount = 0; this.isDown = false; }
}

export interface ToggleOptions { toggleCrouch: boolean; toggleSprint: boolean; toggleAttack: boolean; toggleUse: boolean; }
/** the bindings of Options, with the game's default keys */
export class KeyBinds {
  all: KeyMapping[] = []; private map = new Map<string, KeyMapping[]>();
  up = this.add('key.forward', 'key.keyboard.w', 'movement'); left = this.add('key.left', 'key.keyboard.a', 'movement');
  down = this.add('key.back', 'key.keyboard.s', 'movement'); right = this.add('key.right', 'key.keyboard.d', 'movement');
  jump = this.add('key.jump', 'key.keyboard.space', 'movement');
  shift: KeyMapping; sprint: KeyMapping; use: KeyMapping; attack: KeyMapping;
  inventory = this.add('key.inventory', 'key.keyboard.e', 'inventory'); swapOffhand = this.add('key.swapOffhand', 'key.keyboard.f', 'inventory');
  drop = this.add('key.drop', 'key.keyboard.q', 'inventory');
  /** 26.4: the last recipe of the recipe book, or the trade chosen last, again */
  repeatRecipeOrTrade = this.add('key.repeatRecipeOrTrade', 'key.keyboard.r', 'inventory');
  pickItem = this.add('key.pickItem', 'key.mouse.middle', 'gameplay');
  chat = this.add('key.chat', 'key.keyboard.t', 'multiplayer'); playerList = this.add('key.playerlist', 'key.keyboard.tab', 'multiplayer');
  command = this.add('key.command', 'key.keyboard.slash', 'multiplayer'); friends = this.add('key.friends', 'key.keyboard.o', 'multiplayer');
  otherPlayers = this.add('key.otherPlayers', 'key.keyboard.p', 'multiplayer');
  screenshot = this.add('key.screenshot', 'key.keyboard.f2', 'misc'); togglePerspective = this.add('key.togglePerspective', 'key.keyboard.f5', 'misc');
  smoothCamera = this.add('key.smoothCamera', UNKNOWN, 'misc'); fullscreen = this.add('key.fullscreen', 'key.keyboard.f11', 'misc');
  advancements = this.add('key.advancements', 'key.keyboard.l', 'misc'); quickActions = this.add('key.quickActions', 'key.keyboard.g', 'misc');
  toggleGui = this.add('key.toggleGui', 'key.keyboard.f1', 'misc'); toggleSpectatorShaderEffects = this.add('key.toggleSpectatorShaderEffects', 'key.keyboard.f4', 'misc');
  hotbar: KeyMapping[] = [];
  saveHotbar: KeyMapping; loadHotbar: KeyMapping; spectatorOutlines: KeyMapping; spectatorHotbar: KeyMapping;
  debugOverlay: KeyMapping; debugModifier: KeyMapping;
  debugReloadChunk: KeyMapping; debugShowHitboxes: KeyMapping; debugClearChat: KeyMapping; debugCrash: KeyMapping; debugShowChunkBorders: KeyMapping;
  debugShowAdvancedTooltips: KeyMapping; debugCopyRecreateCommand: KeyMapping; debugSpectate: KeyMapping; debugSwitchGameMode: KeyMapping; debugDebugOptions: KeyMapping;
  debugFocusPause: KeyMapping; debugDumpDynamicTextures: KeyMapping; debugReloadResourcePacks: KeyMapping; debugProfiling: KeyMapping; debugCopyLocation: KeyMapping;
  debugDumpVersion: KeyMapping; debugProfilingChart: KeyMapping; debugFpsCharts: KeyMapping; debugNetworkCharts: KeyMapping; debugLightmapTexture: KeyMapping; debugImprovedTransparency: KeyMapping;
  /** the keys that act while the debug modifier is held */
  debugKeys: KeyMapping[];

  constructor(o: ToggleOptions) {
    this.shift = this.put(new ToggleKeyMapping('key.sneak', 'key.keyboard.left.shift', 'movement', () => o.toggleCrouch, true));
    this.sprint = this.put(new ToggleKeyMapping('key.sprint', 'key.keyboard.left.control', 'movement', () => o.toggleSprint, true));
    this.use = this.put(new ToggleKeyMapping('key.use', 'key.mouse.right', 'gameplay', () => o.toggleUse, false));
    this.attack = this.put(new ToggleKeyMapping('key.attack', 'key.mouse.left', 'gameplay', () => o.toggleAttack, true));
    for (let i = 1; i <= 9; i++) this.hotbar.push(this.add('key.hotbar.' + i, 'key.keyboard.' + i, 'inventory'));
    this.saveHotbar = this.add('key.saveToolbarActivator', 'key.keyboard.c', 'creative'); this.loadHotbar = this.add('key.loadToolbarActivator', 'key.keyboard.x', 'creative');
    this.spectatorOutlines = this.add('key.spectatorOutlines', UNKNOWN, 'spectator'); this.spectatorHotbar = this.add('key.spectatorHotbar', 'key.mouse.middle', 'spectator');
    const d = (name: string, key: string, order = 0) => this.add('key.debug.' + name, 'key.keyboard.' + key, 'debug', order);
    this.debugOverlay = d('overlay', 'f3', -2); this.debugModifier = d('modifier', 'f3', -1);
    this.debugCrash = d('crash', 'c'); this.debugReloadChunk = d('reloadChunk', 'a'); this.debugShowHitboxes = d('showHitboxes', 'b'); this.debugClearChat = d('clearChat', 'd');
    this.debugShowChunkBorders = d('showChunkBorders', 'g'); this.debugShowAdvancedTooltips = d('showAdvancedTooltips', 'h'); this.debugCopyRecreateCommand = d('copyRecreateCommand', 'i');
    this.debugSpectate = d('spectate', 'n'); this.debugSwitchGameMode = d('switchGameMode', 'f4'); this.debugDebugOptions = d('debugOptions', 'f6'); this.debugFocusPause = d('focusPause', 'p');
    this.debugDumpDynamicTextures = d('dumpDynamicTextures', 's'); this.debugReloadResourcePacks = d('reloadResourcePacks', 't'); this.debugProfiling = d('profiling', 'l');
    this.debugCopyLocation = d('copyLocation', 'c'); this.debugDumpVersion = d('dumpVersion', 'v'); this.debugProfilingChart = d('profilingChart', '1', 1); this.debugFpsCharts = d('fpsCharts', '2', 2);
    this.debugNetworkCharts = d('networkCharts', '3', 3); this.debugLightmapTexture = d('lightmapTexture', '4', 4); this.debugImprovedTransparency = d('improvedTransparency', 'x');
    this.debugKeys = [this.debugReloadChunk, this.debugShowHitboxes, this.debugClearChat, this.debugCrash, this.debugShowChunkBorders, this.debugShowAdvancedTooltips, this.debugCopyRecreateCommand,
      this.debugSpectate, this.debugSwitchGameMode, this.debugDebugOptions, this.debugFocusPause, this.debugDumpDynamicTextures, this.debugReloadResourcePacks, this.debugProfiling,
      this.debugCopyLocation, this.debugDumpVersion, this.debugProfilingChart, this.debugFpsCharts, this.debugNetworkCharts, this.debugLightmapTexture, this.debugImprovedTransparency];
    this.resetMapping();
  }
  private put<T extends KeyMapping>(k: T): T { this.all.push(k); return k; }
  private add(name: string, key: string, category: Category, order = 0): KeyMapping { return this.put(new KeyMapping(name, key, category, order)); }
  get(name: string): KeyMapping | undefined { return this.all.find((k) => k.name === name); }

  /** KeyMapping.resetMapping: the lookup from keys to bindings follows the current assignment */
  resetMapping() { this.map.clear(); for (const k of this.all) { let l = this.map.get(k.key); if (!l) this.map.set(k.key, (l = [])); l.push(k); } }
  click(key: string) { for (const k of this.map.get(key) ?? []) if (!k.unbound) k.click(); }
  set(key: string, down: boolean) { for (const k of this.map.get(key) ?? []) if (!k.unbound) k.setDown(down); }
  /** the keys that are physically held count as down again (after the game got its input back) */
  setAll(isKeyDown: (key: string) => boolean) { for (const k of this.all) if (k.shouldSetOnIngameFocus()) k.setDown(isKeyDown(k.key)); }
  releaseAll() { for (const k of this.all) k.release(); }
  restoreToggleStatesOnScreenClosed() { for (const k of this.all) if (k instanceof ToggleKeyMapping && k.shouldRestoreStateOnScreenClosed()) k.setDown(true); }
  resetToggleKeys() { for (const k of this.all) if (k instanceof ToggleKeyMapping) k.reset(); }
  /** the bindings that differ from the defaults, as saved with the options */
  toJSON(): Record<string, string> { const o: Record<string, string> = {}; for (const k of this.all) if (!k.isDefault) o[k.name] = k.key; return o; }
  load(o: unknown) {
    if (o && typeof o === 'object') {
      // (26.4 calls the social interactions key Other Players: a binding saved under the old name is kept)
      const saved = o as Record<string, unknown>; if (saved['key.otherPlayers'] === undefined && saved['key.socialInteractions'] !== undefined) saved['key.otherPlayers'] = saved['key.socialInteractions'];
      for (const k of this.all) { const v = saved[k.name]; if (typeof v === 'string' && v.startsWith('key.')) k.key = v; }
    }
    this.resetMapping();
  }
  /** KeyBindsList order: by category, then by the explicit order, then by the translated name */
  sorted(tr: (key: string) => string): KeyMapping[] {
    return this.all.slice().sort((a, b) => (a.category === b.category ? (a.order === b.order ? (tr(a.name) < tr(b.name) ? -1 : tr(a.name) > tr(b.name) ? 1 : 0) : a.order - b.order) : CATEGORIES.indexOf(a.category) - CATEGORIES.indexOf(b.category)));
  }
}

const US: Record<string, string> = {
  minus: '-', equal: '=', 'left.bracket': '[', 'right.bracket': ']', backslash: '\\', semicolon: ';', apostrophe: "'", 'grave.accent': '`', comma: ',', period: '.', slash: '/',
};
const BACK: Record<string, string> = {};
for (const [code, n] of Object.entries(NAMED)) if (!(('key.keyboard.' + n) in BACK)) BACK['key.keyboard.' + n] = code;
/** the KeyboardEvent.code of a keyboard key name (for the layout lookup) */
function codeOf(key: string): string | null {
  const n = key.slice('key.keyboard.'.length);
  if (/^[a-z]$/.test(n)) return 'Key' + n.toUpperCase();
  if (/^\d$/.test(n)) return 'Digit' + n;
  if (/^f\d\d?$/.test(n)) return n.toUpperCase();
  return BACK[key] ?? null;
}
let layout: Map<string, string> | null = null;
/** ask the browser which characters the user's keyboard layout puts on the keys (Chromium only; the US layout otherwise) */
export function loadLayout() {
  const kb = (navigator as unknown as { keyboard?: { getLayoutMap?: () => Promise<Map<string, string>> } }).keyboard;
  if (kb?.getLayoutMap) kb.getLayoutMap().then((m) => { layout = m; }).catch(() => {});
}
const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const WIN = typeof navigator !== 'undefined' && /Win/.test(navigator.platform || navigator.userAgent);
export const ON_MAC = MAC;
/**
 * InputConstants.Key.getDisplayName: a key that types one character shows that character in upper case, every other
 * key its translated name (with the platform's names for the alt and system keys, InputQuirks).
 */
export function keyDisplay(key: string, tr: (key: string, ...args: (string | number)[]) => string): string {
  if (isMouse(key)) { const t = tr(key); return t !== key ? t : tr('key.mouse', key.slice('key.mouse.'.length)); }
  if (key === UNKNOWN) return tr(key);
  const code = codeOf(key), n = key.slice('key.keyboard.'.length);
  const ch = (code && layout?.get(code)) || (/^[a-z0-9]$/.test(n) ? n : US[n]);
  if (ch && Array.from(ch).length === 1) return ch.toUpperCase();
  const quirk: Record<string, string> = MAC ? { 'left.alt': 'left.option', 'right.alt': 'right.option', 'left.win': 'left.command', 'right.win': 'right.command' }
    : WIN ? { 'left.win': 'left.windows', 'right.win': 'right.windows' } : { 'left.win': 'left.meta', 'right.win': 'right.meta' };
  return tr('key.keyboard.' + (quirk[n] ?? n));
}
