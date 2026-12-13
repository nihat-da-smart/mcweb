// Boats: AbstractBoat with Boat, Raft, ChestBoat and ChestRaft (every wood), ported method by method from the game. Like the
// minecarts, the movement needs nothing but the blocks and whoever is near, so the node tests can compare it with the real
// server.
import { movesTouch, recordMove, finalMoves } from '../shared/fall';
import type { Blocks } from '../shared/blocks';
import { type StateInfo, F } from '../shared/stateinfo';
import { collectBoxes, collideWithShapes, type BlockReader } from './mobs/physics';
import { borderBoxes } from './worldborder';
import { f, sinT, cosT } from '../gen/num';
import type { ItemStack } from './items';

/** the woods there are boats of (the bamboo one is a raft) */
export const BOAT_WOODS = ['oak', 'spruce', 'birch', 'jungle', 'acacia', 'cherry', 'dark_oak', 'pale_oak', 'mangrove', 'bamboo', 'poplar'];
/** the boat items (BoatItem), each of which is also the name of its entity */
export const BOAT_ITEMS: string[] = BOAT_WOODS.flatMap((w) => (w === 'bamboo' ? ['bamboo_raft', 'bamboo_chest_raft'] : [w + '_boat', w + '_chest_boat']));
/** the wood of a boat item, whether it carries a chest and whether it is a raft */
export function boatKind(item: string): { wood: string; chest: boolean; raft: boolean } | null {
  if (item === 'bamboo_raft') return { wood: 'bamboo', chest: false, raft: true };
  if (item === 'bamboo_chest_raft') return { wood: 'bamboo', chest: true, raft: true };
  const m = /^([a-z_]+?)(_chest)?_boat$/.exec(item);
  return m && BOAT_WOODS.includes(m[1]) ? { wood: m[1], chest: !!m[2], raft: false } : null;
}
/** AbstractBoat.Status */
export const IN_WATER = 0, UNDER_WATER = 1, UNDER_FLOWING_WATER = 2, ON_LAND = 3, IN_AIR = 4;
/** EntityType sized(1.375F, 0.5625F) for every boat and raft (the eyes at the top) */
export const BOAT_HALF = f(f(1.375) / 2), BOAT_WIDTH = f(1.375), BOAT_HEIGHT = f(0.5625);
const RAD = f(Math.PI / 180), TAU = f(Math.PI * 2), PADDLE_SPEED = f(Math.PI / 8), PADDLE_SOUND = f(Math.PI / 4);

/** a living thing a boat meets: in the way of it, pushed by it, and maybe riding in it */
export interface BoatPeer {
  x: number; y: number; z: number; vx: number; vy: number; vz: number; yRot: number;
  box(): number[]; readonly isPlayer: boolean; removed?: boolean; alive?: boolean;
  /** what it rides, and how far below the seat its feet are (EntityAttachment.VEHICLE) */
  vehicle?: unknown; ridingOffset?: number;
  /** EntityDimensions.width (AbstractBoat.hasEnoughSpaceFor) */
  readonly width: number;
  /** Entity.boardingCooldown: just off a vehicle, it will not get on another for three seconds */
  boardingCooldown?: number;
}
export interface Boat {
  /** (what tells a boat from a mob where either may hold or be on a lead) */
  readonly isBoat: true;
  id: number; item: string; wood: string; chest: boolean; raft: boolean;
  /** Entity.portalCooldown */
  portalCooldown?: number;
  /** Entity.extinguishSoundCooldown (26.4) */
  extinguishCooldown?: number;
  /** destroyed by a player's own blow (ContainerEntity.chestVehicleDestroyed) */
  byPlayer?: boolean;
  x: number; y: number; z: number; xo: number; yo: number; zo: number; vx: number; vy: number; vz: number; yRot: number; yRotO: number;
  onGround: boolean; hCollision: boolean; vCollision: boolean; fallDistance: number;
  /** Entity.movementThisTick (from, to, the movement asked for, nine numbers a move) */
  moves?: number[];
  /** VehicleEntity: the wobble after a hit and the damage that adds up to breaking it */
  hurtTime: number; hurtDir: number; damage: number; dead: boolean; age: number;
  /** AbstractBoat.status and oldStatus (-1 before the first tick), the water level they found, the friction of the ground */
  status: number; oldStatus: number; waterLevel: number; landFriction: number; lastYd: number; outOfControl: number;
  /** the turn the paddles give, the keys of whoever steers (left, right, forward, back), the paddles and their swing */
  deltaRotation: number; input: [boolean, boolean, boolean, boolean]; paddle: [boolean, boolean]; paddlePos: [number, number];
  /** bubble columns under it: the time until they throw it up or pull it under, and the wobble meanwhile */
  bubbleTime: number; aboveBubble: boolean; bubbleDown: boolean; bubbleMult: number; bubbleAngle: number; bubbleAngleO: number;
  /** the passengers, the first of them steers when it is the player */
  riders: BoatPeer[];
  /** a chest boat's 27 slots */
  items?: (ItemStack | null)[];
  /** the Entity state a boat uses: fire, fluids, the step counter, cobwebs it is caught in, the block it stands on */
  fire: number; firstTick: boolean; wasTouchingWater: boolean; inWater: boolean; inLava: boolean; eyeInWater: boolean;
  moveDist: number; nextStep: number; stuck: number[] | null; support: number[] | null; noBlockSupport: boolean;
  /** custom_name of the item it was placed from */
  name?: string;
  /** Leashable.LeashData of the game: what holds its lead, the saved form of that until it is found again, the turn the lead gives */
  leash?: unknown; leashSave?: unknown; leashMom?: { v: number };
  /** its UUID once something has been tied to it */
  uuid?: string;
}
/** what boats need from the world around them */
export interface BoatHost {
  blocks: Blocks; info: StateInfo; level: BlockReader;
  /** the living things near (players and mobs) */
  peers(): Iterable<BoatPeer>;
  /** the other entities a moving boat cannot pass (AbstractBoat.canVehicleCollide): living things, minecarts */
  entityBoxes?(b: Boat, region: number[], out: number[]): void;
  /** BlockState.entityInside for the redstone blocks a box touches (pressure plates, tripwire, dripleaves) */
  touch?(b: Boat, box: number[]): void;
  /** Block.stepOn of the block under it (redstone ore lights up, a sculk sensor hears it) */
  stepOn?(b: Boat, x: number, y: number, z: number): void;
  /** Level.destroyBlock with its drops, by the boat (LilyPadBlock.entityInside) */
  destroyBlock?(b: Boat, x: number, y: number, z: number): void;
  random(): number;
  /** a block tag */
  tag(state: number, tag: string): boolean;
  /** the dimension's gameplay/fast_lava (lava pushes harder) */
  fastLava?(): boolean;
  /** the lowest y of the dimension (Entity.checkBelowWorld) */
  minY?: number;
  /** it rains on the boat (Entity.isInRain) */
  inRain?(b: Boat): boolean;
  onDestroy?(b: Boat, drop: boolean): void;
  /** VehicleEntity.hurtServer: GameEvent.ENTITY_DAMAGE from whoever hit it */
  onHurt?(b: Boat, by: unknown): void;
  onSound?(name: string, x: number, y: number, z: number, volume: number, pitch: number): void;
  onParticle?(name: string, x: number, y: number, z: number, vx: number, vy: number, vz: number): void;
  /** Entity.doWaterSplashEffect */
  onSplash?(b: Boat): void;
  /** a game event of the boat (step, swim, splash, bounce) */
  onEvent?(b: Boat, event: string, x: number, y: number, z: number, state?: number): void;
  /** someone got in or out (GameEvent.ENTITY_MOUNT and ENTITY_DISMOUNT) */
  onMount?(b: Boat, rider: BoatPeer, on: boolean): void;
  /** a passenger is off (LivingEntity.dismountVehicle: where it stands now) */
  onEject?(b: Boat, rider: BoatPeer): void;
  /** the boat turned under a passenger (AbstractBoat.positionRider and clampRotation) */
  onTurn?(rider: BoatPeer, by: number): void;
  /** the boat leans its passengers: their bodies face where it says */
  onBody?(rider: BoatPeer, bodyYRot: number): void;
  /** Leashable.tickLeash, at the end of Entity.baseTick */
  leashTick?(b: Boat): void;
  /** the kinds that never get into a boat by being pushed (cannot_be_pushed_onto_boats) and those that cannot ride at all */
  pushedIn?(p: BoatPeer): boolean;
  /** Animal: the passengers that sit a little further back and sideways */
  animal?(p: BoatPeer): boolean;
  /** LivingEntity.isPushable (alive, not climbing, not a spectator) */
  pushable?(p: BoatPeer): boolean;
  /** the can_turn_in_boats kinds (breezes): the boat does not turn them */
  turnsFreely?(p: BoatPeer): boolean;
  /** Entity.isVehicle of a living thing (a mount with a rider is not pushed) */
  isVehicle?(p: BoatPeer): boolean;
}

