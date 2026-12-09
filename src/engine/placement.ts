// Block placement states (Block.getStateForPlacement) and neighbour shape updates for the common block classes.
import type { Blocks } from '../shared/blocks';
import { StateInfo, F, DIRS, OPP } from '../shared/stateinfo';
import type { Rules, Reader } from '../gen/feat/rules';
import type { ShapeUpdater } from '../gen/feat/shape';

export interface PlaceCtx { x: number; y: number; z: number; face: number; hx: number; hy: number; hz: number; yaw: number; pitch: number; sneaking: boolean; }
export interface LevelRW { getState(x: number, y: number, z: number): number; setState(x: number, y: number, z: number, s: number): boolean; /** raw brightness (max of sky and block light) */ rawLight?(x: number, y: number, z: number): number; }
const DIRN = ['down', 'up', 'north', 'south', 'west', 'east'];
const HORIZ = ['south', 'west', 'north', 'east']; // Direction.fromYRot order
const H2D: Record<string, number> = { north: 2, south: 3, west: 4, east: 5 };
const CW: Record<string, string> = { north: 'east', east: 'south', south: 'west', west: 'north' };
const CCW: Record<string, string> = { north: 'west', west: 'south', south: 'east', east: 'north' };
const OPPN: Record<string, string> = { north: 'south', south: 'north', west: 'east', east: 'west', up: 'down', down: 'up' };

export class Placement {
  private tags: Record<string, Uint8Array> = {};
  private reader: Reader;
  /** the part of getStateForPlacement that looks at redstone power (lamps, doors, gates, repeaters, wire) */
  powerState: ((s: number, x: number, y: number, z: number) => number) | null = null;
  private power(s: number, c: PlaceCtx): number { return this.powerState ? this.powerState(s, c.x, c.y, c.z) : s; }
  /** rules and shapes are the shared ports of BlockState.canSurvive and updateShape that world generation and the simulation use */
  constructor(private blocks: Blocks, private info: StateInfo, private level: LevelRW, blockTags: Record<string, string[]>, private rules: Rules, private shapes: ShapeUpdater) {
    for (const t of ['walls', 'snow', 'wall_hanging_signs', 'all_hanging_signs']) this.tags[t] = blocks.stateSet(blockTags['minecraft:' + t] ?? []);
    this.reader = { get: (x, y, z) => level.getState(x, y, z), light: level.rawLight ? (x, y, z) => level.rawLight!(x, y, z) : undefined };
  }
  private is(block: string, cls: string) { return this.info.isA(block, cls); }
  private horizontal(yaw: number): string { return HORIZ[Math.floor(yaw / 90 + 0.5) & 3]; }
  /** directions ordered by how closely the player looks along them (Direction.orderedByNearest) */
  private nearest(yaw: number, pitch: number): number[] {
    const yr = (yaw * Math.PI) / 180, pr = (pitch * Math.PI) / 180, c = Math.cos(pr), v = [-Math.sin(yr) * c, -Math.sin(pr), Math.cos(yr) * c];
    return [0, 1, 2, 3, 4, 5].sort((a, b) => (DIRS[b][0] * v[0] + DIRS[b][1] * v[1] + DIRS[b][2] * v[2]) - (DIRS[a][0] * v[0] + DIRS[a][1] * v[1] + DIRS[a][2] * v[2]));
  }
  /** 18-bit support info: bit dir = full face, dir + 6 = centre, dir + 12 = rigid */
  private sturdy(s: number, dir: number, type = 0): boolean { return ((this.info.sturdy[s] >> (dir + type * 6)) & 1) === 1; }
  private solidBelow(x: number, y: number, z: number, type = 0) { return this.sturdy(this.level.getState(x, y - 1, z), 1, type); }
  private waterAt(x: number, y: number, z: number): boolean { const f = this.info.fluid[this.level.getState(x, y, z)]; return (f & 3) === 1 && (f & 4) !== 0; }
  private setIf(s: number, prop: string, value: string): number { return this.blocks.hasProp(s, prop) ? this.blocks.with(s, prop, value) : s; }

