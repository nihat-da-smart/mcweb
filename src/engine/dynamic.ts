// Geometry that changes every frame and shares the terrain shader: particles and blocks drawn outside the chunk meshes
// (falling blocks). Positions are relative to the camera.
import type { Blocks } from '../shared/blocks';
import { F, type StateInfo } from '../shared/stateinfo';
import type { MovingPiston } from '../sim/pistons';
import type { StateModels } from '../shared/models';
import type { Tints } from '../shared/tint';
import type { Mat } from './gl';
import type { EntityBatches } from './geom';
import { diffuse } from './pose';
/** the cutout draw mode of the entity batches without back face culling (geom.NO_CULL) */
const NO_CULL = 1;
/** the blended mode of the entity batches for translucent particles (geom.PARTICLE) */
const PARTICLE = 5;

const WORDS = 7;
/** vertex buffer in the terrain format: x y z u v (float32), colour rgba8, light (block8, sky8, 0, 0) */
export class DynBatch {
  f = new Float32Array(WORDS * 6 * 256); u = new Uint32Array(this.f.buffer); n = 0;
  reset() { this.n = 0; }
  get count() { return this.n / WORDS; }
  vert(x: number, y: number, z: number, tu: number, tv: number, color: number, light: number) {
    if (this.n + WORDS > this.f.length) { const nf = new Float32Array(this.f.length * 2); nf.set(this.f); this.f = nf; this.u = new Uint32Array(nf.buffer); }
    const f = this.f, o = this.n; f[o] = x; f[o + 1] = y; f[o + 2] = z; f[o + 3] = tu; f[o + 4] = tv; this.u[o + 5] = color; this.u[o + 6] = light; this.n = o + WORDS;
  }
}
const pack = (r: number, g: number, b: number, a: number) => ((Math.min(255, Math.max(0, Math.round(a * 255))) << 24) | (Math.min(255, Math.max(0, Math.round(b * 255))) << 16) | (Math.min(255, Math.max(0, Math.round(g * 255))) << 8) | Math.min(255, Math.max(0, Math.round(r * 255)))) >>> 0;
/** light word from a packed world light value (sky << 4 | block), or full sky light when unknown */
export const lightWord = (l: number) => (l < 0 ? 240 << 8 : ((l & 15) * 16) | (((l >> 4) & 15) * 16) << 8);

export interface Reader { getState(x: number, y: number, z: number): number; getLight(x: number, y: number, z: number): number; }

/** TerrainParticle: a tumbling fragment of a block texture */
interface Particle { x: number; y: number; z: number; ox: number; oy: number; oz: number; vx: number; vy: number; vz: number; age: number; life: number; size: number; tex: number; uo: number; vo: number; color: number; onGround: boolean; stopped: boolean; trans: boolean; /** BlockMarker: the whole sprite, still */ marker?: boolean }

/**
 * SingleQuadParticle with its own sprites (textures/particle): poof, hearts, critical hits, explosions, smoke, flames, lava.
 * grow: how the size changes with age (0 fixed, 1 pops up within the first 32nd of its life, 2 flame, 3 lava);
 * lit: where the light comes from (0 the world, 1 full, 2 block light 15, 3 a flame that brightens with age, 4 a portal's sky
 * light rising, 5 a firefly's own glow (no sky light), 6 brightening with the fourth power of its age)
 */
interface Sprite {
  kind: string; x: number; y: number; z: number; ox: number; oy: number; oz: number; vx: number; vy: number; vz: number; age: number; life: number; size: number;
  r: number; g: number; b: number; gravity: number; friction: number; physics: boolean; speedUp: boolean; onGround: boolean; stopped: boolean;
  frames: string[]; tex: string; grow: number; lit: number; still: boolean;
  /** Particle.setSize: half the width and the height of the box it collides with */
  bw: number; bh: number;
  /** where it started (PortalParticle) */
  sx?: number; sy?: number; sz?: number;
  /** Particle.alpha below 1: drawn blended (the translucent layer) */
  a?: number;
  /** FireworkParticles.SparkParticle: the colour it fades to (SimpleAnimatedParticle.setFadeColor), a trail of sparks, a twinkle */
  fade?: number[] | null; trail?: boolean; twinkle?: boolean;
  /** VibrationSignalParticle: where it flies to (null: the listener is gone), and its turn and tilt towards it */
  tgt?: () => number[] | null; rot?: number; rotO?: number; tilt?: number; tiltO?: number;
  /** SingleQuadParticle.roll: the quad turned in the plane of the screen (SculkChargeParticle), and the roll of the tick before (oRoll) */
  roll?: number; rollO?: number;
  /** FallingParticle (the falling leaves): its wind, swirl and flow, the spin and how fast it changes */
  leaf?: { wind: number; swirl: boolean; flow: boolean; xs: number; zs: number; period: number; rot: number; spin: number };
  /** FallingDustParticle: how fast it turns; SulfurBubbleParticle: where it rose from, where it stops, its first size, its last height */
  spinRate?: number; bubble?: number[];
  /** FreezingParticle.landed: it has come down (and lies its last second) */
  landed?: boolean;
  /** GeyserPlumeParticle: where it started and its top, its push, its spray sideways, its smallest and largest size, done (1) */
  plume?: number[];
  /** DustColorTransitionParticle: the colour it goes from (r, g, b) to its own over its life */
  from?: number[];
  /** ShriekParticle: ticks before it shows and starts to rise */
  delay?: number;
  /** BreakingItemParticle: the corner of the quarter of the sprite it shows (uo, vo from 0 to 3) */
  sub?: number[];
}

/** ParticleType.getOverrideLimiter: the kinds made however far away they are and whatever the particles option says */
const OVERRIDE_LIMITER = new Set(['block_marker', 'geyser', 'geyser_base', 'geyser_poof', 'geyser_plume', 'damage_indicator', 'elder_guardian', 'explosion_emitter', 'explosion', 'gust', 'gust_emitter_large', 'gust_emitter_small', 'sonic_boom', 'sculk_charge', 'sculk_charge_pop', 'vibration', 'poof', 'spit', 'squid_ink', 'sweep_attack', 'campfire_cosy_smoke', 'campfire_signal_smoke', 'glow_squid_ink', 'glow', 'wax_on', 'wax_off', 'electric_spark', 'scrape', 'trial_spawner_detection', 'trial_spawner_detection_ominous', 'vault_connection', 'ominous_spawning']);
/** how a particle is added (ClientLevel): addParticle, addAlwaysVisibleParticle, or with the limiter overridden */
export const NORMAL = 0, ALWAYS_SHOW = 1, FORCE = 2;
export class Effects {
  solid = new DynBatch(); trans = new DynBatch(); /** the destroy stage overlay, blended over the block */ crack = new DynBatch();
  /** ParticleStatus from the options: all, decreased or minimal */
  particleStatus = 'all';
  /** where the camera is (set every frame): no particle is made more than 32 blocks from it */
  camX = 0; camY = 0; camZ = 0;
  /**
   * ClientLevel.doAddParticle: a particle is made when its kind overrides the limiter (or it is forced), else within 32
   * blocks of the camera as the particles option allows (calculateParticleLevel: Decreased leaves out a third, Minimal all;
   * of those always shown, Minimal still lets one in fifteen through)
   */
  admit(kind: string, x: number, y: number, z: number, mode = NORMAL): boolean {
    if (mode === FORCE || OVERRIDE_LIMITER.has(kind)) return true;
    const dx = x - this.camX, dy = y - this.camY, dz = z - this.camZ;
    if (dx * dx + dy * dy + dz * dz > 1024) return false;
    let s = this.particleStatus;
    if (mode === ALWAYS_SHOW && s === 'minimal' && Math.floor(Math.random() * 10) === 0) s = 'decreased';
    if (s === 'decreased' && Math.floor(Math.random() * 3) === 0) s = 'minimal';
    return s !== 'minimal';
  }
  private particles: Particle[] = [];
  /** ParticleEngine.countParticles (the debug screen) */
  countParticles(): number { return this.particles.length + this.sprites.length; }
  private sprites: Sprite[] = []; private emitters: { x: number; y: number; z: number; age: number; /** GustSeedParticle: scale, lifetime, ticks between */ gust?: number[];
    /** GeyserEruptionParticle: the blocks of water over the geyser; NoxiousGasCloudParticle */ geyser?: number; gas?: boolean }[] = [];
  /** PotentSulfurBlockEntity.canBeReachedByNoxiousGas from a surface block to a point (the game's) */
  gasReach: ((x: number, sy: number, z: number, px: number, py: number, pz: number) => boolean) | null = null;
  /** particle type -> sprite names (assets/minecraft/particles), filled in when the client assets are there */
  particleDefs: Record<string, string[]> = {};
  /** HoneyFallAndLandParticle: a drop of honey landed (its drip sound), set by the game */
  onDrip: ((x: number, y: number, z: number) => void) | null = null;
  /** a drop of pointed dripstone landed: its sound, set by the game */
  onDripstoneDrip: ((x: number, y: number, z: number, lava: boolean) => void) | null = null;
  /** BubbleColumnUpParticle (26.4): a bubble that popped at the surface (its sound), set by the game */
  onBubblePop: ((x: number, y: number, z: number) => void) | null = null;
  /** explosions of this tick waiting for their debris (ClientExplosionTracker) */
  private explosions: { x: number; y: number; z: number; radius: number; blocks: number }[] = [];
  private particleTex = new Map<number, number>();
  constructor(private blocks: Blocks, private info: StateInfo, private models: StateModels, private tints: Tints, private level: Reader, private biomeAt: (x: number, y: number, z: number) => number) {}

