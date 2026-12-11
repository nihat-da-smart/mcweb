// Creaking (Creaking, CreakingAi): the guardian a creaking heart raises at night. While any player who could be its prey
// looks at it, it cannot move at all; within twelve blocks a look wakes it and it hunts that player. Bound to its heart
// it cannot be hurt (a blow only makes it shudder and the heart call out), never strays more than 32 blocks from it,
// and dies when the heart is broken, crumbling after a short twitching. One spawned on its own has a single point of
// health.
import { BrainMob, trackEntity } from './piglin';
import { Mob, MobDef, MobWorld, Target, HurtSource } from './entity';
import { WalkNodeEvaluator, PT } from './path';
import { noCollision } from './physics';
import { BYPASSES_INVULNERABILITY, IS_PROJECTILE } from '../combat';

const f = Math.fround;
interface Watcher extends Target { yaw: number; pitch: number; head?: string | null; spectator?: boolean }

/** Creaking.HomeNodeEvaluator: no way beyond 32 blocks of the heart, unless it already stands further off */
class HomeNodeEvaluator extends WalkNodeEvaluator {
  owner: Creaking | null = null;
  pathType(x: number, y: number, z: number): number {
    const m = this.owner, h = m?.home;
    if (!m || !h) return super.pathType(x, y, z);
    // (BlockPos.distSqr between whole block positions, the mob's own block as PathfindingContext.mobPosition)
    const d = (h[0] - x) ** 2 + (h[1] - y) ** 2 + (h[2] - z) ** 2, dm = (h[0] - Math.floor(m.x)) ** 2 + (h[1] - Math.floor(m.y)) ** 2 + (h[2] - Math.floor(m.z)) ** 2;
    return d > 1024 && d >= dm ? PT.BLOCKED : super.pathType(x, y, z);
  }
}

/** AnimationState.animateWhen: started on the tick the condition comes true, stopped when it ends */
const animateWhen = (on: boolean, start: number | undefined, tick: number): number | undefined => (on ? start ?? tick : undefined);

export class Creaking extends BrainMob {
  /** CAN_MOVE and IS_ACTIVE: frozen by a look; awake and hunting */
  canMove = true; active = false;
  /** attackAnimationRemainingTicks and invulnerabilityAnimationRemainingTicks */
  attackAnim = 0; invulnAnim = 0;
  /** the AnimationStates of the renderer: the tick each animation started (undefined: stopped) */
  attackStart: number | undefined; invulnStart: number | undefined; deathStart: number | undefined;
  /** checkEyeBlink: the eyes flicker while it crumbles */
  eyesGlowing = false; private nextFlicker = 0;
  /** NEAREST_PLAYERS: the players within its follow range, from the last look round */
  private players: Watcher[] = [];
  private stuckCount = 0;
  constructor(w: MobWorld, def: MobDef) {
    super(w, def);
    const ev = new HomeNodeEvaluator(w.info, w.types, (b) => noCollision(w, w.blocks, w.info, b)); ev.owner = this;
    this.nav.useEvaluator(ev); this.nav.canFloat = true;
    if (this.data.home) this.setTransient(this.data.home as number[]);
  }
  /** HOME_POS: the heart it guards */
  get home(): number[] | undefined { return this.data.home as number[] | undefined; }
  get heartBound(): boolean { return !!this.data.home; }
  /** IS_TEARING_DOWN: its heart was broken and it crumbles */
  get tearingDown(): boolean { return !!this.data.tearingDown; }
  /** setTransient: bound to a heart, and wary of what hurts or slows it but not of fire */
  setTransient(pos: number[]) {
    this.data.home = [pos[0], pos[1], pos[2]];
    this.malusOverride.set(PT.DAMAGING, 8); this.malusOverride.set(PT.POWDER_SNOW, 8); this.malusOverride.set(PT.LAVA, 8);
    this.malusOverride.set(PT.FIRE, 0); this.malusOverride.set(PT.FIRE_IN_NEIGHBOR, 0);
  }
  readNbt(nbt: any) { const h = nbt.home_pos; if (Array.isArray(h) && h.length === 3) this.setTransient(h); }
  fireImmune(): boolean { return this.heartBound || super.fireImmune(); }
  pushable(): boolean { return this.canMove; }
  knockback(power: number, xd: number, zd: number) { if (this.canMove) super.knockback(power, xd, zd); }
  /** Creaking.getWalkTargetValue: anywhere will do */
  walkTargetValue(): number { return 0; }
  /** updateWalkAnimation: its limbs swing faster for the distance (up to three times), and follow quickly */
  protected walkAnim(dist: number): [number, number] { return [Math.min(dist * 25, 3), 0.4]; }
  /** the controls (look, move, jump, body, navigation) all hold still while it may not move */
  protected tickBodyControl() { if (this.canMove) super.tickBodyControl(); }
  protected serverAiStep() {
    if (this.canMove) { super.serverAiStep(); return; }
    this.noActionTime++;
    this.customServerAiStep();
    this.jumping = false;
  }

