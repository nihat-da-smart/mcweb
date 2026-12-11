// The crafter (CrafterBlock, CrafterBlockEntity): nine slots in a grid, some of them switched off. A rising redstone signal
// crafts four ticks later what the grid makes, one of each ingredient used, the result (and what the ingredients leave)
// handed to the container in front or thrown out of its face; it shows that it crafts for six ticks. Hoppers fill the
// slots evenly (CrafterBlockEntity.canPlaceItem), and a comparator counts the slots that are filled or switched off.
import type { Game } from '../engine/game';
import type { ItemStack } from './items';
import type { BlockEntity } from './blockentity';

/** the face a crafter's orientation puts at the front, as a direction index (down, up, north, south, west, east) */
const FRONT: Record<string, number> = { down: 0, up: 1, north: 2, south: 3, west: 4, east: 5 };
const DX = [0, 0, 0, 0, -1, 1], DY = [-1, 1, 0, 0, 0, 0], DZ = [0, 0, -1, 1, 0, 0], OPP = [1, 0, 3, 2, 5, 4];

export class Crafters {
  constructor(private game: Game) {}
  private isCrafter(s: number): boolean { return this.game.info.isA(this.game.blocks.name(s), 'CrafterBlock'); }
  /** CrafterBlockEntity.isSlotDisabled */
  disabled(e: BlockEntity, i: number): boolean { return i >= 0 && i < 9 && ((e.disabled ?? 0) & (1 << i)) !== 0; }
  /** CrafterBlockEntity.setSlotState: only an empty slot is switched */
  setSlotState(e: BlockEntity, i: number, enabled: boolean) {
    if (i < 0 || i > 8 || e.items![i]) return;
    e.disabled = enabled ? (e.disabled ?? 0) & ~(1 << i) : (e.disabled ?? 0) | (1 << i);
    if (!e.disabled) delete e.disabled;
    this.game.survival.blockEntities.changed(e);
  }
  /** CrafterBlockEntity.canPlaceItem: not into a slot switched off or full, nor onto a stack while a later slot is emptier */
  canPlace(e: BlockEntity, i: number, st: ItemStack): boolean {
    if (this.disabled(e, i)) return false;
    const items = this.game.survival.items, cur = e.items![i]; if (!cur) return true;
    if (cur.count >= items.maxStack(cur.id)) return false;
    for (let k = i + 1; k < 9; k++) {
      if (this.disabled(e, k)) continue;
      const o = e.items![k]; if (!o || (o.count < cur.count && items.same(o, cur))) return false;
    }
    return items.same(cur, st);
  }
  /** CrafterBlockEntity.getRedstoneSignal: the slots that are filled or switched off */
  signal(x: number, y: number, z: number): number {
    const e = this.game.survival.blockEntities.ensure(x, y, z); if (!e?.items) return 0;
    let n = 0; for (let i = 0; i < 9; i++) if (e.items[i] || this.disabled(e, i)) n++;
    return n;
  }
  /** what the grid would craft (CrafterMenu.refreshRecipeResult) */
  preview(e: BlockEntity): ItemStack | null { return this.game.survival.recipes.craft(e.items!, 3, 3)?.result ?? null; }
  /** CrafterBlockEntity.serverTick: the crafting look ends after six ticks */
  tick(e: BlockEntity) {
    if ((e.craftTicks ?? 0) <= 0) return;
    if (--e.craftTicks! > 0) return;
    delete e.craftTicks;
    const g = this.game, s = g.world.getState(e.x, e.y, e.z);
    if (this.isCrafter(s)) g.sim.setBlock(e.x, e.y, e.z, g.blocks.with(s, 'crafting', 'false'), 3);
  }
  /** CrafterBlock.dispenseFrom: the craft four ticks after the signal came */
  craft(s: number, x: number, y: number, z: number) {
    const g = this.game, sv = g.survival, e = sv.blockEntities.ensure(x, y, z); if (!e?.items) return;
    const at: [number, number, number] = [x + 0.5, y + 0.5, z + 0.5];
    const c = sv.recipes.craft(e.items, 3, 3);
    // (level event 1050: nothing to craft)
    if (!c || !c.result || c.result.count <= 0) { g.sounds.play('block.crafter.fail', 1, 1, at); return; }
    e.craftTicks = 6;
    g.sim.setBlock(x, y, z, g.blocks.with(s, 'crafting', 'true'), 2);
    // ItemStack.onCraftedBySystem: a map zoomed out or locked becomes its new map
    const result = sv.items.copy(c.result); g.maps?.postProcess(result);
    // CRAFTER_RECIPE_CRAFTED for a player in the 17-block cube around it
    const p = g.player; if (Math.abs(p.x - at[0]) < 8.5 + 0.3 && Math.abs(p.z - at[2]) < 8.5 + 0.3 && p.y + 1.8 > at[1] - 8.5 && p.y < at[1] + 8.5) g.advancements.recipeCrafted('crafter_recipe_crafted', c.id, e.items);
    const dir = FRONT[(g.blocks.get(s, 'orientation') ?? 'north_up').split('_')[0]] ?? 2;
    this.dispense(e, x, y, z, result, dir);
    // Recipe.getRemainingItems: what the ingredients leave (buckets, bottles), out the same way
    for (const st of e.items) { if (!st) continue; const r = sv.recipes.remaining(c.id, st); if (r) this.dispense(e, x, y, z, r, dir); }
    for (let i = 0; i < 9; i++) { const st = e.items[i]; if (st && --st.count <= 0) e.items[i] = null; }
    sv.blockEntities.changed(e);
  }
  /**
   * CrafterBlock.dispenseItem: into the container in front (one at a time into another crafter, or when the stack is bigger
   * than the container takes), whatever is left thrown out of the face with a puff of white smoke and the craft sound
   */
  private dispense(e: BlockEntity, x: number, y: number, z: number, st: ItemStack, dir: number) {
    const g = this.game, tr = g.survival.transfer, items = g.survival.items;
    const into = tr.containerAt(x + DX[dir], y + DY[dir], z + DZ[dir]), self = tr.containerAt(x, y, z);
    let left = items.copy(st);
    if (into) {
      const crafter = this.isCrafter(g.world.getState(x + DX[dir], y + DY[dir], z + DZ[dir]));
      if (crafter || st.count > items.maxStack(st.id)) {
        while (left.count > 0) { const one = items.copy(left, 1); tr.addItem(self, into, one, OPP[dir]); if (one.count > 0) break; left.count--; }
      } else {
        while (left.count > 0) { const before = left.count; tr.addItem(self, into, left, OPP[dir]); if (left.count === before) break; }
      }
    }
    if (left.count <= 0) return;
    tr.spawnItem(x, y, z, dir, left);
    // level events 1049 and 2010
    g.sounds.play('block.crafter.craft', 1, 1, [x + 0.5, y + 0.5, z + 0.5]);
    tr.shoot(x, y, z, dir, 'white_smoke');
  }
}
