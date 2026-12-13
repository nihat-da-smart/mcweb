// Wardens (Warden, WardenAi, AngerManagement, AngerLevel, and the behaviours Emerging, Digging, Roar, Sniffing, TryToSniff,
// SetRoarTarget, SetWardenLookTarget and SonicBoom): the blind guardians of the deep dark. A warden comes out of the ground
// when a shrieker sounds a fourth warning. It finds its way by vibrations and by smell: each thing it hears or bumps into
// makes it angrier with whoever was behind it, and it goes to look where the sound came from. Once it is angry enough it
// roars and hunts that one down, with a blow that does thirty points of harm and, when it cannot reach, a sonic boom
// through any wall. Darkness spreads from it every six seconds. A warden that is left alone for a minute digs back down.
import { Mob, type MobDef, type MobWorld, type HurtSource, type Target, type PlayerRef } from './entity';
import { standsWithin } from '../worldborder';
import { BrainMob, trackBlock, trackEntity } from './piglin';
import { PT } from './path';
import { BYPASSES_INVULNERABILITY, IS_PROJECTILE } from '../combat';
import { F } from '../../shared/stateinfo';
import { newVibData, isLiving, responsible, type VibData, type VibUser, type GListener, type GSource, type Vibrations } from '../vibrations';

const f = Math.fround;
const DEG = Math.PI / 180;
/** WardenAi: the time each behaviour takes (EMERGE_DURATION, DIGGING_DURATION, ROAR_DURATION, SNIFFING_DURATION) */
const EMERGE = 134, DIG = 100, ROAR = 84, SNIFF = 84;
/** SonicBoom: how long it lasts, when the boom goes off; WardenAi.DIGGING_COOLDOWN */
const BOOM = 60, BOOM_DELAY = 34, DIG_COOLDOWN = 1200;
/** AngerLevel: the least anger of AGITATED and ANGRY; AngerManagement.MAX_ANGER */
const AGITATED = 40, ANGRY = 80, MAX_ANGER = 150;
/** AngerLevel's ambient and listening sounds (CALM, AGITATED, ANGRY) */
const AMBIENT = ['entity.warden.ambient', 'entity.warden.agitated', 'entity.warden.angry'];
const LISTENING = ['entity.warden.listening', 'entity.warden.listening_angry', 'entity.warden.listening_angry'];
/** the brain memories a save keeps (the ones with a codec) */
const SAVED = ['recent_projectile', 'is_sniffing', 'is_emerging', 'roar_sound_delay', 'dig_cooldown', 'roar_sound_cooldown', 'sniff_cooldown', 'touch_cooldown', 'vibration_cooldown', 'sonic_boom_cooldown', 'sonic_boom_sound_cooldown', 'sonic_boom_sound_delay'];
/** the memory each activity erases when the brain leaves it (WardenAi: ActivityData.create with a memory) */
const ACTIVITY_MEMORY: Record<string, string> = { emerge: 'is_emerging', investigate: 'disturbance_location', sniff: 'is_sniffing', roar: 'roar_target', fight: 'attack_target' };

/** what a warden needs from the game */
export interface WardenHooks {
  /** the game events and their vibrations (its listener registers there) */
  vibes(): Vibrations | null;
  /** Warden.applyDarknessAround (MobEffectUtil.addEffectToPlayersAround) */
  darkness(x: number, y: number, z: number, source: Mob | null, radius: number): void;
  /** the KNOCKBACK_RESISTANCE attribute of the player (its armour) */
  playerKnockbackResistance(): number;
}
export type WardenPose = 'standing' | 'emerging' | 'digging' | 'roaring' | 'sniffing';
const typeOf = (t: Target) => (t.isPlayer ? 'player' : (t as Mob).def?.type);
const uid = (t: Target): string => (t.isPlayer ? 'player' : ((t as Mob).data.uuid ??= Math.random().toString(36).slice(2) + Date.now().toString(36)));
const levelOf = (anger: number) => (anger >= ANGRY ? 2 : anger >= AGITATED ? 1 : 0);

/**
 * AngerManagement: how angry the warden is with each suspect (at most 150, a point less every second). The suspects are kept
 * in order: those it is angry with first, players before the rest, then the angrier first. Suspects not in the world yet
 * (after a load) wait by their uuid until they turn up
 */
