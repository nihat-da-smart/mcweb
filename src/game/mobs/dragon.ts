// The ender dragon (EnderDragon): a boss of sixteen by eight blocks with no physics of its own. It flies between the
// 24 nodes of three rings around the middle of the End (A* over a fixed graph), strafes the player with a fireball,
// lands on the exit podium to breathe fire, charges, and heals from the nearest crystal. Its body is a chain of parts
// (head, neck, body, three tail pieces, two wings) placed from a 64 tick history of its height and heading: blows land on
// the parts, the head and neck taking them in full. Killed, it flies to the podium, rises in light and drops its
// experience, and the fight opens the exit portal.
import { visibilityPercent } from './goals';
import { Mob, MobDef, MobWorld, Target, HurtSource } from './entity';
import { Node, Path, BinaryHeap } from './path';
import type { Crystal, DragonFightRef } from '../endfight';

const f = Math.fround, RAD = Math.PI / 180;
/** Mth.wrapDegrees */
const wrap = (a: number) => { a %= 360; if (a >= 180) a -= 360; if (a < -180) a += 360; return a; };
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
/** Mth.rotLerp */
const rotLerp = (t: number, a: number, b: number) => a + t * wrap(b - a);
/** Vec3.normalize */
const norm = (x: number, y: number, z: number): [number, number, number] => { const l = Math.sqrt(x * x + y * y + z * z); return l < 1.0e-5 ? [0, 0, 0] : [x / l, y / l, z / l]; };

/** EnderDragonPhase ids */
export const HOLDING_PATTERN = 0, STRAFE_PLAYER = 1, LANDING_APPROACH = 2, LANDING = 3, TAKEOFF = 4, SITTING_FLAMING = 5, SITTING_SCANNING = 6,
  SITTING_ATTACKING = 7, CHARGING_PLAYER = 8, DYING = 9, HOVERING = 10;
/** the node graph of the rings (EnderDragon.nodeAdjacency) */
const ADJACENCY = [6146, 8197, 8202, 16404, 32808, 32848, 65696, 131392, 131712, 263424, 526848, 525313, 1581057, 3166214, 2138120, 6373424, 4358208, 12910976,
  9044480, 9706496, 15216640, 13688832, 11763712, 8257536];

/** DragonFlightHistory: the height and heading of the last 64 ticks; the neck and tail follow them */
export interface Sample { y: number; yRot: number }
export class FlightHistory {
  private s: Sample[] = new Array(64).fill({ y: 0, yRot: 0 }); private head = -1;
  record(y: number, yRot: number) { const v = { y, yRot: f(yRot) }; if (this.head < 0) this.s.fill(v); if (++this.head === 64) this.head = 0; this.s[this.head] = v; }
  get(delay: number): Sample { return this.s[(this.head - delay) & 63]; }
  /** between the sample and the one before it */
  at(delay: number, pt: number): Sample { const a = this.get(delay), o = this.get(delay + 1); return { y: o.y + (a.y - o.y) * pt, yRot: rotLerp(pt, o.yRot, a.yRot) }; }
}
/** EnderDragonPart: a box of the body that blows and shots land on */
export interface DragonPart { name: string; w: number; h: number; x: number; y: number; z: number; dragon: EnderDragon }
export const partBox = (p: DragonPart): number[] => [p.x - p.w / 2, p.y, p.z - p.w / 2, p.x + p.w / 2, p.y + p.h, p.z + p.w / 2];

/** DragonPhaseInstance (AbstractDragonPhaseInstance) */
abstract class Phase {
  abstract readonly id: number;
  constructor(protected d: EnderDragon) {}
  get sitting(): boolean { return false; }
  begin() {}
  end() {}
  serverTick() {}
  clientTick() {}
  flySpeed(): number { return 0.6; }
  turnSpeed(): number { const rs = f(Math.hypot(this.d.vx, this.d.vz) + 1), dist = Math.min(rs, 40); return f(f(0.7 / dist) / rs); }
  target(): number[] | null { return null; }
  onHurt(_type: string, dmg: number, _src: HurtSource | null): number { return dmg; }
  onCrystalDestroyed(_player: Target | null) {}
  /** navigateToNextPathNode: the next node of the path, up to twenty blocks above it */
  protected next(path: Path | null): number[] | null {
    if (!path || path.isDone()) return null;
    const n = path.nextNode; path.advance();
    let y: number; do { y = n.y + this.d.rnd.float() * 20; } while (y < n.y);
    return [n.x, y, n.z];
  }
  /** the target node on the inner rings without crystals, else on the outer one */
  protected ring(t: number, outer: boolean): number { if (outer) { t %= 12; if (t < 0) t += 12; } else { t -= 12; t &= 7; t += 12; } return t; }
}
/**
 * AbstractDragonSittingPhase (26.4): what the damage type tag cannot_hurt_perching_ender_dragon names (arrows, thrown things,
 * tridents, wind charges) does nothing, and what delivered it is set alight for a second
 */
