// The entities a server sends (ClientPacketListener's entity packets and ClientLevel's entities): each is known by the id
// the server gave it and is drawn by a puppet of the port's own kind of thing (a Mob for what lives, an item entity, an
// orb), which the session moves and dresses as the packets say. Positions come as absolute values (add_entity,
// teleport_entity, entity_position_sync) or as deltas in 4096ths of a block from the last position the server sent
// (VecDeltaCodec), as one step or a path of steps with their ticks (PositionPath), and are reached over a few ticks
// (LinearInterpolationHandler, SteppedInterpolationHandler); what the client simulates itself (dropped items, orbs) moves
// on its own between the server's corrections.
import type { RemoteSession } from './session';
import type { Reader } from './buf';
import { readDataValues, POSES, type DataContext, type Profile } from './entitydata';
import { applyMobData } from './entitymap';
import type { Mob } from '../game/mobs/entity';
import type { Mannequin } from '../game/mobs/mannequin';
import type { ItemEntity } from '../game/entities';
import type { Orb } from '../game/xporbs';
import type { ItemStack } from '../game/items';
import { mobEquipment } from '../game/cmd/slots';
import { uuidInts, type Tag } from '../game/cmd/tag';
import type { Arrow, Thrown, Fireball, Rocket, PrimedTnt, Bullet, Eye } from '../game/projectiles';
import type { FallingEntity } from '../sim/sim';
import type { Boat } from '../game/boats';
import type { Cart, CartType } from '../game/carts';
import type { Painting } from '../game/paintings';
import type { Frame } from '../game/frames';
import type { Display, DisplayType } from '../game/displays';
import type { Crystal } from '../game/endfight';
import { Knot, type Holder } from '../game/mobs/leash';
import { defaultSkin, type Skin } from './skins';

/** a thing the client moves itself between the server's word (a projectile, primed TNT, a falling block) */
interface Body { x: number; y: number; z: number; ox: number; oy: number; oz: number; vx: number; vy: number; vz: number; dead: boolean; tickCount?: number; yRot?: number; xRot?: number; yRotO?: number; xRotO?: number }
/**
 * how each kind moves on a client (its own tick, MoveSimulationType.SERVER_AND_CLIENT): gravity, what the air leaves of its
 * speed, a push along its flight (fireballs), how big it is, and whether it bounces off the ground (TNT)
 */
const MOTION: Record<string, { g: number; drag: number; accel?: number; size: number; bounce?: boolean; turn?: boolean; rocket?: boolean }> = {
  arrow: { g: 0.05, drag: 0.99, size: 0.5, turn: true }, spectral_arrow: { g: 0.05, drag: 0.99, size: 0.5, turn: true }, trident: { g: 0.05, drag: 0.99, size: 0.5, turn: true },
  snowball: { g: 0.03, drag: 0.99, size: 0.25 }, ice_ball: { g: 0.03, drag: 0.99, size: 0.25 }, egg: { g: 0.03, drag: 0.99, size: 0.25 }, blue_egg: { g: 0.03, drag: 0.99, size: 0.25 }, brown_egg: { g: 0.03, drag: 0.99, size: 0.25 },
  ender_pearl: { g: 0.03, drag: 0.99, size: 0.25 }, splash_potion: { g: 0.05, drag: 0.99, size: 0.25 }, lingering_potion: { g: 0.05, drag: 0.99, size: 0.25 },
  experience_bottle: { g: 0.07, drag: 0.99, size: 0.25 }, llama_spit: { g: 0.06, drag: 0.99, size: 0.25 },
  fireball: { g: 0, drag: 0.95, accel: 0.1, size: 1 }, small_fireball: { g: 0, drag: 0.95, accel: 0.1, size: 0.3125 }, dragon_fireball: { g: 0, drag: 0.95, accel: 0.1, size: 1 },
  wither_skull: { g: 0, drag: 0.95, accel: 0.1, size: 0.3125 }, wind_charge: { g: 0, drag: 1, size: 0.3125 }, breeze_wind_charge: { g: 0, drag: 1, size: 0.3125 },
  shulker_bullet: { g: 0, drag: 1, size: 0.3125 }, eye_of_ender: { g: 0, drag: 1, size: 0.25 }, firework_rocket: { g: 0, drag: 1, size: 0.25, rocket: true },
  tnt: { g: 0.04, drag: 0.98, size: 0.98, bounce: true }, falling_block: { g: 0.04, drag: 0.98, size: 0.98 },
};

/** net.json's entityTypes: width, height, eye height, update interval, tracking range, deltas tracked, fire immune, category */
export type TypeInfo = [number, number, number, number, number, boolean, boolean, string];

type V3 = [number, number, number];
/** PositionPath: where it ends up, and the steps on the way with their ticks (Stepped, which may start at once) */
interface Path { end: V3; steps: { pos: V3; ticks: number }[] | null; now?: boolean }

const wrapDeg = (a: number) => { a %= 360; if (a >= 180) a -= 360; if (a < -180) a += 360; return a; };
const rotLerp = (t: number, a: number, b: number) => a + t * wrapDeg(b - a);
const lerp = (t: number, a: number, b: number) => a + t * (b - a);
const f = Math.fround;
/** VecDeltaCodec.encode and decode */
const enc = (v: number) => Math.round(v * 4096);
const dec = (v: number) => v / 4096;
const EQUIPMENT = ['mainhand', 'offhand', 'feet', 'legs', 'chest', 'head', 'body', 'saddle'];
/** a mannequin's profile that wears a skin that came from a server */
/**
 * the profile a puppet is drawn with: the skin (the default skin of the id where there is none), the model, the cape and the
 * elytra; `patch` (PlayerSkin.with): what a mannequin's profile says over what its textures give
 */
const skinProfile = (s: Skin | null, uuid: string | undefined, patch: { texture?: string; model?: string; cape?: string; elytra?: string } = {}): Tag => {
  const def = uuid ? defaultSkin(uuid) : 'slim/alex';
  const tex = patch.texture ?? s?.tex ?? 'minecraft:entity/player/' + def;
  const model = patch.model ?? (s?.tex ? (s.slim ? 'slim' : 'wide') : def.startsWith('slim') ? 'slim' : 'wide');
  const v = new Map<string, Tag>([['texture', { t: 'string', v: tex }], ['model', { t: 'string', v: model }]]);
  const cape = patch.cape ?? s?.cape, elytra = patch.elytra ?? s?.elytra;
  if (cape) v.set('cape', { t: 'string', v: cape });
  if (elytra) v.set('elytra', { t: 'string', v: elytra });
  return { t: 'compound', v };
};
export { defaultSkin } from './skins';

/**
 * An entity's interpolation (AbstractInterpolationHandler): towards the position and turn the server last gave over a number
 * of steps (Linear), or along the path of steps it gave (Stepped: SteppedInterpolationHandler, 26.4), each step weighed by
 * its ticks (a step of its own by the entity's update interval) and the whole of them walked in the steps the handler has.
 * What the entity moved by itself in between moves the target along with it
 */
