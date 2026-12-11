// Sniffers (Sniffer, SnifferAi): big slow animals hatched from the eggs found in warm ocean ruins. Now and then a grown
// one stops to sniff the air, then heads for a spot of dirt, grass, moss or mud nearby it has not dug before, searches
// it nose down, digs, and comes up with torchflower seeds or a pitcher pod, then stands up happy and rests a while. Two
// fed torchflower seeds lay an egg instead of having a young one.
import { Mob, type MobDef, type MobWorld, type Target } from './entity';
import { BrainMob, trackBlock, trackerPos, type Tracker, type WalkTarget } from './piglin';
import { PT } from './path';
import { landRandomPos, spawnChildFromBreeding } from './goals';
import type { LoopSound } from './guardian';

const f = Math.fround;
/** Sniffer.State */
export type SnifferState = 'idling' | 'feeling_happy' | 'scenting' | 'sniffing' | 'searching' | 'digging' | 'rising';
/** the timed behaviours of SnifferAi: their durations (min and max ticks) */
const TIMES: Record<string, [number, number]> = { digging: [160, 180], finished: [40, 40], searching: [600, 600], happy: [40, 100], scenting: [40, 80], sniffing: [40, 80] };

export class Sniffer extends BrainMob {
  /** the animation states the renderer plays, by the tick they started (onSyncedDataUpdated) */
  anim: Partial<Record<'happy' | 'scenting' | 'sniffing' | 'digging' | 'rising', number>> = {};
  /** the timed behaviours running now, and the tick each times out */
  private running = new Map<string, number>();
  private digSound: LoopSound | null = null;
  constructor(w: MobWorld, def: MobDef) {
    super(w, def);
    this.nav.canFloat = true;
    this.malusOverride.set(PT.WATER, -1); this.malusOverride.set(PT.ON_TOP_OF_POWDER_SNOW, -1); this.malusOverride.set(PT.DAMAGE_CAUTIOUS, -1);
    this.sinkTimes = [500, 700];
  }
  get state(): SnifferState { return (this.data.state as SnifferState | undefined) ?? 'idling'; }
  // ---------------- dimensions: lower while it digs (DIGGING_DIMENSIONS), half the size when young
  private get ageScale(): number { return this.baby ? 0.5 : 1; }
  get height(): number { return (this.state === 'digging' ? f(1.75 - 0.4) : 1.75) * this.ageScale * this.scale; }
  get eyeHeight(): number { return (this.state === 'digging' ? 0.81 : 1.05) * this.ageScale * this.scale; }
  maxHeadYRot(): number { return 50; }
  get searching(): boolean { return this.state === 'searching'; }
  get tempted(): boolean { return this.mem.has('tempting_player'); }
  /** canSniff: not tempted, scared, swimming, in love, in the air, riding or on a lead */
  canSniff(): boolean { return !this.tempted && !this.isPanicking() && !this.inWater && this.inLove <= 0 && this.onGround && !this.vehicle && !this.leash; }
  /** getHeadBlock: the block 2.25 ahead of it, a little above its feet */
  private headBlock(): number[] {
    const yr = (this.yRot * Math.PI) / 180, xr = (this.xRot * Math.PI) / 180, c = Math.cos(xr);
    const x = this.x - Math.sin(yr) * c * 2.25, z = this.z + Math.cos(yr) * c * 2.25;
    return [Math.floor(x), Math.floor(this.y + f(0.2)), Math.floor(z)];
  }
  /** canDig: a grown one at rest on the ground, its nose over a block it may dig */
  canDig(): boolean {
    if (this.isPanicking() || this.tempted || this.baby || this.inWater || !this.onGround || this.vehicle) return false;
    const h = this.headBlock(); return this.canDigAt(h[0], h[1] - 1, h[2]);
  }
  /** canDig(pos): sniffer_diggable_block, not dug before, and a way there */
  private canDigAt(x: number, y: number, z: number): boolean {
    const w = this.world;
    if (!w.blockTag(w.getState(x, y, z), 'sniffer_diggable_block')) return false;
    if (this.explored().some((p) => p[0] === x && p[1] === y && p[2] === z)) return false;
    return !!this.nav.createPath(x, y, z, 1)?.reached;
  }
  /** SNIFFER_EXPLORED_POSITIONS: the last twenty spots it dug (kept with it) */
  private explored(): number[][] { return (this.data.explored as number[][] | undefined) ?? []; }
  /** calculateDigPosition: five tries at a random spot on land, further each time, below it */
  private digPosition(): number[] | null {
    for (let i = 0; i < 5; i++) {
      const p = landRandomPos(this, 10 + 2 * i, 3); if (!p) continue;
      const x = Math.floor(p[0]), y = Math.floor(p[1]) - 1, z = Math.floor(p[2]);
      if (this.canDigAt(x, y, z)) return [x, y, z];
    }
    return null;
  }
  /** transitionTo: the new state, its sound, and its animation */
  transitionTo(s: SnifferState) {
    switch (s) {
      case 'feeling_happy': this.playSound('entity.sniffer.happy', 1, 1); break;
      case 'scenting': this.playSound('entity.sniffer.scenting', 1, this.baby ? 1.3 : 1); break;
      case 'sniffing': this.playSound('entity.sniffer.sniffing', 1, 1); break;
      case 'rising': this.playSound('entity.sniffer.digging_stop', 1, 1); break;
      case 'digging':
        // onDiggingStart: the seed comes up six seconds in; entity event 63 starts the digging sound (SnifferSoundInstance)
        this.data.dropSeedAt = this.tickCount + 120;
        this.digSound?.stop(); this.digSound = this.world.loopSound?.('entity.sniffer.digging', false) ?? null;
        break;
    }
    if (s !== this.state) {
      this.data.state = s;
      // onSyncedDataUpdated: the animation of the new state starts
      const a = this.anim, t = this.tickCount; a.happy = a.scenting = a.sniffing = a.digging = a.rising = undefined;
      const k = ({ feeling_happy: 'happy', scenting: 'scenting', sniffing: 'sniffing', digging: 'digging', rising: 'rising' } as const)[s as 'feeling_happy'];
      if (k) a[k] = t;
    }
  }
  /** resetSniffing */
  private resetSniffing() { this.mem.erase('sniffer_digging'); this.mem.erase('sniffer_sniffing_target'); this.transitionTo('idling'); }
  /** Sniffer.canMate: both at rest, scenting or happy */
  protected canMateWith(o: Mob): boolean {
    const ok = (s: SnifferState) => s === 'idling' || s === 'scenting' || s === 'feeling_happy';
    return o instanceof Sniffer && ok(this.state) && ok(o.state) && super.canMateWith(o);
  }
  /** Sniffer.spawnChildFromBreeding: an egg drops instead of a young one */
  protected bredWith(p: Mob) {
    this.world.spawnItem(this.x, this.y, this.z, { id: 'sniffer_egg', count: 1 });
    this.playSound('block.sniffer_egg.plop', 1, (this.rnd.float() - this.rnd.float()) * 0.2 + 0.5);
    spawnChildFromBreeding(this, p, true);
  }
  protected playEatingSound() { this.playSound('entity.sniffer.eat', 1, 0.8 + this.rnd.float() * 0.4); }
  /** jumpFromGround: a jump while it wants to move but hardly does gives it a little push forwards */
  protected jumpFromGround() {
    super.jumpFromGround();
    if (this.speed > 0 && this.vx * this.vx + this.vz * this.vz < 0.01) this.moveRelative(0.1, 0, 0, 1);
  }
  protected die() { this.transitionTo('idling'); super.die(); }

