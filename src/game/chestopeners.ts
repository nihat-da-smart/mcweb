// ContainerOpenersCounter of the chests (ChestBlockEntity, TrappedChestBlockEntity): how many have a chest block open, the
// player through its screen and the copper golems at work. The first opener lifts the lid with the chest's sound and
// GameEvent.CONTAINER_OPEN, the last one lets it fall again; a trapped chest gives a signal of the count. Five ticks after the
// lid went up, and every five ticks while it stays up, the openers are counted again (recheckOpeners): a golem that wandered
// off or is gone lets the lid down.
import type { Game } from '../engine/game';
import type { Mob } from './mobs/entity';
import type { GSource } from './vibrations';

const key = (x: number, y: number, z: number) => x + ',' + y + ',' + z;
interface Counter { x: number; y: number; z: number; n: number; range: number; check: number }
/** a mob that may have a chest open (ContainerUser): the copper golem */
export interface ChestUser { hasContainerOpen(x: number, y: number, z: number): boolean; containerRange(): number }
const isUser = (m: Mob): m is Mob & ChestUser => typeof (m as unknown as ChestUser).hasContainerOpen === 'function';

export class ChestOpeners {
  private counters = new Map<string, Counter>();
  /** the chest blocks the player has open through a screen (Player.hasContainerOpen: its ChestMenu holds the chest) */
  private player = new Set<string>();
  constructor(private g: Game) {}
  /** ChestBlockEntity.getOpenCount */
  count(x: number, y: number, z: number): number { return this.counters.get(key(x, y, z))?.n ?? 0; }
  /** ChestBlockEntity.startOpen: `who` the mob that opens it, null for the player (whose reach is the range) */
  start(x: number, y: number, z: number, who: Mob | null) {
    const k = key(x, y, z); let c = this.counters.get(k);
    if (!c) { c = { x, y, z, n: 0, range: 0, check: 0 }; this.counters.set(k, c); }
    if (!who) this.player.add(k);
    // ContainerOpenersCounter.incrementOpeners: the first opener opens it, and the count is looked at again in five ticks
    const prev = c.n++;
    if (prev === 0) { this.opened(c, true, who ?? this.g.mobs.player); c.check = this.g.gameTime + 5; }
    this.countChanged(c, prev);
    c.range = Math.max(who && isUser(who) ? who.containerRange() : this.reach(), c.range);
  }
  /** ChestBlockEntity.stopOpen */
  stop(x: number, y: number, z: number, who: Mob | null) {
    const k = key(x, y, z), c = this.counters.get(k);
    if (!who) this.player.delete(k);
    if (!c || c.n <= 0) return;
    // ContainerOpenersCounter.decrementOpeners: the last one closes it
    const prev = c.n--;
    if (c.n === 0) { this.opened(c, false, who ?? this.g.mobs.player); c.range = 0; }
    this.countChanged(c, prev);
    if (c.n === 0) this.counters.delete(k);
  }
  /** ContainerOpenersCounter.getEntitiesWithContainerOpen: how many have the chest at a position open now */
  users(x: number, y: number, z: number): number {
    const k = key(x, y, z), c = this.counters.get(k), g = this.g;
    let n = this.player.has(k) && !g.survival.spectator ? 1 : 0;
    // (searched for in the block grown by the longest reach of its openers and four more)
    const r = (c?.range ?? 0) + 4;
    for (const m of g.mobs.list) {
      if (!m.alive || !isUser(m) || !m.hasContainerOpen(x, y, z)) continue;
      const b = m.box();
      if (b[0] < x + 1 + r && b[3] > x - r && b[1] < y + 1 + r && b[4] > y - r && b[2] < z + 1 + r && b[5] > z - r) n++;
    }
    return n;
  }
  /** the scheduled ticks of the chests (ChestBlock.tick: recheckOpen) */
  tick() {
    const g = this.g, now = g.gameTime;
    for (const [k, c] of this.counters) {
      if (c.check > now) continue;
      // (a chest that is gone has no block entity left to look again)
      if (!g.info.isA(g.blocks.name(g.world.getState(c.x, c.y, c.z)), 'ChestBlock')) { this.counters.delete(k); this.player.delete(k); continue; }
      // ContainerOpenersCounter.recheckOpeners
      const n = this.users(c.x, c.y, c.z), prev = c.n;
      if (prev !== n) {
        if (n !== 0 && prev === 0) this.opened(c, true, null);
        else if (n === 0) this.opened(c, false, null);
        c.n = n;
      }
      this.countChanged(c, prev);
      if (n > 0) c.check = now + 5; else this.counters.delete(k);
    }
  }
  /** Player.blockInteractionRange */
  private reach(): number { return this.g.survival.creative ? 5 : 4.5; }
  /**
   * ChestBlockEntity's onOpen and onClose (ChestBlockEntity.playSound): the sound of the chest, from a single chest or from the
   * right half of a double one between its halves; GameEvent.CONTAINER_OPEN or CONTAINER_CLOSE at the block
   */
  private opened(c: Counter, open: boolean, src: GSource | null) {
    const g = this.g, b = g.blocks, s = g.world.getState(c.x, c.y, c.z), type = b.get(s, 'type') ?? 'single';
    if (type !== 'left') {
      let sx = c.x + 0.5, sz = c.z + 0.5;
      if (type === 'right') { const f = ['north', 'east', 'south', 'west'].indexOf(b.get(s, 'facing')!), d = [[0, -1], [1, 0], [0, 1], [-1, 0]][(f + 3) & 3]; sx += d[0] * 0.5; sz += d[1] * 0.5; }
      g.sounds.play(chestSound(b.name(s)) + (open ? '.open' : '.close'), 0.5, Math.random() * 0.1 + 0.9, [sx, c.y + 0.5, sz]);
    }
    g.vibes.post(open ? 'container_open' : 'container_close', c.x + 0.5, c.y + 0.5, c.z + 0.5, src);
  }
  /** openerCountChanged: the lid follows the count (block event 1); a trapped chest tells the blocks around and below */
  private countChanged(c: Counter, prev: number) {
    const g = this.g;
    g.special.setOpen(c.x, c.y, c.z, c.n > 0);
    const s = g.world.getState(c.x, c.y, c.z);
    if (prev !== c.n && g.blocks.name(s) === 'trapped_chest') {
      // (TrappedChestBlockEntity.signalOpenCount: one orientation, facing away from the chest's front, for both)
      const blk = g.blocks.stateBlock[s], f = ['down', 'up', 'north', 'south', 'west', 'east'].indexOf(g.blocks.get(s, 'facing') ?? ''), o = g.sim.initialOrientation(f >= 0 ? [1, 0, 3, 2, 5, 4][f] : -1, 1);
      g.sim.updateNeighborsAt(c.x, c.y, c.z, blk, o); g.sim.updateNeighborsAt(c.x, c.y - 1, c.z, blk, o);
    }
  }
}
/** the open and close sounds of a chest (ChestBlock's, CopperChestBlock.getHingeSound by how weathered it is) */
export function chestSound(name: string): string {
  const base = name.replace('waxed_', '');
  return base === 'weathered_copper_chest' ? 'block.copper_chest_weathered' : base === 'oxidized_copper_chest' ? 'block.copper_chest_oxidized' : base.endsWith('copper_chest') ? 'block.copper_chest' : 'block.chest';
}
