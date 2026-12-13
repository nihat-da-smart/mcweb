// BlockState.updateShape for the game's block classes, shared by world generation (tree and template edges, chunk post-processing)
// and gameplay (neighbour updates after a block changes). Every handler mirrors the method of the class it is named after;
// sup() continues with the superclass, exactly like super.updateShape().
import type { Blocks } from '../../shared/blocks';
import { type StateInfo, F } from '../../shared/stateinfo';
import type { RandomSource } from '../random';
import type { Rules, Reader } from './rules';
import { PortalShapes } from '../../sim/portalshape';

/** scheduled ticks requested by shape updates (ScheduledTickAccess) */
export interface TickSink {
  /** a tick for `block`; without it, for the block that is at the position now */
  blockTick(x: number, y: number, z: number, delay: number, block?: number): void;
  /** a tick for the fluid of `state` (water for waterlogged blocks); without it, of the block at the position */
  fluidTick(x: number, y: number, z: number, delay: number, state?: number): void;
  hasBlockTick?(x: number, y: number, z: number, block?: number): boolean;
}
export interface Writer extends Reader { set(x: number, y: number, z: number, s: number): boolean; }
interface Ctx { s: number; x: number; y: number; z: number; d: number; ns: number; R: Reader; T: TickSink | null; r: RandomSource | null; }
type Handler = (c: Ctx, sup: () => number) => number;

const DOWN = 0, UP = 1, AIR = 0;
const DX = [0, 0, 0, 0, -1, 1], DY = [-1, 1, 0, 0, 0, 0], DZ = [0, 0, -1, 1, 0, 0], OPP = [1, 0, 3, 2, 5, 4];
const DIRN = ['down', 'up', 'north', 'south', 'west', 'east'];
const DIR: Record<string, number> = { down: 0, up: 1, north: 2, south: 3, west: 4, east: 5 };
const HORIZONTAL = [2, 5, 3, 4];
/** Direction.getClockWise for horizontal directions */
const CLOCKWISE = [0, 1, 5, 4, 2, 3];
/** BlockBehaviour.UPDATE_SHAPE_ORDER */
export const UPDATE_SHAPE_ORDER = [4, 5, 2, 3, 0, 1];
const WATER_DELAY = 5, LAVA_DELAY = 30;
/** the block classes whose block entity is a Container (the hopper's and the jukebox's Container) */
const CONTAINER_CLASSES = ['ShulkerBoxBlock', 'BrewingStandBlock', 'ChestBlock', 'BarrelBlock', 'AbstractFurnaceBlock', 'DispenserBlock', 'HopperBlock', 'JukeboxBlock', 'ChiseledBookShelfBlock', 'DecoratedPotBlock', 'ShelfBlock', 'CrafterBlock'];
/**
 * JukeboxBlockEntity.isInPlaylistMode (26.4): a block of jukebox_containers with a container above the jukebox, a chest only
 * when it is single
 */
export function inPlaylistMode(blocks: Blocks, info: StateInfo, tag: (n: string) => Uint8Array, get: (x: number, y: number, z: number) => number, x: number, y: number, z: number): boolean {
  const above = get(x, y + 1, z), name = blocks.name(above);
  if (!tag('jukebox_containers')[above] || !(info.flags[above] & F.BLOCK_ENTITY) || !CONTAINER_CLASSES.some((c) => info.isA(name, c))) return false;
  return !info.isA(name, 'ChestBlock') || (blocks.get(above, 'type') ?? 'single') === 'single';
}

