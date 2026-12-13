// Nether portals: a frame lit with fire, standing in it (the purple swirl, then the trip after 80 ticks, at once in
// creative), and on the other side PortalForcer: the closest portal there, else a new one in the nearest spot with room
// (with a small floor of obsidian when there is none). The overworld and the Nether are 8 to 1 (coordinate_scale).
import type { Game } from '../engine/game';
import { F } from '../shared/stateinfo';
import type { Axis } from '../sim/portalshape';
import type { FallingEntity } from '../sim/sim';
import { noCollision } from './mobs/physics';
import { endPlatform } from '../gen/feat/end';

export const OVERWORLD = 'minecraft:overworld', NETHER = 'minecraft:the_nether', END = 'minecraft:the_end';
/** the keys a dimension's chunks are saved under start with this */
export const DIM_PREFIX: Record<string, string> = { [OVERWORLD]: '', [NETHER]: 'nether:', [END]: 'end:' };
/** the keys a dimension's chunks and data are kept under in the world's store (a data pack's own under its id) */
export const dimPrefix = (dim: string): string => DIM_PREFIX[dim] ?? 'dim/' + dim + '/';

/** where the player arrives when the world opens in another dimension */
export interface Travel {
  dim: string; x: number; y: number; z: number; yaw: number; pitch: number; vx: number; vy: number; vz: number;
  /** through a nether portal: the way out is found (or built) once the chunks are there */
  portal?: { approx: [number, number, number]; found: [number, number, number] | null; axis: Axis; offset: [number, number, number] };
  /** a respawn: the bed or the world spawn is worked out on arrival (`died`: after a death, not the trip home from the End) */
  respawn?: boolean; died?: boolean;
  /** through an end portal into the End: the platform is made once the chunks are there (EndPlatformFeature.createEndPlatform) */
  end?: boolean;
  /** through a new gateway out to the islands: where the search came out, the gateway gone through, the island being made */
  gateway?: { x: number; z: number; from: [number, number, number]; island: null | 'pending' | 'done' };
  /** what the player rode through the portal (Entity.teleportCrossDimension: the vehicle goes and takes the player along) */
  vehicle?: { what: 'mob' | 'boat' | 'cart' | 'pearl'; data: any; w: number; h: number };
  /** out of the End in a vehicle: where the vehicle goes, on top of the world spawn's column (Entity.adjustSpawnLocation) */
  spawnTop?: boolean;
}
/** BlockUtil.FoundRectangle */
interface Rect { x: number; y: number; z: number; w: number; h: number }
/**
 * An entity other than the player on its way here from another dimension (Entity.teleportCrossDimension): what it is and
 * its save, its size, motion and facing; through a nether portal the scaled spot, the axis and its place in the portal it
 * went into; through an end portal into the End ('in') or out of it to the world spawn ('out'). It comes out once the
 * chunks there are in.
 */
export interface Arrival {
  what: 'mob' | 'item' | 'boat' | 'cart' | 'orb' | 'arrow' | 'thrown' | 'spit' | 'tnt' | 'fireball' | 'rocket' | 'bullet' | 'falling'; data: any; w: number; h: number; vel: [number, number, number]; yaw: number;
  approx?: [number, number, number]; axis?: Axis; offset?: [number, number, number]; end?: 'in' | 'out';
}
/** what of an entity the portals need: its place, motion, facing, size and box; `place` moves it (through a gateway) */
export interface Traveller { x: number; y: number; z: number; vx: number; vy: number; vz: number; yaw: number; width: number; height: number; box: number[]; place(x: number, y: number, z: number): void }

const DX = [0, 0, 0, 0, -1, 1], DZ = [0, 0, -1, 1, 0, 0], NORTH = 2, SOUTH = 3, WEST = 4, EAST = 5;
const CLOCKWISE = [0, 1, EAST, WEST, NORTH, SOUTH], OPP = [1, 0, 3, 2, 5, 4];
const key = (x: number, y: number, z: number) => x + ',' + y + ',' + z;
const PLAYER_W = 0.6, PLAYER_H = 1.8;

export class Portals {
  /** the nether portal blocks of this dimension (PoiManager's NETHER_PORTAL records), kept with the dimension's save */
  private index = new Set<string>();
  /** Entity.portalProcess of the player: where it went in, how long it has stood there, whether it is in one this tick */
  private proc: { x: number; y: number; z: number; time: number; inside: boolean } | null = null;
  /** Entity.portalCooldown */
  cooldown = 0;
  /** the client's own copy (LocalPlayer): it drives the swirl and the sound */
  private clientProc: { inside: boolean } | null = null; private clientCooldown = 0;
  /** LocalPlayer.portalEffectIntensity, oPortalEffectIntensity, spinningEffectTime and spinningEffectSpeed */
  effect = 0; oEffect = 0; spinTime = 0; spinSpeed = 0;
  /** a trip that still has to find its way out on this side */
  arriving: Travel | null = null;
  private leaving = false;
  /** the entities on their way here from another dimension, and those on their way from here to another (not yet saved there) */
  private arrivals: Arrival[] = []; private outbox = new Map<string, Arrival[]>(); private flushing: Promise<void> = Promise.resolve();
  constructor(private game: Game) {}

