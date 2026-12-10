// Goats (Goat, GoatAi, RamTarget, PrepareRamNearestTarget, LongJumpToRandomPos, LongJumpMidJump): goats live on the
// snowy slopes and peaks. Now and then one picks a ledge it cannot walk to and leaps up to five blocks out and up onto it.
// Every so often one lines up on whatever it sees (players, other mobs, never goats), lowers its head and charges; what it
// hits is thrown far, and a goat that runs into stone, packed ice, logs or some ores instead loses a horn, which drops as
// a goat horn. Wheat tempts them and makes them breed, a bucket milks them, and one in fifty is a screaming goat that is
// louder and rams far more often.
import { Mob, type MobDef, type MobWorld, type HurtSource, type Target } from './entity';
import { BrainMob, trackEntity, trackBlock } from './piglin';
import { PT, pathTypeAt } from './path';
import { F } from '../../shared/stateinfo';
import type { ItemStack } from '../items';

const f = Math.fround;
const uniform = (m: Mob, r: [number, number]) => r[0] + m.rnd.int(r[1] - r[0] + 1);
/** GoatAi: TIME_BETWEEN_LONG_JUMPS, TIME_BETWEEN_RAMS, TIME_BETWEEN_RAMS_SCREAMER */
const JUMPS: [number, number] = [600, 1200], RAMS: [number, number] = [600, 6000], RAMS_SCREAMER: [number, number] = [100, 300];
/** LongJumpToRandomPos.ALLOWED_ANGLES */
const ANGLES = [65, 70, 75, 80];
/** Direction.Plane.HORIZONTAL: north, east, south, west */
const HORIZONTAL = [[0, -1], [1, 0], [0, 1], [-1, 0]];
/** the instrument tags of goat horns (InstrumentTags.REGULAR_GOAT_HORNS and SCREAMING_GOAT_HORNS) */
const REGULAR_HORNS = ['ponder_goat_horn', 'sing_goat_horn', 'seek_goat_horn', 'feel_goat_horn'];
const SCREAMING_HORNS = ['admire_goat_horn', 'call_goat_horn', 'yearn_goat_horn', 'dream_goat_horn'];
/** PrepareRamNearestTarget.RamCandidate: where the run starts, where the target stood, and the target */
interface RamCandidate { start: number[]; at: number[]; t: Target }

