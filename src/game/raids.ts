// Raids (Raids and Raid) and pillager patrols (PatrolSpawner). Bad Omen in a village turns into Raid Omen, and when that
// runs out a raid starts on the village around it: after fifteen seconds a horn and a wave of raiders from outside the
// village, then the next once they are all dead, five waves on Normal (and a bonus wave for a stronger omen). The red bar
// shows how many are left. The village wins when the last wave falls (Hero of the Village for whoever killed raiders), and
// is lost if it no longer is one. Patrols of pillagers turn up by day away from villages.
import { isVillagePoi } from './poi';
import type { Game } from '../engine/game';
import type { Mob } from './mobs/entity';
import { Raider, type RaidRef } from './mobs/raider';
import type { ItemStack } from './items';
import { F } from '../shared/stateinfo';

const f = Math.fround;
/** Raid.RaiderType: how many of each kind come with each wave (index 1 to 7), before the bonus spawns */
const RAIDER_TYPES: [string, number[]][] = [
  ['vindicator', [0, 0, 2, 0, 1, 4, 2, 5]], ['evoker', [0, 0, 0, 0, 0, 1, 1, 2]], ['pillager', [0, 4, 3, 3, 4, 4, 4, 2]],
  ['witch', [0, 0, 0, 0, 3, 0, 0, 1]], ['ravager', [0, 0, 0, 1, 0, 1, 0, 2]],
];
/** Raid.getNumGroups: the waves of a raid by the difficulty (none on Peaceful, three on Easy, five on Normal, seven on Hard) */
const GROUPS = { easy: 3, normal: 5, hard: 7 };
const groupsFor = (difficulty: number) => [0, 3, 5, 7][difficulty] ?? 5;
/** Raid.getOminousBannerInstance (getBannerComponentPatch): the white banner of the illagers */
export function ominousBanner(): ItemStack {
  return {
    id: 'white_banner', count: 1, itemName: 'block.minecraft.ominous_banner', rarity: 'uncommon', hidden: ['banner_patterns'],
    patterns: [['rhombus', 'cyan'], ['stripe_bottom', 'light_gray'], ['stripe_center', 'gray'], ['border', 'light_gray'], ['stripe_middle', 'black'], ['half_horizontal', 'light_gray'], ['circle', 'light_gray'], ['border', 'black']].map(([pattern, color]) => ({ pattern, color })),
  };
}