export class AngerManagement {
  suspects: Target[] = []; readonly by = new Map<Target, number>(); readonly byUuid = new Map<string, number>();
  private highest = 0; private conversionDelay = Math.floor(Math.random() * 3);
  constructor(private filter: (t: Target) => boolean) {}
  /** a second has gone by: the anger fades, suspects gone or no longer fit to be targeted are dropped */
  tick(resolve: (uuid: string) => Target | null) {
    if (--this.conversionDelay <= 0) { this.convertFromUuids(resolve); this.conversionDelay = 2; }
    for (const [k, v] of [...this.byUuid]) { if (v <= 1) this.byUuid.delete(k); else this.byUuid.set(k, v - 1); }
    for (const [e, v] of [...this.by]) {
      if (v > 1 && this.filter(e) && !(e as Mob).removed) this.by.set(e, v - 1);
      else { this.suspects = this.suspects.filter((s) => s !== e); this.by.delete(e); }
    }
    this.sort();
  }
  /** sortAndUpdateHighestAnger */
  private sort() {
    this.highest = 0;
    for (const e of this.suspects) this.highest = Math.max(this.highest, this.by.get(e) ?? 0);
    this.suspects.sort((a, b) => {
      if (a === b) return 0;
      const x = this.by.get(a) ?? 0, y = this.by.get(b) ?? 0, ax = x >= ANGRY, ay = y >= ANGRY;
      if (ax !== ay) return ax ? -1 : 1;
      if (a.isPlayer !== b.isPlayer) return a.isPlayer ? -1 : 1;
      return y - x;
    });
  }
  private convertFromUuids(resolve: (uuid: string) => Target | null) {
    for (const [k, v] of [...this.byUuid]) { const e = resolve(k); if (e) { this.by.set(e, v); this.suspects.push(e); this.byUuid.delete(k); } }
  }
  /** increaseAnger: the anger after the increase (a suspect waiting by its uuid brings what it had along) */
  increase(e: Target, amount: number): number {
    const isNew = !this.by.has(e);
    let cur = Math.min(MAX_ANGER, (this.by.get(e) ?? 0) + amount);
    if (isNew) { const k = uid(e); cur += this.byUuid.get(k) ?? 0; this.byUuid.delete(k); this.suspects.push(e); }
    this.by.set(e, cur);
    this.sort();
    return cur;
  }
  clear(e: Target) { this.by.delete(e); this.suspects = this.suspects.filter((s) => s !== e); this.sort(); }
  /** getActiveEntity: the first suspect it may still target */
  top(): Target | null { return this.suspects.find((s) => this.filter(s)) ?? null; }
  /** getActiveAnger: the anger with its target, or the highest anger without one */
  active(target: Target | null | undefined): number { return target ? this.by.get(target) ?? 0 : this.highest; }
  save(): [string, number][] { return [...this.suspects.map((e): [string, number] => [uid(e), this.by.get(e) ?? 0]), ...this.byUuid]; }
  load(o: unknown) {
    if (!Array.isArray(o)) return;
    for (const e of o) if (Array.isArray(e) && typeof e[0] === 'string' && typeof e[1] === 'number' && e[1] >= 0) this.byUuid.set(e[0], e[1]);
  }
}

