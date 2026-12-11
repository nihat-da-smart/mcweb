// ClientLevel.animateTick: every tick the client looks at 1334 random blocks around the player and lets them show their
// little effects (Block.animateTick, FluidState.animateTick): torch flames and smoke, burning furnaces, fire, lava.
import type { Game } from '../engine/game';
import { F } from '../shared/stateinfo';

const NONE = 0, TORCH = 1, WALL_TORCH = 2, REDSTONE_TORCH = 3, REDSTONE_WALL_TORCH = 4, FURNACE = 5, SMOKER = 6, BLAST_FURNACE = 7, FIRE = 8, CAMPFIRE = 9, LAVA = 10, LEAVES = 11, ROD = 12, PORTAL = 13, BREWING = 14,
  END_PORTAL = 15, END_GATEWAY = 16, END_ROD = 17, ANCHOR = 18, HIVE = 19, CANDLE = 20, HEART = 21, EYEBLOSSOM = 22, SCULK = 23, DRIPSTONE = 24, DRIED_GHAST = 25, SPORE = 26;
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
      // SpeleothemBlock.isFreeHangingStalactite (only pointed dripstone drips)
      else if (name === 'pointed_dripstone' && b.get(s, 'vertical_direction') === 'down' && b.get(s, 'thickness') === 'tip' && b.get(s, 'waterlogged') === 'false') kinds[s] = DRIPSTONE;
      else if (name === 'dried_ghast') kinds[s] = DRIED_GHAST;
      else if (name === 'spore_blossom') kinds[s] = SPORE;
      // TorchBlock.flameParticle
      if (kinds[s] === TORCH || kinds[s] === WALL_TORCH) this.flame[name] = name.startsWith('soul') ? 'soul_fire_flame' : name.startsWith('copper') ? 'copper_fire_flame' : 'flame';
    }
  }
  tick() {
    const g = this.game, p = g.player, w = g.world, kinds = this.kinds, xt = Math.floor(p.x), yt = Math.floor(p.y), zt = Math.floor(p.z), ri = (n: number) => Math.floor(Math.random() * n);
    const flags = g.info.flags, fx = g.effects, R = Math.random;
    for (let i = 0; i < 1334; i++) {
      const r = i & 1 ? 32 : 16, x = xt + ri(r) - ri(r), y = yt + ri(r) - ri(r), z = zt + ri(r) - ri(r), s = w.getState(x, y, z);
      if (s !== 0 && kinds[s] !== NONE) this.animate(kinds[s], s, x, y, z);
      // ClientLevel.doAnimateTick: the biome's own particles in whatever is not a full block (ash, spores)
      if (!(flags[s] & F.FULL_COLLISION)) { const l = this.particlesAt(x, y, z); for (const e of l) if (Math.fround(R()) <= e.p) fx.spawn(e.type, x + R(), y + R(), z + R()); }
    }
  }
  private partsEnv: unknown = null; private partsByBiome = new Map<number, { type: string; p: number }[]>();
  /** the visual/ambient_particles of the biome a block is in, kept per biome */
  private particlesAt(x: number, y: number, z: number): { type: string; p: number }[] {
    const g = this.game; if (this.partsEnv !== g.env) { this.partsEnv = g.env; this.partsByBiome.clear(); }
    const b = g.world.biomeQuart(x >> 2, y >> 2, z >> 2); let l = this.partsByBiome.get(b);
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
        // LeavesBlock.makeDrippingWaterParticles: rain on the leaves drips from under them, unless a solid floor is right there
        if (!g.weather.rainingAt(x, y + 1, z) || Math.floor(R() * 15) !== 1) break;
        const below = g.world.getState(x, y - 1, z);
        if (!(g.info.flags[below] & F.CAN_OCCLUDE) || ((g.info.sturdy[below] >> 1) & 1) !== 1) fx.spawn('dripping_water', x + R(), y - 0.05, z + R());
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
