// Item entities (ItemEntity): dropped stacks that fall, float, merge and get picked up.
import { movesTouch } from '../shared/fall';
import type { Sim } from '../sim/sim';
import { F } from '../shared/stateinfo';
import type { Items, ItemStack } from './items';
import type { Rng } from './loot';
import { limitPistonMovement, Pushed } from './pistonpush';
import { bounceSpeed } from './falls';

export interface ItemEntity {
  id: number; x: number; y: number; z: number; ox: number; oy: number; oz: number; vx: number; vy: number; vz: number;
  stack: ItemStack; age: number; pickupDelay: number; onGround: boolean; bobOffs: number; tickCount: number; dead: boolean;
  /** ItemEntity.health (5 when absent): explosions and fire wear it down */
  health?: number;
  /** Entity.remainingFireTicks: a burning item */
  fireTicks?: number;
  /** ItemEntity.getOwner when a mob threw it (BehaviorUtils.throwItem: an allay, a villager) */
  owner?: unknown;
  /** Entity.fallDistance, and whether the player threw it (ItemEntity.getOwner: a sculk shrieker knows who it was) */
  fall?: number; thrower?: boolean;
  /** Entity.finalMovementsThisTick: its last move (from, to, the movement asked for), counted again on the ticks it rests */
  lastMove?: number[];
  /** Entity.wasTouchingWater */
  wasInWater?: boolean;
  /** Entity.portalCooldown */
  portalCooldown?: number;
  /** a stack a server owns (multiplayer): it only falls and slides here; hidden until the server says what it is */
  remote?: boolean; hidden?: boolean;
}
/** fluid queries shared with the player code: height of the fluid in a block (0 to 1) and FlowingFluid.getFlow */
export interface FluidInfo { fluidHeightAt(x: number, y: number, z: number, kind: number): number; flow(x: number, y: number, z: number, kind: number): [number, number, number]; }
const W = 0.125, H = 0.25; // EntityType.ITEM is 0.25 x 0.25

