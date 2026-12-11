// Creaking hearts (CreakingHeartBlock, CreakingHeartBlockEntity). A heart between two pale oak logs of its axis is dormant
// by day and awake by night (gameplay/creaking_active); without those logs it is uprooted and does nothing. Awake, with a
// player within 32 blocks, it raises a creaking within sixteen blocks to guard it, and sends it back into the ground at
// dawn, when it strays more than 34 blocks or when a player is stuck inside it. A player's blow on its creaking makes it
// call out (trails of orange and grey between them, a sound drawing nearer) and grow resin on the logs around it. Broken,
// its creaking twitches and crumbles, and a natural heart gives experience. A comparator reads how near its creaking is.
import type { Game } from '../engine/game';
import type { BlockEntity } from './blockentity';
import type { HurtSource } from './mobs/entity';
import { Creaking } from './mobs/creaking';
import { collisionFaceFull } from './mobs/shulker';
import { noCollision } from './mobs/physics';
import { F } from '../shared/stateinfo';

const f = Math.fround;
const DIRS: [number, number, number][] = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]];
const FACES = ['down', 'up', 'north', 'south', 'west', 'east'];
const AXIS_DIRS: Record<string, number[]> = { x: [4, 5], y: [0, 1], z: [2, 3] };
/** Util.shuffledCopy of the six directions */
const shuffled = (): number[] => { const a = [0, 1, 2, 3, 4, 5]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t; } return a; };

export class CreakingHearts {
  /** the creaking each heart guards while both are loaded (the block entity keeps only its uuid) */
  private guards = new WeakMap<BlockEntity, Creaking>();
  private logTag: Uint8Array | null = null; private leafTag: Uint8Array | null = null;
  constructor(private g: Game) {}
  private get bes() { return this.g.survival.blockEntities; }
  /** EnvironmentAttributes.CREAKING_ACTIVE */
  active(): boolean { return !!this.g.env.get('gameplay/creaking_active', 1); }
  private isLog(s: number): boolean { this.logTag ??= this.g.sim.rules.tag('pale_oak_logs'); return this.logTag[s] === 1; }
  private isLeaves(s: number): boolean { this.leafTag ??= this.g.sim.rules.tag('leaves'); return this.leafTag[s] === 1; }
  isHeart(s: number): boolean { return this.g.info.isA(this.g.blocks.name(s), 'CreakingHeartBlock'); }
  /** CreakingHeartBlock.hasRequiredLogs: a pale oak log of the same axis at both ends */
  hasLogs(s: number, x: number, y: number, z: number): boolean {
    const b = this.g.blocks, w = this.g.world, axis = b.get(s, 'axis') ?? 'y';
    for (const d of AXIS_DIRS[axis]) { const n = w.getState(x + DIRS[d][0], y + DIRS[d][1], z + DIRS[d][2]); if (!this.isLog(n) || b.get(n, 'axis') !== axis) return false; }
    return true;
  }
  /** isSurroundedByLogs: pale oak logs on all six sides */
  surrounded(x: number, y: number, z: number): boolean {
    const w = this.g.world;
    for (const d of DIRS) if (!this.isLog(w.getState(x + d[0], y + d[1], z + d[2]))) return false;
    return true;
  }
  /** CreakingHeartBlock.updateState: an uprooted heart that has its logs wakes (or lies dormant by day) */
  updateState(s: number, x: number, y: number, z: number): number {
    const b = this.g.blocks;
    return this.hasLogs(s, x, y, z) && b.get(s, 'creaking_heart_state') === 'uprooted' ? b.with(s, 'creaking_heart_state', this.active() ? 'awake' : 'dormant') : s;
  }

