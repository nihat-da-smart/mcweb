// The recipe book on a server (ClientRecipeBook as ClientPacketListener fills it): the displays the player knows come in
// ClientboundRecipeBookAddPacket as RecipeDisplayEntry (the display id, the RecipeDisplay, the group, the category and the
// ingredients that place it), go in ClientboundRecipeBookRemovePacket, and the book's settings in
// ClientboundRecipeBookSettingsPacket. A click on a recipe asks the server to place it (ServerboundPlaceRecipePacket);
// when the items are not there it answers with the recipe to show as a ghost (ClientboundPlaceGhostRecipePacket).
import type { Reader } from './buf';
import type { IdNames, StackReader } from './items';
import type { RecipeDisplay, SlotDisplay } from '../game/recipebook';
import { readTag } from './nbt';

type Ingredient = string | string[];
/** what a recipe book entry is before it has its place in the book */
export type Display = Omit<RecipeDisplay, 'id' | 'recipe' | 'group' | 'category' | 'needs'>;

export class RecipeReader {
  constructor(private ids: IdNames, private stacks: StackReader) {}
  /** ByteBufCodecs.holderSet(ITEM) (and Ingredient.CONTENTS_STREAM_CODEC): a tag, or the items listed */
  private holderSet(r: Reader): Ingredient {
    const n = r.varInt() - 1;
    if (n === -1) return '#' + r.id().replace(/^minecraft:/, '');
    const out: string[] = []; for (let i = 0; i < n; i++) out.push(this.ids.name('item', r.varInt()));
    return out;
  }
  /** SlotDisplay.STREAM_CODEC: the type (slot_display registry), then its fields */
  slot(r: Reader): SlotDisplay {
    const type = this.ids.name('slot_display', r.varInt());
    switch (type) {
      case 'empty': return { t: 'empty' };
      case 'any_fuel': return { t: 'fuel' };
      case 'with_any_potion': return { t: 'potion', inner: this.slot(r) };
      case 'only_with_component': { const inner = this.slot(r); return { t: 'component', inner, component: this.ids.name('data_component_type', r.varInt()) }; }
      case 'item': return { t: 'stack', stack: { id: this.ids.name('item', r.varInt()), count: 1 } };
      case 'item_stack': return { t: 'stack', stack: this.stacks.template(r) };
      case 'tag': return { t: 'ingredient', ing: this.holderSet(r) };
      case 'dyed': { const dye = this.slot(r), target = this.slot(r); return { t: 'dyed', dye, target }; }
      case 'smithing_trim': {
        const base = this.slot(r), material = this.slot(r);
        // TrimPattern.STREAM_CODEC: a holder (the registry's, or one given in full: its asset id, description and decal)
        const ref = r.varInt();
        let pattern: string;
        if (ref === 0) { pattern = r.id().replace(/^minecraft:/, ''); readTag(r); r.bool(); }
        else pattern = this.ids.name('trim_pattern', ref - 1);
        return { t: 'trim', base, material, pattern };
      }
      // (WithRemainder shows its input; the remainder is only for what a slot gives back)
      case 'with_remainder': { const input = this.slot(r); this.slot(r); return input; }
      case 'composite': return { t: 'composite', parts: r.list(() => this.slot(r)) };
      default: throw new Error('unknown slot display ' + type);
    }
  }
  /** RecipeDisplay.STREAM_CODEC: the type (recipe_display registry), then its fields */
  display(r: Reader): Display {
    const type = this.ids.name('recipe_display', r.varInt()), base = { width: 0, height: 0, fuel: false, station: '' };
    const station = (d: SlotDisplay) => (d.t === 'stack' ? d.stack.id : '');
    switch (type) {
      case 'crafting_shapeless': { const ingredients = r.list(() => this.slot(r)), result = this.slot(r), st = this.slot(r); return { ...base, kind: 'shapeless', ingredients, result, station: station(st) }; }
      case 'crafting_shaped': { const width = r.varInt(), height = r.varInt(), ingredients = r.list(() => this.slot(r)), result = this.slot(r), st = this.slot(r); return { ...base, kind: 'shaped', width, height, ingredients, result, station: station(st) }; }
      case 'furnace': {
        const ingredient = this.slot(r), fuel = this.slot(r), result = this.slot(r), st = this.slot(r); r.varInt(); r.f32();
        return { ...base, kind: 'furnace', ingredients: [ingredient], fuel: fuel.t !== 'empty', result, station: station(st) };
      }
      case 'stonecutter': { const input = this.slot(r), result = this.slot(r), st = this.slot(r); return { ...base, kind: 'stonecutter', ingredients: [input], result, station: station(st) }; }
      case 'smithing': { const tpl = this.slot(r), b = this.slot(r), add = this.slot(r), result = this.slot(r), st = this.slot(r); return { ...base, kind: 'smithing', ingredients: [tpl, b, add], result, station: station(st) }; }
      default: throw new Error('unknown recipe display ' + type);
    }
  }
  /** RecipeDisplayEntry.STREAM_CODEC */
  entry(r: Reader): RecipeDisplay {
    const id = r.varInt(), d = this.display(r);
    const g = r.varInt(), category = this.ids.name('recipe_book_category', r.varInt());
    const needs = r.opt(() => r.list(() => this.holderSet(r)));
    // (the group's number stands for its name: displays of one group share a button)
    return { ...d, id, recipe: '', group: g === 0 ? '' : 'g' + (g - 1), category, needs };
  }
}
