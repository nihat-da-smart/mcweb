// Armadillos (Armadillo, ArmadilloAi): armadillos wander the savannas and badlands. Anything undead nearby, something that
// hurt it, or a player who sprints or rides close by makes one roll up into a ball, where blows hurt it far less; it
// peeks out now and then and unrolls once the danger has been gone for a while. It sheds a scute every five to ten
// minutes, a brush takes one off, and spider eyes tempt them and make them breed.
import { Mob, type MobDef, type MobWorld, type HurtSource, type PlayerRef, type Target } from './entity';
import { BrainMob } from './piglin';
import { PANIC_ENVIRONMENTAL_CAUSES } from './goals';

/** Armadillo.ArmadilloState */
export type ArmadilloState = 'idle' | 'rolling' | 'scared' | 'unrolling';
/** ArmadilloState.animationDuration */
const DURATION: Record<ArmadilloState, number> = { idle: 0, rolling: 10, scared: 50, unrolling: 30 };

export class Armadillo extends BrainMob {
  /** Armadillo.inStateTicks: how long it has been in its state */
  inStateTicks = 0;
  /** the animation states the renderer plays, by the tick they started (Armadillo.setupAnimationStates, on the client) */
  anim: { rollUp?: number; rollOut?: number; peek?: number } = {};
  private peekReceived = false;
  /** ArmadilloScareDetectedSensor (a MobSensor that looks every five ticks) */
  private scareIn: number;
  // ArmadilloAi.ArmadilloBallUp: running, its end, the peek timer, and whether danger was about
  private ball = { running: false, end: 0, peek: 0, danger: false };
  constructor(w: MobWorld, def: MobDef) {
    super(w, def);
    this.nav.canFloat = true;
    this.scareIn = this.rnd.int(5);
    this.data.scuteTime ??= this.pickScuteTime();
  }
  get state(): ArmadilloState { return (this.data.state as ArmadilloState | undefined) ?? 'idle'; }
  /** Armadillo.switchToState: a new state starts counting (only when it changes) */
  switchToState(s: ArmadilloState) { if (s !== this.state) { this.data.state = s; this.inStateTicks = 0; } }
  /** isScared: any state but idle */
  get scared(): boolean { return this.state !== 'idle'; }
  /** shouldHideInShell: what the renderer shows, the ball or the animal */
  hidingInShell(): boolean { const s = this.state, t = this.inStateTicks; return s === 'rolling' ? t > 5 : s === 'scared' ? true : s === 'unrolling' ? t < 26 : false; }
  private shouldSwitchToScared(): boolean { return this.state === 'rolling' && this.inStateTicks > DURATION.rolling; }
  // ---------------- dimensions (a baby is six tenths the size)
  get width(): number { return (this.baby ? Math.fround(0.7 * 0.6) : 0.7) * this.scale; }
  get height(): number { return (this.baby ? Math.fround(0.65 * 0.6) : 0.65) * this.scale; }
  get eyeHeight(): number { return (this.baby ? 0.21875 : 0.26) * this.scale; }
  maxHeadYRot(): number { return this.scared ? 0 : 32; }
  /** Armadillo.canStayRolledUp */
  canStayRolledUp(): boolean { return !this.isPanicking() && !this.inWater && !this.inLava && !this.leash && !this.vehicle && !this.isVehicle; }
  canFallInLove(): boolean { return super.canFallInLove() && !this.scared; }
  /** Armadillo.isScaredBy: within seven blocks sideways and two up and down, the undead, its attacker, or a player who sprints or rides */
  isScaredBy(t: Target): boolean {
    const b = this.box(), q = t.isPlayer ? [t.x - t.width / 2, t.y, t.z - t.width / 2, t.x + t.width / 2, t.y + t.height, t.z + t.width / 2] : (t as Mob).box();
    if (!(q[0] < b[3] + 7 && q[3] > b[0] - 7 && q[1] < b[4] + 2 && q[4] > b[1] - 2 && q[2] < b[5] + 7 && q[5] > b[2] - 7)) return false;
    if (!t.isPlayer && (t as Mob).def.tags?.has('undead')) return true;
    if (this.lastHurtByMob === t) return true;
    if (t.isPlayer) { const p = t as PlayerRef; return !p.spectator && (!!p.sprinting || !!p.passenger); }
    return false;
  }
  /** Armadillo.rollUp: it stops where it is, loses interest in love, and curls up */
  rollUp() {
    if (this.scared) return;
    this.nav.stop(); this.xxa = 0; this.yya = 0; this.zza = 0; this.speed = 0; this.vx = 0; this.vz = 0;
    this.inLove = 0;
    this.gameEvent('entity_action');
    this.playSound('entity.armadillo.roll', 1, this.voicePitch());
    this.switchToState('rolling');
  }
  /** Armadillo.rollOut */
  rollOut() {
    if (!this.scared) return;
    this.gameEvent('entity_action');
    this.playSound('entity.armadillo.unroll_finish', 1, this.voicePitch());
    this.switchToState('idle');
  }
  // ---------------- damage
  /** Armadillo.hurtServer: rolled up, a blow loses a point and then half of what is left */
  hurt(type: string, amount: number, src: HurtSource | null = null): boolean {
    if (this.scared) amount = (amount - 1) / 2;
    return super.hurt(type, amount, src);
  }
  /** Armadillo.actuallyHurt: something that hurt it makes it curl up; fire and the like make it come out */
  protected actuallyHurt(type: string, amount: number, src?: HurtSource | null) {
    super.actuallyHurt(type, amount, src);
    if (!this.alive || this.health <= 0) return;
    if (src?.by) { this.mem.set('danger_detected_recently', true, 80); if (this.canStayRolledUp()) this.rollUp(); }
    else if (PANIC_ENVIRONMENTAL_CAUSES.has(type)) this.rollOut();
  }
  // ---------------- interaction
  /** Armadillo.brushOffScute: a grown one gives up a scute to a brush */
  brushOffScute(): boolean {
    if (this.baby) return false;
    for (const s of this.world.loot('brush/armadillo', this)) this.world.spawnItem(this.x, this.y + 0.5, this.z, s);
    this.playSound('entity.armadillo.brush', 1, 1);
    this.gameEvent('entity_interact');
    return true;
  }
  protected playEatingSound() { this.playSound('entity.armadillo.eat', 1, this.voicePitch()); }
  // ---------------- ticking
  tick() {
    super.tick();
    if (this.removed) return;
    this.setupAnimationStates();
    // clampHeadRotationToBody: rolled up, the head does not turn
    if (this.scared) this.yHeadRot = this.yBodyRot;
    this.inStateTicks++;
  }
  /** Armadillo.setupAnimationStates (on the client) */
  private setupAnimationStates() {
    const a = this.anim, t = this.tickCount;
    switch (this.state) {
      case 'idle': a.rollOut = a.rollUp = a.peek = undefined; break;
      case 'rolling': a.rollOut = undefined; a.rollUp ??= t; a.peek = undefined; break;
      case 'scared':
        a.rollOut = a.rollUp = undefined;
        if (this.peekReceived) { a.peek = undefined; this.peekReceived = false; }
        // AnimationState.fastForward: on entering the state the peek is already over
        if (this.inStateTicks === 0) a.peek = t - DURATION.scared; else a.peek ??= t;
        break;
      case 'unrolling': a.rollOut ??= t; a.rollUp = a.peek = undefined; break;
    }
  }
  /** the entity event 64: a peek out of the shell, with its sound */
  private peek() { this.peekReceived = true; this.playSound('entity.armadillo.peek', 1, 1); }
  /** the body does not turn while it is rolled up (Armadillo.createBodyControl) */
  protected tickBodyControl() { if (!this.scared) super.tickBodyControl(); }
  protected aiStep() {
    // the scute it sheds now and then (Armadillo.customServerAiStep)
    if (this.alive && --this.data.scuteTime <= 0) {
      const drops = this.world.loot('gameplay/armadillo_shed', this);
      if (drops.length) {
        for (const s of drops) this.world.spawnItem(this.x, this.y, this.z, s);
        this.playSound('entity.armadillo.scute_drop', 1, (this.rnd.float() - this.rnd.float()) * 0.2 + 1);
        this.gameEvent('entity_place');
      }
      this.data.scuteTime = this.pickScuteTime();
    }
    super.aiStep();
  }
  /** pickNextScuteDropTime: five to ten minutes */
  private pickScuteTime(): number { return this.rnd.int(6000) + 6000; }
  // ---------------- the brain (ArmadilloAi)
  protected sense() { this.senseAnimal(this.def.food); }
  protected mayWalk(): boolean { return !this.scared; }
  protected think() {
    const M = this.mem, now = this.world.gameTime();
    // ArmadilloScareDetectedSensor: every five ticks, danger nearby is remembered for four seconds
    if (--this.scareIn <= 0) {
      this.scareIn = 5;
      if (!this.canStayRolledUp()) M.erase('danger_detected_recently');
      else if (this.nearest.some((t) => t.alive && this.isScaredBy(t))) M.set('danger_detected_recently', true, 80);
    }
    // the core: Swim, ArmadilloPanic (fire and the like only; it comes out of its shell first), the sinks after this,
    // and rolling out once the danger is gone
    this.swimUp(0.8);
    this.animalPanic(now, 2, true, () => this.rollOut(), PANIC_ENVIRONMENTAL_CAUSES);
    if (!M.has('danger_detected_recently') && this.scared) this.rollOut();
    if (this.activity === 'idle') {
      this.lookAtPlayerSometimes(6, 30, 60);
      this.makeLove(now, 1, 1);
      const close = this.baby ? 1 : 2;
      if (!this.temptTick(1.25, close)) this.runOne('follow', [[1, () => this.startTempt(1.25, close)], [1, () => this.followAdult(1.25)]]);
      this.randomLookAround(150, 250, 30, 0, 0);
      if (!M.has('walk_target')) this.runOne('move', [[1, () => this.stroll(1)], [1, () => this.walkToLook(1, 3)], [1, [30, 60]]]);
    }
    // PANIC: ArmadilloBallUp (it keeps running when the activity changes)
    if (this.ball.running || (this.activity === 'panic' && this.onGround && !this.inWater && !this.inLava)) this.ballUp(now);
    // ArmadilloAi.updateActivity
    this.activity = M.has('danger_detected_recently') && !M.has('is_panicking') ? 'panic' : 'idle';
  }
  /** ArmadilloBallUp (five minutes at most): curled up while threatened, peeking out now and then, unrolling as the danger fades */
  private ballUp(now: number) {
    const B = this.ball, M = this.mem;
    if (!B.running) { B.running = true; B.end = now + 6000; this.rollUp(); }
    if (now > B.end || !this.scared) {
      B.running = false;
      if (!this.canStayRolledUp()) this.rollOut();
      return;
    }
    if (B.peek > 0) B.peek--;
    if (this.shouldSwitchToScared()) {
      this.switchToState('scared');
      if (this.onGround) this.playSound('entity.armadillo.land', 1, 1);
      return;
    }
    const left = M.left('danger_detected_recently'), danger = left > 75;
    if (danger !== B.danger) B.peek = this.pickPeekTimer();
    B.danger = danger;
    if (this.state === 'scared') {
      if (B.peek === 0 && this.onGround && danger) { this.peek(); B.peek = this.pickPeekTimer(); }
      if (left < DURATION.unrolling) { this.playSound('entity.armadillo.unroll_start', 1, 1); this.switchToState('unrolling'); }
    } else if (this.state === 'unrolling' && left > DURATION.unrolling) this.switchToState('scared');
  }
  private pickPeekTimer(): number { return DURATION.scared + 100 + this.rnd.int(301); }
}

export function armadillo(): MobDef {
  return {
    type: 'armadillo', width: 0.7, height: 0.65, eye: 0.26, babyWidth: Math.fround(0.7 * 0.6), babyHeight: Math.fround(0.65 * 0.6), babyEye: 0.21875,
    maxHealth: 12, speed: 0.14, shadow: 0.4, food: 'armadillo_food',
    sounds: { ambient: 'entity.armadillo.ambient', hurt: 'entity.armadillo.hurt', death: 'entity.armadillo.death', step: 'entity.armadillo.step' },
    // no sound while rolled up, a duller one when hurt then
    sound: (m, kind) => { const a = m as Armadillo; return kind === 'ambient' ? (a.scared ? undefined : 'entity.armadillo.ambient') : kind === 'hurt' && a.scared ? 'entity.armadillo.hurt_reduced' : `entity.armadillo.${kind}`; },
    create: (w, d) => new Armadillo(w, d),
    // Armadillo.checkArmadilloSpawnRules: on the grass, sand and terracotta of the savannas and badlands, in the light
    spawnRule: (c) => c.tag(0, -1, 0, 'armadillo_spawnable_on') && c.light(0, 0, 0) > 8,
    goals: () => {},
  };
}
