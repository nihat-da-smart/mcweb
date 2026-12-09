// Structures of one or a few pieces: TemplateStructurePiece (a template placed with its settings, data markers handled
// by the piece), igloos (IglooPieces) and buried treasure (BuriedTreasurePieces).
import { LegacyRandom, type RandomSource } from '../random';
import { WORLD_SURFACE_WG, OCEAN_FLOOR_WG, MIN_Y, DX, DY, DZ } from '../feat/level';
import { BB, type Template } from './jigsaw';
import { StructurePiece, NORTH, type PieceCtx } from './piece';
import { placeInWorld, filterBlocks, templateBox, transformPos, settings, ignoreProc, type TSettings } from './tplace';

/** TemplateStructurePiece */
export abstract class TemplateStructurePiece extends StructurePiece {
  constructor(type: string, genDepth: number, readonly template: Template, readonly templateName: string, public ps: TSettings, public pos: number[]) {
    super(type, genDepth, templateBox(template, pos, ps.rot, ps.pivot, ps.mirror));
    this.setOrientation(NORTH);
  }
  postProcess(c: PieceCtx) {
    const D = c.D, st = { ...this.ps, box: c.box };
    this.box = templateBox(this.template, this.pos, st.rot, st.pivot, st.mirror);
    if (!placeInWorld(D, this.template, this.pos, c.ref, st, c.random, c.out)) return;
    // structure blocks in data mode tell the piece what to do there
    for (const m of filterBlocks(D, this.template, this.pos, st, 'structure_block')) {
      const mode = String(m.nbt?.mode ?? '').toUpperCase();
      if (mode === 'DATA') this.handleDataMarker(c, String(m.nbt?.metadata ?? ''), m.x, m.y, m.z);
    }
    for (const j of filterBlocks(D, this.template, this.pos, st, 'jigsaw')) {
      let s = 0; try { s = D.blocks.parse(String(j.nbt?.final_state ?? 'minecraft:air').replace(/\{.*$/, '')); } catch { s = 0; }
      D.L.set(j.x, j.y, j.z, s);
    }
  }
  abstract handleDataMarker(c: PieceCtx, marker: string, x: number, y: number, z: number): void;
  move(dx: number, dy: number, dz: number) { super.move(dx, dy, dz); this.pos = [this.pos[0] + dx, this.pos[1] + dy, this.pos[2] + dz]; }
}

// ---------------------------------------------------------------- igloos
const IGLOO_PIVOTS: Record<string, number[]> = { 'igloo/top': [3, 5, 5], 'igloo/middle': [1, 3, 1], 'igloo/bottom': [3, 6, 7] };
const IGLOO_OFFSETS: Record<string, number[]> = { 'igloo/top': [0, 0, 0], 'igloo/middle': [2, -3, 4], 'igloo/bottom': [0, -3, -2] };
export class IglooPiece extends TemplateStructurePiece {
  constructor(template: Template, readonly name: string, position: number[], rot: number, depth: number) {
    const o = IGLOO_OFFSETS[name];
    super('igloo', 0, template, name, IglooPiece.makeSettings(rot, name), [position[0] + o[0], position[1] + o[1] - depth, position[2] + o[2]]);
  }
  /** IglooPieces.makeSettings: no structure blocks, no waterlogging */
  static makeSettings(rot: number, name: string): TSettings { return settings({ rot, pivot: IGLOO_PIVOTS[name], waterlog: false }); }
  handleDataMarker(c: PieceCtx, marker: string, x: number, y: number, z: number) {
    if (marker !== 'chest') return;
    const L = c.D.L, b = c.D.blocks;
    L.set(x, y, z, 0);
    if (b.names[b.stateBlock[L.get(x, y - 1, z)]] === 'chest') c.out.bes.push({ x, y: y - 1, z, nbt: { LootTable: 'minecraft:chests/igloo_chest', LootTableSeed: String(c.random.nextLong()) } });
  }
  /** IglooPiece.postProcess: on the surface in front of the entrance, the trapdoor covered with snow when nothing is below it */
  postProcess(c: PieceCtx) {
    const D = c.D, L = D.L, st = this.ps, o = IGLOO_OFFSETS[this.name];
    if (!st.procs.length) st.procs.push(ignoreProc(D, ['structure_block']));
    const ep = transformPos(3 - o[0], 0, -o[2], st.mirror, st.rot, st.pivot);
    const height = L.height(WORLD_SURFACE_WG, this.pos[0] + ep[0], this.pos[2] + ep[2]);
    const old = this.pos;
    this.pos = [old[0], old[1] + height - 90 - 1, old[2]];
    super.postProcess(c);
    if (this.name === 'igloo/top') {
      const tp = transformPos(3, 0, 5, st.mirror, st.rot, st.pivot), x = this.pos[0] + tp[0], y = this.pos[1] + tp[1], z = this.pos[2] + tp[2];
      const below = L.get(x, y - 1, z), n = D.blocks.names[D.blocks.stateBlock[below]];
      if (!L.isAir(below) && n !== 'ladder') L.set(x, y, z, D.blocks.parse('snow_block'));
    }
    this.pos = old;
  }
}
/** IglooPieces.addPieces: half of them have a basement down a ladder of 4 to 11 blocks */
export function iglooPieces(template: (n: string) => Template | null, pos: number[], rot: number, random: RandomSource): StructurePiece[] {
  const out: StructurePiece[] = [], t = (n: string) => template('minecraft:' + n)!;
  if (random.nextDouble() < 0.5) {
    const depth = random.nextIntB(8) + 4;
    out.push(new IglooPiece(t('igloo/bottom'), 'igloo/bottom', pos, rot, depth * 3));
    for (let i = 0; i < depth - 1; i++) out.push(new IglooPiece(t('igloo/middle'), 'igloo/middle', pos, rot, i * 3));
  }
  out.push(new IglooPiece(t('igloo/top'), 'igloo/top', pos, rot, 0));
  return out;
}

// ---------------------------------------------------------------- nether fossils
/** NetherFossilPieces.NetherFossilPiece: placed whole by every chunk it reaches, now and then with a dried ghast at its foot */
export class NetherFossilPiece extends TemplateStructurePiece {
  constructor(template: Template, name: string, pos: number[], rot: number) { super('nether_fossil', 0, template, name, settings({ rot }), pos); }
  handleDataMarker() {}
  postProcess(c: PieceCtx) {
    const D = c.D, L = D.L, st = this.ps;
    if (!st.procs.length) st.procs.push(ignoreProc(D, ['structure_block', 'air']));
    const fossil = templateBox(this.template, this.pos, st.rot, st.pivot, st.mirror);
    c.box.encapsulateBox(fossil);
    super.postProcess(c);
    // placeDriedGhast: a positional random from the world seed at the fossil's centre
    const [mx, my, mz] = fossil.center(), r = new LegacyRandom(D.seed).forkPositional().at(mx, my, mz);
    if (r.nextFloat() < Math.fround(0.5)) {
      const x = fossil.x0 + r.nextIntB(fossil.x1 - fossil.x0 + 1), y = fossil.y0, z = fossil.z0 + r.nextIntB(fossil.z1 - fossil.z0 + 1);
      if (L.isAir(L.get(x, y, z)) && c.box.inside(x, y, z)) {
        const s = D.blocks.parse('dried_ghast'), t = D.info.rotated(s, r.nextIntB(4));
        L.set(x, y, z, t >= 0 ? t : s);
      }
    }
  }
}

// ---------------------------------------------------------------- buried treasure
export class BuriedTreasurePiece extends StructurePiece {
  constructor(x: number, y: number, z: number) { super('buried_treasure', 0, new BB(x, y, z, x, y, z)); }
  /** down from the ocean floor to the first stone-like block, the chest in a pocket of sand */
  postProcess(c: PieceCtx) {
    const D = c.D, L = D.L, b = D.blocks, name = (s: number) => b.names[b.stateBlock[s]];
    const isLiquid = (s: number) => name(s) === 'water' || name(s) === 'lava';
    const x = this.box.x0, z = this.box.z0;
    for (let y = L.height(OCEAN_FLOOR_WG, x, z); y > L.minY; y--) {
      const cur = L.get(x, y, z), below = L.get(x, y - 1, z), bn = name(below);
      if (bn !== 'sandstone' && bn !== 'stone' && bn !== 'andesite' && bn !== 'granite' && bn !== 'diorite') continue;
      const soft = !L.isAir(cur) && !isLiquid(cur) ? cur : b.parse('sand');
      for (let d = 0; d < 6; d++) {
        const rx = x + DX[d], ry = y + DY[d], rz = z + DZ[d], rs = L.get(rx, ry, rz);
        if (!L.isAir(rs) && !isLiquid(rs)) continue;
        const br = L.get(rx, ry - 1, rz);
        L.set(rx, ry, rz, (L.isAir(br) || isLiquid(br)) && d !== 1 ? below : soft);
      }
      this.box = new BB(x, y, z, x, y, z);
      this.createChestAt(c, x, y, z, 'chests/buried_treasure', null);
      return;
    }
  }
}
