// Suspicious stews: crafted with their effects, from loot and trades, the flowers of a mooshroom.
import fs from 'node:fs';
import { Blocks } from '../src/shared/blocks';
import { StateInfo } from '../src/shared/stateinfo';
import { ItemData } from '../src/shared/itemdata';
import { Items, type ItemStack } from '../src/game/items';
import { Recipes } from '../src/game/recipes';
import { Loot } from '../src/game/loot';
import { stewEffects, FLOWER_STEW } from '../src/game/stew';
const data = JSON.parse(fs.readFileSync('public/gamedata.json', 'utf8')), wg = JSON.parse(fs.readFileSync('public/worldgen.json', 'utf8'));
const blocks = new Blocks(JSON.parse(fs.readFileSync('public/blocks.json', 'utf8'))), info = new StateInfo(JSON.parse(fs.readFileSync('public/states.json', 'utf8')));
const items = new Items(new ItemData(JSON.parse(fs.readFileSync('public/itemdata.json', 'utf8'))), data.itemTags), recipes = new Recipes(data, items);
let fails = 0;
const check = (what: string, got: unknown, want: unknown) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fails++; console.log((ok ? 'ok   ' : 'FAIL ') + what + (ok ? '' : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`)); };
const st = (id: string, count = 1): ItemStack => ({ id, count });
const g: (ItemStack | null)[] = [st('bowl'), st('brown_mushroom'), st('red_mushroom'), st('allium'), null, null, null, null, null];
const r = recipes.craft(g, 3, 3);
check('allium stew', r && [r.result.id, stewEffects(r.result)], ['suspicious_stew', [{ id: 'fire_resistance', duration: 60 }]]);
check('allium stew component SNBT', r?.result.extra, { 'minecraft:suspicious_stew_effects': '[{duration:60,id:"minecraft:fire_resistance"}]' });
const g2: (ItemStack | null)[] = [st('bowl'), st('brown_mushroom'), st('red_mushroom'), st('dandelion'), null, null, null, null, null];
const r2 = recipes.craft(g2, 3, 3);
check('dandelion stew', r2 && stewEffects(r2.result), [{ id: 'saturation', duration: 7 }]);
// every flower of a mooshroom makes the same stew as its recipe
for (const [flower, e] of Object.entries(FLOWER_STEW)) {
  const rr = recipes.craft([st('bowl'), st('brown_mushroom'), st('red_mushroom'), st(flower), null, null, null, null, null], 3, 3);
  check('flower table matches the recipe: ' + flower, rr && stewEffects(rr.result), [e]);
}
// SetStewEffectFunction in the shipwreck supply chest: seconds times twenty
let seen = 0;
for (let seed = 0; seed < 40 && !seen; seed++) {
  let s = seed * 7919 + 13; const rng = { nextFloat: () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x80000000; }, nextInt: (n: number) => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s % n; } };
  const loot = new Loot(data, blocks, info, items, rng, () => 0, wg.blockTags);
  for (const it of loot.table('chests/shipwreck_supply', { x: 0, y: 0, z: 0 } as any)) if (it.id === 'suspicious_stew') { seen++; const e = stewEffects(it); check('shipwreck stew has one effect of 7 to 10 seconds (or saturation ticks)', e.length === 1 && (e[0].id === 'saturation' ? e[0].duration >= 7 && e[0].duration <= 10 : e[0].duration >= 140 && e[0].duration <= 200 && e[0].duration % 20 === 0), true); console.log('  ', JSON.stringify(e)); }
}
check('a shipwreck chest had a stew', seen > 0, true);
console.log(fails ? fails + ' FAILED' : 'all ok');
