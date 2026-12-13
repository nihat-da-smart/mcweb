// Navigation and controls of a walking mob: GroundPathNavigation (with PathNavigation), MoveControl, LookControl,
// BodyRotationControl.
import { F, type StateInfo } from '../../shared/stateinfo';
import { Mob, wrapDegrees, rotateIfNecessary } from './entity';
import { Path, PathFinder, WalkNodeEvaluator, SwimNodeEvaluator, FlyNodeEvaluator, AmphibiousNodeEvaluator, PT, floorLevel, pathTypeAt } from './path';
import { noCollision, clearLine } from './physics';

const f = Math.fround, RAD = 180 / f(Math.PI);

export class GroundNavigation {
  path: Path | null = null; speedModifier = 1; evaluator: WalkNodeEvaluator;
  private finder: PathFinder; private tickN = 0; private lastStuckCheck = 0; private lastStuckPos = [0, 0, 0];
  private timeoutNode: number[] | null = null; private timeoutTimer = 0; private lastTimeoutCheck = 0; private timeoutLimit = 0;
  private maxDist = 0.5; private targetPos: number[] | null = null; private reachRange = 0; stuck = false;
  /** PathNavigation.getTargetPos: where the path it follows was made to go */
  get target(): number[] | null { return this.targetPos; }
  private delayed = false; private lastRecompute = 0;
  /** FOLLOW_RANGE attribute (16 for these mobs) */
  followRange = 16;
  /** GroundPathNavigation.setAvoidSun: paths stop where the sky opens up (RestrictSunGoal) */
  avoidSun = false;
  /** GroundPathNavigation.setCanPathToTargetsBelowSurface: a target inside a block is not moved up out of it (a copper golem's chest) */
  belowSurface = false;
  /** AmphibiousPathNavigation (the drowned): paths are followed in the water as well, at the height of the nodes, skipping nodes it can swim straight to */
  amphibious = false;
  /** WaterBoundPathNavigation (fish, squid, dolphins): paths through the water only, from the middle of the body */
  water = false; private breaching = false;
  /** FlyingPathNavigation (parrots): paths through the air, followed from where the mob is */
  flying = false;
  /** PathNavigation.setMaxVisitedNodesMultiplier (a bee looking for its hive searches farther) */
  visitedMult = 1;
  /** a kind's own isStableDestination (a bee: anything with a block under it) */
  stableOverride: ((x: number, y: number, z: number) => boolean) | null = null;
  constructor(private mob: Mob) {
    const w = mob.world;
    this.evaluator = new WalkNodeEvaluator(w.info, w.types, (b) => noCollision(w, w.blocks, w.info, b));
    this.finder = new PathFinder(this.evaluator, Math.floor(this.followRange * 16));
  }
  set canFloat(v: boolean) { this.evaluator.canFloat = v; }
  /** the warden's path finder: steps cost what they cover across */
  set xzCost(v: boolean) { this.finder.xzCost = v; }
  /** PathNavigation.setRequiredPathLength: paths as long as this whatever the follow range, with as many more nodes searched */
  setRequiredPathLength(len: number) { this.followRange = Math.max(this.followRange, len); this.finder.maxVisitedNodes = Math.floor(this.followRange * 16); }
  /** GroundPathNavigation.setCanOpenDoors: closed wooden doors count as open ones on the way */
  set canOpenDoors(v: boolean) { this.evaluator.canOpenDoors = v; }
  get canOpenDoors(): boolean { return this.evaluator.canOpenDoors; }
  get canFloat(): boolean { return this.evaluator.canFloat; }
  /** a kind's own walking nodes (a creaking keeps near its heart): floating and doors carry over */
  useEvaluator(e: WalkNodeEvaluator) {
    e.canFloat = this.evaluator.canFloat; e.canOpenDoors = this.evaluator.canOpenDoors;
    this.evaluator = e; this.finder = new PathFinder(e, Math.floor(this.followRange * 16));
  }
  /** FlyingPathNavigation.createPathFinder: flying nodes */
  setFlying() {
    const w = this.mob.world, canFloat = this.evaluator.canFloat;
    this.flying = true;
    this.evaluator = new FlyNodeEvaluator(w.info, w.types, (b) => noCollision(w, w.blocks, w.info, b)); this.evaluator.canFloat = canFloat; this.evaluator.canOpenDoors = false;
    this.finder = new PathFinder(this.evaluator, Math.floor(this.followRange * 16));
  }
  /** AmphibiousPathNavigation: walking nodes and swimming up and down (AmphibiousNodeEvaluator), followed in the water as well */
  setAmphibious(prefersShallow = false, make?: (info: StateInfo, types: Uint8Array, nc: (b: number[]) => boolean, prefersShallow: boolean, seaLevel: number) => AmphibiousNodeEvaluator) {
    const w = this.mob.world, nc = (b: number[]) => noCollision(w, w.blocks, w.info, b);
    this.amphibious = true;
    // (a kind's own evaluator: a frog's lily pads)
    this.evaluator = make ? make(w.info, w.types, nc, prefersShallow, w.seaLevel ?? 63) : new AmphibiousNodeEvaluator(w.info, w.types, nc, prefersShallow, w.seaLevel ?? 63); this.evaluator.canPassDoors = true;
    this.finder = new PathFinder(this.evaluator, Math.floor(this.followRange * 16));
  }
  /** WaterBoundPathNavigation.createPathFinder: swimming nodes, through the surface for a dolphin */
  setWater(allowBreaching: boolean) {
    const w = this.mob.world;
    this.water = true; this.breaching = allowBreaching;
    this.finder = new PathFinder(new SwimNodeEvaluator(w.info, allowBreaching), Math.floor(this.followRange * 16));
  }
  private canUpdatePath(): boolean { if (this.flying) return (this.canFloat && (this.mob.inWater || this.mob.inLava)) || !this.mob.vehicle; return this.water ? this.breaching || this.mob.inWater || this.mob.inLava : this.amphibious || this.mob.onGround || this.mob.inWater || this.mob.inLava; }
  isDone(): boolean { return !this.path || this.path.isDone(); }
  /** Drowned.closeToNextPos: the end of the path is within a distance */
  closeToTarget(d: number): boolean { const p = this.path; if (!p) return false; const t = p.target; return this.mob.distSq(t[0], t[1], t[2]) < d; }
  stop() { this.path = null; }
  /** GroundPathNavigation.getSurfaceY */
  private surfaceY(): number {
    const m = this.mob, w = m.world;
    if (m.inWater && this.canFloat) {
      let y = Math.floor(m.y), steps = 0; const bx = Math.floor(m.x), bz = Math.floor(m.z);
      while ((w.info.fluid[w.getState(bx, y, bz)] & 3) === 1) { y++; if (++steps > 16) return Math.floor(m.y); }
      return y;
    }
    return Math.floor(m.y + 0.5);
  }
  /** GroundPathNavigation.findSurfacePosition: targets in the air drop to the ground, targets inside blocks rise out of them */
  private surfacePos(x: number, y: number, z: number): number {
    const w = this.mob.world, info = w.info, air = (yy: number) => (info.flags[w.getState(x, yy, z)] & F.AIR) !== 0, solid = (yy: number) => (info.flags[w.getState(x, yy, z)] & F.SOLID) !== 0;
    if (air(y)) {
      let c = y - 1; while (c >= w.minY && air(c)) c--;
      if (c >= w.minY) return c + 1;
      c = y + 1; while (c < 320 && air(c)) c++;
      y = c;
    }
    if (!solid(y)) return y;
    let c = y + 1; while (c < 320 && solid(c)) c++;
    return c;
  }
  /** PathNavigation.createPath for one block position */
  /** `maxLen`: PathNavigation.createPath with a path length (a goat's leap checks whether eight blocks of walking get there) */
  createPath(x: number, y: number, z: number, reachRange: number, maxLen = Math.max(this.followRange, 16)): Path | null {
    const m = this.mob, w = m.world;
    x = Math.floor(x); y = Math.floor(y); z = Math.floor(z);
    if (!w.isLoaded(x, z)) return null;
    if (!this.water && !this.flying && !this.belowSurface) y = this.surfacePos(x, y, z);
    if (m.y < w.minY || !this.canUpdatePath()) return null;
    if (this.path && !this.path.isDone() && this.targetPos && this.targetPos[0] === x && this.targetPos[1] === y && this.targetPos[2] === z) return this.path;
    const path = this.finder.findPath(w, m, x, y, z, maxLen, reachRange, this.visitedMult);
    if (path) { this.targetPos = path.target; this.reachRange = reachRange; this.resetTimeout(); }
    return path;
  }
  moveTo(x: number, y: number, z: number, speed: number, reachRange = 1): boolean { return this.moveToPath(this.createPath(x, y, z, reachRange), speed); }
  /** a path to a block without following it or changing the navigation (AcquirePoi.findPathToPois and its canReach) */
  probe(x: number, y: number, z: number, reachRange: number): Path | null {
    const m = this.mob, w = m.world;
    x = Math.floor(x); y = Math.floor(y); z = Math.floor(z);
    if (!w.isLoaded(x, z) || m.y < w.minY) return null;
    return this.finder.findPath(w, m, x, y, z, Math.max(this.followRange, 16), reachRange, 1);
  }
  moveToMob(t: { x: number; y: number; z: number }, speed: number): boolean { return this.moveTo(t.x, t.y, t.z, speed, 1); }
  moveToPath(p: Path | null, speed: number): boolean {
    if (!p) { this.path = null; return false; }
    const changed = !p.sameAs(this.path);
    if (changed) this.path = p;
    if (this.isDone()) return false;
    this.trimPath();
    if (this.path!.count <= 0) return false;
    this.speedModifier = speed;
    // (26.4: the stuck check starts over only for a new path)
    if (changed) this.resetStuckCheck();
    return true;
  }
  /** PathNavigation.getTempMobPos (its kinds: the feet on the ground, the middle in water, where it is in the air) */
  private tempPos(): number[] { const m = this.mob; return [m.x, this.flying ? m.y : this.amphibious || this.water ? m.y + m.height * 0.5 : this.surfaceY(), m.z]; }
  /** PathNavigation.resetStuckCheck (26.4) */
  private resetStuckCheck() { this.lastStuckCheck = this.tickN; this.lastStuckPos = this.tempPos(); }
  /** PathNavigation.advancePath (26.4): on to the next node, and the stuck check starts over */
  private advancePath() { if (this.path) { this.path.advance(); this.resetStuckCheck(); } }
  /** GroundPathNavigation.trimPath: a mob that shuns the sun and stands in the shade goes no further than the last shaded node */
  private trimPath() {
    if (!this.avoidSun || !this.path) return;
    const m = this.mob, w = m.world;
    if (w.canSeeSky(Math.floor(m.x), Math.floor(m.y + 0.5), Math.floor(m.z))) return;
    for (let i = 0; i < this.path.nodes.length; i++) { const n = this.path.nodes[i]; if (w.canSeeSky(n.x, n.y, n.z)) { this.path.nodes.length = i; return; } }
  }
  tick() {
    this.tickN++;
    const m = this.mob;
    if (this.delayed) this.recompute();
    if (this.isDone()) return;
    if (this.canUpdatePath()) this.follow();
    else if (this.path && !this.path.isDone()) {
      const p = this.path.nextEntityPos(m.width);
      // (FlyingPathNavigation.tick advances the path itself, without the stuck check)
      if (this.flying) { if (Math.floor(m.x) === Math.floor(p[0]) && Math.floor(m.y) === Math.floor(p[1]) && Math.floor(m.z) === Math.floor(p[2])) this.path.advance(); }
      else { const my = this.tempPos()[1]; if (my > p[1] && !m.onGround && Math.floor(m.x) === Math.floor(p[0]) && Math.floor(m.z) === Math.floor(p[2])) this.advancePath(); }
    }
    if (this.isDone()) return;
    const t = this.path!.nextEntityPos(m.width), w = m.world, bx = Math.floor(t[0]), by = Math.floor(t[1]), bz = Math.floor(t[2]);
    if (this.flying) { m.moveCtl.setWanted(t[0], t[1], t[2], this.speedModifier); return; }
    // getGroundY
    const gy = this.water || this.amphibious || w.info.flags[w.getState(bx, by - 1, bz)] & F.AIR ? t[1] : floorLevel(w, w.info, bx, by, bz);
    m.moveCtl.setWanted(t[0], gy, t[2], this.speedModifier);
  }
  private recompute() {
    const now = this.mob.world.gameTime();
    if (now - this.lastRecompute <= 20 || !this.canUpdatePath()) { this.delayed = true; return; }
    if (this.targetPos) { this.path = null; this.path = this.createPath(this.targetPos[0], this.targetPos[1], this.targetPos[2], this.reachRange); this.lastRecompute = now; this.delayed = false; }
  }
  /** PathNavigation.followThePath */
  private follow() {
    const m = this.mob, path = this.path!, pos = this.tempPos();
    this.maxDist = m.width > 0.75 ? m.width / 2 : 0.75 - m.width / 2;
    const n = path.nextNode;
    const xd = Math.abs(m.x - (n.x + 0.5)), yd = Math.abs(m.y - n.y), zd = Math.abs(m.z - (n.z + 0.5));
    const close = xd < this.maxDist && zd < this.maxDist && yd < (this.water ? 0.5 : 1);
    const cut = n.type !== PT.FIRE_IN_NEIGHBOR && n.type !== PT.DAMAGING_IN_NEIGHBOR && n.type !== PT.WALKABLE_DOOR;
    if (close || (cut && this.shouldTargetNext(pos))) this.advancePath();
    this.stuckDetection(pos);
  }
  private shouldTargetNext(pos: number[]): boolean {
    const path = this.path!;
    if (path.nextNodeIndex + 1 >= path.count) return false;
    const c = path.nextNode, cur = [c.x + 0.5, c.y, c.z + 0.5];
    if (Math.hypot(pos[0] - cur[0], pos[1] - cur[1], pos[2] - cur[2]) >= 2) return false;
    // PathNavigation.canMoveDirectly (amphibious, in a liquid): a clear way to the node after
    // (FlyingPathNavigation.canMoveDirectly: a clear way at half its height)
    if (this.water || this.flying || (this.amphibious && (this.mob.inWater || this.mob.inLava))) {
      const e = path.entityPosAt(this.mob.width, path.nextNodeIndex), w = this.mob.world;
      if (clearLine(w, w.info, pos[0], pos[1], pos[2], e[0], e[1] + this.mob.height * 0.5, e[2])) return true;
    }
    const nn = path.nodes[path.nextNodeIndex + 1], next = [nn.x + 0.5, nn.y, nn.z + 0.5];
    const a = [cur[0] - pos[0], cur[1] - pos[1], cur[2] - pos[2]], b = [next[0] - pos[0], next[1] - pos[1], next[2] - pos[2]];
    const al = a[0] * a[0] + a[1] * a[1] + a[2] * a[2], bl = b[0] * b[0] + b[1] * b[1] + b[2] * b[2];
    if (!(bl < al) && !(al < 0.5)) return false;
    const an = Math.sqrt(al) || 1, bn = Math.sqrt(bl) || 1;
    return (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (an * bn) < 0;
  }
  private stuckDetection(pos: number[]) {
    const m = this.mob;
    if (this.tickN - this.lastStuckCheck > 100) {
      const eff = m.speed >= 1 ? m.speed : m.speed * m.speed, thr = eff * 100 * 0.25;
      const d = (pos[0] - this.lastStuckPos[0]) ** 2 + (pos[1] - this.lastStuckPos[1]) ** 2 + (pos[2] - this.lastStuckPos[2]) ** 2;
      if (d < thr * thr) { this.stuck = true; this.stop(); } else this.stuck = false;
      this.lastStuckCheck = this.tickN; this.lastStuckPos = pos;
    }
    if (this.path && !this.path.isDone()) {
      const n = this.path.nextNode, time = m.world.gameTime();
      if (this.timeoutNode && this.timeoutNode[0] === n.x && this.timeoutNode[1] === n.y && this.timeoutNode[2] === n.z) this.timeoutTimer += time - this.lastTimeoutCheck;
      else {
        this.timeoutNode = [n.x, n.y, n.z];
        const dist = Math.hypot(pos[0] - (n.x + 0.5), pos[1] - n.y, pos[2] - (n.z + 0.5));
        this.timeoutLimit = m.speed > 0 ? (dist / m.speed) * 20 : 0;
      }
      if (this.timeoutLimit > 0 && this.timeoutTimer > this.timeoutLimit * 3) { this.resetTimeout(); this.stop(); }
      this.lastTimeoutCheck = time;
    }
  }
  private resetTimeout() { this.timeoutNode = null; this.timeoutTimer = 0; this.timeoutLimit = 0; this.stuck = false; }
  /** PathNavigation.isStableDestination */
  /** StriderPathNavigation.isStableDestination: lava will do */
  lavaStable = false;
  stableDestination(x: number, y: number, z: number): boolean { if (this.stableOverride) return this.stableOverride(x, y, z); const w = this.mob.world; if (this.lavaStable && w.blocks.name(w.getState(x, y, z)) === 'lava') return true; if (this.flying) return standOn(w.info, w.getState(x, y, z)); return this.water ? !(w.info.flags[w.getState(x, y, z)] & F.SOLID_RENDER) : (w.info.flags[w.getState(x, y - 1, z)] & F.SOLID_RENDER) !== 0; }
}

const WAIT = 0, MOVE_TO = 1, STRAFE = 2, JUMPING = 3;
export class MoveControl {
  protected wx = 0; protected wy = 0; protected wz = 0; protected speedMod = 0; protected op = WAIT; private strafeF = 0; private strafeR = 0;
  constructor(protected mob: Mob) {}
  /** where it wants to go, at what share of its speed; done with that */
  wanted(): [number, number, number] { return [this.wx, this.wy, this.wz]; }
  speedModifier(): number { return this.speedMod; }
  clearWanted() { this.op = WAIT; }
  rotlerpPublic(a: number, b: number, max: number): number { return this.rotlerp(a, b, max); }
  hasWanted(): boolean { return this.op === MOVE_TO; }
  setWanted(x: number, y: number, z: number, speed: number) { this.wx = x; this.wy = y; this.wz = z; this.speedMod = speed; if (this.op !== JUMPING) this.op = MOVE_TO; }
  /** MoveControl.strafe: sideways and back and forth at a quarter of the speed, facing where the mob looks */
  strafe(forwards: number, right: number) { this.op = STRAFE; this.strafeF = forwards; this.strafeR = right; this.speedMod = 0.25; }
  tick() {
    const m = this.mob, w = m.world, attr = m.speedAttr;
    if (this.op === STRAFE) {
      const speed = f(f(this.speedMod) * f(attr));
      let xa = this.strafeF, za = this.strafeR, dist = Math.sqrt(xa * xa + za * za);
      if (dist < 1) dist = 1;
      dist = speed / dist; xa *= dist; za *= dist;
      const sin = Math.sin((m.yRot * Math.PI) / 180), cos = Math.cos((m.yRot * Math.PI) / 180), dx = xa * cos - za * sin, dz = za * cos + xa * sin;
      // isWalkable: the step must lead onto walkable ground, else the mob goes straight ahead
      if (pathTypeAt(w, w.types, Math.floor(m.x + dx), Math.floor(m.y), Math.floor(m.z + dz)) !== PT.WALKABLE) { this.strafeF = 1; this.strafeR = 0; }
      m.setSpeed(speed); m.zza = this.strafeF; m.xxa = this.strafeR;
      this.op = WAIT;
    } else if (this.op === MOVE_TO) {
      this.op = WAIT;
      const xd = this.wx - m.x, zd = this.wz - m.z, yd = this.wy - m.y, dd = xd * xd + yd * yd + zd * zd;
      if (dd < 2.5000003e-7) { m.zza = 0; return; }
      // (26.4: not turned in the tick a command turned it, Mob.isLookControlActive)
      if (!m.lookOff) { const want = f(Math.atan2(zd, xd) * RAD) - 90; m.yRot = this.rotlerp(m.yRot, want, 90); }
      m.setSpeed(f(this.speedMod * attr));
      const bx = Math.floor(m.x), by = Math.floor(m.y), bz = Math.floor(m.z), s = w.getState(bx, by, bz), shape = w.info.shapes[w.info.collision[s]];
      let top = -1; for (let i = 0; i < shape.length; i += 6) top = Math.max(top, shape[i + 4]);
      const name = w.blocks.name(s), doorOrFence = name.endsWith('_door') || name.endsWith('_fence');
      if ((yd > m.maxUpStep() && xd * xd + zd * zd < Math.max(1, m.width)) || (shape.length > 0 && m.y < top + by && !doorOrFence)) { m.jumpNext = true; this.op = JUMPING; }
    } else if (this.op === JUMPING) {
      m.setSpeed(f(this.speedMod * attr));
      if (m.onGround || m.inWater || m.inLava) this.op = WAIT;
    } else m.zza = 0;
  }
  protected rotlerp(a: number, b: number, max: number): number {
    let d = wrapDegrees(b - a); if (d > max) d = max; if (d < -max) d = -max;
    let r = a + d; if (r < 0) r += 360; else if (r > 360) r -= 360;
    return r;
  }
}
/**
 * FlyingMoveControl (parrots): toward the wanted spot it turns (up to maxTurn degrees of pitch a tick), gravity off, at
 * its flying speed in the air and its walking speed on the ground; with nothing to do gravity comes back unless it hovers
 */
/** BlockState.entityCanStandOn: the top of the collision shape covers the whole face (worked out once per state) */
const standCache = new WeakMap<StateInfo, Int8Array>();
export function standOn(info: StateInfo, s: number): boolean {
  let c = standCache.get(info); if (!c) standCache.set(info, c = new Int8Array(info.count));
  if (c[s] === 0) {
    const boxes = info.shapes[info.collision[s]], cells = new Uint8Array(256);
    for (let i = 0; boxes && i + 5 < boxes.length; i += 6) {
      if (boxes[i + 4] < 1 - 1e-7) continue;
      for (let x = Math.max(0, Math.round(boxes[i] * 16)); x < Math.min(16, Math.round(boxes[i + 3] * 16)); x++) for (let z = Math.max(0, Math.round(boxes[i + 2] * 16)); z < Math.min(16, Math.round(boxes[i + 5] * 16)); z++) cells[x * 16 + z] = 1;
    }
    c[s] = cells.every((v) => v === 1) ? 1 : -1;
  }
  return c[s] === 1;
}
export class FlyingMoveControl extends MoveControl {
  constructor(mob: Mob, private maxTurn: number, private hovers: boolean) { super(mob); }
  tick() {
    const m = this.mob, f = Math.fround;
    if (this.op === MOVE_TO) {
      this.op = WAIT; m.noGravity = true;
      const xd = this.wx - m.x, yd = this.wy - m.y, zd = this.wz - m.z;
      if (xd * xd + yd * yd + zd * zd < f(2.5000003e-7)) { m.yya = 0; m.zza = 0; return; }
      m.yRot = this.rotlerp(m.yRot, f(f((Math.atan2(zd, xd) * 180) / Math.PI) - 90), 90);
      const speed = f(this.speedMod * (m.onGround ? m.speedAttr : m.flyingSpeedAttr));
      m.setSpeed(speed);
      const sd = Math.sqrt(xd * xd + zd * zd);
      if (Math.abs(yd) > f(1.0e-5) || Math.abs(sd) > f(1.0e-5)) { m.xRot = this.rotlerp(m.xRot, f(-((Math.atan2(yd, sd) * 180) / Math.PI)), this.maxTurn); m.yya = yd > 0 ? speed : -speed; }
    } else {
      if (!this.hovers) m.noGravity = false;
      m.yya = 0; m.zza = 0;
    }
  }
}

export class LookControl {
  protected wx = 0; protected wy = 0; protected wz = 0; protected yMax = 10; protected xMax = 40; protected cooldown = 0;
  constructor(protected mob: Mob) {}
  setLookAt(x: number, y: number, z: number, yMax = this.mob.headRotSpeed(), xMax = this.mob.maxHeadXRot()) { this.wx = x; this.wy = y; this.wz = z; this.yMax = yMax; this.xMax = xMax; this.cooldown = 2; }
  /** LookControl.getWantedX/Y/Z and isLookingAtTarget */
  get wantedX(): number { return this.wx; } get wantedY(): number { return this.wy; } get wantedZ(): number { return this.wz; }
  get lookingAtTarget(): boolean { return this.cooldown > 0; }
  private towards(from: number, to: number, max: number): number { return from + Math.min(Math.max(wrapDegrees(to - from), -max), max); }
  /** LookControl.resetXRotOnTick (not for a bee at its flower) */
  protected resetXRot(): boolean { return true; }
  tick() {
    const m = this.mob;
    if (this.resetXRot()) m.xRot = 0;
    if (this.cooldown > 0) {
      this.cooldown--;
      const xd = this.wx - m.x, yd = this.wy - m.eyeY, zd = this.wz - m.z, sd = Math.sqrt(xd * xd + zd * zd);
      if (Math.abs(zd) > 1.0e-5 || Math.abs(xd) > 1.0e-5) m.yHeadRot = this.towards(m.yHeadRot, f(Math.atan2(zd, xd) * RAD) - 90, this.yMax);
      if (Math.abs(yd) > 1.0e-5 || Math.abs(sd) > 1.0e-5) m.xRot = this.towards(m.xRot, f(-(Math.atan2(yd, sd) * RAD)), this.xMax);
    } else m.yHeadRot = this.towards(m.yHeadRot, m.yBodyRot, 10);
    if (!m.nav.isDone()) m.yHeadRot = rotateIfNecessary(m.yHeadRot, m.yBodyRot, m.maxHeadYRot());
  }
}

export class BodyRotationControl {
  private stable = 0; private lastHead = 0;
  constructor(private mob: Mob) {}
  tick() {
    const m = this.mob, xd = m.x - m.ox, zd = m.z - m.oz;
    if (xd * xd + zd * zd > 2.5000003e-7) {
      m.yBodyRot = m.yRot; m.yHeadRot = rotateIfNecessary(m.yHeadRot, m.yBodyRot, m.maxHeadYRot());
      this.lastHead = m.yHeadRot; this.stable = 0;
    } else if (Math.abs(m.yHeadRot - this.lastHead) > 15) {
      this.stable = 0; this.lastHead = m.yHeadRot;
      m.yBodyRot = rotateIfNecessary(m.yBodyRot, m.yHeadRot, m.maxHeadYRot());
    } else if (++this.stable > 10) {
      const frac = Math.min(Math.max((this.stable - 10) / 10, 0), 1);
      m.yBodyRot = rotateIfNecessary(m.yBodyRot, m.yHeadRot, m.maxHeadYRot() * (1 - frac));
    }
  }
}
