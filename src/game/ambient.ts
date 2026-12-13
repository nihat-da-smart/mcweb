// ClientLevel.animateTick: every tick the client looks at 1334 random blocks around the player and lets them show their
// little effects (Block.animateTick, FluidState.animateTick): torch flames and smoke, burning furnaces, fire, lava.
import type { Game } from '../engine/game';
import { ALWAYS_SHOW } from '../engine/dynamic';
import { F } from '../shared/stateinfo';

const NONE = 0, TORCH = 1, WALL_TORCH = 2, REDSTONE_TORCH = 3, REDSTONE_WALL_TORCH = 4, FURNACE = 5, SMOKER = 6, BLAST_FURNACE = 7, FIRE = 8, CAMPFIRE = 9, LAVA = 10, LEAVES = 11, ROD = 12, PORTAL = 13, BREWING = 14,
  END_PORTAL = 15, END_GATEWAY = 16, END_ROD = 17, ANCHOR = 18, HIVE = 19, CANDLE = 20, HEART = 21, EYEBLOSSOM = 22, SCULK = 23, DRIPSTONE = 24, DRIED_GHAST = 25, SPORE = 26,
  CRYING_OBSIDIAN = 27, BUBBLE_COLUMN = 28, BRUSHABLE = 29, DEAD_BUSH = 30, DRY_GRASS = 31, SAND = 32, FALLING = 33, ENDER_CHEST = 34, ENCHANTING_TABLE = 35,
  FIREFLY_BUSH = 36, HANGING_MOSS = 37, LEVER = 38, MYCELIUM = 39, REDSTONE_ORE = 40, REDSTONE_WIRE = 41, REPEATER = 42, POTENT_SULFUR = 43, WITHER_ROSE = 44,
  WET_SPONGE = 45, ICICLE = 46, ICE = 47, ICE_CRYSTAL = 48;
/**
 * FallingParticlesLeavesBlock: the chance a tick that a leaf falls from leaves with nothing full under them, and the leaf
 * (TintedParticleLeavesBlock: tinted_leaves in the colour of the block; azaleas: tinted_leaves of a set colour)
 */
const LEAF_FALL: Record<string, [number, string, number | 'tint']> = {
  oak_leaves: [0.01, 'tinted_leaves', 'tint'], birch_leaves: [0.01, 'tinted_leaves', 'tint'], jungle_leaves: [0.01, 'tinted_leaves', 'tint'],
  acacia_leaves: [0.01, 'tinted_leaves', 'tint'], dark_oak_leaves: [0.01, 'tinted_leaves', 'tint'], mangrove_leaves: [0.01, 'tinted_leaves', 'tint'],
  cherry_leaves: [0.1, 'cherry_leaves', 0], pale_oak_leaves: [0.02, 'pale_oak_leaves', 0],
  red_poplar_leaves: [0.01, 'red_poplar_leaves', 0], orange_poplar_leaves: [0.01, 'orange_poplar_leaves', 0], yellow_poplar_leaves: [0.01, 'yellow_poplar_leaves', 0],
  azalea_leaves: [0.01, 'tinted_leaves', -9399763], flowering_azalea_leaves: [0.01, 'tinted_leaves', -9399763],
};
const POPLARS = new Set(['red_poplar_leaves', 'orange_poplar_leaves', 'yellow_poplar_leaves']);
/** RedstoneWireBlock.COLORS: the dust's colour at each power */
const WIRE_COLORS = Array.from({ length: 16 }, (_, i) => { const f = Math.fround, p = f(i / 15); return [f(p * 0.6 + (p > 0 ? 0.4 : 0.3)), Math.min(Math.max(f(f(p * p * 0.7) - 0.5), 0), 1), Math.min(Math.max(f(f(p * p * 0.6) - 0.7), 0), 1)].map((c) => Math.trunc(c * 255) / 255); });
/** EnchantingTableBlock.BOOKSHELF_OFFSETS: the ring two blocks out, at the table's height and one above */
const BOOKSHELF_OFFSETS: number[][] = [];
for (let x = -2; x <= 2; x++) for (let y = 0; y <= 1; y++) for (let z = -2; z <= 2; z++) if (Math.abs(x) === 2 || Math.abs(z) === 2) BOOKSHELF_OFFSETS.push([x, y, z]);
BOOKSHELF_OFFSETS.sort((a, c) => a[2] - c[2] || a[1] - c[1] || a[0] - c[0]);
/** CandleBlock.PARTICLE_OFFSETS (by the number of candles) and CandleCakeBlock's: where the wicks burn, in sixteenths */
const WICKS: number[][][] = [[], [[8, 8, 8]], [[6, 7, 8], [10, 8, 7]], [[8, 5, 10], [6, 7, 8], [9, 8, 7]], [[7, 5, 9], [10, 7, 9], [6, 7, 6], [9, 8, 6]]];
/** AbstractCandleBlock.getParticleOffsets: the wicks of a candle block or a candle cake, as fractions of the block */
export function candleWicks(name: string, candles: string | undefined): number[][] {
  if (name.endsWith('candle_cake')) return [[0.5, 1, 0.5]];
  return (WICKS[+(candles ?? 1)] ?? WICKS[1]).map((w) => w.map((v) => v * 0.0625));
}
const FACE_STEP: Record<string, [number, number, number]> = { down: [0, -1, 0], up: [0, 1, 0], north: [0, 0, -1], south: [0, 0, 1], west: [-1, 0, 0], east: [1, 0, 0] };
// Direction steps of the horizontal facings
const STEP: Record<string, [number, number]> = { north: [0, -1], south: [0, 1], west: [-1, 0], east: [1, 0] };

