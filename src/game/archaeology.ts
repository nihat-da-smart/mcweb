// Archaeology: brushes and suspicious sand and gravel (BrushItem, BrushableBlock, BrushableBlockEntity,
// BrushableBlockRenderer), and decorated pots with their sherds (DecoratedPotBlock, DecoratedPotBlockEntity, PotDecorations,
// DecoratedPotRenderer). Brushing a suspicious block a few times (every half second, faster brushing does not help) digs out
// what the structure buried in it, rising out of the brushed face, and leaves plain sand or gravel. Leave it alone for
// two seconds and the dust settles back a stage at a time. A decorated pot holds one stack of one item: what goes in
// makes it rock, a full pot or an empty hand makes it turn. A tool that breaks pots shatters it into its sherds.
import type { Game, Hit } from '../engine/game';
import type { BlockEntity } from './blockentity';
import type { ItemStack } from './items';
import { Pose } from '../engine/pose';

const f = Math.fround;
const DIRS: [number, number, number][] = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]];
/** the sides of a pot in PotDecorations order: back, left, right, front */
export type PotSides = [string, string, string, string];
/** DecoratedPotBlockEntity.WobbleStyle: the duration of each */
const WOBBLE = [7, 10];

export class Archaeology {
  private pose = new Pose();
  constructor(private g: Game) {}
  isBrushable(s: number): boolean { return this.g.info.isA(this.g.blocks.name(s), 'BrushableBlock'); }

