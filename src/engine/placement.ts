// Block placement states (Block.getStateForPlacement) and neighbour shape updates for the common block classes.
import type { Blocks } from '../shared/blocks';
import { StateInfo, F, DIRS, OPP } from '../shared/stateinfo';
import { blockWithin } from '../game/worldborder';
import type { Rules, Reader } from '../gen/feat/rules';
import { inPlaylistMode, type ShapeUpdater } from '../gen/feat/shape';

export interface PlaceCtx {
  x: number; y: number; z: number; face: number; hx: number; hy: number; hz: number; yaw: number; pitch: number; sneaking: boolean;
  /** BlockPlaceContext.replacingClickedOnBlock: the block goes into the clicked block itself, not beside it */
  replaceClicked?: boolean;
}
export interface LevelRW { getState(x: number, y: number, z: number): number; setState(x: number, y: number, z: number, s: number): boolean; /** raw brightness (max of sky and block light) */ rawLight?(x: number, y: number, z: number): number; }
const DIRN = ['down', 'up', 'north', 'south', 'west', 'east'];
const HORIZ = ['south', 'west', 'north', 'east']; // Direction.fromYRot order
const H2D: Record<string, number> = { north: 2, south: 3, west: 4, east: 5 };
const CW: Record<string, string> = { north: 'east', east: 'south', south: 'west', west: 'north' };
const CCW: Record<string, string> = { north: 'west', west: 'south', south: 'east', east: 'north' };
const OPPN: Record<string, string> = { north: 'south', south: 'north', west: 'east', east: 'west', up: 'down', down: 'up' };
/** VineBlock.PROPERTY_BY_DIRECTION */
const VINE_FACES = ['up', 'north', 'east', 'south', 'west'];

