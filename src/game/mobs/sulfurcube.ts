// SulfurCube (an AbstractCubeMob and an AgeableMob, of the MONSTER category but no enemy): a harmless cube of jelly that hops
// about the sulfur caves. A grown one swallows a block it finds lying about or is handed (the sulfur_cube_swallowable tag)
// and then lies still as a cube of that block; the block's archetype (data/minecraft/sulfur_cube_archetype) decides how far
// a blow sends it, how it bounces, slides and floats, whether it burns what touches it and whether it blows up. Shears get
// the block back out, a bucket takes a grown cube along, and slime balls make a young one grow up. Killed, a grown cube
// splits into two young ones.
import { Mob, type MobDef, type MobWorld, type Target, type HurtSource, type KnockCtx, type PlayerRef } from './entity';
import { Slime, CubeMoveControl, CubeFloatGoal, CubeRandomDirectionGoal, CubeKeepOnJumpingGoal } from './slime';
import { Goal, LOOK, reduced, visibilityPercent } from './goals';
import { LookControl } from './nav';
import { IS_FIRE, NO_KNOCKBACK } from '../combat';
import { sinT, cosT } from '../../gen/num';
import type { ItemStack } from '../items';

const f = Math.fround, DEG = Math.PI / 180;
/** SulfurCubeArchetype, as the data gives it */
export interface CubeArchetype {
  /** the attribute values it gives (AttributeInstance.calculateValue over the cube's base values, sanitized) */
  kbResist: number; explosionKbResist: number; bounciness: number; friction: number; airDrag: number;
  buoyant: boolean;
  explosion: { power: number; fire: boolean; fuse: number } | null;
  contact: { type: string; amount: number | { min: number; max: number }; toSource: boolean } | null;
  hPower: number; vPower: number;
  hit: string; push: string; pushThreshold: number; pushCooldown: number;
  /** (26.4) location_based_effects: conditional enchantment location effects (the cold one's frosted ice) */
  locationEffects: { effect: any; requirements?: any }[];
}
/** SulfurCubeArchetype.DEFAULT_KNOCKBACK_MODIFIERS and DEFAULT_SOUND_SETTINGS */
const DEFAULT_KB = [0.33, 0.06], DEFAULT_SOUNDS = { hit: 'entity.sulfur_cube.regular.hit', push: 'entity.sulfur_cube.regular.push', pushThreshold: 0.2, pushCooldown: 0.5 };
/** the attributes an archetype changes: base value and range (Attributes) */
const ATTRS: Record<string, [number, number, number]> = {
  knockback_resistance: [0, -2, 1], explosion_knockback_resistance: [0, 0, 1], bounciness: [0, 0, 1], friction_modifier: [1, 0, 2048], air_drag_modifier: [1, 0, 2048],
};
/** an archetype file of the data: its attribute modifiers applied to the base values (add_value, add_multiplied_base, add_multiplied_total) */
export function cubeArchetype(j: any): CubeArchetype {
  const val = (attr: string) => {
    const [base, lo, hi] = ATTRS[attr], mods = (j.attribute_modifiers ?? []).filter((m: any) => String(m.attribute).replace('minecraft:', '') === attr);
    let b = base; for (const m of mods) if (m.operation === 'add_value') b += m.amount;
    let r = b; for (const m of mods) if (m.operation === 'add_multiplied_base') r += b * m.amount;
    for (const m of mods) if (m.operation === 'add_multiplied_total') r *= 1 + m.amount;
    return Math.min(Math.max(r, lo), hi);
  };
  const ex = j.explosion, cd = j.contact_damage, ss = j.sound_settings, kb = j.knockback_modifiers, sound = (v: any) => String(typeof v === 'string' ? v : v?.sound_id ?? '').replace('minecraft:', '');
  return {
    kbResist: val('knockback_resistance'), explosionKbResist: val('explosion_knockback_resistance'), bounciness: val('bounciness'), friction: val('friction_modifier'), airDrag: val('air_drag_modifier'),
    buoyant: !!j.buoyant,
    explosion: ex ? { power: ex.power ?? 0, fire: !!ex.causes_fire, fuse: ex.fuse ?? 80 } : null,
    contact: cd ? { type: String(cd.damage_type).replace('minecraft:', ''), amount: typeof cd.amount === 'number' ? cd.amount : { min: cd.amount?.min_inclusive ?? 0, max: cd.amount?.max_exclusive ?? 0 }, toSource: !!cd.attribute_to_source } : null,
    hPower: kb ? f(kb.horizontal_power) : DEFAULT_KB[0], vPower: kb ? f(kb.vertical_power) : DEFAULT_KB[1],
    hit: ss ? sound(ss.hit_sound) : DEFAULT_SOUNDS.hit, push: ss ? sound(ss.push_sound) : DEFAULT_SOUNDS.push,
    pushThreshold: ss ? ss.push_sound_impulse_threshold : DEFAULT_SOUNDS.pushThreshold, pushCooldown: ss ? ss.push_sound_cooldown : DEFAULT_SOUNDS.pushCooldown,
    locationEffects: Array.isArray(j.location_based_effects) ? j.location_based_effects : [],
  };
}
/** what sulfur cubes need from the game */
export interface SulfurCubeHooks {
  /** the archetype of a swallowed item (each swallowable item has one) */
  archetype(item: string): CubeArchetype | null;
  /** the game rule tnt_explodes */
  tntExplodes(): boolean;
  /** Level.explode by the cube (ExplosionInteraction.TNT, or NONE without mob griefing) */
  explode(m: SulfurCube, x: number, y: number, z: number, power: number, fire: boolean): void;
  /** SignalGetter.getBestOwnOrNeighbourSignal: the power of the block at a position or of what is next to it */
  signal(x: number, y: number, z: number): number;
  /** Leashable.dropLeash */
  dropLeash(m: SulfurCube): void;
  /** ConditionalEffect.matches for a location effect of its archetype (the cube as THIS_ENTITY, at level 1) */
  locationCond?(m: SulfurCube, requirements: any, active: boolean): boolean;
  /** EnchantmentLocationBasedEffect.onChangedBlock at the cube (replace_disk) */
  locationEffect?(m: SulfurCube, effect: any, becameActive: boolean): void;
}

