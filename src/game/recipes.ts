// Crafting recipes (RecipeManager for the crafting type): shaped, shapeless and transmute recipes from the game data.
import type { GameData, Items, ItemStack } from './items';

type Ingredient = string | string[];
interface Shaped { kind: 0; id: string; w: number; h: number; cells: (Ingredient | null)[]; count: number; symmetrical: boolean; result: ItemStack; }
interface Shapeless { kind: 1; id: string; ingredients: Ingredient[]; result: ItemStack; }
interface Transmute { kind: 2; id: string; input: Ingredient; material: Ingredient; result: ItemStack; }
type Recipe = Shaped | Shapeless | Transmute;
const short = (id: string) => (id.startsWith('minecraft:') ? id.slice(10) : id);
/** Item.getCraftingRemainder: what stays in the grid when the item is used in a recipe */
const REMAINDER: Record<string, string> = { water_bucket: 'bucket', lava_bucket: 'bucket', milk_bucket: 'bucket', honey_bottle: 'glass_bottle', dragon_breath: 'glass_bottle' };

export class Recipes {
  private crafting: Recipe[] = [];
  constructor(data: GameData, private items: Items) {
    // the game walks its recipes in the order of their ids
    for (const id of Object.keys(data.recipes).sort()) {
      const r = data.recipes[id], type = short(r.type ?? '');
      if (!r.result || (typeof r.result !== 'string' && typeof r.result.id !== 'string')) continue; // results built from the ingredients need item components
      const result = (): ItemStack => (typeof r.result === 'string' ? { id: short(r.result), count: 1 } : { id: short(r.result.id), count: r.result.count ?? 1 });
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
      else if (type === 'crafting_transmute') this.crafting.push({ kind: 2, id, input: this.ingredient(r.input), material: this.ingredient(r.material), result: result() });
    }
  }
  private ingredient(i: any): Ingredient { return Array.isArray(i) ? i.map((x) => String(x)) : String(i); }
  private test(ing: Ingredient, s: ItemStack): boolean { return this.items.matches(s.id, ing); }
  remainder(id: string): string | null { return REMAINDER[id] ?? null; }
  /** RecipeManager.getRecipeFor for a crafting grid: the first recipe that matches, with its assembled result */
  craft(grid: (ItemStack | null)[], gw: number, gh: number): { id: string; result: ItemStack } | null {
    // CraftingInput.ofPositioned: the bounding box of the filled cells
    let x0 = gw, y0 = gh, x1 = -1, y1 = -1; const filled: ItemStack[] = [];
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) { const s = grid[x + y * gw]; if (s) { filled.push(s); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } }
    if (!filled.length) return null;
    const w = x1 - x0 + 1, h = y1 - y0 + 1, at = (x: number, y: number) => grid[x0 + x + (y0 + y) * gw];
    for (const r of this.crafting) {
      if (r.kind === 0) {
        if (filled.length !== r.count || w !== r.w || h !== r.h) continue;
        const fits = (mirror: boolean) => { for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const want = r.cells[(mirror ? w - 1 - x : x) + y * w], have = at(x, y); if (want === null ? have !== null : !have || !this.test(want, have)) return false; } return true; };
        if ((!r.symmetrical && fits(true)) || fits(false)) return { id: r.id, result: { ...r.result } };
      } else if (r.kind === 1) {
        if (filled.length !== r.ingredients.length) continue;
        // every item has to find its own ingredient
        const used = new Array(filled.length).fill(false);
        const assign = (i: number): boolean => { if (i === r.ingredients.length) return true; for (let k = 0; k < filled.length; k++) if (!used[k] && this.test(r.ingredients[i], filled[k])) { used[k] = true; if (assign(i + 1)) return true; used[k] = false; } return false; };
        if (assign(0)) return { id: r.id, result: { ...r.result } };
      } else {
        if (filled.length !== 2) continue;
        const [a, b] = filled, input = this.test(r.input, a) && this.test(r.material, b) ? a : this.test(r.input, b) && this.test(r.material, a) ? b : null;
        if (input && input.id !== r.result.id) return { id: r.id, result: { ...r.result } };
      }
    }
    return null;
  }
}