export class Placement {
  private tags: Record<string, Uint8Array> = {};
  private reader: Reader;
  /** the part of getStateForPlacement that looks at redstone power (lamps, doors, gates, repeaters, wire) */
  powerState: ((s: number, x: number, y: number, z: number) => number) | null = null;
  private power(s: number, c: PlaceCtx): number { return this.powerState ? this.powerState(s, c.x, c.y, c.z) : s; }
  /** CreakingHeartBlock.updateState: a heart put between two pale oak logs of its axis wakes at once (set by the game) */
  heartState: ((s: number, x: number, y: number, z: number) => number) | null = null;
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
  /**
   * BlockPlaceContext.getNearestLookingDirections: the directions the player looks along, nearest first; unless the clicked
   * block itself is replaced, the side the clicked face looks away from comes first
   */
  private looking(c: PlaceCtx): number[] {
    const d = this.nearest(c.yaw, c.pitch); if (c.replaceClicked) return d;
    const f = OPP[c.face], i = d.indexOf(f);
    if (i > 0) { d.splice(i, 1); d.unshift(f); }
    return d;
  }
  /**
   * BlockBehaviour.canBeReplaced(state, BlockPlaceContext) with the kinds that change it: may a block item go into the block
   * `s` there? A replaceable block takes any other block (not its own item). `clicked`: s is the block that was clicked
   * (replacingClickedOnBlock, as BlockPlaceContext asks first), else the block beside the clicked face; `hitY` how high up the
   * clicked block the click was.
   */
  canBeReplaced(s: number, item: string, c: { face: number; hitY: number; sneaking: boolean }, clicked: boolean): boolean {
    const b = this.blocks, name = b.name(s), same = item === name, base = (this.info.flags[s] & F.REPLACEABLE) !== 0 && !same;
    // PitcherCropBlock: never; ScaffoldingBlock: only by scaffolding (ScaffoldingBlockItem then finds the spot)
    if (this.is(name, 'PitcherCropBlock')) return false;
    if (this.is(name, 'ScaffoldingBlock')) return same;
    // SlabBlock: the same slab makes a double one, from the side of the half that is missing
    if (this.is(name, 'SlabBlock')) {
      const type = b.get(s, 'type'); if (type === 'double' || !same) return false;
      if (!clicked) return true;
      const above = c.hitY > 0.5;
      return type === 'bottom' ? c.face === 1 || (above && c.face >= 2) : c.face === 0 || (!above && c.face >= 2);
    }
    // SnowLayerBlock: snow onto snow from above (or beside it) up to eight layers; a single layer gives way to anything else
    if (this.is(name, 'SnowLayerBlock')) { const l = +b.get(s, 'layers')!; if (!same || l >= 8) return l === 1; return clicked ? c.face === 1 : true; }
    // MultifaceBlock: anything but its own item, which needs a free face
    if (this.is(name, 'MultifaceBlock')) return !same || DIRN.some((d) => b.get(s, d) !== 'true');
    // VineBlock: while it has a side free, by anything
    if (this.is(name, 'VineBlock')) return VINE_FACES.filter((d) => b.get(s, d) === 'true').length < VINE_FACES.length;
    // SeaPickleBlock, TurtleEggBlock, CandleBlock and SegmentableBlock (pink petals, wildflowers, leaf litter): its own item
    // adds one more while there is room, unless the player sneaks
    const count = this.countProp(name);
    if (count && !c.sneaking && same && +b.get(s, count)! < 4) return true;
    // (GrowingPlantBodyBlock keeps its head's item out too, but none of those blocks is replaceable)
    return base;
  }
  /** the property that counts how many there are of a block that grows by placing more of it, or null */
  private countProp(name: string): string | null {
    return name === 'sea_pickle' ? 'pickles' : name === 'turtle_egg' ? 'eggs' : this.is(name, 'CandleBlock') ? 'candles' : this.is(name, 'FlowerBedBlock') ? 'flower_amount' : this.is(name, 'LeafLitterBlock') ? 'segment_amount' : null;
  }
  /** 18-bit support info: bit dir = full face, dir + 6 = centre, dir + 12 = rigid */
  private sturdy(s: number, dir: number, type = 0): boolean { return ((this.info.sturdy[s] >> (dir + type * 6)) & 1) === 1; }
  private solidBelow(x: number, y: number, z: number, type = 0) { return this.sturdy(this.level.getState(x, y - 1, z), 1, type); }
  private waterAt(x: number, y: number, z: number): boolean { const f = this.info.fluid[this.level.getState(x, y, z)]; return (f & 3) === 1 && (f & 4) !== 0; }
  /** Level.isWaterAt: any water, flowing too */
  private anyWater(x: number, y: number, z: number): boolean { return (this.info.fluid[this.level.getState(x, y, z)] & 3) === 1; }
  /** FluidState.is(WATER) and isFull: water eight levels deep (a source, or water falling) */
  private fullWater(x: number, y: number, z: number): boolean { const f = this.info.fluid[this.level.getState(x, y, z)]; return (f & 3) === 1 && f >> 4 === 8; }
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
    for (const dn of this.looking(c)) {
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
    for (const dn of this.looking(c)) {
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
    // BlockState.canBeReplaced(context) for the other spots a block takes (the top of a door, the head of a bed)
    const rc = { face: c.face, hitY: c.hy - c.y, sneaking: c.sneaking }, takes = (x: number, y: number, z: number) => this.canBeReplaced(lvl.getState(x, y, z), block, rc, !!c.replaceClicked);
    // a kind that works out its own waterlogging (null: a water source there)
    let wl: boolean | null = null;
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
    } else if (this.is(block, 'CreakingHeartBlock')) {
      // CreakingHeartBlock.getStateForPlacement: along the clicked face's axis, awake (or dormant by day) between its logs
      s = b.with(s, 'axis', c.face < 2 ? 'y' : c.face < 4 ? 'z' : 'x');
      if (this.heartState) s = this.heartState(s, c.x, c.y, c.z);
    } else if (this.is(block, 'TrapDoorBlock')) {
      // (one that replaces the clicked block faces the player, as if the click had been from above or below)
      if (!c.replaceClicked && c.face >= 2) s = b.with(b.with(s, 'facing', face), 'half', upperHalf ? 'top' : 'bottom'); else s = b.with(b.with(s, 'facing', OPPN[hfacing]), 'half', c.face === 1 ? 'bottom' : 'top');
    } else if (this.is(block, 'DoorBlock')) {
      const above = lvl.getState(c.x, c.y + 1, c.z);
      if (c.y >= 319 || !takes(c.x, c.y + 1, c.z) || !this.solidBelow(c.x, c.y, c.z)) return -1;
      void above;
      s = this.power(b.with(b.with(b.with(s, 'facing', hfacing), 'hinge', this.doorHinge(c, hfacing, block)), 'half', 'lower'), c);
      extra.push({ x: c.x, y: c.y + 1, z: c.z, state: b.with(s, 'half', 'upper') });
    } else if (this.is(block, 'AbstractBedBlock')) {
      // (AbstractBedBlock.getStateForPlacement: the head's block is free and inside the world border)
      const d = DIRS[H2D[hfacing]], hx = c.x + d[0], hz = c.z + d[2];
      if (!takes(hx, c.y, hz) || !blockWithin(hx, hz)) return -1;
      s = b.with(b.with(s, 'facing', hfacing), 'part', 'foot');
      extra.push({ x: hx, y: c.y, z: hz, state: b.with(s, 'part', 'head') });
    } else if (this.is(block, 'DoublePlantBlock')) {
      // DoublePlantBlock.getStateForPlacement: room above (not at the top of the world); SmallDripleafBlock turns to the player
      // and both halves take the water they are put into (copyWaterloggedFrom)
      if (c.y >= 319 || !takes(c.x, c.y + 1, c.z) || !this.canSurvive(s, c.x, c.y, c.z)) return -1;
      if (this.is(block, 'SmallDripleafBlock')) { s = b.with(s, 'facing', OPPN[hfacing]); wl = this.anyWater(c.x, c.y, c.z); }
      s = b.with(s, 'half', 'lower');
      let top = b.with(s, 'half', 'upper'); if (b.hasProp(top, 'waterlogged')) top = b.with(top, 'waterlogged', String(this.anyWater(c.x, c.y + 1, c.z)));
      extra.push({ x: c.x, y: c.y + 1, z: c.z, state: top });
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
      // LadderBlock.getStateForPlacement: never onto the front of a ladder; else on the first side looked along that holds it
      if (!c.replaceClicked) { const d = DIRS[OPP[c.face]], cl = lvl.getState(c.x + d[0], c.y + d[1], c.z + d[2]); if (b.name(cl) === block && b.get(cl, 'facing') === face) return -1; }
      let ok = false;
      for (const dn of this.looking(c)) { if (dn < 2) continue; const d = DIRS[dn]; if (this.sturdy(lvl.getState(c.x + d[0], c.y, c.z + d[2]), OPP[dn])) { s = b.with(s, 'facing', DIRN[OPP[dn]]); ok = true; break; } }
      if (!ok) return -1;
    } else if (this.is(block, 'FaceAttachedHorizontalDirectionalBlock')) {
      // FaceAttachedHorizontalDirectionalBlock.getStateForPlacement: along the directions looked in, on a floor or ceiling
      // (facing the way the player looks) or a wall (facing out of it), the first that holds
      let found = -1;
      for (const dn of this.looking(c)) {
        const st = dn < 2 ? b.with(b.with(s, 'face', dn === 1 ? 'ceiling' : 'floor'), 'facing', hfacing) : b.with(b.with(s, 'face', 'wall'), 'facing', DIRN[OPP[dn]]);
        if (this.canSurvive(st, c.x, c.y, c.z)) { found = st; break; }
      }
      if (found < 0) return -1;
      s = found;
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
      // LanternBlock.getStateForPlacement: up (hanging) or down along the directions looked in, the first where it holds
      let found = -1;
      for (const dn of this.looking(c)) { if (dn > 1) continue; const st = b.with(s, 'hanging', dn === 1 ? 'true' : 'false'); if (this.canSurvive(st, c.x, c.y, c.z)) { found = st; break; } }
      if (found < 0) return -1;
      s = found;
    } else if (block === 'end_rod') {
      // EndRodBlock.getStateForPlacement: out of the clicked face, but turned round on the end of a rod that points the same way
      const d = DIRS[OPP[c.face]], behind = lvl.getState(c.x + d[0], c.y + d[1], c.z + d[2]);
      s = b.with(s, 'facing', b.name(behind) === block && b.get(behind, 'facing') === face ? DIRN[OPP[c.face]] : face);
    } else if (this.is(block, 'RodBlock') || this.is(block, 'AbstractCrystalClusterBlock') || this.is(block, 'ShulkerBoxBlock')) {
      // RodBlock, AbstractCrystalClusterBlock (amethyst buds and ice crystals) and ShulkerBoxBlock: out of the clicked face
      s = this.setIf(s, 'facing', face);
    } else if (this.is(block, 'BambooStalkBlock')) {
      // BambooStalkBlock.getStateForPlacement: not into a fluid; on what bamboo grows on a shoot, unless there is bamboo below
      // (a stalk, thin over a shoot or a thin stalk) or above (a stalk like it)
      if (this.info.fluid[cur] & 3) return -1;
      const below = lvl.getState(c.x, c.y - 1, c.z), bn = b.name(below);
      if (!this.rules.tag('supports_bamboo')[below]) return -1;
      if (bn === 'bamboo_sapling') s = b.with(s, 'age', '0');
      else if (bn === block) s = b.with(s, 'age', +b.get(below, 'age')! > 0 ? '1' : '0');
      else { const above = lvl.getState(c.x, c.y + 1, c.z); s = b.name(above) === block ? b.with(s, 'age', b.get(above, 'age')!) : b.id('bamboo_sapling'); }
    } else if (this.is(block, 'CocoaBlock') || this.is(block, 'ShelfMushroomBlock')) {
      // CocoaBlock (facing the log) and ShelfMushroomBlock (facing away from it): the first side looked along that holds it
      const cocoa = this.is(block, 'CocoaBlock'); let found = -1;
      for (const dn of this.looking(c)) { if (dn < 2) continue; const st = b.with(s, 'facing', DIRN[cocoa ? dn : OPP[dn]]); if (this.canSurvive(st, c.x, c.y, c.z)) { found = st; break; } }
      if (found < 0) return -1;
      s = found;
    } else if (this.is(block, 'JukeboxBlock')) {
      // JukeboxBlock.getStateForPlacement (26.4): in playlist mode under a single chest
      s = b.with(s, 'playlist_mode', inPlaylistMode(b, this.info, (n) => this.rules.tag(n), (x, y, z) => this.level.getState(x, y, z), c.x, c.y, c.z) ? 'true' : 'false');
    } else if (this.is(block, 'SpeleothemBlock')) {
      s = this.speleothem(block, s, c);
      if (s < 0) return -1;
      // IcicleBlock.getStateForPlacement (26.4): attached when it is the first piece
      if (block === 'icicle') { const lvl = this.level, own = (dy: number) => b.name(lvl.getState(c.x, c.y + dy, c.z)) === 'icicle'; s = b.with(s, 'attached', b.get(s, 'vertical_direction') === 'down' ? (!own(1) ? 'true' : 'false') : (!own(-1) ? 'true' : 'false')); }
    } else if (this.is(block, 'BellBlock')) {
      // BellBlock.getStateForPlacement: on a floor or under a ceiling facing the way the player looks; on a wall facing out of it,
      // between two walls when both sides are sturdy; failing that standing on the floor or hanging from above
      let st: number;
      if (c.face < 2) { st = b.with(b.with(s, 'attachment', c.face === 0 ? 'ceiling' : 'floor'), 'facing', hfacing); if (!this.canSurvive(st, c.x, c.y, c.z)) return -1; }
      else {
        const sturdyAt = (dx: number, dz: number, f: number) => this.sturdy(lvl.getState(c.x + dx, c.y, c.z + dz), f);
        const both = c.face >= 4 ? sturdyAt(-1, 0, 5) && sturdyAt(1, 0, 4) : sturdyAt(0, -1, 3) && sturdyAt(0, 1, 2);
        st = b.with(b.with(s, 'facing', DIRN[OPP[c.face]]), 'attachment', both ? 'double_wall' : 'single_wall');
        if (!this.canSurvive(st, c.x, c.y, c.z)) { st = b.with(st, 'attachment', this.solidBelow(c.x, c.y, c.z) ? 'floor' : 'ceiling'); if (!this.canSurvive(st, c.x, c.y, c.z)) return -1; }
      }
      s = st;
    } else if (this.is(block, 'CampfireBlock')) {
      // CampfireBlock.getStateForPlacement: facing the way the player looks, a signal fire over hay, out when put into water
      const water = this.waterAt(c.x, c.y, c.z);
      s = b.with(b.with(b.with(s, 'facing', hfacing), 'signal_fire', String(b.name(lvl.getState(c.x, c.y - 1, c.z)) === 'hay_block')), 'lit', String(!water));
    } else if (this.is(block, 'CalibratedSculkSensorBlock') || this.is(block, 'DecoratedPotBlock')) {
      // CalibratedSculkSensorBlock and DecoratedPotBlock: facing the way the player looks
      s = b.with(s, 'facing', hfacing);
    } else if (this.is(block, 'CrafterBlock') || this.is(block, 'JigsawBlock')) {
      // CrafterBlock: its front towards the player, the top up (towards or away from the player when it faces up or down);
      // JigsawBlock: its front out of the clicked face, the top up (away from the player on a floor or ceiling)
      const front = this.is(block, 'CrafterBlock') ? OPP[this.nearest(c.yaw, c.pitch)[0]] : c.face;
      const top = this.is(block, 'CrafterBlock') ? (front === 0 ? OPPN[hfacing] : front === 1 ? hfacing : 'up') : front < 2 ? OPPN[hfacing] : 'up';
      s = b.with(s, 'orientation', DIRN[front] + '_' + top);
    } else if (this.is(block, 'GrowingPlantHeadBlock')) {
      // KelpBlock: only into full water; GrowingPlantBlock.getStateForPlacement: the stem where more of the plant is the way it
      // grows, else a tip of a random age
      if (block === 'kelp' && !this.fullWater(c.x, c.y, c.z)) return -1;
      const dy = block === 'kelp' || block === 'twisting_vines' ? 1 : -1, n = b.name(lvl.getState(c.x, c.y + dy, c.z)), body = block + '_plant';
      s = (n === block || n === body) && b.has(body) ? b.id(body) : b.with(s, 'age', String(Math.floor(Math.random() * 25)));
    } else if (this.is(block, 'SeagrassBlock')) {
      // SeagrassBlock.getStateForPlacement: only into full water
      if (!this.fullWater(c.x, c.y, c.z)) return -1;
    } else if (this.is(block, 'MangrovePropaguleBlock')) {
      // MangrovePropaguleBlock.getStateForPlacement: fully grown
      s = b.with(s, 'age', '4');
    } else if (this.is(block, 'HugeMushroomBlock')) {
      // HugeMushroomBlock.getStateForPlacement: every side shows except against more of the same
      for (let d = 0; d < 6; d++) { const o = DIRS[d]; s = b.with(s, DIRN[d], String(b.name(lvl.getState(c.x + o[0], c.y + o[1], c.z + o[2])) !== block)); }
    } else if (this.is(block, 'ChorusPlantBlock')) {
      // ChorusPlantBlock.getStateWithConnections: joined to plants and flowers, and below to what bears it
      for (let d = 0; d < 6; d++) { const o = DIRS[d], n = lvl.getState(c.x + o[0], c.y + o[1], c.z + o[2]), nn = b.name(n); s = b.with(s, DIRN[d], String(nn === block || nn === 'chorus_flower' || (d === 0 && this.rules.tag('supports_chorus_plant')[n] === 1))); }
    } else if (this.is(block, 'BigDripleafBlock')) {
      // BigDripleafBlock.getStateForPlacement: turned like the dripleaf below it, else towards the player
      const below = lvl.getState(c.x, c.y - 1, c.z), bn = b.name(below);
      s = b.with(s, 'facing', bn === 'big_dripleaf' || bn === 'big_dripleaf_stem' ? b.get(below, 'facing')! : OPPN[hfacing]);
    } else if (this.is(block, 'ConcretePowderBlock')) {
      // ConcretePowderBlock.shouldSolidify: put into water, or beside water not shut off by a full side, it is concrete at once
      const water = (st: number) => (this.info.fluid[st] & 3) === 1;
      let touches = water(cur);
      for (let d = 1; d < 6 && !touches; d++) { const o = DIRS[d], n = lvl.getState(c.x + o[0], c.y + o[1], c.z + o[2]); if (water(n) && !this.sturdy(n, OPP[d])) touches = true; }
      if (touches) s = b.id(block.replace(/_powder$/, ''));
    } else if (block === 'farmland' || block === 'dirt_path') {
      // FarmlandBlock and PathBlock.getStateForPlacement: dirt where it could not stay
      if (!this.canSurvive(s, c.x, c.y, c.z)) s = b.id('dirt');
    } else if (this.is(block, 'MossyCarpetBlock')) {
      // MossyCarpetBlock.getUpdatedState: a low side up every wall beside it, tall under a topper that grows on that side too
      let above = -1;
      for (const dn of [2, 5, 3, 4]) {
        const prop = DIRN[dn], d = DIRS[dn];
        let side = this.rules.multifaceAttach(lvl.getState(c.x + d[0], c.y, c.z + d[2]), dn) ? 'low' : 'none';
        if (side === 'low') { if (above < 0) above = lvl.getState(c.x, c.y + 1, c.z); if (b.name(above) === block && b.get(above, prop) !== 'none' && b.get(above, 'bottom') !== 'true') side = 'tall'; }
        s = b.with(s, prop, side);
      }
    } else if (this.is(block, 'HopperBlock')) {
      // the spout points at the block that was clicked, or down
      s = b.with(b.with(s, 'facing', c.face < 2 ? 'down' : DIRN[OPP[c.face]]), 'enabled', 'true');
    } else if (this.is(block, 'BaseRailBlock')) {
      // along the way the player faces; the rail finds its neighbours when it is placed (RailState)
      const h = this.horizontal(c.yaw); s = b.with(s, 'shape', h === 'east' || h === 'west' ? 'east_west' : 'north_south');
    } else if (this.is(block, 'ObserverBlock')) {
      s = b.with(s, 'facing', DIRN[this.nearest(c.yaw, c.pitch)[0]]);
    } else if (this.is(block, 'DirectionalBlock') || this.is(block, 'CommandBlock') || block === 'barrel' || block === 'dispenser' || block === 'dropper') {
      s = this.setIf(s, 'facing', DIRN[OPP[this.nearest(c.yaw, c.pitch)[0]]]);
    } else if (this.is(block, 'LeavesBlock')) {
      // LeavesBlock.getStateForPlacement: kept for good, and as far from a log as its neighbours say (updateDistance)
      s = b.with(s, 'persistent', 'true');
      if (b.hasProp(s, 'distance')) {
        let dist = 7; const keeps = this.rules.tag('prevents_nearby_leaf_decay');
        for (let d = 0; d < 6 && dist > 1; d++) { const o = DIRS[d], n = lvl.getState(c.x + o[0], c.y + o[1], c.z + o[2]); dist = Math.min(dist, (keeps[n] ? 0 : this.is(b.name(n), 'LeavesBlock') ? +b.get(n, 'distance')! : 7) + 1); }
        s = b.with(s, 'distance', String(dist));
      }
    } else if (this.is(block, 'NoteBlock')) {
      s = b.with(s, 'instrument', this.shapes.noteInstrument(c.x, c.y, c.z, this.reader));
    } else if (this.is(block, 'SnowLayerBlock') && b.name(cur) === block) {
      // SnowLayerBlock.getStateForPlacement: one layer more
      s = b.with(cur, 'layers', String(Math.min(8, +b.get(cur, 'layers')! + 1)));
    } else if (this.countProp(block) && b.name(cur) === block) {
      // SeaPickleBlock, TurtleEggBlock, CandleBlock and SegmentableBlock.getStateForPlacement: one more of the same, as it lies
      const p = this.countProp(block)!; s = b.with(cur, p, String(Math.min(4, +b.get(cur, p)! + 1)));
    } else if (this.is(block, 'FlowerBedBlock') || this.is(block, 'LeafLitterBlock')) {
      // SegmentableBlock.getStateForPlacement: a new one turned towards the player
      s = b.with(s, 'facing', OPPN[hfacing]);
    } else if (this.is(block, 'MultifaceBlock')) {
      // MultifaceBlock.getStateForPlacement: onto the first face along the directions looked in that it does not cover yet and
      // that has a full side to cling to (one in water source is waterlogged)
      const old = b.name(cur) === block ? cur : -1; let found = -1;
      for (const dn of this.looking(c)) {
        const prop = DIRN[dn], d = DIRS[dn];
        if (!b.hasProp(s, prop) || (old >= 0 && b.get(old, prop) === 'true')) continue;
        if (!this.rules.multifaceAttach(lvl.getState(c.x + d[0], c.y + d[1], c.z + d[2]), dn)) continue;
        found = b.with(old >= 0 ? old : s, prop, 'true'); break;
      }
      if (found < 0) return -1;
      s = found;
    } else if (this.is(block, 'VineBlock')) {
      // VineBlock.getStateForPlacement: the first side looked along (never down) that is free and can hold it; a vine that
      // gains no side stays as it was (and nothing is placed)
      const vine = b.name(cur) === block, base = vine ? cur : s; let found = -1;
      for (const dn of this.looking(c)) {
        if (dn === 0) continue;
        const prop = DIRN[dn];
        if (!(vine && b.get(cur, prop) === 'true') && this.vineSupport(block, c.x, c.y, c.z, dn)) { found = b.with(base, prop, 'true'); break; }
      }
      if (found < 0 && !vine) return -1;
      s = found >= 0 ? found : cur;
    } else if (this.is(block, 'ScaffoldingBlock')) {
      // ScaffoldingBlock.getStateForPlacement: how far it is from a hold, and whether it stands on something else (it need not
      // survive: BlockItem.mustSurvive is false for scaffolding, a scaffold too far out falls a tick later)
      const dist = this.rules.scaffoldDistance(c.x, c.y, c.z, this.reader);
      s = b.with(b.with(b.with(s, 'distance', String(dist)), 'bottom', String(dist > 0 && b.name(lvl.getState(c.x, c.y - 1, c.z)) !== block)), 'waterlogged', this.waterAt(c.x, c.y, c.z) ? 'true' : 'false');
      return s;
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
    if (b.hasProp(s, 'waterlogged')) s = b.with(s, 'waterlogged', (wl ?? (this.waterAt(c.x, c.y, c.z) && b.get(s, 'type') !== 'double')) ? 'true' : 'false');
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
  /** VineBlock.canSupportAtFace: a full side that way, or (sideways) the vine above hangs on that side */
  private vineSupport(block: string, x: number, y: number, z: number, dn: number): boolean {
    if (dn === 0) return false;
    const d = DIRS[dn], lvl = this.level;
    if (this.rules.multifaceAttach(lvl.getState(x + d[0], y + d[1], z + d[2]), dn)) return true;
    if (dn === 1) return false;
    const above = lvl.getState(x, y + 1, z);
    return this.blocks.name(above) === block && this.blocks.get(above, DIRN[dn]) === 'true';
  }
  /**
   * SpeleothemBlock.getStateForPlacement (pointed dripstone, sulfur spikes): the tip points away from where the player looks
   * up or down, or the other way if only that holds; the thickness from what is in front of and behind it (a tip meeting one
   * from the other side merges with it, unless the player sneaks). -1 when it holds neither way.
   */
  private speleothem(block: string, s: number, c: PlaceCtx): number {
    const b = this.blocks, lvl = this.level, spel = this.rules.tag('speleothems');
    const withDir = (st: number, dir: string) => spel[st] === 1 && b.get(st, 'vertical_direction') === dir;
    const valid = (dir: string) => { const behind = lvl.getState(c.x, c.y + (dir === 'up' ? -1 : 1), c.z); return this.sturdy(behind, dir === 'up' ? 1 : 0) || (withDir(behind, dir) && b.name(behind) === block); };
    // (Direction.getFacingAxis on Y: up when looking up at all)
    let tip = c.pitch < 0 ? 'down' : 'up';
    if (!valid(tip)) { tip = tip === 'up' ? 'down' : 'up'; if (!valid(tip)) return -1; }
    const base = tip === 'up' ? 'down' : 'up', dy = tip === 'up' ? 1 : -1, front = lvl.getState(c.x, c.y + dy, c.z);
    let th: string;
    if (withDir(front, base) && b.name(front) === block) th = c.sneaking && b.get(front, 'thickness') !== 'tip_merge' ? 'tip' : 'tip_merge';
    else if (!withDir(front, tip)) th = 'tip';
    else {
      const ft = b.get(front, 'thickness');
      th = ft !== 'tip' && ft !== 'tip_merge' ? (withDir(lvl.getState(c.x, c.y - dy, c.z), tip) ? 'middle' : 'base') : 'frustum';
    }
    return b.with(b.with(s, 'vertical_direction', tip), 'thickness', th);
  }
  /** ScaffoldingBlock.getDistance at a spot (7: nothing would hold a scaffold there) */
  scaffoldDistance(x: number, y: number, z: number): number { return this.rules.scaffoldDistance(x, y, z, this.reader); }
}