  // ---------------- entities other than the player (Entity.handlePortal, setAsInsidePortal and teleportCrossDimension)
  /** Entity.checkInsideBlocks for the portals: the nether portal, end portal or gateway a box is in */
  portalAt(b: number[]): { kind: 'nether' | 'end' | 'gateway'; x: number; y: number; z: number } | null {
    const g = this.game, w = g.world, sh = g.sim.shapes.portals, E = 1e-5;
    for (let x = Math.floor(b[0] + E); x <= Math.floor(b[3] - E); x++) for (let y = Math.floor(b[1] + E); y <= Math.floor(b[4] - E); y++) for (let z = Math.floor(b[2] + E); z <= Math.floor(b[5] - E); z++) {
      const s = w.getState(x, y, z);
      if (sh.isPortal(s)) { if (sh.axisOf(s) === 'x' ? b[2] < z + 0.625 && b[5] > z + 0.375 : b[0] < x + 0.625 && b[3] > x + 0.375) return { kind: 'nether', x, y, z }; continue; }
      const n = g.blocks.name(s);
      if (n === 'end_portal' && b[1] < y + 0.75 && b[4] > y + 0.375) return { kind: 'end', x, y, z };
      if (n === 'end_gateway') return { kind: 'gateway', x, y, z };
    }
    return null;
  }
  /**
   * Entity.handlePortal for an entity other than the player, each tick: the cooldown runs down; inside a portal while it
   * cools down the cooldown starts over (setAsInsidePortal), else it goes at once (NetherPortalBlock.getPortalTransitionTime
   * is 0 but for players) and cools down for 300 ticks after (getDimensionChangingDelay). `leave` takes it out of this world
   * with its save; true when it went somewhere.
   */
  entityTick(e: Traveller, cooldown: number, setCooldown: (n: number) => void, canUse: boolean, what: Arrival['what'], save: () => any, leave: () => void): boolean {
    if (cooldown > 0) setCooldown(--cooldown);
    const at = this.portalAt(e.box); if (!at) return false;
    if (cooldown > 0) { setCooldown(300); return false; }
    if (!canUse) return false;
    const g = this.game, here = g.dim;
    if (at.kind === 'gateway') {
      // TheEndGatewayBlock.entityInside and TheEndGatewayBlockEntity.getPortalPosition: to the gateway's exit, in this
      // dimension (an entity does not set off the search for a new gateway's exit), not while the gateway cools down
      const be = g.survival.blockEntities.get(at.x, at.y, at.z), ex = be?.exit;
      if (!be || (be.cooldown ?? 0) > 0 || !ex) return false;
      be.cooldown = 40; setCooldown(300);
      const to = be.exact ? ex : this.exitNear(ex);
      e.place(to[0] + 0.5, to[1], to[2] + 0.5);
      return false;
    }
    setCooldown(300);
    const to = at.kind === 'nether' ? (here === NETHER ? OVERWORLD : NETHER) : here === END ? OVERWORLD : END;
    // Entity.teleportToPortalDestination: into the Nether only with allow_entering_nether_using_portals; a dimension there is
    if (to === NETHER && !g.rules.allowEnteringNetherUsingPortals) return false;
    if (to !== OVERWORLD && !g.worldgen.dims?.[to]) return false;
    const a: Arrival = { what, data: null, w: e.width, h: e.height, vel: [e.vx, e.vy, e.vz], yaw: e.yaw };
    if (at.kind === 'nether') {
      // NetherPortalBlock.getPortalDestination: the scaled spot inside the other side's border, and the place in the portal
      const scale = (g.dimType(here).coordinate_scale ?? 1) / (g.dimType(to).coordinate_scale ?? 1), [ax, az] = g.borderOf(to).clamp(e.x * scale, e.z * scale);
      a.approx = [Math.floor(ax), Math.floor(e.y), Math.floor(az)];
      const s = g.world.getState(at.x, at.y, at.z), sh = g.sim.shapes.portals;
      a.axis = 'x'; a.offset = [0.5, 0, 0];
      if (sh.isPortal(s)) { a.axis = sh.axisOf(s); a.offset = relativePosition(this.rectangle(at.x, at.y, at.z, a.axis, s), a.axis, e.x, e.y, e.z, e.width, e.height); }
    } else a.end = to === END ? 'in' : 'out';
    a.data = save();
    leave();
    let list = this.outbox.get(to); if (!list) this.outbox.set(to, (list = [])); list.push(a);
    return true;
  }
  /** the entities waiting here (kept with the dimension's save) */
  saveArrivals(): Arrival[] | undefined { return this.arrivals.length ? this.arrivals : undefined; }
  loadArrivals(list: unknown) { this.arrivals = Array.isArray(list) ? list.filter((a) => a && ['mob', 'item', 'boat', 'cart', 'orb', 'arrow', 'thrown', 'spit', 'tnt', 'fireball', 'rocket', 'bullet', 'falling'].includes(a.what) && a.data) : []; }
  /**
   * FallingBlockEntity.handlePortal: through a portal it falls on in the other dimension ('gone'); through one to or from
   * the End it also settles here this tick ('end', FallingBlockEntity.teleport sets forceTickAfterTeleportToDuplicate)
   */
  fallingTick(e: FallingEntity): 'stay' | 'gone' | 'end' {
    const g = this.game, here = g.dim, W = 0.49;
    const t: Traveller = {
      x: e.x, y: e.y, z: e.z, vx: e.vx, vy: e.vy, vz: e.vz, yaw: 0, width: 0.98, height: 0.98,
      box: [Math.min(e.x, e.ox) - W, Math.min(e.y, e.oy), Math.min(e.z, e.oz) - W, Math.max(e.x, e.ox) + W, Math.max(e.y, e.oy) + 0.98, Math.max(e.z, e.oz) + W],
      place: (x, y, z) => { e.x = e.ox = x; e.y = e.oy = y; e.z = e.oz = z; },
    };
    const at = this.portalAt(t.box);
    // (the block by its name and properties, which outlast the numbering of a version of the game)
    const save = () => { const { state, ...rest } = e; return { ...JSON.parse(JSON.stringify(rest)), block: { Name: g.blocks.name(state), Properties: g.blocks.propsOf(state) } }; };
    if (!this.entityTick(t, e.portalCooldown ?? 0, (n) => { e.portalCooldown = n; }, true, 'falling', save, () => { e.dead = true; })) return 'stay';
    return here === END || at?.kind === 'end' ? 'end' : 'gone';
  }
  /**
   * The vehicle the player rides is in a portal: NetherPortalBlock.getPortalTransitionTime is 0 for it, so it goes at once
   * and the player with it (teleportCrossDimension takes the passengers along); out of the End only once the player has
   * seen the credits (Entity.canTeleport). Its save goes with the player's trip; it is out of this world.
   */
  vehicleTrip(e: Traveller, what: 'mob' | 'boat' | 'cart' | 'pearl', save: () => any, leave: () => void): boolean {
    const g = this.game, here = g.dim, pl = g.player;
    if (this.leaving || g.changingDim || this.cooldown > 0) return false;
    const at = this.portalAt(e.box); if (!at || at.kind === 'gateway') return false;
    const to = at.kind === 'nether' ? (here === NETHER ? OVERWORLD : NETHER) : here === END ? OVERWORLD : END;
    if (to === NETHER && !g.rules.allowEnteringNetherUsingPortals) return false;
    if (to !== OVERWORLD && !g.worldgen.dims?.[to]) return false;
    if (here === END && to === OVERWORLD && !g.seenCredits) return false;
    const vehicle = { what, data: save(), w: e.width, h: e.height };
    if (at.kind === 'end') {
      leave(); this.leaving = true; this.cooldown = 10;
      if (to === END) void g.changeDimension({ dim: END, x: 100.5, y: 50, z: 0.5, yaw: 90, pitch: pl.pitch, vx: e.vx, vy: e.vy, vz: e.vz, end: true, vehicle }, 'end_portal');
      else void g.changeDimension({ dim: OVERWORLD, x: pl.x, y: pl.y, z: pl.z, yaw: pl.yaw, pitch: pl.pitch, vx: 0, vy: 0, vz: 0, spawnTop: true, vehicle }, 'end_portal');
      return true;
    }
    const scale = (g.dimType(here).coordinate_scale ?? 1) / (g.dimType(to).coordinate_scale ?? 1), wb = g.borderOf(to), [ax, az] = wb.clamp(e.x * scale, e.z * scale);
    const approx: [number, number, number] = [Math.floor(ax), Math.floor(e.y), Math.floor(az)];
    const s = g.world.getState(at.x, at.y, at.z), sh = g.sim.shapes.portals;
    let axis: Axis = 'x', offset: [number, number, number] = [0.5, 0, 0];
    if (sh.isPortal(s)) { axis = sh.axisOf(s); offset = relativePosition(this.rectangle(at.x, at.y, at.z, axis, s), axis, e.x, e.y, e.z, e.width, e.height); }
    leave(); this.leaving = true; this.cooldown = 10;
    void (async () => {
      const there = await g.store.getMeta<any>('dim:' + to);
      const found = closest(Array.isArray(there?.portals) ? there.portals : [], approx, to === NETHER ? 16 : 128, (x, z) => wb.within(x, z));
      const dest = found ?? approx;
      await g.changeDimension({ dim: to, x: dest[0] + 0.5, y: dest[1], z: dest[2] + 0.5, yaw: e.yaw, pitch: pl.pitch, vx: e.vx, vy: e.vy, vz: e.vz, portal: { approx, found, axis, offset }, vehicle }, 'nether_portal');
    })();
    return true;
  }
  /** a vehicle out of its save, at a place, facing and moving so (a boat with its mob riders, a minecart, a mob with its riders) */
  private restoreVehicle(what: 'mob' | 'boat' | 'cart' | 'pearl', data: any, x: number, y: number, z: number, yaw: number, vel: [number, number, number]): unknown {
    const g = this.game;
    if (what === 'pearl') { g.projectiles.arrive('thrown', data, x, y, z, vel); return null; }
    if (what === 'mob') { const m = g.mobs.restoreSaved(data); if (m) { m.setPos(x, y, z); m.setRot(yaw); m.vx = vel[0]; m.vy = vel[1]; m.vz = vel[2]; } return m; }
    if (what === 'boat') return g.boats.restoreOne(data, x, y, z, yaw, vel);
    return g.carts.restoreOne(data, x, y, z, yaw, vel);
  }
  /** the player gets on a vehicle that came along (Entity.startRiding with force) */
  private remount(what: 'mob' | 'boat' | 'cart' | 'pearl', v: unknown) {
    const g = this.game;
    if (!v) return;
    if (what === 'boat') g.boats.seatPlayer(v as never);
    else if (what === 'cart') g.carts.seatPlayer(v as never);
    else g.mounts.seatPlayer(v as never);
  }
  /** the entities that left for other dimensions go into those dimensions' saves (one write after another) */
  flushOutbox(): Promise<void> {
    const g = this.game, store = g.store, out = [...this.outbox]; this.outbox.clear();
    if (!out.length || !store) return this.flushing;
    this.flushing = this.flushing.then(async () => {
      for (const [dim, list] of out) {
        const there = (await store.getMeta<any>('dim:' + dim)) ?? {};
        there.arrivals = [...(Array.isArray(there.arrivals) ? there.arrivals : []), ...list];
        await store.setMeta('dim:' + dim, there);
      }
    }).catch((err) => console.warn('arrivals', err));
    return this.flushing;
  }
  /** each tick: the entities whose way out has its chunks in come out of it (createDimensionTransition, EndPortalBlock) */
  tickArrivals() {
    if (!this.arrivals.length) return;
    const g = this.game, w = g.world, ready = (cx: number, cz: number, r: number) => { for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) { const c = w.get(cx + dx, cz + dz); if (!c || !c.blocks || c.decoN !== 9) return false; } return true; };
    const keep: Arrival[] = [];
    for (const a of this.arrivals) {
      let pos: [number, number, number] | null = null, yaw = a.yaw, vel = a.vel;
      if (a.approx) {
        const found = closest([...this.index], a.approx, g.dim === NETHER ? 16 : 128, (x, z) => g.border.within(x, z)), [ax, , az] = found ?? a.approx;
        if (!ready(ax >> 4, az >> 4, found ? 1 : 2)) { keep.push(a); continue; }
        const sh = g.sim.shapes.portals; let rect: Rect | null = null, exitAxis: Axis = a.axis ?? 'x';
        if (found) { const s = w.getState(found[0], found[1], found[2]); if (sh.isPortal(s)) { exitAxis = sh.axisOf(s); rect = this.rectangle(found[0], found[1], found[2], exitAxis, s); } else this.index.delete(key(found[0], found[1], found[2])); }
        if (!rect) { rect = this.createPortal(a.approx[0], a.approx[1], a.approx[2], a.axis ?? 'x'); exitAxis = a.axis ?? 'x'; }
        if (rect) {
          const bs = w.getState(rect.x, rect.y, rect.z); if (sh.isPortal(bs)) exitAxis = sh.axisOf(bs);
          const off = a.offset ?? [0.5, 0, 0], turn = (a.axis ?? 'x') === exitAxis ? 0 : 90, xa = exitAxis === 'x';
          const right = a.w / 2 + (rect.w - a.w) * off[0], up = (rect.h - a.h) * off[1], fwd = 0.5 + off[2];
          pos = this.freePosition(rect.x + (xa ? right : fwd), rect.y + up, rect.z + (xa ? fwd : right), a.w, a.h);
          yaw = Math.fround(a.yaw + turn);
          const r = (-turn * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
          vel = [a.vel[0] * c + a.vel[2] * s, a.vel[1], a.vel[2] * c - a.vel[0] * s];
        } else pos = [a.approx[0] + 0.5, a.approx[1], a.approx[2] + 0.5];
      } else if (a.end === 'in') {
        // into the End: the platform made anew, the entity standing over it facing west (motion kept)
        if (!ready(100 >> 4, 0, 1)) { keep.push(a); continue; }
        const sb = g.blocks.stateBlock, obsidian = g.blocks.id('obsidian');
        endPlatform((x, y, z) => w.getState(x, y, z), (x, y, z, s) => { g.sim.destroyBlock(x, y, z, true); g.sim.setBlock(x, y, z, s, 3); }, obsidian, (p, q) => sb[p] === sb[q], 100, 49, 0);
        pos = [100.5, 50, 0.5]; yaw = 90;
      } else {
        // out of the End: Entity.adjustSpawnLocation, on top of the world spawn's column (MOTION_BLOCKING_NO_LEAVES)
        const sp = g.worldSpawn ?? [0, 64, 0], sx = Math.floor(sp[0]), sz = Math.floor(sp[2]);
        if (!ready(sx >> 4, sz >> 4, 0)) { keep.push(a); continue; }
        pos = [sx + 0.5, this.noLeavesHeight(sx, sz), sz + 0.5];
      }
      if (a.what === 'mob') {
        const m = g.mobs.restoreSaved(a.data);
        if (m) { m.setPos(pos[0], pos[1], pos[2]); m.setRot(yaw); m.vx = vel[0]; m.vy = vel[1]; m.vz = vel[2]; for (const r of m.riders) r.setPos(pos[0], pos[1] + m.height, pos[2]); }
      } else if (a.what === 'boat' || a.what === 'cart') {
        this.restoreVehicle(a.what, a.data, pos[0], pos[1], pos[2], yaw, vel);
      } else if (a.what === 'orb') {
        const o = g.survival.orbs.spawn(pos[0], pos[1], pos[2], a.data.v ?? 1); o.count = a.data.c ?? 1; o.age = a.data.a ?? 0; o.vx = vel[0]; o.vy = vel[1]; o.vz = vel[2]; o.portalCooldown = 300;
      } else if (a.what === 'falling') {
        let state = 0; try { state = g.blocks.parse(a.data.block); } catch { state = 0; }
        const { block: _b, ...rest } = a.data;
        if (state) g.sim.entities.push({ ...rest, state, x: pos[0], y: pos[1], z: pos[2], ox: pos[0], oy: pos[1], oz: pos[2], vx: vel[0], vy: vel[1], vz: vel[2], onGround: false, dead: false, portalCooldown: 300 });
      } else if (a.what !== 'item') {
        g.projectiles.arrive(a.what, a.data, pos[0], pos[1], pos[2], vel);
      } else {
        const o = a.data, st = o?.s;
        if (st && typeof st.id === 'string') { const it = g.survival.entities.spawn(pos[0], pos[1], pos[2], st, vel[0], vel[1], vel[2], o.pd ?? 0); it.age = o.age ?? 0; it.portalCooldown = 300; }
      }
    }
    this.arrivals = keep;
  }
  /** Heightmap MOTION_BLOCKING_NO_LEAVES of a column: above the highest block that stops motion or holds a fluid, leaves not counted */
  private noLeavesHeight(x: number, z: number): number {
    const g = this.game, w = g.world, info = g.info, motion = g.motionTable(), leaves = g.worldgen.blockTags?.['minecraft:leaves'] ?? [];
    for (let y = w.buildTop - 1; y >= w.minY; y--) { const s = w.getState(x, y, z); if (s !== 0 && (motion[s] || (info.fluid[s] & 3) !== 0) && !leaves.includes('minecraft:' + g.blocks.name(s))) return y + 1; }
    return w.minY;
  }