class Interp {
  // the target (InterpolationData)
  tx = 0; ty = 0; tz = 0; tyRot = 0; txRot = 0;
  /** Linear: the steps left */
  remaining = 0;
  /** Stepped: the steps queued with the weight each has left, where the walk has got to, the ticks and the weight left */
  queue: { x: number; y: number; z: number; yRot: number; xRot: number; weight: number }[] = [];
  cur = { x: 0, y: 0, z: 0, yRot: 0, xRot: 0 };
  ticksLeft = 0; totalWeight = 0;
  /** where the entity was after the last interpolation (lastPositionAndRotation) */
  lx = 0; ly = 0; lz = 0; lyRot = 0; lxRot = 0;
  /** `steps`: interpolationSteps; `interval`: Stepped's weight of a step of its own (the type's update interval) */
  constructor(readonly stepped: boolean, public steps: number, readonly interval = steps) {}
  get active(): boolean { return this.stepped ? this.ticksLeft > 0 : this.remaining > 0; }
  cancel() { this.remaining = 0; this.queue.length = 0; this.ticksLeft = 0; this.totalWeight = 0; }
  private is(x: number, y: number, z: number, yRot: number, xRot: number) { return this.tx === x && this.ty === y && this.tz === z && this.tyRot === yRot && this.txRot === xRot; }
  /** interpolateTo: a new target (a step of none snaps there) */
  to(e: REntity, p: Path, yRot: number, xRot: number) {
    if (this.steps === 0) { e.snap(p.end[0], p.end[1], p.end[2], yRot, xRot); this.cancel(); return; }
    if (this.active && this.is(p.end[0], p.end[1], p.end[2], yRot, xRot)) return;
    if (!this.stepped) { this.remaining = this.steps; }
    else {
      // (startInterpolating: a path that starts at once drops what was left of the last)
      if (p.now) this.cancel();
      if (!this.active) this.cur = { x: e.x, y: e.y, z: e.z, yRot: e.yRot, xRot: e.xRot };
      const add = (x: number, y: number, z: number, yr: number, xr: number, weight: number) => { this.queue.push({ x, y, z, yRot: yr, xRot: xr, weight }); this.totalWeight = f(this.totalWeight + weight); };
      if (p.end[0] === this.tx && p.end[1] === this.ty && p.end[2] === this.tz) add(p.end[0], p.end[1], p.end[2], yRot, xRot, this.interval);
      else if (!p.steps) add(p.end[0], p.end[1], p.end[2], yRot, xRot, this.interval);
      else if (yRot === this.tyRot && xRot === this.txRot) for (const s of p.steps) add(s.pos[0], s.pos[1], s.pos[2], yRot, xRot, s.ticks);
      else {
        const total = p.steps.reduce((a, s) => a + s.ticks, 0); let off = 0;
        for (const s of p.steps) { off += s.ticks; const a = f(off / total); add(s.pos[0], s.pos[1], s.pos[2], f(rotLerp(a, this.tyRot, yRot)), f(lerp(a, this.txRot, xRot)), s.ticks); }
      }
      this.ticksLeft = this.steps;
    }
    this.tx = p.end[0]; this.ty = p.end[1]; this.tz = p.end[2]; this.tyRot = yRot; this.txRot = xRot;
    this.lx = e.x; this.ly = e.y; this.lz = e.z; this.lyRot = e.yRot; this.lxRot = e.xRot;
  }
  /** interpolate: a tick along the way */
  tick(e: REntity) {
    if (!this.active) { this.cancel(); return; }
    // adjustInterpolationTargetFromDeltas
    const dx = e.x - this.lx, dy = e.y - this.ly, dz = e.z - this.lz;
    if (dx * dx + dy * dy + dz * dz > 1.0e-5) this.addDelta(dx, dy, dz);
    this.addRotation(e.yRot - this.lyRot, e.xRot - this.lxRot);
    if (!this.stepped) {
      const a = 1 / this.remaining;
      e.x = lerp(a, e.x, this.tx); e.y = lerp(a, e.y, this.ty); e.z = lerp(a, e.z, this.tz);
      e.yRot = rotLerp(a, e.yRot, this.tyRot); e.xRot = lerp(a, e.xRot, this.txRot);
      this.remaining--;
    } else {
      // advance at the relative tick speed (1): the weight that much of the ticks left walks, then where the walk is
      const ticks = 1, by = f(f(ticks * this.totalWeight) / this.ticksLeft);
      this.totalWeight = f(this.totalWeight - by); this.ticksLeft = f(this.ticksLeft - ticks);
      if (!this.walk(by)) { this.queue.length = 0; this.ticksLeft = 0; this.totalWeight = 0; }
      const c = this.cur; e.x = c.x; e.y = c.y; e.z = c.z; e.yRot = c.yRot; e.xRot = c.xRot;
    }
    this.lx = e.x; this.ly = e.y; this.lz = e.z; this.lyRot = e.yRot; this.lxRot = e.xRot;
  }
  /** advanceToNextStep: along the queued steps by a weight (false: past the last of them) */
  private walk(by: number): boolean {
    while (this.queue.length) {
      const s = this.queue[0], w = s.weight, c = this.cur;
      if (by < w) {
        const a = f(by / w);
        if (a > 0) { c.x = lerp(a, c.x, s.x); c.y = lerp(a, c.y, s.y); c.z = lerp(a, c.z, s.z); c.yRot = f(rotLerp(a, c.yRot, s.yRot)); c.xRot = f(lerp(a, c.xRot, s.xRot)); }
        s.weight = f(s.weight - by);
        return true;
      }
      by = f(by - w);
      this.cur = { x: s.x, y: s.y, z: s.z, yRot: s.yRot, xRot: s.xRot }; this.queue.shift();
    }
    return false;
  }
  private addDelta(dx: number, dy: number, dz: number) {
    this.tx += dx; this.ty += dy; this.tz += dz;
    for (const s of this.queue) { s.x += dx; s.y += dy; s.z += dz; }
    this.cur.x += dx; this.cur.y += dy; this.cur.z += dz;
  }
  private addRotation(dy: number, dx: number) {
    this.tyRot += dy; this.txRot += dx;
    for (const s of this.queue) { s.yRot += dy; s.xRot += dx; }
    this.cur.yRot += dy; this.cur.xRot += dx;
  }
}

/** what a server's entity is drawn as in the port */
export type Puppet = { kind: 'mob'; mob: Mob } | { kind: 'item'; item: ItemEntity } | { kind: 'orb'; orb: Orb } | { kind: 'body'; body: Body; list: Body[] }
  | { kind: 'boat'; boat: Boat } | { kind: 'cart'; cart: Cart } | { kind: 'painting'; p: Painting } | { kind: 'frame'; f: Frame } | { kind: 'display'; d: Display }
  | { kind: 'crystal'; c: Crystal } | { kind: 'knot'; k: Knot } | { kind: 'none' };

/** a server's entity on this client */
export class REntity {
  x: number; y: number; z: number; ox: number; oy: number; oz: number;
  yRot = 0; xRot = 0; yRotO = 0; xRotO = 0; headYaw = 0;
  vx = 0; vy = 0; vz = 0; onGround = false;
  /** VecDeltaCodec: the position the server's deltas are from */
  base: V3;
  /** the entity data as it came, by index */
  readonly data = new Map<number, unknown>();
  interp: Interp | null;
  puppet: Puppet = { kind: 'none' };
  vehicle: REntity | null = null; passengers: REntity[] = [];
  removed = false;
  /** the vehicle the player drives: this side moves it, and the server's moves of it are not taken (isLocalInstanceAuthoritative) */
  local = false;
  /** Leashable.setDelayedLeashHolderId: the entity holding its lead (0: none) */
  leashedTo = 0;
  /** add_entity's data (a falling block's state, a hanging thing's facing, a projectile's owner) */
  extra = 0;
  constructor(readonly id: number, readonly uuid: string, readonly type: string, readonly info: TypeInfo, x: number, y: number, z: number, living: boolean) {
    this.x = this.ox = x; this.y = this.oy = y; this.z = this.oz = z; this.base = [x, y, z];
    this.interp = interpOf(type, info, living);
  }
  get living(): boolean { return this.puppet.kind === 'mob'; }
  get mob(): Mob | null { return this.puppet.kind === 'mob' ? this.puppet.mob : null; }
  snap(x: number, y: number, z: number, yRot: number, xRot: number) { this.x = x; this.y = y; this.z = z; this.yRot = yRot; this.xRot = xRot; }
  /** Entity.moveOrInterpolateTo */
  moveTo(p: Path | null, yRot: number | null, xRot: number | null) {
    const hasRot = yRot !== null;
    const iy = hasRot ? yRot! : this.interp?.active ? this.interp.tyRot : this.yRot, ix = hasRot ? xRot! : this.interp?.active ? this.interp.txRot : this.xRot;
    const path = p ?? { end: this.interp?.active ? [this.interp.tx, this.interp.ty, this.interp.tz] : [this.x, this.y, this.z], steps: null };
    if (this.interp) { this.interp.to(this, path, iy, ix); return; }
    if (p) { this.x = p.end[0]; this.y = p.end[1]; this.z = p.end[2]; }
    if (hasRot) { this.yRot = yRot!; this.xRot = xRot!; }
  }
  /** a field of entity data by its name (Class.FIELD) */
  field(ents: RemoteEntities, key: string): unknown { const i = ents.indexOf(this.type, key); return i < 0 ? undefined : this.data.get(i); }
}

/** the interpolation a kind gets on a client (createInterpolationHandler) */
function interpOf(type: string, info: TypeInfo, living: boolean): Interp | null {
  if (type === 'experience_orb' || type === 'fishing_bobber' || type === 'minecart' || type.endsWith('_minecart')) return new Interp(false, 3);
  if (type.endsWith('_boat') || type.endsWith('_raft')) return new Interp(false, 3);
  if (type === 'block_display' || type === 'item_display' || type === 'text_display') return new Interp(false, 0);
  // (Player: SteppedInterpolationHandler.create(this, 3), the steps weighed by its update interval; the rest by theirs)
  if (type === 'player') return new Interp(true, 3, Math.max(1, info[3]));
  if (living) return new Interp(true, Math.max(1, info[3]));
  return null;
}

