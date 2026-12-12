// Structure templates as jigsaw pieces see them, the pool elements, and JigsawPlacement: how a structure such as a
// village grows from its start piece by attaching pieces from template pools at the jigsaw blocks.
import type { Blocks } from '../../shared/blocks';
import type { StateInfo } from '../../shared/stateinfo';
import { LegacyRandom, type RandomSource } from '../random';
import { getSeedBig } from '../num';

// ---------------------------------------------------------------- directions and rotations
/** Direction ordinals: down, up, north, south, west, east */
export const DIR_NAMES = ['down', 'up', 'north', 'south', 'west', 'east'];
export const DX = [0, 0, 0, 0, -1, 1], DY = [-1, 1, 0, 0, 0, 0], DZ = [0, 0, -1, 1, 0, 0];
const OPP = [1, 0, 3, 2, 5, 4];
/** Direction.getClockWise around y */
const CW = [0, 1, 5, 4, 2, 3];
/** Rotation: NONE, CLOCKWISE_90, CLOCKWISE_180, COUNTERCLOCKWISE_90 */
export const rotateDir = (d: number, rot: number) => (d < 2 ? d : rot === 1 ? CW[d] : rot === 2 ? OPP[d] : rot === 3 ? CW[CW[CW[d]]] : d);
/** StructureTemplate.transform without mirror, pivot at the origin */
export const tx = (rot: number, x: number, z: number) => (rot === 1 ? -z : rot === 2 ? -x : rot === 3 ? z : x);
export const tz = (rot: number, x: number, z: number) => (rot === 1 ? x : rot === 2 ? -z : rot === 3 ? -x : z);

/** Util.shuffle */
export function shuffle<T>(list: T[], r: RandomSource): T[] {
  for (let i = list.length; i > 1; i--) { const j = r.nextIntB(i), t = list[i - 1]; list[i - 1] = list[j]; list[j] = t; }
  return list;
}

// ---------------------------------------------------------------- bounding boxes
export class BB {
  constructor(public x0: number, public y0: number, public z0: number, public x1: number, public y1: number, public z1: number) {}
  static corners(ax: number, ay: number, az: number, bx: number, by: number, bz: number) { return new BB(Math.min(ax, bx), Math.min(ay, by), Math.min(az, bz), Math.max(ax, bx), Math.max(ay, by), Math.max(az, bz)); }
  copy() { return new BB(this.x0, this.y0, this.z0, this.x1, this.y1, this.z1); }
  moved(dx: number, dy: number, dz: number) { return new BB(this.x0 + dx, this.y0 + dy, this.z0 + dz, this.x1 + dx, this.y1 + dy, this.z1 + dz); }
  move(dx: number, dy: number, dz: number) { this.x0 += dx; this.y0 += dy; this.z0 += dz; this.x1 += dx; this.y1 += dy; this.z1 += dz; return this; }
  intersects(o: BB) { return this.x1 >= o.x0 && this.x0 <= o.x1 && this.z1 >= o.z0 && this.z0 <= o.z1 && this.y1 >= o.y0 && this.y0 <= o.y1; }
  intersectsXZ(x0: number, z0: number, x1: number, z1: number) { return this.x1 >= x0 && this.x0 <= x1 && this.z1 >= z0 && this.z0 <= z1; }
  inside(x: number, y: number, z: number) { return x >= this.x0 && x <= this.x1 && z >= this.z0 && z <= this.z1 && y >= this.y0 && y <= this.y1; }
  ySpan() { return this.y1 - this.y0 + 1; }
  /** BoundingBox.encapsulate(BlockPos) */
  encapsulate(x: number, y: number, z: number) { this.x0 = Math.min(this.x0, x); this.y0 = Math.min(this.y0, y); this.z0 = Math.min(this.z0, z); this.x1 = Math.max(this.x1, x); this.y1 = Math.max(this.y1, y); this.z1 = Math.max(this.z1, z); return this; }
  encapsulateBox(o: BB) { this.x0 = Math.min(this.x0, o.x0); this.y0 = Math.min(this.y0, o.y0); this.z0 = Math.min(this.z0, o.z0); this.x1 = Math.max(this.x1, o.x1); this.y1 = Math.max(this.y1, o.y1); this.z1 = Math.max(this.z1, o.z1); return this; }
  inflated(n: number) { return new BB(this.x0 - n, this.y0 - n, this.z0 - n, this.x1 + n, this.y1 + n, this.z1 + n); }
  /** BoundingBox.getCenter */
  center(): [number, number, number] { return [this.x0 + Math.trunc((this.x1 - this.x0 + 1) / 2), this.y0 + Math.trunc((this.y1 - this.y0 + 1) / 2), this.z0 + Math.trunc((this.z1 - this.z0 + 1) / 2)]; }
}

