// The commands that act on players and entities: /give, /clear, /effect, /enchant, /experience, /spawnpoint,
// /setworldspawn, /recipe, /advancement, /kill and /teleport, as the game's command classes run them.
import { itemPredicateTest } from '../itempred';
import type { ItemPredArg } from '../../brigadier';
import { compound, str, int, fromPlain } from '../tag';
import { stackOf } from '../itemnbt';
import { command, javaFloat, Tracker, type Cmd } from '../engine';
import { CmdError, wrapDegrees, type Vec3 } from '../source';
import { getEntities, getEntity, getPlayers, getPlayer, posOf, blockPosOf, rotOf, type Coords, type Rot, type Selector } from '../selector';
import type { Ent } from '../ents';
import type { ItemArg } from '../../brigadier';
import type { ItemStack } from '../../items';
import type { Mob } from '../../mobs/entity';
import type { AdvNode } from '../../advancements';
import type { EffectHolder } from '../../effects';
import { EFFECTS } from '../../effects';
import { plainText } from '../../snbt';
import { needEntity, needPlayer } from './core';
import { InventoryMenu } from '../../menu';
import { stackDisplay } from '../../survival';

const short = (id: string) => id.replace(/^minecraft:/, '');
/** ItemStack.getDisplayName: the name in brackets, in the colour of its rarity */
export function itemDisplay(c: Cmd, st: ItemStack): string { return stackDisplay(c.g, st); }
/** ItemInput.createItemStack: the item with the components given (the ones the port keeps) */
export function stackFromArg(arg: ItemArg, count: number): ItemStack {
  // (the components through the stack codec: all those the port keeps)
  const full = stackOf(compound({ id: str(arg.id), count: int(1), components: arg.tags ? compound(Object.entries(arg.tags)) : fromPlain(arg.comps) }));
  if (full) { full.count = count; return full; }
  const st: ItemStack = { id: short(arg.id), count };
  const levels = (v: unknown): Record<string, number> | undefined => {
    if (!v || typeof v !== 'object') return undefined;
    const o = ('levels' in (v as object) ? (v as { levels: unknown }).levels : v) as Record<string, unknown>, out: Record<string, number> = {};
    for (const [k, l] of Object.entries(o)) if (typeof l === 'number' && l > 0) out[short(k)] = Math.min(l, 255);
    return out;
  };
  for (const [k, v] of Object.entries(arg.comps)) {
    if (k === 'minecraft:custom_name') st.name = plainText(v);
    else if (k === 'minecraft:damage' && typeof v === 'number') st.damage = Math.max(0, v | 0);
    else if (k === 'minecraft:enchantments') { const e = levels(v); if (e) st.ench = e; }
    else if (k === 'minecraft:stored_enchantments') { const e = levels(v); if (e) st.stored = e; }
  }
  return st;
}
/** the effects of a living entity (none for anything else) */
function effectsOf(c: Cmd, e: Ent): EffectHolder | null { return e.isPlayer ? c.g.survival.effects : 'def' in e.ref && 'effects' in e.ref ? (e.ref as Mob).effects : null; }

// ---------------- GiveCommand: stack by stack into the inventory, what does not fit dropped for that player alone
command(['give targets item', 'give targets item count'], (c) => {
  const players = getPlayers(c.get<Selector>('targets'), c.src), arg = c.get<ItemArg>('item'), count = c.opt('count', 1), g = c.g, sv = g.survival;
  const proto = stackFromArg(arg, 1), max = sv.items.maxStack(proto.id);
  if (count > max * 100) throw c.fail('commands.give.failed.toomanyitems', max * 100, itemDisplay(c, proto));
  const t = new Tracker<Ent>();
  for (const p of players) {
    // (an air stack is empty: Inventory.add refuses it and nothing is dropped, though the message says it was given)
    if (proto.id !== 'air') for (let left = count; left > 0;) {
      const n = Math.min(max, left), st = sv.items.copy(proto, n); left -= n;
      sv.inv.add(st);
      const pl = g.player;
      if (st.count === 0) g.sounds.play('entity.item.pickup', 0.2, ((Math.random() - Math.random()) * 0.7 + 1) * 2, [pl.x, pl.y, pl.z]);
      else {
        // Player.createItemStackToDrop (not thrown from the hand), with no pickup delay and the player as its target
        const e = sv.throwItem(st, false, false); e.thrower = false; e.pickupDelay = 0;
      }
    }
    t.track(p);
  }
  return t.send(c, true, (p) => c.tr('commands.give.success.single', count, itemDisplay(c, proto), p.display()), (n) => c.tr('commands.give.success.multiple', count, itemDisplay(c, proto), n));
});

