// Structure blocks (StructureBlock and StructureBlockEntity): a block in save mode takes the blocks of a box beside it as a
// template (kept with the world), one in load mode places a template there, turned, mirrored and with some blocks left
// out; corner blocks mark the box a save block can find by itself (Detect), data blocks carry a word for the generator.
// A rising redstone signal saves (in memory only), loads, or lets a corner's template go. The box shows to game masters.
import type { Game } from '../engine/game';
import type { BlockEntity } from './blockentity';
import { type Compound, put, str, int, byte, float, long, getString, getInt, getBool, getFloat, getNum, longValue } from './cmd/tag';
import { parseId, fillFromWorld, type Tmpl } from './templates';
import { placeTemplateLive } from './cmd/commands/place';

/** StructureMode */
export type StructMode = 'save' | 'load' | 'corner' | 'data';
export const STRUCT_MODES: StructMode[] = ['save', 'load', 'corner', 'data'];
/** Rotation and Mirror by their enum names (LEGACY_CODEC), in the order the port numbers them */
const ROTATION_NAMES = ['NONE', 'CLOCKWISE_90', 'CLOCKWISE_180', 'COUNTERCLOCKWISE_90'];
const MIRROR_NAMES = ['NONE', 'LEFT_RIGHT', 'FRONT_BACK'];
/** StructureBlockEntity's fields */
export interface StructureData {
  /** structureName (an identifier), null for none */
  name: string | null; author: string; meta: string;
  /** structurePos (the box's corner from the block) and structureSize */
  pos: number[]; size: number[];
  /** Mirror (none, left_right, front_back) and Rotation (none, clockwise_90, 180, counterclockwise_90) */
  mirror: number; rot: number; mode: StructMode;
  ignoreEntities: boolean; strict: boolean; powered: boolean; showAir: boolean; showBox: boolean;
  integrity: number; seed: string;
}
/** a new block entity (its mode the block's) */
export const freshStructure = (mode: StructMode): StructureData => ({ name: null, author: '', meta: '', pos: [0, 1, 0], size: [0, 0, 0], mirror: 0, rot: 0, mode, ignoreEntities: true, strict: false, powered: false, showAir: false, showBox: true, integrity: 1, seed: '0' });
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
/** what the edit screen sends (ServerboundSetStructureBlockPacket) and what the server does with it */
export type StructAction = 'update' | 'save' | 'load' | 'scan';
export interface StructPacket {
  mode: StructMode; name: string; pos: number[]; size: number[]; mirror: number; rot: number; meta: string;
  ignoreEntities: boolean; strict: boolean; showAir: boolean; showBox: boolean; integrity: number; seed: bigint;
}

/** StructureBlockEntity.saveAdditional */
export function saveStructureData(d: StructureData, c: Compound) {
  put(c, 'name', str(d.name ?? '')); put(c, 'author', str(d.author)); put(c, 'metadata', str(d.meta));
  put(c, 'posX', int(d.pos[0])); put(c, 'posY', int(d.pos[1])); put(c, 'posZ', int(d.pos[2]));
  put(c, 'sizeX', int(d.size[0])); put(c, 'sizeY', int(d.size[1])); put(c, 'sizeZ', int(d.size[2]));
  put(c, 'rotation', str(ROTATION_NAMES[d.rot])); put(c, 'mirror', str(MIRROR_NAMES[d.mirror])); put(c, 'mode', str(d.mode.toUpperCase()));
  put(c, 'ignoreEntities', byte(d.ignoreEntities)); put(c, 'strict', byte(d.strict)); put(c, 'powered', byte(d.powered));
  put(c, 'showair', byte(d.showAir)); put(c, 'showboundingbox', byte(d.showBox)); put(c, 'integrity', float(d.integrity)); put(c, 'seed', long(BigInt(d.seed)));
}
/** StructureBlockEntity.loadAdditional: the offset and size kept within 48, a mode it cannot read being data */
export function loadStructureData(tag: Compound): StructureData {
  const name = getString(tag, 'name') ?? '', en = (k: string, names: string[], d: number) => { const i = names.indexOf(getString(tag, k) ?? ''); return i < 0 ? d : i; };
  const mode = STRUCT_MODES[en('mode', ['SAVE', 'LOAD', 'CORNER', 'DATA'], 3)], seed = getNum(tag, 'seed');
  return {
    name: name ? parseId(name) : null, author: getString(tag, 'author') ?? '', meta: getString(tag, 'metadata') ?? '',
    pos: [clamp(getInt(tag, 'posX', 0), -48, 48), clamp(getInt(tag, 'posY', 1), -48, 48), clamp(getInt(tag, 'posZ', 0), -48, 48)],
    size: [clamp(getInt(tag, 'sizeX', 0), 0, 48), clamp(getInt(tag, 'sizeY', 0), 0, 48), clamp(getInt(tag, 'sizeZ', 0), 0, 48)],
    rot: en('rotation', ROTATION_NAMES, 0), mirror: en('mirror', MIRROR_NAMES, 0), mode,
    ignoreEntities: getBool(tag, 'ignoreEntities', true), strict: getBool(tag, 'strict', false), powered: getBool(tag, 'powered', false),
    showAir: getBool(tag, 'showair', false), showBox: getBool(tag, 'showboundingbox', true), integrity: getFloat(tag, 'integrity', 1),
    seed: String(seed ? longValue(seed) : 0n),
  };
}