  // ---------------- every tick
  tick() {
    if (this.state === 'searching' && this.tickCount % 20 === 0) this.playSound('entity.sniffer.searching', 1, 1);
    if (this.state === 'digging') { this.diggingParticles(); this.dropSeed(); }
    super.tick();
    // SnifferSoundInstance: the digging sound follows it while it digs or searches, and stops when it does neither
    if (this.digSound) {
      if (this.removed || (this.state !== 'digging' && this.state !== 'searching') || this.digSound.done) { this.digSound.stop(); this.digSound = null; }
      else this.digSound.set(1, 1, this.x, this.y, this.z);
    }
  }
  /** emitDiggingParticles: between 1.7 and 6 seconds into the dig, bits of the block under its nose, with a sound every half second */
  private diggingParticles() {
    const w = this.world, start = this.anim.digging; if (start === undefined) return;
    const ms = (this.tickCount - start) * 50;
    if (ms > 1700 && ms < 6000) {
      const h = this.headBlock(), below = w.getState(h[0], h[1] - 1, h[2]);
      if (!(w.info.flags[below] & 1)) {
        for (let i = 0; i < 30; i++) w.blockDust?.(below, h[0] + 0.5, h[1] + 0.5 - f(0.65), h[2] + 0.5, h[0], h[1] - 1, h[2]);
        if (this.tickCount % 10 === 0) { const t = w.info.soundTypes[w.info.blockData.get(w.blocks.name(below))?.sound ?? 0]; if (t) this.playSound(t[5], 0.5, 0.5); }
      }
    }
    // GameEvent.ENTITY_ACTION at the block under its nose, every half second of the dig
    if (this.tickCount % 10 === 0) { const h = this.headBlock(); w.gameEvent?.('entity_action', h[0] + 0.5, h[1] + 0.5, h[2] + 0.5, this); }
  }
  /** dropSeed: the gift of gameplay/sniffer_digging at the block under its nose, at that tick */
  private dropSeed() {
    if (this.data.dropSeedAt !== this.tickCount) return;
    const h = this.headBlock(), w = this.world;
    // (a new ItemEntity at the block's corner, with the default pickup delay)
    for (const s of w.loot('gameplay/sniffer_digging', this)) w.spawnItem(h[0], h[1], h[2], s);
    this.playSound('entity.sniffer.drop_seed', 1, 1);
  }

