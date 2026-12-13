// Player movement: port of LocalPlayer.aiStep / LivingEntity.travel / Entity.move for the local player.
import type { Blocks } from '../shared/blocks';
import { StateInfo, F } from '../shared/stateinfo';
import { sinT, cosT } from '../gen/num';

import { limitPistonMovement } from '../game/pistonpush';
import { meetsSweep } from '../game/mobs/physics';
import { borderBoxes } from '../game/worldborder';
import { movesTouch, recordMove, finalMoves } from '../shared/fall';
export interface Level { getState(x: number, y: number, z: number): number; isLoaded(x: number, z: number): boolean; }
export interface Input { forward: boolean; backward: boolean; left: boolean; right: boolean; jump: boolean; shift: boolean; sprint: boolean; }
const f = Math.fround;
const DEG = f(Math.PI / 180);
const W = f(f(0.6) / 2); // half width as float
const POSE = { stand: { h: f(1.8), eye: f(1.62) }, crouch: { h: f(1.5), eye: f(1.27) }, swim: { h: f(0.6), eye: f(0.4) }, fly: { h: f(0.6), eye: f(0.4) }, spin: { h: f(0.6), eye: f(0.4) } };
const GRAVITY = 0.08, JUMP = f(0.42), STEP = f(0.6), WALK = f(0.1), FLY = f(0.05), SNEAK = 0.3;
const EPS = 1.0e-7;
type Box = [number, number, number, number, number, number];
export class Player {
  x = 0; y = 80; z = 0; ox = 0; oy = 80; oz = 0;
  vx = 0; vy = 0; vz = 0;
  yaw = 0; pitch = 0;
  onGround = false; horizontalCollision = false; minorCollision = false; verticalCollision = false;
  flying = false; mayFly = true; hungry = false; usingItem = false; sprinting = false; crouching = false; swimming = false; noClip = false;
  inWater = false; inLava = false; eyeInWater = false; eyeInLava = false; waterHeight = 0; lavaHeight = 0; waterVisionTime = 0;
  /** Player.updateIsUnderwater: whether the eyes were in water as the last tick left them (read at the start of the tick) */
  wasEyeInWater = false;
  /** the dimension's gameplay/fast_lava: lava pushes harder (LavaFluid.getFlowScale), set by the game */
  fastLava = false;
  pose: keyof typeof POSE = 'stand'; eyeHeight = POSE.stand.eye as number; eyeHeightO = POSE.stand.eye as number;
  fallDistance = 0; private jumpDelay = 0; private jumpTrigger = 0; private sprintTrigger = 0; private jumping = false;
  /** the movement input (LivingEntity.xxa and zza: left and forward), also what a mount reads from its rider */
  xxa = 0; zza = 0;
  private supportX = 0; private supportY = 0; private supportZ = 0; private hasSupport = false;
  private stuck: number[] | null = null;
  /** Entity.makeStuckInBlock: the next move goes at these fractions of the speed (cobwebs, berry bushes, powder snow) */
  makeStuck(sx: number, sy: number, sz: number) { this.fallDistance = 0; this.stuck = [sx, sy, sz]; }
  /** the powder_snow modifier of the movement speed (LivingEntity.tryAddFrost: ADD_VALUE, minus a twentieth at the most), set by the game */
  frost = 0;
  /** PowderSnowBlock.canEntityWalkOnPowderSnow: leather boots on (set by the game) */
  leatherBoots: () => boolean = () => false;
  private powderSnow = -1;
  /** Entity.wasInPowderSnow: the player was in powder snow at the end of the last tick (set by the game) */
  wasInPowderSnow = false;
  fovMod = 1; fovModO = 1; bob = 0; bobO = 0; walkDist = 0; walkDistO = 0;
  private moveDist = 0; private nextStep = 1; private insideStep: Uint8Array;
  /** called with the block state whose step sound should play, or -1 for a swim sound */
  /** a step (the block that sounds, -1 for a stroke in water) and the block that holds the player up */
  onStep: ((state: number, support: number) => void) | null = null;
  /** the player touched the ground after falling this far, onto this block state (Entity.checkFallDamage), with the shift key down or not */
  onLand: ((fallDistance: number, state: number, shift: boolean) => void) | null = null;
  /** Entity.doWaterSplashEffect: the player went into water (not on its first tick) */
  onSplash: ((surface: number) => void) | null = null;
  /** Entity.restituteMovementAfterCollisions: a bounce off the block (effect) with the block under the player at (x, y, z) */
  onBounce: ((effect: number, x: number, y: number, z: number) => void) | null = null;
  /** Entity.firstTick: no splash on the tick the player comes into the world */
  firstTick = true; private wasTouchingWater = false;
  private fallResetting: Uint8Array;
  /**
   * ServerPlayer.isFallDamageResettingPortal (26.4): an end portal, an end gateway, or a nether portal when its default delay
   * is 0 ends the player's fall as soon as the player meets it (fallDamageResettingHack and onInsideBlock); set by the game
   */
  portalEndsFall: (s: number) => boolean = () => false;
  /**
   * Entity.movementThisTick: each move of the tick as from, to and the movement asked for (which orders the axes that
   * checkInsideBlocks steps along), nine numbers a move
   */
  private moves: number[] = [];
  private noBounce: Uint8Array;
  onJump: (() => void) | null = null;
  /** the movement keys as they were read in the last tick (KeyboardInput.keyPresses) */
  keys: Input = { forward: false, backward: false, left: false, right: false, jump: false, shift: false, sprint: false };
  /** Options.sprintWindow: ticks in which a second tap forward starts a sprint; Options.autoJump */
  sprintWindow = 7; autoJump = false; private autoJumpTime = 0;
  /** Abilities.flyingSpeed (a spectator changes it with the wheel) */
  flySpeed = FLY as number;
  /** spectators fly through everything and never land */
  spectator = false;
  /** the item being used lets the player keep sprinting (UseEffects.canSprint) and slows by this factor */
  useCanSprint = false; useSpeed = 0.2;
  /** ticks a bow has been drawn for (-1: none), for the field of view */
  bowTicks = -1;
  /** Player.isScoping in the first person view (set by the game) */
  scoping: () => boolean = () => false;
  /** Options.fovEffectScale (set by the game) */
  fovEffectScale: () => number = () => 1;
  /** LivingEntity.isFallFlying (gliding on an elytra) and fallFlyTicks */
  fallFlying = false; fallFlyTicks = 0;
  /** LivingEntity.autoSpinAttackTicks: a riptide spin in progress (Pose.SPIN_ATTACK) */
  spinTicks = 0;
  /** a glider on the chest that its next damage will not break (LivingEntity.canGlideUsing), set by the game */
  canGlideWith: () => boolean = () => false;
  /** LivingEntity.updateFallFlying: the elytra wears every second of gliding; handleFallFlyingCollisions: the damage of hitting a wall */
  onGlideWear: (() => void) | null = null; onFlyIntoWall: ((damage: number) => void) | null = null;
  /** LivingEntity.updateFallFlying: GameEvent.ELYTRA_GLIDE every ten ticks of a glide */
  onGlide: (() => void) | null = null;
  /** the vehicle check of LivingEntity.canGlide (the game knows what the player rides) */
  riding: () => boolean = () => false;
  private climbable: Uint8Array; private glideThrough: Uint8Array; private trapdoors: Uint8Array; private fences: Uint8Array; private boxes: number[] = [];
  private waterId: number; private bubble: number;

