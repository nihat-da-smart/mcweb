// Environment attribute system (dimension constants, biome layer with gaussian interpolation, timeline tracks)
// plus the lightmap formula from the game's lightmap shader.
type Vec = number[];
type Val = number | Vec | string | boolean | Record<string, any>;
interface AttrDef { type: 'float' | 'angle' | 'rgb' | 'argb' | 'enum' | 'bool'; def: Val; min?: number; max?: number; }
const rgb = (v: number): Vec => [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
const ATTRS: Record<string, AttrDef> = {
  'visual/fog_color': { type: 'rgb', def: rgb(0) }, 'visual/fog_start_distance': { type: 'float', def: 0 },
  'visual/fog_end_distance': { type: 'float', def: 1024, min: 0 }, 'visual/sky_fog_end_distance': { type: 'float', def: 512, min: 0 },
  'visual/cloud_fog_end_distance': { type: 'float', def: 2048, min: 0 }, 'visual/water_fog_color': { type: 'rgb', def: rgb(0x050533) },
  'visual/water_fog_start_distance': { type: 'float', def: -8 }, 'visual/water_fog_end_distance': { type: 'float', def: 96, min: 0 },
  'visual/sky_color': { type: 'rgb', def: rgb(0) }, 'visual/sunrise_sunset_color': { type: 'argb', def: [0, 0, 0, 0] },
  'visual/cloud_color': { type: 'argb', def: [0, 0, 0, 0] }, 'visual/cloud_height': { type: 'float', def: 192.33 },
  'visual/sun_angle': { type: 'angle', def: 0 }, 'visual/moon_angle': { type: 'angle', def: 0 }, 'visual/star_angle': { type: 'angle', def: 0 },
  'visual/moon_phase': { type: 'enum', def: 'full_moon' }, 'visual/star_brightness': { type: 'float', def: 0, min: 0, max: 1 },
  // (26.4: the overworld's sky hides what is below the horizon behind the fog's colour; set by the dimension type)
  'visual/has_sky_occluder': { type: 'bool', def: false },
  'visual/block_light_tint': { type: 'rgb', def: rgb(0xffd88c) }, 'visual/sky_light_color': { type: 'rgb', def: rgb(0xffffff) },
  'visual/sky_light_factor': { type: 'float', def: 1, min: 0, max: 1 }, 'visual/night_vision_color': { type: 'rgb', def: rgb(0x999999) },
  'visual/ambient_light_color': { type: 'rgb', def: rgb(0) }, 'gameplay/sky_light_level': { type: 'float', def: 15, min: 0, max: 15 }, 'gameplay/monsters_burn': { type: 'bool', def: false },
  'gameplay/bees_stay_in_hive': { type: 'bool', def: false }, 'gameplay/turtle_egg_hatch_chance': { type: 'float', def: 0, min: 0, max: 1 },
  // (gameplay/eyeblossom_open is a TriState: true, false, or 'default' where the flowers stay as they are)
  'gameplay/creaking_active': { type: 'bool', def: false }, 'gameplay/eyeblossom_open': { type: 'enum', def: 'default' },
  // the sounds of a place: not blended between biomes, the biome the position is in decides (see Env.point)
  'audio/firefly_bush_sounds': { type: 'bool', def: false },
  'audio/background_music': { type: 'enum', def: {} }, 'audio/music_volume': { type: 'float', def: 1, min: 0, max: 1 }, 'audio/ambient_sounds': { type: 'enum', def: {} },
  'visual/ambient_particles': { type: 'enum', def: [] },
  // the drop of pointed dripstone with nothing over it (the Nether's is lava)
  'visual/default_dripstone_particle': { type: 'enum', def: { type: 'minecraft:dripping_dripstone_water' } },
  // (gameplay attributes asked for at a place: a snow golem melting, a cat's morning gift, slimes at the surface, the
  // villagers' schedule)
  'gameplay/snow_golem_melts': { type: 'bool', def: false }, 'gameplay/cat_waking_up_gift_chance': { type: 'float', def: 0, min: 0, max: 1 },
  'gameplay/surface_slime_spawn_chance': { type: 'float', def: 0, min: 0, max: 1 },
  'gameplay/villager_activity': { type: 'enum', def: 'minecraft:idle' }, 'gameplay/baby_villager_activity': { type: 'enum', def: 'minecraft:idle' },
};
/** the attributes that are not spatially interpolated: they are taken at one place, not blended over the biomes around it */
const POINT = new Set(['visual/has_sky_occluder', 'audio/background_music', 'audio/music_volume', 'audio/ambient_sounds', 'visual/ambient_particles', 'visual/default_dripstone_particle', 'audio/firefly_bush_sounds',
  'gameplay/snow_golem_melts', 'gameplay/cat_waking_up_gift_chance', 'gameplay/surface_slime_spawn_chance', 'gameplay/villager_activity', 'gameplay/baby_villager_activity']);
const fr = Math.fround;
function parse(def: AttrDef, v: any): Val {
  if (def.type === 'rgb' || def.type === 'argb') {
    if (typeof v === 'number') return def.type === 'rgb' ? rgb(v) : [...rgb(v), ((v >>> 24) & 255) / 255];
    const h = String(v).replace('#', '');
    if (h.length === 8) { const n = parseInt(h, 16); return def.type === 'argb' ? [...rgb(n & 0xffffff), ((n >>> 24) & 255) / 255] : rgb(n & 0xffffff); }
    const n = parseInt(h, 16); return def.type === 'argb' ? [...rgb(n), 1] : rgb(n);
  }
  return v;
}
const lerpF = (a: number, x: number, y: number) => fr(x + fr(a * fr(y - x)));
function lerpVal(def: AttrDef, a: number, x: Val, y: Val): Val {
  if (def.type === 'float' || def.type === 'angle') return lerpF(a, x as number, y as number);
  if (def.type === 'rgb' || def.type === 'argb') return (x as Vec).map((c, i) => lerpF(a, c, (y as Vec)[i]));
  return a >= 1 ? y : x;
}
function modify(def: AttrDef, mod: string, base: Val, arg: any): Val {
  if (mod === 'override') return arg;
  // the list modifiers (ambient particles): more entries after the ones there are
  if (mod === 'append' && def.type === 'enum' && Array.isArray(base)) return [...base, ...(arg as any[])];
  if (def.type === 'float' || def.type === 'angle') {
    const b = base as number;
    switch (mod) {
      case 'add': return fr(b + arg); case 'subtract': return fr(b - arg); case 'multiply': return fr(b * arg);
      case 'minimum': return Math.min(b, arg); case 'maximum': return Math.max(b, arg);
      case 'alpha_blend': return lerpF(arg.alpha, b, arg.value);
    }
  } else if (def.type === 'rgb' || def.type === 'argb') {
    const b = base as Vec, a = arg as Vec;
    switch (mod) {
      case 'add': return b.map((c, i) => (i < 3 ? Math.min(fr(c + a[i]), 1) : c));
      case 'subtract': return b.map((c, i) => (i < 3 ? Math.max(fr(c - a[i]), 0) : c));
      case 'multiply': return b.map((c, i) => fr(c * (a[i] ?? 1)));
      case 'alpha_blend': { const al = a[3] ?? 1; if (al === 0) return b; return b.map((c, i) => (i < 3 ? lerpF(al, c, a[i]) : c)); }
      case 'blend_to_gray': { const g = fr(b[0] * 0.3 + b[1] * 0.59 + b[2] * 0.11), m = Math.min(Math.max(fr(g * arg.brightness), 0), 1); return b.map((c, i) => (i < 3 ? lerpF(arg.factor, c, m) : c)); }
    }
  } else if (def.type === 'bool') {
    const b = base as boolean;
    switch (mod) { case 'and': return b && arg; case 'or': return b || arg; case 'nand': return !(b && arg); case 'nor': return !(b || arg); case 'xor': return b !== arg; case 'xnor': return b === arg; }
  }
  return base;
}
function argParser(def: AttrDef, mod: string): (v: any) => any {
  if (mod === 'override') return (v) => parse(def, v);
  if (def.type === 'rgb' || def.type === 'argb') {
    if (mod === 'blend_to_gray') return (v) => v;
    if (mod === 'alpha_blend' || (def.type === 'argb' && mod === 'multiply')) return (v) => parse({ type: 'argb', def: 0 }, v);
    return (v) => parse({ type: 'rgb', def: 0 }, v);
  }
  return (v) => v;
}
function argLerp(def: AttrDef, mod: string): (a: number, x: any, y: any) => any {
  if (mod === 'override') { const d = def.type === 'angle' ? { ...def, type: 'float' as const } : def; return (a, x, y) => lerpVal(d, a, x, y); }
  if (def.type === 'float' || def.type === 'angle') return mod === 'alpha_blend' ? (a, x, y) => ({ value: lerpF(a, x.value, y.value), alpha: lerpF(a, x.alpha, y.alpha) }) : (a, x, y) => lerpF(a, x, y);
  if (def.type === 'rgb' || def.type === 'argb') return mod === 'blend_to_gray' ? (a, x, y) => ({ brightness: lerpF(a, x.brightness, y.brightness), factor: lerpF(a, x.factor, y.factor) }) : (a, x: Vec, y: Vec) => x.map((c, i) => lerpF(a, c, y[i]));
  return (a, x, y) => (a >= 1 ? y : x);
}
type Ease = (x: number) => number;
function easing(e: any): Ease {
  if (!e || e === 'linear') return (x) => x;
  if (e === 'constant') return () => 0;
  if (typeof e === 'object' && e.cubic_bezier) {
    const [x1, y1, x2, y2] = e.cubic_bezier.map(fr);
    const curve = (v1: number, v2: number) => ({ a: fr(3 * v1 - 3 * v2 + 1), b: fr(-6 * v1 + 3 * v2), c: fr(3 * v1) });
    const X = curve(x1, x2), Y = curve(y1, y2);
    const s = (c: { a: number; b: number; c: number }, t: number) => fr(fr(fr(fr(fr(c.a * t) + c.b) * t) + c.c) * t);
    const g = (c: { a: number; b: number; c: number }, t: number) => fr(fr(fr(fr(3 * c.a * t) + fr(2 * c.b)) * t) + c.c);
    return (x) => {
      let t = x;
      for (let i = 0; i < 4; i++) {
        const err = fr(s(X, t) - x); if (Math.abs(err) < 1e-5) return s(Y, t);
        const gr = g(X, t); if (gr < 1e-5) break;
        t = fr(t - Math.min(Math.max(fr(err / gr), -0.25), 0.25));
      }
      let t0 = 0, t1 = 1;
      for (; t0 < t1; t = fr((t1 + t0) / 2)) {
        const err = fr(s(X, t) - x); if (Math.abs(err) < 1e-5) return s(Y, t);
        if (err < 0) t0 = t; else t1 = t;
        if (fr((t1 + t0) / 2) === t) break;
      }
      return s(Y, t);
    };
  }
  // named easings are not used by the built-in overworld timelines
  return (x) => x;
}
interface Seg { ease: Ease; from: any; fromT: number; to: any; toT: number; }
class Track {
  private segs: Seg[] = []; private mod: string; private lerp: (a: number, x: any, y: any) => any;
  constructor(private def: AttrDef, json: any, private period: number | null) {
    this.mod = json.modifier ?? 'override';
    const p = argParser(def, this.mod), ease = easing(json.ease);
    this.lerp = argLerp(def, this.mod);
    const kf: { ticks: number; value: any }[] = json.keyframes.map((k: any) => ({ ticks: k.ticks, value: p(k.value) }));
    if (kf.length === 1) { this.segs.push({ ease: () => 0, from: kf[0].value, fromT: 0, to: kf[0].value, toT: 0 }); return; }
    const first = kf[0], last = kf[kf.length - 1];
    const add = () => { for (let i = 0; i < kf.length - 1; i++) this.segs.push({ ease, from: kf[i].value, fromT: kf[i].ticks, to: kf[i + 1].value, toT: kf[i + 1].ticks }); };
    if (period !== null) {
      this.segs.push({ ease, from: last.value, fromT: last.ticks - period, to: first.value, toT: first.ticks });
      add();
      this.segs.push({ ease, from: last.value, fromT: last.ticks, to: first.value, toT: first.ticks + period });
    } else add();
  }
  apply(base: Val, ticks: number): Val {
    const t = this.period !== null ? ((ticks % this.period) + this.period) % this.period : ticks;
    let seg = this.segs[this.segs.length - 1];
    for (const s of this.segs) if (t < s.toT) { seg = s; break; }
    let arg: any;
    if (t <= seg.fromT) arg = seg.from; else if (t >= seg.toT) arg = seg.to;
    else arg = this.lerp(seg.ease(fr((t - seg.fromT) / (seg.toT - seg.fromT))), seg.from, seg.to);
    return modify(this.def, this.mod, base, arg);
  }
}
const KERNEL = [0, 1, 4, 6, 4, 1, 0];
/** ARGB.as8BitChannel: a colour channel as the game stores it */
const q8 = (v: number) => Math.floor(fr(v * 255)) / 255;
const NIGHT_SKY = [q8(0.48), q8(0.48), q8(1)];
/** WeatherAttributes.RAIN and THUNDER: the modifier of each attribute, its argument in rain and in a thunderstorm */
const WEATHER: [string, string, any, any][] = [
  ['visual/sky_color', 'blend_to_gray', { brightness: 0.6, factor: 0.75 }, { brightness: 0.24, factor: 0.94 }],
  ['visual/fog_color', 'multiply', [q8(0.5), q8(0.5), q8(0.6)], [q8(0.25), q8(0.25), q8(0.3)]],
  ['visual/cloud_color', 'blend_to_gray', { brightness: 0.24, factor: 0.5 }, { brightness: 0.095, factor: 0.94 }],
  ['gameplay/sky_light_level', 'alpha_blend', { value: 4, alpha: 0.3125 }, { value: 4, alpha: 0.52734375 }],
  ['visual/sky_light_color', 'alpha_blend', [...NIGHT_SKY, q8(0.3125)], [...NIGHT_SKY, q8(0.52734375)]],
  ['visual/sky_light_factor', 'alpha_blend', { value: 0.24, alpha: 0.3125 }, { value: 0.24, alpha: 0.52734375 }],
  ['visual/star_brightness', 'override', 0, 0],
  ['gameplay/bees_stay_in_hive', 'override', true, true],
  ['visual/sunrise_sunset_color', 'multiply', [q8(0.5), q8(0.5), q8(0.6), 1], [q8(0.25), q8(0.25), q8(0.3), 1]],
];
/** what the weather is for the environment: the rain and thunder levels of this tick, and a lightning flash */
export interface WeatherNow { rain: number; thunder: number; flash: boolean; }
export const MOON_PHASES = ['full_moon', 'waning_gibbous', 'third_quarter', 'waning_crescent', 'new_moon', 'waxing_crescent', 'first_quarter', 'waxing_gibbous'];

export class Env {
  skybox = 'overworld';
  private base = new Map<string, Val>(); private tracks = new Map<string, Track[]>();
  private biomeMods: Map<string, { mod: string; arg: any }>[] = [];
  private biomeAttrs = new Set<string>();
  private last = new Map<string, Val>(); private cur = new Map<string, Val>();
  private flicker = 0;
  constructor(data: { dimension: any; timelines: Record<string, any>; biomes: Record<string, any> }, biomeNames: string[]) {
    const short = (k: string) => k.replace('minecraft:', '');
    const entry = (def: AttrDef, v: any) => (v && typeof v === 'object' && !Array.isArray(v) && 'modifier' in v ? { mod: v.modifier as string, arg: argParser(def, v.modifier)(v.argument) } : { mod: 'override', arg: parse(def, v) });
    for (const k in ATTRS) this.base.set(k, ATTRS[k].def);
    for (const [k, v] of Object.entries(data.dimension.attributes ?? {})) { const n = short(k), def = ATTRS[n]; if (!def) continue; const e = entry(def, v); this.base.set(n, modify(def, e.mod, this.base.get(n)!, e.arg)); }
    for (const name of biomeNames) {
      const m = new Map<string, { mod: string; arg: any }>();
      for (const [k, v] of Object.entries(data.biomes[name]?.attributes ?? {})) { const n = short(k), def = ATTRS[n]; if (!def) continue; m.set(n, entry(def, v)); this.biomeAttrs.add(n); }
      this.biomeMods.push(m);
    }
    // DimensionType.skybox (overworld, end, none) and the timelines of the dimension: the day and the moon only in the overworld
    this.skybox = String(data.dimension.skybox ?? 'overworld');
    const overworld = (data.dimension.timelines ?? '#minecraft:in_overworld') === '#minecraft:in_overworld';
    for (const tl of overworld ? ['minecraft:villager_schedule', 'minecraft:day', 'minecraft:moon', 'minecraft:early_game'] : ['minecraft:villager_schedule']) {
      const t = data.timelines[tl]; if (!t) continue;
      for (const [k, v] of Object.entries(t.tracks ?? {})) { const n = short(k), def = ATTRS[n]; if (!def) continue; let l = this.tracks.get(n); if (!l) this.tracks.set(n, (l = [])); l.push(new Track(def, v, t.period_ticks ?? null)); }
    }
  }
  /**
   * TestEnvironmentDefinition.Timelines: the tracks of more timelines laid over the dimension's own (an environment
   * attribute system with their layers added), until the returned function takes them off again
   */
  addTimelines(timelines: any[]): () => void {
    const short = (k: string) => k.replace('minecraft:', ''), added: [string, Track][] = [];
    for (const t of timelines) for (const [k, v] of Object.entries(t?.tracks ?? {})) {
      const n = short(k), def = ATTRS[n]; if (!def) continue;
      let l = this.tracks.get(n); if (!l) this.tracks.set(n, (l = []));
      const tr = new Track(def, v, t.period_ticks ?? null); l.push(tr); added.push([n, tr]);
    }
    return () => { for (const [n, tr] of added) { const l = this.tracks.get(n); if (l) { const i = l.indexOf(tr); if (i >= 0) l.splice(i, 1); } } };
  }
  /** once per game tick. pos = camera position, biomeQuart = stored biome index at quart coordinates */
  tick(clockTicks: number, x: number, y: number, z: number, biomeQuart: (qx: number, qy: number, qz: number) => number, rand: () => number, weather?: WeatherNow) {
    this.flicker = fr(this.flicker + fr(fr(fr(fr(rand()) - fr(rand())) * fr(rand())) * fr(rand())) * 0.1); this.flicker = fr(this.flicker * 0.9);
    // gaussian biome weights
    const px = x * 0.25 - 0.5, py = y * 0.25 - 0.5, pz = z * 0.25 - 0.5, ix = Math.floor(px), iy = Math.floor(py), iz = Math.floor(pz), rx = px - ix, ry = py - iy, rz = pz - iz;
    const order: number[] = [], weights = new Map<number, number>();
    for (let zz = 0; zz < 6; zz++) { const wz = KERNEL[zz + 1] + rz * (KERNEL[zz] - KERNEL[zz + 1]);
      for (let xx = 0; xx < 6; xx++) { const wx = KERNEL[xx + 1] + rx * (KERNEL[xx] - KERNEL[xx + 1]);
        for (let yy = 0; yy < 6; yy++) { const wy = KERNEL[yy + 1] + ry * (KERNEL[yy] - KERNEL[yy + 1]);
          const b = biomeQuart(ix - 2 + xx, iy - 2 + yy, iz - 2 + zz), w = wx * wy * wz;
          if (!weights.has(b)) { order.push(b); weights.set(b, w); } else weights.set(b, weights.get(b)! + w);
        } } }
    this.last = this.cur; this.cur = new Map();
    for (const k in ATTRS) {
      if (POINT.has(k)) continue;
      const def = ATTRS[k]; let v = this.base.get(k)!;
      if (this.biomeAttrs.has(k) && order.length) {
        const ap = (b: number) => { const e = this.biomeMods[b]?.get(k); return e ? modify(def, e.mod, v, e.arg) : v; };
        if (order.length === 1) v = ap(order[0]);
        else { let res: Val | null = null, acc = 0; for (const b of order) { const sv = ap(b), w = weights.get(b)!; acc += w; res = res === null ? sv : lerpVal(def, fr(w / acc), res, sv); } v = res!; }
      }
      for (const t of this.tracks.get(k) ?? []) v = t.apply(v, clockTicks);
      // WeatherAttributes.addBuiltinLayers: rain, then thunder on top, each blended in by its level
      if (weather && (weather.rain > 0 || weather.thunder > 0)) {
        const wl = WEATHER.find((q) => q[0] === k);
        if (wl) {
          const thunder = weather.thunder, rain = fr(weather.rain - thunder);
          // (a value that is not blended changes as soon as there is any rain: the step of AttributeType.ofNotInterpolated)
          const step = def.type === 'bool';
          if (rain > 0) v = step ? modify(def, wl[1], v, wl[2]) : lerpVal(def, rain, v, modify(def, wl[1], v, wl[2]));
          if (thunder > 0) v = step ? modify(def, wl[1], v, wl[3]) : lerpVal(def, thunder, v, modify(def, wl[1], v, wl[3]));
        }
      }
      // ClientLevel: a lightning flash lights the sky up
      if (weather?.flash) { if (k === 'visual/sky_color') v = lerpVal(def, 0.22, v, [0.8, 0.8, 1]); else if (k === 'visual/sky_light_factor') v = 1; }
      if (typeof v === 'number') { if (def.min !== undefined) v = Math.max(def.min, v); if (def.max !== undefined) v = Math.min(def.max, v); }
      this.cur.set(k, v);
    }
    if (!this.last.size) this.last = this.cur;
  }
  /**
   * EnvironmentAttributeSystem.getValue for an attribute that is not spatially interpolated: the dimension's value with
   * the modifier of the biome the position is in (getNoiseBiomeAtPosition), then the timelines and the range.
   */
  point(name: string, biome: number, clockTicks = 0): any {
    const def = ATTRS[name]; let v = this.base.get(name)!;
    const e = this.biomeMods[biome]?.get(name); if (e) v = modify(def, e.mod, v, e.arg);
    for (const t of this.tracks.get(name) ?? []) v = t.apply(v, clockTicks);
    if (typeof v === 'number') { if (def.min !== undefined) v = Math.max(def.min, v); if (def.max !== undefined) v = Math.min(def.max, v); }
    return v;
  }
  get(name: string, partial: number): any {
    const def = ATTRS[name], a = this.last.get(name), b = this.cur.get(name);
    if (a === undefined || b === undefined) return def.def;
    if (def.type === 'angle') { let d = ((b as number) - (a as number)) % 360; if (d >= 180) d -= 360; if (d < -180) d += 360; return Math.abs(d) >= 90 ? b : fr((a as number) + partial * d); }
    return lerpVal(def, partial, a, b);
  }
  /**
   * fills a 16x16 RGBA lightmap (lightmap.fsh): `nightVision` lifts the ambient light to the night vision colour, `darken`
   * (BossOverlayWorldDarkeningFactor) tints everything towards a dim red
   */
  lightmap(out: Uint8Array, partial: number, gamma = 0.5, nightVision = 0, darken = 0, darkScale = 0, skyBoost = 0) {
    const skyFactor = (this.get('visual/sky_light_factor', partial) as number) + skyBoost, blockFactor = this.flicker + 1.4;
    const tint = this.get('visual/block_light_tint', partial) as Vec, skyCol = this.get('visual/sky_light_color', partial) as Vec, amb0 = this.get('visual/ambient_light_color', partial) as Vec;
    const nv = this.get('visual/night_vision_color', partial) as Vec, amb = [0, 1, 2].map((i) => Math.max(amb0[i], nv[i] * nightVision)), dk = [0.7, 0.6, 0.6];
    const bright = (l: number) => l / (4 - 3 * l);
    for (let sy = 0; sy < 16; sy++) for (let bx = 0; bx < 16; bx++) {
      const bl = bx / 15, sl = sy / 15, bb = bright(bl) * blockFactor, sb = bright(sl) * skyFactor, par = (2 * bl - 1) * (2 * bl - 1) * 0.9;
      const c = [0, 0, 0];
      for (let i = 0; i < 3; i++) { let v = amb[i] + skyCol[i] * sb + (tint[i] + (1 - tint[i]) * par) * bb; v = v + darken * (v * dk[i] - v) - darkScale; c[i] = Math.min(Math.max(v, 0), 1); }
      const mx = Math.max(c[0], c[1], c[2]), inv = 1 - mx, scaled = 1 - inv * inv * inv * inv;
      const o = (sy * 16 + bx) * 4;
      for (let i = 0; i < 3; i++) { const ng = mx > 0 ? c[i] * (scaled / mx) : 0; out[o + i] = Math.round((c[i] + (ng - c[i]) * gamma) * 255); }
      out[o + 3] = 255;
    }
  }
}
