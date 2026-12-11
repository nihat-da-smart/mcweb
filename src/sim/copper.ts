// WeatheringCopper: the copper blocks that age in four stages (unaffected, exposed, weathered, oxidized) and the step from
// one stage to the next or back (WeatheringCopper.NEXT_BY_BLOCK and PREVIOUS_BY_BLOCK over the WeatheringCopperCollections).
// Waxed copper is no WeatheringCopper: it keeps its stage.
import type { Blocks } from '../shared/blocks';
import type { StateInfo } from '../shared/stateinfo';

const PREFIX = ['', 'exposed_', 'weathered_', 'oxidized_'];

export class Copper {
  /** per block: its WeatherState (0 to 3) when it is a WeatheringCopper, else -1 */
  readonly age: Int8Array;
  /** per block: the block of the next stage, of the stage before and of the first one (-1: none) */
  private next: Int32Array; private prev: Int32Array; private first: Int32Array;
  constructor(private b: Blocks, info: StateInfo) {
    const n = b.names.length;
    this.age = new Int8Array(n).fill(-1); this.next = new Int32Array(n).fill(-1); this.prev = new Int32Array(n).fill(-1); this.first = new Int32Array(n).fill(-1);
    for (let i = 0; i < n; i++) {
      const name = b.names[i];
      if (!(info.blockData.get(name)?.cls ?? []).some((c) => c.startsWith('Weathering'))) continue;
      const a = name.startsWith('exposed_') ? 1 : name.startsWith('weathered_') ? 2 : name.startsWith('oxidized_') ? 3 : 0;
      this.age[i] = a;
    }
    // (the block of copper is copper_block when new and exposed_copper after: the stages share the name without the prefix)
    const stem = (i: number) => { const name = b.names[i], a = this.age[i]; const s = name.slice(PREFIX[a].length); return a === 0 && s === 'copper_block' ? 'copper' : s; };
    const named = (a: number, s: string) => { const name = a === 0 && s === 'copper' ? 'copper_block' : PREFIX[a] + s; return b.has(name) && this.age[b.block(name)] === a ? b.block(name) : -1; };
    for (let i = 0; i < n; i++) {
      const a = this.age[i]; if (a < 0) continue;
      const s = stem(i);
      if (a < 3) this.next[i] = named(a + 1, s);
      if (a > 0) this.prev[i] = named(a - 1, s);
      this.first[i] = named(0, s);
    }
  }
  /** the state of a stage on (getNext), back (getPrevious) or the first one (getFirst), with the same properties; -1 when there is none */
  nextState(s: number): number { return this.withProps(this.next[this.b.stateBlock[s]], s); }
  prevState(s: number): number { return this.withProps(this.prev[this.b.stateBlock[s]], s); }
  firstState(s: number): number { return this.withProps(this.first[this.b.stateBlock[s]], s); }
  /** the WeatherState of a state, -1 when it is no WeatheringCopper */
  ageOf(s: number): number { return this.age[this.b.stateBlock[s]]; }
  /** HoneycombItem.WAX_OFF_BY_BLOCK holds the block: waxed copper of some stage */
  waxed(s: number): boolean { const name = this.b.name(s); return name.startsWith('waxed_') && this.b.has(name.slice(6)) && this.age[this.b.block(name.slice(6))] >= 0; }
  private withProps(block: number, s: number): number { return block < 0 ? -1 : this.b.withPropertiesOf(this.b.base[block], s); }
}