  constructor(private level: Level, private blocks: Blocks, private info: StateInfo, tags: Record<string, string[]>) {
    this.climbable = blocks.stateSet(tags['minecraft:climbable'] ?? []);
    this.glideThrough = blocks.stateSet(tags['minecraft:can_glide_through'] ?? []); this.trapdoors = blocks.stateSet(tags['minecraft:trapdoors'] ?? []);
    const fence = blocks.stateSet([...(tags['minecraft:fences'] ?? []), ...(tags['minecraft:walls'] ?? []), ...(tags['minecraft:fence_gates'] ?? [])]);
    this.fences = fence;
    this.insideStep = blocks.stateSet(tags['minecraft:inside_step_sound_blocks'] ?? []);
    this.noBounce = blocks.stateSet(tags['minecraft:suppresses_bounce'] ?? []);
    this.fallResetting = blocks.stateSet(tags['minecraft:fall_damage_resetting'] ?? []);
    this.waterId = blocks.block('water'); this.bubble = blocks.has('bubble_column') ? blocks.block('bubble_column') : -1;
    this.powderSnow = blocks.has('powder_snow') ? blocks.id('powder_snow') : -1;
  }
  // ---------------- riding (a minecart)
  readonly isPlayer = true;
  /** the cart the player sits in (Entity.getVehicle); the feet hang 0.6 below the seat (Player.DEFAULT_VEHICLE_ATTACHMENT) */
  vehicle: unknown | null = null;
  /** (the attachment grows with the scale: EntityAttachments.scale) */
  get ridingOffset(): number { return this.scale === 1 ? 0.6 : 0.6 * this.scale; }
  get yRot(): number { return this.yaw; }
  set yRot(v: number) { this.yaw = v; }
  /**
   * LivingEntity.getScale: the scale attribute, read at the start of each tick (refreshDimensions); the box, the eyes and
   * the model grow with it (EntityDimensions.scale)
   */
  scale = 1;
  refreshScale() { this.scale = f(this.attribute('scale', 1)); }
  /** EntityDimensions.scale of a pose: its height and eyes */
  poseHeight(p: keyof typeof POSE): number { return this.scale === 1 ? POSE[p].h : f(POSE[p].h * this.scale); }
  poseEye(p: keyof typeof POSE): number { return this.scale === 1 ? POSE[p].eye : f(POSE[p].eye * this.scale); }
  /** EntityDimensions.width, and the half of it the box spreads to each side */
  get width(): number { return this.scale === 1 ? f(0.6) : f(f(0.6) * this.scale); }
  private get halfW(): number { return this.scale === 1 ? W : f(this.width / 2); }
  /** Entity.boardingCooldown: just off a vehicle, three seconds before getting into another */
  boardingCooldown = 0;
  /** the part of the last tick's turn of the vehicle that the view has yet to make (the camera spreads it over the tick) */
  turnO = 0;
  /** ServerPlayer.getLastClientMoveIntent: where the keys point, turned by the view */
  moveIntent(): [number, number] {
    const k = this.keys, left = k.left === k.right ? 0 : k.left ? 1 : -1, forward = k.forward === k.backward ? 0 : k.forward ? 1 : -1;
    const l = left * left + forward * forward; if (l < 1.0e-7) return [0, 0];
    const n = l > 1 ? Math.sqrt(l) : 1, mx = left / n, mz = forward / n, sin = Math.sin(this.yaw * DEG), cos = Math.cos(this.yaw * DEG);
    return [mx * cos - mz * sin, mz * cos + mx * sin];
  }
  /** Entity.startRiding: seated, standing height, nothing of the walk left */
  rideStart() { this.sprinting = false; this.crouching = false; this.swimming = false; this.flying = false; this.pose = 'stand'; this.fallDistance = 0; this.vx = this.vy = this.vz = 0; }
  /** the tick of a passenger: the vehicle moves it (Entity.rideTick); what the camera interpolates is kept in step */
  rideTick(inp?: Input, mountSprints = false) {
    if (this.boardingCooldown > 0) this.boardingCooldown--;
    this.ox = this.x; this.oy = this.y; this.oz = this.z; this.eyeHeightO = this.eyeHeight; this.fovModO = this.fovMod; this.bobO = this.bob; this.walkDistO = this.walkDist;
    if (inp) this.keys = { ...inp };
    this.refreshScale(); this.pose = 'stand'; this.eyeHeight += (this.poseEye('stand') - this.eyeHeight) * 0.5;
    const wasSprinting = this.sprinting;
    this.onGround = false; this.fallDistance = 0; this.sprinting = false; this.crouching = false; this.swimming = false; this.moves.length = 0;
    // LocalPlayer.aiStep: on a mount that can sprint (a camel) the sprint key starts a sprint that lasts while going forwards
    if (mountSprints && this.keys.forward && !this.keys.backward && (wasSprinting || this.keys.sprint)) this.sprinting = true;
    this.fovMod += ((this.scoping() ? 0.1 : 1) - this.fovMod) * 0.5;
    // AbstractClientPlayer.aiStep then rideTick: the bob eases off as ever (nothing under the feet), then is reset (resetBob)
    this.bobO = f(this.bob * f(0.6)); this.bob = 0;
    this.wasEyeInWater = this.eyeInWater; this.updateFluids();
    this.firstTick = false;
  }
  setPos(x: number, y: number, z: number) { this.x = this.ox = x; this.y = this.oy = y; this.z = this.oz = z; this.vx = this.vy = this.vz = 0; }
  get height() { return this.poseHeight(this.pose); }
  box(x = this.x, y = this.y, z = this.z, h: number = this.height): Box { const w = this.halfW; return [x - w, y, z - w, x + w, y + h, z + w]; }
  eyeY(partial: number) { return this.oy + (this.y - this.oy) * partial + this.eyeHeightO + (this.eyeHeight - this.eyeHeightO) * partial; }
  look(): [number, number, number] { const yr = this.yaw * DEG, pr = this.pitch * DEG, c = Math.cos(pr); return [-Math.sin(yr) * c, -Math.sin(pr), Math.cos(yr) * c]; }