/** a box of the world: its corner and size */
export interface RenderBox { x: number; y: number; z: number; sx: number; sy: number; sz: number }
/** what is drawn of structure blocks: line segments (x, y, z, x, y, z from the camera) with a colour each (r, g, b, a), and the
 * marks of invisible blocks (a corner from the camera, and per mark its middle from there, half its width and its colour) */
export interface StructureGizmos { segs: number[]; cols: number[]; marks: { ox: number; oy: number; oz: number; inst: Float32Array; n: number }[]; /** filled boxes: triangles of x, y, z, r, g, b, a */ fills?: number[] }
/** ARGB.colorFromFloat of the box (0.9 grey), and the three edges from its corner (ARGB.multiply with 0xFF7777, 0x77FF77, 0x7777FF) */
const BOX = [0.9, 0.9, 0.9, 1], EDGE_X = [0.9, 0.9 * 0x77 / 255, 0.9 * 0x77 / 255, 1], EDGE_Y = [0.9 * 0x77 / 255, 0.9, 0.9 * 0x77 / 255, 1], EDGE_Z = [0.9 * 0x77 / 255, 0.9 * 0x77 / 255, 0.9, 1];
/** InvisibleBlockType: air (pale blue, a little bigger), structure void (pink), barrier (red), light (yellow) */
const MARK_COLOURS = [[0.5, 0.5, 1, 1], [1, 0.75, 0.75, 1], [1, 0, 0, 1], [1, 1, 0, 1]];

export class StructureBlocks {
  constructor(private g: Game) {}
  isStructureBlock(s: number) { return this.g.blocks.name(s) === 'structure_block'; }
  /** the block entity's data, made as newBlockEntity makes it (in the block's mode) */
  data(x: number, y: number, z: number): StructureData | null {
    const s = this.g.world.getState(x, y, z); if (!this.isStructureBlock(s)) return null;
    const be = this.g.survival.blockEntities.ensure(x, y, z); if (!be) return null;
    return (be.sb ??= freshStructure((this.g.blocks.get(s, 'mode') ?? 'load') as StructMode));
  }
  private entity(x: number, y: number, z: number): BlockEntity | null { return this.data(x, y, z) ? this.g.survival.blockEntities.get(x, y, z) : null; }
  /** BlockEntity data written into it (/data, a placed template): its fields, then its block takes its mode (updateBlockState) */
  load(e: BlockEntity, tag: Compound) { e.sb = loadStructureData(tag); this.updateBlockState(e.x, e.y, e.z, e.sb.mode); }
  private updateBlockState(x: number, y: number, z: number, mode: StructMode) {
    const g = this.g, s = g.world.getState(x, y, z);
    if (this.isStructureBlock(s) && g.blocks.get(s, 'mode') !== mode) g.sim.setBlock(x, y, z, g.blocks.with(s, 'mode', mode), 2);
  }
  /** StructureBlockEntity.setMode: the block shows the mode */
  setMode(x: number, y: number, z: number, mode: StructMode) { const d = this.data(x, y, z); if (!d) return; d.mode = mode; this.updateBlockState(x, y, z, mode); }
  private changed(x: number, y: number, z: number) { this.g.world.markUnsaved(x, z); }
  /** Player.canUseGameMasterBlocks: in creative with the rights of a game master */
  canUse(): boolean { const g = this.g; return g.survival.creative && g.cheats; }
  /** StructureBlock.setPlacedBy (StructureBlockEntity.createdBy): the author is who put it down */
  placed(x: number, y: number, z: number) { const d = this.data(x, y, z); if (d) { d.author = this.g.playerName; this.changed(x, y, z); } }

