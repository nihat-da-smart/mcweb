// The commands that change the world: /setblock, /fill, /summon and /locate, as the game's command classes run them.
import { withClick } from '../../../ui/click';
import { withHover } from '../../../ui/hover';
import { POI_TAGS } from '../engine';
import { readCompound, compound, plain, type Compound } from '../tag';
import type { Mob } from '../../mobs/entity';
import type { Boat } from '../../boats';
import type { Game } from '../../../engine/game';
import { stackOf } from '../itemnbt';
import { loadEntityData, loadMannequin, loadKind } from '../entitydata';
import { loadBlockEntityData } from '../bedata';
import type { Mannequin } from '../../mobs/mannequin';
import type { SpawnReason } from '../../mobs/entity';
import { command, type Cmd } from '../engine';
import { blockPosOf, posOf, type Coords } from '../selector';
import type { Vec3 } from '../source';
import type { BlockArg } from '../../brigadier';
import { F } from '../../../shared/stateinfo';
import { boatKind } from '../../boats';
import { CART_TYPES, type Cart, type CartType } from '../../carts';
import { isDisplayType } from '../../displays';
import { summonOther, OTHER_SUMMONABLE } from '../summon';
import { tagsOf } from '../ents';
import { renderText } from '../text';

const short = (id: string) => id.replace(/^minecraft:/, '');
/** BlockStateArgument: the state with the properties given (the rest the block's defaults) */
export function stateOf(c: Cmd, b: BlockArg): number {
  const bl = c.g.blocks; let s = bl.id(short(b.id));
  for (const [k, v] of Object.entries(b.props)) if (bl.hasProp(s, k)) s = bl.with(s, k, v);
  return s;
}
/** BlockPredicateArgument: a block (with the properties named) or any block of a tag, and its data (contained in what it has) */
export function blockTest(c: Cmd, b: BlockArg): (x: number, y: number, z: number) => boolean {
  const g = c.g, bl = g.blocks;
  const blocks = b.tag ? new Set((g.worldgen.blockTags?.[b.id] as string[] | undefined ?? []).filter((n) => bl.has(short(n))).map((n) => bl.block(short(n)))) : new Set([bl.block(short(b.id))]);
  const props = Object.entries(b.props);
  return (x, y, z) => {
    const s = g.world.getState(x, y, z);
    return blocks.has(bl.stateBlock[s]) && props.every(([k, v]) => (b.tag ? !bl.hasProp(s, k) || bl.get(s, k) === v : bl.get(s, k) === v));
  };
}
/** the world's height (Level.isOutsideBuildHeight) and its loaded chunks */
/** BlockPosArgument.getLoadedBlockPos: first whether its chunk is there, then whether it is inside the world */
function checkLoaded(c: Cmd, p: Vec3) {
  if (!c.g.world.isLoaded(p[0], p[2])) throw c.fail('argument.pos.unloaded');
  if (p[1] < c.g.world.minY || p[1] >= c.g.world.buildTop) throw c.fail('argument.pos.outofworld');
}
/**
 * BlockInput.place: the state takes the shape its neighbours ask for (not when strict), the properties given win over that,
 * the block entity takes the data given; set without its side effects, the neighbours told afterwards
 * (Level.updateNeighboursOnBlockSet) unless strict
 */
export function placeBlock(c: Cmd, x: number, y: number, z: number, state: number, b: BlockArg, strict: boolean): boolean {
  const g = c.g, sim = g.sim, bl = g.blocks;
  let st = state;
  if (!strict) {
    st = sim.shapes.fromNeighbours(state, x, y, z, sim, sim, sim.random);
    if (g.info.flags[st] & F.AIR) st = state;
    for (const [k, v] of Object.entries(b.props)) if (bl.hasProp(st, k)) st = bl.with(st, k, v);
  }
  // (2 | 256: no neighbours told and no block entity side effects, a container's contents gone with it; strict also skips
  // the shape updates, the drops and onPlace)
  // (the old block's entity goes first: the new block's own, made as it is set (LevelChunk.setBlockState), stays)
  const was = g.world.getState(x, y, z);
  if (was !== st && !sim.keepsBlockEntity(was, st)) g.survival.blockEntities?.discard(x, y, z);
  let affected = sim.setBlock(x, y, z, st, strict ? 2 | 816 : 2 | 256);
  // (the block's own entity takes the data; the block counts as changed when its saved data did)
  if (b.nbt && g.survival.blockEntities) {
    const bes = g.survival.blockEntities, before = JSON.stringify(bes.get(x, y, z) ?? null);
    bes.loadNbt(x, y, z, b.nbt);
    // (BlockEntity.loadWithComponents: each kind reads all it saves, a sign its text among it)
    const be = bes.get(x, y, z); if (be && b.nbtText) loadBlockEntityData(g, be, readCompound(b.nbtText, 0).tag);
    if (JSON.stringify(bes.get(x, y, z) ?? null) !== before) affected = true;
  }
  return affected;
}

