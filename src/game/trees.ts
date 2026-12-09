// Saplings growing into trees: TreeGrower.growTree with the game's tree features. The feature itself runs on a worker
// against a copy of the chunks around the sapling; what it wrote is applied to the world when it reports back.
import type { Game } from '../engine/game';

interface Grower { trees: [string, number][]; mega: [string, number][]; flower: [string, number][]; shortest: string | null; }
// TreeGrower: weighted lists of configured features
const GROWERS: Record<string, Grower> = {
  oak: { trees: [['oak', 9], ['fancy_oak', 1]], mega: [], flower: [['oak_bees_005', 9], ['fancy_oak_bees_005', 1]], shortest: 'oak' },
  spruce: { trees: [['spruce', 1]], mega: [['mega_spruce', 1], ['mega_pine', 1]], flower: [], shortest: 'spruce' },
  mangrove: { trees: [['mangrove', 15], ['tall_mangrove', 85]], mega: [], flower: [], shortest: 'mangrove' },
  azalea: { trees: [['azalea_tree', 1]], mega: [], flower: [], shortest: 'azalea_tree' },
  birch: { trees: [['birch', 1]], mega: [], flower: [['birch_bees_005', 1]], shortest: 'birch' },
  jungle: { trees: [['jungle_tree_no_vine', 1]], mega: [['mega_jungle_tree', 1]], flower: [], shortest: 'jungle_tree_no_vine' },
  acacia: { trees: [['acacia', 1]], mega: [], flower: [], shortest: 'acacia' },
  cherry: { trees: [['cherry', 1]], mega: [], flower: [['cherry_bees_005', 1]], shortest: 'cherry' },
  dark_oak: { trees: [], mega: [['dark_oak', 1]], flower: [], shortest: null },
  pale_oak: { trees: [], mega: [['pale_oak_bonemeal', 1]], flower: [], shortest: null },
  poplar: { trees: [['red_poplar', 1], ['orange_poplar', 1], ['yellow_poplar', 1]], mega: [], flower: [], shortest: 'red_poplar' },
};
const BLOCKS: Record<string, string> = {
  oak_sapling: 'oak', spruce_sapling: 'spruce', birch_sapling: 'birch', jungle_sapling: 'jungle', acacia_sapling: 'acacia', cherry_sapling: 'cherry', dark_oak_sapling: 'dark_oak',
  pale_oak_sapling: 'pale_oak', poplar_sapling: 'poplar', mangrove_propagule: 'mangrove', azalea: 'azalea', flowering_azalea: 'azalea',
};