export class Raid implements RaidRef {
  private leaders = new Map<number, Raider>(); private groups = new Map<number, Set<Raider>>();
  /** whoever killed a raider (the player) */
  heroes = false;
  ticksActive = 0; started = false; totalHealth = 0; omenLevel = 0; active = true; groupsSpawned = 0; postRaidTicks = 0; cooldown = 300;
  status: 'ongoing' | 'victory' | 'loss' | 'stopped' = 'ongoing'; celebrationTicks = 0;
  /** the boss bar: its name and progress, and whether it shows */
  barName = 'event.minecraft.raid'; barArg: number | null = null; progress = 0; barVisible = true;
  private waveSpawnPos: number[] | null = null;
  /** fixed when the raid starts, by the difficulty then */
  numGroups: number;
  constructor(private raids: Raids, public center: number[]) { this.numGroups = groupsFor(raids.game.difficulty); }
  get over() { return this.status === 'victory' || this.status === 'loss'; }
  get loss() { return this.status === 'loss'; }
  get victory() { return this.status === 'victory'; }
  get stopped() { return this.status === 'stopped'; }
  get game(): Game { return this.raids.game; }
  /** Raid.getMaxRaidOmenLevel */
  get maxOmen() { return 5; }
  stop() { this.active = false; this.status = 'stopped'; }
  /** Raid.absorbRaidOmen: the level of the player's Raid Omen adds to the raid's (up to five) */
  absorbOmen(): boolean {
    const amp = this.game.survival.effects.amp('raid_omen'); if (amp < 0) return false;
    this.omenLevel = Math.min(Math.max(this.omenLevel + amp + 1, 0), this.maxOmen);
    // the raid_trigger statistic of the player whose omen started it (before its first wave)
    // (and CriteriaTriggers.RAID_OMEN, the voluntary_exile trigger)
    if (this.groupsSpawned === 0) { this.game.survival.stats.custom('raid_trigger'); this.game.advancements.plain('voluntary_exile'); }
    return true;
  }
  private get totalAlive() { let n = 0; for (const s of this.groups.values()) n += s.size; return n; }
  /** Raid.isBetweenWaves */
  get betweenWaves() { return this.groupsSpawned > 0 && this.totalAlive === 0 && this.cooldown > 0; }
  private healthAlive() { let h = 0; for (const s of this.groups.values()) for (const r of s) h += r.health; return h; }
  private hasBonusWave() { return this.omenLevel > 1; }
  private isFinalWave() { return this.groupsSpawned === this.numGroups; }
  private spawnedBonus() { return this.groupsSpawned > this.numGroups; }
  private hasMoreWaves() { return this.hasBonusWave() ? !this.spawnedBonus() : !this.isFinalWave(); }
  private shouldSpawnBonus() { return this.isFinalWave() && this.totalAlive === 0 && this.hasBonusWave(); }
  private shouldSpawnGroup() { return this.cooldown === 0 && (this.groupsSpawned < this.numGroups || this.shouldSpawnBonus()) && this.totalAlive === 0; }
  /** the player is alive inside this raid (Raid.validPlayer) */
  playerIn(): boolean { const g = this.game, p = g.player; return !g.survival.dead && this.raids.raidAt(Math.floor(p.x), Math.floor(p.y), Math.floor(p.z)) === this; }
  tick() {
    const g = this.game;
    if (this.stopped) return;
    if (this.status === 'ongoing') {
      this.active = g.world.isLoaded(this.center[0], this.center[2]);
      // (no raid goes on on Peaceful)
      if (g.difficulty === 0) { this.stop(); return; }
      if (!this.active) return;
      if (!this.raids.isVillage(this.center[0], this.center[1], this.center[2])) this.moveCenterToVillage();
      if (!this.raids.isVillage(this.center[0], this.center[1], this.center[2])) { if (this.groupsSpawned > 0) this.status = 'loss'; else { this.stop(); return; } }
      if (++this.ticksActive >= 48000) { this.stop(); return; }
      const alive = this.totalAlive;
      if (alive === 0 && this.hasMoreWaves()) {
        if (this.cooldown <= 0) {
          if (this.cooldown === 0 && this.groupsSpawned > 0) { this.cooldown = 300; this.barName = 'event.minecraft.raid'; this.barArg = null; return; }
        } else {
          if (!this.waveSpawnPos && this.cooldown % 5 === 0) this.waveSpawnPos = this.findSpawnPos(8);
          this.cooldown--;
          this.progress = Math.min(Math.max(f((300 - this.cooldown) / 300), 0), 1);
        }
      }
      if (this.ticksActive % 20 === 0) {
        this.updateRaiders();
        if (alive > 0 && alive <= 2) { this.barName = 'event.minecraft.raid.raiders_remaining'; this.barArg = alive; } else { this.barName = 'event.minecraft.raid'; this.barArg = null; }
      }
      let sounded = false, attempt = 0;
      while (this.shouldSpawnGroup()) {
        const pos = this.waveSpawnPos ?? this.findSpawnPos(20);
        if (pos) { this.started = true; this.spawnGroup(pos); if (!sounded) { this.playHorn(pos); sounded = true; } }
        else attempt++;
        if (attempt > 5) { this.stop(); break; }
      }
      if (this.started && !this.hasMoreWaves() && alive === 0) {
        if (this.postRaidTicks < 40) this.postRaidTicks++;
        else {
          this.status = 'victory';
          // Hero of the Village for forty minutes, stronger with the omen; a hero counts the raid won
          if (this.heroes && !g.survival.dead && !g.survival.spectator) { g.survival.effects.add({ id: 'hero_of_the_village', dur: 48000, amp: this.omenLevel - 1, ambient: false, particles: false, icon: true }); g.survival.stats.custom('raid_win'); g.advancements.plain('hero_of_the_village'); }
        }
      }
    } else if (this.over) {
      if (++this.celebrationTicks >= 600) { this.stop(); return; }
      if (this.celebrationTicks % 20 === 0) {
        this.barVisible = true;
        if (this.victory) { this.progress = 0; this.barName = 'event.minecraft.raid.victory.full'; } else this.barName = 'event.minecraft.raid.defeat.full';
        this.barArg = null;
      }
    }
  }
  /** moveRaidCenterToNearbyVillageSection: the middle of the nearest village section within two sections */
  private moveCenterToVillage() {
    const c = this.center, sx = c[0] >> 4, sy = c[1] >> 4, sz = c[2] >> 4; let best: number[] | null = null, bd = Infinity;
    for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) for (let dz = -2; dz <= 2; dz++) {
      const x = ((sx + dx) << 4) + 8, y = ((sy + dy) << 4) + 8, z = ((sz + dz) << 4) + 8;
      if (!this.raids.isVillage(x, y, z)) continue;
      const d = (x - c[0]) ** 2 + (y - c[1]) ** 2 + (z - c[2]) ** 2; if (d < bd) { bd = d; best = [x, y, z]; }
    }
    if (best) this.center = best;
  }
  /** Raid.updateRaiders: those that wandered off (or idled outside the village too long) leave the raid */
  private updateRaiders() {
    const out: Raider[] = [];
    for (const set of this.groups.values()) for (const r of set) {
      if (r.removed || (this.center[0] - r.x) ** 2 + (this.center[1] - r.y) ** 2 + (this.center[2] - r.z) ** 2 >= 12544) out.push(r);
      else if (r.tickCount > 600) {
        if (!this.raids.isVillage(Math.floor(r.x), Math.floor(r.y), Math.floor(r.z)) && r.noActionTime > 2400) r.ticksOutsideRaid++;
        if (r.ticksOutsideRaid >= 30) out.push(r);
      }
    }
    for (const r of out) { this.removeFromRaid(r, true); if (r.patrolLeader) this.removeLeader(r.wave); }
  }
  /** Raid.playSound: the horn, thirteen blocks from the player towards the raiders */
  private playHorn(pos: number[]) {
    const g = this.game, p = g.player, dx = pos[0] + 0.5 - p.x, dz = pos[2] + 0.5 - p.z, d = Math.sqrt(dx * dx + dz * dz);
    if (d <= 64 || this.playerIn()) g.sounds.play('event.raid.horn', 64, 1, [p.x + (13 / d) * dx, p.y, p.z + (13 / d) * dz]);
  }
  /** Raid.spawnGroup: the kinds of the wave (and the bonus), the first that can lead carrying the banner, riders on ravagers */
  private spawnGroup(pos: number[]) {
    const g = this.game, group = this.groupsSpawned + 1, bonus = this.shouldSpawnBonus();
    let leaderSet = false; this.totalHealth = 0;
    for (const [type, per] of RAIDER_TYPES) {
      const n = (bonus ? per[this.numGroups] : per[group]) + this.bonusSpawns(type, group, bonus);
      let ravagers = 0;
      for (let i = 0; i < n; i++) {
        const r = this.makeRaider(type, pos); if (!r) break;
        if (!leaderSet && r.canBeLeader()) { r.setPatrolLeader(true); this.setLeader(group, r); leaderSet = true; }
        this.joinNew(group, r);
        if (type === 'ravager') {
          // the rider: a pillager in the fifth wave, an evoker on the first ravager of the seventh and vindicators on the rest
          const rider = group === GROUPS.normal ? 'pillager' : group >= GROUPS.hard ? (ravagers === 0 ? 'evoker' : 'vindicator') : null;
          ravagers++;
          if (rider) { const q = this.makeRaider(rider, pos); if (q) { this.joinNew(group, q); g.mobs.ride(q, r); } }
        }
      }
    }
    this.waveSpawnPos = null; this.groupsSpawned++;
    this.updateBossbar();
  }
  private makeRaider(type: string, pos: number[]): Raider | null {
    const m = this.game.mobs.spawn(type, pos[0] + 0.5, pos[1] + 1, pos[2] + 0.5, false, 0, undefined, 'event');
    if (!(m instanceof Raider)) { if (m) m.removed = true; return null; }
    m.onGround = true; return m;
  }
  /** Raid.joinRaid for a new raider: it belongs to the wave, gets its buffs */
  private joinNew(wave: number, r: Raider) { this.join(wave, r); r.applyRaidBuffs(wave); }
  /** Raid.joinRaid for a raider already about (one that wandered in) */
  join(wave: number, r: Raider) { this.addWaveMob(wave, r, true); r.raid = this; r.wave = wave; r.canJoinRaid = true; r.ticksOutsideRaid = 0; r.data.raidId = this.raids.idOf(this); }
  /** Raid.getPotentialBonusSpawns: a few more of a kind by the difficulty */
  private bonusSpawns(type: string, wave: number, bonus: boolean): number {
    const rnd = (n: number) => Math.floor(Math.random() * n), diff = this.game.difficulty, easy = diff === 1;
    let b: number;
    if (type === 'vindicator' || type === 'pillager') b = easy ? rnd(2) : diff === 2 ? 1 : 2;
    else if (type === 'witch') { if (easy || wave <= 2 || wave === 4) return 0; b = 1; }
    else if (type === 'ravager') b = !easy && bonus ? 1 : 0;
    else return 0;
    return b > 0 ? rnd(b + 1) : 0;
  }
  addWaveMob(wave: number, r: Raider, updateHealth: boolean) {
    let s = this.groups.get(wave); if (!s) this.groups.set(wave, (s = new Set()));
    s.add(r);
    if (updateHealth) this.totalHealth += r.health;
    this.updateBossbar();
  }
  updateBossbar() { this.progress = this.totalHealth > 0 ? Math.min(Math.max(this.healthAlive() / this.totalHealth, 0), 1) : 0; }
  removeFromRaid(r: Raider, fromTotal: boolean) {
    const s = this.groups.get(r.wave);
    if (s && s.delete(r)) { if (fromTotal) this.totalHealth -= r.health; r.raid = null; r.data.raidId = undefined; this.updateBossbar(); }
  }
  leader(wave: number): Raider | null { return this.leaders.get(wave) ?? null; }
  setLeader(wave: number, r: Raider) { this.leaders.set(wave, r); r.wearBanner(); }
  removeLeader(wave: number) { this.leaders.delete(wave); }
  addHero() { this.heroes = true; }
  /** Raid.getEnchantOdds */
  enchantOdds(): number { const l = this.omenLevel; return l === 2 ? 0.1 : l === 3 ? 0.25 : l === 4 ? 0.5 : l === 5 ? 0.75 : 0; }
  /**
   * Raid.findRandomSpawnPos: around the centre, closer as the countdown runs out, outside the village until the last seven
   * seconds, on the surface where a ravager can stand (or on snow)
   */
  private findSpawnPos(tries: number): number[] | null {
    const g = this.game, w = g.world, secs = Math.trunc(this.cooldown / 20), far = f(f(0.22 * secs) - 0.24), start = f(Math.random() * f(Math.PI * 2));
    for (let i = 0; i < tries; i++) {
      const a = f(start + f(f(Math.PI) * i) / 8);
      const x = this.center[0] + Math.floor(f(Math.cos(a)) * 32 * far) + Math.floor(Math.random() * 3) * Math.floor(far);
      const z = this.center[2] + Math.floor(f(Math.sin(a)) * 32 * far) + Math.floor(Math.random() * 3) * Math.floor(far);
      if (!w.isLoaded(x, z)) continue;
      const y = w.topY(x, z) + 1;
      if (Math.abs(y - this.center[1]) > 96) continue;
      if (this.raids.isVillage(x, y, z) && secs > 7) continue;
      if (!w.isLoaded(x - 10, z - 10) || !w.isLoaded(x + 10, z + 10)) continue;
      if (this.ravagerFits(x, y, z) || (g.blocks.name(w.getState(x, y - 1, z)) === 'snow' && g.info.flags[w.getState(x, y, z)] & F.AIR)) return [x, y, z];
    }
    return null;
  }
  /** SpawnPlacementTypes.ON_GROUND for a ravager: a block to stand on, room above it */
  private ravagerFits(x: number, y: number, z: number): boolean {
    const g = this.game, w = g.world, below = w.getState(x, y - 1, z), info = g.info;
    if (!((info.sturdy[below] >> 1) & 1) || g.blocks.name(below) === 'bedrock' || g.blocks.name(below) === 'barrier') return false;
    for (const dy of [0, 1]) { const s = w.getState(x, y + dy, z); if (info.collision[s] !== 0 || (info.fluid[s] & 3) || info.flags[s] & F.LIQUID) return false; }
    return true;
  }
  save(): unknown { return { s: this.started, a: this.active, t: this.ticksActive, o: this.omenLevel, g: this.groupsSpawned, ng: this.numGroups, cd: this.cooldown, pr: this.postRaidTicks, th: this.totalHealth, st: this.status, c: this.center, h: this.heroes, ct: this.celebrationTicks }; }
  static load(raids: Raids, o: any): Raid | null {
    if (!o || !Array.isArray(o.c)) return null;
    const r = new Raid(raids, o.c);
    r.started = !!o.s; r.active = o.a !== false; r.ticksActive = o.t ?? 0; r.omenLevel = o.o ?? 0; r.groupsSpawned = o.g ?? 0; r.cooldown = o.cd ?? 300;
    r.postRaidTicks = o.pr ?? 0; r.totalHealth = o.th ?? 0; r.status = o.st ?? 'ongoing'; r.heroes = !!o.h; r.celebrationTicks = o.ct ?? 0;
    r.numGroups = typeof o.ng === 'number' ? o.ng : GROUPS.normal;
    return r;
  }
}