  // ---------------- brushing
  /**
   * BrushItem.onUseTick: every ten ticks of brushing (on the fifth) the block under the crosshair throws up dust and makes
   * its sound, and a suspicious one is brushed. Looking away from blocks ends it.
   */
  useTick(st: ItemStack, remaining: number): boolean {
    const g = this.g, h = g.hit;
    if (remaining < 0 || !h || g.mobHit || g.cartHit || g.boatHit || g.frameHit || g.knotHit) return false;
    const elapsed = 200 - remaining + 1;
    if (elapsed % 10 !== 5) return true;
    const s = g.world.getState(h.x, h.y, h.z), name = g.blocks.name(s), brushable = this.isBrushable(s);
    this.dust(h, s);
    g.sounds.play(brushable ? (name === 'suspicious_gravel' ? 'item.brush.brushing.gravel' : 'item.brush.brushing.sand') : 'item.brush.brushing.generic', 1, 1, [h.x + 0.5, h.y + 0.5, h.z + 0.5]);
    const e = g.survival.blockEntities.get(h.x, h.y, h.z);
    if (e?.type === 'brushable' && brushable && this.brush(e, g.gameTime, h.face, st)) g.survival.damageHeld(1);
    return true;
  }
  /** BrushItem.spawnDustParticles: seven to eleven bits of the block swept sideways along the face, the way the arm goes */
  private dust(h: Hit, s: number) {
    const g = this.g, p = g.player, R = Math.random, flip = g.survival.useHand === 1 ? -1 : 1, n = 7 + Math.floor(R() * 5);
    const yr = (-p.yaw * Math.PI) / 180, xr = (p.pitch * Math.PI) / 180, vx = Math.sin(yr) * Math.cos(xr), vz = Math.cos(yr) * Math.cos(xr);
    // DustParticlesDelta.fromDirection
    const d = h.face < 2 ? [vz, -vx] : h.face === 2 ? [1, -0.1] : h.face === 3 ? [-1, 0.1] : h.face === 4 ? [-0.1, -1] : [0.1, 1];
    for (let i = 0; i < n; i++) g.effects.blockDust(s, h.px - (h.face === 4 ? 1.0e-6 : 0), h.py, h.pz - (h.face === 2 ? 1.0e-6 : 0), d[0] * flip * 3 * R(), 0, d[1] * flip * 3 * R(), h.x, h.y, h.z);
  }
  /** getCompletionState: dusted 0 to 3 by the number of brushes */
  private stage(n: number): number { return n === 0 ? 0 : n < 3 ? 1 : n < 6 ? 2 : 3; }
  private setDusted(e: BlockEntity, stage: number) {
    const g = this.g, s = g.world.getState(e.x, e.y, e.z);
    if (this.isBrushable(s)) g.sim.setBlock(e.x, e.y, e.z, g.blocks.with(s, 'dusted', String(stage)), 3);
  }
  /**
   * BrushableBlockEntity.brush: the first face brushed is the one it comes out of. A brush counts once every ten ticks; the
   * tenth digs it out. True when it is done (the brush wears down by one).
   */
  private brush(e: BlockEntity, now: number, face: number, brush: ItemStack): boolean {
    if (e.hitDir === undefined) e.hitDir = face;
    e.brushReset = now + 40;
    if (now < (e.brushCooldown ?? 0)) return false;
    e.brushCooldown = now + 10;
    this.unpack(e, brush);
    const prev = this.stage(e.brushCount ?? 0);
    e.brushCount = (e.brushCount ?? 0) + 1;
    if (e.brushCount >= 10) { this.complete(e); return true; }
    const g = this.g, s = g.world.getState(e.x, e.y, e.z);
    g.sim.scheduleBlockTick(e.x, e.y, e.z, g.blocks.stateBlock[s], 2);
    const cur = this.stage(e.brushCount);
    if (cur !== prev) this.setDusted(e, cur);
    this.g.world.markUnsaved(e.x, e.z);
    return false;
  }
  /** unpackLootTable: the archaeology loot rolled once (the first item of it), with the luck of the player */
  private unpack(e: BlockEntity, brush: ItemStack) {
    if (!e.lootTable) return;
    const sv = this.g.survival, table = e.lootTable.replace(/^minecraft:/, ''), seed = BigInt(e.lootSeed ?? '0');
    const items = sv.loot.seeded(table, seed, { state: this.g.world.getState(e.x, e.y, e.z), x: e.x, y: e.y, z: e.z, tool: brush, entity: true });
    // BrushableBlockEntity.unpackLootTable by the player: GENERATE_LOOT
    this.g.advancements.containerLoot(table);
    e.item = items[0] ?? null;
    delete e.lootTable; delete e.lootSeed;
  }
  /**
   * brushingCompleted: the item drops still in the block beside the brushed face, the block crumbles (level event 3008:
   * its pieces and the completed sound) and turns into plain sand or gravel
   */
  private complete(e: BlockEntity) {
    const g = this.g, s = g.world.getState(e.x, e.y, e.z), name = g.blocks.name(s), d = DIRS[e.hitDir ?? 1];
    if (e.item) {
      const n = Math.min(e.item.count, Math.floor(Math.random() * 21) + 10), out = g.survival.items.copy(e.item, n);
      e.item.count -= n; if (e.item.count <= 0) e.item = null;
      // (a new ItemEntity, still, with no pickup delay)
      g.survival.entities.spawn(e.x + d[0] + 0.5, e.y + d[1] + 0.625, e.z + d[2] + 0.5, out, 0, 0, 0, 0);
    }
    g.sounds.play(name === 'suspicious_gravel' ? 'item.brush.brushing.gravel.complete' : 'item.brush.brushing.sand.complete', 1, 1, [e.x + 0.5, e.y + 0.5, e.z + 0.5]);
    g.effects.destroyBlock(e.x, e.y, e.z, s);
    g.sim.setBlock(e.x, e.y, e.z, g.blocks.id(name === 'suspicious_gravel' ? 'gravel' : 'sand'), 3);
  }
  /**
   * BrushableBlockEntity.checkReset (the block's tick every two ticks while it is being brushed): two seconds after the last
   * brush the count drops by two every four ticks, and the dust settles back
   */
  checkReset(x: number, y: number, z: number) {
    const g = this.g, e = g.survival.blockEntities.get(x, y, z); if (!e || e.type !== 'brushable') return;
    const now = g.gameTime, n = e.brushCount ?? 0;
    if (n !== 0 && now >= (e.brushReset ?? 0)) {
      const prev = this.stage(n); e.brushCount = Math.max(0, n - 2);
      const cur = this.stage(e.brushCount); if (cur !== prev) this.setDusted(e, cur);
      e.brushReset = now + 4;
    }
    if ((e.brushCount ?? 0) === 0) { delete e.hitDir; e.brushReset = 0; e.brushCooldown = 0; }
    else g.sim.scheduleBlockTick(x, y, z, g.blocks.stateBlock[g.world.getState(x, y, z)], 2);
  }
  /**
   * BrushableBlockRenderer: once dusted, what is buried shows out of the brushed face, further out with every stage, at half
   * size, turned, lit by the block in front of it
   */
  drawBuried(cx: number, cy: number, cz: number) {
    const g = this.g, P = this.pose, out = g.effects.solid, b = g.blocks;
    for (const e of g.survival.blockEntities.brushables()) {
      if (!e.item || e.hitDir === undefined) continue;
      const x = e.x - cx, y = e.y - cy, z = e.z - cz; if (x * x + y * y + z * z > 64 * 64) continue;
      const s = g.world.getState(e.x, e.y, e.z); if (!this.isBrushable(s)) continue;
      const dusted = +(b.get(s, 'dusted') ?? 0); if (dusted <= 0) continue;
      const d = DIRS[e.hitDir], l = g.world.getLight(e.x + d[0], e.y + d[1], e.z + d[2]), light = l < 0 ? 0xf0 : l;
      // translations(direction, completionState)
      const t = [0.5, 0, 0.5], off = f(f(dusted / 10) * 0.75);
      switch (e.hitDir) {
        case 5: t[0] = f(0.73 + off); break; case 4: t[0] = f(0.25 - off); break;
        case 1: t[1] = f(0.25 + off); break; case 0: t[1] = f(-0.23 - off); break;
        case 2: t[2] = f(0.25 - off); break; case 3: t[2] = f(0.73 + off); break;
      }
      P.reset(); P.translate(x, y + 0.5, z); P.translate(t[0], t[1], t[2]); P.rotate(1, 75); P.rotate(1, (e.hitDir >= 4 ? 90 : 0) + 11); P.scale(0.5, 0.5, 0.5);
      g.hand.emitFixed(P, out, g.special.batches, e.item.id, light, e.item);
    }
  }

