// Game events and the vibrations they make (GameEvent, GameEventDispatcher, VibrationSystem with its Listener, Ticker and
// User, VibrationSelector, VibrationInfo). Something happens (a step, a block placed or broken, a door shut, an arrow that
// lands) and every listener within its own radius hears of it. A vibration listener (a sculk sensor or shrieker, a warden)
// takes one event at a time: of those of one tick the nearest wins, at the same distance the one of the higher frequency.
// The vibration then travels to it, a block a tick, and it takes it in when it arrives. Wool on every line between the two
// stops it, wool where it happened dampens it, and the steps of a player who sneaks are not heard at all.
import type { Game } from '../engine/game';
import { Mob, type Target } from './mobs/entity';

const f = Math.fround;
/** VibrationSystem.VIBRATION_FREQUENCY_FOR_EVENT: what a sensor puts out to a comparator for each event (0: no vibration) */
export const FREQUENCY: Record<string, number> = {
  step: 1, swim: 1, flap: 1, projectile_land: 2, hit_ground: 2, splash: 2, bounce: 2, item_interact_finish: 3, projectile_shoot: 3, instrument_play: 3,
  entity_action: 4, elytra_glide: 4, unequip: 4, entity_dismount: 5, equip: 5, entity_interact: 6, shear: 6, entity_mount: 6, entity_damage: 7, drink: 8, eat: 8,
  container_close: 9, block_close: 9, block_deactivate: 9, block_detach: 9, container_open: 10, block_open: 10, block_activate: 10, block_attach: 10, prime_fuse: 10,
  note_block_play: 10, block_change: 11, block_destroy: 12, fluid_pickup: 12, block_place: 13, fluid_place: 13, entity_place: 14, lightning_strike: 14, teleport: 14,
  entity_die: 15, explode: 15,
};
for (let i = 1; i <= 15; i++) FREQUENCY['resonate_' + i] = i;
export const frequency = (event: string): number => FREQUENCY[event] ?? 0;
/** GameEvent.notificationRadius: 16 blocks but for jukeboxes (10) and shrieks (32) */
const NOTIFY: Record<string, number> = { jukebox_play: 10, jukebox_stop_play: 10, shriek: 32 };
/** the game event tags (data/minecraft/tags/game_event), for game data built before they were bundled */
const RESONATE = Array.from({ length: 15 }, (_, i) => 'resonate_' + (i + 1));
const VIBRATIONS = ['block_attach', 'block_change', 'block_close', 'block_destroy', 'block_detach', 'block_open', 'block_place', 'block_activate', 'block_deactivate', 'bounce', 'container_close', 'container_open', 'drink', 'eat', 'elytra_glide', 'entity_damage', 'entity_die', 'entity_dismount', 'entity_interact', 'entity_mount', 'entity_place', 'entity_action', 'equip', 'explode', 'fluid_pickup', 'fluid_place', 'hit_ground', 'instrument_play', 'item_interact_finish', 'lightning_strike', 'note_block_play', 'prime_fuse', 'projectile_land', 'projectile_shoot', 'shear', 'splash', 'step', 'swim', 'teleport', 'unequip', ...RESONATE];
const DEFAULT_TAGS: Record<string, string[]> = {
  vibrations: [...VIBRATIONS, 'flap'],
  warden_can_listen: [...VIBRATIONS, 'shriek', 'sculk_sensor_tendrils_clicking'],
  shrieker_can_listen: ['sculk_sensor_tendrils_clicking'],
  ignore_vibrations_sneaking: ['hit_ground', 'projectile_shoot', 'step', 'swim', 'item_interact_start', 'item_interact_finish'],
  allay_can_listen: ['note_block_play'],
};

/**
 * a source that is not alive: a projectile (Projectile.getOwner), a dropped item (ItemEntity.getOwner; wool dampens), a
 * vehicle (getControllingPassenger) that set an event off, or (26.4) an item frame, painting, cushion or armour stand that
 * died, with whoever hurt it last (SculkShriekerBlockEntity.getLastDamagingEntity) as its owner
 */