/** BellBlockEntity: a ring that resonates when raiders are near, then shows them */
interface Bell { x: number; y: number; z: number; ticks: number; shaking: boolean; resonating: boolean; resonationTicks: number; near: Mob[]; last: number }
export class Raids {
  list = new Map<number, Raid>(); private nextId = 1; tickN = 0;
  private bells = new Map<string, Bell>();
  /** PatrolSpawner.nextTick */
  private patrolTick = 0;
  constructor(public game: Game) {}
  /** Raids.tick: raids go on (or stop without the game rule), and patrols are sent out */
  tick() {
    this.tickN++;
    const g = this.game;
    for (const [id, r] of this.list) {
      if (!g.rules.raids) r.stop();
      if (r.stopped) this.list.delete(id); else r.tick();
    }
    this.patrols();
    for (const [k, b] of this.bells) { this.bellTick(b); if (!b.shaking && !b.resonating) this.bells.delete(k); }
  }
  /**
   * BellBlockEntity.triggerEvent and updateEntities: the living things within 48 blocks are noted (again once three seconds
   * have passed), and those within 32 hear it (HEARD_BELL_TIME: villagers go and hide)
   */
  bellRung(x: number, y: number, z: number) {
    const g = this.game, k = x + ',' + y + ',' + z, now = g.gameTime;
    let b = this.bells.get(k);
    if (!b) this.bells.set(k, (b = { x, y, z, ticks: 0, shaking: false, resonating: false, resonationTicks: 0, near: [], last: -1000 }));
    if (now > b.last + 60) { b.last = now; b.near = g.mobs.list.filter((m) => m.alive && Math.abs(m.x - x - 0.5) <= 48.5 && Math.abs(m.y - y - 0.5) <= 48.5 && Math.abs(m.z - z - 0.5) <= 48.5); }
    for (const m of b.near) if (m.alive && !m.removed && (m.x - x - 0.5) ** 2 + (m.y - y - 0.5) ** 2 + (m.z - z - 0.5) ** 2 < 1024) m.data.heardBell = now;
    b.resonationTicks = 0; b.ticks = 0; b.shaking = true;
  }
  /** BellBlockEntity.tick: with raiders within 32 blocks it resonates for two seconds, then every raider within 48 glows for three */
  private bellTick(b: Bell) {
    const g = this.game, cx = b.x + 0.5, cy = b.y + 0.5, cz = b.z + 0.5, within = (m: Mob, r: number) => m.alive && !m.removed && (m.x - cx) ** 2 + (m.y - cy) ** 2 + (m.z - cz) ** 2 < r * r;
    if (b.shaking) b.ticks++;
    if (b.ticks >= 50) { b.shaking = false; b.ticks = 0; }
    if (b.ticks >= 5 && b.resonationTicks === 0 && b.near.some((m) => m instanceof Raider && within(m, 32))) { b.resonating = true; g.sounds.play('block.bell.resonate', 1, 1, [cx, cy, cz]); }
    if (b.resonating) {
      if (b.resonationTicks < 40) b.resonationTicks++;
      else {
        const raiders = b.near.filter((m) => m instanceof Raider && within(m, 48));
        // makeRaidersGlow, and showBellParticles: specks of shifting colour a block from the bell towards each raider
        let color = 16700985; const n = b.near.filter((m) => within(m, 48)).length;
        for (const m of raiders) {
          m.effects.add({ id: 'glowing', dur: 60, amp: 0 });
          const d = Math.sqrt((m.x - b.x) ** 2 + (m.z - b.z) ** 2) || 1, px = cx + (m.x - b.x) / d, pz = cz + (m.z - b.z) / d, count = Math.min(Math.max(Math.trunc((n - 21) / -2), 3), 15);
          for (let i = 0; i < count; i++) { color += 5; g.mobs.world.particle('entity_effect', px, b.y + 0.5, pz, 0, 0, 0, [((color >> 16) & 255) / 255, ((color >> 8) & 255) / 255, (color & 255) / 255, 1]); }
        }
        b.resonating = false;
      }
    }
  }
  /** ServerLevel.getRaidAt (Raids.getNearbyRaid): the nearest active raid with its centre within 96 blocks */
  raidAt(x: number, y: number, z: number): Raid | null {
    let best: Raid | null = null, bd = 9216;
    for (const r of this.list.values()) { const c = r.center, d = (c[0] - x) ** 2 + (c[1] - y) ** 2 + (c[2] - z) ** 2; if (r.active && d < bd) { best = r; bd = d; } }
    return best;
  }
  /**
   * ServerLevel.isVillage (isCloseToVillage at one section): within a section of a section that holds a point of interest
   * of the village (a job site, a bed, a bell) that some villager has claimed
   */
  isVillage(x: number, y: number, z: number): boolean { return this.sectionsToVillage(x, y, z) <= 1; }
  /** PoiManager.sectionsToVillage up to `max` sections (Chebyshev distance between sections) */
  sectionsToVillage(x: number, y: number, z: number, max = 6): number {
    const g = this.game, sx = x >> 4, sy = y >> 4, sz = z >> 4; let best = max + 1;
    for (const p of g.pois.near(isVillagePoi, x, y, z, (max + 1) * 16 + 16, (p) => p.owners.length > 0)) {
      const d = Math.max(Math.abs((p.x >> 4) - sx), Math.abs((p.y >> 4) - sy), Math.abs((p.z >> 4) - sz));
      if (d < best) { best = d; if (d === 0) break; }
    }
    return best;
  }
  /** Raids.createOrExtendRaid: the raid of the village where the omen ran out (its middle the average of the claimed points of interest within 64 blocks) */
  createOrExtend(pos: number[]): Raid | null {
    const g = this.game;
    if (g.survival.spectator || !g.rules.raids || g.dimAttr('gameplay/can_start_raid') === false) return null;
    const pois = g.pois.near(isVillagePoi, pos[0], pos[1], pos[2], 64, (p) => p.owners.length > 0);
    let c = pos;
    if (pois.length) { let sx = 0, sy = 0, sz = 0; for (const p of pois) { sx += p.x; sy += p.y; sz += p.z; } c = [Math.floor(sx / pois.length), Math.floor(sy / pois.length), Math.floor(sz / pois.length)]; }
    let raid = this.raidAt(c[0], c[1], c[2]);
    if (!raid) raid = new Raid(this, c);
    if (!raid.started && ![...this.list.values()].includes(raid)) this.list.set(++this.nextId, raid);
    if (!raid.started || raid.omenLevel < raid.maxOmen) raid.absorbOmen();
    return raid;
  }
  /** a random claimed home within a distance (PoiManager.getRandom for PoiTypes.HOME) */
  randomHome(x: number, y: number, z: number, dist: number, ok: (p: number[]) => boolean): number[] | null {
    const list = this.game.pois.near((t) => t === 'home', x, y, z, dist).map((p) => [p.x, p.y, p.z]).filter(ok);
    return list.length ? list[Math.floor(Math.random() * list.length)] : null;
  }
  /** PatrolSpawner.tick: every ten minutes or so, by day, one time in five, a patrol of pillagers 24 to 48 blocks off */
  private patrols() {
    const g = this.game, sv = g.survival;
    if (!g.rules.spawnMobs || !g.rules.spawnMonsters || !g.rules.spawnPatrols) return;
    if (--this.patrolTick > 0) return;
    this.patrolTick += 12000 + Math.floor(Math.random() * 1200);
    const brightOutside = g.mobs.world.brightOutside();
    if (!brightOutside || Math.floor(Math.random() * 5) !== 0 || sv.spectator) return;
    const p = g.player, px = Math.floor(p.x), py = Math.floor(p.y), pz = Math.floor(p.z);
    if (this.sectionsToVillage(px, py, pz) <= 2) return;
    let x = px + (24 + Math.floor(Math.random() * 24)) * (Math.random() < 0.5 ? -1 : 1), z = pz + (24 + Math.floor(Math.random() * 24)) * (Math.random() < 0.5 ? -1 : 1);
    if (!g.world.isLoaded(x - 10, z - 10) || !g.world.isLoaded(x + 10, z + 10)) return;
    // EnvironmentAttributes.CAN_PILLAGER_PATROL_SPAWN: not where the biome forbids it (mushroom fields)
    const biome = g.mobs.biomeAt(x, py, z); if (g.worldgen.biomes[biome]?.attributes?.['minecraft:gameplay/can_pillager_patrol_spawn'] === false) return;
    const n = Math.ceil(g.mobs.world.difficulty(x, z)) + 1;
    for (let i = 0; i < n; i++) {
      const y = g.mobs.heightNoLeavesAt(x, z);
      const ok = this.spawnPatrolMember(x, y, z, i === 0);
      if (i === 0 && !ok) break;
      x += Math.floor(Math.random() * 5) - Math.floor(Math.random() * 5); z += Math.floor(Math.random() * 5) - Math.floor(Math.random() * 5);
    }
  }
  /** PatrolSpawner.spawnPatrolMember: on a valid empty spot in block light of eight or less, dark enough as monsters need */
  private spawnPatrolMember(x: number, y: number, z: number, leader: boolean): boolean {
    const g = this.game, w = g.world, s = w.getState(x, y, z), info = g.info;
    if (info.collision[s] !== 0 || (info.fluid[s] & 3) || info.flags[s] & F.LIQUID) return false;
    // PatrollingMonster.checkPatrollingMonsterSpawnRules: block light of eight at most, a block mobs may spawn on (any sky light)
    if ((w.getLight(x, y, z) & 15) > 8 || !(info.flags[w.getState(x, y - 1, z)] & F.VALID_SPAWN)) return false;
    const m = g.mobs.spawn('pillager', x + 0.5, y, z + 0.5, false, Math.random() * 360, undefined, leader ? undefined : 'patrol');
    if (!(m instanceof Raider)) return false;
    if (leader) { m.setPatrolLeader(true); m.findPatrolTarget(); m.wearBanner(); m.patrolling = true; }
    return true;
  }
  save(): unknown { return { n: this.nextId, t: this.tickN, p: this.patrolTick, r: [...this.list.entries()].map(([id, r]) => ({ id, ...(r.save() as object) })) }; }
  load(o: any) {
    this.list.clear(); this.nextId = o?.n ?? 1; this.tickN = o?.t ?? 0; this.patrolTick = o?.p ?? 0;
    for (const e of o?.r ?? []) { const r = Raid.load(this, e); if (r) this.list.set(e.id ?? ++this.nextId, r); }
  }
  /** the raid a saved raider belonged to (Raider.readAdditionalSaveData RaidId) */
  byId(id: number): Raid | null { return this.list.get(id) ?? null; }
  idOf(r: Raid): number { for (const [id, x] of this.list) if (x === r) return id; return -1; }
  /** a mob restored from a save takes up its place in its raid again */
  restoreRaider(m: Mob) {
    if (!(m instanceof Raider) || typeof m.data.raidId !== 'number') return;
    const r = this.byId(m.data.raidId); if (!r) return;
    r.addWaveMob(m.wave, m, false); m.raid = r;
    if (m.patrolLeader) r.setLeader(m.wave, m);
  }
}