// ---------------- ClearInventoryCommands: what matches, from the inventory, the crafting grid and the cursor (counted only for 0)
type ItemPred = ItemPredArg;
function clear(c: Cmd, players: Ent[], pred: ItemPred | null, max: number): number {
  const g = c.g, sv = g.survival, counting = max === 0;
  const test = (s: ItemStack) => !pred || itemPredicateTest(g, pred, s);
  const t = new Tracker<Ent>();
  for (const p of players) {
    let n = 0;
    const take = (s: ItemStack | null): number => {
      if (!s || s.count <= 0 || !test(s)) return 0;
      if (counting) return s.count;
      const k = max < 0 ? s.count : Math.min(max - n, s.count); s.count -= k; return k;
    };
    // (the 2x2 grid, while the inventory is open)
    const menu = (g.ui.screen as { menu?: unknown } | null)?.menu, grid = menu instanceof InventoryMenu ? menu.grid.items : [];
    for (const list of [sv.inv.items, grid]) for (let i = 0; i < list.length; i++) {
      if (max > 0 && n >= max) break;
      n += take(list[i]); if (list[i] && list[i]!.count <= 0) list[i] = null;
    }
    if (!(max > 0 && n >= max)) { const cur = g.cursor.stack; n += take(cur); if (cur && cur.count <= 0) g.cursor.stack = null; }
    t.track(p, n);
  }
  if (t.total === 0) throw t.dispatch(true, (p) => new CmdError(c.tr('clear.failed.single', p.display())), (n) => new CmdError(c.tr('clear.failed.multiple', n)));
  return t.send(c, true, (p, total) => c.tr(counting ? 'commands.clear.test.single' : 'commands.clear.success.single', total, p.display()), (n, total) => c.tr(counting ? 'commands.clear.test.multiple' : 'commands.clear.success.multiple', total, n));
}
command('clear', (c) => clear(c, [needPlayer(c)], null, -1));
command('clear targets', (c) => clear(c, getPlayers(c.get<Selector>('targets'), c.src), null, -1));
command('clear targets item', (c) => clear(c, getPlayers(c.get<Selector>('targets'), c.src), c.get<ItemPred>('item'), -1));
command('clear targets item maxCount', (c) => clear(c, getPlayers(c.get<Selector>('targets'), c.src), c.get<ItemPred>('item'), c.get<number>('maxCount')));

