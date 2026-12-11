// The needles of compasses and the clock (CompassAngleState, Time, NeedleDirectionHelper over RangeSelectItemModel): the
// frame an item shows, from where it is and which way its holder faces. Each node of the item model keeps its own wobbler,
// as each property of the game's item models does, and moves it once a game tick.
import type { AssetsJson, NeedleNode } from '../shared/models';
import type { ItemStack } from './items';

const f = Math.fround;
/** Mth.positiveModulo for floats */
const posMod = (x: number, m: number) => f(f(f(x % m) + m) % m);

/** NeedleDirectionHelper.Wobbler: eases toward where it should point, swinging a little past it (or follows at once) */
class Wobbler {
  rotation = 0; private delta = 0; private last = -1;
  constructor(private factor: number, private wobble: boolean) {}
  shouldUpdate(t: number) { return !this.wobble || this.last !== t; }
  update(t: number, target: number) {
    if (!this.wobble) { this.rotation = target; return; }
    this.last = t;
    const d = f(posMod(f(f(target - this.rotation) + 0.5), 1) - 0.5);
    this.delta = f(f(this.delta + f(d * 0.1)) * this.factor);
    this.rotation = posMod(f(this.rotation + this.delta), 1);
  }
}

/** ItemOwner: where the item is and which way it faces (getVisualRotationYInDegrees); the local player wobbles its needle */
export interface NeedleOwner { x: number; y: number; z: number; yaw: number; local: boolean }
/** what the needles read of the world */
export interface NeedleWorld {
  gameTime: number; dim: string;
  /** the world spawn (LevelData.getRespawnData), in the overworld */
  spawn: [number, number, number] | null;
  /** Player.getLastDeathLocation */
  lastDeath: { dim: string; pos: [number, number, number] } | null;
  /** EnvironmentAttributes.SUN_ANGLE in degrees, and the index of MOON_PHASE */
  sunAngle(): number; moonPhase(): number;
}
type Range = Extract<NeedleNode, { range: string }>;

export class Needles {
  private states = new WeakMap<object, { a: Wobbler; b: Wobbler }>();
  constructor(private assets: AssetsJson, private world: () => NeedleWorld) {}
  /** the look of a stack with a needle (-100 less the frame), or -1 for one without */
  variant(st: ItemStack, owner: NeedleOwner, seed = 0): number {
    const node = this.assets.items?.[st.id]?.needle; if (!node) return -1;
    const fr = this.pick(node, st, owner, this.world(), seed);
    return fr < 0 ? -1 : -100 - fr;
  }
  private pick(n: NeedleNode, st: ItemStack, o: NeedleOwner, w: NeedleWorld, seed: number): number {
    if ('frame' in n) return n.frame;
    // ConditionalItemModel on has_component (a compass with a lodestone tracker, whether it still has a target or not)
    if ('component' in n) return this.pick(n.component === 'lodestone_tracker' && st.lodestone ? n.on_true : n.on_false, st, o, w, seed);
    // SelectItemModel on context_dimension
    if ('dimension' in n) return this.pick(n.dimension[w.dim] ?? n.fallback, st, o, w, seed);
    // RangeSelectItemModel: the last threshold at or under the value
    const v = f((n.range === 'compass' ? this.compass(n, st, o, w, seed) : this.time(n, w)) * n.scale);
    if (Number.isNaN(v)) return n.fallback;
    let i = -1; for (let k = 0; k < n.thresholds.length && n.thresholds[k] <= v; k++) i = k;
    return i < 0 ? n.fallback : n.frames[i];
  }
  private state(n: object, factor: number, wobble: boolean) {
    let s = this.states.get(n); if (!s) this.states.set(n, (s = { a: new Wobbler(factor, wobble), b: new Wobbler(factor, wobble) }));
    return s;
  }
  /** CompassAngleState: toward the target, or spinning where there is none in this dimension */
  private compass(n: Range, st: ItemStack, o: NeedleOwner, w: NeedleWorld, seed: number): number {
    const s = this.state(n, 0.8, n.wobble), t = w.gameTime;
    const target = n.target === 'spawn' ? (w.spawn ? { dim: 'minecraft:overworld', pos: w.spawn } : null)
      : n.target === 'lodestone' ? (st.lodestone?.pos ? { dim: st.lodestone.dim, pos: st.lodestone.pos } : null)
      : n.target === 'recovery' && o.local ? w.lastDeath : null;
    const d = target ? (target.pos[0] + 0.5 - o.x) ** 2 + (target.pos[1] + 0.5 - o.y) ** 2 + (target.pos[2] + 0.5 - o.z) ** 2 : 0;
    if (!target || target.dim !== w.dim || d < f(1e-5)) {
      if (s.b.shouldUpdate(t)) s.b.update(t, f(Math.random()));
      return posMod(f(s.b.rotation + f(Math.imul(seed, 1327217883) / 2.1474836e9)), 1);
    }
    const angle = f(Math.atan2(target.pos[2] + 0.5 - o.z, target.pos[0] + 0.5 - o.x) / f(Math.PI * 2)), yaw = posMod(f(o.yaw / 360), 1);
    if (o.local) {
      if (s.a.shouldUpdate(t)) s.a.update(t, f(0.5 - f(yaw - 0.25)));
      return posMod(f(angle + s.a.rotation), 1);
    }
    return posMod(f(0.5 - f(f(yaw - 0.25) - angle)), 1);
  }
  /** Time: the sun's angle (or the moon's phase, or chance) as a share of a turn */
  private time(n: Range, w: NeedleWorld): number {
    const s = this.state(n, 0.9, n.wobble), t = w.gameTime;
    const target = n.source === 'daytime' ? f(w.sunAngle() / 360) : n.source === 'moon_phase' ? f(w.moonPhase() / 8) : f(Math.random());
    if (s.a.shouldUpdate(t)) s.a.update(t, target);
    return s.a.rotation;
  }
}