export interface GThing { thing: 'projectile' | 'item' | 'vehicle' | 'attached'; owner: Target | null; dampens?: boolean; gone?: () => boolean }
/** SculkShriekerBlockEntity.getLastDamagingEntity (26.4): who is behind a vibration (the breaker of a frame or a stand) */
export const responsible = (s: GSource | null | undefined): Target | null => (!s ? null : isLiving(s) ? s : s.thing === 'attached' ? s.owner : null);
/** GameEvent.Context.sourceEntity: a living thing (a mob or the player), or a projectile or dropped item with its owner */
export type GSource = Target | GThing;
export const isLiving = (s: GSource | null | undefined): s is Target => !!s && 'isPlayer' in s;
/** VibrationInfo.getProjectileOwner: the owner of a projectile (no one for anything else) */
export const projectileOwner = (s: GSource | null | undefined): Target | null => (s && !isLiving(s) && s.thing === 'projectile' ? s.owner : null);

/** GameEventListener: where it listens from, how far it hears, and what it makes of an event */
export interface GListener {
  pos(): number[] | null;
  readonly radius: number;
  /** GameEventListener.DeliveryMode.BY_DISTANCE: told after the others, the nearest first (a sculk catalyst) */
  readonly byDistance?: boolean;
  handle(event: string, src: GSource | null, state: number, x: number, y: number, z: number): boolean;
  /** a mob's listener whose mob has left the world (DynamicGameEventListener.remove) */
  gone?(): boolean;
}
/** VibrationInfo: the event, how far it has to travel, where it happened */
export interface VibInfo { ev: string; d: number; x: number; y: number; z: number }
/** VibrationSystem.Data: the vibration on its way and the ticks it has left, the candidate of this tick (VibrationSelector) */
export interface VibData { cur: VibInfo | null; travel: number; sel: (VibInfo & { tick: number }) | null; reload?: boolean }
export const newVibData = (): VibData => ({ cur: null, travel: 0, sel: null });
/** VibrationSystem.User: what a vibration listener hears and does */
export interface VibUser {
  readonly radius: number;
  /** getPositionSource().getPosition */
  pos(): number[] | null;
  /** getListenableEvents: the game event tag */
  readonly listens: string;
  /** canTriggerAvoidVibration: a sneaking player it does not hear makes AVOID_VIBRATION (sensors and wardens) */
  readonly avoidable?: boolean;
  canReceive(bx: number, by: number, bz: number, event: string, src: GSource | null, state: number): boolean;
  onReceive(bx: number, by: number, bz: number, event: string, src: GSource | null, owner: Target | null, dist: number): void;
  /** calculateTravelTimeInTicks (a tick a block) */
  travelTime?(dist: number): number;
  /** requiresAdjacentChunksToBeTicking */
  readonly adjacent?: boolean;
  /** onDataChanged */
  changed?(): void;
}

export class Vibrations {
  private tags: Record<string, Set<string>> | null = null;
  /** the listeners of block entities by chunk section (EuclideanGameEventListenerRegistry), and those of mobs (they move) */
  private sections = new Map<number, Set<GListener>>(); private placed = new Map<GListener, number>();
  readonly mobListeners = new Set<GListener>();
  /** the entities behind a vibration on its way (VibrationInfo's uuids): kept off the saved data */
  private refs = new WeakMap<object, { src: GSource | null; owner: Target | null }>();
  constructor(private g: Game) {}
  /** the game event tags of the game data (the built in ones for data built before they were bundled) */
  inTag(event: string, tag: string): boolean {
    if (!this.tags) {
      const data = this.g.survival?.gameData?.gameEventTags, t: Record<string, Set<string>> = {};
      for (const k of Object.keys(DEFAULT_TAGS)) t[k] = new Set(data?.[k] ?? DEFAULT_TAGS[k]);
      this.tags = t;
    }
    return this.tags[tag]?.has(event) ?? false;
  }
  private key(x: number, y: number, z: number) { return (((x >> 4) & 0xfff) * 4096 + ((z >> 4) & 0xfff)) * 64 + (((y >> 4) + 8) & 63); }
  /** a block entity's listener comes or goes (GameEventListenerRegistry.register and unregister) */
  add(l: GListener) {
    const p = l.pos(); if (!p) return;
    const k = this.key(Math.floor(p[0]), Math.floor(p[1]), Math.floor(p[2]));
    if (this.placed.get(l) === k) return;
    this.remove(l);
    let set = this.sections.get(k); if (!set) { set = new Set(); this.sections.set(k, set); }
    set.add(l); this.placed.set(l, k);
  }
  remove(l: GListener) { const k = this.placed.get(l); if (k === undefined) return; this.sections.get(k)?.delete(l); this.placed.delete(l); }
  clear() { this.sections.clear(); this.placed.clear(); this.mobListeners.clear(); }