// ---------------- SetBlockCommand
for (const mode of ['', ' replace', ' keep', ' destroy', ' strict']) command('setblock pos block' + mode, (c) => {
  const g = c.g, p = blockPosOf(c.get<Coords>('pos'), c.src), b = c.get<BlockArg>('block'), state = stateOf(c, b), strict = mode === ' strict';
  checkLoaded(c, p);
  // (no block of a debug world changes)
  if (g.isDebugLevel(c.src.dim)) throw c.fail('commands.setblock.failed');
  // (keep: only where the block is air)
  if (mode === ' keep' && !(g.info.flags[g.world.getState(p[0], p[1], p[2])] & F.AIR)) throw c.fail('commands.setblock.failed');
  let needed = true;
  if (mode === ' destroy') { g.sim.destroyBlock(p[0], p[1], p[2], true); needed = !(g.info.flags[state] & F.AIR) || !(g.info.flags[g.world.getState(p[0], p[1], p[2])] & F.AIR); }
  const old = g.world.getState(p[0], p[1], p[2]);
  if (needed && !placeBlock(c, p[0], p[1], p[2], state, b, strict)) throw c.fail('commands.setblock.failed');
  if (!strict) g.sim.updateNeighborsAt(p[0], p[1], p[2], g.blocks.stateBlock[old]);
  c.ok('commands.setblock.success', true, p[0], p[1], p[2]);
  return 1;
});

// ---------------- FillCommand: every block of the box (a filter of what may be replaced), the neighbours told at the end
function fill(c: Cmd, mode: string, filter: ((x: number, y: number, z: number) => boolean) | null) {
  const g = c.g, a = blockPosOf(c.get<Coords>('from'), c.src), z2 = blockPosOf(c.get<Coords>('to'), c.src), b = c.get<BlockArg>('block'), state = stateOf(c, b), strict = mode === 'strict';
  const lo = [0, 1, 2].map((i) => Math.min(a[i], z2[i])), hi = [0, 1, 2].map((i) => Math.max(a[i], z2[i]));
  const area = (hi[0] - lo[0] + 1) * (hi[1] - lo[1] + 1) * (hi[2] - lo[2] + 1), limit = g.rules.maxBlockModifications;
  if (area > limit) throw c.fail('commands.fill.toobig', limit, area);
  // (BlockPosArgument.getLoadedBlockPos for both corners, and the chunks between)
  checkLoaded(c, a); checkLoaded(c, z2);
  for (let cx = lo[0] >> 4; cx <= hi[0] >> 4; cx++) for (let cz = lo[2] >> 4; cz <= hi[2] >> 4; cz++) if (!g.world.isLoaded(cx * 16, cz * 16)) throw c.fail('argument.pos.unloaded');
  if (g.isDebugLevel(c.src.dim)) throw c.fail('commands.fill.failed');
  const air = { id: 'minecraft:air', tag: false, props: {}, nbt: null } as BlockArg, updates: [number, number, number, number][] = [];
  let n = 0;
  for (let z = lo[2]; z <= hi[2]; z++) for (let y = lo[1]; y <= hi[1]; y++) for (let x = lo[0]; x <= hi[0]; x++) {
    if (filter && !filter(x, y, z)) continue;
    const old = g.world.getState(x, y, z), edge = x === lo[0] || x === hi[0] || y === lo[1] || y === hi[1] || z === lo[2] || z === hi[2];
    // Mode.affector (destroy breaks what is there first) and Mode.filter (outline leaves the inside, hollow empties it, keep only fills air)
    let affected = false;
    if (mode === 'destroy') affected = g.sim.destroyBlock(x, y, z, true);
    let put: BlockArg | null = b, st = state;
    if (mode === 'outline' && !edge) put = null;
    if (mode === 'hollow' && !edge) { put = air; st = 0; }
    if (mode === 'keep' && !(g.info.flags[old] & F.AIR)) put = null;
    if (put === null || !placeBlock(c, x, y, z, st, put, strict)) { if (affected) n++; continue; }
    if (!strict) updates.push([x, y, z, old]);
    n++;
  }
  for (const [x, y, z, old] of updates) g.sim.updateNeighborsAt(x, y, z, g.blocks.stateBlock[old]);
  if (!n) throw c.fail('commands.fill.failed');
  c.ok('commands.fill.success', true, n);
  return n;
}
for (const mode of ['', 'replace', 'destroy', 'keep', 'hollow', 'outline', 'strict']) command('fill from to block' + (mode ? ' ' + mode : ''), (c) => fill(c, mode || 'replace', null));
for (const mode of ['', 'destroy', 'hollow', 'outline', 'strict']) command('fill from to block replace filter' + (mode ? ' ' + mode : ''), (c) => fill(c, mode || 'replace', blockTest(c, c.get<BlockArg>('filter'))));