export class Entities {
  items: ItemEntity[] = []; private nextId = 1;
  /** called when the player took something: the entity, how many items */
  onPickup: ((e: ItemEntity, count: number) => void) | null = null;
  /** Entity.checkFallDamage (GameEvent.HIT_GROUND) and Block.stepOn of the block under a stack on the ground */
  onLand: ((e: ItemEntity) => void) | null = null; onStand: ((e: ItemEntity) => void) | null = null;
  /** Entity.doWaterSplashEffect (a stack that falls into water) and the bounce off a block (GameEvent.BOUNCE) */
  onSplash: ((e: ItemEntity, surface: number) => void) | null = null; onBounce: ((e: ItemEntity) => void) | null = null;
  /** a stack took damage (GameEvent.ENTITY_DAMAGE, from whoever did it) */
  onHurt: ((e: ItemEntity, by: unknown) => void) | null = null;
  /** Entity.handlePortal: true when the stack went through a portal into another dimension */
  onPortal: ((e: ItemEntity) => boolean) | null = null;
  /**
   * ItemEntity.hurtServer: the stack loses points of its five (whole ones), and at none it is gone. A fireproof item takes no
   * harm from fire (DataComponents.DAMAGE_RESISTANT). True when it was hurt
   */
  hurt(e: ItemEntity, amount: number, fire = false, by: unknown = null): boolean {
    if (e.dead || (fire && this.it.data.has(e.stack.id, 'damage_resistant'))) return false;
    e.health = Math.trunc((e.health ?? 5) - amount);
    this.onHurt?.(e, by);
    if (e.health <= 0) { this.destroyed(e); e.dead = true; }
    return true;
  }
  /**
   * Item.onDestroyed: a bundle (BundleItem) or a shulker box (BlockItem) that is burnt or blown up lets out what it held, each
   * stack where it was (ItemUtils.onContainerDestroyed)
   */
  private destroyed(e: ItemEntity) {
    const st = e.stack, out = [...(st.bundle ?? []), ...(st.container ?? [])].filter((s): s is ItemStack => !!s && s.count > 0);
    delete st.bundle; delete st.container;
    for (const s of out) this.spawn(e.x, e.y, e.z, this.it.copy(s));
  }
  private noBounce: Uint8Array | null = null;
  constructor(private sim: Sim, private it: Items, private rng: Rng, private fluids: FluidInfo) {}
  private rd(lo: number, hi: number) { return lo + this.rng.nextFloat() * (hi - lo); }
  /** new ItemEntity(level, x, y, z, stack): a small random hop */
  spawn(x: number, y: number, z: number, stack: ItemStack, vx = this.rng.nextFloat() * 0.2 - 0.1, vy = 0.2, vz = this.rng.nextFloat() * 0.2 - 0.1, pickupDelay = 10): ItemEntity {
    const e: ItemEntity = { id: this.nextId++, x, y, z, ox: x, oy: y, oz: z, vx, vy, vz, stack, age: 0, pickupDelay, onGround: false, bobOffs: this.rng.nextFloat() * Math.PI * 2, tickCount: 0, dead: false };
    this.items.push(e); return e;
  }
  /** the game rule block_drops (Block.popResource drops nothing without it) */
  blockDrops: () => boolean = () => true;
  /** Block.popResource */
  popResource(bx: number, by: number, bz: number, stack: ItemStack) {
    if (stack.count <= 0 || !this.blockDrops()) return;
    this.spawn(bx + 0.5 + this.rd(-0.25, 0.25), by + 0.5 + this.rd(-0.25, 0.25) - H / 2, bz + 0.5 + this.rd(-0.25, 0.25), stack);
  }
  /** Block.popResourceFromFace */
  popResourceFromFace(bx: number, by: number, bz: number, face: number, stack: ItemStack) {
    if (stack.count <= 0 || !this.blockDrops()) return;
    const sx = face === 4 ? -1 : face === 5 ? 1 : 0, sy = face === 0 ? -1 : face === 1 ? 1 : 0, sz = face === 2 ? -1 : face === 3 ? 1 : 0;
    const x = bx + 0.5 + (sx === 0 ? this.rd(-0.25, 0.25) : sx * (0.5 + W)), y = by + 0.5 + (sy === 0 ? this.rd(-0.25, 0.25) : sy * (0.5 + H / 2)) - H / 2, z = bz + 0.5 + (sz === 0 ? this.rd(-0.25, 0.25) : sz * (0.5 + W));
    this.spawn(x, y, z, stack, sx === 0 ? this.rd(-0.1, 0.1) : sx * 0.1, sy === 0 ? this.rd(0, 0.1) : sy * 0.1 + 0.1, sz === 0 ? this.rd(-0.1, 0.1) : sz * 0.1);
  }
  /** Entity.kill for a dropped stack */
  remove(e: ItemEntity) { e.dead = true; this.items = this.items.filter((o) => o !== e); }
  private box(e: ItemEntity): number[] { return [e.x - W, e.y, e.z - W, e.x + W, e.y + H, e.z + W]; }
  /** the dropped stacks as a piston sees them (Entity.move with MoverType.PISTON) */
  *pushed(): Iterable<Pushed> {
    const sim = this.sim, box = (e: ItemEntity) => this.box(e);
    for (const e of this.items) {
      if (e.dead) continue;
      yield {
        get x() { return e.x; }, get y() { return e.y; }, get z() { return e.z; }, get onGround() { return e.onGround; },
        box: () => box(e),
        pistonMove: (axis, amount, gameTime) => {
          amount = limitPistonMovement(e as ItemEntity & { pistonDeltas?: number[]; pistonTime?: number }, axis, amount, gameTime); if (amount === 0) return;
          const mv = [0, 0, 0]; mv[axis] = amount;
          const m = sim.collideBox(box(e), mv[0], mv[1], mv[2]);
          e.x += m[0]; e.y += m[1]; e.z += m[2];
          e.onGround = m[1] !== mv[1] && mv[1] < 0;
        },
        setVel: (axis, v) => { if (axis === 0) e.vx = v; else if (axis === 1) e.vy = v; else e.vz = v; },
      };
    }
  }
  /**
   * EntityFluidInteraction.update and applyCurrentsTo (26.4) for a stack: each fluid's current (the summed flow of the blocks
   * it reaches, weaker where shallow) normalised at its flow scale (water 0.014, lava 0.0023333333 or 0.007 where it is
   * fast), both added; a push too small to move a stack at rest is made 0.0045
   */
  private currents(e: ItemEntity) {
    const b = this.box(e), x0 = Math.floor(b[0] + 0.001), x1 = Math.ceil(b[3] - 0.001), y0 = Math.floor(b[1] + 0.001), y1 = Math.ceil(b[4] - 0.001), z0 = Math.floor(b[2] + 0.001), z1 = Math.ceil(b[5] - 0.001);
    const depth = [0, 0, 0], fx = [0, 0, 0], fy = [0, 0, 0], fz = [0, 0, 0], cnt = [0, 0, 0], info = this.sim.info;
    for (let x = x0; x < x1; x++) for (let y = y0; y < y1; y++) for (let z = z0; z < z1; z++) {
      const k = info.fluid[this.sim.get(x, y, z)] & 3; if (k !== 1 && k !== 2) continue;
      const h = this.fluids.fluidHeightAt(x, y, z, k); if (h <= 0) continue;
      const top = y + h; if (top < b[1] + 0.001) continue;
      depth[k] = Math.max(top - b[1], depth[k]);
      const v = this.fluids.flow(x, y, z, k), sc = depth[k] < 0.4 ? depth[k] : 1;
      fx[k] += v[0] * sc; fy[k] += v[1] * sc; fz[k] += v[2] * sc; cnt[k]++;
    }
    let ix = 0, iy = 0, iz = 0;
    for (let k = 1; k <= 2; k++) {
      const l2 = fx[k] * fx[k] + fy[k] * fy[k] + fz[k] * fz[k]; if (!cnt[k] || l2 < Math.fround(1.0e-5)) continue;
      const l = Math.sqrt(l2), sc = k === 1 ? 0.014 : this.sim.fastLava ? 0.007 : Math.fround(0.0023333333);
      ix += (fx[k] / l) * sc; iy += (fy[k] / l) * sc; iz += (fz[k] / l) * sc;
    }
    const il = Math.sqrt(ix * ix + iy * iy + iz * iz), F45 = Math.fround(0.0045);
    if ((e.vx + ix) * (e.vx + ix) + (e.vz + iz) * (e.vz + iz) < 9.0e-6 && il > Math.fround(1.0e-5) && il < F45) { ix = (ix / il) * F45; iy = (iy / il) * F45; iz = (iz / il) * F45; }
    e.vx += ix; e.vy += iy; e.vz += iz;
  }
  /**
   * Entity.applyEffectsFromBlocks for a stack (26.4): Block.stepOn of what it lies on, then its fall: the move's (or, on a
   * tick it rests, the last move's again: applyEffectsFromBlocksForLastMovements) drop is added, water touched on the way or
   * around it ends it, lava halves it, and on the ground it lands (Block.fallOn, GameEvent.HIT_GROUND)
   */
  private itemFall(e: ItemEntity, moves: number[], water: number) {
    const sim = this.sim;
    if (e.onGround) this.onStand?.(e);
    const r = movesTouch(moves, (x, y, z) => [x - W, y, z - W, x + W, y + H, z + W], (x, y, z) => sim.get(x, y, z), sim.info.fluid, (x, y, z) => this.fluids.fluidHeightAt(x, y, z, 1), (st) => (this.fallReset ??= sim.rules.tag('fall_damage_resetting'))[st] === 1, () => { e.fall = 0; });
    let fall = e.fall ?? 0;
    if (r.dy < 0) fall -= r.dy;
    fall *= r.water || water > 0 ? 0 : this.fluidDepth(e, 2) > 0 ? 0.5 : 1;
    e.fall = fall;
    if (e.onGround) { if (fall > 0) this.onLand?.(e); e.fall = 0; }
  }
  private fallReset: Uint8Array | null = null;
  private tickItem(e: ItemEntity) {
    const sim = this.sim, info = sim.info;
    e.tickCount++;
    if (e.pickupDelay > 0 && e.pickupDelay !== 32767) e.pickupDelay--;
    e.ox = e.x; e.oy = e.y; e.oz = e.z;
    // the fluid state from the end of the previous tick decides between floating and falling
    const water = this.fluidDepth(e, 1), surface = this.lastSurface, lava = water > 0 ? 0 : this.fluidDepth(e, 2);
    // Entity.updateFluidInteraction: a stack that falls into water splashes (not on its first tick)
    if (water > 0 && !e.wasInWater && e.tickCount > 1 && !e.remote) this.onSplash?.(e, surface);
    e.wasInWater = water > 0;
    if (water > 0.1) { e.vx *= 0.99; e.vy += e.vy < 0.06 ? 5.0e-4 : 0; e.vz *= 0.99; }
    else if (lava > 0.1) { e.vx *= 0.95; e.vy += e.vy < 0.06 ? 5.0e-4 : 0; e.vz *= 0.95; }
    else e.vy -= 0.04;
    // an item stuck inside a block is pushed towards the closest free neighbour
    if (this.inBlock(e)) this.pushOut(e);
    if (!e.onGround || e.vx * e.vx + e.vz * e.vz > 1.0e-5 || (e.tickCount + e.id) % 4 === 0) {
      const m = sim.collideBox(this.box(e), e.vx, e.vy, e.vz);
      const hitX = Math.abs(m[0] - e.vx) > 1e-9, hitZ = Math.abs(m[2] - e.vz) > 1e-9, hitY = Math.abs(m[1] - e.vy) > 1e-9;
      e.onGround = hitY && e.vy < 0;
      e.lastMove = [e.x, e.y, e.z, e.x + m[0], e.y + m[1], e.z + m[2], e.vx, e.vy, e.vz];
      e.x += m[0]; e.y += m[1]; e.z += m[2];
      if (!e.remote) this.itemFall(e, e.lastMove, water);
      if (hitX) e.vx = 0; if (hitZ) e.vz = 0;
      if (hitY) {
        // Entity.restituteMovementAfterCollisions: four fifths of a block's bounce for what is not alive (not off honey)
        const st = sim.get(Math.floor(e.x), Math.floor(e.y - 0.2), Math.floor(e.z)), nb = (this.noBounce ??= sim.rules.tag('suppresses_bounce'));
        const nv = e.onGround && !nb[st] ? bounceSpeed(e.vy, m[1], Math.fround(Math.fround(info.bounceRestitution(sim.blocks.name(st))) * Math.fround(0.8)), 0.04, Math.fround(0.98)) : null;
        if (nv !== null) { e.vy = nv; if (!e.remote) this.onBounce?.(e); } else e.vy = 0;
      }
      let ground = 0.98;
      if (e.onGround) { const below = sim.get(Math.floor(e.x), Math.floor(e.y - 0.999999), Math.floor(e.z)); ground *= info.blockData.get(sim.blocks.name(below))?.friction ?? 0.6; }
      e.vx *= ground; e.vy *= 0.98; e.vz *= ground;
      if (e.onGround && e.vy < 0) e.vy *= -0.5;
    } else if (!e.remote) this.itemFall(e, e.lastMove ?? [], water);
    // (a server's stack does no more here: the server merges, burns and takes it away)
    if (e.remote) return;
    // Entity.applyEffectsFromBlocks: the blocks the stack lies in hear about it (a wooden pressure plate goes down)
    { const q = this.box(e), E = 1e-5; sim.standing = e.onGround; sim.standingY = e.y; for (let x = Math.floor(q[0] + E); x <= Math.floor(q[3] - E); x++) for (let y = Math.floor(q[1] + E); y <= Math.floor(q[4] - E); y++) for (let z = Math.floor(q[2] + E); z <= Math.floor(q[5] - E); z++) sim.entityInside(x, y, z); sim.standing = false; }
    if (this.onPortal?.(e)) return;
    const moved = Math.floor(e.ox) !== Math.floor(e.x) || Math.floor(e.oy) !== Math.floor(e.y) || Math.floor(e.oz) !== Math.floor(e.z);
    if (e.tickCount % (moved ? 2 : 40) === 0 && this.mergable(e)) this.mergeNear(e);
    e.age++;
    this.currents(e);
    // lava burns items, the void takes them, five minutes on the ground too
    const fireproof = this.it.data.has(e.stack.id, 'damage_resistant');
    if (this.fluidDepth(e, 2) > 0 && !fireproof) { this.destroyed(e); e.dead = true; }
    // BaseFireBlock.entityInside: fire (1 a tick) and soul fire (2) eat away the five points an item has, and set it alight;
    // a burning item loses a point a second until it lands in water. CactusBlock.entityInside: a point a tick
    if (!e.dead) {
      const b = this.box(e), E = 1.0e-5; let burn = 0, cactus = false;
      for (let x = Math.floor(b[0] + E); x <= Math.floor(b[3] - E); x++) for (let y = Math.floor(b[1] + E); y <= Math.floor(b[4] - E); y++) for (let z = Math.floor(b[2] + E); z <= Math.floor(b[5] - E); z++) {
        const n = this.sim.blocks.name(this.sim.get(x, y, z)); if (n === 'fire') burn = Math.max(burn, 1); else if (n === 'soul_fire') burn = 2; else if (n === 'cactus') cactus = true;
      }
      if (cactus) this.hurt(e, 1);
      if (!fireproof && !e.dead) {
        if (burn) { e.fireTicks = Math.max(e.fireTicks ?? 0, 160); this.hurt(e, burn, true); }
        else if ((e.fireTicks ?? 0) > 0) { if (this.fluidDepth(e, 1) > 0) e.fireTicks = 0; else { if (e.fireTicks! % 20 === 0) this.hurt(e, 1, true); e.fireTicks!--; } }
      }
    }
    if (e.age >= 6000 || e.y < -128) e.dead = true;
  }
  private fluidDepth(e: ItemEntity, kind: number): number {
    const b = this.box(e); let depth = 0;
    for (let x = Math.floor(b[0] + 0.001); x < Math.ceil(b[3] - 0.001); x++) for (let y = Math.floor(b[1] + 0.001); y < Math.ceil(b[4] - 0.001); y++) for (let z = Math.floor(b[2] + 0.001); z < Math.ceil(b[5] - 0.001); z++) {
      const h = this.fluids.fluidHeightAt(x, y, z, kind); if (h > 0 && y + h >= b[1] + 0.001) { depth = Math.max(depth, y + h - (b[1] + 0.001)); this.lastSurface = y + h; }
    }
    return depth;
  }
  /** the top of the last block of fluid fluidDepth found (EntityFluidInteraction's tracker position: where a splash comes up) */
  lastSurface = 0;
  private inBlock(e: ItemEntity): boolean { return boxInBlock(this.sim, this.box(e)); }
  /** Entity.moveTowardsClosestSpace */
  private pushOut(e: ItemEntity) { moveTowardsClosestSpace(this.sim, this.rng, e, e.y + H / 2); }
  private mergable(e: ItemEntity): boolean { return !e.dead && e.pickupDelay !== 32767 && e.age < 6000 && e.stack.count < this.it.maxStack(e.stack.id); }
  private mergeNear(e: ItemEntity) {
    for (const o of this.items) {
      if (o === e || !this.mergable(o) || !this.mergable(e)) continue;
      if (Math.abs(o.x - e.x) >= W * 2 + 0.5 || Math.abs(o.z - e.z) >= W * 2 + 0.5 || o.y >= e.y + H || o.y + H <= e.y) continue;
      if (!this.it.same(e.stack, o.stack) || e.stack.count + o.stack.count > this.it.maxStack(e.stack.id)) continue;
      // the smaller stack joins the larger one
      const [to, from] = o.stack.count < e.stack.count ? [e, o] : [o, e];
      to.stack.count += from.stack.count; from.stack.count = 0; from.dead = true;
      to.pickupDelay = Math.max(to.pickupDelay, from.pickupDelay); to.age = Math.min(to.age, from.age);
      if (e.dead) break;
    }
  }
  /** one game tick. `take` is the player's Inventory.add; box is the player's box grown by (1, 0.5, 1), or null when nothing can be picked up */
  tick(pickBox: number[] | null, take: (s: ItemStack) => boolean, move = true) {
    // (move: the world runs this tick; frozen, the items keep still but can still be picked up)
    if (move) { const list = this.items; for (let i = 0, n = list.length; i < n; i++) if (!list[i].dead) this.tickItem(list[i]); }
    if (pickBox) for (const e of this.items) {
      if (e.dead || e.pickupDelay !== 0) continue;
      const b = this.box(e);
      if (!(b[0] < pickBox[3] && b[3] > pickBox[0] && b[1] < pickBox[4] && b[4] > pickBox[1] && b[2] < pickBox[5] && b[5] > pickBox[2])) continue;
      const before = e.stack.count;
      if (take(e.stack)) { if (this.onPickup) this.onPickup(e, before - e.stack.count); if (e.stack.count <= 0) e.dead = true; }
    }
    if (this.items.some((e) => e.dead)) this.items = this.items.filter((e) => !e.dead);
  }
  /** ItemEntityRenderer: how many copies of the model a stack shows */
  static renderCount(count: number): number { return count <= 1 ? 1 : count <= 16 ? 2 : count <= 32 ? 3 : count <= 48 ? 4 : 5; }
  save(): unknown[] { return this.items.map((e) => ({ x: e.x, y: e.y, z: e.z, vx: e.vx, vy: e.vy, vz: e.vz, s: e.stack, age: e.age, pd: e.pickupDelay, ...(e.portalCooldown ? { pc: e.portalCooldown } : {}) })); }
  load(list: unknown) {
    this.items = [];
    if (Array.isArray(list)) for (const o of list) if (o && o.s && typeof o.s.id === 'string') { const e = this.spawn(o.x, o.y, o.z, o.s, o.vx ?? 0, o.vy ?? 0, o.vz ?? 0, o.pd ?? 0); e.age = o.age ?? 0; if (typeof o.pc === 'number') e.portalCooldown = o.pc; }
  }
}
/** Level.noCollision turned around: some block's collision boxes overlap the box */
export function boxInBlock(sim: Sim, b: number[]): boolean {
  const info = sim.info, E = 1.0e-7;
  for (let x = Math.floor(b[0] + E); x <= Math.floor(b[3] - E); x++) for (let y = Math.floor(b[1] + E); y <= Math.floor(b[4] - E); y++) for (let z = Math.floor(b[2] + E); z <= Math.floor(b[5] - E); z++) {
    const sh = info.collision[sim.get(x, y, z)]; if (sh === 0) continue;
    const a = info.shapes[sh];
    for (let i = 0; i < a.length; i += 6) if (b[0] + E < x + a[i + 3] && b[3] - E > x + a[i] && b[1] + E < y + a[i + 4] && b[4] - E > y + a[i + 1] && b[2] + E < z + a[i + 5] && b[5] - E > z + a[i + 2]) return true;
  }
  return false;
}
/** Entity.moveTowardsClosestSpace: an entity stuck in a block is sent towards the nearest open side (not down), cy the height of its middle */
export function moveTowardsClosestSpace(sim: Sim, rng: Rng, e: { x: number; y: number; z: number; vx: number; vy: number; vz: number }, cy: number) {
  const bx = Math.floor(e.x), by = Math.floor(cy), bz = Math.floor(e.z), dx = e.x - bx, dy = cy - by, dz = e.z - bz;
  const full = (x: number, y: number, z: number) => (sim.info.flags[sim.get(x, y, z)] & F.FULL_COLLISION) !== 0;
  let best = -1, bestD = Infinity;
  const cand: [number, number][] = [[2, dz], [3, 1 - dz], [4, dx], [5, 1 - dx], [1, 1 - dy]];
  const off = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]];
  for (const [d, dist] of cand) { if (dist < bestD && !full(bx + off[d][0], by + off[d][1], bz + off[d][2])) { bestD = dist; best = d; } }
  if (best < 0) best = 1;
  const speed = rng.nextFloat() * 0.2 + 0.1, sign = best === 4 || best === 2 || best === 0 ? -1 : 1;
  e.vx *= 0.75; e.vy *= 0.75; e.vz *= 0.75;
  if (best >= 4) e.vx = sign * speed; else if (best <= 1) e.vy = sign * speed; else e.vz = sign * speed;
}
