// Default data components of items (public/itemdata.json, built from the data generator's reports).
export interface ItemDataJson { _default: Record<string, any>; items: Record<string, Record<string, any>>; /** the item registry's order */ order?: string[]; }

export class ItemData {
  constructor(private data: ItemDataJson | null) {}
  has(id: string, comp: string): boolean { const it = this.data?.items[id]; return !!it && comp in it; }
  /** every item in the order of the item registry (alphabetical when the data has no order) */
  ids(): string[] { return this.data ? this.data.order ?? Object.keys(this.data.items) : []; }
  /** component value of an item's default stack (shared defaults apply when the item does not override them) */
  get(id: string | null | undefined, comp: string): any {
    if (!this.data || !id) return undefined;
    const it = this.data.items[id];
    if (it && comp in it) return it[comp];
    return this.data._default[comp];
  }
  /** the modifiers of one attribute that an item gives while it sits in an equipment slot (ItemAttributeModifiers.forEach) */
  modifiers(id: string | null | undefined, type: string, slot: string): AttributeModifier[] {
    const mods = this.get(id, 'attribute_modifiers'), out: AttributeModifier[] = [];
    if (Array.isArray(mods)) for (const m of mods) if (m.type === type && slotInGroup(slot, m.slot)) out.push(m);
    return out;
  }
  /** value of a player attribute while the item is held in the main hand and nothing else is worn (AttributeInstance.calculateValue) */
  attribute(id: string | null | undefined, type: string, base: number): number { return attributeValue(base, this.modifiers(id, type, 'mainhand')); }
  /** Player.getCurrentItemAttackStrengthDelay: ticks until a swing is fully charged again */
  attackDelay(id: string | null | undefined): number { return Math.fround((1.0 / this.attribute(id, 'attack_speed', 4.0)) * 20.0); }
  /** duration in ticks of the attack swing (SwingAnimation.DEFAULT is a 6 tick whack) */
  swingDuration(id: string | null | undefined, comp: 'attack_animation' | 'interact_animation' = 'attack_animation'): number { return this.get(id, comp)?.duration ?? 6; }
  swingType(id: string | null | undefined, comp: 'attack_animation' | 'interact_animation' = 'attack_animation'): string { return this.get(id, comp)?.type ?? 'whack'; }
}
export interface AttributeModifier { type: string; amount: number; operation?: string; slot?: string; }
/** AttributeInstance.calculateValue: additions, then the multipliers of the base, then the multipliers of the total */
export function attributeValue(base: number, mods: { amount: number; operation?: string }[]): number {
  let add = 0, mulBase = 0, mulTotal = 1;
  for (const m of mods) { if (m.operation === 'add_multiplied_base') mulBase += m.amount; else if (m.operation === 'add_multiplied_total') mulTotal *= 1 + m.amount; else add += m.amount; }
  const b = base + add;
  return (b + b * mulBase) * mulTotal;
}
/** EquipmentSlotGroup.test: a modifier's slot group covers an equipment slot */
export function slotInGroup(slot: string, group: string | undefined): boolean {
  const g = group ?? 'any';
  if (g === 'any' || g === slot) return true;
  if (g === 'hand') return slot === 'mainhand' || slot === 'offhand';
  if (g === 'armor') return slot === 'feet' || slot === 'legs' || slot === 'chest' || slot === 'head';
  return false;
}
