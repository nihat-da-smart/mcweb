// setupAnim of the newer mob models (HumanoidModel and the models built on it, the keyframe animations of the client),
// for MobRenderer. Angles in radians; `pos` and `speed` are the walk animation position and speed.
import type { Mob } from '../game/mobs/entity';
import type { ModelPart } from './geom';
import { thirdPersonHandUse } from './spearanim';

const RAD = Math.PI / 180;
export interface AnimCtx { m: Mob; partial: number; pos: number; speed: number; headYaw: number; headPitch: number; age: number; }
const kid = (root: ModelPart, n: string) => root.children.get(n);

/** HumanoidModel.setupAnim without items: the walk, the attack swing (setupAttackAnimation) and the idle bob of the arms */
export function humanoid(root: ModelPart, c: AnimCtx, ageScale = 1) {
  const head = kid(root, 'head'), body = kid(root, 'body'), ra = kid(root, 'right_arm'), la = kid(root, 'left_arm'), rl = kid(root, 'right_leg'), ll = kid(root, 'left_leg');
  if (!head || !body || !ra || !la || !rl || !ll) return;
  const { pos, speed, m, partial } = c;
  head.xRot = c.headPitch * RAD; head.yRot = c.headYaw * RAD;
  ra.xRot = Math.cos(pos * 0.6662 + Math.PI) * 2 * speed * 0.5; la.xRot = Math.cos(pos * 0.6662) * 2 * speed * 0.5;
  rl.xRot = Math.cos(pos * 0.6662) * 1.4 * speed; ll.xRot = Math.cos(pos * 0.6662 + Math.PI) * 1.4 * speed;
  rl.yRot = 0.005; ll.yRot = -0.005; rl.zRot = 0.005; ll.zRot = -0.005;
  // poseRightArm / poseLeftArm: an item in the hand is held a little forwards
  ra.yRot = 0; la.yRot = 0;
  if (m.hand) ra.xRot = ra.xRot * 0.5 - Math.PI / 10;
  const at = m.swingTime >= 0 ? Math.min((m.swingTime + partial) / 6, 1) : 0;
  if (at > 0) {
    body.yRot = Math.sin(Math.sqrt(at) * Math.PI * 2) * 0.2;
    ra.z = Math.sin(body.yRot) * 5 * ageScale; ra.x = -Math.cos(body.yRot) * 5 * ageScale; la.z = -Math.sin(body.yRot) * 5 * ageScale; la.x = Math.cos(body.yRot) * 5 * ageScale;
    ra.yRot += body.yRot; la.yRot += body.yRot; la.xRot += body.yRot;
    let q = 1 - at; q *= q; q *= q; q = 1 - q;
    const g = Math.sin(q * Math.PI), h = Math.sin(at * Math.PI) * -(head.xRot - 0.7) * 0.75;
    ra.xRot -= g * 1.2 + h; ra.yRot += body.yRot * 2; ra.zRot += Math.sin(at * Math.PI) * -0.4;
  }
  // AnimationUtils.bobModelPart
  ra.zRot += Math.cos(c.age * 0.09) * 0.05 + 0.05; ra.xRot += Math.sin(c.age * 0.067) * 0.05;
  la.zRot -= Math.cos(c.age * 0.09) * 0.05 + 0.05; la.xRot -= Math.sin(c.age * 0.067) * 0.05;
}

/**
 * PlayerModel.setupAnim for a mannequin (HumanoidModel): the walk, swing and idle bob, crouched when its pose says so, with
 * the layers of its skin it shows (Avatar.isModelPartShown)
 */
export function mannequin(root: ModelPart, c: AnimCtx) {
  humanoid(root, c);
  const m = c.m as unknown as { poseName: string; parts: number };
  const head = kid(root, 'head'), body = kid(root, 'body'), ra = kid(root, 'right_arm'), la = kid(root, 'left_arm'), rl = kid(root, 'right_leg'), ll = kid(root, 'left_leg');
  if (!head || !body || !ra || !la || !rl || !ll) return;
  if (m.poseName === 'crouching') { body.xRot = 0.5; ra.xRot += 0.4; la.xRot += 0.4; rl.z += 4; ll.z += 4; head.y += 4.2; body.y += 3.2; la.y += 3.2; ra.y += 3.2; }
  const shown = (bit: number) => (m.parts & (1 << bit)) !== 0, set = (p: ModelPart, n: string, bit: number) => { const q = kid(p, n); if (q) q.visible = shown(bit); };
  set(head, 'hat', 6); set(body, 'jacket', 1); set(la, 'left_sleeve', 2); set(ra, 'right_sleeve', 3); set(ll, 'left_pants', 4); set(rl, 'right_pants', 5);
}

/** WitchModel.setupAnim: the head, the legs at half a stride, the wobbling nose (pulled up to drink) */
export function witch(root: ModelPart, c: AnimCtx) {
  const head = kid(root, 'head'), rl = kid(root, 'right_leg'), ll = kid(root, 'left_leg'), nose = head && kid(head, 'nose');
  if (!head || !rl || !ll || !nose) return;
  head.yRot = c.headYaw * RAD; head.xRot = c.headPitch * RAD;
  rl.xRot = Math.cos(c.pos * 0.6662) * 1.4 * c.speed * 0.5; ll.xRot = Math.cos(c.pos * 0.6662 + Math.PI) * 1.4 * c.speed * 0.5;
  const sp = 0.01 * (c.m.id % 10);
  nose.xRot = Math.sin(c.age * sp) * 4.5 * RAD; nose.zRot = Math.cos(c.age * sp) * 2.5 * RAD;
  if (c.m.hand) { nose.x = 0; nose.y = 1; nose.z = -1.5; nose.xRot = -0.9; }
}

/** Mth.triangleWave */
const triangleWave = (i: number, p: number) => (Math.abs((i % p) - p * 0.5) - p * 0.25) / (p * 0.25);
/** IronGolemModel.setupAnim: the arms swing up for a blow, one holds out a poppy, else they swing with the walk */
export function iron_golem(root: ModelPart, c: AnimCtx) {
  const head = kid(root, 'head'), ra = kid(root, 'right_arm'), la = kid(root, 'left_arm'), rl = kid(root, 'right_leg'), ll = kid(root, 'left_leg');
  if (!head || !ra || !la || !rl || !ll) return;
  const g = c.m as unknown as { attackTick: number; flowerTick: number }, atk = g.attackTick > 0 ? g.attackTick - c.partial : 0;
  if (atk > 0) { ra.xRot = -2 + 1.5 * triangleWave(atk, 10); la.xRot = -2 + 1.5 * triangleWave(atk, 10); }
  else if (g.flowerTick > 0) { ra.xRot = -0.8 + 0.025 * triangleWave(g.flowerTick, 70); la.xRot = 0; }
  else { ra.xRot = (-0.2 + 1.5 * triangleWave(c.pos, 13)) * c.speed; la.xRot = (-0.2 - 1.5 * triangleWave(c.pos, 13)) * c.speed; }
  head.yRot = c.headYaw * RAD; head.xRot = c.headPitch * RAD;
  rl.xRot = -1.5 * triangleWave(c.pos, 13) * c.speed; ll.xRot = 1.5 * triangleWave(c.pos, 13) * c.speed; rl.yRot = 0; ll.yRot = 0;
}

/** SnowGolemModel.setupAnim: the head follows the look, the upper body a quarter of the way, the arms with it */
export function snow_golem(root: ModelPart, c: AnimCtx) {
  const head = kid(root, 'head'), up = kid(root, 'upper_body'), la = kid(root, 'left_arm'), ra = kid(root, 'right_arm');
  if (!head || !up || !la || !ra) return;
  head.yRot = c.headYaw * RAD; head.xRot = c.headPitch * RAD;
  up.yRot = c.headYaw * RAD * 0.25;
  const s = Math.sin(up.yRot), co = Math.cos(up.yRot);
  la.yRot = up.yRot; ra.yRot = up.yRot + Math.PI;
  la.x = co * 5; la.z = -s * 5; ra.x = -co * 5; ra.z = s * 5;
}

/** VillagerModel.setupAnim: the head (shaking when it is unhappy) and the legs */
export function villager(root: ModelPart, c: AnimCtx) {
  const head = kid(root, 'head'), rl = kid(root, 'right_leg'), ll = kid(root, 'left_leg');
  if (!head || !rl || !ll) return;
  head.yRot = c.headYaw * RAD; head.xRot = c.headPitch * RAD;
  if (((c.m as unknown as { unhappy?: number }).unhappy ?? 0) > 0) { head.zRot = 0.3 * Math.sin(0.45 * c.age); head.xRot = 0.4; } else head.zRot = 0;
  rl.xRot = Math.cos(c.pos * 0.6662) * 1.4 * c.speed * 0.5; ll.xRot = Math.cos(c.pos * 0.6662 + Math.PI) * 1.4 * c.speed * 0.5;
  rl.yRot = 0; ll.yRot = 0;
}

export const wandering_trader = villager;

/** FoxModel.setupAnim (AdultFoxModel, BabyFoxModel): walking, crouching, sleeping curled up, sitting, the head tilt */
export function fox(root: ModelPart, c: AnimCtx) {
  const m = c.m as any, d = c.m.data, baby = c.m.baby, k = (n: string) => kid(root, n), head = k('head'), body = k('body'), rh = k('right_hind_leg'), lh = k('left_hind_leg'), rf = k('right_front_leg'), lf = k('left_front_leg');
  const tail = body && kid(body, 'tail');
  if (!head || !body || !rh || !lh || !rf || !lf || !tail) return;
  const age = baby ? 0.5 : 1, crouch = m.crouchO + (m.crouch - m.crouchO) * c.partial;
  // setWalkingPose
  head.zRot = (m.interestedAngleO + (m.interestedAngle - m.interestedAngleO) * c.partial) * 0.11 * Math.PI;
  rh.visible = lh.visible = rf.visible = lf.visible = true;
  if (baby) keyframes(root, 'FoxBabyAnimation.FOX_BABY_WALK', Math.trunc(c.pos * 50), Math.min(c.speed * 2.5, 1));
  else { const sw = (o: number) => Math.cos(c.pos * 0.6662 + o) * 1.4 * c.speed; rh.xRot = sw(0); lh.xRot = sw(Math.PI); rf.xRot = sw(Math.PI); lf.xRot = sw(0); }
  if (d.crouching) {
    body.xRot += 0.10471976; head.y += crouch * age;
    const wig = Math.cos(c.age) * 0.05; body.yRot = wig; rh.zRot = wig; lh.zRot = wig; rf.zRot = wig / 2; lf.zRot = wig / 2;
    if (!baby) body.y += crouch;
  } else if (d.sleeping) {
    rh.visible = lh.visible = rf.visible = lf.visible = false;
    if (baby) { body.zRot = -Math.PI / 2; body.xRot = -Math.PI / 18; body.y += 1.5; body.z -= 1.5; body.x -= 1.5; tail.xRot = -2.1816616; tail.x -= 0.7; tail.z += 0.6; }
    else { body.zRot = -Math.PI / 2; body.y += 5; tail.xRot = (-Math.PI * 5) / 6; head.x += 2; head.y += 2.99; head.yRot = (-Math.PI * 2) / 3; head.zRot = 0; }
  } else if (d.sitting) {
    head.xRot = 0; head.yRot = 0;
    if (baby) { body.xRot = -0.959931; body.z -= 4.5 * age; body.y += 3 * age; tail.y -= 0.6; tail.z -= 2 * age; tail.xRot = 0.95993114; head.y -= 0.75; rf.xRot = -Math.PI / 12; lf.xRot = -Math.PI / 12; rf.z -= 1.5; lf.z -= 1.5; rf.x += 0.01; lf.x -= 0.01; rh.z -= 3.75; lh.z -= 3.75; rh.x += 0.01; lh.x -= 0.01; }
    else { body.xRot = Math.PI / 6; body.y -= 7; body.z += 3; tail.xRot = Math.PI / 4; head.y -= 6.5; head.z += 2.75; rf.xRot = -Math.PI / 12; lf.xRot = -Math.PI / 12; rh.xRot = (-Math.PI * 5) / 12; rh.y += 4; rh.z -= 0.25; lh.xRot = (-Math.PI * 5) / 12; lh.y += 4; lh.z -= 0.25; tail.z--; }
  }
  if (d.pouncing && !baby) { body.y -= crouch / 2; head.y -= crouch / 2; }
  if (!d.sleeping && !d.faceplanted && !d.crouching) { head.xRot = c.headPitch * RAD; head.yRot = c.headYaw * RAD; }
  if (d.sleeping) { head.xRot = 0; head.yRot = (-Math.PI * 2) / 3; head.zRot = Math.cos(c.age * 0.027) / 22; }
}
/**
 * FrogModel.setupAnim: leaping, croaking (the croaking body shows) and the tongue; swimming or walking; idling in the water
 */
