// Crafting recipes, container clicks and block loot on the real game data.
import fs from 'node:fs';
import { Blocks } from '../src/shared/blocks';
import { StateInfo } from '../src/shared/stateinfo';
import { ItemData } from '../src/shared/itemdata';
import { Items, Inventory, type ItemStack } from '../src/game/items';
import { Recipes } from '../src/game/recipes';
import { Loot } from '../src/game/loot';
import { InventoryMenu, CraftingMenu, type MenuHost } from '../src/game/menu';
const data = JSON.parse(fs.readFileSync('public/gamedata.json', 'utf8')), wg = JSON.parse(fs.readFileSync('public/worldgen.json', 'utf8'));
const blocks = new Blocks(JSON.parse(fs.readFileSync('public/blocks.json', 'utf8'))), info = new StateInfo(JSON.parse(fs.readFileSync('public/states.json', 'utf8')));
const items = new Items(new ItemData(JSON.parse(fs.readFileSync('public/itemdata.json', 'utf8'))), data.itemTags), recipes = new Recipes(data, items);
let fails = 0;
const check = (what: string, got: unknown, want: unknown) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fails++; console.log((ok ? 'ok   ' : 'FAIL ') + what + (ok ? '' : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`)); };
const st = (id: string, count = 1): ItemStack => ({ id, count });
const grid = (w: number, h: number, cells: Record<number, string>) => { const g: (ItemStack | null)[] = new Array(w * h).fill(null); for (const k in cells) g[+k] = st(cells[k]); return g; };
const res = (g: (ItemStack | null)[], w: number, h: number) => { const r = recipes.craft(g, w, h); return r ? r.result.id + ' x' + r.result.count : null; };
check('log to planks', res(grid(2, 2, { 0: 'oak_log' }), 2, 2), 'oak_planks x4');
check('planks to sticks', res(grid(2, 2, { 1: 'birch_planks', 3: 'oak_planks' }), 2, 2), 'stick x4');
check('crafting table', res(grid(2, 2, { 0: 'oak_planks', 1: 'oak_planks', 2: 'spruce_planks', 3: 'oak_planks' }), 2, 2), 'crafting_table x1');
check('wooden pickaxe', res(grid(3, 3, { 0: 'oak_planks', 1: 'oak_planks', 2: 'oak_planks', 4: 'stick', 7: 'stick' }), 3, 3), 'wooden_pickaxe x1');
check('pickaxe needs the shape', res(grid(3, 3, { 0: 'oak_planks', 1: 'oak_planks', 2: 'oak_planks', 3: 'stick', 6: 'stick' }), 3, 3), null);
check('axe', res(grid(3, 3, { 0: 'cobblestone', 1: 'cobblestone', 3: 'cobblestone', 4: 'stick', 7: 'stick' }), 3, 3), 'stone_axe x1');
check('axe mirrored', res(grid(3, 3, { 1: 'cobblestone', 2: 'cobblestone', 5: 'cobblestone', 4: 'stick', 7: 'stick' }), 3, 3), 'stone_axe x1');
check('torch anywhere in the grid', res(grid(3, 3, { 5: 'coal', 8: 'stick' }), 3, 3), 'torch x4');
check('furnace', res(grid(3, 3, { 0: 'cobblestone', 1: 'cobblestone', 2: 'cobblestone', 3: 'cobblestone', 5: 'cobblestone', 6: 'cobblestone', 7: 'cobblestone', 8: 'cobblestone' }), 3, 3), 'furnace x1');
check('shapeless: flint and steel', res(grid(3, 3, { 2: 'flint', 6: 'iron_ingot' }), 3, 3), 'flint_and_steel x1');
check('bed', res(grid(3, 3, { 3: 'white_wool', 4: 'white_wool', 5: 'white_wool', 6: 'oak_planks', 7: 'birch_planks', 8: 'oak_planks' }), 3, 3), 'white_bed x1');
check('nothing', res(grid(3, 3, { 0: 'dirt', 8: 'stone' }), 3, 3), null);
check('cake leaves buckets', recipes.remainder('milk_bucket'), 'bucket');
{
  // a player with logs crafts planks by shift-clicking the result
  const inv = new Inventory(items, () => false), dropped: ItemStack[] = [];
  const host: MenuHost = { items, inventory: inv, give: (s) => inv.add(s), drop: (s) => { dropped.push({ ...s }); s.count = 0; }, creative: () => false };
  inv.items[0] = st('oak_log', 3);
  const menu = new InventoryMenu(host, recipes);
  menu.click(36, 0, 'pickup'); check('picked up the logs', menu.carried, st('oak_log', 3));
  menu.click(1, 1, 'pickup'); check('right click places one', [menu.carried?.count, menu.grid.items[0]?.count], [2, 1]);
  check('result shows planks', menu.result.items[0], st('oak_planks', 4));
  menu.click(1, 0, 'pickup'); check('left click places the rest', [menu.carried, menu.grid.items[0]?.count], [null, 3]);
  menu.click(0, 0, 'quick_move');
  check('shift click crafts everything', [menu.grid.items[0], inv.items.filter((s) => s).map((s) => s!.id + ' x' + s!.count)], [null, ['oak_planks x12']]);
  check('planks land in the hotbar from the right', inv.items[8], st('oak_planks', 12));
  // spread planks over the grid by dragging with the left button
  menu.click(44, 0, 'pickup');
  menu.click(-999, 0, 'quick_craft'); for (const s of [1, 2, 3, 4]) menu.click(s, 1, 'quick_craft'); menu.click(-999, 2, 'quick_craft');
  check('drag spreads evenly', [menu.grid.items.map((s) => s?.count), menu.carried], [[3, 3, 3, 3], null]);
  check('grid makes a crafting table', menu.result.items[0], st('crafting_table'));
  menu.click(0, 0, 'pickup'); check('take one table', [menu.carried, menu.grid.items.map((s) => s?.count)], [st('crafting_table'), [2, 2, 2, 2]]);
  menu.click(0, 0, 'pickup'); check('take a second onto the cursor', menu.carried, st('crafting_table', 2));
  menu.click(9, 0, 'pickup'); menu.click(1, 0, 'swap');
  check('number key moves the grid stack to the hotbar', [inv.items[0], menu.grid.items[0]], [st('oak_planks', 1), null]);
  menu.removed(); check('closing returns the grid', [inv.items.filter((s) => s).map((s) => s!.id + ' x' + s!.count).sort(), dropped.length], [['crafting_table x2', 'oak_planks x4'], 0]);
  // double click gathers
  inv.clear(); inv.items[9] = st('cobblestone', 10); inv.items[20] = st('cobblestone', 20); inv.items[3] = st('cobblestone', 5);
  const m2 = new CraftingMenu(host, recipes);
  m2.click(10, 0, 'pickup'); m2.click(10, 0, 'pickup_all'); check('double click gathers', m2.carried, st('cobblestone', 35));
  m2.click(-999, 1, 'pickup'); check('right click outside drops one', [m2.carried?.count, dropped.length], [34, 1]);
}
{
  const rng = { nextFloat: () => 0.5, nextInt: (n: number) => Math.floor(n / 2) };
  const loot = new Loot(data, blocks, info, items, rng, () => 0, wg.blockTags);
  const drops = (state: number, tool: string | null) => loot.blockDrops({ state, x: 0, y: 0, z: 0, tool: tool ? st(tool) : null, entity: true }).map((s) => s.id + ' x' + s.count);
  check('stone drops cobblestone', drops(blocks.id('stone'), 'wooden_pickaxe'), ['cobblestone x1']);
  check('grass block drops dirt', drops(blocks.id('grass_block'), null), ['dirt x1']);
  check('oak log', drops(blocks.id('oak_log'), null), ['oak_log x1']);
  check('wall torch drops a torch', drops(blocks.id('wall_torch'), null), ['torch x1']);
  check('door: lower half only', [drops(blocks.id('oak_door', { half: 'lower' }), null), drops(blocks.id('oak_door', { half: 'upper' }), null)], [['oak_door x1'], []]);
  check('double slab drops two', drops(blocks.id('oak_slab', { type: 'double' }), null), ['oak_slab x2']);
  check('leaves with shears', drops(blocks.id('oak_leaves'), 'shears'), ['oak_leaves x1']);
  check('leaves by hand (chance 0.5 fails every roll)', drops(blocks.id('oak_leaves'), null), []);
  check('glass drops nothing', drops(blocks.id('glass'), null), []);
  check('coal ore', drops(blocks.id('coal_ore'), 'wooden_pickaxe'), ['coal x1']);
  check('redstone ore', drops(blocks.id('redstone_ore'), 'iron_pickaxe'), ['redstone x5']);
  check('ripe wheat', drops(blocks.id('wheat', { age: '7' }), null).sort(), ['wheat x1', 'wheat_seeds x1']);
  check('young wheat', drops(blocks.id('wheat', { age: '3' }), null), ['wheat_seeds x1']);
  check('snow layers', drops(blocks.id('snow', { layers: '3' }), 'wooden_shovel'), ['snowball x3']);
  check('tall grass upper half', drops(blocks.id('tall_grass', { half: 'upper' }), null), []);
}
console.log(fails ? fails + ' FAILED' : 'all passed');