// ---------------- EffectCommands (26.4: an effect or a tag of them, the messages counting the effects)
const INSTANT = new Set(['instant_health', 'instant_damage', 'saturation']);
/** EffectCommands.iterableResult: the one effect, or the effects of the tag (a pack's: the game has none) */
function effectsArg(c: Cmd): string[] {
  const a = c.get<{ tag: boolean; id: string }>('effect');
  if (!a.tag) return [short(a.id)];
  const tags = (c.g.survival.gameData as { mobEffectTags?: Record<string, string[]> }).mobEffectTags ?? {};
  return (tags[a.id] ?? tags[short(a.id)] ?? []).map(short);
}
/** EffectCommands.computeDurationInTicks */
const effectTicks = (id: string, seconds: number | null) => (seconds !== null ? (INSTANT.has(id) ? seconds : seconds === -1 ? -1 : seconds * 20) : INSTANT.has(id) ? 1 : 600);
function giveEffect(c: Cmd, seconds: number | null) {
  const ents = getEntities(c.get<Selector>('targets'), c.src), effects = effectsArg(c), amp = c.opt('amplifier', 0), hide = c.opt('hideParticles', false);
  if (!effects.length) throw c.fail('commands.effect.no_effects');
  const t = new Tracker<Ent>();
  for (const e of ents) {
    // (every target counts: one that is not alive with none applied)
    const h = effectsOf(c, e); let added = 0;
    if (h) for (const id of effects) if (h.add({ id, dur: effectTicks(id, seconds), amp, particles: !hide }, c.src.entity?.ref)) added++;
    t.track(e, added);
  }
  if (t.total === 0) throw t.dispatch(true, (e) => new CmdError(c.tr('commands.effect.give.failed.single', effects.length, e.display())), (n) => new CmdError(c.tr('commands.effect.give.failed.multiple', effects.length, n)));
  return t.send(c, true, (e, total) => c.tr('commands.effect.give.success.single', total, e.display()), (n, total) => c.tr('commands.effect.give.success.multiple', total, n));
}
command(['effect give targets effect'], (c) => giveEffect(c, null));
command(['effect give targets effect seconds', 'effect give targets effect seconds amplifier', 'effect give targets effect seconds amplifier hideParticles'], (c) => giveEffect(c, c.get<number>('seconds')));
command(['effect give targets effect infinite', 'effect give targets effect infinite amplifier', 'effect give targets effect infinite amplifier hideParticles'], (c) => giveEffect(c, -1));
function clearEffects(c: Cmd, ents: Ent[]) {
  const t = new Tracker<Ent>();
  for (const e of ents) { const h = effectsOf(c, e); let had = false; if (h) { had = h.list.size > 0; h.clear(); } t.track(e, had); }
  return t.send(c, true, (e) => c.tr('commands.effect.clear.everything.success.single', e.display()), (n) => c.tr('commands.effect.clear.everything.success.multiple', n), () => c.fail('commands.effect.clear.everything.failed'));
}
function clearEffect(c: Cmd, ents: Ent[]) {
  const effects = effectsArg(c);
  if (!effects.length) throw c.fail('commands.effect.no_effects');
  const t = new Tracker<Ent>();
  for (const e of ents) {
    const h = effectsOf(c, e); let removed = 0;
    if (h) for (const id of effects) if (h.has(id)) { h.remove(id); removed++; }
    t.track(e, removed);
  }
  if (t.total === 0) throw t.dispatch(true, (e) => new CmdError(c.tr('commands.effect.clear.specific.failed.single', e.display())), (n) => new CmdError(c.tr('commands.effect.clear.specific.failed.multiple', n)));
  return t.send(c, true, (e, total) => c.tr('commands.effect.clear.specific.success.single', total, e.display()), (n, total) => c.tr('commands.effect.clear.specific.success.multiple', total, n));
}
command('effect clear', (c) => clearEffects(c, [needEntity(c)]));
command('effect clear targets', (c) => clearEffects(c, getEntities(c.get<Selector>('targets'), c.src)));
command('effect clear targets effect', (c) => clearEffect(c, getEntities(c.get<Selector>('targets'), c.src)));
void EFFECTS;

// ---------------- EnchantCommand: the item in each one's main hand (a lone target that cannot take it is an error)
command(['enchant targets enchantment', 'enchant targets enchantment level'], (c) => {
  const ents = getEntities(c.get<Selector>('targets'), c.src), id = short(c.get<string>('enchantment')), level = c.opt('level', 1), E = c.g.survival.ench;
  if (level > E.maxLevel(id)) throw c.fail('commands.enchant.failed.level', level, E.maxLevel(id));
  const t = new Tracker<Ent>(), single = ents.length === 1;
  for (const e of ents) {
    if (!effectsOf(c, e)) { if (single) throw c.fail('commands.enchant.failed.entity', e.display()); continue; }
    const item = e.isPlayer ? c.g.survival.inv.held : null;
    if (!item) { if (single) throw c.fail('commands.enchant.failed.itemless', e.display()); continue; }
    if (E.supports(id, item.id) && Object.keys(item.ench ?? {}).every((o) => E.compatible(o, id))) { E.enchant(item, id, level); t.track(e); }
    else if (single) throw c.fail('commands.enchant.failed.incompatible', c.g.stackName(item));
  }
  const full = (E.inTag(id, 'curse') ? '§c' : '§7') + c.tr(E.name(id)) + (level !== 1 || E.maxLevel(id) !== 1 ? ' ' + c.tr('enchantment.level.' + level) : '') + '§r';
  return t.send(c, true, (e) => c.tr('commands.enchant.success.single', full, e.display()), (n) => c.tr('commands.enchant.success.multiple', full, n), () => c.fail('commands.enchant.failed'));
});

