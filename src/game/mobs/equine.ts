// Horses, donkeys and mules (AbstractHorse, AbstractChestedHorse, Horse, Donkey, Mule): random health, speed and jump
// strength, tamed by riding them until they stop throwing the rider off, fed to heal, grow and calm down, saddled and
// steered with the player's keys and a charged jump; they graze, rear up and swish their tails. Donkeys and mules carry
// a chest, a horse and a donkey have a mule. Zombie horses come out at night with a zombie on them who charges with an
// iron spear, burn in the sun unless they wear armour, eat red mushrooms and can be tamed; skeleton horses come with
// lightning as a trap that turns into four skeleton horsemen when a player comes near.
import { kindBase } from '../attributes';
import { Mob, MobDef, MobWorld, HurtSource, Target, type PlayerRef } from './entity';
import { RangedAttackGoal } from './witch';
import type { ItemStack } from '../items';
import { sinT, cosT } from '../../gen/num';
import { Goal, MOVE, FloatGoal, PanicGoal, BreedGoal, TemptGoal, FollowParentGoal, WaterAvoidingRandomStrollGoal, LookAtPlayerGoal, RandomLookAroundGoal, HurtByTargetGoal, NearestMobTargetGoal, defaultRandomPos } from './goals';
import { triangle } from '../combat';
import { Knot } from './leash';

const f = Math.fround, DEG = f(Math.PI / 180);
/** Variant and Markings, by id */
export const HORSE_COLORS = ['white', 'creamy', 'chestnut', 'brown', 'black', 'gray', 'darkbrown'];
export const HORSE_MARKINGS = ['none', 'white', 'whitefield', 'whitedots', 'blackdots'];
/** Llama.Variant */
export const LLAMA_COLORS = ['creamy', 'white', 'brown', 'gray'];
/** AbstractHorse.handleEating: [heal, seconds of growth, temper] by food */
const LLAMA_FOODS: Record<string, [number, number, number]> = { wheat: [2, 10, 3], hay_block: [10, 90, 6] };
const FOODS: Record<string, [number, number, number]> = {
  wheat: [2, 20, 3], sugar: [1, 30, 3], hay_block: [20, 180, 0], apple: [3, 60, 3], red_mushroom: [3, 0, 3], carrot: [3, 60, 3], golden_carrot: [4, 60, 5],
  golden_apple: [10, 240, 10], enchanted_golden_apple: [10, 240, 10],
};
/**
 * the block sound sets of the tag sounds_wooden (26.4; before, AbstractHorse.isWoodSoundType): wood, nether wood, stems, cherry
 * and bamboo wood, told by all their sounds (hard_crop steps like wood but is planted like a crop)
 */
const WOODEN_SETS = new Set(['wood', 'nether_wood', 'stem', 'cherry_wood', 'bamboo_wood'].map((n) => ['break', 'step', 'place', 'hit', 'fall'].map((k) => `block.${n}.${k}`).join('|')));
/** what a click on a horse came to */
export type HorseInteraction = 'consume' | 'done' | 'mount' | 'inventory' | 'pass';