  // ---------------- the server's side of the edit screen (ServerGamePacketListenerImpl.handleSetStructureBlock)
  apply(x: number, y: number, z: number, p: StructPacket, action: StructAction) {
    const g = this.g; if (!this.canUse()) return;
    const d = this.data(x, y, z); if (!d) return;
    const say = (k: string, ...a: (string | number)[]) => g.chat(g.uiAssets.tr(k, ...a));
    this.setMode(x, y, z, p.mode);
    // (the packet carries the offset and size as bytes and keeps them within 48, the integrity within 0 and 1)
    const asByte = (v: number) => (v << 24) >> 24;
    d.name = p.name ? parseId(p.name) : null;
    d.pos = p.pos.map((v) => clamp(asByte(v), -48, 48)); d.size = p.size.map((v) => clamp(asByte(v), 0, 48));
    d.mirror = p.mirror; d.rot = p.rot; d.meta = p.meta; d.ignoreEntities = p.ignoreEntities; d.strict = p.strict; d.showAir = p.showAir; d.showBox = p.showBox;
    const f = Math.fround(p.integrity); d.integrity = f < 0 ? 0 : Math.min(f, 1); d.seed = String(BigInt.asIntN(64, p.seed));
    if (d.name) {
      const name = d.name;
      if (action === 'save') {
        const r = this.saveStructure(x, y, z, d, true);
        void Promise.resolve(r).then((ok) => say(ok ? 'structure_block.save_success' : 'structure_block.save_failure', name));
      } else if (action === 'load') {
        if (!this.isLoadable(d)) say('structure_block.load_not_found', name);
        else if (this.placeIfSameSize(x, y, z, d)) say('structure_block.load_success', name);
        else say('structure_block.load_prepare', name);
      } else if (action === 'scan') {
        if (this.detectSize(x, y, z, d)) say('structure_block.size_success', name); else say('structure_block.size_failure');
      }
    } else say('structure_block.invalid_structure_name', p.name);
    this.changed(x, y, z);
  }

  // ---------------- StructureBlockEntity
  /**
   * detectSize: a save block whose name has corner blocks within 80 blocks across (at any height) takes the box between
   * them (with itself as the other corner when there is only one), if it is more than a block wide every way
   */
  detectSize(x: number, y: number, z: number, d: StructureData): boolean {
    if (d.mode !== 'save') return false;
    let n = 0, box: number[] | null = null;
    for (const e of this.g.survival.blockEntities.structureBlocks()) {
      if (Math.abs(e.x - x) > 80 || Math.abs(e.z - z) > 80 || !e.sb || e.sb.mode !== 'corner' || e.sb.name !== d.name) continue;
      if (!this.isStructureBlock(this.g.world.getState(e.x, e.y, e.z))) continue;
      n++;
      if (!box) box = [e.x, e.y, e.z, e.x, e.y, e.z];
      else { box[0] = Math.min(box[0], e.x); box[1] = Math.min(box[1], e.y); box[2] = Math.min(box[2], e.z); box[3] = Math.max(box[3], e.x); box[4] = Math.max(box[4], e.y); box[5] = Math.max(box[5], e.z); }
    }
    if (!box) return false;
    if (n === 1) { box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.min(box[2], z); box[3] = Math.max(box[3], x); box[4] = Math.max(box[4], y); box[5] = Math.max(box[5], z); }
    const dx = box[3] - box[0], dy = box[4] - box[1], dz = box[5] - box[2];
    if (dx <= 1 || dy <= 1 || dz <= 1) return false;
    d.pos = [box[0] - x + 1, box[1] - y + 1, box[2] - z + 1]; d.size = [dx - 1, dy - 1, dz - 1];
    this.changed(x, y, z);
    return true;
  }
  /** saveStructure: the box as the template of its name (structure voids left out), written to the world's files when asked */
  saveStructure(x: number, y: number, z: number, d: StructureData, toDisk: boolean): boolean | Promise<boolean> {
    if (!d.name) return false;
    const g = this.g, t = g.templates.getOrCreate(d.name);
    fillFromWorld(g, t, [x + d.pos[0], y + d.pos[1], z + d.pos[2]], d.size, !d.ignoreEntities, new Set([g.blocks.block('structure_void')]));
    t.author = d.author;
    if (!toDisk) g.templates.changed(d.name);
    return toDisk ? g.templates.save(d.name) : true;
  }
  /** isStructureLoadable: a load block whose template is there */
  isLoadable(d: StructureData): boolean { return d.mode === 'load' && !!d.name && !!this.g.templates.get(d.name); }
  /** placeStructureIfSameSize: placed when the box is the template's size, else the box takes its size (and author) first */
  placeIfSameSize(x: number, y: number, z: number, d: StructureData): boolean {
    if (d.mode !== 'load' || !d.name) return false;
    const t = this.g.templates.get(d.name); if (!t) return false;
    if (t.size[0] === d.size[0] && t.size[1] === d.size[1] && t.size[2] === d.size[2]) { this.place(x, y, z, d, t); return true; }
    this.loadInfo(x, y, z, d, t); return false;
  }
  private loadInfo(x: number, y: number, z: number, d: StructureData, t: Tmpl) { d.author = t.author; d.size = [...t.size]; this.changed(x, y, z); }
  /**
   * placeStructure: the template at the box's corner, turned and mirrored, entities left out unless asked; below full
   * integrity a BlockRotProcessor leaves blocks out (by the seed, or the time when it is 0); strict places without updates
   */
  private place(x: number, y: number, z: number, d: StructureData, t: Tmpl) {
    this.loadInfo(x, y, z, d, t);
    placeTemplateLive(this.g, d.name!, t, [x + d.pos[0], y + d.pos[1], z + d.pos[2]], d.rot, d.mirror, d.integrity < 1 ? clamp(d.integrity, 0, 1) : 1, BigInt(d.seed), d.strict, d.ignoreEntities);
  }

