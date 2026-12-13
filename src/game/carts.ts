// Minecarts: AbstractMinecart with OldMinecartBehavior (how carts move unless the minecart_improvements experiment is on)
// and NewMinecartBehavior (how they move with it), Minecart, MinecartChest, MinecartFurnace, MinecartTNT and
// MinecartHopper, ported method by method from the game. The movement needs nothing but the blocks, so the same code
// runs in the node tests that compare it with the real server.
import { sweptHits } from '../shared/fall';
import type { Blocks } from '../shared/blocks';
import { StateInfo, F } from '../shared/stateinfo';
import type { Rails } from '../sim/rails';
import { AE, AW, AN, AS, EW, NS, POWERED_RAIL, ACTIVATOR_RAIL } from '../sim/rails';
import { collectBoxes, collideWithShapes, type BlockReader } from './mobs/physics';
import { borderBoxes } from './worldborder';
import { f, sinT, cosT } from '../gen/num';
import type { ItemStack } from './items';

export type CartType = 'minecart' | 'chest_minecart' | 'furnace_minecart' | 'tnt_minecart' | 'hopper_minecart' | 'command_block_minecart' | 'spawner_minecart';
export const CART_TYPES: CartType[] = ['minecart', 'chest_minecart', 'furnace_minecart', 'tnt_minecart', 'hopper_minecart', 'command_block_minecart', 'spawner_minecart'];
/** a living thing a cart meets: it is in the way of a moving cart, gets pushed by one and can ride in one */
export interface CartPeer {
  x: number; y: number; z: number; vx: number; vy: number; vz: number; yRot: number;
  box(): number[]; readonly isPlayer: boolean; removed?: boolean; climbing?: boolean; alive?: boolean;
  /** the cart it sits in, and how far below the seat its feet are (EntityAttachment.VEHICLE: 0.6 for players, 0.7 for zombies and skeletons) */
  vehicle?: Cart | null; ridingOffset?: number;
  /** Entity.canRide: false for the kinds that never get in (wardens) */
  canRide?(): boolean;
  /** players: the direction they want to go (ServerPlayer.getLastClientMoveIntent) */
  moveIntent?(): [number, number];
}
export interface Cart {
  id: number; type: CartType;
  x: number; y: number; z: number; xo: number; yo: number; zo: number; vx: number; vy: number; vz: number;
  /** Entity.portalCooldown */
  portalCooldown?: number;
  /** destroyed by a player's own blow (ContainerEntity.chestVehicleDestroyed) */
  byPlayer?: boolean;
  yRot: number; xRot: number; yRotO: number; xRotO: number;
  onGround: boolean; onRails: boolean; flipped: boolean; hCollision: boolean; inWater: boolean; fallDistance: number;
  /** the drop of the moves since the blocks last acted on the cart (Entity.movementThisTick), and lava around it at the start of the tick */
  movedDy?: number; inLava?: boolean;
  /** VehicleEntity: the wobble after a hit and the damage that adds up to breaking it */
  hurtTime: number; hurtDir: number; damage: number; dead: boolean; age: number;
  /** ContainerEntity: the loot table that fills a chest minecart when first opened or broken (mineshafts), and its seed */
  lootTable?: string; lootSeed?: string;
  rider: CartPeer | null;
  /** chest (27 slots) and hopper (5 slots) carts */
  items?: (ItemStack | null)[];
  /** furnace cart: ticks of fuel left and the push it gives itself */
  fuel?: number; pushX?: number; pushY?: number; pushZ?: number;
  /** TNT cart: ticks until it goes off (-1: not primed) */
  fuse?: number;
  /** hopper cart: switched off by an activator rail; took an item this tick; ticks until the next item (as a hopper block entity) */
  enabled?: boolean; consumed?: boolean; cooldown?: number;
  /** command block cart: its BaseCommandBlock, and the tick it last ran (MinecartCommandBlock.lastActivated) */
  cb?: import('./commandblocks').CommandBlockData; lastActivated?: number;
  /** spawner cart: its BaseSpawner */
  spawner?: import('./spawner').SpawnerData;
  /** Entity.customName */
  name?: string;
  /** Entity.firstTick (kept as HasTicked): the experimental movement sets a new cart on its rails the first time it ticks */
  firstTick?: boolean;
  /** Entity.verticalCollision of the last move */
  vCollision?: boolean;
}
/** what carts need from the world around them */
export interface CartHost {
  blocks: Blocks; info: StateInfo; level: BlockReader; rails: Rails;
  /** the living things near a box */
  peers(): Iterable<CartPeer>;
  /** BlockState.entityInside for the blocks a box touches (detector rails, pressure plates, tripwire) */
  touch(box: number[]): void;
  random(): number;
  /** the dimension's gameplay/fast_lava (lava pushes harder) */
  fastLava?(): boolean;
  /** fluids, for carts in water */
  fluids?: { fluidHeightAt(x: number, y: number, z: number, kind: number): number; flow(x: number, y: number, z: number, kind: number): number[] };
  /** AbstractContainerMenu.getRedstoneSignalFromContainer */
  containerSignal?(items: (ItemStack | null)[]): number;
  /** a cart was destroyed: it drops itself (and what it carried) */
  onDestroy?(c: Cart, drop: boolean): void;
  /** VehicleEntity.hurtServer: GameEvent.ENTITY_DAMAGE, from whoever hit it */
  onHurt?(c: Cart, by: unknown): void;
  /** MinecartTNT.explode */
  onExplode?(c: Cart, power: number): void;
  onSound?(name: string, x: number, y: number, z: number, volume: number, pitch: number): void;
  onParticle?(name: string, x: number, y: number, z: number): void;
  /** MinecartHopper.suckInItems */
  onSuck?(c: Cart): boolean;
  /** a rider has to leave (activator rail, the cart broke) */
  onEject?(c: Cart, rider: CartPeer): void;
  /** someone got in or out (GameEvent.ENTITY_MOUNT and ENTITY_DISMOUNT) */
  onMount?(c: Cart, rider: CartPeer, on: boolean): void;
  /** a block of TNT under the wheels and other things the cart lands on: Block.fallOn */
  rulesTnt?(): boolean;
  /** MinecartCommandBlock.activateMinecart: a powered activator rail runs its command (once in four ticks) */
  onCommandRail?(c: Cart): void;
  /** MinecartSpawner.tick: its spawner's turn where the cart is */
  onSpawnerTick?(c: Cart): void;
}

