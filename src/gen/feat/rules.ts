// Block survival rules (BlockState.canSurvive) shared by world generation and gameplay. In 26.4 most of them are tag driven.
import type { Blocks } from '../../shared/blocks';
import { StateInfo, F } from '../../shared/stateinfo';
export interface Reader { get(x: number, y: number, z: number): number; /** raw brightness (max of sky and block light) where real light exists */ light?(x: number, y: number, z: number): number; }
const DX = [0, 0, 0, 0, -1, 1], DY = [-1, 1, 0, 0, 0, 0], DZ = [0, 0, -1, 1, 0, 0];
const DIR: Record<string, number> = { down: 0, up: 1, north: 2, south: 3, west: 4, east: 5 };
const HORIZ = [2, 5, 3, 4], OPP = [1, 0, 3, 2, 5, 4];
type Survive = (s: number, x: number, y: number, z: number, L: Reader, light: number) => boolean;
type MayPlace = (below: number, x: number, y: number, z: number, L: Reader) => boolean;

export class Rules {
  private surv: (Survive | null)[] = []; private may: MayPlace[] = [];
  private tags = new Map<string, Uint8Array>(); private faceCache = new Map<number, number>();
  growDir = new Map<number, number>(); headOf = new Map<number, number>(); bodyOf = new Map<number, number>();
  constructor(public blocks: Blocks, public info: StateInfo, private blockTags: Record<string, string[]>, private fluidTags: Record<string, string[]>) {
    const b = blocks, info_ = info, sb = b.stateBlock;
    const tag = (n: string) => this.tag(n);
    const sturdy = (s: number, dir: number, type = 0) => ((info_.sturdy[s] >> (type * 6 + dir)) & 1) === 1;
    const is = (s: number, name: string) => b.names[sb[s]] === name;
    const fl = info.fluid;
    const veg = tag('supports_vegetation');
    const mayHandlers: Record<string, MayPlace> = {
      VegetationBlock: (s) => veg[s] === 1,
      AzaleaBlock: (s) => tag('supports_azalea')[s] === 1,
      DryVegetationBlock: (s) => tag('supports_dry_vegetation')[s] === 1,
      CactusFlowerBlock: (s) => tag('support_override_cactus_flower')[s] === 1 || sturdy(s, 1, 1),
      LilyPadBlock: (s, x, y, z, L) => (this.fluidIn(fl[s], 'supports_lily_pad') || tag('supports_lily_pad')[s] === 1) && (fl[L.get(x, y + 1, z)] & 3) === 0,
      MangrovePropaguleBlock: (s) => tag('supports_mangrove_propagule')[s] === 1,
      SeaPickleBlock: (s) => this.faceCover(info_.collision[s], 1) > 0 || sturdy(s, 1),
      SeagrassBlock: (s) => sturdy(s, 1) && !tag('cannot_support_seagrass')[s],
      TallSeagrassBlock: (s) => sturdy(s, 1) && !tag('cannot_support_seagrass')[s],
      SmallDripleafBlock: (s, x, y, z, L) => tag('supports_small_dripleaf')[s] === 1 || ((fl[L.get(x, y + 1, z)] & 7) === 5 && veg[s] === 1),
      CropBlock: (s) => tag('supports_crops')[s] === 1, PitcherCropBlock: (s) => tag('supports_crops')[s] === 1,
      StemBlock: (s) => tag('supports_stem_crops')[s] === 1, AttachedStemBlock: (s) => tag('supports_stem_crops')[s] === 1,
      NetherSproutsBlock: (s) => tag('supports_nether_sprouts')[s] === 1, NetherWartBlock: (s) => tag('supports_nether_wart')[s] === 1,
      WitherRoseBlock: (s) => tag('supports_wither_rose')[s] === 1,
    };
    const vegetation: Survive = (s, x, y, z, L) => this.may[sb[s]](L.get(x, y - 1, z), x, y - 1, z, L);
    const doublePlant: Survive = (s, x, y, z, L, light) => {
      if (b.get(s, 'half') !== 'upper') return vegetation(s, x, y, z, L, light);
      const below = L.get(x, y - 1, z); return sb[below] === sb[s] && b.get(below, 'half') === 'lower';
    };
    const facingBack = (dirOfSupportFace: (f: number) => number): Survive => (s, x, y, z, L) => {
      const d = DIR[b.get(s, 'facing')!]; const n = L.get(x - DX[d], y - DY[d], z - DZ[d]); return sturdy(n, dirOfSupportFace(d));
    };
    const growing: Survive = (s, x, y, z, L) => {
      const bi = sb[s], d = this.growDir.get(bi)!, a = L.get(x - DX[d], y - DY[d], z - DZ[d]), ab = sb[a];
      if (this.isKelp.has(bi) && tag('cannot_support_kelp')[a]) return false;
      return ab === this.headOf.get(bi) || ab === this.bodyOf.get(bi) || sturdy(a, d);
    };
    const survHandlers: Record<string, Survive> = {
      VegetationBlock: vegetation,
      DoublePlantBlock: doublePlant,
      SmallDripleafBlock: (s, x, y, z, L, light) => (b.get(s, 'half') === 'upper' ? doublePlant(s, x, y, z, L, light) : this.may[sb[s]](L.get(x, y - 1, z), x, y - 1, z, L)),
      TallSeagrassBlock: (s, x, y, z, L, light) => {
        if (b.get(s, 'half') === 'upper') { const below = L.get(x, y - 1, z); return sb[below] === sb[s] && b.get(below, 'half') === 'lower'; }
        const f0 = fl[L.get(x, y, z)]; return vegetation(s, x, y, z, L, light) && (f0 & 3) === 1 && f0 >> 4 === 8;
      },
      // (26.4: on any block with a sturdy centre on top, whatever the light; MushroomBlock.canSupportCenter)
      MushroomBlock: (s, x, y, z, L) => sturdy(L.get(x, y - 1, z), 1, 1),
      SeaPickleBlock: vegetation,
      LeafLitterBlock: (s, x, y, z, L) => sturdy(L.get(x, y - 1, z), 1),
      MangrovePropaguleBlock: (s, x, y, z, L, light) => (b.get(s, 'hanging') === 'true' ? tag('supports_hanging_mangrove_propagule')[L.get(x, y + 1, z)] === 1 : vegetation(s, x, y, z, L, light)),
      AbstractCrystalClusterBlock: facingBack((d) => d),
      BaseCoralWallFanBlock: facingBack((d) => d),
      ShelfMushroomBlock: facingBack((d) => d),
      WallTorchBlock: facingBack((d) => d), RedstoneWallTorchBlock: facingBack((d) => d),
      LadderBlock: facingBack((d) => d),
      // a piston head stays while its extended base is behind it, or the base is a moving block facing the same way
      PistonHeadBlock: (s, x, y, z, L) => {
        const f = b.get(s, 'facing')!, d = DIR[f], base = L.get(x - DX[d], y - DY[d], z - DZ[d]), bn = b.names[sb[base]];
        if (bn === 'moving_piston') return b.get(base, 'facing') === f;
        return bn === (b.get(s, 'type') === 'normal' ? 'piston' : 'sticky_piston') && b.get(base, 'extended') === 'true' && b.get(base, 'facing') === f;
      },
      SpeleothemBlock: (s, x, y, z, L) => {
        const dir = b.get(s, 'vertical_direction'), up = dir === 'up', n = L.get(x, up ? y - 1 : y + 1, z);
        return sturdy(n, up ? 1 : 0) || (sb[n] === sb[s] && b.get(n, 'vertical_direction') === dir);
      },
      BubbleColumnBlock: (s, x, y, z, L) => { const n = L.get(x, y - 1, z); return sb[n] === sb[s] || tag('enables_bubble_column_push_up')[n] === 1 || tag('enables_bubble_column_drag_down')[n] === 1; },
      // FrogspawnBlock.mayPlaceOn: water (26.4: a source of it, supportsFrogSpawn) or a block that holds spawn under it, and no
      // fluid where it is
      FrogspawnBlock: (s, x, y, z, L) => { const below = L.get(x, y - 1, z); return (((fl[below] & 4) !== 0 && this.fluidIn(fl[below], 'supports_frogspawn')) || tag('supports_frogspawn')[below] === 1) && (fl[L.get(x, y, z)] & 3) === 0; },
      BambooSaplingBlock: (s, x, y, z, L) => tag('supports_bamboo')[L.get(x, y - 1, z)] === 1,
      BambooStalkBlock: (s, x, y, z, L) => tag('supports_bamboo')[L.get(x, y - 1, z)] === 1,
      BaseCoralPlantTypeBlock: (s, x, y, z, L) => sturdy(L.get(x, y - 1, z), 1),
      BaseTorchBlock: (s, x, y, z, L) => sturdy(L.get(x, y - 1, z), 1, 1),
      CandleBlock: (s, x, y, z, L) => sturdy(L.get(x, y - 1, z), 1, 1),
      BaseRailBlock: (s, x, y, z, L) => sturdy(L.get(x, y - 1, z), 1, 2),
      // fire stands on a sturdy top or next to something that burns; soul fire only on its own ground
      FireBlock: (s, x, y, z, L) => sturdy(L.get(x, y - 1, z), 1) || this.validFireLocation(x, y, z, L),
      SoulFireBlock: (s, x, y, z, L) => tag('soul_fire_base_blocks')[L.get(x, y - 1, z)] === 1,
      BasePressurePlateBlock: (s, x, y, z, L) => { const n = L.get(x, y - 1, z); return sturdy(n, 1, 2) || sturdy(n, 1, 1); },
      DiodeBlock: (s, x, y, z, L) => sturdy(L.get(x, y - 1, z), 1, 2),
      RedstoneWireBlock: (s, x, y, z, L) => { const n = L.get(x, y - 1, z); return sturdy(n, 1) || is(n, 'hopper'); },
      DoorBlock: (s, x, y, z, L) => { const n = L.get(x, y - 1, z); return b.get(s, 'half') === 'lower' ? sturdy(n, 1) : sb[n] === sb[s]; },
      BigDripleafBlock: (s, x, y, z, L) => { const n = L.get(x, y - 1, z); return sb[n] === sb[s] || is(n, 'big_dripleaf_stem') || tag('supports_big_dripleaf')[n] === 1; },
      BigDripleafStemBlock: (s, x, y, z, L) => { const n = L.get(x, y - 1, z), a = L.get(x, y + 1, z); return (sb[n] === sb[s] || tag('supports_big_dripleaf')[n] === 1) && (sb[a] === sb[s] || is(a, 'big_dripleaf')); },
      // ChorusPlantBlock.canSurvive: on the plant or what supports it, or beside a plant that stands on one (and then free above or below)
      ChorusPlantBlock: (s, x, y, z, L) => {
        const below = L.get(x, y - 1, z), sup = tag('supports_chorus_plant');
        const capped = !(info_.flags[L.get(x, y + 1, z)] & F.AIR) && !(info_.flags[below] & F.AIR);
        for (const d of HORIZ) {
          const n = L.get(x + DX[d], y, z + DZ[d]);
          if (sb[n] !== sb[s]) continue;
          if (capped) return false;
          const nb = L.get(x + DX[d], y - 1, z + DZ[d]);
          if (sb[nb] === sb[s] || sup[nb]) return true;
        }
        return sb[below] === sb[s] || sup[below] === 1;
      },
      // ChorusFlowerBlock.canSurvive: on the plant or what supports a flower, or out in the air beside exactly one plant
      ChorusFlowerBlock: (s, x, y, z, L) => {
        const below = L.get(x, y - 1, z), plant = b.has('chorus_plant') ? b.block('chorus_plant') : -1;
        if (sb[below] === plant || tag('supports_chorus_flower')[below]) return true;
        if (!(info_.flags[below] & F.AIR)) return false;
        let one = false;
        for (const d of HORIZ) {
          const n = L.get(x + DX[d], y, z + DZ[d]);
          if (sb[n] === plant) { if (one) return false; one = true; }
          else if (!(info_.flags[n] & F.AIR)) return false;
        }
        return one;
      },
      CactusBlock: (s, x, y, z, L) => {
        for (const d of HORIZ) { const n = L.get(x + DX[d], y, z + DZ[d]); if ((info_.flags[n] & F.SOLID) || (fl[n] & 3) === 2) return false; }
        const below = L.get(x, y - 1, z);
        return (sb[below] === sb[s] || tag('supports_cactus')[below] === 1) && !(info_.flags[L.get(x, y + 1, z)] & F.LIQUID);
      },
      CarpetBlock: (s, x, y, z, L) => !(info_.flags[L.get(x, y - 1, z)] & F.AIR),
      MossyCarpetBlock: (s, x, y, z, L) => { const n = L.get(x, y - 1, z); return b.get(s, 'bottom') === 'true' ? !(info_.flags[n] & F.AIR) : sb[n] === sb[s] && b.get(n, 'bottom') === 'true'; },
      CocoaBlock: (s, x, y, z, L) => { const d = DIR[b.get(s, 'facing')!]; return tag('supports_cocoa')[L.get(x + DX[d], y + DY[d], z + DZ[d])] === 1; },
      GrowingPlantBlock: growing,
      HangingMossBlock: (s, x, y, z, L) => { const a = L.get(x, y + 1, z); return this.multifaceAttach(a, 1) || sb[a] === sb[s]; },
      HangingRootsBlock: (s, x, y, z, L) => sturdy(L.get(x, y + 1, z), 0),
      SporeBlossomBlock: (s, x, y, z, L) => sturdy(L.get(x, y + 1, z), 0, 1) && (fl[L.get(x, y, z)] & 3) !== 1,
      MultifaceBlock: (s, x, y, z, L) => {
        let any = false;
        for (let d = 0; d < 6; d++) if (b.get(s, DIRNAME[d]) === 'true') { if (!this.multifaceAttach(L.get(x + DX[d], y + DY[d], z + DZ[d]), d)) return false; any = true; }
        return any;
      },
      SnowLayerBlock: (s, x, y, z, L) => {
        const below = L.get(x, y - 1, z);
        if (tag('cannot_support_snow_layer')[below]) return false;
        return tag('support_override_snow_layer')[below] === 1 || this.faceCover(info_.collision[below], 1) === 2 || (sb[below] === sb[s] && b.get(below, 'layers') === '8');
      },
      SugarCaneBlock: (s, x, y, z, L) => {
        const below = L.get(x, y - 1, z);
        if (sb[below] === sb[s]) return true;
        if (tag('supports_sugar_cane')[below]) for (const d of HORIZ) { const n = L.get(x + DX[d], y - 1, z + DZ[d]); if (this.fluidIn(fl[n], 'supports_sugar_cane_adjacently') || tag('supports_sugar_cane_adjacently')[n]) return true; }
        return false;
      },
      StandingSignBlock: (s, x, y, z, L) => (info_.flags[L.get(x, y - 1, z)] & F.SOLID) !== 0,
      BannerBlock: (s, x, y, z, L) => (info_.flags[L.get(x, y - 1, z)] & F.SOLID) !== 0,
      CandleCakeBlock: (s, x, y, z, L) => (info_.flags[L.get(x, y - 1, z)] & F.SOLID) !== 0,
      // signs and banners on a wall need a solid block behind them
      WallSignBlock: (s, x, y, z, L) => { const d = DIR[b.get(s, 'facing')!]; return (info_.flags[L.get(x - DX[d], y, z - DZ[d])] & F.SOLID) !== 0; },
      WallBannerBlock: (s, x, y, z, L) => { const d = DIR[b.get(s, 'facing')!]; return (info_.flags[L.get(x - DX[d], y, z - DZ[d])] & F.SOLID) !== 0; },
      CeilingHangingSignBlock: (s, x, y, z, L) => sturdy(L.get(x, y + 1, z), 0, 1),
      // LanternBlock: Block.canSupportCenter above (hanging) or below
      LanternBlock: (s, x, y, z, L) => (b.get(s, 'hanging') === 'true' ? sturdy(L.get(x, y + 1, z), 0, 1) : sturdy(L.get(x, y - 1, z), 1, 1)),
      // GrindstoneBlock overrides the attachment check of its superclass
      GrindstoneBlock: () => true,
      // FaceAttachedHorizontalDirectionalBlock.canAttach: buttons and levers need a sturdy face behind them
      FaceAttachedHorizontalDirectionalBlock: (s, x, y, z, L) => {
        const face = b.get(s, 'face');
        if (face === 'floor') return sturdy(L.get(x, y - 1, z), 1);
        if (face === 'ceiling') return sturdy(L.get(x, y + 1, z), 0);
        const d = DIR[b.get(s, 'facing')!]; return sturdy(L.get(x - DX[d], y, z - DZ[d]), d);
      },
      TripWireHookBlock: (s, x, y, z, L) => { const d = DIR[b.get(s, 'facing')!]; return d >= 2 && sturdy(L.get(x - DX[d], y, z - DZ[d]), d); },
      BellBlock: (s, x, y, z, L) => {
        const at = b.get(s, 'attachment');
        if (at === 'ceiling') return sturdy(L.get(x, y + 1, z), 0, 1);
        if (at === 'floor') return sturdy(L.get(x, y - 1, z), 1);
        // wall attachments hang from the block the bell faces
        const d = DIR[b.get(s, 'facing')!]; return sturdy(L.get(x + DX[d], y, z + DZ[d]), OPP[d]);
      },
      ScaffoldingBlock: (s, x, y, z, L) => this.scaffoldDistance(x, y, z, L) < 7,
      CakeBlock: (s, x, y, z, L) => (info_.flags[L.get(x, y - 1, z)] & F.SOLID) !== 0,
      FarmlandBlock: (s, x, y, z, L) => { const a = L.get(x, y + 1, z); return (info_.flags[a] & F.SOLID) === 0 || info_.isA(b.names[sb[a]], 'FenceGateBlock'); },
      PathBlock: (s, x, y, z, L) => { const a = L.get(x, y + 1, z); return (info_.flags[a] & F.SOLID) === 0 || info_.isA(b.names[sb[a]], 'FenceGateBlock'); },
    };
    const DIRNAME = ['down', 'up', 'north', 'south', 'west', 'east'];
    for (let i = 0; i < b.names.length; i++) {
      const cls = info.blockData.get(b.names[i])?.cls ?? [];
      let sv: Survive | null = null, mp: MayPlace = mayHandlers.VegetationBlock;
      for (const c of cls) if (survHandlers[c]) { sv = survHandlers[c]; break; }
      for (const c of cls) if (mayHandlers[c]) { mp = mayHandlers[c]; break; }
      // NetherRootsBlock and NetherFungusBlock: each stands on the blocks of its own tag (supports_warped_roots, ...)
      if (cls[0] === 'NetherRootsBlock' || cls[0] === 'NetherFungusBlock') { const own = tag('supports_' + b.names[i]); mp = (s) => own[s] === 1; }
      this.surv.push(sv); this.may.push(mp);
    }
    const pair = (head: string, body: string, dir: number) => {
      if (!b.has(head) || !b.has(body)) return;
      const h = b.block(head), bd = b.block(body);
      for (const k of [h, bd]) { this.growDir.set(k, dir); this.headOf.set(k, h); this.bodyOf.set(k, bd); }
    };
    pair('kelp', 'kelp_plant', 1); pair('cave_vines', 'cave_vines_plant', 0); pair('weeping_vines', 'weeping_vines_plant', 0); pair('twisting_vines', 'twisting_vines_plant', 1);
    if (b.has('kelp')) { this.isKelp.add(b.block('kelp')); this.isKelp.add(b.block('kelp_plant')); }
  }
  private isKelp = new Set<number>();
  /** GrowingPlantBlock.scheduleFluidTicks (kelp only) */
  isKelpBlock(block: number): boolean { return this.isKelp.has(block); }
  tag(name: string): Uint8Array {
    let t = this.tags.get(name);
    if (!t) { t = this.blocks.stateSet(this.blockTags['minecraft:' + name] ?? []); this.tags.set(name, t); }
    return t;
  }
  /** FluidState.is(tag) for an encoded fluid value */
  fluidIn(fl: number, tagName: string): boolean {
    if ((fl & 3) === 0) return false;
    return (this.fluidTags['minecraft:' + tagName] ?? []).includes(fluidId(fl));
  }
  /** coverage of one face of a shape: 0 none, 1 partial, 2 full (VoxelShape.getFaceShape) */
  faceCover(shape: number, dir: number): number {
    if (shape === 0) return 0;
    if (shape === 1) return 2;
    const key = shape * 8 + dir; let r = this.faceCache.get(key);
    if (r !== undefined) return r;
    const B = this.info.shapes[shape], a = dir >> 1 === 0 ? 1 : dir >> 1 === 1 ? 2 : 0, u = a === 0 ? 1 : 0, v = a === 2 ? 1 : 2, pos = (dir & 1) === 1;
    const boxes: number[] = [];
    for (let i = 0; i < B.length; i += 6) if (pos ? B[i + 3 + a] >= 1 - 1e-6 : B[i + a] <= 1e-6) boxes.push(i);
    if (!boxes.length) r = 0;
    else {
      const us = new Set<number>([0, 1]), vs = new Set<number>([0, 1]);
      for (const i of boxes) { us.add(B[i + u]); us.add(B[i + 3 + u]); vs.add(B[i + v]); vs.add(B[i + 3 + v]); }
      const ul = [...us].sort((p, q) => p - q), vl = [...vs].sort((p, q) => p - q);
      r = 2;
      outer: for (let i = 0; i + 1 < ul.length; i++) for (let k = 0; k + 1 < vl.length; k++) {
        const cu = (ul[i] + ul[i + 1]) / 2, cv = (vl[k] + vl[k + 1]) / 2; let inside = false;
        for (const q of boxes) if (cu > B[q + u] && cu < B[q + 3 + u] && cv > B[q + v] && cv < B[q + 3 + v]) { inside = true; break; }
        if (!inside) { r = 1; break outer; }
      }
    }
    this.faceCache.set(key, r);
    return r;
  }
  /**
   * ScaffoldingBlock.getDistance: 0 over a sturdy top, else the distance of the scaffold below, or one more than the nearest
   * scaffold beside it (7: nothing holds it)
   */
  scaffoldDistance(x: number, y: number, z: number, L: Reader): number {
    const b = this.blocks, below = L.get(x, y - 1, z), isScaffold = (n: number) => b.names[b.stateBlock[n]] === 'scaffolding';
    let dist = 7;
    if (isScaffold(below)) dist = +b.get(below, 'distance')!;
    else if (((this.info.sturdy[below] >> 1) & 1) === 1) return 0;
    for (const [dx, dz] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
      const n = L.get(x + dx, y, z + dz);
      if (isScaffold(n)) { dist = Math.min(dist, +b.get(n, 'distance')! + 1); if (dist === 1) break; }
    }
    return dist;
  }
  /** MultifaceBlock.canAttachTo: the neighbour in direction dir offers a full face towards us */
  multifaceAttach(neighbor: number, dir: number): boolean {
    return ((this.info.sturdy[neighbor] >> OPP[dir]) & 1) === 1 || this.faceCover(this.info.collision[neighbor], OPP[dir]) === 2;
  }
  hasRule(s: number): boolean { return this.surv[this.blocks.stateBlock[s]] !== null; }
  /** raw brightness for the rules that ask while nothing is lit (none since 26.4: mushrooms no longer care) */
  genLight = 0;
  // ---------------- fire (FireBlock.igniteOdds and burnOdds, from the game's own table)
  private fireOdds: [Uint8Array, Uint8Array] | null = null;
  private odds(): [Uint8Array, Uint8Array] {
    if (this.fireOdds) return this.fireOdds;
    const b = this.blocks, n = this.info.count, ig = new Uint8Array(n), bu = new Uint8Array(n);
    for (let s = 0; s < n; s++) {
      const f = this.info.extras[b.name(s)]?.fire as number[] | undefined;
      // (a waterlogged block neither catches fire nor burns)
      if (f && b.get(s, 'waterlogged') !== 'true') { ig[s] = f[0]; bu[s] = f[1]; }
    }
    return (this.fireOdds = [ig, bu]);
  }
  igniteOdds(s: number): number { return this.odds()[0][s]; }
  burnOdds(s: number): number { return this.odds()[1][s]; }
  /** FireBlock.canBurn */
  canBurn(s: number): boolean { return this.odds()[0][s] > 0; }
  /** FireBlock.isValidFireLocation: something that burns on any side */
  validFireLocation(x: number, y: number, z: number, L: Reader): boolean {
    return this.canBurn(L.get(x, y - 1, z)) || this.canBurn(L.get(x, y + 1, z)) || this.canBurn(L.get(x, y, z - 1)) || this.canBurn(L.get(x, y, z + 1)) || this.canBurn(L.get(x - 1, y, z)) || this.canBurn(L.get(x + 1, y, z));
  }
  /**
   * BaseFireBlock.getState: the fire that belongs at a position. Soul fire on soul sand and soul soil; else fire, which
   * clings to the burnable blocks around it when it has no ground to stand on.
   */
  fireStateAt(x: number, y: number, z: number, L: Reader): number {
    const b = this.blocks, below = L.get(x, y - 1, z);
    if (this.tag('soul_fire_base_blocks')[below]) return b.id('soul_fire');
    let s = b.id('fire');
    if (!this.canBurn(below) && ((this.info.sturdy[below] >> 1) & 1) === 0) {
      s = b.with(s, 'up', String(this.canBurn(L.get(x, y + 1, z)))); s = b.with(s, 'north', String(this.canBurn(L.get(x, y, z - 1)))); s = b.with(s, 'south', String(this.canBurn(L.get(x, y, z + 1))));
      s = b.with(s, 'west', String(this.canBurn(L.get(x - 1, y, z)))); s = b.with(s, 'east', String(this.canBurn(L.get(x + 1, y, z))));
    }
    return s;
  }
  canSurvive(s: number, x: number, y: number, z: number, L: Reader, light?: number): boolean {
    const fn = this.surv[this.blocks.stateBlock[s]];
    if (!fn) return true;
    return fn(s, x, y, z, L, light ?? (L.light ? L.light(x, y, z) : this.genLight));
  }
}

