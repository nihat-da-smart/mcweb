// Experience orbs (ExperienceOrb): dropped by the mobs a player kills, by ores and spawners, by breeding and furnaces.
// They float about with a little gravity, merge with orbs of the same size close by, drift towards a player within eight
// blocks and give their points on touch, one orb every other tick.
import type { Sim } from '../sim/sim';
import type { Rng } from './loot';
import { type FluidInfo, boxInBlock, moveTowardsClosestSpace } from './entities';

export interface Orb {
  id: number; x: number; y: number; z: number; ox: number; oy: number; oz: number; vx: number; vy: number; vz: number;
  /** points in one orb, and how many orbs of that size this entity stands for */
  value: number; count: number; age: number; tickCount: number; dead: boolean;
  /** Entity.portalCooldown */
  portalCooldown?: number;
  /** an orb a server owns (multiplayer): it only moves here */
  remote?: boolean;
}
const W = 0.25, H = 0.5; // EntityType.EXPERIENCE_ORB is 0.5 x 0.5
/** ExperienceOrb.getExperienceValue: the sizes an amount is split into */
const SIZES = [2477, 1237, 617, 307, 149, 73, 37, 17, 7, 3];
export const orbValue = (max: number): number => { for (const s of SIZES) if (max >= s) return s; return 1; };
/** ExperienceOrb.getIcon: which of the eleven pictures an orb shows */
export const orbIcon = (v: number): number => { const i = SIZES.findIndex((s) => v >= s); return i < 0 ? 0 : 10 - i; };
/** DropExperienceBlock and RedStoneOreBlock, SculkBlock and the sculk machines: the points a block gives when mined */
const BLOCK_XP: Record<string, [number, number]> = {
  coal_ore: [0, 2], deepslate_coal_ore: [0, 2], nether_gold_ore: [0, 1], lapis_ore: [2, 5], deepslate_lapis_ore: [2, 5],
  diamond_ore: [3, 7], deepslate_diamond_ore: [3, 7], emerald_ore: [3, 7], deepslate_emerald_ore: [3, 7], nether_quartz_ore: [2, 5],
  redstone_ore: [1, 5], deepslate_redstone_ore: [1, 5], sculk: [1, 1], sculk_catalyst: [5, 5], sculk_sensor: [5, 5],
  calibrated_sculk_sensor: [5, 5], sculk_shrieker: [5, 5],
};

