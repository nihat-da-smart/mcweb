// PlaceCommand: a configured feature, a template, a structure or a jigsaw placed in the live world. The generator lives on
// the workers, so each is worked out there over copies of the chunks it covers and made real here when the worker answers;
// the command's message comes then (and its result is 1 at once).
import { command, type Cmd } from '../engine';
import type { ResourceOrId } from '../../brigadier';
import { loadedBlockPos } from './data';
import { transformPos } from '../../../gen/struct/tplace';
import { type Compound, fromJson, put, long, remove, list, double, getNum, getString, byteValue, byte, plain } from '../tag';
import { loadBlockEntityData } from '../bedata';
import { createEntity } from './world';
import { templateJson, type Tmpl } from '../../templates';

type Game = Cmd['g'];
interface LiveResult { ok: boolean; error?: string | null; writes: Int32Array; bes: any[]; ents: any[]; placed: Int32Array; ticks: Int32Array }

command(['place feature feature', 'place feature feature pos'], (c: Cmd) => {
  const g = c.g, arg = c.get<ResourceOrId>('feature');
  const p = c.has('pos') ? loadedBlockPos(c, 'pos') : c.src.pos.map(Math.floor);
  // (the chunks around it must be there: the feature may reach into them)
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) if (!g.world.isLoaded(((p[0] >> 4) + dx) << 4, ((p[2] >> 4) + dz) << 4)) throw c.fail('argument.pos.unloaded');
  const job = g.world.placeFeature((arg.id ?? arg.inline) as string, p[0], p[1], p[2], []);
  if (!job) throw c.fail('argument.pos.unloaded');
  const w0 = g.world, src = c.src;
  void job.then((res) => {
    if (g.world !== w0) return;
    if (!res.ok) { src.sendFailure(c.tr('commands.place.feature.failed')); return; }
    for (let k = 0; k < res.writes.length; k += 4) g.sim.setBlock(res.writes[k], res.writes[k + 1], res.writes[k + 2], res.writes[k + 3], 3);
    if (res.bes?.length) g.survival.blockEntities.fromStructure(res.bes);
    src.sendSuccess(() => (arg.id ? c.tr('commands.place.feature.success', arg.id, p[0], p[1], p[2]) : c.tr('commands.place.feature.success.inline', p[0], p[1], p[2])), true);
  });
  return 1;
});

/**
 * What a placement on a worker wrote, made real in the live world. Every block is set first with nothing beyond it (update
 * flags 18; a block with data is a barrier before that, flags 820, so that the block entity there goes without a trace, as
 * StructureTemplate.placeInWorld does), then the neighbours of what was placed with flags 2 update their shapes, templates
 * placed without a known shape tell their neighbours (Level.updateNeighborsAt), the ticks asked for are scheduled and the
 * entities come. Nothing lands in a chunk that is not loaded.
 */
