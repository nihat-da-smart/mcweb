// CloneCommands (a box of blocks, with their block entities and waiting ticks, copied or moved elsewhere) and
// FillBiomeCommand (the biome of every block in a box).
import { blockBiomeCell } from '../../../engine/world';
import { command, type Cmd } from '../engine';
import { blockPosOf, type Coords } from '../selector';
import type { BlockArg } from '../../brigadier';
import { F } from '../../../shared/stateinfo';
import { blockTest } from './world';
import { blockEntityData, loadBlockEntityData } from '../bedata';
import type { Compound } from '../tag';

/** BlockPosArgument.getLoadedBlockPos in a dimension: only the one the player is in has its chunks loaded */
function loadedIn(c: Cmd, name: string, dim: string): number[] {
  const p = blockPosOf(c.get<Coords>(name), c.src);
  if (dim !== c.g.dim || !c.g.world.isLoaded(p[0], p[2])) throw c.fail('argument.pos.unloaded');
  if (p[1] < c.g.world.minY || p[1] >= c.g.world.buildTop) throw c.fail('argument.pos.outofworld');
  return p;
}
/** Level.hasChunksAt: every chunk under a box */
function chunksAt(c: Cmd, lo: number[], hi: number[]): boolean {
  for (let cx = lo[0] >> 4; cx <= hi[0] >> 4; cx++) for (let cz = lo[2] >> 4; cz <= hi[2] >> 4; cz++) if (!c.g.world.isLoaded(cx << 4, cz << 4)) return false;
  return true;
}
type Mode = 'normal' | 'force' | 'move';
interface Info { x: number; y: number; z: number; s: number; tag: Compound | null; prev: number }
function clone(c: Cmd, filter: ((x: number, y: number, z: number) => boolean) | null, mode: Mode, strict: boolean): number {
  const g = c.g, w = g.world, sim = g.sim, bes = g.survival.blockEntities;
  const fromDim = c.has('sourceDimension') ? c.get<string>('sourceDimension') : c.src.dim, toDim = c.has('targetDimension') ? c.get<string>('targetDimension') : c.src.dim;
  const a = loadedIn(c, 'begin', fromDim), b = loadedIn(c, 'end', fromDim), d = loadedIn(c, 'destination', toDim);
  const lo = [0, 1, 2].map((i) => Math.min(a[i], b[i])), hi = [0, 1, 2].map((i) => Math.max(a[i], b[i]));
  const dhi = [0, 1, 2].map((i) => d[i] + hi[i] - lo[i]);
  // (BoundingBox.fromCorners of the destination and its far corner)
  const dlo = [0, 1, 2].map((i) => Math.min(d[i], dhi[i])), dmax = [0, 1, 2].map((i) => Math.max(d[i], dhi[i]));
  if (mode === 'normal' && fromDim === toDim && dlo[0] <= hi[0] && dmax[0] >= lo[0] && dlo[1] <= hi[1] && dmax[1] >= lo[1] && dlo[2] <= hi[2] && dmax[2] >= lo[2]) throw c.fail('commands.clone.overlap');
  const area = (hi[0] - lo[0] + 1) * (hi[1] - lo[1] + 1) * (hi[2] - lo[2] + 1), limit = g.rules.maxBlockModifications;
  if (area > limit) throw c.fail('commands.clone.toobig', limit, area);
  if (!chunksAt(c, lo, hi) || !chunksAt(c, dlo, dmax)) throw c.fail('argument.pos.unloaded');
  const solid: Info[] = [], withEntity: Info[] = [], other: Info[] = [], clear: number[][] = [];
  const off = [dlo[0] - lo[0], dlo[1] - lo[1], dlo[2] - lo[2]];
  for (let z = lo[2]; z <= hi[2]; z++) for (let y = lo[1]; y <= hi[1]; y++) for (let x = lo[0]; x <= hi[0]; x++) {
    const s = w.getState(x, y, z);
    if (filter && !filter(x, y, z)) continue;
    const tx = x + off[0], ty = y + off[1], tz = z + off[2], prev = w.getState(tx, ty, tz), fl = g.info.flags[s];
    // (BlockEntity.saveCustomOnly: what the block entity keeps, for the copy)
    const be = fl & F.BLOCK_ENTITY ? bes.ensureRaw(x, y, z) : null;
    if (be) { withEntity.push({ x: tx, y: ty, z: tz, s, tag: blockEntityData(g, be), prev }); clear.push([x, y, z]); }
    else if (!(fl & F.SOLID_RENDER) && !(fl & F.FULL_COLLISION)) { other.push({ x: tx, y: ty, z: tz, s, tag: null, prev }); clear.unshift([x, y, z]); }
    else { solid.push({ x: tx, y: ty, z: tz, s, tag: null, prev }); clear.push([x, y, z]); }
  }
  const flags = 2 | (strict ? 816 : 0), barrier = g.blocks.id('barrier'), air = g.blocks.id('air');
  // (a block entity replaced without its side effects is simply gone)
  const set = (x: number, y: number, z: number, s: number, f: number) => { const was = w.getState(x, y, z), r = sim.setBlock(x, y, z, s, f); if ((f & 256) && !sim.keepsBlockEntity(was, s)) bes.discard(x, y, z); return r; };
  if (mode === 'move') {
    for (const [x, y, z] of clear) set(x, y, z, barrier, flags | 816);
    const standard = strict ? flags : 3;
    for (const [x, y, z] of clear) set(x, y, z, air, standard);
  }
  const all = [...solid, ...withEntity, ...other], reverse = all.slice().reverse();
  for (const i of reverse) set(i.x, i.y, i.z, barrier, flags | 816);
  let count = 0;
  for (const i of all) if (set(i.x, i.y, i.z, i.s, flags)) count++;
  for (const i of withEntity) {
    const be = bes.ensureRaw(i.x, i.y, i.z);
    if (i.tag && be) { loadBlockEntityData(g, be, i.tag); bes.changed(be); }
    set(i.x, i.y, i.z, i.s, flags);
  }
  if (!strict) for (const i of reverse) sim.updateNeighboursOnBlockSet(i.x, i.y, i.z, i.prev);
  sim.copyBlockTicks(lo, hi, off);
  if (count === 0) throw c.fail('commands.clone.failed');
  c.ok('commands.clone.success', true, count);
  return count;
}
for (const from of ['', 'from sourceDimension ']) for (const to of ['', 'to targetDimension ']) for (const strict of ['', 'strict ']) {
  const base = `clone ${from}begin end ${to}destination${strict ? ' strict' : ''}`, st = !!strict;
  command(base, (c) => clone(c, null, 'normal', st));
  for (const [word, filt] of [['replace', null], ['masked', 'air'], ['filtered filter', 'filter']] as const) {
    const p = base + ' ' + word;
    const f = (c: Cmd) => (filt === 'air' ? (x: number, y: number, z: number) => !(c.g.info.flags[c.g.world.getState(x, y, z)] & F.AIR) : filt === 'filter' ? blockTest(c, c.get<BlockArg>('filter')) : null);
    command(p, (c) => clone(c, f(c), 'normal', st));
    for (const m of ['force', 'move', 'normal'] as const) command(p + ' ' + m, (c) => clone(c, f(c), m, st));
  }
}