const sweep = (b: number[], dx: number, dy: number, dz: number) => [Math.min(b[0], b[0] + dx), Math.min(b[1], b[1] + dy), Math.min(b[2], b[2] + dz), Math.max(b[3], b[3] + dx), Math.max(b[4], b[4] + dy), Math.max(b[5], b[5] + dz)];
const hits = (a: number[], b: number[]) => a[0] < b[3] && a[3] > b[0] && a[1] < b[4] && a[4] > b[1] && a[2] < b[5] && a[5] > b[2];
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
/** Mth.wrapDegrees(float) */
const wrapDegrees = (v: number) => { let d = f(v % 360); if (d >= 180) d = f(d - 360); if (d < -180) d = f(d + 360); return d; };
const scratch: number[] = [];

export class Boats {
  list: Boat[] = [];
  private nextId = 1;
  /** the boat that is moving now: it is not in its own way */
  mover: Boat | null = null;
  constructor(public h: BoatHost) {}
  box(b: { x: number; y: number; z: number }): number[] { return [b.x - BOAT_HALF, b.y, b.z - BOAT_HALF, b.x + BOAT_HALF, b.y + BOAT_HEIGHT, b.z + BOAT_HALF]; }
  /** EntityType.create and AbstractBoat.setInitialPos */
  add(item: string, x: number, y: number, z: number, yRot = 0): Boat | null {
    const k = boatKind(item); if (!k) return null;
    const b: Boat = {
      isBoat: true, id: this.nextId++, item, wood: k.wood, chest: k.chest, raft: k.raft, x, y, z, xo: x, yo: y, zo: z, vx: 0, vy: 0, vz: 0, yRot: f(yRot), yRotO: f(yRot),
      onGround: false, hCollision: false, vCollision: false, fallDistance: 0, hurtTime: 0, hurtDir: 1, damage: 0, dead: false, age: 0,
      status: -1, oldStatus: -1, waterLevel: 0, landFriction: 0, lastYd: 0, outOfControl: 0,
      deltaRotation: 0, input: [false, false, false, false], paddle: [false, false], paddlePos: [0, 0],
      bubbleTime: 0, aboveBubble: false, bubbleDown: false, bubbleMult: 0, bubbleAngle: 0, bubbleAngleO: 0, riders: [],
      fire: 0, firstTick: true, wasTouchingWater: false, inWater: false, inLava: false, eyeInWater: false,
      moveDist: 0, nextStep: 1, stuck: null, support: null, noBlockSupport: false,
    };
    if (k.chest) b.items = new Array(27).fill(null);
    this.list.push(b);
    return b;
  }
  /** boats whose box touches a box */
  *inBox(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Iterable<Boat> {
    for (const b of this.list) if (!b.dead && b.x - BOAT_HALF < x1 && b.x + BOAT_HALF > x0 && b.y < y1 && b.y + BOAT_HEIGHT > y0 && b.z - BOAT_HALF < z1 && b.z + BOAT_HALF > z0) yield b;
  }
  /** Level.getEntityCollisions: boats are solid to whatever moves (AbstractBoat.canBeCollidedWith), except the one moving */
  collisionBoxes(r: number[], out: number[]) {
    for (const b of this.list) {
      if (b.dead || b === this.mover) continue;
      const q = this.box(b);
      if (r[0] - 1e-7 < q[3] && r[3] + 1e-7 > q[0] && r[1] - 1e-7 < q[4] && r[4] + 1e-7 > q[1] && r[2] - 1e-7 < q[5] && r[5] + 1e-7 > q[2]) out.push(q[0], q[1], q[2], q[3], q[4], q[5]);
    }
  }
  private state(x: number, y: number, z: number): number { return this.h.level.getState(x, y, z); }
  /** FluidState.getHeight of water (the full block when water is above, else its amount in ninths), 0 for anything else */
  private waterHeight(x: number, y: number, z: number): number {
    const fl = this.h.info.fluid[this.state(x, y, z)]; if ((fl & 3) !== 1) return 0;
    return (this.h.info.fluid[this.state(x, y + 1, z)] & 3) === 1 ? 1 : f((fl >> 4) / 9);
  }
  private isWater(x: number, y: number, z: number): boolean { return (this.h.info.fluid[this.state(x, y, z)] & 3) === 1; }
  /** the player steering it: AbstractBoat.getControllingPassenger */
  controller(b: Boat): BoatPeer | null { const p = b.riders[0]; return p && p.isPlayer ? p : null; }
  isUnderWater(b: Boat): boolean { return b.status === UNDER_WATER || b.status === UNDER_FLOWING_WATER; }
  maxPassengers(b: Boat): number { return b.chest ? 1 : 2; }

  // ---------------- one game tick
  tick(alive?: (b: Boat) => boolean) {
    for (const b of this.list.slice()) if (!b.dead && (!alive || alive(b))) this.tickBoat(b);
    if (this.list.some((b) => b.dead)) this.list = this.list.filter((b) => !b.dead);
  }
  /** one boat's tick (a server's boat the player steers: multiplayer) */
  tickOne(b: Boat) { if (!b.dead) this.tickBoat(b); }
  /** AbstractBoat.tick (with Entity.tick and baseTick) */
  private tickBoat(b: Boat) {
    const h = this.h;
    b.xo = b.x; b.yo = b.y; b.zo = b.z; b.yRotO = b.yRot; b.age++;
    b.oldStatus = b.status; b.status = this.getStatus(b);
    if (b.status !== UNDER_WATER && b.status !== UNDER_FLOWING_WATER) b.outOfControl = 0; else b.outOfControl = f(b.outOfControl + 1);
    if (b.outOfControl >= 60) this.ejectAll(b);
    if (b.hurtTime > 0) b.hurtTime--;
    if (b.damage > 0) b.damage = f(b.damage - 1);
    this.baseTick(b); if (b.dead) return;
    if (!this.controller(b)) b.paddle = [false, false];
    this.floatBoat(b);
    if (this.controller(b)) this.controlBoat(b);
    this.move(b, b.vx, b.vy, b.vz); if (b.dead) return;
    // (applyEffectsFromBlocks twice, as the game does: the first counts the fall, the second, from where the tick started to
    // here, does not)
    this.effects(b); if (b.dead) return;
    this.boatFall(b);
    this.effects(b); if (b.dead) return;
    this.tickBubbleColumn(b);
    for (let i = 0; i <= 1; i++) {
      if (this.paddleState(b, i)) {
        const p = b.paddlePos[i];
        if (f(p % TAU) <= PADDLE_SOUND && f(f(p + PADDLE_SPEED) % TAU) >= PADDLE_SOUND) {
          const st = this.getStatus(b), sound = st === IN_WATER || st === UNDER_WATER || st === UNDER_FLOWING_WATER ? 'entity.boat.paddle_water' : st === ON_LAND ? 'entity.boat.paddle_land' : null;
          if (sound) {
            // (beside the boat on that paddle's side)
            const vx = -sinT(f(b.yRot * RAD)), vz = cosT(f(b.yRot * RAD)), dx = i === 1 ? -vz : vz, dz = i === 1 ? vx : -vx;
            h.onSound?.(sound, b.x + dx, b.y, b.z + dz, 1, 0.8 + 0.4 * h.random());
          }
        }
        b.paddlePos[i] = f(p + PADDLE_SPEED);
      } else b.paddlePos[i] = 0;
    }
    // whoever is close: a mob gets in while there is room (and nobody steers), the rest are pushed
    const bb = this.box(b), gx = f(0.2), gy = f(-0.01), q = [bb[0] - gx, bb[1] - gy, bb[2] - gx, bb[3] + gx, bb[4] + gy, bb[5] + gx], board = !this.controller(b);
    for (const p of [...h.peers()]) {
      if (p.removed || p.alive === false || !hits(p.box(), q) || (h.pushable && !h.pushable(p))) continue;
      if (board && b.riders.length < this.maxPassengers(b) && !p.vehicle && p.width < BOAT_WIDTH && !p.isPlayer && (!h.pushedIn || h.pushedIn(p))) { if (this.startRiding(b, p)) continue; }
      if (!p.vehicle || p.vehicle !== b) this.pushPeer(b, p);
    }
    for (const o of this.list) if (o !== b && !o.dead && hits(this.box(o), q)) this.pushBoat(b, o);
    // Entity.rideTick of the passengers: each sits where the boat has it
    this.positionRiders(b);
  }
  /** Entity.baseTick for a boat: water carries it and puts out fire, a burning boat is hurt every second, lava halves the fall */
  private baseTick(b: Boat) {
    this.updateFluids(b);
    if (b.fire > 0) { if (b.fire % 20 === 0 && !b.inLava) this.hurt(b, 1, false, null); b.fire--; }
    if (b.dead) return;
    if (b.y < (this.h.minY ?? -64) - 64) { this.discard(b, false); return; }
    b.firstTick = false;
    this.h.leashTick?.(b);
  }
  /** Entity.updateFluidInteraction for a boat (EntityFluidInteraction.update; a boat is carried along by the current) */
  private updateFluids(b: Boat) {
    const info = this.h.info, bb = this.box(b), q = [bb[0] + 0.001, bb[1] + 0.001, bb[2] + 0.001, bb[3] - 0.001, bb[4] - 0.001, bb[5] - 0.001];
    const x0 = Math.floor(q[0]), y0 = Math.floor(q[1]), z0 = Math.floor(q[2]), x1 = Math.ceil(q[3]) - 1, y1 = Math.ceil(q[4]) - 1, z1 = Math.ceil(q[5]) - 1;
    const eyeY = b.y + BOAT_HEIGHT, ex = Math.floor(b.x), ez = Math.floor(b.z);
    let wh = 0, lh = 0, eye = false, ch = 0, fx = 0, fy = 0, fz = 0, count = 0, lch = 0, lfx = 0, lfy = 0, lfz = 0, lcount = 0;
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) {
      const s = this.state(x, y, z), fl = info.fluid[s], kind = fl & 3; if (!kind) continue;
      const height = (info.fluid[this.state(x, y + 1, z)] & 3) === kind ? 1 : f((fl >> 4) / 9), top = y + height;
      if (top < q[1]) continue;
      if (kind === 1) {
        if (x === ex && z === ez && eyeY >= y && eyeY <= top) eye = true;
        wh = Math.max(top - bb[1], wh);
        // (the current of each block, weaker in shallow water)
        const v = this.flow(x, y, z); ch = Math.max(wh, ch);
        const sc = ch < 0.4 ? ch : 1; fx += v[0] * sc; fy += v[1] * sc; fz += v[2] * sc; count++;
      } else {
        lh = Math.max(top - bb[1], lh);
        const v = this.flow(x, y, z, 2); lch = Math.max(lh, lch);
        const sc = lch < 0.4 ? lch : 1; lfx += v[0] * sc; lfy += v[1] * sc; lfz += v[2] * sc; lcount++;
      }
    }
    b.inWater = wh > 0; b.eyeInWater = eye; b.inLava = lh > 0;
    if (b.inWater && !b.wasTouchingWater && !b.firstTick) this.h.onSplash?.(b);
    b.wasTouchingWater = b.inWater;
    // EntityFluidInteraction.applyCurrentsTo (26.4): each fluid's summed flow, normalised, at its flow scale (water 0.014,
    // lava 0.0023333333 or 0.007 where it is fast), the pushes added; a push too small to move a boat at rest is made 0.0045
    let ix = 0, iy = 0, iz = 0;
    const add = (n: number, ax: number, ay: number, az: number, scale: number) => {
      const l2 = ax * ax + ay * ay + az * az; if (n === 0 || l2 < f(1.0e-5)) return;
      const l = Math.sqrt(l2); ix += (ax / l) * scale; iy += (ay / l) * scale; iz += (az / l) * scale;
    };
    add(count, fx, fy, fz, 0.014); add(lcount, lfx, lfy, lfz, this.h.fastLava?.() ? 0.007 : f(0.0023333333));
    const il = Math.sqrt(ix * ix + iy * iy + iz * iz);
    if ((b.vx + ix) * (b.vx + ix) + (b.vz + iz) * (b.vz + iz) < 9.0e-6 && il > f(1.0e-5) && il < f(0.0045)) { ix = (ix / il) * f(0.0045); iy = (iy / il) * f(0.0045); iz = (iz / il) * f(0.0045); }
    b.vx += ix; b.vy += iy; b.vz += iz;
    // lava: Entity.lavaIgnite and lavaHurt (each time the blocks act on it, twice a tick for a boat; see effects)
  }
  /** FlowingFluid.getFlow for water */
  private flow(x: number, y: number, z: number, kind = 1): number[] {
    const info = this.h.info, own = f((info.fluid[this.state(x, y, z)] >> 4) / 9);
    let fx = 0, fz = 0;
    const hOf = (s: number) => ((info.fluid[s] & 3) === kind ? f((info.fluid[s] >> 4) / 9) : 0);
    for (const [dx, dz] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
      const s = this.state(x + dx, y, z + dz), k = info.fluid[s] & 3;
      if (!(k === 0 || k === kind)) continue;
      let hh = hOf(s), dist = 0;
      if (hh === 0) {
        if (!this.blocksMotion(s)) { const bs = this.state(x + dx, y - 1, z + dz), bk = info.fluid[bs] & 3; if (bk === 0 || bk === kind) { hh = hOf(bs); if (hh > 0) dist = own - (hh - f(0.8888889)); } }
      } else if (hh > 0) dist = own - hh;
      if (dist !== 0) { fx += dx * dist; fz += dz * dist; }
    }
    let fy = 0;
    if (info.fluid[this.state(x, y, z)] & 8) {
      for (const [dx, dz] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
        if (this.solidFace(this.state(x + dx, y, z + dz), kind) || this.solidFace(this.state(x + dx, y + 1, z + dz), kind)) { const l = Math.hypot(fx, fz); if (l >= f(1.0e-5)) { fx /= l; fz /= l; } else { fx = 0; fz = 0; } fy = -6; break; }
      }
    }
    const l = Math.sqrt(fx * fx + fy * fy + fz * fz);
    return l < f(1.0e-5) ? [0, 0, 0] : [fx / l, fy / l, fz / l];
  }
  private blocksMotion(s: number): boolean { return (this.h.info.flags[s] & F.SOLID) !== 0; }
  private solidFace(s: number, kind = 1): boolean { const info = this.h.info; if ((info.fluid[s] & 3) === kind) return false; return (info.flags[s] & F.SOLID) !== 0 && info.collision[s] === 1; }