function applyLive(g: Game, res: LiveResult, turn: { rot: number; mirror: number } = { rot: 0, mirror: 0 }) {
  const sim = g.sim, world = g.world, sb = g.blocks.stateBlock, barrier = g.blocks.id('barrier');
  const live = (x: number, z: number) => world.isLoaded(x, z);
  const bes = res.bes.filter((b) => live(b.x, b.z)), withData = new Set(bes.map((b) => b.x + ',' + b.y + ',' + b.z));
  const w = res.writes;
  for (let k = 0; k < w.length; k += 5) {
    const x = w[k], y = w[k + 1], z = w[k + 2]; if (!live(x, z)) continue;
    const key = x + ',' + y + ',' + z;
    if (withData.delete(key)) sim.setBlock(x, y, z, barrier, 820);
    sim.setBlock(x, y, z, w[k + 3], 18);
  }
  // (a block entity whose block was there already is made anew all the same)
  for (const key of withData) {
    const [x, y, z] = key.split(',').map(Number), s = world.getState(x, y, z);
    sim.setBlock(x, y, z, barrier, 820); sim.setBlock(x, y, z, s, 18);
  }
  if (bes.length) g.survival.blockEntities.fromStructure(bes);
  // (the data of a template of the world or of a pack, as it was kept: BlockEntity.loadWithComponents)
  for (const be of bes) {
    const t = be.nbt?.__t; if (!t) continue;
    const e = g.survival.blockEntities.get(be.x, be.y, be.z), tag = fromJson(t) as Compound | null; if (!e || !tag) continue;
    if (typeof be.nbt.LootTableSeed === 'string') put(tag, 'LootTableSeed', long(BigInt(be.nbt.LootTableSeed)));
    loadBlockEntityData(g, e, tag); g.survival.blockEntities.changed(e);
  }
  for (let k = 0; k < w.length; k += 5) {
    if (w[k + 4] !== 1) continue;
    const x = w[k], y = w[k + 1], z = w[k + 2]; if (!live(x, z)) continue;
    const s = world.getState(x, y, z); sim.updateNeighbourShapes(s, x, y, z, 2); sim.updateIndirectNeighbourShapes(s, x, y, z, 2);
  }
  const p = res.placed;
  for (let k = 0; k < p.length; k += 3) { const x = p[k], y = p[k + 1], z = p[k + 2]; if (live(x, z)) sim.updateNeighborsAt(x, y, z, sb[world.getState(x, y, z)]); }
  const t = res.ticks, keep: number[] = [];
  for (let k = 0; k < t.length; k += 5) if (live(t[k], t[k + 2])) keep.push(t[k], t[k + 1], t[k + 2], t[k + 3], t[k + 4]);
  if (keep.length) sim.unpackTicks(Int32Array.from(keep));
  const ents = res.ents.filter((e) => live(Math.floor(e.x), Math.floor(e.z)));
  g.structureEntities(ents.filter((e) => !e.nbt?.__t));
  for (const e of ents) if (e.nbt?.__t) templateEntity(g, e, turn.rot, turn.mirror);
}
/** Direction.getClockWise (by the 2D values: south, west, north, east) and Mirror.mirror of a direction across x or z */
const turned = (d: number, rot: number, mirror: number) => { d = (d + rot) & 3; return mirror === 1 && (d & 1) === 0 ? d ^ 2 : mirror === 2 && (d & 1) === 1 ? d ^ 2 : d; };
const D3_TO_2D = [-1, -1, 2, 0, 1, 3], D2_TO_3D = [3, 4, 2, 5];
/**
 * StructureTemplate.placeEntities for an entity whose data was kept whole: made from it (EntityType.create) where the
 * template puts it, without its UUID, turned (Entity.rotate, then mirror); what hangs on a wall faces the way it is turned
 */
function templateEntity(g: Game, e: { x: number; y: number; z: number; yaw: number; nbt: any }, rot: number, mirror: number) {
  const tag = fromJson(e.nbt.__t) as Compound | null; if (!tag) return;
  const type = (getString(tag, 'id') ?? '').replace(/^minecraft:/, ''); if (!type) return;
  remove(tag, 'UUID'); put(tag, 'Pos', list([double(e.x), double(e.y), double(e.z)]));
  const f3 = getNum(tag, 'Facing'), f2 = getNum(tag, 'facing');
  if ((type === 'item_frame' || type === 'glow_item_frame') && f3) { const d = byteValue(f3); if (d >= 2 && d <= 5) put(tag, 'Facing', byte(D2_TO_3D[turned(D3_TO_2D[d], rot, mirror)])); }
  if (type === 'painting' && f2) put(tag, 'facing', byte(turned(byteValue(f2) & 3, rot, mirror)));
  const made = createEntity(g, type, e.x, e.y, e.z, plain(tag) as Record<string, unknown>, tag, 'structure', (k, ...a) => g.uiAssets.tr(k, ...a));
  if (!made || made === 'peaceful' || !made.ref || type === 'painting' || type === 'item_frame' || type === 'glow_item_frame') return;
  // (Entity.snapTo: where it goes, at its turned rotation)
  const v = g.cmdEntities.of(made.ref); if (v) v.teleport(e.x, e.y, e.z, e.yaw, v.pitch);
}
/** PlaceCommand.checkLoaded: every chunk from one corner to the other */
function allLoaded(g: Game, x0: number, z0: number, x1: number, z1: number): boolean {
  for (let cz = Math.min(z0, z1) >> 4; cz <= Math.max(z0, z1) >> 4; cz++) for (let cx = Math.min(x0, x1) >> 4; cx <= Math.max(x0, x1) >> 4; cx++) if (!g.world.isLoaded(cx << 4, cz << 4)) return false;
  return true;
}