export class Trees {
  private flowers: Uint8Array; private growing = new Set<string>();
  constructor(private game: Game) { this.flowers = game.blocks.stateSet(game.worldgen.blockTags['minecraft:flowers'] ?? []); }
  growerOf(state: number): Grower | null { const g = BLOCKS[this.game.blocks.name(state)]; return g ? GROWERS[g] : null; }
  private pick(list: [string, number][]): string | null {
    let total = 0; for (const e of list) total += e[1];
    if (total === 0) return null;
    let r = Math.floor(Math.random() * total);
    for (const e of list) { r -= e[1]; if (r < 0) return e[0]; }
    return null;
  }
  /** TreeGrower.findTwoByTwoSaplingPos: the corner offsets of a 2x2 square of this sapling that contains the position */
  private twoByTwo(x: number, y: number, z: number, state: number): [number, number] | null {
    const w = this.game.world, sb = this.game.blocks.stateBlock, block = sb[state];
    for (let dx = 0; dx >= -1; dx--) for (let dz = 0; dz >= -1; dz--) {
      if (sb[w.getState(x + dx, y, z + dz)] === block && sb[w.getState(x + dx + 1, y, z + dz)] === block && sb[w.getState(x + dx, y, z + dz + 1)] === block && sb[w.getState(x + dx + 1, y, z + dz + 1)] === block) return [dx, dz];
    }
    return null;
  }
  /** TreeGrower.hasFlowers: any flower in the 5x3x5 box around the sapling */
  private hasFlowers(x: number, y: number, z: number): boolean {
    const w = this.game.world;
    for (let dx = -2; dx <= 2; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -2; dz <= 2; dz++) if (this.flowers[w.getState(x + dx, y + dy, z + dz)]) return true;
    return false;
  }
  /** TreeGrower.canGrow: saplings that only grow in fours need their square */
  canGrow(x: number, y: number, z: number, state: number): boolean {
    const g = this.growerOf(state); if (!g) return false;
    return g.trees.length === 0 && g.mega.length > 0 ? this.twoByTwo(x, y, z, state) !== null : true;
  }
  /** SaplingBlock.advanceTree: the second stage first, then the tree */
  advance(x: number, y: number, z: number, state: number) {
    const b = this.game.blocks;
    if (b.hasProp(state, 'stage') && b.get(state, 'stage') === '0') this.game.sim.setBlock(x, y, z, b.with(state, 'stage', '1'), 260);
    else this.grow(x, y, z, state);
  }
  /** TreeGrower.growTree */
  grow(x: number, y: number, z: number, state: number) {
    const g = this.growerOf(state), game = this.game, w = game.world, b = game.blocks, info = game.info; if (!g) return;
    const empty = (s: number) => ((info.fluid[s] & 3) === 1 && b.hasProp(s, 'waterlogged') && b.get(s, 'waterlogged') === 'true' ? b.id('water') : 0);
    let feature: string | null = null, ox = x, oz = z; const saplings: number[] = [];
    const mega = this.pick(g.mega), sq = mega ? this.twoByTwo(x, y, z, state) : null;
    if (mega && sq) {
      feature = mega; ox = x + sq[0]; oz = z + sq[1];
      for (const [dx, dz] of [[0, 0], [1, 0], [0, 1], [1, 1]]) saplings.push(ox + dx, y, oz + dz, w.getState(ox + dx, y, oz + dz));
    } else {
      feature = this.pick(this.hasFlowers(x, y, z) && g.flower.length ? g.flower : g.trees);
      saplings.push(x, y, z, state);
    }
    if (!feature) return;
    const key = ox + ',' + y + ',' + oz; if (this.growing.has(key)) return;
    // the feature sees the saplings already removed (TreeGrower.removeSapling)
    const clear: number[] = [];
    for (let k = 0; k < saplings.length; k += 4) clear.push(saplings[k], saplings[k + 1], saplings[k + 2], empty(saplings[k + 3]));
    const job = w.placeFeature(feature, ox, y, oz, clear); if (!job) return;
    this.growing.add(key);
    job.then((res) => {
      this.growing.delete(key);
      if (!res.ok || game.world !== w) return;
      // the saplings must still be there: the world may have changed while the tree was worked out
      for (let k = 0; k < saplings.length; k += 4) if (w.getState(saplings[k], saplings[k + 1], saplings[k + 2]) !== saplings[k + 3]) return;
      const sim = game.sim;
      for (let k = 0; k < clear.length; k += 4) sim.setBlock(clear[k], clear[k + 1], clear[k + 2], clear[k + 3], 818);
      // TreeFeature places with flag 19: neighbours are told, shapes are already final
      const wr = res.writes;
      for (let k = 0; k < wr.length; k += 4) sim.setBlock(wr[k], wr[k + 1], wr[k + 2], wr[k + 3], 19);
      // the block entities it made (a bee nest with its bees)
      if (res.bes?.length) game.survival.blockEntities.fromStructure(res.bes);
    });
  }
  /** the block above the place where the shortest tree of this sapling would end is inside the world (bone meal check) */
  minHeightOk(y: number, state: number, extra = 0): boolean {
    const g = this.growerOf(state); let h = 0;
    if (g && g.shortest) { const f = this.game.worldgen.features[g.shortest] ?? this.game.worldgen.features['minecraft:' + g.shortest]; h = f?.config?.trunk_placer?.base_height ?? 0; }
    return y + h + extra < 320 && y + h + extra >= -64;
  }
}