// ---------------- SummonCommand: a mob (its gear and kind only without data), a bolt, a crystal, a boat, a cart, an orb, primed TNT
function summon(c: Cmd, pos: Vec3, nbt: Record<string, unknown> | null): number {
  const g = c.g, type = short(c.get<string>('entity')), [x, y, z] = pos;
  if (y < -2.0e7 || y >= 2.0e7 || Math.abs(x) >= 3.0e7 || Math.abs(z) >= 3.0e7) throw c.fail('commands.summon.invalidPosition');
  const made = createEntity(g, type, x, y, z, nbt, nbt ? readCompound(c.raw('nbt'), 0).tag : null, 'command', (k, ...a) => c.tr(k, ...a));
  if (made === 'peaceful') throw c.fail('commands.summon.failed.peaceful');
  if (!made) throw c.fail('commands.summon.failed');
  c.ok('commands.summon.success', true, made.name());
  return 1;
}
/** what createEntity made: the port's object (none for a bolt, a crystal, an orb or TNT) and the name the command shows */
export interface Made { ref: object | null; name: () => string }
/**
 * SummonCommand.createEntity and EntityType.loadEntityRecursive: an entity of a kind made from its data (`nbt` as plain
 * values and `tag` as tags, or neither) at a position. Null when it cannot be made, 'peaceful' for a monster in peaceful.
 */
