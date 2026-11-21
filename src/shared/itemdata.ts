// Default data components of items (public/itemdata.json, built from the data generator's reports).
export interface ItemDataJson { _default: Record<string, any>; items: Record<string, Record<string, any>>; }

export class ItemData {
  constructor(private data: ItemDataJson | null) {}
  has(id: string, comp: string): boolean { const it = this.data?.items[id]; return !!it && comp in it; }
  /** component value of an item's default stack (shared defaults apply when the item does not override them) */
  get(id: string | null | undefined, comp: string): any {
    if (!this.data || !id) return undefined;
    const it = this.data.items[id];
    if (it && comp in it) return it[comp];
    return this.data._default[comp];
  }
  /** value of a player attribute while the item is held in the main hand (AttributeInstance.calculateValue) */
  attribute(id: string | null | undefined, type: string, base: number): number {
    let add = 0, mulBase = 0, mulTotal = 1;
    const mods = this.get(id, 'attribute_modifiers');
    if (Array.isArray(mods)) for (const m of mods) {
      if (m.type !== type) continue;
      const slot = m.slot ?? 'any';
      if (slot !== 'mainhand' && slot !== 'any' && slot !== 'hand') continue;
      if (m.operation === 'add_multiplied_base') mulBase += m.amount; else if (m.operation === 'add_multiplied_total') mulTotal *= 1 + m.amount; else add += m.amount;
    }
    const b = base + add;
    return (b + b * mulBase) * mulTotal;
  }
  /** Player.getCurrentItemAttackStrengthDelay: ticks until a swing is fully charged again */
  attackDelay(id: string | null | undefined): number { return Math.fround((1.0 / this.attribute(id, 'attack_speed', 4.0)) * 20.0); }
  /** duration in ticks of the attack swing (SwingAnimation.DEFAULT is a 6 tick whack) */
  swingDuration(id: string | null | undefined, comp: 'attack_animation' | 'interact_animation' = 'attack_animation'): number { return this.get(id, comp)?.duration ?? 6; }
  swingType(id: string | null | undefined, comp: 'attack_animation' | 'interact_animation' = 'attack_animation'): string { return this.get(id, comp)?.type ?? 'whack'; }
}
