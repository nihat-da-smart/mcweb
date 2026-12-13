// ItemCommands (/item: replace, fill and override slots with an item or with what other slots hold, or change what is in
// them with a loot modifier) and LootCommand (/loot: what a loot table, a fishing catch, a kill or a mined block gives,
// handed to players, put into a container, dropped in the world, or set into slots).
import { command, Tracker, type Cmd } from '../engine';
import { getEntities, getEntity, getPlayers, posOf, type Coords, type Selector } from '../selector';
import type { Ent } from '../ents';
import type { ItemArg, SlotSourceArg, ResourceOrId } from '../../brigadier';
import type { ItemStack } from '../../items';
import type { LootCtx } from '../../loot';
import type { Mob } from '../../mobs/entity';
import { SLOT_RANGES, entitySlot, blockContainer, type SlotAccess, type BlockContainer } from '../slots';
import { loadedBlockPos } from './data';
import { itemDisplay, stackFromArg } from './players';

const short = (id: string) => id.replace(/^minecraft:/, '');
const copyOf = (c: Cmd, s: ItemStack | null): ItemStack | null => (s && s.count > 0 ? c.g.survival.items.copy(s) : null);

// ---------------- slot sources (SlotSources): the slots a source names in a container
type SlotsOf = (id: number) => SlotAccess | null;
function inlineSlots(c: Cmd, def: unknown, of: SlotsOf): SlotAccess[] {
  if (Array.isArray(def)) return def.flatMap((d) => inlineSlots(c, d, of));
  if (!def || typeof def !== 'object') return [];
  const d = def as Record<string, any>, type = short(String(d.type ?? ''));
  switch (type) {
    case 'slot_range': { const ids = SLOT_RANGES.get(String(d.slots)); return ids ? ids.map(of).filter((s): s is SlotAccess => !!s) : []; }
    case 'group': return (Array.isArray(d.terms) ? d.terms : []).flatMap((t: unknown) => inlineSlots(c, t, of));
    case 'limit_slots': return inlineSlots(c, d.slot_source, of).slice(0, Math.max(1, d.limit | 0));
    case 'filtered': return inlineSlots(c, d.slot_source, of).filter((s) => itemMatches(c, d.item_filter, s.get()));
    default: return [];
  }
}
/** ItemPredicate, the parts that look at the item and its count */
function itemMatches(c: Cmd, p: any, s: ItemStack | null): boolean {
  if (!s) return false;
  if (p?.items !== undefined) {
    const want: string[] = Array.isArray(p.items) ? p.items : [p.items];
    const ok = want.some((w) => (String(w).startsWith('#') ? (c.g.survival.gameData.itemTags?.[short(String(w).slice(1))] ?? []).map(short).includes(s.id) : short(String(w)) === s.id));
    if (!ok) return false;
  }
  const n = p?.count;
  if (typeof n === 'number' && s.count !== n) return false;
  if (n && typeof n === 'object' && ((n.min !== undefined && s.count < n.min) || (n.max !== undefined && s.count > n.max))) return false;
  return true;
}
function slotsOf(c: Cmd, arg: SlotSourceArg, of: SlotsOf): SlotAccess[] { return arg.slots ? arg.slots.map(of).filter((s): s is SlotAccess => !!s) : inlineSlots(c, arg.inline, of); }