export function frog(root: ModelPart, c: AnimCtx) {
  const m = c.m as any, a = m.anim ?? {}, P = 'FrogAnimation.FROG_';
  for (const [k, n] of [['jump', 'JUMP'], ['croak', 'CROAK'], ['tongue', 'TONGUE']] as const) { const t = since(a[k], c.age); if (t !== null) keyframes(root, P + n, t); }
  // KeyframeAnimation.applyWalk(pos, speed, 1 or 1.5, 2.5)
  if (c.m.inWater) keyframes(root, P + 'SWIM', Math.trunc(c.pos * 50 * 1), Math.min(c.speed * 2.5, 1));
  else keyframes(root, P + 'WALK', Math.trunc(c.pos * 50 * 1.5), Math.min(c.speed * 2.5, 1));
  const idle = since(a.swimIdle, c.age); if (idle !== null) keyframes(root, P + 'IDLE_WATER', idle);
  const cb = find(root, 'croaking_body'); if (cb) cb.visible = a.croak !== undefined;
}
/** TadpoleModel.setupAnim: the tail swishes, wider out of the water */
export function tadpole(root: ModelPart, c: AnimCtx) {
  const tail = kid(root, 'tail'); if (tail) tail.yRot = -(c.m.inWater ? 1 : 1.5) * 0.25 * Math.sin(0.3 * c.age);
}
/**
 * ArmadilloModel.setupAnim (AdultArmadilloModel, BabyArmadilloModel): curled up, only the shell (the cube) shows; else the
 * head turns a little and it walks; then rolling up, unrolling and peeking out
 */
export function armadillo(root: ModelPart, c: AnimCtx) {
  const m = c.m as any, body = kid(root, 'body'), rh = kid(root, 'right_hind_leg'), lh = kid(root, 'left_hind_leg'), cube = kid(root, 'cube');
  const head = body ? kid(body, 'head') : undefined, tail = body ? kid(body, 'tail') : undefined;
  if (!body || !rh || !lh || !cube || !head || !tail) return;
  const P = c.m.baby ? 'BabyArmadilloAnimation.ARMADILLO_BABY_' : 'ArmadilloAnimation.ARMADILLO_', hiding = m.hidingInShell();
  body.skipDraw = hiding; lh.visible = rh.visible = tail.visible = !hiding; cube.visible = hiding;
  if (!hiding) {
    head.xRot = Math.min(Math.max(c.headPitch, -22.5), 25) * RAD; head.yRot = Math.min(Math.max(c.headYaw, -32.5), 32.5) * RAD;
    // KeyframeAnimation.applyWalk(pos, speed, 16.5, 2.5)
    keyframes(root, P + 'WALK', Math.trunc(c.pos * 50 * 16.5), Math.min(c.speed * 2.5, 1));
  }
  const a = m.anim ?? {};
  for (const [k, n] of [['rollOut', 'ROLL_OUT'], ['rollUp', 'ROLL_UP'], ['peek', 'PEEK']] as const) { const t = since(a[k], c.age); if (t !== null) keyframes(root, P + n, t); }
}
/**
 * GoatModel.setupAnim (a QuadrupedModel) and BabyGoatModel: the walk, the horns it still has, and the head lowered for a
 * ram (a kid otherwise holds its head tipped down a little)
 */
export function goat(root: ModelPart, c: AnimCtx) {
  const k = (n: string) => kid(root, n), head = k('head'), rh = k('right_hind_leg'), lh = k('left_hind_leg'), rf = k('right_front_leg'), lf = k('left_front_leg');
  if (!head || !rh || !lh || !rf || !lf) return;
  const g = c.m as any, sw = (o: number) => Math.cos(c.pos * 0.6662 + o) * 1.4 * c.speed;
  head.xRot = c.headPitch * RAD; head.yRot = c.headYaw * RAD;
  rh.xRot = sw(0); lh.xRot = sw(Math.PI); rf.xRot = sw(Math.PI); lf.xRot = sw(0);
  const left = head.children.get('left_horn'), right = head.children.get('right_horn');
  if (left) left.visible = g.hasLeftHorn; if (right) right.visible = g.hasRightHorn;
  const ram = g.rammingXHeadRot();
  if (ram !== 0) head.xRot = ram; else if (c.m.baby) head.xRot = Math.PI / 8;
}
/** PolarBearModel.setupAnim (a QuadrupedModel): the walk, and rearing up on the hind legs */
export function polar_bear(root: ModelPart, c: AnimCtx) {
  const k = (n: string) => kid(root, n), head = k('head'), body = k('body'), rh = k('right_hind_leg'), lh = k('left_hind_leg'), rf = k('right_front_leg'), lf = k('left_front_leg');
  if (!head || !body || !rh || !lh || !rf || !lf) return;
  const sw = (o: number) => Math.cos(c.pos * 0.6662 + o) * 1.4 * c.speed;
  head.xRot = c.headPitch * RAD; head.yRot = c.headYaw * RAD;
  rh.xRot = sw(0); lh.xRot = sw(Math.PI); rf.xRot = sw(Math.PI); lf.xRot = sw(0);
  const s = (c.m as any).standScale(c.partial), st = s * s, age = c.m.baby ? 0.5 : 1;
  body.xRot -= st * Math.PI * 0.35; body.y += st * age * 2;
  rf.y -= st * age * 20; rf.z += st * age * 4; rf.xRot -= st * Math.PI * 0.45;
  lf.y = rf.y; lf.z = rf.z; lf.xRot -= st * Math.PI * 0.45;
  head.y -= st * 24; head.z += st * 13; head.xRot += st * Math.PI * 0.15;
}
/** WolfModel.setupAnim (AdultWolfModel, BabyWolfModel): the walk, sitting down, shaking off water, the begging head tilt, the tail */
export function wolf(root: ModelPart, c: AnimCtx) {
  const m = c.m as any, baby = c.m.baby, k = (n: string) => kid(root, n), head = k('head'), body = k('body'), tail = k('tail'), rh = k('right_hind_leg'), lh = k('left_hind_leg'), rf = k('right_front_leg'), lf = k('left_front_leg');
  if (!head || !body || !tail || !rh || !lh || !rf || !lf) return;
  const pos = c.pos, sp = c.speed, shake = m.shakeAnimO + (m.shakeAnim - m.shakeAnimO) * c.partial, age = baby ? 0.5 : 1, angry = m.angry;
  // WolfRenderState.getBodyRollAngle
  const roll = (o: number) => { let t = (shake + o) / 1.8; t = t < 0 ? 0 : t > 1 ? 1 : t; return Math.sin(t * Math.PI) * Math.sin(t * Math.PI * 11) * 0.15 * Math.PI; };
  const headRoll = (m.interestedAngleO + (m.interestedAngle - m.interestedAngleO) * c.partial) * 0.15 * Math.PI;
  tail.yRot = angry ? 0 : Math.cos(pos * 0.6662) * 1.4 * sp;
  if (c.m.data.pose) {
    body.y += 4 * age; body.z -= 2 * age; body.xRot = Math.PI / 4; tail.y += 9 * age; tail.z -= 2 * age;
    rh.y += 6.7 * age; rh.z -= 5 * age; rh.xRot = (Math.PI * 3) / 2; lh.y += 6.7 * age; lh.z -= 5 * age; lh.xRot = (Math.PI * 3) / 2;
    rf.xRot = 5.811947; rf.x += 0.01 * age; rf.y += 1 * age; lf.xRot = 5.811947; lf.x -= 0.01 * age; lf.y += 1 * age;
    if (baby) body.xRot -= Math.PI / 2;
    else { const ub = k('upper_body'); if (ub) { ub.y += 2; ub.xRot = (Math.PI * 2) / 5; ub.yRot = 0; } }
  } else {
    rh.xRot = Math.cos(pos * 0.6662) * 1.4 * sp; lh.xRot = Math.cos(pos * 0.6662 + Math.PI) * 1.4 * sp; rf.xRot = Math.cos(pos * 0.6662 + Math.PI) * 1.4 * sp; lf.xRot = Math.cos(pos * 0.6662) * 1.4 * sp;
  }
  body.zRot = roll(-0.16);
  if (baby) { head.zRot = headRoll + roll(0); tail.zRot = roll(-0.2); }
  else { const rhd = kid(head, 'real_head'), ub = k('upper_body'), rt = kid(tail, 'real_tail'); if (rhd) rhd.zRot = headRoll + roll(0); if (ub) ub.zRot = roll(-0.08); if (rt) rt.zRot = roll(-0.2); }
  head.xRot = c.headPitch * RAD; head.yRot = c.headYaw * RAD;
  tail.xRot = m.tailAngle();
}
/** RabbitModel.setupAnim: the head follows the look unless it is tilting; the hop and the idle head tilt */
export function rabbit(root: ModelPart, c: AnimCtx) {
  const m = c.m, head = kid(root, 'body') && kid(kid(root, 'body')!, 'head'), pre = m.baby ? 'BabyRabbitAnimation.' : 'RabbitAnimation.';
  const hop = since(m.data.hop, c.age), tilt = since(m.data.tilt, c.age);
  if (tilt === null && head) { head.yRot = c.headYaw * RAD; head.xRot = c.headPitch * RAD; }
  if (hop !== null) keyframes(root, pre + 'HOP', hop);
  if (tilt !== null) keyframes(root, pre + 'IDLE_HEAD_TILT', tilt);
}
/** SquidModel.setupAnim: all eight tentacles at the angle of the stroke */
export function squid(root: ModelPart, c: AnimCtx) {
  const s = c.m as any, a = s.oldTentacleAngle + (s.tentacleAngle - s.oldTentacleAngle) * c.partial;
  for (let i = 0; i < 8; i++) { const t = kid(root, 'tentacle' + i); if (t) t.xRot = a; }
}
/** CodModel, SalmonModel, TropicalFish*Model and Pufferfish*Model.setupAnim: the tail beats (harder on land), the fins paddle */
export function fish(root: ModelPart, c: AnimCtx) {
  const m = c.m, t = m.def.type, age = c.age, w = m.inWater;
  if (t === 'pufferfish') {
    const big = (m.data.puff ?? 0) > 0, r = kid(root, big ? 'right_blue_fin' : 'right_fin'), l = kid(root, big ? 'left_blue_fin' : 'left_fin');
    if (r) r.zRot = -0.2 + 0.4 * Math.sin(age * 0.2); if (l) l.zRot = 0.2 - 0.4 * Math.sin(age * 0.2);
    return;
  }
  if (t === 'salmon') { const b = kid(root, 'body_back'); if (b) b.yRot = -(w ? 1 : 1.3) * 0.25 * Math.sin((w ? 1 : 1.7) * 0.6 * age); return; }
  const tail = kid(root, t === 'cod' ? 'tail_fin' : 'tail');
  if (tail) tail.yRot = -(w ? 1 : 1.5) * 0.45 * Math.sin(0.6 * age);
}

/** EndermanModel.setupAnim: half the swing of a humanoid, at most 0.4; the arms come forward to carry a block; the screaming jaw */
export function enderman(root: ModelPart, c: AnimCtx) {
  humanoid(root, c);
  const head = kid(root, 'head'), ra = kid(root, 'right_arm'), la = kid(root, 'left_arm'), rl = kid(root, 'right_leg'), ll = kid(root, 'left_leg');
  if (!head || !ra || !la || !rl || !ll) return;
  const cl = (v: number) => Math.min(Math.max(v, -0.4), 0.4);
  ra.xRot = cl(ra.xRot * 0.5); la.xRot = cl(la.xRot * 0.5); rl.xRot = cl(rl.xRot * 0.5); ll.xRot = cl(ll.xRot * 0.5);
  if (c.m.data.carried) { ra.xRot = -0.5; la.xRot = -0.5; ra.zRot = 0.05; la.zRot = -0.05; }
  if ((c.m as any).creepy) { head.y -= 5; const hat = kid(head, 'hat'); if (hat) hat.y += 5; }
}

/**
 * AbstractPiglinModel and ZombifiedPiglinModel: HumanoidModel's walk and swing, with the arms of a zombie held out
 * (AnimationUtils.animateZombieArms, raised higher when it is after something) and the ears flapping
 */
