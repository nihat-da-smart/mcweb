// The End's crystals (EndCrystal) and the dragon fight (EnderDragonFight): the dragon is called when a player first comes
// near the middle of the End, the exit portal waits unlit under the podium, the crystals on the spikes heal the dragon
// and blow up when struck; once the dragon dies the portal opens, the egg appears on top the first time and a new
// gateway out to the islands opens on a ring around the middle.
import type { Game } from '../engine/game';
import { endSpikes } from '../gen/feat/end';
import { LegacyRandom } from '../gen/random';
import { F } from '../shared/stateinfo';
import type { Mob } from './mobs/entity';
import { type EnderDragon, HOLDING_PATTERN } from './mobs/dragon';
import { END } from './portal';

/** EndCrystal: a crystal on its base (or without), with the block its beam points at; `respawn`: one of the four of a dragon's respawn */
export interface Crystal { id: number; x: number; y: number; z: number; time: number; showBottom: boolean; beam: number[] | null; invulnerable: boolean; dead: boolean; respawn?: boolean }
/** DragonRespawnStage */
type Stage = 'start' | 'preparing_to_summon_pillars' | 'summoning_pillars' | 'summoning_dragon' | 'end';
const HORIZONTAL: [number, number][] = [[0, -1], [1, 0], [0, 1], [-1, 0]];
/** what the dragon asks of its fight */
export interface DragonFightRef {
  aliveCrystals(): number; crystals(): Crystal[]; updateDragon(d: Mob): void; setDragonKilled(d: Mob): void; previouslyKilled(): boolean;
}

export class EndFight implements DragonFightRef {
  list: Crystal[] = []; private nextId = 1;
  needsStateScanning = true; dragonKilled = false; hasPreviouslyKilledDragon = false;
  exitPortal: number[] | null = null; gateways: number[] = []; private dragonId: number | null = null;
  private alive = 0; private ticksSinceDragonSeen = 0; private ticksSinceCrystalsScanned = 0; private ticksSinceLastPlayerScan = 21;
  /** ServerBossEvent: whether the player sees the bar, and how full it is */
  bar = { visible: false, progress: 1, near: false };
  /** the respawn of the dragon in progress: its stage, the ticks in that stage */
  respawnStage: Stage | null = null; respawnTime = 0;
  constructor(private game: Game) {}

  // ---------------- saving
  save(): unknown {
    return {
      c: this.list.filter((c) => !c.dead).map((c) => ({ p: [c.x, c.y, c.z], b: c.showBottom ? 1 : 0, t: c.beam, i: c.invulnerable ? 1 : 0, r: c.respawn ? 1 : undefined })),
      f: { scan: this.needsStateScanning, killed: this.dragonKilled, prev: this.hasPreviouslyKilledDragon, exit: this.exitPortal, gw: this.gateways, rs: this.respawnStage ?? undefined, rt: this.respawnTime, pg: this.pendingGateways.length ? this.pendingGateways : undefined },
    };
  }
  /** what a dimension's save holds; `pending` are the crystals world generation placed before there were crystals */
  load(o: any, pending: any[]) {
    this.list = []; this.dragonId = null; this.alive = 0; this.bar.visible = false;
    const f = o?.f ?? {};
    this.needsStateScanning = f.scan ?? true; this.dragonKilled = !!f.killed; this.hasPreviouslyKilledDragon = !!f.prev;
    this.exitPortal = Array.isArray(f.exit) ? f.exit : null; this.gateways = Array.isArray(f.gw) ? f.gw : [];
    this.respawnStage = typeof f.rs === 'string' ? f.rs : null; this.respawnTime = f.rt ?? 0; this.pendingGateways = Array.isArray(f.pg) ? f.pg : [];
    for (const c of Array.isArray(o?.c) ? o.c : []) if (Array.isArray(c.p)) { const k = this.add(c.p[0], c.p[1], c.p[2], c.b !== 0, c.t ?? null, !!c.i); if (c.r) k.respawn = true; }
    for (const e of pending) this.addFromGen(e);
  }
  /** a crystal of a spike, as EndSpikeFeature left it */
  addFromGen(e: any) { this.add(e.x, e.y, e.z, e.nbt?.ShowBottom !== false, Array.isArray(e.nbt?.BeamTarget) ? e.nbt.BeamTarget : null, !!e.nbt?.Invulnerable); }
  add(x: number, y: number, z: number, showBottom = true, beam: number[] | null = null, invulnerable = false): Crystal {
    const c: Crystal = { id: this.nextId++, x, y, z, time: Math.floor(Math.random() * 100000), showBottom, beam, invulnerable, dead: false };
    this.list.push(c); return c;
  }