export class SulfurCube extends Slime {
  private pushSoundCooldown = 0; private goalsOn = true;
  /** (26.4) the block position the location effects last ran at, and which of its archetype's are on */
  private lastBlock = ''; private activeLoc = new Set<number>(); private locArchetype: CubeArchetype | null = null;
  constructor(w: MobWorld, def: MobDef) {
    super(w, def);
    this.lookCtl = new SulfurCubeLookControl(this); this.moveCtl = new SulfurCubeMoveControl(this);
  }
  private get hooks(): SulfurCubeHooks | undefined { return this.world.cubes; }
  /** the block it holds (EquipmentSlot.BODY) */
  get bodyItem(): ItemStack | null { return (this.data.body as ItemStack | undefined) ?? null; }
  get hasBody(): boolean { return !!this.bodyItem; }
  /** the archetype of what it holds (SulfurCube.collectEquipmentChanges) */
  get archetype(): CubeArchetype | null { const b = this.bodyItem; return b ? this.hooks?.archetype(b.id) ?? null : null; }
  /** the fuse in ticks (-1: not lit) */
  get fuse(): number { return this.data.fuse ?? -1; }
  set fuse(v: number) { this.data.fuse = v; }
  get primed(): boolean { return this.fuse >= 0; }
  get pickupTimer(): number { return this.data.pickupTimer ?? 0; }
  set pickupTimer(v: number) { this.data.pickupTimer = v; }
  /** SulfurCube.canExplode: it holds TNT, is alive and not lit yet */
  canExplode(): boolean { return !!this.archetype?.explosion && this.alive && !this.primed; }

  // ---------------- size, health, sounds
  get width(): number { return (0.49 * this.size) * this.scale; }
  get height(): number { return (0.49 * this.size) * this.scale; }
  get eyeHeight(): number { return (0.175 * this.size) * this.scale; }
  /** SulfurCube.setCubeMobHealth */
  get kindHealth(): number { return 4 * this.size; }
  /** SulfurCube.setSize: the smallest size is a young one */
  setSize(size: number, heal: boolean) { super.setSize(size, heal); if (heal && this.size === 1 && !this.baby) this.age = -24000; }
  /** SulfurCube.ageBoundaryReached: grown up, it is full size */
  protected ageBoundaryReached() { super.ageBoundaryReached(); if (!this.baby) this.setSize(2, true); }
  /** SulfurCube.getBaseExperienceReward (and LivingEntity.shouldDropExperience: none from a young one) */
  experienceReward(): number { return this.baby ? 0 : 1 + this.rnd.int(2); }
  /** SulfurCube.canDealDamage: it never attacks */
  canDealDamage(): boolean { return false; }
  jumpSound(): string { return this.tiny ? 'entity.small_sulfur_cube.jump' : 'entity.sulfur_cube.jump'; }
  protected squishSound(): string { return this.tiny ? 'entity.small_sulfur_cube.squish' : this.hasBody ? 'entity.sulfur_cube.bounce' : 'entity.sulfur_cube.squish'; }
  /** AbstractCubeMob.getParticleType: ParticleTypes.SULFUR_CUBE_GOO */
  protected landParticle(x: number, y: number, z: number) { this.world.particle('sulfur_cube_goo', x, y, z, 0, 0, 0); }
  /** SulfurCube.playStepSound: none with a block in it */
  protected playStepSound(on: number) { if (!this.hasBody) super.playStepSound(on); }
  /** SulfurCube.getLeashOffset */
  leashOffset(): number[] { return [0, this.height / 2, 0]; }
  /** SulfurCube.canBeLeashed: only one that holds a block */
  canLeash(): boolean { return this.hasBody; }
  /** AgeableMob.canUseGoldenDandelion: a young one may be held young (it is no Monster) */
  canAgeLock(): boolean { return this.baby && this.ageLockTimer === 0; }
  /** SulfurCube.requiresCustomPersistence: one with a block in it, or let out of a bucket */
  customPersistence(): boolean { return this.hasBody || !!this.data.fromBucket; }
  /** PathfinderMob.getWalkTargetValue: no preference (it is neither Animal nor Monster) */
  walkTargetValue(): number { return 0; }