/** the fluid of an encoded fluid value (StateInfo.fluid): water, lava or empty (26.4 has no flowing fluids of their own) */
export const fluidId = (v: number): string => ((v & 3) === 0 ? 'minecraft:empty' : (v & 3) === 1 ? 'minecraft:water' : 'minecraft:lava');
/** a property of the fluid state: `source` (true or false) and `level` (1 to 8; 8 for a source) */
export function fluidProp(v: number, prop: string): string | undefined {
  if ((v & 3) === 0) return undefined;
  if (prop === 'source') return v & 4 ? 'true' : 'false';
  if (prop === 'level') return String(v >> 4);
  return undefined;
}
/** StatePropertiesPredicate against a set of property values (an exact value, or a range of min and max) */
export function propsMatch(want: Record<string, any> | undefined, get: (k: string) => string | undefined): boolean {
  if (!want) return true;
  for (const k in want) {
    const w = want[k], have = get(k);
    if (have === undefined) return false;
    if (typeof w === 'object' && w !== null) {
      const num = (v: string) => (/^-?\d+$/.test(v) ? +v : v === 'true' ? 1 : v === 'false' ? 0 : v);
      if (w.min !== undefined && num(have) < num(String(w.min))) return false;
      if (w.max !== undefined && num(have) > num(String(w.max))) return false;
    } else if (String(w) !== have) return false;
  }
  return true;
}
