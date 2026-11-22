// Test scenes for test/t_cmds.ts. A scene builds inside a 20 x 20 cell (local coordinates, y = 0 is the floor level)
// and lists after how many game ticks it should be looked at. Everything must fit in x, z 0..19 and y 0..17.
export interface Api { set(x: number, y: number, z: number, state: string): void; fill(x1: number, y1: number, z1: number, x2: number, y2: number, z2: number, state: string): void; step(n: number): void; }
export interface Scene { name: string; times: number[]; build(a: Api): void; }

const floor = (a: Api, block = 'stone', w = 19, d = 19) => a.fill(0, 0, 0, w, 0, d, block);
const wire = (a: Api, pts: number[][]) => { for (const p of pts) a.set(p[0], p[1], p[2], 'redstone_wire'); };
const line = (x1: number, z1: number, x2: number, z2: number, y = 1): number[][] => {
  const out: number[][] = [], n = Math.max(Math.abs(x2 - x1), Math.abs(z2 - z1)), sx = Math.sign(x2 - x1), sz = Math.sign(z2 - z1);
  for (let i = 0; i <= n; i++) out.push([x1 + sx * i, y, z1 + sz * i]);
  return out;
};

export const scenes: Scene[] = [
  {
    name: 'wire_decay', times: [0, 1, 4],
    build: (a) => {
      floor(a);
      // a wire snake of 20 pieces with lamps at the end and next to it; power starts at 15 and drops by one per piece
      wire(a, [...line(1, 1, 18, 1), ...line(18, 2, 18, 3), ...line(17, 3, 14, 3)]);
      a.set(13, 1, 3, 'redstone_lamp'); a.set(10, 1, 2, 'redstone_lamp'); a.set(16, 1, 0, 'redstone_lamp'); a.set(19, 1, 1, 'redstone_lamp');
      a.set(0, 1, 1, 'redstone_block');
    },
  },
  {
    name: 'wire_off', times: [0, 1, 3, 4, 5, 8],
    build: (a) => {
      floor(a);
      wire(a, line(1, 1, 12, 1)); a.set(13, 1, 1, 'redstone_lamp'); a.set(6, 1, 2, 'redstone_lamp'); a.set(6, 1, 0, 'target');
      a.set(0, 1, 1, 'redstone_block'); a.set(0, 1, 1, 'air');
      // a wire cut in the middle while powered
      wire(a, line(1, 5, 12, 5)); a.set(13, 1, 5, 'redstone_lamp'); a.set(0, 1, 5, 'redstone_block'); a.set(6, 1, 5, 'air');
      // and a floor block taken away under a powered wire
      wire(a, line(1, 9, 12, 9)); a.set(13, 1, 9, 'redstone_lamp'); a.set(0, 1, 9, 'redstone_block'); a.set(4, 0, 9, 'air');
    },
  },
  {
    name: 'torch_inverter', times: [0, 1, 2, 3, 4, 5, 6, 7, 8, 12],
    build: (a) => {
      floor(a);
      // power -> wire -> block with a torch on its far side -> wire -> lamp, then a second inverter after it
      a.set(5, 1, 1, 'stone'); a.set(6, 1, 1, 'redstone_wall_torch[facing=east]');
      wire(a, line(7, 1, 9, 1)); a.set(10, 1, 1, 'stone'); a.set(11, 1, 1, 'redstone_wall_torch[facing=east]'); wire(a, line(12, 1, 14, 1)); a.set(15, 1, 1, 'redstone_lamp');
      wire(a, line(1, 1, 4, 1)); a.set(0, 1, 1, 'redstone_block');
      // a standing torch on a block that gets powered from below through a wire, and a lamp above the torch
      a.set(5, 1, 6, 'stone'); a.set(5, 2, 6, 'redstone_torch'); a.set(5, 3, 6, 'redstone_lamp'); a.set(6, 2, 6, 'redstone_lamp');
      wire(a, line(1, 6, 4, 6)); a.set(0, 1, 6, 'redstone_block');
      // torch towers: every torch turns off the one above
      for (let i = 0; i < 4; i++) { a.set(10, 1 + i * 2, 6, 'stone'); a.set(10, 2 + i * 2, 6, 'redstone_torch'); }
      a.set(11, 1, 6, 'redstone_block');
    },
  },
  {
    name: 'torch_clock', times: [1, 2, 3, 4, 5, 6, 8, 10, 12, 14],
    build: (a) => {
      floor(a);
      // a torch that powers its own block through a wire: it toggles every two ticks and burns out after eight toggles
      a.set(5, 1, 5, 'stone'); a.set(6, 1, 5, 'redstone_wall_torch[facing=east]');
      wire(a, [[7, 1, 5], [7, 1, 4], [6, 1, 4], [5, 1, 4]]);
      wire(a, [[5, 2, 5]]);
    },
  },
  {
    name: 'torch_burnout', times: [16, 17, 18, 20, 30, 60, 100, 175, 176, 177, 178, 179, 180, 200],
    build: (a) => {
      floor(a);
      a.set(5, 1, 5, 'stone'); a.set(6, 1, 5, 'redstone_wall_torch[facing=east]');
      wire(a, [[7, 1, 5], [7, 1, 4], [6, 1, 4], [5, 1, 4]]);
      wire(a, [[5, 2, 5]]);
    },
  },
  {
    name: 'repeaters', times: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 16, 18, 20, 22, 24],
    build: (a) => {
      floor(a);
      // a chain with delays 1 to 4 (2, 4, 6 and 8 ticks) into a lamp. Repeaters face their input.
      for (let i = 0; i < 4; i++) { a.set(2 + i * 2, 1, 1, `repeater[facing=west,delay=${i + 1}]`); a.set(3 + i * 2, 1, 1, 'redstone_wire'); }
      a.set(10, 1, 1, 'redstone_lamp'); a.set(1, 1, 1, 'redstone_block');
      // a pulse: power arrives and leaves again two ticks later through a second, slower path that cuts it
      for (let i = 0; i < 3; i++) a.set(2 + i, 1, 5, 'repeater[facing=west,delay=1]');
      a.set(5, 1, 5, 'redstone_lamp'); a.set(1, 1, 5, 'redstone_block'); a.set(1, 1, 5, 'air');
      // locked repeater: the side repeater is on, so the main one keeps its state
      a.set(3, 1, 9, 'repeater[facing=west,delay=1]'); a.set(3, 1, 10, 'repeater[facing=south,delay=1]'); a.set(3, 1, 11, 'redstone_block');
      a.set(4, 1, 9, 'redstone_wire'); a.set(5, 1, 9, 'redstone_lamp'); a.set(2, 1, 9, 'redstone_block');
      // repeater into the back of a block and out through wire on the other side
      a.set(2, 1, 14, 'repeater[facing=west,delay=2]'); a.set(3, 1, 14, 'stone'); wire(a, [[4, 1, 14], [3, 1, 15], [3, 2, 14]]); a.set(1, 1, 14, 'redstone_block');
    },
  },
  {
    name: 'comparators', times: [0, 1, 2, 3, 4, 5, 6, 8],
    build: (a) => {
      floor(a);
      // back input 15 - 3 = 12 through wire, side inputs through wires of different lengths
      for (let k = 0; k < 4; k++) {
        const z = 2 + k * 4, mode = k % 2 ? 'subtract' : 'compare';
        wire(a, line(1, z, 3, z)); a.set(4, 1, z, `comparator[facing=west,mode=${mode}]`); wire(a, line(5, z, 9, z)); a.set(10, 1, z, 'redstone_lamp');
        // the side wire comes from a second source and has strength 15 - (k + 1) * 2 at the comparator
        const len = (k + 1) * 2; wire(a, line(4, z + 1, 4 + len, z + 1)); a.set(5 + len, 1, z + 1, 'redstone_block');
        a.set(0, 1, z, 'redstone_block');
      }
      // comparator reading a cake through a block, and a cake directly
      a.set(14, 1, 2, 'cake[bites=2]'); a.set(15, 1, 2, 'comparator[facing=west]'); wire(a, line(16, 2, 18, 2));
      a.set(14, 1, 6, 'cake[bites=5]'); a.set(15, 1, 6, 'stone'); a.set(16, 1, 6, 'comparator[facing=west]'); wire(a, line(17, 6, 19, 6));
    },
  },
  {
    name: 'observers', times: [0, 1, 2, 3, 4, 5, 6, 7, 8, 10],
    build: (a) => {
      floor(a);
      // an observer watches a spot that changes; its output drives wire and a lamp
      a.set(3, 1, 2, 'observer[facing=west]'); wire(a, line(4, 2, 6, 2)); a.set(7, 1, 2, 'redstone_lamp'); a.set(2, 1, 2, 'stone');
      // observers watching each other make a clock
      a.set(3, 1, 6, 'observer[facing=east]'); a.set(4, 1, 6, 'observer[facing=west]'); a.set(5, 1, 6, 'redstone_lamp'); a.set(2, 1, 6, 'redstone_lamp');
      // an observer looking up at a wire that changes power
      a.set(3, 1, 10, 'observer[facing=up]'); a.set(3, 2, 10, 'stone'); a.set(4, 1, 10, 'stone'); a.set(4, 2, 10, 'redstone_wire'); a.set(3, 3, 10, 'redstone_wire');
      a.set(2, 1, 10, 'redstone_lamp'); a.set(5, 2, 10, 'redstone_block');
    },
  },
  {
    name: 'wire_shapes', times: [0, 2],
    build: (a) => {
      floor(a);
      // crosses, corners and tees
      wire(a, [[2, 1, 2], [3, 1, 2], [4, 1, 2], [3, 1, 1], [3, 1, 3], [7, 1, 2], [8, 1, 2], [8, 1, 3], [11, 1, 2], [14, 1, 1], [14, 1, 2], [14, 1, 3], [15, 1, 2]]);
      // stairs of blocks: wires climb, a block on top cuts the climb
      a.set(3, 1, 7, 'stone'); a.fill(4, 1, 7, 4, 2, 7, 'stone'); a.fill(5, 1, 7, 5, 3, 7, 'stone');
      wire(a, [[2, 1, 7], [3, 2, 7], [4, 3, 7], [5, 4, 7]]); a.set(2, 2, 7, 'stone');
      a.set(8, 1, 7, 'stone'); a.fill(9, 1, 7, 9, 2, 7, 'stone'); wire(a, [[7, 1, 7], [8, 2, 7], [9, 3, 7]]); a.set(7, 2, 7, 'glass');
      // wires next to things they connect to: repeater ends and sides, observer, lever, torch, target, redstone block, trapdoor step
      a.set(3, 1, 11, 'repeater[facing=west]'); wire(a, [[2, 1, 11], [4, 1, 11], [3, 1, 10], [3, 1, 12]]);
      a.set(8, 1, 11, 'observer[facing=east]'); wire(a, [[7, 1, 11], [9, 1, 11], [8, 1, 10]]);
      a.set(12, 1, 11, 'lever[face=floor]'); wire(a, [[13, 1, 11]]); a.set(16, 1, 11, 'redstone_torch'); wire(a, [[17, 1, 11], [16, 1, 12]]);
      a.set(3, 1, 15, 'target'); wire(a, [[2, 1, 15]]); a.set(7, 1, 15, 'redstone_block'); wire(a, [[6, 1, 15], [7, 1, 16], [8, 1, 16]]);
      a.set(12, 1, 15, 'oak_trapdoor[half=top]'); wire(a, [[11, 1, 15], [12, 2, 15]]);
      a.set(16, 1, 15, 'smooth_stone_slab[type=top]'); wire(a, [[15, 1, 15], [16, 2, 15]]); a.set(18, 1, 15, 'hopper'); wire(a, [[18, 2, 15], [19, 1, 15]]);
      // power climbing down from a top slab does not reach the wire below
      a.set(15, 1, 17, 'redstone_block');
    },
  },
  {
    name: 'powered_things', times: [0, 1, 4, 5],
    build: (a) => {
      floor(a);
      a.set(2, 1, 2, 'oak_door[half=lower,facing=east]'); a.set(2, 2, 2, 'oak_door[half=upper,facing=east]'); a.set(2, 1, 3, 'redstone_block');
      a.set(5, 1, 2, 'iron_door[half=lower]'); a.set(5, 2, 2, 'iron_door[half=upper]'); a.set(5, 3, 2, 'redstone_block');
      a.set(8, 1, 2, 'iron_trapdoor'); a.set(9, 1, 2, 'redstone_block'); a.set(11, 1, 2, 'oak_fence_gate'); a.set(11, 1, 3, 'redstone_block');
      a.set(14, 1, 2, 'note_block'); a.set(14, 1, 3, 'redstone_block'); a.set(17, 1, 2, 'waxed_copper_bulb'); a.set(17, 1, 3, 'redstone_block');
      // the same, powered and released at once
      a.set(2, 1, 7, 'oak_door[half=lower,facing=east]'); a.set(2, 2, 7, 'oak_door[half=upper,facing=east]'); a.set(2, 1, 8, 'redstone_block'); a.set(2, 1, 8, 'air');
      a.set(8, 1, 7, 'iron_trapdoor'); a.set(9, 1, 7, 'redstone_block'); a.set(9, 1, 7, 'air'); a.set(11, 1, 7, 'oak_fence_gate'); a.set(11, 1, 8, 'redstone_block'); a.set(11, 1, 8, 'air');
      a.set(17, 1, 7, 'waxed_copper_bulb'); a.set(17, 1, 8, 'redstone_block'); a.set(17, 1, 8, 'air'); a.set(14, 1, 7, 'redstone_lamp'); a.set(14, 1, 8, 'redstone_block'); a.set(14, 1, 8, 'air');
      // levers and buttons that are already on when they appear: strong power into their block
      a.set(2, 1, 12, 'stone'); a.set(2, 2, 12, 'lever[face=floor,powered=true]'); a.set(3, 1, 12, 'redstone_lamp'); a.set(2, 1, 13, 'redstone_wire');
      a.set(6, 1, 12, 'stone'); a.set(7, 1, 12, 'stone_button[face=wall,facing=east,powered=true]'); a.set(5, 1, 12, 'redstone_lamp'); a.set(7, 1, 13, 'redstone_wire');
      a.set(11, 1, 12, 'stone_pressure_plate[powered=true]'); a.set(12, 1, 12, 'redstone_wire'); a.set(11, 1, 13, 'redstone_lamp');
      a.set(15, 1, 12, 'light_weighted_pressure_plate[power=7]'); wire(a, line(16, 12, 19, 12));
    },
  },
  {
    name: 'water', times: [0, 1, 4, 5, 6, 10, 11, 15, 20, 25, 30, 35, 40, 45],
    build: (a) => {
      floor(a); a.fill(13, 0, 9, 13, 0, 10, 'air'); a.set(6, 1, 13, 'stone'); a.set(9, 1, 7, 'oak_slab'); a.set(8, 1, 12, 'oak_fence');
      a.set(9, 1, 9, 'water');
    },
  },
  {
    name: 'water_dry', times: [1, 5, 6, 10, 11, 15, 20, 25, 30, 40],
    build: (a) => {
      floor(a);
      // a settled puddle loses its source: levels step down every five ticks
      a.fill(8, 1, 8, 11, 1, 8, 'water[level=1]'); a.set(8, 1, 8, 'water[level=0]'); a.set(8, 1, 8, 'air');
      // a 2 x 2 pool keeps refilling (infinite source), a 1 x 2 pool with one bucket taken out as well
      a.fill(2, 1, 2, 5, 1, 5, 'stone'); a.fill(3, 1, 3, 4, 1, 4, 'water'); a.set(3, 1, 3, 'air');
      a.fill(14, 1, 2, 18, 1, 4, 'stone'); a.fill(15, 1, 3, 17, 1, 3, 'water'); a.set(16, 1, 3, 'air');
    },
  },
  {
    name: 'lava', times: [0, 1, 29, 30, 31, 60, 61, 90, 91, 120, 150, 240],
    build: (a) => { floor(a); a.fill(13, 0, 9, 13, 0, 10, 'air'); a.set(9, 1, 9, 'lava'); },
  },
  {
    name: 'water_lava', times: [1, 5, 10, 15, 20, 30, 40, 60, 90],
    build: (a) => {
      floor(a);
      // water running into still lava (obsidian) and into flowing lava (cobblestone); lava dropping onto water (stone)
      a.fill(2, 1, 2, 12, 1, 4, 'stone'); a.fill(3, 1, 3, 11, 1, 3, 'air'); a.set(11, 1, 3, 'lava'); a.set(3, 1, 3, 'water');
      a.fill(2, 1, 8, 12, 1, 10, 'stone'); a.fill(3, 1, 9, 11, 1, 9, 'air'); a.set(11, 1, 9, 'lava[level=2]'); a.set(10, 1, 9, 'lava[level=4]'); a.set(3, 1, 9, 'water');
      a.fill(14, 1, 13, 18, 1, 17, 'stone'); a.fill(15, 1, 14, 17, 1, 16, 'water'); a.set(16, 4, 15, 'lava');
    },
  },
  {
    name: 'falling', times: [1, 2, 3, 4, 6, 8, 10, 12, 14, 16, 18, 20, 25, 30],
    build: (a) => {
      floor(a);
      a.set(2, 4, 2, 'sand'); a.set(5, 9, 2, 'gravel'); a.fill(8, 5, 2, 8, 7, 2, 'red_sand'); a.set(11, 12, 2, 'sand');
      // landing on things: a torch (breaks the sand), a slab, water, a fence
      a.set(2, 1, 6, 'torch'); a.set(2, 6, 6, 'sand'); a.set(5, 1, 6, 'oak_slab'); a.set(5, 6, 6, 'sand'); a.set(8, 1, 6, 'oak_fence'); a.set(8, 6, 6, 'gravel');
      a.fill(10, 1, 5, 12, 1, 7, 'stone'); a.set(11, 1, 6, 'water'); a.set(11, 6, 6, 'white_concrete_powder');
      // sand held up and released
      a.set(15, 3, 2, 'stone'); a.fill(15, 4, 2, 15, 6, 2, 'sand'); a.set(15, 3, 2, 'air');
      a.set(15, 1, 6, 'sand'); a.set(15, 2, 6, 'cactus'); a.set(15, 3, 6, 'cactus'); a.set(16, 2, 6, 'stone');
    },
  },
  {
    name: 'bubbles', times: [0, 1, 5, 19, 20, 21, 25, 30, 40, 41, 45, 60],
    build: (a) => {
      floor(a);
      for (const [x, base] of [[3, 'soul_sand'], [9, 'magma_block']] as [number, string][]) {
        a.fill(x - 1, 1, 2, x + 1, 8, 4, 'glass'); a.fill(x, 1, 3, x, 8, 3, 'water'); a.set(x, 0, 3, base);
      }
      // a column that loses its base
      a.fill(14, 1, 2, 16, 6, 4, 'glass'); a.fill(15, 1, 3, 15, 6, 3, 'bubble_column[drag=false]'); a.set(15, 0, 3, 'soul_sand'); a.set(15, 0, 3, 'stone');
    },
  },
  {
    name: 'plants', times: [0, 1, 2, 3, 4, 5, 6, 8],
    build: (a) => {
      floor(a, 'dirt');
      // leaves hear about a log that appears, then about one that goes
      a.fill(2, 1, 2, 8, 1, 2, 'oak_leaves'); a.set(1, 1, 2, 'oak_log');
      a.fill(2, 1, 5, 8, 1, 5, 'oak_leaves[distance=1]'); a.set(1, 1, 5, 'oak_log'); a.set(1, 1, 5, 'air');
      // plants that lose their ground: cane and cactus fall apart from the bottom, bamboo too, vines and kelp
      a.set(12, 0, 2, 'sand'); a.set(13, -1, 2, 'stone'); a.set(13, 0, 2, 'water'); a.fill(12, 1, 2, 12, 3, 2, 'sugar_cane'); a.set(12, 0, 2, 'air');
      a.set(12, 0, 6, 'sand'); a.fill(12, 1, 6, 12, 3, 6, 'cactus'); a.set(12, 1, 6, 'air');
      a.fill(16, 1, 2, 16, 4, 2, 'bamboo'); a.set(16, 0, 2, 'stone');
      a.set(16, 1, 6, 'grass_block'); a.set(16, 2, 6, 'tall_grass[half=lower]'); a.set(16, 3, 6, 'tall_grass[half=upper]'); a.set(16, 1, 6, 'air');
      a.set(4, 1, 10, 'stone'); a.set(4, 1, 11, 'vine[north=true]'); a.set(4, 1, 10, 'air');
      a.set(8, 1, 10, 'farmland'); a.set(8, 2, 10, 'wheat[age=3]'); a.set(8, 1, 10, 'dirt');
      a.set(12, 4, 10, 'stone'); a.fill(12, 1, 10, 12, 3, 10, 'weeping_vines_plant'); a.set(12, 4, 10, 'air');
    },
  },
  {
    name: 'chests', times: [0, 2],
    build: (a) => {
      floor(a);
      // a half placed next to a single chest pulls it into a pair, on either side and for either facing
      a.set(1, 1, 1, 'chest[facing=north]'); a.set(2, 1, 1, 'chest[facing=north,type=left]');
      a.set(5, 1, 1, 'chest[facing=north]'); a.set(4, 1, 1, 'chest[facing=north,type=right]');
      a.set(7, 1, 1, 'chest[facing=south]'); a.set(8, 1, 1, 'chest[facing=south,type=right]');
      a.set(11, 1, 1, 'chest[facing=north]'); a.set(12, 1, 1, 'chest[facing=north,type=right]');
      a.set(15, 1, 1, 'chest[facing=west]'); a.set(15, 1, 2, 'chest[facing=west,type=left]'); a.set(17, 1, 1, 'chest[facing=east]'); a.set(17, 1, 2, 'chest[facing=east,type=left]');
      // pairs that lose a half
      a.set(1, 1, 4, 'chest[facing=east,type=left]'); a.set(1, 1, 5, 'chest[facing=east,type=right]'); a.set(1, 1, 5, 'air');
      a.set(4, 1, 4, 'chest[facing=west,type=left]'); a.set(4, 1, 3, 'chest[facing=west,type=right]'); a.set(4, 1, 4, 'stone');
      // other facings and other kinds of chest do not join
      a.set(7, 1, 4, 'chest[facing=north]'); a.set(8, 1, 4, 'chest[facing=east,type=left]');
      a.set(10, 1, 4, 'trapped_chest[facing=north]'); a.set(11, 1, 4, 'chest[facing=north,type=left]');
      a.set(13, 1, 4, 'trapped_chest[facing=north]'); a.set(14, 1, 4, 'trapped_chest[facing=north,type=left]');
      // copper chests: a half takes over the oxidation and wax of its partner
      a.set(1, 1, 8, 'copper_chest[facing=north]'); a.set(2, 1, 8, 'oxidized_copper_chest[facing=north,type=left]');
      a.set(5, 1, 8, 'waxed_copper_chest[facing=north]'); a.set(6, 1, 8, 'exposed_copper_chest[facing=north,type=left]');
      a.set(9, 1, 8, 'weathered_copper_chest[facing=south]'); a.set(10, 1, 8, 'waxed_oxidized_copper_chest[facing=south,type=right]');
      // three in a row, the middle one last
      a.set(13, 1, 8, 'chest[facing=north,type=left]'); a.set(15, 1, 8, 'chest[facing=north]'); a.set(14, 1, 8, 'chest[facing=north]');
      a.set(17, 1, 8, 'ender_chest[facing=north]'); a.set(18, 1, 8, 'ender_chest[facing=north]');
    },
  },

  // ---------------- pistons
  {
    name: 'piston_push', times: [1, 2, 3, 4, 6],
    build: (a) => {
      floor(a);
      // one block; three blocks upwards; twelve blocks (the most a piston moves); thirteen; obsidian at the end of the line
      a.set(2, 1, 1, 'piston[facing=east]'); a.set(3, 1, 1, 'stone'); a.set(1, 1, 1, 'redstone_block');
      a.set(2, 1, 3, 'piston[facing=up]'); a.set(2, 2, 3, 'stone'); a.set(2, 3, 3, 'dirt'); a.set(2, 4, 3, 'glass'); a.set(1, 1, 3, 'redstone_block');
      a.set(2, 1, 5, 'piston[facing=east]'); a.fill(3, 1, 5, 14, 1, 5, 'stone'); a.set(1, 1, 5, 'redstone_block');
      a.set(2, 1, 7, 'piston[facing=east]'); a.fill(3, 1, 7, 15, 1, 7, 'stone'); a.set(1, 1, 7, 'redstone_block');
      a.set(2, 1, 9, 'piston[facing=east]'); a.set(3, 1, 9, 'stone'); a.set(4, 1, 9, 'obsidian'); a.set(1, 1, 9, 'redstone_block');
      // a block with a torch on top and a lever on its side; a flower in the way; a chest in the way
      a.set(2, 1, 11, 'piston[facing=east]'); a.set(3, 1, 11, 'stone'); a.set(3, 2, 11, 'torch'); a.set(3, 1, 12, 'lever[face=wall,facing=south]'); a.set(1, 1, 11, 'redstone_block');
      a.set(4, 0, 14, 'grass_block'); a.set(4, 1, 14, 'dandelion'); a.set(2, 1, 14, 'piston[facing=east]'); a.set(3, 1, 14, 'stone'); a.set(1, 1, 14, 'redstone_block');
      a.set(2, 1, 16, 'piston[facing=east]'); a.set(3, 1, 16, 'stone'); a.set(4, 1, 16, 'chest'); a.set(1, 1, 16, 'redstone_block');
      // a flower right in front of the piston, and a piston with nothing in front
      a.set(8, 0, 18, 'grass_block'); a.set(8, 1, 18, 'poppy'); a.set(7, 1, 18, 'piston[facing=east]'); a.set(6, 1, 18, 'redstone_block');
      a.set(12, 1, 18, 'sticky_piston[facing=east]'); a.set(11, 1, 18, 'redstone_block');
      // downwards and the other horizontal ways
      a.set(18, 5, 1, 'piston[facing=down]'); a.set(18, 4, 1, 'stone'); a.set(18, 3, 1, 'dirt'); a.set(18, 6, 1, 'redstone_block');
      a.set(18, 1, 5, 'piston[facing=west]'); a.set(17, 1, 5, 'stone'); a.set(19, 1, 5, 'redstone_block');
      a.set(18, 1, 9, 'piston[facing=north]'); a.set(18, 1, 8, 'stone'); a.set(18, 1, 10, 'redstone_block');
      a.set(18, 1, 12, 'piston[facing=south]'); a.set(18, 1, 13, 'stone'); a.set(18, 1, 11, 'redstone_block');
      // glazed terracotta can be pushed; pistons push pistons that are in; an extended piston stays
      a.set(10, 1, 9, 'piston[facing=east]'); a.set(11, 1, 9, 'white_glazed_terracotta'); a.set(9, 1, 9, 'redstone_block');
      a.set(10, 1, 11, 'piston[facing=east]'); a.set(11, 1, 11, 'piston[facing=up]'); a.set(12, 1, 11, 'sticky_piston[facing=west]'); a.set(9, 1, 11, 'redstone_block');
      a.set(13, 1, 14, 'redstone_block'); a.set(12, 1, 14, 'piston[facing=north,extended=true]'); a.set(12, 1, 13, 'piston_head[facing=north]');
      a.set(10, 1, 14, 'piston[facing=east]'); a.set(11, 1, 14, 'stone'); a.set(9, 1, 14, 'redstone_block');
      // power from above, from below and from the side
      a.set(8, 2, 1, 'piston[facing=east]'); a.set(9, 2, 1, 'stone'); a.set(8, 3, 1, 'redstone_block');
      a.set(12, 2, 1, 'piston[facing=east]'); a.set(13, 2, 1, 'stone'); a.set(12, 1, 1, 'redstone_block');
      a.set(8, 1, 3, 'piston[facing=east]'); a.set(9, 1, 3, 'stone'); a.set(8, 1, 4, 'redstone_block');
    },
  },
  {
    name: 'piston_pulse', times: [2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 13, 14, 16, 17, 18, 20],
    build: (a) => {
      floor(a);
      // a repeater turns a signal that came and went at once into a pulse as long as its delay: 2, 4, 6 and 8 ticks.
      // Sticky pistons with a block: the shortest pulse leaves the block out, the others bring it back
      for (let d = 1; d <= 4; d++) {
        const z = d * 2 - 1;
        a.set(1, 1, z, 'redstone_wire'); a.set(2, 1, z, `repeater[facing=west,delay=${d}]`); a.set(3, 1, z, 'sticky_piston[facing=east]'); a.set(4, 1, z, 'stone');
        a.set(0, 1, z, 'redstone_block'); a.set(0, 1, z, 'air');
      }
      // plain pistons, and a sticky piston pulling a line of two (only the first comes back)
      for (let d = 1; d <= 2; d++) {
        const z = 7 + d * 2;
        a.set(1, 1, z, 'redstone_wire'); a.set(2, 1, z, `repeater[facing=west,delay=${d}]`); a.set(3, 1, z, 'piston[facing=east]'); a.set(4, 1, z, 'stone');
        a.set(0, 1, z, 'redstone_block'); a.set(0, 1, z, 'air');
      }
      a.set(1, 1, 13, 'redstone_wire'); a.set(2, 1, 13, 'repeater[facing=west,delay=3]'); a.set(3, 1, 13, 'sticky_piston[facing=east]'); a.set(4, 1, 13, 'stone'); a.set(5, 1, 13, 'dirt');
      a.set(0, 1, 13, 'redstone_block'); a.set(0, 1, 13, 'air');
      // an observer gives two ticks
      a.set(2, 1, 15, 'observer[facing=west]'); a.set(3, 1, 15, 'sticky_piston[facing=east]'); a.set(4, 1, 15, 'stone'); a.set(1, 1, 15, 'stone');
      a.set(2, 1, 17, 'observer[facing=west]'); a.set(3, 1, 17, 'piston[facing=east]'); a.set(4, 1, 17, 'stone'); a.set(1, 1, 17, 'stone');
      // sticky pistons facing up and down with a block, 6 ticks
      a.set(11, 1, 1, 'redstone_wire'); a.set(12, 1, 1, 'repeater[facing=west,delay=3]'); a.set(13, 1, 1, 'sticky_piston[facing=up]'); a.set(13, 2, 1, 'stone');
      a.set(10, 1, 1, 'redstone_block'); a.set(10, 1, 1, 'air');
      a.set(11, 4, 4, 'stone'); a.set(12, 4, 4, 'stone'); a.set(11, 5, 4, 'redstone_wire'); a.set(12, 5, 4, 'repeater[facing=west,delay=3]'); a.set(13, 5, 4, 'sticky_piston[facing=down]'); a.set(13, 4, 4, 'stone');
      a.set(10, 5, 4, 'redstone_block'); a.set(10, 5, 4, 'air');
      // a sticky piston does not pull glazed terracotta, an extended piston or obsidian; it pulls a piston that is in
      const pull = (z: number, block: string, more?: () => void) => {
        a.set(11, 1, z, 'redstone_wire'); a.set(12, 1, z, 'repeater[facing=west,delay=2]'); a.set(13, 1, z, 'sticky_piston[facing=east]'); a.set(14, 1, z, 'stone'); a.set(15, 1, z, block);
        if (more) more();
        a.set(10, 1, z, 'redstone_block'); a.set(10, 1, z, 'air');
      };
      pull(7, 'white_glazed_terracotta'); pull(9, 'piston[facing=up]'); pull(11, 'slime_block'); pull(13, 'honey_block');
    },
  },
  {
    name: 'piston_slime', times: [8, 9, 10, 11, 12, 16, 17, 18, 19, 20],
    build: (a) => {
      // on obsidian, or the slime would take the floor along
      floor(a, 'obsidian');
      const pulse = (x: number, y: number, z: number) => {
        if (y > 1) a.fill(x - 3, y - 1, z, x - 1, y - 1, z, 'obsidian');
        a.set(x - 2, y, z, 'redstone_wire'); a.set(x - 1, y, z, 'repeater[facing=west,delay=4]'); a.set(x - 3, y, z, 'redstone_block'); a.set(x - 3, y, z, 'air');
      };
      // a slime block takes the blocks on its sides and in front along and brings them back; glazed terracotta stays
      a.set(4, 1, 2, 'sticky_piston[facing=east]'); a.set(5, 1, 2, 'slime_block'); a.set(5, 2, 2, 'stone'); a.set(5, 1, 3, 'dirt'); a.set(6, 1, 2, 'glass'); a.set(5, 1, 1, 'white_glazed_terracotta');
      pulse(4, 1, 2);
      // slime and honey do not hold each other; what sits on the honey goes with the honey
      a.set(4, 1, 6, 'sticky_piston[facing=east]'); a.set(5, 1, 6, 'slime_block'); a.set(5, 1, 7, 'honey_block'); a.set(5, 2, 7, 'stone'); a.set(5, 2, 6, 'dirt');
      pulse(4, 1, 6);
      // three slime blocks with four blocks in front of each are fifteen: too many. With two blocks each they are nine
      a.set(4, 1, 10, 'sticky_piston[facing=east]'); a.fill(5, 1, 10, 5, 3, 10, 'slime_block'); a.fill(6, 1, 10, 9, 3, 10, 'stone');
      pulse(4, 1, 10);
      a.set(4, 1, 13, 'sticky_piston[facing=east]'); a.fill(5, 1, 13, 5, 3, 13, 'slime_block'); a.fill(6, 1, 13, 7, 3, 13, 'stone');
      pulse(4, 1, 13);
      // obsidian next to the slime stays behind; obsidian in front of a block that the slime takes along stops everything
      a.set(4, 1, 17, 'sticky_piston[facing=east]'); a.set(5, 1, 17, 'slime_block'); a.set(5, 2, 17, 'obsidian'); a.set(5, 1, 18, 'stone');
      pulse(4, 1, 17);
      a.set(14, 1, 2, 'sticky_piston[facing=east]'); a.set(15, 1, 2, 'slime_block'); a.set(15, 2, 2, 'stone'); a.set(16, 2, 2, 'obsidian');
      pulse(14, 1, 2);
      // a slime block pushed upwards with blocks around it, and a row of slime blocks pushed sideways (they pull each other)
      a.set(14, 1, 6, 'sticky_piston[facing=up]'); a.set(14, 2, 6, 'slime_block'); a.set(15, 2, 6, 'stone'); a.set(13, 2, 6, 'dirt'); a.set(14, 2, 7, 'glass'); a.set(14, 3, 6, 'stone');
      pulse(14, 1, 6);
      a.set(14, 1, 10, 'sticky_piston[facing=east]'); a.set(15, 1, 10, 'stone'); a.set(15, 1, 11, 'slime_block'); a.set(15, 1, 12, 'slime_block'); a.set(15, 2, 12, 'stone');
      pulse(14, 1, 10);
      // a plain piston pushing slime with a block behind the slime (it comes along) and honey with a block on top
      a.set(14, 1, 15, 'piston[facing=south]'); a.set(14, 1, 16, 'stone'); a.set(14, 1, 17, 'slime_block'); a.set(15, 1, 17, 'stone'); a.set(13, 1, 17, 'honey_block'); a.set(13, 2, 17, 'dirt');
      a.set(14, 1, 14, 'redstone_block');
    },
  },
  {
    name: 'piston_redstone', times: [1, 2, 3, 4, 5, 6, 7, 8, 10],
    build: (a) => {
      floor(a);
      // a redstone block pushed away from one lamp and up to another and to dust
      a.set(4, 1, 2, 'redstone_lamp'); a.set(5, 1, 2, 'redstone_lamp'); a.set(6, 1, 1, 'redstone_wire'); a.set(7, 1, 1, 'redstone_lamp');
      a.set(3, 1, 1, 'piston[facing=east]'); a.set(4, 1, 1, 'redstone_block'); a.set(2, 1, 1, 'redstone_block');
      // an observer watching the place a block is pushed into
      a.set(6, 1, 5, 'observer[facing=west]'); a.set(7, 1, 5, 'redstone_lamp'); a.set(3, 1, 5, 'piston[facing=east]'); a.set(4, 1, 5, 'stone'); a.set(2, 1, 5, 'redstone_block');
      // dust on a block that is pushed away, and dust beside the line
      a.set(3, 1, 8, 'piston[facing=east]'); a.set(4, 1, 8, 'stone'); a.set(4, 2, 8, 'redstone_wire'); a.set(5, 1, 9, 'redstone_wire'); a.set(4, 1, 9, 'redstone_wire'); a.set(2, 1, 8, 'redstone_block');
      // a piston pushes a redstone block next to a second piston
      a.set(3, 1, 12, 'piston[facing=east]'); a.set(4, 1, 12, 'redstone_block'); a.set(5, 1, 13, 'piston[facing=south]'); a.set(5, 1, 14, 'stone'); a.set(4, 1, 13, 'sticky_piston[facing=south,extended=true]'); a.set(4, 1, 14, 'piston_head[facing=south,type=sticky]'); a.set(4, 1, 15, 'dirt');
      a.set(2, 1, 12, 'redstone_block');
      // a repeater and a torch in the way are broken; a lever on the pushed block comes off
      a.set(12, 1, 1, 'piston[facing=east]'); a.set(13, 1, 1, 'stone'); a.set(14, 1, 1, 'repeater[facing=north]'); a.set(11, 1, 1, 'redstone_block');
      a.set(12, 1, 4, 'piston[facing=east]'); a.set(13, 1, 4, 'stone'); a.set(13, 2, 4, 'lever[face=floor,powered=true]'); a.set(13, 1, 5, 'redstone_lamp'); a.set(11, 1, 4, 'redstone_block');
      // pistons in a row, each one powered by the redstone block the one before pushes
      a.set(12, 1, 8, 'piston[facing=east]'); a.set(13, 1, 8, 'redstone_block'); a.set(14, 1, 9, 'piston[facing=south]'); a.set(14, 1, 10, 'redstone_block'); a.set(13, 1, 11, 'piston[facing=west]'); a.set(12, 1, 11, 'stone');
      a.set(11, 1, 8, 'redstone_block');
      // a pressure plate and a button on pushed blocks, dust powered by a block that leaves
      a.set(12, 1, 14, 'piston[facing=east]'); a.set(13, 1, 14, 'stone'); a.set(13, 2, 14, 'stone_pressure_plate'); a.set(14, 1, 14, 'stone'); a.set(14, 1, 15, 'stone_button[face=wall,facing=south]'); a.set(11, 1, 14, 'redstone_block');
    },
  },
  {
    name: 'piston_qc', times: [1, 2, 3, 4],
    build: (a) => {
      floor(a);
      // power that reaches the block above the piston counts, but the piston only looks when something next to it changes
      a.set(3, 1, 2, 'piston[facing=east]'); a.set(4, 1, 2, 'stone'); a.set(3, 3, 2, 'redstone_block');
      a.set(3, 1, 5, 'piston[facing=east]'); a.set(4, 1, 5, 'stone'); a.set(3, 3, 5, 'redstone_block'); a.set(3, 1, 6, 'stone');
      a.set(3, 1, 8, 'piston[facing=east]'); a.set(4, 1, 8, 'stone'); a.set(2, 2, 8, 'redstone_block');
      a.set(3, 1, 11, 'piston[facing=east]'); a.set(4, 1, 11, 'stone'); a.set(2, 2, 11, 'redstone_block'); a.set(3, 1, 12, 'stone');
      // a redstone block on the face of a piston does nothing, two above it it does (after an update)
      a.set(9, 1, 2, 'piston[facing=up]'); a.set(9, 2, 2, 'redstone_block'); a.set(9, 1, 3, 'stone');
      a.set(9, 1, 6, 'piston[facing=up]'); a.set(9, 3, 6, 'redstone_block'); a.set(9, 1, 7, 'stone');
      // a piston that was held out by such power goes back in at the next update
      a.set(9, 3, 10, 'redstone_block'); a.set(9, 1, 10, 'piston[facing=east,extended=true]'); a.set(10, 1, 10, 'piston_head[facing=east]'); a.set(9, 3, 10, 'air');
      a.set(9, 3, 13, 'redstone_block'); a.set(9, 1, 13, 'piston[facing=east,extended=true]'); a.set(10, 1, 13, 'piston_head[facing=east]'); a.set(9, 3, 13, 'air'); a.set(9, 1, 14, 'stone');
      // dust running over the block above
      a.set(14, 1, 2, 'piston[facing=east]'); a.set(15, 1, 2, 'stone'); a.set(14, 2, 3, 'stone'); a.set(14, 3, 3, 'redstone_wire'); a.set(14, 3, 2, 'redstone_wire'); a.set(14, 3, 4, 'redstone_block'); a.set(13, 1, 2, 'stone');
    },
  },
  {
    name: 'piston_break', times: [0, 1, 2, 3, 4],
    build: (a) => {
      floor(a);
      // pistons set up extended and powered; then the base, the head or the power is taken away
      const out = (x: number, z: number, sticky: boolean) => { a.set(x - 1, 1, z, 'redstone_block'); a.set(x, 1, z, `${sticky ? 'sticky_' : ''}piston[facing=east,extended=true]`); a.set(x + 1, 1, z, `piston_head[facing=east,type=${sticky ? 'sticky' : 'normal'}]`); };
      out(3, 2, false); a.set(3, 1, 2, 'air');
      out(3, 5, false); a.set(4, 1, 5, 'air');
      out(3, 8, true); a.set(5, 1, 8, 'stone'); a.set(2, 1, 8, 'air');
      out(3, 11, false); a.set(5, 1, 11, 'stone'); a.set(2, 1, 11, 'air');
      // a head of the wrong kind, a head without a base, a base turned into another block
      a.set(2, 1, 14, 'redstone_block'); a.set(3, 1, 14, 'piston[facing=east,extended=true]'); a.set(4, 1, 14, 'piston_head[facing=east,type=sticky]'); a.set(4, 1, 15, 'stone');
      a.set(4, 1, 17, 'piston_head[facing=east]'); a.set(4, 1, 18, 'stone');
      out(10, 2, false); a.set(10, 1, 2, 'stone');
      out(10, 5, true); a.set(10, 1, 5, 'piston[facing=east,extended=true]');
      // the head is replaced by a block, and the base is told
      out(10, 8, false); a.set(11, 1, 8, 'stone');
      // an extended piston that loses power while a block was put where its head is not: retracts all the same
      out(10, 11, true); a.set(12, 1, 11, 'slime_block'); a.set(13, 1, 11, 'stone'); a.set(12, 2, 11, 'dirt'); a.set(9, 1, 11, 'air');
    },
  },

  // ---------------- containers: hoppers, droppers and what comparators read (the items are block entity data)
  {
    name: 'hopper_chain', times: [1, 2, 3, 4, 8, 9, 10, 11, 12, 16, 17, 18, 19, 20, 24, 25, 26, 27, 28, 32, 33, 34, 40, 48, 60],
    build: (a) => {
      floor(a);
      const item = (id: string, count: number, slot = 0) => `{Slot:${slot}b,id:"minecraft:${id}",count:${count}}`;
      // a comparator with dust behind it shows whether the container holds anything (1 for one item, 0 for none)
      const probe = (x: number, y: number, z: number) => { if (y > 1) a.fill(x, y - 1, z + 1, x, y - 1, z + 2, 'stone'); a.set(x, y, z + 1, 'comparator[facing=north]'); a.set(x, y, z + 2, 'redstone_wire'); };
      // chest -> hopper -> hopper -> hopper -> chest, the hoppers put down upstream first
      const chain = (z: number, order: number[], n: number) => {
        a.set(2, 2, z, `chest[facing=north]{Items:[${item('stone', n)}]}`);
        for (const k of order) a.set(2 + k, 1, z, 'hopper[facing=east]');
        a.set(5, 1, z, 'chest[facing=north]');
        for (let x = 2; x <= 5; x++) probe(x, 1, z);
      };
      chain(1, [0, 1, 2], 3);
      // the same with the hoppers put down downstream first: every hand-over takes a tick less
      chain(5, [2, 1, 0], 3);
      // a hopper that starts with items passes them on from the first tick; a hopper pointing down into a chest
      a.set(9, 1, 9, 'hopper[facing=east]'); a.set(10, 1, 9, 'chest[facing=north]'); a.set(8, 1, 9, `hopper[facing=east]{Items:[${item('dirt', 5)}]}`);
      for (let x = 8; x <= 10; x++) probe(x, 1, 9);
      a.set(14, 3, 9, `hopper[facing=down]{Items:[${item('dirt', 2)}]}`); a.set(14, 2, 9, 'hopper[facing=down]'); a.set(14, 1, 9, 'chest[facing=north]');
      for (let y = 1; y <= 3; y++) probe(14, y, 9);
      // a locked hopper keeps its items; one that is unlocked later (a repeater's pulse ends) starts then
      a.set(2, 1, 13, `hopper[facing=east]{Items:[${item('stone', 4)}]}`); a.set(3, 1, 13, 'chest[facing=north]'); a.set(2, 2, 13, 'redstone_block'); probe(2, 1, 13); probe(3, 1, 13);
      a.set(8, 1, 13, 'chest[facing=north]'); a.set(7, 1, 13, `hopper[facing=east]{Items:[${item('stone', 4)}]}`); probe(7, 1, 13); probe(8, 1, 13);
      a.set(5, 1, 13, 'redstone_wire'); a.set(6, 1, 13, 'repeater[facing=west,delay=4]'); a.set(4, 1, 13, 'redstone_block'); a.set(4, 1, 13, 'air');
      // two hoppers feeding each other: the item goes round
      a.set(12, 1, 13, `hopper[facing=east]{Items:[${item('stone', 1)}]}`); a.set(13, 1, 13, 'hopper[facing=west]'); probe(12, 1, 13); probe(13, 1, 13);
      // a hopper under a chest and over a chest: it pulls and pushes in the same turn
      a.set(17, 3, 13, `chest[facing=north]{Items:[${item('stone', 6)}]}`); a.set(17, 2, 13, 'hopper[facing=down]'); a.set(17, 1, 13, 'chest[facing=north]'); probe(17, 1, 13); probe(17, 2, 13);
    },
  },
  {
    name: 'hopper_signal', times: [0, 2, 4, 5, 6, 7, 8, 10, 12, 16],
    build: (a) => {
      floor(a);
      const item = (id: string, count: number, slot = 0) => `{Slot:${slot}b,id:"minecraft:${id}",count:${count}}`;
      const stacks = (id: string, n: number, per: number) => Array.from({ length: n }, (_, i) => item(id, per, i)).join(',');
      const read = (x: number, z: number, block: string) => { a.set(x, 1, z, block); a.set(x, 1, z + 1, 'comparator[facing=north]'); for (let k = 2; k <= 3; k++) a.set(x, 1, z + k, 'redstone_wire'); };
      // how full: a chest with 0, 1, 2, 13, 14 and 27 full stacks, one item, pearls (16 to a stack), a sword (1 to a stack)
      [0, 1, 2, 13, 14, 27].forEach((n, i) => read(1 + i * 2, 1, n ? `chest[facing=north]{Items:[${stacks('stone', n, 64)}]}` : 'chest[facing=north]'));
      read(13, 1, `chest[facing=north]{Items:[${item('stone', 1)}]}`); read(15, 1, `chest[facing=north]{Items:[${stacks('ender_pearl', 4, 16)}]}`); read(17, 1, `chest[facing=north]{Items:[${item('iron_sword', 1)},${item('stone', 32, 1)}]}`);
      // hoppers (5 slots), droppers and dispensers (9), barrels (27)
      read(1, 6, `hopper[facing=down,enabled=false]{Items:[${item('stone', 22)}]}`); read(3, 6, `hopper[facing=down,enabled=false]{Items:[${item('stone', 23)}]}`); read(5, 6, `hopper[facing=down,enabled=false]{Items:[${stacks('stone', 5, 64)}]}`);
      read(7, 6, `dropper[facing=up]{Items:[${stacks('stone', 4, 64)}]}`); read(9, 6, `dispenser[facing=up]{Items:[${stacks('stone', 9, 64)}]}`); read(11, 6, `barrel[facing=up]{Items:[${stacks('stone', 7, 64)}]}`);
      // a chest that cannot open (a block on its lid) reads as empty; a double chest counts both halves, from either side
      read(13, 6, `chest[facing=north]{Items:[${stacks('stone', 27, 64)}]}`); a.set(13, 2, 6, 'stone');
      a.set(16, 1, 6, `chest[facing=north,type=left]{Items:[${stacks('stone', 27, 64)}]}`); a.set(15, 1, 6, 'chest[facing=north,type=right]');
      a.set(15, 1, 7, 'comparator[facing=north]'); a.set(15, 1, 8, 'redstone_wire'); a.set(16, 1, 7, 'comparator[facing=north]'); a.set(16, 1, 8, 'redstone_wire');
      // through a solid block; a trapped chest nobody looks into gives nothing
      a.set(1, 1, 11, `chest[facing=north]{Items:[${stacks('stone', 27, 64)}]}`); a.set(1, 1, 12, 'stone'); a.set(1, 1, 13, 'comparator[facing=north]'); a.set(1, 1, 14, 'redstone_wire');
      a.set(3, 1, 11, 'trapped_chest[facing=north]'); a.set(3, 1, 12, 'redstone_wire'); a.set(4, 1, 11, 'redstone_wire');
      // droppers: one item into the container in front four ticks after the power arrives, one per rising edge
      a.set(6, 1, 11, `dropper[facing=east]{Items:[${item('stone', 3)}]}`); a.set(7, 1, 11, 'chest[facing=north]'); a.set(7, 1, 12, 'comparator[facing=north]'); a.set(7, 1, 13, 'redstone_wire'); a.set(6, 1, 12, 'comparator[facing=north]'); a.set(6, 1, 13, 'redstone_wire');
      a.set(6, 2, 11, 'redstone_block');
      // power next to the block above the dropper counts too (and needs an update to be noticed)
      a.set(10, 1, 11, `dropper[facing=east]{Items:[${item('stone', 1)}]}`); a.set(11, 1, 11, 'chest[facing=north]'); a.set(11, 1, 12, 'comparator[facing=north]'); a.set(11, 1, 13, 'redstone_wire');
      a.set(10, 3, 11, 'redstone_block'); a.set(10, 1, 10, 'stone');
      // a dropper into a hopper into a chest; a dropper with nothing in it; a dropper facing a wall drops its item (the chest behind stays empty)
      a.set(14, 1, 11, `dropper[facing=east]{Items:[${item('stone', 1)}]}`); a.set(15, 1, 11, 'hopper[facing=east]'); a.set(16, 1, 11, 'chest[facing=north]');
      for (let x = 14; x <= 16; x++) { a.set(x, 1, 12, 'comparator[facing=north]'); a.set(x, 1, 13, 'redstone_wire'); }
      a.set(14, 2, 11, 'redstone_block');
      a.set(6, 1, 16, 'dropper[facing=east]'); a.set(6, 2, 16, 'redstone_block');
      // a hopper draining a dropper from below while it is triggered
      a.set(10, 2, 16, `dropper[facing=east]{Items:[${item('stone', 2)}]}`); a.set(10, 1, 16, 'hopper[facing=east]'); a.set(11, 1, 16, 'chest[facing=north]'); a.set(11, 1, 17, 'comparator[facing=north]'); a.set(11, 1, 18, 'redstone_wire');
    },
  },

  // ---------------- tripwire, bells, targets
  {
    name: 'tripwire', times: [0, 1, 2, 9, 10, 11, 12, 20, 21],
    build: (a) => {
      floor(a);
      // two hooks facing each other on blocks, with lamps behind them; the string goes down last
      const pair = (z: number, x0: number, x1: number) => {
        a.set(x0 - 1, 1, z, 'stone'); a.set(x1 + 1, 1, z, 'stone'); a.set(x0 - 2, 1, z, 'redstone_lamp'); a.set(x1 + 2, 1, z, 'redstone_lamp');
        a.set(x0, 1, z, 'tripwire_hook[facing=east]'); a.set(x1, 1, z, 'tripwire_hook[facing=west]');
      };
      const string = (z: number, x0: number, x1: number, state = 'tripwire') => { for (let x = x0; x <= x1; x++) a.set(x, 1, z, state); };
      // a whole line; a line with a gap; a line whose string is pressed down
      pair(1, 3, 7); string(1, 4, 6);
      pair(3, 3, 7); a.set(4, 1, 3, 'tripwire'); a.set(6, 1, 3, 'tripwire');
      pair(5, 3, 7); string(5, 4, 5); a.set(6, 1, 5, 'tripwire[powered=true]');
      // a piece of string taken out of a line: the hooks fire and let go ten ticks later; cut with shears (disarmed) nothing fires
      pair(7, 3, 7); string(7, 4, 6); a.set(5, 1, 7, 'air');
      pair(9, 3, 7); string(9, 4, 6); a.set(5, 1, 9, 'tripwire[disarmed=true,attached=true,east=true,west=true]'); a.set(5, 1, 9, 'air');
      // a hook taken away; the block behind a hook taken away; hooks right next to each other (too short); a long line
      pair(11, 3, 7); string(11, 4, 6); a.set(3, 1, 11, 'air');
      pair(13, 3, 7); string(13, 4, 6); a.set(8, 1, 13, 'air');
      pair(15, 3, 4);
      pair(17, 3, 18); string(17, 4, 17);
      // lines north to south, and string that crosses a line
      a.set(12, 1, 0, 'stone'); a.set(12, 1, 6, 'stone'); a.set(12, 1, 1, 'tripwire_hook[facing=south]'); a.set(12, 1, 5, 'tripwire_hook[facing=north]');
      for (let z = 2; z <= 4; z++) a.set(12, 1, z, 'tripwire');
      a.set(11, 1, 3, 'tripwire'); a.set(13, 1, 3, 'tripwire'); a.set(14, 1, 3, 'tripwire[powered=true]');
      // a hook that is put down powered with nothing to hold it; a bell that gets power; a target that is put down with a signal
      a.set(16, 1, 1, 'stone'); a.set(17, 1, 1, 'tripwire_hook[facing=east,powered=true,attached=true]'); a.set(15, 1, 1, 'redstone_lamp'); a.set(17, 1, 2, 'stone');
      a.set(16, 1, 5, 'bell[attachment=floor,facing=north]'); a.set(17, 1, 5, 'redstone_block');
      a.set(16, 1, 8, 'redstone_lamp'); a.set(17, 1, 8, 'target[power=9]'); a.set(18, 1, 8, 'redstone_wire');
      a.set(16, 1, 10, 'stone'); a.set(16, 1, 11, 'oak_button[face=wall,facing=south,powered=true]'); a.set(15, 1, 10, 'redstone_lamp');
    },
  },
  // ---------------- jukeboxes
  {
    name: 'jukebox', times: [1, 2, 3, 4, 5, 8, 9, 10, 12, 16, 20],
    build: (a) => {
      floor(a);
      const item = (id: string, count: number, slot = 0) => `{Slot:${slot}b,id:"minecraft:${id}",count:${count}}`;
      const hopper = (...items: string[]) => `hopper[facing=down]{Items:[${items.join(',')}]}`;
      // a jukebox with dust beside it and a comparator behind it, and something on top
      const juke = (x: number, z: number, top: string) => { a.set(x, 1, z, 'jukebox'); a.set(x + 1, 1, z, 'redstone_wire'); a.set(x, 1, z + 1, 'comparator[facing=north]'); a.set(x, 1, z + 2, 'redstone_wire'); a.set(x, 2, z, top); };
      // discs from a hopper: full power while they play, and each disc has its own number for comparators
      juke(1, 1, hopper(item('music_disc_13', 1))); juke(4, 1, hopper(item('music_disc_cat', 1))); juke(7, 1, hopper(item('music_disc_pigstep', 1)));
      // not a disc: it stays in the hopper; a disc behind something else in the hopper; two discs (one goes in)
      juke(10, 1, hopper(item('stone', 5))); juke(13, 1, hopper(item('stone', 1), item('music_disc_5', 1, 1))); juke(16, 1, hopper(item('music_disc_11', 1), item('music_disc_wait', 1, 1)));
      // a disc that is in the jukebox without having been put in (from the block's data) does not play, but can be read
      a.set(1, 1, 5, 'jukebox[has_record=true]{RecordItem:{id:"minecraft:music_disc_stal",count:1}}'); a.set(2, 1, 5, 'redstone_wire'); a.set(1, 1, 6, 'comparator[facing=north]'); a.set(1, 1, 7, 'redstone_wire');
      // a hopper below takes the disc out again if it has an empty slot: the hoppers made in either order, one with something in it, a full one
      const drain = (x: number, z: number, upperFirst: boolean, lower: string) => {
        a.set(x + 1, 1, z, 'stone'); a.set(x - 1, 1, z, 'stone'); a.set(x - 2, 1, z, 'stone');
        const up = () => a.set(x, 3, z, hopper(item('music_disc_13', 1))), low = () => a.set(x, 1, z, lower);
        if (upperFirst) up(); else low();
        a.set(x, 2, z, 'jukebox');
        if (upperFirst) low(); else up();
        a.set(x + 1, 2, z, 'redstone_wire'); a.set(x - 1, 2, z, 'comparator[facing=east]'); a.set(x - 2, 2, z, 'redstone_wire');
        a.set(x, 1, z + 1, 'comparator[facing=north]'); a.set(x, 1, z + 2, 'redstone_wire');
      };
      drain(6, 5, true, 'hopper[facing=down]'); drain(11, 5, false, 'hopper[facing=down]');
      drain(16, 5, true, hopper(item('stone', 1)));
      drain(6, 9, true, hopper(item('stone', 64), item('stone', 64, 1), item('stone', 64, 2), item('stone', 64, 3), item('stone', 1, 4)));
      // a dropper puts a disc in; what the signal of a jukebox does to a lamp, a repeater, a piston, and to dust behind a block
      a.set(1, 1, 13, `dropper[facing=east]{Items:[${item('music_disc_far', 1)}]}`); a.set(2, 1, 13, 'jukebox'); a.set(3, 1, 13, 'redstone_wire'); a.set(2, 1, 14, 'comparator[facing=north]'); a.set(2, 1, 15, 'redstone_wire');
      a.set(1, 2, 13, 'redstone_block');
      a.set(6, 1, 13, 'jukebox'); a.set(7, 1, 13, 'redstone_lamp'); a.set(6, 1, 14, 'repeater[facing=north]'); a.set(6, 1, 15, 'redstone_wire'); a.set(6, 2, 13, hopper(item('music_disc_13', 1)));
      a.set(10, 1, 13, 'jukebox'); a.set(11, 1, 13, 'piston[facing=east]'); a.set(12, 1, 13, 'glass'); a.set(10, 2, 13, hopper(item('music_disc_13', 1)));
      a.set(15, 1, 13, 'jukebox'); a.set(16, 1, 13, 'stone'); a.set(17, 1, 13, 'redstone_wire'); a.set(15, 1, 14, 'stone'); a.set(15, 1, 15, 'redstone_torch[lit=true]'); a.set(15, 2, 13, hopper(item('music_disc_13', 1)));
    },
  },
  // ---------------- rails
  {
    // rails find each other when they are placed (RailState): lines, bends, junctions, slopes, and what a signal does to a junction
    name: 'rail_shapes', times: [0, 1, 3],
    build: (a) => {
      floor(a);
      const line = (pts: [number, number][], y = 1, block = 'rail') => { for (const [x, z] of pts) a.set(x, y, z, block); };
      // a line laid eastwards, one laid southwards, the same with powered rails
      line([[1, 1], [2, 1], [3, 1], [4, 1]]); line([[6, 1], [6, 2], [6, 3]]); line([[8, 1], [9, 1], [10, 1]], 1, 'powered_rail'); line([[12, 1], [12, 2], [12, 3]], 1, 'detector_rail');
      // bends in every direction, laid from either end
      line([[1, 5], [2, 5], [2, 6], [2, 7]]); line([[4, 7], [4, 6], [4, 5], [5, 5]]); line([[8, 5], [7, 5], [7, 6], [7, 7]]); line([[10, 7], [10, 6], [10, 5], [11, 5], [11, 6]]);
      // a ring, a T (the fourth rail last), a crossing, and three in a row with one beside the middle
      line([[14, 5], [15, 5], [15, 6], [14, 6]]); line([[1, 10], [2, 10], [3, 10], [2, 11]]); line([[6, 10], [7, 10], [8, 10], [7, 9], [7, 11]]); line([[11, 9], [11, 10], [11, 11], [12, 10]]);
      // straight rails cannot bend: a powered rail beside a line, a line that meets one
      line([[14, 10], [15, 10], [16, 10]]); a.set(15, 1, 11, 'powered_rail'); line([[14, 13], [15, 13]], 1, 'activator_rail'); a.set(16, 1, 13, 'rail'); a.set(16, 1, 14, 'rail');
      // slopes: up eastwards, up northwards, a rail placed at the top first, a slope of powered rails
      a.set(3, 1, 14, 'stone'); a.set(4, 1, 14, 'stone'); a.set(4, 2, 14, 'stone'); line([[1, 14], [2, 14]]); a.set(3, 2, 14, 'rail'); a.set(4, 3, 14, 'rail');
      a.set(7, 1, 15, 'stone'); a.set(7, 2, 15, 'rail'); a.set(7, 1, 16, 'rail'); a.set(7, 1, 17, 'rail');
      a.set(10, 1, 15, 'stone'); a.set(10, 1, 16, 'powered_rail'); a.set(10, 2, 15, 'powered_rail'); a.set(10, 1, 17, 'powered_rail');
      // a rail that says which way it lies stays so only if nothing joins it
      a.set(1, 1, 17, 'rail[shape=east_west]'); a.set(3, 1, 17, 'rail[shape=south_east]'); a.set(3, 1, 18, 'rail');
      // a junction with a signal beside it bends the other way (three neighbours, signal source)
      line([[13, 16], [14, 16], [15, 16], [14, 17]]); a.set(14, 1, 15, 'redstone_block');
      line([[17, 16], [18, 16], [19, 16], [18, 17]]); a.set(18, 1, 15, 'lever[face=floor,facing=north,powered=true]');
      // a rail whose ground goes away drops; so does the top of a slope whose step goes
      a.set(18, 1, 1, 'rail'); a.set(18, 0, 1, 'air'); a.set(16, 1, 2, 'stone'); a.set(15, 1, 2, 'rail'); a.set(16, 2, 2, 'rail'); a.set(16, 1, 2, 'air');
    },
  },
  {
    // powered and activator rails: power runs along eight more rails of the same kind, up and down slopes, not round corners
    name: 'rail_power', times: [0, 1, 2, 3, 4, 6, 8, 10, 12],
    build: (a) => {
      floor(a);
      const row = (x0: number, x1: number, z: number, block: string) => { for (let x = x0; x <= x1; x++) a.set(x, 1, z, block); };
      // twelve in a row with the source at one end, in the middle, and none
      row(1, 12, 1, 'powered_rail'); a.set(0, 1, 1, 'redstone_block');
      row(1, 19, 3, 'powered_rail'); a.set(10, 1, 4, 'redstone_torch');
      row(1, 5, 5, 'activator_rail'); row(6, 10, 5, 'powered_rail'); a.set(0, 1, 5, 'redstone_block');
      // along a slope and over its top
      for (let i = 0; i < 4; i++) { if (i > 0) a.fill(2 + i, 1, 7, 2 + i, i, 7, 'stone'); a.set(2 + i, 1 + i, 7, 'powered_rail'); }
      a.set(1, 1, 7, 'powered_rail'); a.set(6, 4, 7, 'stone'); a.fill(6, 1, 7, 6, 3, 7, 'stone'); a.set(6, 4, 7, 'powered_rail'); a.fill(7, 1, 7, 7, 3, 7, 'stone'); a.set(7, 4, 7, 'powered_rail'); a.set(0, 1, 7, 'redstone_block');
      // power that comes late (a lever through repeaters) and power that goes (a torch that is switched off)
      row(4, 12, 9, 'powered_rail'); a.set(0, 1, 9, 'lever[face=floor,facing=north,powered=true]'); a.set(1, 1, 9, 'repeater[facing=west,delay=2]'); a.set(2, 1, 9, 'repeater[facing=west,delay=2]'); a.set(3, 1, 9, 'stone');
      row(4, 12, 11, 'activator_rail'); a.set(3, 1, 11, 'stone'); a.set(3, 2, 11, 'redstone_torch'); a.set(0, 1, 11, 'lever[face=floor,facing=north,powered=true]'); a.set(1, 1, 11, 'repeater[facing=west,delay=3]'); a.set(2, 1, 11, 'redstone_wire');
      // what a powered rail powers: nothing (it is no source); a detector rail without a cart is off; dust beside rails
      row(1, 3, 13, 'powered_rail'); a.set(0, 1, 13, 'redstone_block'); a.set(4, 1, 13, 'redstone_wire'); a.set(2, 1, 14, 'redstone_lamp');
      row(8, 10, 13, 'detector_rail'); a.set(11, 1, 13, 'redstone_wire'); a.set(9, 1, 14, 'redstone_lamp');
      // two lines side by side do not feed each other; a line across another one
      row(1, 6, 16, 'powered_rail'); row(1, 6, 17, 'powered_rail'); a.set(0, 1, 16, 'redstone_block');
      for (let z = 14; z <= 18; z++) a.set(15, 1, z, 'powered_rail'); row(13, 14, 16, 'powered_rail'); row(16, 17, 16, 'powered_rail'); a.set(15, 1, 13, 'redstone_block');
    },
  },
  // ---------------- fire (the oracle server has no player, so fire never spreads there: placement, survival and shapes only)
  {
    name: 'fire_place', times: [0, 1, 2, 5],
    build: (a) => {
      floor(a);
      // on stone; in the air with nothing (goes out at once); in the air beside planks, under planks, between leaves
      a.set(1, 1, 1, 'fire'); a.set(3, 3, 1, 'fire');
      a.set(5, 3, 1, 'oak_planks'); a.set(6, 3, 1, 'fire[east=false,west=true]');
      a.set(8, 4, 1, 'oak_planks'); a.set(8, 3, 1, 'fire[up=true]');
      a.set(10, 3, 1, 'oak_leaves[persistent=true]'); a.set(12, 3, 1, 'oak_leaves[persistent=true]'); a.set(11, 3, 1, 'fire');
      // soul fire: on soul sand and soul soil it stays, on stone it goes out
      a.set(14, 0, 1, 'soul_sand'); a.set(14, 1, 1, 'soul_fire'); a.set(16, 0, 1, 'soul_soil'); a.set(16, 1, 1, 'soul_fire'); a.set(18, 1, 1, 'soul_fire');
      // on netherrack, on wool, on glass (not a sturdy top for fire? glass is sturdy), on a slab top and a bottom slab
      a.set(1, 0, 4, 'netherrack'); a.set(1, 1, 4, 'fire'); a.set(3, 0, 4, 'white_wool'); a.set(3, 1, 4, 'fire'); a.set(5, 0, 4, 'glass'); a.set(5, 1, 4, 'fire');
      a.set(7, 1, 4, 'stone_slab[type=bottom]'); a.set(7, 2, 4, 'fire'); a.set(9, 1, 4, 'oak_slab[type=top]'); a.set(9, 2, 4, 'fire');
      // the ground goes: fire on its own goes too; fire with planks beside it stays and clings; ground goes under soul fire
      a.set(1, 1, 7, 'stone'); a.set(1, 2, 7, 'fire'); a.set(1, 1, 7, 'air');
      a.set(3, 1, 7, 'stone'); a.set(4, 2, 7, 'oak_planks'); a.set(3, 2, 7, 'fire'); a.set(3, 1, 7, 'air');
      a.set(6, 0, 7, 'soul_sand'); a.set(6, 1, 7, 'soul_fire'); a.set(6, 0, 7, 'stone');
      // what burns comes and goes around fire on the ground: it keeps no faces; in the air it takes them on and off
      a.set(9, 1, 7, 'fire'); a.set(10, 1, 7, 'oak_planks');
      a.set(12, 2, 7, 'oak_planks'); a.set(13, 2, 7, 'fire[west=true]'); a.set(13, 3, 7, 'oak_log'); a.set(13, 2, 8, 'white_wool'); a.set(12, 2, 7, 'air');
      // fire that ages keeps its age through a shape update; soul sand put under fire turns it to soul fire
      a.set(15, 1, 7, 'fire[age=7]'); a.set(16, 1, 7, 'oak_planks');
      a.set(18, 1, 7, 'fire[age=3]'); a.set(18, 0, 7, 'soul_sand');
      // water flows over fire
      a.set(1, 1, 10, 'fire'); a.set(2, 1, 10, 'fire'); a.set(0, 1, 10, 'water');
      // a dispenser with flint and steel: fire in front on stone; nothing in the air; a campfire is lit; planks in front: a dry click
      a.set(4, 1, 10, 'dispenser[facing=east]{Items:[{Slot:0b,id:"minecraft:flint_and_steel",count:1}]}'); a.set(4, 2, 10, 'redstone_block');
      a.set(7, 2, 10, 'dispenser[facing=east]{Items:[{Slot:0b,id:"minecraft:flint_and_steel",count:1}]}'); a.set(7, 3, 10, 'redstone_block');
      a.set(10, 1, 10, 'dispenser[facing=east]{Items:[{Slot:0b,id:"minecraft:flint_and_steel",count:1}]}'); a.set(11, 1, 10, 'campfire[lit=false]'); a.set(10, 2, 10, 'redstone_block');
      a.set(13, 1, 10, 'dispenser[facing=east]{Items:[{Slot:0b,id:"minecraft:flint_and_steel",count:1}]}'); a.set(14, 1, 10, 'oak_planks'); a.set(13, 2, 10, 'redstone_block');
    },
  },
];