// ---------------------------------------------------------------- templates
export interface TInfo { x: number; y: number; z: number; s: number; nbt: any }
export interface TEntity { pos: number[]; blockPos: number[]; nbt: any }
/** StructureTemplate.JigsawBlockInfo, in template or world coordinates */
export interface Jigsaw { x: number; y: number; z: number; front: number; top: number; rollable: boolean; name: string | null; pool: string; target: string; place: number; select: number; info: TInfo | null }
const ns = (id: string) => (id.includes(':') ? id : 'minecraft:' + id);
const ORIENT = (v: string): [number, number] => { const [a, b] = v.split('_'); return [DIR_NAMES.indexOf(a), DIR_NAMES.indexOf(b)]; };

/** Block.hasDynamicShape: the blocks whose shape is not their state's alone (a template keeps them with the blocks that are not full) */
const DYNAMIC_SHAPE = new Set(['moving_piston', 'bamboo', 'scaffolding', 'powder_snow', 'pointed_dripstone', 'sulfur_spike']);
export const hasDynamicShape = (name: string) => name.endsWith('shulker_box') || DYNAMIC_SHAPE.has(name);

export class Template {
  sx: number; sy: number; sz: number; palettes: TInfo[][]; entities: TEntity[];
  private jig: (Jigsaw[] | null)[];
  /**
   * The game's own templates come as their palettes of states (as text) and their blocks packed four bytes each (x, y, z,
   * palette index); a template of the world or of a pack as its palettes of states and its blocks in an Int32Array.
   */
  constructor(json: any, blocks: Blocks, info: StateInfo, dynamic: Uint8Array) {
    [this.sx, this.sy, this.sz] = json.size;
    const raw: ArrayLike<number> = json.packed ?? Uint8Array.from(atob(json.blocks), (c) => c.charCodeAt(0)), nbt = json.nbt ?? {};
    const pals: number[][] = json.paletteStates ?? (json.palettes as string[][]).map((pal) => pal.map((q) => blocks.parse(q)));
    this.palettes = pals.map((states) => {
      // StructureTemplate.addToLists and buildInfoList: full blocks, then the others, then block entities, each by y, x, z
      const full: TInfo[] = [], other: TInfo[] = [], ents: TInfo[] = [];
      for (let i = 0; i < raw.length; i += 4) {
        // (SimplePalette.stateFor: air for an index the palette does not have)
        const s = states[raw[i + 3]] ?? 0, n = nbt[i / 4] ?? null, e: TInfo = { x: raw[i], y: raw[i + 1], z: raw[i + 2], s, nbt: n };
        (n ? ents : !dynamic[s] && info.collision[s] === 1 ? full : other).push(e);
      }
      const cmp = (a: TInfo, b: TInfo) => a.y - b.y || a.x - b.x || a.z - b.z;
      return [...full.sort(cmp), ...other.sort(cmp), ...ents.sort(cmp)];
    });
    this.entities = json.entities ?? [];
    this.jig = this.palettes.map(() => null);
    this.jigsawState = blocks.has('jigsaw') ? blocks.block('jigsaw') : -1;
    this.blocks = blocks;
  }
  private jigsawState: number; private blocks: Blocks;
  /** Palette.jigsaws: the jigsaw blocks of a palette in the order of its block list */
  jigsaws(pal: number): Jigsaw[] {
    let l = this.jig[pal]; if (l) return l;
    l = [];
    for (const i of this.palettes[pal]) {
      if (this.blocks.stateBlock[i.s] !== this.jigsawState) continue;
      const n = i.nbt ?? {}, [front, top] = ORIENT(this.blocks.get(i.s, 'orientation') ?? 'north_up');
      // StructureTemplate.getJointType: horizontal jigsaws are aligned unless they say otherwise
      const joint = n.joint ?? (front >= 2 ? 'aligned' : 'rollable');
      l.push({ x: i.x, y: i.y, z: i.z, front, top, rollable: joint === 'rollable', name: ns(n.name ?? 'minecraft:empty'), pool: ns(n.pool ?? 'minecraft:empty'), target: ns(n.target ?? 'minecraft:empty'), place: n.placement_priority ?? 0, select: n.selection_priority ?? 0, info: i });
    }
    this.jig[pal] = l; return l;
  }
  /** StructurePlaceSettings.getRandomPalette: one palette, or one chosen by the position */
  paletteAt(x: number, y: number, z: number): number { return this.palettes.length <= 1 ? 0 : new LegacyRandom(getSeedBig(x, y, z)).nextIntB(this.palettes.length); }
  /** StructureTemplate.getBoundingBox (no mirror, pivot at the origin) */
  box(x: number, y: number, z: number, rot: number): BB {
    const ex = this.sx - 1, ey = this.sy - 1, ez = this.sz - 1;
    return BB.corners(0, 0, 0, tx(rot, ex, ez), ey, tz(rot, ex, ez)).move(x, y, z);
  }
  /** StructureTemplate.getJigsaws: rotated and moved to a position */
  jigsawsAt(x: number, y: number, z: number, rot: number): Jigsaw[] {
    return this.jigsaws(this.paletteAt(x, y, z)).map((j) => ({ ...j, x: x + tx(rot, j.x, j.z), y: y + j.y, z: z + tz(rot, j.x, j.z), front: rotateDir(j.front, rot), top: rotateDir(j.top, rot) }));
  }
}