export class ShapeUpdater {
  private handlers: Handler[][] = [];
  private ctxPool: Ctx[] = [];
  /** nether portal frames, and the lowest y of the dimension they are in (PortalShape.calculateBottomLeft stops there) */
  portals: PortalShapes; minY = -64;
  /** LavaFluid.getTickDelay of the dimension (10 where lava is fast) */
  lavaDelay = LAVA_DELAY;
  constructor(public blocks: Blocks, public info: StateInfo, public rules: Rules) {
    const b = blocks, sb = b.stateBlock, fl = info.fluid, rules_ = rules;
    const portals = (this.portals = new PortalShapes(blocks, info, (n) => rules.tag(n)));
    const tag = (n: string) => rules_.tag(n);
    const get = (s: number, p: string) => b.get(s, p);
    const on = (s: number, p: string) => b.get(s, p) === 'true';
    const surv = (c: Ctx) => rules_.canSurvive(c.s, c.x, c.y, c.z, c.R);
    const wl = (c: Ctx) => { if (c.T && on(c.s, 'waterlogged')) c.T.fluidTick(c.x, c.y, c.z, WATER_DELAY, c.s); };
    const sturdy = (s: number, dir: number, type = 0) => ((info.sturdy[s] >> (type * 6 + dir)) & 1) === 1;
    const isA = (s: number, cls: string) => info.isA(b.names[sb[s]], cls);
    const has = (n: string) => b.has(n);
    const blk = (n: string) => (has(n) ? b.block(n) : -1);
    const bamboo = blk('bamboo'), stem = blk('big_dripleaf_stem'), bubble = blk('bubble_column'), hay = blk('hay_block');
    const facing = (s: number) => DIR[get(s, 'facing')!];
    const waterlogOnly: Handler = (c, sup) => { wl(c); return sup(); };
    const downOrAir: Handler = (c, sup) => (c.d === DOWN && !surv(c) ? AIR : sup());
    const backOrAir: Handler = (c, sup) => (OPP[c.d] === facing(c.s) && !surv(c) ? AIR : sup());
    const tickIfDead: Handler = (c, sup) => { if (c.T && !surv(c)) c.T.blockTick(c.x, c.y, c.z, 1, sb[c.s]); return sup(); };
    const scanForWater = (c: Ctx) => {
      if (on(c.s, 'waterlogged')) return true;
      for (let d = 0; d < 6; d++) if ((fl[c.R.get(c.x + DX[d], c.y + DY[d], c.z + DZ[d])] & 3) === 1) return true;
      return false;
    };
    const dieTick = (c: Ctx) => { if (c.T && !scanForWater(c)) c.T.blockTick(c.x, c.y, c.z, 60 + (c.r ? c.r.nextIntB(40) : 0), sb[c.s]); };
    const isException = (s: number) => {
      const n = b.names[sb[s]];
      return isA(s, 'LeavesBlock') || n === 'barrier' || n === 'carved_pumpkin' || n === 'jack_o_lantern' || n === 'melon' || n === 'pumpkin' || tag('shulker_boxes')[s] === 1;
    };
    const bubbleCanOccupy = (s: number) => sb[s] === bubble || (isA(s, 'LiquidBlock') && rules_.fluidIn(fl[s], 'bubble_column_can_occupy') && (fl[s] & 4) !== 0 && fl[s] >> 4 >= 8);
    const copperChest = new Uint8Array(b.names.length);
    const H: Record<string, Handler> = {
      // ---------------- plants
      VegetationBlock: (c, sup) => (!surv(c) ? AIR : sup()),
      DoublePlantBlock: (c, sup) => {
        const half = get(c.s, 'half');
        if (c.d >= 2 || (half === 'lower') !== (c.d === UP) || (sb[c.ns] === sb[c.s] && get(c.ns, 'half') !== half)) return half === 'lower' && c.d === DOWN && !surv(c) ? AIR : sup();
        return AIR;
      },
      SmallDripleafBlock: waterlogOnly,
      PitcherCropBlock: (c, sup) => (+get(c.s, 'age')! >= 3 ? sup() : surv(c) ? c.s : AIR),
      SeagrassBlock: (c, sup) => { const r = sup(); if (r !== AIR && c.T) c.T.fluidTick(c.x, c.y, c.z, WATER_DELAY, c.s); return r; },
      SeaPickleBlock: (c, sup) => { if (!surv(c)) return AIR; wl(c); return sup(); },
      MangrovePropaguleBlock: (c, sup) => { wl(c); return c.d === UP && !surv(c) ? AIR : sup(); },
      BambooSaplingBlock: (c, sup) => (!surv(c) ? AIR : c.d === UP && sb[c.ns] === bamboo ? b.id('bamboo') : sup()),
      BambooStalkBlock: (c, sup) => {
        if (c.T && !surv(c)) c.T.blockTick(c.x, c.y, c.z, 1, sb[c.s]);
        return c.d === UP && sb[c.ns] === bamboo && +get(c.ns, 'age')! > +get(c.s, 'age')! ? b.with(c.s, 'age', get(c.s, 'age') === '0' ? '1' : '0') : sup();
      },
      FrogspawnBlock: (c, sup) => (!surv(c) ? AIR : sup()),
      SugarCaneBlock: tickIfDead,
      CactusBlock: tickIfDead,
      CocoaBlock: (c, sup) => (c.d === facing(c.s) && !surv(c) ? AIR : sup()),
      HangingRootsBlock: (c, sup) => { if (c.d === UP && !surv(c)) return AIR; wl(c); return sup(); },
      SporeBlossomBlock: (c, sup) => (c.d === UP && !surv(c) ? AIR : sup()),
      HangingMossBlock: (c) => {
        if (c.T && !surv(c)) c.T.blockTick(c.x, c.y, c.z, 1, sb[c.s]);
        return b.with(c.s, 'tip', String(sb[c.R.get(c.x, c.y - 1, c.z)] !== sb[c.s]));
      },
      BigDripleafBlock: (c, sup) => {
        if (c.d === DOWN && !surv(c)) return AIR;
        wl(c);
        return c.d === UP && sb[c.ns] === sb[c.s] && stem >= 0 ? b.withPropertiesOf(b.id('big_dripleaf_stem'), c.s) : sup();
      },
      BigDripleafStemBlock: (c, sup) => { if (c.T && c.d < 2 && !surv(c)) c.T.blockTick(c.x, c.y, c.z, 1, sb[c.s]); wl(c); return sup(); },
      GrowingPlantBodyBlock: (c, sup) => {
        const bi = sb[c.s], g = rules_.growDir.get(bi), head = rules_.headOf.get(bi);
        if (g === undefined || head === undefined) return sup();
        if (c.T && c.d === OPP[g] && !surv(c)) c.T.blockTick(c.x, c.y, c.z, 1, sb[c.s]);
        if (c.d === g && sb[c.ns] !== bi && sb[c.ns] !== head) {
          let h = b.with(b.id(b.names[head]), 'age', String(c.r ? c.r.nextIntB(25) : 0));
          if (b.hasProp(h, 'berries') && b.hasProp(c.s, 'berries')) h = b.with(h, 'berries', get(c.s, 'berries')!);
          return h;
        }
        if (c.T && rules_.isKelpBlock(bi)) c.T.fluidTick(c.x, c.y, c.z, WATER_DELAY, c.s);
        return sup();
      },
      GrowingPlantHeadBlock: (c, sup) => {
        const bi = sb[c.s], g = rules_.growDir.get(bi), body = rules_.bodyOf.get(bi);
        if (g === undefined || body === undefined) return sup();
        const toBody = () => { let s = b.id(b.names[body]); if (b.hasProp(s, 'berries') && b.hasProp(c.s, 'berries')) s = b.with(s, 'berries', get(c.s, 'berries')!); return s; };
        if (c.d === OPP[g]) {
          if (!surv(c)) { if (c.T) c.T.blockTick(c.x, c.y, c.z, 1, sb[c.s]); }
          else { const n = sb[c.R.get(c.x + DX[g], c.y + DY[g], c.z + DZ[g])]; if (n === bi || n === body) return toBody(); }
        }
        if (c.d !== g || (sb[c.ns] !== bi && sb[c.ns] !== body)) { if (c.T && rules_.isKelpBlock(bi)) c.T.fluidTick(c.x, c.y, c.z, WATER_DELAY, c.s); return sup(); }
        return toBody();
      },
      LeavesBlock: (c) => {
        wl(c);
        // LeavesBlock.getDistanceAt (only leaves have that distance: scaffolding's is another property)
        const dist = (tag('prevents_nearby_leaf_decay')[c.ns] ? 0 : isA(c.ns, 'LeavesBlock') ? +get(c.ns, 'distance')! : 7) + 1;
        // (26.4: a tick only when the distance it has is not what the neighbour says)
        if (c.T && +get(c.s, 'distance')! !== dist) c.T.blockTick(c.x, c.y, c.z, 1, sb[c.s]);
        return c.s;
      },
      MangroveRootsBlock: waterlogOnly,
      VineBlock: (c, sup) => {
        if (c.d === DOWN) return sup();
        const u = this.vineState(c.s, c.x, c.y, c.z, c.R);
        for (let d = 1; d < 6; d++) if (on(u, DIRN[d])) return u;
        return AIR;
      },
      MultifaceBlock: (c) => {
        wl(c);
        let any = false; for (let d = 0; d < 6; d++) if (on(c.s, DIRN[d])) { any = true; break; }
        if (!any) return AIR;
        if (!on(c.s, DIRN[c.d]) || rules_.multifaceAttach(c.ns, c.d)) return c.s;
        const n = b.with(c.s, DIRN[c.d], 'false');
        for (let d = 0; d < 6; d++) if (on(n, DIRN[d])) return n;
        return AIR;
      },
      // ChorusPlantBlock.updateShape: joined toward the plant, flowers and (below) what supports it; a tick to fall when it cannot stay
      ChorusPlantBlock: (c, sup) => {
        if (!surv(c)) { if (c.T) c.T.blockTick(c.x, c.y, c.z, 1, sb[c.s]); return sup(); }
        const flower = blk('chorus_flower'), j = sb[c.ns] === sb[c.s] || sb[c.ns] === flower || (c.d === DOWN && tag('supports_chorus_plant')[c.ns] === 1);
        return b.with(c.s, DIRN[c.d], String(j));
      },
      ChorusFlowerBlock: (c, sup) => { if (c.d !== UP && c.T && !surv(c)) c.T.blockTick(c.x, c.y, c.z, 1, sb[c.s]); return sup(); },
      MossyCarpetBlock: (c) => {
        if (!surv(c)) return AIR;
        const u = this.mossyCarpetState(c.s, c.x, c.y, c.z, c.R, false);
        if (on(u, 'bottom')) return u;
        for (const d of HORIZONTAL) if (get(u, DIRN[d]) !== 'none') return u;
        return AIR;
      },
      CarpetBlock: (c, sup) => (!surv(c) ? AIR : sup()),
      SnowLayerBlock: (c, sup) => (!surv(c) ? AIR : sup()),
      SnowyBlock: (c, sup) => (c.d === UP ? b.with(c.s, 'snowy', String(tag('snow')[c.ns] === 1)) : sup()),
      HugeMushroomBlock: (c, sup) => (sb[c.ns] === sb[c.s] ? b.with(c.s, DIRN[c.d], 'false') : sup()),
      ShelfMushroomBlock: (c, sup) => (c.d === OPP[facing(c.s)] && !surv(c) ? AIR : sup()),
      AbstractCrystalClusterBlock: (c, sup) => { wl(c); return c.d === OPP[facing(c.s)] && !surv(c) ? AIR : sup(); },
      // ---------------- corals
      CoralBlock: (c, sup) => {
        let water = false; for (let d = 0; d < 6; d++) if ((fl[c.R.get(c.x + DX[d], c.y + DY[d], c.z + DZ[d])] & 3) === 1) { water = true; break; }
        if (c.T && !water) c.T.blockTick(c.x, c.y, c.z, 60 + (c.r ? c.r.nextIntB(40) : 0), sb[c.s]);
        return sup();
      },
      BaseCoralPlantTypeBlock: (c, sup) => { wl(c); return c.d === DOWN && !surv(c) ? AIR : sup(); },
      CoralPlantBlock: (c, sup) => { if (c.d === DOWN && !surv(c)) return AIR; dieTick(c); wl(c); return sup(); },
      CoralFanBlock: (c, sup) => { if (c.d === DOWN && !surv(c)) return AIR; dieTick(c); wl(c); return sup(); },
      BaseCoralWallFanBlock: (c) => { wl(c); return OPP[c.d] === facing(c.s) && !surv(c) ? AIR : c.s; },
      CoralWallFanBlock: (c, sup) => { if (OPP[c.d] === facing(c.s) && !surv(c)) return AIR; wl(c); dieTick(c); return sup(); },
      // ---------------- fluids and falling blocks
      LiquidBlock: (c, sup) => {
        const f0 = fl[c.s], f1 = fl[c.ns];
        if (c.T) {
          if ((f0 & 4) !== 0 || ((f1 & 3) !== 0 && (f1 & 4) !== 0)) c.T.fluidTick(c.x, c.y, c.z, (f0 & 3) === 2 ? this.lavaDelay : WATER_DELAY, c.s);
          if (c.d === DOWN && rules_.fluidIn(f0, 'bubble_column_can_occupy') && (f0 & 4) !== 0 && f0 >> 4 >= 8 && (tag('enables_bubble_column_drag_down')[c.ns] || tag('enables_bubble_column_push_up')[c.ns])) c.T.blockTick(c.x, c.y, c.z, 20, sb[c.s]);
        }
        return sup();
      },
      BubbleColumnBlock: (c, sup) => {
        if (c.T) {
          c.T.fluidTick(c.x, c.y, c.z, WATER_DELAY, c.s);
          if (!surv(c) || c.d === DOWN || (c.d === UP && sb[c.ns] !== sb[c.s] && bubbleCanOccupy(c.ns))) c.T.blockTick(c.x, c.y, c.z, 5, sb[c.s]);
        }
        return sup();
      },
      FallingBlock: (c, sup) => { if (c.T) c.T.blockTick(c.x, c.y, c.z, 2, sb[c.s]); return sup(); },
      ConcretePowderBlock: (c, sup) => {
        for (let d = 0; d < 6; d++) {
          if (d === DOWN && (fl[c.R.get(c.x, c.y, c.z)] & 3) !== 1) continue;
          const n = c.R.get(c.x + DX[d], c.y + DY[d], c.z + DZ[d]);
          if ((fl[n] & 3) === 1 && !sturdy(n, OPP[d])) return b.id(b.names[sb[c.s]].replace('_powder', ''));
        }
        return sup();
      },
      BrushableBlock: (c, sup) => { if (c.T) c.T.blockTick(c.x, c.y, c.z, 2, sb[c.s]); return sup(); },
      CreakingHeartBlock: (c, sup) => { if (c.T) c.T.blockTick(c.x, c.y, c.z, 1, sb[c.s]); return sup(); },
      SpeleothemBlock: (c) => {
        wl(c);
        if (c.d >= 2) return c.s;
        const tip = get(c.s, 'vertical_direction') === 'up' ? UP : DOWN;
        if (tip === DOWN && c.T && c.T.hasBlockTick && c.T.hasBlockTick(c.x, c.y, c.z, sb[c.s])) return c.s;
        if (c.d === OPP[tip] && !surv(c)) { if (c.T) c.T.blockTick(c.x, c.y, c.z, tip === DOWN ? 2 : 1, sb[c.s]); return c.s; }
        return b.with(c.s, 'thickness', this.speleothemThickness(c.R, sb[c.s], c.x, c.y, c.z, tip, get(c.s, 'thickness') === 'tip_merge'));
      },
      PotentSulfurBlock: (c) => {
        const above = fl[c.R.get(c.x, c.y + 1, c.z)];
        if ((above & 7) !== 5) return b.with(c.s, 'potent_sulfur_state', 'dry');
        const below = c.R.get(c.x, c.y - 1, c.z), bf = fl[below], srcIfFluid = (bf & 3) === 0 || (bf & 4) !== 0;
        if (tag('causes_continuous_geyser_eruptions')[below] && srcIfFluid) return b.with(c.s, 'potent_sulfur_state', 'continuous');
        if (tag('causes_periodic_geyser_eruptions')[below] && srcIfFluid) return get(c.s, 'potent_sulfur_state') === 'erupting' ? c.s : b.with(c.s, 'potent_sulfur_state', 'dormant');
        return b.with(c.s, 'potent_sulfur_state', 'wet');
      },
      // ---------------- fire: gone without footing or fuel; else it clings anew to what burns around it, at its age
      FireBlock: (c) => { if (!surv(c)) return AIR; const st = rules_.fireStateAt(c.x, c.y, c.z, c.R); return sb[st] === sb[c.s] ? b.with(st, 'age', get(c.s, 'age')!) : st; },
      SoulFireBlock: (c) => (surv(c) ? c.s : AIR),
      // NetherPortalBlock.updateShape: a portal block goes out when a neighbour along its plane is not portal and the frame is not whole
      NetherPortalBlock: (c, sup) => {
        const along = c.d < 2 ? 'y' : c.d < 4 ? 'z' : 'x', axis = portals.axisOf(c.s);
        if (!(axis !== along && along !== 'y') && sb[c.ns] !== portals.portal && !portals.isComplete(portals.findAny(c.R, this.minY, c.x, c.y, c.z, axis))) return AIR;
        return sup();
      },
      // ---------------- attached blocks
      BaseTorchBlock: downOrAir,
      WallTorchBlock: (c) => (OPP[c.d] === facing(c.s) && !surv(c) ? AIR : c.s),
      RedstoneWallTorchBlock: (c) => (OPP[c.d] === facing(c.s) && !surv(c) ? AIR : c.s),
      LadderBlock: (c, sup) => { if (OPP[c.d] === facing(c.s) && !surv(c)) return AIR; wl(c); return sup(); },
      PistonHeadBlock: (c, sup) => (OPP[c.d] === facing(c.s) && !surv(c) ? AIR : sup()),
      LanternBlock: (c, sup) => { wl(c); return c.d === (on(c.s, 'hanging') ? UP : DOWN) && !surv(c) ? AIR : sup(); },
      StandingSignBlock: downOrAir, BannerBlock: downOrAir, BasePressurePlateBlock: downOrAir, CakeBlock: downOrAir, CandleCakeBlock: downOrAir, FlowerPotBlock: downOrAir,
      WallSignBlock: backOrAir, TripWireHookBlock: backOrAir,
      // string connects to string, and to a hook that faces it
      TripWireBlock: (c, sup) => {
        if (c.d < 2) return sup();
        const nb = b.names[sb[c.ns]], joins = nb === 'tripwire_hook' ? facing(c.ns) === OPP[c.d] : sb[c.ns] === sb[c.s];
        return b.with(c.s, DIRN[c.d], String(joins));
      },
      WallBannerBlock: (c, sup) => (c.d === OPP[facing(c.s)] && !surv(c) ? AIR : sup()),
      CeilingHangingSignBlock: (c, sup) => (c.d === UP && !surv(c) ? AIR : sup()),
      WallHangingSignBlock: (c, sup) => (c.d >= 2 && CLOCKWISE[facing(c.s)] >> 1 === c.d >> 1 && !surv(c) ? AIR : sup()),
      FaceAttachedHorizontalDirectionalBlock: (c, sup) => {
        const face = get(c.s, 'face'), connected = face === 'ceiling' ? DOWN : face === 'floor' ? UP : facing(c.s);
        return OPP[connected] === c.d && !surv(c) ? AIR : sup();
      },
      FarmlandBlock: (c, sup) => { if (c.T && c.d === UP && !surv(c)) c.T.blockTick(c.x, c.y, c.z, 1, sb[c.s]); return sup(); },
      PathBlock: (c, sup) => { if (c.T && c.d === UP && !surv(c)) c.T.blockTick(c.x, c.y, c.z, 1, sb[c.s]); return sup(); },
      ScaffoldingBlock: (c) => { wl(c); if (c.T) c.T.blockTick(c.x, c.y, c.z, 1, sb[c.s]); return c.s; },
      CampfireBlock: (c, sup) => { wl(c); return c.d === DOWN ? b.with(c.s, 'signal_fire', String(sb[c.ns] === hay)) : sup(); },
      // ---------------- connecting blocks
      FenceBlock: (c, sup) => {
        wl(c);
        if (c.d < 2) return sup();
        const wooden = tag('wooden_fences'), same = tag('fences')[c.ns] === 1 && wooden[c.ns] === wooden[c.s];
        const gate = isA(c.ns, 'FenceGateBlock') && CLOCKWISE[facing(c.ns)] >> 1 === OPP[c.d] >> 1;
        return b.with(c.s, DIRN[c.d], String((!isException(c.ns) && sturdy(c.ns, OPP[c.d])) || same || gate));
      },
      IronBarsBlock: (c, sup) => {
        wl(c);
        if (c.d < 2) return sup();
        return b.with(c.s, DIRN[c.d], String((!isException(c.ns) && sturdy(c.ns, OPP[c.d])) || isA(c.ns, 'IronBarsBlock') || tag('walls')[c.ns] === 1));
      },
      // ---------------- redstone components
      RedstoneWireBlock: (c) => {
        if (c.d === DOWN) return this.wireSurvivesOn(c.ns) ? c.s : AIR;
        if (c.d === UP) return this.wireState(c.s, c.x, c.y, c.z, c.R);
        const side = this.wireSide(c.x, c.y, c.z, c.d, (info.flags[c.R.get(c.x, c.y + 1, c.z)] & F.CONDUCTOR) === 0, c.R);
        return (side !== 'none') === (get(c.s, DIRN[c.d]) !== 'none') && !this.wireCross(c.s)
          ? b.with(c.s, DIRN[c.d], side)
          : this.wireState(b.with(b.with(this.wireCrossState, 'power', get(c.s, 'power')!), DIRN[c.d], side), c.x, c.y, c.z, c.R);
      },
      RepeaterBlock: (c, sup) => {
        if (c.d === DOWN && !sturdy(c.ns, UP, 2)) return AIR;
        return c.d >> 1 !== facing(c.s) >> 1 ? b.with(c.s, 'locked', String(this.repeaterLocked(c.s, c.x, c.y, c.z, c.R))) : sup();
      },
      ComparatorBlock: (c, sup) => (c.d === DOWN && !sturdy(c.ns, UP, 2) ? AIR : sup()),
      // ObserverBlock.startSignal: the block in front of the face changed
      ObserverBlock: (c, sup) => { if (facing(c.s) === c.d && !on(c.s, 'powered') && c.T && !(c.T.hasBlockTick?.(c.x, c.y, c.z, sb[c.s]) ?? false)) c.T.blockTick(c.x, c.y, c.z, 2, sb[c.s]); return sup(); },
      // NoteBlock.setInstrument: a mob head above wins, else the block below decides
      NoteBlock: (c, sup) => (c.d < 2 ? b.with(c.s, 'instrument', this.noteInstrument(c.x, c.y, c.z, c.R)) : sup()),
      StairBlock: (c, sup) => { wl(c); return c.d >= 2 ? b.with(c.s, 'shape', this.stairShape(c.s, c.x, c.y, c.z, c.R)) : sup(); },
      WallBlock: (c, sup) => {
        wl(c);
        if (c.d === DOWN) return sup();
        // topUpdate keeps the sides, sideUpdate recomputes the one that changed
        const con = [false, false, false, false, false, false];
        for (let d = 2; d < 6; d++) con[d] = get(c.s, DIRN[d]) !== 'none';
        if (c.d >= 2) con[c.d] = this.wallConnects(c.ns, OPP[c.d]);
        return this.wallState(c.s, c.d === UP ? c.ns : c.R.get(c.x, c.y + 1, c.z), con);
      },
      FenceGateBlock: (c, sup) => {
        if (CLOCKWISE[facing(c.s)] >> 1 !== c.d >> 1 || c.d < 2) return sup();
        const o = OPP[c.d], other = c.R.get(c.x + DX[o], c.y, c.z + DZ[o]);
        return b.with(c.s, 'in_wall', String(tag('walls')[c.ns] === 1 || tag('walls')[other] === 1));
      },
      DoorBlock: (c, sup) => {
        const half = get(c.s, 'half');
        if (c.d >= 2 || (half === 'lower') !== (c.d === UP)) return half === 'lower' && c.d === DOWN && !surv(c) ? AIR : sup();
        return isA(c.ns, 'DoorBlock') && get(c.ns, 'half') !== half ? b.with(c.ns, 'half', half!) : AIR;
      },
      AbstractBedBlock: (c, sup) => {
        const part = get(c.s, 'part'), f = facing(c.s), nd = part === 'foot' ? f : OPP[f];
        if (c.d !== nd) return sup();
        return sb[c.ns] === sb[c.s] && get(c.ns, 'part') !== part ? b.with(c.s, 'occupied', get(c.ns, 'occupied')!) : AIR;
      },
      // ---------------- blocks that only keep their water flowing
      BarrierBlock: waterlogOnly, BaseRailBlock: waterlogOnly, CandleBlock: waterlogOnly, ChainBlock: waterlogOnly, ConduitBlock: waterlogOnly, CopperGolemStatueBlock: waterlogOnly,
      DecoratedPotBlock: waterlogOnly, DriedGhastBlock: waterlogOnly, EnderChestBlock: waterlogOnly, HeavyCoreBlock: waterlogOnly, LightBlock: waterlogOnly, LightningRodBlock: waterlogOnly,
      SculkSensorBlock: waterlogOnly, SculkShriekerBlock: waterlogOnly, ShelfBlock: waterlogOnly, SignBlock: waterlogOnly, SlabBlock: waterlogOnly, TrapDoorBlock: waterlogOnly,
      WaterloggedTransparentBlock: waterlogOnly,
      // JukeboxBlock.updateShape (26.4): playlist mode with a single chest over it
      JukeboxBlock: (c) => { const on_ = inPlaylistMode(b, info, tag, (x, y, z) => c.R.get(x, y, z), c.x, c.y, c.z); return on(c.s, 'playlist_mode') === on_ ? c.s : b.with(c.s, 'playlist_mode', on_ ? 'true' : 'false'); },
      // ChestBlock: a single chest joins a half that points at it; a half whose partner goes away is single again
      ChestBlock: (c, sup) => {
        wl(c);
        const connected = (s: number) => (get(s, 'type') === 'left' ? CLOCKWISE[facing(s)] : OPP[CLOCKWISE[facing(s)]]);
        // chestCanConnectTo: the same block, or any two copper chests
        const can = copperChest[sb[c.s]] ? copperChest[sb[c.ns]] === 1 : sb[c.ns] === sb[c.s];
        let r = c.s;
        if (can && c.d >= 2) {
          const nt = get(c.ns, 'type');
          if (get(c.s, 'type') === 'single' && nt !== 'single' && get(c.s, 'facing') === get(c.ns, 'facing') && connected(c.ns) === OPP[c.d]) r = b.with(c.s, 'type', nt === 'left' ? 'right' : 'left');
        } else if (connected(c.s) === c.d) r = b.with(c.s, 'type', 'single');
        // CopperChestBlock: a half takes the oxidation and wax of its partner
        if (copperChest[sb[c.s]] && copperChest[sb[c.ns]] && get(r, 'type') !== 'single' && connected(r) === c.d) return b.id(b.names[sb[c.ns]], b.propsOf(r));
        return r !== c.s ? r : sup();
      },
    };
    for (let i = 0; i < b.names.length; i++) copperChest[i] = info.isA(b.names[i], 'CopperChestBlock') ? 1 : 0;
    for (let i = 0; i < b.names.length; i++) {
      const cls = info.blockData.get(b.names[i])?.cls ?? [];
      this.handlers.push(cls.filter((c) => H[c] !== undefined).map((c) => H[c]));
    }
  }
  // ---------------- redstone wire (RedstoneWireBlock connection states)
  private wireBlock = -2; private hopperBlock = -2; private repeaterBlock = -2; private observerBlock = -2; private wireCrossSt = 0; private wireDefault = 0;
  /** RedstoneWireBlock.crossState: a wire that points in all four directions */
  get wireCrossState(): number { this.wireInit(); return this.wireCrossSt; }
  private wireInit() {
    const b = this.blocks; if (this.wireBlock !== -2) return;
    const id = (n: string) => (b.has(n) ? b.block(n) : -1);
    this.wireBlock = id('redstone_wire'); this.hopperBlock = id('hopper'); this.repeaterBlock = id('repeater'); this.observerBlock = id('observer');
    if (this.wireBlock < 0) return;
    this.wireDefault = b.id('redstone_wire'); let c = this.wireDefault;
    for (const d of HORIZONTAL) c = b.with(c, DIRN[d], 'side');
    this.wireCrossSt = c;
  }
  wireSurvivesOn(below: number): boolean { this.wireInit(); return (this.info.sturdy[below] >> UP & 1) === 1 || this.blocks.stateBlock[below] === this.hopperBlock; }
  wireCross(s: number): boolean { const b = this.blocks; for (const d of HORIZONTAL) if (b.get(s, DIRN[d]) === 'none') return false; return true; }
  wireDot(s: number): boolean { const b = this.blocks; for (const d of HORIZONTAL) if (b.get(s, DIRN[d]) !== 'none') return false; return true; }
  /** BlockState.shouldRedstoneWireConnectTo; dir < 0 stands for no direction */
  wireConnects(s: number, dir: number): boolean {
    this.wireInit(); const b = this.blocks, blk = b.stateBlock[s];
    if (blk === this.wireBlock) return true;
    if (blk === this.repeaterBlock) { const f = DIR[b.get(s, 'facing')!]; return f === dir || OPP[f] === dir; }
    if (blk === this.observerBlock) return dir === DIR[b.get(s, 'facing')!];
    return (this.info.flags[s] & F.SIGNAL_SOURCE) !== 0 && dir >= 0;
  }
  /** RedstoneWireBlock.getConnectingSide */
  wireSide(x: number, y: number, z: number, dir: number, canConnectUp: boolean, R: Reader): string {
    const info = this.info, rx = x + DX[dir], rz = z + DZ[dir], rs = R.get(rx, y, rz);
    if (canConnectUp) {
      const placeable = info.isA(this.blocks.names[this.blocks.stateBlock[rs]], 'TrapDoorBlock') || this.wireSurvivesOn(rs);
      if (placeable && this.wireConnects(R.get(rx, y + 1, rz), -1)) return (info.sturdy[rs] >> OPP[dir] & 1) === 1 ? 'up' : 'side';
    }
    return !this.wireConnects(rs, dir) && ((info.flags[rs] & F.CONDUCTOR) !== 0 || !this.wireConnects(R.get(rx, y - 1, rz), -1)) ? 'none' : 'side';
  }
  /** RedstoneWireBlock.getConnectionState: the sides a wire at (x, y, z) shows, keeping the sides `s` already has */
  wireState(s: number, x: number, y: number, z: number, R: Reader): number {
    this.wireInit(); const b = this.blocks, wasDot = this.wireDot(s);
    // getMissingConnections starts from the default state and so looks at every side again
    let st = b.with(this.wireDefault, 'power', b.get(s, 'power')!);
    const canUp = (this.info.flags[R.get(x, y + 1, z)] & F.CONDUCTOR) === 0;
    for (const d of HORIZONTAL) st = b.with(st, DIRN[d], this.wireSide(x, y, z, d, canUp, R));
    if (wasDot && this.wireDot(st)) return st;
    const n = b.get(st, 'north') !== 'none', so = b.get(st, 'south') !== 'none', e = b.get(st, 'east') !== 'none', w = b.get(st, 'west') !== 'none';
    const nsEmpty = !n && !so, ewEmpty = !e && !w;
    if (!w && nsEmpty) st = b.with(st, 'west', 'side');
    if (!e && nsEmpty) st = b.with(st, 'east', 'side');
    if (!n && ewEmpty) st = b.with(st, 'north', 'side');
    if (!so && ewEmpty) st = b.with(st, 'south', 'side');
    return st;
  }
  /** RepeaterBlock.isLocked: a powered repeater or comparator points into one of its sides */
  repeaterLocked(s: number, x: number, y: number, z: number, R: Reader): boolean {
    const b = this.blocks, f = DIR[b.get(s, 'facing')!];
    for (const d of [CLOCKWISE[f], OPP[CLOCKWISE[f]]]) {
      const n = R.get(x + DX[d], y, z + DZ[d]);
      if (this.info.isA(b.names[b.stateBlock[n]], 'DiodeBlock') && DIR[b.get(n, 'facing')!] === d && b.get(n, 'powered') === 'true') return true;
    }
    return false;
  }
  /** NoteBlock.setInstrument for a note block at (x, y, z) */
  noteInstrument(x: number, y: number, z: number, R: Reader): string {
    const b = this.blocks, of = (s: number): string => this.info.extras[b.names[b.stateBlock[s]]]?.instrument ?? 'harp';
    const head = (i: string) => i === 'zombie' || i === 'skeleton' || i === 'creeper' || i === 'dragon' || i === 'wither_skeleton' || i === 'piglin' || i === 'custom_head';
    const above = of(R.get(x, y + 1, z));
    if (head(above)) return above;
    const below = of(R.get(x, y - 1, z));
    return head(below) ? 'harp' : below;
  }
  /** StairBlock.getStairsShape */
  stairShape(s: number, x: number, y: number, z: number, R: Reader): string {
    const b = this.blocks, sb = b.stateBlock, info = this.info, f = DIR[b.get(s, 'facing')!], half = b.get(s, 'half');
    const stairs = (t: number) => info.isA(b.names[sb[t]], 'StairBlock');
    const ccw = CLOCKWISE[CLOCKWISE[CLOCKWISE[f]]];
    // canTakeShape: no stair with our facing and half in that direction
    const canTake = (d: number) => { const t = R.get(x + DX[d], y, z + DZ[d]); return !stairs(t) || b.get(t, 'facing') !== b.get(s, 'facing') || b.get(t, 'half') !== half; };
    const behind = R.get(x + DX[f], y, z + DZ[f]);
    if (stairs(behind) && b.get(behind, 'half') === half) {
      const bf = DIR[b.get(behind, 'facing')!];
      if (bf >> 1 !== f >> 1 && canTake(OPP[bf])) return bf === ccw ? 'outer_left' : 'outer_right';
    }
    const front = R.get(x - DX[f], y, z - DZ[f]);
    if (stairs(front) && b.get(front, 'half') === half) {
      const ff = DIR[b.get(front, 'facing')!];
      if (ff >> 1 !== f >> 1 && canTake(ff)) return ff === ccw ? 'inner_left' : 'inner_right';
    }
    return 'straight';
  }
  /** WallBlock.connectsTo for the neighbour `ns`; `dir` points from the neighbour to the wall */
  wallConnects(ns: number, dir: number): boolean {
    const b = this.blocks, info = this.info, n = b.names[b.stateBlock[ns]], isA = (cls: string) => info.isA(n, cls);
    const exception = isA('LeavesBlock') || n === 'barrier' || n === 'carved_pumpkin' || n === 'jack_o_lantern' || n === 'melon' || n === 'pumpkin' || this.rules.tag('shulker_boxes')[ns] === 1;
    const gate = isA('FenceGateBlock') && CLOCKWISE[DIR[b.get(ns, 'facing')!]] >> 1 === CLOCKWISE[dir] >> 1;
    return this.rules.tag('walls')[ns] === 1 || (!exception && ((info.sturdy[ns] >> dir) & 1) === 1) || isA('IronBarsBlock') || gate;
  }
  /** whether the bottom face of a collision shape covers the rectangle (x0, z0)-(x1, z1), given in sixteenths (WallBlock.isCovered) */
  private bottomCovers(shape: number, x0: number, z0: number, x1: number, z1: number): boolean {
    const boxes = this.info.shapes[shape]; if (!boxes || !boxes.length) return false;
    const xs = [x0 / 16, x1 / 16], zs = [z0 / 16, z1 / 16], low: number[] = [];
    for (let i = 0; i < boxes.length; i += 6) if (boxes[i + 1] <= 1.0e-7 && boxes[i + 4] > 1.0e-7) { low.push(i); xs.push(boxes[i], boxes[i + 3]); zs.push(boxes[i + 2], boxes[i + 5]); }
    xs.sort((p, q) => p - q); zs.sort((p, q) => p - q);
    for (let i = 0; i + 1 < xs.length; i++) for (let k = 0; k + 1 < zs.length; k++) {
      const cx = (xs[i] + xs[i + 1]) / 2, cz = (zs[k] + zs[k + 1]) / 2;
      if (xs[i] === xs[i + 1] || zs[k] === zs[k + 1] || cx < x0 / 16 || cx > x1 / 16 || cz < z0 / 16 || cz > z1 / 16) continue;
      let inside = false;
      for (const j of low) if (cx > boxes[j] && cx < boxes[j + 3] && cz > boxes[j + 2] && cz < boxes[j + 5]) { inside = true; break; }
      if (!inside) return false;
    }
    return true;
  }
  /** WallBlock.updateShape(level, state, topPos, topNeighbour, north, east, south, west): con is indexed by direction */
  wallState(s: number, above: number, con: boolean[]): number {
    // (26.4: a block in wall_side_shape_override is tested with its outline, not its collision shape)
    const b = this.blocks, shape = this.rules.tag('wall_side_shape_override')[above] === 1 ? this.info.outline[above] : this.info.collision[above];
    // TEST_SHAPES_WALL per direction and TEST_SHAPE_POST
    const T = [null, null, [7, 0, 9, 9], [7, 7, 9, 16], [0, 7, 9, 9], [7, 7, 16, 9]] as (number[] | null)[];
    const side = ['', '', '', '', '', ''];
    for (let d = 2; d < 6; d++) { const t = T[d]!; side[d] = con[d] ? (this.bottomCovers(shape, t[0], t[1], t[2], t[3]) ? 'tall' : 'low') : 'none'; s = b.with(s, DIRN[d], side[d]); }
    // shouldRaisePost
    let up: boolean;
    const an = b.names[b.stateBlock[above]];
    if (this.info.isA(an, 'WallBlock') && b.get(above, 'up') === 'true') up = true;
    else {
      const nN = side[2] === 'none', sN = side[3] === 'none', wN = side[4] === 'none', eN = side[5] === 'none';
      if ((nN && sN && wN && eN) || nN !== sN || wN !== eN) up = true;
      else if ((side[2] === 'tall' && side[3] === 'tall') || (side[5] === 'tall' && side[4] === 'tall')) up = false;
      else up = this.rules.tag('wall_post_override')[above] === 1 || this.bottomCovers(shape, 7, 7, 9, 9);
    }
    return b.with(s, 'up', String(up));
  }
  /** VineBlock.getUpdatedState: drops the faces that lost their support */
  vineState(s: number, x: number, y: number, z: number, R: Reader): number {
    const b = this.blocks, sb = b.stateBlock, vine = sb[s]; let above = -1;
    if (b.get(s, 'up') === 'true') s = b.with(s, 'up', String(this.rules.multifaceAttach(R.get(x, y + 1, z), DOWN)));
    for (const d of HORIZONTAL) {
      const prop = DIRN[d];
      if (b.get(s, prop) !== 'true') continue;
      let can = this.rules.multifaceAttach(R.get(x + DX[d], y, z + DZ[d]), d);
      if (!can) { if (above < 0) above = R.get(x, y + 1, z); can = sb[above] === vine && b.get(above, prop) === 'true'; }
      s = b.with(s, prop, String(can));
    }
    return s;
  }
  /** MossyCarpetBlock.getUpdatedState */
  mossyCarpetState(s: number, x: number, y: number, z: number, R: Reader, createSides: boolean): number {
    const b = this.blocks, carpet = b.stateBlock[s], base = b.get(s, 'bottom') === 'true';
    createSides = createSides || base;
    let above = -1, below = -1;
    for (const d of HORIZONTAL) {
      const prop = DIRN[d];
      let side = this.rules.multifaceAttach(R.get(x + DX[d], y, z + DZ[d]), d) ? (createSides ? 'low' : b.get(s, prop)!) : 'none';
      if (side === 'low') {
        if (above < 0) above = R.get(x, y + 1, z);
        if (b.stateBlock[above] === carpet && b.get(above, prop) !== 'none' && b.get(above, 'bottom') !== 'true') side = 'tall';
        if (!base) { if (below < 0) below = R.get(x, y - 1, z); if (b.stateBlock[below] === carpet && b.get(below, prop) === 'none') side = 'none'; }
      }
      s = b.with(s, prop, side);
    }
    return s;
  }
  /** SpeleothemBlock.calculateSpeleothemThickness */
  speleothemThickness(R: Reader, block: number, x: number, y: number, z: number, tip: number, merge: boolean): string {
    const b = this.blocks, sb = b.stateBlock, spel = this.rules.tag('speleothems'), dirName = (d: number) => (d === UP ? 'up' : 'down');
    const withDir = (s: number, d: number) => spel[s] === 1 && b.get(s, 'vertical_direction') === dirName(d);
    const base = OPP[tip], front = R.get(x, y + DY[tip], z);
    if (withDir(front, base) && sb[front] === block) return !merge && b.get(front, 'thickness') !== 'tip_merge' ? 'tip' : 'tip_merge';
    if (!withDir(front, tip)) return 'tip';
    const ft = b.get(front, 'thickness');
    if (ft !== 'tip' && ft !== 'tip_merge') return !withDir(R.get(x, y + DY[base], z), tip) ? 'base' : 'middle';
    return 'frustum';
  }

