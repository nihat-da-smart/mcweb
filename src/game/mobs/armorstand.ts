// ArmorStand: a stand that holds what is put on it (armour, a pumpkin or a head; in its hands only when it shows arms). Hit
// twice in quick succession it breaks (once in creative), dropping itself and all it holds; fire burns it down, a blast or an
// arrow breaks it at once. It feels no other harm, nothing moves it but gravity, water and pistons, and no mob minds it.
import { Mob, type MobDef, type HurtSource, type Target } from './entity';
import type { ItemStack } from '../items';

/** ArmorStand.DEFAULT_*_POSE: head, body, left arm, right arm, left leg, right leg (degrees about x, y, z) */
export const DEFAULT_POSE: Record<string, [number, number, number]> = {
  head: [0, 0, 0], body: [0, 0, 0], left_arm: [-10, 0, -10], right_arm: [-15, 0, 10], left_leg: [-1, 0, -1], right_leg: [1, 0, 1],
};
/** EquipmentSlot as the stand keeps it: the armour (data.armor: head, chest, legs, feet) and the two hands */
export type StandSlot = 'head' | 'chest' | 'legs' | 'feet' | 'mainhand' | 'offhand';
const ARMOR_INDEX: Record<string, number> = { head: 0, chest: 1, legs: 2, feet: 3 };
/** EquipmentSlot.getFilterBit(0): the bit of each slot in DisabledSlots (8 up: nothing comes off it; 16 up: nothing goes on) */
const FILTER: Record<StandSlot, number> = { mainhand: 0, feet: 1, legs: 2, chest: 3, head: 4, offhand: 5 };
const POSE_KEYS: Record<string, string> = { Head: 'head', Body: 'body', LeftArm: 'left_arm', RightArm: 'right_arm', LeftLeg: 'left_leg', RightLeg: 'right_leg' };