export class Horse extends Mob {
  /** a player sits on it (Entity.isVehicle) */
  ridden = false;
  eatAnim = 0; eatAnimO = 0; standAnim = 0; standAnimO = 0; mouthAnim = 0; mouthAnimO = 0;
  tailCounter = 0;
  private eatingCounter = 0; private mouthCounter = 0; private standCounter = 0; protected gallopCounter = 0;
  /** AbstractHorse.playerJumpPendingScale and allowStandSliding: the charge of the next jump, and moving on while it rears for it */
  jumpPending = 0; allowStandSliding = false;
  constructor(w: MobWorld, def: MobDef) { super(w, def); }
  get isVehicle(): boolean { return this.ridden || this.riders.length > 0; }
  /** ZombieHorse and SkeletonHorse */
  get zombie(): boolean { return this.def.type === 'zombie_horse'; }
  get skeleton(): boolean { return this.def.type === 'skeleton_horse'; }
  /** ZombieHorse.isMobControlled: a mob on it steers it */
  get mobControlled(): boolean { return this.riders[0] instanceof Mob; }
  get tamed(): boolean { return !!this.data.tame; }
  get temper(): number { return this.data.temper ?? 0; }
  /** AbstractChestedHorse: donkeys, mules and llamas (they take a chest, and do not gallop) */
  get chested(): boolean { return this.def.type === 'donkey' || this.def.type === 'mule' || this.llama; }
  get llama(): boolean { return this.def.family === 'llama'; }
  /** Llama: the llama ahead of it in a caravan, and the one behind it (not saved) */
  caravanHead: Horse | null = null; caravanTail: Horse | null = null;
  get inCaravan(): boolean { return this.caravanHead !== null; }
  joinCaravan(head: Horse) { this.caravanHead = head; head.caravanTail = this; }
  leaveCaravan() { if (this.caravanHead) this.caravanHead.caravanTail = null; this.caravanHead = null; }
  /** getMaxTemper; Llama.getInventoryColumns (its strength, one to five) */
  get maxTemper(): number { return this.llama ? 30 : 100; }
  get columns(): number { return !this.hasChest ? 0 : this.llama ? this.data.strength ?? 3 : 5; }
  get hasChest(): boolean { return !!this.data.chest; }
  /** the saddle and body armour slots (EquipmentSlot.SADDLE and BODY) */
  get equip(): (ItemStack | null)[] { return (this.data.equip ??= [null, null]); }
  get saddled(): boolean { return !!this.equip[0]; }
  /** the chest's fifteen slots */
  get items(): (ItemStack | null)[] { return (this.data.items ??= new Array(this.columns * 3 || 15).fill(null)); }
  get eating(): boolean { return !!this.data.eating; }
  get standing(): boolean { return !!this.data.standing; }
  /** getControllingPassenger: a saddled horse goes where the player on it steers */
  get controlled(): boolean { return this.ridden && this.saddled; }
  /** the attributes randomizeAttributes gave it */
  // (without randomizeAttributes, a horse summoned with data has its kind's: 53 health, a jump of 0.7)
  get kindHealth(): number { return this.data.hp ?? kindBase(this.def.type, 'max_health') ?? 15; }
  get kindSpeed(): number { return this.data.speed ?? this.def.speed; }
  get kindJump(): number { return this.data.jump ?? kindBase(this.def.type, 'jump_strength') ?? (this.chested ? 0.5 : 0.7); }
  get jumpStrength(): number { return this.attr('jump_strength', this.kindJump); }
  attrBase(id: string): number | undefined { return id === 'jump_strength' && this.ownBase(id) === undefined ? this.kindJump : super.attrBase(id); }
  /** isImmobile: busy grazing or rearing */
  immobile(): boolean { return this.eating || (!this.llama && this.standing); }
  /** the sounds of a foal (Horse) */
  soundOf(kind: 'ambient' | 'hurt' | 'death'): string | undefined {
    // SkeletonHorse.getAmbientSound: another under water
    if (this.skeleton && kind === 'ambient' && this.eyeInWater) return 'entity.skeleton_horse.ambient_water';
    return `entity.${this.baby && this.def.type === 'horse' ? 'baby_horse' : this.def.type}.${kind}`;
  }
  /** Llama.canPerformRearing: llamas do not rear */
  get rears(): boolean { return !this.llama; }
  /** canUseSlot(SADDLE) */
  canWearSaddle(): boolean { return this.zombie || this.skeleton || (this.alive && !this.baby && this.tamed); }
  /** isEquippableInSlot: the item's slot, and the kinds it may go on (Equippable.allowedEntities) */
  canEquip(id: string, slot: 'saddle' | 'body'): boolean {
    const e = this.world.itemData.get(id, 'equippable') as { slot?: string; allowed_entities?: string } | undefined;
    if (!e || e.slot !== slot) return false;
    if (slot === 'saddle' && !this.canWearSaddle()) return false;
    const allowed = e.allowed_entities;
    if (Array.isArray(allowed)) return (allowed as string[]).some((a) => a.replace('minecraft:', '') === this.def.type);
    if (allowed && allowed.startsWith('#')) return !!this.def.tags?.has(allowed.slice(1).replace('minecraft:', ''));
    return !allowed || allowed.replace('minecraft:', '') === this.def.type;
  }
  /** Mob.burnUndead with the body slot (ZombieHorse.sunProtectionSlot): horse armour keeps the sun off (it does not wear) */
  protected sunShield(_wear: number): boolean { return !!this.equip[1]; }
  // ---------------- armour
  protected armorPoints(): number { const a = this.equip[1]; return this.attr('armor', this.kindArmor, a ? this.world.itemData.modifiers(a.id, 'armor', 'body') : []); }
  protected armorToughness(): number { const a = this.equip[1]; return this.attr('armor_toughness', 0, a ? this.world.itemData.modifiers(a.id, 'armor_toughness', 'body') : []); }
  // ---------------- rearing, grazing, the mouth and the tail
  standIfPossible() { if (!this.rears) return; this.data.eating = false; this.data.standing = true; this.standCounter = 20; }
  clearStanding() { this.data.standing = false; this.standCounter = 0; }
  makeMad() { if (!this.standing) { this.standIfPossible(); this.playSound(`entity.${this.baby && this.def.type === 'horse' ? 'baby_horse' : this.def.type}.angry`); } }
  private eatSound(): string { return this.def.type === 'horse' ? (this.baby ? 'entity.baby_horse.eat' : 'entity.horse.eat') : `entity.${this.def.type}.eat`; }
  /** spawnTamingParticles: hearts for a horse that gave in, smoke for one that threw its rider */
  tamingParticles(success: boolean) {
    for (let i = 0; i < 7; i++) this.world.particle(success ? 'heart' : 'smoke', this.x + (this.rnd.double() * 2 - 1) * this.width, this.y + this.rnd.double() * this.height + 0.5, this.z + (this.rnd.double() * 2 - 1) * this.width, this.rnd.gaussian() * 0.02, this.rnd.gaussian() * 0.02, this.rnd.gaussian() * 0.02);
  }
  /** AbstractHorse.handleEating: true when the food did something (healed, grew, calmed or made it fall in love) */
  feed(item: string): boolean {
    const v = (this.llama ? LLAMA_FOODS : FOODS)[item]; if (!v) return false;
    const [heal, ageUp, temper] = v; let used = false;
    // Llama.handleEating: hay makes a tame one fall in love
    if ((this.llama ? item === 'hay_block' : item === 'golden_carrot' || item === 'golden_apple' || item === 'enchanted_golden_apple') && this.tamed && this.age === 0 && this.inLove <= 0) {
      used = true; this.inLove = 600;
      for (let i = 0; i < 7; i++) this.world.particle('heart', this.x + (this.rnd.double() * 2 - 1) * this.width, this.y + this.rnd.double() * this.height + 0.5, this.z + (this.rnd.double() * 2 - 1) * this.width, this.rnd.gaussian() * 0.02, this.rnd.gaussian() * 0.02, this.rnd.gaussian() * 0.02);
    }
    if (this.health < this.maxHealth && heal > 0) { this.health = Math.min(this.maxHealth, this.health + heal); used = true; }
    if (this.baby && ageUp > 0) {
      this.world.particle('happy_villager', this.x + (this.rnd.double() * 2 - 1) * this.width, this.y + this.rnd.double() * this.height + 0.5, this.z + (this.rnd.double() * 2 - 1) * this.width, 0, 0, 0);
      // AgeableMob.ageUp: the growing time is given in seconds
      this.age = Math.min(0, this.age + ageUp * 20); if (this.age === 0) this.age = this.forcedAge;
      used = true;
    }
    if (temper > 0 && (used || !this.tamed) && this.temper < this.maxTemper) { this.data.temper = Math.min(this.maxTemper, Math.max(0, this.temper + temper)); used = true; }
    if (used) {
      // eating: the mouth opens, with the eating sound
      this.mouthCounter = 1; this.data.mouth = true;
      this.playSound(this.eatSound(), 1, 1 + (this.rnd.float() - this.rnd.float()) * 0.2);
      this.gameEvent('eat');
    }
    return used;
  }
  /**
   * Horse and AbstractChestedHorse.mobInteract, then AbstractHorse.mobInteract: food is eaten, an untamed horse rears at
   * anything else, a donkey takes a chest; a tamed one opens its inventory to a sneaking player, takes a saddle or armour,
   * and otherwise the player gets on.
   */
  interactWith(item: ItemStack | null, sneaking: boolean): HorseInteraction {
    const id = item?.id ?? null, openInventory = !this.baby && this.tamed && sneaking;
    // ZombieHorse.interact: a zombie horse one deals with stays; SkeletonHorse.mobInteract: an untamed one takes nothing
    if (this.zombie) this.data.persistent = true;
    if (this.skeleton && !this.tamed) return 'pass';
    // a mob that rides it is in the way (AbstractHorse.mobInteract while it is a vehicle)
    if (this.riders.length) return 'pass';
    // (a skeleton horse eats nothing: AbstractHorse.mobInteract has no food)
    const food = this.llama ? 'llama_food' : this.zombie ? 'zombie_horse_food' : this.skeleton ? null : 'horse_food';
    if (!this.ridden && !openInventory && id) {
      if (food && this.world.inTag(id, food)) return this.feed(id) ? 'consume' : 'pass';
      if (!this.tamed) { this.makeMad(); return 'done'; }
      if (this.chested && !this.hasChest && id === 'chest') {
        this.data.chest = true; this.data.items = new Array(this.columns * 3).fill(null);
        this.playSound(`entity.${this.def.type}.chest`, 1, (this.rnd.float() - this.rnd.float()) * 0.2 + 1);
        return 'consume';
      }
    }
    if (this.ridden || this.baby) return 'pass';
    if (this.tamed && sneaking) return 'inventory';
    if (item && id) {
      // ItemStack.interactLivingEntity: a saddle goes on (Equippable.equipOnTarget); then body armour (equipBodyArmor)
      if (this.canEquip(id, 'saddle') && !this.equip[0]) { this.equip[0] = { ...item, count: 1 }; this.playSound(this.saddleSound(), 1, 1); return 'consume'; }
      if (this.canEquip(id, 'body') && !this.equip[1]) { this.equip[1] = { ...item, count: 1 }; this.playSound(this.equipSound(id), 1, 1); return 'consume'; }
    }
    return 'mount';
  }
  /** getEquipSound: the saddle's own sound, else the item's */
  equipSound(id: string): string { return (this.world.itemData.get(id, 'equippable') as { equip_sound?: string } | undefined)?.equip_sound?.replace('minecraft:', '') ?? 'item.armor.equip_generic'; }
  /** Entity.attemptToShearEquipment: shears take off the body armour first, then the saddle; the item drops */
  shearEquipment(creative = false): ItemStack | null {
    if (this.ridden) return null;
    for (const i of [1, 0]) {
      const st = this.equip[i]; if (!st) continue;
      const e = this.world.itemData.get(st.id, 'equippable') as { can_be_sheared?: boolean; slot?: string; shearing_sound?: string } | undefined;
      // (only in the slot it is made for, 26.4; not what Curse of Binding holds on, but in creative)
      if (!e?.can_be_sheared || e.slot !== (i === 1 ? 'body' : 'saddle') || (!creative && this.world.bound?.(st))) continue;
      this.equip[i] = null;
      this.playSound(e.shearing_sound?.replace('minecraft:', ''), 1, 1);
      return st;
    }
    return null;
  }
  /** AbstractHorse.onPlayerJump: the released jump key sets how hard the next jump will be; it rears for it (handleStartJump) */
  onPlayerJump(amount: number) {
    if (!this.saddled) return;
    if (amount < 0) amount = 0; else { this.allowStandSliding = true; this.standIfPossible(); }
    this.jumpPending = amount >= 90 ? 1 : f(f(0.4) + f(f(f(0.4) * amount) / 90));
    // START_RIDING_JUMP on the server: handleStartJump, with the jump sound
    if (amount > 0) this.playSound(`entity.${this.def.type}.jump`, 0.4, 1);
  }
  // ---------------- ticking
  tick() {
    super.tick();
    if (this.removed) return;
    if (this.mouthCounter > 0 && ++this.mouthCounter > 30) { this.mouthCounter = 0; this.data.mouth = false; }
    if (this.standCounter > 0 && --this.standCounter <= 0) this.clearStanding();
    if (this.tailCounter > 0 && ++this.tailCounter > 8) this.tailCounter = 0;
    this.eatAnimO = this.eatAnim;
    if (this.eating) this.eatAnim = Math.min(1, f(this.eatAnim + f(f((1 - this.eatAnim) * f(0.4)) + f(0.05))));
    else this.eatAnim = Math.max(0, f(this.eatAnim + f(f((0 - this.eatAnim) * f(0.4)) - f(0.05))));
    this.standAnimO = this.standAnim;
    if (this.standing) { this.eatAnim = 0; this.eatAnimO = 0; this.standAnim = Math.min(1, f(this.standAnim + f(f((1 - this.standAnim) * f(0.4)) + f(0.05)))); }
    else { this.allowStandSliding = false; const s = this.standAnim, a = f(f(f(f(0.8) * s) * s) * s); this.standAnim = Math.max(0, f(s + f(f(f(a - s) * f(0.6)) - f(0.05)))); }
    this.mouthAnimO = this.mouthAnim;
    if (this.data.mouth) this.mouthAnim = Math.min(1, f(this.mouthAnim + f(f((1 - this.mouthAnim) * f(0.7)) + f(0.05))));
    else this.mouthAnim = Math.max(0, f(this.mouthAnim + f(f((0 - this.mouthAnim) * f(0.7)) - f(0.05))));
  }
  protected aiStep() {
    if (this.rnd.int(200) === 0) this.tailCounter = 1;
    super.aiStep();
    if (!this.alive) return;
    // SkeletonHorse.aiStep: a trap nobody walked into goes after fifteen minutes
    if (this.skeleton && this.data.trap && !this.data.persistent && (this.data.trapTime = (this.data.trapTime ?? 0) + 1) > 18000) { this.removed = true; return; }
    if (this.rnd.int(900) === 0 && this.deathTime === 0) this.health = Math.min(this.maxHealth, this.health + 1);
    // grazing: now and then it puts its head down on grass
    const w = this.world;
    if (!this.llama && !this.eating && !this.ridden && this.rnd.int(300) === 0 && w.blocks.name(w.getState(Math.floor(this.x), Math.floor(this.y) - 1, Math.floor(this.z))) === 'grass_block') this.data.eating = true;
    if (this.eating && ++this.eatingCounter > 50) { this.eatingCounter = 0; this.data.eating = false; }
  }
  /** LivingEntity.aiStep: no AI while it grazes or rears; a horse its rider steers is moved by the rider alone */
  protected serverAiStep() {
    if (this.immobile()) { this.jumping = false; this.xxa = 0; this.zza = 0; return; }
    super.serverAiStep();
    if (this.controlled) this.jumping = false;
  }
  /** LivingEntity.getFlyingSpeed: a ridden horse keeps a tenth of its speed in the air */
  protected flyingSpeed(): number { return this.controlled ? f(this.speed * f(0.1)) : f(0.02); }
  /** AbstractHorse.getRiddenInput: half speed sideways, a quarter backwards, nothing while it rears on the ground */
  protected riddenInput(p: PlayerRef): [number, number] {
    let sx = f(p.moveX * f(0.5)), fz = p.moveZ;
    if (fz <= 0) fz = f(fz * f(0.25));
    if (this.onGround && this.jumpPending === 0 && this.standing && !this.allowStandSliding) { sx = 0; fz = 0; }
    return [sx, fz];
  }
  /** AbstractHorse.getRiddenRotation: the rider's turn, and half its pitch */
  protected riddenRotation(p: PlayerRef): [number, number] { return [p.yaw % 360, Math.min(Math.max((p.pitch * 0.5) % 360, -90), 90)]; }
  /** AbstractHorse.getRiddenSpeed */
  protected riddenSpeed(_p: PlayerRef): number { return this.speedAttr; }
  /** the jump power of the attribute and the block it stands on, with jump boost (LivingEntity.getJumpPower) */
  protected jumpPower(scale: number): number {
    const jb = this.effects.amp('jump_boost'), here = this.blockDataAt(Math.floor(this.x), Math.floor(this.y), Math.floor(this.z)).jump;
    const jf = here === 1 ? this.blockDataAt(Math.floor(this.x), Math.floor(this.y - 0.500001), Math.floor(this.z)).jump : here;
    return f(f(f(f(this.jumpStrength) * scale) * jf) + (jb >= 0 ? f(0.1 * (jb + 1)) : 0));
  }
  /** AbstractHorse.executeRidersJump: up by the jump strength scaled by the charge, and forward when moving forward */
  protected executeRidersJump(amount: number, fz: number) {
    this.vy = this.jumpPower(amount);
    if (fz > 0) { const s = sinT(f(this.yRot * DEG)), c = cosT(f(this.yRot * DEG)); this.vx += f(f(f(-0.4) * s) * amount); this.vz += f(f(f(0.4) * c) * amount); }
  }
  /** a kind's own work in tickRidden after the turn (a camel gets up for a rider who wants to go) */
  protected tickRidden(_p: PlayerRef) {}
  /** PlayerRideableJumping.canJump and getJumpCooldown (a camel's dash) */
  canJump(): boolean { return true; }
  get jumpCooldown(): number { return 0; }
  /** Entity.canSprint: a rider may sprint on it (camels) */
  get canSprint(): boolean { return false; }
  /** AbstractHorse.getSaddleSound */
  saddleSound(): string { return 'entity.horse.saddle'; }
  /** LivingEntity.travelRidden with AbstractHorse.getRiddenInput and tickRidden */
  protected travel() {
    if (!this.controlled || this.vehicle || !this.alive) { super.travel(); return; }
    const p = this.world.player;
    const [sx, fz] = this.riddenInput(p);
    // tickRidden: it turns to where the rider looks, and a charged jump goes off from the ground
    const [yr, xr] = this.riddenRotation(p); this.yRot = yr; this.xRot = xr;
    this.yRotO = this.yBodyRot = this.yHeadRot = this.yRot;
    if (fz <= 0) this.gallopCounter = 0;
    if (this.onGround) {
      if (this.jumpPending > 0 && !this.jumping) this.executeRidersJump(this.jumpPending, fz);
      this.jumpPending = 0;
    }
    this.tickRidden(p);
    this.speed = this.riddenSpeed(p); this.xxa = sx; this.yya = 0; this.zza = fz;
    super.travel();
  }
  /** AbstractHorse.causeFallDamage: a thud from a block up (not a llama's), no fall sound of its own; the rider falls too */
  protected causeFallDamage(dist: number, mult: number, type: string): boolean {
    if (dist > 1 && !this.llama) this.playSound(this.baby ? 'entity.baby_horse.land' : 'entity.horse.land', 0.4, 1);
    const dmg = this.fallDamage(dist, mult);
    if (dmg <= 0) return false;
    // Llama.causeFallDamage: hurt only from six blocks up
    if (!this.llama || dist >= 6) { this.hurt(type, dmg); if (this.ridden) this.world.riderFall?.(dist, mult, type); }
    this.blockFallSound(this.world.getState(Math.floor(this.x), Math.floor(this.y - 0.2), Math.floor(this.z)));
    return true;
  }
  /** AbstractHorse.playStepSound: hooves on wood, a gallop under a rider (with now and then a breath), plain steps otherwise */
  protected playStepSound(on: number) {
    const w = this.world, info = w.info;
    if (this.llama) { this.playSound('entity.llama.step', 0.15, 1); return; }
    if (info.fluid[on] & 3) return;
    const above = w.blocks.name(w.getState(Math.floor(this.x), Math.floor(this.y - 0.2) + 1, Math.floor(this.z)));
    const t = info.soundTypes[info.blockData.get(above === 'snow' ? 'snow' : w.blocks.name(on))?.sound ?? 0]; if (!t) return;
    const vol = t[0] * 0.15, pitch = t[1];
    if (this.ridden && !this.chested) {
      this.gallopCounter++;
      if (this.gallopCounter > 5 && this.gallopCounter % 3 === 0) {
        this.playSound('entity.horse.gallop', vol, pitch);
        if (this.rnd.int(10) === 0) this.playSound(this.baby ? 'entity.baby_horse.breathe' : 'entity.horse.breathe', t[0] * 0.6, pitch);
      } else if (this.gallopCounter <= 5) this.playSound('entity.horse.step_wood', vol, pitch);
    } else if (WOODEN_SETS.has(t.slice(2, 7).join('|'))) this.playSound('entity.horse.step_wood', vol, pitch);
    else this.playSound(this.baby ? 'entity.baby_horse.step' : 'entity.horse.step', vol, pitch);
  }
  hurt(type: string, amount: number, src: HurtSource | null = null): boolean {
    const r = super.hurt(type, amount, src);
    if (r && this.alive && this.rnd.int(3) === 0) this.standIfPossible();
    return r;
  }
  /** dropEquipment: the saddle, the armour, what the chest held and the chest itself */
  protected die() {
    super.die();
    const w = this.world;
    // (AbstractHorse.dropEquipment: nothing with Curse of Vanishing)
    const keep = (s: ItemStack | null): s is ItemStack => !!s && !w.vanishes?.(s);
    for (const s of this.equip) if (keep(s)) w.spawnItem(this.x, this.y, this.z, s);
    this.data.equip = [null, null];
    if (this.data.items) for (const s of this.data.items as (ItemStack | null)[]) if (keep(s)) w.spawnItem(this.x, this.y, this.z, s);
    this.data.items = undefined;
    if (this.hasChest) { w.spawnItem(this.x, this.y, this.z, { id: 'chest', count: 1 }); this.data.chest = false; }
  }
  /** Llama.spit: a gob from beside its head, aimed a little above the target's lower third (RangedAttackMob.performRangedAttack) */
  didSpit = false;
  throwAt(t: Target) {
    this.world.spit?.(this, t.x, t.y + t.height * f(0.33333334), t.z);
    this.playSound('entity.llama.spit', 1, 1 + (this.rnd.float() - this.rnd.float()) * 0.2);
    this.didSpit = true;
  }
  /** AbstractHorse.canParent: tame, grown, at full health, in love and without a rider */
  canParent(): boolean { return !this.ridden && this.tamed && !this.baby && this.health >= this.maxHealth && this.inLove > 0; }
  /** AbstractHorse.getPassengerAttachmentPoint: the seat, moved back and up as it rears */
  seat(_index = 0, _rider?: unknown): [number, number, number] {
    // (a llama's seat is three tenths of a block back: its passengerAttachments)
    const s = this.standAnimO, yr = -this.yRot * DEG, bz = (this.llama ? -0.3 : 0) - 0.7 * s, by = this.def.seat! + 0.15 * s;
    return [bz * Math.sin(yr), by, bz * Math.cos(yr)];
  }
}