export class Warden extends BrainMob {
  /** the pose (Entity.DATA_POSE) */
  pose: WardenPose = 'standing';
  /** the animation states the renderer plays, by the tick they started (AnimationState) */
  anim: Partial<Record<'roar' | 'sniff' | 'emerge' | 'dig' | 'attack' | 'sonicBoom', number>> = {};
  /** tendrilAnimation (ten ticks after a vibration) and heartAnimation (ten ticks after a beat), with their last values */
  tendril = 0; tendrilO = 0; heart = 0; heartO = 0;
  /** CLIENT_ANGER_LEVEL: the active anger, as the client was last told of it (the heart beats faster) */
  clientAnger = 0;
  readonly anger = new AngerManagement((t) => this.canTargetEntity(t));
  /** VibrationSystem.Data of its listener */
  vib: VibData = newVibData();
  private readonly user: VibUser; private readonly listener: GListener;
  /** the behaviours that run over several ticks: the tick each times out, -1 when not running */
  private emergeEnd = -1; private digEnd = -1; private roarEnd = -1; private sniffEnd = -1; private boomEnd = -1;
  /** SonicBoom.tick turns the head to the target after the look sink has had its say */
  private boomLook: Target | null = null;
  private restored = false;
  constructor(w: MobWorld, def: MobDef, private h: WardenHooks) {
    super(w, def);
    this.nav.canFloat = true; this.nav.xzCost = true;
    for (const [t, v] of [[PT.UNPASSABLE_RAIL, 0], [PT.DAMAGING, 8], [PT.POWDER_SNOW, 8], [PT.LAVA, 8], [PT.FIRE, 0], [PT.FIRE_IN_NEIGHBOR, 0]]) this.malusOverride.set(t, v);
    // VibrationUser: it hears from its eyes (as high as they are when it stands) out to sixteen blocks
    const eye = def.eye;
    this.user = {
      radius: 16, listens: 'warden_can_listen', avoidable: true,
      pos: () => (this.removed ? null : [this.x, this.y + eye, this.z]),
      canReceive: (_x, _y, _z, _ev, src) => this.alive && !this.mem.has('vibration_cooldown') && !this.diggingOrEmerging() && !(isLiving(src) && !this.canTargetEntity(src)),
      onReceive: (x, y, z, _ev, src, owner) => this.onVibration(x, y, z, src, owner),
    };
    this.listener = { radius: 16, pos: () => this.user.pos(), handle: (ev, src, state, x, y, z) => !!this.h.vibes()?.hear(this.vib, this.user, ev, src, state, x, y, z), gone: () => this.removed };
  }
  // ---------------- the body
  /** getDefaultDimensions: a block high while it digs or comes up */
  get height(): number { return (this.diggingOrEmerging() ? 1 : this.def.height) * this.scale; }
  get eyeHeight(): number { return (this.diggingOrEmerging() ? f(0.85) : this.def.eye) * this.scale; }
  diggingOrEmerging(): boolean { return this.pose === 'digging' || this.pose === 'emerging'; }
  setPose(p: WardenPose) {
    if (p === this.pose) return;
    this.pose = p;
    // onSyncedDataUpdated(DATA_POSE): the animation of the new pose starts
    const t = this.tickCount, a = this.anim;
    if (p === 'emerging') a.emerge = t; else if (p === 'digging') a.dig = t; else if (p === 'roaring') a.roar = t; else if (p === 'sniffing') a.sniff = t;
  }
  pushable(): boolean { return !this.diggingOrEmerging() && super.pushable(); }
  ignoresExplosion(): boolean { return this.diggingOrEmerging(); }
  /** getWalkTargetValue: any spot is as good as another (and it spawns in any light) */
  walkTargetValue(): number { return 0; }
  /** canRide */
  canRide(): boolean { return false; }
  /** removeWhenFarAway: a warden never despawns (only Peaceful sends it away) */
  despawns(): boolean { return false; }
  /** getSecondsToDisableBlocking: a shield it strikes is down for five seconds */
  disableBlockingSeconds(): number { return 5; }
  /** nextStep: a step every 0.55 of a block walked, heavy and loud */
  protected nextStepAt(dist: number): number { return f(dist + f(0.55)); }
  protected playStepSound() { this.playSound('entity.warden.step', 10, 1); }
  dampensVibrations(): boolean { return true; }
  /** getAmbientSound: its anger's sound, none while it roars, digs or comes up */
  ambientSound(): string | undefined { return this.pose === 'roaring' || this.diggingOrEmerging() ? undefined : AMBIENT[this.angerLevel()]; }
  // ---------------- every tick
  tick() {
    if (!this.restored) this.restore();
    const v = this.h.vibes();
    // VibrationSystem.Ticker: a vibration on its way arrives
    if (v && this.alive) { v.mobListeners.add(this.listener); v.tick(this.vib, this.user); }
    // (a warden that is kept, named or riding, never digs down)
    if (this.data.persistent || this.vehicle) this.setDigCooldown();
    super.tick();
    if (this.removed) return;
    // the client's part: the heart beats faster the angrier it is, the tendrils and the heart fade, dirt flies as it digs or comes up
    if (this.tickCount % this.heartBeatDelay() === 0) { this.heart = 10; this.playSound('entity.warden.heartbeat', 5, this.voicePitch()); }
    this.tendrilO = this.tendril; if (this.tendril > 0) this.tendril--;
    this.heartO = this.heart; if (this.heart > 0) this.heart--;
    if (this.pose === 'emerging') this.diggingParticles(this.anim.emerge); else if (this.pose === 'digging') this.diggingParticles(this.anim.dig);
  }
  private heartBeatDelay(): number { return 40 - Math.floor(Math.min(Math.max(f(this.clientAnger / ANGRY), 0), 1) * 30); }
  tendrilAt(partial: number): number { return (this.tendrilO + (this.tendril - this.tendrilO) * partial) / 10; }
  heartAt(partial: number): number { return (this.heartO + (this.heart - this.heartO) * partial) / 10; }
  /** clientDiggingParticles: for four and a half seconds of the animation, bits of the block under it */
  private diggingParticles(start: number | undefined) {
    if (start === undefined || (this.tickCount - start) * 50 >= 4500) return;
    const w = this.world, s = w.getState(Math.floor(this.x), Math.floor(this.y - 1.0e-5), Math.floor(this.z));
    if (w.info.flags[s] & (F.INVISIBLE | F.AIR)) return;
    for (let i = 0; i < 30; i++) {
      const x = this.x + (-0.7 + this.rnd.float() * 1.4), z = this.z + (-0.7 + this.rnd.float() * 1.4);
      w.blockDust?.(s, x, this.y, z, Math.floor(x), Math.floor(this.y), Math.floor(z));
    }
  }
  protected customServerAiStep() {
    this.boomLook = null;
    super.customServerAiStep();
    if (this.removed) return;
    const bl = this.boomLook as Target | null; if (bl) this.lookCtl.setLookAt(bl.x, bl.y, bl.z);
    // darkness around it every six seconds; the anger fades every second (and the client hears how angry it is)
    if ((this.tickCount + this.id) % 120 === 0) this.h.darkness(this.x, this.y, this.z, this, 20);
    if (this.tickCount % 20 === 0) { this.anger.tick((k) => this.resolve(k)); this.clientAnger = this.activeAnger(); }
    this.updateActivity();
  }
  /** Level.getEntity by uuid: the player or a mob in the world */
  private resolve(k: string): Target | null {
    const w = this.world;
    if (k === 'player') return w.player;
    return w.mobs.find((m) => !m.removed && m.data.uuid === k) ?? null;
  }

