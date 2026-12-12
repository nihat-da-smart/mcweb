// Crafting recipes (RecipeManager for the crafting type): shaped, shapeless and transmute recipes from the game data, and
// the special ones that build their result from what goes in (fireworks, dyed leather, repairs, tipped arrows).
import type { FireworkExplosion, GameData, Items, ItemStack } from './items';
import { STEW_COMPONENT, setStewEffects, stewFromJson } from './stew';

type Ingredient = string | string[];
interface Shaped { kind: 0; id: string; w: number; h: number; cells: (Ingredient | null)[]; count: number; symmetrical: boolean; result: ItemStack; }
interface Shapeless { kind: 1; id: string; ingredients: Ingredient[]; result: ItemStack; }
/** TransmuteRecipe: the input with one to eight of the material (as the recipe says), into the result (or the input kept, more of it
 * by the material count when the recipe adds it: map cloning) */
interface Transmute { kind: 2; id: string; input: Ingredient; material: Ingredient; result: ItemStack; min: number; max: number; addCount: boolean; keep: boolean; }
/** a recipe whose result depends on its ingredients: its type and its definition */
interface Special { kind: 3; id: string; type: string; def: any; result: ItemStack; }
type Recipe = Shaped | Shapeless | Transmute | Special;
/** the special recipe types there is something for */
const SPECIAL = new Set(['crafting_special_bookcloning', 'crafting_special_mapextending', 'crafting_decorated_pot', 'crafting_special_firework_rocket', 'crafting_special_firework_star', 'crafting_special_firework_star_fade', 'crafting_dye', 'crafting_special_repairitem', 'crafting_imbue', 'crafting_special_bannerduplicate', 'crafting_special_shielddecoration']);
/** DyeColor: each dye's firework colour (FireworkExplosion colours) */
export const FIREWORK_DYES: [string, number][] = [
  ['white', 15790320], ['orange', 15435844], ['magenta', 12801229], ['light_blue', 6719955], ['yellow', 14602026], ['lime', 4312372], ['pink', 14188952], ['gray', 4408131],
  ['light_gray', 11250603], ['cyan', 2651799], ['purple', 8073150], ['blue', 2437522], ['brown', 5320730], ['green', 3887386], ['red', 11743532], ['black', 1973019],
];
/** DyeColor.getTextureDiffuseColor: what a dye adds to dyed leather */
const DYE_DIFFUSE: Record<string, number> = {
  white: 16383998, orange: 16351261, magenta: 13061821, light_blue: 3847130, yellow: 16701501, lime: 8439583, pink: 15961002, gray: 4673362,
  light_gray: 10329495, cyan: 1481884, purple: 8991416, blue: 3949738, brown: 8606770, green: 6192150, red: 11546150, black: 1908001,
};
const FIREWORK_OF: Record<string, number> = Object.fromEntries(FIREWORK_DYES);
/** DyedItemColor.applyDyes: the average of the colours there are (the item's own and the dyes'), brought up to their average brightness */
export function applyDyes(base: number | undefined, dyes: string[]): number {
  let rt = 0, gt = 0, bt = 0, it = 0, n = 0;
  const add = (c: number) => { const r0 = (c >> 16) & 255, g0 = (c >> 8) & 255, b0 = c & 255; it += Math.max(r0, g0, b0); rt += r0; gt += g0; bt += b0; n++; };
  if (base !== undefined) add(base);
  for (const k of dyes) add(DYE_DIFFUSE[k] ?? DYE_DIFFUSE.white);
  let rr = Math.trunc(rt / n), gg = Math.trunc(gt / n), bb = Math.trunc(bt / n);
  const avg = Math.fround(it / n), max = Math.max(rr, gg, bb);
  rr = Math.trunc(Math.fround((rr * avg) / max)); gg = Math.trunc(Math.fround((gg * avg) / max)); bb = Math.trunc(Math.fround((bb * avg) / max));
  return (rr << 16) | (gg << 8) | bb;
}
const short = (id: string) => (id.startsWith('minecraft:') ? id.slice(10) : id);
/** Item.getCraftingRemainder: what stays in the grid when the item is used in a recipe */
const REMAINDER: Record<string, string> = { water_bucket: 'bucket', lava_bucket: 'bucket', milk_bucket: 'bucket', honey_bottle: 'glass_bottle', dragon_breath: 'glass_bottle' };