export class RemoteEntities {
  readonly byId = new Map<number, REntity>();
  /** each kind's entity data index by Class.FIELD */
  private fields = new Map<string, Map<string, number>>();
  /** the players the server listed (ClientboundPlayerInfoUpdatePacket): name, profile, game mode, latency, listed */
  readonly players = new Map<string, { name: string; properties: [string, string][]; mode: number; latency: number; listed: boolean; display: unknown | null; order: number; hat: boolean }>();
  constructor(readonly s: RemoteSession, readonly ctx: DataContext) {}
  indexOf(type: string, key: string): number {
    let m = this.fields.get(type);
    if (!m) { m = new Map(); for (const [i, f, , c] of this.s.net.entityData[type] ?? []) m.set(c + '.' + f, i); this.fields.set(type, m); }
    return m.get(key) ?? -1;
  }
  fieldName(type: string, index: number): string {
    for (const [i, f, , c] of this.s.net.entityData[type] ?? []) if (i === index) return c + '.' + f;
    return '';
  }
  get(id: number): REntity | undefined { return this.byId.get(id); }
  /** the puppet of the entity with a UUID, if the client has it */
  mobOf(uuid: string): Mob | null {
    const u = uuid.replace(/-/g, '').toLowerCase();
    for (const e of this.byId.values()) if (e.mob && e.uuid.replace(/-/g, '').toLowerCase() === u) return e.mob;
    return null;
  }
  private typeInfo(type: string): TypeInfo { return this.s.net.entityTypes?.[type] ?? [0.6, 1.8, 1.62, 3, 8, true, false, 'misc']; }

