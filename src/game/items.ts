// Item stacks and the player inventory (ItemStack, Inventory).
import type { ItemData } from '../shared/itemdata';

export interface ItemStack { id: string; count: number; /** the damage component of tools and armour */ damage?: number; /** the potion_contents component: the potion's id */ potion?: string;
  /** what a mob bucket holds (bucket_entity_data and the variant components): health and look of the fish */ mob?: Record<string, any>;
  /** the enchantments component, and the stored_enchantments of an enchanted book: level by enchantment id */
  ench?: Record<string, number>; stored?: Record<string, number>;
  /** repair_cost (anvil work so far) and custom_name (renamed in an anvil) */
  repairCost?: number; name?: string;
  /** container: what a shulker box carries (its 27 slots) */
  container?: (ItemStack | null)[];
  /** dyed_color: the colour of dyed leather (0xRRGGBB) */
  color?: number;
  /** charged_projectiles: what a loaded crossbow holds */
  charged?: ItemStack[];
  /** fireworks: a rocket's flight duration and the stars it bursts into */
  fireworks?: { flight: number; explosions: FireworkExplosion[] };
  /** firework_explosion: the burst of a firework star */
  explosion?: FireworkExplosion;
  /** intangible_projectile: an arrow that only creative players may pick up again (the extra arrows of multishot) */
  intangible?: boolean;
  /** trim: the armour trim of a piece of armour (trim material and trim pattern ids) */
  trim?: { material: string; pattern: string };
  /** instrument: what a goat horn plays (its default is the item's own) */
  instrument?: string;
  /** painting/variant: the picture a painting item puts up */
  variant?: string;
  /** banner_patterns: the layers on a banner or a shield (pattern id and dye colour), base_color: a shield's banner colour */
  patterns?: BannerLayer[]; baseColor?: string;
  /**
   * item_name and rarity given to a stack (the ominous banner); tooltip_display: the components the tooltip leaves out, no
   * tooltip at all (hide_tooltip, but in the creative inventory's tabs), and long lines left whole (split_lines false, 26.4)
   */
  itemName?: string; rarity?: string; hidden?: string[]; hideTooltip?: boolean; noSplit?: boolean;
  /** ominous_bottle_amplifier: the level of Bad Omen an ominous bottle gives (0 to 4) */
  omen?: number;
  /** bees: the bees a hive item carries (BeehiveBlockEntity.Occupant); block_state: properties the placed block takes */
  bees?: import('./beehive').BeeOccupant[]; blockState?: Record<string, string>;
  /** pot_decorations: the items on a decorated pot's sides (back, left, right, front; '' for none), when not the item's default */
  pot?: [string, string, string, string];
  /** map_id: the map a filled map shows; map_decorations: the marks an explorer map carries (its target); map_post_processing */
  map?: number; mapDecorations?: Record<string, { type: string; x: number; z: number; rotation: number }>; mapPost?: 'scale' | 'lock';
  /** writable_book_content (the pages of a book and quill) and written_book_content (pages, title, author, generation) */
  book?: import('./books').BookData;
  /** lodestone_tracker: the lodestone a compass points to (none once it is gone), and whether it is still followed */
  lodestone?: { dim: string; pos: [number, number, number] | null; tracked: boolean };
  /** bundle_contents: what a bundle holds (the newest first), and which of it is selected (scrolled to; not compared) */
  bundle?: ItemStack[]; bundleSel?: number;
  /** the components this port has nothing of its own for (custom_data, lore, ...), each kept as SNBT by its id */
  extra?: Record<string, string>; }