export class Ambient {
  private kinds: Uint8Array; private flame: Record<string, string> = {};
  constructor(private game: Game) {
    const b = game.blocks, info = game.info, n = info.count, kinds = (this.kinds = new Uint8Array(n));
    for (let s = 0; s < n; s++) {
      const name = b.name(s);
      if (info.isA(name, 'RedstoneWallTorchBlock')) kinds[s] = b.get(s, 'lit') === 'true' ? REDSTONE_WALL_TORCH : NONE;
      else if (info.isA(name, 'RedstoneTorchBlock')) kinds[s] = b.get(s, 'lit') === 'true' ? REDSTONE_TORCH : NONE;
      else if (info.isA(name, 'WallTorchBlock')) kinds[s] = WALL_TORCH;
      else if (info.isA(name, 'TorchBlock')) kinds[s] = TORCH;
      else if (info.isA(name, 'SmokerBlock')) kinds[s] = b.get(s, 'lit') === 'true' ? SMOKER : NONE;
      else if (info.isA(name, 'BlastFurnaceBlock')) kinds[s] = b.get(s, 'lit') === 'true' ? BLAST_FURNACE : NONE;
      else if (info.isA(name, 'FurnaceBlock')) kinds[s] = b.get(s, 'lit') === 'true' ? FURNACE : NONE;
      else if (info.isA(name, 'BaseFireBlock')) kinds[s] = FIRE;
      else if (info.isA(name, 'CampfireBlock')) kinds[s] = b.get(s, 'lit') === 'true' ? CAMPFIRE : NONE;
      else if ((info.fluid[s] & 3) === 2 && name === 'lava') kinds[s] = LAVA;
      else if (info.isA(name, 'LeavesBlock')) kinds[s] = LEAVES;
      else if (info.isA(name, 'LightningRodBlock')) kinds[s] = ROD;
      else if (name === 'nether_portal') kinds[s] = PORTAL;
      else if (info.isA(name, 'BrewingStandBlock')) kinds[s] = BREWING;
      else if (info.isA(name, 'EndGatewayBlock')) kinds[s] = END_GATEWAY;
      else if (info.isA(name, 'EndPortalBlock')) kinds[s] = END_PORTAL;
      else if (name === 'end_rod') kinds[s] = END_ROD;
      else if (name === 'respawn_anchor' && b.get(s, 'charges') !== '0') kinds[s] = ANCHOR;
      else if (info.isA(name, 'BeehiveBlock') && b.get(s, 'honey_level') === '5') kinds[s] = HIVE;
      else if (info.isA(name, 'AbstractCandleBlock') && b.get(s, 'lit') === 'true') kinds[s] = CANDLE;
      else if (info.isA(name, 'CreakingHeartBlock') && b.get(s, 'creaking_heart_state') !== 'uprooted') kinds[s] = HEART;
      else if (name === 'open_eyeblossom') kinds[s] = EYEBLOSSOM;
      else if (info.isA(name, 'SculkSensorBlock') || name === 'sculk_shrieker' || name === 'sculk_catalyst') kinds[s] = SCULK;
      // SpeleothemBlock.isFreeHangingStalactite (pointed dripstone and, 26.4, icicles drip)
      else if (name === 'pointed_dripstone' && b.get(s, 'vertical_direction') === 'down' && b.get(s, 'thickness') === 'tip' && b.get(s, 'waterlogged') === 'false') kinds[s] = DRIPSTONE;
      else if (name === 'icicle' && b.get(s, 'vertical_direction') === 'down' && b.get(s, 'thickness') === 'tip' && b.get(s, 'waterlogged') === 'false') kinds[s] = ICICLE;
      // IceBlock.animateTick and IceCrystalBlock.animateTick (26.4): their ambient sounds
      else if (info.isA(name, 'IceBlock')) kinds[s] = ICE;
      else if (info.isA(name, 'IceCrystalBlock')) kinds[s] = ICE_CRYSTAL;
      else if (name === 'dried_ghast') kinds[s] = DRIED_GHAST;
      else if (name === 'spore_blossom') kinds[s] = SPORE;
      else if (name === 'crying_obsidian') kinds[s] = CRYING_OBSIDIAN;
      else if (name === 'bubble_column') kinds[s] = BUBBLE_COLUMN;
      else if (info.isA(name, 'BrushableBlock')) kinds[s] = BRUSHABLE;
      else if (info.isA(name, 'ShortDryGrassBlock') || info.isA(name, 'TallDryGrassBlock')) kinds[s] = DRY_GRASS;
      else if (info.isA(name, 'DryVegetationBlock')) kinds[s] = DEAD_BUSH;
      else if (info.isA(name, 'SandBlock')) kinds[s] = SAND;
      else if (info.isA(name, 'FallingBlock')) kinds[s] = FALLING;
      else if (name === 'ender_chest') kinds[s] = ENDER_CHEST;
      else if (name === 'enchanting_table') kinds[s] = ENCHANTING_TABLE;
      else if (name === 'firefly_bush') kinds[s] = FIREFLY_BUSH;
      else if (name === 'pale_hanging_moss') kinds[s] = HANGING_MOSS;
      else if (name === 'lever' && b.get(s, 'powered') === 'true') kinds[s] = LEVER;
      else if (name === 'mycelium') kinds[s] = MYCELIUM;
      else if (info.isA(name, 'RedStoneOreBlock') && b.get(s, 'lit') === 'true') kinds[s] = REDSTONE_ORE;
      else if (name === 'redstone_wire' && b.get(s, 'power') !== '0') kinds[s] = REDSTONE_WIRE;
      else if (name === 'repeater' && b.get(s, 'powered') === 'true') kinds[s] = REPEATER;
      else if (name === 'potent_sulfur' && b.get(s, 'potent_sulfur_state') !== 'dry') kinds[s] = POTENT_SULFUR;
      else if (name === 'wither_rose') kinds[s] = WITHER_ROSE;
      else if (name === 'wet_sponge') kinds[s] = WET_SPONGE;
      // TorchBlock.flameParticle
      if (kinds[s] === TORCH || kinds[s] === WALL_TORCH) this.flame[name] = name.startsWith('soul') ? 'soul_fire_flame' : name.startsWith('copper') ? 'copper_fire_flame' : 'flame';
    }
  }
  tick() {
    const g = this.game, p = g.player, w = g.world, kinds = this.kinds, xt = Math.floor(p.x), yt = Math.floor(p.y), zt = Math.floor(p.z), ri = (n: number) => Math.floor(Math.random() * n);
    const flags = g.info.flags, fx = g.effects, R = Math.random, fluid = g.info.fluid;
    // ClientLevel.getMarkerParticleTarget: a barrier or a light in a creative player's hand shows where those blocks are
    const held = g.survival.creative ? g.survival.inv.held?.id : undefined, marker = held === 'barrier' || held === 'light' ? g.blocks.block(held) : -1;
    for (let i = 0; i < 1334; i++) {
      const r = i & 1 ? 32 : 16, x = xt + ri(r) - ri(r), y = yt + ri(r) - ri(r), z = zt + ri(r) - ri(r), s = w.getState(x, y, z);
      if (s !== 0 && kinds[s] !== NONE) this.animate(kinds[s], s, x, y, z);
      // FluidState.animateTick (water: its sound where it flows, specks where it stands or falls) and the drops it lets
      // through the block under it
      if (fluid[s] & 3) this.fluid(s, fluid[s], x, y, z);
      if (marker >= 0 && g.blocks.stateBlock[s] === marker) fx.marker(s, x + 0.5, y + 0.5, z + 0.5);
      // ClientLevel.doAnimateTick: the biome's own particles in whatever is not a full block (ash, spores)
      if (!(flags[s] & F.FULL_COLLISION)) { const l = this.particlesAt(x, y, z); for (const e of l) if (Math.fround(R()) <= e.p) fx.spawn(e.type, x + R(), y + R(), z + R()); }
    }
  }
  /** WaterFluid.animateTick, and ClientLevel.trySpawnDripParticles for the drop the fluid lets through (one time in ten) */
  private fluid(s: number, fl: number, x: number, y: number, z: number) {
    const g = this.game, fx = g.effects, R = Math.random, info = g.info, water = (fl & 3) === 1;
    if (water) {
      if (!(fl & 4) && !(fl & 8)) { if (Math.floor(R() * 64) === 0) g.sounds.play('block.water.ambient', Math.fround(R()) * 0.25 + 0.75, Math.fround(R()) + 0.5, [x + 0.5, y + 0.5, z + 0.5]); }
      else if (Math.floor(R() * 10) === 0) fx.spawn('underwater', x + R(), y + R(), z + R());
    }
    if (Math.floor(R() * 10) !== 0) return;
    const drip = water ? 'dripping_water' : 'dripping_lava', topSolid = (info.sturdy[s] & 1) === 1, w = g.world, below = w.getState(x, y - 1, z);
    if (info.fluid[below] & 3) return;
    const box = (st: number) => { const sh = info.shapes[info.collision[st]]; let lo = Infinity, hi = -Infinity, x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity; for (let k = 0; k < sh.length; k += 6) { lo = Math.min(lo, sh[k + 1]); hi = Math.max(hi, sh[k + 4]); x0 = Math.min(x0, sh[k]); x1 = Math.max(x1, sh[k + 3]); z0 = Math.min(z0, sh[k + 2]); z1 = Math.max(z1, sh[k + 5]); } return { lo, hi, x0, x1, z0, z1 }; };
    const sh = box(below), lerp = (t: number, a: number, c: number) => a + t * (c - a);
    if (sh.hi < 1) { if (topSolid) fx.spawn(drip, lerp(R(), x, x + 1), y - 1 + 1 - 0.05, lerp(R(), z, z + 1)); return; }
    if (g.sim.rules.tag('impermeable')[below]) return;
    const at = (py: number) => fx.spawn(drip, lerp(R(), x + sh.x0, x + sh.x1), py, lerp(R(), z + sh.z0, z + sh.z1));
    if (sh.lo > 0) { at(y - 1 + sh.lo - 0.05); return; }
    const b2 = w.getState(x, y - 2, z);
    if (box(b2).hi < 1 && !(info.fluid[b2] & 3)) at(y - 1 - 0.05);
  }
  /** Block.isFaceFull of the collision shape's top: a box of it covers the whole top of the block */
  private collisionTopFull(s: number): boolean {
    const sh = this.game.info.shapes[this.game.info.collision[s]];
    for (let k = 0; k < sh.length; k += 6) if (sh[k + 4] >= 1 && sh[k] <= 0 && sh[k + 3] >= 1 && sh[k + 2] <= 0 && sh[k + 5] >= 1) return true;
    return false;
  }
  /** FallingBlock.isFree: air, fire, a fluid, or what is replaced */
  private free(s: number): boolean { const fl = this.game.info.flags[s]; return (fl & (F.AIR | F.LIQUID | F.REPLACEABLE)) !== 0 || this.game.sim.rules.tag('fire')[s] === 1; }
  /** FallingBlock.getDustColor (sand, red sand and gravel their own, concrete powder and anvils their map colour, the dragon egg black); the others' map colour */
  private dustColor(s: number): number {
    const n = this.game.blocks.name(s);
    if (n === 'sand') return 14406560; if (n === 'red_sand') return 11098145; if (n === 'gravel') return -8356741; if (n === 'dragon_egg') return -16777216;
    return this.game.info.mapColor[s];
  }
  /** AmbientDesertBlockSoundsPlayer.shouldPlayDesertDryVegetationBlockSounds: the two blocks down are desert ground */
  private desertGround(x: number, y: number, z: number): boolean { const t = this.game.sim.rules.tag('triggers_ambient_desert_dry_vegetation_block_sounds'), w = this.game.world; return !!t[w.getState(x, y, z)] && !!t[w.getState(x, y - 1, z)]; }
  /** AmbientDesertBlockSoundsPlayer.shouldPlayAmbientSandSound: open sand eight blocks out on at least three of the four sides */
  private desertSand(x: number, y: number, z: number): boolean {
    const w = this.game.world, t = this.game.sim.rules.tag('triggers_ambient_desert_sand_block_sounds'), air = (s: number) => (this.game.info.flags[s] & F.AIR) !== 0;
    const column = (cx: number, cy: number, cz: number): boolean => {
      const surface = w.topY(cx, cz) - 1;
      if (Math.abs(surface - cy) > 5) {
        let yy = cy + 6, above = w.getState(cx, yy, cz); yy--;
        for (let i = 0; i < 10; i++) { const cur = w.getState(cx, yy, cz); if (air(above) && t[cur]) return true; above = cur; yy--; }
        return false;
      }
      return air(w.getState(cx, surface + 1, cz)) && !!t[w.getState(cx, surface, cz)];
    };
    // (26.4: BlockMatcher.atLeastMatched(3), three of the four places eight blocks away)
    let found = 0;
    for (const [dx, dz] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) if (column(x + dx * 8, y, z + dz * 8) && ++found >= 3) return true;
    return false;
  }
  /**
   * AmbientIceBlockSoundsPlayer.shouldPlayAmbientIceSound: water under the block, air over it, and every block along the four
   * rays of eight from it of triggers_ambient_ice_block_sounds (ice)
   */
  private iceField(x: number, y: number, z: number): boolean {
    const g = this.game, w = g.world, b = g.blocks, t = g.sim.rules.tag('triggers_ambient_ice_block_sounds');
    if (b.name(w.getState(x, y - 1, z)) !== 'water' || !(g.info.flags[w.getState(x, y + 1, z)] & F.AIR)) return false;
    for (const [dx, dz] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) for (let d = 1; d <= 8; d++) if (!t[w.getState(x + dx * d, y, z + dz * d)]) return false;
    return true;
  }
  private partsEnv: unknown = null; private partsByBiome = new Map<number, { type: string; p: number }[]>();
  /** the visual/ambient_particles of the biome a block is in, kept per biome */
  private particlesAt(x: number, y: number, z: number): { type: string; p: number }[] {
    const g = this.game; if (this.partsEnv !== g.env) { this.partsEnv = g.env; this.partsByBiome.clear(); }
    const b = g.biomeIndexAt(x, y, z); let l = this.partsByBiome.get(b);
    if (!l) {
      const v = (g.env.point('visual/ambient_particles', b) ?? []) as { particle: { type: string } | string; probability: number }[];
      l = v.map((e) => ({ type: String(typeof e.particle === 'string' ? e.particle : e.particle.type).replace('minecraft:', ''), p: Math.fround(e.probability) }));
      this.partsByBiome.set(b, l);
    }
    return l;
  }
  private animate(kind: number, s: number, x: number, y: number, z: number) {
    const g = this.game, fx = g.effects, b = g.blocks, R = Math.random;
    switch (kind) {
      case TORCH: fx.spawn('smoke', x + 0.5, y + 0.7, z + 0.5); fx.spawn(this.flame[b.name(s)], x + 0.5, y + 0.7, z + 0.5); break;
      // CreakingHeartBlock.animateTick: at night now and then the beat of a heart walled in by pale oak logs (and its block
      // entity, for a heart of a world made before there were any)
      case HEART:
        g.survival.blockEntities.ensure(x, y, z);
        if (g.hearts.active() && Math.floor(R() * 16) === 0 && g.hearts.surrounded(x, y, z)) g.sounds.play('block.creaking_heart.idle', 1, 1, [x, y, z]);
        break;
      // SculkSensorBlock.animateTick: an active sensor gives off red dust (and the sculk blocks of a world made before their
      // block entities ticked get theirs)
      case SCULK:
        g.survival.blockEntities.ensure(x, y, z);
        if (b.name(s) !== 'sculk_shrieker' && b.name(s) !== 'sculk_catalyst') g.sculk.sensorDust(s, x, y, z);
        break;
      // EyeblossomBlock.animateTick: an open one on pale moss now and then makes its sound
      case EYEBLOSSOM:
        if (Math.floor(R() * 700) === 0 && b.name(g.world.getState(x, y - 1, z)) === 'pale_moss_block') g.sounds.play('block.eyeblossom.idle', 1, 1, [x, y, z]);
        break;
      // AbstractCandleBlock.animateTick and addParticlesAndSound: a little flame on every wick, now and then smoke and a crackle
      case CANDLE:
        for (const o of candleWicks(b.name(s), b.get(s, 'candles'))) {
          const px = x + o[0], py = y + o[1], pz = z + o[2], chance = Math.fround(R());
          if (chance < 0.3) { fx.spawn('smoke', px, py, pz); if (chance < 0.17) g.sounds.play('block.candle.ambient', 1 + Math.fround(R()), Math.fround(R()) * 0.7 + 0.3, [px + 0.5, py + 0.5, pz + 0.5]); }
          fx.spawn('small_flame', px, py, pz);
        }
        break;
      // DriedGhastBlock.animateTick: dry, now and then a sound (on the blocks that make it: TRIGGERS_AMBIENT_DRIED_GHAST_BLOCK_SOUNDS)
      // and white smoke rising; in water another sound and happy green specks
      case DRIED_GHAST: {
        const f = Math.fround, cx = x + 0.5, cy = y + 0.5, cz = z + 0.5;
        if (b.get(s, 'waterlogged') !== 'true') {
          if (Math.floor(R() * 40) === 0 && g.sim.rules.tag('triggers_ambient_dried_ghast_block_sounds')[g.world.getState(x, y - 1, z)]) g.sounds.play('block.dried_ghast.ambient', 1, 1, [cx, cy, cz]);
          if (Math.floor(R() * 6) === 0) fx.spawn('white_smoke', cx, cy, cz, 0, 0.02, 0);
        } else {
          if (Math.floor(R() * 40) === 0) g.sounds.play('block.dried_ghast.ambient_water', 1, 1, [cx, cy, cz]);
          if (Math.floor(R() * 6) === 0) fx.spawn('happy_villager', cx + f(f(f(R()) * 2 - 1) / 3), cy + 0.4, cz + f(f(f(R()) * 2 - 1) / 3), 0, f(R()), 0);
        }
        break;
      }
      // SporeBlossomBlock.animateTick: a speck falls from the flower, and fourteen tries for a speck in the air below and
      // around it (in what is not a full block)
      case SPORE: {
        fx.spawn('falling_spore_blossom', x + R(), y + 0.7, z + R());
        const w = g.world, flags = g.info.flags;
        for (let i = 0; i < 14; i++) {
          const px = x - 10 + Math.floor(R() * 21), py = y - Math.floor(R() * 10), pz = z - 10 + Math.floor(R() * 21);
          if (!(flags[w.getState(px, py, pz)] & F.FULL_COLLISION)) fx.spawn('spore_blossom_air', px + R(), py + R(), pz + R());
        }
        break;
      }
      // BeehiveBlock.animateTick: a full hive drips honey
      case HIVE: g.beehives.animate(x, y, z, s); break;
      // PointedDripstoneBlock.animateTick: a free hanging stalactite drips now and then, more often with water or lava over
      // the block it hangs from (and then a cauldron under it may fill)
      case DRIPSTONE: {
        const v = Math.fround(R()); if (v > 0.12) break;
        const fa = g.sim.speleothems.fluidAbove(s, x, y, z);
        if (fa && (v < 0.02 || fa.fluid === 1 || fa.fluid === 2)) g.dripstoneDrip(x, y, z, s, fa);
        break;
      }
      // IcicleBlock.animateTick (26.4): a free hanging icicle now and then sheds a speck of snow (falling_dust of snow) from
      // its tip
      case ICICLE: {
        if (Math.fround(R()) > 0.02) break;
        const o = g.info.flags[s] & F.OFFSET ? g.info.offset(b.name(s), x, z) : [0, 0, 0], c = this.dustColor(b.id('snow'));
        fx.spawn('falling_dust', x + 0.5 + o[0], y + 0.3125 - 0.0625, z + 0.5 + o[2], 0, 0, 0, [((c >> 16) & 255) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255]);
        break;
      }
      // AmbientIceBlockSoundsPlayer (26.4): ice over water and under air, in a field of ice eight blocks every way, creaks
      // once in a long while
      case ICE: if (Math.floor(R() * 10000) === 0 && this.iceField(x, y, z)) g.sounds.play('block.ice.ambient', 1, 1, [x, y, z], 'ambient'); break;
      // AmbientIceCrystalBlockSoundsPlayer (26.4): an ice crystal on packed ice chimes now and then
      case ICE_CRYSTAL: if (Math.floor(R() * 250) === 0 && g.sim.rules.tag('triggers_ambient_ice_crystal_sounds')[g.world.getState(x, y - 1, z)]) g.sounds.play('block.ice_crystal.ambient', 1, 1, [x, y, z], 'ambient'); break;
      case ANCHOR: {
        // RespawnAnchorBlock.animateTick: now and then its hum, and a rising speck of the portal's purple over it
        if (Math.floor(R() * 100) === 0) g.sounds.play('block.respawn_anchor.ambient', 1, 1, [x + 0.5, y + 0.5, z + 0.5]);
        fx.spawn('reverse_portal', x + 0.5 + (0.5 - R()), y + 1, z + 0.5 + (0.5 - R()), 0, Math.fround(R()) * 0.04, 0);
        break;
      }
      case END_ROD: {
        // EndRodBlock.animateTick: one time in five a speck somewhere along the rod
        const st = FACE_STEP[b.get(s, 'facing') ?? 'up'], f = Math.fround;
        const px = x + 0.55 - f(R()) * f(0.1), py = y + 0.55 - f(R()) * f(0.1), pz = z + 0.55 - f(R()) * f(0.1), r = f(0.4 - f(f(R()) + f(R())) * 0.4);
        if (Math.floor(R() * 5) === 0) { const gs = () => { let u = 0, v = 0; while (u === 0) u = R(); while (v === 0) v = R(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }; fx.spawn('end_rod', px + st[0] * r, py + st[1] * r, pz + st[2] * r, gs() * 0.005, gs() * 0.005, gs() * 0.005); }
        break;
      }
      case WALL_TORCH: {
        // the flame sits at the far end of the tilted stick, away from the wall the torch faces out of
        const st = STEP[b.get(s, 'facing') ?? 'north'], px = x + 0.5 - 0.27 * st[0], pz = z + 0.5 - 0.27 * st[1];
        fx.spawn('smoke', px, y + 0.92, pz); fx.spawn(this.flame[b.name(s)], px, y + 0.92, pz);
        break;
      }
      case REDSTONE_TORCH: fx.spawn('dust', x + 0.5 + (R() - 0.5) * 0.2, y + 0.7 + (R() - 0.5) * 0.2, z + 0.5 + (R() - 0.5) * 0.2, 0, 0, 0, REDSTONE); break;
      case REDSTONE_WALL_TORCH: {
        const st = STEP[b.get(s, 'facing') ?? 'north'];
        fx.spawn('dust', x + 0.5 + (R() - 0.5) * 0.2 - 0.27 * st[0], y + 0.7 + (R() - 0.5) * 0.2 + 0.22, z + 0.5 + (R() - 0.5) * 0.2 - 0.27 * st[1], 0, 0, 0, REDSTONE);
        break;
      }
      case FURNACE: case BLAST_FURNACE: {
        if (R() < 0.1) g.sounds.play(kind === FURNACE ? 'block.furnace.fire_crackle' : 'block.blastfurnace.fire_crackle', 1, 1, [x + 0.5, y, z + 0.5]);
        const st = STEP[b.get(s, 'facing') ?? 'north'], ss = R() * 0.6 - 0.3;
        const dx = st[0] !== 0 ? st[0] * 0.52 : ss, dy = (R() * (kind === FURNACE ? 6 : 9)) / 16, dz = st[1] !== 0 ? st[1] * 0.52 : ss;
        fx.spawn('smoke', x + 0.5 + dx, y + dy, z + 0.5 + dz);
        if (kind === FURNACE) fx.spawn('flame', x + 0.5 + dx, y + dy, z + 0.5 + dz);
        break;
      }
      // BrewingStandBlock.animateTick: a wisp of smoke over the rod
      case BREWING: fx.spawn('smoke', x + 0.4 + R() * 0.2, y + 0.7 + R() * 0.3, z + 0.4 + R() * 0.2); break;
      case SMOKER: if (R() < 0.1) g.sounds.play('block.smoker.smoke', 1, 1, [x + 0.5, y, z + 0.5]); fx.spawn('smoke', x + 0.5, y + 1.1, z + 0.5); break;
      // EndPortalBlock.animateTick: a wisp of smoke over the portal
      case END_PORTAL: fx.spawn('smoke', x + R(), y + 0.8, z + R()); break;
      case END_GATEWAY: {
        // EndGatewayBlock.animateTick: a speck of the portal for every face that shows, flung out across the middle of one side
        const w = g.world; let n = 0;
        for (const [dx, dy, dz] of [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]]) { const o = w.getState(x + dx, y + dy, z + dz); if (b.stateBlock[o] !== b.stateBlock[s] && !(g.info.flags[o] & F.SOLID_RENDER)) n++; }
        for (let i = 0; i < n; i++) {
          let px = x + R(), pz = z + R(), xa = (R() - 0.5) * 0.5, za = (R() - 0.5) * 0.5;
          const py = y + R(), ya = (R() - 0.5) * 0.5, flip = Math.floor(R() * 2) * 2 - 1;
          if (R() < 0.5) { pz = z + 0.5 + 0.25 * flip; za = Math.fround(R()) * 2 * flip; } else { px = x + 0.5 + 0.25 * flip; xa = Math.fround(R()) * 2 * flip; }
          fx.spawn('portal', px, py, pz, xa, ya, za);
        }
        break;
      }
      case FIRE: {
        if (Math.floor(R() * 24) === 0) g.sounds.play('block.fire.ambient', 1 + R(), R() * 0.7 + 0.3, [x + 0.5, y + 0.5, z + 0.5]);
        // BaseFireBlock.animateTick: fire on the ground smokes from its upper half; fire that clings to what burns, from those faces
        const rules = g.sim.rules, w = g.world, burn = (bx: number, by: number, bz: number) => (b.name(s) === 'soul_fire' ? true : rules.canBurn(w.getState(bx, by, bz)));
        const below = w.getState(x, y - 1, z);
        if (burn(x, y - 1, z) || ((g.info.sturdy[below] >> 1) & 1) === 1) { for (let i = 0; i < 3; i++) fx.spawn('large_smoke', x + R(), y + R() * 0.5 + 0.5, z + R()); break; }
        if (burn(x - 1, y, z)) for (let i = 0; i < 2; i++) fx.spawn('large_smoke', x + R() * 0.1, y + R(), z + R());
        if (burn(x + 1, y, z)) for (let i = 0; i < 2; i++) fx.spawn('large_smoke', x + 1 - R() * 0.1, y + R(), z + R());
        if (burn(x, y, z - 1)) for (let i = 0; i < 2; i++) fx.spawn('large_smoke', x + R(), y + R(), z + R() * 0.1);
        if (burn(x, y, z + 1)) for (let i = 0; i < 2; i++) fx.spawn('large_smoke', x + R(), y + R(), z + 1 - R() * 0.1);
        if (burn(x, y + 1, z)) for (let i = 0; i < 2; i++) fx.spawn('large_smoke', x + R(), y + 1 - R() * 0.1, z + R());
        break;
      }
      case CAMPFIRE: {
        if (Math.floor(R() * 10) === 0) g.sounds.play('block.campfire.crackle', 0.5 + R(), R() * 0.7 + 0.6, [x + 0.5, y + 0.5, z + 0.5]);
        if (b.name(s) === 'campfire' && Math.floor(R() * 5) === 0) fx.spawn('lava', x + 0.5, y + 0.5, z + 0.5, R() / 2, 5.0e-5, R() / 2);
        break;
      }
      case LEAVES: {
        const below = g.world.getState(x, y - 1, z), name = b.name(s);
        // LeavesBlock.makeDrippingWaterParticles: rain on the leaves drips from under them, unless a solid floor is right there
        if (g.weather.rainingAt(x, y + 1, z) && Math.floor(R() * 15) === 1 && (!(g.info.flags[below] & F.CAN_OCCLUDE) || ((g.info.sturdy[below] >> 1) & 1) !== 1)) fx.spawn('dripping_water', x + R(), y - 0.05, z + R());
        // AmbientLeavesBlockSoundPlayer (the poplars'): one time in 300 their rustle, with a natural log beside them and three
        // more of the same leaves around
        if (POPLARS.has(name) && Math.floor(R() * 300) === 0) {
          const logs = g.sim.rules.tag('required_for_poplar_leaf_ambience'); let nLogs = 0, nLeaves = 0;
          for (const [dx, dz] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
            const n = g.world.getState(x + dx, y, z + dz);
            if (logs[n]) nLogs++;
            if (b.stateBlock[n] === b.stateBlock[s]) nLeaves++;
            if (nLogs === 1 && nLeaves === 3) { g.sounds.play('block.poplar_leaves.ambient', 1, 1, [x, y, z]); break; }
          }
        }
        // FallingParticlesLeavesBlock.makeFallingLeavesParticles: now and then a leaf falls from under leaves with nothing full below
        const fall = LEAF_FALL[name];
        if (fall && !(Math.fround(R()) >= fall[0]) && !this.collisionTopFull(below)) {
          let rgb: number[] | undefined;
          if (fall[2] === 'tint') { const c = fx.blockTint(s, x, y, z); if (c >= 0) rgb = [((c >> 16) & 255) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255]; }
          else if (fall[2] !== 0) { const c = fall[2]; rgb = [((c >> 16) & 255) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255]; }
          fx.spawn(fall[1], x + R(), y - 0.05, z + R(), 0, 0, 0, rgb);
        }
        break;
      }
      case ROD: {
        // LightningRodBlock.animateTick: the rod on top of its column sparks in a thunderstorm, more often as the cycle of 200 ticks goes on
        if (!g.weather.isThundering() || Math.floor(R() * 200) > g.gameTime % 200) break;
        let top = 319; while (top > y && g.info.flags[g.world.getState(x, top, z)] & F.AIR) top--;
        if (top !== y) break;
        const f = b.get(s, 'facing'); g.weather.sparks(x, y, z, f === 'east' || f === 'west' ? 0 : f === 'north' || f === 'south' ? 2 : 1, 1, 2);
        break;
      }
      case PORTAL: {
        // NetherPortalBlock.animateTick: now and then its hum, and four specks drifting out across it
        if (Math.floor(R() * 100) === 0) g.sounds.play('block.portal.ambient', 0.5, R() * 0.4 + 0.8, [x + 0.5, y + 0.5, z + 0.5]);
        const w = g.world, portal = (q: number) => this.kinds[q] === PORTAL;
        for (let i = 0; i < 4; i++) {
          let px = x + R(), py = y + R(), pz = z + R(), xa = (R() - 0.5) * 0.5, ya = (R() - 0.5) * 0.5, za = (R() - 0.5) * 0.5;
          const flip = Math.floor(R() * 2) * 2 - 1;
          if (!portal(w.getState(x - 1, y, z)) && !portal(w.getState(x + 1, y, z))) { px = x + 0.5 + 0.25 * flip; xa = R() * 2 * flip; }
          else { pz = z + 0.5 + 0.25 * flip; za = R() * 2 * flip; }
          void py;
          fx.spawn('portal', px, py, pz, xa, ya, za);
        }
        break;
      }
      // CryingObsidianBlock.animateTick: one time in five a tear on a side (not the top) that is open
      case CRYING_OBSIDIAN: {
        if (Math.floor(R() * 5) !== 0) break;
        const d = Math.floor(R() * 6); if (d === 1) break;
        const st = DIR6[d], n = g.world.getState(x + st[0], y + st[1], z + st[2]);
        if ((g.info.flags[s] & F.CAN_OCCLUDE) && ((g.info.sturdy[n] >> (d ^ 1)) & 1) === 1) break;
        fx.spawn('dripping_obsidian_tear', x + (st[0] === 0 ? R() : 0.5 + st[0] * 0.6), y + (st[1] === 0 ? R() : 0.5 + st[1] * 0.6), z + (st[2] === 0 ? R() : 0.5 + st[2] * 0.6));
        break;
      }
      // BubbleColumnBlock.animateTick: bubbles rising (two) or a whirl sinking, and now and then their sound
      case BUBBLE_COLUMN: {
        const f = Math.fround;
        if (b.get(s, 'drag') === 'true') {
          fx.spawn('current_down', x + 0.5, y + 0.8, z, 0, 0, 0, undefined, 0.5, ALWAYS_SHOW);
          if (Math.floor(R() * 200) === 0) g.sounds.play('block.bubble_column.whirlpool_ambient', f(0.2 + f(R()) * 0.2), f(0.9 + f(R()) * 0.15), [x, y, z]);
        } else {
          fx.spawn('bubble_column_up', x + 0.5, y, z + 0.5, 0, 0.04, 0, undefined, 0.5, ALWAYS_SHOW);
          fx.spawn('bubble_column_up', x + f(R()), y + f(R()), z + f(R()), 0, 0.04, 0, undefined, 0.5, ALWAYS_SHOW);
          if (Math.floor(R() * 200) === 0) g.sounds.play('block.bubble_column.upwards_ambient', f(0.2 + f(R()) * 0.2), f(0.9 + f(R()) * 0.15), [x, y, z]);
        }
        break;
      }
      // FallingBlock.animateTick (and BrushableBlock's): dust falls from under it where there is room below
      case FALLING: case BRUSHABLE: case SAND: {
        if (Math.floor(R() * 16) === 0 && this.free(g.world.getState(x, y - 1, z))) { const c = this.dustColor(s); fx.spawn('falling_dust', x + R(), y - 0.05, z + R(), 0, 0, 0, [((c >> 16) & 255) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255]); }
        // AmbientDesertBlockSoundsPlayer.playAmbientSandSounds: sand open to the sky in a desert now and then
        if (kind === SAND && (g.world.getState(x, y + 1, z) === 0) && Math.floor(R() * 2100) === 0 && this.desertSand(x, y, z)) g.sounds.play('block.sand.idle', 1, 1, [x, y, z]);
        break;
      }
      // AmbientDesertBlockSoundsPlayer: a dead bush (less often on red sand and terracotta) and dry grass on the desert's
      // ground; the dry grass is heard where the player is
      case DEAD_BUSH: {
        if (Math.floor(R() * 130) !== 0) break;
        const under = b.name(g.world.getState(x, y - 1, z));
        if ((under === 'red_sand' || g.sim.rules.tag('terracotta')[g.world.getState(x, y - 1, z)]) && Math.floor(R() * 3) !== 0) break;
        if (this.desertGround(x, y - 1, z)) g.sounds.play('block.deadbush.idle', 1, 1, [x, y, z]);
        break;
      }
      case DRY_GRASS: if (Math.floor(R() * 200) === 0 && this.desertGround(x, y - 1, z)) g.sounds.play('block.dry_grass.ambient', 1, 1); break;
      // EnderChestBlock.animateTick: three specks of the portal drifting across it
      case ENDER_CHEST:
        for (let i = 0; i < 3; i++) {
          const fx2 = Math.floor(R() * 2) * 2 - 1, fz = Math.floor(R() * 2) * 2 - 1, f = Math.fround;
          fx.spawn('portal', x + 0.5 + 0.25 * fx2, y + f(R()), z + 0.5 + 0.25 * fz, f(R()) * fx2, (f(R()) - 0.5) * 0.125, f(R()) * fz);
        }
        break;
      // EnchantingTableBlock.animateTick: glyphs fly in from the bookshelves that power it
      case ENCHANTING_TABLE: {
        const rules = g.sim.rules, provider = rules.tag('enchantment_power_provider'), transmitter = rules.tag('enchantment_power_transmitter'), w = g.world, f = Math.fround;
        for (const o of BOOKSHELF_OFFSETS) {
          if (Math.floor(R() * 16) !== 0 || !provider[w.getState(x + o[0], y + o[1], z + o[2])] || !transmitter[w.getState(x + Math.trunc(o[0] / 2), y + o[1], z + Math.trunc(o[2] / 2))]) continue;
          fx.spawn('enchant', x + 0.5, y + 2, z + 0.5, o[0] + f(R()) - 0.5, o[1] - f(R()) - 1, o[2] + f(R()) - 0.5);
        }
        break;
      }
      // FireflyBushBlock.animateTick: at night now and then its sound where it is open to the sky; fireflies about it in the dark
      case FIREFLY_BUSH: {
        const w = g.world;
        if (Math.floor(R() * 30) === 0 && g.env.point('audio/firefly_bush_sounds', g.biomeIndexAt(x, y, z), g.dayTime) && g.mobs.heightNoLeavesAt(x, z) <= y) g.sounds.play('block.firefly_bush.idle', 1, 1, [x + 0.5, y + 0.5, z + 0.5]);
        const l = w.getLight(x, y, z), raw = l < 0 ? 15 : Math.max(l & 15, (l >> 4) - g.skyDarken());
        if (raw <= 13 && R() <= 0.7) fx.spawn('firefly', x + R() * 10 - 5, y + R() * 5, z + R() * 10 - 5);
        break;
      }
      // HangingMossBlock.animateTick: one time in 500 its sound under pale oak
      case HANGING_MOSS: {
        if (Math.floor(R() * 500) !== 0) break;
        const above = g.world.getState(x, y + 1, z);
        if (g.sim.rules.tag('pale_oak_logs')[above] || b.name(above) === 'pale_oak_leaves') g.sounds.play('block.pale_hanging_moss.idle', 1, 1, [x, y, z]);
        break;
      }
      // LeverBlock.animateTick: a powered lever now and then a small red speck at its tip
      case LEVER: {
        if (Math.fround(R()) >= 0.25) break;
        const face = b.get(s, 'face'), facing = b.get(s, 'facing') ?? 'north', opp = FACE_STEP[OPPOSITE[facing]], conn = face === 'ceiling' ? FACE_STEP.down : face === 'floor' ? FACE_STEP.up : FACE_STEP[facing], oc = [-conn[0], -conn[1], -conn[2]];
        fx.spawn('dust', x + 0.5 + 0.1 * opp[0] + 0.2 * oc[0], y + 0.5 + 0.1 * opp[1] + 0.2 * oc[1], z + 0.5 + 0.1 * opp[2] + 0.2 * oc[2], 0, 0, 0, REDSTONE, 0.5);
        break;
      }
      // MyceliumBlock.animateTick: one time in ten a grey speck over it
      case MYCELIUM: if (Math.floor(R() * 10) === 0) fx.spawn('mycelium', x + R(), y + 1.1, z + R()); break;
      // RedStoneOreBlock.animateTick: a lit ore gives off red specks on every face that shows
      case REDSTONE_ORE:
        for (let d = 0; d < 6; d++) {
          const st = DIR6[d]; if (g.info.flags[g.world.getState(x + st[0], y + st[1], z + st[2])] & F.SOLID_RENDER) continue;
          fx.spawn('dust', x + (st[0] ? 0.5 + 0.5625 * st[0] : Math.fround(R())), y + (st[1] ? 0.5 + 0.5625 * st[1] : Math.fround(R())), z + (st[2] ? 0.5 + 0.5625 * st[2] : Math.fround(R())), 0, 0, 0, REDSTONE);
        }
        break;
      // RedstoneWireBlock.animateTick: powered dust gives off specks of its colour along its lines (up the side it climbs)
      case REDSTONE_WIRE: {
        const col = WIRE_COLORS[+(b.get(s, 'power') ?? 0)], f = Math.fround;
        const line = (side: number[], along: number[], from: number, to: number) => {
          const span = to - from; if (f(R()) >= f(0.2 * span)) return;
          const pos = from + span * f(R());
          fx.spawn('dust', x + 0.5 + 0.4375 * side[0] + pos * along[0], y + 0.5 + 0.4375 * side[1] + pos * along[1], z + 0.5 + 0.4375 * side[2] + pos * along[2], 0, 0, 0, col);
        };
        for (const h of ['north', 'east', 'south', 'west']) {
          const c = b.get(s, h), hs = FACE_STEP[h];
          if (c === 'up') { line(hs, FACE_STEP.up, -0.5, 0.5); line(FACE_STEP.down, hs, 0, 0.5); }
          else if (c === 'side') line(FACE_STEP.down, hs, 0, 0.5);
          else line(FACE_STEP.down, hs, 0, 0.3);
        }
        break;
      }
      // RepeaterBlock.animateTick: a powered repeater gives off a speck by its torch or the one its delay sets
      case REPEATER: {
        const st = FACE_STEP[b.get(s, 'facing') ?? 'north'], px = x + 0.5 + (R() - 0.5) * 0.2, py = y + 0.4 + (R() - 0.5) * 0.2, pz = z + 0.5 + (R() - 0.5) * 0.2;
        const off = (R() < 0.5 ? (+(b.get(s, 'delay') ?? 1)) * 2 - 1 : -5) / 16;
        fx.spawn('dust', px + off * st[0], py, pz + off * st[2], 0, 0, 0, REDSTONE);
        break;
      }
      // PotentSulfurBlock.animateTick: under still water, bubbles rise from it, and now and then its gas is heard
      case POTENT_SULFUR: {
        // (and the block entity of a block the world was generated with)
        g.survival.blockEntities.ensure(x, y, z);
        const above = g.world.getState(x, y + 1, z), fl = g.info.fluid[above];
        if ((fl & 3) !== 1 || !(fl & 4)) break;
        for (let i = 0; i < 2; i++) fx.spawn('sulfur_bubbles', x + Math.fround(R()), y + 1 + Math.fround(R()), z + Math.fround(R()), 0, 0, 0, undefined, 1, ALWAYS_SHOW);
        if (Math.floor(R() * 10) === 0) g.sounds.play('block.potent_sulfur.noxious_gas', 1, 1, [x, y, z]);
        break;
      }
      // WitherRoseBlock.animateTick: wisps of smoke from about its middle
      case WITHER_ROSE: {
        const sh = g.info.shapes[g.info.outline[s]]; let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
        for (let k = 0; k < sh.length; k += 6) { x0 = Math.min(x0, sh[k]); x1 = Math.max(x1, sh[k + 3]); z0 = Math.min(z0, sh[k + 2]); z1 = Math.max(z1, sh[k + 5]); }
        const cx = x + (sh.length ? (x0 + x1) / 2 : 0.5), cz = z + (sh.length ? (z0 + z1) / 2 : 0.5);
        for (let i = 0; i < 3; i++) if (R() < 0.5) fx.spawn('smoke', cx + R() / 5, y + (0.5 - R()), cz + R() / 5);
        break;
      }
      // WetSpongeBlock.animateTick: water drips from an open side (not the top)
      case WET_SPONGE: {
        const d = Math.floor(R() * 6); if (d === 1) break;
        const st = DIR6[d], n = g.world.getState(x + st[0], y + st[1], z + st[2]);
        if ((g.info.flags[s] & F.CAN_OCCLUDE) && ((g.info.sturdy[n] >> (d ^ 1)) & 1) === 1) break;
        let px = x, py = y, pz = z;
        if (d === 0) { py -= 0.05; px += R(); pz += R(); }
        else { py += R() * 0.8; if (st[0] !== 0) { pz += R(); px += st[0] > 0 ? 1.1 : 0.05; } else { px += R(); pz += st[2] > 0 ? 1.1 : 0.05; } }
        fx.spawn('dripping_water', px, py, pz);
        break;
      }
      case LAVA: {
        // LavaFluid.animateTick: pops and sparks where there is air above
        const above = g.world.getState(x, y + 1, z);
        if (above !== 0 && !(g.info.flags[above] & F.AIR)) break;
        if (Math.floor(R() * 100) === 0) {
          const px = x + R(), pz = z + R();
          fx.spawn('lava', px, y + 1, pz);
          g.sounds.play('block.lava.pop', 0.2 + R() * 0.2, 0.9 + R() * 0.15, [px, y + 1, pz]);
        }
        if (Math.floor(R() * 200) === 0) g.sounds.play('block.lava.ambient', 0.2 + R() * 0.2, 0.9 + R() * 0.15, [x, y, z]);
        break;
      }
    }
  }
}
// DustParticleOptions.REDSTONE
const REDSTONE = [1, 0, 0];
/** Direction.values(): down, up, north, south, west, east */
const DIR6 = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]];
const OPPOSITE: Record<string, string> = { north: 'south', south: 'north', east: 'west', west: 'east', up: 'down', down: 'up' };