export interface OrbPlayer { x: number; y: number; z: number; eyeHeight: number; }
export class Orbs {
  list: Orb[] = []; private nextId = 1;
  constructor(private sim: Sim, private rng: Rng, private fluids: FluidInfo) {}
  private int(n: number) { return Math.floor(this.rng.nextFloat() * n); }
  private box(o: Orb): number[] { return [o.x - W, o.y, o.z - W, o.x + W, o.y + H, o.z + W]; }
  /** new ExperienceOrb(level, x, y, z, value): a random hop */
  spawn(x: number, y: number, z: number, value: number): Orb {
    const r = () => this.rng.nextFloat();
    const o: Orb = { id: this.nextId++, x, y, z, ox: x, oy: y, oz: z, vx: (r() * 0.2 - 0.1) * 2, vy: r() * 0.2 * 2, vz: (r() * 0.2 - 0.1) * 2, value, count: 1, age: 0, tickCount: 0, dead: false };
    this.list.push(o); return o;
  }
  /** ExperienceOrb.award: the amount split into orb sizes, each joining an orb of its size close by where one fits */
  award(x: number, y: number, z: number, amount: number) {
    amount = Math.floor(amount);
    while (amount > 0) {
      const v = orbValue(amount); amount -= v;
      // tryMergeToExisting: an orb of that size in the block around the spot, in the same one of forty groups
      const id = this.int(40), b = [x - 0.5, y - 0.5, z - 0.5, x + 0.5, y + 0.5, z + 0.5];
      const o = this.list.find((q) => { if (q.dead || q.value !== v || (q.id - id) % 40 !== 0) return false; const c = this.box(q); return c[0] < b[3] && c[3] > b[0] && c[1] < b[4] && c[4] > b[1] && c[2] < b[5] && c[5] > b[2]; });
      if (o) { o.count++; o.age = 0; } else this.spawn(x, y, z, v);
    }
  }
  /** the game rule block_drops (Block.popExperience) */
  blockDrops: () => boolean = () => true;
  /** Block.tryDropExperience after a block was mined with the right tool */
  forBlock(name: string, x: number, y: number, z: number, process: (n: number) => number) {
    if (!this.blockDrops()) return;
    let n = 0;
    if (name === 'spawner') n = 15 + this.int(15) + this.int(15);
    else { const r = BLOCK_XP[name]; if (!r) return; n = r[0] + this.int(r[1] - r[0] + 1); }
    // EnchantmentHelper.processBlockExperience (silk touch takes it all), then Block.popExperience at the middle of the block
    n = process(n);
    if (n > 0) this.award(x + 0.5, y + 0.5, z + 0.5, n);
  }
  private tickOrb(o: Orb, p: OrbPlayer | null) {
    const sim = this.sim, info = sim.info;
    o.tickCount++; o.ox = o.x; o.oy = o.y; o.oz = o.z;
    const colliding = boxInBlock(sim, this.box(o));
    // the eye (0.425 up) under water: it rises slowly; else a little gravity unless it is stuck in a block
    const ey = o.y + 0.425 - 0.11111111, eb = Math.floor(ey), wh = this.fluids.fluidHeightAt(Math.floor(o.x), eb, Math.floor(o.z), 1);
    if (wh > 0 && eb + wh > ey) { o.vx *= 0.99; o.vy = Math.min(o.vy + 5.0e-4, 0.06); o.vz *= 0.99; }
    else if (!colliding) o.vy -= 0.03;
    // lava throws it up
    if (this.fluids.fluidHeightAt(Math.floor(o.x), Math.floor(o.y), Math.floor(o.z), 2) > 0) {
      const r = () => this.rng.nextFloat();
      o.vx = (r() - r()) * 0.2; o.vy = 0.2; o.vz = (r() - r()) * 0.2;
    }
    // scanForMerges, once a second: orbs of the same size in the same group around it join it
    if (o.tickCount % 20 === 1 && !o.remote) {
      const b = this.box(o);
      for (const q of this.list) {
        if (q === o || q.dead || q.value !== o.value || (q.id - o.id) % 40 !== 0) continue;
        const c = this.box(q);
        if (c[0] < b[3] + 0.5 && c[3] > b[0] - 0.5 && c[1] < b[4] + 0.5 && c[4] > b[1] - 0.5 && c[2] < b[5] + 0.5 && c[5] > b[2] - 0.5) { o.count += q.count; o.age = Math.min(o.age, q.age); q.dead = true; }
      }
    }
    // followNearbyPlayer: within eight blocks it is pulled towards the middle of the player, harder the closer it gets
    let following = false;
    if (p) {
      const dx = p.x - o.x, dy = p.y + p.eyeHeight / 2 - o.y, dz = p.z - o.z, dd = dx * dx + dy * dy + dz * dz;
      if ((p.x - o.x) ** 2 + (p.y - o.y) ** 2 + (p.z - o.z) ** 2 < 64) {
        following = true;
        const len = Math.sqrt(dd), power = 1 - len / 8;
        if (len > 0) { const k = (power * power * 0.1) / len; o.vx += dx * k; o.vy += dy * k; o.vz += dz * k; }
      }
    }
    // a lone orb stuck in a block that would stay stuck is sent to the closest open side
    if (!following && colliding && !o.remote) {
      const b = this.box(o);
      if (boxInBlock(sim, [b[0] + o.vx, b[1] + o.vy, b[2] + o.vz, b[3] + o.vx, b[4] + o.vy, b[5] + o.vz])) moveTowardsClosestSpace(sim, this.rng, o, o.y + H / 2);
    }
    const fall = o.vy;
    const m = sim.collideBox(this.box(o), o.vx, o.vy, o.vz);
    const hitX = Math.abs(m[0] - o.vx) > 1e-9, hitY = Math.abs(m[1] - o.vy) > 1e-9, hitZ = Math.abs(m[2] - o.vz) > 1e-9, below = hitY && o.vy < 0;
    o.x += m[0]; o.y += m[1]; o.z += m[2];
    if (hitX) o.vx = 0; if (hitY) o.vy = 0; if (hitZ) o.vz = 0;
    if (!o.remote) { const q = this.box(o), E = 1e-5; for (let x = Math.floor(q[0] + E); x <= Math.floor(q[3] - E); x++) for (let y = Math.floor(q[1] + E); y <= Math.floor(q[4] - E); y++) for (let z = Math.floor(q[2] + E); z <= Math.floor(q[5] - E); z++) sim.entityInside(x, y, z); }
    let friction = 0.98;
    if (below) { const s = sim.get(Math.floor(o.x), Math.floor(o.y - 0.999999), Math.floor(o.z)); friction *= info.blockData.get(sim.blocks.name(s))?.friction ?? 0.6; }
    o.vx *= friction; o.vy *= friction; o.vz *= friction;
    // a bounce off the ground
    if (below && fall < -0.03) o.vy = -fall * 0.4;
    if (o.remote) return;
    if (++o.age >= 6000 || o.y < -128) o.dead = true;
    // (Entity.handlePortal: through a portal into another dimension)
    if (!o.dead && this.onPortal?.(o)) o.dead = true;
  }
  /** Entity.handlePortal: true when the orb went through a portal into another dimension */
  onPortal: ((o: Orb) => boolean) | null = null;
  /** a tick of every orb; the player (null when dead or a spectator) pulls them and takes one per call of take */
  tick(p: OrbPlayer | null, pickBox: number[] | null, take: (o: Orb) => boolean, move = true) {
    if (move) for (const o of this.list) if (!o.dead) this.tickOrb(o, p);
    if (pickBox) for (const o of this.list) {
      if (o.dead) continue;
      const b = this.box(o);
      if (!(b[0] < pickBox[3] && b[3] > pickBox[0] && b[1] < pickBox[4] && b[4] > pickBox[1] && b[2] < pickBox[5] && b[5] > pickBox[2])) continue;
      if (take(o) && --o.count <= 0) o.dead = true;
    }
    if (this.list.some((o) => o.dead)) this.list = this.list.filter((o) => !o.dead);
  }
  save(): unknown[] { return this.list.map((o) => ({ x: o.x, y: o.y, z: o.z, v: o.value, c: o.count, a: o.age, ...(o.portalCooldown ? { pc: o.portalCooldown } : {}) })); }
  load(list: unknown) {
    this.list = [];
    if (Array.isArray(list)) for (const q of list) if (q && typeof q.v === 'number') { const o = this.spawn(q.x, q.y, q.z, q.v); o.vx = o.vy = o.vz = 0; o.count = q.c ?? 1; o.age = q.a ?? 0; if (typeof q.pc === 'number') o.portalCooldown = q.pc; }
  }
}