  // ---------------- what a block changes
  kbResist(): number { return this.archetype?.kbResist ?? 0; }
  explosionKbResist(): number { return this.archetype?.explosionKbResist ?? 0; }
  bounciness(): number { return this.archetype?.bounciness ?? 0; }
  frictionMod(): number { return this.archetype?.friction ?? 1; }
  airDragMod(): number { return this.archetype?.airDrag ?? 1; }
  /** SulfurCube.omnidirectionalAirMover: with a block it slows down as much going up as sideways */
  protected omniAir(): boolean { return this.hasBody; }
  /** SulfurCube.maxUpStep: none with a block in it */
  maxUpStep(): number { return this.hasBody ? 0 : super.maxUpStep(); }
  /** SulfurCube.canFreeze: not with a block in it */
  canFreeze(): boolean { return !this.hasBody && super.canFreeze(); }
  /** SulfurCube.canBreatheUnderwater: with a block in it */
  breathesUnderwater(): boolean { return this.hasBody || super.breathesUnderwater(); }
  /** SulfurCube.getFluidJumpThreshold */
  fluidJumpThreshold(): number { return this.height * 0.2; }
  /** SulfurCube.travelInFluid: a buoyant block bobs up to the surface */
  protected afterFluidTravel() {
    if (!this.hasBody || !this.archetype?.buoyant) return;
    const vibe = f(0.2 * sinT(f(this.tickCount * 0.4))), imm = (this.inWater ? this.waterHeight : this.lavaHeight) - this.fluidJumpThreshold() + vibe;
    if (imm > 0) this.vy += Math.min(1, imm) * f(0.04);
  }

