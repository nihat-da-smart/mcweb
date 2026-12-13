// The player's own body, seen from a detached camera (F5): AvatarRenderer with PlayerModel (HumanoidModel.setupAnim),
// the held items of ItemInHandLayer, and the body rotation and walk cycle LivingEntity keeps per tick.
import { trimTexture } from './armor';
import type { Game } from './game';
import { lightWord, type DynBatch } from './dynamic';
import { CULL, EntityBatches, NO_CULL, OV_HURT, OV_NONE, PARTICLE, GLINT, GLINT_ARMOR, glintSettings, glintMatrix, quatMul, quatAxis, type ModelPart, type Sink } from './geom';
import { Pose } from './pose';
import { LegacyRandom } from '../gen/random';
import { parrotPose, parrotTexture } from './mobanim';
import { chargeLook } from './hand';
import { thirdPersonAttackHand, thirdPersonAttackItem, thirdPersonHandUse, thirdPersonUseItem } from './spearanim';

const RAD = Math.PI / 180;
const wrap = (v: number) => { let d = v % 360; if (d >= 180) d -= 360; if (d < -180) d += 360; return d; };
const lerp = (t: number, a: number, b: number) => a + (b - a) * t;
/** Mth.rotLerpRad */
const rotLerpRad = (t: number, from: number, to: number) => { let d = (to - from) % (Math.PI * 2); if (d < -Math.PI) d += Math.PI * 2; if (d >= Math.PI) d -= Math.PI * 2; return from + t * d; };
/** LivingEntityRenderer.sleepDirectionToRotation */
const SLEEP_ROT: Record<string, number> = { south: 90, west: 0, north: 270, east: 180 };
const STEP: Record<string, [number, number]> = { north: [0, -1], south: [0, 1], west: [-1, 0], east: [1, 0] };
/** the armour slots in the order HumanoidArmorLayer draws them: inventory slot, model layer, equipment layer type */
const ARMOR_LAYERS: [number, string, string][] = [[38, 'player#chestplate', 'humanoid'], [37, 'player#leggings', 'humanoid_leggings'], [36, 'player#boots', 'humanoid'], [39, 'player#helmet', 'humanoid']];
const ARMOR_NAMES = ['feet', 'legs', 'chest', 'head'];