// ---------------- ExperienceCommand (and /xp): points or levels, added, set or asked
for (const root of ['experience', 'xp']) void root;
type XpType = 'points' | 'levels';
function xpAdd(c: Cmd, type: XpType) {
  const players = getPlayers(c.get<Selector>('target'), c.src), amount = c.get<number>('amount'), sv = c.g.survival, t = new Tracker<Ent>();
  for (const p of players) { if (type === 'levels') sv.addLevels(amount); else sv.addPoints(amount); t.track(p); }
  return t.send(c, true, (p) => c.tr(`commands.experience.add.${type}.success.single`, amount, p.display()), (n) => c.tr(`commands.experience.add.${type}.success.multiple`, amount, n));
}
function xpSet(c: Cmd, type: XpType) {
  const players = getPlayers(c.get<Selector>('target'), c.src), amount = c.get<number>('amount'), sv = c.g.survival, t = new Tracker<Ent>();
  for (const p of players) {
    if (type === 'levels') { sv.setLevels(amount); t.track(p); }
    else if (amount >= sv.xpForLevel()) t.track(p, false);
    else { sv.setPoints(amount); t.track(p); }
  }
  return t.send(c, true, (p) => c.tr(`commands.experience.set.${type}.success.single`, amount, p.display()), (n) => c.tr(`commands.experience.set.${type}.success.multiple`, amount, n), () => c.fail('commands.experience.set.points.invalid'));
}
command(['experience add target amount', 'experience add target amount points'], (c) => xpAdd(c, 'points'));
command('experience add target amount levels', (c) => xpAdd(c, 'levels'));
command(['experience set target amount', 'experience set target amount points'], (c) => xpSet(c, 'points'));
command('experience set target amount levels', (c) => xpSet(c, 'levels'));
for (const type of ['levels', 'points'] as const) command('experience query target ' + type, (c) => {
  const p = getPlayer(c.get<Selector>('target'), c.src), sv = c.g.survival;
  const v = type === 'levels' ? sv.xpLevel : Math.floor(sv.xpProgress * sv.xpForLevel());
  c.ok('commands.experience.query.' + type, false, p.display(), v); return v;
});