// ---------------- FillBiomeCommand (26.4: block by block, as a chunk keeps a biome for each block)
function fillBiome(c: Cmd, filter: ((biome: string) => boolean) | null): number {
  const g = c.g, w = g.world;
  const a = loadedIn(c, 'from', c.src.dim), b = loadedIn(c, 'to', c.src.dim), biome = c.get<string>('biome'), target = w.biomeNames.indexOf(biome.includes(':') ? biome : 'minecraft:' + biome);
  const lo = [0, 1, 2].map((i) => Math.min(a[i], b[i])), hi = [0, 1, 2].map((i) => Math.max(a[i], b[i]));
  const volume = (hi[0] - lo[0] + 1) * (hi[1] - lo[1] + 1) * (hi[2] - lo[2] + 1), limit = g.rules.maxBlockModifications;
  if (volume > limit) throw c.fail('commands.fillbiome.toobig', limit, volume);
  const chunks: [number, number][] = [];
  for (let cz = lo[2] >> 4; cz <= hi[2] >> 4; cz++) for (let cx = lo[0] >> 4; cx <= hi[0] >> 4; cx++) { if (!w.isLoaded(cx << 4, cz << 4)) throw c.fail('argument.pos.unloaded'); chunks.push([cx, cz]); }
  if (target < 0) throw c.fail('commands.fillbiome.no_changes');
  let changed = 0; const touched: [number, number][] = [];
  // (ChunkAccess.fillBiomes: every block of each chunk, those inside the box whose biome passes the filter set; the world's
  // height is the chunk's)
  const y0 = Math.max(lo[1], w.minY), y1 = Math.min(hi[1], w.buildTop - 1);
  for (const [cx, cz] of chunks) {
    const before = changed; let arr: Uint8Array | null = null;
    const x0 = Math.max(lo[0], cx << 4), x1 = Math.min(hi[0], (cx << 4) + 15), z0 = Math.max(lo[2], cz << 4), z1 = Math.min(hi[2], (cz << 4) + 15);
    for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      const cur = g.biomeIndexAt(x, y, z);
      if (filter && !filter(w.biomeNames[cur] ?? '')) continue;
      if (cur === target) continue;
      arr ??= w.blockBiomesOf(cx, cz, g.biomeIndexAt);
      if (!arr) continue;
      arr[blockBiomeCell(x, y, z)] = target; changed++;
    }
    if (changed !== before) touched.push([cx, cz]);
  }
  if (changed === 0) throw c.fail('commands.fillbiome.no_changes');
  w.biomesChanged(touched);
  c.ok('commands.fillbiome.success.count', true, changed, lo[0], lo[1], lo[2], hi[0], hi[1], hi[2]);
  return changed;
}
command('fillbiome from to biome', (c) => fillBiome(c, null));
command('fillbiome from to biome replace filter', (c) => {
  const f = c.get<{ tag: boolean; id: string }>('filter'), g = c.g;
  const ids = f.tag ? new Set(((g.worldgen.biomeTags?.[f.id] as string[] | undefined) ?? []).map((n) => (n.includes(':') ? n : 'minecraft:' + n))) : new Set([f.id]);
  return fillBiome(c, (b) => ids.has(b));
});
