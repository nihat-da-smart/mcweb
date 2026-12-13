// Redstone: signal queries (SignalGetter), the blocks that make signals (levers, buttons, pressure plates, torches, wire,
// repeaters, comparators, observers) and the blocks that react to them (doors, trapdoors, fence gates, lamps, note blocks,
// copper bulbs). Ported class by class from the game; the update order comes from the block update engine in sim.ts.
import { EV_MENU, EV_BELL, EV_SPARKLE, type Sim, type Behaviour, type SignalFn, type UseFn } from './sim';
import { cosT } from '../gen/num';
import { F } from '../shared/stateinfo';
import { orientation, LEFT as O_LEFT } from './orientation';
import { inPlaylistMode } from '../gen/feat/shape';

const DOWN = 0, UP = 1;
const DX = [0, 0, 0, 0, -1, 1], DY = [-1, 1, 0, 0, 0, 0], DZ = [0, 0, -1, 1, 0, 0], OPP = [1, 0, 3, 2, 5, 4];
const DIRN = ['down', 'up', 'north', 'south', 'west', 'east'];
const DIR: Record<string, number> = { down: 0, up: 1, north: 2, south: 3, west: 4, east: 5 };
/** Direction.Plane.HORIZONTAL and VERTICAL */
const HORIZONTAL = [2, 5, 3, 4], VERTICAL = [1, 0];
/** Direction.getClockWise for horizontal directions */
const CLOCKWISE = [0, 1, 5, 4, 2, 3];
/** TickPriority */
const EXTREMELY_HIGH = -3, VERY_HIGH = -2, HIGH = -1, NORMAL = 0;
/** NoteBlockInstrument sound events of the mob heads */
const HEAD_SOUNDS: Record<string, string> = { zombie: 'zombie', skeleton: 'skeleton', creeper: 'creeper', dragon: 'ender_dragon', wither_skeleton: 'wither_skeleton', piglin: 'piglin' };

const AXIS: Record<string, number> = { east: 0, west: 0, up: 1, down: 1, north: 2, south: 2 };
/** SculkSensorBlock.RESONANCE_PITCH_BEND: the note an amethyst block resonates with for each frequency */
const RESONANCE_PITCH = [0, 0, 2, 4, 6, 7, 9, 10, 12, 14, 15, 18, 19, 21, 22, 24].map((n) => Math.fround(Math.pow(2.0, (n - 12) / 12.0)));
export class Redstone {
  /** RedstoneWireBlock.shouldSignal: wires do not count as sources while a wire measures the power around it */
  private wireSignals = true;
  /** RedstoneTorchBlock.RECENT_TOGGLES */
  private toggles: { x: number; y: number; z: number; when: number }[] = [];
  /** ComparatorBlockEntity.output by position */
  private comparatorOut = new Map<string, number>();
  private wire: number;
  private diodeShouldTurnOn: (s: number, x: number, y: number, z: number) => boolean = () => false;
  private hookPlaced: (s: number, x: number, y: number, z: number) => void = () => {};
  /** DaylightDetectorBlock.updateSignalStrength for the detector at a position (the engine calls it every 20 game ticks) */
  daylight: (s: number, x: number, y: number, z: number) => void = () => {};
  /** RedStoneOreBlock.attack and stepOn: the ore at a position was hit or walked on */
  touchOre: (x: number, y: number, z: number) => void = () => {};
  /** NoteBlock.attack: a note block that is hit plays its note; false when the block is no note block */
  noteAttack: (x: number, y: number, z: number) => boolean = () => false;
  /**
   * TargetBlock.onProjectileHit: something that was shot or thrown hit the block at (hx, hy, hz) on a face. The closer to
   * the middle of the face, the stronger the signal (1 to 15). Returns it.
   */
  targetHit(x: number, y: number, z: number, hx: number, hy: number, hz: number, face: number, arrow: boolean): number {
    const sim = this.sim, b = sim.blocks, s = sim.get(x, y, z), frac = (v: number) => v - Math.floor(v);
    const dx = Math.abs(frac(hx) - 0.5), dy = Math.abs(frac(hy) - 0.5), dz = Math.abs(frac(hz) - 0.5);
    const dist = face < 2 ? Math.max(dx, dz) : face < 4 ? Math.max(dx, dy) : Math.max(dy, dz);
    const power = Math.max(1, Math.ceil(15 * Math.min(1, Math.max(0, (0.5 - dist) / 0.5))));
    if (!sim.hasScheduledTick(x, y, z, b.stateBlock[s])) { sim.setBlock(x, y, z, b.with(s, 'power', String(power)), 3); sim.scheduleBlockTick(x, y, z, b.stateBlock[s], arrow ? 20 : 8); }
    return power;
  }
  constructor(private sim: Sim) { this.wire = sim.blocks.has('redstone_wire') ? sim.blocks.block('redstone_wire') : -1; }
  /** the lightning rods of the loaded world (the game finds them through points of interest): the weather looks for them */
  rods = new Map<string, number[]>();
  /** LightningRodBlock.updateNeighbours: the block the rod is fixed to */
  private rodNeighbours(s: number, x: number, y: number, z: number) {
    const sim = this.sim, d = OPP[DIR[sim.blocks.get(s, 'facing')!]];
    sim.updateNeighborsAt(x + DX[d], y + DY[d], z + DZ[d], sim.blocks.stateBlock[s], sim.initialOrientation(d, -1));
  }
  /** LightningRodBlock.onLightningStrike: lightning came down on the block at a position */
  rodStruck(x: number, y: number, z: number) {
    const sim = this.sim, b = sim.blocks, s = sim.get(x, y, z);
    if (!sim.info.isA(b.name(s), 'LightningRodBlock')) return;
    sim.setBlock(x, y, z, b.with(s, 'powered', 'true'), 3);
    this.rodNeighbours(s, x, y, z);
    sim.scheduleBlockTick(x, y, z, b.stateBlock[s], 8);
    // level event 3002: sparks along the rod
    this.rodSparks(x, y, z, AXIS[b.get(s, 'facing')!] ?? 1);
  }
  /** SculkSensorBlock.activate for the block at a position: power, frequency, the vibration's source (for its game events) */
  sculkActivate: (x: number, y: number, z: number, power: number, freq: number, src: unknown) => void = () => {};
  /** CalibratedSculkSensorBlockEntity.VibrationUser.getBackSignal */
  sculkBackSignal: (x: number, y: number, z: number) => number = () => 0;
  /** the client shows sparks along a struck rod */
  rodSparks: (x: number, y: number, z: number, axis: number) => void = () => {};

  // ---------------- SignalGetter
  getDirectSignal(x: number, y: number, z: number, dir: number): number { const sim = this.sim, s = sim.get(x, y, z), h = sim.directH[sim.blocks.stateBlock[s]]; return h ? h(s, x, y, z, dir) : 0; }
  getDirectSignalTo(x: number, y: number, z: number): number {
    let r = 0;
    for (let d = 0; d < 6; d++) { r = Math.max(r, this.getDirectSignal(x + DX[d], y + DY[d], z + DZ[d], d)); if (r >= 15) return r; }
    return r;
  }
  getSignal(x: number, y: number, z: number, dir: number): number {
    const sim = this.sim, s = sim.get(x, y, z), h = sim.signalH[sim.blocks.stateBlock[s]], v = h ? h(s, x, y, z, dir) : 0;
    return (sim.info.flags[s] & F.CONDUCTOR) !== 0 ? Math.max(v, this.getDirectSignalTo(x, y, z)) : v;
  }
  hasSignal(x: number, y: number, z: number, dir: number): boolean { return this.getSignal(x, y, z, dir) > 0; }
  hasNeighborSignal(x: number, y: number, z: number): boolean {
    for (let d = 0; d < 6; d++) if (this.getSignal(x + DX[d], y + DY[d], z + DZ[d], d) > 0) return true;
    return false;
  }
  getBestNeighborSignal(x: number, y: number, z: number): number {
    let best = 0;
    for (let d = 0; d < 6; d++) { const v = this.getSignal(x + DX[d], y + DY[d], z + DZ[d], d); if (v >= 15) return 15; if (v > best) best = v; }
    return best;
  }
  /**
   * SignalGetter.getBestOwnOrNeighbourSignal: the best of what comes in from the sides and what the block there puts out itself
   * (BlockBehaviour.ownSignal: a pressure plate's weight, a wire's power, a pressed button or lever, a powered diode's output)
   */
  getBestOwnOrNeighbourSignal(x: number, y: number, z: number): number {
    const sim = this.sim, s = sim.get(x, y, z), h = sim.signalH[sim.blocks.stateBlock[s]];
    let own = 0; if (h) for (let d = 0; d < 6; d++) own = Math.max(own, h(s, x, y, z, d));
    return Math.max(this.getBestNeighborSignal(x, y, z), own);
  }
  /** SignalGetter.getControlInputSignal: what a repeater or comparator reads at its side */
  private controlInput(x: number, y: number, z: number, dir: number, onlyDiodes: boolean): number {
    const sim = this.sim, b = sim.blocks, s = sim.get(x, y, z), name = b.names[b.stateBlock[s]];
    if (onlyDiodes) return sim.info.isA(name, 'DiodeBlock') ? this.getDirectSignal(x, y, z, dir) : 0;
    if (name === 'redstone_block') return 15;
    if (b.stateBlock[s] === this.wire) return +b.get(s, 'power')!;
    return (sim.info.flags[s] & F.SIGNAL_SOURCE) !== 0 ? this.getDirectSignal(x, y, z, dir) : 0;
  }
  private outKey(x: number, y: number, z: number) { return x + ',' + y + ',' + z; }
  /** the output a comparator remembers; after a reload it is measured again */
  /** ComparatorBlockEntity.getOutputSignal: what a comparator gives out now (0 when it has worked nothing out yet) */
  comparatorSignal(x: number, y: number, z: number): number { return this.comparatorOut.get(this.outKey(x, y, z)) ?? 0; }
  private comparatorOutput(s: number, x: number, y: number, z: number, measure: () => number): number {
    const k = this.outKey(x, y, z), v = this.comparatorOut.get(k);
    if (v !== undefined) return v;
    if (this.sim.blocks.get(s, 'powered') !== 'true') return 0;
    const m = measure(); this.comparatorOut.set(k, m); return m;
  }

