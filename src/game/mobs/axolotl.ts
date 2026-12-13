// Axolotls (Axolotl, AxolotlAi, PlayDead, ValidatePlayDead, AxolotlAttackablesSensor): they live in the water of lush caves,
// over clay, in four colours (a blue one is born one time in 1200). In the water they hunt fish, squid and tadpoles (and
// always go for drowned and guardians), and a player who finishes off what they fought gets regeneration from them. Badly
// hurt in the water they may play dead for a while, healing. On land they dry out after five minutes. Buckets of tropical
// fish tempt them and make two breed (the bucket comes back with water), and a water bucket scoops one up.
import { Mob, type MobDef, type MobWorld, type HurtSource, type Target, type SpawnCheck } from './entity';
import { BrainMob, trackBlock } from './piglin';
import { SmoothSwimmingMoveControl, SmoothSwimmingLookControl } from './dolphin';
import { targetSwimPos } from './frog';
import { withinManhattan } from './goals';
import { PT } from './path';
import { F } from '../../shared/stateinfo';

/** Axolotl.Variant: the four common colours and the rare blue */
export const AXOLOTL_VARIANTS = ['lucy', 'wild', 'gold', 'cyan', 'blue'];
const COMMON = ['lucy', 'wild', 'gold', 'cyan'];
/** BinaryAnimator(10, IN_OUT_SINE): a share from 0 to 1 that takes ten ticks either way, eased */
class BinaryAnimator {
  ticks = 0; ticksO = 0;
  tick(on: boolean) { this.ticksO = this.ticks; if (on) { if (this.ticks < 10) this.ticks++; } else if (this.ticks > 0) this.ticks--; }
  factor(partial: number): number { const x = (this.ticksO + (this.ticks - this.ticksO) * partial) / 10; return -(Math.cos(Math.PI * x) - 1) / 2; }
}
/** Axolotl.AxolotlMoveControl and AxolotlLookControl: still while it plays dead */
class AxolotlMoveControl extends SmoothSwimmingMoveControl {
  constructor(private ax: Axolotl) { super(ax, 85, 10, 0.1, 0.5, false); }
  tick() { if (!this.ax.playingDead) super.tick(); }
}
class AxolotlLookControl extends SmoothSwimmingLookControl {
  constructor(private ax: Axolotl) { super(ax, 20); }
  tick() { if (!this.ax.playingDead) super.tick(); }
}
const isWaterBlock = (w: MobWorld, x: number, y: number, z: number) => (w.info.fluid[w.getState(x, y, z)] & 3) === 1;