export class Goat extends BrainMob {
  /** Goat.isLoweringHead (entity events 58 and 59, as the client sees them) and lowerHeadTick: the head going down for a ram */
  lowering = false; lowerHeadTick = 0;
  /** the LONG_JUMPING pose of the leap: a box seven tenths the size */
  longJumping = false;
  /** NEAREST_VISIBLE_LIVING_ENTITIES has a value once the sensors ran */
  private sensed = false;
  // the behaviours that last: RamTarget, PrepareRamNearestTarget, LongJumpToRandomPos, LongJumpMidJump
  private ram = { running: false, end: 0, dx: 0, dz: 0 };
  private prep = { running: false, end: 0, cand: null as RamCandidate | null, reached: -1 };
  private leap = { running: false, end: 0, tries: 0, at: [0, 0, 0], cands: [] as number[][], jump: null as number[] | null, start: 0 };
  private mid = { running: false, end: 0 };
  constructor(w: MobWorld, def: MobDef) {
    super(w, def);
    this.nav.canFloat = true;
    this.malusOverride.set(PT.POWDER_SNOW, -1); this.malusOverride.set(PT.ON_TOP_OF_POWDER_SNOW, -1);
  }
  get screaming(): boolean { return this.data.screaming === true; }
  get hasLeftHorn(): boolean { return this.data.leftHorn !== false; }
  get hasRightHorn(): boolean { return this.data.rightHorn !== false; }
  // ---------------- dimensions (Goat.getDefaultDimensions: smaller while it leaps)
  get width(): number { return (this.baby ? 0.45 : 0.9) * (this.longJumping ? f(0.7) : 1); }
  get height(): number { return (this.baby ? 0.65 : 1.3) * (this.longJumping ? f(0.7) : 1); }
  get eyeHeight(): number { return (this.baby ? 0.59375 : 1.105) * (this.longJumping ? f(0.7) : 1); }
  maxHeadYRot(): number { return 15; }
  /** Goat.calculateFallDamage: ten points less than anything else */
  protected fallDamage(dist: number): number { return super.fallDamage(dist) - 10; }
  /** Goat.getRammingXHeadRot: how far down the head is, in radians (a baby's goes further) */
  rammingXHeadRot(): number { return (this.lowerHeadTick / 20) * (this.baby ? 52.5 : 30) * (Math.PI / 180); }
  protected aiStep() {
    this.lowerHeadTick = Math.min(Math.max(this.lowering ? this.lowerHeadTick + 1 : this.lowerHeadTick - 2, 0), 20);
    super.aiStep();
  }
  // ---------------- spawning and breeding
  /** GoatAi.initMemories: the first leap and the first ram some time away */
  initMemories() { this.data.jumpCd = uniform(this, JUMPS); this.data.ramCd = uniform(this, RAMS); }
  /**
   * Goat.finalizeSpawn: one in fifty screams, and one in ten loses a horn. (The horn is checked before AgeableMob makes some
   * of a group young, so a young goat may have lost one too.)
   */
  finalizeSpawn() {
    this.initMemories();
    this.data.screaming = this.rnd.double() < 0.02;
    if (this.rnd.float() < 0.1) { if (this.rnd.int(2) === 0) this.data.leftHorn = false; else this.data.rightHorn = false; }
  }
  /** Goat.createHorn: the same instrument every time for a goat, a screaming one's from the other four */
  private createHorn(): ItemStack {
    const list = this.screaming ? SCREAMING_HORNS : REGULAR_HORNS;
    this.data.hornSeed ??= this.rnd.int(list.length);
    return { id: 'goat_horn', count: 1, instrument: list[this.data.hornSeed % list.length] };
  }
  /** Goat.dropHorn: a grown goat loses one of its horns (at random when it has both), and it drops with a little hop */
  dropHorn(): boolean {
    if (this.baby || (!this.hasLeftHorn && !this.hasRightHorn)) return false;
    const left = !this.hasLeftHorn ? false : !this.hasRightHorn ? true : this.rnd.int(2) === 0;
    if (left) this.data.leftHorn = false; else this.data.rightHorn = false;
    const r = () => f(-0.2 + this.rnd.float() * 0.4);
    const dx = r(), dy = f(0.3 + this.rnd.float() * 0.4), dz = r();
    this.world.villagers?.throwItem(this.x, this.y, this.z, this.createHorn(), dx, dy, dz, 0);
    return true;
  }
  // ---------------- interaction
  /** Goat.mobInteract (the bucket is handled with the other milking): food is eaten with its own sound */
  protected playEatingSound() { this.playSound(this.screaming ? 'entity.goat.screaming.eat' : 'entity.goat.eat', 1, 0.8 + this.rnd.float() * 0.4); }
  milkingSound(): string { return this.screaming ? 'entity.goat.screaming.milk' : 'entity.goat.milk'; }
  // ---------------- the brain
  protected sense() { this.sensed = true; this.senseAnimal(this.def.food); }
  protected think() {
    const M = this.mem, d = this.data, now = this.world.gameTime(), a = this.activity;
    // the core: Swim, AnimalPanic, the cooldowns counting down (the sinks run after this)
    this.swimUp(0.8);
    this.animalPanic(now, 2);
    for (const k of ['jumpCd', 'ramCd']) if (d[k] !== undefined) { if (d[k] > 0) d[k]--; else delete d[k]; }
    // IDLE
    if (a === 'idle') {
      this.lookAtPlayerSometimes(6, 30, 60);
      this.makeLove(now);
      if (!this.temptTick(1.25, 2.5)) this.startTempt(1.25, 2.5);
      this.followAdult(1.25);
      if (!M.has('walk_target')) this.runOne('move', [[2, () => this.stroll(1)], [2, () => this.walkToLook(1, 3)], [1, [30, 60]]]);
    }
    // RAM: RamTarget, then PrepareRamNearestTarget (a behaviour keeps running when the activity changes)
    if (this.ram.running || (a === 'ram' && d.ramCd === undefined && M.has('ram_target'))) this.ramTarget(now);
    if (this.prep.running || (a === 'ram' && d.ramCd === undefined && !M.has('ram_target') && this.sensed)) this.prepareRam(now);
    // LONG_JUMP: LongJumpMidJump, then LongJumpToRandomPos
    if (this.mid.running || (a === 'long_jump' && M.has('long_jump_mid_jump'))) this.midJump(now);
    if (this.leap.running || (a === 'long_jump' && d.jumpCd === undefined && !M.has('long_jump_mid_jump'))) this.longJump(now);
    // GoatAi.updateActivity: ram, else leap, else idle (the first whose memories allow it)
    const free = !M.has('tempting_player') && !M.has('breed_target');
    if (free && d.ramCd === undefined) this.activity = 'ram';
    else if (free && !M.has('walk_target') && d.jumpCd === undefined) this.activity = 'long_jump';
    else if (d.ramCd !== undefined && d.jumpCd !== undefined) this.activity = 'idle';
  }
  /** GoatAi.RAM_TARGET_CONDITIONS: anything it may fight that it sees, but no goat */
  private rammable(t: Target): boolean { return (t.isPlayer || (t as Mob).def.type !== 'goat') && this.attackable(t); }
  // ---------------- PrepareRamNearestTarget (160 ticks at most)
  private prepareRam(now: number) {
    const M = this.mem, P = this.prep;
    if (!P.running) {
      P.running = true; P.end = now + 160;
      // the nearest it sees that it may ram (a candidate from an earlier try stays when there is none)
      const t = this.visible.find((o) => this.rammable(o));
      if (t) this.chooseRamPosition(t);
    }
    const c = P.cand;
    if (now > P.end || !c || !c.t.alive) {
      // stop: no ram target means it failed, and it tries again after the shortest cooldown
      P.running = false;
      if (!M.has('ram_target')) { this.lowering = false; this.data.ramCd = this.screaming ? RAMS_SCREAMER[0] : RAMS[0]; }
      return;
    }
    this.setWalk(trackBlock(c.start[0], c.start[1], c.start[2]), 1.25, 0);
    this.setLook(trackEntity(c.t, true));
    const tb = [Math.floor(c.t.x), Math.floor(c.t.y), Math.floor(c.t.z)];
    if (tb[0] !== c.at[0] || tb[1] !== c.at[1] || tb[2] !== c.at[2]) {
      // the target moved: a new place to run from
      this.lowering = false; this.nav.stop(); this.chooseRamPosition(c.t);
    } else if (Math.floor(this.x) === c.start[0] && Math.floor(this.y) === c.start[1] && Math.floor(this.z) === c.start[2]) {
      // at the start: the head goes down, and after a second the run begins
      this.lowering = true;
      if (P.reached < 0) P.reached = now;
      if (now - P.reached >= 20) {
        // getEdgeOfBlock: the near edge of the target's block, seen from the start
        const sx = Math.sign(c.at[0] - c.start[0]), sz = Math.sign(c.at[2] - c.start[2]);
        M.set('ram_target', [c.at[0] + 0.5 + 0.5 * sx, c.at[1], c.at[2] + 0.5 + 0.5 * sz]);
        this.playSound(this.screaming ? 'entity.goat.screaming.prepare_ram' : 'entity.goat.prepare_ram', 1, this.voicePitch());
        P.cand = null;
      }
    }
  }
  /** chooseRamPosition and calculateRammingStartPosition: the nearest reachable spot four to seven blocks straight off the target */
  private chooseRamPosition(t: Target) {
    this.prep.reached = -1; this.prep.cand = null;
    const tx = Math.floor(t.x), ty = Math.floor(t.y), tz = Math.floor(t.z);
    if (!this.walkable(tx, ty, tz)) return;
    const spots: number[][] = [];
    for (const [dx, dz] of HORIZONTAL) {
      let x = tx, z = tz;
      for (let i = 0; i < 7; i++) { x += dx; z += dz; if (!this.walkable(x, ty, z)) { x -= dx; z -= dz; break; } }
      if (Math.abs(x - tx) + Math.abs(z - tz) >= 4) spots.push([x, ty, z]);
    }
    const bx = Math.floor(this.x), by = Math.floor(this.y), bz = Math.floor(this.z);
    spots.sort((p, q) => (p[0] - bx) ** 2 + (p[1] - by) ** 2 + (p[2] - bz) ** 2 - ((q[0] - bx) ** 2 + (q[1] - by) ** 2 + (q[2] - bz) ** 2));
    for (const s of spots) {
      const path = this.nav.createPath(s[0], s[1], s[2], 0);
      if (path && path.reached) { this.prep.cand = { start: s, at: [tx, ty, tz], t }; return; }
    }
  }
  /** isWalkableBlock: a spot to stand on that costs nothing to walk through */
  private walkable(x: number, y: number, z: number): boolean {
    const w = this.world;
    return this.nav.stableDestination(x, y, z) && this.malus(pathTypeAt(w, w.types, x, y, z)) === 0;
  }
  // ---------------- RamTarget (200 ticks at most)
  private ramTarget(now: number) {
    const M = this.mem, R = this.ram, at = M.get<number[]>('ram_target');
    if (!R.running) {
      if (!at) return;
      R.running = true; R.end = now + 200;
      const bx = Math.floor(this.x), bz = Math.floor(this.z), l = Math.hypot(bx - at[0], bz - at[2]);
      R.dx = l < 1.0e-4 ? 0 : (bx - at[0]) / l; R.dz = l < 1.0e-4 ? 0 : (bz - at[2]) / l;
      this.setWalk(trackBlock(at[0], at[1], at[2]), 3, 0);
    }
    if (now > R.end || !M.get('ram_target')) { R.running = false; return; }
    const hit = this.ramVictim();
    if (hit) {
      const dmg = this.baby ? 1 : 2, src: HurtSource = { by: this, x: this.x, y: this.y, z: this.z };
      if (hit.isPlayer) this.world.hurtPlayer('mob_attack_no_aggro', dmg, src); else (hit as Mob).hurt('mob_attack_no_aggro', dmg, src);
      // the knockback: the speed of the run (and its speed and slowness), halved by a shield, times the strength of the goat
      const boost = 0.25 * ((this.effects.amp('speed') + 1) - (this.effects.amp('slowness') + 1));
      const speed = Math.min(Math.max(f(this.speed * 1.65), 0.2), 3) + boost;
      const blocked = hit.isPlayer ? (this.world.playerBlocks?.('mob', dmg, src) ?? 0) : 0;
      const power = (blocked > 0 ? 0.5 : 1) * speed * (this.baby ? 1 : 2.5);
      if (hit.isPlayer) this.world.knockPlayer?.(power, R.dx, R.dz); else (hit as Mob).knockback(power, R.dx, R.dz);
      this.finishRam();
      this.playSound(this.screaming ? 'entity.goat.screaming.ram_impact' : 'entity.goat.ram_impact', 1, 1);
    } else if (this.rammedHornBreaker()) {
      this.playSound(this.screaming ? 'entity.goat.screaming.ram_impact' : 'entity.goat.ram_impact', 1, 1);
      if (this.dropHorn()) this.playSound('entity.goat.horn_break', 1, 1);
      this.finishRam();
    } else if (!M.has('walk_target')) this.finishRam();
  }
  /** the first living thing the goat's box touches that it may ram */
  private ramVictim(): Target | undefined {
    const b = this.box(), touches = (q: number[]) => q[0] < b[3] && q[3] > b[0] && q[1] < b[4] && q[4] > b[1] && q[2] < b[5] && q[5] > b[2];
    const p = this.world.player, pw = p.width / 2;
    if (touches([p.x - pw, p.y, p.z - pw, p.x + pw, p.y + p.height, p.z + pw]) && this.rammable(p)) return p;
    for (const o of this.world.mobs) if (o !== this && o.alive && touches(o.box()) && this.rammable(o)) return o;
    return undefined;
  }
  /** hasRammedHornBreakingBlock: what is a step ahead along its run (or above that) snaps horns */
  private rammedHornBreaker(): boolean {
    const w = this.world, l = Math.hypot(this.vx, this.vz), nx = l < 1.0e-4 ? 0 : this.vx / l, nz = l < 1.0e-4 ? 0 : this.vz / l;
    const x = Math.floor(this.x + nx), y = Math.floor(this.y), z = Math.floor(this.z + nz);
    return w.blockTag(w.getState(x, y, z), 'snaps_goat_horn') || w.blockTag(w.getState(x, y + 1, z), 'snaps_goat_horn');
  }
  /** finishRam: the head comes up, and the next ram is a while off */
  private finishRam() {
    this.lowering = false;
    this.data.ramCd = uniform(this, this.screaming ? RAMS_SCREAMER : RAMS);
    this.mem.erase('ram_target');
  }
  // ---------------- LongJumpToRandomPos (200 ticks at most)
  private longJump(now: number) {
    const M = this.mem, L = this.leap, w = this.world;
    const cooldown = () => { this.data.jumpCd = Math.trunc(uniform(this, JUMPS) / 2); };
    if (!L.running) {
      // checkExtraStartConditions: on firm ground, out of water and lava, not on honey (else a shorter wait)
      if (!this.onGround || this.inWater || this.inLava || w.blocks.name(w.getState(Math.floor(this.x), Math.floor(this.y), Math.floor(this.z))) === 'honey_block') { cooldown(); return; }
      L.running = true; L.end = now + 200; L.jump = null; L.tries = 20; L.at = [this.x, this.y, this.z];
      // every block within five sideways and five up and down, the further the likelier
      const bx = Math.floor(this.x), by = Math.floor(this.y), bz = Math.floor(this.z);
      L.cands = [];
      for (let x = bx - 5; x <= bx + 5; x++) for (let y = by - 5; y <= by + 5; y++) for (let z = bz - 5; z <= bz + 5; z++) {
        if (x === bx && y === by && z === bz) continue;
        L.cands.push([x, y, z, (x - bx) ** 2 + (y - by) ** 2 + (z - bz) ** 2]);
      }
    }
    // canStillUse: still where it stood, tries left, out of water, a jump chosen or still to choose
    const still = L.at[0] === this.x && L.at[1] === this.y && L.at[2] === this.z;
    if (now > L.end || !(still && L.tries > 0 && !this.inWater && (L.jump || L.cands.length))) {
      L.running = false;
      if (!M.has('long_jump_mid_jump')) { cooldown(); M.erase('look_target'); }
      return;
    }
    if (L.jump) {
      // two seconds after choosing, the leap: along the body, without friction until it lands
      if (now - L.start >= 40) {
        this.yRot = this.yBodyRot; this.discardFriction = true;
        const len = Math.hypot(L.jump[0], L.jump[1], L.jump[2]), jb = this.effects.amp('jump_boost'), k = (len + (jb >= 0 ? f(0.1 * (jb + 1)) : 0)) / len;
        this.vx = L.jump[0] * k; this.vy = L.jump[1] * k; this.vz = L.jump[2] * k;
        M.set('long_jump_mid_jump', true);
        this.playSound(this.screaming ? 'entity.goat.screaming.long_jump' : 'entity.goat.long_jump', 1, 1);
      }
      return;
    }
    L.tries--;
    // pickCandidate: weighted at random until one it can land on, leap to, and not simply walk to
    while (L.cands.length) {
      let total = 0; for (const c of L.cands) total += c[3];
      let sel = this.rnd.int(total), i = 0;
      for (; i < L.cands.length; i++) { sel -= L.cands[i][3]; if (sel < 0) break; }
      const [x, y, z] = L.cands.splice(i, 1)[0];
      if (x === Math.floor(this.x) && z === Math.floor(this.z)) continue;
      // defaultAcceptableLandingSpot: something solid under it, and nothing in the way of walking there
      if (!(w.info.flags[w.getState(x, y - 1, z)] & F.SOLID_RENDER) || this.malus(pathTypeAt(w, w.types, x, y, z)) !== 0) continue;
      const v = this.optimalJump(x + 0.5, y + 0.5, z + 0.5);
      if (!v) continue;
      this.setLook(trackBlock(x, y, z));
      const path = this.nav.createPath(x, y, z, 0, 8);
      if (!path || !path.reached) { L.jump = v; L.start = now; return; }
    }
  }
  /** calculateOptimalJumpVector: the first of the allowed angles, in a random order, that gets it there */
  private optimalJump(tx: number, ty: number, tz: number): number[] | null {
    const angles = [...ANGLES];
    for (let i = angles.length - 1; i > 0; i--) { const j = this.rnd.int(i + 1); [angles[i], angles[j]] = [angles[j], angles[i]]; }
    const max = f(0.42 * f(3.5714288));
    for (const a of angles) { const v = this.jumpVector(tx, ty, tz, max, a); if (v) return v; }
    return null;
  }
  /** LongJumpUtil.calculateJumpVectorForAngle: the speed to reach the target at an angle, if not too fast and nothing is in the way */
  private jumpVector(tx: number, ty: number, tz: number, maxV: number, angle: number): number[] | null {
    let px = tx - this.x, pz = tz - this.z;
    const pl = Math.hypot(px, pz); if (pl >= 1.0e-4) { px = (px / pl) * 0.5; pz = (pz / pl) * 0.5; } else { px = 0; pz = 0; }
    const dx = tx - px - this.x, dy = ty - this.y, dz = tz - pz - this.z;
    const ang = f(f(angle * f(Math.PI)) / 180), xz = Math.atan2(dz, dx), r2 = dx * dx + dz * dz, r = Math.sqrt(r2), g = 0.08;
    const sin2 = Math.sin(f(2 * ang)), cos2 = Math.cos(ang) ** 2, sin = Math.sin(ang), cos = Math.cos(ang), sxz = Math.sin(xz), cxz = Math.cos(xz);
    const v0sqr = (r2 * g) / (r * sin2 - 2 * dy * cos2);
    if (v0sqr < 0) return null;
    const v0 = Math.sqrt(v0sqr); if (v0 > maxV) return null;
    const v0r = v0 * cos, v0y = v0 * sin;
    // the arc in samples, the box of the leap moving from each to the next without touching anything
    const samples = Math.ceil(r / v0r) * 2, hw = (this.baby ? 0.45 : 0.9) * f(0.7) / 2, h = (this.baby ? 0.65 : 1.3) * f(0.7);
    let ri = 0, prev: number[] | null = null;
    for (let i = 0; i < samples - 1; i++) {
      ri += r / samples;
      const yi = (sin / cos) * ri - (ri * ri * g) / (2 * v0sqr * cos * cos);
      const p = [this.x + ri * cxz, this.y + yi, this.z + ri * sxz];
      if (prev && !this.clearTransition(prev, p, hw, h)) return null;
      prev = p;
    }
    const k = f(0.95);
    return [v0r * cxz * k, v0y * k, v0r * sxz * k];
  }
  /** LongJumpUtil.isClearTransition: the box swept in steps of nine tenths of its smaller side */
  private clearTransition(a: number[], b: number[], hw: number, h: number): boolean {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], len = Math.hypot(d[0], d[1], d[2]), min = Math.min(hw * 2, h);
    const checks = Math.ceil(len / min), n = len < 1.0e-4 ? [0, 0, 0] : d.map((v) => v / len);
    let p = a;
    for (let i = 0; i < checks; i++) {
      p = i === checks - 1 ? b : [p[0] + n[0] * min * f(0.9), p[1] + n[1] * min * f(0.9), p[2] + n[2] * min * f(0.9)];
      if (!this.noCollisionAt([p[0] - hw, p[1], p[2] - hw, p[0] + hw, p[1] + h, p[2] + hw])) return false;
    }
    return true;
  }
  // ---------------- LongJumpMidJump (100 ticks at most)
  private midJump(now: number) {
    const M = this.mem, Q = this.mid;
    if (!Q.running) { Q.running = true; Q.end = now + 100; this.discardFriction = true; this.longJumping = true; }
    if (now <= Q.end && !this.onGround) return;
    // on landing the run is cut short, and it thuds
    Q.running = false;
    if (this.onGround) { this.vx *= f(0.1); this.vz *= f(0.1); this.playSound('entity.goat.step', 2, 1); }
    this.discardFriction = false; this.longJumping = false;
    M.erase('long_jump_mid_jump');
    this.data.jumpCd = uniform(this, JUMPS);
  }
}