  // ---------------- the creaking it guards
  /** getCreakingProtector: the creaking (found again by its uuid); one that cannot be found is let go after thirty ticks */
  private protector(e: BlockEntity): Creaking | null {
    if (!e.creaking) return null;
    const c = this.guards.get(e);
    if (c) {
      if (!c.removed) return c;
      this.guards.delete(e); e.heartAge = 0;
    }
    const found = this.g.mobs.list.find((m) => m instanceof Creaking && !m.removed && m.data.uuid === e.creaking) as Creaking | undefined;
    if (found) { this.guards.set(e, found); return found; }
    if ((e.heartAge ?? 0) >= 30) this.clear(e);
    return null;
  }
  private setGuard(e: BlockEntity, c: Creaking) {
    c.data.uuid ??= Math.random().toString(36).slice(2) + Date.now().toString(36);
    e.creaking = c.data.uuid as string; this.guards.set(e, c); this.g.world.markUnsaved(e.x, e.z);
  }
  private clear(e: BlockEntity) { delete e.creaking; this.guards.delete(e); this.g.world.markUnsaved(e.x, e.z); }
  /** isProtector, for a creaking bound to the heart at a position (a heart whose chunk is not loaded is not asked) */
  protects(x: number, y: number, z: number, m: Creaking): boolean {
    if (!this.g.world.isLoaded(x, z)) return true;
    const e = this.bes.get(x, y, z);
    return !!e && e.type === 'creaking_heart' && this.protector(e) === m;
  }
  /** the middle of a creaking's box */
  private centre(c: Creaking): number[] { const b = c.box(); return [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2]; }
  /** distanceToCreaking: from the middle of the heart's floor */
  private distance(e: BlockEntity): number { const c = this.protector(e); return c ? Math.sqrt(c.distSq(e.x + 0.5, e.y, e.z + 0.5)) : 0; }
  /**
   * removeProtector: without a damage source the creaking simply crumbles (dawn, too far away, a player stuck in it, the
   * heart gone some other way); with one it dies of it, twitching for two seconds before it crumbles
   */
  removeProtector(e: BlockEntity, src?: HurtSource) {
    const c = this.protector(e); if (!c) return;
    if (!src) c.tearDown(); else c.heartBroken(src);
    this.clear(e);
  }
  /** computeAnalogOutputSignal: 15 with its creaking beside it, down to 0 at 32 blocks */
  private computeSignal(e: BlockEntity): number {
    if (!e.creaking || !this.protector(e)) return 0;
    return 15 - Math.floor((Math.min(Math.max(this.distance(e), 0), 32) / 32) * 15);
  }
  /** getAnalogOutputSignal: nothing from an uprooted heart */
  signal(s: number, x: number, y: number, z: number): number {
    if (this.g.blocks.get(s, 'creaking_heart_state') === 'uprooted') return 0;
    const e = this.bes.get(x, y, z); return e?.type === 'creaking_heart' ? e.signal ?? 0 : 0;
  }