export class Axolotl extends BrainMob {
  // the grown one's model: playing dead, in the water, on the ground, moving (the client's BinaryAnimators)
  readonly animDead = new BinaryAnimator(); readonly animWater = new BinaryAnimator(); readonly animGround = new BinaryAnimator(); readonly animMoving = new BinaryAnimator();
  /** the young one's model: the one AnimationState running and the tick it started (soloAnimation) */
  babyAnim: { name: string; start: number } | null = null;
  private dead = { running: false, end: 0 }; private findLiquidAt = 0;
  constructor(w: MobWorld, def: MobDef) {
    super(w, def);
    this.malusOverride.set(PT.WATER, 0);
    this.moveCtl = new AxolotlMoveControl(this);
    this.lookCtl = new AxolotlLookControl(this);
    this.nav.setAmphibious();
    this.airSupply = 6000;
  }
  get variant(): string { return this.data.variant ?? 'lucy'; }
  /** DATA_PLAYING_DEAD: while the brain counts down its time playing dead */
  get playingDead(): boolean { return (this.data.playDead ?? 0) > 0; }
  /** Axolotl.fromBucket: one let out of a bucket never despawns */
  get fromBucket(): boolean { return !!this.data.fromBucket; }
  maxHeadXRot(): number { return 1; }
  maxHeadYRot(): number { return 1; }
  /** Axolotl.getWalkTargetValue: every spot is as good as another */
  walkTargetValue(): number { return 0; }
  /** Axolotl.travelInWater: its own speed through the water and a tenth of drag, no sinking */
  protected travel() {
    if (this.vehicle || !this.inWater) { super.travel(); return; }
    this.moveRelative(this.speed, this.xxa, this.yya, this.zza);
    this.move(this.vx, this.vy, this.vz);
    this.vx *= 0.9; this.vy *= 0.9; this.vz *= 0.9;
  }
  /** Axolotl.handleAirSupply: out of water and rain its air (five minutes' worth) runs out, then it dries out */
  protected handleAirSupply(preAir: number) {
    if (this.alive && !this.inWater && !this.world.inRain(this.x, this.y, this.z, this.y + this.height)) {
      this.airSupply = preAir - 1;
      if (this.airSupply <= -20) { this.airSupply = 0; this.hurt('dry_out', 2); }
    } else this.airSupply = 6000;
  }
  /** Axolotl.rehydrate: a splash of water gives it a minute and a half more */
  rehydrate() { this.airSupply = Math.min(this.airSupply + 1800, 6000); }
  tick() {
    super.tick();
    if (this.removed) return;
    // Axolotl.baseTick on the client: the animations of the young one, or the shares of the grown one's poses
    const moving = this.walkSpeed > 1.0e-5, dead = this.playingDead;
    this.animMoving.tick(moving);
    if (this.baby) {
      const name = dead ? 'play_dead' : moving ? (this.inWater && !this.onGround ? 'swim' : !this.inWater && this.onGround ? 'walk' : 'walk_water')
        : this.inWater && !this.onGround ? 'idle_water' : this.inWater ? 'idle_floor_water' : 'idle_floor';
      if (this.babyAnim?.name !== name) this.babyAnim = { name, start: this.tickCount };
    } else {
      this.animDead.tick(dead); this.animWater.tick(!dead && this.inWater); this.animGround.tick(!dead && !this.inWater && this.onGround);
    }
  }
  /** Axolotl.hurtServer: a blow from something in the water may make it play dead (one time in three, if the blow is big or it is low) */
  hurt(type: string, amount: number, src: HurtSource | null = null): boolean {
    const h = this.health;
    if (this.alive && this.rnd.int(3) === 0 && (this.rnd.int(3) < amount || h / this.maxHealth < 0.5) && amount < h && this.inWater && src?.by && !this.playingDead) this.data.playDead = 200;
    return super.hurt(type, amount, src);
  }
  /** Mob.despawns: not one from a bucket (nor one bred, named or on a lead) */
  despawns(): boolean { return !this.fromBucket && super.despawns(); }
  // ---------------- the brain (AxolotlAi)
  private breeding(): boolean { return this.mem.has('breed_target'); }
  private huntingCooldown(): boolean { return (this.data.huntUntil ?? 0) > this.world.gameTime(); }
  /** HURT_BY and HURT_BY_ENTITY, FOOD_TEMPTATIONS, NEAREST_ADULT, AXOLOTL_ATTACKABLES */
  protected sense() {
    const M = this.mem, by = this.lastHurtByMob;
    this.senseAnimal(this.def.food);
    M.set('hurt_by_entity', by && this.attackable(by) ? by : undefined);
    // AxolotlAttackablesSensor: the nearest it sees within eight blocks, in the water, of the kinds it always fights or hunts
    M.set('nearest_attackable', this.visible.find((t) => {
      if (t.isPlayer || !(t as Mob).inWater || this.distSq(t.x, t.y, t.z) > 64 || !this.attackable(t) || (t instanceof Axolotl && t.playingDead)) return false;
      const tags = (t as Mob).def.tags;
      return !!tags?.has('axolotl_always_hostiles') || (!this.huntingCooldown() && !!tags?.has('axolotl_hunt_targets'));
    }));
  }
  protected think() {
    const M = this.mem, d = this.data, now = this.world.gameTime(), a = this.activity, water = this.inWater;
    // CORE: ValidatePlayDead (the sinks run after this; the temptation cooldown runs out by itself)
    if (d.playDead !== undefined) {
      if (d.playDead <= 0) { delete d.playDead; M.erase('hurt_by_entity'); this.setActivity('idle'); }
      else d.playDead--;
    }
    if (a === 'idle') {
      this.lookAtPlayerSometimes(6, 30, 60);
      this.makeLove(now, 0.2, 2);
      // RunOne: after a tempting player, or a young one after a grown one
      if (!this.temptTick(water ? 0.5 : 0.15, 2.5) && !this.startTempt(water ? 0.5 : 0.15, 2.5)) this.followAdult(water ? 0.6 : 0.15, 5, 16);
      this.startAttacking(this.breeding() ? undefined : M.get<Target>('nearest_attackable'));
      this.tryFindLiquid(now);
      // a GateBehavior that tries them all in order while it walks nowhere: a swim, a stroll on land, to what it looks at
      if (!M.has('walk_target')) { this.swimStroll(0.5); if (!water) this.stroll(0.15); if (this.lookTargetMatchesWater()) this.walkToLook(water ? 0.5 : 0.15, 3); }
    } else if (a === 'fight') {
      // StopAttackingIfTargetInvalid (Axolotl.onStopAttacking), SetWalkTargetFromAttackTargetIfTargetOutOfReach, MeleeAttack(20)
      const t = this.keepTarget(() => false, (t) => this.onStopAttacking(t));
      if (t) { this.chase(t, water ? 0.6 : 0.15); this.melee(t, 20, (o) => this.attackTarget(o)); }
      if (this.breeding()) M.erase('attack_target');
    } else if (a === 'play_dead') {
      this.playDead(now);
      if (this.breeding()) delete d.playDead;
    }
    this.updateActivity();
  }
  /** AxolotlAi.updateActivity: playing dead, fighting or idle, the first whose memories allow it; leaving a fight starts two minutes without hunting */
  private updateActivity() {
    const old = this.activity;
    if (old === 'play_dead') return;
    const next = this.data.playDead !== undefined ? 'play_dead' : this.mem.has('attack_target') ? 'fight' : 'idle';
    if (this.setActivity(next) && old === 'fight') this.data.huntUntil = this.world.gameTime() + 2400;
  }
  /** PlayDead (200 ticks at most): set off by a blow from something in the water; it stops, looks at nothing and heals */
  private playDead(now: number) {
    const M = this.mem, D = this.dead;
    if (!D.running) {
      if (this.data.playDead === undefined || !M.has('hurt_by_entity') || !this.inWater) return;
      D.running = true; D.end = now + 200;
      M.erase('walk_target'); M.erase('look_target');
      this.effects.add({ id: 'regeneration', dur: 200, amp: 0 });
      return;
    }
    if (now > D.end || !this.inWater || this.data.playDead === undefined) D.running = false;
  }
  /** Axolotl.onStopAttacking: a target that died by a player's hand near it earns that player regeneration */
  private onStopAttacking(t: Target) {
    if (t.alive || t.isPlayer || !(t as Mob).killer?.isPlayer) return;
    const p = this.world.player, b = this.box();
    if (p.x < b[0] - 20 || p.x > b[3] + 20 || p.y + p.height < b[1] - 20 || p.y > b[4] + 20 || p.z < b[2] - 20 || p.z > b[5] + 20) return;
    this.applySupportingEffects();
  }
  /** Axolotl.applySupportingEffects: regeneration added onto what is left of it, two minutes at most; mining fatigue goes */
  applySupportingEffects() {
    const w = this.world, cur = w.playerEffect?.('regeneration');
    if (!cur || (cur.dur >= 0 && cur.dur <= 2399)) w.giveEffect(w.player, { id: 'regeneration', dur: Math.min(2400, 100 + (cur?.dur ?? 0)), amp: 0 }, this);
    w.removePlayerEffect?.('mining_fatigue');
  }
  /** TryFindLiquid(6, 0.15): out of the water, to water close by, open to the air above if it can (looked for every two seconds) */
  private tryFindLiquid(now: number) {
    const M = this.mem, w = this.world;
    if (M.has('attack_target') || M.has('walk_target')) return;
    const bx = Math.floor(this.x), by = Math.floor(this.y), bz = Math.floor(this.z);
    // (26.4: FluidState.isSourceOfType, sources of water only)
    if ((w.info.fluid[w.getState(bx, by, bz)] & 7) === 5) return;
    if (now < this.findLiquidAt) { this.findLiquidAt = now + 22; return; }
    let found: number[] | null = null;
    for (const [x, y, z] of withinManhattan(bx, by, bz, 6, 6, 6)) {
      if (x === bx && z === bz) continue;
      if (w.blocks.name(w.getState(x, y, z)) !== 'water' || !(w.info.fluid[w.getState(x, y, z)] & 4)) continue;
      if (w.info.flags[w.getState(x, y + 1, z)] & F.AIR) { found = [x, y, z]; break; }
      if (!found && (x + 0.5 - this.x) ** 2 + (y + 0.5 - this.y) ** 2 + (z + 0.5 - this.z) ** 2 >= 2.25) found = [x, y, z];
    }
    if (found) { M.set('look_target', trackBlock(found[0], found[1], found[2])); this.setWalk(trackBlock(found[0], found[1], found[2]), 0.15, 0); }
    this.findLiquidAt = now + 40;
  }
  /** RandomStroll.swim: in the water, to a spot somewhere along the water */
  private swimStroll(speed: number) {
    if (this.mem.has('walk_target') || !this.inWater) return;
    const p = targetSwimPos(this);
    if (p) this.setWalk(trackBlock(p[0], p[1], p[2]), speed, 0); else this.mem.erase('walk_target');
  }
  /** AxolotlAi.canSetWalkTargetFromLookTarget: what it looks at is in the water just when it is */
  private lookTargetMatchesWater(): boolean {
    const lt = this.mem.get<{ e?: Target; x: number; y: number; z: number }>('look_target'); if (!lt) return false;
    const p = lt.e ? [Math.floor(lt.e.x), Math.floor(lt.e.y), Math.floor(lt.e.z)] : [lt.x, lt.y, lt.z];
    return isWaterBlock(this.world, p[0], p[1], p[2]) === this.inWater;
  }
}

