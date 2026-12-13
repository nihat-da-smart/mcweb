// Raiders (Raider on PatrollingMonster, and AbstractIllager): pillagers, vindicators, evokers, ravagers and the witches that
// join raids. They walk in patrols behind a leader that wears the ominous banner, take up a raid that goes on around them,
// make for the village and its homes, pick up a fallen leader's banner, and celebrate when the village falls.
import { Mob, type MobDef, type MobWorld, type Target, type HurtSource } from './entity';
import { Goal, MOVE, LOOK, defaultRandomPos, defaultRandomPosTowards } from './goals';
import type { ItemStack } from '../items';
import type { Taker } from '../../engine/pickups';

/** what a raider needs of the raid it belongs to (Raid) */
export interface RaidRef {
  readonly active: boolean; readonly over: boolean; readonly loss: boolean; readonly victory: boolean; readonly stopped: boolean; readonly groupsSpawned: number;
  /** Raid.isBetweenWaves: a wave has come and gone, the next not yet here */
  readonly betweenWaves: boolean;
  readonly center: number[];
  leader(wave: number): Raider | null; setLeader(wave: number, r: Raider): void; removeLeader(wave: number): void;
  /** Raid.removeFromRaid (`fromTotal`: its health no longer counts towards the bar) */
  removeFromRaid(r: Raider, fromTotal: boolean): void;
  /** Raid.joinRaid of a raider already in the world */
  join(wave: number, r: Raider): void;
  /** the player that killed a raider becomes a hero of the village */
  addHero(): void; updateBossbar(): void;
  /** Raid.getEnchantOdds */
  enchantOdds(): number;
}
/** what raiders need of the level for raids and patrols */
export interface RaidHooks {
  /** ServerLevel.getRaidAt: the active raid whose centre is within 96 blocks */
  raidAt(x: number, y: number, z: number): RaidRef | null;
  /** ServerLevel.isVillage: within a section of a section with a claimed village point of interest */
  isVillage(x: number, y: number, z: number): boolean;
  /** PoiManager.sectionsToVillage, up to `max` */
  sectionsToVillage?(x: number, y: number, z: number, max: number): number;
  /** PoiManager.find for the village points of interest someone claimed within a distance that pass a test */
  villagePoi?(x: number, y: number, z: number, dist: number, ok: (p: number[]) => boolean): number[] | null;
  /** PoiManager.getRandom for homes within a distance, passing a test */
  randomHome(x: number, y: number, z: number, dist: number, ok: (p: number[]) => boolean): number[] | null;
  /** Raid.getOminousBannerInstance */
  ominousBanner(): ItemStack;
  /** BellBlock.attemptToRing (a villager calling the village in) */
  ringBell(x: number, y: number, z: number): void;
  /** a rocket of one burst in a colour, flying one to three (CelebrateVillagersSurvivedRaid) */
  celebrationRocket(x: number, y: number, z: number, color: number, flight: number): void;
  /** the items lying in a box that may be picked up; taking some of one */
  items(box: number[]): { stack: ItemStack; x: number; y: number; z: number; gone?: boolean; take(n: number, by: Taker): void }[];
}
/** a stack is the ominous banner (ItemStack.matches with Raid.getOminousBannerInstance) */
export const isOminousBanner = (s: ItemStack | null | undefined): boolean => !!s && s.id === 'white_banner' && s.itemName === 'block.minecraft.ominous_banner';