  // ---------------- crystals
  /** EndCrystal.tick: in the End a crystal keeps a fire burning where it is */
  private tickCrystals() {
    const g = this.game, w = g.world;
    for (const c of this.list) {
      if (c.dead) continue;
      c.time++;
      if (g.dim !== END) continue;
      const x = Math.floor(c.x), y = Math.floor(c.y), z = Math.floor(c.z);
      if (!w.isLoaded(x, z)) continue;
      if (g.info.flags[w.getState(x, y, z)] & F.AIR) g.sim.setBlock(x, y, z, g.sim.fire.stateAt(x, y, z), 3);
    }
    if (this.list.some((c) => c.dead)) this.list = this.list.filter((c) => !c.dead);
  }
  /** the box of a crystal (two blocks wide and high, standing on its spot) */
  box(c: Crystal): number[] { return [c.x - 1, c.y, c.z - 1, c.x + 1, c.y + 2, c.z + 1]; }
  /** GameRenderer.pick against the crystals */
  pick(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, reach: number): { crystal: Crystal; dist: number } | null {
    let best: Crystal | null = null, bd = reach;
    for (const c of this.list) {
      if (c.dead || Math.abs(c.x - ox) > reach + 2 || Math.abs(c.z - oz) > reach + 2) continue;
      const t = rayBox(ox, oy, oz, dx, dy, dz, this.box(c), bd); if (t >= 0 && t < bd) { bd = t; best = c; }
    }
    return best ? { crystal: best, dist: bd } : null;
  }
  /**
   * EndCrystal.hurtServer: anything but the dragon (and an explosion, which only takes it away) makes it blow up, six blocks
   * strong; the fight hears of it (the dragon is hurt when it was healing from it)
   */
  hurt(c: Crystal, by: 'player' | Mob | null, explosion = false, creative = false): boolean {
    if (c.dead || (c.invulnerable && !creative) || (by && by !== 'player' && by.def.type === 'ender_dragon')) return false;
    c.dead = true;
    const g = this.game;
    if (!explosion) g.mobs.explode({ x: c.x, y: c.y, z: c.z, radius: 6, kind: 'block', owner: by === 'player' ? g.mobs.world.player : by ?? null });
    this.onCrystalDestroyed(c, by);
    return true;
  }