  // ---------------- decorated pots
  /** the four sides of a pot item ([back, left, right, front]; '' for a side with nothing), its own or the item's default */
  potSides(st: ItemStack | null | undefined): PotSides {
    if (st?.pot) return st.pot;
    const d = this.g.itemData.get('decorated_pot', 'pot_decorations') ?? {}, id = (k: string) => String(d[k]?.id ?? '').replace(/^minecraft:/, '');
    return [id('back'), id('left'), id('right'), id('front')];
  }
  /** the texture of a side (DecoratedPotRenderer.getSideSprite): the pattern a sherd provides, or the plain side */
  sideTexture(item: string): string {
    const pat = item ? this.g.itemData.get(item, 'provides_pottery_pattern') : null;
    return pat ? `decorated_pot/${String(pat).replace(/^minecraft:/, '')}_pottery_pattern` : 'decorated_pot/decorated_pot_side';
  }
  /** what the renderer needs of a placed pot: its sides' textures and how far into its wobble it is */
  potAt(x: number, y: number, z: number, partial: number): { sides: string[]; wobble: number } | null {
    const e = this.g.survival.blockEntities.get(x, y, z); if (!e || e.type !== 'decorated_pot') return null;
    const sides = (e.sherds ?? ['', '', '', '']).map((i) => this.sideTexture(i));
    // (DecoratedPotRenderer.extractRenderState never fills in the wobble's style, so every wobble is the turn of a
    // NEGATIVE one, timed by the style that started it)
    const wobble = e.wobbleStyle !== undefined ? (this.g.gameTime - (e.wobbleAt ?? 0) + partial) / WOBBLE[e.wobbleStyle] : 0;
    return { sides, wobble };
  }
  /** DecoratedPotBlockEntity.wobble: the block event that sets it rocking (0 POSITIVE, 1 NEGATIVE) */
  private wobble(e: BlockEntity, style: number) { e.wobbleAt = this.g.gameTime; e.wobbleStyle = style; }
  /**
   * DecoratedPotBlock.useItemOn and useWithoutItem: an item goes in when the pot is empty or holds that item with room to
   * spare (a creative player keeps theirs), with a sound pitched by how full it is and a puff of dust; anything else, or an
   * empty hand (the main hand's turn), only makes it turn with a dull sound
   */
  usePot(h: Hit, held: ItemStack | null, hand: number): number {
    const g = this.g, sv = g.survival;
    if (!g.info.isA(g.blocks.name(h.state), 'DecoratedPotBlock')) return 0;
    const e = sv.blockEntities.ensure(h.x, h.y, h.z); if (!e || !e.items) return 0;
    const pot = e.items[0], at: [number, number, number] = [h.x + 0.5, h.y + 0.5, h.z + 0.5];
    if (held && (!pot || (sv.items.same(pot, held) && pot.count < sv.items.maxStack(pot.id)))) {
      this.wobble(e, 0);
      let fill: number;
      if (!pot) { e.items[0] = sv.items.copy(held, 1); fill = 1 / sv.items.maxStack(held.id); } else { pot.count++; fill = pot.count / sv.items.maxStack(pot.id); }
      sv.stats.award('used', held.id);
      if (!sv.creative) sv.consumeHeld();
      g.sounds.play('block.decorated_pot.insert', 1, 0.7 + 0.5 * fill, at);
      for (let i = 0; i < 7; i++) g.effects.spawn('dust_plume', h.x + 0.5, h.y + 1.2, h.z + 0.5);
      sv.blockEntities.changed(e);
      g.vibes.atBlock('block_change', h.x, h.y, h.z, g.mobs.player);
      return 1;
    }
    if (hand !== 0) return 0;
    g.sounds.play('block.decorated_pot.insert_fail', 1, 1, at);
    this.wobble(e, 1);
    g.vibes.atBlock('block_change', h.x, h.y, h.z, g.mobs.player);
    return 1;
  }
  /**
   * DecoratedPotBlock.playerWillDestroy: broken with a tool that breaks pots (without silk touch) it is cracked first, and
   * drops its sherds rather than itself
   */
  playerWillDestroy(x: number, y: number, z: number, s: number): number {
    const g = this.g, sv = g.survival, tool = sv.inv.items[sv.inv.selected];
    if (!g.info.isA(g.blocks.name(s), 'DecoratedPotBlock') || !tool || !sv.items.inTag(tool.id, 'breaks_decorated_pots') || (tool.ench?.silk_touch ?? 0) > 0) return s;
    const ns = g.blocks.with(s, 'cracked', 'true');
    g.sim.setBlock(x, y, z, ns, 260);
    return ns;
  }
}