  // ---------------- anger
  /** canTargetEntity: something living here, not in creative or spectating, not an armour stand or another warden */
  canTargetEntity(e: Target | null | undefined): e is Target {
    if (!e || !e.alive) return false;
    // (inside the world border)
    if (!standsWithin(e)) return false;
    if (e.isPlayer) return !e.creative && !(e as PlayerRef).spectator;
    return !(e instanceof Warden) && typeOf(e) !== 'armor_stand' && !(e as Mob).removed;
  }
  private activeAnger(): number { return this.anger.active(this.mem.get<Target>('attack_target')); }
  /** getAngerLevel: 0 calm, 1 agitated, 2 angry */
  angerLevel(): number { return levelOf(this.activeAnger()); }
  /** getEntityAngryAt */
  entityAngryAt(): Target | null { return this.angerLevel() === 2 ? this.anger.top() : null; }
  increaseAngerAt(e: Target | null | undefined, amount = 35, sound = true) {
    if (!this.canTargetEntity(e)) return;
    this.setDigCooldown();
    const maybeSwitch = !this.mem.get<Target>('attack_target')?.isPlayer;
    const n = this.anger.increase(e, amount);
    // a player it is now angry with takes over from a mob it was fighting
    if (e.isPlayer && maybeSwitch && levelOf(n) === 2) this.mem.erase('attack_target');
    if (sound && this.pose !== 'roaring') this.playSound(LISTENING[this.angerLevel()], 10, this.voicePitch());
  }
  setAttackTarget(t: Target) {
    const M = this.mem;
    M.erase('roar_target'); M.set('attack_target', t); M.erase('cant_reach_walk_target_since');
    M.set('sonic_boom_cooldown', true, 200);
  }
  /** WardenAi.setDigCooldown: a warden that has something to do digs down a minute later at the soonest */
  setDigCooldown() { if (this.mem.has('dig_cooldown')) this.mem.set('dig_cooldown', true, DIG_COOLDOWN); }
  /** WardenAi.setDisturbanceLocation: somewhere to go and look, unless it is angry with someone or fighting */
  setDisturbanceLocation(x: number, y: number, z: number) {
    const M = this.mem;
    if (this.entityAngryAt() || M.has('attack_target')) return;
    this.setDigCooldown();
    M.set('sniff_cooldown', true, 100); M.set('look_target', trackBlock(x, y, z), 100); M.set('disturbance_location', [x, y, z], 100);
    M.erase('walk_target');
  }
  /** VibrationUser.onReceiveVibration: the tendrils click; whoever made it (who shot what landed) angers it, and it goes to see */
  private onVibration(x: number, y: number, z: number, src: GSource | null, owner: Target | null) {
    if (!this.alive) return;
    const M = this.mem;
    M.set('vibration_cooldown', true, 40);
    this.tendril = 10;
    this.playSound('entity.warden.tendril_clicks', 5, this.voicePitch());
    let sx = x, sy = y, sz = z;
    if (owner) {
      if (this.distSq(owner.x, owner.y, owner.z) < 900) {
        // a second projectile within five seconds gives the shooter away
        if (M.has('recent_projectile')) {
          if (this.canTargetEntity(owner)) { sx = Math.floor(owner.x); sy = Math.floor(owner.y); sz = Math.floor(owner.z); }
          this.increaseAngerAt(owner);
        } else this.increaseAngerAt(owner, 10, true);
      }
      M.set('recent_projectile', true, 100);
    } else this.increaseAngerAt(responsible(src));
    if (this.angerLevel() !== 2) {
      // (26.4: the one behind it, getLastDamagingEntity, is the one that counts)
      const act = this.anger.top(), resp = responsible(src) ?? src;
      if (owner || !act || act === resp) this.setDisturbanceLocation(sx, sy, sz);
    }
  }