export function zombified_piglin(root: ModelPart, c: AnimCtx) {
  const head = kid(root, 'head'), body = kid(root, 'body'), ra = kid(root, 'right_arm'), la = kid(root, 'left_arm'), rl = kid(root, 'right_leg'), ll = kid(root, 'left_leg');
  if (!head || !body || !ra || !la || !rl || !ll) return;
  const { pos, speed, m, partial } = c, baby = m.baby;
  head.xRot = c.headPitch * RAD; head.yRot = c.headYaw * RAD;
  rl.xRot = Math.cos(pos * 0.6662) * 1.4 * speed; ll.xRot = Math.cos(pos * 0.6662 + Math.PI) * 1.4 * speed;
  rl.yRot = 0.005; ll.yRot = -0.005; rl.zRot = 0.005; ll.zRot = -0.005;
  // setupAttackAnimation: the body turns with the blow and carries the shoulders round
  const sw = m.swingTime >= 0 ? Math.min((m.swingTime + partial) / 6, 1) : 0, ageScale = baby ? 0.5 : 1;
  if (sw > 0) {
    body.yRot = Math.sin(Math.sqrt(sw) * Math.PI * 2) * 0.2;
    ra.z = Math.sin(body.yRot) * 5 * ageScale; ra.x = -Math.cos(body.yRot) * 5 * ageScale; la.z = -Math.sin(body.yRot) * 5 * ageScale; la.x = Math.cos(body.yRot) * 5 * ageScale;
  }
  // animateZombieArms: a baby holding something keeps its arms down
  const raise = !baby || !m.hand, drop = raise ? -Math.PI / (m.aggressive ? 1.5 : 2.25) : 0;
  const ay = (raise ? 1 : -1) * Math.sin(sw * Math.PI), ax = Math.sin((1 - (1 - sw) * (1 - sw)) * Math.PI);
  const xr = drop + ay * 1.2 - ax * 0.4, yr = 0.1 - ay * 0.6;
  ra.xRot = xr; ra.yRot = raise ? -yr : yr; ra.zRot = 0; la.xRot = xr; la.yRot = raise ? yr : -yr; la.zRot = 0;
  // a spear is held out as the player holds one (HumanoidModel's SPEAR pose), and then the arms are not a zombie's
  if (m.hand?.endsWith('_spear')) {
    ra.xRot = Math.cos(pos * 0.6662 + Math.PI) * speed; ra.zRot = 0; la.xRot = Math.cos(pos * 0.6662) * speed; la.yRot = 0; la.zRot = 0;
    thirdPersonHandUse(ra, head, true, null, 0, false);
  }
  // AnimationUtils.bobModelPart
  ra.zRot += Math.cos(c.age * 0.09) * 0.05 + 0.05; ra.xRot += Math.sin(c.age * 0.067) * 0.05;
  la.zRot -= Math.cos(c.age * 0.09) * 0.05 + 0.05; la.xRot -= Math.sin(c.age * 0.067) * 0.05;
  // the ears: thirty degrees out (five on a baby), flapping with time and the walk
  const le = kid(head, 'left_ear'), re = kid(head, 'right_ear'), def = (baby ? 5 : 30) * RAD, fq = c.age * 0.1 + pos * 0.5, amp = 0.08 + speed * 0.4;
  if (le) le.zRot = -def - Math.cos(fq * 1.2) * amp;
  if (re) re.zRot = def + Math.cos(fq) * amp;
}
/** AnimationUtils.swingWeaponDown: a raised weapon comes down, the other arm swinging along */
function swingWeaponDown(ra: ModelPart, la: ModelPart, attack: number, age: number) {
  const a2 = Math.sin(attack * Math.PI), a1 = Math.sin((1 - (1 - attack) * (1 - attack)) * Math.PI);
  ra.zRot = 0; la.zRot = 0; ra.yRot = Math.PI / 20; la.yRot = -Math.PI / 20;
  ra.xRot = -1.8849558 + Math.cos(age * 0.09) * 0.15 + a2 * 2.2 - a1 * 0.4; la.xRot = Math.cos(age * 0.19) * 0.5 + a2 * 1.2 - a1 * 0.4;
  ra.zRot += Math.cos(age * 0.09) * 0.05 + 0.05; ra.xRot += Math.sin(age * 0.067) * 0.05; la.zRot -= Math.cos(age * 0.09) * 0.05 + 0.05; la.xRot -= Math.sin(age * 0.067) * 0.05;
}
/**
 * PiglinModel.setupAnim (on HumanoidModel and AbstractPiglinModel): the walk, the items in either hand, the swing, the
 * bob of the arms, the ears, then what it is doing: dancing, a weapon raised, a crossbow drawn or held, gold admired
 */
export function piglin(root: ModelPart, c: AnimCtx) {
  const head = kid(root, 'head'), body = kid(root, 'body'), ra = kid(root, 'right_arm'), la = kid(root, 'left_arm'), rl = kid(root, 'right_leg'), ll = kid(root, 'left_leg');
  if (!head || !body || !ra || !la || !rl || !ll) return;
  const { pos, speed, m, partial, age } = c, pose = (m as unknown as { armPose?: string }).armPose ?? 'default';
  head.xRot = c.headPitch * RAD; head.yRot = c.headYaw * RAD;
  ra.xRot = Math.cos(pos * 0.6662 + Math.PI) * 2 * speed * 0.5; la.xRot = Math.cos(pos * 0.6662) * 2 * speed * 0.5;
  rl.xRot = Math.cos(pos * 0.6662) * 1.4 * speed; ll.xRot = Math.cos(pos * 0.6662 + Math.PI) * 1.4 * speed;
  rl.yRot = 0.005; ll.yRot = -0.005; rl.zRot = 0.005; ll.zRot = -0.005;
  ra.yRot = 0; la.yRot = 0;
  // poseRightArm / poseLeftArm: an arm that holds something carries it a little forwards (a spear is held out)
  if (m.hand) ra.xRot = ra.xRot * 0.5 - Math.PI / 10;
  if (m.hand?.endsWith('_spear') && pose !== 'crossbow_hold' && pose !== 'crossbow_charge') thirdPersonHandUse(ra, head, true, null, 0, false);
  if (typeof m.data.offhand === 'string') la.xRot = la.xRot * 0.5 - Math.PI / 10;
  // PiglinModel.setupAttackAnimation: a raised weapon swings down, anything else the usual swing
  const sw = m.swingTime >= 0 ? Math.min((m.swingTime + partial) / 6, 1) : 0;
  if (sw > 0 && pose === 'melee') swingWeaponDown(ra, la, sw, age);
  else if (sw > 0) {
    body.yRot = Math.sin(Math.sqrt(sw) * Math.PI * 2) * 0.2;
    ra.z = Math.sin(body.yRot) * 5; ra.x = -Math.cos(body.yRot) * 5; la.z = -Math.sin(body.yRot) * 5; la.x = Math.cos(body.yRot) * 5;
    ra.yRot += body.yRot; la.yRot += body.yRot; la.xRot += body.yRot;
    let q = 1 - sw; q *= q; q *= q; q = 1 - q;
    ra.xRot -= Math.sin(q * Math.PI) * 1.2 + Math.sin(sw * Math.PI) * -(head.xRot - 0.7) * 0.75; ra.yRot += body.yRot * 2; ra.zRot += Math.sin(sw * Math.PI) * -0.4;
  }
  // AnimationUtils.bobModelPart
  ra.zRot += Math.cos(age * 0.09) * 0.05 + 0.05; ra.xRot += Math.sin(age * 0.067) * 0.05;
  la.zRot -= Math.cos(age * 0.09) * 0.05 + 0.05; la.xRot -= Math.sin(age * 0.067) * 0.05;
  // AbstractPiglinModel: the ears, thirty degrees out (five on a baby), flapping with time and the walk
  const le = kid(head, 'left_ear'), re = kid(head, 'right_ear'), ear = (m.baby ? 5 : 30) * RAD, fq = age * 0.1 + pos * 0.5, amp = 0.08 + speed * 0.4;
  if (le) le.zRot = -ear - Math.cos(fq * 1.2) * amp;
  if (re) re.zRot = ear + Math.cos(fq) * amp;
  if (pose === 'dancing') {
    const d = age / 60;
    if (re) re.zRot = Math.PI / 6 + RAD * Math.sin(d * 30) * 10;
    if (le) le.zRot = -Math.PI / 6 - RAD * Math.cos(d * 30) * 10;
    head.x += Math.sin(d * 10); head.y += Math.sin(d * 40) + 0.4;
    ra.zRot = RAD * (70 + Math.cos(d * 40) * 10); la.zRot = -ra.zRot;
    ra.y += Math.sin(d * 40) * 0.5 - 0.5; la.y += Math.sin(d * 40) * 0.5 + 0.5; body.y += Math.sin(d * 40) * 0.35;
  } else if (pose === 'melee' && sw === 0) ra.xRot = -1.8;
  // AnimationUtils.animateCrossbowHold and animateCrossbowCharge
  else if (pose === 'crossbow_hold') { ra.yRot = -0.3 + head.yRot; la.yRot = 0.6 + head.yRot; ra.xRot = -Math.PI / 2 + head.xRot + 0.1; la.xRot = -1.5 + head.xRot; }
  else if (pose === 'crossbow_charge') {
    ra.yRot = -0.8; ra.xRot = -0.97079635; la.xRot = ra.xRot;
    const a = Math.min(Math.max(m.useTicks, 0), 25) / 25;
    la.yRot = 0.4 + (0.85 - 0.4) * a; la.xRot += (-Math.PI / 2 - la.xRot) * a;
  } else if (pose === 'admiring') { head.xRot = 0.5; head.yRot = 0; la.yRot = 0.5; la.xRot = -0.9; }
}
/** HoglinModel.setupAnim (and BabyHoglinModel): the ears and legs with the walk, the head turned, the headbutt */
export function hoglin(root: ModelPart, c: AnimCtx) {
  const head = kid(root, 'head'); if (!head) return;
  const { pos, speed, m } = c, re = kid(head, 'right_ear'), le = kid(head, 'left_ear');
  if (re) re.zRot = (-Math.PI * 2) / 9 - speed * Math.sin(pos);
  if (le) le.zRot = (Math.PI * 2) / 9 + speed * Math.sin(pos);
  head.yRot = c.headYaw * RAD;
  const t = (m as unknown as { attackAnim?: number }).attackAnim ?? 0, k = 1 - Math.abs(10 - 2 * t) / 10;
  head.xRot = 0.87266463 + (-Math.PI / 9 - 0.87266463) * k;
  if (m.baby) head.y += k * 2.5;
  const rf = kid(root, 'right_front_leg'), lf = kid(root, 'left_front_leg'), rh = kid(root, 'right_hind_leg'), lh = kid(root, 'left_hind_leg');
  const a = Math.cos(pos) * 1.2 * speed, b = Math.cos(pos + Math.PI) * 1.2 * speed;
  if (rf) rf.xRot = a;
  if (lf) lf.xRot = b;
  if (rh) rh.xRot = b;
  if (lh) lh.xRot = a;
}
/** StriderModel.setupAnim (AdultStriderModel, BabyStriderModel): the body sways and bobs, the legs stride, the bristles flow */
export function strider(root: ModelPart, c: AnimCtx) {
  const body = kid(root, 'body'), rl = kid(root, 'right_leg'), ll = kid(root, 'left_leg'); if (!body || !rl || !ll) return;
  const { m, pos, age } = c, sp = Math.min(c.speed, 0.25), ridden = !!(m as unknown as { ridden?: boolean }).ridden;
  body.xRot = ridden ? 0 : c.headPitch * RAD; body.yRot = ridden ? 0 : c.headYaw * RAD;
  body.zRot = 0.1 * Math.sin(pos * 1.5) * 4 * sp;
  ll.xRot = Math.sin(pos * 1.5 * 0.5) * 2 * sp; rl.xRot = Math.sin(pos * 1.5 * 0.5 + Math.PI) * 2 * sp;
  ll.zRot = (Math.PI / 18) * Math.cos(pos * 1.5 * 0.5) * sp; rl.zRot = (Math.PI / 18) * Math.cos(pos * 1.5 * 0.5 + Math.PI) * sp;
  // StriderModel.animateBristle
  const flow = Math.cos(pos * 1.5 + Math.PI) * sp;
  const bristle = (a: ModelPart | undefined, b: ModelPart | undefined, d: ModelPart | undefined, add: (p: ModelPart, r: number) => void) => {
    if (!a || !b || !d) return;
    add(a, flow * 0.6); add(b, flow * 1.2); add(d, flow * 1.3);
    add(a, 0.1 * Math.sin(age * 0.4)); add(b, 0.1 * Math.sin(age * 0.2)); add(d, 0.05 * Math.sin(age * -0.4));
  };
  if (m.baby) {
    body.y = 17.25 - 1 * Math.cos(pos * 1.5) * 2 * sp;
    ll.y = 20 + 2 * Math.sin(pos * 1.5 * 0.5 + Math.PI) * 2 * sp; rl.y = 20 + 2 * Math.sin(pos * 1.5 * 0.5) * 2 * sp;
    bristle(kid(body, 'bristle2'), kid(body, 'bristle1'), kid(body, 'bristle0'), (p, r) => { p.xRot += r; });
  } else {
    bristle(kid(body, 'right_top_bristle'), kid(body, 'right_middle_bristle'), kid(body, 'right_bottom_bristle'), (p, r) => { p.zRot += r; });
    bristle(kid(body, 'left_top_bristle'), kid(body, 'left_middle_bristle'), kid(body, 'left_bottom_bristle'), (p, r) => { p.zRot += r; });
    body.y = 2 - 2 * Math.cos(pos * 1.5) * 2 * sp;
    ll.y = 8 + 2 * Math.sin(pos * 1.5 * 0.5 + Math.PI) * 2 * sp; rl.y = 8 + 2 * Math.sin(pos * 1.5 * 0.5) * 2 * sp;
  }
}
/** GhastModel.animateTentacles: each of the nine tentacles swings on its own phase */
export function ghast(root: ModelPart, c: AnimCtx) {
  for (let i = 0; i < 9; i++) { const t = kid(root, 'tentacle' + i); if (t) t.xRot = 0.2 * Math.sin(c.age * 0.3 + i) + 0.4; }
}
/**
 * NautilusModel.setupAnim: the body turns a little with the head (ten degrees either way at most) and it swims on its
 * keyframes, all the time and faster as it goes; ZombieNautilusCoralModel: the corals only show without armour
 */
export function nautilus(root: ModelPart, c: AnimCtx) {
  const inner = kid(root, 'root'), body = inner && kid(inner, 'body');
  if (body) { body.yRot = Math.min(Math.max(c.headYaw, -10), 10) * RAD; body.xRot = Math.min(Math.max(c.headPitch, -10), 10) * RAD; }
  // KeyframeAnimation.applyWalk(pos + age / 5, speed + 0.2, 2, 3)
  keyframes(root, 'NautilusAnimation.SWIMMING', Math.trunc((c.pos + c.age / 5) * 50 * 2), Math.min((c.speed + 0.2) * 3, 1));
  const corals = find(root, 'corals'); if (corals) corals.visible = !(c.m.data.equip as unknown[] | undefined)?.[1];
}
/**
 * HappyGhastModel.setupAnim: a little smaller in a harness, the tentacles as a ghast's; HappyGhastHarnessModel.setupAnim: the
 * goggles down over its eyes while it carries someone, pushed up otherwise
 */
