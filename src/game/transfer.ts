// Items on the move between containers and out into the world: hoppers (HopperBlockEntity), droppers and dispensers
// (DispenserBlock.dispenseFrom with the dispense behaviours), and what a comparator reads from a container
// (AbstractContainerMenu.getRedstoneSignalFromContainer).
import { FISH_BUCKETS } from './mobs/aquatic';
import { SulfurCube } from './mobs/sulfurcube';
import { HappyGhast } from './mobs/happyghast';
import { Horse } from './mobs/equine';
import { AbstractNautilus } from './mobs/nautilus';
import { SteerableMob } from './mobs/steerable';
import { ArmorStand } from './mobs/armorstand';
import { Armadillo } from './mobs/armadillo';
import { Mob } from './mobs/entity';
import { mobEquipment } from './cmd/slots';
import type { Game } from '../engine/game';
import type { BlockEntity } from './blockentity';
import { CART_TYPES, CART_HALF, CART_HEIGHT, type Cart, type CartType } from './carts';
import { boatKind } from './boats';
import type { ItemStack } from './items';
import { F } from '../shared/stateinfo';

const DOWN = 0, UP = 1;
const DX = [0, 0, 0, 0, -1, 1], DY = [-1, 1, 0, 0, 0, 0], DZ = [0, 0, -1, 1, 0, 0], OPP = [1, 0, 3, 2, 5, 4];
const DIR: Record<string, number> = { down: 0, up: 1, north: 2, south: 3, west: 4, east: 5 };
/** player inventory slots of the equipment slots */
const EQUIPMENT: Record<string, number> = { feet: 36, legs: 37, chest: 38, head: 39, offhand: 40 };

/** a container as hoppers see it (Container, WorldlyContainer, CompoundContainer for the two halves of a double chest) */
interface Cont {
  size: number;
  get(i: number): ItemStack | null;
  /** Container.setItem */
  set(i: number, s: ItemStack | null): void;
  /** the slots a hopper may use through a face (null: no face, as when an item falls in) */
  slots(face: number | null): number[];
  canPlace(i: number, s: ItemStack): boolean;
  /** `into`: the container that wants the item */
  canTake(i: number, s: ItemStack, face: number, into: Cont): boolean;
  changed(): void;
  /** the hopper behind this view, if it is one */
  hopper: BlockEntity | null;
}

export class Transfer {
  private flat: number[][] = [];
  constructor(private game: Game) {}
  private get bes() { return this.game.survival.blockEntities; }
  private flatSlots(n: number): number[] { return (this.flat[n] ??= Array.from({ length: n }, (_, i) => i)); }