  /**
   * NetherPortalBlock.randomTick: where the dimension's portals spawn piglins (the overworld), with monsters spawning and not
   * on Peaceful, a portal block sends a zombified piglin out onto the frame under it one tick in 2000 per level of difficulty
   * (a player near enough for spawning, the frame a place it may spawn on)
   */
  randomTick(x: number, y: number, z: number) {
    const g = this.game;
    if (!(g.rules.spawnMobs && g.rules.spawnMonsters) || g.difficulty === 0 || g.dimAttr('gameplay/nether_portal_spawns_piglin') !== true) return;
    if (!(g.sim.random.nextIntB(2000) < g.difficulty)) return;
    // (ChunkMap.anyPlayerCloseEnoughForSpawning: within 128 blocks of the middle of the chunk, not a spectator)
    const p = g.player, cx = (x >> 4) * 16 + 8, cz = (z >> 4) * 16 + 8;
    if (g.survival.spectator || (cx - p.x) ** 2 + (cz - p.z) ** 2 >= 16384) return;
    const w = g.world, sb = g.blocks.stateBlock, portal = sb[g.blocks.id('nether_portal')];
    let py = y; while (py > -64 && sb[w.getState(x, py, z)] === portal) py--;
    if (!g.mobs.validSpawnOnBlock('zombified_piglin', w.getState(x, py, z))) return;
    // (EntityType.spawn with EntitySpawnReason.STRUCTURE: at the middle of the block above the frame, turned at random)
    g.mobs.spawn('zombified_piglin', x + 0.5, py + 1, z + 0.5, false, Math.random() * 360, undefined, 'structure');
  }