  // ---------------- packets
  /** ClientboundAddEntityPacket and Entity.recreateFromPacket */
  add(r: Reader) {
    const id = r.varInt(), uuid = r.uuid(), type = this.ctx.ids.name('entity_type', r.varInt());
    const x = r.f64(), y = r.f64(), z = r.f64(), [vx, vy, vz] = r.lpVec3(), xRot = r.angle(), yRot = r.angle(), headYaw = r.angle(), extra = r.varInt();
    if (this.byId.has(id)) this.removeOne(id);
    const e = new REntity(id, uuid, type, this.typeInfo(type), x, y, z, type === 'player' || !!this.s.g.mobs?.defs[type]);
    e.yRot = e.yRotO = yRot; e.xRot = e.xRotO = xRot; e.headYaw = headYaw; e.vx = vx; e.vy = vy; e.vz = vz; e.extra = extra;
    this.byId.set(id, e);
    this.makePuppet(e);
  }
  remove(r: Reader) { const n = r.varInt(); for (let i = 0; i < n; i++) this.removeOne(r.varInt()); }
  /** ClientboundMoveEntityPacket: Pos, PosRot or Rot */
  move(r: Reader, pos: boolean, rot: boolean) {
    const id = r.varInt(), e = this.byId.get(id);
    let path: Path | null = null, onGround: boolean;
    if (pos) {
      const props = r.varInt(), steps = props >>> 1; onGround = (props & 1) !== 0;
      const b = e?.base ?? [0, 0, 0], at = (xa: number, ya: number, za: number, from: V3): V3 => (xa === 0 && ya === 0 && za === 0 ? from : [xa === 0 ? from[0] : dec(enc(from[0]) + xa), ya === 0 ? from[1] : dec(enc(from[1]) + ya), za === 0 ? from[2] : dec(enc(from[2]) + za)]);
      if (steps <= 0) { const p = at(r.i16(), r.i16(), r.i16(), b); path = { end: p, steps: null }; }
      else {
        // (VecDelta.Stepped: whether it starts at once, then each step from the one before)
        const now = r.bool(), list: { pos: V3; ticks: number }[] = []; let from = b;
        for (let i = 0; i < steps; i++) { const ticks = r.varInt(), p = at(r.i16(), r.i16(), r.i16(), from); list.push({ pos: p, ticks }); from = p; }
        path = { end: list[list.length - 1].pos, steps: list, now };
      }
    } else onGround = false;
    let yRot: number | null = null, xRot: number | null = null;
    if (rot && pos) { yRot = r.angle(); xRot = r.angle(); }
    if (!pos) { onGround = r.bool(); yRot = r.angle(); xRot = r.angle(); }
    if (!e) return;
    if (path) e.base = path.end;
    if (e.local) return;
    e.moveTo(path, yRot, xRot);
    e.onGround = onGround;
  }
  /** ClientboundTeleportEntityPacket (PositionMoveRotation and the relative parts) */
  teleport(r: Reader) {
    const id = r.varInt(), px = r.f64(), py = r.f64(), pz = r.f64(), dx = r.f64(), dy = r.f64(), dz = r.f64(), yr = r.f32(), xr = r.f32(), rel = r.i32(), onGround = r.bool();
    const e = this.byId.get(id); if (!e) return;
    // ClientPacketListener.setValuesFromPositionPacket
    const x = rel & 1 ? e.x + px : px, y = rel & 2 ? e.y + py : py, z = rel & 4 ? e.z + pz : pz;
    const yRot = rel & 8 ? e.yRot + yr : yr, xRot = rel & 16 ? e.xRot + xr : xr;
    e.vx = rel & 32 ? e.vx + dx : dx; e.vy = rel & 64 ? e.vy + dy : dy; e.vz = rel & 128 ? e.vz + dz : dz;
    e.base = [x, y, z];
    if (e.local) {
      e.snap(x, y, z, yRot, xRot);
      const o = (e.puppet.kind === 'boat' ? e.puppet.boat : e.puppet.kind === 'mob' ? e.puppet.mob : null) as { x: number; y: number; z: number; yRot: number } | null;
      if (o) { o.x = x; o.y = y; o.z = z; o.yRot = yRot; }
      return;
    }
    if (e.interp) e.moveTo({ end: [x, y, z], steps: null }, yRot, xRot); else e.snap(x, y, z, yRot, xRot);
    e.onGround = onGround;
  }
  /** ClientboundEntityPositionSyncPacket: where it really is (far away, it jumps there), and its head's turn (26.4) */
  sync(r: Reader) {
    const id = r.varInt(), kind = r.varInt();
    let path: Path;
    if (kind === 0) path = { end: [r.f64(), r.f64(), r.f64()], steps: null };
    else { const steps = r.list(() => ({ pos: [r.f64(), r.f64(), r.f64()] as V3, ticks: r.varInt() })), now = r.bool(); path = { end: steps.length ? steps[steps.length - 1].pos : [0, 0, 0], steps, now }; }
    const yRot = r.f32(), xRot = r.f32(), yHeadRot = r.f32(), onGround = r.bool();
    const e = this.byId.get(id); if (!e) return;
    e.base = path.end;
    if (e.local) return;
    // (Entity.lerpHeadTo: a living thing's head over three ticks; the rest have none)
    e.headYaw = yHeadRot;
    const m = e.mob; if (m) { m.lerpYHeadRot = yHeadRot; m.lerpHeadSteps = 3; }
    const far = (e.x - path.end[0]) ** 2 + (e.y - path.end[1]) ** 2 + (e.z - path.end[2]) ** 2 > 4096;
    if (far) { e.interp?.cancel(); e.snap(path.end[0], path.end[1], path.end[2], yRot, xRot); e.ox = e.x; e.oy = e.y; e.oz = e.z; }
    else e.moveTo(path, yRot, xRot);
    e.onGround = onGround;
  }
  /** ClientboundRotateHeadPacket: LivingEntity.lerpHeadTo over three ticks */
  head(r: Reader) {
    const id = r.varInt(), yaw = r.angle(), e = this.byId.get(id); if (!e) return;
    e.headYaw = yaw;
    const m = e.mob; if (m) { m.lerpYHeadRot = yaw; m.lerpHeadSteps = 3; }
  }
  /**
   * ClientboundSetEntityMotionPacket, and 26.4's ClientboundAddEntityMotionPacket (`add`: the impulse goes on what it had):
   * Entity.lerpMotion, the player's own motion too (a hit's knockback, a blast's push)
   */
  motion(r: Reader, add = false) {
    const id = r.varInt(), [ix, iy, iz] = r.lpVec3();
    if (id === this.s.playerId) {
      const p = this.s.g.player;
      if (add) { p.vx += ix; p.vy += iy; p.vz += iz; } else { p.vx = ix; p.vy = iy; p.vz = iz; }
      return;
    }
    const e = this.byId.get(id); if (!e) return;
    const vx = add ? e.vx + ix : ix, vy = add ? e.vy + iy : iy, vz = add ? e.vz + iz : iz;
    e.vx = vx; e.vy = vy; e.vz = vz;
    if (e.puppet.kind === 'item') { const it = e.puppet.item; it.vx = vx; it.vy = vy; it.vz = vz; }
    else if (e.puppet.kind === 'orb') { const o = e.puppet.orb; o.vx = vx; o.vy = vy; o.vz = vz; }
    else if (e.local && e.puppet.kind === 'boat') { const b = e.puppet.boat; b.vx = vx; b.vy = vy; b.vz = vz; }
  }
  /** ClientboundSetEntityDataPacket */
  setData(r: Reader) {
    const id = r.varInt(), values = readDataValues(r, this.s.net.serializers, this.ctx);
    if (id === this.s.playerId) { this.s.ownData(values); return; }
    const e = this.byId.get(id); if (!e) return;
    for (const [i, v] of values) e.data.set(i, v);
    this.applyData(e, values);
  }
  /** ClientboundSetEquipmentPacket */
  equipment(r: Reader) {
    const id = r.varInt(), slots: [string, ItemStack | null][] = [];
    for (;;) { const b = r.u8(), st = this.ctx.stacks.optional(r); slots.push([EQUIPMENT[b & 127] ?? 'mainhand', st]); if (!(b & 128)) break; }
    const m = this.byId.get(id)?.mob; if (!m) return;
    for (const [slot, st] of slots) mobEquipment(this.s.g, m, slot)?.set(st);
  }
  /** ClientboundAnimatePacket: 0 the main hand swings, 2 it wakes, 3 the other hand swings, 4 and 5 critical hits */
  animate(r: Reader) {
    const id = r.varInt(), action = r.u8(), e = this.byId.get(id); if (!e) return;
    const m = e.mob, g = this.s.g;
    if (m && (action === 0 || action === 3)) m.swingTime = 0;
    else if (m && action === 2) { delete m.data.bed; delete m.data.bedFacing; }
    else if (action === 4 || action === 5) this.critParticles(e, action === 5 ? 'enchanted_hit' : 'crit');
    void g;
  }
  /** ClientboundHurtAnimationPacket: LivingEntity.animateHurt */
  hurt(r: Reader) {
    const id = r.varInt(); r.f32();
    const m = this.byId.get(id)?.mob; if (m) { m.hurtTime = m.hurtDuration = 10; }
  }
  /** ClientboundDamageEventPacket */
  damage(r: Reader) {
    const id = r.varInt(); r.varInt(); r.varInt(); r.varInt(); r.opt(() => [r.f64(), r.f64(), r.f64()]);
    const m = this.byId.get(id)?.mob; if (m && m.hurtTime <= 0) { m.hurtTime = m.hurtDuration = 10; }
  }
  /** ClientboundEntityEventPacket: what only shows (LivingEntity.handleEntityEvent and the kinds' own) */
  event(r: Reader) {
    const id = r.i32(), ev = r.i8();
    if (id === this.s.playerId) { this.ownEvent(ev); return; }
    const e = this.byId.get(id); if (!e) return;
    const m = e.mob;
    // FireworkRocketEntity.handleEntityEvent(17): the stars of its rocket (ClientLevel.createFireworks)
    if (e.type === 'firework_rocket' && ev === 17 && e.puppet.kind === 'body') {
      const st = (e.puppet.body as unknown as { item: ItemStack }).item;
      this.s.g.projectiles.fireworks(e.x, e.y, e.z, e.vx, e.vy, e.vz, st?.fireworks?.explosions ?? []);
      return;
    }
    // ThrowableBallProjectile and ThrownEgg.handleEntityEvent(3): a snowball, an ice ball or an egg breaks into bits of
    // the item it is
    if (ev === 3 && e.puppet.kind === 'body' && (e.type === 'snowball' || e.type === 'ice_ball' || e.type.endsWith('egg'))) {
      const it = (e.puppet.body as unknown as { item?: unknown }).item, item = typeof it === 'string' ? it : e.type;
      for (let i = 0; i < 8; i++) this.s.g.effects.item(item, e.x, e.y, e.z, 0, 0, 0);
      return;
    }
    if (m) {
      switch (ev) {
        // die: the body tips over (the death sound comes as a sound)
        case 3: m.health = 0; break;
        // the totem of undying
        case 35: this.s.g.effects.spawn('totem_of_undying', m.x, m.y + 1, m.z, 0, 0.5, 0); break;
        // Mob.spawnAnim, makePoofParticles
        case 20: case 60: m.poof(); break;
        // Animal: love hearts
        case 18: for (let i = 0; i < 7; i++) this.s.g.effects.spawn('heart', m.x + (Math.random() * 2 - 1) * m.width, m.y + 0.5 + Math.random() * m.height, m.z + (Math.random() * 2 - 1) * m.width, Math.random() * 0.04 - 0.02, Math.random() * 0.04 - 0.02, Math.random() * 0.04 - 0.02); break;
        // the sheep eats grass, the golem raises its arms, the guardian's spikes... (by kind)
        default: (m as unknown as { handleEvent?: (ev: number) => void }).handleEvent?.(ev); break;
      }
    }
  }
  /** an entity event for the player's own entity (LocalPlayer, Player and LivingEntity.handleEntityEvent) */
  private ownEvent(ev: number) {
    const g = this.s.g, sv = g.survival, p = g.player;
    switch (ev) {
      // the operator level the server gives the player
      case 24: case 25: case 26: case 27: case 28: this.s.permissionLevel = ev - 24; break;
      case 9: sv.remoteFinishUse(); break;
      case 22: case 23: this.s.reducedDebugInfo = ev === 22; g.rules.reducedDebugInfo = ev === 22; break;
      // the totem of undying: its particles, its sound and the item rising before the eyes (ClientPacketListener.findTotem)
      case 35: {
        g.effects.trackingEmitter('totem_of_undying', p, 30);
        g.sounds.play('item.totem.use', 1, 1, [p.x, p.y, p.z], 'player');
        const inv = sv.inv, held = [inv.items[inv.selected], inv.items[40]].find((s) => s && g.itemData.get(s.id, 'death_protection')) ?? { id: 'totem_of_undying', count: 1 };
        g.hand.activate(held);
        break;
      }
      // LivingEntity.breakItem for a slot: its sound and crumbs of it
      case 47: case 48: case 49: case 50: case 51: case 52: {
        const inv = sv.inv, slot = ev === 47 ? inv.selected : ev === 48 ? 40 : 39 - (ev - 49), s = inv.items[slot];
        if (s) { g.sounds.play(g.itemData.get(s.id, 'break_sound') ?? 'entity.item.break', 0.8, 0.8 + Math.random() * 0.4, [p.x, p.y, p.z], 'player'); sv.itemParticles(s.id, 5); }
        break;
      }
      // a portal's purple bits (the teleport of a chorus fruit or an ender pearl)
      case 46: for (let i = 0; i < 128; i++) { const t = i / 127; g.effects.spawn('portal', p.x + (Math.random() - 0.5) * 0.6, p.y + Math.random() * 1.8, p.z + (Math.random() - 0.5) * 0.6, (Math.random() - 0.5) * 0.2, (Math.random() - 0.5) * 0.2, (Math.random() - 0.5) * 0.2); void t; } break;
      default: break;
    }
  }
  /** ClientboundProjectilePowerPacket: a fireball's push (AbstractHurtingProjectile.accelerationPower) */
  power(id: number, power: number) {
    const e = this.byId.get(id); if (!e || e.puppet.kind !== 'body') return;
    (e.puppet.body as unknown as { power?: number }).power = power;
  }
  /** ClientboundSetEntityLinkPacket: what holds a leashed mob's (or boat's) lead (0: nothing) */
  link(src: number, dst: number) {
    const e = this.byId.get(src); if (!e) return;
    e.leashedTo = dst; this.leash(e);
  }
  /** Leashable.getLeashHolder on a client: the holder by its id, looked up anew (it may come later, or go) */
  private leash(e: REntity) {
    let h: Holder | null = null;
    if (e.leashedTo === this.s.playerId) h = 'player';
    else if (e.leashedTo) {
      const t = this.byId.get(e.leashedTo);
      if (t?.puppet.kind === 'mob') h = t.puppet.mob; else if (t?.puppet.kind === 'knot') h = t.puppet.k; else if (t?.puppet.kind === 'boat') h = t.puppet.boat;
    }
    if (e.puppet.kind === 'mob') e.puppet.mob.leash = h; else if (e.puppet.kind === 'boat') e.puppet.boat.leash = h;
  }