  // ---------------- blows
  hurt(type: string, amount: number, src: HurtSource | null = null): boolean {
    // isInvulnerableTo: nothing but the void and a kill harms it while it digs or comes up
    if (this.diggingOrEmerging() && !BYPASSES_INVULNERABILITY.has(type)) return false;
    const was = super.hurt(type, amount, src);
    if (!this.diggingOrEmerging()) {
      // hurtServer: furious with the attacker, and straight at it if it struck by hand or stood within five blocks
      const by = src?.by ?? null;
      this.increaseAngerAt(by, ANGRY + 20, false);
      const direct = !IS_PROJECTILE.has(type) && type !== 'indirect_magic' && type !== 'explosion' && type !== 'player_explosion';
      if (by && !this.mem.has('attack_target') && (direct || this.distSq(by.x, by.y, by.z) < 25) && by !== this) this.setAttackTarget(by);
    }
    return was;
  }
  /** doHurtTarget: the roar stops and the swing starts (entity event 4), the thud; no sonic boom for two seconds */
  attackTarget(t: Target): boolean {
    this.anim.roar = undefined; this.anim.attack = this.tickCount;
    this.playSound('entity.warden.attack_impact', 10, this.voicePitch());
    this.mem.set('sonic_boom_cooldown', true, 40);
    const ok = super.attackTarget(t);
    if (ok) {
      // causeExtraKnockback: its attack knockback (1.5, halved) throws the target the way it faces
      const s = Math.sin(this.yRot * DEG), c = -Math.cos(this.yRot * DEG);
      if (t.isPlayer) this.world.knockPlayer?.(0.75, s, c); else (t as Mob).knockback(0.75, s, c);
      this.vx *= 0.6; this.vz *= 0.6;
    }
    return ok;
  }
  /** doPush: whatever it bumps into it takes for a disturbance, once a second */
  protected pushEntities() {
    super.pushEntities();
    const b = this.box(), w = this.world;
    const touch = (q: number[]) => b[0] < q[3] && b[3] > q[0] && b[1] < q[4] && b[4] > q[1] && b[2] < q[5] && b[5] > q[2];
    for (const o of w.mobs) if (o !== this && !o.removed && o.alive && o.pushable() && touch(o.box())) this.doPush(o);
    const p = w.player as PlayerRef, hw = p.width / 2;
    if (p.alive && !p.spectator && touch([p.x - hw, p.y, p.z - hw, p.x + hw, p.y + p.height, p.z + hw])) this.doPush(p);
  }
  private doPush(e: Target) {
    if (this.mem.has('touch_cooldown')) return;
    this.mem.set('touch_cooldown', true, 20);
    this.increaseAngerAt(e);
    this.setDisturbanceLocation(Math.floor(e.x), Math.floor(e.y), Math.floor(e.z));
  }