// ---------------- place template: a template (the world's own, a pack's, the game's), turned, mirrored, partly left out
const ROTATIONS: Record<string, number> = { none: 0, clockwise_90: 1, '180': 2, counterclockwise_90: 3 };
const MIRRORS: Record<string, number> = { none: 0, left_right: 1, front_back: 2 };
/**
 * StructureTemplate.placeInWorld of a template in the live world (update flags 2, with 816 when strict), worked out on a
 * worker over copies of the chunks it reaches (from those of the corner and the far corner to those the turned template
 * reaches into) and made real here when it answers; `done` hears whether it was placed
 */
export function placeTemplateLive(g: Game, id: string, t: Tmpl, pos: number[], rot: number, mirror: number, integrity: number, seed: bigint | number, strict: boolean, ignoreEntities: boolean, done?: (ok: boolean) => void) {
  const size = t.size;
  const a = transformPos(0, 0, 0, mirror, rot, [0, 0, 0]), b = transformPos(size[0] - 1, size[1] - 1, size[2] - 1, mirror, rot, [0, 0, 0]);
  const xs = [pos[0], pos[0] + size[0], pos[0] + a[0], pos[0] + b[0]], zs = [pos[2], pos[2] + size[2], pos[2] + a[2], pos[2] + b[2]];
  const w0 = g.world, data = t.tag ? templateJson(g, t.tag) : null;
  void g.world.placeLive({ kind: 'template', template: id, templateData: data, pos, rot, mirror, integrity, tseed: String(seed), strict, ignoreEntities }, Math.min(...xs) >> 4, Math.min(...zs) >> 4, Math.max(...xs) >> 4, Math.max(...zs) >> 4).then((res) => {
    if (g.world !== w0) return;
    if (res.ok) applyLive(g, res, { rot, mirror });
    done?.(res.ok);
  });
}
function placeTemplate(c: Cmd, pos: number[], rot: number, mirror: number, integrity: number, seed: number, strict: boolean): number {
  const g = c.g, id = c.get<string>('template'), t = g.templates.get(id);
  if (!t) throw c.fail('commands.place.template.invalid', id);
  const size = t.size;
  if (!allLoaded(g, pos[0], pos[2], pos[0] + size[0], pos[2] + size[2])) throw c.fail('argument.pos.unloaded');
  const src = c.src;
  placeTemplateLive(g, id, t, pos, rot, mirror, integrity, seed, strict, false, (ok) => {
    if (!ok) { src.sendFailure(c.tr('commands.place.template.failed')); return; }
    src.sendSuccess(() => c.tr('commands.place.template.success', id, pos[0], pos[1], pos[2]), true);
  });
  return 1;
}
const templateArgs = (c: Cmd, upTo: number): number => {
  const pos = upTo > 0 ? loadedBlockPos(c, 'pos') : c.src.pos.map(Math.floor);
  const rot = upTo > 1 ? ROTATIONS[c.get<string>('rotation')] : 0, mirror = upTo > 2 ? MIRRORS[c.get<string>('mirror')] : 0;
  return placeTemplate(c, pos, rot, mirror, upTo > 3 ? c.get<number>('integrity') : 1, upTo > 4 ? c.get<number>('seed') : 0, upTo > 5);
};
command('place template template', (c) => templateArgs(c, 0));
command('place template template pos', (c) => templateArgs(c, 1));
command('place template template pos rotation', (c) => templateArgs(c, 2));
command('place template template pos rotation mirror', (c) => templateArgs(c, 3));
command('place template template pos rotation mirror integrity', (c) => templateArgs(c, 4));
command('place template template pos rotation mirror integrity seed', (c) => templateArgs(c, 5));
command('place template template pos rotation mirror integrity seed strict', (c) => templateArgs(c, 6));