  /** ClientboundSetPassengersPacket */
  passengers(r: Reader) {
    const id = r.varInt(), ids = r.list(() => r.varInt()), e = this.byId.get(id);
    if (!e) return;
    for (const p of e.passengers) if (p.vehicle === e) p.vehicle = null;
    e.passengers = [];
    for (const pid of ids) {
      if (pid === this.s.playerId) continue;
      const p = this.byId.get(pid); if (!p) continue;
      p.vehicle = e; e.passengers.push(p);
    }
    // (the player: on, or off what it rode)
    if (ids.includes(this.s.playerId)) this.s.ride.set(e);
    else if (this.s.ride.vehicle === e) this.s.ride.set(null);
  }
  /** ClientboundTakeItemEntityPacket: the stack flies to whoever took it (ItemPickupParticle) */
  take(r: Reader) {
    const itemId = r.varInt(), byId = r.varInt(), amount = r.varInt(), e = this.byId.get(itemId);
    if (!e) return;
    const g = this.s.g, snd = g.sounds, silent = e.field(this, 'Entity.DATA_SILENT') === true;
    if (e.type === 'experience_orb') { if (!silent) snd.play('entity.experience_orb.pickup', 0.1, (Math.random() - Math.random()) * 0.35 + 0.9, [e.x, e.y, e.z]); }
    else if (!silent) snd.play('entity.item.pickup', 0.2, (Math.random() - Math.random()) * 1.4 + 2.0, [e.x, e.y, e.z]);
    // (as it looks now, flying to whoever took it: this player, or a living entity the server sent)
    const to = byId === this.s.playerId ? g.player : this.byId.get(byId)?.mob ?? null, P = e.puppet;
    if (to) {
      if (P.kind === 'item') { if (!P.item.hidden && P.item.stack.count > 0) g.pickedUp({ kind: 'item', e: P.item, count: P.item.stack.count }, to); }
      else if (P.kind === 'orb') g.pickedUp({ kind: 'orb', o: P.orb }, to);
      else if (P.kind === 'body' && (e.type === 'arrow' || e.type === 'spectral_arrow' || e.type === 'trident')) g.pickedUp({ kind: 'arrow', a: P.body as Arrow }, to);
    }
    if (e.type === 'experience_orb') return;
    if (e.puppet.kind === 'item') { const st = e.puppet.item.stack; if (st.count > 0) st.count -= amount; if (st.count <= 0) this.removeOne(itemId); }
    else this.removeOne(itemId);
  }

  // ---------------- the players the server lists
  /** ClientboundPlayerInfoUpdatePacket: an EnumSet of actions (a byte), then each entry's values for them */
  playerInfo(r: Reader) {
    const actions = r.u8(), n = r.varInt();
    for (let i = 0; i < n; i++) {
      const uuid = r.uuid();
      let p = this.players.get(uuid);
      if (actions & 1) {
        const name = r.str(16), properties: [string, string][] = [];
        const np = r.varInt(); for (let k = 0; k < np; k++) { const key = r.str(64), v = r.str(32767); r.opt(() => r.str(1024)); properties.push([key, v]); }
        p = { name, properties, mode: 0, latency: 0, listed: false, display: null, order: 0, hat: true };
        this.players.set(uuid, p);
        this.seenPlayers.set(uuid, name);
        this.s.skins.request(uuid, properties);
        (this.s.g.ui.screen as { playersChanged?(): void } | null)?.playersChanged?.();
      }
      const q = p ?? { name: '', properties: [], mode: 0, latency: 0, listed: false, display: null, order: 0, hat: true };
      // RemoteChatSession.Data: the session id, the key's expiry, the key and its signature
      if (actions & 2) r.opt(() => { r.uuid(); r.i64(); r.byteArray(); r.byteArray(); });
      if (actions & 4) q.mode = r.varInt();
      if (actions & 8) q.listed = r.bool();
      if (actions & 16) q.latency = r.varInt();
      if (actions & 32) q.display = r.opt(() => this.s.component(r));
      if (actions & 64) q.order = r.varInt();
      if (actions & 128) q.hat = r.bool();
    }
  }
  /** a player's skin came: the puppets of that player wear it */
  skinReady(uuid: string, skin: Skin) {
    for (const e of this.byId.values()) if (e.type === 'player' && e.mob && e.uuid.replace(/-/g, '').toLowerCase() === uuid) (e.mob as unknown as Mannequin).profile = skinProfile(skin, e.uuid);
  }
  playerInfoRemove(r: Reader) {
    for (const id of r.list(() => r.uuid())) this.players.delete(id);
    (this.s.g.ui.screen as { playersChanged?(): void } | null)?.playersChanged?.();
  }
  /** ClientPacketListener.seenPlayers: every player listed since joining, by id (their names) */
  readonly seenPlayers = new Map<string, string>();

