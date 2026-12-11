// Wooden shelves (ShelfBlock, ShelfBlockEntity, ShelfRenderer): three places on the front, each holding a whole stack. Using
// the front swaps what is in the hand with the place pointed at; a powered shelf instead swaps its row of shelves (up to
// three, nine places) with the hotbar, the rightmost places of the hotbar for a shorter row. What it holds shows on it.
import type { Game, Hit } from '../engine/game';
import type { ItemStack } from './items';
import type { BlockEntity } from './blockentity';
import { Pose } from '../engine/pose';

const FACES = ['down', 'up', 'north', 'south', 'west', 'east'];
/** Direction.toYRot */
const YROT: Record<string, number> = { south: 0, west: 90, north: 180, east: 270 };

export class Shelves {
  private pose = new Pose();
  constructor(private game: Game) {}
  private isShelf(s: number): boolean { return this.game.info.isA(this.game.blocks.name(s), 'ShelfBlock'); }
  /** SelectableSlotContainer.getHitSlot with one row of three: the place on the front from the left as you face it */
  private hitSlot(h: Hit, facing: string): number {
    if (FACES[h.face] !== facing) return -1;
    const rx = h.px - h.x, rz = h.pz - h.z;
    const u = facing === 'north' ? 1 - rx : facing === 'south' ? rx : facing === 'west' ? rz : 1 - rz;
    return Math.min(Math.max(Math.floor((Math.fround(u) * 16) / (16 / 3)), 0), 2);
  }
  /**
   * ShelfBlock.useItemOn with the main hand: 0 when it does nothing (not the front, the off hand), else 2 (the hand does
   * not swing: InteractionResult.CONSUME on the client)
   */
  use(h: Hit, held: ItemStack | null, hand: number): number {
    const g = this.game, sv = g.survival, b = g.blocks, s = h.state;
    if (!this.isShelf(s) || hand !== 0) return 0;
    const be = sv.blockEntities.ensure(h.x, h.y, h.z); if (!be?.items) return 0;
    const slot = this.hitSlot(h, b.get(s, 'facing')!); if (slot < 0) return 0;
    const at: [number, number, number] = [h.x + 0.5, h.y + 0.5, h.z + 0.5], inv = sv.inv;
    if (b.get(s, 'powered') !== 'true') {
      // swapSingleItem: the hand's stack goes onto the place and what was there comes into the hand (a creative player keeps
      // a copy of what was put on an empty place)
      const removed = be.items[slot], cur = inv.items[inv.selected];
      be.items[slot] = cur ? sv.items.copy(cur) : null;
      inv.items[inv.selected] = sv.creative && !removed ? (cur ? sv.items.copy(cur) : null) : removed;
      sv.blockEntities.changed(be);
      // (UseEffects.interactVibrations: what the hand now holds may be quiet about it)
      if (g.itemData.get(inv.items[inv.selected]?.id ?? '', 'use_effects')?.interact_vibrations !== false) g.vibes.post('item_interact_finish', at[0], at[1], at[2], g.mobs.player, s);
      if (removed) g.sounds.play(cur ? 'block.shelf.single_swap' : 'block.shelf.take_item', 1, 1, at);
      else { if (!cur) return 0; g.sounds.play('block.shelf.place_item', 1, 1, at); }
      return 2;
    }
    // swapHotbar: the row from its left end, each shelf's places against the hotbar slots that fall to it
    const row = g.sim.shelves.connected(h.x, h.y, h.z); if (!row.length) return 2;
    let any = false;
    row.forEach(([x, y, z], i) => {
      const e = sv.blockEntities.ensure(x, y, z); if (!e?.items) return;
      for (let k = 0; k < 3; k++) {
        const is = 9 - (row.length - i) * 3 + k; if (is < 0 || is > 8) continue;
        const mine = inv.items[is], theirs = e.items[k];
        if (mine || theirs) { inv.items[is] = theirs; e.items[k] = mine; any = true; }
      }
      sv.blockEntities.changed(e);
      g.vibes.post('entity_interact', x + 0.5, y + 0.5, z + 0.5, g.mobs.player, g.world.getState(x, y, z));
    });
    if (any) g.sounds.play('block.shelf.multi_swap', 1, 1, at);
    return 2;
  }
  /** ShelfBlock.getAnalogOutputSignal: a bit for each place that holds something */
  signal(x: number, y: number, z: number): number {
    const e = this.game.survival.blockEntities.ensure(x, y, z); if (!e?.items) return 0;
    return (e.items[0] ? 1 : 0) | (e.items[1] ? 2 : 0) | (e.items[2] ? 4 : 0);
  }
  /**
   * ShelfRenderer: each item a quarter of its size in its ON_SHELF transform, a third of the width apart, a quarter in
   * front of the middle (towards the back panel), its middle at the middle of the shelf (or its bottom a quarter below it)
   */
  draw(cx: number, cy: number, cz: number) {
    const g = this.game, P = this.pose, out = g.effects.solid;
    for (const e of g.survival.blockEntities.shelves()) {
      if (!e.items?.some((s) => s)) continue;
      const x = e.x - cx, y = e.y - cy, z = e.z - cz; if (x * x + y * y + z * z > 64 * 64) continue;
      const s = g.world.getState(e.x, e.y, e.z); if (!this.isShelf(s)) continue;
      const l = g.world.getLight(e.x, e.y, e.z), light = l < 0 ? 0xf0 : l, yRot = -(YROT[g.blocks.get(s, 'facing')!] ?? 0), bottom = !!e.alignBottom;
      e.items.forEach((st, slot) => {
        if (!st) return;
        P.reset(); P.translate(x + 0.5, y + 0.5, z + 0.5); P.rotate(1, yRot); P.translate((slot - 1) * 0.3125, bottom ? -0.25 : 0, -0.25); P.scale(0.25, 0.25, 0.25);
        g.hand.emitShelf(P, out, g.special.batches, st.id, light, st, bottom);
      });
    }
  }
  /** a shelf's block entity: three places (its `alignBottom` comes from structures) */
  static isShelfEntity(e: BlockEntity): boolean { return e.type === 'shelf'; }
}