/** BannerPatternLayers.Layer: a pattern in a dye colour */
export interface BannerLayer { pattern: string; color: string }
/** FireworkExplosion: its shape, colours and the colours it fades to, a trail, a twinkle */
export interface FireworkExplosion { shape: 'small_ball' | 'large_ball' | 'star' | 'creeper' | 'burst'; colors: number[]; fade: number[]; trail?: boolean; twinkle?: boolean }
const sameExtra = (a?: Record<string, string>, b?: Record<string, string>) => {
  const ka = a ? Object.keys(a) : [], kb = b ? Object.keys(b) : [];
  return ka.length === kb.length && ka.every((k) => a![k] === b?.[k]);
};
const sameMap = (a?: Record<string, number>, b?: Record<string, number>) => {
  const ka = a ? Object.keys(a) : [], kb = b ? Object.keys(b) : [];
  return ka.length === kb.length && ka.every((k) => a![k] === b?.[k]);
};
export interface GameData {
  itemTags: Record<string, string[]>; loot: Record<string, any>; predicates: Record<string, any>; recipes: Record<string, any>;
  /** block_transformer data: what hoes, shovels and axes do to blocks */ transformers?: Record<string, any[]>;
  /** (26.4) dispense_behavior data: the behaviours a dispenser tries in turn for the items that name each list */ dispenseBehaviors?: Record<string, any[]>;
  /** named number providers (fuel burn times, composter chances) */ numbers?: Record<string, any>;
  /** entity type tags (absent in data built by older tools) */ entityTags?: Record<string, string[]>;
  /** jukebox songs by id: sound event, length in seconds, comparator output, translation key of the title */ jukeboxSongs?: Record<string, { sound: string; length: number; comparator: number; name: string }>;
  /** armour trim materials (palette, the colour of the name, its translation key) and patterns (texture, decal, translation key) */
  trimMaterials?: Record<string, { palette: string; color: string | null; key: string }>; trimPatterns?: Record<string, { asset: string; decal: boolean; key: string }>;
  /** painting variants: the picture, its size in blocks, its title and author; and the painting variant tags (placeable) */
  paintings?: Record<string, { asset: string; w: number; h: number; title: string; author: string }>; paintingTags?: Record<string, string[]>;
  /** banner patterns (their texture and the key of their name) and the banner pattern tags (no_item_required, pattern_item/...) */
  bannerPatterns?: Record<string, { asset: string; key: string }>; bannerPatternTags?: Record<string, string[]>;
  /** damage type tags (is_lightning...) */
  damageTags?: Record<string, string[]>;
  /** instruments (goat horns): the sound, how far it carries, how long it sounds, the key of its name; and the instrument tags */
  instruments?: Record<string, { sound: string; range: number; duration: number; key: string }>; instrumentTags?: Record<string, string[]>;
  /** the trial spawner configurations (trial_spawner registry) by their keys */
  trialSpawners?: Record<string, any>;
  /** the game event tags (vibrations, warden_can_listen...) */
  gameEventTags?: Record<string, string[]>;
  /** the sulfur cube archetypes (sulfur_cube_archetype registry) by their keys */
  sulfurCubeArchetypes?: Record<string, any>;
}