export class Avatar {
  /** the body's turn between ticks (LivingEntity.yBodyRot), for what hangs from the player (the rope of a lead) */
  bodyYaw(partial: number): number { return this.bodyRotO + (this.bodyRot - this.bodyRotO) * partial; }
  private bodyRot = 0; private bodyRotO = 0; private walkPos = 0; private walkSpeed = 0; private walkSpeedO = 0; private swim = 0; private swimO = 0; private ticks = 0; private started = false;
  private pose = new Pose(); private sink: Sink = { batch: null as unknown as DynBatch, r: 1, g: 1, b: 1, a: 1, light: 0 };
  /** ElytraAnimationState: the spread of the wings; the motion of the tick before (AvatarRenderState.deltaMovementOnPreviousTick) */
  private eX = Math.PI / 12; private eY = 0; private eZ = -Math.PI / 12; private eXO = this.eX; private eYO = 0; private eZO = this.eZ;
  private vPrev = [0, 0, 0]; private vNow = [0, 0, 0];
  /** ClientAvatarState: the cloak that trails the player (from the world's origin at first) */
  private xCloak = 0; private yCloak = 0; private zCloak = 0; private xCloakO = 0; private yCloakO = 0; private zCloakO = 0;
  /** once per game tick, after the player moved */
  tick(g: Game) {
    const p = g.player;
    // ClientAvatarState.moveCloak (AbstractClientPlayer.tick, before the player moves: towards where it was at the start of
    // the tick), a quarter of the way, and there at once from more than ten blocks off
    this.xCloakO = this.xCloak; this.yCloakO = this.yCloak; this.zCloakO = this.zCloak;
    const cdx = p.ox - this.xCloak, cdy = p.oy - this.yCloak, cdz = p.oz - this.zCloak;
    if (cdx > 10 || cdx < -10) this.xCloak = this.xCloakO = p.ox; else this.xCloak += cdx * 0.25;
    if (cdy > 10 || cdy < -10) this.yCloak = this.yCloakO = p.oy; else this.yCloak += cdy * 0.25;
    if (cdz > 10 || cdz < -10) this.zCloak = this.zCloakO = p.oz; else this.zCloak += cdz * 0.25;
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
    // AbstractHorse.positionRider: a rider's body turns with the horse
    const mount = p.vehicle as { yBodyRot?: number } | null;
    if (mount && typeof mount.yBodyRot === 'number') this.bodyRot = mount.yBodyRot;
    // AbstractBoat.clampRotation: in a boat the body faces the bow
    const boat = g.boats?.riding(); if (boat) this.bodyRot = boat.yRot;
    while (this.bodyRot - this.bodyRotO < -180) this.bodyRotO -= 360;
    while (this.bodyRot - this.bodyRotO >= 180) this.bodyRotO += 360;
    // WalkAnimationState.update
    this.walkSpeedO = this.walkSpeed;
    // (a passenger's legs are still: LivingEntity.calculateEntityAnimation stops the walk)
    if (p.vehicle) this.walkSpeed = 0; else { this.walkSpeed += (Math.min(Math.sqrt(side) * 4, 1) - this.walkSpeed) * 0.4; this.walkPos += this.walkSpeed; }
    // LivingEntity.updateSwimAmount
    this.swimO = this.swim; this.swim = p.pose === 'swim' ? Math.min(1, this.swim + 0.09) : Math.max(0, this.swim - 0.09);
    // ElytraAnimationState.tick: spread out while gliding (swept back the steeper the dive), tucked in while sneaking
    this.eXO = this.eX; this.eYO = this.eY; this.eZO = this.eZ;
    const f = Math.fround;
    let tx = f(Math.PI / 12), tz = f(-Math.PI / 12), ty = 0;
    if (p.fallFlying) {
      let ratio = 1;
      if (p.vy < 0) { const l = Math.hypot(p.vx, p.vy, p.vz); ratio = f(1 - Math.pow(-p.vy / l, 1.5)); }
      tx = f(Math.PI / 12) + ratio * (f(Math.PI / 9) - f(Math.PI / 12)); tz = f(-Math.PI / 12) + ratio * (f(-Math.PI / 2) - f(-Math.PI / 12));
    } else if (p.crouching) { tx = f((Math.PI * 2) / 9); tz = f(-Math.PI / 4); ty = f(0.08726646); }
    this.eX += (tx - this.eX) * f(0.3); this.eY += (ty - this.eY) * f(0.3); this.eZ += (tz - this.eZ) * f(0.3);
    this.vPrev = this.vNow; this.vNow = [p.vx, p.vy, p.vz];
  }
  /**
   * `gui`: drawn into a screen (InventoryScreen.extractEntityInInventoryFollowsMouse) with the pose of the picture and
   * the turn toward the mouse in place of the place and look of the player
   */
  draw(g: Game, out: EntityBatches, items: DynBatch, cx: number, cy: number, cz: number, partial: number, light: number, gui: { m: number[]; bodyRot: number; headYaw: number; xRot: number } | null = null) {
    const M = g.entityModels, p = g.player, sv = g.survival;
    if (!M.has('player#main') || (sv.dead && sv.deathTime >= 20)) return;
    const P = this.pose, asleep = g.sleep.sleeping, crouch = p.crouching && !asleep;
    const x = p.ox + (p.x - p.ox) * partial, y = p.oy + (p.y - p.oy) * partial, z = p.oz + (p.z - p.oz) * partial;
    const bodyRot = gui ? gui.bodyRot : lerp(partial, this.bodyRotO, this.bodyRot), headYaw = gui ? gui.headYaw : wrap(p.yaw - bodyRot), xRot = gui ? gui.xRot : p.pitch, swim = lerp(partial, this.swimO, this.swim);
    P.reset(); if (gui) P.m = gui.m.slice(); else P.translate(x - cx, y - cy, z - cz);
    // AvatarRenderer.getRenderOffset, then LivingEntityRenderer.submit (all of it the player's scale: getScale)
    const sc = p.scale;
    if (crouch) P.translate(0, (sc * -2) / 16, 0);
    if (asleep) { const st = STEP[g.sleep.facing] ?? [0, 0]; P.translate(-st[0] * 0.1, 0, -st[1] * 0.1); }
    if (sc !== 1 && !gui) P.scale(sc, sc, sc);
    if (!asleep) P.rotate(1, 180 - bodyRot);
    // (LivingEntityRenderer.setupRotations: a riptide spin turns the body to lie along the look and whirls it about that line)
    const spin = p.spinTicks > 0 && !gui;
    if (sv.dead) P.rotate(2, Math.min(Math.sqrt(Math.max(((sv.deathTime + partial - 1) / 20) * 1.6, 0)), 1) * 90);
    else if (spin) { P.rotate(0, -90 - xRot); P.rotate(1, (this.ticks + partial) * -75); }
    else if (asleep) { P.rotate(1, SLEEP_ROT[g.sleep.facing] ?? bodyRot); P.rotate(2, 90); P.rotate(1, 270); }
    // AvatarRenderer.setupRotations: gliding, the body tips forward along the look (over the first second) and rolls into the turn
    if (p.fallFlying && !gui && !asleep && !sv.dead) {
      const t = p.fallFlyTicks + partial, sc = Math.min(Math.max((t * t) / 100, 0), 1);
      if (!spin) P.rotate(0, sc * (-90 - xRot));
      const mx = lerp(partial, this.vPrev[0], this.vNow[0]), mz = lerp(partial, this.vPrev[2], this.vNow[2]), look = p.look(), lh = Math.hypot(look[0], look[2]), mh = Math.hypot(mx, mz);
      if (mh * mh > 1.0e-5 && lh * lh > 1.0e-5) {
        const dot = (mx / mh) * (look[0] / lh) + (mz / mh) * (look[2] / lh), sign = mx * look[2] - mz * look[0];
        P.rotateRad(1, Math.sign(sign) * Math.acos(Math.min(1, Math.abs(dot))));
      }
    } else if (swim > 0 && !asleep) { P.rotate(0, lerp(swim, 0, p.inWater ? -90 - xRot : -90)); if (p.pose === 'swim') P.translate(0, -1, 0.3); }
    P.scale(-1, -1, 1); P.scale(0.9375, 0.9375, 0.9375); P.translate(0, -1.501, 0);

    // HumanoidModel.setupAnim, for the body and again for every piece of armour (they are models of their own)
    const alive = !sv.dead, pos = alive ? this.walkPos - this.walkSpeed * (1 - partial) : 0, speed = alive ? Math.min(lerp(partial, this.walkSpeedO, this.walkSpeed), 1) : 0;
    // (Player.getMainArm: the main hand option puts the main hand's item in the right or the left arm; the arm that
    // attacks is the arm of the hand that swings)
    const mainRight = g.options.mainHand !== 'left';
    const main = sv.inv.items[sv.inv.selected], off = sv.inv.items[40], sw = g.hand.swingProgress(partial), left = (g.hand.swingHand === 0) !== mainRight, age = this.ticks + partial;
    // AvatarRenderer.getArmPose: an arm that holds something is raised a little; the one that uses an item shows it
    // (a bow takes both arms, and then the other one just carries)
    // (a loaded crossbow is held up to aim unless the player swings; one being charged is drawn with both hands)
    const using = sv.usingItem ? sv.useHand : -1, kind = sv.useKind, swinging = g.hand.isSwinging;
    // (a spear is held pointing along the look, and so is anything that stabs, HumanoidMobRenderer.usesSpearPose)
    const stab = swinging && g.hand.swingType === 'stab';
    const armPose = (st: typeof main, hand: number) => !st ? 'empty' : !swinging && st.id === 'crossbow' && chargeLook(st) !== -1 ? 'crossbow_hold'
      : using === hand && kind === 'block' ? 'block' : using === hand && kind === 'bow' ? 'bow' : using === hand && kind === 'crossbow' ? 'crossbow_charge'
      : using === hand && kind === 'spear' ? 'spear' : using === hand && kind === 'spyglass' ? 'spyglass' : using === hand && kind === 'trident' ? 'trident'
      : using === hand && kind === 'horn' ? 'toot_horn' : using === hand && kind === 'brush' ? 'brush'
      : (stab && g.hand.swingHand === hand) || sv.items.inTag(st.id, 'spears') ? 'spear' : 'item';
    const TWO_HANDED = ['bow', 'crossbow_charge', 'crossbow_hold'];
    // ArmPose.affectsOffhandPose: these leave the other arm as it was
    const AFFECTS_OFF = [...TWO_HANDED, 'trident'];
    const mainPose = armPose(main, 0), offPose = TWO_HANDED.includes(mainPose) ? (off ? 'item' : 'empty') : armPose(off, 1);
    const rightPose = mainRight ? mainPose : offPose, leftPose = mainRight ? offPose : mainPose;
    const charge = sv.chargeDuration(using === 1 ? off : main), usedTicks = sv.ticksUsing + (sv.usingItem ? partial : 0);
    const animate = (root: ModelPart) => {
      root.resetAll();
      const head = root.child('head'), body = root.child('body'), ra = root.child('right_arm'), la = root.child('left_arm'), rl = root.child('right_leg'), ll = root.child('left_leg');
      head.xRot = xRot * RAD; head.yRot = headYaw * RAD;
      // gliding: the head looks ahead, and the faster the flight the stiller the limbs (HumanoidMobRenderer speedValue)
      let sv2 = 1;
      if (p.fallFlying && !gui) { head.xRot = -Math.PI / 4; sv2 = Math.fround((p.vx * p.vx + p.vy * p.vy + p.vz * p.vz) / 0.2); sv2 = Math.max(1, sv2 * sv2 * sv2); }
      ra.xRot = (Math.cos(pos * 0.6662 + Math.PI) * 2 * speed * 0.5) / sv2; la.xRot = (Math.cos(pos * 0.6662) * 2 * speed * 0.5) / sv2;
      rl.xRot = (Math.cos(pos * 0.6662) * 1.4 * speed) / sv2; ll.xRot = (Math.cos(pos * 0.6662 + Math.PI) * 1.4 * speed) / sv2;
      rl.yRot = 0.005; ll.yRot = -0.005; rl.zRot = 0.005; ll.zRot = -0.005;
      // poseRightArm and poseLeftArm: the arm that uses an item comes first, else the off hand's (a two handed pose overrides the other arm)
      const poseArm = (right: boolean) => {
        const pose = right ? rightPose : leftPose, arm = right ? ra : la;
        if (pose === 'empty') arm.yRot = 0;
        else if (pose === 'item') { arm.xRot = arm.xRot * 0.5 - Math.PI / 10; arm.yRot = 0; }
        else if (pose === 'block') {
          // poseBlockingArm
          arm.xRot = arm.xRot * 0.5 - 0.9424779 + Math.min(Math.max(head.xRot, (-Math.PI * 4) / 9), 0.43633232);
          arm.yRot = (right ? -30 : 30) * RAD + Math.min(Math.max(head.yRot, -Math.PI / 6), Math.PI / 6);
        } else if (pose === 'spear') {
          // SpearAnimations.thirdPersonHandUse (with the charge of the hand that uses the spear)
          const st = right ? main : off, mine = using === (right ? 0 : 1);
          thirdPersonHandUse(arm, head, right, st ? g.itemData.get(st.id, 'kinetic_weapon') : null, mine ? usedTicks : 0, swim > 0);
        } else if (pose === 'brush') {
          // BRUSH: the arm held further forwards than for an item
          arm.xRot = arm.xRot * 0.5 - Math.PI / 5; arm.yRot = 0;
        } else if (pose === 'trident') {
          // THROW_TRIDENT: the arm raised straight up behind the head
          arm.xRot = arm.xRot * 0.5 - Math.PI; arm.yRot = 0;
        } else if (pose === 'spyglass') {
          // HumanoidModel.ArmPose.SPYGLASS: the arm up to the eye, following the head
          arm.xRot = Math.min(Math.max(head.xRot - 1.9198622 - (crouch ? 0.2617994 : 0), -2.4), 3.3);
          arm.yRot = head.yRot + (right ? -0.2617994 : 0.2617994);
        } else if (pose === 'toot_horn') {
          // TOOT_HORN: the horn to the mouth, following the head
          arm.xRot = Math.min(Math.max(head.xRot, -1.2), 1.2) - 1.4835298;
          arm.yRot = head.yRot + (right ? -Math.PI / 6 : Math.PI / 6);
        } else if (pose === 'crossbow_hold') {
          // AnimationUtils.animateCrossbowHold: the holding arm along the look, the other across to steady it
          const hold = right ? ra : la, other = right ? la : ra;
          hold.yRot = (right ? -0.3 : 0.3) + head.yRot; other.yRot = (right ? 0.6 : -0.6) + head.yRot;
          hold.xRot = -Math.PI / 2 + head.xRot + 0.1; other.xRot = -1.5 + head.xRot;
        } else if (pose === 'crossbow_charge') {
          // AnimationUtils.animateCrossbowCharge: the other arm pulls the string back as the charge goes on
          const hold = right ? ra : la, pull = right ? la : ra, t = Math.min(Math.max(usedTicks, 0), charge) / (charge || 1);
          hold.yRot = right ? -0.8 : 0.8; hold.xRot = -0.97079635; pull.xRot = hold.xRot;
          pull.yRot = (0.4 + (0.85 - 0.4) * t) * (right ? 1 : -1); pull.xRot = pull.xRot + (-Math.PI / 2 - pull.xRot) * t;
        } else {
          // BOW_AND_ARROW: both arms point where the head looks, the drawing arm across the chest
          ra.yRot = -0.1 + head.yRot - (right ? 0 : 0.4); la.yRot = 0.1 + head.yRot + (right ? 0.4 : 0);
          ra.xRot = -Math.PI / 2 + head.xRot; la.xRot = -Math.PI / 2 + head.xRot;
        }
      };
      // the arm that uses an item goes first; else the main arm when the off hand's pose takes both hands, else the off hand's
      // (true: the right arm)
      const first = using >= 0 ? (using === 0) === mainRight : TWO_HANDED.includes(mainRight ? leftPose : rightPose) ? mainRight : !mainRight;
      // HumanoidModel.setupAnim for a passenger: seated, the legs out in front
      if (p.vehicle) { ra.xRot += -Math.PI / 5; la.xRot += -Math.PI / 5; rl.xRot = -1.4137167; rl.yRot = Math.PI / 10; rl.zRot = 0.07853982; ll.xRot = -1.4137167; ll.yRot = -Math.PI / 10; ll.zRot = -0.07853982; }
      poseArm(first); if (!AFFECTS_OFF.includes(first ? rightPose : leftPose)) poseArm(!first);
      // setupAttackAnimation
      if (sw > 0) {
        body.yRot = Math.sin(Math.sqrt(sw) * Math.PI * 2) * 0.2 * (left ? -1 : 1);
        ra.z = Math.sin(body.yRot) * 5; ra.x = -Math.cos(body.yRot) * 5; la.z = -Math.sin(body.yRot) * 5; la.x = Math.cos(body.yRot) * 5;
        ra.yRot += body.yRot; la.yRot += body.yRot; la.xRot += body.yRot;
        if (g.hand.swingType === 'stab') thirdPersonAttackHand(ra, la, body, sw, !left);
        else if (g.hand.swingType !== 'none') {
          const q = 1 - sw, aa = Math.sin((1 - q * q * q * q) * Math.PI), bb = Math.sin(sw * Math.PI) * -(head.xRot - 0.7) * 0.75, arm = left ? la : ra;
          arm.xRot -= aa * 1.2 + bb; arm.yRot += body.yRot * 2; arm.zRot += Math.sin(sw * Math.PI) * -0.4;
        }
      }
      if (crouch) { body.xRot = 0.5; ra.xRot += 0.4; la.xRot += 0.4; rl.z += 4; ll.z += 4; head.y += 4.2; body.y += 3.2; la.y += 3.2; ra.y += 3.2; }
      // AnimationUtils.bobModelPart
      ra.zRot += Math.cos(age * 0.09) * 0.05 + 0.05; ra.xRot += Math.sin(age * 0.067) * 0.05;
      la.zRot -= Math.cos(age * 0.09) * 0.05 + 0.05; la.xRot -= Math.sin(age * 0.067) * 0.05;
      if (swim > 0) this.swimAnim(head, ra, la, rl, ll, pos, swim, sw > 0 ? (left ? 1 : 0) : -1, sv.usingItem);
    };
    // (a skin of the player's own from a server, with thin arms or not)
    const own = g.selfSkin?.tex ? g.selfSkin : null, root = M.get(own?.slim && M.has('player_slim#main') ? 'player_slim#main' : 'player#main');
    animate(root);
    // PlayerModel.setupAnim: the parts of the outer layer the skin customisation shows
    const parts = g.options.modelParts, shown = (k: string) => parts[k] !== false;
    root.child('head').child('hat').visible = shown('hat'); root.child('body').child('jacket').visible = shown('jacket');
    root.child('right_arm').child('right_sleeve').visible = shown('right_sleeve'); root.child('left_arm').child('left_sleeve').visible = shown('left_sleeve');
    root.child('right_leg').child('right_pants').visible = shown('right_pants_leg'); root.child('left_leg').child('left_pants').visible = shown('left_pants_leg');
    const s = this.sink, lw = lightWord(light);
    // LivingEntityRenderer.submit: an invisible player shows no body (Entity.isInvisibleTo), unless it is on a team that sees
    // its invisible friends: then the body at 15% (RenderTypes.itemEntityTranslucentCull)
    const invisible = sv.effects.has('invisibility'), ghost = invisible && !!g.mobs.teamOf(g.mobs.player)?.seeFriendlyInvisibles;
    if (!invisible || ghost) {
      s.batch = out.get(own?.tex ?? 'player/wide/steve', ghost ? PARTICLE : NO_CULL, sv.hurtTime > 0 || sv.dead ? OV_HURT : OV_NONE); s.light = lw; s.r = s.g = s.b = 1; s.a = ghost ? 0.15 : 1;
      root.render(P, s); s.a = 1;
    }
    // HumanoidArmorLayer: chest, legs, feet, head, each with the model of its slot and the textures of its equipment asset
    // (EquipmentLayerRenderer; armour never takes the red of a hurt player)
    const eqAssets = g.assets.equipment;
    for (const [slot, layer, type] of ARMOR_LAYERS) {
      const st = sv.inv.items[slot]; if (!st) continue;
      const eq = g.itemData.get(st.id, 'equippable'); if (!eq || !eq.asset_id || eq.slot !== ARMOR_NAMES[slot - 36] || !M.has(layer)) continue;
      const asset = String(eq.asset_id).replace(/^minecraft:/, ''), layers = eqAssets ? eqAssets[asset]?.[type] : [{ texture: asset }];
      if (!layers) continue;
      const ar = M.get(layer); animate(ar);
      for (const l of layers) {
        // EquipmentLayerRenderer.getColorForLayer: a dyeable layer takes the stack's dyed colour, else its undyed one
        const c = l.dyeable ? st.color ?? l.dye ?? 0 : 0xffffff; if (l.dyeable && !c) continue;
        s.batch = out.get('equipment/' + type + '/' + l.texture, NO_CULL, OV_NONE); s.light = lw; s.r = ((c >> 16) & 255) / 255; s.g = ((c >> 8) & 255) / 255; s.b = (c & 255) / 255; s.a = 1;
        ar.render(P, s);
      }
      // the trim over the layers (RenderTypes.armorTrim)
      const tt = trimTexture(g, st, asset, type);
      if (tt) { s.batch = out.get(tt, NO_CULL, OV_NONE); s.light = lw; s.r = s.g = s.b = s.a = 1; ar.render(P, s); }
      // ItemStack.hasFoil: the shimmer over it (armorCutoutNoCullGlint, or trimmedArmorGlint over a trim)
      if (g.hand.foil(st.id, st)) this.armorGlint(ar, P, s, out, lw);
    }
    // CapeLayer: the cape of the player's own profile (from a server), unless it is invisible, the skin customisation hides it
    // or what is worn on the chest has wings; armour there pushes it out a little. AvatarRenderer.extractCapeState: it lifts
    // as the cloak trails the body, swings with the walk, and leans back less as a glide sets in
    const chest = sv.inv.items[38], ceq = chest ? g.itemData.get(chest.id, 'equippable') : null;
    const chestAsset = ceq?.asset_id ? String(ceq.asset_id).replace(/^minecraft:/, '') : null, chestLayers = chestAsset && eqAssets ? eqAssets[chestAsset] : null;
    const cape = g.selfSkin?.cape;
    if (cape && !invisible && shown('cape') && !chestLayers?.wings?.length && M.has('player#cape')) {
      const cr = M.get('player#cape'); animate(cr);
      const cp = cr.child('body').child('cape');
      const dx = lerp(partial, this.xCloakO, this.xCloak) - lerp(partial, p.ox, p.x), dy = lerp(partial, this.yCloakO, this.yCloak) - lerp(partial, p.oy, p.y), dz = lerp(partial, this.zCloakO, this.zCloak) - lerp(partial, p.oz, p.z);
      const yb = bodyRot * RAD, fx = Math.sin(yb), fz = -Math.cos(yb), ft = p.fallFlyTicks + partial, ffs = Math.min(Math.max((ft * ft) / 100, 0), 1);
      let flap = Math.max(-6, Math.min(32, dy * 10));
      const lean = Math.max(0, Math.min(150, (dx * fx + dz * fz) * 100 * (1 - ffs))), lean2 = Math.max(-20, Math.min(20, (dx * fz - dz * fx) * 100));
      flap += Math.sin(lerp(partial, p.walkDistO, p.walkDist) * 6) * 32 * lerp(partial, p.bobO, p.bob);
      // PlayerCapeModel.setupAnim: rotateY(-pi), rotateX(6 + lean / 2 + flap), rotateZ(lean2 / 2), rotateY(180 - lean2 / 2)
      cp.quat = quatMul(quatMul(quatMul(quatAxis(-Math.PI, 0, 1, 0), quatAxis((6 + lean / 2 + flap) * RAD, 1, 0, 0)), quatAxis((lean2 / 2) * RAD, 0, 0, 1)), quatAxis((180 - lean2 / 2) * RAD, 0, 1, 0));
      P.push();
      if (chestLayers?.humanoid?.length) P.translate(0, -0.053125, 0.06875);
      s.batch = out.get(cape, CULL, OV_NONE); s.light = lw; s.r = s.g = s.b = s.a = 1;
      cr.render(P, s); P.pop();
    }
    // WingsLayer: the wings of what is worn on the chest (EquipmentClientInfo.LayerType.WINGS), a little behind the back
    if (chest && ceq?.asset_id && M.has('elytra#main')) {
      const asset = String(ceq.asset_id).replace(/^minecraft:/, ''), layers = eqAssets ? eqAssets[asset]?.wings : null;
      if (layers) {
        const wr = M.get('elytra#main'); wr.resetAll();
        const lw2 = wr.child('left_wing'), rw = wr.child('right_wing');
        // ElytraModel.setupAnim
        lw2.y = crouch ? 3 : 0; lw2.xRot = lerp(partial, this.eXO, this.eX); lw2.zRot = lerp(partial, this.eZO, this.eZ); lw2.yRot = lerp(partial, this.eYO, this.eY);
        rw.yRot = -lw2.yRot; rw.y = lw2.y; rw.xRot = lw2.xRot; rw.zRot = -lw2.zRot;
        P.push(); P.translate(0, 0, 0.125);
        // (WingsLayer.getPlayerElytraTexture: the profile's elytra texture, else its cape when that shows)
        const self = g.selfSkin?.elytra ?? (shown('cape') ? g.selfSkin?.cape : undefined);
        for (const l of layers) {
          const c = l.dyeable ? chest.color ?? l.dye ?? 0 : 0xffffff; if (l.dyeable && !c) continue;
          s.batch = out.get((l as { player?: boolean }).player && self ? self : 'equipment/wings/' + l.texture, NO_CULL, OV_NONE); s.light = lw; s.r = ((c >> 16) & 255) / 255; s.g = ((c >> 8) & 255) / 255; s.b = (c & 255) / 255; s.a = 1;
          wr.render(P, s);
        }
        if (g.hand.foil(chest.id, chest)) this.armorGlint(wr, P, s, out, lw);
        P.pop();
      }
    }
    // ItemInHandLayer: what the hands hold, in the pose of each arm (and as the item looks while it is used)
    const held = (arm: ModelPart, id: string, leftArm: boolean, hand: number) => {
      P.push(); root.transform(P); arm.transform(P);
      P.rotate(0, -90); P.rotate(1, 180); P.translate((leftArm ? -1 : 1) / 16, 2 / 16, -10 / 16);
      const st = hand === 0 ? main : off, look = chargeLook(st), kw = st ? g.itemData.get(st.id, 'kinetic_weapon') : null;
      // SpearAnimations.thirdPersonAttackItem for the arm that stabs, then the charge of the arm that holds a spear out
      if (swinging && g.hand.swingType === 'stab' && g.hand.swingHand === hand) thirdPersonAttackItem(P, sw, kw?.forward_movement ?? 0);
      if (using === hand && kind === 'spear' && kw) thirdPersonUseItem(P, kw, usedTicks, sw, g.spears.ticksSinceFeedback(partial), !leftArm);
      const cast = id === 'fishing_rod' && g.fishing.castIn(hand) ? -5 : -1;
      g.hand.emitHeld(P, items, out, id, leftArm, light, look !== -1 ? look : using === hand ? g.hand.usingVariant(id, id === 'crossbow' ? (sv.ticksUsing * 25) / (charge || 1e-9) : sv.ticksUsing) : cast, st);
      P.pop();
    };
    if (main) held(root.child(mainRight ? 'right_arm' : 'left_arm'), main.id, !mainRight, 0);
    if (off) held(root.child(mainRight ? 'left_arm' : 'right_arm'), off.id, mainRight, 1);
    // ArrowLayer (StuckInBodyLayer, IN_CUBE): the arrows stuck in the player, each in a random cube of a random body part,
    // pointing out from where it went in (the same places every frame: the random is seeded with the player)
    if (sv.arrowCount > 0 && M.has('arrow#main')) {
      const r = new LegacyRandom(1n), ar = M.get('arrow#main'), parts = ['head', 'body', 'left_arm', 'right_arm', 'left_leg', 'right_leg'].map((n) => root.child(n));
      for (let i = 0; i < sv.arrowCount; i++) {
        const part = parts[r.nextIntB(parts.length)], cube = part.cubes[r.nextIntB(part.cubes.length)] ?? [0, 0, 0, 0, 0, 0];
        P.push(); root.transform(P); part.transform(P);
        const mx = r.nextFloat(), my = r.nextFloat(), mz = r.nextFloat();
        P.translate((cube[0] + (cube[3] - cube[0]) * mx) / 16, (cube[1] + (cube[4] - cube[1]) * my) / 16, (cube[2] + (cube[5] - cube[2]) * mz) / 16);
        const dx = -(mx * 2 - 1), dy = -(my * 2 - 1), dz = -(mz * 2 - 1), dxz = Math.sqrt(dx * dx + dz * dz);
        P.rotate(1, Math.atan2(dx, dz) * (180 / Math.PI) - 90); P.rotate(2, Math.atan2(dy, dxz) * (180 / Math.PI));
        ar.resetAll(); s.batch = out.get('projectiles/arrow', CULL, OV_NONE); s.light = lw; s.r = s.g = s.b = s.a = 1;
        ar.render(P, s); P.pop();
      }
    }
    // BeeStingerLayer (StuckInBodyLayer, ON_SURFACE): the stingers, on a face of the cube, with the same seed as the arrows
    if (sv.stingerCount > 0 && M.has('bee_stinger#main')) {
      const r = new LegacyRandom(1n), st = M.get('bee_stinger#main'), parts = ['head', 'body', 'left_arm', 'right_arm', 'left_leg', 'right_leg'].map((n) => root.child(n));
      const snap = (v: number) => (v > 0.5 ? 1 : 0.5);
      for (let i = 0; i < sv.stingerCount; i++) {
        const part = parts[r.nextIntB(parts.length)], cube = part.cubes[r.nextIntB(part.cubes.length)] ?? [0, 0, 0, 0, 0, 0];
        P.push(); root.transform(P); part.transform(P);
        let mx = r.nextFloat(), my = r.nextFloat(), mz = r.nextFloat();
        const plane = r.nextIntB(3);
        if (plane === 0) mx = snap(mx); else if (plane === 1) my = snap(my); else mz = snap(mz);
        P.translate((cube[0] + (cube[3] - cube[0]) * mx) / 16, (cube[1] + (cube[4] - cube[1]) * my) / 16, (cube[2] + (cube[5] - cube[2]) * mz) / 16);
        const dx = -(mx * 2 - 1), dy = -(my * 2 - 1), dz = -(mz * 2 - 1), dxz = Math.sqrt(dx * dx + dz * dz);
        P.rotate(1, Math.atan2(dx, dz) * (180 / Math.PI) - 90); P.rotate(2, Math.atan2(dy, dxz) * (180 / Math.PI));
        st.resetAll(); s.batch = out.get('bee/bee_stinger', CULL, OV_NONE); s.light = lw; s.r = s.g = s.b = s.a = 1;
        st.render(P, s); P.pop();
      }
    }
    // ParrotOnShoulderLayer: the parrots on the shoulders, with the player's walk and the turn of the head
    if (M.has('parrot#main')) for (let i = 0; i < 2; i++) {
      const o = sv.shoulder[i]; if (!o || o.t !== 'parrot') continue;
      const pr = M.get('parrot#main'); pr.resetAll(); parrotPose(pr, 'shoulder', 0, pos, speed, age, headYaw, xRot);
      P.push(); P.translate(i === 0 ? 0.4 : -0.4, crouch ? -1.3 : -1.5, 0);
      s.batch = out.get(parrotTexture(o.d?.variant), NO_CULL, OV_NONE); s.light = lw; s.r = s.g = s.b = s.a = 1;
      pr.render(P, s); P.pop();
    }
    // SpinAttackEffectLayer: two whirls of water about a riptide spin, the outer one turning faster
    if (spin && M.has('spin_attack#main')) {
      const sr = M.get('spin_attack#main'); sr.resetAll();
      for (let i = 0; i < 2; i++) sr.child('box' + i).yRot = wrap(age * -(45 + (i + 1) * 5)) * RAD;
      s.batch = out.get('trident/trident_riptide', CULL, OV_NONE); s.light = lw; s.r = s.g = s.b = s.a = 1;
      sr.render(P, s);
    }
  }
  /** RenderTypes.armorEntityGlint: the shimmer of enchanted armour over its model (ARMOR_ENTITY_GLINT_TEXTURING, scale 0.16) */
  private armorGlint(model: ModelPart, P: Pose, s: Sink, out: EntityBatches, lw: number) {
    const flat = s.flat;
    s.batch = out.get(GLINT_ARMOR, GLINT); s.light = lw; s.r = s.g = s.b = glintSettings.strength; s.a = 1; s.flat = true; s.uvm = glintMatrix(0.16, performance.now());
    model.render(P, s);
    s.uvm = null; s.flat = flat;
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