  // ---------------- every tick
  /** CreakingHeartBlockEntity.serverTick (an uprooted heart has no ticker) */
  tick(e: BlockEntity) {
    const g = this.g, w = g.world, b = g.blocks;
    const s = w.getState(e.x, e.y, e.z);
    if (!this.isHeart(s) || b.get(s, 'creaking_heart_state') === 'uprooted') return;
    e.heartAge = (e.heartAge ?? 0) + 1;
    const sig = this.computeSignal(e);
    if ((e.signal ?? 0) !== sig) { e.signal = sig; g.sim.updateNeighbourForOutputSignal(e.x, e.y, e.z, b.stateBlock[s]); }
    // the call after a blow: trails both ways for its first half, and every half second the sound, nearer to the heart each time
    const em = e.emitter ?? 0;
    if (em > 0) {
      if (em > 50) { this.trails(e, 1, true); this.trails(e, 1, false); }
      if (em % 10 === 0 && e.emitterTarget) {
        const c = this.protector(e); if (c) e.emitterTarget = this.centre(c);
        const t = e.emitterTarget, progress = f(0.2 + (0.8 * (100 - em)) / 100);
        const sx = (e.x + 0.5 - t[0]) * progress + t[0], sy = (e.y + 0.5 - t[1]) * progress + t[1], sz = (e.z + 0.5 - t[2]) * progress + t[2];
        g.sounds.play('block.creaking_heart.hurt', em / 2 / 100 + 0.5, 1, [Math.floor(sx) + 0.5, Math.floor(sy) + 0.5, Math.floor(sz) + 0.5]);
      }
      e.emitter = em - 1;
    }
    // every 20 to 24 ticks: the state, then a creaking to raise or to send back
    const ticker = e.ticker ?? 0; e.ticker = ticker - 1;
    if (ticker >= 0) return;
    e.ticker = Math.floor(Math.random() * 5) + 20;
    const ns = this.creakingState(s, e);
    if (ns !== s) { g.sim.setBlock(e.x, e.y, e.z, ns, 3); if (b.get(ns, 'creaking_heart_state') === 'uprooted') return; }
    if (!e.creaking) {
      const p = g.player, sv = g.survival;
      if (b.get(ns, 'creaking_heart_state') === 'awake' && g.mobs.world.spawningMonsters() && g.mobs.world.difficultyId() !== 0 && !sv.dead && !sv.spectator && (p.x - (e.x + 0.5)) ** 2 + (p.y - (e.y + 0.5)) ** 2 + (p.z - (e.z + 0.5)) ** 2 < 32 * 32) {
        const c = this.spawnProtector(e);
        if (c) { this.setGuard(e, c); c.playSound('entity.creaking.spawn'); g.sounds.play('block.creaking_heart.spawn', 1, 1, [e.x + 0.5, e.y + 0.5, e.z + 0.5]); }
      }
    } else {
      const c = this.protector(e);
      if (c && ((!this.active() && !c.data.persistent) || this.distance(e) > 34 || c.playerIsStuckInYou())) this.removeProtector(e);
    }
  }
  /** updateCreakingState: uprooted without its logs (unless it still has a creaking), else awake by night and dormant by day */
  private creakingState(s: number, e: BlockEntity): number {
    const b = this.g.blocks;
    if (!this.hasLogs(s, e.x, e.y, e.z) && !e.creaking) return b.with(s, 'creaking_heart_state', 'uprooted');
    return b.with(s, 'creaking_heart_state', this.active() ? 'awake' : 'dormant');
  }
  /**
   * spawnProtector (SpawnUtil.trySpawnMob, five tries within sixteen blocks across and eight up or down, on top of something
   * whose top is whole and is not leaves, with room for it): the creaking appears in a puff, bound to the heart
   */
  private spawnProtector(e: BlockEntity): Creaking | null {
    const g = this.g, w = g.world, info = g.info, mw = g.mobs.world, R = (lo: number, hi: number) => lo + Math.floor(Math.random() * (hi - lo + 1));
    for (let i = 0; i < 5; i++) {
      const x = e.x + R(-16, 16), z = e.z + R(-16, 16); let y = e.y + 8;
      // moveToPossibleSpawnPosition with ON_TOP_OF_COLLIDER_NO_LEAVES
      let above = w.getState(x, y, z), found = false;
      for (let k = 8; k >= -8; k--) {
        y--; const cur = w.getState(x, y, z);
        if (info.collision[above] === 0 && !this.isLeaves(cur) && collisionFaceFull(mw, cur, 1)) { y++; found = true; break; }
        above = cur;
      }
      if (!found) continue;
      const box = [x + 0.05, y, z + 0.05, x + 0.95, y + 2.7, z + 0.95];
      if (!noCollision(w, g.blocks, info, box)) continue;
      // Mob.checkSpawnObstruction: no liquid in its box
      let wet = false;
      for (let bx = Math.floor(box[0]); bx <= Math.floor(box[3]) && !wet; bx++) for (let by = Math.floor(box[1]); by <= Math.floor(box[4]) && !wet; by++) for (let bz = Math.floor(box[2]); bz <= Math.floor(box[5]); bz++) if (info.fluid[w.getState(bx, by, bz)] & 3) { wet = true; break; }
      if (wet) continue;
      const m = g.mobs.spawn('creaking', x + 0.5, y, z + 0.5, false, Math.random() * 360, undefined, 'triggered');
      if (!(m instanceof Creaking)) { if (m) m.removed = true; continue; }
      m.playSound(m.soundOf('ambient'));
      m.poof(); m.setTransient([e.x, e.y, e.z]);
      // (GameEvent.ENTITY_PLACE where it stands, by it)
      m.gameEvent('entity_place');
      return m;
    }
    return null;
  }
  /**
   * creakingHurt: a player struck its creaking. Unless it is calling already: twenty grey trails from the creaking to the
   * heart, two or three clumps of resin on the logs around an awake heart, and a call that lasts five seconds.
   */
  creakingHurt(x: number, y: number, z: number) {
    const e = this.bes.get(x, y, z); if (!e || e.type !== 'creaking_heart') return;
    const c = this.protector(e); if (!c || (e.emitter ?? 0) > 0) return;
    const g = this.g;
    this.trails(e, 20, false);
    if (g.blocks.get(g.world.getState(x, y, z), 'creaking_heart_state') === 'awake') {
      const n = 2 + Math.floor(Math.random() * 2);
      for (let i = 0; i < n; i++) { const p = this.spreadResin(e); if (p) { g.sounds.play('block.resin.place', 1, 1, [p[0] + 0.5, p[1] + 0.5, p[2] + 0.5]); g.vibes.atBlock('block_place', p[0], p[1], p[2], null, g.world.getState(x, y, z)); } }
    }
    e.emitter = 100; e.emitterTarget = this.centre(c);
  }
  /**
   * spreadResin: breadth first through the pale oak logs joined to the heart (two steps, 64 at most), the first free side
   * of a log (air, or a water source) gets a face of resin
   */
  private spreadResin(e: BlockEntity): number[] | null {
    const g = this.g, w = g.world, b = g.blocks, clump = b.block('resin_clump');
    const queue: [number, number, number, number][] = [[e.x, e.y, e.z, 0]], seen = new Set<string>();
    let count = 0;
    while (queue.length) {
      const [x, y, z, depth] = queue.shift()!, k = x + ',' + y + ',' + z;
      if (seen.has(k)) continue; seen.add(k);
      // the node: anything but a log is passed through; a log grows resin on a free side if it can, and the search stops
      if (this.isLog(w.getState(x, y, z))) {
        for (const d of shuffled()) {
          const nx = x + DIRS[d][0], ny = y + DIRS[d][1], nz = z + DIRS[d][2];
          let ns = w.getState(nx, ny, nz);
          if (g.info.flags[ns] & F.AIR) ns = b.id('resin_clump');
          else if (b.name(ns) === 'water' && (g.info.fluid[ns] & 4)) ns = b.id('resin_clump', { waterlogged: 'true' });
          const face = FACES[d ^ 1];
          if (b.stateBlock[ns] === clump && b.get(ns, face) !== 'true') { g.sim.setBlock(nx, ny, nz, b.with(ns, face, 'true'), 3); return [nx, ny, nz]; }
        }
      }
      if (++count >= 64) return null;
      if (depth < 2) for (const d of shuffled()) { const nx = x + DIRS[d][0], ny = y + DIRS[d][1], nz = z + DIRS[d][2]; if (this.isLog(w.getState(nx, ny, nz))) queue.push([nx, ny, nz, depth + 1]); }
    }
    return null;
  }
  /** emitParticles: trails between a random point in the creaking's box and one in the heart, orange to it or grey from it */
  private trails(e: BlockEntity, count: number, towards: boolean) {
    const c = this.protector(e); if (!c) return;
    const color = towards ? 0xfc7812 : 0x5f5f5f, R = Math.random;
    for (let i = 0; i < count; i++) {
      const bb = c.box();
      let a = [bb[0] + R() * (bb[3] - bb[0]), bb[1] + R() * (bb[4] - bb[1]), bb[2] + R() * (bb[5] - bb[2])], d = [e.x + R(), e.y + R(), e.z + R()];
      if (towards) { const t = a; a = d; d = t; }
      this.g.effects.trail(a[0], a[1], a[2], d[0], d[1], d[2], color, Math.floor(R() * 40) + 10);
    }
  }

