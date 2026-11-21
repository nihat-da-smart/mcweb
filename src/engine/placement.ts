// Block placement states (Block.getStateForPlacement) and neighbour shape updates for the common block classes.
import type { Blocks } from '../shared/blocks';
import { StateInfo, F, DIRS, OPP } from '../shared/stateinfo';

export interface PlaceCtx { x: number; y: number; z: number; face: number; hx: number; hy: number; hz: number; yaw: number; pitch: number; sneaking: boolean; }
export interface LevelRW { getState(x: number, y: number, z: number): number; setState(x: number, y: number, z: number, s: number): boolean; }
const DIRN = ['down', 'up', 'north', 'south', 'west', 'east'];
const HORIZ = ['south', 'west', 'north', 'east']; // Direction.fromYRot order
const H2D: Record<string, number> = { north: 2, south: 3, west: 4, east: 5 };
const CW: Record<string, string> = { north: 'east', east: 'south', south: 'west', west: 'north' };
const CCW: Record<string, string> = { north: 'west', west: 'south', south: 'east', east: 'north' };
const OPPN: Record<string, string> = { north: 'south', south: 'north', west: 'east', east: 'west', up: 'down', down: 'up' };

export class Placement {
  private tags: Record<string, Uint8Array> = {};
  constructor(private blocks: Blocks, private info: StateInfo, private level: LevelRW, blockTags: Record<string, string[]>) {
    for (const t of ['fences', 'wooden_fences', 'walls', 'fence_gates', 'leaves', 'dirt', 'sand', 'snow', 'replaceable', 'stairs', 'slabs', 'supports_vegetation', 'bamboo_plantable_on', 'substrate_overworld']) this.tags[t] = blocks.stateSet(blockTags['minecraft:' + t] ?? []);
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

  /** state to place for a block item, or -1 when it cannot be placed there. May place a second block (doors, beds, tall plants) via extra. */
  stateFor(block: string, c: PlaceCtx, extra: { x: number; y: number; z: number; state: number }[] = []): number {
    const b = this.blocks, lvl = this.level; let s = b.id(block);
    const face = DIRN[c.face], hfacing = this.horizontal(c.yaw), upperHalf = c.hy - c.y > 0.5;
    const cur = lvl.getState(c.x, c.y, c.z);
    if (this.is(block, 'SlabBlock')) {
      if (b.name(cur) === block) return b.with(b.with(cur, 'type', 'double'), 'waterlogged', 'false');
      s = b.with(s, 'type', c.face !== 0 && (c.face === 1 || !upperHalf) ? 'bottom' : 'top');
    } else if (this.is(block, 'StairBlock')) {
      s = b.with(b.with(s, 'facing', hfacing), 'half', c.face !== 0 && (c.face === 1 || !upperHalf) ? 'bottom' : 'top');
      s = b.with(s, 'shape', this.stairShape(s, c.x, c.y, c.z));
    } else if (this.is(block, 'RotatedPillarBlock')) {
      s = b.with(s, 'axis', c.face < 2 ? 'y' : c.face < 4 ? 'z' : 'x');
    } else if (this.is(block, 'TrapDoorBlock')) {
      if (c.face >= 2) s = b.with(b.with(s, 'facing', face), 'half', upperHalf ? 'top' : 'bottom'); else s = b.with(b.with(s, 'facing', OPPN[hfacing]), 'half', c.face === 1 ? 'bottom' : 'top');
    } else if (this.is(block, 'DoorBlock')) {
      const above = lvl.getState(c.x, c.y + 1, c.z);
      if (c.y >= 319 || !(above === 0 || this.info.flags[above] & F.REPLACEABLE) || !this.solidBelow(c.x, c.y, c.z)) return -1;
      s = b.with(b.with(b.with(s, 'facing', hfacing), 'hinge', this.doorHinge(c, hfacing, block)), 'half', 'lower');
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
    } else if (this.is(block, 'LadderBlock')) {
      const order = c.face >= 2 ? [OPP[c.face], ...this.nearest(c.yaw, c.pitch)] : this.nearest(c.yaw, c.pitch); let ok = false;
      for (const dn of order) { if (dn < 2) continue; const d = DIRS[dn]; if (this.sturdy(lvl.getState(c.x + d[0], c.y, c.z + d[2]), OPP[dn])) { s = b.with(s, 'facing', DIRN[OPP[dn]]); ok = true; break; } }
      if (!ok) return -1;
    } else if (this.is(block, 'FaceAttachedHorizontalDirectionalBlock')) {
      if (c.face === 1) s = b.with(b.with(s, 'face', 'floor'), 'facing', hfacing); else if (c.face === 0) s = b.with(b.with(s, 'face', 'ceiling'), 'facing', hfacing); else s = b.with(b.with(s, 'face', 'wall'), 'facing', face);
      if (!this.canSurvive(s, c.x, c.y, c.z)) return -1;
    } else if (this.is(block, 'FenceGateBlock')) {
      s = b.with(s, 'facing', hfacing);
    } else if (this.is(block, 'AnvilBlock')) {
      s = b.with(s, 'facing', CW[hfacing]);
    } else if (this.is(block, 'LanternBlock')) {
      const hang = c.face === 0 && this.sturdy(lvl.getState(c.x, c.y + 1, c.z), 0, 1);
      if (!hang && !this.solidBelow(c.x, c.y, c.z, 1)) { if (this.sturdy(lvl.getState(c.x, c.y + 1, c.z), 0, 1)) s = b.with(s, 'hanging', 'true'); else return -1; } else s = b.with(s, 'hanging', hang ? 'true' : 'false');
    } else if (this.is(block, 'RodBlock') || block === 'end_rod' || this.is(block, 'AmethystClusterBlock')) {
      s = this.setIf(s, 'facing', face);
    } else if (this.is(block, 'ObserverBlock')) {
      s = b.with(s, 'facing', DIRN[this.nearest(c.yaw, c.pitch)[0]]);
    } else if (this.is(block, 'DirectionalBlock') || block === 'barrel' || block === 'dispenser' || block === 'dropper') {
      s = this.setIf(s, 'facing', DIRN[OPP[this.nearest(c.yaw, c.pitch)[0]]]);
    } else if (this.is(block, 'LeavesBlock')) {
      s = b.with(s, 'persistent', 'true');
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
    return this.shapeAll(s, c.x, c.y, c.z);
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
  /** StairBlock.getStairsShape */
  private stairShape(s: number, x: number, y: number, z: number): string {
    const b = this.blocks, facing = b.get(s, 'facing')!, half = b.get(s, 'half')!, lvl = this.level;
    const isStair = (t: number) => this.is(b.name(t), 'StairBlock');
    const canTake = (dir: string) => { const d = DIRS[H2D[dir]], t = lvl.getState(x + d[0], y, z + d[2]); return !isStair(t) || b.get(t, 'facing') !== facing || b.get(t, 'half') !== half; };
    const fd = DIRS[H2D[facing]], front = lvl.getState(x + fd[0], y, z + fd[2]);
    if (isStair(front) && b.get(front, 'half') === half) {
      const ff = b.get(front, 'facing')!;
      if ((ff === 'north' || ff === 'south') !== (facing === 'north' || facing === 'south') && canTake(OPPN[ff])) return ff === CCW[facing] ? 'outer_left' : 'outer_right';
    }
    const back = lvl.getState(x - fd[0], y, z - fd[2]);
    if (isStair(back) && b.get(back, 'half') === half) {
      const bf = b.get(back, 'facing')!;
      if ((bf === 'north' || bf === 'south') !== (facing === 'north' || facing === 'south') && canTake(bf)) return bf === CCW[facing] ? 'inner_left' : 'inner_right';
    }
    return 'straight';
  }
  private connects(self: string, n: number, dir: number): boolean {
    const b = this.blocks, name = b.name(n), info = this.info;
    const exception = this.tags.leaves[n] === 1 || name === 'barrier' || name === 'carved_pumpkin' || name === 'jack_o_lantern' || name === 'melon' || name === 'pumpkin' || this.is(name, 'ShulkerBoxBlock');
    const sturdyFace = this.sturdy(n, OPP[dir]);
    if (this.is(self, 'FenceBlock')) {
      const sameFence = this.tags.fences[n] === 1 && (this.tags.wooden_fences[n] === 1) === (this.tags.wooden_fences[b.id(self)] === 1);
      const gate = this.is(name, 'FenceGateBlock') && ((b.get(n, 'facing') === 'north' || b.get(n, 'facing') === 'south') === (dir >= 4));
      return (!exception && sturdyFace) || sameFence || gate;
    }
    if (this.is(self, 'IronBarsBlock')) return (!exception && sturdyFace) || this.is(name, 'IronBarsBlock') || this.tags.walls[n] === 1;
    if (this.is(self, 'WallBlock')) {
      const gate = this.is(name, 'FenceGateBlock') && ((b.get(n, 'facing') === 'north' || b.get(n, 'facing') === 'south') === (dir >= 4));
      return this.tags.walls[n] === 1 || (!exception && sturdyFace) || this.is(name, 'IronBarsBlock') || gate;
    }
    void info;
    return false;
  }
  /** recompute the neighbour dependent properties of a state at a position (updateShape from all sides) */
  shapeAll(s: number, x: number, y: number, z: number): number {
    const b = this.blocks, name = b.name(s), lvl = this.level;
    if (this.is(name, 'CrossCollisionBlock')) {
      for (let d = 2; d < 6; d++) { const o = DIRS[d]; s = b.with(s, DIRN[d], this.connects(name, lvl.getState(x + o[0], y, z + o[2]), d) ? 'true' : 'false'); }
    } else if (this.is(name, 'WallBlock')) {
      const above = lvl.getState(x, y + 1, z), aboveFull = this.sturdy(above, 0), aboveShape = this.info.shapes[this.info.collision[above]];
      const con: boolean[] = [];
      for (let d = 2; d < 6; d++) { const o = DIRS[d]; con[d] = this.connects(name, lvl.getState(x + o[0], y, z + o[2]), d); }
      // a side is tall when the block above covers the wall arm (approximated by a full or wall block above)
      const coversSide = (d: number) => { if (aboveFull) return true; if (this.tags.walls[above] === 1) return b.get(above, DIRN[d]) !== 'none'; for (let k = 0; k < aboveShape.length; k += 6) if (aboveShape[k + 1] <= 0 && aboveShape[k] <= 0.3125 && aboveShape[k + 3] >= 0.6875 && aboveShape[k + 2] <= 0.3125 && aboveShape[k + 5] >= 0.6875) return d < 0; return false; };
      for (let d = 2; d < 6; d++) s = b.with(s, DIRN[d], con[d] ? (coversSide(d) ? 'tall' : 'low') : 'none');
      const n = con[2], so = con[3], w = con[4], e = con[5];
      let up = !((n && so && !w && !e) || (!n && !so && w && e));
      if (!up) { const an = this.tags.walls[above] === 1 && b.get(above, 'up') === 'true'; up = an || (above !== 0 && !aboveFull && this.sturdy(above, 0, 1)); }
      if (!n && !so && !w && !e) up = true;
      s = b.with(s, 'up', up ? 'true' : 'false');
    } else if (this.is(name, 'StairBlock')) {
      s = b.with(s, 'shape', this.stairShape(s, x, y, z));
    } else if (this.is(name, 'SnowyBlock')) {
      const above = lvl.getState(x, y + 1, z); s = b.with(s, 'snowy', this.tags.snow[above] === 1 ? 'true' : 'false');
    } else if (this.is(name, 'FenceGateBlock')) {
      const f = b.get(s, 'facing')!, a = DIRS[H2D[CW[f]]], c2 = DIRS[H2D[CCW[f]]];
      s = b.with(s, 'in_wall', this.tags.walls[lvl.getState(x + a[0], y, z + a[2])] === 1 || this.tags.walls[lvl.getState(x + c2[0], y, z + c2[2])] === 1 ? 'true' : 'false');
    }
    return s;
  }
  /** BlockState.canSurvive for blocks that need support */
  canSurvive(s: number, x: number, y: number, z: number): boolean {
    const b = this.blocks, name = b.name(s), lvl = this.level, below = lvl.getState(x, y - 1, z);
    if (this.is(name, 'DoublePlantBlock') && b.get(s, 'half') === 'upper') return b.name(below) === name && b.get(below, 'half') === 'lower';
    if (this.is(name, 'VegetationBlock')) {
      if (this.is(name, 'SeagrassBlock') || name === 'kelp' || name === 'kelp_plant' || this.is(name, 'TallSeagrassBlock')) return this.sturdy(below, 1) && b.name(below) !== 'magma_block';
      if (name === 'lily_pad') { const f = this.info.fluid[below]; return ((f & 3) === 1 && (f & 4) !== 0) || b.name(below) === 'ice' || b.name(below) === 'frosted_ice'; }
      if (this.is(name, 'MushroomBlock')) return (this.info.flags[below] & F.SOLID_RENDER) !== 0;
      if (this.is(name, 'CropBlock') || this.is(name, 'StemBlock') || this.is(name, 'AttachedStemBlock')) return b.name(below) === 'farmland';
      if (this.is(name, 'DryVegetationBlock') || name === 'dead_bush') return this.tags.sand[below] === 1 || this.tags.dirt[below] === 1 || b.name(below).includes('terracotta') || b.name(below) === 'farmland';
      if (this.is(name, 'NetherFungusBlock') || this.is(name, 'NetherRootsBlock') || name === 'nether_sprouts') return this.tags.dirt[below] === 1 || b.name(below).endsWith('nylium') || b.name(below) === 'soul_soil' || b.name(below) === 'farmland';
      return this.tags.dirt[below] === 1 || b.name(below) === 'farmland';
    }
    if (this.is(name, 'WallTorchBlock') || this.is(name, 'RedstoneWallTorchBlock') || this.is(name, 'LadderBlock')) { const f = H2D[b.get(s, 'facing')!], d = DIRS[OPP[f]]; return this.sturdy(lvl.getState(x + d[0], y, z + d[2]), f); }
    if (this.is(name, 'BaseTorchBlock')) return this.sturdy(below, 1, 1);
    if (this.is(name, 'FaceAttachedHorizontalDirectionalBlock')) {
      const fc = b.get(s, 'face'); if (fc === 'floor') return this.sturdy(below, 1); if (fc === 'ceiling') return this.sturdy(lvl.getState(x, y + 1, z), 0);
      const f = H2D[b.get(s, 'facing')!], d = DIRS[OPP[f]]; return this.sturdy(lvl.getState(x + d[0], y, z + d[2]), f);
    }
    if (this.is(name, 'CarpetBlock')) return below !== 0;
    if (this.is(name, 'BasePressurePlateBlock') || this.is(name, 'BaseRailBlock') || this.is(name, 'RedstoneWireBlock') || this.is(name, 'DiodeBlock')) return this.sturdy(below, 1, 2) || this.sturdy(below, 1);
    if (this.is(name, 'SnowLayerBlock')) { const n = b.name(below); if (n === 'ice' || n === 'packed_ice' || n === 'barrier') return false; return this.sturdy(below, 1) || (n === 'snow' && b.get(below, 'layers') === '8') || this.tags.leaves[below] === 1; }
    if (this.is(name, 'DoorBlock')) return b.get(s, 'half') === 'lower' ? this.sturdy(below, 1) : b.name(below) === name;
    if (this.is(name, 'CactusBlock')) { for (let d = 2; d < 6; d++) { const o = DIRS[d], n = lvl.getState(x + o[0], y, z + o[2]); if (this.info.flags[n] & F.SOLID || (this.info.fluid[n] & 3) === 2) return false; } return (b.name(below) === 'cactus' || this.tags.sand[below] === 1) && (this.info.fluid[lvl.getState(x, y + 1, z)] & 3) === 0; }
    if (this.is(name, 'SugarCaneBlock')) {
      if (b.name(below) === name) return true;
      if (!(this.tags.dirt[below] === 1 || this.tags.sand[below] === 1)) return false;
      for (let d = 2; d < 6; d++) { const o = DIRS[d], n = lvl.getState(x + o[0], y - 1, z + o[2]); if ((this.info.fluid[n] & 3) === 1 || b.name(n) === 'frosted_ice') return true; }
      return false;
    }
    if (this.is(name, 'LanternBlock')) return b.get(s, 'hanging') === 'true' ? this.sturdy(lvl.getState(x, y + 1, z), 0, 1) : this.sturdy(below, 1, 1);
    return true;
  }
  /** after a block changed: update shapes of the six neighbours and break the ones that lost their support. Returns changed positions. */
  neighborsChanged(x: number, y: number, z: number, depth = 0): void {
    const b = this.blocks, lvl = this.level;
    for (let d = 0; d < 6; d++) {
      const o = DIRS[d], nx = x + o[0], ny = y + o[1], nz = z + o[2], s = lvl.getState(nx, ny, nz);
      if (s === 0) continue;
      const name = b.name(s); let t = s;
      if (!this.canSurvive(s, nx, ny, nz)) t = this.info.fluid[s] & 1 && b.hasProp(s, 'waterlogged') && b.get(s, 'waterlogged') === 'true' ? b.id('water') : 0;
      else if ((this.is(name, 'DoorBlock') || this.is(name, 'DoublePlantBlock')) && d < 2) {
        // the other half is gone
        const other = lvl.getState(nx, ny + (b.get(s, 'half') === 'lower' ? 1 : -1), nz); if (b.name(other) !== name) t = 0;
      } else if (this.is(name, 'AbstractBedBlock') && d >= 2) {
        const f = DIRS[H2D[b.get(s, 'facing')!]], sg = b.get(s, 'part') === 'foot' ? 1 : -1; if (b.name(lvl.getState(nx + f[0] * sg, ny, nz + f[2] * sg)) !== name) t = 0;
      } else t = this.shapeAll(s, nx, ny, nz);
      if (t !== s && lvl.setState(nx, ny, nz, t) && depth < 24) this.neighborsChanged(nx, ny, nz, depth + 1);
    }
  }
}
