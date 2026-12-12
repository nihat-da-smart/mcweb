// Structure pieces placed into the chunk being decorated: StructureStart.placeInChunk, the pool elements' place, and
// StructureTemplate.placeInWorld with the structure processors. What has data of its own (a chest with its loot
// table, a villager) is handed back with the chunk.
import type { Core } from '../feat/core';
import { rotateState } from '../feat/template';
import { WORLD_SURFACE_WG, OCEAN_FLOOR_WG } from '../feat/level';
import { LegacyRandom, type RandomSource, type WorldgenRandom } from '../random';
import { getSeedBig } from '../num';
import { BB, tx, tz, type Elem, type Piece, type Template, type TInfo } from './jigsaw';
import type { Start, StructureSystem } from './starts';
import { StructurePiece, type PieceCtx } from './piece';
import { desertPyramidAfterPlace } from './scattered';
import { mansionAfterPlace } from './mansion';

/** a block as the processors pass it along */
interface PInfo { x: number; y: number; z: number; s: number; nbt: any }
/** StructureProcessor.processBlock: the processed block, or null to leave it out */
type Proc = (p: PInfo, original: TInfo, ref: number[]) => PInfo | null;
/** what was placed besides the blocks; `placed`: with a structure placed in the live world, the blocks whose neighbours are told (Level.updateNeighborsAt) */
export interface GenOut {
  bes: any[]; ents: any[]; placed?: number[];
  /**
   * with a chunk's decoration, the scattered pieces it settled onto the ground (key, [heightPosition, the box's new bottom]):
   * the game keeps them in the one StructureStart all the chunks share and saves them with it
   */
  settled?: [string, number[]][];
}

/** block entities that take a loot table seed when they are placed (RandomizableContainer) */
const RANDOMIZABLE = new Set(['chest', 'trapped_chest', 'barrel', 'dispenser', 'dropper', 'hopper', 'decorated_pot', 'crafter']);
const ns = (id: string) => (id.includes(':') ? id : 'minecraft:' + id);
const copy = (o: any) => (o == null ? null : JSON.parse(JSON.stringify(o)));