  // ---------------- eyeblossoms
  /**
   * EyeblossomBlock.tryChangingState: a flower that is not as gameplay/eyeblossom_open says turns into the other kind with
   * a little trail rising from it (orange as it opens, grey as it closes), and the same flowers within three blocks across
   * and two up or down follow, the further off the later. A random tick gives the long sound, a neighbour's the short one.
   * FlowerPotBlock.randomTick: one in a pot changes on its own.
   */
  eyeblossom(s: number, x: number, y: number, z: number, random: boolean) {
    const g = this.g, b = g.blocks, name = b.name(s), potted = name.startsWith('potted_');
    if (!name.endsWith('_eyeblossom')) return;
    const open = name.endsWith('open_eyeblossom'), v = g.env.get('gameplay/eyeblossom_open', 1), should = v === true ? true : v === false ? false : open;
    if (should === open) return;
    g.sim.setBlock(x, y, z, b.id((potted ? 'potted_' : '') + (open ? 'closed_eyeblossom' : 'open_eyeblossom')), 3);
    // (EyeblossomBlock.tryChangingState: GameEvent.BLOCK_CHANGE with the state it had)
    if (!potted) g.vibes.atBlock('block_change', x, y, z, null, s);
    // Type.spawnTransformParticle of the new kind
    const R = Math.random, life = 0.5 + R(), vx = R() - 0.5, vy = R() + 1, vz = R() - 0.5;
    g.effects.trail(x + 0.5, y + 0.5, z + 0.5, x + 0.5 + vx * life, y + 0.5 + vy * life, z + 0.5 + vz * life, open ? 0x5f5f5f : 0xfc7812, Math.trunc(20 * life));
    if (!potted) {
      const w = g.world, block = b.stateBlock[s];
      for (let dx = -3; dx <= 3; dx++) for (let dy = -2; dy <= 2; dy++) for (let dz = -3; dz <= 3; dz++) {
        if (w.getState(x + dx, y + dy, z + dz) !== s) continue;
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz), lo = Math.trunc(d * 5), hi = Math.trunc(d * 10);
        g.sim.scheduleBlockTick(x + dx, y + dy, z + dz, block, lo + Math.floor(R() * (hi - lo + 1)));
      }
    }
    g.sim.sound(`block.eyeblossom.${open ? 'close' : 'open'}${random || potted ? '_long' : ''}`, x, y, z);
  }

  // ---------------- the heart broken
  /** the natural heart's experience (tryAwardExperience: not for a creative player) */
  private award(s: number, x: number, y: number, z: number) {
    // (Block.popExperience: nothing without the game rule block_drops)
    if (this.g.blocks.get(s, 'natural') !== 'true' || !this.g.rules.blockDrops) return;
    this.g.survival.orbs.award(x + 0.5, y + 0.5, z + 0.5, 20 + Math.floor(Math.random() * 5));
  }
  /** CreakingHeartBlock.playerWillDestroy: the creaking dies of the player's attack */
  playerWillDestroy(x: number, y: number, z: number, s: number, creative: boolean) {
    const e = this.bes.get(x, y, z); if (!e || e.type !== 'creaking_heart') return;
    this.removeProtector(e, { by: this.g.mobs.world.player });
    if (!creative && !this.g.survival.spectator) this.award(s, x, y, z);
  }
  /** CreakingHeartBlock.onExplosionHit: the creaking dies of the explosion; a player behind it gets the experience */
  exploded(x: number, y: number, z: number, s: number, owner: { isPlayer?: boolean } | null) {
    const e = this.bes.get(x, y, z); if (!e || e.type !== 'creaking_heart') return;
    this.removeProtector(e, { by: (owner as HurtSource['by']) ?? null });
    if (owner?.isPlayer && !this.g.survival.creative) this.award(s, x, y, z);
  }
}
