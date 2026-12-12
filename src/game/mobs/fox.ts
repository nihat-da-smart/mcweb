// Fox: red in the woods and white in the snow; it sleeps through the day under cover, stalks chickens, rabbits and fish
// until it is close, crouches and pounces, eats sweet berries off the bush, carries things in its mouth, sits and looks
// about, and keeps away from players, wolves and polar bears.
import { Mob, MobDef, MobWorld, HurtSource, Target } from './entity';
import {
  Goal, MOVE, LOOK, JUMP, FloatGoal, PanicGoal, BreedGoal, FollowParentGoal, WaterAvoidingRandomStrollGoal, LookAtPlayerGoal, LeapAtTargetGoal,
  MeleeAttackGoal, AvoidEntityGoal, MoveToBlockGoal, NearestMobTargetGoal, ClimbOnTopOfPowderSnowGoal, landRandomPosScored, FleeSunGoal, TargetGoal, reduced,
} from './goals';
import type { ItemStack } from '../items';
import type { GroundItem } from './villager';
import { noCollision } from './physics';
import { clampToBorder } from '../worldborder';

const f = Math.fround;
/** Fox.populateDefaultEquipmentSlots: one in five starts out with something in its mouth */
function mouthItem(m: Mob): string | null {
  if (m.rnd.float() >= 0.2) return null;
  const o = m.rnd.float();
  return o < 0.05 ? 'emerald' : o < 0.2 ? 'egg' : o < 0.4 ? (m.rnd.int(2) === 0 ? 'rabbit_foot' : 'rabbit_hide') : o < 0.6 ? 'wheat' : o < 0.8 ? 'leather' : 'feather';
}