  // ---------------- tick
  tick() {
    this.tickFuse(); if (this.removed) return;
    this.primeWhenPowered();
    this.equipmentChanged();
    // (LivingEntity.baseTick: a new block position runs the location effects, SulfurCube.onChangedBlock)
    const pos = Math.floor(this.x) + ',' + Math.floor(this.y) + ',' + Math.floor(this.z);
    if (pos !== this.lastBlock) { this.lastBlock = pos; this.onChangedBlock(); }
    super.tick();
  }
  /**
   * SulfurCube.onChangedBlock (26.4): each location effect of its archetype runs where its requirements hold (on the ground and
   * riding nothing, for the cold one's frosted ice) and stops where they no longer do
   */
  private onChangedBlock() {
    const a = this.archetype, h = this.hooks;
    if (a !== this.locArchetype) { this.locArchetype = a; this.activeLoc.clear(); }
    if (!a || !h?.locationCond || !h.locationEffect) return;
    a.locationEffects.forEach((e, i) => {
      const was = this.activeLoc.has(i);
      if (h.locationCond!(this, e.requirements, was)) { h.locationEffect!(this, e.effect, !was); this.activeLoc.add(i); }
      else this.activeLoc.delete(i);
    });
  }
  /** SulfurCube.tickFuse: the fuse burns down, and at nothing the cube goes off (where TNT may) and is gone without a trace */
  private tickFuse() {
    if (this.fuse > 0) this.fuse--;
    const ex = this.archetype?.explosion;
    if (!ex || this.fuse !== 0) return;
    if (this.leash) this.hooks?.dropLeash(this);
    if (this.hooks?.tntExplodes()) this.hooks.explode(this, this.x, this.y + this.height * 0.0625, this.z, ex.power, ex.fire);
    this.removed = true;
  }
  /** SulfurCube.primeWhenOnPoweredPosition */
  private primeWhenPowered() {
    if (!this.canExplode()) return;
    if ((this.hooks?.signal(Math.floor(this.x), Math.floor(this.y), Math.floor(this.z)) ?? 0) !== 0) this.primeTime(false);
  }
  /**
   * SulfurCube.primeTime: lit (a full fuse, or a short one when a blast set it off) it can no longer be hurt; the TNT sound
   * and GameEvent.PRIME_FUSE. False when it cannot (nothing to light, the game rule tnt_explodes)
   */
  primeTime(imminent: boolean): boolean {
    const ex = this.archetype?.explosion;
    if (!ex || !this.alive || !this.hooks?.tntExplodes() || this.primed) return false;
    // PrimedTnt.getRandomShortFuse
    this.fuse = imminent ? this.rnd.int(Math.max(1, Math.trunc(ex.fuse / 4))) + Math.trunc(ex.fuse / 8) : ex.fuse;
    this.data.invulnerable = true;
    this.playSound('entity.tnt.primed');
    this.gameEvent('prime_fuse');
    return true;
  }
  /**
   * SulfurCube.collectEquipmentChanges: with a block in it every goal is gone and it stops; empty again, it has its goals back
   */
  private equipmentChanged() {
    const has = this.hasBody;
    // (SulfurCube.collectEquipmentChanges, 26.4: the location effects of the old archetype stop; a new one's run at once)
    if (this.archetype !== this.locArchetype) this.onChangedBlock();
    if (has && this.goalsOn) { this.goals.clear(); this.targets.clear(); this.setSpeed(0); this.goalsOn = false; }
    else if (!has && !this.goalsOn) { this.def.goals(this); this.goalsOn = true; }
  }
  /** SulfurCube.customServerAiStep: the timers */
  protected customServerAiStep() {
    super.customServerAiStep();
    if (this.pickupTimer > 0) this.pickupTimer--;
    if (this.pushSoundCooldown > 0) this.pushSoundCooldown--;
  }
  protected aiStep() {
    super.aiStep();
    this.pickUpBlocks();
    this.contact();
  }
  /**
   * Mob.aiStep with SulfurCube.canPickUpLoot and pickUpItem: a grown one with nothing in it takes one swallowable block off an
   * item within reach (its box grown a block sideways), mob griefing permitting, unless it just let one out
   */
  private pickUpBlocks() {
    const w = this.world, h = w.villagers; if (!this.alive || this.hasBody || !h || !w.mobGriefing()) return;
    const b = this.box();
    for (const it of h.items([b[0] - 1, b[1], b[2] - 1, b[3] + 1, b[4], b[5] + 1])) {
      if (it.gone || it.stack.count <= 0 || !this.canHold(it.stack.id) || this.pickupTimer > 0) continue;
      // Mob.onItemPickup: THROWN_ITEM_PICKED_UP_BY_ENTITY for the player who threw it
      const adv = w.adv; if (it.thrown && adv) adv.itemEntity('thrown_item_picked_up_by_entity', { ...it.stack }, adv.mobEnt(this));
      this.data.body = { ...it.stack, count: 1 };
      this.playSound('entity.sulfur_cube.absorb', 1, 1);
      it.take(1, this);
      this.equipmentChanged();
    }
  }
  /** SulfurCube.canHoldItem: a grown one with nothing in it, and a swallowable block */
  canHold(id: string): boolean { return !this.hasBody && this.swallowable(id) && !this.baby; }
  swallowable(id: string | null): boolean { return !!id && this.world.inTag(id, 'sulfur_cube_swallowable'); }
  /** the items that tempt it (SulfurCubeTemptGoal): slime balls a young one, swallowable blocks a grown one */
  tempts(id: string | null): boolean { return !!id && (this.baby ? this.world.inTag(id, 'sulfur_cube_food') : this.swallowable(id)); }
  /**
   * SulfurCube.doPush and playerTouch: what it pushes and the player who touches it take the archetype's contact damage (a cube of
   * magma burns); a player who walks into one with a block in it shoves it along
   */
  private contact() {
    if (!this.alive) return;
    const b = this.box(), w = this.world, p = w.player;
    if (this.archetype?.contact) {
      for (const o of w.mobs) {
        if (o === this || o.removed || !o.alive) continue;
        const ob = o.box(); if (b[0] < ob[3] && b[3] > ob[0] && b[1] < ob[4] && b[4] > ob[1] && b[2] < ob[5] && b[5] > ob[2]) this.contactDamage(o);
      }
      const pw = p.width / 2;
      if (p.alive && !p.spectator && p.x - pw < b[3] && p.x + pw > b[0] && p.y < b[4] && p.y + p.height > b[1] && p.z - pw < b[5] && p.z + pw > b[2]) this.contactDamage(p);
    }
    // Player.touch: entities in the player's box grown by (1, 0.5, 1)
    const pw = p.width / 2;
    if (p.alive && !p.spectator && p.x - pw - 1 < b[3] && p.x + pw + 1 > b[0] && p.y - 0.5 < b[4] && p.y + p.height + 0.5 > b[1] && p.z - pw - 1 < b[5] && p.z + pw + 1 > b[2]) this.playerPush(p);
  }
  /** SulfurCube.applyContactDamage */
  private contactDamage(t: Target) {
    const c = this.archetype?.contact; if (!c) return;
    const amount = typeof c.amount === 'number' ? c.amount : c.amount.min + this.rnd.float() * (c.amount.max - c.amount.min);
    const src: HurtSource | null = c.toSource || t.isPlayer ? { by: this, x: this.x, y: this.y, z: this.z } : null;
    if (t.isPlayer) this.world.hurtPlayer(c.type, amount, src); else (t as Mob).hurt(c.type, amount, src);
  }
  /**
   * SulfurCube.playerPush: one with a block in it is pushed away from the player beside it (or from what the player rides) as
   * fast as the player moves (by 0.6, at most half a block a tick; slower from a vehicle), a little upwards on the ground; the
   * archetype's push sound past a threshold now and then, and its contact damage
   */
  private playerPush(p: PlayerRef) {
    if (!this.hasBody) return;
    const v = p.vehicle as { x: number; y: number; z: number; height?: number } | null | undefined;
    const pu = v && typeof v.x === 'number' ? v : p, ph = (pu as { height?: number }).height ?? p.height;
    const dx = this.x - pu.x, dz = this.z - pu.z, top = this.y + this.height;
    if (!(Math.hypot(dx, dz) < f(1.3) && pu.y <= top && pu.y + ph > this.y)) return;
    const kb = Math.max(0, 1 - this.kbResist()), l = Math.hypot(dx, dz), nx = l < 1.0e-4 ? 0 : (dx / l) * kb, nz = l < 1.0e-4 ? 0 : (dz / l) * kb;
    const scale = v ? f(0.16) : f(0.3), m = p.motion;
    const speed = Math.min(Math.max(Math.hypot(m[0], m[1], m[2]) * 2 * scale, 0), 0.5);
    const px = nx * speed, py = (this.onGround ? kb * f(0.3) : 0) * speed, pz = nz * speed;
    const a = this.archetype, thr = a?.pushThreshold ?? DEFAULT_SOUNDS.pushThreshold;
    if (px * px + py * py + pz * pz > thr * thr && this.pushSoundCooldown <= 0) {
      this.pushSoundCooldown = Math.trunc((a?.pushCooldown ?? DEFAULT_SOUNDS.pushCooldown) * 20);
      this.playSound(a?.push ?? DEFAULT_SOUNDS.push, 1, 1);
    }
    this.vx += px; this.vy += py; this.vz += pz;
    this.contactDamage(p);
  }