  /** BlockState.updateShape: the state the block at (x, y, z) turns into after the neighbour in direction d became ns */
  update(s: number, x: number, y: number, z: number, d: number, ns: number, R: Reader, T: TickSink | null, r: RandomSource | null): number {
    const hs = this.handlers[this.blocks.stateBlock[s]];
    if (hs.length === 0) return s;
    const c = this.ctxPool.pop() ?? ({} as Ctx);
    c.s = s; c.x = x; c.y = y; c.z = z; c.d = d; c.ns = ns; c.R = R; c.T = T; c.r = r;
    const out = this.run(hs, 0, c);
    this.ctxPool.push(c);
    return out;
  }
  private run(hs: Handler[], i: number, c: Ctx): number { return i >= hs.length ? c.s : hs[i](c, () => this.run(hs, i + 1, c)); }
  /** Block.updateFromNeighbourShapes */
  fromNeighbours(s: number, x: number, y: number, z: number, R: Reader, T: TickSink | null, r: RandomSource | null): number {
    if (this.handlers[this.blocks.stateBlock[s]].length === 0) return s;
    for (const d of UPDATE_SHAPE_ORDER) s = this.update(s, x, y, z, d, R.get(x + DX[d], y + DY[d], z + DZ[d]), R, T, r);
    return s;
  }
  /**
   * StructureTemplate.updateShapeAtEdge: for every face between a filled cell of the shape and an empty one, both blocks get a
   * shape update. shape is indexed ((x * sy) + y) * sz + z; the faces are visited in DiscreteVoxelShape.forAllFaces order.
   */
  updateShapeAtEdge(W: Writer, T: TickSink | null, r: RandomSource | null, shape: Uint8Array, sx: number, sy: number, sz: number, x0: number, y0: number, z0: number) {
    const full = (x: number, y: number, z: number) => shape[(x * sy + y) * sz + z] === 1;
    const face = (dir: number, x: number, y: number, z: number) => {
      const px = x0 + x, py = y0 + y, pz = z0 + z, nx = px + DX[dir], ny = py + DY[dir], nz = pz + DZ[dir];
      const state = W.get(px, py, pz), neighbour = W.get(nx, ny, nz);
      const ns = this.update(state, px, py, pz, dir, neighbour, W, T, r);
      if (ns !== state) W.set(px, py, pz, ns);
      const nn = this.update(neighbour, nx, ny, nz, OPP[dir], ns, W, T, r);
      if (nn !== neighbour) W.set(nx, ny, nz, nn);
    };
    // z faces: a = x, b = y, c = z
    for (let x = 0; x < sx; x++) for (let y = 0; y < sy; y++) { let last = false; for (let z = 0; z <= sz; z++) { const f = z !== sz && full(x, y, z); if (!last && f) face(2, x, y, z); if (last && !f) face(3, x, y, z - 1); last = f; } }
    // y faces: a = z, b = x, c = y
    for (let z = 0; z < sz; z++) for (let x = 0; x < sx; x++) { let last = false; for (let y = 0; y <= sy; y++) { const f = y !== sy && full(x, y, z); if (!last && f) face(0, x, y, z); if (last && !f) face(1, x, y - 1, z); last = f; } }
    // x faces: a = y, b = z, c = x
    for (let y = 0; y < sy; y++) for (let z = 0; z < sz; z++) { let last = false; for (let x = 0; x <= sx; x++) { const f = x !== sx && full(x, y, z); if (!last && f) face(4, x, y, z); if (last && !f) face(5, x - 1, y, z); last = f; } }
  }
}