// ---------------------------------------------------------------- pool elements
export type Projection = 'rigid' | 'terrain_matching';
export interface Elem {
  kind: 'single' | 'legacy' | 'feature' | 'list' | 'empty';
  projection: Projection;
  template?: string; processors?: any; liquid?: string;
  feature?: string; elements?: Elem[];
}
export const EMPTY: Elem = { kind: 'empty', projection: 'rigid' };
export interface Pool { templates: Elem[]; fallback: string; maxSize: number }

/** JigsawJunction */
export interface Junction { x: number; groundY: number; z: number; deltaY: number; projection: Projection }
/** PoolElementStructurePiece */
export interface Piece { elem: Elem; x: number; y: number; z: number; ground: number; rot: number; box: BB; junctions: Junction[]; liquid: string }

/** what the jigsaw assembly asks of the world: templates, pools and the height of the terrain */
export interface JigsawWorld {
  template(id: string): Template | null;
  pool(id: string): Pool | null;
  /** ChunkGenerator.getFirstFreeHeight with WORLD_SURFACE_WG (or OCEAN_FLOOR_WG) */
  firstFree(x: number, z: number, oceanFloor?: boolean): number;
  minY: number; maxY: number;
}

export function makeElem(j: any): Elem {
  const t = String(j.element_type).replace('minecraft:', ''), projection: Projection = j.projection === 'terrain_matching' ? 'terrain_matching' : 'rigid';
  if (t === 'empty_pool_element') return EMPTY;
  if (t === 'feature_pool_element') return { kind: 'feature', projection, feature: j.feature };
  if (t === 'list_pool_element') { const elements = (j.elements as any[]).map((e) => { const el = makeElem(e); return el === EMPTY ? EMPTY : { ...el, projection }; }); return { kind: 'list', projection, elements }; }
  return { kind: t === 'legacy_single_pool_element' ? 'legacy' : 'single', projection, template: ns(j.location), processors: j.processors, liquid: j.override_liquid_settings };
}