  // ---------------- the fight (EnderDragonFight)
  /** the dragons of the dimension (ServerLevel.getDragons) */
  private dragons(): Mob[] { return this.game.mobs.list.filter((m) => m.def.type === 'ender_dragon' && !m.removed); }
  tick() {
    const g = this.game;
    this.tickCrystals();
    if (g.dim !== END || !g.spawned) { this.bar.visible = false; return; }
    if (this.pendingGateways.length) this.placeGateways();
    // updatePlayers: the player counts within 192 blocks of the middle at y 128
    if (++this.ticksSinceLastPlayerScan >= 20) {
      const p = g.player, d2 = p.x * p.x + (p.y - 128) ** 2 + p.z * p.z;
      this.bar.near = !g.survival.dead && d2 <= 192 * 192; this.ticksSinceLastPlayerScan = 0;
    }
    this.bar.visible = this.bar.near && !this.dragonKilled;
    // TicketType.DRAGON: with a player near, the middle of the island stays loaded wherever the player is (the rings the
    // dragon flies on and the spikes; the game keeps nine chunks around, four are enough for those)
    g.world.ticket = this.bar.near ? { cx: 0, cz: 0, r: 4 } : null;
    if (!this.bar.near || !this.arenaLoaded()) return;
    if (this.needsStateScanning) { this.scanState(); this.needsStateScanning = false; }
    if (this.respawnStage) {
      const crystals = this.list.filter((c) => c.respawn && !c.dead);
      if (!crystals.length) { this.abortRespawn(); return; }
      this.respawnTick(crystals, this.respawnTime++);
    }
    if (!this.dragonKilled) {
      if (this.dragonId === null || ++this.ticksSinceDragonSeen >= 1200) { this.findOrCreateDragon(); this.ticksSinceDragonSeen = 0; }
      if (++this.ticksSinceCrystalsScanned >= 100) { this.updateCrystalCount(); this.ticksSinceCrystalsScanned = 0; }
    }
  }
  /** isArenaLoaded: the chunks of the middle are there (the game waits for 17 x 17; here the ones near the podium) */
  private arenaLoaded(): boolean {
    const w = this.game.world;
    for (let x = -2; x <= 2; x++) for (let z = -2; z <= 2; z++) if (!w.isLoaded(x * 16, z * 16)) return false;
    return true;
  }
  /** scanState: a world seen for the first time: a lit exit portal means the dragon died before, else an unlit one is made */
  private scanState() {
    const active = this.findExitPortal(true);
    if (active) this.hasPreviouslyKilledDragon = true;
    else { this.hasPreviouslyKilledDragon = false; if (!this.findExitPortal(false)) this.spawnExitPortal(false); }
    const d = this.dragons();
    if (!d.length) this.dragonKilled = true;
    else { this.dragonId = d[0].id; this.dragonKilled = false; if (!active) { d[0].removed = true; this.dragonId = null; } }
    if (!this.hasPreviouslyKilledDragon && this.dragonKilled) this.dragonKilled = false;
  }
  private findOrCreateDragon() {
    const d = this.dragons();
    if (!d.length) this.createNewDragon(); else this.dragonId = d[0].id;
  }
  /** createNewDragon: 128 blocks over the middle, circling */
  private createNewDragon() {
    const g = this.game, m = g.mobs.spawn('ender_dragon', 0, 128, 0, false, Math.random() * 360) as EnderDragon | null;
    if (!m) return;
    m.setPhase(HOLDING_PATTERN);
    this.dragonId = m.id;
  }
  /** the podium spot: the top of the middle column (Heightmap MOTION_BLOCKING_NO_LEAVES at the origin) */
  podium(): [number, number, number] { return [0, this.game.mobs.world.heightAt(0, 0), 0]; }
  /** findExitPortal: an exit portal around the middle (with its end portal blocks when `active`) */
  private findExitPortal(active: boolean): boolean {
    const w = this.game.world, b = this.game.blocks;
    const top = this.game.mobs.world.heightAt(0, 0);
    for (let y = top; y >= w.minY; y--) {
      if (b.name(w.getState(0, y, 0)) !== 'bedrock') continue;
      // the pillar's foot: bedrock under it in a ring; the portal blocks one ring in
      let ring = 0, portal = 0;
      for (let dx = -3; dx <= 3; dx++) for (let dz = -3; dz <= 3; dz++) { const d = dx * dx + dz * dz; const n = b.name(w.getState(dx, y, dz)); if (d > 6.25 && d <= 12.25 && n === 'bedrock') ring++; if (d > 0 && d <= 6.25 && n === 'end_portal') portal++; }
      if (ring >= 8) { this.exitPortal ??= [0, y, 0]; return active ? portal > 0 : true; }
    }
    return false;
  }
  /** spawnExitPortal: under the podium (down through bedrock to 63 at the lowest), EndPodiumFeature lit or not */
  spawnExitPortal(active: boolean) {
    const g = this.game, w = g.world, b = g.blocks;
    if (!this.exitPortal) {
      let y = g.mobs.world.heightAt(0, 0) - 1;
      while (b.name(w.getState(0, y, 0)) === 'bedrock' && y > 63) y--;
      this.exitPortal = [0, Math.max(w.minY + 1, y), 0];
    }
    const [ox, oy, oz] = this.exitPortal, sim = g.sim;
    const set = (x: number, y: number, z: number, s: number, drop: boolean) => {
      if (drop) { if (b.stateBlock[w.getState(x, y, z)] === b.stateBlock[s]) return; sim.destroyBlock(x, y, z, true); }
      sim.setBlock(x, y, z, s, 3);
    };
    const bedrock = b.id('bedrock'), stone = b.id('end_stone'), portal = b.id('end_portal');
    for (let z = oz - 4; z <= oz + 4; z++) for (let y = oy - 1; y <= oy + 32; y++) for (let x = ox - 4; x <= ox + 4; x++) {
      const d2 = (x - ox) ** 2 + (y - oy) ** 2 + (z - oz) ** 2, rim = d2 < 6.25;
      if (!(rim || d2 < 12.25)) continue;
      if (y < oy) { if (rim) set(x, y, z, bedrock, false); else set(x, y, z, stone, active); }
      else if (y > oy) set(x, y, z, 0, active);
      else if (!rim) set(x, y, z, bedrock, false);
      else set(x, y, z, active ? portal : 0, active);
    }
    for (let y = 0; y < 4; y++) sim.setBlock(ox, oy + y, oz, bedrock, 3);
    for (const [dx, dz, f] of [[0, -1, 'north'], [1, 0, 'east'], [0, 1, 'south'], [-1, 0, 'west']] as const) sim.setBlock(ox + dx, oy + 2, oz + dz, b.with(b.id('wall_torch'), 'facing', f), 3);
  }
  /** EndSpike.getTopBoundingBox: the column of a spike, every crystal whose box reaches into it */
  private onSpike(s: { x: number; z: number; radius: number }, c: Crystal): boolean { return !c.dead && c.x - 1 < s.x + s.radius && c.x + 1 > s.x - s.radius && c.z - 1 < s.z + s.radius && c.z + 1 > s.z - s.radius; }
  /** updateCrystalCount: the crystals still on the spikes */
  private updateCrystalCount() {
    this.alive = 0;
    for (const s of endSpikes(this.game.seed)) for (const c of this.list) if (this.onSpike(s, c)) this.alive++;
  }

