// Potent sulfur and its geysers (PotentSulfurBlock, PotentSulfurBlockEntity). Under still water the block gives off a gas
// that sickens whatever breathes it at the surface; above lava it is a geyser that erupts without end, above magma one that
// rests and erupts by turns (each geyser keeps its own rhythm, from the world seed and its place); an erupting geyser
// throws up whatever is in its column of water and air.
import type { Game } from '../engine/game';
import type { BlockEntity } from './blockentity';
import { F } from '../shared/stateinfo';
import { clipLine } from './mobs/physics';
import { Xoroshiro, nextIntBetweenInclusive } from '../gen/random';

/** PotentSulfurBlockEntity.GEYSER_SALT */
const GEYSER_SALT = -904011478n;
/** what the sounds of a geyser starting and erupting are (GEYSER_ERUPTION_START and _ACTIVE, GEYSER_CONTINUOUS_...) */
const START = { erupting: 'block.potent_sulfur.geyser_eruption', continuous: 'block.potent_sulfur.geyser_continuous_eruption' };
const ACTIVE = { erupting: 'block.potent_sulfur.geyser_eruption_active', continuous: 'block.potent_sulfur.geyser_continuous_eruption_active' };

export class Geysers {
  constructor(private g: Game) {}
  private state(x: number, y: number, z: number): number { return this.g.world.getState(x, y, z); }
  /** isGeyserPassableBlock: air and water, or a block without collision */
  passable(s: number): boolean {
    const info = this.g.info;
    return !!(info.flags[s] & F.AIR) || this.g.blocks.name(s) === 'water' || info.collision[s] === 0;
  }
  private waterSource(s: number): boolean { const fl = this.g.info.fluid[s]; return (fl & 3) === 1 && !!(fl & 4); }
  /**
   * findNoxiousGasSourceBlock: up through the still water over the block (four blocks of it at most, through what has no
   * collision) to the first block of air or of nothing solid; null for no such surface
   */
  source(x: number, y: number, z: number): number | null {
    for (let py = y + 1; py <= y + 5; py++) {
      const s = this.state(x, py, z);
      if (!this.waterSource(s) || (this.g.blocks.name(s) !== 'water' && !this.passable(s))) return (this.g.info.flags[s] & F.AIR) || this.passable(s) ? py : null;
    }
    return null;
  }
  /**
   * canBeReachedByNoxiousGas: the point is in no solid block, within three blocks of the middle of the surface block, with
   * still water under it, and nothing solid between there and the water under the surface block
   */
  canReach(x: number, sy: number, z: number, px: number, py: number, pz: number): boolean {
    if (!this.passable(this.state(Math.floor(px), Math.floor(py), Math.floor(pz)))) return false;
    if ((px - x - 0.5) ** 2 + (py - sy - 0.5) ** 2 + (pz - z - 0.5) ** 2 > 9) return false;
    if (!this.waterSource(this.state(Math.floor(px), Math.floor(py - 1), Math.floor(pz)))) return false;
    const g = this.g;
    return !clipLine(g.world, g.blocks, g.info, x + 0.5, sy - 0.5, z + 0.5, px, py - 1, pz);
  }
  /** a potent sulfur block changed state (PotentSulfurBlock.onPlace, validBlockState's resetCountdown) */
  changed(e: BlockEntity | null, x: number, y: number, z: number, old: string | undefined, now: string) {
    const g = this.g;
    if (e && (now === 'dormant' || now === 'erupting') && old !== 'dormant' && old !== 'erupting') e.countdown = -1;
    if (old === now || (now !== 'erupting' && now !== 'continuous')) return;
    // (the block event that starts the plume, the sound, GameEvent.BLOCK_ACTIVATE)
    if (e) e.eruptionTick = g.sim.gameTime;
    g.sounds.play(START[now], 1, 1, [x + 0.5, y + 0.5, z + 0.5]);
    g.vibes.atBlock('block_activate', x, y, z, null, this.state(x, y, z));
  }
  /** the tickers of the block entity for the state the block is in (the game's and the client's) */
  tick(e: BlockEntity) {
    const g = this.g, s = this.state(e.x, e.y, e.z);
    if (g.blocks.name(s) !== 'potent_sulfur') return;
    // (BlockEntity.setLevel: the plume's clock starts with the block entity)
    e.eruptionTick ??= g.sim.gameTime;
    const st = g.blocks.get(s, 'potent_sulfur_state') ?? 'dry';
    if (st === 'dry') return;
    if (st === 'wet' || st === 'dormant') {
      if (st === 'dormant') this.countdown(e, s, st);
      this.nausea(e); this.gasCloud(e);
    } else {
      this.plume(e, st as 'erupting' | 'continuous'); this.launch(e);
      if (st === 'erupting') this.countdown(e, s, st);
    }
  }
  /** SERVER_NAUSEA_EFFECT_TICKER: twice a second, nausea for four seconds to the living near the surface that breathe the gas */
  private nausea(e: BlockEntity) {
    const g = this.g; if (g.sim.gameTime % 10 !== 0) return;
    const sy = this.source(e.x, e.y, e.z); if (sy === null) return;
    const box = [e.x - 2.5, sy, e.z - 2.5, e.x + 3.5, sy + 1, e.z + 3.5];
    const hit = (b: number[]) => b[0] < box[3] && b[3] > box[0] && b[1] < box[4] && b[4] > box[1] && b[2] < box[5] && b[5] > box[2];
    const sv = g.survival, p = g.player;
    if (!sv.dead && !sv.spectator && hit(p.box()) && this.canReach(e.x, sy, e.z, p.x, p.y + p.eyeHeight, p.z)) sv.effects.add({ id: 'nausea', dur: 80, amp: 0, ambient: true, particles: true });
    for (const m of g.mobs.list) if (m.alive && !m.removed && hit(m.box()) && this.canReach(e.x, sy, e.z, m.x, m.y + m.eyeHeight, m.z)) m.effects.add({ id: 'nausea', dur: 80, amp: 0, ambient: true, particles: true });
  }
  /** CLIENT_NOXIOUS_GAS_TICKER: once a second a cloud of the gas over the surface */
  private gasCloud(e: BlockEntity) {
    const g = this.g; if (g.sim.gameTime % 20 !== 0 || !this.near(e)) return;
    const sy = this.source(e.x, e.y, e.z); if (sy === null) return;
    g.effects.spawn('noxious_gas_cloud', e.x + 0.5, sy + 0.5, e.z + 0.5);
  }
  /** CLIENT_GEYSER_PLUME_TICKER: from the start of an eruption, a plume every second and its sound every two */
  private plume(e: BlockEntity, st: 'erupting' | 'continuous') {
    const g = this.g, sy = this.source(e.x, e.y, e.z); if (sy === null) return;
    const t = g.sim.gameTime - (e.eruptionTick ?? g.sim.gameTime);
    if (t % 20 === 0 && this.near(e)) g.effects.spawn('geyser', e.x + 0.5, sy, e.z + 0.5, 0, 0, 0, undefined, sy - e.y - 1);
    if (t % 40 === 0) g.sounds.play(ACTIVE[st], 1, 1, [e.x + 0.5, sy + 0.5, e.z + 0.5]);
  }
  /** EntityTypeTags.NOT_AFFECTED_BY_GEYSERS */
  private immune(type: string): boolean { return (this.g.survival.gameData.entityTags?.['not_affected_by_geysers'] ?? []).includes(type); }
  /** particles only within 32 blocks of the camera (LevelRenderer.addParticleInternal) */
  private near(e: BlockEntity): boolean { const p = this.g.player; return (p.x - e.x - 0.5) ** 2 + (p.y - e.y) ** 2 + (p.z - e.z - 0.5) ** 2 <= 1024 + 256; }
  /**
   * SERVER_WAITING_COUNTDOWN_TICKER: once a second; a geyser at rest waits ten seconds a block of water above the first and
   * fifteen to thirty more, an erupting one erupts a second a block of water above the first and one or two more (the same
   * every time for the same geyser: the random of its place); then it turns
   */
  private countdown(e: BlockEntity, s: number, st: string) {
    const g = this.g; if (g.sim.gameTime % 20 !== 0) return;
    const sy = this.source(e.x, e.y, e.z); if (sy === null) return;
    if ((e.countdown ?? -1) <= 0) {
      const water = sy - e.y - 1, r = Xoroshiro.fromSeed(BigInt.asIntN(64, g.seed ^ GEYSER_SALT)).forkPositional().at(e.x, e.y, e.z);
      if (st === 'dormant') e.countdown = 10 * (water - 1) + nextIntBetweenInclusive(r, 15, 30);
      else { r.nextInt(); e.countdown = water - 1 + nextIntBetweenInclusive(r, 1, 2); }
    }
    if (e.countdown! > 0) e.countdown!--;
    if (e.countdown === 0) {
      const next = st === 'dormant' ? 'erupting' : 'dormant';
      g.sim.setBlock(e.x, e.y, e.z, g.blocks.with(s, 'potent_sulfur_state', next), 3);
      if (next === 'dormant') g.vibes.atBlock('block_deactivate', e.x, e.y, e.z, null, s);
    }
  }
  /**
   * LAUNCH_ENTITY_TICKER: what is in the column above an erupting geyser (six blocks a block of water, up to the first
   * solid block) is pushed up while it rises slower than its speed limit; its fall is mostly forgotten
   */
  private launch(e: BlockEntity) {
    const g = this.g, sy = this.source(e.x, e.y, e.z); if (sy === null) return;
    const water = sy - e.y - 1, max = 6 * water; let height = 0;
    while (height < max && this.passable(this.state(e.x, e.y + 1 + height, e.z))) height++;
    if (height <= 0) return;
    const box = [e.x, e.y + 1, e.z, e.x + 1, e.y + 1 + height, e.z + 1], limit = Math.fround(0.3) + water * 0.1;
    const hit = (b: number[]) => b[0] < box[3] && b[3] > box[0] && b[1] < box[4] && b[4] > box[1] && b[2] < box[5] && b[5] > box[2];
    const sv = g.survival, p = g.player;
    // (Entity.checkFallDistanceAccumulation: what is not falling fast keeps at most a block of its fall)
    if (!sv.dead && !sv.spectator && hit(p.box())) {
      if (p.vy > -0.5 && p.fallDistance > 1) p.fallDistance = 1;
      if (!p.flying && !p.vehicle && p.vy < limit) p.vy += Math.fround(0.2);
    }
    for (const m of g.mobs.list) {
      if (!m.alive || m.removed || !hit(m.box())) continue;
      if (m.vy > -0.5 && m.fallDistance > 1) m.fallDistance = 1;
      if (!m.vehicle && !this.immune(m.def.type) && m.vy < limit) m.vy += Math.fround(0.2);
    }
    for (const it of sv.entities.items) if (!it.dead && hit([it.x - 0.125, it.y, it.z - 0.125, it.x + 0.125, it.y + 0.25, it.z + 0.125]) && it.vy < limit) it.vy += Math.fround(0.2);
    for (const o of sv.orbs.list) if (hit([o.x - 0.25, o.y, o.z - 0.25, o.x + 0.25, o.y + 0.5, o.z + 0.25]) && o.vy < limit) o.vy += Math.fround(0.2);
  }
}