  // ---------------- puppets
  private makePuppet(e: REntity) {
    const g = this.s.g, type = e.type;
    if (type === 'player') {
      const info = this.players.get(e.uuid), m = g.mobs.puppet('mannequin', e.x, e.y, e.z);
      if (!m) return;
      const man = m as unknown as Mannequin;
      man.profile = skinProfile(this.s.skins.get(e.uuid) ?? null, e.uuid);
      man.description = null;
      m.data.customName = info?.name ?? 'Player'; m.data.nameVisible = true; m.data.remotePlayer = e.uuid; m.data.remoteName = info?.name ?? 'Player';
      this.livingInit(e, m);
      return;
    }
    if (g.mobs.defs[type]) {
      const m = g.mobs.puppet(type, e.x, e.y, e.z); if (!m) return;
      this.livingInit(e, m);
      return;
    }
    if (type === 'item') {
      const it = g.survival.entities.spawn(e.x, e.y, e.z, { id: 'stone', count: 1 }, e.vx, e.vy, e.vz, 32767);
      it.remote = true; it.hidden = true;
      e.puppet = { kind: 'item', item: it };
      return;
    }
    if (type === 'experience_orb') {
      const o = g.survival.orbs.spawn(e.x, e.y, e.z, 1); o.vx = e.vx; o.vy = e.vy; o.vz = e.vz; o.remote = true;
      e.puppet = { kind: 'orb', orb: o };
      return;
    }
    const body = this.makeBody(e);
    if (body) { const [b, list] = body; e.puppet = { kind: 'body', body: b, list }; return; }
    // the rest: vehicles, what hangs on walls, displays, crystals, lightning
    const bx = Math.floor(e.x), by = Math.floor(e.y), bz = Math.floor(e.z);
    if (type.endsWith('_boat') || type.endsWith('_raft')) { const b = g.boats.boats.add(type, e.x, e.y, e.z, e.yRot); if (b) e.puppet = { kind: 'boat', boat: b }; return; }
    if (type === 'minecart' || type.endsWith('_minecart')) { const c = g.carts.carts.add(type as CartType, e.x, e.y, e.z); c.yRot = c.yRotO = e.yRot; c.xRot = c.xRotO = e.xRot; e.puppet = { kind: 'cart', cart: c }; return; }
    if (type === 'painting') { const pt: Painting = { id: -e.id, x: bx, y: by, z: bz, dir: e.extra, variant: '', check: 0, removed: false }; g.paintings.list.push(pt); e.puppet = { kind: 'painting', p: pt }; return; }
    if (type === 'item_frame' || type === 'glow_item_frame') {
      const f: Frame = { id: -e.id, glow: type === 'glow_item_frame', x: bx, y: by, z: bz, dir: e.extra, item: null, rotation: 0, dropChance: 1, fixed: false, invisible: false, check: 0, removed: false };
      g.itemFrames.list.push(f); e.puppet = { kind: 'frame', f }; return;
    }
    if (type === 'block_display' || type === 'item_display' || type === 'text_display' || type === 'interaction' || type === 'marker') {
      const d = g.displays.add(type as DisplayType, e.x, e.y, e.z); d.yRot = d.cyRot = d.cyRotO = e.yRot; d.xRot = d.cxRot = d.cxRotO = e.xRot; d.data.remote = e.id;
      e.puppet = { kind: 'display', d }; return;
    }
    // LeashFenceKnotEntity: the knot on the fence post its block is
    if (type === 'leash_knot') { const k = new Knot(bx, by, bz); g.mobs.knots.push(k); e.puppet = { kind: 'knot', k }; return; }
    if (type === 'end_crystal') { const c: Crystal = { id: -e.id, x: e.x, y: e.y, z: e.z, time: Math.floor(Math.random() * 100000), showBottom: true, beam: null, invulnerable: false, dead: false }; g.endFight.list.push(c); e.puppet = { kind: 'crystal', c }; return; }
    if (type === 'lightning_bolt') { g.weather.bolts.push({ x: e.x, y: e.y, z: e.z, life: 2, seed: BigInt(Math.floor(Math.random() * 2 ** 31)), flashes: Math.floor(Math.random() * 3) + 1, visualOnly: true, dead: false, fires: 0, hit: new Set(), cause: false }); return; }
  }
  /** a projectile, a primed TNT or a falling block of the port's own, for the renderer that draws its kind */
  private makeBody(e: REntity): [Body, Body[]] | null {
    const g = this.s.g, P = g.projectiles, t = e.type;
    const at = { id: -e.id, x: e.x, y: e.y, z: e.z, ox: e.x, oy: e.y, oz: e.z, vx: e.vx, vy: e.vy, vz: e.vz, dead: false, tickCount: 0 };
    const rot = { yRot: e.yRot, xRot: e.xRot, yRotO: e.yRot, xRotO: e.xRot };
    switch (t) {
      case 'arrow': case 'spectral_arrow': case 'trident': {
        const a: Arrow = { ...at, ...rot, inGround: false, inGroundTime: 0, life: 0, shake: 0, baseDamage: 2, crit: false, pickup: 0, owner: null, leftOwner: true, fireTicks: 0, item: t, lastState: 0 };
        if (t === 'trident') a.trident = { stack: { id: 'trident', count: 1 }, loyalty: 0, dealt: false, returning: false, ret: 0 };
        P.arrows.push(a); return [a, P.arrows as Body[]];
      }
      case 'snowball': case 'ice_ball': case 'egg': case 'blue_egg': case 'brown_egg': case 'ender_pearl': case 'splash_potion': case 'lingering_potion': case 'experience_bottle': {
        const th: Thrown = { ...at, item: t, potion: 'water', owner: null, leftOwner: true };
        P.thrown.push(th); return [th, P.thrown as Body[]];
      }
      case 'llama_spit': { const th: Thrown = { ...at, item: 'llama_spit', potion: '', owner: null, leftOwner: true }; P.spits.push(th); return [th, P.spits as Body[]]; }
      case 'fireball': case 'small_fireball': case 'dragon_fireball': case 'wind_charge': case 'breeze_wind_charge': case 'wither_skull': {
        const b: Fireball = { ...at, small: t !== 'fireball' && t !== 'dragon_fireball', power: 1, accel: 0.1, owner: null, leftOwner: true };
        if (t === 'dragon_fireball') b.dragon = true;
        if (t === 'wind_charge' || t === 'breeze_wind_charge') { b.wind = true; b.breeze = t === 'breeze_wind_charge'; }
        if (t === 'wither_skull') b.skull = { dangerous: false, ...rot };
        P.fireballs.push(b); return [b, P.fireballs as Body[]];
      }
      case 'firework_rocket': {
        const r: Rocket = { ...at, ...rot, life: 0, lifetime: 1 << 30, item: { id: 'firework_rocket', count: 1 }, angled: false, owner: null, leftOwner: true, hcol: false };
        P.rockets.push(r); return [r, P.rockets as Body[]];
      }
      case 'shulker_bullet': {
        const u: Bullet = { ...at, ...rot, owner: null, target: null, leftOwner: true, dir: -1, steps: 0, tdx: 0, tdy: 0, tdz: 0 };
        P.bullets.push(u); return [u, P.bullets as Body[]];
      }
      case 'eye_of_ender': {
        const ey: Eye = { ...at, tx: e.x, ty: e.y, tz: e.z, life: 0, survive: false, item: { id: 'ender_eye', count: 1 } };
        P.eyes.push(ey); return [ey as Body, P.eyes as Body[]];
      }
      case 'tnt': { const n: PrimedTnt = { ...at, fuse: 80, owner: null, onGround: false }; P.tnt.push(n); return [n, P.tnt as Body[]]; }
      case 'falling_block': {
        // (add_entity's data is the block's state)
        const f: FallingEntity = { ...at, state: e.extra, time: 0, onGround: false };
        g.sim.entities.push(f); return [f as Body, g.sim.entities as Body[]];
      }
    }
    return null;
  }
  private livingInit(e: REntity, m: Mob) {
    m.remoteId = e.id;
    // (the server's uuid: what its scores and team are kept under)
    m.data.uuid = e.uuid;
    m.yRot = m.yRotO = e.yRot; m.xRot = m.xRotO = e.xRot;
    m.yHeadRot = m.yHeadRotO = m.yBodyRot = m.yBodyRotO = e.headYaw;
    m.lerpYHeadRot = e.headYaw;
    m.health = m.maxHealth;
    e.puppet = { kind: 'mob', mob: m };
  }
  private removeOne(id: number) {
    const e = this.byId.get(id); if (!e) return;
    this.byId.delete(id); e.removed = true;
    for (const p of e.passengers) if (p.vehicle === e) p.vehicle = null;
    if (e.vehicle) e.vehicle.passengers = e.vehicle.passengers.filter((p) => p !== e);
    if (this.s.ride.vehicle === e) this.s.ride.set(null);
    const g = this.s.g;
    switch (e.puppet.kind) {
      case 'mob': e.puppet.mob.removed = true; break;
      case 'item': g.survival.entities.remove(e.puppet.item); break;
      case 'orb': e.puppet.orb.dead = true; e.puppet.orb.remote = false; break;
      case 'body': { const b = e.puppet.body, l = e.puppet.list; b.dead = true; const i = l.indexOf(b); if (i >= 0) l.splice(i, 1); break; }
      case 'boat': { const b = e.puppet.boat; b.dead = true; const l = g.boats.boats.list, i = l.indexOf(b); if (i >= 0) l.splice(i, 1); break; }
      case 'cart': { const c = e.puppet.cart; c.dead = true; const l = g.carts.carts.list, i = l.indexOf(c); if (i >= 0) l.splice(i, 1); break; }
      case 'painting': { const pt = e.puppet.p; pt.removed = true; g.paintings.list = g.paintings.list.filter((q) => q !== pt); break; }
      case 'frame': { const f = e.puppet.f; f.removed = true; g.itemFrames.list = g.itemFrames.list.filter((q) => q !== f); break; }
      case 'display': g.displays.remove(e.puppet.d); break;
      case 'crystal': { const c = e.puppet.c; c.dead = true; g.endFight.list = g.endFight.list.filter((q) => q !== c); break; }
      case 'knot': { const k = e.puppet.k; k.removed = true; g.mobs.knots = g.mobs.knots.filter((q) => q !== k); break; }
    }
  }
  /** all gone (a new dimension, the end of the session) */
  clear() { this.s.ride.set(null); for (const id of [...this.byId.keys()]) this.removeOne(id); }

