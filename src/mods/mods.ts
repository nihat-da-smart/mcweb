// JavaScript mods: files the player adds (kept in the browser's own storage, never sent anywhere), each run with an `api`
// object to hook game events, add chat commands, draw on the HUD and read or change the world. See MODDING.md.
import type { Game } from '../engine/game';
import type { Gfx } from '../ui/gfx';
import type { ItemStack } from '../game/items';
import { perform, modSource } from '../game/cmd/engine';
import { mobUuid } from '../game/cmd/ents';

/** a mod as it is kept: its file name, its code, whether it runs */
export interface ModRecord { id: string; name: string; code: string; enabled: boolean; added: number }
/** the events a mod can listen to */
export type ModEvent = 'tick' | 'worldLoad' | 'worldUnload' | 'blockBreak' | 'blockPlace' | 'chat' | 'entityDeath' | 'playerDeath' | 'key';
type Handler = (ev: any) => void;
interface Running { record: ModRecord; handlers: Map<string, Set<Handler>>; commands: Map<string, CommandDef>; overlays: Set<(hud: HudApi) => void>; disable: Set<() => void>; errors: number }
interface CommandDef { run: (args: string[], raw: string) => unknown; description: string }
/** what a HUD overlay may draw with (in GUI pixels, the scaled screen) */
export interface HudApi { readonly width: number; readonly height: number; text(s: string, x: number, y: number, color?: number, shadow?: boolean): void; centered(s: string, x: number, y: number, color?: number): void; rect(x: number, y: number, w: number, h: number, argb: number): void; textWidth(s: string): number }

const DB = 'mcweb-mods', STORE = 'mods';
const ns = (id: string) => (id.includes(':') ? id : 'minecraft:' + id);
const short = (id: string) => id.replace(/^minecraft:/, '');

export class Mods {
  records: ModRecord[] = [];
  /** the last error of each mod (a load error, or one of its handlers throwing) */
  errors = new Map<string, string>();
  private running = new Map<string, Running>();
  private db: IDBDatabase | null = null;
  private opened: Promise<void> | null = null;
  /** a handler that throws this many times is switched off for the session */
  private static MAX_ERRORS = 20;
  constructor(private g: Game) {}