export function goat(): MobDef {
  return {
    type: 'goat', width: 0.9, height: 1.3, eye: 1.105, babyWidth: 0.45, babyHeight: 0.65, babyEye: 0.59375,
    maxHealth: 10, speed: 0.2, attackDamage: 2, shadow: 0.7, food: 'goat_food', seat: 1.1125,
    sounds: { ambient: 'entity.goat.ambient', hurt: 'entity.goat.hurt', death: 'entity.goat.death', step: 'entity.goat.step' },
    // the screaming goat's own voice
    sound: (m, kind) => ((m as Goat).screaming ? `entity.goat.screaming.${kind}` : `entity.goat.${kind}`),
    create: (w, d) => new Goat(w, d),
    // Goat.checkGoatSpawnRules: on the stone, snow, ice and gravel of the mountains, in the light
    spawnRule: (c) => c.tag(0, -1, 0, 'goats_spawnable_on') && c.light(0, 0, 0) > 8,
    finalize: (m) => (m as Goat).finalizeSpawn(),
    // Goat.getBreedOffspring: a screaming parent (either one, at random) has a screaming kid, and so does one in fifty
    breed: (child, a, b) => { const p = child.rnd.int(2) === 0 ? a : b; child.data.screaming = (p as Goat).screaming || child.rnd.double() < 0.02; (child as Goat).initMemories(); },
    goals: () => {},
  };
}