  /**
   * Level.gameEvent (GameEventDispatcher.post): the listeners in the sections around that are close enough hear of it, the
   * ones that want it by distance last, nearest first. `state` is the block it concerns (GameEvent.Context.affectedState)
   */
  post(event: string, x: number, y: number, z: number, src: GSource | null = null, state = -1) {
    const g = this.g, bx = Math.floor(x), by = Math.floor(y), bz = Math.floor(z), r = NOTIFY[event] ?? 16;
    const byDistance: [number, GListener][] = [];
    const visit = (l: GListener) => {
      const p = l.pos(); if (!p) return;
      // EuclideanGameEventListenerRegistry.getPostableListenerPosition: block positions within the listener's radius
      const dx = Math.floor(p[0]) - bx, dy = Math.floor(p[1]) - by, dz = Math.floor(p[2]) - bz;
      if (dx * dx + dy * dy + dz * dz > l.radius * l.radius) return;
      if (l.byDistance) byDistance.push([(p[0] - x) ** 2 + (p[1] - y) ** 2 + (p[2] - z) ** 2, l]);
      else l.handle(event, src, state, x, y, z);
    };
    if (this.sections.size) {
      for (let cx = (bx - r) >> 4; cx <= (bx + r) >> 4; cx++) for (let cz = (bz - r) >> 4; cz <= (bz + r) >> 4; cz++) for (let cy = (by - r) >> 4; cy <= (by + r) >> 4; cy++) {
        const set = this.sections.get(this.key(cx << 4, cy << 4, cz << 4)); if (!set) continue;
        for (const l of [...set]) visit(l);
      }
    }
    for (const l of [...this.mobListeners]) { if (l.gone?.()) this.mobListeners.delete(l); else visit(l); }
    if (byDistance.length) { byDistance.sort((a, b) => a[0] - b[0]); for (const [, l] of byDistance) l.handle(event, src, state, x, y, z); }
    // the allays' own listeners: note blocks they like, songs to dance to
    if (event === 'note_block_play' || event === 'jukebox_play' || event === 'jukebox_stop_play') g.mobs?.gameEvent(event, bx, by, bz);
  }

  /** Level.gameEvent at a block position (at its middle) */
  atBlock(event: string, x: number, y: number, z: number, src: GSource | null = null, state = -1) { this.post(event, x + 0.5, y + 0.5, z + 0.5, src, state); }