  // ---------------- StructureBlock
  /** useWithoutItem (StructureBlockEntity.usedBy): whether the player opens the edit screen (a game master), or passes */
  usable(x: number, y: number, z: number): boolean { return this.canUse() && !!this.data(x, y, z); }
  /** neighborChanged: a rising signal saves (not to a file), loads, or lets a corner's template go */
  neighbor(x: number, y: number, z: number, powered: boolean) {
    const d = this.data(x, y, z); if (!d) return;
    if (powered && !d.powered) {
      d.powered = true; this.changed(x, y, z);
      if (d.mode === 'save') void this.saveStructure(x, y, z, d, false);
      else if (d.mode === 'load') { const t = d.name ? this.g.templates.get(d.name) : null; if (t) this.place(x, y, z, d, t); }
      else if (d.mode === 'corner' && d.name) this.g.templates.remove(d.name);
    } else if (!powered && d.powered) { d.powered = false; this.changed(x, y, z); }
  }

  // ---------------- BlockEntityWithBoundingBoxRenderer
  private markCache = new WeakMap<BlockEntity, { key: string; edits: number; frame: number; inst: Float32Array; n: number }>();
  private frameNo = 0;
  /**
   * extractRenderState and submit for every structure block within its view distance (96 blocks) of the camera: shown to a
   * game master or a spectator, its box (when it is more than nothing every way) and, in save mode with Show Invisible
   * Blocks, a mark in each block of the box that is air, a structure void, a barrier or a light
   */
  gizmos(cx: number, cy: number, cz: number): StructureGizmos | null {
    const g = this.g, sv = g.survival; if (!(this.canUse() || sv.mode === 'spectator')) return null;
    const out: StructureGizmos = { segs: [], cols: [], marks: [] }, w = g.world, b = g.blocks;
    this.frameNo++;
    for (const e of sv.blockEntities.structureBlocks()) {
      const d = e.sb; if (!d) continue;
      const dx = e.x + 0.5 - cx, dy = e.y + 0.5 - cy, dz = e.z + 0.5 - cz; if (dx * dx + dy * dy + dz * dz >= 96 * 96) continue;
      const mode = StructureBlocks.renderMode(d); if (!mode) continue;
      if (!this.isStructureBlock(w.getState(e.x, e.y, e.z))) continue;
      const box = StructureBlocks.renderBox(d); if (box.sx < 1 || box.sy < 1 || box.sz < 1) continue;
      // CuboidGizmo with coloured corner edges
      const x0 = e.x + box.x - cx, y0 = e.y + box.y - cy, z0 = e.z + box.z - cz, x1 = x0 + box.sx, y1 = y0 + box.sy, z1 = z0 + box.sz;
      const seg = (a: number[], c: number[]) => { out.segs.push(...a); out.cols.push(...c); };
      seg([x0, y0, z0, x1, y0, z0], EDGE_X); seg([x0, y0, z0, x0, y1, z0], EDGE_Y); seg([x0, y0, z0, x0, y0, z1], EDGE_Z);
      for (const l of [[x1, y0, z0, x1, y1, z0], [x1, y1, z0, x0, y1, z0], [x0, y1, z0, x0, y1, z1], [x0, y1, z1, x0, y0, z1], [x0, y0, z1, x1, y0, z1], [x1, y0, z1, x1, y0, z0], [x0, y1, z1, x1, y1, z1], [x1, y0, z1, x1, y1, z1], [x1, y1, z0, x1, y1, z1]]) seg(l, BOX);
      if (mode !== 2) continue;
      const sx = e.x + box.x, sy = e.y + box.y, sz = e.z + box.z, key = [sx, sy, sz, box.sx, box.sy, box.sz].join(',');
      let m = this.markCache.get(e);
      // (looked at again when the box moves, or every few frames after a block of the world changed)
      if (!m || m.key !== key || (m.edits !== w.edits && this.frameNo - m.frame >= 4)) {
        const kinds = [b.block('air'), b.block('structure_void'), b.block('barrier'), b.block('light')], inst: number[] = [];
        for (let x = 0; x < box.sx; x++) for (let y = 0; y < box.sy; y++) for (let z = 0; z < box.sz; z++) {
          const st = w.getState(sx + x, sy + y, sz + z), k = (g.info.flags[st] & 1) !== 0 ? 0 : kinds.indexOf(b.stateBlock[st]);
          if (k < 0) continue;
          const c = MARK_COLOURS[k];
          inst.push(x + 0.5, y + 0.5, z + 0.5, k === 0 ? 0.1 : 0.05, c[0], c[1], c[2], c[3]);
        }
        m = { key, edits: w.edits, frame: this.frameNo, inst: new Float32Array(inst), n: inst.length / 8 };
        this.markCache.set(e, m);
      }
      if (m.n) out.marks.push({ ox: sx - cx, oy: sy - cy, oz: sz - cz, inst: m.inst, n: m.n });
    }
    return out.segs.length || out.marks.length ? out : null;
  }