  /** the wall form of a StandingAndWallBlockItem's block (signs, hanging signs, banners, heads, coral fans), if it has one */
  private wallOf(block: string): string | null {
    if (!(this.is(block, 'StandingSignBlock') || this.is(block, 'CeilingHangingSignBlock') || this.is(block, 'BannerBlock') || this.is(block, 'SkullBlock') || this.is(block, 'BaseCoralFanBlock'))) return null;
    const w = block.endsWith('_hanging_sign') ? block.replace(/_hanging_sign$/, '_wall_hanging_sign') : block.replace(/_([a-z]+)$/, '_wall_$1');
    return w !== block && this.blocks.has(w) ? w : null;
  }
  /** RotationSegment.convertToSegment: sixteen steps around */
  private segment(deg: number): number { return Math.floor(Math.fround(deg * Math.fround(16 / 360)) + 0.5) & 15; }
  /** the standing (or ceiling) form's getStateForPlacement */
  private standingState(block: string, c: PlaceCtx): number {
    const b = this.blocks, lvl = this.level, s = b.id(block);
    // SkullBlock turns its face to the player; signs and banners turn their front to them
    if (this.is(block, 'SkullBlock')) return b.with(s, 'rotation', String(this.segment(c.yaw)));
    if (this.is(block, 'CeilingHangingSignBlock')) {
      // attached to the middle (the chains in a V) under anything without a full bottom, or when sneaking; under another
      // hanging sign along the same axis it hangs straight
      const above = lvl.getState(c.x, c.y + 1, c.z), dir = this.horizontal(c.yaw);
      let middle = this.rules.faceCover(this.info.collision[above], 0) !== 2 || c.sneaking;
      if (this.tags.all_hanging_signs[above] && !c.sneaking) {
        const axis = (d: string) => (d === 'north' || d === 'south' ? 'z' : 'x');
        if (b.hasProp(above, 'facing')) { if (axis(b.get(above, 'facing')!) === axis(dir)) middle = false; }
        else if (b.hasProp(above, 'rotation')) { const r = +b.get(above, 'rotation')!; if (r % 4 === 0 && (r % 8 === 0 ? 'z' : 'x') === axis(dir)) middle = false; }
      }
      const seg = !middle ? (H2D[OPPN[dir]] === 2 ? 8 : H2D[OPPN[dir]] === 3 ? 0 : H2D[OPPN[dir]] === 4 ? 4 : 12) : this.segment(c.yaw + 180);
      return b.with(b.with(s, 'attached', String(middle)), 'rotation', String(seg));
    }
    return b.with(s, 'rotation', String(this.segment(c.yaw + 180)));
  }
  /** the wall form's getStateForPlacement: the first sideways direction looked along that it can hang on, or -1 */
  private wallState(wall: string, c: PlaceCtx): number {
    const b = this.blocks, lvl = this.level, s = b.id(wall), skull = this.is(wall, 'WallSkullBlock'), hanging = this.is(wall, 'WallHangingSignBlock');
    for (const dn of this.nearest(c.yaw, c.pitch)) {
      if (dn < 2) continue;
      // (a wall hanging sign never faces along the axis of the clicked face)
      if (hanging && c.face >= 2 && (dn >> 1) === (c.face >> 1)) continue;
      const st = b.with(s, 'facing', DIRN[OPP[dn]]);
      if (skull) { const d = DIRS[dn], n = lvl.getState(c.x + d[0], c.y, c.z + d[2]); if (!(this.info.flags[n] & (F.REPLACEABLE | F.AIR))) return st; continue; }
      if (this.canSurvive(st, c.x, c.y, c.z) && (!hanging || this.hangingFits(st, c))) return st;
    }
    return -1;
  }
  /** WallHangingSignBlock.canPlace: a sturdy side (or a wall hanging sign along the same axis) on its left or right */
  private hangingFits(st: number, c: PlaceCtx): boolean {
    const b = this.blocks, lvl = this.level, f = b.get(st, 'facing')!, axis = (d: string) => (d === 'north' || d === 'south' ? 'z' : 'x');
    const at = (side: string, face: string) => {
      const d = DIRS[H2D[side]], n = lvl.getState(c.x + d[0], c.y, c.z + d[2]);
      return this.tags.wall_hanging_signs[n] ? axis(b.get(n, 'facing')!) === axis(f) : this.sturdy(n, H2D[face]);
    };
    return at(CW[f], CCW[f]) || at(CCW[f], CW[f]);
  }
  /** StandingAndWallBlockItem.getPlacementState: along the directions looked in, the standing form for the attachment side, else the wall form */
  private standingOrWall(block: string, wall: string, c: PlaceCtx): number {
    const up = this.is(block, 'CeilingHangingSignBlock'), attach = up ? 1 : 0, skip = up ? 0 : 1;
    const wallSt = this.wallState(wall, c);
    for (const dn of this.nearest(c.yaw, c.pitch)) {
      if (dn === skip) continue;
      const st = dn === attach ? this.standingState(block, c) : wallSt;
      if (st >= 0 && this.canSurvive(st, c.x, c.y, c.z) && (!this.is(this.blocks.name(st), 'WallHangingSignBlock') || this.hangingFits(st, c))) return st;
    }
    return -1;
  }