  // ---------------- damage
  /**
   * SulfurCube.hurtServer: with a block in it, fire (or a burning arrow) lights TNT and a blast lights it with a short fuse;
   * the blows of the sulfur_cube_with_block_immune_to tag only throw it about (no harm, no red), even once it is lit
   */
  hurt(type: string, amount: number, src: HurtSource | null = null): boolean {
    if (this.hasBody && this.alive) {
      const is = (tag: string) => this.world.damageIs?.(type, tag) ?? false;
      if (this.canExplode()) {
        if (IS_FIRE.has(type) || (src?.arrow?.fireTicks ?? 0) > 0) this.primeTime(false);
        else if (is('is_explosion')) this.primeTime(true);
      }
      if (is('sulfur_cube_with_block_immune_to')) {
        // LivingEntity.dealDefaultKnockback (a blocked blow: no damage tilt)
        if (!NO_KNOCKBACK.has(type)) {
          let xd = 0, zd = 0;
          if (src && src.mx !== undefined && src.mz !== undefined) { xd = -src.mx; zd = -src.mz; } else if (src && src.x !== undefined && src.z !== undefined) { xd = src.x - this.x; zd = src.z - this.z; }
          this.knockback(0.4, xd, zd, { by: src?.by ?? null, damage: amount });
        }
        return true;
      }
    }
    return super.hurt(type, amount, src);
  }
  /**
   * SulfurCube.knockback: with a block in it and somebody behind the blow, the archetype's powers, turned with where the
   * attacker aimed (across the cube sideways, high or low on it) and with how far above or below it stands, by the square root
   * of the damage (a quarter of the extra knockback's power more for that), less its resistance; the archetype's hit sound
   */
  knockback(power: number, xd: number, zd: number, ctx?: KnockCtx) {
    const by = ctx?.by, a = this.archetype;
    if (!by || !this.hasBody) { super.knockback(power, xd, zd, ctx); return; }
    const hp0 = a?.hPower ?? DEFAULT_KB[0], vp0 = a?.vPower ?? DEFAULT_KB[1];
    let hp = hp0, vp = vp0;
    const look = lookOf(by), ex = by.x, ey = by.eyeY, ez = by.z, b = this.box(), cx = (b[0] + b[3]) / 2, cy = (b[1] + b[4]) / 2, cz = (b[2] + b[5]) / 2;
    // applyHorizontalHitAngleScale: the knockback turns by 1.6 times the angle between the aim and the way to the cube
    let tx = cx - ex, ty = cy - ey, tz = cz - ez; const tl = Math.hypot(tx, ty, tz); if (tl >= 1.0e-4) { tx /= tl; ty /= tl; tz /= tl; } else tx = ty = tz = 0;
    const angleDiff = f(Math.atan2(look[0] * tz - look[2] * tx, look[0] * tx + look[2] * tz));
    const turned = rotate2(f(xd), f(zd), angleDiff * 1.6);
    // applyVerticalHitAnglePowerTransfer: aimed low it goes up more and along less, aimed high the other way
    const half = f(0.5 * this.height), unit = (x: number, y: number, z: number) => { const l = Math.hypot(x, y, z); return l < 1.0e-4 ? 0 : y / l; };
    const topY = unit(cx - ex, cy + half - ey, cz - ez), botY = unit(cx - ex, cy - half - ey, cz - ez);
    const t = (look[1] - topY) / (botY - topY), factor = f(t < 0 ? -1 : t > 1 ? 1 : -1 + t * 2);
    let ratio = Math.abs(f(factor * 0.5)); if (factor < 0) ratio = -ratio;
    hp = f(hp * f(1 - ratio)); vp = f(vp * f(1 + ratio));
    // applyVerticalPositionAnglePowerRotation: hit from below it rises, from above it is pushed down (no more than the powers allow)
    const fx = this.x - by.x, fy = this.y - by.y, fz = this.z - by.z, ang = f(Math.atan2(-fy, Math.hypot(fx, fz)));
    let [rh, rv] = rotate2(hp, vp, -ang * 0.8);
    const hr = hp0 > 0 ? Math.abs(rh) / hp0 : 0, vr = vp0 > 0 ? Math.abs(rv) / vp0 : 0, mx = Math.max(hr, vr);
    if (mx > 1) { rh = f(rh * f(1 / mx)); rv = f(rv * f(1 / mx)); }
    hp = rh; vp = rv;
    const mult = f(f(Math.sqrt(ctx?.damage ?? 0)) * (ctx?.effect ? f(f(power) * 0.25) : 1));
    hp = f(hp * mult); vp = f(vp * mult);
    const kr = this.kbResist(); hp = f(hp * f(1 - kr)); vp = f(vp * f(1 - kr));
    hp = Math.min(Math.max(f(hp * 0.4), -128), 128); vp = Math.min(Math.max(vp, -128), 128);
    const hl = Math.hypot(turned[0], turned[1]), kx = hl < 1.0e-4 ? 0 : (turned[0] / hl) * hp, kz = hl < 1.0e-4 ? 0 : (turned[1] / hl) * hp;
    this.vx -= kx; this.vy += vp * 1.2; this.vz -= kz;
    this.playSound(a?.hit ?? DEFAULT_SOUNDS.hit, 1, 1);
  }
  /** death: what it held drops (a guaranteed drop), and a grown one splits into two young ones unless it was lit */
  protected die() {
    const body = this.bodyItem;
    super.die();
    if (body && !this.baby) { this.world.spawnItem(this.x, this.y, this.z, body); this.data.body = undefined; }
  }
  /** SulfurCube.getSplitCount: two, none once lit */
  protected splitCount(): number { return this.primed ? 0 : 2; }
  /** SulfurCube.setUpSplitCube: the halves are young */
  protected setUpSplit(c: Slime, half: number) { c.age = -24000; super.setUpSplit(c, half); }