export function happy_ghast(root: ModelPart, c: AnimCtx) {
  const body = kid(root, 'body');
  if (body) {
    if (c.m.data.body) { body.xScale = 0.9375; body.yScale = 0.9375; body.zScale = 0.9375; }
    ghast(body, c);
  }
  const goggles = kid(root, 'goggles');
  if (goggles) { if ((c.m as { ridden?: boolean }).ridden) { goggles.xRot = 0; goggles.y = 14; } else { goggles.xRot = -0.7854; goggles.y = 9; } }
}
/** BlazeModel.setupAnim: three rings of rods turning at their own speeds and bobbing, and the head */
export function blaze(root: ModelPart, c: AnimCtx) {
  const age = c.age;
  let a = age * Math.PI * -0.1;
  for (let i = 0; i < 4; i++) { const p = kid(root, 'part' + i); if (p) { p.y = -2 + Math.cos((i * 2 + age) * 0.25); p.x = Math.cos(a) * 9; p.z = Math.sin(a) * 9; } a += Math.PI / 2; }
  a = Math.PI / 4 + age * Math.PI * 0.03;
  for (let i = 4; i < 8; i++) { const p = kid(root, 'part' + i); if (p) { p.y = 2 + Math.cos((i * 2 + age) * 0.25); p.x = Math.cos(a) * 7; p.z = Math.sin(a) * 7; } a += Math.PI / 2; }
  a = 0.47123894 + age * Math.PI * -0.05;
  for (let i = 8; i < 12; i++) { const p = kid(root, 'part' + i); if (p) { p.y = 11 + Math.cos((i * 1.5 + age) * 0.5); p.x = Math.cos(a) * 5; p.z = Math.sin(a) * 5; } a += Math.PI / 2; }
  const head = kid(root, 'head'); if (head) { head.yRot = c.headYaw * RAD; head.xRot = c.headPitch * RAD; }
}
/** MagmaCubeModel.setupAnim: the eight slices spread apart as it is stretched */
export function magma_cube(root: ModelPart, c: AnimCtx) {
  const m = c.m as unknown as { oSquish: number; squish: number }, sq = Math.max(0, m.oSquish + (m.squish - m.oSquish) * c.partial);
  for (let i = 0; i < 8; i++) { const p = kid(root, 'cube' + i); if (p) p.y = -(4 - i) * sq * 1.7; }
}

// ---------------- keyframe animations (KeyframeAnimation, from animations.json)
interface Anim { len: number; loop: boolean; bones: Record<string, [number, number[][]][]>; }
let ANIMS: Record<string, Anim> = {};
export function setAnimations(a: Record<string, Anim> | null) { ANIMS = a ?? {}; }
const partCache = new WeakMap<ModelPart, Map<string, ModelPart>>();
/** ModelPart.createPartLookup: any part below the root by name */
function find(root: ModelPart, name: string): ModelPart | undefined {
  let m = partCache.get(root);
  if (!m) { m = new Map(); const walk = (p: ModelPart) => { for (const [k, c] of p.children) { if (!m!.has(k)) m!.set(k, c); walk(c); } }; walk(root); partCache.set(root, m); }
  return m.get(name);
}
const catmull = (t: number, p0: number, p1: number, p2: number, p3: number) => 0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (3 * p1 - p0 - 3 * p2 + p3) * t * t * t);
/** KeyframeAnimation.apply: the animation `millis` after its start, its offsets added to the parts at a share `scale` */
export function keyframes(root: ModelPart, name: string, millis: number, scale = 1) {
  const a = ANIMS[name]; if (!a) return;
  let secs = Math.fround(millis / 1000); if (a.loop) secs = secs % a.len;
  for (const bone in a.bones) {
    const part = find(root, bone); if (!part) continue;
    for (const [target, k] of a.bones[bone]) {
      let lo = 0, len = k.length;
      while (len > 0) { const half = len >> 1, mid = lo + half; if (secs <= k[mid][0]) len = half; else { lo = mid + 1; len -= half + 1; } }
      const prev = Math.max(0, lo - 1), next = Math.min(k.length - 1, prev + 1), a0 = k[prev], a1 = k[next];
      const t = next !== prev ? Math.min(Math.max((secs - a0[0]) / (a1[0] - a0[0]), 0), 1) : 0;
      let x: number, y: number, z: number;
      if (a1[7] === 1) {
        const q0 = k[Math.max(0, prev - 1)], q3 = k[Math.min(k.length - 1, next + 1)];
        x = catmull(t, q0[4], a0[4], a1[4], q3[4]); y = catmull(t, q0[5], a0[5], a1[5], q3[5]); z = catmull(t, q0[6], a0[6], a1[6], q3[6]);
      } else { x = a0[4] + (a1[1] - a0[4]) * t; y = a0[5] + (a1[2] - a0[5]) * t; z = a0[6] + (a1[3] - a0[6]) * t; }
      x *= scale; y *= scale; z *= scale;
      if (target === 0) { part.x += x; part.y += y; part.z += z; }
      else if (target === 1) { part.xRot += x; part.yRot += y; part.zRot += z; }
      else { part.xScale += x; part.yScale += y; part.zScale += z; }
    }
  }
}
/** AnimationState.getTimeInMillis for a state started at a tick (undefined: not running) */
export const since = (start: number | undefined, age: number): number | null => (start === undefined ? null : Math.trunc((age - start) * 50));

/**
 * CamelModel.setupAnim (AdultCamelModel, BabyCamelModel, CamelSaddleModel): the head turns no more than 30 degrees and
 * goes up after a dash, the walk, sitting down, sitting, getting up, the idle twitch and the dash; reins only under a rider
 */
export function camel(root: ModelPart, c: AnimCtx) {
  const m = c.m as any, body = kid(root, 'body'), head = body ? kid(body, 'head') : undefined; if (!head) return;
  const P = c.m.baby ? 'CamelBabyAnimation.CAMEL_BABY_' : 'CamelAnimation.CAMEL_', cl = (v: number, a: number, b: number) => Math.min(Math.max(v, a), b);
  let xr = cl(c.headPitch, -25, 45); const cd = Math.max((m.dashCooldown ?? 0) - c.partial, 0);
  if (cd > 0) xr = cl(xr + (45 * cd) / 55, -25, 70);
  head.yRot = cl(c.headYaw, -30, 30) * RAD; head.xRot = xr * RAD;
  // KeyframeAnimation.applyWalk(pos, speed, 2, 2.5)
  keyframes(root, P + 'WALK', Math.trunc(c.pos * 50 * 2), Math.min(c.speed * 2.5, 1));
  const a = m.anim ?? {};
  for (const [k, n] of [['sit', 'SIT'], ['sitPose', 'SIT_POSE'], ['sitUp', 'STANDUP'], ['idle', 'IDLE'], ['dash', 'DASH']] as const) {
    const t = since(a[k], c.age); if (t !== null) keyframes(root, P + n, t);
  }
  const reins = kid(head, 'reins'); if (reins) reins.visible = c.m.isVehicle;
}
/**
 * CopperGolemModel.setupAnim: the head takes the look; the walk (its own with an item in hand, the arms held up in front while
 * it stands still); the idle head spin and the four chest interactions while they play
 */
export function copper_golem(root: ModelPart, c: AnimCtx) {
  const body = kid(root, 'body'), head = body && kid(body, 'head'); if (!body || !head) return;
  const m = c.m as unknown as { anim?: Record<string, number | undefined> }, P = 'CopperGolemAnimation.COPPER_GOLEM_';
  head.xRot = c.headPitch * RAD; head.yRot = c.headYaw * RAD;
  // KeyframeAnimation.applyWalk(pos, speed, 2, 2.5)
  if (!c.m.hand) keyframes(root, P + 'WALK', Math.trunc(c.pos * 50 * 2), Math.min(c.speed * 2.5, 1));
  else {
    keyframes(root, P + 'WALK_ITEM', Math.trunc(c.pos * 50 * 2), Math.min(c.speed * 2.5, 1));
    // poseHeldItemArmsIfStill
    const ra = kid(body, 'right_arm'), la = kid(body, 'left_arm');
    if (ra && la) {
      ra.xRot = Math.min(ra.xRot, -0.87266463); la.xRot = Math.min(la.xRot, -0.87266463);
      ra.yRot = Math.min(ra.yRot, -0.1134464); la.yRot = Math.max(la.yRot, 0.1134464);
      ra.zRot = Math.min(ra.zRot, -0.064577185); la.zRot = Math.max(la.zRot, 0.064577185);
    }
  }
  const a = m.anim ?? {};
  for (const [k, n] of [['idle', 'IDLE'], ['getItem', 'CHEST_INTERACTION_NOITEM_GET'], ['getNoItem', 'CHEST_INTERACTION_NOITEM_NOGET'], ['dropItem', 'CHEST_INTERACTION_ITEM_DROP'], ['dropNoItem', 'CHEST_INTERACTION_ITEM_NODROP']] as const) {
    const t = since(a[k], c.age); if (t !== null) keyframes(root, P + n, t);
  }
}
/** DolphinModel.setupAnim: the body takes the look; moving, it bobs, and the tail and its fin beat */
export function dolphin(root: ModelPart, c: AnimCtx) {
  const body = kid(root, 'body'); if (!body) return;
  const tail = kid(body, 'tail'), fin = tail ? kid(tail, 'tail_fin') : undefined, m = c.m;
  body.xRot = c.headPitch * RAD; body.yRot = c.headYaw * RAD;
  if (m.vx * m.vx + m.vz * m.vz > 1.0e-7) {
    body.xRot += -0.05 - 0.05 * Math.cos(c.age * 0.3);
    if (tail) tail.xRot = -0.1 * Math.cos(c.age * 0.3);
    if (fin) fin.xRot = -0.2 * Math.cos(c.age * 0.3);
  }
}
/** BatModel.setupAnim: a resting bat turns its head; the flying and resting animations */
export function bat(root: ModelPart, c: AnimCtx) {
  const head = kid(root, 'head');
  if (c.m.data.resting && head) head.yRot = c.headYaw * RAD;
  const fly = since(c.m.data.fly, c.age), rest = since(c.m.data.rest, c.age);
  if (fly !== null) keyframes(root, 'BatAnimation.BAT_FLYING', fly);
  if (rest !== null) keyframes(root, 'BatAnimation.BAT_RESTING', rest);
}

/** SilverfishModel.setupAnim: the segments wriggle from side to side */
export function silverfish(root: ModelPart, c: AnimCtx) {
  const parts: ModelPart[] = [], layers: ModelPart[] = [];
  for (let i = 0; i < 7; i++) { const p = kid(root, 'segment' + i); if (p) parts.push(p); }
  for (let i = 0; i < 3; i++) { const p = kid(root, 'layer' + i); if (p) layers.push(p); }
  if (parts.length < 7 || layers.length < 3) return;
  for (let i = 0; i < 7; i++) {
    parts[i].yRot = Math.cos(c.age * 0.9 + i * 0.15 * Math.PI) * Math.PI * 0.05 * (1 + Math.abs(i - 2));
    parts[i].x = Math.sin(c.age * 0.9 + i * 0.15 * Math.PI) * Math.PI * 0.2 * Math.abs(i - 2);
  }
  layers[0].yRot = parts[2].yRot; layers[1].yRot = parts[4].yRot; layers[1].x = parts[4].x; layers[2].yRot = parts[1].yRot; layers[2].x = parts[1].x;
}
/** EndermiteModel.setupAnim: the four segments wriggle */
export function endermite(root: ModelPart, c: AnimCtx) {
  for (let i = 0; i < 4; i++) {
    const p = kid(root, 'segment' + i); if (!p) continue;
    p.yRot = Math.cos(c.age * 0.9 + i * 0.15 * Math.PI) * Math.PI * 0.01 * (1 + Math.abs(i - 2));
    p.x = Math.sin(c.age * 0.9 + i * 0.15 * Math.PI) * Math.PI * 0.1 * Math.abs(i - 2);
  }
}
/**
 * ArmorStandArmorModel and ArmorStandModel.setupAnim: every part in the stand's pose; the base plate stays square with the
 * world, the arms show only on a stand with arms (the armour models have the posed parts alone)
 */