// ---------------- SetSpawnCommand and SetWorldSpawnCommand (a whole number block in the world, the rotation 0 0 unless given)
function spawnablePos(c: Cmd, name: string): Vec3 {
  const p = blockPosOf(c.get<Coords>(name), c.src);
  if (p[1] < -2.0e7 || p[1] >= 2.0e7 || Math.abs(p[0]) >= 3.0e7 || Math.abs(p[2]) >= 3.0e7) throw c.fail('argument.pos.outofbounds');
  return p;
}
const here = (c: Cmd): Vec3 => c.src.pos.map(Math.floor) as Vec3;
function spawnpoint(c: Cmd, players: Ent[], pos: Vec3, rot: [number, number]) {
  const yaw = wrapDegrees(rot[0]), pitch = Math.max(-90, Math.min(90, rot[1])), t = new Tracker<Ent>();
  for (const p of players) { c.g.sleep.setRespawn(pos[0], pos[1], pos[2], yaw); t.track(p); }
  return t.send(c, true, (p) => c.tr('commands.spawnpoint.success.single', pos[0], pos[1], pos[2], javaFloat(yaw), javaFloat(pitch), c.src.dim, p.display()), (n) => c.tr('commands.spawnpoint.success.multiple', pos[0], pos[1], pos[2], javaFloat(yaw), javaFloat(pitch), c.src.dim, n));
}
command('spawnpoint', (c) => spawnpoint(c, [needPlayer(c)], here(c), [0, 0]));
command('spawnpoint targets', (c) => spawnpoint(c, getPlayers(c.get<Selector>('targets'), c.src), here(c), [0, 0]));
command('spawnpoint targets pos', (c) => spawnpoint(c, getPlayers(c.get<Selector>('targets'), c.src), spawnablePos(c, 'pos'), [0, 0]));
command('spawnpoint targets pos rotation', (c) => spawnpoint(c, getPlayers(c.get<Selector>('targets'), c.src), spawnablePos(c, 'pos'), rotOf(c.get<Rot>('rotation'), c.src)));
function worldSpawn(c: Cmd, pos: Vec3, rot: [number, number]) {
  c.g.worldSpawn = pos;
  c.ok('commands.setworldspawn.success', true, pos[0], pos[1], pos[2], javaFloat(rot[0]), javaFloat(rot[1]), c.src.dim);
  return 1;
}
command('setworldspawn', (c) => worldSpawn(c, here(c), [0, 0]));
command('setworldspawn pos', (c) => worldSpawn(c, spawnablePos(c, 'pos'), [0, 0]));
command('setworldspawn pos rotation', (c) => worldSpawn(c, spawnablePos(c, 'pos'), rotOf(c.get<Rot>('rotation'), c.src)));

// ---------------- RecipeCommand: one recipe or every one that can be learned (*), counted for what changed
for (const action of ['give', 'take'] as const) {
  const run = (c: Cmd, ids: string[]) => {
    const players = getPlayers(c.get<Selector>('targets'), c.src), adv = c.g.advancements, t = new Tracker<Ent>();
    for (const p of players) t.track(p, action === 'give' ? adv.awardRecipes(ids) : adv.resetRecipes(ids));
    return t.send(c, true, (p, n) => c.tr(`commands.recipe.${action}.success.single`, n, p.display()), (n, total) => c.tr(`commands.recipe.${action}.success.multiple`, total, n), () => c.fail(`commands.recipe.${action}.failed`));
  };
  command(`recipe ${action} targets *`, (c) => run(c, Object.keys(c.g.survival.gameData.recipes ?? {}).sort().filter((id) => !c.g.survival.recipes.isSpecial(id))));
  command(`recipe ${action} targets recipe`, (c) => {
    const id = c.get<string>('recipe'), s = short(id);
    if (!c.g.survival.gameData.recipes?.[s]) throw c.fail('recipe.notFound', id);
    return run(c, [s]);
  });
}

