// Nautiluses and zombie nautiluses (AbstractNautilus, Nautilus, ZombieNautilus, NautilusAi, ZombieNautilusAi): shelled
// swimmers of the oceans. Fed a pufferfish (one try in three) a nautilus is tamed; saddled it carries a player through the
// water along the rider's look, its breath keeps the rider's air from running out, and the jump key charges a dash. It
// wears nautilus armour, is healed with fish, and two tame ones breed a tame young one. A nautilus hit charges at whoever
// hit it, and now and then one charges a pufferfish. Zombie nautiluses (with corals in warm oceans) carry drowned with
// tridents and burn in the sun; they can be tamed and ridden too.
import { Mob, type MobDef, type MobWorld, type Target, type HurtSource } from './entity';
import { pickVariant, placeOf } from './variants';
import { BrainMob, trackBlock, trackEntity } from './piglin';
import { SmoothSwimmingMoveControl, SmoothSwimmingLookControl } from './dolphin';
import { targetSwimPos } from './frog';
import { PT } from './path';
import type { ItemStack } from '../items';
import { sinT, cosT } from '../../gen/num';

const f = Math.fround, DEG = Math.PI / 180;
const uniform = (m: Mob, lo: number, hi: number) => lo + m.rnd.int(hi - lo + 1);

export abstract class AbstractNautilus extends BrainMob {
  /** a player rides it */
  ridden = false;
  /** the dash: its cooldown (40 ticks), the charge the rider's jump key gave the next one, and the DASH flag */
  dashCooldown = 0; private jumpPending = 0; dashing = false;
  // ChargeAttack: running until this tick (-1: not), where it started, the speed it charges at
  private chargeEnd = -1; private chargeFrom = [0, 0, 0]; private chargeV = [0, 0, 0];
  constructor(w: MobWorld, def: MobDef) {
    super(w, def);
    this.moveCtl = new SmoothSwimmingMoveControl(this, 85, 10, f(0.011), 0, true);
    this.lookCtl = new SmoothSwimmingLookControl(this, 10);
    this.malusOverride.set(PT.WATER, 0);
    // WaterBoundPathNavigation
    this.nav.setWater(false);
  }
  get tame(): boolean { return !!this.data.tame; }
  /** the saddle and the body armour */
  get equip(): (ItemStack | null)[] { return (this.data.equip ??= [null, null]); }
  get saddled(): boolean { return !!this.equip[0]; }
  get isVehicle(): boolean { return this.ridden || this.riders.length > 0; }
  /** getControllingPassenger: the player on its saddle */
  get controlled(): boolean { return this.ridden && this.saddled; }
  /** the passenger attachment: on its back */
  seat(): [number, number, number] { return [0, this.baby ? 0.5 : f(1.1375), 0]; }
  /** isFood: what tames a wild grown one (pufferfish), else fish */
  isFoodItem(id: string): boolean { return this.world.inTag(id, !this.tame && !this.baby ? 'nautilus_taming_items' : 'nautilus_food'); }
  /** canUseSlot(SADDLE and BODY): a tame grown one that lives */
  canWear(): boolean { return this.alive && !this.baby && this.tame; }
  /** isEquippableInSlot: the item's slot, and the kinds it may go on (Equippable.allowedEntities) */
  canEquip(id: string, slot: 'saddle' | 'body'): boolean {
    const e = this.world.itemData.get(id, 'equippable') as { slot?: string; allowed_entities?: string | string[] } | undefined;
    if (!e || e.slot !== slot) return false;
    const allowed = e.allowed_entities;
    if (Array.isArray(allowed)) return allowed.some((a) => a.replace('minecraft:', '') === this.def.type);
    if (allowed && allowed.startsWith('#')) return !!this.def.tags?.has(allowed.slice(1).replace('minecraft:', ''));
    return !allowed || allowed.replace('minecraft:', '') === this.def.type;
  }
  /** getEquipSound: the saddle's own sounds (another under water), the armour's */
  equipSound(slot: 0 | 1, id: string): string {
    if (slot === 0) return this.eyeInWater ? 'item.nautilus_saddle_underwater_equip' : 'item.nautilus_saddle_equip';
    return String((this.world.itemData.get(id, 'equippable') as { equip_sound?: string } | undefined)?.equip_sound ?? 'item.armor.equip_nautilus').replace('minecraft:', '');
  }
  /** the dash and its being ready again, under water or not */
  protected abstract dashSound(): string; protected abstract dashReadySound(): string;
  /** the eating sound (Animal.playEatingSound) */
  protected playEatingSound() { this.playSound(this.eatSound(), this.soundVolume(), this.voicePitch()); }
  protected abstract eatSound(): string;
  /** isAggravated: angry at something, or after something */
  get aggravated(): boolean { return this.mem.has('angry_at') || this.mem.has('attack_target'); }
  /** removeWhenFarAway, but a tame one stays (requiresCustomPersistence) */
  despawns(): boolean { return !this.tame && !this.data.persistent; }
  walkTargetValue(): number { return 0; }
  /** canBeAffected: never poisoned */
  canBeAffected(id: string): boolean { return id !== 'poison' && super.canBeAffected(id); }