// ---------------- ItemAccessor: the targets (or sources) an argument names, entities or the container at a block
interface ItemAccessor<T> {
  each(f: (target: T, of: SlotsOf) => void): void;
  replaced(t: Tracker<T>, known: ItemStack | null): number;
  modified(t: Tracker<T>): number;
}
function accessor(c: Cmd, kind: 'entity' | 'block', arg: string, asTarget: boolean): ItemAccessor<Ent> | ItemAccessor<number[]> {
  const g = c.g;
  if (kind === 'entity') {
    const ents = getEntities(c.get<Selector>(arg), c.src);
    return {
      each: (f) => { for (const e of ents) f(e, (id) => entitySlot(g, e, id)); },
      replaced: (t, known) => (known
        ? t.send(c, true, (e, n) => c.tr('commands.item.entity.replace.success.single.known_item', n, e.display(), itemDisplay(c, known)), (n) => c.tr('commands.item.entity.replace.success.multiple.known_item', n, itemDisplay(c, known)), () => c.fail('commands.item.target.failed.known_item', itemDisplay(c, known)))
        : t.send(c, true, (e, n) => c.tr('commands.item.entity.replace.success.single', n, e.display()), (n) => c.tr('commands.item.entity.replace.success.multiple', n), () => c.fail('commands.item.target.failed'))),
      modified: (t) => t.send(c, true, (e, n) => c.tr('commands.item.entity.modify.success.single', n, e.display()), (n) => c.tr('commands.item.entity.modify.success.multiple', n), () => c.fail('commands.item.target.failed')),
    } satisfies ItemAccessor<Ent>;
  }
  const p = loadedBlockPos(c, arg);
  const box = (): BlockContainer => { const k = blockContainer(g, p[0], p[1], p[2]); if (!k) throw c.fail(asTarget ? 'commands.item.target.not_a_container' : 'commands.item.source.not_a_container', p[0], p[1], p[2]); return k; };
  return {
    each: (f) => { const k = box(); f(p, (id) => (id >= 0 && id < k.size ? { get: () => k.get(id), set: (s) => { k.set(id, s); k.changed(); return true; } } : null)); },
    replaced: (t, known) => (known
      ? t.send(c, true, (_b, n) => c.tr('commands.item.block.replace.success.known_item', n, p[0], p[1], p[2], itemDisplay(c, known)), () => '', () => c.fail('commands.item.target.failed.known_item', itemDisplay(c, known)))
      : t.send(c, true, (_b, n) => c.tr('commands.item.block.replace.success', n, p[0], p[1], p[2]), () => '', () => c.fail('commands.item.target.failed'))),
    modified: (t) => t.send(c, true, (_b, n) => c.tr('commands.item.block.modify.success', n, p[0], p[1], p[2]), () => '', () => c.fail('commands.item.target.failed')),
  } satisfies ItemAccessor<number[]>;
}
/** ExecuteCommand.countSlots: how many slots the source names (whatever they hold) */
export function countSlots(c: Cmd, kind: 'entity' | 'block'): number {
  const a = accessor(c, kind, 'source', false) as ItemAccessor<unknown>, arg = c.get<SlotSourceArg>('slots');
  let n = 0;
  a.each((_t, of) => { n += slotsOf(c, arg, of).length; });
  return n;
}
/** ExecuteCommand.countItems: the items in the source's slots that pass the test, counted */
export function countItems(c: Cmd, kind: 'entity' | 'block', test: (s: ItemStack) => boolean): number {
  const a = accessor(c, kind, 'source', false) as ItemAccessor<unknown>, arg = c.get<SlotSourceArg>('slots');
  let n = 0;
  a.each((_t, of) => { for (const s of slotsOf(c, arg, of)) { const v = s.get(); if (v && v.count > 0 && test(v)) n += v.count; } });
  return n;
}
/** ItemProvider: the items in turn (replace), round and round (fill), or then nothing for the rest (override) */
interface Provider { hasNext(): boolean; next(): ItemStack | null; restart(): void }
function provider(c: Cmd, op: string, items: (ItemStack | null)[]): Provider {
  let i = 0, fallback = false;
  if (op === 'fill') return { hasNext: () => items.length > 0, next: () => { const s = items[i]; i = (i + 1) % items.length; return copyOf(c, s); }, restart: () => { i = 0; } };
  const base: Provider = { hasNext: () => i < items.length, next: () => copyOf(c, items[i++]), restart: () => { i = 0; } };
  if (op === 'replace') return base;
  return { hasNext: () => true, next: () => { if (!fallback) { if (base.hasNext()) return base.next(); fallback = true; } return null; }, restart: () => { base.restart(); fallback = false; } };
}
/** SlotCollection.replaceSlotItems with a selector that counts the slots it picked */
function replaceSlots(slots: SlotAccess[], items: Provider, picked: { n: number }): number {
  let done = 0;
  for (const s of slots) { if (!items.hasNext()) break; picked.n++; if (s.set(items.next())) done++; }
  return done;
}
/** the context of a loot modifier run by a command (LootContextParamSets.COMMAND) */
const commandCtx = (c: Cmd): LootCtx => ({ state: 0, x: Math.floor(c.src.pos[0]), y: Math.floor(c.src.pos[1]), z: Math.floor(c.src.pos[2]), tool: null, entity: !!c.src.entity });
function modifierOf(c: Cmd, name: string): (s: ItemStack) => ItemStack {
  const m = c.get<ResourceOrId>(name), sv = c.g.survival;
  // (a modifier by id is a data pack's)
  const mod = m.id ? (sv.gameData as { itemModifiers?: Record<string, unknown> }).itemModifiers?.[m.id.replace(/^minecraft:/, '')] : m.inline;
  return (s) => { const r = sv.loot.modify(mod, sv.items.copy(s), commandCtx(c)); const max = sv.items.maxStack(r.id); if (r.count > max) r.count = max; return r; };
}
function setItems(c: Cmd, kind: 'entity' | 'block', op: string, items: (ItemStack | null)[], known: ItemStack | null): number {
  const a = accessor(c, kind, 'target', true) as ItemAccessor<unknown>, arg = c.get<SlotSourceArg>('slots'), picked = { n: 0 }, t = new Tracker<unknown>(), prov = provider(c, op, items);
  a.each((target, of) => { prov.restart(); t.track(target, replaceSlots(slotsOf(c, arg, of), prov, picked)); });
  if (picked.n === 0) throw arg.name !== null ? c.fail('commands.item.target.no_such_slot', arg.name) : c.fail('commands.item.target.no_such_slot.unnamed');
  return a.replaced(t, known);
}
/**
 * ItemCommands.getItems: copies of what the source slots hold (empty ones too), through the modifier if there is one; no
 * slots at all is an error, except (26.4) for override
 */