export function axolotl(): MobDef {
  return {
    type: 'axolotl', width: 0.75, height: 0.42, eye: 0.2751, babyWidth: 0.375, babyHeight: 0.21, babyEye: 0.09375,
    maxHealth: 14, speed: 1, attackDamage: 2, stepHeight: 1, shadow: 0.5, food: 'axolotl_food', category: 'axolotls', placement: 'water',
    notPushedByFluid: true, maxAir: 6000, swimSound: 'entity.axolotl.swim', splashSound: 'entity.axolotl.splash',
    sounds: { hurt: 'entity.axolotl.hurt', death: 'entity.axolotl.death' },
    // Axolotl.getAmbientSound and playAmbientSound: none while it plays dead
    sound: (m, kind) => (kind === 'ambient' ? ((m as Axolotl).playingDead ? undefined : m.inWater ? 'entity.axolotl.idle_water' : 'entity.axolotl.idle_air') : `entity.axolotl.${kind}`),
    // Axolotl.playAttackSound
    onHit: (m) => m.playSound('entity.axolotl.attack', 1, 1),
    create: (w, d) => new Axolotl(w, d),
    goals: () => {},
    // Axolotl.checkAxolotlSpawnRules: over clay
    spawnRule: (c: SpawnCheck) => c.tag(0, -1, 0, 'axolotls_spawnable_on'),
    // Axolotl.finalizeSpawn: a group shares two of the common colours, its first two are grown and the rest young; one out
    // of a bucket keeps what the bucket says
    finalize: (m, _biome, group, reason) => {
      if (reason === 'bucket') return;
      const g = group ?? {}, r = m.rnd;
      let young = false;
      if (g.axolotl) young = g.axolotl.n >= 2;
      else g.axolotl = { types: [COMMON[r.int(4)], COMMON[r.int(4)]], n: 0 };
      m.data.variant = g.axolotl.types[r.int(2)];
      if (young) m.age = -24000;
      g.axolotl.n++;
    },
    // Axolotl.getBreedOffspring: one in 1200 is blue, else the colour of one parent; the young one never despawns
    breed: (child, a, b) => { child.data.variant = a.rnd.int(1200) === 0 ? 'blue' : a.rnd.int(2) === 0 ? a.data.variant ?? 'lucy' : b.data.variant ?? 'lucy'; child.data.persistent = true; },
  };
}