  // ---------------- riding
  /** PlayerRideableJumping.canJump and getJumpCooldown */
  canJump(): boolean { return this.saddled; }
  get jumpCooldown(): number { return this.dashCooldown; }
  /** onPlayerJump: the released jump key sets how strong the next dash is; handleStartJump: its sound, and the DASH flag */
  onPlayerJump(amount: number) {
    if (!this.saddled || this.dashCooldown > 0) return;
    this.jumpPending = amount >= 90 ? 1 : f(f(0.4) + f(f(f(0.4) * amount) / 90));
    if (amount > 0) { this.playSound(this.dashSound()); this.gameEvent('entity_action'); this.dashing = true; this.dashCooldown = this.dashCooldown === 0 ? 40 : this.dashCooldown; }
  }
  /** executeRidersJump: off along the rider's look, harder in the water */
  private dash(amount: number) {
    const p = this.world.player, yr = p.yaw * DEG, xr = p.pitch * DEG, c = Math.cos(xr);
    const k = (this.inWater ? f(1.2) : f(0.5)) * amount * this.speedAttr;
    this.vx += -Math.sin(yr) * c * k; this.vy += -Math.sin(xr) * k; this.vz += Math.cos(yr) * c * k;
    this.dashCooldown = 40; this.dashing = true;
  }
  /** travel with travelInWater (its own speed, a tenth of drag, no sinking) and LivingEntity.travelRidden */
  protected travel() {
    if (this.vehicle) { super.travel(); return; }
    if (this.controlled && this.alive) {
      const p = this.world.player, pr = f(p.pitch * f(DEG));
      // getRiddenInput: sideways as the keys say; forwards (or back at half) along the rider's look
      let up = 0, fwd = 0;
      if (p.moveZ !== 0) { fwd = cosT(pr); up = -sinT(pr); if (p.moveZ < 0) { fwd = f(fwd * -0.5); up = f(up * -0.5); } }
      // tickRidden: it turns half the way to the rider's view each tick and pitches by half of it; a charged dash goes off
      const yr = f(this.yRot + f(f(wrap(f(p.yaw - this.yRot))) * 0.5));
      this.yRot = f(yr % 360); this.xRot = Math.min(Math.max(f(f(p.pitch * 0.5) % 360), -90), 90);
      this.yRotO = this.yBodyRot = this.yHeadRot = this.yRot;
      if (this.jumpPending > 0 && !this.jumping) this.dash(this.jumpPending);
      this.jumpPending = 0;
      // getRiddenSpeed
      this.speed = f((this.inWater ? f(0.0325) : f(0.02)) * f(this.speedAttr));
      this.xxa = p.moveX; this.yya = up; this.zza = fwd;
    }
    if (!this.inWater) { super.travel(); return; }
    this.moveRelative(this.speed, this.xxa, this.yya, this.zza);
    this.move(this.vx, this.vy, this.vz);
    this.vx *= 0.9; this.vy *= 0.9; this.vz *= 0.9;
  }
  protected serverAiStep() {
    // (a player steering it does the moving: LivingEntity.isEffectiveAi is off)
    if (this.controlled) return;
    super.serverAiStep();
  }