  // ---------------- the index
  save(): string[] { return [...this.index]; }
  load(list: unknown) { this.index = new Set(Array.isArray(list) ? list.filter((k) => typeof k === 'string') : []); this.leaving = false; this.proc = null; }
  /** a portal block appeared or went away (World.onWatch) */
  changed(x: number, y: number, z: number, on: boolean) { if (on) this.index.add(key(x, y, z)); else this.index.delete(key(x, y, z)); }

  // ---------------- standing in a portal
  /** Entity.checkInsideBlocks for nether portals: the player's box against the thin middle of each portal block */
  touch(b: number[]) {
    const g = this.game, w = g.world, sh = g.sim.shapes.portals, E = 1e-5;
    for (let x = Math.floor(b[0] + E); x <= Math.floor(b[3] - E); x++) for (let y = Math.floor(b[1] + E); y <= Math.floor(b[4] - E); y++) for (let z = Math.floor(b[2] + E); z <= Math.floor(b[5] - E); z++) {
      const s = w.getState(x, y, z);
      if (!sh.isPortal(s)) {
        // EndPortalBlock.entityInside, within its slab from 6 to 12 sixteenths; EndGatewayBlock.entityInside, anywhere in it
        const n = g.blocks.name(s);
        if (n === 'end_portal' && b[1] < y + 0.75 && b[4] > y + 0.375) this.insideEnd(x, y, z, false);
        else if (n === 'end_gateway') this.insideEnd(x, y, z, true);
        continue;
      }
      const thin = sh.axisOf(s) === 'x' ? b[2] < z + 0.625 && b[5] > z + 0.375 : b[0] < x + 0.625 && b[3] > x + 0.375;
      if (thin) this.inside(x, y, z);
    }
  }
  /** an end portal (or gateway) the player is in this tick: the trip happens at once (no transition time), unless cooling down */
  private endPortal: { x: number; y: number; z: number; gateway: boolean } | null = null;
  private insideEnd(x: number, y: number, z: number, gateway: boolean) {
    if (this.cooldown > 0) { this.cooldown = 10; return; }
    // (a gateway without an exit leads nowhere, except in the End where one is found for it; TheEndGatewayBlock.entityInside:
    // not while it cools down, and going in starts its cooldown)
    if (gateway) {
      const e = this.game.survival.blockEntities.ensure(x, y, z); if (!e || (e.cooldown ?? 0) > 0) return;
      if (this.game.dim !== END && !e.exit) return;
      e.cooldown = 40;
    }
    this.endPortal = { x, y, z, gateway };
  }
  /**
   * EndPortalBlock.getPortalDestination: into the End onto its obsidian platform (made anew, facing west), or out of it to
   * the respawn point; TheEndGatewayBlockEntity.getPortalPosition: to the gateway's exit, in the same dimension
   */
  private endTrip(e: { x: number; y: number; z: number; gateway: boolean }) {
    const g = this.game, pl = g.player;
    // ServerPlayer.onInsideBlock: ENTER_BLOCK for the portal or gateway the trip starts in
    g.advancements.enterBlock(g.world.getState(e.x, e.y, e.z));
    if (e.gateway) {
      const be = g.survival.blockEntities.get(e.x, e.y, e.z), ex = be?.exit;
      if (!ex) {
        // TheEndGatewayBlockEntity.getPortalPosition without an exit: one is found (or made) out on the islands; the player
        // waits there until the chunks are in (findOrCreateValidTeleportPos)
        if (g.dim !== END || this.searching) return;
        this.searching = true;
        // (the gateway's chunk stays loaded until its exit is known)
        const w = g.world, home = w.get(e.x >> 4, e.z >> 4); if (home) w.pinned.add(home);
        void w.ask({ type: 'gatewayExit', x: e.x, z: e.z }).then((r: { x: number; z: number }) => {
          this.searching = false;
          if (g.dim !== END || !g.spawned || g.changingDim || g.world !== w) { if (home) w.pinned.delete(home); return; }
          this.arriving = { dim: END, x: r.x, y: pl.y, z: r.z, yaw: pl.yaw, pitch: pl.pitch, vx: 0, vy: 0, vz: 0, gateway: { x: r.x, z: r.z, from: [e.x, e.y, e.z], island: null } };
          g.spawned = false; pl.setPos(r.x, pl.y, r.z); pl.vx = pl.vy = pl.vz = 0;
        });
        return;
      }
      // (findExitPosition: the top of the tallest block near the exit, unless the teleport is exact)
      const to = be?.exact ? ex : this.exitNear(ex);
      pl.x = pl.ox = to[0] + 0.5; pl.y = pl.oy = to[1]; pl.z = pl.oz = to[2] + 0.5; pl.fallDistance = 0;
      return;
    }
    if (this.leaving || g.changingDim) return;
    this.leaving = true;
    const home = () => void g.changeDimension({ dim: OVERWORLD, x: pl.x, y: pl.y, z: pl.z, yaw: pl.yaw, pitch: pl.pitch, vx: 0, vy: 0, vz: 0, respawn: true }, 'end_portal');
    // EndPortalBlock.entityInside: the first time home from the End, the poem and the credits come first
    if (g.dim === END && !g.seenCredits) g.showCredits(home);
    else if (g.dim === END) home();
    else void g.changeDimension({ dim: END, x: 100.5, y: 49, z: 0.5, yaw: 90, pitch: pl.pitch, vx: pl.vx, vy: pl.vy, vz: pl.vz, end: true }, 'end_portal');
  }
  /** Entity.setAsInsidePortal, on the server's player and the client's */
  private inside(x: number, y: number, z: number) {
    if (this.cooldown > 0) this.cooldown = 10;
    else if (!this.proc) this.proc = { x, y, z, time: 0, inside: true };
    else if (!this.proc.inside) { this.proc.x = x; this.proc.y = y; this.proc.z = z; this.proc.inside = true; }
    if (this.clientCooldown > 0) this.clientCooldown = 10;
    else if (!this.clientProc) this.clientProc = { inside: true };
    else this.clientProc.inside = true;
  }
  /** a new player on arrival (the client makes one for the new level) */
  private freshClient() { this.clientProc = null; this.clientCooldown = 0; this.effect = this.oEffect = 0; }
  /** once per tick, before the player moves: the client's swirl, then the server's count down to the trip */
  tick() {
    const g = this.game, sv = g.survival;
    // LocalPlayer.handlePortalTransitionEffect: screens close, the swirl builds up over 80 ticks and fades four times as fast
    this.oEffect = this.effect;
    let step = 0;
    if (this.clientProc?.inside) {
      if (g.ui.screen && !g.ui.screen.allowedInPortal) g.closeScreenForPortal();
      if (this.effect === 0) g.sounds.play('block.portal.trigger', 0.25, Math.random() * 0.4 + 0.8);
      step = 0.0125; this.clientProc.inside = false;
    } else if (this.effect > 0) step = -0.05;
    this.effect = Math.min(Math.max(Math.fround(this.effect + step), 0), 1);
    if (this.clientCooldown > 0) this.clientCooldown--;
    // LocalPlayer.tickSpinningEffect (the nausea effect joins in where it is drawn)
    const nausea = g.survival.effects.has('nausea') ? 1 : 0;
    if (this.effect <= 0 && nausea <= 0) this.spinSpeed = 0;
    else { this.spinSpeed = Math.fround((this.effect * 20 + nausea * 7) / (this.effect + nausea)); this.spinTime = Math.fround(this.spinTime + this.spinSpeed); }
    // Entity.handlePortal
    if (this.cooldown > 0) this.cooldown--;
    const ep = this.endPortal; this.endPortal = null;
    if (ep && !g.player.vehicle && !sv.dead) { this.cooldown = 10; this.endTrip(ep); }
    const p = this.proc;
    if (!p) return;
    if (!p.inside) { p.time = Math.max(p.time - 4, 0); if (p.time <= 0) this.proc = null; return; }
    p.inside = false;
    // NetherPortalBlock.getPortalTransitionTime: the game rules for invulnerable players (creative, spectator) and the rest
    const wait = Math.max(0, sv.creative || sv.spectator ? g.netherPortalCreativeDelay : g.netherPortalDelay);
    const allowed = !g.player.vehicle && !sv.dead;
    if (allowed && p.time++ >= wait) {
      this.cooldown = 10;
      void this.leave(p.x, p.y, p.z);
    }
  }

