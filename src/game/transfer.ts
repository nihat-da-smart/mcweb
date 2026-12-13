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
import { sampleFloat } from '../gen/providers';

const DOWN = 0, UP = 1;
const DX = [0, 0, 0, 0, -1, 1], DY = [-1, 1, 0, 0, 0, 0], DZ = [0, 0, -1, 1, 0, 0], OPP = [1, 0, 3, 2, 5, 4];
const DIR: Record<string, number> = { down: 0, up: 1, north: 2, south: 3, west: 4, east: 5 };
/** DispenseBehavior.DispenseResult: Failure (the next behaviour is tried), StoppingFailure, or Success with the stack it leaves */
const FAIL = 0, STOP = 1;
type DResult = typeof FAIL | typeof STOP | { rest: ItemStack | null };
/** BlockSource: the dispenser's block entity, where it is and the way it faces */
interface DSource { be: BlockEntity; x: number; y: number; z: number; dir: number }
const short = (id: string) => id.replace(/^minecraft:/, '');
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
  /** LevelEvent 1000 and 1001: the click of the mechanism (26.4: a launch plays the behaviour's own sound instead) */
  private click(kind: 1000 | 1001, x: number, y: number, z: number) {
    const at: [number, number, number] = [x + 0.5, y + 0.5, z + 0.5];
    if (kind === 1000) this.game.sounds.play('block.dispenser.dispense', 1, 1, at); else this.game.sounds.play('block.dispenser.fail', 1, 1.2, at);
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
   * DispenserBlock.dispenseFrom (26.4, for droppers too): a slot is picked at random among the filled ones and its item goes
   * through the dispense behaviours its dispense_behavior component names (a dropper's own list: into the container in front,
   * else out); an empty one only clicks
   */
  dispense(s: number, x: number, y: number, z: number) {
    const g = this.game, b = g.blocks, bes = this.bes, be = bes.ensure(x, y, z); if (!be) return;
    const dir = DIR[b.get(s, 'facing')!], list = be.items!, r = g.sim.random;
    let slot = -1, odds = 1;
    for (let i = 0; i < list.length; i++) if (list[i] && r.nextIntB(odds++) === 0) slot = i;
    // (an empty one only clicks: GameEvent.BLOCK_ACTIVATE)
    if (slot < 0) { this.click(1001, x, y, z); g.vibes.atBlock('block_activate', x, y, z, null, s); return; }
    const stack = list[slot]!, reg = g.survival.gameData.dispenseBehaviors ?? {};
    const key = b.name(s) === 'dropper' ? 'dropper' : short(String(g.itemData.get(stack.id, 'dispense_behavior') ?? 'default'));
    const rest = this.runBehaviors(reg[key] ?? [], { be, x, y, z, dir }, stack);
    list[slot] = rest && rest.count > 0 ? rest : null;
    bes.changed(be);
  }
  /**
   * DispenseBehavior.dispense: the behaviours are tried in turn; the first that succeeds or stops decides (its animation, then
   * its sound of success or failure), and the stack it leaves takes the slot; when none does, the click of a failure and smoke
   */
  private runBehaviors(behaviors: { type: string; [k: string]: unknown }[], src: DSource, stack: ItemStack): ItemStack | null {
    for (const bh of behaviors) {
      const type = short(String(bh.type)), res = this.execute(type, bh, src, stack);
      if (res === FAIL) continue;
      if (type !== 'insert_into_container') this.smoke(src.x, src.y, src.z, src.dir);
      if (res === STOP) { if (type !== 'insert_into_container') this.click(1001, src.x, src.y, src.z); return stack; }
      this.successSound(type, bh, src);
      return res.rest;
    }
    this.click(1001, src.x, src.y, src.z); this.smoke(src.x, src.y, src.z, src.dir);
    return stack;
  }
  /** DispenseBehavior.playSuccessSound: the click of most, the launch (or the item's own sound) of a shot, a bottle filling, a flint and steel's strike */
  private successSound(type: string, bh: Record<string, unknown>, src: DSource) {
    const g = this.game, { x, y, z, dir } = src, face: [number, number, number] = [x + 0.5 + DX[dir] * 0.5, y + 0.5 + DY[dir] * 0.5, z + 0.5 + DZ[dir] * 0.5];
    if (type === 'shoot_projectile') {
      // (DispenseSound: the dispenser's launch at 1.2 unless the behaviour gives its own, from the face of the dispenser)
      const snd = bh.sound as { sound?: unknown; volume?: unknown; pitch?: unknown } | undefined, r = g.sim.random;
      if (!snd) { g.sounds.play('block.dispenser.launch', 1, 1.2, face, 'block'); return; }
      const ev = typeof snd.sound === 'string' ? snd.sound : (snd.sound as { sound_id?: string } | undefined)?.sound_id;
      g.sounds.play(short(String(ev ?? '')), sampleFloat(snd.volume ?? 1, r), sampleFloat(snd.pitch ?? 1, r), face, 'block');
    } else if (type === 'fill_bottle') g.sounds.play('item.bottle.fill', 1, 1, face, 'block');
    // FlintAndSteelItem.playSound at the block in front
    else if (type === 'ignite') g.sounds.play('item.flintandsteel.use', 1, Math.fround(g.sim.random.nextFloat()) * 0.4 + 0.8, [x + DX[dir] + 0.5, y + DY[dir] + 0.5, z + DZ[dir] + 0.5], 'block');
    else if (type !== 'insert_into_container') this.click(1000, x, y, z);
  }
  /**
   * DispenseBehavior.consumeWithRemainder: one is used up; what it leaves takes the slot when nothing is left, else goes into
   * the dispenser, or is thrown out (with the click and the smoke)
   */
  private consumeWithRemainder(src: DSource, stack: ItemStack, rest: ItemStack): DResult {
    if (--stack.count <= 0) return { rest };
    this.insert(src.be, rest);
    if (rest.count > 0) { this.spit(src.x, src.y, src.z, src.dir, rest); this.click(1000, src.x, src.y, src.z); this.smoke(src.x, src.y, src.z, src.dir); }
    return { rest: stack };
  }
  /** DispenserBlock.getDispensePosition: the middle of the dispenser moved along its facing (and by an offset) */
  private dispensePos(src: DSource, scale = 0.7, off: number[] = [0, 0, 0]): [number, number, number] {
    const { x, y, z, dir } = src; return [x + 0.5 + (scale * DX[dir] + off[0]), y + 0.5 + (scale * DY[dir] + off[1]), z + 0.5 + (scale * DZ[dir] + off[2])];
  }
  /** the dispense behaviour types (DispenseBehaviorTypes) for the things this world has */
  private execute(type: string, bh: Record<string, unknown>, src: DSource, stack: ItemStack): DResult {
    const g = this.game, sv = g.survival, b = g.blocks, id = stack.id, { x, y, z, dir } = src, tx = x + DX[dir], ty = y + DY[dir], tz = z + DZ[dir];
    const target = g.world.getState(tx, ty, tz), hit = (bx: number[]) => bx[0] < tx + 1 && bx[3] > tx && bx[1] < ty + 1 && bx[4] > ty && bx[2] < tz + 1 && bx[5] > tz;
    const ok = (rest: ItemStack | null = stack): DResult => ({ rest });
    /** ItemStack.hurtAndBreak: the tool wears (less with unbreaking), and is gone when it is worn out */
    const wear = (n = 1) => {
      if (!sv.items.damageable(stack)) return;
      // (the bare simulation of the tests has no enchantments)
      if (sv.ench) n = Math.trunc(sv.ench.modify(stack, 'item_damage', n, { tool: stack }, sv.erand)); if (n <= 0) return;
      stack.damage = (stack.damage ?? 0) + n; if (stack.damage >= sv.items.maxDamage(id)) stack.count = 0;
    };
    switch (type) {
      // DropItemDispenseBehavior: one is thrown out
      case 'drop_item': this.spit(x, y, z, dir, sv.items.copy(stack, 1)); stack.count--; return ok();
      // InsertIntoContainerDispenseBehavior (a dropper's): one goes into the container in front, quietly; a full one stops it
      case 'insert_into_container': {
        const into = this.anyContainerAt(tx, ty, tz); if (!into) return FAIL;
        const one = sv.items.copy(stack, 1); this.addItem(this.containerAt(x, y, z), into, one, OPP[dir]);
        if (one.count > 0) return STOP;
        stack.count--; return ok();
      }
      // ShootProjectileDispenseBehavior: what the item makes as a projectile (ProjectileItem.asProjectile), from the middle moved
      // along the facing by the scale and by the offset, shot along the facing at the power with the uncertainty
      case 'shoot_projectile': {
        const off = (bh.offset as number[] | undefined) ?? [0, 0.1, 0], [px, py, pz] = this.dispensePos(src, Number(bh.scale ?? 0.7), off);
        const pow = Math.fround(Number(bh.power ?? 1.1)), unc = Math.fround(Number(bh.uncertainty ?? 6)), dx = DX[dir], dy = DY[dir], dz = DZ[dir];
        if (id === 'arrow' || id === 'spectral_arrow' || id === 'tipped_arrow') g.projectiles.dispenseArrow(px, py, pz, dx, dy, dz, id, pow, unc);
        else if (['snowball', 'egg', 'blue_egg', 'brown_egg', 'ice_ball', 'splash_potion', 'lingering_potion', 'experience_bottle'].includes(id)) g.projectiles.dispenseThrown(stack, px, py, pz, dx, dy, dz, pow, unc);
        else if (id === 'wind_charge') g.projectiles.dispenseWindCharge(px, py, pz, dx, dy, dz, pow, unc);
        else if (id === 'fire_charge') g.projectiles.dispenseFireCharge(px, py, pz, dx, dy, dz, pow, unc);
        else if (id === 'firework_rocket') g.projectiles.dispenseRocket(stack, px, py, pz, dx, dy, dz, pow, unc);
        else return FAIL;
        stack.count--; return ok();
      }
      // EquipSulfurCubeDispenseBehavior: a block it can swallow goes into a sulfur cube in front
      case 'equip_sulfur_cube': return sv.items.inTag(id, 'sulfur_cube_swallowable') && this.feedCube(stack, tx, ty, tz) ? ok() : FAIL;
      // EquipDispenseBehavior: onto whoever in front may wear it in that slot (LivingEntity.canEquipWithDispenser)
      case 'equip': {
        const eq = g.itemData.get(id, 'equippable'); if (!eq || eq.dispensable === false) return FAIL;
        if (EQUIPMENT[eq.slot] !== undefined && g.mode === 'play' && !sv.dead && !sv.spectator && hit(g.player.box()) && !sv.inv.items[EQUIPMENT[eq.slot]]) {
          sv.inv.items[EQUIPMENT[eq.slot]] = sv.items.copy(stack, 1); stack.count--;
          if (eq.equip_sound) g.sounds.play(String(eq.equip_sound).replace('minecraft:', ''), 1, 1, [g.player.x, g.player.y, g.player.z]);
          return ok();
        }
        for (const m of g.mobs.list) if (!m.removed && m.alive && hit(m.box()) && this.equipMob(m, stack, eq)) return ok();
        return FAIL;
      }
      // EquipChestBehavior: a chest onto a tame donkey, mule or llama in front that has none, with its chest sound
      // (AbstractChestedHorse.getSlot(499): the chest slot of a tame one takes it)
      case 'equip_chest': {
        for (const m of g.mobs.list) {
          if (!(m instanceof Horse) || m.removed || !m.alive || !hit(m.box()) || !m.chested || m.hasChest || !m.tamed) continue;
          m.data.chest = true; m.data.items = new Array(m.columns * 3).fill(null);
          const r = g.sim.random, p = Math.fround(Math.fround(Math.fround(r.nextFloat() - r.nextFloat()) * Math.fround(0.2)) + 1);
          g.sounds.play(m.def.type === 'llama' || m.def.type === 'trader_llama' ? 'entity.llama.chest' : 'entity.donkey.chest', 1, p, [tx + 0.5, ty + 0.5, tz + 0.5], 'block');
          stack.count--; return ok();
        }
        return FAIL;
      }
      // FillBucketDispenseBehavior: the bucket takes up what is in front (its pickup sound), else nothing
      case 'fill_bucket': { const got = g.itemUse.scoopAt(tx, ty, tz); return got ? this.consumeWithRemainder(src, stack, { id: got, count: 1 }) : FAIL; }
      // EmptyBucketDispenseBehavior: water, lava, a fish, a sulfur cube or powder snow goes out in front, an empty bucket left
      case 'empty_bucket': {
        if (id === 'water_bucket' || id === 'lava_bucket' || FISH_BUCKETS[id]) {
          if (!g.itemUse.pourAt(id === 'lava_bucket' ? 2 : 1, tx, ty, tz)) return FAIL;
          // MobBucketItem.checkExtraContent: the fish swims out into the water
          if (FISH_BUCKETS[id]) g.itemUse.releaseFish(stack, tx, ty, tz);
        } else if (id === 'sulfur_cube_bucket') {
          // MobBucketItem.emptyContents with no fluid: the cube comes out in front, with the bucket's sound
          g.sounds.play('item.bucket.empty_sulfur_cube', 1, 1, [tx + 0.5, ty + 0.5, tz + 0.5]);
          g.itemUse.releaseCube(stack, tx, ty, tz);
        } else if (id === 'powder_snow_bucket') {
          // SolidBucketItem.emptyContents: powder snow into an empty block in front
          if (!(g.info.flags[target] & F.AIR) || ty < g.world.minY || ty > g.sim.maxY) return FAIL;
          g.sim.setBlock(tx, ty, tz, b.id('powder_snow'), 3);
          g.vibes.atBlock('fluid_place', tx, ty, tz);
          g.sounds.play('item.bucket.empty_powder_snow', 1, 1, [tx + 0.5, ty + 0.5, tz + 0.5]);
        } else return FAIL;
        return this.consumeWithRemainder(src, stack, { id: 'bucket', count: 1 });
      }
      // FillBottleDispenseBehavior: a hive full of honey in front gives a honey bottle (its bees come out), water a water bottle
      case 'fill_bottle': {
        let rest: ItemStack;
        if (g.beehives.dispenserBottle(tx, ty, tz, target)) rest = { id: 'honey_bottle', count: 1 };
        else if (g.sim.rules.fluidIn(g.info.fluid[target], 'water')) rest = { id: 'potion', count: 1, potion: 'water' };
        else return FAIL;
        g.vibes.atBlock('fluid_pickup', x, y, z);
        return this.consumeWithRemainder(src, stack, rest);
      }
      // ConvertToMudDispenseBehavior: a water bottle turns the dirt in front to mud, splashing over the dispenser
      case 'convert_to_mud': {
        if (id !== 'potion' || stack.potion !== 'water' || !g.sim.rules.tag('convertible_to_mud')[target]) return FAIL;
        const gs = () => { let u = 0, v = 0; while (u === 0) u = Math.random(); while (v === 0) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
        // (ServerLevel.sendParticles of one each: where, from the level's random; how fast, the client's)
        const r = g.sim.random;
        for (let i = 0; i < 5; i++) { const px = x + r.nextDouble(), pz = z + r.nextDouble(); g.effects.spawn('splash', px, y + 1, pz, gs(), gs(), gs()); }
        g.sounds.play('item.bottle.empty', 1, 1, [x + 0.5, y + 0.5, z + 0.5]);
        g.vibes.atBlock('fluid_place', x, y, z);
        g.sim.setBlock(tx, ty, tz, b.id('mud'), 3);
        return this.consumeWithRemainder(src, stack, { id: 'glass_bottle', count: 1 });
      }
      // IgniteDispenseBehavior: a sulfur cube in front that may go off is primed; else fire where it can burn, else a campfire,
      // a candle or a candle cake is lit, or TNT goes off; the flint and steel wears
      case 'ignite': {
        const tn = b.name(target), lit = b.hasProp(target, 'lit') && b.get(target, 'lit') === 'false' && b.get(target, 'waterlogged') !== 'true';
        if (this.primeCube(tx, ty, tz)) { /* primed */ }
        else if (g.sim.fire.canBePlacedAt(tx, ty, tz)) { g.sim.fire.place(tx, ty, tz); g.vibes.atBlock('block_place', tx, ty, tz); }
        else if (lit && (g.info.isA(tn, 'CampfireBlock') || g.info.isA(tn, 'AbstractCandleBlock'))) { g.sim.setBlock(tx, ty, tz, b.with(target, 'lit', 'true'), 3); g.vibes.atBlock('block_change', tx, ty, tz); }
        else if (tn === 'tnt' && g.projectiles.prime(tx, ty, tz, null)) g.sim.removeBlock(tx, ty, tz);
        else return FAIL;
        wear(); return ok();
      }
      // GrowPlantDispenseBehavior: bone meal on what grows in front (level event 1505)
      case 'grow_plant': if (!g.bonemeal.dispense(tx, ty, tz)) return FAIL; stack.count--; return ok();
      // ChargeRespawnAnchorDispenseBehavior: a respawn anchor in front takes a charge; a full one stops it there
      case 'charge_respawn_anchor': {
        if (b.name(target) !== 'respawn_anchor') return FAIL;
        const ch = +(b.get(target, 'charges') ?? 0); if (ch === 4) return STOP;
        const ns = b.with(target, 'charges', String(ch + 1));
        g.sim.setBlock(tx, ty, tz, ns, 3); g.vibes.atBlock('block_change', tx, ty, tz, null, ns);
        g.sounds.play('block.respawn_anchor.charge', 1, 1, [tx + 0.5, ty + 0.5, tz + 0.5]);
        stack.count--; return ok();
      }
      // ShearDispenseBehavior: a hive full of honey in front, else leads to cut there, else a mob ready for shearing
      // (GameEvent.SHEAR where the shears reach)
      case 'shear': {
        if (g.beehives.dispenserShear(tx, ty, tz, target)) { g.vibes.atBlock('shear', tx, ty, tz); wear(); return ok(); }
        if (g.mobs.cutLeashesIn([tx, ty, tz, tx + 1, ty + 1, tz + 1])) { wear(); return ok(); }
        for (const m of g.mobs.list) if (!m.removed && m.alive && hit(m.box()) && g.mobs.shear(m)) { g.vibes.atBlock('shear', tx, ty, tz); wear(); return ok(); }
        return FAIL;
      }
      // BrushArmadilloDispenseBehavior: a scute off a grown armadillo in front (the brush wears by 16)
      case 'brush_armadillo':
        for (const m of g.mobs.list) if (m instanceof Armadillo && !m.removed && m.alive && hit(m.box()) && m.brushOffScute()) { wear(16); return ok(); }
        return FAIL;
      // PlaceArmorStandDispenseBehavior: a stand in front (EntityType.spawn: no room needed), turned the way the dispenser faces
      // (Direction.toYRot: up and down as east), with the name and data the item carries, and its sound; it never fails
      case 'place_armor_stand': {
        // (EntityType.create turns it at random first, from the level's random)
        g.sim.random.nextFloat();
        const yRot = [270, 270, 180, 0, 90, 270][dir], m = g.mobs.spawn('armor_stand', tx + 0.5, ty, tz + 0.5, false, yRot);
        if (m) {
          m.yRot = m.yRotO = m.yBodyRot = m.yBodyRotO = m.yHeadRot = m.yHeadRotO = yRot;
          if (stack.name !== undefined) m.data.customName = stack.name;
          m.data.persistent = true; stack.count--;
          // ArmorStandItem.playSound
          g.sounds.play('entity.armor_stand.place', 0.75, 0.8, [m.x, m.y, m.z], 'block');
        }
        return ok();
      }
      // PlaceBlockDispenseBehavior (shulker boxes): the block goes down in front with what the item carries, facing the way the
      // dispenser does (up when the spot has something under it: DirectionalPlaceContext's clicked face)
      case 'place_block': {
        if (!b.has(id)) return FAIL;
        const face = g.info.flags[g.world.getState(tx, ty - 1, tz)] & F.AIR ? dir : UP;
        if (!g.placement.canBeReplaced(target, id, { face, hitY: 0.5, sneaking: false }, true)) return FAIL;
        let state = b.id(id); if (b.hasProp(state, 'facing')) state = b.with(state, 'facing', ['down', 'up', 'north', 'south', 'west', 'east'][face]);
        // (Level.isUnobstructed: no one in the way of a closed box)
        if ((g.mode === 'play' && !sv.spectator && hit(g.player.box())) || g.mobs.list.some((m) => m.alive && !m.removed && hit(m.box()))) return FAIL;
        g.sim.setBlock(tx, ty, tz, state, 11);
        const nbe = sv.blockEntities.ensure(tx, ty, tz);
        if (nbe) {
          if (stack.container && nbe.items) stack.container.forEach((it, i) => { if (i < nbe.items!.length) nbe.items![i] = it ? sv.items.copy(it) : null; });
          if (stack.name !== undefined) nbe.customName = stack.name;
          sv.blockEntities.changed(nbe);
        }
        g.playBlockSound(state, 4, tx, ty, tz);
        g.vibes.atBlock('block_place', tx, ty, tz, null, state);
        stack.count--; return ok();
      }
      // PlaceBoatDispenseBehavior: a boat on the water in front (or over it)
      case 'place_boat': return g.boats && boatKind(id) && g.boats.dispense(stack, x, y, z, DX[dir], DY[dir], DZ[dir]) ? ok() : FAIL;
      // PlaceMinecartDispenseBehavior: a cart onto the rail in front (or the one a block lower)
      case 'place_minecart': {
        if (!g.carts || !(CART_TYPES as string[]).includes(id)) return FAIL;
        const R = g.sim.rails, slope = (st: number) => R.shape[st] >= 2 && R.shape[st] <= 5;
        let off: number;
        if (R.shape[target] >= 0) off = slope(target) ? 0.6 : 0.1;
        else {
          const below = g.world.getState(tx, ty - 1, tz);
          if (!(g.info.flags[target] & F.AIR) || R.shape[below] < 0) return FAIL;
          off = dir !== 0 && slope(below) ? -0.4 : -0.9;
        }
        // (AbstractMinecart.createMinecart: on its rails at once with the experimental movement)
        const cart = g.carts.carts.add(id as CartType, x + 0.5 + DX[dir] * 1.125, Math.floor(y + 0.5) + DY[dir] + off, z + 0.5 + DZ[dir] * 1.125);
        g.carts.carts.placed(cart);
        g.world.markUnsaved(tx, tz);
        stack.count--; return ok();
      }
      // SpawnMobDispenseBehavior: the egg's mob in front (moved down onto what is below unless it faces up)
      case 'spawn_mob': {
        const egg = g.itemUse.eggType(stack); if (!egg) return FAIL;
        if (!g.mobs.spawnFromEgg(egg, tx, ty, tz, dir !== UP, false)) return FAIL;
        stack.count--; g.vibes.atBlock('entity_place', x, y, z); return ok();
      }
      // SpawnTNTDispenseBehavior: lit TNT in front (when TNT may explode)
      case 'spawn_tnt':
        if (!g.projectiles.prime(tx, ty, tz, null, 80, false)) return FAIL;
        g.sounds.play('entity.tnt.primed', 1, 1, [tx + 0.5, ty, tz + 0.5], 'block');
        g.vibes.atBlock('entity_place', tx, ty, tz);
        stack.count--; return ok();
      // SpawnGolemFromCarvedPumpkinDispenseBehavior: on the body of a golem in front it is set in place and the golem comes alive
      case 'spawn_golem_from_carved_pumpkin':
        if (!(g.info.flags[target] & F.AIR) || !g.mobs.pumpkinPlaced(tx, ty, tz, false)) return FAIL;
        g.sim.setBlock(tx, ty, tz, b.id('carved_pumpkin'), 3); g.vibes.atBlock('block_place', tx, ty, tz);
        stack.count--; return ok();
      // SpawnWitherFromWitherSkeletonSkullDispenseBehavior: in front of a wither's T of soul sand it is set in place (turned the
      // way the dispenser faces) and may finish the wither
      case 'spawn_wither_from_wither_skeleton_skull': {
        if (!(g.info.flags[target] & F.AIR) || ty < g.world.minY + 2 || !g.mobs.witherBase(tx, ty, tz)) return FAIL;
        const seg = dir === 2 ? 8 : dir === 3 ? 0 : dir === 4 ? 4 : 12;
        g.sim.setBlock(tx, ty, tz, b.id('wither_skeleton_skull', { rotation: String(seg) }), 3);
        g.vibes.atBlock('block_place', tx, ty, tz);
        g.mobs.witherSkullPlaced(tx, ty, tz); stack.count--; return ok();
      }
      // TransformBlockDispenseBehavior: the block transformer (honeycomb's wax) on the block in front, from its near face
      case 'transform_block': {
        const r = g.itemUse.transformAt(String(bh.transformer ?? ''), tx, ty, tz, OPP[dir], stack);
        return r === false ? FAIL : ok(r);
      }
    }
    return FAIL;
  }
  /** IgniteDispenseBehavior.tryIgniteExplosiveEntities: the first sulfur cube in front that may go off is primed */
  private primeCube(x: number, y: number, z: number): boolean {
    for (const m of this.game.mobs.list) {
      if (!(m instanceof SulfurCube) || m.removed || !m.alive) continue;
      const b = m.box(); if (!(b[0] < x + 1 && b[3] > x && b[1] < y + 1 && b[4] > y && b[2] < z + 1 && b[5] > z)) continue;
      if (m.canExplode()) return m.primeTime(false);
    }
    return false;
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