  // ---------------- the brain (WardenAi)
  /** WARDEN_ENTITY_SENSOR: the nearest player it could target, else the nearest anything else */
  protected sense() {
    const ok = (t: Target) => this.canTargetEntity(t);
    this.mem.set('nearest_attackable', this.nearest.find((t) => t.isPlayer && ok(t)) ?? this.nearest.find((t) => !t.isPlayer && ok(t)));
  }
  protected activityMemory(a: string): string | undefined { return ACTIVITY_MEMORY[a]; }
  /** Mob.finalizeSpawn: a minute before it may dig down; one summoned by a shrieker comes up out of the ground */
  finalizeSpawn(reason?: string) {
    this.mem.set('dig_cooldown', true, DIG_COOLDOWN);
    if (reason === 'triggered') { this.setPose('emerging'); this.mem.set('is_emerging', true, EMERGE); this.playSound('entity.warden.agitated', 5, 1); }
  }
  /** WardenAi.updateActivity */
  private updateActivity() {
    const M = this.mem;
    this.setActivity(M.has('is_emerging') ? 'emerge' : !M.has('roar_target') && !M.has('dig_cooldown') ? 'dig' : M.has('roar_target') ? 'roar' : M.has('attack_target') ? 'fight' : M.has('disturbance_location') ? 'investigate' : M.has('is_sniffing') ? 'sniff' : 'idle');
  }
  /** Entity.closerThan(entity, xz, y) */
  private closerThan(t: Target, xz: number, y: number): boolean { const dx = t.x - this.x, dz = t.z - this.z, dy = t.y - this.y; return dx * dx + dz * dz < xz * xz && dy * dy < y * y; }
  /** SetRoarTarget(getEntityAngryAt) */
  private setRoarTarget() {
    const M = this.mem;
    if (M.has('roar_target') || M.has('attack_target')) return;
    const t = this.entityAngryAt(); if (!this.canTargetEntity(t)) return;
    M.set('roar_target', t); M.erase('cant_reach_walk_target_since');
  }
  /** the behaviours that may start, by priority, then those running (Brain.tick); the look and walk sinks run after */
  protected think() {
    const M = this.mem, now = this.world.gameTime(), act = this.activity;
    // ---- core: Swim(0.8); SetWardenLookTarget: the one it is about to roar at, else where the disturbance was
    this.swimUp(0.8);
    if (!M.has('attack_target')) {
      const rt = M.get<Target>('roar_target'), dl = M.get<number[]>('disturbance_location');
      const p = rt ? [Math.floor(rt.x), Math.floor(rt.y), Math.floor(rt.z)] : dl;
      if (p) M.set('look_target', trackBlock(p[0], p[1], p[2]));
    }
    // ---- dig (ForceUnmount: it never rides); Digging: on the ground it sinks out of sight, in a liquid it just goes
    if (act === 'dig' && this.digEnd < 0 && !M.has('attack_target') && !M.has('walk_target') && (this.onGround || this.inWater || this.inLava)) {
      this.digEnd = now + DIG;
      if (this.onGround) { this.setPose('digging'); this.playSound('entity.warden.dig', 5, 1); }
      else { this.playSound('entity.warden.agitated', 5, 1); this.removed = true; return; }
    }
    // ---- emerge: Emerging
    if (act === 'emerge' && this.emergeEnd < 0 && M.has('is_emerging') && !M.has('walk_target')) {
      this.emergeEnd = now + EMERGE; this.setPose('emerging'); this.playSound('entity.warden.emerge', 5, 1);
    }
    // ---- investigate: SetRoarTarget, GoToTargetLocation (near the disturbance, within two blocks)
    if (act === 'investigate') {
      this.setRoarTarget();
      const dl = M.get<number[]>('disturbance_location');
      if (dl && !M.has('attack_target') && !M.has('walk_target')) {
        const bx = Math.floor(this.x), by = Math.floor(this.y), bz = Math.floor(this.z);
        if (!((dl[0] - bx) ** 2 + (dl[1] - by) ** 2 + (dl[2] - bz) ** 2 < 4)) this.walkAndLook(trackBlock(dl[0] + this.rnd.int(3) - 1, dl[1], dl[2] + this.rnd.int(3) - 1), f(0.7), 2);
      }
    }
    // ---- sniff: SetRoarTarget, Sniffing
    if (act === 'sniff') {
      this.setRoarTarget();
      if (this.sniffEnd < 0 && M.has('is_sniffing') && !M.has('attack_target') && !M.has('walk_target')) { this.sniffEnd = now + SNIFF; this.playSound('entity.warden.sniff', 5, 1); }
    }
    // ---- roar: Roar (it turns to the one it is angry with, and is angrier still)
    if (act === 'roar' && this.roarEnd < 0) {
      const rt = M.get<Target>('roar_target');
      if (rt && !M.has('attack_target')) {
        this.roarEnd = now + ROAR;
        M.set('roar_sound_delay', true, 25); M.erase('walk_target'); this.setLook(trackEntity(rt, true));
        this.setPose('roaring'); this.increaseAngerAt(rt, 20, false);
      }
    }
    // ---- idle: SetRoarTarget, TryToSniff (something to smell about it), RunOne of a stroll or nothing (not while it sniffs)
    if (act === 'idle') {
      this.setRoarTarget();
      if (!M.has('sniff_cooldown') && M.has('nearest_attackable') && !M.has('disturbance_location')) {
        M.set('is_sniffing', true); M.set('sniff_cooldown', true, 100 + this.rnd.int(101)); M.erase('walk_target'); this.setPose('sniffing');
      }
      if (!M.has('is_sniffing')) this.runOne('idle', [[2, () => this.stroll(f(0.5))], [1, [30, 60]]]);
    }
    // ---- fight: the dig cooldown kept up; StopAttackingIfTargetInvalid (not angry with it any more, or it may not be targeted);
    // SetEntityLookTarget; after it if out of reach; SonicBoom; MeleeAttack
    if (act === 'fight') {
      this.setDigCooldown();
      let t = M.get<Target>('attack_target');
      if (t && !(this.canTargetEntity(t) && this.angerLevel() === 2)) {
        if (!this.canTargetEntity(t)) this.anger.clear(t);
        this.setDigCooldown(); M.erase('attack_target'); t = undefined;
      }
      if (t) {
        this.lookAtNearest((o) => o === t, this.followRange);
        this.chase(t, f(1.2));
        if (this.boomEnd < 0 && !M.has('sonic_boom_cooldown') && this.closerThan(t, 15, 20)) {
          this.boomEnd = now + BOOM;
          M.set('attack_cooling_down', true, BOOM); M.set('sonic_boom_sound_delay', true, BOOM_DELAY);
          this.anim.sonicBoom = this.tickCount; this.playSound('entity.warden.sonic_charge', 3, 1);
        }
        this.melee(t, 18, (x) => this.attackTarget(x));
      }
    }
    // ---- the behaviours running (on to their end, whatever the activity now)
    if (this.digEnd >= 0 && now > this.digEnd) { this.digEnd = -1; this.removed = true; return; }
    if (this.emergeEnd >= 0 && now > this.emergeEnd) { this.emergeEnd = -1; if (this.pose === 'emerging') this.setPose('standing'); }
    if (this.sniffEnd >= 0 && now > this.sniffEnd) { this.sniffEnd = -1; this.stopSniffing(); }
    if (this.roarEnd >= 0) {
      if (now > this.roarEnd) { this.roarEnd = -1; this.stopRoar(); }
      else if (!M.has('roar_sound_delay') && !M.has('roar_sound_cooldown')) { M.set('roar_sound_cooldown', true, ROAR - 25); this.playSound('entity.warden.roar', 3, 1); }
    }
    if (this.boomEnd >= 0) {
      if (now > this.boomEnd) { this.boomEnd = -1; M.set('sonic_boom_cooldown', true, 40); } else this.tickBoom();
    }
  }
  /** Sniffing.stop: whatever it smelled close by angers it, and it goes to where that is */
  private stopSniffing() {
    const M = this.mem;
    if (this.pose === 'sniffing') this.setPose('standing');
    M.erase('is_sniffing');
    const na = M.get<Target>('nearest_attackable');
    if (!this.canTargetEntity(na)) return;
    if (this.closerThan(na, 6, 20)) this.increaseAngerAt(na);
    if (!M.has('disturbance_location')) this.setDisturbanceLocation(Math.floor(na.x), Math.floor(na.y), Math.floor(na.z));
  }
  /** Roar.stop: now it fights the one it roared at */
  private stopRoar() {
    const M = this.mem;
    if (this.pose === 'roaring') this.setPose('standing');
    const rt = M.get<Target>('roar_target'); if (rt) this.setAttackTarget(rt);
    M.erase('roar_target');
  }
  /** SonicBoom.tick: it faces its target; after the charge the blast goes from its chest through anything to the target's eyes */
  private tickBoom() {
    const M = this.mem, t = M.get<Target>('attack_target');
    if (t) this.boomLook = t;
    if (M.has('sonic_boom_sound_delay') || M.has('sonic_boom_sound_cooldown')) return;
    M.set('sonic_boom_sound_cooldown', true, BOOM - BOOM_DELAY);
    if (!t || !this.canTargetEntity(t) || !this.closerThan(t, 15, 20)) return;
    // (the WARDEN_CHEST attachment, 1.6 above its feet)
    const sx = this.x, sy = this.y + 1.6, sz = this.z, dx = t.x - sx, dy = t.eyeY - sy, dz = t.z - sz, len = Math.hypot(dx, dy, dz);
    const nx = len < 1.0e-4 ? 0 : dx / len, ny = len < 1.0e-4 ? 0 : dy / len, nz = len < 1.0e-4 ? 0 : dz / len, steps = Math.floor(len) + 7;
    for (let i = 1; i < steps; i++) this.world.particle('sonic_boom', sx + nx * i, sy + ny * i, sz + nz * i, 0, 0, 0);
    this.playSound('entity.warden.sonic_boom', 3, 1);
    const src: HurtSource = { by: this, x: this.x, y: this.y, z: this.z };
    if (!(t.isPlayer ? this.world.hurtPlayer('sonic_boom', 10, src) : (t as Mob).hurt('sonic_boom', 10, src))) return;
    // Entity.push along the blast, less what its knockback resistance takes
    const kr = t.isPlayer ? this.h.playerKnockbackResistance() : (t as Mob).kbResist(), v = 0.5 * (1 - kr), hz = 2.5 * (1 - kr);
    if (t.isPlayer) this.world.launchPlayer?.(ny * v, nx * hz, nz * hz);
    else { const m = t as Mob; m.vx += nx * hz; m.vy += ny * v; m.vz += nz * hz; }
  }

