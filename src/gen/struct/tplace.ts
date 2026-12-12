// StructureTemplate.placeInWorld in full, for the structure pieces built from templates (igloos, shipwrecks, ocean ruins,
// ruined portals and the rest): rotation about a pivot, mirroring, the structure processors, waterlogging, the shape
// updates of what was placed, block entities with their loot seeds, and the template's entities.
import type { Core } from '../feat/core';
import { LegacyRandom, type RandomSource } from '../random';
import { getSeedBig } from '../num';
import { WORLD_SURFACE_WG, OCEAN_FLOOR_WG, UP, NORTH, EAST, SOUTH, WEST, DX, DY, DZ, HORIZONTAL } from '../feat/level';
import { BB, type Template, type TInfo } from './jigsaw';
import type { GenOut } from './place';

/** a block as the processors pass it along (world position) */
export interface PInfo { x: number; y: number; z: number; s: number; nbt: any }
/** StructureProcessor: processBlock, and for some a look at the whole piece afterwards */
export interface TProc {
  process(D: Core, pos: number[], ref: number[], original: TInfo, p: PInfo, st: TSettings): PInfo | null;
  wholePiece?: boolean;
  finalize?(D: Core, pos: number[], ref: number[], originals: TInfo[], list: PInfo[], st: TSettings): PInfo[];
}
/** StructurePlaceSettings */
export interface TSettings {
  rot: number; mirror: number; pivot: number[]; box: BB | null; procs: TProc[];
  waterlog: boolean; knownShape: boolean; ignoreEntities: boolean; finalizeEntities: boolean;
  /** the settings' own random (palette choice and the processors' rolls), or positional ones when null */
  random: RandomSource | null;
  /** placed in the live world (a command): a block that is already there is not placed again (Level.setBlock is false) */
  live?: boolean;
}
export const settings = (o: Partial<TSettings> = {}): TSettings => ({ rot: 0, mirror: 0, pivot: [0, 0, 0], box: null, procs: [], waterlog: true, knownShape: false, ignoreEntities: false, finalizeEntities: false, random: null, ...o });
/** StructurePlaceSettings.getRandom */
export const settingsRandom = (st: TSettings, x: number, y: number, z: number): RandomSource => st.random ?? new LegacyRandom(getSeedBig(x, y, z));