  /** ChestBlock.isChestBlockedAt: a block that conducts redstone sits on the lid, or a cat sits on it */
  chestBlocked(x: number, y: number, z: number): boolean { const g = this.game; return (g.info.flags[g.world.getState(x, y + 1, z)] & F.CONDUCTOR) !== 0 || g.mobs.catSittingOn(x, y, z); }
  /** ChestBlock.getMenuProvider: a blocked chest (either half of a double one) does not open */
  chestWontOpen(x: number, y: number, z: number): boolean { return this.containerAt(x, y, z, false) === null && this.containerAt(x, y, z, true) !== null; }
  /**
   * HopperBlockEntity.getContainerAt for blocks: the container of the block at a position, both halves of a double chest
   * as one (the right half first). `ignoreBlocked` false is what comparators use: a chest that cannot open reads as nothing.
   */
  containerAt(x: number, y: number, z: number, ignoreBlocked = true): Cont | null {
    const g = this.game, b = g.blocks, bes = this.bes, s = g.world.getState(x, y, z);
    if (b.name(s) === 'composter') return this.composterCont(x, y, z, s);
    const kind = bes.kindOf(s); if (!kind) return null;
    const name = b.name(s), first = bes.ensure(x, y, z); if (!first) return null;
    if (kind[0] === 'daylight' || kind[0] === 'gateway' || kind[0] === 'campfire') return null;
    if (kind[0] === 'chiseled_bookshelf') {
      // ChiseledBookShelfBlockEntity (ListBackedContainer): one book a slot, books only; a book comes out only into a container
      // with an empty slot or a stack it fits onto (canTakeItem)
      const items = g.survival.items;
      return {
        size: 6, get: (i) => first.items![i], set: (i, st) => bes.bookshelfSet(first, i, st), slots: () => this.flatSlots(6),
        canPlace: (i, st) => items.inTag(st.id, 'bookshelf_books') && !first.items![i],
        canTake: (_i, st, _face, into) => { for (let k = 0; k < into.size; k++) { const t = into.get(k); if (!t || (items.same(t, st) && t.count + st.count <= items.maxStack(t.id))) return true; } return false; },
        changed: () => bes.changed(first), hopper: null,
      };
    }
    if (kind[0] === 'jukebox') {
      // JukeboxBlockEntity (ContainerSingleItem): one disc; it comes out only for someone with an empty slot to take it
      return {
        size: 1, get: () => first.items![0], set: (_i, st) => bes.jukeboxSet(first, st), slots: () => this.flatSlots(1),
        canPlace: (_i, st) => !!bes.songOf(st) && !first.items![0],
        canTake: (_i, _st, _face, into) => { for (let k = 0; k < into.size; k++) if (!into.get(k)) return true; return false; },
        changed: () => bes.changed(first), hopper: null,
      };
    }
    // (block entities without slots, a banner's or a suspicious block's, are no containers)
    if (kind[1] === 0) return null;
    const parts: BlockEntity[] = [first];
    if (g.info.isA(name, 'ChestBlock')) {
      if (!ignoreBlocked && this.chestBlocked(x, y, z)) return null;
      const type = b.get(s, 'type');
      if (type && type !== 'single') {
        const f = ['north', 'east', 'south', 'west'].indexOf(b.get(s, 'facing')!), d = [[0, -1], [1, 0], [0, 1], [-1, 0]][(f + (type === 'left' ? 1 : 3)) & 3];
        const ox = x + d[0], oz = z + d[1], other = g.world.getState(ox, y, oz);
        if (b.name(other) === name && b.get(other, 'facing') === b.get(s, 'facing') && b.get(other, 'type') === (type === 'left' ? 'right' : 'left')) {
          if (!ignoreBlocked && this.chestBlocked(ox, y, oz)) return null;
          const ob = bes.ensure(ox, y, oz);
          if (ob) { if (type === 'right') parts.push(ob); else parts.unshift(ob); }
        }
      }
    }
    const per = kind[1], size = per * parts.length, furnace = kind[0] === 'furnace', brewing = kind[0] === 'brewing', items = g.survival.items;
    const cont: Cont = {
      size,
      get: (i) => parts[Math.floor(i / per)].items![i % per],
      set: (i, st) => {
        const e = parts[Math.floor(i / per)], old = e.items![i % per];
        e.items![i % per] = st;
        // AbstractFurnaceBlockEntity.setItem: another ingredient starts cooking from zero
        if (furnace && i === 0 && !(st && items.same(old, st))) bes.ingredientChanged(e);
      },
      // WorldlyContainer.getSlotsForFace: a furnace's result comes out below, its ingredient goes in on top and fuel at the
      // sides; a brewing stand takes its reagent on top, bottles and fuel at the sides, and gives up bottles below
      slots: (face) => (furnace && face !== null ? (face === DOWN ? [2, 1] : face === UP ? [0] : [1]) : brewing && face !== null ? (face === UP ? [3] : face === DOWN ? [0, 1, 2, 3] : [0, 1, 2, 4]) : this.flatSlots(size)),
      canPlace: (i, st) => {
        // BrewingStandBlockEntity.canPlaceItem: fuel, a reagent, or a bottle into an empty bottle slot
        if (brewing) return i === 4 ? bes.isBrewingFuel(st.id) : i === 3 ? bes.isReagent(st.id) : bes.isPotionInput(st.id) && !first.items![i];
        // ShulkerBoxBlockEntity.canPlaceItemThroughFace: no shulker box goes into one
        if (kind[0] === 'shulker_box') return !/shulker_box$/.test(st.id);
        // CrafterBlockEntity.canPlaceItem: not into a slot switched off, and evenly over the slots
        if (kind[0] === 'crafter') return g.crafters.canPlace(first, i, st);
        if (!furnace) return true;
        if (i === 2) return false;
        if (i === 1) return bes.isFuel(st.id) || (st.id === 'bucket' && first.items![1]?.id !== 'bucket');
        return true;
      },
      // (a brewing stand's reagent slot gives up only the glass bottle a dragon's breath leaves)
      canTake: (i, st, face) => (brewing ? i !== 3 || st.id === 'glass_bottle' : !(furnace && face === DOWN && i === 1) || st.id === 'water_bucket' || st.id === 'bucket'),
      changed: () => { for (const e of parts) bes.changed(e); },
      hopper: kind[0] === 'hopper' ? first : null,
    };
    return cont;
  }
  /**
   * ComposterBlock.getContainer (a WorldlyContainerHolder): below seven layers one compostable item at a time comes in from
   * above (InputContainer: it is composted at once, with the fill effects); full, the bone meal goes out below
   * (OutputContainer: the composter is emptied); with seven layers nothing (EmptyContainer)
   */
  private composterCont(x: number, y: number, z: number, s: number): Cont {
    const g = this.game, comp = g.composter, lv = +(g.blocks.get(s, 'level') ?? 0);
    let st: ItemStack | null = lv === 8 ? { id: 'bone_meal', count: 1 } : null, done = false;
    const base = { size: 1, get: () => st, set: (_i: number, v: ItemStack | null) => { st = v; }, hopper: null };
    if (lv === 8) return { ...base, slots: (face) => (face === DOWN ? [0] : []), canPlace: () => false, canTake: (_i, it, face) => !done && face === DOWN && it.id === 'bone_meal', changed: () => { if (!done && !st) { done = true; comp.empty(x, y, z, s, null); } } };
    if (lv < 7) return {
      ...base, slots: (face) => (face === UP ? [0] : []), canPlace: (_i, it) => !done && comp.layers(it.id, s) >= 0, canTake: () => false,
      changed: () => { if (done || !st) return; done = true; const ns = comp.insert(x, y, z, s, st.id); comp.fillEffects(x, y, z, ns !== s); st = null; },
    };
    return { ...base, slots: () => [], canPlace: () => false, canTake: () => false, changed: () => {} };
  }
  /** AbstractContainerMenu.getRedstoneSignalFromContainer: how full the container is, 0 to 15 */
  signal(_s: number, x: number, y: number, z: number): number {
    // ChiseledBookShelfBlock.getAnalogOutputSignal: the slot last put into or taken from, counted from one
    const e = this.bes.get(x, y, z); if (e?.type === 'chiseled_bookshelf') return (e.last ?? -1) + 1;
    const c = this.containerAt(x, y, z, false); if (!c) return 0;
    const items = this.game.survival.items; let pct = 0;
    for (let i = 0; i < c.size; i++) { const st = c.get(i); if (st) pct = Math.fround(pct + Math.fround(st.count / Math.min(99, items.maxStack(st.id)))); }
    pct = Math.fround(pct / c.size);
    return Math.floor(Math.fround(pct * 14)) + (pct > 0 ? 1 : 0);
  }