  // ---------------- every tick
  tick() {
    super.tick();
    if (this.removed) return;
    // applyEffects: its rider keeps the Breath of the Nautilus, renewed every two seconds
    const p = this.world.player;
    if (this.ridden && p.alive && (!this.world.playerHasEffect?.('breath_of_the_nautilus') || this.world.gameTime() % 40 === 0)) this.world.giveEffect(p, { id: 'breath_of_the_nautilus', dur: 60, amp: 0, ambient: true, particles: true, icon: true });
    if (this.dashing && this.dashCooldown < 35) this.dashing = false;
    if (this.dashCooldown > 0 && --this.dashCooldown === 0) this.playSound(this.dashReadySound());
    if (this.inWater) this.bubbles();
  }
  /** spawnBubbles: from its mouth, more of them the faster it goes */
  private bubbles() {
    const speed = Math.hypot(this.vx, this.vy, this.vz), chance = Math.min(Math.max(speed * 2, f(0.15)), 1);
    if (!(this.rnd.float() < chance)) return;
    const xr = Math.min(Math.max(this.xRot, -10), 10) * DEG, yr = this.yRot * DEG, c = Math.cos(xr);
    const mx = -Math.sin(yr) * c, my = -Math.sin(xr), mz = Math.cos(yr) * c, spread = this.rnd.double() * 0.8 * (1 + speed);
    this.world.particle('bubble', this.x - mx * 1.1, this.y - my + 0.25, this.z - mz * 1.1, (this.rnd.float() - 0.5) * spread, (this.rnd.float() - 0.5) * spread, (this.rnd.float() - 0.5) * spread);
  }
  /** customServerAiStep: the brain, then checkRestriction */
  protected customServerAiStep() { super.customServerAiStep(); this.checkRestriction(); }
  /** checkRestriction: a tame one not on a lead and carrying no one keeps a home where it is, 32 blocks round unsaddled, 16 saddled */
  private checkRestriction() {
    if (this.leash || this.isVehicle || !this.tame) return;
    const r = !this.baby && !this.saddled ? 32 : 16, h = this.data.homeR as number[] | undefined;
    const bx = Math.floor(this.x), by = Math.floor(this.y), bz = Math.floor(this.z);
    if (!h || !((h[0] - bx) ** 2 + (h[1] - by) ** 2 + (h[2] - bz) ** 2 < (r + 8) * (r + 8)) || r !== h[3]) this.data.homeR = [bx, by, bz, r];
  }
  /** hurtServer: angry for twenty seconds at whoever hurt it (NautilusAi.setAngerTarget) */
  hurt(type: string, amount: number, src: HurtSource | null = null): boolean {
    const hit = super.hurt(type, amount, src), by = src?.by;
    if (hit && by && this.attackable(by, true)) { this.mem.erase('cant_reach_walk_target_since'); this.mem.set('angry_at', by, 400); }
    return hit;
  }
  /** finalizeSpawn (NautilusAi.initMemories): it leaves other creatures be for two or three minutes */
  initMemories() { this.mem.set('attack_target_cooldown', true, uniform(this, 2400, 3600)); }

  // ---------------- the player
  /**
   * mobInteract: sneaking opens a tame one's inventory; its taming food may tame a wild one (one try in three); food heals a
   * hurt one; then a saddle or armour goes on (a tame grown one); a tame one is ridden; else as any animal (breeding, growing).
   * 'pass' when nothing happened; 'consume' when the item is used up; 'bucket' when a fish bucket is left empty
   */
  interactWith(held: ItemStack | null, sneaking: boolean, open: () => void, ride: () => void): 'pass' | 'done' | 'consume' | 'bucket' {
    const id = held?.id ?? null, used = (): 'consume' | 'bucket' => (id && this.world.inTag(id, 'nautilus_bucket_food') ? 'bucket' : 'consume');
    if (this.baby) { if (id && this.isFoodItem(id) && this.interact(id)) return used(); return 'pass'; }
    if (this.tame && sneaking) { open(); return 'done'; }
    if (id) {
      if (!this.tame && this.isFoodItem(id)) { this.tryToTame(); return used(); }
      if (this.isFoodItem(id) && this.health < this.maxHealth) {
        // TamableAnimal.feed: twice the food's nourishment, or a point for a bucket
        const food = this.world.itemData.get(id, 'food') as { nutrition?: number } | undefined;
        this.health = Math.min(this.maxHealth, this.health + (food?.nutrition !== undefined ? 2 * food.nutrition : 1)); this.playEatingSound();
        return used();
      }
      for (const slot of [0, 1] as const) {
        const e = this.world.itemData.get(id, 'equippable') as { slot?: string; equip_on_interact?: boolean } | undefined;
        if (e?.equip_on_interact && e.slot === (slot === 0 ? 'saddle' : 'body') && this.canWear() && !this.equip[slot] && this.canEquip(id, slot === 0 ? 'saddle' : 'body')) {
          this.equip[slot] = { ...held!, count: 1 }; this.data.persistent = true; this.playSound(this.equipSound(slot, id), 1, 1);
          return 'consume';
        }
      }
    }
    if (this.tame && !sneaking && !(id && this.isFoodItem(id))) { ride(); return 'done'; }
    if (id && this.interact(id)) return used();
    return 'pass';
  }
  /** tryToTame: one try in three; hearts or smoke, and the eating sound */
  private tryToTame() {
    const ok = this.rnd.int(3) === 0;
    if (ok) { this.data.tame = true; this.data.persistent = true; this.nav.stop(); { const adv = this.world.adv; adv?.entityOnly('tame_animal', adv.mobEnt(this)); } }
    for (let i = 0; i < 7; i++) this.world.particle(ok ? 'heart' : 'smoke', this.x + (2 * this.rnd.double() - 1) * this.width, this.y + this.rnd.double() * this.height + 0.5, this.z + (2 * this.rnd.double() - 1) * this.width, this.rnd.gaussian() * 0.02, this.rnd.gaussian() * 0.02, this.rnd.gaussian() * 0.02);
    this.playEatingSound();
  }
  /** the saddle and the armour drop with the rest (guaranteed drops) */
  protected die() {
    for (const st of this.equip) if (st) this.world.spawnItem(this.x, this.y, this.z, st);
    this.data.equip = [null, null];
    super.die();
  }