  /** renderMode: the box of a save block (with what is invisible in it when asked), of a load block unless hidden */
  static renderMode(d: StructureData): 0 | 1 | 2 {
    if (d.mode !== 'save' && d.mode !== 'load') return 0;
    if (d.mode === 'save' && d.showAir) return 2;
    return d.mode !== 'save' && !d.showBox ? 0 : 1;
  }
  /** getRenderableBox: the box from the block, turned and mirrored as a load block will place it */
  static renderBox(d: StructureData): RenderBox {
    const [xo, y0, zo] = d.pos, s = d.size, y1 = y0 + s[1];
    const xd = d.mirror === 2 ? -s[0] : s[0], zd = d.mirror === 1 ? -s[2] : s[2];
    let x0: number, z0: number, x1: number, z1: number;
    switch (d.rot) {
      case 1: x0 = zd < 0 ? xo : xo + 1; z0 = xd < 0 ? zo + 1 : zo; x1 = x0 - zd; z1 = z0 + xd; break;
      case 2: x0 = xd < 0 ? xo : xo + 1; z0 = zd < 0 ? zo : zo + 1; x1 = x0 - xd; z1 = z0 - zd; break;
      case 3: x0 = zd < 0 ? xo + 1 : xo; z0 = xd < 0 ? zo : zo + 1; x1 = x0 + zd; z1 = z0 - xd; break;
      default: x0 = xd < 0 ? xo + 1 : xo; z0 = zd < 0 ? zo + 1 : zo; x1 = x0 + xd; z1 = z0 + zd;
    }
    return { x: Math.min(x0, x1), y: Math.min(y0, y1), z: Math.min(z0, z1), sx: Math.abs(x1 - x0), sy: Math.abs(y1 - y0), sz: Math.abs(z1 - z0) };
  }
}