/** EntityDimensions.makeBoundingBox for sized(0.98F, 0.7F) */
export const CART_HALF = f(f(0.98) / 2), CART_HEIGHT = f(0.7);
const RAD = f(Math.PI / 180);
/** 1.0E-5F, the float the experimental movement measures small steps against */
const E5 = f(1.0e-5);
/** Mth.SQRT_OF_TWO */
const SQRT2F = f(Math.SQRT2);
/** Vec3.normalize: (0, 0, 0) when shorter than 1.0E-5F */
const norm = (x: number, y: number, z: number): [number, number, number] => { const l = Math.sqrt(x * x + y * y + z * z); return l < E5 ? [0, 0, 0] : [x / l, y / l, z / l]; };
/** Mth.rotLerp */
const rotLerpF = (a: number, from: number, to: number) => f(from + f(a * wrapDegreesF(f(to - from))));
function wrapDegreesF(v: number): number { let d = f(v % 360); if (d >= 180) d = f(d - 360); if (d < -180) d = f(d + 360); return d; }
/** NewMinecartBehavior.isDecending: a movement that goes down the slope of a rail shape */
const descending = (mx: number, mz: number, shape: number) => (shape === AE ? mx < 0 : shape === AW ? mx > 0 : shape === AN ? mz > 0 : shape === AS ? mz < 0 : false);
/** NewMinecartBehavior.TrackIteration */
interface TrackIteration { movementLeft: number; first: boolean; gainedSlope: boolean; halted: boolean; boosted: boolean }
/** AbstractMinecart.EXITS: where the two ends of each rail shape lead (x, y, z) */
const EXITS: number[][][] = [
  [[0, 0, -1], [0, 0, 1]], [[-1, 0, 0], [1, 0, 0]], [[-1, -1, 0], [1, 0, 0]], [[-1, 0, 0], [1, -1, 0]], [[0, 0, -1], [0, -1, 1]], [[0, -1, -1], [0, 0, 1]],
  [[0, 0, 1], [1, 0, 0]], [[0, 0, 1], [-1, 0, 0]], [[0, 0, -1], [-1, 0, 0]], [[0, 0, -1], [1, 0, 0]],
];
// ---------------- Mth.atan2 (the table based one)
const FRAC_BIAS = (() => { const dv = new DataView(new ArrayBuffer(8)); dv.setBigInt64(0, 4805340802404319232n); return dv.getFloat64(0); })();
const ASIN_TAB = new Float64Array(257), COS_TAB = new Float64Array(257);
for (let i = 0; i < 257; i++) { const a = Math.asin(i / 256); COS_TAB[i] = Math.cos(a); ASIN_TAB[i] = a; }
const bits = new DataView(new ArrayBuffer(8));
function fastInvSqrt(x: number): number {
  const half = 0.5 * x;
  bits.setFloat64(0, x); const i = 6910469410427058090n - (bits.getBigInt64(0) >> 1n);
  bits.setBigInt64(0, i); x = bits.getFloat64(0);
  return x * (1.5 - half * x * x);
}
export function atan2T(y: number, x: number): number {
  const d = x * x + y * y; if (d !== d) return NaN;
  const negY = y < 0; if (negY) y = -y;
  const negX = x < 0; if (negX) x = -x;
  const steep = y > x; if (steep) { const t = x; x = y; y = t; }
  const rinv = fastInvSqrt(d); x *= rinv; y *= rinv;
  const yp = FRAC_BIAS + y;
  bits.setFloat64(0, yp); const index = bits.getInt32(4);
  const phi = ASIN_TAB[index], cPhi = COS_TAB[index], sPhi = yp - FRAC_BIAS, sd = y * cPhi - x * sPhi;
  let theta = phi + (6.0 + sd * sd) * sd * 0.16666666666666666;
  if (steep) theta = Math.PI / 2 - theta;
  if (negX) theta = Math.PI - theta;
  if (negY) theta = -theta;
  return theta;
}
/** Mth.wrapDegrees(float) */
const wrapDegrees = (v: number) => { let d = f(v % 360); if (d >= 180) d = f(d - 360); if (d < -180) d = f(d + 360); return d; };
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const sweep = (b: number[], dx: number, dy: number, dz: number) => [Math.min(b[0], b[0] + dx), Math.min(b[1], b[1] + dy), Math.min(b[2], b[2] + dz), Math.max(b[3], b[3] + dx), Math.max(b[4], b[4] + dy), Math.max(b[5], b[5] + dz)];
const hits = (a: number[], b: number[]) => a[0] < b[3] && a[3] > b[0] && a[1] < b[4] && a[4] > b[1] && a[2] < b[5] && a[5] > b[2];
const scratch: number[] = [];