export class Fox extends Mob {
  crouch = 0; crouchO = 0; interestedAngle = 0; interestedAngleO = 0; private eaten = 0;
  constructor(w: MobWorld, def: MobDef) { super(w, def); }
  get sleeping(): boolean { return !!this.data.sleeping; }
  get crouching(): boolean { return !!this.data.crouching; }
  /** Fox.isFullyCrouched */
  get fullyCrouched(): boolean { return this.crouch === 5; }
  clearStates() { const d = this.data; d.interested = false; d.crouching = false; d.sitting = false; d.sleeping = false; d.pouncing = false; d.faceplanted = false; }
  wakeUp() { this.data.sleeping = false; }
  soundOf(kind: 'ambient' | 'hurt' | 'death'): string | undefined {
    if (kind !== 'ambient') return `entity.fox.${kind}`;
    if (this.sleeping) return 'entity.fox.sleep';
    // Fox.getAmbientSound: at night, with nobody within sixteen blocks, it screeches now and then
    const p = this.world.player;
    if (!this.world.brightOutside() && this.rnd.float() < 0.1 && !(p.alive && Math.abs(p.x - this.x) < 16.3 && Math.abs(p.y - this.y) < 16.7 && Math.abs(p.z - this.z) < 16.3)) return 'entity.fox.screech';
    return 'entity.fox.ambient';
  }
  hurt(type: string, amount: number, src: HurtSource | null = null): boolean { this.clearStates(); return super.hurt(type, amount, src); }
  /** Fox.canMove: not asleep, sitting or with its face in the snow */
  canMove(): boolean { return !this.sleeping && !this.data.sitting && !this.data.faceplanted; }
  /** what is in its mouth (its main hand) */
  mouth(): ItemStack | null { return this.hand ? (this.data.handStack as ItemStack | undefined) ?? { id: this.hand, count: 1 } : null; }
  private setMouth(s: ItemStack | null) { this.hand = s ? s.id : null; this.data.handStack = s ? { ...s } : undefined; this.data.handEnch = s?.ench ? { ...s.ench } : undefined; }
  /** Fox.isConsumableFood */
  private food(s: ItemStack | null): boolean { return !!s && !!this.world.itemData.get(s.id, 'food') && !!this.world.itemData.get(s.id, 'consumable'); }
  /** Fox.canHoldItem: anything with an empty mouth; food in place of what is not food, once it has had a tick since it last ate */
  canHoldItem(s: ItemStack): boolean { const m = this.mouth(); return !m || (this.eaten > 0 && this.food(s) && !this.food(m)); }
  /**
   * Fox.pickUpItem: one of the stack (the rest dropped where it stands), what was in its mouth spat out ahead of it, the new
   * thing in its mouth for good (it always drops)
   */
  private pickUp(it: GroundItem) {
    const s = it.stack, w = this.world;
    if (s.count > 1) w.spawnItem(this.x, this.y, this.z, { ...s, count: s.count - 1 });
    const old = this.mouth();
    if (old) {
      // spitOutItem: from in front of it, a block up, not to be picked up for two seconds
      const yr = this.yRot * (Math.PI / 180), xr = this.xRot * (Math.PI / 180), lx = -Math.sin(yr) * Math.cos(xr), lz = Math.cos(yr) * Math.cos(xr);
      w.villagers?.throwItem(this.x + lx, this.y + 1, this.z + lz, old, 0, 0, 0, 40, this);
      this.playSound('entity.fox.spit', 1, 1);
    }
    this.setMouth({ ...s, count: 1 });
    ((this.data.gearDrop ??= [false, false, false, false, false, false]) as boolean[])[4] = true;
    it.take(s.count);
    this.eaten = 0;
  }
  tick() {
    super.tick();
    if (!this.alive) return;
    if (this.inWater || this.target || this.world.thundering()) this.wakeUp();
    if (this.inWater || this.sleeping) this.data.sitting = false;
    this.interestedAngleO = this.interestedAngle; this.interestedAngle = f(this.interestedAngle + ((this.data.interested ? 1 : 0) - this.interestedAngle) * 0.4);
    this.crouchO = this.crouch; this.crouch = this.crouching ? Math.min(f(this.crouch + 0.2), 5) : 0;
  }
  protected aiStep() {
    // Mob.aiStep with CanPickUpLoot (a fox always may): what lies within reach that it would hold (mob_griefing permitting)
    if (this.alive && this.world.mobGriefing() && this.world.villagers) {
      const b = this.box();
      for (const it of this.world.villagers.items([b[0] - 1, b[1], b[2] - 1, b[3] + 1, b[4], b[5] + 1])) if (!it.gone && !it.delayed && this.canHoldItem(it.stack)) { this.pickUp(it); break; }
    }
    if (this.alive) {
      // Fox.aiStep: food in its mouth gets eaten after half a minute on the ground
      this.eaten++;
      const food = this.hand && this.world.itemData.get(this.hand, 'food') && this.world.itemData.get(this.hand, 'consumable');
      if (food && !this.target && this.onGround && !this.sleeping) {
        if (this.eaten > 600) { this.finishEating(); this.eaten = 0; }
        else if (this.eaten > 560 && this.rnd.float() < 0.1) { this.playSound('entity.fox.eat', 1, 1); for (let i = 0; i < 8; i++) this.world.itemCrumb(this.hand!, this.x, this.y + 0.3, this.z); }
      }
      if (!this.target || !this.target.alive) { this.data.crouching = false; this.data.interested = false; }
    }
    if (this.sleeping) { this.jumping = false; this.xxa = 0; this.zza = 0; }
    super.aiStep();
    // (Fox.setTarget: defending ends with the target; while it defends it barks now and then)
    if (this.data.defending && !this.target) this.data.defending = false;
    if (this.data.defending && this.rnd.float() < 0.05) this.playSound('entity.fox.aggro', 1, 1);
  }
  /**
   * Item.finishUsingItem with Consumable.onConsume: crumbs and the eating sound, the food's effects on the fox, GameEvent.EAT,
   * and what the food leaves (a bowl) stays in its mouth
   */
  private finishEating() {
    const id = this.hand!, w = this.world, c = w.itemData.get(id, 'consumable') ?? {}, drink = c.animation === 'drink';
    for (let i = 0; i < 16; i++) w.itemCrumb(id, this.x, this.eyeY, this.z);
    const snd = String((typeof c.sound === 'string' ? c.sound : c.sound?.sound_id) ?? (drink ? 'entity.generic.drink' : 'entity.generic.eat')).replace(/^minecraft:/, '');
    this.playSound(snd, drink ? 0.5 : this.rnd.int(2) === 0 ? 0.5 : 1, drink ? 0.9 + this.rnd.float() * 0.1 : 1 + 0.2 * (this.rnd.float() - this.rnd.float()));
    for (const e of c.on_consume_effects ?? []) {
      // (TeleportRandomlyConsumeEffect: a fox that ate chorus fruit is somewhere else, with its own sound)
      if (String(e.type).replace(/^minecraft:/, '') === 'teleport_randomly') { this.teleportRandomly(e.diameter ?? 16); continue; }
      if (String(e.type).replace(/^minecraft:/, '') !== 'apply_effects' || (e.probability !== undefined && this.rnd.float() >= e.probability)) continue;
      for (const x of e.effects ?? []) this.effects.add({ id: String(x.id).replace(/^minecraft:/, ''), dur: x.duration ?? 0, amp: x.amplifier ?? 0 });
    }
    this.gameEvent(drink ? 'drink' : 'eat');
    const rest = w.itemData.get(id, 'use_remainder');
    this.hand = rest ? String(rest.id ?? rest).replace(/^minecraft:/, '') : null;
  }
  /** TeleportRandomlyConsumeEffect for a fox: sixteen tries at a random spot within the diameter, down to the ground */
  private teleportRandomly(diameter: number) {
    const w = this.world, ox = this.x, oy = this.y, oz = this.z;
    for (let i = 0; i < 16; i++) {
      const x = this.x + (this.rnd.double() - 0.5) * diameter, z = this.z + (this.rnd.double() - 0.5) * diameter;
      const y = Math.min(Math.max(this.y + (this.rnd.double() - 0.5) * diameter, w.minY), w.minY + 383);
      if (this.randomTeleport(x, y, z)) {
        w.sound('entity.fox.teleport', ox, oy, oz, 1, 1); this.playSound('entity.fox.teleport', 1, 1);
        this.fallDistance = 0; break;
      }
    }
  }
  /** LivingEntity.randomTeleport: down to the first block that holds it up, where it fits and touches no fluid; the particles */
  private randomTeleport(x: number, y: number, z: number): boolean {
    [x, z] = clampToBorder(x, z);
    const w = this.world, info = w.info, bx = Math.floor(x), bz = Math.floor(z);
    if (!w.isLoaded(bx, bz)) return false;
    let by = Math.floor(y), found = false;
    while (by > w.minY) { if (info.flags[w.getState(bx, by - 1, bz)] & 8) { found = true; break; } by--; }
    if (!found) return false;
    const hw = this.width / 2, box = [x - hw, by, z - hw, x + hw, by + this.height, z + hw];
    if (!noCollision(w, w.blocks, info, box)) return false;
    for (let xx = Math.floor(box[0]); xx <= Math.floor(box[3]); xx++) for (let yy = Math.floor(box[1]); yy <= Math.floor(box[4]); yy++) for (let zz = Math.floor(box[2]); zz <= Math.floor(box[5]); zz++) if (info.fluid[w.getState(xx, yy, zz)] & 3) return false;
    const ox = this.x, oy = this.y, oz = this.z;
    this.x = x; this.y = by; this.z = z; this.ox = x; this.oy = by; this.oz = z; this.vx = this.vy = this.vz = 0; this.nav.stop();
    // (entity event 46: the portal particles between the two places)
    for (let i = 0; i < 128; i++) {
      const t = i / 127; w.particle('portal', ox + (x - ox) * t + (this.rnd.double() - 0.5) * this.width * 2, oy + (by - oy) * t + this.rnd.double() * this.height, oz + (z - oz) * t + (this.rnd.double() - 0.5) * this.width * 2, (this.rnd.float() - 0.5) * 0.2, (this.rnd.float() - 0.5) * 0.2, (this.rnd.float() - 0.5) * 0.2);
    }
    w.gameEvent?.('teleport', ox, oy, oz, this);
    return true;
  }
  /** FoxBehaviorGoal.alertable: something that keeps it awake within twelve blocks (six up and down) */
  alertable(): boolean {
    const p = this.world.player, near = (x: number, y: number, z: number) => Math.abs(x - this.x) < 12.3 && Math.abs(y - this.y) < 6.7 && Math.abs(z - this.z) < 12.3;
    if (p.alive && !p.creative && !p.sneaking && !this.data.trusted && near(p.x, p.y, p.z) && this.distSq(p.x, p.y, p.z) < 144) return true;
    return this.world.mobs.some((o) => o !== this && o.alive && (o.def.type === 'chicken' || o.def.type === 'rabbit' || !!o.def.monster || (o.def.type === 'wolf' && !o.data.tame)) && near(o.x, o.y, o.z) && this.distSq(o.x, o.y, o.z) < 144);
  }
  /** FoxBehaviorGoal.hasShelter: no sky above its head */
  hasShelter(): boolean { return !this.world.canSeeSky(Math.floor(this.x), Math.floor(this.y + this.height), Math.floor(this.z)) && this.walkTargetValue(Math.floor(this.x), Math.floor(this.y + this.height), Math.floor(this.z)) >= 0; }
}
/** Fox.SleepGoal: by day, under cover, with nothing about, after a little while standing still */
class SleepGoal extends Goal {
  private countdown: number;
  constructor(private fox: Fox) { super(); this.flags = MOVE | LOOK | JUMP; this.countdown = fox.rnd.int(70); }
  private canSleep(): boolean { if (this.countdown > 0) { this.countdown--; return false; } const f = this.fox; return f.world.brightOutside() && f.hasShelter() && !f.alertable(); }
  canUse() { const f = this.fox; return f.xxa === 0 && f.yya === 0 && f.zza === 0 ? this.canSleep() || f.sleeping : false; }
  canContinue() { return this.canSleep(); }
  start() { const f = this.fox, d = f.data; d.sitting = false; d.crouching = false; d.interested = false; f.jumping = false; d.sleeping = true; f.nav.stop(); f.moveCtl.setWanted(f.x, f.y, f.z, 0); }
  stop() { this.countdown = this.fox.rnd.int(70); this.fox.clearStates(); }
}
/** Fox.StalkPreyGoal: towards its prey; within six blocks it crouches and goes still */
class StalkPreyGoal extends Goal {
  constructor(private fox: Fox) { super(); this.flags = MOVE | LOOK; }
  canUse() { const f = this.fox, t = f.target; return !f.sleeping && !!t && t.alive && f.distSq(t.x, t.y, t.z) > 36 && !f.crouching && !f.data.interested && !f.jumping; }
  start() { this.fox.data.sitting = false; this.fox.data.faceplanted = false; }
  stop() { const f = this.fox, t = f.target; if (t) { f.data.interested = true; f.data.crouching = true; f.nav.stop(); f.lookCtl.setLookAt(t.x, t.eyeY, t.z, f.maxHeadYRot(), f.maxHeadXRot()); } else { f.data.interested = false; f.data.crouching = false; } }
  tick() {
    const f = this.fox, t = f.target; if (!t) return;
    f.lookCtl.setLookAt(t.x, t.eyeY, t.z, f.maxHeadYRot(), f.maxHeadXRot());
    if (f.distSq(t.x, t.y, t.z) <= 36) { f.data.interested = true; f.data.crouching = true; f.nav.stop(); } else f.nav.moveToMob(t, 1.5);
  }
}
/** Fox.FoxPounceGoal: fully crouched, it leaps at its prey and bites it on landing */
class PounceGoal extends Goal {
  constructor(private fox: Fox) { super(); this.flags = MOVE | JUMP; }
  canUse() { const f = this.fox, t = f.target; return f.fullyCrouched && !!t && t.alive && f.canSee(t.x, t.eyeY, t.z); }
  canContinue() { const f = this.fox, t = f.target; return !!t && t.alive && !(f.vy * f.vy < 0.05 && Math.abs(f.xRot) < 15 && f.onGround); }
  interruptable() { return false; }
  start() {
    const f = this.fox, t = f.target; f.jumping = true; f.data.pouncing = true; f.data.interested = false;
    if (t) { const dx = t.x - f.x, dy = t.y - f.y, dz = t.z - f.z, l = Math.hypot(dx, dy, dz) || 1; f.vx += (dx / l) * 0.8; f.vy += 0.9; f.vz += (dz / l) * 0.8; }
    f.nav.stop();
  }
  stop() { const f = this.fox; f.data.crouching = false; f.crouch = 0; f.crouchO = 0; f.data.interested = false; f.data.pouncing = false; }
  tick() {
    const f = this.fox, t = f.target;
    if (t) f.lookCtl.setLookAt(t.x, t.eyeY, t.z, 60, 30);
    // the body pitches along its flight
    if (f.vy * f.vy < 0.03 && f.xRot !== 0) f.xRot = f.xRot + 0.2 * ((((0 - f.xRot) % 360) + 540) % 360 - 180);
    else { const h = Math.hypot(f.vx, f.vz), by = f.vy * (f.jumping && f.vy > 0 ? 6.5 : 1), l = Math.hypot(h, by); if (l > 1.0e-5) f.xRot = Math.sign(-by) * Math.acos(h / l) * (180 / Math.PI); }
    if (t && Math.sqrt(f.distSq(t.x, t.y, t.z)) <= 2) f.attackTarget(t);
    // (landing in a snow layer it ends up with its face in it, and lets its prey go)
    else if (f.xRot > 0 && f.onGround && Math.fround(f.vy) !== 0 && f.world.blocks.name(f.world.getState(Math.floor(f.x), Math.floor(f.y), Math.floor(f.z))) === 'snow') {
      f.xRot = 60; f.target = null; f.data.faceplanted = true;
    }
  }
}
/** Fox.FaceplantGoal: with its face in the snow it stays put for two seconds */
class FaceplantGoal extends Goal {
  private countdown = 0;
  constructor(private fox: Fox) { super(); this.flags = LOOK | JUMP | MOVE; }
  canUse() { return !!this.fox.data.faceplanted; }
  canContinue() { return this.canUse() && this.countdown > 0; }
  start() { this.countdown = this.delay(40); }
  stop() { this.fox.data.faceplanted = false; }
  tick() { this.countdown--; }
}
/**
 * Fox.SeekShelterGoal (FleeSunGoal): out of a thunderstorm under the open sky at once; by day, every five seconds, from under
 * the open sky out of a village to a darker spot under cover
 */