export function armor_stand(root: ModelPart, c: AnimCtx) {
  const m = c.m as unknown as { pose(p: string): [number, number, number]; yRotO: number; yRot: number; data: Record<string, unknown> };
  const set = (part: ModelPart | undefined, p: [number, number, number]) => { if (part) { part.xRot = p[0] * RAD; part.yRot = p[1] * RAD; part.zRot = p[2] * RAD; } };
  set(kid(root, 'head'), m.pose('head')); set(kid(root, 'body'), m.pose('body'));
  set(kid(root, 'left_arm'), m.pose('left_arm')); set(kid(root, 'right_arm'), m.pose('right_arm'));
  set(kid(root, 'left_leg'), m.pose('left_leg')); set(kid(root, 'right_leg'), m.pose('right_leg'));
  for (const n of ['right_body_stick', 'left_body_stick', 'shoulder_stick']) set(kid(root, n), m.pose('body'));
  const la = kid(root, 'left_arm'), ra = kid(root, 'right_arm'), plate = kid(root, 'base_plate');
  // (the armour layers keep their arms: ArmorStandArmorModel has no such switch)
  if (kid(root, 'base_plate')) { if (la) la.visible = !!m.data.showArms; if (ra) ra.visible = !!m.data.showArms; }
  if (plate) { plate.yRot = -lerpDeg(m.yRotO, m.yRot, c.partial) * RAD; plate.visible = !m.data.noBasePlate; }
}
const lerpDeg = (a: number, b: number, t: number) => { let d = (b - a) % 360; if (d >= 180) d -= 360; if (d < -180) d += 360; return a + d * t; };
/** PhantomModel.setupAnim: the wings beat and the tail sways */
export function phantom(root: ModelPart, c: AnimCtx) {
  const body = kid(root, 'body'); if (!body) return;
  const lw = kid(body, 'left_wing_base'), rw = kid(body, 'right_wing_base'), tail = kid(body, 'tail_base');
  const lt = lw && kid(lw, 'left_wing_tip'), rt = rw && kid(rw, 'right_wing_tip'), tt = tail && kid(tail, 'tail_tip');
  const a = ((c.m as any).flapOffset() + c.age) * 7.448451 * RAD;
  if (lw && rw) { lw.zRot = Math.cos(a) * 16 * RAD; rw.zRot = -lw.zRot; }
  if (lt && rt) { lt.zRot = Math.cos(a) * 16 * RAD; rt.zRot = -lt.zRot; }
  if (tail) tail.xRot = -(5 + Math.cos(a * 2) * 5) * RAD; if (tt) tt.xRot = -(5 + Math.cos(a * 2) * 5) * RAD;
}
/**
 * AbstractEquineModel.setupAnim with HorseModel, DonkeyModel, BabyHorseModel, BabyDonkeyModel and EquineSaddleModel: the
 * walk, the head that grazes and goes up as it rears, the front legs that kick while it stands, the swishing tail; a
 * donkey's or mule's chests, and the reins of the saddle only under a rider
 */
export function equine(root: ModelPart, c: AnimCtx) {
  const m = c.m as any, baby = c.m.baby, body = kid(root, 'body'); if (!body) return;
  const k = (n: string) => kid(root, n) ?? body.children.get(n);
  const hp = k('head_parts'), rh = k('right_hind_leg'), lh = k('left_hind_leg'), rf = k('right_front_leg'), lf = k('left_front_leg'), tail = body.children.get('tail');
  if (!hp || !rh || !lh || !rf || !lf) return;
  const at = (a: number, b: number) => a + (b - a) * c.partial, mix = (d: number, a: number, b: number) => a + d * (b - a);
  const eating = at(m.eatAnimO, m.eatAnim), standing = at(m.standAnimO, m.standAnim), feeding = at(m.mouthAnimO, m.mouthAnim), iSt = 1 - standing;
  // the numbers the baby models have of their own
  const bh = baby && (c.m.def.type === 'horse' || c.m.def.type === 'zombie_horse' || c.m.def.type === 'skeleton_horse'), bd = baby && !bh;
  const legY = bh ? 4 : bd ? 1 : 12, legZ = bh ? 0 : bd ? 0.5 : 4, standAngle = bd ? Math.PI / 3 : Math.PI / 12, legXOff = bd ? 0 : -Math.PI / 3, tailX = bh ? -Math.PI / 2 : bd ? -Math.PI / 4 : 0;
  const yRot = Math.min(Math.max(c.headYaw, -20), 20);
  let hx = c.headPitch * RAD;
  if (c.speed > 0.2) hx += Math.cos(c.pos * 0.8) * 0.15 * c.speed;
  const water = c.m.inWater ? 0.2 : 1, leg1 = Math.cos(water * c.pos * 0.6662 + Math.PI), legX = leg1 * 0.8 * c.speed;
  const headX = (h: number, graze: number) => standing * (Math.PI / 12 + h) + eating * (graze + Math.sin(c.age) * 0.05) + (1 - Math.max(standing, eating)) * (Math.PI / 6 + h + feeding * Math.sin(c.age) * 0.05);
  hp.xRot = headX(hx, 2.1816616);
  hp.yRot = standing * yRot * RAD + (1 - Math.max(standing, eating)) * yRot * RAD;
  // animateHeadPartsPlacement
  if (bd) { hp.y = mix(eating, hp.y, -1.2); hp.z = mix(standing, hp.z, -3.6); }
  else { hp.y += mix(eating, mix(standing, 0, bh ? -2 : -8), bh ? 2 : 7); hp.z = mix(standing, hp.z, -4); }
  body.xRot = standing * (-Math.PI / 4) + iSt * body.xRot;
  lf.y -= legY * standing; lf.z += legZ * standing; rf.y = lf.y; rf.z = lf.z;
  const bob = Math.cos(c.age * 0.6 + Math.PI);
  lh.xRot = standAngle * standing - leg1 * 0.5 * c.speed * iSt; rh.xRot = standAngle * standing + leg1 * 0.5 * c.speed * iSt;
  lf.xRot = (legXOff + bob) * standing + legX * iSt; rf.xRot = (legXOff - bob) * standing - legX * iSt;
  // BabyDonkeyModel.offsetLegPositionWhenStanding
  if (bd) { lh.y = mix(standing, lh.y, -0.3); rh.y = mix(standing, lh.y, -0.3); }
  if (tail) {
    const age = baby ? 0.5 : 1;
    tail.xRot = tailX + Math.PI / 6 + c.speed * 0.75; tail.y += c.speed * age; tail.z += c.speed * 2 * age;
    tail.yRot = m.tailCounter > 0 ? Math.cos(c.age * 0.7) : 0;
  }
  // BabyDonkeyModel.setupAnim: its head keeps a pitch of -30 degrees
  if (bd) hp.xRot = headX(-30 * RAD, Math.PI / 2);
  const lc = body.children.get('left_chest'), rc = body.children.get('right_chest');
  if (lc) lc.visible = !!m.data.chest; if (rc) rc.visible = !!m.data.chest;
  for (const n of ['left_saddle_line', 'right_saddle_line']) { const r = hp.children.get(n); if (r) r.visible = !!m.ridden || c.m.riders.length > 0; }
}
/**
 * AdultFelineModel and BabyFelineModel.setupAnim (cats and ocelots): crouched with the tail low when creeping up, the tail
 * straight out when sprinting, the walk and the sprint, sitting, a cat lying on its side and settling with its head raised
 */
export function feline(root: ModelPart, c: AnimCtx) {
  const m = c.m as any, k = (n: string) => kid(root, n);
  const head = k('head'), body = k('body'), t1 = k('tail1'), t2 = k('tail2'), lh = k('left_hind_leg'), rh = k('right_hind_leg'), lf = k('left_front_leg'), rf = k('right_front_leg');
  if (!head || !body || !t1 || !t2 || !lh || !rh || !lf || !rf) return;
  const baby = c.m.baby, as = baby ? 0.5 : 1, crouch = !!m.data.crouch, sprint = !!m.sprinting, sit = !!m.data.pose;
  const at = (a: number, b: number) => (a ?? 0) + ((b ?? 0) - (a ?? 0)) * c.partial, mix = (d: number, a: number, b: number) => a + d * (b - a);
  const lie = at(m.lieDownO, m.lieDown), lieT = at(m.lieTailO, m.lieTail), relax = at(m.relaxO, m.relax);
  if (crouch) { body.y += 1 * as; head.y += 2 * as; t1.y += 1 * as; t2.y += -4 * as; t2.z += 2 * as; t1.xRot = Math.PI / 2; t2.xRot = Math.PI / 2; }
  else if (sprint) { t2.y = t1.y; t2.z += 2 * as; t1.xRot = Math.PI / 2; t2.xRot = Math.PI / 2; }
  head.xRot = c.headPitch * RAD; head.yRot = c.headYaw * RAD;
  if (!sit) {
    if (!baby) body.xRot = Math.PI / 2;
    const p = c.pos, s = c.speed;
    if (sprint) {
      lh.xRot = Math.cos(p * 0.6662) * s; rh.xRot = Math.cos(p * 0.6662 + 0.3) * s; lf.xRot = Math.cos(p * 0.6662 + Math.PI + 0.3) * s; rf.xRot = Math.cos(p * 0.6662 + Math.PI) * s;
      t2.xRot = 1.7278761 + (Math.PI / 10) * Math.cos(p) * s;
    } else {
      lh.xRot = Math.cos(p * 0.6662) * s; rh.xRot = Math.cos(p * 0.6662 + Math.PI) * s; lf.xRot = Math.cos(p * 0.6662 + Math.PI) * s; rf.xRot = Math.cos(p * 0.6662) * s;
      t2.xRot = 1.7278761 + (crouch ? 0.47123894 : Math.PI / 4) * Math.cos(p) * s;
    }
  } else if (baby) {
    body.xRot += -0.43633232; body.y += 1.25; head.z += 0.75; t1.xRot += 0.5454154; t1.y += 4; t1.z -= 0.9; lh.z -= 0.9; rh.z -= 0.9;
  } else {
    body.xRot = Math.PI / 4; body.y += -4 * as; body.z += 5 * as; head.y += -3.3 * as; head.z += 1 * as;
    t1.y += 8 * as; t1.z += -2 * as; t2.y += 2 * as; t2.z += -0.8 * as; t1.xRot = 1.7278761; t2.xRot = 2.670354;
    lf.xRot = -Math.PI / 20; lf.y += 2 * as; lf.z -= 2 * as; rf.xRot = -Math.PI / 20; rf.y += 2 * as; rf.z -= 2 * as;
    lh.xRot = -Math.PI / 2; lh.y += 3 * as; lh.z -= 4 * as; rh.xRot = -Math.PI / 2; rh.y += 3 * as; rh.z -= 4 * as;
  }
  if (lie > 0) {
    if (!baby) {
      head.zRot = mix(lie, head.zRot, -1.2707963); head.yRot = mix(lie, head.yRot, 1.2707963);
      lf.xRot = -1.2707963; rf.xRot = -0.47079635; rf.zRot = -0.2; rf.x += as; lh.xRot = -0.4; rh.xRot = 0.5; rh.zRot = -0.5; rh.x += 0.8 * as; rh.y += 2 * as;
      t1.xRot = mix(lieT, t1.xRot, 0.8); t2.xRot = mix(lieT, t2.xRot, -0.4);
    } else {
      body.x++; head.xRot = mix(lie, head.xRot, Math.PI / 18); head.zRot = mix(lie, head.zRot, (-Math.PI * 5) / 12); head.x += 1.5; head.y += 0.75; head.z -= 0.5;
      rf.xRot = -Math.PI / 4; rf.x += 3.5; rf.y -= 0.5; lf.xRot = -Math.PI / 2; lf.x += 1.5; lf.y--; lf.z -= 2;
      rh.xRot = (Math.PI * 2) / 9; rh.yRot = Math.PI / 9; rh.zRot = -Math.PI / 9; rh.x += 2.5; rh.y -= 0.25; rh.z += 0.5; lh.x += 1.5; lh.z--;
      t1.xRot = t1.xRot + mix(lieT, t1.xRot, -Math.PI / 6); t1.yRot = t1.yRot + mix(lieT, t1.yRot, 0); t1.zRot = t1.zRot + mix(lieT, t1.zRot, -Math.PI / 18);
      t1.x++; t1.y += 0.5; t1.z -= 0.25;
    }
  }
  if (relax > 0) head.xRot = mix(relax, head.xRot, -0.58177644);
}
/** LlamaModel.setupAnim: the head, the legs at a long stride, the chests when it carries them */
export function llama(root: ModelPart, c: AnimCtx) {
  const k = (n: string) => kid(root, n), head = k('head'), rh = k('right_hind_leg'), lh = k('left_hind_leg'), rf = k('right_front_leg'), lf = k('left_front_leg');
  if (head) { head.xRot = c.headPitch * RAD; head.yRot = c.headYaw * RAD; }
  const p = c.pos * 0.6662, s = 1.4 * c.speed;
  if (rh) rh.xRot = Math.cos(p) * s; if (lh) lh.xRot = Math.cos(p + Math.PI) * s; if (rf) rf.xRot = Math.cos(p + Math.PI) * s; if (lf) lf.xRot = Math.cos(p) * s;
  const chest = !!(c.m as any).data.chest, lc = k('left_chest'), rc = k('right_chest');
  if (lc) lc.visible = chest; if (rc) rc.visible = chest;
}