  /** state to place for a block item, or -1 when it cannot be placed there. May place a second block (doors, beds, tall plants) via extra. */
  stateFor(block: string, c: PlaceCtx, extra: { x: number; y: number; z: number; state: number }[] = []): number {
    const b = this.blocks, lvl = this.level; let s = b.id(block);
    const face = DIRN[c.face], hfacing = this.horizontal(c.yaw), upperHalf = c.hy - c.y > 0.5;
    const cur = lvl.getState(c.x, c.y, c.z);
    const wall = this.wallOf(block);
    if (wall !== null) {
      s = this.standingOrWall(block, wall, c);
      if (s < 0) return -1;
    } else if (this.is(block, 'SlabBlock')) {
      if (b.name(cur) === block) return b.with(b.with(cur, 'type', 'double'), 'waterlogged', 'false');
      s = b.with(s, 'type', c.face !== 0 && (c.face === 1 || !upperHalf) ? 'bottom' : 'top');
    } else if (this.is(block, 'StairBlock')) {
      s = b.with(b.with(s, 'facing', hfacing), 'half', c.face !== 0 && (c.face === 1 || !upperHalf) ? 'bottom' : 'top');
      s = b.with(s, 'shape', this.shapes.stairShape(s, c.x, c.y, c.z, this.reader));
    } else if (this.is(block, 'RotatedPillarBlock')) {
      s = b.with(s, 'axis', c.face < 2 ? 'y' : c.face < 4 ? 'z' : 'x');
    } else if (this.is(block, 'TrapDoorBlock')) {
      if (c.face >= 2) s = b.with(b.with(s, 'facing', face), 'half', upperHalf ? 'top' : 'bottom'); else s = b.with(b.with(s, 'facing', OPPN[hfacing]), 'half', c.face === 1 ? 'bottom' : 'top');
    } else if (this.is(block, 'DoorBlock')) {
      const above = lvl.getState(c.x, c.y + 1, c.z);
      if (c.y >= 319 || !(above === 0 || this.info.flags[above] & F.REPLACEABLE) || !this.solidBelow(c.x, c.y, c.z)) return -1;
      s = this.power(b.with(b.with(b.with(s, 'facing', hfacing), 'hinge', this.doorHinge(c, hfacing, block)), 'half', 'lower'), c);
      extra.push({ x: c.x, y: c.y + 1, z: c.z, state: b.with(s, 'half', 'upper') });
    } else if (this.is(block, 'AbstractBedBlock')) {
      const d = DIRS[H2D[hfacing]], hx = c.x + d[0], hz = c.z + d[2], head = lvl.getState(hx, c.y, hz);
      if (!(head === 0 || this.info.flags[head] & F.REPLACEABLE)) return -1;
      s = b.with(b.with(s, 'facing', hfacing), 'part', 'foot');
      extra.push({ x: hx, y: c.y, z: hz, state: b.with(s, 'part', 'head') });
    } else if (this.is(block, 'DoublePlantBlock')) {
      const above = lvl.getState(c.x, c.y + 1, c.z);
      if (!(above === 0 || this.info.flags[above] & F.REPLACEABLE) || !this.canSurvive(s, c.x, c.y, c.z)) return -1;
      s = b.with(s, 'half', 'lower'); extra.push({ x: c.x, y: c.y + 1, z: c.z, state: b.with(s, 'half', 'upper') });
    } else if (this.is(block, 'TorchBlock') || this.is(block, 'RedstoneTorchBlock')) {
      const wall = block === 'torch' ? 'wall_torch' : block.replace('torch', 'wall_torch');
      if (c.face >= 2 && b.has(wall)) { const d = DIRS[OPP[c.face]]; if (this.sturdy(lvl.getState(c.x + d[0], c.y, c.z + d[2]), c.face)) return b.with(b.id(wall), 'facing', face); }
      if (!this.solidBelow(c.x, c.y, c.z, 1)) {
        if (!b.has(wall)) return -1;
        for (const dn of this.nearest(c.yaw, c.pitch)) { if (dn < 2) continue; const d = DIRS[dn]; if (this.sturdy(lvl.getState(c.x + d[0], c.y, c.z + d[2]), OPP[dn])) return b.with(b.id(wall), 'facing', DIRN[OPP[dn]]); }
        return -1;
      }
    } else if (this.is(block, 'TripWireHookBlock')) {
      // the first sideways direction the player looks along that has a wall for the hook (the clicked face first)
      let ok = false;
      for (const dn of [OPP[c.face], ...this.nearest(c.yaw, c.pitch)]) { if (dn < 2) continue; const d = DIRS[dn]; if (this.sturdy(lvl.getState(c.x + d[0], c.y, c.z + d[2]), OPP[dn])) { s = b.with(b.with(b.with(s, 'facing', DIRN[OPP[dn]]), 'powered', 'false'), 'attached', 'false'); ok = true; break; } }
      if (!ok) return -1;
    } else if (this.is(block, 'TripWireBlock')) {
      // string joins string, and hooks that face it
      for (const dn of [2, 3, 4, 5]) { const d = DIRS[dn], n = lvl.getState(c.x + d[0], c.y, c.z + d[2]), nn = b.name(n); s = b.with(s, DIRN[dn], String(nn === 'tripwire_hook' ? b.get(n, 'facing') === DIRN[OPP[dn]] : nn === 'tripwire')); }
    } else if (this.is(block, 'LadderBlock')) {
      const order = c.face >= 2 ? [OPP[c.face], ...this.nearest(c.yaw, c.pitch)] : this.nearest(c.yaw, c.pitch); let ok = false;
      for (const dn of order) { if (dn < 2) continue; const d = DIRS[dn]; if (this.sturdy(lvl.getState(c.x + d[0], c.y, c.z + d[2]), OPP[dn])) { s = b.with(s, 'facing', DIRN[OPP[dn]]); ok = true; break; } }
      if (!ok) return -1;
    } else if (this.is(block, 'FaceAttachedHorizontalDirectionalBlock')) {
      if (c.face === 1) s = b.with(b.with(s, 'face', 'floor'), 'facing', hfacing); else if (c.face === 0) s = b.with(b.with(s, 'face', 'ceiling'), 'facing', hfacing); else s = b.with(b.with(s, 'face', 'wall'), 'facing', face);
      if (!this.canSurvive(s, c.x, c.y, c.z)) return -1;
    } else if (this.is(block, 'ChestBlock')) {
      // a chest joins a single chest beside it that faces the same way; sneaking picks the partner by the clicked face
      let facing = OPPN[hfacing], type = 'single';
      const copper = this.is(block, 'CopperChestBlock');
      const partner = (dir: string) => { const d = DIRS[H2D[dir]], st = lvl.getState(c.x + d[0], c.y, c.z + d[2]); return (copper ? this.is(b.name(st), 'CopperChestBlock') : b.name(st) === block) && b.get(st, 'type') === 'single' ? b.get(st, 'facing')! : null; };
      const zAxis = (dir: string) => dir === 'north' || dir === 'south';
      if (c.face >= 2 && c.sneaking) { const nf = partner(OPPN[face]); if (nf && zAxis(nf) !== zAxis(face)) { facing = nf; type = CCW[facing] === OPPN[face] ? 'right' : 'left'; } }
      if (type === 'single' && !c.sneaking) type = facing === partner(CW[facing]) ? 'left' : facing === partner(CCW[facing]) ? 'right' : 'single';
      s = b.with(b.with(s, 'facing', facing), 'type', type);
      if (copper && type !== 'single') {
        // CopperChestBlock.getLeastOxidizedChestOfConnectedBlocks: the pair takes the cleaner of the two, unwaxed unless both are waxed
        const d = DIRS[H2D[type === 'left' ? CW[facing] : CCW[facing]]], cn = b.name(lvl.getState(c.x + d[0], c.y, c.z + d[2]));
        if (this.is(cn, 'CopperChestBlock')) {
          const waxed = (n: string) => n.startsWith('waxed_'), stage = (n: string) => { const u = n.replace('waxed_', ''); return u.startsWith('exposed') ? 1 : u.startsWith('weathered') ? 2 : u.startsWith('oxidized') ? 3 : 0; };
          let mine = block, other = cn;
          if (waxed(mine) !== waxed(other)) { mine = mine.replace('waxed_', ''); other = other.replace('waxed_', ''); }
          s = b.id(stage(block) <= stage(cn) ? mine : other, b.propsOf(s));
        }
      }
    } else if (this.is(block, 'FenceGateBlock')) {
      s = b.with(s, 'facing', hfacing);
    } else if (this.is(block, 'AnvilBlock')) {
      s = b.with(s, 'facing', CW[hfacing]);
    } else if (this.is(block, 'LanternBlock')) {
      const hang = c.face === 0 && this.sturdy(lvl.getState(c.x, c.y + 1, c.z), 0, 1);
      if (!hang && !this.solidBelow(c.x, c.y, c.z, 1)) { if (this.sturdy(lvl.getState(c.x, c.y + 1, c.z), 0, 1)) s = b.with(s, 'hanging', 'true'); else return -1; } else s = b.with(s, 'hanging', hang ? 'true' : 'false');
    } else if (this.is(block, 'RodBlock') || block === 'end_rod' || this.is(block, 'AmethystClusterBlock')) {
      s = this.setIf(s, 'facing', face);
    } else if (this.is(block, 'HopperBlock')) {
      // the spout points at the block that was clicked, or down
      s = b.with(b.with(s, 'facing', c.face < 2 ? 'down' : DIRN[OPP[c.face]]), 'enabled', 'true');
    } else if (this.is(block, 'BaseRailBlock')) {
      // along the way the player faces; the rail finds its neighbours when it is placed (RailState)
      const h = this.horizontal(c.yaw); s = b.with(s, 'shape', h === 'east' || h === 'west' ? 'east_west' : 'north_south');
    } else if (this.is(block, 'ObserverBlock')) {
      s = b.with(s, 'facing', DIRN[this.nearest(c.yaw, c.pitch)[0]]);
    } else if (this.is(block, 'DirectionalBlock') || block === 'barrel' || block === 'dispenser' || block === 'dropper') {
      s = this.setIf(s, 'facing', DIRN[OPP[this.nearest(c.yaw, c.pitch)[0]]]);
    } else if (this.is(block, 'LeavesBlock')) {
      s = b.with(s, 'persistent', 'true');
    } else if (this.is(block, 'NoteBlock')) {
      s = b.with(s, 'instrument', this.shapes.noteInstrument(c.x, c.y, c.z, this.reader));
    } else if (this.is(block, 'SnowLayerBlock') && b.name(cur) === block) {
      const l = +b.get(cur, 'layers')!; return l < 8 ? b.with(cur, 'layers', String(l + 1)) : -1;
    } else if (this.is(block, 'MultifaceBlock') || this.is(block, 'VineBlock')) {
      const prop = DIRN[OPP[c.face]]; if (!b.hasProp(s, prop)) return -1;
      const base = b.name(cur) === block ? cur : s; s = b.with(base, prop, 'true');
    } else if (b.hasProp(s, 'facing')) {
      // HorizontalDirectionalBlock and block entities with a horizontal facing: face the player
      const vals = b.props[b.block(block)].find((p) => p[0] === 'facing')![1];
      if (vals.includes('up')) s = b.with(s, 'facing', DIRN[OPP[this.nearest(c.yaw, c.pitch)[0]]]); else s = b.with(s, 'facing', OPPN[hfacing]);
    } else if (b.hasProp(s, 'axis')) {
      const vals = b.props[b.block(block)].find((p) => p[0] === 'axis')![1];
      s = b.with(s, 'axis', vals.includes('y') ? (c.face < 2 ? 'y' : c.face < 4 ? 'z' : 'x') : hfacing === 'north' || hfacing === 'south' ? 'x' : 'z');
    } else if (b.hasProp(s, 'rotation')) {
      s = b.with(s, 'rotation', String(Math.floor(((180 + c.yaw) * 16) / 360 + 0.5) & 15));
    }
    if (b.hasProp(s, 'waterlogged')) s = b.with(s, 'waterlogged', this.waterAt(c.x, c.y, c.z) && b.get(s, 'type') !== 'double' ? 'true' : 'false');
    if (!this.canSurvive(s, c.x, c.y, c.z)) return -1;
    return this.power(this.shapeAll(s, c.x, c.y, c.z), c);
  }
  private doorHinge(c: PlaceCtx, facing: string, block: string): string {
    const b = this.blocks, lvl = this.level, l = DIRS[H2D[CCW[facing]]], r = DIRS[H2D[CW[facing]]];
    const full = (s: number) => (this.info.collision[s] === 1 ? 1 : 0), door = (s: number) => this.is(b.name(s), 'DoorBlock') && b.get(s, 'half') === 'lower';
    const ls = lvl.getState(c.x + l[0], c.y, c.z + l[2]), lu = lvl.getState(c.x + l[0], c.y + 1, c.z + l[2]), rs = lvl.getState(c.x + r[0], c.y, c.z + r[2]), ru = lvl.getState(c.x + r[0], c.y + 1, c.z + r[2]);
    const n = -full(ls) - full(lu) + full(rs) + full(ru), ld = door(ls), rd = door(rs);
    void block;
    if ((!ld || rd) && n <= 0) {
      if ((!rd || ld) && n >= 0) { const d = DIRS[H2D[facing]], fx = c.hx - c.x, fz = c.hz - c.z; return (d[0] >= 0 || !(fz < 0.5)) && (d[0] <= 0 || !(fz > 0.5)) && (d[2] >= 0 || !(fx > 0.5)) && (d[2] <= 0 || !(fx < 0.5)) ? 'left' : 'right'; }
      return 'left';
    }
    return 'right';
  }
  /** the neighbour dependent properties that getStateForPlacement computes for connecting blocks */
  shapeAll(s: number, x: number, y: number, z: number): number {
    const b = this.blocks, name = b.name(s), lvl = this.level;
    if (this.is(name, 'CrossCollisionBlock')) {
      // fences and panes: every side like updateShape computes it
      for (let d = 2; d < 6; d++) { const o = DIRS[d]; s = this.shapes.update(s, x, y, z, d, lvl.getState(x + o[0], y, z + o[2]), this.reader, null, null); }
    } else if (this.is(name, 'WallBlock')) {
      const con = [false, false, false, false, false, false];
      for (let d = 2; d < 6; d++) { const o = DIRS[d]; con[d] = this.shapes.wallConnects(lvl.getState(x + o[0], y, z + o[2]), OPP[d]); }
      s = this.shapes.wallState(s, lvl.getState(x, y + 1, z), con);
    } else if (this.is(name, 'StairBlock')) {
      s = b.with(s, 'shape', this.shapes.stairShape(s, x, y, z, this.reader));
    } else if (this.is(name, 'SnowyBlock')) {
      const above = lvl.getState(x, y + 1, z); s = b.with(s, 'snowy', this.tags.snow[above] === 1 ? 'true' : 'false');
    } else if (this.is(name, 'FenceGateBlock')) {
      const f = b.get(s, 'facing')!, a = DIRS[H2D[CW[f]]], c2 = DIRS[H2D[CCW[f]]];
      s = b.with(s, 'in_wall', this.tags.walls[lvl.getState(x + a[0], y, z + a[2])] === 1 || this.tags.walls[lvl.getState(x + c2[0], y, z + c2[2])] === 1 ? 'true' : 'false');
    }
    return s;
  }
  /** BlockState.canSurvive */
  canSurvive(s: number, x: number, y: number, z: number): boolean { return this.rules.canSurvive(s, x, y, z, this.reader); }
}