// ---------------- AdvancementCommands: everything, one (or one criterion of it), or one with those after it, before it, or both
for (const action of ['grant', 'revoke'] as const) {
  const grant = action === 'grant';
  const one = (c: Cmd, n: AdvNode): boolean => {
    const adv = c.g.advancements, p = adv.progressOf(n);
    if (grant) { if (p.isDone()) return false; for (const k of [...p.crit.keys()]) if (!p.done(k)) adv.award(n, k); return true; }
    if (!p.hasProgress()) return false;
    for (const k of [...p.crit.keys()]) if (p.done(k)) adv.revoke(n, k);
    return true;
  };
  const perform = (c: Cmd, nodes: AdvNode[], toasts: boolean) => {
    const players = getPlayers(c.get<Selector>('targets'), c.src), adv = c.g.advancements, t = new Tracker<Ent>();
    for (const p of players) {
      // (Action.perform: without the toasts, what was already due shows first and what this did shows without them)
      if (!toasts) adv.flush(true);
      let count = 0; for (const n of nodes) if (one(c, n)) count++;
      if (!toasts) adv.flush(false);
      t.track(p, count);
    }
    if (nodes.length === 1) {
      const name = adv.nameOf(nodes[0]), red = adv.nameOf(nodes[0], '§r§c');
      return t.send(c, true, (p) => c.tr(`commands.advancement.${action}.one.to.one.success`, name, p.display()), (n) => c.tr(`commands.advancement.${action}.one.to.many.success`, name, n),
        () => t.dispatch(true, (p) => c.fail(`commands.advancement.${action}.one.to.one.failure`, red, p.display()), (n) => c.fail(`commands.advancement.${action}.one.to.many.failure`, red, n)));
    }
    return t.send(c, true, (p) => c.tr(`commands.advancement.${action}.many.to.one.success`, nodes.length, p.display()), (n) => c.tr(`commands.advancement.${action}.many.to.many.success`, nodes.length, n),
      () => t.dispatch(true, (p) => c.fail(`commands.advancement.${action}.many.to.one.failure`, nodes.length, p.display()), (n) => c.fail(`commands.advancement.${action}.many.to.many.failure`, nodes.length, n)));
  };
  const node = (c: Cmd): AdvNode => {
    const id = c.get<string>('advancement'), n = c.g.advancements.nodes.get(short(id));
    if (!n) throw c.fail('advancement.advancementNotFound', id);
    return n;
  };
  command(`advancement ${action} targets everything`, (c) => perform(c, [...c.g.advancements.nodes.values()], !grant));
  command(`advancement ${action} targets only advancement`, (c) => perform(c, [node(c)], true));
  // getAdvancements: the parents up to the root, the advancement, then all after it
  for (const mode of ['from', 'through', 'until'] as const) command(`advancement ${action} targets ${mode} advancement`, (c) => {
    const n = node(c), nodes: AdvNode[] = [];
    if (mode !== 'from') for (let p = n.parent; p; p = p.parent) nodes.push(p);
    nodes.push(n);
    const kids = (x: AdvNode) => { for (const k of x.children) { nodes.push(k); kids(k); } };
    if (mode !== 'until') kids(n);
    return perform(c, nodes, true);
  });
  // performCriterion: one criterion of the advancement
  command(`advancement ${action} targets only advancement criterion`, (c) => {
    const n = node(c), crit = c.get<string>('criterion'), adv = c.g.advancements, players = getPlayers(c.get<Selector>('targets'), c.src);
    if (!(crit in n.criteria)) throw c.fail('commands.advancement.criterionNotFound', adv.nameOf(n, '§r§c'), crit);
    const t = new Tracker<Ent>();
    for (const p of players) t.track(p, grant ? adv.award(n, crit) : adv.revoke(n, crit));
    return t.send(c, true, (p) => c.tr(`commands.advancement.${action}.criterion.to.one.success`, crit, adv.nameOf(n), p.display()), (k) => c.tr(`commands.advancement.${action}.criterion.to.many.success`, crit, adv.nameOf(n), k),
      () => t.dispatch(true, (p) => c.fail(`commands.advancement.${action}.criterion.to.one.failure`, crit, adv.nameOf(n, '§r§c'), p.display()), (k) => c.fail(`commands.advancement.${action}.criterion.to.many.failure`, crit, adv.nameOf(n, '§r§c'), k)));
  });
}

// ---------------- KillCommand
function kill(c: Cmd, ents: Ent[]) {
  const t = new Tracker<Ent>();
  for (const e of ents) { e.kill(); t.track(e); }
  return t.send(c, true, (e) => c.tr('commands.kill.success.single', e.display()), (n) => c.tr('commands.kill.success.multiple', n));
}
command('kill', (c) => kill(c, [needEntity(c)]));
command('kill targets', (c) => kill(c, getEntities(c.get<Selector>('targets'), c.src)));