/** StructurePoolElement.getBoundingBox */
export function elemBox(w: JigsawWorld, e: Elem, x: number, y: number, z: number, rot: number): BB {
  switch (e.kind) {
    case 'single': case 'legacy': { const t = w.template(e.template!); return t ? t.box(x, y, z, rot) : new BB(x, y, z, x, y, z); }
    case 'feature': return new BB(x, y, z, x, y, z);
    case 'list': {
      let b: BB | null = null;
      for (const c of e.elements!) if (c !== EMPTY) { const cb = elemBox(w, c, x, y, z, rot); b = b ? b.encapsulateBox(cb) : cb.copy(); }
      if (!b) throw new Error('Unable to calculate boundingbox for ListPoolElement');
      return b;
    }
    default: return new BB(x, y, z, x, y, z);
  }
}
/** StructurePoolElement.getShuffledJigsawBlocks: shuffled, then the highest selection priority first (a stable sort) */
export function elemJigsaws(w: JigsawWorld, e: Elem, x: number, y: number, z: number, rot: number, r: RandomSource): Jigsaw[] {
  switch (e.kind) {
    case 'single': case 'legacy': {
      const t = w.template(e.template!); if (!t) return [];
      const l = shuffle(t.jigsawsAt(x, y, z, rot), r);
      return l.map((j, i) => [j, i] as [Jigsaw, number]).sort((a, b) => b[0].select - a[0].select || a[1] - b[1]).map((q) => q[0]);
    }
    // FeaturePoolElement: one jigsaw at the position, facing down, that fits any jigsaw facing up
    case 'feature': return [{ x, y, z, front: 0, top: 3, rollable: true, name: null, pool: 'minecraft:empty', target: 'minecraft:empty', place: 0, select: 0, info: null }];
    case 'list': return elemJigsaws(w, e.elements![0], x, y, z, rot, r);
    default: return [];
  }
}
/** JigsawBlock.canAttach */
const canAttach = (s: Jigsaw, t: Jigsaw) => s.front === OPP[t.front] && (s.rollable || s.top === t.top) && (t.name === null || s.target === t.name);

/** StructureTemplatePool.getMaxSize */
function maxSize(w: JigsawWorld, p: Pool): number {
  if (p.maxSize === -2147483648) { let m = 0; for (const t of p.templates) if (t !== EMPTY) m = Math.max(m, elemBox(w, t, 0, 0, 0, 0).ySpan()); p.maxSize = m; }
  return p.maxSize;
}

// ---------------------------------------------------------------- free space (VoxelShape) and the queue
/** the space children may take: a box minus the boxes already taken (shared like the game's MutableObject) */
interface Free { outer: BB; holes: BB[] }
/** Shapes.joinIsNotEmpty(free, box.deflate(0.25), ONLY_SECOND) is false: the box lies entirely within the free space */
function fits(f: Free, b: BB): boolean {
  const o = f.outer;
  if (b.x0 < o.x0 || b.y0 < o.y0 || b.z0 < o.z0 || b.x1 > o.x1 || b.y1 > o.y1 || b.z1 > o.z1) return false;
  for (const h of f.holes) if (h.intersects(b)) return false;
  return true;
}
/** SequencedPriorityIterator: the highest priority first, first in first out within one */
class Placing<T> {
  private queues = new Map<number, T[]>(); private prio = -2147483648; private cur: T[] | null = null;
  add(v: T, p: number) {
    if (p === this.prio && this.cur) { this.cur.push(v); return; }
    let q = this.queues.get(p); if (!q) { q = []; this.queues.set(p, q); }
    q.push(v);
    if (p >= this.prio) { this.cur = q; this.prio = p; }
  }
  next(): T | null {
    if (!this.cur) return null;
    const v = this.cur.shift(); if (v === undefined) return null;
    if (!this.cur.length) {
      let best = -2147483648, bq: T[] | null = null;
      for (const [p, q] of this.queues) if (p > best && q.length) { best = p; bq = q; }
      this.prio = best; this.cur = bq;
    }
    return v;
  }
}

// ---------------------------------------------------------------- JigsawPlacement
export interface JigsawConfig {
  startPool: string; startJigsaw: string | null; maxDepth: number; expansionHack: boolean;
  heightmap: string | null; maxH: number; maxV: number; padBottom: number; padTop: number; liquid: string;
  /** the structure's biomes: the column at the centre must have one somewhere (couldStructureExistInColumn) */
  couldExist(x: number, z: number): boolean;
  /** PoolAliasLookup: the pool a jigsaw's pool stands for in this start (itself when there are no aliases) */
  alias?: (pool: string) => string;
}
/**
 * PoolAliasLookup.create: the structure's pool alias bindings resolved by a random of the world seed at the start's
 * position (direct ones as they are, random ones one target by weight, random groups one group by weight)
 */