abstract class Sitting extends Phase {
  get sitting(): boolean { return true; }
  onHurt(type: string, dmg: number, src: HurtSource | null): number {
    const w = this.d.world as { damageIs?(t: string, tag: string): boolean };
    if (!(w.damageIs?.(type, 'cannot_hurt_perching_ender_dragon') ?? ['arrow', 'thrown', 'trident', 'wind_charge'].includes(type))) return dmg;
    if (src?.arrow) src.arrow.fireTicks = Math.max(src.arrow.fireTicks, 20);
    return 0;
  }
}
const distSq = (t: number[], d: EnderDragon) => (t[0] - d.x) ** 2 + (t[1] - d.y) ** 2 + (t[2] - d.z) ** 2;
class HoldingPattern extends Phase {
  readonly id = HOLDING_PATTERN; private path: Path | null = null; private tgt: number[] | null = null; private clockwise = false;
  begin() { this.path = null; this.tgt = null; }
  target() { return this.tgt; }
  serverTick() {
    const d = this.d, dt = this.tgt ? distSq(this.tgt, d) : 0;
    if (dt < 100 || dt > 22500 || d.horizontalCollision || d.verticalCollision) this.findNewTarget();
  }
  private findNewTarget() {
    const d = this.d;
    if (this.path && this.path.isDone()) {
      const egg = d.podium(), crystals = d.fight?.aliveCrystals() ?? 0;
      if (d.rnd.int(crystals + 3) === 0) { d.setPhase(LANDING_APPROACH); return; }
      const p = d.nearestPlayer(egg[0], egg[1], egg[2], -1, true);
      const ds = p ? ((egg[0] + 0.5 - p.x) ** 2 + (egg[1] + 0.5 - p.y) ** 2 + (egg[2] + 0.5 - p.z) ** 2) / 512 : 64;
      if (p && (d.rnd.int(Math.trunc(ds + 2)) === 0 || d.rnd.int(crystals + 2) === 0)) { d.strafe(p); return; }
    }
    if (!this.path || this.path.isDone()) {
      const cur = d.findClosestNode(); let t = cur;
      if (d.rnd.int(8) === 0) { this.clockwise = !this.clockwise; t += 6; }
      t += this.clockwise ? 1 : -1;
      t = this.ring(t, !!d.fight && d.fight.aliveCrystals() >= 0);
      this.path = d.findPath(cur, t, null);
      if (this.path) this.path.advance();
    }
    this.tgt = this.next(this.path) ?? this.tgt;
  }
  onCrystalDestroyed(player: Target | null) { if (player && this.d.canAttack(player)) this.d.strafe(player); }
}
class StrafePlayer extends Phase {
  readonly id = STRAFE_PLAYER; private charge = 0; private path: Path | null = null; private tgt: number[] | null = null; attackTarget: Target | null = null; private clockwise = false;
  begin() { this.charge = 0; this.tgt = null; this.path = null; this.attackTarget = null; }
  target() { return this.tgt; }
  setTarget(t: Target) {
    const d = this.d;
    this.attackTarget = t;
    const cur = d.findClosestNode(), tn = d.findClosestNodeAt(t.x, t.y, t.z), fx = Math.floor(t.x), fz = Math.floor(t.z);
    const xd = fx - d.x, zd = fz - d.z, ho = Math.min(f(0.4) + Math.sqrt(xd * xd + zd * zd) / 80 - 1, 10);
    this.path = d.findPath(cur, tn, new Node(fx, Math.floor(t.y + ho), fz));
    if (this.path) { this.path.advance(); this.tgt = this.next(this.path) ?? this.tgt; }
  }
  serverTick() {
    const d = this.d, t = this.attackTarget;
    if (!t) { d.setPhase(HOLDING_PATTERN); return; }
    if (this.path && this.path.isDone()) {
      const xd = t.x - d.x, zd = t.z - d.z, ho = Math.min(f(0.4) + Math.sqrt(xd * xd + zd * zd) / 80 - 1, 10);
      this.tgt = [t.x, t.y + ho, t.z];
    }
    const dt = this.tgt ? distSq(this.tgt, d) : 0;
    if (dt < 100 || dt > 22500) this.findNewTarget();
    if (d.distSq(t.x, t.y, t.z) < 4096) {
      if (d.hasLineOfSight(t)) {
        this.charge++;
        const aim = norm(t.x - d.x, 0, t.z - d.z), dir = norm(Math.sin(d.yRot * RAD), 0, -Math.cos(d.yRot * RAD));
        const angle = f(f((Math.acos(f(dir[0] * aim[0] + dir[2] * aim[2])) * 180) / Math.PI) + 0.5);
        if (this.charge >= 5 && angle >= 0 && angle < 10) {
          // the fireball leaves the head a block back along the view, towards the middle of the target
          const v = d.viewVector(), h = d.head, sx = h.x - v[0], sy = h.y + h.h * 0.5 + 0.5, sz = h.z - v[2];
          // level event 1017
          d.world.sound('entity.ender_dragon.shoot', Math.floor(d.x) + 0.5, Math.floor(d.y) + 0.5, Math.floor(d.z) + 0.5, 10, (d.rnd.float() - d.rnd.float()) * 0.2 + 1);
          const dn = norm(t.x - sx, t.y + t.height * 0.5 - sy, t.z - sz);
          d.world.dragonFireball?.(d, sx, sy, sz, dn[0], dn[1], dn[2]);
          this.charge = 0;
          if (this.path) while (!this.path.isDone()) this.path.advance();
          d.setPhase(HOLDING_PATTERN);
        }
      } else if (this.charge > 0) this.charge--;
    } else if (this.charge > 0) this.charge--;
  }
  private findNewTarget() {
    const d = this.d;
    if (!this.path || this.path.isDone()) {
      const cur = d.findClosestNode(); let t = cur;
      if (d.rnd.int(8) === 0) { this.clockwise = !this.clockwise; t += 6; }
      t += this.clockwise ? 1 : -1;
      t = this.ring(t, !!d.fight && d.fight.aliveCrystals() > 0);
      this.path = d.findPath(cur, t, null);
      if (this.path) this.path.advance();
    }
    this.tgt = this.next(this.path) ?? this.tgt;
  }
}
class LandingApproach extends Phase {
  readonly id = LANDING_APPROACH; private path: Path | null = null; private tgt: number[] | null = null;
  begin() { this.path = null; this.tgt = null; }
  target() { return this.tgt; }
  serverTick() {
    const d = this.d, dt = this.tgt ? distSq(this.tgt, d) : 0;
    if (dt < 100 || dt > 22500 || d.horizontalCollision || d.verticalCollision) this.findNewTarget();
  }
  private findNewTarget() {
    const d = this.d;
    if (!this.path || this.path.isDone()) {
      const cur = d.findClosestNode(), egg = d.podium(), p = d.nearestPlayer(egg[0], egg[1], egg[2], -1, true);
      let tn: number;
      if (p) { const a = norm(p.x, 0, p.z); tn = d.findClosestNodeAt(-a[0] * 40, 105, -a[2] * 40); }
      else tn = d.findClosestNodeAt(40, egg[1], 0);
      this.path = d.findPath(cur, tn, new Node(egg[0], egg[1], egg[2]));
      if (this.path) this.path.advance();
    }
    this.tgt = this.next(this.path) ?? this.tgt;
    if (this.path && this.path.isDone()) this.d.setPhase(LANDING);
  }
}
/** the dragon's breath out of the head (DragonLandingPhase and DragonSittingFlamingPhase.doClientTick) */
function breath(d: EnderDragon, n: number, each: (look: number[], i: number) => number[]) {
  const look = norm(...d.headLookVector()), h = d.head, px = h.x, py = h.y + h.h * 0.5, pz = h.z;
  // (Vec3.yRot returns a new vector: the turns in the original are thrown away, so every puff goes the same way)
  for (let i = 0; i < 8; i++) {
    const x = px + d.rnd.gaussian() / 2, y = py + d.rnd.gaussian() / 2, z = pz + d.rnd.gaussian() / 2;
    for (let j = 0; j < n; j++) { const v = each(look, j); d.world.particle('dragon_breath', x, y, z, v[0], v[1], v[2], undefined, 1); }
  }
}
class Landing extends Phase {
  readonly id = LANDING; private tgt: number[] | null = null;
  begin() { this.tgt = null; }
  target() { return this.tgt; }
  flySpeed() { return 1.5; }
  turnSpeed() { const rs = f(Math.hypot(this.d.vx, this.d.vz) + 1), dist = Math.min(rs, 40); return f(dist / rs); }
  clientTick() { const d = this.d; breath(d, 1, (l) => [-l[0] * f(0.08) + d.vx, -l[1] * f(0.3) + d.vy, -l[2] * f(0.08) + d.vz]); }
  serverTick() {
    const d = this.d;
    if (!this.tgt) { const e = d.podium(); this.tgt = [e[0] + 0.5, e[1], e[2] + 0.5]; }
    if (distSq(this.tgt, d) < 1) { (d.phaseOf(SITTING_FLAMING) as SittingFlaming).flameCount = 0; d.setPhase(SITTING_SCANNING); }
  }
}
class Takeoff extends Phase {
  readonly id = TAKEOFF; private first = true; private path: Path | null = null; private tgt: number[] | null = null;
  begin() { this.first = true; this.path = null; this.tgt = null; }
  target() { return this.tgt; }
  serverTick() {
    const d = this.d;
    if (!this.first && this.path) {
      const e = d.podium();
      if (!((e[0] + 0.5 - d.x) ** 2 + (e[1] + 0.5 - d.y) ** 2 + (e[2] + 0.5 - d.z) ** 2 < 100)) d.setPhase(HOLDING_PATTERN);
    } else { this.first = false; this.findNewTarget(); }
  }
  private findNewTarget() {
    const d = this.d, cur = d.findClosestNode(), look = d.headLookVector();
    const tn = this.ring(d.findClosestNodeAt(-look[0] * 40, 105, -look[2] * 40), !!d.fight && d.fight.aliveCrystals() > 0);
    this.path = d.findPath(cur, tn, null);
    if (this.path) { this.path.advance(); this.tgt = this.next(this.path) ?? this.tgt; }
  }
}
class SittingScanning extends Sitting {
  readonly id = SITTING_SCANNING; private time = 0;
  begin() { this.time = 0; }
  serverTick() {
    const d = this.d;
    this.time++;
    const t = d.nearestPlayer(d.x, d.y, d.z, 20, false, (p) => Math.abs(p.y - d.y) <= 10);
    if (t) {
      if (this.time > 25) { d.setPhase(SITTING_ATTACKING); return; }
      const aim = norm(t.x - d.x, 0, t.z - d.z), dir = norm(Math.sin(d.yRot * RAD), 0, -Math.cos(d.yRot * RAD));
      const angle = f(f((Math.acos(f(dir[0] * aim[0] + dir[2] * aim[2])) * 180) / Math.PI) + 0.5);
      if (angle < 0 || angle > 10) {
        // turn on the spot towards the player
        const xa = t.x - d.head.x, za = t.z - d.head.z;
        const delta = clamp(wrap(180 - (Math.atan2(xa, za) * 180) / Math.PI - d.yRot), -100, 100);
        d.yRotA *= f(0.8);
        let dist = f(f(Math.sqrt(xa * xa + za * za)) + 1); const rs = dist; if (dist > 40) dist = 40;
        d.yRotA += f(delta * f(f(0.7 / dist) / rs));
        d.yRot += d.yRotA;
      }
    } else if (this.time >= 100) {
      const c = d.nearestPlayer(d.x, d.y, d.z, 150, false);
      d.setPhase(TAKEOFF);
      if (c) { d.setPhase(CHARGING_PLAYER); (d.phaseOf(CHARGING_PLAYER) as ChargingPlayer).tgt = [c.x, c.y, c.z]; }
    }
  }
}
class SittingAttacking extends Sitting {
  readonly id = SITTING_ATTACKING; private ticks = 0;
  begin() { this.ticks = 0; }
  /** the roar: a growl every tick */
  clientTick() { const d = this.d; d.world.sound('entity.ender_dragon.growl', d.x, d.y, d.z, 2.5, 0.8 + d.rnd.float() * 0.3); }
  serverTick() { if (this.ticks++ >= 40) this.d.setPhase(SITTING_FLAMING); }
}
class SittingFlaming extends Sitting {
  readonly id = SITTING_FLAMING; private ticks = 0; private cticks = 0; flameCount = 0; private flame: { dead: boolean } | null = null;
  begin() { this.ticks = 0; this.cticks = 0; this.flameCount++; }
  end() { if (this.flame) { this.flame.dead = true; this.flame = null; } }
  clientTick() {
    if (++this.cticks % 2 !== 0 || this.cticks >= 10) return;
    breath(this.d, 6, (l, j) => [-l[0] * f(0.08) * j, -l[1] * f(0.6), -l[2] * f(0.08) * j]);
  }
  serverTick() {
    const d = this.d, w = d.world;
    this.ticks++;
    if (this.ticks >= 200) { d.setPhase(this.flameCount >= 4 ? TAKEOFF : SITTING_SCANNING); return; }
    if (this.ticks !== 10) return;
    // a cloud of breath on the ground two and a half blocks ahead of the head
    const h = d.head, look = norm(h.x - d.x, 0, h.z - d.z), x = h.x + (look[0] * 5) / 2, z = h.z + (look[2] * 5) / 2, iy = h.y + h.h * 0.5;
    let y = iy;
    while (w.info.flags[w.getState(Math.floor(x), Math.floor(y), Math.floor(z))] & 1) { if (--y < 0) { y = iy; break; } }
    y = Math.floor(y) + 1;
    this.flame = w.dragonCloud?.(d, x, y, z, 5, 200, 0, 0) ?? null;
  }
}
class ChargingPlayer extends Phase {
  readonly id = CHARGING_PLAYER; tgt: number[] | null = null; private since = 0;
  begin() { this.tgt = null; this.since = 0; }
  target() { return this.tgt; }
  flySpeed() { return 3; }
  serverTick() {
    const d = this.d;
    if (!this.tgt) { d.setPhase(HOLDING_PATTERN); return; }
    if (this.since > 0 && this.since++ >= 10) { d.setPhase(HOLDING_PATTERN); return; }
    const dt = distSq(this.tgt, d);
    if (dt < 100 || dt > 22500 || d.horizontalCollision || d.verticalCollision) this.since++;
  }
}
class Dying extends Phase {
  readonly id = DYING; private tgt: number[] | null = null; private time = 0; private ctime = 0;
  begin() { this.tgt = null; this.time = 0; this.ctime = 0; }
  target() { return this.tgt; }
  flySpeed() { return 3; }
  clientTick() {
    const d = this.d;
    if (this.ctime++ % 10 !== 0) return;
    const xo = (d.rnd.float() - 0.5) * 8, yo = (d.rnd.float() - 0.5) * 4, zo = (d.rnd.float() - 0.5) * 8;
    d.world.particle('explosion_emitter', d.x + xo, d.y + 2 + yo, d.z + zo, 0, 0, 0);
  }
  serverTick() {
    const d = this.d;
    this.time++;
    if (!this.tgt) { const e = d.podium(true); this.tgt = [e[0] + 0.5, e[1], e[2] + 0.5]; }
    const dt = distSq(this.tgt, d);
    // far from the podium it lives on with one point; close enough (or lost) it dies
    d.health = !(dt < 100) && !(dt > 22500) && !d.horizontalCollision && !d.verticalCollision ? 1 : 0;
  }
}
class Hover extends Phase {
  readonly id = HOVERING; private tgt: number[] | null = null;
  get sitting(): boolean { return true; }
  begin() { this.tgt = null; }
  target() { return this.tgt; }
  flySpeed() { return 1; }
  serverTick() { if (!this.tgt) this.tgt = [this.d.x, this.d.y, this.d.z]; }
}