  // ---------------- VibrationSystem
  /** User.isValidVibration: an event it listens for, not from a spectator, a sneaking step or a dampened source */
  private valid(user: VibUser, event: string, src: GSource | null, state: number): boolean {
    if (!this.inTag(event, user.listens)) return false;
    if (src) {
      if (isLiving(src)) {
        const pr = src as Target & { spectator?: boolean };
        if (pr.isPlayer && pr.spectator) return false;
        // Entity.isSteppingCarefully: a sneaking player (and a crouching cat)
        if (src.sneaking && this.inTag(event, 'ignore_vibrations_sneaking')) { if (user.avoidable && src.isPlayer) this.g.advancements.plain('avoid_vibration'); return false; }
        if (src instanceof Mob && src.dampensVibrations()) return false;
      } else if (src.dampens) return false;
    }
    return !(state >= 0 && this.g.mobs.world.blockTag(state, 'dampens_vibrations'));
  }
  /** VibrationSystem.Listener.isOccluded */
  occluded(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): boolean { return this.g.mobs.vibrationOccluded(x0, y0, z0, x1, y1, z1); }
  /** VibrationSystem.Listener.handleGameEvent */
  hear(data: VibData, user: VibUser, event: string, src: GSource | null, state: number, x: number, y: number, z: number): boolean {
    if (data.cur) return false;
    if (!this.valid(user, event, src, state)) return false;
    const p = user.pos(); if (!p) return false;
    if (!user.canReceive(Math.floor(x), Math.floor(y), Math.floor(z), event, src, state)) return false;
    if (this.occluded(x, y, z, p[0], p[1], p[2])) return false;
    this.schedule(data, event, src, x, y, z, p);
    return true;
  }
  /** Listener.forceScheduleVibration: something stepped right onto the listener */
  force(data: VibData, user: VibUser, event: string, src: GSource | null, x: number, y: number, z: number) { const p = user.pos(); if (p) this.schedule(data, event, src, x, y, z, p); }
  /** Listener.scheduleVibration and VibrationSelector.addCandidate: of the candidates of one tick the nearest, then the higher frequency */
  private schedule(data: VibData, event: string, src: GSource | null, x: number, y: number, z: number, p: number[]) {
    const now = this.g.gameTime, d = f(Math.hypot(x - p[0], y - p[1], z - p[2])), sel = data.sel;
    if (sel && (sel.tick !== now || !(d < sel.d || (d === sel.d && frequency(event) > frequency(sel.ev))))) return;
    const n = { ev: event, d, x, y, z, tick: now };
    this.refs.set(n, { src, owner: projectileOwner(src) });
    data.sel = n;
  }
  /** VibrationSystem.Ticker.tick: a candidate of an earlier tick sets off; the one on its way arrives when its time is up */
  tick(data: VibData, user: VibUser) {
    const now = this.g.gameTime;
    if (!data.cur && data.sel && data.sel.tick < now) {
      const s = data.sel, cur: VibInfo = { ev: s.ev, d: s.d, x: s.x, y: s.y, z: s.z };
      this.refs.set(cur, this.refs.get(s) ?? { src: null, owner: null });
      data.cur = cur; data.travel = user.travelTime ? user.travelTime(cur.d) : Math.floor(cur.d);
      this.g.effects.vibration(cur.x, cur.y, cur.z, () => user.pos(), data.travel);
      user.changed?.(); data.sel = null; data.reload = false;
    }
    const cur = data.cur; if (!cur) return;
    let changed = data.travel > 0;
    // tryReloadVibrationParticle: after a load the particle is sent again from where it would be by now
    if (data.reload) {
      data.reload = false;
      const p = user.pos() ?? [cur.x, cur.y, cur.z], all = user.travelTime ? user.travelTime(cur.d) : Math.floor(cur.d), a = all > 0 ? 1 - data.travel / all : 1;
      this.g.effects.vibration(cur.x + a * (p[0] - cur.x), cur.y + a * (p[1] - cur.y), cur.z + a * (p[2] - cur.z), () => user.pos(), data.travel);
    }
    data.travel = Math.max(0, data.travel - 1);
    if (data.travel <= 0) changed = this.receive(data, user, cur);
    if (changed) user.changed?.();
  }
  /** Ticker.receiveVibration: the listener takes it in (its source if it is still about, a projectile's owner) */
  private receive(data: VibData, user: VibUser, cur: VibInfo): boolean {
    const ox = Math.floor(cur.x), oy = Math.floor(cur.y), oz = Math.floor(cur.z), p = user.pos();
    const dx = p ? Math.floor(p[0]) : ox, dy = p ? Math.floor(p[1]) : oy, dz = p ? Math.floor(p[2]) : oz;
    if (user.adjacent && !this.adjacentTicking(dx, dz)) return false;
    const ref = this.refs.get(cur) ?? { src: null, owner: null };
    user.onReceive(ox, oy, oz, cur.ev, this.present(ref.src), this.present(ref.owner) as Target | null, f(Math.sqrt((ox - dx) ** 2 + (oy - dy) ** 2 + (oz - dz) ** 2)));
    data.cur = null;
    return true;
  }
  /** VibrationInfo.getEntity: the entity if it is still in the world */
  private present(s: GSource | null): GSource | null {
    if (!s) return null;
    if (s instanceof Mob) return s.removed ? null : s;
    if (!isLiving(s) && s.gone?.()) return null;
    return s;
  }
  /** Ticker.areAdjacentChunksTicking */
  private adjacentTicking(x: number, z: number): boolean {
    const w = this.g.mobs.world, cx = x >> 4, cz = z >> 4;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) if (!w.isLoaded(((cx + i) << 4) + 8, ((cz + j) << 4) + 8)) return false;
    return true;
  }
  /** a saved vibration listener comes back: its vibration on the way is shown again (VibrationSystem.Data.CODEC) */
  restore(o: unknown): VibData {
    const d = newVibData(), v = o as Partial<VibData> | null;
    if (v && typeof v === 'object') {
      if (v.cur && typeof v.cur.ev === 'string') { d.cur = { ev: v.cur.ev, d: +v.cur.d || 0, x: +v.cur.x, y: +v.cur.y, z: +v.cur.z }; d.reload = true; }
      d.travel = Math.max(0, Math.trunc(+(v.travel ?? 0)));
      if (v.sel && typeof v.sel.ev === 'string') d.sel = { ev: v.sel.ev, d: +v.sel.d || 0, x: +v.sel.x, y: +v.sel.y, z: +v.sel.z, tick: +v.sel.tick };
    }
    return d;
  }
}
/** VibrationSystem.getRedstoneStrengthForDistance */
export function strengthForDistance(distance: number, radius: number): number { return Math.max(1, 15 - Math.floor((15 / radius) * distance)); }