  // ---------------- keeping the files
  open(): Promise<void> {
    return (this.opened ??= (async () => {
      try {
        this.db = await new Promise<IDBDatabase>((res, rej) => {
          const r = indexedDB.open(DB, 1);
          r.onupgradeneeded = () => { r.result.createObjectStore(STORE, { keyPath: 'id' }); };
          r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
        });
        const all = await this.req<ModRecord[]>('readonly', (s) => s.getAll());
        this.records = (all ?? []).filter((m) => m && typeof m.code === 'string').sort((a, b) => a.added - b.added);
      } catch (e) { console.warn('mods storage', e); this.db = null; }
    })());
  }
  private req<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest): Promise<T | undefined> {
    return new Promise((res) => {
      if (!this.db) return res(undefined);
      try { const t = this.db.transaction(STORE, mode); const r = f(t.objectStore(STORE)); r.onsuccess = () => res(r.result as T); r.onerror = () => res(undefined); } catch { res(undefined); }
    });
  }
  /** a mod file added (one of the same name is replaced), running at once when enabled */
  async add(name: string, code: string): Promise<ModRecord> {
    await this.open();
    const old = this.records.find((m) => m.name === name);
    const rec: ModRecord = { id: old?.id ?? Math.random().toString(36).slice(2) + Date.now().toString(36), name, code, enabled: old?.enabled ?? true, added: old?.added ?? Date.now() };
    if (old) { this.stop(old.id); this.records[this.records.indexOf(old)] = rec; } else this.records.push(rec);
    await this.req('readwrite', (s) => s.put(rec));
    if (rec.enabled) this.start(rec);
    return rec;
  }
  async remove(id: string) {
    this.stop(id); this.errors.delete(id);
    this.records = this.records.filter((m) => m.id !== id);
    await this.req('readwrite', (s) => s.delete(id));
  }
  async setEnabled(id: string, on: boolean) {
    const rec = this.records.find((m) => m.id === id); if (!rec || rec.enabled === on) return;
    rec.enabled = on; await this.req('readwrite', (s) => s.put(rec));
    if (on) this.start(rec); else this.stop(id);
  }
  /** every enabled mod started (at the game's start) */
  async startAll() { await this.open(); for (const r of this.records) if (r.enabled && !this.running.has(r.id)) this.start(r); }
  /** every mod stopped and started again from its file */
  reload() { for (const id of [...this.running.keys()]) this.stop(id); for (const r of this.records) if (r.enabled) this.start(r); }
  isRunning(id: string) { return this.running.has(id); }

  // ---------------- running
  private start(rec: ModRecord) {
    const run: Running = { record: rec, handlers: new Map(), commands: new Map(), overlays: new Set(), disable: new Set(), errors: 0 };
    this.running.set(rec.id, run); this.errors.delete(rec.id);
    try {
      // (the mod's code sees only `api`; it runs in the page, so only add mods you trust)
      const fn = new Function('api', '"use strict";\n' + rec.code + '\n//# sourceURL=mod:' + encodeURIComponent(rec.name));
      fn(this.apiFor(run));
      // a mod added while a world is open hears of it
      if (this.g.mode === 'play' && this.g.ready) this.call(run, 'worldLoad', { dimension: this.g.dim, cancel() {} });
    } catch (e) { this.fail(run, e); this.running.delete(rec.id); }
  }
  private stop(id: string) {
    const run = this.running.get(id); if (!run) return;
    for (const f of run.disable) { try { f(); } catch (e) { console.warn('mod', run.record.name, e); } }
    this.running.delete(id);
  }
  private fail(run: Running, e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    this.errors.set(run.record.id, msg);
    console.warn('mod ' + run.record.name + ':', e);
  }
  private call(run: Running, ev: string, payload: unknown) {
    const set = run.handlers.get(ev); if (!set) return;
    for (const h of [...set]) {
      try { h(payload); } catch (e) {
        this.fail(run, e);
        if (++run.errors >= Mods.MAX_ERRORS) { this.g.chat('§c[' + run.record.name + '] stopped after too many errors: ' + this.errors.get(run.record.id)); this.stop(run.record.id); return; }
      }
    }
  }
  /** an event to every mod that listens; the payload comes back (with `cancelled` when one cancelled it) */
  emit<T extends object>(ev: ModEvent, payload: T): T & { cancelled?: boolean } {
    const p = payload as T & { cancelled?: boolean; cancel?: () => void };
    if (!this.running.size) return p;
    p.cancel = () => { p.cancelled = true; };
    for (const run of [...this.running.values()]) this.call(run, ev, p);
    return p;
  }
  /** a chat command of a mod: true when one took it (the rest of the line, split on spaces, as its arguments) */
  command(line: string): boolean {
    const parts = line.trim().split(/\s+/), name = (parts[0] ?? '').toLowerCase();
    for (const run of this.running.values()) {
      const c = run.commands.get(name); if (!c) continue;
      try {
        const out = c.run(parts.slice(1), line.slice(parts[0].length).trim());
        if (typeof out === 'string' && out) this.g.chat(out);
      } catch (e) { this.fail(run, e); this.g.chat('§c' + (e instanceof Error ? e.message : String(e))); }
      return true;
    }
    return false;
  }
  /** the commands the mods added, for the chat's suggestions */
  commandNames(): { name: string; description: string }[] {
    const out: { name: string; description: string }[] = [];
    for (const run of this.running.values()) for (const [name, c] of run.commands) out.push({ name, description: c.description });
    return out;
  }
  /** the mods' HUD overlays, over the game's own HUD */
  drawHud(g: Gfx) {
    if (!this.running.size) return;
    const hud: HudApi = {
      width: g.width, height: g.height,
      text: (s, x, y, color = 0xffffff, shadow = true) => (shadow ? g.formatted(String(s), x, y, color) : g.text(String(s), x, y, color, false)),
      centered: (s, x, y, color = 0xffffff) => g.centeredFormatted(String(s), x, y, color),
      rect: (x, y, w, h, argb) => g.fill(x, y, w, h, argb),
      textWidth: (s) => g.formattedWidth(String(s)),
    };
    for (const run of this.running.values()) for (const o of run.overlays) {
      try { o(hud); } catch (e) { this.fail(run, e); run.overlays.delete(o); }
    }
  }

  // ---------------- the api a mod gets
  private apiFor(run: Running) {
    const g = this.g, self = this;
    const blockId = (s: number) => ns(g.blocks.name(s));
    const stateString = (s: number) => { const props = g.blocks.propsOf(s); const p = props ? Object.entries(props).map(([k, v]) => k + '=' + v).join(',') : ''; return blockId(s) + (p ? '[' + p + ']' : ''); };
    const copyStack = (s: ItemStack | null | undefined) => (s ? { id: ns(s.id), count: s.count, ...(s.name !== undefined ? { name: s.name } : {}), ...(s.damage ? { damage: s.damage } : {}) } : null);
    const storageKey = (k: string) => 'mcweb-mod:' + run.record.name + ':' + k;
    const api = {
      version: 1,
      mod: { id: run.record.id, name: run.record.name },
      /** listen to an event: tick, worldLoad, worldUnload, blockBreak, blockPlace, chat, entityDeath, playerDeath, key */
      on(ev: ModEvent, fn: Handler) { let s = run.handlers.get(ev); if (!s) run.handlers.set(ev, (s = new Set())); s.add(fn); return () => s!.delete(fn); },
      off(ev: ModEvent, fn: Handler) { run.handlers.get(ev)?.delete(fn); },
      /** something to do when the mod is switched off or reloaded */
      onDisable(fn: () => void) { run.disable.add(fn); },
      commands: {
        /** a chat command /name: run(args, rest) may return a line for the chat */
        register(name: string, run_: (args: string[], rest: string) => unknown, opts?: { description?: string }) {
          const n = String(name).replace(/^\//, '').toLowerCase();
          if (!/^[a-z0-9_.-]+$/.test(n)) throw new Error('bad command name: ' + name);
          run.commands.set(n, { run: run_, description: opts?.description ?? '' });
        },
      },
      /** a line in the chat (formatting codes with §) */
      chat(text: unknown) { g.chat(String(text)); },
      /** a command run as the player (without or with the slash), with every permission; silent keeps its output from the chat */
      run(command: string, opts?: { silent?: boolean }) { const c = String(command); perform(modSource(g, !!opts?.silent), c.startsWith('/') ? c.slice(1) : c); },
      title(text: string, subtitle?: string) { g.setTitle(String(text)); if (subtitle !== undefined) g.setSubtitle(String(subtitle)); },
      actionbar(text: string) { g.overlayMessage(String(text)); },
      sound(id: string, volume = 1, pitch = 1, at?: [number, number, number]) { g.sounds.play(short(String(id)), volume, pitch, at); },
      log(...a: unknown[]) { console.log('[' + run.record.name + ']', ...a); },
      world: {
        get dimension() { return g.dim; },
        get time() { return g.dayTime; },
        get gameTime() { return g.gameTime; },
        /** the block at a place, as an id ('minecraft:stone') */
        getBlock(x: number, y: number, z: number) { return blockId(g.world.getState(Math.floor(x), Math.floor(y), Math.floor(z))); },
        /** the block with its properties ('minecraft:oak_stairs[facing=north,half=bottom,...]') */
        getState(x: number, y: number, z: number) { return stateString(g.world.getState(Math.floor(x), Math.floor(y), Math.floor(z))); },
        /** a block put at a place (an id, or one with properties in brackets); true when it changed */
        setBlock(x: number, y: number, z: number, block: string) {
          let r: number; try { r = g.blocks.parse(String(block).replace(/^minecraft:/, '')); } catch (e) { throw new Error('unknown block: ' + block + ' (' + (e instanceof Error ? e.message : e) + ')'); }
          return g.sim.setBlock(Math.floor(x), Math.floor(y), Math.floor(z), r, 3);
        },
        isLoaded(x: number, z: number) { return g.world.isLoaded(Math.floor(x), Math.floor(z)); },
        /** the light at a place: the block light and the sky light (0 to 15) */
        light(x: number, y: number, z: number) { const v = g.world.getLight(Math.floor(x), Math.floor(y), Math.floor(z)); return { block: v & 15, sky: v >> 4 }; },
        biome(x: number, y: number, z: number) { return g.biomeNameAt(Math.floor(x), Math.floor(y), Math.floor(z)); },
      },
      player: {
        get x() { return g.player.x; }, get y() { return g.player.y; }, get z() { return g.player.z; },
        get yaw() { return g.player.yaw; }, get pitch() { return g.player.pitch; },
        get health() { return g.survival.health; }, get food() { return g.survival.food; },
        get gamemode() { return g.survival.mode; }, get dead() { return g.survival.dead; },
        get onGround() { return g.player.onGround; }, get sneaking() { return g.input.shift; },
        teleport(x: number, y: number, z: number) { g.player.setPos(x, y, z); g.player.vx = g.player.vy = g.player.vz = 0; g.player.fallDistance = 0; },
        give(id: string, count = 1) { const st: ItemStack = { id: short(String(id)), count: Math.max(1, Math.floor(count)) }; if (!g.assets.items?.[st.id]) throw new Error('unknown item: ' + id); if (!g.survival.inv.add(st)) g.survival.throwItem(st); },
        heldItem() { return copyStack(g.survival.inv.held); },
        /** copies of the 41 slots (0 to 8 the hotbar, 36 to 39 the armour, 40 the off hand) */
        inventory() { return g.survival.inv.items.map(copyStack); },
        heal(amount: number) { g.survival.health = Math.min(g.survival.maxHealth, g.survival.health + amount); },
      },
      entities: {
        /** the mobs about (their kind, place, health and uuid), of one kind if asked */
        list(type?: string) {
          const t = type ? short(type) : null;
          return g.mobs.list.filter((m) => m.alive && (!t || m.def.type === t)).map((m) => ({ type: ns(m.def.type), x: m.x, y: m.y, z: m.z, health: m.health, uuid: mobUuid(m), name: (m.data.customName as string | undefined) ?? null }));
        },
        /** a mob (or anything /summon makes) at a place, with SNBT data if given */
        summon(type: string, x: number, y: number, z: number, nbt = '') { perform(modSource(g, true), 'summon ' + ns(String(type)) + ' ' + x + ' ' + y + ' ' + z + (nbt ? ' ' + nbt : '')); },
      },
      hud: {
        /** something drawn over the HUD every frame: fn(hud) with hud.text, centered, rect, textWidth, width, height */
        add(fn: (hud: HudApi) => void) { run.overlays.add(fn); return () => run.overlays.delete(fn); },
      },
      /** values kept between sessions for this mod (anything JSON can hold) */
      storage: {
        get(key: string) { try { const v = localStorage.getItem(storageKey(key)); return v === null ? undefined : JSON.parse(v); } catch { return undefined; } },
        set(key: string, value: unknown) { try { localStorage.setItem(storageKey(key), JSON.stringify(value)); } catch { /* full or blocked */ } },
        remove(key: string) { try { localStorage.removeItem(storageKey(key)); } catch { /* blocked */ } },
      },
    };
    void self;
    return Object.freeze(api);
  }
}