  // ---------------- the brain
  /** PlayerSensor (NEAREST_PLAYERS): the players within the follow range that are not spectators, nearest first */
  protected sense() {
    const p = this.world.player as unknown as Watcher, r = this.followRange;
    this.players = p.alive && !p.spectator && this.distSq(p.x, p.y, p.z) < r * r ? [p] : [];
  }
  /** Mob.canAttack: a player is no prey in creative or spectator mode, or on Peaceful */
  private prey(p: Watcher): boolean { return p.alive && !p.creative && this.world.difficultyId() !== 0; }
  /** NEAREST_VISIBLE_ATTACKABLE_PLAYERS */
  private visibleAttackable(): Target[] { const p = this.mem.get<Target>('nearest_visible_attackable_player'); return p ? [p] : []; }
  protected think() {
    const M = this.mem;
    // ---- core: Swim (only while it may move); LookAtTargetSink and MoveToTargetSink run after this
    if (this.canMove) this.swimUp(0.8);
    if (this.activity === 'fight') {
      let t = M.get<Target>('attack_target');
      // SetWalkTargetFromAttackTargetIfTargetOutOfReach, MeleeAttack (only while it may move: forty ticks between blows),
      // StopAttackingIfTargetInvalid (the target must be one of the players it sees and may attack)
      if (t) this.chase(t, 1);
      t = M.get<Target>('attack_target');
      if (t && this.canMove) this.melee(t, 40, (x) => this.hit(x));
      this.keepTarget((x) => !this.visibleAttackable().includes(x));
    } else {
      // StartAttacking while awake, SetEntityLookTargetSometimes, and a slow stroll now and then
      if (this.active) this.startAttacking(M.get<Target>('nearest_visible_attackable_player'));
      this.lookSometimes(30, 60, 8);
      this.runOne('idle', [[2, () => this.stroll(f(0.3))], [2, () => this.walkToLook(f(0.3), 3)], [1, [30, 60]]]);
    }
    // CreakingAi.updateActivity: idle while frozen, else fighting whenever it has a target
    this.setActivity(!this.canMove ? 'idle' : M.has('attack_target') ? 'fight' : 'idle');
    this.aggressive = M.has('attack_target');
  }
  /** doHurtTarget: the blow's animation and sound, then the hit */
  private hit(t: Target) {
    this.attackAnim = 15; this.playSound('entity.creaking.attack');
    this.attackTarget(t);
  }

  // ---------------- watched or not
  /**
   * LivingEntity.isLookingAtMe(player, 0.5, false, true, its eyes, half a block up, halfway between): the player's view
   * within the cone of one of three points on it, with nothing but see-through blocks between
   */
  private lookedAtBy(p: Watcher): boolean {
    const xr = f((p.pitch * Math.PI) / 180), yr = f((-p.yaw * Math.PI) / 180), xc = Math.cos(xr);
    const vx = Math.sin(yr) * xc, vy = -Math.sin(xr), vz = Math.cos(yr) * xc;
    for (const h of [this.eyeY, this.y + 0.5, (this.eyeY + this.y) / 2]) {
      const dx = this.x - p.x, dy = h - p.eyeY, dz = this.z - p.z, len = Math.hypot(dx, dy, dz);
      if (len < 1.0e-5 || len > 128) continue;
      if ((vx * dx + vy * dy + vz * dz) / len > 0.5 && (this.world.visualClear?.(p.x, p.eyeY, p.z, this.x, h, this.z) ?? true)) return true;
    }
    return false;
  }
  /**
   * checkCanMove: frozen while a player who could be its prey looks at it. Asleep, a look from within twelve blocks wakes it
   * (and that player becomes its target); awake, a player in a carved pumpkin no longer holds it still. With no such player
   * near any more it goes back to sleep.
   */
  private checkCanMove(): boolean {
    const players = this.players, active = this.active;
    if (!players.length) { if (active) this.deactivate(); return true; }
    let potential = false;
    for (const p of players) {
      if (!this.prey(p)) continue;
      potential = true;
      if ((!active || p.head !== 'carved_pumpkin') && this.lookedAtBy(p)) {
        if (active) return false;
        if (this.distSq(p.x, p.y, p.z) < 144) { this.activate(p); return false; }
      }
    }
    if (!potential && active) this.deactivate();
    return true;
  }
  activate(p: Target) { this.mem.set('attack_target', p); this.playSound('entity.creaking.activate'); this.active = true; }
  deactivate() { this.mem.erase('attack_target'); this.playSound('entity.creaking.deactivate'); this.active = false; }
  /** playerIsStuckInYou: a player's eyes inside its box at more than four looks in a row */
  playerIsStuckInYou(): boolean {
    const b = this.box();
    for (const p of this.players) if (p.x > b[0] && p.x < b[3] && p.eyeY > b[1] && p.eyeY < b[4] && p.z > b[2] && p.z < b[5]) return ++this.stuckCount > 4;
    this.stuckCount = 0; return false;
  }