const leashed = (m: Mob) => !!m.leash || m.data.leash !== undefined;
/**
 * LlamaFollowCaravanGoal: a llama on no lead and in no caravan joins the end of a caravan within nine blocks (or a llama on a
 * lead) whose first llama is led, up to eight long; it keeps two blocks behind the one ahead (speeding up when it falls more
 * than 26 behind, giving up when it cannot catch up), until the head is gone or no longer led
 */
class LlamaFollowCaravanGoal extends Goal {
  private dist = 0;
  constructor(private l: Horse, private speed: number) { super(); this.flags = MOVE; }
  private firstLeashed(m: Horse, n: number): boolean {
    if (n > 8 || !m.caravanHead) return false;
    return leashed(m.caravanHead) ? true : this.firstLeashed(m.caravanHead, n + 1);
  }
  canUse() {
    const l = this.l; if (leashed(l) || l.inCaravan) return false;
    const hw = l.width / 2, box = [l.x - hw - 9, l.y - 4, l.z - hw - 9, l.x + hw + 9, l.y + l.height + 4, l.z + hw + 9];
    const list = (l.world.mobs as Mob[]).filter((o): o is Horse => o !== l && o.alive && !o.removed && (o.def.type === 'llama' || o.def.type === 'trader_llama') && o instanceof Horse
      && o.x + o.width / 2 > box[0] && o.x - o.width / 2 < box[3] && o.y + o.height > box[1] && o.y < box[4] && o.z + o.width / 2 > box[2] && o.z - o.width / 2 < box[5]);
    let best: Horse | null = null, bd = Number.MAX_VALUE;
    for (const o of list) if (o.inCaravan && !o.caravanTail) { const d = l.distSq(o.x, o.y, o.z); if (!(d > bd)) { bd = d; best = o; } }
    if (!best) for (const o of list) if (leashed(o) && !o.caravanTail) { const d = l.distSq(o.x, o.y, o.z); if (!(d > bd)) { bd = d; best = o; } }
    if (!best || bd < 4 || (!leashed(best) && !this.firstLeashed(best, 1))) return false;
    l.joinCaravan(best);
    return true;
  }
  canContinue() {
    const l = this.l, h = l.caravanHead;
    if (!h || !h.alive || !this.firstLeashed(l, 0)) return false;
    if (l.distSq(h.x, h.y, h.z) > 676) {
      if (this.speed <= 3) { this.speed *= 1.2; this.dist = this.delay(40); return true; }
      if (this.dist === 0) return false;
    }
    if (this.dist > 0) this.dist--;
    return true;
  }
  stop() { this.l.leaveCaravan(); this.speed = 2.1; }
  tick() {
    const l = this.l, h = l.caravanHead;
    if (!h || l.leash instanceof Knot) return;
    const d = Math.sqrt(l.distSq(h.x, h.y, h.z)), dx = h.x - l.x, dy = h.y - l.y, dz = h.z - l.z, n = Math.hypot(dx, dy, dz) || 1, k = Math.max(d - 2, 0) / n;
    l.nav.moveTo(l.x + dx * k, l.y + dy * k, l.z + dz * k, this.speed);
  }
}
/** RunAroundLikeCrazyGoal: an untamed horse with a rider runs about, and now and then either gives in or throws the rider off */
class RunAroundLikeCrazyGoal extends Goal {
  private pos: [number, number, number] = [0, 0, 0];
  constructor(private h: Horse, private speed: number) { super(); this.flags = MOVE; }
  canUse() { const h = this.h; if (h.tamed || !h.ridden) return false; const p = defaultRandomPos(h, 5, 4); if (!p) return false; this.pos = p; return true; }
  start() { this.h.nav.moveTo(this.pos[0], this.pos[1], this.pos[2], this.speed); }
  canContinue() { const h = this.h; return !h.tamed && !h.nav.isDone() && h.ridden; }
  tick() {
    const h = this.h;
    if (h.tamed || h.rnd.int(this.delay(50)) !== 0 || !h.ridden) return;
    if (h.rnd.int(h.maxTemper) < h.temper) { h.data.tame = true; h.tamingParticles(true); { const adv = h.world.adv; adv?.entityOnly('tame_animal', adv.mobEnt(h)); } return; }
    h.data.temper = Math.min(h.maxTemper, h.temper + 5);
    h.world.eject?.(h); h.makeMad(); h.tamingParticles(false);
  }
}
/** AbstractHorse.MountPanicGoal: a PanicGoal, but not while a mob rides and steers it */
class MountPanicGoal extends PanicGoal {
  constructor(private h: Horse, speed: number) { super(h, speed); }
  canUse() { return !this.h.mobControlled && super.canUse(); }
}
/** RandomStandGoal: now and then it rears up and neighs */
class RandomStandGoal extends Goal {
  private next: number;
  constructor(private h: Horse) { super(); this.next = -(h.def.ambientInterval ?? 80); }
  canUse() {
    const h = this.h; this.next++;
    if (this.next > 0 && h.rnd.int(1000) < this.next) { this.next = -(h.def.ambientInterval ?? 80); return !h.immobile() && h.rnd.int(10) === 0; }
    return false;
  }
  start() { this.h.standIfPossible(); this.h.playSound(this.h.soundOf('ambient')); }
  canContinue() { return false; }
  everyTick() { return true; }
}
/**
 * SkeletonTrapGoal: a trap horse that a player comes within ten blocks of turns into a horseman, with lightning (that burns
 * nothing) and three more skeleton horsemen around it; each skeleton wears an iron helmet if it has none, and its bow and
 * helmet are enchanted anew by the difficulty there
 */
