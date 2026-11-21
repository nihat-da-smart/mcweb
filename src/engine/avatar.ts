// The player's own body, seen from a detached camera (F5): AvatarRenderer with PlayerModel (HumanoidModel.setupAnim),
// the held items of ItemInHandLayer, and the body rotation and walk cycle LivingEntity keeps per tick.
import type { Game } from './game';
import { lightWord, type DynBatch } from './dynamic';
import { EntityBatches, NO_CULL, OV_HURT, OV_NONE, type ModelPart, type Sink } from './geom';
import { Pose } from './pose';

const RAD = Math.PI / 180;
const wrap = (v: number) => { let d = v % 360; if (d >= 180) d -= 360; if (d < -180) d += 360; return d; };
const lerp = (t: number, a: number, b: number) => a + (b - a) * t;
/** Mth.rotLerpRad */
const rotLerpRad = (t: number, from: number, to: number) => { let d = (to - from) % (Math.PI * 2); if (d < -Math.PI) d += Math.PI * 2; if (d >= Math.PI) d -= Math.PI * 2; return from + t * d; };
/** LivingEntityRenderer.sleepDirectionToRotation */
const SLEEP_ROT: Record<string, number> = { south: 90, west: 0, north: 270, east: 180 };
const STEP: Record<string, [number, number]> = { north: [0, -1], south: [0, 1], west: [-1, 0], east: [1, 0] };