export class EnderDragon extends Mob {
  history = new FlightHistory();
  head: DragonPart; neck: DragonPart; body: DragonPart; tail1: DragonPart; tail2: DragonPart; tail3: DragonPart; wing1: DragonPart; wing2: DragonPart;
  parts: DragonPart[];
  oFlapTime = 0; flapTime = 0; inWall = false; dragonDeathTime = 0; yRotA = 0;
  nearestCrystal: Crystal | null = null; private growlTime = 100; private sittingDamage = 0;
  private phases: Phase[] = []; phase: Phase;
  private nodes: (Node | null)[] = new Array(24).fill(null); private loose = new Array<boolean>(24).fill(false); private heap = new BinaryHeap();
  /** the part a blow, a shot or a blast is landing on (EnderDragonPart.hurtServer), else the body */
  hitPart: DragonPart | null = null;
  private restored = false;
  constructor(w: MobWorld, def: MobDef) {
    super(w, def);
    const part = (name: string, pw: number, ph: number): DragonPart => ({ name, w: pw, h: ph, x: 0, y: 0, z: 0, dragon: this });
    this.head = part('head', 1, 1); this.neck = part('neck', 3, 3); this.body = part('body', 5, 3);
    this.tail1 = part('tail', 2, 2); this.tail2 = part('tail', 2, 2); this.tail3 = part('tail', 2, 2); this.wing1 = part('wing', 4, 2); this.wing2 = part('wing', 4, 2);
    this.parts = [this.head, this.neck, this.body, this.tail1, this.tail2, this.tail3, this.wing1, this.wing2];
    const all = [new HoldingPattern(this), new StrafePlayer(this), new LandingApproach(this), new Landing(this), new Takeoff(this), new SittingFlaming(this),
      new SittingScanning(this), new SittingAttacking(this), new ChargingPlayer(this), new Dying(this), new Hover(this)];
    for (const p of all) this.phases[p.id] = p;
    this.phase = this.phases[HOVERING]; this.phase.begin();
  }
  get fight(): DragonFightRef | null { return this.world.dragonFight?.() ?? null; }
  get noPhysics(): boolean { return true; }
  despawns(): boolean { return false; }
  canBeAffected(): boolean { return false; }
  get shadowRadius(): number { return 0.5; }
  /** LivingEntity.isDeadOrDying */
  get dying(): boolean { return this.health <= 0; }
  phaseOf(id: number): Phase { return this.phases[id]; }
  /** EnderDragonPhaseManager.setPhase */
  setPhase(id: number) {
    if (this.phase.id === id) return;
    this.phase.end(); this.phase = this.phases[id]; this.data.phase = id; this.phase.begin();
  }
  strafe(t: Target) { this.setPhase(STRAFE_PLAYER); (this.phases[STRAFE_PLAYER] as StrafePlayer).setTarget(t); }
  /** EnderDragon.canAttack: anything that can be seen as an enemy */
  canAttack(t: Target): boolean { return t.alive && !t.creative; }
  /** LivingEntity.hasLineOfSight: eyes to eyes, no farther than 128 blocks */
  hasLineOfSight(t: Target): boolean { return (t.x - this.x) ** 2 + (t.eyeY - this.eyeY) ** 2 + (t.z - this.z) ** 2 <= 128 * 128 && this.canSee(t.x, t.eyeY, t.z); }
  /**
   * ServerLevel.getNearestPlayer with TargetingConditions.forCombat and the dragon as the one looking: a player it can attack,
   * within `range` (a sneaking one is seen at four fifths of it; -1: any distance), in sight unless `blind`
   */
  nearestPlayer(_x: number, _y: number, _z: number, range: number, blind: boolean, also?: (p: Target) => boolean): Target | null {
    const p = this.world.player;
    if (!this.canAttack(p) || (also && !also(p))) return null;
    if (range > 0) { const r = Math.max(range * visibilityPercent(p, this), 2); if (this.distSq(p.x, p.y, p.z) > r * r) return null; }
    if (!blind && !this.canSee(p.x, p.eyeY, p.z)) return null;
    return p;
  }
  /**
   * the top of the exit podium (Heightmap MOTION_BLOCKING_NO_LEAVES at the fight's origin, MOTION_BLOCKING for a dying
   * dragon: the same in the End, which has no leaves)
   */
  podium(_motion = false): [number, number, number] { return [0, this.world.heightAt(0, 0), 0]; }
  /** Entity.getViewVector at the dragon's own pitch */
  viewVector(xRot = this.xRot): [number, number, number] {
    const xr = xRot * RAD, yr = -this.yRot * RAD;
    return [Math.sin(yr) * Math.cos(xr), -Math.sin(xr), Math.cos(yr) * Math.cos(xr)];
  }
  /** getHeadLookVector: lowered towards the podium while landing or taking off, down at 45 degrees while sitting */
  headLookVector(): [number, number, number] {
    const id = this.phase.id;
    if (id === LANDING || id === TAKEOFF) {
      const e = this.podium(), dist = Math.max(f(Math.sqrt((e[0] + 0.5 - this.x) ** 2 + (e[1] + 0.5 - this.y) ** 2 + (e[2] + 0.5 - this.z) ** 2)) / 4, 1);
      return this.viewVector(f(-(6 / dist) * 1.5 * 5));
    }
    if (this.phase.sitting) return this.viewVector(-45);
    return this.viewVector();
  }