  // ---------------- AbstractBoat's own state of the water
  /** AbstractBoat.getStatus */
  private getStatus(b: Boat): number {
    const under = this.underwater(b);
    if (under >= 0) { b.waterLevel = b.y + BOAT_HEIGHT; return under; }
    if (this.checkInWater(b)) return IN_WATER;
    const fr = this.groundFriction(b);
    if (fr > 0) { b.landFriction = fr; return ON_LAND; }
    return IN_AIR;
  }
  /** AbstractBoat.getWaterLevelAbove: the first level above the boat's top that is not full of water */
  waterLevelAbove(b: Boat): number {
    const bb = this.box(b), minX = Math.floor(bb[0]), maxX = Math.ceil(bb[3]), minY = Math.floor(bb[4]), maxY = Math.ceil(bb[4] - b.lastYd), minZ = Math.floor(bb[2]), maxZ = Math.ceil(bb[5]);
    next: for (let y = minY; y < maxY; y++) {
      let bh = 0;
      for (let x = minX; x < maxX; x++) for (let z = minZ; z < maxZ; z++) {
        if (this.isWater(x, y, z)) bh = Math.max(bh, this.waterHeight(x, y, z));
        if (bh >= 1) continue next;
      }
      if (bh < 1) return f(y + bh);
    }
    return maxY + 1;
  }
  /** AbstractBoat.getGroundFriction: the friction of the blocks under the boat, on average (lily pads do not count) */
  private groundFriction(b: Boat): number {
    const info = this.h.info, bb = this.box(b), q = [bb[0], bb[1] - 0.001, bb[2], bb[3], bb[1], bb[5]];
    const x0 = Math.floor(q[0]) - 1, x1 = Math.ceil(q[3]) + 1, y0 = Math.floor(q[1]) - 1, y1 = Math.ceil(q[4]) + 1, z0 = Math.floor(q[2]) - 1, z1 = Math.ceil(q[5]) + 1;
    let fr = 0, count = 0;
    for (let x = x0; x < x1; x++) for (let z = z0; z < z1; z++) {
      const edges = (x !== x0 && x !== x1 - 1 ? 0 : 1) + (z !== z0 && z !== z1 - 1 ? 0 : 1);
      if (edges === 2) continue;
      for (let y = y0; y < y1; y++) {
        if (!(edges <= 0 || (y !== y0 && y !== y1 - 1))) continue;
        const s = this.state(x, y, z), name = this.h.blocks.name(s);
        if (name === 'lily_pad') continue;
        const a = info.shapes[info.collision[s]]; let hit = false;
        for (let i = 0; i < a.length && !hit; i += 6) hit = q[0] < x + a[i + 3] && q[3] > x + a[i] && q[1] < y + a[i + 4] && q[4] > y + a[i + 1] && q[2] < z + a[i + 5] && q[5] > z + a[i + 2];
        if (!hit) continue;
        fr = f(fr + (info.blockData.get(name)?.friction ?? f(0.6))); count++;
      }
    }
    return f(fr / count);
  }
  /** AbstractBoat.checkInWater: the water level around the boat's bottom, and whether its bottom is below it */
  private checkInWater(b: Boat): boolean {
    const bb = this.box(b), minX = Math.floor(bb[0]), maxX = Math.ceil(bb[3]), minY = Math.floor(bb[1]), maxY = Math.ceil(bb[1] + 0.001), minZ = Math.floor(bb[2]), maxZ = Math.ceil(bb[5]);
    let inWater = false; b.waterLevel = -Number.MAX_VALUE;
    for (let x = minX; x < maxX; x++) for (let y = minY; y < maxY; y++) for (let z = minZ; z < maxZ; z++) {
      if (!this.isWater(x, y, z)) continue;
      const height = f(y + this.waterHeight(x, y, z));
      b.waterLevel = Math.max(height, b.waterLevel);
      inWater ||= bb[1] < height;
    }
    return inWater;
  }
  /** AbstractBoat.isUnderwater: water over the top of the boat, still (UNDER_WATER) or flowing (UNDER_FLOWING_WATER); -1 for none */
  private underwater(b: Boat): number {
    const bb = this.box(b), maxY = bb[4] + 0.001, x0 = Math.floor(bb[0]), x1 = Math.ceil(bb[3]), y0 = Math.floor(bb[4]), y1 = Math.ceil(maxY), z0 = Math.floor(bb[2]), z1 = Math.ceil(bb[5]);
    let under = false;
    for (let x = x0; x < x1; x++) for (let y = y0; y < y1; y++) for (let z = z0; z < z1; z++) {
      const fl = this.h.info.fluid[this.state(x, y, z)];
      if ((fl & 3) === 1 && maxY < f(y + this.waterHeight(x, y, z))) { if (!(fl & 4)) return UNDER_FLOWING_WATER; under = true; }
    }
    return under ? UNDER_WATER : -1;
  }
  /** AbstractBoat.floatBoat: gravity, the friction of what it is in or on, and the water holding it up */
  private floatBoat(b: Boat) {
    let vspeed = -0.04, buoyancy = 0, inv = f(0.05);
    if (b.oldStatus === IN_AIR && b.status !== IN_AIR && b.status !== ON_LAND) {
      // fallen into water: it sits on the surface at once (if it fits there)
      b.waterLevel = b.y + BOAT_HEIGHT;
      const targetY = f(this.waterLevelAbove(b) - BOAT_HEIGHT) + 0.101;
      if (this.noCollision(b, this.box({ x: b.x, y: targetY, z: b.z }))) { b.y = targetY; b.vy = 0; b.lastYd = 0; }
      b.status = IN_WATER;
      return;
    }
    if (b.status === IN_WATER) { buoyancy = (b.waterLevel - b.y) / BOAT_HEIGHT; inv = f(0.9); }
    else if (b.status === UNDER_FLOWING_WATER) { vspeed = -7.0e-4; inv = f(0.9); }
    else if (b.status === UNDER_WATER) { buoyancy = f(0.01); inv = f(0.45); }
    else if (b.status === IN_AIR) inv = f(0.9);
    else if (b.status === ON_LAND) { inv = b.landFriction; if (this.controller(b)) b.landFriction = f(b.landFriction / 2); }
    b.vx *= inv; b.vy += vspeed; b.vz *= inv;
    b.deltaRotation = f(b.deltaRotation * inv);
    if (buoyancy > 0) b.vy = (b.vy + buoyancy * (0.04 / 0.65)) * 0.75;
  }
  /** AbstractBoat.controlBoat: the keys of the player in it turn it and drive it, and say which paddles row */
  private controlBoat(b: Boat) {
    if (!b.riders.length) return;
    const [left, right, up, down] = b.input;
    let acc = 0;
    if (left) b.deltaRotation = f(b.deltaRotation - 1);
    if (right) b.deltaRotation = f(b.deltaRotation + 1);
    if (right !== left && !up && !down) acc = f(acc + f(0.005));
    b.yRot = f(b.yRot + b.deltaRotation);
    if (up) acc = f(acc + f(0.04));
    if (down) acc = f(acc - f(0.005));
    b.vx += f(sinT(f(-b.yRot * RAD)) * acc); b.vz += f(cosT(f(b.yRot * RAD)) * acc);
    b.paddle = [(right && !left) || up, (left && !right) || up];
  }
  /** AbstractBoat.getPaddleState */
  paddleState(b: Boat, side: number): boolean { return b.paddle[side] && !!this.controller(b); }
  /** AbstractBoat.getRowingTime: where a paddle is in its stroke */
  rowingTime(b: Boat, side: number, partial: number): number {
    if (!this.paddleState(b, side)) return 0;
    const p = b.paddlePos[side], a = f(p - PADDLE_SPEED);
    return partial < 0 ? a : partial > 1 ? p : a + partial * (p - a);
  }