  // ---------------- the brain (NautilusAi, ZombieNautilusAi)
  protected sense() {
    // HurtBySensor, TemptingSensor (its food within ten blocks), AdultSensor
    this.senseAnimal('nautilus_food');
  }
  /** RandomStroll.swim: in the water, to a spot somewhere along the water */
  private swimStroll(speed: number): boolean {
    if (this.mem.has('walk_target') || !this.inWater) return false;
    const p = targetSwimPos(this);
    if (p) this.setWalk(trackBlock(p[0], p[1], p[2]), speed, 0); else this.mem.erase('walk_target');
    return true;
  }
  /** NautilusAi.findNearestValidAttackTarget: in the water, grown and wild, whoever angered it; else now and then a pufferfish */
  private findTarget(): Target | undefined {
    const M = this.mem;
    if (M.has('breed_target') || !this.inWater || this.baby || this.tame) return undefined;
    const angry = M.get<Target>('angry_at');
    if (angry && angry.alive && (angry as { inWater?: boolean }).inWater && this.attackable(angry, true)) return angry;
    if (M.has('attack_target_cooldown')) return undefined;
    M.set('attack_target_cooldown', true, uniform(this, 2400, 3600));
    if (this.rnd.float() < 0.5) return undefined;
    return this.visible.find((t): t is Mob => t instanceof Mob && t.inWater && !!t.def.tags?.has('nautilus_hostiles'));
  }
  /** the idle activity's speeds: tempted, and whether it panics and breeds (a zombie nautilus does neither) */
  protected abstract get temptSpeed(): number;
  protected abstract get chargeAttackSpeed(): number;
  protected abstract get panics(): boolean;
  protected think() {
    const M = this.mem, now = this.world.gameTime();
    // the core: AnimalPanic (a nautilus), the cooldowns (the memories' own), then the sinks
    if (this.panics) this.animalPanic(now, f(1.6));
    // FIGHT: ChargeAttack, while it has a target, nobody tempts it, it is not breeding and the charge has cooled down
    if (this.chargeEnd >= 0) { this.chargeTick(now); return; }
    if (M.has('attack_target') && !M.has('tempting_player') && !M.has('breed_target') && !M.has('charge_cooldown_ticks')) { this.chargeStart(now); return; }
    // IDLE
    if (this.panics) this.makeLove(now, f(0.4), 2);
    if (!this.temptTick(this.temptSpeed, this.baby ? 2.5 : 3.5)) this.startTempt(this.temptSpeed, this.baby ? 2.5 : 3.5);
    // StartAttacking
    if (!M.has('attack_target')) { const t = this.findTarget(); if (t) { M.set('attack_target', t); M.erase('cant_reach_walk_target_since'); } }
    // the gate while it goes nowhere: a swim, else to what it looks at
    if (!M.has('walk_target')) { this.swimStroll(1); if (!M.has('walk_target')) this.walkToLook(1, 3); }
  }
  // ---------------- ChargeAttack (sixty ticks at most)
  private chargeStart(now: number) {
    const t = this.mem.get<Target>('attack_target'); if (!t) return;
    this.chargeFrom = [this.x, this.y, this.z];
    const dx = t.x - this.x, dy = t.y - this.y, dz = t.z - this.z, l = Math.hypot(dx, dy, dz) || 1, s = this.chargeAttackSpeed;
    this.chargeV = [(dx / l) * s, (dy / l) * s, (dz / l) * s];
    this.chargeEnd = now + 60;
    if (this.chargeGoes()) this.playSound(this.dashSound(), 1, 1);
    this.chargeTick(now);
  }
  /** canStillUse: wild, within twelve blocks of where it set off, the target within eleven and in sight, not cooling down */
  private chargeGoes(): boolean {
    const t = this.mem.get<Target>('attack_target'); if (!t || !t.alive || this.tame) return false;
    const f0 = this.chargeFrom;
    if ((this.x - f0[0]) ** 2 + (this.y - f0[1]) ** 2 + (this.z - f0[2]) ** 2 >= 144) return false;
    if ((t.x - this.x) ** 2 + (t.y - this.y) ** 2 + (t.z - this.z) ** 2 >= 121) return false;
    return this.canSee(t.x, t.eyeY, t.z) && !this.mem.has('charge_cooldown_ticks');
  }
  private chargeTick(now: number) {
    const M = this.mem;
    if (now > this.chargeEnd || !this.chargeGoes()) { this.chargeStop(); return; }
    const t = M.get<Target>('attack_target')!;
    this.lookAt(t, 360, 360);
    this.vx = this.chargeV[0]; this.vy = this.chargeV[1]; this.vz = this.chargeV[2];
    // the first living thing it may fight in its box (not its own rider) takes the blow and is thrown
    const b = this.box(), meets = (q: number[]) => b[0] < q[3] && b[3] > q[0] && b[1] < q[4] && b[4] > q[1] && b[2] < q[5] && b[5] > q[2];
    const p = this.world.player, pw = p.width / 2;
    let hit: Target | null = null;
    if (p.alive && !p.creative && !p.spectator && meets([p.x - pw, p.y, p.z - pw, p.x + pw, p.y + p.height, p.z + pw])) hit = p;
    else for (const o of this.world.mobs) if (o !== this && o.alive && this.attackable(o, true) && meets(o.box()) && (this.world.mobGriefing() || o.def.type !== 'armor_stand')) { hit = o; break; }
    if (!hit) return;
    if (hit === p && this.ridden) return;
    if (!hit.isPlayer && (hit as Mob).vehicle === this) return;
    const dmg = this.def.attackDamage ?? 3, src: HurtSource = { by: this, x: this.x, y: this.y, z: this.z };
    if (hit.isPlayer) this.world.hurtPlayer('mob', dmg, src); else (hit as Mob).hurt('mob', dmg, src);
    // dealKnockBack: by its charge speed (with speed and slowness), twice over, the way it faces
    const sp = this.effects.amp('speed') + 1, sl = this.effects.amp('slowness') + 1;
    const power = (Math.min(Math.max(this.chargeAttackSpeed * this.speedAttr, 0.2), 2) + 0.25 * (sp - sl)) * 2, s = Math.sin(this.yRot * DEG), c = -Math.cos(this.yRot * DEG);
    if (power > 0) {
      if (hit.isPlayer) this.world.knockPlayer?.(power, s, c); else (hit as Mob).knockback(power, s, c);
      this.vx *= 0.6; this.vz *= 0.6;
    }
    this.chargeStop();
  }
  private chargeStop() {
    this.chargeEnd = -1;
    this.mem.set('charge_cooldown_ticks', true, 80); this.mem.erase('attack_target');
  }
}