export function poolAliases(bindings: any[] | undefined, x: number, y: number, z: number, seed: bigint): ((pool: string) => string) | undefined {
  if (!Array.isArray(bindings) || !bindings.length) return undefined;
  const r = new LegacyRandom(seed).forkPositional().at(x, y, z), map = new Map<string, string>();
  // WeightedList.getRandomOrThrow
  const pick = <T>(list: { data: T; weight?: number }[]): T => {
    const total = list.reduce((n, e) => n + (e.weight ?? 1), 0);
    if (total <= 0) throw new Error('Weighted list has no elements');
    let sel = r.nextIntB(total);
    for (const e of list) { sel -= e.weight ?? 1; if (sel < 0) return e.data; }
    return list[list.length - 1].data;
  };
  const resolve = (b: any) => {
    const type = String(b?.type ?? '').replace(/^minecraft:/, '');
    if (type === 'direct') map.set(ns(b.alias), ns(b.target));
    else if (type === 'random') map.set(ns(b.alias), ns(String(pick(b.targets))));
    else if (type === 'random_group') for (const q of pick<any[]>(b.groups)) resolve(q);
  };
  for (const b of bindings) resolve(b);
  return (p) => map.get(p) ?? p;
}
export interface Stub { x: number; y: number; z: number; build: () => Piece[] }

/** JigsawPlacement.addPieces: the start piece and its place, with the rest of the pieces built on demand */
export function addPieces(w: JigsawWorld, r: RandomSource, c: JigsawConfig, px: number, py: number, pz: number): Stub | null {
  // (the start pool by its alias, itself when the alias names no pool)
  const centerRot = r.nextIntB(4), pool = (c.alias ? w.pool(c.alias(c.startPool)) : null) ?? w.pool(c.startPool);
  const centerElem = pool && pool.templates.length ? pool.templates[r.nextIntB(pool.templates.length)] : EMPTY;
  if (centerElem === EMPTY) return null;
  let ax = px, ay = py, az = pz;
  if (c.startJigsaw) {
    const named = elemJigsaws(w, centerElem, px, py, pz, centerRot, r).find((j) => j.name === c.startJigsaw);
    if (!named) return null;
    ax = named.x; ay = named.y; az = named.z;
  }
  const lx = ax - px, ly = ay - py, lz = az - pz, adjX = px - lx, adjY = py - ly, adjZ = pz - lz;
  const center: Piece = { elem: centerElem, x: adjX, y: adjY, z: adjZ, ground: 1, rot: centerRot, box: elemBox(w, centerElem, adjX, adjY, adjZ, centerRot), junctions: [], liquid: c.liquid };
  const box = center.box, centerX = Math.trunc((box.x1 + box.x0) / 2), centerZ = Math.trunc((box.z1 + box.z0) / 2);
  let bottomY: number;
  if (!c.heightmap) bottomY = adjY;
  else {
    if (!c.couldExist(centerX, centerZ)) return null;
    bottomY = py + w.firstFree(centerX, centerZ, c.heightmap === 'OCEAN_FLOOR_WG');
  }
  const dy = bottomY - (box.y0 + center.ground);
  center.box.move(0, dy, 0); center.y += dy;
  if ((c.padBottom || c.padTop) && (center.box.y0 < w.minY + c.padBottom || center.box.y1 > w.maxY - c.padTop)) return null;
  const centerY = bottomY + ly;
  return {
    x: centerX, y: centerY, z: centerZ,
    build: () => {
      const pieces = [center];
      if (c.maxDepth > 0) {
        const outer = new BB(centerX - c.maxH, Math.max(centerY - c.maxV, w.minY + c.padBottom), centerZ - c.maxH, centerX + c.maxH, Math.min(centerY + c.maxV + 1, w.maxY + 1 - c.padTop) - 1, centerZ + c.maxH);
        new Placer(w, c, r, pieces).run(center, { outer, holes: [center.box.copy()] });
      }
      return pieces;
    },
  };
}