  // ---------------- moving
  /** CollisionGetter.noCollision for the boat's box: no block, boat or other solid thing in it */
  noCollision(b: Boat, box: number[]): boolean {
    const was = this.mover; this.mover = b;
    try {
      collectBoxes(this.h.level, this.h.blocks, this.h.info, box, scratch);
      this.h.entityBoxes?.(b, box, scratch);
    } finally { this.mover = was; }
    for (let i = 0; i < scratch.length; i += 6) if (box[0] < scratch[i + 3] && box[3] > scratch[i] && box[1] < scratch[i + 4] && box[4] > scratch[i + 1] && box[2] < scratch[i + 5] && box[5] > scratch[i + 2]) return false;
    return true;
  }
  /** Entity.move(MoverType.SELF) for a boat: no stepping up, then AbstractBoat.checkFallDamage and the bounce off the ground */
  private move(b: Boat, dx: number, dy: number, dz: number) {
    const h = this.h;
    if (b.stuck) { dx *= b.stuck[0]; dy *= b.stuck[1]; dz *= b.stuck[2]; b.stuck = null; b.vx = b.vy = b.vz = 0; }
    const bb = this.box(b);
    let m: [number, number, number] = [dx, dy, dz];
    if (dx * dx + dy * dy + dz * dz !== 0) {
      const region = sweep(bb, dx, dy, dz);
      const was = this.mover; this.mover = b;
      try { collectBoxes(h.level, h.blocks, h.info, region, scratch); h.entityBoxes?.(b, region, scratch); borderBoxes(bb, region, scratch); } finally { this.mover = was; }
      m = collideWithShapes(dx, dy, dz, bb, scratch);
    }
    const len = m[0] * m[0] + m[1] * m[1] + m[2] * m[2];
    if (len > 1.0e-7 || dx * dx + dy * dy + dz * dz - len < 1.0e-7) { recordMove(b.moves ??= [], b.x, b.y, b.z, b.x + m[0], b.y + m[1], b.z + m[2], dx, dy, dz); b.x += m[0]; b.y += m[1]; b.z += m[2]; }
    const eq = f(1.0e-5), xc = !(Math.abs(m[0] - dx) < eq), zc = !(Math.abs(m[2] - dz) < eq);
    b.hCollision = xc || zc;
    const moved = Math.abs(dy) > 0;
    b.vCollision = dy !== m[1];
    const below = b.vCollision && dy < 0;
    b.onGround = below;
    this.checkSupport(b, below, m);
    const ep = this.onPos(b, 0.2), effect = this.state(ep[0], ep[1], ep[2]);
    if (b.dead) return;
    // Entity.restituteMovementAfterCollisions: what hits a wall stops; off a slime block (or a bed) it bounces up
    if ((moved && b.vCollision) || b.hCollision) {
      if (xc) b.vx = -b.vx * 0; if (zc) b.vz = -b.vz * 0;
      let bounced = false;
      if (b.vCollision) {
        let rest = 0;
        if (below) rest = !(-b.vy <= 0.04) && !h.tag(effect, 'suppresses_bounce') ? f(h.info.bounceRestitution(h.blocks.name(effect)) * f(0.8)) : 0;
        let gc = 0;
        if (rest > 0) { const part = m[1] / b.vy; gc = part * 0.04; bounced = true; }
        b.vy = (gc - b.vy) * 1 * rest;
      }
      if (bounced) {
        // ShelfMushroomBlock.bounceOn, and GameEvent.BOUNCE
        const p = this.onPos(b, 0.500001);
        if (h.blocks.name(effect) === 'shelf_mushroom') h.onSound?.('block.shelf_mushroom.bounce', p[0] + 0.5, p[1] + 0.5, p[2] + 0.5, 1, 1);
        h.onEvent?.(b, 'bounce', b.x, b.y, b.z);
      }
    }
    // Entity.applyMovementEmissionAndPlaySound (MovementEmission.EVENTS: a step or a stroke is a game event, it makes no sound)
    this.emitMovement(b, m, ep, effect);
    const sf = this.speedFactor(b); b.vx *= sf; b.vz *= sf;
  }
  /** Entity.checkSupportingBlock: the block it rests on (the nearest of those under it) */
  private checkSupport(b: Boat, onGround: boolean, m: number[]) {
    if (!onGround) { b.noBlockSupport = false; b.support = null; return; }
    const bb = this.box(b), q = [bb[0], bb[1] - 1.0e-6, bb[2], bb[3], bb[1], bb[5]];
    let s = this.findSupport(b, q);
    if (s || b.noBlockSupport) b.support = s;
    else { s = this.findSupport(b, [q[0] - m[0], q[1], q[2] - m[2], q[3] - m[0], q[4], q[5] - m[2]]); b.support = s; }
    b.noBlockSupport = !s;
  }
  /** CollisionGetter.findSupportingBlock: of the blocks whose collision meets the box, the nearest to the boat (the highest of equals) */
  private findSupport(b: Boat, q: number[]): number[] | null {
    const info = this.h.info; let best = Infinity, out: number[] | null = null;
    for (let x = Math.floor(q[0] - 1e-7) - 1; x <= Math.floor(q[3] + 1e-7) + 1; x++) for (let y = Math.floor(q[1] - 1e-7) - 1; y <= Math.floor(q[4] + 1e-7) + 1; y++) for (let z = Math.floor(q[2] - 1e-7) - 1; z <= Math.floor(q[5] + 1e-7) + 1; z++) {
      const s = this.state(x, y, z); if (s === 0) continue;
      const a = info.shapes[info.collision[s]]; let hit = false;
      for (let i = 0; i < a.length && !hit; i += 6) hit = q[0] < x + a[i + 3] && q[3] > x + a[i] && q[1] < y + a[i + 4] && q[4] > y + a[i + 1] && q[2] < z + a[i + 5] && q[5] > z + a[i + 2];
      if (!hit) continue;
      const dx = x + 0.5 - b.x, dy = y + 0.5 - b.y, dz = z + 0.5 - b.z, d = dx * dx + dy * dy + dz * dz;
      if (d < best || (d === best && out && (y > out[1] || (y === out[1] && (z > out[2] || (z === out[2] && x > out[0])))))) { best = d; out = [x, y, z]; }
    }
    return out;
  }
  /** Entity.getOnPos */
  private onPos(b: Boat, offset: number): number[] {
    const s = b.support;
    if (s) {
      if (!(offset > 1.0e-5)) return s;
      const st = this.state(s[0], s[1], s[2]), n = this.h.blocks.name(st);
      if ((offset <= 0.5 && this.h.tag(st, 'fences')) || this.h.tag(st, 'walls') || n.endsWith('fence_gate')) return s;
      return [s[0], Math.floor(b.y - offset), s[2]];
    }
    return [Math.floor(b.x), Math.floor(b.y - offset), Math.floor(b.z)];
  }
  /** Entity.getBlockSpeedFactor: soul sand and honey under it slow it (water never) */
  private speedFactor(b: Boat): number {
    const h = this.h, s = this.state(Math.floor(b.x), Math.floor(b.y), Math.floor(b.z)), name = h.blocks.name(s), here = h.info.blockData.get(name)?.speed ?? 1;
    if (name === 'water' || name === 'bubble_column') return here;
    if (here !== 1) return here;
    const p = this.onPos(b, 0.500001);
    return h.info.blockData.get(h.blocks.name(this.state(p[0], p[1], p[2])))?.speed ?? 1;
  }
  private emitMovement(b: Boat, m: number[], ep: number[], effect: number) {
    const info = this.h.info, horiz = f(Math.sqrt(m[0] * m[0] + m[2] * m[2]) * f(0.6));
    const sp = this.onPos(b, 1.0e-5), sstate = this.state(sp[0], sp[1], sp[2]);
    b.moveDist = f(b.moveDist + horiz);
    const air = (st: number) => st === 0 || !!(info.flags[st] & F.AIR);
    if (!(b.moveDist > b.nextStep) || air(sstate)) return;
    const same = sp[0] === ep[0] && sp[1] === ep[1] && sp[2] === ep[2];
    // vibrationAndSoundEffectsFromBlock: steps only count on the ground
    const step = (st: number, vibrate: boolean) => { if (air(st)) return false; if (!b.onGround) return false; if (vibrate) this.h.onEvent?.(b, 'step', b.x, b.y, b.z, st); return true; };
    let side = step(effect, same);
    if (!same) side = step(sstate, true) || side;
    if (side) b.nextStep = Math.trunc(b.moveDist) + 1;
    else if (b.wasTouchingWater) { b.nextStep = Math.trunc(b.moveDist) + 1; this.h.onEvent?.(b, 'swim', b.x, b.y, b.z); }
  }
  /**
   * Entity.applyEffectsFromBlocks for a boat: what it stands on and what it is in. Bubble columns hold it up or pull it
   * down, cactus and fire hurt it, lava breaks it, cobwebs and powder snow catch it, pressure plates feel it.
   */
  /**
   * Entity.applyEffectsFromBlocks, the part about falls (26.4): the moves of the tick (feet through a fall_damage_resetting
   * block end the fall, water touched counts), the drop added and scaled by the fluids (water ends it, lava halves it), then
   * AbstractBoat.checkFallDamage: the vertical speed is kept (lastYd) and on the ground the count ends; a boat takes no harm
   */
  private boatFall(b: Boat) {
    const h = this.h, info = h.info;
    const list = finalMoves(b.moves ??= [], b.xo, b.yo, b.zo, b.x, b.y, b.z);
    const r = movesTouch(list, (x, y, z) => this.box({ x, y, z }), (x, y, z) => this.state(x, y, z), info.fluid,
      (x, y, z) => ((info.fluid[this.state(x, y + 1, z)] & 3) === 1 ? 1 : f((info.fluid[this.state(x, y, z)] >> 4) / 9)), (st) => this.resetting(st), () => { b.fallDistance = 0; });
    b.moves.length = 0;
    if (r.dy < 0) b.fallDistance -= r.dy;
    b.fallDistance *= r.water || b.inWater ? 0 : b.inLava ? 0.5 : 1;
    b.lastYd = b.vy;
    // (a boat never rides anything here: Entity.isPassenger)
    if (b.onGround) b.fallDistance = 0;
  }
  private resetting(st: number): boolean { return this.h.tag(st, 'fall_damage_resetting'); }
  private effects(b: Boat) {
    const h = this.h, info = h.info;
    if (b.onGround) {
      const p = this.onPos(b, 0.2);
      // SlimeBlock.stepOn: the slime holds back what moves on it, unless it is bouncing
      if (h.blocks.name(this.state(p[0], p[1], p[2])) === 'slime_block') { const ay = Math.abs(b.vy); if (ay < 0.1) { const k = 0.4 + ay * 0.2; b.vx *= k; b.vz *= k; } }
      h.stepOn?.(b, p[0], p[1], p[2]);
    }
    const bb = this.box(b), e = f(1.0e-5), q = [bb[0] + e, bb[1] + e, bb[2] + e, bb[3] - e, bb[4] - e, bb[5] - e];
    const wasOnFire = b.fire > 0;
    b.extinguishCooldown = (b.extinguishCooldown ?? 0) - 1;
    let lava = false, fire = 0, cactus = false;
    for (let x = Math.floor(q[0]); x <= Math.floor(q[3]); x++) for (let y = Math.floor(q[1]); y <= Math.floor(q[4]); y++) for (let z = Math.floor(q[2]); z <= Math.floor(q[5]); z++) {
      const s = this.state(x, y, z); if (s === 0) continue;
      const name = h.blocks.name(s);
      if (name === 'bubble_column') {
        // BubbleColumnBlock.entityInside: with nothing above, the boat floats over the column; under water it is pushed
        const above = this.state(x, y + 1, z), free = info.collision[above] === 0 && (info.fluid[above] & 3) === 0, down = h.blocks.get(s, 'drag') === 'true';
        if (free) this.onAboveBubbleColumn(b, down);
        else b.vy = down ? Math.max(-0.3, b.vy - 0.03) : Math.min(0.7, b.vy + 0.06);
      } else if (name === 'cactus') cactus = true;
      else if (name === 'fire' || name === 'soul_fire') fire = Math.max(fire, name === 'soul_fire' ? 2 : 1);
      else if (name === 'cobweb') this.stick(b, [0.25, f(0.05), 0.25]);
      // LilyPadBlock.entityInside: a boat runs lily pads down
      else if (name === 'lily_pad') h.destroyBlock?.(b, x, y, z);
      else if (name === 'powder_snow') this.stick(b, [f(0.9), 1.5, f(0.9)]);
      if ((info.fluid[s] & 3) === 2) { const top = y + ((info.fluid[this.state(x, y + 1, z)] & 3) === 2 ? 1 : f((info.fluid[s] >> 4) / 9)); if (top > q[1]) lava = true; }
    }
    h.touch?.(b, q);
    if (cactus) this.hurt(b, 1, false, null);
    // BaseFireBlock.fireIgnite (eight seconds of fire) and the damage of the fire
    if (!b.dead && fire > 0) { b.fire = Math.max(b.fire, 160); this.hurt(b, fire, false, null); }
    // LavaFluid.entityInside: Entity.lavaIgnite (fifteen seconds of fire) and lavaHurt
    if (!b.dead && lava) {
      if (b.fire < 300) b.fire = 300;
      if (this.hurt(b, 4, false, null)) h.onSound?.('entity.generic.burn', b.x, b.y, b.z, 0.4, 2 + h.random() * 0.4);
    }
    if (b.dead) return;
    // water and rain put a fire out
    if (b.fire > 0 && (b.inWater || h.inRain?.(b))) b.fire = 0;
    // (Entity.playEntityOnFireExtinguishedSound, 26.4: at most once a second)
    if (wasOnFire && b.fire <= 0 && b.extinguishCooldown <= 0) { b.extinguishCooldown = 20; h.onSound?.('entity.generic.extinguish_fire', b.x, b.y, b.z, 0.7, 1.6 + (h.random() - h.random()) * 0.4); }
  }
  /** Entity.makeStuckInBlock */
  private stick(b: Boat, m: number[]) { b.fallDistance = 0; b.stuck = m; }
  /** AbstractBoat.onAboveBubbleColumn: the column takes hold of the boat, which bobs until it is thrown up or pulled under */
  private onAboveBubbleColumn(b: Boat, down: boolean) {
    const h = this.h;
    b.aboveBubble = true; b.bubbleDown = down;
    if (b.bubbleTime === 0) b.bubbleTime = 60;
    if (!this.isUnderWater(b)) {
      if (Math.floor(h.random() * 100) === 0) {
        h.onSound?.('entity.generic.splash', b.x, b.y, b.z, 1, 0.8 + 0.4 * h.random());
        h.onParticle?.('splash', b.x + h.random(), b.y + 0.7, b.z + h.random(), 0, 0, 0);
      }
      if (Math.floor(h.random() * 100) === 0) h.onEvent?.(b, 'splash', b.x, b.y, b.z);
    }
  }
  /** AbstractBoat.tickBubbleColumn: the wobble over a column; after three seconds the boat goes up, or down without its passengers */
  private tickBubbleColumn(b: Boat) {
    b.bubbleMult = clamp(b.bubbleTime > 0 ? f(b.bubbleMult + f(0.05)) : f(b.bubbleMult - f(0.1)), 0, 1);
    b.bubbleAngleO = b.bubbleAngle; b.bubbleAngle = f(f(10 * f(Math.sin(0.5 * b.age))) * b.bubbleMult);
    if (!b.aboveBubble) b.bubbleTime = 0;
    let t = b.bubbleTime;
    if (t > 0) {
      b.bubbleTime = --t;
      const diff = 60 - t - 1;
      if (diff > 0 && t === 0) {
        b.bubbleTime = 0;
        // handleBubbleColumnEffect
        if (b.bubbleDown) { this.ejectAll(b); b.vy += -0.7; } else b.vy = 0.6;
      }
      b.aboveBubble = false;
    }
  }