export abstract class Raider extends Mob {
  /** the raid it is in (Raider.raid) */
  raid: RaidRef | null = null;
  ticksOutsideRaid = 0;
  constructor(w: MobWorld, def: MobDef) { super(w, def); }
  get hooks(): RaidHooks | null { return this.world.raids ?? null; }
  // ---------------- PatrollingMonster
  get patrolLeader(): boolean { return !!this.data.patrolLeader; }
  get patrolling(): boolean { return !!this.data.patrolling; }
  set patrolling(v: boolean) { this.data.patrolling = v || undefined; }
  get patrolTarget(): number[] | null { return this.data.patrolTarget ?? null; }
  setPatrolLeader(v: boolean) { this.data.patrolLeader = v || undefined; this.patrolling = true; }
  setPatrolTarget(p: number[]) { this.data.patrolTarget = p.slice(); this.patrolling = true; }
  /** PatrollingMonster.findPatrolTarget: somewhere up to 500 blocks off */
  findPatrolTarget() { this.data.patrolTarget = [Math.floor(this.x) - 500 + this.rnd.int(1000), Math.floor(this.y), Math.floor(this.z) - 500 + this.rnd.int(1000)]; this.patrolling = true; }
  canBeLeader(): boolean { return true; }
  canJoinPatrol(): boolean { return !this.hasActiveRaid(); }
  /** PatrollingMonster.removeWhenFarAway: one on patrol stays until it is very far; one in a raid never goes */
  despawns(): boolean { return super.despawns() && !this.raid; }
  protected checkDespawn(): boolean {
    if (this.raid) { const p = this.world.player; if (this.distSq(p.x, p.y, p.z) < 32 * 32) this.noActionTime = 0; return false; }
    if (this.patrolling) {
      const p = this.world.player, d = this.distSq(p.x, p.y, p.z);
      if (this.despawns() && d > 16384) { this.removed = true; return true; }
      if (d < 32 * 32) this.noActionTime = 0;
      return false;
    }
    return super.checkDespawn();
  }
  // ---------------- Raider
  get wave(): number { return this.data.wave ?? 0; }
  set wave(v: number) { this.data.wave = v || undefined; }
  get canJoinRaid(): boolean { return !!this.data.canJoinRaid; }
  set canJoinRaid(v: boolean) { this.data.canJoinRaid = v || undefined; }
  get celebrating(): boolean { return !!this.data.celebrating; }
  set celebrating(v: boolean) { this.data.celebrating = v || undefined; }
  hasActiveRaid(): boolean { return !!this.raid && this.raid.active; }
  /** what it wears on its head (the ominous banner of a leader) */
  get head(): ItemStack | null { return this.data.head ?? null; }
  /** Raider.isCaptain: a patrol leader wearing the ominous banner */
  isCaptain(): boolean { return isOminousBanner(this.head) && this.patrolLeader; }
  /** Raid.setLeader and PatrollingMonster.finalizeSpawn: the banner goes on its head, sure to drop */
  wearBanner() { const h = this.hooks; if (h) { this.data.head = h.ominousBanner(); this.data.headDrop = 2; } }
  /** Raider.applyRaidBuffs: what a raider of a wave gets (enchanted weapons) */
  applyRaidBuffs(_wave: number) {}
  abstract celebrateSound(): string;
  /** AbstractIllager.getArmPose */
  armPose(): string { return 'crossed'; }
  /** Mob.finalizeSpawn for raiders and patrols (`reason`: patrol, event, structure, summoned, or natural when unset) */
  finalizeRaider(reason?: string) {
    // PatrollingMonster.finalizeSpawn: one in about seventeen leads (not in a patrol, a raid or a structure)
    if (reason !== 'patrol' && reason !== 'event' && reason !== 'structure' && this.rnd.float() < 0.06 && this.canBeLeader()) this.data.patrolLeader = true;
    if (this.patrolLeader) this.wearBanner();
    if (reason === 'patrol') this.patrolling = true;
    // Raider.finalizeSpawn: a witch that spawns in the dark does not join raids
    this.canJoinRaid = this.def.type !== 'witch' || reason !== undefined;
  }
  /** Raider.aiStep: one that may join a raid looks for one around it every second */
  protected aiStep() {
    // Raider.updateNoActionTime: it grows idle twice as fast, in the dark too (Monster.aiStep only adds in the light)
    if (this.alive && this.lightMagic() <= 0.5) this.noActionTime += 2;
    if (this.alive && this.canJoinRaid) {
      const h = this.hooks;
      if (!this.raid) {
        if (h && this.world.gameTime() % 20 === 0) { const r = h.raidAt(Math.floor(this.x), Math.floor(this.y), Math.floor(this.z)); if (r && canJoinRaid(this)) r.join(r.groupsSpawned, this); }
      } else if (this.target && (this.target.isPlayer || (this.target as Mob).def?.type === 'iron_golem')) this.noActionTime = 0;
    }
    super.aiStep();
  }
  hurt(type: string, amount: number, src: HurtSource | null = null): boolean {
    const r = super.hurt(type, amount, src);
    if (this.hasActiveRaid()) this.raid!.updateBossbar();
    return r;
  }
  /** Raider.die: the raid loses it (and its leader); the player behind the kill becomes a hero */
  protected die() {
    const r = this.raid;
    if (r) {
      if (this.patrolLeader) r.removeLeader(this.wave);
      if (this.killer?.isPlayer) r.addHero();
      r.removeFromRaid(this, false);
    }
    super.die();
    // Mob.dropCustomDeathLoot: the banner of a leader always drops (its chance is above one)
    const h = this.head;
    if (h && (this.data.headDrop ?? 0) > 1 && this.dropsLoot()) { this.world.spawnItem(this.x, this.y, this.z, h); this.data.head = undefined; }
  }
  /** Raider.pickUpItem for the ominous banner: a raider in a raid whose wave has no leader takes it up and leads */
  pickUpBanner(it: { stack: ItemStack; take(n: number, by: Taker): void }) {
    const r = this.raid;
    if (!this.hasActiveRaid() || !r || r.leader(this.wave) || !isOminousBanner(it.stack)) return;
    const cur = this.head;
    if (cur && Math.max(this.rnd.float() - 0.1, 0) < (this.data.headDrop ?? 0.085)) this.world.spawnItem(this.x, this.y, this.z, cur);
    this.data.head = { ...it.stack, count: 1 }; this.data.headDrop = 2;
    it.take(it.stack.count, this);
    r.setLeader(this.wave, this); this.setPatrolLeader(true);
  }
}
/** Raids.canJoinRaid */
export const canJoinRaid = (r: Raider) => r.alive && r.canJoinRaid && r.noActionTime <= 2400;
/** EntityTypeTags.RAIDERS (and the ones a raider never fights back against) */
export const isRaider = (t: Target | null | undefined): t is Raider => t instanceof Raider;