  // ---------------- data
  private applyData(e: REntity, values: [number, unknown][]) {
    switch (e.puppet.kind) {
      case 'mob': {
        const m = e.puppet.mob;
        for (const [i, v] of values) applyMobData(this, e, m, this.fieldName(e.type, i), v);
        return;
      }
      case 'item': {
        const st = e.field(this, 'ItemEntity.DATA_ITEM') as ItemStack | null | undefined;
        if (st) { e.puppet.item.stack = st; e.puppet.item.hidden = false; }
        return;
      }
      case 'orb': { const v = e.field(this, 'ExperienceOrb.DATA_VALUE'); if (typeof v === 'number') e.puppet.orb.value = v; return; }
      case 'body': {
        const b = e.puppet.body as unknown as Record<string, any>;
        for (const [i] of values) {
          const v = e.data.get(i);
          switch (this.fieldName(e.type, i)) {
            case 'AbstractArrow.IN_GROUND': b.inGround = v === true; if (v === true) { b.vx = b.vy = b.vz = 0; } break;
            case 'AbstractArrow.ID_FLAGS': b.crit = ((v as number) & 1) !== 0; break;
            case 'ThrownTrident.ID_LOYALTY': if (b.trident) b.trident.loyalty = v as number; break;
            case 'ThrowableItemProjectile.DATA_ITEM_STACK': case 'EyeOfEnder.DATA_ITEM_STACK': {
              const st = v as ItemStack | null; if (!st) break;
              if (e.type === 'eye_of_ender') b.item = st; else { b.item = st.id; if (st.potion) b.potion = st.potion; }
              break;
            }
            case 'FireworkRocketEntity.DATA_ID_FIREWORKS_ITEM': if (v) b.item = v; break;
            case 'FireworkRocketEntity.DATA_ATTACHED_TO_TARGET': b.attached = v !== null; break;
            case 'FireworkRocketEntity.DATA_SHOT_AT_ANGLE': b.angled = v === true; break;
            case 'WitherSkull.DATA_DANGEROUS': if (b.skull) b.skull.dangerous = v === true; break;
            case 'PrimedTnt.DATA_FUSE_ID': b.fuse = v as number; break;
          }
        }
        return;
      }
      case 'boat': case 'cart': {
        const o = (e.puppet.kind === 'boat' ? e.puppet.boat : e.puppet.cart) as unknown as Record<string, any>;
        for (const [i] of values) {
          const v = e.data.get(i);
          switch (this.fieldName(e.type, i)) {
            case 'VehicleEntity.DATA_ID_HURT': o.hurtTime = v; break;
            case 'VehicleEntity.DATA_ID_HURTDIR': o.hurtDir = v; break;
            case 'VehicleEntity.DATA_ID_DAMAGE': o.damage = v; break;
            case 'AbstractBoat.DATA_ID_PADDLE_LEFT': o.paddle[0] = v === true; break;
            case 'AbstractBoat.DATA_ID_PADDLE_RIGHT': o.paddle[1] = v === true; break;
            case 'AbstractBoat.DATA_ID_BUBBLE_TIME': o.bubbleTime = v; break;
            case 'AbstractMinecart.DATA_ID_CUSTOM_DISPLAY_BLOCK': o.display = v ?? undefined; break;
            case 'AbstractMinecart.DATA_ID_DISPLAY_OFFSET': o.displayOffset = v; break;
            case 'MinecartFurnace.DATA_ID_FUEL': o.fuel = v === true ? 1 : 0; break;
          }
        }
        return;
      }
      case 'painting': { const v = e.field(this, 'Painting.DATA_PAINTING_VARIANT_ID'); if (typeof v === 'string') e.puppet.p.variant = v.replace(/^minecraft:/, ''); return; }
      case 'frame': {
        const f = e.puppet.f, st = e.field(this, 'ItemFrame.DATA_ITEM'), rot = e.field(this, 'ItemFrame.DATA_ROTATION'), fl = e.field(this, 'Entity.DATA_SHARED_FLAGS_ID');
        if (st !== undefined) f.item = (st as ItemStack | null) ?? null;
        if (typeof rot === 'number') f.rotation = rot;
        if (typeof fl === 'number') f.invisible = (fl & 32) !== 0;
        return;
      }
      case 'display': { applyDisplayData(this, e, e.puppet.d, values); return; }
      case 'crystal': {
        const c = e.puppet.c, beam = e.field(this, 'EndCrystal.DATA_BEAM_TARGET'), bottom = e.field(this, 'EndCrystal.DATA_SHOW_BOTTOM');
        if (beam !== undefined) c.beam = (beam as number[] | null) ?? null;
        if (typeof bottom === 'boolean') c.showBottom = bottom;
        return;
      }
    }
  }
  /**
   * ClientMannequin.updateSkin: a mannequin's profile from the server as the mannequin keeps it (ResolvableProfile: the name,
   * the id, the properties, the patch); PlayerSkinRenderCache draws it with the default skin of its id (else Alex's) until
   * the textures its properties name have come, or those of the player its name or id alone was looked up as
   */
  profileSkin(m: Mob, p: Profile) {
    const v = new Map<string, Tag>(), ints = p.id ? uuidInts(p.id) : null;
    if (p.name) v.set('name', { t: 'string', v: p.name });
    if (ints) v.set('id', { t: 'int_array', v: ints });
    if (p.properties.length) v.set('properties', { t: 'list', v: p.properties.map(([k, val]): Tag => ({ t: 'compound', v: new Map<string, Tag>([['name', { t: 'string', v: k }], ['value', { t: 'string', v: val }]]) })) });
    for (const [k, val] of [['texture', p.texture], ['model', p.model], ['cape', p.cape], ['elytra', p.elytra]] as const) if (val) v.set(k, { t: 'string', v: val });
    (m as unknown as Mannequin).profile = { t: 'compound', v };
  }
  private critParticles(e: REntity, kind: string) {
    const fx = this.s.g.effects, h = e.info[1];
    for (let i = 0; i < 16; i++) {
      const xa = Math.random() * 2 - 1, ya = Math.random() * 2 - 1, za = Math.random() * 2 - 1;
      if (xa * xa + ya * ya + za * za > 1) continue;
      fx.spawn(kind, e.x + (e.info[0] * xa) / 4, e.y + h / 2 + (h * ya) / 4, e.z + (e.info[0] * za) / 4, xa, ya + 0.2, za);
    }
  }

  // ---------------- the tick
  /**
   * a body's own tick on a client: from where the entity is now (the server's word and the interpolation), it falls, slows,
   * runs into blocks, turns towards its flight; primed TNT burns down
   */
  private moveBody(e: REntity, b: Body) {
    const m = MOTION[e.type], sim = this.s.g.sim;
    b.ox = b.x; b.oy = b.y; b.oz = b.z; b.tickCount = (b.tickCount ?? 0) + 1;
    if (b.yRot !== undefined) { b.yRotO = b.yRot; b.xRotO = b.xRot; }
    const rb = b as unknown as Record<string, any>;
    if (e.type === 'tnt' && rb.fuse > 0) rb.fuse--;
    if (rb.inGround || !m) { b.x = e.x; b.y = e.y; b.z = e.z; return; }
    let { vx, vy, vz } = e;
    if (m.rocket && !rb.angled && !rb.attached) { vx *= 1.15; vz *= 1.15; vy += 0.04; }
    if (m.accel) { const l = Math.hypot(vx, vy, vz); if (l > 1.0e-7) { vx += (vx / l) * m.accel; vy += (vy / l) * m.accel; vz += (vz / l) * m.accel; } }
    const h = m.size / 2, box = [e.x - h, e.y, e.z - h, e.x + h, e.y + m.size, e.z + h];
    const mv = sim.collideBox(box, vx, vy, vz);
    const hitY = Math.abs(mv[1] - vy) > 1e-9, hitX = Math.abs(mv[0] - vx) > 1e-9, hitZ = Math.abs(mv[2] - vz) > 1e-9;
    e.x += mv[0]; e.y += mv[1]; e.z += mv[2];
    if (m.turn && !(hitX || hitY || hitZ)) {
      // Projectile.updateRotation: a fifth of the way towards where it flies (atan2 of x over z for the yaw)
      const yr = (Math.atan2(vx, vz) * 180) / Math.PI, xr = (Math.atan2(vy, Math.hypot(vx, vz)) * 180) / Math.PI;
      e.yRot = turnTo(e.yRot, yr); e.xRot = turnTo(e.xRot, xr);
    }
    if (hitX) vx = 0; if (hitZ) vz = 0;
    if (hitY) { if (m.bounce && vy < 0) { vx *= 0.7; vz *= 0.7; vy *= -0.5; } else vy = 0; }
    vx *= m.drag; vy *= m.drag; vz *= m.drag; vy -= m.g;
    if (m.bounce && hitY) { vy += m.g; }
    e.vx = vx; e.vy = vy; e.vz = vz;
    b.x = e.x; b.y = e.y; b.z = e.z; b.vx = vx; b.vy = vy; b.vz = vz;
    if (b.yRot !== undefined) { b.yRot = e.yRot; b.xRot = e.xRot; }
    if (rb.skull) { rb.skull.yRotO = rb.skull.yRot; rb.skull.xRotO = rb.skull.xRot; rb.skull.yRot = e.yRot; rb.skull.xRot = e.xRot; }
  }
  /** LightningBolt.tick on a client: the thunder at once, the flashes of the sky, then gone */
  private tickBolts() {
    const w = this.s.g.weather, snd = this.s.g.sounds;
    for (const b of w.bolts) {
      if (b.life === 2) { snd.play('entity.lightning_bolt.thunder', 10000, 0.8 + Math.random() * 0.2, [b.x, b.y, b.z]); snd.play('entity.lightning_bolt.impact', 2, 0.5 + Math.random() * 0.2, [b.x, b.y, b.z]); }
      b.life--;
      if (b.life < 0) { if (b.flashes === 0) { b.dead = true; continue; } if (b.life < -Math.floor(Math.random() * 10)) { b.flashes--; b.life = 1; b.seed = BigInt(Math.floor(Math.random() * 2 ** 31)); } }
      if (b.life >= 0) w.skyFlash = 2;
    }
    if (w.bolts.some((b) => b.dead)) w.bolts = w.bolts.filter((b) => !b.dead);
  }
  /** ClientLevel.tickEntities: each entity's commonTick (old position, interpolation), then its own tick */
  tick() {
    const g = this.s.g, sv = g.survival;
    // (the mobs the server took away leave the list: the local mob tick that would do it does not run)
    if (g.mobs.list.some((m) => m.removed)) g.mobs.list = g.mobs.list.filter((m) => !m.removed);
    // TickRateManager.isEntityFrozen: while the server's world is frozen only players and what carries the player go on
    if (!g.tickRate.runs) {
      for (const e of this.byId.values()) { e.ox = e.x; e.oy = e.y; e.oz = e.z; e.yRotO = e.yRot; e.xRotO = e.xRot; }
      for (const e of this.byId.values()) if (e.type === 'player' && e.puppet.kind === 'mob') { e.interp?.tick(e); const m = e.puppet.mob; m.ox = m.x; m.oy = m.y; m.oz = m.z; m.yRotO = m.yRot; m.xRotO = m.xRot; m.x = e.x; m.y = e.y; m.z = e.z; m.yRot = e.yRot; m.xRot = e.xRot; m.remoteTick(); }
      return;
    }
    for (const e of this.byId.values()) {
      e.ox = e.x; e.oy = e.y; e.oz = e.z; e.yRotO = e.yRot; e.xRotO = e.xRot;
      if (e.leashedTo) this.leash(e);
      if (e.vehicle || e.local) continue;
      e.interp?.tick(e);
    }
    // what rides follows what it rides (Entity.positionRider: on top of it)
    for (const e of this.byId.values()) if (e.vehicle) {
      const v = e.vehicle, h = v.mob ? v.mob.height : v.info[1];
      e.x = v.x; e.y = v.y + h * 0.75; e.z = v.z;
    }
    // what the client moves by itself (MoveSimulationType.SERVER_AND_CLIENT): the stacks and the orbs fall and slide from
    // where the server last put them
    let sim = false;
    for (const e of this.byId.values()) {
      if (e.puppet.kind === 'item') { const it = e.puppet.item; it.x = e.x; it.y = e.y; it.z = e.z; sim = true; }
      else if (e.puppet.kind === 'orb') { const o = e.puppet.orb; o.x = e.x; o.y = e.y; o.z = e.z; sim = true; }
    }
    for (const e of this.byId.values()) if (e.puppet.kind === 'body') this.moveBody(e, e.puppet.body);
    g.projectiles.tickClientFireworks();
    g.displays.tick();
    this.tickBolts();
    if (sim) {
      const p = g.player;
      sv.entities.tick(null, () => false, true);
      sv.orbs.tick(g.survival.dead ? null : { x: p.x, y: p.y, z: p.z, eyeHeight: p.eyeHeight }, null, () => false, true);
    }
    for (const e of this.byId.values()) {
      switch (e.puppet.kind) {
        case 'mob': {
          const m = e.puppet.mob;
          // (a mount the player drives moved itself already)
          if (!e.local) {
            m.ox = m.x; m.oy = m.y; m.oz = m.z; m.yRotO = m.yRot; m.xRotO = m.xRot;
            m.x = e.x; m.y = e.y; m.z = e.z; m.yRot = e.yRot; m.xRot = e.xRot; m.onGround = e.onGround;
          }
          m.remoteTick();
          // (another player's cloak, or a mannequin's: ClientAvatarState as AbstractClientPlayer and ClientMannequin tick it)
          if (e.type === 'player' || e.type === 'mannequin') (m as unknown as Mannequin).cloakTick();
          applyClientAnim(m);
          break;
        }
        case 'item': { const it = e.puppet.item; e.x = it.x; e.y = it.y; e.z = it.z; e.vx = it.vx; e.vy = it.vy; e.vz = it.vz; break; }
        case 'boat': {
          if (e.local) break;
          const b = e.puppet.boat; b.xo = b.x; b.yo = b.y; b.zo = b.z; b.yRotO = b.yRot; b.x = e.x; b.y = e.y; b.z = e.z; b.yRot = e.yRot;
          if (b.hurtTime > 0) b.hurtTime--;
          // AbstractBoat.tick: the paddles swing while they are out
          for (let k = 0; k < 2; k++) if (b.paddle[k]) b.paddlePos[k] += Math.PI / 8; else b.paddlePos[k] = 0;
          break;
        }
        case 'cart': {
          const c = e.puppet.cart; c.xo = c.x; c.yo = c.y; c.zo = c.z; c.yRotO = c.yRot; c.xRotO = c.xRot;
          c.x = e.x; c.y = e.y; c.z = e.z; c.yRot = e.yRot; c.xRot = e.xRot;
          if (c.hurtTime > 0) c.hurtTime--;
          if (c.type === 'tnt_minecart' && (c.fuse ?? -1) > 0) c.fuse!--;
          break;
        }
        case 'display': { const d = e.puppet.d; if (d.x !== e.x || d.y !== e.y || d.z !== e.z || d.yRot !== e.yRot || d.xRot !== e.xRot) d.moveTo(e.x, e.y, e.z, e.yRot, e.xRot); break; }
        case 'crystal': { const c = e.puppet.c; c.time++; c.x = e.x; c.y = e.y; c.z = e.z; break; }
        case 'orb': { const o = e.puppet.orb; e.x = o.x; e.y = o.y; e.z = o.z; e.vx = o.vx; e.vy = o.vy; e.vz = o.vz; break; }
      }
    }
  }
}

