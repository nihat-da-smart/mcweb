// Keyboard and mouse: port of KeyboardHandler and MouseHandler on top of the browser's events.
// Keys go to the open screen first; what the screen leaves alone sets and clicks the key bindings, which the game reads
// once per tick (Minecraft.handleKeybinds). The pointer lock stands in for the grabbed mouse.
import { droppedEntries } from '../ui/packscreen';
import type { Game } from './game';
import type { Screen } from '../ui/ui';
import { editModifier } from '../ui/ui';
import { keyName, mouseName, ON_MAC, loadLayout } from './keys';

/** SmoothDouble: the lagging turn of the cinematic camera */
class SmoothDouble {
  private target = 0; private remaining = 0; private last = 0;
  next(targetDelta: number, time: number): number {
    this.target += targetDelta;
    let delta = this.target - this.remaining;
    const nl = this.last + 0.5 * (delta - this.last), sign = Math.sign(delta);
    if (sign * delta > sign * this.last) delta = nl;
    this.last = nl; this.remaining += delta * time;
    return delta * time;
  }
  reset() { this.target = 0; this.remaining = 0; this.last = 0; }
}
/**
 * Wheel movement in the units the game gets from its window library: one for a notch of a wheel, positive away from the
 * user. On macOS the precise deltas of trackpads count a tenth of a pixel each and a wheel reports (accelerated) lines.
 */
function wheelUnits(d: number, e: WheelEvent): number {
  if (d === 0) return 0;
  if (e.deltaMode === 1) return -d / 3;
  if (e.deltaMode === 2) return -d;
  if (ON_MAC) { const frac = Math.abs(d) % 1; return frac === 0 || frac === 0.5 ? -d / 10 : -d / 40; }
  return -d / 100;
}

export class Controls {
  /** MouseHandler.mouseGrabbed: the pointer is locked to the game */
  grabbed = false;
  /** test hook: behave as if the pointer were locked without asking the browser */
  fakeLock = false;
  private pending = false; private pageUnlock = false;
  /** the keys and buttons that are physically held, by the game's names */
  private held = new Set<string>();
  private accDX = 0; private accDY = 0; private smoothX = new SmoothDouble(); private smoothY = new SmoothDouble(); private lastTurn = 0;
  private scrollX = 0; private scrollY = 0;
  private usedDebugKeyAsModifier = false; private emulatedRight = false; private unlockPauseAt = -1e9; private afterGrab: (() => void) | null = null;
  private lastActive = performance.now();
  private lastClick: { time: number; screen: Screen; button: number } | null = null;