export class Items {
  private tagSets = new Map<string, Set<string>>();
  constructor(public data: ItemData, public tags: Record<string, string[]>) {}
  maxStack(id: string): number { return this.data.get(id, 'max_stack_size') ?? 64; }
  maxDamage(id: string): number { return this.data.get(id, 'max_damage') ?? 0; }
  damageable(s: ItemStack): boolean { return this.maxDamage(s.id) > 0 && !this.data.has(s.id, 'unbreakable'); }
  /** ItemStack.isSameItemSameComponents */
  same(a: ItemStack | null, b: ItemStack | null): boolean { return !!a && !!b && a.id === b.id && (a.damage ?? 0) === (b.damage ?? 0) && a.potion === b.potion && JSON.stringify(a.mob) === JSON.stringify(b.mob) && sameMap(a.ench, b.ench) && sameMap(a.stored, b.stored) && (a.repairCost ?? 0) === (b.repairCost ?? 0) && a.name === b.name && a.color === b.color
    && JSON.stringify(a.charged) === JSON.stringify(b.charged) && JSON.stringify(a.fireworks) === JSON.stringify(b.fireworks) && JSON.stringify(a.explosion) === JSON.stringify(b.explosion) && !a.intangible === !b.intangible
    && a.trim?.material === b.trim?.material && a.trim?.pattern === b.trim?.pattern && a.variant === b.variant && JSON.stringify(a.container ?? null) === JSON.stringify(b.container ?? null)
    && JSON.stringify(a.patterns ?? null) === JSON.stringify(b.patterns ?? null) && a.baseColor === b.baseColor && a.itemName === b.itemName && a.rarity === b.rarity
    && JSON.stringify(a.hidden ?? null) === JSON.stringify(b.hidden ?? null) && !a.hideTooltip === !b.hideTooltip && !a.noSplit === !b.noSplit && a.omen === b.omen && a.map === b.map && a.mapPost === b.mapPost && JSON.stringify(a.mapDecorations ?? null) === JSON.stringify(b.mapDecorations ?? null)
    && (a.instrument ?? this.data.get(a.id, 'instrument')) === (b.instrument ?? this.data.get(b.id, 'instrument'))
    && JSON.stringify(a.bees ?? this.data.get(a.id, 'bees') ?? null) === JSON.stringify(b.bees ?? this.data.get(b.id, 'bees') ?? null)
    && JSON.stringify(a.blockState ?? this.data.get(a.id, 'block_state') ?? null) === JSON.stringify(b.blockState ?? this.data.get(b.id, 'block_state') ?? null)
    && this.potKey(a) === this.potKey(b) && JSON.stringify(a.book ?? null) === JSON.stringify(b.book ?? null) && JSON.stringify(a.lodestone ?? null) === JSON.stringify(b.lodestone ?? null) && JSON.stringify(a.bundle ?? null) === JSON.stringify(b.bundle ?? null)
    && sameExtra(a.extra, b.extra); }
  /** a stack's pot_decorations as text (its own, or the item's default: the four bricks of a plain pot) */
  private potKey(s: ItemStack): string {
    if (s.pot) return s.pot.join(',');
    const d = this.data.get(s.id, 'pot_decorations');
    return d ? ['back', 'left', 'right', 'front'].map((k) => String(d[k]?.id ?? '').replace(/^minecraft:/, '')).join(',') : '';
  }
  copy(s: ItemStack, count = s.count): ItemStack { const c: ItemStack = { id: s.id, count }; if (s.damage) c.damage = s.damage; if (s.potion) c.potion = s.potion; if (s.mob) c.mob = { ...s.mob }; if (s.ench) c.ench = { ...s.ench }; if (s.stored) c.stored = { ...s.stored }; if (s.repairCost) c.repairCost = s.repairCost; if (s.name !== undefined) c.name = s.name; if (s.color !== undefined) c.color = s.color; if (s.variant) c.variant = s.variant;
    if (s.charged) c.charged = s.charged.map((x) => this.copy(x)); if (s.fireworks) c.fireworks = JSON.parse(JSON.stringify(s.fireworks)); if (s.explosion) c.explosion = JSON.parse(JSON.stringify(s.explosion)); if (s.intangible) c.intangible = true;
    if (s.trim) c.trim = { ...s.trim };
    if (s.container) c.container = s.container.map((x) => (x ? this.copy(x) : null));
    if (s.patterns) c.patterns = s.patterns.map((l) => ({ ...l })); if (s.baseColor) c.baseColor = s.baseColor; if (s.itemName) c.itemName = s.itemName; if (s.rarity) c.rarity = s.rarity;
    if (s.hidden) c.hidden = s.hidden.slice(); if (s.hideTooltip) c.hideTooltip = true; if (s.noSplit) c.noSplit = true; if (s.omen !== undefined) c.omen = s.omen; if (s.instrument) c.instrument = s.instrument;
    if (s.bees) c.bees = JSON.parse(JSON.stringify(s.bees)); if (s.blockState) c.blockState = { ...s.blockState };
    if (s.pot) c.pot = [...s.pot];
    if (s.map !== undefined) c.map = s.map; if (s.mapDecorations) c.mapDecorations = JSON.parse(JSON.stringify(s.mapDecorations)); if (s.mapPost) c.mapPost = s.mapPost;
    if (s.book) c.book = { ...s.book, pages: s.book.pages.slice() };
    if (s.lodestone) c.lodestone = { ...s.lodestone, pos: s.lodestone.pos ? [...s.lodestone.pos] as [number, number, number] : null };
    if (s.bundle) c.bundle = s.bundle.map((x) => this.copy(x)); if (s.bundleSel !== undefined) setBundleSel(c, s.bundleSel);
    if (s.extra) c.extra = { ...s.extra };
    return c; }
  /** the tags were built again (a reload): what was looked up of them goes */
  tagsChanged() { this.tagSets.clear(); }
  inTag(id: string, tag: string): boolean {
    tag = tag.replace(/^#/, '').replace(/^minecraft:/, '');
    let set = this.tagSets.get(tag);
    if (!set) { set = new Set(this.tags[tag] ?? []); this.tagSets.set(tag, set); }
    return set.has(id);
  }
  /** an ingredient or item predicate entry: an item id, a "#tag", or a list of ids */
  matches(id: string, what: string | string[] | undefined): boolean {
    if (what === undefined) return true;
    if (Array.isArray(what)) return what.some((w) => this.matches(id, w));
    return what.startsWith('#') ? this.inTag(id, what) : what.replace(/^minecraft:/, '') === id;
  }
}

/** Inventory: slots 0-8 hotbar, 9-35 main, 36-39 armour (feet, legs, chest, head), 40 off hand */
/** BundleContents.selectedItem: kept on the stack but out of saves and copies by spreading (the codec writes only the items) */
export function setBundleSel(st: ItemStack, v: number | undefined) {
  if (v === undefined || v < 0) delete st.bundleSel;
  else Object.defineProperty(st, 'bundleSel', { value: v, writable: true, configurable: true, enumerable: false });
}
export class Inventory {
  static readonly SIZE = 41;
  items: (ItemStack | null)[] = new Array(Inventory.SIZE).fill(null);
  selected = 0;
  /** the hand whose item is being used: 0 the selected hotbar slot, 1 the off hand (set while Minecraft.startUseItem tries each hand) */
  hand = 0;
  /** slots whose stack grew recently: ticks left of the pop animation */
  popTime = new Int8Array(Inventory.SIZE);
  constructor(private it: Items, private infinite: () => boolean) {}
  /** the slot of the hand in use */
  get heldSlot(): number { return this.hand === 1 ? 40 : this.selected; }
  get held(): ItemStack | null { return this.items[this.heldSlot]; }
  private hasSpace(slot: ItemStack | null, s: ItemStack): boolean { return !!slot && this.it.same(slot, s) && this.it.maxStack(slot.id) > 1 && slot.count < this.it.maxStack(slot.id); }
  /** Inventory.getFreeSlot: the main 36 slots only */
  freeSlot(): number { for (let i = 0; i < 36; i++) if (!this.items[i]) return i; return -1; }
  slotWithSpace(s: ItemStack): number {
    if (this.hasSpace(this.items[this.selected], s)) return this.selected;
    if (this.hasSpace(this.items[40], s)) return 40;
    for (let i = 0; i < 36; i++) if (this.hasSpace(this.items[i], s)) return i;
    return -1;
  }
  private addResource(s: ItemStack, slot = -1): number {
    if (slot < 0) { slot = this.slotWithSpace(s); if (slot < 0) slot = this.freeSlot(); }
    if (slot < 0) return s.count;
    let cur = this.items[slot];
    if (!cur) { cur = this.it.copy(s, 0); this.items[slot] = cur; }
    const add = Math.min(s.count, this.it.maxStack(cur.id) - cur.count);
    if (add === 0) return s.count;
    cur.count += add; this.popTime[slot] = 5;
    return s.count - add;
  }
  /** Inventory.add: puts as much of the stack as fits; the stack keeps what is left. True when anything was taken. */
  add(s: ItemStack, slot = -1): boolean {
    if (s.count <= 0) return false;
    if (s.damage) {
      if (slot < 0) slot = this.freeSlot();
      if (slot >= 0) { this.items[slot] = this.it.copy(s); this.popTime[slot] = 5; s.count = 0; return true; }
      if (this.infinite()) { s.count = 0; return true; }
      return false;
    }
    let last: number;
    do { last = s.count; s.count = this.addResource(s, slot); } while (s.count > 0 && s.count < last);
    if (s.count === last && this.infinite()) { s.count = 0; return true; }
    return s.count < last;
  }
  /** removes one item from a slot (ItemStack.shrink) */
  shrink(slot: number, n = 1) { const s = this.items[slot]; if (!s) return; s.count -= n; if (s.count <= 0) this.items[slot] = null; }
  tick() { for (let i = 0; i < this.popTime.length; i++) if (this.popTime[i] > 0) this.popTime[i]--; }
  clear() { this.items.fill(null); }
  toJSON() { return this.items; }
  /** every component a stack carries comes back with it (enchantments, names, colours, loaded crossbows, fireworks...) */
  load(list: unknown) { this.items.fill(null); if (Array.isArray(list)) for (let i = 0; i < Math.min(list.length, Inventory.SIZE); i++) { const s = list[i]; if (s && typeof s.id === 'string' && s.count > 0) this.items[i] = { ...s }; } }
}