  // ---------------- HopperBlockEntity
  private empty(c: Cont): boolean { for (let i = 0; i < c.size; i++) if (c.get(i)) return false; return true; }
  /** tryMoveInItem: as much of `stack` as fits goes into one slot (stack.count shrinks) */
  private moveIn(from: Cont | null, to: Cont, stack: ItemStack, slot: number) {
    if (!to.canPlace(slot, stack)) return;
    const items = this.game.survival.items, cur = to.get(slot), wasEmpty = this.empty(to); let ok = false;
    if (!cur) { to.set(slot, items.copy(stack)); stack.count = 0; ok = true; }
    else if (cur.count <= items.maxStack(cur.id) && items.same(cur, stack)) { const n = Math.min(stack.count, items.maxStack(stack.id) - cur.count); stack.count -= n; cur.count += n; ok = n > 0; }
    if (!ok) return;
    // a hopper that was empty waits a full turn before it passes the item on, one tick less when it already had its turn this tick
    const h = to.hopper;
    if (wasEmpty && h && !((h.cooldown ?? -1) > 8)) h.cooldown = 8 - (from && from.hopper && (h.ticked ?? 0) >= (from.hopper.ticked ?? 0) ? 1 : 0);
    to.changed();
  }
  /** HopperBlockEntity.addItem: into the first slots that take it */
  addItem(from: Cont | null, to: Cont, stack: ItemStack, face: number | null) { for (const i of to.slots(face)) { if (stack.count <= 0) break; this.moveIn(from, to, stack, i); } }
  private full(c: Cont, face: number): boolean {
    const items = this.game.survival.items;
    for (const i of c.slots(face)) { const st = c.get(i); if (!st || st.count < items.maxStack(st.id)) return false; }
    return true;
  }
  private self(h: BlockEntity): Cont { return this.containerAt(h.x, h.y, h.z)!; }
  /** a cart or chest boat with items as a container (ContainerEntity): any slot from any side, and nobody is told when it changes */
  cartCont(c: { items?: (ItemStack | null)[] }): Cont {
    const list = c.items!;
    return { size: list.length, get: (i) => list[i], set: (i, st) => { list[i] = st; }, slots: () => this.flatSlots(list.length), canPlace: () => true, canTake: () => true, changed: () => {}, hopper: null };
  }
  /**
   * HopperBlockEntity.getContainerAt: the container block at a position, or else one of the carts and chest boats with items
   * whose box reaches into that block (getEntityContainer picks at random when there are several).
   */
  anyContainerAt(x: number, y: number, z: number): Cont | null {
    const c = this.containerAt(x, y, z); if (c) return c;
    const carts = this.game.carts, boats = this.game.boats;
    const found: { items?: (ItemStack | null)[] }[] = [];
    if (carts) for (const k of carts.carts.inBox(x, y, z, x + 1, y + 1, z + 1)) if (k.items) found.push(k);
    if (boats) for (const k of boats.boats.inBox(x, y, z, x + 1, y + 1, z + 1)) if (k.items) found.push(k);
    return found.length ? this.cartCont(found[Math.floor(Math.random() * found.length)]) : null;
  }
  /** ejectItems: one item into the container the spout points at */
  private eject(h: BlockEntity, state: number): boolean {
    const dir = DIR[this.game.blocks.get(state, 'facing')!], to = this.anyContainerAt(h.x + DX[dir], h.y + DY[dir], h.z + DZ[dir]);
    if (!to) return false;
    const face = OPP[dir], items = this.game.survival.items;
    if (this.full(to, face)) return false;
    const self = this.self(h);
    for (let i = 0; i < h.items!.length; i++) {
      const st = h.items![i]; if (!st) continue;
      const one = items.copy(st, 1);
      // (the game takes the item out before it tries, so a hopper that points at itself would see the gap; none can)
      this.addItem(self, to, one, face);
      if (one.count === 0) { if (--st.count <= 0) h.items![i] = null; to.changed(); return true; }
    }
    return false;
  }
  /** suckInItems: one item out of the container above, or dropped items lying in and over the bowl */
  private suck(h: BlockEntity): boolean { return this.suckInto(this.self(h), h.x + 0.5, h.y + 0.5, h.z + 0.5, true); }
  /**
   * HopperBlockEntity.suckInItems for anything that works as a hopper (Hopper.getLevelX/Y/Z: the middle of a hopper block,
   * half a block above the floor of a hopper cart). `aligned`: a block, which a full block on top closes; a cart is not.
   */
  private suckInto(self: Cont, lx: number, ly: number, lz: number, aligned: boolean): boolean {
    const g = this.game, items = g.survival.items, ax = Math.floor(lx), ay = Math.floor(ly + 1.0), az = Math.floor(lz);
    let from = this.containerAt(ax, ay, az);
    if (!from && (g.carts || g.boats)) {
      // getEntityContainer: a cart or chest boat with items around the point one block up
      const found: { items?: (ItemStack | null)[] }[] = [];
      if (g.carts) for (const k of g.carts.carts.inBox(lx - 0.5, ly + 0.5, lz - 0.5, lx + 0.5, ly + 1.5, lz + 0.5)) if (k.items && k.items !== (self as any).list) found.push(k);
      if (g.boats) for (const k of g.boats.boats.inBox(lx - 0.5, ly + 0.5, lz - 0.5, lx + 0.5, ly + 1.5, lz + 0.5)) if (k.items) found.push(k);
      if (found.length) from = this.cartCont(found[Math.floor(Math.random() * found.length)]);
    }
    if (from) {
      for (const i of from.slots(DOWN)) {
        const st = from.get(i); if (!st || !from.canTake(i, st, DOWN, self)) continue;
        const one = items.copy(st, 1);
        this.addItem(from, self, one, null);
        if (one.count === 0) { if (--st.count <= 0) from.set(i, null); from.changed(); return true; }
      }
      return false;
    }
    // a full block on top keeps items out, unless it is one of those that do not block hoppers (bee nests and hives)
    const above = g.world.getState(ax, ay, az);
    if (aligned && g.info.collision[above] === 1 && !this.tagged('does_not_block_hoppers', above)) return false;
    // Hopper.SUCK_AABB: the column from the rim of the bowl to the top of the block above
    return this.takeItems(self, lx - 0.5, ly - 0.5 + 11 / 16, lz - 0.5, lx + 0.5, ly - 0.5 + 2, lz + 0.5);
  }
  /** HopperBlockEntity.addItem(container, itemEntity) for the dropped items in a box: the first that fits (at least in part) is taken */
  private takeItems(self: Cont, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): boolean {
    const g = this.game, items = g.survival.items;
    for (const e of g.survival.entities.items) {
      if (e.dead || !(e.x - 0.125 < x1 && e.x + 0.125 > x0 && e.y < y1 && e.y + 0.25 > y0 && e.z - 0.125 < z1 && e.z + 0.125 > z0)) continue;
      const rest = items.copy(e.stack);
      this.addItem(null, self, rest, null);
      if (rest.count === 0) { e.dead = true; return true; }
      e.stack = rest;
    }
    return false;
  }
  /** MinecartHopper.suckInItems: as a hopper half a block up, and then the items that touch the cart */
  suckCart(c: Cart): boolean {
    const self = this.cartCont(c); (self as any).list = c.items;
    if (this.suckInto(self, c.x, c.y + 0.5, c.z, false)) return true;
    return this.takeItems(self, c.x - CART_HALF - 0.25, c.y, c.z - CART_HALF - 0.25, c.x + CART_HALF + 0.25, c.y + CART_HEIGHT, c.z + CART_HALF + 0.25);
  }
  /** AbstractContainerMenu.getRedstoneSignalFromContainer for a list of stacks */
  signalOf(list: (ItemStack | null)[]): number {
    const items = this.game.survival.items; let pct = 0;
    for (const st of list) if (st) pct = Math.fround(pct + Math.fround(st.count / Math.min(99, items.maxStack(st.id))));
    pct = Math.fround(pct / list.length);
    return Math.floor(Math.fround(pct * 14)) + (pct > 0 ? 1 : 0);
  }
  private tags = new Map<string, Set<string>>();
  private tagged(tag: string, state: number): boolean {
    let t = this.tags.get(tag);
    if (!t) { t = new Set((this.game.worldgen.blockTags['minecraft:' + tag] ?? []).map((n: string) => (n.startsWith('minecraft:') ? n.slice(10) : n))); this.tags.set(tag, t); }
    return t.has(this.game.blocks.name(state));
  }
  /** HopperBlockEntity.pushItemsTick, once per game tick for every hopper */
  tickHopper(h: BlockEntity) {
    const g = this.game, state = g.world.getState(h.x, h.y, h.z);
    if (!g.info.isA(g.blocks.name(state), 'HopperBlock')) return;
    h.cooldown = (h.cooldown ?? -1) - 1; h.ticked = g.sim.gameTime;
    if (h.cooldown > 0) return;
    h.cooldown = 0;
    // tryMoveItems: a locked hopper does nothing; pushing comes before pulling
    if (g.blocks.get(state, 'enabled') !== 'true') return;
    const items = g.survival.items; let changed = false;
    if (h.items!.some((s) => s)) changed = this.eject(h, state);
    if (!h.items!.every((s) => s && s.count === items.maxStack(s.id))) changed = this.suck(h) || changed;
    if (changed) { h.cooldown = 8; this.bes.changed(h); }
  }