/** ParrotRenderer.getVariantTexture (the texture of gray is "grey") */
export const parrotTexture = (v: string | undefined) => 'parrot/parrot_' + (v === 'gray' ? 'grey' : v && ['red_blue', 'blue', 'green', 'yellow_blue'].includes(v) ? v : 'red_blue');
export type ParrotPose = 'flying' | 'standing' | 'sitting' | 'party' | 'shoulder';
/** ParrotModel.prepare and setupAnim: the legs and wings of a pose, the beat of the wings and the bob that goes with it, the dance */
export function parrotPose(root: ModelPart, pose: ParrotPose, flapAngle: number, pos: number, speed: number, age: number, headYaw: number, headPitch: number) {
  const head = kid(root, 'head'), body = kid(root, 'body'), tail = kid(root, 'tail'), lw = kid(root, 'left_wing'), rw = kid(root, 'right_wing'), ll = kid(root, 'left_leg'), rl = kid(root, 'right_leg');
  if (!head || !body || !tail || !lw || !rw || !ll || !rl) return;
  if (pose === 'flying') { ll.xRot += (Math.PI * 2) / 9; rl.xRot += (Math.PI * 2) / 9; }
  else if (pose === 'sitting') {
    for (const p of [head, tail, body, lw, rw, ll, rl]) p.y += 1.9;
    tail.xRot += Math.PI / 6; lw.zRot = -0.0873; rw.zRot = 0.0873; ll.xRot += Math.PI / 2; rl.xRot += Math.PI / 2;
  } else if (pose === 'party') { ll.zRot = -Math.PI / 9; rl.zRot = Math.PI / 9; }
  head.xRot = headPitch * RAD; head.yRot = headYaw * RAD;
  if (pose === 'sitting') return;
  if (pose === 'party') {
    const xp = Math.cos(age), yp = Math.sin(age);
    head.x += xp; head.y += yp; head.xRot = 0; head.yRot = 0; head.zRot = Math.sin(age) * 0.4;
    body.x += xp; body.y += yp; tail.x += xp; tail.y += yp;
    lw.zRot = -0.0873 - flapAngle; lw.x += xp; lw.y += yp; rw.zRot = 0.0873 + flapAngle; rw.x += xp; rw.y += yp;
    return;
  }
  if (pose === 'standing') { ll.xRot += Math.cos(pos * 0.6662) * 1.4 * speed; rl.xRot += Math.cos(pos * 0.6662 + Math.PI) * 1.4 * speed; }
  const bob = flapAngle * 0.3;
  head.y += bob; tail.xRot += Math.cos(pos * 0.6662) * 0.3 * speed; tail.y += bob; body.y += bob;
  lw.zRot = -0.0873 - flapAngle; lw.y += bob; rw.zRot = 0.0873 + flapAngle; rw.y += bob; ll.y += bob; rl.y += bob;
}
/** ParrotRenderer.extractRenderState and ParrotModel.getPose: dancing, sitting, flying or standing, and how far the wings are up */
export function parrot(root: ModelPart, c: AnimCtx) {
  const p = c.m as Mob & { flap: number; oFlap: number; flapSpeed: number; oFlapSpeed: number; party: boolean }, t = c.partial;
  const flap = p.oFlap + (p.flap - p.oFlap) * t, fs = p.oFlapSpeed + (p.flapSpeed - p.oFlapSpeed) * t;
  const pose: ParrotPose = p.party ? 'party' : p.data.pose ? 'sitting' : !p.onGround ? 'flying' : 'standing';
  parrotPose(root, pose, (Math.sin(flap) + 1) * fs, c.pos, c.speed, c.age, c.headYaw, c.headPitch);
}

/** ShulkerModel.setupAnim: the lid rises with the peek (bobbing and twisting when wide open), the head turns inside */
export function shulker(root: ModelPart, c: AnimCtx) {
  const m = c.m as Mob & { peekAt(p: number): number }, peek = m.peekAt(c.partial), lid = kid(root, 'lid'), head = kid(root, 'head');
  const f = Math.fround, bs = f(f(0.5 + peek) * f(Math.PI)), s = Math.sin(bs), q = -1 + s;
  const extra = bs > f(Math.PI) ? Math.sin(c.age * 0.1) * 0.7 : 0;
  if (lid) { lid.x = 0; lid.y = 16 + s * 8 + extra; lid.z = 0; lid.yRot = peek > 0.3 ? q * q * q * q * Math.PI * 0.125 : 0; }
  if (head) { head.xRot = m.xRot * RAD; head.yRot = (m.yHeadRot - 180 - m.yBodyRot) * RAD; }
}
/**
 * WitherBossModel.setupAnim: the side heads turned towards their own targets (relative to the body), the middle one with the
 * look, the ribcage and the tail swaying
 */
export function wither(root: ModelPart, c: AnimCtx) {
  const m = c.m as Mob & { yRotHeads: number[]; xRotHeads: number[] }, body = m.yBodyRotO + (((((m.yBodyRot - m.yBodyRotO) % 360) + 540) % 360) - 180) * c.partial;
  const side = (n: string, i: number) => { const h = kid(root, n); if (h) { h.yRot = (m.yRotHeads[i] - body) * RAD; h.xRot = m.xRotHeads[i] * RAD; } };
  side('right_head', 0); side('left_head', 1);
  const anim = Math.cos(c.age * 0.1), rib = kid(root, 'ribcage'), tail = kid(root, 'tail'), head = kid(root, 'center_head');
  if (rib) rib.xRot = (0.065 + 0.05 * anim) * Math.PI;
  if (tail && rib) { tail.x = -2; tail.y = 6.9 + Math.cos(rib.xRot) * 10; tail.z = -0.5 + Math.sin(rib.xRot) * 10; tail.xRot = (0.265 + 0.1 * anim) * Math.PI; }
  if (head) { head.yRot = c.headYaw * RAD; head.xRot = c.headPitch * RAD; }
}
/**
 * IllagerModel.setupAnim (pillager, vindicator, evoker): the walk (or sitting astride a ravager), then the arm pose of
 * AbstractIllager.getArmPose: crossed over the chest, a weapon swung down, both hands up to cast, a crossbow held or drawn,
 * or a cheer
 */
export function illager(root: ModelPart, c: AnimCtx) {
  const head = kid(root, 'head'), hat = head && kid(head, 'hat'), arms = kid(root, 'arms'), ra = kid(root, 'right_arm'), la = kid(root, 'left_arm'), rl = kid(root, 'right_leg'), ll = kid(root, 'left_leg');
  if (!head || !arms || !ra || !la || !rl || !ll) return;
  const { m, pos, speed, age, partial } = c, pose = (m as unknown as { armPose(): string }).armPose?.() ?? 'crossed';
  // (the hat shows on an illusioner only: IllusionerRenderer)
  if (hat) hat.visible = m.def.type === 'illusioner';
  head.yRot = c.headYaw * RAD; head.xRot = c.headPitch * RAD;
  if (m.vehicle) {
    ra.xRot = -Math.PI / 5; ra.yRot = 0; ra.zRot = 0; la.xRot = -Math.PI / 5; la.yRot = 0; la.zRot = 0;
    rl.xRot = -1.4137167; rl.yRot = Math.PI / 10; rl.zRot = 0.07853982; ll.xRot = -1.4137167; ll.yRot = -Math.PI / 10; ll.zRot = -0.07853982;
  } else {
    ra.xRot = Math.cos(pos * 0.6662 + Math.PI) * 2 * speed * 0.5; ra.yRot = 0; ra.zRot = 0;
    la.xRot = Math.cos(pos * 0.6662) * 2 * speed * 0.5; la.yRot = 0; la.zRot = 0;
    rl.xRot = Math.cos(pos * 0.6662) * 1.4 * speed * 0.5; rl.yRot = 0; rl.zRot = 0;
    ll.xRot = Math.cos(pos * 0.6662 + Math.PI) * 1.4 * speed * 0.5; ll.yRot = 0; ll.zRot = 0;
  }
  const sw = m.swingTime >= 0 ? Math.min((m.swingTime + partial) / 6, 1) : 0;
  if (pose === 'attacking') {
    if (!m.hand) {
      // AnimationUtils.animateZombieArms and bobArms
      const ay = Math.sin(sw * Math.PI), ax = Math.sin((1 - (1 - sw) * (1 - sw)) * Math.PI), xr = -Math.PI / 1.5 + ay * 1.2 - ax * 0.4, yr = 0.1 - ay * 0.6;
      ra.xRot = xr; ra.yRot = -yr; ra.zRot = 0; la.xRot = xr; la.yRot = yr; la.zRot = 0;
      ra.zRot += Math.cos(age * 0.09) * 0.05 + 0.05; ra.xRot += Math.sin(age * 0.067) * 0.05; la.zRot -= Math.cos(age * 0.09) * 0.05 + 0.05; la.xRot -= Math.sin(age * 0.067) * 0.05;
    } else swingWeaponDown(ra, la, sw, age);
  } else if (pose === 'spellcasting') {
    ra.z = 0; ra.x = -5; la.z = 0; la.x = 5;
    ra.xRot = Math.cos(age * 0.6662) * 0.25; la.xRot = Math.cos(age * 0.6662) * 0.25;
    ra.zRot = (Math.PI * 3) / 4; la.zRot = (-Math.PI * 3) / 4; ra.yRot = 0; la.yRot = 0;
  } else if (pose === 'bow_and_arrow') {
    ra.yRot = -0.1 + head.yRot; ra.xRot = -Math.PI / 2 + head.xRot; la.xRot = -0.9424779 + head.xRot; la.yRot = head.yRot - 0.4; la.zRot = Math.PI / 2;
  } else if (pose === 'crossbow_hold') { ra.yRot = -0.3 + head.yRot; la.yRot = 0.6 + head.yRot; ra.xRot = -Math.PI / 2 + head.xRot + 0.1; la.xRot = -1.5 + head.xRot; }
  else if (pose === 'crossbow_charge') {
    const max = (m as unknown as { chargeDuration?(): number }).chargeDuration?.() ?? 25;
    ra.yRot = -0.8; ra.xRot = -0.97079635; la.xRot = ra.xRot;
    const a = Math.min(Math.max(m.useTicks + partial, 0), max) / max;
    la.yRot = 0.4 + (0.85 - 0.4) * a; la.xRot += (-Math.PI / 2 - la.xRot) * a;
  } else if (pose === 'celebrating') {
    ra.z = 0; ra.x = -5; ra.xRot = Math.cos(age * 0.6662) * 0.05; ra.zRot = 2.670354; ra.yRot = 0;
    la.z = 0; la.x = 5; la.xRot = Math.cos(age * 0.6662) * 0.05; la.zRot = (-Math.PI * 3) / 4; la.yRot = 0;
  }
  const crossed = pose === 'crossed';
  arms.visible = crossed; la.visible = !crossed; ra.visible = !crossed;
}
/** VexModel.setupAnim: the arms bob out to the sides (forward with the sword in a charge), the wings beat fast */
export function vex(root: ModelPart, c: AnimCtx) {
  const head = find(root, 'head'), body = find(root, 'body'), ra = find(root, 'right_arm'), la = find(root, 'left_arm'), rw = find(root, 'right_wing'), lw = find(root, 'left_wing');
  if (!head || !body || !ra || !la || !rw || !lw) return;
  const { m, age } = c, bob = Math.cos(age * 5.5 * RAD) * 0.1;
  head.yRot = c.headYaw * RAD; head.xRot = c.headPitch * RAD;
  ra.zRot = Math.PI / 5 + bob; la.zRot = -(Math.PI / 5 + bob);
  if (m.data.charging) {
    body.xRot = 0;
    if (!m.hand) { ra.xRot = -1.2217305; ra.yRot = Math.PI / 12; ra.zRot = -0.47123888 - bob; la.xRot = -1.2217305; la.yRot = -Math.PI / 12; la.zRot = 0.47123888 + bob; }
    else { ra.xRot = (Math.PI * 7) / 6; ra.yRot = Math.PI / 12; ra.zRot = -0.47123888 - bob; }
  } else body.xRot = Math.PI / 20;
  lw.yRot = 1.0995574 + Math.cos(age * 45.836624 * RAD) * RAD * 16.2; rw.yRot = -lw.yRot;
  lw.xRot = 0.47123888; lw.zRot = -0.47123888; rw.xRot = 0.47123888; rw.zRot = 0.47123888;
}
/** RavagerModel.setupAnim: the head lunges in a strike, sways when stunned, the jaw drops to roar; the legs with the walk */
export function ravager(root: ModelPart, c: AnimCtx) {
  const neck = kid(root, 'neck'), head = neck && kid(neck, 'head'), mouth = head && kid(head, 'mouth');
  const rh = kid(root, 'right_hind_leg'), lh = kid(root, 'left_hind_leg'), rf = kid(root, 'right_front_leg'), lf = kid(root, 'left_front_leg');
  if (!neck || !head || !mouth || !rh || !lh || !rf || !lf) return;
  const r = c.m as unknown as { stunnedTick: number; attackTick: number; roarTick: number }, p = c.partial;
  const stunned = r.stunnedTick > 0 ? r.stunnedTick - p : 0, attack = r.attackTick > 0 ? r.attackTick - p : 0, roar = r.roarTick > 0 ? (20 - r.roarTick + p) / 20 : 0;
  if (attack > 0) {
    const tw = triangleWave(attack, 10), sc = (1 + tw) * 0.5, hp = sc * sc * sc * 12, yo = hp * Math.sin(neck.xRot);
    neck.z = -6.5 + hp; neck.y = -7 - yo;
    mouth.xRot = attack > 5 ? Math.sin((-4 + attack) / 4) * Math.PI * 0.4 : (Math.PI / 20) * Math.sin((Math.PI * attack) / 10);
  } else {
    const yo = -1 * Math.sin(neck.xRot);
    neck.x = 0; neck.y = -7 - yo; neck.z = 5.5;
    const st = stunned > 0;
    neck.xRot = st ? 0.21991149 : 0; mouth.xRot = Math.PI * (st ? 0.05 : 0.01);
    if (st) neck.x = Math.sin((stunned / 40) * 10) * 3;
    else if (roar > 0) mouth.xRot = (Math.PI / 2) * Math.sin(roar * Math.PI * 0.25);
  }
  head.xRot = c.headPitch * RAD; head.yRot = c.headYaw * RAD;
  const leg = 0.4 * c.speed;
  rh.xRot = Math.cos(c.pos * 0.6662) * leg; lh.xRot = Math.cos(c.pos * 0.6662 + Math.PI) * leg;
  rf.xRot = Math.cos(c.pos * 0.6662 + Math.PI) * leg; lf.xRot = Math.cos(c.pos * 0.6662) * leg;
}
// GuardianModel: the spikes on their stalks, from their place on the layer outwards by the offset
const SPIKE_X = [0, 0, 8, -8, -8, 8, 8, -8, 0, 0, 8, -8], SPIKE_Y = [-8, -8, -8, -8, 0, 0, 0, 0, 8, 8, 8, 8], SPIKE_Z = [8, -8, 0, 0, -8, -8, 8, 8, 8, -8, 0, 0];
/**
 * GuardianModel.setupAnim: the head turns with the look, the spikes come out as it rests (and quiver), the eye looks at
 * what it is after (or the camera), the three parts of the tail beat
 */