function sourceItems(c: Cmd, kind: 'entity' | 'block', withModifier: boolean, requireSlots = true): (ItemStack | null)[] {
  const a = accessor(c, kind, 'source', false) as ItemAccessor<unknown>, arg = c.get<SlotSourceArg>('sourceSlots'), out: (ItemStack | null)[] = [];
  const mod = withModifier ? modifierOf(c, 'modifier') : null;
  a.each((_t, of) => { for (const s of slotsOf(c, arg, of)) { const v = copyOf(c, s.get()); out.push(v && mod ? mod(v) : v); } });
  if (requireSlots && !out.length) throw arg.name !== null ? c.fail('commands.item.source.no_such_slot', arg.name) : c.fail('commands.item.source.no_such_slot.unnamed');
  return out;
}
for (const op of ['replace', 'fill', 'override']) for (const tk of ['entity', 'block'] as const) {
  const base = `item ${op} ${tk} target slots`;
  // (an air stack is empty: the slot is cleared, and the message names [Air])
  command(`${base} with item`, (c) => { const st = stackFromArg(c.get<ItemArg>('item'), 1); return setItems(c, tk, op, [st.id === 'air' ? null : st], st); });
  command(`${base} with item count`, (c) => { const st = stackFromArg(c.get<ItemArg>('item'), c.get<number>('count')); return setItems(c, tk, op, [st.id === 'air' || st.count <= 0 ? null : st], st); });
  for (const sk of ['entity', 'block'] as const) {
    command(`${base} from ${sk} source sourceSlots`, (c) => { const items = sourceItems(c, sk, false, op !== 'override'); return setItems(c, tk, op, items, null); });
    command(`${base} from ${sk} source sourceSlots modifier`, (c) => { const items = sourceItems(c, sk, true, op !== 'override'); return setItems(c, tk, op, items, null); });
  }
}
// modify (26.4: every slot, an empty one too, TrackingSlotSelector and CountingModifier): each counted when it took the result
for (const tk of ['entity', 'block'] as const) command(`item modify ${tk} target slots modifier`, (c) => {
  const a = accessor(c, tk, 'target', true) as ItemAccessor<unknown>, arg = c.get<SlotSourceArg>('slots'), mod = modifierOf(c, 'modifier'), t = new Tracker<unknown>();
  let picked = 0;
  a.each((target, of) => {
    let n = 0;
    // (what the modifier makes of an empty stack is an empty stack)
    for (const s of slotsOf(c, arg, of)) { const v = s.get(); picked++; if (s.set(!v || v.count <= 0 ? null : mod(v))) n++; }
    t.track(target, n);
  });
  if (picked === 0) throw arg.name !== null ? c.fail('commands.item.target.no_such_slot', arg.name) : c.fail('commands.item.target.no_such_slot.unnamed');
  return a.modified(t);
});