  // ---------------- meeting others
  /**
   * AbstractBoat.push and Entity.push between the boat and a living thing, from either side (the boat's tick and
   * LivingEntity.pushEntities): what stands no higher than the boat's bottom and the boat drift apart (neither one moves
   * while something rides it)
   */
  pushPeer(b: Boat, p: BoatPeer) {
    if (p.vehicle === b || !(p.box()[1] <= b.y)) return;
    let xa = p.x - b.x, za = p.z - b.z, dd = Math.max(Math.abs(xa), Math.abs(za));
    if (!(dd >= f(0.01))) return;
    dd = Math.sqrt(dd); xa /= dd; za /= dd;
    let pow = 1.0 / dd; if (pow > 1.0) pow = 1.0;
    xa *= pow; za *= pow; xa *= f(0.05); za *= f(0.05);
    if (!b.riders.length) { b.vx -= xa; b.vz -= za; }
    if (!this.h.isVehicle?.(p) && (!this.h.pushable || this.h.pushable(p))) { p.vx += xa; p.vz += za; }
  }
  /** AbstractBoat.push between two boats: those level with each other drift apart */
  private pushBoat(b: Boat, o: Boat) {
    if (!(o.y < b.y + BOAT_HEIGHT)) return;
    let xa = o.x - b.x, za = o.z - b.z, dd = Math.max(Math.abs(xa), Math.abs(za));
    if (!(dd >= f(0.01))) return;
    dd = Math.sqrt(dd); xa /= dd; za /= dd;
    let pow = 1.0 / dd; if (pow > 1.0) pow = 1.0;
    xa *= pow; za *= pow; xa *= f(0.05); za *= f(0.05);
    if (!b.riders.length) { b.vx -= xa; b.vz -= za; }
    if (!o.riders.length) { o.vx += xa; o.vz += za; }
  }