  // ---------------- every tick
  protected aiStep() {
    if (this.invulnAnim > 0) this.invulnAnim--;
    if (this.attackAnim > 0) this.attackAnim--;
    if (this.alive) {
      const now = this.checkCanMove();
      if (now !== this.canMove) {
        if (now) this.playSound('entity.creaking.unfreeze');
        // Mob.stopInPlace
        else { this.nav.stop(); this.xxa = this.yya = 0; this.setSpeed(0); this.vx = this.vy = this.vz = 0; this.playSound('entity.creaking.freeze'); }
      }
      this.canMove = now;
    }
    super.aiStep();
  }
  tick() {
    // a creaking its heart no longer guards dies on the spot (setHealth: no death of its own)
    const h = this.home;
    if (h && this.alive && !this.world.hearts?.protects(h[0], h[1], h[2], this)) this.health = 0;
    super.tick();
    // setupAnimationStates and checkEyeBlink, as the client does after its tick
    this.attackStart = animateWhen(this.attackAnim > 0, this.attackStart, this.tickCount);
    this.invulnStart = animateWhen(this.invulnAnim > 0, this.invulnStart, this.tickCount);
    this.deathStart = animateWhen(this.tearingDown, this.deathStart, this.tickCount);
    if (this.deathTime > this.nextFlicker) {
      const lo = this.eyesGlowing ? 2 : Math.trunc(this.deathTime / 4), hi = this.eyesGlowing ? 8 : Math.trunc(this.deathTime / 2);
      this.nextFlicker = this.deathTime + lo + this.rnd.int(Math.max(hi - lo + 1, 1));
      this.eyesGlowing = !this.eyesGlowing;
    }
  }
  /** tickDeath: a creaking torn down with its heart twitches for 45 ticks, then crumbles */
  protected tickDeath() {
    if (this.heartBound && this.tearingDown) { if (++this.deathTime > 45 && !this.removed) this.tearDown(); }
    else super.tickDeath();
  }
  /** tearDown: bits of pale oak and of the heart, the death sound, and it is gone */
  tearDown() {
    const b = this.box(), cx = (b[0] + b[3]) / 2, cy = (b[1] + b[4]) / 2, cz = (b[2] + b[5]) / 2, sx = this.width * 0.3, sy = this.height * 0.3, w = this.world;
    const g = () => this.rnd.gaussian();
    for (let i = 0; i < 100; i++) w.crumble?.(cx + g() * sx, cy + g() * sy, cz + g() * sx, 'pale_oak_wood');
    for (let i = 0; i < 10; i++) w.crumble?.(cx + g() * sx, cy + g() * sy, cz + g() * sx, 'creaking_heart[creaking_heart_state=awake]');
    this.playSound(this.soundOf('death'));
    this.removed = true;
  }
  /** creakingDeathEffects: the death (its loot) and a twitch; then setTearingDown and no health left */
  heartBroken(src: HurtSource | null) {
    if (src?.by) { this.killer = src.by; this.lastHurtByMob = src.by; this.lastHurtByMobStamp = this.tickCount; if (src.by.isPlayer) this.hurtByPlayerStamp = this.tickCount; }
    this.die(); this.playSound('entity.creaking.twitch');
    this.data.tearingDown = true; this.health = 0;
  }
  /**
   * hurtServer: bound to a heart only what bypasses invulnerability harms it. A blow from a living thing or a projectile
   * (or that a player is behind) makes it shudder for eight ticks, and when its heart still guards it, the heart calls
   * out at a player's blow and it sways. Nothing else touches it.
   */
  hurt(type: string, amount: number, src: HurtSource | null = null): boolean {
    const h = this.home;
    if (!h || BYPASSES_INVULNERABILITY.has(type)) return super.hurt(type, amount, src);
    if (!this.alive || this.invulnAnim > 0) return false;
    const player = src?.by?.isPlayer ? src.by : null;
    if (!src?.by && !IS_PROJECTILE.has(type) && !player) return false;
    this.invulnAnim = 8;
    this.gameEvent('entity_action');
    const hearts = this.world.hearts;
    if (hearts?.protects(h[0], h[1], h[2], this)) { if (player) hearts.hurt(h[0], h[1], h[2]); this.playSound(this.soundOf('hurt')); }
    return true;
  }
}

export function creaking(): MobDef {
  return {
    type: 'creaking', width: 0.9, height: 2.7, eye: 2.3, babyWidth: 0.9, babyHeight: 2.7, babyEye: 2.3,
    maxHealth: 1, speed: f(0.4), attackDamage: 3, followRange: 32, stepHeight: 1.0625, shadow: 0.6, monster: true, xp: 0,
    ageable: false, fixedAge: true, category: 'monster', food: '',
    // getAmbientSound: silent while awake; getHurtSound: it sways while its heart guards it
    sounds: { hurt: 'entity.generic.hurt', death: 'entity.creaking.death', step: 'entity.creaking.step' },
    sound: (m, kind) => kind === 'ambient' ? ((m as Creaking).active ? undefined : 'entity.creaking.ambient') : kind === 'hurt' ? ((m as Creaking).heartBound ? 'entity.creaking.sway' : 'entity.generic.hurt') : 'entity.creaking.death',
    create: (w, d) => new Creaking(w, d),
    goals: () => {},
  };
}
export { trackEntity };
