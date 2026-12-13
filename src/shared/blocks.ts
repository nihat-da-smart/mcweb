// Block state registry with the game's global state ids.
export type StateDef = string | { id?: string; Name?: string; properties?: Record<string, string>; Properties?: Record<string, string> };
export interface BlocksJson { blocks: [string, number, number, [string, string[]][], string][]; }

export class Blocks {
  names: string[] = []; base: Int32Array; defOff: Int32Array; props: [string, string[]][][] = []; kind: string[] = [];
  stateBlock: Uint16Array; stateCount: number;
  private byName = new Map<string, number>();
  constructor(json: BlocksJson) {
    const n = json.blocks.length;
    this.base = new Int32Array(n); this.defOff = new Int32Array(n);
    let total = 0;
    const count = (b: BlocksJson['blocks'][number]) => b[3].reduce((m: number, p: [string, string[]]) => m * p[1].length, 1);
    json.blocks.forEach((b, i) => {
      this.names.push(b[0]); this.base[i] = b[1]; this.defOff[i] = b[2]; this.props.push(b[3]); this.kind.push(b[4]); this.byName.set(b[0], i);
      total = Math.max(total, b[1] + count(b));
    });
    this.stateCount = total; this.stateBlock = new Uint16Array(total);
    json.blocks.forEach((b, i) => { this.stateBlock.fill(i, b[1], b[1] + count(b)); });
  }
  count(block: number): number { return this.props[block].reduce((m: number, p: [string, string[]]) => m * p[1].length, 1); }
  block(name: string): number { const i = this.byName.get(name.startsWith('minecraft:') ? name.slice(10) : name); if (i === undefined) throw new Error('unknown block ' + name); return i; }
  has(name: string) { return this.byName.has(name.startsWith('minecraft:') ? name.slice(10) : name); }
  /** default state id of a block, optionally with some properties overridden */
  id(name: string, props?: Record<string, string>): number {
    const b = this.block(name); let s = this.base[b] + this.defOff[b];
    if (props) for (const k in props) s = this.with(s, k, String(props[k]));
    return s;
  }
  parse(def: StateDef): number {
    if (typeof def === 'string') {
      // "name[key=value,...]" (BlockStateParser without block entity data)
      const i = def.indexOf('[');
      if (i < 0) return this.id(def);
      const props: Record<string, string> = {};
      for (const kv of def.slice(i + 1, def.lastIndexOf(']')).split(',')) { const e = kv.indexOf('='); if (e > 0) props[kv.slice(0, e).trim()] = kv.slice(e + 1).trim(); }
      return this.id(def.slice(0, i), props);
    }
    return this.id((def.id ?? def.Name)!, def.properties ?? def.Properties);
  }
  name(state: number): string { return this.names[this.stateBlock[state]]; }
  is(state: number, name: string): boolean { return this.names[this.stateBlock[state]] === name; }
  get(state: number, prop: string): string | undefined {
    const b = this.stateBlock[state], ps = this.props[b]; let off = state - this.base[b];
    for (let i = ps.length - 1; i >= 0; i--) { const n = ps[i][1].length, v = off % n; if (ps[i][0] === prop) return ps[i][1][v]; off = (off - v) / n; }
    return undefined;
  }
  with(state: number, prop: string, value: string): number {
    const b = this.stateBlock[state], ps = this.props[b]; let off = state - this.base[b], mult = 1;
    for (let i = ps.length - 1; i >= 0; i--) {
      const n = ps[i][1].length, v = off % n;
      if (ps[i][0] === prop) { const nv = ps[i][1].indexOf(value); if (nv < 0) throw new Error(`bad value ${value} for ${prop} on ${this.names[b]}`); return state + (nv - v) * mult; }
      off = (off - v) / n; mult *= n;
    }
    return state;
  }
  hasProp(state: number, prop: string): boolean { return this.props[this.stateBlock[state]].some((p) => p[0] === prop); }
  /** the properties of a state with their values, in the block's order (StateHolder.getValues: sorted by name) */
  propsOf(state: number): Record<string, string> {
    const b = this.stateBlock[state], ps = this.props[b], vals: string[] = new Array(ps.length), o: Record<string, string> = {}; let off = state - this.base[b];
    for (let i = ps.length - 1; i >= 0; i--) { const n = ps[i][1].length, v = off % n; vals[i] = ps[i][1][v]; off = (off - v) / n; }
    for (let i = 0; i < ps.length; i++) o[ps[i][0]] = vals[i];
    return o;
  }
  /** BlockState.withPropertiesOf: copies every property the two states share */
  withPropertiesOf(state: number, from: number): number {
    const mine = this.props[this.stateBlock[state]], other = this.propsOf(from);
    for (const [k, vals] of mine) { const v = other[k]; if (v !== undefined && vals.includes(v)) state = this.with(state, k, v); }
    return state;
  }
  /** lookup table marking every state of the named blocks (e.g. a tag) */
  stateSet(names: string[]): Uint8Array {
    const t = new Uint8Array(this.stateCount);
    for (const n of names) { if (!this.has(n)) continue; const b = this.block(n); t.fill(1, this.base[b], this.base[b] + this.count(b)); }
    return t;
  }
}
