// Monster spawners (SpawnerBlockEntity with BaseSpawner): the mob a spawner holds, spawned around it while a player is
// within 16 blocks, the delay between the rounds, the smoke and flames, and the little mob that spins inside it
// (SpawnerRenderer).
import type { Game } from '../engine/game';
import type { BlockEntity } from './blockentity';
import type { Mob } from './mobs/entity';
import { noCollision } from './mobs/physics';
import { F } from '../shared/stateinfo';
import { Pose } from '../engine/pose';

/** BaseSpawner's saved fields (Delay, SpawnData, MinSpawnDelay, MaxSpawnDelay, SpawnCount, MaxNearbyEntities, RequiredPlayerRange, SpawnRange) */
export interface SpawnerData { delay: number; id: string | null; min: number; max: number; count: number; maxNear: number; range: number; spawnRange: number }
/** what only the client keeps: the spin of the mob inside, its own countdown and the mob drawn there */
interface ClientState { spin: number; oSpin: number; delay: number; display: Mob | null; displayId: string | null }

const short = (id: string) => (id.startsWith('minecraft:') ? id.slice(10) : id);

export class Spawners {
  private client = new WeakMap<BlockEntity, ClientState>();
  constructor(private game: Game) {}
  static create(id: string | null): SpawnerData { return { delay: 20, id, min: 200, max: 800, count: 4, maxNear: 6, range: 16, spawnRange: 4 }; }
  data(e: BlockEntity): SpawnerData { return (e.spawner ??= Spawners.create(null)); }
  private state(e: BlockEntity): ClientState {
    let c = this.client.get(e);
    if (!c) { c = { spin: 0, oSpin: 0, delay: this.data(e).delay, display: null, displayId: null }; this.client.set(e, c); }
    return c;
  }
  /** BaseSpawner.setEntityId (a spawn egg used on it): the mob it holds from now on */
  setEntityId(e: BlockEntity, id: string) {
    this.data(e).id = short(id);
    const c = this.state(e); c.display = null; c.displayId = null;
    this.game.world.markUnsaved(e.x, e.z);
  }
  /** Level.hasNearbyAlivePlayer: a living player (not a spectator) closer than the range to the middle of the block */
  private nearPlayer(e: BlockEntity, range: number): boolean {
    const g = this.game, p = g.player;
    if (g.survival.dead || g.survival.spectator) return false;
    const dx = p.x - e.x - 0.5, dy = p.y - e.y - 0.5, dz = p.z - e.z - 0.5;
    return range < 0 || dx * dx + dy * dy + dz * dz < range * range;
  }
  /** BaseSpawner.delay: the next round after 10 to 40 seconds (the client counts from the shortest delay) */
  private delay(e: BlockEntity, d: SpawnerData) {
    d.delay = d.max <= d.min ? d.min : d.min + Math.floor(Math.random() * (d.max - d.min));
    this.state(e).delay = d.min;
    this.game.world.markUnsaved(e.x, e.z);
  }
  tick(e: BlockEntity) {
    const d = this.data(e);
    this.serverTick(e, d);
    this.clientTick(e, d);
  }
  /** BaseSpawner.serverTick: a round of up to four mobs once the countdown is over */
  private serverTick(e: BlockEntity, d: SpawnerData) {
    const g = this.game, mobs = g.mobs;
    if (!this.nearPlayer(e, d.range) || !g.rules.spawnerBlocksWork || !mobs) return;
    if (d.delay === -1) this.delay(e, d);
    if (d.delay > 0) { d.delay--; return; }
    const def = d.id ? mobs.defs[d.id] : undefined;
    // EntityType.by: an empty spawner, or a kind that does not exist here
    if (!def) { this.delay(e, d); return; }
    const w = g.world, R = Math.random;
    let delayed = false;
    for (let c = 0; c < d.count; c++) {
      const x = e.x + (R() - R()) * d.spawnRange + 0.5, y = e.y + Math.floor(R() * 3) - 1, z = e.z + (R() - R()) * d.spawnRange + 0.5;
      // EntityType.getSpawnAABB: room for it there
      const hw = def.width / 2, box = [x - hw, y, z - hw, x + hw, y + def.height, z + hw];
      if (!noCollision(w, g.blocks, g.info, box)) continue;
      // SpawnPlacements.checkSpawnRules with EntitySpawnReason.SPAWNER: monsters need the dark (not the ground), the rest their own rules
      const bx = Math.floor(x), by = Math.floor(y), bz = Math.floor(z);
      if (!mobs.spawnerRuleOk(def, bx, by, bz)) continue;
      // the mobs of the same kind around it (the box of the spawner grown by the spawn range)
      const r = d.spawnRange;
      let near = 0;
      for (const o of mobs.list) if (o.alive && o.def.type === def.type && o.x + o.width / 2 > e.x - r && o.x - o.width / 2 < e.x + 1 + r && o.y + o.height > e.y - r && o.y < e.y + 1 + r && o.z + o.width / 2 > e.z - r && o.z - o.width / 2 < e.z + 1 + r) near++;
      if (near >= d.maxNear) { this.delay(e, d); return; }
      // Mob.checkSpawnObstruction: no liquid, nobody in the way
      if (mobs.obstructed(def, box)) continue;
      // finalizeSpawn (a spawn data with only the id), looking a random way
      const m = mobs.spawn(def.type, x, y, z, false, R() * 360);
      if (!m) { this.delay(e, d); return; }
      // PathfinderMob.checkSpawnRules: how it likes the spot (monsters the dark)
      if (m.walkTargetValue(bx, by, bz) < 0) { const i = mobs.list.indexOf(m); if (i >= 0) mobs.list.splice(i, 1); continue; }
      // levelEvent 2004: smoke and flames all around the spawner; GameEvent.ENTITY_PLACE where the mob is, by it; Mob.spawnAnim:
      // the puff around the mob
      this.burst(e);
      g.vibes.atBlock('entity_place', bx, by, bz, m);
      mobs.poof(m);
      delayed = true;
    }
    if (delayed) this.delay(e, d);
  }
  /** LevelEventHandler 2004 */
  private burst(e: BlockEntity) {
    const fx = this.game.effects, R = Math.random;
    for (let i = 0; i < 20; i++) {
      const x = e.x + 0.5 + (R() - 0.5) * 2, y = e.y + 0.5 + (R() - 0.5) * 2, z = e.z + 0.5 + (R() - 0.5) * 2;
      fx.spawn('smoke', x, y, z, 0, 0, 0); fx.spawn('flame', x, y, z, 0, 0, 0);
    }
  }
  /** BaseSpawner.clientTick: smoke and a flame inside, and the mob spins faster as the next round comes */
  private clientTick(e: BlockEntity, d: SpawnerData) {
    const c = this.state(e);
    if (!this.nearPlayer(e, d.range)) { c.oSpin = c.spin; return; }
    if (!this.display(e)) return;
    const fx = this.game.effects, R = Math.random, x = e.x + R(), y = e.y + R(), z = e.z + R();
    fx.spawn('smoke', x, y, z, 0, 0, 0); fx.spawn('flame', x, y, z, 0, 0, 0);
    if (c.delay > 0) c.delay--;
    c.oSpin = c.spin;
    c.spin = (c.spin + Math.fround(1000 / (c.delay + 200))) % 360;
  }
  /** BaseSpawner.getOrCreateDisplayEntity: the mob drawn inside (null when the spawner is empty) */
  display(e: BlockEntity): Mob | null {
    const c = this.state(e), id = this.data(e).id;
    if (!id) return null;
    if (c.display && c.displayId === id) return c.display;
    c.display = this.game.mobs?.display(id) ?? null; c.displayId = id;
    return c.display;
  }
  /**
   * TrialSpawnerRenderer.extractSpawnerData and SpawnerRenderer.submitEntityInSpawner: the mob in the middle of the cage,
   * turned by the spin, tipped back and made small (a big mob smaller still)
   */
  drawAll(cx: number, cy: number, cz: number, partial: number) {
    const g = this.game;
    for (const e of g.survival.blockEntities.spawnerList()) {
      if (Math.abs(e.x + 0.5 - cx) > 64 || Math.abs(e.y + 0.5 - cy) > 64 || Math.abs(e.z + 0.5 - cz) > 64) continue;
      const m = this.display(e); if (!m) continue;
      const c = this.state(e), spin = (c.oSpin + (c.spin - c.oSpin) * partial) * 10;
      let scale = 0.53125; const max = Math.max(m.width, m.height); if (max > 1) scale /= max;
      const P = this.pose; P.reset();
      P.translate(e.x - cx + 0.5, e.y - cy + 0.4, e.z - cz + 0.5); P.rotate(1, spin); P.translate(0, -0.2, 0); P.rotate(0, -30); P.scale(scale, scale, scale);
      g.mobRenderer.draw(m, g.special.batches, 0, 0, 0, partial, g.world.getLight(e.x, e.y, e.z), { m: P.m.slice(), bodyRot: 0, headYaw: 0, xRot: 0 });
    }
  }
  private pose = new Pose();
  /** the spawner's mob kind for a tooltip or a debug screen */
  idOf(e: BlockEntity): string | null { return this.data(e).id; }
  /** MinecartSpawner.tick: the cart's spawner works as one at the block the cart is in (its own client state kept with the cart) */
  private carts = new WeakMap<object, BlockEntity>();
  cartTick(c: { x: number; y: number; z: number; spawner?: SpawnerData }) {
    if (!c.spawner) return;
    let e = this.carts.get(c); if (!e) this.carts.set(c, (e = { type: 'spawner', x: 0, y: 0, z: 0 }));
    e.x = Math.floor(c.x); e.y = Math.floor(c.y); e.z = Math.floor(c.z); e.spawner = c.spawner;
    this.tick(e);
  }
  /** a block's state is a spawner (SpawnerBlock) */
  isSpawner(state: number): boolean { return (this.game.info.flags[state] & F.AIR) === 0 && this.game.blocks.name(state) === 'spawner'; }
}