export class StructurePlacer {
  private procCache = new Map<any, Proc[]>(); private keepCache = new Map<any, Proc[]>();
  private jigsaw: number; private structureBlock: number; private structureVoid: number; private air: number;
  private containers: Uint8Array;
  constructor(private D: Core, private sys: StructureSystem) {
    const b = D.blocks;
    this.jigsaw = b.block('jigsaw'); this.structureBlock = b.block('structure_block'); this.structureVoid = b.block('structure_void'); this.air = b.block('air');
    this.containers = new Uint8Array(b.names.length);
    for (let i = 0; i < b.names.length; i++) { const n = b.names[i]; if (RANDOMIZABLE.has(n) || n.endsWith('shulker_box')) this.containers[i] = 1; }
  }
  /** the structures of one decoration step whose starts reach the chunk, each with its own feature seed */
  placeStep(step: number, decorationSeed: bigint, random: WorldgenRandom, cx: number, cz: number, out: GenOut) {
    const ids = this.sys.byStep[step]; if (!ids || !ids.length) return;
    const refs = this.sys.referencing(cx, cz); if (!refs.length) return;
    // ChunkGenerator.getWritableArea
    const box = new BB(cx << 4, this.sys.minY + 1, cz << 4, (cx << 4) + 15, this.sys.maxY, (cz << 4) + 15);
    let index = 0;
    for (const id of ids) {
      random.setFeatureSeed(decorationSeed, index, step);
      for (const st of refs) if (st.id === id) { this.sys.applySettled(st); this.placeInChunk(st, box, random, out, cx, cz); }
      index++;
    }
  }
  /** StructureStart.placeInChunk into the live world (the /place structure command), one chunk of the start's box at a time */
  placeInChunkLive(st: Start, box: BB, random: RandomSource, out: GenOut, cx: number, cz: number) { this.placeInChunk(st, box, random, out, cx, cz); }
  /** JigsawPlacement.generateJigsaw: every piece placed whole, about the position the command (or a jigsaw block) gave; a jigsaw block's Generate may keep the jigsaws */
  placeJigsawLive(pieces: Piece[], ref: number[], random: RandomSource, out: GenOut, keepJigsaws = false) {
    const L = this.D.L, all = new BB(-2147483648, -2147483648, -2147483648, 2147483647, 2147483647, 2147483647);
    this.keepJigsaws = keepJigsaws;
    try { for (const p of pieces) { L.wmode = 0; this.placeElem(p.elem, p, all, ref, random, out); } } finally { this.keepJigsaws = false; }
  }
  /** SinglePoolElement.place with keepJigsaws: the jigsaw blocks stay as they are (no JigsawReplacementProcessor) */
  private keepJigsaws = false;
  /** StructureStart.placeInChunk */
  private placeInChunk(st: Start, box: BB, random: RandomSource, out: GenOut, cx: number, cz: number) {
    const center = st.pieces[0].box, c = center.center(), ref = [c[0], center.y0, c[2]], L = this.D.L;
    // ChunkGenerator.getWritableArea is made anew for every start (a ruined portal grows it to hold the whole portal)
    const ctx: PieceCtx = { D: this.D, random, box: box.copy(), cx, cz, ref, out };
    // (in the live world the pieces' own blocks go with update flags 2, so that the neighbours' shapes follow; the jigsaw
    // pieces' templates with 18, which leaves them as they are)
    for (let i = 0; i < st.pieces.length; i++) {
      const p = st.pieces[i];
      if (!p.box.intersects(ctx.box)) continue;
      if (p instanceof StructurePiece) {
        const unsettled = p.settledState?.() === null;
        L.wmode = 1; p.postProcess(ctx);
        // (the first chunk to build a temple, a hut or a shipwreck settles it for the rest: every worker and a reloaded world have to know)
        const v = unsettled && out.settled ? p.settledState!() : null;
        if (v) { const k = this.sys.settledKey(st, i); this.sys.settled.set(k, v); out.settled!.push([k, v]); }
      } else { L.wmode = 0; this.placeElem(p.elem, p, box, ref, random, out); }
    }
    L.wmode = 1;
    if (st.type === 'desert_pyramid') desertPyramidAfterPlace(ctx, st.pieces as StructurePiece[]);
    if (st.type === 'woodland_mansion') mansionAfterPlace(ctx, st.box, st.pieces as StructurePiece[]);
    L.wmode = 0;
  }
  /** StructurePoolElement.place */
  private placeElem(e: Elem, p: Piece, box: BB, ref: number[], random: RandomSource, out: GenOut): boolean {
    switch (e.kind) {
      case 'single': case 'legacy': {
        const t = this.sys.template(e.template!); if (!t) return false;
        return this.placeTemplate(t, p.x, p.y, p.z, p.rot, this.settings(e), box, ref, (e.liquid ?? p.liquid) !== 'ignore_waterlogging', random, out);
      }
      case 'feature': {
        const D = this.D, keep = D.topName, mode = D.L.wmode; D.topName = null; D.L.wmode = 1;
        try { return D.place(D.placed(e.feature), random, p.x, p.y, p.z); } finally { D.topName = keep; D.L.wmode = mode; }
      }
      case 'list': for (const c of e.elements!) if (!this.placeElem(c, p, box, ref, random, out)) return false; return true;
      default: return true;
    }
  }
  /** SinglePoolElement.getSettings: the processors in the order the game adds them */
  private settings(e: Elem): Proc[] {
    const keep = this.keepJigsaws, cache = keep ? this.keepCache : this.procCache;
    let l = cache.get(e); if (l) return l;
    const ignore = (blocks: number[]): Proc => (p) => (blocks.includes(this.D.blocks.stateBlock[p.s]) ? null : p);
    l = [];
    if (e.kind !== 'legacy') l.push(ignore([this.structureBlock]));
    if (!keep) l.push(this.jigsawReplace());
    l.push(...this.processors(e.processors));
    if (e.projection === 'terrain_matching') l.push(this.gravity(WORLD_SURFACE_WG, -1));
    // LegacySinglePoolElement: structure blocks and air are left out last
    if (e.kind === 'legacy') l.push(ignore([this.structureBlock, this.air]));
    cache.set(e, l); return l;
  }
  /** JigsawReplacementProcessor: a jigsaw block becomes its final state (structure void: nothing) */
  private jigsawReplace(): Proc {
    const b = this.D.blocks;
    return (p) => {
      if (b.stateBlock[p.s] !== this.jigsaw || !p.nbt) return p;
      let s: number; try { s = b.parse(String(p.nbt.final_state ?? 'minecraft:air').replace(/\{.*$/, '')); } catch { return null; }
      return b.stateBlock[s] === this.structureVoid ? null : { x: p.x, y: p.y, z: p.z, s, nbt: null };
    };
  }
  /** GravityProcessor: the block follows the terrain (a world generation heightmap) */
  private gravity(type: number, offset: number): Proc {
    const L = this.D.L;
    return (p, o) => ({ x: p.x, y: L.height(type, p.x, p.z) + offset + o.y, z: p.z, s: p.s, nbt: p.nbt });
  }
  private processors(def: any): Proc[] {
    if (def === undefined || def === null) return [];
    if (typeof def === 'string') def = this.sys.data.processors[ns(def)];
    const list: any[] = Array.isArray(def) ? def : def?.processors ?? [];
    const D = this.D, L = D.L;
    return list.map((q): Proc => {
      const type = String(q.processor_type).replace('minecraft:', '');
      switch (type) {
        // RuleProcessor: the first rule whose three tests pass (one random from the position for all of them)
        case 'rule': {
          const rules = (q.rules as any[]).map((r) => ({ input: D.rule(r.input_predicate), loc: D.rule(r.location_predicate), pos: this.posTest(r.position_predicate), out: D.state(r.output_state), mod: r.block_entity_modifier }));
          return (p, o, ref) => {
            const rnd = new LegacyRandom(getSeedBig(p.x, p.y, p.z)), here = L.get(p.x, p.y, p.z);
            for (const r of rules) if (r.input(p.s, rnd, p.y) && r.loc(here, rnd, p.y) && r.pos(o, p, ref, rnd)) return { x: p.x, y: p.y, z: p.z, s: r.out, nbt: this.modifyNbt(r.mod, rnd, p.nbt) };
            return p;
          };
        }
        // BlockRotProcessor: the integrity, a random from the position
        case 'block_rot': {
          const integrity = Math.fround(q.integrity), rottable = q.rottable_blocks !== undefined ? D.blockSet(q.rottable_blocks) : null;
          return (p) => ((!rottable || rottable[p.s] === 1) && !(new LegacyRandom(getSeedBig(p.x, p.y, p.z)).nextFloat() <= integrity) ? null : p);
        }
        case 'protected_blocks': { const set = D.blockSet(q.value); return (p) => (set[L.get(p.x, p.y, p.z)] === 1 ? null : p); }
        case 'gravity': return this.gravity(q.heightmap === 'OCEAN_FLOOR_WG' ? OCEAN_FLOOR_WG : WORLD_SURFACE_WG, q.offset ?? 0);
        case 'nop': return (p) => p;
        default: { const k = 'processor ' + type; D.missing.set(k, (D.missing.get(k) ?? 0) + 1); return (p) => p; }
      }
    });
  }
  /** PosRuleTest */
  private posTest(def: any): (o: TInfo, p: PInfo, ref: number[], r: RandomSource) => boolean {
    if (!def) return () => true;
    const type = String(def.predicate_type).replace('minecraft:', '');
    if (type === 'axis_aligned_linear_pos') {
      const minC = Math.fround(def.min_chance ?? 0), maxC = Math.fround(def.max_chance ?? 0), minD = def.min_dist ?? 0, maxD = def.max_dist ?? 0, axis = def.axis ?? 'y';
      // AxisAlignedLinearPosTest: the distance from the reference along the axis, the chance between the two
      return (_o, p, ref, r) => {
        const d = Math.abs(axis === 'x' ? p.x - ref[0] : axis === 'z' ? p.z - ref[2] : p.y - ref[1]), f = r.nextFloat();
        const t = Math.fround(Math.fround(d - minD) / Math.fround(maxD - minD));
        const v = t < 0 ? minC : t > 1 ? maxC : Math.fround(minC + Math.fround(t * Math.fround(maxC - minC)));
        return f <= v;
      };
    }
    return () => true;
  }
  /** RuleBlockEntityModifier: what a rule does to the block entity data */
  private modifyNbt(mod: any, r: RandomSource, nbt: any): any {
    if (!mod) return nbt;
    const type = String(mod.type).replace('minecraft:', '');
    if (type === 'clear') return {};
    if (type === 'append_static') return { ...(nbt ?? {}), ...mod.data };
    if (type === 'append_loot') { const o = { ...(nbt ?? {}) }; o.LootTable = mod.loot_table; o.LootTableSeed = String(r.nextLong()); return o; }
    return nbt;
  }
  /** StructureTemplate.placeInWorld for a jigsaw piece (known shape: no shape updates afterwards) */
  private placeTemplate(t: Template, px: number, py: number, pz: number, rot: number, procs: Proc[], box: BB, ref: number[], waterlog: boolean, random: RandomSource, out: GenOut): boolean {
    const D = this.D, L = D.L, b = D.blocks, infos = t.palettes[t.paletteAt(px, py, pz)];
    if ((!infos.length && !t.entities.length) || t.sx < 1 || t.sy < 1 || t.sz < 1) return false;
    // processBlockInfos (only what lies in the chunk)
    const done: PInfo[] = [];
    for (const o of infos) {
      const x = px + tx(rot, o.x, o.z), y = py + o.y, z = pz + tz(rot, o.x, o.z);
      if (!box.inside(x, y, z)) continue;
      let p: PInfo | null = { x, y, z, s: o.s, nbt: copy(o.nbt) };
      for (const q of procs) { p = q(p, o, ref); if (!p) break; }
      if (p) done.push(p);
    }
    const toFill: number[] = [], locked = new Set<string>(), flags = D.info.flags;
    const waterlogIn = (x: number, y: number, z: number, s: number, fluid: number) => {
      // SimpleWaterloggedBlock.placeLiquid: only a water source fills it
      if (b.get(s, 'waterlogged') !== 'false' || (fluid & 7) !== 5) return false;
      L.set(x, y, z, b.with(s, 'waterlogged', 'true')); L.fluidTick(x, y, z, 5); return true;
    };
    for (const p of done) {
      if (!box.inside(p.x, p.y, p.z)) continue;
      const prev = waterlog ? L.fluid[L.get(p.x, p.y, p.z)] : -1, s = rotateState(D, p.s, rot);
      L.set(p.x, p.y, p.z, s);
      if (p.nbt && (flags[s] & 256) !== 0) {
        const nbt = p.nbt;
        if (this.containers[b.stateBlock[s]]) nbt.LootTableSeed = String(random.nextLong());
        out.bes.push({ x: p.x, y: p.y, z: p.z, nbt });
      }
      if (prev >= 0) {
        if ((L.fluid[s] & 4) !== 0) locked.add(p.x + ',' + p.y + ',' + p.z);
        else if (b.hasProp(s, 'waterlogged')) { waterlogIn(p.x, p.y, p.z, s, prev); if ((prev & 4) === 0) toFill.push(p.x, p.y, p.z); }
      }
    }
    const FILL = [[0, 1, 0], [0, 0, -1], [1, 0, 0], [0, 0, 1], [-1, 0, 0]];
    for (let filled = true; filled && toFill.length; ) {
      filled = false;
      for (let i = 0; i < toFill.length; i += 3) {
        const x = toFill[i], y = toFill[i + 1], z = toFill[i + 2]; let fluid = L.fluid[L.get(x, y, z)];
        for (let k = 0; k < FILL.length && (fluid & 4) === 0; k++) {
          const nx = x + FILL[k][0], ny = y + FILL[k][1], nz = z + FILL[k][2], nf = L.fluid[L.get(nx, ny, nz)];
          if ((nf & 4) !== 0 && !locked.has(nx + ',' + ny + ',' + nz)) fluid = nf;
        }
        if ((fluid & 4) === 0) continue;
        const s = L.get(x, y, z);
        if (!b.hasProp(s, 'waterlogged')) continue;
        waterlogIn(x, y, z, s, fluid); filled = true; toFill.splice(i, 3); i -= 3;
      }
    }
    // placeEntities: what stands in the chunk, turned with the piece
    for (const e of t.entities) {
      const bx = px + tx(rot, e.blockPos[0], e.blockPos[2]), by = py + e.blockPos[1], bz = pz + tz(rot, e.blockPos[0], e.blockPos[2]);
      if (!box.inside(bx, by, bz)) continue;
      const ex = e.pos[0], ez = e.pos[2];
      // StructureTemplate.transform(Vec3)
      const rx = rot === 1 ? 1 - ez : rot === 2 ? 1 - ex : rot === 3 ? ez : ex, rz = rot === 1 ? ex : rot === 2 ? 1 - ez : rot === 3 ? 1 - ex : ez;
      const nbt = copy(e.nbt); delete nbt.UUID;
      let yaw = ((nbt.Rotation?.[0] ?? 0) % 360 + 540) % 360 - 180;
      yaw += rot === 1 ? 90 : rot === 2 ? 180 : rot === 3 ? 270 : 0;
      out.ents.push({ x: px + rx, y: py + e.pos[1], z: pz + rz, yaw, nbt, rot, mirror: 0 });
    }
    return true;
  }
}