class Placer {
  private placing = new Placing<{ piece: Piece; free: Free; depth: number }>();
  constructor(private w: JigsawWorld, private c: JigsawConfig, private r: RandomSource, private pieces: Piece[]) {}
  run(center: Piece, free: Free) {
    this.tryPlacingChildren(center, free, 0);
    for (let s = this.placing.next(); s; s = this.placing.next()) this.tryPlacingChildren(s.piece, s.free, s.depth);
  }
  private tryPlacingChildren(source: Piece, contextFree: Free, depth: number) {
    const w = this.w, r = this.r, c = this.c, sourceElem = source.elem, sourceRigid = sourceElem.projection === 'rigid';
    let sourceFree: Free | null = null;
    const sourceBB = source.box, sourceBoxY = sourceBB.y0;
    outer: for (const sj of elemJigsaws(w, sourceElem, source.x, source.y, source.z, source.rot, r)) {
      const dir = sj.front, tjx = sj.x + DX[dir], tjy = sj.y + DY[dir], tjz = sj.z + DZ[dir];
      const sourceLocalY = sj.y - sourceBoxY;
      let baseHeight = -2147483648;
      const poolName = c.alias ? c.alias(sj.pool) : sj.pool, targetPool = w.pool(poolName);
      // (a pool that does not exist, or an empty one other than minecraft:empty, is skipped with a warning)
      if (!targetPool || (!targetPool.templates.length && poolName !== 'minecraft:empty')) continue;
      const fallback = w.pool(targetPool.fallback);
      if (!fallback || (!fallback.templates.length && targetPool.fallback !== 'minecraft:empty')) continue;
      const inside = sourceBB.inside(tjx, tjy, tjz);
      let childrenFree: Free;
      if (inside) { if (!sourceFree) sourceFree = { outer: sourceBB.copy(), holes: [] }; childrenFree = sourceFree; } else childrenFree = contextFree;
      const targets: Elem[] = [];
      if (depth !== c.maxDepth) targets.push(...shuffle(targetPool.templates.slice(), r));
      targets.push(...shuffle(fallback.templates.slice(), r));
      const placementPriority = sj.place;
      for (const te of targets) {
        if (te === EMPTY) break;
        for (const trot of shuffle([0, 1, 2, 3], r)) {
          const tjs = elemJigsaws(w, te, 0, 0, 0, trot, r), hack = elemBox(w, te, 0, 0, 0, trot);
          let expandTo = 0;
          if (c.expansionHack && hack.ySpan() <= 16) {
            for (const t of tjs) {
              if (!hack.inside(t.x + DX[t.front], t.y + DY[t.front], t.z + DZ[t.front])) continue;
              const cp = w.pool(c.alias ? c.alias(t.pool) : t.pool), cf = cp ? w.pool(cp.fallback) : null;
              expandTo = Math.max(expandTo, Math.max(cp ? maxSize(w, cp) : 0, cf ? maxSize(w, cf) : 0));
            }
          }
          for (const tj of tjs) {
            if (!canAttach(sj, tj)) continue;
            const rawX = tjx - tj.x, rawY = tjy - tj.y, rawZ = tjz - tj.z;
            const rawBB = elemBox(w, te, rawX, rawY, rawZ, trot), rawTargetY = rawBB.y0, targetRigid = te.projection === 'rigid';
            const targetLocalY = tj.y, deltaY = sourceLocalY - targetLocalY + DY[sj.front];
            let targetBoxY: number;
            if (sourceRigid && targetRigid) targetBoxY = sourceBoxY + deltaY;
            else {
              if (baseHeight === -2147483648) baseHeight = w.firstFree(sj.x, sj.z);
              targetBoxY = baseHeight - targetLocalY;
            }
            const yOff = targetBoxY - rawTargetY, targetBB = rawBB.moved(0, yOff, 0);
            if (expandTo > 0) { const newSize = Math.max(expandTo + 1, targetBB.y1 - targetBB.y0); targetBB.encapsulate(targetBB.x0, targetBB.y0 + newSize, targetBB.z0); }
            if (!fits(childrenFree, targetBB)) continue;
            childrenFree.holes.push(targetBB.copy());
            const sourceGround = source.ground, targetGround = targetRigid ? sourceGround - deltaY : 1;
            const piece: Piece = { elem: te, x: rawX, y: rawY + yOff, z: rawZ, ground: targetGround, rot: trot, box: targetBB, junctions: [], liquid: c.liquid };
            let junctionY: number;
            if (sourceRigid) junctionY = sourceBoxY + sourceLocalY;
            else if (targetRigid) junctionY = targetBoxY + targetLocalY;
            else { if (baseHeight === -2147483648) baseHeight = w.firstFree(sj.x, sj.z); junctionY = baseHeight + Math.trunc(deltaY / 2); }
            source.junctions.push({ x: tjx, groundY: junctionY - sourceLocalY + sourceGround, z: tjz, deltaY, projection: te.projection });
            piece.junctions.push({ x: sj.x, groundY: junctionY - targetLocalY + targetGround, z: sj.z, deltaY: -deltaY, projection: sourceElem.projection });
            this.pieces.push(piece);
            if (depth + 1 <= c.maxDepth) this.placing.add({ piece, free: childrenFree, depth: depth + 1 }, placementPriority);
            continue outer;
          }
        }
      }
    }
  }
}
