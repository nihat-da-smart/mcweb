// Attributes (Attributes, RangedAttribute, AttributeInstance, DefaultAttributes): what each is (its default, its range,
// its name) and what kinds of living things have it with their base values, as the setup dumps them from the game
// (public/attributes.json); and what a living thing keeps of its own (AttributeMap): base values set apart from its kind's
// and the modifiers added to them, by /attribute or with its data.

export interface AttributeInfo { default: number; min: number; max: number; key: string }
interface Dump { attributes: Record<string, AttributeInfo>; entities: Record<string, Record<string, number>> }
let dump: Dump | null = null;
/** read once (the setup writes it; without it no attribute is known) */
export async function loadAttributes(url = 'attributes.json'): Promise<void> {
  try { const r = await fetch(url); if (r.ok) dump = await r.json(); } catch { dump = null; }
}
export const attributeIds = (): string[] => Object.keys(dump?.attributes ?? {});
export const attributeInfo = (id: string): AttributeInfo | undefined => dump?.attributes[id.replace(/^minecraft:/, '')];
/** DefaultAttributes: the base value a kind of living thing has for an attribute (undefined: it has none) */
export const kindBase = (type: string, id: string): number | undefined => dump?.entities[type.replace(/^minecraft:/, '')]?.[id.replace(/^minecraft:/, '')];
export const knowsAttributes = () => !!dump;

/**
 * DefaultAttributes for a kind as the game has them, where a kind's values here are the same at a float's precision: the
 * game's float literals widened to doubles (a zombie's speed 0.23000000417232513 for 0.23F)
 */
const DEF_FIELDS: [string, string][] = [['maxHealth', 'max_health'], ['speed', 'movement_speed'], ['attackDamage', 'attack_damage'], ['followRange', 'follow_range'], ['armor', 'armor'], ['knockbackResistance', 'knockback_resistance'], ['stepHeight', 'step_height'], ['flyingSpeed', 'flying_speed']];
export function exactBases(def: { type: string; speedApart?: boolean }) {
  const e = dump?.entities[def.type]; if (!e) return;
  const d = def as unknown as Record<string, unknown>;
  for (const [field, id] of DEF_FIELDS) {
    const v = d[field], k = e[id];
    if (typeof v === 'number' && k !== undefined && v !== k && Math.fround(v) === Math.fround(k) && !(field === 'speed' && def.speedApart)) d[field] = k;
  }
}

/** RangedAttribute.sanitizeValue */
export function sanitize(id: string, v: number): number { const a = attributeInfo(id); if (!a) return v; return v !== v ? a.min : Math.min(a.max, Math.max(a.min, v)); }

export interface Mod { amount: number; operation?: string }
/** a living thing's own part of its attributes: base values set apart from its kind's, and the modifiers added */
export class Attrs {
  base = new Map<string, number>();
  mods = new Map<string, Map<string, Mod>>();
  /** the modifiers of an attribute, as the calculation takes them */
  modsOf(id: string): Mod[] { const m = this.mods.get(id); return m ? [...m.values()] : []; }
  has(id: string, mod: string) { return !!this.mods.get(id)?.has(mod); }
  add(id: string, mod: string, m: Mod) { let l = this.mods.get(id); if (!l) this.mods.set(id, (l = new Map())); l.set(mod, m); }
  remove(id: string, mod: string): boolean { const l = this.mods.get(id); if (!l || !l.delete(mod)) return false; if (!l.size) this.mods.delete(id); return true; }
  get empty() { return !this.base.size && !this.mods.size; }
  /** what is saved: [attribute, base or null, [modifier, amount, operation]...] */
  save(): unknown[] {
    const ids = new Set([...this.base.keys(), ...this.mods.keys()]);
    return [...ids].map((id) => [id, this.base.get(id) ?? null, [...(this.mods.get(id) ?? new Map<string, Mod>())].map(([k, m]) => [k, m.amount, m.operation])]);
  }
  load(d: unknown) {
    this.base.clear(); this.mods.clear();
    if (!Array.isArray(d)) return;
    for (const e of d) {
      if (!Array.isArray(e) || typeof e[0] !== 'string') continue;
      if (typeof e[1] === 'number') this.base.set(e[0], e[1]);
      if (Array.isArray(e[2])) for (const m of e[2]) if (Array.isArray(m) && typeof m[0] === 'string' && typeof m[1] === 'number') this.add(e[0], m[0], { amount: m[1], operation: typeof m[2] === 'string' ? m[2] : 'add_value' });
    }
  }
}
/** a saved holder (or a new one) */
export function attrsOf(saved: unknown): Attrs { const a = new Attrs(); a.load(saved); return a; }