class SeekShelterGoal extends FleeSunGoal {
  private interval = 50;
  constructor(private fox: Fox, speed: number) { super(fox, speed); }
  canUse() {
    const f = this.fox, w = f.world, x = Math.floor(f.x), y = Math.floor(f.y), z = Math.floor(f.z);
    if (f.sleeping || f.target) return false;
    if (w.thundering() && w.canSeeSky(x, y, z)) return this.setWantedPos();
    if (this.interval > 0) { this.interval--; return false; }
    this.interval = 100;
    return w.brightOutside() && w.canSeeSky(x, y, z) && !w.raids?.isVillage(x, y, z) && this.setWantedPos();
  }
  start() { this.fox.clearStates(); super.start(); }
}
/** Fox.FoxSearchForItemsGoal: with nothing in its mouth and no fight on, now and then off to the nearest item within eight blocks */
class SearchForItemsGoal extends Goal {
  constructor(private fox: Fox) { super(); this.flags = MOVE; }
  private items(): GroundItem[] { const f = this.fox, b = f.box(); return f.world.villagers?.items([b[0] - 8, b[1] - 8, b[2] - 8, b[3] + 8, b[4] + 8, b[5] + 8]).filter((it) => !it.gone && !it.delayed) ?? []; }
  canUse() {
    const f = this.fox;
    if (f.mouth() || f.target || f.lastHurtByMob || !f.canMove() || f.rnd.int(5) !== 0) return false;
    return this.items().length > 0;
  }
  private go() { const f = this.fox, it = this.items()[0]; if (it && !f.mouth()) f.nav.moveTo(it.x, it.y, it.z, 1.2); }
  start() { this.go(); }
  tick() { this.go(); }
}
/** Fox.FoxMeleeAttackGoal: not while it sits, sleeps, crouches or has its face in the snow; each bite is heard */
class FoxMeleeAttackGoal extends MeleeAttackGoal {
  constructor(private fox: Fox) { super(fox, 1.2, true); }
  canUse() { const f = this.fox, d = f.data; return !d.sitting && !f.sleeping && !f.crouching && !d.faceplanted && super.canUse(); }
  start() { this.fox.data.interested = false; super.start(); }
  protected checkAndPerformAttack(t: Target) { if (this.canPerformAttack(t)) { this.resetCooldown(); this.mob.attackTarget(t); this.fox.playSound('entity.fox.bite', 1, 1); } }
}
/**
 * Fox.DefendTrustedTargetGoal: a fox that trusts the player goes after whatever last hurt them (that has hurt something),
 * barking, wide awake and defending (no running off) until the fight is over
 */