export class Nautilus extends AbstractNautilus {
  protected get temptSpeed() { return f(1.3); }
  protected get chargeAttackSpeed() { return f(0.6); }
  protected get panics() { return true; }
  private under(): boolean { return this.eyeInWater; }
  protected dashSound() { return this.under() ? 'entity.nautilus.dash' : 'entity.nautilus.dash_land'; }
  protected dashReadySound() { return this.under() ? 'entity.nautilus.dash_ready' : 'entity.nautilus.dash_ready_land'; }
  protected eatSound() { return this.baby ? 'entity.baby_nautilus.eat' : 'entity.nautilus.eat'; }
  swimSoundName(): string { return this.baby ? 'entity.baby_nautilus.swim' : 'entity.nautilus.swim'; }
  /** Nautilus.handleAirSupply: out of the water its fifteen seconds of air run out, then it dries out */
  protected handleAirSupply(preAir: number) {
    if (this.alive && !this.inWater) { this.airSupply = preAir - 1; if (this.airSupply <= -20) { this.airSupply = 0; this.hurt('dry_out', 2); } }
    else this.airSupply = 300;
  }
  /** canBeLeashed: not while it is angry */
  canLeash(): boolean { return !this.aggravated; }
}
export class ZombieNautilus extends AbstractNautilus {
  protected get temptSpeed() { return f(0.9); }
  protected get chargeAttackSpeed() { return f(0.5); }
  protected get panics() { return false; }
  private under(): boolean { return this.eyeInWater; }
  protected dashSound() { return this.under() ? 'entity.zombie_nautilus.dash' : 'entity.zombie_nautilus.dash_land'; }
  protected dashReadySound() { return this.under() ? 'entity.zombie_nautilus.dash_ready' : 'entity.zombie_nautilus.dash_ready_land'; }
  protected eatSound() { return 'entity.zombie_nautilus.eat'; }
  swimSoundName(): string { return 'entity.zombie_nautilus.swim'; }
  /** sunProtectionSlot BODY: armour keeps the sun off */
  protected sunShield(_wear: number): boolean { return !!this.equip[1]; }
  /** canBeLeashed: not while it is angry or a mob rides it */
  canLeash(): boolean { return !this.aggravated && !(this.riders[0] instanceof Mob); }
}