export class ArmorStand extends Mob {
  /** ArmorStand.lastHit: the level time of the last blow that did not break it (the wobble lasts five ticks) */
  lastHit = -1000;
  get showArms(): boolean { return !!this.data.showArms; }
  get small(): boolean { return !!this.data.small; }
  get marker(): boolean { return !!this.data.marker; }
  get invisibleStand(): boolean { return !!this.data.invisible; }
  /** ArmorStand.updateInvisibilityStatus: a stand is as invisible as its data says, whatever potions it gets */
  get invisible(): boolean { return !!this.data.invisible; }
  // ArmorStand.getDefaultDimensions: half the size when small, none at all for a marker
  get width(): number { return (this.marker ? 0 : this.small ? this.def.babyWidth : this.def.width) * this.scale; }
  get height(): number { return (this.marker ? 0 : this.small ? this.def.babyHeight : this.def.height) * this.scale; }
  get eyeHeight(): number { return (this.marker ? 0 : this.small ? this.def.babyEye : this.def.eye) * this.scale; }
  /** ArmorStand.isPickable: not a marker */
  pickable(): boolean { return !this.marker; }
  /** ArmorStand.hasPhysics: a marker or a stand without gravity stays where it is */
  protected travel() { if (!this.marker && !this.data.noGravity) super.travel(); }
  /** ArmorStand.readAdditionalSaveData */
  readNbt(nbt: any) {
    for (const [k, f] of [['Invisible', 'invisible'], ['Small', 'small'], ['ShowArms', 'showArms'], ['NoBasePlate', 'noBasePlate'], ['Marker', 'marker']] as const) if (nbt[k] !== undefined) this.data[f] = !!nbt[k] || undefined;
    if (typeof nbt.DisabledSlots === 'number') this.data.disabledSlots = nbt.DisabledSlots | 0;
    const p = nbt.Pose;
    if (p && typeof p === 'object') {
      const pose: Record<string, [number, number, number]> = {};
      for (const k in POSE_KEYS) { const v = p[k]; if (Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number')) pose[POSE_KEYS[k]] = [v[0], v[1], v[2]]; }
      this.data.pose = pose;
    }
  }
  protected equipNbt(slot: StandSlot | 'body', st: ItemStack) { if (slot !== 'body') this.setSlotItem(slot, st, false); }
  /** the pose of a part (degrees), its own or the default */
  pose(part: string): [number, number, number] { return ((this.data.pose as Record<string, [number, number, number]> | undefined)?.[part]) ?? DEFAULT_POSE[part]; }
  // ---------------- what it holds
  /** LivingEntity.getItemBySlot */
  slotItem(slot: StandSlot): ItemStack | null {
    if (slot === 'mainhand') return this.hand ? (this.data.handStack as ItemStack | undefined) ?? { id: this.hand, count: 1 } : null;
    if (slot === 'offhand') return this.data.offhand ? (this.data.offStack as ItemStack | undefined) ?? { id: this.data.offhand as string, count: 1 } : null;
    return ((this.data.armor as (ItemStack | null)[] | undefined)?.[ARMOR_INDEX[slot]]) ?? null;
  }
  /** LivingEntity.setItemSlot (onEquipItem: the equip sound of what is put on, and the game event) */
  setSlotItem(slot: StandSlot, st: ItemStack | null, sound = true) {
    const old = this.slotItem(slot);
    if (slot === 'mainhand') { this.hand = st ? st.id : null; this.data.handStack = st ?? undefined; }
    else if (slot === 'offhand') { this.data.offhand = st ? st.id : undefined; this.data.offStack = st ?? undefined; }
    else {
      const ar = ((this.data.armor as (ItemStack | null)[] | undefined) ?? (this.data.armor = [null, null, null, null])) as (ItemStack | null)[];
      ar[ARMOR_INDEX[slot]] = st;
      // CustomHeadLayer: what is worn on the head without an armour model (a pumpkin, a head) is drawn as itself
      if (slot === 'head') this.data.head = st && !this.world.itemData.get(st.id, 'equippable')?.asset_id ? st : undefined;
    }
    if (!sound || (!old && !st)) return;
    const eq = st ? this.world.itemData.get(st.id, 'equippable') : null;
    if (st && eq && String(eq.slot) === slot) this.world.sound(String(eq.equip_sound ?? 'item.armor.equip_generic').replace(/^minecraft:/, ''), this.x, this.y, this.z, 1, 1);
    this.gameEvent(st ? 'equip' : 'unequip');
  }
  /** LivingEntity.getEquipmentSlotForItem: armour and heads to their slot, anything else to the hand */
  slotFor(st: ItemStack | null): StandSlot {
    const eq = st ? this.world.itemData.get(st.id, 'equippable') : null, s = eq ? String(eq.slot) : '';
    return s === 'head' || s === 'chest' || s === 'legs' || s === 'feet' || s === 'offhand' ? (s as StandSlot) : 'mainhand';
  }
  /** ArmorStand.isDisabled: a slot its data shuts, or the hands of a stand without arms */
  disabled(slot: StandSlot): boolean { return (((this.data.disabledSlots as number | undefined) ?? 0) & (1 << FILTER[slot])) !== 0 || ((slot === 'mainhand' || slot === 'offhand') && !this.showArms); }
  /**
   * ArmorStand.interact: with an empty hand what is where it was clicked (by the height of the click, `atY` up from its
   * feet) comes off; with an item, the item goes to its slot (and what was there comes back). Creative players put a copy on.
   * `give` hands the player's hand its new content. True when something changed hands.
   */
  interactAt(held: ItemStack | null, atY: number, creative: boolean, give: (st: ItemStack | null) => void): boolean | null {
    if (this.marker) return null;
    const inHand = this.slotFor(held);
    if (!held) {
      const clicked = this.clickedSlot(atY), target = this.disabled(clicked) ? inHand : clicked;
      return !!this.slotItem(target) && this.swap(target, held, creative, give);
    }
    if (this.disabled(inHand)) return false;
    return this.swap(inHand, held, creative, give);
  }
  /** ArmorStand.getClickedSlot */
  private clickedSlot(y: number): StandSlot {
    const small = this.small, scale = small ? 0.5 : 1, cy = y / scale;
    if (cy >= 0.1 && cy < 0.1 + (small ? 0.8 : 0.45) && this.slotItem('feet')) return 'feet';
    if (cy >= 0.9 + (small ? 0.3 : 0) && cy < 0.9 + (small ? 1 : 0.7) && this.slotItem('chest')) return 'chest';
    if (cy >= 0.4 && cy < 0.4 + (small ? 1 : 0.8) && this.slotItem('legs')) return 'legs';
    if (cy >= 1.6 && this.slotItem('head')) return 'head';
    if (!this.slotItem('mainhand') && this.slotItem('offhand')) return 'offhand';
    return 'mainhand';
  }
  /** ArmorStand.swapItem */
  private swap(slot: StandSlot, held: ItemStack | null, creative: boolean, give: (st: ItemStack | null) => void): boolean {
    const cur = this.slotItem(slot), bits = (this.data.disabledSlots as number | undefined) ?? 0;
    if (cur && bits & (1 << (FILTER[slot] + 8))) return false;
    if (!cur && bits & (1 << (FILTER[slot] + 16))) return false;
    if (creative && !cur && held) { this.setSlotItem(slot, { ...held, count: 1 }); return true; }
    if (!held || held.count <= 1) { this.setSlotItem(slot, held); give(cur); return true; }
    if (cur) return false;
    this.setSlotItem(slot, { ...held, count: 1 }); held.count--;
    give(held);
    return true;
  }
  // ---------------- harm (ArmorStand.hurtServer)
  hurt(type: string, amount: number, src: HurtSource | null = null): boolean {
    if (this.removed) return false;
    const w = this.world, by = src?.by ?? null, is = (tag: string) => !!w.damageIs?.(type, tag);
    // (a mob breaks no stand where mobs may not grief)
    if (!w.mobGriefing() && by && !by.isPlayer) return false;
    if (is('bypasses_invulnerability')) { this.kill(by); return false; }
    if (this.invisibleStand || this.marker) return false;
    if (is('is_explosion')) { this.brokenByAnything(); this.kill(by); return false; }
    if (is('ignites_armor_stands')) { if (this.fireTicks > 0) this.causeDamage(0.15, by); else this.fireTicks = Math.max(this.fireTicks, 100); return false; }
    if (is('burns_armor_stands') && this.health > 0.5) { this.causeDamage(4, by); return false; }
    const breaks = is('can_break_armor_stand'), kills = is('always_kills_armor_stands');
    if (!breaks && !kills) return false;
    if (by?.isPlayer && by.creative) { this.brokenSound(); this.breakingParticles(); this.kill(by); return true; }
    const t = w.gameTime();
    if (t - this.lastHit > 5 && !kills) {
      // entity event 32: the hit sound, and the wobble
      w.sound('entity.armor_stand.hit', this.x, this.y, this.z, 0.3, 1);
      this.gameEvent('entity_damage', by ?? this);
      this.lastHit = t;
    } else { this.brokenByPlayer(); this.breakingParticles(); this.kill(by); }
    return true;
  }
  /** ArmorStand.causeDamage: fire eats away at it until it falls apart */
  private causeDamage(dmg: number, by: Target | null) {
    this.health -= dmg;
    if (this.health <= 0.5) { this.brokenByAnything(); this.kill(by); }
    else this.gameEvent('entity_damage', by ?? this);
  }
  /** ArmorStand.brokenByPlayer: the stand itself drops (with its name), then what it held */
  private brokenByPlayer() {
    const st: ItemStack = { id: 'armor_stand', count: 1 }; if (this.data.customName !== undefined) st.name = this.data.customName as string;
    this.pop(Math.floor(this.y), st);
    this.brokenByAnything();
  }
  /** ArmorStand.brokenByAnything: the break sound and everything it held, a block up */
  private brokenByAnything() {
    this.brokenSound();
    for (const s of ['mainhand', 'offhand', 'feet', 'legs', 'chest', 'head'] as StandSlot[]) {
      const st = this.slotItem(s); if (!st) continue;
      this.setSlotItem(s, null, false);
      if (!(this.world.vanishes ? this.world.vanishes(st) : st.ench?.vanishing_curse)) this.pop(Math.floor(this.y) + 1, st);
    }
  }
  /** Block.popResource: in the block, a little off its middle */
  private pop(by: number, st: ItemStack) {
    if (!this.world.rule('blockDrops')) return;
    const r = () => Math.random() * 0.5 - 0.25, bx = Math.floor(this.x), bz = Math.floor(this.z);
    this.world.spawnItem(bx + 0.5 + r(), by + 0.5 + r() - 0.125, bz + 0.5 + r(), st);
  }
  private brokenSound() { this.world.sound('entity.armor_stand.break', this.x, this.y, this.z, 1, 1); }
  /** showBreakingParticles: splinters of oak planks around its middle */
  private breakingParticles() {
    const g = () => { let u = 0; while (u === 0) u = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * Math.random()); };
    const st = this.world.blocks.id('oak_planks'), w = this.width / 4, h = this.height / 4, y = this.y + this.height * 0.6666667;
    for (let i = 0; i < 10; i++) { const px = this.x + g() * w, py = y + g() * h, pz = this.z + g() * w; this.world.blockDust?.(st, px, py, pz, Math.floor(px), Math.floor(py), Math.floor(pz), g() * 0.05, g() * 0.05, g() * 0.05); }
  }
  /**
   * ArmorStand.kill: gone at once, with GameEvent.ENTITY_DIE (26.4: from the stand itself; whoever broke it is behind it,
   * SculkShriekerBlockEntity.getLastDamagingEntity)
   */
  private kill(by: Target | null) { this.removed = true; this.gameEvent('entity_die', { thing: 'attached', owner: by }); }
  // ---------------- what it does not do
  protected serverAiStep() {}
  protected pushEntities() {}
  pushable(): boolean { return false; }
  protected checkDespawn(): boolean { return false; }
  protected playAmbientSound() {}
  /** ArmorStand.tickHeadTurn: the body and head always face the way it was set */
  protected tickBodyControl() { this.yBodyRot = this.yRot; this.yHeadRot = this.yRot; }
  /** ArmorStand.ignoreExplosion: only an invisible one is spared a blast that moves things */
  ignoresExplosion(): boolean { return this.invisibleStand; }
}

export function armorStand(): MobDef {
  return {
    type: 'armor_stand', speedApart: true, width: 0.5, height: 1.975, eye: 1.7775, babyWidth: 0.25, babyHeight: 0.9875, babyEye: 0.9875, maxHealth: 20, speed: 0, stepHeight: 0,
    // (ArmorStandRenderer: no shadow; MISC: it counts for no spawning cap, and it falls without hurt)
    shadow: 0, category: 'misc', fallImmune: true, food: '', quiet: true, fixedAge: true, humanoid: true,
    create: (w, d) => new ArmorStand(w, d),
    sounds: { hurt: 'entity.armor_stand.hit', death: 'entity.armor_stand.break', fall: 'entity.armor_stand.fall' },
    goals: () => {},
  };
}
