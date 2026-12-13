// The entities as commands see them (Entity for selectors, /kill, /tp, /tag and /execute): one view over the port's own
// kinds of entity, the player, mobs, dropped items, experience orbs, projectiles, vehicles and what hangs on walls.
import { teamName } from './text';
import type { Game } from '../../engine/game';
import type { Mob } from '../mobs/entity';
import type { Display } from '../displays';
import type { Cushion } from '../cushions';

export type Box = [number, number, number, number, number, number];
/** an entity of the world as a command sees it */
export interface Ent {
  /** the EntityType path (zombie, item, player) */
  readonly type: string;
  /** the port's own object */
  readonly ref: object;
  readonly uuid: string;
  readonly isPlayer: boolean;
  readonly x: number; readonly y: number; readonly z: number;
  /** Entity.getYRot and getXRot */
  readonly yaw: number; readonly pitch: number;
  readonly eyeHeight: number;
  /** Entity.isAlive */
  readonly alive: boolean;
  box(): Box;
  /** Entity.getPlainTextName: the custom name, or the name of its type (an item's is the item's) */
  name(): string;
  /** Entity.getDisplayName: the name with its team's prefix, suffix and colour */
  display(): string;
  /** Entity.entityTags (the /tag command) */
  readonly tags: Set<string>;
  /** Entity.kill: a living thing takes the kill damage, anything else is simply gone */
  kill(): void;
  /** Entity.discard: gone, without dying */
  discard(): void;
  /** Entity.teleportTo */
  teleport(x: number, y: number, z: number, yaw: number, pitch: number): void;
}
interface Kind<T extends object> {
  type(o: T): string; pos(o: T): [number, number, number]; rot?(o: T): [number, number]; eye?(o: T): number;
  alive(o: T): boolean; half(o: T): [number, number]; name(o: T): string; kill(o: T): void;
  tp(o: T, x: number, y: number, z: number, yaw: number, pitch: number): void; id(o: T): number;
  /** Entity.discard (what is not alive is gone the same way when killed) */
  discard?(o: T): void;
}
/** a set of tags that writes itself to where it is kept (a mob's saved data) whenever it changes */
class TagSet extends Set<string> {
  sink: ((v: string[]) => void) | null = null;
  add(v: string) { const had = this.has(v); super.add(v); if (!had) this.sink?.([...this]); return this; }
  delete(v: string) { const r = super.delete(v); if (r) this.sink?.([...this]); return r; }
  clear() { super.clear(); this.sink?.([]); }
}
/** the tags kept on an entity of the port (Entity.tags): a mob keeps them in its saved data */
export function tagsOf(o: object): Set<string> {
  const r = o as { cmdTags?: Set<string>; data?: Record<string, unknown> };
  if (r.cmdTags) return r.cmdTags;
  const t = new TagSet(), d = r.data;
  if (d && typeof d === 'object') {
    if (Array.isArray(d.tags)) for (const v of d.tags) if (typeof v === 'string') t.add(v);
    t.sink = (v) => { if (v.length) d.tags = v; else delete d.tags; };
  }
  return (r.cmdTags = t);
}
/** an id that reads like a UUID, from the entity's number within its kind */
const uuidFor = (kind: number, id: number) => `00000000-0000-${(0x4000 + kind).toString(16)}-8000-${id.toString(16).padStart(12, '0')}`;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** UUID.randomUUID: a version 4 uuid */
export function randomUuid(): string {
  const h = (n: number) => Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  return `${h(8)}-${h(4)}-4${h(3)}-${'89ab'[Math.floor(Math.random() * 4)]}${h(3)}-${h(12)}`;
}
/** the same uuid-like text every time for an id of another form (an id saved before ids were uuids) */
function uuidOf(s: string): string {
  let a = 0x811c9dc5, b = 0x01000193, c = 0x9e3779b9, d = 0x85ebca6b;
  for (let i = 0; i < s.length; i++) { const k = s.charCodeAt(i); a = Math.imul(a ^ k, 16777619); b = Math.imul(b ^ k, 2246822519); c = Math.imul(c ^ k, 3266489917); d = Math.imul(d ^ k, 668265263); }
  const x = [a, b, c, d].map((v) => (v >>> 0).toString(16).padStart(8, '0')).join('');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-4${x.slice(13, 16)}-8${x.slice(17, 20)}-${x.slice(20, 32)}`;
}
/** Entity.uuid of what keeps one: a mob's saved id (made when first asked for), a boat's, or one from its number for the rest */
function persistentUuid(o: object, kind: number, id: number): string {
  const r = o as { uuid?: unknown; data?: Record<string, unknown> };
  if (typeof r.uuid === 'string' && r.uuid) return UUID_RE.test(r.uuid) ? r.uuid : uuidOf(r.uuid);
  const d = r.data;
  if (d && typeof d === 'object') {
    if (typeof d.uuid !== 'string' || !d.uuid) d.uuid = randomUuid();
    return UUID_RE.test(d.uuid as string) ? (d.uuid as string) : uuidOf(d.uuid as string);
  }
  return uuidFor(kind, id);
}
/** a mob's uuid (given it now if it had none), as the commands see it */
export function mobUuid(m: { data: Record<string, unknown> }): string { return persistentUuid(m, 1, 0); }
/** a mob's uuid if it has been given one (what its scores are kept under) */
export function mobUuidIfAny(m: { data: Record<string, unknown> }): string | null { return typeof m.data.uuid === 'string' && m.data.uuid ? persistentUuid(m, 1, 0) : null; }

/** set by the game: how an entity's name shows with its team (PlayerTeam.formatNameForTeam) */
let displayHook: ((e: Ent) => string) | null = null;
class View<T extends object> implements Ent {
  readonly uuid: string;
  constructor(readonly ref: T, private k: Kind<T>, kindNo: number, readonly isPlayer = false) { this.uuid = isPlayer ? '00000000-0000-4000-8000-000000000001' : persistentUuid(ref, kindNo, k.id(ref)); }
  get type() { return this.k.type(this.ref); }
  get x() { return this.k.pos(this.ref)[0]; } get y() { return this.k.pos(this.ref)[1]; } get z() { return this.k.pos(this.ref)[2]; }
  get yaw() { return this.k.rot?.(this.ref)[0] ?? 0; } get pitch() { return this.k.rot?.(this.ref)[1] ?? 0; }
  get eyeHeight() { return this.k.eye?.(this.ref) ?? this.k.half(this.ref)[1] * 0.85; }
  get alive() { return this.k.alive(this.ref); }
  box(): Box { const [x, y, z] = this.k.pos(this.ref), [w, h] = this.k.half(this.ref); return [x - w, y, z - w, x + w, y + h, z + w]; }
  name() { return this.k.name(this.ref); }
  display() { return displayHook ? displayHook(this) : this.name(); }
  get tags() { return tagsOf(this.ref); }
  kill() { this.k.kill(this.ref); }
  discard() { if (this.k.discard) this.k.discard(this.ref); else this.k.kill(this.ref); }
  teleport(x: number, y: number, z: number, yaw: number, pitch: number) { this.k.tp(this.ref, x, y, z, yaw, pitch); }
}

/** every entity of the level the player is in, the player first, each kind in the order it was made */
export class Entities {
  private views = new WeakMap<object, Ent>();
  constructor(private g: Game) {
    displayHook = (e) => {
      const sb = g.scoreboard, team = sb?.teamOfHolder(sb.holderOf(e, g.playerName));
      return team ? teamName(team, e.name()) + '\u00a7r' : e.name();
    };
  }
  private view<T extends object>(o: T, k: Kind<T>, n: number, player = false): Ent {
    let v = this.views.get(o); if (!v) { v = new View(o, k, n, player); this.views.set(o, v); } return v;
  }
  private tr(key: string) { return this.g.uiAssets.tr(key); }
  /** the player, as long as it is in the world (a dead player is still listed, not alive) */
  player(): Ent {
    const g = this.g;
    return this.view(g.player, {
      type: () => 'player', pos: (p) => [p.x, p.y, p.z], rot: (p) => [p.yaw, p.pitch], eye: (p) => p.eyeHeight,
      alive: () => !g.survival.dead, half: (p) => [0.3, p.box()[4] - p.box()[1]], name: () => g.playerName, id: () => 1,
      kill: () => g.survival.kill(), tp: (_p, x, y, z, yaw, pitch) => g.teleport(x, y, z, yaw, pitch),
    }, 0, true);
  }
  mob(m: Mob): Ent { return this.view(m, this.mobKind, 1); }
  private mobKind: Kind<Mob> = {
    type: (m) => m.def.type, pos: (m) => [m.x, m.y, m.z], rot: (m) => [m.yRot, m.xRot], eye: (m) => m.eyeHeight,
    alive: (m) => m.alive, half: (m) => { const b = m.box(); return [(b[3] - b[0]) / 2, b[4] - b[1]]; },
    name: (m) => (typeof m.data.customName === 'string' ? m.data.customName : this.tr('entity.minecraft.' + m.def.type)), id: (m) => m.id,
    kill: (m) => { if (m.alive) m.hurt('generic_kill', 3.4e38); }, discard: (m) => { m.removed = true; },
    tp: (m, x, y, z, yaw, pitch) => { m.setPos(x, y, z); m.yRot = m.yRotO = m.yHeadRot = m.yHeadRotO = m.yBodyRot = yaw; m.xRot = m.xRotO = pitch; m.vx = m.vy = m.vz = 0; m.fallDistance = 0; },
  };
  display(d: Display): Ent { return this.view(d, this.displayKind, 15); }
  private displayKind: Kind<Display> = {
    type: (o) => o.type, pos: (o) => [o.x, o.y, o.z], rot: (o) => [o.yRot, o.xRot], alive: (o) => !o.removed, half: (o) => o.half(),
    // (displays and markers have no size; an interaction is its box)
    eye: (o) => (o.type === 'interaction' ? o.ih * 0.85 : 0),
    name: (o) => o.name ?? this.tr('entity.minecraft.' + o.type), id: (o) => o.id, kill: (o) => this.g.displays.remove(o),
    // (a passenger is taken off its vehicle first)
    tp: (o, x, y, z, yaw, pitch) => { o.vehicle = null; o.moveTo(x, y, z, yaw, pitch); },
  };
  cushion(c: Cushion): Ent { return this.view(c, this.cushionKind, 16); }
  private cushionKind: Kind<Cushion> = {
    type: () => 'cushion', pos: (o) => [o.x, o.y, o.z], rot: (o) => [o.yRot, 0], alive: (o) => !o.removed, half: () => [0.5, 0.25], eye: () => 0.2125,
    name: (o) => o.name ?? this.tr('entity.minecraft.cushion'), id: (o) => o.id,
    // (BlockAttachedEntity.kill: gone without dropping anything)
    kill: (o) => { if (this.g.player.vehicle === o) this.g.cushions.dismount(false); o.removed = true; },
    tp: (o, x, y, z, yaw) => { o.x = x; o.y = y; o.z = z; o.yRot = yaw; },
  };
  /** everything there is (Level.getAllEntities) */
  all(): Ent[] {
    const g = this.g, out: Ent[] = [], sv = g.survival;
    if (g.player && sv) out.push(this.player());
    for (const m of g.mobs?.list ?? []) if (!m.removed) out.push(this.mob(m));
    for (const e of sv?.entities?.items ?? []) if (!e.dead) out.push(this.view(e, {
      type: () => 'item', pos: (o) => [o.x, o.y, o.z], alive: (o) => !o.dead, half: () => [0.125, 0.25], eye: () => 0.2125,
      name: (o) => o.stack.name ?? g.stackName(o.stack), id: (o) => o.id, kill: (o) => sv.entities.remove(o),
      tp: (o, x, y, z) => { o.x = o.ox = x; o.y = o.oy = y; o.z = o.oz = z; o.vx = o.vy = o.vz = 0; },
    }, 2));
    for (const o of sv?.orbs?.list ?? []) if (!o.dead) out.push(this.view(o, {
      type: () => 'experience_orb', pos: (r) => [r.x, r.y, r.z], alive: (r) => !r.dead, half: () => [0.25, 0.5], eye: () => 0.425,
      name: () => this.tr('entity.minecraft.experience_orb'), id: (r) => r.id, kill: (r) => { r.dead = true; },
      tp: (r, x, y, z) => { r.x = r.ox = x; r.y = r.oy = y; r.z = r.oz = z; r.vx = r.vy = r.vz = 0; },
    }, 3));
    const pr = g.projectiles;
    if (pr) {
      const moving = <T extends { x: number; y: number; z: number; ox: number; oy: number; oz: number; vx: number; vy: number; vz: number; dead: boolean; id: number }>(type: (o: T) => string, half: [number, number], n: number, rot?: (o: T) => [number, number]): Kind<T> => ({
        type, pos: (o) => [o.x, o.y, o.z], rot, alive: (o) => !o.dead, half: () => half, name: (o) => this.tr('entity.minecraft.' + type(o)), id: (o) => o.id,
        kill: (o) => { o.dead = true; }, tp: (o, x, y, z) => { o.x = o.ox = x; o.y = o.oy = y; o.z = o.oz = z; void n; },
      });
      for (const a of pr.arrows) if (!a.dead) out.push(this.view(a, moving((o) => (o.trident ? 'trident' : o.item === 'spectral_arrow' ? 'spectral_arrow' : 'arrow'), [0.25, 0.5], 4, (o) => [o.yRot, o.xRot]), 4));
      for (const t of pr.tnt) if (!t.dead) out.push(this.view(t, moving(() => 'tnt', [0.49, 0.98], 5), 5));
      const THROWN: Record<string, string> = { snowball: 'snowball', ice_ball: 'ice_ball', egg: 'egg', blue_egg: 'egg', brown_egg: 'egg', ender_pearl: 'ender_pearl', experience_bottle: 'experience_bottle', splash_potion: 'splash_potion', lingering_potion: 'lingering_potion', wind_charge: 'wind_charge' };
      for (const t of pr.thrown) if (!t.dead) out.push(this.view(t, moving((o) => THROWN[o.item] ?? o.item, [0.125, 0.25], 6), 6));
      // (the kinds of AbstractHurtingProjectile: a ghast's or a blaze's fireball, the dragon's, a wither skull, wind charges)
      for (const f of pr.fireballs) if (!f.dead) out.push(this.view(f, moving((o) => (o.small ? 'small_fireball' : o.dragon ? 'dragon_fireball' : o.skull ? 'wither_skull' : o.wind ? (o.breeze ? 'breeze_wind_charge' : 'wind_charge') : 'fireball'), [0.5, 1], 7), 7));
      for (const r of pr.rockets) if (!r.dead) out.push(this.view(r, moving(() => 'firework_rocket', [0.125, 0.25], 8), 8));
      for (const b of pr.bullets) if (!b.dead) out.push(this.view(b, moving(() => 'shulker_bullet', [0.15625, 0.3125], 9), 9));
      for (const t of pr.spits) if (!t.dead) out.push(this.view(t, moving(() => 'llama_spit', [0.125, 0.25], 17), 17));
      // (an eye of ender flying, a cloud of a lingering potion or of the dragon's breath)
      for (const e of pr.eyes) if (!e.dead) { e.id ??= pr.nextId++; out.push(this.view(e as typeof e & { id: number }, moving(() => 'eye_of_ender', [0.125, 0.25], 18), 18)); }
      for (const c of pr.clouds) if (!c.dead) out.push(this.view(c, {
        type: () => 'area_effect_cloud', pos: (o) => [o.x, o.y, o.z], alive: (o) => !o.dead, half: (o) => [o.radius, 0.5], eye: () => 0.425,
        name: () => this.tr('entity.minecraft.area_effect_cloud'), id: (o) => o.id, kill: (o) => { o.dead = true; }, tp: (o, x, y, z) => { o.x = x; o.y = y; o.z = z; },
      }, 19));
    }
    // evoker fangs, falling blocks and ominous item spawners
    for (const fg of g.mobs?.fangs ?? []) if (!fg.dead) out.push(this.view(fg, {
      type: () => 'evoker_fangs', pos: (o) => [o.x, o.y, o.z], rot: (o) => [o.yRot, 0], alive: (o) => !o.dead, half: () => [0.25, 0.8], eye: () => 0.68,
      name: () => this.tr('entity.minecraft.evoker_fangs'), id: (o) => { let n = this.knotIds.get(o); if (n === undefined) this.knotIds.set(o, (n = ++this.knotNo)); return n; }, kill: (o) => { o.dead = true; }, tp: (o, x, y, z) => { o.x = x; o.y = y; o.z = z; },
    }, 20));
    for (const fb of g.sim?.entities ?? []) if (!fb.dead) out.push(this.view(fb, {
      type: () => 'falling_block', pos: (o) => [o.x, o.y, o.z], alive: (o) => !o.dead, half: () => [0.49, 0.98], eye: () => 0.833,
      name: (o) => g.uiAssets.tr('entity.minecraft.falling_block_type', g.uiAssets.tr('block.minecraft.' + g.blocks.name(o.state))), id: (o) => { let n = this.knotIds.get(o); if (n === undefined) this.knotIds.set(o, (n = ++this.knotNo)); return n; },
      kill: (o) => { o.dead = true; }, tp: (o, x, y, z) => { o.x = o.ox = x; o.y = o.oy = y; o.z = o.oz = z; },
    }, 21));
    for (const sp of g.trials?.itemSpawners ?? []) if (!sp.dead) out.push(this.view(sp, {
      type: () => 'ominous_item_spawner', pos: (o) => [o.x, o.y, o.z], alive: (o) => !o.dead, half: () => [0.125, 0.25], eye: () => 0.2125,
      name: () => this.tr('entity.minecraft.ominous_item_spawner'), id: (o) => { let n = this.knotIds.get(o); if (n === undefined) this.knotIds.set(o, (n = ++this.knotNo)); return n; },
      kill: (o) => { o.dead = true; }, tp: (o, x, y, z) => { o.x = x; o.y = y; o.z = z; },
    }, 22));
    for (const b of g.boats?.boats.list ?? []) if (!b.dead) out.push(this.view(b, {
      type: (o) => o.item, pos: (o) => [o.x, o.y, o.z], rot: (o) => [o.yRot, 0], alive: (o) => !o.dead, half: () => [0.6875, 0.5625],
      name: (o) => this.tr('entity.minecraft.' + o.item), id: (o) => o.id, kill: (o) => g.boats.boats.discard(o, false),
      tp: (o, x, y, z, yaw) => { o.x = o.xo = x; o.y = o.yo = y; o.z = o.zo = z; o.yRot = o.yRotO = yaw; o.vx = o.vy = o.vz = 0; },
    }, 10));
    for (const c of g.carts?.carts.list ?? []) if (!c.dead) out.push(this.view(c, {
      type: (o) => o.type, pos: (o) => [o.x, o.y, o.z], rot: (o) => [o.yRot, o.xRot], alive: (o) => !o.dead, half: () => [0.49, 0.7],
      name: (o) => o.name ?? this.tr('entity.minecraft.' + o.type), id: (o) => o.id, kill: (o) => g.carts.carts.discard(o),
      tp: (o, x, y, z, yaw, pitch) => { o.x = o.xo = x; o.y = o.yo = y; o.z = o.zo = z; o.yRot = o.yRotO = yaw; o.xRot = o.xRotO = pitch; o.vx = o.vy = o.vz = 0; },
    }, 11));
    // (what hangs on a wall is gone without dropping anything: BlockAttachedEntity.kill)
    for (const f of g.itemFrames?.list ?? []) if (!f.removed) out.push(this.view(f, {
      type: (o) => (o.glow ? 'glow_item_frame' : 'item_frame'), pos: (o) => [o.x + 0.5, o.y + 0.5 - 0.25, o.z + 0.5], alive: (o) => !o.removed, half: () => [0.25, 0.5],
      name: (o) => this.tr('entity.minecraft.' + (o.glow ? 'glow_item_frame' : 'item_frame')), id: (o) => o.id, kill: (o) => { o.removed = true; }, tp: () => {},
    }, 12));
    for (const p of g.paintings?.list ?? []) if (!p.removed) out.push(this.view(p, {
      type: () => 'painting', pos: (o) => [o.x + 0.5, o.y, o.z + 0.5], alive: (o) => !o.removed, half: () => [0.5, 1],
      name: () => this.tr('entity.minecraft.painting'), id: (o) => o.id, kill: (o) => { o.removed = true; }, tp: () => {},
    }, 13));
    for (const d of g.displays?.list ?? []) if (!d.removed) out.push(this.display(d));
    for (const c of g.cushions?.list ?? []) if (!c.removed) out.push(this.cushion(c));
    // the knots that hold leads on fences (LeashFenceKnotEntity)
    for (const k of g.mobs?.knots ?? []) if (!k.removed) out.push(this.view(k, {
      type: () => 'leash_knot', pos: (o) => [o.px, o.py, o.pz], alive: (o) => !o.removed, half: () => [0.1875, 0.5], eye: () => 0.0625,
      name: () => this.tr('entity.minecraft.leash_knot'), id: (o) => { let n = this.knotIds.get(o); if (n === undefined) this.knotIds.set(o, (n = ++this.knotNo)); return n; }, kill: (o) => { o.removed = true; }, tp: () => {},
    }, 14));
    return out;
  }
  private knotIds = new WeakMap<object, number>(); private knotNo = 0;
  /** the view of one of the port's own things (a mob, the player as mobs see it, a boat, a cart, a knot, a projectile), if it is in the world */
  of(o: unknown): Ent | null {
    if (!o) return null;
    if (o === 'player' || o === this.g.player || (typeof o === 'object' && (o as { isPlayer?: unknown }).isPlayer === true)) return this.player();
    if (typeof o === 'object' && 'def' in (o as object)) return (o as Mob).removed ? null : this.mob(o as Mob);
    return this.all().find((e) => e.ref === o) ?? null;
  }
  /** the entity with this uuid, if it is in the world */
  byUuid(uuid: string): Ent | null { return this.all().find((e) => e.uuid === uuid) ?? null; }
}