  // ---------------- dispensers and droppers
  /** LevelEvent 1000 to 1002 and 2000: the click of the mechanism and the puff of smoke out of its mouth */
  private click(kind: number, x: number, y: number, z: number) {
    const s = this.game.sounds, at: [number, number, number] = [x + 0.5, y + 0.5, z + 0.5];
    if (kind === 1000) s.play('block.dispenser.dispense', 1, 1, at); else if (kind === 1001) s.play('block.dispenser.fail', 1, 1.2, at); else if (kind === 1004) s.play('entity.firework_rocket.shoot', 1, 1.2, at);
    // (level event 1051: a wind charge thrown; 1018: a fireball shot)
    else if (kind === 1051) s.play('entity.wind_charge.throw', 0.5, 0.4 / (Math.random() * 0.4 + 0.8), at);
    else if (kind === 1018) s.play('entity.blaze.shoot', 2, (Math.random() - Math.random()) * 0.2 + 1, at);
    else s.play('block.dispenser.launch', 1, 1.2, at);
  }
  private smoke(x: number, y: number, z: number, dir: number, kind = 'smoke') {
    const fx = this.game.effects, R = Math.random, dx = DX[dir], dy = DY[dir], dz = DZ[dir], gauss = () => (R() + R() + R() + R() - 2) * 0.866;
    for (let i = 0; i < 10; i++) {
      const pow = R() * 0.2 + 0.01;
      fx.spawn(kind, x + dx * 0.6 + 0.5 + dx * 0.01 + (R() - 0.5) * dz * 0.5, y + dy * 0.6 + 0.5 + dy * 0.01 + (R() - 0.5) * dy * 0.5, z + dz * 0.6 + 0.5 + dz * 0.01 + (R() - 0.5) * dx * 0.5,
        dx * pow + gauss() * 0.01, dy * pow + gauss() * 0.01, dz * pow + gauss() * 0.01);
    }
  }
  /** DefaultDispenseItemBehavior.spawnItem for a crafter's result (the whole stack) */
  spawnItem(x: number, y: number, z: number, dir: number, stack: ItemStack) { this.spit(x, y, z, dir, stack); }
  /** LevelEventHandler.shootParticles (level events 2000 and 2010): a puff out of a face */
  shoot(x: number, y: number, z: number, dir: number, kind: string) { this.smoke(x, y, z, dir, kind); }
  /** DefaultDispenseItemBehavior.spawnItem: one item thrown out of the mouth; it can be picked up at once */
  private spit(x: number, y: number, z: number, dir: number, stack: ItemStack) {
    const g = this.game, r = g.sim.random, tri = (mode: number, dev: number) => mode + dev * (r.nextDouble() - r.nextDouble());
    const px = x + 0.5 + 0.7 * DX[dir], py = y + 0.5 + 0.7 * DY[dir] - (dir < 2 ? 0.125 : 0.15625), pz = z + 0.5 + 0.7 * DZ[dir];
    const pow = r.nextDouble() * 0.1 + 0.2, dev = 0.0172275 * 6;
    g.survival.entities.spawn(px, py, pz, stack, tri(DX[dir] * pow, dev), tri(0.2, dev), tri(DZ[dir] * pow, dev), 0);
  }
  /** the dispenser's own insertItem, for what a used item leaves behind (an empty bucket) */
  private insert(be: BlockEntity, stack: ItemStack) {
    const items = this.game.survival.items, max = items.maxStack(stack.id);
    for (let i = 0; i < be.items!.length && stack.count > 0; i++) {
      const t = be.items![i];
      if (!t) { be.items![i] = items.copy(stack); stack.count = 0; }
      else if (items.same(t, stack)) { const n = Math.min(stack.count, max - t.count); if (n > 0) { t.count += n; stack.count -= n; } }
    }
  }
  /**
   * DispenserBlock.dispenseFrom and DropperBlock.dispenseFrom: a slot is picked at random among the filled ones; a dropper
   * hands one item to the container in front of it or throws it out, a dispenser does what the item calls for.
   */
  dispense(s: number, x: number, y: number, z: number) {
    const g = this.game, b = g.blocks, bes = this.bes, be = bes.ensure(x, y, z); if (!be) return;
    const dir = DIR[b.get(s, 'facing')!], list = be.items!, r = g.sim.random, items = g.survival.items;
    let slot = -1, odds = 1;
    for (let i = 0; i < list.length; i++) if (list[i] && r.nextIntB(odds++) === 0) slot = i;
    // (an empty dispenser only clicks: GameEvent.BLOCK_ACTIVATE)
    if (slot < 0) { this.click(1001, x, y, z); if (b.name(s) !== 'dropper') g.vibes.atBlock('block_activate', x, y, z, null, s); return; }
    const stack = list[slot]!, fx = x + DX[dir], fy = y + DY[dir], fz = z + DZ[dir];
    /** DefaultDispenseItemBehavior: throw one out, click, smoke */
    const throwOut = () => { this.spit(x, y, z, dir, items.copy(stack, 1)); stack.count--; this.click(1000, x, y, z); this.smoke(x, y, z, dir); };
    /** consumeWithRemainder: one is used up; what it leaves takes the slot, or goes into the dispenser, or is thrown out */
    let replace: ItemStack | null = null;
    const leave = (id: string, potion?: string) => {
      const rest: ItemStack = { id, count: 1 }; if (potion) rest.potion = potion;
      if (--stack.count <= 0) { replace = rest; return; }
      this.insert(be, rest);
      if (rest.count > 0) { this.spit(x, y, z, dir, rest); this.click(1000, x, y, z); this.smoke(x, y, z, dir); }
    };
    if (b.name(s) === 'dropper') {
      const into = this.anyContainerAt(fx, fy, fz);
      if (!into) throwOut();
      else { const one = items.copy(stack, 1); this.addItem(this.containerAt(x, y, z), into, one, OPP[dir]); if (one.count === 0) stack.count--; }
    } else {
      const done = this.behave(stack, x, y, z, dir, leave);
      if (done === null) throwOut();
      else { this.click(done ? (done === 2 ? 1002 : done === 4 ? 1004 : done === 5 ? 1051 : done === 6 ? 1018 : 1000) : 1001, x, y, z); this.smoke(x, y, z, dir); }
    }
    list[slot] = replace ?? (stack.count > 0 ? stack : null);
    bes.changed(be);
  }
  /** SulfurCubeBlockDispenseItemBehavior.dispenseBlock: the first sulfur cube in the block in front that takes the block in */
  private feedCube(stack: ItemStack, x: number, y: number, z: number): boolean {
    for (const m of this.game.mobs.list) {
      if (!(m instanceof SulfurCube) || m.removed) continue;
      const b = m.box(); if (!(b[0] < x + 1 && b[3] > x && b[1] < y + 1 && b[4] > y && b[2] < z + 1 && b[5] > z)) continue;
      if (m.equipItem(stack)) { stack.count--; return true; }
    }
    return false;
  }
  /**
   * The dispense behaviours (DispenseItemBehavior.bootStrap) for the things this world has. Returns null when the item is
   * simply thrown out, otherwise 1 (it worked), 2 (it worked and something was launched), 4 (a rocket went off) or 0 (it
   * failed, the dry click).
   */
  private behave(stack: ItemStack, x: number, y: number, z: number, dir: number, leave: (id: string, potion?: string) => void): number | null {
    const g = this.game, sv = g.survival, b = g.blocks, id = stack.id, tx = x + DX[dir], ty = y + DY[dir], tz = z + DZ[dir];
    const target = g.world.getState(tx, ty, tz), hit = (bx: number[]) => bx[0] < tx + 1 && bx[3] > tx && bx[1] < ty + 1 && bx[4] > ty && bx[2] < tz + 1 && bx[5] > tz;
    /** ItemStack.hurtAndBreak: the tool wears (less with unbreaking), and is gone when it is worn out */
    const wear = (n = 1) => {
      if (!sv.items.damageable(stack)) return;
      // (the bare simulation of the tests has no enchantments)
      if (sv.ench) n = Math.trunc(sv.ench.modify(stack, 'item_damage', n, { tool: stack }, sv.erand)); if (n <= 0) return;
      stack.damage = (stack.damage ?? 0) + n; if (stack.damage >= sv.items.maxDamage(id)) stack.count = 0;
    };
    // BoatDispenseItemBehavior: a boat on the water in front, else the item is thrown out
    if (g.boats && boatKind(id)) return g.boats.dispense(stack, x, y, z, DX[dir], DY[dir], DZ[dir]);
    // MinecartDispenseItemBehavior: a cart goes onto the rail in front (or the one a block lower), else the item is thrown out
    if (g.carts && (CART_TYPES as string[]).includes(id)) {
      const R = g.sim.rails, slope = (st: number) => R.shape[st] >= 2 && R.shape[st] <= 5;
      let off: number;
      if (R.shape[target] >= 0) off = slope(target) ? 0.6 : 0.1;
      else {
        const below = g.world.getState(tx, ty - 1, tz);
        if (!(g.info.flags[target] & F.AIR) || R.shape[below] < 0) return null;
        off = dir !== 0 && slope(below) ? -0.4 : -0.9;
      }
      // (AbstractMinecart.createMinecart: on its rails at once with the experimental movement)
      const cart = g.carts.carts.add(id as CartType, x + 0.5 + DX[dir] * 1.125, Math.floor(y + 0.5) + DY[dir] + off, z + 0.5 + DZ[dir] * 1.125);
      g.carts.carts.placed(cart);
      g.world.markUnsaved(tx, tz);
      stack.count--; return 1;
    }
    // ProjectileDispenseBehavior: arrows leave 0.7 from the middle and a tenth up, at speed 1.1 with a spread of 6
    if (id === 'arrow' || id === 'spectral_arrow' || id === 'tipped_arrow') {
      g.projectiles.dispenseArrow(x + 0.5 + 0.7 * DX[dir], y + 0.5 + 0.7 * DY[dir] + 0.1, z + 0.5 + 0.7 * DZ[dir], DX[dir], DY[dir], DZ[dir], id);
      stack.count--; return 2;
    }
    // ProjectileDispenseBehavior for snowballs and eggs (speed 1.1, spread 6) and bottles (1.375, 3), from 0.7 out of the middle
    if (id === 'snowball' || id === 'egg' || id === 'blue_egg' || id === 'brown_egg' || id === 'splash_potion' || id === 'lingering_potion' || id === 'experience_bottle') {
      const bottle = !id.endsWith('egg') && id !== 'snowball';
      g.projectiles.dispenseThrown(stack, x + 0.5 + 0.7 * DX[dir], y + 0.5 + 0.7 * DY[dir], z + 0.5 + 0.7 * DZ[dir], DX[dir], DY[dir], DZ[dir], bottle ? 1.1 * 1.25 : 1.1, bottle ? 3 : 6);
      stack.count--; return 2;
    }
    // ProjectileDispenseBehavior for wind charges (WindChargeItem.createDispenseConfig): a block out of the middle, with level
    // event 1051 for its sound
    if (id === 'wind_charge') {
      g.projectiles.dispenseWindCharge(x + 0.5 + DX[dir], y + 0.5 + DY[dir], z + 0.5 + DZ[dir], DX[dir], DY[dir], DZ[dir]);
      stack.count--; return 5;
    }
    // ProjectileDispenseBehavior for fire charges (FireChargeItem): a small fireball a block out of the middle, shot along the
    // facing at a block a tick and a little off (Projectile.shoot, spread 6.67), with the blaze's sound (level event 1018)
    if (id === 'fire_charge') {
      const r = g.sim.random, tri = (m: number, w: number) => m + w * (r.nextDouble() - r.nextDouble()), u = 0.0172275 * Math.fround(6.6666665);
      const b = g.projectiles.shootFireball(null, x + 0.5 + DX[dir], y + 0.5 + DY[dir], z + 0.5 + DZ[dir], tri(DX[dir], 0.11485), tri(DY[dir], 0.11485), tri(DZ[dir], 0.11485), true);
      b.vx = DX[dir] + tri(0, u); b.vy = DY[dir] + tri(0, u); b.vz = DZ[dir] + tri(0, u); b.leftOwner = true;
      stack.count--; return 6;
    }
    // ProjectileDispenseBehavior for rockets (FireworkRocketItem.createDispenseConfig): from just outside the face, shot at an
    // angle at half speed, with the rocket's own launch sound (level event 1004)
    if (id === 'firework_rocket') {
      g.projectiles.dispenseRocket(stack, x + 0.5 + DX[dir] * Math.fround(0.50001), y + 0.5 + DY[dir] * Math.fround(0.50001), z + 0.5 + DZ[dir] * Math.fround(0.50001), DX[dir], DY[dir], DZ[dir]);
      stack.count--; return 4;
    }
    // a glass bottle fills from the water in front; else it is thrown out all the same, but with the click of a failure
    // (OptionalDispenseItemBehavior falling back on DefaultDispenseItemBehavior.execute)
    // (a hive full of honey in front first: its honey is bottled and its bees come out)
    if (id === 'glass_bottle') {
      if (g.beehives.dispenserBottle(tx, ty, tz, target)) { g.vibes.atBlock('fluid_pickup', x, y, z); leave('honey_bottle'); return 1; }
      if ((g.info.fluid[target] & 3) !== 1) { this.spit(x, y, z, dir, sv.items.copy(stack, 1)); stack.count--; return 0; }
      g.vibes.atBlock('fluid_pickup', x, y, z); leave('potion', 'water'); return 1;
    }
    // a water bottle turns the dirt in front to mud, splashing over the dispenser (any other potion is thrown out)
    if (id === 'potion' && stack.potion === 'water' && (g.worldgen.blockTags['minecraft:convertible_to_mud'] ?? []).includes('minecraft:' + b.name(target))) {
      const gs = () => { let u = 0, v = 0; while (u === 0) u = Math.random(); while (v === 0) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
      for (let i = 0; i < 5; i++) g.effects.spawn('splash', x + Math.random(), y + 1, z + Math.random(), gs(), gs(), gs());
      g.sounds.play('item.bottle.empty', 1, 1, [x + 0.5, y + 0.5, z + 0.5]);
      g.vibes.atBlock('fluid_place', x, y, z);
      g.sim.setBlock(tx, ty, tz, b.id('mud'), 3);
      leave('glass_bottle'); return 1;
    }
    if (id === 'tnt') {
      // (a sulfur cube in front swallows it instead: SulfurCubeBlockDispenseItemBehavior.dispenseBlock)
      if (g.rules.tntExplodes && this.feedCube(stack, tx, ty, tz)) return 1;
      if (!g.projectiles.prime(tx, ty, tz, null)) return 0;
      g.vibes.atBlock('entity_place', tx, ty, tz);
      stack.count--; return 1;
    }
    if (id === 'water_bucket' || id === 'lava_bucket' || FISH_BUCKETS[id]) {
      if (!g.itemUse.pourAt(id === 'lava_bucket' ? 2 : 1, tx, ty, tz)) return null;
      // MobBucketItem.checkExtraContent: the fish swims out into the water
      if (FISH_BUCKETS[id]) g.itemUse.releaseFish(stack, tx, ty, tz);
      leave('bucket'); return 1;
    }
    // MobBucketItem.emptyContents with no fluid: the sulfur cube comes out in front, with the bucket's sound
    if (id === 'sulfur_cube_bucket') {
      g.sounds.play('item.bucket.empty_sulfur_cube', 1, 1, [tx + 0.5, ty + 0.5, tz + 0.5]);
      g.itemUse.releaseCube(stack, tx, ty, tz);
      leave('bucket'); return 1;
    }
    if (id === 'powder_snow_bucket') {
      // SolidBucketItem.emptyContents: powder snow into an empty block in front (else the bucket drops out)
      if (!(g.info.flags[target] & F.AIR) || ty < g.world.minY || ty > g.sim.maxY) return null;
      g.sim.setBlock(tx, ty, tz, b.id('powder_snow'), 3);
      g.vibes.atBlock('fluid_place', tx, ty, tz);
      g.sounds.play('item.bucket.empty_powder_snow', 1, 1, [tx + 0.5, ty + 0.5, tz + 0.5]);
      leave('bucket'); return 1;
    }
    if (id === 'bucket') {
      const got = g.itemUse.scoopAt(tx, ty, tz); if (!got) return null;
      leave(got); return 1;
    }
    if (id === 'flint_and_steel') {
      // the flint and steel behaviour of DispenseItemBehavior.bootStrap: fire in front where it can burn, else campfires and
      // candles are lit and TNT goes off; with nothing to light the dispenser only clicks
      const tn = b.name(target), unlit = b.hasProp(target, 'lit') && b.get(target, 'lit') === 'false' && b.get(target, 'waterlogged') !== 'true';
      if (g.sim.fire.canBePlacedAt(tx, ty, tz)) { g.sim.fire.place(tx, ty, tz); g.vibes.atBlock('block_place', tx, ty, tz); }
      else if (unlit && (g.info.isA(tn, 'CampfireBlock') || g.info.isA(tn, 'AbstractCandleBlock'))) { g.sim.setBlock(tx, ty, tz, b.with(target, 'lit', 'true'), 3); g.vibes.atBlock('block_change', tx, ty, tz); }
      else if (tn === 'tnt') { if (!g.projectiles.prime(tx, ty, tz, null)) return 0; g.sim.removeBlock(tx, ty, tz); }
      else return 0;
      wear(); return 1;
    }
    if (id === 'bone_meal') {
      if (!g.bonemeal.dispense(tx, ty, tz)) return 0;
      stack.count--; return 1;
    }
    // the glowstone behaviour: a respawn anchor in front is charged (a full one only clicks); otherwise it is thrown out
    if (id === 'glowstone' && b.name(target) === 'respawn_anchor') {
      const ch = +(b.get(target, 'charges') ?? 0); if (ch >= 4) return 0;
      const ns = b.with(target, 'charges', String(ch + 1));
      g.sim.setBlock(tx, ty, tz, ns, 3); g.vibes.atBlock('block_change', tx, ty, tz, null, ns);
      g.sounds.play('block.respawn_anchor.charge', 1, 1, [tx + 0.5, ty + 0.5, tz + 0.5]);
      stack.count--; return 1;
    }
    // ShearsDispenseItemBehavior: a hive full of honey in front, else leads to cut there, else a mob ready for shearing
    // (GameEvent.SHEAR where the shears reach)
    if (id === 'shears') {
      if (g.beehives.dispenserShear(tx, ty, tz, target)) { g.vibes.atBlock('shear', tx, ty, tz); wear(); return 1; }
      if (g.mobs.cutLeashesIn([tx, ty, tz, tx + 1, ty + 1, tz + 1])) { wear(); return 1; }
      for (const m of g.mobs.list) if (!m.removed && m.alive && hit(m.box()) && g.mobs.shear(m)) { g.vibes.atBlock('shear', tx, ty, tz); wear(); return 1; }
      return 0;
    }
    // the armour stand's behaviour: a stand in front (EntityType.spawn: no room needed), turned the way the dispenser faces
    // (Direction.toYRot: up and down as east), with the name and data the item carries
    if (id === 'armor_stand') {
      const yRot = [270, 270, 180, 0, 90, 270][dir], m = g.mobs.spawn('armor_stand', tx + 0.5, ty, tz + 0.5, false, yRot);
      if (m) {
        m.yRot = m.yRotO = m.yBodyRot = m.yBodyRotO = m.yHeadRot = m.yHeadRotO = yRot;
        if (stack.name !== undefined) m.data.customName = stack.name;
        m.data.persistent = true; stack.count--;
      }
      return 1;
    }
    // the chest's behaviour: a chest onto a tame donkey, mule or llama in front that has none; else it is thrown out
    // (AbstractChestedHorse.getSlot(499): the chest slot of a tame one takes it)
    if (id === 'chest') {
      for (const m of g.mobs.list) {
        if (!(m instanceof Horse) || m.removed || !m.alive || !hit(m.box()) || !m.chested || m.hasChest || !m.tamed) continue;
        // (set through the slot: no chest sound, only the dispenser's click)
        m.data.chest = true; m.data.items = new Array(m.columns * 3).fill(null); stack.count--; return 1;
      }
      return null;
    }
    // ShulkerBoxDispenseBehavior: the box goes down in front with what the item carries, facing the way the dispenser does
    // (up when the spot has something under it: DirectionalPlaceContext's clicked face); where it cannot go, nothing happens
    if (/(^|_)shulker_box$/.test(id) && b.has(id)) {
      const face = g.info.flags[g.world.getState(tx, ty - 1, tz)] & F.AIR ? dir : UP;
      if (!g.placement.canBeReplaced(target, id, { face, hitY: 0.5, sneaking: false }, true)) return 0;
      const state = b.with(b.id(id), 'facing', ['down', 'up', 'north', 'south', 'west', 'east'][face]);
      // (Level.isUnobstructed: no one in the way of a closed box)
      if ((g.mode === 'play' && !sv.spectator && hit(g.player.box())) || g.mobs.list.some((m) => m.alive && !m.removed && hit(m.box()))) return 0;
      g.sim.setBlock(tx, ty, tz, state, 11);
      const be = sv.blockEntities.ensure(tx, ty, tz);
      if (be) {
        if (stack.container && be.items) stack.container.forEach((it, i) => { if (i < be.items!.length) be.items![i] = it ? sv.items.copy(it) : null; });
        if (stack.name !== undefined) be.customName = stack.name;
        sv.blockEntities.changed(be);
      }
      g.sounds.play('block.shulker_box.place', 1, 0.8, [tx + 0.5, ty + 0.5, tz + 0.5]);
      g.vibes.atBlock('block_place', tx, ty, tz, null, state);
      stack.count--; return 1;
    }
    // the brush's behaviour: a scute off a grown armadillo in front (the brush wears by 16); nothing happens else
    if (id === 'brush') {
      for (const m of g.mobs.list) if (m instanceof Armadillo && !m.removed && m.alive && hit(m.box()) && m.brushOffScute()) { wear(16); return 1; }
      return 0;
    }
    // the honeycomb's behaviour: the copper in front takes its waxed form (level event 3003, the wax sound); else it is thrown out
    if (id === 'honeycomb') {
      const name = b.name(target), to = 'waxed_' + name;
      if (name.startsWith('waxed_') || !b.has(to)) return null;
      g.sim.setBlock(tx, ty, tz, b.withPropertiesOf(b.id(to), target), 3);
      g.signs.waxParticles(tx, ty, tz); g.sounds.play('item.honeycomb.wax_on', 1, 1, [tx + 0.5, ty + 0.5, tz + 0.5]);
      stack.count--; return 1;
    }
    // SpawnEggItemBehavior
    const egg = g.itemUse.eggType(stack);
    if (egg) { if (g.mobs.spawnFromEgg(egg, tx, ty, tz, dir !== UP, false)) { stack.count--; g.vibes.atBlock('entity_place', x, y, z); } return 1; }
    // EquipmentDispenseItemBehavior: armour and shields go onto the player standing in front, if that slot is free
    const eq = g.itemData.get(id, 'equippable');
    // SulfurCubeBlockDispenseItemBehavior (DispenserBlock.getDefaultDispenseMethod): a swallowable block without a behaviour of
    // its own goes into a sulfur cube in front, or is thrown out
    if (!eq && id !== 'glowstone' && id !== 'carved_pumpkin' && sv.items.inTag(id, 'sulfur_cube_swallowable')) return this.feedCube(stack, tx, ty, tz) ? 1 : null;
    const equip = (): boolean => {
      if (!eq || eq.dispensable === false) return false;
      if (EQUIPMENT[eq.slot] !== undefined && g.mode === 'play' && !sv.dead && !sv.spectator && hit(g.player.box()) && !sv.inv.items[EQUIPMENT[eq.slot]]) {
        sv.inv.items[EQUIPMENT[eq.slot]] = sv.items.copy(stack, 1); stack.count--;
        if (eq.equip_sound) g.sounds.play(String(eq.equip_sound).replace('minecraft:', ''), 1, 1, [g.player.x, g.player.y, g.player.z]);
        return true;
      }
      for (const m of g.mobs.list) if (!m.removed && m.alive && hit(m.box()) && this.equipMob(m, stack, eq)) return true;
      return false;
    };
    // the wither skeleton skull's behaviour: in front of a wither's T of soul sand it is set in place (turned the way the
    // dispenser faces) and may finish the wither; else it is put on, or nothing happens
    if (id === 'wither_skeleton_skull') {
      if (g.info.flags[target] & F.AIR && ty >= g.world.minY + 2 && g.mobs.witherBase(tx, ty, tz)) {
        const seg = dir === 2 ? 8 : dir === 3 ? 0 : dir === 4 ? 4 : dir === 5 ? 12 : 12;
        g.sim.setBlock(tx, ty, tz, b.id('wither_skeleton_skull', { rotation: String(seg) }), 3);
        g.vibes.atBlock('block_place', tx, ty, tz);
        g.mobs.witherSkullPlaced(tx, ty, tz); stack.count--; return 1;
      }
      return eq && equip() ? 1 : 0;
    }
    // the carved pumpkin's behaviour: on the body of a golem in front it is set in place and the golem comes alive; else it is
    // put on, or nothing happens
    if (id === 'carved_pumpkin') {
      if (g.info.flags[target] & F.AIR && g.mobs.pumpkinPlaced(tx, ty, tz, false)) {
        g.sim.setBlock(tx, ty, tz, b.id('carved_pumpkin'), 3); g.vibes.atBlock('block_place', tx, ty, tz);
        stack.count--; return 1;
      }
      return eq && equip() ? 1 : 0;
    }
    if (eq && eq.dispensable !== false) return equip() ? 1 : null;
    return null;
  }
  /**
   * EquipmentDispenseItemBehavior.dispenseEquipment on a mob in front: LivingEntity.canEquipWithDispenser (the item may go
   * on its kind, the slot is one it uses and is empty, canDispenserEquipIntoSlot) and one goes on, as a guaranteed drop, the
   * mob kept for good. Armour stands take armour and (with arms) hands; mobs that pick up loot anything; tame horses,
   * donkeys, mules, llamas and camels a saddle or body armour; pigs and striders a saddle; tame nautiluses a saddle or armour;
   * happy ghasts a harness; dolphins, foxes and pandas that pick up loot something in the mouth; allays nothing
   */
  private equipMob(m: Mob, stack: ItemStack, eq: { slot?: unknown; allowed_entities?: unknown; equip_sound?: unknown }): boolean {
    const g = this.game, sv = g.survival, slot = String(eq.slot), t = m.def.type, loot = !!m.data.pickUpLoot;
    const allowed = eq.allowed_entities as string | string[] | undefined;
    const kindOk = allowed === undefined || [allowed].flat().some((a) => (a.startsWith('#') ? !!m.def.tags?.has(a.slice(1).replace('minecraft:', '')) : a.replace('minecraft:', '') === t));
    if (!kindOk) return false;
    const sound = (s?: string) => m.playSound(s ?? String(eq.equip_sound ?? 'item.armor.equip_generic').replace('minecraft:', ''), 1, 1);
    if (m instanceof ArmorStand) {
      if (slot === 'body' || slot === 'saddle' || m.disabled(slot as 'head') || m.slotItem(slot as 'head')) return false;
      m.setSlotItem(slot as 'head', sv.items.copy(stack, 1)); stack.count--; return true;
    }
    if (m instanceof HappyGhast) { if (slot !== 'body' || !m.canHarness(stack.id)) return false; m.putHarness(stack); stack.count--; return true; }
    if (m instanceof Horse && (slot === 'saddle' || slot === 'body')) {
      const i = slot === 'saddle' ? 0 : 1;
      if (!m.canEquip(stack.id, slot) || m.equip[i] || !(m.tamed || loot)) return false;
      m.equip[i] = sv.items.copy(stack, 1); m.data.persistent = true; sound(m.equipSound(stack.id)); stack.count--; return true;
    }
    if (m instanceof SteerableMob && slot === 'saddle') { if (!m.canSaddle()) return false; m.putSaddle(stack); stack.count--; return true; }
    if (m instanceof AbstractNautilus && (slot === 'saddle' || slot === 'body')) {
      const i = slot === 'saddle' ? 0 : 1;
      if (!m.canWear() || !m.canEquip(stack.id, slot) || m.equip[i]) return false;
      m.equip[i] = sv.items.copy(stack, 1); m.data.persistent = true; sound(m.equipSound(i as 0 | 1, stack.id)); stack.count--; return true;
    }
    // Mob.canDispenserEquipIntoSlot: only one that picks up loot (into the mouth alone for dolphins, foxes and pandas; never an allay)
    if (!loot || t === 'allay' || ((t === 'dolphin' || t === 'fox' || t === 'panda') && slot !== 'mainhand')) return false;
    const GEAR = ['head', 'chest', 'legs', 'feet', 'mainhand', 'offhand'], gi = GEAR.indexOf(slot);
    const acc = mobEquipment(g, m, slot); if (!acc || acc.get()) return false;
    acc.set(sv.items.copy(stack, 1));
    if (gi >= 0) ((m.data.gearDrop ??= [false, false, false, false, false, false]) as boolean[])[gi] = true;
    m.data.persistent = true; sound(); m.world.gameEvent?.('equip', m.x, m.y, m.z, m); stack.count--;
    return true;
  }
}