  // ---------------- passengers
  /** Entity.startRiding: true when it got in (the player always takes the front seat) */
  startRiding(b: Boat, p: BoatPeer, force = false): boolean {
    if (b.dead || p.vehicle === b || b.riders.includes(p)) return false;
    if (!force && ((p.boardingCooldown ?? 0) > 0 || b.riders.length >= this.maxPassengers(b) || b.eyeInWater)) return false;
    if (p.vehicle) return false;
    p.vehicle = b;
    if (p.isPlayer && b.riders.length && !b.riders[0].isPlayer) b.riders.unshift(p); else b.riders.push(p);
    this.h.onMount?.(b, p, true);
    this.positionRiders(b);
    return true;
  }
  /** Entity.removeVehicle and LivingEntity.dismountVehicle for one passenger */
  stopRiding(b: Boat, p: BoatPeer) {
    const i = b.riders.indexOf(p); if (i < 0) return;
    b.riders.splice(i, 1); p.vehicle = null; p.boardingCooldown = 60;
    this.h.onMount?.(b, p, false);
    this.h.onEject?.(b, p);
  }
  /** Entity.ejectPassengers: the last one first */
  ejectAll(b: Boat) { for (let i = b.riders.length - 1; i >= 0; i--) this.stopRiding(b, b.riders[i]); }
  /** AbstractBoat.getPassengerAttachmentPoint, then Entity.positionRider and AbstractBoat.positionRider for every passenger */
  positionRiders(b: Boat) {
    const h = this.h;
    for (const p of b.riders.slice()) {
      if (p.removed || p.alive === false) { this.stopRiding(b, p); continue; }
      let off = b.chest ? f(0.15) : 0;
      if (b.riders.length > 1) { off = b.riders.indexOf(p) === 0 ? f(0.2) : f(-0.6); if (h.animal?.(p)) off = f(off + f(0.2)); }
      const a = f(-b.yRot * RAD), seat = b.raft ? BOAT_HEIGHT * f(0.8888889) : f(BOAT_HEIGHT / 3);
      p.x = b.x + off * sinT(a); p.y = b.y + seat - (p.ridingOffset ?? 0); p.z = b.z + off * cosT(a); p.vx = 0; p.vy = 0; p.vz = 0;
      if (h.turnsFreely?.(p)) continue;
      if (b.deltaRotation !== 0) { p.yRot = f(p.yRot + b.deltaRotation); h.onTurn?.(p, b.deltaRotation); }
      this.clampRotation(b, p);
    }
  }
  /** AbstractBoat.clampRotation: the passenger's body faces along the boat (an animal in a full boat sideways), a player can look 105 degrees either way */
  clampRotation(b: Boat, p: BoatPeer): number {
    const id = (p as { id?: number }).id ?? 0, body = this.h.animal?.(p) && b.riders.length === this.maxPassengers(b) ? f(b.yRot + (id % 2 === 0 ? 90 : 270)) : b.yRot;
    this.h.onBody?.(p, body);
    if (!p.isPlayer) { p.yRot = body; return wrapDegrees(f(body - p.yRot)); }
    const delta = wrapDegrees(f(p.yRot - body)), target = clamp(delta, -105, 105), turn = f(target - delta);
    p.yRot = f(p.yRot + turn);
    return turn;
  }

  // ---------------- harm
  /** VehicleEntity.hurtServer: the hits add up, past 40 it breaks; a creative player's blow takes it away at once. True: it was hurt */
  hurt(b: Boat, damage: number, creative: boolean, by: unknown, direct = false): boolean {
    if (b.dead) return true;
    b.hurtDir = -b.hurtDir; b.hurtTime = 10;
    b.damage = f(b.damage + f(damage * 10));
    this.h.onHurt?.(b, by);
    if (creative || !(b.damage > 40)) { if (creative) this.discard(b, false); }
    // (ContainerEntity.chestVehicleDestroyed: a player's own blow, DamageSource.getDirectEntity, angers the piglins about)
    else { b.byPlayer = direct && (by as { isPlayer?: boolean } | null)?.isPlayer === true; this.discard(b, true); }
    return true;
  }
  /** VehicleEntity.destroy (kill, the boat item) or Entity.discard; either way the passengers get out and a chest spills */
  discard(b: Boat, drop: boolean) {
    if (b.dead) return;
    b.dead = true;
    this.ejectAll(b);
    this.h.onDestroy?.(b, drop);
  }
  clear() { for (const b of this.list) for (const p of b.riders) p.vehicle = null; this.list = []; }
}