// ---------------- TeleportCommand (and /tp)
/** TeleportCommand.formatDouble: "%f" */
const f6 = (v: number) => v.toFixed(6);
/** Entity.lookAt: face a point from the entity's anchored position */
function lookAt(e: Ent, eyes: boolean, p: Vec3) {
  const fy = e.y + (eyes ? e.eyeHeight : 0), xd = p[0] - e.x, yd = p[1] - fy, zd = p[2] - e.z, sd = Math.sqrt(xd * xd + zd * zd), D = 180 / Math.PI;
  e.teleport(e.x, e.y, e.z, wrapDegrees(Math.fround(Math.atan2(zd, xd) * D) - 90), wrapDegrees(Math.fround(-(Math.atan2(yd, sd) * D))));
  // (LookAt.perform, 26.4: a mob keeps its look control off for the tick)
  if ('def' in e.ref) (e.ref as Mob).disableLookControlThisTick?.();
}
function performTeleport(c: Cmd, e: Ent, p: Vec3, yaw: number, pitch: number) {
  if (p[1] < -2.0e7 || p[1] >= 2.0e7 || Math.abs(p[0]) >= 3.0e7 || Math.abs(p[2]) >= 3.0e7) throw c.fail('commands.teleport.invalidPosition');
  // (TeleportCommand.performTeleport into the source's level: the player taken to another dimension goes there, as through
  // ServerPlayer.teleport with a TeleportTransition; the world opens again there with the player in place)
  if (e.isPlayer && c.src.dim && c.src.dim !== c.g.dim) {
    void c.g.changeDimension({ dim: c.src.dim, x: p[0], y: p[1], z: p[2], yaw: wrapDegrees(yaw), pitch: wrapDegrees(pitch), vx: 0, vy: 0, vz: 0 });
    return;
  }
  e.teleport(p[0], p[1], p[2], wrapDegrees(yaw), wrapDegrees(pitch));
}
function toPos(c: Cmd, ents: Ent[], rot: [number, number] | null, look: ((e: Ent) => void) | null) {
  const pos = posOf(c.get<Coords>('location'), c.src), t = new Tracker<Ent>();
  for (const e of ents) { performTeleport(c, e, pos, rot ? rot[0] : e.yaw, rot ? rot[1] : e.pitch); look?.(e); t.track(e); }
  return t.send(c, true, (e) => c.tr('commands.teleport.success.location.single', e.display(), f6(pos[0]), f6(pos[1]), f6(pos[2])), (n) => c.tr('commands.teleport.success.location.multiple', n, f6(pos[0]), f6(pos[1]), f6(pos[2])));
}
function toEntity(c: Cmd, ents: Ent[], dest: Ent) {
  const t = new Tracker<Ent>();
  for (const e of ents) { performTeleport(c, e, [dest.x, dest.y, dest.z], dest.yaw, dest.pitch); t.track(e); }
  return t.send(c, true, (e) => c.tr('commands.teleport.success.entity.single', e.display(), dest.display()), (n) => c.tr('commands.teleport.success.entity.multiple', n, dest.display()));
}
command('teleport destination', (c) => toEntity(c, [needEntity(c)], getEntity(c.get<Selector>('destination'), c.src)));
command('teleport location', (c) => toPos(c, [needEntity(c)], null, null));
command('teleport targets destination', (c) => toEntity(c, getEntities(c.get<Selector>('targets'), c.src), getEntity(c.get<Selector>('destination'), c.src)));
command('teleport targets location', (c) => toPos(c, getEntities(c.get<Selector>('targets'), c.src), null, null));
command('teleport targets location rotation', (c) => toPos(c, getEntities(c.get<Selector>('targets'), c.src), rotOf(c.get<Rot>('rotation'), c.src), null));
command('teleport targets location facing facingLocation', (c) => {
  const at = posOf(c.get<Coords>('facingLocation'), c.src), eyes = c.src.anchor === 'eyes';
  return toPos(c, getEntities(c.get<Selector>('targets'), c.src), null, (e) => lookAt(e, eyes, at));
});
command(['teleport targets location facing entity facingEntity', 'teleport targets location facing entity facingEntity facingAnchor'], (c) => {
  const target = getEntity(c.get<Selector>('facingEntity'), c.src), anchor = c.opt<string>('facingAnchor', 'feet'), eyes = c.src.anchor === 'eyes';
  const at: Vec3 = [target.x, target.y + (anchor === 'eyes' ? target.eyeHeight : 0), target.z];
  return toPos(c, getEntities(c.get<Selector>('targets'), c.src), null, (e) => lookAt(e, eyes, at));
});