export class Carts {
  list: Cart[] = [];
  private nextId = 1;
  /** AbstractMinecart.useExperimentalMovement: the world has the minecart_improvements flag (NewMinecartBehavior) */
  experimental = false;
  /** GameRules.MAX_MINECART_SPEED: the top speed of the experimental movement, in blocks a second */
  maxSpeedRule = 8;
  constructor(public h: CartHost) {}
  box(c: Cart): number[] { return [c.x - CART_HALF, c.y, c.z - CART_HALF, c.x + CART_HALF, c.y + CART_HEIGHT, c.z + CART_HALF]; }
  /** AbstractMinecart.createMinecart */
  add(type: CartType, x: number, y: number, z: number): Cart {
    const c: Cart = {
      id: this.nextId++, type, x, y, z, xo: x, yo: y, zo: z, vx: 0, vy: 0, vz: 0, yRot: 0, xRot: 0, yRotO: 0, xRotO: 0,
      onGround: false, onRails: false, flipped: false, hCollision: false, inWater: false, fallDistance: 0, hurtTime: 0, hurtDir: 1, damage: 0, dead: false, age: 0, rider: null,
      firstTick: true,
    };
    if (type === 'chest_minecart') c.items = new Array(27).fill(null);
    else if (type === 'hopper_minecart') { c.items = new Array(5).fill(null); c.enabled = true; c.cooldown = 0; }
    else if (type === 'furnace_minecart') { c.fuel = 0; c.pushX = 0; c.pushY = 0; c.pushZ = 0; }
    else if (type === 'tnt_minecart') c.fuse = -1;
    else if (type === 'command_block_minecart') { c.cb = { command: '', success: 0, track: true, output: null, lastExec: -1, updateLast: true, powered: false, auto: false, condMet: false }; c.lastActivated = 0; }
    else if (type === 'spawner_minecart') c.spawner = { delay: 20, id: null, min: 200, max: 800, count: 4, maxNear: 6, range: 16, spawnRange: 4 };
    this.list.push(c);
    return c;
  }
  /** carts whose box touches a box */
  *inBox(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Iterable<Cart> {
    for (const c of this.list) if (!c.dead && c.x - CART_HALF < x1 && c.x + CART_HALF > x0 && c.y < y1 && c.y + CART_HEIGHT > y0 && c.z - CART_HALF < z1 && c.z + CART_HALF > z0) yield c;
  }
  private state(x: number, y: number, z: number): number { return this.h.level.getState(x, y, z); }
  private conductor(x: number, y: number, z: number): boolean { return (this.h.info.flags[this.state(x, y, z)] & F.CONDUCTOR) !== 0; }
  private isVehicle(c: Cart): boolean { return c.rider !== null; }

  // ---------------- one game tick (ServerLevel.tickNonPassenger and AbstractMinecart.tick)
  tick() {
    for (const c of this.list.slice()) if (!c.dead) this.tickCart(c);
    if (this.list.some((c) => c.dead)) this.list = this.list.filter((c) => !c.dead);
  }
  private tickCart(c: Cart) {
    c.xo = c.x; c.yo = c.y; c.zo = c.z; c.yRotO = c.yRot; c.xRotO = c.xRot; c.age++;
    if (c.type === 'hopper_minecart') c.consumed = false;
    if (c.hurtTime > 0) c.hurtTime--;
    if (c.damage > 0) c.damage = f(c.damage - 1);
    if (c.y < -128) { this.discard(c); return; }
    if (this.experimental) this.behaviorTickNew(c); else this.behaviorTick(c);
    if (c.dead) return;
    this.updateFluids(c);
    c.firstTick = false;
    // the rider goes along (Entity.positionRider, when the passenger is ticked after its vehicle)
    this.positionRider(c);
    switch (c.type) {
      case 'furnace_minecart':
        if (c.fuel! > 0) c.fuel!--;
        if (c.fuel! <= 0) { c.pushX = 0; c.pushY = 0; c.pushZ = 0; }
        if (c.fuel! > 0 && Math.floor(this.h.random() * 4) === 0) this.h.onParticle?.('large_smoke', c.x, c.y + 0.8, c.z);
        break;
      case 'tnt_minecart':
        if (c.fuse! > 0) { c.fuse!--; this.h.onParticle?.('smoke', c.x, c.y + 0.5, c.z); }
        else if (c.fuse === 0) this.explode(c, c.vx * c.vx + c.vz * c.vz);
        if (!c.dead && c.hCollision) { const sq = c.vx * c.vx + c.vz * c.vz; if (sq >= f(0.01)) this.explode(c, sq); }
        break;
      case 'hopper_minecart': this.tryConsume(c); break;
      case 'spawner_minecart': this.h.onSpawnerTick?.(c); break;
    }
  }
  /** OldMinecartBehavior.tick */
  private behaviorTick(c: Cart) {
    const R = this.h.rails;
    c.vy -= c.inWater ? 0.005 : 0.04;
    const p = this.railPos(c), state = this.state(p[0], p[1], p[2]), onRails = R.shape[state] >= 0;
    c.onRails = onRails;
    if (onRails) {
      this.moveAlongTrack(c, p, state);
      if (R.kind[state] === ACTIVATOR_RAIL) this.activate(c, R.powered[state] === 1);
    } else this.comeOffTrack(c);
    if (c.dead) return;
    this.effects(c);
    c.xRot = 0;
    const xd = c.xo - c.x, zd = c.zo - c.z;
    if (xd * xd + zd * zd > 0.001) {
      c.yRot = f((atan2T(zd, xd) * 180.0) / Math.PI);
      if (c.flipped) c.yRot = f(c.yRot + 180);
    }
    const rotDiff = wrapDegrees(f(c.yRot - c.yRotO));
    if (rotDiff < -170.0 || rotDiff >= 170.0) { c.yRot = f(c.yRot + 180); c.flipped = !c.flipped; }
    c.xRot = f(c.xRot % 360); c.yRot = f(c.yRot % 360);
    this.pushAndPickup(c);
  }
  /** AbstractMinecart.getCurrentBlockPosOrRailBelow */
  railPos(c: { x: number; y: number; z: number }): [number, number, number] {
    const x = Math.floor(c.x), z = Math.floor(c.z); let y = Math.floor(c.y);
    if (this.h.rails.shape[this.state(x, y - 1, z)] >= 0) y--;
    return [x, y, z];
  }
  /** AbstractMinecart.applyEffectsFromBlocks: what the blocks the cart is in do (the box a hair smaller, as Entity.checkInsideBlocks) */
  private effects(c: Cart) { const b = this.box(c), e = f(1.0e-5); this.h.touch([b[0] + e, b[1] + e, b[2] + e, b[3] - e, b[4] - e, b[5] - e]); }
  private maxSpeed(c: Cart): number { const base = c.inWater ? 0.2 : 0.4; return c.type === 'furnace_minecart' ? (c.inWater ? base * 0.75 : base * 0.5) : base; }
  /** applyNaturalSlowdown of each kind of cart: what is left of the speed after a tick on rails */
  private slowdown(c: Cart) {
    if (c.type === 'chest_minecart' || c.type === 'hopper_minecart') {
      // AbstractMinecartContainer: the fuller, the sooner it stops
      let keep = f(0.98);
      // (a cart whose loot is not rolled yet counts as neither full nor empty)
      if (!c.lootTable) keep = f(keep + f((15 - (this.h.containerSignal ? this.h.containerSignal(c.items!) : 0)) * f(0.001)));
      if (c.inWater) keep = f(keep * f(0.95));
      c.vx *= keep; c.vy = 0; c.vz *= keep;
      return;
    }
    if (c.type === 'furnace_minecart') {
      const px = c.pushX!, py = c.pushY ?? 0, pz = c.pushZ!;
      if (px * px + py * py + pz * pz > 1.0e-7) {
        // calculateNewPushAlong: the push turns with the track (Vec3.projectedOn the movement, at the old strength)
        if (px * px + pz * pz > 1.0e-4 && c.vx * c.vx + c.vz * c.vz > 0.001) {
          const pl = Math.sqrt(px * px + py * py + pz * pz), dot = px * c.vx + py * c.vy + pz * c.vz, inv = 1.0 / (c.vx * c.vx + c.vy * c.vy + c.vz * c.vz);
          let qx = c.vx * dot * inv, qy = c.vy * dot * inv, qz = c.vz * dot * inv; const len = Math.sqrt(qx * qx + qy * qy + qz * qz);
          if (len < f(1.0e-5)) { qx = 0; qy = 0; qz = 0; } else { qx /= len; qy /= len; qz /= len; }
          c.pushX = qx * pl; c.pushY = qy * pl; c.pushZ = qz * pl;
        }
        c.vx = c.vx * 0.8 + c.pushX!; c.vy = c.vy * 0.0 + (c.pushY ?? 0); c.vz = c.vz * 0.8 + c.pushZ!;
        if (c.inWater) { c.vx *= 0.1; c.vy *= 0.1; c.vz *= 0.1; }
      } else { c.vx *= 0.98; c.vy = 0; c.vz *= 0.98; }
    }
    const k = this.isVehicle(c) ? 0.997 : 0.96;
    c.vx *= k; c.vy = 0; c.vz *= k;
    if (c.inWater) { const w = f(0.95); c.vx *= w; c.vy *= w; c.vz *= w; }
  }
  /** OldMinecartBehavior.moveAlongTrack */
  private moveAlongTrack(c: Cart, pos: [number, number, number], state: number) {
    const R = this.h.rails, shape = R.shape[state];
    c.fallDistance = 0;
    let x = c.x, y = c.y, z = c.z;
    const oldPos = this.getPos(x, y, z);
    y = pos[1];
    let powerTrack = false, haltTrack = false;
    if (R.kind[state] === POWERED_RAIL) { powerTrack = R.powered[state] === 1; haltTrack = !powerTrack; }
    let slide = 0.0078125;
    if (c.inWater) slide *= 0.2;
    switch (shape) {
      case AE: c.vx -= slide; y++; break;
      case AW: c.vx += slide; y++; break;
      case AN: c.vz += slide; y++; break;
      case AS: c.vz -= slide; y++; break;
    }
    const exit0 = EXITS[shape][0], exit1 = EXITS[shape][1];
    let xD = exit1[0] - exit0[0], zD = exit1[2] - exit0[2];
    const length = Math.sqrt(xD * xD + zD * zD);
    if (c.vx * xD + c.vz * zD < 0.0) { xD = -xD; zD = -zD; }
    const pow = Math.min(2.0, Math.sqrt(c.vx * c.vx + c.vz * c.vz));
    c.vx = (pow * xD) / length; c.vz = (pow * zD) / length;
    // a player in the cart gets it going
    const rider = c.rider;
    if (rider && rider.isPlayer && rider.moveIntent) {
      const mi = rider.moveIntent();
      if (mi[0] * mi[0] + mi[1] * mi[1] > 0.0 && c.vx * c.vx + c.vz * c.vz < 0.01) { c.vx += mi[0] * 0.001; c.vz += mi[1] * 0.001; haltTrack = false; }
    }
    if (haltTrack) {
      if (Math.sqrt(c.vx * c.vx + c.vz * c.vz) < 0.03) { c.vx = 0; c.vy = 0; c.vz = 0; }
      else { c.vx *= 0.5; c.vy = 0; c.vz *= 0.5; }
    }
    const x0 = pos[0] + 0.5 + exit0[0] * 0.5, z0 = pos[2] + 0.5 + exit0[2] * 0.5, x1 = pos[0] + 0.5 + exit1[0] * 0.5, z1 = pos[2] + 0.5 + exit1[2] * 0.5;
    xD = x1 - x0; zD = z1 - z0;
    let progress: number;
    if (xD === 0.0) progress = z - pos[2];
    else if (zD === 0.0) progress = x - pos[0];
    else progress = ((x - x0) * xD + (z - z0) * zD) * 2.0;
    x = x0 + xD * progress; z = z0 + zD * progress;
    c.x = x; c.y = y; c.z = z;
    const scale = this.isVehicle(c) ? 0.75 : 1.0, max = this.maxSpeed(c);
    this.move(c, clamp(scale * c.vx, -max, max), 0.0, clamp(scale * c.vz, -max, max));
    if (c.dead) return;
    if (exit0[1] !== 0 && Math.floor(c.x) - pos[0] === exit0[0] && Math.floor(c.z) - pos[2] === exit0[2]) c.y += exit0[1];
    else if (exit1[1] !== 0 && Math.floor(c.x) - pos[0] === exit1[0] && Math.floor(c.z) - pos[2] === exit1[2]) c.y += exit1[1];
    this.slowdown(c);
    const newPos = this.getPos(c.x, c.y, c.z);
    if (newPos && oldPos) {
      const speed = (oldPos[1] - newPos[1]) * 0.05, other = Math.sqrt(c.vx * c.vx + c.vz * c.vz);
      if (other > 0.0) { const k = (other + speed) / other; c.vx *= k; c.vz *= k; }
      c.y = newPos[1];
    }
    const xn = Math.floor(c.x), zn = Math.floor(c.z);
    if (xn !== pos[0] || zn !== pos[2]) { const other = Math.sqrt(c.vx * c.vx + c.vz * c.vz); c.vx = other * (xn - pos[0]); c.vz = other * (zn - pos[2]); }
    if (powerTrack) {
      const sp = Math.sqrt(c.vx * c.vx + c.vz * c.vz);
      if (sp > 0.01) { c.vx += (c.vx / sp) * 0.06; c.vz += (c.vz / sp) * 0.06; }
      else {
        // a cart at rest on a powered rail starts away from the solid block at its end
        let dx = c.vx, dz = c.vz;
        if (shape === EW) { if (this.conductor(pos[0] - 1, pos[1], pos[2])) dx = 0.02; else if (this.conductor(pos[0] + 1, pos[1], pos[2])) dx = -0.02; }
        else if (shape === NS) { if (this.conductor(pos[0], pos[1], pos[2] - 1)) dz = 0.02; else if (this.conductor(pos[0], pos[1], pos[2] + 1)) dz = -0.02; }
        else return;
        c.vx = dx; c.vz = dz;
      }
    }
  }
  /** OldMinecartBehavior.getPos: the point of the track under a position */
  getPos(x: number, y: number, z: number): [number, number, number] | null {
    const R = this.h.rails, xt = Math.floor(x), zt = Math.floor(z); let yt = Math.floor(y);
    if (R.shape[this.state(xt, yt - 1, zt)] >= 0) yt--;
    const shape = R.shape[this.state(xt, yt, zt)]; if (shape < 0) return null;
    const exit0 = EXITS[shape][0], exit1 = EXITS[shape][1];
    const x0 = xt + 0.5 + exit0[0] * 0.5, y0 = yt + 0.0625 + exit0[1] * 0.5, z0 = zt + 0.5 + exit0[2] * 0.5;
    const x1 = xt + 0.5 + exit1[0] * 0.5, y1 = yt + 0.0625 + exit1[1] * 0.5, z1 = zt + 0.5 + exit1[2] * 0.5;
    const xD = x1 - x0, yD = (y1 - y0) * 2.0, zD = z1 - z0;
    let progress: number;
    if (xD === 0.0) progress = z - zt;
    else if (zD === 0.0) progress = x - xt;
    else progress = ((x - x0) * xD + (z - z0) * zD) * 2.0;
    x = x0 + xD * progress; y = y0 + yD * progress; z = z0 + zD * progress;
    if (yD < 0.0) y++; else if (yD > 0.0) y += 0.5;
    return [x, y, z];
  }
  /** OldMinecartBehavior.getPosOffs: the point of the track a little further along (for drawing the cart at an angle) */
  getPosOffs(x: number, y: number, z: number, offs: number): [number, number, number] | null {
    const R = this.h.rails, xt = Math.floor(x), zt = Math.floor(z); let yt = Math.floor(y);
    if (R.shape[this.state(xt, yt - 1, zt)] >= 0) yt--;
    const shape = R.shape[this.state(xt, yt, zt)]; if (shape < 0) return null;
    y = yt; if (shape >= AE && shape <= AS) y = yt + 1;
    const exit0 = EXITS[shape][0], exit1 = EXITS[shape][1];
    let xD = exit1[0] - exit0[0], zD = exit1[2] - exit0[2]; const dd = Math.sqrt(xD * xD + zD * zD);
    xD /= dd; zD /= dd; x += xD * offs; z += zD * offs;
    if (exit0[1] !== 0 && Math.floor(x) - xt === exit0[0] && Math.floor(z) - zt === exit0[2]) y += exit0[1];
    else if (exit1[1] !== 0 && Math.floor(x) - xt === exit1[0] && Math.floor(z) - zt === exit1[2]) y += exit1[1];
    return this.getPos(x, y, z);
  }
  // ---------------- NewMinecartBehavior (the minecart_improvements experiment)
  /** Entity.xOld and the rest: where the cart was at the start of the tick, then at the start of each step along rails */
  private oldX = 0; private oldY = 0; private oldZ = 0;
  /** NewMinecartBehavior.tick (the server's): a cart's first tick sets it on its rails, then gravity and the track */
  private behaviorTickNew(c: Cart) {
    const R = this.h.rails;
    this.oldX = c.x; this.oldY = c.y; this.oldZ = c.z;
    const pos = this.railPosNew(c), state = this.state(pos[0], pos[1], pos[2]);
    if (c.firstTick) { c.onRails = R.shape[state] >= 0; this.adjustToRails(c, pos, state); }
    // Entity.applyGravity
    c.vy -= c.inWater ? 0.005 : 0.04;
    this.moveAlongTrackNew(c);
  }
  /** AbstractMinecart.getCurrentBlockPosOrRailBelow with the experiment: a rail a tenth under the wheels counts */
  railPosNew(c: { x: number; y: number; z: number }): [number, number, number] {
    const x = Math.floor(c.x), z = Math.floor(c.z), below = Math.floor(c.y - 0.1 - E5);
    return [x, this.h.rails.shape[this.state(x, below, z)] >= 0 ? below : Math.floor(c.y), z];
  }
  /** AbstractMinecart.createMinecart: a cart put down with the experiment on sits on its rails at once */
  placed(c: Cart) {
    if (!this.experimental) return;
    const pos = this.railPosNew(c);
    this.adjustToRails(c, pos, this.state(pos[0], pos[1], pos[2]));
  }
  /**
   * NewMinecartBehavior.adjustToRails: on to the line of the rail (along it, or across a corner), a tenth above it,
   * up the slope of a hill, turned the way it goes
   */
  private adjustToRails(c: Cart, pos: [number, number, number], state: number) {
    const shape = this.h.rails.shape[state]; if (shape < 0) return;
    const e0 = EXITS[shape][0], e1 = EXITS[shape][1];
    const x0 = e0[0] * 0.5, y0 = e0[1] * 0.5, z0 = e0[2] * 0.5, x1 = e1[0] * 0.5, y1 = e1[1] * 0.5, z1 = e1[2] * 0.5;
    let ox = x0, oz = z0, ix = x1, iz = z1;
    const len = Math.sqrt(c.vx * c.vx + c.vy * c.vy + c.vz * c.vz);
    if ((len > E5 && c.vx * ox + c.vz * oz < c.vx * ix + c.vz * iz) || descending(ix, iz, shape)) { [ox, ix] = [ix, ox]; [oz, iz] = [iz, oz]; }
    let yRot = f(180 - f((Math.atan2(oz, ox) * 180.0) / Math.PI));
    yRot = f(yRot + (c.flipped ? 180 : 0));
    const px = c.x, py = c.y, pz = c.z, bx = pos[0] + 0.5, by = pos[1], bz = pos[2] + 0.5;
    let tx: number, ty: number, tz: number;
    if (x0 !== x1 && z0 !== z1) {
      // in a corner: the point of the line from one exit to the other nearest to the cart
      const ax = x1 - x0, ay = y1 - y0, az = z1 - z0, qx = px - bx - x0, qy = py - by - y0, qz = pz - bz - z0;
      const k = (ax * qx + ay * qy + az * qz) / (ax * ax + ay * ay + az * az), vx = ax * k, vy = ay * k, vz = az * k;
      tx = bx + x0 + vx; ty = by + y0 + vy; tz = bz + z0 + vz;
      yRot = f(180 - f((Math.atan2(vz, vx) * 180.0) / Math.PI));
      yRot = f(yRot + (c.flipped ? 180 : 0));
    } else {
      const zSnap = x0 - x1 !== 0, xSnap = z0 - z1 !== 0;
      tx = xSnap ? pos[0] + 0.5 : px; ty = pos[1]; tz = zSnap ? pos[2] + 0.5 : pz;
    }
    c.x = px + (tx - px); c.y = py + (ty - py); c.z = pz + (tz - pz);
    let xRot = 0;
    if (y0 !== y1) {
      // up a hill: as high above the rail's block as the cart is from its way in, and tilted
      const dx = bx + ix - c.x, dy = by - c.y, dz = bz + iz - c.z;
      c.y += Math.sqrt(dx * dx + dy * dy + dz * dz) + 0.1;
      xRot = c.flipped ? 45 : -45;
    } else c.y += 0.1;
    this.setRotation(c, yRot, xRot);
  }
  /** NewMinecartBehavior.setRotation: a turn of about half round flips the cart instead */
  private setRotation(c: Cart, yRot: number, xRot: number) {
    const diff = Math.abs(f(yRot - c.yRot));
    if (diff >= 175.0 && diff <= 185.0) { c.flipped = !c.flipped; yRot = f(yRot - 180); xRot = f(xRot * -1); }
    xRot = clamp(xRot, -45, 45);
    c.xRot = f(xRot % 360); c.yRot = f(yRot % 360);
  }
  /**
   * NewMinecartBehavior.moveAlongTrack: the speed of the tick is spent in steps, one rail at a time (each rail adds its
   * slope, brake or boost once), turning the cart the way each step went
   */
  private moveAlongTrackNew(c: Cart) {
    const R = this.h.rails;
    const it: TrackIteration = { movementLeft: 0, first: true, gainedSlope: false, halted: false, boosted: false };
    for (; (it.first || it.movementLeft > E5) && !c.dead; it.first = false) {
      const ivx = c.vx, ivz = c.vz;
      const pos = this.railPosNew(c), state = this.state(pos[0], pos[1], pos[2]), onRails = R.shape[state] >= 0;
      if (c.onRails !== onRails) { c.onRails = onRails; this.adjustToRails(c, pos, state); }
      if (onRails) {
        c.fallDistance = 0;
        this.oldX = c.x; this.oldY = c.y; this.oldZ = c.z;
        if (R.kind[state] === ACTIVATOR_RAIL) this.activate(c, R.powered[state] === 1);
        const shape = R.shape[state], v = this.trackSpeed(c, ivx, ivz, it, pos, state, shape), h = Math.sqrt(v[0] * v[0] + v[2] * v[2]);
        if (it.first) it.movementLeft = h; else it.movementLeft += h - Math.sqrt(ivx * ivx + ivz * ivz);
        c.vx = v[0]; c.vy = v[1]; c.vz = v[2];
        it.movementLeft = this.stepAlongTrack(c, pos, shape, it.movementLeft);
      } else { this.comeOffTrackNew(c); it.movementLeft = 0; }
      const sx = c.x - this.oldX, sy = c.y - this.oldY, sz = c.z - this.oldZ, step = Math.sqrt(sx * sx + sy * sy + sz * sz);
      if (step > E5) {
        if (!(sx * sx + sz * sz > E5)) { if (!c.onRails) c.xRot = c.onGround ? 0 : rotLerpF(f(0.2), c.xRot, 0); }
        else {
          let yRot = f(180 - f((Math.atan2(sz, sx) * 180.0) / Math.PI));
          let xRot = c.onGround && !c.onRails ? 0 : f(90 - f((Math.atan2(Math.sqrt(sx * sx + sz * sz), sy) * 180.0) / Math.PI));
          yRot = f(yRot + (c.flipped ? 180 : 0)); xRot = f(xRot * (c.flipped ? -1 : 1));
          this.setRotation(c, yRot, xRot);
        }
      }
      // (applyEffectsFromBlocks, twice in the game: the second finds nothing new among the blocks, but counts the drop since
      // the start of the tick once more, as a move from where the cart was then)
      if ((step > E5 || it.first) && !c.dead) {
        this.effects(c);
        this.cartFall(c, c.movedDy ?? 0, false); c.movedDy = 0;
        if (!c.dead) this.cartFall(c, c.y - c.yo, false);
      }
    }
  }
  /** NewMinecartBehavior.calculateTrackSpeed: slope, the rider's push, a brake, slowdown and the top speed, a boost */
  private trackSpeed(c: Cart, vx: number, vz: number, it: TrackIteration, pos: [number, number, number], state: number, shape: number): [number, number, number] {
    const R = this.h.rails, hsq = (v: number[]) => v[0] * v[0] + v[2] * v[2];
    let v: [number, number, number] = [vx, 0, vz];
    if (!it.gainedSlope) {
      // calculateSlopeSpeed
      let slide = Math.max(0.0078125, Math.sqrt(hsq(v)) * 0.02); if (c.inWater) slide *= 0.2;
      const s: [number, number, number] = shape === AE ? [v[0] - slide, 0, v[2]] : shape === AW ? [v[0] + slide, 0, v[2]] : shape === AN ? [v[0], 0, v[2] + slide] : shape === AS ? [v[0], 0, v[2] - slide] : v;
      if (hsq(s) !== hsq(v)) { it.gainedSlope = true; v = s; }
    }
    if (it.first) {
      // calculatePlayerInputSpeed: a player in a cart that has all but stopped gets it going their way
      const rider = c.rider;
      if (rider && rider.isPlayer && rider.moveIntent) {
        const mi = rider.moveIntent(), n = norm(mi[0], 0, mi[1]);
        if (n[0] * n[0] + n[2] * n[2] > 0 && hsq(v) < 0.01) {
          const d = norm(n[0], 0, n[2]), p: [number, number, number] = [v[0] + d[0] * 0.001, v[1], v[2] + d[2] * 0.001];
          if (hsq(p) !== hsq(v)) { it.halted = true; v = p; }
        }
      }
    }
    if (!it.halted && R.kind[state] === POWERED_RAIL && R.powered[state] !== 1) {
      // calculateHaltTrackSpeed: an unpowered powered rail brakes
      const l = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]), hlt: [number, number, number] = l < 0.03 ? [0, 0, 0] : [v[0] * 0.5, v[1] * 0.5, v[2] * 0.5];
      if (hsq(hlt) !== hsq(v)) { it.halted = true; v = hlt; }
    }
    if (it.first) {
      v = this.naturalSlowdownNew(c, v);
      const l = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
      if (v[0] * v[0] + v[1] * v[1] + v[2] * v[2] > 0.0) { const speed = Math.min(l, this.maxSpeedNew(c)), n = norm(v[0], v[1], v[2]); v = [n[0] * speed, n[1] * speed, n[2] * speed]; }
    }
    if (!it.boosted && R.kind[state] === POWERED_RAIL && R.powered[state] === 1) {
      // calculateBoostTrackSpeed: a powered rail speeds a moving cart up, and starts a resting one away from the block at its end
      const l = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
      let b: [number, number, number] = v;
      if (l > 0.01) { const n = norm(v[0], v[1], v[2]); b = [n[0] * (l + 0.06), n[1] * (l + 0.06), n[2] * (l + 0.06)]; }
      else { const d = this.redstoneDirection(pos, state); if (d[0] * d[0] + d[2] * d[2] > 0) b = [d[0] * (l + 0.2), 0, d[2] * (l + 0.2)]; }
      if (hsq(b) !== hsq(v)) { it.boosted = true; v = b; }
    }
    return v;
  }
  /** AbstractMinecart.getRedstoneDirection: away from the solid block at an end of a straight powered rail */
  private redstoneDirection(pos: [number, number, number], state: number): [number, number, number] {
    const shape = this.h.rails.shape[state], [x, y, z] = pos;
    if (shape === EW) { if (this.conductor(x - 1, y, z)) return [1, 0, 0]; if (this.conductor(x + 1, y, z)) return [-1, 0, 0]; }
    else if (shape === NS) { if (this.conductor(x, y, z - 1)) return [0, 0, 1]; if (this.conductor(x, y, z + 1)) return [0, 0, -1]; }
    return [0, 0, 0];
  }
  /** applyNaturalSlowdown of each kind of cart, with the experiment's slowdown factor */
  private naturalSlowdownNew(c: Cart, v: [number, number, number]): [number, number, number] {
    if (c.type === 'chest_minecart' || c.type === 'hopper_minecart') {
      let keep = f(0.98);
      if (!c.lootTable) keep = f(keep + f((15 - (this.h.containerSignal ? this.h.containerSignal(c.items!) : 0)) * f(0.001)));
      if (c.inWater) keep = f(keep * f(0.95));
      return [v[0] * keep, 0, v[2] * keep];
    }
    if (c.type === 'furnace_minecart') {
      let px = c.pushX ?? 0, py = c.pushY ?? 0, pz = c.pushZ ?? 0;
      if (px * px + py * py + pz * pz > 1.0e-7) {
        // calculateNewPushAlong: the push turns with the track, at its old strength
        if (px * px + pz * pz > 1.0e-4 && v[0] * v[0] + v[2] * v[2] > 0.001) {
          const pl = Math.sqrt(px * px + py * py + pz * pz), k = (px * v[0] + py * v[1] + pz * v[2]) / (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
          const n = norm(v[0] * k, v[1] * k, v[2] * k); px = n[0] * pl; py = n[1] * pl; pz = n[2] * pl;
          c.pushX = px; c.pushY = py; c.pushZ = pz;
        }
        v = [v[0] * 0.8 + px, v[1] * 0.0 + py, v[2] * 0.8 + pz];
        if (c.inWater) v = [v[0] * 0.1, v[1] * 0.1, v[2] * 0.1];
      } else v = [v[0] * 0.98, v[1] * 0.0, v[2] * 0.98];
    }
    const k = this.isVehicle(c) ? 0.997 : 0.975;
    let out: [number, number, number] = [v[0] * k, v[1] * 0.0, v[2] * k];
    if (c.inWater) { const w = f(0.95); out = [out[0] * w, out[1] * w, out[2] * w]; }
    return out;
  }
  /** NewMinecartBehavior.getMaxSpeed: the game rule's speed (half in water), a furnace cart's at half or three quarters of it */
  private maxSpeedNew(c: Cart): number {
    const base = (this.maxSpeedRule * (c.inWater ? 0.5 : 1.0)) / 20.0;
    return c.type === 'furnace_minecart' ? (c.inWater ? base * 0.75 : base * 0.5) : base;
  }
  /**
   * NewMinecartBehavior.stepAlongTrack: towards the end of the rail it goes to (a tenth above it, up a block at the top of
   * a hill it climbs), as far as is left to go; what is left over is for the next rail
   */
  private stepAlongTrack(c: Cart, pos: [number, number, number], shape: number, movementLeft: number): number {
    if (movementLeft < E5) return 0;
    const R = this.h.rails, ox = c.x, oy = c.y, oz = c.z, e0 = EXITS[shape][0], e1 = EXITS[shape][1];
    let mx = c.vx, my = 0, mz = c.vz;
    if (Math.sqrt(mx * mx + mz * mz) < E5) { c.vx = 0; c.vy = 0; c.vz = 0; return 0; }
    const inHill = e0[1] !== e1[1];
    const ix = e1[0] * 0.5, iz = e1[2] * 0.5;
    let outx = e0[0] * 0.5, outz = e0[2] * 0.5;
    if (mx * outx + mz * outz < mx * ix + mz * iz) { outx = ix; outz = iz; }
    const on = norm(outx, 0, outz);
    let tx = pos[0] + 0.5 + outx + on[0] * E5, ty = pos[1] + 0.1 + on[1] * E5, tz = pos[2] + 0.5 + outz + on[2] * E5;
    if (inHill && !descending(mx, mz, shape)) ty += 1.0;
    const tw = norm(tx - c.x, ty - c.y, tz - c.z), mlen = Math.sqrt(mx * mx + my * my + mz * mz), k = mlen / Math.sqrt(tw[0] * tw[0] + tw[2] * tw[2]);
    mx = tw[0] * k; my = tw[1] * k; mz = tw[2] * k;
    const mn = norm(mx, my, mz), dist = movementLeft * (inHill ? SQRT2F : 1.0);
    let nx = ox + mn[0] * dist, ny = oy + mn[1] * dist, nz = oz + mn[2] * dist;
    const d2 = (ax: number, ay: number, az: number) => (ax - ox) * (ax - ox) + (ay - oy) * (ay - oy) + (az - oz) * (az - oz);
    if (d2(tx, ty, tz) <= d2(nx, ny, nz)) { movementLeft = Math.sqrt((tx - nx) * (tx - nx) + (tz - nz) * (tz - nz)); nx = tx; ny = ty; nz = tz; }
    else movementLeft = 0.0;
    this.moveNew(c, nx - ox, ny - oy, nz - oz);
    const ns = this.state(Math.floor(nx), Math.floor(ny), Math.floor(nz));
    if (inHill) {
      if (R.shape[ns] >= 0 && this.restAtVShape(c, shape, R.shape[ns])) return 0;
      const hd = Math.sqrt((tx - c.x) * (tx - c.x) + (tz - c.z) * (tz - c.z)), projectY = ty + (descending(mx, mz, shape) ? hd : -hd);
      if (c.y < projectY) c.y = projectY;
    }
    const moved = Math.sqrt((c.x - ox) * (c.x - ox) + (c.y - oy) * (c.y - oy) + (c.z - oz) * (c.z - oz));
    if (moved < E5 && Math.sqrt(d2(nx, ny, nz)) > E5) { c.vx = 0; c.vy = 0; c.vz = 0; return 0; }
    c.vx = mx; c.vy = my; c.vz = mz;
    return movementLeft;
  }
  /** NewMinecartBehavior.restAtVShape: a cart all but stopped between two slopes stays at the bottom */
  private restAtVShape(c: Cart, cur: number, next: number): boolean {
    if (c.vx * c.vx + c.vy * c.vy + c.vz * c.vz < 0.005 && next >= AE && next <= AS && descending(c.vx, c.vz, cur) && !descending(c.vx, c.vz, next)) { c.vx = 0; c.vy = 0; c.vz = 0; return true; }
    return false;
  }
  /** AbstractMinecart.move with the experiment: after the move it picks up or pushes what it ran into, and may go on */
  private moveNew(c: Cart, dx: number, dy: number, dz: number) {
    const tx = c.x + dx, ty = c.y + dy, tz = c.z + dz;
    this.moveRaw(c, dx, dy, dz);
    if (c.dead) return;
    if (this.pushAndPickupNew(c)) this.moveRaw(c, tx - c.x, ty - c.y, tz - c.z);
  }
  /**
   * MinecartCollisionContext: with the experiment a cart on rails passes through the block under its rail, and on a slope
   * through the block at the top end of it
   */
  private collisionLevel(c: Cart): BlockReader {
    const lv = this.h.level, p = this.railPosNew(c), sh = this.h.rails.shape[this.state(p[0], p[1], p[2])];
    if (sh < 0) return lv;
    const [x, y, z] = p, sx = sh === AE ? x + 1 : sh === AW ? x - 1 : x, sz = sh === AN ? z - 1 : sh === AS ? z + 1 : z, slope = sh >= AE && sh <= AS;
    return { getState: (bx, by, bz) => ((bx === x && by === y - 1 && bz === z) || (slope && bx === sx && by === y && bz === sz) ? 0 : lv.getState(bx, by, bz)) };
  }
  /** AbstractMinecart.comeOffTrack with the experiment's speed and move */
  private comeOffTrackNew(c: Cart) {
    const max = this.maxSpeedNew(c);
    c.vx = clamp(c.vx, -max, max); c.vz = clamp(c.vz, -max, max);
    if (c.onGround) { c.vx *= 0.5; c.vy *= 0.5; c.vz *= 0.5; }
    this.moveNew(c, c.vx, c.vy, c.vz);
    if (!c.dead && !c.onGround) { const drag = f(0.95); c.vx *= drag; c.vy *= drag; c.vz *= drag; }
  }
  /**
   * NewMinecartBehavior.pushAndPickupEntities: a rideable cart picks up a mob it meets (not players, iron golems or
   * carts); after a collision it pushes what it ran into, and goes on if it picked something up and pushed nothing
   */
  private pushAndPickupNew(c: Cart): boolean {
    const b = this.box(c), q = [b[0] - 0.2, b[1], b[2] - 0.2, b[3] + 0.2, b[4], b[5] + 0.2];
    const golem = (p: CartPeer) => (p as unknown as { def?: { type?: string } }).def?.type === 'iron_golem';
    const pushable = (p: CartPeer) => !p.removed && p.alive !== false && !p.climbing && p.vehicle !== c;
    let picked = false;
    if (c.type === 'minecart' && !c.rider) {
      for (const p of [...this.h.peers()]) {
        if (!pushable(p) || !hits(p.box(), q)) continue;
        if (!p.isPlayer && !golem(p) && !c.rider && !p.vehicle && p.canRide?.() !== false && this.mount(c, p)) { picked = true; break; }
      }
    }
    if (!c.hCollision && !c.vCollision) return false;
    const e = 1.0e-7, r = [b[0] - e, b[1] - e, b[2] - e, b[3] + e, b[4] + e, b[5] + e];
    let pushed = false;
    if (c.type === 'minecart') {
      for (const p of [...this.h.peers()]) {
        if (!pushable(p) || !hits(p.box(), r)) continue;
        if (p.isPlayer || golem(p) || c.rider || p.vehicle) { this.peerPush(p, c); pushed = true; }
      }
    }
    for (const o of this.list) if (o !== c && !o.dead && hits(this.box(o), r)) { this.push(o, c); pushed = true; }
    return picked && !pushed;
  }
  /** AbstractMinecart.comeOffTrack */
  private comeOffTrack(c: Cart) {
    const max = this.maxSpeed(c);
    c.vx = clamp(c.vx, -max, max); c.vz = clamp(c.vz, -max, max);
    if (c.onGround) { c.vx *= 0.5; c.vy *= 0.5; c.vz *= 0.5; }
    this.move(c, c.vx, c.vy, c.vz);
    if (!c.dead && !c.onGround) { const drag = f(0.95); c.vx *= drag; c.vy *= drag; c.vz *= drag; }
  }
  /** the boxes of the entities a moving cart cannot pass (Level.getEntityCollisions with AbstractBoat.canVehicleCollide) */
  private entityBoxes(c: Cart, region: number[], out: number[]) {
    const q = [region[0] - 1.0e-7, region[1] - 1.0e-7, region[2] - 1.0e-7, region[3] + 1.0e-7, region[4] + 1.0e-7, region[5] + 1.0e-7];
    for (const o of this.list) { if (o === c || o.dead) continue; const b = this.box(o); if (hits(b, q)) out.push(b[0], b[1], b[2], b[3], b[4], b[5]); }
    for (const p of this.h.peers()) {
      if (p.removed || p.alive === false || p.climbing || p.vehicle === c) continue;
      const b = p.box(); if (hits(b, q)) out.push(b[0], b[1], b[2], b[3], b[4], b[5]);
    }
  }
  /** Entity.move(MoverType.SELF) for a cart (no stepping up, nothing it bounces off) followed by AbstractMinecart.move's look at the blocks it is in */
  /**
   * AbstractMinecart.move (without the experiment, 26.4): the move, then applyEffectsFromBlocks(position, position), which
   * counts no drop but lands what the cart fell before (water the cart is in ends the count), then
   * updateFallDistanceAndCheckFallDamage with this move's own drop
   */
  private move(c: Cart, dx: number, dy: number, dz: number) {
    const oy = c.y;
    this.moveRaw(c, dx, dy, dz); c.movedDy = 0;
    if (c.dead) return;
    this.effects(c);
    const touched = this.boxInWater(c);
    this.cartFall(c, 0, touched); if (c.dead) return;
    this.cartFall(c, c.y - oy, touched);
  }
  /** Entity.checkInsideBlocks over a move that goes nowhere: water the cart's box is in counts as touched (collidedWithFluid) */
  private boxInWater(c: Cart): boolean {
    const fl = this.h.fluids; if (!fl) return false;
    const b = this.box(c), d = f(1.0e-5);
    for (let x = Math.floor(b[0] + d); x <= Math.floor(b[3] - d); x++) for (let y = Math.floor(b[1] + d); y <= Math.floor(b[4] - d); y++) for (let z = Math.floor(b[2] + d); z <= Math.floor(b[5] - d); z++) {
      if ((this.h.info.fluid[this.state(x, y, z)] & 3) !== 1) continue;
      const h = fl.fluidHeightAt(x, y, z, 1);
      if (h > 0 && sweptHits(b, 0, 0, 0, x, y, z, x + 1, y + h, z + 1)) return true;
    }
    return false;
  }
  /**
   * Entity.updateFallDistanceAndCheckFallDamage for a cart: the drop added, water (around it or touched) ends the count, lava
   * halves it; on the ground Block.fallOn: MinecartTNT.causeFallDamage sets a TNT cart off after a long fall
   */
  private cartFall(c: Cart, dy: number, touchedWater: boolean) {
    if (dy < 0) c.fallDistance -= dy;
    c.fallDistance *= touchedWater || c.inWater ? 0 : c.inLava ? 0.5 : 1;
    if (c.onGround) {
      if (c.fallDistance >= 3.0 && c.type === 'tnt_minecart') { const power = c.fallDistance / 10.0; this.explode(c, power * power); }
      c.fallDistance = 0;
    }
  }
  /** Entity.move(MoverType.SELF) for a cart */
  private moveRaw(c: Cart, dx: number, dy: number, dz: number) {
    const h = this.h, bb = this.box(c);
    let m: [number, number, number] = [dx, dy, dz];
    if (dx * dx + dy * dy + dz * dz !== 0) {
      const region = sweep(bb, dx, dy, dz);
      collectBoxes(this.experimental ? this.collisionLevel(c) : h.level, h.blocks, h.info, region, scratch);
      this.entityBoxes(c, region, scratch); borderBoxes(bb, region, scratch);
      m = collideWithShapes(dx, dy, dz, bb, scratch);
    }
    const len = m[0] * m[0] + m[1] * m[1] + m[2] * m[2];
    if (len > 1.0e-7 || dx * dx + dy * dy + dz * dz - len < 1.0e-7) { c.x += m[0]; c.y += m[1]; c.z += m[2]; c.movedDy = (c.movedDy ?? 0) + m[1]; }
    const eq = f(1.0e-5), xc = !(Math.abs(m[0] - dx) < eq), zc = !(Math.abs(m[2] - dz) < eq), vc = dy !== m[1];
    c.hCollision = xc || zc; c.vCollision = vc;
    c.onGround = vc && dy < 0.0;
    // (26.4: the fall is counted when the blocks act on the cart: move, and the experiment's steps)
    if (xc) c.vx = 0; if (zc) c.vz = 0; if (vc) c.vy = 0;
    const sf = this.speedFactor(c); c.vx *= sf; c.vz *= sf;
  }
  /** AbstractMinecart.getBlockSpeedFactor: rails never slow a cart; soul sand and honey under it do */
  private speedFactor(c: Cart): number {
    const h = this.h, x = Math.floor(c.x), y = Math.floor(c.y), z = Math.floor(c.z), s = this.state(x, y, z);
    if (h.rails.shape[s] >= 0) return 1.0;
    const name = h.blocks.name(s), here = h.info.blockData.get(name)?.speed ?? 1;
    if (name === 'water' || name === 'bubble_column' || here !== 1) return here;
    return h.info.blockData.get(h.blocks.name(this.state(x, Math.floor(c.y - 0.500001), z)))?.speed ?? 1;
  }
  /** Entity.updateInWaterStateAndDoFluidPushing: water slows a cart and its current carries it */
  private updateFluids(c: Cart) {
    const fl = this.h.fluids; if (!fl) return;
    const b = this.box(c), q = [b[0] + 0.001, b[1] + 0.001, b[2] + 0.001, b[3] - 0.001, b[4] - 0.001, b[5] - 0.001];
    const x0 = Math.floor(q[0]), y0 = Math.floor(q[1]), z0 = Math.floor(q[2]), x1 = Math.ceil(q[3]) - 1, y1 = Math.ceil(q[4]) - 1, z1 = Math.ceil(q[5]) - 1;
    // (EntityFluidInteraction.update, 26.4: each fluid's height and current; the currents of both push together)
    let wh = 0, fx = 0, fy = 0, fz = 0, count = 0, lava = false, lh = 0, lfx = 0, lfy = 0, lfz = 0, lcount = 0;
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) {
      const kind = this.h.info.fluid[this.state(x, y, z)] & 3;
      if (kind !== 1 && kind !== 2) continue;
      const top = y + fl.fluidHeightAt(x, y, z, kind); if (top < q[1]) continue;
      if (kind === 2) { lava = true; lh = Math.max(top - b[1], lh); const v = fl.flow(x, y, z, 2), sc = lh < 0.4 ? lh : 1; lfx += v[0] * sc; lfy += v[1] * sc; lfz += v[2] * sc; lcount++; continue; }
      wh = Math.max(top - b[1], wh);
      const v = fl.flow(x, y, z, 1), sc = wh < 0.4 ? wh : 1; fx += v[0] * sc; fy += v[1] * sc; fz += v[2] * sc; count++;
    }
    c.inWater = wh > 0; c.inLava = lava;
    let ix = 0, iy = 0, iz = 0;
    const add = (n: number, ax: number, ay: number, az: number, scale: number) => {
      const l2 = ax * ax + ay * ay + az * az; if (n === 0 || l2 < f(1.0e-5)) return;
      const l = Math.sqrt(l2); ix += (ax / l) * scale; iy += (ay / l) * scale; iz += (az / l) * scale;
    };
    add(count, fx, fy, fz, 0.014); add(lcount, lfx, lfy, lfz, this.h.fastLava?.() ? 0.007 : f(0.0023333333));
    const il = Math.sqrt(ix * ix + iy * iy + iz * iz);
    if ((c.vx + ix) * (c.vx + ix) + (c.vz + iz) * (c.vz + iz) < 9.0e-6 && il > f(1.0e-5) && il < f(0.0045)) { ix = (ix / il) * f(0.0045); iy = (iy / il) * f(0.0045); iz = (iz / il) * f(0.0045); }
    c.vx += ix; c.vy += iy; c.vz += iz;
    // lavaHurt: lava breaks a cart within two ticks (and sets a TNT cart off)
    if (lava) this.hurt(c, 4, false, true);
  }

  // ---------------- meeting other entities
  /** OldMinecartBehavior.pushAndPickupEntities */
  private pushAndPickup(c: Cart) {
    const b = this.box(c), g = f(0.2), q = [b[0] - g, b[1], b[2] - g, b[3] + g, b[4], b[5] + g];
    if (c.type === 'minecart' && c.vx * c.vx + c.vz * c.vz >= 0.01) {
      // a rideable cart at speed: mobs get scooped up, everything else is shoved
      for (const p of [...this.h.peers()]) {
        if (p.removed || p.alive === false || p.climbing || p.vehicle === c || !hits(p.box(), q)) continue;
        if (!p.isPlayer && !c.rider && !p.vehicle && p.vehicle !== undefined && p.canRide?.() !== false) this.mount(c, p);
        else this.peerPush(p, c);
      }
      for (const o of this.list) if (o !== c && !o.dead && hits(this.box(o), q)) this.push(o, c);
    } else {
      for (const o of this.list) if (o !== c && !o.dead && hits(this.box(o), q)) this.push(o, c);
    }
  }
  /** Entity.push(Entity) of a living thing that a cart ran into: both drift apart */
  private peerPush(p: CartPeer, c: Cart) {
    let xa = c.x - p.x, za = c.z - p.z, dd = Math.max(Math.abs(xa), Math.abs(za));
    if (dd < f(0.01)) return;
    dd = Math.sqrt(dd); xa /= dd; za /= dd;
    let pow = 1.0 / dd; if (pow > 1.0) pow = 1.0;
    xa *= pow; za *= pow; xa *= f(0.05); za *= f(0.05);
    p.vx -= xa; p.vz -= za;
    if (!this.isVehicle(c)) { c.vx += xa; c.vz += za; }
  }
  /** AbstractMinecart.push(entity): something touches this cart (another cart, or a living thing walking into it) */
  push(c: Cart, by: Cart | CartPeer) {
    if (c.rider === by) return;
    let xa = by.x - c.x, za = by.z - c.z, dd = xa * xa + za * za;
    if (dd < f(1.0e-4)) return;
    dd = Math.sqrt(dd); xa /= dd; za /= dd;
    let pow = 1.0 / dd; if (pow > 1.0) pow = 1.0;
    xa *= pow; za *= pow; xa *= f(0.1); za *= f(0.1); xa *= 0.5; za *= 0.5;
    if ('type' in by && 'onRails' in by) this.pushOtherMinecart(c, by, xa, za);
    else { c.vx -= xa; c.vz -= za; by.vx += xa / 4.0; by.vz += za / 4.0; }
  }
  private pushOtherMinecart(c: Cart, o: Cart, xa: number, za: number) {
    let dx = o.x - c.x, dz = o.z - c.z; const dl = Math.sqrt(dx * dx + dz * dz);
    if (dl < f(1.0e-5)) { dx = 0; dz = 0; } else { dx /= dl; dz /= dl; }
    // the cart's own direction: both vectors are normalised the way Vec3.normalize does it
    let fx = cosT(f(c.yRot * RAD)), fz = sinT(f(c.yRot * RAD)); const fl = Math.sqrt(fx * fx + fz * fz);
    if (fl < f(1.0e-5)) { fx = 0; fz = 0; } else { fx /= fl; fz /= fl; }
    // (the experimental movement pushes whichever way the carts meet)
    if (!this.experimental && Math.abs(dx * fx + dz * fz) < f(0.8)) return;
    const cf = c.type === 'furnace_minecart', of = o.type === 'furnace_minecart', mx = c.vx, mz = c.vz, ex = o.vx, ez = o.vz;
    if (of && !cf) { c.vx = mx * 0.2 + (ex - xa); c.vz = mz * 0.2 + (ez - za); o.vx = ex * 0.95; o.vz = ez * 0.95; }
    else if (!of && cf) { o.vx = ex * 0.2 + (mx + xa); o.vz = ez * 0.2 + (mz + za); c.vx = mx * 0.95; c.vz = mz * 0.95; }
    else {
      const xdd = (ex + mx) / 2.0, zdd = (ez + mz) / 2.0;
      c.vx = mx * 0.2 + (xdd - xa); c.vz = mz * 0.2 + (zdd - za);
      o.vx = ex * 0.2 + (xdd + xa); o.vz = ez * 0.2 + (zdd + za);
    }
  }

  // ---------------- riders
  /** Entity.startRiding */
  mount(c: Cart, p: CartPeer): boolean {
    if (c.dead || c.rider || p.vehicle || c.type !== 'minecart') return false;
    c.rider = p; p.vehicle = c;
    this.h.onMount?.(c, p, true);
    this.positionRider(c);
    return true;
  }
  /** Entity.positionRider: the rider sits at the cart's attachment point (0.1875 above its floor) */
  positionRider(c: Cart) {
    const p = c.rider; if (!p) return;
    if (p.removed || p.alive === false) { c.rider = null; p.vehicle = null; this.h.onMount?.(c, p, false); return; }
    p.x = c.x; p.y = c.y + f(0.1875) - (p.ridingOffset ?? (p.isPlayer ? 0.6 : 0)); p.z = c.z; p.vx = 0; p.vy = 0; p.vz = 0;
  }
  /** Entity.ejectPassengers */
  eject(c: Cart) { const p = c.rider; if (!p) return; c.rider = null; p.vehicle = null; this.h.onMount?.(c, p, false); this.h.onEject?.(c, p); }

  // ---------------- what the kinds of cart do
  /** activateMinecart: a cart rolls over an activator rail */
  private activate(c: Cart, on: boolean) {
    if (c.type === 'minecart') {
      if (!on) return;
      if (c.rider) this.eject(c);
      if (c.hurtTime === 0) { c.hurtDir = -c.hurtDir; c.hurtTime = 10; c.damage = 50; }
    } else if (c.type === 'tnt_minecart') { if (on && c.fuse! < 0) this.prime(c); }
    else if (c.type === 'hopper_minecart') c.enabled = !on;
    else if (c.type === 'command_block_minecart') { if (on && c.age - (c.lastActivated ?? 0) >= 4) { this.h.onCommandRail?.(c); c.lastActivated = c.age; } }
  }
  /** MinecartTNT.primeFuse */
  prime(c: Cart) {
    if (this.h.rulesTnt && !this.h.rulesTnt()) return;
    c.fuse = 80;
    this.h.onSound?.('entity.tnt.primed', c.x, c.y, c.z, 1, 1);
  }
  /** MinecartTNT.explode: the faster it goes, the bigger */
  explode(c: Cart, speedSqr: number) {
    if (c.type !== 'tnt_minecart' || c.dead) return;
    if (this.h.rulesTnt && !this.h.rulesTnt()) { if (c.fuse! > -1) this.discard(c); return; }
    const speed = Math.min(Math.sqrt(speedSqr), 5.0);
    this.discard(c);
    this.h.onExplode?.(c, f(4.0 + this.h.random() * 1.5 * speed));
  }
  private tryConsume(c: Cart) {
    if (c.dead || !c.enabled || c.consumed) return;
    if (this.h.onSuck && this.h.onSuck(c)) c.consumed = true;
  }
  discard(c: Cart) { if (c.dead) return; c.dead = true; if (c.rider) this.eject(c); }
  /**
   * VehicleEntity.hurtServer: hits add up until the cart breaks and drops as an item (a creative player breaks it at once
   * and gets nothing). `fire`: the damage burns or blasts, which sets a TNT cart off instead.
   */
  hurt(c: Cart, damage: number, creative: boolean, fire = false, by: unknown = null, direct = false): boolean {
    if (c.dead) return true;
    // (ContainerEntity.chestVehicleDestroyed: a player's own blow, DamageSource.getDirectEntity, angers the piglins about)
    c.byPlayer = direct && (by as { isPlayer?: boolean } | null)?.isPlayer === true;
    c.hurtDir = -c.hurtDir; c.hurtTime = 10; c.damage = f(c.damage + f(damage * 10));
    this.h.onHurt?.(c, by);
    if ((creative || !(c.damage > 40)) && !(fire && c.type === 'tnt_minecart')) { if (creative) { this.discard(c); this.h.onDestroy?.(c, false); } return true; }
    // destroy: a TNT cart that is moving, burning or blasted goes off instead of dropping
    if (c.type === 'tnt_minecart' && (fire || c.vx * c.vx + c.vz * c.vz >= f(0.01))) {
      if (c.fuse! < 0) { this.prime(c); c.fuse = Math.floor(this.h.random() * 20) + Math.floor(this.h.random() * 20); }
      return true;
    }
    this.discard(c); this.h.onDestroy?.(c, true);
    return true;
  }

  // ---------------- saving
  pack(cx: number, cz: number): any[] {
    const out: any[] = [];
    for (const c of this.list) if (!c.dead && Math.floor(c.x) >> 4 === cx && Math.floor(c.z) >> 4 === cz) { const { rider, id, ...rest } = c; void rider; void id; out.push(rest); }
    return out;
  }
  // (HasTicked: a cart saved without it has ticked)
  unpack(list: any[]) { for (const o of list ?? []) { const c = this.add(o.type, o.x, o.y, o.z); Object.assign(c, o, { id: c.id, rider: null, firstTick: o.firstTick ?? false }); } }
  dropChunk(cx: number, cz: number) { for (const c of this.list) if (Math.floor(c.x) >> 4 === cx && Math.floor(c.z) >> 4 === cz) { if (c.rider) { c.rider.vehicle = null; c.rider = null; } c.dead = true; } this.list = this.list.filter((c) => !c.dead); }
  clear() { for (const c of this.list) if (c.rider) c.rider.vehicle = null; this.list.length = 0; }
}