  // ---------------- the trip
  /** NetherPortalBlock.getPortalDestination: the other dimension, at the scaled position */
  private async leave(ex: number, ey: number, ez: number) {
    const g = this.game, pl = g.player, here = g.dim;
    if (this.leaving || g.changingDim || (here !== OVERWORLD && here !== NETHER && here !== END)) return;
    const to = here === NETHER ? OVERWORLD : NETHER;
    // Entity.teleportToPortalDestination: into the Nether only with the game rule allow_entering_nether_using_portals
    if (to === NETHER && !g.rules.allowEnteringNetherUsingPortals) return;
    // (the scaled position held inside the other dimension's world border: WorldBorder.clampToBounds)
    const scale = (g.dimType(here).coordinate_scale ?? 1) / (g.dimType(to).coordinate_scale ?? 1), wb = g.borderOf(to), [ax, az] = wb.clamp(pl.x * scale, pl.z * scale);
    const approx: [number, number, number] = [Math.floor(ax), Math.floor(pl.y), Math.floor(az)];
    // where the player stands in the portal it leaves, in its own frame (Entity.getRelativePortalPosition)
    const s = g.world.getState(ex, ey, ez), sh = g.sim.shapes.portals;
    let axis: Axis = 'x', offset: [number, number, number] = [0.5, 0, 0];
    if (sh.isPortal(s)) { axis = sh.axisOf(s); offset = relativePosition(this.rectangle(ex, ey, ez, axis, s), axis, pl.x, pl.y, pl.z); }
    this.leaving = true;
    // PortalForcer.findClosestPortalPosition: the portals of the other side, as its save lists them
    const there = await g.store.getMeta<any>('dim:' + to);
    if (g.dim !== here || g.changingDim) { this.leaving = false; return; }
    const found = closest(Array.isArray(there?.portals) ? there.portals : [], approx, to === NETHER ? 16 : 128, (x, z) => wb.within(x, z));
    if (!found && g.survival.spectator) { this.leaving = false; return; }
    const at = found ?? approx;
    await g.changeDimension({ dim: to, x: at[0] + 0.5, y: at[1], z: at[2] + 0.5, yaw: pl.yaw, pitch: pl.pitch, vx: pl.vx, vy: pl.vy, vz: pl.vz, portal: { approx, found, axis, offset } }, 'nether_portal');
  }
  /** the world opened on the other side: the player waits where the way out will be */
  arrive(t: Travel) { this.arriving = t; this.freshClient(); this.leaving = false; }
  private searching = false;
  /** TheEndGatewayBlockEntity.findTallestBlock: around a spot, the highest full block of the columns (the middle one too when `bedrock`), else the spot */
  private tallest(x: number, y: number, z: number, dist: number, bedrock: boolean): [number, number, number] {
    const g = this.game, w = g.world, info = g.info; let best: [number, number, number] | null = null;
    for (let xd = -dist; xd <= dist; xd++) for (let zd = -dist; zd <= dist; zd++) {
      if (xd === 0 && zd === 0 && !bedrock) continue;
      for (let yy = y; yy > (best ? best[1] : w.minY); yy--) {
        const s = w.getState(x + xd, yy, z + zd);
        if (info.flags[s] & F.FULL_COLLISION && (bedrock || g.blocks.name(s) !== 'bedrock')) { best = [x + xd, yy, z + zd]; break; }
      }
    }
    return best ?? [x, y, z];
  }
  /** findExitPosition: the top of the tallest block within five of the exit (no bedrock), from two above it */
  private exitNear(ex: number[]): [number, number, number] { const t = this.tallest(ex[0], ex[1] + 2, ex[2], 5, false); return [t[0], t[1] + 1, t[2]]; }
  /** findValidSpawnInChunk: the end stone from y 30 up with two blocks of room over it nearest the middle of the world */
  private validSpawn(cx: number, cz: number): [number, number, number] | null {
    const g = this.game, w = g.world, info = g.info, stone = g.blocks.has('end_stone') ? g.blocks.block('end_stone') : -1, c = w.get(cx, cz);
    let top = 30; if (c?.blocks) { for (let i = c.blocks.length - 1; i >= 0; i--) if (c.blocks[i] !== 0) { top = ((((i >> 8) + w.minY) >> 4) << 4) + 15; break; } }
    let best: [number, number, number] | null = null, bd = 0;
    for (let y = 30; y <= top; y++) for (let z = cz * 16; z < cz * 16 + 16; z++) for (let x = cx * 16; x < cx * 16 + 16; x++) {
      if (g.blocks.stateBlock[w.getState(x, y, z)] !== stone) continue;
      if (info.flags[w.getState(x, y + 1, z)] & F.FULL_COLLISION || info.flags[w.getState(x, y + 2, z)] & F.FULL_COLLISION) continue;
      const d = (x + 0.5) ** 2 + (y + 0.5) ** 2 + (z + 0.5) ** 2;
      if (!best || d < bd) { best = [x, y, z]; bd = d; }
    }
    return best;
  }
  /**
   * The arrival out on the islands: the exit spot (or a new island at y 75 when the chunk has none), a gateway ten blocks over
   * its tallest block back to the one gone through, and the player on top of what is there
   */
  private arriveGateway(t: Travel): boolean {
    const gw = t.gateway!, g = this.game, w = g.world, cx = Math.floor(gw.x / 16), cz = Math.floor(gw.z / 16);
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) { const c = w.get(cx + dx, cz + dz); if (!c || !c.blocks || c.decoN !== 9) return false; }
    let spot = this.validSpawn(cx, cz);
    if (!spot) {
      const center: [number, number, number] = [Math.floor(gw.x + 0.5), 75, Math.floor(gw.z + 0.5)];
      if (gw.island === null) {
        const job = w.placeFeature('minecraft:end_island', center[0], center[1], center[2], []);
        if (!job) return false;
        gw.island = 'pending';
        void job.then((res) => { if (res.ok && g.world === w) for (let k = 0; k < res.writes.length; k += 4) g.sim.setBlock(res.writes[k], res.writes[k + 1], res.writes[k + 2], res.writes[k + 3], 3); gw.island = 'done'; });
        return false;
      }
      if (gw.island !== 'done') return false;
      spot = center;
    }
    const tall = this.tallest(spot[0], spot[1], spot[2], 16, true), portal: [number, number, number] = [tall[0], tall[1] + 10, tall[2]];
    // spawnGatewayPortal with EndGatewayConfiguration.knownExit: back to the gateway gone through
    g.endFight.placeGatewayAt(portal[0], portal[1], portal[2], gw.from, false);
    const src = g.survival.blockEntities.ensure(gw.from[0], gw.from[1], gw.from[2]); if (src) { src.exit = portal; w.markUnsaved(gw.from[0], gw.from[2]); }
    const home = w.get(gw.from[0] >> 4, gw.from[2] >> 4); if (home) w.pinned.delete(home);
    const to = src?.exact ? portal : this.exitNear(portal), pl = g.player;
    pl.setPos(to[0] + 0.5, to[1], to[2] + 0.5); pl.vx = pl.vy = pl.vz = 0; pl.fallDistance = 0;
    return true;
  }
  /** each frame until done: once the chunks around are there, the way out (an old portal or a new one) and the player's place in it */
  tryArrive() {
    const t = this.arriving; if (!t) return;
    const g = this.game, w = g.world, P = t.portal;
    if (t.gateway) { if (this.arriveGateway(t)) { this.arriving = null; g.spawned = true; } return; }
    if (t.end) {
      // the End: once the chunks around the platform are in, it is made anew (what was in the way drops) and the player stands on it
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) { const c = w.get((100 >> 4) + dx, dz); if (!c || !c.blocks || c.decoN !== 9) return; }
      const sb = g.blocks.stateBlock, obsidian = g.blocks.id('obsidian');
      // (26.4: not for a spectator)
      if (g.survival.mode !== 'spectator') endPlatform((x, y, z) => w.getState(x, y, z), (x, y, z, s) => { g.sim.destroyBlock(x, y, z, true); g.sim.setBlock(x, y, z, s, 3); }, obsidian, (a, b) => sb[a] === sb[b], 100, 49, 0);
      g.player.setPos(100.5, 49, 0.5); g.player.yaw = 90; g.player.pitch = t.pitch;
      // (a vehicle comes over the platform, a block up, facing west, with the player on it)
      if (t.vehicle) { const v = this.restoreVehicle(t.vehicle.what, t.vehicle.data, 100.5, 50, 0.5, 90, [t.vx, t.vy, t.vz]); this.remount(t.vehicle.what, v); }
      g.sounds.play('block.portal.travel', 0.25, Math.random() * 0.4 + 0.8);
      this.arriving = null; g.spawned = true;
      return;
    }
    if (t.spawnTop) {
      const sp = g.worldSpawn ?? [0, 64, 0], sx = Math.floor(sp[0]), sz = Math.floor(sp[2]), c = w.get(sx >> 4, sz >> 4);
      if (!c || !c.blocks || c.decoN !== 9) return;
      const y = this.noLeavesHeight(sx, sz);
      g.player.setPos(sx + 0.5, y, sz + 0.5);
      if (t.vehicle) { const v = this.restoreVehicle(t.vehicle.what, t.vehicle.data, sx + 0.5, y, sz + 0.5, t.yaw, [0, 0, 0]); this.remount(t.vehicle.what, v); }
      g.sounds.play('block.portal.travel', 0.25, Math.random() * 0.4 + 0.8);
      this.arriving = null; g.spawned = true;
      return;
    }
    if (!P) { this.arriving = null; g.spawned = true; return; }
    const [ax, , az] = P.found ?? P.approx, r = P.found ? 1 : 2;
    for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) { const c = w.get((ax >> 4) + dx, (az >> 4) + dz); if (!c || !c.blocks || c.decoN !== 9) return; }
    const sh = g.sim.shapes.portals;
    let rect: Rect | null = null, exitAxis: Axis = 'x';
    if (P.found) {
      const s = w.getState(P.found[0], P.found[1], P.found[2]);
      if (sh.isPortal(s)) { exitAxis = sh.axisOf(s); rect = this.rectangle(P.found[0], P.found[1], P.found[2], exitAxis, s); }
      else this.index.delete(key(P.found[0], P.found[1], P.found[2]));
    }
    if (!rect) { rect = this.createPortal(P.approx[0], P.approx[1], P.approx[2], P.axis); exitAxis = P.axis; }
    const pl = g.player;
    if (rect) {
      // NetherPortalBlock.createDimensionTransition: the same place in the new frame, turned a quarter where the axes differ
      const bs = w.getState(rect.x, rect.y, rect.z); if (sh.isPortal(bs)) exitAxis = sh.axisOf(bs);
      const turn = P.axis === exitAxis ? 0 : 90, xa = exitAxis === 'x';
      // (the vehicle's size when the player came in one: the vehicle takes the place, the player rides it)
      const ew = t.vehicle?.w ?? PLAYER_W, eh = t.vehicle?.h ?? PLAYER_H;
      const right = ew / 2 + (rect.w - ew) * P.offset[0], up = (rect.h - eh) * P.offset[1], fwd = 0.5 + P.offset[2];
      const pos = this.freePosition(rect.x + (xa ? right : fwd), rect.y + up, rect.z + (xa ? fwd : right), ew, eh);
      pl.setPos(pos[0], pos[1], pos[2]);
      // Relative.ROTATION and DELTA: the view turns with the frame and so does the motion
      pl.yaw = Math.fround(t.yaw + turn); pl.pitch = t.pitch;
      const a = (-turn * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
      pl.vx = t.vx * c + t.vz * s; pl.vy = t.vy; pl.vz = t.vz * c - t.vx * s;
      if (t.vehicle) { const v = this.restoreVehicle(t.vehicle.what, t.vehicle.data, pos[0], pos[1], pos[2], pl.yaw, [pl.vx, pl.vy, pl.vz]); pl.vx = pl.vy = pl.vz = 0; this.remount(t.vehicle.what, v); }
      // TeleportTransition.PLAY_PORTAL_SOUND (LevelEvent 1032)
      g.sounds.play('block.portal.travel', 0.25, Math.random() * 0.4 + 0.8);
    } else if (t.vehicle) { const v = this.restoreVehicle(t.vehicle.what, t.vehicle.data, pl.x, pl.y, pl.z, pl.yaw, [0, 0, 0]); this.remount(t.vehicle.what, v); }
    this.arriving = null; g.spawned = true;
  }
  /** BlockUtil.getLargestRectangleAround for the portal blocks equal to s, along its axis and up (21 each way at most) */
  private rectangle(cx: number, cy: number, cz: number, axis: Axis, s: number): Rect {
    const w = this.game.world, ax = axis === 'x' ? 1 : 0, az = axis === 'z' ? 1 : 0;
    // getLimit: how many blocks in a row from (x, y, z) that way, the start not counted
    const limit = (x: number, y: number, z: number, dx: number, dy: number, dz: number, max: number) => { let m = 0; while (m < max && w.getState(x + dx * (m + 1), y + dy * (m + 1), z + dz * (m + 1)) === s) m++; return m; };
    const neg1 = limit(cx, cy, cz, -ax, 0, -az, 21), pos1 = limit(cx, cy, cz, ax, 0, az, 21), c1 = neg1;
    const bounds: [number, number][] = new Array(c1 + 1 + pos1);
    bounds[c1] = [limit(cx, cy, cz, 0, -1, 0, 21), limit(cx, cy, cz, 0, 1, 0, 21)];
    const c2 = bounds[c1][0];
    for (let i = 1; i <= neg1; i++) { const last = bounds[c1 - (i - 1)], x = cx - ax * i, z = cz - az * i; bounds[c1 - i] = [limit(x, cy, z, 0, -1, 0, last[0]), limit(x, cy, z, 0, 1, 0, last[1])]; }
    for (let i = 1; i <= pos1; i++) { const last = bounds[c1 + i - 1], x = cx + ax * i, z = cz + az * i; bounds[c1 + i] = [limit(x, cy, z, 0, -1, 0, last[0]), limit(x, cy, z, 0, 1, 0, last[1])]; }
    let min1 = 0, min2 = 0, size1 = 0, size2 = 0;
    const cols = new Array<number>(bounds.length);
    for (let i2 = c2; i2 >= 0; i2--) {
      for (let i1 = 0; i1 < bounds.length; i1++) { const lo = c2 - bounds[i1][0], hi = c2 + bounds[i1][1]; cols[i1] = i2 >= lo && i2 <= hi ? hi + 1 - i2 : 0; }
      const [start, end, height] = maxRectangle(cols), ns1 = 1 + end - start;
      if (ns1 * height > size1 * size2) { min1 = start; min2 = i2; size1 = ns1; size2 = height; }
    }
    return { x: cx + ax * (min1 - c1), y: cy + (min2 - c2), z: cz + az * (min1 - c1), w: size1, h: size2 };
  }
  /** Heightmap MOTION_BLOCKING of a column: above the highest block that stops motion or holds a fluid */
  private motionHeight(x: number, z: number): number {
    const g = this.game, w = g.world, info = g.info, motion = g.motionTable();
    for (let y = w.buildTop - 1; y >= w.minY; y--) { const s = w.getState(x, y, z); if (s !== 0 && (motion[s] || (info.fluid[s] & 3) !== 0)) return y + 1; }
    return w.minY;
  }
  /** PortalShape.findCollisionFreePosition, simply: up to a block higher where the entity (the player unless told) does not fit */
  private freePosition(x: number, y: number, z: number, wd = PLAYER_W, ht = PLAYER_H): [number, number, number] {
    const g = this.game, fits = (yy: number) => noCollision(g.world, g.blocks, g.info, [x - wd / 2, yy, z - wd / 2, x + wd / 2, yy + ht, z + wd / 2]);
    for (let d = 0; d <= 1.0001; d += 0.0625) if (fits(y + d)) return [x, y + d, z];
    return [x, y, z];
  }
  /** PortalForcer.canPortalReplaceBlock */
  private replaceable(s: number) { const info = this.game.info; return (info.flags[s] & F.REPLACEABLE) !== 0 && (info.fluid[s] & 3) === 0; }
  /** PortalForcer.canHostFrame: solid ground under a 4 by 5 frame of free blocks, shifted sideways by `offset` */
  private canHostFrame(ox: number, oy: number, oz: number, dir: number, offset: number): boolean {
    const w = this.game.world, info = this.game.info, cw = CLOCKWISE[dir];
    for (let width = -1; width < 3; width++) for (let height = -1; height < 4; height++) {
      const x = ox + DX[dir] * width + DX[cw] * offset, z = oz + DZ[dir] * width + DZ[cw] * offset, s = w.getState(x, oy + height, z);
      if (height < 0 && !(info.flags[s] & F.SOLID)) return false;
      if (height >= 0 && !this.replaceable(s)) return false;
    }
    return true;
  }
  /** PortalForcer.createPortal: the closest spot with room within 16 blocks (a full one, else a partial one), else one made */
  private createPortal(ox: number, oy: number, oz: number, axis: Axis): Rect | null {
    const g = this.game, w = g.world, sim = g.sim, dir = axis === 'x' ? EAST : SOUTH;
    const logical = g.dimType().logical_height ?? w.buildTop - w.minY, maxY = Math.min(w.buildTop - 1, w.minY + logical - 1);
    let fullD = -1, full: number[] | null = null, partD = -1, part: number[] | null = null;
    for (const [cx, cz] of spiral(ox, oz, 16, EAST, SOUTH)) {
      // (the column and the next one along the portal inside the world border)
      if (!g.border.within(cx, cz) || !g.border.within(cx + DX[dir], cz + DZ[dir])) continue;
      const height = Math.min(maxY, this.motionHeight(cx, cz));
      for (let y = height; y >= w.minY; y--) {
        if (!this.replaceable(w.getState(cx, y, cz))) continue;
        const first = y;
        while (y > w.minY && this.replaceable(w.getState(cx, y - 1, cz))) y--;
        if (y + 4 > maxY) continue;
        const dy = first - y;
        if (dy > 0 && dy < 3) continue;
        if (!this.canHostFrame(cx, y, cz, dir, 0)) continue;
        const d = (cx - ox) ** 2 + (y - oy) ** 2 + (cz - oz) ** 2;
        if (this.canHostFrame(cx, y, cz, dir, -1) && this.canHostFrame(cx, y, cz, dir, 1) && (fullD === -1 || fullD > d)) { fullD = d; full = [cx, y, cz]; }
        if (fullD === -1 && (partD === -1 || partD > d)) { partD = d; part = [cx, y, cz]; }
      }
    }
    if (fullD === -1 && partD !== -1) { full = part; fullD = partD; }
    const obsidian = g.blocks.id('obsidian');
    if (fullD === -1 || !full) {
      // nowhere: a floor of obsidian with room above it, at least at y 70
      const lo = Math.max(w.minY + 1, 70), hi = maxY - 9;
      if (hi < lo) return null;
      full = [ox - DX[dir], Math.min(Math.max(oy, lo), hi), oz - DZ[dir]];
      { const [fx, fz] = g.border.clamp(full[0], full[2]); full = [Math.floor(fx), full[1], Math.floor(fz)]; }
      const cw = CLOCKWISE[dir];
      for (let box = -1; box < 2; box++) for (let width = 0; width < 2; width++) for (let height = -1; height < 3; height++)
        sim.setBlock(full[0] + width * DX[dir] + box * DX[cw], full[1] + height, full[2] + width * DZ[dir] + box * DZ[cw], height < 0 ? obsidian : 0, 3);
    }
    for (let width = -1; width < 3; width++) for (let height = -1; height < 4; height++)
      if (width === -1 || width === 2 || height === -1 || height === 3) sim.setBlock(full[0] + width * DX[dir], full[1] + height, full[2] + width * DZ[dir], obsidian, 3);
    const portal = axis === 'x' ? g.sim.shapes.portals.portalX : g.sim.shapes.portals.portalZ;
    for (let width = 0; width < 2; width++) for (let height = 0; height < 3; height++) sim.setBlock(full[0] + width * DX[dir], full[1] + height, full[2] + width * DZ[dir], portal, 18);
    return { x: full[0], y: full[1], z: full[2], w: 2, h: 3 };
  }
}