class DefendTrustedTargetGoal extends TargetGoal {
  private stamp = -1; private found: Target | null = null;
  // (NearestAttackableTargetGoal(LivingEntity, 10, false, false): one chance in five a tick, kept out of sight)
  constructor(private fox: Fox) { super(fox); this.mustSee = false; }
  canUse() {
    const f = this.fox, p = f.world.player;
    if (f.rnd.int(reduced(10)) !== 0 || !f.data.trusted) return false;
    const t = p.lastHurtBy;
    if (!t || p.lastHurtByStamp === this.stamp || t.isPlayer || !t.alive || f.distSq(t.x, t.y, t.z) > f.followRange * f.followRange) return false;
    this.found = t; return true;
  }
  start() {
    const f = this.fox; f.target = this.targetMob = this.found; this.stamp = f.world.player.lastHurtByStamp;
    f.playSound('entity.fox.aggro', 1, 1); f.data.defending = true; f.wakeUp();
    super.start();
  }
}
/** Fox.FoxEatBerriesGoal: to a ripe sweet berry bush, a short wait, then one berry in its mouth and the rest dropped */
class EatBerriesGoal extends MoveToBlockGoal {
  private waited = 0;
  constructor(private fox: Fox) { super(fox, 1.2, 12, 1); }
  protected acceptedDistance() { return 2; }
  canUse() { return !this.fox.sleeping && super.canUse(); }
  start() { this.waited = 0; this.fox.data.sitting = false; super.start(); }
  /** isValidTarget: a sweet berry bush with berries, or cave vines with glow berries */
  protected valid(x: number, y: number, z: number): boolean {
    const w = this.fox.world, s = w.getState(x, y, z), n = w.blocks.name(s);
    return (n === 'sweet_berry_bush' && +(w.blocks.get(s, 'age') ?? 0) >= 2) || ((n === 'cave_vines' || n === 'cave_vines_plant') && w.blocks.get(s, 'berries') === 'true');
  }
  tick() {
    const f = this.fox, w = f.world;
    if (this.isReached()) { if (this.waited >= 40) this.pick(); else this.waited++; }
    else if (f.rnd.float() < 0.05) f.playSound('entity.fox.sniff', 1, 1);
    super.tick();
  }
  private pick() {
    const f = this.fox, w = f.world, p = this.pos; if (!w.mobGriefing()) return;
    const s = w.getState(p[0], p[1], p[2]), kind = w.blocks.name(s);
    // pickGlowBerry: CaveVines.use, by the fox
    if (kind === 'cave_vines' || kind === 'cave_vines_plant') { w.useBlockBy?.(p[0], p[1], p[2], f); return; }
    if (kind !== 'sweet_berry_bush') return;
    const age = +(w.blocks.get(s, 'age') ?? 0); let n = 1 + f.rnd.int(2) + (age === 3 ? 1 : 0);
    if (!f.hand) { f.hand = 'sweet_berries'; n--; }
    if (n > 0) w.spawnItem(p[0] + 0.5, p[1] + 0.5, p[2] + 0.5, { id: 'sweet_berries', count: n });
    f.playSound('block.sweet_berry_bush.pick_berries', 1, 1);
    w.setBlock(p[0], p[1], p[2], w.blocks.with(s, 'age', '1'));
    w.gameEvent?.('block_change', p[0] + 0.5, p[1] + 0.5, p[2] + 0.5, f);
  }
}
/** Fox.PerchAndSearchGoal: now and then it sits down and looks about a few times */
class PerchGoal extends Goal {
  private rx = 0; private rz = 0; private lookTime = 0; private looks = 0;
  constructor(private fox: Fox) { super(); this.flags = MOVE | LOOK; }
  canUse() { const f = this.fox; return !f.lastHurtByMob && f.rnd.float() < 0.02 && !f.sleeping && !f.target && f.nav.isDone() && !f.alertable() && !f.data.pouncing && !f.crouching; }
  canContinue() { return this.looks > 0; }
  start() { this.reset(); this.looks = 2 + this.fox.rnd.int(3); this.fox.data.sitting = true; this.fox.nav.stop(); }
  stop() { this.fox.data.sitting = false; }
  tick() { const f = this.fox; if (--this.lookTime <= 0) { this.looks--; this.reset(); } f.lookCtl.setLookAt(f.x + this.rx, f.eyeY, f.z + this.rz, f.maxHeadYRot(), f.maxHeadXRot()); }
  private reset() { const r = Math.PI * 2 * this.fox.rnd.double(); this.rx = Math.cos(r); this.rz = Math.sin(r); this.lookTime = this.delay(80 + this.fox.rnd.int(20)); }
}
class FoxPanicGoal extends PanicGoal {
  constructor(private fox: Fox) { super(fox, 2.2); }
  canUse() { return !this.fox.data.defending && super.canUse(); }
}
export function fox(biomeHas: (biome: string, tag: string) => boolean): MobDef {
  return {
    type: 'fox', width: 0.6, height: 0.7, eye: 0.4, babyWidth: 0.36, babyHeight: 0.42, babyEye: 0.24, maxHealth: 10, speed: 0.3, attackDamage: 2, followRange: 32, shadow: 0.4, food: 'fox_food', eatSound: () => 'entity.fox.eat',
    // (Fox.createAttributes: five blocks fall safely)
    safeFall: 5,
    sounds: { ambient: 'entity.fox.ambient', hurt: 'entity.fox.hurt', death: 'entity.fox.death', step: '' },
    create: (w, d) => new Fox(w, d),
    // Fox.checkFoxSpawnRules: on the ground of foxes and bright enough
    spawnRule: (c) => c.tag(0, -1, 0, 'foxes_spawnable_on') && c.light(0, 0, 0) > 8,
    // Fox.finalizeSpawn: the colour of the biome (a group shares it), something in its mouth now and then
    finalize: (m, biome, group) => { const v = group?.fox ?? (biomeHas(biome, 'spawns_snow_foxes') ? 'snow' : 'red'); if (group) group.fox = v; m.data.variant = v; m.hand = mouthItem(m); },
    breed: (child, a, b) => { child.data.variant = a.rnd.int(2) === 0 ? a.data.variant : b.data.variant; child.data.trusted = true; },
    goals: (m) => {
      const fx = m as Fox, red = () => m.data.variant !== 'snow', isLand = (o: Mob) => o.def.type === 'chicken' || o.def.type === 'rabbit', isFish = (o: Mob) => !!o.def.school;
      m.goals.add(0, new FloatGoal(m)); m.goals.add(0, new ClimbOnTopOfPowderSnowGoal(m)); m.goals.add(1, new FaceplantGoal(fx)); m.goals.add(2, new FoxPanicGoal(fx)); m.goals.add(3, new BreedGoal(m, 1.0));
      // (AVOID_PLAYERS: not one sneaking; not the player it trusts; not while it defends)
      m.goals.add(4, new AvoidEntityGoal(m, { player: () => !m.world.player.sneaking && !m.data.trusted && !m.data.defending }, 16, 1.6, 1.4));
      m.goals.add(4, new AvoidEntityGoal(m, { mob: (o) => o.def.type === 'wolf' && !o.data.tame && !m.data.defending }, 8, 1.6, 1.4));
      m.goals.add(4, new AvoidEntityGoal(m, { mob: (o) => o.def.type === 'polar_bear' && !m.data.defending }, 8, 1.6, 1.4));
      m.goals.add(5, new StalkPreyGoal(fx)); m.goals.add(6, new PounceGoal(fx)); m.goals.add(6, new SeekShelterGoal(fx, 1.25)); m.goals.add(7, new FoxMeleeAttackGoal(fx)); m.goals.add(7, new SleepGoal(fx));
      m.goals.add(8, new FollowParentGoal(m, 1.25)); m.goals.add(9, new FoxStrollThroughVillageGoal(fx)); m.goals.add(10, new EatBerriesGoal(fx)); m.goals.add(10, new LeapAtTargetGoal(m, 0.4));
      m.goals.add(11, new WaterAvoidingRandomStrollGoal(m, 1.0)); m.goals.add(11, new SearchForItemsGoal(fx)); m.goals.add(12, new LookAtPlayerGoal(m, 24)); m.goals.add(13, new PerchGoal(fx));
      m.targets.add(3, new DefendTrustedTargetGoal(fx));
      // Fox.setTargetGoals: red foxes go first for chickens and rabbits (and young turtles on land), snow foxes for fish
      const turtle = (o: Mob) => o.def.type === 'turtle' && o.baby && !o.inWater;
      m.targets.add(4, new NearestMobTargetGoal(m, (o) => (red() ? isLand(o) : isFish(o)), false, 10));
      m.targets.add(4, new NearestMobTargetGoal(m, turtle, false, 10, () => red()));
      m.targets.add(6, new NearestMobTargetGoal(m, (o) => (red() ? isFish(o) : isLand(o)), false, 20));
      m.targets.add(6, new NearestMobTargetGoal(m, turtle, false, 10, () => !red()));
    },
  };
}
export type { Target };
/**
 * Fox.FoxStrollThroughVillageGoal (StrollThroughVillageGoal every 100 ticks or so, at night): near a village, a fox that is
 * not asleep, sitting, defending or hunting heads for a spot on land as deep in the village as it can find, ten blocks of
 * the way at a time (at the surface there); a spot it cannot reach makes it wander eight blocks about instead
 */