export function guardian(root: ModelPart, c: AnimCtx) {
  const head = kid(root, 'head'); if (!head) return;
  const g = c.m as unknown as { spikes: number; spikesO: number; tail: number; tailO: number; beamTarget: { x: number; y: number; z: number; eyeY: number; ox?: number; oy?: number; oz?: number } | null; yHeadRot: number; yHeadRotO: number; xRot: number; xRotO: number };
  const m = c.m, p = c.partial;
  head.yRot = c.headYaw * RAD; head.xRot = c.headPitch * RAD;
  const spikes = g.spikesO + (g.spikes - g.spikesO) * p, withdrawal = (1 - spikes) * 0.55;
  for (let i = 0; i < 12; i++) {
    const s = kid(head, 'spike' + i); if (!s) continue;
    const off = 1 + Math.cos(c.age * 1.5 + i) * 0.01 - withdrawal;
    s.x = SPIKE_X[i] * off; s.y = 16 + SPIKE_Y[i] * off; s.z = SPIKE_Z[i] * off;
  }
  // the eye: up or down to the target's eyes, and across as far as it lies to the side of the look
  const eye = kid(head, 'eye'), t = (g.beamTarget ?? m.world.player) as { x: number; y: number; z: number; eyeY: number; ox?: number; oy?: number; oz?: number };
  if (eye && t) {
    const ex = m.ox + (m.x - m.ox) * p, ey = m.oy + (m.y - m.oy) * p + m.eyeHeight, ez = m.oz + (m.z - m.oz) * p;
    const tx = t.ox !== undefined ? t.ox + (t.x - t.ox) * p : t.x, tz = t.oz !== undefined ? t.oz + (t.z - t.oz) * p : t.z, ty = (t.oy !== undefined ? t.oy + (t.y - t.oy) * p : t.y) + (t.eyeY - t.y);
    eye.y = ty - ey > 0 ? 0 : 1;
    const yr = (g.yHeadRotO + (g.yHeadRot - g.yHeadRotO) * p) * RAD, xr = (g.xRotO + (g.xRot - g.xRotO) * p) * RAD;
    const vx = -Math.sin(yr) * Math.cos(xr), vz = Math.cos(yr) * Math.cos(xr);
    let dx = ex - tx, dz = ez - tz; const l = Math.hypot(dx, dz);
    if (l < 1.0e-4) { dx = 0; dz = 0; } else { dx /= l; dz /= l; }
    // Vec3.yRot(pi / 2)
    const rx = dx * Math.cos(Math.PI / 2) + dz * Math.sin(Math.PI / 2), rz = dz * Math.cos(Math.PI / 2) - dx * Math.sin(Math.PI / 2);
    const dot = vx * rx + vz * rz;
    eye.x = Math.sqrt(Math.abs(dot)) * 2 * Math.sign(dot);
  }
  const swim = g.tailO + (g.tail - g.tailO) * p, t0 = kid(head, 'tail0'), t1 = t0 && kid(t0, 'tail1'), t2 = t1 && kid(t1, 'tail2');
  if (t0) t0.yRot = Math.sin(swim) * Math.PI * 0.05;
  if (t1) t1.yRot = Math.sin(swim) * Math.PI * 0.1;
  if (t2) t2.yRot = Math.sin(swim) * Math.PI * 0.15;
}

/** Mth.rotLerpRad */
const rotLerpRad = (t: number, from: number, to: number) => { let d = (to - from) % (Math.PI * 2); if (d < -Math.PI) d += Math.PI * 2; if (d >= Math.PI) d -= Math.PI * 2; return from + t * d; };
/**
 * BeeModel.setupAnim (AdultBeeModel and BabyBeeModel): the sting shows until it is used; in the air the wings beat and the legs
 * hang, and a calm bee bobs up and down (an adult's antennae with it); curled up to sting, the body turns under
 */
export function bee(root: ModelPart, c: AnimCtx) {
  const m = c.m as Mob & { rollAmount: number; rollAmountO: number };
  const bone = kid(root, 'bone'); if (!bone) return;
  const body = kid(bone, 'body'), rw = kid(bone, 'right_wing'), lw = kid(bone, 'left_wing'), fl = kid(bone, 'front_legs'), ml = kid(bone, 'middle_legs'), bl = kid(bone, 'back_legs');
  if (!body || !rw || !lw || !fl || !ml || !bl) return;
  const st = kid(body, 'stinger'); if (st) st.visible = !m.data.stung;
  // BeeRenderer.extractRenderState: on the ground and (all but) still
  const grounded = m.onGround && m.vx * m.vx + m.vy * m.vy + m.vz * m.vz < 1e-7;
  const angry = (m.data.angerEnd ?? -1) > 0 && (m.data.angerEnd ?? -1) - m.world.gameTime() > 0;
  if (!grounded) {
    const sp = Math.fround(c.age * 120.32113 * (Math.PI / 180));
    rw.yRot = 0; rw.zRot = Math.cos(sp) * Math.PI * 0.15;
    lw.xRot = rw.xRot; lw.yRot = rw.yRot; lw.zRot = -rw.zRot;
    fl.xRot = Math.PI / 4; ml.xRot = Math.PI / 4; bl.xRot = Math.PI / 4;
  }
  if (!angry && !grounded) {
    const s = Math.cos(c.age * 0.18);
    bone.xRot = 0.1 + s * Math.PI * 0.025;
    bone.y -= Math.cos(c.age * 0.18) * 0.9;
    fl.xRot = -s * Math.PI * 0.1 + Math.PI / 8;
    bl.xRot = -s * Math.PI * 0.05 + Math.PI / 4;
    const la = kid(body, 'left_antenna'), ra = kid(body, 'right_antenna');
    if (la) la.xRot = s * Math.PI * 0.03;
    if (ra) ra.xRot = s * Math.PI * 0.03;
  }
  const roll = m.rollAmountO + (m.rollAmount - m.rollAmountO) * c.partial;
  if (roll > 0) bone.xRot = rotLerpRad(roll, bone.xRot, 3.0915928);
}

/**
 * TurtleModel.setupAnim (QuadrupedModel first): on land the flippers paddle sideways (the front ones fast and wide while it
 * digs to lay), in the water they stroke; one carrying eggs shows its belly and sits a pixel higher
 */
export function turtle(root: ModelPart, c: AnimCtx) {
  const head = kid(root, 'head'), rh = kid(root, 'right_hind_leg'), lh = kid(root, 'left_hind_leg'), rf = kid(root, 'right_front_leg'), lf = kid(root, 'left_front_leg');
  if (!head || !rh || !lh || !rf || !lf) return;
  const m = c.m, pos = c.pos, sp = c.speed;
  head.xRot = c.headPitch * RAD; head.yRot = c.headYaw * RAD;
  rh.xRot = Math.cos(pos * 0.6662) * 1.4 * sp; lh.xRot = Math.cos(pos * 0.6662 + Math.PI) * 1.4 * sp;
  rf.xRot = Math.cos(pos * 0.6662 + Math.PI) * 1.4 * sp; lf.xRot = Math.cos(pos * 0.6662) * 1.4 * sp;
  if (!m.inWater && m.onGround) {
    const laying = !!m.data.laying, k = laying ? 4 : 1, amp = laying ? 2 : 1, swingPos = pos * 5;
    const front = Math.cos(k * swingPos), hind = Math.cos(swingPos);
    rf.yRot = -front * 8 * sp * amp; lf.yRot = front * 8 * sp * amp;
    rh.yRot = -hind * 3 * sp; lh.yRot = hind * 3 * sp;
  } else {
    const s = Math.cos(pos * 0.6662 * 0.6) * 0.5 * sp;
    rh.xRot = s; lh.xRot = -s; rf.zRot = -s; lf.zRot = s;
  }
  // AdultTurtleModel: the egg belly
  const belly = kid(root, 'egg_belly');
  if (belly) { belly.visible = !m.baby && !!m.data.egg; if (belly.visible) root.y -= 1; }
}
/**
 * PandaModel.setupAnim (a QuadrupedModel) and BabyPandaModel.animateSitting: the walk; the head shaken while it is unhappy and
 * drawn back for a sneeze; sitting (eating with both paws, or cowering), lying on its back and rolling, the paws waving
 */
export function panda(root: ModelPart, c: AnimCtx) {
  const k = (n: string) => kid(root, n), head = k('head'), body = k('body'), rh = k('right_hind_leg'), lh = k('left_hind_leg'), rf = k('right_front_leg'), lf = k('left_front_leg');
  if (!head || !body || !rh || !lh || !rf || !lf) return;
  const p = c.m as any, age = c.age, lerp = (t: number, a: number, b: number) => a + (b - a) * t, sw = (o: number) => Math.cos(c.pos * 0.6662 + o) * 1.4 * c.speed;
  head.xRot = c.headPitch * RAD; head.yRot = c.headYaw * RAD;
  rh.xRot = sw(0); lh.xRot = sw(Math.PI); rf.xRot = sw(Math.PI); lf.xRot = sw(0);
  const sit = lerp(c.partial, p.sitAmountO, p.sitAmount), back = lerp(c.partial, p.onBackAmountO, p.onBackAmount), roll = c.m.baby ? 0 : lerp(c.partial, p.rollAmountO, p.rollAmount);
  if (p.unhappy > 0) {
    head.yRot = 0.35 * Math.sin(0.6 * age); head.zRot = 0.35 * Math.sin(0.6 * age);
    rf.xRot = -0.75 * Math.sin(0.3 * age); lf.xRot = 0.75 * Math.sin(0.3 * age);
  } else head.zRot = 0;
  if (p.sneezing) {
    const t = p.sneezeCounter as number;
    // (the second part counts in whole fifths, as the model does)
    if (t < 15) head.xRot = (-Math.PI / 4) * t / 14; else if (t < 20) head.xRot = -Math.PI / 4 + (Math.PI / 4) * Math.trunc((t - 15) / 5);
  }
  if (sit > 0) {
    if (c.m.baby) {
      body.xRot = rotLerpRad(sit, body.xRot, Math.PI / 18); body.z = lerp(sit, body.z, -1.5); head.z = lerp(sit, head.z, -11.5); head.y = lerp(sit, head.y, 17.5);
      rf.z = lerp(sit, rf.z, -5); lf.z = lerp(sit, lf.z, -5); rh.z = lerp(sit, rh.z, 3); lh.z = lerp(sit, lh.z, 3);
    } else { body.xRot = rotLerpRad(sit, body.xRot, 1.7407963); head.xRot = rotLerpRad(sit, head.xRot, Math.PI / 2); }
    rf.zRot = -0.27079642; lf.zRot = 0.27079642; rh.zRot = 0.5707964; lh.zRot = -0.5707964;
    if (p.eating) { const e = Math.sin(age * 0.6); head.xRot = Math.PI / 2 + 0.2 * e; rf.xRot = -0.4 - 0.2 * e; lf.xRot = -0.4 - 0.2 * e; }
    if (p.scared) { head.xRot = 2.1707964; rf.xRot = -0.9; lf.xRot = -0.9; }
  } else { rh.zRot = 0; lh.zRot = 0; rf.zRot = 0; lf.zRot = 0; }
  if (back > 0) {
    rh.xRot = -0.6 * Math.sin(age * 0.15); lh.xRot = 0.6 * Math.sin(age * 0.15); rf.xRot = 0.3 * Math.sin(age * 0.25); lf.xRot = -0.3 * Math.sin(age * 0.25);
    head.xRot = rotLerpRad(back, head.xRot, Math.PI / 2);
  }
  if (roll > 0) {
    head.xRot = rotLerpRad(roll, head.xRot, 2.0561945);
    rh.xRot = -0.5 * Math.sin(age * 0.5); lh.xRot = 0.5 * Math.sin(age * 0.5); rf.xRot = 0.5 * Math.sin(age * 0.5); lf.xRot = -0.5 * Math.sin(age * 0.5);
  }
}
/**
 * AdultAxolotlModel.setupAnim: the body turns with the look; swimming, hovering in the water, crawling and lying still on
 * the ground, and playing dead, each by its eased share; the right legs mirror the left ones unless it crawls.
 * BabyAxolotlModel.setupAnim: its keyframe animations, one at a time (the land walk also plays the underwater one)
 */