  constructor(private game: Game, private canvas: HTMLCanvasElement) {
    loadLayout();
    addEventListener('keydown', (e) => this.onKey(e, e.repeat ? -1 : 1));
    addEventListener('keyup', (e) => this.onKey(e, 0));
    addEventListener('mousedown', (e) => this.onButton(e, true));
    addEventListener('mouseup', (e) => this.onButton(e, false));
    document.addEventListener('mousemove', (e) => this.onMove(e));
    addEventListener('wheel', (e) => this.onScroll(e), { passive: false });
    addEventListener('contextmenu', (e) => e.preventDefault());
    // files dropped on the window go to the screen that takes them (their entries are read while the drop lasts)
    addEventListener('dragover', (e) => { if (this.game.ui.screen?.filesDropped) { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'; } });
    addEventListener('drop', (e) => { const s = this.game.ui.screen; if (!s?.filesDropped || !e.dataTransfer) return; e.preventDefault(); s.filesDropped(droppedEntries(e.dataTransfer)); });
    // the extra mouse buttons would take the browser back and forward in its history; in a world they are keys like any other
    addEventListener('auxclick', (e) => { if (this.game.mode === 'play') e.preventDefault(); });
    addEventListener('blur', () => this.onBlur());
    addEventListener('paste', (e) => { const t = e.clipboardData?.getData('text/plain'); if (t && this.game.ui.screen?.paste(t)) e.preventDefault(); });
    document.addEventListener('pointerlockchange', () => this.onLockChange());
    document.addEventListener('pointerlockerror', () => this.lockFailed());
    document.addEventListener('fullscreenchange', () => {
      const on = !!document.fullscreenElement, kb = (navigator as unknown as { keyboard?: { lock?: () => Promise<void>; unlock?: () => void } }).keyboard;
      this.game.options.fullscreen = on;
      // with the keyboard locked the browser leaves Escape and the control key shortcuts to the game (Chromium, fullscreen only)
      if (on) kb?.lock?.().catch(() => {}); else kb?.unlock?.();
    });
    // closing the tab with Control+W while sprinting: ask first
    // (Options.quitShortcuts: with the shortcuts off the browser always asks before it closes a running game)
    addEventListener('beforeunload', (e) => { if (this.game.mode === 'play' && (!this.game.options.quitShortcuts || (!ON_MAC && this.controlDown))) { e.preventDefault(); e.returnValue = ''; } });
  }
  isKeyDown(key: string): boolean { return this.held.has(key); }
  /** Minecraft.hasControlDown / hasShiftDown: either of the two keys is held */
  get controlDown(): boolean { return this.held.has('key.keyboard.left.control') || this.held.has('key.keyboard.right.control'); }
  get shiftDown(): boolean { return this.held.has('key.keyboard.left.shift') || this.held.has('key.keyboard.right.shift'); }
  /** the mouse counts as grabbed while the browser still decides about the lock */
  get mouseGrabbed(): boolean { return this.grabbed || this.pending; }

  // ---------------- keyboard (KeyboardHandler.keyPress)
  /** browser shortcuts that stay with the browser while the game has the keyboard */
  private keepDefault(e: KeyboardEvent): boolean {
    if (e.metaKey || e.code === 'F12') return true;
    if (e.ctrlKey && e.shiftKey && (e.code === 'KeyI' || e.code === 'KeyJ' || e.code === 'KeyC')) return true;
    // the paste shortcut has to reach the browser for its paste event
    return editModifier(e) && e.code === 'KeyV' && !!this.game.ui.screen?.inputCaptured();
  }
  private onKey(e: KeyboardEvent, action: 1 | 0 | -1) {
    const g = this.game, ui = g.ui, keys = g.options.keys, key = keyName(e.code), playing = g.mode === 'play';
    ui.shift = e.shiftKey; ui.ctrl = e.ctrlKey; ui.alt = e.altKey;
    if (action === 0) this.held.delete(key); else this.held.add(key);
    // (no screen takes keys while the loading overlay is up)
    if (g.overlayUp) return;
    // macOS sends no key release for what is let go while Command is down: when Command comes up, no other key counts as held
    if (ON_MAC && action === 0 && (e.code === 'MetaLeft' || e.code === 'MetaRight' || e.code === 'OSLeft' || e.code === 'OSRight')) {
      for (const k of [...this.held]) if (k.startsWith('key.keyboard.') && !/\.(shift|control|alt|win)$/.test(k)) { this.held.delete(k); keys.set(k, false); }
    }
    if (playing && !this.keepDefault(e)) e.preventDefault();
    // a browser that takes the pointer away on Escape and still passes the key on must not close the pause menu with it
    if (e.code === 'Escape' && action !== 0 && performance.now() - this.unlockPauseAt < 300) return;
    const modSame = keys.debugModifier.key === keys.debugOverlay.key, modDown = keys.debugModifier.isDown;
    let screen = ui.screen;
    if (action === 1 && !(screen && performance.now() - screen.rebindTime < 20) && this.handleGlobalKeyPress(key)) { e.preventDefault(); return; }
    // KeyboardHandler: Control (Command on a Mac) and B step through the narrator's statuses, unless a text field has the keys
    if (action === 1 && e.code === 'KeyB' && editModifier(e) && !(screen && screen.inputCaptured()) && g.narrator.active && g.options.narratorHotkey) { g.narrator.cycle(); e.preventDefault(); }
    if (screen) {
      if (action !== 0) {
        const handled = screen.keyDown(e);
        // copy and cut of a focused text field
        if (editModifier(e) && !e.shiftKey && !e.altKey && (e.code === 'KeyC' || e.code === 'KeyX')) { const t = e.code === 'KeyC' ? screen.copy() : screen.cut(); if (t) void navigator.clipboard?.writeText(t).catch(() => {}); }
        // the text the key types (KeyboardHandler.charTyped) goes to the screen that is open now, unless the key opened it
        const types = Array.from(e.key).length === 1 && !e.metaKey && (!e.ctrlKey || e.getModifierState('AltGraph'));
        if (types && ui.screen === screen && screen.charTyped(e.key)) e.preventDefault();
        if (handled) { e.preventDefault(); if (!ui.screen) keys.set(key, false); return; }
      } else if (screen.keyUp(e)) { if (keys.debugModifier.matches(key)) this.usedDebugKeyAsModifier = false; return; }
    }
    screen = ui.screen;
    const handlesGameInput = !screen && playing, handlesGlobalInput = playing && (handlesGameInput || (!!screen && screen.handlesGlobalInput));
    if (modSame && keys.debugModifier.matches(key) && action === 0) { if (this.usedDebugKeyAsModifier) this.usedDebugKeyAsModifier = false; else g.toggleDebugOverlay(); }
    else if (!modSame && keys.debugOverlay.matches(key) && action === 1) g.toggleDebugOverlay();
    if (action === 0) { keys.set(key, false); return; }
    let didDebugAction = false;
    if (handlesGlobalInput && e.code === 'Escape') { g.pauseGame(modDown); didDebugAction = modDown; }
    else if (modDown && playing) didDebugAction = g.debugKeys.handle(key, e);
    else if (modDown) didDebugAction = g.debugKeys.handleMenu(key);
    if (modSame) this.usedDebugKeyAsModifier ||= didDebugAction;
    if (handlesGameInput) { if (didDebugAction) keys.set(key, false); else { keys.set(key, true); keys.click(key); if (action === 1) g.mods.emit('key', { key: e.key, code: e.code }); } }
    else if (key === keys.debugModifier.key) keys.debugModifier.setDown(!didDebugAction);
  }
  /** Minecraft.handleGlobalKeyPress: fullscreen and screenshots work everywhere */
  private handleGlobalKeyPress(key: string): boolean {
    const g = this.game, keys = g.options.keys;
    if (keys.debugModifier.isDown) return false;
    if (keys.fullscreen.matches(key)) { this.toggleFullscreen(); return true; }
    if (keys.screenshot.matches(key)) { g.screenshot(); return true; }
    return false;
  }
  toggleFullscreen() {
    const d = document as Document & { webkitFullscreenElement?: Element; webkitExitFullscreen?: () => void }, el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
    if (d.fullscreenElement || d.webkitFullscreenElement) { if (d.exitFullscreen) void d.exitFullscreen().catch(() => {}); else d.webkitExitFullscreen?.(); }
    else if (el.requestFullscreen) void el.requestFullscreen({ navigationUI: 'hide' }).catch(() => {}); else el.webkitRequestFullscreen?.();
  }

  // ---------------- mouse buttons (MouseHandler.onButton)
  private onButton(ev: MouseEvent, pressed: boolean) {
    const g = this.game, ui = g.ui, keys = g.options.keys, playing = g.mode === 'play';
    // Options.ctrlClickEmulatesRightClick (macOS): Control with the left button is the right button until it comes up
    let button = ev.button;
    if (ON_MAC && g.options.ctrlClickEmulatesRightClick && button === 0) {
      if (pressed) { if (ev.ctrlKey) { button = 2; this.emulatedRight = true; } }
      else if (this.emulatedRight) { button = 2; this.emulatedRight = false; }
    }
    const e = { button, shiftKey: ev.shiftKey, ctrlKey: ev.ctrlKey, clientX: ev.clientX, clientY: ev.clientY, preventDefault: () => ev.preventDefault() }, key = mouseName(button);
    ui.shift = e.shiftKey; ui.ctrl = e.ctrlKey; ui.alt = ev.altKey;
    if (pressed) this.held.add(key); else this.held.delete(key);
    if (g.overlayUp) return;
    if (pressed && this.handleGlobalKeyPress(key)) return;
    const screen = ui.screen;
    if (!screen) { if (playing && pressed && !this.mouseGrabbed) this.grabMouse(); }
    else {
      ui.setMouse(e.clientX, e.clientY);
      if (pressed) {
        e.preventDefault();
        const now = performance.now(), dbl = !!this.lastClick && now - this.lastClick.time < 250 && this.lastClick.screen === screen && this.lastClick.button === e.button;
        if (screen.mouseDown(ui.mx, ui.my, e.button, dbl)) { this.lastClick = { time: now, screen, button: e.button }; return; }
      } else if (screen.mouseUp(ui.mx, ui.my, e.button)) return;
    }
    if (!ui.screen && playing) {
      if (e.button === 1) e.preventDefault();
      keys.set(key, pressed);
      if (pressed) keys.click(key);
    }
  }
  private onMove(e: MouseEvent) {
    const g = this.game;
    if (this.grabbed && !this.fakeLock) { if (g.mode === 'play') { this.accDX += e.movementX; this.accDY += e.movementY; } return; }
    g.ui.setMouse(e.clientX, e.clientY);
    if (!g.overlayUp) g.ui.screen?.mouseMove(g.ui.mx, g.ui.my);
  }
  /** test hook: turn the view as a mouse movement of this many counts would */
  moveMouse(dx: number, dy: number) { this.accDX += dx; this.accDY += dy; }
  /** MouseHandler.turnPlayer, once per frame with the seconds since the last frame */
  private turnPlayer(dt: number) {
    const g = this.game, o = g.options, ss = o.sensitivity * 0.6000000238418579 + 0.20000000298023224 /* the game's float constants 0.6F and 0.2F */, mod = ss * ss * ss, sens = mod * 8;
    let xo: number, yo: number;
    if (o.smoothCamera) { xo = this.smoothX.next(this.accDX * sens, dt * sens); yo = this.smoothY.next(this.accDY * sens, dt * sens); }
    // (through a spyglass the view turns at an eighth of the speed)
    else if (o.cameraType === 0 && g.survival.scoping) { this.smoothX.reset(); this.smoothY.reset(); xo = this.accDX * mod; yo = this.accDY * mod; }
    else { this.smoothX.reset(); this.smoothY.reset(); xo = this.accDX * sens; yo = this.accDY * sens; }
    // Entity.turn (the tutorial is told of every turn)
    g.tutorial.onMouse(xo, yo);
    const p = g.player;
    p.yaw += (o.invertMouseX ? -xo : xo) * 0.15;
    p.pitch = Math.max(-90, Math.min(90, p.pitch + (o.invertMouseY ? -yo : yo) * 0.15));
    // (Entity.turn: a vehicle has its say, AbstractBoat.onPassengerTurned)
    if (p.vehicle) g.boats?.passengerTurned();
  }
  /** once per frame: the view follows the mouse, and a game without focus pauses (Minecraft.pauseIfInactive) */
  frame(now: number) {
    const g = this.game, dt = Math.min(0.25, (now - this.lastTurn) / 1000); this.lastTurn = now;
    if (this.grabbed && g.mode === 'play' && g.ready && g.player) this.turnPlayer(dt);
    this.accDX = 0; this.accDY = 0;
    if (!this.fakeLock && !document.hasFocus() && g.options.pauseOnLostFocus) { if (now - this.lastActive > 500 && g.mode === 'play' && g.ready) g.pauseGame(false); } else this.lastActive = now;
  }

  // ---------------- wheel (MouseHandler.onScroll, ScrollWheelHandler)
  private onScroll(e: WheelEvent) {
    const g = this.game, ui = g.ui, o = g.options, playing = g.mode === 'play';
    if (playing || ui.screen) e.preventDefault();
    if (g.overlayUp) return;
    const dx = wheelUnits(e.deltaX, e), dy = wheelUnits(e.deltaY, e);
    const sx = (o.discreteMouseScroll ? Math.sign(dx) : dx) * o.mouseWheelSensitivity, sy = (o.discreteMouseScroll ? Math.sign(dy) : dy) * o.mouseWheelSensitivity;
    if (ui.screen) { ui.setMouse(e.clientX, e.clientY); ui.screen.mouseScrolled(ui.mx, ui.my, sx, sy); return; }
    if (!playing || !g.ready) return;
    if (this.scrollX !== 0 && Math.sign(sx) !== Math.sign(this.scrollX)) this.scrollX = 0;
    if (this.scrollY !== 0 && Math.sign(sy) !== Math.sign(this.scrollY)) this.scrollY = 0;
    this.scrollX += sx; this.scrollY += sy;
    const wx = Math.trunc(this.scrollX), wy = Math.trunc(this.scrollY);
    if (wx === 0 && wy === 0) return;
    this.scrollX -= wx; this.scrollY -= wy;
    g.scrolled(wy === 0 ? -wx : wy, wy);
  }

  // ---------------- the grabbed mouse (pointer lock)
  /** MouseHandler.grabMouse: the game takes the pointer (no screen is open) */
  grabMouse() {
    const g = this.game;
    if (g.mode !== 'play' || g.ui.screen) return;
    if (this.fakeLock) { if (!this.grabbed) this.onGrab(); return; }
    if (this.grabbed || this.pending) return;
    if (document.pointerLockElement === this.canvas) { this.onGrab(); return; }
    if (!document.hasFocus()) return;
    this.pending = true; g.missTime = 10000;
    this.request(true);
  }
  /** the game reads the mouse without the system's acceleration where the browser allows it */
  private request(unadjusted: boolean) {
    let p: unknown;
    try { p = unadjusted ? (this.canvas as unknown as { requestPointerLock(o: object): unknown }).requestPointerLock({ unadjustedMovement: true }) : this.canvas.requestPointerLock(); } catch { this.lockFailed(); return; }
    if (p && typeof (p as Promise<void>).then === 'function') (p as Promise<void>).catch((err: { name?: string } | undefined) => { if (unadjusted && err && err.name === 'NotSupportedError') this.request(false); else this.lockFailed(); });
  }
  /** the browser refused the pointer (it wants a click first): the pause menu offers one */
  private lockFailed() {
    // asked for from the game menu: the menu simply stays
    if (this.afterGrab) { this.afterGrab = null; return; }
    if (!this.pending) return;
    this.pending = false;
    const g = this.game;
    if (g.mode === 'play' && !g.ui.screen && g.ready) g.pauseGame(false);
  }
  /**
   * Leave a screen for the game only once the browser has handed the pointer over. The game menu uses this: without the
   * pointer the game would pause again at once, so on a refusal (the browser wants a click, or a moment after Escape)
   * the menu stays as it is.
   */
  grabThen(done: () => void) {
    if (this.fakeLock || document.pointerLockElement === this.canvas) { done(); return; }
    this.afterGrab = done;
    this.request(true);
  }
  /**
   * Ask for the pointer ahead of time, from the click that starts a world: browsers only lock the pointer right after a
   * click or key press, and a world can take longer to load than they wait.
   */
  preGrab() {
    if (this.fakeLock || document.pointerLockElement === this.canvas || !document.hasFocus()) return;
    this.request(true);
  }
  private onGrab() {
    const g = this.game, keys = g.options.keys;
    // locked ahead of time under the loading screen: the game takes over when that screen closes
    if (g.ui.screen && g.ui.screen.holdsPointer) return;
    if (g.mode !== 'play' || g.ui.screen) { this.releaseMouse(); return; }
    this.grabbed = true; this.pending = false; this.accDX = this.accDY = 0; g.missTime = 10000;
    // KeyMapping.setAll: the keys that are still held work again at once. (The game leaves this out on macOS, where
    // its window library cannot tell which keys are down; the browser's key events can, so it is done everywhere.)
    keys.setAll((k) => this.held.has(k));
  }
  /** MouseHandler.releaseMouse: a screen needs the pointer */
  releaseMouse() {
    this.pending = false;
    if (this.fakeLock) { this.grabbed = false; return; }
    if (document.pointerLockElement) { this.pageUnlock = true; document.exitPointerLock(); }
    this.grabbed = false;
  }
  private onLockChange() {
    if (this.fakeLock) return;
    const g = this.game;
    if (document.pointerLockElement === this.canvas) {
      if (this.afterGrab) { const done = this.afterGrab; this.afterGrab = null; done(); return; }
      this.onGrab(); return;
    }
    const was = this.grabbed; this.grabbed = false; this.pending = false;
    // the browser took the pointer away (Escape, a switch to another window): that is the pause key
    // (a window that merely lost the focus keeps running when "pause on lost focus" is off, as in the game; a click takes the mouse again)
    if (was && !this.pageUnlock && g.mode === 'play' && !g.ui.screen && g.ready && (document.hasFocus() || g.options.pauseOnLostFocus)) { this.unlockPauseAt = performance.now(); g.pauseGame(g.options.keys.debugModifier.isDown); }
    this.pageUnlock = false;
  }
  /** the window lost the keyboard: no key release will arrive for what is held */
  private onBlur() {
    const keys = this.game.options.keys;
    for (const k of this.held) keys.set(k, false);
    this.held.clear();
  }
}
