// Minecarts: AbstractMinecart with OldMinecartBehavior (how carts move unless the minecart_improvements experiment is on),
// Minecart, MinecartChest, MinecartFurnace, MinecartTNT and MinecartHopper, ported method by method from the game. The
// movement needs nothing but the blocks, so the same code runs in the node tests that compare it with the real server.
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
  yRot: number; xRot: number; yRotO: number; xRotO: number;
  onGround: boolean; onRails: boolean; flipped: boolean; hCollision: boolean; inWater: boolean; fallDistance: number;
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
}
/** what carts need from the world around them */
export interface CartHost {
  blocks: Blocks; info: StateInfo; level: BlockReader; rails: Rails;
  /** the living things near a box */
  peers(): Iterable<CartPeer>;
  /** BlockState.entityInside for the blocks a box touches (detector rails, pressure plates, tripwire) */
  touch(box: number[]): void;
  random(): number;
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
  constructor(public h: CartHost) {}
  box(c: Cart): number[] { return [c.x - CART_HALF, c.y, c.z - CART_HALF, c.x + CART_HALF, c.y + CART_HEIGHT, c.z + CART_HALF]; }
  /** AbstractMinecart.createMinecart */
  add(type: CartType, x: number, y: number, z: number): Cart {
    const c: Cart = {
      id: this.nextId++, type, x, y, z, xo: x, yo: y, zo: z, vx: 0, vy: 0, vz: 0, yRot: 0, xRot: 0, yRotO: 0, xRotO: 0,
      onGround: false, onRails: false, flipped: false, hCollision: false, inWater: false, fallDistance: 0, hurtTime: 0, hurtDir: 1, damage: 0, dead: false, age: 0, rider: null,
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
    this.behaviorTick(c);
    if (c.dead) return;
    this.updateFluids(c);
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
      keep = f(keep + f((15 - (this.h.containerSignal ? this.h.containerSignal(c.items!) : 0)) * f(0.001)));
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
  private move(c: Cart, dx: number, dy: number, dz: number) {
    const h = this.h, bb = this.box(c);
    let m: [number, number, number] = [dx, dy, dz];
    if (dx * dx + dy * dy + dz * dz !== 0) {
      const region = sweep(bb, dx, dy, dz);
      collectBoxes(h.level, h.blocks, h.info, region, scratch);
      this.entityBoxes(c, region, scratch); borderBoxes(bb, region, scratch);
      m = collideWithShapes(dx, dy, dz, bb, scratch);
    }
    const len = m[0] * m[0] + m[1] * m[1] + m[2] * m[2];
    if (len > 1.0e-7 || dx * dx + dy * dy + dz * dz - len < 1.0e-7) { c.x += m[0]; c.y += m[1]; c.z += m[2]; }
    const eq = f(1.0e-5), xc = !(Math.abs(m[0] - dx) < eq), zc = !(Math.abs(m[2] - dz) < eq), vc = dy !== m[1];
    c.hCollision = xc || zc;
    c.onGround = vc && dy < 0.0;
    // Entity.checkFallDamage
    if (!c.inWater && m[1] < 0.0) c.fallDistance -= Math.fround(m[1]);
    if (c.onGround) {
      // MinecartTNT.causeFallDamage: a long fall sets it off
      if (c.fallDistance >= 3.0 && c.type === 'tnt_minecart') { const power = c.fallDistance / 10.0; this.explode(c, power * power); }
      c.fallDistance = 0;
    }
    if (c.dead) return;
    if (xc) c.vx = 0; if (zc) c.vz = 0; if (vc) c.vy = 0;
    const sf = this.speedFactor(c); c.vx *= sf; c.vz *= sf;
    this.effects(c);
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
    let wh = 0, fx = 0, fy = 0, fz = 0, count = 0, lava = false;
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) {
      const kind = this.h.info.fluid[this.state(x, y, z)] & 3;
      if (kind === 2) { if (y + fl.fluidHeightAt(x, y, z, 2) >= q[1]) lava = true; continue; }
      if (kind !== 1) continue;
      const top = y + fl.fluidHeightAt(x, y, z, 1); if (top < q[1]) continue;
      wh = Math.max(top - b[1], wh);
      const v = fl.flow(x, y, z, 1), sc = wh < 0.4 ? wh : 1; fx += v[0] * sc; fy += v[1] * sc; fz += v[2] * sc; count++;
    }
    c.inWater = wh > 0;
    if (c.inWater) c.fallDistance = 0;
    if (count && fx * fx + fy * fy + fz * fz > 0) {
      fx /= count; fy /= count; fz /= count;
      const len = Math.sqrt(fx * fx + fy * fy + fz * fz); fx /= len; fy /= len; fz /= len;
      const k = 0.014; fx *= k; fy *= k; fz *= k;
      if (Math.abs(c.vx) < 0.003 && Math.abs(c.vz) < 0.003 && Math.sqrt(fx * fx + fy * fy + fz * fz) < 0.0045000000000000005) { const n = 0.0045000000000000005 / Math.sqrt(fx * fx + fy * fy + fz * fz); fx *= n; fy *= n; fz *= n; }
      c.vx += fx; c.vy += fy; c.vz += fz;
    }
    // lavaHurt: lava breaks a cart within two ticks (and sets a TNT cart off)
    if (lava) { this.hurt(c, 4, false, true); c.fallDistance *= 0.5; }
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
    if (Math.abs(dx * fx + dz * fz) < f(0.8)) return;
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
  hurt(c: Cart, damage: number, creative: boolean, fire = false, by: unknown = null): boolean {
    if (c.dead) return true;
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
  unpack(list: any[]) { for (const o of list ?? []) { const c = this.add(o.type, o.x, o.y, o.z); Object.assign(c, o, { id: c.id, rider: null }); } }
  dropChunk(cx: number, cz: number) { for (const c of this.list) if (Math.floor(c.x) >> 4 === cx && Math.floor(c.z) >> 4 === cz) { if (c.rider) { c.rider.vehicle = null; c.rider = null; } c.dead = true; } this.list = this.list.filter((c) => !c.dead); }
  clear() { for (const c of this.list) if (c.rider) c.rider.vehicle = null; this.list.length = 0; }
}