  // ---------------- the node graph
  /** findClosestNode: the nodes are laid out on first use (their height from the ground under them), then the nearest one */
  findClosestNode(): number {
    const w = this.world;
    for (let i = 0; i < 24; i++) {
      if (this.nodes[i] && !this.loose[i]) continue;
      let adj = 5, m = i, x: number, z: number;
      if (i < 12) { x = Math.floor(60 * f(Math.cos(2 * (-Math.PI + (Math.PI / 12) * m)))); z = Math.floor(60 * f(Math.sin(2 * (-Math.PI + (Math.PI / 12) * m)))); }
      else if (i < 20) { m -= 12; x = Math.floor(40 * f(Math.cos(2 * (-Math.PI + (Math.PI / 8) * m)))); z = Math.floor(40 * f(Math.sin(2 * (-Math.PI + (Math.PI / 8) * m)))); adj += 10; }
      else { m -= 20; x = Math.floor(20 * f(Math.cos(2 * (-Math.PI + (Math.PI / 4) * m)))); z = Math.floor(20 * f(Math.sin(2 * (-Math.PI + (Math.PI / 4) * m)))); }
      // (a node over land that is not there yet is laid out again once it is)
      const loaded = w.isLoaded(x, z);
      this.nodes[i] = new Node(x, Math.max(73, (loaded ? w.heightAt(x, z) : 0) + adj), z); this.loose[i] = !loaded;
    }
    return this.findClosestNodeAt(this.x, this.y, this.z);
  }
  findClosestNodeAt(x: number, y: number, z: number): number {
    let best = 10000, idx = 0;
    const cx = Math.floor(x), cy = Math.floor(y), cz = Math.floor(z), start = !this.fight || this.fight.aliveCrystals() === 0 ? 12 : 0;
    for (let i = start; i < 24; i++) {
      const n = this.nodes[i]; if (!n) continue;
      const dd = f((n.x - cx) ** 2 + (n.y - cy) ** 2 + (n.z - cz) ** 2);
      if (dd < best) { best = dd; idx = i; }
    }
    return idx;
  }
  /** findPath: A* over the graph (the inner rings only once the crystals are gone), ending at `last` when given */
  findPath(from: number, to: number, last: Node | null): Path | null {
    if (this.nodes.some((n) => !n)) this.findClosestNode();
    const nodes = this.nodes as Node[];
    for (const n of nodes) { n.closed = false; n.f = 0; n.g = 0; n.h = 0; n.cameFrom = null; n.heapIdx = -1; }
    const a = nodes[from]; let b = nodes[to];
    a.g = 0; a.h = a.distanceTo(b); a.f = a.h;
    const heap = this.heap; heap.clear(); heap.insert(a);
    let closest = a; const min = !this.fight || this.fight.aliveCrystals() === 0 ? 12 : 0;
    while (heap.size > 0) {
      const open = heap.pop();
      if (open.x === b.x && open.y === b.y && open.z === b.z) { if (last) { last.cameFrom = b; b = last; } return this.reconstruct(b); }
      if (open.distanceTo(b) < closest.distanceTo(b)) closest = open;
      open.closed = true;
      const xi = Math.max(0, nodes.indexOf(open));
      for (let i = min; i < 24; i++) {
        if ((ADJACENCY[xi] & (1 << i)) <= 0) continue;
        const n = nodes[i]; if (n.closed) continue;
        const g = f(open.g + open.distanceTo(n));
        if (n.heapIdx < 0 || g < n.g) {
          n.cameFrom = open; n.g = g; n.h = n.distanceTo(b);
          if (n.heapIdx >= 0) heap.changeCost(n, f(n.g + n.h));
          else { n.f = f(n.g + n.h); heap.insert(n); }
        }
      }
    }
    if (closest === a) return null;
    if (last) { last.cameFrom = closest; closest = last; }
    return this.reconstruct(closest);
  }
  private reconstruct(to: Node): Path {
    const list: Node[] = []; let n: Node | null = to;
    while (n) { list.unshift(n); n = n.cameFrom; }
    return new Path(list, [to.x, to.y, to.z], true);
  }