// ---------------- place structure: a structure's start in the chunk of the position, whatever the biome
function placeStructure(c: Cmd, withPos: boolean): number {
  const g = c.g, id = c.get<string>('structure');
  if (!(g.world.structInfo?.structures ?? []).includes(id)) throw c.fail('commands.place.structure.invalid', id);
  const pos = withPos ? loadedBlockPos(c, 'pos') : c.src.pos.map(Math.floor), cx = pos[0] >> 4, cz = pos[2] >> 4;
  const w0 = g.world, src = c.src, fail = () => src.sendFailure(c.tr('commands.place.structure.failed'));
  void g.world.ask({ type: 'placeInfo', kind: 'structure', structure: id, cx, cz }).then((info) => {
    if (g.world !== w0) return;
    if (!info?.box) { fail(); return; }
    const [x0, , z0, x1, , z1] = info.box as number[];
    if (!allLoaded(g, x0, z0, x1, z1)) { src.sendFailure(c.tr('argument.pos.unloaded')); return; }
    void g.world.placeLive({ kind: 'structure', structure: id, cx, cz }, x0 >> 4, z0 >> 4, x1 >> 4, z1 >> 4).then((res) => {
      if (g.world !== w0) return;
      if (!res.ok) { fail(); return; }
      applyLive(g, res);
      src.sendSuccess(() => c.tr('commands.place.structure.success', id, pos[0], pos[1], pos[2]), true);
    });
  });
  return 1;
}
command('place structure structure', (c) => placeStructure(c, false));
command('place structure structure pos', (c) => placeStructure(c, true));

// ---------------- place jigsaw: pieces grown from a pool's start, anchored by the jigsaw of a name
function placeJigsaw(c: Cmd, withPos: boolean): number {
  const g = c.g, pool = c.get<string>('pool');
  if (!(g.world.structInfo?.pools ?? []).includes(pool)) throw c.fail('commands.place.jigsaw.invalid', pool);
  const target = c.get<string>('target'), depth = c.get<number>('max_depth');
  const pos = withPos ? loadedBlockPos(c, 'position') : c.src.pos.map(Math.floor);
  if (!g.world.isLoaded(pos[0], pos[2])) throw c.fail('argument.pos.unloaded');
  const w0 = g.world, src = c.src, fail = () => src.sendFailure(c.tr('commands.place.jigsaw.failed'));
  const msg = { kind: 'jigsaw', pool, target, depth, x: pos[0], y: pos[1], z: pos[2], pos };
  void g.world.ask({ ...msg, type: 'placeInfo' }).then((info) => {
    if (g.world !== w0) return;
    if (!info?.box) { fail(); return; }
    // (the pieces go wherever they reach, BoundingBox.infinite: what lies in chunks that are not loaded is left out)
    const [x0, , z0, x1, , z1] = info.box as number[];
    void g.world.placeLive(msg, x0 >> 4, z0 >> 4, x1 >> 4, z1 >> 4).then((res) => {
      if (g.world !== w0) return;
      if (!res.ok) { fail(); return; }
      applyLive(g, res);
      src.sendSuccess(() => c.tr('commands.place.jigsaw.success', pos[0], pos[1], pos[2]), true);
    });
  });
  return 1;
}
command('place jigsaw pool target max_depth', (c) => placeJigsaw(c, false));
command('place jigsaw pool target max_depth position', (c) => placeJigsaw(c, true));