/** StructureTemplate.transform(BlockPos): mirrored, then turned about the pivot */
export function transformPos(x: number, y: number, z: number, mirror: number, rot: number, pivot: number[]): [number, number, number] {
  if (mirror === 1) z = -z; else if (mirror === 2) x = -x;
  const px = pivot[0], pz = pivot[2];
  switch (rot) {
    case 3: return [px - pz + z, y, px + pz - x];
    case 1: return [px + pz - z, y, pz - px + x];
    case 2: return [px + px - x, y, pz + pz - z];
    default: return [x, y, z];
  }
}
/** StructureTemplate.transform(Vec3) */
export function transformVec(x: number, y: number, z: number, mirror: number, rot: number, pivot: number[]): [number, number, number] {
  if (mirror === 1) z = 1 - z; else if (mirror === 2) x = 1 - x;
  const px = pivot[0], pz = pivot[2];
  switch (rot) {
    case 3: return [px - pz + z, y, px + pz + 1 - x];
    case 1: return [px + pz + 1 - z, y, pz - px + x];
    case 2: return [px + px + 1 - x, y, pz + pz + 1 - z];
    default: return [x, y, z];
  }
}
/** StructureTemplate.getBoundingBox */
export function templateBox(t: Template, pos: number[], rot: number, pivot: number[], mirror: number): BB {
  const a = transformPos(0, 0, 0, mirror, rot, pivot), b = transformPos(t.sx - 1, t.sy - 1, t.sz - 1, mirror, rot, pivot);
  return BB.corners(a[0], a[1], a[2], b[0], b[1], b[2]).move(pos[0], pos[1], pos[2]);
}
/** StructureTemplate.getZeroPositionWithTransform */
export function zeroPositionWithTransform(pos: number[], mirror: number, rot: number, sizeX: number, sizeZ: number): number[] {
  sizeX--; sizeZ--;
  const mx = mirror === 2 ? sizeX : 0, mz = mirror === 1 ? sizeZ : 0;
  switch (rot) {
    case 3: return [pos[0] + mz, pos[1], pos[2] + sizeX - mx];
    case 1: return [pos[0] + sizeZ - mz, pos[1], pos[2] + mx];
    case 2: return [pos[0] + sizeX - mx, pos[1], pos[2] + sizeZ - mz];
    default: return [pos[0] + mx, pos[1], pos[2] + mz];
  }
}
/** StructurePlaceSettings.getRandomPalette */
export function paletteOf(t: Template, st: TSettings, pos: number[]): TInfo[] {
  const n = t.palettes.length;
  return t.palettes[st.random ? st.random.nextIntB(n) : n <= 1 ? 0 : new LegacyRandom(getSeedBig(pos[0], pos[1], pos[2])).nextIntB(n)];
}
/** StructureTemplate.filterBlocks: the blocks of one kind, moved into the world and turned (structure blocks with their data markers) */
export function filterBlocks(D: Core, t: Template, pos: number[], st: TSettings, block: string): PInfo[] {
  const out: PInfo[] = [], bi = D.blocks.block(block);
  for (const i of paletteOf(t, st, pos)) {
    if (D.blocks.stateBlock[i.s] !== bi) continue;
    const p = transformPos(i.x, i.y, i.z, st.mirror, st.rot, st.pivot), x = p[0] + pos[0], y = p[1] + pos[1], z = p[2] + pos[2];
    if (st.box && !st.box.inside(x, y, z)) continue;
    out.push({ x, y, z, s: D.info.rotated(i.s, st.rot) >= 0 ? D.info.rotated(i.s, st.rot) : i.s, nbt: i.nbt });
  }
  return out;
}

const RANDOMIZABLE = new Set(['chest', 'trapped_chest', 'barrel', 'dispenser', 'dropper', 'hopper', 'decorated_pot', 'crafter']);
const copy = (o: any) => (o == null ? null : JSON.parse(JSON.stringify(o)));

