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
];