  // ---------------- saving
  /** what a save restores (readAdditionalSaveData and the brain's memories) */
  private restore() {
    this.restored = true;
    const w = this.data.w; delete this.data.w;
    if (!w || typeof w !== 'object') return;
    this.mem.unpack(w.mem);
    this.anger.load(w.anger);
    const v = this.h.vibes(); if (v && w.vib) this.vib = v.restore(w.vib);
  }
  save(): any {
    if (this.restored) this.data.w = { mem: this.mem.pack(SAVED), anger: this.anger.save(), vib: this.vib };
    return super.save();
  }
}

export function warden(h: WardenHooks): MobDef {
  return {
    type: 'warden', width: 0.9, height: 2.9, eye: f(2.9 * 0.85), babyWidth: 0.9, babyHeight: 2.9, babyEye: f(2.9 * 0.85),
    maxHealth: 500, speed: f(0.3), knockbackResistance: 1, attackDamage: 30, followRange: 24, shadow: 0.9, monster: true, xp: 5,
    ageable: false, fixedAge: true, category: 'monster', food: '', fireImmune: true, soundVolume: 4,
    sounds: { hurt: 'entity.warden.hurt', death: 'entity.warden.death' },
    sound: (m, kind) => (kind === 'ambient' ? (m as Warden).ambientSound() : kind === 'hurt' ? 'entity.warden.hurt' : 'entity.warden.death'),
    finalize: (m, _biome, _group, reason) => (m as Warden).finalizeSpawn(reason),
    create: (w, d) => new Warden(w, d, h),
    goals: () => {},
  };
}