export function createEntity(g: Game, type: string, x: number, y: number, z: number, nbt: Record<string, unknown> | null, tag: Compound | null, reason: SpawnReason, tr: (k: string, ...a: (string | number)[]) => string): Made | 'peaceful' | null {
  const made = createOne(g, type, x, y, z, nbt, tag, reason, tr);
  // EntityType.loadEntityRecursive: the passengers in its data, each made from its own and riding it (Entity.startRiding with
  // force: a mob on a mob, a mob in a boat or a cart)
  const riders = tag?.v.get('Passengers');
  if (made && made !== 'peaceful' && made.ref && riders?.t === 'list') {
    for (const p of riders.v) {
      if (p.t !== 'compound') continue;
      const pt = String(p.v.get('id')?.v ?? '').replace(/^minecraft:/, ''); if (!pt) continue;
      const r = createEntity(g, pt, x, y, z, plain(p) as Record<string, unknown>, p, reason, tr);
      if (!r || r === 'peaceful' || !r.ref) continue;
      const rider = r.ref as Mob, vehicle = made.ref as Mob & Boat & Cart;
      if (!g.mobs.list.includes(rider)) continue;
      if (g.mobs.list.includes(vehicle)) g.mobs.ride(rider, vehicle);
      else if (g.boats.boats.list.includes(vehicle)) g.boats.boats.startRiding(vehicle, rider as never, true);
      else if (g.carts.carts.list.includes(vehicle)) g.carts.carts.mount(vehicle, rider as never);
    }
  }
  return made;
}
function createOne(g: Game, type: string, x: number, y: number, z: number, nbt: Record<string, unknown> | null, tag: Compound | null, reason: SpawnReason, tr: (k: string, ...a: (string | number)[]) => string): Made | 'peaceful' | null {
  const name = () => tr('entity.minecraft.' + type);
  const done = (shown: (() => string) | null, ref: object | null = null): Made => ({ ref, name: shown ?? name });
  if (type === 'lightning_bolt') { g.weather.strike(x, y, z); return done(null); }
  if (type === 'end_crystal') { g.endFight.add(x, y, z, true); return done(null); }
  if (boatKind(type)) { const b = g.boats.boats.add(type, x, y, z); return done(null, b); }
  if (type === 'experience_orb') { g.survival.orbs.spawn(x, y, z, typeof nbt?.Value === 'number' ? nbt.Value : 0); return done(null); }
  if (type === 'item') {
    // (an item entity made from the data: without an item it is air, and gone at once)
    const t = tag ?? compound(), st = stackOf(t.v.get('Item'), (id) => !!g.assets.items?.[id]);
    if (!st) return { ref: null, name: () => tr('block.minecraft.air') };
    const it = g.survival.entities.spawn(x, y, z, st, 0, 0, 0, 0), v = g.cmdEntities.of(it)!;
    loadEntityData(g, v, t); it.x = it.ox = x; it.y = it.oy = y; it.z = it.oz = z;
    return done(() => v.display(), it);
  }
  if (type === 'tnt') {
    // (EntityType.create: a PrimedTnt of its own, still and nobody's, with what the data says: its fuse, its motion; it
    // is made whatever tnt_explodes says, and makes no sound of being lit)
    const pr = g.projectiles, t = { id: pr.nextId++, x, y, z, ox: x, oy: y, oz: z, vx: 0, vy: 0, vz: 0, fuse: 80, owner: null, onGround: false, dead: false };
    pr.tnt.push(t);
    const v = g.cmdEntities.of(t);
    if (v && tag) { loadEntityData(g, v, tag); t.x = t.ox = x; t.y = t.oy = y; t.z = t.oz = z; }
    return done(v ? () => v.display() : null, t);
  }
  if (type === 'cushion') {
    // (BlockAttachedEntity: summoned where it is told; whether it is held up is looked at in five seconds)
    const cu = g.cushions.add(x, y, z, 0, 'white'), v = g.cmdEntities.cushion(cu);
    if (tag) { loadEntityData(g, v, tag); cu.x = x; cu.y = y; cu.z = z; }
    return done(() => v.display(), cu);
  }
  if (isDisplayType(type)) {
    // (EntityType.loadEntityRecursive: the data first, then moved to the position)
    const d = g.displays.add(type, x, y, z), v = g.cmdEntities.display(d);
    if (tag) { loadEntityData(g, v, tag); d.moveTo(x, y, z, d.yRot, d.xRot); d.cxo = d.cx = x; d.cyo = d.cy = y; d.czo = d.cz = z; d.steps = 0; }
    return done(() => v.display(), d);
  }
  if ((CART_TYPES as string[]).includes(type)) {
    const cart = g.carts.carts.add(type as CartType, x, y, z);
    if (nbt) cartNbt(tr, cart, nbt);
    const v = g.cmdEntities.of(cart); if (v && nbt) entityTags(v.ref, nbt);
    return done(v ? () => v.display() : null, cart);
  }
  if (OTHER_SUMMONABLE.includes(type)) {
    const o = summonOther(g, type, x, y, z, tag);
    if (!o) return null;
    const v = g.cmdEntities.of(o); if (v && nbt) entityTags(v.ref, nbt);
    return done(v ? () => v.display() : null, o);
  }
  if (!g.mobs.types().includes(type)) return null;
  if (!g.mobs.canSpawnType(type)) return 'peaceful';
  // SummonCommand.createEntity: facing south unless the data turns it; finalizeSpawn (its gear, its kind) only without data
  const m = g.mobs.spawn(type, x, y, z, false, 0, undefined, reason, nbt ?? undefined, !nbt);
  if (!m) return null;
  // (EntityType.loadEntityRecursive: the data of its kind as well, a villager's profession and type among them)
  if (nbt && tag) { entityTags(m, nbt); if (type !== 'mannequin' && type !== 'armor_stand') loadKind(m, tag); }
  // (a mannequin's own data: its profile, pose, layers, hand and label)
  if (tag && type === 'mannequin') loadMannequin(g, g.cmdEntities.mob(m), m as unknown as Mannequin, tag);
  return done(() => g.cmdEntities.mob(m).display(), m);
}
/** Entity.load: the tags of the data */
function entityTags(ref: object, nbt: Record<string, unknown>) { if (Array.isArray(nbt.Tags)) for (const t of nbt.Tags) if (typeof t === 'string') tagsOf(ref).add(t); }
/** Entity.load for a cart: its name, motion and rotation; BaseCommandBlock.load and BaseSpawner.load for the kinds that have them */
function cartNbt(tr: (k: string, ...a: (string | number)[]) => string, cart: Cart, nbt: Record<string, any>) {
  const ctx = { source: null, tr }, b = (v: unknown) => v === true || v === 1;
  if (nbt.CustomName !== undefined) cart.name = renderText(nbt.CustomName, ctx);
  if (Array.isArray(nbt.Motion) && nbt.Motion.length === 3) { cart.vx = +nbt.Motion[0] || 0; cart.vy = +nbt.Motion[1] || 0; cart.vz = +nbt.Motion[2] || 0; }
  if (Array.isArray(nbt.Rotation) && nbt.Rotation.length === 2) { cart.yRot = cart.yRotO = +nbt.Rotation[0] || 0; cart.xRot = cart.xRotO = +nbt.Rotation[1] || 0; }
  const d = cart.cb;
  if (d) {
    d.command = typeof nbt.Command === 'string' ? nbt.Command : ''; d.success = typeof nbt.SuccessCount === 'number' ? nbt.SuccessCount | 0 : 0;
    d.track = nbt.TrackOutput === undefined ? true : b(nbt.TrackOutput);
    d.output = d.track && nbt.LastOutput !== undefined ? renderText(nbt.LastOutput, ctx) : null;
    d.updateLast = nbt.UpdateLastExecution === undefined ? true : b(nbt.UpdateLastExecution);
    d.lastExec = d.updateLast && typeof nbt.LastExecution === 'number' ? nbt.LastExecution : -1;
  }
  const s = cart.spawner;
  if (s) {
    // BaseSpawner.load: the mob of its spawn data and its timings
    const id = nbt.SpawnData?.entity?.id; if (typeof id === 'string') s.id = short(id);
    const num = (k: string, f: keyof typeof s) => { if (typeof nbt[k] === 'number') (s as any)[f] = nbt[k] | 0; };
    num('Delay', 'delay'); num('MinSpawnDelay', 'min'); num('MaxSpawnDelay', 'max'); num('SpawnCount', 'count'); num('MaxNearbyEntities', 'maxNear'); num('RequiredPlayerRange', 'range'); num('SpawnRange', 'spawnRange');
  }
}
command('summon entity', (c) => summon(c, c.src.pos, null));
command('summon entity pos', (c) => summon(c, posOf(c.get<Coords>('pos'), c.src), null));
command('summon entity pos nbt', (c) => summon(c, posOf(c.get<Coords>('pos'), c.src), c.get<Record<string, unknown>>('nbt')));