/** PatrollingMonster.LongDistancePatrolGoal: the leader walks towards its far target, the others after it, side by side */
export class LongDistancePatrolGoal extends Goal {
  private cooldownUntil = -1;
  constructor(private mob: Raider, private speed: number, private leaderSpeed: number) { super(); this.flags = MOVE; }
  canUse() { const m = this.mob; return m.patrolling && !m.target && !!m.patrolTarget && m.world.gameTime() >= this.cooldownUntil; }
  canContinue() { return this.canUse(); }
  tick() {
    const m = this.mob, leader = m.patrolLeader, nav = m.nav;
    if (!nav.isDone()) return;
    const mates = this.companions();
    if (m.patrolling && !mates.length) { m.patrolling = false; return; }
    const pt = m.patrolTarget!;
    if (leader && (pt[0] + 0.5 - m.x) ** 2 + (pt[1] + 0.5 - m.y) ** 2 + (pt[2] + 0.5 - m.z) ** 2 < 100) { m.findPatrolTarget(); return; }
    // ten blocks along a line bent ninety degrees round the target, so the group spreads out
    let tx = pt[0] + 0.5, tz = pt[2] + 0.5;
    const dx = m.x - tx, dz = m.z - tz, a = (90 * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
    tx += (dx * c + dz * s) * 0.4; tz += (dz * c - dx * s) * 0.4;
    let mx = tx - m.x, mz = tz - m.z; const my = pt[1] - m.y, l = Math.hypot(mx, my, mz) || 1;
    mx = m.x + (mx / l) * 10; mz = m.z + (mz / l) * 10;
    const px = Math.floor(mx), pz = Math.floor(mz), py = m.world.heightAt(px, pz);
    if (!nav.moveTo(px, py, pz, leader ? this.leaderSpeed : this.speed)) {
      // moveRandomly
      const rx = Math.floor(m.x) - 8 + m.rnd.int(16), rz = Math.floor(m.z) - 8 + m.rnd.int(16);
      nav.moveTo(rx, m.world.heightAt(rx, rz), rz, this.speed);
      this.cooldownUntil = m.world.gameTime() + 200;
    } else if (leader) for (const o of mates) o.setPatrolTarget([px, py, pz]);
  }
  private companions(): Raider[] {
    const m = this.mob, b = m.box(), out: Raider[] = [];
    for (const o of m.world.mobs) {
      if (o === m || !(o instanceof Raider) || !o.alive || !o.canJoinPatrol()) continue;
      const q = o.box(); if (q[3] > b[0] - 16 && q[0] < b[3] + 16 && q[4] > b[1] - 16 && q[1] < b[4] + 16 && q[5] > b[2] - 16 && q[2] < b[5] + 16) out.push(o);
    }
    return out;
  }
}
/** Raider.HoldGroundAttackGoal: a patrol not yet hurt by the player stands its ground, raising the others nearby, until the player comes close */
export class HoldGroundAttackGoal extends Goal {
  constructor(private mob: Raider, private radius: number) { super(); this.flags = MOVE | LOOK; }
  canUse() { const m = this.mob, by = m.lastHurtByMob; return !m.raid && m.patrolling && !!m.target && !m.aggressive && (!by || !by.isPlayer); }
  canContinue() { return this.canUse(); }
  private nearby(): Raider[] { const m = this.mob; return m.world.mobs.filter((o): o is Raider => o !== m && o instanceof Raider && o.alive && Math.abs(o.x - m.x) <= 8 + m.width && Math.abs(o.y - m.y) <= 8 + m.height && Math.abs(o.z - m.z) <= 8 + m.width && o.distSq(m.x, m.y, m.z) <= 64); }
  start() { const m = this.mob; m.nav.stop(); for (const o of this.nearby()) o.target = m.target; }
  stop() {
    const m = this.mob, t = m.target; if (!t) return;
    for (const o of this.nearby()) { o.target = t; o.aggressive = true; }
    m.aggressive = true;
  }
  everyTick() { return true; }
  tick() {
    const m = this.mob, t = m.target; if (!t) return;
    if (m.distSq(t.x, t.y, t.z) > this.radius * this.radius) { m.lookCtl.setLookAt(t.x, t.eyeY, t.z, 30, 30); if (m.rnd.int(50) === 0) m.playSound(m.soundOf('ambient')); }
    else m.aggressive = true;
  }
}
/** Raider.ObtainRaidLeaderBannerGoal: in a raid whose wave lost its leader, a fallen ominous banner within reach is fetched */
export class ObtainRaidLeaderBannerGoal extends Goal {
  private unreachable = new Map<object, number>(); private pursued: { stack: ItemStack; x: number; y: number; z: number; gone?: boolean; take(n: number, by: Taker): void } | null = null;
  constructor(private mob: Raider) { super(); this.flags = MOVE; }
  private cannot(): boolean {
    const m = this.mob, r = m.raid;
    if (!m.hasActiveRaid() || !r || r.over || !m.canBeLeader() || isOminousBanner(m.head)) return true;
    const l = r.leader(m.wave); return !!l && l.alive;
  }
  canUse() {
    if (this.cannot()) return false;
    const m = this.mob, h = m.hooks; if (!h) return false;
    const fr = m.followRange, b = m.box(), now = m.world.gameTime(), keep = new Map<object, number>();
    for (const it of h.items([b[0] - fr, b[1] - 8, b[2] - fr, b[3] + fr, b[4] + 8, b[5] + fr])) {
      if (it.gone || !isOminousBanner(it.stack)) continue;
      const until = this.unreachable.get(it.stack) ?? -Infinity;
      if (now < until) { keep.set(it.stack, until); continue; }
      const path = m.nav.createPath(it.x, it.y, it.z, 1);
      if (path && path.reached) { this.pursued = it; m.nav.moveToPath(path, 1.15); return true; }
      keep.set(it.stack, now + 600);
    }
    this.unreachable = keep; return false;
  }
  canContinue() { const it = this.pursued; return !!it && !it.gone && !this.mob.nav.isDone() && !this.cannot(); }
  start() {}
  stop() { this.pursued = null; }
  tick() { const m = this.mob, it = this.pursued; if (it && (it.x - m.x) ** 2 + (it.y - m.y) ** 2 + (it.z - m.z) ** 2 < 1.414 * 1.414) m.pickUpBanner(it); }
}
/** PathfindToRaidGoal: out of the village, a raider walks towards the raid's centre, taking along idle raiders it passes */
export class PathfindToRaidGoal extends Goal {
  private recruit = 0;
  constructor(private mob: Raider) { super(); this.flags = MOVE; }
  private inVillage() { const m = this.mob; return !!m.hooks?.isVillage(Math.floor(m.x), Math.floor(m.y), Math.floor(m.z)); }
  canUse() { const m = this.mob; return !m.target && m.hasActiveRaid() && !m.raid!.over && !this.inVillage(); }
  canContinue() { const m = this.mob; return m.hasActiveRaid() && !m.raid!.over && !this.inVillage(); }
  tick() {
    const m = this.mob, r = m.raid; if (!r || !m.hasActiveRaid()) return;
    if (m.tickCount > this.recruit) {
      this.recruit = m.tickCount + 20;
      // recruitNearby
      if (r.active) {
        const b = m.box();
        for (const o of m.world.mobs) {
          if (o === m || !(o instanceof Raider) || o.hasActiveRaid() || !canJoinRaid(o)) continue;
          const q = o.box(); if (q[3] > b[0] - 16 && q[0] < b[3] + 16 && q[4] > b[1] - 16 && q[1] < b[4] + 16 && q[5] > b[2] - 16 && q[2] < b[5] + 16) r.join(r.groupsSpawned, o);
        }
      }
    }
    if (m.nav.isDone()) {
      const c = r.center, p = defaultRandomPosTowards(m, 15, 4, c[0] + 0.5, c[1], c[2] + 0.5, Math.PI / 2);
      if (p) m.nav.moveTo(p[0], p[1], p[2], 1);
    }
  }
}
/** Raider.RaiderMoveThroughVillageGoal: in the village, from home to home (the last few visited are skipped) */
export class RaiderMoveThroughVillageGoal extends Goal {
  private poi: number[] | null = null; private visited: number[][] = []; private stuck = false;
  constructor(private mob: Raider, private speed: number, private distance: number) { super(); this.flags = MOVE; }
  canUse() {
    if (this.visited.length > 2) this.visited.shift();
    const m = this.mob, h = m.hooks;
    if (!m.hasActiveRaid() || m.raid!.over || m.target || !h) return false;
    const p = h.randomHome(Math.floor(m.x), Math.floor(m.y), Math.floor(m.z), 48, (q) => !this.visited.some((v) => v[0] === q[0] && v[1] === q[1] && v[2] === q[2]));
    if (!p) return false;
    this.poi = p; return true;
  }
  private near(d: number) { const m = this.mob, p = this.poi!; return (p[0] + 0.5 - m.x) ** 2 + (p[1] + 0.5 - m.y) ** 2 + (p[2] + 0.5 - m.z) ** 2 < d * d; }
  canContinue() { const m = this.mob; return !m.nav.isDone() && !m.target && !this.near(m.width + this.distance) && !this.stuck; }
  stop() { if (this.poi && this.near(this.distance)) this.visited.push(this.poi); }
  start() { const m = this.mob, p = this.poi!; m.noActionTime = 0; m.nav.moveTo(p[0], p[1], p[2], this.speed); this.stuck = false; }
  tick() {
    const m = this.mob, p = this.poi!;
    if (!m.nav.isDone()) return;
    let q = defaultRandomPosTowards(m, 16, 7, p[0] + 0.5, p[1], p[2] + 0.5, Math.PI / 10);
    if (!q) q = defaultRandomPosTowards(m, 8, 7, p[0] + 0.5, p[1], p[2] + 0.5, Math.PI / 2);
    if (!q) { this.stuck = true; return; }
    m.nav.moveTo(q[0], q[1], q[2], this.speed);
  }
}
/** Raider.RaiderCelebration: once the village has fallen, raiders with nothing to fight cheer and jump */
export class RaiderCelebrationGoal extends Goal {
  constructor(private mob: Raider) { super(); this.flags = MOVE; }
  canUse() { const m = this.mob; return m.alive && !m.target && !!m.raid && m.raid.loss; }
  canContinue() { return this.canUse(); }
  start() { this.mob.celebrating = true; }
  stop() { this.mob.celebrating = false; }
  tick() {
    const m = this.mob;
    if (m.rnd.int(this.delay(100)) === 0) m.playSound(m.celebrateSound());
    if (!m.vehicle && m.rnd.int(this.delay(50)) === 0) m.jumpNext = true;
  }
}
/** a fresh spot to stroll to (RandomStrollGoal's choice) for the goals above that want one */
export const strollPos = (m: Mob) => defaultRandomPos(m, 10, 7);