/** what a kind animates by itself on a client from its synced data (the creeper's swell, the shulker's lid) */
function applyClientAnim(m: Mob) {
  const d = m.data;
  switch (m.def.type) {
    case 'creeper': {
      // Creeper.tick: the swell follows the direction the server set, up to the fuse
      d.oldSwell = d.swell ?? 0;
      const dir = d.swellDir ?? -1, fuse = d.fuse ?? 30;
      d.swell = Math.max(0, Math.min(fuse, (d.swell ?? 0) + dir));
      break;
    }
    case 'shulker': (m as unknown as { remotePeek?: () => void }).remotePeek?.(); break;
  }
}

export { POSES };

/** Projectile.lerpRotation: a fifth of the way, the short way round */
function turnTo(from: number, to: number): number { while (to - from < -180) from -= 360; while (to - from >= 180) from += 360; return from + 0.2 * (to - from); }

/** Display's synced fields (Display.onSyncedDataUpdated: what changed asks for the render state again, or a new easing) */
function applyDisplayData(ents: RemoteEntities, e: REntity, d: Display, values: [number, unknown][]) {
  for (const [i] of values) {
    const v = e.data.get(i) as any;
    switch (ents.fieldName(e.type, i)) {
      case 'Display.DATA_TRANSFORMATION_INTERPOLATION_START_DELTA_TICKS_ID': d.startInterp = v; d.dirty |= 2; break;
      case 'Display.DATA_TRANSFORMATION_INTERPOLATION_DURATION_ID': d.interpDuration = v; d.dirty |= 4; break;
      case 'Display.DATA_POS_ROT_INTERPOLATION_DURATION_ID': d.teleportDuration = v; break;
      case 'Display.DATA_TRANSLATION_ID': d.tr = { ...d.tr, t: v }; d.dirty |= 1; break;
      case 'Display.DATA_SCALE_ID': d.tr = { ...d.tr, s: v }; d.dirty |= 1; break;
      case 'Display.DATA_LEFT_ROTATION_ID': d.tr = { ...d.tr, l: v }; d.dirty |= 1; break;
      case 'Display.DATA_RIGHT_ROTATION_ID': d.tr = { ...d.tr, r: v }; d.dirty |= 1; break;
      case 'Display.DATA_BILLBOARD_RENDER_CONSTRAINTS_ID': d.billboard = v; d.dirty |= 1; break;
      case 'Display.DATA_BRIGHTNESS_OVERRIDE_ID': d.brightness = v; d.dirty |= 1; break;
      case 'Display.DATA_VIEW_RANGE_ID': d.viewRange = v; d.dirty |= 1; break;
      case 'Display.DATA_SHADOW_RADIUS_ID': d.shadowRadius = v; d.dirty |= 1; break;
      case 'Display.DATA_SHADOW_STRENGTH_ID': d.shadowStrength = v; d.dirty |= 1; break;
      case 'Display.DATA_WIDTH_ID': d.width = v; d.dirty |= 1; break;
      case 'Display.DATA_HEIGHT_ID': d.height = v; d.dirty |= 1; break;
      case 'Display.DATA_GLOW_COLOR_OVERRIDE_ID': d.glow = v; d.dirty |= 1; break;
      case 'BlockDisplay.DATA_BLOCK_STATE_ID': d.state = v; d.dirty |= 1; break;
      case 'ItemDisplay.DATA_ITEM_STACK_ID': d.item = v ?? null; d.dirty |= 1; break;
      case 'ItemDisplay.DATA_ITEM_DISPLAY_ID': d.itemDisplay = v; d.dirty |= 1; break;
      case 'TextDisplay.DATA_TEXT_ID': d.shown = ents.s.text(v); d.lines = null; d.dirty |= 1; break;
      case 'TextDisplay.DATA_LINE_WIDTH_ID': d.lineWidth = v; d.lines = null; d.dirty |= 1; break;
      case 'TextDisplay.DATA_BACKGROUND_COLOR_ID': d.background = v; d.dirty |= 1; break;
      case 'TextDisplay.DATA_TEXT_OPACITY_ID': d.textOpacity = (v << 24) >> 24; d.dirty |= 1; break;
      case 'TextDisplay.DATA_STYLE_FLAGS_ID': d.flags = v; d.dirty |= 1; break;
      case 'Interaction.DATA_WIDTH_ID': d.iw = v; break;
      case 'Interaction.DATA_HEIGHT_ID': d.ih = v; break;
      case 'Interaction.DATA_RESPONSE_ID': d.response = v === true; break;
    }
  }
}