export function axolotl(root: ModelPart, c: AnimCtx) {
  const m = c.m as any;
  if (c.m.baby) {
    const a = m.babyAnim as { name: string; start: number } | null; if (!a) return;
    const P = 'BabyAxolotlAnimation.', t = since(a.start, c.age) ?? 0;
    // KeyframeAnimation.applyWalk(pos, speed, 15, 30)
    if (a.name === 'walk') { keyframes(root, P + 'AXOLOTL_WALK_FLOOR', Math.trunc(c.pos * 50 * 15), Math.min(c.speed * 30, 1)); keyframes(root, P + 'WALK_FLOOR_UNDERWATER', t); }
    const n = ({ swim: 'BABY_AXOLOTL_SWIM', idle_floor: 'BABY_AXOLOTL_IDLE_FLOOR', idle_water: 'IDLE_UNDERWATER', idle_floor_water: 'IDLE_FLOOR_UNDERWATER', play_dead: 'BABY_AXOLOTL_PLAY_DEAD' } as Record<string, string>)[a.name];
    if (n) keyframes(root, P + n, t);
    return;
  }
  const body = kid(root, 'body'); if (!body) return;
  const head = kid(body, 'head'), tail = kid(body, 'tail'), lh = kid(body, 'left_hind_leg'), rh = kid(body, 'right_hind_leg'), lf = kid(body, 'left_front_leg'), rf = kid(body, 'right_front_leg');
  const top = head ? kid(head, 'top_gills') : undefined, lg = head ? kid(head, 'left_gills') : undefined, rg = head ? kid(head, 'right_gills') : undefined;
  if (!head || !tail || !lh || !rh || !lf || !rf || !top || !lg || !rg) return;
  const age = c.age, dead = m.animDead.factor(c.partial), water = m.animWater.factor(c.partial), ground = m.animGround.factor(c.partial), moving = m.animMoving.factor(c.partial), still = 1 - moving;
  body.yRot += c.headYaw * RAD;
  // setupSwimmingAnimation
  let f = Math.min(moving, water);
  if (f > 1.0e-5) {
    const s = Math.sin(age * 0.33), co = Math.cos(age * 0.33), sway = 0.13 * s;
    body.xRot += (c.headPitch * RAD + sway) * f; head.xRot -= sway * 1.8 * f; body.y -= 0.45 * co * f;
    top.xRot += (-0.5 * s - 0.8) * f; const gy = (0.3 * s + 0.9) * f; lg.yRot += gy; rg.yRot -= gy;
    tail.yRot += 0.3 * Math.cos(age * 0.33 * 0.9) * f;
    lh.xRot += 1.8849558 * f; lh.yRot += -0.4 * s * f; lh.zRot += (Math.PI / 2) * f;
    lf.xRot += 1.8849558 * f; lf.yRot += (-0.2 * co - 0.1) * f; lf.zRot += (Math.PI / 2) * f;
  }
  // setupWaterHoveringAnimation
  f = Math.min(still, water);
  if (f > 1.0e-5) {
    const co = Math.cos(age * 0.075), s = Math.sin(age * 0.075) * 0.15, bx = (-0.15 + 0.075 * co) * f;
    body.xRot += bx; body.y -= s * f; head.xRot -= bx; top.xRot += 0.2 * co * f;
    const gy = (-0.3 * co - 0.19) * f; lg.yRot += gy; rg.yRot -= gy;
    lh.xRot += ((Math.PI * 3) / 4 - co * 0.11) * f; lh.yRot += 0.47123894 * f; lh.zRot += 1.7278761 * f;
    lf.xRot += (Math.PI / 4 - co * 0.2) * f; lf.yRot += 2.042035 * f; tail.yRot += 0.5 * co * f;
  }
  // setupGroundCrawlingAnimation
  f = Math.min(moving, ground);
  if (f > 1.0e-5) {
    const co = Math.cos(age * 0.11), hy = (co * co - 2 * co) / 5, fy = 0.7 * co, ht = 0.09 * co * f;
    head.yRot += ht; tail.yRot += ht;
    const ga = (0.6 - 0.08 * (co * co + 2 * Math.sin(age * 0.11))) * f; top.xRot += ga; lg.yRot -= ga; rg.yRot += ga;
    const hx = 0.9424779 * f, fx = 1.0995574 * f;
    lh.xRot += hx; lh.yRot += (1.5 - hy) * f; lh.zRot += -0.1 * f; lf.xRot += fx; lf.yRot += (Math.PI / 2 - fy) * f;
    rh.xRot += hx; rh.yRot += (-1 - hy) * f; rf.xRot += fx; rf.yRot += (-Math.PI / 2 - fy) * f;
  }
  // setupLayStillOnGroundAnimation
  f = Math.min(still, ground);
  if (f > 1.0e-5) {
    const s = Math.sin(age * 0.09), co = Math.cos(age * 0.09), mv = s * s - 2 * s, mv2 = co * co - 3 * s;
    head.xRot += -0.09 * mv * f; head.zRot += -0.2 * f; tail.yRot += (-0.1 + 0.1 * mv) * f;
    const ga = (0.6 + 0.05 * mv2) * f; top.xRot += ga; lg.yRot -= ga; rg.yRot += ga;
    lh.xRot += 1.1 * f; lh.yRot += 1 * f; lf.xRot += 0.8 * f; lf.yRot += 2.3 * f; lf.zRot -= 0.5 * f;
  }
  // setupPlayDeadAnimation
  if (dead > 1.0e-5) {
    lh.xRot += 1.4137167 * dead; lh.yRot += 1.0995574 * dead; lh.zRot += (Math.PI / 4) * dead;
    lf.xRot += (Math.PI / 4) * dead; lf.yRot += 2.042035 * dead; body.xRot += -0.15 * dead; body.zRot += 0.35 * dead;
  }
  // applyMirrorLegRotations
  const mir = 1 - Math.min(ground, moving);
  if (mir > 1.0e-5) {
    rh.xRot += lh.xRot * mir; rh.yRot += -lh.yRot * mir; rh.zRot += -lh.zRot * mir;
    rf.xRot += lf.xRot * mir; rf.yRot += -lf.yRot * mir; rf.zRot += -lf.zRot * mir;
  }
}
/**
 * AllayModel.setupAnim: the wings beat faster as it flies and tilt back at rest, the body leans into the flight, the arms bob
 * at rest and reach forward round what it holds; dancing, it sways its body and head and now and then spins round twice
 */
export function allay(root: ModelPart, c: AnimCtx) {
  const inner = kid(root, 'root'), head = find(root, 'head'), body = find(root, 'body'), ra = find(root, 'right_arm'), la = find(root, 'left_arm'), rw = find(root, 'right_wing'), lw = find(root, 'left_wing');
  if (!inner || !head || !body || !ra || !la || !rw || !lw) return;
  const m = c.m as unknown as { dancing: boolean; spinning: boolean; holdTicks: number; holdTicksO: number; spinTicks: number; spinTicksO: number };
  const { speed, pos, age, partial } = c;
  const flapAmount = Math.cos(age * 20 * RAD + pos) * Math.PI * 0.15 + speed, bob = age * 9 * RAD, flying = Math.min(speed / 0.3, 1), idle = 1 - flying;
  const holding = (m.holdTicksO + (m.holdTicks - m.holdTicksO) * partial) / 5;
  if (m.dancing) {
    const dance = age * 8 * RAD + speed, spin = (m.spinTicksO + (m.spinTicks - m.spinTicksO) * partial) / 15;
    if (m.spinning) inner.yRot = Math.PI * 4 * spin;
    inner.zRot = Math.cos(dance) * 16 * RAD * (1 - spin);
    head.yRot = Math.cos(dance) * 30 * RAD * (1 - spin); head.zRot = Math.cos(dance) * 14 * RAD * (1 - spin);
  } else { head.xRot = c.headPitch * RAD; head.yRot = c.headYaw * RAD; }
  rw.xRot = 0.43633232 * (1 - flying); rw.yRot = -Math.PI / 4 + flapAmount;
  lw.xRot = 0.43633232 * (1 - flying); lw.yRot = Math.PI / 4 - flapAmount;
  body.xRot = (flying * Math.PI) / 4;
  const armX = holding * (-Math.PI / 3 + (-1.134464 + Math.PI / 3) * flying);
  inner.y += Math.cos(bob) * 0.25 * idle;
  ra.xRot = armX; la.xRot = armX;
  const armBob = 0.43633232 - Math.cos(bob + Math.PI * 1.5) * Math.PI * 0.075 * idle * (1 - holding);
  la.zRot = -armBob; ra.zRot = armBob;
  ra.yRot = 0.27925268 * holding; la.yRot = -0.27925268 * holding;
}
/**
 * CreakingModel.setupAnim: the head follows the look; it walks only while it may move; the blow, the shudder when it is
 * struck, and the twitching of its last two seconds play over that
 */
export function creaking(root: ModelPart, c: AnimCtx) {
  const m = c.m as unknown as { canMove: boolean; attackStart?: number; invulnStart?: number; deathStart?: number };
  const head = find(root, 'head');
  if (head) { head.xRot = c.headPitch * RAD; head.yRot = c.headYaw * RAD; }
  const P = 'CreakingAnimation.CREAKING_';
  // KeyframeAnimation.applyWalk(pos, speed, 1, 1)
  if (m.canMove) keyframes(root, P + 'WALK', Math.trunc(c.pos * 50), Math.min(c.speed, 1));
  for (const [k, n] of [['attackStart', 'ATTACK'], ['invulnStart', 'INVULNERABLE'], ['deathStart', 'DEATH']] as const) { const t = since(m[k], c.age); if (t !== null) keyframes(root, P + n, t); }
}
/**
 * SnifferModel.setupAnim: the head follows the look; it walks, or with its nose to the ground while it searches; the
 * animations of its states (digging, the long sniff, standing up, feeling happy, the sniff of the air) play over that
 */
export function sniffer(root: ModelPart, c: AnimCtx) {
  const m = c.m as unknown as { searching: boolean; anim: Record<string, number | undefined> };
  const head = find(root, 'head');
  if (head) { head.xRot = c.headPitch * RAD; head.yRot = c.headYaw * RAD; }
  const P = 'SnifferAnimation.SNIFFER_';
  // KeyframeAnimation.applyWalk(pos, speed, 9, 100)
  keyframes(root, P + (m.searching ? 'SNIFF_SEARCH' : 'WALK'), Math.trunc(c.pos * 50 * 9), Math.min(c.speed * 100, 1));
  for (const [k, n] of [['digging', 'DIG'], ['sniffing', 'LONGSNIFF'], ['rising', 'STAND_UP'], ['happy', 'HAPPY'], ['scenting', 'SNIFFSNIFF']] as const) { const t = since(m.anim[k], c.age); if (t !== null) keyframes(root, P + n, t); }
}
/**
 * BreezeModel.setupAnim: no turn of the head; the idle whirl of the rods and the gust, then the shot, the slide and the
 * settling after it, the breath in and the leap, each from the tick it started
 */
export function breeze(root: ModelPart, c: AnimCtx) {
  const m = c.m as unknown as { anim: Record<string, number | undefined> };
  for (const [k, n] of [['idle', 'IDLE'], ['shoot', 'SHOOT'], ['slide', 'SLIDE'], ['slideBack', 'SLIDE_BACK'], ['inhale', 'INHALE'], ['longJump', 'JUMP']] as const) { const t = since(m.anim[k], c.age); if (t !== null) keyframes(root, 'BreezeAnimation.' + n, t); }
}
/**
 * WardenModel.setupAnim: the head follows the look, the walk swings its arms and sways its body, it breathes when idle and its
 * tendrils quiver after it hears something; the blow, the sonic boom, digging, coming up, the roar and the sniff play over that
 */
export function warden(root: ModelPart, c: AnimCtx) {
  const m = c.m as unknown as { anim: Record<string, number | undefined>; tendrilAt(p: number): number };
  const head = find(root, 'head'), body = find(root, 'body'), ll = find(root, 'left_leg'), rl = find(root, 'right_leg'), la = find(root, 'left_arm'), ra = find(root, 'right_arm');
  if (!head || !body || !ll || !rl || !la || !ra) return;
  head.xRot = c.headPitch * RAD; head.yRot = c.headYaw * RAD;
  // animateWalk
  const sm = Math.min(0.5, 3 * c.speed), adj = c.pos * 0.8662, co = Math.cos(adj), si = Math.sin(adj), smm = Math.min(0.35, sm);
  head.zRot += 0.3 * si * sm; head.xRot += 1.2 * Math.cos(adj + Math.PI / 2) * smm;
  body.zRot = 0.1 * si * sm; body.xRot = co * smm;
  ll.xRot = co * sm; rl.xRot = Math.cos(adj + Math.PI) * sm;
  la.xRot = -(0.8 * co * sm); la.zRot = 0; ra.xRot = -(0.8 * si * sm); ra.zRot = 0;
  la.yRot = 0; la.z = 1; la.x = 13; la.y = -13; ra.yRot = 0; ra.z = 1; ra.x = -13; ra.y = -13;
  // animateIdlePose
  const wc = Math.cos(c.age * 0.1), ws = Math.sin(c.age * 0.1);
  head.zRot += 0.06 * wc; head.xRot += 0.06 * ws; body.zRot += 0.025 * ws; body.xRot += 0.025 * wc;
  // animateTendrils
  const tx = m.tendrilAt(c.partial) * Math.cos(c.age * 2.25) * Math.PI * Math.fround(0.1), lt = find(root, 'left_tendril'), rt = find(root, 'right_tendril');
  if (lt) lt.xRot = tx; if (rt) rt.xRot = -tx;
  for (const [k, n] of [['attack', 'ATTACK'], ['sonicBoom', 'SONIC_BOOM'], ['dig', 'DIG'], ['emerge', 'EMERGE'], ['roar', 'ROAR'], ['sniff', 'SNIFF']] as const) { const t = since(m.anim[k], c.age); if (t !== null) keyframes(root, 'WardenAnimation.WARDEN_' + n, t); }
}