class SkeletonTrapGoal extends Goal {
  constructor(private h: Horse) { super(); }
  canUse() { const h = this.h, p = h.world.player; return !!h.data.trap && p.alive && !p.spectator && h.distSq(p.x, p.y, p.z) < 100; }
  tick() {
    const h = this.h, w = h.world;
    h.data.trap = false; h.data.tame = true; h.age = 0;
    w.lightning?.(h.x, h.y, h.z, true);
    if (!this.horseman(h)) return;
    for (let i = 0; i < 3; i++) {
      const o = w.spawn('skeleton_horse', h.x, h.y, h.z, false); if (!o) continue;
      o.invulnerableTime = 60; o.data.persistent = true; o.data.tame = true; o.age = 0;
      if (!this.horseman(o)) continue;
      o.vx += triangle(0, 1.1485); o.vz += triangle(0, 1.1485);
    }
  }
  private horseman(on: Mob): Mob | null {
    const w = on.world, s = w.spawn('skeleton', on.x, on.y, on.z, false); if (!s) return null;
    s.invulnerableTime = 60; s.data.persistent = true;
    const ar = (s.data.armor ??= [null, null, null, null]) as (ItemStack | null)[];
    if (!ar[0]) ar[0] = { id: 'iron_helmet', count: 1 };
    // EnchantmentHelper.enchantItemFromProvider (MOB_SPAWN_EQUIPMENT): the bow and the helmet, their old enchantments gone
    const sp = s.specialMultiplier();
    if (s.hand) { const st: ItemStack = { id: s.hand, count: 1 }; w.enchantSpawn?.(s, st, sp); s.data.handEnch = st.ench && Object.keys(st.ench).length ? { ...st.ench } : undefined; }
    const helm: ItemStack = { ...ar[0], ench: undefined }; w.enchantSpawn?.(s, helm, sp); ar[0] = helm;
    w.ride?.(s, on);
    return s;
  }
}
/** Llama.LlamaHurtByTargetGoal: it spits back once and lets it be */
class LlamaHurtByTargetGoal extends HurtByTargetGoal {
  constructor(private l: Horse) { super(l); }
  canContinue() { if (this.l.didSpit) { this.l.didSpit = false; return false; } return super.canContinue(); }
}
/**
 * AbstractHorse.randomizeAttributes (a donkey or mule only gets its health); ZombieHorse and SkeletonHorse keep their
 * health (25, 15) and the base speed of their kind, and draw their jump (and a zombie horse its speed) their own way
 */