  /** texture index of the particle sprite of a block state (the model's "particle" texture) */
  private particleSprite(state: number): number {
    let t = this.particleTex.get(state);
    if (t !== undefined) return t;
    t = -1;
    const def = this.models.assets.blockstates[this.blocks.name(state)];
    if (def) {
      let model: string | undefined;
      if (def.variants) {
        const props = this.blocks.propsOf(state);
        for (const [key, vs] of def.variants) { let ok = true; if (key !== '') for (const kv of key.split(',')) { const i = kv.indexOf('='); if (props[kv.slice(0, i)] !== kv.slice(i + 1)) { ok = false; break; } } if (ok) { model = vs[0]?.model; break; } }
      } else if (def.multipart && def.multipart.length) model = def.multipart[0].apply[0]?.model;
      const p = model ? this.models.assets.models[model]?.particle : null;
      if (p) t = this.models.tex(p);
    }
    this.particleTex.set(state, t); return t;
  }
  /** ClientLevel.addDestroyBlockEffect: a grid of fragments for every box of the block's shape */
  destroyBlock(x: number, y: number, z: number, state: number) {
    // (ClientLevel.addDestroyBlockEffect: not of a block without terrain particles, fire or a barrier)
    if (this.info.flags[state] & F.NO_TERRAIN_PARTICLES) return;
    const tex = this.particleSprite(state); if (tex < 0) return;
    const info = this.info, shape = info.shapes[info.outline[state]]; if (!shape || !shape.length) return;
    // tint index 0, except for grass blocks (their particle is plain dirt)
    let r = 0.6, g = 0.6, b = 0.6;
    if (this.blocks.name(state) !== 'grass_block') { const col = this.tints.color(state, 0, x, y, z, this.biomeAt); if (col >= 0) { r *= ((col >> 16) & 255) / 255; g *= ((col >> 8) & 255) / 255; b *= (col & 255) / 255; } }
    const color = pack(r, g, b, 1), trans = this.models.assets.atlas.alpha[tex] === 2;
    for (let i = 0; i < shape.length; i += 6) {
      const wx = Math.min(1, shape[i + 3] - shape[i]), wy = Math.min(1, shape[i + 4] - shape[i + 1]), wz = Math.min(1, shape[i + 5] - shape[i + 2]);
      const cx = Math.max(2, Math.ceil(wx / 0.25)), cy = Math.max(2, Math.ceil(wy / 0.25)), cz = Math.max(2, Math.ceil(wz / 0.25));
      for (let xx = 0; xx < cx; xx++) for (let yy = 0; yy < cy; yy++) for (let zz = 0; zz < cz; zz++) {
        const rx = (xx + 0.5) / cx, ry = (yy + 0.5) / cy, rz = (zz + 0.5) / cz;
        this.addTerrain(x + rx * wx + shape[i], y + ry * wy + shape[i + 1], z + rz * wz + shape[i + 2], rx - 0.5, ry - 0.5, rz - 0.5, tex, color, trans);
      }
    }
  }
  /**
   * ParticleUtils.spawnSmashAttackParticles (level event 2013, a mace's smash): dust pillars of the block under the victim,
   * a third of them rising from its middle and two thirds in a ring three and a half blocks out (TerrainParticle.DustPillarProvider)
   */
  smashDust(x: number, y: number, z: number, state: number, count: number) {
    const tex = this.particleSprite(state); if (tex < 0) return;
    let r = 0.6, g = 0.6, b = 0.6;
    if (this.blocks.name(state) !== 'grass_block') { const col = this.tints.color(state, 0, x, y, z, this.biomeAt); if (col >= 0) { r *= ((col >> 16) & 255) / 255; g *= ((col >> 8) & 255) / 255; b *= (col & 255) / 255; } }
    const color = pack(r, g, b, 1), trans = this.models.assets.atlas.alpha[tex] === 2, R = Math.random;
    const gauss = () => { let u = 0; while (u === 0) u = R(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * R()); };
    const cx = x + 0.5, cy = y + 1, cz = z + 0.5;
    const pillar = (px: number, pz: number, spread: number) => {
      const ya = gauss() * spread; gauss(); gauss();
      if (!this.admit('dust_pillar', px, cy, pz)) return;
      this.addTerrain(px, cy, pz, 0, 0, 0, tex, color, trans);
      const p = this.particles[this.particles.length - 1]; if (!p) return;
      p.vx = gauss() / 30; p.vy = ya + gauss() / 2; p.vz = gauss() / 30; p.life = Math.floor(R() * 20) + 20;
    };
    for (let i = 0; i < count / 3; i++) pillar(cx + gauss() / 2, cz + gauss() / 2, Math.fround(0.2));
    for (let i = 0; i < count / 1.5; i++) pillar(cx + 3.5 * Math.cos(i) + gauss() / 2, cz + 3.5 * Math.sin(i) + gauss() / 2, Math.fround(0.05));
  }
  /** ClientLevel.addBreakingBlockEffects: one small chip from the face of a block that is being dug */
  hitBlock(x: number, y: number, z: number, face: number, state: number) {
    if (this.info.flags[state] & (F.NO_TERRAIN_PARTICLES | F.INVISIBLE)) return;
    const tex = this.particleSprite(state); if (tex < 0) return;
    const info = this.info, a = info.shapes[info.outline[state]]; if (!a || !a.length) return;
    // the bounds of the whole shape
    let x0 = 1, y0 = 1, z0 = 1, x1 = 0, y1 = 0, z1 = 0;
    for (let i = 0; i < a.length; i += 6) { x0 = Math.min(x0, a[i]); y0 = Math.min(y0, a[i + 1]); z0 = Math.min(z0, a[i + 2]); x1 = Math.max(x1, a[i + 3]); y1 = Math.max(y1, a[i + 4]); z1 = Math.max(z1, a[i + 5]); }
    const R = Math.random, q = Math.fround(0.2), o = Math.fround(0.1);
    let xp = x + R() * (x1 - x0 - q) + o + x0, yp = y + R() * (y1 - y0 - q) + o + y0, zp = z + R() * (z1 - z0 - q) + o + z0;
    if (face === 0) yp = y + y0 - o; else if (face === 1) yp = y + y1 + o; else if (face === 2) zp = z + z0 - o; else if (face === 3) zp = z + z1 + o; else if (face === 4) xp = x + x0 - o; else if (face === 5) xp = x + x1 + o;
    let r = 0.6, g = 0.6, b = 0.6;
    if (this.blocks.name(state) !== 'grass_block') { const col = this.tints.color(state, 0, x, y, z, this.biomeAt); if (col >= 0) { r *= ((col >> 16) & 255) / 255; g *= ((col >> 8) & 255) / 255; b *= (col & 255) / 255; } }
    this.addTerrain(xp, yp, zp, 0, 0, 0, tex, pack(r, g, b, 1), this.models.assets.atlas.alpha[tex] === 2, 0.2, 0.6);
  }
  private addTerrain(x: number, y: number, z: number, xa: number, ya: number, za: number, tex: number, color: number, trans: boolean, power = 1, scale = 1) {
    if (this.particles.length > 16384) return;
    const R = Math.random;
    // Particle(level, x, y, z, xa, ya, za)
    const life = Math.trunc(4.0 / (R() * 0.9 + 0.1));
    let vx = xa + (R() * 2 - 1) * 0.4, vy = ya + (R() * 2 - 1) * 0.4, vz = za + (R() * 2 - 1) * 0.4;
    const speed = (R() + R() + 1) * 0.15, dd = Math.sqrt(vx * vx + vy * vy + vz * vz);
    vx = (vx / dd) * speed * 0.4; vy = (vy / dd) * speed * 0.4 + 0.1; vz = (vz / dd) * speed * 0.4;
    // SingleQuadParticle size, halved by TerrainParticle
    const size = ((0.1 * (R() * 0.5 + 0.5) * 2.0) / 2) * scale;
    // Particle.setPower
    if (power !== 1) { vx *= power; vy = (vy - 0.1) * power + 0.1; vz *= power; }
    this.particles.push({ x, y, z, ox: x, oy: y, oz: z, vx, vy, vz, age: 0, life, size, tex, uo: R() * 3, vo: R() * 3, color, onGround: false, stopped: false, trans });
  }
  /**
   * BlockMarker (block_marker): the block's particle sprite, half a block across, still for four seconds (a barrier or a
   * light held in creative shows where they are)
   */
  marker(state: number, x: number, y: number, z: number) {
    const tex = this.particleSprite(state); if (tex < 0 || this.particles.length > 16384) return;
    this.particles.push({ x, y, z, ox: x, oy: y, oz: z, vx: 0, vy: 0, vz: 0, age: 0, life: 80, size: 0.5, tex, uo: 0, vo: 0, color: pack(1, 1, 1, 1), onGround: false, stopped: true, trans: this.models.assets.atlas.alpha[tex] === 2, marker: true });
  }
  /** the colour a block's tint gives it at a place (BlockColors.getColor with tint index 0), -1 for none */
  blockTint(state: number, x: number, y: number, z: number): number { return this.tints.color(state, 0, x, y, z, this.biomeAt); }
  /** BreakingItemParticle: a crumb of an item's texture (food being eaten, a tool or a piece of armour that breaks) */
  item(id: string, x: number, y: number, z: number, xa: number, ya: number, za: number, mul = 0.1, mode = NORMAL) {
    if (this.particles.length > 16384 || !this.admit('item', x, y, z, mode)) return;
    const it = this.models.assets.items?.[id], m = it ? this.models.assets.models[(it.gui ?? it.parts)[0]?.model] : undefined; if (!m) return;
    const tex = this.models.tex(m.layers?.[0] ?? m.particle ?? ''); if (tex < 0) return;
    const R = Math.random;
    let vx = (R() * 2 - 1) * 0.4, vy = (R() * 2 - 1) * 0.4, vz = (R() * 2 - 1) * 0.4;
    const speed = (R() + R() + 1) * 0.15, dd = Math.sqrt(vx * vx + vy * vy + vz * vz);
    vx = (vx / dd) * speed * 0.4 * mul + xa; vy = ((vy / dd) * speed * 0.4 + 0.1) * mul + ya; vz = (vz / dd) * speed * 0.4 * mul + za;
    this.particles.push({ x, y, z, ox: x, oy: y, oz: z, vx, vy, vz, age: 0, life: Math.trunc(4.0 / (R() * 0.9 + 0.1)), size: (0.1 * (R() * 0.5 + 0.5) * 2.0) / 2, tex, uo: R() * 3, vo: R() * 3, color: pack(1, 1, 1, 1), onGround: false, stopped: false, trans: this.models.assets.atlas.alpha[tex] === 2 });
  }
  /**
   * FireworkParticles.SparkParticle (a SimpleAnimatedParticle): a spark of a burst or of a rocket's flight. Gravity 0.1, drag
   * 0.91, full bright, three quarters of the usual size, 48 to 59 ticks; `fade` is the colour it turns to in its second half
   * (-1 none), `trail` leaves sparks behind in its first half, `twinkle` blinks it in its last two thirds.
   */
  spark(x: number, y: number, z: number, xa: number, ya: number, za: number, color: number, fade: number, trail: boolean, twinkle: boolean, age = 0): Sprite | null {
    const frames = this.particleDefs['firework']; if (!frames || !frames.length || this.sprites.length > 8192) return null;
    const R = Math.random, c = (v: number) => (v & 255) / 255;
    const p: Sprite = {
      kind: 'firework', x, y, z, ox: x, oy: y, oz: z, vx: xa, vy: ya, vz: za, age: 0, life: 48 + Math.floor(R() * 12), size: 0.1 * (R() * 0.5 + 0.5) * 2.0 * 0.75,
      r: c(color >> 16), g: c(color >> 8), b: c(color), gravity: 0.1, friction: 0.91, physics: true, speedUp: false, onGround: false, stopped: false, frames, tex: frames[0], grow: 0, lit: 1, still: false, bw: 0.1, bh: 0.2,
      a: 0.99, fade: fade >= 0 ? [c(fade >> 16), c(fade >> 8), c(fade)] : null, trail, twinkle,
    };
    if (age) p.age = age;
    this.sprites.push(p);
    return p;
  }
  /** FireworkParticles.OverlayParticle (the flash provider): a big soft glow of a star's colour for four ticks */
  flash(x: number, y: number, z: number, color: number) {
    const frames = this.particleDefs['flash']; if (!frames || !frames.length) return;
    const c = (v: number) => (v & 255) / 255;
    this.sprites.push({
      kind: 'flash', x, y, z, ox: x, oy: y, oz: z, vx: 0, vy: 0, vz: 0, age: 0, life: 4, size: 1, r: c(color >> 16), g: c(color >> 8), b: c(color), gravity: 0, friction: 0.98,
      physics: false, speedUp: false, onGround: false, stopped: false, frames, tex: frames[0], grow: 0, lit: 0, still: true, bw: 0.1, bh: 0.2, a: 0.6,
    });
  }
  /** the client's ticks, for the animated particle pictures (the vibration's seven frames, one a tick) */
  private ticks = 0;
  /**
   * VibrationSignalParticle: a signal from a point to a listener that arrives in so many ticks, two crossed quads turned
   * along its way, swaying as they go, at full block light
   */
  vibration(x: number, y: number, z: number, target: () => number[] | null, ticks: number) {
    const frames = this.particleDefs['vibration']; if (!frames || !frames.length || ticks <= 0) return;
    const d = target(); if (!d) return;
    const dx = x - d[0], dy = y - d[1], dz = z - d[2], rot = Math.atan2(dx, dz), tilt = Math.atan2(dy, Math.sqrt(dx * dx + dz * dz));
    this.sprites.push({
      kind: 'vibration', x, y, z, ox: x, oy: y, oz: z, vx: 0, vy: 0, vz: 0, age: 0, life: ticks, size: 0.3, r: 1, g: 1, b: 1, gravity: 0, friction: 1,
      physics: false, speedUp: false, onGround: false, stopped: false, frames, tex: frames[0], grow: 0, lit: 2, still: true, bw: 0.1, bh: 0.2, a: 1,
      tgt: target, rot, rotO: rot, tilt, tiltO: tilt,
    });
  }
  /**
   * TrailParticle (TrailParticleOption): a fully lit square of a colour (each channel scaled by 0.875 to 1.125) that moves
   * to a point, by the share of the ticks it has left, in `duration` ticks
   */
  trail(x: number, y: number, z: number, tx: number, ty: number, tz: number, color: number, duration: number, mode = NORMAL) {
    if (!this.admit('trail', x, y, z, mode)) return;
    const frames = this.particleDefs['trail']; if (!frames || !frames.length || this.sprites.length > 8192) return;
    const R = Math.random, ch = (sh: number) => Math.min(255, Math.trunc((((color >> sh) & 255) * Math.fround(0.875 + Math.fround(R()) * 0.25)))) / 255;
    const r = ch(16), g = ch(8), b = ch(0);
    this.sprites.push({
      kind: 'trail', x, y, z, ox: x, oy: y, oz: z, vx: 0, vy: 0, vz: 0, age: 0, life: duration, size: 0.26, r, g, b, gravity: 0, friction: 1,
      physics: false, speedUp: false, onGround: false, stopped: false, frames, tex: frames[Math.floor(R() * frames.length)], grow: 0, lit: 1, still: true, bw: 0.1, bh: 0.2,
      tgt: () => [tx, ty, tz],
    });
  }
  /**
   * ParticleTypes.BLOCK added with a motion (a brush's dust): a bit of the block flying off roughly that way (the Particle
   * constructor scatters and rescales it), tinted for the block at (bx, by, bz)
   */
  blockDust(state: number, x: number, y: number, z: number, xa: number, ya: number, za: number, bx: number, by: number, bz: number, mode = NORMAL, kind = 'block') {
    // (TerrainParticle.createTerrainParticle: none of air, a moving piston or a block without terrain particles)
    if (this.info.flags[state] & (F.NO_TERRAIN_PARTICLES | F.AIR) || this.blocks.name(state) === 'moving_piston') return;
    const tex = this.particleSprite(state); if (tex < 0 || !this.admit(kind, x, y, z, mode)) return;
    let r = 0.6, g = 0.6, b = 0.6;
    if (this.blocks.name(state) !== 'grass_block') { const col = this.tints.color(state, 0, bx, by, bz, this.biomeAt); if (col >= 0) { r *= ((col >> 16) & 255) / 255; g *= ((col >> 8) & 255) / 255; b *= (col & 255) / 255; } }
    this.addTerrain(x, y, z, xa, ya, za, tex, pack(r, g, b, 1), this.models.assets.atlas.alpha[tex] === 2);
  }
  /** TerrainParticle.CrumblingProvider (block_crumble): a still bit of a block that falls for one to ten ticks */
  crumble(x: number, y: number, z: number, state: number, mode = NORMAL) {
    if (this.info.flags[state] & (F.NO_TERRAIN_PARTICLES | F.AIR) || this.blocks.name(state) === 'moving_piston') return;
    const tex = this.particleSprite(state); if (tex < 0 || !this.admit('block_crumble', x, y, z, mode)) return;
    let r = 0.6, g = 0.6, b = 0.6;
    if (this.blocks.name(state) !== 'grass_block') { const col = this.tints.color(state, 0, Math.floor(x), Math.floor(y), Math.floor(z), this.biomeAt); if (col >= 0) { r *= ((col >> 16) & 255) / 255; g *= ((col >> 8) & 255) / 255; b *= (col & 255) / 255; } }
    this.addTerrain(x, y, z, 0, 0, 0, tex, pack(r, g, b, 1), this.models.assets.atlas.alpha[tex] === 2);
    const p = this.particles[this.particles.length - 1]; if (!p || p.x !== x || p.age !== 0) return;
    p.vx = p.vy = p.vz = 0; p.life = Math.floor(Math.random() * 10) + 1;
  }
  /** ClientLevel.addParticle for the sprite particles (the providers of ParticleResources) */
  /** the spore blossom specks there are (ParticleLimit.SPORE_BLOSSOM: a thousand at most) */
  private spores = 0;
  spawn(kind: string, x: number, y: number, z: number, xa = 0, ya = 0, za = 0, rgb?: number[], power = 1, mode = NORMAL) {
    if (!this.admit(kind, x, y, z, mode)) return;
    if (kind === 'explosion_emitter') { this.emitters.push({ x, y, z, age: 0 }); return; }
    // BreakingItemParticle.SlimeProvider and CobwebProvider: a crumb of a slime ball or of a cobweb, at the speed of a plain
    // particle (oozing and weaving)
    if (kind === 'item_slime' || kind === 'item_cobweb') { this.item(kind === 'item_slime' ? 'slime_ball' : 'cobweb', x, y, z, 0, 0, 0, 1, FORCE); return; }
    // GeyserEruptionParticle (the water over the geyser comes as the power) and NoxiousGasCloudParticle: unseen, for a second
    if (kind === 'geyser') { this.emitters.push({ x, y, z, age: 0, geyser: power }); return; }
    if (kind === 'noxious_gas_cloud') { this.emitters.push({ x, y, z, age: 0, gas: true }); return; }
    if (kind === 'spore_blossom_air') { if (this.spores >= 1000) return; this.spores++; }
    // GustSeedParticle.Provider: the large gust of three blocks for seven ticks, the small one of a block every third tick
    if (kind === 'gust_emitter_large' || kind === 'gust_emitter_small') { this.emitters.push({ x, y, z, age: 0, gust: kind === 'gust_emitter_large' ? [3, 7, 0] : [1, 3, 2] }); return; }
    const frames = this.particleDefs[kind]; if (!frames || !frames.length || this.sprites.length > 8192) return;
    const R = Math.random;
    // Particle(level, x, y, z): a short life, and SingleQuadParticle's size
    const p: Sprite = {
      kind, x, y, z, ox: x, oy: y, oz: z, vx: 0, vy: 0, vz: 0, age: 0, life: Math.trunc(4.0 / (R() * 0.9 + 0.1)), size: 0.1 * (R() * 0.5 + 0.5) * 2.0,
      r: 1, g: 1, b: 1, gravity: 0, friction: 0.98, physics: true, speedUp: false, onGround: false, stopped: false, frames, tex: frames[0], grow: 0, lit: 0, still: false, bw: 0.1, bh: 0.2,
    };
    // Particle(level, x, y, z, xa, ya, za): a random direction at a random speed, slightly upwards
    const scatter = (ax: number, ay: number, az: number) => {
      let vx = ax + (R() * 2 - 1) * 0.4, vy = ay + (R() * 2 - 1) * 0.4, vz = az + (R() * 2 - 1) * 0.4;
      const speed = (R() + R() + 1) * 0.15, dd = Math.sqrt(vx * vx + vy * vy + vz * vz);
      p.vx = (vx / dd) * speed * 0.4; p.vy = (vy / dd) * speed * 0.4 + 0.1; p.vz = (vz / dd) * speed * 0.4;
    };
    const byAge = () => { p.tex = frames[Math.trunc((p.age * (frames.length - 1)) / p.life)] ?? frames[frames.length - 1]; };
    switch (kind) {
      // GeyserBaseParticle (BaseAshSmokeParticle): a white puff bursting from the foot of a plume, the stronger the more water
      // (the poof's burst a little stronger), slowing fast
      case 'geyser_base': case 'geyser_poof': {
        const wb = power, burst = (kind === 'geyser_poof' ? 2.0 : 1.5) + 0.25 * wb, size = 3.0 + 0.125 * wb, f = Math.fround;
        p.x = p.ox = x + f(f(R()) - 0.5) * 0.5; p.y = p.oy = y + f(f(R()) - 0.5) * 0.5 + f(0.2); p.z = p.oz = z + f(f(R()) - 0.5) * 0.5;
        scatter(0, 0, 0); p.vx *= burst; p.vy = Math.abs(p.vy * burst); p.vz *= burst;
        p.friction = f(0.725); p.speedUp = true; p.size *= 0.75 * size; p.life = Math.trunc(25.0 * f(0.8 + 0.2 * f(R()))); byAge();
        break;
      }
      // GeyserPlumeParticle: a column of spray shot up as high as five blocks a block of water, slowing near the top, where it
      // spreads and swells
      case 'geyser_plume': {
        const wb = power, h = 5 * Math.max(1, wb), f = Math.fround;
        p.x = p.ox = x + f(f(R()) - 0.5) * 0.2; p.y = p.oy = y + f(R()); p.z = p.oz = z + f(f(R()) - 0.5) * 0.2;
        scatter(0, 0, 0); p.vy = 0; p.speedUp = true; p.life = h * 5; p.friction = 1;
        const prop = f(f(wb === 1 ? 1.5 : 1.0) * h * f(1.45)), s0 = f(p.size * 0.75);
        p.gravity = -prop;
        p.plume = [p.y, p.y + h - 1, prop, f(f(f(R()) - 0.5) * 0.2), f(f(f(R()) - 0.5) * 0.2), s0 * (2.0 + h / 8), s0 * (3.0 + h / 8), 0];
        p.size = p.plume[5]; byAge();
        break;
      }
      // NoxiousGasParticle (BaseAshSmokeParticle): a slow pale puff of the gas, rising a little, fading over its second half
      case 'noxious_gas': {
        scatter(0, 0, 0); p.vx = p.vx * 0.1 + xa; p.vy = p.vy * 0.1 + ya; p.vz = p.vz * 0.1 + za;
        p.friction = 0.96; p.gravity = -0.02; p.speedUp = true; p.size *= 0.75 * 3; p.a = 1;
        p.life = Math.trunc((6.0 / (R() * 0.5 + 0.5)) * 3.0); byAge();
        break;
      }
      case 'sulfur_cube_goo': { // BreakingItemParticle.SulfurCubeProvider: a falling crumb, a random quarter of the goo sprite
        scatter(0, 0, 0); p.gravity = 1; p.size /= 2; p.sub = [R() * 3, R() * 3];
        break;
      }
      case 'poof': case 'spit': { // ExplodeParticle (SpitParticle: falls)
        p.gravity = kind === 'spit' ? 0.5 : -0.1; p.friction = 0.9;
        p.vx = xa + (R() * 2 - 1) * 0.05; p.vy = ya + (R() * 2 - 1) * 0.05; p.vz = za + (R() * 2 - 1) * 0.05;
        p.r = p.g = p.b = R() * 0.3 + 0.7; p.size = 0.1 * (R() * R() * 6.0 + 1.0); p.life = Math.trunc(16.0 / (R() * 0.8 + 0.2)) + 2; byAge();
        break;
      }
      case 'happy_villager': case 'composter': case 'egg_crack': case 'mycelium': { // SuspendedTownParticle (HappyVillagerProvider, ComposterFillProvider, EggCrackProvider, and Provider: mycelium's grey specks): specks that hang in the air
        scatter(xa, ya, za); p.vx *= 0.02; p.vy *= 0.02; p.vz *= 0.02; p.friction = 0.99; p.physics = false; p.size *= R() * 0.6 + 0.5;
        p.life = kind === 'composter' ? 3 + Math.floor(R() * 5) : Math.trunc(20.0 / (R() * 0.8 + 0.2)); p.tex = frames[Math.floor(R() * frames.length)];
        if (kind === 'mycelium') { const br = Math.fround(R()) * 0.1 + 0.2; p.r = p.g = p.b = br; }
        break;
      }
      // FallingLeavesParticle (FallingParticle): a leaf that falls for up to fifteen seconds, spinning, swirling about (pale
      // oak, poplars and tinted leaves) or blown away (cherry), gone where it lands or hits a wall
      case 'cherry_leaves': case 'pale_oak_leaves': case 'red_poplar_leaves': case 'orange_poplar_leaves': case 'yellow_poplar_leaves': case 'tinted_leaves': {
        const cherry = kind === 'cherry_leaves', fall = cherry ? 0.25 : 0.07, wind = cherry ? 2.0 : 10.0, scale = cherry ? 1.0 : 2.0, start = cherry ? 0.0 : 0.021, f = Math.fround;
        const rot = f((R() < 0.5 ? -30 : 30) * (Math.PI / 180)), spin = f((R() < 0.5 ? -5 : 5) * (Math.PI / 180));
        p.life = 300; p.gravity = f(f(fall * 1.2) * 0.0025); p.friction = 1; p.vy = -start;
        const size = f(scale * (R() < 0.5 ? 0.05 : 0.075)); p.size = size; p.bw = size / 2; p.bh = size;
        const pr = f(R());
        p.leaf = { wind, swirl: !cherry, flow: cherry, xs: Math.cos(pr * 60 * (Math.PI / 180)) * wind, zs: Math.sin(pr * 60 * (Math.PI / 180)) * wind, period: (1000 + pr * 3000) * (Math.PI / 180), rot, spin };
        p.roll = p.rollO = 0; p.tex = frames[Math.floor(R() * frames.length)];
        if (rgb) { p.r = rgb[0]; p.g = rgb[1]; p.b = rgb[2]; }
        break;
      }
      // FireflyParticle: a speck that wanders in the air for ten to fifteen seconds, glowing and fading in and out (gone in
      // anything but air)
      case 'firefly': {
        scatter(0.5 - R(), R() < 0.5 ? ya : -ya, 0.5 - R()); p.speedUp = true; p.friction = 0.96; p.size *= 0.75 * 1.5; p.bw = 0.15; p.bh = 0.3;
        p.vx *= 0.8; p.vy *= 0.8; p.vz *= 0.8; p.life = 200 + Math.floor(R() * 101); p.a = 0; p.lit = 5;
        break;
      }
      // FreezingParticle (26.4): a flake of a random sprite that drifts down slowly, turning less and less, and lies a second
      // where it lands
      case 'freezing': {
        const f = Math.fround;
        p.vx = f(f(f(R()) * 2 - 1) * 0.01); p.vy = f(f(f(f(R()) * 2 - 1) * 0.01) * 0.25); p.vz = f(f(f(R()) * 2 - 1) * 0.01);
        p.size = f(f(p.size) * 0.80999994); p.tex = frames[Math.floor(R() * frames.length)];
        const base = Math.trunc(32.0 / (R() * 0.8 + 0.2)); p.life = Math.trunc(Math.max(f(base * 0.9), 10));
        p.spinRate = f((f(R()) - 0.5) * 0.1); p.roll = f(p.spinRate * 5); p.rollO = 0; p.landed = false;
        break;
      }
      // FallingDustParticle: dust of the block (its dust colour) that sinks slowly, turning, popping up within its first 32nd
      case 'falling_dust': {
        p.size *= 0.67499995; p.life = Math.max(Math.trunc(Math.trunc(32.0 / (R() * 0.8 + 0.2)) * 0.9), 1); p.grow = 1;
        p.spinRate = (Math.fround(R()) - 0.5) * 0.1; p.roll = p.rollO = Math.fround(R()) * Math.PI * 2;
        if (rgb) { p.r = rgb[0]; p.g = rgb[1]; p.b = rgb[2]; }
        byAge();
        break;
      }
      // BubbleColumnUpParticle: rises in a bubble column, gone out of water; WaterCurrentDownParticle: spirals down in a
      // whirlpool column for one and a half to four and a half seconds
      // (26.4: BubbleColumnUpParticleOptions.popChance, given as the power: the chance it pops where it leaves the water)
      case 'bubble_column_up': {
        p.gravity = -0.125; p.friction = 0.85; p.bw = 0.01; p.bh = 0.02; p.size *= R() * 0.6 + 0.2;
        p.vx = xa * 0.2 + (R() * 2 - 1) * 0.02; p.vy = ya * 0.2 + (R() * 2 - 1) * 0.02; p.vz = za * 0.2 + (R() * 2 - 1) * 0.02;
        p.life = Math.trunc(40.0 / (R() * 0.8 + 0.2)); p.spinRate = power;
        break;
      }
      // BubblePopParticle: four ticks of a popping bubble at the speed given, falling 0.008 a tick, without friction
      case 'bubble_pop': {
        p.vx = xa; p.vy = ya; p.vz = za; p.life = 4; p.gravity = 0.2; p.friction = 1; byAge();
        break;
      }
      // (26.4: WaterCurrentDownParticleOptions.radius, given as the power, how wide it spirals: half a block from a whirlpool)
      case 'current_down': {
        p.life = Math.floor(R() * 60) + 30; p.physics = false; p.vx = 0; p.vy = -0.05; p.vz = 0; p.bw = 0.01; p.bh = 0.02; p.size *= R() * 0.6 + 0.2;
        p.spinRate = 0; p.sx = power;
        break;
      }
      // SuspendedParticle.UnderwaterProvider: a bluish speck that hangs in the water
      case 'underwater': {
        p.y -= 0.125; p.oy = p.y; p.bw = 0.005; p.bh = 0.01; p.size *= R() * 0.6 + 0.2; p.life = Math.trunc(16.0 / (R() * 0.8 + 0.2));
        p.physics = false; p.friction = 1; p.gravity = 0; p.r = 0.4; p.g = 0.4; p.b = 0.7; p.tex = frames[Math.floor(R() * frames.length)];
        break;
      }
      // FlyTowardsPositionParticle.EnchantProvider: a glyph from a bookshelf flies in towards the enchanting table, dipping at
      // the end, brightening as it goes
      case 'enchant': case 'nautilus': {
        p.sx = x; p.sy = y; p.sz = z; p.vx = xa; p.vy = ya; p.vz = za; p.x = p.ox = x + xa; p.y = p.oy = y + ya; p.z = p.oz = z + za;
        p.size = 0.1 * (Math.fround(R()) * 0.5 + 0.2); const br = Math.fround(R()) * 0.6 + 0.4; p.r = 0.9 * br; p.g = 0.9 * br; p.b = br;
        p.physics = false; p.still = true; p.life = Math.trunc(Math.fround(R()) * 10) + 30; p.lit = 6; p.tex = frames[Math.floor(R() * frames.length)];
        break;
      }
      // SulfurBubbleParticle: a bubble rising out of potent sulfur through its water up to three blocks, swelling, wiggling
      case 'sulfur_bubbles': {
        p.gravity = -0.04; p.friction = 0.85; p.bw = 0.01; p.bh = 0.02; p.life = 0x7fffffff;
        p.vx = xa * 0.2 + (R() * 2 - 1) * 0.02; p.vz = ya * 0.2 + (R() * 2 - 1) * 0.02;
        const s0 = 0.02 + 0.02 * Math.fround(R()); p.size = s0; p.bubble = [y, y + 3, s0, y];
        break;
      }
      case 'heart': case 'angry_villager': { // HeartParticle
        if (kind === 'angry_villager') { p.y += 0.5; p.oy = p.y; }
        scatter(0, 0, 0); p.speedUp = true; p.friction = 0.86; p.vx *= 0.01; p.vy *= 0.01; p.vz *= 0.01; p.vy += 0.1; p.size *= 1.5; p.life = 16; p.physics = false; p.grow = 1;
        p.tex = frames[Math.floor(R() * frames.length)];
        break;
      }
      case 'end_rod': { // EndRodParticle (a SimpleAnimatedParticle): drifts as sent, sinking a little, through anything, bright, fading to cream
        p.vx = xa; p.vy = ya; p.vz = za; p.gravity = 0.0125; p.friction = 0.91; p.physics = false; p.size *= 0.75; p.life = 60 + Math.floor(R() * 12); p.lit = 1;
        p.fade = [0xf2 / 255, 0xde / 255, 0xc9 / 255]; byAge();
        break;
      }
      case 'crit': case 'enchanted_hit': case 'damage_indicator': { // CritParticle and its providers
        scatter(0, 0, 0); p.friction = 0.7; p.gravity = 0.5; p.vx *= 0.1; p.vy *= 0.1; p.vz *= 0.1;
        p.vx += xa * 0.4; p.vy += (kind === 'damage_indicator' ? ya + 1.0 : ya) * 0.4; p.vz += za * 0.4;
        p.r = p.g = p.b = R() * 0.3 + 0.6; p.size *= 0.75; p.life = Math.max(Math.trunc(6.0 / (R() * 0.8 + 0.6)), 1); p.physics = false; p.grow = 1;
        p.tex = frames[Math.floor(R() * frames.length)];
        this.tickSprite(p);
        if (kind === 'damage_indicator') p.life = 20; else if (kind === 'enchanted_hit') { p.r *= 0.3; p.g *= 0.8; }
        break;
      }
      case 'sweep_attack': { // AttackSweepParticle: the arc of a sword sweep, for four ticks
        p.life = 4; p.r = p.g = p.b = R() * 0.6 + 0.4; p.size = 1.0 - xa * 0.5; p.lit = 1; p.still = true; byAge();
        break;
      }
      case 'bubble': { // BubbleParticle: rises through water and is gone when it leaves it
        p.size *= R() * 0.6 + 0.2; p.vx = xa * 0.2 + (R() * 2 - 1) * 0.02; p.vy = ya * 0.2 + (R() * 2 - 1) * 0.02; p.vz = za * 0.2 + (R() * 2 - 1) * 0.02;
        p.life = Math.trunc(8.0 / (R() * 0.8 + 0.2)); p.gravity = -0.05; p.friction = 0.85;
        break;
      }
      case 'gust': case 'small_gust': { // GustParticle (SmallProvider: scaled to 0.15): a whirl of wind, at full light, by age
        p.life = 12 + Math.floor(R() * 4); p.size = kind === 'small_gust' ? 0.15 : 1; p.lit = 1; p.still = true; byAge();
        break;
      }
      case 'explosion': { // HugeExplosionParticle: xa is how far the emitter is through its life
        p.life = 6 + Math.floor(R() * 4); p.r = p.g = p.b = R() * 0.6 + 0.4; p.size = 2.0 * (1.0 - xa * 0.5); p.lit = 1; p.still = true; byAge();
        break;
      }
      case 'smoke': case 'large_smoke': case 'white_smoke': { // SmokeParticle / LargeSmokeParticle / WhiteSmokeParticle (BaseAshSmokeParticle)
        const scale = kind === 'large_smoke' ? 2.5 : 1;
        scatter(0, 0, 0); p.friction = 0.96; p.gravity = -0.1; p.speedUp = true; p.vx = p.vx * 0.1 + xa; p.vy = p.vy * 0.1 + ya; p.vz = p.vz * 0.1 + za;
        p.r = p.g = p.b = R() * 0.3; p.size *= 0.75 * scale; p.life = Math.max(Math.trunc((8 / (R() * 0.8 + 0.2)) * scale), 1); p.grow = 1; byAge();
        if (kind === 'white_smoke') { p.r = 0.7294118; p.g = 0.69411767; p.b = 0.7607843; }
        break;
      }
      case 'campfire_cosy_smoke': case 'campfire_signal_smoke': { // CampfireSmokeParticle: a big slow puff, a picture picked at random
        const signal = kind === 'campfire_signal_smoke';
        p.size *= 3; p.bw = 0.125; p.bh = 0.25; p.life = Math.floor(R() * 50) + (signal ? 280 : 80); p.gravity = 3.0e-6;
        p.vx = xa; p.vy = ya + R() / 500; p.vz = za; p.tex = frames[Math.floor(R() * frames.length)]; p.a = signal ? 0.95 : 0.9;
        break;
      }
      case 'cloud': case 'sneeze': { // PlayerCloudParticle: a puff that hangs, then fades (SneezeProvider: green and see-through)
        scatter(0, 0, 0); p.friction = 0.96; p.vx = p.vx * 0.1 + xa; p.vy = p.vy * 0.1 + ya; p.vz = p.vz * 0.1 + za;
        p.r = p.g = p.b = 1 - R() * 0.3; p.size *= 1.875; p.life = Math.max(Math.trunc(Math.trunc(8 / (R() * 0.8 + 0.3)) * 2.5), 1); p.grow = 1; p.physics = false; byAge();
        if (kind === 'sneeze') { p.r = 0.22; p.g = 1; p.b = 0.53; p.a = 0.4; }
        break;
      }
      case 'ash': case 'white_ash': { // AshParticle and WhiteAshParticle (BaseAshSmokeParticle): flakes that sink in the Nether's air
        let ax = 0, ay = 0, az = 0;
        if (kind === 'white_ash') { ax = R() * -1.9 * R() * 0.1; ay = R() * -0.5 * R() * 0.1 * 5.0; az = R() * -1.9 * R() * 0.1; }
        scatter(0, 0, 0); p.friction = 0.96; p.speedUp = true; p.vx = p.vx * 0.1 + ax; p.vy = p.vy * -0.1 + ay; p.vz = p.vz * 0.1 + az;
        p.gravity = kind === 'ash' ? 0.1 : 0.0125; p.r = p.g = p.b = kind === 'ash' ? R() * 0.5 : 0;
        if (kind === 'white_ash') { p.r = 0xba / 255; p.g = 0xb1 / 255; p.b = 0xc2 / 255; }
        p.size *= 0.75; p.life = Math.max(Math.trunc(20 / (R() * 0.8 + 0.2)), 1); p.grow = 1; p.physics = false; byAge();
        break;
      }
      case 'crimson_spore': case 'warped_spore': { // SuspendedParticle (CrimsonSporeProvider, WarpedSporeProvider): specks that drift
        const gauss = () => { let u = 0; while (u === 0) u = R(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * R()); };
        const crimson = kind === 'crimson_spore';
        scatter(crimson ? gauss() * 1.0e-6 : 0, crimson ? gauss() * 1.0e-4 : R() * -1.9 * R() * 0.1, crimson ? gauss() * 1.0e-6 : 0);
        p.y -= 0.125; p.oy = p.y; p.size *= R() * 0.6 + 0.6; p.life = Math.trunc(16 / (R() * 0.8 + 0.2)); p.physics = false; p.friction = 1; p.gravity = 0;
        if (crimson) { p.r = 0.9; p.g = 0.4; p.b = 0.5; } else { p.r = 0.1; p.g = 0.1; p.b = 0.3; }
        p.tex = frames[Math.floor(R() * frames.length)];
        break;
      }
      case 'flame': case 'soul_fire_flame': case 'copper_fire_flame': case 'small_flame': { // FlameParticle (RisingParticle)
        scatter(xa, ya, za); p.friction = 0.96; p.vx = p.vx * 0.01 + xa; p.vy = p.vy * 0.01 + ya; p.vz = p.vz * 0.01 + za;
        p.x += (R() - R()) * 0.05; p.y += (R() - R()) * 0.05; p.z += (R() - R()) * 0.05; p.ox = p.x; p.oy = p.y; p.oz = p.z;
        p.life = Math.trunc(8.0 / (R() * 0.8 + 0.2)) + 4; p.physics = false; p.grow = 2; p.lit = 3;
        if (kind === 'small_flame') p.size *= 0.5;
        break;
      }
      case 'dust': { // DustParticle with a colour, and its scale as the power (DustParticleBase: the size and the life scaled by it)
        scatter(xa, ya, za); p.friction = 0.96; p.speedUp = true; p.vx *= 0.1; p.vy *= 0.1; p.vz *= 0.1; p.size *= 0.75 * power;
        p.life = Math.max(Math.trunc(Math.trunc(8.0 / (R() * 0.8 + 0.2)) * power), 1); p.grow = 1; byAge();
        const base = R() * 0.4 + 0.6, c = rgb ?? [1, 1, 1];
        p.r = (R() * 0.2 + 0.8) * c[0] * base; p.g = (R() * 0.2 + 0.8) * c[1] * base; p.b = (R() * 0.2 + 0.8) * c[2] * base;
        break;
      }
      case 'note': { // NoteParticle: xa is the note as a colour (0 to 1)
        scatter(0, 0, 0); p.friction = 0.66; p.speedUp = true; p.vx *= 0.01; p.vy = p.vy * 0.01 + 0.2; p.vz *= 0.01; p.size *= 1.5; p.life = 6; p.grow = 1; p.physics = false;
        const TAU = Math.PI * 2; p.r = Math.max(0, Math.sin(xa * TAU) * 0.65 + 0.35); p.g = Math.max(0, Math.sin((xa + 1 / 3) * TAU) * 0.65 + 0.35); p.b = Math.max(0, Math.sin((xa + 2 / 3) * TAU) * 0.65 + 0.35);
        break;
      }
      case 'fishing': { // WakeParticle: the wake of a fish on its way to the bobber, drifting as sent and cycling its four pictures
        R(); R(); p.vx = xa; p.vy = ya; p.vz = za; p.gravity = 0; p.friction = 0.98; p.bw = 0.005; p.bh = 0.01;
        p.life = Math.trunc(8.0 / (R() * 0.8 + 0.2)); p.tex = frames[0];
        break;
      }
      case 'rain': case 'splash': { // WaterDropParticle: a splash that hops up and falls back, one of four pictures at random
        scatter(0, 0, 0); p.vx *= 0.3; p.vy = R() * 0.2 + 0.1; p.vz *= 0.3; p.gravity = 1.5; p.life = Math.trunc(8.0 / (R() * 0.8 + 0.2)); p.tex = frames[Math.floor(R() * frames.length)];
        p.bw = 0.005; p.bh = 0.01;
        // SplashParticle: lighter, and thrown sideways when told so
        if (kind === 'splash') { p.gravity = 1; if (ya === 0 && (xa !== 0 || za !== 0)) { p.vx = xa; p.vy = 0.1; p.vz = za; } }
        break;
      }
      case 'portal': case 'reverse_portal': { // PortalParticle: drifts in from an offset and fades in light
        p.vx = xa; p.vy = ya; p.vz = za; p.sx = x; p.sy = y; p.sz = z; p.size = 0.1 * (R() * 0.2 + 0.5);
        const c = R() * 0.6 + 0.4; p.r = c * 0.9; p.g = c * 0.3; p.b = c; p.life = Math.trunc(Math.random() * 10) + 40; p.physics = false; p.still = true; p.grow = 4; p.lit = 4;
        p.tex = frames[Math.floor(R() * frames.length)];
        break;
      }
      // TrialSpawnerDetectionParticle: a flame of the spawner's colour that rises and grows at once, lit by itself
      case 'trial_spawner_detection': case 'trial_spawner_detection_ominous': {
        scatter(0, 0, 0); p.vx = xa; p.vy = p.vy * 0.9 + ya; p.vz = za;
        p.friction = 0.96; p.gravity = -0.1; p.speedUp = true; p.size *= 0.75 * 1.5;
        p.life = Math.max(Math.trunc((8.0 / Math.fround(Math.fround(R()) * 0.5 + 0.5)) * 1.5), 1); p.grow = 1; p.lit = 2; byAge();
        break;
      }
      // FlyTowardsPositionParticle.VaultConnectionProvider: from the offset given back towards where it was put, dipping at
      // the end, fading in after a quarter of its life, at full light
      case 'vault_connection': {
        p.sx = x; p.sy = y; p.sz = z; p.vx = xa; p.vy = ya; p.vz = za; p.x = p.ox = x + xa; p.y = p.oy = y + ya; p.z = p.oz = z + za;
        p.size = 0.1 * (R() * 0.5 + 0.2) * 1.5; const br = R() * 0.6 + 0.4; p.r = 0.9 * br; p.g = 0.9 * br; p.b = br;
        p.physics = false; p.still = true; p.life = Math.trunc(R() * 10) + 30; p.lit = 2; p.a = 0; p.tex = frames[Math.floor(R() * frames.length)];
        break;
      }
      // FlyStraightTowardsParticle.OminousSpawnProvider: straight from the offset in to where it was put, its colour going
      // from blue to white, three to five times the size, at full light
      case 'ominous_spawning': {
        p.sx = x; p.sy = y; p.sz = z; p.vx = xa; p.vy = ya; p.vz = za; p.x = p.ox = x + xa; p.y = p.oy = y + ya; p.z = p.oz = z + za;
        p.size = 0.1 * (R() * 0.5 + 0.2) * (3 + R() * 2); p.physics = false; p.still = true; p.life = Math.trunc(R() * 5) + 25; p.lit = 2;
        p.r = 0x45 / 255; p.g = 0xae / 255; p.b = 0xfe / 255; p.tex = frames[Math.floor(R() * frames.length)];
        break;
      }
      case 'entity_effect': case 'effect': case 'instant_effect': case 'witch': case 'trial_omen': case 'raid_omen': case 'infested': { // SpellParticle: drifts up and fades through its pictures
        scatter(0.5 - R(), ya, 0.5 - R()); p.vy *= 0.2;
        if (xa === 0 && za === 0) { p.vx *= 0.1; p.vz *= 0.1; }
        p.friction = 0.96; p.gravity = -0.1; p.speedUp = true; p.size *= 0.75; p.life = Math.trunc(8.0 / (R() * 0.8 + 0.2)); p.physics = false;
        if (rgb) { p.r = rgb[0]; p.g = rgb[1]; p.b = rgb[2]; }
        else if (kind === 'witch') { const c = R() * 0.5 + 0.35; p.r = 1 * c; p.g = 0 * c; p.b = 1 * c; }
        // Particle.setPower (SpellParticleOption's power: how far a splash flings it)
        if (power !== 1) { p.vx *= power; p.vy = (p.vy - 0.1) * power + 0.1; p.vz *= power; }
        // setSpriteFromAge: the first of the set (the largest swirl)
        p.tex = frames[0];
        break;
      }
      case 'dragon_breath': { // DragonBreathParticle: purple puffs that drift without gravity, slowing sideways (PowerParticleOption)
        p.friction = 0.96; p.vx = xa; p.vy = ya; p.vz = za;
        p.r = R() * (0.8745098 - 0.7176471) + 0.7176471; p.g = 0; p.b = R() * (0.9764706 - 0.8235294) + 0.8235294;
        p.size *= 0.75; p.life = Math.trunc(20.0 / (R() * 0.8 + 0.2)); p.physics = false; p.grow = 1; p.speedUp = true;
        // Particle.setPower
        if (power !== 1) { p.vx *= power; p.vy = (p.vy - 0.1) * power + 0.1; p.vz *= power; }
        byAge();
        break;
      }
      case 'squid_ink': case 'glow_squid_ink': // SquidInkParticle: a glowing blob of ink that slows, sinks in the air and fades
        p.friction = 0.92; p.size = 0.5; p.physics = false; p.lit = 1; p.vx = xa; p.vy = ya; p.vz = za;
        if (kind === 'squid_ink') { p.r = p.g = p.b = 0; } else { p.r = 0.2; p.g = 0.8; p.b = 0.6; }
        p.life = Math.trunc((0.5 * 12) / (R() * 0.8 + 0.2)); p.tex = frames[0];
        break;
      case 'glow': // GlowParticle.GlowSquidProvider: a speck of light that drifts off and brightens
        scatter(0.5 - R(), ya, 0.5 - R()); p.friction = 0.96; p.speedUp = true; p.size *= 0.75; p.physics = false; p.lit = 3;
        if (R() < 0.5) { p.r = 0.6; p.g = 1; p.b = 0.8; } else { p.r = 0.08; p.g = 0.4; p.b = 0.4; }
        p.vy *= 0.2; if (xa === 0 && za === 0) { p.vx *= 0.1; p.vz *= 0.1; }
        p.life = Math.trunc(8 / (R() * 0.8 + 0.2));
        break;
      case 'totem_of_undying': // TotemParticle (a SimpleAnimatedParticle): green and gold sparks that burst out, slow and fall
        p.vx = xa; p.vy = ya; p.vz = za; p.gravity = 1.25; p.friction = 0.6; p.size *= 0.75; p.life = 60 + Math.floor(R() * 12); p.lit = 1;
        if (Math.floor(R() * 4) === 0) { p.r = 0.6 + R() * 0.2; p.g = 0.6 + R() * 0.3; p.b = R() * 0.2; } else { p.r = 0.1 + R() * 0.2; p.g = 0.4 + R() * 0.3; p.b = R() * 0.2; }
        byAge();
        break;
      case 'snowflake': // SnowflakeParticle: a flake thrown up out of powder snow that falls back, slowing
        p.gravity = 0.225; p.friction = 1; p.vx = xa + (R() * 2 - 1) * 0.05; p.vy = ya + (R() * 2 - 1) * 0.05; p.vz = za + (R() * 2 - 1) * 0.05;
        p.size = 0.1 * (R() * R() + 1); p.life = Math.trunc(16 / (R() * 0.8 + 0.2)) + 2; p.r = 0.923; p.g = 0.964; p.b = 0.999; byAge();
        break;
      case 'wax_on': case 'wax_off': case 'scrape': // GlowParticle.WaxOnProvider, WaxOffProvider and ScrapeProvider: specks that drift off a block and brighten
        p.friction = 0.96; p.speedUp = true; p.size *= 0.75; p.physics = false; p.lit = 3;
        if (kind === 'wax_on') { p.r = 0.91; p.g = 0.55; p.b = 0.08; } else if (kind === 'wax_off') { p.r = 1; p.g = 0.9; p.b = 1; }
        else if (R() < 0.5) { p.r = 0.29; p.g = 0.58; p.b = 0.51; } else { p.r = 0.43; p.g = 0.77; p.b = 0.62; }
        p.vx = kind === 'scrape' ? xa * 0.01 : (xa * 0.01) / 2; p.vy = ya * 0.01; p.vz = kind === 'scrape' ? za * 0.01 : (za * 0.01) / 2;
        p.life = Math.floor(R() * 30) + 10;
        break;
      case 'electric_spark': // GlowParticle.ElectricSparkProvider: a quick white spark that glows as it goes
        p.friction = 0.96; p.speedUp = true; p.size *= 0.75; p.physics = false; p.lit = 3; p.r = 1; p.g = 0.9; p.b = 1;
        p.vx = xa * 0.25; p.vy = ya * 0.25; p.vz = za * 0.25; p.life = Math.floor(R() * 2) + 2;
        break;
      // DripParticle: a drop hangs under a block (DripHangParticle), falls (FallAndLandParticle) and splashes or spreads
      // where it lands; the gravity of these is a step of velocity a tick (0.06), hanging a fiftieth of it
      // (the drops of pointed dripstone are the same, but say so where they land: DripstoneFallAndLandParticle)
      case 'dripping_water': case 'dripping_lava': case 'dripping_dripstone_water': case 'dripping_dripstone_lava':
        p.bw = 0.005; p.bh = 0.01; p.life = 40; p.gravity = 0.03; p.friction = 0.98 * 0.02;
        if (kind.endsWith('water')) { p.r = 0.2; p.g = 0.3; p.b = 1; }
        break;
      case 'falling_water': case 'falling_lava': case 'landing_lava': case 'falling_dripstone_water': case 'falling_dripstone_lava':
        p.bw = 0.005; p.bh = 0.01; p.gravity = 1.5; p.life = Math.trunc((kind === 'landing_lava' ? 16 : 64) / (R() * 0.8 + 0.2));
        if (kind.endsWith('water')) { p.r = 0.2; p.g = 0.3; p.b = 1; } else { p.r = 1; p.g = 0.2857143; p.b = 0.083333336; }
        break;
      // DripParticle.HoneyHangProvider, HoneyFallProvider (HoneyFallAndLandParticle), HoneyLandProvider and NectarFallProvider
      case 'dripping_honey':
        p.bw = 0.005; p.bh = 0.01; p.life = 100; p.gravity = 0.0003; p.friction = 0.98 * 0.02; p.r = 0.622; p.g = 0.508; p.b = 0.082;
        break;
      case 'falling_honey':
        p.bw = 0.005; p.bh = 0.01; p.gravity = 0.25; p.life = Math.trunc(64 / (R() * 0.8 + 0.2)); p.r = 0.582; p.g = 0.448; p.b = 0.082;
        break;
      case 'landing_honey':
        p.bw = 0.005; p.bh = 0.01; p.gravity = 1.5; p.life = Math.trunc(128 / (R() * 0.8 + 0.2)); p.r = 0.522; p.g = 0.408; p.b = 0.082;
        break;
      // DripParticle.ObsidianTearHangProvider, ObsidianTearFallProvider and ObsidianTearLandProvider: purple drops of crying
      // obsidian that glow, hang for five seconds, fall and spread where they land
      case 'dripping_obsidian_tear':
        p.bw = 0.005; p.bh = 0.01; p.life = 100; p.gravity = 0.0003; p.friction = 0.98 * 0.02; p.r = 0.51171875; p.g = 0.03125; p.b = 0.890625; p.lit = 2;
        break;
      case 'falling_obsidian_tear':
        p.bw = 0.005; p.bh = 0.01; p.gravity = 0.25; p.life = Math.trunc(64 / (R() * 0.8 + 0.2)); p.r = 0.51171875; p.g = 0.03125; p.b = 0.890625; p.lit = 2;
        break;
      case 'landing_obsidian_tear':
        p.bw = 0.005; p.bh = 0.01; p.gravity = 1.5; p.life = Math.trunc(28 / (R() * 0.8 + 0.2)); p.r = 0.51171875; p.g = 0.03125; p.b = 0.890625; p.lit = 2;
        break;
      // DripParticle.SporeBlossomFallProvider: a green speck that sinks slowly and is gone where it lands
      case 'falling_spore_blossom':
        p.bw = 0.005; p.bh = 0.01; p.gravity = 0.125; p.life = Math.trunc(64 / (Math.fround(R()) * 0.8 + 0.1)); p.r = 0.32; p.g = 0.5; p.b = 0.22;
        break;
      // SuspendedParticle.SporeBlossomAirProvider: a speck that hangs in the air for half a minute or so, drifting
      case 'spore_blossom_air':
        scatter(0, -0.8, 0); p.y -= 0.125; p.oy = p.y; p.size *= R() * 0.6 + 0.6; p.life = 500 + Math.floor(R() * 501);
        p.physics = false; p.friction = 1; p.gravity = 0.01; p.r = 0.32; p.g = 0.5; p.b = 0.22; p.tex = frames[Math.floor(R() * frames.length)];
        break;
      case 'falling_nectar':
        p.bw = 0.005; p.bh = 0.01; p.gravity = 0.175; p.life = Math.trunc(16 / (R() * 0.8 + 0.2)); p.r = 0.92; p.g = 0.782; p.b = 0.72;
        break;
      // SculkChargeParticle and SculkChargePopParticle: a speck of sculk's charge, moving exactly as sent, at full block
      // light; the charge carries its roll (`power`)
      case 'sculk_charge': case 'sculk_charge_pop': {
        scatter(xa, ya, za); p.friction = 0.96; p.physics = false; p.lit = 2; p.a = 1; p.vx = xa; p.vy = ya; p.vz = za;
        if (kind === 'sculk_charge') { p.size *= 1.5; p.roll = power; p.life = Math.floor(R() * 12) + 8; } else p.life = Math.floor(R() * 4) + 6;
        byAge();
        break;
      }
      // EmissiveRisingParticle (soul, and sculk_soul at full block light): rises from where it was put, a picture by age
      case 'soul': case 'sculk_soul': {
        scatter(xa, ya, za); p.friction = 0.96; p.vx = p.vx * 0.01 + xa; p.vy = p.vy * 0.01 + ya; p.vz = p.vz * 0.01 + za;
        p.x += (Math.fround(R()) - Math.fround(R())) * 0.05; p.y += (Math.fround(R()) - Math.fround(R())) * 0.05; p.z += (Math.fround(R()) - Math.fround(R())) * 0.05; p.ox = p.x; p.oy = p.y; p.oz = p.z;
        p.life = Math.trunc(8.0 / (Math.fround(R()) * 0.8 + 0.2)) + 4; p.size *= 1.5; p.a = 1; if (kind === 'sculk_soul') p.lit = 2; byAge();
        break;
      }
      // DustColorTransitionParticle (DustParticleBase): dust that goes from one colour to another over its life; `rgb` is the
      // two colours, then the scale
      case 'dust_color_transition': {
        const c = rgb ?? [1, 1, 1, 1, 1, 1], scale = rgb?.[6] ?? 1;
        scatter(xa, ya, za); p.friction = 0.96; p.speedUp = true; p.vx *= 0.1; p.vy *= 0.1; p.vz *= 0.1; p.size *= 0.75 * scale;
        p.life = Math.max(Math.trunc(Math.trunc(8.0 / (R() * 0.8 + 0.2)) * scale), 1); p.grow = 1; byAge();
        const base = Math.fround(R()) * 0.4 + 0.6, ch = (v: number) => (Math.fround(R()) * 0.2 + 0.8) * v * base;
        p.from = [ch(c[0]), ch(c[1]), ch(c[2])]; p.r = ch(c[3]); p.g = ch(c[4]); p.b = ch(c[5]);
        break;
      }
      // ShriekParticle: a ring that rises from a shrieker after its delay (`power`), growing and fading, at full block light
      case 'shriek': {
        p.size = 0.85; p.delay = power; p.life = 30; p.gravity = 0; p.vx = 0; p.vy = 0.1; p.vz = 0; p.lit = 2; p.a = 1; p.tex = frames[Math.floor(R() * frames.length)];
        break;
      }
      // SonicBoomParticle (HugeExplosionParticle): the rings of a warden's sonic boom, sixteen pictures over sixteen ticks
      case 'sonic_boom': {
        p.life = 16; p.r = p.g = p.b = Math.fround(R()) * 0.6 + 0.4; p.size = 1.5; p.lit = 1; p.still = true; byAge();
        break;
      }
      case 'lava': { // LavaParticle
        scatter(0, 0, 0); p.gravity = 0.75; p.friction = 0.999; p.vx *= 0.8; p.vz *= 0.8; p.vy = R() * 0.4 + 0.05; p.size *= R() * 2.0 + 0.2; p.life = Math.trunc(16.0 / (R() * 0.8 + 0.2)); p.grow = 3; p.lit = 2;
        break;
      }
      default: scatter(xa, ya, za);
    }
    this.sprites.push(p);
  }
  /** Particle.tick with the extras of the individual particle classes; false when the particle is gone */
  private tickSprite(p: Sprite): boolean {
    // ShriekParticle.tick: nothing at all until its delay is over
    if (p.delay !== undefined && p.delay > 0) { p.delay--; return true; }
    p.ox = p.x; p.oy = p.y; p.oz = p.z;
    // CoolingDripHangParticle: hot lava cools from white to red while it hangs
    if (p.kind === 'dripping_lava' || p.kind === 'dripping_dripstone_lava') { const left = p.life - p.age; p.r = 1; p.g = 16 / (40 - left + 16); p.b = 4 / (40 - left + 8); }
    if (p.age++ >= p.life) {
      // a hanging drop lets go
      if (p.kind === 'dripping_water' || p.kind === 'dripping_lava') this.spawn(p.kind === 'dripping_water' ? 'falling_water' : 'falling_lava', p.x, p.y, p.z);
      if (p.kind === 'dripping_dripstone_water' || p.kind === 'dripping_dripstone_lava') this.spawn(p.kind.replace('dripping', 'falling'), p.x, p.y, p.z);
      if (p.kind === 'dripping_honey') this.spawn('falling_honey', p.x, p.y, p.z);
      if (p.kind === 'dripping_obsidian_tear') this.spawn('falling_obsidian_tear', p.x, p.y, p.z);
      return false;
    }
    // FallingParticle.tick: the leaf's own fall: blown along its flow and round its swirl more and more as it ages, spinning
    // faster; gone where it lands, or once it stops sideways against something
    if (p.leaf) {
      const L = p.leaf, rel = Math.min(Math.fround(p.age / 300), 1); let xa = 0, za = 0;
      if (L.flow) { xa += L.xs * Math.pow(rel, 1.25); za += L.zs * Math.pow(rel, 1.25); }
      if (L.swirl) { xa += rel * Math.cos(rel * L.period) * L.wind; za += rel * Math.sin(rel * L.period) * L.wind; }
      p.vx += xa * 0.0025; p.vz += za * 0.0025; p.vy -= p.gravity;
      L.rot = Math.fround(L.rot + L.spin / 20); p.rollO = p.roll; p.roll = Math.fround((p.roll ?? 0) + L.rot / 20);
      const m = this.collide(p, p.vx, p.vy, p.vz, p.bw, p.bh);
      p.x += m[0]; p.y += m[1]; p.z += m[2];
      p.onGround = m[1] !== p.vy && p.vy < 0;
      if (m[0] !== p.vx) p.vx = 0; if (m[2] !== p.vz) p.vz = 0;
      if (p.onGround || (p.age > 1 && (p.vx === 0 || p.vz === 0))) return false;
      return true;
    }
    // FreezingParticle.tick: it turns ever more slowly; once on the ground it stays a second more
    if (p.kind === 'freezing') {
      p.rollO = p.roll; p.roll = Math.fround((p.roll ?? 0) + Math.fround(Math.fround(Math.PI * (p.spinRate ?? 0)) * 2) * Math.fround(Math.exp(Math.fround(p.age / -8))));
      if (p.onGround && !p.landed) { p.life = p.age + 20; p.landed = true; }
      const m = this.collide(p, p.vx, p.vy, p.vz, p.bw, p.bh);
      p.x += m[0]; p.y += m[1]; p.z += m[2];
      p.onGround = m[1] !== p.vy && p.vy < 0;
      if (m[0] !== p.vx) p.vx = 0; if (m[2] !== p.vz) p.vz = 0;
      p.vy = Math.max(Math.fround(p.vy - 0.003), -0.14);
      return true;
    }
    // FallingDustParticle.tick: it turns (not once it lies on the ground), sinks a little faster each tick to a limit
    if (p.kind === 'falling_dust') {
      p.tex = p.frames[Math.trunc((p.age * (p.frames.length - 1)) / p.life)] ?? p.frames[p.frames.length - 1];
      p.rollO = p.roll; p.roll = Math.fround((p.roll ?? 0) + Math.PI * (p.spinRate ?? 0) * 2);
      if (p.onGround) p.rollO = p.roll = 0;
      const m = this.collide(p, p.vx, p.vy, p.vz, p.bw, p.bh);
      p.x += m[0]; p.y += m[1]; p.z += m[2];
      p.onGround = m[1] !== p.vy && p.vy < 0;
      if (m[0] !== p.vx) p.vx = 0; if (m[2] !== p.vz) p.vz = 0;
      p.vy = Math.max(p.vy - 0.003, -0.14);
      return true;
    }
    // WaterCurrentDownParticle.tick: round and round as it sinks, gone out of the water
    if (p.kind === 'current_down') {
      const a = p.spinRate ?? 0;
      const r = p.sx ?? 0.5; p.vx = (p.vx + r * Math.cos(a)) * 0.07; p.vz = (p.vz + r * Math.sin(a)) * 0.07;
      p.x += p.vx; p.y += p.vy; p.z += p.vz;
      if ((this.info.fluid[this.level.getState(Math.floor(p.x), Math.floor(p.y), Math.floor(p.z))] & 3) !== 1) return false;
      p.spinRate = Math.fround(a + 0.08);
      return true;
    }
    // VibrationSignalParticle.tick: towards the listener by the share of the ticks left, turned along the way
    if (p.kind === 'vibration') {
      const d = p.tgt?.(), left = p.life - p.age; if (!d || left <= 0) return false;
      const a = 1 / left; p.x += a * (d[0] - p.x); p.y += a * (d[1] - p.y); p.z += a * (d[2] - p.z);
      const dx = p.x - d[0], dy = p.y - d[1], dz = p.z - d[2];
      p.rotO = p.rot; p.rot = Math.atan2(dx, dz); p.tiltO = p.tilt; p.tilt = Math.atan2(dy, Math.sqrt(dx * dx + dz * dz));
      return true;
    }
    // FlyTowardsPositionParticle.tick: back towards where it started, falling away at the end; its alpha (LifetimeAlpha from
    // nothing to 0.6 over the last three quarters of its life); FlyStraightTowardsParticle.tick: straight in, blue to white
    if (p.kind === 'vault_connection' || p.kind === 'ominous_spawning' || p.kind === 'enchant' || p.kind === 'nautilus') {
      const t = Math.fround(p.age / p.life), pos = 1 - t;
      if (p.kind !== 'ominous_spawning') {
        let pp = 1 - pos; pp *= pp; pp *= pp;
        p.x = p.sx! + p.vx * pos; p.y = p.sy! + p.vy * pos - pp * 1.2; p.z = p.sz! + p.vz * pos;
        if (p.kind === 'vault_connection') p.a = 0.6 * Math.min(Math.max((t - 0.25) / 0.75, 0), 1);
      } else {
        p.x = p.sx! + p.vx * pos; p.y = p.sy! + p.vy * pos; p.z = p.sz! + p.vz * pos;
        // ARGB.srgbLerp from 0xff45aefe to white
        const lin = (c: number) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }, srgb = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
        const mix = (c: number) => srgb(lin(c) + (1 - lin(c)) * t);
        p.r = mix(0x45); p.g = mix(0xae); p.b = mix(0xfe);
      }
      return true;
    }
    // TrailParticle.tick: to its point by the share of the ticks left
    if (p.kind === 'trail') {
      const d = p.tgt!(), left = p.life - p.age; if (!d || left <= 0) return false;
      const a = 1 / left; p.x += a * (d[0] - p.x); p.y += a * (d[1] - p.y); p.z += a * (d[2] - p.z);
      return true;
    }
    // CampfireSmokeParticle.tick: it wanders a little sideways, sinks by a hair and fades over its last three seconds
    if (p.kind === 'campfire_cosy_smoke' || p.kind === 'campfire_signal_smoke') {
      if ((p.a ?? 1) <= 0) return false;
      const R = Math.random;
      p.vx += (R() / 5000) * (R() < 0.5 ? 1 : -1); p.vz += (R() / 5000) * (R() < 0.5 ? 1 : -1); p.vy -= p.gravity;
      if (!p.stopped) {
        const m = this.collide(p, p.vx, p.vy, p.vz, p.bw, p.bh);
        p.x += m[0]; p.y += m[1]; p.z += m[2];
        if (Math.abs(p.vy) >= 1.0e-5 && Math.abs(m[1]) < 1.0e-5) p.stopped = true;
        if (m[0] !== p.vx) p.vx = 0; if (m[2] !== p.vz) p.vz = 0;
      }
      if (p.age >= p.life - 60 && (p.a ?? 1) > 0.01) p.a = (p.a ?? 1) - 0.015;
      return true;
    }
    if (!p.still) {
      p.vy -= 0.04 * p.gravity;
      if (!p.physics) { p.x += p.vx; p.y += p.vy; p.z += p.vz; }
      else if (!p.stopped) {
        const m = this.collide(p, p.vx, p.vy, p.vz, p.bw, p.bh);
        p.x += m[0]; p.y += m[1]; p.z += m[2];
        if (Math.abs(p.vy) >= 1.0e-5 && Math.abs(m[1]) < 1.0e-5) p.stopped = true;
        p.onGround = m[1] !== p.vy && p.vy < 0;
        if (m[0] !== p.vx) p.vx = 0;
        if (m[2] !== p.vz) p.vz = 0;
      }
      if (p.speedUp && p.y === p.oy) { p.vx *= 1.1; p.vz *= 1.1; }
      // (DragonBreathParticle.tick: the friction is only sideways)
      p.vx *= p.friction; if (p.kind !== 'dragon_breath') p.vy *= p.friction; p.vz *= p.friction;
      if (p.onGround) { p.vx *= 0.7; p.vz *= 0.7; }
    }
    const k = p.kind;
    // GeyserPlumeParticle.tick: done once it falls back, passes its top or is stopped (five ticks more, standing still); its
    // pull grows with the cube of the height it has risen, it spreads sideways and swells with it
    if (p.plume) {
      const P = p.plume, f = Math.fround;
      if (!P[7] && (p.vy < 0 || p.y > P[1] || p.y === p.oy)) { p.life = Math.min(p.life, p.age + 5); p.friction = 0; P[7] = 1; }
      const lin = Math.min(Math.max((p.y - P[0]) / (P[1] - P[0]), 0), 1), cube = Math.pow(lin, 3);
      p.gravity = f(P[2] * f(cube) * f(0.12)); p.vx = lin * P[3]; p.vz = lin * P[4];
      p.size = P[5] + f(lin * (P[6] - P[5]));
      p.tex = p.frames[Math.trunc((p.age * (p.frames.length - 1)) / p.life)] ?? p.frames[p.frames.length - 1];
      return true;
    }
    // NoxiousGasParticle.tick: from half its life it fades
    if (k === 'noxious_gas') {
      const half = p.life / 2; if (p.age > half) p.a = (p.life - (p.age - half)) / p.life;
      p.tex = p.frames[Math.trunc((p.age * (p.frames.length - 1)) / p.life)] ?? p.frames[p.frames.length - 1];
      return true;
    }
    // PortalParticle.tick: a curve from where it was put towards (and past) the start point
    if (k === 'portal' && p.sx !== undefined) { const t = p.age / p.life, a = -t + t * t * 2, b = 1 - a; p.x = p.sx + p.vx * b; p.y = p.sy! + p.vy * b + (1 - t); p.z = p.sz! + p.vz * b; }
    if ((k === 'bubble' || k === 'bubble_column_up') && (this.info.fluid[this.level.getState(Math.floor(p.x), Math.floor(p.y), Math.floor(p.z))] & 3) !== 1) {
      // BubbleColumnUpParticle.tick (26.4): now and then it pops where it comes out
      if (k === 'bubble_column_up' && Math.fround(Math.random()) < (p.spinRate ?? 0)) { this.spawn('bubble_pop', p.x, p.y, p.z, 0, 0, 0, undefined, 1, ALWAYS_SHOW); this.onBubblePop?.(p.x, p.y, p.z); }
      return false;
    }
    // FireflyParticle.tick: gone in anything but air; it fades in and out, and now and then (and on its first tick) sets off
    // another way
    if (k === 'firefly') {
      if (!(this.info.flags[this.level.getState(Math.floor(p.x), Math.floor(p.y), Math.floor(p.z))] & 1)) return false;
      p.a = fireflyFade(Math.min(Math.max(Math.fround(p.age / p.life), 0), 1), 0.3, 0.5);
      if (Math.fround(Math.random()) > 0.95 || p.age === 1) { const R = () => Math.fround(Math.random()); p.vx = -0.05 + 0.1 * R(); p.vy = -0.05 + 0.1 * R(); p.vz = -0.05 + 0.1 * R(); }
    }
    // SulfurBubbleParticle.tick: gone out of still water, at the top of its rise or once it stops rising; it wiggles sideways
    // and swells with the height it has risen
    if (k === 'sulfur_bubbles' && p.bubble) {
      const B = p.bubble, st = this.level.getState(Math.floor(p.x), Math.floor(p.y), Math.floor(p.z)), fl = this.info.fluid[st];
      if ((fl & 3) !== 1 || !(fl & 4) || p.y >= B[1] || p.y <= B[3]) return false;
      const w = () => Math.fround(Math.random()) * 0.003 * (Math.random() < 0.5 ? 1 : -1) * 0.5;
      p.vx += w(); p.vz += w();
      const m = this.collide(p, p.vx, 0, p.vz, p.bw, p.bh); p.x += m[0]; p.z += m[2];
      p.size = B[2] + Math.fround((p.y - B[0]) / (B[1] - B[0])) * (0.15 - B[2]); B[3] = p.y;
    }
    // (a drop that landed is gone half the time, and so is one inside a block or a fluid)
    if (k === 'rain' || k === 'splash') {
      if (p.onGround && Math.random() < 0.5) return false;
      const bx = Math.floor(p.x), by = Math.floor(p.y), bz = Math.floor(p.z), st = this.level.getState(bx, by, bz), fx = p.x - bx, fz = p.z - bz;
      let top = 0; const sh = this.info.shapes[this.info.collision[st]];
      for (let i = 0; i < sh.length; i += 6) if (fx >= sh[i] && fx <= sh[i + 3] && fz >= sh[i + 2] && fz <= sh[i + 5]) top = Math.max(top, sh[i + 4]);
      top = Math.max(top, this.fluidHeight(bx, by, bz, 0));
      if (top > 0 && p.y < by + top) return false;
    }
    // a falling drop of honey that lands spreads, with its drip; nectar is just gone
    if (k === 'falling_honey' && p.onGround) { this.spawn('landing_honey', p.x, p.y, p.z); this.onDrip?.(p.x, p.y, p.z); return false; }
    if ((k === 'falling_nectar' || k === 'falling_spore_blossom') && p.onGround) return false;
    if (k === 'falling_obsidian_tear' && p.onGround) { this.spawn('landing_obsidian_tear', p.x, p.y, p.z); return false; }
    if (k === 'dripping_water' || k === 'dripping_lava' || k === 'falling_water' || k === 'falling_lava' || k === 'landing_lava' || k === 'dripping_dripstone_water' || k === 'dripping_dripstone_lava' || k === 'falling_dripstone_water' || k === 'falling_dripstone_lava') {
      // a falling drop that lands splashes (water) or spreads (lava); one of pointed dripstone is heard
      // (DripstoneFallAndLandParticle.postMoveUpdate)
      if ((k === 'falling_water' || k === 'falling_lava' || k === 'falling_dripstone_water' || k === 'falling_dripstone_lava') && p.onGround) {
        const lava = k.endsWith('lava'); this.spawn(lava ? 'landing_lava' : 'splash', p.x, p.y, p.z);
        if (k.includes('dripstone')) this.onDripstoneDrip?.(p.x, p.y, p.z, lava);
        return false;
      }
      // DripParticle.tick: gone in its own fluid
      const water = k.endsWith('water'), bx = Math.floor(p.x), by = Math.floor(p.y), bz = Math.floor(p.z);
      if (p.y < by + this.fluidHeight(bx, by, bz, water ? 1 : 2)) return false;
    }
    // SquidInkParticle.tick: it sinks while it is in the air
    if ((k === 'squid_ink' || k === 'glow_squid_ink') && this.info.flags[this.level.getState(Math.floor(p.x), Math.floor(p.y), Math.floor(p.z))] & 1) p.vy -= 0.0074;
    if (k === 'firework' || k === 'end_rod' || k === 'totem_of_undying') {
      // SimpleAnimatedParticle.tick: the picture by age; past half its life it fades out, and turns to its fade colour
      p.tex = p.frames[Math.trunc((p.age * (p.frames.length - 1)) / p.life)] ?? p.frames[p.frames.length - 1];
      const half = Math.trunc(p.life / 2);
      if (p.age > half) {
        p.a = 1 - (p.age - half) / p.life;
        if (p.fade) { p.r += (p.fade[0] - p.r) * 0.2; p.g += (p.fade[1] - p.g) * 0.2; p.b += (p.fade[2] - p.b) * 0.2; }
      }
      // SparkParticle.tick: in its first half a trail spark every other tick, half way through its own life (it never fades:
      // the spark's own fade fields, which the trail copies, are never set)
      if (p.trail && p.age < half && (p.age + p.life) % 2 === 0) {
        const t = this.spark(p.x, p.y, p.z, 0, 0, 0, 0, -1, false, !!p.twinkle);
        if (t) { t.r = p.r; t.g = p.g; t.b = p.b; t.age = Math.trunc(t.life / 2); }
      }
      return true;
    }
    // WakeParticle.tick: the picture of (60 less the ticks it has left) modulo four
    if (k === 'fishing') { const lv = 59 - (p.life - p.age); p.tex = p.frames[Math.trunc(((lv % 4) * (p.frames.length - 1)) / 4)] ?? p.tex; }
    // SnowflakeParticle.tick: slower every tick, down more than across
    if (k === 'snowflake') { p.vx *= 0.95; p.vy *= 0.9; p.vz *= 0.95; }
    if (k === 'bubble_pop' || k === 'geyser_base' || k === 'geyser_poof' || k === 'snowflake' || k === 'poof' || k === 'spit' || k === 'smoke' || k === 'large_smoke' || k === 'white_smoke' || k === 'ash' || k === 'white_ash' || k === 'cloud' || k === 'explosion' || k === 'gust' || k === 'small_gust' || k === 'dust' || k === 'sweep_attack' || k === 'entity_effect' || k === 'effect' || k === 'instant_effect' || k === 'witch' || k === 'trial_omen' || k === 'raid_omen' || k === 'infested' || k === 'trial_spawner_detection' || k === 'trial_spawner_detection_ominous' || k === 'squid_ink' || k === 'glow_squid_ink' || k === 'glow' || k === 'dragon_breath' || k === 'sculk_charge' || k === 'sculk_charge_pop' || k === 'soul' || k === 'sculk_soul' || k === 'dust_color_transition' || k === 'sonic_boom') p.tex = p.frames[Math.trunc((p.age * (p.frames.length - 1)) / p.life)] ?? p.frames[p.frames.length - 1];
    else if (k === 'crit' || k === 'enchanted_hit' || k === 'damage_indicator') { p.g *= 0.96; p.b *= 0.9; }
    else if (k === 'lava' && Math.random() > p.age / p.life) this.spawn('smoke', p.x, p.y, p.z, p.vx, p.vy, p.vz);
    return true;
  }
  /** an explosion happened: the debris flies out on the next tick (ClientExplosionTracker.track) */
  explosion(x: number, y: number, z: number, radius: number, blocks: number) { this.explosions.push({ x, y, z, radius, blocks }); }
  private tickExplosions() {
    const list = this.explosions; if (!list.length) return;
    // (ClientExplosionTracker.tick: the debris only with every particle shown)
    if (this.particleStatus !== 'all') { list.length = 0; return; }
    let total = 0; for (const e of list) total += e.blocks;
    const R = Math.random, f = Math.fround;
    for (let i = Math.min(total, 512); i > 0; i--) {
      // one of the explosions, weighted by the number of blocks it took
      let pick = R() * total, e = list[0]; for (const q of list) { pick -= q.blocks; if (pick < 0) { e = q; break; } }
      let dx = f(R() * 2 - 1), dy = f(R() * 2 - 1), dz = f(R() * 2 - 1); const l = Math.sqrt(dx * dx + dy * dy + dz * dz); if (l < 1.0e-5) continue; dx /= l; dy /= l; dz /= l;
      const radius = Math.cbrt(R()) * e.radius, lx = dx * radius, ly = dy * radius, lz = dz * radius;
      if (this.level.getState(Math.floor(e.x + lx), Math.floor(e.y + ly), Math.floor(e.z + lz)) !== 0) continue;
      const speed = (0.5 / (radius / e.radius + 0.1)) * R() * R() + 0.3;
      // Level.DEFAULT_EXPLOSION_BLOCK_PARTICLES: poof from half way out, or smoke
      if (R() < 0.5) this.spawn('poof', e.x + lx * 0.5, e.y + ly * 0.5, e.z + lz * 0.5, dx * speed, dy * speed, dz * speed);
      else this.spawn('smoke', e.x + lx, e.y + ly, e.z + lz, dx * speed, dy * speed, dz * speed);
    }
    list.length = 0;
  }
  /** the movement a 0.2 block wide particle box can make (Entity.collideBoundingBox against block shapes) */
  /** FluidState.getHeight at a block: of any fluid (kind 0) or of water (1) or lava (2) only; 0 where there is none */
  private fluidHeight(x: number, y: number, z: number, kind: number): number {
    const fl = this.info.fluid[this.level.getState(x, y, z)], k = fl & 3; if (!k || (kind && k !== kind)) return 0;
    return (this.info.fluid[this.level.getState(x, y + 1, z)] & 3) === k ? 1 : (fl >> 4) / 9;
  }
  private collide(p: { x: number; y: number; z: number }, mx: number, my: number, mz: number, w = 0.1, h = 0.2): [number, number, number] {
    const info = this.info, lvl = this.level, E = 1.0e-7, box = [p.x - w, p.y, p.z - w, p.x + w, p.y + h, p.z + w], boxes: number[] = [];
    const x0 = Math.floor(Math.min(box[0], box[0] + mx) - E), x1 = Math.floor(Math.max(box[3], box[3] + mx) + E);
    const y0 = Math.floor(Math.min(box[1], box[1] + my) - E) - 1, y1 = Math.floor(Math.max(box[4], box[4] + my) + E);
    const z0 = Math.floor(Math.min(box[2], box[2] + mz) - E), z1 = Math.floor(Math.max(box[5], box[5] + mz) + E);
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) {
      const sh = info.collision[lvl.getState(x, y, z)]; if (sh === 0) continue;
      const a = info.shapes[sh];
      for (let i = 0; i < a.length; i += 6) boxes.push(x + a[i], y + a[i + 1], z + a[i + 2], x + a[i + 3], y + a[i + 4], z + a[i + 5]);
    }
    const res: [number, number, number] = [0, 0, 0], mv = [mx, my, mz];
    if (!boxes.length) return [mx, my, mz];
    for (const ax of Math.abs(mx) < Math.abs(mz) ? [1, 2, 0] : [1, 0, 2]) {
      let d = mv[ax]; if (Math.abs(d) < E) continue;
      const a1 = (ax + 1) % 3, a2 = (ax + 2) % 3;
      for (let i = 0; i < boxes.length; i += 6) {
        if (!(box[3 + a1] - E > boxes[i + a1] && box[a1] + E < boxes[i + 3 + a1] && box[3 + a2] - E > boxes[i + a2] && box[a2] + E < boxes[i + 3 + a2])) continue;
        if (d > 0) { const nd = boxes[i + ax] - box[3 + ax]; if (nd >= -E) d = Math.min(d, nd); }
        else { const nd = boxes[i + 3 + ax] - box[ax]; if (nd <= E) d = Math.max(d, nd); }
      }
      if (Math.abs(d) < E) d = 0;
      res[ax] = d; box[ax] += d; box[ax + 3] += d;
    }
    return res;
  }
  /** Particle.tick for every particle (once per game tick) */
  /** TrackingEmitter: particles from all over an entity for a while (the totem of undying's burst) */
  private trackers: { kind: string; e: { x: number; y: number; z: number; height: number }; width: number; life: number; lifeTime: number }[] = [];
  trackingEmitter(kind: string, e: { x: number; y: number; z: number; height: number }, lifeTime = 3, width = 0.6) {
    const t = { kind, e, width, life: 0, lifeTime }; this.trackers.push(t); this.tickTracker(t);
  }
  private tickTracker(t: { kind: string; e: { x: number; y: number; z: number; height: number }; width: number; life: number; lifeTime: number }): boolean {
    for (let i = 0; i < 16; i++) {
      const xa = Math.random() * 2 - 1, ya = Math.random() * 2 - 1, za = Math.random() * 2 - 1;
      if (xa * xa + ya * ya + za * za > 1) continue;
      this.spawn(t.kind, t.e.x + t.width * (xa / 4), t.e.y + t.e.height * (0.5 + ya / 4), t.e.z + t.width * (za / 4), xa, ya + 0.2, za);
    }
    return ++t.life < t.lifeTime;
  }
  tick() {
    this.ticks++;
    if (this.trackers.length) this.trackers = this.trackers.filter((t) => this.tickTracker(t));
    const ps = this.particles; let n = 0;
    for (const p of ps) {
      p.ox = p.x; p.oy = p.y; p.oz = p.z;
      if (p.age++ >= p.life) continue;
      if (p.marker) { ps[n++] = p; continue; }
      p.vy -= 0.04;
      if (!p.stopped) {
        const m = this.collide(p, p.vx, p.vy, p.vz);
        p.x += m[0]; p.y += m[1]; p.z += m[2];
        if (Math.abs(p.vy) >= 1.0e-5 && Math.abs(m[1]) < 1.0e-5) p.stopped = true;
        p.onGround = m[1] !== p.vy && p.vy < 0;
        if (m[0] !== p.vx) p.vx = 0;
        if (m[2] !== p.vz) p.vz = 0;
      }
      p.vx *= 0.98; p.vy *= 0.98; p.vz *= 0.98;
      if (p.onGround) { p.vx *= 0.7; p.vz *= 0.7; }
      ps[n++] = p;
    }
    ps.length = n;
    // HugeExplosionSeedParticle: six bursts a tick for eight ticks, scattered around the centre
    const R = Math.random; let en = 0;
    for (const e of this.emitters) {
      // GeyserEruptionParticle.tick (after Particle.tick has aged it, over its twenty ticks and the one it ends on): two puffs at
      // the foot every other tick, a plume a block of water and two more every tick, twenty poofs every ten ticks
      if (e.geyser !== undefined) {
        const wb = e.geyser, end = e.age >= 20; e.age++;
        if (e.age % 2 === 0) for (let i = 0; i < 2; i++) this.spawn('geyser_base', e.x, e.y, e.z, 0, 0, 0, undefined, wb);
        for (let i = 0; i < wb + 2; i++) this.spawn('geyser_plume', e.x, e.y, e.z, 0, 0, 0, undefined, wb);
        if (e.age % 10 === 0) for (let i = 0; i < 20; i++) this.spawn('geyser_poof', e.x, e.y, e.z, 0, 0, 0, undefined, wb);
        if (!end) this.emitters[en++] = e;
        continue;
      }
      // NoxiousGasCloudParticle.tick: every other tick a puff at a random spot within three blocks around the surface, where
      // the gas reaches
      if (e.gas) {
        const end = e.age >= 20; e.age++;
        if (e.age % 2 === 0) {
          const bx = Math.floor(e.x), by = Math.floor(e.y), bz = Math.floor(e.z), f = Math.fround;
          let dx = f(R()) - 0.5, dz = f(R()) - 0.5; const l = Math.sqrt(dx * dx + dz * dz); if (l < 1.0e-4) { dx = 0; dz = 0; } else { dx /= l; dz /= l; }
          const d = f(R()) * 3.0, px = bx + 0.5 + dx * d, py = by + 0.5 - 0.25, pz = bz + 0.5 + dz * d;
          if (this.gasReach?.(bx, by, bz, px, py, pz)) this.spawn('noxious_gas', px, py, pz, 0, 0, 0, undefined, 1, ALWAYS_SHOW);
        }
        if (!end) this.emitters[en++] = e;
        continue;
      }
      if (e.gust) {
        // GustSeedParticle.tick: three gusts every so often, scattered by its scale
        const [sc, life, gap] = e.gust;
        if (e.age % (gap + 1) === 0) for (let i = 0; i < 3; i++) this.spawn('gust', e.x + (R() - R()) * sc, e.y + (R() - R()) * sc, e.z + (R() - R()) * sc, e.age / life);
        if (e.age++ !== life) this.emitters[en++] = e;
        continue;
      }
      for (let i = 0; i < 6; i++) this.spawn('explosion', e.x + (R() - R()) * 4.0, e.y + (R() - R()) * 4.0, e.z + (R() - R()) * 4.0, e.age / 8);
      if (++e.age < 8) this.emitters[en++] = e;
    }
    this.emitters.length = en;
    this.tickExplosions();
    const sp = this.sprites, len = sp.length; n = 0;
    for (let i = 0; i < len; i++) { const p = sp[i]; if (this.tickSprite(p)) sp[n++] = p; }
    // the ones born during this loop (the smoke of lava drops) start ticking on the next tick
    for (let i = len; i < sp.length; i++) sp[n++] = sp[i];
    sp.length = n;
    let spores = 0; for (let i = 0; i < n; i++) if (sp[i].kind === 'spore_blossom_air') spores++;
    this.spores = spores;
  }
  get particleCount() { return this.particles.length + this.sprites.length; }

  /**
   * Emits one block model at a camera relative position: a falling block (with its corner there), or with `to` and
   * `scale` a block that stands centred on the position and is scaled about its middle (primed TNT), into a batch of its own.
   */
  /** a block model drawn through a pose matrix (the block a minecart carries) */
  blockPosed(state: number, m: number[], light: number, to: DynBatch) {
    const lw = lightWord(light);
    for (const slot of this.models.slots(state)) {
      const baked = slot.alts[0]; if (!baked) continue;
      for (const q of baked.quads) {
        const sh = q.shade, P = q.p, UV = q.uv, c = pack(sh, sh, sh, 1);
        for (const k of [0, 1, 2, 0, 2, 3]) { const x = P[k * 3], y = P[k * 3 + 1], z = P[k * 3 + 2]; to.vert(m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14], UV[k * 2], UV[k * 2 + 1], c, lw); }
      }
    }
  }
  block(state: number, x: number, y: number, z: number, light: number, to: DynBatch | null = null, scale = 1, tintAt: number[] | null = null) {
    const lw = lightWord(light);
    for (const slot of this.models.slots(state)) {
      const baked = slot.alts[0]; if (!baked) continue;
      for (const q of baked.quads) {
        const out = to ?? (q.layer === 2 ? this.trans : this.solid), sh = q.shade, P = q.p, UV = q.uv;
        let c = pack(sh, sh, sh, 1);
        // grass, leaves and the like keep the colour of the place they come from
        if (tintAt && q.tint >= 0) { const col = this.tints.color(state, q.tint, tintAt[0], tintAt[1], tintAt[2], this.biomeAt); if (col >= 0) c = pack((((col >> 16) & 255) / 255) * sh, (((col >> 8) & 255) / 255) * sh, ((col & 255) / 255) * sh, 1); }
        if (to) for (const k of [0, 1, 2, 0, 2, 3]) out.vert(x + (P[k * 3] - 0.5) * scale, y + 0.5 + (P[k * 3 + 1] - 0.5) * scale, z + (P[k * 3 + 2] - 0.5) * scale, UV[k * 2], UV[k * 2 + 1], c, lw);
        else for (const k of [0, 1, 2, 0, 2, 3]) out.vert(x + P[k * 3], y + P[k * 3 + 1], z + P[k * 3 + 2], UV[k * 2], UV[k * 2 + 1], c, lw);
      }
    }
  }
  /** the cracks on a block that is being dug (camera relative position): its faces again with the destroy stage texture */
  crackBlock(state: number, x: number, y: number, z: number, stage: number) {
    const tex = this.models.tex('block/destroy_stage_' + Math.min(9, Math.max(0, stage))); if (tex < 0) return;
    const [u0, v0, u1, v1] = this.models.tileUV(tex), lw = 240, white = pack(1, 1, 1, 1), cl = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
    for (const slot of this.models.slots(state)) {
      const baked = slot.alts[0]; if (!baked) continue;
      for (const q of baked.quads) {
        const P = q.p, axis = q.dir >> 1; // 0 y, 1 z, 2 x
        for (const k of [0, 1, 2, 0, 2, 3]) {
          const px = P[k * 3], py = P[k * 3 + 1], pz = P[k * 3 + 2];
          // the texture is laid over the face by position, like the game's decal texture generator
          const u = axis === 2 ? (q.dir === 5 ? 1 - pz : pz) : q.dir === 2 ? 1 - px : px, v = axis === 0 ? pz : 1 - py;
          this.crack.vert(x + px, y + py, z + pz, u0 + (u1 - u0) * cl(u), v0 + (v1 - v0) * cl(v), white, lw);
        }
      }
    }
  }
  /** the brightest light at a position and around it: what the faces of a block standing there would show */
  private lightAround(x: number, y: number, z: number): number {
    let sky = 0, blk = 0;
    for (let d = -1; d < 6; d++) {
      const l = this.level.getLight(x + (d === 4 ? -1 : d === 5 ? 1 : 0), y + (d === 0 ? -1 : d === 1 ? 1 : 0), z + (d === 2 ? -1 : d === 3 ? 1 : 0));
      if (l < 0) continue;
      if (l >> 4 > sky) sky = l >> 4; if ((l & 15) > blk) blk = l & 15;
    }
    return (sky << 4) | blk;
  }
  /**
   * PistonHeadRenderer: the blocks that pistons are moving, drawn where they are between two ticks. A piston's own head
   * is short for the first half of the way out; a base that pulls its head in is drawn open, with the head coming home.
   */
  private pistons(moving: Map<string, MovingPiston>, camX: number, camY: number, camZ: number, partial: number) {
    const b = this.blocks, DX = [0, 0, 0, 0, -1, 1], DY = [-1, 1, 0, 0, 0, 0], DZ = [0, 0, -1, 1, 0, 0];
    for (const e of moving.values()) {
      if (e.removed || this.info.flags[e.state] & F.AIR) continue;
      const p = e.progressO + (e.progress - e.progressO) * Math.min(1, partial), off = e.extending ? p - 1 : 1 - p;
      const x = e.x - camX, y = e.y - camY, z = e.z - camZ, ox = DX[e.dir] * off, oy = DY[e.dir] * off, oz = DZ[e.dir] * off;
      // light and tint are those of the place the block set out from
      const from = e.extending ? e.dir ^ 1 : e.dir, fx = e.x + DX[from], fy = e.y + DY[from], fz = e.z + DZ[from], at = [fx, fy, fz];
      const light = this.lightAround(e.x, e.y, e.z), name = b.name(e.state);
      if (name === 'piston_head') this.block(b.with(e.state, 'short', p <= 0.5 ? 'true' : 'false'), x + ox, y + oy, z + oz, light, null, 1, at);
      else if (e.source && !e.extending) {
        const head = b.with(b.with(b.with(b.id('piston_head'), 'type', name === 'sticky_piston' ? 'sticky' : 'normal'), 'facing', b.get(e.state, 'facing')!), 'short', p >= 0.5 ? 'true' : 'false');
        this.block(head, x + ox, y + oy, z + oz, light, null, 1, at);
        this.block(b.with(e.state, 'extended', 'true'), x, y, z, light, null, 1, at);
      } else this.block(e.state, x + ox, y + oy, z + oz, light, null, 1, at);
    }
  }
  /** fills the batches for this frame: falling blocks and particles, interpolated by the partial tick */
  build(view: Mat, camX: number, camY: number, camZ: number, partial: number, falling: { x: number; y: number; z: number; ox: number; oy: number; oz: number; state: number }[], moving?: Map<string, MovingPiston>, transient?: { x: number; y: number; z: number; state: number }[]) {
    this.solid.reset(); this.trans.reset(); this.crack.reset();
    if (moving && moving.size) this.pistons(moving, camX, camY, camZ, partial);
    // (LevelRenderer.submitTransientBlocks: a block that just landed, drawn until the chunk's new mesh has it)
    if (transient) for (const t of transient) this.block(t.state, t.x - camX, t.y - camY, t.z - camZ, this.lightAround(t.x, t.y, t.z));
    for (const e of falling) {
      const x = e.ox + (e.x - e.ox) * partial, y = e.oy + (e.y - e.oy) * partial, z = e.oz + (e.z - e.oz) * partial;
      // FallingBlockRenderer: skipped while the entity still overlaps the same block in the world
      if (this.level.getState(Math.floor(x), Math.floor(y), Math.floor(z)) === e.state) continue;
      this.block(e.state, x - 0.5 - camX, y - camY, z - 0.5 - camZ, this.level.getLight(Math.floor(x), Math.floor(y + 0.5), Math.floor(z)));
    }
    if (!this.particles.length) return;
    // camera axes in world space (rows of the view rotation)
    const rx = view[0], ry = view[4], rz = view[8], ux = view[1], uy = view[5], uz = view[9];
    const atlas = this.models.assets.atlas;
    for (const p of this.particles) {
      const x = p.ox + (p.x - p.ox) * partial - camX, y = p.oy + (p.y - p.oy) * partial - camY, z = p.oz + (p.z - p.oz) * partial - camZ, s = p.size;
      const ax = atlas.x[p.tex], ay = atlas.y[p.tex], asz = atlas.size[p.tex], q4 = p.marker ? 1 : 4;
      const u0 = (ax + ((p.uo + 1) / q4) * asz) / atlas.width, u1 = (ax + (p.uo / q4) * asz) / atlas.width, v0 = (ay + (p.vo / q4) * asz) / atlas.height, v1 = (ay + ((p.vo + 1) / q4) * asz) / atlas.height;
      const lw = lightWord(this.level.getLight(Math.floor(p.x), Math.floor(p.y), Math.floor(p.z))), out = p.trans ? this.trans : this.solid;
      // corners (-1,-1) (-1,1) (1,1) (1,-1) with uv (u1,v1) (u1,v0) (u0,v0) (u0,v1)
      const c = [[-1, -1, u1, v1], [-1, 1, u1, v0], [1, 1, u0, v0], [1, -1, u0, v1]];
      for (const k of [0, 1, 2, 0, 2, 3]) { const q = c[k]; out.vert(x + (rx * q[0] + ux * q[1]) * s, y + (ry * q[0] + uy * q[1]) * s, z + (rz * q[0] + uz * q[1]) * s, q[2], q[3], p.color, lw); }
    }
  }
  /**
   * FlameFeatureRenderer: the flames around a burning entity, a stack of fire sprites that turns with the camera.
   * Position relative to the camera, the entity's box, the camera yaw in degrees and the light of the entity.
   */
  /**
   * LeashRenderer: the rope of a lead from the mob (start) to its holder (end), sagging in the middle: two crossed strips of 24
   * pieces, brown in alternating shades, lit from one end's light to the other's
   */
  rope(sx: number, sy: number, sz: number, ex: number, ey: number, ez: number, startLight: number, endLight: number) {
    const t = this.models.tex('block/white_wool'); if (t < 0) return;
    const uv = this.models.tileUV(t), u = (uv[0] + uv[2]) / 2, v = (uv[1] + uv[3]) / 2;
    const dx = ex - sx, dy = ey - sy, dz = ez - sz, k = (1 / Math.sqrt(dx * dx + dz * dz || 1e-9)) * 0.05 / 2, dxo = dz * k, dzo = dx * k;
    const sb = startLight < 0 ? 0 : startLight & 15, ss = startLight < 0 ? 15 : (startLight >> 4) & 15, eb = endLight < 0 ? 0 : endLight & 15, es = endLight < 0 ? 15 : (endLight >> 4) & 15;
    // LeashFeatureRenderer.addVertexPair: one step of the strip, the two edges apart by the width
    const pair = (i: number, back: boolean, fudge: number): number[][] => {
      const p = i / 24, bl = Math.trunc(sb + (eb - sb) * p), sl = Math.trunc(ss + (es - ss) * p), lw = (bl * 16) | ((sl * 16) << 8);
      const mod = i % 2 === (back ? 1 : 0) ? 0.7 : 1, col = pack(0.5 * mod, 0.4 * mod, 0.3 * mod, 1);
      const x = dx * p, y = dy > 0 ? dy * p * p : dy - dy * (1 - p) * (1 - p), z = dz * p;
      return [[sx + x - dxo, sy + y + fudge, sz + z + dzo, col, lw], [sx + x + dxo, sy + y + 0.05 - fudge, sz + z - dzo, col, lw]];
    };
    for (const back of [false, true]) {
      const fudge = back ? 0 : 0.05;
      let prev = pair(back ? 24 : 0, back, fudge);
      for (let n = 1; n <= 24; n++) {
        const cur = pair(back ? 24 - n : n, back, fudge), q = [prev[0], prev[1], cur[1], cur[0]];
        for (const j of [0, 1, 2, 0, 2, 3]) { const c = q[j]; this.solid.vert(c[0], c[1], c[2], u, v, c[3], c[4]); }
        prev = cur;
      }
    }
  }
  flame(x: number, y: number, z: number, width: number, height: number, yaw: number, light: number) {
    const t0 = this.models.tex('block/fire_0'), t1 = this.models.tex('block/fire_1'); if (t0 < 0 || t1 < 0) return;
    const yr = (yaw * Math.PI) / 180, rx = -Math.cos(yr), rz = -Math.sin(yr), cx = Math.sin(yr), cz = -Math.cos(yr), s = width * 1.4;
    let h = height / s, r = 0.5, yo = 0, zo = 0.3 - Math.trunc(h) * 0.02;
    // block light 15 over the sky light of the entity, shaded like a face that looks up
    const lw = 240 | ((light < 0 ? 240 : ((light >> 4) & 15) * 16) << 8), sh = FLAME_SHADE, color = pack(sh, sh, sh, 1);
    for (let ss = 0; h > 0; ss++) {
      const uv = this.models.tileUV(ss % 2 === 0 ? t0 : t1), v0 = uv[1], v1 = uv[3]; let u0 = uv[0], u1 = uv[2];
      if ((ss >> 1) % 2 === 0) { const t = u1; u1 = u0; u0 = t; }
      const q = [[-r, yo, u1, v1], [r, yo, u0, v1], [r, 1.4 + yo, u0, v0], [-r, 1.4 + yo, u1, v0]];
      for (const k of SPRITE_ORDER) { const c = q[k]; this.solid.vert(x + (rx * c[0] + cx * zo) * s, y + c[1] * s, z + (rz * c[0] + cz * zo) * s, c[2], c[3], color, lw); }
      h -= 0.45; yo += 0.45; r *= 0.9; zo -= 0.03;
    }
  }
  /**
   * VibrationSignalParticle.extract: two quads, turned along the way to the listener (Quaternionf rotationY, rotateX, rotateY
   * by a slow sway), one of them turned round; the seven frames of its picture one a tick
   */
  private vibrationQuads(out: DynBatch, p: Sprite, x: number, y: number, z: number, partial: number, color: number, lw: number) {
    const sway = Math.sin((p.age + partial - Math.PI * 2) * 0.05) * 2, rot = p.rotO! + (p.rot! - p.rotO!) * partial, tilt = p.tiltO! + (p.tilt! - p.tiltO!) * partial + Math.PI / 2;
    const frame = this.ticks % 7, s = p.size;
    for (const [ry, rx] of [[rot, -tilt], [rot - Math.PI, tilt]]) {
      const cy = Math.cos(ry), sy = Math.sin(ry), cx = Math.cos(rx), sx = Math.sin(rx), cs = Math.cos(sway), ss = Math.sin(sway);
      // Ry(ry) * Rx(rx) * Ry(sway) applied to (nx, ny, 0)
      const at = (nx: number, ny: number) => {
        const x1 = nx * cs, z1 = -nx * ss, y1 = ny;
        const y2 = y1 * cx - z1 * sx, z2 = y1 * sx + z1 * cx;
        return [x1 * cy + z2 * sy, y2, -x1 * sy + z2 * cy];
      };
      for (const k of SPRITE_ORDER) { const q = SPRITE_CORNERS[k], v = at(q[0], q[1]); out.vert(x + v[0] * s, y + v[1] * s, z + v[2] * s, q[2], (frame + q[3]) / 7, color, lw); }
    }
  }
  /** the sprite particles of this frame, as camera facing quads in the per texture batches of the entity pass (cutout, like Layer.OPAQUE) */
  buildSprites(out: EntityBatches, view: Mat, camX: number, camY: number, camZ: number, partial: number) {
    if (!this.sprites.length) return;
    const rx = view[0], ry = view[4], rz = view[8], ux = view[1], uy = view[5], uz = view[9];
    for (const p of this.sprites) {
      // (ShriekParticle.extract: nothing while its delay lasts)
      if (p.delay !== undefined && p.delay > 0) continue;
      const x = p.ox + (p.x - p.ox) * partial - camX, y = p.oy + (p.y - p.oy) * partial - camY, z = p.oz + (p.z - p.oz) * partial - camZ, t = (p.age + partial) / p.life;
      // getQuadSize of the particle classes
      // SparkParticle.extract: a twinkling spark shows only every other third of a tick count in its last two thirds
      if (p.twinkle && !(p.age < Math.trunc(p.life / 3) || Math.trunc((p.age + p.life) / 3) % 2 === 0)) continue;
      // OverlayParticle: the flash swells and shrinks over its four ticks as it fades (a negative size is the same quad turned round)
      const flash = p.kind === 'flash', fa = (p.age + partial - 1) * 0.25;
      const s = flash ? Math.abs(7.1 * Math.sin(fa * Math.PI)) : p.kind === 'shriek' ? p.size * Math.min(Math.max(t * 0.75, 0), 1) : p.grow === 1 ? p.size * Math.min(Math.max(t * 32, 0), 1) : p.grow === 2 ? p.size * (1 - t * t * 0.5) : p.grow === 3 ? p.size * (1 - t * t) : p.grow === 4 ? p.size * (1 - (1 - t) * (1 - t)) : p.size;
      if (s <= 0) continue;
      const alpha = flash ? 0.6 - fa * 0.5 : p.kind === 'shriek' ? 1 - Math.min(Math.max(t, 0), 1) : p.a ?? 1;
      // getLightCoords: the light of the block it is in; explosions glow, lava and flames carry their own block light
      let lw = 240 | (240 << 8);
      if (p.lit !== 1) {
        const l = this.level.getLight(Math.floor(p.x), Math.floor(p.y), Math.floor(p.z)), sky = l < 0 ? 240 : ((l >> 4) & 15) * 16; let bl = l < 0 ? 0 : (l & 15) * 16;
        let sk = sky;
        if (p.lit === 2) bl = 240; else if (p.lit === 3) bl = Math.min(bl + Math.trunc(Math.min(Math.max(t, 0), 1) * 240), 240);
        // PortalParticle.getLightCoords: the sky part of the light rises towards the end
        else if (p.lit === 4) sk = Math.min(sky + Math.trunc((p.age / p.life) ** 4 * 240), 240);
        // FireflyParticle.getLightCoords: only its own glow, fading in and out
        else if (p.lit === 5) { bl = Math.min(Math.trunc(255 * fireflyFade(Math.min(Math.max(Math.fround((p.age + partial) / p.life), 0), 1), 0.1, 0.3)), 240); sk = 0; }
        // FlyTowardsPositionParticle.getLightCoords: block light added with the fourth power of its age
        else if (p.lit === 6) { const e = (p.age / p.life) ** 4; bl = Math.min(bl + Math.trunc(e * 240), 240); }
        lw = bl | (sk << 8);
      }
      // DustColorTransitionParticle.lerpColors: from its first colour to its last over its life (and a tick)
      let cr = p.r, cg = p.g, cb = p.b;
      if (p.from) { const a = (p.age + partial) / (p.life + 1); cr = p.from[0] + (p.r - p.from[0]) * a; cg = p.from[1] + (p.g - p.from[1]) * a; cb = p.from[2] + (p.b - p.from[2]) * a; }
      const b = out.get('_particle/' + p.tex, p.a !== undefined ? PARTICLE : NO_CULL), color = pack(cr, cg, cb, Math.min(Math.max(alpha, 0), 1));
      if (p.kind === 'vibration') { this.vibrationQuads(b, p, x, y, z, partial, color, lw); continue; }
      // ShriekParticle.extract: the ring lies tilted sixty degrees back from upright, drawn from both sides (rotationX(-1.0472),
      // and rotationYXZ(-PI, 1.0472, 0) for its back)
      if (p.kind === 'shriek') {
        const c = Math.cos(1.0472), sn = Math.sin(1.0472);
        for (const back of [false, true]) for (const k of SPRITE_ORDER) {
          const q = SPRITE_CORNERS[k], qx = q[0] * s, qy = q[1] * s;
          // X(-a): (qx, qy*c, -qy*sn); its back: Y(-PI) X(a) = (-qx, qy*c, -qy*sn) ... turned round
          const vx = back ? -qx : qx, vy = qy * c, vz = back ? qy * sn : -qy * sn;
          b.vert(x + vx, y + vy, z + (back ? -vz : vz), q[2], q[3], color, lw);
        }
        continue;
      }
      // SingleQuadParticle.extract with a roll: the quad turned in the plane of the screen
      if (p.roll) {
        const roll = p.rollO !== undefined ? p.rollO + (p.roll - p.rollO) * partial : p.roll, c = Math.cos(roll), sn = Math.sin(roll);
        for (const k of SPRITE_ORDER) { const q = SPRITE_CORNERS[k], a = q[0] * c - q[1] * sn, d = q[0] * sn + q[1] * c; b.vert(x + (rx * a + ux * d) * s, y + (ry * a + uy * d) * s, z + (rz * a + uz * d) * s, q[2], q[3], color, lw); }
        continue;
      }
      // the right edge of the sprite is on the right of the screen: (1,-1) (1,1) (-1,1) (-1,-1) with uv (1,1) (1,0) (0,0) (0,1)
      // (BreakingItemParticle: a quarter of the sprite, mirrored: getU0 is (uo + 1) / 4, getU1 uo / 4)
      const sub = p.sub;
      for (const k of SPRITE_ORDER) { const q = SPRITE_CORNERS[k]; b.vert(x + (rx * q[0] + ux * q[1]) * s, y + (ry * q[0] + uy * q[1]) * s, z + (rz * q[0] + uz * q[1]) * s, sub ? (sub[0] + 1 - q[2]) / 4 : q[2], sub ? (sub[1] + q[3]) / 4 : q[3], color, lw); }
    }
  }
}
/** FireflyParticle.getFadeAmount: in over the first share of its life, out over the last */
function fireflyFade(progress: number, fadeIn: number, fadeOut: number): number {
  if (progress >= 1 - fadeIn) return (1 - progress) / fadeIn;
  return progress <= fadeOut ? progress / fadeOut : 1;
}
// the entity shader's diffuse term for a normal that points up
const FLAME_SHADE = diffuse(0, 1, 0);
const SPRITE_CORNERS = [[1, -1, 1, 1], [1, 1, 1, 0], [-1, 1, 0, 0], [-1, -1, 0, 1]], SPRITE_ORDER = [0, 1, 2, 0, 2, 3];