  // ---------------- the respawn (EnderDragonFight.tryRespawn, DragonRespawnStage)
  /** tryRespawn: with a dead dragon and a crystal on each of the four sides of the exit portal (three blocks out, a block up), it begins */
  tryRespawn() {
    if (!this.dragonKilled || this.respawnStage) return;
    if (!this.exitPortal && !this.findExitPortal(false)) this.spawnExitPortal(true);
    const e = this.exitPortal; if (!e) return;
    const found: Crystal[] = [];
    for (const [dx, dz] of HORIZONTAL) {
      const bx = e[0] + dx * 3, by = e[1] + 1, bz = e[2] + dz * 3;
      const here = this.list.filter((c) => !c.dead && c.x - 1 < bx + 1 && c.x + 1 > bx && c.y < by + 1 && c.y + 2 > by && c.z - 1 < bz + 1 && c.z + 1 > bz);
      if (!here.length) return;
      found.push(...here);
    }
    // respawnDragon: the portal goes out (the podium without its portal)
    for (const c of found) c.respawn = true;
    this.respawnStage = 'start'; this.respawnTime = 0;
    this.spawnExitPortal(false);
  }
  /** setRespawnStage: the next stage (from its first tick); at the end a new dragon */
  private setRespawnStage(st: Stage) {
    this.respawnTime = 0;
    if (st === 'end') {
      this.respawnStage = null; this.dragonKilled = false; this.createNewDragon();
      // SUMMONED_ENTITY for the players of the fight (within 192 blocks of the middle)
      const g = this.game, p = g.player, d = g.mobs.list.find((m) => m.id === this.dragonId);
      if (d && p.x * p.x + p.z * p.z <= 192 * 192) g.advancements.entityOnly('summoned_entity', g.advancements.mobEnt(d));
    }
    else this.respawnStage = st;
  }
  /** abortRespawnSequence: a crystal of the respawn is gone; the portal opens again */
  private abortRespawn() {
    this.respawnStage = null; this.respawnTime = 0;
    for (const c of this.list) c.respawn = false;
    this.resetSpikeCrystals();
    this.spawnExitPortal(true);
  }
  /** resetSpikeCrystals: the crystals on the spikes can be broken again, and send no beam */
  private resetSpikeCrystals() {
    for (const s of endSpikes(this.game.seed)) for (const c of this.list) if (this.onSpike(s, c)) { c.invulnerable = false; c.beam = null; }
  }
  /** level event 3001: the dragon's growl, loud, from high over the middle */
  private growl() { this.game.sounds.play('entity.ender_dragon.growl', 64, 0.8 + Math.random() * 0.3, [0.5, 128.5, 0.5]); }
  private respawnTick(crystals: Crystal[], t: number) {
    const g = this.game, over = [0, 128, 0];
    switch (this.respawnStage) {
      case 'start': for (const c of crystals) c.beam = over; this.setRespawnStage('preparing_to_summon_pillars'); break;
      case 'preparing_to_summon_pillars':
        if (t < 100) { if (t === 0 || t === 50 || t === 51 || t === 52 || t >= 95) this.growl(); }
        else this.setRespawnStage('summoning_pillars');
        break;
      case 'summoning_pillars': {
        // every two seconds the beams go to the next spike, which is blown off and built anew with a guarded crystal
        const start = t % 40 === 0, end = t % 40 === 39;
        if (!start && !end) break;
        const spikes = endSpikes(g.seed), i = Math.trunc(t / 40);
        if (i < spikes.length) {
          const s = spikes[i];
          if (start) { for (const c of crystals) c.beam = [s.x, s.height + 1, s.z]; break; }
          for (let x = s.x - 10; x <= s.x + 10; x++) for (let y = s.height - 10; y <= s.height + 10; y++) for (let z = s.z - 10; z <= s.z + 10; z++) g.sim.removeBlock(x, y, z);
          g.mobs.explode({ x: s.x + 0.5, y: s.height, z: s.z + 0.5, radius: 5, kind: 'block' });
          this.placeSpike(s);
        } else if (start) this.setRespawnStage('summoning_dragon');
        break;
      }
      case 'summoning_dragon':
        if (t >= 100) {
          this.setRespawnStage('end');
          this.resetSpikeCrystals();
          // the four crystals go up (ExplosionInteraction.NONE: no blocks), and are gone
          for (const c of crystals) { c.beam = null; c.dead = true; c.respawn = false; g.mobs.explode({ x: c.x, y: c.y, z: c.z, radius: 6, kind: 'none' }); }
        } else if (t >= 80) this.growl();
        else if (t === 0) { for (const c of crystals) c.beam = over; }
        else if (t < 5) this.growl();
        break;
    }
  }
  /** EndSpikeFeature.placeSpike for a respawn: the pillar, its cage, and a crystal that cannot be broken, beaming over the middle */
  private placeSpike(s: { x: number; z: number; radius: number; height: number; guarded: boolean }) {
    const g = this.game, sim = g.sim, b = g.blocks, obsidian = b.id('obsidian'), r = s.radius;
    for (let x = s.x - r; x <= s.x + r; x++) for (let z = s.z - r; z <= s.z + r; z++) for (let y = g.world.minY; y <= s.height + 10; y++) {
      const dx = x - s.x, dz = z - s.z;
      if (dx * dx + dz * dz <= r * r + 1 && y < s.height) sim.setBlock(x, y, z, obsidian, 3);
      else if (y > 65) sim.setBlock(x, y, z, 0, 3);
    }
    if (s.guarded) {
      for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) for (let dy = 0; dy <= 3; dy++) {
        const xs = Math.abs(dx) === 2, zs = Math.abs(dz) === 2, top = dy === 3;
        if (!(xs || zs || top)) continue;
        const xe = dx === -2 || dx === 2 || top, ze = dz === -2 || dz === 2 || top;
        sim.setBlock(s.x + dx, s.height + dy, s.z + dz, b.id('iron_bars', { north: String(xe && dz !== -2), south: String(xe && dz !== 2), west: String(ze && dx !== -2), east: String(ze && dx !== 2), waterlogged: 'false' }), 3);
      }
    }
    this.add(s.x + 0.5, s.height + 1, s.z + 0.5, true, [0, 128, 0], true);
    sim.setBlock(s.x, s.height, s.z, b.id('bedrock'), 3);
    sim.setBlock(s.x, s.height + 1, s.z, sim.fire.stateAt(s.x, s.height + 1, s.z), 3);
  }
  aliveCrystals(): number { return this.alive; }
  crystals(): Crystal[] { return this.list; }
  previouslyKilled(): boolean { return this.hasPreviouslyKilledDragon; }
  updateDragon(d: Mob) { if (d.id === this.dragonId) { this.bar.progress = d.health / d.maxHealth; this.ticksSinceDragonSeen = 0; } }
  /** setDragonKilled: the portal opens, a gateway appears, the egg lands on the podium the first time */
  setDragonKilled(d: Mob) {
    if (d.id !== this.dragonId) return;
    const g = this.game;
    this.bar.progress = 0; this.bar.visible = false;
    this.spawnExitPortal(true);
    this.spawnNewGateway();
    if (!this.hasPreviouslyKilledDragon) { const p = this.podium(); g.sim.setBlock(p[0], p[1], p[2], g.blocks.id('dragon_egg'), 3); }
    this.hasPreviouslyKilledDragon = true; this.dragonKilled = true;
  }
  /** spawnNewGateway: one of twenty spots on a ring of 96 blocks at y 75, in an order shuffled by the world seed */
  private spawnNewGateway() {
    const g = this.game;
    if (!this.gateways.length) {
      const l = Array.from({ length: 20 }, (_, i) => i), r = new LegacyRandom(g.seed);
      for (let i = l.length; i > 1; i--) { const j = r.nextIntB(i), t = l[i - 1]; l[i - 1] = l[j]; l[j] = t; }
      this.gateways = l;
    }
    const i = this.gateways.pop()!;
    const x = Math.floor(96 * Math.cos(2 * (-Math.PI + (Math.PI / 20) * i))), z = Math.floor(96 * Math.sin(2 * (-Math.PI + (Math.PI / 20) * i))), y = 75;
    // level event 3000: the gateway's burst of light and sound
    g.sounds.play('block.end_gateway.spawn', 10, (1 + (Math.random() - Math.random()) * 0.2) * 0.7, [x + 0.5, y + 0.5, z + 0.5]);
    g.effects.spawn('explosion_emitter', x + 0.5, y + 0.5, z + 0.5, 0, 0, 0);
    // (the game loads the chunk for the feature; here it waits until its chunk is there)
    this.pendingGateways.push([x, y, z]); this.placeGateways();
  }
  /** gateways waiting for their chunk */
  private pendingGateways: number[][] = [];
  private placeGateways() {
    const w = this.game.world;
    this.pendingGateways = this.pendingGateways.filter(([x, y, z]) => { if (!w.isLoaded(x, z)) return true; this.placeGateway(x, y, z); return false; });
  }
  /** EndGatewayFeature with a known exit (the gateway out on the islands, back to the one gone through) */
  placeGatewayAt(x: number, y: number, z: number, exit: number[], exact: boolean) {
    this.placeGateway(x, y, z);
    const be = this.game.survival.blockEntities.ensure(x, y, z); if (be) { be.exit = exit.slice(0, 3); be.exact = exact; }
  }
  /** EndGatewayFeature (END_GATEWAY_DELAYED: its exit is found when it is first used): bedrock above and below, the gateway between */
  placeGateway(x: number, y: number, z: number) {
    const g = this.game, b = g.blocks, sim = g.sim, bedrock = b.id('bedrock');
    for (let xx = x - 1; xx <= x + 1; xx++) for (let yy = y - 2; yy <= y + 2; yy++) for (let zz = z - 1; zz <= z + 1; zz++) {
      const sx = xx === x, sy = yy === y, sz = zz === z, end = Math.abs(yy - y) === 2;
      sim.setBlock(xx, yy, zz, sx && sy && sz ? b.id('end_gateway') : sy ? 0 : (end && sx && sz) || ((sx || sz) && !end) ? bedrock : 0, 3);
    }
    // a new block entity: its first ten seconds show the beam
    const be = g.survival.blockEntities.ensure(x, y, z); if (be) { be.age = 0; be.cooldown = 0; }
  }
  /** onCrystalDestroyed: a crystal of a respawn stops it; else the dragon takes ten points through its head when it was drawing on that crystal */
  private onCrystalDestroyed(c: Crystal, by: 'player' | Mob | null) {
    if (this.respawnStage && c.respawn) { this.abortRespawn(); return; }
    this.updateCrystalCount();
    for (const d of this.dragons()) if (d.id === this.dragonId) (d as unknown as { onCrystalDestroyed(c: Crystal, by: 'player' | Mob | null): void }).onCrystalDestroyed(c, by);
  }
  /** an explosion near crystals takes them away (without another explosion) */
  blast(hit: (x: number, y: number, z: number, eyeY: number, bb: number[]) => [number, number, number, number] | null, owner: 'player' | Mob | null) {
    for (const c of this.list) if (!c.dead && hit(c.x, c.y, c.z, c.y + 1.7, this.box(c))) this.hurt(c, owner, true);
  }
}
/** the distance along a ray to a box (within `max`), or -1 */
export function rayBox(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, b: number[], max: number): number {
  let t0 = 0, t1 = max; const o = [ox, oy, oz], d = [dx, dy, dz];
  for (let a = 0; a < 3; a++) {
    if (Math.abs(d[a]) < 1.0e-9) { if (o[a] < b[a] || o[a] > b[a + 3]) return -1; continue; }
    let ta = (b[a] - o[a]) / d[a], tb = (b[a + 3] - o[a]) / d[a]; if (ta > tb) { const t = ta; ta = tb; tb = t; }
    if (ta > t0) t0 = ta; if (tb < t1) t1 = tb; if (t0 > t1) return -1;
  }
  return t0;
}