  // ---------------- what the player does to it
  /**
   * SulfurCube.equipItem: a grown one takes a swallowable block in (not one it holds already); what it held drops above it.
   * False when it will not
   */
  equipItem(st: ItemStack): boolean {
    // (26.4: not while lit)
    if (this.baby || this.primed) return false;
    const cur = this.bodyItem;
    if (cur) {
      if (cur.id === st.id) return false;
      this.world.spawnItem(this.x, this.y + this.height, this.z, cur);
    }
    this.data.body = { ...st, count: 1 };
    this.equipmentChanged();
    this.playSound('entity.sulfur_cube.absorb', 1, 1);
    return true;
  }
  /** SulfurCube.shear: the block comes out above it, with the eject sound, and it takes nothing up for five seconds */
  shear() {
    const st = this.bodyItem; this.data.body = undefined; this.equipmentChanged();
    if (st) this.world.spawnItem(this.x, this.y + this.height, this.z, st);
    this.playSound('entity.sulfur_cube.eject', 1, 1);
    this.pickupTimer = 100;
  }
  /**
   * SulfurCube.mobInteract, as far as the cube decides: slime balls grow a young one; a grown one that is lit pays no heed;
   * flint and steel or a fire charge light TNT in it ('disabled' without the game rule), shears take its block out, a
   * swallowable block goes in, an empty bucket takes it
   */
  interactWith(held: ItemStack | null): 'feed' | 'pass' | 'light' | 'disabled' | 'shear' | 'swallow' | 'bucket' | 'none' {
    const id = held?.id ?? null;
    if (this.baby) {
      if (id && this.world.inTag(id, 'sulfur_cube_food') && !this.data.ageLocked) {
        // AgeableMob.ageUp(getSpeedUpSecondsWhenFeeding(-age), true)
        this.age = Math.min(0, this.age + Math.trunc(Math.trunc(-this.age / 20) * 0.1) * 20);
        if (this.age === 0) { this.age = this.forcedAge; if (this.age >= 0) this.ageBoundaryReached(); }
        this.playSound('entity.small_sulfur_cube.eat');
        return 'feed';
      }
      return 'none';
    }
    if (this.primed) return 'pass';
    if (this.canExplode() && (id === 'flint_and_steel' || id === 'fire_charge')) {
      if (!this.hooks?.tntExplodes()) return 'disabled';
      this.primeTime(false); return 'light';
    }
    if (id === 'shears' && this.hasBody) { this.shear(); this.gameEvent('shear'); return 'shear'; }
    if (id && this.swallowable(id)) return this.equipItem(held!) ? 'swallow' : 'pass';
    if (id === 'bucket' && this.alive) return 'bucket';
    return 'none';
  }
  /** Bucketable.saveDefaultDataToBucketTag and SulfurCube.saveToBucketTag: its health, name, block, age */
  bucketData(): Record<string, unknown> {
    const d = this.data;
    return { health: this.health, age: this.age, ageLocked: !!d.ageLocked, ...(this.bodyItem ? { body: { ...this.bodyItem } } : {}), ...(d.customName !== undefined ? { customName: d.customName } : {}) };
  }
  /** Bucketable.loadDefaultDataFromBucketTag, SulfurCube.loadFromBucketTag and the SULFUR_CUBE_CONTENT component */
  loadBucket(d: Record<string, any>) {
    if (d.body) this.data.body = { ...d.body, count: 1 };
    if (typeof d.age === 'number') { const wasBaby = this.baby; this.age = d.age; if (wasBaby !== this.baby && !this.baby) this.setSize(2, true); }
    if (d.ageLocked) this.data.ageLocked = true;
    if (typeof d.health === 'number') this.health = Math.min(d.health, this.maxHealth);
    if (d.customName !== undefined) this.data.customName = d.customName;
    this.data.fromBucket = true;
  }
}
/** SulfurCube.SulfurCubeLookControl: with a block in it, it squares up to the nearest quarter turn */
class SulfurCubeLookControl extends LookControl {
  constructor(private cube: SulfurCube) { super(cube); }
  tick() {
    const c = this.cube; if (!c.hasBody) { super.tick(); return; }
    // Mth.wrapDegrees90
    let close = f(c.yRot % 90); if (close >= 45) close -= 90; if (close < -45) close += 90;
    c.yRot = f(c.yRot - close); c.yHeadRot = c.yRot;
  }
}
/** SulfurCube.SulfurCubeMobMoveControl: it only hops while empty */
class SulfurCubeMoveControl extends CubeMoveControl {
  constructor(private cube: SulfurCube) { super(cube); }
  tick() { if (!this.cube.hasBody) super.tick(); }
}
const ctl = (m: Mob) => m.moveCtl as CubeMoveControl;
/** SulfurCube.SulfurCubeTemptGoal (TemptGoal.ForNonPathfinders): it hops towards a player within 8 blocks holding what tempts it */
class SulfurCubeTemptGoal extends Goal {
  private calm = 0;
  constructor(private m: SulfurCube) { super(); this.flags = LOOK; }
  canUse() {
    if (this.calm > 0) { this.calm--; return false; }
    const m = this.m, p = m.world.player;
    const r = Math.max(m.attrValue('tempt_range') * visibilityPercent(p, m), 2);
    return p.alive && !p.spectator && m.distSq(p.x, p.y, p.z) <= r * r && (m.tempts(p.held) || m.tempts(p.offhand));
  }
  stop() { ctl(this.m).setWantedMovement(0); this.calm = reduced(100); }
  tick() {
    const m = this.m, p = m.world.player;
    m.lookCtl.setLookAt(p.x, p.eyeY, p.z, m.maxHeadYRot() + 20, m.maxHeadXRot());
    if (m.distSq(p.x, p.y, p.z) < 1) ctl(m).setWantedMovement(0);
    else { m.lookAt(p, 10, 10); ctl(m).setDirection(m.yRot, true); }
  }
}
/** SulfurCube.SulfurCubeSearchForItemsGoal: a grown one hops after the nearest swallowable block lying within 8 blocks */
class SulfurCubeSearchGoal extends Goal {
  private target: { x: number; y: number; z: number } | null = null;
  constructor(private m: SulfurCube) { super(); this.flags = LOOK; }
  canUse() {
    const m = this.m, h = m.world.villagers; this.target = null;
    if (m.baby || m.pickupTimer > 0 || !h) return false;
    const b = m.box(); let best = Infinity;
    for (const it of h.items([b[0] - 8, b[1] - 8, b[2] - 8, b[3] + 8, b[4] + 8, b[5] + 8])) {
      if (it.gone || !m.swallowable(it.stack.id)) continue;
      const d = m.distSq(it.x, it.y, it.z); if (d < best) { best = d; this.target = it; }
    }
    return !!this.target;
  }
  tick() {
    const m = this.m, t = this.target; if (!t) return;
    m.lookAt({ x: t.x, y: t.y, z: t.z, eyeY: t.y + 0.125, width: 0.25, height: 0.25, alive: true, creative: false, sneaking: false, isPlayer: false }, 10, 10);
    ctl(m).setDirection(m.yRot, true);
  }
}
/** Entity.getLookAngle (calculateViewVector of its pitch and turn) of whoever struck */
function lookOf(t: Target): number[] {
  const xr = t.isPlayer ? (t as PlayerRef).pitch : (t as Mob).xRot, yr = t.isPlayer ? (t as PlayerRef).yaw : (t as Mob).yRot;
  const xRad = f(xr * DEG), yRad = f(-yr * DEG), yc = cosT(yRad), ys = sinT(yRad), xc = cosT(xRad), xs = sinT(xRad);
  const x = ys * xc, y = -xs, z = yc * xc, l = Math.hypot(x, y, z);
  return l < 1.0e-4 ? [0, 0, 0] : [x / l, y / l, z / l];
}
/** Vec2.rotate (Mth.cos and sin of the angle in radians) */
function rotate2(x: number, y: number, rad: number): [number, number] {
  const c = cosT(rad), s = sinT(rad);
  return [f(f(x * c) - f(y * s)), f(f(y * c) + f(x * s))];
}
export function sulfurCube(): MobDef {
  return {
    type: 'sulfur_cube', width: 0.49, height: 0.49, eye: 0.175, babyWidth: 0.49, babyHeight: 0.49, babyEye: 0.175, maxHealth: 8, speed: 0.4, shadow: 0.25,
    category: 'monster', food: '', xp: 1, create: (w, d) => new SulfurCube(w, d),
    sounds: { ambient: '', hurt: 'entity.sulfur_cube.hurt', death: 'entity.sulfur_cube.death', step: '' },
    sound: (m, kind) => (kind === 'ambient' ? undefined : (m as SulfurCube).tiny ? `entity.small_sulfur_cube.${kind}` : `entity.sulfur_cube.${kind}`),
    // SulfurCube.setSpawnSize: a young one is the small size, a grown one twice that
    equip: (m) => { (m as SulfurCube).setSize(m.baby ? 1 : 2, true); },
    // SulfurCube.checkSulfurCubeSpawnRules: anywhere it may stand (SpawnPlacements ON_GROUND), in any light
    spawnRule: () => true,
    // AbstractCubeMob.registerGoals and SulfurCube.addBehaviourGoals, in their order
    goals: (m) => {
      const s = m as SulfurCube;
      m.goals.add(1, new CubeFloatGoal(m)); m.goals.add(4, new CubeRandomDirectionGoal(m)); m.goals.add(5, new CubeKeepOnJumpingGoal(m));
      m.goals.add(2, new SulfurCubeTemptGoal(s)); m.goals.add(3, new SulfurCubeSearchGoal(s));
    },
  };
}