/** SmithingTransformRecipe (the netherite upgrade) and SmithingTrimRecipe; a missing template or addition takes an empty slot */
interface Smithing { id: string; trim: boolean; template: Ingredient | null; base: Ingredient; addition: Ingredient | null; result: ItemStack | null; pattern: string }
/** StonecutterRecipe: one item of the input makes the result */
export interface Stonecutting { id: string; input: Ingredient; result: ItemStack }

export class Recipes {
  private crafting: Recipe[] = [];
  /** the crafting recipes by id */
  private byId = new Map<string, Recipe>();
  /** each crafting recipe's type, by id (what its ingredients leave behind can depend on it) */
  private types = new Map<string, string>();
  /** the smithing recipes and the stonecutter's, in the order of their ids */
  private smithing: Smithing[] = []; readonly stonecutting: Stonecutting[] = [];
  constructor(data: GameData, private items: Items) {
    // the game walks its recipes in the order of their ids
    for (const id of Object.keys(data.recipes).sort()) {
      const r = data.recipes[id], type = short(r.type ?? ''); this.types.set(id, type);
      // (the repair recipe has no result of its own: it is whatever is repaired)
      if (type === 'crafting_special_repairitem') { this.crafting.push({ kind: 3, id, type, def: r, result: { id: '', count: 1 } }); continue; }
      if (type === 'smithing_trim') { this.smithing.push({ id, trim: true, template: this.ingredient(r.template), base: this.ingredient(r.base), addition: this.ingredient(r.addition), result: null, pattern: short(String(r.pattern)) }); continue; }
      // (a transmute recipe whose result names no item keeps the input's: map cloning)
      if (type === 'crafting_transmute' && r.result && typeof r.result === 'object' && r.result.id === undefined) {
        const mc = r.material_count, min = typeof mc === 'number' ? mc : mc?.min ?? 1, max = typeof mc === 'number' ? mc : mc?.max ?? 8;
        this.crafting.push({ kind: 2, id, input: this.ingredient(r.input), material: this.ingredient(r.material), result: { id: '', count: r.result.count ?? 1 }, min, max, addCount: !!r.add_material_count_to_result, keep: true });
        continue;
      }
      if (type === 'crafting_special_mapextending') { this.crafting.push({ kind: 3, id, type, def: r, result: { id: '', count: 1 } }); continue; }
      if (!r.result || (typeof r.result !== 'string' && typeof r.result.id !== 'string')) continue;
      const result = (): ItemStack => {
        if (typeof r.result === 'string') return { id: short(r.result), count: 1 };
        const s: ItemStack = { id: short(r.result.id), count: r.result.count ?? 1 };
        // (the components of the result: the effects of a suspicious stew)
        const stew = r.result.components?.[STEW_COMPONENT]; if (stew) setStewEffects(s, stewFromJson(stew));
        return s;
      };
      if (type === 'smithing_transform') { this.smithing.push({ id, trim: false, template: r.template === undefined ? null : this.ingredient(r.template), base: this.ingredient(r.base), addition: r.addition === undefined ? null : this.ingredient(r.addition), result: result(), pattern: '' }); continue; }
      if (type === 'stonecutting') { this.stonecutting.push({ id, input: this.ingredient(r.ingredient), result: result() }); continue; }
      if (SPECIAL.has(type)) { this.crafting.push({ kind: 3, id, type, def: r, result: result() }); continue; }
      if (type === 'crafting_shaped') {
        // ShapedRecipePattern.shrink: empty rows and columns around the pattern do not count
        let rows: string[] = r.pattern.slice();
        while (rows.length && !rows[0].trim()) rows.shift();
        while (rows.length && !rows[rows.length - 1].trim()) rows.pop();
        if (!rows.length) continue;
        const lead = Math.min(...rows.map((s) => s.length - s.trimStart().length)), w0 = Math.max(...rows.map((s) => s.trimEnd().length));
        rows = rows.map((s) => s.padEnd(w0, ' ').slice(lead, w0));
        const w = rows[0].length, h = rows.length, cells: (Ingredient | null)[] = [];
        for (const row of rows) for (const ch of row) cells.push(ch === ' ' ? null : this.ingredient(r.key[ch]));
        let sym = true; for (let y = 0; y < h && sym; y++) for (let x = 0; x < w >> 1; x++) if (JSON.stringify(cells[x + y * w]) !== JSON.stringify(cells[w - 1 - x + y * w])) { sym = false; break; }
        this.crafting.push({ kind: 0, id, w, h, cells, count: cells.filter((c) => c !== null).length, symmetrical: sym, result: result() });
      } else if (type === 'crafting_shapeless') this.crafting.push({ kind: 1, id, ingredients: (r.ingredients as any[]).map((i) => this.ingredient(i)), result: result() });
      else if (type === 'crafting_transmute') {
        const mc = r.material_count, min = typeof mc === 'number' ? mc : mc?.min ?? 1, max = typeof mc === 'number' ? mc : mc?.max ?? 8;
        // (DEFAULT_MATERIAL_COUNT: exactly one)
        this.crafting.push({ kind: 2, id, input: this.ingredient(r.input), material: this.ingredient(r.material), result: result(), min: mc === undefined ? 1 : min, max: mc === undefined ? 1 : max, addCount: !!r.add_material_count_to_result, keep: false });
      }
    }
    for (const r of this.crafting) this.byId.set(r.id, r);
  }
  private ingredient(i: any): Ingredient { return Array.isArray(i) ? i.map((x) => String(x)) : String(i); }
  /** RecipePropertySet.SMITHING_TEMPLATE, SMITHING_BASE and SMITHING_ADDITION (0, 1, 2): what may go into a smithing slot */
  smithingAccepts(slot: number, s: ItemStack): boolean {
    return this.smithing.some((r) => { const ing = slot === 0 ? r.template : slot === 1 ? r.base : r.addition; return ing !== null && this.test(ing, s); });
  }
  /**
   * RecipeManager.getRecipeFor(SMITHING) and SmithingRecipe.assemble: the first recipe whose template, base and addition
   * match (Ingredient.testOptionalIngredient: a recipe without one wants the slot empty), and what it makes. A trim needs a
   * material that provides one, and gives nothing when the armour already has that very trim.
   */
  smith(template: ItemStack | null, base: ItemStack | null, addition: ItemStack | null, materialOf: (id: string) => string | null): { id: string; result: ItemStack | null } | null {
    const opt = (ing: Ingredient | null, s: ItemStack | null) => (ing === null ? !s : !!s && this.test(ing, s));
    for (const r of this.smithing) {
      if (!opt(r.template, template) || !base || !this.test(r.base, base) || !opt(r.addition, addition)) continue;
      if (!r.trim) {
        // TransmuteRecipe.createWithOriginalComponents: the new item keeps everything the old one carried
        const out = this.items.copy(base, r.result!.count); out.id = r.result!.id;
        return { id: r.id, result: out };
      }
      // SmithingTrimRecipe.applyTrim
      const material = addition ? materialOf(addition.id) : null; if (!material) return { id: r.id, result: null };
      if (base.trim && base.trim.material === material && base.trim.pattern === r.pattern) return { id: r.id, result: null };
      const out = this.items.copy(base, 1); out.trim = { material, pattern: r.pattern };
      return { id: r.id, result: out };
    }
    return null;
  }
  /** SelectableRecipe.SingleInputSet.selectByInput: the stonecutter's recipes for an item, in the order of their ids */
  stonecutterFor(s: ItemStack | null): Stonecutting[] { return s ? this.stonecutting.filter((r) => this.test(r.input, s)) : []; }
  private test(ing: Ingredient, s: ItemStack): boolean { return this.items.matches(s.id, ing); }
  remainder(id: string): string | null { return REMAINDER[id] ?? null; }
  /** Recipe.getRemainingItems: what an ingredient leaves in the grid (BannerDuplicateRecipe gives the patterned banner back) */
  remaining(recipe: string | null, s: ItemStack): ItemStack | null {
    const rest = this.remainder(s.id); if (rest) return { id: rest, count: 1 };
    if (recipe && this.types.get(recipe) === 'crafting_special_bannerduplicate' && s.patterns?.length) return this.items.copy(s, 1);
    // BookCloningRecipe.getRemainingItems: the written book stays
    if (recipe && this.types.get(recipe) === 'crafting_special_bookcloning' && s.id === 'written_book' && s.book) return this.items.copy(s, 1);
    return null;
  }
  /** RecipeManager.getRecipeFor for a crafting grid: the first recipe that matches, with its assembled result */
  craft(grid: (ItemStack | null)[], gw: number, gh: number): { id: string; result: ItemStack } | null {
    const input = this.input(grid, gw, gh); if (!input) return null;
    for (const r of this.crafting) { const out = this.assemble(r, input); if (out) return { id: r.id, result: out }; }
    return null;
  }
  /** Recipe.matches for one crafting recipe (the recipe book asks whether the grid already holds the recipe it places) */
  matches(id: string, grid: (ItemStack | null)[], gw: number, gh: number): boolean {
    const input = this.input(grid, gw, gh), r = this.byId.get(id);
    return !!input && !!r && !!this.assemble(r, input);
  }
  /** CraftingInput.ofPositioned: the bounding box of the filled cells */
  private input(grid: (ItemStack | null)[], gw: number, gh: number) {
    let x0 = gw, y0 = gh, x1 = -1, y1 = -1; const filled: ItemStack[] = [];
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) { const s = grid[x + y * gw]; if (s) { filled.push(s); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } }
    if (!filled.length) return null;
    return { filled, w: x1 - x0 + 1, h: y1 - y0 + 1, at: (x: number, y: number) => grid[x0 + x + (y0 + y) * gw] };
  }
  /** matches and assemble of one recipe: the result, or null when the grid does not hold it */
  private assemble(r: Recipe, { filled, w, h, at }: { filled: ItemStack[]; w: number; h: number; at: (x: number, y: number) => ItemStack | null }): ItemStack | null {
    if (r.kind === 0) {
      if (filled.length !== r.count || w !== r.w || h !== r.h) return null;
      const fits = (mirror: boolean) => { for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const want = r.cells[(mirror ? w - 1 - x : x) + y * w], have = at(x, y); if (want === null ? have !== null : !have || !this.test(want, have)) return false; } return true; };
      return (!r.symmetrical && fits(true)) || fits(false) ? { ...r.result } : null;
    }
    if (r.kind === 1) {
      if (filled.length !== r.ingredients.length) return null;
      // every item has to find its own ingredient
      const used = new Array(filled.length).fill(false);
      const assign = (i: number): boolean => { if (i === r.ingredients.length) return true; for (let k = 0; k < filled.length; k++) if (!used[k] && this.test(r.ingredients[i], filled[k])) { used[k] = true; if (assign(i + 1)) return true; used[k] = false; } return false; };
      return assign(0) ? { ...r.result } : null;
    }
    if (r.kind === 2) {
      // TransmuteRecipe.matches: one input and between min and max of the material, nothing else
      if (filled.length < r.min + 1 || filled.length > r.max + 1) return null;
      let input: ItemStack | null = null, n = 0;
      for (const s of filled) {
        if (this.test(r.input, s)) { if (input) return null; input = s; }
        else if (this.test(r.material, s)) { if (++n > r.max) return null; }
        else return null;
      }
      if (!input || n < r.min) return null;
      // TransmuteRecipe.assemble: the result keeps what the input carried (ItemStack.transmuteCopy), more of it by the material
      const count = r.result.count + (r.addCount ? n : 0), id = r.keep ? input.id : r.result.id;
      // (a single result that would be the input unchanged is no recipe)
      if (count === 1 && id === input.id) return null;
      return { ...this.items.copy(input), id, count };
    }
    return this.special(r, filled, w, h, at);
  }
  /** a shaped recipe's pattern (ShapedRecipePattern after shrink): its size and the ingredient of every cell */
  pattern(id: string): { w: number; h: number; cells: (Ingredient | null)[] } | null { const r = this.byId.get(id); return r && r.kind === 0 ? { w: r.w, h: r.h, cells: r.cells } : null; }
  /** Recipe.isSpecial: the crafting recipes that build their result from what goes in (CustomRecipe), and the brewing ones */
  isSpecial(id: string): boolean { const t = this.types.get(id) ?? ''; return t.startsWith('crafting_special_') || t === 'crafting_decorated_pot' || t === 'brewing'; }
  /** the dye an item is, if it has the dye component (dyes do) */
  private dyeOf(s: ItemStack): string | null { const d = this.items.data.get(s.id, 'dye'); return typeof d === 'string' ? short(d) : null; }
  /** MapExtendingRecipe: whether a map can be zoomed out (its data is there and below the last scale) */
  mapScale: (s: ItemStack) => number = () => -1;
  /** a special recipe's matches and assemble at once: the result, or null when the grid does not fit it */
  private special(r: Special, filled: ItemStack[], w: number, h: number, at: (x: number, y: number) => ItemStack | null): ItemStack | null {
    const d = r.def, t = (ing: any, s: ItemStack) => ing !== undefined && this.test(this.ingredient(ing), s);
    switch (r.type) {
      case 'crafting_special_bookcloning': {
        // BookCloningRecipe: a written book that may still be copied (allowed_generations: an original or a copy of one) and
        // anything of the material (book and quills); a copy for each, one generation on, with all the source carries
        if (filled.length < 2) return null;
        const gen = d.allowed_generations, lo = typeof gen === 'number' ? gen : gen?.min ?? 0, hi = typeof gen === 'number' ? gen : gen?.max ?? 1;
        let src: ItemStack | null = null, n = 0;
        for (const s of filled) {
          if (t(d.source, s)) { const gn = s.book?.generation ?? 0; if (!s.book || gn < lo || gn > hi || src) return null; src = s; }
          else { if (!t(d.material, s)) return null; n++; }
        }
        if (!src || !n) return null;
        const out: ItemStack = { ...this.items.copy(src, n), id: r.result.id };
        out.book = { ...src.book!, pages: src.book!.pages.slice(), generation: (src.book!.generation ?? 0) + 1 };
        return out;
      }
      case 'crafting_special_firework_rocket': {
        // FireworkRocketRecipe: one shell (paper), one to three fuel (gunpowder) for the flight, any stars
        if (filled.length < 2) return null;
        let shell = false, fuel = 0; const stars: FireworkExplosion[] = [];
        for (const s of filled) {
          if (t(d.shell, s)) { if (shell) return null; shell = true; }
          else if (t(d.fuel, s)) { if (++fuel > 3) return null; }
          else if (t(d.star, s)) { if (s.explosion) stars.push(JSON.parse(JSON.stringify(s.explosion))); }
          else return null;
        }
        if (!shell || fuel < 1) return null;
        const out: ItemStack = { ...r.result };
        // a component equal to the item's own default is not kept (PatchedDataComponentMap.set)
        if (stars.length || fuel !== (this.items.data.get(out.id, 'fireworks')?.flight_duration ?? 0)) out.fireworks = { flight: fuel, explosions: stars };
        return out;
      }
      case 'crafting_special_firework_star': {
        // FireworkStarRecipe: gunpowder and dyes; a shape item, a diamond (trail) and glowstone dust (twinkle) at most once each
        if (filled.length < 2) return null;
        let fuel = false, dye = false, shape: FireworkExplosion['shape'] | null = null, trail = false, twinkle = false; const colors: number[] = [];
        for (const s of filled) {
          if (t(d.twinkle, s)) { if (twinkle) return null; twinkle = true; }
          else if (t(d.trail, s)) { if (trail) return null; trail = true; }
          else if (t(d.fuel, s)) { if (fuel) return null; fuel = true; }
          else if (t(d.dye, s) && this.dyeOf(s)) { dye = true; colors.push(FIREWORK_OF[this.dyeOf(s)!] ?? FIREWORK_OF.white); }
          else {
            const found = Object.keys(d.shapes ?? {}).find((k) => t(d.shapes[k], s)) as FireworkExplosion['shape'] | undefined;
            if (!found || shape) return null;
            shape = found;
          }
        }
        if (!fuel || !dye) return null;
        return { ...r.result, explosion: { shape: shape ?? 'small_ball', colors, fade: [], trail, twinkle } };
      }
      case 'crafting_special_firework_star_fade': {
        // FireworkStarFadeRecipe: a star and dyes: the colours it fades to
        if (filled.length < 2) return null;
        let target: ItemStack | null = null; const fade: number[] = [];
        for (const s of filled) {
          if (t(d.dye, s) && this.dyeOf(s)) fade.push(FIREWORK_OF[this.dyeOf(s)!] ?? FIREWORK_OF.white);
          else { if (!t(d.target, s) || target) return null; target = s; }
        }
        if (!target || !fade.length) return null;
        const e: FireworkExplosion = target.explosion ? JSON.parse(JSON.stringify(target.explosion)) : { shape: 'small_ball', colors: [], fade: [], trail: false, twinkle: false };
        e.fade = fade;
        return { ...this.items.copy(target), id: r.result.id, count: r.result.count, explosion: e };
      }
      case 'crafting_dye': {
        // DyeRecipe and DyedItemColor.applyDyes: the average of the colours there are, brought up to their average brightness
        if (filled.length < 2) return null;
        let target: ItemStack | null = null; const dyes: string[] = [];
        for (const s of filled) {
          if (t(d.target, s)) { if (target) return null; target = s; }
          else { const k = this.dyeOf(s); if (!t(d.dye, s) || !k) return null; dyes.push(k); }
        }
        if (!target || !dyes.length) return null;
        return { ...this.items.copy(target), id: r.result.id, count: r.result.count, color: applyDyes(target.color, dyes) };
      }
      case 'crafting_special_repairitem': {
        // RepairItemRecipe: two worn items of the same kind make one with both their durability and a twentieth more; only
        // curses stay on it
        if (filled.length !== 2) return null;
        const [a, b] = filled, max = this.items.maxDamage(a.id);
        if (a.id !== b.id || a.count !== 1 || b.count !== 1 || !this.items.damageable(a)) return null;
        const left = max - (a.damage ?? 0) + (max - (b.damage ?? 0)) + Math.trunc((max * 5) / 100);
        const out: ItemStack = { id: a.id, count: 1 }, dmg = Math.max(max - left, 0);
        if (dmg) out.damage = dmg;
        const curses: Record<string, number> = {};
        for (const m of [a.ench, b.ench]) if (m) for (const [id, l] of Object.entries(m)) if (this.curse(id)) curses[id] = Math.max(curses[id] ?? 0, l);
        if (Object.keys(curses).length) out.ench = curses;
        return out;
      }
      // MapExtendingRecipe: eight paper around a map (###, #x#, ###) that can still be zoomed out; it is, once taken
      case 'crafting_special_mapextending': {
        if (w !== 3 || h !== 3 || filled.length !== 9) return null;
        const map = at(1, 1)!; if (!this.test(this.ingredient(r.def.map ?? '#minecraft:extendable_maps'), map)) return null;
        for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) if ((x !== 1 || y !== 1) && !this.test(this.ingredient(r.def.material ?? 'minecraft:paper'), at(x, y)!)) return null;
        const sc = map.map === undefined ? -1 : this.mapScale(map); if (sc < 0 || sc >= 4) return null;
        const out = this.items.copy(map, 1); out.mapPost = 'scale';
        return out;
      }
      case 'crafting_special_bannerduplicate': {
        // BannerDuplicateRecipe: a banner with patterns (six at most) and a plain one of the same colour; the copy keeps
        // everything the patterned one carries (TransmuteRecipe.createWithOriginalComponents)
        if (filled.length !== 2) return null;
        let color: string | null = null, src: ItemStack | null = null, target = false;
        for (const s of filled) {
          if (!t(d.banner, s) || !this.items.inTag(s.id, 'banners')) return null;
          const c = s.id.slice(0, -7);
          if (color === null) color = c; else if (color !== c) return null;
          const n = s.patterns?.length ?? 0;
          if (n > 6) return null;
          if (n > 0) { if (src) return null; src = s; } else { if (target) return null; target = true; }
        }
        if (!src || !target) return null;
        return { ...this.items.copy(src, r.result.count), id: r.result.id };
      }
      case 'crafting_special_shielddecoration': {
        // ShieldDecorationRecipe: a banner and a shield without patterns; the shield takes the banner's patterns and colour
        if (filled.length !== 2) return null;
        let banner: ItemStack | null = null, target: ItemStack | null = null;
        for (const s of filled) {
          if (t(d.banner, s) && this.items.inTag(s.id, 'banners')) { if (banner) return null; banner = s; }
          else { if (!t(d.target, s) || target || s.patterns?.length) return null; target = s; }
        }
        if (!banner || !target) return null;
        const out: ItemStack = { ...this.items.copy(target, r.result.count), id: r.result.id };
        if (banner.patterns?.length) out.patterns = banner.patterns.map((l) => ({ ...l })); else delete out.patterns;
        out.baseColor = banner.id.slice(0, -7);
        return out;
      }
      case 'crafting_decorated_pot': {
        // DecoratedPotRecipe: four in a diamond of a full grid (back at the top, left and right, front at the bottom), each
        // a brick or a sherd; the pot shows them on its sides
        if (w !== 3 || h !== 3 || filled.length !== 4) return null;
        const back = at(1, 0), left = at(0, 1), right = at(2, 1), front = at(1, 2);
        if (!back || !left || !right || !front || !t(d.back, back) || !t(d.left, left) || !t(d.right, right) || !t(d.front, front)) return null;
        const out: ItemStack = { ...r.result }, sides: [string, string, string, string] = [back.id, left.id, right.id, front.id];
        const def = this.items.data.get(out.id, 'pot_decorations') ?? {};
        if (sides.join(',') !== ['back', 'left', 'right', 'front'].map((k) => short(String(def[k]?.id ?? ''))).join(',')) out.pot = sides;
        return out;
      }
      case 'crafting_imbue': {
        // ImbueRecipe: eight of the material around the source in a full grid; the result takes the source's potion
        if (w !== 3 || h !== 3 || filled.length !== 9) return null;
        for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) if (!t(x === 1 && y === 1 ? d.source : d.material, at(x, y)!)) return null;
        const src = at(1, 1)!, out: ItemStack = { ...r.result };
        if (src.potion) out.potion = src.potion;
        return out;
      }
    }
    return null;
  }
  /** whether an enchantment is a curse (the curse tag of the game data) */
  curse = (_id: string): boolean => false;
}