/** Mth.wrapDegrees */
function wrap(a: number): number { let d = a % 360; if (d >= 180) d -= 360; if (d < -180) d += 360; return d; }

export function nautiluses(biomeHas: (biome: string, tag: string) => boolean): Record<string, MobDef> {
  // AbstractNautilus.createAttributes; the sounds of each kind under water and on land (and a young one's own)
  const base = {
    width: 0.875, height: 0.95, eye: 0.2751, babyWidth: f(0.875 * 0.5), babyHeight: f(0.95 * 0.5), babyEye: f(0.2751 * 0.5), seat: f(1.1375),
    maxHealth: 15, speed: 1, attackDamage: 3, knockbackResistance: f(0.3), shadow: 0.7, notPushedByFluid: true, placement: 'water' as const, waterAnimal: true,
    food: 'nautilus_food', family: 'nautilus', goals: () => {},
  };
  const voice = (k: string) => (m: Mob, kind: 'ambient' | 'hurt' | 'death') => `entity.${m.baby && k === 'nautilus' ? 'baby_nautilus' : k}.${kind}${m.eyeInWater ? '' : '_land'}`;
  return {
    nautilus: {
      ...base, type: 'nautilus', category: 'water_creature', maxCluster: 1, create: (w, d) => new Nautilus(w, d),
      sounds: { ambient: 'entity.nautilus.ambient', hurt: 'entity.nautilus.hurt', death: 'entity.nautilus.death', step: '' }, sound: voice('nautilus'),
      // AbstractNautilus.checkNautilusSpawnRules: five to twenty-five blocks under the sea's surface, water above and below
      spawnRule: (c) => c.y >= c.seaLevel - 25 && c.y <= c.seaLevel - 5 && c.fluid(0, -1, 0) === 1 && c.block(0, 1, 0) === 'water',
      finalize: (m) => (m as AbstractNautilus).initMemories(),
      // Nautilus.getBreedOffspring: the young of a tame one is tame
      breed: (child, parent) => { if (parent.data.tame) { child.data.tame = true; child.data.persistent = true; } },
    },
    zombie_nautilus: {
      ...base, type: 'zombie_nautilus', speed: f(1.1), monster: true, sunSensitive: true, sunSlot: 'body', ageable: false, fixedAge: true, create: (w, d) => new ZombieNautilus(w, d),
      sounds: { ambient: 'entity.zombie_nautilus.ambient', hurt: 'entity.zombie_nautilus.hurt', death: 'entity.zombie_nautilus.death', step: '' }, sound: voice('zombie_nautilus'),
      spawnRule: () => false,
      // ZombieNautilus.finalizeSpawn: the variant of the place (the coral one in warm oceans: SPAWNS_CORAL_VARIANT_ZOMBIE_NAUTILUS)
      finalize: (m, biome) => { (m as AbstractNautilus).initMemories(); m.data.variant = pickVariant('zombie_nautilus_variant', placeOf(m, biome), (n) => m.rnd.int(n)) ?? m.data.variant ?? 'temperate'; },
    },
  };
}