/** StructureTemplate.placeInWorld (update flags 2: no neighbour updates beyond the shapes) */
export function placeInWorld(D: Core, t: Template, pos: number[], ref: number[], st: TSettings, random: RandomSource, out: GenOut): boolean {
  if (!t.palettes.length) return false;
  const infos = paletteOf(t, st, pos);
  if ((!infos.length && (st.ignoreEntities || !t.entities.length)) || t.sx < 1 || t.sy < 1 || t.sz < 1) return false;
  const L = D.L, b = D.blocks, box = st.box;
  const done = processBlockInfos(D, pos, ref, st, infos);
  const placed: number[] = [], toFill: number[] = [], locked = new Set<string>();
  let x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1e9, y1 = -1e9, z1 = -1e9;
  const waterlogIn = (x: number, y: number, z: number, s: number, fluid: number) => {
    // SimpleWaterloggedBlock.placeLiquid: only a water source fills it
    if (b.get(s, 'waterlogged') !== 'false' || (fluid & 7) !== 5) return false;
    L.set(x, y, z, b.with(s, 'waterlogged', 'true')); L.fluidTick(x, y, z, 5); return true;
  };
  for (const p of done) {
    if (box && !box.inside(p.x, p.y, p.z)) continue;
    const prev = st.waterlog ? L.fluid[L.get(p.x, p.y, p.z)] : -1;
    let s = p.s;
    if (st.mirror) { const m = D.info.mirrored(s, st.mirror); if (m >= 0) s = m; }
    if (st.rot) { const r = D.info.rotated(s, st.rot); if (r >= 0) s = r; }
    // (with data the block is first made a barrier, so that it always changes and its old block entity goes)
    if (st.live && !p.nbt && L.get(p.x, p.y, p.z) === s) continue;
    if (!L.set(p.x, p.y, p.z, s)) continue;
    if (out.placed && !st.knownShape) out.placed.push(p.x, p.y, p.z);
    if (p.x < x0) x0 = p.x; if (p.y < y0) y0 = p.y; if (p.z < z0) z0 = p.z; if (p.x > x1) x1 = p.x; if (p.y > y1) y1 = p.y; if (p.z > z1) z1 = p.z;
    placed.push(p.x, p.y, p.z);
    if (p.nbt && (D.info.flags[s] & 256) !== 0) {
      const nbt = p.nbt;
      if (RANDOMIZABLE.has(b.names[b.stateBlock[s]]) || b.names[b.stateBlock[s]].endsWith('shulker_box')) nbt.LootTableSeed = String(random.nextLong());
      out.bes.push({ x: p.x, y: p.y, z: p.z, nbt });
    }
    if (prev >= 0) {
      if ((L.fluid[s] & 4) !== 0) locked.add(p.x + ',' + p.y + ',' + p.z);
      else if (b.hasProp(s, 'waterlogged')) { waterlogIn(p.x, p.y, p.z, s, prev); if ((prev & 4) === 0) toFill.push(p.x, p.y, p.z); }
    }
  }
  const FILL = [UP, NORTH, EAST, SOUTH, WEST];
  for (let filled = true; filled && toFill.length; ) {
    filled = false;
    for (let i = 0; i < toFill.length; i += 3) {
      const x = toFill[i], y = toFill[i + 1], z = toFill[i + 2]; let fluid = L.fluid[L.get(x, y, z)];
      for (let k = 0; k < FILL.length && (fluid & 4) === 0; k++) {
        const d = FILL[k], nx = x + DX[d], ny = y + DY[d], nz = z + DZ[d], nf = L.fluid[L.get(nx, ny, nz)];
        if ((nf & 4) !== 0 && !locked.has(nx + ',' + ny + ',' + nz)) fluid = nf;
      }
      if ((fluid & 4) === 0) continue;
      const s = L.get(x, y, z);
      if (!b.hasProp(s, 'waterlogged')) continue;
      waterlogIn(x, y, z, s, fluid); filled = true; toFill.splice(i, 3); i -= 3;
    }
  }
  if (x0 <= x1 && !st.knownShape) {
    const sx = x1 - x0 + 1, sy = y1 - y0 + 1, sz = z1 - z0 + 1, shape = new Uint8Array(sx * sy * sz);
    for (let i = 0; i < placed.length; i += 3) shape[((placed[i] - x0) * sy + (placed[i + 1] - y0)) * sz + (placed[i + 2] - z0)] = 1;
    D.shapes.updateShapeAtEdge(L, L, L.random, shape, sx, sy, sz, x0, y0, z0);
    for (let i = 0; i < placed.length; i += 3) {
      const x = placed[i], y = placed[i + 1], z = placed[i + 2], s = L.get(x, y, z), ns = D.shapes.fromNeighbours(s, x, y, z, L, L, L.random);
      if (ns !== s) L.set(x, y, z, ns);
    }
  }
  if (!st.ignoreEntities) placeEntities(t, pos, st, out);
  return true;
}
/** StructureTemplate.processBlockInfos */
export function processBlockInfos(D: Core, pos: number[], ref: number[], st: TSettings, infos: TInfo[]): PInfo[] {
  const onlyChunk = !st.procs.some((q) => q.wholePiece), box = st.box;
  const originals: TInfo[] = [];
  let list: PInfo[] = [];
  for (const o of infos) {
    const q = transformPos(o.x, o.y, o.z, st.mirror, st.rot, st.pivot), x = q[0] + pos[0], y = q[1] + pos[1], z = q[2] + pos[2];
    if (onlyChunk && box && !box.inside(x, y, z)) continue;
    let p: PInfo | null = { x, y, z, s: o.s, nbt: copy(o.nbt) };
    for (const pr of st.procs) { p = pr.process(D, pos, ref, o, p, st); if (!p) break; }
    if (p) { list.push(p); originals.push(o); }
  }
  for (const pr of st.procs) if (pr.finalize) list = pr.finalize(D, pos, ref, originals, list, st);
  return list;
}
/** StructureTemplate.placeEntities: moved, turned and mirrored with the piece */
function placeEntities(t: Template, pos: number[], st: TSettings, out: GenOut) {
  for (const e of t.entities) {
    const bp = transformPos(e.blockPos[0], e.blockPos[1], e.blockPos[2], st.mirror, st.rot, st.pivot), bx = bp[0] + pos[0], by = bp[1] + pos[1], bz = bp[2] + pos[2];
    if (st.box && !st.box.inside(bx, by, bz)) continue;
    const v = transformVec(e.pos[0], e.pos[1], e.pos[2], st.mirror, st.rot, st.pivot);
    const nbt = copy(e.nbt); delete nbt.UUID;
    // Entity.rotate and Entity.mirror
    const wrap = (a: number) => { a %= 360; if (a >= 180) a -= 360; if (a < -180) a += 360; return a; };
    const y0 = nbt.Rotation?.[0] ?? 0;
    let yaw = wrap(y0 + [0, 90, 180, 270][st.rot]);
    const m = st.mirror === 2 ? -wrap(y0) : st.mirror === 1 ? 180 - wrap(y0) : wrap(y0);
    yaw += m - y0;
    out.ents.push({ x: v[0] + pos[0], y: v[1] + pos[1], z: v[2] + pos[2], yaw, nbt, finalize: st.finalizeEntities, rot: st.rot, mirror: st.mirror });
  }
}