  // ---------------- block classes
  behaviours(): Record<string, Behaviour> {
    const sim = this.sim, b = sim.blocks, info = sim.info, sb = b.stateBlock, r = sim.random, shapes = sim.shapes;
    const on = (s: number, p: string) => b.get(s, p) === 'true', bool = (v: boolean) => (v ? 'true' : 'false');
    const extra = (s: number) => info.extras[b.names[sb[s]]] ?? {};
    const facing = (s: number) => DIR[b.get(s, 'facing')!];
    const conductor = (s: number) => (info.flags[s] & F.CONDUCTOR) !== 0;
    const openPitch = () => r.nextFloat() * 0.1 + 0.9;
    const around = (x: number, y: number, z: number, block: number) => { for (let d = 0; d < 6; d++) sim.updateNeighborsAt(x + DX[d], y + DY[d], z + DZ[d], block); };
    /** Level.gameEvent(entity, event, pos): at the middle of the block, by whoever is using it (no one for redstone) */
    const ge = (event: string, x: number, y: number, z: number, src: unknown = sim.actor, state = -1) => sim.gameEvent?.(event, x + 0.5, y + 0.5, z + 0.5, src, state);

    // levers and buttons (FaceAttachedHorizontalDirectionalBlock)
    const connected = (s: number) => { const f = b.get(s, 'face'); return f === 'ceiling' ? DOWN : f === 'floor' ? UP : facing(s); };
    const attachedNeighbours = (s: number, x: number, y: number, z: number) => {
      const front = OPP[connected(s)], o = sim.initialOrientation(front, front >= 2 ? UP : facing(s));
      sim.updateNeighborsAt(x, y, z, sb[s], o); sim.updateNeighborsAt(x + DX[front], y + DY[front], z + DZ[front], sb[s], o);
    };
    const powered15: SignalFn = (s) => (on(s, 'powered') ? 15 : 0);
    const attachedDirect: SignalFn = (s, _x, _y, _z, dir) => (on(s, 'powered') && connected(s) === dir ? 15 : 0);
    // (affectNeighborsAfterRemoval of the redstone parts: a block that a piston takes away tells nobody, the piston does that)
    const removedWhilePowered = (s: number, x: number, y: number, z: number) => { if (!sim.movedByPiston && on(s, 'powered')) attachedNeighbours(s, x, y, z); };

    /** ButtonBlock.checkPressed: wooden buttons stay in while an arrow touches them */
    const checkButton = (s: number, x: number, y: number, z: number) => {
      let pressed = false;
      if (extra(s).plate === 'everything' && sim.store.arrowCount) {
        const sh = info.shapes[info.outline[s]]; let x0 = 1, y0 = 1, z0 = 1, x1 = 0, y1 = 0, z1 = 0;
        for (let i = 0; i < sh.length; i += 6) { x0 = Math.min(x0, sh[i]); y0 = Math.min(y0, sh[i + 1]); z0 = Math.min(z0, sh[i + 2]); x1 = Math.max(x1, sh[i + 3]); y1 = Math.max(y1, sh[i + 4]); z1 = Math.max(z1, sh[i + 5]); }
        pressed = sim.store.arrowCount(x + x0, y + y0, z + z0, x + x1, y + y1, z + z1) > 0;
      }
      const was = on(s, 'powered');
      if (pressed !== was) { sim.setBlock(x, y, z, b.with(s, 'powered', bool(pressed)), 3); attachedNeighbours(s, x, y, z); sim.sound(pressed ? extra(s).buttonOn : extra(s).buttonOff, x, y, z); ge(pressed ? 'block_activate' : 'block_deactivate', x, y, z, null); }
      if (pressed) sim.scheduleBlockTick(x, y, z, sb[s], extra(s).ticks ?? 20);
    };

    // redstone torches
    /** RedstoneTorchBlock.notifyNeighbors: the six neighbours, under one orientation (a wall torch's faces off the wall) */
    const torchNotify = (s: number, x: number, y: number, z: number) => {
      const o = sim.initialOrientation(b.hasProp(s, 'facing') ? OPP[facing(s)] : -1, UP);
      for (let d = 0; d < 6; d++) sim.updateNeighborsAt(x + DX[d], y + DY[d], z + DZ[d], sb[s], o >= 0 ? orientation.withFront(o, d) : -1);
    };
    const torchInput = (s: number, x: number, y: number, z: number) => { if (!b.hasProp(s, 'facing')) return this.hasSignal(x, y - 1, z, DOWN); const o = OPP[facing(s)]; return this.hasSignal(x + DX[o], y, z + DZ[o], o); };
    const toggledTooOften = (x: number, y: number, z: number, add: boolean) => {
      if (add) this.toggles.push({ x, y, z, when: sim.gameTime });
      let count = 0;
      for (const t of this.toggles) if (t.x === x && t.y === y && t.z === z && ++count >= 8) return true;
      return false;
    };

    // pressure plates
    const plateSignal = (s: number) => (b.hasProp(s, 'powered') ? (on(s, 'powered') ? 15 : 0) : +b.get(s, 'power')!);
    const plateStrength = (s: number, x: number, y: number, z: number) => {
      // TOUCH_AABB = Block.column(14, 0, 4)
      const count = (living: boolean) => sim.entityCount(x + 1 / 16, y, z + 1 / 16, x + 15 / 16, y + 4 / 16, z + 15 / 16, living);
      if (b.hasProp(s, 'powered')) return count(extra(s).plate === 'mobs') > 0 ? 15 : 0;
      const max = b.names[sb[s]] === 'light_weighted_pressure_plate' ? 15 : 150, n = Math.min(count(false), max);
      return n > 0 ? Math.ceil(Math.fround(Math.fround(Math.fround(Math.min(max, n)) / max) * 15)) : 0;
    };
    const plateNeighbours = (s: number, x: number, y: number, z: number) => { sim.updateNeighborsAt(x, y, z, sb[s]); sim.updateNeighborsAt(x, y - 1, z, sb[s]); };
    const checkPlate = (s: number, x: number, y: number, z: number, old: number) => {
      const signal = plateStrength(s, x, y, z), was = old > 0, is = signal > 0;
      if (old !== signal) { sim.setBlock(x, y, z, b.hasProp(s, 'powered') ? b.with(s, 'powered', bool(signal > 0)) : b.with(s, 'power', String(signal)), 2); plateNeighbours(s, x, y, z); }
      // (the game event comes from the entity that pressed it, if it was one: BasePressurePlateBlock.checkPressed)
      if (!is && was) { sim.sound(extra(s).plateOff, x, y, z); ge('block_deactivate', x, y, z); } else if (is && !was) { sim.sound(extra(s).plateOn, x, y, z); ge('block_activate', x, y, z); }
      if (is) sim.scheduleBlockTick(x, y, z, sb[s], b.hasProp(s, 'powered') ? 20 : 10);
    };

    // repeaters and comparators (DiodeBlock)
    const comparator = (s: number) => b.hasProp(s, 'mode');
    const diodeInput = (s: number, x: number, y: number, z: number) => {
      const d = facing(s), tx = x + DX[d], tz = z + DZ[d];
      let input = this.getSignal(tx, y, tz, d);
      if (input < 15) { const ts = sim.get(tx, y, tz); input = Math.max(input, sb[ts] === this.wire ? +b.get(ts, 'power')! : 0); }
      if (!comparator(s)) return input;
      // ComparatorBlock.getInputSignal: containers and other measurable blocks behind the comparator, also through one solid block
      let ts = sim.get(tx, y, tz), ah = sim.analogH[sb[ts]];
      if (ah) return ah(ts, tx, y, tz, OPP[d]);
      if (input < 15 && conductor(ts)) {
        // (or the item frame facing its way on the far side of that block: ComparatorBlock.getItemFrame)
        const ux = tx + DX[d], uz = tz + DZ[d]; ts = sim.get(ux, y, uz); ah = sim.analogH[sb[ts]];
        const v = Math.max(sim.itemFrameSignal ? sim.itemFrameSignal(ux, y, uz, d) : -Infinity, ah ? ah(ts, ux, y, uz, OPP[d]) : -Infinity);
        if (v !== -Infinity) return v;
      }
      return input;
    };
    const alternate = (s: number, x: number, y: number, z: number) => {
      const f = facing(s), cw = CLOCKWISE[f], ccw = OPP[cw], only = !comparator(s);
      return Math.max(this.controlInput(x + DX[cw], y, z + DZ[cw], cw, only), this.controlInput(x + DX[ccw], y, z + DZ[ccw], ccw, only));
    };
    const shouldTurnOn = (s: number, x: number, y: number, z: number) => {
      const input = diodeInput(s, x, y, z);
      if (!comparator(s)) return input > 0;
      if (input === 0) return false;
      const side = alternate(s, x, y, z);
      return input > side ? true : input === side && b.get(s, 'mode') === 'compare';
    };
    this.diodeShouldTurnOn = shouldTurnOn;
    const calcOutput = (s: number, x: number, y: number, z: number) => {
      const input = diodeInput(s, x, y, z); if (input === 0) return 0;
      const side = alternate(s, x, y, z); if (side > input) return 0;
      return b.get(s, 'mode') === 'subtract' ? input - side : input;
    };
    const locked = (s: number, x: number, y: number, z: number) => !comparator(s) && alternate(s, x, y, z) > 0;
    const delay = (s: number) => (comparator(s) ? 2 : +b.get(s, 'delay')! * 2);
    /** DiodeBlock.shouldPrioritize: the output runs into another diode that does not face back */
    const prioritize = (s: number, x: number, y: number, z: number) => { const d = OPP[facing(s)], o = sim.get(x + DX[d], y, z + DZ[d]); return info.isA(b.names[sb[o]], 'DiodeBlock') && facing(o) !== d; };
    /** DiodeBlock.updateNeighborsInFront (and ObserverBlock's, whose orientation keeps the up it came with) */
    const inFront = (s: number, x: number, y: number, z: number, up = UP) => {
      const d = facing(s), o = OPP[d], ox = x + DX[o], oy = y + DY[o], oz = z + DZ[o], or = sim.initialOrientation(o, up);
      sim.neighborChanged(ox, oy, oz, sb[s], or); sim.updateNeighborsAtExceptFromFacing(ox, oy, oz, sb[s], d, or);
    };
    const refreshComparator = (s: number, x: number, y: number, z: number) => {
      const out = calcOutput(s, x, y, z), k = this.outKey(x, y, z), old = this.comparatorOutput(s, x, y, z, () => out);
      this.comparatorOut.set(k, out);
      if (old !== out || b.get(s, 'mode') === 'compare') {
        const src = shouldTurnOn(s, x, y, z), isOn = on(s, 'powered');
        if (isOn && !src) sim.setBlock(x, y, z, b.with(s, 'powered', 'false'), 2); else if (!isOn && src) sim.setBlock(x, y, z, b.with(s, 'powered', 'true'), 2);
        inFront(s, x, y, z);
      }
    };
    const diodeSignal: SignalFn = (s, x, y, z, dir) => {
      if (facing(s) !== dir || !on(s, 'powered')) return 0;
      return comparator(s) ? this.comparatorOutput(s, x, y, z, () => calcOutput(s, x, y, z)) : 15;
    };

    // redstone wire
    const wirePower = (s: number) => (sb[s] === this.wire ? +b.get(s, 'power')! : 0);
    const targetStrength = (x: number, y: number, z: number) => {
      this.wireSignals = false; const block = this.getBestNeighborSignal(x, y, z); this.wireSignals = true;
      if (block === 15) return 15;
      // getIncomingWireSignal: wires next to this one, and one step up or down along the terrain
      let wire = 0; const aboveSolid = conductor(sim.get(x, y + 1, z));
      for (const d of HORIZONTAL) {
        const nx = x + DX[d], nz = z + DZ[d], ns = sim.get(nx, y, nz);
        wire = Math.max(wire, wirePower(ns));
        if (conductor(ns) && !aboveSolid) wire = Math.max(wire, wirePower(sim.get(nx, y + 1, nz)));
        else if (!conductor(ns)) wire = Math.max(wire, wirePower(sim.get(nx, y - 1, nz)));
      }
      return Math.max(block, Math.max(0, wire - 1));
    };
    /** DefaultRedstoneWireEvaluator.updatePowerStrength */
    const updateWire = (s: number, x: number, y: number, z: number) => {
      const target = targetStrength(x, y, z);
      if (+b.get(s, 'power')! === target) return;
      if (sim.get(x, y, z) === s) sim.setBlock(x, y, z, b.with(s, 'power', String(target)), 2);
      // the game collects the wire and its six neighbours in a HashSet<BlockPos> and walks it in hash order
      const list: number[][] = [[x, y, z]]; for (let d = 0; d < 6; d++) list.push([x + DX[d], y + DY[d], z + DZ[d]]);
      const bucket = (p: number[]) => { const h = (Math.imul(p[1] + Math.imul(p[2], 31), 31) + p[0]) | 0; return (h ^ (h >>> 16)) & 15; };
      list.map((p, i) => [bucket(p), i, p] as [number, number, number[]]).sort((p, q) => p[0] - q[0] || p[1] - q[1]).forEach((e) => sim.updateNeighborsAt(e[2][0], e[2][1], e[2][2], this.wire));
    };
    /**
     * ExperimentalRedstoneWireEvaluator.updatePowerStrength: the wires that change are worked out first (those that lose
     * power all go dark, then those still fed light up again), each remembering the orientation it was reached with; then
     * they are set, and each tells its neighbours in the order of its orientation
     */
    const updateWireExp = (x0: number, y0: number, z0: number, incoming: number, shapeUpdateAround: boolean) => {
      const O = orientation;
      const init = O.withSideBias(O.withUp(incoming >= 0 ? incoming : O.random((n) => sim.random.nextIntB(n)), UP), O_LEFT);
      const key = (x: number, y: number, z: number) => x + ',' + y + ',' + z;
      // (Object2IntLinkedOpenHashMap: in the order the wires were reached, each with its orientation and power packed)
      const updated = new Map<string, { x: number; y: number; z: number; p: number }>();
      const off: number[][] = [], lit: number[][] = [];
      const queued = (q: number[][], x: number, y: number, z: number) => q.some((p) => p[0] === x && p[1] === y && p[2] === z);
      const setPower = (x: number, y: number, z: number, power: number, o: number) => {
        const e = updated.get(key(x, y, z));
        if (e) e.p = (e.p & ~15) | power; else updated.set(key(x, y, z), { x, y, z, p: (o << 4) | power });
      };
      // (getWireSignal: what the evaluation has given a wire so far, else its power)
      const wireSignal = (x: number, y: number, z: number, s: number) => { const e = updated.get(key(x, y, z)); return e ? e.p & 15 : wirePower(s); };
      const blockSignal = (x: number, y: number, z: number) => { this.wireSignals = false; const v = this.getBestNeighborSignal(x, y, z); this.wireSignals = true; return v; };
      const incomingWire = (x: number, y: number, z: number) => {
        let wire = 0;
        for (const d of HORIZONTAL) {
          const nx = x + DX[d], nz = z + DZ[d], ns = sim.get(nx, y, nz);
          wire = Math.max(wire, wireSignal(nx, y, nz, ns));
          if (conductor(ns) && !conductor(sim.get(x, y + 1, z))) wire = Math.max(wire, wireSignal(nx, y + 1, nz, sim.get(nx, y + 1, nz)));
          else if (!conductor(ns)) wire = Math.max(wire, wireSignal(nx, y - 1, nz, sim.get(nx, y - 1, nz)));
        }
        return Math.max(0, wire - 1);
      };
      const enqueue = (x: number, y: number, z: number, from: number, o: number, allowOff: boolean) => {
        const s = sim.get(x, y, z); if (sb[s] !== this.wire) return;
        const to = wireSignal(x, y, z, s);
        if (to < from - 1 && !queued(lit, x, y, z)) { lit.push([x, y, z]); setPower(x, y, z, to, o); }
        if (allowOff && to > from && !queued(off, x, y, z)) { off.push([x, y, z]); setPower(x, y, z, to, o); }
      };
      const propagate = (x: number, y: number, z: number, power: number, o: number, allowOff: boolean) => {
        for (const h of O.horizontal(o)) enqueue(x + DX[h], y, z + DZ[h], power, O.withFront(o, h), allowOff);
        for (const v of O.vertical(o)) {
          const oy = y + DY[v], solid = conductor(sim.get(x, oy, z));
          for (const h of O.horizontal(o)) {
            if (v === UP && !solid) enqueue(x + DX[h], oy, z + DZ[h], power, O.withFront(o, h), allowOff);
            else if (v === DOWN && !conductor(sim.get(x + DX[h], y, z + DZ[h]))) enqueue(x + DX[h], oy, z + DZ[h], power, O.withFront(o, h), allowOff);
          }
        }
      };
      // calculateCurrentChanges
      const s0 = sim.get(x0, y0, z0);
      if (sb[s0] === this.wire) { setPower(x0, y0, z0, wirePower(s0), init); off.push([x0, y0, z0]); }
      else propagate(x0, y0, z0, 0, init, true);
      while (off.length) {
        const [x, y, z] = off.shift()!, e = updated.get(key(x, y, z))!, o = e.p >> 4, old = e.p & 15;
        const block = blockSignal(x, y, z), wire = incomingWire(x, y, z), now = Math.max(block, wire);
        let set: number;
        if (now < old) { if (block > 0 && !queued(lit, x, y, z)) lit.push([x, y, z]); set = 0; } else set = now;
        if (set !== old) setPower(x, y, z, set, o);
        propagate(x, y, z, set, o, old > now);
      }
      while (lit.length) {
        const [x, y, z] = lit.shift()!, e = updated.get(key(x, y, z))!, old = e.p & 15;
        const now = Math.max(blockSignal(x, y, z), incomingWire(x, y, z)), o = e.p >> 4;
        if (now > old) setPower(x, y, z, now, o);
        propagate(x, y, z, now, o, false);
      }
      // the wires whose power changed are set (the first one may shape the wires around it), the rest let go
      let first = true;
      for (const [k, e] of updated) {
        const s = sim.get(e.x, e.y, e.z), power = e.p & 15;
        if (sb[s] === this.wire && wirePower(s) !== power) sim.setBlock(e.x, e.y, e.z, b.with(s, 'power', String(power)), !shapeUpdateAround || !first ? 2 | 128 : 2);
        else updated.delete(k);
        first = false;
      }
      // causeNeighborUpdates: each wire tells what it connects to (and what a solid block it feeds touches) in its order
      for (const e of updated.values()) {
        const o = e.p >> 4, s = sim.get(e.x, e.y, e.z);
        for (const d of O.directions(o)) {
          const side = d === UP || d === DOWN ? null : b.get(s, DIRN[d]);
          if (!(d === DOWN || (side !== null && side !== undefined && side !== 'none'))) continue;
          const nx = e.x + DX[d], ny = e.y + DY[d], nz = e.z + DZ[d], ns = sim.get(nx, ny, nz), no = O.withFrontPreserveUp(o, d);
          sim.neighborChangedWith(ns, nx, ny, nz, this.wire, no);
          if (conductor(ns)) for (const d2 of O.directions(no)) if (d2 !== OPP[d]) sim.neighborChanged(nx + DX[d2], ny + DY[d2], nz + DZ[d2], this.wire, O.withFrontPreserveUp(no, d2));
        }
      }
    };
    /** RedstoneWireBlock.updatePowerStrength: the experimental evaluator in a world with the redstone experiment */
    const updatePower = (s: number, x: number, y: number, z: number, o: number, shapeUpdateAround: boolean) => {
      if (sim.redstoneExperiments) updateWireExp(x, y, z, o, shapeUpdateAround); else updateWire(s, x, y, z);
    };
    const cornerChange = (x: number, y: number, z: number) => { if (sb[sim.get(x, y, z)] !== this.wire) return; sim.updateNeighborsAt(x, y, z, this.wire); around(x, y, z, this.wire); };
    const neighbouringWires = (x: number, y: number, z: number) => {
      for (const d of HORIZONTAL) cornerChange(x + DX[d], y, z + DZ[d]);
      for (const d of HORIZONTAL) { const tx = x + DX[d], tz = z + DZ[d]; cornerChange(tx, conductor(sim.get(tx, y, tz)) ? y + 1 : y - 1, tz); }
    };

    // doors, trapdoors and gates
    const doorUse = (prop: 'door' | 'trapdoor'): UseFn => (s, x, y, z) => {
      const e = extra(s); if (e.hand === false) return 0;
      const ns = sim.cycle(s, 'open'); sim.setBlock(x, y, z, ns, prop === 'door' ? 10 : 2);
      if (prop === 'trapdoor' && on(ns, 'waterlogged')) sim.fluidTick(x, y, z, 5);
      sim.sound(on(ns, 'open') ? e[prop + 'Open'] : e[prop + 'Close'], x, y, z, 1, openPitch());
      ge(on(ns, 'open') ? 'block_open' : 'block_close', x, y, z);
      return 1;
    };
    const playNote = (s: number, x: number, y: number, z: number) => {
      // NoteBlock.playNote and triggerEvent: mob heads sound under any block, the others need air above
      const ins = b.get(s, 'instrument')!, head = ins in HEAD_SOUNDS || ins === 'custom_head';
      if (!head && !(info.flags[sim.get(x, y + 1, z)] & F.AIR)) return;
      // (GameEvent.NOTE_BLOCK_PLAY, even when a custom head has no sound to make)
      ge('note_block_play', x, y, z);
      // (NoteBlock.getCustomSoundId: the sound of the head on top, at its own pitch; none, nothing plays)
      if (ins === 'custom_head') { const id = sim.noteSound?.(x, y + 1, z); if (id && sim.onSoundIn) sim.onSoundIn(id.replace(/^minecraft:/, ''), x + 0.5, y + 0.5, z + 0.5, 3, 1, 'record'); return; }
      if (head) sim.sound('block.note_block.imitate.' + HEAD_SOUNDS[ins], x, y, z, 3, 1);
      else { sim.sound('block.note_block.' + ins, x, y, z, 3, Math.pow(2.0, (+b.get(s, 'note')! - 12) / 12.0)); sim.event(2100, x, y, z, +b.get(s, 'note')!); }
    };
    const flipBulb = (s: number, x: number, y: number, z: number) => {
      const signal = this.hasNeighborSignal(x, y, z);
      if (signal === on(s, 'powered')) return;
      let ns = s;
      if (!on(s, 'powered')) { ns = sim.cycle(ns, 'lit'); sim.sound(on(ns, 'lit') ? 'block.copper_bulb.turn_on' : 'block.copper_bulb.turn_off', x, y, z); }
      sim.setBlock(x, y, z, b.with(ns, 'powered', bool(signal)), 3);
    };

    // containers: the contents are the engine's, the comparator reading and the redstone side are here
    const containerSignal = (s: number, x: number, y: number, z: number) => (sim.containerSignal ? sim.containerSignal(s, x, y, z) : 0);
    /** Containers.updateNeighboursAfterDestroy: comparators that read the container hear that it is gone */
    const outputGone = (s: number, x: number, y: number, z: number) => sim.updateNeighbourForOutputSignal(x, y, z, sb[s]);
    const container: Behaviour = { analog: containerSignal, onRemove: outputGone };
    const menu: UseFn = (s, x, y, z) => { sim.event(EV_MENU, x, y, z, s); return 1; };
    /** HopperBlock.checkPoweredState: a powered hopper is locked */
    const checkHopper = (s: number, x: number, y: number, z: number) => { const enabled = !this.hasNeighborSignal(x, y, z); if (enabled !== on(s, 'enabled')) sim.setBlock(x, y, z, b.with(s, 'enabled', bool(enabled)), 2); };
    const trapped = (x: number, y: number, z: number) => Math.min(15, Math.max(0, sim.openCount ? sim.openCount(x, y, z) : 0));
    const propIndex = (s: number, p: string) => { const q = b.props[sb[s]].find((e) => e[0] === p)!; return q[1].indexOf(b.get(s, p)!); };

    // tripwire: hooks at both ends of a line of string (TripWireHookBlock.calculateState)
    const HOOK = b.has('tripwire_hook') ? b.block('tripwire_hook') : -1, STRING = b.has('tripwire') ? b.block('tripwire') : -1;
    const hookNotify = (block: number, x: number, y: number, z: number, dir: number) => { const f = OPP[dir], o = sim.initialOrientation(f, UP); sim.updateNeighborsAt(x, y, z, block, o); sim.updateNeighborsAt(x + DX[f], y, z + DZ[f], block, o); };
    const hookSound = (x: number, y: number, z: number, attached: boolean, powered: boolean, wasAttached: boolean, wasPowered: boolean) => {
      if (powered && !wasPowered) { sim.sound('block.tripwire.click_on', x, y, z, 0.4, 0.6); ge('block_activate', x, y, z, null); }
      else if (!powered && wasPowered) { sim.sound('block.tripwire.click_off', x, y, z, 0.4, 0.5); ge('block_deactivate', x, y, z, null); }
      else if (attached && !wasAttached) { sim.sound('block.tripwire.attach', x, y, z, 0.4, 0.7); ge('block_attach', x, y, z, null); }
      else if (!attached && wasAttached) { sim.sound('block.tripwire.detach', x, y, z, 0.4, 1.2 / (r.nextFloat() * 0.2 + 0.9)); ge('block_detach', x, y, z, null); }
    };
    const hookRemoved = (s: number, x: number, y: number, z: number) => {
      const attached = on(s, 'attached'), powered = on(s, 'powered');
      if (attached || powered) calculateHook(x, y, z, s, true, false, -1, -1);
      if (powered) hookNotify(sb[s], x, y, z, facing(s));
    };
    const calculateHook = (x: number, y: number, z: number, s: number, destroyed: boolean, canUpdate: boolean, wireSource: number, wireSourceState: number) => {
      if (!b.hasProp(s, 'facing')) return;
      const dir = facing(s), wasAttached = b.hasProp(s, 'attached') && on(s, 'attached'), wasPowered = b.hasProp(s, 'powered') && on(s, 'powered'), block = sb[s];
      let attached = !destroyed, powered = false, receiver = 0; const wires: number[] = new Array(42).fill(-1);
      for (let i = 1; i < 42; i++) {
        let ws = sim.get(x + DX[dir] * i, y, z + DZ[dir] * i);
        if (sb[ws] === HOOK) { if (facing(ws) === OPP[dir]) receiver = i; break; }
        if (sb[ws] !== STRING && i !== wireSource) { wires[i] = -1; attached = false; continue; }
        if (i === wireSource && wireSourceState >= 0) ws = wireSourceState;
        const armed = !on(ws, 'disarmed');
        powered = powered || (armed && on(ws, 'powered'));
        wires[i] = ws;
        if (i === wireSource) { sim.scheduleBlockTick(x, y, z, block, 10); attached = attached && armed; }
      }
      attached = attached && receiver > 1; powered = powered && attached;
      const ns = b.with(b.with(b.id(b.names[block]), 'attached', bool(attached)), 'powered', bool(powered));
      if (receiver > 0) {
        const tx = x + DX[dir] * receiver, tz = z + DZ[dir] * receiver, opp = OPP[dir];
        sim.setBlock(tx, y, tz, b.with(ns, 'facing', DIRN[opp]), 3);
        hookNotify(block, tx, y, tz, opp);
        if (sb[sim.get(x, y, z)] !== HOOK) { hookRemoved(ns, x, y, z); return; }
        hookSound(tx, y, tz, attached, powered, wasAttached, wasPowered);
      }
      hookSound(x, y, z, attached, powered, wasAttached, wasPowered);
      if (!destroyed) { sim.setBlock(x, y, z, b.with(ns, 'facing', DIRN[dir]), 3); if (canUpdate) hookNotify(block, x, y, z, dir); }
      if (wasAttached !== attached) for (let i = 1; i < receiver; i++) {
        const wd = wires[i]; if (wd < 0) continue;
        const tx = x + DX[dir] * i, tz = z + DZ[dir] * i, ts = sim.get(tx, y, tz);
        if (sb[ts] === STRING || sb[ts] === HOOK) sim.setBlock(tx, y, tz, b.hasProp(wd, 'attached') ? b.with(wd, 'attached', bool(attached)) : wd, 3);
      }
    };
    this.hookPlaced = (s, x, y, z) => calculateHook(x, y, z, s, false, false, -1, -1);
    /** TripWireBlock.updateSource: the hooks to the south and to the west hear what the string is doing */
    const updateSource = (x: number, y: number, z: number, s: number) => {
      for (const dir of [3, 4]) for (let i = 1; i < 42; i++) {
        const tx = x + DX[dir] * i, tz = z + DZ[dir] * i, bs = sim.get(tx, y, tz);
        if (sb[bs] === HOOK) { if (facing(bs) === OPP[dir]) calculateHook(tx, y, tz, bs, false, true, i, s); break; }
        if (sb[bs] !== STRING) break;
      }
    };
    /** TripWireBlock.checkPressed: anything inside the string's shape holds it down */
    const checkString = (x: number, y: number, z: number, touched: boolean) => {
      let s = sim.get(x, y, z); if (sb[s] !== STRING) return;
      const was = on(s, 'powered'), sh = info.shapes[info.outline[s]];
      let pressed = touched;
      if (!touched && sh.length) pressed = sim.entityCount(x + sh[0], y + sh[1], z + sh[2], x + sh[3], y + sh[4], z + sh[5], false) > 0;
      if (pressed !== was) { s = b.with(s, 'powered', bool(pressed)); sim.setBlock(x, y, z, s, 3); updateSource(x, y, z, s); }
      if (pressed) sim.scheduleBlockTick(x, y, z, STRING, 10); else if (was) sim.scheduleBlockTick(x, y, z, STRING, 1);
    };
    /** DaylightDetectorBlock.updateSignalStrength */
    const daylight = (s: number, x: number, y: number, z: number) => {
      if (!sim.daylightInput) return;
      const input = sim.daylightInput(x, y, z); let target = input[0], angle = Math.fround(input[1] * Math.fround(Math.PI / 180));
      if (on(s, 'inverted')) target = 15 - target;
      else if (target > 0) {
        const offset = angle < Math.fround(Math.PI) ? 0 : Math.fround(Math.PI * 2);
        angle = Math.fround(angle + Math.fround(Math.fround(offset - angle) * Math.fround(0.2)));
        target = Math.round(Math.fround(target * cosT(angle)));
      }
      target = Math.min(15, Math.max(0, target));
      if (+b.get(s, 'power')! !== target) sim.setBlock(x, y, z, b.with(s, 'power', String(target)), 3);
    };
    this.daylight = daylight;
    /** SculkSensorBlock.updateNeighbours: the block itself and the one below it hear of a change */
    const sculkNeighbours = (s: number, x: number, y: number, z: number) => { sim.updateNeighborsAt(x, y, z, sb[s]); sim.updateNeighborsAt(x, y - 1, z, sb[s]); };
    /** SculkSensorBlock.deactivate: the cooldown of ten ticks */
    const sculkDeactivate = (s: number, x: number, y: number, z: number) => {
      sim.setBlock(x, y, z, b.with(b.with(s, 'sculk_sensor_phase', 'cooldown'), 'power', '0'), 3);
      sim.scheduleBlockTick(x, y, z, sb[s], 10); sculkNeighbours(s, x, y, z);
    };
    /**
     * SculkSensorBlock.activate: active with the power of the vibration for thirty ticks (ten for a calibrated one), the
     * neighbours told; the amethyst next to it resonates; the tendrils click (a game event of their own, and the sound)
     */
    this.sculkActivate = (x, y, z, power, freq, src) => {
      const s = sim.get(x, y, z); if (!info.isA(b.names[sb[s]], 'SculkSensorBlock')) return;
      sim.setBlock(x, y, z, b.with(b.with(s, 'sculk_sensor_phase', 'active'), 'power', String(power)), 3);
      sim.scheduleBlockTick(x, y, z, sb[s], b.hasProp(s, 'facing') ? 10 : 30); sculkNeighbours(s, x, y, z);
      // SculkSensorBlock.tryResonateVibration: amethyst on any side gives the vibration's frequency on, a note to match it
      for (let d = 0; d < 6; d++) {
        const rx = x + DX[d], ry = y + DY[d], rz = z + DZ[d], rs = sim.get(rx, ry, rz);
        if (!sim.rules.tag('vibration_resonators')[rs]) continue;
        ge('resonate_' + freq, rx, ry, rz, src, rs);
        sim.sound('block.amethyst_block.resonate', rx, ry, rz, 1, RESONANCE_PITCH[freq]);
      }
      ge('sculk_sensor_tendrils_clicking', x, y, z, src);
      if (!on(s, 'waterlogged')) sim.sound('block.sculk_sensor.clicking', x, y, z, 1, r.nextFloat() * 0.2 + 0.8);
    };
    /** SculkSensorBlock.getBackSignal (calibrated): the signal that comes in at its back */
    this.sculkBackSignal = (x, y, z) => { const s = sim.get(x, y, z); if (!b.hasProp(s, 'facing')) return 0; const o = OPP[facing(s)]; return this.getSignal(x + DX[o], y, z + DZ[o], o); };
    /** RedStoneOreBlock.interact: the ore lights up when it is touched */
    const touchOre = (s: number, x: number, y: number, z: number) => { sim.event(EV_SPARKLE, x, y, z, s); if (!on(s, 'lit')) sim.setBlock(x, y, z, b.with(s, 'lit', 'true'), 3); };
    this.touchOre = (x, y, z) => { const s = sim.get(x, y, z); if (info.isA(b.names[sb[s]], 'RedStoneOreBlock')) touchOre(s, x, y, z); };
    this.noteAttack = (x, y, z) => { const s = sim.get(x, y, z); if (!info.isA(b.names[sb[s]], 'NoteBlock')) return false; playNote(s, x, y, z); return true; };

    return {
      LeverBlock: {
        use: (s, x, y, z) => { const ns = sim.cycle(s, 'powered'); sim.setBlock(x, y, z, ns, 3); attachedNeighbours(ns, x, y, z); sim.sound('block.lever.click', x, y, z, 0.3, on(ns, 'powered') ? 0.6 : 0.5); ge(on(ns, 'powered') ? 'block_activate' : 'block_deactivate', x, y, z); return 1; },
        onRemove: removedWhilePowered, signal: powered15, direct: attachedDirect,
      },
      ButtonBlock: {
        use: (s, x, y, z) => {
          if (on(s, 'powered')) return 2;
          sim.setBlock(x, y, z, b.with(s, 'powered', 'true'), 3); attachedNeighbours(s, x, y, z);
          sim.scheduleBlockTick(x, y, z, sb[s], extra(s).ticks ?? 20); sim.sound(extra(s).buttonOn, x, y, z); ge('block_activate', x, y, z);
          return 1;
        },
        // the button pops back out, unless it is wooden and an arrow is stuck in it
        tick: (s, x, y, z) => { if (on(s, 'powered')) checkButton(s, x, y, z); },
        inside: (s, x, y, z) => { if (extra(s).plate === 'everything' && !on(s, 'powered')) checkButton(s, x, y, z); },
        onRemove: removedWhilePowered, signal: powered15, direct: attachedDirect,
      },
      PoweredBlock: { signal: () => 15 },
      // CrafterBlock: a rising signal crafts four ticks later; a falling one lets go of the trigger (and of the crafting look)
      CrafterBlock: {
        use: menu,
        neighbor: (s, x, y, z) => {
          const want = this.hasNeighborSignal(x, y, z), is = on(s, 'triggered');
          if (want && !is) { sim.scheduleBlockTick(x, y, z, sb[s], 4); sim.setBlock(x, y, z, b.with(s, 'triggered', 'true'), 2); }
          else if (!want && is) sim.setBlock(x, y, z, b.with(b.with(s, 'triggered', 'false'), 'crafting', 'false'), 2);
        },
        tick: (s, x, y, z) => sim.crafterCraft?.(s, x, y, z),
        analog: (_s, x, y, z) => (sim.crafterSignal ? sim.crafterSignal(x, y, z) : 0),
        onRemove: outputGone,
      },
      // CommandBlock: a change of power runs it (or starts it) a tick later, a comparator reads its success count, and a game
      // master who uses it opens its screen
      CommandBlock: {
        use: (_s, x, y, z) => (sim.commandBlock ? sim.commandBlock.use(x, y, z) : 0),
        neighbor: (_s, x, y, z) => sim.commandBlock?.neighbor(x, y, z, this.hasNeighborSignal(x, y, z)),
        tick: (s, x, y, z) => sim.commandBlock?.tick(s, x, y, z),
        analog: (_s, x, y, z) => (sim.commandBlock ? sim.commandBlock.signal(x, y, z) : 0),
      },
      // JigsawBlock: a game master who uses it opens its screen
      JigsawBlock: { use: (_s, x, y, z) => (sim.jigsawUse ? sim.jigsawUse(x, y, z) : 0) },
      // TestBlock: a signal coming on triggers it (not a start block, which instead powers what is round it once its test
      // starts); a game master who uses it opens its screen
      TestBlock: {
        use: (_s, x, y, z) => (sim.testBlock ? sim.testBlock.use(x, y, z) : 0),
        neighbor: (_s, x, y, z) => sim.testBlock?.neighbor(x, y, z, this.hasNeighborSignal(x, y, z)),
        signal: (_s, x, y, z) => (sim.testBlock ? sim.testBlock.signal(x, y, z) : 0),
        tick: (_s, x, y, z) => sim.testBlock?.tick(x, y, z),
      },
      // TestInstanceBlock: a game master who uses it opens its screen
      TestInstanceBlock: { use: (_s, x, y, z) => (sim.testInstanceUse ? sim.testInstanceUse(x, y, z) : 0) },
      // StructureBlock: a rising signal saves, loads or lets go of the template; a game master who uses it opens its screen
      StructureBlock: {
        use: (_s, x, y, z) => (sim.structureBlock ? sim.structureBlock.use(x, y, z) : 0),
        neighbor: (_s, x, y, z) => sim.structureBlock?.neighbor(x, y, z, this.hasNeighborSignal(x, y, z)),
      },
      // LecternBlock: a page turned powers it for two ticks, strongly into the block below (the block below hears of every
      // change); a comparator reads how far into its book it is open
      LecternBlock: {
        tick: (s, x, y, z) => { sim.setBlock(x, y, z, b.with(s, 'powered', 'false'), 3); sim.lecternBelow(s, x, y, z); },
        signal: powered15, direct: (s, _x, _y, _z, dir) => (dir === UP && on(s, 'powered') ? 15 : 0),
        analog: (s, x, y, z) => (on(s, 'has_book') && sim.lecternSignal ? sim.lecternSignal(x, y, z) : 0),
        onRemove: (s, x, y, z) => { if (on(s, 'powered')) sim.lecternBelow(s, x, y, z); },
      },
      RedstoneTorchBlock: {
        onPlace: (s, x, y, z) => torchNotify(s, x, y, z), onRemove: (s, x, y, z) => { if (!sim.movedByPiston) torchNotify(s, x, y, z); },
        tick: (s, x, y, z) => {
          const signal = torchInput(s, x, y, z);
          while (this.toggles.length && sim.gameTime - this.toggles[0].when > 60) this.toggles.shift();
          if (on(s, 'lit')) {
            if (signal) {
              sim.setBlock(x, y, z, b.with(s, 'lit', 'false'), 3);
              if (toggledTooOften(x, y, z, true)) { sim.event(1502, x, y, z); sim.scheduleBlockTick(x, y, z, sb[sim.get(x, y, z)], 160); }
            }
          } else if (!signal && !toggledTooOften(x, y, z, false)) sim.setBlock(x, y, z, b.with(s, 'lit', 'true'), 3);
        },
        neighbor: (s, x, y, z) => { if (on(s, 'lit') === torchInput(s, x, y, z) && !sim.willTickThisTick(x, y, z, sb[s])) sim.scheduleBlockTick(x, y, z, sb[s], 2); },
        signal: (s, _x, _y, _z, dir) => (dir !== UP && on(s, 'lit') ? 15 : 0),
        direct: (s, _x, _y, _z, dir) => (dir === DOWN && on(s, 'lit') ? 15 : 0),
      },
      RedstoneWallTorchBlock: { signal: (s, _x, _y, _z, dir) => (facing(s) !== dir && on(s, 'lit') ? 15 : 0) },
      RedstoneLampBlock: {
        neighbor: (s, x, y, z) => { const lit = on(s, 'lit'); if (lit !== this.hasNeighborSignal(x, y, z)) { if (lit) sim.scheduleBlockTick(x, y, z, sb[s], 4); else sim.setBlock(x, y, z, sim.cycle(s, 'lit'), 2); } },
        tick: (s, x, y, z) => { if (on(s, 'lit') && !this.hasNeighborSignal(x, y, z)) sim.setBlock(x, y, z, sim.cycle(s, 'lit'), 2); },
      },
      BasePressurePlateBlock: {
        tick: (s, x, y, z) => { const sig = plateSignal(s); if (sig > 0) checkPlate(s, x, y, z, sig); },
        inside: (s, x, y, z) => { if (plateSignal(s) === 0) checkPlate(s, x, y, z, 0); },
        onRemove: (s, x, y, z) => { if (!sim.movedByPiston && plateSignal(s) > 0) plateNeighbours(s, x, y, z); },
        signal: (s) => plateSignal(s), direct: (s, _x, _y, _z, dir) => (dir === UP ? plateSignal(s) : 0),
      },
      CopperBulbBlock: {
        onPlace: (s, x, y, z, old) => { if (sb[old] !== sb[s]) flipBulb(s, x, y, z); },
        neighbor: flipBulb, analog: (_s, x, y, z) => (on(sim.get(x, y, z), 'lit') ? 15 : 0),
      },
      CakeBlock: { analog: (s) => (7 - +b.get(s, 'bites')!) * 2 },
      CarvedPumpkinBlock: { onPlace: (s, x, y, z, old) => { if (sb[old] !== sb[s]) sim.onPumpkin?.(x, y, z); } },
      // what comparators read from blocks that show it in their state
      CandleCakeBlock: { analog: () => 14 }, ComposterBlock: {
        analog: (s) => +b.get(s, 'level')!,
        // the seventh layer ripens a second later into bone meal
        onPlace: (s, x, y, z) => { if (b.get(s, 'level') === '7') sim.blockTick(x, y, z, 20); },
        tick: (s, x, y, z) => { if (b.get(s, 'level') === '7') { sim.setBlock(x, y, z, b.with(s, 'level', '8'), 3); sim.sound('block.composter.ready', x, y, z, 1, 1); } },
      }, LayeredCauldronBlock: { analog: (s) => +b.get(s, 'level')! }, LavaCauldronBlock: { analog: () => 3 },
      BeehiveBlock: { analog: (s) => +b.get(s, 'honey_level')! }, EndPortalFrameBlock: { analog: (s) => (on(s, 'eye') ? 15 : 0) },
      RespawnAnchorBlock: { analog: (s) => Math.floor(Math.fround(Math.fround(+b.get(s, 'charges')! / 4) * 15)) }, CopperGolemStatueBlock: { analog: (s) => propIndex(s, 'copper_golem_pose') + 1, onRemove: outputGone },
      // and from containers
      ChestBlock: container, BarrelBlock: container, AbstractFurnaceBlock: container, BrewingStandBlock: container, ChiseledBookShelfBlock: container,
      // SculkSensorBlock and CalibratedSculkSensorBlock: the power of the vibration it took in, while active (a calibrated
      // one not out of its back); comparators read the vibration's frequency; the active time runs out into a cooldown
      SculkSensorBlock: {
        signal: (s, _x, _y, _z, dir) => (b.hasProp(s, 'facing') && facing(s) === dir ? 0 : +b.get(s, 'power')!),
        direct: (s, _x, _y, _z, dir) => (dir === UP ? +b.get(s, 'power')! : 0),
        analog: (s, x, y, z) => (b.get(s, 'sculk_sensor_phase') === 'active' && sim.sculkFrequency ? sim.sculkFrequency(x, y, z) : 0),
        tick: (s, x, y, z) => {
          const phase = b.get(s, 'sculk_sensor_phase');
          if (phase === 'active') { sculkDeactivate(s, x, y, z); return; }
          if (phase !== 'cooldown') return;
          sim.setBlock(x, y, z, b.with(s, 'sculk_sensor_phase', 'inactive'), 3);
          if (!on(s, 'waterlogged')) sim.sound('block.sculk_sensor.clicking_stop', x, y, z, 1, r.nextFloat() * 0.2 + 0.8);
        },
        onPlace: (s, x, y, z, old) => { if (sb[old] !== sb[s] && +b.get(s, 'power')! > 0 && !sim.hasScheduledTick(x, y, z, sb[s])) sim.setBlock(x, y, z, b.with(s, 'power', '0'), 18); },
        onRemove: (s, x, y, z) => { if (b.get(s, 'sculk_sensor_phase') === 'active') sculkNeighbours(s, x, y, z); },
      },
      // SculkShriekerBlock.tick: the shriek is over, and the block entity may answer it
      SculkShriekerBlock: { tick: (s, x, y, z) => { if (on(s, 'shrieking')) { sim.setBlock(x, y, z, b.with(s, 'shrieking', 'false'), 3); sim.shriekOver?.(x, y, z); } } },
      // SculkCatalystBlock.tick: the bloom fades
      SculkCatalystBlock: { tick: (s, x, y, z) => { if (on(s, 'bloom')) sim.setBlock(x, y, z, b.with(s, 'bloom', 'false'), 3); } },
      // CreakingHeartBlock: how near its creaking is (the block entity's own reading)
      CreakingHeartBlock: { analog: (s, x, y, z) => (sim.heartSignal ? sim.heartSignal(s, x, y, z) : 0), onRemove: outputGone },
      // DecoratedPotBlock (BlockContainerSingleItem): how full its one stack is
      DecoratedPotBlock: container,
      // TrappedChestBlock: a signal as strong as the number of players looking inside, strong into the block below
      TrappedChestBlock: { signal: (_s, x, y, z) => trapped(x, y, z), direct: (_s, x, y, z, dir) => (dir === UP ? trapped(x, y, z) : 0) },
      // JukeboxBlock: full power on every side while a song plays; comparators read which disc it is
      JukeboxBlock: {
        signal: (_s, x, y, z) => (sim.jukeboxSignal ? sim.jukeboxSignal(x, y, z, false) : 0),
        analog: (_s, x, y, z) => (sim.jukeboxSignal ? sim.jukeboxSignal(x, y, z, true) : 0), onRemove: outputGone,
        // JukeboxBlock.neighborChanged (26.4): playlist mode follows the chest over it
        neighbor: (s, x, y, z) => {
          const on = inPlaylistMode(sim.blocks, sim.info, (n) => sim.rules.tag(n), (a, b2, c) => sim.get(a, b2, c), x, y, z);
          if ((sim.blocks.get(s, 'playlist_mode') === 'true') !== on) sim.setBlock(x, y, z, sim.blocks.with(s, 'playlist_mode', on ? 'true' : 'false'), 2);
        },
      },
      DispenserBlock: {
        use: menu, analog: containerSignal, onRemove: outputGone,
        // power next to it or next to the block above: one item goes out four ticks later
        neighbor: (s, x, y, z) => {
          const should = this.hasNeighborSignal(x, y, z) || this.hasNeighborSignal(x, y + 1, z), is = on(s, 'triggered');
          if (should && !is) { sim.scheduleBlockTick(x, y, z, sb[s], 4); sim.setBlock(x, y, z, b.with(s, 'triggered', 'true'), 2); }
          else if (!should && is) sim.setBlock(x, y, z, b.with(s, 'triggered', 'false'), 2);
        },
        tick: (s, x, y, z) => { if (sim.onDispense) sim.onDispense(s, x, y, z); },
      },
      HopperBlock: {
        use: menu, analog: containerSignal, onRemove: outputGone,
        onPlace: (s, x, y, z, old) => { if (sb[old] !== sb[s]) checkHopper(s, x, y, z); },
        neighbor: checkHopper,
      },
      DoorBlock: {
        use: doorUse('door'),
        neighbor: (s, x, y, z, block) => {
          const signal = this.hasNeighborSignal(x, y, z) || this.hasNeighborSignal(x, y + (b.get(s, 'half') === 'lower' ? 1 : -1), z);
          if (block === sb[s] || signal === on(s, 'powered')) return;
          if (signal !== on(s, 'open')) { const e = extra(s); sim.sound(signal ? e.doorOpen : e.doorClose, x, y, z, 1, openPitch()); ge(signal ? 'block_open' : 'block_close', x, y, z, null); }
          sim.setBlock(x, y, z, b.with(b.with(s, 'powered', bool(signal)), 'open', bool(signal)), 2);
        },
      },
      TrapDoorBlock: {
        use: doorUse('trapdoor'),
        neighbor: (s, x, y, z) => {
          const signal = this.hasNeighborSignal(x, y, z);
          if (signal === on(s, 'powered')) return;
          let ns = s;
          if (on(s, 'open') !== signal) { ns = b.with(ns, 'open', bool(signal)); const e = extra(s); sim.sound(signal ? e.trapdoorOpen : e.trapdoorClose, x, y, z, 1, openPitch()); ge(signal ? 'block_open' : 'block_close', x, y, z, null); }
          sim.setBlock(x, y, z, b.with(ns, 'powered', bool(signal)), 2);
          if (on(ns, 'waterlogged')) sim.fluidTick(x, y, z, 5);
        },
      },
      FenceGateBlock: {
        use: (s, x, y, z, ctx) => {
          let ns = s;
          if (on(s, 'open')) ns = b.with(s, 'open', 'false');
          else {
            // a gate swings away from the player
            if (b.get(s, 'facing') === DIRN[OPP[ctx.facing]]) ns = b.with(ns, 'facing', DIRN[ctx.facing]);
            ns = b.with(ns, 'open', 'true');
          }
          sim.setBlock(x, y, z, ns, 10);
          const e = extra(s); sim.sound(on(ns, 'open') ? e.gateOpen : e.gateClose, x, y, z, 1, openPitch());
          ge(on(ns, 'open') ? 'block_open' : 'block_close', x, y, z);
          return 1;
        },
        neighbor: (s, x, y, z) => {
          const has = this.hasNeighborSignal(x, y, z);
          if (on(s, 'powered') === has) return;
          sim.setBlock(x, y, z, b.with(b.with(s, 'powered', bool(has)), 'open', bool(has)), 2);
          if (on(s, 'open') !== has) { const e = extra(s); sim.sound(has ? e.gateOpen : e.gateClose, x, y, z, 1, openPitch()); ge(has ? 'block_open' : 'block_close', x, y, z, null); }
        },
      },
      // TntBlock: a redstone signal lights the fuse, when the block is put next to one and when one arrives
      TntBlock: {
        onPlace: (s, x, y, z, old) => { if (sb[old] !== sb[s] && this.hasNeighborSignal(x, y, z) && sim.onPrime?.(x, y, z)) sim.setBlock(x, y, z, 0, 3); },
        neighbor: (_s, x, y, z) => { if (this.hasNeighborSignal(x, y, z) && sim.onPrime?.(x, y, z)) sim.setBlock(x, y, z, 0, 3); },
      },
      NoteBlock: {
        // NoteBlock.useWithoutItem: the note goes up a step and plays (the tune_noteblock statistic)
        use: (s, x, y, z) => { const ns = sim.cycle(s, 'note'); sim.setBlock(x, y, z, ns, 3); playNote(ns, x, y, z); sim.statBy(sim.actor, 'tune_noteblock'); return 1; },
        neighbor: (s, x, y, z) => {
          const signal = this.hasNeighborSignal(x, y, z);
          if (signal === on(s, 'powered')) return;
          if (signal) playNote(s, x, y, z);
          sim.setBlock(x, y, z, b.with(s, 'powered', bool(signal)), 3);
        },
      },
      DaylightDetectorBlock: {
        use: (s, x, y, z) => { const ns = sim.cycle(s, 'inverted'); sim.setBlock(x, y, z, ns, 2); ge('block_change', x, y, z, sim.actor, ns); daylight(ns, x, y, z); return 1; },
        signal: (s) => +b.get(s, 'power')!,
      },
      // TargetBlock: the signal of a hit lasts 20 ticks for arrows and 8 for anything else that is thrown
      // LightningRodBlock: a strike powers it for eight ticks, strongly into the block it is fixed to
      LightningRodBlock: {
        signal: powered15, direct: (s, _x, _y, _z, dir) => (on(s, 'powered') && facing(s) === dir ? 15 : 0),
        tick: (s, x, y, z) => { sim.setBlock(x, y, z, b.with(s, 'powered', 'false'), 3); this.rodNeighbours(s, x, y, z); },
        onPlace: (s, x, y, z, old) => {
          if (sb[old] === sb[s]) return;
          this.rods.set(x + ',' + y + ',' + z, [x, y, z]);
          if (on(s, 'powered') && !sim.hasScheduledTick(x, y, z, sb[s])) sim.scheduleBlockTick(x, y, z, sb[s], 8);
        },
        onRemove: (s, x, y, z) => { this.rods.delete(x + ',' + y + ',' + z); if (on(s, 'powered')) this.rodNeighbours(s, x, y, z); },
      },
      TargetBlock: {
        signal: (s) => +b.get(s, 'power')!,
        tick: (s, x, y, z) => { if (+b.get(s, 'power')! !== 0) sim.setBlock(x, y, z, b.with(s, 'power', '0'), 3); },
        onPlace: (s, x, y, z, old) => { if (sb[old] !== sb[s] && +b.get(s, 'power')! > 0 && !sim.hasScheduledTick(x, y, z, sb[s])) sim.setBlock(x, y, z, b.with(s, 'power', '0'), 18); },
      },
      TripWireHookBlock: {
        tick: (s, x, y, z) => calculateHook(x, y, z, s, false, true, -1, -1),
        onRemove: (s, x, y, z) => { if (!sim.movedByPiston) hookRemoved(s, x, y, z); },
        signal: powered15, direct: (s, _x, _y, _z, dir) => (on(s, 'powered') && facing(s) === dir ? 15 : 0),
      },
      TripWireBlock: {
        onPlace: (s, x, y, z, old) => { if (sb[old] !== sb[s]) updateSource(x, y, z, s); },
        onRemove: (s, x, y, z) => { if (!sim.movedByPiston) updateSource(x, y, z, b.with(s, 'powered', 'true')); },
        inside: (s, x, y, z) => { if (!on(s, 'powered') && !sim.hasScheduledTick(x, y, z, STRING)) checkString(x, y, z, true); },
        tick: (_s, x, y, z) => { if (on(sim.get(x, y, z), 'powered')) checkString(x, y, z, false); },
      },
      // BellBlock: a signal that arrives rings the bell towards the way it faces
      BellBlock: {
        neighbor: (s, x, y, z) => {
          const signal = this.hasNeighborSignal(x, y, z);
          if (signal === on(s, 'powered')) return;
          if (signal) { sim.event(EV_BELL, x, y, z, facing(s)); sim.sound('block.bell.use', x, y, z, 2, 1); ge('block_change', x, y, z, null); }
          sim.setBlock(x, y, z, b.with(s, 'powered', bool(signal)), 3);
        },
      },
      RedStoneOreBlock: { use: (s, x, y, z, ctx) => { touchOre(s, x, y, z); return ctx.holdsBlock ? 0 : 1; } },
      DiodeBlock: {
        tick: (s, x, y, z) => {
          if (comparator(s)) { refreshComparator(s, x, y, z); return; }
          if (locked(s, x, y, z)) return;
          const isOn = on(s, 'powered'), should = shouldTurnOn(s, x, y, z);
          if (isOn && !should) sim.setBlock(x, y, z, b.with(s, 'powered', 'false'), 2);
          else if (!isOn) { sim.setBlock(x, y, z, b.with(s, 'powered', 'true'), 2); if (!should) sim.scheduleBlockTick(x, y, z, sb[s], delay(s), VERY_HIGH); }
        },
        neighbor: (s, x, y, z) => {
          if (!sim.rules.canSurvive(s, x, y, z, sim)) {
            sim.dropResources(s, x, y, z); this.comparatorOut.delete(this.outKey(x, y, z));
            sim.setBlock(x, y, z, sim.legacyBlock(info.fluid[s]), 3); around(x, y, z, sb[s]);
            return;
          }
          if (comparator(s)) {
            // ComparatorBlock.checkTickOnNeighbor
            if (sim.willTickThisTick(x, y, z, sb[s])) return;
            const out = calcOutput(s, x, y, z), old = this.comparatorOutput(s, x, y, z, () => out);
            if (out !== old || on(s, 'powered') !== shouldTurnOn(s, x, y, z)) sim.scheduleBlockTick(x, y, z, sb[s], 2, prioritize(s, x, y, z) ? HIGH : NORMAL);
            return;
          }
          if (locked(s, x, y, z)) return;
          const isOn = on(s, 'powered');
          if (isOn !== shouldTurnOn(s, x, y, z) && !sim.willTickThisTick(x, y, z, sb[s])) sim.scheduleBlockTick(x, y, z, sb[s], delay(s), prioritize(s, x, y, z) ? EXTREMELY_HIGH : isOn ? VERY_HIGH : HIGH);
        },
        onPlace: (s, x, y, z) => inFront(s, x, y, z),
        onRemove: (s, x, y, z) => { this.comparatorOut.delete(this.outKey(x, y, z)); if (!sim.movedByPiston) inFront(s, x, y, z); },
        signal: diodeSignal, direct: diodeSignal,
      },
      RepeaterBlock: { use: (s, x, y, z) => { sim.setBlock(x, y, z, sim.cycle(s, 'delay'), 3); return 1; } },
      ComparatorBlock: {
        use: (s, x, y, z) => {
          const ns = sim.cycle(s, 'mode'); sim.sound('block.comparator.click', x, y, z, 0.3, b.get(ns, 'mode') === 'subtract' ? 0.55 : 0.5);
          sim.setBlock(x, y, z, ns, 2);
          if (sb[sim.get(x, y, z)] === sb[s]) refreshComparator(ns, x, y, z);
          return 1;
        },
      },
      ObserverBlock: {
        tick: (s, x, y, z) => {
          if (on(s, 'powered')) sim.setBlock(x, y, z, b.with(s, 'powered', 'false'), 2);
          else { sim.setBlock(x, y, z, b.with(s, 'powered', 'true'), 2); sim.scheduleBlockTick(x, y, z, sb[s], 2); }
          inFront(s, x, y, z, -1);
        },
        onPlace: (s, x, y, z, old) => {
          if (sb[old] === sb[s] || !on(s, 'powered') || sim.hasScheduledTick(x, y, z, sb[s])) return;
          const ns = b.with(s, 'powered', 'false'); sim.setBlock(x, y, z, ns, 18); inFront(ns, x, y, z, -1);
        },
        onRemove: (s, x, y, z) => { if (on(s, 'powered') && sim.hasScheduledTick(x, y, z, sb[s])) inFront(b.with(s, 'powered', 'false'), x, y, z, -1); },
        signal: (s, _x, _y, _z, dir) => (facing(s) === dir && on(s, 'powered') ? 15 : 0),
        direct: (s, _x, _y, _z, dir) => (facing(s) === dir && on(s, 'powered') ? 15 : 0),
      },
      RedstoneWireBlock: {
        onPlace: (s, x, y, z, old) => {
          if (sb[old] === sb[s]) return;
          updatePower(s, x, y, z, -1, true);
          for (const d of VERTICAL) sim.updateNeighborsAt(x, y + DY[d], z, this.wire);
          neighbouringWires(x, y, z);
        },
        onRemove: (s, x, y, z) => { if (sim.movedByPiston) return; around(x, y, z, this.wire); updatePower(s, x, y, z, -1, false); neighbouringWires(x, y, z); },
        neighbor: (s, x, y, z, block, o) => {
          // (the experimental evaluator has already told the wires it changed: what one wire says to another is passed over)
          if (block === this.wire && sim.redstoneExperiments) return;
          if (sim.rules.canSurvive(s, x, y, z, sim)) updatePower(s, x, y, z, o, false);
          else { sim.dropResources(s, x, y, z); sim.setBlock(x, y, z, sim.legacyBlock(info.fluid[s]), 3); }
        },
        signal: (s, x, y, z, dir) => {
          if (!this.wireSignals || dir === DOWN) return 0;
          const power = +b.get(s, 'power')!;
          if (power === 0) return 0;
          return dir !== UP && b.get(shapes.wireState(s, x, y, z, sim), DIRN[OPP[dir]]) === 'none' ? 0 : power;
        },
        direct: (s, x, y, z, dir) => {
          if (!this.wireSignals || dir === DOWN) return 0;
          const power = +b.get(s, 'power')!;
          if (power === 0) return 0;
          return dir !== UP && b.get(shapes.wireState(s, x, y, z, sim), DIRN[OPP[dir]]) === 'none' ? 0 : power;
        },
        // diagonal wires one step up or down hear about a wire that appeared, vanished or turned
        indirect: (s, x, y, z, flags, limit) => {
          for (const d of HORIZONTAL) {
            if (b.get(s, DIRN[d]) === 'none') continue;
            const nx = x + DX[d], nz = z + DZ[d];
            if (sb[sim.get(nx, y, nz)] === this.wire) continue;
            for (const dy of [-1, 1]) {
              if (sb[sim.get(nx, y + dy, nz)] !== this.wire) continue;
              const o = OPP[d], px = nx + DX[o], pz = nz + DZ[o];
              sim.neighborShapeChanged(o, nx, y + dy, nz, sim.get(px, y + dy, pz), flags, limit);
            }
          }
        },
        use: (s, x, y, z) => {
          // a lone wire toggles between a dot and a cross
          const cross = shapes.wireCross(s);
          if (!cross && !shapes.wireDot(s)) return 0;
          const ns = shapes.wireState(b.with(cross ? b.id('redstone_wire') : shapes.wireCrossState, 'power', b.get(s, 'power')!), x, y, z, sim);
          if (ns === s) return 0;
          sim.setBlock(x, y, z, ns, 3);
          // updatesOnShapeChange (with an orientation of its own under the redstone experiment)
          const o = sim.initialOrientation(-1, UP);
          for (const d of HORIZONTAL) {
            const rx = x + DX[d], rz = z + DZ[d];
            if ((b.get(s, DIRN[d]) !== 'none') !== (b.get(ns, DIRN[d]) !== 'none') && conductor(sim.get(rx, y, rz))) sim.updateNeighborsAtExceptFromFacing(rx, y, rz, this.wire, OPP[d], o >= 0 ? orientation.withFront(o, d) : -1);
          }
          return 1;
        },
      },
    };
  }
  /** BlockItem placement of blocks whose first state depends on power (lamps, doors, gates, repeaters, wire) */
  placementState(s: number, x: number, y: number, z: number): number {
    const sim = this.sim, b = sim.blocks, name = b.names[b.stateBlock[s]], is = (c: string) => sim.info.isA(name, c), bool = (v: boolean) => (v ? 'true' : 'false');
    if (is('RedstoneWireBlock')) return sim.shapes.wireState(sim.shapes.wireCrossState, x, y, z, sim);
    if (is('RedstoneLampBlock')) return b.with(s, 'lit', bool(this.hasNeighborSignal(x, y, z)));
    if (is('DoorBlock')) { const p = this.hasNeighborSignal(x, y, z) || this.hasNeighborSignal(x, y + 1, z); return b.with(b.with(s, 'powered', bool(p)), 'open', bool(p)); }
    if (is('TrapDoorBlock') || is('FenceGateBlock')) { const p = this.hasNeighborSignal(x, y, z); return b.with(b.with(s, 'powered', bool(p)), 'open', bool(p)); }
    if (is('RepeaterBlock')) return b.with(s, 'locked', bool(sim.shapes.repeaterLocked(s, x, y, z, sim)));
    // AbstractSkullBlock.getStateForPlacement: a head placed by power works its mouth
    if (is('AbstractSkullBlock')) return b.with(s, 'powered', bool(this.hasNeighborSignal(x, y, z)));
    // ShelfBlock.getStateForPlacement: powered when it is placed by power
    if (is('ShelfBlock')) return sim.shelves.placement(s, x, y, z);
    // CrafterBlock.getStateForPlacement: triggered when it is placed by power
    if (is('CrafterBlock')) return b.with(s, 'triggered', bool(this.hasNeighborSignal(x, y, z)));
    return s;
  }
  /** Block.setPlacedBy for diodes: a repeater or comparator placed next to power turns on one tick later */
  placed(s: number, x: number, y: number, z: number) {
    const sim = this.sim, b = sim.blocks, blk = b.stateBlock[s];
    if (sim.info.isA(b.names[blk], 'DiodeBlock') && this.diodeShouldTurnOn(s, x, y, z)) sim.scheduleBlockTick(x, y, z, blk, 1);
    // CrafterBlock.setPlacedBy: placed by power, it crafts four ticks later
    if (sim.info.isA(b.names[blk], 'CrafterBlock') && b.get(s, 'triggered') === 'true') sim.scheduleBlockTick(x, y, z, blk, 4);
    // TripWireHookBlock.setPlacedBy: the hook looks for string and a partner
    if (sim.info.isA(b.names[blk], 'TripWireHookBlock')) this.hookPlaced(s, x, y, z);
  }
}