  // ---------------- crystals
  /** checkCrystals: a point of health every ten ticks from the nearest crystal; now and then the nearest one within 32 blocks is looked for */
  private checkCrystals() {
    if (this.nearestCrystal) {
      if (this.nearestCrystal.dead) this.nearestCrystal = null;
      else if (this.tickCount % 10 === 0 && this.health < this.maxHealth) this.health = Math.min(this.health + 1, this.maxHealth);
    }
    if (this.rnd.int(10) === 0) {
      const b = this.box(); let best: Crystal | null = null, bd = Infinity;
      for (const c of this.world.endCrystals?.() ?? []) {
        if (c.dead || c.x + 1 <= b[0] - 32 || c.x - 1 >= b[3] + 32 || c.y + 2 <= b[1] - 32 || c.y >= b[4] + 32 || c.z + 1 <= b[2] - 32 || c.z - 1 >= b[5] + 32) continue;
        const dd = this.distSq(c.x, c.y, c.z); if (dd < bd) { bd = dd; best = c; }
      }
      this.nearestCrystal = best;
    }
  }
  /** onCrystalDestroyed: ten points through the head when it was healing from that crystal, and the phase hears of it */
  onCrystalDestroyed(c: Crystal, by: Target | null) {
    let player = by && by.isPlayer ? by : null;
    // (CRYSTAL_DESTROY_TARGETING: TargetingConditions.forCombat with no one looking, so nobody on Peaceful, and its range of 64
    // is never tested without a looker: the nearest player anywhere in the level)
    if (!player) { const p = this.world.player; if (p.alive && !p.creative && this.world.difficultyId() !== 0) player = p; }
    if (c === this.nearestCrystal) { this.hitPart = this.head; this.hurt('explosion', 10, { by: player, x: c.x, y: c.y, z: c.z }); }
    this.phase.onCrystalDestroyed(player);
  }