// ---------------- LocateCommand: the nearest start of a structure (or of any in a #tag), searched by the generator
command('locate structure structure', (c) => {
  const g = c.g, arg = c.get<{ tag: boolean; id: string }>('structure'), printable = (arg.tag ? '#' : '') + arg.id;
  const ids: string[] = arg.tag ? (g.worldgen.structureTags?.[arg.id] as string[] | undefined) ?? [] : [arg.id];
  if (arg.tag && !g.worldgen.structureTags?.[arg.id]) throw c.fail('commands.locate.structure.invalid', printable);
  const [bx, by, bz] = c.src.pos.map(Math.floor), w0 = g.world, src = c.src;
  // (the generator answers later; the message comes then)
  void g.world.ask({ type: 'locateStructure', ids, x: bx, y: by, z: bz }).then((res) => {
    if (g.world !== w0) return;
    if (res?.unknown) { src.sendFailure(c.tr('commands.locate.structure.invalid', printable)); return; }
    const pos = res?.pos as [number, number, number, string] | null;
    if (!pos) { src.sendFailure(c.tr('commands.locate.structure.not_found', printable)); return; }
    const name = arg.tag ? `${printable} (${pos[3]})` : arg.id, f = Math.fround, dx = f(pos[0] - bx), dz = f(pos[2] - bz);
    const dist = Math.floor(f(Math.sqrt(f(f(dx * dx) + f(dz * dz)))));
    src.sendSuccess(() => c.tr('commands.locate.structure.success', name, located(c, pos[0], '~', pos[2]), dist), false);
  });
  return 1;
});
/** LocateCommand.showLocateResult: the place in green brackets, a click puts a teleport there into the chat line */
function located(c: Cmd, x: number, y: number | '~', z: number): string {
  return '§a' + withHover('locate:' + x + ',' + y + ',' + z, c.tr('chat.coordinates.tooltip'), withClick({ action: 'suggest_command', command: `/tp @s ${x} ${y} ${z}` }, '[' + c.tr('chat.coordinates', x, y, z) + ']')) + '§r';
}
// the nearest of a biome (or of any in a #tag) in three dimensions, searched by the generator
command('locate biome biome', (c) => {
  const g = c.g, arg = c.get<{ tag: boolean; id: string }>('biome'), printable = (arg.tag ? '#' : '') + arg.id;
  const ids: string[] = arg.tag ? ((g.worldgen.biomeTags?.[arg.id] as string[] | undefined) ?? []) : [arg.id];
  const [bx, by, bz] = c.src.pos.map(Math.floor), w0 = g.world, src = c.src;
  void g.world.ask({ type: 'locateBiome', biomes: ids, x: bx, y: by, z: bz, radius: 6400, hstep: 32, vstep: 64, minY: g.world.minY + 1, maxY: g.world.buildTop }).then((res) => {
    if (g.world !== w0) return;
    const pos = res?.pos as [number, number, number, string] | null;
    if (!pos) { src.sendFailure(c.tr('commands.locate.biome.not_found', printable)); return; }
    const name = arg.tag ? `${printable} (${pos[3]})` : arg.id, f = Math.fround;
    const dist = Math.floor(f(Math.sqrt(f((pos[0] - bx) ** 2 + (pos[1] - by) ** 2 + (pos[2] - bz) ** 2))));
    src.sendSuccess(() => c.tr('commands.locate.biome.success', name, located(c, pos[0], pos[1], pos[2]), dist), false);
  });
  return 1;
});
// PoiManager.findClosestWithType: the nearest point of interest of a type (or of any in a #tag) within 256 blocks
command('locate poi poi', (c) => {
  const g = c.g, arg = c.get<{ tag: boolean; id: string }>('poi'), printable = (arg.tag ? '#' : '') + arg.id, short = (s: string) => s.replace(/^minecraft:/, '');
  const types = new Set(arg.tag ? POI_TAGS[short(arg.id)] ?? [] : [short(arg.id)]);
  const [bx, by, bz] = c.src.pos.map(Math.floor);
  const hit = g.pois.closest((t) => types.has(t), bx, by, bz, 256);
  if (!hit) throw c.fail('commands.locate.poi.not_found', printable);
  const name = arg.tag ? `${printable} (minecraft:${hit.type})` : arg.id, f = Math.fround;
  const dist = Math.floor(f(Math.sqrt(f(f((hit.x - bx) ** 2) + f((hit.z - bz) ** 2)))));
  c.src.sendSuccess(() => c.tr('commands.locate.poi.success', name, located(c, hit.x, '~', hit.z), dist), false);
  return dist;
});
