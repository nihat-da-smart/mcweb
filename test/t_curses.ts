// Curse of Binding in the armour slots, Looting on equipment drops, the effect components of the curses.
import fs from 'node:fs';
import { ItemData } from '../src/shared/itemdata';
import { Items, Inventory, type ItemStack } from '../src/game/items';
import { Recipes } from '../src/game/recipes';
import { Enchantments } from '../src/game/enchant';
import { InventoryMenu, type MenuHost } from '../src/game/menu';
const data = JSON.parse(fs.readFileSync('public/gamedata.json', 'utf8'));
const items = new Items(new ItemData(JSON.parse(fs.readFileSync('public/itemdata.json', 'utf8'))), data.itemTags), recipes = new Recipes(data, items);
const ench = new Enchantments(data, items);
let fails = 0;
const check = (what: string, got: unknown, want: unknown) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fails++; console.log((ok ? 'ok   ' : 'FAIL ') + what + (ok ? '' : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`)); };
const rnd = { nextInt: (n: number) => Math.floor(Math.random() * n), nextFloat: () => Math.random() };
check('binding has prevent_armor_change', ench.has({ id: 'diamond_helmet', count: 1, ench: { binding_curse: 1 } }, 'prevent_armor_change'), true);
check('vanishing has prevent_equipment_drop', ench.has({ id: 'diamond_sword', count: 1, ench: { vanishing_curse: 1 } }, 'prevent_equipment_drop'), true);
check('sharpness has neither', ench.has({ id: 'diamond_sword', count: 1, ench: { sharpness: 5 } }, 'prevent_equipment_drop'), false);
const sword3: ItemStack = { id: 'diamond_sword', count: 1, ench: { looting: 3 } };
const ctx = { entity: 'zombie', attacker: 'player', directAttacker: 'player', damage: 'player', tool: sword3 };
check('looting III in the hand adds 0.03', +ench.equipmentDrops([[sword3, 'mainhand']], ctx, rnd, 0.085).toFixed(4), 0.115);
check('looting I adds 0.01', +ench.equipmentDrops([[{ id: 'diamond_sword', count: 1, ench: { looting: 1 } }, 'mainhand']], ctx, rnd, 0.085).toFixed(4), 0.095);
check('looting in the off hand does nothing', +ench.equipmentDrops([[sword3, 'offhand']], ctx, rnd, 0.085).toFixed(4), 0.085);
check('looting needs a player attacker', +ench.equipmentDrops([[sword3, 'mainhand']], { ...ctx, attacker: 'skeleton' }, rnd, 0.085).toFixed(4), 0.085);
for (const creative of [false, true]) {
  const inv = new Inventory(items, () => false), dropped: ItemStack[] = [];
  const host: MenuHost = { items, inventory: inv, give: (s) => inv.add(s), drop: (s) => { dropped.push({ ...s }); s.count = 0; }, creative: () => creative, bound: (s) => ench.has(s, 'prevent_armor_change') };
  inv.items[39] = { id: 'diamond_helmet', count: 1, ench: { binding_curse: 1 } };
  inv.items[38] = { id: 'iron_chestplate', count: 1 };
  const menu = new InventoryMenu(host, recipes), head = menu.slots.findIndex((s) => s.list === inv && s.slot === 39), chest = menu.slots.findIndex((s) => s.list === inv && s.slot === 38);
  menu.click(head, 0, 'pickup');
  check((creative ? 'creative' : 'survival') + ': click the bound helmet', [menu.carried?.id ?? null, inv.items[39]?.id ?? null], creative ? ['diamond_helmet', null] : [null, 'diamond_helmet']);
  if (creative) { menu.click(head, 0, 'pickup'); }
  menu.click(head, 0, 'quick_move'); check((creative ? 'creative' : 'survival') + ': shift click the bound helmet', inv.items[39]?.id ?? null, creative ? null : 'diamond_helmet');
  if (!creative) {
    menu.click(head, 0, 'swap'); check('survival: number key on the bound helmet', [inv.items[0]?.id ?? null, inv.items[39]?.id ?? null], [null, 'diamond_helmet']);
    menu.click(head, 1, 'throw'); check('survival: throwing the bound helmet', [dropped.length, inv.items[39]?.id ?? null], [0, 'diamond_helmet']);
    menu.click(chest, 0, 'pickup'); check('survival: the plain chestplate comes off', menu.carried?.id ?? null, 'iron_chestplate');
  }
}
console.log(fails ? fails + ' FAILED' : 'all ok');