class FoxStrollThroughVillageGoal extends Goal {
  private wanted: number[] | null = null;
  constructor(private f: Fox) { super(); this.flags = MOVE; }
  private canMove() { const f = this.f; return !f.sleeping && !f.data.sitting && !f.data.defending && !f.target; }
  canUse() {
    const f = this.f, w = f.world, h = w.raids;
    if (f.riders.length || w.brightOutside() || f.rnd.int(this.delay(200)) !== 0 || !h?.sectionsToVillage) return false;
    if (h.sectionsToVillage(Math.floor(f.x), Math.floor(f.y), Math.floor(f.z), 6) > 6) return false;
    const p = landRandomPosScored(f, 15, 7, (q) => -h.sectionsToVillage!(q[0], q[1], q[2], 6));
    this.wanted = p ? [Math.floor(p[0]), Math.floor(p[1]), Math.floor(p[2])] : null;
    return this.wanted !== null && this.canMove();
  }
  // (it goes on only while the path leads to the very spot, which the steps of ten blocks never do: one tick of it, and the
  // fox walks the path it set)
  canContinue() { return false; }
  start() { this.f.clearStates(); }
  tick() {
    const f = this.f, w = f.world, p = this.wanted; if (!p || !f.nav.isDone()) return;
    if ((p[0] + 0.5 - f.x) ** 2 + (p[1] + 0.5 - f.y) ** 2 + (p[2] + 0.5 - f.z) ** 2 < 100) return;
    // ten blocks towards a point two fifths of the way back from the spot
    const tx = p[0] + 0.5 + (f.x - p[0] - 0.5) * 0.4, tz = p[2] + 0.5 + (f.z - p[2] - 0.5) * 0.4, ty = p[1] + (f.y - p[1]) * 0.4;
    const dx = tx - f.x, dy = ty - f.y, dz = tz - f.z, n = Math.hypot(dx, dy, dz) || 1;
    const gx = Math.floor(f.x + (dx / n) * 10), gz = Math.floor(f.z + (dz / n) * 10), gy = w.heightNoLeaves?.(gx, gz) ?? Math.floor(f.y + (dy / n) * 10);
    if (!f.nav.moveTo(gx, gy, gz, 1.0)) {
      const rx = Math.floor(f.x) - 8 + f.rnd.int(16), rz = Math.floor(f.z) - 8 + f.rnd.int(16);
      f.nav.moveTo(rx, w.heightNoLeaves?.(rx, rz) ?? Math.floor(f.y), rz, 1.0);
    }
  }
}