export class Avatar {
  private bodyRot = 0; private bodyRotO = 0; private walkPos = 0; private walkSpeed = 0; private walkSpeedO = 0; private swim = 0; private swimO = 0; private ticks = 0; private started = false;
  private pose = new Pose(); private sink: Sink = { batch: null as unknown as DynBatch, r: 1, g: 1, b: 1, a: 1, light: 0 };
  /** once per game tick, after the player moved */
  tick(g: Game) {
    const p = g.player;
    if (!this.started) { this.started = true; this.bodyRot = this.bodyRotO = p.yaw; }
    this.ticks++;
    // LivingEntity.tick: the body turns towards where the player walks, and never more than 50 degrees away from the head
    const xd = p.x - p.ox, zd = p.z - p.oz, side = xd * xd + zd * zd;
    let target = this.bodyRot;
    if (side > 0.0025000002) {
      const dir = (Math.atan2(zd, xd) * 180) / Math.PI - 90, diff = Math.abs(wrap(p.yaw) - dir);
      target = diff > 95 && diff < 265 ? dir - 180 : dir;
    }
    if (g.hand.swingProgress(1) > 0) target = p.yaw;
    this.bodyRotO = this.bodyRot;
    this.bodyRot += wrap(target - this.bodyRot) * 0.3;
    const head = wrap(p.yaw - this.bodyRot);
    if (Math.abs(head) > 50) this.bodyRot += head - Math.sign(head) * 50;
    while (this.bodyRot - this.bodyRotO < -180) this.bodyRotO -= 360;
    while (this.bodyRot - this.bodyRotO >= 180) this.bodyRotO += 360;
    // WalkAnimationState.update
    this.walkSpeedO = this.walkSpeed;
    this.walkSpeed += (Math.min(Math.sqrt(side) * 4, 1) - this.walkSpeed) * 0.4; this.walkPos += this.walkSpeed;
    // LivingEntity.updateSwimAmount
    this.swimO = this.swim; this.swim = p.pose === 'swim' ? Math.min(1, this.swim + 0.09) : Math.max(0, this.swim - 0.09);
  }
  draw(g: Game, out: EntityBatches, items: DynBatch, cx: number, cy: number, cz: number, partial: number, light: number) {
    const M = g.entityModels, p = g.player, sv = g.survival;
    if (!M.has('player#main') || (sv.dead && sv.deathTime >= 20)) return;
    const root = M.get('player#main'), P = this.pose, asleep = g.sleep.sleeping, crouch = p.crouching && !asleep;
    const x = p.ox + (p.x - p.ox) * partial, y = p.oy + (p.y - p.oy) * partial, z = p.oz + (p.z - p.oz) * partial;
    const bodyRot = lerp(partial, this.bodyRotO, this.bodyRot), headYaw = wrap(p.yaw - bodyRot), xRot = p.pitch, swim = lerp(partial, this.swimO, this.swim);
    P.reset(); P.translate(x - cx, y - cy, z - cz);
    // AvatarRenderer.getRenderOffset, then LivingEntityRenderer.submit
    if (crouch) P.translate(0, -2 / 16, 0);
    if (asleep) { const st = STEP[g.sleep.facing] ?? [0, 0]; P.translate(-st[0] * 0.1, 0, -st[1] * 0.1); }
    if (!asleep) P.rotate(1, 180 - bodyRot);
    if (sv.dead) P.rotate(2, Math.min(Math.sqrt(Math.max(((sv.deathTime + partial - 1) / 20) * 1.6, 0)), 1) * 90);
    else if (asleep) { P.rotate(1, SLEEP_ROT[g.sleep.facing] ?? bodyRot); P.rotate(2, 90); P.rotate(1, 270); }
    if (swim > 0 && !asleep) { P.rotate(0, lerp(swim, 0, p.inWater ? -90 - xRot : -90)); if (p.pose === 'swim') P.translate(0, -1, 0.3); }
    P.scale(-1, -1, 1); P.scale(0.9375, 0.9375, 0.9375); P.translate(0, -1.501, 0);

    // HumanoidModel.setupAnim
    root.resetAll();
    const head = root.child('head'), body = root.child('body'), ra = root.child('right_arm'), la = root.child('left_arm'), rl = root.child('right_leg'), ll = root.child('left_leg');
    const alive = !sv.dead, pos = alive ? this.walkPos - this.walkSpeed * (1 - partial) : 0, speed = alive ? Math.min(lerp(partial, this.walkSpeedO, this.walkSpeed), 1) : 0;
    head.xRot = xRot * RAD; head.yRot = headYaw * RAD;
    ra.xRot = Math.cos(pos * 0.6662 + Math.PI) * 2 * speed * 0.5; la.xRot = Math.cos(pos * 0.6662) * 2 * speed * 0.5;
    rl.xRot = Math.cos(pos * 0.6662) * 1.4 * speed; ll.xRot = Math.cos(pos * 0.6662 + Math.PI) * 1.4 * speed;
    rl.yRot = 0.005; ll.yRot = -0.005; rl.zRot = 0.005; ll.zRot = -0.005;
    // arm poses: an arm that holds something is raised a little (the off hand's arm is posed first)
    const main = sv.inv.items[sv.inv.selected], off = sv.inv.items[40];
    if (off) la.xRot = la.xRot * 0.5 - Math.PI / 10; la.yRot = 0;
    if (main) ra.xRot = ra.xRot * 0.5 - Math.PI / 10; ra.yRot = 0;
    // setupAttackAnimation
    const sw = g.hand.swingProgress(partial), left = g.hand.swingHand === 1;
    if (sw > 0) {
      body.yRot = Math.sin(Math.sqrt(sw) * Math.PI * 2) * 0.2 * (left ? -1 : 1);
      ra.z = Math.sin(body.yRot) * 5; ra.x = -Math.cos(body.yRot) * 5; la.z = -Math.sin(body.yRot) * 5; la.x = Math.cos(body.yRot) * 5;
      ra.yRot += body.yRot; la.yRot += body.yRot; la.xRot += body.yRot;
      const q = 1 - sw, aa = Math.sin((1 - q * q * q * q) * Math.PI), bb = Math.sin(sw * Math.PI) * -(head.xRot - 0.7) * 0.75, arm = left ? la : ra;
      arm.xRot -= aa * 1.2 + bb; arm.yRot += body.yRot * 2; arm.zRot += Math.sin(sw * Math.PI) * -0.4;
    }
    if (crouch) { body.xRot = 0.5; ra.xRot += 0.4; la.xRot += 0.4; rl.z += 4; ll.z += 4; head.y += 4.2; body.y += 3.2; la.y += 3.2; ra.y += 3.2; }
    // AnimationUtils.bobModelPart
    const age = this.ticks + partial;
    ra.zRot += Math.cos(age * 0.09) * 0.05 + 0.05; ra.xRot += Math.sin(age * 0.067) * 0.05;
    la.zRot -= Math.cos(age * 0.09) * 0.05 + 0.05; la.xRot -= Math.sin(age * 0.067) * 0.05;
    if (swim > 0) this.swimAnim(head, ra, la, rl, ll, pos, swim, sw > 0 ? (left ? 1 : 0) : -1, sv.usingItem);

    const s = this.sink;
    s.batch = out.get('player/wide/steve', NO_CULL, sv.hurtTime > 0 || sv.dead ? OV_HURT : OV_NONE); s.light = lightWord(light); s.r = s.g = s.b = s.a = 1;
    root.render(P, s);
    // ItemInHandLayer: what the hands hold, in the pose of each arm
    const held = (arm: ModelPart, id: string, leftArm: boolean) => {
      P.push(); root.transform(P); arm.transform(P);
      P.rotate(0, -90); P.rotate(1, 180); P.translate((leftArm ? -1 : 1) / 16, 2 / 16, -10 / 16);
      g.hand.emitHeld(P, items, out, id, leftArm, light);
      P.pop();
    };
    if (main) held(ra, main.id, false);
    if (off) held(la, off.id, true);
  }
  /** HumanoidModel.setupSwimAnimation; `swingArm` is 0 right, 1 left, -1 none */
  private swimAnim(head: ModelPart, ra: ModelPart, la: ModelPart, rl: ModelPart, ll: ModelPart, pos: number, swim: number, swingArm: number, using: boolean) {
    head.xRot = rotLerpRad(swim, head.xRot, -Math.PI / 4);
    const sp = pos % 26, rs = swingArm !== 0 ? swim : 0, ls = swingArm !== 1 ? swim : 0, quad = (v: number) => -65 * v + v * v;
    if (!using) {
      if (sp < 14) {
        la.xRot = rotLerpRad(ls, la.xRot, 0); ra.xRot = lerp(rs, ra.xRot, 0);
        la.yRot = rotLerpRad(ls, la.yRot, Math.PI); ra.yRot = lerp(rs, ra.yRot, Math.PI);
        la.zRot = rotLerpRad(ls, la.zRot, Math.PI + (1.8707964 * quad(sp)) / quad(14)); ra.zRot = lerp(rs, ra.zRot, Math.PI - (1.8707964 * quad(sp)) / quad(14));
      } else if (sp < 22) {
        const k = (sp - 14) / 8;
        la.xRot = rotLerpRad(ls, la.xRot, (Math.PI / 2) * k); ra.xRot = lerp(rs, ra.xRot, (Math.PI / 2) * k);
        la.yRot = rotLerpRad(ls, la.yRot, Math.PI); ra.yRot = lerp(rs, ra.yRot, Math.PI);
        la.zRot = rotLerpRad(ls, la.zRot, 5.012389 - 1.8707964 * k); ra.zRot = lerp(rs, ra.zRot, 1.2707963 + 1.8707964 * k);
      } else if (sp < 26) {
        const k = (sp - 22) / 4;
        la.xRot = rotLerpRad(ls, la.xRot, Math.PI / 2 - (Math.PI / 2) * k); ra.xRot = lerp(rs, ra.xRot, Math.PI / 2 - (Math.PI / 2) * k);
        la.yRot = rotLerpRad(ls, la.yRot, Math.PI); ra.yRot = lerp(rs, ra.yRot, Math.PI);
        la.zRot = rotLerpRad(ls, la.zRot, Math.PI); ra.zRot = lerp(rs, ra.zRot, Math.PI);
      }
    }
    ll.xRot = lerp(swim, ll.xRot, 0.3 * Math.cos(pos * 0.33333334 + Math.PI)); rl.xRot = lerp(swim, rl.xRot, 0.3 * Math.cos(pos * 0.33333334));
  }
}