function randomize(m: Mob) {
  const r = () => m.rnd.double();
  if (m.def.type === 'zombie_horse') {
    m.data.hp = 25; m.health = 25;
    m.data.jump = 0.5 + r() * f(0.06666667) + r() * f(0.06666667) + r() * f(0.06666667);
    m.data.speed = (9 + r() + r() + r()) / f(42.16);
    return;
  }
  if (m.def.type === 'skeleton_horse') { m.data.hp = 15; m.health = 15; m.data.jump = f(0.4) + r() * 0.2 + r() * 0.2 + r() * 0.2; return; }
  m.data.hp = 15 + m.rnd.int(8) + m.rnd.int(9); m.health = m.data.hp;
  if (m.def.type !== 'horse') return;
  m.data.speed = (f(0.45) + r() * 0.3 + r() * 0.3 + r() * 0.3) * 0.25;
  m.data.jump = f(0.4) + r() * 0.2 + r() * 0.2 + r() * 0.2;
}
/** AbstractHorse.registerGoals, then addBehaviourGoals: floating, panicking and being tempted, for a horse, donkey or mule */
function horseGoals(m: Mob, behaviour: (m: Mob) => void) {
  const hh = m as Horse;
  m.goals.add(1, new RunAroundLikeCrazyGoal(hh, 1.2)); m.goals.add(2, new BreedGoal(m, 1.0)); m.goals.add(4, new FollowParentGoal(m, 1.0));
  m.goals.add(6, new WaterAvoidingRandomStrollGoal(m, 0.7)); m.goals.add(7, new LookAtPlayerGoal(m, 6)); m.goals.add(8, new RandomLookAroundGoal(m));
  m.goals.add(9, new RandomStandGoal(hh));
  behaviour(m);
}
/** AbstractHorse.createOffspringAttribute: around the parents' average, by as much as they differ and a margin, reflected at the bounds */
function offspring(child: Mob, a: number, b: number, min: number, max: number): number {
  a = Math.min(Math.max(a, min), max); b = Math.min(Math.max(b, min), max);
  const margin = 0.15 * (max - min), range = Math.abs(a - b) + margin * 2, avg = (a + b) / 2;
  const q = (child.rnd.double() + child.rnd.double() + child.rnd.double()) / 3 - 0.5, v = avg + range * q;
  return v > max ? max - (v - max) : v < min ? min + (min - v) : v;
}
function inherit(child: Mob, a: Horse, b: Horse) {
  // (AbstractHorse.setOffspringAttribute: from the parents' base values)
  const base = (h: Horse, id: string, kind: number) => h.attrBase(id) ?? kind;
  child.data.hp = offspring(child, base(a, 'max_health', a.kindHealth), base(b, 'max_health', b.kindHealth), 15, 30); child.health = child.data.hp;
  child.data.jump = offspring(child, base(a, 'jump_strength', a.kindJump), base(b, 'jump_strength', b.kindJump), f(0.4), 1);
  child.data.speed = offspring(child, base(a, 'movement_speed', a.kindSpeed), base(b, 'movement_speed', b.kindSpeed), f(0.1125), f(0.3375));
}
export function equines(): Record<string, MobDef> {
  const base = (type: string, h: number, eye: number, seat: number, babyScale: number, speed: number): MobDef => ({
    type, family: 'equine', width: 1.3964844, height: h, eye, babyWidth: f(1.3964844 * babyScale), babyHeight: f(h * babyScale), babyEye: f(eye * babyScale),
    maxHealth: 53, speed, shadow: 0.75, food: 'horse_food', seat, stepHeight: 1, soundVolume: 0.8, ambientInterval: 400, maxCluster: 6,
    babyChance: type === 'horse' ? 0.05 : 0.2, breedFamily: 'equine',
    // AbstractHorse.createBaseHorseAttributes: six blocks are safe and the fall hurts at half
    safeFall: 6, fallMult: 0.5,
    sounds: { ambient: `entity.${type}.ambient`, hurt: `entity.${type}.hurt`, death: `entity.${type}.death` },
    create: (w, d) => new Horse(w, d),
    finalize: (m, _biome, group) => {
      randomize(m);
      // Horse.finalizeSpawn: a herd shares its coat colour, each has its own markings
      if (type === 'horse') { const c = group?.coat ?? HORSE_COLORS[m.rnd.int(7)]; if (group) group.coat = c; m.data.coat = c; m.data.markings = HORSE_MARKINGS[m.rnd.int(5)]; }
    },
    canMate: (a, b) => a !== b && a.def.type !== 'mule' && b.def.type !== 'mule' && (a as Horse).canParent() && (b as Horse).canParent(),
    // Horse and Donkey.getBreedOffspring: a horse and a donkey have a mule
    childType: (a, b) => a.def.type === b.def.type ? a.def.type : 'mule',
    breed: (child, a, b) => {
      inherit(child, a as Horse, b as Horse);
      if (child.def.type === 'horse') {
        const r = a.rnd.int(9); child.data.coat = r < 4 ? a.data.coat : r < 8 ? b.data.coat : HORSE_COLORS[a.rnd.int(7)];
        const q = a.rnd.int(5); child.data.markings = q < 2 ? a.data.markings : q < 4 ? b.data.markings : HORSE_MARKINGS[a.rnd.int(5)];
      }
    },
    // (AbstractHorse.MountPanicGoal: no panic while a mob steers it)
    goals: (m) => horseGoals(m, () => { m.goals.add(0, new FloatGoal(m)); m.goals.add(1, new MountPanicGoal(m as Horse, 1.2)); m.goals.add(3, new TemptGoal(m, 1.25, 'horse_tempt_items')); }),
  });
  /** ZombieHorse and SkeletonHorse: no breeding nor growing up; one burns in the sun, the other walks under water (getWaterSlowDown) */
  const zombieHorse: MobDef = {
    ...base('zombie_horse', 1.6, 1.52, 1.31875, 0.7, f(0.225)), maxHealth: 25, category: 'monster', sunSensitive: true, sunSlot: 'body', chargeSpeed: 1.4, food: 'zombie_horse_food',
    babyChance: 0, maxCluster: 4, canMate: () => false,
    // Monster.checkMonsterSpawnRules: in the dark
    spawnRule: (c) => c.monster(),
    finalize: (m, _biome, _group, reason) => {
      randomize(m);
      // ZombieHorse.finalizeSpawn: one that spawns by itself at night carries a zombie with an iron spear
      if (reason === 'natural') {
        const z = m.world.spawn('zombie', m.x, m.y, m.z, false, 'jockey'); if (!z) return;
        z.setRot(m.yRot); z.hand = 'iron_spear'; z.data.handEnch = undefined;
        m.world.ride?.(z, m);
      }
    },
    goals: (m) => horseGoals(m, () => { m.goals.add(0, new FloatGoal(m)); m.goals.add(3, new TemptGoal(m, 1.25, 'zombie_horse_food')); }),
  };
  const skeletonHorse: MobDef = {
    ...base('skeleton_horse', 1.6, 1.52, 1.31875, 0.7, 0.2), maxHealth: 15, babyChance: 0, waterSlowDown: 0.96, canMate: () => false,
    // SkeletonHorse.checkSkeletonHorseSpawnRules: an animal's (grass and light) when it spawns by itself
    swimSound: 'entity.skeleton_horse.swim',
    finalize: (m) => randomize(m),
    // SkeletonHorse.addBehaviourGoals adds nothing; a trap horse has its SkeletonTrapGoal
    goals: (m) => { horseGoals(m, () => {}); m.goals.add(1, new SkeletonTrapGoal(m as Horse)); },
  };
  const llama: MobDef = {
    ...base('llama', 1.87, 1.7765, 1.37, 0.5, f(0.175)), family: 'llama', width: 0.9, babyWidth: 0.45, shadow: 0.7, food: 'llama_food', babyChance: 0.05, breedFamily: 'llama',
    finalize: (m, _biome, group) => {
      randomize(m);
      // Llama.setRandomStrength and LlamaGroupData: a herd shares its coat
      m.data.strength = 1 + m.rnd.int(m.rnd.float() < 0.04 ? 5 : 3);
      const v = group?.coat ?? LLAMA_COLORS[m.rnd.int(4)]; if (group) group.coat = v; m.data.coat = v;
    },
    canMate: (a, b) => a !== b && b.def.type === 'llama' && (a as Horse).canParent() && (b as Horse).canParent(),
    childType: () => 'llama',
    breed: (child, a, b) => {
      inherit(child, a as Horse, b as Horse);
      let st = a.rnd.int(Math.max(a.data.strength ?? 3, b.data.strength ?? 3)) + 1; if (a.rnd.float() < 0.03) st++;
      child.data.strength = Math.max(1, Math.min(5, st)); child.data.coat = a.rnd.int(2) === 0 ? a.data.coat : b.data.coat;
    },
    goals: (m) => {
      const l = m as Horse;
      m.goals.add(0, new FloatGoal(m)); m.goals.add(1, new RunAroundLikeCrazyGoal(l, 1.2)); m.goals.add(2, new LlamaFollowCaravanGoal(l, 2.1)); m.goals.add(3, new RangedAttackGoal(l, 1.25, 40, 40, 20)); m.goals.add(3, new PanicGoal(m, 1.2));
      m.goals.add(4, new BreedGoal(m, 1.0)); m.goals.add(5, new TemptGoal(m, 1.25, 'llama_tempt_items')); m.goals.add(6, new FollowParentGoal(m, 1.0)); m.goals.add(7, new WaterAvoidingRandomStrollGoal(m, 0.7));
      m.goals.add(8, new LookAtPlayerGoal(m, 6)); m.goals.add(9, new RandomLookAroundGoal(m));
      // LlamaAttackWolfGoal: wild wolves within a quarter of its follow range
      m.targets.add(1, new LlamaHurtByTargetGoal(l)); m.targets.add(2, new NearestMobTargetGoal(m, (o) => o.def.type === 'wolf' && !o.data.tame, false, 16, () => true, 0.25));
    },
  };
  return {
    llama, zombie_horse: zombieHorse, skeleton_horse: skeletonHorse,
    horse: base('horse', 1.6, 1.52, 1.44375, 0.7, f(0.225)),
    donkey: base('donkey', 1.5, 1.425, 1.1125, 0.5, f(0.175)),
    mule: base('mule', 1.6, 1.52, 1.2125, 0.5, f(0.175)),
  };
}