/** PortalForcer.findClosestPortalPosition over the saved portal blocks: nearest within the square, then the lowest */
function closest(list: string[], at: [number, number, number], radius: number, inside: (x: number, z: number) => boolean): [number, number, number] | null {
  let best: [number, number, number] | null = null, bd = Infinity;
  for (const k of list) {
    const [x, y, z] = k.split(',').map(Number);
    if (Math.abs(x - at[0]) > radius || Math.abs(z - at[2]) > radius || !inside(x, z)) continue;
    const d = (x - at[0]) ** 2 + (y - at[1]) ** 2 + (z - at[2]) ** 2;
    if (d < bd || (d === bd && best && y < best[1])) { bd = d; best = [x, y, z]; }
  }
  return best;
}
/** BlockUtil.getMaxRectangleLocation: the largest rectangle under a histogram (start, end, height) */
function maxRectangle(cols: number[]): [number, number, number] {
  let maxStart = 0, maxEnd = 0, maxHeight = 0;
  const stack: number[] = [0];
  for (let col = 1; col <= cols.length; col++) {
    const h = col === cols.length ? 0 : cols[col];
    while (stack.length) {
      const sh = cols[stack[stack.length - 1]];
      if (h >= sh) { stack.push(col); break; }
      stack.pop();
      const start = stack.length ? stack[stack.length - 1] + 1 : 0;
      if (sh * (col - start) > maxHeight * (maxEnd - maxStart)) { maxEnd = col; maxStart = start; maxHeight = sh; }
    }
    if (!stack.length) stack.push(col);
  }
  return [maxStart, maxEnd - 1, maxHeight];
}
/** PortalShape.getRelativePosition: where in the portal the player stands, 0 to 1 across and up, and the offset through it */
function relativePosition(r: Rect, axis: Axis, x: number, y: number, z: number, wd = PLAYER_W, ht = PLAYER_H): [number, number, number] {
  const width = r.w - wd, height = r.h - ht, clamp = (v: number) => Math.min(Math.max(v, 0), 1);
  const along = axis === 'x' ? x : z, base = axis === 'x' ? r.x : r.z;
  const right = width > 0 ? clamp((along - (base + wd / 2)) / width) : 0.5;
  const up = height > 0 ? clamp((y - r.y) / height) : 0;
  const fwd = axis === 'x' ? z - (r.z + 0.5) : x - (r.x + 0.5);
  return [right, up, fwd];
}
/** BlockPos.spiralAround (the columns, centre first, in rings) */
function* spiral(ox: number, oz: number, radius: number, first: number, second: number): Generator<[number, number]> {
  const dirs = [first, second, OPP[first], OPP[second]], legs = 4 * radius;
  let x = ox + DX[second], z = oz + DZ[second], leg = -1, legSize = 0, legIndex = 0;
  for (;;) {
    const d = dirs[(leg + 4) % 4]; x += DX[d]; z += DZ[d];
    if (legIndex >= legSize) { if (leg >= legs) return; leg++; legIndex = 0; legSize = (leg >> 1) + 1; }
    legIndex++;
    yield [x, z];
  }
}