  // ---------------- damage
  /** EnderDragon.hurt(part): the phase has its say, all but the head and neck take a quarter and a point; only players and blasts hurt it */
  hurt(type: string, amount: number, src: HurtSource | null = null): boolean {
    const part = this.hitPart ?? this.body; this.hitPart = null;
    // EnderDragon.kill (the /kill command): gone at once, and the fight is over
    if (type === 'generic_kill') { if (this.removed) return false; this.removed = true; this.fight?.updateDragon(this); this.fight?.setDragonKilled(this); return true; }
    if (this.phase.id === DYING || this.dying || this.removed) return false;
    amount = this.phase.onHurt(type, amount, src);
    if (part !== this.head && part !== this.neck) amount = f(f(amount / 4) + Math.min(amount, 1));
    if (amount < 0.01) return false;
    if (!(src?.by?.isPlayer || ALWAYS_HURTS.has(type))) return true;
    const before = this.health;
    super.hurt(type, amount, src);
    if (this.phase.sitting) {
      this.sittingDamage += before - this.health;
      if (this.sittingDamage > 0.25 * this.maxHealth) { this.sittingDamage = 0; this.setPhase(TAKEOFF); }
    }
    return true;
  }
  /** a sitting dragon is not pushed */
  knockback(power: number, xd: number, zd: number) { if (!this.phase.sitting) super.knockback(power, xd, zd); }
  /** LivingEntity.die and handleKillingBlow: in the air it lives on with a point of health and flies off to die; on the podium it dies there */
  protected die() {
    // (LivingEntity.die has run by then: the kill counts for the player)
    this.awardKill();
    if (!this.phase.sitting) { this.health = 1; this.setPhase(DYING); }
  }