  // ---------------- the brain (SnifferAi)
  protected sense() { this.senseAnimal(this.def.food); }
  private run(name: string, now: number) { const [lo, hi] = TIMES[name]; this.running.set(name, now + lo + this.rnd.int(hi + 1 - lo)); }
  private isRunning(name: string): boolean { return this.running.has(name); }
  /** the walk target's block (PositionTracker.currentBlockPosition) */
  private walkBlock(): number[] | null { const wt = this.mem.get<WalkTarget>('walk_target'); if (!wt) return null; const p = trackerPos(wt.t); return [Math.floor(p[0]), Math.floor(p[1]), Math.floor(p[2])]; }
  protected think() {
    const M = this.mem, now = this.world.gameTime();
    // ---- core: Swim, AnimalPanic (that stops any sniffing), MoveToTargetSink after this, CountDownCooldownTicks
    this.swimUp(0.8);
    this.animalPanic(now, 2, true, () => this.resetSniffing());
    // ---- the activity's behaviours that may start
    if (this.activity === 'dig') {
      // Digging: nose down for eight to nine seconds; FinishedDigging: getting up again once the cooldown is set
      if (!this.isRunning('digging') && !M.has('is_panicking') && !M.has('walk_target') && M.has('sniffer_digging') && !M.has('sniff_cooldown') && this.canSniff()) { this.run('digging', now); this.transitionTo('digging'); }
      if (!this.isRunning('finished') && !M.has('is_panicking') && !M.has('walk_target') && M.has('sniffer_digging') && M.has('sniff_cooldown')) { this.run('finished', now); this.transitionTo('rising'); }
    } else if (this.activity === 'sniff') {
      // Searching: after the scent, nose down, for thirty seconds at most
      if (!this.isRunning('searching') && M.has('walk_target') && !M.has('is_panicking') && M.has('sniffer_sniffing_target') && this.canSniff()) { this.run('searching', now); this.transitionTo('searching'); }
    } else {
      // AnimalMakeLove and FollowTemptation (both stop any sniffing), LookAtTargetSink, FeelingHappy, then RunOne
      const wasLove = M.has('breed_target');
      this.makeLove(now, 1, 2);
      if (!wasLove && M.has('breed_target')) this.resetSniffing();
      const close = this.baby ? 2.5 : 3.5;
      if (!this.temptTick(f(1.25), close) && this.startTempt(f(1.25), close)) this.resetSniffing();
      if (!this.isRunning('happy') && M.has('sniffer_happy')) { this.run('happy', now); this.transitionTo('feeling_happy'); }
      if (!this.isRunning('scenting') && !this.isRunning('sniffing')) {
        this.runOne('idle', [
          [2, () => this.walkToLook(1, 3)],
          // Scenting: a sniff of the air, while it does nothing else that matters
          [1, () => { if (M.has('is_panicking') || M.has('sniffer_digging') || M.has('sniffer_sniffing_target') || M.has('sniffer_happy') || M.has('breed_target') || this.tempted) return false; this.run('scenting', now); this.transitionTo('scenting'); return true; }],
          // Sniffing: a long sniff, after which it may know where to dig
          [1, () => { if (M.has('walk_target') || M.has('sniffer_sniffing_target') || M.has('sniff_cooldown') || this.baby || !this.canSniff()) return false; this.run('sniffing', now); this.transitionTo('sniffing'); return true; }],
          [1, () => this.lookAtNearest((t) => t.isPlayer, 6)],
          [1, () => this.stroll(1)],
          [2, [5, 20]],
        ]);
      }
    }
    // ---- the behaviours running: each stops when it times out or may not go on
    for (const [name, end] of [...this.running]) {
      const timedOut = now > end;
      if (!timedOut && this.stillUse(name)) continue;
      this.running.delete(name);
      this.stop(name, timedOut, now);
    }
    // SnifferAi.updateActivity: digging, else sniffing, else idle (when one of them may run)
    const dig = !M.has('is_panicking') && !M.has('walk_target') && M.has('sniffer_digging');
    const sniff = !M.has('is_panicking') && M.has('sniffer_sniffing_target') && M.has('walk_target');
    if (dig) this.setActivity('dig'); else if (sniff) this.setActivity('sniff'); else if (!M.has('sniffer_digging')) this.setActivity('idle');
  }
  private stillUse(name: string): boolean {
    const M = this.mem;
    switch (name) {
      case 'digging': return M.has('sniffer_digging') && this.canDig() && this.inLove <= 0;
      case 'finished': return M.has('sniffer_digging');
      case 'searching': {
        if (!this.canSniff()) { this.transitionTo('idling'); return false; }
        const wb = this.walkBlock(), t = M.get<number[]>('sniffer_sniffing_target');
        return !!wb && !!t && wb[0] === t[0] && wb[1] === t[1] && wb[2] === t[2];
      }
      case 'sniffing': return this.canSniff();
      default: return true;
    }
  }
  private stop(name: string, finished: boolean, now: number) {
    const M = this.mem;
    switch (name) {
      case 'digging':
        if (finished) M.set('sniff_cooldown', true, 9600); else this.resetSniffing();
        break;
      case 'finished':
        // onDiggingComplete: a dig seen through marks the block under it as explored
        this.transitionTo('idling');
        if (finished) { const l = this.explored().slice(0, 20); l.unshift([Math.floor(this.x), Math.floor(this.y - 0.2), Math.floor(this.z)]); this.data.explored = l; }
        M.erase('sniffer_digging'); M.set('sniffer_happy', true);
        break;
      case 'searching':
        if (this.canDig() && this.canSniff()) M.set('sniffer_digging', true);
        M.erase('walk_target'); M.erase('sniffer_sniffing_target');
        break;
      case 'happy': this.transitionTo('idling'); M.erase('sniffer_happy'); break;
      case 'scenting': this.transitionTo('idling'); break;
      case 'sniffing': {
        this.transitionTo('idling');
        if (!finished) break;
        const p = this.digPosition();
        if (p) { M.set('sniffer_sniffing_target', p); this.setWalk(trackBlock(p[0], p[1], p[2]), f(1.25), 0); }
        break;
      }
    }
    void now;
  }
}
export type { Tracker, Target };

export function sniffer(): MobDef {
  return {
    type: 'sniffer', width: 1.9, height: 1.75, eye: 1.05, babyWidth: 0.95, babyHeight: 0.875, babyEye: 0.525,
    maxHealth: 14, speed: f(0.1), shadow: 1.1, food: 'sniffer_food', babyAge: -48000,
    sounds: { ambient: 'entity.sniffer.idle', hurt: 'entity.sniffer.hurt', death: 'entity.sniffer.death', step: 'entity.sniffer.step' },
    // getAmbientSound: quiet while it digs or searches
    sound: (m, kind) => (kind === 'ambient' ? ((m as Sniffer).state === 'digging' || (m as Sniffer).state === 'searching' ? undefined : 'entity.sniffer.idle') : `entity.sniffer.${kind}`),
    create: (w, d) => new Sniffer(w, d),
    goals: () => {},
  };
}