// ---------------------------------------------------------------- processors
/** BlockIgnoreProcessor: some blocks are left out */
export function ignoreProc(D: Core, names: string[]): TProc {
  const set = new Set(names.map((n) => D.blocks.block(n)));
  return { process: (_D, _pos, _ref, _o, p) => (set.has(D.blocks.stateBlock[p.s]) ? null : p) };
}
/** BlockRotProcessor: blocks (of a set, or all) kept with the integrity's chance */
export function rotProc(integrity: number, rottable: Uint8Array | null): TProc {
  const f = Math.fround(integrity);
  return { process: (_D, _pos, _ref, _o, p, st) => ((!rottable || rottable[p.s] === 1) && !(settingsRandom(st, p.x, p.y, p.z).nextFloat() <= f) ? null : p) };
}
/** BlockAgeProcessor: stone bricks crack and grow moss, stairs and slabs age, obsidian cries */
export function ageProc(D: Core, mossiness: number): TProc {
  const fr = Math.fround, moss = fr(mossiness), b = D.blocks, st = (n: string) => b.parse(n);
  const stairsTag = D.blockSet('#minecraft:stairs'), slabsTag = D.blockSet('#minecraft:slabs'), wallsTag = D.blockSet('#minecraft:walls');
  const withPropsOf = (name: string, from: number) => { let s = st(name); for (const [k] of b.props[b.stateBlock[s]]) { const v = b.get(from, k); if (v !== undefined && b.hasProp(from, k)) s = b.with(s, k, v); } return s; };
  const randomStairs = (r: RandomSource, name: string) => { const dir = HORIZONTAL[r.nextIntB(4)]; return b.with(b.with(st(name), 'facing', ['', '', 'north', 'south', 'west', 'east'][dir]), 'half', ['top', 'bottom'][r.nextIntB(2)]); };
  const pick = (r: RandomSource, l: number[]) => l[r.nextIntB(l.length)];
  const pickMoss = (r: RandomSource, non: () => number[], mossy: () => number[]) => (r.nextFloat() < moss ? pick(r, mossy()) : pick(r, non()));
  return {
    process: (_D, _pos, _ref, _o, p, sts) => {
      const r = settingsRandom(sts, p.x, p.y, p.z), n = b.names[b.stateBlock[p.s]];
      let ns = -1;
      if (n === 'stone_bricks' || n === 'stone' || n === 'chiseled_stone_bricks') {
        if (!(r.nextFloat() >= 0.5)) { const non = [st('cracked_stone_bricks'), randomStairs(r, 'stone_brick_stairs')], mossy = [st('mossy_stone_bricks'), randomStairs(r, 'mossy_stone_brick_stairs')]; ns = pickMoss(r, () => non, () => mossy); }
      } else if (stairsTag[p.s]) {
        if (!(r.nextFloat() >= 0.5)) { const mossy = [withPropsOf('mossy_stone_brick_stairs', p.s), st('mossy_stone_brick_slab')]; ns = pickMoss(r, () => [st('stone_slab'), st('stone_brick_slab')], () => mossy); }
      } else if (slabsTag[p.s]) { if (r.nextFloat() < moss) ns = withPropsOf('mossy_stone_brick_slab', p.s); }
      else if (wallsTag[p.s]) { if (r.nextFloat() < moss) ns = withPropsOf('mossy_stone_brick_wall', p.s); }
      else if (n === 'obsidian') { if (r.nextFloat() < fr(0.15)) ns = st('crying_obsidian'); }
      return ns >= 0 ? { x: p.x, y: p.y, z: p.z, s: ns, nbt: p.nbt } : p;
    },
  };
}
const BLACKSTONE: Record<string, string> = Object.fromEntries('cobblestone,blackstone;mossy_cobblestone,blackstone;stone,polished_blackstone;stone_bricks,polished_blackstone_bricks;mossy_stone_bricks,polished_blackstone_bricks;cobblestone_stairs,blackstone_stairs;mossy_cobblestone_stairs,blackstone_stairs;stone_stairs,polished_blackstone_stairs;stone_brick_stairs,polished_blackstone_brick_stairs;mossy_stone_brick_stairs,polished_blackstone_brick_stairs;cobblestone_slab,blackstone_slab;mossy_cobblestone_slab,blackstone_slab;smooth_stone_slab,polished_blackstone_slab;stone_slab,polished_blackstone_slab;stone_brick_slab,polished_blackstone_brick_slab;mossy_stone_brick_slab,polished_blackstone_brick_slab;stone_brick_wall,polished_blackstone_brick_wall;mossy_stone_brick_wall,polished_blackstone_brick_wall;cobblestone_wall,blackstone_wall;mossy_cobblestone_wall,blackstone_wall;chiseled_stone_bricks,chiseled_polished_blackstone;cracked_stone_bricks,cracked_polished_blackstone_bricks;iron_bars,iron_chain'.split(';').map((q) => q.split(',')));
/** BlackstoneReplaceProcessor: the Nether's version of the stone blocks, keeping facing, half and slab type */
export function blackstoneProc(D: Core): TProc {
  const b = D.blocks;
  return {
    process: (_D, _pos, _ref, _o, p) => {
      const to = BLACKSTONE[b.names[b.stateBlock[p.s]]]; if (!to || !b.has(to)) return p;
      let s = b.parse(to);
      for (const k of ['facing', 'half', 'type']) if (b.hasProp(p.s, k) && b.hasProp(s, k)) s = b.with(s, k, b.get(p.s, k)!);
      return { x: p.x, y: p.y, z: p.z, s, nbt: p.nbt };
    },
  };
}
/** LavaSubmergedBlockProcessor: what is not a full block stays lava where lava was */
export function lavaSubmergedProc(D: Core): TProc {
  const lava = D.blocks.block('lava');
  return { process: (_D, _pos, _ref, _o, p) => (D.blocks.stateBlock[D.L.get(p.x, p.y, p.z)] === lava && D.info.collision[p.s] !== 1 ? { x: p.x, y: p.y, z: p.z, s: D.blocks.parse('lava'), nbt: p.nbt } : p) };
}
/** ProtectedBlockProcessor: blocks of a tag in the world are not replaced */
export function protectedProc(D: Core, tag: string): TProc {
  const set = D.blockSet(tag);
  return { process: (_D, _pos, _ref, _o, p) => (set[D.L.get(p.x, p.y, p.z)] === 1 ? null : p) };
}
/** GravityProcessor: the block follows a world generation heightmap */
export function gravityProc(D: Core, heightmap: string, offset: number): TProc {
  const type = heightmap === 'OCEAN_FLOOR_WG' ? OCEAN_FLOOR_WG : WORLD_SURFACE_WG;
  return { process: (_D, _pos, _ref, o, p) => ({ x: p.x, y: D.L.height(type, p.x, p.z) + offset + o.y, z: p.z, s: p.s, nbt: p.nbt }) };
}
/** RuleProcessor with ProcessorRule entries: input and location predicates (and the position test), one positional random for all */
export function ruleProc(D: Core, rules: { input: any; location: any; position?: any; output: string; loot?: string }[]): TProc {
  const rs = rules.map((r) => ({ input: D.rule(r.input), loc: D.rule(r.location), pos: posTest(r.position), out: D.blocks.parse(r.output), loot: r.loot }));
  return {
    process: (_D, _pos, ref, o, p) => {
      const rnd = new LegacyRandom(getSeedBig(p.x, p.y, p.z)), here = D.L.get(p.x, p.y, p.z);
      for (const r of rs) if (r.input(p.s, rnd, p.y) && r.loc(here, rnd, p.y) && r.pos(o, p, ref, rnd)) {
        // AppendLoot: the block entity gets the loot table and a seed from the same random
        const nbt = r.loot ? { ...(p.nbt ?? {}), LootTable: r.loot, LootTableSeed: String(rnd.nextLong()) } : p.nbt;
        return { x: p.x, y: p.y, z: p.z, s: r.out, nbt };
      }
      return p;
    },
  };
}
/**
 * CappedProcessor: the delegate is tried on the whole piece in an order shuffled with a random of the world seed at the
 * template position, until it has changed the limit of blocks
 */