  // ---------------- tick
  tick() {
    const w = this.world;
    this.tickCount++;
    this.ox = this.x; this.oy = this.y; this.oz = this.z; this.yRotO = this.yRot; this.xRotO = this.xRot; this.yBodyRotO = this.yBodyRot; this.yHeadRotO = this.yHeadRot;
    if (!w.isLoaded(Math.floor(this.x), Math.floor(this.z))) return;
    if (!this.restored) this.restore();
    // LivingEntity.baseTick
    if (this.hurtTime > 0) this.hurtTime--;
    if (this.invulnerableTime > 0) this.invulnerableTime--;
    if (this.dying) this.tickDeath();
    if (this.removed) return;
    // Mob.baseTick: the ambient sound (Mob.getAmbientSoundInterval)
    if (this.alive && this.rnd.int(1000) < this.ambientSoundTime++) { this.ambientSoundTime = -80; this.playSound(this.soundOf('ambient')); }
    this.aiStep();
    while (this.yRot - this.yRotO < -180) this.yRotO -= 360; while (this.yRot - this.yRotO >= 180) this.yRotO += 360;
    while (this.yBodyRot - this.yBodyRotO < -180) this.yBodyRotO -= 360; while (this.yBodyRot - this.yBodyRotO >= 180) this.yBodyRotO += 360;
  }
  /** what a save restores (readAdditionalSaveData) */
  private restore() {
    this.restored = true;
    const d = this.data;
    if (typeof d.phase === 'number' && this.phases[d.phase]) { this.phase.end(); this.phase = this.phases[d.phase]; this.phase.begin(); }
    this.dragonDeathTime = d.deathTime ?? 0; this.sittingDamage = d.sitting ?? 0;
  }
  save(): any { this.data.phase = this.phase.id; this.data.deathTime = this.dragonDeathTime || undefined; this.data.sitting = this.sittingDamage || undefined; return super.save(); }
  protected aiStep() {
    const w = this.world, R = this.rnd;
    // processFlappingMovement: the flap of the wings, on the down beat
    if (Math.cos(this.oFlapTime * Math.PI * 2) <= -0.3 && Math.cos(this.flapTime * Math.PI * 2) >= -0.3) w.sound('entity.ender_dragon.flap', this.x, this.y, this.z, 5, 0.8 + R.float() * 0.3);
    // (the client's growl, now and then while it flies)
    if (!this.phase.sitting && --this.growlTime < 0) { w.sound('entity.ender_dragon.growl', this.x, this.y, this.z, 2.5, 0.8 + R.float() * 0.3); this.growlTime = 200 + R.int(200); }
    this.oFlapTime = this.flapTime;
    if (this.dying) {
      const xo = (R.float() - 0.5) * 8, yo = (R.float() - 0.5) * 4, zo = (R.float() - 0.5) * 8;
      w.particle('explosion', this.x + xo, this.y + 2 + yo, this.z + zo, 0, 0, 0);
      return;
    }
    this.checkCrystals();
    let flap = f(0.2 / (f(Math.hypot(this.vx, this.vz)) * 10 + 1)); flap = f(flap * Math.pow(2, this.vy));
    if (this.phase.sitting) this.flapTime = f(this.flapTime + 0.1); else if (this.inWall) this.flapTime = f(this.flapTime + flap * 0.5); else this.flapTime = f(this.flapTime + flap);
    this.yRot = wrap(this.yRot);
    this.history.record(this.y, this.yRot);
    let cur = this.phase;
    cur.serverTick();
    if (this.phase !== cur) { cur = this.phase; cur.serverTick(); }
    const t = cur.target();
    if (t) {
      const xdd = t[0] - this.x, zdd = t[2] - this.z; let ydd = t[1] - this.y;
      const dist = xdd * xdd + ydd * ydd + zdd * zdd, max = cur.flySpeed(), hd = Math.sqrt(xdd * xdd + zdd * zdd);
      if (hd > 0) ydd = clamp(ydd / hd, -max, max);
      this.vy += ydd * 0.1;
      this.yRot = wrap(this.yRot);
      const aim = norm(xdd, t[1] - this.y, zdd), dir = norm(Math.sin(this.yRot * RAD), this.vy, -Math.cos(this.yRot * RAD));
      const dot = Math.max(f(f(dir[0] * aim[0] + dir[1] * aim[1] + dir[2] * aim[2]) + 0.5) / 1.5, 0);
      if (Math.abs(xdd) > 1.0e-5 || Math.abs(zdd) > 1.0e-5) {
        const d = clamp(wrap(180 - f(Math.atan2(xdd, zdd)) * (180 / Math.PI) - this.yRot), -50, 50);
        this.yRotA = f(this.yRotA * 0.8); this.yRotA = f(this.yRotA + d * cur.turnSpeed());
        this.yRot = f(this.yRot + this.yRotA * 0.1);
      }
      const span = f(2 / (dist + 1)), speed = f(0.06 * f(dot * span + (1 - span)));
      // moveRelative with (0, 0, -1): forwards along the heading
      this.vx += speed * Math.sin(this.yRot * RAD); this.vz += -speed * Math.cos(this.yRot * RAD);
      // Entity.move without physics: straight through
      const k = this.inWall ? f(0.8) : 1;
      this.x += this.vx * k; this.y += this.vy * k; this.z += this.vz * k;
      const actual = norm(this.vx, this.vy, this.vz), slide = 0.8 + (0.15 * (actual[0] * dir[0] + actual[1] * dir[1] + actual[2] * dir[2] + 1)) / 2;
      this.vx *= slide; this.vy *= f(0.91); this.vz *= slide;
    }
    // (the client's side of the phase: breath and roars)
    this.phase.clientTick();
    this.yBodyRot = this.yRot; this.yHeadRot = this.yRot;
    // the parts, placed from the history
    const tilt = f(this.history.get(5).y - this.history.get(10).y) * 10 * RAD, ct = Math.cos(tilt), st = Math.sin(tilt);
    const r1 = this.yRot * RAD, ss1 = Math.sin(r1), cc1 = Math.cos(r1);
    this.place(this.body, ss1 * 0.5, 0, -cc1 * 0.5);
    this.place(this.wing1, cc1 * 4.5, 2, ss1 * 4.5);
    this.place(this.wing2, cc1 * -4.5, 2, ss1 * -4.5);
    if (this.hurtTime <= 0) {
      // the wings throw whoever is under them aside, the head and neck bite
      for (const wing of [this.wing1, this.wing2]) { const b = partBox(wing); this.wingHit([b[0] - 4, b[1] - 4, b[2] - 4, b[3] + 4, b[4], b[5] + 4]); }
      for (const p of [this.head, this.neck]) { const b = partBox(p); this.bite([b[0] - 1, b[1] - 1, b[2] - 1, b[3] + 1, b[4] + 1, b[5] + 1]); }
    }
    const ss2 = Math.sin(this.yRot * RAD - this.yRotA * 0.01), cc2 = Math.cos(this.yRot * RAD - this.yRotA * 0.01), yo = this.headYOffset();
    this.place(this.head, ss2 * 6.5 * ct, yo + st * 6.5, -cc2 * 6.5 * ct);
    this.place(this.neck, ss2 * 5.5 * ct, yo + st * 5.5, -cc2 * 5.5 * ct);
    const p1 = this.history.get(5);
    [this.tail1, this.tail2, this.tail3].forEach((part, i) => {
      const p0 = this.history.get(12 + i * 2), rot = this.yRot * RAD + wrap(p0.yRot - p1.yRot) * RAD, ss = Math.sin(rot), cc = Math.cos(rot), dd = (i + 1) * 2;
      this.place(part, -(ss1 * 1.5 + ss * dd) * ct, p0.y - p1.y - (dd + 1.5) * st + 1.5, (cc1 * 1.5 + cc * dd) * ct);
    });
    // (all three are checked: each clears its own way)
    const wa = this.checkWalls(partBox(this.head)), wb = this.checkWalls(partBox(this.neck)), wc = this.checkWalls(partBox(this.body));
    this.inWall = wa || wb || wc;
    this.fight?.updateDragon(this);
  }
  private place(p: DragonPart, x: number, y: number, z: number) { p.x = this.x + x; p.y = this.y + y; p.z = this.z + z; }
  private headYOffset(): number { return this.phase.sitting ? -1 : this.history.get(5).y - this.history.get(0).y; }
  /** knockBack: away from the body, harder the closer (the push divides by the squared distance); five points unless it sits */
  private wingHit(b: number[]) {
    const w = this.world, xm = this.body.x, zm = this.body.z, p = w.player;
    const hit = (t: Target, bb: number[]) => b[0] < bb[3] && b[3] > bb[0] && b[1] < bb[4] && b[4] > bb[1] && b[2] < bb[5] && b[5] > bb[2];
    const push = (t: Target): [number, number] => { const xd = t.x - xm, zd = t.z - zm, dd = Math.max(xd * xd + zd * zd, 0.1); return [(xd / dd) * 4, (zd / dd) * 4]; };
    if (p.alive && !p.creative && hit(p, [p.x - p.width / 2, p.y, p.z - p.width / 2, p.x + p.width / 2, p.y + p.height, p.z + p.width / 2])) {
      const [px, pz] = push(p); w.launchPlayer?.(f(0.2), px, pz);
      if (!this.phase.sitting && p.lastHurtByStamp < w.gameTime() - 2) w.hurtPlayer('mob', 5, { by: this, x: this.x, y: this.y, z: this.z });
    }
    for (const m of w.mobs) {
      if (m === this || !m.alive || !hit(m, m.box())) continue;
      const [px, pz] = push(m); m.vx += px; m.vy += f(0.2); m.vz += pz;
      if (!this.phase.sitting && m.lastHurtByMobStamp < m.tickCount - 2) m.hurt('mob', 5, { by: this, x: this.x, y: this.y, z: this.z });
    }
  }
  /** hurt: ten points to whatever is at the head or the neck */
  private bite(b: number[]) {
    const w = this.world, p = w.player;
    const hit = (bb: number[]) => b[0] < bb[3] && b[3] > bb[0] && b[1] < bb[4] && b[4] > bb[1] && b[2] < bb[5] && b[5] > bb[2];
    if (p.alive && !p.creative && hit([p.x - p.width / 2, p.y, p.z - p.width / 2, p.x + p.width / 2, p.y + p.height, p.z + p.width / 2])) w.hurtPlayer('mob', 10, { by: this, x: this.x, y: this.y, z: this.z });
    for (const m of w.mobs) if (m !== this && m.alive && hit(m.box())) m.hurt('mob', 10, { by: this, x: this.x, y: this.y, z: this.z });
  }
  /** checkWalls: what is in the way goes (unless it is immune, or mobs may not change the world: then it is a wall) */
  private checkWalls(bb: number[]): boolean {
    const w = this.world, x0 = Math.floor(bb[0]), y0 = Math.floor(bb[1]), z0 = Math.floor(bb[2]), x1 = Math.floor(bb[3]), y1 = Math.floor(bb[4]), z1 = Math.floor(bb[5]);
    let wall = false, destroyed = false;
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) {
      const s = w.getState(x, y, z);
      if (w.info.flags[s] & 1 || w.blockTag(s, 'dragon_transparent')) continue;
      if (w.mobGriefing() && !w.blockTag(s, 'dragon_immune')) destroyed = (w.removeBlock?.(x, y, z) ?? false) || destroyed;
      else wall = true;
    }
    if (destroyed) {
      // level event 2008
      const R = this.rnd, x = x0 + R.int(x1 - x0 + 1), y = y0 + R.int(y1 - y0 + 1), z = z0 + R.int(z1 - z0 + 1);
      w.particle('explosion', x + 0.5, y + 0.5, z + 0.5, 0, 0, 0);
    }
    return wall;
  }
  /**
   * tickDeath: two hundred ticks rising a tenth of a block a tick, the last twenty in great bursts; the experience comes out
   * from tick 150 (12000 points the first time, 500 after), and at the end the fight hears it is over
   */
  protected tickDeath() {
    const w = this.world, R = this.rnd, fight = this.fight;
    fight?.updateDragon(this);
    this.dragonDeathTime++;
    if (this.dragonDeathTime >= 180 && this.dragonDeathTime <= 200) {
      const xo = (R.float() - 0.5) * 8, yo = (R.float() - 0.5) * 4, zo = (R.float() - 0.5) * 8;
      w.particle('explosion_emitter', this.x + xo, this.y + 2 + yo, this.z + zo, 0, 0, 0);
    }
    const xp = fight && !fight.previouslyKilled() ? 12000 : 500;
    if (this.dragonDeathTime > 150 && this.dragonDeathTime % 5 === 0 && w.rule('mobDrops')) w.giveXp(Math.floor(xp * f(0.08)), this.x, this.y, this.z);
    // (ServerLevel.globalLevelEvent: without the game rule global_sound_events it is a plain level event, which plays nothing)
    if (this.dragonDeathTime === 1 && w.rule('globalSoundEvents')) {
      // global level event 1028: the death cry, two blocks from the camera towards the dragon
      const p = w.player, c = norm(Math.floor(this.x) + 0.5 - p.x, Math.floor(this.y) + 0.5 - p.eyeY, Math.floor(this.z) + 0.5 - p.z);
      w.sound('entity.ender_dragon.death', p.x + c[0] * 2, p.eyeY + c[1] * 2, p.z + c[2] * 2, 5, 1);
    }
    this.y += f(0.1);
    for (const part of this.parts) part.y += f(0.1);
    if (this.dragonDeathTime >= 200) {
      if (w.rule('mobDrops')) w.giveXp(Math.floor(xp * f(0.2)), this.x, this.y, this.z);
      fight?.setDragonKilled(this);
      this.removed = true;
      this.gameEvent('entity_die');
    }
  }
}
/** DamageTypeTags.ALWAYS_HURTS_ENDER_DRAGONS */
const ALWAYS_HURTS = new Set(['fireworks', 'explosion', 'player_explosion', 'bad_respawn_point']);

export function enderDragon(): MobDef {
  return {
    type: 'ender_dragon', speedApart: true, width: 16, height: 8, eye: 6.8, babyWidth: 16, babyHeight: 8, babyEye: 6.8, maxHealth: 200, speed: 0, monster: true, xp: 0, fireImmune: true, fallImmune: true,
    soundVolume: 5, shadow: 0.5, food: '', ageable: false, noDrown: true, knockbackResistance: 0, create: (w, d) => new EnderDragon(w, d),
    sounds: { ambient: 'entity.ender_dragon.ambient', hurt: 'entity.ender_dragon.hurt', death: 'entity.generic.death', step: '' },
    spawnRule: () => false, goals: () => {},
  };
}