// ---------------- LootCommand: the sources
type Drops = { items: ItemStack[]; table: string | null };
function handItem(c: Cmd, hand: 'mainhand' | 'offhand'): ItemStack | null {
  const e = c.src.entity;
  if (!e) throw c.fail('permissions.requires.entity');
  if (e.isPlayer) { const inv = c.g.survival.inv; return copyOf(c, hand === 'mainhand' ? inv.items[inv.selected] : inv.items[40]); }
  if (!('def' in (e.ref as object))) throw c.fail('commands.drop.no_held_items', e.display());
  const a = entitySlot(c.g, e, hand === 'mainhand' ? 98 : 99); return copyOf(c, a?.get() ?? null);
}
function toolOf(c: Cmd): ItemStack | null {
  if (c.has('tool')) return stackFromArg(c.get<ItemArg>('tool'), 1);
  return null;
}
function tableDrops(c: Cmd, ctx: LootCtx): Drops {
  const r = c.get<ResourceOrId>('loot_table'), sv = c.g.survival;
  return { items: r.id ? sv.loot.table(r.id, ctx) : sv.loot.rollTable(r.inline, ctx), table: null };
}
const SOURCES: [string, (c: Cmd, hand: 'mainhand' | 'offhand' | null) => Drops][] = [
  // fish: the table with the tool at the position (FISHING)
  ['fish loot_table pos', (c, hand) => { const p = loadedBlockPos(c, 'pos'); return tableDrops(c, { state: 0, x: p[0], y: p[1], z: p[2], tool: hand ? handItem(c, hand) : toolOf(c), entity: !!c.src.entity }); }],
  // loot: the table at the source's position (CHEST)
  ['loot loot_table', (c) => tableDrops(c, commandCtx(c))],
  // kill: the target's own table, as if magic had killed it (by the source, if it is a player)
  ['kill target', (c) => {
    const e = getEntity(c.get<Selector>('target'), c.src), ref = e.ref as Record<string, any>, g = c.g;
    if (!('def' in ref)) throw c.fail('commands.drop.no_loot_table.entity', e.display());
    const m = ref as unknown as Mob, table = typeof m.data.loot === 'string' ? m.data.loot : 'entities/' + m.def.type, byPlayer = !!c.src.entity?.isPlayer;
    const ctx: LootCtx = { state: 0, x: Math.floor(m.x), y: Math.floor(m.y), z: Math.floor(m.z), tool: byPlayer ? g.survival.inv.held : null, entity: true, byPlayer, damageType: 'magic',
      killer: c.src.entity ? (c.src.entity.isPlayer ? 'player' : c.src.entity.type) : null, attacker: byPlayer ? (id) => g.survival.ench.level(g.survival.inv.held, id) : undefined,
      mob: { type: m.def.type, onFire: m.fireTicks > 0, baby: m.baby, sheared: !!m.data.sheared, size: m.data.size, components: g.mobs.componentsOf(m) } };
    return { items: g.survival.loot.table(table, ctx), table: 'minecraft:' + short(table) };
  }],
  // mine: what the block drops with the tool (its own table)
  ['mine pos', (c, hand) => {
    const p = loadedBlockPos(c, 'pos'), g = c.g, s = g.world.getState(p[0], p[1], p[2]), name = g.blocks.name(s);
    const table = 'blocks/' + name;
    if (!g.survival.loot.has(table) && !g.survival.blockEntities.get(p[0], p[1], p[2])?.lootTable) throw c.fail('commands.drop.no_loot_table.block', c.tr('block.minecraft.' + name));
    const be = g.survival.blockEntities.get(p[0], p[1], p[2]);
    return { items: g.survival.loot.blockDrops({ state: s, x: p[0], y: p[1], z: p[2], tool: hand ? handItem(c, hand) : toolOf(c), entity: !!c.src.entity, be }), table: 'minecraft:' + table };
  }],
];
// ---------------- the targets: what each does with the drops, tracking each drop it used
type Target = (c: Cmd, drops: ItemStack[], used: Tracker<ItemStack>) => void;
const TARGETS: [string, Target][] = [
  ['give players', (c, drops, used) => {
    const players = getPlayers(c.get<Selector>('players'), c.src), g = c.g;
    // (Inventory.add: what does not fit is not dropped)
    for (const d of drops) for (const _p of players) if (g.survival.inv.add(g.survival.items.copy(d))) used.track(d);
  }],
  ['insert targetPos', (c, drops, used) => {
    const p = loadedBlockPos(c, 'targetPos'), k = blockContainer(c.g, p[0], p[1], p[2]);
    if (!k) throw c.fail('commands.item.target.not_a_container', p[0], p[1], p[2]);
    for (const d of drops) if (distribute(c, k, c.g.survival.items.copy(d))) { k.changed(); used.track(d); }
  }],
  ['spawn targetPos', (c, drops, used) => {
    const p = posOf(c.get<Coords>('targetPos'), c.src), sv = c.g.survival;
    for (const d of drops) { sv.entities.spawn(p[0], p[1], p[2], sv.items.copy(d)); used.track(d); }
  }],
  ['replace entity entities slot', (c, drops, used) => replaceEntity(c, drops, drops.length, used)],
  ['replace entity entities slot count', (c, drops, used) => replaceEntity(c, drops, c.get<number>('count'), used)],
  ['replace block targetPos slot', (c, drops, used) => replaceBlock(c, drops, SLOT_RANGES.get(c.get<string>('slot'))![0], drops.length, used)],
  // (the game reads the slot as the count's start too: LootCommand passes the slot argument as a number)
  ['replace block targetPos slot count', (c, drops, used) => replaceBlock(c, drops, SLOT_RANGES.get(c.get<string>('slot'))![0], c.get<number>('count'), used)],
];
/** LootCommand.distributeToContainer: onto stacks of the same item first, then into the first empty slot that takes it */
function distribute(c: Cmd, k: BlockContainer, st: ItemStack): boolean {
  const items = c.g.survival.items; let changed = false;
  for (let i = 0; i < k.size && st.count > 0; i++) {
    const cur = k.get(i);
    if (!k.canPlace(i, st)) continue;
    if (!cur) { k.set(i, st); changed = true; break; }
    if (cur.count <= items.maxStack(cur.id) && items.same(cur, st)) {
      const n = Math.min(st.count, items.maxStack(st.id) - cur.count);
      st.count -= n; cur.count += n; changed = true;
    }
  }
  return changed;
}
function replaceEntity(c: Cmd, drops: ItemStack[], count: number, used: Tracker<ItemStack>) {
  const ents = getEntities(c.get<Selector>('entities'), c.src), start = SLOT_RANGES.get(c.get<string>('slot'))![0];
  for (const e of ents) for (let i = 0; i < count; i++) {
    const d = i < drops.length ? drops[i] : null, a = entitySlot(c.g, e, start + i);
    if (a && a.set(copyOf(c, d))) used.track(d ?? EMPTY);
  }
}
function replaceBlock(c: Cmd, drops: ItemStack[], start: number, count: number, used: Tracker<ItemStack>) {
  const p = loadedBlockPos(c, 'targetPos'), k = blockContainer(c.g, p[0], p[1], p[2]);
  if (!k) throw c.fail('commands.item.target.not_a_container', p[0], p[1], p[2]);
  if (start < 0 || start >= k.size) throw c.fail('commands.item.target.no_such_slot', start);
  for (let i = 0; i < count; i++) {
    const slot = start + i, d = i < drops.length ? drops[i] : null;
    if (d ? k.canPlace(slot, d) : true) { k.set(slot, d); used.track(d ?? EMPTY); }
  }
  k.changed();
}
const EMPTY: ItemStack = { id: 'air', count: 0 };
for (const [tp, target] of TARGETS) for (const [sp, source] of SOURCES) {
  const hands: ('mainhand' | 'offhand' | null)[] = sp.startsWith('fish') || sp.startsWith('mine') ? [null, 'mainhand', 'offhand'] : [null];
  for (const hand of hands) {
    const paths = hand ? [`loot ${tp} ${sp} ${hand}`] : sp.startsWith('fish') || sp.startsWith('mine') ? [`loot ${tp} ${sp}`, `loot ${tp} ${sp} tool`] : [`loot ${tp} ${sp}`];
    command(paths, (c) => {
      const drops = source(c, hand), used = new Tracker<ItemStack>();
      target(c, drops.items, used);
      // (LootCommand: the message for one drop names it; with a table of its own, the table too)
      return drops.table
        ? used.send(c, false, (d) => c.tr('commands.drop.success.single_with_table', d.count, itemDisplay(c, d), drops.table!), (n) => c.tr('commands.drop.success.multiple_with_table', n, drops.table!))
        : used.send(c, false, (d) => c.tr('commands.drop.success.single', d.count, itemDisplay(c, d)), (n) => c.tr('commands.drop.success.multiple', n));
    });
  }
}