export function cappedProc(delegate: TProc, limit: number): TProc {
  return {
    process: (_D, _pos, _ref, _o, p) => p,
    wholePiece: true,
    finalize: (D, pos, ref, originals, list, st) => {
      if (limit === 0 || !list.length || originals.length !== list.length) return list;
      const r = new LegacyRandom(D.seed).forkPositional().at(pos[0], pos[1], pos[2]);
      const max = Math.min(limit, list.length);
      if (max < 1) return list;
      const idx = list.map((_q, i) => i);
      for (let i = idx.length; i > 1; i--) { const j = r.nextIntB(i), t = idx[i - 1]; idx[i - 1] = idx[j]; idx[j] = t; }
      let replaced = 0;
      for (const i of idx) {
        if (replaced >= max) break;
        const before = list[i], after = delegate.process(D, pos, ref, originals[i], before, st);
        if (after && (after.s !== before.s || after.x !== before.x || after.y !== before.y || after.z !== before.z || JSON.stringify(after.nbt) !== JSON.stringify(before.nbt))) { replaced++; list[i] = after; }
      }
      return list;
    },
  };
}
/** PosRuleTest (axis_aligned_linear_pos; always true otherwise) */
function posTest(def: any): (o: TInfo, p: PInfo, ref: number[], r: RandomSource) => boolean {
  if (!def || String(def.predicate_type).replace('minecraft:', '') !== 'axis_aligned_linear_pos') return () => true;
  const minC = Math.fround(def.min_chance ?? 0), maxC = Math.fround(def.max_chance ?? 0), minD = def.min_dist ?? 0, maxD = def.max_dist ?? 0, axis = def.axis ?? 'y';
  return (_o, p, ref, r) => {
    const d = Math.abs(axis === 'x' ? p.x - ref[0] : axis === 'z' ? p.z - ref[2] : p.y - ref[1]), f = r.nextFloat();
    const t = Math.fround(Math.fround(d - minD) / Math.fround(maxD - minD));
    const v = t < 0 ? minC : t > 1 ? maxC : Math.fround(minC + Math.fround(t * Math.fround(maxC - minC)));
    return f <= v;
  };
}