  // ---------------- collision
  /** collect collision boxes of blocks intersecting the given region (expanded by one block) */
  private collect(b: Box) {
    const out = this.boxes; out.length = 0;
    const info = this.info, lvl = this.level;
    const x0 = Math.floor(b[0] - EPS) - 1, x1 = Math.floor(b[3] + EPS) + 1, y0 = Math.floor(b[1] - EPS) - 1, y1 = Math.floor(b[4] + EPS) + 1, z0 = Math.floor(b[2] - EPS) - 1, z1 = Math.floor(b[5] + EPS) + 1;
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) {
      const s = lvl.getState(x, y, z); if (s === 0) continue;
      const sh = info.collision[s];
      if (sh === 0) {
        if (info.moving[s] && info.movingBoxes) info.movingBoxes(x, y, z, out, info.noClip);
        // PowderSnowBlock.getCollisionShape: a fall from high enough lands on it, leather boots walk on top unless sneaking
        else if (s === this.powderSnow) {
          if (this.fallDistance > 2.5) out.push(x, y, z, x + 1, y + 0.8999999761581421, z + 1);
          else if (this.leatherBoots() && this.y > y + 1 - 9.999999747378752e-6 && !this.keys.shift) out.push(x, y, z, x + 1, y + 1, z + 1);
        }
        continue;
      }
      const a = info.shapes[sh];
      let ox = 0, oz = 0;
      if (info.flags[s] & F.OFFSET) { const o = info.offset(this.blocks.name(s), x, z); ox = o[0]; oz = o[2]; }
      for (let i = 0; i < a.length; i += 6) out.push(x + a[i] + ox, y + a[i + 1], z + a[i + 2] + oz, x + a[i + 3] + ox, y + a[i + 4], z + a[i + 5] + oz);
    }
    // Level.getEntityCollisions: shulkers are solid (and what is solid only to some, like a happy ghast, knows it is the player)
    info.entityBoxes?.(b, out, 'player', this.y);
  }
  private static axisCollide(axis: number, b: Box, boxes: number[], d: number): number {
    if (Math.abs(d) < EPS) return 0;
    const a1 = (axis + 1) % 3, a2 = (axis + 2) % 3;
    for (let i = 0; i < boxes.length; i += 6) {
      if (b[3 + a1] - EPS > boxes[i + a1] && b[a1] + EPS < boxes[i + 3 + a1] && b[3 + a2] - EPS > boxes[i + a2] && b[a2] + EPS < boxes[i + 3 + a2]) {
        if (d > 0) { const nd = boxes[i + axis] - b[3 + axis]; if (nd >= -EPS) d = Math.min(d, nd); }
        else { const nd = boxes[i + 3 + axis] - b[axis]; if (nd <= EPS) d = Math.max(d, nd); }
      }
    }
    return Math.abs(d) < EPS ? 0 : d;
  }
  private static collideWithShapes(mx: number, my: number, mz: number, b: Box, boxes: number[]): [number, number, number] {
    if (!boxes.length || !meetsSweep(b, mx, my, mz, boxes)) return [mx, my, mz];
    const bb: Box = [b[0], b[1], b[2], b[3], b[4], b[5]], res: [number, number, number] = [0, 0, 0], mv = [mx, my, mz];
    const order = Math.abs(mx) < Math.abs(mz) ? [1, 2, 0] : [1, 0, 2];
    for (const ax of order) {
      if (mv[ax] === 0) continue;
      const d = Player.axisCollide(ax, bb, boxes, mv[ax]);
      res[ax] = d; bb[ax] += d; bb[ax + 3] += d;
    }
    return res;
  }
  private noCollision(b: Box): boolean {
    this.collect(b);
    const bx = this.boxes;
    for (let i = 0; i < bx.length; i += 6) if (b[0] < bx[i + 3] && b[3] > bx[i] && b[1] < bx[i + 4] && b[4] > bx[i + 1] && b[2] < bx[i + 5] && b[5] > bx[i + 2]) return false;
    return true;
  }
  private collide(mx: number, my: number, mz: number): [number, number, number] {
    const aabb = this.box();
    const sweep = (b: Box, dx: number, dy: number, dz: number): Box => [Math.min(b[0], b[0] + dx), Math.min(b[1], b[1] + dy), Math.min(b[2], b[2] + dz), Math.max(b[3], b[3] + dx), Math.max(b[4], b[4] + dy), Math.max(b[5], b[5] + dz)];
    let step: [number, number, number] = [mx, my, mz];
    // (Entity.collectCollidersIgnoringWorldBorder: the world border's wall too, when it is near)
    if (mx * mx + my * my + mz * mz !== 0) { const region = sweep(aabb, mx, my, mz); this.collect(region); borderBoxes(aabb, region, this.boxes); step = Player.collideWithShapes(mx, my, mz, aabb, this.boxes); }
    const xc = mx !== step[0], yc = my !== step[1], zc = mz !== step[2], groundAfter = yc && my < 0, STEP = this.stepHeight();
    if (STEP > 0 && (groundAfter || this.onGround) && (xc || zc)) {
      const g: Box = groundAfter ? [aabb[0], aabb[1] + step[1], aabb[2], aabb[3], aabb[4] + step[1], aabb[5]] : aabb;
      let sb = sweep(g, mx, STEP, mz);
      if (!groundAfter) sb = sweep(sb, 0, -f(1.0e-5), 0);
      this.collect(sb); borderBoxes(aabb, sb, this.boxes);
      const boxes = this.boxes.slice();
      // candidate step heights: distinct collider y coordinates above the box bottom
      const skip = f(step[1]), cands = new Set<number>();
      for (let i = 0; i < boxes.length; i += 6) {
        // only shapes intersecting the step box count as colliders
        if (!(sb[0] < boxes[i + 3] && sb[3] > boxes[i] && sb[1] < boxes[i + 4] && sb[4] > boxes[i + 1] && sb[2] < boxes[i + 5] && sb[5] > boxes[i + 2])) continue;
        for (const cy of [boxes[i + 1], boxes[i + 4]]) { const rel = f(cy - g[1]); if (rel < 0 || rel === skip) continue; if (rel > STEP) continue; cands.add(rel); }
      }
      const sorted = [...cands].sort((a, b) => a - b);
      for (const h of sorted) {
        const s2 = Player.collideWithShapes(mx, h, mz, g, boxes);
        if (s2[0] * s2[0] + s2[2] * s2[2] > step[0] * step[0] + step[2] * step[2]) { const dist = aabb[1] - g[1]; return [s2[0], s2[1] - dist, s2[2]]; }
      }
    }
    return step;
  }
  pistonDeltas?: number[]; pistonTime?: number;
  /** Entity.move(MoverType.PISTON): a block on its way with a piston shoves the player along one axis */
  pistonMove(axis: number, amount: number, gameTime: number) {
    amount = limitPistonMovement(this, axis, amount, gameTime); if (amount === 0) return;
    const mv: [number, number, number] = [0, 0, 0]; mv[axis] = amount;
    const m = this.collide(mv[0], mv[1], mv[2]);
    const fx = this.x, fy = this.y, fz = this.z;
    this.x += m[0]; this.y += m[1]; this.z += m[2];
    const vertical = m[1] !== mv[1];
    this.onGround = vertical && mv[1] < 0;
    if (axis === 0 && m[0] !== mv[0]) this.vx = 0;
    if (axis === 2 && m[2] !== mv[2]) this.vz = 0;
    if (vertical) this.vy = 0;
    // PistonMovingBlockEntity.moveCollidedEntities: Entity.applyEffectsFromBlocks(previousPos, position) at once (the fall
    // of the push counts now, and a push onto the ground is a landing)
    this.applyFall(false, [fx, fy, fz, this.x, this.y, this.z, NaN, NaN, NaN]);
  }
  setVel(axis: number, v: number) { if (axis === 0) this.vx = v; else if (axis === 1) this.vy = v; else this.vz = v; }
  /** Entity.move(MoverType.SELF) from outside the tick (a riptide lifting the player off the ground) */
  moveSelf(dx: number, dy: number, dz: number) { this.move(dx, dy, dz, false); }
  /** Entity.move(MoverType.SHULKER): a shulker's lid shoves the player, as far as the blocks let it */
  moveBy(dx: number, dy: number, dz: number) {
    const m = this.collide(dx, dy, dz);
    this.recordMove(this.x, this.y, this.z, this.x + m[0], this.y + m[1], this.z + m[2], dx, dy, dz);
    this.x += m[0]; this.y += m[1]; this.z += m[2];
    if (m[1] !== dy) { this.onGround = dy < 0; this.vy = 0; }
    this.walkDist = f(this.walkDist + f(f(Math.sqrt(f(f(f(m[0]) * f(m[0])) + f(f(m[2]) * f(m[2]))))) * f(0.6)));
  }
  private canFallAtLeast(dx: number, dz: number, h: number): boolean {
    const b = this.box();
    return this.noCollision([b[0] + EPS + dx, b[1] - h - EPS, b[2] + EPS + dz, b[3] - EPS + dx, b[1], b[5] - EPS + dz]);
  }
  private backOffFromEdge(dx: number, dy: number, dz: number, shift: boolean): [number, number, number] {
    if (this.flying || dy > 0 || !shift) return [dx, dy, dz];
    const STEP = this.stepHeight();
    const above = this.onGround || (this.fallDistance < STEP && !this.canFallAtLeast(0, 0, STEP - this.fallDistance));
    if (!above) return [dx, dy, dz];
    const sx = Math.sign(dx) * 0.05, sz = Math.sign(dz) * 0.05;
    while (dx !== 0 && this.canFallAtLeast(dx, 0, STEP)) { if (Math.abs(dx) <= 0.05) { dx = 0; break; } dx -= sx; }
    while (dz !== 0 && this.canFallAtLeast(0, dz, STEP)) { if (Math.abs(dz) <= 0.05) { dz = 0; break; } dz -= sz; }
    while (dx !== 0 && dz !== 0 && this.canFallAtLeast(dx, dz, STEP)) {
      if (Math.abs(dx) <= 0.05) dx = 0; else dx -= sx;
      if (Math.abs(dz) <= 0.05) dz = 0; else dz -= sz;
    }
    return [dx, dy, dz];
  }
  /** Level.findSupportingBlock: closest colliding block under the box (of equally close ones the greatest, BlockPos.compareTo) */
  private findSupport() {
    const b = this.box(), q: Box = [b[0], b[1] - 1.0e-6, b[2], b[3], b[1], b[5]];
    const info = this.info; let best = Infinity; this.hasSupport = false;
    for (let x = Math.floor(q[0] - EPS) - 1; x <= Math.floor(q[3] + EPS) + 1; x++) for (let y = Math.floor(q[1] - EPS) - 1; y <= Math.floor(q[4] + EPS) + 1; y++) for (let z = Math.floor(q[2] - EPS) - 1; z <= Math.floor(q[5] + EPS) + 1; z++) {
      const s = this.level.getState(x, y, z); if (s === 0) continue;
      const a = info.shapes[info.collision[s]]; let hit = false;
      for (let i = 0; i < a.length && !hit; i += 6) hit = q[0] < x + a[i + 3] && q[3] > x + a[i] && q[1] < y + a[i + 4] && q[4] > y + a[i + 1] && q[2] < z + a[i + 5] && q[5] > z + a[i + 2];
      if (!hit) continue;
      const dx = x + 0.5 - this.x, dy = y + 0.5 - this.y, dz = z + 0.5 - this.z, d = dx * dx + dy * dy + dz * dz;
      if (d < best || (d === best && (y > this.supportY || (y === this.supportY && (z > this.supportZ || (z === this.supportZ && x > this.supportX)))))) { best = d; this.supportX = x; this.supportY = y; this.supportZ = z; this.hasSupport = true; }
    }
  }
  private onPos(offset: number): [number, number, number] {
    if (this.hasSupport) {
      if (!(offset > 1.0e-5)) return [this.supportX, this.supportY, this.supportZ];
      const s = this.level.getState(this.supportX, this.supportY, this.supportZ);
      if (this.fences[s]) return [this.supportX, this.supportY, this.supportZ];
      return [this.supportX, Math.floor(this.y - offset), this.supportZ];
    }
    return [Math.floor(this.x), Math.floor(this.y - offset), Math.floor(this.z)];
  }
  private blockData(x: number, y: number, z: number) { return this.info.blockData.get(this.blocks.name(this.level.getState(x, y, z)))!; }
  /** LivingEntity.getBlockSpeedFactor: the block's slowing, which movement efficiency (soul speed on soul sand) takes away */
  private speedFactor(): number {
    const s = this.level.getState(Math.floor(this.x), Math.floor(this.y), Math.floor(this.z)), b = this.blocks.stateBlock[s];
    let here = this.info.blockData.get(this.blocks.names[b])!.speed;
    if (here === 1 && !(b === this.waterId || b === this.bubble)) { const p = this.onPos(0.500001); here = this.blockData(p[0], p[1], p[2]).speed; }
    const eff = f(this.attribute('movement_efficiency', 0));
    return eff === 0 ? here : f(here + eff * (1 - here));
  }
  private jumpFactor(): number {
    const here = this.blockData(Math.floor(this.x), Math.floor(this.y), Math.floor(this.z)).jump;
    if (here === 1) { const p = this.onPos(0.500001); return this.blockData(p[0], p[1], p[2]).jump; }
    return here;
  }
  /** LivingEntity.lastClimbablePos: the climbable block the player was last in, until they land (a fall's death message names it) */
  lastClimbable: number[] | null = null;
  /**
   * LivingEntity.onClimbable: the block the player is in climbs (not for a spectator, nor what a glide passes through), or
   * is an open trapdoor over a ladder facing the same way
   */
  onClimbable(): boolean {
    if (this.spectator) return false;
    const x = Math.floor(this.x), y = Math.floor(this.y), z = Math.floor(this.z), s = this.level.getState(x, y, z);
    if (this.fallFlying && this.glideThrough[s] === 1) return false;
    if (this.climbable[s] === 1 || (this.trapdoors[s] === 1 && this.trapdoorLadder(x, y, z, s))) { this.lastClimbable = [x, y, z]; return true; }
    return false;
  }
  /** LivingEntity.trapdoorUsableAsLadder */
  private trapdoorLadder(x: number, y: number, z: number, s: number): boolean {
    if (this.blocks.get(s, 'open') !== 'true') return false;
    const below = this.level.getState(x, y - 1, z);
    return this.blocks.is(below, 'ladder') && this.blocks.get(below, 'facing') === this.blocks.get(s, 'facing');
  }

  /** LocalPlayer.move: what the move took the player across adds to the distance walked (ClientAvatarState.addWalkDistance) */
  private move(dx: number, dy: number, dz: number, shift: boolean) {
    const x0 = this.x, z0 = this.z;
    this.moveBody(dx, dy, dz, shift);
    const mx = f(this.x - x0), mz = f(this.z - z0);
    this.walkDist = f(this.walkDist + f(f(Math.sqrt(f(f(mx * mx) + f(mz * mz)))) * f(0.6)));
  }
  private moveBody(dx: number, dy: number, dz: number, shift: boolean) {
    if (this.noClip) { this.x += dx; this.y += dy; this.z += dz; this.horizontalCollision = this.verticalCollision = this.minorCollision = false; this.onGround = false; this.hasSupport = false; return; }
    const px = this.x, pz = this.z;
    if (this.stuck) { dx *= this.stuck[0]; dy *= this.stuck[1]; dz *= this.stuck[2]; this.stuck = null; this.vx = this.vy = this.vz = 0; }
    [dx, dy, dz] = this.backOffFromEdge(dx, dy, dz, shift);
    const m = this.collide(dx, dy, dz), len = m[0] * m[0] + m[1] * m[1] + m[2] * m[2];
    if (len > 1.0e-7 || dx * dx + dy * dy + dz * dz - len < 1.0e-7) { this.recordMove(this.x, this.y, this.z, this.x + m[0], this.y + m[1], this.z + m[2], dx, dy, dz); this.x += m[0]; this.y += m[1]; this.z += m[2]; }
    const xc = Math.abs(dx - m[0]) >= 1.0e-5, zc = Math.abs(dz - m[2]) >= 1.0e-5;
    this.horizontalCollision = xc || zc;
    this.verticalCollision = dy !== m[1];
    const below = this.verticalCollision && dy < 0;
    this.onGround = below;
    if (below) this.findSupport(); else this.hasSupport = false;
    if (this.horizontalCollision) {
      // LocalPlayer.isHorizontalCollisionMinor
      const yr = this.yaw * DEG, s = sinT(yr), c = cosT(yr), gx = this.xxa * c - this.zza * s, gz = this.zza * c + this.xxa * s, al = gx * gx + gz * gz, ml = m[0] * m[0] + m[2] * m[2];
      this.minorCollision = !(al < 1.0e-5 || ml < 1.0e-5) && Math.acos((gx * m[0] + gz * m[2]) / Math.sqrt(al * ml)) < 0.13962634;
    } else this.minorCollision = false;
    // (26.4: the fall is counted with the effects of the blocks, at the end of the tick: applyFall)
    if (xc) this.vx = 0; if (zc) this.vz = 0;
    if (this.verticalCollision) {
      // Entity.restituteMovementAfterCollisions: a slime block, a bed or a shelf mushroom throws a fall back up by its
      // restitution, allowing for the gravity and drag of the part of the tick left after the landing; not with the shift key
      // down, not off honey, and not a fall slower than a tick's gravity
      const p = this.onPos(0.2), st = this.level.getState(p[0], p[1], p[2]);
      const grav = this.vy <= 0 && this.effect('slow_falling') >= 0 ? Math.min(this.gravity(), 0.01) : this.gravity();
      const rest = below && -this.vy > grav && !shift && !this.noBounce[st] ? this.info.bounceRestitution(this.blocks.name(st)) : 0;
      if (rest > 0) {
        const part = m[1] / this.vy, q = this.onPos(0.500001);
        this.vy = (part * grav - this.vy) * (1 + part * (f(0.98) - 1)) * rest;
        this.onBounce?.(st, q[0], q[1], q[2]);
      } else this.vy = 0;
    }
    // Entity.applyMovementEmissionAndPlaySound (flying and sneaking players are silent)
    if (!this.flying && !(this.onGround && shift)) {
      const on = this.onPos(1.0e-5), onState = this.level.getState(on[0], on[1], on[2]), climbing = this.climbable[onState] === 1;
      this.moveDist += (climbing ? Math.hypot(m[0], m[1], m[2]) : Math.hypot(m[0], m[2])) * 0.6;
      if (this.moveDist > this.nextStep && onState !== 0) {
        if ((this.onGround || climbing) && !this.swimming) {
          const e = this.onPos(0.2); let st = this.level.getState(e[0], e[1], e[2]); const above = this.level.getState(e[0], e[1] + 1, e[2]);
          if (this.insideStep[above]) st = above;
          if (st !== 0) this.onStep?.(st, onState);
          this.nextStep = Math.trunc(this.moveDist) + 1;
        } else if (this.inWater) { this.nextStep = Math.trunc(this.moveDist) + 1; this.onStep?.(-1, onState); }
      }
    }
    // Player.getBlockSpeedFactor: nothing slows a flying or gliding player
    const sf = this.flying || this.fallFlying ? 1 : this.speedFactor(); this.vx *= sf; this.vz *= sf;
    // LocalPlayer.move
    this.updateAutoJump(f(this.x - px), f(this.z - pz));
  }
  /** LocalPlayer.updateAutoJump: an obstacle of up to 1.2 blocks straight ahead makes the player jump */
  private updateAutoJump(xa: number, za: number) {
    if (!(this.autoJump && this.autoJumpTime <= 0 && this.onGround && !this.keys.shift && (this.keys.forward !== this.keys.backward || this.keys.left !== this.keys.right) && this.jumpFactor() >= 1)) return;
    let mx = xa, mz = za, distSq = f(mx * mx + mz * mz); const speed = f(this.speed());
    if (distSq <= f(0.001)) {
      let ix = (this.keys.left ? 1 : 0) - (this.keys.right ? 1 : 0), iz = (this.keys.forward ? 1 : 0) - (this.keys.backward ? 1 : 0); const il = Math.hypot(ix, iz) || 1; ix = (speed * ix) / il; iz = (speed * iz) / il;
      const sn = sinT(f(this.yaw * DEG)), cs = cosT(f(this.yaw * DEG));
      mx = ix * cs - iz * sn; mz = iz * cs + ix * sn; distSq = f(mx * mx + mz * mz);
      if (distSq <= f(0.001)) return;
    }
    const inv = f(1 / Math.sqrt(distSq)), dx = mx * inv, dz = mz * inv, look = this.look();
    if (f(look[0] * dx + look[2] * dz) < f(-0.15)) return;
    const info = this.info, lvl = this.level, empty = (x: number, y: number, z: number) => info.collision[lvl.getState(x, y, z)] === 0;
    const cx = Math.floor(this.x), cz = Math.floor(this.z); let cy = Math.floor(this.y + this.height);
    if (!empty(cx, cy, cz)) return; cy++;
    if (!empty(cx, cy, cz)) return;
    const jumpHeight = f(1.2), ahead = Math.max(f(speed * 7), f(1 / inv));
    const ex = this.x + xa + dx * ahead, ez = this.z + za + dz * ahead, w = this.halfW * 2, h = this.height;
    const test: Box = [Math.min(this.x, ex) - w, this.y, Math.min(this.z, ez) - w, Math.max(this.x, ex) + w, this.y + h, Math.max(this.z, ez) + w];
    const by = this.y + f(0.51), rx = -dz * (w * 0.5), rz = dx * (w * 0.5);
    // the two feelers: lines at knee height along the move, half a width to each side
    const segs: Box[] = [[this.x - rx, by, this.z - rz, ex - rx, by, ez - rz], [this.x + rx, by, this.z + rz, ex + rx, by, ez + rz]].map((q) => [Math.min(q[0], q[3]), q[1], Math.min(q[2], q[5]), Math.max(q[0], q[3]), q[4], Math.max(q[2], q[5])] as Box);
    this.collect(test); const bx = this.boxes.slice();
    let obstacle = -Infinity;
    for (let i = 0; i < bx.length; i += 6) {
      if (!(test[0] < bx[i + 3] && test[3] > bx[i] && test[1] < bx[i + 4] && test[4] > bx[i + 1] && test[2] < bx[i + 5] && test[5] > bx[i + 2])) continue;
      if (!segs.some((q) => bx[i] < q[3] && bx[i + 3] > q[0] && bx[i + 1] < q[4] && bx[i + 4] > q[1] && bx[i + 2] < q[5] && bx[i + 5] > q[2])) continue;
      obstacle = f(bx[i + 4]);
      const ox = Math.floor((bx[i] + bx[i + 3]) / 2), oy = Math.floor((bx[i + 1] + bx[i + 4]) / 2), oz = Math.floor((bx[i + 2] + bx[i + 5]) / 2);
      for (let steps = 1; steps < jumpHeight; steps++) {
        const st = lvl.getState(ox, oy + steps, oz), sh = info.shapes[info.collision[st]];
        if (sh.length) { let top = 0; for (let k = 0; k < sh.length; k += 6) top = Math.max(top, sh[k + 4]); obstacle = f(top + oy + steps); if (obstacle - this.y > jumpHeight) return; }
        if (steps > 1) { cy++; if (!empty(cx, cy, cz)) return; }
      }
      break;
    }
    if (obstacle === -Infinity) return;
    const yd = f(obstacle - this.y);
    if (!(yd <= 0.5) && !(yd > jumpHeight)) this.autoJumpTime = 1;
  }
  private moveRelative(speed: number, sx: number, sy: number, sz: number) {
    const l = sx * sx + sy * sy + sz * sz; if (l < 1.0e-7) return;
    if (l > 1) { const n = Math.sqrt(l); sx /= n; sy /= n; sz /= n; }
    sx *= speed; sy *= speed; sz *= speed;
    const s = sinT(f(this.yaw * DEG)), c = cosT(f(this.yaw * DEG));
    this.vx += sx * c - sz * s; this.vy += sy; this.vz += sz * c + sx * s;
  }

  private recordMove(fx: number, fy: number, fz: number, tx: number, ty: number, tz: number, wx: number, wy: number, wz: number) { recordMove(this.moves, fx, fy, fz, tx, ty, tz, wx, wy, wz); }
  /**
   * Entity.applyEffectsFromBlocks, the part about falls (26.4): along each move of the tick (an axis at a time, the order set
   * by the movement asked for, as checkInsideBlocks steps), feet that pass through a block of fall_damage_resetting end
   * the fall, and fluid touched on the way counts (EntityFluidInteraction.visitedFluidDuringMovement); then the tick's
   * fall is added (updateFallDistanceAndCheckFallDamage), a fluid scales it (water touched or around ends it, lava around
   * halves it: getFallDistanceMultiplier), and on the ground the player lands (Entity and LivingEntity.checkFallDamage).
   * With no moves recorded the tick's whole change of position is the move
   */
  applyFall(shift: boolean, moves?: number[]) {
    // (Entity.isAffectedByBlocks: not what passes through blocks)
    if (this.noClip) { if (!moves) this.moves.length = 0; return; }
    const list = moves ?? finalMoves(this.moves, this.ox, this.oy, this.oz, this.x, this.y, this.z);
    const r = movesTouch(list, (x, y, z) => this.box(x, y, z), (x, y, z) => this.level.getState(x, y, z), this.info.fluid, (x, y, z) => this.fluidHeightAt(x, y, z, 1), (st) => this.fallResetting[st] === 1, () => { this.fallDistance = 0; }, this.portalEndsFall);
    const touchedWater = r.water, dy = r.dy;
    if (!moves) this.moves.length = 0;
    if (dy < 0) this.fallDistance -= dy;
    const mult = touchedWater || this.waterHeight > 0 ? 0 : this.lavaHeight > 0 ? 0.5 : 1;
    this.fallDistance *= mult;
    if (this.onGround) {
      if (this.fallDistance > 0 && this.onLand) this.onLand(this.fallDistance, this.level.getState(Math.floor(this.x), Math.floor(this.y - 0.2), Math.floor(this.z)), shift);
      this.fallDistance = 0; this.lastClimbable = null;
    }
  }
  // ---------------- fluids
  fluidHeightAt(x: number, y: number, z: number, kind: number): number {
    const s = this.level.getState(x, y, z), fl = this.info.fluid[s];
    if ((fl & 3) !== kind) return 0;
    const above = this.info.fluid[this.level.getState(x, y + 1, z)];
    return (above & 3) === kind ? 1 : (fl >> 4) / 9;
  }
  /** Entity.getFluidInteractionBox of a passenger: the vehicle cuts it (a boat: only what is above it is in the water), or null */
  fluidBox: ((q: Box) => Box | null) | null = null;
  /**
   * Entity.updateFluidInteraction (EntityFluidInteraction.update, 26.4): over the box (a hair inside) each fluid keeps how
   * high it reaches above the feet and whether the eyes are in it (the column of the eyes, up to the height the camera sees:
   * a source under a solid face fills its block); each fluid's current is gathered (a player feels the average flow, a fifth
   * of it where the fluid is under 0.4 deep) and the currents of all fluids push together (applyCurrentsTo)
   */
  private updateFluids() {
    const b = this.box();
    let q: Box | null = [b[0] + 0.001, b[1] + 0.001, b[2] + 0.001, b[3] - 0.001, b[4] - 0.001, b[5] - 0.001];
    if (this.vehicle && this.fluidBox) q = this.fluidBox(q);
    const wasWater = this.inWater;
    if (!q) {
      // (no fluid touches it at all)
      this.waterHeight = 0; this.lavaHeight = 0; this.inWater = false; this.inLava = false; this.eyeInWater = false; this.eyeInLava = false;
      return;
    }
    const x0 = Math.floor(q[0]), y0 = Math.floor(q[1]), z0 = Math.floor(q[2]), x1 = Math.ceil(q[3]) - 1, y1 = Math.ceil(q[4]) - 1, z1 = Math.ceil(q[5]) - 1;
    // per fluid (1 water, 2 lava): height above the feet, eyes in it, the summed flow, its count and the current's own height
    const h = [0, 0, 0], eye = [false, false, false], fx = [0, 0, 0], fy = [0, 0, 0], fz = [0, 0, 0], cnt = [0, 0, 0], ch = [0, 0, 0];
    const eyeYv = this.y + this.eyeHeight, ex = Math.floor(this.x), ez = Math.floor(this.z), push = !this.flying;
    // (the water tracker's position: the last block of water reached, whose surface a splash comes up at)
    let surface = Math.floor(this.y) + 1;
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) {
      const s = this.level.getState(x, y, z), fl = this.info.fluid[s], kind = fl & 3; if (!kind) continue;
      const hh = this.fluidHeightAt(x, y, z, kind), top = y + hh;
      if (top < q[1]) continue;
      if (x === ex && z === ez && eyeYv >= y && eyeYv <= y + this.heightForCamera(x, y, z, hh)) eye[kind] = true;
      if (kind === 1) surface = top;
      h[kind] = Math.max(top - b[1], h[kind]);
      if (push) {
        const fl2 = this.flow(x, y, z, kind); ch[kind] = Math.max(h[kind], ch[kind]);
        const sc = ch[kind] < 0.4 ? ch[kind] : 1; fx[kind] += fl2[0] * sc; fy[kind] += fl2[1] * sc; fz[kind] += fl2[2] * sc; cnt[kind]++;
      }
    }
    this.waterHeight = h[1]; this.lavaHeight = h[2]; this.inWater = h[1] > 0; this.inLava = h[2] > 0; this.eyeInWater = eye[1]; this.eyeInLava = eye[2];
    // EntityFluidInteraction.forEnteredFluids: water (only) splashes (Entity.onEnterFluid), not on the first tick
    if (this.inWater && !wasWater && !this.firstTick) this.onSplash?.(surface);
    this.wasTouchingWater = this.inWater;
    if (!push) return;
    let ix = 0, iy = 0, iz = 0;
    for (let k = 1; k <= 2; k++) {
      if (!cnt[k] || fx[k] * fx[k] + fy[k] * fy[k] + fz[k] * fz[k] < f(1.0e-5)) continue;
      // Fluid.getFlowScale: water 0.014, lava 0.0023333333 (0.007 where lava is fast)
      const sc = k === 1 ? 0.014 : this.fastLava ? 0.007 : f(0.0023333333);
      ix += (fx[k] / cnt[k]) * sc; iy += (fy[k] / cnt[k]) * sc; iz += (fz[k] / cnt[k]) * sc;
    }
    const l = Math.sqrt(ix * ix + iy * iy + iz * iz);
    if ((this.vx + ix) * (this.vx + ix) + (this.vz + iz) * (this.vz + iz) < 9.0e-6 && l > f(1.0e-5) && l < f(0.0045)) { ix = (ix / l) * f(0.0045); iy = (iy / l) * f(0.0045); iz = (iz / l) * f(0.0045); }
    this.vx += ix; this.vy += iy; this.vz += iz;
  }
  /** FluidState.getHeightForCamera: a source under the sturdy face of the block above fills its block to the top */
  private heightForCamera(x: number, y: number, z: number, h: number): number {
    if ((this.info.fluid[this.level.getState(x, y, z)] & 4) === 0) return h;
    return (this.info.sturdy[this.level.getState(x, y + 1, z)] & 1) === 1 ? 1 : h;
  }
  /** FlowingFluid.getFlow */
  flow(x: number, y: number, z: number, kind: number): [number, number, number] {
    const info = this.info, lvl = this.level, own = (info.fluid[lvl.getState(x, y, z)] >> 4) / 9;
    let fx = 0, fz = 0;
    const dirs = [[0, -1], [0, 1], [-1, 0], [1, 0]];
    const hOf = (s: number) => ((info.fluid[s] & 3) === kind ? (info.fluid[s] >> 4) / 9 : 0);
    for (const [dx, dz] of dirs) {
      const s = lvl.getState(x + dx, y, z + dz), k = info.fluid[s] & 3;
      if (!(k === 0 || k === kind)) continue;
      let h = hOf(s), dist = 0;
      if (h === 0) { if (!(info.flags[s] & F.SOLID)) { const bs = lvl.getState(x + dx, y - 1, z + dz), bk = info.fluid[bs] & 3; if (bk === 0 || bk === kind) { h = hOf(bs); if (h > 0) dist = own - (h - 0.8888889); } } }
      else if (h > 0) dist = own - h;
      if (dist !== 0) { fx += dx * dist; fz += dz * dist; }
    }
    let fy = 0;
    if (info.fluid[lvl.getState(x, y, z)] & 8) { // falling: pulled down along solid faces
      for (const [dx, dz] of dirs) { const s = lvl.getState(x + dx, y, z + dz), s2 = lvl.getState(x + dx, y + 1, z + dz); if (this.solidFace(s, kind) || this.solidFace(s2, kind)) { const l = Math.hypot(fx, fz) || 1; fx /= l; fz /= l; fy = -6; break; } }
    }
    const l = Math.hypot(fx, fy, fz);
    return l < 1.0e-4 ? [0, 0, 0] : [fx / l, fy / l, fz / l];
  }
  private solidFace(s: number, kind: number): boolean { if ((this.info.fluid[s] & 3) === kind) return false; return (this.info.flags[s] & F.SOLID) !== 0 && this.info.collision[s] === 1; }

  // ---------------- tick
  tick(inp: Input) {
    if (this.boardingCooldown > 0) this.boardingCooldown--;
    this.ox = this.x; this.oy = this.y; this.oz = this.z; this.eyeHeightO = this.eyeHeight; this.fovModO = this.fovMod; this.bobO = this.bob; this.walkDistO = this.walkDist;
    const px = Math.floor(this.x), pz = Math.floor(this.z);
    if (!this.level.isLoaded(px, pz)) return;
    this.refreshScale();
    // baseTick: fluids, swimming
    this.wasEyeInWater = this.eyeInWater; this.updateFluids();
    // (26.4: Entity.isUnderWater is whether the eyes are in water now)
    const underWater = this.eyeInWater;
    if (this.flying) this.swimming = false;
    else if (this.swimming) this.swimming = this.sprinting && this.inWater;
    else this.swimming = this.sprinting && underWater && (this.info.fluid[this.level.getState(px, Math.floor(this.y), pz)] & 3) === 1;
    // Player.updatePlayerPose (the sneak key as it was read in the last tick)
    const old = this.keys;
    this.noClip = this.spectator;
    const fits = (h: number) => { const b = this.box(this.x, this.y, this.z, h); return this.noCollision([b[0] + EPS, b[1] + EPS, b[2] + EPS, b[3] - EPS, b[4] - EPS, b[5] - EPS]); };
    if (fits(this.poseHeight('swim'))) {
      const want: keyof typeof POSE = this.swimming ? 'swim' : this.fallFlying ? 'fly' : this.spinTicks > 0 ? 'spin' : old.shift && !this.flying ? 'crouch' : 'stand';
      this.pose = this.spectator || fits(this.poseHeight(want)) ? want : fits(this.poseHeight('crouch')) ? 'crouch' : 'swim';
    }
    const target = this.poseEye(this.pose); this.eyeHeight += (target - this.eyeHeight) * 0.5;

    // LocalPlayer.aiStep
    if (this.sprintTrigger > 0) this.sprintTrigger--;
    if (this.jumpTrigger > 0) this.jumpTrigger--;
    const wasJump = old.jump, wasShift = old.shift, hadForward = old.forward && !old.backward;
    this.crouching = !this.flying && !this.swimming && fits(this.poseHeight('crouch')) && (old.shift || !fits(this.poseHeight('stand')));
    // ClientInput.tick: the keys are read now
    inp = { ...inp }; this.keys = inp;
    let wasAutoJump = false;
    if (this.autoJumpTime > 0) { this.autoJumpTime--; wasAutoJump = true; inp.jump = true; }
    const forward = (inp.forward ? 1 : 0) - (inp.backward ? 1 : 0), left = (inp.left ? 1 : 0) - (inp.right ? 1 : 0);
    const hasForward = forward > 1.0e-5, slowUse = this.usingItem && !this.useCanSprint;
    if (wasShift || slowUse || inp.backward) this.sprintTrigger = 0;
    const movingSlowly = this.crouching || (this.pose === 'swim' && !this.inWater);
    const shallow = this.inWater && !underWater;
    // LocalPlayer.hasEnoughFoodToDoExhaustiveManoeuvres: no sprinting on three drumsticks or less
    const canSprint = (allowShallow: boolean) => !this.hungry && (allowShallow || !shallow);
    // canStartSprinting: a second tap forward within the sprint window, or the sprint key
    if (!this.sprinting && hasForward && canSprint(this.flying) && !slowUse && (!this.fallFlying || underWater) && (!movingSlowly || underWater)) {
      if (!hadForward) { if (this.sprintTrigger > 0) this.sprinting = true; else this.sprintTrigger = this.sprintWindow; }
      if (inp.sprint) this.sprinting = true;
    }
    if (this.sprinting) {
      if (this.swimming) { if (!canSprint(true) || !this.inWater || (!hasForward && !this.onGround && !inp.shift)) this.sprinting = false; }
      else if (!canSprint(this.flying) || !hasForward || (this.horizontalCollision && !this.minorCollision)) this.sprinting = false;
    }
    let toggled = false;
    if (this.mayFly) {
      if (this.spectator) { if (!this.flying) { this.flying = true; toggled = true; } }
      else if (!wasJump && inp.jump && !wasAutoJump) {
        // a second tap of the jump key within seven ticks starts or stops flying
        if (this.jumpTrigger === 0) this.jumpTrigger = 7;
        else if (!this.swimming) { this.flying = !this.flying; if (this.flying && this.onGround) this.jumpFromGround(); this.jumpTrigger = 0; toggled = true; }
      }
    }
    // Player.tryToStartFallFlying: a fresh press of jump in the air with an elytra on (not in a fluid, not on a ladder)
    if (inp.jump && !toggled && !wasJump && !this.onClimbable() && !this.fallFlying && this.canGlide() && !this.inWater && !this.inLava) this.fallFlying = true;
    if (this.inWater && inp.shift && !this.flying) this.vy -= f(0.04);
    if (this.eyeInWater) this.waterVisionTime = Math.min(600, this.waterVisionTime + (this.spectator ? 10 : 1)); else if (this.waterVisionTime > 0) this.waterVisionTime = Math.max(0, this.waterVisionTime - 10);
    if (this.flying) { const up = (inp.jump ? 1 : 0) - (inp.shift ? 1 : 0); if (up !== 0) this.vy += up * f(this.flySpeed * 3); }

    // AbstractClientPlayer.updateBob (aiStep, before the player moves): towards the speed of the last tick on the ground, at
    // most 0.1
    const tb = this.onGround && !this.swimming ? Math.min(f(0.1), f(Math.hypot(this.vx, this.vz))) : 0;
    this.bob = f(this.bob + f(f(tb - this.bob) * f(0.4)));
    // LivingEntity.aiStep
    if (this.jumpDelay > 0) this.jumpDelay--;
    if (this.vx * this.vx + this.vz * this.vz < 9.0e-6) { this.vx = 0; this.vz = 0; }
    if (Math.abs(this.vy) < 0.003) this.vy = 0;
    // applyInput (LocalPlayer.modifyInput)
    let ix = left, iz = forward; const il = Math.hypot(ix, iz);
    if (il > 0) {
      ix /= il; iz /= il; ix = f(ix * 0.98); iz = f(iz * 0.98);
      // LocalPlayer.modifyInput: eating and drinking slow the player (to a fifth), then sneaking and crawling
      if (this.usingItem) { ix = f(ix * f(this.useSpeed)); iz = f(iz * f(this.useSpeed)); }
      if (movingSlowly) { const k = f(this.attribute('sneaking_speed', SNEAK)); ix = f(ix * k); iz = f(iz * k); }
      const len = Math.hypot(ix, iz), dxn = Math.abs(ix / len), dzn = Math.abs(iz / len), tan = dzn > dxn ? dxn / dzn : dzn / dxn, m = Math.min(len * Math.sqrt(1 + tan * tan), 1);
      ix = (ix / len) * m; iz = (iz / len) * m;
    }
    this.xxa = ix; this.zza = iz; this.jumping = inp.jump;
    // LivingEntity.aiStep (26.4): with jump held (and fluids mattering: not while flying), any fluid deeper than the jump
    // threshold (on the ground; any depth off it) lifts the player (jumpInLiquid), else a jump off the ground
    if (this.jumping && !this.flying) {
      const thr = this.onGround ? (this.eyeHeight < 0.4 ? 0 : 0.4) : 0;
      if (this.waterHeight > thr || this.lavaHeight > thr) this.vy += f(0.04);
      else if (this.onGround && this.jumpDelay === 0) { this.jumpFromGround(); this.jumpDelay = 10; }
    } else this.jumpDelay = 0;
    if (this.fallFlying) this.updateFallFlying();
    if (this.effect('slow_falling') >= 0 || this.effect('levitation') >= 0) this.fallDistance = 0;
    this.travel(inp);
    if (this.onGround && this.flying && !this.spectator) this.flying = false;
    // LivingEntity.tick
    this.fallFlyTicks = this.fallFlying ? this.fallFlyTicks + 1 : 0;
    // fov and view bobbing state
    let fm = 1; if (this.flying) fm *= 1.1; fm *= (this.speed() / 0.1 + 1) / 2;
    if (this.bowTicks >= 0) { const sc = Math.min(this.bowTicks / 20, 1); fm *= 1 - sc * sc * 0.15; }
    // (a spyglass at the eye narrows the view to a tenth, SpyglassItem.ZOOM_FOV_MODIFIER, whatever the FOV effects option says;
    // the rest is scaled by it: Mth.lerp(effectScale, 1, modifier))
    const fovTarget = this.bowTicks < 0 && this.scoping() ? 0.1 : 1 + (fm - 1) * this.fovEffectScale();
    this.fovMod += (fovTarget - this.fovMod) * 0.5; this.fovMod = Math.min(Math.max(this.fovMod, 0.1), 1.5);
    this.firstTick = false;
  }
  /** LivingEntity.canGlide (Player: not while flying): in the air, riding nothing, not levitating, with a glider on */
  canGlide(): boolean { return !this.flying && !this.onGround && !this.riding() && this.effect('levitation') < 0 && this.canGlideWith(); }
  /** LivingEntity.updateFallFlying: the fall so far is forgotten unless diving fast; it ends when it can no longer glide; the elytra wears every second */
  private updateFallFlying() {
    if (this.vy > -0.5 && this.fallDistance > 1) this.fallDistance = 1;
    if (!this.canGlide()) { this.fallFlying = false; return; }
    const n = this.fallFlyTicks + 1;
    if (n % 10 === 0) { if ((n / 10) % 2 === 0) this.onGlideWear?.(); this.onGlide?.(); }
  }
  /** Entity.calculateViewVector with Mth's sine table, as the elytra uses it (getLookAngle) */
  private lookAngle(): [number, number, number] {
    const xr = f(this.pitch * DEG), yr = f(-this.yaw * DEG), yc = cosT(yr), ys = sinT(yr), xc = cosT(xr), xs = sinT(xr);
    return [f(ys * xc), -xs, f(yc * xc)];
  }
  /** LivingEntity.updateFallFlyingMovement: lift from the pitch, speed traded for height and back, the way bent towards the look */
  private fallFlyingMovement() {
    const look = this.lookAngle(), lean = f(this.pitch * DEG), lookH = Math.sqrt(look[0] * look[0] + look[2] * look[2]), moveH = Math.sqrt(this.vx * this.vx + this.vz * this.vz);
    const gravity = this.vy <= 0 && this.effect('slow_falling') >= 0 ? Math.min(this.gravity(), 0.01) : this.gravity(), c = Math.cos(lean), lift = c * c;
    let mx = this.vx, my = this.vy + gravity * (-1 + lift * 0.75), mz = this.vz;
    if (my < 0 && lookH > 0) { const k = my * -0.1 * lift; mx += (look[0] * k) / lookH; my += k; mz += (look[2] * k) / lookH; }
    if (lean < 0 && lookH > 0) { const k = moveH * -sinT(lean) * 0.04; mx += (-look[0] * k) / lookH; my += k * 3.2; mz += (-look[2] * k) / lookH; }
    if (lookH > 0) { mx += ((look[0] / lookH) * moveH - mx) * 0.1; mz += ((look[2] / lookH) * moveH - mz) * 0.1; }
    this.vx = mx * f(0.99); this.vy = my * f(0.98); this.vz = mz * f(0.99);
  }
  private jumpFromGround() {
    // LivingEntity.getJumpPower: the jump strength, the block's jump factor, and a tenth more per level of jump boost
    const jb = this.effect('jump_boost'), jp = f(f(this.attribute('jump_strength', JUMP)) * this.jumpFactor() + (jb >= 0 ? f(0.1 * (jb + 1)) : 0));
    if (jp <= 1.0e-5) return;
    this.vy = Math.max(jp, this.vy);
    this.onJump?.();
    if (this.sprinting) { const a = f(this.yaw * DEG); this.vx += -sinT(a) * 0.2; this.vz += cosT(a) * 0.2; }
  }
  /** the movement speed attribute: walking, sprinting (ADD_MULTIPLIED_TOTAL 0.3) and the speed and slowness effects */
  /** the movement_speed attribute: walking speed with what is added to it (the cold of powder snow, soul speed), sprinting and the effects */
  private speed(): number { const base = f(this.attribute('movement_speed', this.frost ? f(WALK + this.frost) : WALK)); return f((this.sprinting ? base * 1.3 : base) * this.effectSpeed()); }
  /** the level of an effect on the player (-1: none) and the movement factor of the effects, set by the game */
  effect: (id: string) => number = () => -1;
  effectSpeed: () => number = () => 1;
  /** an attribute of the player with its modifiers (enchantments such as depth strider and swift sneak), set by the game */
  attribute: (type: string, base: number) => number = (_t, b) => b;
  /** Entity.getGravity: the gravity attribute */
  gravity(): number { return this.attribute('gravity', GRAVITY); }
  /** LivingEntity.maxUpStep: the step_height attribute */
  stepHeight(): number { return f(this.attribute('step_height', STEP)); }
  private travel(inp: Input) {
    const shift = inp.shift;
    if (this.swimming) {
      const ly = this.look()[1], mult = ly < -0.2 ? 0.085 : 0.06;
      if (ly <= 0 || this.jumping || (this.info.fluid[this.level.getState(Math.floor(this.x), Math.floor(this.y + 1 - 0.1), Math.floor(this.z))] & 3) !== 0) this.vy += (ly - this.vy) * mult;
    }
    const oldVy = this.vy;
    if ((this.inWater || this.inLava) && !this.flying) {
      const falling = this.vy <= 0, oldY = this.y;
      if (this.inWater) {
        // LivingEntity.travelInWater: water movement efficiency (depth strider) takes the drag and speed towards those on land
        let slow = this.sprinting ? f(0.9) : f(0.8), speed = f(0.02), ww = f(this.attribute('water_movement_efficiency', 0));
        if (!this.onGround) ww = f(ww * 0.5);
        if (ww > 0) { slow = f(slow + (f(0.54600006) - slow) * ww); speed = f(speed + (this.speed() - speed) * ww); }
        if (this.effect('dolphins_grace') >= 0) slow = f(0.96);
        this.moveRelative(speed, this.xxa, 0, this.zza);
        this.move(this.vx, this.vy, this.vz, shift);
        if (this.horizontalCollision && this.onClimbable()) this.vy = 0.2;
        this.vx *= slow; this.vy *= f(0.8); this.vz *= slow;
        this.fluidFall(this.gravity(), falling);
      } else {
        this.moveRelative(f(0.02), this.xxa, 0, this.zza);
        this.move(this.vx, this.vy, this.vz, shift);
        if (this.lavaHeight <= (this.eyeHeight < 0.4 ? 0 : 0.4)) { this.vx *= 0.5; this.vy *= f(0.8); this.vz *= 0.5; this.fluidFall(this.gravity(), falling); }
        else { this.vx *= 0.5; this.vy *= 0.5; this.vz *= 0.5; }
        this.vy -= this.gravity() / 4;
      }
      // LivingEntity.jumpOutOfFluid (26.4: only while jumping or swimming)
      if ((this.jumping || this.swimming) && this.horizontalCollision) { const b = this.box(this.x + this.vx, this.y + this.vy + f(0.6) - this.y + oldY, this.z + this.vz); if (this.noCollision(b) && !this.containsLiquid(b)) this.vy = f(0.3); }
    } else if (this.fallFlying && !this.flying) {
      // LivingEntity.travelFallFlying: a ladder ends the glide; a wall met at speed hurts
      if (this.onClimbable()) { this.travelInAir(shift); this.fallFlying = false; }
      else {
        const before = Math.sqrt(this.vx * this.vx + this.vz * this.vz);
        this.fallFlyingMovement();
        this.move(this.vx, this.vy, this.vz, shift);
        if (this.horizontalCollision) { const dmg = f((before - Math.sqrt(this.vx * this.vx + this.vz * this.vz)) * 10 - 3); if (dmg > 0) this.onFlyIntoWall?.(dmg); }
      }
    } else this.travelInAir(shift);
    if (this.flying) this.vy = oldVy * 0.6;
  }
  /** LivingEntity.travelInAir (also used while flying, with the vertical speed restored afterwards) */
  private travelInAir(shift: boolean) {
    {
      const p = this.onPos(0.500001);
      const bf = this.onGround ? this.blockData(p[0], p[1], p[2]).friction : 1;
      const fs = this.onGround ? (bf > 0.6 ? this.speed() * f(f(0.21600002) / (bf * bf * bf)) : this.speed()) : this.flying ? (this.sprinting ? this.flySpeed * 2 : this.flySpeed) : this.sprinting ? f(0.025999999) : f(0.02);
      this.moveRelative(f(fs), this.xxa, 0, this.zza);
      if (this.onClimbable()) {
        this.fallDistance = 0;
        this.vx = Math.min(Math.max(this.vx, -f(0.15)), f(0.15)); this.vz = Math.min(Math.max(this.vz, -f(0.15)), f(0.15)); this.vy = Math.max(this.vy, -f(0.15));
        if (this.vy < 0 && shift) this.vy = 0;
      }
      this.move(this.vx, this.vy, this.vz, shift);
      // (and in powder snow with leather boots on, one climbs out the same way)
      if ((this.horizontalCollision || this.jumping) && (this.onClimbable() || (this.wasInPowderSnow && this.leatherBoots()))) this.vy = 0.2;
      let my = this.vy;
      // LivingEntity.travelInAir: levitation lifts, slow falling falls at a hundredth a tick
      const lev = this.effect('levitation');
      if (lev >= 0) my += (0.05 * (lev + 1) - my) * 0.2;
      else if (this.level.isLoaded(Math.floor(this.x), Math.floor(this.z))) my -= this.vy <= 0 && this.effect('slow_falling') >= 0 ? Math.min(this.gravity(), 0.01) : this.gravity();
      else my = this.y > -64 ? -0.1 : 0;
      const fr = f(bf * f(0.91));
      this.vx *= fr; this.vy = my * f(0.98); this.vz *= fr;
    }
  }
  private fluidFall(g: number, falling: boolean) {
    if (this.sprinting) return;
    if (falling && Math.abs(this.vy - 0.005) >= 0.003 && Math.abs(this.vy - g / 16) < 0.003) this.vy = -0.003; else this.vy -= g / 16;
  }
  private containsLiquid(b: Box): boolean {
    for (let x = Math.floor(b[0]); x < Math.ceil(b[3]); x++) for (let y = Math.floor(b[1]); y < Math.ceil(b[4]); y++) for (let z = Math.floor(b[2]); z < Math.ceil(b[5]); z++) if (this.info.fluid[this.level.getState(x, y, z)] & 3) return true;
    return false;
  }
  waterVision(): number {
    if (!this.eyeInWater) return 0;
    if (this.waterVisionTime >= 600) return 1;
    const a = Math.min(Math.max(this.waterVisionTime / 100, 0), 1), b = this.waterVisionTime < 100 ? 0 : Math.min(Math.max((this.waterVisionTime - 100) / 500, 0), 1);
    return a * 0.6 + b * 0.39999998;
  }
  /** true if the player's box intersects the given block-space box */
  intersects(b: number[]): boolean { const p = this.box(); return p[0] < b[3] && p[3] > b[0] && p[1] < b[4] && p[4] > b[1] && p[2] < b[5] && p[5] > b[2]; }
}
